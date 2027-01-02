import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AGENT_WELCOME_GREETINGS,
  ChatView,
  formatEmptySessionGreeting,
  getTimeOfDayGreeting,
} from '../src/components/chat/ChatView.tsx';
import { parseSseLine } from '../src/core/inference.ts';
import { isBriefStatusAnnouncement } from '../src/core/localTools.ts';
import { ContextPanel } from '../src/components/chat/ContextPanel.tsx';
import { RightSidebarPanel } from '../src/components/chat/RightSidebarPanel.tsx';
import { SidebarNav } from '../src/components/layout/SidebarNav.tsx';
import { ProfileView } from '../src/components/views/ProfileView.tsx';
import { assembleContext, buildTurnContextBudget } from '../src/core/context.ts';
import {
  clampLeftSidebarWidth,
  clampRightSidebarWidth,
  LEFT_SIDEBAR_DEFAULT,
  LEFT_SIDEBAR_MAX,
  LEFT_SIDEBAR_MIN,
  RIGHT_SIDEBAR_DEFAULT,
  RIGHT_SIDEBAR_MAX,
  RIGHT_SIDEBAR_MIN,
} from '../src/core/sidebarLayout.ts';
import { formatThinkingDuration } from '../src/core/privacy.ts';
import { createDefaultWorkspace, resolveOrCreateEmptySession } from '../src/core/storage.ts';
import { getMessageTotalTokens, getSessionTotalTokens } from '../src/core/tokenUsage.ts';
import { resolveModelDisplayName } from '../src/core/modelNames.ts';

test('ChatView renders Copy and Retry buttons under user messages', () => {
  const ws = createDefaultWorkspace();
  const session = {
    ...ws.sessions[0],
    messages: [
      {
        id: 'u_1',
        role: 'user' as const,
        authorName: 'You',
        createdAt: Date.now() - 2000,
        content: 'Write a linked list in Rust',
        sources: [],
      },
      {
        id: 'a_1',
        role: 'assistant' as const,
        authorName: 'LowCon',
        createdAt: Date.now() - 1000,
        content: 'Here is a linked list implementation.',
        sources: [],
      },
    ],
  };

  const html = renderToStaticMarkup(
    React.createElement(ChatView, {
      session,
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
      onRetryUserMessage: () => {},
    }),
  );

  assert.ok(html.includes('data-testid="copy-user-message-u_1"'));
  assert.ok(html.includes('data-testid="retry-user-message-u_1"'));
  assert.ok(html.includes('data-testid="message-model-attribution-a_1"'));
  assert.ok(
    html.indexOf('data-testid="message-model-attribution-a_1"') <
      html.indexOf('data-testid="copy-assistant-message-a_1"'),
  );
  assert.ok(html.includes('aria-label="Copy prompt"'));
  assert.ok(html.includes('aria-label="Retry prompt"'));
  assert.ok(html.includes('data-testid="save-note-assistant-message-a_1"'));
  assert.equal(html.includes('View sources'), false);
  assert.equal(html.includes('>Copy<'), false);
  assert.equal(html.includes('>Retry<'), false);
  assert.equal(html.includes('>Save as note<'), false);
});

test('ChatView renders Queue button while generating and queued banner with Cancel button', () => {
  const ws = createDefaultWorkspace();
  const baseProps = {
    session: ws.sessions[0],
    models: ws.models,
    activeModelId: ws.activeModelId,
    onSelectActiveModel: () => {},
    connectedLmModels: [],
    selectedLmModel: '',
    onSelectLmModel: () => {},
    effortLevel: 'medium' as const,
    onChangeEffortLevel: () => {},
    backendLabel: 'Offline Mock',
    workerStatus: {
      state: 'generating' as const,
      modelId: ws.models[0].id,
      modelName: ws.models[0].name,
      sessionId: ws.sessions[0].id,
    },
    composerText: 'Follow up question',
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
    onSendQueuedNow: () => {},
    onEditQueuedRequest: () => {},
    onCancelQueuedRequest: () => {},
  };

  // Before queuing: Queue button is intentionally removed from chat bar (queueing is implied via Enter)
  const readyToQueueHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      ...baseProps,
      queuedRequest: null,
      hasQueuedRequestAnywhere: false,
    }),
  );
  assert.equal(readyToQueueHtml.includes('data-testid="queue-message-button"'), false);
  assert.ok(readyToQueueHtml.includes('data-testid="composer-stop-button"'));
  assert.equal(readyToQueueHtml.includes('data-testid="queued-request-banner"'), false);

  // With 1 queued request: Standalone card sits above composer with heading, count, status, toggle, and send/edit/delete icons
  const queuedHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      ...baseProps,
      composerText: '',
      queuedRequest: {
        rawInput: 'Follow up question',
        attachedFile: null,
      },
      hasQueuedRequestAnywhere: true,
    }),
  );
  assert.ok(queuedHtml.includes('data-testid="queued-request-banner"'));
  assert.ok(queuedHtml.includes('Queued Messages'));
  assert.ok(queuedHtml.includes('data-testid="queued-messages-count"'));
  assert.ok(queuedHtml.includes('Waiting for current response...'));
  assert.ok(queuedHtml.includes('data-testid="queued-messages-toggle"'));
  assert.ok(queuedHtml.includes('Follow up question'));
  assert.ok(queuedHtml.includes('data-testid="send-queued-now"'));
  assert.ok(queuedHtml.includes('data-testid="edit-queued-request"'));
  assert.ok(queuedHtml.includes('data-testid="cancel-queued-request"'));
  assert.ok(
    queuedHtml.indexOf('data-testid="queued-request-banner"') <
      queuedHtml.indexOf('data-testid="chat-composer-card"'),
  );
  assert.equal(queuedHtml.includes('data-testid="queue-message-button"'), false);
});

