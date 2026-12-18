const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VRAM_HEADROOM_BYTES = 300 * 1024 * 1024; // 300 MiB compute scratchpad buffer
const VRAM_CACHE_TTL_MS = 4000;
const ESTIMATE_CACHE_TTL_MS = 60000;

let cachedNvidiaVram = null;
let lastUnloadedVramFreeBytes = null;
const estimateGpuCache = new Map();
const recentGpuCapCache = new Map();

function invalidateVramCache() {
  cachedNvidiaVram = null;
}

function parseLmsEstimateOutput(rawText) {
  const text = typeof rawText === 'string' ? rawText : '';
  if (!text) return null;
  const match = /Estimated GPU Memory:\s*([0-9]+(?:\.[0-9]+)?)\s*(GiB|MiB|KiB|GB|MB|KB|B)\b/i.exec(text);
  if (!match) return null;
  const val = Number(match[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = match[2].toLowerCase();
  const mult =
    unit === 'gib'
      ? 1024 ** 3
      : unit === 'mib'
        ? 1024 ** 2
        : unit === 'kib'
          ? 1024
          : unit === 'gb'
            ? 1000 ** 3
            : unit === 'mb'
              ? 1000 ** 2
              : unit === 'kb'
                ? 1000
                : 1;
  return Math.round(val * mult);
}

function queryNvidiaFreeVramBytes() {
  const now = Date.now();
  if (cachedNvidiaVram && now - cachedNvidiaVram.ts < VRAM_CACHE_TTL_MS) {
    return Promise.resolve(cachedNvidiaVram.value);
  }
  return new Promise((resolve) => {
    try {
      execFile(
        'nvidia-smi',
        ['--query-gpu=memory.free,memory.total', '--format=csv,noheader,nounits'],
        { timeout: 1500, windowsHide: true },
        (err, stdout) => {
          if (err || !stdout) {
            cachedNvidiaVram = { ts: Date.now(), value: null };
            resolve(null);
            return;
          }
          let best = null;
          for (const line of String(stdout).split(/\r?\n/)) {
            const parts = line.split(',').map((s) => Number(s.trim()));
            if (
              parts.length >= 2 &&
              Number.isFinite(parts[0]) &&
              Number.isFinite(parts[1]) &&
              parts[1] > 0
            ) {
              const candidate = {
                freeBytes: Math.max(0, parts[0]) * 1024 * 1024,
                totalBytes: parts[1] * 1024 * 1024,
              };
              if (!best || candidate.totalBytes > best.totalBytes) {
                best = candidate;
              }
            }
          }
          cachedNvidiaVram = { ts: Date.now(), value: best };
          resolve(best);
        },
      );
    } catch {
      cachedNvidiaVram = { ts: Date.now(), value: null };
      resolve(null);
    }
  });
}

function assessVramFitForLoad({
  modelSizeBytes,
  loadedInstancesCount = 0,
  currentLoadedGpuBytes = null,
  loadedOffloadKvCacheToGpu = null,
  desiredContextLength,
  nvidiaVram,
  estimatedGpuBytes,
}) {
  if (!nvidiaVram || !nvidiaVram.totalBytes) {
    return { shouldDisableGpuKvOffload: false, availableVramBytes: null, estimatedGpuBytes: estimatedGpuBytes ?? null };
  }

  const sizeBytes = typeof modelSizeBytes === 'number' && Number.isFinite(modelSizeBytes) && modelSizeBytes > 0
    ? modelSizeBytes
    : 0;
  const loadedFootprintBytes =
    typeof currentLoadedGpuBytes === 'number' &&
    Number.isFinite(currentLoadedGpuBytes) &&
    currentLoadedGpuBytes > 0 &&
    loadedOffloadKvCacheToGpu !== false
      ? Math.max(sizeBytes, currentLoadedGpuBytes)
      : sizeBytes;
  const availableVramBytes =
    loadedInstancesCount > 0
      ? Math.min(
          nvidiaVram.totalBytes * 0.94,
          nvidiaVram.freeBytes + loadedFootprintBytes,
          ...(typeof lastUnloadedVramFreeBytes === 'number' && lastUnloadedVramFreeBytes > 0
            ? [lastUnloadedVramFreeBytes]
            : []),
        )
      : nvidiaVram.freeBytes;

  if (typeof estimatedGpuBytes === 'number' && Number.isFinite(estimatedGpuBytes) && estimatedGpuBytes > 0) {
    const over = estimatedGpuBytes > availableVramBytes - VRAM_HEADROOM_BYTES;
    return {
      shouldDisableGpuKvOffload: over,
      availableVramBytes,
      estimatedGpuBytes,
      ...(over
        ? {
            reason: `Estimated GPU memory (${(estimatedGpuBytes / 1024 ** 3).toFixed(2)} GiB) exceeds safe available VRAM (${((availableVramBytes - VRAM_HEADROOM_BYTES) / 1024 ** 3).toFixed(2)} GiB).`,
          }
        : {}),
    };
  }

  if (sizeBytes > 0 && sizeBytes > availableVramBytes * 0.72 && desiredContextLength >= 16384) {
    return {
      shouldDisableGpuKvOffload: true,
      availableVramBytes,
      estimatedGpuBytes: null,
      reason: `Model weights (${(sizeBytes / 1024 ** 3).toFixed(2)} GiB) leave tight VRAM headroom for ${desiredContextLength}-token GPU KV cache.`,
    };
  }

  return { shouldDisableGpuKvOffload: false, availableVramBytes, estimatedGpuBytes: null };
}

function measureMessagePayloadCost(messages) {
  let totalChars = 0;
  let imageCount = 0;
  if (Array.isArray(messages)) {
    for (const m of messages) {
      if (!m) continue;
      if (typeof m.content === 'string') {
        totalChars += m.content.length;
      } else if (Array.isArray(m.content)) {
        for (const p of m.content) {
          if (p && p.type === 'text' && typeof p.text === 'string') {
            totalChars += p.text.length;
          } else if (p && p.type === 'image_url') {
            imageCount += 1;
          }
        }
      }
      if (Array.isArray(m.tool_calls)) {
        totalChars += JSON.stringify(m.tool_calls).length;
      }
    }
  }
  return { totalChars, imageCount };
}

function estimateMinRequiredContextTokens(messages, tools) {
  let { totalChars, imageCount } = measureMessagePayloadCost(messages);
  if (Array.isArray(tools) && tools.length > 0) {
    totalChars += JSON.stringify(tools).length;
  }
  // Conservative chars-per-token + image patch tokens + reply headroom
  return Math.max(1024, Math.ceil(totalChars / 2.8) + imageCount * 512 + 768);
}

const GPU_CONTEXT_STEPS = [131072, 98304, 65536, 49152, 32768, 24576, 16384, 12288, 8192, 6144, 4096, 2048];

function selectGpuSafeContextPlan({
  desiredContextLength,
  minRequiredContextLength = 1024,
  availableVramBytes,
  baseCtx = 8192,
  estimateAtBase = null,
  desiredEstimateBytes = null,
  modelSizeBytes = null,
}) {
  if (!availableVramBytes || availableVramBytes <= 0) {
    return { contextLength: desiredContextLength, offloadKvGpu: true };
  }
  const safeBudget = availableVramBytes - VRAM_HEADROOM_BYTES;
  if (typeof desiredEstimateBytes === 'number' && desiredEstimateBytes > 0 && desiredEstimateBytes <= safeBudget) {
    return { contextLength: desiredContextLength, offloadKvGpu: true };
  }

  const floor = Math.min(desiredContextLength, Math.max(1024, Math.floor(minRequiredContextLength || 1024)));

  const hasLinearProbe =
    typeof desiredEstimateBytes === 'number' &&
    desiredEstimateBytes > 0 &&
    typeof estimateAtBase === 'number' &&
    estimateAtBase > 0 &&
    desiredContextLength > baseCtx &&
    desiredEstimateBytes > estimateAtBase;

  if (hasLinearProbe) {
    const bytesPerToken = (desiredEstimateBytes - estimateAtBase) / (desiredContextLength - baseCtx);
    const maxLinearCtx = baseCtx + Math.floor((safeBudget - estimateAtBase) / bytesPerToken);
    if (maxLinearCtx >= floor) {
      const candidate = GPU_CONTEXT_STEPS.find(
        (c) => c < desiredContextLength && c >= floor && c <= maxLinearCtx,
      );
      const chosen =
        candidate ||
        Math.min(
          desiredContextLength - 1,
          Math.max(floor, Math.floor(maxLinearCtx / 512) * 512),
        );
      if (chosen >= floor && chosen < desiredContextLength) {
        return {
          contextLength: chosen,
          offloadKvGpu: true,
          reason: `Capped LM Studio context to ${chosen.toLocaleString('en-US')} tokens to keep KV cache 100% in GPU VRAM (${(safeBudget / 1024 ** 3).toFixed(2)} GiB safe budget).`,
        };
      }
    }
  } else {
    // Fallback only when linear probe isn't available (e.g. no lms CLI): step down using safe ratios
    const sizeBytes = typeof modelSizeBytes === 'number' && modelSizeBytes > 0 ? modelSizeBytes : 0;
    if (sizeBytes > 0 && sizeBytes <= safeBudget * 0.9 && desiredContextLength > 2048) {
      const candidateSteps = GPU_CONTEXT_STEPS.filter((c) => c < desiredContextLength && c >= floor);
      const fallbackCtx =
        sizeBytes <= safeBudget * 0.78
          ? candidateSteps.find((c) => c <= 16384) ||
            candidateSteps.find((c) => c <= 32768) ||
            candidateSteps[candidateSteps.length - 1]
          : candidateSteps.find((c) => c <= 8192) || candidateSteps[candidateSteps.length - 1];
      if (fallbackCtx) {
        return {
          contextLength: fallbackCtx,
          offloadKvGpu: true,
          reason: `Capped LM Studio context to ${fallbackCtx.toLocaleString('en-US')} tokens so model weights + KV cache stay on GPU.`,
        };
      }
    }
  }

  return {
    contextLength: desiredContextLength,
    offloadKvGpu: false,
    reason: `Prompt requires ${floor.toLocaleString('en-US')}–${desiredContextLength.toLocaleString('en-US')} tokens, which exceeds GPU VRAM headroom; disabling GPU KV offload to prevent hang.`,
  };
}

function computeFirstChunkTimeoutMs(messages, tools) {
  let { totalChars, imageCount } = measureMessagePayloadCost(messages);
  if (Array.isArray(tools) && tools.length > 0) {
    totalChars += JSON.stringify(tools).length;
  }
  // 45s baseline for small prompts, scaling faster (~1.5ms/char) up to 180s for large multi-round prompts or images
  return Math.max(45000, Math.min(180000, 45000 + Math.floor(totalChars * 1.5) + imageCount * 15000));
}

function findLmsExecutable() {
  const candidates = [];
  const homeBin = path.join(
    os.homedir(),
    '.lmstudio',
    'bin',
    process.platform === 'win32' ? 'lms.exe' : 'lms',
  );
  if (fs.existsSync(homeBin)) {
    candidates.push(homeBin);
  }
  const pathEntries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const binNames = process.platform === 'win32' ? ['lms.exe', 'lms.cmd', 'lms'] : ['lms'];
  for (const dir of pathEntries) {
    for (const binName of binNames) {
      const full = path.join(dir, binName);
      if (fs.existsSync(full)) {
        candidates.push(full);
      }
    }
  }
  return candidates[0] || null;
}

function runLmsCommand(args, timeoutMs = 20000) {
  const bin = findLmsExecutable();
  if (!bin) {
    return Promise.resolve({ ok: false, error: 'LM Studio CLI (lms) not found on PATH.' });
  }
  return new Promise((resolve) => {
    try {
      execFile(
        bin,
        args,
        { timeout: timeoutMs, windowsHide: true },
        (err, stdout, stderr) => {
          if (!err) {
            resolve({ ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') });
            return;
          }
          const detail = String(stderr || stdout || err.message || 'lms command failed').trim();
          resolve({ ok: false, error: detail });
        },
      );
    } catch (err) {
      resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
}

function parseExceedContextError(rawText) {
  const text = typeof rawText === 'string' ? rawText : '';
  if (!text) {
    return { isContextError: false, nPromptTokens: null, nCtx: null };
  }

  let nPromptTokens = null;
  let nCtx = null;
  let isContextError =
    /exceed_context_size_error/i.test(text) ||
    /exceeds the available context size/i.test(text);

  const jsonStart = text.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(text.slice(jsonStart));
      const errObj =
        parsed && typeof parsed === 'object' && parsed.error && typeof parsed.error === 'object'
          ? parsed.error
          : parsed;
      if (errObj && typeof errObj === 'object') {
        if (errObj.type === 'exceed_context_size_error') {
          isContextError = true;
        }
        if (typeof errObj.n_prompt_tokens === 'number' && Number.isFinite(errObj.n_prompt_tokens)) {
          nPromptTokens = errObj.n_prompt_tokens;
        }
        if (typeof errObj.n_ctx === 'number' && Number.isFinite(errObj.n_ctx)) {
          nCtx = errObj.n_ctx;
          isContextError = true;
        }
      }
    } catch {
      // Fall back to regex extraction below
    }
  }

  if (nPromptTokens === null) {
    const promptMatch = /request\s*\((\d+)\s*tokens?\)/i.exec(text);
    if (promptMatch) nPromptTokens = Number(promptMatch[1]);
  }
  if (nCtx === null) {
    const ctxMatch = /available context size\s*\((\d+)\s*tokens?\)/i.exec(text) || /"n_ctx"\s*:\s*(\d+)/i.exec(text);
    if (ctxMatch) {
      nCtx = Number(ctxMatch[1]);
      isContextError = true;
    }
  }

  return { isContextError, nPromptTokens, nCtx };
}

function formatContextLimitErrorMessage(model, targetContextLength, parsedErr, reloadError) {
  const nCtxStr = parsedErr.nCtx ? parsedErr.nCtx.toLocaleString('en-US') : 'smaller';
  const promptStr = parsedErr.nPromptTokens
    ? `${parsedErr.nPromptTokens.toLocaleString('en-US')} tokens`
    : 'the prompt';
  const targetStr = targetContextLength ? targetContextLength.toLocaleString('en-US') : '';

  if (parsedErr.nCtx && targetContextLength && parsedErr.nCtx < targetContextLength) {
    const reasonSuffix = reloadError ? ` Auto-reload could not raise n_ctx (${reloadError}).` : '';
    return `LM Studio currently has "${model}" loaded with a ${nCtxStr}-token context limit (n_ctx=${parsedErr.nCtx}), so ${promptStr} exceeded it even though LowCon is set to ${targetStr}.${reasonSuffix} Reload the model in LM Studio with Context Length ≥ ${targetStr}, or lower LowCon's Settings context cap to ${nCtxStr}.`;
  }
  return `Request (${promptStr}) exceeded LM Studio's active ${nCtxStr}-token context limit for "${model}". Lower prompt usage or increase the model's Context Length in LM Studio.`;
}

function matchModelKey(entryKey, requestedModel) {
  if (!entryKey || !requestedModel) return false;
  const a = String(entryKey).trim().toLowerCase();
  const b = String(requestedModel).trim().toLowerCase();
  return a === b || b.startsWith(`${a}:`);
}

async function fetchWithTimeout(url, options, timeoutMs, parentSignal) {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) {
      throw new Error('Request aborted');
    }
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      redirect: 'error',
    });
  } finally {
    clearTimeout(timer);
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  }
}

async function estimateModelLoadGpuBytes(modelKey, contextLength) {
  if (!modelKey || !contextLength) return null;
  const cacheKey = `${modelKey}|${contextLength}`;
  const now = Date.now();
  const cached = estimateGpuCache.get(cacheKey);
  if (cached && now - cached.ts < ESTIMATE_CACHE_TTL_MS) {
    return cached.value;
  }
  const res = await runLmsCommand(
    ['load', modelKey, '-c', String(contextLength), '--estimate-only', '-y'],
    4500,
  );
  // lms CLI prints estimate output on stderr cleanly in some versions and stdout in others
  const combinedOutput = [res.stdout, res.stderr].filter(Boolean).join('\n');
  const parsed = res.ok ? parseLmsEstimateOutput(combinedOutput) : null;
  estimateGpuCache.set(cacheKey, { ts: Date.now(), value: parsed });
  return parsed;
}

async function inspectLmStudioModelContext(origin, requestedModel, parentSignal) {
  // 1. Try LM Studio v1 REST API (/api/v1/models)
  try {
    const resp = await fetchWithTimeout(`${origin}/api/v1/models`, { method: 'GET' }, 1500, parentSignal);
    if (resp.ok) {
      const payload = await resp.json().catch(() => null);
      if (payload && Array.isArray(payload.models)) {
        let matched = null;
        for (const item of payload.models) {
          if (!item || typeof item !== 'object') continue;
          const instances = Array.isArray(item.loaded_instances) ? item.loaded_instances : [];
          const hasInstanceMatch = instances.some((inst) => matchModelKey(inst && inst.id, requestedModel));
          if (
            matchModelKey(item.key, requestedModel) ||
            matchModelKey(item.id, requestedModel) ||
            hasInstanceMatch
          ) {
            matched = item;
            break;
          }
        }
        // If caller sent generic placeholder "local-model" and exactly one model is loaded, use it
        if (!matched && requestedModel === 'local-model') {
          matched =
            payload.models.find(
              (item) => Array.isArray(item?.loaded_instances) && item.loaded_instances.length > 0,
            ) || null;
        }
        const otherLoadedInstanceIds = [];
        for (const item of payload.models) {
          if (!item || typeof item !== 'object' || item === matched) continue;
          const instances = Array.isArray(item.loaded_instances) ? item.loaded_instances : [];
          for (const inst of instances) {
            if (typeof inst?.id === 'string' && inst.id.trim()) {
              otherLoadedInstanceIds.push(inst.id.trim());
            }
          }
        }
        if (matched) {
          const instances = Array.isArray(matched.loaded_instances) ? matched.loaded_instances : [];
          const preferredInst =
            instances.find((inst) => matchModelKey(inst && inst.id, requestedModel)) || instances[0] || null;
          const instCtx =
            preferredInst &&
            preferredInst.config &&
            typeof preferredInst.config.context_length === 'number' &&
            Number.isFinite(preferredInst.config.context_length)
              ? preferredInst.config.context_length
              : typeof preferredInst?.context_length === 'number' &&
                  Number.isFinite(preferredInst.context_length)
                ? preferredInst.context_length
                : null;
          const instOffloadKv =
            preferredInst &&
            preferredInst.config &&
            typeof preferredInst.config.offload_kv_cache_to_gpu === 'boolean'
              ? preferredInst.config.offload_kv_cache_to_gpu
              : null;
          const maxCtx =
            typeof matched.max_context_length === 'number' &&
            Number.isFinite(matched.max_context_length) &&
            matched.max_context_length > 0
              ? matched.max_context_length
              : null;
          const sizeBytes =
            typeof matched.size_bytes === 'number' &&
            Number.isFinite(matched.size_bytes) &&
            matched.size_bytes > 0
              ? matched.size_bytes
              : null;
          return {
            supported: true,
            apiVersion: 'v1',
            modelKey:
              (typeof matched.key === 'string' && matched.key.trim()) ||
              (typeof matched.id === 'string' && matched.id.trim()) ||
              requestedModel,
            maxContextLength: maxCtx,
            sizeBytes,
            loadedInstances: instances
              .map((inst) => ({
                id: typeof inst?.id === 'string' ? inst.id.trim() : '',
                contextLength:
                  inst?.config && typeof inst.config.context_length === 'number'
                    ? inst.config.context_length
                    : null,
                offloadKvCacheToGpu:
                  inst?.config && typeof inst.config.offload_kv_cache_to_gpu === 'boolean'
                    ? inst.config.offload_kv_cache_to_gpu
                    : null,
              }))
              .filter((inst) => inst.id.length > 0),
            otherLoadedInstanceIds: [...new Set(otherLoadedInstanceIds)],
            loadedContextLength: instCtx,
            loadedOffloadKvCacheToGpu: instOffloadKv,
          };
        }
        return {
          supported: true,
          apiVersion: 'v1',
          modelKey: requestedModel,
          maxContextLength: null,
          sizeBytes: null,
          loadedInstances: [],
          otherLoadedInstanceIds: [...new Set(otherLoadedInstanceIds)],
          loadedContextLength: null,
          loadedOffloadKvCacheToGpu: null,
        };
      }
    } else {
      await resp.body?.cancel().catch(() => {});
    }
  } catch {
    // Try v0 fallback below
  }

  // 2. Fallback to LM Studio v0 REST API (/api/v0/models)
  try {
    const resp = await fetchWithTimeout(`${origin}/api/v0/models`, { method: 'GET' }, 1500, parentSignal);
    if (resp.ok) {
      const payload = await resp.json().catch(() => null);
      if (payload && Array.isArray(payload.data)) {
        const matched = payload.data.find((item) => item && matchModelKey(item.id, requestedModel));
        if (matched) {
          const isLoaded = matched.state === 'loaded';
          const loadedCtx =
            typeof matched.loaded_context_length === 'number' &&
            Number.isFinite(matched.loaded_context_length)
              ? matched.loaded_context_length
              : null;
          const maxCtx =
            typeof matched.max_context_length === 'number' &&
            Number.isFinite(matched.max_context_length) &&
            matched.max_context_length > 0
              ? matched.max_context_length
              : null;
          return {
            supported: true,
            apiVersion: 'v0',
            modelKey: typeof matched.id === 'string' ? matched.id.trim() : requestedModel,
            maxContextLength: maxCtx,
            sizeBytes: null,
            loadedInstances: isLoaded && matched.id ? [{ id: matched.id, contextLength: loadedCtx }] : [],
            otherLoadedInstanceIds: [],
            loadedContextLength: loadedCtx,
            loadedOffloadKvCacheToGpu: null,
          };
        }
      }
    } else {
      await resp.body?.cancel().catch(() => {});
    }
  } catch {
    // Not supported
  }

  return {
    supported: false,
    apiVersion: null,
    modelKey: requestedModel,
    maxContextLength: null,
    sizeBytes: null,
    loadedInstances: [],
    otherLoadedInstanceIds: [],
    loadedContextLength: null,
    loadedOffloadKvCacheToGpu: null,
  };
}

async function unloadInstancesViaRest(origin, instanceIds, parentSignal) {
  if (!Array.isArray(instanceIds) || instanceIds.length === 0) {
    return true;
  }
  let allOk = true;
  for (const instanceId of instanceIds) {
    try {
      const resp = await fetchWithTimeout(
        `${origin}/api/v1/models/unload`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ instance_id: instanceId }),
        },
        4000,
        parentSignal,
      );
      await resp.body?.cancel().catch(() => {});
      if (!resp.ok) allOk = false;
    } catch {
      allOk = false;
    }
  }
  invalidateVramCache();
  return allOk;
}

