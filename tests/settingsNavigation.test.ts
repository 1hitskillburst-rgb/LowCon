import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatView } from '../src/components/chat/ChatView';
import { RightSidebarPanel } from '../src/components/chat/RightSidebarPanel';
import { SidebarNav } from '../src/components/layout/SidebarNav';
import { WorkspaceOverlayModal } from '../src/components/modals/WorkspaceOverlayModal';
import { ProfileView } from '../src/components/views/ProfileView';
import { SettingsView } from '../src/components/views/SettingsView';
import {
  DEFAULT_SETTINGS_CATEGORY,
  SETTINGS_CATEGORIES,
  getAdjacentSettingsCategory,
  getSettingsCategoryMeta,
  isSettingsCategoryId,
  resolveSettingsCategory,
} from '../src/core/settingsCategories';
import {
  isWorkspaceOverlayTab,
  resolveNavigationTransition,
} from '../src/core/workspaceOverlay';
import {
  CHAT_RETENTION_OPTIONS,
  clampCompactSidebarHeight,
  clampCompactSidebarWidth,
  countExpiredSessions,
  createDefaultWorkspace,
  formatSessionAsMarkdown,
  pruneExpiredSessions,
  resolveCompactSidebarPosition,
  toSessionMarkdownFilename,
} from '../src/core/storage';
import { createEmptyTokenUsage } from '../src/core/tokenUsage';

test('settings category helpers resolve, validate, and cycle categories deterministically', () => {
  assert.equal(DEFAULT_SETTINGS_CATEGORY, 'appearance');
  assert.equal(SETTINGS_CATEGORIES.length, 5);

  assert.equal(isSettingsCategoryId('appearance'), true);
  assert.equal(isSettingsCategoryId('security'), true);
  assert.equal(isSettingsCategoryId('unknown'), false);
  assert.equal(isSettingsCategoryId(null), false);

  assert.equal(resolveSettingsCategory('tools'), 'tools');
  assert.equal(resolveSettingsCategory('invalid'), 'appearance');
  assert.equal(resolveSettingsCategory(undefined), 'appearance');

  assert.equal(getSettingsCategoryMeta('inference').label, 'Inference');
  assert.equal(getAdjacentSettingsCategory('appearance', 'next'), 'inference');
  assert.equal(getAdjacentSettingsCategory('appearance', 'prev'), 'security');
  assert.equal(getAdjacentSettingsCategory('security', 'next'), 'appearance');
});

test('resolveNavigationTransition keeps background workspace tab active when opening Settings or Profile overlays', () => {
  assert.equal(isWorkspaceOverlayTab('settings'), true);
  assert.equal(isWorkspaceOverlayTab('profile'), true);
  assert.equal(isWorkspaceOverlayTab('chat'), false);

  const openSettings = resolveNavigationTransition({ tab: 'chat', overlay: null }, 'settings');
  assert.deepEqual(openSettings, { tab: 'chat', overlay: 'settings' });

  const switchToProfile = resolveNavigationTransition(openSettings, 'profile');
  assert.deepEqual(switchToProfile, { tab: 'chat', overlay: 'profile' });

  const openFromModels = resolveNavigationTransition({ tab: 'models', overlay: null }, 'settings');
  assert.deepEqual(openFromModels, { tab: 'models', overlay: 'settings' });

  const backToMemory = resolveNavigationTransition(openFromModels, 'memory');
  assert.deepEqual(backToMemory, { tab: 'memory', overlay: null });
});

