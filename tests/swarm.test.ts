import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatView } from '../src/components/chat/ChatView.tsx';
import { SwarmInspectorPanel } from '../src/components/chat/SwarmInspectorPanel.tsx';
import { SettingsView } from '../src/components/views/SettingsView.tsx';
import {
  compactOlderAgentToolTurns,
  detectUnfulfilledToolPromise,
  resolveAgentExecutionProfile,
} from '../src/core/agentPolicy.ts';
import {
  assembleContext,
  didAssembleDropInTurnCandidates,
} from '../src/core/context.ts';
import {
  buildReadToolSignature,
  dedupeContinuationOverlap,
  isCompactedToolResultContent,
  isReadResultVerbatimInMessages,
} from '../src/core/continuation.ts';
import { InferenceController, stripFallbackToolCallMarkup } from '../src/core/inference.ts';
import {
  reconcilePlanStepsAfterToolAction,
  selectOptInLocalAndMcpTools,
} from '../src/core/localTools.ts';
import { DiagnosticLogger } from '../src/core/privacy.ts';
import {
  createLiveRepetitionMonitor,
  detectVerbatimRepetition,
  stripTrailingRepetition,
} from '../src/core/repetitionGuard.ts';
import { createDefaultSettings } from '../src/core/storage.ts';
import {
  AUTO_SWARM_WORKER_ID,
  buildSwarmRepetitionRecoveryPrompt,
  buildSwarmToolDefinition,
  buildSwarmWorkerRoundSignature,
  buildSwarmWorkerSystemPrompt,
  buildSwarmWorkerTaskPrompt,
  buildSwarmWrapUpPrompt,
  canEnableSwarmTool,
  computeNextSwarmWorkerLoopLimit,
  extractSwarmThinkingFallbackSummary,
  formatSwarmBatchResultForPlanner,
  formatSwarmTriggerDisplay,
  hasExplicitSwarmIntent,
  hasExplicitSwarmRequest,
  isAutoSwarmWorker,
  isSwarmRunActive,
  listAvailableSwarmWorkers,
  parseSwarmToolArgs,
  resolveSwarmSubtaskVerification,
  resolveSwarmWorkerSampling,
  resolveSwarmWorkerTarget,
  selectSwarmWorkerTools,
  splitMessageContentForSwarmRuns,
  SWARM_TOOL_NAME,
} from '../src/core/swarm.ts';
import type { ModelProfile, Session, SwarmRunRecord } from '../src/core/types.ts';

function makeGgufWorkerProfile(overrides: Partial<ModelProfile> = {}): ModelProfile {
  return {
    id: 'lowcon_gguf_qwen2.5-coder-3b.gguf',
    name: 'Qwen 2.5 Coder 3B',
    filePath: 'http://127.0.0.1:41740/v1',
    localFilePath: 'C:\\models\\qwen2.5-coder-3b.gguf',
    backendType: 'lowcon_local',
    architecture: 'qwen2',
    quantization: 'Q4_K_M',
    contextLimit: 32768,
    chatTemplate: 'ChatML',
    fileSizeBytes: 2.1 * 1024 ** 3,
    ...overrides,
  };
}

test('parseSwarmToolArgs validates and normalizes sequential subtask batches', () => {
  const emptyRes = parseSwarmToolArgs(JSON.stringify({ tasks: [] }));
  assert.equal(emptyRes.ok, false);

  const missingInstr = parseSwarmToolArgs(JSON.stringify({ tasks: [{ title: 'Step 1' }] }));
  assert.equal(missingInstr.ok, false);

  const valid = parseSwarmToolArgs(
    JSON.stringify({
      tasks: [
        {
          title: 'Inspect router',
          instructions: 'Check server/localLlmProxy.ts lines 1-50.',
          target_files: ['server/localLlmProxy.ts'],
          mode: 'read_only',
        },
        {
          id: 'custom-2',
          title: 'Update helper',
          instructions: 'Add comment in src/core/swarm.ts.',
        },
        {
          title: 'Extra capped task',
          instructions: 'Should be trimmed by maxTasks=2.',
        },
      ],
      review_focus: 'Highlight modified files.',
    }),
    2,
  );
  assert.equal(valid.ok, true);
  if (!valid.ok) return;
  assert.equal(valid.args.tasks.length, 2);
  assert.equal(valid.args.tasks[0].id, 't1');
  assert.equal(valid.args.tasks[0].mode, 'read_only');
  assert.deepEqual(valid.args.tasks[0].targetFiles, ['server/localLlmProxy.ts']);
  assert.equal(valid.args.tasks[1].id, 'custom-2');
  assert.equal(valid.args.tasks[1].mode, 'edit');
  assert.equal(valid.args.reviewFocus, 'Highlight modified files.');
});

test('selectOptInLocalAndMcpTools exposes swarm only in Agent mode on swappable backends', () => {
  const baseSettings = createDefaultSettings();
  baseSettings.projectTools = {
    enabled: true,
    rootDir: 'C:\\repo',
    runCheckEnabled: true,
  };
  baseSettings.activeBackendType = 'lm_studio';
  baseSettings.swarm = {
    enabled: true,
    workerModelId: 'qwen2.5-coder-3b',
    maxWorkersPerBatch: 4,
    maxWorkerToolRounds: 6,
  };

  const agentTools = selectOptInLocalAndMcpTools(baseSettings, 'agent').definitions;
  assert.equal(
    agentTools.some((t) => t.function.name === SWARM_TOOL_NAME),
    true,
  );

  // Without a scoped project folder open, swarm is not advertised in Agent mode
  const noFolderSettings = {
    ...baseSettings,
    projectTools: { enabled: false, rootDir: '', runCheckEnabled: false },
  };
  const noFolderTools = selectOptInLocalAndMcpTools(noFolderSettings, 'agent').definitions;
  assert.equal(
    noFolderTools.some((t) => t.function.name === SWARM_TOOL_NAME),
    false,
  );

  assert.equal(hasExplicitSwarmRequest('Use swarm to refactor these files'), true);
  assert.equal(hasExplicitSwarmRequest('Fix typo in README.md'), false);

  const chatTools = selectOptInLocalAndMcpTools(baseSettings, 'chat').definitions;
  assert.equal(
    chatTools.some((t) => t.function.name === SWARM_TOOL_NAME),
    false,
  );

  baseSettings.activeBackendType = 'koboldcpp';
  assert.equal(canEnableSwarmTool(baseSettings), false);
  const nonSwappableTools = selectOptInLocalAndMcpTools(baseSettings, 'agent').definitions;
  assert.equal(
    nonSwappableTools.some((t) => t.function.name === SWARM_TOOL_NAME),
    false,
  );
});

