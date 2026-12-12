import express from 'express';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createLocalGgufRouter,
  createLocalLlmProxyRouter,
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'LowCon' });
  });

  app.get('/api/system/metrics', async (_req, res) => {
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

  app.get('/api/accounts', (_req, res) => {
    res.json({ ok: true, ...workspaceSync.readAccountsRegistry() });
  });

  app.post('/api/accounts/select', (req, res) => {
    const result = workspaceSync.selectActiveAccount(req.body?.accountId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/accounts/create', (req, res) => {
    const result = workspaceSync.createWorkspaceAccount({
      label: req.body?.label,
      isTest: req.body?.isTest === true,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/accounts/reset', (req, res) => {
    const result = workspaceSync.resetAccountSyncState(req.body?.accountId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/workspace/sync', (req, res) => {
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
  app.put('/api/workspace/sync', handlePutWorkspaceSync);
  app.post(
    '/api/workspace/sync',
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
  app.use('/api/project', createProjectToolsRouter());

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
      res.status(413).json({ error: 'Request body exceeds the 16MB limit.' });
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
    Promise.race([unloadAllLocalModels().catch(() => {}), timeout]).finally(() => {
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
