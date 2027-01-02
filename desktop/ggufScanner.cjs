const fs = require('node:fs');
const path = require('node:path');
const { detectEffortSupportFromTemplate } = require('./localEffortControl.cjs');

const GGUF_MAGIC = Buffer.from([0x47, 0x47, 0x55, 0x46]); // "GGUF"
const DEFAULT_MAX_SCAN_DEPTH = 6;
const DEFAULT_HEADER_READ_BYTES = 4 * 1024 * 1024;
const MAX_HEADER_READ_BYTES = 16 * 1024 * 1024;
const MAX_SCANNED_FILES = 1000;

const SKIP_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '__pycache__',
  '.venv',
  'venv',
  'site-packages',
  'appdata',
  '.cache',
  '.unsloth',
  '.gemini',
  '.npm',
  'tmp',
  'temp',
  '$recycle.bin',
  'system volume information',
]);

const FILE_TYPE_QUANT_TABLE = {
  0: 'F32',
  1: 'F16',
  2: 'Q4_0',
  3: 'Q4_1',
  7: 'Q8_0',
  8: 'Q5_0',
  9: 'Q5_1',
  10: 'Q2_K',
  11: 'Q3_K_S',
  12: 'Q3_K_M',
  13: 'Q3_K_L',
  14: 'Q4_K_S',
  15: 'Q4_K_M',
  16: 'Q5_K_S',
  17: 'Q5_K_M',
  18: 'Q6_K',
  19: 'IQ2_XXS',
  20: 'IQ2_XS',
  21: 'IQ3_XXS',
  22: 'IQ1_S',
  23: 'IQ4_NL',
  24: 'IQ3_S',
  25: 'IQ3_M',
  26: 'IQ2_S',
  27: 'IQ2_M',
  28: 'IQ4_XS',
  29: 'IQ1_M',
  30: 'BF16',
  31: 'Q4_0_4_4',
  32: 'BF16',
  36: 'TQ1_0',
  37: 'TQ2_0',
};

const NON_CHAT_ARCH_SET = new Set([
  'bert',
  'nomic-bert',
  'jina-bert-v2',
  't5',
  't5encoder',
  'wav2vec2',
  'whisper',
]);

const QUANT_FILENAME_PATTERNS = [
  ['iq4_xs', 'IQ4_XS'],
  ['iq4_nl', 'IQ4_NL'],
  ['iq3_xxs', 'IQ3_XXS'],
  ['iq3_xs', 'IQ3_XS'],
  ['iq3_s', 'IQ3_S'],
  ['iq3_m', 'IQ3_M'],
  ['iq2_xxs', 'IQ2_XXS'],
  ['iq2_xs', 'IQ2_XS'],
  ['iq2_s', 'IQ2_S'],
  ['iq2_m', 'IQ2_M'],
  ['iq1_s', 'IQ1_S'],
  ['iq1_m', 'IQ1_M'],
  ['q8_0', 'Q8_0'],
  ['q6_k_l', 'Q6_K_L'],
  ['q6_k', 'Q6_K'],
  ['q5_k_l', 'Q5_K_L'],
  ['q5_k_m', 'Q5_K_M'],
  ['q5_k_s', 'Q5_K_S'],
  ['q5_1', 'Q5_1'],
  ['q5_0', 'Q5_0'],
  ['q4_k_l', 'Q4_K_L'],
  ['q4_k_m', 'Q4_K_M'],
  ['q4_k_s', 'Q4_K_S'],
  ['q4_1', 'Q4_1'],
  ['q4_0', 'Q4_0'],
  ['q3_k_l', 'Q3_K_L'],
  ['q3_k_m', 'Q3_K_M'],
  ['q3_k_s', 'Q3_K_S'],
  ['q2_k_l', 'Q2_K_L'],
  ['q2_k', 'Q2_K'],
  ['ptq1_0', 'PTQ1_0'],
  ['ptq1_g', 'PTQ1_G'],
  ['ptq1g', 'PTQ1_G'],
  ['pq2_0', 'PQ2_0'],
  ['nvfp4', 'NVFP4'],
  ['q2_0', 'Q2_0'],
  ['tq2_0', 'TQ2_0'],
  ['tq1_0', 'TQ1_0'],
  ['bf16', 'BF16'],
  ['f16', 'F16'],
  ['f32', 'F32'],
];

const SHARD_RE = /^(.+)-(\d{5})-of-(\d{5})\.gguf$/i;
const MMPROJ_PREFIX_RE = /^mmproj[-_.]/i;
const MMPROJ_INFIX_RE = /[-_.]mmproj(?:[-_.]|$)/i;

