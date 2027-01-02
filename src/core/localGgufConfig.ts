import { getCanonicalModelKey } from './ggufModelSync';
import type {
  GgufFlashAttentionMode,
  GgufKvCacheType,
  GgufKvGeometry,
  GgufRuntimeFamily,
  GpuLayersSetting,
  LocalGgufModelLoadSettings,
  LocalGgufSettings,
  ModelProfile,
} from './types';

export function suggestGgufRuntimeFamily(
  model: Pick<ModelProfile, 'id' | 'name' | 'localFilePath' | 'quantization' | 'architecture'>,
): GgufRuntimeFamily {
  const haystack = `${model.localFilePath ?? ''} ${model.name ?? ''} ${model.quantization ?? ''} ${model.architecture ?? ''} ${model.id ?? ''}`.toLowerCase();
  if (/\bdory(?:[-_\s]*2(?:\.0)?)?\b/.test(haystack)) return 'dory';
  if (/ptq1[_-]?[0g]|ptq1g|pq2[_-]?0|\bbonsai\b|loyal[-_\s]*6gb[-_\s]*ptq1|loyal[-_\s]*puli.*ptq1/.test(haystack)) {
    return 'prism';
  }
  if (/\bloyal[-_\s]*6gb\b|\btq1[_-]?[0g]\b/.test(haystack)) return 'loyal';
  return 'standard';
}

export const FLASH_ATTENTION_MODES: readonly GgufFlashAttentionMode[] = ['auto', 'on', 'off'];
export const KV_CACHE_TYPES: readonly GgufKvCacheType[] = ['f16', 'q8_0', 'q4_0'];

export const MAX_EXTRA_ARGS_LEN = 512;
export const MAX_EXTRA_ARGS_TOKENS = 32;

const ALLOWED_BOOL_FLAGS = new Set([
  '--mlock',
  '--no-mmap',
  '--mmap',
  '--no-kv-offload',
  '-nkvo',
  '--kv-offload',
  '--no-warmup',
  '--no-context-shift',
  '--context-shift',
  '--cont-batching',
  '--no-cont-batching',
  '--perf',
  '--no-perf',
  '--kv-unified',
  '--no-kv-unified',
  '-kvu',
  '--swa-full',
  '--no-swa-full',
  '--no-host',
  '--direct-io',
  '--no-direct-io',
  '--cpu-strict',
  '--verbose',
  '-v',
  '--log-disable',
  '--no-op-offload',
  '--op-offload',
  '--no-spec-draft-backend-sampling',
  '--spec-draft-backend-sampling',
  '--spec-default',
  '--no-escape',
  '--escape',
  '--no-repack',
  '--repack',
  '--special',
  '-sp',
  '--cpu-moe',
  '-cmoe',
  '--moe-cache-fit',
  '--check-tensors',
]);

const ALLOWED_VALUE_FLAGS = new Set([
  '-tb',
  '--threads-batch',
  '-cram',
  '--cache-ram',
  '--rope-scaling',
  '--rope-scale',
  '--rope-freq-base',
  '--rope-freq-scale',
  '--yarn-orig-ctx',
  '--yarn-ext-factor',
  '--yarn-attn-factor',
  '--yarn-beta-slow',
  '--yarn-beta-fast',
  '--grp-attn-n',
  '--grp-attn-w',
  '--n-keep',
  '--keep',
  '--split-mode',
  '-sm',
  '--main-gpu',
  '-mg',
  '--tensor-split',
  '-ts',
  '--n-cpu-moe',
  '-ncmoe',
  '--n-cpu-ffn',
  '-ncffn',
  '--moe-cache-mib',
  '--moe-cache-host-mib',
  '--moe-cache-cpu-share',
  '--load-mode',
  '-lm',
  '--lazy-mode',
  '-lzm',
  '--ple',
  '--shard',
  '--fit',
  '-fit',
  '--fit-target',
  '-fitt',
  '--fit-ctx',
  '-fitc',
  '--fit-device-limit',
  '--fit-unified-limit',
  '--defrag-thold',
  '-dt',
  '--cache-reuse',
  '--seed',
  '-s',
  '--numa',
  '--prio',
  '--poll',
  '--cpu-mask',
  '-C',
  '--cpu-range',
  '-Cr',
  '--spec-type',
  '--spec-draft-n-max',
  '--spec-draft-n-min',
  '--spec-draft-ngl',
  '-ngld',
  '--n-gpu-layers-draft',
  '--gpu-layers-draft',
  '--spec-draft-type-k',
  '-ctkd',
  '--cache-type-k-draft',
  '--spec-draft-type-v',
  '-ctvd',
  '--cache-type-v-draft',
  '--spec-draft-p-min',
  '--draft-p-min',
  '--spec-draft-threads',
  '-td',
  '--threads-draft',
  '--spec-draft-threads-batch',
  '-tbd',
  '--threads-batch-draft',
  '--spec-draft-n-ubatch',
  '--spec-ngram-mod-n-min',
  '--spec-ngram-mod-n-max',
  '--spec-ngram-mod-n-match',
  '--spec-ngram-simple-size-n',
  '--spec-ngram-simple-size-m',
  '--spec-ngram-simple-min-hits',
  '--override-kv',
  '--override-tensor',
  '-ot',
  '--reasoning-format',
  '--reasoning-budget',
  '--reasoning',
  '--chat-template-kwargs',
]);

