import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Edit3,
  Eye,
  FileUp,
  FolderOpen,
  Image as ImageIcon,
  Pin,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { parseGgufHeader } from '../../core/gguf';
import {
  filterGgufModels,
  getCanonicalModelKey,
  getDefaultModelDisplayName,
  hasCustomProfileAlias,
  resolveProfileDisplayName,
  resolveProfileIconOrigin,
  type GgufLibraryFilter,
} from '../../core/ggufModelSync';
import type { LocalGgufRuntimeStatus } from '../../core/inference';
import {
  estimateGgufVramUsage,
  FLASH_ATTENTION_MODES,
  getActiveContextLimitOverride,
  getModelLoadOverride,
  isEffectiveFlashAttentionForcedOn,
  KV_CACHE_TYPES,
  resolveEffectiveGgufLoadSettings,
  suggestGgufRuntimeFamily,
  validateExtraArgsClient,
} from '../../core/localGgufConfig';
import { getLocalProviderMeta, LOCAL_PROVIDER_PRESETS } from '../../core/localProviders';
import {
  extractGgufRepoDisplayName,
  sanitizePinnedModels,
  type ModelOrigin,
} from '../../core/modelNames';
import { formatNumber, isLocalEndpoint } from '../../core/privacy';
import { createUuid } from '../../core/storage';
import type {
  BackendType,
  ChatTemplateType,
  GgufFlashAttentionMode,
  GgufKvCacheType,
  LocalGgufModelLoadSettings,
  LocalGgufSettings,
  LocalImageModelProfile,
  LocalImageSettings,
  ModelProfile,
  WorkerStatus,
} from '../../core/types';
import { ImageModelsSection } from './ImageModelsSection';
import { ModelIconPicker } from '../chat/ModelIconPicker';
import { ModelOriginIcon } from '../chat/ModelOriginIcon';
import { LeftSidebarToggleButton } from '../layout/SidebarToggleIcons';

interface ModelsViewProps {
  models: ModelProfile[];
  activeModelId: string;
  workerStatus: WorkerStatus;
  globalContextOverride: number;
  contextLimitMode?: 'manual' | 'auto';
  lmStudioEndpoint: string;
  activeBackendType?: BackendType;
  localGgufSettings?: LocalGgufSettings;
  onUpdateLocalGgufSettings?: (patch: Partial<LocalGgufSettings>) => void;
  onScanLocalGgufFolder?: (folderPath?: string) => Promise<void>;
  localImageSettings?: LocalImageSettings;
  onUpdateLocalImageSettings?: (patch: Partial<LocalImageSettings>) => void;
  onBeforeLoadImageModel?: () => Promise<void> | void;
  onDiscoveredImageModelsChange?: (models: LocalImageModelProfile[]) => void;
  initialSectionTab?: 'gguf' | 'image' | 'servers';
  ggufRuntimeStatus?: LocalGgufRuntimeStatus | null;
  isScanningGguf?: boolean;
  ggufScanNotice?: { kind: 'ok' | 'err'; text: string } | null;
  availableMmprojFiles?: Array<{
    path: string;
    relativePath: string;
    filename: string;
    sizeBytes?: number;
  }>;
  gpuVram?: { totalBytes: number; freeBytes: number; gpuName?: string } | null;
  modelDisplayAliases?: Record<string, string>;
  modelIconOverrides?: Record<string, ModelOrigin>;
  pinnedModels?: string[];
  onUpdateModelIdentity?: (
    targetKeyOrProfileId: string,
    patch: { alias?: string | null; iconOrigin?: ModelOrigin | null },
  ) => void;
  onTogglePinModel?: (canonicalModelKey: string) => void;
  leftSidebarOpen?: boolean;
  onToggleLeftSidebar?: () => void;
  hideTopHeader?: boolean;
  onSelectActiveModel: (modelId: string) => void;
  onLoadModel: (modelId: string, options?: { forceReload?: boolean }) => void;
  onUnloadModel: () => void;
  onAddModel: (profile: ModelProfile) => void;
  onUpdateModel: (modelId: string, patch: Partial<ModelProfile>) => void;
  onRemoveModel: (modelId: string) => void;
}

const CHAT_TEMPLATES: ChatTemplateType[] = ['ChatML', 'Llama3', 'Llama2', 'Mistral', 'Gemma', 'Raw'];

const INPUT_CLASS =
  'h-[34px] rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 text-[12.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none';

const SECONDARY_BTN_CLASS =
  'inline-flex h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 text-[12.5px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:opacity-50';

const COMPACT_BTN_CLASS =
  'inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2.5 text-[12px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)] disabled:opacity-50';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Server-managed';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

interface GgufCustomizeDrawerProps {
  model: ModelProfile;
  canonicalKey: string;
  displayName: string;
  defaultDisplayName: string;
  hasCustomAlias: boolean;
  activeOrigin: ModelOrigin;
  autoOrigin: ModelOrigin;
  hasCustomIcon: boolean;
  availableMmprojFiles: Array<{
    path: string;
    relativePath: string;
    filename: string;
    sizeBytes?: number;
  }>;
  globalContextOverride: number;
  localGgufSettings?: LocalGgufSettings;
  onUpdateLocalGgufSettings?: (patch: Partial<LocalGgufSettings>) => void;
  ggufRuntimeStatus?: LocalGgufRuntimeStatus | null;
  isLoadedInWorker?: boolean;
  gpuVram?: { totalBytes: number; freeBytes: number; gpuName?: string } | null;
  onReloadModel?: () => void;
  onUpdateIdentity: (patch: { alias?: string | null; iconOrigin?: ModelOrigin | null }) => void;
  onUpdateModel: (modelId: string, patch: Partial<ModelProfile>) => void;
}

const COMPACT_SELECT_CLASS =
  'h-7 rounded-[6px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2 text-[12px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none';

const COMPACT_INPUT_CLASS =
  'h-7 rounded-[6px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2 text-[12px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none';

