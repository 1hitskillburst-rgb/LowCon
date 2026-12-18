import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SidebarNav } from '../src/components/layout/SidebarNav.tsx';
import { CommandPaletteModal } from '../src/components/modals/CommandPaletteModal.tsx';
import { ChatView } from '../src/components/chat/ChatView.tsx';
import { SettingsView } from '../src/components/views/SettingsView.tsx';
import { assembleContext, buildTurnContextBudget } from '../src/core/context.ts';
import { DiagnosticLogger } from '../src/core/privacy.ts';
import {
  applyWorkspaceBackupImport,
  createDefaultWorkspace,
  createWorkspaceBackupJson,
  parseWorkspaceBackupJson,
} from '../src/core/storage.ts';
import type { Session } from '../src/core/types.ts';

function makeSession(id: string, title: string, updatedAt: number, isPinned = false): Session {
  return {
    id,
    kind: 'chat',
    title,
    subtitle: 'Test session',
    createdAt: updatedAt - 1000,
    updatedAt,
    isPinned,
    messages: [
      {
        id: `m_${id}`,
        role: 'user',
        authorName: 'You',
        createdAt: updatedAt,
        content: `Hello from ${title}`,
        sources: [],
      },
    ],
  };
}

test('workspace JSON backup export, parse validation, replace, and merge preserve sessions and pins', () => {
  const logger = new DiagnosticLogger('disabled');
  const wsA = createDefaultWorkspace();
  wsA.sessions = [
    makeSession('s_a', 'Alpha Chat', 2000, true),
  ];
  wsA.activeSessionId = 's_a';

  const json = createWorkspaceBackupJson(wsA, 'default');
  const parsed = parseWorkspaceBackupJson(json, logger);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.stats.sessions, 1);
  assert.equal(parsed.stats.messages, 1);
  assert.equal(parsed.workspace.sessions[0].isPinned, true);

  // Invalid inputs fail cleanly
  assert.equal(parseWorkspaceBackupJson('', logger).ok, false);
  assert.equal(parseWorkspaceBackupJson('{bad json', logger).ok, false);
  assert.equal(parseWorkspaceBackupJson('{"sessions":[]}', logger).ok, false);

  // Replace vs Merge
  const wsB = createDefaultWorkspace();
  wsB.sessions = [makeSession('s_b', 'Beta Chat', 3000, false)];
  wsB.activeSessionId = 's_b';

  const replaced = applyWorkspaceBackupImport(wsB, parsed.workspace, 'replace');
  assert.equal(replaced.sessions.length, 1);
  assert.equal(replaced.sessions[0].id, 's_a');

  const merged = applyWorkspaceBackupImport(wsB, parsed.workspace, 'merge');
  assert.equal(merged.sessions.length, 2);
  assert.ok(merged.sessions.some((s) => s.id === 's_a' && s.isPinned === true));
  assert.ok(merged.sessions.some((s) => s.id === 's_b'));
});

test('SidebarNav renders session search input, pin button, and sorts pinned sessions first', () => {
  const sRecent = makeSession('s_recent', 'Recent Unpinned', 5000, false);
  const sPinned = makeSession('s_pinned', 'Pinned Older', 1000, true);

  const html = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      currentTab: 'chat',
      onSelectTab: () => {},
      sessions: [sRecent, sPinned],
      activeSessionId: 's_recent',
      generatingSessionId: null,
      onSelectSession: () => {},
      onNewSession: () => {},
      onTogglePinSession: () => {},
      onDeleteSession: () => {},
    }),
  );

  assert.ok(html.includes('data-testid="sidebar-session-search"'));
  assert.ok(html.includes('data-testid="pin-session-s_pinned"'));
  assert.ok(html.includes('data-testid="pin-session-s_recent"'));
  // Pinned session row must appear before unpinned newer session row
  assert.ok(
    html.indexOf('data-testid="sidebar-session-row-s_pinned"') <
      html.indexOf('data-testid="sidebar-session-row-s_recent"'),
  );
});

