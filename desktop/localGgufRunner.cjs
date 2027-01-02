const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const ggufScanner = require('./ggufScanner.cjs');
const lmStudioContext = require('./lmStudioContext.cjs');

const LLAMA_EXE_NAME = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
const HEALTH_POLL_INTERVAL_MS = 250;
const DEFAULT_STARTUP_TIMEOUT_MS = 120000;
const STOP_GRACE_TIMEOUT_MS = 2000;
const MAX_LOG_LINES = 80;

const SHARD_NAME_RE = /^(.+)-(\d{5})-of-(\d{5})\.gguf$/i;
const VALID_FLASH_ATTN = new Set(['auto', 'on', 'off']);
const VALID_KV_CACHE_TYPES = new Set(['f16', 'q8_0', 'q4_0']);
const MAX_EXTRA_ARGS_LEN = 512;
const MAX_EXTRA_ARGS_TOKENS = 32;

const ALLOWED_EXTRA_BOOL_FLAGS = new Set([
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

const ALLOWED_EXTRA_VALUE_FLAGS = new Set([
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

const FORBIDDEN_NETWORK_FLAGS_RE =
  /^(?:--host|-H|--port|-p|--path|--public|--api-key|--api-key-file|--ssl-key-file|--ssl-cert-file|--webui|--webui-config|--webui-config-file|--webui-mcp-proxy|--cors|--cors-allow-origin|--proxy|--hf-repo|-hf|--hf-file|-hff|--hf-token|-hft|--model-url|-mu|--log-file|--slot-save-path|--alias|-a)$/i;

const runnerState = {
  child: null,
  pid: null,
  port: null,
  endpoint: '',
  status: 'stopped', // 'stopped' | 'starting' | 'ready' | 'error'
  modelPath: '',
  mmprojPath: '',
  modelId: '',
  ctxSize: 0,
  gpuLayers: 'auto',
  flashAttention: 'auto',
  cacheTypeK: 'f16',
  cacheTypeV: 'f16',
  threads: null,
  batchSize: null,
  ubatchSize: null,
  draftModelPath: '',
  extraArgs: '',
  extraArgsTokens: [],
  backendVariant: '',
  binaryPath: '',
  runtimeFamily: 'standard',
  runtimeLabel: '',
  lastError: '',
  logs: [],
};

const VALID_RUNTIME_FAMILIES = new Set(['standard', 'prism', 'dory', 'loyal']);

function normalizeBinaryPathKey(p) {
  if (!p) return '';
  const resolved = path.resolve(String(p));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function readRuntimeManifest(binaryPath) {
  if (!binaryPath) return null;
  try {
    const manifestPath = path.join(path.dirname(path.resolve(binaryPath)), 'lowcon-runtime.json');
    if (!fs.existsSync(manifestPath)) return null;
    const raw = fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const family =
      typeof parsed.family === 'string' && VALID_RUNTIME_FAMILIES.has(parsed.family.trim().toLowerCase())
        ? parsed.family.trim().toLowerCase()
        : undefined;
    const label =
      typeof parsed.label === 'string' && parsed.label.trim()
        ? parsed.label.trim().slice(0, 80)
        : undefined;
    const supports = Array.isArray(parsed.supports)
      ? parsed.supports
          .filter((s) => typeof s === 'string' && VALID_RUNTIME_FAMILIES.has(s.trim().toLowerCase()))
          .map((s) => s.trim().toLowerCase())
      : undefined;
    return { family, label, supports };
  } catch {
    return null;
  }
}

function classifyRuntimeFamily(binaryPath, manifest) {
  if (manifest && manifest.family) return manifest.family;
  const target = `${path.basename(path.dirname(String(binaryPath || '')))} ${path.basename(String(binaryPath || ''))}`.toLowerCase();
  if (/prism|bonsai|ptq1|pq2/.test(target)) return 'prism';
  if (/\bdory(?:[-_\s]*2)?\b|nemotron[-_\s]*academia/.test(target)) return 'dory';
  if (/\bloyal\b|\btq1/.test(target)) return 'loyal';
  return 'standard';
}

function buildRuntimeLabel(binaryPath, backendVariant, runtimeFamily, manifest) {
  if (manifest && manifest.label) return manifest.label;
  const familyName =
    runtimeFamily === 'prism'
      ? 'PrismML'
      : runtimeFamily === 'dory'
        ? 'Dory 2.0'
        : runtimeFamily === 'loyal'
          ? 'Loyal'
          : 'Standard';
  const dirName = path.basename(path.dirname(String(binaryPath || '')));
  const verMatch = /(\d+\.\d+(?:\.\d+)?)/.exec(dirName);
  const verSuffix = verMatch ? ` ${verMatch[1]}` : '';
  return `${familyName} (${backendVariant})${verSuffix}`;
}

function inferRequiredRuntimeFamily(modelPath, modelId) {
  const haystack = `${path.basename(path.dirname(String(modelPath || '')))} ${path.basename(String(modelPath || ''))} ${String(modelId || '')}`.toLowerCase();
  if (/\bdory(?:[-_\s]*2(?:\.0)?)?\b/.test(haystack)) return 'dory';
  if (/ptq1[_-]?[0g]|ptq1g|pq2[_-]?0|\bbonsai\b|loyal[-_\s]*6gb[-_\s]*ptq1|loyal[-_\s]*puli.*ptq1/.test(haystack)) {
    return 'prism';
  }
  if (/\bloyal[-_\s]*6gb\b|\btq1[_-]?[0g]\b/.test(haystack)) return 'loyal';
  return 'standard';
}

let lifecycleQueue = Promise.resolve();

function enqueueLifecycle(fn) {
  const next = lifecycleQueue.then(fn, fn);
  lifecycleQueue = next.catch(() => {});
  return next;
}

function appendRunnerLog(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return;
  runnerState.logs.push(trimmed);
  if (runnerState.logs.length > MAX_LOG_LINES) {
    runnerState.logs.splice(0, runnerState.logs.length - MAX_LOG_LINES);
  }
}

function classifyBackendVariant(binaryPath) {
  const lower = String(binaryPath || '').toLowerCase();
  if (lower.includes('cuda13')) return 'CUDA 13';
  if (lower.includes('cuda12')) return 'CUDA 12';
  if (lower.includes('cuda')) return 'CUDA';
  if (lower.includes('vulkan')) return 'Vulkan';
  if (lower.includes('rocm') || lower.includes('hip')) return 'ROCm';
  if (lower.includes('metal')) return 'Metal';
  if (lower.includes('sycl')) return 'SYCL';
  if (lower.includes('avx512') || lower.includes('avx2') || lower.includes('cpu')) return 'CPU';
  return 'Native';
}

function variantPriorityScore(binaryPath, hasNvidiaGpu) {
  const lower = String(binaryPath || '').toLowerCase();
  if (lower.includes('cuda13')) return hasNvidiaGpu ? 520 : 125;
  if (lower.includes('cuda12')) return hasNvidiaGpu ? 500 : 120;
  if (lower.includes('cuda')) return hasNvidiaGpu ? 450 : 110;
  if (lower.includes('vulkan')) return 350;
  if (lower.includes('metal')) return 350;
  if (lower.includes('rocm') || lower.includes('hip')) return 320;
  if (lower.includes('avx512')) return 220;
  if (lower.includes('avx2')) return 200;
  return 150;
}

function extractVersionTuple(text) {
  const match = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(text || ''));
  if (!match) return [0, 0, 0];
  return [Number(match[1]) || 0, Number(match[2]) || 0, Number(match[3]) || 0];
}

function compareVersionTuples(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function resolveCandidateExecutable(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return null;
  const resolved = path.resolve(rawPath.trim());
  try {
    if (!fs.existsSync(resolved)) return null;
    const st = fs.statSync(resolved);
    if (st.isFile()) {
      return resolved;
    }
    if (st.isDirectory()) {
      const direct = path.join(resolved, LLAMA_EXE_NAME);
      if (fs.existsSync(direct) && fs.statSync(direct).isFile()) {
        return direct;
      }
      if (process.platform === 'win32') {
        const alt = path.join(resolved, 'llama-server');
        if (fs.existsSync(alt) && fs.statSync(alt).isFile()) return alt;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function collectExecutablesInDir(rootDir, maxDepth = 2) {
  const found = [];
  if (!rootDir || !fs.existsSync(rootDir)) return found;

  const walk = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        if (lower === 'llama-server.exe' || lower === 'llama-server') {
          found.push(fullPath);
        }
      } else if (entry.isDirectory() && depth < maxDepth) {
        if (entry.name.toLowerCase() === 'vendor') continue;
        walk(fullPath, depth + 1);
      }
    }
  };

  walk(rootDir, 0);
  return found;
}

/**
 * Collects the binary's own directory plus matching sibling/parent `vendor/win-llama-*-vendor*`
 * DLL directories (e.g. CUDA 12 `cublas64_12.dll`, Vulkan runtime DLLs) so child `PATH`
 * resolves dynamically without exit `-1073741515` (`STATUS_DLL_NOT_FOUND`).
 */
function collectVendorDllDirs(binaryPath) {
  if (!binaryPath) return [];
  const binDir = path.dirname(path.resolve(binaryPath));
  const parentDir = path.dirname(binDir);
  const lowerBin = binaryPath.toLowerCase();
  const wantsCuda13 = lowerBin.includes('cuda13');
  const wantsCuda12 = !wantsCuda13 && lowerBin.includes('cuda12');
  const wantsCuda = !wantsCuda13 && !wantsCuda12 && lowerBin.includes('cuda');
  const wantsVulkan = lowerBin.includes('vulkan');

  const dirSet = new Set([binDir]);
  const vendorParents = [path.join(binDir, 'vendor'), path.join(parentDir, 'vendor')];
  const prioritized = [];
  const secondary = [];

  for (const vendorRoot of vendorParents) {
    if (!fs.existsSync(vendorRoot)) continue;
    let entries;
    try {
      entries = fs.readdirSync(vendorRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const full = path.join(vendorRoot, entry.name);
      const lowerName = entry.name.toLowerCase();
      if (!lowerName.includes('llama') && !lowerName.includes('cuda') && !lowerName.includes('vulkan')) {
        continue;
      }
      const isMatch =
        (wantsCuda13 && lowerName.includes('cuda13')) ||
        (wantsCuda12 && lowerName.includes('cuda12')) ||
        (wantsCuda && lowerName.includes('cuda') && !lowerName.includes('cuda12') && !lowerName.includes('cuda13')) ||
        (wantsVulkan && lowerName.includes('vulkan'));
      if (isMatch) {
        prioritized.push(full);
      } else {
        secondary.push(full);
      }
    }
  }

  for (const d of [...prioritized, ...secondary]) {
    dirSet.add(d);
  }
  return [...dirSet];
}

function getManagedRuntimeRootDir() {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'lowcon', 'runtimes', 'llama-cpp');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'lowcon', 'runtimes', 'llama-cpp');
  }
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'lowcon', 'runtimes', 'llama-cpp');
}

function getSystemPathDirs(envPath) {
  return String(envPath !== undefined ? envPath : process.env.PATH || '')
    .split(path.delimiter)
    .map((p) => p.trim())
    .filter(Boolean);
}

function hasNvidiaHardwareHeuristic(env) {
  if (process.platform !== 'win32') return false;
  const sysRoot = (env && env.SystemRoot) || process.env.SystemRoot || 'C:\\Windows';
  return fs.existsSync(path.join(sysRoot, 'System32', 'nvidia-smi.exe'));
}

function detectLlamaServerRuntimes(customPath, options = {}) {
  const env = options.env || process.env;
  const hasNvidia =
    typeof options.hasNvidia === 'boolean' ? options.hasNvidia : hasNvidiaHardwareHeuristic(env);
  const candidates = [];
  const seenPaths = new Set();

  const pushCandidate = (exePath, source, sourcePriority) => {
    if (!exePath) return;
    const normalized = path.resolve(exePath);
    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
    if (seenPaths.has(key)) return;
    seenPaths.add(key);
    const manifest = readRuntimeManifest(normalized);
    const backendVariant = classifyBackendVariant(normalized);
    const runtimeFamily = classifyRuntimeFamily(normalized, manifest);
    const supportedFamilies =
      manifest && Array.isArray(manifest.supports) && manifest.supports.length > 0
        ? [...new Set([runtimeFamily, ...manifest.supports])]
        : [runtimeFamily];
    candidates.push({
      binaryPath: normalized,
      source,
      sourcePriority,
      backendVariant,
      runtimeFamily,
      supportedFamilies,
      runtimeLabel: buildRuntimeLabel(normalized, backendVariant, runtimeFamily, manifest),
      variantScore: variantPriorityScore(normalized, hasNvidia),
      versionTuple: extractVersionTuple(normalized),
      envPathDirs: collectVendorDllDirs(normalized),
    });
  };

  // 1. Explicit custom path or LOWCON_LLAMA_SERVER_PATH
  const explicitPaths = [customPath, env.LOWCON_LLAMA_SERVER_PATH].filter(
    (p) => typeof p === 'string' && p.trim().length > 0,
  );
  for (const raw of explicitPaths) {
    const exe = resolveCandidateExecutable(raw);
    if (exe) {
      pushCandidate(exe, 'custom', 5000);
    }
  }

  // 2. LowCon-managed runtime folder: %APPDATA%/lowcon/runtimes/llama-cpp/
  const managedRoot = options.managedRuntimeDir || getManagedRuntimeRootDir();
  for (const exe of collectExecutablesInDir(managedRoot, 3)) {
    pushCandidate(exe, 'lowcon-runtime', 4000);
  }

  // 3. Packaged resourcesPath/bin or desktop/bin
  const resourceDirs = [
    options.resourcesBinDir,
    process.resourcesPath ? path.join(process.resourcesPath, 'bin') : '',
    path.join(__dirname, 'bin'),
  ].filter(Boolean);
  for (const rDir of resourceDirs) {
    for (const exe of collectExecutablesInDir(rDir, 2)) {
      pushCandidate(exe, 'bundled', 3000);
    }
  }

  // 4. System PATH
  const pathDirs = options.pathDirs || getSystemPathDirs(env.PATH);
  for (const dir of pathDirs) {
    const exe = resolveCandidateExecutable(dir);
    if (exe) {
      pushCandidate(exe, 'path', 2000);
    }
  }

  // 5. Standalone pre-downloaded llama.cpp-* runtime directories on disk (never invoking lms.exe)
  const localExtensionRoots = options.standaloneBackendRoots || [
    path.join(os.homedir(), '.lmstudio', 'extensions', 'backends'),
  ];
  for (const rootDir of localExtensionRoots) {
    if (!rootDir || !fs.existsSync(rootDir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      if (!/^llama\.cpp/i.test(entry.name)) continue;
      for (const exe of collectExecutablesInDir(path.join(rootDir, entry.name), 1)) {
        pushCandidate(exe, 'local-llama-cpp', 1000);
      }
    }
  }

  const preferredFamily =
    typeof options.preferredFamily === 'string' && VALID_RUNTIME_FAMILIES.has(options.preferredFamily.trim().toLowerCase())
      ? options.preferredFamily.trim().toLowerCase()
      : 'standard';

  candidates.sort((a, b) => {
    // Explicit customPath (sourcePriority 5000) always wins first
    const aExplicit = a.sourcePriority >= 5000 ? 1 : 0;
    const bExplicit = b.sourcePriority >= 5000 ? 1 : 0;
    if (aExplicit !== bExplicit) return bExplicit - aExplicit;

    // Specialized model families (prism, dory, loyal) pick a matching runtime before standard builds;
    // standard models prefer standard runtimes so specialized forks in lowcon-runtime never hijack normal models.
    if (preferredFamily !== 'standard') {
      const aMatch = a.supportedFamilies.includes(preferredFamily) ? 1 : 0;
      const bMatch = b.supportedFamilies.includes(preferredFamily) ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    } else {
      const aStd = a.runtimeFamily === 'standard' ? 1 : 0;
      const bStd = b.runtimeFamily === 'standard' ? 1 : 0;
      if (aStd !== bStd) return bStd - aStd;
    }

    if (a.sourcePriority !== b.sourcePriority) return b.sourcePriority - a.sourcePriority;
    if (a.variantScore !== b.variantScore) return b.variantScore - a.variantScore;
    const verCmp = compareVersionTuples(b.versionTuple, a.versionTuple);
    if (verCmp !== 0) return verCmp;
    return a.binaryPath.localeCompare(b.binaryPath);
  });

  return {
    found: candidates.length > 0,
    selected: candidates[0] || null,
    candidates,
  };
}

function findLlamaServerBinary(customPath, options = {}) {
  const detected = detectLlamaServerRuntimes(customPath, options);
  return detected.selected;
}

function buildRunnerChildEnv(binaryPath, extraPathDirs) {
  const dllDirs = Array.isArray(extraPathDirs) && extraPathDirs.length > 0
    ? extraPathDirs
    : collectVendorDllDirs(binaryPath);
  const existingPath = process.env.PATH || '';
  const combinedPath = [...dllDirs, ...(existingPath ? [existingPath] : [])].join(path.delimiter);
  const env = {
    ...process.env,
    PATH: combinedPath,
  };
  if (process.platform === 'linux') {
    const existingLd = process.env.LD_LIBRARY_PATH || '';
    env.LD_LIBRARY_PATH = [...dllDirs, ...(existingLd ? [existingLd] : [])].join(path.delimiter);
  } else if (process.platform === 'darwin') {
    const existingDyld = process.env.DYLD_LIBRARY_PATH || '';
    env.DYLD_LIBRARY_PATH = [...dllDirs, ...(existingDyld ? [existingDyld] : [])].join(path.delimiter);
  }
  return env;
}

function getFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else if (!port) reject(new Error('Failed to allocate loopback port.'));
        else resolve(port);
      });
    });
  });
}

