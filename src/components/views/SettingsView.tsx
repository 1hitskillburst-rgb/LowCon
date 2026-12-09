import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Clock,
  Cpu,
  EyeOff,
  FolderLock,
  FolderOpen,
  Gauge,
  Lock,
  Palette,
  Pin,
  Plug,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Type,
  Unlock,
  Wrench,
  X,
} from 'lucide-react';
import { calculateBudgetPartition } from '../../core/context';
import { parseModelParameterCountBillions } from '../../core/agentPolicy';
import { getLocalProviderMeta, LOCAL_PROVIDER_PRESETS } from '../../core/localProviders';
import { discoverMcpToolsApi, validateProjectDirectory } from '../../core/localTools';
import {
  detectModelOrigin,
  filterVisibleLmModels,
  formatCleanModelName,
  MODEL_ICON_OPTIONS,
  MODEL_SORT_OPTIONS,
  resolveModelDisplayName,
  resolveModelOrigin,
  resolveModelSortOrder,
  sortAndPinLmModels,
  sortAndPinModelProfiles,
  togglePinnedModel,
  type ModelOrigin,
} from '../../core/modelNames';
import { formatNumber, isLocalEndpoint } from '../../core/privacy';
import { ModelOriginIcon } from '../chat/ModelOriginIcon';
import {
  CHAT_RETENTION_OPTIONS,
  countExpiredSessions,
  createUuid,
  DEFAULT_PROMPT_EFFORT_PROMPTS,
  resolveChatMessageAlignment,
  resolveChatRetentionPeriod,
} from '../../core/storage';
import {
  getAdjacentSettingsCategory,
  getSettingsCategoryMeta,
  resolveSettingsCategory,
  SETTINGS_CATEGORIES,
  type SettingsCategoryId,
} from '../../core/settingsCategories';
import {
  clampFontSizePx,
  createDefaultTheme,
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZE_PX,
  FONT_FAMILY_OPTIONS,
  FONT_SIZE_PRESETS,
  getFontFamilyOption,
  MAX_FONT_SIZE_PX,
  MIN_FONT_SIZE_PX,
  resolveFontFamilyPreset,
  THEME_PRESETS,
} from '../../core/theme';
import { LeftSidebarToggleButton } from '../layout/SidebarToggleIcons';
import {
  getEffectiveContextLimit,
  type AppSettings,
  type BackendType,
  type ChatMessageAlignment,
  type ChatRetentionPeriod,
  type ChatWidthPreset,
  type DiagnosticEntry,
  type DiagnosticLevel,
  type EffortLevel,
  type McpServerConfig,
  type ModelProfile,
  type Session,
  type ThemeSettings,
} from '../../core/types';

interface SettingsViewProps {
  settings: AppSettings;
  sessions?: Session[];
  generatingSessionId?: string | null;
  models?: ModelProfile[];
  activeModel?: ModelProfile;
  diagnosticEntries: DiagnosticEntry[];
  isTestingConnection: boolean;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onPruneExpiredChatsNow?: (period: ChatRetentionPeriod) => number;
  onSwitchBackend: (backend: BackendType) => void;
  onTestLmStudioConnection: () => Promise<void>;
  onSelectLmModel: (modelName: string) => void;
  vaultModeActive?: boolean;
  onLockVault: (passphrase: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onLockActiveVaultNow?: () => void;
  onDisableVaultEncryption?: () => void;
  onClearDiagnostics: () => void;
  leftSidebarOpen?: boolean;
  onToggleLeftSidebar?: () => void;
  onClose?: () => void;
  initialCategory?: SettingsCategoryId;
  requestedCategory?: { category: SettingsCategoryId; seq: number } | null;
}

const CATEGORY_ICONS: Record<SettingsCategoryId, React.ComponentType<{ className?: string }>> = {
  appearance: Palette,
  inference: Cpu,
  context: Gauge,
  tools: Wrench,
  security: ShieldCheck,
};

const CONTEXT_PRESETS = [
  { label: '2K', value: 2048 },
  { label: '4K', value: 4096 },
  { label: '8K', value: 8192 },
  { label: '16K', value: 16384 },
  { label: '32K', value: 32768 },
  { label: '64K', value: 65536 },
  { label: '128K', value: 131072 },
] as const;

const CHAT_WIDTH_OPTIONS: Array<{ id: ChatWidthPreset; label: string; hint: string }> = [
  { id: 'default', label: 'Standard', hint: '660px' },
  { id: 'medium', label: 'Medium', hint: '840px' },
  { id: 'wide', label: 'Wide', hint: '1060px' },
  { id: 'fill', label: 'Fill', hint: 'Edge to edge' },
];

const CHAT_ALIGNMENT_OPTIONS: Array<{
  id: ChatMessageAlignment;
  label: string;
  hint: string;
}> = [
  { id: 'left', label: 'Classic (Left)', hint: 'All turns left-aligned' },
  { id: 'right', label: 'Texting Style (Right)', hint: 'Your messages align right' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  sessions = [],
  generatingSessionId = null,
  models = [],
  activeModel,
  diagnosticEntries,
  isTestingConnection,
  onUpdateSettings,
  onPruneExpiredChatsNow,
  onSwitchBackend,
  onTestLmStudioConnection,
  onSelectLmModel,
  vaultModeActive = false,
  onLockVault,
  onLockActiveVaultNow,
  onDisableVaultEncryption,
  onClearDiagnostics,
  leftSidebarOpen = true,
  onToggleLeftSidebar,
  onClose,
  initialCategory,
  requestedCategory = null,
}) => {
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(() =>
    resolveSettingsCategory(requestedCategory?.category ?? initialCategory),
  );
  const contentScrollRef = useRef<HTMLDivElement | null>(null);
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultConfirm, setVaultConfirm] = useState('');
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [isSealing, setIsSealing] = useState(false);
  const [showIconMenu, setShowIconMenu] = useState(false);
  const iconMenuRef = useRef<HTMLDivElement | null>(null);
  const selectedLmId = settings.selectedLmModel;
  const defaultSelectedDisplayName = selectedLmId
    ? formatCleanModelName(selectedLmId) || selectedLmId
    : '';
  const savedSelectedAlias = selectedLmId
    ? settings.modelDisplayAliases?.[selectedLmId] ?? ''
    : '';
  const [aliasDraft, setAliasDraft] = useState<string>(
    () => savedSelectedAlias || defaultSelectedDisplayName,
  );
  const prevAliasSyncRef = useRef({ id: selectedLmId, saved: savedSelectedAlias });

