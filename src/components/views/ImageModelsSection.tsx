import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FolderOpen,
  Image as ImageIcon,
  Power,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import {
  cancelHfImageDownloadApi,
  CURATED_HF_IMAGE_REPOS,
  fetchHfImageDownloadStatusApi,
  fetchLocalImageRuntime,
  IMAGE_SIZE_PRESETS,
  inspectHfImageRepoApi,
  installLocalImageRuntimeApi,
  loadLocalImageModelApi,
  resolveAutoImageDefaults,
  resolveEffectiveImageModelConfig,
  scanLocalImageModelsApi,
  startHfImageDownloadApi,
  unloadLocalImageModelApi,
  type HfDownloadStatus,
  type HfRepoFile,
  type LocalImageAuxFile,
  type LocalImageRuntimeStatus,
} from '../../core/localImage';
import type {
  LocalImageModelOverride,
  LocalImageModelProfile,
  LocalImageSettings,
} from '../../core/types';

interface ImageModelsSectionProps {
  settings: LocalImageSettings;
  llmModelsDir?: string;
  gpuVram?: { totalBytes: number; freeBytes: number; gpuName?: string } | null;
  onUpdateSettings: (patch: Partial<LocalImageSettings>) => void;
  onBeforeLoadImageModel?: () => Promise<void> | void;
  onDiscoveredModelsChange?: (models: LocalImageModelProfile[]) => void;
}

const INPUT_CLASS =
  'h-[32px] rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2.5 text-[12.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none';

const SELECT_CLASS =
  'h-[32px] cursor-pointer appearance-none rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] py-0 pr-7 pl-2.5 text-[12px] font-medium leading-[30px] text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] focus:border-[var(--lc-accent)] focus:outline-none';

const SECONDARY_BTN_CLASS =
  'inline-flex h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2.5 text-[12px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:opacity-50';