test('ChatView header renders sidebar toggle icons and omits legacy Worker/LM/Model dropdown', () => {
  const ws = createDefaultWorkspace();
  const html = renderToStaticMarkup(
    React.createElement(ChatView, {
      session: ws.sessions[0],
      models: ws.models,
      activeModelId: ws.activeModelId,
      onSelectActiveModel: () => {},
      connectedLmModels: ['qwen3-8b'],
      selectedLmModel: 'qwen3-8b',
      onSelectLmModel: () => {},
      effortLevel: 'medium',
      onChangeEffortLevel: () => {},
      backendLabel: 'LM Studio (Loopback)',
      workerStatus: {
        state: 'loaded',
        modelId: ws.models[0].id,
        modelName: ws.models[0].name,
        backend: 'lm_studio',
        contextLimit: 8192,
      },
      leftSidebarOpen: true,
      onToggleLeftSidebar: () => {},
      rightSidebarOpen: false,
      onToggleRightSidebar: () => {},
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

  assert.ok(html.includes('data-testid="toggle-left-sidebar"'));
  assert.ok(html.includes('data-testid="toggle-right-sidebar"'));
  assert.equal(html.includes('Worker ready'), false);
  assert.equal(html.includes('LM Studio (Loopback)'), false);
  assert.equal(html.includes('chat-active-model-select'), false);
});

test('Sidebar resize clamping and resizer handles behave accurately on left and right sidebars', () => {
  assert.equal(clampLeftSidebarWidth(50), LEFT_SIDEBAR_MIN);
  assert.equal(clampLeftSidebarWidth(900), LEFT_SIDEBAR_MAX);
  assert.equal(clampLeftSidebarWidth(Number.NaN), LEFT_SIDEBAR_DEFAULT);

  assert.equal(clampRightSidebarWidth(100), RIGHT_SIDEBAR_MIN);
  assert.equal(clampRightSidebarWidth(2000), RIGHT_SIDEBAR_MAX);
  assert.ok(RIGHT_SIDEBAR_MAX >= 960);
  assert.equal(clampRightSidebarWidth(Number.POSITIVE_INFINITY), RIGHT_SIDEBAR_DEFAULT);

  const ws = createDefaultWorkspace();
  const longTitle = 'A very long session title that expands smoothly when sidebar is widened';
  const leftHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      currentTab: 'chat',
      onSelectTab: () => {},
      sessions: [{ ...ws.sessions[0], title: longTitle }],
      activeSessionId: ws.activeSessionId,
      generatingSessionId: null,
      onSelectSession: () => {},
      onNewSession: () => {},
      onDeleteSession: () => {},
      width: 360,
      onResizeWidth: () => {},
    }),
  );
  assert.ok(leftHtml.includes('data-testid="left-sidebar-resizer"'));
  assert.ok(leftHtml.includes('width:360px'));
  assert.ok(leftHtml.includes(longTitle));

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

  const rightHtml = renderToStaticMarkup(
    React.createElement(RightSidebarPanel, {
      activeTab: 'context',
      onSelectTab: () => {},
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
      width: 390,
      onResizeWidth: () => {},
    }),
  );
  assert.ok(rightHtml.includes('data-testid="right-sidebar-resizer"'));
  assert.ok(rightHtml.includes('width:390px'));
});

test('ChatView renders tools only in the dropdown and shows Continue notice when max_tokens cuts off before visible text', () => {
  const ws = createDefaultWorkspace();
  const session = {
    ...ws.sessions[0],
    messages: [
      {
        id: 'u_cutoff',
        role: 'user' as const,
        authorName: 'You',
        createdAt: Date.now() - 2000,
        content: 'Inspect src/App.tsx',
        sources: [],
      },
      {
        id: 'a_cutoff',
        role: 'assistant' as const,
        authorName: 'LowCon',
        createdAt: Date.now() - 1000,
        content: '',
        thinkingContent: 'Long chain of thought analyzing the tool outputs...',
        stopReason: 'max_tokens' as const,
        actionEntries: [
          {
            id: 'act_1',
            kind: 'read' as const,
            verb: 'Read',
            label: 'src/App.tsx',
            path: 'src/App.tsx',
            status: 'ok' as const,
          },
        ],
        toolActivity: ['Read src/App.tsx'],
        sources: [],
      },
    ],
  };

  const html = renderToStaticMarkup(
    React.createElement(ChatView, {
      session,
      models: ws.models,
      activeModelId: ws.activeModelId,
      onSelectActiveModel: () => {},
      connectedLmModels: [],
      selectedLmModel: '',
      onSelectLmModel: () => {},
      effortLevel: 'medium',
      mergeToolUseAndThinking: false,
      onChangeEffortLevel: () => {},
      backendLabel: 'Offline Mock',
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
      onContinueMessage: () => {},
    }),
  );

  assert.ok(html.includes('data-testid="tool-activity-a_cutoff"'));
  assert.ok(html.includes('data-testid="empty-response-notice"'));
  assert.ok(html.includes('data-testid="continue-message-a_cutoff"'));
  assert.ok(!html.includes('Completed: Read src/App.tsx'));
});

test('formatThinkingDuration formats seconds, minutes, and hours cleanly', () => {
  assert.equal(formatThinkingDuration(0), '0s');
  assert.equal(formatThinkingDuration(-250), '0s');
  assert.equal(formatThinkingDuration(Number.NaN), '0s');
  assert.equal(formatThinkingDuration(4230), '4s');
  assert.equal(formatThinkingDuration(59999), '59s');
  assert.equal(formatThinkingDuration(60000), '1m 0s');
  assert.equal(formatThinkingDuration(65400), '1m 5s');
  assert.equal(formatThinkingDuration(3599999), '59m 59s');
  assert.equal(formatThinkingDuration(3600000), '1h 0m 0s');
  assert.equal(formatThinkingDuration(3665000), '1h 1m 5s');
  assert.equal(formatThinkingDuration(9045000), '2h 30m 45s');
});

