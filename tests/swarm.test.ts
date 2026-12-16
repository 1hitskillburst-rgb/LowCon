import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatView } from '../src/components/chat/ChatView.tsx';
import { SwarmInspectorPanel } from '../src/components/chat/SwarmInspectorPanel.tsx';
import { SettingsView } from '../src/components/views/SettingsView.tsx';
import {
  compactOlderAgentToolTurns,
  resolveAgentExecutionProfile,
} from '../src/core/agentPolicy.ts';
import { InferenceController } from '../src/core/inference.ts';
import { selectOptInLocalAndMcpTools } from '../src/core/localTools.ts';
import { DiagnosticLogger } from '../src/core/privacy.ts';
import { createDefaultSettings } from '../src/core/storage.ts';
import {
  buildSwarmWorkerSystemPrompt,
  buildSwarmWorkerTaskPrompt,
  canEnableSwarmTool,
  formatSwarmBatchResultForPlanner,
  formatSwarmTriggerDisplay,
  hasExplicitSwarmRequest,
  isSwarmRunActive,
  listAvailableSwarmWorkers,
  parseSwarmToolArgs,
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
