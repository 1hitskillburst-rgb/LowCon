const { execFile, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const SD_SERVER_EXE = process.platform === 'win32' ? 'sd-server.exe' : 'sd-server';
const DEFAULT_STARTUP_TIMEOUT_MS = 180000;
const DEFAULT_GENERATE_TIMEOUT_MS = 600000;
const STOP_GRACE_TIMEOUT_MS = 2500;
const HEALTH_POLL_INTERVAL_MS = 400;
const MAX_LOG_LINES = 80;
const MAX_REDIRECTS = 6;
const MAX_SCAN_DEPTH = 4;

const SAFE_ACCOUNT_RE = /^[a-z0-9_-]{1,40}$/;
const SAFE_IMAGE_ID_RE = /^[a-zA-Z0-9_-]{6,64}$/;
const SAFE_HF_REPO_RE = /^[A-Za-z0-9_.-]{1,96}\/[A-Za-z0-9_.-]{1,96}$/;
const SAFE_SIGMAS_RE = /^[A-Za-z0-9._,-]{1,64}$/;

const CURATED_HF_IMAGE_REPOS = [
  {
    id: 'unsloth/Qwen-Image-2.1-GGUF',
    label: 'Qwen-Image-2.1 (Unsloth GGUF)',
    description: 'Quantized DiT weights (Q4_K_M / Q5_K_M / Q6_K) plus VAE — ideal for 12 GB VRAM.',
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
    description: 'Required paired text encoder for Qwen-Image-2.1 (grab Q4_K_M; reusable for chat too).',
    recommendedRole: 'text_encoder',
  },
];

function getLowconDataRoot() {
  if (process.env.LOWCON_DATA_DIR && process.env.LOWCON_DATA_DIR.trim()) {
    return path.resolve(process.env.LOWCON_DATA_DIR.trim());
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'lowcon');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'lowcon');
  }
  const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(xdg, 'lowcon');
}

function getDefaultRuntimeInstallDir() {
  return path.join(getLowconDataRoot(), 'runtimes', 'stable-diffusion-cpp');
}

function getDefaultImageModelsDir() {
  return path.join(getLowconDataRoot(), 'image-models');
}

function getGeneratedImagesRootDir(overrideRoot) {
  if (overrideRoot && typeof overrideRoot === 'string' && overrideRoot.trim()) {
    return path.resolve(overrideRoot.trim());
  }
  return path.join(getLowconDataRoot(), 'generated-images');
}

function sanitizeAccountId(raw) {
  if (typeof raw !== 'string') return 'default';
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!cleaned || !SAFE_ACCOUNT_RE.test(cleaned)) return 'default';
  return cleaned;
}

function getAccountImagesDir(accountId, overrideRoot) {
  return path.join(getGeneratedImagesRootDir(overrideRoot), sanitizeAccountId(accountId));
}

