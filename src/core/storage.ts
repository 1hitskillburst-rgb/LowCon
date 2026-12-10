import { isValidImageDataUrl } from './imageAttachments';
import {
  createDefaultProviderEndpoints,
  getLocalProviderMeta,
  LOCAL_PROVIDER_PRESETS,
  resolveBackendType,
} from './localProviders';
import {
  filterVisibleLmModels,
  resolveModelSortOrder,
  sanitizePinnedModels,
} from './modelNames';
import { DEFAULT_LM_STUDIO_ENDPOINT, type DiagnosticLogger } from './privacy';
import {
  clampFontSizePx,
  createDefaultTheme,
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZE_PX,
  normalizeAvatarColor,
  normalizeHexColor,
  resolveFontFamilyPreset,
} from './theme';
import { createEmptyTokenUsage, sanitizeTokenUsageHistory } from './tokenUsage';
import type {
  AppSettings,
  BackendType,
  ChatMessageAlignment,
  ChatRetentionPeriod,
  FontFamilyPresetId,
  LocalPermissionMode,
  MemoryNote,
  ModelProfile,
  PersistedWorkspace,
  PromptEffortPrompts,
  Session,
  SessionKind,
  ThemePresetId,
  ThemeSettings,
} from './types';
import {
  decryptVaultStringAndKey,
  encryptVaultString,
  encryptVaultStringWithKey,
  type VaultSessionKey,
} from './vault';

export const DEFAULT_PROMPT_EFFORT_PROMPTS: PromptEffortPrompts = {
  low: 'Keep reasoning brief and direct. Prioritize concise, fast answers with minimal step-by-step deliberation.',
  medium:
    'Use balanced reasoning. Think through key constraints and edge cases before answering clearly.',
  high: 'Think thoroughly step by step. Verify assumptions, edge cases, and constraints carefully before giving your final answer.',
  xhigh:
    'Perform exhaustive, deep first-principles reasoning. Carefully analyze all edge cases, alternatives, and invariants before producing a comprehensive answer.',
};

const WORKSPACE_STORAGE_KEY = 'lowcon.workspace.v1';
const VAULT_STORAGE_KEY = 'lowcon.vault.sealed.v1';
const THEME_PREF_STORAGE_KEY = 'lowcon.theme.pref.v1';
const TYPOGRAPHY_PREF_STORAGE_KEY = 'lowcon.typography.pref.v1';
const DEFAULT_BUILTIN_MAX_CONTEXT = 131072;

// In-memory AES-256-GCM key while an encrypted vault is unlocked.
// Never persisted to disk/localStorage so reloads or crashes always require re-unlocking.
let activeVaultSessionKey: VaultSessionKey | null = null;
let encryptedSaveQueue: Promise<unknown> = Promise.resolve();

export function isVaultModeActive(): boolean {
  return activeVaultSessionKey !== null;
}

export function clearActiveVaultKey(): void {
  activeVaultSessionKey = null;
}

