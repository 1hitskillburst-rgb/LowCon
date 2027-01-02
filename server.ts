import express from 'express';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createLocalGgufRouter,
  createLocalImageRouter,
  createLocalLlmProxyRouter,
  stopLocalImageServer,
  unloadAllLocalModels,
} from './server/localLlmProxy.ts';
import { createProjectToolsRouter } from './server/projectToolsRouter.ts';

const require = createRequire(import.meta.url);
const workspaceSync = require('./desktop/workspaceSync.cjs') as {
  sanitizeAccountId: (raw?: unknown) => string;
  readAccountsRegistry: () => {
    version: number;
    activeAccountId: string;
    accounts: Array<{ id: string; label: string; isTest: boolean; createdAt: number }>;
  };
  selectActiveAccount: (accountId: unknown) => {
    ok: boolean;
    activeAccountId?: string;
    accounts?: Array<{ id: string; label: string; isTest: boolean; createdAt: number }>;
    error?: string;
  };
  createWorkspaceAccount: (input: { label?: unknown; isTest?: boolean }) => {
    ok: boolean;
    account?: { id: string; label: string; isTest: boolean; createdAt: number };
    activeAccountId?: string;
    accounts?: Array<{ id: string; label: string; isTest: boolean; createdAt: number }>;
    error?: string;
  };
  resetAccountSyncState: (accountId: unknown) => {
    ok: boolean;
    accountId?: string;
    error?: string;
  };
  readWorkspaceSyncState: (overrideDir?: string, accountId?: string) => {
    version: number;
    mode: 'unsealed' | 'sealed';
    updatedAt: number;
    payload: string;
  } | null;
  writeWorkspaceSyncState: (
    envelope: unknown,
    overrideDir?: string,
    accountId?: string,
  ) => {
    ok: boolean;
    state?: unknown;
    error?: string;
  };
};
const systemMetrics = require('./desktop/systemMetrics.cjs') as {
  collectSystemMetrics: () => Promise<unknown>;
};
const projectTools = require('./desktop/projectTools.cjs') as {
  stopAllWebAppPreviews: () => Promise<unknown>;
};
const voiceTranscribe = require('./desktop/voiceTranscribe.cjs') as {
  MAX_VOICE_WAV_BYTES: number;
  isValidWavBuffer: (buf: Buffer) => boolean;
  getVoiceEngineStatus: (options?: {
    homeDir?: string;
    whisperCliPath?: string;
    whisperModelPath?: string;
    selectedLocalModel?: string;
  }) => {
    available: boolean;
    hasWhisper: boolean;
    engines: string[];
    preferredEngine: string | null;
    selectedModelId: string | null;
    selectedModelLabel: string | null;
    cliPath: string | null;
    cliValid: boolean;
    cliError: string | null;
    modelError: string | null;
    models: Array<{
      id: string;
      label: string;
      engine: 'whisper-cli' | 'faster-whisper' | 'whisper-python';
      path: string;
      sizeBytes: number;
      ready: boolean;
      custom?: boolean;
    }>;
    cacheDir: string;
    platform: string;
  };
  transcribeWavBuffer: (
    wavBuffer: Buffer,
    options?: {
      language?: string;
      timeoutMs?: number;
      whisperCliPath?: string;
      whisperModelPath?: string;
      selectedLocalModel?: string;
      whisperOnly?: boolean;
      partial?: boolean;
      signal?: AbortSignal;
    },
  ) => Promise<{ ok: boolean; aborted?: boolean; text?: string; engine?: string; modelLabel?: string; error?: string }>;
};
const webSearch = require('./desktop/webSearch.cjs') as {
  performWebSearch: (params?: {
    enabled?: boolean;
    query?: string;
    maxResults?: number;
    provider?: string;
    searxngEndpoint?: string;
    bypassCache?: boolean;
  }) => Promise<Record<string, unknown>>;
  fetchWebpage: (params?: {
    enabled?: boolean;
    url?: string;
    maxChars?: number;
    bypassCache?: boolean;
  }) => Promise<Record<string, unknown>>;
  clearWebSearchCache: () => void;
};