test('SidebarNav removes Settings from primary nav and places Settings cog right of Profile button', () => {
  const ws = createDefaultWorkspace();
  const html = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      currentTab: 'chat',
      activeOverlay: 'settings',
      onSelectTab: () => {},
      sessions: ws.sessions,
      activeSessionId: ws.activeSessionId,
      generatingSessionId: null,
      onSelectSession: () => {},
      onNewSession: () => {},
      onDeleteSession: () => {},
      username: 'Alex',
      totalLifetimeTokens: 4200,
    }),
  );

  // Primary nav must contain Chat, Agent, Servers, Memory and NOT Settings text item
  const navMatch = html.match(/<nav aria-label="Main sections"[\s\S]*?<\/nav>/);
  assert.ok(navMatch, 'Main sections nav should be rendered');
  const mainNavHtml = navMatch[0];
  assert.ok(mainNavHtml.includes('>Chat<'));
  assert.ok(mainNavHtml.includes('>Agent<'));
  assert.ok(mainNavHtml.includes('>Servers<'));
  assert.ok(mainNavHtml.includes('>Vault<'));
  assert.equal(mainNavHtml.includes('Settings'), false);

  // Brand header renders LowCon interlocking logo mark, gradient wordmark (capital C), and small v1.0.0 version label
  assert.equal(html.includes('Local model workbench'), false);
  assert.ok(html.includes('data-testid="sidebar-brand-lockup"'));
  assert.ok(html.includes('data-testid="sidebar-brand-mark"'));
  assert.ok(html.includes('data-testid="sidebar-brand-wordmark"'));
  assert.ok(html.includes('LowCon'));
  assert.ok(html.includes('data-testid="sidebar-app-version"'));
  assert.ok(html.includes('v1.0.0'));

  // Settings cog button appears right after Profile button and marks current page when activeOverlay is settings
  const profileIdx = html.indexOf('data-testid="sidebar-profile-button"');
  const settingsIdx = html.indexOf('data-testid="sidebar-settings-button"');
  assert.ok(profileIdx > 0 && settingsIdx > profileIdx);
  assert.match(
    html,
    /data-testid="sidebar-settings-button"[^>]*aria-label="Settings"[^>]*aria-current="page"/,
  );

  // ChatView top bar does not render live tok/s next to sidebar toggle buttons even while generating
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
      workerStatus: {
        state: 'generating',
        modelId: ws.models[0].id,
        modelName: ws.models[0].name,
        sessionId: ws.sessions[0].id,
      },
      composerText: '',
      onComposerTextChange: () => {},
      attachedFile: null,
      onAttachFile: () => {},
      memoryRetrievalEnabled: true,
      onToggleMemoryRetrieval: () => {},
      isGenerating: true,
      liveTokensPerSecond: 42.5,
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
      leftSidebarOpen: true,
      onToggleLeftSidebar: () => {},
      rightSidebarOpen: true,
      onToggleRightSidebar: () => {},
    }),
  );
  assert.equal(chatHtml.includes('data-testid="live-tps-indicator"'), false);
  assert.equal(chatHtml.includes('42.5 tok/s'), false);
});

test('WorkspaceOverlayModal renders blurred backdrop and curved dialog box with overlay close buttons', () => {
  const ws = createDefaultWorkspace();

  const closedHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceOverlayModal,
      {
        isOpen: false,
        ariaLabel: 'Settings',
        testId: 'settings-overlay-dialog',
        onClose: () => {},
      },
      React.createElement('div', null, 'hidden'),
    ),
  );
  assert.equal(closedHtml, '');

  const settingsOverlayHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceOverlayModal,
      {
        isOpen: true,
        ariaLabel: 'Settings',
        testId: 'settings-overlay-dialog',
        onClose: () => {},
      },
      React.createElement(SettingsView, {
        settings: ws.settings,
        activeModel: ws.models[0],
        diagnosticEntries: [],
        isTestingConnection: false,
        onClose: () => {},
        onUpdateSettings: () => {},
        onSwitchBackend: () => {},
        onTestLmStudioConnection: async () => {},
        onSelectLmModel: () => {},
        onLockVault: async () => ({ ok: true as const }),
        onClearDiagnostics: () => {},
      }),
    ),
  );

  assert.ok(settingsOverlayHtml.includes('data-testid="workspace-overlay-backdrop"'));
  assert.ok(settingsOverlayHtml.includes('backdrop-blur-[5px]'));
  assert.ok(settingsOverlayHtml.includes('data-testid="settings-overlay-dialog"'));
  assert.ok(settingsOverlayHtml.includes('max-w-[1260px]'));
  assert.ok(settingsOverlayHtml.includes('h-[min(92vh,920px)]'));
  assert.ok(settingsOverlayHtml.includes('role="dialog"'));
  assert.ok(settingsOverlayHtml.includes('aria-modal="true"'));
  assert.ok(settingsOverlayHtml.includes('rounded-[18px]'));
  assert.ok(settingsOverlayHtml.includes('data-testid="close-settings-overlay"'));

  const profileOverlayHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceOverlayModal,
      {
        isOpen: true,
        ariaLabel: 'Profile',
        testId: 'profile-overlay-dialog',
        maxWidthClass: 'max-w-[1160px]',
        onClose: () => {},
      },
      React.createElement(ProfileView, {
        profile: { username: 'Alex', customSystemPrompt: '' },
        tokenUsage: createEmptyTokenUsage(),
        onClose: () => {},
        onUpdateProfile: () => {},
      }),
    ),
  );

  assert.ok(profileOverlayHtml.includes('data-testid="profile-overlay-dialog"'));
  assert.ok(profileOverlayHtml.includes('max-w-[1160px]'));
  assert.ok(profileOverlayHtml.includes('data-testid="close-profile-overlay"'));
});

