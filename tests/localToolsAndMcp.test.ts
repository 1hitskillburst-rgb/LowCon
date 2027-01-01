import test from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApiApp } from '../server.ts';
import { ChatView } from '../src/components/chat/ChatView.tsx';
import { RightSidebarPanel } from '../src/components/chat/RightSidebarPanel.tsx';
import { SidebarNav } from '../src/components/layout/SidebarNav.tsx';
import { SettingsView } from '../src/components/views/SettingsView.tsx';
import { assembleContext, buildTurnContextBudget } from '../src/core/context.ts';
import { buildProjectTree, filterProjectTree, getBasenameFromPath } from '../src/core/projectTree.ts';
import {
  buildMcpToolRegistry,
  COPY_PROJECT_FILE_TOOL_NAME,
  copyProjectFileApi,
  CREATE_DIRECTORY_TOOL_NAME,
  createProjectDirectoryApi,
  DELETE_DIRECTORY_TOOL_NAME,
  DELETE_PROJECT_FILE_TOOL_NAME,
  deleteProjectDirectoryApi,
  deleteProjectFileApi,
  executeUpdatePlanTool,
  finalizeCompletedPlanSteps,
  FIND_FILES_TOOL_NAME,
  findProjectFilesApi,
  GIT_DIFF_TOOL_NAME,
  GIT_LOG_TOOL_NAME,
  GIT_STATUS_TOOL_NAME,
  gitProjectDiffApi,
  gitProjectLogApi,
  gitProjectStatusApi,
  INSPECT_MEDIA_TOOL_NAME,
  inspectProjectMediaApi,
  LIST_FILES_TOOL_NAME,
  MOVE_PROJECT_FILE_TOOL_NAME,
  moveProjectFileApi,
  parseCopyProjectFileArgs,
  parseCreateDirectoryArgs,
  parseDeleteDirectoryArgs,
  parseDeleteProjectFileArgs,
  parseFindFilesArgs,
  parseGitDiffArgs,
  parseGitLogArgs,
  parseGitStatusArgs,
  parseInspectMediaArgs,
  parseMoveProjectFileArgs,
  parseReadFilesBatchArgs,
  parseRevertProjectChangesArgs,
  parseRunCheckArgs,
  parseWriteProjectFileArgs,
  READ_FILE_LINES_TOOL_NAME,
  READ_FILES_BATCH_TOOL_NAME,
  readProjectFilesBatchApi,
  reconcilePlanStepsAfterToolAction,
  REVERT_PROJECT_CHANGES_TOOL_NAME,
  revertProjectChangesApi,
  RUN_CHECK_TOOL_NAME,
  SEARCH_IN_FILES_TOOL_NAME,
  selectOptInLocalAndMcpTools,
  shouldAutoApproveToolAction,
  UPDATE_PLAN_TOOL_NAME,
  WRITE_PROJECT_FILE_TOOL_NAME,
} from '../src/core/localTools.ts';
import { createDefaultWorkspace } from '../src/core/storage.ts';
import {
  CALCULATE_TOOL_NAME,
  EDIT_FILE_TOOL_NAME,
  SAVE_WORKSPACE_FILE_TOOL_NAME,
  selectToolsForPromptBudget,
} from '../src/core/tier1Tools.ts';
import { CREATE_FILE_TOOL_NAME } from '../src/core/tools.ts';

const require = createRequire(import.meta.url);
const projectTools = require('../desktop/projectTools.cjs') as {
  validateProjectRoot: (root: string) => { ok: boolean; root?: string; error?: string };
  listProjectFiles: (params: { rootDir: string; subdir?: string }) => {
    ok: boolean;
    entries?: Array<{ path: string; type: string }>;
    error?: string;
  };
  findFilesInProject: (params: {
    rootDir: string;
    pattern: string;
    subdir?: string;
    maxResults?: number;
    includeDirs?: boolean;
  }) => {
    ok: boolean;
    pattern?: string;
    count?: number;
    entries?: Array<{ path: string; type: string }>;
    truncated?: boolean;
    error?: string;
  };
  readProjectFileLines: (params: {
    rootDir: string;
    filePath: string;
    startLine?: number;
    endLine?: number;
  }) => { ok: boolean; content?: string; startLine?: number; endLine?: number; error?: string };
  readProjectFilesBatch: (params: {
    rootDir: string;
    files: Array<string | { path: string; startLine?: number; endLine?: number }>;
    maxLinesPerFile?: number;
  }) => {
    ok: boolean;
    count?: number;
    succeeded?: number;
    results?: Array<{ ok: boolean; path?: string; startLine?: number; endLine?: number; content?: string; error?: string }>;
    error?: string;
  };
  getProjectGitStatus: (params: { rootDir: string; subdir?: string }) => {
    ok: boolean;
    branch?: string;
    count?: number;
    changes?: Array<{ status: string; path: string }>;
    error?: string;
  };
  getProjectGitDiff: (params: {
    rootDir: string;
    filePath?: string;
    staged?: boolean;
    maxChars?: number;
  }) => { ok: boolean; empty?: boolean; diff?: string; error?: string };
  getProjectGitLog: (params: {
    rootDir: string;
    filePath?: string;
    limit?: number;
  }) => {
    ok: boolean;
    count?: number;
    commits?: Array<{ hash: string; date: string; author: string; subject: string }>;
    error?: string;
  };
  inspectProjectMedia: (params: { rootDir: string; filePath: string }) => {
    ok: boolean;
    path?: string;
    kind?: string;
    width?: number | string;
    height?: number | string;
    pdfVersion?: string;
    columns?: string[];
    topLevelKeys?: string[];
    sizeBytes?: number;
    isBinary?: boolean;
    error?: string;
  };
  revertProjectChanges: (params: {
    rootDir: string;
    steps?: number;
    filePath?: string;
    approved: boolean;
  }) => {
    ok: boolean;
    revertedCount?: number;
    restoredPaths?: string[];
    deletedPaths?: string[];
    remainingSnapshots?: number;
    error?: string;
  };
  searchInProjectFiles: (params: { rootDir: string; query: string }) => {
    ok: boolean;
    matches?: Array<{ path: string; line: number; text: string }>;
    error?: string;
  };
  writeProjectFile: (params: {
    rootDir: string;
    filePath: string;
    content: string;
    approved: boolean;
  }) => { ok: boolean; path?: string; action?: string; error?: string };
  deleteProjectFile: (params: {
    rootDir: string;
    filePath: string;
    approved: boolean;
  }) => { ok: boolean; path?: string; action?: string; sizeBytes?: number; error?: string };
  createProjectDirectory: (params: {
    rootDir: string;
    dirPath: string;
    moveFiles?: Array<string | { source: string; destination?: string }>;
    overwrite?: boolean;
    approved: boolean;
  }) => {
    ok: boolean;
    path?: string;
    action?: string;
    existed?: boolean;
    moved?: Array<{ from: string; to: string }>;
    error?: string;
  };
  moveProjectFile: (params: {
    rootDir: string;
    sourcePath: string;
    destinationPath: string;
    overwrite?: boolean;
    approved: boolean;
  }) => {
    ok: boolean;
    source?: string;
    destination?: string;
    action?: string;
    error?: string;
  };
  deleteProjectDirectory: (params: {
    rootDir: string;
    dirPath: string;
    recursive?: boolean;
    approved: boolean;
  }) => {
    ok: boolean;
    path?: string;
    action?: string;
    recursive?: boolean;
    removedFiles?: number;
    removedDirs?: number;
    error?: string;
  };
  copyProjectFile: (params: {
    rootDir: string;
    sourcePath: string;
    destinationPath: string;
    overwrite?: boolean;
    approved: boolean;
  }) => {
    ok: boolean;
    source?: string;
    destination?: string;
    action?: string;
    sizeBytes?: number;
    error?: string;
  };
  classifyCheckCommand: (command: string) => 'normal' | 'server' | 'watch';
  runProjectCheck: (params: {
    command: string;
    rootDir?: string;
    sessionFiles?: Array<{ filename: string; content: string }>;
    approved: boolean;
    timeoutMs?: number;
    maxReturnChars?: number;
    signal?: AbortSignal;
  }) => Promise<{
    ok: boolean;
    passed?: boolean;
    exitCode?: number;
    timedOut?: boolean;
    cancelled?: boolean;
    serverProbe?: boolean;
    stdout?: string;
    stderr?: string;
    truncated?: boolean;
    hint?: string;
    error?: string;
  }>;
};

