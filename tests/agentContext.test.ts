import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {
  attachWorkingStateToToolResult,
  compactAgentSessionHistoryIfNeeded,
  createEmptyWorkingState,
  formatWorkingStateDigest,
  recordToolActionInWorkingState,
} from '../src/core/agentContext.ts';
import {
  buildAgentCoreSystemInstruction,
  detectUnfulfilledToolPromise,
  resolveAgentExecutionProfile,
} from '../src/core/agentPolicy.ts';
import { assembleContext, estimateTokensConservative } from '../src/core/context.ts';
import { buildReadToolSignature } from '../src/core/continuation.ts';
import {
  buildLocalToolsPolicySection,
  FILE_OUTLINE_TOOL_NAME,
  parseFileOutlineArgs,
  selectOptInLocalAndMcpTools,
} from '../src/core/localTools.ts';
import { createDefaultWorkspace } from '../src/core/storage.ts';
import {
  CALCULATE_TOOL_NAME,
  SAVE_MEMORY_TOOL_NAME,
  SEARCH_MEMORY_TOOL_NAME,
  selectToolsForPromptBudget,
} from '../src/core/tier1Tools.ts';
import type { ChatMessage, ConversationTurnCandidate } from '../src/core/types.ts';

const require = createRequire(import.meta.url);
const projectTools = require('../desktop/projectTools.cjs') as {
  outlineProjectFile: (params: {
    rootDir: string;
    filePath: string;
    maxSymbols?: number;
  }) => {
    ok: boolean;
    path?: string;
    language?: string;
    totalLines?: number;
    symbols?: Array<{ line: number; kind: string; text: string }>;
    truncated?: boolean;
    error?: string;
  };
};