function computeTotalModelSizeBytes(modelPath) {
  try {
    const stat = fs.statSync(modelPath);
    const filename = path.basename(modelPath);
    const shardMatch = SHARD_NAME_RE.exec(filename);
    if (!shardMatch) return stat.size;
    const prefix = shardMatch[1].toLowerCase();
    const shardTotal = Number(shardMatch[3]);
    const dir = path.dirname(modelPath);
    let total = 0;
    for (const entry of fs.readdirSync(dir)) {
      const m = SHARD_NAME_RE.exec(entry);
      if (m && m[1].toLowerCase() === prefix && Number(m[3]) === shardTotal) {
        try {
          total += fs.statSync(path.join(dir, entry)).size;
        } catch {
          // Ignore unreadable shard
        }
      }
    }
    return total > 0 ? total : stat.size;
  } catch {
    return 0;
  }
}

function killPidWithFallback(pid) {
  return new Promise((resolve) => {
    if (!pid) {
      resolve();
      return;
    }
    if (process.platform === 'win32') {
      execFile('taskkill', ['/T', '/PID', String(pid), '/F'], { windowsHide: true, timeout: 3000 }, () => {
        resolve();
      });
      return;
    }
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Ignore already-dead process
    }
    resolve();
  });
}

async function stopRunnerInternal() {
  const child = runnerState.child;
  const pid = runnerState.pid || (child ? child.pid : null);

  runnerState.child = null;
  runnerState.pid = null;
  runnerState.port = null;
  runnerState.endpoint = '';
  runnerState.status = 'stopped';
  runnerState.modelPath = '';
  runnerState.mmprojPath = '';
  runnerState.modelId = '';
  runnerState.ctxSize = 0;
  runnerState.gpuLayers = 'auto';
  runnerState.flashAttention = 'auto';
  runnerState.cacheTypeK = 'f16';
  runnerState.cacheTypeV = 'f16';
  runnerState.threads = null;
  runnerState.batchSize = null;
  runnerState.ubatchSize = null;
  runnerState.draftModelPath = '';
  runnerState.extraArgs = '';
  runnerState.extraArgsTokens = [];

  if (!child && !pid) {
    return { ok: true, stopped: false, pid: null };
  }

  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    const timer = setTimeout(() => {
      void killPidWithFallback(pid).finally(finish);
    }, STOP_GRACE_TIMEOUT_MS);

    if (child) {
      child.once('exit', () => {
        clearTimeout(timer);
        finish();
      });
      try {
        child.kill('SIGTERM');
      } catch {
        clearTimeout(timer);
        void killPidWithFallback(pid).finally(finish);
      }
    } else {
      clearTimeout(timer);
      void killPidWithFallback(pid).finally(finish);
    }
  });

  lmStudioContext.invalidateVramCache();
  return { ok: true, stopped: true, pid };
}

