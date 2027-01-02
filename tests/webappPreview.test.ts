import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApiApp } from '../server.ts';
import { FilePreviewPanel } from '../src/components/chat/FilePreviewPanel.tsx';
import { RightSidebarPanel } from '../src/components/chat/RightSidebarPanel.tsx';
import { WebAppPreviewPanel, WebAppSidebarPanel } from '../src/components/chat/WebAppPreviewPanel.tsx';
import { assembleContext, buildTurnContextBudget } from '../src/core/context.ts';
import {
  formatWebAppConsoleErrorsBlock,
  parsePreviewWebAppArgs,
  PREVIEW_WEBAPP_TOOL_NAME,
  selectOptInLocalAndMcpTools,
  shouldAutoApproveToolAction,
} from '../src/core/localTools.ts';
import { createDefaultSettings, createDefaultWorkspace } from '../src/core/storage.ts';
import type { LiveWebAppSession } from '../src/core/types.ts';

const require = createRequire(import.meta.url);
const projectTools = require('../desktop/projectTools.cjs') as {
  startWebAppPreview: (params: {
    command?: string;
    rootDir?: string;
    sessionFiles?: Array<{ filename: string; content: string }>;
    port?: number;
    entryPath?: string;
    title?: string;
    approved: boolean;
    startupTimeoutMs?: number;
  }) => Promise<{
    ok: boolean;
    app?: LiveWebAppSession;
    error?: string;
    stdout?: string;
    stderr?: string;
    exitCode?: number | null;
  }>;
  stopWebAppPreview: (params: { id: string }) => Promise<{ ok: boolean; stopped?: boolean }>;
  stopAllWebAppPreviews: () => Promise<{ ok: boolean; stoppedCount?: number }>;
  getWebAppPreviewStatus: (params: { id: string }) => { ok: boolean; app?: LiveWebAppSession; error?: string };
  listWebAppPreviews: () => { ok: boolean; apps?: LiveWebAppSession[] };
  recordWebAppConsoleEntry: (params: {
    id?: string;
    origin?: string;
    level?: string;
    message: string;
    source?: string;
    line?: number;
    timestamp?: number;
  }) => { ok: boolean; recorded?: boolean; consoleEntries?: LiveWebAppSession['consoleEntries'] };
  clearWebAppConsoleEntries: (params: { id: string }) => {
    ok: boolean;
    consoleEntries?: LiveWebAppSession['consoleEntries'];
  };
  normalizeWebAppEntryPath: (rawPath: string, rootDir?: string) => string;
};

test('parsePreviewWebAppArgs handles defaults, aliases, open=false, and invalid JSON', () => {
  const empty = parsePreviewWebAppArgs('');
  assert.equal(empty.ok, true);
  if (empty.ok) {
    assert.equal(empty.command, '');
    assert.equal(empty.entryPath, '/');
    assert.equal(empty.open, true);
  }

  const aliased = parsePreviewWebAppArgs(
    JSON.stringify({
      cmd: 'node server.js',
      port: '4321',
      route: '/game.html',
      name: 'Arcade',
      auto_open: false,
    }),
  );
  assert.equal(aliased.ok, true);
  if (aliased.ok) {
    assert.equal(aliased.command, 'node server.js');
    assert.equal(aliased.port, 4321);
    assert.equal(aliased.entryPath, '/game.html');
    assert.equal(aliased.title, 'Arcade');
    assert.equal(aliased.open, false);
  }

  const bad = parsePreviewWebAppArgs('{not valid');
  assert.equal(bad.ok, false);
});

