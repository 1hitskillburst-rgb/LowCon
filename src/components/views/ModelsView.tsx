import React, { useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Edit3,
  Eye,
  FileUp,
  FolderOpen,
  Plus,
  Power,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { parseGgufHeader } from '../../core/gguf';
import type { LocalGgufRuntimeStatus } from '../../core/inference';
import { getLocalProviderMeta, LOCAL_PROVIDER_PRESETS } from '../../core/localProviders';
import { extractGgufRepoDisplayName } from '../../core/modelNames';
import { formatNumber, isLocalEndpoint } from '../../core/privacy';
import { createUuid } from '../../core/storage';
import type {
  BackendType,
  ChatTemplateType,
  LocalGgufSettings,
  ModelProfile,
  WorkerStatus,
} from '../../core/types';
import { LeftSidebarToggleButton } from '../layout/SidebarToggleIcons';

interface ModelsViewProps {
  models: ModelProfile[];
  activeModelId: string;
  workerStatus: WorkerStatus;
  globalContextOverride: number;
  lmStudioEndpoint: string;
  activeBackendType?: BackendType;
  localGgufSettings?: LocalGgufSettings;
  onUpdateLocalGgufSettings?: (patch: Partial<LocalGgufSettings>) => void;
  onScanLocalGgufFolder?: (folderPath?: string) => Promise<void>;
  ggufRuntimeStatus?: LocalGgufRuntimeStatus | null;
  isScanningGguf?: boolean;
  ggufScanNotice?: { kind: 'ok' | 'err'; text: string } | null;
  availableMmprojFiles?: Array<{ path: string; relativePath: string; filename: string }>;
  leftSidebarOpen?: boolean;
  onToggleLeftSidebar?: () => void;
  hideTopHeader?: boolean;
  onSelectActiveModel: (modelId: string) => void;
  onLoadModel: (modelId: string) => void;
  onUnloadModel: () => void;
  onAddModel: (profile: ModelProfile) => void;
  onUpdateModel: (modelId: string, patch: Partial<ModelProfile>) => void;
  onRemoveModel: (modelId: string) => void;
}

const CHAT_TEMPLATES: ChatTemplateType[] = ['ChatML', 'Llama3', 'Llama2', 'Mistral', 'Gemma', 'Raw'];

const INPUT_CLASS =
  'h-[34px] rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 text-[12.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none';

const SECONDARY_BTN_CLASS =
  'inline-flex h-[34px] items-center gap-1.5 rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 text-[12.5px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:opacity-50';

const COMPACT_BTN_CLASS =
  'inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2.5 text-[12px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)] disabled:opacity-50';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Server-managed';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const ModelsView: React.FC<ModelsViewProps> = ({
  models,
  activeModelId,
  workerStatus,
  globalContextOverride,
  lmStudioEndpoint,
  localGgufSettings,
  onUpdateLocalGgufSettings,
  onScanLocalGgufFolder,
  ggufRuntimeStatus = null,
  isScanningGguf = false,
  ggufScanNotice = null,
  availableMmprojFiles = [],
  leftSidebarOpen = true,
  onToggleLeftSidebar,
  hideTopHeader = false,
  onSelectActiveModel,
  onLoadModel,
  onUnloadModel,
  onAddModel,
  onUpdateModel,
  onRemoveModel,
}) => {
  const hasDesktopPicker =
    typeof window !== 'undefined' && typeof window.lowconDesktop?.pickDirectory === 'function';
  const [localDirDraft, setLocalDirDraft] = useState(() => localGgufSettings?.modelsDir ?? '');
  const effectiveModelsDir = onUpdateLocalGgufSettings
    ? (localGgufSettings?.modelsDir ?? '')
    : localDirDraft;
  const setEffectiveModelsDir = (nextDir: string) => {
    if (onUpdateLocalGgufSettings) {
      onUpdateLocalGgufSettings({ modelsDir: nextDir });
    } else {
      setLocalDirDraft(nextDir);
    }
  };
  const handlePickGgufFolder = async () => {
    if (!window.lowconDesktop?.pickDirectory) return;
    const picked = await window.lowconDesktop.pickDirectory({
      title: 'Choose GGUF Models Folder for LowCon',
    });
    if (picked) {
      setEffectiveModelsDir(picked);
      if (onScanLocalGgufFolder) {
        await onScanLocalGgufFolder(picked);
      }
    }
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const resolvedDefaultEndpoint = lmStudioEndpoint.trim() || 'http://127.0.0.1:1234/v1';
  const [parseMessage, setParseMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEndpoint, setNewEndpoint] = useState(resolvedDefaultEndpoint);
  const [newBackend, setNewBackend] = useState<BackendType>('lm_studio');
  const [newContextLimit, setNewContextLimit] = useState(8192);
  const [newTemplate, setNewTemplate] = useState<ChatTemplateType>('ChatML');
  const [endpointError, setEndpointError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [expandedGgufIds, setExpandedGgufIds] = useState<Record<string, boolean>>({});

  const loadedModelId =
    workerStatus.state === 'loaded' || workerStatus.state === 'generating'
      ? workerStatus.modelId
      : null;

  const inspectGgufFile = async (file: File) => {
    setParseMessage(null);
    if (!file.name.toLowerCase().endsWith('.gguf')) {
      setParseMessage({
        kind: 'err',
        text: `Unsupported file '${file.name}'. Please select a .gguf model file.`,
      });
      return;
    }

    try {
      const headerSlice = file.slice(0, Math.min(file.size, 4 * 1024 * 1024));
      const buffer = await headerSlice.arrayBuffer();
      const parsed = parseGgufHeader(buffer, file.size, file.name);
      const cleanName = extractGgufRepoDisplayName(file.name) || parsed.name;
      const profile: ModelProfile = {
        id: `gguf_${createUuid().slice(0, 8)}`,
        name: cleanName,
        filePath: resolvedDefaultEndpoint,
        backendType: 'lm_studio',
        architecture: parsed.architecture,
        quantization: parsed.quantization,
        contextLimit: parsed.contextLength,
        chatTemplate: parsed.inferredTemplateType,
        fileSizeBytes: parsed.fileSizeBytes,
        tensorCount: parsed.tensorCount,
      };
      onAddModel(profile);
      setParseMessage({
        kind: 'ok',
        text: `GGUF v${parsed.version} inspected: ${cleanName} · arch=${parsed.architecture} · quant=${parsed.quantization} · ctx=${formatNumber(parsed.contextLength)} · template=${parsed.inferredTemplateType} (routed via ${resolvedDefaultEndpoint}).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setParseMessage({ kind: 'err', text: `GGUF inspection failed: ${msg}` });
    }
  };

  const handleGgufInspect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await inspectGgufFile(file);
  };

  const handleCreateCustomProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setEndpointError(null);
    const endpointToUse =
      newEndpoint.trim() || getLocalProviderMeta(newBackend).defaultEndpoint || resolvedDefaultEndpoint;
    if (!isLocalEndpoint(endpointToUse)) {
      setEndpointError('Only local loopback endpoints (127.0.0.1, localhost, ::1) are allowed.');
      return;
    }
    const profile: ModelProfile = {
      id: `model_${createUuid().slice(0, 8)}`,
      name: newName.trim(),
      filePath: endpointToUse,
      backendType: newBackend,
      architecture: 'openai-compatible',
      quantization: 'Server-managed',
      contextLimit: Math.max(256, Number(newContextLimit) || 8192),
      chatTemplate: newTemplate,
      fileSizeBytes: 0,
    };
    onAddModel(profile);
    setNewName('');
    setEndpointError(null);
    setShowAddForm(false);
    setParseMessage({ kind: 'ok', text: `Added local server "${profile.name}".` });
  };

  const toggleGgufExpanded = (id: string) => {
    setExpandedGgufIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const showNativeGgufSection = Boolean(onScanLocalGgufFolder || onUpdateLocalGgufSettings);
  const discoveredGgufModels = showNativeGgufSection
    ? models.filter((m) => m.backendType === 'lowcon_local' && Boolean(m.localFilePath))
    : [];
  const configuredServerModels = showNativeGgufSection
    ? models.filter((m) => !(m.backendType === 'lowcon_local' && Boolean(m.localFilePath)))
    : models;

  const addServerButton = (
    <button
      type="button"
      data-testid="add-server-toggle-btn"
      onClick={() =>
        setShowAddForm((prev) => {
          const next = !prev;
          if (next) {
            setNewEndpoint(resolvedDefaultEndpoint);
            setEndpointError(null);
          }
          return next;
        })
      }
      className="inline-flex h-[34px] items-center gap-1.5 rounded-[8px] bg-[var(--lc-accent)] px-3 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] transition-colors hover:bg-[var(--lc-accent-hover)]"
    >
      <Plus className="h-3.5 w-3.5" />
      <span>Add Server</span>
    </button>
  );

  const renderInlineRenameForm = (model: ModelProfile) => (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (renameDraft.trim()) {
          onUpdateModel(model.id, { name: renameDraft.trim() });
        }
        setRenamingId(null);
      }}
      className="flex items-center gap-1.5"
    >
      <input
        type="text"
        autoFocus
        value={renameDraft}
        onChange={(e) => setRenameDraft(e.target.value)}
        aria-label={`Rename ${model.name}`}
        className="h-7 rounded-[6px] border border-[var(--lc-accent)] bg-[var(--lc-surface)] px-2 text-[13px] font-medium text-[var(--lc-surf-ink)] focus:outline-none"
      />
      <button
        type="submit"
        className="h-7 rounded-[6px] bg-[var(--lc-accent)] px-2.5 text-[11.5px] font-semibold text-[var(--lc-accent-contrast)]"
      >
        Save
      </button>
      <button
        type="button"
        onClick={() => setRenamingId(null)}
        className="h-7 rounded-[6px] border border-[var(--lc-line)] px-2 text-[11.5px] text-[var(--lc-mute)] hover:text-[var(--lc-ink)]"
      >
        Cancel
      </button>
    </form>
  );

  const renderInlineControls = (model: ModelProfile) => (
    <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2.5 pt-1 text-[12px]">
      <div className="flex min-w-[200px] flex-1 items-center gap-2.5">
        <label
          htmlFor={`ctx-override-${model.id}`}
          className="shrink-0 text-[12px] font-medium text-[var(--lc-mute)]"
        >
          Context
        </label>
        <input
          id={`ctx-override-${model.id}`}
          type="range"
          min={256}
          max={Math.max(256, model.contextLimit)}
          step={256}
          value={model.contextOverride ?? model.contextLimit}
          onChange={(e) =>
            onUpdateModel(model.id, { contextOverride: Number(e.target.value) })
          }
          className="min-w-[90px] flex-1 accent-[var(--lc-accent)]"
        />
        <span className="shrink-0 font-medium text-[var(--lc-ink2)] tabular-nums">
          {formatNumber(model.contextOverride ?? model.contextLimit)} /{' '}
          {formatNumber(model.contextLimit)}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <label
          htmlFor={`tpl-select-${model.id}`}
          className="shrink-0 text-[12px] font-medium text-[var(--lc-mute)]"
        >
          Template
        </label>
        <select
          id={`tpl-select-${model.id}`}
          value={model.chatTemplate}
          onChange={(e) =>
            onUpdateModel(model.id, {
              chatTemplate: e.target.value as ChatTemplateType,
            })
          }
          className="h-7 rounded-[6px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2 text-[12px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
        >
          {CHAT_TEMPLATES.map((tpl) => (
            <option key={tpl} value={tpl}>
              {tpl}
            </option>
          ))}
        </select>
      </div>

      {model.backendType === 'lowcon_local' && availableMmprojFiles.length > 0 && (
        <div className="flex min-w-[210px] items-center gap-2">
          <label
            htmlFor={`mmproj-select-${model.id}`}
            className="shrink-0 text-[12px] font-medium text-[var(--lc-mute)]"
          >
            Vision
          </label>
          <select
            id={`mmproj-select-${model.id}`}
            value={model.mmprojPath ?? ''}
            onChange={(e) =>
              onUpdateModel(model.id, {
                mmprojPath: e.target.value || undefined,
              })
            }
            className="h-7 min-w-[150px] flex-1 rounded-[6px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2 font-mono text-[11.5px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
          >
            <option value="">None (Text-only)</option>
            {availableMmprojFiles.map((mm) => (
              <option key={mm.path} value={mm.path}>
                {mm.relativePath || mm.filename}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--lc-bg)] text-[var(--lc-ink)]">
      <input
        ref={fileInputRef}
        type="file"
        accept=".gguf"
        onChange={(e) => void handleGgufInspect(e)}
        className="hidden"
      />

      {/* Standalone Header Fallback */}
      {!hideTopHeader && (
        <header className="flex shrink-0 items-center justify-between border-b border-[var(--lc-line)] px-6 py-3">
          <div className="flex items-center text-[13px]">
            <span className="text-[var(--lc-mute)]">Workspace /</span>
            <span className="ml-1 font-semibold text-[var(--lc-ink)]">Servers</span>
          </div>
          <div className="flex items-center gap-2">
            {addServerButton}
            {onToggleLeftSidebar && (
              <LeftSidebarToggleButton open={leftSidebarOpen} onToggle={onToggleLeftSidebar} />
            )}
          </div>
        </header>
      )}

      {/* Body — Clean flat divider-separated layout matching SettingsView & ProfileView */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 md:px-10">
        <div className="mx-auto max-w-[780px] pb-12">
          {/* Page Heading */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--lc-line)] pb-5">
            <div className="min-w-0 flex-1">
              <h1 className="text-[20px] font-semibold tracking-tight text-[var(--lc-ink)]">
                Servers
              </h1>
              <p className="mt-1 text-[13px] text-[var(--lc-mute)]">
                Inference Servers &amp; Local GGUF Runtime
              </p>
            </div>
            {hideTopHeader && <div className="shrink-0">{addServerButton}</div>}
          </div>

          {/* Streamlined Live Worker Status Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--lc-line)] py-3 text-[12.5px]">
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className={`h-2 w-2 shrink-0 rounded-full ${
                  workerStatus.state === 'loaded'
                    ? 'bg-[var(--lc-success)]'
                    : workerStatus.state === 'generating' || workerStatus.state === 'loading'
                      ? 'animate-pulse bg-[var(--lc-accent)]'
                      : workerStatus.state === 'error'
                        ? 'bg-[var(--lc-danger)]'
                        : 'bg-[var(--lc-mute)]/45'
                }`}
              />
              <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)]" />
              <span className="font-medium text-[var(--lc-ink2)]">Worker:</span>
              {workerStatus.state === 'loaded' && (
                <span className="truncate font-medium text-[var(--lc-success)]">
                  Loaded — {workerStatus.modelName} ({formatNumber(workerStatus.contextLimit)} ctx)
                </span>
              )}
              {workerStatus.state === 'generating' && (
                <span className="truncate font-medium text-[var(--lc-accent)]">
                  Generating — {workerStatus.modelName}
                </span>
              )}
              {workerStatus.state === 'loading' && (
                <span className="truncate text-[var(--lc-ink2)]">
                  Loading {workerStatus.modelName}...
                </span>
              )}
              {workerStatus.state === 'unloaded' && (
                <span className="text-[var(--lc-mute)]">Unloaded</span>
              )}
              {workerStatus.state === 'error' && (
                <span className="truncate font-medium text-[var(--lc-danger)]">
                  Error — {workerStatus.message}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                data-testid="inspect-gguf-header-btn"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--lc-mute)] transition-colors hover:text-[var(--lc-ink)]"
              >
                <FileUp className="h-3.5 w-3.5" />
                <span>Inspect .gguf header...</span>
              </button>
              {loadedModelId && (
                <button
                  type="button"
                  onClick={onUnloadModel}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--lc-mute)] transition-colors hover:text-[var(--lc-danger)]"
                >
                  <Power className="h-3.5 w-3.5" />
                  <span>Unload</span>
                </button>
              )}
            </div>
          </div>

          {/* Inline Parse / Action Feedback */}
          {parseMessage && (
            <div
              role={parseMessage.kind === 'err' ? 'alert' : 'status'}
              className={`flex items-start justify-between gap-3 border-b border-[var(--lc-line)] py-2.5 text-[12.5px] ${
                parseMessage.kind === 'ok'
                  ? 'text-[var(--lc-success)]'
                  : 'text-[var(--lc-danger)]'
              }`}
            >
              <span>{parseMessage.text}</span>
              <button
                type="button"
                onClick={() => setParseMessage(null)}
                aria-label="Dismiss notification"
                className="shrink-0 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Add Local Server Form */}
          {showAddForm && (
            <form
              onSubmit={handleCreateCustomProfile}
              className="space-y-3 border-b border-[var(--lc-line)] py-5"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-semibold text-[var(--lc-ink)]">Add Local Server</h2>
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  aria-label="Close add server form"
                  className="text-[var(--lc-mute)] hover:text-[var(--lc-ink)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="new-model-name"
                    className="block text-[12px] font-medium text-[var(--lc-ink2)]"
                  >
                    Server Name
                  </label>
                  <input
                    id="new-model-name"
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. Local LM Studio"
                    className={`${INPUT_CLASS} mt-1 w-full`}
                  />
                </div>
                <div>
                  <label
                    htmlFor="new-model-backend"
                    className="block text-[12px] font-medium text-[var(--lc-ink2)]"
                  >
                    Backend Type
                  </label>
                  <select
                    id="new-model-backend"
                    value={newBackend}
                    onChange={(e) => {
                      const nextBackend = e.target.value as BackendType;
                      setNewBackend(nextBackend);
                      setNewEndpoint(getLocalProviderMeta(nextBackend).defaultEndpoint);
                    }}
                    className={`${INPUT_CLASS} mt-1 w-full`}
                  >
                    {LOCAL_PROVIDER_PRESETS.map((provider) => (
                      <option key={provider.id} value={provider.id}>
                        {provider.name} ({provider.defaultEndpoint})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="new-model-endpoint"
                    className="block text-[12px] font-medium text-[var(--lc-ink2)]"
                  >
                    Loopback Endpoint
                  </label>
                  <input
                    id="new-model-endpoint"
                    type="text"
                    value={newEndpoint}
                    onChange={(e) => {
                      setNewEndpoint(e.target.value);
                      if (endpointError) setEndpointError(null);
                    }}
                    className={`${INPUT_CLASS} mt-1 w-full font-mono`}
                  />
                  {endpointError && (
                    <p role="alert" className="mt-1 text-[11.5px] font-medium text-[var(--lc-danger)]">
                      {endpointError}
                    </p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="new-model-ctx"
                      className="block text-[12px] font-medium text-[var(--lc-ink2)]"
                    >
                      Context Limit
                    </label>
                    <input
                      id="new-model-ctx"
                      type="number"
                      min={256}
                      max={131072}
                      step={256}
                      value={newContextLimit}
                      onChange={(e) => setNewContextLimit(Number(e.target.value))}
                      className={`${INPUT_CLASS} mt-1 w-full tabular-nums`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-model-template"
                      className="block text-[12px] font-medium text-[var(--lc-ink2)]"
                    >
                      Template
                    </label>
                    <select
                      id="new-model-template"
                      value={newTemplate}
                      onChange={(e) => setNewTemplate(e.target.value as ChatTemplateType)}
                      className={`${INPUT_CLASS} mt-1 w-full`}
                    >
                      {CHAT_TEMPLATES.map((tpl) => (
                        <option key={tpl} value={tpl}>
                          {tpl}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className={SECONDARY_BTN_CLASS}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-[34px] rounded-[8px] bg-[var(--lc-accent)] px-3.5 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                >
                  Save Server
                </button>
              </div>
            </form>
          )}

          {/* Section 1: Native GGUF Folder */}
          {showNativeGgufSection && (
            <section
              data-testid="lowcon-gguf-folder-panel"
              className="border-b border-[var(--lc-line)] py-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-[14.5px] font-semibold tracking-tight text-[var(--lc-ink)]">
                    Native GGUF Folder
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-[var(--lc-mute)]">
                    Scan local <code className="font-mono text-[11.5px]">.gguf</code> weights and{' '}
                    <code className="font-mono text-[11.5px]">mmproj</code> vision files for native{' '}
                    <code className="font-mono text-[11.5px]">llama-server</code> inference.
                  </p>
                </div>
                <span
                  data-testid="gguf-runtime-badge"
                  className={`inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11.5px] font-semibold ${
                    ggufRuntimeStatus?.runtimeFound
                      ? 'bg-[var(--lc-success)]/12 text-[var(--lc-success)]'
                      : 'bg-[var(--lc-warn)]/12 text-[var(--lc-warn)]'
                  }`}
                >
                  {ggufRuntimeStatus?.runtimeFound
                    ? `Runtime: ${ggufRuntimeStatus.selectedRuntime?.backendVariant ?? 'Native'}${
                        ggufRuntimeStatus.status === 'ready' && ggufRuntimeStatus.port
                          ? ` · :${ggufRuntimeStatus.port}`
                          : ''
                      }`
                    : 'Runtime not found — configure in Settings'}
                </span>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  data-testid="gguf-models-dir-input"
                  value={effectiveModelsDir}
                  onChange={(e) => setEffectiveModelsDir(e.target.value)}
                  placeholder="C:\Users\<name>\.lmstudio\models or /path/to/models"
                  aria-label="GGUF Models Folder"
                  className={`${INPUT_CLASS} min-w-[240px] flex-1 font-mono`}
                />
                {hasDesktopPicker && (
                  <button
                    type="button"
                    data-testid="gguf-pick-folder-btn"
                    onClick={() => void handlePickGgufFolder()}
                    className={SECONDARY_BTN_CLASS}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>Browse...</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="gguf-scan-folder-btn"
                  disabled={isScanningGguf || !effectiveModelsDir.trim()}
                  onClick={() => void onScanLocalGgufFolder?.(effectiveModelsDir)}
                  className="inline-flex h-[34px] items-center gap-1.5 rounded-[8px] bg-[var(--lc-accent)] px-3 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] transition-colors hover:bg-[var(--lc-accent-hover)] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isScanningGguf ? 'animate-spin' : ''}`} />
                  <span>{isScanningGguf ? 'Scanning...' : 'Scan'}</span>
                </button>
              </div>

              {ggufScanNotice && (
                <div
                  role={ggufScanNotice.kind === 'err' ? 'alert' : 'status'}
                  className={`mt-2.5 text-[12px] ${
                    ggufScanNotice.kind === 'ok'
                      ? 'text-[var(--lc-success)]'
                      : 'text-[var(--lc-danger)]'
                  }`}
                >
                  {ggufScanNotice.text}
                </div>
              )}

              {/* Discovered GGUF Rows */}
              {discoveredGgufModels.length > 0 && (
                <div className="mt-4 divide-y divide-[var(--lc-line)]/70 border-t border-[var(--lc-line)]/70">
                  {discoveredGgufModels.map((model) => {
                    const isLoadedInWorker = loadedModelId === model.id;
                    const isSelectedActive = activeModelId === model.id;
                    const isExpanded = Boolean(expandedGgufIds[model.id]);
                    const effectiveLimit = Math.min(
                      model.contextOverride ?? model.contextLimit,
                      globalContextOverride,
                    );

                    return (
                      <div
                        key={model.id}
                        data-testid={`model-card-${model.id}`}
                        className="py-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              {renamingId === model.id ? (
                                renderInlineRenameForm(model)
                              ) : (
                                <>
                                  <span className="truncate text-[13.5px] font-semibold text-[var(--lc-ink)]">
                                    {model.name}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRenamingId(model.id);
                                      setRenameDraft(model.name);
                                    }}
                                    aria-label={`Rename ${model.name}`}
                                    title="Rename model"
                                    className="rounded p-0.5 text-[var(--lc-mute)] hover:text-[var(--lc-ink)]"
                                  >
                                    <Edit3 className="h-3 w-3" />
                                  </button>
                                </>
                              )}

                              {model.quantization && model.quantization !== 'Unknown' && (
                                <span className="rounded bg-[var(--lc-surface)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--lc-mute)]">
                                  {model.quantization}
                                </span>
                              )}

                              <span className="text-[11.5px] text-[var(--lc-mute)] tabular-nums">
                                {formatNumber(effectiveLimit)} ctx · {formatBytes(model.fileSizeBytes)}
                              </span>

                              {model.mmprojPath && (
                                <span
                                  data-testid="mmproj-paired-badge"
                                  title={`Vision projector: ${model.mmprojPath}`}
                                  className="inline-flex items-center gap-1 rounded bg-[var(--lc-accent)]/12 px-1.5 py-0.5 text-[11px] font-medium text-[var(--lc-accent)]"
                                >
                                  <Eye className="h-3 w-3" />
                                  <span>mmproj</span>
                                </span>
                              )}

                              {isLoadedInWorker && (
                                <span
                                  data-testid="worker-loaded-badge"
                                  className="rounded bg-[var(--lc-success)]/12 px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--lc-success)] uppercase"
                                >
                                  Loaded
                                </span>
                              )}
                              {isSelectedActive && !isLoadedInWorker && (
                                <span className="rounded bg-[var(--lc-surface)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--lc-ink2)] uppercase">
                                  Active
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {!isSelectedActive && (
                              <button
                                type="button"
                                onClick={() => onSelectActiveModel(model.id)}
                                className={COMPACT_BTN_CLASS}
                              >
                                <span>Set Active</span>
                              </button>
                            )}
                            {isLoadedInWorker ? (
                              <button
                                type="button"
                                onClick={onUnloadModel}
                                aria-label={`Unload ${model.name}`}
                                className={COMPACT_BTN_CLASS}
                              >
                                Unload
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectActiveModel(model.id);
                                  onLoadModel(model.id);
                                }}
                                aria-label={`Load ${model.name}`}
                                className="inline-flex h-7 items-center rounded-[6px] bg-[var(--lc-accent)] px-2.5 text-[12px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                              >
                                Load
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleGgufExpanded(model.id)}
                              aria-label={`Configure ${model.name}`}
                              aria-expanded={isExpanded}
                              title="Configure context, template, or mmproj"
                              className={COMPACT_BTN_CLASS}
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                            </button>
                            {models.length > 1 && (
                              <button
                                type="button"
                                onClick={() => onRemoveModel(model.id)}
                                aria-label={`Remove ${model.name}`}
                                title="Remove"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-danger)]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {isExpanded && renderInlineControls(model)}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Section 2: Configured Servers */}
          <section className="pt-6">
            <div className="mb-2">
              <h2 className="text-[14.5px] font-semibold tracking-tight text-[var(--lc-ink)]">
                Configured Servers
              </h2>
              <p className="mt-0.5 text-[12.5px] text-[var(--lc-mute)]">
                Local loopback endpoints, context caps, and chat template framing.
              </p>
            </div>

            <div className="divide-y divide-[var(--lc-line)] border-t border-[var(--lc-line)]">
              {configuredServerModels.map((model) => {
                const isLoadedInWorker = loadedModelId === model.id;
                const isSelectedActive = activeModelId === model.id;
                const effectiveLimit = Math.min(
                  model.contextOverride ?? model.contextLimit,
                  globalContextOverride,
                );
                const providerMeta = getLocalProviderMeta(model.backendType);

                return (
                  <div
                    key={model.id}
                    data-testid={`model-card-${model.id}`}
                    className="py-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {renamingId === model.id ? (
                            renderInlineRenameForm(model)
                          ) : (
                            <>
                              <h3 className="text-[14px] font-semibold text-[var(--lc-ink)]">
                                {model.name}
                              </h3>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingId(model.id);
                                  setRenameDraft(model.name);
                                }}
                                aria-label={`Rename ${model.name}`}
                                title="Rename server"
                                className="rounded p-0.5 text-[var(--lc-mute)] hover:text-[var(--lc-ink)]"
                              >
                                <Edit3 className="h-3 w-3" />
                              </button>
                            </>
                          )}

                          {isLoadedInWorker && (
                            <span
                              data-testid="worker-loaded-badge"
                              className="inline-flex items-center gap-1 rounded bg-[var(--lc-success)]/12 px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--lc-success)] uppercase"
                            >
                              <Check className="h-3 w-3" />
                              <span>Loaded</span>
                            </span>
                          )}
                          {isSelectedActive && !isLoadedInWorker && (
                            <span className="rounded bg-[var(--lc-surface)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--lc-ink2)] uppercase">
                              Active
                            </span>
                          )}
                          {model.mmprojPath && (
                            <span
                              data-testid="mmproj-paired-badge"
                              title={`Vision projector: ${model.mmprojPath}`}
                              className="inline-flex items-center gap-1 rounded bg-[var(--lc-accent)]/12 px-1.5 py-0.5 text-[11px] font-medium text-[var(--lc-accent)]"
                            >
                              <Eye className="h-3 w-3" />
                              <span>mmproj</span>
                            </span>
                          )}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-[var(--lc-mute)]">
                          <span>{providerMeta.name}</span>
                          <span className="font-mono text-[11.5px]">
                            {model.localFilePath || model.filePath}
                          </span>
                          <span>{formatNumber(effectiveLimit)} ctx</span>
                          {model.quantization && model.quantization !== 'Server-managed' && (
                            <span>{model.quantization}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {!isSelectedActive && (
                          <button
                            type="button"
                            onClick={() => onSelectActiveModel(model.id)}
                            className={COMPACT_BTN_CLASS}
                          >
                            Set Active
                          </button>
                        )}
                        {isLoadedInWorker ? (
                          <button
                            type="button"
                            onClick={onUnloadModel}
                            aria-label={`Unload ${model.name}`}
                            className={COMPACT_BTN_CLASS}
                          >
                            Unload
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              onSelectActiveModel(model.id);
                              onLoadModel(model.id);
                            }}
                            aria-label={`Load ${model.name}`}
                            className="inline-flex h-7 items-center rounded-[6px] bg-[var(--lc-accent)] px-2.5 text-[12px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                          >
                            Load
                          </button>
                        )}
                        {models.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onRemoveModel(model.id)}
                            aria-label={`Remove ${model.name}`}
                            title="Remove server"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-danger)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {renderInlineControls(model)}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