test('ChatView displays live think timer while actively thinking and h/m/s durations', () => {
  const ws = createDefaultWorkspace();
  const now = Date.now();

  const renderChatWithMessages = (messages: typeof ws.sessions[0]['messages'], isGenerating: boolean) =>
    renderToStaticMarkup(
      React.createElement(ChatView, {
        session: { ...ws.sessions[0], messages },
        models: ws.models,
        activeModelId: ws.activeModelId,
        onSelectActiveModel: () => {},
        connectedLmModels: [],
        selectedLmModel: '',
        onSelectLmModel: () => {},
        effortLevel: 'medium',
        mergeToolUseAndThinking: false,
        onChangeEffortLevel: () => {},
        backendLabel: 'Offline Mock',
        workerStatus: {
          state: isGenerating ? 'generating' : 'loaded',
          modelId: ws.models[0].id,
          modelName: ws.models[0].name,
          backend: 'mock',
          contextLimit: 8192,
          ...(isGenerating ? { sessionId: ws.sessions[0].id } : {}),
        },
        composerText: '',
        onComposerTextChange: () => {},
        attachedFile: null,
        onAttachFile: () => {},
        memoryRetrievalEnabled: true,
        onToggleMemoryRetrieval: () => {},
        isGenerating,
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

  // Actively thinking (with minutes elapsed)
  const activeHtml = renderChatWithMessages(
    [
      {
        id: 'u_live',
        role: 'user',
        authorName: 'You',
        createdAt: now - 70000,
        content: 'Solve this',
        sources: [],
      },
      {
        id: 'a_live',
        role: 'assistant',
        authorName: 'LowCon',
        createdAt: now - 69000,
        content: '',
        thinkingContent: 'Analyzing step by step...',
        thinkingStartedAt: now - 65000,
        isThinkingActive: true,
        sources: [],
      },
    ],
    true,
  );
  assert.ok(activeHtml.includes('data-testid="thinking-toggle-a_live"'));
  assert.match(activeHtml, /Thinking\.\.\. 1m [56]s/);

  // Actively thinking in multi-round turn even when visible text from earlier round exists
  const multiRoundActiveHtml = renderChatWithMessages(
    [
      {
        id: 'a_round2',
        role: 'assistant',
        authorName: 'LowCon',
        createdAt: now - 3670000,
        content: 'Checking files first...',
        thinkingContent: 'Now verifying edge cases...',
        thinkingStartedAt: now - 3665000,
        isThinkingActive: true,
        sources: [],
      },
    ],
    true,
  );
  assert.match(multiRoundActiveHtml, /Thinking\.\.\. 1h 1m [56]s/);

  // Completed thinking showing hours, minutes, seconds
  const doneHtml = renderChatWithMessages(
    [
      {
        id: 'a_done',
        role: 'assistant',
        authorName: 'LowCon',
        createdAt: now - 5000,
        content: 'Final answer.',
        thinkingContent: 'Full reasoning.',
        thinkingDurationMs: 3665000,
        isThinkingActive: false,
        sources: [],
      },
    ],
    false,
  );
  assert.ok(doneHtml.includes('Thought for 1h 1m 5s'));
});

test('ChatView displays total chat tokens next to "by model" on every assistant reply', () => {
  const ws = createDefaultWorkspace();
  const makeBudget = (promptTokens: number) => ({
    totalLimit: 8192,
    segments: [
      { key: 'sys' as const, label: 'System', tokens: promptTokens, color: '#000' },
      { key: 'out' as const, label: 'Output reserve', tokens: 1024, color: '#111', isHeld: true },
      { key: 'free' as const, label: 'Free', tokens: 8192 - promptTokens - 1024, color: '#222', isFree: true },
    ],
  });

  const session = {
    ...ws.sessions[0],
    messages: [
      {
        id: 'u_1',
        role: 'user' as const,
        authorName: 'You',
        createdAt: 1000,
        content: 'First question',
        sources: [],
      },
      {
        id: 'a_1',
        role: 'assistant' as const,
        authorName: 'LowCon',
        createdAt: 2000,
        modelName: 'Qwen 3',
        content: 'First reply.',
        tokenCount: 150,
        turnBudget: makeBudget(500),
        sources: [],
      },
      {
        id: 'u_2',
        role: 'user' as const,
        authorName: 'You',
        createdAt: 3000,
        content: 'Second question',
        sources: [],
      },
      {
        id: 'a_2',
        role: 'assistant' as const,
        authorName: 'LowCon',
        createdAt: 4000,
        modelName: 'Qwen 3',
        content: 'Second reply.',
        tokenCount: 250,
        turnBudget: makeBudget(800),
        sources: [],
      },
      {
        id: 'a_err',
        role: 'assistant' as const,
        authorName: 'LowCon',
        createdAt: 5000,
        content: 'Failed request',
        isError: true,
        tokenCount: 999,
        sources: [],
      },
    ],
  };

  // Turn 1 = 500 + 150 = 650, Turn 2 = 800 + 250 = 1050, Error message excluded => 1,700 total
  assert.equal(getMessageTotalTokens(session.messages[1]), 650);
  assert.equal(getMessageTotalTokens(session.messages[3]), 1050);
  assert.equal(getMessageTotalTokens(session.messages[4]), 0);
  assert.equal(getSessionTotalTokens(session), 1700);

  const html = renderToStaticMarkup(
    React.createElement(ChatView, {
      session,
      models: ws.models,
      activeModelId: ws.activeModelId,
      onSelectActiveModel: () => {},
      connectedLmModels: [],
      selectedLmModel: '',
      onSelectLmModel: () => {},
      effortLevel: 'medium',
      mergeToolUseAndThinking: false,
      onChangeEffortLevel: () => {},
      backendLabel: 'Offline Mock',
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

  assert.ok(html.includes('data-testid="message-turn-tokens-a_1"'));
  assert.ok(html.includes('data-testid="message-turn-tokens-a_2"'));
  assert.ok(html.includes('650 tokens'));
  assert.ok(html.includes('1,050 tokens'));
  assert.ok(!html.includes('1,700 tokens'));
  assert.ok(
    html.indexOf('data-testid="message-model-attribution-a_1"') <
      html.indexOf('data-testid="message-turn-tokens-a_1"'),
  );
  assert.ok(
    html.indexOf('data-testid="message-turn-tokens-a_1"') <
      html.indexOf('Copy', html.indexOf('data-testid="message-turn-tokens-a_1"')),
  );
});

test('RightSidebarPanel ContextPanel matches assembled prompt tokens and strictly respects includedMemoryIds', () => {
  const ws = createDefaultWorkspace();
  const pinnedInSession = {
    id: 'mem_in_session',
    title: 'Active Session Rule',
    content: 'Use TypeScript strict mode.',
    sourceReference: 'session-1',
    sourceMessageIds: [],
    createdAt: 1000,
    updatedAt: 1000,
    isPinned: true,
    isDisabled: false,
    userApproved: true,
    tags: [],
  };
  const pinnedOtherSession = {
    id: 'mem_other_session',
    sessionId: 'other_session_id',
    title: 'Other Session Rule',
    content: 'Should not appear in this prompt.',
    sourceReference: 'session-other',
    sourceMessageIds: [],
    createdAt: 1000,
    updatedAt: 1000,
    isPinned: true,
    isDisabled: false,
    userApproved: true,
    tags: [],
  };

  const assembled = assembleContext(
    {
      coreInstruction: 'Helpful assistant.',
      pinnedFacts: [
        {
          id: pinnedInSession.id,
          title: pinnedInSession.title,
          content: pinnedInSession.content,
          sourceReference: pinnedInSession.sourceReference,
        },
      ],
      retrievedMemories: [],
      summaries: [],
      conversationTurns: [],
      currentUserMessage: 'Hello',
    },
    {
      modelContextLimit: 8192,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'ChatML',
    },
  );
  assert.equal(assembled.ok, true);
  if (!assembled.ok) return;

  const html = renderToStaticMarkup(
    React.createElement(RightSidebarPanel, {
      activeTab: 'context',
      onSelectTab: () => {},
      budget: buildTurnContextBudget(assembled.inspection),
      onUpdateTaskGoal: () => {},
      memoryNotes: [pinnedInSession, pinnedOtherSession],
      includedMemoryIds: assembled.inspection.includedMemoryIds,
      memoryRetrievalEnabled: true,
      onToggleMemoryRetrieval: () => {},
      hoveredSegment: null,
      onHoverSegment: () => {},
      onOpenPromptInspector: () => {},
      workspaceFiles: ws.workspaceFiles,
      allowAiFileEdits: true,
      onUploadWorkspaceFiles: () => {},
      onToggleWorkspaceFileLock: () => {},
      onDeleteWorkspaceFile: () => {},
      onPreviewWorkspaceFile: () => {},
    }),
  );

  assert.ok(html.includes('data-testid="context-packed-tokens"'));
  assert.ok(html.includes(`>${assembled.inspection.totalTokens}<`));
  assert.ok(html.includes('1 of 2 notes'));
  assert.ok(html.includes('Active Session Rule'));
  assert.ok(!html.includes('Other Session Rule'));
});

test('SidebarNav and ChatView support unified titlebar mode via hideBrandHeader and hideTopHeader', () => {
  const ws = createDefaultWorkspace();
  const navHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      hideBrandHeader: true,
      currentTab: 'chat',
      onSelectTab: () => {},
      sessions: ws.sessions,
      activeSessionId: ws.activeSessionId,
      generatingSessionId: null,
      onSelectSession: () => {},
      onNewSession: () => {},
      onDeleteSession: () => {},
    }),
  );
  assert.ok(navHtml.includes('data-testid="sidebar-new-session-button"'));
  assert.ok(navHtml.includes('New Conversation'));
  assert.equal(navHtml.includes('data-testid="sidebar-brand-lockup"'), false);

  const chatHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      hideTopHeader: true,
      session: ws.sessions[0],
      models: ws.models,
      activeModelId: ws.activeModelId,
      onSelectActiveModel: () => {},
      connectedLmModels: [],
      selectedLmModel: '',
      onSelectLmModel: () => {},
      effortLevel: 'medium',
      mergeToolUseAndThinking: false,
      onChangeEffortLevel: () => {},
      backendLabel: 'Offline Mock',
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
  assert.equal(chatHtml.includes('Workspace /'), false);
  assert.ok(chatHtml.includes('data-testid="chat-composer-card"'));
});

test('resolveOrCreateEmptySession prevents duplicate empty sessions and UI removes redundant New/plus buttons', () => {
  const ws = createDefaultWorkspace();
  let seq = 0;
  const nextId = () => `sess_${++seq}`;

  // First call creates an empty chat session when existing sessions are non-empty or creates once
  const first = resolveOrCreateEmptySession([], 'chat', nextId, 1000);
  assert.equal(first.created, true);
  assert.equal(first.sessions.length, 1);
  assert.equal(first.targetSessionId, 'sess_1');

  // Spamming "+" / New Conversation while an empty session exists reuses it instead of duplicating
  const second = resolveOrCreateEmptySession(first.sessions, 'chat', nextId, 2000);
  assert.equal(second.created, false);
  assert.equal(second.sessions.length, 1);
  assert.equal(second.targetSessionId, 'sess_1');

  // Empty agent session is independent from empty chat session, and also deduplicated
  const agentFirst = resolveOrCreateEmptySession(second.sessions, 'agent', nextId, 3000);
  assert.equal(agentFirst.created, true);
  assert.equal(agentFirst.sessions.length, 2);
  const agentSecond = resolveOrCreateEmptySession(agentFirst.sessions, 'agent', nextId, 4000);
  assert.equal(agentSecond.created, false);
  assert.equal(agentSecond.sessions.length, 2);

  // Once the empty chat session receives a message, creating a new chat creates a fresh session
  const populated = agentSecond.sessions.map((s) =>
    s.id === 'sess_1'
      ? {
          ...s,
          messages: [
            {
              id: 'm1',
              role: 'user' as const,
              authorName: 'You',
              createdAt: 5000,
              content: 'Hello',
              sources: [],
            },
          ],
        }
      : s,
  );
  const third = resolveOrCreateEmptySession(populated, 'chat', nextId, 6000);
  assert.equal(third.created, true);
  assert.equal(third.sessions.length, 3);

  // SidebarNav omits the redundant "+" button in RECENT SESSIONS / AGENT SESSIONS
  const navHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      hideBrandHeader: true,
      currentTab: 'chat',
      onSelectTab: () => {},
      sessions: ws.sessions,
      activeSessionId: ws.activeSessionId,
      generatingSessionId: null,
      onSelectSession: () => {},
      onNewSession: () => {},
      onDeleteSession: () => {},
    }),
  );
  assert.equal(navHtml.includes('Start new chat session'), false);
  assert.equal(navHtml.includes('Start new agent session'), false);
  assert.ok(navHtml.includes('data-testid="sidebar-new-session-button"'));

  // ChatView omits the redundant "New session" button in the session title header
  const chatHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      hideTopHeader: true,
      session: ws.sessions[0],
      models: ws.models,
      activeModelId: ws.activeModelId,
      onSelectActiveModel: () => {},
      connectedLmModels: [],
      selectedLmModel: '',
      onSelectLmModel: () => {},
      effortLevel: 'medium',
      mergeToolUseAndThinking: false,
      onChangeEffortLevel: () => {},
      backendLabel: 'Offline Mock',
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
      isGenerating: false,
      hoveredSegment: null,
      onHoverSegment: () => {},
      onSendMessage: () => {},
      onStopGeneration: () => {},
      onSummarizeSession: () => true,
      onReviewSummaries: () => {},
      onOpenSources: () => {},
      onSaveAsNote: () => {},
      onOpenFilePreview: () => {},
    }),
  );
  assert.equal(chatHtml.includes('>New session<'), false);
});

