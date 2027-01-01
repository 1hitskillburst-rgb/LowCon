import type { BackendType, EffortLevel, ModelProfile, ModelSortOrder } from './types';
import { parseModelParameterCountBillions } from './agentPolicy';

export type ModelOrigin =
  | 'lowcon'
  | 'google'
  | 'gemma'
  | 'qwen'
  | 'meta'
  | 'mistral'
  | 'deepseek'
  | 'openai'
  | 'microsoft'
  | 'anthropic'
  | 'nvidia'
  | 'kimi'
  | 'xai'
  | 'grok'
  | 'cohere'
  | 'huggingface'
  | 'perplexity'
  | 'zhipu'
  | 'minimax'
  | 'ibm'
  | 'yi'
  | 'ollama'
  | 'lmstudio'
  | 'apple'
  | 'amazon'
  | 'groq'
  | 'liquid'
  | 'inkling'
  | 'generic_spark'
  | 'generic_bot'
  | 'default';

export const MODEL_ICON_OPTIONS: Array<{
  id: ModelOrigin;
  label: string;
  group: 'generic' | 'provider';
}> = [
  { id: 'default', label: 'Chip', group: 'generic' },
  { id: 'generic_spark', label: 'Spark', group: 'generic' },
  { id: 'generic_bot', label: 'Bot', group: 'generic' },
  { id: 'lowcon', label: 'LowCon', group: 'provider' },
  { id: 'google', label: 'Google', group: 'provider' },
  { id: 'gemma', label: 'Gemma', group: 'provider' },
  { id: 'qwen', label: 'Qwen', group: 'provider' },
  { id: 'openai', label: 'ChatGPT', group: 'provider' },
  { id: 'anthropic', label: 'Claude', group: 'provider' },
  { id: 'meta', label: 'Meta', group: 'provider' },
  { id: 'mistral', label: 'Mistral', group: 'provider' },
  { id: 'deepseek', label: 'DeepSeek', group: 'provider' },
  { id: 'nvidia', label: 'NVIDIA', group: 'provider' },
  { id: 'kimi', label: 'Kimi', group: 'provider' },
  { id: 'xai', label: 'xAI', group: 'provider' },
  { id: 'grok', label: 'Grok', group: 'provider' },
  { id: 'microsoft', label: 'Phi / MS', group: 'provider' },
  { id: 'cohere', label: 'Cohere', group: 'provider' },
  { id: 'huggingface', label: 'Hugging Face', group: 'provider' },
  { id: 'perplexity', label: 'Perplexity', group: 'provider' },
  { id: 'zhipu', label: 'Z.ai / GLM', group: 'provider' },
  { id: 'minimax', label: 'MiniMax', group: 'provider' },
  { id: 'ibm', label: 'IBM', group: 'provider' },
  { id: 'yi', label: '01.AI / Yi', group: 'provider' },
  { id: 'ollama', label: 'Ollama', group: 'provider' },
  { id: 'lmstudio', label: 'LM Studio', group: 'provider' },
  { id: 'apple', label: 'Apple', group: 'provider' },
  { id: 'amazon', label: 'Amazon', group: 'provider' },
  { id: 'groq', label: 'Groq', group: 'provider' },
  { id: 'liquid', label: 'Liquid AI', group: 'provider' },
  { id: 'inkling', label: 'Inkling', group: 'provider' },
];

const VALID_MODEL_ORIGINS = new Set<ModelOrigin>(MODEL_ICON_OPTIONS.map((opt) => opt.id));

const EXACT_TOKEN_CASE: Record<string, string> = {
  lowcon: 'LowCon',
  gemma: 'Gemma',
  qwen: 'Qwen',
  llama: 'Llama',
  mistral: 'Mistral',
  mixtral: 'Mixtral',
  deepseek: 'DeepSeek',
  nemotron: 'Nemotron',
  kimi: 'Kimi',
  grok: 'Grok',
  glm: 'GLM',
  minimax: 'MiniMax',
  phi: 'Phi',
  gpt: 'GPT',
  oss: 'OSS',
  coder: 'Coder',
  code: 'Code',
  math: 'Math',
  nemo: 'Nemo',
  hermes: 'Hermes',
  dolphin: 'Dolphin',
  smollm: 'SmolLM',
  smollm2: 'SmolLM2',
  smollm3: 'SmolLM3',
  tinyllama: 'TinyLlama',
  granite: 'Granite',
  olmo: 'OLMo',
  olmo2: 'OLMo2',
  yi: 'Yi',
  vl: 'VL',
  r1: 'R1',
  k2: 'K2',
  v2: 'V2',
  v3: 'V3',
};

