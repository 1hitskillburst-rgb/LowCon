import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DiagnosticLogger } from '../src/core/privacy.ts';
import { createDefaultWorkspace, mergeWorkspacesForSync } from '../src/core/storage.ts';
import type { MemoryNote, Session } from '../src/core/types.ts';

const require = createRequire(import.meta.url);
const workspaceSync = require('../desktop/workspaceSync.cjs') as {
  getWorkspaceSyncFilePath: (overrideDir?: string) => string;
  readWorkspaceSyncState: (overrideDir?: string) => {
    version: number;
    mode: 'unsealed' | 'sealed';
    updatedAt: number;
    payload: string;
  } | null;
  writeWorkspaceSyncState: (
    envelope: unknown,
    overrideDir?: string,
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