  useEffect(() => {
    const prev = prevAliasSyncRef.current;
    if (prev.id !== selectedLmId || prev.saved !== savedSelectedAlias) {
      prevAliasSyncRef.current = { id: selectedLmId, saved: savedSelectedAlias };
      if (prev.id === selectedLmId && savedSelectedAlias === '' && aliasDraft === '') {
        return;
      }
      setAliasDraft(savedSelectedAlias || defaultSelectedDisplayName);
    }
  }, [selectedLmId, savedSelectedAlias, defaultSelectedDisplayName, aliasDraft]);
  const [projectFolderNotice, setProjectFolderNotice] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [isValidatingFolder, setIsValidatingFolder] = useState(false);
  const [mcpNameDraft, setMcpNameDraft] = useState('');
  const [mcpEndpointDraft, setMcpEndpointDraft] = useState('http://127.0.0.1:8000/mcp');
  const [mcpNotice, setMcpNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [discoveringMcpId, setDiscoveringMcpId] = useState<string | null>(null);
  const [pruneNotice, setPruneNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!requestedCategory) return;
    setActiveCategory(resolveSettingsCategory(requestedCategory.category));
    contentScrollRef.current?.scrollTo({ top: 0 });
  }, [requestedCategory]);

  const handleSelectCategory = (categoryId: SettingsCategoryId) => {
    setActiveCategory(categoryId);
    setShowIconMenu(false);
    contentScrollRef.current?.scrollTo({ top: 0 });
  };

  const activeCategoryMeta = getSettingsCategoryMeta(activeCategory);

  const projectCfg = settings.projectTools ?? {
    enabled: false,
    rootDir: '',
    runCheckEnabled: false,
  };
  const mcpServers = settings.mcpServers ?? [];
  const hasDesktopPicker =
    typeof window !== 'undefined' && typeof window.lowconDesktop?.pickDirectory === 'function';

  const handleValidateProjectFolder = async (overridePath?: string) => {
    const candidate = (overridePath ?? projectCfg.rootDir).trim();
    if (!candidate) {
      setProjectFolderNotice({ kind: 'err', text: 'Enter a local project folder path first.' });
      return;
    }
    setIsValidatingFolder(true);
    setProjectFolderNotice(null);
    const res = await validateProjectDirectory(candidate);
    setIsValidatingFolder(false);
    if (res.ok) {
      onUpdateSettings({
        projectTools: { ...projectCfg, rootDir: res.root },
      });
      setProjectFolderNotice({ kind: 'ok', text: `Verified local folder: ${res.root}` });
    } else {
      setProjectFolderNotice({ kind: 'err', text: res.error });
    }
  };

  const handleBrowseProjectFolder = async () => {
    if (!window.lowconDesktop?.pickDirectory) return;
    const picked = await window.lowconDesktop.pickDirectory();
    if (picked) {
      onUpdateSettings({
        projectTools: { ...projectCfg, rootDir: picked, enabled: true },
      });
      await handleValidateProjectFolder(picked);
    }
  };

  const handleAddMcpServer = async () => {
    const name = mcpNameDraft.trim() || 'Local MCP';
    const endpoint = mcpEndpointDraft.trim();
    if (!endpoint) {
      setMcpNotice({ kind: 'err', text: 'Loopback MCP URL is required (e.g. http://127.0.0.1:8000/mcp).' });
      return;
    }
    if (!isLocalEndpoint(endpoint)) {
      setMcpNotice({
        kind: 'err',
        text: `Privacy block: '${endpoint}' is not a loopback address (127.0.0.1 / localhost / ::1 only).`,
      });
      return;
    }
    setDiscoveringMcpId('new');
    setMcpNotice(null);
    const res = await discoverMcpToolsApi(endpoint);
    setDiscoveringMcpId(null);

    const newServer: McpServerConfig = {
      id: `mcp_${createUuid().slice(0, 8)}`,
      name,
      endpoint: res.endpoint ?? endpoint,
      enabled: true,
      requireApproval: false,
      tools: res.tools ?? [],
      lastStatus: res.ok
        ? `Connected (${res.tools?.length ?? 0} tool${(res.tools?.length ?? 0) === 1 ? '' : 's'})`
        : `Offline/error: ${res.error ?? 'failed'}`,
    };
    onUpdateSettings({ mcpServers: [...mcpServers, newServer] });
    setMcpNameDraft('');
    setMcpNotice(
      res.ok
        ? {
            kind: 'ok',
            text: `Added "${name}" with ${res.tools?.length ?? 0} discovered MCP tool(s).`,
          }
        : {
            kind: 'err',
            text: `Saved "${name}", but live discovery failed: ${res.error ?? 'not running'} (click Refresh once started).`,
          },
    );
  };

  const handleRefreshMcpServer = async (server: McpServerConfig) => {
    setDiscoveringMcpId(server.id);
    setMcpNotice(null);
    const res = await discoverMcpToolsApi(server.endpoint);
    setDiscoveringMcpId(null);
    onUpdateSettings({
      mcpServers: mcpServers.map((s) =>
        s.id === server.id
          ? {
              ...s,
              tools: res.ok ? (res.tools ?? []) : s.tools,
              lastStatus: res.ok
                ? `Connected (${res.tools?.length ?? 0} tool${(res.tools?.length ?? 0) === 1 ? '' : 's'})`
                : `Error: ${res.error ?? 'failed'}`,
            }
          : s,
      ),
    });
    setMcpNotice(
      res.ok
        ? { kind: 'ok', text: `Refreshed "${server.name}": ${res.tools?.length ?? 0} tool(s).` }
        : { kind: 'err', text: `Failed to refresh "${server.name}": ${res.error ?? 'error'}` },
    );
  };

  useEffect(() => {
    if (!showIconMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (iconMenuRef.current && !iconMenuRef.current.contains(e.target as Node)) {
        setShowIconMenu(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowIconMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [showIconMenu]);

  const currentTheme: ThemeSettings = settings.theme ?? createDefaultTheme();
  const effectivePreviewLimit = getEffectiveContextLimit(
    activeModel,
    settings.contextLimitOverride,
  );
  const modelCap = activeModel ? (activeModel.contextOverride ?? activeModel.contextLimit) : null;

  const previewPartition = calculateBudgetPartition(
    effectivePreviewLimit,
    settings.outputReservePct,
    settings.safetyMarginPct,
  );

  const handleApplyPreset = (presetId: 'white' | 'gray' | 'black') => {
    const found = THEME_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    onUpdateSettings({
      theme: {
        preset: found.id,
        ...found.colors,
      },
    });
  };

  const handleThemeColorChange = (
    key: keyof Omit<ThemeSettings, 'preset'>,
    value: string,
  ) => {
    onUpdateSettings({
      theme: {
        ...currentTheme,
        preset: 'custom',
        [key]: value.toUpperCase(),
      },
    });
  };

  const passphraseStrength = (() => {
    if (!vaultPassphrase) return null;
    if (vaultPassphrase.length < 8) {
      return { label: 'Too short (min 8 chars)', colorClass: 'text-[var(--lc-danger)]' };
    }
    const classes = [
      /[a-z]/.test(vaultPassphrase),
      /[A-Z]/.test(vaultPassphrase),
      /\d/.test(vaultPassphrase),
      /[^A-Za-z0-9]/.test(vaultPassphrase),
    ].filter(Boolean).length;
    if (vaultPassphrase.length >= 12 && classes >= 3) {
      return { label: 'Strong passphrase', colorClass: 'text-[var(--lc-success)]' };
    }
    if (vaultPassphrase.length >= 10 || classes >= 2) {
      return { label: 'Fair passphrase', colorClass: 'text-[var(--lc-warn)]' };
    }
    return { label: 'Weak passphrase — consider adding length or symbols', colorClass: 'text-[var(--lc-warn)]' };
  })();

  const handleLockVaultSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setVaultError(null);
    if (vaultPassphrase.length < 8) {
      setVaultError('Enter a passphrase of at least 8 characters to seal the local vault.');
      return;
    }
    if (vaultPassphrase !== vaultConfirm) {
      setVaultError('Passphrase confirmation does not match.');
      return;
    }
    setIsSealing(true);
    const res = await onLockVault(vaultPassphrase);
    setIsSealing(false);
    if (!res.ok) {
      setVaultError(res.error);
    } else {
      setVaultPassphrase('');
      setVaultConfirm('');
    }
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--lc-bg)] text-[var(--lc-ink)]">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between border-b border-[var(--lc-line)] px-6 py-3.5">
        <div className="flex items-center text-[13px] whitespace-nowrap">
          {!onClose && <span className="mr-1 text-[var(--lc-mute)]">Workspace /</span>}
          <span className="text-[var(--lc-mute)]">Settings /</span>
          <span className="ml-1 font-semibold text-[var(--lc-ink)]">
            {activeCategoryMeta.label}
          </span>
        </div>
        {onClose ? (
          <button
            type="button"
            data-testid="close-settings-overlay"
            onClick={onClose}
            aria-label="Close settings"
            title="Close (Esc)"
            className="flex h-8 w-8 items-center justify-center rounded-[7px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          onToggleLeftSidebar && (
            <LeftSidebarToggleButton open={leftSidebarOpen} onToggle={onToggleLeftSidebar} />
          )
        )}
      </header>

      {/* Categorized Settings Shell */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        {/* Settings Category Sidebar */}
        <aside
          aria-label="Settings categories"
          data-testid="settings-category-sidebar"
          className="shrink-0 border-b border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-3 py-2.5 text-[var(--lc-panel-ink)] md:w-[244px] md:overflow-y-auto md:border-r md:border-b-0 md:px-3.5 md:py-5"
        >
          <div className="mb-2 hidden px-2.5 text-[12px] font-semibold text-[var(--lc-panel-mute)] md:block">
            Categories
          </div>
          <nav
            aria-label="Settings sections"
            className="flex flex-row gap-1 overflow-x-auto md:flex-col md:overflow-x-visible"
          >
            {SETTINGS_CATEGORIES.map((category) => {
              const Icon = CATEGORY_ICONS[category.id];
              const isSelected = activeCategory === category.id;
              return (
                <button
                  key={category.id}
                  type="button"
                  data-testid={`settings-category-${category.id}`}
                  aria-current={isSelected ? 'page' : undefined}
                  onClick={() => handleSelectCategory(category.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                      e.preventDefault();
                      handleSelectCategory(getAdjacentSettingsCategory(category.id, 'next'));
                    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                      e.preventDefault();
                      handleSelectCategory(getAdjacentSettingsCategory(category.id, 'prev'));
                    }
                  }}
                  className={`flex h-9 shrink-0 items-center gap-2.5 rounded-[7px] border px-2.5 text-left text-[13.5px] whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)] md:w-full ${
                    isSelected
                      ? 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] font-semibold text-[var(--lc-surf-ink)] shadow-xs'
                      : 'border-transparent bg-transparent text-[var(--lc-panel-ink2)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isSelected ? 'text-[var(--lc-accent)]' : 'text-[var(--lc-panel-mute)]'
                    }`}
                  />
                  <span>{category.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Active Category Content Pane */}
        <div
          ref={contentScrollRef}
          data-testid={`settings-panel-${activeCategory}`}
          className="min-h-0 flex-1 overflow-y-auto px-6 py-6 md:px-8"
        >
          <div className="mx-auto max-w-[960px] space-y-5 pb-10">
            <div>
              <h1 className="text-[22px] font-bold tracking-tight text-[var(--lc-ink)]">
                {activeCategoryMeta.title}
              </h1>
              <p className="mt-1 text-[13.5px] text-[var(--lc-ink2)]">
                {activeCategoryMeta.description}
              </p>
            </div>

            {activeCategory === 'appearance' && (
              <>
          {/* 1. Appearance & Theme */}
          <section className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Palette className="h-4 w-4 text-[var(--lc-surf-ink)]" />
                <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">
                  Appearance & Theme
                </h2>
              </div>

              <div className="flex items-center gap-1.5" role="group" aria-label="Theme presets">
                {THEME_PRESETS.map((preset) => {
                  const isActive = currentTheme.preset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`theme-preset-${preset.id}`}
                      onClick={() => handleApplyPreset(preset.id)}
                      className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                        isActive
                          ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)] text-[var(--lc-accent-contrast)]'
                          : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: preset.colors.bg }}
                        className="h-3 w-3 rounded-full border border-[var(--lc-surf-line)]"
                      />
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <p className="mt-1 text-[12.5px] text-[var(--lc-surf-mute)]">
              Quickly switch to White, Gray, or Black, or fine-tune core workspace colors. Text and
              code-block contrast adjust automatically.
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(
                [
                  { key: 'bg', label: 'Background', id: 'theme-color-bg' },
                  { key: 'surface', label: 'Cards & Inputs', id: 'theme-color-surface' },
                  { key: 'sidebar', label: 'Sidebars', id: 'theme-color-sidebar' },
                  { key: 'accent', label: 'Accent', id: 'theme-color-accent' },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  htmlFor={item.id}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surf-hover)]/45 px-2.5 py-2 text-[12px]"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--lc-surf-ink)]">{item.label}</div>
                    <div className="font-mono text-[11px] text-[var(--lc-surf-mute)]">
                      {currentTheme[item.key]}
                    </div>
                  </div>
                  <input
                    id={item.id}
                    type="color"
                    value={currentTheme[item.key]}
                    onChange={(e) => handleThemeColorChange(item.key, e.target.value)}
                    className="h-7 w-7 shrink-0 cursor-pointer rounded border border-[var(--lc-surf-line)] bg-transparent p-0"
                  />
                </label>
              ))}
            </div>

            <div className="mt-4 border-t border-[var(--lc-surf-line)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-semibold text-[var(--lc-surf-ink)]">
                    Chat &amp; Composer Width
                  </div>
                  <p className="text-[12px] text-[var(--lc-surf-mute)]">
                    Choose how wide the chat messages and input box stretch between the left
                    sidebar and right token panel.
                  </p>
                </div>
              </div>

              <div
                className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4"
                role="group"
                aria-label="Chat width presets"
              >
                {CHAT_WIDTH_OPTIONS.map((opt) => {
                  const activeWidth = settings.chatWidth ?? 'default';
                  const isActive = activeWidth === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`chat-width-${opt.id}`}
                      onClick={() => onUpdateSettings({ chatWidth: opt.id })}
                      className={`rounded-[6px] border px-3 py-2 text-left transition-colors ${
                        isActive
                          ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)] text-[var(--lc-accent-contrast)]'
                          : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)]'
                      }`}
                    >
                      <div className="text-[12.5px] font-semibold">{opt.label}</div>
                      <div
                        className={`text-[11px] ${
                          isActive ? 'opacity-85' : 'text-[var(--lc-surf-mute)]'
                        }`}
                      >
                        {opt.hint}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 border-t border-[var(--lc-surf-line)] pt-4">
              <div>
                <div className="text-[13px] font-semibold text-[var(--lc-surf-ink)]">
                  User Message Alignment
                </div>
                <p className="text-[12px] text-[var(--lc-surf-mute)]">
                  Keep your prompts left-aligned in document flow or move your messages to the right
                  side in texting bubble style.
                </p>
              </div>
              <div
                className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2"
                role="group"
                aria-label="User message alignment"
              >
                {CHAT_ALIGNMENT_OPTIONS.map((opt) => {
                  const activeAlignment = resolveChatMessageAlignment(settings.chatMessageAlignment);
                  const isActive = activeAlignment === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`chat-alignment-${opt.id}`}
                      aria-pressed={isActive}
                      onClick={() => onUpdateSettings({ chatMessageAlignment: opt.id })}
                      className={`rounded-[6px] border px-3 py-2 text-left transition-colors ${
                        isActive
                          ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)] text-[var(--lc-accent-contrast)]'
                          : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)]'
                      }`}
                    >
                      <div className="text-[12.5px] font-semibold">{opt.label}</div>
                      <div
                        className={`text-[11px] ${
                          isActive ? 'opacity-85' : 'text-[var(--lc-surf-mute)]'
                        }`}
                      >
                        {opt.hint}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 border-t border-[var(--lc-surf-line)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-semibold text-[var(--lc-surf-ink)]">
                    LaTeX Math Rendering
                  </div>
                  <p className="text-[12px] text-[var(--lc-surf-mute)]">
                    Render inline and display LaTeX expressions ($...$, $$...$$, \(...\), \[...\],
                    and math environments) using KaTeX.
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-semibold text-[var(--lc-surf-ink)]">
                  <input
                    type="checkbox"
                    data-testid="toggle-latex-rendering"
                    checked={settings.latexRenderingEnabled ?? true}
                    onChange={(e) =>
                      onUpdateSettings({ latexRenderingEnabled: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-[var(--lc-surf-line)] accent-[var(--lc-accent)]"
                  />
                  <span>{(settings.latexRenderingEnabled ?? true) ? 'Enabled' : 'Disabled'}</span>
                </label>
              </div>
            </div>

            <div className="mt-4 border-t border-[var(--lc-surf-line)] pt-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-[13px] font-semibold text-[var(--lc-surf-ink)]">
                    Inline Chat Token Context Bar
                  </div>
                  <p className="text-[12px] text-[var(--lc-surf-mute)]">
                    Show the per-reply context usage strip directly below assistant messages in chat.
                    Full token breakdowns remain available in the right Context sidebar when turned
                    off.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.inlineContextBarEnabled !== false}
                  data-testid="toggle-inline-context-bar"
                  onClick={() =>
                    onUpdateSettings({
                      inlineContextBarEnabled: !(settings.inlineContextBarEnabled !== false),
                    })
                  }
                  className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    settings.inlineContextBarEnabled !== false
                      ? 'bg-[var(--lc-accent)]'
                      : 'bg-[var(--lc-surf-line)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      settings.inlineContextBarEnabled !== false
                        ? 'translate-x-4.5'
                        : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* 1b. Typography: Font Family & Font Size */}
          {(() => {
            const activeFontId = resolveFontFamilyPreset(settings.fontFamily);
            const activeFontOpt = getFontFamilyOption(activeFontId);
            const activeFontSize = clampFontSizePx(settings.fontSize);
            const hasCustomTypography =
              activeFontId !== DEFAULT_FONT_FAMILY || activeFontSize !== DEFAULT_FONT_SIZE_PX;

            return (
              <section
                data-testid="settings-typography-section"
                className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Type className="mt-0.5 h-4 w-4 shrink-0 text-[var(--lc-surf-ink)]" />
                    <div>
                      <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">
                        Font Family &amp; Size
                      </h2>
                      <p className="mt-0.5 text-[12.5px] text-[var(--lc-surf-mute)]">
                        Choose a bundled offline reading font and comfortable text size. All fonts
                        load locally with zero external requests.
                      </p>
                    </div>
                  </div>
                  {hasCustomTypography && (
                    <button
                      type="button"
                      data-testid="reset-typography-button"
                      onClick={() =>
                        onUpdateSettings({
                          fontFamily: DEFAULT_FONT_FAMILY,
                          fontSize: DEFAULT_FONT_SIZE_PX,
                        })
                      }
                      className="rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
                    >
                      Reset to Default
                    </button>
                  )}
                </div>

                {/* Font Size Slider & Quick Presets */}
                <div className="mt-4 rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)]/50 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="font-size-slider"
                      className="text-[13px] font-semibold text-[var(--lc-surf-ink)]"
                    >
                      Font Size
                    </label>
                    <span
                      data-testid="font-size-value"
                      className="rounded-[5px] bg-[var(--lc-surface)] px-2 py-0.5 font-mono text-[12px] font-bold text-[var(--lc-accent)] tabular-nums"
                    >
                      {activeFontSize}px
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-center gap-3">
                    <span className="text-[11px] font-medium text-[var(--lc-surf-mute)]">
                      {MIN_FONT_SIZE_PX}px
                    </span>
                    <input
                      id="font-size-slider"
                      data-testid="font-size-slider"
                      type="range"
                      min={MIN_FONT_SIZE_PX}
                      max={MAX_FONT_SIZE_PX}
                      step={1}
                      value={activeFontSize}
                      onChange={(e) =>
                        onUpdateSettings({ fontSize: clampFontSizePx(Number(e.target.value)) })
                      }
                      className="flex-1 accent-[var(--lc-accent)]"
                    />
                    <span className="text-[11px] font-medium text-[var(--lc-surf-mute)]">
                      {MAX_FONT_SIZE_PX}px
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Font size presets">
                    {FONT_SIZE_PRESETS.map((preset) => {
                      const isActive = activeFontSize === preset.sizePx;
                      return (
                        <button
                          key={preset.sizePx}
                          type="button"
                          data-testid={`font-size-preset-${preset.sizePx}`}
                          aria-pressed={isActive}
                          onClick={() => onUpdateSettings({ fontSize: preset.sizePx })}
                          className={`rounded-[5px] border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                            isActive
                              ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)] text-[var(--lc-accent-contrast)]'
                              : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
                          }`}
                        >
                          {preset.label} ({preset.sizePx}px)
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Font Family Grid */}
                <div className="mt-4">
                  <div className="mb-2 text-[13px] font-semibold text-[var(--lc-surf-ink)]">
                    Font Family
                  </div>
                  <div
                    className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
                    role="group"
                    aria-label="Font family options"
                  >
                    {FONT_FAMILY_OPTIONS.map((opt) => {
                      const isActive = activeFontId === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`font-option-${opt.id}`}
                          aria-pressed={isActive}
                          onClick={() => onUpdateSettings({ fontFamily: opt.id })}
                          className={`rounded-[7px] border px-3 py-2.5 text-left transition-colors ${
                            isActive
                              ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)]/12 text-[var(--lc-surf-ink)]'
                              : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              style={{ fontFamily: opt.cssFamily }}
                              className="truncate text-[14.5px] font-semibold text-[var(--lc-surf-ink)]"
                            >
                              {opt.label}
                            </span>
                            <span className="shrink-0 rounded bg-[var(--lc-bg)] px-1.5 py-[1px] text-[10px] font-medium text-[var(--lc-surf-mute)]">
                              {opt.category}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-[var(--lc-surf-mute)]">
                            {opt.description}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live Typography Preview */}
                <div
                  data-testid="typography-live-preview"
                  style={{
                    fontFamily: activeFontOpt.cssFamily,
                    fontSize: `${activeFontSize}px`,
                  }}
                  className="mt-4 rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)]/50 px-4 py-3 leading-relaxed text-[var(--lc-surf-ink)]"
                >
                  <div className="mb-0.5 text-[11px] font-semibold tracking-wide text-[var(--lc-surf-mute)] uppercase">
                    Live Preview · {activeFontOpt.label} · {activeFontSize}px
                  </div>
                  The quick brown fox jumps over the lazy dog — clarity and calm typography on local
                  hardware (0123456789).
                </div>
              </section>
            );
          })()}
              </>
            )}

            {activeCategory === 'inference' && (() => {
              const activeProviderMeta = getLocalProviderMeta(settings.activeBackendType);
              const visibleLmModels = filterVisibleLmModels(
                settings.connectedLmModels,
                settings.hiddenModels,
              );
              const hiddenList = settings.hiddenModels ?? [];
              const toggleHideModel = (modelId: string) => {
                const nextHidden = togglePinnedModel(hiddenList, modelId);
                const nextVisible = filterVisibleLmModels(settings.connectedLmModels, nextHidden);
                const nextSelected =
                  settings.selectedLmModel && nextHidden.includes(settings.selectedLmModel)
                    ? nextVisible[0] ?? ''
                    : settings.selectedLmModel;
                onUpdateSettings({
                  hiddenModels: nextHidden,
                  selectedLmModel: nextSelected,
                });
              };
              return (
              <>
          {/* 2. Local Inference Providers */}
          <section className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]">
            <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">
              Local Inference Providers (Loopback Only)
            </h2>
            <p className="mt-1 text-[12.5px] text-[var(--lc-surf-mute)]">
              100% offline &amp; local — connects strictly to loopback runtimes (
              <code className="font-mono text-[11px]">127.0.0.1</code> /{' '}
              <code className="font-mono text-[11px]">localhost</code> /{' '}
              <code className="font-mono text-[11px]">::1</code>) with zero cloud APIs or external
              calls. Embedding utility models are hidden automatically.
            </p>

            <div className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {LOCAL_PROVIDER_PRESETS.map((provider) => {
                const isSelected = settings.activeBackendType === provider.id;
                return (
                  <button
                    key={provider.id}
                    type="button"
                    data-testid={`provider-card-${provider.id}`}
                    aria-pressed={isSelected}
                    onClick={() => onSwitchBackend(provider.id)}
                    className={`flex items-start gap-2.5 rounded-[7px] border p-3 text-left transition-colors ${
                      isSelected
                        ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)]/10'
                        : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] hover:bg-[var(--lc-surf-hover)]'
                    }`}
                  >
                    <span className="mt-0.5 shrink-0">
                      <ModelOriginIcon origin={provider.iconOrigin} size={16} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--lc-surf-ink)]">
                        <span>{provider.name}</span>
                        {isSelected && (
                          <span className="rounded bg-[var(--lc-accent)]/15 px-1.5 py-[0.5px] text-[10px] font-bold text-[var(--lc-accent)]">
                            Active
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11.5px] leading-snug text-[var(--lc-surf-ink2)]">
                        {provider.tagline}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 space-y-3 border-t border-[var(--lc-surf-line)] pt-4">
              <div>
                <label
                  htmlFor="lm-endpoint-input"
                  className="block text-[12px] font-semibold text-[var(--lc-surf-ink2)]"
                >
                  {activeProviderMeta.name} Loopback Endpoint (127.0.0.1 / localhost / ::1 only)
                </label>
                <div className="mt-1 flex flex-wrap gap-2">
                  <input
                    id="lm-endpoint-input"
                    type="text"
                    value={settings.lmStudioEndpoint}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      onUpdateSettings({
                        lmStudioEndpoint: nextVal,
                        providerEndpoints: {
                          ...(settings.providerEndpoints ?? {}),
                          [settings.activeBackendType]: nextVal,
                        },
                      });
                    }}
                    className="min-w-[260px] flex-1 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 font-mono text-[12.5px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isTestingConnection}
                    onClick={() => void onTestLmStudioConnection()}
                    className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isTestingConnection ? 'animate-spin' : ''}`} />
                    <span>
                      {isTestingConnection ? 'Testing...' : 'Test Connection & Fetch Models'}
                    </span>
                  </button>
                </div>
                <div className="mt-1.5 text-[12px] text-[var(--lc-surf-ink2)]">
                  Status: <span className="font-medium text-[var(--lc-surf-ink)]">{settings.connectionStatus}</span>
                </div>
              </div>

              {visibleLmModels.length > 0 && (() => {
                const pinnedSet = new Set(settings.pinnedModels ?? []);
                const modelSortOrder = resolveModelSortOrder(settings.modelSortOrder);
                const effectiveCtx = activeModel
                  ? getEffectiveContextLimit(activeModel, settings.contextLimitOverride)
                  : settings.contextLimitOverride;
                const sortedLmModels = sortAndPinLmModels(visibleLmModels, {
                  pinnedModels: settings.pinnedModels,
                  sortOrder: modelSortOrder,
                  modelDisplayAliases: settings.modelDisplayAliases,
                  modelIconOverrides: settings.modelIconOverrides,
                  contextLimit: effectiveCtx,
                });
                const isSelectedPinned = Boolean(
                  settings.selectedLmModel && pinnedSet.has(settings.selectedLmModel),
                );
                return (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="lm-model-select"
                      className="block text-[12px] font-semibold text-[var(--lc-surf-ink2)]"
                    >
                      Selected {activeProviderMeta.name} Model
                    </label>
                    <div className="mt-1 flex items-center gap-2">
                      <select
                        id="lm-model-select"
                        value={settings.selectedLmModel}
                        onChange={(e) => onSelectLmModel(e.target.value)}
                        className="min-w-0 flex-1 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[13px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
                      >
                        {sortedLmModels.map((m) => {
                          const cleanName = resolveModelDisplayName(m, settings.modelDisplayAliases);
                          const pinPrefix = pinnedSet.has(m) ? '★ ' : '';
                          return (
                            <option key={m} value={m}>
                              {pinPrefix}
                              {cleanName !== m ? `${cleanName} (${m})` : m}
                            </option>
                          );
                        })}
                      </select>
                      {settings.selectedLmModel && (
                        <>
                          <button
                            type="button"
                            data-testid="settings-pin-selected-model"
                            aria-pressed={isSelectedPinned}
                            onClick={() =>
                              onUpdateSettings({
                                pinnedModels: togglePinnedModel(
                                  settings.pinnedModels,
                                  settings.selectedLmModel,
                                ),
                              })
                            }
                            title={isSelectedPinned ? 'Unpin model from top' : 'Pin model to top'}
                            className={`inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-[6px] border px-3 text-[12px] font-semibold transition-colors ${
                              isSelectedPinned
                                ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)]/12 text-[var(--lc-accent)]'
                                : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
                            }`}
                          >
                            <Pin className={`h-3.5 w-3.5 ${isSelectedPinned ? 'fill-current' : ''}`} />
                            <span>{isSelectedPinned ? 'Pinned' : 'Pin'}</span>
                          </button>
                          <button
                            type="button"
                            data-testid="settings-hide-selected-model"
                            onClick={() => toggleHideModel(settings.selectedLmModel)}
                            title="Hide this model from LowCon selectors"
                            className="inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 text-[12px] font-medium text-[var(--lc-surf-ink2)] hover:border-[var(--lc-danger)]/50 hover:text-[var(--lc-danger)]"
                          >
                            <EyeOff className="h-3.5 w-3.5" />
                            <span>Hide</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {settings.selectedLmModel && (() => {
                    const selectedId = settings.selectedLmModel;
                    const defaultDisplayName = formatCleanModelName(selectedId) || selectedId;
                    const autoOrigin = detectModelOrigin({
                      modelId: selectedId,
                      backendType: settings.activeBackendType,
                    });
                    const activeOrigin = resolveModelOrigin(
                      { modelId: selectedId, backendType: settings.activeBackendType },
                      settings.modelIconOverrides,
                    );
                    const hasCustomIcon = Boolean(settings.modelIconOverrides?.[selectedId]);
                    const hasCustomAlias = Boolean(
                      settings.modelDisplayAliases?.[selectedId]?.trim() &&
                        settings.modelDisplayAliases[selectedId].trim() !== defaultDisplayName,
                    );
                    const activeOptionLabel =
                      MODEL_ICON_OPTIONS.find((o) => o.id === activeOrigin)?.label ?? 'Auto';
                    const genericOptions = MODEL_ICON_OPTIONS.filter((o) => o.group === 'generic');
                    const providerOptions = MODEL_ICON_OPTIONS.filter((o) => o.group === 'provider');

                    const setIconOverride = (nextOrigin: ModelOrigin | null) => {
                      const nextOverrides = { ...(settings.modelIconOverrides ?? {}) };
                      if (nextOrigin) {
                        nextOverrides[selectedId] = nextOrigin;
                      } else {
                        delete nextOverrides[selectedId];
                      }
                      onUpdateSettings({ modelIconOverrides: nextOverrides });
                      setShowIconMenu(false);
                    };

                    return (
                      <div>
                        <label
                          htmlFor="lm-model-alias-input"
                          className="block text-[12px] font-semibold text-[var(--lc-surf-ink2)]"
                        >
                          Display Name &amp; Icon in LowCon (edit directly for{' '}
                          <code className="font-mono text-[11px]">{selectedId}</code>)
                        </label>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          {/* Compact Icon Selector to the left of Display Name */}
                          <div ref={iconMenuRef} className="relative">
                            <button
                              type="button"
                              data-testid="lm-model-icon-trigger"
                              aria-label="Choose model icon"
                              aria-expanded={showIconMenu}
                              onClick={() => setShowIconMenu((prev) => !prev)}
                              title={`Icon: ${hasCustomIcon ? activeOptionLabel : `Auto (${activeOptionLabel})`}`}
                              className="inline-flex h-[34px] items-center gap-1.5 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 text-[12px] font-medium text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)] focus:border-[var(--lc-accent)] focus:outline-none"
                            >
                              <ModelOriginIcon origin={activeOrigin} size={15} />
                              <span className="text-[11.5px] text-[var(--lc-surf-ink2)]">
                                {hasCustomIcon ? activeOptionLabel : 'Auto'}
                              </span>
                              <ChevronDown className="h-3 w-3 text-[var(--lc-surf-mute)]" />
                            </button>

                            {showIconMenu && (
                              <div
                                role="menu"
                                data-testid="lm-model-icon-menu"
                                className="absolute top-full left-0 z-40 mt-1.5 w-[376px] max-w-[calc(100vw-3rem)] rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-2 text-[var(--lc-surf-ink)] shadow-xl"
                              >
                                <button
                                  type="button"
                                  data-testid="lm-model-icon-option-auto"
                                  onClick={() => setIconOverride(null)}
                                  className={`flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                                    !hasCustomIcon
                                      ? 'bg-[var(--lc-accent)]/12 font-semibold text-[var(--lc-accent)]'
                                      : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
                                  }`}
                                >
                                  <span className="flex items-center gap-2">
                                    <ModelOriginIcon origin={autoOrigin} size={14} />
                                    <span>Auto (from base model)</span>
                                  </span>
                                  {!hasCustomIcon && <span className="text-[10.5px]">Active</span>}
                                </button>

                                <div className="mt-2 px-1.5 pb-1 text-[10.5px] font-semibold tracking-wide text-[var(--lc-surf-mute)] uppercase">
                                  Generic AI
                                </div>
                                <div className="grid grid-cols-3 gap-1">
                                  {genericOptions.map((opt) => {
                                    const selected = hasCustomIcon && activeOrigin === opt.id;
                                    return (
                                      <button
                                        key={opt.id}
                                        type="button"
                                        data-testid={`lm-model-icon-option-${opt.id}`}
                                        onClick={() => setIconOverride(opt.id)}
                                        className={`flex items-center gap-1.5 rounded-[6px] border px-2 py-1.5 text-[11.5px] transition-colors ${
                                          selected
                                            ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)]/12 font-semibold text-[var(--lc-surf-ink)]'
                                            : 'border-transparent text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
                                        }`}
                                      >
                                        <ModelOriginIcon origin={opt.id} size={14} />
                                        <span className="truncate">{opt.label}</span>
                                      </button>
                                    );
                                  })}
                                </div>

                                <div className="mt-2 px-1.5 pb-1 text-[10.5px] font-semibold tracking-wide text-[var(--lc-surf-mute)] uppercase">
                                  Models &amp; Providers
                                </div>
                                <div className="grid max-h-[340px] grid-cols-3 gap-1 overflow-y-auto pr-0.5">
                                  {providerOptions.map((opt) => {
                                    const selected = hasCustomIcon && activeOrigin === opt.id;
                                    return (
                                      <button
                                        key={opt.id}
                                        type="button"
                                        data-testid={`lm-model-icon-option-${opt.id}`}
                                        onClick={() => setIconOverride(opt.id)}
                                        className={`flex items-center gap-1.5 rounded-[6px] border px-2 py-1.5 text-[11.5px] transition-colors ${
                                          selected
                                            ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)]/12 font-semibold text-[var(--lc-surf-ink)]'
                                            : 'border-transparent text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
                                        }`}
                                      >
                                        <ModelOriginIcon origin={opt.id} size={14} />
                                        <span className="truncate">{opt.label}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>

                          <input
                            id="lm-model-alias-input"
                            data-testid="lm-model-alias-input"
                            type="text"
                            value={aliasDraft}
                            onChange={(e) => {
                              const val = e.target.value;
                              setAliasDraft(val);
                              const nextAliases = { ...(settings.modelDisplayAliases ?? {}) };
                              const trimmed = val.trim();
                              if (trimmed && trimmed !== defaultDisplayName) {
                                nextAliases[selectedId] = val;
                                prevAliasSyncRef.current = { id: selectedId, saved: val };
                              } else {
                                delete nextAliases[selectedId];
                                prevAliasSyncRef.current = { id: selectedId, saved: '' };
                              }
                              onUpdateSettings({ modelDisplayAliases: nextAliases });
                            }}
                            onBlur={() => {
                              if (!aliasDraft.trim()) {
                                prevAliasSyncRef.current = { id: selectedId, saved: '' };
                                setAliasDraft(defaultDisplayName);
                              }
                            }}
                            className="min-w-[200px] flex-1 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[13px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
                          />
                          {(hasCustomAlias || hasCustomIcon) && (
                            <button
                              type="button"
                              data-testid="lm-model-alias-reset"
                              onClick={() => {
                                const nextAliases = { ...(settings.modelDisplayAliases ?? {}) };
                                const nextIcons = { ...(settings.modelIconOverrides ?? {}) };
                                delete nextAliases[selectedId];
                                delete nextIcons[selectedId];
                                prevAliasSyncRef.current = { id: selectedId, saved: '' };
                                setAliasDraft(defaultDisplayName);
                                onUpdateSettings({
                                  modelDisplayAliases: nextAliases,
                                  modelIconOverrides: nextIcons,
                                });
                              }}
                              className="rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
                            >
                              Reset to Auto
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
                );
              })()}

              {/* Model Selector Order & Pinned Models */}
              <div className="border-t border-[var(--lc-surf-line)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--lc-surf-ink)]">
                      Model Selector Sorting &amp; Pins
                    </div>
                    <p className="text-[12px] text-[var(--lc-surf-mute)]">
                      Pinned models stay at the top of the model selector. Remaining models follow the
                      sort mode below.
                    </p>
                  </div>
                </div>

                <div
                  className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3"
                  role="group"
                  aria-label="Model selector sort order"
                >
                  {MODEL_SORT_OPTIONS.map((opt) => {
                    const activeSort = resolveModelSortOrder(settings.modelSortOrder);
                    const isActive = activeSort === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`model-sort-${opt.id}`}
                        aria-pressed={isActive}
                        onClick={() => onUpdateSettings({ modelSortOrder: opt.id })}
                        className={`rounded-[6px] border px-3 py-2 text-left transition-colors ${
                          isActive
                            ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)] text-[var(--lc-accent-contrast)]'
                            : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)]'
                        }`}
                      >
                        <div className="text-[12.5px] font-semibold">{opt.label}</div>
                        <div
                          className={`text-[11px] ${
                            isActive ? 'opacity-85' : 'text-[var(--lc-surf-mute)]'
                          }`}
                        >
                          {opt.hint}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {(() => {
                  const pinnedList = settings.pinnedModels ?? [];
                  const pinnedSet = new Set(pinnedList);
                  const activeSort = resolveModelSortOrder(settings.modelSortOrder);
                  const effectiveCtx = activeModel
                    ? getEffectiveContextLimit(activeModel, settings.contextLimitOverride)
                    : settings.contextLimitOverride;
                  const sortedLmForPins = sortAndPinLmModels(visibleLmModels, {
                    pinnedModels: pinnedList,
                    sortOrder: activeSort,
                    modelDisplayAliases: settings.modelDisplayAliases,
                    modelIconOverrides: settings.modelIconOverrides,
                    contextLimit: effectiveCtx,
                  });
                  const sortedProfilesForPins = sortAndPinModelProfiles(models, {
                    pinnedModels: pinnedList,
                    sortOrder: activeSort,
                    modelIconOverrides: settings.modelIconOverrides,
                    contextLimit: effectiveCtx,
                  });
                  if (
                    sortedLmForPins.length === 0 &&
                    sortedProfilesForPins.length === 0 &&
                    hiddenList.length === 0
                  ) {
                    return null;
                  }
                  return (
                    <>
                    {(sortedLmForPins.length > 0 || sortedProfilesForPins.length > 0) && (
                    <div className="mt-3" data-testid="settings-pin-list">
                      <div className="mb-1.5 text-[11.5px] font-semibold text-[var(--lc-surf-ink2)]">
                        Pin Models to Top ({pinnedList.length} pinned)
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {sortedLmForPins.map((lmName) => {
                          const isPinned = pinnedSet.has(lmName);
                          const cleanName = resolveModelDisplayName(
                            lmName,
                            settings.modelDisplayAliases,
                          );
                          const sizeB = parseModelParameterCountBillions({ modelId: lmName });
                          const origin = resolveModelOrigin(
                            { modelId: lmName, backendType: settings.activeBackendType },
                            settings.modelIconOverrides,
                          );
                          return (
                            <button
                              key={`lm:${lmName}`}
                              type="button"
                              data-testid={`settings-pin-model-${lmName}`}
                              aria-pressed={isPinned}
                              title={lmName}
                              onClick={() =>
                                onUpdateSettings({
                                  pinnedModels: togglePinnedModel(settings.pinnedModels, lmName),
                                })
                              }
                              className={`inline-flex max-w-full items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                                isPinned
                                  ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)]/12 text-[var(--lc-accent)]'
                                  : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
                              }`}
                            >
                              <ModelOriginIcon origin={origin} size={13} />
                              <span className="truncate">{cleanName}</span>
                              {sizeB !== null && (
                                <span className="rounded bg-[var(--lc-bg)] px-1 py-[0.5px] font-mono text-[10px] opacity-80">
                                  {sizeB}B
                                </span>
                              )}
                              <Pin className={`h-3 w-3 shrink-0 ${isPinned ? 'fill-current' : 'opacity-65'}`} />
                            </button>
                          );
                        })}
                        {sortedProfilesForPins.map((m) => {
                          const isPinned = pinnedSet.has(m.id);
                          const origin = resolveModelOrigin(
                            {
                              modelId: m.id,
                              profileName: m.name,
                              architecture: m.architecture,
                              backendType: m.backendType,
                            },
                            settings.modelIconOverrides,
                          );
                          return (
                            <button
                              key={`profile:${m.id}`}
                              type="button"
                              data-testid={`settings-pin-model-${m.id}`}
                              aria-pressed={isPinned}
                              onClick={() =>
                                onUpdateSettings({
                                  pinnedModels: togglePinnedModel(settings.pinnedModels, m.id),
                                })
                              }
                              className={`inline-flex max-w-full items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                                isPinned
                                  ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)]/12 text-[var(--lc-accent)]'
                                  : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
                              }`}
                            >
                              <ModelOriginIcon origin={origin} size={13} />
                              <span className="truncate">{m.name}</span>
                              <Pin className={`h-3 w-3 shrink-0 ${isPinned ? 'fill-current' : 'opacity-65'}`} />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    )}
                    {hiddenList.length > 0 && (
                      <div className="mt-3" data-testid="settings-hidden-models-list">
                        <div className="mb-1.5 text-[11.5px] font-semibold text-[var(--lc-surf-mute)]">
                          Hidden Models ({hiddenList.length} — click to restore)
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {hiddenList.map((hiddenId) => (
                            <button
                              key={`hidden:${hiddenId}`}
                              type="button"
                              data-testid={`settings-unhide-model-${hiddenId}`}
                              onClick={() => toggleHideModel(hiddenId)}
                              className="inline-flex items-center gap-1.5 rounded-[6px] border border-dashed border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1 text-[11.5px] text-[var(--lc-surf-mute)] hover:border-[var(--lc-accent)] hover:text-[var(--lc-surf-ink)]"
                            >
                              <EyeOff className="h-3 w-3" />
                              <span>{resolveModelDisplayName(hiddenId, settings.modelDisplayAliases)}</span>
                              <span className="text-[10px] opacity-75">Unhide</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    </>
                  );
                })()}
              </div>
            </div>
          </section>

          {/* 2b. Reasoning & Prompt Effort */}
          <section className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--lc-surf-ink)]" />
                <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">
                  Prompt Effort (System Prompt Fallback)
                </h2>
              </div>

              <div className="flex items-center gap-2.5">
                <span className="text-[12px] font-medium text-[var(--lc-surf-ink2)]">
                  Prompt effort
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.promptEffortEnabled}
                  aria-label="Toggle prompt effort system prompt injection"
                  data-testid="prompt-effort-toggle"
                  onClick={() =>
                    onUpdateSettings({ promptEffortEnabled: !settings.promptEffortEnabled })
                  }
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    settings.promptEffortEnabled ? 'bg-[var(--lc-accent)]' : 'bg-[var(--lc-seg-tpl)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full shadow-sm transition-transform ${
                      settings.promptEffortEnabled
                        ? 'translate-x-[18px] bg-[var(--lc-accent-contrast)]'
                        : 'translate-x-[3px] bg-[var(--lc-surface)]'
                    }`}
                  />
                </button>
              </div>
            </div>

            <p className="mt-1 text-[12.5px] text-[var(--lc-surf-mute)]">
              When enabled, models that ignore native <code>reasoning_effort</code> receive the
              active effort level&apos;s system prompt below. When disabled, LowCon forwards{' '}
              <code>reasoning_effort</code> directly to LM Studio.
            </p>

            <div className="mt-4 space-y-3">
              {(
                [
                  { id: 'low', label: 'Low' },
                  { id: 'medium', label: 'Medium' },
                  { id: 'high', label: 'High' },
                  { id: 'xhigh', label: 'Extra High (xhigh)' },
                ] as Array<{ id: EffortLevel; label: string }>
              ).map((lvl) => {
                const isActiveLevel = settings.effortLevel === lvl.id;
                return (
                  <div key={lvl.id}>
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor={`prompt-effort-${lvl.id}`}
                        className="text-[12px] font-semibold text-[var(--lc-surf-ink2)]"
                      >
                        {lvl.label}
                        {isActiveLevel && (
                          <span className="ml-2 rounded bg-[var(--lc-accent)]/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--lc-accent)]">
                            Active
                          </span>
                        )}
                      </label>
                    </div>
                    <textarea
                      id={`prompt-effort-${lvl.id}`}
                      rows={2}
                      value={settings.promptEffortPrompts[lvl.id]}
                      onChange={(e) =>
                        onUpdateSettings({
                          promptEffortPrompts: {
                            ...settings.promptEffortPrompts,
                            [lvl.id]: e.target.value,
                          },
                        })
                      }
                      className="mt-1 w-full rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12.5px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
                    />
                  </div>
                );
              })}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      promptEffortPrompts: { ...DEFAULT_PROMPT_EFFORT_PROMPTS },
                    })
                  }
                  className="rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
                >
                  Reset default prompts
                </button>
              </div>
            </div>
          </section>
              </>
              );
            })()}

            {activeCategory === 'context' && (
              <>
          {/* 3. Context Budget Allocation */}
          <section className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]">
            <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">Context Budget Allocation</h2>
            <p className="mt-1 text-[12.5px] text-[var(--lc-surf-mute)]">
              Reply reserve and safety margin are held first on every turn. Output generation is
              strictly capped to the computed reply reserve.
            </p>

            <div className="mt-4 space-y-4">
              <div>
                <div className="flex items-center justify-between text-[13px]">
                  <label htmlFor="output-reserve-slider" className="font-medium text-[var(--lc-surf-ink)]">
                    Output Reply Reserve
                  </label>
                  <span
                    data-testid="output-reserve-value"
                    className="font-bold text-[var(--lc-accent)] tabular-nums"
                  >
                    {settings.outputReservePct}%
                  </span>
                </div>
                <input
                  id="output-reserve-slider"
                  type="range"
                  min={5}
                  max={50}
                  step={1}
                  value={settings.outputReservePct}
                  onChange={(e) => onUpdateSettings({ outputReservePct: Number(e.target.value) })}
                  className="mt-1.5 w-full accent-[var(--lc-accent)]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-[13px]">
                  <label htmlFor="safety-margin-slider" className="font-medium text-[var(--lc-surf-ink)]">
                    Overflow Safety Margin
                  </label>
                  <span
                    data-testid="safety-margin-value"
                    className="font-bold text-[var(--lc-accent)] tabular-nums"
                  >
                    {settings.safetyMarginPct}%
                  </span>
                </div>
                <input
                  id="safety-margin-slider"
                  type="range"
                  min={2}
                  max={25}
                  step={1}
                  value={settings.safetyMarginPct}
                  onChange={(e) => onUpdateSettings({ safetyMarginPct: Number(e.target.value) })}
                  className="mt-1.5 w-full accent-[var(--lc-accent)]"
                />
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <label htmlFor="context-limit-slider" className="font-medium text-[var(--lc-surf-ink)]">
                    Working Context Cap
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="context-limit-input"
                      aria-label="Working Context Cap exact tokens"
                      type="number"
                      min={256}
                      max={131072}
                      step={256}
                      value={settings.contextLimitOverride}
                      onChange={(e) => {
                        const parsed = Number(e.target.value);
                        if (Number.isFinite(parsed)) {
                          onUpdateSettings({
                            contextLimitOverride: Math.max(256, Math.min(131072, Math.round(parsed))),
                          });
                        }
                      }}
                      className="w-24 rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-0.5 text-right font-mono text-[12.5px] font-bold text-[var(--lc-surf-ink)] tabular-nums focus:border-[var(--lc-accent)] focus:outline-none"
                    />
                    <span className="text-[12px] text-[var(--lc-surf-mute)]">tokens</span>
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Context token presets">
                  {CONTEXT_PRESETS.map((preset) => {
                    const isActive = settings.contextLimitOverride === preset.value;
                    return (
                      <button
                        key={preset.value}
                        type="button"
                        data-testid={`ctx-preset-${preset.label}`}
                        onClick={() => onUpdateSettings({ contextLimitOverride: preset.value })}
                        className={`rounded-[5px] border px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums transition-colors ${
                          isActive
                            ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)] text-[var(--lc-accent-contrast)]'
                            : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <input
                  id="context-limit-slider"
                  type="range"
                  min={512}
                  max={131072}
                  step={512}
                  value={Math.min(131072, settings.contextLimitOverride)}
                  onChange={(e) =>
                    onUpdateSettings({ contextLimitOverride: Number(e.target.value) })
                  }
                  className="mt-2 w-full accent-[var(--lc-accent)]"
                />

                {modelCap !== null && modelCap < settings.contextLimitOverride && (
                  <p className="mt-1 text-[11.5px] text-[var(--lc-warn)]">
                    Active model ({activeModel?.name}) is capped at {formatNumber(modelCap)} tokens
                    in Models, so effective context is {formatNumber(effectivePreviewLimit)} tokens.
                  </p>
                )}
              </div>

              {previewPartition.ok && (
                <div className="grid grid-cols-3 gap-3 rounded-[6px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-3.5 py-2.5 text-[12px] text-[var(--lc-panel-ink)]">
                  <div>
                    <div className="text-[var(--lc-panel-mute)]">Prompt Budget</div>
                    <div className="font-bold text-[var(--lc-panel-ink)] tabular-nums">
                      {formatNumber(previewPartition.partition.promptBudget)} tok
                    </div>
                  </div>
                  <div>
                    <div className="text-[var(--lc-panel-mute)]">Output Reserve Floor</div>
                    <div className="font-bold text-[var(--lc-panel-ink)] tabular-nums">
                      {formatNumber(previewPartition.partition.outputReserve)} tok
                    </div>
                  </div>
                  <div>
                    <div className="text-[var(--lc-panel-mute)]">Safety Margin</div>
                    <div className="font-bold text-[var(--lc-panel-ink)] tabular-nums">
                      {formatNumber(previewPartition.partition.safetyMargin)} tok
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-3 border-t border-[var(--lc-surf-line)] pt-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-[13.5px] font-medium text-[var(--lc-surf-ink)]">
                      Use free prompt capacity for longer replies
                    </div>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--lc-surf-mute)]">
                      Expands per-turn `max_tokens` to `outputReserve + unused prompt budget` so
                      models do not hit an artificial output ceiling on spacious prompts.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.expandReplyToFreeContext !== false}
                    data-testid="toggle-expand-reply-budget"
                    onClick={() =>
                      onUpdateSettings({
                        expandReplyToFreeContext: !(settings.expandReplyToFreeContext !== false),
                      })
                    }
                    className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      settings.expandReplyToFreeContext !== false
                        ? 'bg-[var(--lc-accent)]'
                        : 'bg-[var(--lc-surf-line)]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        settings.expandReplyToFreeContext !== false
                          ? 'translate-x-4.5'
                          : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-[13.5px] font-medium text-[var(--lc-surf-ink)]">
                      Auto-continue when hitting output limit
                    </div>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--lc-surf-mute)]">
                      Seamlessly stitches up to 2 continuation passes onto the same reply when a
                      model stops at `max_tokens`, or hands off from long thinking into the answer.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.autoContinueOnMaxTokens !== false}
                    data-testid="toggle-auto-continue"
                    onClick={() =>
                      onUpdateSettings({
                        autoContinueOnMaxTokens: !(settings.autoContinueOnMaxTokens !== false),
                      })
                    }
                    className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      settings.autoContinueOnMaxTokens !== false
                        ? 'bg-[var(--lc-accent)]'
                        : 'bg-[var(--lc-surf-line)]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        settings.autoContinueOnMaxTokens !== false
                          ? 'translate-x-4.5'
                          : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-[13.5px] font-medium text-[var(--lc-surf-ink)]">
                      Live Thinking Guard (cut runaway thinking early)
                    </div>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--lc-surf-mute)]">
                      If a model burns 70% of its turn token budget in `&lt;think&gt;` with zero
                      visible answer yet, interrupts thinking and triggers a concise answer handoff.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.thinkingGuardEnabled === true}
                    data-testid="toggle-thinking-guard"
                    onClick={() =>
                      onUpdateSettings({
                        thinkingGuardEnabled: !(settings.thinkingGuardEnabled === true),
                      })
                    }
                    className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      settings.thinkingGuardEnabled === true
                        ? 'bg-[var(--lc-accent)]'
                        : 'bg-[var(--lc-surf-line)]'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        settings.thinkingGuardEnabled === true ? 'translate-x-4.5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
          </section>
              </>
            )}

            {activeCategory === 'tools' && (
              <>
          {/* 3b. Workspace Files & AI Edit Permissions */}
          <section className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FolderLock className="h-4 w-4 text-[var(--lc-surf-ink)]" />
                <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">
                  Files Tab &amp; LLM Edit Permissions
                </h2>
              </div>

              <div className="flex items-center gap-2.5">
                <span className="text-[12px] font-medium text-[var(--lc-surf-ink2)]">
                  Allow LLM edits overall
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.allowAiFileEdits}
                  aria-label="Toggle LLM file edits overall"
                  data-testid="ai-file-edits-toggle"
                  onClick={() =>
                    onUpdateSettings({ allowAiFileEdits: !settings.allowAiFileEdits })
                  }
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    settings.allowAiFileEdits ? 'bg-[var(--lc-accent)]' : 'bg-[var(--lc-seg-tpl)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full shadow-sm transition-transform ${
                      settings.allowAiFileEdits
                        ? 'translate-x-[18px] bg-[var(--lc-accent-contrast)]'
                        : 'translate-x-[3px] bg-[var(--lc-surface)]'
                    }`}
                  />
                </button>
              </div>
            </div>

            <p className="mt-1 text-[12.5px] text-[var(--lc-surf-mute)]">
              Controls whether models can modify or overwrite existing files (both in the persistent
              Files tab and generated session files). When disabled, models can still inspect files
              read-only. Individual files can also be locked inside the Files tab.
            </p>
          </section>

          {/* 3c. Scoped Local Folder & Command Runner (Opt-In) */}
          <section
            data-testid="settings-project-tools-section"
            className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-[var(--lc-surf-ink)]" />
                <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">
                  Local Machine Folder Tools &amp; Check Runner (Opt-In)
                </h2>
              </div>
              <span className="rounded-[4px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-2 py-0.5 text-[11px] font-semibold text-[var(--lc-panel-ink2)]">
                Zero-Cloud · Per-Action Confirmation
              </span>
            </div>
            <p className="mt-1 text-[12.5px] text-[var(--lc-surf-mute)]">
              Restricts local filesystem access (`list_files`, `read_file_lines`, `search_in_files`,
              `edit_project_file`, `write_project_file`) strictly to one chosen project folder. Every
              disk edit, write, and command execution pauses for your explicit confirmation click.
            </p>

            <div className="mt-4 space-y-3.5">
              <div>
                <label
                  htmlFor="project-root-dir-input"
                  className="block text-[12px] font-semibold text-[var(--lc-surf-ink2)]"
                >
                  Scoped Project Folder Path
                </label>
                <div className="mt-1 flex flex-wrap gap-2">
                  <input
                    id="project-root-dir-input"
                    type="text"
                    value={projectCfg.rootDir}
                    onChange={(e) => {
                      setProjectFolderNotice(null);
                      onUpdateSettings({
                        projectTools: { ...projectCfg, rootDir: e.target.value },
                      });
                    }}
                    placeholder="C:\Users\you\Projects\my-repo"
                    className="min-w-[260px] flex-1 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 font-mono text-[12.5px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
                  />
                  {hasDesktopPicker && (
                    <button
                      type="button"
                      onClick={() => void handleBrowseProjectFolder()}
                      className="rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)]"
                    >
                      Browse...
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="validate-project-folder-btn"
                    onClick={() => void handleValidateProjectFolder()}
                    disabled={isValidatingFolder}
                    className="rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)] disabled:opacity-50"
                  >
                    {isValidatingFolder ? 'Checking...' : 'Verify Folder'}
                  </button>
                </div>
                {projectFolderNotice && (
                  <p
                    className={`mt-1.5 text-[12px] ${
                      projectFolderNotice.kind === 'ok'
                        ? 'text-[var(--lc-success)]'
                        : 'text-[var(--lc-danger)]'
                    }`}
                  >
                    {projectFolderNotice.text}
                  </p>
                )}
              </div>

              <div className="flex items-start justify-between gap-4 border-t border-[var(--lc-surf-line)] pt-3">
                <div>
                  <div className="text-[13.5px] font-medium text-[var(--lc-surf-ink)]">
                    Enable Scoped Local Folder Tools
                  </div>
                  <p className="mt-0.5 text-[12px] text-[var(--lc-surf-mute)]">
                    Exposes `list_files`, `read_file_lines`, `search_in_files`, `edit_project_file`,
                    and `write_project_file` (with diff previews &amp; per-action confirmation) for the
                    folder above.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={projectCfg.enabled}
                  data-testid="toggle-project-tools-enabled"
                  onClick={() =>
                    onUpdateSettings({
                      projectTools: { ...projectCfg, enabled: !projectCfg.enabled },
                    })
                  }
                  className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    projectCfg.enabled ? 'bg-[var(--lc-accent)]' : 'bg-[var(--lc-surf-line)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      projectCfg.enabled ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-start justify-between gap-4 border-t border-[var(--lc-surf-line)] pt-3">
                <div>
                  <div className="text-[13.5px] font-medium text-[var(--lc-surf-ink)]">
                    Enable Command / Test Runner (`run_check`)
                  </div>
                  <p className="mt-0.5 text-[12px] text-[var(--lc-surf-mute)]">
                    Lets models propose checks like `rustc --test file.rs` or `pytest`. Always waits
                    for your explicit Allow click and returns only truncated stdout/stderr.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={projectCfg.runCheckEnabled}
                  data-testid="toggle-run-check-enabled"
                  onClick={() =>
                    onUpdateSettings({
                      projectTools: {
                        ...projectCfg,
                        runCheckEnabled: !projectCfg.runCheckEnabled,
                      },
                    })
                  }
                  className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    projectCfg.runCheckEnabled ? 'bg-[var(--lc-accent)]' : 'bg-[var(--lc-surf-line)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      projectCfg.runCheckEnabled ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* 3d. Local MCP Bridge (127.0.0.1 Only) */}
          <section
            data-testid="settings-mcp-section"
            className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Plug className="h-4 w-4 text-[var(--lc-surf-ink)]" />
                <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">
                  Local MCP Bridge (127.0.0.1 / Loopback Only)
                </h2>
              </div>
              <span className="rounded-[4px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-2 py-0.5 text-[11px] font-semibold text-[var(--lc-panel-ink2)]">
                SQLite · Obsidian · Git · Local Docs
              </span>
            </div>
            <p className="mt-1 text-[12.5px] text-[var(--lc-surf-mute)]">
              Connect local HTTP/SSE MCP servers running on loopback (`127.0.0.1`, `localhost`, or
              `::1`). Non-loopback endpoints are strictly rejected to preserve zero-cloud isolation.
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              <input
                type="text"
                aria-label="MCP server name"
                value={mcpNameDraft}
                onChange={(e) => setMcpNameDraft(e.target.value)}
                placeholder="Name (e.g. sqlite, obsidian)"
                className="w-44 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12.5px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
              />
              <input
                type="text"
                aria-label="MCP loopback endpoint URL"
                value={mcpEndpointDraft}
                onChange={(e) => setMcpEndpointDraft(e.target.value)}
                placeholder="http://127.0.0.1:8000/mcp"
                className="min-w-[240px] flex-1 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 font-mono text-[12.5px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
              />
              <button
                type="button"
                data-testid="add-mcp-server-btn"
                onClick={() => void handleAddMcpServer()}
                disabled={discoveringMcpId === 'new'}
                className="rounded-[6px] bg-[var(--lc-accent)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)] disabled:opacity-50"
              >
                {discoveringMcpId === 'new' ? 'Discovering...' : 'Add & Discover'}
              </button>
            </div>

            {mcpNotice && (
              <p
                className={`mt-2 text-[12px] ${
                  mcpNotice.kind === 'ok' ? 'text-[var(--lc-success)]' : 'text-[var(--lc-danger)]'
                }`}
              >
                {mcpNotice.text}
              </p>
            )}

            {mcpServers.length > 0 && (
              <div className="mt-3.5 space-y-2.5">
                {mcpServers.map((srv) => (
                  <div
                    key={srv.id}
                    className="rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)]/45 p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-semibold text-[var(--lc-surf-ink)]">
                            {srv.name}
                          </span>
                          <span className="font-mono text-[11.5px] text-[var(--lc-surf-mute)]">
                            {srv.endpoint}
                          </span>
                          {srv.lastStatus && (
                            <span className="text-[11px] text-[var(--lc-surf-ink2)]">
                              · {srv.lastStatus}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--lc-surf-ink2)]">
                          <input
                            type="checkbox"
                            checked={Boolean(srv.requireApproval)}
                            onChange={(e) =>
                              onUpdateSettings({
                                mcpServers: mcpServers.map((m) =>
                                  m.id === srv.id
                                    ? { ...m, requireApproval: e.target.checked }
                                    : m,
                                ),
                              })
                            }
                            className="accent-[var(--lc-accent)]"
                          />
                          <span>Confirm calls</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => void handleRefreshMcpServer(srv)}
                          disabled={discoveringMcpId === srv.id}
                          className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-1 text-[11.5px] text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${discoveringMcpId === srv.id ? 'animate-spin' : ''}`}
                          />
                          <span>Refresh</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              mcpServers: mcpServers.map((m) =>
                                m.id === srv.id ? { ...m, enabled: !m.enabled } : m,
                              ),
                            })
                          }
                          className={`rounded-[5px] border px-2 py-1 text-[11.5px] font-medium ${
                            srv.enabled
                              ? 'border-[var(--lc-success)]/40 bg-[var(--lc-success)]/10 text-[var(--lc-success)]'
                              : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-mute)]'
                          }`}
                        >
                          {srv.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              mcpServers: mcpServers.filter((m) => m.id !== srv.id),
                            })
                          }
                          aria-label={`Remove MCP server ${srv.name}`}
                          className="rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-1 text-[var(--lc-surf-mute)] hover:text-[var(--lc-danger)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {srv.tools.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {srv.tools.map((t) => (
                          <span
                            key={t.name}
                            title={t.description || t.name}
                            className="rounded-[4px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-2 py-0.5 font-mono text-[11px] text-[var(--lc-panel-ink2)]"
                          >
                            {t.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
              </>
            )}

            {activeCategory === 'security' && (
              <>
          {/* Chat History Retention Policy */}
          {(() => {
            const activeRetention = resolveChatRetentionPeriod(settings.chatRetentionPeriod);
            const activeRetentionMeta =
              CHAT_RETENTION_OPTIONS.find((opt) => opt.id === activeRetention) ??
              CHAT_RETENTION_OPTIONS[0];
            const expiredCount = countExpiredSessions(
              sessions,
              activeRetention,
              Date.now(),
              generatingSessionId,
            );
            return (
              <section className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Clock className="h-4 w-4 text-[var(--lc-surf-ink)]" />
                      <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">
                        Chat Auto-Delete (Keep Chats)
                      </h2>
                    </div>
                    <p className="mt-1 text-[12.5px] text-[var(--lc-surf-mute)]">
                      {activeRetentionMeta.description}. Expired chats are automatically pruned on
                      startup and periodically while running.
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <label htmlFor="chat-retention-select" className="sr-only">
                      Keep chats duration
                    </label>
                    <select
                      id="chat-retention-select"
                      data-testid="chat-retention-select"
                      value={activeRetention}
                      onChange={(e) => {
                        setPruneNotice(null);
                        onUpdateSettings({
                          chatRetentionPeriod: e.target.value as ChatRetentionPeriod,
                        });
                      }}
                      className="rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
                    >
                      {CHAT_RETENTION_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {(expiredCount > 0 || pruneNotice) && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)]/60 px-3 py-2 text-[12px]">
                    <span className="text-[var(--lc-surf-ink2)]">
                      {pruneNotice ??
                        `${expiredCount} inactive ${
                          expiredCount === 1 ? 'chat is' : 'chats are'
                        } older than ${activeRetentionMeta.label.toLowerCase()}.`}
                    </span>
                    {expiredCount > 0 && onPruneExpiredChatsNow && (
                      <button
                        type="button"
                        data-testid="prune-expired-chats-now"
                        onClick={() => {
                          const removed = onPruneExpiredChatsNow(activeRetention);
                          setPruneNotice(
                            removed > 0
                              ? `Deleted ${removed} expired ${removed === 1 ? 'chat' : 'chats'}.`
                              : 'No expired chats to delete.',
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--lc-danger)]/40 bg-[var(--lc-danger)]/10 px-2.5 py-1 text-[11.5px] font-semibold text-[var(--lc-danger)] hover:bg-[var(--lc-danger)]/18"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Delete {expiredCount} expired now</span>
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })()}

          {/* 4. Encrypted Local Storage Vault */}
          <section className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-[var(--lc-surf-ink)]" />
                <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">
                  Encrypted Local Storage Vault (AES-256-GCM)
                </h2>
              </div>
              {vaultModeActive && (
                <span
                  data-testid="vault-active-badge"
                  className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--lc-success)]/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--lc-success)]"
                >
                  <ShieldCheck className="h-3 w-3" />
                  Encrypted at rest
                </span>
              )}
            </div>
            <p className="mt-1 text-[12.5px] text-[var(--lc-surf-mute)]">
              Seals your entire local workspace (sessions, memory notes, models, files, and settings)
              with PBKDF2-SHA256 (150,000 iterations) + AES-256-GCM authenticated encryption. Once
              enabled, every change saves directly to ciphertext — plaintext is never written back to
              local storage.
            </p>
            <div className="mt-2 font-mono text-[11.5px] text-[var(--lc-surf-ink2)]">
              Storage: {settings.storageNamespace}
            </div>

            {vaultModeActive && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-[6px] border border-[var(--lc-success)]/30 bg-[var(--lc-success)]/8 px-3.5 py-2.5">
                <div className="text-[12.5px] text-[var(--lc-surf-ink)]">
                  Vault encryption is active. Reloading or closing the tab automatically requires your
                  passphrase.
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onLockActiveVaultNow && (
                    <button
                      type="button"
                      data-testid="vault-relock-now"
                      onClick={onLockActiveVaultNow}
                      className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--lc-accent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      <span>Lock Screen Now</span>
                    </button>
                  )}
                  {onDisableVaultEncryption && (
                    <button
                      type="button"
                      data-testid="vault-disable-encryption"
                      onClick={onDisableVaultEncryption}
                      className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
                    >
                      <Unlock className="h-3.5 w-3.5" />
                      <span>Disable Encryption</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <form onSubmit={(e) => void handleLockVaultSubmit(e)} className="mt-3.5 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="vault-passphrase-input"
                    className="block text-[12px] font-semibold text-[var(--lc-surf-ink2)]"
                  >
                    {vaultModeActive ? 'New Vault Passphrase (rotate key)' : 'Vault Passphrase (min 8 chars)'}
                  </label>
                  <input
                    id="vault-passphrase-input"
                    type="password"
                    autoComplete="new-password"
                    value={vaultPassphrase}
                    onChange={(e) => setVaultPassphrase(e.target.value)}
                    placeholder="Enter at least 8 characters"
                    className="mt-1 w-full rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[13px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
                  />
                  {passphraseStrength && (
                    <div className={`mt-1 text-[11.5px] font-medium ${passphraseStrength.colorClass}`}>
                      {passphraseStrength.label}
                    </div>
                  )}
                </div>
                <div>
                  <label
                    htmlFor="vault-confirm-input"
                    className="block text-[12px] font-semibold text-[var(--lc-surf-ink2)]"
                  >
                    Confirm Passphrase
                  </label>
                  <input
                    id="vault-confirm-input"
                    type="password"
                    autoComplete="new-password"
                    value={vaultConfirm}
                    onChange={(e) => setVaultConfirm(e.target.value)}
                    placeholder="Re-enter passphrase"
                    className="mt-1 w-full rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[13px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
                  />
                </div>
              </div>

              {vaultError && (
                <div role="alert" className="text-[12.5px] font-medium text-[var(--lc-danger)]">
                  {vaultError}
                </div>
              )}

              <button
                type="submit"
                disabled={isSealing}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--lc-accent)] px-4 py-1.5 text-[13px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)] disabled:opacity-50"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>
                  {isSealing
                    ? 'Sealing Vault...'
                    : vaultModeActive
                      ? 'Rotate Passphrase & Lock'
                      : 'Lock Vault Now'}
                </span>
              </button>
            </form>
          </section>

          {/* 5. Local Diagnostic Logging Policy */}
          <section className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-[var(--lc-surf-ink)]" />
                <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">
                  Local Redacted Diagnostic Logs
                </h2>
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="diagnostic-level-select" className="sr-only">
                  Diagnostic logging level
                </label>
                <select
                  id="diagnostic-level-select"
                  value={settings.diagnosticLevel}
                  onChange={(e) =>
                    onUpdateSettings({ diagnosticLevel: e.target.value as DiagnosticLevel })
                  }
                  className="rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1 text-[12.5px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
                >
                  <option value="disabled">Disabled</option>
                  <option value="minimal_redacted">Minimal Redacted</option>
                  <option value="debug_redacted">Debug Redacted</option>
                </select>
                <button
                  type="button"
                  onClick={onClearDiagnostics}
                  className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1 text-[12px] text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            <p className="mt-1 text-[12.5px] text-[var(--lc-surf-mute)]">
              Sensitive prompt content, passphrases, and auth tokens are automatically scrubbed
              before entries enter the in-memory ring buffer.
            </p>

            <div
              data-testid="diagnostic-log-viewer"
              className="mt-3 max-h-48 overflow-y-auto rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--lc-ink)]"
            >
              {diagnosticEntries.length === 0 ? (
                <div className="italic text-[var(--lc-mute)]">
                  {settings.diagnosticLevel === 'disabled'
                    ? 'Diagnostic logging is disabled.'
                    : 'No diagnostic events recorded yet.'}
                </div>
              ) : (
                diagnosticEntries.map((entry) => (
                  <div key={entry.id} className="border-b border-[var(--lc-line-soft)] py-1 last:border-b-0">
                    <span className="text-[var(--lc-mute)]">
                      [{new Date(entry.timestamp).toLocaleTimeString()}]
                    </span>{' '}
                    <span
                      className={`font-semibold ${
                        entry.level === 'ERROR'
                          ? 'text-[var(--lc-danger)]'
                          : entry.level === 'WARN'
                            ? 'text-[var(--lc-warn)]'
                            : 'text-[var(--lc-success)]'
                      }`}
                    >
                      {entry.level}
                    </span>{' '}
                    <span className="text-[var(--lc-accent)]">[{entry.module}]</span>{' '}
                    <span className="text-[var(--lc-ink)]">{entry.message}</span>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* 6. Privacy & Network Boundary */}
          <section className="rounded-[8px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] p-5 text-[var(--lc-panel-ink)]">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--lc-success)]" />
              <h2 className="text-[14.5px] font-bold text-[var(--lc-panel-ink)]">
                Local Privacy & Loopback Boundary
              </h2>
            </div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--lc-panel-ink2)]">
              LowCon makes zero remote cloud LLM calls, embeds zero analytics or telemetry SDKs, and
              enforces strict loopback validation (<code>127.0.0.1</code>, <code>localhost</code>,{' '}
              <code>::1</code>) on both client and local server proxy layers before forwarding any
              optional LM Studio HTTP request.
            </p>
          </section>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
