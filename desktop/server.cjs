const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const projectTools = require('./projectTools.cjs');
const mcpBridge = require('./mcpBridge.cjs');
const lmStudioContext = require('./lmStudioContext.cjs');
const ggufScanner = require('./ggufScanner.cjs');
const localEffortControl = require('./localEffortControl.cjs');
const localGgufRunner = require('./localGgufRunner.cjs');
const localImageRunner = require('./localImageRunner.cjs');
const workspaceSync = require('./workspaceSync.cjs');
const systemMetrics = require('./systemMetrics.cjs');
const voiceTranscribe = require('./voiceTranscribe.cjs');
const webSearch = require('./webSearch.cjs');

const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const DEFAULT_DESKTOP_PORTS = [41735, 41736, 41737, 41738, 41739, 0];

let lastTrackedEndpoint = '';

function hasTrackedLocalUsage() {
  return (
    Boolean(lastTrackedEndpoint) ||
    lastTrackedModels.size > 0 ||
    Boolean(localGgufRunner.getRuntimeStatus().pid)
  );
}
const lastTrackedModels = new Set();

function recordTrackedLocalEndpoint(endpoint, model) {
  if (isLocalLoopbackEndpoint(endpoint)) {
    lastTrackedEndpoint = normalizeLocalEndpoint(endpoint);
  }
  if (typeof model === 'string' && model.trim()) {
    lastTrackedModels.add(model.trim());
  }
}

async function fetchLoadedInstanceIds(origin, timeoutMs = 1500) {
  for (const url of [`${origin}/api/v1/models`, `${origin}/api/v0/models`]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { signal: controller.signal, redirect: 'error' });
      if (!resp.ok) {
        await resp.body?.cancel().catch(() => {});
        continue;
      }
      const payload = await resp.json();
      const ids = [];
      if (payload && Array.isArray(payload.models)) {
        for (const m of payload.models) {
          if (m && Array.isArray(m.loaded_instances)) {
            for (const inst of m.loaded_instances) {
              if (inst && typeof inst.id === 'string' && inst.id.trim()) {
                ids.push(inst.id.trim());
              }
            }
          }
        }
      }
      if (payload && Array.isArray(payload.data)) {
        for (const item of payload.data) {
          if (item && typeof item.id === 'string' && item.id.trim() && (!item.state || item.state === 'loaded')) {
            ids.push(item.id.trim());
          }
        }
      }
      return { restSupported: true, instanceIds: [...new Set(ids)] };
    } catch {
      // Try next endpoint
    } finally {
      clearTimeout(timer);
    }
  }
  return { restSupported: false, instanceIds: [] };
}

function runLmsUnloadAll(timeoutMs = 2500) {
  const candidates = ['lms'];
  const homeBin = path.join(
    os.homedir(),
    '.lmstudio',
    'bin',
    process.platform === 'win32' ? 'lms.exe' : 'lms',
  );
  if (fs.existsSync(homeBin)) {
    candidates.push(homeBin);
  }

  return new Promise((resolve) => {
    let idx = 0;
    const tryNext = () => {
      if (idx >= candidates.length) {
        resolve(false);
        return;
      }
      const bin = candidates[idx++];
      try {
        execFile(bin, ['unload', '--all'], { timeout: timeoutMs, windowsHide: true }, (err) => {
          if (!err) {
            resolve(true);
            return;
          }
          tryNext();
        });
      } catch {
        tryNext();
      }
    };
    tryNext();
  });
}

async function unloadAllLocalModels(rawEndpoint, fallbackModels = [], options = {}) {
  const runnerSnapshot = localGgufRunner.getRuntimeStatus();
  const normalizedCandidate =
    typeof rawEndpoint === 'string' && rawEndpoint.trim() && isLocalLoopbackEndpoint(rawEndpoint)
      ? normalizeLocalEndpoint(rawEndpoint)
      : '';
  const matchesManagedRunner =
    options.backendType === 'lowcon_local' ||
    Boolean(
      runnerSnapshot.endpoint &&
        normalizedCandidate &&
        normalizedCandidate === runnerSnapshot.endpoint,
    );

  let stoppedManagedId = '';
  if (runnerSnapshot.pid || matchesManagedRunner) {
    stoppedManagedId = runnerSnapshot.modelId || runnerSnapshot.modelPath || '';
    await localGgufRunner.stopRunner();
  }

  if (matchesManagedRunner) {
    lastTrackedModels.clear();
    return {
      ok: true,
      endpoint: runnerSnapshot.endpoint || normalizedCandidate || undefined,
      unloaded: stoppedManagedId ? [stoppedManagedId] : [],
      cliFallbackUsed: false,
    };
  }

  const candidate = (typeof rawEndpoint === 'string' ? rawEndpoint.trim() : '') || lastTrackedEndpoint;
  if (!candidate || !isLocalLoopbackEndpoint(candidate)) {
    const cliFallbackUsed = await runLmsUnloadAll();
    return {
      ok: true,
      unloaded: stoppedManagedId ? [stoppedManagedId] : [],
      cliFallbackUsed,
    };
  }

  const normalized = normalizeLocalEndpoint(candidate);
  const origin = new URL(normalized).origin;
  const { restSupported, instanceIds } = await fetchLoadedInstanceIds(origin);

  const targets = restSupported
    ? instanceIds
    : [
        ...new Set([
          ...fallbackModels.filter((m) => typeof m === 'string' && m.trim()).map((m) => m.trim()),
          ...lastTrackedModels,
        ]),
      ];

  const unloaded = [];
  let restFailed = false;

  if (targets.length > 0) {
    const results = await Promise.allSettled(
      targets.map(async (instanceId) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2000);
        try {
          const r = await fetch(`${origin}/api/v1/models/unload`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ instance_id: instanceId }),
            signal: controller.signal,
            redirect: 'error',
          });
          await r.body?.cancel().catch(() => {});
          if (r.ok) return instanceId;
          restFailed = true;
          return null;
        } catch {
          restFailed = true;
          return null;
        } finally {
          clearTimeout(timer);
        }
      }),
    );

    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) {
        unloaded.push(r.value);
      }
    }
  }

  let cliFallbackUsed = false;
  if (!restSupported || restFailed) {
    let ollamaUnloaded = false;
    try {
      const psController = new AbortController();
      const psTimer = setTimeout(() => psController.abort(), 1200);
      try {
        const psResp = await fetch(`${origin}/api/ps`, {
          signal: psController.signal,
          redirect: 'error',
        });
        if (psResp.ok) {
          const psJson = await psResp.json();
          const runningNames = Array.isArray(psJson && psJson.models)
            ? psJson.models
                .map((m) =>
                  typeof (m && m.name) === 'string'
                    ? m.name.trim()
                    : typeof (m && m.model) === 'string'
                      ? m.model.trim()
                      : '',
                )
                .filter(Boolean)
            : [];
          ollamaUnloaded = true;
          await Promise.allSettled(
            runningNames.map(async (name) => {
              const uCtrl = new AbortController();
              const uTimer = setTimeout(() => uCtrl.abort(), 1500);
              try {
                const r = await fetch(`${origin}/api/generate`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ model: name, keep_alive: 0 }),
                  signal: uCtrl.signal,
                  redirect: 'error',
                });
                await r.body?.cancel().catch(() => {});
                if (r.ok) unloaded.push(name);
              } finally {
                clearTimeout(uTimer);
              }
            }),
          );
        } else {
          await psResp.body?.cancel().catch(() => {});
        }
      } finally {
        clearTimeout(psTimer);
      }
    } catch {
      // Not Ollama or not running
    }
    if (!ollamaUnloaded) {
      cliFallbackUsed = await runLmsUnloadAll();
    }
  }

  lastTrackedModels.clear();
  return { ok: true, endpoint: origin, unloaded, cliFallbackUsed };
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }
}

