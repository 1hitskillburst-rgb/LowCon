import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import test from 'node:test';
import { createRequire } from 'node:module';
import {
  buildAgentCoreSystemInstruction,
  buildFinalRoundWrapUpPrompt,
  buildPromptBasedToolsInstruction,
  compactOlderAgentToolTurns,
  compactToolResultForPrompt,
  isToolPayloadRejectionError,
  parseModelParameterCountBillions,
  resolveAgentExecutionProfile,
} from '../src/core/agentPolicy';
import { createEmptyWorkingState, formatWorkingStateDigest } from '../src/core/agentContext';
import { assembleContext } from '../src/core/context';
import { extractFallbackToolCallsFromText } from '../src/core/inference';
import {
  buildIncompletePlanNudge,
  buildLocalToolsPolicySection,
  EDIT_PROJECT_FILE_TOOL_NAME,
  executeUpdatePlanTool,
  finalizeCompletedPlanSteps,
  LIST_FILES_TOOL_NAME,
  parseEditProjectFileArgs,
  READ_FILE_LINES_TOOL_NAME,
  reconcilePlanStepsAfterToolAction,
  RUN_CHECK_TOOL_NAME,
  SEARCH_IN_FILES_TOOL_NAME,
  selectOptInLocalAndMcpTools,
  shouldNudgeIncompletePlan,
  UPDATE_PLAN_TOOL_NAME,
  WRITE_PROJECT_FILE_TOOL_NAME,
} from '../src/core/localTools';
import { selectToolsForPromptBudget } from '../src/core/tier1Tools';
import { createDefaultWorkspace } from '../src/core/storage';
import { createApiApp } from '../server';
import type { AgentPlanStep, AppSettings } from '../src/core/types';

const require = createRequire(import.meta.url);
const projectTools = require('../desktop/projectTools.cjs') as {
  listProjectFiles: (params: Record<string, unknown>) => Record<string, unknown>;
  readProjectFileLines: (params: Record<string, unknown>) => Record<string, unknown>;
  editProjectFile: (params: Record<string, unknown>) => Record<string, unknown>;
  previewProjectFileDiff: (params: Record<string, unknown>) => Record<string, unknown>;
  writeProjectFile: (params: Record<string, unknown>) => Record<string, unknown>;
};

function makeSettings(overrides?: Partial<AppSettings>): AppSettings {
  const base = createDefaultWorkspace().settings;
  return {
    ...base,
    ...overrides,
  };
}

test('agentPolicy parses model parameter sizes across naming conventions and byte fallbacks', () => {
  assert.equal(parseModelParameterCountBillions({ modelId: 'smollm2-360m-instruct' }), 0.36);
  assert.equal(parseModelParameterCountBillions({ modelId: 'qwen2.5-coder-0.5b-instruct' }), 0.5);
  assert.equal(parseModelParameterCountBillions({ modelId: 'google/gemma-4-e2b' }), 2);
  assert.equal(parseModelParameterCountBillions({ modelId: 'meta-llama-3.2-3b-instruct' }), 3);
  assert.equal(parseModelParameterCountBillions({ modelId: 'qwen2.5-7b-instruct-q4_k_m' }), 7);
  assert.equal(parseModelParameterCountBillions({ modelId: 'deepseek-r1-distill-qwen-14b' }), 14);
  assert.equal(parseModelParameterCountBillions({ modelId: 'qwen3-30b-a3b' }), 30);
  assert.equal(parseModelParameterCountBillions({ modelId: 'qwen2.5-coder-32b' }), 32);
  assert.equal(parseModelParameterCountBillions({ modelId: 'llama-3.3-70b-instruct' }), 70);
  assert.equal(parseModelParameterCountBillions({ modelId: 'mixtral-8x7b-instruct' }), 36.4);
  assert.equal(
    parseModelParameterCountBillions({ fileSizeBytes: 1.9 * 1024 * 1024 * 1024 }),
    3,
  );
  assert.equal(parseModelParameterCountBillions({ ramFootprintMb: 12 * 1024 }), 14);
});