function validateProxyRequestOrigin(
  req: express.Request,
  res: express.Response,
  options?: { allowAudioWav?: boolean; allowTextPlain?: boolean },
): boolean {
  const fetchSite = String(req.headers['sec-fetch-site'] ?? '').trim().toLowerCase();
  if (fetchSite === 'cross-site') {
    res.status(403).json({
      error: 'LowCon privacy boundary: Cross-site requests to local API are blocked.',
    });
    return false;
  }

  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && originHeader.trim()) {
    const hostHeader = String(req.headers.host ?? '').trim().toLowerCase();
    try {
      const parsedOrigin = new URL(originHeader);
      if (!hostHeader || parsedOrigin.host.toLowerCase() !== hostHeader) {
        res.status(403).json({
          error: 'LowCon privacy boundary: Cross-origin requests to local API are blocked.',
        });
        return false;
      }
    } catch {
      res.status(403).json({
        error: 'LowCon privacy boundary: Invalid request Origin header rejected.',
      });
      return false;
    }
  }

  if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'PATCH') {
    return true;
  }

  const contentType = String(req.headers['content-type'] ?? '').trim().toLowerCase();
  const isJson = contentType.startsWith('application/json');
  const isTextPlain =
    Boolean(options?.allowTextPlain) && contentType.startsWith('text/plain');
  const isWav =
    Boolean(options?.allowAudioWav) &&
    (contentType.startsWith('audio/wav') ||
      contentType.startsWith('audio/wave') ||
      contentType.startsWith('audio/x-wav') ||
      contentType.startsWith('application/octet-stream'));
  if (!isJson && !isTextPlain && !isWav) {
    res.status(415).json({
      error: options?.allowAudioWav
        ? 'Unsupported Content-Type: expected audio/wav or application/json.'
        : options?.allowTextPlain
          ? 'Unsupported Content-Type: expected application/json or text/plain.'
          : 'Unsupported Content-Type: expected application/json.',
    });
    return false;
  }

  return true;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '127.0.0.1';