function isLocalLoopbackEndpoint(rawEndpoint) {
  try {
    const trimmed = String(rawEndpoint || '').trim();
    if (!trimmed) return false;
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return ALLOWED_LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function normalizeLocalEndpoint(rawEndpoint) {
  let trimmed = String(rawEndpoint || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) trimmed = `http://${trimmed}`;
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`;
}

function sendJson(res, status, payload) {
  if (res.headersSent || res.destroyed) return;
  res.statusCode = status;
  if (status === 413) {
    res.setHeader('Connection', 'close');
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function sanitizeUpstreamErrorSnippet(raw) {
  const singleLine = String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/"(?:prompt|content|messages|api[_-]?key|password|token)"\s*:\s*"[^"]*"/gi, '"[redacted]"')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return singleLine.length > 400 ? `${singleLine.slice(0, 397)}...` : singleLine;
}

function validateProxyRequestOrigin(req, res, options) {
  const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (fetchSite === 'cross-site') {
    sendJson(res, 403, {
      error: 'LowCon privacy boundary: Cross-site requests to local model proxy are blocked.',
    });
    return false;
  }

  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && originHeader.trim()) {
    const hostHeader = String(req.headers.host || '').trim().toLowerCase();
    try {
      const parsedOrigin = new URL(originHeader);
      if (!hostHeader || parsedOrigin.host.toLowerCase() !== hostHeader) {
        sendJson(res, 403, {
          error: 'LowCon privacy boundary: Cross-origin requests to local model proxy are blocked.',
        });
        return false;
      }
    } catch {
      sendJson(res, 403, {
        error: 'LowCon privacy boundary: Invalid request Origin header rejected.',
      });
      return false;
    }
  }

  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    const contentType = String(req.headers['content-type'] || '').trim().toLowerCase();
    const allowTextPlain = Boolean(options && options.allowTextPlain);
    const allowAudioWav = Boolean(options && options.allowAudioWav);
    const isJson = contentType.startsWith('application/json');
    const isTextPlain = allowTextPlain && contentType.startsWith('text/plain');
    const isAudioWav =
      allowAudioWav &&
      (contentType.startsWith('audio/wav') ||
        contentType.startsWith('audio/wave') ||
        contentType.startsWith('audio/x-wav') ||
        contentType.startsWith('application/octet-stream'));
    if (!isJson && !isTextPlain && !isAudioWav) {
      sendJson(res, 415, {
        error: allowAudioWav
          ? 'Unsupported Content-Type: expected audio/wav or application/json.'
          : 'Unsupported Content-Type: expected application/json.',
      });
      return false;
    }
  }

  return true;
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        req.resume();
        const limitLabel =
          maxBytes >= 1024 * 1024
            ? `${Math.round(maxBytes / (1024 * 1024))}MB`
            : `${maxBytes} bytes`;
        fail(new HttpError(413, `Request body exceeds the ${limitLabel} limit.`));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        if (!raw) {
          settled = true;
          resolve({});
          return;
        }
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          fail(new HttpError(400, 'Invalid request body: expected a JSON object.'));
          return;
        }
        settled = true;
        resolve(parsed);
      } catch {
        fail(new HttpError(400, 'Malformed JSON request body.'));
      }
    });

    req.on('error', (err) => fail(err));
  });
}

function readRawBody(req, maxBytes = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        req.resume();
        const limitMb = Math.round(maxBytes / (1024 * 1024));
        fail(new HttpError(413, `Request body exceeds the ${limitMb}MB limit.`));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });

    req.on('error', (err) => fail(err));
  });
}

async function handleVoiceTranscribe(req, res, parsedReqUrl) {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', onClose);
  try {
    const contentType = String(req.headers['content-type'] || '').trim().toLowerCase();
    let wavBuffer = null;
    let language =
      parsedReqUrl.searchParams.get('lang') ||
      (typeof req.headers['x-voice-language'] === 'string' ? req.headers['x-voice-language'] : '');

    if (contentType.startsWith('application/json')) {
      const body = await readJsonBody(req, Math.ceil(voiceTranscribe.MAX_VOICE_WAV_BYTES * 1.4));
      if (typeof body.language === 'string' && !language) {
        language = body.language;
      }
      if (typeof body.wavBase64 === 'string' && body.wavBase64.trim()) {
        wavBuffer = Buffer.from(body.wavBase64.trim(), 'base64');
      }
    } else {
      wavBuffer = await readRawBody(req, voiceTranscribe.MAX_VOICE_WAV_BYTES);
    }

    if (!wavBuffer || wavBuffer.length === 0) {
      sendJson(res, 400, { ok: false, error: 'Missing WAV audio payload.' });
      return;
    }
    if (wavBuffer.length > voiceTranscribe.MAX_VOICE_WAV_BYTES) {
      sendJson(res, 413, { ok: false, error: 'Audio recording exceeds the 20MB limit.' });
      return;
    }
    if (!voiceTranscribe.isValidWavBuffer(wavBuffer)) {
      sendJson(res, 400, { ok: false, error: 'Invalid audio format: expected RIFF/WAVE PCM.' });
      return;
    }

    const whisperCliPath =
      typeof req.headers['x-voice-cli-path'] === 'string'
        ? req.headers['x-voice-cli-path']
        : undefined;
    const whisperModelPath =
      typeof req.headers['x-voice-model-path'] === 'string'
        ? req.headers['x-voice-model-path']
        : undefined;
    const selectedLocalModel =
      typeof req.headers['x-voice-selected-model'] === 'string'
        ? req.headers['x-voice-selected-model']
        : undefined;
    const whisperOnly =
      req.headers['x-voice-whisper-only'] === '1' ||
      parsedReqUrl.searchParams.get('whisperOnly') === '1';
    const partial =
      req.headers['x-voice-partial'] === '1' ||
      parsedReqUrl.searchParams.get('partial') === '1';

    const result = await voiceTranscribe.transcribeWavBuffer(wavBuffer, {
      language,
      whisperCliPath,
      whisperModelPath,
      selectedLocalModel,
      whisperOnly,
      partial,
      signal: controller.signal,
    });
    if (result.aborted || controller.signal.aborted || res.destroyed || res.writableEnded) {
      return;
    }
    if (!result.ok) {
      sendJson(res, 500, { ok: false, error: result.error || 'Offline transcription failed.' });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      text: result.text ?? '',
      engine: result.engine,
      modelLabel: result.modelLabel,
    });
  } catch (err) {
    if (!res.headersSent && !res.destroyed) {
      const status = err instanceof HttpError ? err.statusCode : 500;
      sendJson(res, status, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  } finally {
    res.off('close', onClose);
  }
}

function validateToolCalls(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > 32) return null;
  const out = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') return null;
    if (typeof item.id !== 'string' || !item.id.trim()) return null;
    if (item.type !== undefined && item.type !== 'function') return null;
    if (!item.function || typeof item.function !== 'object') return null;
    if (typeof item.function.name !== 'string' || !item.function.name.trim()) return null;
    if (typeof item.function.arguments !== 'string') return null;
    out.push({
      id: item.id,
      type: 'function',
      function: {
        name: item.function.name.trim(),
        arguments: item.function.arguments,
      },
    });
  }
  return out;
}

function validateTools(input) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input) || input.length > 48) return null;
  const out = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') return null;
    if (item.type !== 'function' || !item.function || typeof item.function !== 'object') return null;
    if (typeof item.function.name !== 'string' || !item.function.name.trim()) return null;
    if (item.function.description !== undefined && typeof item.function.description !== 'string') {
      return null;
    }
    if (
      item.function.parameters !== undefined &&
      (!item.function.parameters ||
        typeof item.function.parameters !== 'object' ||
        Array.isArray(item.function.parameters))
    ) {
      return null;
    }
    out.push({
      type: 'function',
      function: {
        name: item.function.name.trim(),
        ...(typeof item.function.description === 'string'
          ? { description: item.function.description }
          : {}),
        ...(item.function.parameters ? { parameters: item.function.parameters } : {}),
      },
    });
  }
  return out;
}

function validateToolChoice(input) {
  if (input === undefined) return undefined;
  if (typeof input === 'string') {
    return input === 'auto' || input === 'none' || input === 'required' ? input : undefined;
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    if (
      input.type === 'function' &&
      input.function &&
      typeof input.function.name === 'string' &&
      input.function.name.trim()
    ) {
      return { type: 'function', function: { name: input.function.name.trim() } };
    }
  }
  return undefined;
}

const SAFE_IMAGE_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

function sanitizeMultimodalContentParts(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > 16) return null;
  const parts = [];
  for (const p of input) {
    if (!p || typeof p !== 'object') return null;
    if (p.type === 'text') {
      if (typeof p.text !== 'string') return null;
      parts.push({ type: 'text', text: p.text });
    } else if (p.type === 'image_url') {
      if (
        !p.image_url ||
        typeof p.image_url !== 'object' ||
        typeof p.image_url.url !== 'string' ||
        !SAFE_IMAGE_DATA_URL_RE.test(p.image_url.url)
      ) {
        return null;
      }
      parts.push({
        type: 'image_url',
        image_url: {
          url: p.image_url.url,
          ...(p.image_url.detail === 'auto' ||
          p.image_url.detail === 'low' ||
          p.image_url.detail === 'high'
            ? { detail: p.image_url.detail }
            : {}),
        },
      });
    } else {
      return null;
    }
  }
  return parts;
}

function validateMessages(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > 500) return null;
  const roles = new Set(['system', 'user', 'assistant', 'tool']);
  const out = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') return null;
    if (typeof item.role !== 'string' || !roles.has(item.role)) return null;

    if (item.role === 'tool') {
      if (typeof item.content !== 'string') return null;
      if (typeof item.tool_call_id !== 'string' || !item.tool_call_id.trim()) return null;
      out.push({
        role: 'tool',
        content: item.content,
        tool_call_id: item.tool_call_id,
        ...(typeof item.name === 'string' && item.name.trim() ? { name: item.name.trim() } : {}),
      });
      continue;
    }

    if (item.role === 'assistant' && item.tool_calls !== undefined) {
      const toolCalls = validateToolCalls(item.tool_calls);
      if (!toolCalls) return null;
      if (item.content !== undefined && item.content !== null && typeof item.content !== 'string') {
        return null;
      }
      out.push({
        role: 'assistant',
        content: typeof item.content === 'string' ? item.content : null,
        tool_calls: toolCalls,
      });
      continue;
    }

    if (item.role === 'user' && Array.isArray(item.content)) {
      const parts = sanitizeMultimodalContentParts(item.content);
      if (!parts) return null;
      out.push({ role: 'user', content: parts });
      continue;
    }

    if (typeof item.content !== 'string') return null;
    out.push({ role: item.role, content: item.content });
  }
  return out;
}

function isUtilityNonChatModelId(modelId, modelType) {
  if (
    typeof modelType === 'string' &&
    ['embedding', 'embeddings', 'rerank', 'reranker', 'whisper', 'tts', 'audio'].includes(
      modelType.trim().toLowerCase(),
    )
  ) {
    return true;
  }
  const trimmed = typeof modelId === 'string' ? modelId.trim() : '';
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

function extractModels(payload) {
  const models = [];
  const seen = new Set();
  const pushIfChat = (rawId, rawType) => {
    if (typeof rawId !== 'string') return;
    const trimmed = rawId.trim();
    if (!trimmed || seen.has(trimmed) || isUtilityNonChatModelId(trimmed, rawType)) return;
    seen.add(trimmed);
    models.push(trimmed);
  };
  if (!payload || typeof payload !== 'object') return models;
  if (Array.isArray(payload.data)) {
    for (const item of payload.data) {
      if (typeof item === 'string') pushIfChat(item);
      else if (item && typeof item.id === 'string') pushIfChat(item.id, item.type);
    }
  } else if (Array.isArray(payload.models)) {
    for (const item of payload.models) {
      if (typeof item === 'string') pushIfChat(item);
      else if (item && typeof item.name === 'string') pushIfChat(item.name, item.type);
      else if (item && typeof item.id === 'string') pushIfChat(item.id, item.type);
    }
  } else if (Array.isArray(payload)) {
    for (const item of payload) {
      if (typeof item === 'string') pushIfChat(item);
      else if (item && typeof item.id === 'string') pushIfChat(item.id, item.type);
    }
  }
  return models;
}

async function handleModelsProxy(req, res) {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', onClose);

  try {
    const body = await readJsonBody(req, 16 * 1024 * 1024);
    const backendType = typeof body.backendType === 'string' ? body.backendType.trim() : '';
    const runnerStatus = localGgufRunner.getRuntimeStatus(
      typeof body.llamaServerPath === 'string' ? body.llamaServerPath.trim() : undefined,
    );
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';

    if (backendType === 'lowcon_local') {
      if (endpoint.trim() && !isLocalLoopbackEndpoint(endpoint)) {
        sendJson(res, 403, {
          error: `LowCon privacy boundary: Remote endpoint '${endpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
        });
        return;
      }
      const modelsDir = typeof body.modelsDir === 'string' ? body.modelsDir.trim() : '';
      if (modelsDir) {
        const scan = ggufScanner.scanGgufFolder(modelsDir);
        if (!scan.ok) {
          sendJson(res, 400, { error: scan.error });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          endpoint: runnerStatus.endpoint || 'http://127.0.0.1:41740/v1',
          models: scan.models.map((m) => m.id),
          discoveredModels: scan.models,
          mmprojFiles: scan.mmprojFiles,
          excludedCount: scan.excludedCount,
          runtime: runnerStatus,
        });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        endpoint: runnerStatus.endpoint || 'http://127.0.0.1:41740/v1',
        models: runnerStatus.status === 'ready' && runnerStatus.modelId ? [runnerStatus.modelId] : [],
        discoveredModels: [],
        mmprojFiles: [],
        excludedCount: 0,
        runtime: runnerStatus,
      });
      return;
    }

    if (!isLocalLoopbackEndpoint(endpoint)) {
      sendJson(res, 403, {
        error: `LowCon privacy boundary: Remote endpoint '${endpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
      });
      return;
    }

    const base = normalizeLocalEndpoint(endpoint);
    recordTrackedLocalEndpoint(base);
    const origin = new URL(base).origin;
    const primaryUrl = `${base}/models`;
    const fallbackUrl = base.endsWith('/v1') ? `${base.slice(0, -3)}/models` : primaryUrl;
    const ollamaTagsUrl = `${origin}/api/tags`;
    const urls = [...new Set([primaryUrl, fallbackUrl, ollamaTagsUrl])];

    let upstream = null;
    let lastErr = '';
    for (const url of urls) {
      if (controller.signal.aborted) break;
      const attemptController = new AbortController();
      const onParentAbort = () => attemptController.abort();
      controller.signal.addEventListener('abort', onParentAbort, { once: true });
      const timer = setTimeout(() => attemptController.abort(), 5000);
      try {
        const r = await fetch(url, { signal: attemptController.signal, redirect: 'error' });
        if (r.ok) {
          upstream = r;
          break;
        }
        await r.body?.cancel().catch(() => {});
        lastErr = `HTTP ${r.status} from ${url}`;
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      } finally {
        clearTimeout(timer);
        controller.signal.removeEventListener('abort', onParentAbort);
      }
    }

    if (!upstream) {
      sendJson(res, 502, {
        error: `Failed to connect to local server at ${primaryUrl}: ${lastErr}. Is your local model server (LM Studio, Ollama, llama.cpp, KoboldCpp, Jan) running?`,
      });
      return;
    }

    let payload;
    try {
      payload = await upstream.json();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendJson(res, 502, {
        error: `Invalid JSON response from local server at ${primaryUrl}: ${msg}`,
      });
      return;
    }

    sendJson(res, 200, { endpoint: base, models: extractModels(payload) });
  } catch (err) {
    const status = err instanceof HttpError ? err.statusCode : 500;
    sendJson(res, status, { error: err instanceof Error ? err.message : String(err) });
  } finally {
    res.off('close', onClose);
  }
}

async function handleChatProxy(req, res) {
  const controller = new AbortController();
  const onResponseClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', onResponseClose);

  try {
    const body = await readJsonBody(req, 16 * 1024 * 1024);
    const backendType = typeof body.backendType === 'string' ? body.backendType.trim() : '';
    const localFilePath = typeof body.localFilePath === 'string' ? body.localFilePath.trim() : '';
    const mmprojPath = typeof body.mmprojPath === 'string' ? body.mmprojPath.trim() : '';
    const llamaServerPath =
      typeof body.llamaServerPath === 'string' ? body.llamaServerPath.trim() : undefined;
    const gpuLayers =
      body.gpuLayers === 'auto'
        ? 'auto'
        : typeof body.gpuLayers === 'number' && Number.isFinite(body.gpuLayers)
          ? body.gpuLayers
          : undefined;
    const flashAttention =
      typeof body.flashAttention === 'string' ? body.flashAttention.trim() : undefined;
    const cacheTypeK =
      typeof body.cacheTypeK === 'string' ? body.cacheTypeK.trim() : undefined;
    const cacheTypeV =
      typeof body.cacheTypeV === 'string' ? body.cacheTypeV.trim() : undefined;
    const threads =
      typeof body.threads === 'number' && Number.isFinite(body.threads)
        ? body.threads
        : undefined;
    const batchSize =
      typeof body.batchSize === 'number' && Number.isFinite(body.batchSize)
        ? body.batchSize
        : undefined;
    const ubatchSize =
      typeof body.ubatchSize === 'number' && Number.isFinite(body.ubatchSize)
        ? body.ubatchSize
        : undefined;
    const draftModelPath =
      typeof body.draftModelPath === 'string' ? body.draftModelPath.trim() : undefined;
    const extraArgs =
      typeof body.extraArgs === 'string' ? body.extraArgs.trim() : undefined;
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
    const runnerSnapshot = localGgufRunner.getRuntimeStatus(llamaServerPath);
    const endpointMatchesRunner =
      Boolean(runnerSnapshot.endpoint) &&
      Boolean(endpoint.trim()) &&
      isLocalLoopbackEndpoint(endpoint) &&
      normalizeLocalEndpoint(endpoint) === runnerSnapshot.endpoint;
    const isManagedLowconLocal =
      backendType === 'lowcon_local' || Boolean(localFilePath) || endpointMatchesRunner;

    if (!isManagedLowconLocal && !isLocalLoopbackEndpoint(endpoint)) {
      sendJson(res, 403, {
        error: `LowCon privacy boundary: Remote endpoint '${endpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
      });
      return;
    }
    if (isManagedLowconLocal && endpoint.trim() && !isLocalLoopbackEndpoint(endpoint)) {
      sendJson(res, 403, {
        error: `LowCon privacy boundary: Remote endpoint '${endpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
      });
      return;
    }

    const messages = validateMessages(body.messages);
    if (!messages) {
      sendJson(res, 400, { error: 'Invalid chat payload: messages array is required.' });
      return;
    }

    if (body.stream !== undefined && typeof body.stream !== 'boolean') {
      sendJson(res, 400, { error: 'Invalid chat payload: stream must be a boolean.' });
      return;
    }

    const stream = body.stream !== false;
    const modelName = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'local-model';
    const targetContextLength =
      typeof body.target_context_length === 'number' &&
      Number.isFinite(body.target_context_length) &&
      body.target_context_length >= 256
        ? Math.min(131072, Math.floor(body.target_context_length))
        : undefined;
    const tools = validateTools(body.tools);
    if (tools === null) {
      sendJson(res, 400, { error: 'Invalid chat payload: malformed tools array.' });
      return;
    }
    const toolChoice = tools && tools.length > 0 ? validateToolChoice(body.tool_choice) : undefined;
    const minRequiredContextLength = lmStudioContext.estimateMinRequiredContextTokens(
      messages,
      tools,
    );

    let base = isManagedLowconLocal ? runnerSnapshot.endpoint : normalizeLocalEndpoint(endpoint);
    let origin = base ? new URL(base).origin : 'http://127.0.0.1';
    let effectiveModel = modelName;
    let loadedCpuKv = false;
    let resolvedGgufModelPath = '';

    if (isManagedLowconLocal) {
      const targetModelPath = localFilePath || runnerSnapshot.modelPath;
      resolvedGgufModelPath = targetModelPath;
      const loadRes = await localGgufRunner.ensureModelLoaded({
        modelPath: targetModelPath,
        mmprojPath: mmprojPath || (localFilePath ? '' : runnerSnapshot.mmprojPath),
        modelId: modelName,
        targetContextLength: targetContextLength || 8192,
        minRequiredContextLength,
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
        signal: controller.signal,
      });
      if (!loadRes.ok) {
        sendJson(res, 502, {
          error: loadRes.error || 'Failed to launch LowCon local llama-server runner.',
        });
        return;
      }
      base = loadRes.endpoint;
      origin = new URL(base).origin;
      effectiveModel = loadRes.modelId || modelName;
    } else if (targetContextLength !== undefined) {
      const ensureRes = await lmStudioContext.ensureLmStudioContextLength({
        origin,
        model: modelName,
        targetContextLength,
        minRequiredContextLength,
        forceReload: false,
        signal: controller.signal,
      });
      if (!ensureRes.ok) {
        sendJson(res, 400, {
          error: ensureRes.error || 'Failed to configure model context length in LM Studio.',
        });
        return;
      }
      if (ensureRes.modelToUse) {
        effectiveModel = ensureRes.modelToUse;
      }
      if (ensureRes.offloadKvCacheToGpu === false) {
        loadedCpuKv = true;
      }
    }

    recordTrackedLocalEndpoint(base, effectiveModel);
    const url = `${base}/chat/completions`;
    const allowedEfforts = new Set(['low', 'medium', 'high', 'xhigh']);
    const reasoningEffort =
      typeof body.reasoning_effort === 'string' && allowedEfforts.has(body.reasoning_effort)
        ? body.reasoning_effort
        : undefined;

    const stop = Array.isArray(body.stop)
      ? body.stop.filter((s) => typeof s === 'string' && s.length > 0).slice(0, 8)
      : undefined;

    const frequencyPenalty =
      typeof body.frequency_penalty === 'number' && Number.isFinite(body.frequency_penalty)
        ? Math.min(2, Math.max(-2, body.frequency_penalty))
        : undefined;
    const presencePenalty =
      typeof body.presence_penalty === 'number' && Number.isFinite(body.presence_penalty)
        ? Math.min(2, Math.max(-2, body.presence_penalty))
        : undefined;
    const repeatPenalty =
      typeof body.repeat_penalty === 'number' && Number.isFinite(body.repeat_penalty)
        ? Math.min(2, Math.max(0.5, body.repeat_penalty))
        : undefined;

    const maxTokens =
      typeof body.max_tokens === 'number' && Number.isFinite(body.max_tokens)
        ? Math.min(131072, Math.max(16, Math.floor(body.max_tokens)))
        : 512;

    const effortParams =
      isManagedLowconLocal && reasoningEffort
        ? localEffortControl.buildLlamaServerEffortParams({
            effortLevel: reasoningEffort,
            maxTokens,
            effortSupport: localEffortControl.inspectModelEffortSupport(
              resolvedGgufModelPath,
              ggufScanner,
            ),
          })
        : reasoningEffort
          ? { reasoningEffort }
          : {};

    let activeOverrides = {};
    const dispatchUpstream = (requestModel, overrides = {}, attemptSignal = controller.signal) => {
      activeOverrides = overrides;
      const hasTools = Boolean(tools && tools.length > 0);
      const safeMessages = lmStudioContext.sanitizeMessagesForUpstream(messages, { hasTools });
      const effStop = !overrides.omitStop && stop && stop.length > 0 ? stop : undefined;
      const effReasoningEffort = !overrides.omitReasoningEffort
        ? effortParams.reasoningEffort
        : undefined;
      const effReasoningBudget = !overrides.omitReasoningBudget
        ? effortParams.reasoningBudgetTokens
        : undefined;
      const effReasoningBudgetMessage =
        !overrides.omitReasoningBudget && effReasoningBudget !== undefined && effReasoningBudget > 0
          ? effortParams.reasoningBudgetMessage
          : undefined;
      const effChatTemplateKwargs = !overrides.omitChatTemplateKwargs
        ? effortParams.chatTemplateKwargs
        : undefined;
      const effToolChoice = !overrides.omitToolChoice ? toolChoice : undefined;
      const includePenalties = !overrides.omitRepetitionPenalties;
      return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: requestModel,
          messages: safeMessages,
          temperature:
            typeof body.temperature === 'number' && Number.isFinite(body.temperature)
              ? Math.min(2, Math.max(0, body.temperature))
              : 0.7,
          top_p:
            typeof body.top_p === 'number' && Number.isFinite(body.top_p)
              ? Math.min(1, Math.max(0.01, body.top_p))
              : 0.9,
          ...(includePenalties && frequencyPenalty !== undefined
            ? { frequency_penalty: frequencyPenalty }
            : {}),
          ...(includePenalties && presencePenalty !== undefined
            ? { presence_penalty: presencePenalty }
            : {}),
          ...(includePenalties && repeatPenalty !== undefined
            ? { repeat_penalty: repeatPenalty }
            : {}),
          max_tokens: maxTokens,
          stream,
          ...(effStop ? { stop: effStop } : {}),
          ...(effReasoningEffort ? { reasoning_effort: effReasoningEffort } : {}),
          ...(effReasoningBudget !== undefined ? { reasoning_budget_tokens: effReasoningBudget } : {}),
          ...(effReasoningBudgetMessage
            ? { reasoning_budget_message: effReasoningBudgetMessage }
            : {}),
          ...(effChatTemplateKwargs ? { chat_template_kwargs: effChatTemplateKwargs } : {}),
          ...(hasTools ? { tools } : {}),
          ...(effToolChoice !== undefined ? { tool_choice: effToolChoice } : {}),
        }),
        signal: attemptSignal,
        redirect: 'error',
      });
    };

    const resolveUpstreamErrorAndRetry = async (initialUpstream, attemptSignal) => {
      let candidate = initialUpstream;
      if (!candidate.ok || !candidate.body) {
        let text = await candidate.text().catch(() => '');
        const parsedCtxErr = lmStudioContext.parseExceedContextError(text);
        let reloadErrMsg;
        if (
          parsedCtxErr.isContextError &&
          targetContextLength !== undefined &&
          (!parsedCtxErr.nCtx || parsedCtxErr.nCtx < targetContextLength)
        ) {
          const retryMinRequired = parsedCtxErr.nPromptTokens
            ? Math.max(minRequiredContextLength, parsedCtxErr.nPromptTokens + 1024)
            : Math.max(minRequiredContextLength, (parsedCtxErr.nCtx ?? 0) + 1024);
          const retryEnsure = isManagedLowconLocal
            ? await localGgufRunner.ensureModelLoaded({
                modelPath: localFilePath || localGgufRunner.getRuntimeStatus().modelPath,
                mmprojPath: mmprojPath || (localFilePath ? '' : localGgufRunner.getRuntimeStatus().mmprojPath),
                modelId: modelName,
                targetContextLength,
                minRequiredContextLength: retryMinRequired,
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
                forceReload: true,
                signal: controller.signal,
              })
            : await lmStudioContext.ensureLmStudioContextLength({
                origin,
                model: modelName,
                targetContextLength,
                minRequiredContextLength: retryMinRequired,
                forceReload: true,
                signal: controller.signal,
              });
          if (retryEnsure.ok && retryEnsure.reloaded) {
            effectiveModel = retryEnsure.modelToUse || retryEnsure.modelId || effectiveModel;
            if (retryEnsure.offloadKvCacheToGpu === false) loadedCpuKv = true;
            candidate = await dispatchUpstream(effectiveModel, activeOverrides, attemptSignal);
            if (!candidate.ok || !candidate.body) {
              text = await candidate.text().catch(() => '');
            }
          } else if (!retryEnsure.ok) {
            reloadErrMsg = retryEnsure.error;
          }
        }

        if (
          (!candidate.ok || !candidate.body) &&
          (candidate.status === 400 || candidate.status === 422 || candidate.status === 500) &&
          !lmStudioContext.parseExceedContextError(text).isContextError
        ) {
          const lowerErr = text.toLowerCase();
          const hasOptionalExt = Boolean(
            effortParams.reasoningEffort ||
              effortParams.reasoningBudgetTokens !== undefined ||
              effortParams.chatTemplateKwargs ||
              (stop && stop.length > 0) ||
              toolChoice !== undefined ||
              frequencyPenalty !== undefined ||
              presencePenalty !== undefined ||
              repeatPenalty !== undefined,
          );
          const mentionsEffortOrBudget =
            /reasoning[_ -]?effort|unexpected reasoning effort|unsupported reasoning_effort|reasoning_effort_rejected|reasoning[_ -]?budget|thinking[_ -]?budget|chat[_ -]?template[_ -]?kwargs/i.test(
              lowerErr,
            );
          const mentionsOptionalParam =
            mentionsEffortOrBudget ||
            /tool_choice|\bstop\b|repeat[_ -]?penalty|frequency[_ -]?penalty|presence[_ -]?penalty|extra_forbidden|unrecognized|unknown field|invalid value|unexpected keyword/i.test(
              lowerErr,
            );
          const shouldRetry =
            hasOptionalExt &&
            (candidate.status === 500
              ? mentionsEffortOrBudget
              : mentionsOptionalParam || candidate.status === 422);
          if (shouldRetry) {
            candidate = await dispatchUpstream(
              effectiveModel,
              {
                omitReasoningEffort:
                  candidate.status === 500
                    ? /reasoning[_ -]?effort|unexpected reasoning effort|unsupported reasoning_effort|reasoning_effort_rejected/i.test(
                        lowerErr,
                      )
                    : true,
                omitReasoningBudget:
                  /reasoning[_ -]?budget|thinking[_ -]?budget|extra_forbidden|unrecognized|unknown field|unexpected keyword/i.test(
                    lowerErr,
                  ) || candidate.status === 422,
                omitChatTemplateKwargs:
                  /chat[_ -]?template[_ -]?kwargs|extra_forbidden|unrecognized|unknown field|unexpected keyword/i.test(
                    lowerErr,
                  ) || candidate.status === 422,
                omitStop: candidate.status !== 500,
                omitToolChoice: /tool_choice/i.test(lowerErr) || candidate.status === 422,
                omitRepetitionPenalties:
                  /repeat[_ -]?penalty|frequency[_ -]?penalty|presence[_ -]?penalty|extra_forbidden|unrecognized|unknown field|unexpected keyword/i.test(
                    lowerErr,
                  ) || candidate.status === 422,
              },
              attemptSignal,
            );
            if (!candidate.ok || !candidate.body) {
              text = await candidate.text().catch(() => '');
            }
          }
        }

        if (!candidate.ok || !candidate.body) {
          const finalCtxErr = lmStudioContext.parseExceedContextError(text);
          const snippet = sanitizeUpstreamErrorSnippet(text);
          const message = finalCtxErr.isContextError
            ? lmStudioContext.formatContextLimitErrorMessage(
                modelName,
                targetContextLength,
                finalCtxErr,
                reloadErrMsg,
              )
            : `Local server ${url} returned HTTP ${candidate.status}${snippet ? `: ${snippet}` : ''}`;
          sendJson(res, candidate.status || 502, { error: message });
          return null;
        }
      }
      return candidate;
    };

    const firstChunkTimeoutMs = lmStudioContext.computeFirstChunkTimeoutMs(messages, tools);

    let attemptController = new AbortController();
    const linkAbort = () => attemptController.abort();
    controller.signal.addEventListener('abort', linkAbort, { once: true });

    let upstream = await resolveUpstreamErrorAndRetry(
      await dispatchUpstream(effectiveModel, {}, attemptController.signal),
      attemptController.signal,
    );
    if (!upstream) {
      controller.signal.removeEventListener('abort', linkAbort);
      return;
    }

    const upstreamContentType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (!stream || upstreamContentType.includes('application/json')) {
      controller.signal.removeEventListener('abort', linkAbort);
      const text = await upstream.text();
      let jsonPayload;
      try {
        jsonPayload = JSON.parse(text);
      } catch {
        sendJson(res, 502, { error: `Local server ${url} returned invalid JSON.` });
        return;
      }
      sendJson(res, 200, jsonPayload);
      return;
    }

    const pipeDesktopStreamWithWatchdog = async (
      candidateUpstream,
      attemptAc,
      chunkTimeoutMs = firstChunkTimeoutMs,
    ) => {
      const reader = candidateUpstream.body.getReader();
      let headersFlushed = false;
      const flushSseHeaders = () => {
        if (headersFlushed || res.headersSent || res.destroyed) return;
        headersFlushed = true;
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();
      };

      const readWithTimeout = (timeoutMs) =>
        new Promise((resolve, reject) => {
          let settled = false;
          const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            attemptAc.abort();
            resolve({ timedOut: true });
          }, timeoutMs);
          reader.read().then(
            (chunkRes) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              resolve({ timedOut: false, ...chunkRes });
            },
            (err) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              reject(err);
            },
          );
        });

      const idleTimeoutMs = Math.max(120000, firstChunkTimeoutMs * 2);
      try {
        while (true) {
          if (res.writableEnded || res.destroyed || controller.signal.aborted) {
            await reader.cancel().catch(() => {});
            return headersFlushed ? 'streamed' : 'aborted';
          }
          const readRes = await readWithTimeout(headersFlushed ? idleTimeoutMs : chunkTimeoutMs);
          if (readRes.timedOut) {
            await reader.cancel().catch(() => {});
            if (!headersFlushed) {
              return 'stalled';
            }
            if (!res.writableEnded && !res.destroyed) {
              res.write(
                `data: ${JSON.stringify({
                  error: {
                    message: `LM Studio stream stalled (no tokens received for ${Math.round(idleTimeoutMs / 1000)}s).`,
                  },
                })}\n\ndata: [DONE]\n\n`,
              );
            }
            return 'streamed';
          }
          if (readRes.done) {
            if (!headersFlushed) flushSseHeaders();
            return 'streamed';
          }
          if (readRes.value && readRes.value.byteLength > 0) {
            if (!headersFlushed) flushSseHeaders();
            res.write(Buffer.from(readRes.value));
          }
        }
      } catch (err) {
        if (!headersFlushed) {
          if (controller.signal.aborted) return 'aborted';
          throw err;
        }
        return 'streamed';
      } finally {
        reader.releaseLock();
      }
    };

    try {
      let streamOutcome = await pipeDesktopStreamWithWatchdog(upstream, attemptController);
      controller.signal.removeEventListener('abort', linkAbort);
      let reportedTimeoutMs = firstChunkTimeoutMs;

      if (streamOutcome === 'stalled' && !controller.signal.aborted) {
        let recovered = false;
        if (!isManagedLowconLocal && !loadedCpuKv) {
          let recoveryCtx = targetContextLength;
          if (recoveryCtx === undefined) {
            const inspected = await lmStudioContext
              .inspectLmStudioModelContext(origin, modelName, controller.signal)
              .catch(() => null);
            recoveryCtx = inspected?.loadedContextLength ?? 8192;
          }
          const stallEnsure = await lmStudioContext
            .ensureLmStudioContextLength({
              origin,
              model: modelName,
              targetContextLength: recoveryCtx,
              forceReload: true,
              forceCpuKv: true,
              signal: controller.signal,
            })
            .catch(() => ({ ok: false, reloaded: false }));
          if (stallEnsure.ok && stallEnsure.reloaded && !controller.signal.aborted) {
            loadedCpuKv = true;
            effectiveModel = stallEnsure.modelToUse || effectiveModel;
            attemptController = new AbortController();
            const linkRetryAbort = () => attemptController.abort();
            controller.signal.addEventListener('abort', linkRetryAbort, { once: true });
            try {
              const retryUpstream = await resolveUpstreamErrorAndRetry(
                await dispatchUpstream(effectiveModel, activeOverrides, attemptController.signal),
                attemptController.signal,
              );
              if (!retryUpstream) {
                return;
              }
              const retryChunkTimeoutMs = Math.min(180000, Math.max(120000, firstChunkTimeoutMs * 2));
              reportedTimeoutMs = retryChunkTimeoutMs;
              streamOutcome = await pipeDesktopStreamWithWatchdog(
                retryUpstream,
                attemptController,
                retryChunkTimeoutMs,
              );
              recovered = streamOutcome !== 'stalled';
            } finally {
              controller.signal.removeEventListener('abort', linkRetryAbort);
            }
          }
        }
        if (!recovered && streamOutcome === 'stalled') {
          if (!res.headersSent && !res.destroyed) {
            sendJson(res, 504, {
              error: `LM Studio stalled during prompt processing (no tokens emitted after ${Math.round(reportedTimeoutMs / 1000)}s). Try lowering Working Context Cap in Settings or switching to a smaller model/quant.`,
            });
          }
          return;
        }
      }
    } finally {
      controller.signal.removeEventListener('abort', linkAbort);
    }

    if (!res.writableEnded) {
      res.end();
    }
  } catch (err) {
    if (!res.headersSent) {
      const status = err instanceof HttpError ? err.statusCode : 502;
      let errMsg = err instanceof Error ? err.message : String(err);
      if (/fetch failed|econnreset|socket hang up/i.test(errMsg)) {
        const snap = localGgufRunner.getRuntimeStatus();
        if (snap.status !== 'ready' || snap.lastError) {
          const tail = Array.isArray(snap.logs) ? snap.logs.slice(-4).join(' | ') : '';
          errMsg = `Local llama-server exited unexpectedly during generation${snap.lastError ? ` (${snap.lastError})` : ''}${tail ? `: ${tail}` : ' — free up GPU VRAM or lower context/cache size and retry.'}`;
        }
      }
      sendJson(res, status, { error: errMsg });
    } else if (!res.writableEnded) {
      res.end();
    }
  } finally {
    res.off('close', onResponseClose);
  }
}

async function handleEnsureContextProxy(req, res) {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);
  try {
    const body = await readJsonBody(req, 16 * 1024 * 1024);
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    const model = typeof body.model === 'string' ? body.model.trim() : '';
    const targetContextLength =
      typeof body.target_context_length === 'number' && Number.isFinite(body.target_context_length)
        ? Math.min(131072, Math.max(256, Math.floor(body.target_context_length)))
        : 0;
    if (!isLocalLoopbackEndpoint(endpoint)) {
      sendJson(res, 403, {
        ok: false,
        error: `LowCon privacy boundary: Remote endpoint '${endpoint}' rejected.`,
      });
      return;
    }
    if (!model || !targetContextLength) {
      sendJson(res, 400, {
        ok: false,
        error: 'model and target_context_length (>= 256) are required.',
      });
      return;
    }
    const origin = new URL(normalizeLocalEndpoint(endpoint)).origin;
    const result = await lmStudioContext.ensureLmStudioContextLength({
      origin,
      model,
      targetContextLength,
      forceReload: body.force_reload === true,
      signal: controller.signal,
    });
    sendJson(res, result.ok ? 200 : 400, result);
  } catch (err) {
    const status = err instanceof HttpError ? err.statusCode : 502;
    sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
  } finally {
    res.off('close', onClose);
  }
}

function getPreferredPorts(options = {}) {
  if (typeof options.port === 'number' && Number.isInteger(options.port) && options.port >= 0) {
    return [options.port];
  }
  const envPortRaw = process.env.LOWCON_DESKTOP_PORT;
  if (envPortRaw) {
    const envPort = Number(envPortRaw);
    if (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535) {
      return [envPort, ...DEFAULT_DESKTOP_PORTS.filter((p) => p !== envPort)];
    }
  }
  return DEFAULT_DESKTOP_PORTS;
}

function listenOnPreferredPorts(server, ports) {
  return new Promise((resolve, reject) => {
    let idx = 0;

    const tryNext = () => {
      if (idx >= ports.length) {
        reject(new Error('Failed to bind any local loopback port for LowCon desktop server.'));
        return;
      }
      const port = ports[idx++];
      const onError = (err) => {
        server.off('listening', onListening);
        if ((err.code === 'EADDRINUSE' || err.code === 'EACCES') && idx < ports.length) {
          tryNext();
          return;
        }
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        const addr = server.address();
        resolve({
          server,
          port: addr.port,
          url: `http://127.0.0.1:${addr.port}`,
        });
      };

      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    };

    tryNext();
  });
}

