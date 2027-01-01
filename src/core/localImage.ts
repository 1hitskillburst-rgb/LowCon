import type {
  GeneratedImageArtifact,
  LocalImageModelOverride,
  LocalImageModelProfile,
  LocalImageSettings,
  ToolDefinition,
} from './types';

export const GENERATE_IMAGE_TOOL_NAME = 'generate_image';

export const IMAGE_SIZE_PRESETS: Array<{ label: string; width: number; height: number }> = [
  { label: '1024 × 1024 (Square)', width: 1024, height: 1024 },
  { label: '1024 × 768 (Landscape 4:3)', width: 1024, height: 768 },
  { label: '768 × 1024 (Portrait 3:4)', width: 768, height: 1024 },
  { label: '1280 × 720 (Wide 16:9)', width: 1280, height: 720 },
  { label: '720 × 1280 (Vertical 9:16)', width: 720, height: 1280 },
  { label: '768 × 768 (Fast)', width: 768, height: 768 },
  { label: '512 × 512 (Draft)', width: 512, height: 512 },
];

export interface CuratedHfImageRepo {
  id: string;
  label: string;
  description: string;
  recommendedRole: 'diffusion' | 'text_encoder' | 'vae' | 'checkpoint';
}

export const CURATED_HF_IMAGE_REPOS: CuratedHfImageRepo[] = [
  {
    id: 'unsloth/Qwen-Image-2.1-GGUF',
    label: 'Qwen-Image-2.1 (Unsloth GGUF)',
    description: 'Quantized DiT weights (Q4_K_M / Q5_K_M / Q6_K) plus VAE — great fit for 12 GB VRAM.',
    recommendedRole: 'diffusion',
  },
  {
    id: 'chatrlabs/Qwen-Image-2.1-Uncensored-Omni-Quantized',
    label: 'Qwen-Image-2.1 Uncensored Omni',
    description: 'Community quantized Qwen-Image-2.1 Omni GGUF release.',
    recommendedRole: 'diffusion',
  },
  {
    id: 'Qwen/Qwen3-VL-8B-Instruct-GGUF',
    label: 'Qwen3-VL-8B-Instruct (Text Encoder)',
    description: 'Required paired text encoder for Qwen-Image-2.1 (grab Q4_K_M; reusable for chat).',
    recommendedRole: 'text_encoder',
  },
];

export const GENERATE_IMAGE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: GENERATE_IMAGE_TOOL_NAME,
    description:
      'Generate a new local image OR edit an existing image using the configured on-device image model (stable-diffusion.cpp). Saves the PNG to Library > Images automatically and displays it inline in chat. IMPORTANT: Whenever the user attaches an image and asks to edit, modify, change (including outfits/clothing/hair/background), add to, remove from, or restyle it, ALWAYS set source_image to "latest_attached" and write an edit instruction that preserves the subject\'s face, hair, expression, pose, and background unless asked to change them. For editing the most recent generated image, set source_image to "latest_generated" or its img_... ID.',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description:
            'Detailed visual description for a new image, OR a targeted edit instruction when source_image is set (e.g. "Change his outfit to a black suit. Keep his face, hair, expression, pose, and background exactly the same.").',
        },
        source_image: {
          type: 'string',
          description: 'Optional image to edit: "latest_attached" (user-uploaded image in chat), "latest_generated", or a generated image ID (img_...).',
        },
        strength: {
          type: 'number',
          description: 'Optional edit strength from 0.05 to 1.0 when editing (lower keeps more of the original; default 0.75).',
        },
        negative_prompt: {
          type: 'string',
          description: 'Optional things to exclude (e.g., blurry, watermark, distorted).',
        },
        width: {
          type: 'integer',
          description: 'Image width in pixels (multiple of 64, 256–2048). Defaults to user setting.',
        },
        height: {
          type: 'integer',
          description: 'Image height in pixels (multiple of 64, 256–2048). Defaults to user setting.',
        },
        steps: {
          type: 'integer',
          description: 'Denoising steps (1–100). Optional; defaults to active model recommendation.',
        },
        cfg_scale: {
          type: 'number',
          description: 'Guidance scale (0–30). Optional; defaults to active model recommendation.',
        },
        seed: {
          type: 'integer',
          description: 'Optional seed (-1 for random).',
        },
      },
      required: ['prompt'],
    },
  },
};