const FORBIDDEN_FLAG_HINT_RE =
  /^(?:--host|-H|--port|-p|--path|--public|--api-key|--api-key-file|--ssl-key-file|--ssl-cert-file|--webui|--webui-config|--webui-config-file|--webui-mcp-proxy|--cors|--cors-allow-origin|--proxy|--hf-repo|-hf|--hf-file|-hff|--hf-token|-hft|--model-url|-mu|--log-file|--slot-save-path|--alias|-a)$/i;

export function isValidFlashAttentionMode(val: unknown): val is GgufFlashAttentionMode {
  return val === 'auto' || val === 'on' || val === 'off';
}

export function isValidKvCacheType(val: unknown): val is GgufKvCacheType {
  return val === 'f16' || val === 'q8_0' || val === 'q4_0';
}

export function isEffectiveFlashAttentionForcedOn(
  flashAttention: GgufFlashAttentionMode,
  cacheTypeV: GgufKvCacheType,
): boolean {
  return cacheTypeV !== 'f16' && flashAttention !== 'on';
}

export function resolveEffectiveFlashAttention(
  flashAttention: GgufFlashAttentionMode,
  cacheTypeV: GgufKvCacheType,
): GgufFlashAttentionMode {
  return cacheTypeV !== 'f16' ? 'on' : flashAttention;
}

export function sanitizeIntRange(val: unknown, min: number, max: number): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  return Math.max(min, Math.min(max, Math.floor(val)));
}

export function sanitizeGpuLayersSetting(val: unknown): GpuLayersSetting | undefined {
  if (val === 'auto') return 'auto';
  return sanitizeIntRange(val, 0, 999);
}

