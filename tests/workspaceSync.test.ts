import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { createApiApp } from '../server.ts';
import { ProfileView } from '../src/components/views/ProfileView.tsx';
import { DiagnosticLogger } from '../src/core/privacy.ts';
import {
  clearActiveVaultKey,
  createDefaultWorkspace,
  createEmptyAccountWorkspace,
  flushUnsealedWorkspaceOnExit,
  getAccountStorageKeys,
  isStarterDefaultNote,
  isUntouchedStarterWorkspace,
  mergeWorkspacesForSync,
  persistActiveWorkspace,
  readSyncMeta,
  sealWorkspaceVault,
  syncSealedVaultWhenLocked,
  syncWorkspaceWithServer,
  TEST_ACCOUNT_ID,
  unsealWorkspaceVault,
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

function withFakeBrowserEnv(
  run: (ctx: {
    store: Map<string, string>;
    beacons: Array<{ url: string; body: unknown }>;
    setFetch: (impl: typeof globalThis.fetch) => void;
    setNavigator: (nav: Partial<Navigator> | undefined) => void;
  }) => Promise<void>,
): Promise<void> {
  const store = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  Object.defineProperty(globalThis, 'localStorage', {
    value: fakeStorage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: { location: { search: '' } },
    configurable: true,
    writable: true,
  });

  const beacons: Array<{ url: string; body: unknown }> = [];
  const setFetch = (impl: typeof globalThis.fetch) => {
    Object.defineProperty(globalThis, 'fetch', {
      value: impl,
      configurable: true,
      writable: true,
    });
  };
  const setNavigator = (nav: Partial<Navigator> | undefined) => {
    if (nav === undefined) {
      delete (globalThis as Record<string, unknown>).navigator;
    } else {
      Object.defineProperty(globalThis, 'navigator', {
        value: nav,
        configurable: true,
        writable: true,
      });
    }
  };

  return run({ store, beacons, setFetch, setNavigator }).finally(() => {
    clearActiveVaultKey();
    const restore = (key: string, desc: PropertyDescriptor | undefined) => {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete (globalThis as Record<string, unknown>)[key];
      }
    };
    restore('localStorage', prevStorage);
    restore('window', prevWindow);
    restore('fetch', prevFetch);
    restore('navigator', prevNavigator);
  });
}

test('isStarterDefaultNote matches current and legacy starter note IDs and marks fresh workspace untouched', () => {
  const ws = createDefaultWorkspace();
  assert.equal(ws.memoryNotes.every((n) => isStarterDefaultNote(n)), true);
  assert.equal(isUntouchedStarterWorkspace(ws), true);

  assert.equal(isStarterDefaultNote({ ...ws.memoryNotes[0], id: 'note_rule_history' }), true);
  assert.equal(isStarterDefaultNote({ ...ws.memoryNotes[0], id: 'note_deterministic_packing' }), true);
  assert.equal(isStarterDefaultNote({ ...ws.memoryNotes[0], id: 'mem_budget_invariant' }), true);
  assert.equal(isStarterDefaultNote({ ...ws.memoryNotes[0], id: 'mem_loopback_rule' }), true);
  assert.equal(isStarterDefaultNote({ ...ws.memoryNotes[0], id: 'mem_gguf_tip' }), true);
  assert.equal(isStarterDefaultNote({ ...ws.memoryNotes[0], id: 'note_custom_user' }), false);

  const modified = {
    ...ws,
    memoryNotes: [...ws.memoryNotes, { ...ws.memoryNotes[0], id: 'note_custom_user' }],
  };
  assert.equal(isUntouchedStarterWorkspace(modified), false);
});