test('SettingsView renders internal category sidebar and isolates panels per category', () => {
  const ws = createDefaultWorkspace();
  const baseProps = {
    settings: ws.settings,
    activeModel: ws.models[0],
    diagnosticEntries: [],
    isTestingConnection: false,
    onUpdateSettings: () => {},
    onSwitchBackend: () => {},
    onTestLmStudioConnection: async () => {},
    onSelectLmModel: () => {},
    onLockVault: async () => ({ ok: true as const }),
    onClearDiagnostics: () => {},
  };

  // Default category is Appearance
  const appearanceHtml = renderToStaticMarkup(React.createElement(SettingsView, baseProps));
  assert.ok(appearanceHtml.includes('data-testid="settings-category-sidebar"'));
  for (const cat of SETTINGS_CATEGORIES) {
    assert.ok(appearanceHtml.includes(`data-testid="settings-category-${cat.id}"`));
  }
  assert.ok(appearanceHtml.includes('data-testid="settings-panel-appearance"'));
  assert.ok(appearanceHtml.includes('data-testid="theme-preset-dropdown"'));
  assert.ok(appearanceHtml.includes('data-testid="theme-color-bg"'));
  assert.match(appearanceHtml, /role="switch"[^>]*data-testid="toggle-latex-rendering"/);
  assert.equal(appearanceHtml.includes('rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5'), false);
  assert.equal(appearanceHtml.includes('data-testid="settings-mcp-section"'), false);
  assert.equal(appearanceHtml.includes('data-testid="diagnostic-log-viewer"'), false);

  // Inference category renders backend + prompt effort only
  const inferenceHtml = renderToStaticMarkup(
    React.createElement(SettingsView, { ...baseProps, initialCategory: 'inference' }),
  );
  assert.ok(inferenceHtml.includes('data-testid="settings-panel-inference"'));
  assert.ok(inferenceHtml.includes('data-testid="prompt-effort-toggle"'));
  assert.ok(inferenceHtml.includes('lm-endpoint-input'));
  assert.equal(inferenceHtml.includes('data-testid="theme-preset-dropdown"'), false);

  // Context category renders budget controls only
  const contextHtml = renderToStaticMarkup(
    React.createElement(SettingsView, { ...baseProps, initialCategory: 'context' }),
  );
  assert.ok(contextHtml.includes('data-testid="settings-panel-context"'));
  assert.ok(contextHtml.includes('data-testid="output-reserve-value"'));
  assert.equal(contextHtml.includes('data-testid="prompt-effort-toggle"'), false);

  // Tools category renders file edits, folder tools, and MCP only
  const toolsHtml = renderToStaticMarkup(
    React.createElement(SettingsView, { ...baseProps, initialCategory: 'tools' }),
  );
  assert.ok(toolsHtml.includes('data-testid="settings-panel-tools"'));
  assert.ok(toolsHtml.includes('data-testid="ai-file-edits-toggle"'));
  assert.ok(toolsHtml.includes('data-testid="settings-project-tools-section"'));
  assert.ok(toolsHtml.includes('data-testid="settings-mcp-section"'));
  assert.equal(toolsHtml.includes('data-testid="output-reserve-value"'), false);

  // Security category renders vault, diagnostics, and privacy boundary only
  const securityHtml = renderToStaticMarkup(
    React.createElement(SettingsView, { ...baseProps, initialCategory: 'security' }),
  );
  assert.ok(securityHtml.includes('data-testid="settings-panel-security"'));
  assert.ok(securityHtml.includes('data-testid="diagnostic-log-viewer"'));
  assert.ok(securityHtml.includes('Local Privacy &amp; Loopback Boundary'));
  assert.equal(securityHtml.includes('data-testid="settings-mcp-section"'), false);
});