function ensureDirSync(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function isRegularFile(filePath) {
  try {
    return Boolean(filePath) && fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isDirectory(dirPath) {
  try {
    return Boolean(dirPath) && fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function getFileSizeSafe(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function isValidSdServerFilename(filePath) {
  const base = path.basename(filePath).toLowerCase();
  return base === 'sd-server.exe' || base === 'sd-server';
}

function detectBackendVariant(binPath) {
  const dir = path.dirname(binPath);
  try {
    const names = fs.readdirSync(dir).map((n) => n.toLowerCase());
    if (names.some((n) => n.includes('cuda') || n.includes('cublas') || n.includes('cudart'))) {
      return 'cuda';
    }
    if (names.some((n) => n.includes('vulkan'))) {
      return 'vulkan';
    }
    if (names.some((n) => n.includes('metal'))) {
      return 'metal';
    }
    if (names.some((n) => n.includes('rocm') || n.includes('hip'))) {
      return 'rocm';
    }
  } catch {
    // ignore
  }
  const lower = binPath.toLowerCase();
  if (lower.includes('cuda')) return 'cuda';
  if (lower.includes('vulkan')) return 'vulkan';
  if (lower.includes('metal')) return 'metal';
  return 'cpu';
}

function searchBinaryRecursive(dirPath, depth = 0) {
  if (depth > 3 || !isDirectory(dirPath)) return null;
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isFile() && isValidSdServerFilename(entry.name)) {
      return full;
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const found = searchBinaryRecursive(path.join(dirPath, entry.name), depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function findSdServerBinary(customPath, options = {}) {
  const envPath = options.ignoreEnv ? '' : process.env.LOWCON_SD_SERVER_PATH || '';
  const candidates = [];
  if (customPath && typeof customPath === 'string' && customPath.trim()) {
    const resolved = path.resolve(customPath.trim());
    if (isRegularFile(resolved) && isValidSdServerFilename(resolved)) {
      candidates.push({ path: resolved, source: 'custom' });
    } else if (isDirectory(resolved)) {
      const nested = searchBinaryRecursive(resolved);
      if (nested) candidates.push({ path: nested, source: 'custom' });
    } else {
      return {
        found: false,
        error: `Custom sd-server path does not point to a valid ${SD_SERVER_EXE} executable.`,
        searchedDirs: [resolved],
        defaultInstallDir: getDefaultRuntimeInstallDir(),
      };
    }
  }
  if (envPath && isRegularFile(envPath) && isValidSdServerFilename(envPath)) {
    candidates.push({ path: path.resolve(envPath), source: 'env' });
  }

  const runtimeDir = getDefaultRuntimeInstallDir();
  const extraDirs = [
    runtimeDir,
    process.resourcesPath ? path.join(process.resourcesPath, 'bin') : '',
    path.join(__dirname, 'bin'),
    path.join(process.cwd(), 'bin'),
  ].filter(Boolean);

  for (const dir of extraDirs) {
    const found = searchBinaryRecursive(dir);
    if (found) {
      candidates.push({ path: found, source: dir === runtimeDir ? 'managed' : 'bundled' });
    }
  }

  const pathEnv = process.env.PATH || '';
  for (const part of pathEnv.split(path.delimiter)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const candidate = path.join(trimmed, SD_SERVER_EXE);
    if (isRegularFile(candidate)) {
      candidates.push({ path: path.resolve(candidate), source: 'path' });
    }
  }

  if (candidates.length === 0) {
    return {
      found: false,
      searchedDirs: extraDirs,
      defaultInstallDir: runtimeDir,
    };
  }

  const picked = candidates[0];
  return {
    found: true,
    binaryPath: picked.path,
    binDir: path.dirname(picked.path),
    source: picked.source,
    backendVariant: detectBackendVariant(picked.path),
    defaultInstallDir: runtimeDir,
  };
}

function classifyImageModelFile(filePath, relPath = '') {
  const base = path.basename(filePath).toLowerCase();
  const combined = `${relPath} ${base}`.toLowerCase();
  if (!base.endsWith('.gguf') && !base.endsWith('.safetensors')) return 'ignore';
  if (base.includes('mmproj')) return 'vision_projector';
  if (base.includes('vae') || /^ae(\.[a-z0-9]+)?\.safetensors$/i.test(base) || base === 'ae.safetensors') {
    return 'vae';
  }
  if (
    /t5[-_]?xxl|umt5|clip[-_]?[lg]|qwen[-_]?3[-_]?vl|qwen3vl|gemma.*text[-_]?encoder|text[-_]?encoder/i.test(
      combined,
    )
  ) {
    return 'text_encoder';
  }
  if (
    /qwen[-_]?image|flux|sd3|sd[-_]?3\.5|hidream|lumina|chroma|z[-_]?image|wan[-_]?2/i.test(
      combined,
    )
  ) {
    return 'diffusion';
  }
  if (base.endsWith('.safetensors')) {
    return 'checkpoint';
  }
  return 'diffusion';
}

function detectIsTurboModel(nameOrPath) {
  return /\bturbo\b|lightning|schnell|hyper[-_]?sd|\b[48][-_]?step/i.test(String(nameOrPath || ''));
}

function detectQwenImage21(nameOrPath) {
  return /qwen[-_.\s]?image[-_.\s]?2[._-]?1/i.test(String(nameOrPath || ''));
}

function detectFlux3Klein(nameOrPath) {
  return /flux[-_.\s]?3(?:[-_.\s]?image)?[-_.\s]?klein/i.test(String(nameOrPath || ''));
}

function buildModelDisplayName(filename) {
  return filename
    .replace(/\.(gguf|safetensors)$/i, '')
    .replace(/[_]+/g, ' ')
    // Restore underscores inside standard quantization tokens (e.g. Q4_K_M, Q5_K_S, Q8_0, IQ4_XS, PTQ1_G)
    .replace(
      /\b((?:I?Q|TQ|PQ|PTQ)\d)\s+(K|S|M|L|XS|XXS|XL|0|1|G|NL)(?:\s+(S|M|L|XS|XXS|XL|G|0|1))?\b/gi,
      (_m, a, b, c) => (c ? `${a}_${b}_${c}` : `${a}_${b}`),
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function walkModelFiles(rootDir, maxDepth = MAX_SCAN_DEPTH) {
  const results = [];
  if (!isDirectory(rootDir)) return results;
  const visited = new Set();

  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let real;
    try {
      real = fs.realpathSync(dir);
    } catch {
      return;
    }
    if (visited.has(real)) return;
    visited.add(real);

    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        if (lower.endsWith('.gguf') || lower.endsWith('.safetensors')) {
          results.push({
            path: path.resolve(full),
            relativePath: path.relative(rootDir, full).replace(/\\/g, '/'),
            filename: entry.name,
            sizeBytes: getFileSizeSafe(full),
          });
        }
      }
    }
  }
  walk(rootDir, 0);
  return results;
}

function makeStableModelId(filePath) {
  const hash = crypto.createHash('sha1').update(path.resolve(filePath).toLowerCase()).digest('hex').slice(0, 12);
  return `img_${hash}`;
}

function pickBestTextEncoder(modelFile, textEncoders) {
  if (!textEncoders.length) return null;
  const modelKey = `${modelFile.relativePath} ${modelFile.filename}`.toLowerCase();
  const modelDir = path.dirname(modelFile.path).toLowerCase();

  if (detectQwenImage21(modelKey)) {
    const qwenMatches = textEncoders.filter((te) =>
      /qwen[-_]?3[-_]?vl.*8b/i.test(`${te.relativePath} ${te.filename}`),
    );
    const pool = qwenMatches.length
      ? qwenMatches
      : textEncoders.filter((te) => /qwen[-_]?3[-_]?vl|qwen[-_]?2\.5[-_]?vl/i.test(te.filename));
    if (pool.length) {
      pool.sort((a, b) => {
        const aSame = path.dirname(a.path).toLowerCase() === modelDir ? 0 : 1;
        const bSame = path.dirname(b.path).toLowerCase() === modelDir ? 0 : 1;
        if (aSame !== bSame) return aSame - bSame;
        const aQ4 = /q4_k_m|q4_0|q4/i.test(a.filename) ? 0 : 1;
        const bQ4 = /q4_k_m|q4_0|q4/i.test(b.filename) ? 0 : 1;
        if (aQ4 !== bQ4) return aQ4 - bQ4;
        return a.sizeBytes - b.sizeBytes;
      });
      return pool[0];
    }
  }

  if (detectFlux3Klein(modelKey)) {
    const qwen4Matches = textEncoders.filter((te) =>
      /qwen[-_]?3[-_]?vl.*4b/i.test(`${te.relativePath} ${te.filename}`),
    );
    const pool = qwen4Matches.length
      ? qwen4Matches
      : textEncoders.filter((te) => /qwen[-_]?3[-_]?vl/i.test(te.filename));
    if (pool.length) {
      pool.sort((a, b) => {
        const aSame = path.dirname(a.path).toLowerCase() === modelDir ? 0 : 1;
        const bSame = path.dirname(b.path).toLowerCase() === modelDir ? 0 : 1;
        if (aSame !== bSame) return aSame - bSame;
        const aUncensored = /uncensored/i.test(a.filename) ? 0 : 1;
        const bUncensored = /uncensored/i.test(b.filename) ? 0 : 1;
        if (aUncensored !== bUncensored) return aUncensored - bUncensored;
        return b.sizeBytes - a.sizeBytes;
      });
      return pool[0];
    }
  }

  if (/flux/i.test(modelKey)) {
    const t5 = textEncoders.find((te) => /t5[-_]?xxl/i.test(te.filename));
    if (t5) return t5;
  }

  // Same-folder text encoder fallback
  return textEncoders.find((te) => path.dirname(te.path).toLowerCase() === modelDir) || null;
}

function pickBestVae(modelFile, vaes) {
  if (!vaes.length) return null;
  const modelKey = `${modelFile.relativePath} ${modelFile.filename}`.toLowerCase();
  const modelDir = path.dirname(modelFile.path).toLowerCase();

  const sameDir = vaes.filter((v) => path.dirname(v.path).toLowerCase() === modelDir);
  if (detectQwenImage21(modelKey)) {
    const qwenVae =
      sameDir.find((v) => /qwen.*image/i.test(v.filename)) ||
      vaes.find((v) => /qwen.*image.*2[._-]?1/i.test(v.filename)) ||
      vaes.find((v) => /qwen.*image/i.test(v.filename));
    if (qwenVae) return qwenVae;
  }
  if (/flux/i.test(modelKey)) {
    const fluxVae = sameDir.find((v) => /ae\.|flux/i.test(v.filename)) || vaes.find((v) => /^ae\.safetensors$/i.test(v.filename));
    if (fluxVae) return fluxVae;
  }
  return sameDir[0] || null;
}

function pickBestVisionProjector(modelFile, visionProjectors) {
  if (!visionProjectors.length) return null;
  const modelKey = `${modelFile.relativePath} ${modelFile.filename}`.toLowerCase();
  const modelDir = path.dirname(modelFile.path).toLowerCase();

  if (detectQwenImage21(modelKey)) {
    const qwenMatches = visionProjectors.filter((vp) =>
      /qwen[-_]?3[-_]?vl.*8b/i.test(`${vp.relativePath} ${vp.filename}`),
    );
    const pool = qwenMatches.length
      ? qwenMatches
      : visionProjectors.filter((vp) => /qwen[-_]?3[-_]?vl|qwen[-_]?2\.5[-_]?vl/i.test(vp.filename));
    if (pool.length) {
      pool.sort((a, b) => {
        const aSame = path.dirname(a.path).toLowerCase() === modelDir ? 0 : 1;
        const bSame = path.dirname(b.path).toLowerCase() === modelDir ? 0 : 1;
        if (aSame !== bSame) return aSame - bSame;
        const aF16 = /f16|bf16/i.test(a.filename) ? 0 : 1;
        const bF16 = /f16|bf16/i.test(b.filename) ? 0 : 1;
        if (aF16 !== bF16) return aF16 - bF16;
        return a.sizeBytes - b.sizeBytes;
      });
      return pool[0];
    }
  }
  return visionProjectors.find((vp) => path.dirname(vp.path).toLowerCase() === modelDir) || null;
}

function scanLocalImageModels({ imageModelsDir, llmModelsDir } = {}) {
  const targetDir =
    imageModelsDir && typeof imageModelsDir === 'string' && imageModelsDir.trim()
      ? path.resolve(imageModelsDir.trim())
      : getDefaultImageModelsDir();

  const rawImageFiles = walkModelFiles(targetDir, MAX_SCAN_DEPTH);
  const rawLlmFiles =
    llmModelsDir && typeof llmModelsDir === 'string' && llmModelsDir.trim() && path.resolve(llmModelsDir.trim()) !== targetDir
      ? walkModelFiles(path.resolve(llmModelsDir.trim()), MAX_SCAN_DEPTH)
      : [];

  const diffusionFiles = [];
  const textEncoders = [];
  const visionProjectors = [];
  const vaes = [];
  const seenTePaths = new Set();
  const seenVpPaths = new Set();

  for (const file of rawImageFiles) {
    const role = classifyImageModelFile(file.path, file.relativePath);
    if (role === 'vae') {
      vaes.push({ ...file, source: 'image_dir' });
    } else if (role === 'vision_projector') {
      seenVpPaths.add(file.path.toLowerCase());
      visionProjectors.push({ ...file, source: 'image_dir' });
    } else if (role === 'text_encoder') {
      seenTePaths.add(file.path.toLowerCase());
      textEncoders.push({ ...file, source: 'image_dir' });
    } else if (role === 'diffusion' || role === 'checkpoint') {
      diffusionFiles.push({ ...file, role });
    }
  }

  // Also allow reusing matching text encoder & vision projector GGUFs already in LLM folder
  for (const file of rawLlmFiles) {
    if (!file.filename.toLowerCase().endsWith('.gguf')) continue;
    const role = classifyImageModelFile(file.path, file.relativePath);
    if (role === 'vision_projector') {
      const key = file.path.toLowerCase();
      if (!seenVpPaths.has(key)) {
        seenVpPaths.add(key);
        visionProjectors.push({ ...file, source: 'llm_dir' });
      }
    } else if (role === 'text_encoder') {
      const key = file.path.toLowerCase();
      if (!seenTePaths.has(key)) {
        seenTePaths.add(key);
        textEncoders.push({ ...file, source: 'llm_dir' });
      }
    }
  }

  const models = diffusionFiles.map((file) => {
    const modelKey = `${file.relativePath} ${file.filename}`;
    const isQwen21 = detectQwenImage21(modelKey);
    const isFlux3 = detectFlux3Klein(modelKey);
    const isFlux3Base = isFlux3 && /\bbase\b/i.test(modelKey);
    const isTurbo = detectIsTurboModel(modelKey);
    const pairedTe = file.role === 'diffusion' ? pickBestTextEncoder(file, textEncoders) : null;
    const pairedVp = file.role === 'diffusion' ? pickBestVisionProjector(file, visionProjectors) : null;
    const pairedVae = file.role === 'diffusion' ? pickBestVae(file, vaes) : null;

    return {
      id: makeStableModelId(file.path),
      name: buildModelDisplayName(file.filename),
      filePath: file.path,
      relativePath: file.relativePath,
      filename: file.filename,
      kind: file.role,
      sizeBytes: file.sizeBytes,
      textEncoderPath: pairedTe ? pairedTe.path : undefined,
      textEncoderSource: pairedTe ? pairedTe.source : undefined,
      visionProjectorPath: pairedVp ? pairedVp.path : undefined,
      visionProjectorSource: pairedVp ? pairedVp.source : undefined,
      vaePath: pairedVae ? pairedVae.path : undefined,
      isTurbo,
      isDistilled: isTurbo || (isFlux3 && !isFlux3Base),
      defaultSigmas: isQwen21 && isTurbo ? 'qwen-image-2.1-turbo' : undefined,
      defaultSteps: isFlux3 ? (isFlux3Base ? 50 : 16) : isTurbo ? 8 : isQwen21 ? 20 : 25,
      defaultCfgScale: isFlux3 ? (isFlux3Base ? 3.5 : 1.0) : isTurbo ? 1.0 : isQwen21 ? 4.0 : 6.0,
      needsTextEncoder: file.role === 'diffusion',
      needsVae: file.role === 'diffusion',
    };
  });

  models.sort((a, b) => a.name.localeCompare(b.name));

  return {
    ok: true,
    modelsDir: targetDir,
    modelsDirExists: isDirectory(targetDir),
    models,
    textEncoders,
    visionProjectors,
    vaes,
    defaultModelsDir: getDefaultImageModelsDir(),
  };
}

function findFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      server.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error('Could not allocate a free loopback port for sd-server.'));
      });
    });
  });
}