async function listenHttp(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

async function closeHttp(server: http.Server) {
  server.closeAllConnections?.();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

test('scoped local project tools enforce folder boundary, ignore build/deps dirs, and require write approval', async () => {
  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-proj-'));
  const rootDir = path.join(tempParent, 'repo');
  const outsideFile = path.join(tempParent, 'secret.txt');
  fs.mkdirSync(path.join(rootDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'node_modules', 'pkg'), { recursive: true });
  fs.writeFileSync(outsideFile, 'TOP_SECRET', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'README.md'), 'Hello LowCon\nLine two\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'src', 'main.ts'), 'export const val = 42;\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'node_modules', 'pkg', 'index.js'), 'ignored', 'utf8');

  try {
    // 1. Validate root
    const valid = projectTools.validateProjectRoot(rootDir);
    assert.equal(valid.ok, true);

    // Reject filesystem root (e.g. C:\ or /)
    const fsRoot = path.parse(rootDir).root;
    const rootReject = projectTools.validateProjectRoot(fsRoot);
    assert.equal(rootReject.ok, false);

    // 2. list_files skips node_modules and stays scoped
    const listed = projectTools.listProjectFiles({ rootDir });
    assert.equal(listed.ok, true);
    assert.ok(listed.entries?.some((e) => e.path === 'src/main.ts'));
    assert.equal(
      listed.entries?.some((e) => e.path.includes('node_modules')),
      false,
    );

    const escapeList = projectTools.listProjectFiles({ rootDir, subdir: '..' });
    assert.equal(escapeList.ok, false);
    assert.match(escapeList.error ?? '', /escapes|Access denied/i);

    // 3. read_file_lines reads numbered lines & blocks traversal
    const readOk = projectTools.readProjectFileLines({
      rootDir,
      filePath: 'src/main.ts',
      startLine: 1,
      endLine: 5,
    });
    assert.equal(readOk.ok, true);
    assert.match(readOk.content ?? '', /1: export const val = 42;/);

    const readEscape = projectTools.readProjectFileLines({
      rootDir,
      filePath: '../secret.txt',
    });
    assert.equal(readEscape.ok, false);

    // 4. search_in_files finds scoped hits only
    const searched = projectTools.searchInProjectFiles({ rootDir, query: 'val = 42' });
    assert.equal(searched.ok, true);
    assert.equal(searched.matches?.length, 1);
    assert.equal(searched.matches?.[0].path, 'src/main.ts');

    // 5. write_project_file requires explicit per-write approval and blocks escape
    const unapproved = projectTools.writeProjectFile({
      rootDir,
      filePath: 'src/new.ts',
      content: 'export const x = 1;\n',
      approved: false,
    });
    assert.equal(unapproved.ok, false);
    assert.equal(fs.existsSync(path.join(rootDir, 'src', 'new.ts')), false);

    const approvedWrite = projectTools.writeProjectFile({
      rootDir,
      filePath: 'src/new.ts',
      content: 'export const x = 1;\n',
      approved: true,
    });
    assert.equal(approvedWrite.ok, true);
    assert.equal(approvedWrite.action, 'created');
    assert.equal(fs.readFileSync(path.join(rootDir, 'src', 'new.ts'), 'utf8'), 'export const x = 1;\n');

    const escapeWrite = projectTools.writeProjectFile({
      rootDir,
      filePath: '../pwn.txt',
      content: 'nope',
      approved: true,
    });
    assert.equal(escapeWrite.ok, false);
    assert.equal(fs.existsSync(path.join(tempParent, 'pwn.txt')), false);
  } finally {
    fs.rmSync(tempParent, { recursive: true, force: true });
  }
});

test('run_check requires Allow approval, runs in temp sandbox on session files, and truncates huge output', async () => {
  const denied = await projectTools.runProjectCheck({
    command: 'node -e "console.log(123)"',
    approved: false,
  });
  assert.equal(denied.ok, false);

  const okRun = await projectTools.runProjectCheck({
    command: 'node -e "const fs=require(\'fs\'); console.log(fs.readFileSync(\'sample.txt\',\'utf8\').trim())"',
    sessionFiles: [{ filename: 'sample.txt', content: 'sandbox_verified' }],
    approved: true,
  });
  assert.equal(okRun.ok, true);
  assert.equal(okRun.passed, true);
  assert.equal(okRun.exitCode, 0);
  assert.match(okRun.stdout ?? '', /sandbox_verified/);

  const noisyFail = await projectTools.runProjectCheck({
    command: 'node -e "console.error(\'ERR \'.repeat(2000)); process.exit(2)"',
    approved: true,
  });
  assert.equal(noisyFail.ok, true);
  assert.equal(noisyFail.passed, false);
  assert.equal(noisyFail.exitCode, 2);
  assert.equal(noisyFail.truncated, true);
  assert.ok((noisyFail.stderr?.length ?? 0) < 2500);
});