test('agentPolicy resolves adaptive execution profiles from 1K tiny models to 128K large models', () => {
  const tiny1k = resolveAgentExecutionProfile({
    effectiveContextLimit: 1024,
    modelId: 'qwen2.5-coder-1.5b',
  });
  assert.equal(tiny1k.sizeTier, 'tiny');
  assert.equal(tiny1k.contextTier, 'micro');
  assert.equal(tiny1k.maxToolRounds, 4);
  assert.equal(tiny1k.toolTemperature, 0.15);
  assert.equal(tiny1k.maxReadLines, 35);
  assert.equal(tiny1k.maxMcpTools, 0);
  assert.equal(tiny1k.includeUpdatePlan, false);
  assert.equal(tiny1k.useCompactToolSchemas, true);
  assert.equal(tiny1k.promptStyle, 'micro');

  const small2k = resolveAgentExecutionProfile({
    effectiveContextLimit: 2048,
    modelId: 'llama-3.1-8b-instruct',
  });
  assert.equal(small2k.sizeTier, 'small');
  assert.equal(small2k.contextTier, 'compact');
  assert.equal(small2k.maxToolRounds, 6);
  assert.equal(small2k.maxReadLines, 60);
  assert.equal(small2k.includeUpdatePlan, false);
  assert.equal(small2k.includeSearchTool, true);
  assert.equal(small2k.includeRunCheck, true);
  assert.equal(small2k.useCompactToolSchemas, true);

  const medium8k = resolveAgentExecutionProfile({
    effectiveContextLimit: 8192,
    modelId: 'qwen2.5-coder-14b',
  });
  assert.equal(medium8k.sizeTier, 'medium');
  assert.equal(medium8k.contextTier, 'standard');
  assert.equal(medium8k.maxToolRounds, 10);
  assert.equal(medium8k.maxReadLines, 120);
  assert.equal(medium8k.useCompactToolSchemas, true);
  assert.equal(medium8k.promptStyle, 'compact');

  const large128k = resolveAgentExecutionProfile({
    effectiveContextLimit: 131072,
    modelId: 'llama-3.3-70b-instruct',
  });
  assert.equal(large128k.sizeTier, 'large');
  assert.equal(large128k.contextTier, 'xlarge');
  assert.equal(large128k.maxToolRounds, 20);
  assert.equal(large128k.maxReadLines, 300);
  assert.equal(large128k.maxMcpTools, 24);
  assert.equal(large128k.toolTemperature, 0.3);
  assert.equal(large128k.useCompactToolSchemas, false);
});

test('Agent mode context assembly fits cleanly across 1K, 2K, 4K, 32K, and 128K context windows', () => {
  const settings = makeSettings({
    projectTools: {
      enabled: true,
      rootDir: '/tmp/sample-project',
      runCheckEnabled: true,
    },
  });

  for (const limit of [1024, 2048, 4096, 8192, 32768, 131072]) {
    const profile = resolveAgentExecutionProfile({
      effectiveContextLimit: limit,
      modelId: limit <= 2048 ? 'qwen2.5-coder-1.5b' : 'qwen2.5-coder-14b',
    });
    const baseTools = selectToolsForPromptBudget(limit, {
      hasAttachments: false,
      hasGeneratedFiles: false,
      hasWorkspaceFiles: false,
      includeWorkspaceFileTool: false,
      allowAiFileEdits: true,
      sessionKind: 'agent',
      hasScopedProjectFolder: true,
    });
    const optIn = selectOptInLocalAndMcpTools(settings, 'agent', {
      profile,
      modelContextLimit: limit,
    });
    const tools = [...baseTools, ...optIn.definitions];
    const toolNames = new Set(tools.map((t) => t.function.name));

    // Scoped folder essential tools always present even at 1K!
    assert.ok(toolNames.has(LIST_FILES_TOOL_NAME), `limit ${limit} should have list_files`);
    assert.ok(toolNames.has(READ_FILE_LINES_TOOL_NAME), `limit ${limit} should have read_file_lines`);
    assert.ok(
      toolNames.has(EDIT_PROJECT_FILE_TOOL_NAME),
      `limit ${limit} should have edit_project_file`,
    );

    if (limit === 1024) {
      assert.equal(toolNames.has(WRITE_PROJECT_FILE_TOOL_NAME), false);
      assert.equal(toolNames.has(UPDATE_PLAN_TOOL_NAME), false);
      assert.equal(toolNames.has(SEARCH_IN_FILES_TOOL_NAME), false);
      assert.equal(toolNames.has(RUN_CHECK_TOOL_NAME), false);
    } else {
      assert.ok(
        toolNames.has(WRITE_PROJECT_FILE_TOOL_NAME),
        `limit ${limit} should have write_project_file`,
      );
      assert.equal(toolNames.has(UPDATE_PLAN_TOOL_NAME), limit >= 3072);
      assert.equal(toolNames.has(SEARCH_IN_FILES_TOOL_NAME), true);
      assert.equal(toolNames.has(RUN_CHECK_TOOL_NAME), true);
    }

    const coreInstruction = [
      buildAgentCoreSystemInstruction({
        hasScopedFolder: true,
        promptStyle: profile.promptStyle,
        hasEditProjectFile: toolNames.has(EDIT_PROJECT_FILE_TOOL_NAME),
        hasRunCheck: toolNames.has(RUN_CHECK_TOOL_NAME),
        hasUpdatePlan: toolNames.has(UPDATE_PLAN_TOOL_NAME),
        sizeTier: profile.sizeTier,
      }),
      buildLocalToolsPolicySection(
        settings.projectTools,
        [],
        toolNames.has(RUN_CHECK_TOOL_NAME),
        toolNames.has(LIST_FILES_TOOL_NAME),
        toolNames.has(UPDATE_PLAN_TOOL_NAME),
        profile.useCompactToolSchemas,
      ),
    ]
      .filter(Boolean)
      .join('\n\n');

    const assembled = assembleContext(
      {
        coreInstruction,
        currentUserMessage: 'Inspect src/app.ts and fix the greeting.',
        pinnedFacts: [],
        retrievedMemories: [],
        conversationTurns: [],
        summaries: [],
        tools,
      },
      {
        modelContextLimit: limit,
        outputReservePct: 25,
        safetyMarginPct: 10,
        templateType: 'ChatML',
      },
    );
    assert.equal(
      assembled.ok,
      true,
      `Agent context assembly failed at ${limit} tokens: ${assembled.ok ? '' : assembled.message}`,
    );
  }
});