test('CommandPaletteModal renders closed when open=false and lists actions/sessions when open=true', () => {
  const closedHtml = renderToStaticMarkup(
    React.createElement(CommandPaletteModal, {
      open: false,
      onClose: () => {},
      sessions: [makeSession('s1', 'Debug Auth', 1000, true)],
      activeSessionId: 's1',
      currentTab: 'chat',
      onSelectSession: () => {},
      onSelectTab: () => {},
      onNewChat: () => {},
      onNewAgentTask: () => {},
      onToggleLeftSidebar: () => {},
      onToggleRightSidebar: () => {},
    }),
  );
  assert.equal(closedHtml, '');

  const openHtml = renderToStaticMarkup(
    React.createElement(CommandPaletteModal, {
      open: true,
      onClose: () => {},
      sessions: [makeSession('s1', 'Debug Auth', 1000, true)],
      activeSessionId: 's1',
      currentTab: 'chat',
      onSelectSession: () => {},
      onSelectTab: () => {},
      onNewChat: () => {},
      onNewAgentTask: () => {},
      onToggleLeftSidebar: () => {},
      onToggleRightSidebar: () => {},
      onExportBackup: () => {},
    }),
  );
  assert.ok(openHtml.includes('data-testid="command-palette-modal"'));
  assert.ok(openHtml.includes('data-testid="command-palette-input"'));
  assert.ok(openHtml.includes('Export Workspace Backup (.json)'));
  assert.ok(openHtml.includes('Debug Auth'));
});

test('ChatView renders Edit and Branch actions under user messages and SettingsView renders Backup section', () => {
  const ws = createDefaultWorkspace();
  const session = makeSession('s_edit', 'Editable Thread', 2000);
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

  const chatHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      session,
      activeModel: ws.models[0],
      models: ws.models,
      settings: ws.settings,
      budget: buildTurnContextBudget(assembled.inspection),
      composerText: '',
      onComposerTextChange: () => {},
      attachedFiles: [],
      onAttachFiles: () => {},
      onRemoveAttachedFile: () => {},
      onSendMessage: () => {},
      onStopGeneration: () => {},
      isGenerating: false,
      onOpenPromptInspector: () => {},
      onOpenSources: () => {},
      onSaveMessageToMemory: () => {},
      onEditUserMessage: () => {},
      onBranchFromUserMessage: () => {},
      onRetryUserMessage: () => {},
    }),
  );
  assert.ok(chatHtml.includes('data-testid="edit-user-message-m_s_edit"'));
  assert.ok(chatHtml.includes('data-testid="branch-user-message-m_s_edit"'));
  assert.ok(chatHtml.includes('data-testid="retry-user-message-m_s_edit"'));

  const settingsHtml = renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings: ws.settings,
      diagnosticEntries: [],
      isTestingConnection: false,
      initialCategory: 'security',
      onUpdateSettings: () => {},
      onSwitchBackend: () => {},
      onTestLmStudioConnection: async () => {},
      onSelectLmModel: () => {},
      onLockVault: async () => ({ ok: true }),
      onExportWorkspaceBackup: () => {},
      onParseWorkspaceBackup: () => ({ ok: false, error: 'stub' }),
      onImportWorkspaceBackup: () => ({ ok: true }),
      onClearDiagnostics: () => {},
    }),
  );
  assert.ok(settingsHtml.includes('data-testid="workspace-backup-section"'));
  assert.ok(settingsHtml.includes('data-testid="export-workspace-backup-btn"'));
  assert.ok(settingsHtml.includes('data-testid="import-workspace-backup-btn"'));
});

test('ChatView progressively windows long sessions (>40 messages) with Show earlier button', () => {
  const ws = createDefaultWorkspace();
  const longSession: Session = {
    ...makeSession('s_long', 'Very Long Thread', 10000),
    messages: Array.from({ length: 55 }, (_, i) => ({
      id: `ml_${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      authorName: i % 2 === 0 ? 'You' : 'LowCon',
      createdAt: 1000 + i,
      content: `Message number ${i}`,
      sources: [],
    })),
  };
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

  const html = renderToStaticMarkup(
    React.createElement(ChatView, {
      session: longSession,
      activeModel: ws.models[0],
      models: ws.models,
      settings: ws.settings,
      budget: buildTurnContextBudget(assembled.inspection),
      composerText: '',
      onComposerTextChange: () => {},
      attachedFiles: [],
      onAttachFiles: () => {},
      onRemoveAttachedFile: () => {},
      onSendMessage: () => {},
      onStopGeneration: () => {},
      isGenerating: false,
      onOpenPromptInspector: () => {},
      onOpenSources: () => {},
      onSaveMessageToMemory: () => {},
    }),
  );
  assert.ok(html.includes('data-testid="message-window-banner"'));
  assert.ok(html.includes('15 hidden'));
  assert.equal(html.includes('Message number 0'), false);
  assert.ok(html.includes('Message number 54'));
});