function stopRunner() {
  return enqueueLifecycle(() => stopRunnerInternal());
}

async function checkEndpointHealth(port, timeoutMs = 1200) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`http://127.0.0.1:${port}/health`, {
      method: 'GET',
      signal: controller.signal,
      redirect: 'error',
    });
    await resp.body?.cancel().catch(() => {});
    return resp.status === 200;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function parseAndValidateExtraArgs(rawExtraArgs) {
  if (rawExtraArgs === undefined || rawExtraArgs === null || rawExtraArgs === '') {
    return { ok: true, tokens: [], canonical: '' };
  }
  if (Array.isArray(rawExtraArgs)) {
    const joined = rawExtraArgs.map((t) => String(t)).join(' ');
    return parseAndValidateExtraArgs(joined);
  }
  if (typeof rawExtraArgs !== 'string') {
    return { ok: false, error: 'extraArgs must be a string.' };
  }
  const input = rawExtraArgs.trim();
  if (!input) {
    return { ok: true, tokens: [], canonical: '' };
  }
  if (input.length > MAX_EXTRA_ARGS_LEN) {
    return { ok: false, error: `extraArgs exceeds ${MAX_EXTRA_ARGS_LEN} characters.` };
  }
  if (/[\0\r\n;|&<>`]|[$][(]/.test(input)) {
    return {
      ok: false,
      error: 'extraArgs contains forbidden shell metacharacters (;, |, &, <, >, `, $(), newlines).',
    };
  }

  const rawTokens = [];
  let i = 0;
  while (i < input.length) {
    while (i < input.length && /\s/.test(input[i])) i += 1;
    if (i >= input.length) break;
    let tok = '';
    let quote = null;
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
      return { ok: false, error: 'Unclosed quote in extraArgs.' };
    }
    if (tok) rawTokens.push(tok);
    if (rawTokens.length > MAX_EXTRA_ARGS_TOKENS) {
      return { ok: false, error: `Too many extraArgs tokens (max ${MAX_EXTRA_ARGS_TOKENS}).` };
    }
  }

  const normalized = [];
  for (let idx = 0; idx < rawTokens.length; idx += 1) {
    const rawTok = rawTokens[idx];
    if (!rawTok.startsWith('-')) {
      return { ok: false, error: `Unexpected positional argument '${rawTok}' in extraArgs.` };
    }
    const eqIdx = rawTok.indexOf('=');
    const flag = eqIdx > 0 ? rawTok.slice(0, eqIdx) : rawTok;
    const inlineVal = eqIdx > 0 ? rawTok.slice(eqIdx + 1) : undefined;

    if (FORBIDDEN_NETWORK_FLAGS_RE.test(flag)) {
      return {
        ok: false,
        error: `Flag '${flag}' is blocked to preserve loopback-only llama-server safety.`,
      };
    }
    if (ALLOWED_EXTRA_BOOL_FLAGS.has(flag)) {
      if (inlineVal !== undefined) {
        return { ok: false, error: `Flag '${flag}' does not take a value.` };
      }
      normalized.push(flag);
      continue;
    }
    if (ALLOWED_EXTRA_VALUE_FLAGS.has(flag)) {
      const val = inlineVal !== undefined ? inlineVal : rawTokens[idx + 1];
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

  return { ok: true, tokens: normalized, canonical: normalized.join(' ') };
}

function validateDraftModelPath(rawPath) {
  if (rawPath === undefined || rawPath === null || String(rawPath).trim() === '') {
    return { ok: true, resolved: '' };
  }
  const str = String(rawPath);
  if (str.includes('\0')) {
    return { ok: false, error: 'Draft model path contains an invalid null byte.' };
  }
  const norm = normalizePathSafe(str);
  if (!norm) {
    return { ok: true, resolved: '' };
  }
  if (!/\.gguf$/i.test(norm)) {
    return { ok: false, error: `Draft model must be a .gguf file: ${norm}` };
  }
  try {
    if (!fs.existsSync(norm) || !fs.statSync(norm).isFile()) {
      return { ok: false, error: `Draft model file not found: ${norm}` };
    }
  } catch {
    return { ok: false, error: `Draft model file cannot be accessed: ${norm}` };
  }
  return { ok: true, resolved: norm };
}

function clampOptionalInt(val, min, max) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  return Math.max(min, Math.min(max, Math.floor(val)));
}