test('Agent sandbox mode (no scoped folder) builds sandbox core prompt and offers create_file/edit_file', () => {
  const prompt = buildAgentCoreSystemInstruction({
    hasScopedFolder: false,
    promptStyle: 'full',
    hasEditProjectFile: false,
    hasRunCheck: true,
    hasUpdatePlan: true,
  });
  assert.match(prompt, /sandbox mode/i);
  assert.match(prompt, /create_file/);
  assert.doesNotMatch(prompt, /edit_project_file/);

  const tinySandboxTools = selectToolsForPromptBudget(1024, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    hasWorkspaceFiles: false,
    includeWorkspaceFileTool: false,
    allowAiFileEdits: true,
    sessionKind: 'agent',
    hasScopedProjectFolder: false,
  });
  const names = tinySandboxTools.map((t) => t.function.name);
  assert.ok(names.includes('create_file'));
  assert.ok(names.includes('edit_file'));
});

test('compactToolResultForPrompt and compactOlderAgentToolTurns keep JSON valid and bound older turns', () => {
  const bigList = JSON.stringify({
    ok: true,
    subdir: '.',
    entries: Array.from({ length: 200 }, (_, i) => ({
      path: `src/module_${i}/component_${i}.tsx`,
      type: 'file',
      sizeBytes: 1200,
    })),
  });
  const compactedList = compactToolResultForPrompt('list_files', bigList, 900);
  assert.ok(compactedList.length <= 900);
  const parsedList = JSON.parse(compactedList) as { truncated_for_budget?: boolean; entries?: unknown[] };
  assert.equal(parsedList.truncated_for_budget, true);
  assert.ok(Array.isArray(parsedList.entries) && parsedList.entries.length > 0);

  const turns = [
    { id: 'u1', role: 'user', content: 'Fix app.ts' },
    { id: 'a1', role: 'assistant', content: '', toolCalls: [{ id: 'c1', type: 'function', function: { name: 'list_files', arguments: '{}' } }] },
    { id: 't1', role: 'tool', name: 'list_files', content: bigList },
    { id: 'a2', role: 'assistant', content: '', toolCalls: [{ id: 'c2', type: 'function', function: { name: 'read_file_lines', arguments: '{"path":"src/app.ts"}' } }] },
    { id: 't2', role: 'tool', name: 'read_file_lines', content: JSON.stringify({ ok: true, path: 'src/app.ts', start_line: 1, end_line: 80, total_lines: 80, content: 'x'.repeat(2000) }) },
    { id: 'a3', role: 'assistant', content: '', toolCalls: [{ id: 'c3', type: 'function', function: { name: 'run_check', arguments: '{"command":"npm test"}' } }] },
    { id: 't3', role: 'tool', name: 'run_check', content: JSON.stringify({ status: 'passed', command: 'npm test', passed: true, exit_code: 0, stdout: 'all good' }) },
  ];

  const compactedTurns = compactOlderAgentToolTurns(turns, 1, false);
  // Oldest 2 tool results compacted, newest (t3) untouched
  assert.ok(compactedTurns[2].content.length < 400);
  assert.ok(compactedTurns[4].content.length < 250);
  assert.equal(compactedTurns[6].content, turns[6].content);
  assert.doesNotThrow(() => JSON.parse(compactedTurns[2].content));
  assert.doesNotThrow(() => JSON.parse(compactedTurns[4].content));
});

