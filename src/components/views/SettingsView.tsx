import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Clock,
  Cpu,
  Download,
  FolderLock,
  FolderOpen,
  Gauge,
  Globe,
  Lock,
  Palette,
  Plug,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Type,
  Unlock,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { calculateBudgetPartition } from '../../core/context';
import type { LocalGgufRuntimeStatus } from '../../core/inference';
import { getLocalProviderMeta, LOCAL_PROVIDER_PRESETS } from '../../core/localProviders';
import { discoverMcpToolsApi, validateProjectDirectory } from '../../core/localTools';
import { isSwappableBackend, listAvailableSwarmWorkers } from '../../core/swarm';
import {
  getCanonicalModelKey,
  getDefaultModelDisplayName,
  LOWCON_GGUF_PROFILE_PREFIX,
} from '../../core/ggufModelSync';
import {
  detectModelOrigin,
  filterVisibleLmModels,
  MODEL_SORT_OPTIONS,
  resolveModelDisplayName,
  resolveModelOrigin,
  resolveModelSortOrder,
  sortAndPinLmModels,
  type ModelOrigin,
} from '../../core/modelNames';
import { formatNumber, isLocalEndpoint } from '../../core/privacy';
import {
  clearWebSearchCacheApi,
  resolveWebSearchSettings,
  runWebSearchApi,
} from '../../core/webSearch';
import { loadFontFamilyStylesheets, preloadAllFontFamilyStylesheets } from '../../core/fontLoader';
import { getActiveContextLimitOverride, resolveAutoContextLimit } from '../../core/localGgufConfig';
import { ModelIconPicker } from '../chat/ModelIconPicker';
import { ModelOriginIcon } from '../chat/ModelOriginIcon';
import { SelectField } from '../ui/SelectField';
import { PinnedModelsSetting } from './PinnedModelsSetting';
import { VoiceDictationSettingsSection } from './VoiceDictationSettingsSection';
import {
  CHAT_RETENTION_OPTIONS,
  countExpiredSessions,
  createUuid,
  DEFAULT_PROMPT_EFFORT_PROMPTS,
  resolveChatMessageAlignment,
  resolveChatRetentionPeriod,
  resolveCompactSidebarPosition,
} from '../../core/storage';
import {
  getAdjacentSettingsCategory,
  getSettingsCategoryMeta,
  resolveSettingsCategory,
  SETTINGS_CATEGORIES,
  type SettingsCategoryId,
} from '../../core/settingsCategories';
import {
  applyThemeToDocument,
  clampFontSizePx,
  createDefaultTheme,
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZE_PX,
  FONT_FAMILY_OPTIONS,
  FONT_SIZE_PRESETS,
  getFontFamilyOption,
  MAX_FONT_SIZE_PX,
  MIN_FONT_SIZE_PX,
  normalizeHexColor,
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
  type CompactSidebarPosition,
  type DiagnosticEntry,
  type DiagnosticLevel,
  type EffortLevel,
  type McpServerConfig,
  type ModelProfile,
  type Session,
  type ThemePresetId,
  type ThemeSettings,
} from '../../core/types';

type ThemeColorChannelKey = keyof Omit<ThemeSettings, 'preset'>;

const THEME_COLOR_CHANNELS: Array<{
  key: ThemeColorChannelKey;
  label: string;
  id: string;
}> = [
  { key: 'bg', label: 'Background', id: 'theme-color-bg' },
  { key: 'surface', label: 'Surfaces', id: 'theme-color-surface' },
  { key: 'sidebar', label: 'Sidebars', id: 'theme-color-sidebar' },
  { key: 'accent', label: 'Accent', id: 'theme-color-accent' },
];

const THEME_COMMIT_DEBOUNCE_MS = 220;

function areThemesEqual(a: ThemeSettings, b: ThemeSettings): boolean {
  return (
    a.preset === b.preset &&
    a.bg === b.bg &&
    a.surface === b.surface &&
    a.sidebar === b.sidebar &&
    a.accent === b.accent
  );
}

/** Compact 4-color swatch bar used inside the theme selector button and menu rows. */
const ThemePaletteDots: React.FC<{ colors: Omit<ThemeSettings, 'preset'> }> = ({ colors }) => (
  <span
    aria-hidden="true"
    className="inline-flex shrink-0 items-center -space-x-1 rounded-full border border-[var(--lc-line)] bg-[var(--lc-bg)]/40 p-0.5"
  >
    {[colors.bg, colors.sidebar, colors.surface, colors.accent].map((hex, idx) => (
      <span
        key={idx}
        style={{ backgroundColor: hex }}
        className="h-3 w-3 rounded-full border border-black/15"
      />
    ))}
  </span>
);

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
  onExportWorkspaceBackup?: () => void;
  onParseWorkspaceBackup?: (rawJson: string) =>
    | { ok: true; stats: { sessions: number; messages: number; memoryNotes: number; workspaceFiles: number; models: number }; exportedAt: number; payload: string }
    | { ok: false; error: string };
  onImportWorkspaceBackup?: (rawJson: string, mode: 'merge' | 'replace') => { ok: true } | { ok: false; error: string };
  onClearDiagnostics: () => void;
  leftSidebarOpen?: boolean;
  onToggleLeftSidebar?: () => void;
  onClose?: () => void;
  initialCategory?: SettingsCategoryId;
  requestedCategory?: { category: SettingsCategoryId; seq: number } | null;
  ggufRuntimeStatus?: LocalGgufRuntimeStatus | null;
  detectedVramTotalBytes?: number | null;
  isScanningGguf?: boolean;
  ggufScanNotice?: { kind: 'ok' | 'err'; text: string } | null;
  onScanLocalGgufFolder?: (folderPath?: string) => Promise<void>;
  onRefreshGgufRuntime?: (customPath?: string) => Promise<void>;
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
  { id: 'fill', label: 'Fill', hint: 'Full' },
];

const CHAT_ALIGNMENT_OPTIONS: Array<{
  id: ChatMessageAlignment;
  label: string;
  hint: string;
}> = [
  { id: 'left', label: 'Classic (Left)', hint: 'Document flow' },
  { id: 'right', label: 'Texting (Right)', hint: 'Right bubbles' },
];

const COMPACT_SIDEBAR_POSITION_OPTIONS: Array<{
  id: CompactSidebarPosition;
  label: string;
}> = [
  { id: 'top-right', label: 'Top Right' },
  { id: 'middle-right', label: 'Middle Right' },
  { id: 'bottom-right', label: 'Bottom Right' },
];