test('mergeToolUseAndThinking combines tools + reasoning and floatingWindow formats compact right sidebar', () => {
  const ws = createDefaultWorkspace();
  const sessionWithWork = {
    ...ws.sessions[0],
    messages: [
      {
        id: 'm_user_merged',
        role: 'user' as const,
        authorName: 'You',
        createdAt: Date.now() - 25_000,
        content: 'Inspect the auth file',
        sources: [],
      },
      {
        id: 'm_asst_merged',
        role: 'assistant' as const,
        authorName: 'LowCon',
        createdAt: Date.now(),
        content: 'Checked auth.ts.',
        thinkingContent: 'Inspecting auth module first.',
        thinkingDurationMs: 20_000,
        actionEntries: [
          {
            id: 'act_1',
            kind: 'read' as const,
            verb: 'Analyzed',
            label: 'auth.ts',
            path: 'src/auth.ts',
            lineRange: '#L1-40',
            ext: 'TS',
            status: 'ok' as const,
          },
        ],
        sources: [],
      },
    ],
  };

  const baseChatProps = {
    hideTopHeader: true,
    session: sessionWithWork,
    models: ws.models,
    activeModelId: ws.activeModelId,
    onSelectActiveModel: () => {},
    connectedLmModels: [],
    selectedLmModel: '',
    onSelectLmModel: () => {},
    effortLevel: 'medium' as const,
    onChangeEffortLevel: () => {},
    backendLabel: 'Offline Mock',
    workerStatus: {
      state: 'loaded' as const,
      modelId: ws.models[0].id,
      modelName: ws.models[0].name,
      backend: 'mock' as const,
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
    onSummarizeSession: () => true,
    onReviewSummaries: () => {},
    onOpenSources: () => {},
    onSaveAsNote: () => {},
    onOpenFilePreview: () => {},
  };

  const separateHtml = renderToStaticMarkup(
    React.createElement(ChatView, { ...baseChatProps, mergeToolUseAndThinking: false }),
  );
  assert.ok(separateHtml.includes('data-testid="agent-actions-toggle-m_asst_merged"'));
  assert.ok(separateHtml.includes('data-testid="thinking-toggle-m_asst_merged"'));
  assert.equal(separateHtml.includes('data-testid="merged-work-toggle-m_asst_merged"'), false);

  const mergedHtml = renderToStaticMarkup(
    React.createElement(ChatView, { ...baseChatProps, mergeToolUseAndThinking: true }),
  );
  assert.ok(mergedHtml.includes('data-testid="merged-work-toggle-m_asst_merged"'));
  assert.ok(mergedHtml.includes('Worked for 20s'));
  assert.equal(mergedHtml.includes('data-testid="agent-actions-toggle-m_asst_merged"'), false);
  assert.equal(mergedHtml.includes('data-testid="thinking-toggle-m_asst_merged"'), false);

  // While streaming with visible narration + completed tool (between rounds) + no frozen duration,
  // MergedToolThinkingBox must keep showing "Working..." rather than pausing on "Worked".
  const streamingBetweenToolsSession = {
    ...sessionWithWork,
    messages: sessionWithWork.messages.map((m) =>
      m.id === 'm_asst_merged'
        ? {
            ...m,
            content: 'Running the check now...',
            isThinkingActive: false,
            thinkingDurationMs: undefined,
            thinkingStartedAt: Date.now() - 4200,
            actionEntries: (m.actionEntries ?? []).map((e) => ({ ...e, status: 'done' as const })),
          }
        : m,
    ),
  };
  const streamingMergedHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      ...baseChatProps,
      session: streamingBetweenToolsSession,
      isGenerating: true,
      mergeToolUseAndThinking: true,
    }),
  );
  assert.ok(
    streamingMergedHtml.includes('Working... 4s'),
    'Expected continuous Working... timer during streaming tool gaps',
  );
  assert.equal(streamingMergedHtml.includes('>Worked<'), false);
  assert.equal(streamingMergedHtml.includes('Worked for'), false);

  const floatingSidebarHtml = renderToStaticMarkup(
    React.createElement(RightSidebarPanel, {
      floatingWindow: true,
      width: 304,
      activeTab: 'context',
      onSelectTab: () => {},
      budget: { totalLimit: 8192, reservedOutput: 1638, safetyMargin: 410, segments: [] },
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
  assert.ok(floatingSidebarHtml.includes('data-testid="right-sidebar-floating-window"'));
  assert.ok(floatingSidebarHtml.includes('max-h-[min(560px,100%)]'));
  assert.ok(floatingSidebarHtml.includes('data-testid="right-tab-context"'));
  assert.ok(floatingSidebarHtml.includes('data-testid="right-tab-files"'));
});

test('empty Chat and Agent sessions center LowCon logo, greeting, and composer until first message', () => {
  const ws = createDefaultWorkspace();
  const emptySession = { ...ws.sessions[0], messages: [] };
  const nonEmptySession = {
    ...ws.sessions[0],
    messages: [
      {
        id: 'm1',
        role: 'user' as const,
        authorName: 'You',
        createdAt: Date.now(),
        content: 'Hello',
        sources: [],
      },
    ],
  };

  const commonProps = {
    hideTopHeader: true,
    models: ws.models,
    activeModelId: ws.activeModelId,
    onSelectActiveModel: () => {},
    connectedLmModels: [],
    selectedLmModel: '',
    onSelectLmModel: () => {},
    effortLevel: 'medium' as const,
    onChangeEffortLevel: () => {},
    backendLabel: 'Offline Mock',
    workerStatus: {
      state: 'loaded' as const,
      modelId: ws.models[0].id,
      modelName: ws.models[0].name,
      backend: 'mock' as const,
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
    onSummarizeSession: () => true,
    onReviewSummaries: () => {},
    onOpenSources: () => {},
    onSaveAsNote: () => {},
    onOpenFilePreview: () => {},
  };

  assert.equal(getTimeOfDayGreeting(8), 'Good morning');
  assert.equal(getTimeOfDayGreeting(14), 'Good afternoon');
  assert.equal(getTimeOfDayGreeting(21), 'Good evening');
  assert.equal(
    formatEmptySessionGreeting({ mode: 'chat', username: 'Sandrone', hour: 21 }),
    'Good evening, Sandrone',
  );
  assert.equal(
    formatEmptySessionGreeting({ mode: 'chat', username: '   ', hour: 9 }),
    'Good morning',
  );
  assert.equal(AGENT_WELCOME_GREETINGS.length, 5);
  const cycled = AGENT_WELCOME_GREETINGS.map((_, idx) =>
    formatEmptySessionGreeting({ mode: 'agent', agentIndex: idx }),
  );
  assert.equal(new Set(cycled).size, 5);
  assert.equal(
    formatEmptySessionGreeting({ mode: 'agent', agentIndex: 5 }),
    AGENT_WELCOME_GREETINGS[0],
  );

  const expectedChatGreeting = formatEmptySessionGreeting({ mode: 'chat', username: 'Sandrone' });
  const emptyChatHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      ...commonProps,
      mode: 'chat',
      username: 'Sandrone',
      session: emptySession,
    }),
  );
  assert.ok(emptyChatHtml.includes('data-testid="empty-state-logo"'));
  assert.ok(emptyChatHtml.includes('width="40" height="40"'));
  assert.ok(emptyChatHtml.includes(expectedChatGreeting));
  assert.ok(emptyChatHtml.includes('data-testid="centered-composer-slot"'));
  assert.equal(emptyChatHtml.includes('data-testid="bottom-composer-slot"'), false);

  const emptyAgentHtml = renderToStaticMarkup(
    React.createElement(ChatView, { ...commonProps, mode: 'agent', session: emptySession }),
  );
  assert.ok(emptyAgentHtml.includes('data-testid="agent-empty-state"'));
  assert.ok(emptyAgentHtml.includes('data-testid="empty-state-logo"'));
  assert.ok(emptyAgentHtml.includes('width="40" height="40"'));
  assert.ok(emptyAgentHtml.includes(AGENT_WELCOME_GREETINGS[0]));
  assert.ok(emptyAgentHtml.includes('data-testid="centered-composer-slot"'));

  const activeChatHtml = renderToStaticMarkup(
    React.createElement(ChatView, { ...commonProps, mode: 'chat', session: nonEmptySession }),
  );
  assert.ok(activeChatHtml.includes('data-testid="bottom-composer-slot"'));
  assert.equal(activeChatHtml.includes('data-testid="centered-composer-slot"'), false);
  assert.equal(activeChatHtml.includes('data-testid="empty-state-logo"'), false);
});