test('selectSwarmWorkerTools removes swarm/update_plan and enforces read_only mode', () => {
  const settings = createDefaultSettings();
  settings.projectTools = {
    enabled: true,
    rootDir: 'C:\\repo',
    runCheckEnabled: true,
  };
  settings.activeBackendType = 'lowcon_local';
  settings.swarm = {
    enabled: true,
    workerModelId: 'lowcon_gguf_qwen2.5-coder-3b.gguf',
  };

  const plannerTools = selectOptInLocalAndMcpTools(settings, 'agent').definitions;
  const editWorkerTools = selectSwarmWorkerTools(plannerTools, 'edit');
  assert.equal(
    editWorkerTools.some((t) => t.function.name === SWARM_TOOL_NAME),
    false,
  );
  assert.equal(
    editWorkerTools.some((t) => t.function.name === 'update_plan'),
    false,
  );
  assert.equal(
    editWorkerTools.some((t) => t.function.name === 'edit_project_file'),
    true,
  );

  const readOnlyTools = selectSwarmWorkerTools(plannerTools, 'read_only');
  assert.equal(
    readOnlyTools.some((t) => t.function.name === 'read_file_lines'),
    true,
  );
  assert.equal(
    readOnlyTools.some((t) => t.function.name === 'edit_project_file'),
    false,
  );
  assert.equal(
    readOnlyTools.some((t) => t.function.name === 'write_project_file'),
    false,
  );
  assert.equal(
    readOnlyTools.some((t) => t.function.name === 'run_check'),
    false,
  );
});

test('listAvailableSwarmWorkers and resolveSwarmWorkerTarget handle GGUF and server models', () => {
  const settings = createDefaultSettings();
  settings.activeBackendType = 'lm_studio';
  settings.connectedLmModels = ['qwen2.5-coder-3b', 'text-embedding-nomic-embed-text-v1.5'];
  settings.hiddenModels = [];
  const ggufWorker = makeGgufWorkerProfile();

  const workers = listAvailableSwarmWorkers(settings, [ggufWorker]);
  assert.equal(workers.length, 2);
  assert.equal(workers[0].id, ggufWorker.id);
  assert.equal(workers[1].id, 'qwen2.5-coder-3b');

  settings.swarm = { enabled: true, workerModelId: ggufWorker.id };
  const resolvedGguf = resolveSwarmWorkerTarget(settings, [ggufWorker]);
  assert.equal(resolvedGguf.ok, true);
  if (resolvedGguf.ok) {
    assert.equal(resolvedGguf.target.backendType, 'lowcon_local');
    assert.equal(resolvedGguf.target.lmModelName, 'qwen2.5-coder-3b.gguf');
  }

  settings.swarm = { enabled: true, workerModelId: 'qwen2.5-coder-3b' };
  const resolvedLm = resolveSwarmWorkerTarget(settings, [ggufWorker]);
  assert.equal(resolvedLm.ok, true);
  if (resolvedLm.ok) {
    assert.equal(resolvedLm.target.backendType, 'lm_studio');
    assert.equal(resolvedLm.target.lmModelName, 'qwen2.5-coder-3b');
  }
});

test('Swarm worker prompts, result formatting, and compaction work cleanly', () => {
  const profile = resolveAgentExecutionProfile({
    effectiveContextLimit: 8192,
    modelId: 'qwen2.5-coder-3b',
  });
  const sysPrompt = buildSwarmWorkerSystemPrompt({
    task: {
      id: 't1',
      title: 'Inspect parser',
      instructions: 'Read parser.ts',
      targetFiles: ['src/parser.ts'],
      mode: 'read_only',
    },
    profile,
    projectRootDir: 'C:\\repo',
    workerTools: [],
  });
  assert.match(sysPrompt, /Read-only research task/);

  const taskPrompt = buildSwarmWorkerTaskPrompt(
    {
      id: 't1',
      title: 'Inspect parser',
      instructions: 'Read parser.ts',
      targetFiles: ['src/parser.ts'],
      mode: 'read_only',
    },
    'Verify error handling',
  );
  assert.match(taskPrompt, /Target files: src\/parser\.ts/);
  assert.match(taskPrompt, /Reviewer focus: Verify error handling/);

  const formatted = formatSwarmBatchResultForPlanner({
    workerDisplayName: 'Qwen 3B',
    backendType: 'lowcon_local',
    durationMs: 1234,
    tasks: [
      {
        id: 't1',
        title: 'Edit helper',
        status: 'ok',
        summary: 'Updated helper function.',
        filesModified: ['src/helper.ts'],
        toolActions: ['Edited src/helper.ts (+2/-1)'],
      },
    ],
  });
  const parsed = JSON.parse(formatted) as { status: string; files_modified: string[] };
  assert.equal(parsed.status, 'ok');
  assert.deepEqual(parsed.files_modified, ['src/helper.ts']);

  const oversizedSwarmJson = formatSwarmBatchResultForPlanner({
    workerDisplayName: 'Qwen 3B',
    backendType: 'lowcon_local',
    durationMs: 1234,
    tasks: [
      {
        id: 't1',
        title: 'Edit helper',
        status: 'ok',
        summary: 'Updated helper function. '.repeat(30),
        filesModified: ['src/helper.ts'],
        toolActions: ['Edited src/helper.ts (+2/-1)'],
      },
    ],
  });

  const compacted = compactOlderAgentToolTurns(
    [
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'c1', type: 'function', function: { name: 'swarm', arguments: '{}' } }],
      },
      { role: 'tool', name: 'swarm', content: oversizedSwarmJson },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'c2', type: 'function', function: { name: 'read_file_lines', arguments: '{}' } }],
      },
      { role: 'tool', name: 'read_file_lines', content: '{"status":"ok"}' },
    ],
    1,
  );
  const compactedSwarm = JSON.parse(compacted[1].content ?? '{}') as {
    worker_model?: string;
    files_modified?: string[];
  };
  assert.equal(compactedSwarm.worker_model, 'Qwen 3B');
  assert.deepEqual(compactedSwarm.files_modified, ['src/helper.ts']);
});

