import { createRequire } from 'node:module';
import { Router, type Request, type Response } from 'express';

const require = createRequire(import.meta.url);
const projectTools = require('../desktop/projectTools.cjs') as {
  validateProjectRoot: (
    rawRoot: string,
  ) => { ok: true; root: string } | { ok: false; error: string };
  listProjectFiles: (params: {
    rootDir: string;
    subdir?: string;
    maxEntries?: number;
    maxDepth?: number;
  }) => Record<string, unknown>;
  findFilesInProject: (params: {
    rootDir: string;
    pattern: string;
    subdir?: string;
    maxResults?: number;
    includeDirs?: boolean;
  }) => Record<string, unknown>;
  outlineProjectFile: (params: {
    rootDir: string;
    filePath: string;
    maxSymbols?: number;
  }) => Record<string, unknown>;
  readProjectFileLines: (params: {
    rootDir: string;
    filePath: string;
    startLine?: number;
    endLine?: number;
    maxLines?: number;
  }) => Record<string, unknown>;
  readProjectFilesBatch: (params: {
    rootDir: string;
    files: Array<string | { path: string; startLine?: number; endLine?: number }>;
    maxLinesPerFile?: number;
  }) => Record<string, unknown>;
  readProjectFileFull: (params: { rootDir: string; filePath: string }) => Record<string, unknown>;
  searchInProjectFiles: (params: {
    rootDir: string;
    query: string;
    subdir?: string;
    filePattern?: string;
    caseSensitive?: boolean;
    maxMatches?: number;
  }) => Record<string, unknown>;
  writeProjectFile: (params: {
    rootDir: string;
    filePath: string;
    content: string;
    approved: boolean;
  }) => Record<string, unknown>;
  deleteProjectFile: (params: {
    rootDir: string;
    filePath: string;
    approved: boolean;
  }) => Record<string, unknown>;
  createProjectDirectory: (params: {
    rootDir: string;
    dirPath: string;
    moveFiles?: Array<string | { source: string; destination?: string }>;
    overwrite?: boolean;
    approved: boolean;
  }) => Record<string, unknown>;
  moveProjectFile: (params: {
    rootDir: string;
    sourcePath: string;
    destinationPath: string;
    overwrite?: boolean;
    approved: boolean;
  }) => Record<string, unknown>;
  deleteProjectDirectory: (params: {
    rootDir: string;
    dirPath: string;
    recursive?: boolean;
    approved: boolean;
  }) => Record<string, unknown>;
  copyProjectFile: (params: {
    rootDir: string;
    sourcePath: string;
    destinationPath: string;
    overwrite?: boolean;
    approved: boolean;
  }) => Record<string, unknown>;
  editProjectFile: (params: {
    rootDir: string;
    filePath: string;
    oldText?: string;
    newText?: string;
    replaceAll?: boolean;
    edits?: unknown[];
    startLine?: number;
    endLine?: number;
    replacement?: string;
    approved: boolean;
  }) => Record<string, unknown>;
  previewProjectFileDiff: (params: {
    rootDir: string;
    filePath: string;
    mode?: 'write' | 'edit';
    content?: string;
    oldText?: string;
    newText?: string;
    replaceAll?: boolean;
    edits?: unknown[];
    startLine?: number;
    endLine?: number;
    replacement?: string;
  }) => Record<string, unknown>;
  runProjectCheck: (params: {
    command: string;
    rootDir?: string;
    sessionFiles?: Array<{ filename: string; content: string }>;
    approved: boolean;
    timeoutMs?: number;
    maxReturnChars?: number;
    signal?: AbortSignal;
  }) => Promise<Record<string, unknown>>;
  getProjectGitStatus: (params: { rootDir: string; subdir?: string }) => Record<string, unknown>;
  getProjectGitDiff: (params: {
    rootDir: string;
    filePath?: string;
    staged?: boolean;
    maxChars?: number;
  }) => Record<string, unknown>;
  getProjectGitLog: (params: {
    rootDir: string;
    filePath?: string;
    limit?: number;
  }) => Record<string, unknown>;
  inspectProjectMedia: (params: { rootDir: string; filePath: string }) => Record<string, unknown>;
  revertProjectChanges: (params: {
    rootDir: string;
    steps?: number;
    filePath?: string;
    approved: boolean;
  }) => Record<string, unknown>;
  startWebAppPreview: (params: {
    command?: string;
    rootDir?: string;
    sessionFiles?: Array<{ filename: string; content: string }>;
    port?: number;
    entryPath?: string;
    title?: string;
    approved: boolean;
    startupTimeoutMs?: number;
  }) => Promise<Record<string, unknown>>;
  stopWebAppPreview: (params: { id: string }) => Promise<Record<string, unknown>>;
  stopAllWebAppPreviews: () => Promise<Record<string, unknown>>;
  getWebAppPreviewStatus: (params: { id: string }) => Record<string, unknown>;
  listWebAppPreviews: () => Record<string, unknown>;
  recordWebAppConsoleEntry: (params: {
    id?: string;
    origin?: string;
    level?: string;
    message: string;
    source?: string;
    line?: number;
    timestamp?: number;
  }) => Record<string, unknown>;
  clearWebAppConsoleEntries: (params: { id: string }) => Record<string, unknown>;
};