test('inlineContextBarEnabled setting defaults true, toggles in SettingsView, and controls ChatView strip', () => {
  const ws = createDefaultWorkspace();
  assert.equal(ws.settings.inlineContextBarEnabled, true);

  const settingsBaseProps = {
    activeModel: ws.models[0],
    diagnosticEntries: [],
    isTestingConnection: false,
    initialCategory: 'appearance' as const,
    onUpdateSettings: () => {},
    onSwitchBackend: () => {},
    onTestLmStudioConnection: async () => {},
    onSelectLmModel: () => {},
    onLockVault: async () => ({ ok: true as const }),
    onClearDiagnostics: () => {},
  };

  const enabledSettingsHtml = renderToStaticMarkup(
    React.createElement(SettingsView, { ...settingsBaseProps, settings: ws.settings }),
  );
  assert.match(enabledSettingsHtml, /aria-checked="true"[^>]*data-testid="toggle-inline-context-bar"/);
  assert.match(enabledSettingsHtml, /aria-checked="false"[^>]*data-testid="toggle-merge-tool-thinking"/);
  assert.equal(enabledSettingsHtml.includes('data-testid="toggle-floating-right-sidebar"'), false);

  const disabledSettingsHtml = renderToStaticMarkup(
    React.createElement(SettingsView, {
      ...settingsBaseProps,
      settings: {
        ...ws.settings,
        inlineContextBarEnabled: false,
        mergeToolUseAndThinking: true,
      },
    }),
  );
  assert.match(disabledSettingsHtml, /aria-checked="false"[^>]*data-testid="toggle-inline-context-bar"/);
  assert.match(disabledSettingsHtml, /aria-checked="true"[^>]*data-testid="toggle-merge-tool-thinking"/);
  assert.equal(disabledSettingsHtml.includes('data-testid="toggle-floating-right-sidebar"'), false);

  const sessionWithBudget = {
    ...ws.sessions[0],
    messages: [
      {
        id: 'm_user_1',
        role: 'user' as const,
        authorName: 'You',
        createdAt: Date.now() - 1000,
        content: 'Hello',
        sources: [],
      },
      {
        id: 'm_asst_1',
        role: 'assistant' as const,
        authorName: 'LowCon',
        createdAt: Date.now(),
        content: 'Hi there!',
        sources: [],
        turnBudget: {
          totalLimit: 8192,
          segments: [
            {
              key: 'core' as const,
              name: 'Core Instructions',
              tokens: 320,
              color: '#161B26',
              description: 'System instructions',
            },
            {
              key: 'recent' as const,
              name: 'Recent Turns',
              tokens: 64,
              color: '#F2D452',
              description: 'Latest user message',
            },
          ],
        },
      },
    ],
  };

  const baseChatProps = {
    session: sessionWithBudget,
    models: ws.models,
    activeModelId: ws.activeModelId,
    onSelectActiveModel: () => {},
    connectedLmModels: [],
    selectedLmModel: '',
    onSelectLmModel: () => {},
    effortLevel: 'medium' as const,
    onChangeEffortLevel: () => {},
    workerStatus: {
      state: 'loaded' as const,
      modelId: ws.activeModelId,
      modelName: ws.models[0].name,
      backend: 'built_in_mock' as const,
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
  };

  const chatWithBarHtml = renderToStaticMarkup(
    React.createElement(ChatView, { ...baseChatProps, inlineContextBarEnabled: true }),
  );
  assert.match(chatWithBarHtml, /data-testid="inline-context-bar"/);
  assert.match(chatWithBarHtml, /Context used for this reply/);

  const chatWithoutBarHtml = renderToStaticMarkup(
    React.createElement(ChatView, { ...baseChatProps, inlineContextBarEnabled: false }),
  );
  assert.equal(chatWithoutBarHtml.includes('data-testid="inline-context-bar"'), false);
  assert.equal(chatWithoutBarHtml.includes('Context used for this reply'), false);
  assert.match(chatWithoutBarHtml, /Hi there!/);
  assert.match(chatWithoutBarHtml, /data-testid="export-session-md-button"/);

  // Markdown export formats user/assistant turns and safe filenames
  const md = formatSessionAsMarkdown(sessionWithBudget);
  assert.ok(md.startsWith(`# ${sessionWithBudget.title}\n`));
  assert.match(md, /## You/);
  assert.match(md, /Hi there!/);
  assert.equal(toSessionMarkdownFilename({ ...sessionWithBudget, title: 'My Test Session!' }), 'my-test-session.md');

  // Empty state exposes Connect Local Model CTA when no models are connected
  const emptyChatHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      ...baseChatProps,
      session: { ...ws.sessions[0], messages: [] },
      connectedLmModels: [],
      onOpenInferenceSettings: () => {},
    }),
  );
  assert.match(emptyChatHtml, /data-testid="empty-connect-server-button"/);

  // SidebarNav renders inline session rename action when onRenameSession is provided
  const navHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      currentTab: 'chat',
      onSelectTab: () => {},
      sessions: ws.sessions,
      activeSessionId: ws.sessions[0].id,
      generatingSessionId: null,
      onSelectSession: () => {},
      onNewSession: () => {},
      onRenameSession: () => {},
      onDeleteSession: () => {},
    }),
  );
  assert.match(navHtml, new RegExp(`data-testid="rename-session-${ws.sessions[0].id}"`));
});