function isInsideRoot(realRoot, targetPath) {
  const rel = path.relative(realRoot, targetPath);
  if (!rel) return true;
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function validateFolderRoot(rawRoot) {
  if (typeof rawRoot !== 'string' || !rawRoot.trim()) {
    return { ok: false, error: 'GGUF models folder path is required.' };
  }
  const trimmed = rawRoot.trim();
  if (trimmed.includes('\0')) {
    return { ok: false, error: 'Folder path contains invalid null byte.' };
  }
  const resolved = path.resolve(trimmed);
  if (path.parse(resolved).root === resolved) {
    return {
      ok: false,
      error: `Refusing to scan an entire drive or filesystem root ('${resolved}'). Choose a specific models folder.`,
    };
  }
  if (!fs.existsSync(resolved)) {
    return { ok: false, error: `Folder does not exist: ${resolved}` };
  }
  let realRoot;
  try {
    realRoot = fs.realpathSync(resolved);
  } catch (err) {
    return {
      ok: false,
      error: `Cannot resolve folder '${resolved}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  let stat;
  try {
    stat = fs.statSync(realRoot);
  } catch (err) {
    return {
      ok: false,
      error: `Cannot inspect folder '${realRoot}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!stat.isDirectory()) {
    return { ok: false, error: `Path is not a directory: ${realRoot}` };
  }
  return { ok: true, root: realRoot };
}

class BinaryCursor {
  constructor(buffer) {
    this.buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    this.offset = 0;
  }

  ensure(n) {
    if (this.offset + n > this.buf.length) {
      const err = new Error(
        `Unexpected EOF while reading GGUF header (needed ${n} bytes at offset ${this.offset}).`,
      );
      err.code = 'GGUF_TRUNCATED';
      throw err;
    }
  }

  readBytes(n) {
    this.ensure(n);
    const slice = this.buf.subarray(this.offset, this.offset + n);
    this.offset += n;
    return slice;
  }

  readU8() {
    this.ensure(1);
    const v = this.buf.readUInt8(this.offset);
    this.offset += 1;
    return v;
  }

  readI8() {
    this.ensure(1);
    const v = this.buf.readInt8(this.offset);
    this.offset += 1;
    return v;
  }

  readU16() {
    this.ensure(2);
    const v = this.buf.readUInt16LE(this.offset);
    this.offset += 2;
    return v;
  }

  readI16() {
    this.ensure(2);
    const v = this.buf.readInt16LE(this.offset);
    this.offset += 2;
    return v;
  }

  readU32() {
    this.ensure(4);
    const v = this.buf.readUInt32LE(this.offset);
    this.offset += 4;
    return v;
  }

  readI32() {
    this.ensure(4);
    const v = this.buf.readInt32LE(this.offset);
    this.offset += 4;
    return v;
  }

  readF32() {
    this.ensure(4);
    const v = this.buf.readFloatLE(this.offset);
    this.offset += 4;
    return v;
  }

  readU64Number() {
    this.ensure(8);
    const big = this.buf.readBigUInt64LE(this.offset);
    this.offset += 8;
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error(`Corrupt GGUF header: uint64 value ${big.toString()} exceeds safe integer bound.`);
    }
    return Number(big);
  }

  readI64Number() {
    this.ensure(8);
    const big = this.buf.readBigInt64LE(this.offset);
    this.offset += 8;
    if (big > BigInt(Number.MAX_SAFE_INTEGER) || big < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new Error(`Corrupt GGUF header: int64 value ${big.toString()} exceeds safe integer bound.`);
    }
    return Number(big);
  }

  readF64() {
    this.ensure(8);
    const v = this.buf.readDoubleLE(this.offset);
    this.offset += 8;
    return v;
  }

  skip(n) {
    this.ensure(n);
    this.offset += n;
  }

  readU64OrU32(version) {
    return version === 1 ? this.readU32() : this.readU64Number();
  }

  readString(version) {
    const len = this.readU64OrU32(version);
    if (len > 10 * 1024 * 1024) {
      throw new Error(`Corrupt GGUF header: string length ${len} exceeds 10MB safety bound.`);
    }
    const raw = this.readBytes(len);
    return raw.toString('utf8');
  }
}

function readGgufValue(cursor, valType, key, version) {
  switch (valType) {
    case 0:
      return cursor.readU8();
    case 1:
      return cursor.readI8();
    case 2:
      return cursor.readU16();
    case 3:
      return cursor.readI16();
    case 4:
      return cursor.readU32();
    case 5:
      return cursor.readI32();
    case 6:
      return cursor.readF32();
    case 7:
      return cursor.readU8() !== 0;
    case 8:
      return cursor.readString(version);
    case 9: {
      const elemType = cursor.readU32();
      const arrayLen = cursor.readU64OrU32(version);
      if ((key.endsWith('.tokens') || arrayLen > 2000) && elemType === 8) {
        for (let i = 0; i < arrayLen; i += 1) {
          const strLen = cursor.readU64OrU32(version);
          cursor.skip(strLen);
        }
        return `[${arrayLen} strings skipped]`;
      }
      if (arrayLen > 5000) {
        if (elemType === 9) {
          for (let i = 0; i < arrayLen; i += 1) {
            readGgufValue(cursor, 9, key, version);
          }
          return `[${arrayLen} nested arrays skipped]`;
        }
        const elemSize =
          elemType === 0 || elemType === 1 || elemType === 7
            ? 1
            : elemType === 2 || elemType === 3
              ? 2
              : elemType === 10 || elemType === 11 || elemType === 12
                ? 8
                : 4;
        const totalSkip = arrayLen * elemSize;
        if (!Number.isSafeInteger(totalSkip)) {
          throw new Error('Corrupt GGUF header: array byte size exceeds safe bound.');
        }
        cursor.skip(totalSkip);
        return `[${arrayLen} items skipped]`;
      }
      const arr = [];
      for (let i = 0; i < arrayLen; i += 1) {
        arr.push(readGgufValue(cursor, elemType, key, version));
      }
      return arr;
    }
    case 10:
      return cursor.readU64Number();
    case 11:
      return cursor.readI64Number();
    case 12:
      return cursor.readF64();
    default:
      throw new Error(`Unknown GGUF metadata value type: ${valType}`);
  }
}

function fileTypeToQuantization(fileType) {
  return FILE_TYPE_QUANT_TABLE[fileType] || 'Unknown';
}

function detectQuantizationFromFilename(filename) {
  const lower = String(filename || '').toLowerCase();
  for (const [needle, label] of QUANT_FILENAME_PATTERNS) {
    if (lower.includes(needle)) return label;
  }
  return undefined;
}

function inferChatTemplateFromArchitecture(architecture, rawTemplate) {
  if (rawTemplate) {
    if (rawTemplate.includes('<|start_header_id|>')) return 'Llama3';
    if (rawTemplate.includes('<|im_start|>')) return 'ChatML';
    if (rawTemplate.includes('<start_of_turn>')) return 'Gemma';
    if (rawTemplate.includes('[INST]')) return 'Mistral';
  }
  const arch = String(architecture || '').toLowerCase();
  if (arch.includes('qwen') || arch.includes('phi')) return 'ChatML';
  if (arch.includes('llama')) return 'Llama3';
  if (arch.includes('mistral')) return 'Mistral';
  if (arch.includes('gemma')) return 'Gemma';
  return 'ChatML';
}

function isUtilityNonChatFilename(nameOrFilename) {
  const trimmed = String(nameOrFilename || '').trim();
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

function isMmprojFilename(filename) {
  const base = path.basename(String(filename || ''));
  return MMPROJ_PREFIX_RE.test(base) || MMPROJ_INFIX_RE.test(base);
}

function parseGgufHeaderFromBuffer(buffer, totalFileSize, defaultName) {
  const cursor = new BinaryCursor(buffer);
  const magic = cursor.readBytes(4);
  if (!magic.equals(GGUF_MAGIC)) {
    throw new Error('Invalid GGUF format: expected magic header "GGUF".');
  }

  const version = cursor.readU32();
  if (version !== 1 && version !== 2 && version !== 3) {
    throw new Error(`Unsupported GGUF version: ${version}. Supported versions are 1, 2, and 3.`);
  }

  const tensorCount = cursor.readU64OrU32(version);
  const kvCount = cursor.readU64OrU32(version);
  if (kvCount > 100_000) {
    throw new Error(`Corrupt GGUF header: metadata KV count (${kvCount}) exceeds safety bound.`);
  }

  const kvMap = new Map();
  let hasClipOrVisionKeys = false;
  for (let i = 0; i < kvCount; i += 1) {
    const key = cursor.readString(version);
    const valType = cursor.readU32();
    const val = readGgufValue(cursor, valType, key, version);
    kvMap.set(key, val);
    if (key.startsWith('clip.') || key.startsWith('vision.')) {
      hasClipOrVisionKeys = true;
    }
  }

  let architecture =
    typeof kvMap.get('general.architecture') === 'string'
      ? kvMap.get('general.architecture')
      : '';
  if (!architecture) {
    for (const key of kvMap.keys()) {
      if (key.endsWith('.context_length')) {
        architecture = key.slice(0, -'.context_length'.length);
        break;
      }
    }
  }
  if (!architecture) architecture = 'unknown';

  const name =
    typeof kvMap.get('general.name') === 'string' && kvMap.get('general.name').trim()
      ? kvMap.get('general.name').trim()
      : String(defaultName || 'model').replace(/\.gguf$/i, '');

  let rawCtx = kvMap.get(`${architecture}.context_length`);
  if (rawCtx === undefined) {
    for (const [k, v] of kvMap.entries()) {
      if (k.endsWith('.context_length') && typeof v === 'number') {
        rawCtx = v;
        break;
      }
    }
  }
  if (rawCtx === undefined) {
    rawCtx = kvMap.get('general.context_length');
  }
  const contextLength = typeof rawCtx === 'number' && rawCtx >= 256 ? Math.floor(rawCtx) : 4096;

  const rawFileType = kvMap.get('general.file_type');
  let quantization =
    typeof rawFileType === 'number' ? fileTypeToQuantization(rawFileType) : 'Unknown';
  const filenameQuant = detectQuantizationFromFilename(defaultName);
  if (quantization === 'Unknown') {
    quantization = filenameQuant || 'Unknown';
  } else if (quantization === 'TQ1_0' && /ptq1[_-]?0/i.test(defaultName)) {
    quantization = 'PTQ1_0';
  } else if (
    (quantization === 'BF16' || quantization === 'F16') &&
    filenameQuant &&
    filenameQuant !== 'BF16' &&
    filenameQuant !== 'F16'
  ) {
    // Dynamic/mixed quants (e.g. Unsloth UD-IQ4_XS) sometimes stamp BF16/F16 as general.file_type.
    quantization = filenameQuant;
  }

  const chatTemplate =
    typeof kvMap.get('tokenizer.chat_template') === 'string'
      ? kvMap.get('tokenizer.chat_template')
      : undefined;
  const effortSupport = detectEffortSupportFromTemplate(chatTemplate);

  const getArchVal = (suffix) => {
    let val = kvMap.get(`${architecture}.${suffix}`);
    if (val === undefined) {
      for (const [k, v] of kvMap.entries()) {
        if (k.endsWith(`.${suffix}`) && v !== undefined) {
          val = v;
          break;
        }
      }
    }
    return val;
  };
  const getArchNum = (suffix) => {
    const val = getArchVal(suffix);
    return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : 0;
  };

  const blockCount = Math.floor(getArchNum('block_count'));
  const embeddingLength = Math.floor(getArchNum('embedding_length'));
  const headCount = Math.floor(getArchNum('attention.head_count'));
  const rawHeadCountKv = getArchVal('attention.head_count_kv');
  const headCountKvArr = Array.isArray(rawHeadCountKv)
    ? rawHeadCountKv.map((n) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0))
    : null;
  const maxHeadCountKvFromArr = headCountKvArr
    ? headCountKvArr.reduce((acc, n) => Math.max(acc, n), 0)
    : 0;
  const headCountKv =
    Math.floor(getArchNum('attention.head_count_kv')) || maxHeadCountKvFromArr || headCount;
  const derivedHeadDim = headCount > 0 && embeddingLength > 0 ? Math.floor(embeddingLength / headCount) : 0;
  const keyLength = Math.floor(getArchNum('attention.key_length')) || derivedHeadDim;
  const valueLength = Math.floor(getArchNum('attention.value_length')) || keyLength;

  // Hybrid sliding-window attention (e.g. Gemma 4): most layers hold only a fixed
  // `sliding_window`-token KV cache, while only global layers scale with full ctx.
  const swaWindow = Math.floor(getArchNum('attention.sliding_window'));
  const rawSwaPattern = getArchVal('attention.sliding_window_pattern');
  const swaPatternArr =
    Array.isArray(rawSwaPattern) && rawSwaPattern.length > 0 && rawSwaPattern.every((v) => typeof v === 'boolean')
      ? rawSwaPattern
      : null;
  const swaKeyLength = Math.floor(getArchNum('attention.key_length_swa')) || keyLength;
  const swaValueLength = Math.floor(getArchNum('attention.value_length_swa')) || swaKeyLength;

  // Hybrid recurrent / SSM + full-attention models (e.g. Qwen 3.5 / Gated DeltaNet):
  // only the full-attention layers hold a growing KV cache; recurrent layers use a
  // tiny constant-size state.
  const rawRecurrent = getArchVal('attention.recurrent_layers');
  const recurrentArr =
    Array.isArray(rawRecurrent) && rawRecurrent.length > 0
      ? rawRecurrent.map((v) => v === true || (typeof v === 'number' && v !== 0))
      : null;
  const fullAttnInterval = Math.floor(getArchNum('full_attention_interval'));

  let hybridKvFields = null;
  if (blockCount > 0 && swaWindow > 0 && swaPatternArr) {
    let globalLayerCount = 0;
    let swaLayerCount = 0;
    let globalKvSum = 0;
    let swaKvSum = 0;
    for (let i = 0; i < Math.min(blockCount, swaPatternArr.length); i += 1) {
      const layerKv =
        headCountKvArr && i < headCountKvArr.length ? headCountKvArr[i] : headCountKv;
      if (swaPatternArr[i]) {
        swaLayerCount += 1;
        swaKvSum += layerKv;
      } else {
        globalLayerCount += 1;
        globalKvSum += layerKv;
      }
    }
    hybridKvFields = {
      globalLayerCount,
      globalHeadCountKv: globalLayerCount > 0 ? Math.round((globalKvSum / globalLayerCount) * 100) / 100 : 0,
      swaLayerCount,
      swaHeadCountKv: swaLayerCount > 0 ? Math.round((swaKvSum / swaLayerCount) * 100) / 100 : 0,
      swaWindow,
      swaKeyLength,
      swaValueLength,
    };
  } else if (blockCount > 0 && recurrentArr) {
    let globalLayerCount = 0;
    let globalKvSum = 0;
    for (let i = 0; i < Math.min(blockCount, recurrentArr.length); i += 1) {
      if (!recurrentArr[i]) {
        const layerKv =
          headCountKvArr && i < headCountKvArr.length ? headCountKvArr[i] : headCountKv;
        globalLayerCount += 1;
        globalKvSum += layerKv;
      }
    }
    if (globalLayerCount > 0) {
      hybridKvFields = {
        globalLayerCount,
        globalHeadCountKv: Math.round((globalKvSum / globalLayerCount) * 100) / 100,
      };
    }
  } else if (blockCount > 0 && fullAttnInterval > 1) {
    const globalLayerCount = Math.max(1, Math.floor(blockCount / fullAttnInterval));
    hybridKvFields = {
      globalLayerCount,
      globalHeadCountKv: headCountKv,
    };
  } else if (blockCount > 0 && typeof getArchVal('layer_pattern') === 'string') {
    // Hybrid Mamba/SSM + attention patterns (e.g. Dory 2.0): only `*` layers hold a growing KV cache.
    const pattern = getArchVal('layer_pattern');
    const inputCount = Math.floor(getArchNum('input_layer_count'));
    const recCount = Math.floor(getArchNum('recurrent_layer_count'));
    const numLoops = Math.max(1, Math.floor(getArchNum('num_loops')) || 1);
    const perLoopKv = getArchVal('recurrent_kv_cache_mode') === 'per_loop';
    let effectiveGlobalLayers = 0;
    for (let i = 0; i < Math.min(blockCount, pattern.length); i += 1) {
      if (pattern[i] !== '*') continue;
      const inRecurrentBand = recCount > 0 && i >= inputCount && i < inputCount + recCount;
      effectiveGlobalLayers += perLoopKv && inRecurrentBand ? numLoops : 1;
    }
    if (effectiveGlobalLayers > 0) {
      hybridKvFields = {
        globalLayerCount: effectiveGlobalLayers,
        globalHeadCountKv: headCountKv,
      };
    }
  } else if (blockCount > 0 && headCountKvArr && headCountKvArr.length > 0) {
    const sumKv = headCountKvArr.slice(0, blockCount).reduce((acc, n) => acc + n, 0);
    const avgKv = Math.round((sumKv / Math.min(blockCount, headCountKvArr.length)) * 100) / 100;
    if (avgKv > 0) {
      hybridKvFields = {
        globalLayerCount: blockCount,
        globalHeadCountKv: avgKv,
      };
    }
  }

  const kvGeometry =
    blockCount > 0 && headCountKv > 0 && keyLength > 0 && valueLength > 0
      ? {
          blockCount,
          headCountKv,
          keyLength,
          valueLength,
          ...(hybridKvFields || {}),
        }
      : undefined;

  const archLower = architecture.toLowerCase();
  const expertCount = Math.floor(getArchNum('expert_count'));
  const expertUsedCount = Math.floor(getArchNum('expert_used_count'));
  const splitCount = Number(kvMap.get('split.count') || 0);
  let hasPleKey =
    archLower === 'qwen4' ||
    archLower === 'qwen4exp' ||
    /qwen[-_\s]*4/i.test(String(name || ''));
  if (!hasPleKey) {
    for (const k of kvMap.keys()) {
      if (/per_layer_token_embd|\bengram\b|\bple\./i.test(k)) {
        hasPleKey = true;
        break;
      }
    }
  }
  const hasPleTable =
    hasPleKey &&
    (splitCount >= 2 ||
      archLower === 'qwen4' ||
      archLower === 'qwen4exp' ||
      kvMap.has('qwen4.per_layer_token_embd'));
  const moeInfo =
    expertCount > 1 || hasPleTable
      ? {
          isMoe: expertCount > 1,
          ...(expertCount > 1 ? { expertCount } : {}),
          ...(expertUsedCount > 0 ? { expertUsedCount } : {}),
          ...(hasPleTable ? { hasPleTable: true } : {}),
        }
      : undefined;
  const generalType =
    typeof kvMap.get('general.type') === 'string' ? kvMap.get('general.type').toLowerCase() : '';
  const hasClipProjectorFlag =
    kvMap.get('clip.has_vision_encoder') === true ||
    kvMap.get('clip.has_llava_projector') === true ||
    archLower === 'clip' ||
    archLower === 'projector' ||
    archLower === 'mmproj' ||
    (hasClipOrVisionKeys && !chatTemplate && !kvMap.has(`${architecture}.context_length`));
  const isProjector = hasClipProjectorFlag || isMmprojFilename(defaultName);
  const isEmbedding =
    !isProjector &&
    (NON_CHAT_ARCH_SET.has(archLower) ||
      generalType === 'embedding' ||
      generalType === 'rerank' ||
      isUtilityNonChatFilename(defaultName) ||
      isUtilityNonChatFilename(name));

  return {
    name,
    architecture,
    quantization,
    contextLength,
    fileSizeBytes: totalFileSize,
    tensorCount,
    chatTemplate,
    effortSupport,
    inferredTemplateType: inferChatTemplateFromArchitecture(architecture, chatTemplate),
    version,
    isProjector,
    isEmbedding,
    hasVisionKeys: hasClipOrVisionKeys,
    ...(kvGeometry ? { kvGeometry } : {}),
    ...(moeInfo ? { moeInfo } : {}),
  };
}

function readHeaderSliceSync(filePath, maxBytes) {
  const stat = fs.statSync(filePath);
  const readLen = Math.min(stat.size, maxBytes);
  const buf = Buffer.allocUnsafe(readLen);
  const fd = fs.openSync(filePath, 'r');
  try {
    let totalRead = 0;
    while (totalRead < readLen) {
      const bytesRead = fs.readSync(fd, buf, totalRead, readLen - totalRead, totalRead);
      if (bytesRead <= 0) break;
      totalRead += bytesRead;
    }
    return {
      buffer: totalRead === readLen ? buf : buf.subarray(0, totalRead),
      fileSizeBytes: stat.size,
    };
  } finally {
    fs.closeSync(fd);
  }
}

function parseGgufHeaderFromFile(filePath) {
  const filename = path.basename(filePath);
  const first = readHeaderSliceSync(filePath, DEFAULT_HEADER_READ_BYTES);
  try {
    return parseGgufHeaderFromBuffer(first.buffer, first.fileSizeBytes, filename);
  } catch (err) {
    if (err && err.code === 'GGUF_TRUNCATED' && first.fileSizeBytes > DEFAULT_HEADER_READ_BYTES) {
      const wider = readHeaderSliceSync(filePath, MAX_HEADER_READ_BYTES);
      return parseGgufHeaderFromBuffer(wider.buffer, wider.fileSizeBytes, filename);
    }
    throw err;
  }
}

function normalizeStemTokens(rawName) {
  const withoutExt = String(rawName || '')
    .replace(/\.gguf$/i, '')
    .replace(/-\d{5}-of-\d{5}$/i, '');
  const parts = withoutExt
    .toLowerCase()
    .split(/[^a-z0-9.]+/)
    .filter(Boolean);
  const stripSet = new Set([
    'mmproj',
    'gguf',
    'f16',
    'f32',
    'bf16',
    'q8_0',
    'q6_k',
    'q5_k_m',
    'q5_k_s',
    'q4_k_m',
    'q4_k_s',
    'q4_0',
    'q3_k_m',
    'q3_k_s',
    'q3_k_l',
    'q2_k',
    'q2_0',
    'iq4_xs',
    'iq4_nl',
    'instruct',
    'chat',
    'it',
    'hf',
  ]);
  // Also strip compound quant tokens like q4, k, m if split or q2_0 -> q2_0 wasn't split if underscore kept,
  // wait: split(/[^a-z0-9.]+/) splits underscore, so handle underscores cleanly first:
  const underscorePreserved = withoutExt
    .toLowerCase()
    .replace(/(?:^|[-_.])(?:iq\d+_[a-z0-9]+|q\d+_[a-z0-9_]+|tq\d+_[a-z0-9]+|bf16|f16|f32)(?=$|[-_.])/gi, ' ')
    .replace(/(?:^|[-_.])mmproj(?=$|[-_.])/gi, ' ');
  const tokens = underscorePreserved
    .split(/[^a-z0-9.]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !stripSet.has(t));
  if (tokens.length > 0) return tokens;
  return parts.filter((t) => !stripSet.has(t));
}

function isGenericMmprojFilename(filename) {
  const tokens = normalizeStemTokens(filename);
  return tokens.length === 0;
}

function scoreMmprojPair(modelEntry, mmprojEntry) {
  const modelDir = path.dirname(modelEntry.modelPath);
  const mmprojDir = path.dirname(mmprojEntry.path);
  const sameDir = modelDir === mmprojDir;
  const parentOfMmproj = path.dirname(mmprojDir) === modelDir;
  const sameParent = path.dirname(modelDir) === path.dirname(mmprojDir);

  if (!sameDir && !parentOfMmproj && !sameParent) {
    return -1;
  }

  const mTokens = normalizeStemTokens(modelEntry.filename);
  const pTokens = normalizeStemTokens(mmprojEntry.filename);

  if (pTokens.length === 0) {
    // Generic mmproj-F16.gguf / mmproj-F32.gguf — only allowed in same dir (or direct child mmproj dir),
    // and caller enforces single-model/family rule in that dir.
    return sameDir ? 10 : parentOfMmproj ? 5 : -1;
  }

  const mJoined = mTokens.join('-');
  const pJoined = pTokens.join('-');
  if (mJoined && pJoined && mJoined === pJoined) {
    return sameDir ? 1000 : 800;
  }

  const mSet = new Set(mTokens);
  let overlap = 0;
  for (const tok of pTokens) {
    if (mSet.has(tok)) overlap += 1;
  }
  if (overlap === 0) return -1;

  const coverage = overlap / Math.max(1, pTokens.length);
  const jaccard = overlap / (mTokens.length + pTokens.length - overlap);
  if (coverage < 0.6 && overlap < 2) {
    return -1;
  }

  const dirBonus = sameDir ? 200 : parentOfMmproj ? 100 : 40;
  return dirBonus + Math.round(coverage * 100 + jaccard * 80 + overlap * 10);
}

function pairMmprojFiles(chatModels, mmprojEntries) {
  if (!Array.isArray(chatModels) || chatModels.length === 0) return [];
  if (!Array.isArray(mmprojEntries) || mmprojEntries.length === 0) {
    return chatModels.map((m) => ({ ...m, mmprojPath: undefined, visionSupported: false }));
  }

  // Count how many chat models share each directory (for generic mmproj-F16.gguf fallback)
  const dirModelCount = new Map();
  const dirFamilySet = new Map();
  for (const m of chatModels) {
    const dir = path.dirname(m.modelPath);
    dirModelCount.set(dir, (dirModelCount.get(dir) || 0) + 1);
    const stemKey = normalizeStemTokens(m.filename).join('-');
    if (!dirFamilySet.has(dir)) dirFamilySet.set(dir, new Set());
    dirFamilySet.get(dir).add(stemKey);
  }

  return chatModels.map((model) => {
    const modelDir = path.dirname(model.modelPath);
    const modelsInDir = dirModelCount.get(modelDir) || 0;
    const familiesInDir = dirFamilySet.get(modelDir)?.size || 0;
    const allowGenericInDir = modelsInDir === 1 || familiesInDir === 1;

    let bestMatch = null;
    let bestScore = -1;

    for (const mmproj of mmprojEntries) {
      const generic = isGenericMmprojFilename(mmproj.filename);
      if (generic && !allowGenericInDir) {
        continue;
      }
      const score = scoreMmprojPair(model, mmproj);
      if (score > bestScore) {
        bestScore = score;
        bestMatch = mmproj;
      }
    }

    return {
      ...model,
      mmprojPath: bestMatch ? bestMatch.path : undefined,
      mmprojSizeBytes: bestMatch ? bestMatch.sizeBytes : undefined,
      visionSupported: Boolean(bestMatch),
    };
  });
}

function shouldSkipDirectory(entryName) {
  if (!entryName) return true;
  if (entryName.startsWith('.')) return true;
  return SKIP_DIR_NAMES.has(entryName.toLowerCase());
}

function collectGgufFilesSync(realRoot, maxDepth) {
  const results = [];
  const visitedDirs = new Set();

  const walk = (dirPath, depth) => {
    if (results.length >= MAX_SCANNED_FILES) return;
    let realDir;
    try {
      realDir = fs.realpathSync(dirPath);
    } catch {
      return;
    }
    if (!isInsideRoot(realRoot, realDir)) return;
    if (visitedDirs.has(realDir)) return;
    visitedDirs.add(realDir);

    let entries;
    try {
      entries = fs.readdirSync(realDir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (results.length >= MAX_SCANNED_FILES) break;
      const fullPath = path.join(realDir, entry.name);

      if (entry.isDirectory()) {
        if (depth < maxDepth && !shouldSkipDirectory(entry.name)) {
          walk(fullPath, depth + 1);
        }
        continue;
      }

      if (entry.isSymbolicLink()) {
        try {
          const targetReal = fs.realpathSync(fullPath);
          if (!isInsideRoot(realRoot, targetReal)) continue;
          const st = fs.statSync(targetReal);
          if (st.isDirectory()) {
            if (depth < maxDepth && !shouldSkipDirectory(entry.name)) {
              walk(targetReal, depth + 1);
            }
            continue;
          }
          if (st.isFile() && entry.name.toLowerCase().endsWith('.gguf') && !entry.name.startsWith('.')) {
            results.push({
              path: targetReal,
              relativePath: path.relative(realRoot, fullPath).replace(/\\/g, '/'),
              filename: entry.name,
              dir: realDir,
              sizeBytes: st.size,
              mtimeMs: st.mtimeMs,
            });
          }
        } catch {
          // Ignore broken symlinks
        }
        continue;
      }

      if (entry.isFile() && entry.name.toLowerCase().endsWith('.gguf') && !entry.name.startsWith('.')) {
        try {
          const st = fs.statSync(fullPath);
          results.push({
            path: fullPath,
            relativePath: path.relative(realRoot, fullPath).replace(/\\/g, '/'),
            filename: entry.name,
            dir: realDir,
            sizeBytes: st.size,
            mtimeMs: st.mtimeMs,
          });
        } catch {
          // Ignore unreadable file
        }
      }
    }
  };

  walk(realRoot, 0);
  return results;
}

const GENERIC_REPO_SUBDIRS = new Set([
  'gguf',
  'weights',
  'models',
  'quant',
  'quants',
  'quantized',
]);

function cleanGgufBaseName(rawName) {
  let cleaned = String(rawName || '').trim();
  if (!cleaned) return '';
  cleaned = cleaned
    .replace(/\.gguf$/i, '')
    .replace(/[-_.]\d{5}[-_]of[-_]\d{5}$/i, '');

  for (let i = 0; i < 4; i += 1) {
    const next = cleaned
      .replace(/[-_.]gguf$/i, '')
      .replace(/(?:[-_.]ud)?[-_.](?:iq\d+_[a-z0-9]+|q\d+_[a-z0-9_]+|tq\d+_[a-z0-9]+|bf16|f16|f32)$/i, '');
    if (next === cleaned || !next.trim()) break;
    cleaned = next.trim();
  }
  return cleaned.replace(/^[-_.\s]+|[-_.\s]+$/g, '');
}

function extractRepoDisplayName(relativePath, filename, internalGeneralName) {
  const normalizedRel = String(relativePath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  const parts = normalizedRel ? normalizedRel.split('/').filter(Boolean) : [];
  const effectiveFilename = filename || (parts.length > 0 ? parts[parts.length - 1] : '');
  const fileStem = cleanGgufBaseName(effectiveFilename);

  if (parts.length >= 3) {
    let repoIdx = parts.length - 2;
    if (repoIdx > 1 && GENERIC_REPO_SUBDIRS.has(parts[repoIdx].toLowerCase())) {
      repoIdx -= 1;
    }
    const repoName = cleanGgufBaseName(parts[repoIdx]);
    if (repoName) return repoName;
  } else if (parts.length === 2) {
    const folderRaw = parts[0];
    const folderClean = cleanGgufBaseName(folderRaw);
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

  if (fileStem) return fileStem;
  const cleanedInternal = cleanGgufBaseName(internalGeneralName);
  if (cleanedInternal) return cleanedInternal;
  return String(internalGeneralName || effectiveFilename || 'model').replace(/\.gguf$/i, '');
}

function getLowconVersionScore(model) {
  const text = `${model?.name || ''} ${model?.relativePath || ''}`;
  const match = /lowcon[\s_-]*(\d+(?:\.\d+)?)/i.exec(text);
  if (match) {
    const parsed = Number.parseFloat(match[1]);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (/lowcon/i.test(text)) return 0;
  return -1;
}

function compareDiscoveredModels(a, b) {
  const aLowcon = getLowconVersionScore(a);
  const bLowcon = getLowconVersionScore(b);
  if (aLowcon >= 0 && bLowcon < 0) return -1;
  if (bLowcon >= 0 && aLowcon < 0) return 1;
  if (aLowcon >= 0 && bLowcon >= 0 && aLowcon !== bLowcon) {
    return bLowcon - aLowcon;
  }
  const nameCmp = String(a.name || '').localeCompare(String(b.name || ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
  if (nameCmp !== 0) return nameCmp;
  return String(a.relativePath || '').localeCompare(String(b.relativePath || ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

function scanGgufFolder(rootDir, options = {}) {
  const validation = validateFolderRoot(rootDir);
  if (!validation.ok) {
    return {
      ok: false,
      error: validation.error,
      rootDir: typeof rootDir === 'string' ? rootDir : '',
      models: [],
      mmprojFiles: [],
      excludedCount: 0,
    };
  }

  const realRoot = validation.root;
  const maxDepth =
    typeof options.maxDepth === 'number' && Number.isFinite(options.maxDepth)
      ? Math.max(0, Math.min(12, Math.floor(options.maxDepth)))
      : DEFAULT_MAX_SCAN_DEPTH;

  const rawFiles = collectGgufFilesSync(realRoot, maxDepth);

  // Group multi-part shards (`<prefix>-00001-of-0000N.gguf`) before reading headers
  const shardGroups = new Map();
  const singleFiles = [];

  for (const file of rawFiles) {
    const match = SHARD_RE.exec(file.filename);
    if (!match) {
      singleFiles.push({ ...file, shardCount: 1, totalSizeBytes: file.sizeBytes });
      continue;
    }
    const prefix = match[1];
    const shardIndex = Number(match[2]);
    const shardTotal = Number(match[3]);
    const groupKey = `${file.dir}::${prefix.toLowerCase()}::${shardTotal}`;
    let group = shardGroups.get(groupKey);
    if (!group) {
      group = {
        prefix,
        shardTotal,
        totalSizeBytes: 0,
        shards: [],
      };
      shardGroups.set(groupKey, group);
    }
    group.totalSizeBytes += file.sizeBytes;
    group.shards.push({ ...file, shardIndex });
  }

  for (const group of shardGroups.values()) {
    group.shards.sort((a, b) => a.shardIndex - b.shardIndex);
    const firstShard = group.shards.find((s) => s.shardIndex === 1);
    if (!firstShard) {
      // Missing shard 00001; skip incomplete secondary shards
      continue;
    }
    singleFiles.push({
      ...firstShard,
      shardCount: group.shardTotal > 1 ? group.shardTotal : group.shards.length,
      totalSizeBytes: group.totalSizeBytes,
    });
  }

  const mmprojEntries = [];
  const chatCandidates = [];
  let excludedCount = 0;

  for (const file of singleFiles) {
    let parsed = null;
    try {
      parsed = parseGgufHeaderFromFile(file.path);
    } catch {
      parsed = null;
    }

    const fallbackName = file.filename
      .replace(/\.gguf$/i, '')
      .replace(/-\d{5}-of-\d{5}$/i, '');
    const isProjector = parsed ? parsed.isProjector : isMmprojFilename(file.filename);
    if (isProjector) {
      mmprojEntries.push({
        path: file.path,
        relativePath: file.relativePath,
        filename: file.filename,
        sizeBytes: file.totalSizeBytes,
      });
      continue;
    }

    const isNonChat = parsed
      ? parsed.isEmbedding
      : isUtilityNonChatFilename(file.filename);
    if (isNonChat) {
      excludedCount += 1;
      continue;
    }

    let quant =
      (parsed && parsed.quantization && parsed.quantization !== 'Unknown'
        ? parsed.quantization
        : detectQuantizationFromFilename(file.filename)) || 'Unknown';
    if (quant === 'TQ1_0' && /ptq1[_-]?0/i.test(file.filename)) {
      quant = 'PTQ1_0';
    }
    const baseName = extractRepoDisplayName(
      file.relativePath,
      file.filename,
      parsed ? parsed.name : fallbackName,
    );

    chatCandidates.push({
      id: file.relativePath,
      name: baseName,
      filename: file.filename,
      relativePath: file.relativePath,
      modelPath: file.path,
      architecture: (parsed && parsed.architecture) || 'unknown',
      quantization: quant,
      contextLength: (parsed && parsed.contextLength) || 4096,
      fileSizeBytes: file.totalSizeBytes,
      tensorCount: parsed ? parsed.tensorCount : undefined,
      kvGeometry: parsed ? parsed.kvGeometry : undefined,
      moeInfo: parsed ? parsed.moeInfo : undefined,
      chatTemplate: parsed ? parsed.chatTemplate : undefined,
      effortSupport: parsed ? parsed.effortSupport : undefined,
      inferredTemplateType: parsed
        ? parsed.inferredTemplateType
        : inferChatTemplateFromArchitecture('unknown'),
      shardCount: file.shardCount,
      mtimeMs: file.mtimeMs,
    });
  }

  // Disambiguate multiple chat .gguf variants sharing the same repo folder
  const byDir = new Map();
  for (const candidate of chatCandidates) {
    const dir = path.dirname(candidate.modelPath);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(candidate);
  }
  for (const group of byDir.values()) {
    if (group.length <= 1) continue;
    const baseNameCounts = new Map();
    for (const item of group) {
      const key = item.name.toLowerCase();
      baseNameCounts.set(key, (baseNameCounts.get(key) || 0) + 1);
    }
    for (const item of group) {
      if ((baseNameCounts.get(item.name.toLowerCase()) || 0) <= 1) continue;
      const base = item.name;
      const suffix =
        item.quantization && item.quantization !== 'Unknown'
          ? item.quantization
          : cleanGgufBaseName(item.filename) || item.filename.replace(/\.gguf$/i, '');
      item.name = suffix && suffix.toLowerCase() !== base.toLowerCase() ? `${base} · ${suffix}` : base;
    }
    const finalCounts = new Map();
    for (const item of group) {
      const key = item.name.toLowerCase();
      finalCounts.set(key, (finalCounts.get(key) || 0) + 1);
    }
    for (const item of group) {
      if ((finalCounts.get(item.name.toLowerCase()) || 0) <= 1) continue;
      const stem = item.filename
        .replace(/\.gguf$/i, '')
        .replace(/[-_.]\d{5}[-_]of[-_]\d{5}$/i, '');
      const base = item.name.split(' · ')[0];
      item.name = `${base} · ${stem}`;
    }
  }

  const pairedModels = pairMmprojFiles(chatCandidates, mmprojEntries);
  pairedModels.sort(compareDiscoveredModels);

  return {
    ok: true,
    rootDir: realRoot,
    models: pairedModels,
    mmprojFiles: mmprojEntries,
    excludedCount,
  };
}

module.exports = {
  cleanGgufBaseName,
  compareDiscoveredModels,
  detectQuantizationFromFilename,
  extractRepoDisplayName,
  fileTypeToQuantization,
  inferChatTemplateFromArchitecture,
  isMmprojFilename,
  isUtilityNonChatFilename,
  pairMmprojFiles,
  parseGgufHeaderFromBuffer,
  parseGgufHeaderFromFile,
  scanGgufFolder,
  SKIP_DIR_NAMES,
  validateFolderRoot,
};