function buildSdServerArgs({
  port,
  modelPath,
  kind = 'diffusion',
  textEncoderPath = '',
  visionProjectorPath = '',
  vaePath = '',
  diffusionFlashAttn = true,
  offloadTextEncoderToCpu = false,
  vaeTiling = true,
  threads = null,
}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid loopback port for sd-server.');
  }
  if (!modelPath || typeof modelPath !== 'string') {
    throw new Error('Image model file path is required.');
  }
  const args = [
    '--listen-ip',
    '127.0.0.1',
    '--listen-port',
    String(port),
  ];

  if (kind === 'checkpoint') {
    args.push('-m', modelPath);
  } else {
    args.push('--diffusion-model', modelPath);
    if (textEncoderPath) {
      args.push('--llm', textEncoderPath);
    }
    if (visionProjectorPath) {
      args.push('--llm_vision', visionProjectorPath);
    }
    if (vaePath) {
      args.push('--vae', vaePath);
    }
  }

  if (diffusionFlashAttn !== false) {
    args.push('--diffusion-fa');
  }
  if (offloadTextEncoderToCpu) {
    args.push('--offload-to-cpu');
  }
  if (vaeTiling !== false) {
    args.push('--vae-tiling');
  }
  if (typeof threads === 'number' && Number.isInteger(threads) && threads > 0 && threads <= 128) {
    args.push('-t', String(threads));
  }
  return args;
}

function shouldReloadImageServer(state, next) {
  if (!state || state.status !== 'ready' || !state.child || !state.port) return true;
  if (state.modelPath !== next.modelPath) return true;
  if ((state.kind || 'diffusion') !== (next.kind || 'diffusion')) return true;
  if ((state.textEncoderPath || '') !== (next.textEncoderPath || '')) return true;
  if ((state.visionProjectorPath || '') !== (next.visionProjectorPath || '')) return true;
  if ((state.vaePath || '') !== (next.vaePath || '')) return true;
  if (Boolean(state.diffusionFlashAttn) !== Boolean(next.diffusionFlashAttn)) return true;
  if (Boolean(state.offloadTextEncoderToCpu) !== Boolean(next.offloadTextEncoderToCpu)) return true;
  if (Boolean(state.vaeTiling) !== Boolean(next.vaeTiling)) return true;
  if ((state.threads ?? null) !== (next.threads ?? null)) return true;
  return false;
}

let runnerState = {
  status: 'idle',
  child: null,
  pid: null,
  port: null,
  endpoint: '',
  modelId: '',
  modelName: '',
  modelPath: '',
  kind: 'diffusion',
  textEncoderPath: '',
  visionProjectorPath: '',
  vaePath: '',
  diffusionFlashAttn: true,
  offloadTextEncoderToCpu: false,
  vaeTiling: true,
  threads: null,
  backendVariant: '',
  lastError: '',
  logs: [],
};

let loadQueue = Promise.resolve();

function appendLog(line) {
  const clean = String(line || '').trim();
  if (!clean) return;
  runnerState.logs.push(clean.slice(0, 400));
  if (runnerState.logs.length > MAX_LOG_LINES) {
    runnerState.logs = runnerState.logs.slice(-MAX_LOG_LINES);
  }
}

function checkSdServerHealth(port, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/sdapi/v1/sd-models',
        method: 'GET',
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 500);
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
    req.end();
  });
}

async function waitForProcessExit(child, timeoutMs = STOP_GRACE_TIMEOUT_MS) {
  if (!child || child.exitCode !== null || child.killed) return;
  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      try {
        if (process.platform === 'win32' && child.pid) {
          spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
          });
        } else {
          child.kill('SIGKILL');
        }
      } catch {
        // ignore
      }
      done();
    }, timeoutMs);
    child.once('exit', done);
    try {
      child.kill('SIGTERM');
    } catch {
      done();
    }
  });
}

async function stopImageServer() {
  const child = runnerState.child;
  runnerState.status = 'idle';
  runnerState.child = null;
  runnerState.pid = null;
  runnerState.port = null;
  runnerState.endpoint = '';
  runnerState.modelId = '';
  runnerState.modelName = '';
  runnerState.modelPath = '';
  runnerState.textEncoderPath = '';
  runnerState.visionProjectorPath = '';
  runnerState.vaePath = '';
  if (child) {
    await waitForProcessExit(child);
  }
  return { ok: true, status: 'idle' };
}

