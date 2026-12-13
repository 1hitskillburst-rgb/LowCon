const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SYNC_FILENAME = 'workspace-sync.json';
const ACCOUNTS_FILENAME = 'accounts.json';
const DEFAULT_ACCOUNT_ID = 'default';
const TEST_ACCOUNT_ID = 'test';

function sanitizeAccountId(raw) {
  if (typeof raw !== 'string') return DEFAULT_ACCOUNT_ID;
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!cleaned || cleaned.length > 40) return DEFAULT_ACCOUNT_ID;
  return cleaned;
}

function isIsolatedTestRuntime() {
  return (
    process.env.LOWCON_TEST_MODE === '1' ||
    process.env.NODE_ENV === 'test' ||
    Boolean(process.env.NODE_TEST_CONTEXT)
  );
}

function resolveSyncDirectory(overrideDir) {
  const custom =
    (typeof overrideDir === 'string' && overrideDir.trim()) ||
    (typeof process.env.LOWCON_SYNC_DIR === 'string' && process.env.LOWCON_SYNC_DIR.trim());
  if (custom) {
    return path.resolve(custom);
  }
  // Never touch the user's real AppData workspace during automated test runs
  if (isIsolatedTestRuntime()) {
    return path.join(os.tmpdir(), 'lowcon-test-sync');
  }
  const baseDir =
    process.platform === 'win32'
      ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
      : process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Application Support')
        : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(baseDir, 'lowcon');
}

function getWorkspaceSyncFilePath(overrideDir, accountId = DEFAULT_ACCOUNT_ID) {
  const dir = resolveSyncDirectory(overrideDir);
  const safeId = sanitizeAccountId(accountId);
  if (safeId === DEFAULT_ACCOUNT_ID) {
    return path.join(dir, SYNC_FILENAME);
  }
  return path.join(dir, 'accounts', safeId, SYNC_FILENAME);
}

function getAccountsRegistryFilePath(overrideDir) {
  return path.join(resolveSyncDirectory(overrideDir), ACCOUNTS_FILENAME);
}

function createDefaultAccountsRegistry() {
  const now = Date.now();
  return {
    version: 1,
    activeAccountId: DEFAULT_ACCOUNT_ID,
    accounts: [
      { id: DEFAULT_ACCOUNT_ID, label: 'Personal', isTest: false, createdAt: now },
      { id: TEST_ACCOUNT_ID, label: 'Test Account', isTest: true, createdAt: now },
    ],
  };
}

function normalizeAccountsRegistry(raw) {
  const defaults = createDefaultAccountsRegistry();
  if (!raw || typeof raw !== 'object') return defaults;

  const byId = new Map();
  if (Array.isArray(raw.accounts)) {
    for (const item of raw.accounts) {
      if (!item || typeof item !== 'object') continue;
      const id = sanitizeAccountId(item.id);
      const label =
        typeof item.label === 'string' && item.label.trim()
          ? item.label.trim().slice(0, 48)
          : id === DEFAULT_ACCOUNT_ID
            ? 'Personal'
            : id === TEST_ACCOUNT_ID
              ? 'Test Account'
              : id;
      byId.set(id, {
        id,
        label,
        isTest: id === TEST_ACCOUNT_ID || item.isTest === true,
        createdAt:
          typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
            ? item.createdAt
            : defaults.accounts[0].createdAt,
      });
    }
  }
  if (!byId.has(DEFAULT_ACCOUNT_ID)) {
    byId.set(DEFAULT_ACCOUNT_ID, defaults.accounts[0]);
  }
  if (!byId.has(TEST_ACCOUNT_ID)) {
    byId.set(TEST_ACCOUNT_ID, defaults.accounts[1]);
  }
  const activeId = sanitizeAccountId(raw.activeAccountId);
  return {
    version: 1,
    activeAccountId: byId.has(activeId) ? activeId : DEFAULT_ACCOUNT_ID,
    accounts: [...byId.values()],
  };
}

let atomicWriteSeq = 0;

