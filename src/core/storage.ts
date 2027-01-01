import {
  getProjectNameFromPath,
  normalizeProjectPathKey,
} from './agentProjects';
import { deleteIdbItem, getIdbItem, setIdbItem } from './idbStorage';
import { isValidImageDataUrl } from './imageAttachments';
import { sanitizeLocalGgufSettings } from './localGgufConfig';
import { createDefaultLocalImageSettings, sanitizeLocalImageSettings } from './localImage';
import {
  createDefaultProviderEndpoints,
  getLocalProviderMeta,
  LOCAL_PROVIDER_PRESETS,
  resolveBackendType,
} from './localProviders';
import {
  filterVisibleLmModels,
  resolveModelSortOrder,
  sanitizeModelEffortOverrides,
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
  resolveThemePresetId,
} from './theme';
import { createEmptyTokenUsage, sanitizeTokenUsageHistory } from './tokenUsage';
import type {
  AgentProject,
  AppSettings,
  BackendType,
  ChatMessageAlignment,
  ChatRetentionPeriod,
  CompactSidebarPosition,
  FontFamilyPresetId,
  LocalPermissionMode,
  MemoryNote,
  ModelProfile,
  PersistedWorkspace,
  PromptEffortPrompts,
  Session,
  SessionKind,
  SwarmSettings,
  ThemePresetId,
  ThemeSettings,
  VoiceDictationMode,
  VoiceDictationSettings,
  WebSearchProvider,
  WebSearchSettings,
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
const SYNC_META_STORAGE_KEY = 'lowcon.sync.meta.v1';
const ACTIVE_ACCOUNT_STORAGE_KEY = 'lowcon.active_account.v1';
const COMPACT_SIDEBAR_SIZE_STORAGE_KEY = 'lowcon.compact_sidebar_size.v1';
const DEFAULT_BUILTIN_MAX_CONTEXT = 131072;

export const COMPACT_SIDEBAR_DEFAULT_WIDTH = 320;
export const COMPACT_SIDEBAR_MIN_HEIGHT = 240;
export const COMPACT_SIDEBAR_MAX_HEIGHT = 960;

export interface CompactSidebarSize {
  width: number;
  height: number | null;
}

export const DEFAULT_ACCOUNT_ID = 'default';
export const TEST_ACCOUNT_ID = 'test';

export interface WorkspaceAccountInfo {
  id: string;
  label: string;
  isTest: boolean;
  createdAt: number;
}

export interface WorkspaceSyncEnvelope {
  version: 1;
  mode: 'unsealed' | 'sealed';
  updatedAt: number;
  payload: string;
}

export interface SyncMetaState {
  lastSyncedAt: number;
  localUpdatedAt: number;
  hadStoredWorkspaceOnBoot?: boolean;
  serverHydrated?: boolean;
  localDirtyOffline?: boolean;
}

export function sanitizeAccountId(raw?: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_ACCOUNT_ID;
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!cleaned || cleaned.length > 40) return DEFAULT_ACCOUNT_ID;
  return cleaned;
}

export function getUrlPinnedAccountId(): string | null {
  try {
    if (typeof window === 'undefined' || !window.location?.search) return null;
    const raw = new URLSearchParams(window.location.search).get('account');
    return raw ? sanitizeAccountId(raw) : null;
  } catch {
    return null;
  }
}

export function getActiveAccountId(): string {
  const pinned = getUrlPinnedAccountId();
  if (pinned) return pinned;
  try {
    const raw = globalThis.localStorage?.getItem(ACTIVE_ACCOUNT_STORAGE_KEY);
    return raw ? sanitizeAccountId(raw) : DEFAULT_ACCOUNT_ID;
  } catch {
    return DEFAULT_ACCOUNT_ID;
  }
}

export function setActiveAccountId(accountId: string): string {
  const safeId = sanitizeAccountId(accountId);
  try {
    globalThis.localStorage?.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, safeId);
  } catch {
    // Ignore storage quota errors
  }
  return safeId;
}

export function getAccountStorageKeys(accountId = getActiveAccountId()) {
  const safeId = sanitizeAccountId(accountId);
  if (safeId === DEFAULT_ACCOUNT_ID) {
    return {
      accountId: safeId,
      workspace: WORKSPACE_STORAGE_KEY,
      vault: VAULT_STORAGE_KEY,
      theme: THEME_PREF_STORAGE_KEY,
      typography: TYPOGRAPHY_PREF_STORAGE_KEY,
      syncMeta: SYNC_META_STORAGE_KEY,
    };
  }
  const prefix = `lowcon.acct.${safeId}`;
  return {
    accountId: safeId,
    workspace: `${prefix}.workspace.v1`,
    vault: `${prefix}.vault.sealed.v1`,
    theme: `${prefix}.theme.pref.v1`,
    typography: `${prefix}.typography.pref.v1`,
    syncMeta: `${prefix}.sync.meta.v1`,
  };
}

export function readSyncMeta(accountId = getActiveAccountId()): SyncMetaState {
  try {
    const raw = globalThis.localStorage?.getItem(getAccountStorageKeys(accountId).syncMeta);
    if (!raw) return { lastSyncedAt: 0, localUpdatedAt: 0 };
    const parsed = JSON.parse(raw) as Partial<SyncMetaState>;
    return {
      lastSyncedAt: typeof parsed.lastSyncedAt === 'number' ? parsed.lastSyncedAt : 0,
      localUpdatedAt: typeof parsed.localUpdatedAt === 'number' ? parsed.localUpdatedAt : 0,
      hadStoredWorkspaceOnBoot: parsed.hadStoredWorkspaceOnBoot === true,
      serverHydrated: parsed.serverHydrated === true,
      localDirtyOffline: parsed.localDirtyOffline === true,
    };
  } catch {
    return { lastSyncedAt: 0, localUpdatedAt: 0 };
  }
}

function writeSyncMeta(patch: Partial<SyncMetaState>, accountId = getActiveAccountId()): void {
  try {
    const keys = getAccountStorageKeys(accountId);
    const prev = readSyncMeta(accountId);
    globalThis.localStorage?.setItem(keys.syncMeta, JSON.stringify({ ...prev, ...patch }));
  } catch {
    // Ignore storage quota errors for non-critical sync metadata
  }
}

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
    const preset: ThemePresetId =
      theme?.preset !== undefined ? resolveThemePresetId(theme.preset) : defaults.preset;
    const sanitized: ThemeSettings = {
      preset,
      bg: normalizeHexColor(theme?.bg ?? '', defaults.bg),
      surface: normalizeHexColor(theme?.surface ?? '', defaults.surface),
      sidebar: normalizeHexColor(theme?.sidebar ?? '', defaults.sidebar),
      accent: normalizeHexColor(theme?.accent ?? '', defaults.accent),
    };
    globalThis.localStorage?.setItem(getAccountStorageKeys().theme, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota / private mode failures for non-critical theme hint
  }
}