async function ensureImageServerLoadedInternal(params = {}) {
  const {
    sdServerPath,
    modelId = '',
    modelName = '',
    modelPath,
    kind = 'diffusion',
    textEncoderPath = '',
    visionProjectorPath = '',
    vaePath = '',
    diffusionFlashAttn = true,
    offloadTextEncoderToCpu = false,
    vaeTiling = true,
    threads = null,
    forceReload = false,
    startupTimeoutMs = DEFAULT_STARTUP_TIMEOUT_MS,
  } = params;

  const runtime = findSdServerBinary(sdServerPath);
  if (!runtime.found) {
    return {
      ok: false,
      error:
        runtime.error ||
        `No ${SD_SERVER_EXE} binary found. Click "Install stable-diffusion.cpp" in Servers → Image Models, or set a custom path.`,
    };
  }
  if (!modelPath || !isRegularFile(modelPath)) {
    return { ok: false, error: 'Selected image model file does not exist on disk.' };
  }
  const cleanTe = textEncoderPath && isRegularFile(textEncoderPath) ? path.resolve(textEncoderPath) : '';
  const cleanVp =
    visionProjectorPath && isRegularFile(visionProjectorPath) ? path.resolve(visionProjectorPath) : '';
  const cleanVae = vaePath && isRegularFile(vaePath) ? path.resolve(vaePath) : '';
  const cleanModel = path.resolve(modelPath);

  if (textEncoderPath && !cleanTe) {
    return { ok: false, error: `Text encoder file not found: ${textEncoderPath}` };
  }
  if (visionProjectorPath && !cleanVp) {
    return { ok: false, error: `Vision projector file not found: ${visionProjectorPath}` };
  }
  if (vaePath && !cleanVae) {
    return { ok: false, error: `VAE file not found: ${vaePath}` };
  }
  if (kind === 'diffusion' && !cleanTe) {
    return {
      ok: false,
      error: 'This diffusion model needs a paired text encoder (.gguf, e.g., Qwen3-VL-8B-Instruct-Q4_K_M.gguf).',
    };
  }

  const nextConfig = {
    modelPath: cleanModel,
    kind: kind === 'checkpoint' ? 'checkpoint' : 'diffusion',
    textEncoderPath: cleanTe,
    visionProjectorPath: cleanVp,
    vaePath: cleanVae,
    diffusionFlashAttn: diffusionFlashAttn !== false,
    offloadTextEncoderToCpu: Boolean(offloadTextEncoderToCpu),
    vaeTiling: vaeTiling !== false,
    threads: typeof threads === 'number' && Number.isInteger(threads) && threads > 0 ? threads : null,
  };

  if (!forceReload && !shouldReloadImageServer(runnerState, nextConfig)) {
    const healthy = await checkSdServerHealth(runnerState.port, 1200);
    if (healthy) {
      return {
        ok: true,
        reloaded: false,
        endpoint: runnerState.endpoint,
        port: runnerState.port,
        pid: runnerState.pid,
        modelId: runnerState.modelId,
        modelName: runnerState.modelName,
        modelPath: runnerState.modelPath,
        backendVariant: runnerState.backendVariant,
      };
    }
  }

  await stopImageServer();

  const port = await findFreeLoopbackPort();
  const args = buildSdServerArgs({ port, ...nextConfig });

  runnerState.status = 'loading';
  runnerState.lastError = '';
  runnerState.logs = [];
  runnerState.modelId = modelId || makeStableModelId(cleanModel);
  runnerState.modelName = modelName || buildModelDisplayName(path.basename(cleanModel));
  runnerState.modelPath = cleanModel;
  runnerState.kind = nextConfig.kind;
  runnerState.textEncoderPath = cleanTe;
  runnerState.visionProjectorPath = cleanVp;
  runnerState.vaePath = cleanVae;
  runnerState.diffusionFlashAttn = nextConfig.diffusionFlashAttn;
  runnerState.offloadTextEncoderToCpu = nextConfig.offloadTextEncoderToCpu;
  runnerState.vaeTiling = nextConfig.vaeTiling;
  runnerState.threads = nextConfig.threads;
  runnerState.backendVariant = runtime.backendVariant;
  runnerState.port = port;
  runnerState.endpoint = `http://127.0.0.1:${port}`;

  const child = spawn(runtime.binaryPath, args, {
    cwd: runtime.binDir,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  runnerState.child = child;
  runnerState.pid = child.pid || null;

  let exitInfo = null;
  child.stdout?.on('data', (chunk) => {
    String(chunk).split(/\r?\n/).forEach(appendLog);
  });
  child.stderr?.on('data', (chunk) => {
    String(chunk).split(/\r?\n/).forEach(appendLog);
  });
  child.once('error', (err) => {
    exitInfo = { error: err.message };
  });
  child.once('exit', (code, signal) => {
    exitInfo = { code, signal };
    if (runnerState.child === child && runnerState.status === 'ready') {
      runnerState.status = 'idle';
      runnerState.child = null;
      runnerState.pid = null;
      runnerState.port = null;
      runnerState.endpoint = '';
    }
  });

  const startedAt = Date.now();
  while (Date.now() - startedAt < startupTimeoutMs) {
    if (exitInfo) {
      const logTail = runnerState.logs.slice(-6).join(' | ');
      const errMsg = exitInfo.error
        ? `Failed to start sd-server: ${exitInfo.error}`
        : `sd-server exited with code ${exitInfo.code ?? exitInfo.signal}${logTail ? `: ${logTail}` : ''}`;
      runnerState.status = 'error';
      runnerState.lastError = errMsg;
      runnerState.child = null;
      runnerState.pid = null;
      return { ok: false, error: errMsg };
    }
    const ok = await checkSdServerHealth(port, 1000);
    if (ok) {
      runnerState.status = 'ready';
      return {
        ok: true,
        reloaded: true,
        endpoint: runnerState.endpoint,
        port,
        pid: runnerState.pid,
        modelId: runnerState.modelId,
        modelName: runnerState.modelName,
        modelPath: runnerState.modelPath,
        backendVariant: runnerState.backendVariant,
      };
    }
    await new Promise((r) => setTimeout(r, HEALTH_POLL_INTERVAL_MS));
  }

  await stopImageServer();
  const timeoutErr = `sd-server timed out after ${Math.round(startupTimeoutMs / 1000)}s waiting to become ready.`;
  runnerState.status = 'error';
  runnerState.lastError = timeoutErr;
  return { ok: false, error: timeoutErr };
}

function ensureImageServerLoaded(params) {
  const run = loadQueue.then(() => ensureImageServerLoadedInternal(params));
  loadQueue = run.catch(() => {});
  return run;
}

function requestJsonLoopback(port, method, urlPath, payload = null, timeoutMs = 30000, signal) {
  return new Promise((resolve, reject) => {
    const body = payload !== null ? Buffer.from(JSON.stringify(payload), 'utf8') : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: body
          ? {
              'Content-Type': 'application/json',
              'Content-Length': body.length,
            }
          : {},
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') });
        });
      },
    );
    const onAbort = () => {
      req.destroy(new Error('Image generation cancelled.'));
    };
    if (signal) {
      if (signal.aborted) {
        req.destroy(new Error('Image generation cancelled.'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    req.on('close', () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    req.on('timeout', () => {
      req.destroy(new Error(`sd-server request timed out after ${Math.round(timeoutMs / 1000)}s.`));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function buildSdcppImgGenPayload({
  prompt,
  negativePrompt = '',
  width,
  height,
  steps,
  cfgScale,
  seed,
  sigmas = '',
  refImageDataUrls = [],
}) {
  const sampleParams = {
    sample_steps: steps,
    guidance: { txt_cfg: cfgScale },
    ...(sigmas ? { custom_sigmas: sigmas } : {}),
  };
  return {
    prompt,
    ...(negativePrompt ? { negative_prompt: String(negativePrompt) } : {}),
    width,
    height,
    seed,
    batch_count: 1,
    output_format: 'png',
    ...(refImageDataUrls.length > 0
      ? {
          ref_images: refImageDataUrls,
          auto_resize_ref_image: true,
        }
      : {}),
    sample_params: sampleParams,
  };
}

async function runSdcppImgGen(port, payload, timeoutMs = DEFAULT_GENERATE_TIMEOUT_MS, signal) {
  const start = await requestJsonLoopback(port, 'POST', '/sdcpp/v1/img_gen', payload, 30000, signal);
  if (start.status < 200 || start.status >= 300) {
    return { ok: false, status: start.status, text: start.text };
  }
  let startJson;
  try {
    startJson = JSON.parse(start.text);
  } catch {
    return { ok: false, status: 500, text: 'Invalid JSON from /sdcpp/v1/img_gen.' };
  }
  const jobId = startJson.id || startJson.job_id || startJson.jobId;
  if (!jobId) {
    return { ok: false, status: 500, text: 'Missing job id from /sdcpp/v1/img_gen.' };
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (signal && signal.aborted) {
      try {
        await requestJsonLoopback(port, 'POST', `/sdcpp/v1/jobs/${encodeURIComponent(jobId)}/cancel`, null, 5000);
      } catch {
        // best-effort cancel
      }
      throw new Error('Image generation cancelled.');
    }
    await new Promise((r) => setTimeout(r, 750));
    const poll = await requestJsonLoopback(port, 'GET', `/sdcpp/v1/jobs/${encodeURIComponent(jobId)}`, null, 15000, signal);
    if (poll.status < 200 || poll.status >= 300) {
      return { ok: false, status: poll.status, text: poll.text };
    }
    let job;
    try {
      job = JSON.parse(poll.text);
    } catch {
      return { ok: false, status: 500, text: 'Invalid JSON while polling /sdcpp/v1/jobs.' };
    }
    const status = String(job.status || job.state || '').toLowerCase();
    if (status === 'completed' || status === 'done' || status === 'succeeded') {
      const result = job.result || job;
      const images = Array.isArray(result.images) ? result.images : [];
      const first = images[0];
      const b64 =
        (typeof first === 'string' && first) ||
        (first && typeof first === 'object' && (first.b64_json || first.data)) ||
        (Array.isArray(result.data) && result.data[0]?.b64_json) ||
        '';
      if (!b64) {
        return { ok: false, status: 500, text: 'sd-server job completed without image data.' };
      }
      return {
        ok: true,
        status: 200,
        text: JSON.stringify({ images: [b64], info: result.info }),
      };
    }
    if (status === 'failed' || status === 'error' || status === 'cancelled') {
      const errMsg = job.error || job.message || `sd-server job ${status}.`;
      return { ok: false, status: 500, text: String(errMsg) };
    }
  }
  try {
    await requestJsonLoopback(port, 'POST', `/sdcpp/v1/jobs/${encodeURIComponent(jobId)}/cancel`, null, 5000);
  } catch {
    // best-effort cancel
  }
  throw new Error(`Image generation timed out after ${Math.round(timeoutMs / 1000)}s.`);
}

function postJsonLoopback(port, urlPath, payload, timeoutMs = DEFAULT_GENERATE_TIMEOUT_MS, signal) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': body.length,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode || 0, text });
        });
      },
    );

    const onAbort = () => {
      req.destroy(new Error('Image generation cancelled.'));
    };
    if (signal) {
      if (signal.aborted) {
        req.destroy(new Error('Image generation cancelled.'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    req.on('close', () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    req.on('timeout', () => {
      req.destroy(new Error(`Image generation timed out after ${Math.round(timeoutMs / 1000)}s.`));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function stripDataUrlPrefix(raw) {
  const s = String(raw || '').trim();
  const idx = s.indexOf('base64,');
  return idx >= 0 ? s.slice(idx + 'base64,'.length) : s;
}

function readLibraryIndex(accountId, overrideRoot) {
  const dir = getAccountImagesDir(accountId, overrideRoot);
  const indexPath = path.join(dir, 'index.json');
  if (!isRegularFile(indexPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) =>
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        SAFE_IMAGE_ID_RE.test(item.id) &&
        isRegularFile(path.join(dir, `${item.id}.png`)),
    );
  } catch {
    return [];
  }
}

function writeLibraryIndex(accountId, items, overrideRoot) {
  const dir = getAccountImagesDir(accountId, overrideRoot);
  ensureDirSync(dir);
  const indexPath = path.join(dir, 'index.json');
  const tmpPath = `${indexPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(items, null, 2), 'utf8');
  fs.renameSync(tmpPath, indexPath);
}

function postMultipartLoopback(
  port,
  urlPath,
  fields,
  fileField,
  timeoutMs = DEFAULT_GENERATE_TIMEOUT_MS,
  signal,
) {
  return new Promise((resolve, reject) => {
    const boundary = `----LowConBoundary${crypto.randomBytes(12).toString('hex')}`;
    const parts = [];
    for (const [key, value] of Object.entries(fields || {})) {
      if (value === undefined || value === null || value === '') continue;
      parts.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${String(value)}\r\n`,
          'utf8',
        ),
      );
    }
    if (fileField && fileField.buffer) {
      parts.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${fileField.name}"; filename="${fileField.filename}"\r\nContent-Type: ${fileField.mimeType}\r\n\r\n`,
          'utf8',
        ),
      );
      parts.push(fileField.buffer);
      parts.push(Buffer.from('\r\n', 'utf8'));
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
    const body = Buffer.concat(parts);

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'POST',
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': body.length,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') });
        });
      },
    );

    const onAbort = () => {
      req.destroy(new Error('Image generation cancelled.'));
    };
    if (signal) {
      if (signal.aborted) {
        req.destroy(new Error('Image generation cancelled.'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    req.on('close', () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    req.on('timeout', () => {
      req.destroy(new Error(`Image generation timed out after ${Math.round(timeoutMs / 1000)}s.`));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

const MAX_SOURCE_IMAGE_BYTES = 12 * 1024 * 1024;
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

function parseSourceImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
  if (!match) return null;
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  if (!ALLOWED_IMAGE_MIMES.has(mimeType)) return null;
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length < 32 || buffer.length > MAX_SOURCE_IMAGE_BYTES) return null;
  const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png';
  return { buffer, mimeType, filename: `source.${ext}`, base64: buffer.toString('base64') };
}

function resolveEffectiveSeed(seed) {
  const num = Number(seed);
  if (Number.isFinite(num) && Math.round(num) >= 0) {
    return Math.round(num);
  }
  return crypto.randomInt(1, 2147483647);
}

function extractSeedFromSdInfo(infoRaw, fallbackSeed) {
  if (typeof infoRaw === 'string' && infoRaw.trim()) {
    try {
      const parsed = JSON.parse(infoRaw);
      if (parsed && Number.isFinite(Number(parsed.seed)) && Math.round(Number(parsed.seed)) >= 0) {
        return Math.round(Number(parsed.seed));
      }
    } catch {
      // ignore non-JSON info
    }
  } else if (infoRaw && typeof infoRaw === 'object' && Number.isFinite(Number(infoRaw.seed)) && Math.round(Number(infoRaw.seed)) >= 0) {
    return Math.round(Number(infoRaw.seed));
  }
  return fallbackSeed;
}

function saveGeneratedImagePng({
  accountId = 'default',
  pngBuffer,
  prompt,
  negativePrompt = '',
  width,
  height,
  steps,
  cfgScale,
  seed,
  sigmas,
  modelId = '',
  modelName = '',
  sessionId,
  messageId,
  generationMs,
  isEdit,
  sourceImageId,
  overrideRoot,
}) {
  const id = `img_${crypto.randomBytes(8).toString('hex')}`;
  const cleanAccount = sanitizeAccountId(accountId);
  const dir = getAccountImagesDir(cleanAccount, overrideRoot);
  ensureDirSync(dir);

  const filePath = path.join(dir, `${id}.png`);
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, pngBuffer);
  fs.renameSync(tmpPath, filePath);

  const record = {
    id,
    filename: `${id}.png`,
    url: `/api/local-image/file/${id}?account=${encodeURIComponent(cleanAccount)}`,
    prompt: String(prompt || ''),
    negativePrompt: String(negativePrompt || ''),
    width: Number(width) || 1024,
    height: Number(height) || 1024,
    steps: Number(steps) || 20,
    cfgScale: Number(cfgScale) || 4.0,
    seed: Number.isFinite(Number(seed)) ? Number(seed) : -1,
    ...(sigmas ? { sigmas: String(sigmas) } : {}),
    modelId: String(modelId || ''),
    modelName: String(modelName || ''),
    createdAt: Date.now(),
    sizeBytes: pngBuffer.length,
    ...(sessionId ? { sessionId: String(sessionId) } : {}),
    ...(messageId ? { messageId: String(messageId) } : {}),
    ...(Number.isFinite(generationMs) ? { generationMs: Math.round(generationMs) } : {}),
    ...(isEdit ? { isEdit: true } : {}),
    ...(sourceImageId ? { sourceImageId: String(sourceImageId) } : {}),
  };

  const existing = readLibraryIndex(cleanAccount, overrideRoot);
  writeLibraryIndex(cleanAccount, [record, ...existing], overrideRoot);
  return record;
}

function listGeneratedImages(accountId = 'default', overrideRoot) {
  return readLibraryIndex(accountId, overrideRoot);
}

function getGeneratedImagePath(accountId = 'default', imageId, overrideRoot) {
  if (typeof imageId !== 'string' || !SAFE_IMAGE_ID_RE.test(imageId)) return null;
  const dir = getAccountImagesDir(accountId, overrideRoot);
  const full = path.resolve(path.join(dir, `${imageId}.png`));
  if (!full.startsWith(path.resolve(dir) + path.sep)) return null;
  if (!isRegularFile(full)) return null;
  return full;
}

function deleteGeneratedImage(accountId = 'default', imageId, overrideRoot) {
  if (typeof imageId !== 'string' || !SAFE_IMAGE_ID_RE.test(imageId)) {
    return { ok: false, error: 'Invalid image ID.' };
  }
  const cleanAccount = sanitizeAccountId(accountId);
  const filePath = getGeneratedImagePath(cleanAccount, imageId, overrideRoot);
  if (filePath) {
    try {
      fs.unlinkSync(filePath);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }
  const items = readLibraryIndex(cleanAccount, overrideRoot);
  const next = items.filter((item) => item.id !== imageId);
  writeLibraryIndex(cleanAccount, next, overrideRoot);
  return { ok: true, deletedId: imageId };
}

function saveGeneratedImageToProject({ accountId = 'default', imageId, projectRootDir, relativePath, overrideRoot }) {
  const srcPath = getGeneratedImagePath(accountId, imageId, overrideRoot);
  if (!srcPath) {
    return { ok: false, error: 'Generated image not found.' };
  }
  if (!projectRootDir || !isDirectory(projectRootDir)) {
    return { ok: false, error: 'Project root folder does not exist.' };
  }
  const rootResolved = path.resolve(projectRootDir);
  const requestedRel = String(relativePath || `${imageId}.png`).trim().replace(/\\/g, '/');
  if (!requestedRel || path.isAbsolute(requestedRel) || requestedRel.includes('..')) {
    return { ok: false, error: 'Invalid target filename or path inside project folder.' };
  }
  const safeRel = requestedRel.toLowerCase().endsWith('.png') ? requestedRel : `${requestedRel}.png`;
  const destPath = path.resolve(rootResolved, safeRel);
  if (!destPath.startsWith(rootResolved + path.sep)) {
    return { ok: false, error: 'Target path escapes the scoped project folder.' };
  }
  ensureDirSync(path.dirname(destPath));
  fs.copyFileSync(srcPath, destPath);
  return {
    ok: true,
    path: destPath,
    relativePath: path.relative(rootResolved, destPath).replace(/\\/g, '/'),
    sizeBytes: getFileSizeSafe(destPath),
  };
}

function buildOpenAiExtraArgs({ steps, cfgScale, seed, strength, sigmas, negativePrompt }) {
  const sampleParams = {
    sample_steps: steps,
    guidance: { txt_cfg: cfgScale },
    ...(sigmas ? { custom_sigmas: sigmas } : {}),
  };
  return {
    seed,
    ...(typeof strength === 'number' ? { strength } : {}),
    ...(negativePrompt ? { negative_prompt: String(negativePrompt) } : {}),
    sample_params: sampleParams,
  };
}

function buildTxt2ImgPayload({
  prompt,
  negativePrompt = '',
  width = 1024,
  height = 1024,
  steps = 20,
  cfgScale = 4.0,
  seed = -1,
  sigmas = '',
}) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) throw new Error('Image prompt is required.');
  const safeW = Math.min(2048, Math.max(256, Math.round((Number(width) || 1024) / 64) * 64));
  const safeH = Math.min(2048, Math.max(256, Math.round((Number(height) || 1024) / 64) * 64));
  const safeSteps = Math.min(100, Math.max(1, Math.round(Number(steps) || 20)));
  const safeCfg = Math.min(30, Math.max(0, Number.isFinite(Number(cfgScale)) ? Number(cfgScale) : 4.0));
  const safeSeed = resolveEffectiveSeed(seed);
  const cleanSigmas = sigmas && SAFE_SIGMAS_RE.test(String(sigmas).trim()) ? String(sigmas).trim() : '';

  const payload = {
    prompt: cleanPrompt,
    negative_prompt: String(negativePrompt || ''),
    width: safeW,
    height: safeH,
    steps: safeSteps,
    cfg_scale: safeCfg,
    seed: safeSeed,
    batch_size: 1,
  };
  if (cleanSigmas) {
    payload.sigmas = cleanSigmas;
  }
  return { payload, width: safeW, height: safeH, steps: safeSteps, cfgScale: safeCfg, seed: safeSeed, sigmas: cleanSigmas };
}

async function generateImage(params = {}) {
  const startedAt = Date.now();
  const {
    accountId = 'default',
    prompt,
    negativePrompt = '',
    width = 1024,
    height = 1024,
    steps = 20,
    cfgScale = 4.0,
    seed = -1,
    sigmas = '',
    sourceImageDataUrl = '',
    sourceImageId = '',
    strength = 0.75,
    sessionId,
    messageId,
    overrideRoot,
    signal,
    ...loadParams
  } = params;

  let built;
  try {
    built = buildTxt2ImgPayload({ prompt, negativePrompt, width, height, steps, cfgScale, seed, sigmas });
  } catch (err) {
    return { ok: false, error: err.message };
  }

  // Optional source image for local image editing (strictly validated data URL or account-scoped Library ID)
  let sourceImage = null;
  let resolvedSourceImageId = '';
  if (sourceImageDataUrl) {
    sourceImage = parseSourceImageDataUrl(sourceImageDataUrl);
    if (!sourceImage) {
      return { ok: false, error: 'Invalid source image data URL (expected PNG, JPEG, or WebP under 12 MB).' };
    }
  } else if (sourceImageId) {
    const srcPath = getGeneratedImagePath(accountId, sourceImageId, overrideRoot);
    if (!srcPath) {
      return { ok: false, error: `Source image not found in Library: ${sourceImageId}` };
    }
    const buf = fs.readFileSync(srcPath);
    if (buf.length > MAX_SOURCE_IMAGE_BYTES) {
      return { ok: false, error: 'Source image exceeds 12 MB limit.' };
    }
    sourceImage = { buffer: buf, mimeType: 'image/png', filename: `${sourceImageId}.png`, base64: buf.toString('base64') };
    resolvedSourceImageId = String(sourceImageId);
  }
  const safeStrength = Math.min(1, Math.max(0.05, Number.isFinite(Number(strength)) ? Number(strength) : 0.75));
  const isEdit = Boolean(sourceImage);

  const loadRes = await ensureImageServerLoaded(loadParams);
  if (!loadRes.ok) {
    return { ok: false, error: loadRes.error };
  }

  let resp;
  let editMethod;
  let editFallbackWarning = '';
  try {
    if (sourceImage) {
      // FLUX.3 Image Klein uses native reference-image slots via VAE latents without needing mmproj,
      // while Qwen-Image-2.1 requires a loaded vision projector (--llm_vision).
      // Use sd-server's native /sdcpp/v1/img_gen endpoint with ref_images (NO init_image!):
      // /sdapi/v1/txt2img ignores ref_images completely, and /v1/images/edits double-conditions
      // the photo as an img2img init_image (crushing contrast and oversaturating edits).
      const isFlux3Model = detectFlux3Klein(`${loadRes.modelPath || ''} ${loadRes.modelName || ''}`);
      if (loadParams.visionProjectorPath || isFlux3Model) {
        const refDataUrl = `data:${sourceImage.mimeType};base64,${sourceImage.base64}`;
        const sdcppRes = await runSdcppImgGen(
          loadRes.port,
          buildSdcppImgGenPayload({
            prompt: built.payload.prompt,
            negativePrompt,
            width: built.width,
            height: built.height,
            steps: built.steps,
            cfgScale: built.cfgScale,
            seed: built.seed,
            sigmas: built.sigmas,
            refImageDataUrls: [refDataUrl],
          }),
          DEFAULT_GENERATE_TIMEOUT_MS,
          signal,
        );
        if (sdcppRes.ok) {
          resp = { status: sdcppRes.status, text: sdcppRes.text };
          editMethod = 'edits';
        } else if (sdcppRes.status === 404 || sdcppRes.status === 405) {
          // Fallback for older sd-server builds without /sdcpp/v1/img_gen
          const extraArgs = JSON.stringify(
            buildOpenAiExtraArgs({
              steps: built.steps,
              cfgScale: built.cfgScale,
              seed: built.seed,
              strength: safeStrength,
              sigmas: built.sigmas,
              negativePrompt,
            }),
          );
          resp = await postMultipartLoopback(
            loadRes.port,
            '/v1/images/edits',
            {
              prompt: `${built.payload.prompt} <sd_cpp_extra_args>${extraArgs}</sd_cpp_extra_args>`,
              n: '1',
              size: `${built.width}x${built.height}`,
              response_format: 'b64_json',
            },
            {
              name: 'image',
              filename: sourceImage.filename,
              mimeType: sourceImage.mimeType,
              buffer: sourceImage.buffer,
            },
            DEFAULT_GENERATE_TIMEOUT_MS,
            signal,
          );
          if (resp && resp.status >= 200 && resp.status < 300) {
            editMethod = 'edits';
          }
        } else {
          resp = { status: sdcppRes.status, text: sdcppRes.text };
        }
      }
      if (!resp || resp.status === 404 || resp.status === 405 || resp.status >= 500) {
        editMethod = 'img2img';
        editFallbackWarning = !loadParams.visionProjectorPath && !isFlux3Model
          ? 'Vision projector (mmproj) is not loaded — fell back to img2img, which often alters faces and ignores outfit edits. Click Scan in Servers › Image Models to pair mmproj.'
          : `/v1/images/edits returned HTTP ${resp ? resp.status : 'unavailable'} — fell back to img2img, which may alter faces or ignore edit instructions.`;
        appendLog(`[lowcon] ${editFallbackWarning}`);
        resp = await postJsonLoopback(
          loadRes.port,
          '/sdapi/v1/img2img',
          {
            ...built.payload,
            init_images: [sourceImage.base64],
            denoising_strength: safeStrength,
          },
          DEFAULT_GENERATE_TIMEOUT_MS,
          signal,
        );
      }
    } else {
      resp = await postJsonLoopback(
        loadRes.port,
        '/sdapi/v1/txt2img',
        built.payload,
        DEFAULT_GENERATE_TIMEOUT_MS,
        signal,
      );
      if (resp.status === 404) {
        const extraArgs = JSON.stringify(
          buildOpenAiExtraArgs({
            steps: built.steps,
            cfgScale: built.cfgScale,
            seed: built.seed,
            sigmas: built.sigmas,
            negativePrompt,
          }),
        );
        resp = await postJsonLoopback(
          loadRes.port,
          '/v1/images/generations',
          {
            prompt: `${built.payload.prompt} <sd_cpp_extra_args>${extraArgs}</sd_cpp_extra_args>`,
            n: 1,
            size: `${built.width}x${built.height}`,
            response_format: 'b64_json',
          },
          DEFAULT_GENERATE_TIMEOUT_MS,
          signal,
        );
      }
    }
  } catch (err) {
    return { ok: false, error: err.message || 'Image generation request failed.' };
  }

  if (resp.status < 200 || resp.status >= 300) {
    return {
      ok: false,
      error: `sd-server returned HTTP ${resp.status}: ${resp.text.slice(0, 260)}`,
    };
  }

  let json;
  try {
    json = JSON.parse(resp.text);
  } catch {
    return { ok: false, error: 'sd-server returned invalid JSON.' };
  }

  const rawB64 =
    (Array.isArray(json.images) && json.images[0]) ||
    (Array.isArray(json.data) && json.data[0]?.b64_json) ||
    '';
  if (!rawB64 || typeof rawB64 !== 'string') {
    return { ok: false, error: 'sd-server response did not include an image payload.' };
  }

  const pngBuffer = Buffer.from(stripDataUrlPrefix(rawB64), 'base64');
  if (pngBuffer.length < 64) {
    return { ok: false, error: 'Generated image payload was empty or truncated.' };
  }

  const finalSeed = extractSeedFromSdInfo(json.info, built.seed);
  const generationMs = Date.now() - startedAt;
  const saved = saveGeneratedImagePng({
    accountId,
    pngBuffer,
    prompt: built.payload.prompt,
    negativePrompt,
    width: built.width,
    height: built.height,
    steps: built.steps,
    cfgScale: built.cfgScale,
    seed: finalSeed,
    sigmas: built.sigmas,
    modelId: loadRes.modelId,
    modelName: loadRes.modelName,
    sessionId,
    messageId,
    generationMs,
    isEdit,
    sourceImageId: resolvedSourceImageId || undefined,
    overrideRoot,
  });

  return {
    ok: true,
    reloaded: loadRes.reloaded,
    image: saved,
    ...(editMethod ? { editMethod } : {}),
    ...(editFallbackWarning ? { editFallbackWarning } : {}),
  };
}

// --- HTTPS helpers (strict HTTPS-only, GitHub & Hugging Face) ---

function httpsGetJson(urlString, timeoutMs = 20000, redirects = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlString);
    } catch {
      reject(new Error('Invalid URL.'));
      return;
    }
    if (parsed.protocol !== 'https:') {
      reject(new Error('Only HTTPS URLs are allowed for downloads.'));
      return;
    }
    const req = https.request(
      parsed,
      {
        method: 'GET',
        headers: { 'User-Agent': 'LowCon-Desktop/1.0', Accept: 'application/json' },
        timeout: timeoutMs,
      },
      (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location &&
          redirects < MAX_REDIRECTS
        ) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          httpsGetJson(nextUrl, timeoutMs, redirects + 1).then(resolve, reject);
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`HTTP ${res.statusCode} from ${parsed.hostname}: ${text.slice(0, 180)}`));
            return;
          }
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new Error(`Invalid JSON from ${parsed.hostname}.`));
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('Request timed out.')));
    req.on('error', reject);
    req.end();
  });
}