test('isToolPayloadRejectionError & prompt-based tool fallback handle non-native-tool templates', () => {
  assert.equal(
    isToolPayloadRejectionError('LM Studio HTTP 400: Error rendering Jinja chat template: model does not support tools'),
    true,
  );
  assert.equal(
    isToolPayloadRejectionError('HTTP 422: Invalid parameter tool_choice'),
    true,
  );
  assert.equal(
    isToolPayloadRejectionError('Could not connect to LM Studio at http://127.0.0.1:1234'),
    false,
  );

  const settings = makeSettings({
    projectTools: { enabled: true, rootDir: '/tmp/proj', runCheckEnabled: false },
  });
  const optIn = selectOptInLocalAndMcpTools(settings, 'agent');
  const promptBlock = buildPromptBasedToolsInstruction(optIn.definitions, true);
  assert.match(promptBlock, /<tool_call>/);
  assert.match(promptBlock, /edit_project_file/);

  const wrap = buildFinalRoundWrapUpPrompt(6);
  assert.match(wrap, /6-step/);
  assert.match(wrap, /Do NOT output JSON tool calls/i);
});

test('extractFallbackToolCallsFromText parses XML <function=...> (Qwen3/Llama), Mistral [TOOL_CALLS], and MCP calls', () => {
  const qwenXml = `<tool_call>\n<function=edit_project_file>\n<parameter=path>src/app.ts</parameter>\n<parameter=old_text>const v = 1;</parameter>\n<parameter=new_text>const v = 2;</parameter>\n</function>\n</tool_call>`;
  const parsedQwen = extractFallbackToolCallsFromText(qwenXml, new Set(['edit_project_file']));
  assert.equal(parsedQwen.length, 1);
  assert.equal(parsedQwen[0].function.name, 'edit_project_file');
  const qArgs = JSON.parse(parsedQwen[0].function.arguments) as Record<string, string>;
  assert.equal(qArgs.path, 'src/app.ts');
  assert.equal(qArgs.old_text, 'const v = 1;');
  assert.equal(qArgs.new_text, 'const v = 2;');

  const mistral = `[TOOL_CALLS] [{"name":"search_in_files","arguments":{"query":"greet"}},{"name":"read_file_lines","arguments":{"path":"src/app.ts","start_line":1}}]`;
  const parsedMistral = extractFallbackToolCallsFromText(
    mistral,
    new Set(['search_in_files', 'read_file_lines']),
  );
  assert.equal(parsedMistral.length, 2);
  assert.equal(parsedMistral[0].function.name, 'search_in_files');
  assert.equal(parsedMistral[1].function.name, 'read_file_lines');

  const mcpCall = `<tool_call>{"name":"mcp_git_status","arguments":{"short":true}}</tool_call>`;
  const parsedMcp = extractFallbackToolCallsFromText(mcpCall, new Set(['mcp_git_status']));
  assert.equal(parsedMcp.length, 1);
  assert.equal(parsedMcp[0].function.name, 'mcp_git_status');
});

test('plan reconciliation marks failed run_check as failed, recovers on pass, and prevents false completion', () => {
  const steps: AgentPlanStep[] = [
    { title: 'Inspect app.ts', status: 'done' },
    { title: 'Edit app.ts to fix bug', status: 'in_progress' },
    { title: 'Run tests to verify', status: 'pending' },
  ];

  const afterEdit = reconcilePlanStepsAfterToolAction(steps, {
    toolName: EDIT_PROJECT_FILE_TOOL_NAME,
    targetPath: 'src/app.ts',
    ok: true,
  });
  assert.equal(afterEdit[1].status, 'done');
  assert.equal(afterEdit[2].status, 'in_progress');

  const afterFailedCheck = reconcilePlanStepsAfterToolAction(afterEdit, {
    toolName: RUN_CHECK_TOOL_NAME,
    ok: false,
  });
  assert.equal(afterFailedCheck[2].status, 'failed');

  // Finalize must NOT mark failed step as done
  const finalizedWhileFailed = finalizeCompletedPlanSteps(afterFailedCheck, 'stop');
  assert.equal(finalizedWhileFailed[2].status, 'failed');

  // Retry passes -> step moves from failed to done
  const afterPassedCheck = reconcilePlanStepsAfterToolAction(afterFailedCheck, {
    toolName: RUN_CHECK_TOOL_NAME,
    ok: true,
  });
  assert.equal(afterPassedCheck[2].status, 'done');

  // Finalize must NOT false-complete when denied or hitRoundLimit or cancelled
  const incomplete: AgentPlanStep[] = [
    { title: 'Step 1', status: 'done' },
    { title: 'Step 2', status: 'in_progress' },
  ];
  assert.equal(
    finalizeCompletedPlanSteps(incomplete, 'stop', { hadDeniedApproval: true })[1].status,
    'in_progress',
  );
  assert.equal(
    finalizeCompletedPlanSteps(incomplete, 'stop', { hitRoundLimit: true })[1].status,
    'in_progress',
  );
  assert.equal(
    finalizeCompletedPlanSteps(incomplete, 'stop', { cancelled: true })[1].status,
    'in_progress',
  );
  assert.equal(finalizeCompletedPlanSteps(incomplete, 'stop')[1].status, 'done');
});

