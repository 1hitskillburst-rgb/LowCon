const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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
          const maxCtx =
            typeof matched.max_context_length === 'number' &&
            Number.isFinite(matched.max_context_length) &&
            matched.max_context_length > 0
              ? matched.max_context_length
              : null;
          return {
            supported: true,
            apiVersion: 'v1',
            modelKey:
              (typeof matched.key === 'string' && matched.key.trim()) ||
              (typeof matched.id === 'string' && matched.id.trim()) ||
              requestedModel,
            maxContextLength: maxCtx,
            loadedInstances: instances
              .map((inst) => ({
                id: typeof inst?.id === 'string' ? inst.id.trim() : '',
                contextLength:
                  inst?.config && typeof inst.config.context_length === 'number'
                    ? inst.config.context_length
                    : null,
              }))
              .filter((inst) => inst.id.length > 0),
            loadedContextLength: instCtx,
          };
        }
        return {
          supported: true,
          apiVersion: 'v1',
          modelKey: requestedModel,
          maxContextLength: null,
          loadedInstances: [],
          loadedContextLength: null,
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
            loadedInstances: isLoaded && matched.id ? [{ id: matched.id, contextLength: loadedCtx }] : [],
            loadedContextLength: loadedCtx,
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
    loadedInstances: [],
    loadedContextLength: null,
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
  return allOk;
}

async function ensureLmStudioContextLength({
  origin,
  model,
  targetContextLength,
  forceReload = false,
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
  if (!inspected.supported && !forceReload) {
    return { ok: true, checked: false, reloaded: false, modelToUse: model };
  }

  const desired =
    inspected.maxContextLength && inspected.maxContextLength > 0
      ? Math.min(numericTarget, inspected.maxContextLength)
      : numericTarget;

  // Already loaded with sufficient context length
  if (
    !forceReload &&
    inspected.loadedContextLength !== null &&
    inspected.loadedContextLength >= desired
  ) {
    return {
      ok: true,
      checked: true,
      reloaded: false,
      activeContextLength: inspected.loadedContextLength,
      modelToUse: model,
    };
  }

  // If the model IS already loaded and LM Studio didn't expose config.context_length (older API),
  // skip speculative unload unless forceReload is triggered by an exceed_context_size_error.
  if (
    !forceReload &&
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

  const modelKey = inspected.modelKey || model;
  if (inspected.loadedInstances.length > 0) {
    await unloadInstancesViaRest(
      origin,
      inspected.loadedInstances.map((i) => i.id),
      signal,
    );
  }

  // Attempt LM Studio REST v1 load with explicit context_length
  let restLoadErr = '';
  let restLoadUnsupported = false;
  try {
    const loadResp = await fetchWithTimeout(
      `${origin}/api/v1/models/load`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelKey,
          context_length: desired,
          echo_load_config: true,
        }),
      },
      45000,
      signal,
    );
    const loadText = await loadResp.text().catch(() => '');
    if (loadResp.ok) {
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
          : desired;
      const loadedInstanceId =
        loadJson && typeof loadJson.instance_id === 'string' && loadJson.instance_id.trim()
          ? loadJson.instance_id.trim()
          : model;
      return {
        ok: true,
        checked: true,
        reloaded: true,
        activeContextLength: loadedCfgCtx,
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
    if (inspected.loadedInstances.length > 0) {
      await runLmsCommand(['unload', '--all'], 8000);
    }
    const cliArgs = ['load', modelKey, '--context-length', String(desired), '-y'];
    if (model !== modelKey && model !== 'local-model') {
      cliArgs.push('--identifier', model);
    }
    const cliRes = await runLmsCommand(cliArgs, 45000);
    if (cliRes.ok) {
      return {
        ok: true,
        checked: true,
        reloaded: true,
        activeContextLength: desired,
        modelToUse: model,
      };
    }
    if (!forceReload) {
      return {
        ok: true,
        checked: false,
        reloaded: false,
        modelToUse: model,
      };
    }
    restLoadErr = cliRes.error || restLoadErr;
  }

  // If forceReload failed, report clearly; otherwise fail cleanly instead of letting LM Studio JIT-load 8K.
  return {
    ok: false,
    checked: true,
    reloaded: false,
    error: `Failed to load "${modelKey}" in LM Studio at ${desired.toLocaleString('en-US')} context tokens: ${restLoadErr || 'unknown load error'}`,
  };
}

function ensureUserQueryInMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return messages;
  const hasRealUserQuery = messages.some((m) => {
    if (!m || m.role !== 'user' || typeof m.content !== 'string') return false;
    const trimmed = m.content.trim();
    return !(trimmed.startsWith('<tool_response>') && trimmed.endsWith('</tool_response>'));
  });
  if (hasRealUserQuery) {
    return messages;
  }
  const out = [...messages];
  const firstNonSystemIdx = out.findIndex((m) => m && m.role !== 'system');
  const syntheticUser = { role: 'user', content: 'Continue.' };
  if (firstNonSystemIdx === -1) {
    out.push(syntheticUser);
  } else {
    out.splice(firstNonSystemIdx, 0, syntheticUser);
  }
  return out;
}

module.exports = {
  ensureLmStudioContextLength,
  ensureUserQueryInMessages,
  formatContextLimitErrorMessage,
  inspectLmStudioModelContext,
  parseExceedContextError,
};