function downloadHttpsFile(urlString, destPath, { onProgress, abortRef, redirects = 0 } = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlString);
    } catch {
      reject(new Error('Invalid download URL.'));
      return;
    }
    if (parsed.protocol !== 'https:') {
      reject(new Error('Only HTTPS downloads are permitted.'));
      return;
    }
    ensureDirSync(path.dirname(destPath));
    const partPath = `${destPath}.part`;

    const req = https.request(
      parsed,
      {
        method: 'GET',
        headers: { 'User-Agent': 'LowCon-Desktop/1.0' },
      },
      (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location &&
          redirects < MAX_REDIRECTS
        ) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          downloadHttpsFile(nextUrl, destPath, { onProgress, abortRef, redirects: redirects + 1 }).then(
            resolve,
            reject,
          );
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`Download failed with HTTP ${res.statusCode} from ${parsed.hostname}.`));
          return;
        }
        const totalBytes = Number(res.headers['content-length']) || 0;
        let downloadedBytes = 0;
        const out = fs.createWriteStream(partPath);
        if (abortRef) {
          abortRef.cancel = () => {
            req.destroy(new Error('Download cancelled.'));
            out.destroy();
          };
        }
        res.on('data', (chunk) => {
          downloadedBytes += chunk.length;
          if (onProgress) onProgress({ downloadedBytes, totalBytes });
        });
        res.pipe(out);
        out.on('finish', () => {
          out.close(() => {
            try {
              fs.renameSync(partPath, destPath);
              resolve({ destPath, sizeBytes: downloadedBytes });
            } catch (err) {
              reject(err);
            }
          });
        });
        out.on('error', (err) => {
          try { fs.unlinkSync(partPath); } catch { /* ignore */ }
          reject(err);
        });
      },
    );
    if (abortRef) {
      abortRef.cancel = () => req.destroy(new Error('Download cancelled.'));
    }
    req.on('error', (err) => {
      try { fs.unlinkSync(partPath); } catch { /* ignore */ }
      reject(err);
    });
    req.end();
  });
}