test('syncWorkspaceWithServer lets canonical server win over stale localStorage and merges only on explicit offline dirty edits', async () => {
  const logger = new DiagnosticLogger('disabled');
  await withFakeBrowserEnv(async ({ store, setFetch }) => {
    // Stale older .exe snapshot has a deleted chat & deleted note that no longer exist on canonical server
    const staleExeWs = createDefaultWorkspace();
    staleExeWs.sessions = [
      {
        id: 'sess_deleted_on_bat',
        kind: 'chat',
        title: 'Old Deleted Chat',
        subtitle: '',
        createdAt: 1000,
        updatedAt: 2000,
        messages: [
          {
            id: 'm_old',
            role: 'user',
            authorName: 'You',
            createdAt: 1000,
            content: 'Should not resurrect',
            sources: [],
          },
        ],
      },
    ];
    staleExeWs.activeSessionId = 'sess_deleted_on_bat';

    const canonicalBatWs = createDefaultWorkspace();
    canonicalBatWs.sessions[0].title = 'Canonical Surviving Chat';
    canonicalBatWs.sessions[0].messages = [
      {
        id: 'm_bat',
        role: 'user',
        authorName: 'You',
        createdAt: 5000,
        content: 'Latest from .bat',
        sources: [],
      },
    ];
    canonicalBatWs.memoryNotes = [];

    let remoteState = {
      version: 1 as const,
      mode: 'unsealed' as const,
      updatedAt: 9000,
      payload: JSON.stringify(canonicalBatWs),
    };

    setFetch((async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        remoteState = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ ok: true, state: remoteState }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, state: remoteState }), { status: 200 });
    }) as typeof globalThis.fetch);

    // Older build has no serverHydrated / lastSyncedAt=0 and was NOT edited offline
    store.set('lowcon.workspace.v1', JSON.stringify(staleExeWs));
    store.set(
      'lowcon.sync.meta.v1',
      JSON.stringify({ lastSyncedAt: 0, localUpdatedAt: 2000, hadStoredWorkspaceOnBoot: true }),
    );

    const synced = await syncWorkspaceWithServer(staleExeWs, logger, 'default');
    assert.ok('workspace' in synced);
    assert.equal(synced.changed, true);
    assert.equal(synced.workspace.sessions.length, 1);
    assert.equal(synced.workspace.sessions[0].title, 'Canonical Surviving Chat');
    assert.equal(synced.workspace.memoryNotes.length, 0);
    assert.equal(synced.workspace.sessions.some((s) => s.id === 'sess_deleted_on_bat'), false);
    assert.equal(readSyncMeta('default').serverHydrated, true);
    assert.equal(readSyncMeta('default').localDirtyOffline, false);

    // Now simulate genuine offline edit while server is unreachable -> localDirtyOffline becomes true
    setFetch((async () => {
      throw new Error('offline');
    }) as typeof globalThis.fetch);

    const offlineEdited = {
      ...synced.workspace,
      sessions: [
        ...synced.workspace.sessions,
        {
          id: 'sess_offline_edit',
          kind: 'chat' as const,
          title: 'Offline Created Chat',
          subtitle: '',
          createdAt: 10000,
          updatedAt: 10000,
          messages: [
            {
              id: 'm_off',
              role: 'user' as const,
              authorName: 'You',
              createdAt: 10000,
              content: 'Created offline',
              sources: [],
            },
          ],
        },
      ],
    };
    await persistActiveWorkspace(offlineEdited, logger, 'default');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(readSyncMeta('default').localDirtyOffline, true);

    // Reconnect: canonical server also got a new note while offline -> merge preserves both and clears dirty flag
    const serverPlusNote = {
      ...canonicalBatWs,
      memoryNotes: [
        {
          id: 'note_online_while_offline',
          title: 'Online Note',
          content: 'Created on .bat while .exe was offline',
          sourceReference: 'chat',
          sourceMessageIds: [],
          isPinned: true,
          isSummary: false,
          isDisabled: false,
          userApproved: true,
          createdAt: 11000,
          updatedAt: 11000,
        },
      ],
    };
    remoteState = {
      version: 1,
      mode: 'unsealed',
      updatedAt: 11000,
      payload: JSON.stringify(serverPlusNote),
    };
    let pushedPayload: unknown = null;
    setFetch((async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        pushedPayload = JSON.parse(String(init.body));
        remoteState = pushedPayload as typeof remoteState;
        return new Response(JSON.stringify({ ok: true, state: remoteState }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, state: remoteState }), { status: 200 });
    }) as typeof globalThis.fetch);

    const reconnected = await syncWorkspaceWithServer(offlineEdited, logger, 'default');
    assert.ok('workspace' in reconnected);
    assert.equal(reconnected.workspace.sessions.some((s) => s.id === 'sess_offline_edit'), true);
    assert.equal(reconnected.workspace.memoryNotes.some((n) => n.id === 'note_online_while_offline'), true);
    assert.ok(pushedPayload);
    assert.equal(readSyncMeta('default').localDirtyOffline, false);
    assert.equal(readSyncMeta('default').serverHydrated, true);
  });
});