test('InferenceController.runAuxiliaryGeneration keeps loadedModel untouched', async () => {
  const logger = new DiagnosticLogger('disabled');
  const controller = new InferenceController(logger, () => {});
  const planner: ModelProfile = {
    id: 'planner_test',
    name: 'Planner 32B',
    filePath: 'in-process://planner',
    backendType: 'lm_studio',
    architecture: 'qwen2',
    quantization: 'Q4_K_M',
    contextLimit: 16384,
    chatTemplate: 'ChatML',
    fileSizeBytes: 0,
  };
  const worker: ModelProfile = {
    ...planner,
    id: 'worker_test',
    name: 'Worker 3B',
    filePath: 'in-process://worker',
    contextLimit: 8192,
  };

  controller.loadModel(planner);
  let output = '';
  await new Promise<void>((resolve, reject) => {
    void controller.runAuxiliaryGeneration(
      worker,
      {
        exactRenderedPrompt: '<|im_start|>user\nSay hi<|im_end|>\n<|im_start|>assistant\n',
        structuredMessages: [{ role: 'user', content: 'Say hi' }],
        maxTokens: 64,
        temperature: 0.2,
        topP: 0.9,
        stopSequences: [],
      },
      undefined,
      {
        onToken: (tok) => {
          output += tok;
        },
        onComplete: () => resolve(),
        onCancelled: () => reject(new Error('Unexpected cancel')),
        onError: (err) => reject(new Error(err)),
      },
    );
  });
  assert.ok(output.length > 0);
  assert.equal(controller.getLoadedModel()?.id, planner.id);
});

test('SettingsView renders Sequential Local Swarm controls in Files & Tools tab', () => {
  const settings = createDefaultSettings();
  settings.activeBackendType = 'lowcon_local';
  const ggufWorker = makeGgufWorkerProfile();
  const html = renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings,
      models: [ggufWorker],
      activeModel: ggufWorker,
      diagnosticEntries: [],
      isTestingConnection: false,
      onUpdateSettings: () => {},
      onSwitchBackend: () => {},
      onTestLmStudioConnection: async () => {},
      onSelectLmModel: () => {},
      onLockVault: async () => ({ ok: true }),
      onClearDiagnostics: () => {},
      initialCategory: 'tools',
    }),
  );
  assert.match(html, /Sequential Local Swarm/);
  assert.match(html, /settings-swarm-section/);
  assert.match(html, /swarm-worker-model-select/);
  assert.match(html, /Qwen 2\.5 Coder 3B/);
});

test('splitMessageContentForSwarmRuns interleaves planner prose cleanly around subagent triggers', () => {
  const preText = "I'll deploy a subagent to audit controls and patch movement.";
  const postText = 'Both subtasks finished and cameraYaw is now verified.';
  const fullContent = `${preText}\n\n${postText}`;

  const run: SwarmRunRecord = {
    id: 'swarm_interleave',
    workerModelId: 'lowcon_gguf_qwen2.5-coder-3b.gguf',
    workerDisplayName: 'Qwen 2.5 Coder 3B',
    backendType: 'lowcon_local',
    phase: 'done',
    phaseLabel: '2/2 subtask(s) completed',
    startedAt: Date.now() - 18000,
    durationMs: 14000,
    contentOffset: preText.length,
    subtasks: [
      {
        id: 't1',
        title: 'Audit controls',
        mode: 'read_only',
        instructions: 'Inspect cameraYaw.',
        targetFiles: ['game.js'],
        status: 'ok',
        durationMs: 6000,
        summary: 'Checked cameraYaw.',
        filesModified: [],
        actionEntries: [],
      },
      {
        id: 't2',
        title: 'Patch movement',
        mode: 'edit',
        instructions: 'Fix cameraYaw sign.',
        targetFiles: ['game.js'],
        status: 'ok',
        durationMs: 8000,
        summary: 'Patched game.js.',
        filesModified: ['game.js'],
        actionEntries: [],
      },
    ],
  };

  const segments = splitMessageContentForSwarmRuns(fullContent, [run]);
  assert.equal(segments.length, 3);
  assert.equal(segments[0].type, 'text');
  assert.equal(segments[0].type === 'text' ? segments[0].text : '', preText);
  assert.equal(segments[1].type, 'swarm');
  assert.equal(segments[1].type === 'swarm' ? segments[1].run.id : '', 'swarm_interleave');
  assert.equal(segments[2].type, 'text');
  assert.equal(segments[2].type === 'text' ? segments[2].text : '', postText);

  const doneDisplay = formatSwarmTriggerDisplay(run);
  assert.equal(doneDisplay.isActive, false);
  assert.match(doneDisplay.primary, /^Subagent worked for 14\.0s$/);
  assert.equal(doneDisplay.detail, '2 tasks');

  const liveRun: SwarmRunRecord = { ...run, phase: 'running_tasks', durationMs: undefined };
  assert.equal(isSwarmRunActive(liveRun), true);
  const liveDisplay = formatSwarmTriggerDisplay(liveRun, 5200);
  assert.equal(liveDisplay.isActive, true);
  assert.match(liveDisplay.primary, /^Subagent working\.\.\. 5\.2s$/);
});