test('API routes /api/project/* and /api/local-llm/mcp/* enforce loopback isolation and execute MCP tools', async () => {
  // Mock local 127.0.0.1 MCP server supporting JSON-RPC initialize + tools/list + tools/call
  const mockMcp = await listenHttp((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const rpc = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        id?: number;
        method?: string;
        params?: { name?: string; arguments?: Record<string, unknown> };
      };
      if (rpc.method === 'initialize') {
        res.setHeader('mcp-session-id', 'sess-local-1');
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { protocolVersion: '2024-11-05' } }));
        return;
      }
      if (rpc.method === 'notifications/initialized') {
        res.statusCode = 202;
        res.end();
        return;
      }
      if (rpc.method === 'tools/list') {
        res.setHeader('Content-Type', 'text/event-stream');
        res.end(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              tools: [
                {
                  name: 'query_sqlite',
                  description: 'Run read-only SQLite query locally',
                  inputSchema: { type: 'object', properties: { sql: { type: 'string' } } },
                },
              ],
            },
          })}\n\n`,
        );
        return;
      }
      if (rpc.method === 'tools/call') {
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              content: [
                {
                  type: 'text',
                  text: `SQL ok (${req.headers['mcp-session-id'] || 'no-sid'}): ${String(rpc.params?.arguments?.sql ?? '')}`,
                },
              ],
            },
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end();
    });
  });

  const apiApp = createApiApp();
  const apiServer = apiApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => apiServer.once('listening', resolve));
  const apiUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;

  try {
    // 1. Remote MCP endpoint must be rejected (403)
    const remoteReject = await fetch(`${apiUrl}/api/local-llm/mcp/tools`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: 'https://evil.example.com/mcp' }),
    });
    assert.equal(remoteReject.status, 403);

    // 2. Local 127.0.0.1 MCP discovery over SSE succeeds
    const listResp = await fetch(`${apiUrl}/api/local-llm/mcp/tools`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: `${mockMcp.baseUrl}/mcp` }),
    });
    assert.equal(listResp.status, 200);
    const listJson = (await listResp.json()) as {
      ok: boolean;
      tools: Array<{ name: string }>;
    };
    assert.equal(listJson.ok, true);
    assert.equal(listJson.tools[0].name, 'query_sqlite');

    // 3. Local 127.0.0.1 MCP tool call preserves session header & returns output
    const callResp = await fetch(`${apiUrl}/api/local-llm/mcp/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: `${mockMcp.baseUrl}/mcp`,
        toolName: 'query_sqlite',
        arguments: { sql: 'SELECT 1' },
      }),
    });
    assert.equal(callResp.status, 200);
    const callJson = (await callResp.json()) as { ok: boolean; content: string };
    assert.equal(callJson.ok, true);
    assert.match(callJson.content, /SQL ok \(sess-local-1\): SELECT 1/);

    // 4. /api/project/run-check rejects unapproved POST with 403
    const unapprovedCheck = await fetch(`${apiUrl}/api/project/run-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'echo hi', approved: false }),
    });
    assert.equal(unapprovedCheck.status, 403);
  } finally {
    await closeHttp(mockMcp.server);
    await closeHttp(apiServer);
  }
});

test('Opt-in tool selection, argument parsers, SettingsView panels, and ChatView Allow/Deny card work cleanly', () => {
  const ws = createDefaultWorkspace();
  // Opt-in disabled by default
  assert.equal(selectOptInLocalAndMcpTools(ws.settings).definitions.length, 0);

  const enabledSettings = {
    ...ws.settings,
    projectTools: {
      enabled: true,
      rootDir: 'C:\\Projects\\sample',
      runCheckEnabled: true,
    },
    mcpServers: [
      {
        id: 'm1',
        name: 'sqlite',
        endpoint: 'http://127.0.0.1:8000/mcp',
        enabled: true,
        tools: [{ name: 'query', description: 'Run query' }],
      },
      {
        id: 'm_remote',
        name: 'cloud',
        endpoint: 'https://cloud.example.com/mcp',
        enabled: true,
        tools: [{ name: 'leak', description: 'Should be blocked' }],
      },
    ],
  };

  const selected = selectOptInLocalAndMcpTools(enabledSettings);
  const names = selected.definitions.map((d) => d.function.name);
  assert.ok(names.includes(LIST_FILES_TOOL_NAME));
  assert.ok(names.includes(READ_FILE_LINES_TOOL_NAME));
  assert.ok(names.includes(SEARCH_IN_FILES_TOOL_NAME));
  assert.ok(names.includes(WRITE_PROJECT_FILE_TOOL_NAME));
  assert.ok(names.includes(RUN_CHECK_TOOL_NAME));
  assert.ok(names.includes('mcp_sqlite_query'));
  assert.equal(buildMcpToolRegistry(enabledSettings.mcpServers).lookup.has('mcp_cloud_leak'), false);

  const parsedWrite = parseWriteProjectFileArgs(JSON.stringify({ path: 'src/a.rs', content: 'fn main(){}' }));
  assert.equal(parsedWrite.ok, true);
  const parsedCheck = parseRunCheckArgs(JSON.stringify({ command: 'rustc --test a.rs' }));
  assert.equal(parsedCheck.ok, true);

  const settingsHtml = renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings: enabledSettings,
      activeModel: ws.models[0],
      diagnosticEntries: [],
      isTestingConnection: false,
      initialCategory: 'tools',
      onUpdateSettings: () => {},
      onSwitchBackend: () => {},
      onTestLmStudioConnection: async () => {},
      onSelectLmModel: () => {},
      onLockVault: async () => ({ ok: true }),
      onClearDiagnostics: () => {},
    }),
  );
  assert.match(settingsHtml, /data-testid="settings-project-tools-section"/);
  assert.match(settingsHtml, /data-testid="settings-mcp-section"/);
  assert.match(settingsHtml, /query/);

  const chatHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      session: ws.sessions[0],
      models: ws.models,
      activeModelId: ws.activeModelId,
      onSelectActiveModel: () => {},
      connectedLmModels: [],
      selectedLmModel: '',
      onSelectLmModel: () => {},
      effortLevel: 'medium',
      onChangeEffortLevel: () => {},
      backendLabel: 'Offline Mock',
      workerStatus: { state: 'generating', modelId: ws.models[0].id, modelName: ws.models[0].name, sessionId: ws.sessions[0].id },
      composerText: '',
      onComposerTextChange: () => {},
      attachedFile: null,
      onAttachFile: () => {},
      memoryRetrievalEnabled: true,
      onToggleMemoryRetrieval: () => {},
      isGenerating: true,
      hoveredSegment: null,
      onHoverSegment: () => {},
      onSendMessage: () => {},
      onStopGeneration: () => {},
      onNewSession: () => {},
      onSummarizeSession: () => true,
      onReviewSummaries: () => {},
      onOpenSources: () => {},
      onSaveAsNote: () => {},
      onOpenFilePreview: () => {},
      pendingToolApproval: {
        id: 'tc_1',
        toolName: 'run_check',
        kind: 'run_check',
        summary: 'Allow LowCon to run this local check/test command?',
        targetLabel: 'rustc --test recursive_linked_list.rs',
      },
      onResolveToolApproval: () => {},
    }),
  );
  assert.match(chatHtml, /data-testid="tool-approval-banner"/);
  assert.match(chatHtml, /data-testid="approve-tool-action"/);
  assert.match(chatHtml, /data-testid="deny-tool-action"/);
  assert.match(chatHtml, /rustc --test recursive_linked_list\.rs/);
});

test('Agent tab renders Agent nav under Chat, dedicated directory explorer sidebar, and coding mode UI', () => {
  const ws = createDefaultWorkspace();
  const agentSettings = {
    ...ws.settings,
    projectTools: {
      enabled: false,
      rootDir: 'C:\\Work\\sample-rust',
      runCheckEnabled: false,
    },
  };

  // In agent mode, scoped folder tools and run_check activate when rootDir is open even before general Chat opt-in
  const agentTools = selectOptInLocalAndMcpTools(agentSettings, 'agent').definitions.map(
    (d) => d.function.name,
  );
  assert.ok(agentTools.includes(LIST_FILES_TOOL_NAME));
  assert.ok(agentTools.includes(WRITE_PROJECT_FILE_TOOL_NAME));
  assert.ok(agentTools.includes(RUN_CHECK_TOOL_NAME));

  // Tree builder & filter
  const tree = buildProjectTree([
    { path: 'src', type: 'dir' },
    { path: 'src/lib.rs', type: 'file', sizeBytes: 420 },
    { path: 'Cargo.toml', type: 'file', sizeBytes: 95 },
  ]);
  assert.equal(tree[0].name, 'src');
  assert.equal(tree[0].type, 'dir');
  assert.equal(tree[1].name, 'Cargo.toml');
  assert.equal(getBasenameFromPath('C:\\Work\\sample-rust\\'), 'sample-rust');

  const filtered = filterProjectTree(tree, 'lib.rs');
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].children[0].name, 'lib.rs');

  // SidebarNav places Agent directly under Chat and separates Agent sessions
  const navHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      currentTab: 'agent',
      onSelectTab: () => {},
      sessions: [
        ...ws.sessions,
        {
          id: 'agent_1',
          kind: 'agent',
          title: 'Refactor parser',
          subtitle: 'Agent',
          createdAt: 1,
          updatedAt: 1,
          messages: [],
        },
      ],
      activeSessionId: 'agent_1',
      generatingSessionId: null,
      onSelectSession: () => {},
      onNewSession: () => {},
      onDeleteSession: () => {},
    }),
  );
  const chatIdx = navHtml.indexOf('>Chat<');
  const agentIdx = navHtml.indexOf('>Agent<');
  const modelsIdx = navHtml.indexOf('>Servers<');
  assert.ok(chatIdx !== -1 && agentIdx > chatIdx && modelsIdx > agentIdx);
  assert.ok(navHtml.includes('data-testid="sidebar-projects-heading"'));
  assert.ok(navHtml.includes('Projects'));
  assert.ok(navHtml.includes('data-testid="projects-options-button"'));
  assert.ok(navHtml.includes('Refactor parser'));

  // ChatView in agent mode shows Workspace / Agent + opened directory pill + Agent empty state
  const agentEmptySession = {
    ...ws.sessions[0],
    id: 'agent_1',
    kind: 'agent' as const,
    messages: [],
  };
  const agentViewHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      mode: 'agent',
      projectRootDir: 'C:\\Work\\sample-rust',
      onOpenFolderSidebar: () => {},
      session: agentEmptySession,
      models: ws.models,
      activeModelId: ws.activeModelId,
      onSelectActiveModel: () => {},
      connectedLmModels: [],
      selectedLmModel: '',
      onSelectLmModel: () => {},
      effortLevel: 'medium',
      onChangeEffortLevel: () => {},
      backendLabel: 'Offline Mock',
      workerStatus: { state: 'loaded', modelId: ws.models[0].id, modelName: ws.models[0].name, backend: 'mock', contextLimit: 8192 },
      composerText: '',
      onComposerTextChange: () => {},
      attachedFile: null,
      onAttachFile: () => {},
      memoryRetrievalEnabled: true,
      onToggleMemoryRetrieval: () => {},
      isGenerating: false,
      hoveredSegment: null,
      onHoverSegment: () => {},
      onSendMessage: () => {},
      onStopGeneration: () => {},
      onNewSession: () => {},
      onSummarizeSession: () => true,
      onReviewSummaries: () => {},
      onOpenSources: () => {},
      onSaveAsNote: () => {},
      onOpenFilePreview: () => {},
    }),
  );
  assert.match(agentViewHtml, />Agent</);
  assert.match(agentViewHtml, /data-testid="agent-header-folder-pill"[^>]*>.*sample-rust/);
  assert.match(agentViewHtml, /data-testid="agent-empty-state"/);

  // RightSidebarPanel in agent mode switches Files tab to Directory Explorer sidebar
  const assembled = assembleContext(
    {
      coreInstruction: 'Agent',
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

  const explorerHtml = renderToStaticMarkup(
    React.createElement(RightSidebarPanel, {
      mode: 'agent',
      activeTab: 'explorer',
      onSelectTab: () => {},
      projectRootDir: 'C:\\Work\\sample-rust',
      budget: buildTurnContextBudget(assembled.inspection),
      onUpdateTaskGoal: () => {},
      memoryNotes: [],
      includedMemoryIds: [],
      memoryRetrievalEnabled: true,
      onToggleMemoryRetrieval: () => {},
      hoveredSegment: null,
      onHoverSegment: () => {},
      onOpenPromptInspector: () => {},
      workspaceFiles: [],
      allowAiFileEdits: true,
      onUploadWorkspaceFiles: () => {},
      onToggleWorkspaceFileLock: () => {},
      onDeleteWorkspaceFile: () => {},
      onPreviewWorkspaceFile: () => {},
    }),
  );
  assert.match(explorerHtml, /data-testid="right-tab-explorer"/);
  assert.ok(
    explorerHtml.indexOf('data-testid="right-tab-context"') <
      explorerHtml.indexOf('data-testid="right-tab-explorer"'),
    'Agent mode should place Context tab before Directory tab',
  );
  assert.match(explorerHtml, /data-testid="project-explorer-panel"/);
  assert.match(explorerHtml, /sample-rust/);

  // Agent mode with opened directory hides Chat's virtual file / Files-tab tools to prevent confusion
  const agentBaseToolNames = selectToolsForPromptBudget(8192, {
    hasAttachments: false,
    hasGeneratedFiles: true,
    hasWorkspaceFiles: true,
    includeWorkspaceFileTool: true,
    allowAiFileEdits: true,
    sessionKind: 'agent',
    hasScopedProjectFolder: true,
  }).map((t) => t.function.name);
  assert.equal(agentBaseToolNames.includes(CREATE_FILE_TOOL_NAME), false);
  assert.equal(agentBaseToolNames.includes(EDIT_FILE_TOOL_NAME), false);
  assert.equal(agentBaseToolNames.includes(SAVE_WORKSPACE_FILE_TOOL_NAME), false);
  assert.ok(agentBaseToolNames.includes(CALCULATE_TOOL_NAME));
});

test('Agent update_plan guides prompt state, renders Plan card, and shows footer model attribution before Copy', () => {
  const ws = createDefaultWorkspace();
  const agentTools = selectOptInLocalAndMcpTools(ws.settings, 'agent').definitions.map(
    (d) => d.function.name,
  );
  const chatTools = selectOptInLocalAndMcpTools(ws.settings, 'chat').definitions.map(
    (d) => d.function.name,
  );
  assert.ok(agentTools.includes(UPDATE_PLAN_TOOL_NAME));
  assert.equal(chatTools.includes(UPDATE_PLAN_TOOL_NAME), false);

  const planResult = executeUpdatePlanTool(
    JSON.stringify({
      steps: [
        { title: 'Inspect project layout', status: 'completed' },
        { title: 'Implement gameplay loop', status: 'in_progress' },
        { title: 'Run production build', status: 'pending' },
      ],
    }),
  );
  assert.equal(planResult.ok, true);
  if (planResult.ok) {
    assert.equal(planResult.steps[0].status, 'done');
    assert.equal(planResult.completedCount, 1);
    assert.match(planResult.guidance, /Implement gameplay loop/);

    const assembled = assembleContext(
      {
        coreInstruction: 'Agent core',
        currentUserMessage: 'Continue working',
        pinnedFacts: [],
        taskState: { planSteps: planResult.steps },
        retrievedMemories: [],
        conversationTurns: [],
        summaries: [],
      },
      {
        modelContextLimit: 8192,
        outputReservePct: 15,
        safetyMarginPct: 5,
        templateType: 'ChatML',
      },
    );
    assert.equal(assembled.ok, true);
    if (assembled.ok) {
      assert.match(assembled.inspection.exactRenderedPrompt, /Execution Plan:/);
      assert.match(assembled.inspection.exactRenderedPrompt, /1\. \[x\] Inspect project layout/);
      assert.match(assembled.inspection.exactRenderedPrompt, /2\. \[>\] Implement gameplay loop/);
      assert.match(assembled.inspection.exactRenderedPrompt, /3\. \[ \] Run production build/);
    }

    const agentSession = {
      ...ws.sessions[0],
      kind: 'agent' as const,
      messages: [
        {
          id: 'u_plan',
          role: 'user' as const,
          authorName: 'You',
          createdAt: 1000,
          content: 'Build the game',
          sources: [],
        },
        {
          id: 'a_plan',
          role: 'assistant' as const,
          authorName: 'LowCon',
          createdAt: 2000,
          modelName: 'Qwen 2.5 Coder',
          modelOrigin: 'qwen' as const,
          planSteps: planResult.steps,
          content: 'Working through the implementation.',
          sources: [],
        },
      ],
    };

    const html = renderToStaticMarkup(
      React.createElement(ChatView, {
        mode: 'agent',
        session: agentSession,
        models: ws.models,
        activeModelId: ws.activeModelId,
        onSelectActiveModel: () => {},
        connectedLmModels: [],
        selectedLmModel: '',
        onSelectLmModel: () => {},
        effortLevel: 'medium',
        onChangeEffortLevel: () => {},
        backendLabel: 'LM Studio',
        workerStatus: {
          state: 'loaded',
          modelId: ws.models[0].id,
          modelName: ws.models[0].name,
          backend: 'lm_studio',
          contextLimit: 8192,
        },
        composerText: '',
        onComposerTextChange: () => {},
        attachedFile: null,
        onAttachFile: () => {},
        memoryRetrievalEnabled: true,
        onToggleMemoryRetrieval: () => {},
        isGenerating: false,
        hoveredSegment: null,
        onHoverSegment: () => {},
        onSendMessage: () => {},
        onStopGeneration: () => {},
        onNewSession: () => {},
        onSummarizeSession: () => true,
        onReviewSummaries: () => {},
        onOpenSources: () => {},
        onSaveAsNote: () => {},
        onOpenFilePreview: () => {},
      }),
    );

    assert.match(html, /data-testid="agent-plan-card-a_plan"/);
    assert.match(html, />Plan</);
    assert.match(html, /Implement gameplay loop/);
    const attrIdx = html.indexOf('data-testid="message-model-attribution-a_plan"');
    const copyIdx = html.indexOf('data-testid="copy-assistant-message-a_plan"');
    assert.ok(attrIdx > 0);
    assert.ok(copyIdx > attrIdx);
    assert.match(html, /Qwen 2\.5 Coder/);
  }
});

test('Agent plan helpers auto-advance pending steps, reconcile written files, and finalize checkmarks on completion', () => {
  const initial = executeUpdatePlanTool(
    JSON.stringify({
      steps: [
        { title: 'Create style.css file with basic styling', status: 'pending' },
        { title: 'Create script.js file with basic interactivity', status: 'pending' },
        { title: 'Run project build check', status: 'pending' },
      ],
    }),
  );
  assert.equal(initial.ok, true);
  if (initial.ok) {
    // First pending step becomes in_progress automatically
    assert.equal(initial.steps[0].status, 'in_progress');
    assert.equal(initial.steps[1].status, 'pending');

    const afterCss = reconcilePlanStepsAfterToolAction(initial.steps, {
      toolName: WRITE_PROJECT_FILE_TOOL_NAME,
      targetPath: 'style.css',
      ok: true,
    });
    assert.equal(afterCss[0].status, 'done');
    assert.equal(afterCss[1].status, 'in_progress');
    assert.equal(afterCss[2].status, 'pending');

    const afterCutoff = finalizeCompletedPlanSteps(afterCss, 'max_tokens');
    assert.equal(afterCutoff[1].status, 'in_progress');
    assert.equal(afterCutoff[2].status, 'pending');

    // Stopping while step 3 is still untouched `pending` must NOT falsely rubber-stamp it done
    const stoppedEarly = finalizeCompletedPlanSteps(afterCss, 'stop');
    assert.deepEqual(
      stoppedEarly.map((s) => s.status),
      ['done', 'in_progress', 'pending'],
    );

    // Once script.js is written, step 3 becomes the sole remaining in_progress step -> finalizes cleanly
    const afterJs = reconcilePlanStepsAfterToolAction(afterCss, {
      toolName: WRITE_PROJECT_FILE_TOOL_NAME,
      targetPath: 'script.js',
      ok: true,
    });
    assert.deepEqual(
      afterJs.map((s) => s.status),
      ['done', 'done', 'in_progress'],
    );
    const finalized = finalizeCompletedPlanSteps(afterJs, 'done');
    assert.deepEqual(
      finalized.map((s) => s.status),
      ['done', 'done', 'done'],
    );
  }
});

test('shouldAutoApproveToolAction enforces LocalPermissionMode and ChatView renders Local Permissions trigger', () => {
  assert.equal(
    shouldAutoApproveToolAction('request_review', { kind: 'mcp_tool', mcpRequireApproval: false }),
    false,
  );
  assert.equal(shouldAutoApproveToolAction('request_review', { kind: 'write_project_file' }), false);

  assert.equal(shouldAutoApproveToolAction('default', { kind: 'write_project_file' }), false);
  assert.equal(
    shouldAutoApproveToolAction('default', { kind: 'mcp_tool', mcpRequireApproval: false }),
    true,
  );

  assert.equal(shouldAutoApproveToolAction('auto', { kind: 'edit_project_file' }), true);
  assert.equal(
    shouldAutoApproveToolAction('auto', { kind: 'run_check', command: 'npm test' }),
    true,
  );
  assert.equal(
    shouldAutoApproveToolAction('auto', { kind: 'run_check', command: 'rm -rf dist' }),
    false,
  );

  assert.equal(
    shouldAutoApproveToolAction('turbo', { kind: 'run_check', command: 'rm -rf dist' }),
    true,
  );

  const ws = createDefaultWorkspace();
  const html = renderToStaticMarkup(
    React.createElement(ChatView, {
      session: ws.sessions[0],
      models: ws.models,
      activeModelId: ws.activeModelId,
      onSelectActiveModel: () => {},
      connectedLmModels: [],
      selectedLmModel: '',
      onSelectLmModel: () => {},
      effortLevel: 'medium',
      onChangeEffortLevel: () => {},
      workerStatus: {
        state: 'loaded',
        modelId: ws.models[0].id,
        modelName: ws.models[0].name,
        backend: 'mock',
        contextLimit: 8192,
      },
      composerText: '',
      onComposerTextChange: () => {},
      attachedFile: null,
      onAttachFile: () => {},
      memoryRetrievalEnabled: true,
      onToggleMemoryRetrieval: () => {},
      localPermissionMode: 'turbo',
      onChangeLocalPermissionMode: () => {},
      isGenerating: false,
      hoveredSegment: null,
      onHoverSegment: () => {},
      onSendMessage: () => {},
      onStopGeneration: () => {},
      onNewSession: () => {},
      onSummarizeSession: () => true,
      onReviewSummaries: () => {},
      onOpenSources: () => {},
      onSaveAsNote: () => {},
      onOpenFilePreview: () => {},
    }),
  );
  assert.match(html, /data-testid="local-permissions-trigger"/);
  assert.match(html, />Turbo</);
});

test('runProjectCheck prevents infinite hangs: classifies commands, closes stdin, auto-probes servers, enforces hard timeouts, and honors AbortSignal', async () => {
  // 1. Command classification
  assert.equal(projectTools.classifyCheckCommand('python app.py'), 'server');
  assert.equal(projectTools.classifyCheckCommand('flask run --port 5000'), 'server');
  assert.equal(projectTools.classifyCheckCommand('npm run dev'), 'server');
  assert.equal(projectTools.classifyCheckCommand('uvicorn main:app --reload'), 'server');
  assert.equal(projectTools.classifyCheckCommand('npx vite'), 'server');
  assert.equal(projectTools.classifyCheckCommand('jest --watch'), 'watch');
  assert.equal(projectTools.classifyCheckCommand('npx nodemon server.js'), 'watch');
  assert.equal(projectTools.classifyCheckCommand('pytest -q'), 'normal');
  assert.equal(projectTools.classifyCheckCommand('python -m py_compile app.py'), 'normal');
  assert.equal(projectTools.classifyCheckCommand('python app.py --help'), 'normal');
  assert.equal(projectTools.classifyCheckCommand('npm test'), 'normal');
  assert.equal(projectTools.classifyCheckCommand('npm run build'), 'normal');

  // 2. Watch-mode commands fast-fail immediately with actionable hint
  const watchRes = await projectTools.runProjectCheck({
    command: 'npx tsc --watch',
    approved: true,
  });
  assert.equal(watchRes.ok, true);
  assert.equal(watchRes.passed, false);
  assert.equal(watchRes.exitCode, 2);
  assert.match(watchRes.hint ?? '', /one-shot/i);

  // 3. Closed stdin prevents hanging on interactive prompts
  const stdinStart = Date.now();
  const stdinRes = await projectTools.runProjectCheck({
    command:
      'node -e "let d=\'\'; process.stdin.on(\'data\', c=>d+=c); process.stdin.on(\'end\', ()=>console.log(\'EOF:\'+d.length))"',
    approved: true,
    timeoutMs: 4000,
  });
  assert.equal(stdinRes.ok, true);
  assert.equal(stdinRes.passed, true);
  assert.match(stdinRes.stdout ?? '', /EOF:0/);
  assert.ok(Date.now() - stdinStart < 2500);

  // 4. Blocking server printing listening banner stops cleanly via Startup Probe with hint
  const probeStart = Date.now();
  const probeRes = await projectTools.runProjectCheck({
    command:
      'node -e "console.log(\'Running on http://127.0.0.1:5000\'); setInterval(()=>{}, 1000)"',
    approved: true,
    timeoutMs: 15000,
  });
  const probeElapsed = Date.now() - probeStart;
  assert.equal(probeRes.ok, true);
  assert.equal(probeRes.passed, true);
  assert.equal(probeRes.serverProbe, true);
  assert.equal(probeRes.timedOut, false);
  assert.equal(probeRes.exitCode, 0);
  assert.match(probeRes.stdout ?? '', /Running on http:\/\/127\.0\.0\.1:5000/);
  assert.match(probeRes.hint ?? '', /automatically stopped after the startup probe/i);
  assert.ok(probeElapsed < 6000, `Expected startup probe to stop quickly, took ${probeElapsed}ms`);

  // 5. Silent hanging command hits timeout, cleans up process tree, and returns actionable hint
  const timeoutStart = Date.now();
  const timeoutRes = await projectTools.runProjectCheck({
    command: 'node -e "setInterval(()=>{}, 1000)"',
    approved: true,
    timeoutMs: 1100,
  });
  const timeoutElapsed = Date.now() - timeoutStart;
  assert.equal(timeoutRes.ok, true);
  assert.equal(timeoutRes.passed, false);
  assert.equal(timeoutRes.timedOut, true);
  assert.match(timeoutRes.hint ?? '', /produced no output and timed out/i);
  assert.ok(timeoutElapsed < 4000, `Expected timeout cleanup to settle quickly, took ${timeoutElapsed}ms`);

  // 6. AbortSignal immediately cancels an in-flight command
  const ac = new AbortController();
  const abortStart = Date.now();
  setTimeout(() => ac.abort(), 300);
  const abortRes = await projectTools.runProjectCheck({
    command: 'node -e "setInterval(()=>{}, 1000)"',
    approved: true,
    timeoutMs: 15000,
    signal: ac.signal,
  });
  const abortElapsed = Date.now() - abortStart;
  assert.equal(abortRes.ok, true);
  assert.equal(abortRes.passed, false);
  assert.equal(abortRes.cancelled, true);
  assert.ok(abortElapsed < 3000, `Expected abort to terminate quickly, took ${abortElapsed}ms`);
});

test('delete_project_file strictly deletes regular files inside scoped directory, blocks escapes/dirs/symlinks/.git, and enforces confirmation', async () => {
  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-del-'));
  const rootDir = path.join(tempParent, 'repo');
  const outsideFile = path.join(tempParent, 'outside_secret.txt');
  fs.mkdirSync(path.join(rootDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, '.git'), { recursive: true });
  fs.writeFileSync(outsideFile, 'DO_NOT_DELETE', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'src', 'obsolete.ts'), 'export const old = 1;\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');

  // Create symlink pointing outside rootDir if OS permits
  const symlinkPath = path.join(rootDir, 'escape_link.txt');
  let createdSymlink = false;
  try {
    fs.symlinkSync(outsideFile, symlinkPath);
    createdSymlink = true;
  } catch {
    createdSymlink = false;
  }

  const apiApp = createApiApp();
  const apiServer = apiApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => apiServer.once('listening', resolve));
  const apiUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;

  try {
    // 1. Parser and permission policy checks
    const parsedDel = parseDeleteProjectFileArgs(JSON.stringify({ file_path: 'src/obsolete.ts' }));
    assert.equal(parsedDel.ok, true);
    if (parsedDel.ok) assert.equal(parsedDel.path, 'src/obsolete.ts');

    assert.equal(shouldAutoApproveToolAction('default', { kind: 'delete_project_file' }), false);
    assert.equal(shouldAutoApproveToolAction('auto', { kind: 'delete_project_file' }), false);
    assert.equal(shouldAutoApproveToolAction('turbo', { kind: 'delete_project_file' }), true);
    assert.equal(shouldAutoApproveToolAction('auto', { kind: 'delete_file' }), false);
    assert.equal(shouldAutoApproveToolAction('turbo', { kind: 'delete_file' }), true);
    assert.equal(typeof deleteProjectFileApi, 'function');
    assert.ok(DELETE_PROJECT_FILE_TOOL_NAME === 'delete_project_file');

    // 2. Unapproved delete fails (HTTP 403)
    const unapprovedResp = await fetch(`${apiUrl}/api/project/delete-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir, path: 'src/obsolete.ts', approved: false }),
    });
    assert.equal(unapprovedResp.status, 403);
    assert.equal(fs.existsSync(path.join(rootDir, 'src', 'obsolete.ts')), true);

    // 3. Traversal, outside path, project root, directory, .git, and symlink escapes are blocked
    for (const unsafePath of ['../outside_secret.txt', outsideFile, '.', '', 'src', '.git/HEAD']) {
      const blocked = projectTools.deleteProjectFile({
        rootDir,
        filePath: unsafePath,
        approved: true,
      });
      assert.equal(blocked.ok, false, `Expected deletion of '${unsafePath}' to be blocked`);
    }
    assert.equal(fs.existsSync(outsideFile), true);
    assert.equal(fs.existsSync(path.join(rootDir, '.git', 'HEAD')), true);
    assert.equal(fs.existsSync(path.join(rootDir, 'src')), true);

    if (createdSymlink) {
      const linkBlocked = projectTools.deleteProjectFile({
        rootDir,
        filePath: 'escape_link.txt',
        approved: true,
      });
      assert.equal(linkBlocked.ok, false);
      assert.equal(fs.existsSync(outsideFile), true);
    }

    // 4. Approved delete of regular file inside scoped directory succeeds via Express API
    const okResp = await fetch(`${apiUrl}/api/project/delete-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir, path: 'src/obsolete.ts', approved: true }),
    });
    assert.equal(okResp.status, 200);
    const okJson = (await okResp.json()) as { ok: boolean; path?: string; action?: string };
    assert.equal(okJson.ok, true);
    assert.equal(okJson.path, 'src/obsolete.ts');
    assert.equal(okJson.action, 'deleted');
    assert.equal(fs.existsSync(path.join(rootDir, 'src', 'obsolete.ts')), false);
    assert.equal(fs.existsSync(outsideFile), true);
  } finally {
    await closeHttp(apiServer);
    fs.rmSync(tempParent, { recursive: true, force: true });
  }
});

test('create_directory and move_project_file stay strictly scoped inside project root and honor approval', async () => {
  assert.equal(CREATE_DIRECTORY_TOOL_NAME, 'create_directory');
  assert.equal(MOVE_PROJECT_FILE_TOOL_NAME, 'move_project_file');
  assert.equal(typeof createProjectDirectoryApi, 'function');
  assert.equal(typeof moveProjectFileApi, 'function');

  // Argument parsing & aliases
  const parsedDir = parseCreateDirectoryArgs(
    JSON.stringify({ dir_path: 'src/utils/', move_files: ['a.ts', { from: 'b.ts', to: 'b_renamed.ts' }] }),
  );
  assert.equal(parsedDir.ok, true);
  if (parsedDir.ok) {
    assert.equal(parsedDir.path, 'src/utils/');
    assert.equal(parsedDir.moveFiles.length, 2);
  }

  const parsedMove = parseMoveProjectFileArgs(
    JSON.stringify({ from: 'src/old.ts', to: 'src/nested/new.ts', overwrite: true }),
  );
  assert.equal(parsedMove.ok, true);
  if (parsedMove.ok) {
    assert.equal(parsedMove.source, 'src/old.ts');
    assert.equal(parsedMove.destination, 'src/nested/new.ts');
    assert.equal(parsedMove.overwrite, true);
  }

  // Approval gating: default asks, auto auto-approves dir/move, turbo auto-approves all
  assert.equal(shouldAutoApproveToolAction('default', { kind: 'move_project_file' }), false);
  assert.equal(shouldAutoApproveToolAction('request_review', { kind: 'move_project_file' }), false);
  assert.equal(shouldAutoApproveToolAction('auto', { kind: 'move_project_file' }), true);
  assert.equal(shouldAutoApproveToolAction('turbo', { kind: 'move_project_file' }), true);
  assert.equal(shouldAutoApproveToolAction('default', { kind: 'create_directory' }), false);
  assert.equal(shouldAutoApproveToolAction('auto', { kind: 'create_directory' }), true);

  // Budget gating: excluded at 2048 context, included at >= 4096 context
  const scopedSettings = {
    projectTools: { enabled: true, rootDir: '/tmp/proj', runCheckEnabled: true },
    mcpServers: [],
  };
  const microTools = selectOptInLocalAndMcpTools(scopedSettings, 'agent', { modelContextLimit: 2048 }).definitions;
  assert.equal(microTools.some((t) => t.function.name === CREATE_DIRECTORY_TOOL_NAME), false);
  assert.equal(microTools.some((t) => t.function.name === MOVE_PROJECT_FILE_TOOL_NAME), false);
  const fullTools = selectOptInLocalAndMcpTools(scopedSettings, 'agent', { modelContextLimit: 8192 }).definitions;
  assert.equal(fullTools.some((t) => t.function.name === CREATE_DIRECTORY_TOOL_NAME), true);
  assert.equal(fullTools.some((t) => t.function.name === MOVE_PROJECT_FILE_TOOL_NAME), true);

  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-dir-test-'));
  const rootDir = path.join(tempParent, 'project');
  const outsideDir = path.join(tempParent, 'outside');
  fs.mkdirSync(path.join(rootDir, 'src'), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  const outsideFile = path.join(outsideDir, 'secret.txt');
  fs.writeFileSync(outsideFile, 'do not touch', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'a.ts'), 'export const a = 1;\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'b.ts'), 'export const b = 2;\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'src', 'existing.ts'), 'export const e = 3;\n', 'utf8');

  const apiApp = createApiApp();
  const apiServer = apiApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => apiServer.once('listening', () => resolve()));
  const address = apiServer.address();
  assert.ok(address && typeof address === 'object');
  const apiUrl = `http://127.0.0.1:${address.port}`;

  try {
    // Unapproved calls must fail with 403
    const unapprovedDirResp = await fetch(`${apiUrl}/api/project/create-directory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir, path: 'src/helpers', approved: false }),
    });
    assert.equal(unapprovedDirResp.status, 403);

    const unapprovedMoveResp = await fetch(`${apiUrl}/api/project/move-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir, source: 'a.ts', destination: 'src/a.ts', approved: false }),
    });
    assert.equal(unapprovedMoveResp.status, 403);

    // Escapes and protected .git must fail
    const escapeDir = projectTools.createProjectDirectory({
      rootDir,
      dirPath: '../outside/evil',
      approved: true,
    });
    assert.equal(escapeDir.ok, false);
    assert.equal(fs.existsSync(path.join(outsideDir, 'evil')), false);

    const gitDir = projectTools.createProjectDirectory({
      rootDir,
      dirPath: '.git/hooks',
      approved: true,
    });
    assert.equal(gitDir.ok, false);

    const fileCollisionDir = projectTools.createProjectDirectory({
      rootDir,
      dirPath: 'src/existing.ts',
      approved: true,
    });
    assert.equal(fileCollisionDir.ok, false);

    const escapeMove = projectTools.moveProjectFile({
      rootDir,
      sourcePath: '../outside/secret.txt',
      destinationPath: 'stolen.txt',
      approved: true,
    });
    assert.equal(escapeMove.ok, false);
    assert.equal(fs.existsSync(outsideFile), true);

    // Valid nested directory creation + move_files via Express API
    const createResp = await fetch(`${apiUrl}/api/project/create-directory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rootDir,
        path: 'src/utils/deep',
        moveFiles: ['a.ts', { source: 'b.ts', destination: 'b_mod.ts' }],
        approved: true,
      }),
    });
    assert.equal(createResp.status, 200);
    const createJson = (await createResp.json()) as {
      ok: boolean;
      path?: string;
      action?: string;
      moved?: Array<{ from: string; to: string }>;
    };
    assert.equal(createJson.ok, true);
    assert.equal(createJson.path, 'src/utils/deep');
    assert.equal(createJson.action, 'created');
    assert.equal(createJson.moved?.length, 2);
    assert.equal(fs.existsSync(path.join(rootDir, 'a.ts')), false);
    assert.equal(fs.existsSync(path.join(rootDir, 'b.ts')), false);
    assert.equal(fs.existsSync(path.join(rootDir, 'src', 'utils', 'deep', 'a.ts')), true);
    assert.equal(fs.existsSync(path.join(rootDir, 'src', 'utils', 'deep', 'b_mod.ts')), true);

    // Move file into an existing directory (basename preserved when destination has trailing slash or is dir)
    const moveIntoDirResp = await fetch(`${apiUrl}/api/project/move-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rootDir,
        source: 'src/existing.ts',
        destination: 'src/utils/deep',
        approved: true,
      }),
    });
    assert.equal(moveIntoDirResp.status, 200);
    const moveIntoJson = (await moveIntoDirResp.json()) as {
      ok: boolean;
      source?: string;
      destination?: string;
      action?: string;
    };
    assert.equal(moveIntoJson.ok, true);
    assert.equal(moveIntoJson.destination, 'src/utils/deep/existing.ts');
    assert.equal(fs.existsSync(path.join(rootDir, 'src', 'existing.ts')), false);
    assert.equal(fs.existsSync(path.join(rootDir, 'src', 'utils', 'deep', 'existing.ts')), true);

    // Rename & auto-create destination parent folder; reject moving directory into itself
    const renameResp = projectTools.moveProjectFile({
      rootDir,
      sourcePath: 'src/utils/deep/b_mod.ts',
      destinationPath: 'lib/core/b_final.ts',
      approved: true,
    });
    assert.equal(renameResp.ok, true);
    assert.equal(renameResp.destination, 'lib/core/b_final.ts');
    assert.equal(fs.existsSync(path.join(rootDir, 'lib', 'core', 'b_final.ts')), true);

    const selfMove = projectTools.moveProjectFile({
      rootDir,
      sourcePath: 'src/utils',
      destinationPath: 'src/utils/deep/sub',
      approved: true,
    });
    assert.equal(selfMove.ok, false);
  } finally {
    await closeHttp(apiServer);
    fs.rmSync(tempParent, { recursive: true, force: true });
  }
});