test('sealed vault syncs updates across runtimes and unsealWorkspaceVault triggers sync and writeSyncMeta', async () => {
  const logger = new DiagnosticLogger('disabled');
  await withFakeBrowserEnv(async ({ store, setFetch }) => {
    const ws1 = createDefaultWorkspace();
    ws1.sessions[0].title = 'Vault V1';
    const ws2 = createDefaultWorkspace();
    ws2.sessions[0].title = 'Vault V2 From Bat';

    let remoteEnvelope: { version: 1; mode: 'sealed'; updatedAt: number; payload: string } | null = null;
    setFetch((async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        remoteEnvelope = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ ok: true, state: remoteEnvelope }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, state: remoteEnvelope }), { status: 200 });
    }) as typeof globalThis.fetch);

    await sealWorkspaceVault(ws1, 'Pass#123', logger, 'default');
    await new Promise((r) => setTimeout(r, 10));
    const v1Cipher = store.get('lowcon.vault.sealed.v1');
    assert.ok(v1Cipher);
    const t1 = readSyncMeta('default').lastSyncedAt;
    assert.ok(t1 > 0);

    // Simulate another runtime sealing newer ws2 onto server
    await sealWorkspaceVault(ws2, 'Pass#123', logger, 'default');
    await new Promise((r) => setTimeout(r, 10));
    const v2Cipher = store.get('lowcon.vault.sealed.v1');
    assert.ok(v2Cipher);
    assert.notEqual(v2Cipher, v1Cipher);
    const t2 = readSyncMeta('default').lastSyncedAt;

    // Reset local runtime back to older v1 vault + older t1 syncMeta
    store.set('lowcon.vault.sealed.v1', v1Cipher);
    store.set(
      'lowcon.sync.meta.v1',
      JSON.stringify({ lastSyncedAt: t1, localUpdatedAt: t1, hadStoredWorkspaceOnBoot: true }),
    );
    clearActiveVaultKey();
    remoteEnvelope = { version: 1, mode: 'sealed', updatedAt: t2 + 50, payload: v2Cipher };

    // syncSealedVaultWhenLocked pulls newer sealed vault before unlock
    const updatedLocked = await syncSealedVaultWhenLocked('default');
    assert.equal(updatedLocked, true);
    assert.equal(store.get('lowcon.vault.sealed.v1'), v2Cipher);

    // unsealWorkspaceVault decrypts latest v2, syncs, and updates syncMeta cleanly
    const unlocked = await unsealWorkspaceVault('Pass#123', logger, 'default');
    assert.equal(unlocked.ok, true);
    if (!unlocked.ok) return;
    assert.equal(unlocked.workspace.sessions[0].title, 'Vault V2 From Bat');
    assert.equal(readSyncMeta('default').serverHydrated, true);
    assert.equal(readSyncMeta('default').lastSyncedAt, t2 + 50);
  });
});

test('flushUnsealedWorkspaceOnExit uses a single shared timestamp and sendBeacon when available', async () => {
  await withFakeBrowserEnv(async ({ store, setNavigator }) => {
    const ws = createDefaultWorkspace();
    let beaconUrl = '';
    let beaconText = '';

    setNavigator({
      sendBeacon: ((url: string | URL, data?: BodyInit | null) => {
        beaconUrl = String(url);
        if (data instanceof Blob) {
          // Blob created with application/json; verify synchronous syncMeta + sendBeacon call
          beaconText = 'blob';
        } else {
          beaconText = String(data ?? '');
        }
        return true;
      }) as Navigator['sendBeacon'],
    });

    flushUnsealedWorkspaceOnExit(ws, 'default');
    assert.equal(beaconUrl, '/api/workspace/sync?account=default');
    assert.ok(beaconText.length > 0);
    const meta = readSyncMeta('default');
    assert.ok(meta.localUpdatedAt > 0);
    assert.ok(store.get('lowcon.workspace.v1'));

    // Also test string fallback (no global Blob) to assert exact ts equality between localUpdatedAt and envelope.updatedAt
    const prevBlob = Object.getOwnPropertyDescriptor(globalThis, 'Blob');
    delete (globalThis as Record<string, unknown>).Blob;
    try {
      let sentBody = '';
      setNavigator({
        sendBeacon: ((_url: string | URL, data?: BodyInit | null) => {
          sentBody = String(data ?? '');
          return true;
        }) as Navigator['sendBeacon'],
      });
      flushUnsealedWorkspaceOnExit(ws, 'default');
      const parsedEnvelope = JSON.parse(sentBody) as { updatedAt: number; mode: string };
      assert.equal(parsedEnvelope.mode, 'unsealed');
      assert.equal(parsedEnvelope.updatedAt, readSyncMeta('default').localUpdatedAt);
    } finally {
      if (prevBlob) {
        Object.defineProperty(globalThis, 'Blob', prevBlob);
      }
    }
  });
});