const STRIP_TRAILING_TOKENS = new Set(['gguf', 'hf', 'mlx', 'instruct', 'chat', 'it', 'latest']);

const QUANT_PATTERN = /^q\d+(?:_[a-z0-9]+)*$/i;
const COMPACT_E_SIZE_PATTERN = /^e(\d+(?:\.\d+)?)b$/i;
const SIZE_B_PATTERN = /^(\d+(?:\.\d+)?)([bm])$/i;
const ATTACHED_FAMILY_VERSION_PATTERN = /^(gemma|qwen|llama|phi|mistral|deepseek|glm|olmo)(\d+(?:\.\d+)?)$/i;

function formatToken(token: string): string {
  const lower = token.toLowerCase();

  const exact = EXACT_TOKEN_CASE[lower];
  if (exact) return exact;

  const lowconAttached = /^lowcon(\d+(?:\.\d+)?)$/i.exec(lower);
  if (lowconAttached) {
    const ver = lowconAttached[1].includes('.') ? lowconAttached[1] : `${lowconAttached[1]}.0`;
    return `LowCon ${ver}`;
  }

  const attached = ATTACHED_FAMILY_VERSION_PATTERN.exec(lower);
  if (attached) {
    const family = EXACT_TOKEN_CASE[attached[1]] ?? attached[1];
    return `${family} ${attached[2]}`;
  }

  const eSize = COMPACT_E_SIZE_PATTERN.exec(lower);
  if (eSize) {
    return `${eSize[1]}B`;
  }

  const sizeB = SIZE_B_PATTERN.exec(lower);
  if (sizeB) {
    return `${sizeB[1]}${sizeB[2].toUpperCase()}`;
  }

  if (QUANT_PATTERN.test(lower)) {
    return token.toUpperCase();
  }

  if (/^\d+(?:\.\d+)?$/.test(token)) {
    return token;
  }

  if (/^[a-z0-9]+$/.test(token)) {
    return token.charAt(0).toUpperCase() + token.slice(1);
  }

  return token;
}

/**
 * Converts raw server model identifiers (e.g. `google/gemma-4-e2b`,
 * `lmstudio-community/Meta-Llama-3.1-8B-Instruct-GGUF`) into concise,
 * human-readable names (e.g. `Gemma 4 2B`, `Llama 3.1 8B`).
 */
export function formatCleanModelName(rawModelId: string): string {
  const trimmed = rawModelId.trim();
  if (!trimmed) return '';

  // Drop publisher/repo prefix such as `google/` or `lmstudio-community/`
  const slashIdx = trimmed.lastIndexOf('/');
  const leaf = slashIdx !== -1 && slashIdx < trimmed.length - 1 ? trimmed.slice(slashIdx + 1) : trimmed;

  // Split on hyphens/spaces/colons (e.g. Ollama `qwen3:8b`) while preserving decimals & quant tokens
  let tokens = leaf
    .replace(/_/g, (match, offset: number, whole: string) => {
      // Keep underscores inside quantization identifiers like Q4_K_M
      const before = whole.slice(0, offset);
      return /(?:^|[-_\s:])q\d+(?:_[a-z0-9]+)*$/i.test(before) ? match : ' ';
    })
    .split(/[-\s:]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) return trimmed;

  // Drop leading `Meta` when immediately followed by `Llama`
  if (tokens.length > 1 && tokens[0].toLowerCase() === 'meta' && /^llama/i.test(tokens[1])) {
    tokens = tokens.slice(1);
  }

  // Strip noisy trailing packaging/format tags while keeping at least 1 token
  while (tokens.length > 1 && STRIP_TRAILING_TOKENS.has(tokens[tokens.length - 1].toLowerCase())) {
    tokens.pop();
  }

  return tokens.map(formatToken).join(' ');
}

const GENERIC_GGUF_SUBDIRS = new Set([
  'gguf',
  'weights',
  'models',
  'quant',
  'quants',
  'quantized',
]);

function cleanGgufNameStem(raw: string): string {
  let cleaned = raw.trim();
  if (!cleaned) return '';
  cleaned = cleaned
    .replace(/\.gguf$/i, '')
    .replace(/[-_.]\d{5}[-_]of[-_]\d{5}$/i, '');
  for (let i = 0; i < 4; i += 1) {
    const next = cleaned
      .replace(/[-_.]gguf$/i, '')
      .replace(
        /(?:[-_.]ud)?[-_.](?:iq\d+_[a-z0-9]+|q\d+_[a-z0-9_]+|tq\d+_[a-z0-9]+|bf16|f16|f32)$/i,
        '',
      );
    if (next === cleaned || !next.trim()) break;
    cleaned = next.trim();
  }
  return cleaned.replace(/^[-_.\s]+|[-_.\s]+$/g, '');
}