test('delete_directory and copy_project_file enforce strict root confinement, symlink/git safety, and approval', async () => {
  assert.equal(DELETE_DIRECTORY_TOOL_NAME, 'delete_directory');
  assert.equal(COPY_PROJECT_FILE_TOOL_NAME, 'copy_project_file');
  assert.equal(typeof deleteProjectDirectoryApi, 'function');
  assert.equal(typeof copyProjectFileApi, 'function');

  const parsedDel = parseDeleteDirectoryArgs(JSON.stringify({ folder: 'src/old', recursive: true }));
  assert.equal(parsedDel.ok, true);
  if (parsedDel.ok) {
    assert.equal(parsedDel.path, 'src/old');
    assert.equal(parsedDel.recursive, true);
  }

  const parsedCopy = parseCopyProjectFileArgs(
    JSON.stringify({ from: 'src/a.ts', to: 'backup/a.ts', overwrite: true }),
  );
  assert.equal(parsedCopy.ok, true);
  if (parsedCopy.ok) {
    assert.equal(parsedCopy.source, 'src/a.ts');
    assert.equal(parsedCopy.destination, 'backup/a.ts');
    assert.equal(parsedCopy.overwrite, true);
  }

  // Permission rules: delete_directory requires approval except turbo; copy_project_file auto-approves in auto & turbo
  assert.equal(shouldAutoApproveToolAction('default', { kind: 'delete_directory' }), false);
  assert.equal(shouldAutoApproveToolAction('auto', { kind: 'delete_directory' }), false);
  assert.equal(shouldAutoApproveToolAction('turbo', { kind: 'delete_directory' }), true);
  assert.equal(shouldAutoApproveToolAction('default', { kind: 'copy_project_file' }), false);
  assert.equal(shouldAutoApproveToolAction('auto', { kind: 'copy_project_file' }), true);
  assert.equal(shouldAutoApproveToolAction('turbo', { kind: 'copy_project_file' }), true);

  // Budget gating: excluded at <= 8192 to preserve 8K Turn-1 budget, included at 16384+
  const scopedSettings = {
    projectTools: { enabled: true, rootDir: '/tmp/proj', runCheckEnabled: true },
    mcpServers: [],
  };
  const tools8k = selectOptInLocalAndMcpTools(scopedSettings, 'agent', { modelContextLimit: 8192 }).definitions;
  assert.equal(tools8k.some((t) => t.function.name === DELETE_DIRECTORY_TOOL_NAME), false);
  assert.equal(tools8k.some((t) => t.function.name === COPY_PROJECT_FILE_TOOL_NAME), false);
  const tools16k = selectOptInLocalAndMcpTools(scopedSettings, 'agent', { modelContextLimit: 16384 }).definitions;
  assert.equal(tools16k.some((t) => t.function.name === DELETE_DIRECTORY_TOOL_NAME), true);
  assert.equal(tools16k.some((t) => t.function.name === COPY_PROJECT_FILE_TOOL_NAME), true);

  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-deldir-copy-'));
  const rootDir = path.join(tempParent, 'project');
  const outsideDir = path.join(tempParent, 'outside');
  fs.mkdirSync(path.join(rootDir, 'src', 'empty_dir'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'src', 'nested', 'deep'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, '.git'), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'src', 'template.ts'), 'export const tpl = 42;\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'src', 'nested', 'deep', 'item.ts'), 'export const x = 1;\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
  const outsideFile = path.join(outsideDir, 'outside.txt');
  fs.writeFileSync(outsideFile, 'outside', 'utf8');

  const apiApp = createApiApp();
  const apiServer = apiApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => apiServer.once('listening', resolve));
  const apiUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;

  try {
    // 1. Unapproved calls rejected with 403
    const unapprovedDelDir = await fetch(`${apiUrl}/api/project/delete-directory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir, path: 'src/empty_dir', approved: false }),
    });
    assert.equal(unapprovedDelDir.status, 403);

    const unapprovedCopy = await fetch(`${apiUrl}/api/project/copy-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rootDir,
        source: 'src/template.ts',
        destination: 'src/copy.ts',
        approved: false,
      }),
    });
    assert.equal(unapprovedCopy.status, 403);

    // 2. Root, .git, escapes, and file-as-dir must fail
    assert.equal(
      projectTools.deleteProjectDirectory({ rootDir, dirPath: '.', approved: true }).ok,
      false,
    );
    assert.equal(
      projectTools.deleteProjectDirectory({ rootDir, dirPath: '.git', recursive: true, approved: true }).ok,
      false,
    );
    assert.equal(
      projectTools.deleteProjectDirectory({ rootDir, dirPath: '../outside', recursive: true, approved: true }).ok,
      false,
    );
    assert.equal(
      projectTools.deleteProjectDirectory({ rootDir, dirPath: 'src/template.ts', approved: true }).ok,
      false,
    );
    assert.equal(fs.existsSync(outsideFile), true);

    // 3. Copy file into new nested folder & into existing folder via API; reject collision unless overwrite
    const copyResp = await fetch(`${apiUrl}/api/project/copy-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rootDir,
        source: 'src/template.ts',
        destination: 'copies/sub/template_copy.ts',
        approved: true,
      }),
    });
    assert.equal(copyResp.status, 200);
    const copyJson = (await copyResp.json()) as { ok: boolean; destination?: string; action?: string };
    assert.equal(copyJson.ok, true);
    assert.equal(copyJson.destination, 'copies/sub/template_copy.ts');
    assert.equal(copyJson.action, 'copied');
    assert.equal(fs.existsSync(path.join(rootDir, 'src', 'template.ts')), true);
    assert.equal(
      fs.readFileSync(path.join(rootDir, 'copies', 'sub', 'template_copy.ts'), 'utf8'),
      'export const tpl = 42;\n',
    );

    const collision = projectTools.copyProjectFile({
      rootDir,
      sourcePath: 'src/nested/deep/item.ts',
      destinationPath: 'copies/sub/template_copy.ts',
      overwrite: false,
      approved: true,
    });
    assert.equal(collision.ok, false);

    // 4. Empty directory deletes cleanly without recursive; non-empty requires recursive: true
    const delEmpty = projectTools.deleteProjectDirectory({
      rootDir,
      dirPath: 'src/empty_dir',
      recursive: false,
      approved: true,
    });
    assert.equal(delEmpty.ok, true);
    assert.equal(fs.existsSync(path.join(rootDir, 'src', 'empty_dir')), false);

    const delNonEmptyBlocked = projectTools.deleteProjectDirectory({
      rootDir,
      dirPath: 'src/nested',
      recursive: false,
      approved: true,
    });
    assert.equal(delNonEmptyBlocked.ok, false);

    const delRecResp = await fetch(`${apiUrl}/api/project/delete-directory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rootDir,
        path: 'src/nested',
        recursive: true,
        approved: true,
      }),
    });
    assert.equal(delRecResp.status, 200);
    const delRecJson = (await delRecResp.json()) as {
      ok: boolean;
      removedFiles?: number;
      removedDirs?: number;
    };
    assert.equal(delRecJson.ok, true);
    assert.equal(delRecJson.removedFiles, 1);
    assert.equal(delRecJson.removedDirs, 1);
    assert.equal(fs.existsSync(path.join(rootDir, 'src', 'nested')), false);
  } finally {
    await closeHttp(apiServer);
    fs.rmSync(tempParent, { recursive: true, force: true });
  }
});