async function ensureLmStudioContextLength({
  origin,
  model,
  targetContextLength,
  minRequiredContextLength = 1024,
  forceReload = false,
  forceCpuKv = false,
  signal,
}) {
  const numericTarget =
    typeof targetContextLength === 'number' && Number.isFinite(targetContextLength)
      ? Math.floor(targetContextLength)
      : 0;
  if (numericTarget < 256 || !model) {
    return { ok: true, checked: false, reloaded: false, modelToUse: model };
  }

  const inspected = await inspectLmStudioModelContext(origin, model, signal);
  if (!inspected.supported && !forceReload && !forceCpuKv) {
    return { ok: true, checked: false, reloaded: false, modelToUse: model };
  }

  const desired =
    inspected.maxContextLength && inspected.maxContextLength > 0
      ? Math.min(numericTarget, inspected.maxContextLength)
      : numericTarget;
  const minFloor = Math.min(desired, Math.max(1024, Math.floor(minRequiredContextLength || 1024)));
  const modelKey = inspected.modelKey || model;

  const resolvePlanForCurrentVram = async (loadedCount) => {
    if (
      forceCpuKv ||
      inspected.apiVersion !== 'v1' ||
      (inspected.sizeBytes === null && inspected.loadedOffloadKvCacheToGpu === null)
    ) {
      return {
        effectiveDesired: desired,
        useCpuKv: Boolean(forceCpuKv),
        vramFit: { shouldDisableGpuKvOffload: Boolean(forceCpuKv) },
      };
    }

    const baseCtx =
      desired > 8192 ? 8192 : desired > 2048 ? Math.floor(desired / 2) : desired;
    const shouldQueryCurrentLoaded =
      loadedCount > 0 &&
      inspected.loadedOffloadKvCacheToGpu !== false &&
      inspected.loadedContextLength !== null &&
      inspected.loadedContextLength > 0;
    const [nvidiaVram, estimatedAtDesired, currentLoadedGpuBytes] = await Promise.all([
      queryNvidiaFreeVramBytes(),
      estimateModelLoadGpuBytes(modelKey, desired),
      shouldQueryCurrentLoaded
        ? estimateModelLoadGpuBytes(modelKey, inspected.loadedContextLength)
        : Promise.resolve(null),
    ]);
    const initialFit = assessVramFitForLoad({
      modelSizeBytes: inspected.sizeBytes,
      loadedInstancesCount: loadedCount,
      currentLoadedGpuBytes,
      loadedOffloadKvCacheToGpu: loadedCount > 0 ? inspected.loadedOffloadKvCacheToGpu : null,
      desiredContextLength: desired,
      nvidiaVram,
      estimatedGpuBytes: estimatedAtDesired,
    });
    if (
      loadedCount === 0 &&
      (!inspected.otherLoadedInstanceIds || inspected.otherLoadedInstanceIds.length === 0) &&
      nvidiaVram &&
      nvidiaVram.freeBytes > 0
    ) {
      lastUnloadedVramFreeBytes = nvidiaVram.freeBytes;
    }
    if (!initialFit.shouldDisableGpuKvOffload) {
      return {
        effectiveDesired: desired,
        useCpuKv: false,
        vramFit: initialFit,
      };
    }

    // VRAM overflows at full `desired` context: find the largest GPU-safe context >= minFloor
    // so the model runs at full GPU tok/s instead of throttling KV cache to CPU RAM.
    const estimateAtBase =
      baseCtx < desired ? await estimateModelLoadGpuBytes(modelKey, baseCtx) : estimatedAtDesired;
    let plan = selectGpuSafeContextPlan({
      desiredContextLength: desired,
      minRequiredContextLength: minFloor,
      availableVramBytes: initialFit.availableVramBytes,
      baseCtx,
      estimateAtBase,
      desiredEstimateBytes: estimatedAtDesired,
      modelSizeBytes: inspected.sizeBytes,
    });

    // Verify chosen GPU-safe step with lms --estimate-only (step down one notch if slightly over)
    if (plan.offloadKvGpu && plan.contextLength < desired && initialFit.availableVramBytes) {
      const safeBudget = initialFit.availableVramBytes - VRAM_HEADROOM_BYTES;
      let candidate = plan.contextLength;
      while (candidate >= minFloor) {
        const est = await estimateModelLoadGpuBytes(modelKey, candidate);
        if (est === null || est <= safeBudget) {
          plan = { ...plan, contextLength: candidate, offloadKvGpu: true };
          break;
        }
        const nextSmaller =
          GPU_CONTEXT_STEPS.find((c) => c < candidate && c >= minFloor) ||
          (candidate > minFloor ? minFloor : null);
        if (!nextSmaller) {
          plan = {
            contextLength: desired,
            offloadKvGpu: false,
            reason: initialFit.reason,
          };
          break;
        }
        candidate = nextSmaller;
      }
    }

    return {
      effectiveDesired: plan.contextLength,
      useCpuKv: !plan.offloadKvGpu,
      vramFit: {
        ...initialFit,
        shouldDisableGpuKvOffload: !plan.offloadKvGpu,
        reason: plan.reason || initialFit.reason,
      },
    };
  };

  const cachedCapEntry = recentGpuCapCache.get(modelKey);
  if (
    !forceReload &&
    !forceCpuKv &&
    (!inspected.otherLoadedInstanceIds || inspected.otherLoadedInstanceIds.length === 0) &&
    inspected.loadedInstances.length > 0 &&
    inspected.loadedOffloadKvCacheToGpu === true &&
    inspected.loadedContextLength !== null &&
    inspected.loadedContextLength >= minFloor &&
    cachedCapEntry &&
    Date.now() - cachedCapEntry.ts < 120000 &&
    inspected.loadedContextLength >= Math.min(desired, cachedCapEntry.maxGpuContextLength)
  ) {
    return {
      ok: true,
      checked: true,
      reloaded: false,
      activeContextLength: inspected.loadedContextLength,
      offloadKvCacheToGpu: inspected.loadedOffloadKvCacheToGpu,
      modelToUse: model,
    };
  }

  const shouldEvaluatePlan =
    forceCpuKv ||
    forceReload ||
    inspected.loadedInstances.length === 0 ||
    inspected.loadedOffloadKvCacheToGpu !== null ||
    (inspected.loadedContextLength !== null && inspected.loadedContextLength < desired);

  let plan = shouldEvaluatePlan
    ? await resolvePlanForCurrentVram(inspected.loadedInstances.length)
    : {
        effectiveDesired: desired,
        useCpuKv: false,
        vramFit: { shouldDisableGpuKvOffload: false },
      };

  const needsCpuKvReload =
    inspected.loadedInstances.length > 0 &&
    ((plan.useCpuKv && inspected.loadedOffloadKvCacheToGpu !== false) ||
      (!plan.useCpuKv && inspected.loadedOffloadKvCacheToGpu === false));

  // Already loaded with sufficient context length (either >= desired, or >= GPU-safe cap & minFloor) and matching KV placement
  if (
    !forceReload &&
    !needsCpuKvReload &&
    inspected.loadedContextLength !== null &&
    inspected.loadedContextLength >= plan.effectiveDesired &&
    inspected.loadedContextLength >= minFloor
  ) {
    return {
      ok: true,
      checked: true,
      reloaded: false,
      activeContextLength: inspected.loadedContextLength,
      offloadKvCacheToGpu: inspected.loadedOffloadKvCacheToGpu,
      modelToUse: model,
    };
  }

  // If the model IS already loaded and LM Studio didn't expose config.context_length (older API),
  // skip speculative unload unless forceReload or forceCpuKv is triggered.
  if (
    !forceReload &&
    !forceCpuKv &&
    inspected.loadedInstances.length > 0 &&
    inspected.loadedContextLength === null
  ) {
    return {
      ok: true,
      checked: true,
      reloaded: false,
      activeContextLength: null,
      modelToUse: model,
    };
  }

  // Unload other resident models first so they don't compete for VRAM, plus any existing instances of this model
  const instancesToUnload = [
    ...(inspected.otherLoadedInstanceIds || []),
    ...inspected.loadedInstances.map((i) => i.id),
  ];
  if (instancesToUnload.length > 0) {
    await unloadInstancesViaRest(origin, instancesToUnload, signal);
    invalidateVramCache();
    // Re-compute GPU-fit plan against true post-unload free VRAM
    plan = await resolvePlanForCurrentVram(0);
  }

  const effectiveDesired = plan.effectiveDesired;
  const useCpuKv = plan.useCpuKv;
  const vramFit = plan.vramFit;

  // Attempt LM Studio REST v1 load with explicit context_length (and safe KV/parallel flags)
  let restLoadErr = '';
  let restLoadUnsupported = false;
  const attemptRestLoad = async (includeSafetyFlags) => {
    const body = {
      model: modelKey,
      context_length: effectiveDesired,
      echo_load_config: true,
      ...(includeSafetyFlags
        ? {
            parallel: 1,
            ...(useCpuKv ? { offload_kv_cache_to_gpu: false } : {}),
          }
        : {}),
    };
    return fetchWithTimeout(
      `${origin}/api/v1/models/load`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      60000,
      signal,
    );
  };

  try {
    let loadResp = await attemptRestLoad(true);
    let loadText = await loadResp.text().catch(() => '');
    if (
      (loadResp.status === 400 || loadResp.status === 422) &&
      /parallel|offload_kv_cache_to_gpu|unrecognized|unknown/i.test(loadText)
    ) {
      loadResp = await attemptRestLoad(false);
      loadText = await loadResp.text().catch(() => '');
    }
    if (loadResp.ok) {
      invalidateVramCache();
      let loadJson = null;
      try {
        loadJson = JSON.parse(loadText);
      } catch {
        loadJson = null;
      }
      const loadedCfgCtx =
        loadJson &&
        loadJson.load_config &&
        typeof loadJson.load_config.context_length === 'number'
          ? loadJson.load_config.context_length
          : effectiveDesired;
      const loadedOffloadKv =
        loadJson &&
        loadJson.load_config &&
        typeof loadJson.load_config.offload_kv_cache_to_gpu === 'boolean'
          ? loadJson.load_config.offload_kv_cache_to_gpu
          : !useCpuKv;
      if (loadedOffloadKv && effectiveDesired < desired) {
        recentGpuCapCache.set(modelKey, {
          maxGpuContextLength: loadedCfgCtx,
          ts: Date.now(),
        });
      } else if (!useCpuKv && effectiveDesired >= desired) {
        recentGpuCapCache.delete(modelKey);
      }
      const loadedInstanceId =
        loadJson && typeof loadJson.instance_id === 'string' && loadJson.instance_id.trim()
          ? loadJson.instance_id.trim()
          : model;
      return {
        ok: true,
        checked: true,
        reloaded: true,
        activeContextLength: loadedCfgCtx,
        offloadKvCacheToGpu: loadedOffloadKv,
        vramGuardReason: vramFit.reason,
        modelToUse: loadedInstanceId,
      };
    }
    if (loadResp.status === 404 || loadResp.status === 405) {
      restLoadUnsupported = true;
    } else {
      restLoadErr = loadText || `HTTP ${loadResp.status} from /api/v1/models/load`;
    }
  } catch (err) {
    if (signal && signal.aborted) {
      return { ok: false, error: 'Request aborted' };
    }
    restLoadUnsupported = true;
    restLoadErr = err instanceof Error ? err.message : String(err);
  }

  // CLI fallback (older LM Studio builds lacking /api/v1/models/load)
  if (restLoadUnsupported) {
    if (instancesToUnload.length > 0) {
      await runLmsCommand(['unload', '--all'], 8000);
    }
    const cliArgs = ['load', modelKey, '--context-length', String(effectiveDesired), '--parallel', '1', '-y'];
    if (model !== modelKey && model !== 'local-model') {
      cliArgs.push('--identifier', model);
    }
    const cliRes = await runLmsCommand(cliArgs, 60000);
    if (cliRes.ok) {
      invalidateVramCache();
      return {
        ok: true,
        checked: true,
        reloaded: true,
        activeContextLength: effectiveDesired,
        modelToUse: model,
      };
    }
    if (!forceReload && !forceCpuKv) {
      return {
        ok: true,
        checked: false,
        reloaded: false,
        modelToUse: model,
      };
    }
    restLoadErr = cliRes.error || restLoadErr;
  }

  // If forceReload was explicitly triggered after an exceed_context_size_error, report the load failure clearly.
  // Otherwise (!forceReload), fall back gracefully to /v1/chat/completions instead of blocking a working model.
  if (!forceReload && !forceCpuKv) {
    return {
      ok: true,
      checked: false,
      reloaded: false,
      modelToUse: model,
      warning: `Could not pre-load "${modelKey}" at ${effectiveDesired.toLocaleString('en-US')} context tokens (${restLoadErr || 'load error'}); proceeding with server default.`,
    };
  }

  return {
    ok: false,
    checked: true,
    reloaded: false,
    error: `Failed to load "${modelKey}" in LM Studio at ${effectiveDesired.toLocaleString('en-US')} context tokens: ${restLoadErr || 'unknown load error'}`,
  };
}