test('chatRetentionPeriod prunes inactive sessions cleanly and SettingsView renders retention and alignment controls', () => {
  const ws = createDefaultWorkspace();
  const now = new Date('2026-12-06T12:00:00Z').getTime();
  const dayMs = 24 * 60 * 60 * 1000;
  const recentSession = { ...ws.sessions[0], id: 'sess_recent', updatedAt: now - 5 * dayMs };
  const monthOldSession = {
    ...ws.sessions[0],
    id: 'sess_40d',
    title: 'Old 40d chat',
    updatedAt: now - 40 * dayMs,
  };
  const yearOldSession = {
    ...ws.sessions[0],
    id: 'sess_400d',
    title: 'Ancient chat',
    updatedAt: now - 400 * dayMs,
  };
  const sessions = [recentSession, monthOldSession, yearOldSession];

  // Forever keeps all
  assert.equal(countExpiredSessions(sessions, 'forever', now), 0);
  const keepForever = pruneExpiredSessions(sessions, 'sess_40d', 'forever', () => 'sess_new', {
    nowMs: now,
  });
  assert.equal(keepForever.removedCount, 0);
  assert.equal(keepForever.sessions.length, 3);

  // 3 months drops 400d only
  assert.equal(countExpiredSessions(sessions, '90d', now), 1);
  const keep90 = pruneExpiredSessions(sessions, 'sess_400d', '90d', () => 'sess_new', {
    nowMs: now,
  });
  assert.equal(keep90.removedCount, 1);
  assert.deepEqual(
    keep90.sessions.map((s) => s.id),
    ['sess_recent', 'sess_40d'],
  );
  assert.equal(keep90.activeSessionId, 'sess_recent');

  // 30 days drops 40d & 400d unless protectedSessionId keeps active stream alive
  const keep30 = pruneExpiredSessions(sessions, 'sess_recent', '30d', () => 'sess_new', {
    nowMs: now,
    protectedSessionId: 'sess_40d',
  });
  assert.equal(keep30.removedCount, 1);
  assert.deepEqual(
    keep30.sessions.map((s) => s.id),
    ['sess_recent', 'sess_40d'],
  );

  // If every session expired, creates one fresh session so workspace is never empty
  const pruneAll = pruneExpiredSessions(sessions, 'sess_400d', '1d', () => 'sess_fallback', {
    nowMs: now,
  });
  assert.equal(pruneAll.removedCount, 3);
  assert.equal(pruneAll.sessions.length, 1);
  assert.equal(pruneAll.activeSessionId, 'sess_fallback');

  // Security SettingsView renders Keep Chats retention dropdown & Delete expired button
  const securityHtml = renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings: { ...ws.settings, chatRetentionPeriod: '90d' },
      sessions: [
        { ...ws.sessions[0], id: 'old_one', updatedAt: Date.now() - 120 * dayMs },
        { ...ws.sessions[0], id: 'fresh_one', updatedAt: Date.now() },
      ],
      models: ws.models,
      activeModel: ws.models[0],
      diagnosticEntries: [],
      isTestingConnection: false,
      onUpdateSettings: () => {},
      onPruneExpiredChatsNow: () => 1,
      onSwitchBackend: () => {},
      onTestLmStudioConnection: async () => {},
      onSelectLmModel: () => {},
      onLockVault: async () => ({ ok: true }),
      onClearDiagnostics: () => {},
      initialCategory: 'security',
    }),
  );
  assert.ok(securityHtml.includes('data-testid="chat-retention-select"'));
  assert.ok(securityHtml.includes('data-testid="prune-expired-chats-now"'));
  for (const opt of CHAT_RETENTION_OPTIONS) {
    assert.ok(securityHtml.includes(opt.label));
  }

  // Appearance SettingsView renders Classic vs Texting Style alignment controls
  const appearanceHtml = renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings: { ...ws.settings, chatMessageAlignment: 'right' },
      models: ws.models,
      activeModel: ws.models[0],
      diagnosticEntries: [],
      isTestingConnection: false,
      onUpdateSettings: () => {},
      onSwitchBackend: () => {},
      onTestLmStudioConnection: async () => {},
      onSelectLmModel: () => {},
      onLockVault: async () => ({ ok: true }),
      onClearDiagnostics: () => {},
      initialCategory: 'appearance',
    }),
  );
  assert.ok(appearanceHtml.includes('data-testid="chat-alignment-left"'));
  assert.ok(appearanceHtml.includes('data-testid="chat-alignment-right"'));

  // ChatView renders right-side texting bubble for user messages when chatMessageAlignment='right'
  const rightChatHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      session: {
        ...ws.sessions[0],
        messages: [
          {
            id: 'u_msg_1',
            role: 'user',
            authorName: 'Alex',
            createdAt: Date.now(),
            content: 'Hello from right side',
            sources: [],
          },
          {
            id: 'a_msg_1',
            role: 'assistant',
            authorName: 'LowCon',
            createdAt: Date.now(),
            content: 'Hello back!',
            sources: [],
          },
        ],
      },
      models: ws.models,
      activeModelId: ws.activeModelId,
      onSelectActiveModel: () => {},
      connectedLmModels: [],
      selectedLmModel: '',
      onSelectLmModel: () => {},
      effortLevel: 'medium',
      chatMessageAlignment: 'right',
      onChangeEffortLevel: () => {},
      workerStatus: {
        state: 'loaded',
        modelId: ws.activeModelId,
        modelName: ws.models[0].name,
        backend: 'lm_studio',
        contextLimit: 8192,
      },
      composerText: '',
      onComposerTextChange: () => {},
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
  assert.ok(rightChatHtml.includes('data-user-align="right"'));
  assert.ok(rightChatHtml.includes('data-testid="user-bubble-right-u_msg_1"'));
  assert.ok(rightChatHtml.includes('justify-end'));
});