// --- Runtime installer (leejet/stable-diffusion.cpp GitHub releases) ---

let installState = {
  status: 'idle',
  phase: '',
  downloadedBytes: 0,
  totalBytes: 0,
  percent: 0,
  currentFile: '',
  error: '',
  installedPath: '',
  backendVariant: '',
};

function getInstallState() {
  return { ...installState };
}

function detectHasNvidiaGpu() {
  return new Promise((resolve) => {
    execFile('nvidia-smi', ['-L'], { windowsHide: true, timeout: 3000 }, (err, stdout) => {
      resolve(!err && Boolean(stdout && stdout.trim()));
    });
  });
}

function selectReleaseAssets(assets, platform, arch, hasNvidia) {
  const list = Array.isArray(assets) ? assets : [];
  const lowerMatch = (pred) => list.find((a) => pred(String(a?.name || '').toLowerCase()));

  if (platform === 'win32' && arch === 'x64') {
    if (hasNvidia) {
      const main =
        lowerMatch((n) => n.endsWith('.zip') && n.includes('win-cuda12-x64') && !n.includes('cudart')) ||
        lowerMatch((n) => n.endsWith('.zip') && n.includes('win-cuda') && !n.includes('cudart'));
      const cudart =
        lowerMatch((n) => n.endsWith('.zip') && n.includes('cudart') && n.includes('win-cu12-x64')) ||
        lowerMatch((n) => n.endsWith('.zip') && n.includes('cudart') && n.includes('win'));
      if (main) {
        return { variant: 'cuda', assets: cudart ? [main, cudart] : [main] };
      }
    }
    const vulkan = lowerMatch((n) => n.endsWith('.zip') && n.includes('win-vulkan-x64'));
    if (vulkan) return { variant: 'vulkan', assets: [vulkan] };
    const cpu = lowerMatch((n) => n.endsWith('.zip') && (n.includes('win-noavx') || n.includes('win-avx')));
    if (cpu) return { variant: 'cpu', assets: [cpu] };
  }
  if (platform === 'darwin') {
    const mac = lowerMatch((n) => n.endsWith('.zip') && (n.includes('darwin') || n.includes('macos')));
    if (mac) return { variant: 'metal', assets: [mac] };
  }
  if (platform === 'linux' && arch === 'x64') {
    const linux =
      lowerMatch((n) => n.endsWith('.zip') && n.includes('linux') && n.includes('x64')) ||
      lowerMatch((n) => n.endsWith('.tar.gz') && n.includes('linux'));
    if (linux) return { variant: 'linux', assets: [linux] };
  }
  return { variant: 'unknown', assets: [] };
}

