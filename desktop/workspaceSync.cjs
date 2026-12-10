const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SYNC_FILENAME = 'workspace-sync.json';

function resolveSyncDirectory(overrideDir) {
  const custom =
    (typeof overrideDir === 'string' && overrideDir.trim()) ||
    (typeof process.env.LOWCON_SYNC_DIR === 'string' && process.env.LOWCON_SYNC_DIR.trim());
  if (custom) {
    return path.resolve(custom);
  }
  const baseDir =
    process.platform === 'win32'
      ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
      : process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Application Support')
        : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(baseDir, 'lowcon');
}

function getWorkspaceSyncFilePath(overrideDir) {
  return path.join(resolveSyncDirectory(overrideDir), SYNC_FILENAME);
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

function readWorkspaceSyncState(overrideDir) {
  const filePath = getWorkspaceSyncFilePath(overrideDir);
  try {
    if (!fs.existsSync(filePath)) return null;
    const rawText = fs.readFileSync(filePath, 'utf8');
    if (!rawText.trim()) return null;
    return normalizeSyncEnvelope(JSON.parse(rawText));
  } catch {
    return null;
  }
}

function writeWorkspaceSyncState(envelope, overrideDir) {
  const normalized = normalizeSyncEnvelope(envelope);
  if (!normalized) {
    return { ok: false, error: 'Invalid workspace sync payload.' };
  }
  const dir = resolveSyncDirectory(overrideDir);
  const filePath = path.join(dir, SYNC_FILENAME);
  const tmpPath = path.join(dir, `${SYNC_FILENAME}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(normalized), 'utf8');
    fs.renameSync(tmpPath, filePath);
    return { ok: true, state: normalized, filePath };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error
    }
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

module.exports = {
  getWorkspaceSyncFilePath,
  normalizeSyncEnvelope,
  readWorkspaceSyncState,
  writeWorkspaceSyncState,
};