export interface ParsedGenerateImageArgs {
  prompt: string;
  negativePrompt: string;
  sourceImage?: string;
  strength?: number;
  width?: number;
  height?: number;
  steps?: number;
  cfgScale?: number;
  seed?: number;
}

export function parseGenerateImageArgs(
  rawArgs: string,
): { ok: true; value: ParsedGenerateImageArgs } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArgs || '{}');
  } catch {
    return { ok: false, error: 'Invalid JSON arguments for generate_image.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'generate_image arguments must be a JSON object.' };
  }
  const obj = parsed as Record<string, unknown>;
  const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : '';
  if (!prompt) {
    return { ok: false, error: 'generate_image requires a non-empty prompt.' };
  }
  const snap64 = (v: unknown) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return undefined;
    return Math.min(2048, Math.max(256, Math.round(n / 64) * 64));
  };
  const width = obj.width !== undefined ? snap64(obj.width) : undefined;
  const height = obj.height !== undefined ? snap64(obj.height) : undefined;
  const steps =
    obj.steps !== undefined && Number.isFinite(Number(obj.steps))
      ? Math.min(100, Math.max(1, Math.round(Number(obj.steps))))
      : undefined;
  const cfgScale =
    obj.cfg_scale !== undefined && Number.isFinite(Number(obj.cfg_scale))
      ? Math.min(30, Math.max(0, Number(obj.cfg_scale)))
      : undefined;
  const seed =
    obj.seed !== undefined && Number.isFinite(Number(obj.seed))
      ? Math.round(Number(obj.seed))
      : undefined;
  const sourceImage =
    typeof obj.source_image === 'string' && obj.source_image.trim()
      ? obj.source_image.trim().slice(0, 128)
      : undefined;
  const strength =
    obj.strength !== undefined && Number.isFinite(Number(obj.strength))
      ? Math.min(1, Math.max(0.05, Number(obj.strength)))
      : undefined;

  return {
    ok: true,
    value: {
      prompt,
      negativePrompt: typeof obj.negative_prompt === 'string' ? obj.negative_prompt.trim() : '',
      ...(sourceImage ? { sourceImage } : {}),
      ...(strength !== undefined ? { strength } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(steps !== undefined ? { steps } : {}),
      ...(cfgScale !== undefined ? { cfgScale } : {}),
      ...(seed !== undefined ? { seed } : {}),
    },
  };
}

const IMAGE_EDIT_INTENT_RE =
  /\b(?:edit|modify|adjust|alter|change|replace|swap|remove|erase|delete|add|put|place|wear|recolor|relight|restyle|retouch|transform|convert|turn|make|dress|redress|re-?dress|give|switch|clothe|style|try|update)\b[\s\S]{0,60}\b(?:this|the|that|my|his|her|their|our|your|it|him|her|them|image|photo|picture|pic|screenshot|background|sky|hair|outfit|clothes|clothing|attire|apparel|wardrobe|shirt|t-?shirt|tee|sweater|hoodie|jacket|coat|blazer|vest|suit|tuxedo|dress|skirt|pants|jeans|shorts|blouse|uniform|costume|armor|tie|necktie|scarf|gloves|belt|shoes|boots|sneakers|glasses|sunglasses|hat|cap|beanie|lighting|color|colours?|style)\b/i;

const OUTFIT_EDIT_SHORTHAND_RE =
  /\b(?:new|different)\s+(?:outfit|clothes|clothing|attire|wardrobe)\b|\b(?:in|into)\s+(?:a|an|the|his|her|their)\s+(?:[\w-]+\s+){0,2}(?:suit|tuxedo|hoodie|sweater|jacket|coat|blazer|dress|uniform|costume|armor|outfit|shirt|t-?shirt|tee|clothes)\s+(?:instead|now)\b/i;