test('ChatView renders microphone voice dictation button next to Send and ProfileView places Token Activity below Identity', () => {
  const ws = createDefaultWorkspace();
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
      mergeToolUseAndThinking: false,
      onChangeEffortLevel: () => {},
      backendLabel: 'Offline Mock',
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
      isGenerating: false,
      hoveredSegment: null,
      onHoverSegment: () => {},
      onSendMessage: () => {},
      onStopGeneration: () => {},
      onSummarizeSession: () => true,
      onReviewSummaries: () => {},
      onOpenSources: () => {},
      onSaveAsNote: () => {},
      onOpenFilePreview: () => {},
    }),
  );

  const micIdx = chatHtml.indexOf('data-testid="voice-dictation-button"');
  const permissionsIdx = chatHtml.indexOf('data-testid="local-permissions-trigger"');
  const sendIdx = chatHtml.indexOf('data-testid="composer-send-button"');
  assert.ok(micIdx > permissionsIdx);
  assert.ok(micIdx < sendIdx);
  assert.ok(chatHtml.includes('aria-label="Send message"'));

  const profileHtml = renderToStaticMarkup(
    React.createElement(ProfileView, {
      profile: {
        username: 'Alex',
        customSystemPrompt: 'Be concise.',
      },
      tokenUsage: {
        totalLifetimeTokens: 1200,
        dailyTokens: {},
      },
      onUpdateProfile: () => {},
      activeAccountId: 'default',
      accounts: [{ id: 'default', label: 'Personal', isTest: false }],
      onSwitchAccount: () => {},
    }),
  );

  const identityIdx = profileHtml.indexOf('data-testid="profile-identity-section"');
  const tokenIdx = profileHtml.indexOf('data-testid="token-tracker-card"');
  const promptIdx = profileHtml.indexOf('data-testid="profile-system-prompt-section"');
  const accountsIdx = profileHtml.indexOf('data-testid="profile-accounts-section"');
  assert.ok(identityIdx >= 0);
  assert.ok(tokenIdx > identityIdx);
  assert.ok(promptIdx > tokenIdx);
  assert.ok(accountsIdx > promptIdx);
});