function writeJsonAtomic(filePath, value) {
  const dir = path.dirname(filePath);
  atomicWriteSeq = (atomicWriteSeq + 1) % 1_000_000;
  const tmpPath = path.join(
    dir,
    `${path.basename(filePath)}.${process.pid}.${Date.now()}.${atomicWriteSeq}.tmp`,
  );
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(value), 'utf8');
    fs.renameSync(tmpPath, filePath);
    return { ok: true, filePath };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error
    }
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function readAccountsRegistry(overrideDir) {
  const filePath = getAccountsRegistryFilePath(overrideDir);
  try {
    if (!fs.existsSync(filePath)) {
      return createDefaultAccountsRegistry();
    }
    const rawText = fs.readFileSync(filePath, 'utf8');
    if (!rawText.trim()) return createDefaultAccountsRegistry();
    return normalizeAccountsRegistry(JSON.parse(rawText));
  } catch {
    return createDefaultAccountsRegistry();
  }
}

function saveAccountsRegistry(registry, overrideDir) {
  const normalized = normalizeAccountsRegistry(registry);
  const res = writeJsonAtomic(getAccountsRegistryFilePath(overrideDir), normalized);
  return res.ok ? { ok: true, ...normalized } : res;
}

function selectActiveAccount(accountId, overrideDir) {
  const safeId = sanitizeAccountId(accountId);
  const registry = readAccountsRegistry(overrideDir);
  if (!registry.accounts.some((a) => a.id === safeId)) {
    return { ok: false, error: `Unknown account '${safeId}'.` };
  }
  return saveAccountsRegistry({ ...registry, activeAccountId: safeId }, overrideDir);
}

function createWorkspaceAccount({ label, isTest = false }, overrideDir) {
  const cleanLabel = typeof label === 'string' ? label.trim().slice(0, 48) : '';
  if (!cleanLabel) {
    return { ok: false, error: 'Account name cannot be empty.' };
  }
  const registry = readAccountsRegistry(overrideDir);
  const slugBase = cleanLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24) || 'account';
  let candidateId = slugBase;
  let counter = 2;
  while (
    candidateId === DEFAULT_ACCOUNT_ID ||
    candidateId === TEST_ACCOUNT_ID ||
    registry.accounts.some((a) => a.id === candidateId)
  ) {
    candidateId = `${slugBase.slice(0, 20)}_${counter++}`;
  }
  const newAccount = {
    id: candidateId,
    label: cleanLabel,
    isTest: Boolean(isTest),
    createdAt: Date.now(),
  };
  const next = {
    ...registry,
    activeAccountId: candidateId,
    accounts: [...registry.accounts, newAccount],
  };
  const saved = saveAccountsRegistry(next, overrideDir);
  if (!saved.ok) return saved;
  return { ok: true, account: newAccount, ...next };
}

function resetAccountSyncState(accountId, overrideDir) {
  const safeId = sanitizeAccountId(accountId);
  if (safeId === DEFAULT_ACCOUNT_ID) {
    return { ok: false, error: 'Personal default account cannot be wiped via test reset.' };
  }
  const filePath = getWorkspaceSyncFilePath(overrideDir, safeId);
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    return { ok: true, accountId: safeId };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

const STARTER_NOTE_IDS = new Set([
  'note_rule_history',
  'note_deterministic_packing',
  'mem_budget_invariant',
  'mem_loopback_rule',
  'mem_gguf_tip',
]);

function summarizeUnsealedPayload(payload) {
  if (typeof payload !== 'string' || !payload.trim()) return null;
  try {
    const parsed = JSON.parse(payload);
    if (!parsed || typeof parsed !== 'object') return null;
    const sessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];
    let messageCount = 0;
    let hasTaskGoal = false;
    for (const s of sessions) {
      if (s && Array.isArray(s.messages)) messageCount += s.messages.length;
      if (s && typeof s.taskGoal === 'string' && s.taskGoal.trim()) hasTaskGoal = true;
    }
    const notes = Array.isArray(parsed.memoryNotes) ? parsed.memoryNotes : [];
    const nonStarterNoteCount = notes.filter((n) => n && !STARTER_NOTE_IDS.has(n.id)).length;
    const fileCount = Array.isArray(parsed.workspaceFiles) ? parsed.workspaceFiles.length : 0;
    const lifetimeTokens = Number(parsed.tokenUsage?.totalLifetimeTokens || 0) || 0;
    return {
      sessionCount: sessions.length,
      messageCount,
      hasTaskGoal,
      nonStarterNoteCount,
      fileCount,
      lifetimeTokens,
      isStarterOnly:
        messageCount === 0 &&
        !hasTaskGoal &&
        nonStarterNoteCount === 0 &&
        fileCount === 0 &&
        lifetimeTokens === 0,
    };
  } catch {
    return null;
  }
}