export function sanitizeModelLoadOverridesEntry(
  raw: unknown,
): LocalGgufModelLoadSettings | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const out: LocalGgufModelLoadSettings = {};

  if (isValidFlashAttentionMode(rec.flashAttention)) {
    out.flashAttention = rec.flashAttention;
  }
  if (isValidKvCacheType(rec.cacheTypeK)) {
    out.cacheTypeK = rec.cacheTypeK;
  }
  if (isValidKvCacheType(rec.cacheTypeV)) {
    out.cacheTypeV = rec.cacheTypeV;
  }
  const ctx = sanitizeIntRange(rec.contextLength, 256, 131072);
  if (ctx !== undefined) {
    out.contextLength = ctx;
  }
  const gpuLayers = sanitizeGpuLayersSetting(rec.gpuLayers);
  if (gpuLayers !== undefined) {
    out.gpuLayers = gpuLayers;
  }
  const threads = sanitizeIntRange(rec.threads, 1, 256);
  if (threads !== undefined) {
    out.threads = threads;
  }
  const batchSize = sanitizeIntRange(rec.batchSize, 32, 16384);
  if (batchSize !== undefined) {
    out.batchSize = batchSize;
  }
  const ubatchSize = sanitizeIntRange(rec.ubatchSize, 32, 8192);
  if (ubatchSize !== undefined) {
    out.ubatchSize = ubatchSize;
  }
  if (typeof rec.draftModelPath === 'string') {
    const trimmed = rec.draftModelPath.replace(/\0/g, '').trim().slice(0, 1024);
    if (trimmed) out.draftModelPath = trimmed;
  }
  if (typeof rec.runtimePath === 'string') {
    const trimmed = rec.runtimePath.replace(/\0/g, '').trim().slice(0, 1024);
    if (trimmed) out.runtimePath = trimmed;
  }
  if (typeof rec.extraArgs === 'string') {
    const trimmed = rec.extraArgs.replace(/\0/g, '').trim().slice(0, MAX_EXTRA_ARGS_LEN);
    if (trimmed) out.extraArgs = trimmed;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export function sanitizeModelLoadOverridesMap(
  raw: unknown,
): Record<string, LocalGgufModelLoadSettings> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, LocalGgufModelLoadSettings> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const canonical = getCanonicalModelKey(k);
    if (!canonical) continue;
    const cleaned = sanitizeModelLoadOverridesEntry(v);
    if (cleaned) {
      out[canonical] = cleaned;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function sanitizeLocalGgufSettings(raw?: Partial<LocalGgufSettings>): LocalGgufSettings {
  const modelsDir = typeof raw?.modelsDir === 'string' ? raw.modelsDir.trim() : '';
  const llamaServerPath =
    typeof raw?.llamaServerPath === 'string' ? raw.llamaServerPath.trim() : '';
  const gpuLayers = sanitizeIntRange(raw?.gpuLayers, 0, 999);
  const flashAttention = isValidFlashAttentionMode(raw?.flashAttention)
    ? raw.flashAttention
    : undefined;
  const cacheTypeK = isValidKvCacheType(raw?.cacheTypeK) ? raw.cacheTypeK : undefined;
  const cacheTypeV = isValidKvCacheType(raw?.cacheTypeV) ? raw.cacheTypeV : undefined;
  const threads = sanitizeIntRange(raw?.threads, 1, 256);
  const batchSize = sanitizeIntRange(raw?.batchSize, 32, 16384);
  const ubatchSize = sanitizeIntRange(raw?.ubatchSize, 32, 8192);
  const extraArgs =
    typeof raw?.extraArgs === 'string'
      ? raw.extraArgs.replace(/\0/g, '').trim().slice(0, MAX_EXTRA_ARGS_LEN)
      : '';
  const modelLoadOverrides = sanitizeModelLoadOverridesMap(raw?.modelLoadOverrides);

  return {
    modelsDir,
    llamaServerPath,
    ...(gpuLayers !== undefined ? { gpuLayers } : {}),
    ...(flashAttention !== undefined ? { flashAttention } : {}),
    ...(cacheTypeK !== undefined ? { cacheTypeK } : {}),
    ...(cacheTypeV !== undefined ? { cacheTypeV } : {}),
    ...(threads !== undefined ? { threads } : {}),
    ...(batchSize !== undefined ? { batchSize } : {}),
    ...(ubatchSize !== undefined ? { ubatchSize } : {}),
    ...(extraArgs ? { extraArgs } : {}),
    ...(modelLoadOverrides ? { modelLoadOverrides } : {}),
  };
}

export interface EffectiveGgufLoadSettings {
  flashAttention: GgufFlashAttentionMode;
  effectiveFlashAttention: GgufFlashAttentionMode;
  cacheTypeK: GgufKvCacheType;
  cacheTypeV: GgufKvCacheType;
  contextLength: number;
  gpuLayers: GpuLayersSetting;
  threads?: number;
  batchSize?: number;
  ubatchSize?: number;
  draftModelPath?: string;
  runtimePath?: string;
  extraArgs?: string;
  hasOverride: boolean;
}

export function getModelLoadOverride(
  profileOrKey: Pick<ModelProfile, 'id' | 'backendType'> | string,
  localGguf?: LocalGgufSettings,
): LocalGgufModelLoadSettings | undefined {
  const key = getCanonicalModelKey(profileOrKey);
  if (!key || !localGguf?.modelLoadOverrides) return undefined;
  return localGguf.modelLoadOverrides[key];
}

export function resolveEffectiveGgufLoadSettings(
  model: Pick<ModelProfile, 'id' | 'backendType' | 'contextLimit' | 'contextOverride'>,
  localGguf: LocalGgufSettings | undefined,
  globalContextOverride: number,
): EffectiveGgufLoadSettings {
  const override = getModelLoadOverride(model, localGguf);
  const flashAttention: GgufFlashAttentionMode =
    override?.flashAttention ?? localGguf?.flashAttention ?? 'auto';
  const cacheTypeK: GgufKvCacheType = override?.cacheTypeK ?? localGguf?.cacheTypeK ?? 'f16';
  const cacheTypeV: GgufKvCacheType = override?.cacheTypeV ?? localGguf?.cacheTypeV ?? 'f16';
  const effectiveFlashAttention = resolveEffectiveFlashAttention(flashAttention, cacheTypeV);

  const baseMaxCtx = model.contextLimit || 131072;
  const effectiveGlobalCap = globalContextOverride > 0 ? globalContextOverride : baseMaxCtx;
  const contextLength = override?.contextLength
    ? Math.max(256, Math.min(baseMaxCtx, override.contextLength))
    : model.contextOverride
      ? Math.max(256, Math.min(baseMaxCtx, Math.min(model.contextOverride, effectiveGlobalCap)))
      : Math.max(256, Math.min(baseMaxCtx, effectiveGlobalCap));

  const gpuLayers: GpuLayersSetting =
    override?.gpuLayers !== undefined
      ? override.gpuLayers
      : localGguf?.gpuLayers !== undefined
        ? localGguf.gpuLayers
        : 'auto';
  const threads = override?.threads ?? localGguf?.threads;
  const batchSize = override?.batchSize ?? localGguf?.batchSize;
  const ubatchSize = override?.ubatchSize ?? localGguf?.ubatchSize;
  const draftModelPath = override?.draftModelPath || undefined;
  const runtimePath = override?.runtimePath || undefined;
  const extraArgs =
    override?.extraArgs !== undefined ? override.extraArgs || undefined : localGguf?.extraArgs || undefined;

  const hasOverride = Boolean(
    override &&
      Object.values(override).some((v) => v !== undefined && v !== ''),
  );

  return {
    flashAttention,
    effectiveFlashAttention,
    cacheTypeK,
    cacheTypeV,
    contextLength,
    gpuLayers,
    ...(threads !== undefined ? { threads } : {}),
    ...(batchSize !== undefined ? { batchSize } : {}),
    ...(ubatchSize !== undefined ? { ubatchSize } : {}),
    ...(draftModelPath ? { draftModelPath } : {}),
    ...(runtimePath ? { runtimePath } : {}),
    ...(extraArgs ? { extraArgs } : {}),
    hasOverride,
  };
}

export function validateExtraArgsClient(
  raw: string | undefined,
): { ok: true; tokens: string[] } | { ok: false; error: string } {
  const input = typeof raw === 'string' ? raw.trim() : '';
  if (!input) return { ok: true, tokens: [] };
  if (input.length > MAX_EXTRA_ARGS_LEN) {
    return { ok: false, error: `Extra args exceeds ${MAX_EXTRA_ARGS_LEN} characters.` };
  }
  if (/[\0\r\n;|&<>`]|[$][(]/.test(input)) {
    return { ok: false, error: 'Shell metacharacters (;, |, &, <, >, `, $(), newlines) are not allowed.' };
  }

  const tokens: string[] = [];
  let i = 0;
  while (i < input.length) {
    while (i < input.length && /\s/.test(input[i])) i += 1;
    if (i >= input.length) break;
    let tok = '';
    let quote: string | null = null;
    while (i < input.length) {
      const ch = input[i];
      if (quote) {
        if (ch === quote) {
          quote = null;
          i += 1;
        } else {
          tok += ch;
          i += 1;
        }
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        i += 1;
      } else if (/\s/.test(ch)) {
        break;
      } else {
        tok += ch;
        i += 1;
      }
    }
    if (quote) {
      return { ok: false, error: 'Unclosed quote in extra args.' };
    }
    if (tok) tokens.push(tok);
    if (tokens.length > MAX_EXTRA_ARGS_TOKENS) {
      return { ok: false, error: `Too many extra arg tokens (max ${MAX_EXTRA_ARGS_TOKENS}).` };
    }
  }

  const normalized: string[] = [];
  for (let idx = 0; idx < tokens.length; idx += 1) {
    const rawTok = tokens[idx];
    if (!rawTok.startsWith('-')) {
      return { ok: false, error: `Unexpected positional argument '${rawTok}'.` };
    }
    const eqIdx = rawTok.indexOf('=');
    const flag = eqIdx > 0 ? rawTok.slice(0, eqIdx) : rawTok;
    const inlineVal = eqIdx > 0 ? rawTok.slice(eqIdx + 1) : undefined;

    if (FORBIDDEN_FLAG_HINT_RE.test(flag)) {
      return { ok: false, error: `Flag '${flag}' is blocked to preserve loopback-only safety.` };
    }
    if (ALLOWED_BOOL_FLAGS.has(flag)) {
      if (inlineVal !== undefined) {
        return { ok: false, error: `Flag '${flag}' does not take a value.` };
      }
      normalized.push(flag);
      continue;
    }
    if (ALLOWED_VALUE_FLAGS.has(flag)) {
      const val = inlineVal !== undefined ? inlineVal : tokens[idx + 1];
      if (inlineVal === undefined) idx += 1;
      if (val === undefined || val === '' || (val.startsWith('--') && !/^-\d/.test(val))) {
        return { ok: false, error: `Flag '${flag}' requires a value.` };
      }
      if (flag === '--ple' || flag === '--shard') {
        const shardPaths = val
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean);
        if (shardPaths.length === 0) {
          return { ok: false, error: `Flag '${flag}' requires at least one .gguf file path.` };
        }
        for (const sp of shardPaths) {
          if (!/\.gguf$/i.test(sp)) {
            return { ok: false, error: `Flag '${flag}' path must end in .gguf: ${sp}` };
          }
        }
      }
      normalized.push(flag, val);
      continue;
    }
    return { ok: false, error: `Flag '${flag}' is not in the safe llama-server allowlist.` };
  }

  return { ok: true, tokens: normalized };
}

export function kvCacheBytesPerElement(cacheType: GgufKvCacheType): number {
  if (cacheType === 'q8_0') return 34 / 32; // ~1.0625 B/elem
  if (cacheType === 'q4_0') return 18 / 32; // ~0.5625 B/elem
  return 2.0; // f16
}

export interface VramEstimateResult {
  weightsBytes: number;
  mmprojBytes: number;
  kvCacheBytes: number;
  draftBytes: number;
  computeOverheadBytes: number;
  totalEstimatedBytes: number;
  usedHeaderGeometry: boolean;
  fit: 'good' | 'tight' | 'over' | 'unknown';
  pctOfTotal: number | null;
  pctOfFree: number | null;
}

const DEFAULT_COMPUTE_OVERHEAD_BYTES = 512 * 1024 * 1024; // 512 MiB compute scratchpad

function estimateFallbackKvPerTokenF16Bytes(modelFileSizeBytes: number, quantization?: string): number {
  const q = (quantization || '').toUpperCase();
  // Approximate bits per weight to estimate parameter count (in B) from file size
  const bpw =
    q.includes('IQ2') || q.includes('TQ') || q.includes('Q2')
      ? 2.6
      : q.includes('IQ3') || q.includes('Q3')
        ? 3.4
        : q.includes('Q4') || q.includes('IQ4')
          ? 4.7
          : q.includes('Q5')
            ? 5.6
            : q.includes('Q6')
              ? 6.6
              : q.includes('Q8')
                ? 8.5
                : q.includes('BF16') || q.includes('F16')
                  ? 16.0
                  : 5.0;
  const approxParamsB = modelFileSizeBytes > 0 ? (modelFileSizeBytes * 8) / bpw / 1e9 : 7;
  // Rough GQA KV footprint in f16 bytes/token across modern 1B-70B models
  if (approxParamsB <= 2.5) return 32 * 1024; // ~32 KiB/tok
  if (approxParamsB <= 5.5) return 64 * 1024; // ~64 KiB/tok
  if (approxParamsB <= 11) return 112 * 1024; // ~112 KiB/tok
  if (approxParamsB <= 18) return 144 * 1024; // ~144 KiB/tok
  if (approxParamsB <= 36) return 192 * 1024; // ~192 KiB/tok
  return 256 * 1024; // ~256 KiB/tok
}

export function estimateGgufVramUsage(params: {
  modelFileSizeBytes: number;
  mmprojSizeBytes?: number;
  hasMmproj?: boolean;
  draftFileSizeBytes?: number;
  hasDraftModel?: boolean;
  ctxSize: number;
  cacheTypeK: GgufKvCacheType;
  cacheTypeV: GgufKvCacheType;
  gpuLayers: GpuLayersSetting;
  kvGeometry?: GgufKvGeometry;
  quantization?: string;
  architecture?: string;
  modelName?: string;
  vramTotalBytes?: number | null;
  vramFreeBytes?: number | null;
}): VramEstimateResult {
  const safeCtx = Math.max(256, Math.floor(params.ctxSize || 8192));
  const fullWeightsBytes = Math.max(0, params.modelFileSizeBytes || 0);
  const blockCount = params.kvGeometry?.blockCount || 0;

  // Estimate GPU offload fraction based on gpuLayers
  let offloadFraction = 1;
  if (typeof params.gpuLayers === 'number') {
    if (params.gpuLayers <= 0) {
      offloadFraction = 0;
    } else if (blockCount > 0) {
      offloadFraction = Math.min(1, params.gpuLayers / Math.max(1, blockCount + 1));
    } else {
      // Without blockCount, assume ~32-40 layers heuristic for typical LLMs
      offloadFraction = Math.min(1, params.gpuLayers / 36);
    }
  }

  const weightsBytes = Math.round(fullWeightsBytes * offloadFraction);
  const mmprojBytes = params.hasMmproj
    ? params.mmprojSizeBytes && params.mmprojSizeBytes > 0
      ? params.mmprojSizeBytes
      : 650 * 1024 * 1024
    : 0;
  const draftBytes = params.hasDraftModel
    ? params.draftFileSizeBytes && params.draftFileSizeBytes > 0
      ? params.draftFileSizeBytes
      : 450 * 1024 * 1024
    : 0;

  let kvCacheBytes = 0;
  let usedHeaderGeometry = false;
  const bK = kvCacheBytesPerElement(params.cacheTypeK);
  const bV = kvCacheBytesPerElement(params.cacheTypeV);

  if (
    params.kvGeometry &&
    params.kvGeometry.blockCount > 0 &&
    params.kvGeometry.headCountKv > 0 &&
    params.kvGeometry.keyLength > 0 &&
    params.kvGeometry.valueLength > 0
  ) {
    usedHeaderGeometry = true;
    const g = params.kvGeometry;
    if (
      typeof g.globalLayerCount === 'number' &&
      typeof g.globalHeadCountKv === 'number' &&
      g.swaWindow &&
      g.swaWindow > 0 &&
      typeof g.swaLayerCount === 'number' &&
      typeof g.swaHeadCountKv === 'number'
    ) {
      // Exact hybrid SWA + global KV cache (e.g. Gemma 4):
      // SWA layers cap strictly at `swaWindow` tokens; only global layers grow with `ctxSize`.
      const globalPerTok =
        g.globalLayerCount * g.globalHeadCountKv * (g.keyLength * bK + g.valueLength * bV);
      const swaK = g.swaKeyLength && g.swaKeyLength > 0 ? g.swaKeyLength : g.keyLength;
      const swaV = g.swaValueLength && g.swaValueLength > 0 ? g.swaValueLength : g.valueLength;
      const swaPerTok = g.swaLayerCount * g.swaHeadCountKv * (swaK * bK + swaV * bV);
      const effectiveSwaTokens = Math.min(safeCtx, g.swaWindow);
      kvCacheBytes = Math.round(
        (safeCtx * globalPerTok + effectiveSwaTokens * swaPerTok) * offloadFraction,
      );
    } else if (
      typeof g.globalLayerCount === 'number' &&
      typeof g.globalHeadCountKv === 'number' &&
      g.globalLayerCount > 0 &&
      g.globalHeadCountKv > 0
    ) {
      const perTokenBytes =
        g.globalLayerCount * g.globalHeadCountKv * (g.keyLength * bK + g.valueLength * bV);
      kvCacheBytes = Math.round(safeCtx * perTokenBytes * offloadFraction);
    } else if (
      /qwen[-_\s]*3\.?5/i.test(`${params.architecture || ''} ${params.modelName || ''}`) &&
      g.blockCount >= 16
    ) {
      // Legacy cached Qwen 3.5 (hybrid Gated DeltaNet + full attention) profile scanned
      // before `full_attention_interval` / `attention.recurrent_layers` support:
      // only 1 in 4 layers holds a growing KV cache.
      const globalLayers = Math.max(1, Math.floor(g.blockCount / 4));
      const perTokenBytes =
        globalLayers * g.headCountKv * (g.keyLength * bK + g.valueLength * bV);
      kvCacheBytes = Math.round(safeCtx * perTokenBytes * offloadFraction);
    } else if (
      /dory[-_\s]*2/i.test(`${params.architecture || ''} ${params.modelName || ''}`) &&
      g.blockCount >= 32
    ) {
      // Legacy cached Dory 2.0 (hybrid Mamba/SSM + looped attention) profile scanned before
      // `layer_pattern` support: only 6 of 52 blocks are `*` attention (3 static + 3 recurrent).
      // Use conservative 4-loop per_loop ceiling (3 + 3*4 = 15 effective KV layers vs 52).
      const globalLayers = Math.min(g.blockCount, 15);
      const perTokenBytes =
        globalLayers * g.headCountKv * (g.keyLength * bK + g.valueLength * bV);
      kvCacheBytes = Math.round(safeCtx * perTokenBytes * offloadFraction);
    } else if (
      /gemma[-_\s]*4/i.test(`${params.architecture || ''} ${params.modelName || ''}`) &&
      g.blockCount >= 32 &&
      g.headCountKv >= 8 &&
      g.keyLength >= 256
    ) {
      // Legacy cached Gemma 4 profile scanned before SWA array support:
      // 1 in 6 layers uses full global attention (1 KV head); 5 in 6 use 1024-token SWA (8 KV heads, dim 256).
      const globalLayers = Math.max(1, Math.round(g.blockCount / 6));
      const swaLayers = Math.max(0, g.blockCount - globalLayers);
      const globalPerTok = globalLayers * 1 * (g.keyLength * bK + g.valueLength * bV);
      const swaPerTok = swaLayers * 8 * (256 * bK + 256 * bV);
      const effectiveSwaTokens = Math.min(safeCtx, 1024);
      kvCacheBytes = Math.round(
        (safeCtx * globalPerTok + effectiveSwaTokens * swaPerTok) * offloadFraction,
      );
    } else {
      const perTokenBytes =
        g.blockCount * g.headCountKv * (g.keyLength * bK + g.valueLength * bV);
      kvCacheBytes = Math.round(safeCtx * perTokenBytes * offloadFraction);
    }
  } else {
    const f16PerToken = estimateFallbackKvPerTokenF16Bytes(fullWeightsBytes, params.quantization);
    const scale = (bK + bV) / 4.0;
    kvCacheBytes = Math.round(safeCtx * f16PerToken * scale * offloadFraction);
  }

  const computeOverheadBytes = offloadFraction > 0 ? DEFAULT_COMPUTE_OVERHEAD_BYTES : 0;
  const totalEstimatedBytes =
    weightsBytes + mmprojBytes + kvCacheBytes + draftBytes + computeOverheadBytes;

  const totalVram =
    typeof params.vramTotalBytes === 'number' && params.vramTotalBytes > 0
      ? params.vramTotalBytes
      : null;
  const freeVram =
    typeof params.vramFreeBytes === 'number' && params.vramFreeBytes >= 0
      ? params.vramFreeBytes
      : null;

  let fit: VramEstimateResult['fit'] = 'unknown';
  let pctOfTotal: number | null = null;
  let pctOfFree: number | null = null;

  if (totalVram) {
    pctOfTotal = Math.round((totalEstimatedBytes / totalVram) * 100);
    if (freeVram !== null && freeVram > 0) {
      pctOfFree = Math.round((totalEstimatedBytes / freeVram) * 100);
    }
    const compareBudget = totalVram * 0.94;
    if (totalEstimatedBytes > compareBudget) {
      fit = 'over';
    } else if (totalEstimatedBytes > totalVram * 0.78) {
      fit = 'tight';
    } else {
      fit = 'good';
    }
  }

  return {
    weightsBytes,
    mmprojBytes,
    kvCacheBytes,
    draftBytes,
    computeOverheadBytes,
    totalEstimatedBytes,
    usedHeaderGeometry,
    fit,
    pctOfTotal,
    pctOfFree,
  };
}

export const AUTO_CONTEXT_TIERS = [
  65536, 49152, 32768, 24576, 16384, 12288, 8192, 6144, 4096, 2048,
] as const;

export interface AutoContextResolution {
  contextLimit: number;
  source: 'override' | 'vram' | 'model_size' | 'native' | 'default';
  reason: string;
}

/**
 * Picks the largest practical context window that fits comfortably for the
 * selected model and available GPU VRAM (respecting any explicit per-model override).
 */
export function resolveAutoContextLimit(params: {
  model?: Pick<
    ModelProfile,
    | 'id'
    | 'name'
    | 'backendType'
    | 'contextLimit'
    | 'contextOverride'
    | 'fileSizeBytes'
    | 'mmprojPath'
    | 'mmprojSizeBytes'
    | 'kvGeometry'
    | 'moeInfo'
    | 'quantization'
    | 'architecture'
  >;
  localGguf?: LocalGgufSettings;
  vramTotalBytes?: number | null;
}): AutoContextResolution {
  const { model, localGguf, vramTotalBytes } = params;
  if (!model) {
    return {
      contextLimit: 16384,
      source: 'default',
      reason: 'Default balanced context window',
    };
  }

  // Respect explicit per-model context overrides first.
  if (typeof model.contextOverride === 'number' && Number.isFinite(model.contextOverride) && model.contextOverride >= 256) {
    const pinned = Math.round(model.contextOverride);
    return {
      contextLimit: pinned,
      source: 'override',
      reason: `Using pinned model override (${pinned.toLocaleString()} tok)`,
    };
  }
  const perModelOv = localGguf && model.backendType === 'lowcon_local'
    ? getModelLoadOverride(model, localGguf)
    : undefined;
  if (typeof perModelOv?.contextLength === 'number' && Number.isFinite(perModelOv.contextLength) && perModelOv.contextLength >= 256) {
    const pinned = Math.round(perModelOv.contextLength);
    return {
      contextLimit: pinned,
      source: 'override',
      reason: `Using saved per-model load override (${pinned.toLocaleString()} tok)`,
    };
  }

  const nativeCap = Math.max(
    2048,
    Math.min(
      typeof model.contextLimit === 'number' && model.contextLimit > 0 ? model.contextLimit : 32768,
      65536,
    ),
  );

  if (model.backendType === 'lowcon_local' && model.fileSizeBytes > 0) {
    const hasGpuTotal = typeof vramTotalBytes === 'number' && Number.isFinite(vramTotalBytes) && vramTotalBytes > 0;
    if (hasGpuTotal) {
      // Oversized MoE / PLE models keep cold experts & lookup tables off VRAM via LowCon's
      // automatic MoE hybrid offload instead of collapsing context down to 4K.
      if (
        (model.moeInfo?.isMoe || model.moeInfo?.hasPleTable) &&
        model.fileSizeBytes > vramTotalBytes * 0.85
      ) {
        const gb = (vramTotalBytes / 1024 ** 3).toFixed(1);
        const preferred =
          vramTotalBytes >= 10 * 1024 ** 3
            ? 32768
            : vramTotalBytes >= 6 * 1024 ** 3
              ? 16384
              : 8192;
        const chosen = Math.min(preferred, nativeCap);
        return {
          contextLimit: chosen,
          source: 'vram',
          reason: `MoE hybrid offload for ${gb} GB VRAM (${model.name})`,
        };
      }
      const effectiveCfg = resolveEffectiveGgufLoadSettings(model, localGguf, nativeCap);
      const targetBudgetBytes = vramTotalBytes * 0.9;
      for (const tier of AUTO_CONTEXT_TIERS) {
        if (tier > nativeCap) continue;
        const est = estimateGgufVramUsage({
          modelFileSizeBytes: model.fileSizeBytes,
          mmprojSizeBytes: model.mmprojSizeBytes,
          hasMmproj: Boolean(model.mmprojPath),
          ctxSize: tier,
          cacheTypeK: effectiveCfg.cacheTypeK,
          cacheTypeV: effectiveCfg.cacheTypeV,
          gpuLayers: effectiveCfg.gpuLayers,
          kvGeometry: model.kvGeometry,
          quantization: model.quantization,
          architecture: model.architecture,
          modelName: model.name,
          vramTotalBytes,
        });
        if (est.totalEstimatedBytes <= targetBudgetBytes) {
          const gb = (vramTotalBytes / 1024 ** 3).toFixed(1);
          return {
            contextLimit: tier,
            source: 'vram',
            reason: `Best fit for ${gb} GB VRAM (${model.name})`,
          };
        }
      }
      const floorCtx = Math.min(4096, nativeCap);
      const gb = (vramTotalBytes / 1024 ** 3).toFixed(1);
      return {
        contextLimit: floorCtx,
        source: 'vram',
        reason: `Safe minimum for ${gb} GB VRAM (${model.name})`,
      };
    }

    // Fallback when GPU VRAM metrics are unavailable: scale cleanly by model weight size.
    const gib = model.fileSizeBytes / 1024 ** 3;
    const sizeTier =
      gib <= 3.8 ? 32768 : gib <= 5.8 ? 24576 : gib <= 7.8 ? 16384 : 8192;
    const chosen = Math.min(sizeTier, nativeCap);
    return {
      contextLimit: chosen,
      source: 'model_size',
      reason: `Estimated from model size (${gib.toFixed(1)} GiB)`,
    };
  }

  const serverTier = Math.min(nativeCap, 32768);
  return {
    contextLimit: serverTier,
    source: 'native',
    reason: `Matched to ${model.name} native window`,
  };
}

/**
 * Returns the active context cap setting for a model, honoring `contextLimitMode: 'auto'`
 * when enabled and falling back to the manual slider value otherwise.
 */
export function getActiveContextLimitOverride(
  model: Parameters<typeof resolveAutoContextLimit>[0]['model'],
  settings: {
    contextLimitOverride: number;
    contextLimitMode?: 'manual' | 'auto';
    localGguf?: LocalGgufSettings;
  },
  vramTotalBytes?: number | null,
): number {
  if (settings.contextLimitMode === 'auto') {
    return resolveAutoContextLimit({
      model,
      localGguf: settings.localGguf,
      vramTotalBytes,
    }).contextLimit;
  }
  return settings.contextLimitOverride;
}