/**
 * Extracts a clean repo-based display name from a GGUF relative path or filename
 * (e.g. `lmstudio-community/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf` -> `Qwen3.5-9B`).
 */
export function extractGgufRepoDisplayName(rawPath: string): string {
  const normalized = rawPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!normalized) return '';
  const parts = normalized.split('/').filter(Boolean);
  const effectiveFilename = parts.length > 0 ? parts[parts.length - 1] : normalized;
  const fileStem = cleanGgufNameStem(effectiveFilename);

  if (parts.length >= 3) {
    let repoIdx = parts.length - 2;
    if (repoIdx > 1 && GENERIC_GGUF_SUBDIRS.has(parts[repoIdx].toLowerCase())) {
      repoIdx -= 1;
    }
    const repoName = cleanGgufNameStem(parts[repoIdx]);
    if (repoName) return repoName;
  } else if (parts.length === 2) {
    const folderRaw = parts[0];
    const folderClean = cleanGgufNameStem(folderRaw);
    if (/[-_.]gguf$/i.test(folderRaw) && folderClean) {
      return folderClean;
    }
    if (folderClean && fileStem && folderClean.toLowerCase() === fileStem.toLowerCase()) {
      return folderClean;
    }
    if (fileStem && !/^(?:model|weights|gguf)$/i.test(fileStem)) {
      return fileStem;
    }
    if (folderClean) return folderClean;
  }

  return fileStem || effectiveFilename.replace(/\.gguf$/i, '');
}

/**
 * Resolves the display name for a model identifier, preferring any user-defined
 * custom alias and falling back to clean GGUF repo extraction or `formatCleanModelName`.
 */
export function resolveModelDisplayName(
  rawModelId: string,
  aliases?: Record<string, string>,
): string {
  const custom = aliases?.[rawModelId]?.trim();
  if (custom) return custom;
  if (/\.gguf$/i.test(rawModelId.trim())) {
    const repoName = extractGgufRepoDisplayName(rawModelId);
    if (repoName) return formatCleanModelName(repoName) || repoName;
  }
  const cleaned = formatCleanModelName(rawModelId);
  return cleaned || rawModelId;
}

/**
 * Picks the preferred default model ID from a list when no valid selection exists,
 * prioritizing newest `LowCon` models (e.g. `LowCon1.3*` > `LowCon1.2*` > any `/lowcon/i`).
 */
export function pickPreferredDefaultModelId(
  modelIds: readonly string[],
  displayNamesById?: ReadonlyMap<string, string>,
): string {
  if (!modelIds.length) return '';
  let bestId = '';
  let bestScore = -1;
  for (const id of modelIds) {
    const label = displayNamesById?.get(id) ?? '';
    const text = `${label} ${id}`;
    if (!/lowcon/i.test(text)) continue;
    const verMatch = /lowcon[\s_-]*(\d+(?:\.\d+)?)/i.exec(text);
    const score = verMatch ? Number.parseFloat(verMatch[1]) || 0 : 0;
    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }
  return bestId || modelIds[0];
}

function stripPublisherPrefix(raw: string): string {
  const trimmed = raw.trim();
  const slashIdx = trimmed.lastIndexOf('/');
  return slashIdx !== -1 && slashIdx < trimmed.length - 1 ? trimmed.slice(slashIdx + 1) : trimmed;
}