function formatToolCallsAsPromptText(content, toolCalls) {
  const parts = [];
  if (typeof content === 'string' && content.trim()) {
    parts.push(content.trim());
  }
  for (const tc of toolCalls) {
    if (!tc || typeof tc !== 'object' || !tc.function) continue;
    const name = typeof tc.function.name === 'string' ? tc.function.name.trim() : '';
    if (!name) continue;
    let parsedArgs = {};
    if (typeof tc.function.arguments === 'string' && tc.function.arguments.trim()) {
      try {
        parsedArgs = JSON.parse(tc.function.arguments);
      } catch {
        parsedArgs = { raw: tc.function.arguments };
      }
    } else if (tc.function.arguments && typeof tc.function.arguments === 'object') {
      parsedArgs = tc.function.arguments;
    }
    parts.push(`<tool_call>${JSON.stringify({ name, arguments: parsedArgs })}</tool_call>`);
  }
  return parts.join('\n') || 'Calling tool.';
}

function sanitizeMessagesForUpstream(messages, options = {}) {
  if (!Array.isArray(messages) || messages.length === 0) return messages;
  const hasTools = options.hasTools === true;
  const converted = [];

  for (const raw of messages) {
    if (!raw || typeof raw !== 'object') continue;
    const role = raw.role;

    if (!hasTools && role === 'tool') {
      const nameAttr =
        typeof raw.name === 'string' && raw.name.trim() ? ` name="${raw.name.trim()}"` : '';
      const body = typeof raw.content === 'string' ? raw.content : '';
      converted.push({
        role: 'user',
        content: `<tool_response${nameAttr}>\n${body}\n</tool_response>`,
      });
      continue;
    }

    if (!hasTools && role === 'assistant' && Array.isArray(raw.tool_calls) && raw.tool_calls.length > 0) {
      converted.push({
        role: 'assistant',
        content: formatToolCallsAsPromptText(raw.content, raw.tool_calls),
      });
      continue;
    }

    if (role === 'assistant' && Array.isArray(raw.tool_calls) && raw.tool_calls.length > 0) {
      converted.push({
        role: 'assistant',
        content: typeof raw.content === 'string' ? raw.content : '',
        tool_calls: raw.tool_calls,
      });
      continue;
    }

    if (role === 'tool') {
      converted.push({
        role: 'tool',
        content: typeof raw.content === 'string' ? raw.content : '',
        tool_call_id: raw.tool_call_id,
        ...(typeof raw.name === 'string' && raw.name.trim() ? { name: raw.name.trim() } : {}),
      });
      continue;
    }

    if (role === 'user' && Array.isArray(raw.content)) {
      const parts = raw.content.filter(
        (p) =>
          p &&
          typeof p === 'object' &&
          ((p.type === 'text' && typeof p.text === 'string') ||
            (p.type === 'image_url' && p.image_url && typeof p.image_url.url === 'string')),
      );
      if (parts.length > 0) {
        converted.push({ role: 'user', content: parts });
      }
      continue;
    }

    const text = typeof raw.content === 'string' ? raw.content : '';
    // Drop stray empty user messages when other turns already exist
    if (role === 'user' && !text.trim() && messages.length > 1) {
      continue;
    }
    converted.push({ role, content: text });
  }

  // Merge consecutive `user` messages and consecutive plain `assistant` messages
  // to satisfy strict role-alternation Jinja templates (Gemma, Mistral, Llama 3, Qwen, DeepSeek).
  const merged = [];
  for (const msg of converted) {
    const prev = merged[merged.length - 1];
    if (prev && msg.role === 'user' && prev.role === 'user') {
      if (typeof prev.content === 'string' && typeof msg.content === 'string') {
        prev.content = prev.content.trim() ? `${prev.content}\n\n${msg.content}` : msg.content;
      } else {
        const prevParts = Array.isArray(prev.content)
          ? prev.content
          : String(prev.content || '').trim()
            ? [{ type: 'text', text: String(prev.content) }]
            : [];
        const msgParts = Array.isArray(msg.content)
          ? msg.content
          : String(msg.content || '').trim()
            ? [{ type: 'text', text: String(msg.content) }]
            : [];
        prev.content = [...prevParts, ...msgParts];
      }
      continue;
    }
    if (
      prev &&
      msg.role === 'assistant' &&
      prev.role === 'assistant' &&
      !prev.tool_calls &&
      !msg.tool_calls &&
      typeof prev.content === 'string' &&
      typeof msg.content === 'string'
    ) {
      prev.content = prev.content.trim()
        ? `${prev.content}\n\n${msg.content}`
        : msg.content;
      continue;
    }
    merged.push(msg);
  }

  return ensureUserQueryInMessages(merged);
}

function ensureUserQueryInMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return messages;
  const hasRealUserQuery = messages.some((m) => {
    if (!m || m.role !== 'user') return false;
    if (Array.isArray(m.content)) {
      return m.content.some(
        (p) =>
          p &&
          ((p.type === 'image_url' && p.image_url?.url) ||
            (p.type === 'text' && typeof p.text === 'string' && p.text.trim().length > 0)),
      );
    }
    if (typeof m.content !== 'string') return false;
    const trimmed = m.content.trim();
    if (!trimmed) return false;
    return !(trimmed.startsWith('<tool_response') && trimmed.endsWith('</tool_response>'));
  });
  if (hasRealUserQuery) {
    return messages;
  }
  const out = messages.map((m) => ({ ...m }));
  const firstNonSystemIdx = out.findIndex((m) => m && m.role !== 'system');
  if (firstNonSystemIdx === -1) {
    out.push({ role: 'user', content: 'Continue.' });
  } else if (out[firstNonSystemIdx].role === 'user' && typeof out[firstNonSystemIdx].content === 'string') {
    out[firstNonSystemIdx].content = `Continue.\n\n${out[firstNonSystemIdx].content}`;
  } else {
    out.splice(firstNonSystemIdx, 0, { role: 'user', content: 'Continue.' });
  }
  return out;
}

module.exports = {
  assessVramFitForLoad,
  computeFirstChunkTimeoutMs,
  ensureLmStudioContextLength,
  ensureUserQueryInMessages,
  estimateMinRequiredContextTokens,
  formatContextLimitErrorMessage,
  inspectLmStudioModelContext,
  invalidateVramCache,
  parseExceedContextError,
  parseLmsEstimateOutput,
  queryNvidiaFreeVramBytes,
  sanitizeMessagesForUpstream,
  selectGpuSafeContextPlan,
};
