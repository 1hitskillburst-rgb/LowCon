import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CreateProjectModal } from '../src/components/chat/CreateProjectModal';
import { SidebarNav } from '../src/components/layout/SidebarNav';
import {
  buildProjectSessionGroups,
  DEFAULT_PROJECT_VISIBLE_SESSIONS,
  formatCompactRelativeAge,
  getProjectNameFromPath,
  normalizeProjectPathKey,
} from '../src/core/agentProjects';
import { DiagnosticLogger } from '../src/core/privacy';
import {
  createDefaultWorkspace,
  mergeWorkspacesForSync,
  normalizeUnsealedWorkspaceObject,
  resolveOrCreateEmptySession,
  sanitizeAgentProjects,
} from '../src/core/storage';
import type { AgentProject, Session } from '../src/core/types';

test('normalizeProjectPathKey and getProjectNameFromPath handle Windows and POSIX separators', () => {
  assert.equal(normalizeProjectPathKey('C:\\Users\\Dev\\LowCon\\'), 'c:/users/dev/lowcon');
  assert.equal(normalizeProjectPathKey('c:/users/dev/lowcon/'), 'c:/users/dev/lowcon');
  assert.equal(getProjectNameFromPath('C:\\Users\\Dev\\LowCon\\'), 'LowCon');
  assert.equal(getProjectNameFromPath('/home/dev/PiTV'), 'PiTV');
});

test('formatCompactRelativeAge outputs compact sidebar durations', () => {
  const now = 1_800_000_000_000;
  assert.equal(formatCompactRelativeAge(now - 20_000, now), 'now');
  assert.equal(formatCompactRelativeAge(now - 12 * 60_000, now), '12m');
  assert.equal(formatCompactRelativeAge(now - 3 * 3_600_000, now), '3h');
  assert.equal(formatCompactRelativeAge(now - 11 * 86_400_000, now), '11d');
  assert.equal(formatCompactRelativeAge(now - 35 * 86_400_000, now), '1mo');
  assert.equal(formatCompactRelativeAge(now - 400 * 86_400_000, now), '1y');
});

test('sanitizeAgentProjects, normalizeUnsealedWorkspaceObject, and mergeWorkspacesForSync preserve and dedupe projects', () => {
  const logger = new DiagnosticLogger('disabled');
  const base = createDefaultWorkspace();

  const deduped = sanitizeAgentProjects([
    { id: 'p1', name: 'LowCon', rootDir: 'C:\\Work\\LowCon', createdAt: 100, updatedAt: 200 },
    { id: 'p2', name: 'lowcon-dup', rootDir: 'c:/work/lowcon/', createdAt: 100, updatedAt: 300 },
    { id: '', name: 'bad', rootDir: 'C:\\Bad', createdAt: 100 },
    { id: 'p3', name: '', rootDir: 'D:\\Projects\\PiTV\\', createdAt: 150 },
  ]);
  assert.equal(deduped.length, 2);
  assert.equal(deduped.find((p) => p.id === 'p2')?.name, 'lowcon-dup');
  assert.equal(deduped.find((p) => p.id === 'p3')?.name, 'PiTV');

  const normalized = normalizeUnsealedWorkspaceObject(
    {
      ...base,
      agentProjects: [
        { id: 'proj_a', name: 'LowCon', rootDir: 'C:\\Work\\LowCon', createdAt: 100 },
      ],
      sessions: [
        ...base.sessions,
        {
          id: 'agent_valid',
          kind: 'agent',
          projectId: 'proj_a',
          title: 'Fix sidebar',
          subtitle: 'Agent',
          createdAt: 10,
          updatedAt: 20,
          messages: [],
        },
        {
          id: 'agent_dangling',
          kind: 'agent',
          projectId: 'missing_proj',
          title: 'Orphaned task',
          subtitle: 'Agent',
          createdAt: 10,
          updatedAt: 20,
          messages: [],
        },
      ],
    },
    logger,
  );
  assert.equal(normalized.workspace.agentProjects?.length, 1);
  assert.equal(
    normalized.workspace.sessions.find((s) => s.id === 'agent_valid')?.projectId,
    'proj_a',
  );
  assert.equal(
    normalized.workspace.sessions.find((s) => s.id === 'agent_dangling')?.projectId,
    undefined,
  );

  // Merge remaps session projectId when two devices created projects for the same path
  const olderWs = {
    ...base,
    agentProjects: [
      { id: 'old_id', name: 'LowCon', rootDir: 'C:\\Work\\LowCon', createdAt: 100, updatedAt: 100 },
    ],
    sessions: [
      {
        id: 's_old',
        kind: 'agent' as const,
        projectId: 'old_id',
        title: 'Old task',
        subtitle: 'Agent',
        createdAt: 100,
        updatedAt: 100,
        messages: [
          { id: 'm1', role: 'user' as const, content: 'hi', createdAt: 100 },
        ],
      },
    ],
  };
  const newerWs = {
    ...base,
    agentProjects: [
      { id: 'new_id', name: 'LowCon', rootDir: 'c:/work/lowcon/', createdAt: 200, updatedAt: 500 },
    ],
    sessions: [
      {
        id: 's_new',
        kind: 'agent' as const,
        projectId: 'new_id',
        title: 'New task',
        subtitle: 'Agent',
        createdAt: 500,
        updatedAt: 500,
        messages: [
          { id: 'm2', role: 'user' as const, content: 'yo', createdAt: 500 },
        ],
      },
    ],
  };
  const merged = mergeWorkspacesForSync(olderWs, newerWs);
  assert.equal(merged.agentProjects?.length, 1);
  assert.equal(merged.agentProjects?.[0].id, 'new_id');
  assert.equal(merged.sessions.find((s) => s.id === 's_old')?.projectId, 'new_id');
  assert.equal(merged.sessions.find((s) => s.id === 's_new')?.projectId, 'new_id');
});