const IS_PROD = process.env.NODE_ENV === 'production';

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'LowCon' });
  });

  app.get('/api/system/metrics', async (req, res) => {
    if (!validateProxyRequestOrigin(req, res)) return;
    try {
      const metrics = await systemMetrics.collectSystemMetrics();
      res.json({ ok: true, metrics });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get('/api/accounts', (req, res) => {
    if (!validateProxyRequestOrigin(req, res)) return;
    res.json({ ok: true, ...workspaceSync.readAccountsRegistry() });
  });

  app.post('/api/accounts/select', (req, res) => {
    if (!validateProxyRequestOrigin(req, res)) return;
    const result = workspaceSync.selectActiveAccount(req.body?.accountId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/accounts/create', (req, res) => {
    if (!validateProxyRequestOrigin(req, res)) return;
    const result = workspaceSync.createWorkspaceAccount({
      label: req.body?.label,
      isTest: req.body?.isTest === true,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/accounts/reset', (req, res) => {
    if (!validateProxyRequestOrigin(req, res)) return;
    const result = workspaceSync.resetAccountSyncState(req.body?.accountId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/workspace/sync', (req, res) => {
    if (!validateProxyRequestOrigin(req, res)) return;
    const accountId = workspaceSync.sanitizeAccountId(req.query.account);
    res.json({
      ok: true,
      accountId,
      state: workspaceSync.readWorkspaceSyncState(undefined, accountId),
    });
  });

  const handlePutWorkspaceSync = (req: express.Request, res: express.Response) => {
    const accountId = workspaceSync.sanitizeAccountId(req.query.account);
    const result = workspaceSync.writeWorkspaceSyncState(req.body, undefined, accountId);
    res.status(result.ok ? 200 : 400).json(result);
  };
  app.put('/api/workspace/sync', (req, res) => {
    if (!validateProxyRequestOrigin(req, res)) return;
    handlePutWorkspaceSync(req, res);
  });
  app.post(
    '/api/workspace/sync',
    (req, res, next) => {
      if (!validateProxyRequestOrigin(req, res, { allowTextPlain: true })) return;
      next();
    },
    express.text({ type: 'text/plain', limit: '16mb' }),
    (req, res, next) => {
      if (typeof req.body === 'string') {
        const trimmed = req.body.trim();
        if (!trimmed) {
          req.body = {};
        } else {
          try {
            req.body = JSON.parse(trimmed);
          } catch {
            res.status(400).json({ error: 'Malformed JSON request body.' });
            return;
          }
        }
      }
      next();
    },
    handlePutWorkspaceSync,
  );

  app.use('/api/local-llm', createLocalLlmProxyRouter());
  app.use('/api/local-gguf', createLocalGgufRouter());
  app.use('/api/local-image', createLocalImageRouter());
  app.use('/api/project', createProjectToolsRouter());

  app.get('/api/voice/status', (req, res) => {
    if (!validateProxyRequestOrigin(req, res)) return;
    const whisperCliPath =
      typeof req.query.cliPath === 'string' ? req.query.cliPath : undefined;
    const whisperModelPath =
      typeof req.query.modelPath === 'string' ? req.query.modelPath : undefined;
    const selectedLocalModel =
      typeof req.query.selectedModel === 'string' ? req.query.selectedModel : undefined;
    res.json({
      ok: true,
      ...voiceTranscribe.getVoiceEngineStatus({
        whisperCliPath,
        whisperModelPath,
        selectedLocalModel,
      }),
    });
  });

  app.post(
    '/api/voice/transcribe',
    (req, res, next) => {
      if (!validateProxyRequestOrigin(req, res, { allowAudioWav: true })) return;
      next();
    },
    express.raw({
      type: ['audio/wav', 'audio/wave', 'audio/x-wav', 'application/octet-stream'],
      limit: '20mb',
    }),
    async (req, res) => {
      const controller = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) {
          controller.abort();
        }
      };
      res.on('close', onClose);
      try {
        let wavBuffer: Buffer | null = null;
        let language =
          typeof req.query.lang === 'string'
            ? req.query.lang
            : typeof req.headers['x-voice-language'] === 'string'
              ? req.headers['x-voice-language']
              : '';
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
          req.headers['x-voice-whisper-only'] === '1' || req.query.whisperOnly === '1';
        const partial =
          req.headers['x-voice-partial'] === '1' || req.query.partial === '1';

        if (Buffer.isBuffer(req.body)) {
          wavBuffer = req.body;
        } else if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
          const payload = req.body as { wavBase64?: unknown; language?: unknown };
          if (typeof payload.language === 'string' && !language) {
            language = payload.language;
          }
          if (typeof payload.wavBase64 === 'string' && payload.wavBase64.trim()) {
            wavBuffer = Buffer.from(payload.wavBase64.trim(), 'base64');
          }
        }

        if (!wavBuffer || wavBuffer.length === 0) {
          res.status(400).json({ ok: false, error: 'Missing WAV audio payload.' });
          return;
        }
        if (wavBuffer.length > voiceTranscribe.MAX_VOICE_WAV_BYTES) {
          res.status(413).json({ ok: false, error: 'Audio recording exceeds the 20MB limit.' });
          return;
        }
        if (!voiceTranscribe.isValidWavBuffer(wavBuffer)) {
          res.status(400).json({ ok: false, error: 'Invalid audio format: expected RIFF/WAVE PCM.' });
          return;
        }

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
          res.status(500).json({ ok: false, error: result.error || 'Offline transcription failed.' });
          return;
        }
        res.json({
          ok: true,
          text: result.text ?? '',
          engine: result.engine,
          modelLabel: result.modelLabel,
        });
      } catch (err) {
        if (!res.headersSent && !res.destroyed) {
          res.status(500).json({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } finally {
        res.off('close', onClose);
      }
    },
  );

  app.post('/api/web/search', async (req, res) => {
    if (!validateProxyRequestOrigin(req, res)) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      enabled?: unknown;
      query?: unknown;
      maxResults?: unknown;
      provider?: unknown;
      searxngEndpoint?: unknown;
      bypassCache?: unknown;
    };
    if (body.enabled !== true) {
      res.status(403).json({
        ok: false,
        disabled: true,
        error: 'Web search is disabled in Settings → Files & Tools.',
        results: [],
      });
      return;
    }
    try {
      const result = await webSearch.performWebSearch({
        enabled: true,
        query: typeof body.query === 'string' ? body.query : '',
        maxResults: typeof body.maxResults === 'number' ? body.maxResults : undefined,
        provider: typeof body.provider === 'string' ? body.provider : 'duckduckgo',
        searxngEndpoint: typeof body.searxngEndpoint === 'string' ? body.searxngEndpoint : '',
        bypassCache: body.bypassCache === true,
      });
      res.status(result.ok ? 200 : 502).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        results: [],
      });
    }
  });

  app.post('/api/web/fetch', async (req, res) => {
    if (!validateProxyRequestOrigin(req, res)) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      enabled?: unknown;
      url?: unknown;
      maxChars?: unknown;
      bypassCache?: unknown;
    };
    if (body.enabled !== true) {
      res.status(403).json({
        ok: false,
        disabled: true,
        error: 'Web search is disabled in Settings → Files & Tools.',
      });
      return;
    }
    try {
      const result = await webSearch.fetchWebpage({
        enabled: true,
        url: typeof body.url === 'string' ? body.url : '',
        maxChars: typeof body.maxChars === 'number' ? body.maxChars : undefined,
        bypassCache: body.bypassCache === true,
      });
      res.status(result.ok ? 200 : result.blockedByBotCheck ? 429 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/web/clear-cache', (req, res) => {
    if (!validateProxyRequestOrigin(req, res)) return;
    webSearch.clearWebSearchCache();
    res.json({ ok: true });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const bodyErr = err as { type?: string; status?: number; statusCode?: number; message?: string } | null;
    if (bodyErr?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    if (bodyErr?.type === 'entity.too.large' || bodyErr?.status === 413 || bodyErr?.statusCode === 413) {
      const limitLabel = req.path === '/api/voice/transcribe' ? '20MB' : '16MB';
      res.status(413).json({ error: `Request body exceeds the ${limitLabel} limit.` });
      return;
    }
    if (req.path.startsWith('/api/')) {
      const status = typeof bodyErr?.status === 'number' ? bodyErr.status : 500;
      res.status(status).json({ error: bodyErr?.message || 'Internal server error.' });
      return;
    }
    next(err);
  });

  return app;
}

async function startServer() {
  const app = createApiApp();

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtml)) {
      throw new Error(`Production build not found at ${distDir}. Run "npm run build" first.`);
    }
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api/')) {
        res.sendFile(indexHtml);
        return;
      }
      next();
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`LowCon listening on http://${HOST}:${PORT} (${IS_PROD ? 'production' : 'dev'})`);
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const timeout = new Promise((resolve) => setTimeout(resolve, 2000));
    Promise.race([
      Promise.all([
        unloadAllLocalModels().catch(() => {}),
        stopLocalImageServer().catch(() => {}),
        projectTools.stopAllWebAppPreviews().catch(() => {}),
      ]),
      timeout,
    ]).finally(() => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 500).unref();
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

function isDirectEntry(): boolean {
  if (!process.argv[1]) return false;
  const entry = path.resolve(process.argv[1]);
  const self = fileURLToPath(import.meta.url);
  return process.platform === 'win32'
    ? entry.toLowerCase() === self.toLowerCase()
    : entry === self;
}

if (isDirectEntry()) {
  startServer().catch((err) => {
    console.error('Failed to start LowCon server:', err);
    process.exit(1);
  });
}