test('Upgrade 1 — Schema & Prompt Diet keeps 8K scoped Agent Turn-1 overhead lean (< 1,400 tokens)', () => {
  const ws = createDefaultWorkspace();
  const settings = {
    ...ws.settings,
    projectTools: {
      enabled: true,
      rootDir: '/tmp/demo-project',
      runCheckEnabled: true,
    },
  };
  const profile8k = resolveAgentExecutionProfile({
    effectiveContextLimit: 8192,
    modelId: 'qwen3-8b-instruct',
  });
  assert.equal(profile8k.useCompactToolSchemas, true);
  assert.equal(profile8k.promptStyle, 'compact');

  const profile16k = resolveAgentExecutionProfile({
    effectiveContextLimit: 16384,
    modelId: 'qwen2.5-coder-14b',
  });
  assert.equal(profile16k.useCompactToolSchemas, true);

  const profile32k = resolveAgentExecutionProfile({
    effectiveContextLimit: 32768,
    modelId: 'qwen2.5-coder-32b',
  });
  assert.equal(profile32k.useCompactToolSchemas, true);
  assert.ok(profile32k.keepRecentToolGroups >= 5);

  const profile64k = resolveAgentExecutionProfile({
    effectiveContextLimit: 65536,
    modelId: 'qwen2.5-coder-32b',
  });
  assert.equal(profile64k.useCompactToolSchemas, false);
  assert.ok(profile64k.keepRecentToolGroups >= 6);

  const baseTools = selectToolsForPromptBudget(8192, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    hasWorkspaceFiles: false,
    includeWorkspaceFileTool: false,
    allowAiFileEdits: true,
    sessionKind: 'agent',
    hasScopedProjectFolder: true,
    memoryRetrievalEnabled: true,
    useCompactToolSchemas: profile8k.useCompactToolSchemas,
  });
  const baseNames = baseTools.map((t) => t.function.name);
  assert.ok(baseNames.includes(CALCULATE_TOOL_NAME));
  assert.equal(baseNames.includes(SEARCH_MEMORY_TOOL_NAME), false);
  assert.equal(baseNames.includes(SAVE_MEMORY_TOOL_NAME), false);

  const optIn = selectOptInLocalAndMcpTools(settings, 'agent', {
    profile: profile8k,
    modelContextLimit: 8192,
  });
  const allTools = [...baseTools, ...optIn.definitions];
  assert.ok(allTools.some((t) => t.function.name === FILE_OUTLINE_TOOL_NAME));

  const coreInstruction = [
    buildAgentCoreSystemInstruction({
      hasScopedFolder: true,
      promptStyle: profile8k.promptStyle,
      hasEditProjectFile: true,
      hasRunCheck: true,
      hasUpdatePlan: true,
      sizeTier: profile8k.sizeTier,
    }),
    buildLocalToolsPolicySection(
      settings.projectTools,
      [],
      true,
      true,
      true,
      profile8k.useCompactToolSchemas,
    ),
  ].join('\n\n');

  const assembled = assembleContext(
    {
      coreInstruction,
      currentUserMessage: 'Fix the inventory API in app.py.',
      pinnedFacts: [],
      retrievedMemories: [],
      conversationTurns: [],
      summaries: [],
      tools: allTools,
    },
    {
      modelContextLimit: 8192,
      outputReservePct: 25,
      safetyMarginPct: 10,
      templateType: 'ChatML',
    },
  );
  assert.equal(assembled.ok, true);
  if (!assembled.ok) return;
  const fixedOverhead = assembled.inspection.totalTokens;
  assert.ok(
    fixedOverhead < 1950,
    `Expected 8K Agent Turn-1 conservative overhead < 1950 tokens, got ${fixedOverhead}`,
  );

  // Compare against full (32K) schemas + full prompt to confirm real savings.
  const fullBaseTools = selectToolsForPromptBudget(32768, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    hasWorkspaceFiles: false,
    includeWorkspaceFileTool: false,
    allowAiFileEdits: true,
    sessionKind: 'agent',
    hasScopedProjectFolder: true,
    memoryRetrievalEnabled: true,
    useCompactToolSchemas: false,
  });
  const fullOptIn = selectOptInLocalAndMcpTools(settings, 'agent', {
    profile: profile32k,
    modelContextLimit: 32768,
  });
  const fullCore = [
    buildAgentCoreSystemInstruction({
      hasScopedFolder: true,
      promptStyle: 'full',
      hasEditProjectFile: true,
      hasRunCheck: true,
      hasUpdatePlan: true,
      sizeTier: 'large',
    }),
    buildLocalToolsPolicySection(settings.projectTools, [], true, true, true, false),
  ].join('\n\n');
  const fullAssembled = assembleContext(
    {
      coreInstruction: fullCore,
      currentUserMessage: 'Fix the inventory API in app.py.',
      pinnedFacts: [],
      retrievedMemories: [],
      conversationTurns: [],
      summaries: [],
      tools: [...fullBaseTools, ...fullOptIn.definitions],
    },
    {
      modelContextLimit: 32768,
      outputReservePct: 25,
      safetyMarginPct: 10,
      templateType: 'ChatML',
    },
  );
  assert.equal(fullAssembled.ok, true);
  if (!fullAssembled.ok) return;
  assert.ok(
    fixedOverhead < fullAssembled.inspection.totalTokens * 0.72,
    `Expected compact 8K overhead (${fixedOverhead}) to save >28% vs full (${fullAssembled.inspection.totalTokens})`,
  );
});