function normalizeFlashAttention(raw, cacheTypeV) {
  const base = typeof raw === 'string' && VALID_FLASH_ATTN.has(raw.trim().toLowerCase())
    ? raw.trim().toLowerCase()
    : 'auto';
  // llama-server requires Flash Attention ON when V KV cache is quantized (q8_0 / q4_0)
  if (cacheTypeV && cacheTypeV !== 'f16') {
    return 'on';
  }
  return base;
}

function normalizeKvCacheType(raw) {
  if (typeof raw !== 'string') return 'f16';
  const lower = raw.trim().toLowerCase();
  return VALID_KV_CACHE_TYPES.has(lower) ? lower : 'f16';
}

function normalizeLoadOptions(raw = {}) {
  const cacheTypeK = normalizeKvCacheType(raw.cacheTypeK);
  const cacheTypeV = normalizeKvCacheType(raw.cacheTypeV);
  const flashAttention = normalizeFlashAttention(raw.flashAttention, cacheTypeV);
  const threads = clampOptionalInt(raw.threads, 1, 256);
  const batchSize = clampOptionalInt(raw.batchSize, 32, 16384);
  const ubatchSize = clampOptionalInt(raw.ubatchSize, 32, 8192);
  const requestedGpuLayers =
    raw.gpuLayers === 'auto'
      ? 'auto'
      : typeof raw.gpuLayers === 'number' && Number.isFinite(raw.gpuLayers)
        ? Math.max(0, Math.min(999, Math.floor(raw.gpuLayers)))
        : undefined;
  return {
    cacheTypeK,
    cacheTypeV,
    flashAttention,
    threads,
    batchSize,
    ubatchSize,
    requestedGpuLayers,
  };
}

function buildLlamaServerArgs({
  port,
  modelPath,
  mmprojPath,
  ctxSize,
  gpuLayers,
  flashAttention = 'auto',
  cacheTypeK = 'f16',
  cacheTypeV = 'f16',
  threads = null,
  batchSize = null,
  ubatchSize = null,
  draftModelPath = '',
  extraArgs = '',
}) {
  const normK = normalizeKvCacheType(cacheTypeK);
  const normV = normalizeKvCacheType(cacheTypeV);
  const effFlash = normalizeFlashAttention(flashAttention, normV);
  const args = [
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '-m',
    modelPath,
    '--ctx-size',
    String(ctxSize),
    '--n-gpu-layers',
    String(gpuLayers),
    '--flash-attn',
    effFlash,
    '--jinja',
    '--no-webui',
    '--parallel',
    '1',
  ];
  if (normK !== 'f16') {
    args.push('-ctk', normK);
  }
  if (normV !== 'f16') {
    args.push('-ctv', normV);
  }
  const safeThreads = clampOptionalInt(threads, 1, 256);
  if (safeThreads !== null) {
    args.push('-t', String(safeThreads));
  }
  const safeBatch = clampOptionalInt(batchSize, 32, 16384);
  if (safeBatch !== null) {
    args.push('-b', String(safeBatch));
  }
  const safeUbatch = clampOptionalInt(ubatchSize, 32, 8192);
  if (safeUbatch !== null) {
    args.push('-ub', String(safeUbatch));
  }
  if (mmprojPath) {
    args.push('-mm', mmprojPath);
  }
  if (draftModelPath && String(draftModelPath).trim()) {
    args.push('-md', String(draftModelPath).trim());
  }
  const extraCheck = parseAndValidateExtraArgs(extraArgs);
  if (!extraCheck.ok) {
    throw new Error(extraCheck.error);
  }
  if (extraCheck.tokens.length > 0) {
    args.push(...extraCheck.tokens);
  }
  return args;
}

function shouldReloadRunner(state, next) {
  if (!state || state.status !== 'ready' || !state.child || !state.port) {
    return true;
  }
  if (next.binaryPath && normalizeBinaryPathKey(state.binaryPath) !== normalizeBinaryPathKey(next.binaryPath)) {
    return true;
  }
  if (state.modelPath !== next.modelPath) return true;
  if ((state.mmprojPath || '') !== (next.mmprojPath || '')) return true;
  if (state.ctxSize < next.requestedCtx) return true;
  if (next.requestedGpuLayers !== undefined && state.gpuLayers !== next.requestedGpuLayers) {
    return true;
  }
  if ((state.flashAttention || 'auto') !== (next.flashAttention || 'auto')) return true;
  if ((state.cacheTypeK || 'f16') !== (next.cacheTypeK || 'f16')) return true;
  if ((state.cacheTypeV || 'f16') !== (next.cacheTypeV || 'f16')) return true;
  if ((state.threads ?? null) !== (next.threads ?? null)) return true;
  if ((state.batchSize ?? null) !== (next.batchSize ?? null)) return true;
  if ((state.ubatchSize ?? null) !== (next.ubatchSize ?? null)) return true;
  if ((state.draftModelPath || '') !== (next.draftModelPath || '')) return true;
  if ((state.extraArgs || '') !== (next.extraArgs || '')) return true;
  return false;
}

function isOomLogText(text) {
  return /cudaMalloc failed|out of memory|not enough (?:vram|memory)|failed to allocate|ggml_cuda_.*out of memory|vk::OutOfDeviceMemoryError/i.test(
    String(text || ''),
  );
}