function detectOriginFromText(text: string): ModelOrigin | null {
  const lower = text.toLowerCase();
  if (!lower) return null;

  // Check underlying base model architecture/family first (handles fine-tunes & distills,
  // e.g. `bartowski/DeepSeek-R1-Distill-Qwen-14B` -> `qwen`, `unsloth/gemma-4-e2b` -> `google`)
  if (/\blowcon\d*\b/i.test(lower) || /(?:^|[-_/])lowcon/i.test(lower)) {
    return 'lowcon';
  }
  if (/\b(?:nemotron|nvidia)\b/i.test(lower)) {
    return 'nvidia';
  }
  if (/\b(?:kimi|moonshot)\b/i.test(lower) || /(?:^|[-_/])kimi/i.test(lower)) {
    return 'kimi';
  }
  if (/\b(?:distill[-_ ]?qwen|qwen\d*|qwq)\b/i.test(lower) || /(?:^|[-_/])qwen/i.test(lower)) {
    return 'qwen';
  }
  if (
    /\b(?:distill[-_ ]?llama|codellama|meta[-_ ]?llama|llama\d*|hermes[-_ ]\d*[-_ ]?llama|tinyllama)\b/i.test(
      lower,
    ) ||
    /(?:^|[-_/])llama/i.test(lower)
  ) {
    return 'meta';
  }
  if (/\b(?:gemma\d*|codegemma|paligemma|recurrentgemma|gemini)\b/i.test(lower) || /(?:^|[-_/])gemma/i.test(lower)) {
    return 'google';
  }
  if (
    /\b(?:mistral|mixtral|codestral|devstral|mathstral|pixtral|ministral)\b/i.test(lower)
  ) {
    return 'mistral';
  }
  if (/\br1[-_ ]?1776\b/i.test(lower) || /\b(?:perplexity|sonar)\b/i.test(lower)) {
    return 'perplexity';
  }
  if (/\bdeepseek\b/i.test(lower)) {
    return 'deepseek';
  }
  if (/\bphi[-_ ]?\d/i.test(lower) || /(?:^|[-_/])phi\d/i.test(lower)) {
    return 'microsoft';
  }
  if (/\bgrok\b/i.test(lower) || /(?:^|[-_/])grok/i.test(lower)) {
    return 'grok';
  }
  if (/\b(?:command[-_ ]?[ra]|c4ai|aya[-_ ]?expanse|cohere)\b/i.test(lower)) {
    return 'cohere';
  }
  if (/\b(?:smollm\d*|smolvlm\d*|starcoder\d*|zephyr)\b/i.test(lower)) {
    return 'huggingface';
  }
  if (/\b(?:chatglm\d*|glm[-_ ]?\d|codegeex|cogvlm)\b/i.test(lower) || /(?:^|[-_/])glm\d/i.test(lower)) {
    return 'zhipu';
  }
  if (/\bminimax\b/i.test(lower)) {
    return 'minimax';
  }
  if (/\bgranite\b/i.test(lower)) {
    return 'ibm';
  }
  if (/(?:^|[-_/])yi[-_ ]?(?:\d|coder|vl)/i.test(lower)) {
    return 'yi';
  }
  if (/\blfm\d*\b/i.test(lower) || /\bliquid\b/i.test(lower)) {
    return 'liquid';
  }
  if (/\bopenelm\b/i.test(lower)) {
    return 'apple';
  }
  if (/\b(?:amazon[-_ ]?nova|nova[-_ ]?(?:micro|lite|pro|premier))\b/i.test(lower)) {
    return 'amazon';
  }
  if (/\binklings?\b/i.test(lower)) {
    return 'inkling';
  }
  if (/\bgpt[-_ ]?(?:oss|\d|4o|3\.5)\b/i.test(lower)) {
    return 'openai';
  }
  if (/\bclaude\b/i.test(lower)) {
    return 'anthropic';
  }

  return null;
}

/**
 * Determines the underlying origin/provider logo from what a model is built on
 * (base model name, architecture metadata, or publisher prefix as fallback).
 */