function writeWorkspaceBackupSnapshot(existing, overrideDir, accountId) {
  try {
    const backupDir = path.join(resolveSyncDirectory(overrideDir), 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const safeId = sanitizeAccountId(accountId);
    const prefix = `workspace-sync-${safeId}-`;
    const existingBackups = fs
      .readdirSync(backupDir)
      .filter((name) => name.startsWith(prefix) && name.endsWith('.bak.json'))
      .sort();
    const latestName = existingBackups[existingBackups.length - 1];
    if (latestName) {
      try {
        const latestContent = fs.readFileSync(path.join(backupDir, latestName), 'utf8');
        if (latestContent === JSON.stringify(existing)) {
          return;
        }
      } catch {
        // Proceed with new backup write
      }
    }
    const stamp = Date.now();
    const backupPath = path.join(backupDir, `${prefix}${stamp}.bak.json`);
    writeJsonAtomic(backupPath, existing);
    const updatedList = fs
      .readdirSync(backupDir)
      .filter((name) => name.startsWith(prefix) && name.endsWith('.bak.json'))
      .sort();
    while (updatedList.length > 10) {
      const oldest = updatedList.shift();
      if (oldest) {
        try {
          fs.unlinkSync(path.join(backupDir, oldest));
        } catch {
          // Ignore rotation cleanup errors
        }
      }
    }
  } catch {
    // Non-fatal backup helper
  }
}

function normalizeSyncEnvelope(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const mode = raw.mode === 'sealed' ? 'sealed' : raw.mode === 'unsealed' ? 'unsealed' : null;
  if (!mode || typeof raw.payload !== 'string' || !raw.payload) return null;
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
      ? raw.updatedAt
      : Date.now();
  return {
    version: 1,
    mode,
    updatedAt,
    payload: raw.payload,
  };
}

function readWorkspaceSyncState(overrideDir, accountId = DEFAULT_ACCOUNT_ID) {
  const filePath = getWorkspaceSyncFilePath(overrideDir, accountId);
  try {
    if (!fs.existsSync(filePath)) return null;
    const rawText = fs.readFileSync(filePath, 'utf8');
    if (!rawText.trim()) return null;
    return normalizeSyncEnvelope(JSON.parse(rawText));
  } catch {
    return null;
  }
}

function writeWorkspaceSyncState(envelope, overrideDir, accountId = DEFAULT_ACCOUNT_ID) {
  const normalized = normalizeSyncEnvelope(envelope);
  if (!normalized) {
    return { ok: false, error: 'Invalid workspace sync payload.' };
  }
  const existing = readWorkspaceSyncState(overrideDir, accountId);
  if (existing && existing.payload !== normalized.payload) {
    const existingSummary =
      existing.mode === 'unsealed' ? summarizeUnsealedPayload(existing.payload) : null;
    const incomingSummary =
      normalized.mode === 'unsealed' ? summarizeUnsealedPayload(normalized.payload) : null;

    // Never let an empty/starter localStorage shell (e.g. from an older .exe build) overwrite populated user data
    if (
      existingSummary &&
      !existingSummary.isStarterOnly &&
      incomingSummary &&
      incomingSummary.isStarterOnly &&
      envelope.allowEmptyOverwrite !== true
    ) {
      return {
        ok: true,
        state: existing,
        filePath: getWorkspaceSyncFilePath(overrideDir, accountId),
        preservedCanonical: true,
      };
    }

    if (existing.mode === 'sealed' || (existingSummary && !existingSummary.isStarterOnly)) {
      writeWorkspaceBackupSnapshot(existing, overrideDir, accountId);
    }
  }
  if (existing && existing.updatedAt === normalized.updatedAt && existing.payload !== normalized.payload) {
    normalized.updatedAt = existing.updatedAt + 1;
  }
  const filePath = getWorkspaceSyncFilePath(overrideDir, accountId);
  const res = writeJsonAtomic(filePath, normalized);
  if (!res.ok) return res;
  return { ok: true, state: normalized, filePath };
}

module.exports = {
  DEFAULT_ACCOUNT_ID,
  TEST_ACCOUNT_ID,
  sanitizeAccountId,
  getWorkspaceSyncFilePath,
  getAccountsRegistryFilePath,
  readAccountsRegistry,
  selectActiveAccount,
  createWorkspaceAccount,
  resetAccountSyncState,
  normalizeSyncEnvelope,
  readWorkspaceSyncState,
  writeWorkspaceSyncState,
};