/** Unified pill switch used across every boolean setting in SettingsView. */
const SettingSwitch: React.FC<{
  checked: boolean;
  onToggle: () => void;
  testId?: string;
  ariaLabel?: string;
}> = ({ checked, onToggle, testId, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    data-testid={testId}
    onClick={onToggle}
    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)] ${
      checked ? 'bg-[var(--lc-accent)]' : 'bg-[var(--lc-hold)]'
    }`}
  >
    <span
      className={`pointer-events-none absolute left-[0.1875rem] inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
        checked ? 'translate-x-4' : 'translate-x-0'
      }`}
    />
  </button>
);

/** Consistent horizontal setting row with label/description on the left and control on the right. */
const SettingRow: React.FC<{
  title: React.ReactNode;
  description?: React.ReactNode;
  htmlFor?: string;
  control?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ title, description, htmlFor, control, children }) => (
  <div className="py-3.5 first:pt-1 last:pb-0">
    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 flex-1">
        {htmlFor ? (
          <label
            htmlFor={htmlFor}
            className="block text-[13.5px] font-medium text-[var(--lc-ink)]"
          >
            {title}
          </label>
        ) : (
          <div className="text-[13.5px] font-medium text-[var(--lc-ink)]">{title}</div>
        )}
        {description && (
          <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--lc-mute)]">{description}</p>
        )}
      </div>
      {control && <div className="flex shrink-0 flex-wrap items-center gap-2">{control}</div>}
    </div>
    {children && <div className="mt-3">{children}</div>}
  </div>
);

/** Clean flat section heading without card borders. */
const SectionHeading: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
}> = ({ icon: Icon, title, description, action }) => (
  <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 text-[var(--lc-mute)]" aria-hidden="true" />
        <h2 className="text-[14.5px] font-semibold tracking-tight text-[var(--lc-ink)]">
          {title}
        </h2>
      </div>
      {description && (
        <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--lc-mute)]">{description}</p>
      )}
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </div>
);

const INPUT_CLASS =
  'h-[34px] rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 text-[12.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none';

const SECONDARY_BTN_CLASS =
  'inline-flex h-[34px] items-center gap-1.5 rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 text-[12.5px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:opacity-50';

const PRIMARY_BTN_CLASS =
  'inline-flex h-[34px] items-center gap-1.5 rounded-[8px] bg-[var(--lc-accent)] px-3.5 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] transition-colors hover:bg-[var(--lc-accent-hover)] disabled:opacity-50';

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
  onExportWorkspaceBackup,
  onParseWorkspaceBackup,
  onImportWorkspaceBackup,
  onClearDiagnostics,
  leftSidebarOpen = true,
  onToggleLeftSidebar,
  onClose,
  initialCategory,
  requestedCategory = null,
  ggufRuntimeStatus = null,
  detectedVramTotalBytes = null,
  isScanningGguf = false,
  ggufScanNotice = null,
  onScanLocalGgufFolder,
  onRefreshGgufRuntime,
}) => {
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(() =>
    resolveSettingsCategory(requestedCategory?.category ?? initialCategory),
  );
  const contentScrollRef = useRef<HTMLDivElement | null>(null);
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultConfirm, setVaultConfirm] = useState('');
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [backupNotice, setBackupNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [pendingBackup, setPendingBackup] = useState<{
    filename: string;
    rawJson: string;
    exportedAt: number;
    stats: { sessions: number; messages: number; memoryNotes: number; workspaceFiles: number; models: number };
  } | null>(null);
  const [confirmReplaceBackup, setConfirmReplaceBackup] = useState(false);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const [isSealing, setIsSealing] = useState(false);
  const [showThemeMenu, setShowThemeMenu] = useState(false);
  const themeMenuRef = useRef<HTMLDivElement | null>(null);
  const selectedLmId = settings.selectedLmModel;
  const matchingSelectedProfile = selectedLmId
    ? models.find(
        (m) =>
          m.id === selectedLmId ||
          m.id === `${LOWCON_GGUF_PROFILE_PREFIX}${selectedLmId}` ||
          getCanonicalModelKey(m) === selectedLmId,
      )
    : undefined;
  const defaultSelectedDisplayName = selectedLmId
    ? getDefaultModelDisplayName(selectedLmId, matchingSelectedProfile)
    : '';
  const savedSelectedAlias = selectedLmId
    ? settings.modelDisplayAliases?.[selectedLmId] ??
      settings.modelDisplayAliases?.[`${LOWCON_GGUF_PROFILE_PREFIX}${selectedLmId}`] ??
      ''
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
  const [webTestNotice, setWebTestNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [isTestingWebSearch, setIsTestingWebSearch] = useState(false);
  const [pruneNotice, setPruneNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!requestedCategory) return;
    setActiveCategory(resolveSettingsCategory(requestedCategory.category));
    contentScrollRef.current?.scrollTo({ top: 0 });
  }, [requestedCategory]);

  useEffect(() => {
    if (activeCategory === 'appearance') {
      void preloadAllFontFamilyStylesheets();
    }
  }, [activeCategory]);

  useEffect(() => {
    void loadFontFamilyStylesheets(settings.fontFamily);
  }, [settings.fontFamily]);

  const handleSelectCategory = (categoryId: SettingsCategoryId) => {
    setActiveCategory(categoryId);
    contentScrollRef.current?.scrollTo({ top: 0 });
  };

  const activeCategoryMeta = getSettingsCategoryMeta(activeCategory);

  const projectCfg = settings.projectTools ?? {
    enabled: false,
    rootDir: '',
    runCheckEnabled: false,
  };
  const swarmCfg = settings.swarm ?? {
    enabled: false,
    workerModelId: '',
    maxWorkersPerBatch: 4,
    maxWorkerToolRounds: 6,
  };
  const swarmWorkerOptions = listAvailableSwarmWorkers(settings, models);
  const swarmBackendSwappable = isSwappableBackend(activeModel?.backendType ?? settings.activeBackendType);
  const mcpServers = settings.mcpServers ?? [];
  const webSearchCfg = resolveWebSearchSettings(settings.webSearch);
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
    const picked = await window.lowconDesktop.pickDirectory({
      title: 'Choose Local Project Folder for LowCon',
    });
    if (picked) {
      onUpdateSettings({
        projectTools: { ...projectCfg, rootDir: picked, enabled: true },
      });
      await handleValidateProjectFolder(picked);
    }
  };

  const localGgufCfg = settings.localGguf ?? {
    modelsDir: '',
    llamaServerPath: '',
  };

  const handleBrowseGgufFolder = async () => {
    if (!window.lowconDesktop?.pickDirectory) return;
    const picked = await window.lowconDesktop.pickDirectory({
      title: 'Choose GGUF Models Folder for LowCon',
    });
    if (picked) {
      onUpdateSettings({
        localGguf: { ...localGgufCfg, modelsDir: picked },
      });
      if (onScanLocalGgufFolder) {
        await onScanLocalGgufFolder(picked);
      }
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
    if (!showThemeMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setShowThemeMenu(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowThemeMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [showThemeMenu]);

  const committedTheme: ThemeSettings = settings.theme ?? createDefaultTheme();
  const [themeDraft, setThemeDraft] = useState<ThemeSettings>(() => committedTheme);
  const themeDraftRef = useRef<ThemeSettings>(committedTheme);
  const pendingThemeCommitRef = useRef<ThemeSettings | null>(null);
  const commitThemeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewThemeRafRef = useRef<number | null>(null);
  const onUpdateSettingsRef = useRef(onUpdateSettings);
  onUpdateSettingsRef.current = onUpdateSettings;
  const lastBuiltInPresetRef = useRef<Exclude<ThemePresetId, 'custom'>>(
    committedTheme.preset === 'custom' ? 'white' : committedTheme.preset,
  );
  const [hexInputDrafts, setHexInputDrafts] = useState<Partial<Record<ThemeColorChannelKey, string>>>(
    {},
  );

  // Sync draft only when external theme props change (e.g. account switch or committed update)
  useEffect(() => {
    if (committedTheme.preset !== 'custom') {
      lastBuiltInPresetRef.current = committedTheme.preset;
    }
    if (!pendingThemeCommitRef.current && !areThemesEqual(committedTheme, themeDraftRef.current)) {
      themeDraftRef.current = committedTheme;
      setThemeDraft(committedTheme);
      setHexInputDrafts({});
    }
  }, [committedTheme]);

  const cancelPendingThemePreview = () => {
    if (previewThemeRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(previewThemeRafRef.current);
      previewThemeRafRef.current = null;
    }
    if (commitThemeTimerRef.current !== null) {
      clearTimeout(commitThemeTimerRef.current);
      commitThemeTimerRef.current = null;
    }
  };

  const flushThemeCommit = (explicitTheme?: ThemeSettings) => {
    cancelPendingThemePreview();
    const target = explicitTheme ?? pendingThemeCommitRef.current;
    pendingThemeCommitRef.current = null;
    if (!target) return;
    themeDraftRef.current = target;
    applyThemeToDocument(target, undefined, { skipTitleBar: false });
    onUpdateSettingsRef.current({ theme: target });
  };

  useEffect(() => {
    return () => {
      if (pendingThemeCommitRef.current) {
        flushThemeCommit(pendingThemeCommitRef.current);
      } else {
        cancelPendingThemePreview();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentTheme: ThemeSettings = themeDraft;
  const isAutoContext = settings.contextLimitMode === 'auto';
  const autoContextInfo = useMemo(
    () =>
      resolveAutoContextLimit({
        model: activeModel,
        localGguf: settings.localGguf,
        vramTotalBytes: detectedVramTotalBytes,
      }),
    [activeModel, settings.localGguf, detectedVramTotalBytes],
  );
  const activeContextSetting = getActiveContextLimitOverride(
    activeModel,
    settings,
    detectedVramTotalBytes,
  );
  const effectivePreviewLimit = getEffectiveContextLimit(
    activeModel,
    activeContextSetting,
  );
  const modelCap = activeModel ? (activeModel.contextOverride ?? activeModel.contextLimit) : null;

  const [contextLimitDraft, setContextLimitDraft] = useState<string>(() =>
    String(activeContextSetting),
  );
  useEffect(() => {
    setContextLimitDraft(String(activeContextSetting));
  }, [activeContextSetting]);

  const commitContextLimitDraft = () => {
    const parsed = Number(contextLimitDraft.trim());
    if (!Number.isFinite(parsed) || contextLimitDraft.trim() === '') {
      setContextLimitDraft(String(activeContextSetting));
      return;
    }
    const clamped = Math.max(256, Math.min(131072, Math.round(parsed)));
    setContextLimitDraft(String(clamped));
    if (clamped !== settings.contextLimitOverride || isAutoContext) {
      onUpdateSettings({ contextLimitOverride: clamped, contextLimitMode: 'manual' });
    }
  };

  const previewPartition = calculateBudgetPartition(
    effectivePreviewLimit,
    settings.outputReservePct,
    settings.safetyMarginPct,
  );

  const handleApplyPreset = (presetId: Exclude<ThemePresetId, 'custom'>) => {
    const found = THEME_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    lastBuiltInPresetRef.current = found.id;
    const nextTheme: ThemeSettings = {
      preset: found.id,
      ...found.colors,
    };
    themeDraftRef.current = nextTheme;
    setThemeDraft(nextTheme);
    setHexInputDrafts({});
    setShowThemeMenu(false);
    flushThemeCommit(nextTheme);
  };

  const scheduleThemeColorPreview = (key: ThemeColorChannelKey, value: string) => {
    const normalized = normalizeHexColor(value, themeDraftRef.current[key]);
    if (normalized === themeDraftRef.current[key] && themeDraftRef.current.preset === 'custom') {
      return;
    }
    const nextTheme: ThemeSettings = {
      ...themeDraftRef.current,
      preset: 'custom',
      [key]: normalized,
    };
    themeDraftRef.current = nextTheme;
    pendingThemeCommitRef.current = nextTheme;
    setThemeDraft(nextTheme);

    if (previewThemeRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(previewThemeRafRef.current);
      previewThemeRafRef.current = null;
    }
    if (typeof requestAnimationFrame === 'function') {
      previewThemeRafRef.current = requestAnimationFrame(() => {
        previewThemeRafRef.current = null;
        // Skip Electron DWM titleBar IPC during rapid dragging; restored on commit.
        applyThemeToDocument(themeDraftRef.current, undefined, { skipTitleBar: true });
      });
    } else {
      applyThemeToDocument(nextTheme, undefined, { skipTitleBar: true });
    }

    if (commitThemeTimerRef.current !== null) {
      clearTimeout(commitThemeTimerRef.current);
    }
    commitThemeTimerRef.current = setTimeout(() => {
      commitThemeTimerRef.current = null;
      flushThemeCommit();
    }, THEME_COMMIT_DEBOUNCE_MS);
  };

  const handleHexInputChange = (key: ThemeColorChannelKey, rawValue: string) => {
    const formatted = rawValue.startsWith('#') ? rawValue : `#${rawValue}`;
    const trimmed = formatted.slice(0, 7).toUpperCase();
    setHexInputDrafts((prev) => ({ ...prev, [key]: trimmed }));
    if (/^#[0-9A-F]{6}$/.test(trimmed)) {
      scheduleThemeColorPreview(key, trimmed);
    }
  };

  const commitHexInputDraft = (key: ThemeColorChannelKey) => {
    const rawDraft = hexInputDrafts[key];
    setHexInputDrafts((prev) => {
      if (!(key in prev)) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
    if (rawDraft && (/^#[0-9a-fA-F]{6}$/.test(rawDraft) || /^#[0-9a-fA-F]{3}$/.test(rawDraft))) {
      const normalized = normalizeHexColor(rawDraft, themeDraftRef.current[key]);
      const nextTheme: ThemeSettings = {
        ...themeDraftRef.current,
        preset: normalized === themeDraftRef.current[key] ? themeDraftRef.current.preset : 'custom',
        [key]: normalized,
      };
      themeDraftRef.current = nextTheme;
      setThemeDraft(nextTheme);
      flushThemeCommit(nextTheme);
    } else if (pendingThemeCommitRef.current) {
      flushThemeCommit();
    }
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
    return {
      label: 'Weak passphrase — consider adding length or symbols',
      colorClass: 'text-[var(--lc-warn)]',
    };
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
      {/* Top Bar */}
      <header className="flex shrink-0 items-center justify-between border-b border-[var(--lc-line-soft)] px-6 py-3">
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
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          onToggleLeftSidebar && (
            <LeftSidebarToggleButton open={leftSidebarOpen} onToggle={onToggleLeftSidebar} />
          )
        )}
      </header>

      {/* Split Category Nav + Flat Content Pane */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        {/* Category Sidebar */}
        <aside
          aria-label="Settings categories"
          data-testid="settings-category-sidebar"
          className="shrink-0 border-b border-[var(--lc-panel-line)]/75 bg-[var(--lc-panel)] px-3 py-2.5 text-[var(--lc-panel-ink)] md:w-[228px] md:overflow-y-auto md:border-r md:border-b-0 md:px-3 md:py-5"
        >
          <div className="mb-2 hidden px-2.5 text-[11px] font-semibold tracking-wider text-[var(--lc-panel-mute)] uppercase md:block">
            Settings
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
                  className={`flex h-9 shrink-0 items-center gap-2.5 rounded-[8px] px-2.5 text-left text-[13px] whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)] md:w-full ${
                    isSelected
                      ? 'bg-[var(--lc-active-pill-bg)] font-semibold text-[var(--lc-active-pill-fg)] shadow-xs'
                      : 'text-[var(--lc-panel-ink2)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isSelected ? 'text-[var(--lc-active-pill-fg)]' : 'text-[var(--lc-panel-mute)]'
                    }`}
                  />
                  <span>{category.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Active Category Content Pane — clean flat layout with divider-separated sections */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={contentScrollRef}
            data-testid={`settings-panel-${activeCategory}`}
            className="min-h-0 flex-1 overflow-y-auto px-6 py-6 md:px-10"
          >
          <div className="mx-auto max-w-[760px] pb-12">
            <div className="border-b border-[var(--lc-line-soft)] pb-5">
              <h1 className="text-[20px] font-semibold tracking-tight text-[var(--lc-ink)]">
                {activeCategoryMeta.title}
              </h1>
              <p className="mt-1 text-[13px] text-[var(--lc-mute)]">
                {activeCategoryMeta.description}
              </p>
            </div>

            <div className="divide-y divide-[var(--lc-line-soft)]">
              {/* APPEARANCE */}
              {activeCategory === 'appearance' && (
                <>
                  <section className="py-6">
                    <SectionHeading
                      icon={Palette}
                      title="Theme & Colors"
                      description="Switch presets or fine-tune workspace surfaces with automatic contrast adjustment."
                    />

                    <div className="divide-y divide-[var(--lc-line-soft)]/60">
                      <SettingRow
                        title="Theme"
                        description="Switch between base workspaces or curated developer & AI tool color palettes."
                        control={
                          <div className="flex items-center gap-2">
                            {currentTheme.preset === 'custom' && (
                              <button
                                type="button"
                                data-testid="theme-reset-button"
                                onClick={() => handleApplyPreset(lastBuiltInPresetRef.current)}
                                title="Restore last preset palette"
                                className={SECONDARY_BTN_CLASS}
                              >
                                <RotateCcw className="h-3.5 w-3.5 text-[var(--lc-surf-mute)]" />
                                <span>Reset</span>
                              </button>
                            )}
                            <div ref={themeMenuRef} className="relative">
                              {(() => {
                                const activePreset = THEME_PRESETS.find(
                                  (preset) => preset.id === currentTheme.preset,
                                );
                                return (
                                  <>
                                    <button
                                      type="button"
                                      data-testid="theme-preset-dropdown"
                                      aria-haspopup="listbox"
                                      aria-expanded={showThemeMenu}
                                      onClick={() => setShowThemeMenu((prev) => !prev)}
                                      className="inline-flex h-[34px] min-w-[200px] items-center justify-between gap-2.5 rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2.5 text-[12.5px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)]"
                                    >
                                      <span className="flex min-w-0 items-center gap-2">
                                        <ThemePaletteDots colors={currentTheme} />
                                        <span className="truncate">
                                          {activePreset ? activePreset.label : 'Custom'}
                                        </span>
                                      </span>
                                      <ChevronDown
                                        className={`h-3.5 w-3.5 shrink-0 text-[var(--lc-surf-mute)] transition-transform ${
                                          showThemeMenu ? 'rotate-180' : ''
                                        }`}
                                      />
                                    </button>
                                    {showThemeMenu && (
                                      <div
                                        role="listbox"
                                        aria-label="Theme presets"
                                        data-testid="theme-preset-menu"
                                        className="absolute right-0 top-full z-40 mt-1.5 max-h-[360px] w-[300px] overflow-y-auto rounded-[10px] border border-[var(--lc-line)] bg-[var(--lc-surface)] p-1.5 shadow-xl"
                                      >
                                        {(
                                          [
                                            { id: 'base', title: 'Base' },
                                            { id: 'popular', title: 'Tools & Editors' },
                                          ] as const
                                        ).map((group, groupIdx) => (
                                          <div
                                            key={group.id}
                                            className={groupIdx > 0 ? 'mt-1.5 border-t border-[var(--lc-surf-line)]/70 pt-1.5' : ''}
                                          >
                                            <div className="px-2 pb-1 pt-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--lc-surf-mute)]">
                                              {group.title}
                                            </div>
                                            <div className="space-y-0.5">
                                              {THEME_PRESETS.filter(
                                                (preset) => preset.category === group.id,
                                              ).map((preset) => {
                                                const isActive = currentTheme.preset === preset.id;
                                                return (
                                                  <button
                                                    key={preset.id}
                                                    type="button"
                                                    role="option"
                                                    aria-selected={isActive}
                                                    data-testid={`theme-preset-${preset.id}`}
                                                    onClick={() => handleApplyPreset(preset.id)}
                                                    className={`flex w-full items-center gap-2.5 rounded-[7px] px-2 py-1.5 text-left transition-colors ${
                                                      isActive
                                                        ? 'bg-[var(--lc-surf-hover)] text-[var(--lc-surf-ink)]'
                                                        : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]/70 hover:text-[var(--lc-surf-ink)]'
                                                    }`}
                                                  >
                                                    <ThemePaletteDots colors={preset.colors} />
                                                    <div className="min-w-0 flex-1">
                                                      <div className="truncate text-[12.5px] font-medium text-[var(--lc-surf-ink)]">
                                                        {preset.label}
                                                      </div>
                                                      <div className="truncate text-[11px] text-[var(--lc-surf-mute)]">
                                                        {preset.description}
                                                      </div>
                                                    </div>
                                                    {isActive && (
                                                      <Check className="h-3.5 w-3.5 shrink-0 text-[var(--lc-accent)]" />
                                                    )}
                                                  </button>
                                                );
                                              })}
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                          </div>
                        }
                      />

                      <SettingRow
                        title="Custom Colors"
                        description="Click any swatch to adjust smoothly, or enter a hex value directly."
                      >
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {THEME_COLOR_CHANNELS.map((item) => {
                            const hexDisplay = hexInputDrafts[item.key] ?? currentTheme[item.key];
                            return (
                              <div
                                key={item.key}
                                className="flex h-10 items-center gap-2.5 rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2.5 transition-colors hover:border-[var(--lc-surf-mute)]/60"
                              >
                                <span
                                  style={{ backgroundColor: currentTheme[item.key] }}
                                  className="relative h-6 w-6 shrink-0 overflow-hidden rounded-[6px] border border-black/15 shadow-xs"
                                >
                                  <input
                                    id={item.id}
                                    data-testid={item.id}
                                    type="color"
                                    value={currentTheme[item.key]}
                                    onChange={(e) =>
                                      scheduleThemeColorPreview(item.key, e.target.value)
                                    }
                                    onBlur={() => flushThemeCommit()}
                                    aria-label={`Pick ${item.label.toLowerCase()} color`}
                                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                                  />
                                </span>
                                <label
                                  htmlFor={item.id}
                                  className="min-w-0 flex-1 cursor-pointer truncate text-[12.5px] font-medium text-[var(--lc-surf-ink)]"
                                >
                                  {item.label}
                                </label>
                                <input
                                  type="text"
                                  value={hexDisplay}
                                  maxLength={7}
                                  spellCheck={false}
                                  aria-label={`${item.label} hex color`}
                                  onChange={(e) => handleHexInputChange(item.key, e.target.value)}
                                  onBlur={() => commitHexInputDraft(item.key)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  className="w-[74px] rounded-[5px] border border-transparent bg-[var(--lc-bg)]/70 px-1.5 py-0.5 text-right font-mono text-[11.5px] uppercase text-[var(--lc-surf-ink2)] focus:border-[var(--lc-accent)] focus:text-[var(--lc-surf-ink)] focus:outline-none"
                                />
                              </div>
                            );
                          })}
                        </div>
                      </SettingRow>

                      <SettingRow
                        title="Chat & Composer Width"
                        description="Maximum reading column width between sidebars."
                        control={
                          <div
                            className="inline-flex flex-wrap items-center gap-1 rounded-[9px] bg-[var(--lc-surface)] p-1"
                            role="group"
                            aria-label="Chat width presets"
                          >
                            {CHAT_WIDTH_OPTIONS.map((opt) => {
                              const isActive = (settings.chatWidth ?? 'default') === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  data-testid={`chat-width-${opt.id}`}
                                  onClick={() => onUpdateSettings({ chatWidth: opt.id })}
                                  title={`${opt.label} (${opt.hint})`}
                                  className={`rounded-[7px] px-2.5 py-1 text-[12px] font-medium transition-colors ${
                                    isActive
                                      ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)] shadow-xs'
                                      : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        }
                      />

                      <SettingRow
                        title="Message Alignment"
                        description="Document-style left flow or right-aligned user bubbles."
                        control={
                          <div
                            className="inline-flex items-center gap-1 rounded-[9px] bg-[var(--lc-surface)] p-1"
                            role="group"
                            aria-label="User message alignment"
                          >
                            {CHAT_ALIGNMENT_OPTIONS.map((opt) => {
                              const activeAlignment = resolveChatMessageAlignment(
                                settings.chatMessageAlignment,
                              );
                              const isActive = activeAlignment === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  data-testid={`chat-alignment-${opt.id}`}
                                  aria-pressed={isActive}
                                  onClick={() => onUpdateSettings({ chatMessageAlignment: opt.id })}
                                  className={`rounded-[7px] px-2.5 py-1 text-[12px] font-medium transition-colors ${
                                    isActive
                                      ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)] shadow-xs'
                                      : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        }
                      />

                      <SettingRow
                        title="LaTeX Math Rendering"
                        description="Render inline and display math formulas ($...$, $$...$$, \\(...\\)) with KaTeX."
                        control={
                          <SettingSwitch
                            checked={settings.latexRenderingEnabled ?? true}
                            testId="toggle-latex-rendering"
                            ariaLabel="Toggle LaTeX math rendering"
                            onToggle={() =>
                              onUpdateSettings({
                                latexRenderingEnabled: !(settings.latexRenderingEnabled ?? true),
                              })
                            }
                          />
                        }
                      />

                      <SettingRow
                        title="Inline Chat Token Bar"
                        description="Show the prompt context strip beneath assistant replies. Full breakdown stays in the right Context sidebar."
                        control={
                          <SettingSwitch
                            checked={settings.inlineContextBarEnabled !== false}
                            testId="toggle-inline-context-bar"
                            ariaLabel="Toggle inline chat token context bar"
                            onToggle={() =>
                              onUpdateSettings({
                                inlineContextBarEnabled: !(settings.inlineContextBarEnabled !== false),
                              })
                            }
                          />
                        }
                      />

                      <SettingRow
                        title="Merge Tool Use & Thinking"
                        description="Combine reasoning and tool actions into a single collapsible 'Worked for...' summary line."
                        control={
                          <SettingSwitch
                            checked={settings.mergeToolUseAndThinking === true}
                            testId="toggle-merge-tool-thinking"
                            ariaLabel="Toggle merging tool use and thinking"
                            onToggle={() =>
                              onUpdateSettings({
                                mergeToolUseAndThinking: !(settings.mergeToolUseAndThinking === true),
                              })
                            }
                          />
                        }
                      />

                      <SettingRow
                        title="Compact Sidebar"
                        description="Display the right sidebar as a compact floating card on the right instead of a full-height docked column."
                        control={
                          <SettingSwitch
                            checked={settings.floatingRightSidebar === true}
                            testId="toggle-floating-right-sidebar"
                            ariaLabel="Toggle compact sidebar"
                            onToggle={() =>
                              onUpdateSettings({
                                floatingRightSidebar: !(settings.floatingRightSidebar === true),
                              })
                            }
                          />
                        }
                      />

                      {settings.floatingRightSidebar === true && (
                        <SettingRow
                          title="Compact Sidebar Position"
                          description="Anchor the compact sidebar card to the top, middle, or bottom right."
                          control={
                            <div
                              className="inline-flex flex-wrap items-center gap-1 rounded-[9px] bg-[var(--lc-surface)] p-1"
                              role="group"
                              aria-label="Compact sidebar position"
                              data-testid="compact-sidebar-position-group"
                            >
                              {COMPACT_SIDEBAR_POSITION_OPTIONS.map((opt) => {
                                const activePosition = resolveCompactSidebarPosition(
                                  settings.compactSidebarPosition,
                                );
                                const isActive = activePosition === opt.id;
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    data-testid={`compact-sidebar-pos-${opt.id}`}
                                    aria-pressed={isActive}
                                    onClick={() =>
                                      onUpdateSettings({ compactSidebarPosition: opt.id })
                                    }
                                    className={`rounded-[7px] px-2.5 py-1 text-[12px] font-medium transition-colors ${
                                      isActive
                                        ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)] shadow-xs'
                                        : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                          }
                        />
                      )}

                      <SettingRow
                        title="Compressed Chat Bar"
                        description="Use a compact single-row chat bar that expands as you type. Hides Memory and Local Permissions from the bar and moves them here."
                        control={
                          <SettingSwitch
                            checked={settings.compressedChatBar === true}
                            testId="toggle-compressed-chat-bar"
                            ariaLabel="Toggle compressed chat bar"
                            onToggle={() =>
                              onUpdateSettings({
                                compressedChatBar: !(settings.compressedChatBar === true),
                              })
                            }
                          />
                        }
                      />

                      {settings.compressedChatBar === true && (
                        <>
                          <SettingRow
                            title="Memory"
                            description="Retrieve relevant saved Vault notes and summaries in prompts."
                            control={
                              <SettingSwitch
                                checked={settings.memoryRetrievalEnabled !== false}
                                testId="settings-memory-toggle"
                                ariaLabel="Toggle memory retrieval"
                                onToggle={() =>
                                  onUpdateSettings({
                                    memoryRetrievalEnabled: !(settings.memoryRetrievalEnabled !== false),
                                  })
                                }
                              />
                            }
                          />

                          <SettingRow
                            title="Local Permissions"
                            description="Control approval behavior for shell commands, edits, and tool actions."
                            control={
                              <SelectField
                                data-testid="settings-local-permissions-select"
                                aria-label="Local permissions mode"
                                value={settings.localPermissionMode ?? 'default'}
                                onChange={(e) =>
                                  onUpdateSettings({
                                    localPermissionMode: e.target
                                      .value as AppSettings['localPermissionMode'],
                                  })
                                }
                                containerClassName="min-w-[168px]"
                                className={`${INPUT_CLASS} h-8 w-full pl-2.5 leading-[30px]`}
                              >
                                <option value="request_review">Request Review</option>
                                <option value="default">Default</option>
                                <option value="auto">Auto</option>
                                <option value="turbo">Turbo</option>
                              </SelectField>
                            }
                          />
                        </>
                      )}
                    </div>
                  </section>

                  {/* Typography */}
                  {(() => {
                    const activeFontId = resolveFontFamilyPreset(settings.fontFamily);
                    const activeFontOpt = getFontFamilyOption(activeFontId);
                    const activeFontSize = clampFontSizePx(settings.fontSize);
                    const hasCustomTypography =
                      activeFontId !== DEFAULT_FONT_FAMILY ||
                      activeFontSize !== DEFAULT_FONT_SIZE_PX;

                    return (
                      <section data-testid="settings-typography-section" className="py-6">
                        <SectionHeading
                          icon={Type}
                          title="Typography"
                          description="Adjust base reading size and typeface across chat transcripts and UI chrome."
                          action={
                            hasCustomTypography && (
                              <button
                                type="button"
                                data-testid="reset-typography-button"
                                onClick={() =>
                                  onUpdateSettings({
                                    fontFamily: DEFAULT_FONT_FAMILY,
                                    fontSize: DEFAULT_FONT_SIZE_PX,
                                  })
                                }
                                className={SECONDARY_BTN_CLASS}
                              >
                                Reset to Default
                              </button>
                            )
                          }
                        />

                        <div className="divide-y divide-[var(--lc-line-soft)]/60">
                          <SettingRow
                            htmlFor="font-size-slider"
                            title="Font Size"
                            description="Applies dynamically to chat prose and labels."
                            control={
                              <div className="flex items-center gap-2">
                                <div
                                  className="inline-flex items-center gap-1 rounded-[9px] bg-[var(--lc-surface)] p-1"
                                  role="group"
                                  aria-label="Font size presets"
                                >
                                  {FONT_SIZE_PRESETS.map((preset) => {
                                    const isActive = activeFontSize === preset.sizePx;
                                    return (
                                      <button
                                        key={preset.sizePx}
                                        type="button"
                                        data-testid={`font-size-preset-${preset.sizePx}`}
                                        aria-pressed={isActive}
                                        onClick={() => onUpdateSettings({ fontSize: preset.sizePx })}
                                        className={`rounded-[7px] px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                                          isActive
                                            ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)] shadow-xs'
                                            : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                                        }`}
                                      >
                                        {preset.label}
                                      </button>
                                    );
                                  })}
                                </div>
                                <span
                                  data-testid="font-size-value"
                                  className="min-w-[40px] text-right font-mono text-[12px] font-semibold text-[var(--lc-accent)] tabular-nums"
                                >
                                  {activeFontSize}px
                                </span>
                              </div>
                            }
                          >
                            <div className="flex items-center gap-3">
                              <span className="text-[11px] text-[var(--lc-mute)]">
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
                                  onUpdateSettings({
                                    fontSize: clampFontSizePx(Number(e.target.value)),
                                  })
                                }
                                className="flex-1 accent-[var(--lc-accent)]"
                              />
                              <span className="text-[11px] text-[var(--lc-mute)]">
                                {MAX_FONT_SIZE_PX}px
                              </span>
                            </div>
                          </SettingRow>

                          <SettingRow
                            title="Font Family"
                            description="Bundled offline-first UI and reading fonts."
                          >
                            <div
                              className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3"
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
                                    className={`rounded-[8px] px-3 py-2 text-left transition-colors ${
                                      isActive
                                        ? 'bg-[var(--lc-accent)]/14 text-[var(--lc-ink)] ring-1 ring-[var(--lc-accent)]/50'
                                        : 'text-[var(--lc-ink)] hover:bg-[var(--lc-hover)]/70'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span
                                        style={{ fontFamily: opt.cssFamily }}
                                        className="truncate text-[14px] font-medium"
                                      >
                                        {opt.label}
                                      </span>
                                      <span className="shrink-0 text-[10.5px] text-[var(--lc-mute)]">
                                        {opt.category}
                                      </span>
                                    </div>
                                    <div className="mt-0.5 truncate text-[11px] text-[var(--lc-mute)]">
                                      {opt.description}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>

                            <div
                              data-testid="typography-live-preview"
                              style={{
                                fontFamily: activeFontOpt.cssFamily,
                                fontSize: `${activeFontSize}px`,
                              }}
                              className="mt-4 border-l-2 border-[var(--lc-accent)] py-1 pl-3.5 leading-relaxed text-[var(--lc-ink)]"
                            >
                              <div className="mb-0.5 font-sans text-[11px] font-semibold tracking-wide text-[var(--lc-mute)] uppercase">
                                Preview · {activeFontOpt.label} · {activeFontSize}px
                              </div>
                              The quick brown fox jumps over the lazy dog — calm local inference (0123456789).
                            </div>
                          </SettingRow>
                        </div>
                      </section>
                    );
                  })()}
                </>
              )}

              {/* INFERENCE */}
              {activeCategory === 'inference' &&
                (() => {
                  const activeProviderMeta = getLocalProviderMeta(settings.activeBackendType);
                  const visibleLmModels = filterVisibleLmModels(
                    settings.connectedLmModels,
                    settings.hiddenModels,
                  );
                  const modelSortOrder = resolveModelSortOrder(settings.modelSortOrder);
                  const effectiveCtx = activeModel
                    ? getEffectiveContextLimit(activeModel, activeContextSetting)
                    : activeContextSetting;
                  const sortedLmModels = sortAndPinLmModels(visibleLmModels, {
                    pinnedModels: settings.pinnedModels,
                    sortOrder: modelSortOrder,
                    modelDisplayAliases: settings.modelDisplayAliases,
                    modelIconOverrides: settings.modelIconOverrides,
                    contextLimit: effectiveCtx,
                  });

                  return (
                    <>
                      <section className="py-6">
                        <SectionHeading
                          icon={Cpu}
                          title="Local Runtime & Models"
                          description="Connect strictly to loopback runtimes (127.0.0.1, localhost, ::1) with zero external telemetry or cloud calls."
                        />

                        <div className="divide-y divide-[var(--lc-line-soft)]/60">
                          <SettingRow
                            title="Inference Provider"
                            description="Switch local runtime protocol and default loopback port."
                          >
                            <div
                              className="flex flex-wrap gap-1.5"
                              role="group"
                              aria-label="Local inference providers"
                            >
                              {LOCAL_PROVIDER_PRESETS.map((provider) => {
                                const isSelected = settings.activeBackendType === provider.id;
                                return (
                                  <button
                                    key={provider.id}
                                    type="button"
                                    data-testid={`provider-card-${provider.id}`}
                                    aria-pressed={isSelected}
                                    onClick={() => onSwitchBackend(provider.id)}
                                    className={`inline-flex items-center gap-2 rounded-[8px] border px-3 py-1.5 text-left transition-colors ${
                                      isSelected
                                        ? 'border-[var(--lc-active-pill-bg)] bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)] shadow-xs'
                                        : 'border-[var(--lc-line)]/80 bg-[var(--lc-surface)]/75 text-[var(--lc-ink)] hover:border-[var(--lc-line)] hover:bg-[var(--lc-hover)]'
                                    }`}
                                  >
                                    <span className="shrink-0">
                                      <ModelOriginIcon origin={provider.iconOrigin} size={15} />
                                    </span>
                                    <span className="min-w-0 truncate text-[12.5px] font-medium">
                                      {provider.name}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </SettingRow>

                          {settings.activeBackendType === 'lowcon_local' ? (
                            <>
                              <SettingRow
                                htmlFor="lowcon-gguf-dir-input"
                                title="GGUF Models Folder"
                                description={
                                  <>
                                    Recursive <code className="font-mono text-[11px]">.gguf</code>{' '}
                                    &amp; <code className="font-mono text-[11px]">mmproj</code>{' '}
                                    discovery · Status:{' '}
                                    <span className="font-medium text-[var(--lc-ink)]">
                                      {settings.connectionStatus}
                                    </span>
                                  </>
                                }
                              >
                                <div className="flex flex-wrap gap-2">
                                  <input
                                    id="lowcon-gguf-dir-input"
                                    data-testid="settings-gguf-dir-input"
                                    type="text"
                                    value={localGgufCfg.modelsDir}
                                    onChange={(e) =>
                                      onUpdateSettings({
                                        localGguf: { ...localGgufCfg, modelsDir: e.target.value },
                                      })
                                    }
                                    placeholder="C:\Models\GGUF or /path/to/models"
                                    className={`${INPUT_CLASS} min-w-[240px] flex-1 font-mono`}
                                  />
                                  {hasDesktopPicker && (
                                    <button
                                      type="button"
                                      data-testid="settings-gguf-browse-btn"
                                      onClick={() => void handleBrowseGgufFolder()}
                                      className={SECONDARY_BTN_CLASS}
                                    >
                                      <FolderOpen className="h-3.5 w-3.5" />
                                      <span>Browse...</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    data-testid="settings-gguf-scan-btn"
                                    disabled={isScanningGguf || !localGgufCfg.modelsDir.trim()}
                                    onClick={() =>
                                      void (onScanLocalGgufFolder
                                        ? onScanLocalGgufFolder(localGgufCfg.modelsDir)
                                        : onTestLmStudioConnection())
                                    }
                                    className={SECONDARY_BTN_CLASS}
                                  >
                                    <RefreshCw
                                      className={`h-3.5 w-3.5 ${isScanningGguf ? 'animate-spin' : ''}`}
                                    />
                                    <span>{isScanningGguf ? 'Scanning...' : 'Scan Folder'}</span>
                                  </button>
                                </div>
                                {ggufScanNotice && (
                                  <p
                                    role={ggufScanNotice.kind === 'err' ? 'alert' : 'status'}
                                    className={`mt-2 text-[12px] ${
                                      ggufScanNotice.kind === 'ok'
                                        ? 'text-[var(--lc-success)]'
                                        : 'text-[var(--lc-danger)]'
                                    }`}
                                  >
                                    {ggufScanNotice.text}
                                  </p>
                                )}
                              </SettingRow>

                              <SettingRow
                                htmlFor="lowcon-llama-server-path"
                                title="llama-server Runtime"
                                description={
                                  <span data-testid="settings-gguf-runtime-status">
                                    {ggufRuntimeStatus?.runtimeFound
                                      ? `Detected ${ggufRuntimeStatus.selectedRuntime?.backendVariant ?? 'Native'} (${ggufRuntimeStatus.selectedRuntime?.binaryPath ?? ''})`
                                      : 'Not found — point to llama-server.exe or install into %APPDATA%\\lowcon\\runtimes\\llama-cpp\\'}
                                  </span>
                                }
                                control={
                                  <span
                                    className={`rounded-[5px] px-2 py-0.5 text-[11px] font-semibold ${
                                      ggufRuntimeStatus?.runtimeFound
                                        ? 'bg-[var(--lc-success)]/12 text-[var(--lc-success)]'
                                        : 'bg-[var(--lc-warn)]/12 text-[var(--lc-warn)]'
                                    }`}
                                  >
                                    {ggufRuntimeStatus?.runtimeFound
                                      ? ggufRuntimeStatus.selectedRuntime?.backendVariant ?? 'Ready'
                                      : 'Not found'}
                                  </span>
                                }
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <input
                                    id="lowcon-llama-server-path"
                                    type="text"
                                    value={localGgufCfg.llamaServerPath ?? ''}
                                    onChange={(e) =>
                                      onUpdateSettings({
                                        localGguf: {
                                          ...localGgufCfg,
                                          llamaServerPath: e.target.value,
                                        },
                                      })
                                    }
                                    placeholder="Optional custom llama-server(.exe) path"
                                    className={`${INPUT_CLASS} min-w-[240px] flex-1 font-mono`}
                                  />
                                  {onRefreshGgufRuntime && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void onRefreshGgufRuntime(localGgufCfg.llamaServerPath)
                                      }
                                      className={SECONDARY_BTN_CLASS}
                                    >
                                      <RefreshCw className="h-3.5 w-3.5" />
                                      <span>Check Binary</span>
                                    </button>
                                  )}
                                  <label
                                    htmlFor="lowcon-gpu-layers"
                                    className="text-[12px] text-[var(--lc-mute)]"
                                  >
                                    GPU Layers:
                                  </label>
                                  <input
                                    id="lowcon-gpu-layers"
                                    type="number"
                                    min={0}
                                    max={999}
                                    value={localGgufCfg.gpuLayers ?? ''}
                                    onChange={(e) => {
                                      const raw = e.target.value.trim();
                                      onUpdateSettings({
                                        localGguf: {
                                          ...localGgufCfg,
                                          gpuLayers:
                                            raw === ''
                                              ? undefined
                                              : Math.max(0, Math.min(999, Math.floor(Number(raw) || 0))),
                                        },
                                      });
                                    }}
                                    placeholder="Auto"
                                    className={`${INPUT_CLASS} w-[92px] tabular-nums`}
                                  />
                                </div>
                                <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[12px]">
                                  <label className="flex items-center gap-1.5 text-[var(--lc-mute)]">
                                    <span>Flash Attention:</span>
                                    <SelectField
                                      data-testid="settings-gguf-flash-attn"
                                      value={localGgufCfg.flashAttention ?? 'auto'}
                                      onChange={(e) =>
                                        onUpdateSettings({
                                          localGguf: {
                                            ...localGgufCfg,
                                            flashAttention: e.target.value as 'auto' | 'on' | 'off',
                                          },
                                        })
                                      }
                                      className={`${INPUT_CLASS} h-8 pl-2.5 leading-[30px]`}
                                    >
                                      <option value="auto">auto</option>
                                      <option value="on">on</option>
                                      <option value="off">off</option>
                                    </SelectField>
                                  </label>
                                  <label className="flex items-center gap-1.5 text-[var(--lc-mute)]">
                                    <span>KV K:</span>
                                    <SelectField
                                      data-testid="settings-gguf-ctk"
                                      value={localGgufCfg.cacheTypeK ?? 'f16'}
                                      onChange={(e) =>
                                        onUpdateSettings({
                                          localGguf: {
                                            ...localGgufCfg,
                                            cacheTypeK: e.target.value as 'f16' | 'q8_0' | 'q4_0',
                                          },
                                        })
                                      }
                                      className={`${INPUT_CLASS} h-8 pl-2.5 leading-[30px]`}
                                    >
                                      <option value="f16">f16</option>
                                      <option value="q8_0">q8_0</option>
                                      <option value="q4_0">q4_0</option>
                                    </SelectField>
                                  </label>
                                  <label className="flex items-center gap-1.5 text-[var(--lc-mute)]">
                                    <span>KV V:</span>
                                    <SelectField
                                      data-testid="settings-gguf-ctv"
                                      value={localGgufCfg.cacheTypeV ?? 'f16'}
                                      onChange={(e) =>
                                        onUpdateSettings({
                                          localGguf: {
                                            ...localGgufCfg,
                                            cacheTypeV: e.target.value as 'f16' | 'q8_0' | 'q4_0',
                                          },
                                        })
                                      }
                                      className={`${INPUT_CLASS} h-8 pl-2.5 leading-[30px]`}
                                    >
                                      <option value="f16">f16</option>
                                      <option value="q8_0">q8_0</option>
                                      <option value="q4_0">q4_0</option>
                                    </SelectField>
                                  </label>
                                </div>
                              </SettingRow>
                            </>
                          ) : (
                            <SettingRow
                              htmlFor="lm-endpoint-input"
                              title={`${activeProviderMeta.name} Endpoint`}
                              description={
                                <>
                                  Loopback URL · Status:{' '}
                                  <span className="font-medium text-[var(--lc-ink)]">
                                    {settings.connectionStatus}
                                  </span>
                                </>
                              }
                            >
                              <div className="flex flex-wrap gap-2">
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
                                  className={`${INPUT_CLASS} min-w-[240px] flex-1 font-mono`}
                                />
                                <button
                                  type="button"
                                  disabled={isTestingConnection}
                                  onClick={() => void onTestLmStudioConnection()}
                                  className={SECONDARY_BTN_CLASS}
                                >
                                  <RefreshCw
                                    className={`h-3.5 w-3.5 ${isTestingConnection ? 'animate-spin' : ''}`}
                                  />
                                  <span>
                                    {isTestingConnection ? 'Testing...' : 'Test & Fetch Models'}
                                  </span>
                                </button>
                              </div>
                            </SettingRow>
                          )}

                          {visibleLmModels.length > 0 && (
                            <>
                              <SettingRow
                                htmlFor="lm-model-select"
                                title={`Active ${activeProviderMeta.name} Model`}
                                description="Choose the default detected model for requests."
                                control={
                                  <SelectField
                                    id="lm-model-select"
                                    value={settings.selectedLmModel}
                                    onChange={(e) => onSelectLmModel(e.target.value)}
                                    containerClassName="min-w-[220px] max-w-[340px]"
                                    className={`${INPUT_CLASS} h-[34px] w-full`}
                                  >
                                    {sortedLmModels.map((m) => {
                                      const cleanName = resolveModelDisplayName(
                                        m,
                                        settings.modelDisplayAliases,
                                      );
                                      return (
                                        <option key={m} value={m}>
                                          {cleanName !== m ? `${cleanName} (${m})` : m}
                                        </option>
                                      );
                                    })}
                                  </SelectField>
                                }
                              />

                              {settings.selectedLmModel &&
                                (() => {
                                  const selectedId = settings.selectedLmModel;
                                  const legacyGgufKey = `${LOWCON_GGUF_PROFILE_PREFIX}${selectedId}`;
                                  const defaultDisplayName = getDefaultModelDisplayName(
                                    selectedId,
                                    matchingSelectedProfile,
                                  );
                                  const autoOrigin = detectModelOrigin({
                                    modelId: selectedId,
                                    architecture: matchingSelectedProfile?.architecture,
                                    backendType: settings.activeBackendType,
                                  });
                                  const activeOrigin = resolveModelOrigin(
                                    {
                                      modelId: selectedId,
                                      architecture: matchingSelectedProfile?.architecture,
                                      backendType: settings.activeBackendType,
                                    },
                                    settings.modelIconOverrides,
                                  );
                                  const hasCustomIcon = Boolean(
                                    settings.modelIconOverrides?.[selectedId] ??
                                      settings.modelIconOverrides?.[legacyGgufKey],
                                  );
                                  const activeAliasValue =
                                    settings.modelDisplayAliases?.[selectedId]?.trim() ||
                                    settings.modelDisplayAliases?.[legacyGgufKey]?.trim() ||
                                    '';
                                  const hasCustomAlias = Boolean(
                                    activeAliasValue && activeAliasValue !== defaultDisplayName,
                                  );

                                  const setIconOverride = (nextOrigin: ModelOrigin | null) => {
                                    const nextOverrides = { ...(settings.modelIconOverrides ?? {}) };
                                    delete nextOverrides[legacyGgufKey];
                                    if (nextOrigin) {
                                      nextOverrides[selectedId] = nextOrigin;
                                    } else {
                                      delete nextOverrides[selectedId];
                                    }
                                    onUpdateSettings({ modelIconOverrides: nextOverrides });
                                  };

                                  return (
                                    <SettingRow
                                      htmlFor="lm-model-alias-input"
                                      title="Display Alias & Icon"
                                      description={
                                        <>
                                          Customize label and icon shown for{' '}
                                          <code className="font-mono text-[11px]">{selectedId}</code>.
                                        </>
                                      }
                                    >
                                      <div className="flex flex-wrap items-center gap-2">
                                        <ModelIconPicker
                                          activeOrigin={activeOrigin}
                                          autoOrigin={autoOrigin}
                                          hasCustomIcon={hasCustomIcon}
                                          onSelect={setIconOverride}
                                          variant="labeled"
                                          ariaLabel="Choose model icon"
                                          triggerTestId="lm-model-icon-trigger"
                                          menuTestId="lm-model-icon-menu"
                                          optionTestIdPrefix="lm-model-icon-option"
                                          triggerClassName={SECONDARY_BTN_CLASS}
                                        />

                                        <input
                                          id="lm-model-alias-input"
                                          data-testid="lm-model-alias-input"
                                          type="text"
                                          value={aliasDraft}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            setAliasDraft(val);
                                            const nextAliases = {
                                              ...(settings.modelDisplayAliases ?? {}),
                                            };
                                            delete nextAliases[legacyGgufKey];
                                            const trimmed = val.trim();
                                            if (trimmed && trimmed !== defaultDisplayName) {
                                              nextAliases[selectedId] = val;
                                              prevAliasSyncRef.current = {
                                                id: selectedId,
                                                saved: val,
                                              };
                                            } else {
                                              delete nextAliases[selectedId];
                                              prevAliasSyncRef.current = {
                                                id: selectedId,
                                                saved: '',
                                              };
                                            }
                                            onUpdateSettings({ modelDisplayAliases: nextAliases });
                                          }}
                                          onBlur={() => {
                                            if (!aliasDraft.trim()) {
                                              prevAliasSyncRef.current = {
                                                id: selectedId,
                                                saved: '',
                                              };
                                              setAliasDraft(defaultDisplayName);
                                            }
                                          }}
                                          className={`${INPUT_CLASS} min-w-[200px] flex-1`}
                                        />
                                        {(hasCustomAlias || hasCustomIcon) && (
                                          <button
                                            type="button"
                                            data-testid="lm-model-alias-reset"
                                            onClick={() => {
                                              const nextAliases = {
                                                ...(settings.modelDisplayAliases ?? {}),
                                              };
                                              const nextIcons = {
                                                ...(settings.modelIconOverrides ?? {}),
                                              };
                                              delete nextAliases[selectedId];
                                              delete nextAliases[legacyGgufKey];
                                              delete nextIcons[selectedId];
                                              delete nextIcons[legacyGgufKey];
                                              prevAliasSyncRef.current = {
                                                id: selectedId,
                                                saved: '',
                                              };
                                              setAliasDraft(defaultDisplayName);
                                              onUpdateSettings({
                                                modelDisplayAliases: nextAliases,
                                                modelIconOverrides: nextIcons,
                                              });
                                            }}
                                            className={SECONDARY_BTN_CLASS}
                                          >
                                            Reset
                                          </button>
                                        )}
                                      </div>
                                    </SettingRow>
                                  );
                                })()}
                            </>
                          )}

                          <SettingRow
                            title="Model Dropdown Sort Order"
                            description="Order used for unpinned models in the chat model picker (pinned models always stay first in your custom order)."
                            control={
                              <div
                                className="inline-flex flex-wrap items-center gap-1 rounded-[9px] bg-[var(--lc-surface)] p-1"
                                role="group"
                                aria-label="Model selector sort order"
                              >
                                {MODEL_SORT_OPTIONS.map((opt) => {
                                  const isActive = modelSortOrder === opt.id;
                                  return (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      data-testid={`model-sort-${opt.id}`}
                                      aria-pressed={isActive}
                                      title={opt.hint}
                                      onClick={() => onUpdateSettings({ modelSortOrder: opt.id })}
                                      className={`rounded-[7px] px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                                        isActive
                                          ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)] shadow-xs'
                                          : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            }
                          />

                          <SettingRow
                            title="Pinned Models & Order"
                            description="Pin your favorite models and arrange them in any order. Drag rows or use the arrows to control the exact top order in the model picker."
                          >
                            <PinnedModelsSetting
                              pinnedModels={settings.pinnedModels ?? []}
                              availableModels={visibleLmModels}
                              activeBackendType={settings.activeBackendType}
                              modelDisplayAliases={settings.modelDisplayAliases}
                              modelIconOverrides={settings.modelIconOverrides}
                              onChangePinnedModels={(nextPinned) =>
                                onUpdateSettings({ pinnedModels: nextPinned })
                              }
                            />
                          </SettingRow>
                        </div>
                      </section>

                      <section className="py-6">
                        <SectionHeading
                          icon={Sparkles}
                          title="Prompt Effort (System Prompt Fallback)"
                          description="Injects effort instructions when a model ignores native reasoning_effort. Pin models directly in the chat model dropdown."
                          action={
                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateSettings({
                                    promptEffortPrompts: { ...DEFAULT_PROMPT_EFFORT_PROMPTS },
                                  })
                                }
                                className={SECONDARY_BTN_CLASS}
                              >
                                Reset Prompts
                              </button>
                              <SettingSwitch
                                checked={settings.promptEffortEnabled}
                                testId="prompt-effort-toggle"
                                ariaLabel="Toggle prompt effort system prompt injection"
                                onToggle={() =>
                                  onUpdateSettings({
                                    promptEffortEnabled: !settings.promptEffortEnabled,
                                  })
                                }
                              />
                            </div>
                          }
                        />

                        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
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
                                <label
                                  htmlFor={`prompt-effort-${lvl.id}`}
                                  className="mb-1 flex items-center gap-2 text-[12px] font-medium text-[var(--lc-ink2)]"
                                >
                                  <span>{lvl.label}</span>
                                  {isActiveLevel && (
                                    <span className="text-[10.5px] font-semibold text-[var(--lc-accent)]">
                                      Active
                                    </span>
                                  )}
                                </label>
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
                                  className="w-full rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12.5px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
                                />
                              </div>
                            );
                          })}
                        </div>
                      </section>

                      <VoiceDictationSettingsSection
                        settings={settings.voiceDictation}
                        onUpdateVoiceDictation={(next) =>
                          onUpdateSettings({ voiceDictation: next })
                        }
                      />
                    </>
                  );
                })()}

              {/* CONTEXT & OUTPUT */}
              {activeCategory === 'context' && (
                <>
                  <section className="py-6">
                    <SectionHeading
                      icon={Gauge}
                      title="Token Budget Partition"
                      description="Reply reserve and safety margin are held first on every turn so generation stays bounded."
                    />

                    <div className="divide-y divide-[var(--lc-line-soft)]/60">
                      <SettingRow
                        htmlFor="context-limit-slider"
                        title="Working Context Cap"
                        description={
                          !isAutoContext && modelCap !== null && modelCap < activeContextSetting ? (
                            <span className="text-[var(--lc-warn)]">
                              Active model ({activeModel?.name}) is capped at {formatNumber(modelCap)} tok, so effective context is {formatNumber(effectivePreviewLimit)} tok.
                            </span>
                          ) : previewPartition.ok ? (
                            <span className="tabular-nums">
                              {isAutoContext ? (
                                <>
                                  <strong className="text-[var(--lc-ink)]">Auto</strong> — {autoContextInfo.reason} ·{' '}
                                </>
                              ) : null}
                              Prompt: <strong className="text-[var(--lc-ink)]">{formatNumber(previewPartition.partition.promptBudget)}</strong> tok · Reserve floor: <strong className="text-[var(--lc-ink)]">{formatNumber(previewPartition.partition.outputReserve)}</strong> tok · Safety: <strong className="text-[var(--lc-ink)]">{formatNumber(previewPartition.partition.safetyMargin)}</strong> tok
                            </span>
                          ) : (
                            <span className="text-[var(--lc-danger)]">{previewPartition.error}</span>
                          )
                        }
                        control={
                          <div className="flex items-center gap-2">
                            <input
                              id="context-limit-input"
                              aria-label="Working Context Cap exact tokens"
                              type="number"
                              min={256}
                              max={131072}
                              step={256}
                              value={contextLimitDraft}
                              onChange={(e) => {
                                const raw = e.target.value;
                                setContextLimitDraft(raw);
                                const parsed = Number(raw);
                                if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= 256 && parsed <= 131072) {
                                  onUpdateSettings({ contextLimitOverride: Math.round(parsed), contextLimitMode: 'manual' });
                                }
                              }}
                              onBlur={commitContextLimitDraft}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  commitContextLimitDraft();
                                }
                              }}
                              className={`${INPUT_CLASS} w-24 text-right font-mono font-semibold tabular-nums`}
                            />
                            <span className="text-[12px] text-[var(--lc-mute)]">tok</span>
                          </div>
                        }
                      >
                        <div className="space-y-2.5">
                          <div
                            className="inline-flex flex-wrap items-center gap-1 rounded-[9px] bg-[var(--lc-surface)] p-1"
                            role="group"
                            aria-label="Context token presets"
                          >
                            <button
                              type="button"
                              data-testid="ctx-preset-Auto"
                              aria-pressed={isAutoContext}
                              onClick={() => onUpdateSettings({ contextLimitMode: 'auto' })}
                              className={`rounded-[7px] px-2.5 py-0.5 text-[11.5px] font-semibold transition-colors ${
                                isAutoContext
                                  ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)] shadow-xs'
                                  : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                              }`}
                              title="Automatically choose the largest safe context window for the active model"
                            >
                              Auto
                            </button>
                            {CONTEXT_PRESETS.map((preset) => {
                              const isActive =
                                !isAutoContext && settings.contextLimitOverride === preset.value;
                              return (
                                <button
                                  key={preset.value}
                                  type="button"
                                  data-testid={`ctx-preset-${preset.label}`}
                                  onClick={() =>
                                    onUpdateSettings({
                                      contextLimitOverride: preset.value,
                                      contextLimitMode: 'manual',
                                    })
                                  }
                                  className={`rounded-[7px] px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums transition-colors ${
                                    isActive
                                      ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)] shadow-xs'
                                      : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>
                          <div className="space-y-1">
                            <input
                              id="context-limit-slider"
                              type="range"
                              min={512}
                              max={131072}
                              step={512}
                              value={Math.min(131072, activeContextSetting)}
                              onChange={(e) =>
                                onUpdateSettings({
                                  contextLimitOverride: Number(e.target.value),
                                  contextLimitMode: 'manual',
                                })
                              }
                              className="w-full accent-[var(--lc-accent)]"
                            />
                            <div className="flex justify-between text-[10.5px] text-[var(--lc-mute)] tabular-nums">
                              <span>512</span>
                              <span>Linear scale · 131,072 max</span>
                            </div>
                          </div>
                        </div>
                      </SettingRow>

                      <SettingRow
                        htmlFor="output-reserve-slider"
                        title="Output Reply Reserve"
                        description="Minimum share of the context window reserved for the model's answer."
                        control={
                          <span
                            data-testid="output-reserve-value"
                            className="font-mono text-[13px] font-semibold text-[var(--lc-accent)] tabular-nums"
                          >
                            {settings.outputReservePct}%
                          </span>
                        }
                      >
                        <input
                          id="output-reserve-slider"
                          type="range"
                          min={5}
                          max={50}
                          step={1}
                          value={settings.outputReservePct}
                          onChange={(e) =>
                            onUpdateSettings({ outputReservePct: Number(e.target.value) })
                          }
                          className="w-full accent-[var(--lc-accent)]"
                        />
                      </SettingRow>

                      <SettingRow
                        htmlFor="safety-margin-slider"
                        title="Overflow Safety Margin"
                        description="Headroom held to account for tokenizer variance across local runtimes."
                        control={
                          <span
                            data-testid="safety-margin-value"
                            className="font-mono text-[13px] font-semibold text-[var(--lc-accent)] tabular-nums"
                          >
                            {settings.safetyMarginPct}%
                          </span>
                        }
                      >
                        <input
                          id="safety-margin-slider"
                          type="range"
                          min={2}
                          max={25}
                          step={1}
                          value={settings.safetyMarginPct}
                          onChange={(e) =>
                            onUpdateSettings({ safetyMarginPct: Number(e.target.value) })
                          }
                          className="w-full accent-[var(--lc-accent)]"
                        />
                      </SettingRow>
                    </div>
                  </section>

                  <section className="py-6">
                    <SectionHeading
                      icon={Sparkles}
                      title="Generation Safeguards"
                      description="Automatic output-budget expansion and continuation policies."
                    />

                    <div className="divide-y divide-[var(--lc-line-soft)]/60">
                      <SettingRow
                        title="Use Free Prompt Capacity for Replies"
                        description="Expands per-turn max_tokens using unused prompt budget so spacious prompts don't clip."
                        control={
                          <SettingSwitch
                            checked={settings.expandReplyToFreeContext !== false}
                            testId="toggle-expand-reply-budget"
                            ariaLabel="Use free prompt capacity for longer replies"
                            onToggle={() =>
                              onUpdateSettings({
                                expandReplyToFreeContext: !(
                                  settings.expandReplyToFreeContext !== false
                                ),
                              })
                            }
                          />
                        }
                      />

                      <SettingRow
                        title="Auto-Continue at Output Limit"
                        description="Runs up to 2 seamless continuation passes when a model stops at max_tokens or stalls in thinking."
                        control={
                          <SettingSwitch
                            checked={settings.autoContinueOnMaxTokens !== false}
                            testId="toggle-auto-continue"
                            ariaLabel="Auto-continue when hitting output limit"
                            onToggle={() =>
                              onUpdateSettings({
                                autoContinueOnMaxTokens: !(
                                  settings.autoContinueOnMaxTokens !== false
                                ),
                              })
                            }
                          />
                        }
                      />

                      <SettingRow
                        title="Live Thinking Guard"
                        description="Interrupts runaway <think> blocks after 70% of the turn budget with no answer and requests a concise reply."
                        control={
                          <SettingSwitch
                            checked={settings.thinkingGuardEnabled === true}
                            testId="toggle-thinking-guard"
                            ariaLabel="Live Thinking Guard"
                            onToggle={() =>
                              onUpdateSettings({
                                thinkingGuardEnabled: !(settings.thinkingGuardEnabled === true),
                              })
                            }
                          />
                        }
                      />
                    </div>
                  </section>
                </>
              )}

              {/* FILES & TOOLS */}
              {activeCategory === 'tools' && (
                <>
                  <section className="py-6">
                    <SectionHeading
                      icon={FolderLock}
                      title="Workspace Files"
                      description="Global edit permission for session and saved Files-tab artifacts. Individual files can still be locked in the Files tab."
                    />
                    <SettingRow
                      title="Allow LLM edits overall"
                      description="When disabled, models can inspect and search files read-only without modifying them."
                      control={
                        <SettingSwitch
                          checked={settings.allowAiFileEdits}
                          testId="ai-file-edits-toggle"
                          ariaLabel="Toggle LLM file edits overall"
                          onToggle={() =>
                            onUpdateSettings({ allowAiFileEdits: !settings.allowAiFileEdits })
                          }
                        />
                      }
                    />
                  </section>

                  <section data-testid="settings-project-tools-section" className="py-6">
                    <SectionHeading
                      icon={FolderOpen}
                      title="Local Project Folder Tools"
                      description="Restrict filesystem tools (list_files, read_file_lines, search_in_files, edit_project_file, write_project_file) to one folder with per-action confirmation."
                    />

                    <div className="divide-y divide-[var(--lc-line-soft)]/60">
                      <SettingRow
                        htmlFor="project-root-dir-input"
                        title="Scoped Project Folder"
                        description={
                          projectFolderNotice ? (
                            <span
                              className={
                                projectFolderNotice.kind === 'ok'
                                  ? 'text-[var(--lc-success)]'
                                  : 'text-[var(--lc-danger)]'
                              }
                            >
                              {projectFolderNotice.text}
                            </span>
                          ) : (
                            'Absolute local directory path exposed to Agent tools.'
                          )
                        }
                      >
                        <div className="flex flex-wrap gap-2">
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
                            className={`${INPUT_CLASS} min-w-[240px] flex-1 font-mono`}
                          />
                          {hasDesktopPicker && (
                            <button
                              type="button"
                              onClick={() => void handleBrowseProjectFolder()}
                              className={SECONDARY_BTN_CLASS}
                            >
                              Browse...
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid="validate-project-folder-btn"
                            onClick={() => void handleValidateProjectFolder()}
                            disabled={isValidatingFolder}
                            className={SECONDARY_BTN_CLASS}
                          >
                            {isValidatingFolder ? 'Checking...' : 'Verify Folder'}
                          </button>
                        </div>
                      </SettingRow>

                      <SettingRow
                        title="Enable Scoped Folder Tools"
                        description="Exposes local read, search, edit, and write tools with diff previews inside the folder above."
                        control={
                          <SettingSwitch
                            checked={projectCfg.enabled}
                            testId="toggle-project-tools-enabled"
                            ariaLabel="Enable Scoped Local Folder Tools"
                            onToggle={() =>
                              onUpdateSettings({
                                projectTools: { ...projectCfg, enabled: !projectCfg.enabled },
                              })
                            }
                          />
                        }
                      />

                      <SettingRow
                        title="Enable Command & Test Runner (run_check)"
                        description="Allows proposing commands like pytest or npm test inside the project folder after explicit confirmation."
                        control={
                          <SettingSwitch
                            checked={projectCfg.runCheckEnabled}
                            testId="toggle-run-check-enabled"
                            ariaLabel="Enable Command and Test Runner"
                            onToggle={() =>
                              onUpdateSettings({
                                projectTools: {
                                  ...projectCfg,
                                  runCheckEnabled: !projectCfg.runCheckEnabled,
                                },
                              })
                            }
                          />
                        }
                      />
                    </div>
                  </section>

                  <section data-testid="settings-swarm-section" className="py-6">
                    <SectionHeading
                      icon={Cpu}
                      title="Sequential Local Swarm"
                      description="Delegate batches of independent subtasks in Agent mode to a smaller local worker model. LowCon swaps the worker into VRAM, runs subtasks in order, and reloads your planner."
                    />

                    {!swarmBackendSwappable && (
                      <p className="mb-3 rounded-[8px] border border-[var(--lc-warn)]/35 bg-[var(--lc-warn)]/8 px-3 py-2 text-[12px] text-[var(--lc-warn)]">
                        Active backend ({getLocalProviderMeta(activeModel?.backendType ?? settings.activeBackendType).name}) cannot swap models automatically. Switch to LowCon Runner, LM Studio, or Ollama to use Sequential Swarm.
                      </p>
                    )}

                    <div className="divide-y divide-[var(--lc-line-soft)]/60">
                      <SettingRow
                        title="Enable subagent delegation (swarm)"
                        description="Exposes the swarm tool in Agent mode when a local project folder is open and a worker model is selected."
                        control={
                          <SettingSwitch
                            checked={swarmCfg.enabled}
                            testId="toggle-swarm-enabled"
                            ariaLabel="Enable Sequential Swarm"
                            onToggle={() =>
                              onUpdateSettings({
                                swarm: { ...swarmCfg, enabled: !swarmCfg.enabled },
                              })
                            }
                          />
                        }
                      />

                      <SettingRow
                        htmlFor="swarm-worker-model-select"
                        title="Worker model"
                        description="Choose Auto to let the planner LLM pick the best worker per task based on speed and intelligence, or pin a specific local model."
                      >
                        <SelectField
                          id="swarm-worker-model-select"
                          data-testid="swarm-worker-model-select"
                          value={swarmCfg.workerModelId}
                          onChange={(e) =>
                            onUpdateSettings({
                              swarm: { ...swarmCfg, workerModelId: e.target.value },
                            })
                          }
                          containerClassName="w-full max-w-md"
                          className={`${INPUT_CLASS} h-[34px] w-full`}
                        >
                          <option value="">
                            {swarmWorkerOptions.length > 0
                              ? 'Select a worker model...'
                              : 'No local GGUF or connected server models found yet'}
                          </option>
                          <option value="auto">
                            Auto — Let planner model choose (speed vs. intelligence)
                          </option>
                          {swarmWorkerOptions.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label} ({opt.detail})
                            </option>
                          ))}
                        </SelectField>
                      </SettingRow>

                      <SettingRow
                        htmlFor="swarm-max-batch-select"
                        title="Batch limits"
                        description="Cap how many subtasks run per model swap and how many tool steps the worker can take on each subtask."
                        control={
                          <div className="flex flex-wrap items-center gap-3">
                            <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--lc-mute)]">
                              <span>Tasks / swap</span>
                              <SelectField
                                id="swarm-max-batch-select"
                                value={swarmCfg.maxWorkersPerBatch ?? 4}
                                onChange={(e) =>
                                  onUpdateSettings({
                                    swarm: {
                                      ...swarmCfg,
                                      maxWorkersPerBatch: Number(e.target.value),
                                    },
                                  })
                                }
                                containerClassName="w-[68px]"
                                className={`${INPUT_CLASS} h-[32px] w-full pl-2.5 leading-[30px] tabular-nums`}
                              >
                                {[1, 2, 3, 4, 6, 8].map((n) => (
                                  <option key={n} value={n}>
                                    {n}
                                  </option>
                                ))}
                              </SelectField>
                            </label>
                            <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--lc-mute)]">
                              <span>Steps / task</span>
                              <SelectField
                                aria-label="Max tool steps per Swarm subtask"
                                value={swarmCfg.maxWorkerToolRounds ?? 6}
                                onChange={(e) =>
                                  onUpdateSettings({
                                    swarm: {
                                      ...swarmCfg,
                                      maxWorkerToolRounds: Number(e.target.value),
                                    },
                                  })
                                }
                                containerClassName="w-[68px]"
                                className={`${INPUT_CLASS} h-[32px] w-full pl-2.5 leading-[30px] tabular-nums`}
                              >
                                {[2, 4, 6, 8, 10, 12].map((n) => (
                                  <option key={n} value={n}>
                                    {n}
                                  </option>
                                ))}
                              </SelectField>
                            </label>
                          </div>
                        }
                      />
                    </div>
                  </section>

                  <section data-testid="settings-web-search-section" className="py-6">
                    <SectionHeading
                      icon={Globe}
                      title="Web Search (Uses Internet When Enabled)"
                      description="Off by default to keep LowCon strictly offline. When enabled, search queries leave your PC directly to DuckDuckGo (with Wikipedia fallback on bot checks) or your own loopback SearXNG instance — no API keys or LowCon servers."
                    />

                    <div className="divide-y divide-[var(--lc-line-soft)]/60">
                      <SettingRow
                        title="Enable Web Search"
                        description={
                          webSearchCfg.enabled
                            ? 'Live web tools (web_search) are active in Chat and Agent mode. Turning this off guarantees zero external search requests.'
                            : 'Strictly offline. web_search and fetch_webpage are hidden from models and blocked by the local backend.'
                        }
                        control={
                          <SettingSwitch
                            checked={webSearchCfg.enabled}
                            testId="toggle-web-search-enabled"
                            ariaLabel="Enable Web Search"
                            onToggle={() => {
                              setWebTestNotice(null);
                              onUpdateSettings({
                                webSearch: { ...webSearchCfg, enabled: !webSearchCfg.enabled },
                              });
                            }}
                          />
                        }
                      />

                      <SettingRow
                        htmlFor="web-search-provider-select"
                        title="Search Provider"
                        description={
                          webSearchCfg.provider === 'duckduckgo'
                            ? 'Direct DuckDuckGo HTML search with automatic Wikipedia fallback if DuckDuckGo rate-limits or triggers a bot check.'
                            : 'Routes queries strictly to your own local SearXNG server on 127.0.0.1 / localhost for clean JSON results.'
                        }
                        control={
                          <SelectField
                            id="web-search-provider-select"
                            data-testid="web-search-provider-select"
                            value={webSearchCfg.provider}
                            onChange={(e) => {
                              setWebTestNotice(null);
                              onUpdateSettings({
                                webSearch: {
                                  ...webSearchCfg,
                                  provider: e.target.value === 'searxng' ? 'searxng' : 'duckduckgo',
                                },
                              });
                            }}
                            containerClassName="min-w-[210px]"
                            className={`${INPUT_CLASS} h-[34px] w-full`}
                          >
                            <option value="duckduckgo">DuckDuckGo + Wikipedia fallback</option>
                            <option value="searxng">Local SearXNG (127.0.0.1)</option>
                          </SelectField>
                        }
                      />

                      {webSearchCfg.provider === 'searxng' && (
                        <SettingRow
                          htmlFor="web-search-searxng-endpoint"
                          title="Local SearXNG Endpoint"
                          description="Loopback URL only (e.g. http://127.0.0.1:8888). Non-loopback URLs are rejected."
                        >
                          <input
                            id="web-search-searxng-endpoint"
                            data-testid="web-search-searxng-endpoint"
                            type="text"
                            value={webSearchCfg.searxngEndpoint}
                            onChange={(e) => {
                              setWebTestNotice(null);
                              onUpdateSettings({
                                webSearch: { ...webSearchCfg, searxngEndpoint: e.target.value },
                              });
                            }}
                            placeholder="http://127.0.0.1:8888"
                            className={`${INPUT_CLASS} w-full font-mono`}
                          />
                        </SettingRow>
                      )}

                      <SettingRow
                        title="Allow Webpage Reading (fetch_webpage)"
                        description="Lets the model fetch and extract clean text from one public search result URL (blocks localhost, LAN IPs, and CAPTCHA pages)."
                        control={
                          <SettingSwitch
                            checked={webSearchCfg.allowPageFetch}
                            testId="toggle-web-fetch-enabled"
                            ariaLabel="Allow Webpage Reading"
                            onToggle={() =>
                              onUpdateSettings({
                                webSearch: {
                                  ...webSearchCfg,
                                  allowPageFetch: !webSearchCfg.allowPageFetch,
                                },
                              })
                            }
                          />
                        }
                      />

                      <SettingRow
                        title="Test & Privacy Controls"
                        description={
                          webTestNotice ? (
                            <span
                              data-testid="web-search-test-notice"
                              className={
                                webTestNotice.kind === 'ok'
                                  ? 'text-[var(--lc-success)]'
                                  : 'text-[var(--lc-danger)]'
                              }
                            >
                              {webTestNotice.text}
                            </span>
                          ) : (
                            'Results are cached only in RAM for 10 minutes and never written to disk.'
                          )
                        }
                        control={
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              data-testid="test-web-search-btn"
                              disabled={!webSearchCfg.enabled || isTestingWebSearch}
                              onClick={async () => {
                                setIsTestingWebSearch(true);
                                setWebTestNotice(null);
                                const res = await runWebSearchApi(
                                  'Rust programming language',
                                  webSearchCfg,
                                  { maxResults: 3, bypassCache: true },
                                );
                                setIsTestingWebSearch(false);
                                if (res.ok) {
                                  const via = res.fallbackUsed
                                    ? `${res.providerUsed} (fallback${res.botCheckDetected ? ' after bot check' : ''})`
                                    : res.providerUsed || webSearchCfg.provider;
                                  setWebTestNotice({
                                    kind: 'ok',
                                    text: `OK — ${res.results.length} result(s) via ${via}.`,
                                  });
                                } else {
                                  setWebTestNotice({
                                    kind: 'err',
                                    text: res.error || 'Web search test failed.',
                                  });
                                }
                              }}
                              className={SECONDARY_BTN_CLASS}
                            >
                              {isTestingWebSearch ? 'Testing...' : 'Test Search'}
                            </button>
                            <button
                              type="button"
                              data-testid="clear-web-search-cache-btn"
                              onClick={async () => {
                                const ok = await clearWebSearchCacheApi();
                                setWebTestNotice({
                                  kind: ok ? 'ok' : 'err',
                                  text: ok
                                    ? 'Cleared in-memory web search cache and cooldown.'
                                    : 'Could not reach backend to clear cache.',
                                });
                              }}
                              className={SECONDARY_BTN_CLASS}
                            >
                              Clear Cache
                            </button>
                          </div>
                        }
                      />
                    </div>
                  </section>

                  <section data-testid="settings-mcp-section" className="py-6">
                    <SectionHeading
                      icon={Plug}
                      title="Local MCP Bridge"
                      description="Connect local HTTP/SSE MCP servers running strictly on loopback (127.0.0.1, localhost, or ::1)."
                    />

                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        aria-label="MCP server name"
                        value={mcpNameDraft}
                        onChange={(e) => setMcpNameDraft(e.target.value)}
                        placeholder="Name (e.g. sqlite)"
                        className={`${INPUT_CLASS} w-40`}
                      />
                      <input
                        type="text"
                        aria-label="MCP loopback endpoint URL"
                        value={mcpEndpointDraft}
                        onChange={(e) => setMcpEndpointDraft(e.target.value)}
                        placeholder="http://127.0.0.1:8000/mcp"
                        className={`${INPUT_CLASS} min-w-[220px] flex-1 font-mono`}
                      />
                      <button
                        type="button"
                        data-testid="add-mcp-server-btn"
                        onClick={() => void handleAddMcpServer()}
                        disabled={discoveringMcpId === 'new'}
                        className={PRIMARY_BTN_CLASS}
                      >
                        {discoveringMcpId === 'new' ? 'Discovering...' : 'Add & Discover'}
                      </button>
                    </div>

                    {mcpNotice && (
                      <p
                        className={`mt-2 text-[12px] ${
                          mcpNotice.kind === 'ok'
                            ? 'text-[var(--lc-success)]'
                            : 'text-[var(--lc-danger)]'
                        }`}
                      >
                        {mcpNotice.text}
                      </p>
                    )}

                    {mcpServers.length > 0 && (
                      <div className="mt-4 divide-y divide-[var(--lc-line-soft)]/60 border-t border-[var(--lc-line-soft)]/60">
                        {mcpServers.map((srv) => (
                          <div key={srv.id} className="py-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[13.5px] font-medium text-[var(--lc-ink)]">
                                    {srv.name}
                                  </span>
                                  <span className="font-mono text-[11.5px] text-[var(--lc-mute)]">
                                    {srv.endpoint}
                                  </span>
                                  {srv.lastStatus && (
                                    <span className="text-[11px] text-[var(--lc-ink2)]">
                                      · {srv.lastStatus}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-3">
                                <div className="inline-flex items-center gap-2">
                                  <span className="text-[12px] text-[var(--lc-mute)]">Confirm</span>
                                  <SettingSwitch
                                    checked={Boolean(srv.requireApproval)}
                                    ariaLabel={`Require approval for ${srv.name}`}
                                    onToggle={() =>
                                      onUpdateSettings({
                                        mcpServers: mcpServers.map((m) =>
                                          m.id === srv.id
                                            ? { ...m, requireApproval: !m.requireApproval }
                                            : m,
                                        ),
                                      })
                                    }
                                  />
                                </div>
                                <div className="inline-flex items-center gap-2">
                                  <span className="text-[12px] text-[var(--lc-mute)]">Active</span>
                                  <SettingSwitch
                                    checked={Boolean(srv.enabled)}
                                    ariaLabel={`Enable MCP server ${srv.name}`}
                                    onToggle={() =>
                                      onUpdateSettings({
                                        mcpServers: mcpServers.map((m) =>
                                          m.id === srv.id ? { ...m, enabled: !m.enabled } : m,
                                        ),
                                      })
                                    }
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void handleRefreshMcpServer(srv)}
                                  disabled={discoveringMcpId === srv.id}
                                  title="Refresh discovered tools"
                                  className={SECONDARY_BTN_CLASS}
                                >
                                  <RefreshCw
                                    className={`h-3.5 w-3.5 ${
                                      discoveringMcpId === srv.id ? 'animate-spin' : ''
                                    }`}
                                  />
                                  <span>Refresh</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateSettings({
                                      mcpServers: mcpServers.filter((m) => m.id !== srv.id),
                                    })
                                  }
                                  aria-label={`Remove MCP server ${srv.name}`}
                                  title="Remove MCP server"
                                  className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-[8px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-danger)]"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>

                            {srv.tools.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {srv.tools.map((t) => (
                                  <span
                                    key={t.name}
                                    title={t.description || t.name}
                                    className="rounded-[5px] bg-[var(--lc-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--lc-surf-ink2)]"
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

              {/* SECURITY & PRIVACY */}
              {activeCategory === 'security' && (
                <>
                  {(() => {
                    const activeRetention = resolveChatRetentionPeriod(
                      settings.chatRetentionPeriod,
                    );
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
                      <section className="py-6">
                        <SectionHeading
                          icon={Clock}
                          title="Chat History Retention"
                          description={`${activeRetentionMeta.description}. Expired chats are automatically pruned while running and on startup.`}
                          action={
                            <div className="flex items-center gap-2">
                              <label htmlFor="chat-retention-select" className="sr-only">
                                Keep chats duration
                              </label>
                              <SelectField
                                id="chat-retention-select"
                                data-testid="chat-retention-select"
                                value={activeRetention}
                                onChange={(e) => {
                                  setPruneNotice(null);
                                  onUpdateSettings({
                                    chatRetentionPeriod: e.target.value as ChatRetentionPeriod,
                                  });
                                }}
                                className={`${INPUT_CLASS} h-[34px]`}
                              >
                                {CHAT_RETENTION_OPTIONS.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.label}
                                  </option>
                                ))}
                              </SelectField>
                            </div>
                          }
                        />

                        {(expiredCount > 0 || pruneNotice) && (
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                            <span className="text-[var(--lc-ink2)]">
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
                                className="inline-flex items-center gap-1.5 rounded-[7px] bg-[var(--lc-danger)]/12 px-2.5 py-1 text-[12px] font-medium text-[var(--lc-danger)] transition-colors hover:bg-[var(--lc-danger)]/20"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Delete {expiredCount} expired now</span>
                              </button>
                            )}
                          </div>
                        )}
                      </section>
                    );
                  })()}

                  {(onExportWorkspaceBackup || onImportWorkspaceBackup) && (
                    <section className="py-6" data-testid="workspace-backup-section">
                      <SectionHeading
                        icon={Download}
                        title="Workspace Backup (Export / Import)"
                        description="Export all chats, agent tasks, memory notes, workspace files, and settings as a local JSON file, or restore by merging or replacing."
                      />
                      <div className="flex flex-wrap items-center gap-2.5">
                        {onExportWorkspaceBackup && (
                          <button
                            type="button"
                            data-testid="export-workspace-backup-btn"
                            onClick={() => {
                              onExportWorkspaceBackup();
                              setBackupNotice({ kind: 'ok', text: 'Backup downloaded as JSON.' });
                            }}
                            className={SECONDARY_BTN_CLASS}
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Export Backup (.json)</span>
                          </button>
                        )}
                        {onImportWorkspaceBackup && onParseWorkspaceBackup && (
                          <>
                            <input
                              ref={backupFileInputRef}
                              type="file"
                              accept=".json,application/json"
                              data-testid="import-workspace-backup-input"
                              className="hidden"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                setBackupNotice(null);
                                setConfirmReplaceBackup(false);
                                try {
                                  const raw = await file.text();
                                  const parsed = onParseWorkspaceBackup(raw);
                                  if (!parsed.ok) {
                                    setPendingBackup(null);
                                    setBackupNotice({ kind: 'err', text: parsed.error });
                                    return;
                                  }
                                  setPendingBackup({
                                    filename: file.name,
                                    rawJson: parsed.payload,
                                    exportedAt: parsed.exportedAt,
                                    stats: parsed.stats,
                                  });
                                } catch (err) {
                                  setPendingBackup(null);
                                  setBackupNotice({
                                    kind: 'err',
                                    text: `Could not read backup file: ${err instanceof Error ? err.message : String(err)}`,
                                  });
                                }
                              }}
                            />
                            <button
                              type="button"
                              data-testid="import-workspace-backup-btn"
                              onClick={() => backupFileInputRef.current?.click()}
                              className={SECONDARY_BTN_CLASS}
                            >
                              <Upload className="h-3.5 w-3.5" />
                              <span>Import Backup (.json)</span>
                            </button>
                          </>
                        )}
                      </div>

                      {pendingBackup && onImportWorkspaceBackup && (
                        <div
                          data-testid="workspace-backup-preview"
                          className="mt-3.5 space-y-2.5 rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-panel)]/55 p-3.5 text-[12.5px]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--lc-surf-ink)]">
                              {pendingBackup.filename}
                            </span>
                            <span className="text-[11.5px] text-[var(--lc-surf-mute)]">
                              {new Date(pendingBackup.exportedAt).toLocaleString()}
                            </span>
                          </div>
                          <div className="text-[var(--lc-surf-ink2)]">
                            {pendingBackup.stats.sessions} sessions · {pendingBackup.stats.messages} messages ·{' '}
                            {pendingBackup.stats.memoryNotes} memory notes ·{' '}
                            {pendingBackup.stats.workspaceFiles} files
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              data-testid="workspace-backup-merge-btn"
                              onClick={() => {
                                const res = onImportWorkspaceBackup(pendingBackup.rawJson, 'merge');
                                if (!res.ok) {
                                  setBackupNotice({ kind: 'err', text: res.error });
                                  return;
                                }
                                setPendingBackup(null);
                                setConfirmReplaceBackup(false);
                                setBackupNotice({ kind: 'ok', text: 'Backup merged into current workspace.' });
                              }}
                              className={PRIMARY_BTN_CLASS}
                            >
                              Merge with current
                            </button>
                            {!confirmReplaceBackup ? (
                              <button
                                type="button"
                                data-testid="workspace-backup-replace-btn"
                                onClick={() => setConfirmReplaceBackup(true)}
                                className="inline-flex h-[34px] items-center gap-1.5 rounded-[8px] border border-[var(--lc-danger)]/40 px-3 text-[12.5px] font-medium text-[var(--lc-danger)] transition-colors hover:bg-[var(--lc-danger)]/10"
                              >
                                Replace current
                              </button>
                            ) : (
                              <button
                                type="button"
                                data-testid="workspace-backup-confirm-replace-btn"
                                onClick={() => {
                                  const res = onImportWorkspaceBackup(pendingBackup.rawJson, 'replace');
                                  if (!res.ok) {
                                    setBackupNotice({ kind: 'err', text: res.error });
                                    return;
                                  }
                                  setPendingBackup(null);
                                  setConfirmReplaceBackup(false);
                                  setBackupNotice({ kind: 'ok', text: 'Current workspace replaced from backup.' });
                                }}
                                className="inline-flex h-[34px] items-center gap-1.5 rounded-[8px] bg-[var(--lc-danger)] px-3 text-[12.5px] font-semibold text-[var(--lc-danger-contrast)] transition-opacity hover:opacity-90"
                              >
                                Confirm Replace
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setPendingBackup(null);
                                setConfirmReplaceBackup(false);
                              }}
                              className={SECONDARY_BTN_CLASS}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {backupNotice && (
                        <div
                          role={backupNotice.kind === 'err' ? 'alert' : 'status'}
                          className={`mt-2.5 text-[12px] font-medium ${
                            backupNotice.kind === 'err'
                              ? 'text-[var(--lc-danger)]'
                              : 'text-[var(--lc-success)]'
                          }`}
                        >
                          {backupNotice.text}
                        </div>
                      )}
                    </section>
                  )}

                  <section className="py-6">
                    <SectionHeading
                      icon={Lock}
                      title="Session Encryption (AES-256-GCM)"
                      description={
                        <>
                          Seals workspace data with PBKDF2-SHA256 (150,000 iterations) + AES-256-GCM. Storage key:{' '}
                          <code className="font-mono text-[11px]">{settings.storageNamespace}</code>
                        </>
                      }
                      action={
                        vaultModeActive && (
                          <span
                            data-testid="vault-active-badge"
                            className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--lc-success)]/14 px-2.5 py-1 text-[11.5px] font-semibold text-[var(--lc-success)]"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Encrypted at rest
                          </span>
                        )
                      }
                    />

                    {vaultModeActive && (
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-l-2 border-[var(--lc-success)] py-1 pl-3.5">
                        <span className="text-[12.5px] text-[var(--lc-ink2)]">
                          Vault encryption is active. Reloading requires your passphrase.
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          {onLockActiveVaultNow && (
                            <button
                              type="button"
                              data-testid="vault-relock-now"
                              onClick={onLockActiveVaultNow}
                              className={PRIMARY_BTN_CLASS}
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
                              className={SECONDARY_BTN_CLASS}
                            >
                              <Unlock className="h-3.5 w-3.5" />
                              <span>Disable Encryption</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    <form onSubmit={(e) => void handleLockVaultSubmit(e)} className="space-y-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="vault-passphrase-input"
                            className="mb-1 block text-[12px] font-medium text-[var(--lc-ink2)]"
                          >
                            {vaultModeActive
                              ? 'New Vault Passphrase (rotate key)'
                              : 'Vault Passphrase (min 8 chars)'}
                          </label>
                          <input
                            id="vault-passphrase-input"
                            type="password"
                            autoComplete="new-password"
                            value={vaultPassphrase}
                            onChange={(e) => setVaultPassphrase(e.target.value)}
                            placeholder="Enter at least 8 characters"
                            className={`${INPUT_CLASS} w-full`}
                          />
                          {passphraseStrength && (
                            <div
                              className={`mt-1 text-[11.5px] font-medium ${passphraseStrength.colorClass}`}
                            >
                              {passphraseStrength.label}
                            </div>
                          )}
                        </div>
                        <div>
                          <label
                            htmlFor="vault-confirm-input"
                            className="mb-1 block text-[12px] font-medium text-[var(--lc-ink2)]"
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
                            className={`${INPUT_CLASS} w-full`}
                          />
                        </div>
                      </div>

                      {vaultError && (
                        <div role="alert" className="text-[12.5px] font-medium text-[var(--lc-danger)]">
                          {vaultError}
                        </div>
                      )}

                      <button type="submit" disabled={isSealing} className={PRIMARY_BTN_CLASS}>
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

                  <section className="py-6">
                    <SectionHeading
                      icon={Terminal}
                      title="Local Redacted Diagnostic Logs"
                      description="Prompt content, passphrases, and auth tokens are scrubbed automatically."
                      action={
                        <div className="flex items-center gap-2">
                          <label htmlFor="diagnostic-level-select" className="sr-only">
                            Diagnostic logging level
                          </label>
                          <SelectField
                            id="diagnostic-level-select"
                            value={settings.diagnosticLevel}
                            onChange={(e) =>
                              onUpdateSettings({
                                diagnosticLevel: e.target.value as DiagnosticLevel,
                              })
                            }
                            className={`${INPUT_CLASS} h-[34px]`}
                          >
                            <option value="disabled">Disabled</option>
                            <option value="minimal_redacted">Minimal Redacted</option>
                            <option value="debug_redacted">Debug Redacted</option>
                          </SelectField>
                          <button
                            type="button"
                            onClick={onClearDiagnostics}
                            className={SECONDARY_BTN_CLASS}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Clear</span>
                          </button>
                        </div>
                      }
                    />

                    <div
                      data-testid="diagnostic-log-viewer"
                      className="max-h-48 overflow-y-auto border-t border-b border-[var(--lc-line-soft)] py-2 font-mono text-[11.5px] leading-relaxed text-[var(--lc-ink)]"
                    >
                      {diagnosticEntries.length === 0 ? (
                        <div className="py-2 italic text-[var(--lc-mute)]">
                          {settings.diagnosticLevel === 'disabled'
                            ? 'Diagnostic logging is disabled.'
                            : 'No diagnostic events recorded yet.'}
                        </div>
                      ) : (
                        diagnosticEntries.map((entry) => (
                          <div
                            key={entry.id}
                            className="border-b border-[var(--lc-line-soft)]/50 py-1 last:border-b-0"
                          >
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

                    <div className="mt-5 flex items-start gap-2.5 text-[12px] leading-relaxed text-[var(--lc-mute)]">
                      <ShieldCheck
                        className="mt-0.5 h-4 w-4 shrink-0 text-[var(--lc-success)]"
                        aria-hidden="true"
                      />
                      <div>
                        <span className="font-medium text-[var(--lc-ink2)]">
                          Local Privacy &amp; Loopback Boundary:
                        </span>{' '}
                        Zero remote cloud calls, zero analytics SDKs, and strict loopback validation (
                        <code className="font-mono text-[11px]">127.0.0.1</code>,{' '}
                        <code className="font-mono text-[11px]">localhost</code>,{' '}
                        <code className="font-mono text-[11px]">::1</code>) enforced across client and
                        proxy layers.
                      </div>
                    </div>
                  </section>
                </>
              )}
            </div>
          </div>
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-0 bottom-0 left-0 h-8 bg-gradient-to-t from-[var(--lc-bg)] to-transparent"
          />
        </div>
      </div>
    </div>
  );
};