test('ChatView interleaves pre-swarm text, glowing Subagent working trigger, and post-swarm text, and SwarmInspectorPanel matches panel theme', () => {
  const ggufWorker = makeGgufWorkerProfile();
  const introText = "I'll deploy a subagent to audit controls and patch movement in game.js.";
  const outroText = 'Finished reviewing the subagent edits across game.js.';
  const sampleRun: SwarmRunRecord = {
    id: 'swarm_1',
    workerModelId: ggufWorker.id,
    workerDisplayName: 'Qwen 2.5 Coder 3B',
    backendType: 'lowcon_local',
    phase: 'running_tasks',
    phaseLabel: 'Qwen 2.5 Coder 3B (1/2): Audit controls',
    startedAt: Date.now() - 4000,
    contentOffset: introText.length,
    subtasks: [
      {
        id: 't1',
        title: 'Audit controls',
        mode: 'read_only',
        instructions: 'Inspect cameraYaw in game.js.',
        targetFiles: ['game.js'],
        status: 'running',
        startedAt: Date.now() - 3000,
        summary: '',
        filesModified: [],
        actionEntries: [
          {
            id: 'a1',
            kind: 'read',
            verb: 'Analyzed',
            label: 'game.js',
            path: 'game.js',
            lineRange: '#L1-120',
            ext: 'JS',
            status: 'ok',
          },
        ],
      },
      {
        id: 't2',
        title: 'Patch movement',
        mode: 'edit',
        instructions: 'Fix cameraYaw sign.',
        targetFiles: ['game.js'],
        status: 'ok',
        durationMs: 2200,
        summary: 'Updated cameraYaw sign in game.js.',
        filesModified: ['game.js'],
        actionEntries: [],
      },
    ],
  };

  const session: Session = {
    id: 'sess_swarm',
    kind: 'agent',
    title: 'Fix movement',
    subtitle: 'Agent',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: [
      {
        id: 'm1',
        role: 'user',
        authorName: 'You',
        createdAt: Date.now(),
        content: 'Use swarm to fix movement',
        sources: [],
      },
      {
        id: 'm2',
        role: 'assistant',
        authorName: 'LowCon',
        createdAt: Date.now(),
        content: `${introText}\n\n${outroText}`,
        thinkingContent: 'Inspecting game.js first...',
        thinkingDurationMs: 12000,
        isThinkingActive: false,
        sources: [],
        swarmRuns: [sampleRun],
      },
    ],
  };

  const chatHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      mode: 'agent',
      session,
      models: [ggufWorker],
      activeModelId: ggufWorker.id,
      onSelectActiveModel: () => {},
      connectedLmModels: [],
      selectedLmModel: ggufWorker.id,
      onSelectLmModel: () => {},
      effortLevel: 'medium',
      onChangeEffortLevel: () => {},
      mergeToolUseAndThinking: true,
      workerStatus: { state: 'generating', modelId: ggufWorker.id, modelName: ggufWorker.name, sessionId: session.id },
      composerText: '',
      onComposerTextChange: () => {},
      memoryRetrievalEnabled: true,
      onToggleMemoryRetrieval: () => {},
      isGenerating: true,
      hoveredSegment: null,
      onHoverSegment: () => {},
      onSendMessage: () => {},
      onStopGeneration: () => {},
      onSummarizeSession: () => false,
      onReviewSummaries: () => {},
      onOpenSources: () => {},
      onSaveAsNote: () => {},
      onOpenFilePreview: () => {},
      onOpenSwarmInspector: () => {},
    }),
  );
  assert.match(chatHtml, /Subagent working\.\.\./);
  assert.match(chatHtml, /lowcon-streaming-glow/);
  assert.match(chatHtml, /swarm-subagent-trigger-m2-swarm_1/);
  assert.doesNotMatch(chatHtml, /Open the Swarm UI/i);

  // Verify chronological DOM ordering: introText -> Subagent working... -> outroText
  const introIdx = chatHtml.indexOf('audit controls and patch movement');
  const triggerIdx = chatHtml.indexOf('swarm-subagent-trigger-m2-swarm_1');
  const outroIdx = chatHtml.indexOf('Finished reviewing the subagent edits');
  assert.ok(introIdx > 0 && triggerIdx > introIdx && outroIdx > triggerIdx);

  const inspectorHtml = renderToStaticMarkup(
    React.createElement(SwarmInspectorPanel, {
      runs: [sampleRun],
      initialRunId: 'swarm_1',
      onClose: () => {},
    }),
  );
  assert.match(inspectorHtml, /swarm-inspector-panel/);
  assert.match(inspectorHtml, /bg-\[var\(--lc-panel\)\]/);
  assert.match(inspectorHtml, /Task from planner/);
  assert.match(inspectorHtml, /Inspect cameraYaw in game\.js\./);
  assert.match(inspectorHtml, /Read-only/);
  assert.match(inspectorHtml, /swarm-roster-item-t1/);
  assert.match(inspectorHtml, /swarm-roster-item-t2/);
});

test('repetitionGuard catches verbatim sentence, paragraph, short-phrase, and numbered-line loops with clean boundary preservation', () => {
  // 1. Medium sentence loop with prefix-bleed "." and trailing partial copy (max_tokens cut)
  const mediumLoop =
    'Done. I need to inspect the config file first. I need to inspect the config file first. I need to inspect the config file first. I need to inspect the config file first. I need to ins';
  const mediumMatch = detectVerbatimRepetition(mediumLoop);
  assert.ok(mediumMatch);
  assert.equal(mediumMatch.kind, 'exact_tail_cycle');
  const mediumClean = stripTrailingRepetition(mediumLoop);
  assert.equal(mediumClean.cleaned, 'Done. I need to inspect the config file first.');

  // 2. Long paragraph (>= 60 chars) repeated 3x verbatim
  const para =
    'Let me verify the camera movement vector and yaw calculation inside playerController.ts before making any edits.';
  const paraLoop = `Analysis:\n${para}\n${para}\n${para}`;
  const paraMatch = detectVerbatimRepetition(paraLoop);
  assert.ok(paraMatch);
  assert.ok(paraMatch.repeats >= 3);
  assert.equal(stripTrailingRepetition(paraLoop).cleaned, `Analysis:\n${para}`);

  // 3. Numbered/bulleted identical consecutive lines with incrementing prefix + trailing partial
  const numberedLoop =
    'Steps:\n1. Inspect src/core/swarm.ts for worker loop checks.\n2. Inspect src/core/swarm.ts for worker loop checks.\n3. Inspect src/core/swarm.ts for worker loop checks.\n4. Inspect src/core/swarm.ts for worker loop checks.\n5. Inspect src/core';
  const numberedMatch = detectVerbatimRepetition(numberedLoop);
  assert.ok(numberedMatch);
  assert.equal(numberedMatch.kind, 'consecutive_lines');
  assert.equal(
    stripTrailingRepetition(numberedLoop).cleaned,
    'Steps:\n1. Inspect src/core/swarm.ts for worker loop checks.',
  );

  // 4. Short repeated phrase loop (8+ repeats)
  const shortPhrase = 'Let me check. '.repeat(9);
  assert.ok(detectVerbatimRepetition(shortPhrase));
  assert.equal(stripTrailingRepetition(shortPhrase).cleaned, 'Let me check.');
});

test('repetitionGuard never false-positives on valid TypeScript, JSX, Markdown tables, JSON, or 2x emphasis', () => {
  const validCode = [
    '```tsx',
    'export function List() {',
    '  return (',
    '    <div>',
    '      <div><span>Item</span></div>',
    '      <div><span>Item</span></div>',
    '      <div><span>Item</span></div>',
    '    </div>',
    '  );',
    '}',
    '```',
  ].join('\n');
  assert.equal(detectVerbatimRepetition(validCode), null);

  const validMarkdown = [
    '| Column A | Column B | Column C |',
    '| --- | --- | --- |',
    '| row 1 | ok | pass |',
    '| row 2 | ok | pass |',
    '',
    '------------------------------------------------------------------------',
  ].join('\n');
  assert.equal(detectVerbatimRepetition(validMarkdown), null);

  const validJsonArray = JSON.stringify(
    Array.from({ length: 6 }, (_, i) => ({ id: i, name: 'worker', status: 'ok' })),
    null,
    2,
  );
  assert.equal(detectVerbatimRepetition(validJsonArray), null);

  const validTwoTimes = 'Verified src/App.tsx compiles cleanly. Verified src/App.tsx compiles cleanly.';
  assert.equal(detectVerbatimRepetition(validTwoTimes), null);
});