function startDesktopServer(distDir, options = {}) {
  const resolvedDist = path.resolve(distDir);
  const indexHtml = path.join(resolvedDist, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    return Promise.reject(
      new Error(`Desktop build not found at ${resolvedDist}. Run "npm run build" first.`),
    );
  }

  const server = http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, { status: 'ok', app: 'LowCon', runtime: 'desktop' });
      return;
    }
    if (urlPath === '/api/local-llm/models' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        void handleModelsProxy(req, res);
      }
      return;
    }
    if (urlPath === '/api/local-llm/chat' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        void handleChatProxy(req, res);
      }
      return;
    }
    const parsedReqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const requestedAccountId = workspaceSync.sanitizeAccountId(
      parsedReqUrl.searchParams.get('account') || '',
    );

    if (urlPath === '/api/system/metrics' && req.method === 'GET') {
      if (validateProxyRequestOrigin(req, res)) {
        systemMetrics
          .collectSystemMetrics()
          .then((metrics) => sendJson(res, 200, { ok: true, metrics }))
          .catch((err) =>
            sendJson(res, 500, {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
      }
      return;
    }
    if (urlPath === '/api/accounts' && req.method === 'GET') {
      if (validateProxyRequestOrigin(req, res)) {
        const reg = workspaceSync.readAccountsRegistry();
        sendJson(res, 200, { ok: true, ...reg });
      }
      return;
    }
    if (urlPath === '/api/accounts/select' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        readJsonBody(req, 64 * 1024)
          .then((body) => {
            const result = workspaceSync.selectActiveAccount(body && body.accountId);
            sendJson(res, result.ok ? 200 : 400, result);
          })
          .catch((err) => {
            const status = err instanceof HttpError ? err.statusCode : 500;
            sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
          });
      }
      return;
    }
    if (urlPath === '/api/accounts/create' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        readJsonBody(req, 64 * 1024)
          .then((body) => {
            const result = workspaceSync.createWorkspaceAccount({
              label: body && body.label,
              isTest: body && body.isTest === true,
            });
            sendJson(res, result.ok ? 200 : 400, result);
          })
          .catch((err) => {
            const status = err instanceof HttpError ? err.statusCode : 500;
            sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
          });
      }
      return;
    }
    if (urlPath === '/api/accounts/reset' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        readJsonBody(req, 64 * 1024)
          .then((body) => {
            const result = workspaceSync.resetAccountSyncState(body && body.accountId);
            sendJson(res, result.ok ? 200 : 400, result);
          })
          .catch((err) => {
            const status = err instanceof HttpError ? err.statusCode : 500;
            sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
          });
      }
      return;
    }

    if (urlPath === '/api/workspace/sync' && req.method === 'GET') {
      if (validateProxyRequestOrigin(req, res)) {
        const state = workspaceSync.readWorkspaceSyncState(undefined, requestedAccountId);
        sendJson(res, 200, { ok: true, accountId: requestedAccountId, state });
      }
      return;
    }
    if (
      urlPath === '/api/workspace/sync' &&
      (req.method === 'PUT' || req.method === 'POST')
    ) {
      if (validateProxyRequestOrigin(req, res, { allowTextPlain: req.method === 'POST' })) {
        readJsonBody(req, 16 * 1024 * 1024)
          .then((body) => {
            const writeRes = workspaceSync.writeWorkspaceSyncState(
              body,
              undefined,
              requestedAccountId,
            );
            sendJson(res, writeRes.ok ? 200 : 400, writeRes);
          })
          .catch((err) => {
            const status = err instanceof HttpError ? err.statusCode : 500;
            sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
          });
      }
      return;
    }
    if (urlPath === '/api/local-llm/ensure-context' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        void handleEnsureContextProxy(req, res);
      }
      return;
    }
    if (urlPath === '/api/local-llm/unload-all' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        void handleUnloadAllProxy(req, res);
      }
      return;
    }
    if (urlPath === '/api/local-gguf/runtime' && req.method === 'GET') {
      if (validateProxyRequestOrigin(req, res)) {
        const customPath = parsedReqUrl.searchParams.get('customPath') || undefined;
        sendJson(res, 200, { ok: true, ...localGgufRunner.getRuntimeStatus(customPath) });
      }
      return;
    }
    if (urlPath === '/api/local-gguf/scan' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        void handleLocalGgufScan(req, res);
      }
      return;
    }
    if (urlPath === '/api/local-gguf/load' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        void handleLocalGgufLoad(req, res);
      }
      return;
    }
    if (urlPath === '/api/local-gguf/unload' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        void handleLocalGgufUnload(req, res);
      }
      return;
    }
    if (urlPath.startsWith('/api/local-image/')) {
      if (validateProxyRequestOrigin(req, res)) {
        void handleLocalImageRoute(req, res, urlPath, parsedReqUrl);
      }
      return;
    }
    if (urlPath === '/api/local-llm/mcp/tools' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        void handleMcpToolsProxy(req, res);
      }
      return;
    }
    if (urlPath === '/api/local-llm/mcp/call' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        void handleMcpCallProxy(req, res);
      }
      return;
    }
    if (urlPath.startsWith('/api/project/') && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        void handleProjectToolsRoute(req, res, urlPath);
      }
      return;
    }
    if (urlPath === '/api/voice/status' && req.method === 'GET') {
      if (validateProxyRequestOrigin(req, res)) {
        const whisperCliPath = parsedReqUrl.searchParams.get('cliPath') || undefined;
        const whisperModelPath = parsedReqUrl.searchParams.get('modelPath') || undefined;
        const selectedLocalModel = parsedReqUrl.searchParams.get('selectedModel') || undefined;
        sendJson(res, 200, {
          ok: true,
          ...voiceTranscribe.getVoiceEngineStatus({
            whisperCliPath,
            whisperModelPath,
            selectedLocalModel,
          }),
        });
      }
      return;
    }
    if (urlPath === '/api/voice/transcribe' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res, { allowAudioWav: true })) {
        void handleVoiceTranscribe(req, res, parsedReqUrl);
      }
      return;
    }
    if (urlPath === '/api/web/search' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        readJsonBody(req, 64 * 1024)
          .then(async (body) => {
            if (!body || body.enabled !== true) {
              sendJson(res, 403, {
                ok: false,
                disabled: true,
                error: 'Web search is disabled in Settings → Files & Tools.',
                results: [],
              });
              return;
            }
            const result = await webSearch.performWebSearch({
              enabled: true,
              query: typeof body.query === 'string' ? body.query : '',
              maxResults: typeof body.maxResults === 'number' ? body.maxResults : undefined,
              provider: typeof body.provider === 'string' ? body.provider : 'duckduckgo',
              searxngEndpoint: typeof body.searxngEndpoint === 'string' ? body.searxngEndpoint : '',
              bypassCache: body.bypassCache === true,
            });
            sendJson(res, result.ok ? 200 : 502, result);
          })
          .catch((err) => {
            const status = err instanceof HttpError ? err.statusCode : 500;
            sendJson(res, status, {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
              results: [],
            });
          });
      }
      return;
    }
    if (urlPath === '/api/web/fetch' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        readJsonBody(req, 64 * 1024)
          .then(async (body) => {
            if (!body || body.enabled !== true) {
              sendJson(res, 403, {
                ok: false,
                disabled: true,
                error: 'Web search is disabled in Settings → Files & Tools.',
              });
              return;
            }
            const result = await webSearch.fetchWebpage({
              enabled: true,
              url: typeof body.url === 'string' ? body.url : '',
              maxChars: typeof body.maxChars === 'number' ? body.maxChars : undefined,
              bypassCache: body.bypassCache === true,
            });
            sendJson(res, result.ok ? 200 : result.blockedByBotCheck ? 429 : 400, result);
          })
          .catch((err) => {
            const status = err instanceof HttpError ? err.statusCode : 500;
            sendJson(res, status, {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          });
      }
      return;
    }
    if (urlPath === '/api/web/clear-cache' && req.method === 'POST') {
      if (validateProxyRequestOrigin(req, res)) {
        webSearch.clearWebSearchCache();
        sendJson(res, 200, { ok: true });
      }
      return;
    }
    if (urlPath === '/api' || urlPath.startsWith('/api/')) {
      sendJson(res, 404, { error: `API route not found: ${req.method} ${urlPath}` });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(urlPath);
    } catch {
      sendJson(res, 400, { error: 'Malformed URL encoding' });
      return;
    }

    if (decodedPath.includes('\0')) {
      sendJson(res, 400, { error: 'Invalid request path' });
      return;
    }

    const rel = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const candidate = path.resolve(resolvedDist, rel);
    const isInsideDist =
      candidate === resolvedDist || candidate.startsWith(resolvedDist + path.sep);
    if (!isInsideDist) {
      sendJson(res, 403, { error: 'Forbidden' });
      return;
    }

    let filePath = indexHtml;
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        filePath = candidate;
      }
    } catch {
      filePath = indexHtml;
    }

    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.statusCode = 200;
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      res.setHeader('Content-Length', data.length);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(data);
    });
  });

  return listenOnPreferredPorts(server, getPreferredPorts(options));
}