test('resolveOrCreateEmptySession scopes empty Agent sessions by projectId', () => {
  const s1: Session = {
    id: 'a1',
    kind: 'agent',
    projectId: 'p1',
    title: 'New agent task',
    subtitle: 'Agent',
    createdAt: 1,
    updatedAt: 1,
    messages: [],
  };
  const reuse = resolveOrCreateEmptySession([s1], 'agent', () => 'a2', 2, 'p1');
  assert.equal(reuse.created, false);
  assert.equal(reuse.targetSessionId, 'a1');

  const separate = resolveOrCreateEmptySession([s1], 'agent', () => 'a2', 2, 'p2');
  assert.equal(separate.created, true);
  assert.equal(separate.targetSessionId, 'a2');
  assert.equal(separate.sessions.find((s) => s.id === 'a2')?.projectId, 'p2');
});

test('SidebarNav renders Projects view in Agent mode with Show More and keeps RECENT SESSIONS in Chat mode', () => {
  const now = Date.now();
  const projects: AgentProject[] = [
    { id: 'p_lowcon', name: 'LowCon', rootDir: 'C:\\Work\\LowCon', createdAt: now - 10_000, updatedAt: now },
    { id: 'p_pitv', name: 'PiTV', rootDir: 'C:\\Work\\PiTV', createdAt: now - 50_000, updatedAt: now - 40_000 },
  ];
  const agentSessions: Session[] = Array.from(
    { length: DEFAULT_PROJECT_VISIBLE_SESSIONS + 5 },
    (_, i) => ({
      id: `ag_${i}`,
      kind: 'agent',
      projectId: 'p_lowcon',
      title: `Task ${i + 1}`,
      subtitle: 'Agent',
      createdAt: now - i * 3_600_000,
      updatedAt: now - i * 3_600_000,
      messages: [],
    }),
  );
  agentSessions.push(
    {
      id: 'ag_pitv',
      kind: 'agent',
      projectId: 'p_pitv',
      title: 'PiTV OS build',
      subtitle: 'Agent',
      createdAt: now - 5 * 86_400_000,
      updatedAt: now - 5 * 86_400_000,
      messages: [],
    },
    {
      id: 'ag_legacy',
      kind: 'agent',
      title: 'Legacy task',
      subtitle: 'Agent',
      createdAt: now - 2 * 86_400_000,
      updatedAt: now - 2 * 86_400_000,
      messages: [],
    },
  );
  const chatSessions: Session[] = [
    {
      id: 'chat_1',
      kind: 'chat',
      title: 'Normal chat',
      subtitle: 'Chat',
      createdAt: now,
      updatedAt: now,
      messages: [],
    },
  ];

  const groups = buildProjectSessionGroups({ projects, agentSessions });
  assert.equal(groups.length, 3);
  assert.equal(groups[0].name, 'LowCon');
  assert.equal(groups[1].name, 'PiTV');
  assert.equal(groups[2].name, 'General');

  const agentHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      currentTab: 'agent',
      onSelectTab: () => {},
      sessions: [...chatSessions, ...agentSessions],
      activeSessionId: 'ag_0',
      generatingSessionId: null,
      onSelectSession: () => {},
      onNewSession: () => {},
      onDeleteSession: () => {},
      agentProjects: projects,
      activeAgentProjectId: 'p_lowcon',
      onOpenCreateProject: () => {},
      onNewSessionInProject: () => {},
      onDeleteAgentProject: () => {},
    }),
  );
  assert.ok(agentHtml.includes('data-testid="sidebar-projects-heading"'));
  assert.ok(agentHtml.includes('data-testid="projects-options-button"'));
  assert.ok(agentHtml.includes('LowCon'));
  assert.ok(agentHtml.includes('PiTV'));
  assert.ok(agentHtml.includes('General'));
  assert.ok(agentHtml.includes('Show 5 More'));
  assert.ok(agentHtml.includes('Task 1'));
  assert.ok(!agentHtml.includes('Task 10'));
  assert.ok(agentHtml.includes('5d'));
  assert.ok(!agentHtml.includes('Normal chat'));

  const chatHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      currentTab: 'chat',
      onSelectTab: () => {},
      sessions: [...chatSessions, ...agentSessions],
      activeSessionId: 'chat_1',
      generatingSessionId: null,
      onSelectSession: () => {},
      onNewSession: () => {},
      onDeleteSession: () => {},
      agentProjects: projects,
    }),
  );
  assert.ok(chatHtml.includes('RECENT SESSIONS'));
  assert.ok(!chatHtml.includes('data-testid="sidebar-projects-heading"'));
  assert.ok(chatHtml.includes('Normal chat'));
});

test('CreateProjectModal renders single local Select Folder option without Remote tab', () => {
  const html = renderToStaticMarkup(
    React.createElement(CreateProjectModal, {
      open: true,
      onClose: () => {},
      onCreateProject: () => {},
    }),
  );
  assert.ok(html.includes('Create Project'));
  assert.ok(html.includes('Select Folder'));
  assert.ok(html.includes('Add Folder'));
  assert.equal(html.includes('Remote'), false);
});
