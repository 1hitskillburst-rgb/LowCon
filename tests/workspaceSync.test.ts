import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ProfileView } from '../src/components/views/ProfileView.tsx';
import { DiagnosticLogger } from '../src/core/privacy.ts';
import {
  createDefaultWorkspace,
  createEmptyAccountWorkspace,
  getAccountStorageKeys,
  mergeWorkspacesForSync,
  TEST_ACCOUNT_ID,
} from '../src/core/storage.ts';
import { createEmptyTokenUsage } from '../src/core/tokenUsage.ts';
import type { MemoryNote, Session } from '../src/core/types.ts';

const require = createRequire(import.meta.url);
const workspaceSync = require('../desktop/workspaceSync.cjs') as {
  getWorkspaceSyncFilePath: (overrideDir?: string, accountId?: string) => string;
  readAccountsRegistry: (overrideDir?: string) => {
    version: number;
    activeAccountId: string;
    accounts: Array<{ id: string; label: string; isTest: boolean; createdAt: number }>;
  };
  createWorkspaceAccount: (
    opts: { label: string; isTest?: boolean },
    overrideDir?: string,
  ) => { ok: boolean; account?: { id: string; label: string } };
  selectActiveAccount: (
    accountId: string,
    overrideDir?: string,
  ) => { ok: boolean; activeAccountId?: string };
  resetAccountSyncState: (
    accountId: string,
    overrideDir?: string,
  ) => { ok: boolean; error?: string };
  readWorkspaceSyncState: (
    overrideDir?: string,
    accountId?: string,
  ) => {
    version: number;
    mode: 'unsealed' | 'sealed';
    updatedAt: number;
    payload: string;
  } | null;
  writeWorkspaceSyncState: (
    envelope: unknown,
    overrideDir?: string,
    accountId?: string,
  ) => { ok: boolean; filePath?: string; error?: string };
};