const IMAGE_EDIT_NEGATIVE_RE =
  /^\s*(?:describe|explain|what(?:'s| is|\b)|read|transcribe|summarize|ocr|count|identify|analyze|analyse)\b/i;

const NEW_IMAGE_EXCLUSION_RE =
  /\b(?:brand\s+new|completely\s+new|from\s+scratch|unrelated)\s+(?:image|photo|picture|pic)\b|\b(?:generate|create|draw|make)\s+a\s+new\s+(?:image|photo|picture|pic)\b/i;

export function hasExplicitImageEditIntent(userText: string): boolean {
  const clean = String(userText || '').trim();
  if (!clean) return false;
  if (IMAGE_EDIT_NEGATIVE_RE.test(clean) && !/\b(?:edit|modify|remove|add|replace|change|turn|dress|swap|switch)\b/i.test(clean)) {
    return false;
  }
  if (NEW_IMAGE_EXCLUSION_RE.test(clean)) {
    return false;
  }
  return IMAGE_EDIT_INTENT_RE.test(clean) || OUTFIT_EDIT_SHORTHAND_RE.test(clean);
}

/** Computes 64px-aligned edit dimensions matching the source aspect ratio near targetAreaPx. */
export function computeAspectMatchedDimensions(
  srcWidth?: number,
  srcHeight?: number,
  targetAreaPx = 1024 * 1024,
): { width: number; height: number } | null {
  const w = Number(srcWidth);
  const h = Number(srcHeight);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  const aspect = Math.min(4, Math.max(0.25, w / h));
  const rawW = Math.sqrt(targetAreaPx * aspect);
  const rawH = Math.sqrt(targetAreaPx / aspect);
  const snap = (n: number) => Math.min(1536, Math.max(256, Math.round(n / 64) * 64));
  return { width: snap(rawW), height: snap(rawH) };
}

export function createDefaultLocalImageSettings(): LocalImageSettings {
  return {
    enabled: false,
    sdServerPath: '',
    modelsDir: '',
    selectedModelId: '',
    defaultWidth: 1024,
    defaultHeight: 1024,
    defaultSteps: 20,
    defaultCfgScale: 4.0,
    diffusionFlashAttn: true,
    offloadTextEncoderToCpu: false,
    vaeTiling: true,
  };
}

function clampDim(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(2048, Math.max(256, Math.round(n / 64) * 64));
}

function sanitizeModelOverride(raw: unknown): LocalImageModelOverride | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const out: LocalImageModelOverride = {};
  if (typeof obj.textEncoderPath === 'string' && obj.textEncoderPath.trim()) {
    out.textEncoderPath = obj.textEncoderPath.trim().slice(0, 1024);
  }
  if (typeof obj.visionProjectorPath === 'string' && obj.visionProjectorPath.trim()) {
    out.visionProjectorPath = obj.visionProjectorPath.trim().slice(0, 1024);
  }
  if (typeof obj.vaePath === 'string' && obj.vaePath.trim()) {
    out.vaePath = obj.vaePath.trim().slice(0, 1024);
  }
  if (typeof obj.steps === 'number' && Number.isFinite(obj.steps) && obj.steps >= 1) {
    out.steps = Math.min(100, Math.max(1, Math.round(obj.steps)));
  }
  if (typeof obj.cfgScale === 'number' && Number.isFinite(obj.cfgScale) && obj.cfgScale >= 0) {
    out.cfgScale = Math.min(30, Math.max(0, Number(obj.cfgScale)));
  }
  if (typeof obj.sigmas === 'string' && obj.sigmas.trim()) {
    out.sigmas = obj.sigmas.trim().slice(0, 64);
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function sanitizeLocalImageSettings(raw?: Partial<LocalImageSettings>): LocalImageSettings {
  const defaults = createDefaultLocalImageSettings();
  if (!raw || typeof raw !== 'object') return defaults;
  const overrides: Record<string, LocalImageModelOverride> = {};
  if (raw.modelOverrides && typeof raw.modelOverrides === 'object') {
    for (const [k, v] of Object.entries(raw.modelOverrides)) {
      if (typeof k !== 'string' || !k.trim()) continue;
      const cleaned = sanitizeModelOverride(v);
      if (cleaned) overrides[k.trim().slice(0, 160)] = cleaned;
    }
  }
  return {
    enabled: raw.enabled === true,
    sdServerPath: typeof raw.sdServerPath === 'string' ? raw.sdServerPath.trim().slice(0, 1024) : '',
    modelsDir: typeof raw.modelsDir === 'string' ? raw.modelsDir.trim().slice(0, 1024) : '',
    selectedModelId:
      typeof raw.selectedModelId === 'string' ? raw.selectedModelId.trim().slice(0, 128) : '',
    defaultWidth: clampDim(raw.defaultWidth, 1024),
    defaultHeight: clampDim(raw.defaultHeight, 1024),
    defaultSteps:
      typeof raw.defaultSteps === 'number' && Number.isFinite(raw.defaultSteps)
        ? Math.min(100, Math.max(1, Math.round(raw.defaultSteps)))
        : 20,
    defaultCfgScale:
      typeof raw.defaultCfgScale === 'number' && Number.isFinite(raw.defaultCfgScale)
        ? Math.min(30, Math.max(0, Number(raw.defaultCfgScale)))
        : 4.0,
    diffusionFlashAttn: raw.diffusionFlashAttn !== false,
    offloadTextEncoderToCpu: raw.offloadTextEncoderToCpu === true,
    vaeTiling: raw.vaeTiling !== false,
    ...(typeof raw.threads === 'number' && Number.isInteger(raw.threads) && raw.threads > 0
      ? { threads: Math.min(128, Math.max(1, raw.threads)) }
      : {}),
    ...(Object.keys(overrides).length > 0 ? { modelOverrides: overrides } : {}),
  };
}

export interface AutoImageDefaultsResult {
  patch: Partial<LocalImageSettings>;
  summary: string;
}

const GIB = 1024 * 1024 * 1024;

export function resolveAutoImageDefaults(
  model?: LocalImageModelProfile | null,
  gpuVram?: { totalBytes: number; freeBytes?: number; gpuName?: string } | null,
): AutoImageDefaultsResult {
  const totalVram = gpuVram?.totalBytes && gpuVram.totalBytes > 0 ? gpuVram.totalBytes : 0;
  const isSmallVram = totalVram > 0 && totalVram < 6.5 * GIB;
  const isMidVram = totalVram > 0 && totalVram <= 8.5 * GIB;
  const isHeavyModel =
    totalVram > 0 && Boolean(model?.sizeBytes) && (model?.sizeBytes ?? 0) >= totalVram * 0.65;

  const defaultWidth = isSmallVram ? 768 : 1024;
  const defaultHeight = isSmallVram ? 768 : 1024;
  const defaultSteps = model ? model.defaultSteps : 20;
  const defaultCfgScale = model ? model.defaultCfgScale : 4.0;
  const diffusionFlashAttn = true;
  const vaeTiling = true;
  const offloadTextEncoderToCpu = isSmallVram || isMidVram || isHeavyModel;

  const parts = [
    `${defaultWidth}×${defaultHeight}`,
    `${defaultSteps} steps`,
    `CFG ${defaultCfgScale}`,
    'Flash Attn on',
    'VAE tiling on',
    ...(offloadTextEncoderToCpu ? ['CPU offload on'] : []),
  ];
  const targetLabel = model ? ` for ${model.name}` : '';
  const vramNote =
    offloadTextEncoderToCpu && totalVram > 0
      ? ` (tuned for ${(totalVram / GIB).toFixed(1)} GB VRAM)`
      : '';

  return {
    patch: {
      defaultWidth,
      defaultHeight,
      defaultSteps,
      defaultCfgScale,
      diffusionFlashAttn,
      vaeTiling,
      offloadTextEncoderToCpu,
    },
    summary: `Auto-set defaults${targetLabel}: ${parts.join(', ')}${vramNote}.`,
  };
}

export function resolveEffectiveImageModelConfig(
  model: LocalImageModelProfile,
  settings?: LocalImageSettings,
) {
  const ov = settings?.modelOverrides?.[model.id];
  const useModelDefaults = Boolean(model.isTurbo || model.isDistilled);
  return {
    modelId: model.id,
    modelName: model.name,
    modelPath: model.filePath,
    kind: model.kind,
    textEncoderPath: ov?.textEncoderPath || model.textEncoderPath || '',
    visionProjectorPath: ov?.visionProjectorPath || model.visionProjectorPath || '',
    vaePath: ov?.vaePath || model.vaePath || '',
    steps: ov?.steps ?? (useModelDefaults ? model.defaultSteps : settings?.defaultSteps ?? model.defaultSteps),
    cfgScale:
      ov?.cfgScale ?? (useModelDefaults ? model.defaultCfgScale : settings?.defaultCfgScale ?? model.defaultCfgScale),
    sigmas: ov?.sigmas ?? model.defaultSigmas ?? '',
    diffusionFlashAttn: settings?.diffusionFlashAttn !== false,
    offloadTextEncoderToCpu: settings?.offloadTextEncoderToCpu === true,
    vaeTiling: settings?.vaeTiling !== false,
    threads: settings?.threads,
    sdServerPath: settings?.sdServerPath,
  };
}

// --- API response types & helpers ---

export interface LocalImageInstallState {
  status: 'idle' | 'installing' | 'done' | 'error';
  phase: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  currentFile: string;
  error: string;
  installedPath: string;
  backendVariant: string;
}

export interface LocalImageRuntimeStatus {
  status: 'idle' | 'loading' | 'ready' | 'error';
  pid: number | null;
  port: number | null;
  endpoint: string;
  modelId: string;
  modelName: string;
  modelPath: string;
  kind: 'diffusion' | 'checkpoint';
  textEncoderPath?: string;
  visionProjectorPath?: string;
  vaePath?: string;
  backendVariant: string;
  lastError?: string;
  logs: string[];
  runtimeFound: boolean;
  binaryPath?: string;
  runtimeSource?: string;
  defaultInstallDir: string;
  defaultModelsDir: string;
  installState: LocalImageInstallState;
  curatedRepos: CuratedHfImageRepo[];
}

export interface LocalImageAuxFile {
  path: string;
  relativePath: string;
  filename: string;
  sizeBytes: number;
  source?: 'image_dir' | 'llm_dir';
}

export interface LocalImageScanResult {
  ok: boolean;
  modelsDir: string;
  modelsDirExists: boolean;
  models: LocalImageModelProfile[];
  textEncoders: LocalImageAuxFile[];
  visionProjectors?: LocalImageAuxFile[];
  vaes: LocalImageAuxFile[];
  defaultModelsDir: string;
  error?: string;
}

export interface HfRepoFile {
  path: string;
  filename: string;
  sizeBytes: number;
  role: 'diffusion' | 'text_encoder' | 'vae' | 'checkpoint';
}

export interface HfDownloadStatus {
  status: 'idle' | 'downloading' | 'done' | 'error' | 'cancelled';
  repoId: string;
  currentFile: string;
  completedFiles: string[];
  totalFiles: number;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  error: string;
  targetDir: string;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, init);
  const data = (await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }))) as T;
  return data;
}