function extractArchiveSafe(archivePath, destDir) {
  return new Promise((resolve, reject) => {
    ensureDirSync(destDir);
    if (process.platform === 'win32' && archivePath.toLowerCase().endsWith('.zip')) {
      const psScript = `Expand-Archive -LiteralPath $env:LC_ZIP_SRC -DestinationPath $env:LC_ZIP_DST -Force`;
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        {
          windowsHide: true,
          timeout: 180000,
          env: { ...process.env, LC_ZIP_SRC: archivePath, LC_ZIP_DST: destDir },
        },
        (err, _out, stderr) => {
          if (err) reject(new Error(stderr || err.message));
          else resolve();
        },
      );
      return;
    }
    execFile('unzip', ['-o', archivePath, '-d', destDir], { timeout: 180000 }, (err, _out, stderr) => {
      if (err) reject(new Error(stderr || err.message));
      else resolve();
    });
  });
}

async function installSdServerRuntime() {
  if (installState.status === 'installing') {
    return { ok: true, alreadyRunning: true, installState: getInstallState() };
  }
  installState = {
    status: 'installing',
    phase: 'Checking latest stable-diffusion.cpp release...',
    downloadedBytes: 0,
    totalBytes: 0,
    percent: 0,
    currentFile: '',
    error: '',
    installedPath: '',
    backendVariant: '',
  };

  (async () => {
    try {
      const release = await httpsGetJson(
        'https://api.github.com/repos/leejet/stable-diffusion.cpp/releases/latest',
      );
      const hasNvidia = await detectHasNvidiaGpu();
      const picked = selectReleaseAssets(release?.assets, process.platform, process.arch, hasNvidia);
      if (!picked.assets.length) {
        throw new Error(
          `No compatible stable-diffusion.cpp release asset found for ${process.platform}/${process.arch}.`,
        );
      }

      const installDir = getDefaultRuntimeInstallDir();
      const tempDir = path.join(getLowconDataRoot(), 'runtimes', '.tmp-sd-install');
      ensureDirSync(installDir);
      ensureDirSync(tempDir);

      const totalAll = picked.assets.reduce((sum, a) => sum + (Number(a.size) || 0), 0);
      let completedBefore = 0;

      for (const asset of picked.assets) {
        installState.phase = `Downloading ${asset.name}...`;
        installState.currentFile = asset.name;
        installState.totalBytes = totalAll || Number(asset.size) || 0;
        const zipDest = path.join(tempDir, path.basename(asset.name));

        await downloadHttpsFile(asset.browser_download_url, zipDest, {
          onProgress: ({ downloadedBytes, totalBytes }) => {
            const total = totalAll || totalBytes;
            const currentTotal = completedBefore + downloadedBytes;
            installState.downloadedBytes = currentTotal;
            installState.totalBytes = total;
            installState.percent = total > 0 ? Math.min(95, Math.round((currentTotal / total) * 95)) : 0;
          },
        });
        completedBefore += Number(asset.size) || 0;

        installState.phase = `Extracting ${asset.name}...`;
        await extractArchiveSafe(zipDest, installDir);
        try { fs.unlinkSync(zipDest); } catch { /* ignore */ }
      }

      try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }

      const found = findSdServerBinary('');
      if (!found.found) {
        throw new Error(`Extraction succeeded but ${SD_SERVER_EXE} was not found in ${installDir}.`);
      }
      installState = {
        status: 'done',
        phase: `Installed ${SD_SERVER_EXE} (${found.backendVariant.toUpperCase()})`,
        downloadedBytes: installState.totalBytes,
        totalBytes: installState.totalBytes,
        percent: 100,
        currentFile: '',
        error: '',
        installedPath: found.binaryPath,
        backendVariant: found.backendVariant,
      };
    } catch (err) {
      installState = {
        ...installState,
        status: 'error',
        phase: 'Installation failed',
        error: err.message || 'Failed to install stable-diffusion.cpp.',
      };
    }
  })();

  return { ok: true, started: true, installState: getInstallState() };
}