test('POST /api/workspace/sync accepts text/plain sendBeacon and application/json in both server.ts and desktop/server.cjs', async () => {
  const tempSyncDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-beacon-sync-'));
  const tempDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-beacon-dist-'));
  const prevSyncDir = process.env.LOWCON_SYNC_DIR;
  process.env.LOWCON_SYNC_DIR = tempSyncDir;
  fs.writeFileSync(path.join(tempDistDir, 'index.html'), '<html></html>', 'utf8');

  const desktopServer = require('../desktop/server.cjs') as {
    startDesktopServer: (
      distDir: string,
      opts?: { port?: number },
    ) => Promise<{ server: http.Server; port: number; url: string }>;
  };

  let expressServer: http.Server | null = null;
  let electronServer: http.Server | null = null;

  try {
    // 1. server.ts Express app
    const app = createApiApp();
    expressServer = http.createServer(app);
    await new Promise<void>((resolve) => expressServer!.listen(0, '127.0.0.1', resolve));
    const expressPort = (expressServer.address() as AddressInfo).port;
    const expressUrl = `http://127.0.0.1:${expressPort}`;

    const beaconEnvelope = {
      version: 1,
      mode: 'unsealed',
      updatedAt: 1700000012345,
      payload: JSON.stringify({ from: 'sendBeacon-text-plain' }),
    };
    const expResp = await fetch(`${expressUrl}/api/workspace/sync?account=default`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(beaconEnvelope),
    });
    assert.equal(expResp.status, 200);
    const expJson = (await expResp.json()) as { ok: boolean; state: { updatedAt: number } };
    assert.equal(expJson.ok, true);
    assert.equal(expJson.state.updatedAt, 1700000012345);

    // Malformed text/plain returns 400
    const badExpResp = await fetch(`${expressUrl}/api/workspace/sync?account=default`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: '{not-json',
    });
    assert.equal(badExpResp.status, 400);

    // 2. desktop/server.cjs
    const started = await desktopServer.startDesktopServer(tempDistDir, { port: 0 });
    electronServer = started.server;

    const deskTextResp = await fetch(`${started.url}/api/workspace/sync?account=default`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({
        version: 1,
        mode: 'unsealed',
        updatedAt: 1700000099999,
        payload: JSON.stringify({ from: 'desktop-beacon' }),
      }),
    });
    assert.equal(deskTextResp.status, 200);
    const deskTextJson = (await deskTextResp.json()) as {
      ok: boolean;
      state: { payload: string };
    };
    assert.equal(deskTextJson.ok, true);
    assert.equal(JSON.parse(deskTextJson.state.payload).from, 'desktop-beacon');

    // Other POST endpoints on desktop/server.cjs still enforce application/json (415)
    const strictResp = await fetch(`${started.url}/api/accounts/select`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ accountId: 'default' }),
    });
    assert.equal(strictResp.status, 415);
    assert.equal(strictResp.headers.get('x-content-type-options'), 'nosniff');

    // server.ts now matches desktop/server.cjs: sets nosniff and blocks cross-site/origin API calls
    const expressCrossSite = await fetch(`${expressUrl}/api/accounts`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(expressCrossSite.status, 403);
    assert.equal(expressCrossSite.headers.get('x-content-type-options'), 'nosniff');

    const expressCrossOrigin = await fetch(`${expressUrl}/api/workspace/sync`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({}),
    });
    assert.equal(expressCrossOrigin.status, 403);

    const expressStrictType = await fetch(`${expressUrl}/api/accounts/select`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ accountId: 'default' }),
    });
    assert.equal(expressStrictType.status, 415);
  } finally {
    if (expressServer) {
      expressServer.closeAllConnections?.();
      await new Promise<void>((resolve) => expressServer!.close(() => resolve()));
    }
    if (electronServer) {
      electronServer.closeAllConnections?.();
      await new Promise<void>((resolve) => electronServer!.close(() => resolve()));
    }
    if (prevSyncDir === undefined) {
      delete process.env.LOWCON_SYNC_DIR;
    } else {
      process.env.LOWCON_SYNC_DIR = prevSyncDir;
    }
    fs.rmSync(tempSyncDir, { recursive: true, force: true });
    fs.rmSync(tempDistDir, { recursive: true, force: true });
  }
});