test('createLiveRepetitionMonitor trips immediately during streaming when a verbatim loop develops', () => {
  const monitor = createLiveRepetitionMonitor(20);
  let buf = 'First I read src/core/swarm.ts.\n';
  const repeatedUnit = 'Now checking whether the worker temperature setting is high enough.\n';
  const streamText = buf + repeatedUnit.repeat(5);

  let trippedAt = -1;
  for (let i = 0; i < streamText.length; i += 8) {
    buf = streamText.slice(0, Math.min(streamText.length, i + 8));
    if (monitor.check(buf)) {
      trippedAt = buf.length;
      break;
    }
  }

  assert.ok(trippedAt > 0 && trippedAt < streamText.length);
  assert.equal(monitor.getState().tripped, true);
  assert.equal(
    stripTrailingRepetition(buf).cleaned,
    'First I read src/core/swarm.ts.\nNow checking whether the worker temperature setting is high enough.',
  );
});

test('Swarm worker sampling, prompts, round signature, and read-tool caching prevent greedy/duplicate loops', () => {
  const profile = resolveAgentExecutionProfile(4096, {
    id: 'tiny-worker',
    name: 'qwen3-1.7b',
    architecture: 'qwen3',
    quantization: 'Q4_K_M',
    contextLimit: 4096,
    chatTemplate: 'ChatML',
    backendType: 'lowcon_local',
    filePath: 'http://127.0.0.1:41740/v1',
    fileSizeBytes: 1.2 * 1024 ** 3,
  });

  const initialSampling = resolveSwarmWorkerSampling(profile, 0);
  const retry1Sampling = resolveSwarmWorkerSampling(profile, 1);
  const retry2Sampling = resolveSwarmWorkerSampling(profile, 2);
  assert.ok(initialSampling.temperature >= 0.28);
  assert.ok(initialSampling.repeatPenalty > 1.0 && initialSampling.presencePenalty > 0);
  assert.ok(retry1Sampling.temperature > initialSampling.temperature);
  assert.ok(retry1Sampling.repeatPenalty > initialSampling.repeatPenalty);
  assert.ok(retry2Sampling.repeatPenalty >= retry1Sampling.repeatPenalty);

  const prompt = buildSwarmWorkerSystemPrompt({
    task: {
      id: 't1',
      title: 'Check file',
      instructions: 'Inspect swarm.ts',
      targetFiles: ['src/core/swarm.ts'],
      mode: 'read_only',
    },
    profile,
    workerTools: [],
  });
  assert.match(prompt, /Never repeat/i);

  const recovery = buildSwarmRepetitionRecoveryPrompt({
    hasPriorActions: true,
    cleanedPartial: 'Inspected swarm.ts.',
    channel: 'thinking',
  });
  assert.match(recovery, /Do NOT re-open <think>/i);
  assert.match(buildSwarmWrapUpPrompt(), /Stop calling tools now/i);

  const sig1 = buildSwarmWorkerRoundSignature(
    [{ function: { name: 'find_files', arguments: '{"subdir":"src","pattern":"*.ts"}' } }],
    'Searching files',
  );
  const sig2 = buildSwarmWorkerRoundSignature(
    [{ function: { name: 'find_files', arguments: '{"pattern": "*.ts", "subdir": "src"}' } }],
    'Searching   files',
  );
  assert.equal(sig1, sig2);

  assert.equal(
    buildReadToolSignature('find_files', '{"pattern":" *.ts ","subdir":"src"}'),
    buildReadToolSignature('find_files', '{"subdir":"src","pattern":"*.ts"}'),
  );
  assert.equal(
    buildReadToolSignature('read_files_batch', '{"paths":[" src/a.ts ","src/b.ts"]}'),
    buildReadToolSignature('read_files_batch', '{"paths":["src/a.ts","src/b.ts"]}'),
  );
});

test('swarm follow-up intent, plan reconciliation, edit verification, and wrap-up tool ledger prevent loops and hallucinated edits', () => {
  // 1. Follow-up turn inherits explicit swarm intent from recent user turns or plan steps
  assert.equal(hasExplicitSwarmIntent('Back to work, Hugo.', ['Deploy and swarm a sub-agent into the Clicker app.']), true);
  assert.equal(hasExplicitSwarmIntent('Continue', [], ['Swarm sub-agent to analyze code']), true);
  assert.equal(hasExplicitSwarmIntent('Fix typo in README.md', ['Explain how arrays work'], ['Read README']), false);

  // 2. Plan reconciliation marks swarm step done on ok=true (promoting next step) and failed on ok=false
  const initialPlan = [
    { title: 'Inspect project structure', status: 'done' as const },
    { title: 'Swarm sub-agent to analyze bugs', status: 'in_progress' as const },
    { title: 'Fix identified issues', status: 'pending' as const },
  ];
  const afterOk = reconcilePlanStepsAfterToolAction(initialPlan, { toolName: 'swarm', ok: true });
  assert.equal(afterOk[1].status, 'done');
  assert.equal(afterOk[2].status, 'in_progress');
  const afterFail = reconcilePlanStepsAfterToolAction(initialPlan, { toolName: 'swarm', ok: false });
  assert.equal(afterFail[1].status, 'failed');

  // 3. Edit subtask with 0 files modified and failed edit_project_file calls is marked failed (no silent hallucinated ok)
  const hallucinatedEdit = resolveSwarmSubtaskVerification({
    mode: 'edit',
    workerCancelled: false,
    workerSummaryText: 'clicker-app/index.html was edited. Blockers: None.',
    workerActions: ['Read clicker-app/index.html L1-200', 'Failed edit_project_file: old_text mismatch'],
    filesModified: [],
    actionEntries: [
      { verb: 'Analyzed', label: 'index.html', status: 'ok' },
      { verb: 'Failed', label: 'edit_project_file: old_text mismatch', status: 'failed' },
    ],
  });
  assert.equal(hallucinatedEdit.status, 'failed');
  assert.match(hallucinatedEdit.summary, /VERIFIED FAILURE/);
  assert.equal(hallucinatedEdit.failedActions.length, 1);

  // Successful edit subtask remains ok
  const realEdit = resolveSwarmSubtaskVerification({
    mode: 'edit',
    workerCancelled: false,
    workerSummaryText: 'Updated buyUpgrade in app.js.',
    workerActions: ['Edited clicker-app/app.js (+1/-3)'],
    filesModified: ['clicker-app/app.js'],
    actionEntries: [{ verb: 'Edited', label: 'app.js', status: 'ok' }],
  });
  assert.equal(realEdit.status, 'ok');

  // 4. Wrap-up prompt includes completed tool actions so small workers do not claim read files were unseen
  const wrapUp = buildSwarmWrapUpPrompt(['Read clicker-app/app.js L1-200', 'Read clicker-app/server.js L1-31']);
  assert.match(wrapUp, /clicker-app\/app\.js L1-200/);
  assert.match(wrapUp, /Do NOT claim files listed there were not inspected/i);

  // 5. Formatted result for planner surfaces failed_actions and warns not to re-run swarm
  const formatted = JSON.parse(
    formatSwarmBatchResultForPlanner({
      workerDisplayName: 'Nemotron 4B',
      backendType: 'lowcon_local',
      durationMs: 5000,
      tasks: [
        {
          id: 't1',
          title: 'Fix UI',
          status: 'failed',
          summary: hallucinatedEdit.summary,
          filesModified: [],
          toolActions: ['Failed edit_project_file: old_text mismatch'],
          failedActions: hallucinatedEdit.failedActions,
          error: hallucinatedEdit.error,
        },
      ],
    }),
  ) as { status: string; next_step: string; tasks: Array<{ failed_actions?: string[] }> };
  assert.equal(formatted.status, 'error');
  assert.equal(formatted.tasks[0].failed_actions?.length, 1);
  assert.match(formatted.next_step, /Do NOT re-run swarm/i);
});

