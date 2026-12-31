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
  onUpdateSettings: (patch: Partial<LocalImageSettings>) => void;
  onBeforeLoadImageModel?: () => Promise<void> | void;
  onDiscoveredModelsChange?: (models: LocalImageModelProfile[]) => void;
}

const INPUT_CLASS =
  'h-[32px] rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2.5 text-[12.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none';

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
  onUpdateSettings,
  onBeforeLoadImageModel,
  onDiscoveredModelsChange,
}) => {
  const hasDesktopPicker =
    typeof window !== 'undefined' && typeof window.lowconDesktop?.pickDirectory === 'function';

  const [runtime, setRuntime] = useState<LocalImageRuntimeStatus | null>(null);
  const [models, setModels] = useState<LocalImageModelProfile[]>([]);
  const [textEncoders, setTextEncoders] = useState<LocalImageAuxFile[]>([]);
  const [vaes, setVaes] = useState<LocalImageAuxFile[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [isLoadingModelId, setIsLoadingModelId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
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
    <section data-testid="image-models-panel" className="space-y-4 pt-5">
      {/* Enable toggle + Runtime Status Card */}
      <div className="rounded-[10px] border border-[var(--lc-line)] bg-[var(--lc-panel)]/40 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-semibold tracking-tight text-[var(--lc-ink)]">
              Native Image Generation (stable-diffusion.cpp)
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--lc-mute)]">
              Runs locally on loopback via <code className="font-mono text-[11px]">sd-server</code> — zero Python or external apps required.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[var(--lc-ink)]">
            <input
              type="checkbox"
              data-testid="image-gen-enable-toggle"
              checked={settings.enabled}
              onChange={(e) => onUpdateSettings({ enabled: e.target.checked })}
              className="h-4 w-4 accent-[var(--lc-accent)]"
            />
            <span>Enable generate_image tool</span>
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--lc-line-soft)] pt-3 text-[12px]">
          <div className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 rounded-full ${
                runtime?.status === 'ready'
                  ? 'bg-[var(--lc-success)]'
                  : runtime?.runtimeFound
                    ? 'bg-[var(--lc-accent)]'
                    : 'bg-[var(--lc-warn)]'
              }`}
            />
            <span className="truncate text-[var(--lc-ink2)]">
              {runtime?.status === 'ready'
                ? `Loaded: ${runtime.modelName} (${runtime.backendVariant.toUpperCase()})`
                : runtime?.runtimeFound
                  ? `Runtime ready (${runtime.backendVariant.toUpperCase()}): ${runtime.binaryPath}`
                  : 'sd-server runtime not installed yet'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {runtime?.status === 'ready' && (
              <button type="button" onClick={() => void handleUnload()} className={SECONDARY_BTN_CLASS}>
                <Power className="h-3.5 w-3.5 text-[var(--lc-danger)]" />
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
          <div className="mt-2.5 space-y-1">
            <div className="flex items-center justify-between text-[11.5px] text-[var(--lc-mute)] tabular-nums">
              <span>{runtime.installState.phase || runtime.installState.error}</span>
              <span>{runtime.installState.percent}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--lc-surface)]">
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
              <p className="text-[11.5px] text-[var(--lc-danger)]">{runtime.installState.error}</p>
            )}
          </div>
        )}

        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--lc-mute)]">
              Image models folder
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                data-testid="image-models-dir-input"
                value={settings.modelsDir ?? ''}
                onChange={(e) => onUpdateSettings({ modelsDir: e.target.value })}
                placeholder={runtime?.defaultModelsDir || 'Default (%APPDATA%/lowcon/image-models)'}
                className={`${INPUT_CLASS} min-w-0 flex-1`}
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
            <label className="block text-[11px] font-medium text-[var(--lc-mute)]">
              Custom sd-server path (optional)
            </label>
            <input
              type="text"
              value={settings.sdServerPath ?? ''}
              onChange={(e) => onUpdateSettings({ sdServerPath: e.target.value })}
              placeholder="Auto-detected"
              className={`${INPUT_CLASS} w-full`}
            />
          </div>
        </div>

        {/* Defaults Row */}
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-[var(--lc-line-soft)] pt-3 text-[12px]">
          <label className="inline-flex items-center gap-1.5 text-[var(--lc-mute)]">
            <span>Size</span>
            <select
              value={activeSizeKey}
              onChange={(e) => {
                const [w, h] = e.target.value.split('x').map(Number);
                if (w && h) onUpdateSettings({ defaultWidth: w, defaultHeight: h });
              }}
              className={`${INPUT_CLASS} h-7 px-2 text-[11.5px]`}
            >
              {IMAGE_SIZE_PRESETS.map((p) => (
                <option key={`${p.width}x${p.height}`} value={`${p.width}x${p.height}`}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-[var(--lc-mute)]">
            <span>Steps</span>
            <input
              type="number"
              min={1}
              max={100}
              value={settings.defaultSteps ?? 20}
              onChange={(e) =>
                onUpdateSettings({ defaultSteps: Math.max(1, Math.min(100, Number(e.target.value) || 20)) })
              }
              className={`${INPUT_CLASS} h-7 w-[60px] tabular-nums`}
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-[var(--lc-mute)]">
            <span>CFG</span>
            <input
              type="number"
              min={0}
              max={30}
              step={0.5}
              value={settings.defaultCfgScale ?? 4}
              onChange={(e) =>
                onUpdateSettings({
                  defaultCfgScale: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                })
              }
              className={`${INPUT_CLASS} h-7 w-[60px] tabular-nums`}
            />
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--lc-ink2)]">
            <input
              type="checkbox"
              checked={settings.diffusionFlashAttn !== false}
              onChange={(e) => onUpdateSettings({ diffusionFlashAttn: e.target.checked })}
              className="accent-[var(--lc-accent)]"
            />
            <span>Flash Attn</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--lc-ink2)]">
            <input
              type="checkbox"
              checked={settings.vaeTiling !== false}
              onChange={(e) => onUpdateSettings({ vaeTiling: e.target.checked })}
              className="accent-[var(--lc-accent)]"
            />
            <span>VAE tiling</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--lc-ink2)]">
            <input
              type="checkbox"
              checked={settings.offloadTextEncoderToCpu === true}
              onChange={(e) => onUpdateSettings({ offloadTextEncoderToCpu: e.target.checked })}
              className="accent-[var(--lc-accent)]"
            />
            <span>CPU offload</span>
          </label>
        </div>
      </div>

      {/* Inline Feedback */}
      {notice && (
        <div
          role={notice.kind === 'err' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-[12px] ${
            notice.kind === 'ok'
              ? 'border-[var(--lc-success)]/30 bg-[var(--lc-success)]/8 text-[var(--lc-success)]'
              : 'border-[var(--lc-danger)]/35 bg-[var(--lc-danger)]/8 text-[var(--lc-danger)]'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Hugging Face Downloader */}
      <div className="rounded-[10px] border border-[var(--lc-line)] bg-[var(--lc-surface)]/40">
        <button
          type="button"
          data-testid="hf-downloader-toggle"
          onClick={() => setHfOpen((o) => !o)}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-[13px] font-semibold text-[var(--lc-ink)] hover:bg-[var(--lc-hover)]/40"
        >
          <span className="inline-flex items-center gap-2">
            <Download className="h-4 w-4 text-[var(--lc-accent)]" />
            <span>Download models from Hugging Face</span>
          </span>
          {hfOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>

        {hfOpen && (
          <div className="space-y-3 border-t border-[var(--lc-line-soft)] p-4">
            <div className="flex flex-wrap gap-1.5">
              {CURATED_HF_IMAGE_REPOS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => void handleInspectHfRepo(preset.id)}
                  title={preset.description}
                  className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--lc-surf-ink)] hover:border-[var(--lc-accent)]/55 hover:text-[var(--lc-accent)]"
                >
                  <Sparkles className="h-3 w-3" />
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
              <div className="space-y-2.5 rounded-[8px] border border-[var(--lc-line-soft)] bg-[var(--lc-bg)] p-3">
                <div className="flex items-center justify-between text-[11.5px] text-[var(--lc-mute)]">
                  <span>
                    {hfInspectedRepo} · {hfFiles.length} files
                  </span>
                  <span>{hfSelectedPaths.size} selected</span>
                </div>
                <div className="max-h-[240px] space-y-2 overflow-y-auto pr-1">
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
                      <div key={role}>
                        <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--lc-mute)]">
                          {label}
                        </div>
                        <div className="space-y-1">
                          {group.map((f) => {
                            const checked = hfSelectedPaths.has(f.path);
                            return (
                              <label
                                key={f.path}
                                className="flex cursor-pointer items-center justify-between gap-2 rounded-[6px] px-2 py-1 text-[12px] hover:bg-[var(--lc-hover)]/50"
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
                                  <span className="truncate font-mono text-[11.5px] text-[var(--lc-ink)]">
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
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center justify-end gap-2 pt-1">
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
              <div className="space-y-1 rounded-[8px] border border-[var(--lc-line-soft)] bg-[var(--lc-bg)] p-2.5">
                <div className="flex items-center justify-between text-[11.5px] text-[var(--lc-ink2)] tabular-nums">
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
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--lc-surface)]">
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

      {/* Discovered Image Models List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[13px] font-semibold text-[var(--lc-ink)]">
            Discovered Image Models ({models.length})
          </h3>
          {llmModelsDir && (
            <span className="text-[11px] text-[var(--lc-mute)]">
              Auto-checking LLM folder for reusable text encoders
            </span>
          )}
        </div>

        {models.length === 0 ? (
          <div className="rounded-[10px] border border-dashed border-[var(--lc-line)] px-5 py-10 text-center">
            <ImageIcon className="mx-auto h-7 w-7 text-[var(--lc-mute)]/65" aria-hidden="true" />
            <p className="mt-2 text-[13px] font-medium text-[var(--lc-ink)]">
              No image models found yet
            </p>
            <p className="mt-1 text-[12px] text-[var(--lc-mute)]">
              Use the Hugging Face downloader above (e.g. Qwen-Image-2.1 + Qwen3-VL-8B-Instruct + VAE) or drop files into your image models folder and click Scan.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--lc-line-soft)] rounded-[10px] border border-[var(--lc-line)] bg-[var(--lc-surface)]/30">
            {models.map((m) => {
              const isSelected = settings.selectedModelId === m.id;
              const isLoaded = runtime?.status === 'ready' && runtime.modelPath === m.filePath;
              const isExpanded = expandedModelId === m.id;
              const cfg = resolveEffectiveImageModelConfig(m, settings);
              const teObj = textEncoders.find((te) => te.path === cfg.textEncoderPath);
              return (
                <div key={m.id} className="p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[13px] font-semibold text-[var(--lc-ink)]">
                          {m.name}
                        </span>
                        {m.isTurbo && (
                          <span className="rounded-[4px] bg-[var(--lc-accent)]/15 px-1.5 py-[1px] text-[10px] font-semibold text-[var(--lc-accent)]">
                            Turbo · 8 steps
                          </span>
                        )}
                        {isLoaded && (
                          <span className="rounded-[4px] bg-[var(--lc-success)]/15 px-1.5 py-[1px] text-[10px] font-semibold text-[var(--lc-success)]">
                            Loaded
                          </span>
                        )}
                        {isSelected && (
                          <span className="rounded-[4px] border border-[var(--lc-accent)]/35 px-1.5 py-[1px] text-[10px] font-medium text-[var(--lc-accent)]">
                            Active
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[var(--lc-mute)] tabular-nums">
                        <span>{formatBytes(m.sizeBytes)}</span>
                        <span>· {m.kind === 'checkpoint' ? 'Single checkpoint' : 'Diffusion (DiT)'}</span>
                        {m.kind === 'diffusion' && (
                          <span>
                            · Text encoder:{' '}
                            {cfg.textEncoderPath ? (
                              <span className="text-[var(--lc-ink2)]">
                                {teObj?.filename || cfg.textEncoderPath.split(/[\\/]/).pop()}
                                {teObj?.source === 'llm_dir' ? ' (reused from LLM folder)' : ''}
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
                        className={SECONDARY_BTN_CLASS}
                        title="Configure model slots & defaults"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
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
                    <div className="mt-3 grid grid-cols-1 gap-2.5 border-t border-[var(--lc-line-soft)] pt-3 text-[12px] sm:grid-cols-2">
                      {m.kind === 'diffusion' && (
                        <>
                          <label className="space-y-1">
                            <span className="block text-[11px] text-[var(--lc-mute)]">Text Encoder (--llm)</span>
                            <select
                              value={settings.modelOverrides?.[m.id]?.textEncoderPath ?? m.textEncoderPath ?? ''}
                              onChange={(e) => patchModelOverride(m.id, { textEncoderPath: e.target.value })}
                              className={`${INPUT_CLASS} w-full`}
                            >
                              <option value="">None selected</option>
                              {textEncoders.map((te) => (
                                <option key={te.path} value={te.path}>
                                  {te.filename}
                                  {te.source === 'llm_dir' ? ' (LLM folder)' : ''}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="space-y-1">
                            <span className="block text-[11px] text-[var(--lc-mute)]">VAE (--vae)</span>
                            <select
                              value={settings.modelOverrides?.[m.id]?.vaePath ?? m.vaePath ?? ''}
                              onChange={(e) => patchModelOverride(m.id, { vaePath: e.target.value })}
                              className={`${INPUT_CLASS} w-full`}
                            >
                              <option value="">None selected</option>
                              {vaes.map((v) => (
                                <option key={v.path} value={v.path}>
                                  {v.filename}
                                </option>
                              ))}
                            </select>
                          </label>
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