export function detectModelOrigin(params: {
  modelId?: string;
  profileName?: string;
  architecture?: string;
  backendType?: BackendType;
}): ModelOrigin {
  if (params.modelId === 'model_lmstudio') return 'lmstudio';
  if (params.modelId === 'model_ollama') return 'ollama';
  if (params.modelId === 'model_llama_cpp') return 'generic_spark';
  if (params.modelId === 'model_koboldcpp') return 'generic_spark';
  if (params.modelId === 'model_jan') return 'generic_bot';

  // 1. Base model leaf name (ignoring uploader org like `bartowski/` or `unsloth/`)
  const leafId = params.modelId ? stripPublisherPrefix(params.modelId) : '';
  const fromLeaf = detectOriginFromText(leafId);
  if (fromLeaf) return fromLeaf;

  if (params.modelId && /\.gguf$/i.test(params.modelId.trim())) {
    const fromRepo = detectOriginFromText(extractGgufRepoDisplayName(params.modelId));
    if (fromRepo) return fromRepo;
  }

  // 2. Loaded GGUF/profile architecture field (e.g. `qwen2`, `gemma3`, `llama`, `mistral`)
  if (params.architecture && !/openai-compatible/i.test(params.architecture)) {
    const fromArch = detectOriginFromText(params.architecture);
    if (fromArch) return fromArch;
  }

  // 3. Profile display name (skipping generic built-in provider placeholder names)
  if (
    params.profileName &&
    !/local server|local runner|local app|llama-server|lm studio|ollama|koboldcpp|jan/i.test(
      params.profileName,
    )
  ) {
    const fromProfile = detectOriginFromText(params.profileName);
    if (fromProfile) return fromProfile;
  }

  // 4. Publisher prefix fallback (e.g. `google/...`, `thinking-machines/...`)
  if (params.modelId && params.modelId.includes('/')) {
    const org = params.modelId.slice(0, params.modelId.indexOf('/')).toLowerCase();
    if (org === 'lowcon') return 'lowcon';
    if (org === 'google') return 'google';
    if (org === 'qwen') return 'qwen';
    if (org === 'meta-llama' || org === 'meta') return 'meta';
    if (org === 'mistralai' || org === 'mistral') return 'mistral';
    if (org === 'deepseek-ai' || org === 'deepseek') return 'deepseek';
    if (org === 'nvidia') return 'nvidia';
    if (org === 'moonshotai' || org === 'moonshot' || org === 'kimi') return 'kimi';
    if (org === 'xai' || org === 'xai-org') return 'xai';
    if (org === 'microsoft') return 'microsoft';
    if (org === 'cohereforai' || org === 'cohere' || org === 'coherelabs') return 'cohere';
    if (org === 'huggingface' || org === 'huggingfacetb' || org === 'huggingfaceh4') return 'huggingface';
    if (org === 'perplexity-ai' || org === 'perplexity') return 'perplexity';
    if (org === 'thudm' || org === 'zai-org' || org === 'zhipuai') return 'zhipu';
    if (org === 'minimaxai' || org === 'minimax') return 'minimax';
    if (org === 'ibm-granite' || org === 'ibm') return 'ibm';
    if (org === '01-ai') return 'yi';
    if (org === 'ollama') return 'ollama';
    if (org === 'lmstudio' || org === 'lmstudio-community') return 'lmstudio';
    if (org === 'apple' || org === 'mlx-community') return 'apple';
    if (org === 'amazon' || org === 'aws') return 'amazon';
    if (org === 'groq') return 'groq';
    if (org === 'liquidai' || org === 'liquid') return 'liquid';
    if (org === 'openai') return 'openai';
    if (org === 'anthropic') return 'anthropic';
    if (org.includes('thinking') || org.includes('inkling')) return 'inkling';
  }

  return 'default';
}

/**
 * Resolves the active icon origin for a model, preferring any user-selected
 * icon override and falling back to `detectModelOrigin`.
 */
export function resolveModelOrigin(
  params: {
    modelId?: string;
    profileName?: string;
    architecture?: string;
    backendType?: BackendType;
  },
  iconOverrides?: Record<string, ModelOrigin>,
): ModelOrigin {
  if (params.modelId && iconOverrides) {
    const override = iconOverrides[params.modelId];
    if (override && VALID_MODEL_ORIGINS.has(override)) {
      return override;
    }
  }
  return detectModelOrigin(params);
}

export const MODEL_SORT_OPTIONS: Array<{
  id: ModelSortOrder;
  label: string;
  hint: string;
}> = [
  { id: 'default', label: 'Default Order', hint: 'Keep server / profile list order' },
  { id: 'best_fit', label: 'Best Fit', hint: 'Rank by context window & size sweet spot' },
  { id: 'provider', label: 'Provider', hint: 'Group alphabetically by model origin' },
  { id: 'size_asc', label: 'Size (Smallest)', hint: 'Compact models first (1B → 70B+)' },
  { id: 'size_desc', label: 'Size (Largest)', hint: 'Largest parameter models first' },
  { id: 'name', label: 'Name (A–Z)', hint: 'Alphabetical by display name' },
];

const VALID_MODEL_SORT_ORDERS = new Set<ModelSortOrder>(MODEL_SORT_OPTIONS.map((o) => o.id));

/** Resolves a persisted or arbitrary sort order string to a valid ModelSortOrder. */
export function resolveModelSortOrder(value?: string | null): ModelSortOrder {
  if (typeof value === 'string' && VALID_MODEL_SORT_ORDERS.has(value as ModelSortOrder)) {
    return value as ModelSortOrder;
  }
  return 'default';
}

/** Toggles a model identifier in the pinned list (adding new pins at the end of pinned group or removing). */
export function togglePinnedModel(pinnedModels: readonly string[] | undefined, modelId: string): string[] {
  const target = modelId.trim();
  const normalized = sanitizePinnedModels(pinnedModels);
  if (!target) return normalized;
  if (normalized.includes(target)) {
    return normalized.filter((id) => id !== target);
  }
  return [...normalized, target];
}