test('desktop/main.cjs configures loopback-only media/audioCapture permission handlers for voice dictation', () => {
  const mainSource = fs.readFileSync(path.join(process.cwd(), 'desktop', 'main.cjs'), 'utf8');
  assert.match(mainSource, /setPermissionCheckHandler/);
  assert.match(mainSource, /setPermissionRequestHandler/);
  assert.match(mainSource, /audioCapture/);
  assert.match(mainSource, /pointerLock/);
  assert.match(mainSource, /fullscreen/);
  assert.match(mainSource, /lowcon:webapp-console/);
  assert.match(mainSource, /isLoopbackPermissionOrigin/);
  const preloadSource = fs.readFileSync(path.join(process.cwd(), 'desktop', 'preload.cjs'), 'utf8');
  assert.match(preloadSource, /onWebAppConsole/);
});

test('desktop/workspaceSync.cjs refuses empty/starter overwrite of populated workspace and writes rolling backups', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-sync-guard-'));
  try {
    const populatedWs = createDefaultWorkspace(new DiagnosticLogger('disabled'));
    populatedWs.sessions[0].messages = [
      {
        id: 'm_keep',
        role: 'user',
        authorName: 'You',
        createdAt: 1000,
        content: 'Important conversation history',
        sources: [],
      },
    ];
    const starterWs = createDefaultWorkspace(new DiagnosticLogger('disabled'));

    const firstWrite = workspaceSync.writeWorkspaceSyncState(
      {
        version: 1,
        mode: 'unsealed',
        updatedAt: 5000,
        payload: JSON.stringify(populatedWs),
      },
      tempDir,
      'default',
    );
    assert.equal(firstWrite.ok, true);

    // Simulate an old .exe build pushing an empty starter shell over the populated file
    const guardedWrite = workspaceSync.writeWorkspaceSyncState(
      {
        version: 1,
        mode: 'unsealed',
        updatedAt: 99999,
        payload: JSON.stringify(starterWs),
      },
      tempDir,
      'default',
    );
    assert.equal(guardedWrite.ok, true);
    assert.equal(guardedWrite.preservedCanonical, true);

    const diskAfterStarter = workspaceSync.readWorkspaceSyncState(tempDir, 'default');
    assert.ok(diskAfterStarter);
    const parsedAfterStarter = JSON.parse(diskAfterStarter.payload);
    assert.equal(parsedAfterStarter.sessions[0].messages.length, 1);
    assert.equal(parsedAfterStarter.sessions[0].messages[0].content, 'Important conversation history');

    // Legitimate update with populated content succeeds and snapshots a rolling backup first
    populatedWs.sessions[0].messages.push({
      id: 'm_keep_2',
      role: 'assistant',
      authorName: 'Assistant',
      createdAt: 2000,
      content: 'Reply stored safely',
      sources: [],
    });
    const secondWrite = workspaceSync.writeWorkspaceSyncState(
      {
        version: 1,
        mode: 'unsealed',
        updatedAt: 10000,
        payload: JSON.stringify(populatedWs),
      },
      tempDir,
      'default',
    );
    assert.equal(secondWrite.ok, true);
    const backupFiles = fs.readdirSync(path.join(tempDir, 'backups'));
    assert.equal(backupFiles.length, 1);
    assert.ok(backupFiles[0].startsWith('workspace-sync-default-'));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