test('Compact Sidebar settings, 2D resize handles, horizontal Context tab, font match, and compact Files tab', () => {
  const ws = createDefaultWorkspace();
  assert.equal(ws.settings.floatingRightSidebar, true);
  assert.equal(ws.settings.compactSidebarPosition, 'top-right');
  assert.equal(resolveCompactSidebarPosition(undefined), 'top-right');
  assert.equal(resolveCompactSidebarPosition('middle-right'), 'middle-right');
  assert.equal(resolveCompactSidebarPosition('bottom-right'), 'bottom-right');
  assert.equal(resolveCompactSidebarPosition('invalid'), 'top-right');
  assert.equal(clampCompactSidebarWidth(120, 600), 260);
  assert.equal(clampCompactSidebarWidth(900, 600), 600);
  assert.equal(clampCompactSidebarHeight(100, 500), 240);
  assert.equal(clampCompactSidebarHeight(700, 500), 500);
  assert.equal(clampCompactSidebarHeight(null, 500), null);

  const settingsBaseProps = {
    activeModel: ws.models[0],
    diagnosticEntries: [],
    isTestingConnection: false,
    initialCategory: 'appearance' as const,
    onUpdateSettings: () => {},
    onSwitchBackend: () => {},
    onTestLmStudioConnection: async () => {},
    onSelectLmModel: () => {},
    onLockVault: async () => ({ ok: true as const }),
    onClearDiagnostics: () => {},
  };

  // Compact sidebar is always enabled; position control is always visible and toggle is removed
  const compactDefaultHtml = renderToStaticMarkup(
    React.createElement(SettingsView, { ...settingsBaseProps, settings: ws.settings }),
  );
  assert.ok(compactDefaultHtml.includes('Compact Sidebar Position'));
  assert.equal(compactDefaultHtml.includes('Floating Right Window'), false);
  assert.equal(compactDefaultHtml.includes('data-testid="toggle-floating-right-sidebar"'), false);
  assert.ok(compactDefaultHtml.includes('data-testid="compact-sidebar-position-group"'));

  const compactMiddleHtml = renderToStaticMarkup(
    React.createElement(SettingsView, {
      ...settingsBaseProps,
      settings: {
        ...ws.settings,
        floatingRightSidebar: true,
        compactSidebarPosition: 'middle-right',
      },
    }),
  );
  assert.ok(compactMiddleHtml.includes('data-testid="compact-sidebar-position-group"'));
  assert.ok(compactMiddleHtml.includes('data-testid="compact-sidebar-pos-top-right"'));
  assert.ok(compactMiddleHtml.includes('data-testid="compact-sidebar-pos-middle-right"'));
  assert.ok(compactMiddleHtml.includes('data-testid="compact-sidebar-pos-bottom-right"'));
  assert.match(
    compactMiddleHtml,
    /data-testid="compact-sidebar-pos-middle-right"[^>]*aria-pressed="true"/,
  );

  const sampleBudget = {
    totalLimit: 8192,
    segments: [
      {
        key: 'core' as const,
        name: 'Core instructions',
        description: 'System prompt',
        tokens: 400,
        color: '#161B26',
        isHeld: false,
        isFree: false,
      },
      {
        key: 'free' as const,
        name: 'Free',
        description: 'Available space',
        tokens: 6000,
        color: '#EAEEF2',
        isHeld: false,
        isFree: true,
      },
    ],
  };

  const baseSidebarProps = {
    floatingWindow: true,
    width: 320,
    height: 410,
    onSelectTab: () => {},
    budget: sampleBudget,
    onUpdateTaskGoal: () => {},
    memoryNotes: [
      {
        id: 'mem_compact_1',
        title: 'Pinned rule that should be omitted in compact mode',
        content: 'Do not show in compact sidebar',
        sourceReference: 'test',
        sourceMessageIds: [],
        isPinned: true,
        isSummary: false,
        isDisabled: false,
        userApproved: true,
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
    includedMemoryIds: ['mem_compact_1'],
    memoryRetrievalEnabled: true,
    onToggleMemoryRetrieval: () => {},
    hoveredSegment: null,
    onHoverSegment: () => {},
    onOpenPromptInspector: () => {},
    workspaceFiles: [
      {
        id: 'wf_1',
        filename: 'notes.md',
        title: 'Notes',
        language: 'markdown',
        content: '# Notes',
        sizeBytes: 7,
        createdAt: 1000,
        updatedAt: 1000,
        lockedByUser: false,
        source: 'upload' as const,
      },
    ],
    sessionFiles: [
      {
        id: 'sf_att',
        filename: 'input.csv',
        content: 'a,b\n1,2',
        kind: 'attached' as const,
      },
      {
        id: 'sf_gen',
        filename: 'report.html',
        content: '<h1>Report</h1>',
        kind: 'generated' as const,
      },
      {
        id: 'sf_exp',
        filename: 'src/index.ts',
        content: '',
        kind: 'explored' as const,
      },
    ],
    allowAiFileEdits: true,
    onUploadWorkspaceFiles: () => {},
    onToggleWorkspaceFileLock: () => {},
    onDeleteWorkspaceFile: () => {},
    onPreviewWorkspaceFile: () => {},
    onResizeWidth: () => {},
    onResizeHeight: () => {},
  };

  // Top-right compact Context tab: horizontal bar, no vertical stack, no memory notes, no font-mono in metrics, bottom+bottom-left resizers
  const compactContextTopHtml = renderToStaticMarkup(
    React.createElement(RightSidebarPanel, {
      ...baseSidebarProps,
      activeTab: 'context',
      compactPosition: 'top-right',
    }),
  );
  assert.ok(compactContextTopHtml.includes('data-compact-position="top-right"'));
  assert.ok(compactContextTopHtml.includes('height:410px'));
  assert.ok(compactContextTopHtml.includes('data-testid="horizontal-context-bar"'));
  assert.equal(compactContextTopHtml.includes('Vertical context budget stack'), false);
  assert.equal(compactContextTopHtml.includes('Memory in this prompt'), false);
  assert.equal(compactContextTopHtml.includes('Pinned rule that should be omitted'), false);
  assert.ok(compactContextTopHtml.includes('data-testid="right-sidebar-resizer-bottom"'));
  assert.ok(compactContextTopHtml.includes('data-testid="right-sidebar-resizer-bottom-left"'));
  assert.equal(compactContextTopHtml.includes('data-testid="right-sidebar-resizer-top"'), false);
  const perfSlice = compactContextTopHtml.slice(
    compactContextTopHtml.indexOf('data-testid="system-performance-metrics"'),
  );
  assert.equal(perfSlice.includes('font-mono'), false);

  // Bottom-right exposes top + top-left resizers; middle-right exposes all 4 height/corner resizers
  const compactBottomHtml = renderToStaticMarkup(
    React.createElement(RightSidebarPanel, {
      ...baseSidebarProps,
      activeTab: 'context',
      compactPosition: 'bottom-right',
    }),
  );
  assert.ok(compactBottomHtml.includes('data-testid="right-sidebar-resizer-top"'));
  assert.ok(compactBottomHtml.includes('data-testid="right-sidebar-resizer-top-left"'));
  assert.equal(compactBottomHtml.includes('data-testid="right-sidebar-resizer-bottom"'), false);

  const compactSidebarMiddleHtml = renderToStaticMarkup(
    React.createElement(RightSidebarPanel, {
      ...baseSidebarProps,
      activeTab: 'context',
      compactPosition: 'middle-right',
    }),
  );
  assert.ok(compactSidebarMiddleHtml.includes('data-testid="right-sidebar-resizer-top"'));
  assert.ok(compactSidebarMiddleHtml.includes('data-testid="right-sidebar-resizer-bottom"'));
  assert.ok(compactSidebarMiddleHtml.includes('data-testid="right-sidebar-resizer-top-left"'));
  assert.ok(compactSidebarMiddleHtml.includes('data-testid="right-sidebar-resizer-bottom-left"'));

  // Compact Files tab shows attached, generated, explored, and workspace files cleanly
  const compactFilesHtml = renderToStaticMarkup(
    React.createElement(RightSidebarPanel, {
      ...baseSidebarProps,
      activeTab: 'files',
      compactPosition: 'top-right',
    }),
  );
  assert.ok(compactFilesHtml.includes('data-testid="session-files-list"'));
  assert.ok(compactFilesHtml.includes('data-testid="session-file-input.csv"'));
  assert.ok(compactFilesHtml.includes('data-testid="session-file-report.html"'));
  assert.ok(compactFilesHtml.includes('data-testid="session-file-src/index.ts"'));
  assert.ok(compactFilesHtml.includes('Attached'));
  assert.ok(compactFilesHtml.includes('Generated'));
  assert.ok(compactFilesHtml.includes('Explored'));
  assert.ok(compactFilesHtml.includes('data-testid="workspace-file-notes.md"'));
});