async function spawnAndWaitReady({
  runtime,
  modelPath,
  mmprojPath,
  modelId,
  ctxSize,
  gpuLayers,
  flashAttention = 'auto',
  cacheTypeK = 'f16',
  cacheTypeV = 'f16',
  threads = null,
  batchSize = null,
  ubatchSize = null,
  draftModelPath = '',
  extraArgs = '',
  extraArgsTokens = [],
  autoExtraArgsTokens = [],
  autoCacheTypeK = null,
  autoCacheTypeV = null,
  autoFlashAttention = null,
  startupTimeoutMs,
  signal,
}) {
  const port = await getFreeLoopbackPort();
  const launchCacheK = autoCacheTypeK || cacheTypeK;
  const launchCacheV = autoCacheTypeV || cacheTypeV;
  const launchFlashAttn = autoFlashAttention || flashAttention;
  const args = buildLlamaServerArgs({
    port,
    modelPath,
    mmprojPath,
    ctxSize,
    gpuLayers,
    flashAttention: launchFlashAttn,
    cacheTypeK: launchCacheK,
    cacheTypeV: launchCacheV,
    threads,
    batchSize,
    ubatchSize,
    draftModelPath,
    extraArgs,
  });
  if (Array.isArray(autoExtraArgsTokens) && autoExtraArgsTokens.length > 0) {
    args.push(...autoExtraArgsTokens);
  }
  const childEnv = buildRunnerChildEnv(runtime.binaryPath, runtime.envPathDirs);

  runnerState.logs = [];
  if (Array.isArray(autoExtraArgsTokens) && autoExtraArgsTokens.length > 0) {
    const kvNote =
      autoCacheTypeK || autoCacheTypeV || autoFlashAttention
        ? ` | kv=${launchCacheK}/${launchCacheV} fa=${launchFlashAttn}`
        : '';
    appendRunnerLog(`[LowCon Auto-MoE] Applied: ${autoExtraArgsTokens.join(' ')}${kvNote}`);
  }
  runnerState.lastError = '';
  runnerState.status = 'starting';
  runnerState.port = port;
  runnerState.endpoint = `http://127.0.0.1:${port}/v1`;
  runnerState.modelPath = modelPath;
  runnerState.mmprojPath = mmprojPath || '';
  runnerState.modelId = modelId || path.basename(modelPath);
  runnerState.ctxSize = ctxSize;
  runnerState.gpuLayers = gpuLayers;
  runnerState.flashAttention = flashAttention;
  runnerState.cacheTypeK = cacheTypeK;
  runnerState.cacheTypeV = cacheTypeV;
  runnerState.threads = threads;
  runnerState.batchSize = batchSize;
  runnerState.ubatchSize = ubatchSize;
  runnerState.draftModelPath = draftModelPath || '';
  runnerState.extraArgs = extraArgs || '';
  runnerState.extraArgsTokens = Array.isArray(extraArgsTokens) ? extraArgsTokens : [];
  runnerState.backendVariant = runtime.backendVariant;
  runnerState.binaryPath = runtime.binaryPath;
  runnerState.runtimeFamily = runtime.runtimeFamily || 'standard';
  runnerState.runtimeLabel = runtime.runtimeLabel || '';

  const child = spawn(runtime.binaryPath, args, {
    cwd: path.dirname(runtime.binaryPath),
    env: childEnv,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  runnerState.child = child;
  runnerState.pid = child.pid || null;

  let exitedEarly = false;
  let exitCode = null;
  let exitSignal = null;

  const onStdout = (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      appendRunnerLog(line);
    }
  };
  const onStderr = (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      appendRunnerLog(line);
    }
  };
  child.stdout?.on('data', onStdout);
  child.stderr?.on('data', onStderr);

  child.once('exit', (code, sig) => {
    exitedEarly = true;
    exitCode = code;
    exitSignal = sig;
    if (runnerState.child === child) {
      runnerState.child = null;
      runnerState.pid = null;
      if (runnerState.status === 'ready') {
        runnerState.status = 'stopped';
        runnerState.endpoint = '';
        runnerState.port = null;
      }
    }
  });

  const startedAt = Date.now();
  while (Date.now() - startedAt < startupTimeoutMs) {
    if (signal && signal.aborted) {
      await stopRunnerInternal();
      return { ok: false, aborted: true, error: 'Model load aborted.' };
    }
    if (exitedEarly) {
      const logTail = runnerState.logs.slice(-8).join(' | ');
      const dllHint =
        exitCode === -1073741515 || exitCode === 3221225781
          ? ' (Windows DLL not found: verify CUDA/Vulkan vendor DLL directory)'
          : '';
      const errMsg = `llama-server exited with code ${exitCode ?? exitSignal}${dllHint}${logTail ? `: ${logTail}` : ''}`;
      runnerState.status = 'error';
      runnerState.lastError = errMsg;
      runnerState.endpoint = '';
      runnerState.port = null;
      return {
        ok: false,
        oom: isOomLogText(logTail),
        error: errMsg,
      };
    }

    const healthy = await checkEndpointHealth(port, 1000);
    if (healthy) {
      runnerState.status = 'ready';
      runnerState.lastError = '';
      return {
        ok: true,
        reloaded: true,
        endpoint: `http://127.0.0.1:${port}/v1`,
        port,
        pid: child.pid || null,
        ctxSize,
        gpuLayers,
        flashAttention,
        cacheTypeK,
        cacheTypeV,
        threads: threads ?? undefined,
        batchSize: batchSize ?? undefined,
        ubatchSize: ubatchSize ?? undefined,
        draftModelPath: draftModelPath || undefined,
        extraArgs: extraArgs || undefined,
        modelId: runnerState.modelId,
        modelPath,
        mmprojPath: mmprojPath || undefined,
        backendVariant: runtime.backendVariant,
        binaryPath: runtime.binaryPath,
        runtimeFamily: runtime.runtimeFamily || 'standard',
        runtimeLabel: runtime.runtimeLabel || undefined,
      };
    }

    await new Promise((r) => setTimeout(r, HEALTH_POLL_INTERVAL_MS));
  }

  await stopRunnerInternal();
  const timeoutMsg = `llama-server timed out waiting for /health after ${Math.round(startupTimeoutMs / 1000)}s.`;
  runnerState.status = 'error';
  runnerState.lastError = timeoutMsg;
  return { ok: false, error: timeoutMsg };
}

const MOE_OR_OFFLOAD_FLAGS = new Set([
  '--cpu-moe',
  '-cmoe',
  '--n-cpu-moe',
  '-ncmoe',
  '--n-cpu-ffn',
  '-ncffn',
  '--moe-cache-mib',
  '--moe-cache-host-mib',
  '--moe-cache-cpu-share',
  '--moe-cache-fit',
  '--override-tensor',
  '-ot',
  '--lazy-mode',
  '-lzm',
  '--fit',
  '-fit',
  '--fit-device-limit',
  '--fit-unified-limit',
]);

function hasMoEOrOffloadExtraArgs(extraArgsTokens) {
  if (!Array.isArray(extraArgsTokens) || extraArgsTokens.length === 0) return false;
  return extraArgsTokens.some((tok) => MOE_OR_OFFLOAD_FLAGS.has(tok));
}

function validateExtraShardPaths(extraArgsTokens) {
  if (!Array.isArray(extraArgsTokens) || extraArgsTokens.length === 0) {
    return { ok: true };
  }
  for (let i = 0; i < extraArgsTokens.length; i += 1) {
    const tok = extraArgsTokens[i];
    if (tok !== '--ple' && tok !== '--shard') continue;
    const rawVal = extraArgsTokens[i + 1] || '';
    const parts = rawVal
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    for (const part of parts) {
      const resolved = normalizePathSafe(part);
      if (!/\.gguf$/i.test(resolved)) {
        return { ok: false, error: `Shard/PLE file must end in .gguf: ${resolved}` };
      }
      try {
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          return { ok: false, error: `Shard/PLE file not found: ${resolved}` };
        }
      } catch {
        return { ok: false, error: `Shard/PLE file cannot be accessed: ${resolved}` };
      }
    }
  }
  return { ok: true };
}