/** Deduplicates and trims a persisted string ID list (pins/hidden models). */
export function sanitizePinnedModels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/** Moves a pinned model one slot up or down while keeping all other pinned models in order. */
export function movePinnedModel(
  pinnedModels: readonly string[] | undefined,
  modelId: string,
  direction: 'up' | 'down',
): string[] {
  const normalized = sanitizePinnedModels(pinnedModels);
  const target = modelId.trim();
  const idx = normalized.indexOf(target);
  if (idx === -1) return normalized;
  const nextIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (nextIdx < 0 || nextIdx >= normalized.length) return normalized;
  const next = [...normalized];
  [next[idx], next[nextIdx]] = [next[nextIdx], next[idx]];
  return next;
}

/** Moves the pinned model at `fromIndex` to `toIndex` (clamped safely to array bounds). */
export function reorderPinnedModels(
  pinnedModels: readonly string[] | undefined,
  fromIndex: number,
  toIndex: number,
): string[] {
  const normalized = sanitizePinnedModels(pinnedModels);
  if (normalized.length < 2) return normalized;
  if (fromIndex < 0 || fromIndex >= normalized.length) return normalized;
  const clampedTo = Math.max(0, Math.min(normalized.length - 1, Math.trunc(toIndex)));
  if (clampedTo === fromIndex) return normalized;
  const next = [...normalized];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(clampedTo, 0, moved);
  return next;
}

/** Pins a model (inserting at `index` if specified, or appending to the end) without duplicates. */
export function pinModelAt(
  pinnedModels: readonly string[] | undefined,
  modelId: string,
  index?: number,
): string[] {
  const target = modelId.trim();
  const normalized = sanitizePinnedModels(pinnedModels).filter((id) => id !== target);
  if (!target) return normalized;
  if (typeof index === 'number' && Number.isFinite(index)) {
    const clamped = Math.max(0, Math.min(normalized.length, Math.trunc(index)));
    const next = [...normalized];
    next.splice(clamped, 0, target);
    return next;
  }
  return [...normalized, target];
}

/** Removes a model from the pinned models list while preserving the order of remaining pins. */
export function unpinModel(
  pinnedModels: readonly string[] | undefined,
  modelId: string,
): string[] {
  const target = modelId.trim();
  return sanitizePinnedModels(pinnedModels).filter((id) => id !== target);
}

export const DEFAULT_MODEL_EFFORT_LEVEL: EffortLevel = 'medium';

const VALID_EFFORT_LEVELS = new Set<EffortLevel>(['low', 'medium', 'high', 'xhigh']);

/** Keeps only valid EffortLevel entries keyed by trimmed model identifiers. */
export function sanitizeModelEffortOverrides(raw: unknown): Record<string, EffortLevel> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, EffortLevel> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey) continue;
    if (typeof value === 'string' && VALID_EFFORT_LEVELS.has(value as EffortLevel)) {
      result[cleanKey] = value as EffortLevel;
    }
  }
  return result;
}

/**
 * Resolves the active thinking effort for a specific model, returning the user's
 * remembered effort when previously chosen or defaulting to `'medium'`.
 */
export function resolveModelEffortLevel(
  modelId: string | undefined,
  overrides?: Record<string, EffortLevel>,
): EffortLevel {
  const cleanId = modelId?.trim();
  if (cleanId && overrides) {
    const saved = overrides[cleanId];
    if (saved && VALID_EFFORT_LEVELS.has(saved)) {
      return saved;
    }
  }
  return DEFAULT_MODEL_EFFORT_LEVEL;
}

/** Returns a new per-model effort override map remembering `level` for `modelId`. */
export function setModelEffortOverride(
  overrides: Record<string, EffortLevel> | undefined,
  modelId: string | undefined,
  level: EffortLevel,
): Record<string, EffortLevel> {
  const sanitized = sanitizeModelEffortOverrides(overrides);
  const cleanId = modelId?.trim();
  if (!cleanId || !VALID_EFFORT_LEVELS.has(level)) return sanitized;
  return {
    ...sanitized,
    [cleanId]: level,
  };
}

const NON_CHAT_UTILITY_TYPES = new Set([
  'embedding',
  'embeddings',
  'rerank',
  'reranker',
  'whisper',
  'tts',
  'audio',
]);

/**
 * Returns true when a server model entry is a non-chat embedding, reranker,
 * or audio utility model (e.g. LM Studio's `text-embedding-nomic-embed-text-v1.5`).
 */