async function handleUnloadAllProxy(req, res) {
  try {
    const body = await readJsonBody(req, 16 * 1024 * 1024);
    const rawEndpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    if (rawEndpoint && !isLocalLoopbackEndpoint(rawEndpoint)) {
      sendJson(res, 403, {
        error: `LowCon privacy boundary: Remote endpoint '${rawEndpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
      });
      return;
    }
    const fallbackModels = Array.isArray(body.models)
      ? body.models.filter((m) => typeof m === 'string' && m.trim()).slice(0, 32)
      : [];
    const backendType = typeof body.backendType === 'string' ? body.backendType.trim() : undefined;
    const result = await unloadAllLocalModels(rawEndpoint || undefined, fallbackModels, {
      backendType,
    });
    sendJson(res, 200, result);
  } catch (err) {
    const status = err instanceof HttpError ? err.statusCode : 500;
    sendJson(res, status, { error: err instanceof Error ? err.message : String(err) });
  }
}

async function handleLocalGgufScan(req, res) {
  try {
    const body = await readJsonBody(req, 1024 * 1024);
    const folderPath = typeof body.folderPath === 'string' ? body.folderPath : '';
    const maxDepth = typeof body.maxDepth === 'number' ? body.maxDepth : undefined;
    const result = ggufScanner.scanGgufFolder(folderPath, { maxDepth });
    sendJson(res, result.ok ? 200 : 400, result);
  } catch (err) {
    const status = err instanceof HttpError ? err.statusCode : 500;
    sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}

async function handleLocalGgufLoad(req, res) {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);
  try {
    const body = await readJsonBody(req, 1024 * 1024);
    const result = await localGgufRunner.ensureModelLoaded({
      modelPath: typeof body.modelPath === 'string' ? body.modelPath : '',
      mmprojPath: typeof body.mmprojPath === 'string' ? body.mmprojPath : undefined,
      modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
      targetContextLength:
        typeof body.contextLength === 'number' && Number.isFinite(body.contextLength)
          ? body.contextLength
          : 8192,
      gpuLayers:
        body.gpuLayers === 'auto'
          ? 'auto'
          : typeof body.gpuLayers === 'number' && Number.isFinite(body.gpuLayers)
            ? body.gpuLayers
            : undefined,
      flashAttention: typeof body.flashAttention === 'string' ? body.flashAttention : undefined,
      cacheTypeK: typeof body.cacheTypeK === 'string' ? body.cacheTypeK : undefined,
      cacheTypeV: typeof body.cacheTypeV === 'string' ? body.cacheTypeV : undefined,
      threads:
        typeof body.threads === 'number' && Number.isFinite(body.threads)
          ? body.threads
          : undefined,
      batchSize:
        typeof body.batchSize === 'number' && Number.isFinite(body.batchSize)
          ? body.batchSize
          : undefined,
      ubatchSize:
        typeof body.ubatchSize === 'number' && Number.isFinite(body.ubatchSize)
          ? body.ubatchSize
          : undefined,
      draftModelPath: typeof body.draftModelPath === 'string' ? body.draftModelPath : undefined,
      extraArgs: typeof body.extraArgs === 'string' ? body.extraArgs : undefined,
      llamaServerPath:
        typeof body.llamaServerPath === 'string' ? body.llamaServerPath : undefined,
      forceReload: body.forceReload === true,
      signal: controller.signal,
    });
    if (!res.headersSent && !res.destroyed) {
      sendJson(res, result.ok ? 200 : 400, result);
    }
  } catch (err) {
    if (!res.headersSent && !res.destroyed) {
      const status = err instanceof HttpError ? err.statusCode : 500;
      sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  } finally {
    res.off('close', onClose);
  }
}

async function handleLocalGgufUnload(_req, res) {
  try {
    const result = await localGgufRunner.stopRunner();
    sendJson(res, 200, result);
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}

async function handleLocalImageRoute(req, res, urlPath, parsedReqUrl) {
  const method = (req.method || 'GET').toUpperCase();
  try {
    if (urlPath === '/api/local-image/runtime' && method === 'GET') {
      const customPath = parsedReqUrl.searchParams.get('customPath') || undefined;
      sendJson(res, 200, { ok: true, ...localImageRunner.getImageRunnerStatus(customPath) });
      return;
    }
    if (urlPath === '/api/local-image/runtime/install' && method === 'POST') {
      const result = await localImageRunner.installSdServerRuntime();
      sendJson(res, result.ok === false ? 400 : 200, result);
      return;
    }
    if (urlPath === '/api/local-image/scan' && method === 'POST') {
      const body = await readJsonBody(req, 1024 * 1024);
      const result = localImageRunner.scanLocalImageModels({
        imageModelsDir: typeof body.imageModelsDir === 'string' ? body.imageModelsDir : undefined,
        llmModelsDir: typeof body.llmModelsDir === 'string' ? body.llmModelsDir : undefined,
      });
      sendJson(res, 200, result);
      return;
    }
    if (urlPath === '/api/local-image/load' && method === 'POST') {
      const body = await readJsonBody(req, 1024 * 1024);
      const result = await localImageRunner.ensureImageServerLoaded({
        sdServerPath: typeof body.sdServerPath === 'string' ? body.sdServerPath : undefined,
        modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
        modelName: typeof body.modelName === 'string' ? body.modelName : undefined,
        modelPath: typeof body.modelPath === 'string' ? body.modelPath : '',
        kind: body.kind === 'checkpoint' ? 'checkpoint' : 'diffusion',
        textEncoderPath: typeof body.textEncoderPath === 'string' ? body.textEncoderPath : '',
        visionProjectorPath: typeof body.visionProjectorPath === 'string' ? body.visionProjectorPath : '',
        vaePath: typeof body.vaePath === 'string' ? body.vaePath : '',
        diffusionFlashAttn: body.diffusionFlashAttn !== false,
        offloadTextEncoderToCpu: body.offloadTextEncoderToCpu === true,
        vaeTiling: body.vaeTiling !== false,
        threads: typeof body.threads === 'number' && Number.isFinite(body.threads) ? body.threads : undefined,
        forceReload: body.forceReload === true,
      });
      sendJson(res, result.ok ? 200 : 400, result);
      return;
    }
    if (urlPath === '/api/local-image/unload' && method === 'POST') {
      const result = await localImageRunner.stopImageServer();
      sendJson(res, 200, result);
      return;
    }
    if (urlPath === '/api/local-image/generate' && method === 'POST') {
      const body = await readJsonBody(req, 16 * 1024 * 1024);
      const controller = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.on('close', onClose);
      try {
        const result = await localImageRunner.generateImage({
          accountId: typeof body.accountId === 'string' ? body.accountId : 'default',
          prompt: typeof body.prompt === 'string' ? body.prompt : '',
          negativePrompt: typeof body.negativePrompt === 'string' ? body.negativePrompt : '',
          width: typeof body.width === 'number' ? body.width : undefined,
          height: typeof body.height === 'number' ? body.height : undefined,
          steps: typeof body.steps === 'number' ? body.steps : undefined,
          cfgScale: typeof body.cfgScale === 'number' ? body.cfgScale : undefined,
          seed: typeof body.seed === 'number' ? body.seed : -1,
          sigmas: typeof body.sigmas === 'string' ? body.sigmas : '',
          sourceImageDataUrl: typeof body.sourceImageDataUrl === 'string' ? body.sourceImageDataUrl : '',
          sourceImageId: typeof body.sourceImageId === 'string' ? body.sourceImageId : '',
          strength: typeof body.strength === 'number' && Number.isFinite(body.strength) ? body.strength : 0.75,
          sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
          messageId: typeof body.messageId === 'string' ? body.messageId : undefined,
          sdServerPath: typeof body.sdServerPath === 'string' ? body.sdServerPath : undefined,
          modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
          modelName: typeof body.modelName === 'string' ? body.modelName : undefined,
          modelPath: typeof body.modelPath === 'string' ? body.modelPath : '',
          kind: body.kind === 'checkpoint' ? 'checkpoint' : 'diffusion',
          textEncoderPath: typeof body.textEncoderPath === 'string' ? body.textEncoderPath : '',
          visionProjectorPath: typeof body.visionProjectorPath === 'string' ? body.visionProjectorPath : '',
          vaePath: typeof body.vaePath === 'string' ? body.vaePath : '',
          diffusionFlashAttn: body.diffusionFlashAttn !== false,
          offloadTextEncoderToCpu: body.offloadTextEncoderToCpu === true,
          vaeTiling: body.vaeTiling !== false,
          threads: typeof body.threads === 'number' && Number.isFinite(body.threads) ? body.threads : undefined,
          signal: controller.signal,
        });
        if (!res.headersSent && !res.destroyed) {
          sendJson(res, result.ok ? 200 : 400, result);
        }
      } finally {
        res.off('close', onClose);
      }
      return;
    }
    if (urlPath === '/api/local-image/library' && method === 'GET') {
      const accountId = parsedReqUrl.searchParams.get('account') || 'default';
      sendJson(res, 200, { ok: true, images: localImageRunner.listGeneratedImages(accountId) });
      return;
    }
    if (urlPath.startsWith('/api/local-image/file/')) {
      const imageId = decodeURIComponent(urlPath.slice('/api/local-image/file/'.length));
      const accountId = parsedReqUrl.searchParams.get('account') || 'default';
      if (method === 'GET') {
        const filePath = localImageRunner.getGeneratedImagePath(accountId, imageId);
        if (!filePath) {
          sendJson(res, 404, { ok: false, error: 'Image not found.' });
          return;
        }
        const buf = fs.readFileSync(filePath);
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': buf.length,
          'Cache-Control': 'private, max-age=3600',
        });
        res.end(buf);
        return;
      }
      if (method === 'DELETE') {
        const result = localImageRunner.deleteGeneratedImage(accountId, imageId);
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }
    }
    if (urlPath === '/api/local-image/save-to-project' && method === 'POST') {
      const body = await readJsonBody(req, 1024 * 1024);
      const result = localImageRunner.saveGeneratedImageToProject({
        accountId: typeof body.accountId === 'string' ? body.accountId : 'default',
        imageId: typeof body.imageId === 'string' ? body.imageId : '',
        projectRootDir: typeof body.projectRootDir === 'string' ? body.projectRootDir : '',
        relativePath: typeof body.relativePath === 'string' ? body.relativePath : undefined,
      });
      sendJson(res, result.ok ? 200 : 400, result);
      return;
    }
    if (urlPath === '/api/local-image/hf/inspect' && method === 'POST') {
      const body = await readJsonBody(req, 1024 * 1024);
      const result = await localImageRunner.inspectHfImageRepo(
        typeof body.repoId === 'string' ? body.repoId : '',
      );
      sendJson(res, result.ok ? 200 : 400, result);
      return;
    }
    if (urlPath === '/api/local-image/hf/download' && method === 'POST') {
      const body = await readJsonBody(req, 2 * 1024 * 1024);
      const result = localImageRunner.startHfImageDownload({
        repoId: typeof body.repoId === 'string' ? body.repoId : '',
        files: Array.isArray(body.files) ? body.files : [],
        targetDir: typeof body.targetDir === 'string' ? body.targetDir : undefined,
      });
      sendJson(res, result.ok ? 200 : 400, result);
      return;
    }
    if (urlPath === '/api/local-image/hf/status' && method === 'GET') {
      sendJson(res, 200, { ok: true, ...localImageRunner.getHfDownloadStatus() });
      return;
    }
    if (urlPath === '/api/local-image/hf/cancel' && method === 'POST') {
      sendJson(res, 200, localImageRunner.cancelHfDownload());
      return;
    }
    sendJson(res, 404, { error: `API route not found: ${method} ${urlPath}` });
  } catch (err) {
    if (!res.headersSent && !res.destroyed) {
      const status = err instanceof HttpError ? err.statusCode : 500;
      sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
}

async function handleMcpToolsProxy(req, res) {
  try {
    const body = await readJsonBody(req, 16 * 1024 * 1024);
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    if (!endpoint) {
      sendJson(res, 400, { ok: false, error: 'MCP loopback endpoint is required.' });
      return;
    }
    const result = await mcpBridge.listMcpTools(
      endpoint,
      typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
    );
    sendJson(res, result.ok ? 200 : result.statusCode || 502, result);
  } catch (err) {
    const status = err instanceof HttpError ? err.statusCode : 500;
    sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}

async function handleMcpCallProxy(req, res) {
  try {
    const body = await readJsonBody(req, 16 * 1024 * 1024);
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    const toolName = typeof body.toolName === 'string' ? body.toolName.trim() : '';
    if (!endpoint || !toolName) {
      sendJson(res, 400, { ok: false, error: 'endpoint and toolName strings are required.' });
      return;
    }
    const result = await mcpBridge.callMcpTool(
      endpoint,
      toolName,
      body.arguments && typeof body.arguments === 'object' && !Array.isArray(body.arguments)
        ? body.arguments
        : {},
      typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
    );
    sendJson(res, result.ok ? 200 : result.statusCode || 502, result);
  } catch (err) {
    const status = err instanceof HttpError ? err.statusCode : 500;
    sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}

async function handleProjectToolsRoute(req, res, urlPath) {
  try {
    const body = await readJsonBody(req, 16 * 1024 * 1024);
    let result;
    switch (urlPath) {
      case '/api/project/validate':
        result = projectTools.validateProjectRoot(typeof body.rootDir === 'string' ? body.rootDir : '');
        break;
      case '/api/project/list-files':
        result = projectTools.listProjectFiles({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          subdir: typeof body.subdir === 'string' ? body.subdir : '',
          maxEntries: typeof body.maxEntries === 'number' ? body.maxEntries : undefined,
          maxDepth: typeof body.maxDepth === 'number' ? body.maxDepth : undefined,
        });
        break;
      case '/api/project/find-files':
        result = projectTools.findFilesInProject({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          pattern: typeof body.pattern === 'string' ? body.pattern : '',
          subdir: typeof body.subdir === 'string' ? body.subdir : '',
          maxResults: typeof body.maxResults === 'number' ? body.maxResults : undefined,
          includeDirs: body.includeDirs === true,
        });
        break;
      case '/api/project/read-batch':
        result = projectTools.readProjectFilesBatch({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          files: Array.isArray(body.files) ? body.files : [],
          maxLinesPerFile:
            typeof body.maxLinesPerFile === 'number' ? body.maxLinesPerFile : undefined,
        });
        break;
      case '/api/project/read-lines':
        result = projectTools.readProjectFileLines({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          filePath: typeof body.path === 'string' ? body.path : '',
          startLine: typeof body.startLine === 'number' ? body.startLine : 1,
          endLine: typeof body.endLine === 'number' ? body.endLine : undefined,
          maxLines: typeof body.maxLines === 'number' ? body.maxLines : undefined,
        });
        break;
      case '/api/project/file-outline':
        result = projectTools.outlineProjectFile({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          filePath: typeof body.path === 'string' ? body.path : '',
          maxSymbols: typeof body.maxSymbols === 'number' ? body.maxSymbols : undefined,
        });
        break;
      case '/api/project/read-file':
        result = projectTools.readProjectFileFull({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          filePath: typeof body.path === 'string' ? body.path : '',
        });
        break;
      case '/api/project/search':
        result = projectTools.searchInProjectFiles({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          query: typeof body.query === 'string' ? body.query : '',
          subdir: typeof body.subdir === 'string' ? body.subdir : '',
          filePattern: typeof body.filePattern === 'string' ? body.filePattern : '',
          caseSensitive: body.caseSensitive === true,
          regex: body.regex === true,
          contextLines: typeof body.contextLines === 'number' ? body.contextLines : undefined,
          maxMatches: typeof body.maxMatches === 'number' ? body.maxMatches : undefined,
        });
        break;
      case '/api/project/write-file':
        result = projectTools.writeProjectFile({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          filePath: typeof body.path === 'string' ? body.path : '',
          content: typeof body.content === 'string' ? body.content : '',
          approved: body.approved === true,
        });
        break;
      case '/api/project/delete-file':
        result = projectTools.deleteProjectFile({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          filePath: typeof body.path === 'string' ? body.path : '',
          approved: body.approved === true,
        });
        break;
      case '/api/project/create-directory':
        result = projectTools.createProjectDirectory({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          dirPath: typeof body.path === 'string' ? body.path : '',
          moveFiles: Array.isArray(body.moveFiles) ? body.moveFiles : [],
          overwrite: body.overwrite === true,
          approved: body.approved === true,
        });
        break;
      case '/api/project/move-file':
        result = projectTools.moveProjectFile({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          sourcePath: typeof body.source === 'string' ? body.source : '',
          destinationPath: typeof body.destination === 'string' ? body.destination : '',
          overwrite: body.overwrite === true,
          approved: body.approved === true,
        });
        break;
      case '/api/project/delete-directory':
        result = projectTools.deleteProjectDirectory({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          dirPath: typeof body.path === 'string' ? body.path : '',
          recursive: body.recursive === true,
          approved: body.approved === true,
        });
        break;
      case '/api/project/copy-file':
        result = projectTools.copyProjectFile({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          sourcePath: typeof body.source === 'string' ? body.source : '',
          destinationPath: typeof body.destination === 'string' ? body.destination : '',
          overwrite: body.overwrite === true,
          approved: body.approved === true,
        });
        break;
      case '/api/project/edit-file':
        result = projectTools.editProjectFile({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          filePath: typeof body.path === 'string' ? body.path : '',
          oldText: typeof body.oldText === 'string' ? body.oldText : undefined,
          newText: typeof body.newText === 'string' ? body.newText : undefined,
          replaceAll: body.replaceAll === true,
          edits: Array.isArray(body.edits) ? body.edits : undefined,
          startLine: typeof body.startLine === 'number' ? body.startLine : undefined,
          endLine: typeof body.endLine === 'number' ? body.endLine : undefined,
          replacement: typeof body.replacement === 'string' ? body.replacement : undefined,
          approved: body.approved === true,
        });
        break;
      case '/api/project/preview-diff':
        result = projectTools.previewProjectFileDiff({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          filePath: typeof body.path === 'string' ? body.path : '',
          mode: body.mode === 'edit' ? 'edit' : 'write',
          content: typeof body.content === 'string' ? body.content : undefined,
          oldText: typeof body.oldText === 'string' ? body.oldText : undefined,
          newText: typeof body.newText === 'string' ? body.newText : undefined,
          replaceAll: body.replaceAll === true,
          edits: Array.isArray(body.edits) ? body.edits : undefined,
          startLine: typeof body.startLine === 'number' ? body.startLine : undefined,
          endLine: typeof body.endLine === 'number' ? body.endLine : undefined,
          replacement: typeof body.replacement === 'string' ? body.replacement : undefined,
        });
        break;
      case '/api/project/run-check': {
        const abortController = new AbortController();
        const onDisconnect = () => {
          if (!res.writableEnded) {
            abortController.abort();
          }
        };
        res.on('close', onDisconnect);
        try {
          result = await projectTools.runProjectCheck({
            command: typeof body.command === 'string' ? body.command : '',
            rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
            sessionFiles: Array.isArray(body.sessionFiles) ? body.sessionFiles : [],
            approved: body.approved === true,
            timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
            maxReturnChars:
              typeof body.maxReturnChars === 'number' ? body.maxReturnChars : undefined,
            signal: abortController.signal,
          });
        } finally {
          res.off('close', onDisconnect);
        }
        if (res.writableEnded || res.destroyed) return;
        break;
      }
      case '/api/project/git-status':
        result = projectTools.getProjectGitStatus({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          subdir: typeof body.subdir === 'string' ? body.subdir : '',
        });
        break;
      case '/api/project/git-diff':
        result = projectTools.getProjectGitDiff({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          filePath: typeof body.path === 'string' ? body.path : '',
          staged: body.staged === true,
          maxChars: typeof body.maxChars === 'number' ? body.maxChars : undefined,
        });
        break;
      case '/api/project/git-log':
        result = projectTools.getProjectGitLog({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          filePath: typeof body.path === 'string' ? body.path : '',
          limit: typeof body.limit === 'number' ? body.limit : undefined,
        });
        break;
      case '/api/project/inspect-media':
        result = projectTools.inspectProjectMedia({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          filePath: typeof body.path === 'string' ? body.path : '',
        });
        break;
      case '/api/project/revert-changes':
        result = projectTools.revertProjectChanges({
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          steps: typeof body.steps === 'number' ? body.steps : undefined,
          filePath: typeof body.path === 'string' ? body.path : '',
          approved: body.approved === true,
        });
        break;
      case '/api/project/webapp/start':
        result = await projectTools.startWebAppPreview({
          command: typeof body.command === 'string' ? body.command : '',
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          sessionFiles: Array.isArray(body.sessionFiles) ? body.sessionFiles : [],
          port: typeof body.port === 'number' ? body.port : undefined,
          entryPath: typeof body.entryPath === 'string' ? body.entryPath : '/',
          title: typeof body.title === 'string' ? body.title : '',
          approved: body.approved === true,
          startupTimeoutMs:
            typeof body.startupTimeoutMs === 'number' ? body.startupTimeoutMs : undefined,
        });
        break;
      case '/api/project/webapp/stop':
        result = await projectTools.stopWebAppPreview({
          id: typeof body.id === 'string' ? body.id : '',
        });
        break;
      case '/api/project/webapp/stop-all':
        result = await projectTools.stopAllWebAppPreviews();
        break;
      case '/api/project/webapp/status':
        result = projectTools.getWebAppPreviewStatus({
          id: typeof body.id === 'string' ? body.id : '',
        });
        break;
      case '/api/project/webapp/list':
        result = projectTools.listWebAppPreviews();
        break;
      case '/api/project/webapp/console':
        result = projectTools.recordWebAppConsoleEntry({
          id: typeof body.id === 'string' ? body.id : undefined,
          origin: typeof body.origin === 'string' ? body.origin : undefined,
          level: typeof body.level === 'string' ? body.level : 'error',
          message: typeof body.message === 'string' ? body.message : '',
          source: typeof body.source === 'string' ? body.source : undefined,
          line: typeof body.line === 'number' ? body.line : undefined,
          timestamp: typeof body.timestamp === 'number' ? body.timestamp : undefined,
        });
        break;
      case '/api/project/webapp/console-clear':
        result = projectTools.clearWebAppConsoleEntries({
          id: typeof body.id === 'string' ? body.id : '',
        });
        break;
      default:
        sendJson(res, 404, { error: `API route not found: POST ${urlPath}` });
        return;
    }

    if (res.writableEnded || res.destroyed) return;
    if (!result.ok) {
      const lower = String(result.error || '').toLowerCase();
      const status =
        lower.includes('access denied') ||
        lower.includes('escapes') ||
        lower.includes('symlink') ||
        lower.includes('explicit')
          ? 403
          : 400;
      sendJson(res, status, result);
      return;
    }
    sendJson(res, 200, result);
  } catch (err) {
    if (res.writableEnded || res.destroyed) return;
    const status = err instanceof HttpError ? err.statusCode : 500;
    sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}

module.exports = {
  startDesktopServer,
  unloadAllLocalModels,
  stopLocalImageServer: () => localImageRunner.stopImageServer(),
  hasTrackedLocalUsage,
  extractModels,
  isLocalLoopbackEndpoint,
  normalizeLocalEndpoint,
  validateMessages,
};