test('projectTools surgical edit_project_file, preview_diff, CRLF/line-prefix tolerance, and security confinement', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-agent-audit-'));
  try {
    const filePath = path.join(tmpDir, 'src', 'app.ts');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(
      filePath,
      'export const VERSION = "v1";\r\nexport function greet(name: string) {\r\n  return `Hello ${name}`;\r\n}\r\n',
      'utf8',
    );

    // 1. Parse edit args variants
    const parsedSingle = parseEditProjectFileArgs(
      JSON.stringify({ path: 'src/app.ts', old_text: '"v1"', new_text: '"v2"' }),
    );
    assert.equal(parsedSingle.ok, true);
    const parsedRange = parseEditProjectFileArgs(
      JSON.stringify({ path: 'src/app.ts', start_line: 2, end_line: 2, replacement: 'export function greet(who: string) {' }),
    );
    assert.equal(parsedRange.ok, true);

    // 2. Preview diff (dry-run, does not modify file on disk)
    const preview = projectTools.previewProjectFileDiff({
      rootDir: tmpDir,
      filePath: 'src/app.ts',
      mode: 'edit',
      // Includes line-number prefix copied from read_file_lines + LF against CRLF file!
      oldText: '1: export const VERSION = "v1";',
      newText: 'export const VERSION = "v2";',
    });
    assert.equal(preview.ok, true);
    assert.match(String(preview.diffPreview), /-export const VERSION = "v1";/);
    assert.match(String(preview.diffPreview), /\+export const VERSION = "v2";/);
    assert.match(fs.readFileSync(filePath, 'utf8'), /"v1"/);

    // 3. Rejects unapproved edit
    const unapproved = projectTools.editProjectFile({
      rootDir: tmpDir,
      filePath: 'src/app.ts',
      oldText: '"v1"',
      newText: '"v2"',
      approved: false,
    });
    assert.equal(unapproved.ok, false);
    assert.match(String(unapproved.error), /explicit.*user confirmation/i);

    // 4. Rejects path traversal
    const traversal = projectTools.editProjectFile({
      rootDir: tmpDir,
      filePath: '../outside.txt',
      oldText: 'a',
      newText: 'b',
      approved: true,
    });
    assert.equal(traversal.ok, false);

    // 5. Atomic multi-edit failure leaves disk unchanged
    const failedMulti = projectTools.editProjectFile({
      rootDir: tmpDir,
      filePath: 'src/app.ts',
      edits: [
        { oldText: '"v1"', newText: '"v2"' },
        { oldText: 'DOES_NOT_EXIST', newText: 'nope' },
      ],
      approved: true,
    });
    assert.equal(failedMulti.ok, false);
    assert.match(fs.readFileSync(filePath, 'utf8'), /"v1"/);

    // 6. Approved surgical edit succeeds and preserves CRLF
    const applied = projectTools.editProjectFile({
      rootDir: tmpDir,
      filePath: 'src/app.ts',
      oldText: '1: export const VERSION = "v1";',
      newText: 'export const VERSION = "v2";',
      approved: true,
    });
    assert.equal(applied.ok, true);
    const updatedDisk = fs.readFileSync(filePath, 'utf8');
    assert.match(updatedDisk, /VERSION = "v2";\r\n/);

    // 7. Line-range edit succeeds
    const rangeEdit = projectTools.editProjectFile({
      rootDir: tmpDir,
      filePath: 'src/app.ts',
      startLine: 3,
      endLine: 3,
      replacement: '  return `Hi ${name}!`;',
      approved: true,
    });
    assert.equal(rangeEdit.ok, true);
    assert.match(fs.readFileSync(filePath, 'utf8'), /Hi \$\{name\}!/);

    // 8. readProjectFileLines respects tiny model maxLines cap
    const bigFile = path.join(tmpDir, 'big.txt');
    fs.writeFileSync(
      bigFile,
      Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join('\n'),
      'utf8',
    );
    const tinyRead = projectTools.readProjectFileLines({
      rootDir: tmpDir,
      filePath: 'big.txt',
      startLine: 1,
      endLine: 100,
      maxLines: 35,
    });
    assert.equal(tinyRead.ok, true);
    assert.equal(tinyRead.endLine, 35);
    assert.equal(tinyRead.capped, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Express /api/project/preview-diff and /api/project/edit-file enforce approval and return diffs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-agent-api-'));
  const filePath = path.join(tmpDir, 'notes.txt');
  fs.writeFileSync(filePath, 'alpha\nbeta\ngamma\n', 'utf8');

  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  const post = async (urlPath: string, body: Record<string, unknown>) => {
    const resp = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: `http://127.0.0.1:${port}`,
      },
      body: JSON.stringify(body),
    });
    return { status: resp.status, json: (await resp.json()) as Record<string, unknown> };
  };

  try {
    const preview = await post('/api/project/preview-diff', {
      rootDir: tmpDir,
      path: 'notes.txt',
      mode: 'edit',
      oldText: 'beta',
      newText: 'BETA_UPDATED',
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.json.ok, true);
    assert.match(String(preview.json.diffPreview), /\+BETA_UPDATED/);

    const unapproved = await post('/api/project/edit-file', {
      rootDir: tmpDir,
      path: 'notes.txt',
      oldText: 'beta',
      newText: 'BETA_UPDATED',
      approved: false,
    });
    assert.equal(unapproved.status, 403);
    assert.equal(unapproved.json.ok, false);

    const approved = await post('/api/project/edit-file', {
      rootDir: tmpDir,
      path: 'notes.txt',
      oldText: 'beta',
      newText: 'BETA_UPDATED',
      approved: true,
    });
    assert.equal(approved.status, 200);
    assert.equal(approved.json.ok, true);
    assert.equal(fs.readFileSync(filePath, 'utf8'), 'alpha\nBETA_UPDATED\ngamma\n');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Agent update_plan merges partial updates, preserves done progress, enforces single active step, and warns on skipped steps', () => {
  const initial = executeUpdatePlanTool(
    JSON.stringify({
      steps: [
        { title: 'Inspect app.ts', status: 'in_progress' },
        { title: 'Edit app.ts', status: 'in_progress' },
        { title: 'Update styles.css', status: 'pending' },
        { title: 'Run tests', status: 'pending' },
      ],
    }),
  );
  assert.equal(initial.ok, true);
  if (!initial.ok) return;
  // Duplicate in_progress is normalized to a single active step
  assert.deepEqual(
    initial.steps.map((s) => s.status),
    ['in_progress', 'pending', 'pending', 'pending'],
  );

  // Partial 1-step update by title merges into previousSteps instead of wiping the checklist
  const partialByTitle = executeUpdatePlanTool(
    JSON.stringify({
      steps: [{ title: 'Inspect app.ts', status: 'done' }],
    }),
    initial.steps,
  );
  assert.equal(partialByTitle.ok, true);
  if (!partialByTitle.ok) return;
  assert.equal(partialByTitle.steps.length, 4);
  assert.deepEqual(
    partialByTitle.steps.map((s) => s.status),
    ['done', 'in_progress', 'pending', 'pending'],
  );

  // Single-step update by 1-based step_index also merges cleanly
  const byIndex = executeUpdatePlanTool(
    JSON.stringify({ step_index: 2, status: 'done' }),
    partialByTitle.steps,
  );
  assert.equal(byIndex.ok, true);
  if (!byIndex.ok) return;
  assert.deepEqual(
    byIndex.steps.map((s) => s.status),
    ['done', 'done', 'in_progress', 'pending'],
  );

  // Copying initial template where earlier done steps were accidentally left as `pending`
  // while marking the last step `done` preserves earlier `done` progress AND warns about unfinished step 3
  const outOfOrder = executeUpdatePlanTool(
    JSON.stringify({
      steps: [
        { title: 'Inspect app.ts', status: 'pending' },
        { title: 'Edit app.ts', status: 'pending' },
        { title: 'Update styles.css', status: 'pending' },
        { title: 'Run tests', status: 'done' },
      ],
    }),
    byIndex.steps,
  );
  assert.equal(outOfOrder.ok, true);
  if (!outOfOrder.ok) return;
  assert.deepEqual(
    outOfOrder.steps.map((s) => s.status),
    ['done', 'done', 'in_progress', 'done'],
  );
  assert.ok(outOfOrder.warning && outOfOrder.warning.includes('Out-of-order plan update'));
  assert.ok(outOfOrder.warning.includes('Update styles.css'));
  const payload = JSON.parse(outOfOrder.toolResultJson) as Record<string, unknown>;
  assert.equal(payload.remaining_count, 1);
  assert.ok(Array.isArray(payload.skipped_earlier_steps));
  assert.ok(Array.isArray(payload.steps));
});