const runtimeCapsCache = new Map();

function probeRuntimeMoeCapabilities(binaryPath, envPathDirs) {
  const key = normalizeBinaryPathKey(binaryPath);
  if (!key) {
    return { supportsMoeCache: false, supportsMoeCacheCpuShare: false, supportsLazyMode: false, supportsPle: false };
  }
  if (runtimeCapsCache.has(key)) {
    return runtimeCapsCache.get(key);
  }
  return new Promise((resolve) => {
    const childEnv = buildRunnerChildEnv(binaryPath, envPathDirs);
    execFile(
      binaryPath,
      ['--help'],
      { cwd: path.dirname(binaryPath), env: childEnv, windowsHide: true, timeout: 4000, maxBuffer: 2 * 1024 * 1024 },
      (_err, stdout, stderr) => {
        const text = `${stdout || ''}\n${stderr || ''}`;
        const caps = {
          supportsMoeCache: /--moe-cache-mib\b/.test(text),
          supportsMoeCacheCpuShare: /--moe-cache-cpu-share\b/.test(text),
          supportsLazyMode: /--lazy-mode\b/.test(text),
          supportsPle: /--ple\b/.test(text),
        };
        runtimeCapsCache.set(key, caps);
        resolve(caps);
      },
    );
  });
}

function inspectModelMoeInfoSafe(modelPath) {
  if (!modelPath) return null;
  try {
    const parsed = ggufScanner.parseGgufHeaderFromFile(modelPath);
    return parsed && parsed.moeInfo ? parsed.moeInfo : null;
  } catch {
    return null;
  }
}

/**
 * Computes optimal automatic MoE offload + GPU expert cache flags for oversized
 * Mixture-of-Experts / Engram (PLE) models when the user hasn't provided manual overrides.
 */
function computeAutoMoePlan({
  modelSizeBytes,
  availableVramBytes,
  mmprojSizeBytes = 0,
  ctxSize = 16384,
  cacheTypeK = 'f16',
  cacheTypeV = 'f16',
  flashAttention = 'auto',
  moeInfo,
  runtimeCaps,
  userExtraArgsTokens = [],
}) {
  if (hasMoEOrOffloadExtraArgs(userExtraArgsTokens)) {
    return { applied: false, autoExtraArgsTokens: [], gpuLayersOverride: undefined };
  }
  if (!moeInfo || (!moeInfo.isMoe && !moeInfo.hasPleTable)) {
    return { applied: false, autoExtraArgsTokens: [], gpuLayersOverride: undefined };
  }
  if (!availableVramBytes || availableVramBytes <= 0 || !modelSizeBytes || modelSizeBytes <= 0) {
    return { applied: false, autoExtraArgsTokens: [], gpuLayersOverride: undefined };
  }
  // If the entire model comfortably fits in VRAM, keep it fully on GPU for max speed.
  if (modelSizeBytes <= availableVramBytes * 0.85) {
    return { applied: false, autoExtraArgsTokens: [], gpuLayersOverride: undefined };
  }

  // Upgrade default f16 KV / auto FA to q8_0 KV + FA on oversized MoE models to save VRAM
  // and speed up long-context Agent prefill (never overriding explicit user choices).
  const autoUpgradeKv =
    cacheTypeK === 'f16' && cacheTypeV === 'f16' && flashAttention === 'auto';
  const effKvQuantized = autoUpgradeKv || (cacheTypeK !== 'f16' && cacheTypeV !== 'f16');

  const availableMiB = Math.floor(availableVramBytes / (1024 * 1024));
  const mmprojMiB = mmprojSizeBytes > 0 ? Math.ceil(mmprojSizeBytes / (1024 * 1024)) : 0;
  // Measured on Qwen4-35B-A3B (UD-IQ4_XS + mmproj-F16 + 32K ctx): non-cache VRAM is ~2,900 MiB
  // dense/CUDA/compute + mmproj + KV cache, plus ~170-220 MiB spike during 13K+ Agent prefill.
  const denseAndComputeMiB = 2944;
  const kvMiB = Math.round((Math.max(4096, ctxSize) / 32768) * (effKvQuantized ? 448 : 832));
  // Keep ~1 GiB free headroom for Windows desktop GPU apps (Overlay/Wallpaper/Electron) & spikes.
  const safetyCushionMiB = 1024;
  const rawCacheMiB = availableMiB - mmprojMiB - denseAndComputeMiB - kvMiB - safetyCushionMiB;
  const maxCacheMiB = Math.floor(availableMiB * 0.65);
  const cacheMiB = Math.max(0, Math.min(maxCacheMiB, Math.floor(rawCacheMiB / 512) * 512));

  const autoTokens = [];
  if (moeInfo.hasPleTable) {
    autoTokens.push('-ot', 'per_layer_token_embd=CPU');
    if (runtimeCaps && runtimeCaps.supportsLazyMode) {
      autoTokens.push('--lazy-mode', 'on');
    }
  }
  if (moeInfo.isMoe) {
    autoTokens.push('-cmoe');
    if (runtimeCaps && runtimeCaps.supportsMoeCache && cacheMiB >= 1024) {
      autoTokens.push('--moe-cache-mib', String(cacheMiB));
      if (runtimeCaps.supportsMoeCacheCpuShare) {
        autoTokens.push('--moe-cache-cpu-share', '0.5');
      }
    }
  }

  if (autoTokens.length === 0) {
    return { applied: false, autoExtraArgsTokens: [], gpuLayersOverride: undefined };
  }
  return {
    applied: true,
    autoExtraArgsTokens: autoTokens,
    gpuLayersOverride: 999,
    cacheMiB: runtimeCaps && runtimeCaps.supportsMoeCache && cacheMiB >= 1024 ? cacheMiB : 0,
    ...(autoUpgradeKv
      ? { autoCacheTypeK: 'q8_0', autoCacheTypeV: 'q8_0', autoFlashAttention: 'on' }
      : {}),
  };
}