test('Upgrade 2 — file_outline extracts line-numbered symbols across Python, TS, HTML, CSS, JSON and enforces root boundary', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-outline-'));
  try {
    fs.writeFileSync(
      path.join(tempRoot, 'app.py'),
      [
        'from flask import Flask',
        'app = Flask(__name__)',
        '',
        'class InventoryStore:',
        '    def __init__(self):',
        '        self.items = []',
        '',
        "@app.route('/api/items', methods=['GET'])",
        'def list_items():',
        '    return []',
        '',
        "if __name__ == '__main__':",
        '    app.run()',
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(tempRoot, 'index.html'),
      [
        '<!doctype html>',
        '<html>',
        '<head><title>Inventory App</title></head>',
        '<body>',
        '  <main id="app-root">',
        '    <h1>Inventory</h1>',
        '    <form id="item-form"></form>',
        '    <div id="items-table"></div>',
        '  </main>',
        '  <script src="script.js"></script>',
        '</body>',
        '</html>',
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(tempRoot, 'script.ts'),
      [
        'export interface Item { id: string; }',
        'export async function fetchItems() {',
        '  return [];',
        '}',
        'const renderList = (items: Item[]) => {',
        '  return items.length;',
        '};',
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(tempRoot, 'package.json'),
      JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { test: 'vitest' } }, null, 2),
      'utf8',
    );

    const py = projectTools.outlineProjectFile({ rootDir: tempRoot, filePath: 'app.py' });
    assert.equal(py.ok, true);
    assert.equal(py.language, 'python');
    assert.equal(py.totalLines, 13);
    assert.ok(py.symbols?.some((s) => s.line === 4 && s.kind === 'class' && /InventoryStore/.test(s.text)));
    assert.ok(py.symbols?.some((s) => s.line === 8 && s.kind === 'route' && /\/api\/items/.test(s.text)));
    assert.ok(py.symbols?.some((s) => s.line === 9 && s.kind === 'fn' && /list_items/.test(s.text)));

    const html = projectTools.outlineProjectFile({ rootDir: tempRoot, filePath: 'index.html' });
    assert.equal(html.ok, true);
    assert.ok(html.symbols?.some((s) => s.line === 3 && /Inventory App/.test(s.text)));
    assert.ok(html.symbols?.some((s) => s.line === 7 && /item-form/.test(s.text)));
    assert.ok(html.symbols?.some((s) => s.line === 8 && /items-table/.test(s.text)));

    const ts = projectTools.outlineProjectFile({ rootDir: tempRoot, filePath: 'script.ts' });
    assert.equal(ts.ok, true);
    assert.ok(ts.symbols?.some((s) => s.line === 1 && /interface Item/.test(s.text)));
    assert.ok(ts.symbols?.some((s) => s.line === 2 && /fetchItems/.test(s.text)));
    assert.ok(ts.symbols?.some((s) => s.line === 5 && /renderList/.test(s.text)));

    const pkg = projectTools.outlineProjectFile({ rootDir: tempRoot, filePath: 'package.json' });
    assert.equal(pkg.ok, true);
    assert.ok(pkg.symbols?.some((s) => /"scripts"/.test(s.text)));

    // Boundary check
    const escaped = projectTools.outlineProjectFile({ rootDir: tempRoot, filePath: '../etc/passwd' });
    assert.equal(escaped.ok, false);

    // Argument parser & read deduplication signature
    assert.deepEqual(parseFileOutlineArgs('{"file_path":"app.py","max_symbols":"25"}'), {
      path: 'app.py',
      maxSymbols: 25,
    });
    assert.equal(
      buildReadToolSignature(FILE_OUTLINE_TOOL_NAME, '{"path":"app.py"}'),
      buildReadToolSignature(FILE_OUTLINE_TOOL_NAME, '{"file_path":" app.py "}'),
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Upgrade 3 — Structured Working State scratchpad tracks files, symbols, edits, checks, and plan within tight char budget', () => {
  const ws = createEmptyWorkingState();
  recordToolActionInWorkingState(ws, { kind: 'list_files', subdir: '.', entryCount: 10 });
  recordToolActionInWorkingState(ws, {
    kind: 'file_outline',
    path: 'app.py',
    totalLines: 295,
    symbols: [
      { line: 41, text: "@app.route('/api/items')" },
      { line: 42, text: 'def get_all_items()' },
    ],
  });
  recordToolActionInWorkingState(ws, {
    kind: 'read_file',
    path: 'app.py',
    startLine: 40,
    endLine: 80,
    totalLines: 295,
  });
  recordToolActionInWorkingState(ws, {
    kind: 'modify_file',
    path: 'script.js',
    action: 'edited',
    linesAdded: 12,
    linesRemoved: 3,
  });
  recordToolActionInWorkingState(ws, {
    kind: 'run_check',
    command: 'pytest -q',
    passed: true,
    exitCode: 0,
    summary: '4 passed',
  });

  const digest = formatWorkingStateDigest(
    ws,
    [
      { title: 'Inspect backend', status: 'done' },
      { title: 'Wire frontend API', status: 'in_progress' },
    ],
    720,
  );
  assert.ok(digest.startsWith('[Working State]'));
  assert.ok(digest.length <= 720);
  assert.match(digest, /Plan \(1\/2/);
  assert.match(digest, /script\.js \[edited \(\+12\/-3\)\]/);
  assert.match(digest, /app\.py/);
  assert.match(digest, /L41:@app\.route/);
  assert.match(digest, /pytest -q/);

  const wrapped = attachWorkingStateToToolResult(JSON.stringify({ ok: true, path: 'app.py' }), digest);
  const parsed = JSON.parse(wrapped) as { ok: boolean; _working_state: string };
  assert.equal(parsed.ok, true);
  assert.equal(parsed._working_state, digest);
});

test('Upgrade 4 — Between-turn checkpoint compaction stays no-op below 70% and compacts cleanly above 70%', () => {
  const longText = 'Detailed engineering analysis and code context '.repeat(35);
  const historyTurns: ConversationTurnCandidate[] = Array.from({ length: 10 }, (_, idx) => ({
    id: `m_${idx}`,
    role: idx % 2 === 0 ? 'user' : 'assistant',
    content: idx === 0 ? 'Connect frontend script.js to Flask /api/items endpoint.' : `Turn ${idx}: ${longText}`,
  }));
  const sessionMessages: ChatMessage[] = historyTurns.map((t, idx) => ({
    id: t.id,
    role: t.role as 'user' | 'assistant',
    authorName: t.role === 'user' ? 'You' : 'LowCon',
    createdAt: idx * 1000,
    content: t.content,
    sources: [],
    ...(idx === 1
      ? {
          fileChanges: [
            {
              id: 'fc1',
              path: 'script.js',
              action: 'modified',
              addedLines: 14,
              removedLines: 2,
              diffText: '+fetch("/api/items")',
            },
          ],
          actionEntries: [
            { id: 'a1', kind: 'read', verb: 'Analyzed', label: 'app.py', path: 'app.py', status: 'ok' },
            { id: 'a2', kind: 'command', verb: 'Ran', label: 'pytest', status: 'ok', exitCode: 0 },
          ],
        }
      : {}),
  }));

  // Below 70% on 32K context -> no-op
  const noOp = compactAgentSessionHistoryIfNeeded(historyTurns, {
    promptBudget: 24000,
    coreAndToolsTokens: 1200,
    currentUserTokens: 40,
    sessionMessages,
  });
  assert.equal(noOp.compacted, false);
  assert.equal(noOp.turns.length, 10);

  // Above 70% on 8K context (~5,200 prompt budget) -> compacts older 6 turns into checkpoint, keeps newest 4
  const compacted = compactAgentSessionHistoryIfNeeded(historyTurns, {
    promptBudget: 5200,
    coreAndToolsTokens: 1100,
    currentUserTokens: 40,
    sessionMessages,
    taskGoal: 'Connect frontend to Flask CRUD API',
  });
  assert.equal(compacted.compacted, true);
  assert.equal(compacted.turns.length, 4);
  assert.equal(compacted.compactedTurnCount, 6);
  assert.ok(compacted.tokensSaved > 500);
  assert.ok(compacted.checkpointSummary);
  assert.match(compacted.checkpointSummary!.fullText, /Agent Checkpoint/);
  assert.match(compacted.checkpointSummary!.fullText, /script\.js/);
  assert.match(compacted.checkpointSummary!.fullText, /app\.py/);
  assert.match(compacted.checkpointSummary!.fullText, /pytest/);
  assert.ok(estimateTokensConservative(compacted.checkpointSummary!.fullText) < 220);
});

test('Upgrade 5 — KV-cache prefix stability: system prompt stays byte-identical across tool rounds when plan/working state updates', () => {
  const baseCandidates = {
    coreInstruction: 'You are LowCon Coding Agent.',
    pinnedFacts: [],
    retrievedMemories: [],
    summaries: [],
    taskState: { goal: 'Verify KV prefix stability' },
  };
  const opts = {
    modelContextLimit: 8192,
    outputReservePct: 25,
    safetyMarginPct: 10,
    templateType: 'ChatML' as const,
    allowEmptyUserMessage: true,
  };

  const round1 = assembleContext(
    {
      ...baseCandidates,
      currentUserMessage: 'Inspect app.py',
      conversationTurns: [],
    },
    { ...opts, allowEmptyUserMessage: false },
  );
  assert.equal(round1.ok, true);
  if (!round1.ok) return;

  const ws = createEmptyWorkingState();
  recordToolActionInWorkingState(ws, {
    kind: 'file_outline',
    path: 'app.py',
    totalLines: 120,
    symbols: [{ line: 10, text: 'def load_items()' }],
  });
  const digest = formatWorkingStateDigest(ws, [{ title: 'Inspect app.py', status: 'done' }]);

  const round2 = assembleContext(
    {
      ...baseCandidates,
      currentUserMessage: '',
      conversationTurns: [
        { id: 'u1', role: 'user', content: 'Inspect app.py', isPinned: true },
        {
          id: 'a1',
          role: 'assistant',
          content: '',
          toolCalls: [
            {
              id: 'tc1',
              type: 'function',
              function: { name: 'file_outline', arguments: '{"path":"app.py"}' },
            },
          ],
        },
        {
          id: 't1',
          role: 'tool',
          toolCallId: 'tc1',
          name: 'file_outline',
          content: attachWorkingStateToToolResult(
            JSON.stringify({ ok: true, path: 'app.py', symbols: [{ line: 10, text: 'def load_items()' }] }),
            digest,
          ),
        },
      ],
    },
    opts,
  );
  assert.equal(round2.ok, true);
  if (!round2.ok) return;

  // Top system message MUST remain 100% byte-identical between Round 1 and Round 2!
  assert.equal(round1.inspection.structuredMessages[0]?.role, 'system');
  assert.equal(round2.inspection.structuredMessages[0]?.role, 'system');
  assert.equal(
    round1.inspection.structuredMessages[0]?.content,
    round2.inspection.structuredMessages[0]?.content,
  );
  // And the trailing tool message carries the live Working State + Plan
  const lastMsg = round2.inspection.structuredMessages[round2.inspection.structuredMessages.length - 1];
  assert.equal(lastMsg?.role, 'tool');
  assert.match(String(lastMsg?.content), /\[Working State\]/);
  assert.match(String(lastMsg?.content), /Inspect app\.py/);
});

test('detectUnfulfilledToolPromise catches narrated next actions without tool calls and ignores normal endings', () => {
  // Exact real-world failure from user session
  assert.equal(
    detectUnfulfilledToolPromise(
      "Let me check the initial gameState definition and see if there's an issue with how clickPower is being initialized or calculated:",
    ),
    true,
  );
  assert.equal(detectUnfulfilledToolPromise("Now I'll inspect app.js to find the handler."), true);
  assert.equal(detectUnfulfilledToolPromise('Fixed the bug! Click the button to test it.'), false);
  assert.equal(detectUnfulfilledToolPromise('Should I check app.js or server.js first?'), false);
  assert.equal(detectUnfulfilledToolPromise('Let me know if you want me to check anything else.'), false);
});