const PRIMARY_BTN_CLASS =
  'inline-flex h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[var(--lc-accent)] px-3 text-[12px] font-semibold text-[var(--lc-accent-contrast)] transition-colors hover:bg-[var(--lc-accent-hover)] disabled:opacity-50';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export const ImageModelsSection: React.FC<ImageModelsSectionProps> = ({
  settings,
  llmModelsDir = '',
  gpuVram = null,
  onUpdateSettings,
  onBeforeLoadImageModel,
  onDiscoveredModelsChange,
}) => {
  const hasDesktopPicker =
    typeof window !== 'undefined' && typeof window.lowconDesktop?.pickDirectory === 'function';

  const [runtime, setRuntime] = useState<LocalImageRuntimeStatus | null>(null);
  const [runtimeChecked, setRuntimeChecked] = useState(false);
  const [models, setModels] = useState<LocalImageModelProfile[]>([]);
  const [textEncoders, setTextEncoders] = useState<LocalImageAuxFile[]>([]);
  const [visionProjectors, setVisionProjectors] = useState<LocalImageAuxFile[]>([]);
  const [vaes, setVaes] = useState<LocalImageAuxFile[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [isLoadingModelId, setIsLoadingModelId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [defaultsNotice, setDefaultsNotice] = useState<string | null>(null);
  const [expandedModelId, setExpandedModelId] = useState<string | null>(null);

  // Hugging Face downloader state
  const [hfOpen, setHfOpen] = useState(false);
  const [hfRepoInput, setHfRepoInput] = useState(CURATED_HF_IMAGE_REPOS[0].id);
  const [hfInspecting, setHfInspecting] = useState(false);
  const [hfInspectedRepo, setHfInspectedRepo] = useState<string>('');
  const [hfFiles, setHfFiles] = useState<HfRepoFile[]>([]);
  const [hfSelectedPaths, setHfSelectedPaths] = useState<Set<string>>(new Set());
  const [hfDownload, setHfDownload] = useState<HfDownloadStatus | null>(null);
  const installPollRef = useRef<number | null>(null);
  const hfPollRef = useRef<number | null>(null);

  const refreshRuntime = useCallback(async () => {
    try {
      const res = await fetchLocalImageRuntime(settings.sdServerPath);
      if (res.ok) setRuntime(res);
    } catch {
      // ignore during unit test SSR / offline
    } finally {
      setRuntimeChecked(true);
    }
  }, [settings.sdServerPath]);

  const runScan = useCallback(
    async (overrideDir?: string) => {
      setIsScanning(true);
      try {
        const res = await scanLocalImageModelsApi({
          imageModelsDir: overrideDir ?? settings.modelsDir,
          llmModelsDir,
        });
        if (res.ok) {
          setModels(res.models);
          setTextEncoders(res.textEncoders);
          setVisionProjectors(res.visionProjectors ?? []);
          setVaes(res.vaes);
          onDiscoveredModelsChange?.(res.models);
          if (!settings.selectedModelId && res.models.length > 0) {
            onUpdateSettings({ selectedModelId: res.models[0].id });
          }
          setNotice({
            kind: 'ok',
            text: `Found ${res.models.length} image ${res.models.length === 1 ? 'model' : 'models'}, ${res.textEncoders.length} text ${res.textEncoders.length === 1 ? 'encoder' : 'encoders'}, ${res.vaes.length} VAE${res.vaes.length === 1 ? '' : 's'}.`,
          });
        } else {
          setNotice({ kind: 'err', text: res.error || 'Could not scan image models folder.' });
        }
      } catch (err) {
        setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Scan failed.' });
      } finally {
        setIsScanning(false);
      }
    },
    [llmModelsDir, onDiscoveredModelsChange, onUpdateSettings, settings.modelsDir, settings.selectedModelId],
  );

  useEffect(() => {
    void refreshRuntime();
    void runScan();
    return () => {
      if (installPollRef.current !== null) window.clearInterval(installPollRef.current);
      if (hfPollRef.current !== null) window.clearInterval(hfPollRef.current);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const startInstallPolling = useCallback(() => {
    if (installPollRef.current !== null) window.clearInterval(installPollRef.current);
    installPollRef.current = window.setInterval(async () => {
      const res = await fetchLocalImageRuntime(settings.sdServerPath).catch(() => null);
      if (!res?.ok) return;
      setRuntime(res);
      if (res.installState.status !== 'installing') {
        if (installPollRef.current !== null) {
          window.clearInterval(installPollRef.current);
          installPollRef.current = null;
        }
      }
    }, 900);
  }, [settings.sdServerPath]);

  const startHfPolling = useCallback(() => {
    if (hfPollRef.current !== null) window.clearInterval(hfPollRef.current);
    hfPollRef.current = window.setInterval(async () => {
      const res = await fetchHfImageDownloadStatusApi().catch(() => null);
      if (!res?.ok) return;
      setHfDownload(res);
      if (res.status !== 'downloading') {
        if (hfPollRef.current !== null) {
          window.clearInterval(hfPollRef.current);
          hfPollRef.current = null;
        }
        if (res.status === 'done') {
          void runScan();
        }
      }
    }, 900);
  }, [runScan]);

  const handleInstallRuntime = async () => {
    setNotice(null);
    const res = await installLocalImageRuntimeApi();
    if (!res.ok) {
      setNotice({ kind: 'err', text: res.error || 'Could not start runtime install.' });
      return;
    }
    if (res.installState) {
      setRuntime((prev) => (prev ? { ...prev, installState: res.installState! } : prev));
    }
    startInstallPolling();
  };

  const handleInspectHfRepo = async (repoIdOverride?: string) => {
    const repo = (repoIdOverride ?? hfRepoInput).trim();
    if (!repo) return;
    setHfRepoInput(repo);
    setHfInspecting(true);
    setNotice(null);
    try {
      const res = await inspectHfImageRepoApi(repo);
      if (!res.ok || !res.files) {
        setNotice({ kind: 'err', text: res.error || 'Could not inspect Hugging Face repo.' });
        return;
      }
      setHfInspectedRepo(res.repoId || repo);
      setHfFiles(res.files);
      setHfSelectedPaths(new Set());
    } finally {
      setHfInspecting(false);
    }
  };

  const handleDownloadHfSelected = async () => {
    const chosen = hfFiles.filter((f) => hfSelectedPaths.has(f.path));
    if (!chosen.length) return;
    const res = await startHfImageDownloadApi({
      repoId: hfInspectedRepo || hfRepoInput,
      files: chosen.map((f) => ({ path: f.path, sizeBytes: f.sizeBytes })),
      targetDir: settings.modelsDir || runtime?.defaultModelsDir,
    });
    if (!res.ok) {
      setNotice({ kind: 'err', text: res.error || 'Could not start download.' });
      return;
    }
    setHfDownload(res as HfDownloadStatus);
    startHfPolling();
  };

  const handleLoadModel = async (model: LocalImageModelProfile) => {
    setIsLoadingModelId(model.id);
    setNotice(null);
    try {
      await onBeforeLoadImageModel?.();
      const cfg = resolveEffectiveImageModelConfig(model, settings);
      const res = await loadLocalImageModelApi({
        sdServerPath: cfg.sdServerPath,
        modelId: cfg.modelId,
        modelName: cfg.modelName,
        modelPath: cfg.modelPath,
        kind: cfg.kind,
        textEncoderPath: cfg.textEncoderPath,
        visionProjectorPath: cfg.visionProjectorPath,
        vaePath: cfg.vaePath,
        diffusionFlashAttn: cfg.diffusionFlashAttn,
        offloadTextEncoderToCpu: cfg.offloadTextEncoderToCpu,
        vaeTiling: cfg.vaeTiling,
        threads: cfg.threads,
      });
      if (!res.ok) {
        setNotice({ kind: 'err', text: res.error || 'Failed to load image model.' });
      } else {
        onUpdateSettings({ selectedModelId: model.id });
        setNotice({ kind: 'ok', text: `Loaded ${model.name} on sd-server.` });
      }
      await refreshRuntime();
    } finally {
      setIsLoadingModelId(null);
    }
  };

  const handleUnload = async () => {
    await unloadLocalImageModelApi();
    await refreshRuntime();
    setNotice({ kind: 'ok', text: 'Unloaded image server and freed VRAM.' });
  };

  const patchModelOverride = (modelId: string, patch: Partial<LocalImageModelOverride>) => {
    const existing = { ...(settings.modelOverrides ?? {}) };
    const next: LocalImageModelOverride = { ...(existing[modelId] ?? {}), ...patch };
    (Object.keys(next) as Array<keyof LocalImageModelOverride>).forEach((k) => {
      if (next[k] === undefined || next[k] === '') delete next[k];
    });
    if (Object.keys(next).length === 0) delete existing[modelId];
    else existing[modelId] = next;
    onUpdateSettings({ modelOverrides: Object.keys(existing).length > 0 ? existing : undefined });
  };

  const resetModelOverrides = (modelId: string) => {
    if (!settings.modelOverrides?.[modelId]) return;
    const existing = { ...settings.modelOverrides };
    delete existing[modelId];
    onUpdateSettings({ modelOverrides: Object.keys(existing).length > 0 ? existing : undefined });
  };

  const handleAutoSetDefaults = () => {
    const activeModel =
      models.find((m) => m.id === settings.selectedModelId) ?? models[0] ?? null;
    const result = resolveAutoImageDefaults(activeModel, gpuVram);
    onUpdateSettings(result.patch);
    setDefaultsNotice(result.summary);
  };

  const groupedHfFiles = useMemo(() => {
    const groups: Record<string, HfRepoFile[]> = {
      diffusion: [],
      text_encoder: [],
      vae: [],
      checkpoint: [],
    };
    for (const f of hfFiles) {
      groups[f.role] = [...(groups[f.role] ?? []), f];
    }
    return groups;
  }, [hfFiles]);

  const isInstalling = runtime?.installState.status === 'installing';
  const isDownloading = hfDownload?.status === 'downloading';
  const activeSizeKey = `${settings.defaultWidth ?? 1024}x${settings.defaultHeight ?? 1024}`;

  return (
    <section
      data-testid="image-models-panel"
      className="divide-y divide-[var(--lc-line-soft)]"
    >
      {/* 1. Integration Toggle & Runtime */}
      <div className="py-5">
        <div className="flex flex-col gap-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
          <div className="min-w-0 flex-1">
            <h2 className="text-[13.5px] font-medium text-[var(--lc-ink)]">
              Enable generate_image tool
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--lc-mute)]">
              Let chats and agents generate PNGs locally via <code className="font-mono text-[11px]">sd-server</code> — zero Python or external apps.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.enabled}
            aria-label="Enable generate_image tool"
            data-testid="image-gen-enable-toggle"
            onClick={() => onUpdateSettings({ enabled: !settings.enabled })}
            className={`relative inline-flex h-[22px] w-[40px] shrink-0 items-center rounded-full transition-colors ${
              settings.enabled ? 'bg-[var(--lc-accent)]' : 'bg-[var(--lc-line)]'
            }`}
          >
            <span
              className={`inline-block h-[16px] w-[16px] transform rounded-full bg-white shadow-xs transition-transform ${
                settings.enabled ? 'translate-x-[21px]' : 'translate-x-[3px]'
              }`}
            />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--lc-line-soft)]/70 py-3">
          <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                runtime?.status === 'ready'
                  ? 'bg-[var(--lc-success)]'
                  : runtime?.runtimeFound
                    ? 'bg-[var(--lc-accent)]'
                    : 'bg-[var(--lc-warn)]'
              }`}
            />
            <span className="truncate text-[var(--lc-ink2)]">
              {!runtimeChecked && !runtime
                ? 'Checking sd-server runtime...'
                : runtime?.status === 'ready'
                  ? `Loaded: ${runtime.modelName} (${runtime.backendVariant.toUpperCase()})`
                  : runtime?.runtimeFound
                    ? `Runtime ready (${runtime.backendVariant.toUpperCase()}) · ${runtime.binaryPath}`
                    : 'sd-server runtime not installed yet'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {runtime?.status === 'ready' && (
              <button
                type="button"
                onClick={() => void handleUnload()}
                className="inline-flex h-[32px] items-center gap-1.5 text-[12px] font-medium text-[var(--lc-mute)] transition-colors hover:text-[var(--lc-danger)]"
              >
                <Power className="h-3.5 w-3.5" />
                <span>Unload</span>
              </button>
            )}
            <button
              type="button"
              data-testid="install-sd-server-btn"
              disabled={isInstalling}
              onClick={() => void handleInstallRuntime()}
              className={runtime?.runtimeFound ? SECONDARY_BTN_CLASS : PRIMARY_BTN_CLASS}
            >
              <Download className="h-3.5 w-3.5" />
              <span>
                {isInstalling
                  ? 'Installing...'
                  : runtime?.runtimeFound
                    ? 'Update runtime'
                    : 'Install stable-diffusion.cpp'}
              </span>
            </button>
          </div>
        </div>

        {runtime?.installState && runtime.installState.status !== 'idle' && (
          <div className="pb-2">
            <div className="mb-1 flex items-center justify-between text-[11.5px] text-[var(--lc-mute)] tabular-nums">
              <span>{runtime.installState.phase || runtime.installState.error}</span>
              <span>{runtime.installState.percent}%</span>
            </div>
            <div className="h-[3px] w-full overflow-hidden rounded-full bg-[var(--lc-line-soft)]">
              <div
                style={{ width: `${runtime.installState.percent}%` }}
                className={`h-full rounded-full transition-[width] duration-300 ${
                  runtime.installState.status === 'error'
                    ? 'bg-[var(--lc-danger)]'
                    : runtime.installState.status === 'done'
                      ? 'bg-[var(--lc-success)]'
                      : 'bg-[var(--lc-accent)]'
                }`}
              />
            </div>
            {runtime.installState.error && (
              <p className="mt-1 text-[11.5px] text-[var(--lc-danger)]">{runtime.installState.error}</p>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 border-t border-[var(--lc-line-soft)]/70 pt-3.5 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="block text-[11.5px] font-medium text-[var(--lc-mute)]">
              Image models folder
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                data-testid="image-models-dir-input"
                value={settings.modelsDir ?? ''}
                onChange={(e) => onUpdateSettings({ modelsDir: e.target.value })}
                placeholder={runtime?.defaultModelsDir || 'Default (%APPDATA%/lowcon/image-models)'}
                className={`${INPUT_CLASS} min-w-0 flex-1 font-mono text-[12px]`}
              />
              {hasDesktopPicker && (
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await window.lowconDesktop?.pickDirectory?.({
                      title: 'Select Image Models Folder',
                    });
                    if (picked) {
                      onUpdateSettings({ modelsDir: picked });
                      void runScan(picked);
                    }
                  }}
                  className={SECONDARY_BTN_CLASS}
                  title="Browse folder"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                data-testid="scan-image-models-btn"
                disabled={isScanning}
                onClick={() => void runScan()}
                className={SECONDARY_BTN_CLASS}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                <span>Scan</span>
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11.5px] font-medium text-[var(--lc-mute)]">
              Custom sd-server path (optional)
            </label>
            <input
              type="text"
              value={settings.sdServerPath ?? ''}
              onChange={(e) => onUpdateSettings({ sdServerPath: e.target.value })}
              placeholder="Auto-detected"
              className={`${INPUT_CLASS} w-full font-mono text-[12px]`}
            />
          </div>
        </div>

        {notice && (
          <div
            role={notice.kind === 'err' ? 'alert' : 'status'}
            className={`mt-2.5 flex items-center justify-between gap-2 text-[12px] ${
              notice.kind === 'ok' ? 'text-[var(--lc-success)]' : 'text-[var(--lc-danger)]'
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss"
              className="opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* 2. Generation Defaults */}
      <div className="py-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[13.5px] font-medium text-[var(--lc-ink)]">Defaults</h2>
            <p className="mt-0.5 text-[12px] text-[var(--lc-mute)]">
              Applied when the prompt does not request a specific size, step count, or guidance scale.
            </p>
          </div>
          <button
            type="button"
            data-testid="image-defaults-auto-btn"
            onClick={handleAutoSetDefaults}
            className={SECONDARY_BTN_CLASS}
            title="Automatically set recommended defaults for the active model and GPU VRAM"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Auto-set defaults</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 text-[12.5px]">
          <label className="inline-flex items-center gap-2 text-[var(--lc-mute)]">
            <span>Size</span>
            <span className="relative inline-flex items-center">
              <select
                aria-label="Default image size"
                data-testid="image-default-size-select"
                value={activeSizeKey}
                onChange={(e) => {
                  setDefaultsNotice(null);
                  const [w, h] = e.target.value.split('x').map(Number);
                  if (w && h) onUpdateSettings({ defaultWidth: w, defaultHeight: h });
                }}
                className={SELECT_CLASS}
              >
                {IMAGE_SIZE_PRESETS.map((p) => (
                  <option key={`${p.width}x${p.height}`} value={`${p.width}x${p.height}`}>
                    {p.label}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[var(--lc-mute)]"
                aria-hidden="true"
              />
            </span>
          </label>
          <label className="inline-flex items-center gap-2 text-[var(--lc-mute)]">
            <span>Steps</span>
            <input
              type="number"
              min={1}
              max={100}
              value={settings.defaultSteps ?? 20}
              onChange={(e) => {
                setDefaultsNotice(null);
                onUpdateSettings({
                  defaultSteps: Math.max(1, Math.min(100, Number(e.target.value) || 20)),
                });
              }}
              className={`${INPUT_CLASS} w-[66px] tabular-nums`}
            />
          </label>
          <label className="inline-flex items-center gap-2 text-[var(--lc-mute)]">
            <span>CFG</span>
            <input
              type="number"
              min={0}
              max={30}
              step={0.5}
              value={settings.defaultCfgScale ?? 4}
              onChange={(e) => {
                setDefaultsNotice(null);
                onUpdateSettings({
                  defaultCfgScale: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                });
              }}
              className={`${INPUT_CLASS} w-[66px] tabular-nums`}
            />
          </label>

          <div className="flex flex-wrap items-center gap-4 text-[12px] text-[var(--lc-ink2)]">
            {(
              [
                {
                  key: 'diffusionFlashAttn',
                  label: 'Flash Attn',
                  checked: settings.diffusionFlashAttn !== false,
                },
                {
                  key: 'vaeTiling',
                  label: 'VAE tiling',
                  checked: settings.vaeTiling !== false,
                },
                {
                  key: 'offloadTextEncoderToCpu',
                  label: 'CPU offload',
                  checked: settings.offloadTextEncoderToCpu === true,
                },
              ] as const
            ).map((opt) => (
              <label key={opt.key} className="inline-flex cursor-pointer items-center gap-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={opt.checked}
                  onClick={() => {
                    setDefaultsNotice(null);
                    onUpdateSettings({ [opt.key]: !opt.checked });
                  }}
                  className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)] ${
                    opt.checked ? 'bg-[var(--lc-accent)]' : 'bg-[var(--lc-hold)]'
                  }`}
                >
                  <span
                    className={`inline-block h-[14px] w-[14px] rounded-full bg-white shadow-xs transition-transform ${
                      opt.checked ? 'translate-x-[16px]' : 'translate-x-[2px]'
                    }`}
                  />
                </button>
                <span>{opt.label}</span>
              </label>
            ))}
          </div>
        </div>

        {defaultsNotice && (
          <p
            role="status"
            data-testid="image-defaults-auto-notice"
            className="mt-2.5 text-[12px] text-[var(--lc-success)]"
          >
            {defaultsNotice}
          </p>
        )}
      </div>

      {/* 3. Hugging Face Downloader (flat collapsible section) */}
      <div className="py-5">
        <button
          type="button"
          data-testid="hf-downloader-toggle"
          aria-expanded={hfOpen}
          onClick={() => setHfOpen((o) => !o)}
          className="flex w-full items-center justify-between text-left"
        >
          <div>
            <span className="inline-flex items-center gap-2 text-[13.5px] font-medium text-[var(--lc-ink)]">
              <Download className="h-3.5 w-3.5 text-[var(--lc-mute)]" />
              <span>Download from Hugging Face</span>
            </span>
            <p className="mt-0.5 text-[12px] text-[var(--lc-mute)]">
              Fetch GGUF diffusion weights, text encoders, and VAEs directly into your image models folder.
            </p>
          </div>
          {hfOpen ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-[var(--lc-mute)]" />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-[var(--lc-mute)]" />
          )}
        </button>

        {hfOpen && (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px]">
              <span className="text-[var(--lc-mute)]">Presets:</span>
              {CURATED_HF_IMAGE_REPOS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => void handleInspectHfRepo(preset.id)}
                  title={preset.description}
                  className={`inline-flex items-center gap-1 transition-colors hover:text-[var(--lc-accent)] ${
                    hfInspectedRepo === preset.id
                      ? 'font-medium text-[var(--lc-accent)]'
                      : 'text-[var(--lc-ink2)]'
                  }`}
                >
                  <Sparkles className="h-3 w-3 opacity-75" />
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                data-testid="hf-repo-input"
                value={hfRepoInput}
                onChange={(e) => setHfRepoInput(e.target.value)}
                placeholder="owner/model-repo (e.g. unsloth/Qwen-Image-2.1-GGUF)"
                className={`${INPUT_CLASS} min-w-0 flex-1 font-mono text-[12px]`}
              />
              <button
                type="button"
                data-testid="hf-inspect-btn"
                disabled={hfInspecting || !hfRepoInput.trim()}
                onClick={() => void handleInspectHfRepo()}
                className={PRIMARY_BTN_CLASS}
              >
                {hfInspecting ? 'Loading...' : 'List files'}
              </button>
            </div>

            {hfFiles.length > 0 && (
              <div className="pt-1">
                <div className="mb-1.5 flex items-center justify-between text-[11.5px] text-[var(--lc-mute)]">
                  <span>
                    {hfInspectedRepo} · {hfFiles.length} files
                  </span>
                  <span>{hfSelectedPaths.size} selected</span>
                </div>
                <div className="max-h-[240px] divide-y divide-[var(--lc-line-soft)]/60 overflow-y-auto border-y border-[var(--lc-line-soft)]">
                  {(['diffusion', 'text_encoder', 'vae', 'checkpoint'] as const).map((role) => {
                    const group = groupedHfFiles[role] ?? [];
                    if (!group.length) return null;
                    const label =
                      role === 'diffusion'
                        ? 'Diffusion Models (DiT)'
                        : role === 'text_encoder'
                          ? 'Text Encoders (--llm)'
                          : role === 'vae'
                            ? 'VAEs (--vae)'
                            : 'Checkpoints (-m)';
                    return (
                      <div key={role} className="py-2">
                        <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--lc-mute)]">
                          {label}
                        </div>
                        {group.map((f) => {
                          const checked = hfSelectedPaths.has(f.path);
                          return (
                            <label
                              key={f.path}
                              className="flex cursor-pointer items-center justify-between gap-2 py-1 text-[12px] hover:text-[var(--lc-ink)]"
                            >
                              <span className="inline-flex min-w-0 items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setHfSelectedPaths((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(f.path)) next.delete(f.path);
                                      else next.add(f.path);
                                      return next;
                                    })
                                  }
                                  className="accent-[var(--lc-accent)]"
                                />
                                <span className="truncate font-mono text-[11.5px] text-[var(--lc-ink2)]">
                                  {f.path}
                                </span>
                              </span>
                              <span className="shrink-0 text-[11px] text-[var(--lc-mute)] tabular-nums">
                                {formatBytes(f.sizeBytes)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-end pt-2.5">
                  <button
                    type="button"
                    disabled={isDownloading || hfSelectedPaths.size === 0}
                    onClick={() => void handleDownloadHfSelected()}
                    className={PRIMARY_BTN_CLASS}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download selected ({hfSelectedPaths.size})</span>
                  </button>
                </div>
              </div>
            )}

            {hfDownload && hfDownload.status !== 'idle' && (
              <div className="pt-1">
                <div className="mb-1 flex items-center justify-between text-[11.5px] text-[var(--lc-ink2)] tabular-nums">
                  <span className="truncate">
                    {hfDownload.status === 'downloading'
                      ? `Downloading ${hfDownload.currentFile}...`
                      : hfDownload.status === 'done'
                        ? `Downloaded ${hfDownload.completedFiles.length} file(s)`
                        : hfDownload.error || hfDownload.status}
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    <span>{hfDownload.percent}%</span>
                    {isDownloading && (
                      <button
                        type="button"
                        onClick={() => void cancelHfImageDownloadApi()}
                        className="text-[11px] font-medium text-[var(--lc-danger)] hover:underline"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
                <div className="h-[3px] w-full overflow-hidden rounded-full bg-[var(--lc-line-soft)]">
                  <div
                    style={{ width: `${hfDownload.percent}%` }}
                    className={`h-full rounded-full transition-[width] duration-300 ${
                      hfDownload.status === 'error'
                        ? 'bg-[var(--lc-danger)]'
                        : hfDownload.status === 'done'
                          ? 'bg-[var(--lc-success)]'
                          : 'bg-[var(--lc-accent)]'
                    }`}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 4. Discovered Image Models (flat hairline list) */}
      <div className="py-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[13.5px] font-medium text-[var(--lc-ink)]">
            Discovered Image Models{' '}
            <span className="font-normal text-[var(--lc-mute)] tabular-nums">({models.length})</span>
          </h2>
          {llmModelsDir && (
            <span className="text-[11.5px] text-[var(--lc-mute)]">
              Also checking LLM folder for reusable text encoders
            </span>
          )}
        </div>

        {models.length === 0 ? (
          <div className="py-8 text-center">
            <ImageIcon className="mx-auto h-6 w-6 text-[var(--lc-mute)]/55" aria-hidden="true" />
            <p className="mt-2 text-[13px] font-medium text-[var(--lc-ink2)]">
              No image models found yet
            </p>
            <p className="mx-auto mt-1 max-w-[440px] text-[12px] text-[var(--lc-mute)]">
              Download Qwen-Image-2.1, its paired text encoder, and VAE above, or drop files into your image models folder and click Scan.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--lc-line-soft)] border-t border-[var(--lc-line-soft)]">
            {models.map((m) => {
              const isSelected = settings.selectedModelId === m.id;
              const isLoaded = runtime?.status === 'ready' && runtime.modelPath === m.filePath;
              const isExpanded = expandedModelId === m.id;
              const cfg = resolveEffectiveImageModelConfig(m, settings);
              const teObj = textEncoders.find((te) => te.path === cfg.textEncoderPath);
              return (
                <div key={m.id} className="py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
                        <span className="truncate font-medium text-[var(--lc-ink)]">{m.name}</span>
                        {m.isTurbo && (
                          <span className="text-[11.5px] text-[var(--lc-mute)]">· Turbo (8 steps)</span>
                        )}
                        {isLoaded && (
                          <span className="text-[11.5px] font-medium text-[var(--lc-success)]">
                            · Loaded
                          </span>
                        )}
                        {isSelected && (
                          <span className="text-[11.5px] font-medium text-[var(--lc-accent)]">
                            · Active
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--lc-mute)] tabular-nums">
                        <span>{formatBytes(m.sizeBytes)}</span>
                        <span>· {m.kind === 'checkpoint' ? 'Single checkpoint' : 'Diffusion'}</span>
                        {m.kind === 'diffusion' && (
                          <span>
                            · Text encoder:{' '}
                            {cfg.textEncoderPath ? (
                              <span className="text-[var(--lc-ink2)]">
                                {teObj?.filename || cfg.textEncoderPath.split(/[\\/]/).pop()}
                                {teObj?.source === 'llm_dir' ? ' (reused)' : ''}
                              </span>
                            ) : (
                              <span className="text-[var(--lc-warn)]">missing</span>
                            )}
                          </span>
                        )}
                        {m.kind === 'diffusion' && (
                          <span>
                            · VAE:{' '}
                            {cfg.vaePath ? (
                              <span className="text-[var(--lc-ink2)]">
                                {cfg.vaePath.split(/[\\/]/).pop()}
                              </span>
                            ) : (
                              <span className="text-[var(--lc-warn)]">missing</span>
                            )}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setExpandedModelId(isExpanded ? null : m.id)}
                        className="inline-flex h-[32px] items-center gap-1.5 rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2.5 text-[12px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
                        title="Configure model slots & defaults"
                        aria-label="Configure model slots"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        <span>Slots</span>
                      </button>
                      {!isSelected && (
                        <button
                          type="button"
                          onClick={() => onUpdateSettings({ selectedModelId: m.id })}
                          className={SECONDARY_BTN_CLASS}
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>Use</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isLoadingModelId === m.id}
                        onClick={() => void handleLoadModel(m)}
                        className={isLoaded ? SECONDARY_BTN_CLASS : PRIMARY_BTN_CLASS}
                      >
                        <span>
                          {isLoadingModelId === m.id ? 'Loading...' : isLoaded ? 'Reload' : 'Load'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[var(--lc-line-soft)]/70 pt-3 text-[12px] sm:grid-cols-2">
                      {settings.modelOverrides?.[m.id] && (
                        <div className="flex justify-end sm:col-span-2">
                          <button
                            type="button"
                            onClick={() => resetModelOverrides(m.id)}
                            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--lc-mute)] transition-colors hover:text-[var(--lc-ink)]"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Reset to defaults</span>
                          </button>
                        </div>
                      )}
                      {m.kind === 'diffusion' && (
                        <>
                          <label className="space-y-1">
                            <span className="block text-[11px] text-[var(--lc-mute)]">Text Encoder (--llm)</span>
                            <span className="relative flex items-center">
                              <select
                                value={settings.modelOverrides?.[m.id]?.textEncoderPath ?? m.textEncoderPath ?? ''}
                                onChange={(e) => patchModelOverride(m.id, { textEncoderPath: e.target.value })}
                                className={`${SELECT_CLASS} w-full`}
                              >
                                <option value="">None selected</option>
                                {textEncoders.map((te) => (
                                  <option key={te.path} value={te.path}>
                                    {te.filename}
                                    {te.source === 'llm_dir' ? ' (LLM folder)' : ''}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown
                                className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[var(--lc-mute)]"
                                aria-hidden="true"
                              />
                            </span>
                          </label>
                          <label className="space-y-1">
                            <span className="block text-[11px] text-[var(--lc-mute)]">VAE (--vae)</span>
                            <span className="relative flex items-center">
                              <select
                                value={settings.modelOverrides?.[m.id]?.vaePath ?? m.vaePath ?? ''}
                                onChange={(e) => patchModelOverride(m.id, { vaePath: e.target.value })}
                                className={`${SELECT_CLASS} w-full`}
                              >
                                <option value="">None selected</option>
                                {vaes.map((v) => (
                                  <option key={v.path} value={v.path}>
                                    {v.filename}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown
                                className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[var(--lc-mute)]"
                                aria-hidden="true"
                              />
                            </span>
                          </label>
                          {visionProjectors.length > 0 && (
                            <label className="space-y-1 sm:col-span-2">
                              <span className="block text-[11px] text-[var(--lc-mute)]">
                                Vision Projector (--llm_vision, optional — improves image editing)
                              </span>
                              <span className="relative flex items-center">
                                <select
                                  value={
                                    settings.modelOverrides?.[m.id]?.visionProjectorPath ??
                                    m.visionProjectorPath ??
                                    ''
                                  }
                                  onChange={(e) =>
                                    patchModelOverride(m.id, { visionProjectorPath: e.target.value })
                                  }
                                  className={`${SELECT_CLASS} w-full`}
                                >
                                  <option value="">None selected</option>
                                  {visionProjectors.map((vp) => (
                                    <option key={vp.path} value={vp.path}>
                                      {vp.filename}
                                      {vp.source === 'llm_dir' ? ' (LLM folder)' : ''}
                                    </option>
                                  ))}
                                </select>
                                <ChevronDown
                                  className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[var(--lc-mute)]"
                                  aria-hidden="true"
                                />
                              </span>
                            </label>
                          )}
                        </>
                      )}
                      <label className="space-y-1">
                        <span className="block text-[11px] text-[var(--lc-mute)]">Steps override</span>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={settings.modelOverrides?.[m.id]?.steps ?? ''}
                          onChange={(e) =>
                            patchModelOverride(m.id, {
                              steps: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                          placeholder={`Default (${m.defaultSteps})`}
                          className={`${INPUT_CLASS} w-full`}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block text-[11px] text-[var(--lc-mute)]">CFG scale override</span>
                        <input
                          type="number"
                          min={0}
                          max={30}
                          step={0.5}
                          value={settings.modelOverrides?.[m.id]?.cfgScale ?? ''}
                          onChange={(e) =>
                            patchModelOverride(m.id, {
                              cfgScale: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                          placeholder={`Default (${m.defaultCfgScale})`}
                          className={`${INPUT_CLASS} w-full`}
                        />
                      </label>
                      <label className="space-y-1 sm:col-span-2">
                        <span className="block text-[11px] text-[var(--lc-mute)]">
                          Sigmas schedule preset (optional, e.g. qwen-image-2.1-turbo)
                        </span>
                        <input
                          type="text"
                          value={settings.modelOverrides?.[m.id]?.sigmas ?? ''}
                          onChange={(e) => patchModelOverride(m.id, { sigmas: e.target.value })}
                          placeholder={m.defaultSigmas || 'Default schedule'}
                          className={`${INPUT_CLASS} w-full font-mono text-[11.5px]`}
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