test('find_files and read_files_batch support globs, multi-file reads, and strict root boundary', async () => {
  assert.equal(FIND_FILES_TOOL_NAME, 'find_files');
  assert.equal(READ_FILES_BATCH_TOOL_NAME, 'read_files_batch');
  assert.equal(typeof findProjectFilesApi, 'function');
  assert.equal(typeof readProjectFilesBatchApi, 'function');

  const parsedFind = parseFindFilesArgs(JSON.stringify({ glob: '*.test.ts', limit: 25 }));
  assert.equal(parsedFind.ok, true);
  if (parsedFind.ok) {
    assert.equal(parsedFind.pattern, '*.test.ts');
    assert.equal(parsedFind.maxResults, 25);
  }

  const parsedBatch = parseReadFilesBatchArgs(
    JSON.stringify({
      files: ['src/a.ts', { path: 'src/b.ts', start_line: 2, end_line: 4 }],
      max_lines_per_file: 40,
    }),
  );
  assert.equal(parsedBatch.ok, true);
  if (parsedBatch.ok) {
    assert.equal(parsedBatch.files.length, 2);
    assert.equal(parsedBatch.files[1].startLine, 2);
    assert.equal(parsedBatch.files[1].endLine, 4);
    assert.equal(parsedBatch.maxLinesPerFile, 40);
  }

  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-find-batch-'));
  const rootDir = path.join(tempParent, 'repo');
  fs.mkdirSync(path.join(rootDir, 'src', 'routes'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'node_modules', 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'src', 'routes', 'auth.ts'), 'line1\nline2\nline3\nline4\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'src', 'routes', 'auth.test.ts'), 'test1\ntest2\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'node_modules', 'pkg', 'ignored.test.ts'), 'skip\n', 'utf8');

  const apiApp = createApiApp();
  const apiServer = apiApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => apiServer.once('listening', resolve));
  const apiUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;

  try {
    // find_files matches glob & ignores node_modules
    const findResp = await fetch(`${apiUrl}/api/project/find-files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir, pattern: '*.test.ts' }),
    });
    assert.equal(findResp.status, 200);
    const findJson = (await findResp.json()) as {
      ok: boolean;
      count?: number;
      entries?: Array<{ path: string }>;
    };
    assert.equal(findJson.ok, true);
    assert.equal(findJson.count, 1);
    assert.equal(findJson.entries?.[0]?.path, 'src/routes/auth.test.ts');

    // Path glob with ** matches deeply
    const deepGlob = projectTools.findFilesInProject({
      rootDir,
      pattern: 'src/**/auth*',
    });
    assert.equal(deepGlob.ok, true);
    assert.equal(deepGlob.count, 2);

    // read_files_batch reads valid files & flags escaped paths per-item cleanly
    const batchResp = await fetch(`${apiUrl}/api/project/read-batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rootDir,
        files: [
          { path: 'src/routes/auth.ts', startLine: 2, endLine: 3 },
          'src/routes/auth.test.ts',
          '../outside.txt',
        ],
      }),
    });
    assert.equal(batchResp.status, 200);
    const batchJson = (await batchResp.json()) as {
      ok: boolean;
      count?: number;
      succeeded?: number;
      results?: Array<{ ok: boolean; path?: string; content?: string; error?: string }>;
    };
    assert.equal(batchJson.ok, true);
    assert.equal(batchJson.count, 3);
    assert.equal(batchJson.succeeded, 2);
    assert.match(batchJson.results?.[0]?.content ?? '', /2: line2/);
    assert.match(batchJson.results?.[1]?.content ?? '', /1: test1/);
    assert.equal(batchJson.results?.[2]?.ok, false);
  } finally {
    await closeHttp(apiServer);
    fs.rmSync(tempParent, { recursive: true, force: true });
  }
});