test('desktop/workspaceSync.cjs reads and atomically writes unsealed and sealed sync envelopes', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-sync-test-'));
  try {
    assert.equal(workspaceSync.readWorkspaceSyncState(tempDir), null);

    const writeRes = workspaceSync.writeWorkspaceSyncState(
      {
        mode: 'unsealed',
        updatedAt: 1700000000123,
        payload: JSON.stringify({ hello: 'world' }),
      },
      tempDir,
    );
    assert.equal(writeRes.ok, true);
    assert.ok(fs.existsSync(workspaceSync.getWorkspaceSyncFilePath(tempDir)));

    const loaded = workspaceSync.readWorkspaceSyncState(tempDir);
    assert.ok(loaded);
    assert.equal(loaded.mode, 'unsealed');
    assert.equal(loaded.updatedAt, 1700000000123);
    assert.equal(JSON.parse(loaded.payload).hello, 'world');

    const badRes = workspaceSync.writeWorkspaceSyncState({ mode: 'invalid', payload: '' }, tempDir);
    assert.equal(badRes.ok, false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('mergeWorkspacesForSync unions memory notes, sessions, files, and pins across bat and exe origins', () => {
  const logger = new DiagnosticLogger('disabled');
  assert.ok(logger);
  const batWs = createDefaultWorkspace();
  const exeWs = createDefaultWorkspace();

  const batNote: MemoryNote = {
    id: 'mem_bat_1',
    sessionId: 'sess_bat',
    title: 'Web Bat Memory',
    content: 'Remember local repo prefers tabs=2',
    sourceReference: 'chat',
    sourceMessageIds: [],
    isPinned: true,
    isSummary: false,
    isDisabled: false,
    userApproved: true,
    createdAt: 1000,
    updatedAt: 5000,
  };
  const exeNote: MemoryNote = {
    id: 'mem_exe_1',
    sessionId: 'sess_exe',
    title: 'Desktop Exe Memory',
    content: 'Use Vulkan backend for llama.cpp',
    sourceReference: 'chat',
    sourceMessageIds: [],
    isPinned: false,
    isSummary: false,
    isDisabled: false,
    userApproved: true,
    createdAt: 2000,
    updatedAt: 6000,
  };

  const batSession: Session = {
    id: 'sess_bat',
    kind: 'chat',
    title: 'Chrome session',
    subtitle: 'Web',
    createdAt: 1000,
    updatedAt: 5000,
    messages: [
      {
        id: 'm1',
        role: 'user',
        authorName: 'You',
        createdAt: 1000,
        content: 'Hello from Chrome',
        sources: [],
      },
    ],
  };
  const exeSession: Session = {
    id: 'sess_exe',
    kind: 'chat',
    title: 'Electron session',
    subtitle: 'Desktop',
    createdAt: 2000,
    updatedAt: 7000,
    messages: [
      {
        id: 'm2',
        role: 'user',
        authorName: 'You',
        createdAt: 2000,
        content: 'Hello from Exe',
        sources: [],
      },
    ],
  };

  batWs.memoryNotes = [batNote];
  batWs.sessions = [batSession];
  batWs.activeSessionId = batSession.id;
  batWs.settings.pinnedModels = ['qwen3:8b'];

  exeWs.memoryNotes = [exeNote];
  exeWs.sessions = [exeSession];
  exeWs.activeSessionId = exeSession.id;
  exeWs.settings.pinnedModels = ['gemma4:12b'];

  const merged = mergeWorkspacesForSync(batWs, exeWs);
  assert.ok(merged.memoryNotes.some((n) => n.id === 'mem_bat_1'));
  assert.ok(merged.memoryNotes.some((n) => n.id === 'mem_exe_1'));
  assert.ok(merged.sessions.some((s) => s.id === 'sess_bat'));
  assert.ok(merged.sessions.some((s) => s.id === 'sess_exe'));
  assert.equal(merged.sessions[0].id, 'sess_exe');
  assert.deepEqual(new Set(merged.settings.pinnedModels), new Set(['qwen3:8b', 'gemma4:12b']));

  // Handles legacy workspaces missing optional workspaceFiles cleanly
  const legacyCopy = { ...batWs, workspaceFiles: undefined as unknown as typeof batWs.workspaceFiles };
  const legacyMerged = mergeWorkspacesForSync(legacyCopy, exeWs);
  assert.equal(legacyMerged.sessions.length, 2);
});

test('multi-account storage keeps personal default and test accounts isolated and starts test account empty', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-acct-test-'));
  try {
    const reg = workspaceSync.readAccountsRegistry(tempDir);
    assert.equal(reg.activeAccountId, 'default');
    assert.ok(reg.accounts.some((a) => a.id === 'default' && !a.isTest));
    assert.ok(reg.accounts.some((a) => a.id === 'test' && a.isTest));

    // Write distinct personal vs test sync states
    workspaceSync.writeWorkspaceSyncState(
      { mode: 'unsealed', updatedAt: 100, payload: JSON.stringify({ owner: 'personal' }) },
      tempDir,
      'default',
    );
    workspaceSync.writeWorkspaceSyncState(
      { mode: 'unsealed', updatedAt: 200, payload: JSON.stringify({ owner: 'test' }) },
      tempDir,
      'test',
    );

    assert.equal(
      JSON.parse(workspaceSync.readWorkspaceSyncState(tempDir, 'default')!.payload).owner,
      'personal',
    );
    assert.equal(
      JSON.parse(workspaceSync.readWorkspaceSyncState(tempDir, 'test')!.payload).owner,
      'test',
    );

    // Test reset clears ONLY test account and refuses to wipe personal default account
    assert.equal(workspaceSync.resetAccountSyncState('default', tempDir).ok, false);
    assert.equal(workspaceSync.resetAccountSyncState('test', tempDir).ok, true);
    assert.equal(workspaceSync.readWorkspaceSyncState(tempDir, 'test'), null);
    assert.ok(workspaceSync.readWorkspaceSyncState(tempDir, 'default'));

    // Creating and selecting a custom account stays isolated cleanly
    const created = workspaceSync.createWorkspaceAccount({ label: 'QA Work' }, tempDir);
    assert.equal(created.ok, true);
    assert.ok(created.account);

    // Client storage keys isolate localStorage cleanly per account
    const defaultKeys = getAccountStorageKeys('default');
    const testKeys = getAccountStorageKeys(TEST_ACCOUNT_ID);
    assert.equal(defaultKeys.workspace, 'lowcon.workspace.v1');
    assert.equal(testKeys.workspace, 'lowcon.acct.test.workspace.v1');
    assert.notEqual(defaultKeys.vault, testKeys.vault);

    // Fresh empty test account has zero memory notes, zero lifetime tokens, 1 empty session
    const emptyTestWs = createEmptyAccountWorkspace(TEST_ACCOUNT_ID);
    assert.equal(emptyTestWs.memoryNotes.length, 0);
    assert.equal(emptyTestWs.sessions.length, 1);
    assert.equal(emptyTestWs.sessions[0].messages.length, 0);
    assert.equal(emptyTestWs.settings.userProfile?.username, '');
    assert.equal(emptyTestWs.tokenUsage?.totalLifetimeTokens, 0);

    // ProfileView renders account switcher cleanly
    const html = renderToStaticMarkup(
      React.createElement(ProfileView, {
        profile: { username: '', customSystemPrompt: '' },
        tokenUsage: createEmptyTokenUsage(),
        activeAccountId: 'test',
        accounts: reg.accounts,
        onUpdateProfile: () => {},
        onSwitchAccount: () => {},
        onCreateAccount: async () => ({ ok: true }),
        onResetAccount: async () => ({ ok: true }),
      }),
    );
    assert.ok(html.includes('data-testid="profile-accounts-section"'));
    assert.ok(html.includes('data-testid="account-switch-default"'));
    assert.ok(html.includes('data-testid="account-switch-test"'));
    assert.ok(html.includes('data-testid="reset-test-account-btn"'));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