function requireSameOriginJson(req: Request, res: Response): boolean {
  const fetchSite = String(req.headers['sec-fetch-site'] ?? '').trim().toLowerCase();
  if (fetchSite === 'cross-site') {
    res.status(403).json({
      error: 'LowCon privacy boundary: Cross-site requests to local workspace tools are blocked.',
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
          error: 'LowCon privacy boundary: Cross-origin requests to local workspace tools are blocked.',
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

  const contentType = String(req.headers['content-type'] ?? '').trim().toLowerCase();
  if (!contentType.startsWith('application/json')) {
    res.status(415).json({ error: 'Unsupported Content-Type: expected application/json.' });
    return false;
  }
  return true;
}

function getBodyObject(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function statusFromProjectError(errorMsg: string): number {
  const lower = errorMsg.toLowerCase();
  if (lower.includes('access denied') || lower.includes('escapes') || lower.includes('symlink') || lower.includes('explicit')) {
    return 403;
  }
  return 400;
}

export function createProjectToolsRouter(): Router {
  const router = Router();

  router.use((req: Request, res: Response, next) => {
    if (!requireSameOriginJson(req, res)) return;
    next();
  });

  router.post('/validate', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir string is required.' });
      return;
    }
    const result = projectTools.validateProjectRoot(body.rootDir);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/list-files', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir string is required.' });
      return;
    }
    const result = projectTools.listProjectFiles({
      rootDir: body.rootDir,
      subdir: typeof body.subdir === 'string' ? body.subdir : '',
      maxEntries: typeof body.maxEntries === 'number' ? body.maxEntries : undefined,
      maxDepth: typeof body.maxDepth === 'number' ? body.maxDepth : undefined,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/find-files', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string' || typeof body.pattern !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir and pattern strings are required.' });
      return;
    }
    const result = projectTools.findFilesInProject({
      rootDir: body.rootDir,
      pattern: body.pattern,
      subdir: typeof body.subdir === 'string' ? body.subdir : '',
      maxResults: typeof body.maxResults === 'number' ? body.maxResults : undefined,
      includeDirs: body.includeDirs === true,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/read-batch', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string' || !Array.isArray(body.files)) {
      res.status(400).json({ ok: false, error: 'rootDir string and files array are required.' });
      return;
    }
    const result = projectTools.readProjectFilesBatch({
      rootDir: body.rootDir,
      files: body.files as Array<string | { path: string; startLine?: number; endLine?: number }>,
      maxLinesPerFile:
        typeof body.maxLinesPerFile === 'number' ? body.maxLinesPerFile : undefined,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/file-outline', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string' || typeof body.path !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir and path strings are required.' });
      return;
    }
    const result = projectTools.outlineProjectFile({
      rootDir: body.rootDir,
      filePath: body.path,
      maxSymbols: typeof body.maxSymbols === 'number' ? body.maxSymbols : undefined,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/read-lines', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string' || typeof body.path !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir and path strings are required.' });
      return;
    }
    const result = projectTools.readProjectFileLines({
      rootDir: body.rootDir,
      filePath: body.path,
      startLine: typeof body.startLine === 'number' ? body.startLine : 1,
      endLine: typeof body.endLine === 'number' ? body.endLine : undefined,
      maxLines: typeof body.maxLines === 'number' ? body.maxLines : undefined,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/read-file', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string' || typeof body.path !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir and path strings are required.' });
      return;
    }
    const result = projectTools.readProjectFileFull({
      rootDir: body.rootDir,
      filePath: body.path,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/search', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string' || typeof body.query !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir and query strings are required.' });
      return;
    }
    const result = projectTools.searchInProjectFiles({
      rootDir: body.rootDir,
      query: body.query,
      subdir: typeof body.subdir === 'string' ? body.subdir : '',
      filePattern: typeof body.filePattern === 'string' ? body.filePattern : '',
      caseSensitive: body.caseSensitive === true,
      maxMatches: typeof body.maxMatches === 'number' ? body.maxMatches : undefined,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/write-file', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (
      !body ||
      typeof body.rootDir !== 'string' ||
      typeof body.path !== 'string' ||
      typeof body.content !== 'string'
    ) {
      res.status(400).json({ ok: false, error: 'rootDir, path, and content strings are required.' });
      return;
    }
    const result = projectTools.writeProjectFile({
      rootDir: body.rootDir,
      filePath: body.path,
      content: body.content,
      approved: body.approved === true,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/delete-file', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string' || typeof body.path !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir and path strings are required.' });
      return;
    }
    const result = projectTools.deleteProjectFile({
      rootDir: body.rootDir,
      filePath: body.path,
      approved: body.approved === true,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/create-directory', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string' || typeof body.path !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir and path strings are required.' });
      return;
    }
    const result = projectTools.createProjectDirectory({
      rootDir: body.rootDir,
      dirPath: body.path,
      moveFiles: Array.isArray(body.moveFiles) ? body.moveFiles : undefined,
      overwrite: body.overwrite === true,
      approved: body.approved === true,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/move-file', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (
      !body ||
      typeof body.rootDir !== 'string' ||
      typeof body.source !== 'string' ||
      typeof body.destination !== 'string'
    ) {
      res.status(400).json({
        ok: false,
        error: 'rootDir, source, and destination strings are required.',
      });
      return;
    }
    const result = projectTools.moveProjectFile({
      rootDir: body.rootDir,
      sourcePath: body.source,
      destinationPath: body.destination,
      overwrite: body.overwrite === true,
      approved: body.approved === true,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/delete-directory', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string' || typeof body.path !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir and path strings are required.' });
      return;
    }
    const result = projectTools.deleteProjectDirectory({
      rootDir: body.rootDir,
      dirPath: body.path,
      recursive: body.recursive === true,
      approved: body.approved === true,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/copy-file', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (
      !body ||
      typeof body.rootDir !== 'string' ||
      typeof body.source !== 'string' ||
      typeof body.destination !== 'string'
    ) {
      res.status(400).json({
        ok: false,
        error: 'rootDir, source, and destination strings are required.',
      });
      return;
    }
    const result = projectTools.copyProjectFile({
      rootDir: body.rootDir,
      sourcePath: body.source,
      destinationPath: body.destination,
      overwrite: body.overwrite === true,
      approved: body.approved === true,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/edit-file', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string' || typeof body.path !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir and path strings are required.' });
      return;
    }
    const result = projectTools.editProjectFile({
      rootDir: body.rootDir,
      filePath: body.path,
      oldText: typeof body.oldText === 'string' ? body.oldText : undefined,
      newText: typeof body.newText === 'string' ? body.newText : undefined,
      replaceAll: body.replaceAll === true,
      edits: Array.isArray(body.edits) ? body.edits : undefined,
      startLine: typeof body.startLine === 'number' ? body.startLine : undefined,
      endLine: typeof body.endLine === 'number' ? body.endLine : undefined,
      replacement: typeof body.replacement === 'string' ? body.replacement : undefined,
      approved: body.approved === true,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/preview-diff', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string' || typeof body.path !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir and path strings are required.' });
      return;
    }
    const result = projectTools.previewProjectFileDiff({
      rootDir: body.rootDir,
      filePath: body.path,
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
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/run-check', async (req: Request, res: Response) => {
    try {
      const body = getBodyObject(req.body);
      if (!body || typeof body.command !== 'string') {
        res.status(400).json({ ok: false, error: 'command string is required.' });
        return;
      }
      const sessionFiles = Array.isArray(body.sessionFiles)
        ? body.sessionFiles.filter(
            (f): f is { filename: string; content: string } =>
              Boolean(f) &&
              typeof f === 'object' &&
              typeof (f as { filename?: unknown }).filename === 'string' &&
              typeof (f as { content?: unknown }).content === 'string',
          )
        : [];

      const abortController = new AbortController();
      const handleClientDisconnect = () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };
      res.on('close', handleClientDisconnect);

      let result: Record<string, unknown>;
      try {
        result = await projectTools.runProjectCheck({
          command: body.command,
          rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
          sessionFiles,
          approved: body.approved === true,
          timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
          maxReturnChars:
            typeof body.maxReturnChars === 'number' ? body.maxReturnChars : undefined,
          signal: abortController.signal,
        });
      } finally {
        res.off('close', handleClientDisconnect);
      }

      if (res.writableEnded || res.destroyed) return;
      if (!result.ok) {
        res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
        return;
      }
      res.status(200).json(result);
    } catch (err) {
      if (res.writableEnded || res.destroyed) return;
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/git-status', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir string is required.' });
      return;
    }
    const result = projectTools.getProjectGitStatus({
      rootDir: body.rootDir,
      subdir: typeof body.subdir === 'string' ? body.subdir : '',
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/git-diff', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir string is required.' });
      return;
    }
    const result = projectTools.getProjectGitDiff({
      rootDir: body.rootDir,
      filePath: typeof body.path === 'string' ? body.path : '',
      staged: body.staged === true,
      maxChars: typeof body.maxChars === 'number' ? body.maxChars : undefined,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/git-log', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir string is required.' });
      return;
    }
    const result = projectTools.getProjectGitLog({
      rootDir: body.rootDir,
      filePath: typeof body.path === 'string' ? body.path : '',
      limit: typeof body.limit === 'number' ? body.limit : undefined,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/inspect-media', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string' || typeof body.path !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir and path strings are required.' });
      return;
    }
    const result = projectTools.inspectProjectMedia({
      rootDir: body.rootDir,
      filePath: body.path,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/revert-changes', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.rootDir !== 'string') {
      res.status(400).json({ ok: false, error: 'rootDir string is required.' });
      return;
    }
    const result = projectTools.revertProjectChanges({
      rootDir: body.rootDir,
      steps: typeof body.steps === 'number' ? body.steps : undefined,
      filePath: typeof body.path === 'string' ? body.path : '',
      approved: body.approved === true,
    });
    if (!result.ok) {
      res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
      return;
    }
    res.status(200).json(result);
  });

  router.post('/webapp/start', async (req: Request, res: Response) => {
    try {
      const body = getBodyObject(req.body);
      if (!body) {
        res.status(400).json({ ok: false, error: 'Request JSON object is required.' });
        return;
      }
      const sessionFiles = Array.isArray(body.sessionFiles)
        ? body.sessionFiles.filter(
            (f): f is { filename: string; content: string } =>
              Boolean(f) &&
              typeof f === 'object' &&
              typeof (f as { filename?: unknown }).filename === 'string' &&
              typeof (f as { content?: unknown }).content === 'string',
          )
        : [];
      const result = await projectTools.startWebAppPreview({
        command: typeof body.command === 'string' ? body.command : '',
        rootDir: typeof body.rootDir === 'string' ? body.rootDir : '',
        sessionFiles,
        port: typeof body.port === 'number' ? body.port : undefined,
        entryPath: typeof body.entryPath === 'string' ? body.entryPath : '/',
        title: typeof body.title === 'string' ? body.title : '',
        approved: body.approved === true,
        startupTimeoutMs:
          typeof body.startupTimeoutMs === 'number' ? body.startupTimeoutMs : undefined,
      });
      if (!result.ok) {
        res.status(statusFromProjectError(String(result.error ?? ''))).json(result);
        return;
      }
      res.status(200).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/webapp/stop', async (req: Request, res: Response) => {
    try {
      const body = getBodyObject(req.body);
      if (!body || typeof body.id !== 'string') {
        res.status(400).json({ ok: false, error: 'id string is required.' });
        return;
      }
      const result = await projectTools.stopWebAppPreview({ id: body.id });
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/webapp/stop-all', async (_req: Request, res: Response) => {
    try {
      const result = await projectTools.stopAllWebAppPreviews();
      res.status(200).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/webapp/status', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.id !== 'string') {
      res.status(400).json({ ok: false, error: 'id string is required.' });
      return;
    }
    const result = projectTools.getWebAppPreviewStatus({ id: body.id });
    res.status(result.ok ? 200 : 404).json(result);
  });

  router.post('/webapp/list', (_req: Request, res: Response) => {
    res.status(200).json(projectTools.listWebAppPreviews());
  });

  router.post('/webapp/console', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.message !== 'string') {
      res.status(400).json({ ok: false, error: 'message string is required.' });
      return;
    }
    const result = projectTools.recordWebAppConsoleEntry({
      id: typeof body.id === 'string' ? body.id : undefined,
      origin: typeof body.origin === 'string' ? body.origin : undefined,
      level: typeof body.level === 'string' ? body.level : 'error',
      message: body.message,
      source: typeof body.source === 'string' ? body.source : undefined,
      line: typeof body.line === 'number' ? body.line : undefined,
      timestamp: typeof body.timestamp === 'number' ? body.timestamp : undefined,
    });
    res.status(result.ok ? 200 : 404).json(result);
  });

  router.post('/webapp/console-clear', (req: Request, res: Response) => {
    const body = getBodyObject(req.body);
    if (!body || typeof body.id !== 'string') {
      res.status(400).json({ ok: false, error: 'id string is required.' });
      return;
    }
    const result = projectTools.clearWebAppConsoleEntries({ id: body.id });
    res.status(result.ok ? 200 : 404).json(result);
  });

  return router;
}