export function loadSavedThemePreference(): ThemeSettings {
  const defaults = createDefaultTheme();
  try {
    const raw = globalThis.localStorage?.getItem(getAccountStorageKeys().theme);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<ThemeSettings>;
    const preset: ThemePresetId =
      parsed?.preset !== undefined ? resolveThemePresetId(parsed.preset) : defaults.preset;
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
    globalThis.localStorage?.setItem(getAccountStorageKeys().typography, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function loadSavedTypographyPreference(): {
  fontFamily: FontFamilyPresetId;
  fontSize: number;
} {
  try {
    const raw = globalThis.localStorage?.getItem(getAccountStorageKeys().typography);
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

export function resolveCompactSidebarPosition(raw?: unknown): CompactSidebarPosition {
  if (raw === 'middle-right' || raw === 'bottom-right') return raw;
  return 'top-right';
}

export function clampCompactSidebarWidth(width: number, maxWidth = 1040): number {
  const effectiveMax = Math.max(260, Math.round(maxWidth));
  if (!Number.isFinite(width)) return Math.min(COMPACT_SIDEBAR_DEFAULT_WIDTH, effectiveMax);
  return Math.max(260, Math.min(effectiveMax, Math.round(width)));
}

export function clampCompactSidebarHeight(
  height: number | null | undefined,
  maxHeight = COMPACT_SIDEBAR_MAX_HEIGHT,
): number | null {
  if (height === null || height === undefined || !Number.isFinite(height)) return null;
  const effectiveMax = Math.max(COMPACT_SIDEBAR_MIN_HEIGHT, Math.round(maxHeight));
  return Math.max(COMPACT_SIDEBAR_MIN_HEIGHT, Math.min(effectiveMax, Math.round(height)));
}

export function loadCompactSidebarSize(): CompactSidebarSize {
  const defaults: CompactSidebarSize = {
    width: COMPACT_SIDEBAR_DEFAULT_WIDTH,
    height: null,
  };
  try {
    const raw = globalThis.localStorage?.getItem(COMPACT_SIDEBAR_SIZE_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<CompactSidebarSize>;
    return {
      width:
        typeof parsed.width === 'number'
          ? clampCompactSidebarWidth(parsed.width)
          : defaults.width,
      height: clampCompactSidebarHeight(parsed.height),
    };
  } catch {
    return defaults;
  }
}

export function saveCompactSidebarSize(size: CompactSidebarSize): void {
  try {
    globalThis.localStorage?.setItem(
      COMPACT_SIDEBAR_SIZE_STORAGE_KEY,
      JSON.stringify({
        width: clampCompactSidebarWidth(size.width),
        height: clampCompactSidebarHeight(size.height),
      }),
    );
  } catch {
    // Ignore storage quota errors for non-sensitive UI geometry
  }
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
    contextLimitMode: 'manual',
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
    mergeToolUseAndThinking: false,
    floatingRightSidebar: true,
    compactSidebarPosition: 'top-right',
    compressedChatBar: false,
    effortLevel: 'medium',
    modelEffortOverrides: {},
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
    localGguf: {
      modelsDir: '',
      llamaServerPath: '',
    },
    localImage: createDefaultLocalImageSettings(),
    swarm: {
      enabled: false,
      workerModelId: '',
      maxWorkersPerBatch: 4,
      maxWorkerToolRounds: 6,
    },
    voiceDictation: {
      mode: 'auto',
      whisperCliPath: '',
      whisperModelPath: '',
      selectedLocalModel: '',
      language: '',
    },
    webSearch: {
      enabled: false,
      provider: 'duckduckgo',
      searxngEndpoint: '',
      allowPageFetch: true,
    },
    mcpServers: [],
  };
}

export function createDefaultModels(): ModelProfile[] {
  return LOCAL_PROVIDER_PRESETS.filter(
    (p) => p.id !== 'custom_local' && p.id !== 'lowcon_local',
  ).map((provider) => {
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
    mergeToolUseAndThinking: rawSettings?.mergeToolUseAndThinking === true,
    floatingRightSidebar: true,
    compactSidebarPosition: resolveCompactSidebarPosition(rawSettings?.compactSidebarPosition),
    compressedChatBar: rawSettings?.compressedChatBar === true,
    modelEffortOverrides: sanitizeModelEffortOverrides(rawSettings?.modelEffortOverrides),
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
    localGguf: sanitizeLocalGgufSettings(rawSettings?.localGguf),
    localImage: sanitizeLocalImageSettings(rawSettings?.localImage),
    contextLimitMode: rawSettings?.contextLimitMode === 'auto' ? 'auto' : 'manual',
    swarm: sanitizeSwarmSettings(rawSettings?.swarm),
    voiceDictation: sanitizeVoiceDictationSettings(rawSettings?.voiceDictation),
    webSearch: sanitizeWebSearchSettings(rawSettings?.webSearch),
  };
}

function sanitizeWebSearchSettings(raw?: Partial<WebSearchSettings>): WebSearchSettings {
  const provider: WebSearchProvider = raw?.provider === 'searxng' ? 'searxng' : 'duckduckgo';
  const searxngEndpoint =
    typeof raw?.searxngEndpoint === 'string'
      ? raw.searxngEndpoint.trim().slice(0, 512)
      : '';
  return {
    enabled: raw?.enabled === true,
    provider,
    searxngEndpoint,
    allowPageFetch: raw?.allowPageFetch !== false,
  };
}

function sanitizeSwarmSettings(raw?: Partial<SwarmSettings>): SwarmSettings {
  const clampInt = (val: unknown, min: number, max: number, fallback: number): number =>
    typeof val === 'number' && Number.isFinite(val)
      ? Math.max(min, Math.min(max, Math.floor(val)))
      : fallback;
  return {
    enabled: raw?.enabled === true,
    workerModelId: typeof raw?.workerModelId === 'string' ? raw.workerModelId.trim().slice(0, 512) : '',
    maxWorkersPerBatch: clampInt(raw?.maxWorkersPerBatch, 1, 8, 4),
    maxWorkerToolRounds: clampInt(raw?.maxWorkerToolRounds, 2, 24, 8),
  };
}

function sanitizeVoiceDictationSettings(
  raw?: Partial<VoiceDictationSettings>,
): VoiceDictationSettings {
  const mode: VoiceDictationMode =
    raw?.mode === 'local_whisper' || raw?.mode === 'browser' || raw?.mode === 'auto'
      ? raw.mode
      : 'auto';
  const cleanStr = (v: unknown, maxLen: number) =>
    typeof v === 'string' ? v.trim().slice(0, maxLen) : '';
  return {
    mode,
    whisperCliPath: cleanStr(raw?.whisperCliPath, 1024),
    whisperModelPath: cleanStr(raw?.whisperModelPath, 1024),
    selectedLocalModel: cleanStr(raw?.selectedLocalModel, 1024),
    language: cleanStr(raw?.language, 24),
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
    agentProjects: [],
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

/**
 * Creates a completely fresh, empty workspace for isolated test/secondary accounts
 * with zero personal data, zero pre-seeded memory notes, and default settings.
 */
export function createEmptyAccountWorkspace(accountId = TEST_ACCOUNT_ID): PersistedWorkspace {
  const now = Date.now();
  const initialSessionId = createUuid();
  const safeId = sanitizeAccountId(accountId);
  const keys = getAccountStorageKeys(safeId);
  const models = createDefaultModels();
  const defaultTheme = createDefaultTheme();
  const initialSession: Session = {
    id: initialSessionId,
    kind: 'chat',
    title: safeId === TEST_ACCOUNT_ID ? 'Fresh test session' : 'New local session',
    subtitle: 'Isolated empty workspace. Nothing is shared with other local accounts.',
    createdAt: now,
    updatedAt: now,
    messages: [],
  };

  return {
    version: 1,
    sessions: [initialSession],
    activeSessionId: initialSessionId,
    agentProjects: [],
    models,
    activeModelId: models[0].id,
    memoryNotes: [],
    workspaceFiles: [],
    settings: {
      ...createDefaultSettings(),
      storageNamespace: `localStorage://${keys.workspace} (Unsealed — Account: ${safeId})`,
      theme: defaultTheme,
      userProfile: {
        username: '',
        customSystemPrompt: '',
      },
    },
    tokenUsage: createEmptyTokenUsage(),
  };
}

export function createWorkspaceStarterForAccount(accountId = getActiveAccountId()): PersistedWorkspace {
  const safeId = sanitizeAccountId(accountId);
  return safeId === DEFAULT_ACCOUNT_ID
    ? createDefaultWorkspace()
    : createEmptyAccountWorkspace(safeId);
}

export function isVaultSealed(accountId = getActiveAccountId()): boolean {
  try {
    return Boolean(globalThis.localStorage?.getItem(getAccountStorageKeys(accountId).vault));
  } catch {
    return false;
  }
}

export function sanitizeAgentProjects(raw: unknown): AgentProject[] {
  if (!Array.isArray(raw)) return [];
  const byRootKey = new Map<string, AgentProject>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<AgentProject>;
    const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    const rootDir = typeof candidate.rootDir === 'string' ? candidate.rootDir.trim() : '';
    if (!id || !rootDir) continue;
    const key = normalizeProjectPathKey(rootDir);
    if (!key) continue;
    const createdAt =
      typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
        ? candidate.createdAt
        : Date.now();
    const updatedAt =
      typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
        ? candidate.updatedAt
        : undefined;
    const name =
      typeof candidate.name === 'string' && candidate.name.trim()
        ? candidate.name.trim()
        : getProjectNameFromPath(rootDir);
    const next: AgentProject = {
      id,
      name,
      rootDir,
      createdAt,
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    };
    const existing = byRootKey.get(key);
    if (!existing) {
      byRootKey.set(key, next);
    } else {
      const exTs = existing.updatedAt ?? existing.createdAt;
      const nextTs = next.updatedAt ?? next.createdAt;
      if (nextTs >= exTs) {
        byRootKey.set(key, next);
      }
    }
  }
  return [...byRootKey.values()];
}

export function normalizeUnsealedWorkspaceObject(
  parsed: Partial<PersistedWorkspace>,
  logger: DiagnosticLogger,
): { workspace: PersistedWorkspace; prunedCount: number } {
  if (!parsed || !Array.isArray(parsed.sessions) || parsed.sessions.length === 0) {
    throw new Error('Stored workspace is missing sessions array.');
  }

  const agentProjects = sanitizeAgentProjects(parsed.agentProjects);
  const validProjectIds = new Set(agentProjects.map((p) => p.id));

  const normalizedSessions: Session[] = parsed.sessions.map((s) => {
    const projectId =
      typeof s.projectId === 'string' && validProjectIds.has(s.projectId)
        ? s.projectId
        : undefined;
    const rest = { ...s };
    if (projectId) {
      rest.projectId = projectId;
    } else {
      delete rest.projectId;
    }
    return {
      ...rest,
      ...(s.isPinned === true ? { isPinned: true } : {}),
      ...(s.isPinned !== true && 'isPinned' in s ? { isPinned: false } : {}),
      messages: Array.isArray(s.messages) ? s.messages : [],
    };
  });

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
    normalizedSessions.some((s) => s.id === parsed.activeSessionId)
      ? parsed.activeSessionId
      : normalizedSessions[0].id;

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
    normalizedSessions,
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
    activeAgentSessionId:
      typeof parsed.activeAgentSessionId === 'string' &&
      pruned.sessions.some((s) => s.id === parsed.activeAgentSessionId)
        ? parsed.activeAgentSessionId
        : undefined,
    agentProjects,
    models,
    activeModelId,
    memoryNotes: Array.isArray(parsed.memoryNotes) ? parsed.memoryNotes : defaults.memoryNotes,
    workspaceFiles: Array.isArray(parsed.workspaceFiles) ? parsed.workspaceFiles : [],
    settings: sanitizedSettings,
    tokenUsage: sanitizeTokenUsageHistory(parsed.tokenUsage, pruned.sessions),
  };

  return { workspace: loadedWorkspace, prunedCount: pruned.removedCount };
}

export function loadUnsealedWorkspace(
  logger: DiagnosticLogger,
  accountId = getActiveAccountId(),
): {
  workspace: PersistedWorkspace;
  storageWarning?: string;
} {
  const keys = getAccountStorageKeys(accountId);
  try {
    const raw = globalThis.localStorage?.getItem(keys.workspace);
    if (!raw) {
      const fresh = createWorkspaceStarterForAccount(keys.accountId);
      saveThemePreference(fresh.settings.theme);
      globalThis.localStorage?.setItem(keys.workspace, JSON.stringify(fresh));
      writeSyncMeta({ hadStoredWorkspaceOnBoot: false }, keys.accountId);
      return { workspace: fresh };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspace>;
    const { workspace: loadedWorkspace, prunedCount } = normalizeUnsealedWorkspaceObject(
      parsed,
      logger,
    );
    writeSyncMeta({ hadStoredWorkspaceOnBoot: true }, keys.accountId);
    if (prunedCount > 0) {
      saveUnsealedWorkspace(loadedWorkspace, logger, keys.accountId);
    }
    return { workspace: loadedWorkspace };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error('storage', `Failed to load persisted workspace: ${msg}`);
    return {
      workspace: createWorkspaceStarterForAccount(keys.accountId),
      storageWarning: `Local storage could not be read (${msg}). Initialized a fresh local workspace.`,
    };
  }
}

export interface WorkspaceBackupEnvelope {
  app: 'LowCon';
  formatVersion: 1;
  exportedAt: number;
  accountId: string;
  workspace: PersistedWorkspace;
}

export interface WorkspaceBackupStats {
  sessions: number;
  messages: number;
  memoryNotes: number;
  workspaceFiles: number;
  models: number;
}

export function createWorkspaceBackupJson(
  workspace: PersistedWorkspace,
  accountId = getActiveAccountId(),
): string {
  const envelope: WorkspaceBackupEnvelope = {
    app: 'LowCon',
    formatVersion: 1,
    exportedAt: Date.now(),
    accountId: sanitizeAccountId(accountId),
    workspace,
  };
  return JSON.stringify(envelope, null, 2);
}

export function parseWorkspaceBackupJson(
  rawText: string,
  logger: DiagnosticLogger,
):
  | {
      ok: true;
      workspace: PersistedWorkspace;
      stats: WorkspaceBackupStats;
      exportedAt: number;
      accountId: string;
    }
  | { ok: false; error: string } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: 'Backup file is empty.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: 'Backup file is not valid JSON.' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Backup file must contain a JSON object.' };
  }
  const obj = parsed as Partial<WorkspaceBackupEnvelope> & Partial<PersistedWorkspace>;
  const candidate =
    obj.app === 'LowCon' && obj.workspace && typeof obj.workspace === 'object'
      ? obj.workspace
      : obj;
  try {
    const { workspace } = normalizeUnsealedWorkspaceObject(candidate, logger);
    const messages = workspace.sessions.reduce((sum, s) => sum + (s.messages?.length ?? 0), 0);
    return {
      ok: true,
      workspace,
      stats: {
        sessions: workspace.sessions.length,
        messages,
        memoryNotes: workspace.memoryNotes.length,
        workspaceFiles: workspace.workspaceFiles?.length ?? 0,
        models: workspace.models.length,
      },
      exportedAt: typeof obj.exportedAt === 'number' ? obj.exportedAt : Date.now(),
      accountId: typeof obj.accountId === 'string' ? sanitizeAccountId(obj.accountId) : DEFAULT_ACCOUNT_ID,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Invalid LowCon backup: ${msg}` };
  }
}

export function applyWorkspaceBackupImport(
  current: PersistedWorkspace,
  imported: PersistedWorkspace,
  mode: 'replace' | 'merge',
): PersistedWorkspace {
  if (mode === 'replace') {
    return imported;
  }
  return mergeWorkspacesForSync(current, imported);
}

export function saveUnsealedWorkspace(
  workspace: PersistedWorkspace,
  logger: DiagnosticLogger,
  accountId = getActiveAccountId(),
  updatedAt = Date.now(),
): { ok: true } | { ok: false; error: string } {
  const keys = getAccountStorageKeys(accountId);
  let serialized = '';
  try {
    saveThemePreference(workspace.settings.theme);
    serialized = JSON.stringify(workspace);
    globalThis.localStorage?.setItem(keys.workspace, serialized);
    writeSyncMeta({ localUpdatedAt: updatedAt }, keys.accountId);
    void setIdbItem(keys.workspace, serialized);
    void setIdbItem(`${keys.workspace}.updatedAt`, String(updatedAt));
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error('storage', `Failed to persist workspace: ${msg}`);
    return { ok: false, error: `Failed to save workspace locally: ${msg}` };
  }
}

/**
 * Loads an unsealed workspace snapshot from IndexedDB when `localStorage` is missing
 * (e.g., evicted or overflowed >5–10 MB quota) or when IndexedDB holds a strictly newer copy.
 */
export async function hydrateWorkspaceFromIdb(
  logger: DiagnosticLogger,
  accountId = getActiveAccountId(),
): Promise<{ hydrated: true; workspace: PersistedWorkspace } | { hydrated: false }> {
  if (isVaultModeActive() || isVaultSealed(accountId)) {
    return { hydrated: false };
  }
  const keys = getAccountStorageKeys(accountId);
  const [idbVault, idbWorkspace, idbUpdatedRaw] = await Promise.all([
    getIdbItem(keys.vault),
    getIdbItem(keys.workspace),
    getIdbItem(`${keys.workspace}.updatedAt`),
  ]);
  if (idbVault || !idbWorkspace) {
    return { hydrated: false };
  }
  let lsRaw: string | null = null;
  try {
    lsRaw = globalThis.localStorage?.getItem(keys.workspace) ?? null;
  } catch {
    lsRaw = null;
  }
  const idbUpdatedAt = Number(idbUpdatedRaw || 0);
  const syncMeta = readSyncMeta(keys.accountId);
  const shouldHydrate = !lsRaw || (idbUpdatedAt > 0 && idbUpdatedAt > syncMeta.localUpdatedAt);
  if (!shouldHydrate) {
    return { hydrated: false };
  }
  try {
    const parsed = JSON.parse(idbWorkspace) as Partial<PersistedWorkspace>;
    const { workspace } = normalizeUnsealedWorkspaceObject(parsed, logger);
    if (idbUpdatedAt > 0) {
      writeSyncMeta({ localUpdatedAt: idbUpdatedAt }, keys.accountId);
    }
    logger.info('storage', 'Hydrated workspace from IndexedDB overflow storage.');
    return { hydrated: true, workspace };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn('storage', `Ignored unreadable IndexedDB workspace snapshot: ${msg}`);
    return { hydrated: false };
  }
}

function getWorkspaceLatestActivityTimestamp(ws: PersistedWorkspace): number {
  let maxTs = 0;
  for (const s of ws.sessions ?? []) {
    maxTs = Math.max(maxTs, s.updatedAt || 0, s.createdAt || 0);
  }
  for (const n of ws.memoryNotes ?? []) {
    maxTs = Math.max(maxTs, n.updatedAt || 0, n.createdAt || 0);
  }
  for (const f of ws.workspaceFiles ?? []) {
    maxTs = Math.max(maxTs, f.updatedAt || 0, f.createdAt || 0);
  }
  return maxTs;
}

export function isStarterDefaultNote(note: MemoryNote): boolean {
  return (
    note.id === 'note_rule_history' ||
    note.id === 'note_deterministic_packing' ||
    note.id === 'mem_budget_invariant' ||
    note.id === 'mem_loopback_rule' ||
    note.id === 'mem_gguf_tip'
  );
}

export function isUntouchedStarterWorkspace(ws: PersistedWorkspace): boolean {
  const sessions = ws.sessions ?? [];
  const hasRealSession = sessions.some((s) => s.messages.length > 0 || Boolean(s.taskGoal?.trim()));
  const notes = ws.memoryNotes ?? [];
  const hasUserNote = notes.some((n) => !isStarterDefaultNote(n));
  return !hasRealSession && !hasUserNote && (ws.workspaceFiles?.length ?? 0) === 0;
}

/**
 * Deterministically merges two unsealed workspaces (e.g. from the `.bat` browser origin
 * and the packaged `.exe` Electron origin) so memory notes, sessions, workspace files,
 * and model customizations from both environments are preserved without duplicates.
 */
export function mergeWorkspacesForSync(
  primary: PersistedWorkspace,
  secondary: PersistedWorkspace,
): PersistedWorkspace {
  const primaryTs = getWorkspaceLatestActivityTimestamp(primary);
  const secondaryTs = getWorkspaceLatestActivityTimestamp(secondary);
  const newer = secondaryTs > primaryTs ? secondary : primary;
  const older = secondaryTs > primaryTs ? primary : secondary;

  // Merge Memory Notes (by id, plus exact content+title dedupe)
  const noteById = new Map<string, MemoryNote>();
  const secondaryNotes = secondary.memoryNotes ?? [];
  const primaryNotes = primary.memoryNotes ?? [];
  for (const note of [...(older.memoryNotes ?? []), ...(newer.memoryNotes ?? [])]) {
    const existing = noteById.get(note.id);
    if (!existing) {
      noteById.set(note.id, note);
    } else {
      const exTs = existing.updatedAt || existing.createdAt || 0;
      const nextTs = note.updatedAt || note.createdAt || 0;
      noteById.set(note.id, nextTs >= exTs ? note : existing);
    }
  }
  const dedupedNotes: MemoryNote[] = [];
  const seenNoteSignatures = new Set<string>();
  const allNotesSorted = [...noteById.values()].sort(
    (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0),
  );
  const hasNonStarterNotes = allNotesSorted.some((n) => !isStarterDefaultNote(n));
  for (const note of allNotesSorted) {
    // Drop default seed copies if one side already has customized/user notes and starter duplicates differ only in timestamp
    if (
      hasNonStarterNotes &&
      isStarterDefaultNote(note) &&
      !primaryNotes.some((n) => n.id === note.id) &&
      !secondaryNotes.some((n) => n.id === note.id)
    ) {
      continue;
    }
    const sig = `${note.title.trim().toLowerCase()}::${note.content.trim().toLowerCase()}`;
    if (seenNoteSignatures.has(sig)) continue;
    seenNoteSignatures.add(sig);
    dedupedNotes.push(note);
  }

  // Merge Agent Projects by normalized rootDir, keeping a map to remap duplicate IDs
  const projectByRootKey = new Map<string, AgentProject>();
  const projectIdRemap = new Map<string, string>();
  for (const rawProject of [
    ...sanitizeAgentProjects(older.agentProjects),
    ...sanitizeAgentProjects(newer.agentProjects),
  ]) {
    const key = normalizeProjectPathKey(rawProject.rootDir);
    const existing = projectByRootKey.get(key);
    if (!existing) {
      projectByRootKey.set(key, rawProject);
    } else {
      const exTs = existing.updatedAt ?? existing.createdAt;
      const nextTs = rawProject.updatedAt ?? rawProject.createdAt;
      const winner = nextTs >= exTs ? rawProject : existing;
      const loser = winner === rawProject ? existing : rawProject;
      projectByRootKey.set(key, winner);
      if (loser.id !== winner.id) {
        projectIdRemap.set(loser.id, winner.id);
      }
    }
  }
  const mergedProjects = [...projectByRootKey.values()];
  const mergedProjectIds = new Set(mergedProjects.map((p) => p.id));

  // Merge Sessions (by id, keeping richer / more recent version)
  const sessionMap = new Map<string, Session>();
  for (const rawSession of [...(older.sessions ?? []), ...(newer.sessions ?? [])]) {
    const mappedProjectId = rawSession.projectId
      ? (projectIdRemap.get(rawSession.projectId) ?? rawSession.projectId)
      : undefined;
    const validProjectId =
      mappedProjectId && mergedProjectIds.has(mappedProjectId) ? mappedProjectId : undefined;
    const s: Session = validProjectId
      ? { ...rawSession, projectId: validProjectId }
      : (() => {
          const copy = { ...rawSession };
          delete copy.projectId;
          return copy;
        })();
    const existing = sessionMap.get(s.id);
    if (!existing) {
      sessionMap.set(s.id, s);
      continue;
    }
    const exLen = existing.messages?.length ?? 0;
    const nextLen = s.messages?.length ?? 0;
    if (nextLen > exLen || (nextLen === exLen && (s.updatedAt || 0) >= (existing.updatedAt || 0))) {
      sessionMap.set(s.id, s);
    }
  }
  const allSessions = [...sessionMap.values()];
  const hasNonEmptySessions = allSessions.some((s) => s.messages.length > 0);
  const filteredSessions = (
    hasNonEmptySessions
      ? allSessions.filter(
          (s) => s.messages.length > 0 || s.id === newer.activeSessionId || s.id === newer.activeAgentSessionId,
        )
      : allSessions
  ).sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));

  const finalSessions =
    filteredSessions.length > 0 ? filteredSessions : (newer.sessions ?? []);

  // Merge Workspace Files by id (preferring newer updatedAt)
  const fileMap = new Map<string, NonNullable<PersistedWorkspace['workspaceFiles']>[number]>();
  for (const wf of [...(older.workspaceFiles ?? []), ...(newer.workspaceFiles ?? [])]) {
    const existing = fileMap.get(wf.id);
    if (!existing || (wf.updatedAt || 0) >= (existing.updatedAt || 0)) {
      fileMap.set(wf.id, wf);
    }
  }

  // Merge Model Profiles by id
  const modelMap = new Map<string, ModelProfile>();
  for (const m of [...(older.models ?? []), ...(newer.models ?? [])]) {
    modelMap.set(m.id, m);
  }
  const mergedModels = [...modelMap.values()];

  const mergedPinned = sanitizePinnedModels([
    ...(newer.settings.pinnedModels ?? []),
    ...(older.settings.pinnedModels ?? []),
  ]);
  const mergedConnected = Array.from(
    new Set([
      ...(older.settings.connectedLmModels ?? []),
      ...(newer.settings.connectedLmModels ?? []),
    ]),
  );

  const mergedSettings: AppSettings = {
    ...older.settings,
    ...newer.settings,
    pinnedModels: mergedPinned,
    connectedLmModels: mergedConnected,
    localGguf: sanitizeLocalGgufSettings({
      ...(older.settings.localGguf ?? { modelsDir: '' }),
      ...(newer.settings.localGguf ?? { modelsDir: '' }),
      modelsDir:
        newer.settings.localGguf?.modelsDir?.trim() ||
        older.settings.localGguf?.modelsDir?.trim() ||
        '',
      llamaServerPath:
        newer.settings.localGguf?.llamaServerPath?.trim() ||
        older.settings.localGguf?.llamaServerPath?.trim() ||
        '',
      modelLoadOverrides: {
        ...(older.settings.localGguf?.modelLoadOverrides ?? {}),
        ...(newer.settings.localGguf?.modelLoadOverrides ?? {}),
      },
    }),
    localImage: sanitizeLocalImageSettings({
      ...(older.settings.localImage ?? { enabled: false }),
      ...(newer.settings.localImage ?? { enabled: false }),
      sdServerPath:
        newer.settings.localImage?.sdServerPath?.trim() ||
        older.settings.localImage?.sdServerPath?.trim() ||
        '',
      modelsDir:
        newer.settings.localImage?.modelsDir?.trim() ||
        older.settings.localImage?.modelsDir?.trim() ||
        '',
      modelOverrides: {
        ...(older.settings.localImage?.modelOverrides ?? {}),
        ...(newer.settings.localImage?.modelOverrides ?? {}),
      },
    }),
    voiceDictation: sanitizeVoiceDictationSettings({
      ...(older.settings.voiceDictation ?? {}),
      ...(newer.settings.voiceDictation ?? {}),
    }),
    modelDisplayAliases: {
      ...(older.settings.modelDisplayAliases ?? {}),
      ...(newer.settings.modelDisplayAliases ?? {}),
    },
    modelIconOverrides: {
      ...(older.settings.modelIconOverrides ?? {}),
      ...(newer.settings.modelIconOverrides ?? {}),
    },
    modelEffortOverrides: sanitizeModelEffortOverrides({
      ...(older.settings.modelEffortOverrides ?? {}),
      ...(newer.settings.modelEffortOverrides ?? {}),
    }),
  };

  const activeSessionId = finalSessions.some((s) => s.id === newer.activeSessionId)
    ? newer.activeSessionId
    : finalSessions[0].id;
  const activeAgentSessionId =
    newer.activeAgentSessionId && finalSessions.some((s) => s.id === newer.activeAgentSessionId)
      ? newer.activeAgentSessionId
      : finalSessions.find((s) => s.kind === 'agent')?.id;

  return {
    version: 1,
    sessions: finalSessions,
    activeSessionId,
    activeAgentSessionId,
    agentProjects: mergedProjects,
    models: mergedModels.length > 0 ? mergedModels : newer.models,
    activeModelId: mergedModels.some((m) => m.id === newer.activeModelId)
      ? newer.activeModelId
      : mergedModels[0].id,
    memoryNotes: dedupedNotes,
    workspaceFiles: [...fileMap.values()],
    settings: mergedSettings,
    tokenUsage: sanitizeTokenUsageHistory(
      (newer.tokenUsage?.totalLifetimeTokens ?? 0) >= (older.tokenUsage?.totalLifetimeTokens ?? 0)
        ? newer.tokenUsage
        : older.tokenUsage,
      finalSessions,
    ),
  };
}

export async function pushWorkspaceSyncEnvelope(
  envelope: WorkspaceSyncEnvelope,
  options?: { keepalive?: boolean; accountId?: string },
): Promise<boolean> {
  if (typeof fetch !== 'function' || typeof window === 'undefined') return false;
  const accountId = sanitizeAccountId(options?.accountId ?? getActiveAccountId());
  try {
    const resp = await fetch(`/api/workspace/sync?account=${encodeURIComponent(accountId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope),
      keepalive: Boolean(options?.keepalive),
    });
    if (resp.ok) {
      let syncedAt = envelope.updatedAt;
      try {
        const json = (await resp.json()) as { state?: { updatedAt?: number } };
        if (typeof json?.state?.updatedAt === 'number' && Number.isFinite(json.state.updatedAt)) {
          syncedAt = json.state.updatedAt;
        }
      } catch {
        // Ignore optional response JSON parse errors
      }
      writeSyncMeta(
        {
          lastSyncedAt: syncedAt,
          localUpdatedAt: syncedAt,
          serverHydrated: true,
          localDirtyOffline: false,
        },
        accountId,
      );
      return true;
    }
    writeSyncMeta({ localDirtyOffline: true }, accountId);
    return false;
  } catch {
    // Running standalone in headless test or backend offline — mark dirty offline so edits survive reconnect
    writeSyncMeta({ localDirtyOffline: true }, accountId);
    return false;
  }
}

/**
 * Flushes an unsealed workspace snapshot synchronously to localStorage and keeps disk sync alive
 * right before page/window unload.
 */
export function flushUnsealedWorkspaceOnExit(
  workspace: PersistedWorkspace,
  accountId = getActiveAccountId(),
): void {
  const keys = getAccountStorageKeys(accountId);
  try {
    const ts = Date.now();
    const payload = JSON.stringify(workspace);
    globalThis.localStorage?.setItem(keys.workspace, payload);
    writeSyncMeta({ localUpdatedAt: ts }, keys.accountId);
    const envelope: WorkspaceSyncEnvelope = {
      version: 1,
      mode: 'unsealed',
      updatedAt: ts,
      payload,
    };
    const body = JSON.stringify(envelope);
    const syncUrl = `/api/workspace/sync?account=${encodeURIComponent(keys.accountId)}`;
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const beaconPayload =
        typeof Blob === 'function' ? new Blob([body], { type: 'application/json' }) : body;
      if (navigator.sendBeacon(syncUrl, beaconPayload)) {
        return;
      }
    }
    void pushWorkspaceSyncEnvelope(envelope, {
      keepalive: body.length < 60_000,
      accountId: keys.accountId,
    });
  } catch {
    // Ignore exit storage quota errors
  }
}

/**
 * Updates a locally locked vault envelope if the canonical server copy has a newer sealed payload.
 */
export async function syncSealedVaultWhenLocked(
  accountId = getActiveAccountId(),
): Promise<boolean> {
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    return false;
  }
  const keys = getAccountStorageKeys(accountId);
  try {
    const resp = await fetch(`/api/workspace/sync?account=${encodeURIComponent(keys.accountId)}`, {
      cache: 'no-store',
    });
    if (!resp.ok) return false;
    const json = (await resp.json()) as {
      ok?: boolean;
      state?: WorkspaceSyncEnvelope | null;
    };
    const remote = json?.state;
    if (!remote || remote.mode !== 'sealed') return false;
    const existingVault = globalThis.localStorage?.getItem(keys.vault);
    const syncMeta = readSyncMeta(keys.accountId);
    if (
      !existingVault ||
      (remote.updatedAt > syncMeta.lastSyncedAt && remote.payload !== existingVault)
    ) {
      globalThis.localStorage?.setItem(keys.vault, remote.payload);
      globalThis.localStorage?.removeItem(keys.workspace);
      writeSyncMeta(
        {
          lastSyncedAt: remote.updatedAt,
          localUpdatedAt: remote.updatedAt,
          hadStoredWorkspaceOnBoot: true,
          serverHydrated: true,
          localDirtyOffline: false,
        },
        keys.accountId,
      );
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Pulls canonical disk sync state (isolated per account across `.bat` web server and `.exe`)
 * and adopts or merges unsealed/sealed workspace state transparently.
 */
export async function syncWorkspaceWithServer(
  currentWorkspace: PersistedWorkspace,
  logger: DiagnosticLogger,
  accountId = getActiveAccountId(),
): Promise<{ workspace: PersistedWorkspace; changed: boolean } | { vaultSealedFromServer: true }> {
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    return { workspace: currentWorkspace, changed: false };
  }
  const keys = getAccountStorageKeys(accountId);
  try {
    const resp = await fetch(`/api/workspace/sync?account=${encodeURIComponent(keys.accountId)}`, {
      cache: 'no-store',
    });
    if (!resp.ok) {
      return { workspace: currentWorkspace, changed: false };
    }
    const json = (await resp.json()) as {
      ok?: boolean;
      state?: WorkspaceSyncEnvelope | null;
    };
    const remote = json?.state;
    const syncMeta = readSyncMeta(keys.accountId);
    const now = Date.now();

    if (!remote) {
      const payload = JSON.stringify(currentWorkspace);
      const ts = Math.max(now, syncMeta.localUpdatedAt || 0);
      const pushed = await pushWorkspaceSyncEnvelope(
        { version: 1, mode: 'unsealed', updatedAt: ts, payload },
        { accountId: keys.accountId },
      );
      writeSyncMeta(
        {
          hadStoredWorkspaceOnBoot: true,
          ...(pushed ? { lastSyncedAt: ts, localUpdatedAt: ts, serverHydrated: true, localDirtyOffline: false } : {}),
        },
        keys.accountId,
      );
      return { workspace: currentWorkspace, changed: false };
    }

    if (remote.mode === 'sealed') {
      const existingVault = globalThis.localStorage?.getItem(keys.vault);
      if (
        !existingVault ||
        (remote.updatedAt > syncMeta.lastSyncedAt && remote.payload !== existingVault)
      ) {
        activeVaultSessionKey = null;
        globalThis.localStorage?.setItem(keys.vault, remote.payload);
        globalThis.localStorage?.removeItem(keys.workspace);
        writeSyncMeta(
          {
            lastSyncedAt: remote.updatedAt,
            localUpdatedAt: remote.updatedAt,
            hadStoredWorkspaceOnBoot: true,
            serverHydrated: true,
            localDirtyOffline: false,
          },
          keys.accountId,
        );
        return { vaultSealedFromServer: true };
      }
      writeSyncMeta(
        {
          lastSyncedAt: Math.max(syncMeta.lastSyncedAt, remote.updatedAt),
          hadStoredWorkspaceOnBoot: true,
          serverHydrated: true,
          localDirtyOffline: false,
        },
        keys.accountId,
      );
      return { workspace: currentWorkspace, changed: false };
    }

    const parsedRemote = JSON.parse(remote.payload) as Partial<PersistedWorkspace>;
    const { workspace: normalizedRemote } = normalizeUnsealedWorkspaceObject(parsedRemote, logger);
    const localDirtyOffline = syncMeta.localDirtyOffline === true;
    const serializedCurrent = JSON.stringify(currentWorkspace);
    const serializedRemote = JSON.stringify(normalizedRemote);

    // Adopt canonical server state unconditionally whenever local was not intentionally modified offline
    // (covers fresh installs, untouched starters, and stale localStorage from mismatched `.exe`/`.bat` builds).
    if (!localDirtyOffline || isUntouchedStarterWorkspace(currentWorkspace)) {
      if (
        syncMeta.serverHydrated &&
        remote.updatedAt === syncMeta.lastSyncedAt &&
        syncMeta.localUpdatedAt <= syncMeta.lastSyncedAt &&
        serializedRemote === serializedCurrent
      ) {
        return { workspace: currentWorkspace, changed: false };
      }
      saveThemePreference(normalizedRemote.settings.theme);
      saveTypographyPreference({
        fontFamily: normalizedRemote.settings.fontFamily,
        fontSize: normalizedRemote.settings.fontSize,
      });
      globalThis.localStorage?.setItem(keys.workspace, serializedRemote);
      writeSyncMeta(
        {
          hadStoredWorkspaceOnBoot: true,
          serverHydrated: true,
          localDirtyOffline: false,
          lastSyncedAt: remote.updatedAt,
          localUpdatedAt: remote.updatedAt,
        },
        keys.accountId,
      );
      return { workspace: normalizedRemote, changed: serializedRemote !== serializedCurrent };
    }

    // Genuine offline edits exist locally: merge safely with server state and push combined result
    const merged = mergeWorkspacesForSync(currentWorkspace, normalizedRemote);
    const serialized = JSON.stringify(merged);
    const changed = serialized !== serializedCurrent;
    if (changed) {
      saveThemePreference(merged.settings.theme);
      saveTypographyPreference({
        fontFamily: merged.settings.fontFamily,
        fontSize: merged.settings.fontSize,
      });
      globalThis.localStorage?.setItem(keys.workspace, serialized);
    }
    const nextTs = Math.max(now, remote.updatedAt, syncMeta.localUpdatedAt);
    if (serialized !== serializedRemote) {
      await pushWorkspaceSyncEnvelope(
        {
          version: 1,
          mode: 'unsealed',
          updatedAt: nextTs,
          payload: serialized,
        },
        { accountId: keys.accountId },
      );
    } else {
      writeSyncMeta(
        {
          hadStoredWorkspaceOnBoot: true,
          serverHydrated: true,
          localDirtyOffline: false,
          lastSyncedAt: nextTs,
          localUpdatedAt: nextTs,
        },
        keys.accountId,
      );
    }
    return { workspace: merged, changed };
  } catch {
    return { workspace: currentWorkspace, changed: false };
  }
}

export async function fetchWorkspaceAccountsApi(): Promise<{
  activeAccountId: string;
  accounts: WorkspaceAccountInfo[];
} | null> {
  if (typeof fetch !== 'function' || typeof window === 'undefined') return null;
  try {
    const resp = await fetch('/api/accounts', { cache: 'no-store' });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      ok?: boolean;
      activeAccountId?: string;
      accounts?: WorkspaceAccountInfo[];
    };
    if (!data?.ok || !Array.isArray(data.accounts)) return null;
    return {
      activeAccountId: sanitizeAccountId(data.activeAccountId),
      accounts: data.accounts,
    };
  } catch {
    return null;
  }
}

export async function selectWorkspaceAccountApi(accountId: string): Promise<{
  ok: boolean;
  activeAccountId?: string;
  accounts?: WorkspaceAccountInfo[];
  error?: string;
}> {
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    return { ok: true, activeAccountId: sanitizeAccountId(accountId) };
  }
  try {
    const resp = await fetch('/api/accounts/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId: sanitizeAccountId(accountId) }),
    });
    return (await resp.json()) as {
      ok: boolean;
      activeAccountId?: string;
      accounts?: WorkspaceAccountInfo[];
      error?: string;
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function createWorkspaceAccountApi(label: string): Promise<{
  ok: boolean;
  account?: WorkspaceAccountInfo;
  activeAccountId?: string;
  accounts?: WorkspaceAccountInfo[];
  error?: string;
}> {
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    return { ok: false, error: 'Backend account store unavailable.' };
  }
  try {
    const resp = await fetch('/api/accounts/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label, isTest: false }),
    });
    return (await resp.json()) as {
      ok: boolean;
      account?: WorkspaceAccountInfo;
      activeAccountId?: string;
      accounts?: WorkspaceAccountInfo[];
      error?: string;
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function resetIsolatedAccountWorkspace(
  accountId: string,
  logger: DiagnosticLogger,
): Promise<{ ok: true; workspace: PersistedWorkspace } | { ok: false; error: string }> {
  const safeId = sanitizeAccountId(accountId);
  if (safeId === DEFAULT_ACCOUNT_ID) {
    return { ok: false, error: 'Personal default account cannot be reset as a test account.' };
  }
  const keys = getAccountStorageKeys(safeId);
  try {
    globalThis.localStorage?.removeItem(keys.vault);
    globalThis.localStorage?.removeItem(keys.workspace);
    globalThis.localStorage?.removeItem(keys.syncMeta);
    globalThis.localStorage?.removeItem(keys.theme);
    globalThis.localStorage?.removeItem(keys.typography);
  } catch {
    // Ignore cleanup errors
  }
  if (typeof fetch === 'function' && typeof window !== 'undefined') {
    try {
      await fetch('/api/accounts/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: safeId }),
      });
    } catch {
      // Offline / headless test
    }
  }
  const fresh = createEmptyAccountWorkspace(safeId);
  saveUnsealedWorkspace(fresh, logger, safeId);
  await pushWorkspaceSyncEnvelope(
    {
      version: 1,
      mode: 'unsealed',
      updatedAt: Date.now(),
      payload: JSON.stringify(fresh),
    },
    { accountId: safeId },
  );
  return { ok: true, workspace: fresh };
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
  accountId = getActiveAccountId(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  const keys = getAccountStorageKeys(accountId);
  saveThemePreference(workspace.settings.theme);
  const sessionKey = activeVaultSessionKey;
  if (!sessionKey) {
    const ts = Date.now();
    const res = saveUnsealedWorkspace(workspace, logger, keys.accountId, ts);
    if (res.ok) {
      const payload =
        globalThis.localStorage?.getItem(keys.workspace) ?? JSON.stringify(workspace);
      void pushWorkspaceSyncEnvelope(
        {
          version: 1,
          mode: 'unsealed',
          updatedAt: ts,
          payload,
        },
        { accountId: keys.accountId },
      );
      return Promise.resolve(res);
    }
    // Fallback to IndexedDB when localStorage hits its ~5–10 MB quota ceiling
    return (async (): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        const payload = JSON.stringify(workspace);
        const [savedWs, savedTs] = await Promise.all([
          setIdbItem(keys.workspace, payload),
          setIdbItem(`${keys.workspace}.updatedAt`, String(ts)),
        ]);
        if (!savedWs || !savedTs) {
          return res;
        }
        try {
          globalThis.localStorage?.removeItem(keys.workspace);
        } catch {
          // Ignore
        }
        writeSyncMeta({ localUpdatedAt: ts }, keys.accountId);
        void pushWorkspaceSyncEnvelope(
          {
            version: 1,
            mode: 'unsealed',
            updatedAt: ts,
            payload,
          },
          { accountId: keys.accountId },
        );
        logger.info('storage', 'Saved workspace to IndexedDB overflow (exceeded localStorage quota).');
        return { ok: true };
      } catch {
        return res;
      }
    })();
  }

  const run = async (): Promise<{ ok: true } | { ok: false; error: string }> => {
    try {
      const ts = Date.now();
      const plaintext = JSON.stringify(workspace);
      const sealed = await encryptVaultStringWithKey(sessionKey, plaintext);
      let wroteLocal = false;
      try {
        globalThis.localStorage?.setItem(keys.vault, sealed);
        wroteLocal = true;
      } catch {
        wroteLocal = false;
      }
      const wroteIdb = await setIdbItem(keys.vault, sealed);
      if (!wroteLocal && !wroteIdb) {
        return { ok: false, error: 'Failed to save encrypted vault locally (storage full).' };
      }
      if (!wroteLocal && wroteIdb) {
        try {
          globalThis.localStorage?.removeItem(keys.vault);
        } catch {
          // Ignore
        }
      }
      try {
        globalThis.localStorage?.removeItem(keys.workspace);
      } catch {
        // Ignore
      }
      void deleteIdbItem(keys.workspace);
      void deleteIdbItem(`${keys.workspace}.updatedAt`);
      writeSyncMeta({ localUpdatedAt: ts }, keys.accountId);
      void pushWorkspaceSyncEnvelope(
        {
          version: 1,
          mode: 'sealed',
          updatedAt: ts,
          payload: sealed,
        },
        { accountId: keys.accountId },
      );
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
  accountId = getActiveAccountId(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  const keys = getAccountStorageKeys(accountId);
  try {
    saveThemePreference(workspace.settings.theme);
    const updatedWorkspace: PersistedWorkspace = {
      ...workspace,
      settings: {
        ...workspace.settings,
        storageNamespace: `localStorage://${keys.vault} (AES-256-GCM encrypted at rest)`,
      },
    };
    const ts = Date.now();
    const plaintext = JSON.stringify(updatedWorkspace);
    const sealed = await encryptVaultString(passphrase, plaintext);
    globalThis.localStorage?.setItem(keys.vault, sealed);
    globalThis.localStorage?.removeItem(keys.workspace);
    activeVaultSessionKey = null;
    writeSyncMeta({ localUpdatedAt: ts, hadStoredWorkspaceOnBoot: true }, keys.accountId);
    void pushWorkspaceSyncEnvelope(
      {
        version: 1,
        mode: 'sealed',
        updatedAt: ts,
        payload: sealed,
      },
      { accountId: keys.accountId },
    );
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
  accountId = getActiveAccountId(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!activeVaultSessionKey) {
    return { ok: false, error: 'Vault encryption is not currently active.' };
  }
  const saved = await persistActiveWorkspace(workspace, logger, accountId);
  if (!saved.ok) {
    return saved;
  }
  activeVaultSessionKey = null;
  logger.info('vault', 'Active vault locked and in-memory key cleared.');
  return { ok: true };
}

function buildUnsealedVaultWorkspace(plaintext: string, vaultStorageKey: string): PersistedWorkspace {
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
    `localStorage://${vaultStorageKey} (AES-256-GCM encrypted at rest)`,
  );
  const rawSessions = Array.isArray(rawWorkspace.sessions) ? rawWorkspace.sessions : [];
  const pruned = pruneExpiredSessions(
    rawSessions,
    typeof rawWorkspace.activeSessionId === 'string'
      ? rawWorkspace.activeSessionId
      : rawSessions[0]?.id ?? '',
    sanitizedSettings.chatRetentionPeriod ?? 'forever',
  );

  return {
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
}

/**
 * Decrypts and restores the sealed workspace after verifying passphrase integrity.
 * Keeps the derived AES-256-GCM key in memory and NEVER writes plaintext back to localStorage.
 */
export async function unsealWorkspaceVault(
  passphrase: string,
  logger: DiagnosticLogger,
  accountId = getActiveAccountId(),
): Promise<{ ok: true; workspace: PersistedWorkspace } | { ok: false; error: string }> {
  const keys = getAccountStorageKeys(accountId);
  try {
    const sealed = globalThis.localStorage?.getItem(keys.vault);
    if (!sealed) {
      return { ok: false, error: 'No sealed vault payload found in local storage.' };
    }
    const { plaintext, sessionKey } = await decryptVaultStringAndKey(passphrase, sealed);
    const workspace = buildUnsealedVaultWorkspace(plaintext, keys.vault);

    activeVaultSessionKey = sessionKey;
    // Ensure no legacy plaintext copy lingers on disk
    globalThis.localStorage?.removeItem(keys.workspace);
    writeSyncMeta({ hadStoredWorkspaceOnBoot: true }, keys.accountId);
    logger.info('vault', 'Vault unlocked (data remains AES-256-GCM encrypted at rest).');

    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      const synced = await syncWorkspaceWithServer(workspace, logger, keys.accountId);
      if ('vaultSealedFromServer' in synced && synced.vaultSealedFromServer) {
        const refreshedSealed = globalThis.localStorage?.getItem(keys.vault);
        if (refreshedSealed) {
          try {
            const refreshedDecrypted = await decryptVaultStringAndKey(passphrase, refreshedSealed);
            const refreshedWorkspace = buildUnsealedVaultWorkspace(
              refreshedDecrypted.plaintext,
              keys.vault,
            );
            activeVaultSessionKey = refreshedDecrypted.sessionKey;
            globalThis.localStorage?.removeItem(keys.workspace);
            return { ok: true, workspace: refreshedWorkspace };
          } catch {
            activeVaultSessionKey = null;
            return {
              ok: false,
              error: 'Vault was updated on another runtime with a different passphrase. Please enter the current passphrase.',
            };
          }
        }
      } else if ('changed' in synced && synced.changed) {
        return { ok: true, workspace: synced.workspace };
      }
    }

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
  accountId = getActiveAccountId(),
): { ok: true; workspace: PersistedWorkspace } | { ok: false; error: string } {
  const keys = getAccountStorageKeys(accountId);
  const updatedWorkspace: PersistedWorkspace = {
    ...workspace,
    settings: {
      ...workspace.settings,
      storageNamespace: `localStorage://${keys.workspace} (Unsealed — enable Vault for AES-256-GCM at rest)`,
    },
  };
  const ts = Date.now();
  const saveRes = saveUnsealedWorkspace(updatedWorkspace, logger, keys.accountId, ts);
  if (!saveRes.ok) {
    return saveRes;
  }
  activeVaultSessionKey = null;
  try {
    globalThis.localStorage?.removeItem(keys.vault);
  } catch {
    // Ignore
  }
  const unsealedPayload =
    globalThis.localStorage?.getItem(keys.workspace) ?? JSON.stringify(updatedWorkspace);
  void pushWorkspaceSyncEnvelope(
    {
      version: 1,
      mode: 'unsealed',
      updatedAt: ts,
      payload: unsealedPayload,
    },
    { accountId: keys.accountId },
  );
  logger.info('vault', 'Vault encryption disabled by user; switched to unsealed local storage.');
  return { ok: true, workspace: updatedWorkspace };
}

/**
 * Permanently erases any sealed vault and local workspace data (recovery path for forgotten passphrase)
 * and returns a fresh starter workspace while preserving the user's non-sensitive UI theme preference.
 */
export function resetAndWipeVault(
  logger?: DiagnosticLogger,
  accountId = getActiveAccountId(),
): PersistedWorkspace {
  const keys = getAccountStorageKeys(accountId);
  activeVaultSessionKey = null;
  try {
    globalThis.localStorage?.removeItem(keys.vault);
    globalThis.localStorage?.removeItem(keys.workspace);
    globalThis.localStorage?.removeItem(keys.syncMeta);
  } catch {
    // Ignore
  }
  void deleteIdbItem(keys.vault);
  void deleteIdbItem(keys.workspace);
  void deleteIdbItem(`${keys.workspace}.updatedAt`);
  const fresh = createWorkspaceStarterForAccount(keys.accountId);
  if (logger) {
    saveUnsealedWorkspace(fresh, logger, keys.accountId);
    logger.warn('vault', 'Local vault and workspace erased; initialized a fresh workspace.');
  } else {
    try {
      saveThemePreference(fresh.settings.theme);
      globalThis.localStorage?.setItem(keys.workspace, JSON.stringify(fresh));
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
  projectId?: string,
): { sessions: Session[]; targetSessionId: string; created: boolean } {
  const existingEmpty = sessions.find(
    (s) =>
      (s.kind ?? 'chat') === kind &&
      isSessionEmpty(s) &&
      (kind !== 'agent' || (s.projectId ?? undefined) === (projectId ?? undefined)),
  );
  if (existingEmpty) {
    return { sessions, targetSessionId: existingEmpty.id, created: false };
  }
  const id = makeId();
  const newSession: Session = {
    id,
    kind,
    ...(kind === 'agent' && projectId ? { projectId } : {}),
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