test('reconcilePlanStepsAfterToolAction blocks out-of-order jumps, handles sandbox tools, and finalizeCompletedPlanSteps refuses false completion', () => {
  const plan: AgentPlanStep[] = [
    { title: 'Inspect app.ts', status: 'in_progress' },
    { title: 'Implement feature in app.ts', status: 'pending' },
    { title: 'Review and check app.ts changes', status: 'pending' },
    { title: 'Run tests to verify', status: 'pending' },
  ];

  // Running a baseline check before implementation finishes must NOT check off step 4
  const afterEarlyCheck = reconcilePlanStepsAfterToolAction(plan, {
    toolName: RUN_CHECK_TOOL_NAME,
    ok: true,
  });
  assert.equal(afterEarlyCheck, plan);
  assert.equal(afterEarlyCheck[3].status, 'pending');

  // Reading app.ts matches step 1 (active), NOT step 3 ("Review and check app.ts")
  const afterRead = reconcilePlanStepsAfterToolAction(plan, {
    toolName: READ_FILE_LINES_TOOL_NAME,
    targetPath: 'src/app.ts',
    ok: true,
  });
  assert.deepEqual(
    afterRead.map((s) => s.status),
    ['done', 'in_progress', 'pending', 'pending'],
  );

  // Reading app.ts again while step 2 (edit) is open must NOT jump over step 2 to check off step 3
  const afterSecondRead = reconcilePlanStepsAfterToolAction(afterRead, {
    toolName: READ_FILE_LINES_TOOL_NAME,
    targetPath: 'src/app.ts',
    ok: true,
  });
  assert.deepEqual(
    afterSecondRead.map((s) => s.status),
    ['done', 'in_progress', 'pending', 'pending'],
  );

  // Reading upgrade.js must NOT prematurely mark a "Verify ... manual check" step done
  const verifyStepPlan: AgentPlanStep[] = [
    { title: 'Explore the clicker game code and identify bugs in the upgrade path', status: 'in_progress' },
    { title: 'Verify the upgrade path logic with a test script or manual check', status: 'pending' },
    { title: 'Fix the upgrade path logic and any other identified bugs', status: 'pending' },
  ];
  const afterReadUpgrade = reconcilePlanStepsAfterToolAction(verifyStepPlan, {
    toolName: READ_FILE_LINES_TOOL_NAME,
    targetPath: 'clicker-app/upgrade.js',
    ok: true,
  });
  assert.deepEqual(
    afterReadUpgrade.map((s) => s.status),
    ['in_progress', 'pending', 'pending'],
  );

  // Sandbox create_file / edit_file reconciles active edit steps too
  const sandboxPlan: AgentPlanStep[] = [
    { title: 'Create index.html layout', status: 'in_progress' },
    { title: 'Update app.js logic', status: 'pending' },
    { title: 'Summarize final changes', status: 'pending' },
  ];
  const afterCreate = reconcilePlanStepsAfterToolAction(sandboxPlan, {
    toolName: 'create_file',
    targetPath: 'index.html',
    ok: true,
  });
  assert.deepEqual(
    afterCreate.map((s) => s.status),
    ['done', 'in_progress', 'pending'],
  );

  // finalizeCompletedPlanSteps must NEVER rubber-stamp untouched pending steps
  const prematureFinalize = finalizeCompletedPlanSteps(afterCreate, 'stop');
  assert.deepEqual(
    prematureFinalize.map((s) => s.status),
    ['done', 'in_progress', 'pending'],
  );

  // Also respects hadUnresolvedIncompletePlan even when only 1 active step remains
  const afterEdit = reconcilePlanStepsAfterToolAction(afterCreate, {
    toolName: 'edit_file',
    targetPath: 'app.js',
    ok: true,
  });
  assert.deepEqual(
    afterEdit.map((s) => s.status),
    ['done', 'done', 'in_progress'],
  );
  assert.equal(
    finalizeCompletedPlanSteps(afterEdit, 'stop', { hadUnresolvedIncompletePlan: true })[2].status,
    'in_progress',
  );
  assert.equal(finalizeCompletedPlanSteps(afterEdit, 'stop')[2].status, 'done');
});