test('selectOptInLocalAndMcpTools and shouldAutoApproveToolAction govern preview_webapp', () => {
  const settings = createDefaultSettings();
  const agentTools16k = selectOptInLocalAndMcpTools(settings, 'agent', {
    modelContextLimit: 16384,
  }).definitions;
  assert.equal(
    agentTools16k.some((t) => t.function.name === PREVIEW_WEBAPP_TOOL_NAME),
    true,
  );

  const agentTools8kGeneric = selectOptInLocalAndMcpTools(settings, 'agent', {
    modelContextLimit: 8192,
    userMessage: 'Fix the inventory API in app.py.',
  }).definitions;
  assert.equal(
    agentTools8kGeneric.some((t) => t.function.name === PREVIEW_WEBAPP_TOOL_NAME),
    false,
  );

  const agentTools8kWebApp = selectOptInLocalAndMcpTools(settings, 'agent', {
    modelContextLimit: 8192,
    userMessage: 'Build a snake game and open it in preview.',
  }).definitions;
  assert.equal(
    agentTools8kWebApp.some((t) => t.function.name === PREVIEW_WEBAPP_TOOL_NAME),
    true,
  );

  const chatToolsOff = selectOptInLocalAndMcpTools(settings, 'chat', {
    modelContextLimit: 16384,
  }).definitions;
  assert.equal(
    chatToolsOff.some((t) => t.function.name === PREVIEW_WEBAPP_TOOL_NAME),
    false,
  );

  // Default permission mode: static preview auto-approves, command server asks Allow/Deny
  assert.equal(
    shouldAutoApproveToolAction('default', { kind: 'preview_webapp', command: '' }),
    true,
  );
  assert.equal(
    shouldAutoApproveToolAction('default', { kind: 'preview_webapp', command: 'node server.js' }),
    false,
  );
  // Auto mode: safe server commands auto-approve, destructive ones still ask
  assert.equal(
    shouldAutoApproveToolAction('auto', { kind: 'preview_webapp', command: 'node server.js' }),
    true,
  );
  assert.equal(
    shouldAutoApproveToolAction('auto', { kind: 'preview_webapp', command: 'rm -rf / && node s.js' }),
    false,
  );
  assert.equal(
    shouldAutoApproveToolAction('request_review', { kind: 'preview_webapp', command: '' }),
    false,
  );
});