export function isEmbeddingOrUtilityModelId(modelId: string, modelType?: unknown): boolean {
  if (typeof modelType === 'string' && NON_CHAT_UTILITY_TYPES.has(modelType.trim().toLowerCase())) {
    return true;
  }
  const trimmed = modelId.trim();
  if (!trimmed) return true;
  if (/^text-embedding-/i.test(trimmed)) return true;
  if (
    /(?:^|[/:_-])(?:nomic-embed|mxbai-embed|snowflake-arctic-embed|jina-embeddings?|embeddinggemma|bge-(?:small|base|large|m3)|e5-(?:small|base|large|mistral)|gte-(?:small|base|large|qwen)|all-minilm|rerank(?:er)?)(?:$|[/:._-])/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  if (/(?:^|[/:_-])embed(?:ding)?s?(?:[/:._-]|$)/i.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Filters out non-chat embedding/utility models and any user-hidden model IDs
 * while deduplicating and preserving order.
 */
export function filterVisibleLmModels(
  models: readonly string[] | undefined,
  hiddenModels?: readonly string[],
): string[] {
  if (!Array.isArray(models)) return [];
  const hiddenSet = new Set(sanitizePinnedModels(hiddenModels));
  const seen = new Set<string>();
  const visible: string[] = [];
  for (const raw of models) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || seen.has(id) || hiddenSet.has(id) || isEmbeddingOrUtilityModelId(id)) {
      continue;
    }
    seen.add(id);
    visible.push(id);
  }
  return visible;
}

/** Returns a human-readable provider/origin label for sorting and display. */
export function getModelOriginLabel(origin: ModelOrigin): string {
  return MODEL_ICON_OPTIONS.find((opt) => opt.id === origin)?.label ?? origin;
}

/** Computes a heuristic "best-fit" score for a model given the active context cap. */
export function computeModelBestFitScore(params: {
  modelId?: string;
  profileName?: string;
  origin: ModelOrigin;
  paramBillions: number | null;
  contextLimit?: number;
  backendType?: BackendType;
}): number {
  const ctx = typeof params.contextLimit === 'number' && params.contextLimit > 0
    ? params.contextLimit
    : 8192;
  const idealB = ctx <= 4096 ? 3 : ctx <= 16384 ? 7 : ctx <= 32768 ? 9 : 14;

  let score: number;
  if (params.paramBillions !== null && Number.isFinite(params.paramBillions) && params.paramBillions > 0) {
    const dist = Math.abs(Math.log2(params.paramBillions) - Math.log2(idealB));
    score = Math.max(10, 100 - dist * 22);
    if (ctx >= 8192 && params.paramBillions < 1.2) {
      score -= 15;
    }
  } else {
    score = 50;
  }

  if (params.origin === 'lowcon') {
    score += 14;
  }
  if (params.backendType) {
    score += 5;
  }

  const labelText = `${params.modelId ?? ''} ${params.profileName ?? ''}`;
  if (/\b(?:instruct|chat|coder|q[4568])/i.test(labelText)) {
    score += 3;
  }

  return Number(score.toFixed(2));
}

function sortWithPinned<T>(
  items: readonly T[],
  options: {
    getKey: (item: T) => string;
    getDisplayName: (item: T) => string;
    getOrigin: (item: T) => ModelOrigin;
    getParamBillions: (item: T) => number | null;
    getBestFitScore: (item: T) => number;
    pinnedModels?: readonly string[];
    sortOrder?: ModelSortOrder;
  },
): T[] {
  const sortOrder = resolveModelSortOrder(options.sortOrder);
  const pinnedList = sanitizePinnedModels(options.pinnedModels);
  const pinnedIndexMap = new Map<string, number>();
  pinnedList.forEach((id, idx) => pinnedIndexMap.set(id, idx));

  const decorated = items.map((item, origIndex) => {
    const key = options.getKey(item);
    return {
      item,
      origIndex,
      pinnedIndex: pinnedIndexMap.has(key) ? (pinnedIndexMap.get(key) as number) : null,
      displayName: options.getDisplayName(item),
      originLabel: getModelOriginLabel(options.getOrigin(item)),
      paramBillions: options.getParamBillions(item),
      bestFitScore: options.getBestFitScore(item),
    };
  });

  decorated.sort((a, b) => {
    if (a.pinnedIndex !== null && b.pinnedIndex !== null) {
      return a.pinnedIndex - b.pinnedIndex;
    }
    if (a.pinnedIndex !== null) return -1;
    if (b.pinnedIndex !== null) return 1;

    switch (sortOrder) {
      case 'best_fit': {
        const diff = b.bestFitScore - a.bestFitScore;
        if (Math.abs(diff) > 0.01) return diff;
        const nameCmp = a.displayName.localeCompare(b.displayName, undefined, {
          sensitivity: 'base',
        });
        return nameCmp !== 0 ? nameCmp : a.origIndex - b.origIndex;
      }
      case 'provider': {
        const provCmp = a.originLabel.localeCompare(b.originLabel, undefined, {
          sensitivity: 'base',
        });
        if (provCmp !== 0) return provCmp;
        const nameCmp = a.displayName.localeCompare(b.displayName, undefined, {
          sensitivity: 'base',
        });
        return nameCmp !== 0 ? nameCmp : a.origIndex - b.origIndex;
      }
      case 'size_asc': {
        const aSize = a.paramBillions ?? Number.POSITIVE_INFINITY;
        const bSize = b.paramBillions ?? Number.POSITIVE_INFINITY;
        if (aSize !== bSize) return aSize - bSize;
        const nameCmp = a.displayName.localeCompare(b.displayName, undefined, {
          sensitivity: 'base',
        });
        return nameCmp !== 0 ? nameCmp : a.origIndex - b.origIndex;
      }
      case 'size_desc': {
        const aSize = a.paramBillions ?? Number.NEGATIVE_INFINITY;
        const bSize = b.paramBillions ?? Number.NEGATIVE_INFINITY;
        if (aSize !== bSize) return bSize - aSize;
        const nameCmp = a.displayName.localeCompare(b.displayName, undefined, {
          sensitivity: 'base',
        });
        return nameCmp !== 0 ? nameCmp : a.origIndex - b.origIndex;
      }
      case 'name': {
        const nameCmp = a.displayName.localeCompare(b.displayName, undefined, {
          sensitivity: 'base',
        });
        return nameCmp !== 0 ? nameCmp : a.origIndex - b.origIndex;
      }
      case 'default':
      default:
        return a.origIndex - b.origIndex;
    }
  });

  return decorated.map((d) => d.item);
}

/** Sorts connected LM Studio server model IDs with pinned entries always first. */
export function sortAndPinLmModels(
  lmModels: readonly string[],
  options: {
    pinnedModels?: readonly string[];
    sortOrder?: ModelSortOrder;
    modelDisplayAliases?: Record<string, string>;
    modelIconOverrides?: Record<string, ModelOrigin>;
    contextLimit?: number;
  } = {},
): string[] {
  return sortWithPinned(lmModels, {
    getKey: (id) => id,
    getDisplayName: (id) => resolveModelDisplayName(id, options.modelDisplayAliases),
    getOrigin: (id) =>
      resolveModelOrigin({ modelId: id, backendType: 'lm_studio' }, options.modelIconOverrides),
    getParamBillions: (id) => parseModelParameterCountBillions({ modelId: id }),
    getBestFitScore: (id) =>
      computeModelBestFitScore({
        modelId: id,
        origin: resolveModelOrigin(
          { modelId: id, backendType: 'lm_studio' },
          options.modelIconOverrides,
        ),
        paramBillions: parseModelParameterCountBillions({ modelId: id }),
        contextLimit: options.contextLimit,
        backendType: 'lm_studio',
      }),
    pinnedModels: options.pinnedModels,
    sortOrder: options.sortOrder,
  });
}

/** Sorts built-in/custom ModelProfiles with pinned entries always first. */
export function sortAndPinModelProfiles(
  profiles: readonly ModelProfile[],
  options: {
    pinnedModels?: readonly string[];
    sortOrder?: ModelSortOrder;
    modelIconOverrides?: Record<string, ModelOrigin>;
    contextLimit?: number;
  } = {},
): ModelProfile[] {
  return sortWithPinned(profiles, {
    getKey: (m) => m.id,
    getDisplayName: (m) => m.name,
    getOrigin: (m) =>
      resolveModelOrigin(
        {
          modelId: m.id,
          profileName: m.name,
          architecture: m.architecture,
          backendType: m.backendType,
        },
        options.modelIconOverrides,
      ),
    getParamBillions: (m) =>
      parseModelParameterCountBillions({
        modelId: m.id,
        profileName: m.name,
        fileSizeBytes: m.fileSizeBytes,
      }),
    getBestFitScore: (m) =>
      computeModelBestFitScore({
        modelId: m.id,
        profileName: m.name,
        origin: resolveModelOrigin(
          {
            modelId: m.id,
            profileName: m.name,
            architecture: m.architecture,
            backendType: m.backendType,
          },
          options.modelIconOverrides,
        ),
        paramBillions: parseModelParameterCountBillions({
          modelId: m.id,
          profileName: m.name,
          fileSizeBytes: m.fileSizeBytes,
        }),
        contextLimit: options.contextLimit ?? m.contextLimit,
        backendType: m.backendType,
      }),
    pinnedModels: options.pinnedModels,
    sortOrder: options.sortOrder,
  });
}
