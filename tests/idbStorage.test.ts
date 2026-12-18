import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteIdbItem,
  getIdbItem,
  resetIdbConnectionForTests,
  setIdbItem,
} from '../src/core/idbStorage.ts';
import { DiagnosticLogger } from '../src/core/privacy.ts';
import {
  createDefaultWorkspace,
  getAccountStorageKeys,
  hydrateWorkspaceFromIdb,
  persistActiveWorkspace,
  resetAndWipeVault,
} from '../src/core/storage.ts';

function installFakeIndexedDb() {
  const store = new Map<string, string>();
  const makeRequest = <T>(executor: () => T) => {
    const req: Record<string, unknown> = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
      onblocked: null,
    };
    queueMicrotask(() => {
      try {
        req.result = executor();
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      } catch (err) {
        req.error = err;
        if (typeof req.onerror === 'function') (req.onerror as () => void)();
      }
    });
    return req;
  };

  const fakeDb = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => ({}),
    close: () => {},
    onclose: null,
    onversionchange: null,
    transaction: () => {
      const tx: Record<string, unknown> = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: () => ({
          get: (key: string) =>
            makeRequest(() => (store.has(key) ? store.get(key) : undefined)),
          put: (value: string, key: string) =>
            makeRequest(() => {
              store.set(key, value);
              queueMicrotask(() => {
                if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
              });
              return key;
            }),
          delete: (key: string) =>
            makeRequest(() => {
              store.delete(key);
              queueMicrotask(() => {
                if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
              });
              return undefined;
            }),
        }),
      };
      return tx;
    },
  };

  const fakeIdb = {
    open: () => makeRequest(() => fakeDb),
  };

  const prevIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: fakeIdb,
  });
  resetIdbConnectionForTests();

  return {
    store,
    restore() {
      resetIdbConnectionForTests();
      if (prevIdb) {
        Object.defineProperty(globalThis, 'indexedDB', prevIdb);
      } else {
        delete (globalThis as Record<string, unknown>).indexedDB;
      }
    },
  };
}

function installFakeLocalStorage(options?: { throwOnKey?: string }) {
  const data = new Map<string, string>();
  const prevLs = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (options?.throwOnKey && k === options.throwOnKey) {
          throw new Error('QuotaExceededError');
        }
        data.set(k, v);
      },
      removeItem: (k: string) => {
        data.delete(k);
      },
    },
  });
  return {
    data,
    restore() {
      if (prevLs) {
        Object.defineProperty(globalThis, 'localStorage', prevLs);
      } else {
        delete (globalThis as Record<string, unknown>).localStorage;
      }
    },
  };
}

test('idbStorage handles unavailable indexedDB gracefully and supports round-trip KV', async () => {
  resetIdbConnectionForTests();
  assert.equal(await getIdbItem('missing'), null);
  assert.equal(await setIdbItem('k', 'v'), false);

  const idb = installFakeIndexedDb();
  try {
    assert.equal(await setIdbItem('alpha', 'beta'), true);
    assert.equal(await getIdbItem('alpha'), 'beta');
    assert.equal(await deleteIdbItem('alpha'), true);
    assert.equal(await getIdbItem('alpha'), null);
  } finally {
    idb.restore();
  }
});

test('persistActiveWorkspace overflows to IndexedDB on localStorage quota error and hydrates back cleanly', async () => {
  const accountId = 'idbtest';
  const keys = getAccountStorageKeys(accountId);
  const logger = new DiagnosticLogger('disabled');
  const idb = installFakeIndexedDb();
  const ls = installFakeLocalStorage({ throwOnKey: keys.workspace });

  try {
    ls.data.set(keys.workspace, '{"stale":true}');
    const ws = createDefaultWorkspace();
    ws.sessions[0].title = 'Large Overflow Session';
    ws.sessions[0].messages = [
      {
        id: 'm1',
        role: 'user',
        authorName: 'You',
        createdAt: Date.now(),
        content: 'Saved in IndexedDB',
        sources: [],
      },
    ];

    const saveRes = await persistActiveWorkspace(ws, logger, accountId);
    assert.equal(saveRes.ok, true);
    // Stale localStorage copy must be cleared so boot hydrates the fresh IDB copy
    assert.equal(ls.data.get(keys.workspace), undefined);
    assert.ok(idb.store.has(keys.workspace));

    const hydrated = await hydrateWorkspaceFromIdb(logger, accountId);
    assert.equal(hydrated.hydrated, true);
    if (!hydrated.hydrated) return;
    assert.equal(hydrated.workspace.sessions[0].title, 'Large Overflow Session');
    assert.equal(hydrated.workspace.sessions[0].messages[0].content, 'Saved in IndexedDB');

    // Vault record in IDB blocks unsealed hydration
    await setIdbItem(keys.vault, 'sealed-ciphertext');
    const blocked = await hydrateWorkspaceFromIdb(logger, accountId);
    assert.equal(blocked.hydrated, false);

    // resetAndWipeVault clears both workspace and vault from IDB
    resetAndWipeVault(logger, accountId);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(idb.store.has(keys.vault), false);
  } finally {
    ls.restore();
    idb.restore();
  }
});