// --- Hugging Face repo inspector & downloader ---

function validateHfRepoId(repoId) {
  const clean = String(repoId || '').trim().replace(/^https?:\/\/huggingface\.co\//i, '').replace(/\/+$/, '');
  const parts = clean.split('/');
  const normalized = parts.length >= 2 ? `${parts[0]}/${parts[1]}` : clean;
  if (!SAFE_HF_REPO_RE.test(normalized) || normalized.includes('..')) {
    return null;
  }
  return normalized;
}

async function listHfRepoTree(repoId, subPath = '', depth = 0, out = []) {
  if (depth > 2) return out;
  const url = subPath
    ? `https://huggingface.co/api/models/${repoId}/tree/main/${subPath.split('/').map(encodeURIComponent).join('/')}`
    : `https://huggingface.co/api/models/${repoId}/tree/main`;
  const entries = await httpsGetJson(url);
  if (!Array.isArray(entries)) return out;
  for (const entry of entries) {
    if (!entry || typeof entry.path !== 'string') continue;
    if (entry.type === 'directory') {
      await listHfRepoTree(repoId, entry.path, depth + 1, out);
    } else if (entry.type === 'file') {
      const lower = entry.path.toLowerCase();
      if (lower.endsWith('.gguf') || lower.endsWith('.safetensors')) {
        out.push({
          path: entry.path,
          filename: path.basename(entry.path),
          sizeBytes: Number(entry.size) || 0,
          role: classifyImageModelFile(entry.path, entry.path),
        });
      }
    }
  }
  return out;
}

async function inspectHfImageRepo(rawRepoId) {
  const repoId = validateHfRepoId(rawRepoId);
  if (!repoId) {
    return { ok: false, error: 'Enter a valid Hugging Face repo ID like owner/model-name.' };
  }
  try {
    const files = await listHfRepoTree(repoId);
    files.sort((a, b) => a.path.localeCompare(b.path));
    return {
      ok: true,
      repoId,
      files: files.filter((f) => f.role !== 'ignore'),
    };
  } catch (err) {
    return { ok: false, error: err.message || 'Failed to inspect Hugging Face repository.' };
  }
}

let hfDownloadState = {
  status: 'idle',
  repoId: '',
  currentFile: '',
  completedFiles: [],
  totalFiles: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  percent: 0,
  error: '',
  targetDir: '',
};
let activeHfAbortRef = null;

function getHfDownloadStatus() {
  return { ...hfDownloadState };
}

function cancelHfDownload() {
  if (activeHfAbortRef && typeof activeHfAbortRef.cancel === 'function') {
    activeHfAbortRef.cancel();
  }
  activeHfAbortRef = null;
  if (hfDownloadState.status === 'downloading') {
    hfDownloadState = { ...hfDownloadState, status: 'cancelled', error: 'Download cancelled.' };
  }
  return { ok: true, status: getHfDownloadStatus() };
}

function startHfImageDownload({ repoId: rawRepoId, files, targetDir }) {
  if (hfDownloadState.status === 'downloading') {
    return { ok: false, error: 'Another Hugging Face download is already running.' };
  }
  const repoId = validateHfRepoId(rawRepoId);
  if (!repoId) {
    return { ok: false, error: 'Invalid Hugging Face repo ID.' };
  }
  const selectedFiles = (Array.isArray(files) ? files : [])
    .filter((f) => f && typeof f.path === 'string' && !f.path.includes('..') && !path.isAbsolute(f.path))
    .map((f) => ({ path: f.path.replace(/^\/+/, ''), sizeBytes: Number(f.sizeBytes) || 0 }));
  if (!selectedFiles.length) {
    return { ok: false, error: 'Select at least one .gguf or .safetensors file to download.' };
  }

  const baseDir =
    targetDir && typeof targetDir === 'string' && targetDir.trim()
      ? path.resolve(targetDir.trim())
      : getDefaultImageModelsDir();
  const repoFolder = path.join(baseDir, repoId.replace('/', '__'));
  const totalBytes = selectedFiles.reduce((sum, f) => sum + f.sizeBytes, 0);

  const abortRef = { cancel: null };
  activeHfAbortRef = abortRef;
  hfDownloadState = {
    status: 'downloading',
    repoId,
    currentFile: selectedFiles[0].path,
    completedFiles: [],
    totalFiles: selectedFiles.length,
    downloadedBytes: 0,
    totalBytes,
    percent: 0,
    error: '',
    targetDir: repoFolder,
  };

  (async () => {
    try {
      ensureDirSync(repoFolder);
      let completedBytes = 0;
      for (const file of selectedFiles) {
        if (activeHfAbortRef !== abortRef) return;
        const safeName = path.basename(file.path);
        const destPath = path.resolve(path.join(repoFolder, safeName));
        if (!destPath.startsWith(path.resolve(repoFolder) + path.sep)) {
          throw new Error(`Unsafe target filename: ${safeName}`);
        }
        hfDownloadState.currentFile = file.path;
        const url = `https://huggingface.co/${repoId}/resolve/main/${file.path.split('/').map(encodeURIComponent).join('/')}`;
        const res = await downloadHttpsFile(url, destPath, {
          abortRef,
          onProgress: ({ downloadedBytes, totalBytes: fileTotal }) => {
            const total = totalBytes || fileTotal;
            const currentTotal = completedBytes + downloadedBytes;
            hfDownloadState.downloadedBytes = currentTotal;
            hfDownloadState.totalBytes = total;
            hfDownloadState.percent = total > 0 ? Math.min(99, Math.round((currentTotal / total) * 100)) : 0;
          },
        });
        completedBytes += res.sizeBytes || file.sizeBytes;
        hfDownloadState.completedFiles = [...hfDownloadState.completedFiles, safeName];
      }
      if (activeHfAbortRef === abortRef) {
        activeHfAbortRef = null;
        hfDownloadState = {
          ...hfDownloadState,
          status: 'done',
          currentFile: '',
          downloadedBytes: hfDownloadState.totalBytes || completedBytes,
          percent: 100,
          error: '',
        };
      }
    } catch (err) {
      if (activeHfAbortRef === abortRef) {
        activeHfAbortRef = null;
        if (hfDownloadState.status !== 'cancelled') {
          hfDownloadState = {
            ...hfDownloadState,
            status: 'error',
            error: err.message || 'Download failed.',
          };
        }
      }
    }
  })();

  return { ok: true, status: getHfDownloadStatus() };
}

function getImageRunnerStatus(customPath) {
  const runtime = findSdServerBinary(customPath);
  return {
    status: runnerState.status,
    pid: runnerState.pid,
    port: runnerState.port,
    endpoint: runnerState.endpoint,
    modelId: runnerState.modelId,
    modelName: runnerState.modelName,
    modelPath: runnerState.modelPath,
    kind: runnerState.kind,
    textEncoderPath: runnerState.textEncoderPath || undefined,
    visionProjectorPath: runnerState.visionProjectorPath || undefined,
    vaePath: runnerState.vaePath || undefined,
    backendVariant: runnerState.backendVariant || runtime.backendVariant || '',
    lastError: runnerState.lastError || undefined,
    logs: runnerState.logs.slice(-20),
    runtimeFound: runtime.found,
    binaryPath: runtime.binaryPath,
    runtimeSource: runtime.source,
    defaultInstallDir: getDefaultRuntimeInstallDir(),
    defaultModelsDir: getDefaultImageModelsDir(),
    installState: getInstallState(),
    curatedRepos: CURATED_HF_IMAGE_REPOS,
  };
}

module.exports = {
  CURATED_HF_IMAGE_REPOS,
  buildOpenAiExtraArgs,
  buildSdcppImgGenPayload,
  buildSdServerArgs,
  buildTxt2ImgPayload,
  cancelHfDownload,
  classifyImageModelFile,
  deleteGeneratedImage,
  detectIsTurboModel,
  detectQwenImage21,
  ensureImageServerLoaded,
  findSdServerBinary,
  generateImage,
  getDefaultImageModelsDir,
  getDefaultRuntimeInstallDir,
  getGeneratedImagePath,
  getHfDownloadStatus,
  getImageRunnerStatus,
  getInstallState,
  inspectHfImageRepo,
  installSdServerRuntime,
  listGeneratedImages,
  parseSourceImageDataUrl,
  saveGeneratedImagePng,
  saveGeneratedImageToProject,
  scanLocalImageModels,
  selectReleaseAssets,
  shouldReloadImageServer,
  startHfImageDownload,
  stopImageServer,
  validateHfRepoId,
};