test('ChatView animates empty start screen upward in both modes and shows only LLMs (not Providers) in composer pill', () => {
  const ws = createDefaultWorkspace();
  const emptySession = { ...ws.sessions[0], messages: [] };
  const nonEmptySession = {
    ...ws.sessions[0],
    messages: [
      {
        id: 'm_nonempty',
        role: 'user' as const,
        authorName: 'You',
        createdAt: Date.now(),
        content: 'Hi',
        sources: [],
      },
    ],
  };

  const baseProps = {
    hideTopHeader: true,
    models: [
      {
        ...ws.models[0],
        id: 'model_providers',
        name: 'Providers',
      },
    ],
    activeModelId: 'model_providers',
    onSelectActiveModel: () => {},
    onSelectLmModel: () => {},
    effortLevel: 'medium' as const,
    onChangeEffortLevel: () => {},
    workerStatus: { state: 'idle' as const },
    composerText: '',
    onComposerTextChange: () => {},
    memoryRetrievalEnabled: true,
    onToggleMemoryRetrieval: () => {},
    isGenerating: false,
    hoveredSegment: null,
    onHoverSegment: () => {},
    onSendMessage: () => {},
    onStopGeneration: () => {},
    onSummarizeSession: () => true,
    onReviewSummaries: () => {},
    onOpenSources: () => {},
    onSaveAsNote: () => {},
    onOpenFilePreview: () => {},
  };

  // Empty Chat and Agent screens carry the upward fade-in animation class
  const emptyChatHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      ...baseProps,
      mode: 'chat',
      session: emptySession,
      connectedLmModels: ['LowCon/LowCon1.3-4b'],
      selectedLmModel: 'Providers',
    }),
  );
  assert.ok(emptyChatHtml.includes('lowcon-start-rise'));
  assert.equal(emptyChatHtml.includes('>Providers<'), false);
  assert.ok(emptyChatHtml.includes(resolveModelDisplayName('LowCon/LowCon1.3-4b')));

  const emptyAgentHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      ...baseProps,
      mode: 'agent',
      session: emptySession,
      connectedLmModels: [],
      selectedLmModel: '',
    }),
  );
  assert.ok(emptyAgentHtml.includes('lowcon-start-rise'));
  assert.equal(emptyAgentHtml.includes('>Providers<'), false);
  assert.ok(emptyAgentHtml.includes('>Select LLM<'));

  // Non-empty session does NOT replay start-screen animation
  const activeHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      ...baseProps,
      mode: 'chat',
      session: nonEmptySession,
      connectedLmModels: ['qwen3.5-9b'],
      selectedLmModel: 'qwen3.5-9b',
    }),
  );
  assert.equal(activeHtml.includes('lowcon-start-rise'), false);
  assert.ok(activeHtml.includes(resolveModelDisplayName('qwen3.5-9b')));
});