test('compactOlderAgentToolTurns keeps swarm summaries, stripFallbackToolCallMarkup removes Gemma 4 tokens, and Auto swarm worker selection works', () => {
  // 1. Compaction preserves swarm subtask summaries, errors, and failed_actions (never leaves planner blind!)
  const swarmJson = formatSwarmBatchResultForPlanner({
    workerDisplayName: 'Nemotron 4B',
    backendType: 'lowcon_local',
    durationMs: 4200,
    tasks: [
      {
        id: 't1',
        title: 'Investigate bug',
        status: 'ok',
        summary: 'Found missing #clickMe button ID in index.html matching app.js L146.',
        filesModified: [],
        toolActions: ['Read app.js L1-200'],
      },
    ],
  });
  const compacted = compactOlderAgentToolTurns(
    [
      { role: 'assistant', content: '', toolCalls: [{ id: 's1', type: 'function', function: { name: 'swarm', arguments: '{}' } }] },
      { role: 'tool', name: 'swarm', content: swarmJson },
      { role: 'assistant', content: '', toolCalls: [{ id: 'r1', type: 'function', function: { name: 'read_file_lines', arguments: '{}' } }] },
      { role: 'tool', name: 'read_file_lines', content: '{"status":"ok"}' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'r2', type: 'function', function: { name: 'search_in_files', arguments: '{}' } }] },
      { role: 'tool', name: 'search_in_files', content: '{"status":"ok"}' },
    ],
    1,
  );
  const kept = JSON.parse(compacted[1].content ?? '{}') as { tasks?: Array<{ summary?: string }> };
  assert.match(kept.tasks?.[0]?.summary ?? '', /missing #clickMe button ID/i);

  // 2. Gemma 4 leaked tokens are stripped cleanly
  assert.equal(stripFallbackToolCallMarkup('<|tool_call>'), '');
  assert.equal(stripFallbackToolCallMarkup('Checking files.\n<|tool_call|>'), 'Checking files.');
  assert.equal(stripFallbackToolCallMarkup('<|channel>thought\nOkay done.<channel|>'), 'Okay done.');

  // 3. Default mode inference picks read_only for investigation tasks & parses worker_model
  const parsedArgs = parseSwarmToolArgs(
    JSON.stringify({
      worker_model: 'Fast 3B',
      tasks: [
        { title: 'Investigate clicker bug', instructions: 'Analyze app.js and report findings.' },
        { title: 'Fix click handler', instructions: 'Edit app.js to bind click event.' },
      ],
    }),
  );
  assert.equal(parsedArgs.ok, true);
  if (parsedArgs.ok) {
    assert.equal(parsedArgs.args.workerModel, 'Fast 3B');
    assert.equal(parsedArgs.args.tasks[0].mode, 'read_only');
    assert.equal(parsedArgs.args.tasks[1].mode, 'edit');
  }

  // 4. Auto worker mode lists models with speed/size tiers and resolves planner choice or fastest fallback
  const settings = createDefaultSettings();
  settings.activeBackendType = 'lowcon_local';
  settings.swarm = { enabled: true, workerModelId: AUTO_SWARM_WORKER_ID, maxWorkersPerBatch: 4, maxWorkerToolRounds: 6 };
  assert.equal(isAutoSwarmWorker(settings), true);

  const planner = makeGgufWorkerProfile({
    id: 'lowcon_gguf_gemma-4-12b.gguf',
    name: 'Gemma 4 12B',
    fileSizeBytes: 6.5 * 1024 ** 3,
  });
  const fastWorker = makeGgufWorkerProfile({
    id: 'lowcon_gguf_nanbeige-3b.gguf',
    name: 'Fast 3B',
    fileSizeBytes: 3.1 * 1024 ** 3,
  });
  const midWorker = makeGgufWorkerProfile({
    id: 'lowcon_gguf_qwen-9b.gguf',
    name: 'Qwen 9B',
    fileSizeBytes: 5.2 * 1024 ** 3,
  });
  const models = [planner, fastWorker, midWorker];
  assert.equal(canEnableSwarmTool(settings, planner), true);

  const opts = listAvailableSwarmWorkers(settings, models);
  const dynamicDef = buildSwarmToolDefinition({
    allowModelChoice: true,
    workerOptions: opts,
    activeModelId: planner.id,
  });
  assert.match(dynamicDef.function.description, /Fast 3B/);
  assert.match(dynamicDef.function.description, /Qwen 9B/);
  assert.match(dynamicDef.function.description, /full control/i);
  assert.match(dynamicDef.function.description, /3B/);
  assert.match(dynamicDef.function.description, /9B/);
  assert.doesNotMatch(dynamicDef.function.description, /Gemma 4 12B/);

  const params = dynamicDef.function.parameters as {
    required?: string[];
    properties?: { worker_model?: { enum?: string[] } };
  };
  assert.ok(params.required?.includes('worker_model'));
  assert.deepEqual(params.properties?.worker_model?.enum, [fastWorker.id, midWorker.id]);

  const pickedMid = resolveSwarmWorkerTarget(settings, models, planner, 'Qwen 9B');
  assert.equal(pickedMid.ok, true);
  if (pickedMid.ok) {
    assert.equal(pickedMid.target.id, midWorker.id);
    assert.equal(pickedMid.target.selectionSource, 'planner');
  }
  const pickedReadFallback = resolveSwarmWorkerTarget(settings, models, planner, undefined, null, {
    preferCapableFallback: false,
  });
  assert.equal(pickedReadFallback.ok, true);
  if (pickedReadFallback.ok) {
    assert.equal(pickedReadFallback.target.id, fastWorker.id);
    assert.equal(pickedReadFallback.target.selectionSource, 'fallback');
  }
  const pickedEditFallback = resolveSwarmWorkerTarget(settings, models, planner, undefined, null, {
    preferCapableFallback: true,
  });
  assert.equal(pickedEditFallback.ok, true);
  if (pickedEditFallback.ok) {
    assert.equal(pickedEditFallback.target.id, midWorker.id);
    assert.equal(pickedEditFallback.target.selectionSource, 'fallback');
  }
  // Explicit user prompt preference ("cheap, fast") overrides edit fallback
  const pickedCheapOverride = resolveSwarmWorkerTarget(settings, models, planner, undefined, null, {
    preferCapableFallback: true,
    userPromptHint: 'launch a cheap, fast subagent to clean up the mistakes',
  });
  assert.equal(pickedCheapOverride.ok, true);
  if (pickedCheapOverride.ok) {
    assert.equal(pickedCheapOverride.target.id, fastWorker.id);
    assert.equal(pickedCheapOverride.target.selectionSource, 'fallback');
  }
  // Edit subtask that modified 0 files cannot silently pass as ok
  const noEditsMade = resolveSwarmSubtaskVerification({
    mode: 'edit',
    workerCancelled: false,
    workerSummaryText: 'I did not edit anything because tool calls were disabled.',
    workerActions: ['Read game/game.js L1-155'],
    filesModified: [],
    actionEntries: [{ verb: 'Analyzed', label: 'game.js', status: 'ok' }],
  });
  assert.equal(noEditsMade.status, 'failed');
  assert.match(noEditsMade.summary, /NO FILES MODIFIED/);

  // 5. SettingsView renders Auto option
  const settingsHtml = renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings,
      models,
      activeModel: planner,
      diagnosticEntries: [],
      isTestingConnection: false,
      onUpdateSettings: () => {},
      onSwitchBackend: () => {},
      onTestLmStudioConnection: async () => {},
      onSelectLmModel: () => {},
      onLockVault: async () => ({ ok: true }),
      onClearDiagnostics: () => {},
      initialCategory: 'tools',
    }),
  );
  assert.match(settingsHtml, /value="auto"/);
  assert.match(settingsHtml, /Auto — Let planner model choose/);
});