const GgufCustomizeDrawer: React.FC<GgufCustomizeDrawerProps> = ({
  model,
  canonicalKey,
  displayName,
  defaultDisplayName,
  hasCustomAlias,
  activeOrigin,
  autoOrigin,
  hasCustomIcon,
  availableMmprojFiles,
  globalContextOverride,
  localGgufSettings,
  onUpdateLocalGgufSettings,
  ggufRuntimeStatus,
  isLoadedInWorker = false,
  gpuVram = null,
  onReloadModel,
  onUpdateIdentity,
  onUpdateModel,
}) => {
  const [nameDraft, setNameDraft] = useState(displayName);
  const lastCommittedRef = useRef(displayName);

  useEffect(() => {
    if (displayName !== lastCommittedRef.current) {
      lastCommittedRef.current = displayName;
      setNameDraft(displayName);
    }
  }, [displayName]);

  const modelOverride = getModelLoadOverride(model, localGgufSettings);
  const effectiveLoad = resolveEffectiveGgufLoadSettings(
    model,
    localGgufSettings,
    globalContextOverride,
  );
  const extraArgsValidation = useMemo(
    () => validateExtraArgsClient(modelOverride?.extraArgs ?? localGgufSettings?.extraArgs),
    [modelOverride?.extraArgs, localGgufSettings?.extraArgs],
  );
  const flashForcedOn = isEffectiveFlashAttentionForcedOn(
    effectiveLoad.flashAttention,
    effectiveLoad.cacheTypeV,
  );
  const suggestedFamily = useMemo(() => suggestGgufRuntimeFamily(model), [model]);
  const runtimeCandidates = useMemo(
    () => ggufRuntimeStatus?.candidates ?? [],
    [ggufRuntimeStatus?.candidates],
  );
  const autoMatchedCandidate = useMemo(() => {
    if (runtimeCandidates.length === 0) return null;
    if (suggestedFamily !== 'standard') {
      const match = runtimeCandidates.find(
        (c) =>
          c.runtimeFamily === suggestedFamily ||
          (c.supportedFamilies ?? []).includes(suggestedFamily),
      );
      if (match) return match;
    } else {
      const std = runtimeCandidates.find((c) => (c.runtimeFamily ?? 'standard') === 'standard');
      if (std) return std;
    }
    return runtimeCandidates[0] ?? null;
  }, [runtimeCandidates, suggestedFamily]);
  const hasSavedMissingRuntime = Boolean(
    modelOverride?.runtimePath &&
      !runtimeCandidates.some(
        (c) => c.binaryPath.toLowerCase() === modelOverride.runtimePath?.toLowerCase(),
      ),
  );

  const selectedMmprojMeta = useMemo(
    () => availableMmprojFiles.find((mm) => mm.path === model.mmprojPath),
    [availableMmprojFiles, model.mmprojPath],
  );
  const vramEstimate = useMemo(
    () =>
      estimateGgufVramUsage({
        modelFileSizeBytes: model.fileSizeBytes,
        mmprojSizeBytes: selectedMmprojMeta?.sizeBytes ?? model.mmprojSizeBytes,
        hasMmproj: Boolean(model.mmprojPath),
        hasDraftModel: Boolean(effectiveLoad.draftModelPath?.trim()),
        ctxSize: effectiveLoad.contextLength,
        cacheTypeK: effectiveLoad.cacheTypeK,
        cacheTypeV: effectiveLoad.cacheTypeV,
        gpuLayers: effectiveLoad.gpuLayers,
        kvGeometry: model.kvGeometry,
        quantization: model.quantization,
        architecture: model.architecture,
        modelName: model.name,
        vramTotalBytes: gpuVram?.totalBytes ?? null,
        vramFreeBytes: gpuVram?.freeBytes ?? null,
      }),
    [
      effectiveLoad.cacheTypeK,
      effectiveLoad.cacheTypeV,
      effectiveLoad.contextLength,
      effectiveLoad.draftModelPath,
      effectiveLoad.gpuLayers,
      gpuVram?.freeBytes,
      gpuVram?.totalBytes,
      model.fileSizeBytes,
      model.architecture,
      model.name,
      model.kvGeometry,
      model.mmprojPath,
      model.mmprojSizeBytes,
      model.quantization,
      selectedMmprojMeta?.sizeBytes,
    ],
  );

  const runtimeDiffers = useMemo(() => {
    if (!isLoadedInWorker || !ggufRuntimeStatus || ggufRuntimeStatus.status !== 'ready') {
      return false;
    }
    const rFlash = ggufRuntimeStatus.flashAttention ?? 'auto';
    const rK = ggufRuntimeStatus.cacheTypeK ?? 'f16';
    const rV = ggufRuntimeStatus.cacheTypeV ?? 'f16';
    const rThreads = ggufRuntimeStatus.threads ?? undefined;
    const rBatch = ggufRuntimeStatus.batchSize ?? undefined;
    const rUbatch = ggufRuntimeStatus.ubatchSize ?? undefined;
    const rDraft = ggufRuntimeStatus.draftModelPath ?? '';
    const rExtra = ggufRuntimeStatus.extraArgs ?? '';
    const expectedBin = (effectiveLoad.runtimePath || autoMatchedCandidate?.binaryPath || '').toLowerCase();
    const activeBin = (ggufRuntimeStatus.binaryPath || '').toLowerCase();
    const runtimeDiff = Boolean(expectedBin && activeBin && expectedBin !== activeBin);
    const gpuDiff =
      effectiveLoad.gpuLayers !== 'auto' &&
      String(ggufRuntimeStatus.gpuLayers) !== String(effectiveLoad.gpuLayers);
    return (
      runtimeDiff ||
      gpuDiff ||
      ggufRuntimeStatus.ctxSize !== effectiveLoad.contextLength ||
      rFlash !== effectiveLoad.effectiveFlashAttention ||
      rK !== effectiveLoad.cacheTypeK ||
      rV !== effectiveLoad.cacheTypeV ||
      rThreads !== effectiveLoad.threads ||
      rBatch !== effectiveLoad.batchSize ||
      rUbatch !== effectiveLoad.ubatchSize ||
      rDraft !== (effectiveLoad.draftModelPath ?? '') ||
      rExtra !== (effectiveLoad.extraArgs ?? '')
    );
  }, [autoMatchedCandidate?.binaryPath, effectiveLoad, ggufRuntimeStatus, isLoadedInWorker]);

  const patchLoadOverride = (patch: Partial<LocalGgufModelLoadSettings>) => {
    if (!onUpdateLocalGgufSettings) return;
    const existingMap = { ...(localGgufSettings?.modelLoadOverrides ?? {}) };
    const nextEntry: LocalGgufModelLoadSettings = {
      ...(existingMap[canonicalKey] ?? {}),
      ...patch,
    };
    (Object.keys(nextEntry) as Array<keyof LocalGgufModelLoadSettings>).forEach((k) => {
      if (nextEntry[k] === undefined || nextEntry[k] === '') {
        delete nextEntry[k];
      }
    });
    if (Object.keys(nextEntry).length === 0) {
      delete existingMap[canonicalKey];
    } else {
      existingMap[canonicalKey] = nextEntry;
    }
    onUpdateLocalGgufSettings({
      modelLoadOverrides: Object.keys(existingMap).length > 0 ? existingMap : undefined,
    });
  };

  const handleResetLoadDefaults = () => {
    if (onUpdateLocalGgufSettings && localGgufSettings?.modelLoadOverrides?.[canonicalKey]) {
      const existingMap = { ...localGgufSettings.modelLoadOverrides };
      delete existingMap[canonicalKey];
      onUpdateLocalGgufSettings({
        modelLoadOverrides: Object.keys(existingMap).length > 0 ? existingMap : undefined,
      });
    }
    if (model.contextOverride !== undefined) {
      onUpdateModel(model.id, { contextOverride: undefined });
    }
  };

  const handleApplyQ8Preset = () => {
    patchLoadOverride({
      cacheTypeK: 'q8_0',
      cacheTypeV: 'q8_0',
      flashAttention: 'on',
    });
  };

  const handleApplyDoryPreset = () => {
    patchLoadOverride({
      extraArgs:
        '--no-context-shift --override-kv dory.num_loops=int:2,dory.recurrent_kv_cache_mode=str:per_loop',
    });
  };

  const handleNameChange = (val: string) => {
    setNameDraft(val);
    const trimmed = val.trim();
    if (trimmed && trimmed !== defaultDisplayName) {
      lastCommittedRef.current = trimmed;
      onUpdateIdentity({ alias: trimmed });
    } else {
      lastCommittedRef.current = defaultDisplayName;
      onUpdateIdentity({ alias: null });
    }
  };

  const handleNameBlur = () => {
    if (!nameDraft.trim()) {
      setNameDraft(defaultDisplayName);
      lastCommittedRef.current = defaultDisplayName;
    }
  };

  const handleResetIdentity = () => {
    setNameDraft(defaultDisplayName);
    lastCommittedRef.current = defaultDisplayName;
    onUpdateIdentity({ alias: null, iconOrigin: null });
  };

  const hasAnyLoadOverride = effectiveLoad.hasOverride || model.contextOverride !== undefined;
  const fitColorClass =
    vramEstimate.fit === 'over'
      ? 'text-[var(--lc-danger)]'
      : vramEstimate.fit === 'tight'
        ? 'text-[var(--lc-warn)]'
        : vramEstimate.fit === 'good'
          ? 'text-[var(--lc-success)]'
          : 'text-[var(--lc-mute)]';
  const fitBarClass =
    vramEstimate.fit === 'over'
      ? 'bg-[var(--lc-danger)]'
      : vramEstimate.fit === 'tight'
        ? 'bg-[var(--lc-warn)]'
        : 'bg-[var(--lc-accent)]';
  const fitLabel =
    vramEstimate.fit === 'over'
      ? 'Exceeds VRAM'
      : vramEstimate.fit === 'tight'
        ? 'Tight fit'
        : vramEstimate.fit === 'good'
          ? 'Fits in VRAM'
          : 'Estimate';

  return (
    <div
      data-testid={`gguf-customize-drawer-${model.id}`}
      className="mt-3 rounded-[10px] border border-[var(--lc-line)] bg-[var(--lc-panel)]/45 p-4"
    >
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {/* Column 1: Name & Symbol (synced with Settings -> Display Alias & Icon) */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-semibold tracking-wide text-[var(--lc-mute)] uppercase">
              Name &amp; Symbol
            </span>
            {(hasCustomAlias || hasCustomIcon) && (
              <button
                type="button"
                data-testid={`gguf-reset-identity-${model.id}`}
                onClick={handleResetIdentity}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--lc-mute)] transition-colors hover:text-[var(--lc-ink)]"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ModelIconPicker
              activeOrigin={activeOrigin}
              autoOrigin={autoOrigin}
              hasCustomIcon={hasCustomIcon}
              onSelect={(next) => onUpdateIdentity({ iconOrigin: next })}
              variant="labeled"
              ariaLabel={`Choose symbol for ${displayName}`}
              triggerTestId={`gguf-icon-trigger-${model.id}`}
              menuTestId={`gguf-icon-menu-${model.id}`}
              optionTestIdPrefix={`gguf-icon-option-${model.id}`}
            />
            <input
              type="text"
              data-testid={`gguf-alias-input-${model.id}`}
              value={nameDraft}
              onChange={(e) => handleNameChange(e.target.value)}
              onBlur={handleNameBlur}
              placeholder={defaultDisplayName}
              aria-label={`Display name for ${defaultDisplayName}`}
              className={`${INPUT_CLASS} min-w-[160px] flex-1`}
            />
          </div>

          <p className="text-[11.5px] leading-relaxed text-[var(--lc-mute)]">
            Synced with <span className="text-[var(--lc-ink2)]">Settings → Display Alias &amp; Icon</span> and the chat model selector.
          </p>
        </div>

        {/* Column 2: Runtime & Framing */}
        <div className="space-y-3">
          <span className="block text-[11.5px] font-semibold tracking-wide text-[var(--lc-mute)] uppercase">
            Runtime &amp; Framing
          </span>

          <div className="flex items-center gap-2.5 text-[12px]">
            <label
              htmlFor={`ctx-override-${model.id}`}
              className="w-[62px] shrink-0 font-medium text-[var(--lc-mute)]"
            >
              Context
            </label>
            <input
              id={`ctx-override-${model.id}`}
              data-testid={`gguf-ctx-slider-${model.id}`}
              type="range"
              min={256}
              max={Math.max(256, model.contextLimit)}
              step={256}
              value={effectiveLoad.contextLength}
              onChange={(e) => {
                const nextCtx = Number(e.target.value);
                onUpdateModel(model.id, { contextOverride: nextCtx });
                patchLoadOverride({ contextLength: nextCtx });
              }}
              className="min-w-[80px] flex-1 accent-[var(--lc-accent)]"
            />
            <span className="shrink-0 font-medium text-[var(--lc-ink2)] tabular-nums">
              {formatNumber(effectiveLoad.contextLength)} /{' '}
              {formatNumber(model.contextLimit)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[12px]">
            <div className="flex items-center gap-2">
              <label
                htmlFor={`tpl-select-${model.id}`}
                className="w-[62px] shrink-0 font-medium text-[var(--lc-mute)]"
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
                className={COMPACT_SELECT_CLASS}
              >
                {CHAT_TEMPLATES.map((tpl) => (
                  <option key={tpl} value={tpl}>
                    {tpl}
                  </option>
                ))}
              </select>
            </div>

            {availableMmprojFiles.length > 0 && (
              <div className="flex min-w-[180px] flex-1 items-center gap-2">
                <label
                  htmlFor={`mmproj-select-${model.id}`}
                  className="shrink-0 font-medium text-[var(--lc-mute)]"
                >
                  Vision
                </label>
                <select
                  id={`mmproj-select-${model.id}`}
                  value={model.mmprojPath ?? ''}
                  onChange={(e) => {
                    const nextPath = e.target.value || undefined;
                    const matched = availableMmprojFiles.find((mm) => mm.path === nextPath);
                    onUpdateModel(model.id, {
                      mmprojPath: nextPath,
                      mmprojSizeBytes: nextPath ? matched?.sizeBytes : undefined,
                    });
                  }}
                  className="h-7 min-w-[140px] flex-1 rounded-[6px] border border-[var(--lc-line)] bg-[var(--lc-surface)] pr-6 pl-2 font-mono text-[11.5px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
                >
                  <option value="">None (Text-only)</option>
                  {availableMmprojFiles.map((mm) => (
                    <option key={mm.path} value={mm.path} title={mm.relativePath || mm.filename}>
                      {mm.filename || mm.relativePath}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div
            title={model.localFilePath || canonicalKey}
            className="truncate font-mono text-[11px] text-[var(--lc-mute)]"
          >
            {canonicalKey}
          </div>
        </div>
      </div>

      {/* Per-Model Load Settings (Remembered per canonical key) */}
      <div className="mt-4 border-t border-[var(--lc-line)]/70 pt-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11.5px] font-semibold tracking-wide text-[var(--lc-mute)] uppercase">
              Load Settings
            </span>
            {hasAnyLoadOverride && (
              <span className="rounded-[5px] bg-[var(--lc-accent)]/12 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--lc-accent)]">
                Remembered
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {runtimeDiffers && onReloadModel && (
              <button
                type="button"
                data-testid={`gguf-reload-apply-${model.id}`}
                onClick={onReloadModel}
                className="inline-flex h-6 items-center gap-1 rounded-[6px] bg-[var(--lc-accent)] px-2 text-[11.5px] font-semibold text-[var(--lc-accent-contrast)] transition-colors hover:bg-[var(--lc-accent-hover)]"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Reload to apply</span>
              </button>
            )}
            <button
              type="button"
              data-testid={`gguf-preset-q8-${model.id}`}
              onClick={handleApplyQ8Preset}
              disabled={!onUpdateLocalGgufSettings}
              className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2 text-[11.5px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)] disabled:opacity-50"
              title="Set K/V cache to q8_0 and Flash Attention to on for lower VRAM usage"
            >
              <span>q8_0 KV + FA On</span>
            </button>
            {suggestedFamily === 'dory' && (
              <button
                type="button"
                data-testid={`gguf-preset-dory-${model.id}`}
                onClick={handleApplyDoryPreset}
                disabled={!onUpdateLocalGgufSettings}
                className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2 text-[11.5px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)] disabled:opacity-50"
                title="Apply Dory 2.0 recommended flags (--no-context-shift and 2 recurrent loops)"
              >
                <span>Dory 2 loops</span>
              </button>
            )}
            {hasAnyLoadOverride && (
              <button
                type="button"
                data-testid={`gguf-reset-load-${model.id}`}
                onClick={handleResetLoadDefaults}
                className="inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-medium text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset to defaults</span>
              </button>
            )}
          </div>
        </div>

        {/* Row 1: Attention, KV Cache, GPU Layers */}
        <div className="mt-2.5 grid grid-cols-2 gap-2.5 text-[12px] sm:grid-cols-4">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--lc-mute)]">Flash Attention</span>
            <select
              data-testid={`gguf-fa-select-${model.id}`}
              value={modelOverride?.flashAttention ?? ''}
              disabled={!onUpdateLocalGgufSettings}
              onChange={(e) =>
                patchLoadOverride({
                  flashAttention: e.target.value
                    ? (e.target.value as GgufFlashAttentionMode)
                    : undefined,
                })
              }
              className={COMPACT_SELECT_CLASS}
            >
              <option value="">Default ({localGgufSettings?.flashAttention ?? 'auto'})</option>
              {FLASH_ATTENTION_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--lc-mute)]">KV Cache K</span>
            <select
              data-testid={`gguf-ctk-select-${model.id}`}
              value={modelOverride?.cacheTypeK ?? ''}
              disabled={!onUpdateLocalGgufSettings}
              onChange={(e) =>
                patchLoadOverride({
                  cacheTypeK: e.target.value ? (e.target.value as GgufKvCacheType) : undefined,
                })
              }
              className={COMPACT_SELECT_CLASS}
            >
              <option value="">Default ({localGgufSettings?.cacheTypeK ?? 'f16'})</option>
              {KV_CACHE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--lc-mute)]">KV Cache V</span>
            <select
              data-testid={`gguf-ctv-select-${model.id}`}
              value={modelOverride?.cacheTypeV ?? ''}
              disabled={!onUpdateLocalGgufSettings}
              onChange={(e) =>
                patchLoadOverride({
                  cacheTypeV: e.target.value ? (e.target.value as GgufKvCacheType) : undefined,
                })
              }
              className={COMPACT_SELECT_CLASS}
            >
              <option value="">Default ({localGgufSettings?.cacheTypeV ?? 'f16'})</option>
              {KV_CACHE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--lc-mute)]">GPU Layers</span>
            <div className="flex items-center gap-1">
              <select
                data-testid={`gguf-ngl-mode-${model.id}`}
                value={
                  modelOverride?.gpuLayers === undefined
                    ? 'default'
                    : modelOverride.gpuLayers === 'auto'
                      ? 'auto'
                      : 'fixed'
                }
                disabled={!onUpdateLocalGgufSettings}
                onChange={(e) => {
                  const mode = e.target.value;
                  if (mode === 'default') patchLoadOverride({ gpuLayers: undefined });
                  else if (mode === 'auto') patchLoadOverride({ gpuLayers: 'auto' });
                  else
                    patchLoadOverride({
                      gpuLayers:
                        typeof localGgufSettings?.gpuLayers === 'number'
                          ? localGgufSettings.gpuLayers
                          : 99,
                    });
                }}
                className={`${COMPACT_SELECT_CLASS} min-w-0 flex-1`}
              >
                <option value="default">
                  Default ({localGgufSettings?.gpuLayers ?? 'auto'})
                </option>
                <option value="auto">Auto</option>
                <option value="fixed">Fixed</option>
              </select>
              {typeof modelOverride?.gpuLayers === 'number' && (
                <input
                  type="number"
                  min={0}
                  max={999}
                  data-testid={`gguf-ngl-input-${model.id}`}
                  value={modelOverride.gpuLayers}
                  disabled={!onUpdateLocalGgufSettings}
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    patchLoadOverride({
                      gpuLayers: Number.isFinite(num)
                        ? Math.max(0, Math.min(999, Math.floor(num)))
                        : 0,
                    });
                  }}
                  aria-label="GPU layers count"
                  className={`${COMPACT_INPUT_CLASS} w-[56px] tabular-nums`}
                />
              )}
            </div>
          </label>
        </div>

        {flashForcedOn && (
          <p className="mt-1.5 text-[11px] text-[var(--lc-warn)]">
            Quantized V cache ({effectiveLoad.cacheTypeV}) requires Flash Attention —{' '}
            <code className="font-mono">--flash-attn on</code> will be applied automatically.
          </p>
        )}

        {/* Row 2: Threads, Batch, UBatch, Draft Model */}
        <div className="mt-2.5 grid grid-cols-3 gap-2.5 text-[12px] sm:grid-cols-6">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--lc-mute)]">Threads (-t)</span>
            <input
              type="number"
              min={1}
              max={256}
              data-testid={`gguf-threads-input-${model.id}`}
              value={modelOverride?.threads ?? ''}
              disabled={!onUpdateLocalGgufSettings}
              onChange={(e) => {
                const raw = e.target.value.trim();
                patchLoadOverride({
                  threads: raw === '' ? undefined : Math.max(1, Math.min(256, Math.floor(Number(raw) || 1))),
                });
              }}
              placeholder={localGgufSettings?.threads ? String(localGgufSettings.threads) : 'Auto'}
              className={`${COMPACT_INPUT_CLASS} tabular-nums`}
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--lc-mute)]">Batch (-b)</span>
            <input
              type="number"
              min={32}
              max={16384}
              data-testid={`gguf-batch-input-${model.id}`}
              value={modelOverride?.batchSize ?? ''}
              disabled={!onUpdateLocalGgufSettings}
              onChange={(e) => {
                const raw = e.target.value.trim();
                patchLoadOverride({
                  batchSize:
                    raw === '' ? undefined : Math.max(32, Math.min(16384, Math.floor(Number(raw) || 2048))),
                });
              }}
              placeholder={localGgufSettings?.batchSize ? String(localGgufSettings.batchSize) : '2048'}
              className={`${COMPACT_INPUT_CLASS} tabular-nums`}
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--lc-mute)]">UBatch (-ub)</span>
            <input
              type="number"
              min={32}
              max={8192}
              data-testid={`gguf-ubatch-input-${model.id}`}
              value={modelOverride?.ubatchSize ?? ''}
              disabled={!onUpdateLocalGgufSettings}
              onChange={(e) => {
                const raw = e.target.value.trim();
                patchLoadOverride({
                  ubatchSize:
                    raw === '' ? undefined : Math.max(32, Math.min(8192, Math.floor(Number(raw) || 512))),
                });
              }}
              placeholder={localGgufSettings?.ubatchSize ? String(localGgufSettings.ubatchSize) : '512'}
              className={`${COMPACT_INPUT_CLASS} tabular-nums`}
            />
          </label>

          <label className="col-span-3 flex flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--lc-mute)]">
              Draft Model (-md, optional speculative decoding)
            </span>
            <input
              type="text"
              data-testid={`gguf-draft-input-${model.id}`}
              value={modelOverride?.draftModelPath ?? ''}
              disabled={!onUpdateLocalGgufSettings}
              onChange={(e) =>
                patchLoadOverride({
                  draftModelPath: e.target.value.trim() ? e.target.value : undefined,
                })
              }
              placeholder="C:\path\to\draft-model.gguf"
              className={`${COMPACT_INPUT_CLASS} font-mono text-[11.5px]`}
            />
          </label>
        </div>

        {/* Row 3: Runtime binary override & Extra safe llama-server args */}
        <div className="mt-2.5 grid grid-cols-1 gap-2.5 text-[12px] sm:grid-cols-2">
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--lc-mute)]">
              Runtime binary
            </span>
            <div className="relative min-w-0">
              <select
                data-testid={`gguf-runtime-select-${model.id}`}
                value={modelOverride?.runtimePath ?? ''}
                disabled={!onUpdateLocalGgufSettings}
                onChange={(e) =>
                  patchLoadOverride({
                    runtimePath: e.target.value ? e.target.value : undefined,
                  })
                }
                className={`${COMPACT_SELECT_CLASS} w-full appearance-none truncate overflow-hidden whitespace-nowrap py-0 pr-7 pl-2 leading-[26px]`}
              >
                <option value="">
                  {autoMatchedCandidate
                    ? `Auto (${autoMatchedCandidate.runtimeLabel || autoMatchedCandidate.backendVariant})`
                    : 'Auto (default)'}
                </option>
                {hasSavedMissingRuntime && modelOverride?.runtimePath && (
                  <option value={modelOverride.runtimePath}>
                    Missing: {modelOverride.runtimePath.split(/[\\/]/).slice(-2).join('/')}
                  </option>
                )}
                {runtimeCandidates.map((c) => (
                  <option key={c.binaryPath} value={c.binaryPath}>
                    {c.runtimeLabel || `${c.backendVariant} · ${c.source}`}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 right-2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--lc-surf-mute)]"
              />
            </div>
          </label>

          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-[11px] font-medium text-[var(--lc-mute)]">
              Extra Args (allowlisted flags only; network/host/port flags rejected)
            </span>
            <input
              type="text"
              data-testid={`gguf-extra-args-input-${model.id}`}
              value={modelOverride?.extraArgs ?? ''}
              disabled={!onUpdateLocalGgufSettings}
              onChange={(e) =>
                patchLoadOverride({
                  extraArgs: e.target.value.trim() ? e.target.value : undefined,
                })
              }
              placeholder={localGgufSettings?.extraArgs || 'e.g. --mlock --no-context-shift'}
              className={`${COMPACT_INPUT_CLASS} font-mono text-[11.5px]`}
            />
          </label>
        </div>
        {!extraArgsValidation.ok && (
          <p
            role="alert"
            data-testid={`gguf-extra-args-error-${model.id}`}
            className="mt-1 text-[11px] text-[var(--lc-danger)]"
          >
            {extraArgsValidation.error}
          </p>
        )}

        {/* Pre-load VRAM Estimate */}
        <div
          data-testid={`gguf-vram-estimate-${model.id}`}
          className="mt-3 rounded-[8px] border border-[var(--lc-line)]/80 bg-[var(--lc-surface)]/75 px-3 py-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
              <span className="font-semibold text-[var(--lc-ink2)]">
                Est. VRAM: {formatBytes(vramEstimate.totalEstimatedBytes)}
                {gpuVram?.totalBytes ? ` / ${formatBytes(gpuVram.totalBytes)}` : ''}
              </span>
              {vramEstimate.pctOfTotal !== null && (
                <span className="text-[var(--lc-mute)]">({vramEstimate.pctOfTotal}%)</span>
              )}
              <span className={`font-medium ${fitColorClass}`}>· {fitLabel}</span>
            </div>
            {gpuVram && (
              <span className="text-[11px] text-[var(--lc-mute)] tabular-nums">
                {formatBytes(gpuVram.freeBytes)} free
                {gpuVram.gpuName ? ` · ${gpuVram.gpuName}` : ''}
              </span>
            )}
          </div>

          {vramEstimate.pctOfTotal !== null && (
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--lc-line)]/60">
              <div
                className={`h-full transition-all ${fitBarClass}`}
                style={{ width: `${Math.min(100, Math.max(2, vramEstimate.pctOfTotal))}%` }}
              />
            </div>
          )}

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--lc-mute)] tabular-nums">
            <span>Weights {formatBytes(vramEstimate.weightsBytes)}</span>
            <span>
              · KV {formatBytes(vramEstimate.kvCacheBytes)} ({effectiveLoad.cacheTypeK}/
              {effectiveLoad.cacheTypeV} @ {formatNumber(effectiveLoad.contextLength)})
            </span>
            {vramEstimate.mmprojBytes > 0 && (
              <span>· mmproj {formatBytes(vramEstimate.mmprojBytes)}</span>
            )}
            {vramEstimate.draftBytes > 0 && (
              <span>· Draft ~{formatBytes(vramEstimate.draftBytes)}</span>
            )}
            {vramEstimate.computeOverheadBytes > 0 && (
              <span>· Scratch {formatBytes(vramEstimate.computeOverheadBytes)}</span>
            )}
            {!vramEstimate.usedHeaderGeometry && (
              <span className="italic">(rescan for exact KV geometry)</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const ModelsView: React.FC<ModelsViewProps> = ({
  models,
  activeModelId,
  workerStatus,
  globalContextOverride,
  contextLimitMode = 'manual',
  lmStudioEndpoint,
  activeBackendType,
  localGgufSettings,
  onUpdateLocalGgufSettings,
  onScanLocalGgufFolder,
  localImageSettings,
  onUpdateLocalImageSettings,
  onBeforeLoadImageModel,
  onDiscoveredImageModelsChange,
  initialSectionTab,
  ggufRuntimeStatus = null,
  isScanningGguf = false,
  ggufScanNotice = null,
  availableMmprojFiles = [],
  gpuVram: gpuVramProp,
  modelDisplayAliases,
  modelIconOverrides,
  pinnedModels = [],
  onUpdateModelIdentity,
  onTogglePinModel,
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
  const [ggufSearchQuery, setGgufSearchQuery] = useState('');
  const [ggufFilter, setGgufFilter] = useState<GgufLibraryFilter>('all');

  const showNativeGgufSection = Boolean(onScanLocalGgufFolder || onUpdateLocalGgufSettings);
  const discoveredGgufModels = useMemo(
    () =>
      showNativeGgufSection
        ? models.filter((m) => m.backendType === 'lowcon_local' && Boolean(m.localFilePath))
        : [],
    [models, showNativeGgufSection],
  );
  const configuredServerModels = useMemo(
    () =>
      showNativeGgufSection
        ? models.filter((m) => !(m.backendType === 'lowcon_local' && Boolean(m.localFilePath)))
        : models,
    [models, showNativeGgufSection],
  );

  const [activeSectionTab, setActiveSectionTab] = useState<'gguf' | 'image' | 'servers'>(() => {
    if (initialSectionTab) return initialSectionTab;
    if (!showNativeGgufSection) return 'servers';
    if (
      activeBackendType === 'lowcon_local' ||
      discoveredGgufModels.length > 0 ||
      Boolean(localGgufSettings?.modelsDir?.trim())
    ) {
      return 'gguf';
    }
    return 'gguf';
  });

  useEffect(() => {
    if (initialSectionTab) {
      setActiveSectionTab(initialSectionTab);
    }
  }, [initialSectionTab]);

  const effectiveTab: 'gguf' | 'image' | 'servers' =
    !showNativeGgufSection && activeSectionTab === 'gguf' ? 'servers' : activeSectionTab;
  const [polledVram, setPolledVram] = useState<{
    totalBytes: number;
    freeBytes: number;
    gpuName?: string;
  } | null>(null);
  useEffect(() => {
    if (
      gpuVramProp !== undefined ||
      (effectiveTab !== 'gguf' && effectiveTab !== 'image') ||
      typeof fetch !== 'function'
    ) {
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const resp = await fetch('/api/system/metrics', { method: 'GET' });
        if (!resp.ok) return;
        const json = (await resp.json().catch(() => null)) as {
          ok?: boolean;
          metrics?: { vram?: { usedBytes: number; totalBytes: number; gpuName?: string } | null };
        } | null;
        const v = json?.metrics?.vram;
        if (!cancelled && v && v.totalBytes > 0) {
          setPolledVram({
            totalBytes: v.totalBytes,
            freeBytes: Math.max(0, v.totalBytes - v.usedBytes),
            gpuName: v.gpuName,
          });
        }
      } catch {
        // Metrics optional
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 8000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [effectiveTab, gpuVramProp]);
  const activeGpuVram = gpuVramProp !== undefined ? gpuVramProp : polledVram;

  const pinnedSet = useMemo(() => new Set(sanitizePinnedModels(pinnedModels)), [pinnedModels]);
  const visionCount = useMemo(
    () => discoveredGgufModels.filter((m) => Boolean(m.mmprojPath)).length,
    [discoveredGgufModels],
  );
  const pinnedGgufCount = useMemo(
    () =>
      discoveredGgufModels.filter(
        (m) => pinnedSet.has(getCanonicalModelKey(m)) || pinnedSet.has(m.id),
      ).length,
    [discoveredGgufModels, pinnedSet],
  );

  const filteredGgufModels = useMemo(
    () =>
      filterGgufModels(discoveredGgufModels, {
        query: ggufSearchQuery,
        filter: ggufFilter,
        aliases: modelDisplayAliases,
        pinnedModels,
      }),
    [discoveredGgufModels, ggufSearchQuery, ggufFilter, modelDisplayAliases, pinnedModels],
  );

  const loadedModelId =
    workerStatus.state === 'loaded' || workerStatus.state === 'generating'
      ? workerStatus.modelId
      : null;

  const workerResolvedModelName = useMemo(() => {
    if (
      workerStatus.state === 'loaded' ||
      workerStatus.state === 'generating' ||
      workerStatus.state === 'loading'
    ) {
      const matched = models.find((m) => m.id === workerStatus.modelId);
      if (matched) {
        return resolveProfileDisplayName(matched, modelDisplayAliases);
      }
      return workerStatus.modelName;
    }
    return '';
  }, [workerStatus, models, modelDisplayAliases]);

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

  const handleIdentityUpdate = (
    model: ModelProfile,
    patch: { alias?: string | null; iconOrigin?: ModelOrigin | null },
  ) => {
    const canonicalKey = getCanonicalModelKey(model);
    if (onUpdateModelIdentity) {
      onUpdateModelIdentity(canonicalKey, patch);
    } else if (patch.alias !== undefined) {
      const nextName =
        (typeof patch.alias === 'string' && patch.alias.trim()) ||
        getDefaultModelDisplayName(canonicalKey, model);
      onUpdateModel(model.id, { name: nextName });
    }
  };

  const addServerButton = (
    <button
      type="button"
      data-testid="add-server-toggle-btn"
      onClick={() => {
        if (showNativeGgufSection) {
          setActiveSectionTab('servers');
        }
        setShowAddForm((prev) => {
          const next = !prev;
          if (next) {
            setNewEndpoint(resolvedDefaultEndpoint);
            setEndpointError(null);
          }
          return next;
        });
      }}
      className="inline-flex h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[var(--lc-accent)] px-3 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] transition-colors hover:bg-[var(--lc-accent-hover)]"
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
        className="h-7 shrink-0 whitespace-nowrap rounded-[6px] bg-[var(--lc-accent)] px-2.5 text-[11.5px] font-semibold text-[var(--lc-accent-contrast)]"
      >
        Save
      </button>
      <button
        type="button"
        onClick={() => setRenamingId(null)}
        className="h-7 shrink-0 whitespace-nowrap rounded-[6px] border border-[var(--lc-line)] px-2 text-[11.5px] text-[var(--lc-mute)] hover:text-[var(--lc-ink)]"
      >
        Cancel
      </button>
    </form>
  );

  const renderServerInlineControls = (model: ModelProfile) => (
    <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2.5 text-[12px]">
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
        <div className="mx-auto max-w-[920px] pb-12">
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
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                data-testid="inspect-gguf-header-btn"
                onClick={() => fileInputRef.current?.click()}
                className={SECONDARY_BTN_CLASS}
              >
                <FileUp className="h-3.5 w-3.5" />
                <span>Inspect .gguf header...</span>
              </button>
              {hideTopHeader && addServerButton}
            </div>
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
                <span className="truncate font-medium text-[var(--lc-success)] tabular-nums">
                  Loaded — {workerResolvedModelName} ({formatNumber(workerStatus.contextLimit)} ctx)
                </span>
              )}
              {workerStatus.state === 'generating' && (
                <span className="truncate font-medium text-[var(--lc-accent)]">
                  Generating — {workerResolvedModelName}
                </span>
              )}
              {workerStatus.state === 'loading' && (
                <span className="truncate text-[var(--lc-ink2)]">
                  Loading {workerResolvedModelName}...
                </span>
              )}
              {workerStatus.state === 'unloaded' && (
                <span className="text-[var(--lc-mute)]">Idle — ready to load a model</span>
              )}
              {workerStatus.state === 'error' && (
                <span className="truncate font-medium text-[var(--lc-danger)]">
                  Error — {workerStatus.message}
                </span>
              )}
            </div>

            {loadedModelId && (
              <button
                type="button"
                onClick={onUnloadModel}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[12px] font-medium text-[var(--lc-mute)] transition-colors hover:text-[var(--lc-danger)]"
              >
                <Power className="h-3.5 w-3.5" />
                <span>Unload</span>
              </button>
            )}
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

          {/* Clean Section Tabs (Native GGUF Library vs Local Servers) */}
          {showNativeGgufSection && (
            <div
              role="tablist"
              aria-label="Server views"
              data-testid="servers-section-tabs"
              className="mt-4 flex items-center gap-6 border-b border-[var(--lc-line)]"
            >
              <button
                type="button"
                role="tab"
                data-testid="servers-tab-gguf"
                aria-selected={effectiveTab === 'gguf'}
                onClick={() => setActiveSectionTab('gguf')}
                className={`relative inline-flex items-center gap-2 whitespace-nowrap pb-2.5 text-[13px] font-medium transition-colors ${
                  effectiveTab === 'gguf'
                    ? 'text-[var(--lc-ink)]'
                    : 'text-[var(--lc-mute)] hover:text-[var(--lc-ink2)]'
                }`}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>Native GGUF Library</span>
                <span className="text-[11.5px] text-[var(--lc-mute)] tabular-nums">
                  {discoveredGgufModels.length}
                </span>
                {effectiveTab === 'gguf' && (
                  <span
                    aria-hidden="true"
                    className="absolute right-0 bottom-[-1px] left-0 h-[2px] rounded-full bg-[var(--lc-accent)]"
                  />
                )}
              </button>

              {onUpdateLocalImageSettings && (
                <button
                  type="button"
                  role="tab"
                  data-testid="servers-tab-image"
                  aria-selected={effectiveTab === 'image'}
                  onClick={() => setActiveSectionTab('image')}
                  className={`relative inline-flex items-center gap-2 whitespace-nowrap pb-2.5 text-[13px] font-medium transition-colors ${
                    effectiveTab === 'image'
                      ? 'text-[var(--lc-ink)]'
                      : 'text-[var(--lc-mute)] hover:text-[var(--lc-ink2)]'
                  }`}
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>Image Models</span>
                  {effectiveTab === 'image' && (
                    <span
                      aria-hidden="true"
                      className="absolute right-0 bottom-[-1px] left-0 h-[2px] rounded-full bg-[var(--lc-accent)]"
                    />
                  )}
                </button>
              )}

              <button
                type="button"
                role="tab"
                data-testid="servers-tab-endpoints"
                aria-selected={effectiveTab === 'servers'}
                onClick={() => setActiveSectionTab('servers')}
                className={`relative inline-flex items-center gap-2 whitespace-nowrap pb-2.5 text-[13px] font-medium transition-colors ${
                  effectiveTab === 'servers'
                    ? 'text-[var(--lc-ink)]'
                    : 'text-[var(--lc-mute)] hover:text-[var(--lc-ink2)]'
                }`}
              >
                <Server className="h-3.5 w-3.5" />
                <span>Local Servers</span>
                <span className="text-[11.5px] text-[var(--lc-mute)] tabular-nums">
                  {configuredServerModels.length}
                </span>
                {effectiveTab === 'servers' && (
                  <span
                    aria-hidden="true"
                    className="absolute right-0 bottom-[-1px] left-0 h-[2px] rounded-full bg-[var(--lc-accent)]"
                  />
                )}
              </button>
            </div>
          )}

          {/* Tab 1: Native GGUF Library */}
          {showNativeGgufSection && effectiveTab === 'gguf' && (
            <section data-testid="lowcon-gguf-folder-panel" className="pt-5">
              {/* Folder & Runtime Bar */}
              <div className="rounded-[10px] border border-[var(--lc-line)] bg-[var(--lc-panel)]/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[14px] font-semibold tracking-tight text-[var(--lc-ink)]">
                      Native GGUF Folder
                    </h2>
                    <p className="mt-0.5 text-[12px] text-[var(--lc-mute)]">
                      Scan local <code className="font-mono text-[11.5px]">.gguf</code> models and{' '}
                      <code className="font-mono text-[11.5px]">mmproj</code> vision files for native{' '}
                      <code className="font-mono text-[11.5px]">llama-server</code> inference.
                    </p>
                  </div>

                  <span
                    data-testid="gguf-runtime-badge"
                    title={
                      ggufRuntimeStatus?.candidates?.length
                        ? ggufRuntimeStatus.candidates
                            .map((c) => `${c.runtimeLabel || c.backendVariant} (${c.binaryPath})`)
                            .join('\n')
                        : undefined
                    }
                    className={`inline-flex items-center gap-1.5 text-[12px] font-medium ${
                      ggufRuntimeStatus?.runtimeFound
                        ? 'text-[var(--lc-success)]'
                        : 'text-[var(--lc-warn)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${
                        ggufRuntimeStatus?.runtimeFound
                          ? 'bg-[var(--lc-success)]'
                          : 'bg-[var(--lc-warn)]'
                      }`}
                    />
                    {ggufRuntimeStatus?.runtimeFound
                      ? `Runtime: ${
                          ggufRuntimeStatus.selectedRuntime?.runtimeLabel ||
                          ggufRuntimeStatus.selectedRuntime?.backendVariant ||
                          'Native'
                        }${
                          (ggufRuntimeStatus.candidates?.length ?? 0) > 1
                            ? ` · ${ggufRuntimeStatus.candidates.length} runtimes`
                            : ''
                        }${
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
                    className="inline-flex h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[var(--lc-accent)] px-3.5 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] transition-colors hover:bg-[var(--lc-accent-hover)] disabled:opacity-50"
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
              </div>

              {/* Discovered Models Toolbar & List */}
              {discoveredGgufModels.length > 0 ? (
                <div className="mt-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
                    <div className="relative min-w-[200px] flex-1 max-w-[360px]">
                      <Search
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--lc-mute)]"
                      />
                      <input
                        type="text"
                        data-testid="gguf-search-input"
                        value={ggufSearchQuery}
                        onChange={(e) => setGgufSearchQuery(e.target.value)}
                        placeholder="Filter models by name, quant, or path..."
                        aria-label="Filter discovered GGUF models"
                        className={`${INPUT_CLASS} w-full pr-7 pl-8`}
                      />
                      {ggufSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setGgufSearchQuery('')}
                          aria-label="Clear search"
                          className="absolute top-1/2 right-2 -translate-y-1/2 text-[var(--lc-mute)] hover:text-[var(--lc-ink)]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1 rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] p-0.5 text-[12px]">
                      {(
                        [
                          { id: 'all', label: 'All', count: discoveredGgufModels.length },
                          { id: 'vision', label: 'Vision', count: visionCount },
                          { id: 'pinned', label: 'Pinned', count: pinnedGgufCount },
                        ] as Array<{ id: GgufLibraryFilter; label: string; count: number }>
                      ).map((tab) => {
                        const selected = ggufFilter === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            data-testid={`gguf-filter-${tab.id}`}
                            onClick={() => setGgufFilter(tab.id)}
                            className={`inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2.5 font-medium transition-colors ${
                              selected
                                ? 'bg-[var(--lc-surf-hover)] text-[var(--lc-surf-ink)]'
                                : 'text-[var(--lc-surf-mute)] hover:text-[var(--lc-surf-ink)]'
                            }`}
                          >
                            <span>{tab.label}</span>
                            <span className="text-[11px] opacity-70 tabular-nums">{tab.count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {filteredGgufModels.length > 0 ? (
                    <div className="divide-y divide-[var(--lc-line)]/75 border-t border-[var(--lc-line)]">
                      {filteredGgufModels.map((model) => {
                        const canonicalKey = getCanonicalModelKey(model);
                        const displayName = resolveProfileDisplayName(model, modelDisplayAliases);
                        const defaultDisplayName = getDefaultModelDisplayName(canonicalKey, model);
                        const hasCustomAlias = hasCustomProfileAlias(model, modelDisplayAliases);
                        const { activeOrigin, autoOrigin, hasCustomIcon } =
                          resolveProfileIconOrigin(model, modelIconOverrides);
                        const isPinned = pinnedSet.has(canonicalKey) || pinnedSet.has(model.id);
                        const isLoadedInWorker = loadedModelId === model.id;
                        const isSelectedActive = activeModelId === model.id;
                        const isExpanded = Boolean(expandedGgufIds[model.id]);
                        const rowGlobalCtx = getActiveContextLimitOverride(
                          model,
                          {
                            contextLimitOverride: globalContextOverride,
                            contextLimitMode,
                            localGguf: localGgufSettings,
                          },
                          activeGpuVram?.totalBytes ?? null,
                        );
                        const effectiveCfg = resolveEffectiveGgufLoadSettings(
                          model,
                          localGgufSettings,
                          rowGlobalCtx,
                        );
                        const effectiveLimit = effectiveCfg.contextLength;

                        const metadataParts: string[] = [];
                        if (model.quantization && model.quantization !== 'Unknown') {
                          metadataParts.push(model.quantization);
                        }
                        metadataParts.push(`${formatNumber(effectiveLimit)} ctx`);
                        if (model.fileSizeBytes > 0) {
                          metadataParts.push(formatBytes(model.fileSizeBytes));
                        }
                        if (effectiveCfg.cacheTypeK !== 'f16' || effectiveCfg.cacheTypeV !== 'f16') {
                          metadataParts.push(`${effectiveCfg.cacheTypeK}/${effectiveCfg.cacheTypeV} KV`);
                        } else if (effectiveCfg.hasOverride) {
                          metadataParts.push('Custom load');
                        }

                        return (
                          <div
                            key={model.id}
                            data-testid={`model-card-${model.id}`}
                            className="py-3.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex min-w-0 flex-1 items-center gap-3">
                                <ModelIconPicker
                                  activeOrigin={activeOrigin}
                                  autoOrigin={autoOrigin}
                                  hasCustomIcon={hasCustomIcon}
                                  onSelect={(nextOrigin) =>
                                    handleIdentityUpdate(model, { iconOrigin: nextOrigin })
                                  }
                                  variant="compact"
                                  ariaLabel={`Change symbol for ${displayName}`}
                                  triggerTestId={`gguf-row-icon-${model.id}`}
                                  menuTestId={`gguf-row-icon-menu-${model.id}`}
                                  optionTestIdPrefix={`gguf-row-icon-option-${model.id}`}
                                />

                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                    <span
                                      data-testid={`gguf-display-name-${model.id}`}
                                      className="truncate text-[14px] font-semibold text-[var(--lc-ink)]"
                                    >
                                      {displayName}
                                    </span>

                                    {isLoadedInWorker && (
                                      <span
                                        data-testid="worker-loaded-badge"
                                        className="text-[11.5px] font-semibold text-[var(--lc-success)]"
                                      >
                                        · Loaded
                                      </span>
                                    )}
                                    {isSelectedActive && !isLoadedInWorker && (
                                      <span className="text-[11.5px] font-medium text-[var(--lc-accent)]">
                                        · Active
                                      </span>
                                    )}
                                  </div>

                                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--lc-mute)] tabular-nums">
                                    <span>{metadataParts.join(' · ')}</span>
                                    {model.mmprojPath && (
                                      <span
                                        data-testid="mmproj-paired-badge"
                                        title={`Vision projector: ${model.mmprojPath}`}
                                        className="inline-flex items-center gap-1 font-medium text-[var(--lc-accent)]"
                                      >
                                        <span className="text-[var(--lc-mute)]">·</span>
                                        <Eye className="h-3 w-3" />
                                        <span>Vision</span>
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-1.5">
                                {onTogglePinModel && (
                                  <button
                                    type="button"
                                    data-testid={`gguf-pin-btn-${model.id}`}
                                    onClick={() => onTogglePinModel(canonicalKey)}
                                    aria-pressed={isPinned}
                                    aria-label={isPinned ? `Unpin ${displayName}` : `Pin ${displayName}`}
                                    title={isPinned ? 'Unpin model' : 'Pin model to top'}
                                    className={`inline-flex h-7 w-7 items-center justify-center rounded-[6px] transition-colors ${
                                      isPinned
                                        ? 'bg-[var(--lc-accent)]/12 text-[var(--lc-accent)]'
                                        : 'text-[var(--lc-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]'
                                    }`}
                                  >
                                    <Pin className="h-3.5 w-3.5" />
                                  </button>
                                )}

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
                                    aria-label={`Unload ${displayName}`}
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
                                    aria-label={`Load ${displayName}`}
                                    className="inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-[6px] bg-[var(--lc-accent)] px-2.5 text-[12px] font-semibold text-[var(--lc-accent-contrast)] transition-colors hover:bg-[var(--lc-accent-hover)]"
                                  >
                                    Load
                                  </button>
                                )}

                                <button
                                  type="button"
                                  data-testid={`gguf-customize-btn-${model.id}`}
                                  onClick={() => toggleGgufExpanded(model.id)}
                                  aria-label={`Customize ${displayName}`}
                                  aria-expanded={isExpanded}
                                  title="Edit name, symbol, context, template, or vision projector"
                                  className={`${COMPACT_BTN_CLASS} ${
                                    isExpanded
                                      ? 'border-[var(--lc-accent)]/50 text-[var(--lc-ink)]'
                                      : ''
                                  }`}
                                >
                                  <SlidersHorizontal className="h-3 w-3" />
                                  <span>Customize</span>
                                  {isExpanded ? (
                                    <ChevronDown className="h-3 w-3" />
                                  ) : (
                                    <ChevronRight className="h-3 w-3" />
                                  )}
                                </button>

                                {models.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => onRemoveModel(model.id)}
                                    aria-label={`Remove ${displayName}`}
                                    title="Remove from list"
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-danger)]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {isExpanded && (
                              <GgufCustomizeDrawer
                                model={model}
                                canonicalKey={canonicalKey}
                                displayName={displayName}
                                defaultDisplayName={defaultDisplayName}
                                hasCustomAlias={hasCustomAlias}
                                activeOrigin={activeOrigin}
                                autoOrigin={autoOrigin}
                                hasCustomIcon={hasCustomIcon}
                                availableMmprojFiles={availableMmprojFiles}
                                globalContextOverride={rowGlobalCtx}
                                localGgufSettings={localGgufSettings}
                                onUpdateLocalGgufSettings={onUpdateLocalGgufSettings}
                                ggufRuntimeStatus={ggufRuntimeStatus}
                                isLoadedInWorker={isLoadedInWorker}
                                gpuVram={activeGpuVram}
                                onReloadModel={() => onLoadModel(model.id, { forceReload: true })}
                                onUpdateIdentity={(patch) => handleIdentityUpdate(model, patch)}
                                onUpdateModel={onUpdateModel}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="border-t border-[var(--lc-line)] py-10 text-center">
                      <p className="text-[13px] font-medium text-[var(--lc-ink2)]">
                        No matching GGUF models
                      </p>
                      <p className="mt-1 text-[12px] text-[var(--lc-mute)]">
                        Try clearing your search query or switching the filter tab.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setGgufSearchQuery('');
                          setGgufFilter('all');
                        }}
                        className={`${COMPACT_BTN_CLASS} mt-3`}
                      >
                        Clear filters
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div
                  data-testid="gguf-empty-state"
                  className="mt-5 rounded-[10px] border border-dashed border-[var(--lc-line)] px-6 py-10 text-center"
                >
                  <FolderOpen className="mx-auto h-6 w-6 text-[var(--lc-mute)]" />
                  <p className="mt-2.5 text-[13.5px] font-semibold text-[var(--lc-ink)]">
                    No local GGUF models scanned yet
                  </p>
                  <p className="mx-auto mt-1 max-w-[460px] text-[12.5px] leading-relaxed text-[var(--lc-mute)]">
                    Point to a folder containing <code className="font-mono text-[11.5px]">.gguf</code>{' '}
                    files above and click <strong className="font-medium text-[var(--lc-ink2)]">Scan</strong>.
                    Discovered models automatically pair with <code className="font-mono text-[11.5px]">mmproj</code>{' '}
                    vision files and sync custom names &amp; symbols with Settings.
                  </p>
                </div>
              )}
            </section>
          )}

          {/* Tab 2: Local Image Models */}
          {effectiveTab === 'image' && onUpdateLocalImageSettings && (
            <ImageModelsSection
              settings={localImageSettings ?? { enabled: false }}
              llmModelsDir={localGgufSettings?.modelsDir}
              gpuVram={activeGpuVram}
              onUpdateSettings={onUpdateLocalImageSettings}
              onBeforeLoadImageModel={onBeforeLoadImageModel}
              onDiscoveredModelsChange={onDiscoveredImageModelsChange}
            />
          )}

          {/* Tab 3: Local Servers */}
          {effectiveTab === 'servers' && (
            <section data-testid="local-servers-panel" className="pt-5">
              {/* Add Local Server Form */}
              {showAddForm && (
                <form
                  onSubmit={handleCreateCustomProfile}
                  className="mb-5 space-y-3 rounded-[10px] border border-[var(--lc-line)] bg-[var(--lc-panel)]/40 p-4"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="text-[14px] font-semibold text-[var(--lc-ink)]">
                      Add Local Server
                    </h2>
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
                        <p
                          role="alert"
                          className="mt-1 text-[11.5px] font-medium text-[var(--lc-danger)]"
                        >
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
                      className="h-[34px] shrink-0 whitespace-nowrap rounded-[8px] bg-[var(--lc-accent)] px-3.5 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                    >
                      Save Server
                    </button>
                  </div>
                </form>
              )}

              <div className="mb-3">
                <h2 className="text-[14.5px] font-semibold tracking-tight text-[var(--lc-ink)]">
                  Configured Servers
                </h2>
                <p className="mt-0.5 text-[12.5px] text-[var(--lc-mute)]">
                  Local loopback endpoints (LM Studio, Ollama, llama.cpp, KoboldCpp, Jan), context
                  caps, and chat template framing.
                </p>
              </div>

              <div className="divide-y divide-[var(--lc-line)] border-t border-[var(--lc-line)]">
                {configuredServerModels.map((model) => {
                  const isLoadedInWorker = loadedModelId === model.id;
                  const isSelectedActive = activeModelId === model.id;
                  const effectiveLimit = Math.min(
                    model.contextOverride ?? model.contextLimit,
                    getActiveContextLimitOverride(
                      model,
                      {
                        contextLimitOverride: globalContextOverride,
                        contextLimitMode,
                        localGguf: localGgufSettings,
                      },
                      activeGpuVram?.totalBytes ?? null,
                    ),
                  );
                  const providerMeta = getLocalProviderMeta(model.backendType);
                  const { activeOrigin } = resolveProfileIconOrigin(model, modelIconOverrides);

                  return (
                    <div key={model.id} data-testid={`model-card-${model.id}`} className="py-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)]">
                            <ModelOriginIcon origin={activeOrigin} size={16} />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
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
                                  className="text-[11.5px] font-semibold text-[var(--lc-success)]"
                                >
                                  · Loaded
                                </span>
                              )}
                              {isSelectedActive && !isLoadedInWorker && (
                                <span className="text-[11.5px] font-medium text-[var(--lc-accent)]">
                                  · Active
                                </span>
                              )}
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--lc-mute)] tabular-nums">
                              <span>{providerMeta.name}</span>
                              <span>·</span>
                              <span className="font-mono text-[11.5px]">
                                {model.localFilePath || model.filePath}
                              </span>
                              <span>·</span>
                              <span>{formatNumber(effectiveLimit)} ctx</span>
                              {model.quantization && model.quantization !== 'Server-managed' && (
                                <>
                                  <span>·</span>
                                  <span>{model.quantization}</span>
                                </>
                              )}
                              {model.mmprojPath && (
                                <span
                                  data-testid="mmproj-paired-badge"
                                  title={`Vision projector: ${model.mmprojPath}`}
                                  className="inline-flex items-center gap-1 font-medium text-[var(--lc-accent)]"
                                >
                                  <span className="text-[var(--lc-mute)]">·</span>
                                  <Eye className="h-3 w-3" />
                                  <span>Vision</span>
                                </span>
                              )}
                            </div>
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
                              className="inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-[6px] bg-[var(--lc-accent)] px-2.5 text-[12px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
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

                      {renderServerInlineControls(model)}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