async function computeSafeLaunchPlan({
  modelPath,
  mmprojPath = '',
  targetContextLength,
  minRequiredContextLength,
  gpuLayers,
  cacheTypeK = 'f16',
  cacheTypeV = 'f16',
  flashAttention = 'auto',
  extraArgsTokens = [],
  runtime = null,
}) {
  const desired =
    typeof targetContextLength === 'number' && Number.isFinite(targetContextLength) && targetContextLength >= 256
      ? Math.min(131072, Math.floor(targetContextLength))
      : 8192;
  const minFloor = Math.min(desired, Math.max(1024, Math.floor(minRequiredContextLength || 1024)));

  if (typeof gpuLayers === 'number' && Number.isFinite(gpuLayers)) {
    const clampedNgl = Math.max(0, Math.min(999, Math.floor(gpuLayers)));
    return { ctxSize: desired, gpuLayers: clampedNgl, autoExtraArgsTokens: [] };
  }

  // When MoE CPU offload, GPU expert caching, tensor overrides, or lazy PLE loading are set,
  // total file size on disk does not reflect VRAM usage — preserve the requested context length.
  if (hasMoEOrOffloadExtraArgs(extraArgsTokens)) {
    return { ctxSize: desired, gpuLayers: 'auto', autoExtraArgsTokens: [] };
  }

  const nvidiaVram = await lmStudioContext.queryNvidiaFreeVramBytes().catch(() => null);
  const modelSizeBytes = computeTotalModelSizeBytes(modelPath);
  if (!nvidiaVram || !nvidiaVram.totalBytes || modelSizeBytes <= 0) {
    return { ctxSize: desired, gpuLayers: 'auto', autoExtraArgsTokens: [] };
  }

  const availableVramBytes =
    runnerState.status === 'ready'
      ? Math.min(nvidiaVram.totalBytes * 0.94, nvidiaVram.freeBytes + computeTotalModelSizeBytes(runnerState.modelPath))
      : nvidiaVram.freeBytes;

  // Auto-detect oversized MoE / PLE models (e.g. Qwen4-35B-A3B on 12GB VRAM) and apply
  // hybrid CPU experts + VRAM hot-expert cache + lazy CPU PLE automatically.
  const moeInfo = inspectModelMoeInfoSafe(modelPath);
  if (moeInfo && (moeInfo.isMoe || moeInfo.hasPleTable) && modelSizeBytes > availableVramBytes * 0.85) {
    const runtimeCaps = runtime
      ? await probeRuntimeMoeCapabilities(runtime.binaryPath, runtime.envPathDirs)
      : { supportsMoeCache: false, supportsLazyMode: false, supportsPle: false };
    let mmprojSizeBytes = 0;
    if (mmprojPath) {
      try {
        mmprojSizeBytes = fs.statSync(mmprojPath).size;
      } catch {
        mmprojSizeBytes = 900 * 1024 * 1024;
      }
    }
    const autoMoe = computeAutoMoePlan({
      modelSizeBytes,
      availableVramBytes,
      mmprojSizeBytes,
      ctxSize: desired,
      cacheTypeK,
      cacheTypeV,
      flashAttention,
      moeInfo,
      runtimeCaps,
      userExtraArgsTokens: extraArgsTokens,
    });
    if (autoMoe.applied) {
      return {
        ctxSize: desired,
        gpuLayers: autoMoe.gpuLayersOverride ?? 999,
        autoExtraArgsTokens: autoMoe.autoExtraArgsTokens,
        autoCacheTypeK: autoMoe.autoCacheTypeK || null,
        autoCacheTypeV: autoMoe.autoCacheTypeV || null,
        autoFlashAttention: autoMoe.autoFlashAttention || null,
      };
    }
  }

  const safeBudget = availableVramBytes - 300 * 1024 * 1024;

  // If weights alone exceed safe VRAM budget, let llama.cpp auto-split / cap context safely
  if (modelSizeBytes > safeBudget * 0.92) {
    return {
      ctxSize: Math.min(desired, Math.max(minFloor, 4096)),
      gpuLayers: 'auto',
      autoExtraArgsTokens: [],
    };
  }

  const plan = lmStudioContext.selectGpuSafeContextPlan({
    desiredContextLength: desired,
    minRequiredContextLength: minFloor,
    availableVramBytes,
    modelSizeBytes,
  });

  return {
    ctxSize: plan.offloadKvGpu ? plan.contextLength : Math.min(desired, Math.max(minFloor, 8192)),
    gpuLayers: 'auto',
    autoExtraArgsTokens: [],
  };
}

function normalizePathSafe(p) {
  if (typeof p !== 'string' || !p.trim()) return '';
  try {
    return path.resolve(p.trim());
  } catch {
    return p.trim();
  }
}