test('read deduplication prevents already_in_context deadlock after compaction, catches "start by reading", and preserves sentence spacing on continuation', () => {
  // 1. Compacted / suppressed tool outputs are detected so re-reads deliver real content
  assert.equal(
    isCompactedToolResultContent(
      '{"status":"ok","path":"app.js","note":"Older read compacted. See [Working State] or re-read lines if exact text is needed."}',
    ),
    true,
  );
  assert.equal(isCompactedToolResultContent('{"status":"already_in_context","message":"..."}'), true);
  assert.equal(isCompactedToolResultContent('{"status":"ok","content":"console.log(1)","truncated_for_budget":true}'), true);
  assert.equal(isCompactedToolResultContent('{"status":"ok","path":"app.js","content":"function addScore() {}"}'), false);

  const msgs = [
    { role: 'tool', tool_call_id: 'call_real', content: '{"status":"ok","path":"app.js","content":"const x = 1;"}' },
    { role: 'tool', tool_call_id: 'call_stub', content: '{"status":"ok","path":"styles.css","note":"Older read compacted."}' },
  ];
  assert.equal(isReadResultVerbatimInMessages(msgs, 'call_real'), true);
  assert.equal(isReadResultVerbatimInMessages(msgs, 'call_stub'), false);
  assert.equal(isReadResultVerbatimInMessages(msgs, 'call_dropped'), false);

  // 2. Unfulfilled promise detector catches "I'll start by reading..." and "I will now launch..."
  assert.equal(
    detectUnfulfilledToolPromise(
      "I'll start by reading the files to understand the current state of the application.",
    ),
    true,
  );
  assert.equal(
    detectUnfulfilledToolPromise('Next Step: I will now launch the game for preview.'),
    true,
  );
  assert.equal(
    detectUnfulfilledToolPromise("Let's inspect everything later if you want."),
    false,
  );

  // 3. Continuation overlap prevents gluing sentences ("first." + "Yes — ...")
  assert.equal(
    dedupeContinuationOverlap('Reading it in full first.', 'Yes — continuing from that.'),
    '\n\nYes — continuing from that.',
  );
  // Mid-word cut without sentence terminator stays seamless
  assert.equal(
    dedupeContinuationOverlap('continu', 'ing seamlessly'),
    'ing seamlessly',
  );
  // Exact overlap trims cleanly
  assert.equal(
    dedupeContinuationOverlap('The bug is inside buyUpgrade.', 'inside buyUpgrade. We should fix it.'),
    ' We should fix it.',
  );
});