export async function fetchLocalImageRuntime(
  customPath?: string,
): Promise<LocalImageRuntimeStatus & { ok: boolean }> {
  const q = customPath?.trim() ? `?customPath=${encodeURIComponent(customPath.trim())}` : '';
  return fetchJson(`/api/local-image/runtime${q}`);
}

export async function installLocalImageRuntimeApi(): Promise<{
  ok: boolean;
  started?: boolean;
  alreadyRunning?: boolean;
  installState?: LocalImageInstallState;
  error?: string;
}> {
  return fetchJson('/api/local-image/runtime/install', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
}

export async function scanLocalImageModelsApi(params: {
  imageModelsDir?: string;
  llmModelsDir?: string;
}): Promise<LocalImageScanResult> {
  return fetchJson('/api/local-image/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function loadLocalImageModelApi(params: {
  sdServerPath?: string;
  modelId?: string;
  modelName?: string;
  modelPath: string;
  kind: 'diffusion' | 'checkpoint';
  textEncoderPath?: string;
  visionProjectorPath?: string;
  vaePath?: string;
  diffusionFlashAttn?: boolean;
  offloadTextEncoderToCpu?: boolean;
  vaeTiling?: boolean;
  threads?: number;
  forceReload?: boolean;
}): Promise<{ ok: boolean; reloaded?: boolean; endpoint?: string; error?: string }> {
  return fetchJson('/api/local-image/load', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function unloadLocalImageModelApi(): Promise<{ ok: boolean; status?: string }> {
  return fetchJson('/api/local-image/unload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
}

export async function generateLocalImageApi(params: {
  accountId: string;
  prompt: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  steps?: number;
  cfgScale?: number;
  seed?: number;
  sigmas?: string;
  sourceImageDataUrl?: string;
  sourceImageId?: string;
  strength?: number;
  sessionId?: string;
  messageId?: string;
  sdServerPath?: string;
  modelId?: string;
  modelName?: string;
  modelPath: string;
  kind: 'diffusion' | 'checkpoint';
  textEncoderPath?: string;
  visionProjectorPath?: string;
  vaePath?: string;
  diffusionFlashAttn?: boolean;
  offloadTextEncoderToCpu?: boolean;
  vaeTiling?: boolean;
  threads?: number;
  signal?: AbortSignal;
}): Promise<{
  ok: boolean;
  reloaded?: boolean;
  image?: GeneratedImageArtifact;
  editMethod?: 'edits' | 'img2img';
  editFallbackWarning?: string;
  error?: string;
}> {
  const { signal, ...body } = params;
  return fetchJson('/api/local-image/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
}

export async function fetchGeneratedImageLibraryApi(
  accountId: string,
): Promise<{ ok: boolean; images: GeneratedImageArtifact[] }> {
  return fetchJson(`/api/local-image/library?account=${encodeURIComponent(accountId)}`);
}

export async function deleteGeneratedImageApi(
  accountId: string,
  imageId: string,
): Promise<{ ok: boolean; deletedId?: string; error?: string }> {
  return fetchJson(
    `/api/local-image/file/${encodeURIComponent(imageId)}?account=${encodeURIComponent(accountId)}`,
    { method: 'DELETE' },
  );
}

export async function saveGeneratedImageToProjectApi(params: {
  accountId: string;
  imageId: string;
  projectRootDir: string;
  relativePath?: string;
}): Promise<{ ok: boolean; path?: string; relativePath?: string; sizeBytes?: number; error?: string }> {
  return fetchJson('/api/local-image/save-to-project', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function inspectHfImageRepoApi(
  repoId: string,
): Promise<{ ok: boolean; repoId?: string; files?: HfRepoFile[]; error?: string }> {
  return fetchJson('/api/local-image/hf/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repoId }),
  });
}

export async function startHfImageDownloadApi(params: {
  repoId: string;
  files: Array<{ path: string; sizeBytes?: number }>;
  targetDir?: string;
}): Promise<{ ok: boolean; error?: string } & Partial<HfDownloadStatus>> {
  return fetchJson('/api/local-image/hf/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export async function fetchHfImageDownloadStatusApi(): Promise<HfDownloadStatus & { ok: boolean }> {
  return fetchJson('/api/local-image/hf/status');
}

export async function cancelHfImageDownloadApi(): Promise<{ ok: boolean }> {
  return fetchJson('/api/local-image/hf/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
}