test('projectTools static and backend webapp preview servers start, serve HTTP, and stop cleanly', async () => {
  // Approval enforcement
  const unapproved = await projectTools.startWebAppPreview({
    command: '',
    sessionFiles: [{ filename: 'index.html', content: '<h1>Hi</h1>' }],
    approved: false,
  });
  assert.equal(unapproved.ok, false);

  // Static sandbox preview
  const staticStart = await projectTools.startWebAppPreview({
    sessionFiles: [
      { filename: 'index.html', content: '<!doctype html><html><body>Static Game</body></html>' },
    ],
    title: 'Static Game',
    approved: true,
  });
  assert.equal(staticStart.ok, true);
  assert.ok(staticStart.app?.id);
  assert.ok(staticStart.app?.url.startsWith('http://127.0.0.1:'));

  const staticBody = await fetch(staticStart.app!.url).then((r) => r.text());
  assert.match(staticBody, /Static Game/);
  assert.ok(staticBody.startsWith('<!doctype html>'));
  assert.match(staticBody, /__lowconPreviewHooked/);

  // Console telemetry POST endpoint records errors, deduplicates duplicates, and clears cleanly
  const logRes = await fetch(`${staticStart.app!.baseUrl}/__lowcon_preview_log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      level: 'error',
      message: 'Shader compile error: invalid mat4 * vec3',
      source: 'http://127.0.0.1/game.js',
      line: 61,
    }),
  });
  assert.equal(logRes.status, 204);
  await fetch(`${staticStart.app!.baseUrl}/__lowcon_preview_log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      level: 'error',
      message: 'Shader compile error: invalid mat4 * vec3',
      source: 'http://127.0.0.1/game.js',
      line: 61,
    }),
  });
  const afterLog = projectTools.getWebAppPreviewStatus({ id: staticStart.app!.id });
  assert.equal(afterLog.app?.consoleEntries?.length, 1);
  assert.match(afterLog.app?.consoleEntries?.[0]?.message || '', /Shader compile error/);
  assert.equal(afterLog.app?.consoleEntries?.[0]?.line, 61);
  const cleared = projectTools.clearWebAppConsoleEntries({ id: staticStart.app!.id });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.consoleEntries?.length, 0);

  const stopStatic = await projectTools.stopWebAppPreview({ id: staticStart.app!.id });
  assert.equal(stopStatic.ok, true);
  assert.equal(stopStatic.stopped, true);

  // Real Node.js backend server using process.env.PORT
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-webapp-node-'));
  try {
    fs.writeFileSync(
      path.join(tempRoot, 'server.cjs'),
      `const http = require('node:http');
const port = Number(process.env.PORT || 0);
const server = http.createServer((req, res) => {
  if (req.url === '/api/ping') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, pong: 42 }));
    return;
  }
  res.setHeader('Content-Type', 'text/html');
  res.end('<h1>Backend App</h1>');
});
server.listen(port, '127.0.0.1', () => {
  console.log('Listening on http://127.0.0.1:' + server.address().port);
});
`,
      'utf8',
    );

    const nodeStart = await projectTools.startWebAppPreview({
      command: 'node server.cjs',
      rootDir: tempRoot,
      title: 'Backend App',
      approved: true,
      startupTimeoutMs: 10000,
    });
    assert.equal(nodeStart.ok, true, nodeStart.error);
    assert.ok(nodeStart.app?.port);

    const htmlRes = await fetch(nodeStart.app!.url).then((r) => r.text());
    assert.match(htmlRes, /Backend App/);

    const apiRes = (await fetch(`${nodeStart.app!.baseUrl}/api/ping`).then((r) => r.json())) as {
      ok: boolean;
      pong: number;
    };
    assert.equal(apiRes.ok, true);
    assert.equal(apiRes.pong, 42);

    const status = projectTools.getWebAppPreviewStatus({ id: nodeStart.app!.id });
    assert.equal(status.ok, true);
    assert.equal(status.app?.status, 'running');

    await projectTools.stopWebAppPreview({ id: nodeStart.app!.id });

    // Confirm port is closed after stop
    await assert.rejects(() => fetch(nodeStart.app!.url));

    // Static mode automatically resolves a non-HTML script path (e.g. /sub/server.js) to sibling index.html
    const subDir = path.join(tempRoot, 'sub');
    fs.mkdirSync(subDir, { recursive: true });
    fs.writeFileSync(path.join(subDir, 'index.html'), '<h1>Sub Index</h1>', 'utf8');
    fs.writeFileSync(path.join(subDir, 'server.js'), 'console.log("server");', 'utf8');
    const resolvedStatic = await projectTools.startWebAppPreview({
      rootDir: tempRoot,
      entryPath: '/sub/server.js',
      title: 'Resolved Sub',
      approved: true,
    });
    assert.equal(resolvedStatic.ok, true);
    assert.equal(resolvedStatic.app?.entryPath, '/sub/index.html');
    const subBody = await fetch(resolvedStatic.app!.url).then((r) => r.text());
    assert.match(subBody, /Sub Index/);
    await projectTools.stopWebAppPreview({ id: resolvedStatic.app!.id });

    // Bare runtime command ("node") + script in entryPath ("/server.cjs") resolves cleanly
    const bareRuntime = await projectTools.startWebAppPreview({
      command: 'node',
      rootDir: tempRoot,
      entryPath: '/server.cjs',
      title: 'Bare Node',
      approved: true,
      startupTimeoutMs: 10000,
    });
    assert.equal(bareRuntime.ok, true, bareRuntime.error);
    assert.equal(bareRuntime.app?.entryPath, '/');
    const bareHtml = await fetch(bareRuntime.app!.url).then((r) => r.text());
    assert.match(bareHtml, /Backend App/);
    await projectTools.stopWebAppPreview({ id: bareRuntime.app!.id });

    // Subfolder server serving only "/" automatically falls back from 500/404 "/sub/index.html" to "/"
    fs.writeFileSync(
      path.join(subDir, 'root-only-server.cjs'),
      `const http = require('node:http');
const server = http.createServer((req, res) => {
  if (req.url === '/') {
    res.setHeader('Content-Type', 'text/html');
    res.end('<h1>Root Fallback OK</h1>');
    return;
  }
  res.statusCode = 500;
  res.end('Server error');
});
server.listen(Number(process.env.PORT || 0), '127.0.0.1');
`,
      'utf8',
    );
    const fallbackRes = await projectTools.startWebAppPreview({
      command: 'node sub/root-only-server.cjs',
      rootDir: tempRoot,
      entryPath: '/sub/index.html',
      title: 'Fallback App',
      approved: true,
      startupTimeoutMs: 10000,
    });
    assert.equal(fallbackRes.ok, true, fallbackRes.error);
    assert.equal(fallbackRes.app?.entryPath, '/');
    const fallbackBody = await fetch(fallbackRes.app!.url).then((r) => r.text());
    assert.match(fallbackBody, /Root Fallback OK/);
    await projectTools.stopWebAppPreview({ id: fallbackRes.app!.id });

    // Failing command returns stderr cleanly
    const badStart = await projectTools.startWebAppPreview({
      command: 'node -e "console.error(\'boom_err\'); process.exit(1)"',
      rootDir: tempRoot,
      approved: true,
      startupTimeoutMs: 5000,
    });
    assert.equal(badStart.ok, false);
    assert.match(badStart.stderr || '', /boom_err/);
  } finally {
    await projectTools.stopAllWebAppPreviews();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Express /api/project/webapp/* routes enforce loopback origin and manage live apps', async () => {
  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const crossSiteRes = await fetch(`${baseUrl}/api/project/webapp/list`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: '{}',
    });
    assert.equal(crossSiteRes.status, 403);

    const startRes = await fetch(`${baseUrl}/api/project/webapp/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionFiles: [{ filename: 'index.html', content: '<p>Express WebApp</p>' }],
        title: 'Route Test',
        approved: true,
      }),
    });
    assert.equal(startRes.status, 200);
    const startJson = (await startRes.json()) as { ok: boolean; app: LiveWebAppSession };
    assert.equal(startJson.ok, true);
    assert.ok(startJson.app.id);

    const listRes = await fetch(`${baseUrl}/api/project/webapp/list`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const listJson = (await listRes.json()) as { ok: boolean; apps: LiveWebAppSession[] };
    assert.equal(listJson.apps.some((a) => a.id === startJson.app.id), true);

    const stopRes = await fetch(`${baseUrl}/api/project/webapp/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: startJson.app.id }),
    });
    assert.equal(stopRes.status, 200);
  } finally {
    await projectTools.stopAllWebAppPreviews();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('WebAppSidebarPanel renders Chrome-style tabs, close button, iframe, and RightSidebarPanel stays clean', () => {
  const ws = createDefaultWorkspace();
  const assembled = assembleContext(
    {
      coreInstruction: 'Helpful assistant.',
      pinnedFacts: [],
      retrievedMemories: [],
      summaries: [],
      conversationTurns: [],
      currentUserMessage: '',
    },
    {
      modelContextLimit: 8192,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'ChatML',
      allowEmptyUserMessage: true,
    },
  );
  assert.equal(assembled.ok, true);
  if (!assembled.ok) return;
  const budget = buildTurnContextBudget(assembled.inspection);

  const sampleApp: LiveWebAppSession = {
    id: 'webapp_1',
    title: 'Snake Game',
    command: 'node server.js',
    rootDir: 'C:\\proj',
    port: 41234,
    host: '127.0.0.1',
    entryPath: '/',
    baseUrl: 'http://127.0.0.1:41234',
    url: 'http://127.0.0.1:41234/',
    status: 'running',
    startedAt: Date.now(),
    logs: ['Listening on :41234'],
  };

  // Compact RightSidebarPanel remains purely Directory/Context without webapp tabs
  const rightSidebarHtml = renderToStaticMarkup(
    React.createElement(RightSidebarPanel, {
      floatingWindow: true,
      mode: 'agent',
      activeTab: 'explorer',
      onSelectTab: () => {},
      budget,
      onUpdateTaskGoal: () => {},
      memoryNotes: [],
      includedMemoryIds: [],
      memoryRetrievalEnabled: true,
      onToggleMemoryRetrieval: () => {},
      hoveredSegment: null,
      onHoverSegment: () => {},
      onOpenPromptInspector: () => {},
      workspaceFiles: ws.workspaceFiles,
      allowAiFileEdits: false,
      onUploadWorkspaceFiles: () => {},
      onToggleWorkspaceFileLock: () => {},
      onDeleteWorkspaceFile: () => {},
      onPreviewWorkspaceFile: () => {},
    }),
  );
  assert.equal(rightSidebarHtml.includes('data-testid="webapp-chrome-tabstrip"'), false);

  // Big right WebAppSidebarPanel renders Chrome-style curved tabs, omnibox with port, X button, resize handle, and iframe
  const bigPanelHtml = renderToStaticMarkup(
    React.createElement(WebAppSidebarPanel, {
      webApps: [
        sampleApp,
        {
          ...sampleApp,
          id: 'webapp_2',
          title: 'Notes App',
          port: 41235,
          baseUrl: 'http://127.0.0.1:41235',
          url: 'http://127.0.0.1:41235/',
        },
      ],
      activeWebAppId: 'webapp_1',
      onSelectWebApp: () => {},
      onCloseWebApp: () => {},
      onResizeWidth: () => {},
      width: 580,
    }),
  );
  assert.ok(bigPanelHtml.includes('data-testid="webapp-sidebar-panel"'));
  assert.ok(bigPanelHtml.includes('data-testid="webapp-chrome-tabstrip"'));
  assert.ok(bigPanelHtml.includes('data-testid="webapp-chrome-tab-webapp_1"'));
  assert.ok(bigPanelHtml.includes('data-testid="webapp-chrome-tab-webapp_2"'));
  assert.ok(bigPanelHtml.includes('data-testid="webapp-chrome-tab-close-webapp_1"'));
  assert.ok(bigPanelHtml.includes('data-testid="webapp-preview-back"'));
  assert.ok(bigPanelHtml.includes('data-testid="webapp-preview-forward"'));
  assert.ok(bigPanelHtml.includes('data-testid="webapp-preview-reload"'));
  assert.ok(bigPanelHtml.includes('data-testid="webapp-preview-omnibox"'));
  assert.ok(bigPanelHtml.includes('data-testid="webapp-preview-origin"'));
  assert.ok(bigPanelHtml.includes('http://127.0.0.1:41234'));
  assert.equal(bigPanelHtml.includes('border-[var(--lc-success)]/30'), false);
  const omniboxStart = bigPanelHtml.indexOf('data-testid="webapp-preview-omnibox"');
  const omniboxEnd = bigPanelHtml.indexOf('</form>', omniboxStart);
  assert.ok(omniboxStart >= 0 && omniboxEnd > omniboxStart);
  const omniboxSlice = bigPanelHtml.slice(omniboxStart, omniboxEnd);
  assert.equal(omniboxSlice.includes('bg-[var(--lc-success)]'), false);
  assert.ok(
    omniboxSlice.includes('data-testid="webapp-preview-origin"') &&
      omniboxSlice.includes('select-all text-[var(--lc-surf-ink)]'),
  );
  assert.equal(omniboxSlice.includes('select-all text-[var(--lc-surf-mute)]'), false);
  assert.ok(bigPanelHtml.includes('data-testid="webapp-preview-iframe-webapp_1"'));
  assert.ok(bigPanelHtml.includes('data-testid="right-sidebar-resizer"'));
  assert.ok(bigPanelHtml.includes('Snake Game'));
  assert.ok(bigPanelHtml.includes('Notes App'));
  assert.ok(bigPanelHtml.includes('A 10 10 0 0 1 0 10'));

  // Hidden WebAppSidebarPanel preserves iframe DOM with class="hidden"
  const hiddenPanelHtml = renderToStaticMarkup(
    React.createElement(WebAppSidebarPanel, {
      webApps: [sampleApp],
      activeWebAppId: 'webapp_1',
      onSelectWebApp: () => {},
      onCloseWebApp: () => {},
      hidden: true,
    }),
  );
  assert.ok(hiddenPanelHtml.includes('data-testid="webapp-preview-iframe-webapp_1"'));
  assert.ok(hiddenPanelHtml.includes('class="hidden"'));

  // Stopped WebAppPreviewPanel shows Restart banner
  const stoppedHtml = renderToStaticMarkup(
    React.createElement(WebAppPreviewPanel, {
      app: { ...sampleApp, status: 'error', error: 'Crashed with exit 1' },
      onRestart: () => {},
      onClose: () => {},
    }),
  );
  assert.ok(stoppedHtml.includes('data-testid="webapp-preview-stopped-banner"'));
  assert.ok(stoppedHtml.includes('data-testid="webapp-preview-restart"'));

  // FilePreviewPanel shows Localhost button on HTML files
  const filePreviewHtml = renderToStaticMarkup(
    React.createElement(FilePreviewPanel, {
      file: {
        id: 'f1',
        filename: 'index.html',
        title: 'Index',
        language: 'html',
        content: '<h1>Hello</h1>',
        createdAt: Date.now(),
      },
      onClose: () => {},
      onOpenInLocalhostTab: () => {},
    }),
  );
  assert.ok(filePreviewHtml.includes('data-testid="file-preview-open-localhost"'));
});

test('normalizeWebAppEntryPath collapses dot segments and strips rootDir prefix', () => {
  assert.equal(projectTools.normalizeWebAppEntryPath(''), '/');
  assert.equal(projectTools.normalizeWebAppEntryPath('.'), '/');
  assert.equal(projectTools.normalizeWebAppEntryPath('/.'), '/');
  assert.equal(projectTools.normalizeWebAppEntryPath('./index.html'), '/index.html');
  assert.equal(projectTools.normalizeWebAppEntryPath('/./index.html'), '/index.html');
  assert.equal(projectTools.normalizeWebAppEntryPath('/a/./b/../c.html?x=1#y'), '/a/c.html?x=1#y');
  assert.equal(
    projectTools.normalizeWebAppEntryPath('http://127.0.0.1:8080/./game.html?v=2'),
    '/game.html?v=2',
  );
  const sampleRoot = path.join(os.tmpdir(), 'lowcon-norm-root');
  const absInside = path.join(sampleRoot, 'index.html');
  assert.equal(projectTools.normalizeWebAppEntryPath(absInside, sampleRoot), '/index.html');
  assert.equal(
    projectTools.normalizeWebAppEntryPath(`/${absInside.replace(/\\/g, '/')}`, sampleRoot),
    '/index.html',
  );
});

test('WebAppPreviewPanel surfaces runtime console errors badge, strip, and prompt block', () => {
  const errApp: LiveWebAppSession = {
    id: 'webapp_err',
    title: '3D Game',
    command: 'static-server',
    rootDir: 'C:\\Projects\\game',
    port: 41234,
    host: '127.0.0.1',
    entryPath: '/index.html',
    baseUrl: 'http://127.0.0.1:41234',
    url: 'http://127.0.0.1:41234/index.html',
    status: 'running',
    startedAt: Date.now(),
    logs: ['Listening at http://127.0.0.1:41234/index.html'],
    consoleEntries: [
      {
        level: 'error',
        message: 'Shader compile error: mat4 * vec3',
        source: 'http://127.0.0.1:41234/game.js',
        line: 61,
        timestamp: Date.now(),
      },
    ],
    sessionId: 'sess_1',
  };

  const errHtml = renderToStaticMarkup(
    React.createElement(WebAppPreviewPanel, {
      app: errApp,
      onClose: () => {},
      onClearConsole: () => {},
    }),
  );
  assert.ok(errHtml.includes('data-testid="webapp-preview-error-badge"'));
  assert.ok(errHtml.includes('data-testid="webapp-preview-error-strip"'));
  assert.ok(errHtml.includes('Shader compile error: mat4 * vec3'));

  const block = formatWebAppConsoleErrorsBlock([errApp], 'sess_1');
  assert.match(block, /\[Active Web Preview Console Errors\]/);
  assert.match(block, /Shader compile error: mat4 \* vec3/);
  assert.match(block, /game\.js:61/);
  assert.equal(formatWebAppConsoleErrorsBlock([errApp], 'other_session', 'C:\\Other'), '');
});