test('shouldNudgeIncompletePlan, compact update_plan schema, and Working State stale-plan hint enforce step completion', () => {
  const unfinished: AgentPlanStep[] = [
    { title: 'Inspect files', status: 'done' },
    { title: 'Edit app.ts', status: 'in_progress' },
    { title: 'Run tests', status: 'pending' },
  ];
  assert.equal(
    shouldNudgeIncompletePlan({
      sessionKind: 'agent',
      steps: unfinished,
      stopReason: 'stop',
      autoContinueEnabled: true,
      incompletePlanNudgesUsed: 0,
      round: 2,
      maxTotalSteps: 14,
      toolRoundsCompleted: 2,
      maxToolRounds: 10,
      forceFinalTextRound: false,
      hadUnresolvedToolError: false,
      hadDeniedApproval: false,
      cancelledDuringApproval: false,
      hasVisibleText: true,
    }),
    true,
  );
  // Automatic step progression works across multi-step plans even when chat autoContinueEnabled is false
  assert.equal(
    shouldNudgeIncompletePlan({
      sessionKind: 'agent',
      steps: unfinished,
      stopReason: 'stop',
      autoContinueEnabled: false,
      incompletePlanNudgesUsed: 3,
      consecutiveIncompletePlanNudges: 0,
      round: 5,
      maxTotalSteps: 22,
      toolRoundsCompleted: 4,
      maxToolRounds: 10,
      forceFinalTextRound: false,
      hadUnresolvedToolError: false,
      hadDeniedApproval: false,
      cancelledDuringApproval: false,
      hasVisibleText: true,
    }),
    true,
  );
  // Bounded after 2 consecutive stalls with no tool progress (prevents infinite loops)
  assert.equal(
    shouldNudgeIncompletePlan({
      sessionKind: 'agent',
      steps: unfinished,
      stopReason: 'stop',
      autoContinueEnabled: true,
      incompletePlanNudgesUsed: 2,
      consecutiveIncompletePlanNudges: 2,
      round: 4,
      maxTotalSteps: 22,
      toolRoundsCompleted: 2,
      maxToolRounds: 10,
      forceFinalTextRound: false,
      hadUnresolvedToolError: false,
      hadDeniedApproval: false,
      cancelledDuringApproval: false,
      hasVisibleText: true,
    }),
    false,
  );
  // Pure final summary step with visible text should finish cleanly without nudging
  const onlySummaryLeft: AgentPlanStep[] = [
    { title: 'Inspect files', status: 'done' },
    { title: 'Summarize verified changes', status: 'in_progress' },
  ];
  assert.equal(
    shouldNudgeIncompletePlan({
      sessionKind: 'agent',
      steps: onlySummaryLeft,
      stopReason: 'stop',
      autoContinueEnabled: true,
      incompletePlanNudgesUsed: 0,
      consecutiveIncompletePlanNudges: 0,
      round: 3,
      maxTotalSteps: 22,
      toolRoundsCompleted: 3,
      maxToolRounds: 10,
      forceFinalTextRound: false,
      hadUnresolvedToolError: false,
      hadDeniedApproval: false,
      cancelledDuringApproval: false,
      hasVisibleText: true,
    }),
    false,
  );

  const nudgeText = buildIncompletePlanNudge(unfinished);
  assert.match(nudgeText, /1\/3 done/);
  assert.match(nudgeText, /Edit app\.ts/);
  assert.match(nudgeText, /Do NOT pause to ask the user to continue or confirm/);
  assert.match(nudgeText, /do NOT skip unfinished steps/i);

  // Compact tool schema for 8K models retains status enum and sequential instructions
  const ws = createDefaultWorkspace();
  const compactProfile = resolveAgentExecutionProfile({ effectiveContextLimit: 8192, modelId: 'qwen-7b' });
  const tools = selectOptInLocalAndMcpTools(ws.settings, 'agent', {
    profile: compactProfile,
    modelContextLimit: 8192,
  }).definitions;
  const planTool = tools.find((t) => t.function.name === UPDATE_PLAN_TOOL_NAME);
  assert.ok(planTool);
  assert.match(planTool.function.description, /sequentially/i);
  const statusSchema = (
    ((planTool.function.parameters.properties as Record<string, unknown>).steps as Record<string, unknown>)
      .items as Record<string, unknown>
  ).properties as Record<string, { enum?: string[] }>;
  assert.deepEqual(statusSchema.status.enum, ['pending', 'in_progress', 'done', 'failed', 'skipped']);

  // Stale plan hint appears in Working State digest after 2+ rounds without update_plan
  const workingState = createEmptyWorkingState();
  const freshDigest = formatWorkingStateDigest(workingState, unfinished, 720, { stalePlanRounds: 1 });
  assert.ok(!freshDigest.includes('call update_plan'));
  const staleDigest = formatWorkingStateDigest(workingState, unfinished, 720, { stalePlanRounds: 2 });
  assert.match(staleDigest, /call update_plan to mark finished steps done/);
});