async function ensureModelLoadedInternal({
  modelPath,
  mmprojPath,
  modelId,
  targetContextLength = 8192,
  minRequiredContextLength = 1024,
  gpuLayers,
  flashAttention,
  cacheTypeK,
  cacheTypeV,
  threads,
  batchSize,
  ubatchSize,
  draftModelPath,
  extraArgs,
  llamaServerPath,
  forceReload = false,
  startupTimeoutMs = DEFAULT_STARTUP_TIMEOUT_MS,
  signal,
}) {
  const normModel = normalizePathSafe(modelPath);
  if (!normModel || !fs.existsSync(normModel) || !fs.statSync(normModel).isFile()) {
    return {
      ok: false,
      error: normModel
        ? `GGUF model file not found: ${normModel}`
        : 'GGUF model file path is required.',
    };
  }

  const normMmproj = normalizePathSafe(mmprojPath);
  const resolvedMmproj =
    normMmproj && fs.existsSync(normMmproj) && fs.statSync(normMmproj).isFile() ? normMmproj : '';

  const draftCheck = validateDraftModelPath(draftModelPath);
  if (!draftCheck.ok) {
    return { ok: false, error: draftCheck.error };
  }
  const extraCheck = parseAndValidateExtraArgs(extraArgs);
  if (!extraCheck.ok) {
    return { ok: false, error: extraCheck.error };
  }
  const shardCheck = validateExtraShardPaths(extraCheck.tokens);
  if (!shardCheck.ok) {
    return { ok: false, error: shardCheck.error };
  }

  const preferredFamily =
    llamaServerPath && String(llamaServerPath).trim()
      ? undefined
      : inferRequiredRuntimeFamily(normModel, modelId);
  const runtime = findLlamaServerBinary(llamaServerPath, preferredFamily ? { preferredFamily } : {});
  if (!runtime) {
    return {
      ok: false,
      error:
        'No llama-server binary found. Install llama.cpp (e.g. into %APPDATA%\\lowcon\\runtimes\\llama-cpp\\) or set the llama-server path in Settings.',
    };
  }

  const requestedCtx =
    typeof targetContextLength === 'number' && Number.isFinite(targetContextLength) && targetContextLength >= 256
      ? Math.min(131072, Math.floor(targetContextLength))
      : 8192;
  const opts = normalizeLoadOptions({
    gpuLayers,
    flashAttention,
    cacheTypeK,
    cacheTypeV,
    threads,
    batchSize,
    ubatchSize,
  });

  const nextCheck = {
    binaryPath: runtime.binaryPath,
    modelPath: normModel,
    mmprojPath: resolvedMmproj,
    requestedCtx,
    requestedGpuLayers: opts.requestedGpuLayers,
    flashAttention: opts.flashAttention,
    cacheTypeK: opts.cacheTypeK,
    cacheTypeV: opts.cacheTypeV,
    threads: opts.threads,
    batchSize: opts.batchSize,
    ubatchSize: opts.ubatchSize,
    draftModelPath: draftCheck.resolved,
    extraArgs: extraCheck.canonical,
  };

  // Reuse active runner only if model, mmproj, GPU layers, KV cache, flash-attn, threads/batch,
  // draft model, extraArgs all match and ctxSize is sufficient
  if (!forceReload && !shouldReloadRunner(runnerState, nextCheck)) {
    const stillHealthy = await checkEndpointHealth(runnerState.port, 1000);
    if (stillHealthy) {
      return {
        ok: true,
        reloaded: false,
        endpoint: runnerState.endpoint,
        port: runnerState.port,
        pid: runnerState.pid,
        ctxSize: runnerState.ctxSize,
        gpuLayers: runnerState.gpuLayers,
        flashAttention: runnerState.flashAttention,
        cacheTypeK: runnerState.cacheTypeK,
        cacheTypeV: runnerState.cacheTypeV,
        threads: runnerState.threads ?? undefined,
        batchSize: runnerState.batchSize ?? undefined,
        ubatchSize: runnerState.ubatchSize ?? undefined,
        draftModelPath: runnerState.draftModelPath || undefined,
        extraArgs: runnerState.extraArgs || undefined,
        modelId: runnerState.modelId,
        modelPath: runnerState.modelPath,
        mmprojPath: runnerState.mmprojPath || undefined,
        backendVariant: runnerState.backendVariant,
        binaryPath: runnerState.binaryPath,
        runtimeFamily: runnerState.runtimeFamily || 'standard',
        runtimeLabel: runnerState.runtimeLabel || undefined,
      };
    }
  }

  if (runnerState.child || runnerState.pid) {
    await stopRunnerInternal();
    lmStudioContext.invalidateVramCache();
    await new Promise((r) => setTimeout(r, 250));
  }

  const launchPlan = await computeSafeLaunchPlan({
    modelPath: normModel,
    mmprojPath: resolvedMmproj,
    targetContextLength: requestedCtx,
    minRequiredContextLength,
    gpuLayers: opts.requestedGpuLayers,
    cacheTypeK: opts.cacheTypeK,
    cacheTypeV: opts.cacheTypeV,
    flashAttention: opts.flashAttention,
    extraArgsTokens: extraCheck.tokens,
    runtime,
  });

  let attempt = await spawnAndWaitReady({
    runtime,
    modelPath: normModel,
    mmprojPath: resolvedMmproj,
    modelId: modelId || path.basename(normModel),
    ctxSize: launchPlan.ctxSize,
    gpuLayers: launchPlan.gpuLayers,
    flashAttention: opts.flashAttention,
    cacheTypeK: opts.cacheTypeK,
    cacheTypeV: opts.cacheTypeV,
    threads: opts.threads,
    batchSize: opts.batchSize,
    ubatchSize: opts.ubatchSize,
    draftModelPath: draftCheck.resolved,
    extraArgs: extraCheck.canonical,
    extraArgsTokens: extraCheck.tokens,
    autoExtraArgsTokens: launchPlan.autoExtraArgsTokens || [],
    autoCacheTypeK: launchPlan.autoCacheTypeK || null,
    autoCacheTypeV: launchPlan.autoCacheTypeV || null,
    autoFlashAttention: launchPlan.autoFlashAttention || null,
    startupTimeoutMs,
    signal,
  });

  // Safe VRAM OOM fallback: step down ctxSize and/or fallback to CPU layers if GPU OOM occurred
  if (!attempt.ok && attempt.oom && !attempt.aborted) {
    const steppedCtx = Math.max(
      Math.min(launchPlan.ctxSize, Math.max(2048, minRequiredContextLength || 2048)),
      Math.floor(launchPlan.ctxSize / 2),
    );
    const fallbackGpuLayers = launchPlan.ctxSize > 4096 ? launchPlan.gpuLayers : 0;
    const fallbackCtx = launchPlan.ctxSize > 4096 ? Math.min(4096, steppedCtx) : launchPlan.ctxSize;
    let fallbackAutoTokens = [];
    if (Array.isArray(launchPlan.autoExtraArgsTokens) && launchPlan.autoExtraArgsTokens.length > 0) {
      // Preserve CPU/lazy MoE offload flags on OOM retry, halving (or dropping) --moe-cache-mib
      const src = launchPlan.autoExtraArgsTokens;
      let keptMoeCache = false;
      for (let i = 0; i < src.length; i += 1) {
        if (src[i] === '--moe-cache-mib') {
          const prevMiB = Number(src[i + 1]) || 0;
          const halved = Math.floor(prevMiB / 2 / 512) * 512;
          if (halved >= 1024) {
            fallbackAutoTokens.push('--moe-cache-mib', String(halved));
            keptMoeCache = true;
          }
          i += 1;
        } else if (src[i] === '--moe-cache-cpu-share') {
          if (keptMoeCache) {
            fallbackAutoTokens.push(src[i], src[i + 1]);
          }
          i += 1;
        } else {
          fallbackAutoTokens.push(src[i]);
        }
      }
    }
    attempt = await spawnAndWaitReady({
      runtime,
      modelPath: normModel,
      mmprojPath: resolvedMmproj,
      modelId: modelId || path.basename(normModel),
      ctxSize: fallbackCtx,
      gpuLayers: fallbackGpuLayers,
      flashAttention: opts.flashAttention,
      cacheTypeK: opts.cacheTypeK,
      cacheTypeV: opts.cacheTypeV,
      threads: opts.threads,
      batchSize: opts.batchSize,
      ubatchSize: opts.ubatchSize,
      draftModelPath: draftCheck.resolved,
      extraArgs: extraCheck.canonical,
      extraArgsTokens: extraCheck.tokens,
      autoExtraArgsTokens: fallbackAutoTokens,
      autoCacheTypeK: launchPlan.autoCacheTypeK || null,
      autoCacheTypeV: launchPlan.autoCacheTypeV || null,
      autoFlashAttention: launchPlan.autoFlashAttention || null,
      startupTimeoutMs,
      signal,
    });
  }

  return attempt;
}

function ensureModelLoaded(options) {
  return enqueueLifecycle(() => ensureModelLoadedInternal(options));
}

function getRuntimeStatus(customPath, options = {}) {
  const detected = detectLlamaServerRuntimes(customPath, options);
  return {
    runtimeFound: detected.found,
    selectedRuntime: detected.selected
      ? {
          binaryPath: detected.selected.binaryPath,
          source: detected.selected.source,
          backendVariant: detected.selected.backendVariant,
          runtimeFamily: detected.selected.runtimeFamily,
          supportedFamilies: detected.selected.supportedFamilies,
          runtimeLabel: detected.selected.runtimeLabel,
          envPathDirs: detected.selected.envPathDirs,
        }
      : null,
    candidates: detected.candidates.map((c) => ({
      binaryPath: c.binaryPath,
      source: c.source,
      backendVariant: c.backendVariant,
      runtimeFamily: c.runtimeFamily,
      supportedFamilies: c.supportedFamilies,
      runtimeLabel: c.runtimeLabel,
    })),
    status: runnerState.status,
    pid: runnerState.pid,
    port: runnerState.port,
    endpoint: runnerState.endpoint,
    modelPath: runnerState.modelPath,
    mmprojPath: runnerState.mmprojPath || undefined,
    modelId: runnerState.modelId,
    ctxSize: runnerState.ctxSize,
    gpuLayers: runnerState.gpuLayers,
    flashAttention: runnerState.flashAttention,
    cacheTypeK: runnerState.cacheTypeK,
    cacheTypeV: runnerState.cacheTypeV,
    threads: runnerState.threads ?? undefined,
    batchSize: runnerState.batchSize ?? undefined,
    ubatchSize: runnerState.ubatchSize ?? undefined,
    draftModelPath: runnerState.draftModelPath || undefined,
    extraArgs: runnerState.extraArgs || undefined,
    backendVariant: runnerState.backendVariant,
    binaryPath: runnerState.binaryPath || undefined,
    runtimeFamily: runnerState.runtimeFamily || 'standard',
    runtimeLabel: runnerState.runtimeLabel || undefined,
    lastError: runnerState.lastError || undefined,
    logs: [...runnerState.logs],
  };
}

module.exports = {
  buildLlamaServerArgs,
  buildRunnerChildEnv,
  buildRuntimeLabel,
  classifyBackendVariant,
  classifyRuntimeFamily,
  collectVendorDllDirs,
  computeAutoMoePlan,
  detectLlamaServerRuntimes,
  ensureModelLoaded,
  findLlamaServerBinary,
  getManagedRuntimeRootDir,
  getRuntimeStatus,
  hasMoEOrOffloadExtraArgs,
  inferRequiredRuntimeFamily,
  normalizeLoadOptions,
  parseAndValidateExtraArgs,
  readRuntimeManifest,
  shouldReloadRunner,
  stopRunner,
  validateDraftModelPath,
  validateExtraShardPaths,
};