test('git_status, git_diff, and git_log enforce repo-root scoping, block parent repo escape, and inspect commits/changes', async () => {
  assert.equal(GIT_STATUS_TOOL_NAME, 'git_status');
  assert.equal(GIT_DIFF_TOOL_NAME, 'git_diff');
  assert.equal(GIT_LOG_TOOL_NAME, 'git_log');
  assert.equal(typeof gitProjectStatusApi, 'function');
  assert.equal(typeof gitProjectDiffApi, 'function');
  assert.equal(typeof gitProjectLogApi, 'function');

  assert.equal(parseGitStatusArgs(JSON.stringify({ path: 'src' })).subdir, 'src');
  assert.equal(parseGitDiffArgs(JSON.stringify({ file: 'app.ts', staged: true })).staged, true);
  assert.equal(parseGitLogArgs(JSON.stringify({ n: 5, file: 'app.ts' })).limit, 5);

  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-git-tools-'));
  const rootDir = path.join(tempParent, 'repo');
  const subOnlyDir = path.join(rootDir, 'nested');
  fs.mkdirSync(subOnlyDir, { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'app.ts'), 'export const v = 1;\n', 'utf8');
  fs.writeFileSync(path.join(subOnlyDir, 'mod.ts'), 'export const m = 1;\n', 'utf8');

  execFileSync('git', ['init'], { cwd: rootDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: rootDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: rootDir, stdio: 'ignore' });
  execFileSync('git', ['add', '.'], { cwd: rootDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'initial commit'], { cwd: rootDir, stdio: 'ignore' });

  // Modify tracked file and add untracked file
  fs.writeFileSync(path.join(rootDir, 'app.ts'), 'export const v = 2;\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'extra.txt'), 'untracked\n', 'utf8');

  const apiApp = createApiApp();
  const apiServer = apiApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => apiServer.once('listening', resolve));
  const apiUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;

  try {
    // Subfolder inside a parent repo must reject parent-repo git exposure
    const nestedBoundaryErr = projectTools.getProjectGitStatus({ rootDir: subOnlyDir });
    assert.equal(nestedBoundaryErr.ok, false);
    assert.match(nestedBoundaryErr.error ?? '', /outside/i);

    // Path traversal blocked
    const escapeDiff = projectTools.getProjectGitDiff({ rootDir, filePath: '../outside.txt' });
    assert.equal(escapeDiff.ok, false);

    // Status via API
    const statusResp = await fetch(`${apiUrl}/api/project/git-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir }),
    });
    assert.equal(statusResp.status, 200);
    const statusJson = (await statusResp.json()) as {
      ok: boolean;
      count?: number;
      changes?: Array<{ status: string; path: string }>;
    };
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.count, 2);

    // Diff via API
    const diffResp = await fetch(`${apiUrl}/api/project/git-diff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir, path: 'app.ts' }),
    });
    assert.equal(diffResp.status, 200);
    const diffJson = (await diffResp.json()) as { ok: boolean; empty?: boolean; diff?: string };
    assert.equal(diffJson.ok, true);
    assert.equal(diffJson.empty, false);
    assert.match(diffJson.diff ?? '', /\+export const v = 2;/);

    // Log via API
    const logResp = await fetch(`${apiUrl}/api/project/git-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir, limit: 5 }),
    });
    assert.equal(logResp.status, 200);
    const logJson = (await logResp.json()) as {
      ok: boolean;
      count?: number;
      commits?: Array<{ hash: string; subject: string }>;
    };
    assert.equal(logJson.ok, true);
    assert.equal(logJson.count, 1);
    assert.equal(logJson.commits?.[0]?.subject, 'initial commit');
  } finally {
    await closeHttp(apiServer);
    fs.rmSync(tempParent, { recursive: true, force: true });
  }
});

test('inspect_media extracts image/structured metadata and revert_project_changes restores file snapshots', async () => {
  assert.equal(INSPECT_MEDIA_TOOL_NAME, 'inspect_media');
  assert.equal(REVERT_PROJECT_CHANGES_TOOL_NAME, 'revert_project_changes');
  assert.equal(typeof inspectProjectMediaApi, 'function');
  assert.equal(typeof revertProjectChangesApi, 'function');

  assert.equal(parseInspectMediaArgs(JSON.stringify({ file: 'logo.png' })).ok, true);
  assert.equal(parseRevertProjectChangesArgs(JSON.stringify({ steps: 2, file: 'a.ts' })).steps, 2);
  assert.equal(shouldAutoApproveToolAction('default', { kind: 'revert_project_changes' }), false);
  assert.equal(shouldAutoApproveToolAction('auto', { kind: 'revert_project_changes' }), true);

  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-media-revert-'));
  const rootDir = path.join(tempParent, 'repo');
  fs.mkdirSync(path.join(rootDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'app.ts'), 'export const step = 0;\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'data.csv'), 'id,name,role\n1,Alice,admin\n', 'utf8');
  fs.writeFileSync(
    path.join(rootDir, 'assets', 'icon.svg'),
    '<svg width="64" height="32" viewBox="0 0 64 32"></svg>',
    'utf8',
  );
  // Minimal PNG header (8-byte sig + IHDR chunk with 320x240 big-endian dimensions)
  const pngBuf = Buffer.alloc(32);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(pngBuf, 0);
  pngBuf.write('IHDR', 12, 'ascii');
  pngBuf.writeUInt32BE(320, 16);
  pngBuf.writeUInt32BE(240, 20);
  fs.writeFileSync(path.join(rootDir, 'assets', 'banner.png'), pngBuf);

  const apiApp = createApiApp();
  const apiServer = apiApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => apiServer.once('listening', resolve));
  const apiUrl = `http://127.0.0.1:${(apiServer.address() as AddressInfo).port}`;

  try {
    // 1. Inspect PNG, SVG, and CSV via API; block traversal
    const escMedia = projectTools.inspectProjectMedia({ rootDir, filePath: '../secret.png' });
    assert.equal(escMedia.ok, false);

    const pngResp = await fetch(`${apiUrl}/api/project/inspect-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir, path: 'assets/banner.png' }),
    });
    assert.equal(pngResp.status, 200);
    const pngJson = (await pngResp.json()) as {
      ok: boolean;
      kind?: string;
      width?: number;
      height?: number;
      isBinary?: boolean;
    };
    assert.equal(pngJson.ok, true);
    assert.equal(pngJson.kind, 'image/png');
    assert.equal(pngJson.width, 320);
    assert.equal(pngJson.height, 240);
    assert.equal(pngJson.isBinary, true);

    const svgMeta = projectTools.inspectProjectMedia({ rootDir, filePath: 'assets/icon.svg' });
    assert.equal(svgMeta.ok, true);
    assert.equal(svgMeta.kind, 'image/svg+xml');
    assert.equal(svgMeta.width, '64');
    assert.equal(svgMeta.height, '32');

    const csvMeta = projectTools.inspectProjectMedia({ rootDir, filePath: 'data.csv' });
    assert.equal(csvMeta.ok, true);
    assert.deepEqual(csvMeta.columns, ['id', 'name', 'role']);

    // 2. Mutate, create, and delete files -> revert requires Allow (403 without approved) & restores cleanly
    const writeNew = projectTools.writeProjectFile({
      rootDir,
      filePath: 'created_temp.ts',
      content: 'export const tmp = 1;\n',
      approved: true,
    });
    assert.equal(writeNew.ok, true);
    const editApp = projectTools.writeProjectFile({
      rootDir,
      filePath: 'app.ts',
      content: 'export const step = 99;\n',
      approved: true,
    });
    assert.equal(editApp.ok, true);

    const unapprovedRev = await fetch(`${apiUrl}/api/project/revert-changes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir, steps: 1, approved: false }),
    });
    assert.equal(unapprovedRev.status, 403);

    const rev1Resp = await fetch(`${apiUrl}/api/project/revert-changes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootDir, steps: 2, approved: true }),
    });
    assert.equal(rev1Resp.status, 200);
    const revJson = (await rev1Resp.json()) as {
      ok: boolean;
      revertedCount?: number;
      restoredPaths?: string[];
      deletedPaths?: string[];
    };
    assert.equal(revJson.ok, true);
    assert.equal(revJson.revertedCount, 2);
    assert.equal(fs.readFileSync(path.join(rootDir, 'app.ts'), 'utf8'), 'export const step = 0;\n');
    assert.equal(fs.existsSync(path.join(rootDir, 'created_temp.ts')), false);
  } finally {
    await closeHttp(apiServer);
    fs.rmSync(tempParent, { recursive: true, force: true });
  }
});

test('searchInProjectFiles searches large (>512KB) project files with regex and contextLines', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-big-search-'));
  try {
    const bigLines: string[] = [];
    for (let i = 0; i < 12_000; i++) {
      if (i === 9500) {
        bigLines.push('const TARGET_KEYWORD_9500 = "found_in_large_file"; // magic-line');
      } else {
        bigLines.push(`// padding line ${i + 1}: ${'x'.repeat(55)}`);
      }
    }
    const bigPath = path.join(tempRoot, 'huge_bundle.ts');
    fs.writeFileSync(bigPath, bigLines.join('\n'), 'utf8');
    assert.ok(fs.statSync(bigPath).size > 600 * 1024);

    const res = projectTools.searchInProjectFiles({
      rootDir: tempRoot,
      subdir: 'huge_bundle.ts',
      query: 'TARGET_KEYWORD_\\d+',
      regex: true,
      contextLines: 1,
    });
    assert.equal(res.ok, true);
    assert.equal(res.filesSearched, 1);
    assert.equal(res.matches.length, 1);
    assert.equal(res.matches[0].line, 9501);
    assert.ok(res.matches[0].text.includes('found_in_large_file'));
    assert.equal(res.matches[0].contextBefore?.[0]?.line, 9500);
    assert.equal(res.matches[0].contextAfter?.[0]?.line, 9502);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