test('Agent empty state removes subtitle and fill-in buttons; compressedChatBar hides Memory and Local Permissions', () => {
  const ws = createDefaultWorkspace();
  const emptySession = { ...ws.sessions[0], messages: [] };
  const baseProps = {
    models: ws.models,
    activeModelId: ws.activeModelId,
    onSelectActiveModel: () => {},
    connectedLmModels: ['qwen3.5-9b'],
    selectedLmModel: 'qwen3.5-9b',
    onSelectLmModel: () => {},
    effortLevel: 'medium' as const,
    onChangeEffortLevel: () => {},
    workerStatus: { state: 'idle' as const },
    composerText: '',
    onComposerTextChange: () => {},
    memoryRetrievalEnabled: true,
    onToggleMemoryRetrieval: () => {},
    isGenerating: false,
    hoveredSegment: null,
    onHoverSegment: () => {},
    onSendMessage: () => {},
    onStopGeneration: () => {},
    onSummarizeSession: () => true,
    onReviewSummaries: () => {},
    onOpenSources: () => {},
    onSaveAsNote: () => {},
    onOpenFilePreview: () => {},
  };

  // Agent empty state: no "Workspace scoped to" subtitle and no fill-in prompt buttons
  const agentHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      ...baseProps,
      mode: 'agent',
      projectRootDir: 'D:/projects/game',
      projectToolsEnabled: true,
      session: emptySession,
    }),
  );
  assert.ok(agentHtml.includes('data-testid="agent-empty-state"'));
  assert.equal(agentHtml.includes('Workspace scoped to'), false);
  assert.equal(agentHtml.includes('Inspect files, apply edits, and run local checks'), false);
  assert.equal(agentHtml.includes('Explore repository structure &amp; key modules'), false);
  assert.equal(agentHtml.includes('Find bugs or missing edge-case tests'), false);
  assert.equal(agentHtml.includes('Implement a feature &amp; verify with run_check'), false);

  // Default chat bar shows Memory & Local Permissions and uses rows="2" with auto-expand cap
  const defaultBarHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      ...baseProps,
      mode: 'chat',
      session: emptySession,
      compressedChatBar: false,
    }),
  );
  assert.ok(defaultBarHtml.includes('data-testid="composer-memory-toggle"'));
  assert.ok(defaultBarHtml.includes('data-testid="local-permissions-trigger"'));
  assert.ok(defaultBarHtml.includes('max-h-[240px]'));
  assert.ok(defaultBarHtml.includes('rows="2"'));

  // Compressed chat bar hides Memory & Local Permissions and uses single-row pill layout
  const compressedHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      ...baseProps,
      mode: 'chat',
      session: emptySession,
      compressedChatBar: true,
    }),
  );
  assert.equal(compressedHtml.includes('data-testid="composer-memory-toggle"'), false);
  assert.equal(compressedHtml.includes('data-testid="local-permissions-trigger"'), false);
  assert.ok(compressedHtml.includes('rows="1"'));
  assert.ok(compressedHtml.includes('rounded-full'));
  assert.ok(compressedHtml.includes('data-testid="voice-dictation-button"'));
  assert.ok(compressedHtml.includes('data-testid="composer-send-button"'));
  assert.ok(compressedHtml.includes('data-testid="composer-model-effort-trigger"'));
  assert.equal(compressedHtml.includes('data-testid="agent-compact-underbar"'), false);

  // Compressed Agent mode shows recessed underbar with Directory, Memory, and Permissions
  const compressedAgentHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      ...baseProps,
      mode: 'agent',
      projectRootDir: 'D:/projects/game',
      projectToolsEnabled: true,
      session: emptySession,
      compressedChatBar: true,
    }),
  );
  assert.ok(compressedAgentHtml.includes('data-testid="agent-compact-underbar"'));
  assert.ok(compressedAgentHtml.includes('data-testid="agent-underbar-directory"'));
  assert.ok(compressedAgentHtml.includes('data-testid="composer-memory-toggle"'));
  assert.ok(compressedAgentHtml.includes('data-testid="local-permissions-trigger"'));

  // parseSseLine extracts server prompt_tokens and predicted_per_second decode speed
  const timingParsed = parseSseLine(
    'data: {"choices":[{"delta":{"content":"hi"}}],"timings":{"prompt_n":1420,"predicted_n":30,"predicted_per_second":42.75}}',
  );
  assert.equal(timingParsed?.usagePromptTokens, 1420);
  assert.equal(timingParsed?.usageCompletionTokens, 30);
  assert.equal(timingParsed?.timingsPredictedPerSecond, 42.75);

  // ContextPanel displays server-measured actual prompt tokens when available
  const budget = {
    totalLimit: 32768,
    segments: [
      { key: 'core' as const, name: 'Core instructions', tokens: 5000, color: '#fff', description: '' },
      { key: 'free' as const, name: 'Free', tokens: 22568, color: '#0f0', description: '' },
      { key: 'out' as const, name: 'Reply space', tokens: 4096, color: '#888', description: '' },
      { key: 'safe' as const, name: 'Safety margin', tokens: 1024, color: '#666', description: '' },
    ],
  };
  const ctxHtml = renderToStaticMarkup(
    React.createElement(ContextPanel, {
      embedded: true,
      compact: true,
      budget,
      memoryNotes: [],
      includedMemoryIds: [],
      measuredPromptTokens: { serverTokens: 3210, estimatedTokens: 5800 },
      onUpdateTaskGoal: () => {},
      hoveredSegment: null,
      onHoverSegment: () => {},
      onOpenPromptInspector: () => {},
    }),
  );
  assert.ok(ctxHtml.includes('3,210'));
  assert.ok(ctxHtml.includes('(actual)'));
});

test('isBriefStatusAnnouncement keeps short pre-tool updates visible and folds scratchpad reasoning', () => {
  assert.equal(isBriefStatusAnnouncement('Let me inspect game.js.'), true);
  assert.equal(isBriefStatusAnnouncement('I see something here — let me check game.js.'), true);
  assert.equal(isBriefStatusAnnouncement('Now let me verify and relaunch:'), true);
  assert.equal(
    isBriefStatusAnnouncement(
      'Found it! The console shows a **shader compilation error** — that is why the game is stuck. Let me fix it:',
    ),
    true,
  );
  assert.equal(
    isBriefStatusAnnouncement('Wait — the mat4Multiply is doing row-major multiplication.'),
    false,
  );
  assert.equal(
    isBriefStatusAnnouncement('Actually, I think I found the real bug in game.js.'),
    false,
  );
  assert.equal(
    isBriefStatusAnnouncement('First line.\n\nSecond paragraph explaining details.'),
    false,
  );
  assert.equal(
    isBriefStatusAnnouncement('Look at:\n```js\nconst x = 1;\n```'),
    false,
  );
  assert.equal(isBriefStatusAnnouncement('x'.repeat(300)), false);
  assert.equal(isBriefStatusAnnouncement(''), false);
});