test('swarm worker recovery grants wrap-up rounds after final-round guards, trims cut-off thinking fallback cleanly, and rejects empty read-only runs', () => {
  // 1. Recovery round grants up to maxExtraRecoveryRounds past maxWorkerRounds
  const r0 = computeNextSwarmWorkerLoopLimit(6, 6, 6, 2);
  assert.deepEqual(r0, { canContinue: true, nextLoopLimit: 7 });
  const r1 = computeNextSwarmWorkerLoopLimit(7, 7, 6, 2);
  assert.deepEqual(r1, { canContinue: true, nextLoopLimit: 8 });
  const r2 = computeNextSwarmWorkerLoopLimit(8, 8, 6, 2);
  assert.deepEqual(r2, { canContinue: false, nextLoopLimit: 8 });

  // Mid-loop continues without bumping limit
  const rMid = computeNextSwarmWorkerLoopLimit(2, 6, 6, 2);
  assert.deepEqual(rMid, { canContinue: true, nextLoopLimit: 6 });

  // 2. Fallback summary extraction strips markup, keeps structured headings/lists intact,
  // and drops trailing incomplete fragments and dangling numbered markers like "\n8."
  const rawThinking =
    '<|channel>thought\nLet me double check everything carefully.\n\n### Bugs identified in app.js:\n1. server.js does not sanitize req.url against path traversal.\n2. git_status failed because directory is not a git repo.\n3. renderUpgrades appends without clearing.\n8.';
  const extracted = extractSwarmThinkingFallbackSummary(rawThinking, 200);
  assert.doesNotMatch(extracted, /<\|channel>thought/);
  assert.doesNotMatch(extracted, /\n8\.\s*$/);
  assert.match(extracted, /### Bugs identified in app\.js:/);
  assert.match(extracted, /path traversal\./);
  assert.match(extracted, /renderUpgrades appends without clearing\./);

  const danglingTail = extractSwarmThinkingFallbackSummary(
    'Found issue 1: server.js does not sanitize req.url against path traversal.\nFound issue 2: git_status failed because directory is not a git repo.\n\nAlso note',
  );
  assert.doesNotMatch(danglingTail, /Also note$/);
  assert.match(danglingTail, /git_status failed/);

  // 3. Empty-summary read_only subtask is flagged failed (never ok) so planner won't hallucinate
  const emptyReadOnly = resolveSwarmSubtaskVerification({
    mode: 'read_only',
    workerCancelled: false,
    workerSummaryText: '',
    workerActions: ['Read clicker-app/app.js L1-200', 'Read clicker-app/server.js L1-31'],
    filesModified: [],
    actionEntries: [],
  });
  assert.equal(emptyReadOnly.status, 'failed');
  assert.match(emptyReadOnly.summary, /NO ANALYSIS RETURNED/);
  assert.match(emptyReadOnly.summary, /Do NOT invent or assume findings/);

  // Real summary still passes as ok
  const goodReadOnly = resolveSwarmSubtaskVerification({
    mode: 'read_only',
    workerCancelled: false,
    workerSummaryText: 'server.js serves static files without path traversal validation.',
    workerActions: ['Read clicker-app/server.js L1-31'],
    filesModified: [],
    actionEntries: [],
  });
  assert.equal(goodReadOnly.status, 'ok');

  // 4. Wrap-up prompt suppresses re-opening <think> and guessing unseen files
  const wrapPrompt = buildSwarmWrapUpPrompt(['Read clicker-app/server.js L1-31']);
  assert.match(wrapPrompt, /Do NOT re-open <think>/);
  assert.match(wrapPrompt, /Never guess contents/);

  // 5. Stage 3 silent dropping of live tool turns is detected so compaction runs instead of deleting reads
  const filler = 'x'.repeat(2500);
  const workerTurns = [
    { id: 'task', role: 'user' as const, content: 'Inspect app.js', isPinned: true },
    {
      id: 'a1',
      role: 'assistant' as const,
      content: '',
      toolCalls: [{ id: 'c1', type: 'function' as const, function: { name: 'read_file_lines', arguments: '{"path":"app.js"}' } }],
    },
    { id: 't1', role: 'tool' as const, toolCallId: 'c1', name: 'read_file_lines', content: JSON.stringify({ status: 'ok', content: filler }) },
    {
      id: 'a2',
      role: 'assistant' as const,
      content: '',
      toolCalls: [{ id: 'c2', type: 'function' as const, function: { name: 'read_file_lines', arguments: '{"path":"styles.css"}' } }],
    },
    { id: 't2', role: 'tool' as const, toolCallId: 'c2', name: 'read_file_lines', content: JSON.stringify({ status: 'ok', content: filler }) },
  ];
  const workerTurnIds = new Set(workerTurns.map((t) => t.id));
  const rawOverflow = assembleContext(
    {
      coreInstruction: 'Worker prompt',
      pinnedFacts: [],
      retrievedMemories: [],
      summaries: [],
      currentUserMessage: '',
      conversationTurns: workerTurns,
    },
    {
      modelContextLimit: 2048,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'ChatML',
      allowEmptyUserMessage: true,
      trimToTargetRatio: 0.92,
    },
  );
  assert.equal(rawOverflow.ok, true);
  assert.equal(didAssembleDropInTurnCandidates(rawOverflow, workerTurnIds), true);

  const compactedTurns = compactOlderAgentToolTurns(workerTurns, 1, true);
  const afterCompact = assembleContext(
    {
      coreInstruction: 'Worker prompt',
      pinnedFacts: [],
      retrievedMemories: [],
      summaries: [],
      currentUserMessage: '',
      conversationTurns: compactedTurns,
    },
    {
      modelContextLimit: 2048,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'ChatML',
      allowEmptyUserMessage: true,
      trimToTargetRatio: 0.92,
    },
  );
  assert.equal(afterCompact.ok, true);
  assert.equal(didAssembleDropInTurnCandidates(afterCompact, workerTurnIds), false);

  // 6. Multi-task swarm batch result stays compact to protect the planner's context window
  const longText = 'Finding details. '.repeat(200);
  const compactBatch = JSON.parse(
    formatSwarmBatchResultForPlanner({
      workerDisplayName: 'Qwen 3.5 9B',
      backendType: 'lowcon_local',
      durationMs: 12000,
      tasks: [
        {
          id: 't1',
          title: 'Audit A',
          status: 'ok',
          summary: longText,
          filesModified: ['clicker-app/app.js'],
          toolActions: Array.from({ length: 12 }, (_, i) => `Read file ${i}`),
        },
        {
          id: 't2',
          title: 'Audit B',
          status: 'ok',
          summary: longText,
          filesModified: [],
          toolActions: ['Read index.html'],
        },
      ],
    }),
  ) as {
    tasks: Array<{ summary: string; tool_actions: string[]; files_modified: string[] }>;
    files_modified: string[];
    next_step: string;
  };
  assert.ok(compactBatch.tasks[0].summary.length <= 900);
  assert.ok(compactBatch.tasks[0].tool_actions.length <= 6);
  assert.deepEqual(compactBatch.files_modified, ['clicker-app/app.js']);
  assert.match(compactBatch.next_step, /already edited or deleted/);
});

