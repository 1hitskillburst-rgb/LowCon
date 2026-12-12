const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const lmStudioContext = require('./lmStudioContext.cjs');

const LLAMA_EXE_NAME = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
const HEALTH_POLL_INTERVAL_MS = 250;
const DEFAULT_STARTUP_TIMEOUT_MS = 120000;
const STOP_GRACE_TIMEOUT_MS = 2000;
const MAX_LOG_LINES = 80;

const SHARD_NAME_RE = /^(.+)-(\d{5})-of-(\d{5})\.gguf$/i;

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
  backendVariant: '',
  binaryPath: '',
  lastError: '',
  logs: [],
};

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
  const wantsCuda12 = lowerBin.includes('cuda12');
  const wantsCuda = !wantsCuda12 && lowerBin.includes('cuda');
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
        (wantsCuda12 && lowerName.includes('cuda12')) ||
        (wantsCuda && lowerName.includes('cuda') && !lowerName.includes('cuda12')) ||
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
    candidates.push({
      binaryPath: normalized,
      source,
      sourcePriority,
      backendVariant: classifyBackendVariant(normalized),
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

  candidates.sort((a, b) => {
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

function buildLlamaServerArgs({
  port,
  modelPath,
  mmprojPath,
  ctxSize,
  gpuLayers,
}) {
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
    'auto',
    '--jinja',
    '--no-webui',
    '--parallel',
    '1',
  ];
  if (mmprojPath) {
    args.push('-mm', mmprojPath);
  }
  return args;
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
  startupTimeoutMs,
  signal,
}) {
  const port = await getFreeLoopbackPort();
  const args = buildLlamaServerArgs({ port, modelPath, mmprojPath, ctxSize, gpuLayers });
  const childEnv = buildRunnerChildEnv(runtime.binaryPath, runtime.envPathDirs);

  runnerState.logs = [];
  runnerState.lastError = '';
  runnerState.status = 'starting';
  runnerState.port = port;
  runnerState.endpoint = `http://127.0.0.1:${port}/v1`;
  runnerState.modelPath = modelPath;
  runnerState.mmprojPath = mmprojPath || '';
  runnerState.modelId = modelId || path.basename(modelPath);
  runnerState.ctxSize = ctxSize;
  runnerState.gpuLayers = gpuLayers;
  runnerState.backendVariant = runtime.backendVariant;
  runnerState.binaryPath = runtime.binaryPath;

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
        modelId: runnerState.modelId,
        modelPath,
        mmprojPath: mmprojPath || undefined,
        backendVariant: runtime.backendVariant,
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

async function computeSafeLaunchPlan({
  modelPath,
  targetContextLength,
  minRequiredContextLength,
  gpuLayers,
}) {
  const desired =
    typeof targetContextLength === 'number' && Number.isFinite(targetContextLength) && targetContextLength >= 256
      ? Math.min(131072, Math.floor(targetContextLength))
      : 8192;
  const minFloor = Math.min(desired, Math.max(1024, Math.floor(minRequiredContextLength || 1024)));

  if (typeof gpuLayers === 'number' && Number.isFinite(gpuLayers)) {
    const clampedNgl = Math.max(0, Math.min(999, Math.floor(gpuLayers)));
    return { ctxSize: desired, gpuLayers: clampedNgl };
  }

  const nvidiaVram = await lmStudioContext.queryNvidiaFreeVramBytes().catch(() => null);
  const modelSizeBytes = computeTotalModelSizeBytes(modelPath);
  if (!nvidiaVram || !nvidiaVram.totalBytes || modelSizeBytes <= 0) {
    return { ctxSize: desired, gpuLayers: 'auto' };
  }

  const availableVramBytes =
    runnerState.status === 'ready'
      ? Math.min(nvidiaVram.totalBytes * 0.94, nvidiaVram.freeBytes + computeTotalModelSizeBytes(runnerState.modelPath))
      : nvidiaVram.freeBytes;
  const safeBudget = availableVramBytes - 300 * 1024 * 1024;

  // If weights alone exceed safe VRAM budget, let llama.cpp auto-split / cap context safely
  if (modelSizeBytes > safeBudget * 0.92) {
    return {
      ctxSize: Math.min(desired, Math.max(minFloor, 4096)),
      gpuLayers: 'auto',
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

  const runtime = findLlamaServerBinary(llamaServerPath);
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
  const requestedGpuLayers =
    typeof gpuLayers === 'number' && Number.isFinite(gpuLayers)
      ? Math.max(0, Math.min(999, Math.floor(gpuLayers)))
      : undefined;

  // Reuse active runner if same model, mmproj, compatible GPU layer setting, and sufficient ctx
  if (
    !forceReload &&
    runnerState.status === 'ready' &&
    runnerState.child &&
    runnerState.port &&
    runnerState.modelPath === normModel &&
    runnerState.mmprojPath === resolvedMmproj &&
    runnerState.ctxSize >= requestedCtx &&
    (requestedGpuLayers === undefined || runnerState.gpuLayers === requestedGpuLayers)
  ) {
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
        modelId: runnerState.modelId,
        modelPath: runnerState.modelPath,
        mmprojPath: runnerState.mmprojPath || undefined,
        backendVariant: runnerState.backendVariant,
      };
    }
  }

  if (runnerState.child || runnerState.pid) {
    await stopRunnerInternal();
  }

  const launchPlan = await computeSafeLaunchPlan({
    modelPath: normModel,
    targetContextLength: requestedCtx,
    minRequiredContextLength,
    gpuLayers: requestedGpuLayers,
  });

  let attempt = await spawnAndWaitReady({
    runtime,
    modelPath: normModel,
    mmprojPath: resolvedMmproj,
    modelId: modelId || path.basename(normModel),
    ctxSize: launchPlan.ctxSize,
    gpuLayers: launchPlan.gpuLayers,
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
    attempt = await spawnAndWaitReady({
      runtime,
      modelPath: normModel,
      mmprojPath: resolvedMmproj,
      modelId: modelId || path.basename(normModel),
      ctxSize: fallbackCtx,
      gpuLayers: fallbackGpuLayers,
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
          envPathDirs: detected.selected.envPathDirs,
        }
      : null,
    candidates: detected.candidates.map((c) => ({
      binaryPath: c.binaryPath,
      source: c.source,
      backendVariant: c.backendVariant,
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
    backendVariant: runnerState.backendVariant,
    lastError: runnerState.lastError || undefined,
    logs: [...runnerState.logs],
  };
}

module.exports = {
  buildLlamaServerArgs,
  buildRunnerChildEnv,
  classifyBackendVariant,
  collectVendorDllDirs,
  detectLlamaServerRuntimes,
  ensureModelLoaded,
  findLlamaServerBinary,
  getManagedRuntimeRootDir,
  getRuntimeStatus,
  stopRunner,
};