export function saveThemePreference(theme?: Partial<ThemeSettings>): void {
  try {
    const defaults = createDefaultTheme();
    const presetRaw = theme?.preset;
    const preset: ThemePresetId =
      presetRaw === 'white' || presetRaw === 'gray' || presetRaw === 'black' || presetRaw === 'custom'
        ? presetRaw
        : defaults.preset;
    const sanitized: ThemeSettings = {
      preset,
      bg: normalizeHexColor(theme?.bg ?? '', defaults.bg),
      surface: normalizeHexColor(theme?.surface ?? '', defaults.surface),
      sidebar: normalizeHexColor(theme?.sidebar ?? '', defaults.sidebar),
      accent: normalizeHexColor(theme?.accent ?? '', defaults.accent),
    };
    globalThis.localStorage?.setItem(THEME_PREF_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota / private mode failures for non-critical theme hint
  }
}

export function loadSavedThemePreference(): ThemeSettings {
  const defaults = createDefaultTheme();
  try {
    const raw = globalThis.localStorage?.getItem(THEME_PREF_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<ThemeSettings>;
    const presetRaw = parsed?.preset;
    const preset: ThemePresetId =
      presetRaw === 'white' || presetRaw === 'gray' || presetRaw === 'black' || presetRaw === 'custom'
        ? presetRaw
        : defaults.preset;
    return {
      preset,
      bg: normalizeHexColor(parsed?.bg ?? '', defaults.bg),
      surface: normalizeHexColor(parsed?.surface ?? '', defaults.surface),
      sidebar: normalizeHexColor(parsed?.sidebar ?? '', defaults.sidebar),
      accent: normalizeHexColor(parsed?.accent ?? '', defaults.accent),
    };
  } catch {
    return defaults;
  }
}

export function saveTypographyPreference(typography?: {
  fontFamily?: FontFamilyPresetId | string | null;
  fontSize?: number | null;
}): void {
  try {
    const sanitized = {
      fontFamily: resolveFontFamilyPreset(typography?.fontFamily),
      fontSize: clampFontSizePx(typography?.fontSize),
    };
    globalThis.localStorage?.setItem(TYPOGRAPHY_PREF_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function loadSavedTypographyPreference(): {
  fontFamily: FontFamilyPresetId;
  fontSize: number;
} {
  try {
    const raw = globalThis.localStorage?.getItem(TYPOGRAPHY_PREF_STORAGE_KEY);
    if (!raw) {
      return { fontFamily: DEFAULT_FONT_FAMILY, fontSize: DEFAULT_FONT_SIZE_PX };
    }
    const parsed = JSON.parse(raw) as { fontFamily?: string; fontSize?: number };
    return {
      fontFamily: resolveFontFamilyPreset(parsed?.fontFamily),
      fontSize: clampFontSizePx(parsed?.fontSize),
    };
  } catch {
    return { fontFamily: DEFAULT_FONT_FAMILY, fontSize: DEFAULT_FONT_SIZE_PX };
  }
}

export function createUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const CHAT_RETENTION_OPTIONS: Array<{
  id: ChatRetentionPeriod;
  label: string;
  days: number | null;
  description: string;
}> = [
  { id: 'forever', label: 'Forever', days: null, description: 'Never automatically delete chats' },
  { id: '365d', label: '1 year', days: 365, description: 'Delete chats inactive for over 1 year' },
  { id: '180d', label: '6 months', days: 180, description: 'Delete chats inactive for over 6 months' },
  { id: '90d', label: '3 months', days: 90, description: 'Delete chats inactive for over 3 months' },
  { id: '30d', label: '30 days', days: 30, description: 'Delete chats inactive for over 30 days' },
  { id: '7d', label: '7 days', days: 7, description: 'Delete chats inactive for over 7 days' },
  { id: '1d', label: '24 hours', days: 1, description: 'Delete chats inactive for over 24 hours' },
];

const CHAT_RETENTION_DAYS: Record<ChatRetentionPeriod, number | null> = {
  forever: null,
  '365d': 365,
  '180d': 180,
  '90d': 90,
  '30d': 30,
  '7d': 7,
  '1d': 1,
};

export function resolveChatRetentionPeriod(raw?: unknown): ChatRetentionPeriod {
  if (typeof raw === 'string' && raw in CHAT_RETENTION_DAYS) {
    return raw as ChatRetentionPeriod;
  }
  return 'forever';
}

export function resolveChatMessageAlignment(raw?: unknown): ChatMessageAlignment {
  return raw === 'right' ? 'right' : 'left';
}

export function getChatRetentionMaxAgeMs(period?: ChatRetentionPeriod): number | null {
  const days = CHAT_RETENTION_DAYS[resolveChatRetentionPeriod(period)];
  return days === null ? null : days * 24 * 60 * 60 * 1000;
}

export function countExpiredSessions(
  sessions: Session[],
  period: ChatRetentionPeriod,
  nowMs = Date.now(),
  protectedSessionId?: string | null,
): number {
  const maxAgeMs = getChatRetentionMaxAgeMs(period);
  if (maxAgeMs === null) return 0;
  const cutoff = nowMs - maxAgeMs;
  return sessions.filter(
    (s) => s.id !== protectedSessionId && (s.updatedAt || s.createdAt || 0) < cutoff,
  ).length;
}

/**
 * Removes sessions inactive longer than the configured retention period while ensuring at
 * least one active session always remains (creating a fresh default session if all expired).
 */
export function pruneExpiredSessions(
  sessions: Session[],
  activeSessionId: string,
  period: ChatRetentionPeriod,
  createId: () => string = () => `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
  options?: { nowMs?: number; protectedSessionId?: string | null },
): { sessions: Session[]; activeSessionId: string; removedCount: number } {
  const maxAgeMs = getChatRetentionMaxAgeMs(period);
  if (maxAgeMs === null) {
    return { sessions, activeSessionId, removedCount: 0 };
  }
  const nowMs = options?.nowMs ?? Date.now();
  const cutoff = nowMs - maxAgeMs;
  const kept = sessions.filter(
    (s) => s.id === options?.protectedSessionId || (s.updatedAt || s.createdAt || 0) >= cutoff,
  );
  const removedCount = sessions.length - kept.length;
  if (removedCount === 0) {
    return { sessions, activeSessionId, removedCount: 0 };
  }
  if (kept.length === 0) {
    const fresh: Session = {
      id: createId(),
      title: 'New local session',
      subtitle: 'Focused local session. History and settings persist locally on this device.',
      createdAt: nowMs,
      updatedAt: nowMs,
      messages: [],
    };
    return { sessions: [fresh], activeSessionId: fresh.id, removedCount };
  }
  const nextActiveId = kept.some((s) => s.id === activeSessionId) ? activeSessionId : kept[0].id;
  return { sessions: kept, activeSessionId: nextActiveId, removedCount };
}

export function createDefaultSettings(): AppSettings {
  return {
    outputReservePct: 20,
    safetyMarginPct: 5,
    contextLimitOverride: 8192,
    memoryRetrievalEnabled: true,
    diagnosticLevel: 'disabled',
    lmStudioEndpoint: DEFAULT_LM_STUDIO_ENDPOINT,
    providerEndpoints: createDefaultProviderEndpoints(),
    activeBackendType: 'lm_studio',
    connectedLmModels: [],
    selectedLmModel: '',
    pinnedModels: [],
    hiddenModels: [],
    modelSortOrder: 'default',
    modelDisplayAliases: {},
    modelIconOverrides: {},
    allowAiFileEdits: true,
    localPermissionMode: 'default',
    connectionStatus: 'Not tested yet',
    storageNamespace: 'localStorage://lowcon.workspace.v1 (Unsealed — enable Vault for AES-256-GCM at rest)',
    theme: createDefaultTheme(),
    fontFamily: DEFAULT_FONT_FAMILY,
    fontSize: DEFAULT_FONT_SIZE_PX,
    chatWidth: 'default',
    chatMessageAlignment: 'left',
    chatRetentionPeriod: 'forever',
    latexRenderingEnabled: true,
    inlineContextBarEnabled: true,
    effortLevel: 'medium',
    promptEffortEnabled: false,
    promptEffortPrompts: { ...DEFAULT_PROMPT_EFFORT_PROMPTS },
    expandReplyToFreeContext: true,
    autoContinueOnMaxTokens: true,
    thinkingGuardEnabled: false,
    userProfile: {
      username: '',
      customSystemPrompt: '',
    },
    projectTools: {
      enabled: false,
      rootDir: '',
      runCheckEnabled: false,
    },
    mcpServers: [],
  };
}

export function createDefaultModels(): ModelProfile[] {
  return LOCAL_PROVIDER_PRESETS.filter((p) => p.id !== 'custom_local').map((provider) => {
    const hostPort = provider.defaultEndpoint.replace(/^https?:\/\//i, '').replace(/\/v1$/i, '');
    return {
      id: provider.id === 'lm_studio' ? 'model_lmstudio' : `model_${provider.id}`,
      name: `${provider.name} · Local Server (${hostPort})`,
      filePath: provider.defaultEndpoint,
      backendType: provider.id,
      architecture: 'openai-compatible',
      quantization: 'Server-managed',
      contextLimit: DEFAULT_BUILTIN_MAX_CONTEXT,
      chatTemplate: 'ChatML',
      fileSizeBytes: 0,
    };
  });
}

function upgradeBuiltinModelLimits(rawModels: ModelProfile[]): ModelProfile[] {
  const defaults = createDefaultModels();
  const filtered = rawModels
    .filter((m) => {
      const legacyBackend = (m as { backendType?: string }).backendType;
      return (
        m.id !== 'model_offline_mock' &&
        legacyBackend !== 'mock' &&
        !(typeof m.filePath === 'string' && m.filePath.startsWith('in-process://'))
      );
    })
    .map((m) => {
      const resolvedBackend = resolveBackendType((m as { backendType?: string }).backendType);
      const isBuiltin = defaults.some((d) => d.id === m.id);
      return {
        ...m,
        backendType: resolvedBackend,
        filePath:
          m.filePath?.startsWith('in-process://')
            ? getLocalProviderMeta(resolvedBackend).defaultEndpoint
            : m.filePath,
        contextLimit:
          isBuiltin && m.contextLimit < DEFAULT_BUILTIN_MAX_CONTEXT
            ? DEFAULT_BUILTIN_MAX_CONTEXT
            : m.contextLimit,
      };
    });

  const hasMultiProviderProfiles = filtered.some(
    (m) =>
      m.id === 'model_ollama' ||
      m.id === 'model_llama_cpp' ||
      m.id === 'model_koboldcpp' ||
      m.id === 'model_jan',
  );
  if (!hasMultiProviderProfiles) {
    const existingIds = new Set(filtered.map((m) => m.id));
    for (const def of defaults) {
      if (!existingIds.has(def.id)) {
        filtered.push(def);
      }
    }
  }

  return filtered.length > 0 ? filtered : defaults;
}

function sanitizeLoadedSettings(
  defaults: AppSettings,
  rawSettings: Partial<AppSettings> | undefined,
  mergedTheme: ThemeSettings,
  storageNamespaceOverride?: string,
): AppSettings {
  const activeBackendType = resolveBackendType(rawSettings?.activeBackendType);
  const hiddenModels = sanitizePinnedModels(rawSettings?.hiddenModels);
  const connectedLmModels = filterVisibleLmModels(rawSettings?.connectedLmModels, hiddenModels);
  const rawSelected =
    typeof rawSettings?.selectedLmModel === 'string' ? rawSettings.selectedLmModel.trim() : '';
  const visibleSelected = filterVisibleLmModels(rawSelected ? [rawSelected] : [], hiddenModels)[0];
  const selectedLmModel = visibleSelected ?? (connectedLmModels[0] ?? '');

  const defaultProviderEndpoints = createDefaultProviderEndpoints();
  const providerEndpoints: Partial<Record<BackendType, string>> = {
    ...defaultProviderEndpoints,
    ...(rawSettings?.providerEndpoints ?? {}),
  };
  if (
    typeof rawSettings?.lmStudioEndpoint === 'string' &&
    rawSettings.lmStudioEndpoint.trim() &&
    !rawSettings?.providerEndpoints?.[activeBackendType]
  ) {
    providerEndpoints[activeBackendType] = rawSettings.lmStudioEndpoint.trim();
  }

  return {
    ...defaults,
    ...(rawSettings ?? {}),
    ...(storageNamespaceOverride ? { storageNamespace: storageNamespaceOverride } : {}),
    activeBackendType,
    providerEndpoints,
    hiddenModels,
    connectedLmModels,
    selectedLmModel,
    localPermissionMode: (
      ['request_review', 'default', 'auto', 'turbo'] as const
    ).includes(rawSettings?.localPermissionMode as LocalPermissionMode)
      ? (rawSettings?.localPermissionMode as LocalPermissionMode)
      : 'default',
    pinnedModels: sanitizePinnedModels(rawSettings?.pinnedModels).filter(
      (id) => filterVisibleLmModels([id], hiddenModels).length > 0 || id.startsWith('model_'),
    ),
    modelSortOrder: resolveModelSortOrder(rawSettings?.modelSortOrder),
    modelDisplayAliases: {
      ...(rawSettings?.modelDisplayAliases ?? {}),
    },
    modelIconOverrides: {
      ...(rawSettings?.modelIconOverrides ?? {}),
    },
    theme: mergedTheme,
    fontFamily: resolveFontFamilyPreset(rawSettings?.fontFamily),
    fontSize: clampFontSizePx(rawSettings?.fontSize),
    chatMessageAlignment: resolveChatMessageAlignment(rawSettings?.chatMessageAlignment),
    chatRetentionPeriod: resolveChatRetentionPeriod(rawSettings?.chatRetentionPeriod),
    promptEffortPrompts: {
      ...DEFAULT_PROMPT_EFFORT_PROMPTS,
      ...(rawSettings?.promptEffortPrompts ?? {}),
    },
    userProfile: {
      username:
        typeof rawSettings?.userProfile?.username === 'string'
          ? rawSettings.userProfile.username
          : '',
      customSystemPrompt:
        typeof rawSettings?.userProfile?.customSystemPrompt === 'string'
          ? rawSettings.userProfile.customSystemPrompt
          : '',
      ...(isValidImageDataUrl(rawSettings?.userProfile?.avatarDataUrl)
        ? { avatarDataUrl: rawSettings.userProfile.avatarDataUrl }
        : {}),
      ...(normalizeAvatarColor(rawSettings?.userProfile?.avatarColor)
        ? { avatarColor: normalizeAvatarColor(rawSettings?.userProfile?.avatarColor) }
        : {}),
    },
  };
}

export function createDefaultMemoryNotes(sessionId: string): MemoryNote[] {
  const now = Date.now();
  return [
    {
      id: 'note_rule_history',
      sessionId: undefined,
      title: 'Keep original conversation history intact',
      content:
        'Never mutate or truncate stored transcript records when trimming prompts for low-context windows.',
      sourceReference: 'Pinned project invariant',
      sourceMessageIds: [],
      isPinned: true,
      isSummary: false,
      isDisabled: false,
      userApproved: true,
      createdAt: now - 3600_000,
      updatedAt: now - 3600_000,
    },
    {
      id: 'note_deterministic_packing',
      sessionId,
      title: 'Prefer deterministic prompt packing over implicit recall',
      content:
        'Pack core instructions, pinned rules, active task state, scored memory notes, and newest turns strictly within prompt_budget.',
      sourceReference: 'Local architecture memory',
      sourceMessageIds: [],
      isPinned: false,
      isSummary: false,
      isDisabled: false,
      userApproved: true,
      createdAt: now - 1800_000,
      updatedAt: now - 1800_000,
    },
  ];
}

export function createDefaultWorkspace(): PersistedWorkspace {
  const now = Date.now();
  const initialSessionId = createUuid();
  const initialSession: Session = {
    id: initialSessionId,
    title: 'Context strategy / 8K model',
    subtitle: 'Focused local session. History and settings persist locally on this device.',
    createdAt: now,
    updatedAt: now,
    messages: [],
  };

  const models = createDefaultModels();
  return {
    version: 1,
    sessions: [initialSession],
    activeSessionId: initialSessionId,
    models,
    activeModelId: models[0].id,
    memoryNotes: createDefaultMemoryNotes(initialSessionId),
    workspaceFiles: [],
    settings: {
      ...createDefaultSettings(),
      theme: loadSavedThemePreference(),
      ...loadSavedTypographyPreference(),
    },
    tokenUsage: createEmptyTokenUsage(),
  };
}

export function isVaultSealed(): boolean {
  try {
    return Boolean(globalThis.localStorage?.getItem(VAULT_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function loadUnsealedWorkspace(logger: DiagnosticLogger): {
  workspace: PersistedWorkspace;
  storageWarning?: string;
} {
  try {
    const raw = globalThis.localStorage?.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) {
      const fresh = createDefaultWorkspace();
      saveUnsealedWorkspace(fresh, logger);
      return { workspace: fresh };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspace>;
    if (!parsed || !Array.isArray(parsed.sessions) || parsed.sessions.length === 0) {
      throw new Error('Stored workspace is missing sessions array.');
    }

    const defaults = createDefaultWorkspace();
    const rawModels =
      Array.isArray(parsed.models) && parsed.models.length > 0 ? parsed.models : defaults.models;
    const models = upgradeBuiltinModelLimits(rawModels);
    const activeModelId =
      typeof parsed.activeModelId === 'string' && models.some((m) => m.id === parsed.activeModelId)
        ? parsed.activeModelId
        : models[0].id;
    const activeSessionId =
      typeof parsed.activeSessionId === 'string' &&
      parsed.sessions.some((s) => s.id === parsed.activeSessionId)
        ? parsed.activeSessionId
        : parsed.sessions[0].id;

    const mergedTheme: ThemeSettings = {
      ...createDefaultTheme(),
      ...(parsed.settings?.theme ?? {}),
    };
    saveThemePreference(mergedTheme);
    saveTypographyPreference({
      fontFamily: parsed.settings?.fontFamily,
      fontSize: parsed.settings?.fontSize,
    });

    const sanitizedSettings = sanitizeLoadedSettings(defaults.settings, parsed.settings, mergedTheme);
    const pruned = pruneExpiredSessions(
      parsed.sessions,
      activeSessionId,
      sanitizedSettings.chatRetentionPeriod ?? 'forever',
    );
    if (pruned.removedCount > 0) {
      logger.info(
        'storage',
        `Pruned ${pruned.removedCount} expired chat session(s) older than ${sanitizedSettings.chatRetentionPeriod}.`,
      );
    }

    const loadedWorkspace: PersistedWorkspace = {
      version: 1,
      sessions: pruned.sessions,
      activeSessionId: pruned.activeSessionId,
      models,
      activeModelId,
      memoryNotes: Array.isArray(parsed.memoryNotes) ? parsed.memoryNotes : defaults.memoryNotes,
      workspaceFiles: Array.isArray(parsed.workspaceFiles) ? parsed.workspaceFiles : [],
      settings: sanitizedSettings,
      tokenUsage: sanitizeTokenUsageHistory(parsed.tokenUsage, pruned.sessions),
    };
    if (pruned.removedCount > 0) {
      saveUnsealedWorkspace(loadedWorkspace, logger);
    }
    return { workspace: loadedWorkspace };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error('storage', `Failed to load persisted workspace: ${msg}`);
    return {
      workspace: createDefaultWorkspace(),
      storageWarning: `Local storage could not be read (${msg}). Initialized a fresh local workspace.`,
    };
  }
}

export function saveUnsealedWorkspace(
  workspace: PersistedWorkspace,
  logger: DiagnosticLogger,
): { ok: true } | { ok: false; error: string } {
  try {
    saveThemePreference(workspace.settings.theme);
    globalThis.localStorage?.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspace));
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error('storage', `Failed to persist workspace: ${msg}`);
    return { ok: false, error: `Failed to save workspace locally: ${msg}` };
  }
}

/**
 * Persists the active workspace cleanly:
 * - When an encrypted vault session is unlocked, re-encrypts with the in-memory
 *   AES-256-GCM key and writes ONLY to `lowcon.vault.sealed.v1` (never plaintext).
 * - Otherwise writes to `lowcon.workspace.v1`.
 */
export function persistActiveWorkspace(
  workspace: PersistedWorkspace,
  logger: DiagnosticLogger,
): Promise<{ ok: true } | { ok: false; error: string }> {
  saveThemePreference(workspace.settings.theme);
  const sessionKey = activeVaultSessionKey;
  if (!sessionKey) {
    return Promise.resolve(saveUnsealedWorkspace(workspace, logger));
  }

  const run = async (): Promise<{ ok: true } | { ok: false; error: string }> => {
    try {
      const plaintext = JSON.stringify(workspace);
      const sealed = await encryptVaultStringWithKey(sessionKey, plaintext);
      globalThis.localStorage?.setItem(VAULT_STORAGE_KEY, sealed);
      globalThis.localStorage?.removeItem(WORKSPACE_STORAGE_KEY);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error('vault', `Encrypted workspace persistence failed: ${msg}`);
      return { ok: false, error: `Failed to save encrypted vault locally: ${msg}` };
    }
  };

  const next = encryptedSaveQueue.then(run, run);
  encryptedSaveQueue = next;
  return next;
}

/**
 * Seals the entire persisted workspace with AES-256-GCM + PBKDF2-SHA256,
 * wipes the plaintext localStorage copy, and clears the in-memory session key.
 */
export async function sealWorkspaceVault(
  workspace: PersistedWorkspace,
  passphrase: string,
  logger: DiagnosticLogger,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    saveThemePreference(workspace.settings.theme);
    const updatedWorkspace: PersistedWorkspace = {
      ...workspace,
      settings: {
        ...workspace.settings,
        storageNamespace: 'localStorage://lowcon.vault.sealed.v1 (AES-256-GCM encrypted at rest)',
      },
    };
    const plaintext = JSON.stringify(updatedWorkspace);
    const sealed = await encryptVaultString(passphrase, plaintext);
    globalThis.localStorage?.setItem(VAULT_STORAGE_KEY, sealed);
    globalThis.localStorage?.removeItem(WORKSPACE_STORAGE_KEY);
    activeVaultSessionKey = null;
    logger.info('vault', 'Workspace sealed with AES-256-GCM and plaintext storage purged.');
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error('vault', `Vault seal failed: ${msg}`);
    return { ok: false, error: msg };
  }
}

/**
 * Immediately re-locks an already-active vault session by flushing the latest
 * encrypted snapshot and clearing the in-memory key (no passphrase re-entry required).
 */
export async function lockActiveVaultNow(
  workspace: PersistedWorkspace,
  logger: DiagnosticLogger,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!activeVaultSessionKey) {
    return { ok: false, error: 'Vault encryption is not currently active.' };
  }
  const saved = await persistActiveWorkspace(workspace, logger);
  if (!saved.ok) {
    return saved;
  }
  activeVaultSessionKey = null;
  logger.info('vault', 'Active vault locked and in-memory key cleared.');
  return { ok: true };
}

/**
 * Decrypts and restores the sealed workspace after verifying passphrase integrity.
 * Keeps the derived AES-256-GCM key in memory and NEVER writes plaintext back to localStorage.
 */
export async function unsealWorkspaceVault(
  passphrase: string,
  logger: DiagnosticLogger,
): Promise<{ ok: true; workspace: PersistedWorkspace } | { ok: false; error: string }> {
  try {
    const sealed = globalThis.localStorage?.getItem(VAULT_STORAGE_KEY);
    if (!sealed) {
      return { ok: false, error: 'No sealed vault payload found in local storage.' };
    }
    const { plaintext, sessionKey } = await decryptVaultStringAndKey(passphrase, sealed);
    const rawWorkspace = JSON.parse(plaintext) as PersistedWorkspace;
    const defaults = createDefaultSettings();
    const mergedTheme: ThemeSettings = {
      ...createDefaultTheme(),
      ...(rawWorkspace.settings?.theme ?? {}),
    };
    saveThemePreference(mergedTheme);
    saveTypographyPreference({
      fontFamily: rawWorkspace.settings?.fontFamily,
      fontSize: rawWorkspace.settings?.fontSize,
    });

    const sanitizedSettings = sanitizeLoadedSettings(
      defaults,
      rawWorkspace.settings,
      mergedTheme,
      'localStorage://lowcon.vault.sealed.v1 (AES-256-GCM encrypted at rest)',
    );
    const rawSessions = Array.isArray(rawWorkspace.sessions) ? rawWorkspace.sessions : [];
    const pruned = pruneExpiredSessions(
      rawSessions,
      typeof rawWorkspace.activeSessionId === 'string'
        ? rawWorkspace.activeSessionId
        : rawSessions[0]?.id ?? '',
      sanitizedSettings.chatRetentionPeriod ?? 'forever',
    );

    const workspace: PersistedWorkspace = {
      ...rawWorkspace,
      sessions: pruned.sessions,
      activeSessionId: pruned.activeSessionId,
      models: Array.isArray(rawWorkspace.models)
        ? upgradeBuiltinModelLimits(rawWorkspace.models)
        : createDefaultModels(),
      workspaceFiles: Array.isArray(rawWorkspace.workspaceFiles)
        ? rawWorkspace.workspaceFiles
        : [],
      settings: sanitizedSettings,
      tokenUsage: sanitizeTokenUsageHistory(rawWorkspace.tokenUsage, pruned.sessions),
    };

    activeVaultSessionKey = sessionKey;
    // Ensure no legacy plaintext copy lingers on disk
    globalThis.localStorage?.removeItem(WORKSPACE_STORAGE_KEY);
    logger.info('vault', 'Vault unlocked (data remains AES-256-GCM encrypted at rest).');
    return { ok: true, workspace };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn('vault', `Vault unlock rejected: ${msg}`);
    return { ok: false, error: msg };
  }
}

/**
 * Explicitly disables vault encryption at rest (user opt-out from Settings),
 * moving storage back to standard unsealed localStorage and clearing the vault key.
 */
export function disableVaultEncryption(
  workspace: PersistedWorkspace,
  logger: DiagnosticLogger,
): { ok: true; workspace: PersistedWorkspace } | { ok: false; error: string } {
  const updatedWorkspace: PersistedWorkspace = {
    ...workspace,
    settings: {
      ...workspace.settings,
      storageNamespace:
        'localStorage://lowcon.workspace.v1 (Unsealed — enable Vault for AES-256-GCM at rest)',
    },
  };
  const saveRes = saveUnsealedWorkspace(updatedWorkspace, logger);
  if (!saveRes.ok) {
    return saveRes;
  }
  activeVaultSessionKey = null;
  try {
    globalThis.localStorage?.removeItem(VAULT_STORAGE_KEY);
  } catch {
    // Ignore
  }
  logger.info('vault', 'Vault encryption disabled by user; switched to unsealed local storage.');
  return { ok: true, workspace: updatedWorkspace };
}

/**
 * Permanently erases any sealed vault and local workspace data (recovery path for forgotten passphrase)
 * and returns a fresh default workspace while preserving the user's non-sensitive UI theme preference.
 */
export function resetAndWipeVault(logger?: DiagnosticLogger): PersistedWorkspace {
  activeVaultSessionKey = null;
  try {
    globalThis.localStorage?.removeItem(VAULT_STORAGE_KEY);
    globalThis.localStorage?.removeItem(WORKSPACE_STORAGE_KEY);
  } catch {
    // Ignore
  }
  const fresh = createDefaultWorkspace();
  if (logger) {
    saveUnsealedWorkspace(fresh, logger);
    logger.warn('vault', 'Local vault and workspace erased; initialized a fresh workspace.');
  } else {
    try {
      saveThemePreference(fresh.settings.theme);
      globalThis.localStorage?.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(fresh));
    } catch {
      // Ignore storage quota failures during emergency reset
    }
  }
  return fresh;
}

/** Formats a session transcript cleanly as portable offline Markdown. */
export function formatSessionAsMarkdown(session: Session): string {
  const lines: string[] = [
    `# ${session.title || 'LowCon Session'}`,
    '',
    `> Mode: ${session.kind === 'agent' ? 'Agent' : 'Chat'} · Created ${new Date(session.createdAt).toISOString()}`,
    '',
  ];
  if (session.taskGoal?.trim()) {
    lines.push(`**Task goal:** ${session.taskGoal.trim()}`, '');
  }
  for (const msg of session.messages) {
    if (msg.role === 'system') continue;
    const roleLabel = msg.role === 'user' ? msg.authorName || 'You' : msg.authorName || 'LowCon';
    const meta = msg.modelInfo ? ` (${msg.modelInfo})` : '';
    lines.push(`## ${roleLabel}${meta}`, '');
    if (msg.attachedFiles && msg.attachedFiles.length > 0) {
      lines.push(`_Attached files: ${msg.attachedFiles.map((f) => f.name).join(', ')}_`, '');
    }
    if (msg.attachedImages && msg.attachedImages.length > 0) {
      lines.push(`_Attached images: ${msg.attachedImages.map((img) => img.name).join(', ')}_`, '');
    }
    if (msg.thinkingContent?.trim()) {
      lines.push('<details>', '<summary>Thinking</summary>', '', msg.thinkingContent.trim(), '', '</details>', '');
    }
    lines.push(msg.content.trim() || '*(empty message)*', '');
  }
  return lines.join('\n').trimEnd() + '\n';
}

/** Derives a safe `.md` export filename from a session title. */
export function toSessionMarkdownFilename(session: Session): string {
  const slug = (session.title || 'lowcon-session')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${slug || 'lowcon-session'}.md`;
}

/**
 * Returns true if a session has no messages and no user-configured task goal.
 */
export function isSessionEmpty(session: Session): boolean {
  return session.messages.length === 0 && !session.taskGoal?.trim();
}

/**
 * Reuses an existing empty session of the requested kind when available so
 * repeatedly triggering "New Conversation" never creates duplicate empty sessions.
 */
export function resolveOrCreateEmptySession(
  sessions: Session[],
  kind: SessionKind,
  makeId: () => string = createUuid,
  now = Date.now(),
): { sessions: Session[]; targetSessionId: string; created: boolean } {
  const existingEmpty = sessions.find(
    (s) => (s.kind ?? 'chat') === kind && isSessionEmpty(s),
  );
  if (existingEmpty) {
    return { sessions, targetSessionId: existingEmpty.id, created: false };
  }
  const id = makeId();
  const newSession: Session = {
    id,
    kind,
    title: kind === 'agent' ? 'New agent task' : 'New local session',
    subtitle:
      kind === 'agent'
        ? 'Coding agent workspace with scoped directory explorer, confirmed writes, and check runner.'
        : 'Clean context window. History and memory stay strictly on this device.',
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
  return {
    sessions: [newSession, ...sessions],
    targetSessionId: id,
    created: true,
  };
}
