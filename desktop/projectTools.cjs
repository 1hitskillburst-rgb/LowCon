const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const MAX_READ_LINES = 120;
const HARD_MAX_READ_LINES = 300;
const MAX_LIST_ENTRIES = 250;
const MAX_SEARCH_MATCHES = 50;
const MAX_SEARCH_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SINGLE_FILE_SEARCH_BYTES = 10 * 1024 * 1024;
const MAX_WRITE_BYTES = 512 * 1024;
const MAX_CHECK_CAPTURE_BYTES = 128 * 1024;
const MAX_CHECK_RETURN_CHARS = 3600;
const HARD_MAX_CHECK_RETURN_CHARS = 12_000;
const DEFAULT_CHECK_TIMEOUT_MS = 30_000;
const MAX_CHECK_TIMEOUT_MS = 60_000;
const MAX_SNAPSHOTS_PER_ROOT = 40;
const MAX_SNAPSHOT_BYTES_PER_ROOT = 4 * 1024 * 1024;
const projectMutationSnapshots = new Map();
let projectSnapshotSeq = 0;

function captureFileSnapshotEntry(absPath, relPath) {
  try {
    if (!fs.existsSync(absPath)) {
      return { relPath, existed: false, contentBuffer: null, skippedLarge: false };
    }
    const stat = fs.lstatSync(absPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return null;
    }
    if (stat.size > MAX_WRITE_BYTES) {
      return { relPath, existed: true, contentBuffer: null, skippedLarge: true };
    }
    return {
      relPath,
      existed: true,
      contentBuffer: fs.readFileSync(absPath),
      skippedLarge: false,
    };
  } catch {
    return null;
  }
}

function recordProjectMutationSnapshot(realRoot, tool, primaryPath, rawFiles) {
  const previousFiles = (Array.isArray(rawFiles) ? rawFiles : []).filter(
    (entry) => entry && !entry.skippedLarge,
  );
  if (previousFiles.length === 0) return;

  const list = projectMutationSnapshots.get(realRoot) || [];
  let entryBytes = 0;
  for (const f of previousFiles) {
    entryBytes += f.contentBuffer ? f.contentBuffer.length : 0;
  }
  list.push({
    id: `snap_${++projectSnapshotSeq}`,
    root: realRoot,
    timestamp: Date.now(),
    tool,
    primaryPath,
    bytes: entryBytes,
    previousFiles,
  });

  let totalBytes = list.reduce((sum, item) => sum + (item.bytes || 0), 0);
  while (list.length > MAX_SNAPSHOTS_PER_ROOT || (list.length > 1 && totalBytes > MAX_SNAPSHOT_BYTES_PER_ROOT)) {
    const removed = list.shift();
    totalBytes -= removed ? removed.bytes || 0 : 0;
  }
  projectMutationSnapshots.set(realRoot, list);
}

const IGNORED_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  'dist',
  'release',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  'build',
  'out',
]);

function normalizeSlashes(p) {
  return String(p || '').replace(/\\/g, '/');
}

function canonicalizeRealPath(targetPath) {
  return typeof fs.realpathSync.native === 'function'
    ? fs.realpathSync.native(targetPath)
    : fs.realpathSync(targetPath);
}

function isInsideRoot(realRoot, targetPath) {
  const a = process.platform === 'win32' ? String(realRoot || '').toLowerCase() : realRoot;
  const b = process.platform === 'win32' ? String(targetPath || '').toLowerCase() : targetPath;
  const rel = path.relative(a, b);
  if (!rel) return true;
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function validateProjectRoot(rawRoot) {
  if (typeof rawRoot !== 'string' || !rawRoot.trim()) {
    return { ok: false, error: 'Project folder path is required.' };
  }
  const trimmed = rawRoot.trim();
  if (trimmed.includes('\0')) {
    return { ok: false, error: 'Project folder path contains invalid null byte.' };
  }
  const resolved = path.resolve(trimmed);
  if (path.parse(resolved).root === resolved) {
    return {
      ok: false,
      error: `Refusing to scope an entire drive or filesystem root ('${resolved}'). Choose a specific project subfolder.`,
    };
  }
  if (!fs.existsSync(resolved)) {
    return { ok: false, error: `Project folder does not exist: ${resolved}` };
  }
  let realRoot;
  try {
    realRoot = canonicalizeRealPath(resolved);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to resolve project folder: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  let stat;
  try {
    stat = fs.statSync(realRoot);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to inspect project folder: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!stat.isDirectory()) {
    return { ok: false, error: `Selected path is not a directory: ${resolved}` };
  }
  return { ok: true, root: realRoot };
}

function resolveScopedPath(realRoot, rawRelativePath, options = {}) {
  const forWrite = options.forWrite === true;
  const allowRootSelf = options.allowRootSelf === true;
  const input = typeof rawRelativePath === 'string' ? rawRelativePath.trim() : '';

  if (!input) {
    if (allowRootSelf) {
      return { ok: true, targetPath: realRoot, relPath: '.' };
    }
    return { ok: false, error: 'A relative file path within the project folder is required.' };
  }
  if (input.includes('\0')) {
    return { ok: false, error: 'File path contains invalid null byte.' };
  }

  let candidate;
  const isWindowsDrive = /^[a-zA-Z]:[\\/]/.test(input);
  const sensitiveAbsPrefix =
    /^\/(?:etc|proc|sys|dev|var|usr|bin|sbin|root|home|Users|tmp|Windows|Program Files)(?:\/|$)/i;
  if (path.isAbsolute(input)) {
    const directAbs = path.resolve(input);
    if (isInsideRoot(realRoot, directAbs)) {
      candidate = directAbs;
    } else if ((input === '/' || input === '\\') && allowRootSelf) {
      candidate = realRoot;
    } else if (
      !isWindowsDrive &&
      !input.includes('..') &&
      !sensitiveAbsPrefix.test(input.replace(/\\/g, '/'))
    ) {
      // Models frequently prefix project-relative paths with a leading "/" (e.g. "/src/App.tsx")
      const stripped = input.replace(/^[/\\]+/, '');
      const relCandidate = stripped ? path.resolve(realRoot, stripped) : realRoot;
      if (isInsideRoot(realRoot, relCandidate) && (forWrite || fs.existsSync(relCandidate))) {
        candidate = relCandidate;
      } else {
        candidate = directAbs;
      }
    } else {
      candidate = directAbs;
    }
  } else {
    candidate = path.resolve(realRoot, input);
  }

  if (!isInsideRoot(realRoot, candidate)) {
    return {
      ok: false,
      error: `Access denied: '${input}' escapes the configured project folder boundary.`,
    };
  }

  if (!forWrite) {
    if (!fs.existsSync(candidate)) {
      return {
        ok: false,
        error: `Path not found inside project folder: '${normalizeSlashes(path.relative(realRoot, candidate)) || '.'}'.`,
      };
    }
    let realTarget;
    try {
      realTarget = canonicalizeRealPath(candidate);
    } catch (err) {
      return {
        ok: false,
        error: `Cannot read path '${input}': ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    if (!isInsideRoot(realRoot, realTarget)) {
      return {
        ok: false,
        error: `Access denied: '${input}' resolves outside the project folder via symlink.`,
      };
    }
    const rel = normalizeSlashes(path.relative(realRoot, realTarget)) || '.';
    return { ok: true, targetPath: realTarget, relPath: rel };
  }

  // Write validation: ensure existing target (if symlink) AND nearest existing ancestor stay inside realRoot
  if (candidate === realRoot) {
    return { ok: false, error: 'Cannot overwrite the project root directory itself.' };
  }
  if (fs.existsSync(candidate)) {
    let realTarget;
    try {
      realTarget = canonicalizeRealPath(candidate);
    } catch (err) {
      return {
        ok: false,
        error: `Cannot inspect target '${input}': ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    if (!isInsideRoot(realRoot, realTarget)) {
      return {
        ok: false,
        error: `Access denied: '${input}' resolves outside the project folder via symlink.`,
      };
    }
    const stat = fs.statSync(realTarget);
    if (stat.isDirectory()) {
      return { ok: false, error: `Cannot write file over directory '${input}'.` };
    }
  } else {
    let probe = path.dirname(candidate);
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
    if (!fs.existsSync(probe)) {
      return { ok: false, error: `Parent directory cannot be resolved for '${input}'.` };
    }
    const realAncestor = canonicalizeRealPath(probe);
    if (!isInsideRoot(realRoot, realAncestor)) {
      return {
        ok: false,
        error: `Access denied: ancestor directory for '${input}' resolves outside the project folder.`,
      };
    }
  }

  const relPath = normalizeSlashes(path.relative(realRoot, candidate));
  return { ok: true, targetPath: candidate, relPath };
}

function listProjectFiles({ rootDir, subdir = '', maxEntries = MAX_LIST_ENTRIES, maxDepth = 4 }) {
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const targetCheck = resolveScopedPath(rootCheck.root, subdir, { allowRootSelf: true });
  if (!targetCheck.ok) return targetCheck;

  let startStat;
  try {
    startStat = fs.statSync(targetCheck.targetPath);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to inspect directory '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!startStat.isDirectory()) {
    return { ok: false, error: `'${targetCheck.relPath}' is not a directory.` };
  }

  const limit = Math.max(1, Math.min(500, Math.floor(Number(maxEntries) || MAX_LIST_ENTRIES)));
  const depthCap = Math.max(1, Math.min(8, Math.floor(Number(maxDepth) || 4)));
  const entries = [];
  let truncated = false;

  const walk = (dirPath, depth) => {
    if (entries.length >= limit) {
      truncated = true;
      return;
    }
    let dirItems;
    try {
      dirItems = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    dirItems.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const item of dirItems) {
      if (entries.length >= limit) {
        truncated = true;
        return;
      }
      if (item.isDirectory() && IGNORED_DIR_NAMES.has(item.name)) {
        continue;
      }
      const absItem = path.join(dirPath, item.name);
      let realItem;
      try {
        realItem = canonicalizeRealPath(absItem);
      } catch {
        continue;
      }
      if (!isInsideRoot(rootCheck.root, realItem)) {
        continue;
      }
      const rel = normalizeSlashes(path.relative(rootCheck.root, absItem));
      if (item.isDirectory()) {
        entries.push({ path: rel, type: 'dir' });
        if (depth < depthCap) {
          walk(absItem, depth + 1);
        }
      } else if (item.isFile()) {
        let sizeBytes = 0;
        try {
          sizeBytes = fs.statSync(realItem).size;
        } catch {
          sizeBytes = 0;
        }
        entries.push({ path: rel, type: 'file', sizeBytes });
      }
    }
  };

  walk(targetCheck.targetPath, 1);

  return {
    ok: true,
    root: rootCheck.root,
    subdir: targetCheck.relPath,
    entries,
    truncated,
  };
}

function readProjectFileLines({
  rootDir,
  filePath,
  startLine = 1,
  endLine,
  maxLines = MAX_READ_LINES,
}) {
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const targetCheck = resolveScopedPath(rootCheck.root, filePath);
  if (!targetCheck.ok) return targetCheck;

  let stat;
  try {
    stat = fs.statSync(targetCheck.targetPath);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to inspect '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!stat.isFile()) {
    return { ok: false, error: `'${targetCheck.relPath}' is not a regular file.` };
  }
  if (stat.size > 2 * 1024 * 1024) {
    return {
      ok: false,
      error: `File '${targetCheck.relPath}' exceeds 2 MB text inspection limit (${stat.size} bytes).`,
    };
  }

  let rawBuffer;
  try {
    rawBuffer = fs.readFileSync(targetCheck.targetPath);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to read '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (rawBuffer.includes(0)) {
    return { ok: false, error: `File '${targetCheck.relPath}' appears to be binary.` };
  }

  const text = rawBuffer.toString('utf8');
  const allLines = text === '' ? [] : text.split(/\r?\n/);
  const totalLines = allLines.length;

  if (totalLines === 0) {
    return {
      ok: true,
      path: targetCheck.relPath,
      startLine: 1,
      endLine: 0,
      totalLines: 0,
      hasMore: false,
      capped: false,
      content: '(empty file)',
    };
  }

  const boundedMaxLines = Math.max(
    1,
    Math.min(HARD_MAX_READ_LINES, Math.floor(Number(maxLines) || MAX_READ_LINES)),
  );
  const parsedStart = Math.max(1, Math.floor(Number(startLine) || 1));
  if (parsedStart > totalLines) {
    return {
      ok: false,
      error: `start_line (${parsedStart}) exceeds '${targetCheck.relPath}' length (${totalLines} lines).`,
    };
  }

  const requestedEnd =
    endLine !== undefined && endLine !== null
      ? Math.max(parsedStart, Math.floor(Number(endLine) || parsedStart))
      : parsedStart + boundedMaxLines - 1;
  const maxAllowedEnd = parsedStart + boundedMaxLines - 1;
  const capped = requestedEnd > maxAllowedEnd;
  const clampedEnd = Math.min(totalLines, requestedEnd, maxAllowedEnd);

  const numberCheck = [];
  for (let i = parsedStart; i <= clampedEnd; i++) {
    numberCheck.push(`${i}: ${allLines[i - 1]}`);
  }

  return {
    ok: true,
    path: targetCheck.relPath,
    startLine: parsedStart,
    endLine: clampedEnd,
    totalLines,
    hasMore: clampedEnd < totalLines,
    capped,
    content: numberCheck.join('\n'),
  };
}

function readProjectFileFull({ rootDir, filePath }) {
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const targetCheck = resolveScopedPath(rootCheck.root, filePath);
  if (!targetCheck.ok) return targetCheck;

  let stat;
  try {
    stat = fs.statSync(targetCheck.targetPath);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to inspect '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!stat.isFile()) {
    return { ok: false, error: `'${targetCheck.relPath}' is not a regular file.` };
  }
  if (stat.size > 256 * 1024) {
    return {
      ok: false,
      error: `File '${targetCheck.relPath}' exceeds 256 KB preview limit (${stat.size} bytes). Use read_file_lines for bounded ranges.`,
    };
  }
  let buf;
  try {
    buf = fs.readFileSync(targetCheck.targetPath);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to read '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (buf.includes(0)) {
    return { ok: false, error: `File '${targetCheck.relPath}' appears to be binary.` };
  }
  const content = buf.toString('utf8');
  const lines = content === '' ? 0 : content.split(/\r?\n/).length;
  return {
    ok: true,
    path: targetCheck.relPath,
    content,
    lines,
    sizeBytes: stat.size,
  };
}

function matchesGlobSimple(filename, pattern) {
  if (!pattern || !pattern.trim()) return true;
  const escaped = pattern
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  try {
    return new RegExp(`^${escaped}$`, 'i').test(path.basename(filename));
  } catch {
    return true;
  }
}

function matchesFindGlob(relPath, rawPattern) {
  const pat = typeof rawPattern === 'string' ? rawPattern.trim().replace(/\\/g, '/') : '';
  if (!pat) return true;
  const relNorm = normalizeSlashes(relPath);
  const base = path.basename(relNorm);

  // Plain substring query without glob wildcards or slash: match basename or relative path
  if (!/[*?/]/.test(pat)) {
    const low = pat.toLowerCase();
    return base.toLowerCase().includes(low) || relNorm.toLowerCase().includes(low);
  }

  // Strip leading "./" or "**/" for basename-only globs
  const cleaned = pat.replace(/^\.\//, '');
  if (!cleaned.includes('/')) {
    return matchesGlobSimple(relNorm, cleaned);
  }

  let regexSrc = '^';
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '*') {
      if (cleaned[i + 1] === '*') {
        if (cleaned[i + 2] === '/') {
          regexSrc += '(?:.+/)?';
          i += 2;
        } else {
          regexSrc += '.*';
          i += 1;
        }
      } else {
        regexSrc += '[^/]*';
      }
    } else if (ch === '?') {
      regexSrc += '[^/]';
    } else {
      regexSrc += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  regexSrc += '$';
  try {
    return new RegExp(regexSrc, 'i').test(relNorm);
  } catch {
    return false;
  }
}

function findFilesInProject({
  rootDir,
  pattern = '',
  subdir = '',
  maxResults = 120,
  includeDirs = false,
}) {
  const rawPat = typeof pattern === 'string' ? pattern.trim() : '';
  if (!rawPat) {
    return { ok: false, error: 'find_files requires a non-empty "pattern" string.' };
  }
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const targetCheck = resolveScopedPath(rootCheck.root, subdir, { allowRootSelf: true });
  if (!targetCheck.ok) return targetCheck;

  let startStat;
  try {
    startStat = fs.statSync(targetCheck.targetPath);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to inspect directory '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!startStat.isDirectory()) {
    return { ok: false, error: `'${targetCheck.relPath}' is not a directory.` };
  }

  const limit = Math.max(1, Math.min(300, Math.floor(Number(maxResults) || 120)));
  const entries = [];
  let truncated = false;

  const walk = (dirPath) => {
    if (entries.length >= limit) {
      truncated = true;
      return;
    }
    let items;
    try {
      items = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    items.sort((a, b) => a.name.localeCompare(b.name));

    for (const item of items) {
      if (entries.length >= limit) {
        truncated = true;
        return;
      }
      if (item.isDirectory() && IGNORED_DIR_NAMES.has(item.name)) {
        continue;
      }
      const absItem = path.join(dirPath, item.name);
      let realItem;
      try {
        realItem = canonicalizeRealPath(absItem);
      } catch {
        continue;
      }
      if (!isInsideRoot(rootCheck.root, realItem)) {
        continue;
      }
      const rel = normalizeSlashes(path.relative(rootCheck.root, absItem));
      if (item.isDirectory()) {
        if (includeDirs && matchesFindGlob(rel, rawPat)) {
          entries.push({ path: rel, type: 'dir' });
          if (entries.length >= limit) {
            truncated = true;
            return;
          }
        }
        walk(absItem);
      } else if (item.isFile() && matchesFindGlob(rel, rawPat)) {
        let sizeBytes = 0;
        try {
          sizeBytes = fs.statSync(realItem).size;
        } catch {
          sizeBytes = 0;
        }
        entries.push({ path: rel, type: 'file', sizeBytes });
      }
    }
  };

  walk(targetCheck.targetPath);

  return {
    ok: true,
    pattern: rawPat,
    subdir: targetCheck.relPath,
    count: entries.length,
    entries,
    truncated,
  };
}

function readProjectFilesBatch({ rootDir, files, maxLinesPerFile = 80 }) {
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;
  if (!Array.isArray(files) || files.length === 0) {
    return { ok: false, error: 'read_files_batch requires a non-empty "files" array.' };
  }

  const MAX_BATCH_FILES = 8;
  const boundedPerFileCap = Math.max(
    10,
    Math.min(MAX_READ_LINES, Math.floor(Number(maxLinesPerFile) || 80)),
  );
  const results = [];
  let succeeded = 0;

  for (const rawItem of files.slice(0, MAX_BATCH_FILES)) {
    const filePath =
      typeof rawItem === 'string'
        ? rawItem.trim()
        : rawItem && typeof rawItem === 'object' && typeof rawItem.path === 'string'
          ? rawItem.path.trim()
          : '';
    if (!filePath) {
      results.push({ ok: false, path: '', error: 'Missing file path in batch item.' });
      continue;
    }
    const startLine =
      rawItem && typeof rawItem === 'object' && typeof rawItem.startLine === 'number'
        ? rawItem.startLine
        : rawItem && typeof rawItem === 'object' && typeof rawItem.start_line === 'number'
          ? rawItem.start_line
          : 1;
    const endLine =
      rawItem && typeof rawItem === 'object' && typeof rawItem.endLine === 'number'
        ? rawItem.endLine
        : rawItem && typeof rawItem === 'object' && typeof rawItem.end_line === 'number'
          ? rawItem.end_line
          : undefined;

    const readRes = readProjectFileLines({
      rootDir: rootCheck.root,
      filePath,
      startLine,
      endLine,
      maxLines: boundedPerFileCap,
    });
    if (readRes.ok) {
      succeeded += 1;
    }
    results.push({ path: filePath, ...readRes });
  }

  return {
    ok: true,
    count: results.length,
    succeeded,
    truncatedBatch: files.length > MAX_BATCH_FILES,
    results,
  };
}

function runScopedGitCommand(rootDir, args) {
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const topProbe = spawnSync('git', ['-C', rootCheck.root, 'rev-parse', '--show-toplevel'], {
    cwd: rootCheck.root,
    encoding: 'utf8',
    shell: false,
    timeout: 5000,
    windowsHide: true,
  });
  if (topProbe.error) {
    return {
      ok: false,
      error: `Git is unavailable: ${topProbe.error.message}`,
    };
  }
  if (topProbe.status !== 0) {
    return {
      ok: false,
      error:
        (topProbe.stderr || '').trim() ||
        'The opened project folder is not a Git repository.',
    };
  }

  const rawTop = (topProbe.stdout || '').trim();
  let realTop = '';
  try {
    realTop = canonicalizeRealPath(rawTop);
  } catch {
    return { ok: false, error: 'Unable to resolve Git repository root.' };
  }
  if (!isInsideRoot(rootCheck.root, realTop)) {
    return {
      ok: false,
      error:
        'Access denied: Git repository root sits outside the scoped project folder.',
    };
  }

  const run = spawnSync('git', ['-C', rootCheck.root, ...args], {
    cwd: rootCheck.root,
    encoding: 'utf8',
    shell: false,
    timeout: 8000,
    maxBuffer: 512 * 1024,
    windowsHide: true,
  });
  if (run.error) {
    return {
      ok: false,
      error: `Git command failed: ${run.error.message}`,
    };
  }
  if (run.status !== 0) {
    return {
      ok: false,
      error: (run.stderr || run.stdout || `git exited with code ${run.status}`).trim(),
    };
  }
  return {
    ok: true,
    root: rootCheck.root,
    stdout: run.stdout || '',
  };
}

function getProjectGitStatus({ rootDir, subdir = '' }) {
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  let pathArgs = [];
  let relScope = '.';
  if (typeof subdir === 'string' && subdir.trim()) {
    const subCheck = resolveScopedPath(rootCheck.root, subdir, { allowRootSelf: true });
    if (!subCheck.ok) return subCheck;
    relScope = subCheck.relPath;
    if (relScope !== '.') {
      pathArgs = ['--', relScope];
    }
  }

  const gitRes = runScopedGitCommand(rootCheck.root, [
    'status',
    '--porcelain=v1',
    '-b',
    ...pathArgs,
  ]);
  if (!gitRes.ok) return gitRes;

  const lines = gitRes.stdout.split(/\r?\n/).filter(Boolean);
  let branch = '';
  const changes = [];
  for (const line of lines) {
    if (line.startsWith('## ')) {
      branch = line.slice(3).trim();
      continue;
    }
    if (line.length >= 4) {
      const code = line.slice(0, 2);
      const itemPath = line.slice(3).trim();
      changes.push({ status: code.trim() || code, path: itemPath });
    }
  }

  const MAX_CHANGES = 150;
  const truncated = changes.length > MAX_CHANGES;
  const bounded = changes.slice(0, MAX_CHANGES);

  return {
    ok: true,
    branch: branch || 'unknown',
    scope: relScope,
    clean: changes.length === 0,
    count: changes.length,
    changes: bounded,
    truncated,
  };
}

function getProjectGitDiff({ rootDir, filePath = '', staged = false, maxChars = 4000 }) {
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  let relTarget = '';
  if (typeof filePath === 'string' && filePath.trim()) {
    const pathCheck = resolveScopedPath(rootCheck.root, filePath, {
      forWrite: false,
      allowRootSelf: true,
    });
    if (!pathCheck.ok) return pathCheck;
    if (pathCheck.relPath !== '.') {
      relTarget = pathCheck.relPath;
    }
  }

  const args = ['diff', '--no-color', '--unified=3'];
  if (staged === true) {
    args.push('--staged');
  }
  if (relTarget) {
    args.push('--', relTarget);
  }

  const gitRes = runScopedGitCommand(rootCheck.root, args);
  if (!gitRes.ok) return gitRes;

  const boundedChars = Math.max(400, Math.min(8000, Math.floor(Number(maxChars) || 4000)));
  const { text, truncated } = truncateCheckOutput(gitRes.stdout, boundedChars);
  return {
    ok: true,
    staged: staged === true,
    path: relTarget || undefined,
    empty: text.length === 0,
    diff: text || '(no differences)',
    truncated,
  };
}

function getProjectGitLog({ rootDir, filePath = '', limit = 15 }) {
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  let relTarget = '';
  if (typeof filePath === 'string' && filePath.trim()) {
    const pathCheck = resolveScopedPath(rootCheck.root, filePath, {
      forWrite: false,
      allowRootSelf: true,
    });
    if (!pathCheck.ok) return pathCheck;
    if (pathCheck.relPath !== '.') {
      relTarget = pathCheck.relPath;
    }
  }

  const boundedLimit = Math.max(1, Math.min(40, Math.floor(Number(limit) || 15)));
  const args = ['log', `-n`, String(boundedLimit), '--date=short', '--format=%h%x09%ad%x09%an%x09%s'];
  if (relTarget) {
    args.push('--', relTarget);
  }

  const gitRes = runScopedGitCommand(rootCheck.root, args);
  if (!gitRes.ok) return gitRes;

  const commits = gitRes.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [hash = '', date = '', author = '', ...subjectParts] = line.split('\t');
      return {
        hash,
        date,
        author,
        subject: subjectParts.join('\t'),
      };
    });

  return {
    ok: true,
    path: relTarget || undefined,
    count: commits.length,
    commits,
  };
}

function searchInProjectFiles({
  rootDir,
  query,
  subdir = '',
  filePattern = '',
  caseSensitive = false,
  regex = false,
  contextLines = 0,
  maxMatches = MAX_SEARCH_MATCHES,
}) {
  if (typeof query !== 'string' || !query.trim()) {
    return { ok: false, error: 'search_in_files requires a non-empty query string.' };
  }
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const targetCheck = resolveScopedPath(rootCheck.root, subdir, { allowRootSelf: true });
  if (!targetCheck.ok) return targetCheck;

  let compiledRegex = null;
  if (regex) {
    try {
      compiledRegex = new RegExp(query, caseSensitive ? '' : 'i');
    } catch (err) {
      return {
        ok: false,
        error: `Invalid search regex: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  const needle = caseSensitive ? query : query.toLowerCase();
  const limit = Math.max(1, Math.min(100, Math.floor(Number(maxMatches) || MAX_SEARCH_MATCHES)));
  const ctxLines = Math.max(0, Math.min(5, Math.floor(Number(contextLines) || 0)));
  const matches = [];
  let filesSearched = 0;
  let skippedLargeFiles = 0;
  let truncated = false;

  const formatSnippet = (line) => (line.length > 220 ? `${line.slice(0, 217)}...` : line);

  const scanFile = (absPath, byteCap) => {
    if (matches.length >= limit) {
      truncated = true;
      return;
    }
    let realItem;
    try {
      realItem = canonicalizeRealPath(absPath);
    } catch {
      return;
    }
    if (!isInsideRoot(rootCheck.root, realItem)) return;
    let stat;
    try {
      stat = fs.statSync(realItem);
    } catch {
      return;
    }
    if (!stat.isFile()) return;
    if (stat.size > byteCap) {
      skippedLargeFiles += 1;
      return;
    }
    const rel = normalizeSlashes(path.relative(rootCheck.root, absPath));
    if (!matchesGlobSimple(rel, filePattern)) return;

    let buf;
    try {
      buf = fs.readFileSync(realItem);
    } catch {
      return;
    }
    if (buf.includes(0)) return; // skip binary files
    filesSearched += 1;

    const lines = buf.toString('utf8').split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx++) {
      const lineText = lines[idx];
      const isMatch = compiledRegex
        ? compiledRegex.test(lineText)
        : (caseSensitive ? lineText : lineText.toLowerCase()).includes(needle);
      if (isMatch) {
        const entry = { path: rel, line: idx + 1, text: formatSnippet(lineText) };
        if (ctxLines > 0) {
          const beforeStart = Math.max(0, idx - ctxLines);
          if (beforeStart < idx) {
            entry.contextBefore = [];
            for (let b = beforeStart; b < idx; b++) {
              entry.contextBefore.push({ line: b + 1, text: formatSnippet(lines[b]) });
            }
          }
          const afterEnd = Math.min(lines.length - 1, idx + ctxLines);
          if (afterEnd > idx) {
            entry.contextAfter = [];
            for (let a = idx + 1; a <= afterEnd; a++) {
              entry.contextAfter.push({ line: a + 1, text: formatSnippet(lines[a]) });
            }
          }
        }
        matches.push(entry);
        if (matches.length >= limit) {
          truncated = true;
          return;
        }
      }
    }
  };

  const walk = (dirPath) => {
    if (matches.length >= limit) {
      truncated = true;
      return;
    }
    let dirItems;
    try {
      dirItems = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of dirItems) {
      if (matches.length >= limit) {
        truncated = true;
        return;
      }
      if (item.isDirectory() && IGNORED_DIR_NAMES.has(item.name)) continue;
      const absItem = path.join(dirPath, item.name);
      if (item.isDirectory()) {
        walk(absItem);
      } else if (item.isFile()) {
        scanFile(absItem, MAX_SEARCH_FILE_BYTES);
      }
    }
  };

  let startStat;
  try {
    startStat = fs.statSync(targetCheck.targetPath);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to inspect '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (startStat.isFile()) {
    scanFile(targetCheck.targetPath, MAX_SINGLE_FILE_SEARCH_BYTES);
  } else if (startStat.isDirectory()) {
    walk(targetCheck.targetPath);
  }

  return {
    ok: true,
    query,
    filesSearched,
    ...(skippedLargeFiles > 0 ? { skippedLargeFiles } : {}),
    matches,
    truncated,
  };
}

function computeSimpleUnifiedDiff(relPath, beforeText, afterText, maxPreviewLines = 180) {
  const beforeNorm = String(beforeText ?? '').replace(/\r\n/g, '\n');
  const afterNorm = String(afterText ?? '').replace(/\r\n/g, '\n');
  const oldLines = beforeNorm === '' ? [] : beforeNorm.split('\n');
  const newLines = afterNorm === '' ? [] : afterNorm.split('\n');
  if (oldLines.length > 0 && oldLines[oldLines.length - 1] === '') oldLines.pop();
  if (newLines.length > 0 && newLines[newLines.length - 1] === '') newLines.pop();

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midAStart = prefix;
  const midAEnd = oldLines.length - suffix;
  const midBStart = prefix;
  const midBEnd = newLines.length - suffix;
  const m = midAEnd - midAStart;
  const n = midBEnd - midBStart;

  if (m === 0 && n === 0) {
    return {
      diffPreview: `(no line changes in ${relPath})`,
      linesAdded: 0,
      linesRemoved: 0,
      truncated: false,
    };
  }

  const rawOps = [];
  for (let i = 0; i < prefix; i += 1) {
    rawOps.push({ type: 'eq', text: newLines[i] });
  }

  if (m === 0) {
    for (let j = midBStart; j < midBEnd; j += 1) {
      rawOps.push({ type: 'add', text: newLines[j] });
    }
  } else if (n === 0) {
    for (let i = midAStart; i < midAEnd; i += 1) {
      rawOps.push({ type: 'del', text: oldLines[i] });
    }
  } else if (m * n <= 1_500_000) {
    const stride = n + 1;
    const dp = new Int32Array((m + 1) * stride);
    for (let i = m - 1; i >= 0; i -= 1) {
      const row = i * stride;
      const nextRow = (i + 1) * stride;
      for (let j = n - 1; j >= 0; j -= 1) {
        if (oldLines[midAStart + i] === newLines[midBStart + j]) {
          dp[row + j] = dp[nextRow + j + 1] + 1;
        } else {
          const down = dp[nextRow + j];
          const right = dp[row + j + 1];
          dp[row + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldLines[midAStart + i] === newLines[midBStart + j]) {
        rawOps.push({ type: 'eq', text: newLines[midBStart + j] });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
        rawOps.push({ type: 'del', text: oldLines[midAStart + i] });
        i += 1;
      } else {
        rawOps.push({ type: 'add', text: newLines[midBStart + j] });
        j += 1;
      }
    }
    while (i < m) {
      rawOps.push({ type: 'del', text: oldLines[midAStart + i] });
      i += 1;
    }
    while (j < n) {
      rawOps.push({ type: 'add', text: newLines[midBStart + j] });
      j += 1;
    }
  } else {
    for (let i = midAStart; i < midAEnd; i += 1) {
      rawOps.push({ type: 'del', text: oldLines[i] });
    }
    for (let j = midBStart; j < midBEnd; j += 1) {
      rawOps.push({ type: 'add', text: newLines[j] });
    }
  }

  for (let s = 0; s < suffix; s += 1) {
    rawOps.push({ type: 'eq', text: newLines[midBEnd + s] });
  }

  // Group all deletions (-) before additions (+) in every contiguous change block
  const ops = [];
  let delRun = [];
  let addRun = [];
  const flushRuns = () => {
    if (delRun.length > 0) {
      ops.push(...delRun);
      delRun = [];
    }
    if (addRun.length > 0) {
      ops.push(...addRun);
      addRun = [];
    }
  };
  for (const op of rawOps) {
    if (op.type === 'del') delRun.push(op);
    else if (op.type === 'add') addRun.push(op);
    else {
      flushRuns();
      ops.push(op);
    }
  }
  flushRuns();

  let linesAdded = 0;
  let linesRemoved = 0;
  const changedIndices = [];
  for (let idx = 0; idx < ops.length; idx += 1) {
    if (ops[idx].type === 'add') {
      linesAdded += 1;
      changedIndices.push(idx);
    } else if (ops[idx].type === 'del') {
      linesRemoved += 1;
      changedIndices.push(idx);
    }
  }

  if (changedIndices.length === 0) {
    return {
      diffPreview: `(no line changes in ${relPath})`,
      linesAdded: 0,
      linesRemoved: 0,
      truncated: false,
    };
  }

  const contextLines = 3;
  const ranges = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end + 1) {
      last.end = Math.max(last.end, end);
    } else {
      ranges.push({ start, end });
    }
  }

  const out = [];
  let truncated = false;
  for (const range of ranges) {
    let seenA = 0;
    let seenB = 0;
    for (let k = 0; k < range.start; k += 1) {
      if (ops[k].type === 'eq') {
        seenA += 1;
        seenB += 1;
      } else if (ops[k].type === 'del') {
        seenA += 1;
      } else {
        seenB += 1;
      }
    }
    let countA = 0;
    let countB = 0;
    const body = [];
    for (let k = range.start; k <= range.end; k += 1) {
      const op = ops[k];
      if (op.type === 'eq') {
        countA += 1;
        countB += 1;
        body.push(` ${op.text}`);
      } else if (op.type === 'del') {
        countA += 1;
        body.push(`-${op.text}`);
      } else {
        countB += 1;
        body.push(`+${op.text}`);
      }
    }
    const startA = countA === 0 ? seenA : seenA + 1;
    const startB = countB === 0 ? seenB : seenB + 1;
    out.push(`@@ -${startA},${countA} +${startB},${countB} @@ ${relPath}`);
    out.push(...body);
  }

  if (out.length > maxPreviewLines) {
    const omitted = out.length - maxPreviewLines;
    out.splice(maxPreviewLines, omitted, `... (${omitted} more diff lines omitted)`);
    truncated = true;
  }

  return {
    diffPreview: out.join('\n'),
    linesAdded,
    linesRemoved,
    truncated,
  };
}

function stripReadLinesPrefixesIfMatched(text) {
  const lines = String(text).split('\n');
  if (lines.length === 0) return null;
  const numbered = lines.every((l) => /^\s*\d+:\s?/.test(l));
  if (!numbered) return null;
  return lines.map((l) => l.replace(/^\s*\d+:\s?/, '')).join('\n');
}

function applySingleTextEdit(content, edit, fileLabel) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const normalizedContent = content.replace(/\r\n/g, '\n');

  const rawOld = typeof edit.oldText === 'string' ? edit.oldText : '';
  const rawNew = typeof edit.newText === 'string' ? edit.newText : '';
  if (!rawOld) {
    return { ok: false, error: `edit_project_file requires a non-empty "old_text" for '${fileLabel}'.` };
  }

  let needle = rawOld.replace(/\r\n/g, '\n');
  const replacement = rawNew.replace(/\r\n/g, '\n');

  let firstIdx = normalizedContent.indexOf(needle);
  if (firstIdx === -1) {
    // Small models sometimes paste line prefixes copied from read_file_lines ("12: const x = 1;")
    const stripped = stripReadLinesPrefixesIfMatched(needle);
    if (stripped && normalizedContent.includes(stripped)) {
      needle = stripped;
      firstIdx = normalizedContent.indexOf(needle);
    }
  }

  if (firstIdx === -1) {
    // Safe fallback: unique line-trimmed block match when indentation/trailing spaces differ slightly
    const fileLines = normalizedContent.split('\n');
    const needleLines = needle.split('\n');
    const needleTrimmed = needleLines.map((l) => l.trim());
    const hasNonEmptyNeedleLine = needleTrimmed.some((l) => l.length > 0);
    if (hasNonEmptyNeedleLine && needleLines.length <= fileLines.length) {
      const matchedStarts = [];
      for (let i = 0; i <= fileLines.length - needleLines.length; i++) {
        let allMatch = true;
        for (let j = 0; j < needleLines.length; j++) {
          if (fileLines[i + j].trim() !== needleTrimmed[j]) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) matchedStarts.push(i);
      }
      if (matchedStarts.length === 1) {
        const startIdx = matchedStarts[0];
        const replLines = replacement.split('\n');
        const nextLines = [
          ...fileLines.slice(0, startIdx),
          ...replLines,
          ...fileLines.slice(startIdx + needleLines.length),
        ];
        const updated = nextLines.join('\n');
        return {
          ok: true,
          content: eol === '\r\n' ? updated.replace(/\n/g, '\r\n') : updated,
          occurrences: 1,
        };
      }
    }

    // Provide closest matching line hint to help the model recover immediately on the next round
    let bestLineNum = 0;
    let bestScore = 0;
    const anchor = needleTrimmed.find((l) => l.length >= 4) || needleTrimmed[0] || '';
    if (anchor) {
      const anchorLower = anchor.toLowerCase();
      for (let i = 0; i < fileLines.length; i++) {
        const lineLower = fileLines[i].trim().toLowerCase();
        if (!lineLower) continue;
        if (lineLower.includes(anchorLower) || anchorLower.includes(lineLower)) {
          const score = Math.min(lineLower.length, anchorLower.length);
          if (score > bestScore) {
            bestScore = score;
            bestLineNum = i + 1;
          }
        }
      }
    }
    const hint = bestLineNum
      ? ` Closest matching line is around line ${bestLineNum}.`
      : '';
    return {
      ok: false,
      error: `Could not find exact "old_text" in '${fileLabel}'.${hint} Call read_file_lines around the target section and retry with verbatim text or start_line/end_line.`,
    };
  }

  const secondIdx = normalizedContent.indexOf(needle, firstIdx + needle.length);
  if (secondIdx !== -1 && edit.replaceAll !== true) {
    return {
      ok: false,
      error: `"old_text" matched multiple locations in '${fileLabel}'. Provide more surrounding context, set replace_all=true, or use start_line/end_line.`,
    };
  }

  let updated;
  let occurrences = 0;
  if (edit.replaceAll === true) {
    const parts = normalizedContent.split(needle);
    occurrences = parts.length - 1;
    updated = parts.join(replacement);
  } else {
    occurrences = 1;
    updated =
      normalizedContent.slice(0, firstIdx) +
      replacement +
      normalizedContent.slice(firstIdx + needle.length);
  }

  return {
    ok: true,
    content: eol === '\r\n' ? updated.replace(/\n/g, '\r\n') : updated,
    occurrences,
  };
}

function applyProjectFileEdits(originalText, params, fileLabel) {
  const hasLineRange =
    typeof params.startLine === 'number' &&
    Number.isFinite(params.startLine) &&
    typeof params.replacement === 'string';

  if (hasLineRange) {
    const eol = originalText.includes('\r\n') ? '\r\n' : '\n';
    const normalized = originalText.replace(/\r\n/g, '\n');
    const hadTrailingNewline = normalized.endsWith('\n');
    const lines = normalized === '' ? [] : normalized.split('\n');
    const totalLines = lines.length;
    const start = Math.floor(params.startLine);
    const end =
      typeof params.endLine === 'number' && Number.isFinite(params.endLine)
        ? Math.floor(params.endLine)
        : start;

    if (start < 1 || end < start || start > Math.max(1, totalLines + 1)) {
      return {
        ok: false,
        error: `Invalid line range ${start}-${end} for '${fileLabel}' (${totalLines} lines).`,
      };
    }

    const clampedEnd = Math.min(end, totalLines);
    const replNorm = params.replacement.replace(/\r\n/g, '\n');
    const replLines = replNorm === '' ? [] : replNorm.split('\n');
    const nextLines = [...lines.slice(0, start - 1), ...replLines, ...lines.slice(clampedEnd)];
    let joined = nextLines.join('\n');
    if (hadTrailingNewline && joined.length > 0 && !joined.endsWith('\n')) {
      joined += '\n';
    }
    return {
      ok: true,
      content: eol === '\r\n' ? joined.replace(/\n/g, '\r\n') : joined,
      appliedEdits: 1,
    };
  }

  const editList = [];
  if (Array.isArray(params.edits) && params.edits.length > 0) {
    for (const item of params.edits.slice(0, 20)) {
      if (!item || typeof item !== 'object') continue;
      editList.push({
        oldText: typeof item.oldText === 'string' ? item.oldText : item.old_text,
        newText: typeof item.newText === 'string' ? item.newText : item.new_text,
        replaceAll: item.replaceAll === true || item.replace_all === true,
      });
    }
  } else if (typeof params.oldText === 'string' && typeof params.newText === 'string') {
    editList.push({
      oldText: params.oldText,
      newText: params.newText,
      replaceAll: params.replaceAll === true,
    });
  }

  if (editList.length === 0) {
    return {
      ok: false,
      error: `edit_project_file requires either (old_text + new_text), an "edits" array, or (start_line + end_line + replacement) for '${fileLabel}'.`,
    };
  }

  let working = originalText;
  let totalApplied = 0;
  for (let i = 0; i < editList.length; i++) {
    const step = applySingleTextEdit(working, editList[i], fileLabel);
    if (!step.ok) {
      return {
        ok: false,
        error: editList.length > 1 ? `Edit #${i + 1} failed: ${step.error}` : step.error,
      };
    }
    working = step.content;
    totalApplied += step.occurrences;
  }

  return { ok: true, content: working, appliedEdits: totalApplied };
}

function previewProjectFileDiff({
  rootDir,
  filePath,
  mode = 'write',
  content,
  oldText,
  newText,
  replaceAll = false,
  edits,
  startLine,
  endLine,
  replacement,
}) {
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const targetCheck = resolveScopedPath(rootCheck.root, filePath, { forWrite: true });
  if (!targetCheck.ok) return targetCheck;

  const existed = fs.existsSync(targetCheck.targetPath);
  let beforeText = '';
  if (existed) {
    let rawBuf;
    try {
      rawBuf = fs.readFileSync(targetCheck.targetPath);
    } catch (err) {
      return {
        ok: false,
        error: `Unable to read '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    if (rawBuf.includes(0)) {
      return { ok: false, error: `File '${targetCheck.relPath}' appears to be binary.` };
    }
    beforeText = rawBuf.toString('utf8');
  }

  if (mode === 'edit') {
    if (!existed) {
      return {
        ok: false,
        error: `Cannot edit '${targetCheck.relPath}' because it does not exist. Use write_project_file to create a new file.`,
      };
    }
    const applied = applyProjectFileEdits(
      beforeText,
      { oldText, newText, replaceAll, edits, startLine, endLine, replacement },
      targetCheck.relPath,
    );
    if (!applied.ok) return applied;
    const bytes = Buffer.byteLength(applied.content, 'utf8');
    if (bytes > MAX_WRITE_BYTES) {
      return {
        ok: false,
        error: `Edited file (${bytes} bytes) exceeds ${Math.round(MAX_WRITE_BYTES / 1024)} KB per-write limit.`,
      };
    }
    const diff = computeSimpleUnifiedDiff(targetCheck.relPath, beforeText, applied.content);
    const lines = applied.content === '' ? 0 : applied.content.split(/\r?\n/).length;
    return {
      ok: true,
      path: targetCheck.relPath,
      action: 'edited',
      existed: true,
      appliedEdits: applied.appliedEdits,
      lines,
      sizeBytes: bytes,
      linesAdded: diff.linesAdded,
      linesRemoved: diff.linesRemoved,
      diffPreview: diff.diffPreview,
      diffTruncated: diff.truncated,
    };
  }

  if (typeof content !== 'string') {
    return { ok: false, error: 'Preview for write mode requires string "content".' };
  }
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > MAX_WRITE_BYTES) {
    return {
      ok: false,
      error: `Content (${bytes} bytes) exceeds ${Math.round(MAX_WRITE_BYTES / 1024)} KB per-write limit.`,
    };
  }
  const diff = computeSimpleUnifiedDiff(targetCheck.relPath, beforeText, content);
  const lines = content === '' ? 0 : content.split(/\r?\n/).length;
  return {
    ok: true,
    path: targetCheck.relPath,
    action: existed ? 'overwritten' : 'created',
    existed,
    lines,
    sizeBytes: bytes,
    linesAdded: diff.linesAdded,
    linesRemoved: diff.linesRemoved,
    diffPreview: diff.diffPreview,
    diffTruncated: diff.truncated,
  };
}

function editProjectFile({
  rootDir,
  filePath,
  oldText,
  newText,
  replaceAll = false,
  edits,
  startLine,
  endLine,
  replacement,
  approved,
}) {
  if (approved !== true) {
    return {
      ok: false,
      error: 'Explicit per-edit user confirmation is required before modifying local project files.',
    };
  }

  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const targetCheck = resolveScopedPath(rootCheck.root, filePath, { forWrite: true });
  if (!targetCheck.ok) return targetCheck;

  if (!fs.existsSync(targetCheck.targetPath)) {
    return {
      ok: false,
      error: `Cannot edit '${targetCheck.relPath}' because it does not exist. Use write_project_file to create a new file.`,
    };
  }

  let rawBuf;
  try {
    rawBuf = fs.readFileSync(targetCheck.targetPath);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to read '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (rawBuf.includes(0)) {
    return { ok: false, error: `File '${targetCheck.relPath}' appears to be binary.` };
  }
  const beforeText = rawBuf.toString('utf8');

  const applied = applyProjectFileEdits(
    beforeText,
    { oldText, newText, replaceAll, edits, startLine, endLine, replacement },
    targetCheck.relPath,
  );
  if (!applied.ok) return applied;

  const bytes = Buffer.byteLength(applied.content, 'utf8');
  if (bytes > MAX_WRITE_BYTES) {
    return {
      ok: false,
      error: `Edited file (${bytes} bytes) exceeds ${Math.round(MAX_WRITE_BYTES / 1024)} KB per-write limit.`,
    };
  }

  try {
    fs.writeFileSync(targetCheck.targetPath, applied.content, 'utf8');
    recordProjectMutationSnapshot(rootCheck.root, 'edit_project_file', targetCheck.relPath, [
      { relPath: targetCheck.relPath, existed: true, contentBuffer: rawBuf },
    ]);
  } catch (err) {
    return {
      ok: false,
      error: `Failed to write '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const diff = computeSimpleUnifiedDiff(targetCheck.relPath, beforeText, applied.content, 32);
  const lines = applied.content === '' ? 0 : applied.content.split(/\r?\n/).length;
  return {
    ok: true,
    path: targetCheck.relPath,
    action: 'edited',
    appliedEdits: applied.appliedEdits,
    lines,
    sizeBytes: bytes,
    linesAdded: diff.linesAdded,
    linesRemoved: diff.linesRemoved,
    diffPreview: diff.diffPreview,
    content: applied.content,
  };
}

function writeProjectFile({ rootDir, filePath, content, approved }) {
  if (approved !== true) {
    return {
      ok: false,
      error: 'Explicit per-write user confirmation is required before modifying local project files.',
    };
  }
  if (typeof content !== 'string') {
    return { ok: false, error: 'write_project_file requires string "content".' };
  }
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > MAX_WRITE_BYTES) {
    return {
      ok: false,
      error: `Content (${bytes} bytes) exceeds ${Math.round(MAX_WRITE_BYTES / 1024)} KB per-write limit.`,
    };
  }

  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const targetCheck = resolveScopedPath(rootCheck.root, filePath, { forWrite: true });
  if (!targetCheck.ok) return targetCheck;

  const existed = fs.existsSync(targetCheck.targetPath);
  const preWriteSnap = captureFileSnapshotEntry(targetCheck.targetPath, targetCheck.relPath);
  try {
    fs.mkdirSync(path.dirname(targetCheck.targetPath), { recursive: true });
    fs.writeFileSync(targetCheck.targetPath, content, 'utf8');
    if (preWriteSnap) {
      recordProjectMutationSnapshot(
        rootCheck.root,
        'write_project_file',
        targetCheck.relPath,
        [preWriteSnap],
      );
    }
  } catch (err) {
    return {
      ok: false,
      error: `Failed to write '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const lines = content === '' ? 0 : content.split(/\r?\n/).length;
  return {
    ok: true,
    path: targetCheck.relPath,
    action: existed ? 'overwritten' : 'created',
    lines,
    sizeBytes: bytes,
  };
}

function isProtectedGitPath(relPath) {
  const parts = normalizeSlashes(relPath).split('/').filter(Boolean);
  return parts.includes('.git');
}

function deleteProjectFile({ rootDir, filePath, approved }) {
  if (approved !== true) {
    return {
      ok: false,
      error: 'Explicit per-delete user confirmation is required before deleting local project files.',
    };
  }

  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const input = typeof filePath === 'string' ? filePath.trim() : '';
  if (!input || input === '.' || input === './' || input === '/' || input === '\\') {
    return {
      ok: false,
      error: 'Access denied: cannot delete the project root directory or an empty path.',
    };
  }
  if (input.includes('\0')) {
    return { ok: false, error: 'File path contains invalid null byte.' };
  }
  if (input.split(/[\\/]/).includes('..')) {
    return {
      ok: false,
      error: `Access denied: '${input}' escapes the configured project folder boundary.`,
    };
  }

  const targetCheck = resolveScopedPath(rootCheck.root, input, { forWrite: false });
  if (!targetCheck.ok) return targetCheck;

  if (targetCheck.targetPath === rootCheck.root || targetCheck.relPath === '.') {
    return { ok: false, error: 'Access denied: refusing to delete the project root directory.' };
  }
  if (isProtectedGitPath(targetCheck.relPath)) {
    return {
      ok: false,
      error: `Access denied: refusing to delete protected '.git' file '${targetCheck.relPath}'.`,
    };
  }

  // Re-verify using the unresolved path under realRoot so symlinks are never followed out of root
  const candidate = path.isAbsolute(input)
    ? isInsideRoot(rootCheck.root, path.resolve(input))
      ? path.resolve(input)
      : path.resolve(rootCheck.root, input.replace(/^[/\\]+/, ''))
    : path.resolve(rootCheck.root, input);

  if (!isInsideRoot(rootCheck.root, candidate) || candidate === rootCheck.root) {
    return {
      ok: false,
      error: `Access denied: '${input}' escapes the configured project folder boundary.`,
    };
  }

  let lstat;
  try {
    lstat = fs.lstatSync(candidate);
  } catch (err) {
    return {
      ok: false,
      error: `Cannot inspect '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (lstat.isSymbolicLink()) {
    return {
      ok: false,
      error: `Access denied: refusing to delete symbolic link '${targetCheck.relPath}'. Only regular files inside the project folder can be deleted.`,
    };
  }
  if (lstat.isDirectory()) {
    return {
      ok: false,
      error: `Cannot delete directory '${targetCheck.relPath}'. delete_project_file only deletes regular files inside the project folder.`,
    };
  }
  if (!lstat.isFile()) {
    return {
      ok: false,
      error: `Cannot delete '${targetCheck.relPath}': only regular files inside the project folder can be deleted.`,
    };
  }

  let realParent;
  let realTarget;
  try {
    realParent = canonicalizeRealPath(path.dirname(candidate));
    realTarget = canonicalizeRealPath(candidate);
  } catch (err) {
    return {
      ok: false,
      error: `Access denied: unable to verify path '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!isInsideRoot(rootCheck.root, realParent) || !isInsideRoot(rootCheck.root, realTarget) || realTarget === rootCheck.root) {
    return {
      ok: false,
      error: `Access denied: '${input}' resolves outside the configured project folder.`,
    };
  }

  const preDeleteSnap = captureFileSnapshotEntry(realTarget, targetCheck.relPath);
  try {
    fs.unlinkSync(realTarget);
    if (preDeleteSnap) {
      recordProjectMutationSnapshot(
        rootCheck.root,
        'delete_project_file',
        targetCheck.relPath,
        [preDeleteSnap],
      );
    }
  } catch (err) {
    return {
      ok: false,
      error: `Failed to delete '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  return {
    ok: true,
    path: targetCheck.relPath,
    action: 'deleted',
    sizeBytes: lstat.size,
  };
}

function validateScopedCandidateUnderRoot(realRoot, rawInput) {
  const input = typeof rawInput === 'string' ? rawInput.trim() : '';
  if (!input || input === '.' || input === './' || input === '/' || input === '\\') {
    return {
      ok: false,
      error: 'A relative non-root path inside the project folder is required.',
    };
  }
  if (input.includes('\0')) {
    return { ok: false, error: 'Path contains invalid null byte.' };
  }
  if (input.split(/[\\/]/).includes('..')) {
    return {
      ok: false,
      error: `Access denied: '${input}' escapes the configured project folder boundary.`,
    };
  }
  const targetCheck = resolveScopedPath(realRoot, input, { forWrite: true });
  if (!targetCheck.ok) return targetCheck;
  if (targetCheck.targetPath === realRoot || targetCheck.relPath === '.') {
    return { ok: false, error: 'Access denied: cannot target the project root directory.' };
  }
  if (isProtectedGitPath(targetCheck.relPath)) {
    return {
      ok: false,
      error: `Access denied: refusing to modify protected '.git' path '${targetCheck.relPath}'.`,
    };
  }
  return targetCheck;
}

function moveSinglePathSafe(srcPath, destPath) {
  try {
    fs.renameSync(srcPath, destPath);
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      const stat = fs.lstatSync(srcPath);
      if (stat.isFile()) {
        fs.copyFileSync(srcPath, destPath);
        fs.unlinkSync(srcPath);
        return;
      }
    }
    throw err;
  }
}

function createProjectDirectory({ rootDir, dirPath, moveFiles = [], overwrite = false, approved }) {
  if (approved !== true) {
    return {
      ok: false,
      error: 'Explicit user Allow confirmation is required before creating directories or moving files.',
    };
  }

  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const input = typeof dirPath === 'string' ? dirPath.trim() : '';
  if (!input || input === '.' || input === './' || input === '/' || input === '\\') {
    return { ok: false, error: 'create_directory requires a non-empty relative directory "path".' };
  }
  if (input.includes('\0')) {
    return { ok: false, error: 'Directory path contains invalid null byte.' };
  }
  if (input.split(/[\\/]/).includes('..')) {
    return {
      ok: false,
      error: `Access denied: '${input}' escapes the configured project folder boundary.`,
    };
  }

  const isWindowsDrive = /^[a-zA-Z]:[\\/]/.test(input);
  const sensitiveAbsPrefix =
    /^\/(?:etc|proc|sys|dev|var|usr|bin|sbin|root|home|Users|tmp|Windows|Program Files)(?:\/|$)/i;
  let candidate;
  if (path.isAbsolute(input)) {
    const directAbs = path.resolve(input);
    if (isInsideRoot(rootCheck.root, directAbs)) {
      candidate = directAbs;
    } else if (!isWindowsDrive && !sensitiveAbsPrefix.test(normalizeSlashes(input))) {
      candidate = path.resolve(rootCheck.root, input.replace(/^[/\\]+/, ''));
    } else {
      candidate = directAbs;
    }
  } else {
    candidate = path.resolve(rootCheck.root, input);
  }

  if (!isInsideRoot(rootCheck.root, candidate) || candidate === rootCheck.root) {
    return {
      ok: false,
      error: `Access denied: '${input}' escapes the configured project folder boundary.`,
    };
  }

  const relDir = normalizeSlashes(path.relative(rootCheck.root, candidate));
  if (isProtectedGitPath(relDir)) {
    return {
      ok: false,
      error: `Access denied: refusing to create or modify protected '.git' path '${relDir}'.`,
    };
  }

  let existed = false;
  if (fs.existsSync(candidate)) {
    let lstat;
    let realTarget;
    try {
      lstat = fs.lstatSync(candidate);
      realTarget = canonicalizeRealPath(candidate);
    } catch (err) {
      return {
        ok: false,
        error: `Cannot inspect '${relDir}': ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    if (!isInsideRoot(rootCheck.root, realTarget) || lstat.isSymbolicLink()) {
      return {
        ok: false,
        error: `Access denied: '${relDir}' resolves outside the project folder.`,
      };
    }
    if (!lstat.isDirectory()) {
      return {
        ok: false,
        error: `Cannot create directory '${relDir}': a file already exists at that path.`,
      };
    }
    existed = true;
  } else {
    let probe = path.dirname(candidate);
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
    if (!fs.existsSync(probe)) {
      return { ok: false, error: `Parent directory cannot be resolved for '${relDir}'.` };
    }
    const realAncestor = canonicalizeRealPath(probe);
    if (!isInsideRoot(rootCheck.root, realAncestor)) {
      return {
        ok: false,
        error: `Access denied: ancestor directory for '${relDir}' resolves outside the project folder.`,
      };
    }
  }

  // Pre-validate all requested file moves BEFORE touching disk
  const plannedMoves = [];
  const seenDestLower = new Set();
  if (Array.isArray(moveFiles) && moveFiles.length > 0) {
    for (const rawItem of moveFiles) {
      const srcInput =
        typeof rawItem === 'string'
          ? rawItem.trim()
          : rawItem && typeof rawItem === 'object' && typeof rawItem.source === 'string'
            ? rawItem.source.trim()
            : '';
      if (!srcInput) {
        return { ok: false, error: 'Each item in move_files must be a non-empty file path.' };
      }
      const srcCheck = resolveScopedPath(rootCheck.root, srcInput, { forWrite: false });
      if (!srcCheck.ok) return srcCheck;
      if (isProtectedGitPath(srcCheck.relPath)) {
        return {
          ok: false,
          error: `Access denied: refusing to move protected '.git' file '${srcCheck.relPath}'.`,
        };
      }
      const srcStat = fs.lstatSync(srcCheck.targetPath);
      if (!srcStat.isFile() || srcStat.isSymbolicLink()) {
        return {
          ok: false,
          error: `Cannot move '${srcCheck.relPath}': only regular files inside the project folder can be moved into a directory.`,
        };
      }

      const explicitDestName =
        rawItem && typeof rawItem === 'object' && typeof rawItem.destination === 'string'
          ? rawItem.destination.trim()
          : '';
      const destFilename = explicitDestName
        ? path.basename(explicitDestName)
        : path.basename(srcCheck.targetPath);
      if (!destFilename || destFilename === '.' || destFilename === '..') {
        return { ok: false, error: `Invalid destination filename for '${srcCheck.relPath}'.` };
      }
      const destAbs = path.resolve(candidate, destFilename);
      if (!isInsideRoot(candidate, destAbs) || !isInsideRoot(rootCheck.root, destAbs)) {
        return {
          ok: false,
          error: `Access denied: destination '${destFilename}' escapes target directory '${relDir}'.`,
        };
      }
      const destRel = normalizeSlashes(path.relative(rootCheck.root, destAbs));
      if (seenDestLower.has(destRel.toLowerCase())) {
        return {
          ok: false,
          error: `Multiple files in move_files target the same destination '${destRel}'.`,
        };
      }
      seenDestLower.add(destRel.toLowerCase());

      if (
        fs.existsSync(destAbs) &&
        path.resolve(destAbs) !== path.resolve(srcCheck.targetPath) &&
        overwrite !== true
      ) {
        return {
          ok: false,
          error: `Cannot move '${srcCheck.relPath}' to '${destRel}': destination already exists.`,
        };
      }
      plannedMoves.push({
        sourceAbs: srcCheck.targetPath,
        sourceRel: srcCheck.relPath,
        destAbs,
        destRel,
      });
    }
  }

  try {
    if (!existed) {
      fs.mkdirSync(candidate, { recursive: true });
    }
    const realCreated = canonicalizeRealPath(candidate);
    if (!isInsideRoot(rootCheck.root, realCreated)) {
      return {
        ok: false,
        error: `Access denied: created directory '${relDir}' resolves outside the project folder.`,
      };
    }

    const moved = [];
    for (const item of plannedMoves) {
      if (path.resolve(item.sourceAbs) !== path.resolve(item.destAbs)) {
        moveSinglePathSafe(item.sourceAbs, item.destAbs);
      }
      moved.push({ from: item.sourceRel, to: item.destRel });
    }

    return {
      ok: true,
      path: relDir,
      action: existed ? 'existed' : 'created',
      existed,
      moved,
    };
  } catch (err) {
    return {
      ok: false,
      error: `Failed in create_directory '${relDir}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function moveProjectFile({ rootDir, sourcePath, destinationPath, overwrite = false, approved }) {
  if (approved !== true) {
    return {
      ok: false,
      error: 'Explicit user Allow confirmation is required before moving local project files.',
    };
  }

  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const srcCheck = resolveScopedPath(rootCheck.root, sourcePath, { forWrite: false });
  if (!srcCheck.ok) return srcCheck;
  if (srcCheck.targetPath === rootCheck.root || srcCheck.relPath === '.') {
    return { ok: false, error: 'Access denied: cannot move the project root directory itself.' };
  }
  if (isProtectedGitPath(srcCheck.relPath)) {
    return {
      ok: false,
      error: `Access denied: refusing to move protected '.git' path '${srcCheck.relPath}'.`,
    };
  }

  const srcLstat = fs.lstatSync(srcCheck.targetPath);
  if (srcLstat.isSymbolicLink()) {
    return {
      ok: false,
      error: `Access denied: refusing to move symbolic link '${srcCheck.relPath}'.`,
    };
  }
  if (!srcLstat.isFile() && !srcLstat.isDirectory()) {
    return { ok: false, error: `Cannot move '${srcCheck.relPath}': unsupported file type.` };
  }

  const rawDest = typeof destinationPath === 'string' ? destinationPath.trim() : '';
  if (!rawDest || rawDest.includes('\0')) {
    return { ok: false, error: 'move_project_file requires a non-empty "destination" path.' };
  }
  if (rawDest.split(/[\\/]/).includes('..')) {
    return {
      ok: false,
      error: `Access denied: '${rawDest}' escapes the configured project folder boundary.`,
    };
  }

  // Allow "." or "/" as destination root folder when moving a nested file back to project root
  const destIsRootFolder = rawDest === '.' || rawDest === './' || rawDest === '/' || rawDest === '\\';
  let destAbs;
  if (destIsRootFolder) {
    destAbs = path.join(rootCheck.root, path.basename(srcCheck.targetPath));
  } else {
    const destEndsWithSlash = /[\\/]$/.test(rawDest);
    const destCheck = resolveScopedPath(rootCheck.root, rawDest, { forWrite: false });
    if (destCheck.ok && fs.existsSync(destCheck.targetPath) && fs.statSync(destCheck.targetPath).isDirectory()) {
      destAbs = path.join(destCheck.targetPath, path.basename(srcCheck.targetPath));
    } else {
      const writeDest = validateScopedCandidateUnderRoot(rootCheck.root, rawDest);
      if (!writeDest.ok) return writeDest;
      destAbs = destEndsWithSlash
        ? path.join(writeDest.targetPath, path.basename(srcCheck.targetPath))
        : writeDest.targetPath;
    }
  }

  if (!isInsideRoot(rootCheck.root, destAbs) || destAbs === rootCheck.root) {
    return {
      ok: false,
      error: `Access denied: destination '${rawDest}' escapes the configured project folder boundary.`,
    };
  }
  const destRel = normalizeSlashes(path.relative(rootCheck.root, destAbs));
  if (isProtectedGitPath(destRel)) {
    return {
      ok: false,
      error: `Access denied: refusing to move into protected '.git' path '${destRel}'.`,
    };
  }

  // Prevent moving a directory into itself or one of its own subdirectories
  if (srcLstat.isDirectory()) {
    const relFromSrc = path.relative(srcCheck.targetPath, destAbs);
    if (relFromSrc === '' || (!relFromSrc.startsWith('..') && !path.isAbsolute(relFromSrc))) {
      return {
        ok: false,
        error: `Cannot move directory '${srcCheck.relPath}' inside itself ('${destRel}').`,
      };
    }
  }

  const isCaseOnlyRename =
    srcCheck.targetPath.toLowerCase() === destAbs.toLowerCase() && srcCheck.targetPath !== destAbs;
  if (fs.existsSync(destAbs) && !isCaseOnlyRename) {
    if (path.resolve(srcCheck.targetPath) === path.resolve(destAbs)) {
      return {
        ok: true,
        source: srcCheck.relPath,
        destination: destRel,
        action: 'unchanged',
      };
    }
    if (overwrite !== true) {
      return {
        ok: false,
        error: `Cannot move '${srcCheck.relPath}' to '${destRel}': destination already exists.`,
      };
    }
    const destStat = fs.lstatSync(destAbs);
    if (destStat.isDirectory() || destStat.isSymbolicLink()) {
      return {
        ok: false,
        error: `Cannot overwrite directory or symlink at '${destRel}'.`,
      };
    }
  }

  try {
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    const realDestParent = canonicalizeRealPath(path.dirname(destAbs));
    if (!isInsideRoot(rootCheck.root, realDestParent)) {
      return {
        ok: false,
        error: `Access denied: destination parent for '${destRel}' resolves outside the project folder.`,
      };
    }
    const preSrcSnap = srcLstat.isFile()
      ? captureFileSnapshotEntry(srcCheck.targetPath, srcCheck.relPath)
      : null;
    const preDestSnap = srcLstat.isFile() ? captureFileSnapshotEntry(destAbs, destRel) : null;
    moveSinglePathSafe(srcCheck.targetPath, destAbs);
    if (preSrcSnap) {
      recordProjectMutationSnapshot(rootCheck.root, 'move_project_file', destRel, [
        ...(preDestSnap ? [preDestSnap] : []),
        preSrcSnap,
      ]);
    }
  } catch (err) {
    return {
      ok: false,
      error: `Failed to move '${srcCheck.relPath}' to '${destRel}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  return {
    ok: true,
    source: srcCheck.relPath,
    destination: destRel,
    action: 'moved',
  };
}

function scanDirectoryTreeForSafeDelete(dirAbs, realRoot) {
  const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  let fileCount = 0;
  let dirCount = 0;
  for (const entry of entries) {
    const entryAbs = path.join(dirAbs, entry.name);
    const entryRel = normalizeSlashes(path.relative(realRoot, entryAbs));
    if (isProtectedGitPath(entryRel)) {
      return {
        ok: false,
        error: `Access denied: refusing to delete protected '.git' path '${entryRel}'.`,
      };
    }
    const stat = fs.lstatSync(entryAbs);
    if (stat.isSymbolicLink()) {
      return {
        ok: false,
        error: `Access denied: directory contains symbolic link '${entryRel}'.`,
      };
    }
    const realEntry = canonicalizeRealPath(entryAbs);
    if (!isInsideRoot(realRoot, realEntry)) {
      return {
        ok: false,
        error: `Access denied: '${entryRel}' resolves outside the project folder.`,
      };
    }
    if (stat.isDirectory()) {
      dirCount += 1;
      const nested = scanDirectoryTreeForSafeDelete(entryAbs, realRoot);
      if (!nested.ok) return nested;
      fileCount += nested.fileCount;
      dirCount += nested.dirCount;
    } else {
      fileCount += 1;
    }
  }
  return {
    ok: true,
    immediateCount: entries.length,
    fileCount,
    dirCount,
  };
}

function deleteProjectDirectory({ rootDir, dirPath, recursive = false, approved }) {
  if (approved !== true) {
    return {
      ok: false,
      error: 'Explicit user Allow confirmation is required before deleting local project directories.',
    };
  }

  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const input = typeof dirPath === 'string' ? dirPath.trim() : '';
  if (!input || input === '.' || input === './' || input === '/' || input === '\\') {
    return { ok: false, error: 'Access denied: refusing to delete the project root directory.' };
  }
  if (input.includes('\0')) {
    return { ok: false, error: 'Directory path contains invalid null byte.' };
  }
  if (input.split(/[\\/]/).includes('..')) {
    return {
      ok: false,
      error: `Access denied: '${input}' escapes the configured project folder boundary.`,
    };
  }

  const targetCheck = resolveScopedPath(rootCheck.root, input, { forWrite: false });
  if (!targetCheck.ok) return targetCheck;
  if (targetCheck.targetPath === rootCheck.root || targetCheck.relPath === '.') {
    return { ok: false, error: 'Access denied: refusing to delete the project root directory.' };
  }
  if (isProtectedGitPath(targetCheck.relPath)) {
    return {
      ok: false,
      error: `Access denied: refusing to delete protected '.git' directory '${targetCheck.relPath}'.`,
    };
  }

  const candidate = path.isAbsolute(input)
    ? isInsideRoot(rootCheck.root, path.resolve(input))
      ? path.resolve(input)
      : path.resolve(rootCheck.root, input.replace(/^[/\\]+/, ''))
    : path.resolve(rootCheck.root, input);

  if (!isInsideRoot(rootCheck.root, candidate) || candidate === rootCheck.root) {
    return {
      ok: false,
      error: `Access denied: '${input}' escapes the configured project folder boundary.`,
    };
  }

  let lstat;
  try {
    lstat = fs.lstatSync(candidate);
  } catch (err) {
    return {
      ok: false,
      error: `Cannot inspect '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (lstat.isSymbolicLink()) {
    return {
      ok: false,
      error: `Access denied: refusing to delete symbolic link '${targetCheck.relPath}'.`,
    };
  }
  if (!lstat.isDirectory()) {
    return {
      ok: false,
      error: `Cannot delete '${targetCheck.relPath}' with delete_directory: it is a file, not a directory. Use delete_project_file instead.`,
    };
  }

  let realTarget;
  try {
    const realParent = canonicalizeRealPath(path.dirname(candidate));
    realTarget = canonicalizeRealPath(candidate);
    if (!isInsideRoot(rootCheck.root, realParent) || !isInsideRoot(rootCheck.root, realTarget) || realTarget === rootCheck.root) {
      return {
        ok: false,
        error: `Access denied: '${input}' resolves outside the configured project folder.`,
      };
    }
  } catch (err) {
    return {
      ok: false,
      error: `Access denied: unable to verify directory '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const scan = scanDirectoryTreeForSafeDelete(realTarget, rootCheck.root);
  if (!scan.ok) return scan;

  if (!recursive && scan.immediateCount > 0) {
    return {
      ok: false,
      error: `Directory '${targetCheck.relPath}' is not empty (${scan.immediateCount} item(s)). Pass recursive: true to delete it and all its contents.`,
    };
  }

  try {
    if (!recursive) {
      fs.rmdirSync(realTarget);
    } else {
      fs.rmSync(realTarget, { recursive: true, force: false });
    }
  } catch (err) {
    return {
      ok: false,
      error: `Failed to delete directory '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  return {
    ok: true,
    path: targetCheck.relPath,
    action: 'deleted',
    recursive: Boolean(recursive),
    removedFiles: scan.fileCount,
    removedDirs: scan.dirCount,
  };
}

function copyProjectFile({ rootDir, sourcePath, destinationPath, overwrite = false, approved }) {
  if (approved !== true) {
    return {
      ok: false,
      error: 'Explicit user Allow confirmation is required before copying local project files.',
    };
  }

  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const srcCheck = resolveScopedPath(rootCheck.root, sourcePath, { forWrite: false });
  if (!srcCheck.ok) return srcCheck;
  if (srcCheck.targetPath === rootCheck.root || srcCheck.relPath === '.') {
    return { ok: false, error: 'Access denied: cannot copy the project root directory.' };
  }
  if (isProtectedGitPath(srcCheck.relPath)) {
    return {
      ok: false,
      error: `Access denied: refusing to copy protected '.git' file '${srcCheck.relPath}'.`,
    };
  }

  const srcLstat = fs.lstatSync(srcCheck.targetPath);
  if (srcLstat.isSymbolicLink() || !srcLstat.isFile()) {
    return {
      ok: false,
      error: `Cannot copy '${srcCheck.relPath}': only regular files inside the project folder can be copied.`,
    };
  }

  const rawDest = typeof destinationPath === 'string' ? destinationPath.trim() : '';
  if (!rawDest || rawDest.includes('\0')) {
    return { ok: false, error: 'copy_project_file requires a non-empty "destination" path.' };
  }
  if (rawDest.split(/[\\/]/).includes('..')) {
    return {
      ok: false,
      error: `Access denied: '${rawDest}' escapes the configured project folder boundary.`,
    };
  }

  const destIsRootFolder = rawDest === '.' || rawDest === './' || rawDest === '/' || rawDest === '\\';
  let destAbs;
  if (destIsRootFolder) {
    destAbs = path.join(rootCheck.root, path.basename(srcCheck.targetPath));
  } else {
    const destEndsWithSlash = /[\\/]$/.test(rawDest);
    const destCheck = resolveScopedPath(rootCheck.root, rawDest, { forWrite: false });
    if (destCheck.ok && fs.existsSync(destCheck.targetPath) && fs.statSync(destCheck.targetPath).isDirectory()) {
      destAbs = path.join(destCheck.targetPath, path.basename(srcCheck.targetPath));
    } else {
      const writeDest = validateScopedCandidateUnderRoot(rootCheck.root, rawDest);
      if (!writeDest.ok) return writeDest;
      destAbs = destEndsWithSlash
        ? path.join(writeDest.targetPath, path.basename(srcCheck.targetPath))
        : writeDest.targetPath;
    }
  }

  if (!isInsideRoot(rootCheck.root, destAbs) || destAbs === rootCheck.root) {
    return {
      ok: false,
      error: `Access denied: destination '${rawDest}' escapes the configured project folder boundary.`,
    };
  }
  const destRel = normalizeSlashes(path.relative(rootCheck.root, destAbs));
  if (isProtectedGitPath(destRel)) {
    return {
      ok: false,
      error: `Access denied: refusing to copy into protected '.git' path '${destRel}'.`,
    };
  }

  if (path.resolve(srcCheck.targetPath) === path.resolve(destAbs)) {
    return {
      ok: true,
      source: srcCheck.relPath,
      destination: destRel,
      action: 'unchanged',
      sizeBytes: srcLstat.size,
    };
  }

  const existed = fs.existsSync(destAbs);
  if (existed) {
    if (overwrite !== true) {
      return {
        ok: false,
        error: `Cannot copy '${srcCheck.relPath}' to '${destRel}': destination already exists.`,
      };
    }
    const destStat = fs.lstatSync(destAbs);
    if (destStat.isDirectory() || destStat.isSymbolicLink()) {
      return {
        ok: false,
        error: `Cannot overwrite directory or symlink at '${destRel}'.`,
      };
    }
  }

  try {
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    const realDestParent = canonicalizeRealPath(path.dirname(destAbs));
    if (!isInsideRoot(rootCheck.root, realDestParent)) {
      return {
        ok: false,
        error: `Access denied: destination parent for '${destRel}' resolves outside the project folder.`,
      };
    }
    const preCopyDestSnap = captureFileSnapshotEntry(destAbs, destRel);
    fs.copyFileSync(srcCheck.targetPath, destAbs);
    if (preCopyDestSnap) {
      recordProjectMutationSnapshot(rootCheck.root, 'copy_project_file', destRel, [
        preCopyDestSnap,
      ]);
    }
  } catch (err) {
    return {
      ok: false,
      error: `Failed to copy '${srcCheck.relPath}' to '${destRel}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  return {
    ok: true,
    source: srcCheck.relPath,
    destination: destRel,
    action: existed ? 'overwritten' : 'copied',
    sizeBytes: srcLstat.size,
  };
}

function truncateCheckOutput(rawText, maxChars = MAX_CHECK_RETURN_CHARS) {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return { text: '', truncated: false };
  if (normalized.length <= maxChars) return { text: normalized, truncated: false };

  const headChars = Math.floor(maxChars * 0.35);
  const tailChars = Math.max(200, maxChars - headChars - 60);
  const omitted = normalized.length - headChars - tailChars;
  return {
    text: `${normalized.slice(0, headChars).trimEnd()}\n\n... [${omitted} chars omitted] ...\n\n${normalized
      .slice(normalized.length - tailChars)
      .trimStart()}`,
    truncated: true,
  };
}

function sanitizeSandboxFilename(rawName) {
  const clean = String(rawName || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s && s !== '.' && s !== '..')
    .pop()
    ?.replace(/[\0<>:"|?*]/g, '_')
    .trim();
  return clean || null;
}

const SERVER_PROBE_TIMEOUT_MS = 8_000;
const SERVER_READY_IDLE_MS = 2_200;
const HARD_KILL_SETTLE_MS = 1_200;

const WATCH_CMD_PATTERN =
  /\b(nodemon|ts-node-dev|tsx\s+watch|cargo\s+watch|pytest-watch|ptw)\b|(?:^|\s)--watch(?:=|\s|$)/i;

const ONE_SHOT_FLAG_PATTERN =
  /(?:^|\s)(--help|-h|--version|-V|--check|--dry-run|py_compile|compileall)(?:\s|$)/i;

const SERVER_CMD_PATTERNS = [
  /\b(flask\s+run|uvicorn|gunicorn|hypercorn|waitress-serve|streamlit\s+run|http\.server|SimpleHTTPServer|webpack-dev-server|live-server|http-server)\b/i,
  /\bmanage\.py\s+runserver\b/i,
  /\b(npm|pnpm|yarn|bun)\s+(run\s+)?(dev|start|serve|preview)\b(?![^|;&]*\b(test|build|lint)\b)/i,
  /\b(next|nuxt|astro)\s+dev\b/i,
  /^\s*(?:npx\s+)?vite(?:\s|$)(?!.*\b(?:build|optimize|--version|-v|--help|-h)\b)/i,
  /^\s*(?:py|python|python3)\s+(?:-u\s+)?(?:[^\s"'|;&]*[/\\])?(?:app|server|wsgi|asgi|run_server|runserver)\.py(?:\s|$)/i,
  /^\s*node\s+(?:[^\s"'|;&]*[/\\])?(?:server|app)\.(?:c|m)?js(?:\s|$)/i,
];

const SERVER_LISTENING_OUTPUT_PATTERN =
  /(?:running on https?:\/\/|listening on (?:https?:\/\/|port\s+\d+|0\.0\.0\.0|127\.0\.0\.1|localhost|\[::\])|uvicorn running on|serving flask app|local:\s+https?:\/\/|server (?:is )?(?:running|started|listening) (?:at|on)\s+(?:https?:\/\/|port\s+\d+)|starting development server at https?:\/\/|ready in \d+\s*ms)/i;

function classifyCheckCommand(rawCommand) {
  const cmd = String(rawCommand || '').trim();
  if (!cmd) return 'normal';
  if (WATCH_CMD_PATTERN.test(cmd)) return 'watch';
  if (ONE_SHOT_FLAG_PATTERN.test(cmd)) return 'normal';
  for (const pattern of SERVER_CMD_PATTERNS) {
    if (pattern.test(cmd)) return 'server';
  }
  return 'normal';
}

function buildCheckHint({
  commandMode,
  timedOut,
  cancelled,
  serverProbeStopped,
  exitCode,
  stdout,
  stderr,
  effectiveTimeoutMs,
}) {
  if (cancelled) {
    return 'Command was cancelled by the user.';
  }
  if (serverProbeStopped) {
    return 'Server started cleanly and was automatically stopped after the startup probe so this check would not hang. To test routes or behavior end-to-end, run a finite one-shot test command (e.g. pytest, Flask app.test_client(), node --test, or a script that sends requests and exits).';
  }
  if (timedOut) {
    const secs = Math.max(1, Math.round(effectiveTimeoutMs / 1000));
    const hasOutput = Boolean((stdout && stdout.trim()) || (stderr && stderr.trim()));
    if (commandMode === 'server') {
      return `Command launched a long-running server and did not exit within the ${secs}s startup probe. Avoid running blocking servers directly; run a finite one-shot test (e.g. pytest, python -c "import app; ...", or node --test) instead.`;
    }
    if (!hasOutput) {
      return `Command produced no output and timed out after ${secs}s. It likely started a blocking server, entered an infinite loop, or waited for interactive input. Run a finite, non-interactive one-shot test command instead.`;
    }
    return `Command timed out after ${secs}s and was terminated. Use a narrower or non-blocking one-shot test command that exits automatically.`;
  }
  if (exitCode !== 0 && !(stdout && stdout.trim()) && !(stderr && stderr.trim())) {
    return `Command exited with code ${exitCode} and produced no console output. Re-run with verbose output or print diagnostic details to inspect the failure.`;
  }
  return '';
}

async function runProjectCheck({
  command,
  rootDir = '',
  sessionFiles = [],
  approved,
  timeoutMs = DEFAULT_CHECK_TIMEOUT_MS,
  maxReturnChars = MAX_CHECK_RETURN_CHARS,
  signal,
}) {
  if (approved !== true) {
    return {
      ok: false,
      error: 'Explicit user Allow approval is required before executing local commands.',
    };
  }
  if (typeof command !== 'string' || !command.trim()) {
    return { ok: false, error: 'run_check requires a non-empty command string.' };
  }
  const trimmedCmd = command.trim();
  if (trimmedCmd.length > 500 || trimmedCmd.includes('\0') || /[\r\n]/.test(trimmedCmd)) {
    return { ok: false, error: 'Invalid command string for run_check.' };
  }

  const commandMode = classifyCheckCommand(trimmedCmd);
  if (commandMode === 'watch') {
    return {
      ok: true,
      passed: false,
      exitCode: 2,
      timedOut: false,
      cancelled: false,
      serverProbe: false,
      command: trimmedCmd,
      scope: rootDir && typeof rootDir === 'string' && rootDir.trim() ? rootDir.trim() : 'sandbox',
      stdout: '',
      stderr: '',
      truncated: false,
      hint: 'Watch-mode commands never exit on their own. Run a finite one-shot command instead (remove --watch / nodemon, or run pytest, npm test, tsc --noEmit, or npm run build).',
    };
  }

  if (signal?.aborted) {
    return {
      ok: true,
      passed: false,
      exitCode: 130,
      timedOut: false,
      cancelled: true,
      serverProbe: false,
      command: trimmedCmd,
      scope: rootDir && typeof rootDir === 'string' && rootDir.trim() ? rootDir.trim() : 'sandbox',
      stdout: '',
      stderr: '',
      truncated: false,
      hint: 'Command was cancelled before execution.',
    };
  }

  let cwd;
  let tempDir = null;
  let scopeLabel;

  if (typeof rootDir === 'string' && rootDir.trim()) {
    const rootCheck = validateProjectRoot(rootDir);
    if (!rootCheck.ok) return rootCheck;
    cwd = rootCheck.root;
    scopeLabel = rootCheck.root;
  } else {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-check-'));
    cwd = tempDir;
    scopeLabel = 'ephemeral-session-sandbox';
    if (Array.isArray(sessionFiles)) {
      for (const item of sessionFiles.slice(0, 24)) {
        if (!item || typeof item.filename !== 'string' || typeof item.content !== 'string') continue;
        const safeName = sanitizeSandboxFilename(item.filename);
        if (!safeName) continue;
        if (Buffer.byteLength(item.content, 'utf8') > MAX_WRITE_BYTES) continue;
        try {
          fs.writeFileSync(path.join(tempDir, safeName), item.content, 'utf8');
        } catch {
          // ignore individual sandbox file write errors
        }
      }
    }
  }

  const rawTimeout = Math.max(
    1000,
    Math.min(MAX_CHECK_TIMEOUT_MS, Math.floor(Number(timeoutMs) || DEFAULT_CHECK_TIMEOUT_MS)),
  );
  const boundedTimeout =
    commandMode === 'server' ? Math.min(rawTimeout, SERVER_PROBE_TIMEOUT_MS) : rawTimeout;
  const boundedReturnChars = Math.max(
    400,
    Math.min(
      HARD_MAX_CHECK_RETURN_CHARS,
      Math.floor(Number(maxReturnChars) || MAX_CHECK_RETURN_CHARS),
    ),
  );

  try {
    const execResult = await new Promise((resolve) => {
      const stdoutChunks = [];
      const stderrChunks = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let timedOut = false;
      let cancelled = false;
      let serverProbeStopped = false;
      let sawServerBanner = false;
      let settled = false;
      let terminating = false;
      let serverIdleTimer = null;
      let hardKillTimer = null;
      let hardSettleTimer = null;

      const clearAllTimers = () => {
        clearTimeout(timer);
        if (serverIdleTimer) clearTimeout(serverIdleTimer);
        if (hardKillTimer) clearTimeout(hardKillTimer);
        if (hardSettleTimer) clearTimeout(hardSettleTimer);
      };

      const collectOutput = () => ({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });

      const finish = (payload) => {
        if (settled) return;
        settled = true;
        clearAllTimers();
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
        resolve(payload);
      };

      const useDetachedGroup = process.platform !== 'win32';
      const child = spawn(trimmedCmd, {
        cwd,
        shell: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: useDetachedGroup,
        windowsHide: true,
        env: {
          ...process.env,
          CI: 'true',
          NO_COLOR: '1',
          PYTHONUNBUFFERED: '1',
          PYTHONDONTWRITEBYTECODE: '1',
          FORCE_COLOR: '0',
        },
      });

      const killTree = (killSignal) => {
        const pid = child.pid;
        if (process.platform === 'win32') {
          if (typeof pid === 'number' && pid > 0) {
            try {
              const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
                stdio: 'ignore',
                windowsHide: true,
              });
              killer.unref();
            } catch {
              // fallback below
            }
          }
          try {
            child.kill();
          } catch {
            // ignore
          }
          return;
        }
        try {
          if (useDetachedGroup && typeof pid === 'number' && pid > 0) {
            process.kill(-pid, killSignal);
          } else {
            child.kill(killSignal);
          }
        } catch {
          try {
            child.kill(killSignal);
          } catch {
            // ignore
          }
        }
      };

      const terminateChild = (reason) => {
        if (terminating || settled) return;
        terminating = true;
        if (reason === 'timeout') timedOut = true;
        if (reason === 'abort') cancelled = true;
        if (reason === 'server_probe') serverProbeStopped = true;

        killTree('SIGTERM');
        hardKillTimer = setTimeout(() => {
          killTree('SIGKILL');
        }, 650);
        hardKillTimer.unref();

        // Guaranteed settlement fallback so orphaned grandchild pipe handles can NEVER hang forever
        hardSettleTimer = setTimeout(() => {
          try {
            child.stdout?.destroy();
            child.stderr?.destroy();
          } catch {
            // ignore
          }
          const { stdout, stderr } = collectOutput();
          finish({
            exitCode: serverProbeStopped ? 0 : cancelled ? 130 : 124,
            timedOut,
            cancelled,
            serverProbeStopped,
            stdout,
            stderr,
          });
        }, HARD_KILL_SETTLE_MS);
        hardSettleTimer.unref();
      };

      const onAbort = () => {
        terminateChild('abort');
      };
      if (signal) {
        if (signal.aborted) {
          terminateChild('abort');
        } else {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }

      const timer = setTimeout(() => {
        terminateChild('timeout');
      }, boundedTimeout);

      const scheduleServerReadyIdleStop = () => {
        if (terminating || settled) return;
        if (serverIdleTimer) clearTimeout(serverIdleTimer);
        serverIdleTimer = setTimeout(() => {
          terminateChild('server_probe');
        }, SERVER_READY_IDLE_MS);
      };

      const inspectChunkForServerBanner = (chunk) => {
        if (terminating || settled) return;
        const text = chunk.toString('utf8');
        if (!sawServerBanner && SERVER_LISTENING_OUTPUT_PATTERN.test(text)) {
          sawServerBanner = true;
        }
        if (sawServerBanner) {
          // Reset idle timer whenever output keeps streaming (so test scripts that log & exit finish naturally)
          scheduleServerReadyIdleStop();
        }
      };

      child.stdout?.on('data', (chunk) => {
        if (stdoutBytes < MAX_CHECK_CAPTURE_BYTES) {
          const slice = chunk.subarray(0, MAX_CHECK_CAPTURE_BYTES - stdoutBytes);
          stdoutChunks.push(slice);
          stdoutBytes += slice.length;
        }
        inspectChunkForServerBanner(chunk);
      });

      child.stderr?.on('data', (chunk) => {
        if (stderrBytes < MAX_CHECK_CAPTURE_BYTES) {
          const slice = chunk.subarray(0, MAX_CHECK_CAPTURE_BYTES - stderrBytes);
          stderrChunks.push(slice);
          stderrBytes += slice.length;
        }
        inspectChunkForServerBanner(chunk);
      });

      child.on('error', (err) => {
        const { stdout, stderr } = collectOutput();
        finish({
          exitCode: 1,
          timedOut,
          cancelled,
          serverProbeStopped,
          stdout,
          stderr: `${stderr}\n${err.message}`.trim(),
        });
      });

      child.on('close', (code) => {
        const { stdout, stderr } = collectOutput();
        finish({
          exitCode: serverProbeStopped
            ? 0
            : cancelled
              ? 130
              : typeof code === 'number'
                ? code
                : timedOut
                  ? 124
                  : 1,
          timedOut,
          cancelled,
          serverProbeStopped,
          stdout,
          stderr,
        });
      });
    });

    const halfBudget = Math.floor(boundedReturnChars / 2);
    const outTrunc = truncateCheckOutput(execResult.stdout, halfBudget);
    const errTrunc = truncateCheckOutput(execResult.stderr, halfBudget);
    const passed =
      (execResult.serverProbeStopped || execResult.exitCode === 0) &&
      !execResult.timedOut &&
      !execResult.cancelled;
    const hint = buildCheckHint({
      commandMode,
      timedOut: execResult.timedOut,
      cancelled: execResult.cancelled,
      serverProbeStopped: execResult.serverProbeStopped,
      exitCode: execResult.exitCode,
      stdout: outTrunc.text,
      stderr: errTrunc.text,
      effectiveTimeoutMs: boundedTimeout,
    });

    return {
      ok: true,
      passed,
      exitCode: execResult.exitCode,
      timedOut: execResult.timedOut,
      cancelled: execResult.cancelled,
      serverProbe: execResult.serverProbeStopped,
      command: trimmedCmd,
      scope: scopeLabel,
      stdout: outTrunc.text,
      stderr: errTrunc.text,
      truncated: outTrunc.truncated || errTrunc.truncated,
      ...(hint ? { hint } : {}),
    };
  } finally {
    if (tempDir) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore temp cleanup failure
      }
    }
  }
}

const MAX_OUTLINE_SYMBOLS = 80;
const MAX_OUTLINE_FILE_BYTES = 512 * 1024;

function inferOutlineLanguage(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase().replace(/^\./, '');
  if (['js', 'jsx', 'mjs', 'cjs'].includes(ext)) return 'javascript';
  if (['ts', 'tsx', 'mts', 'cts'].includes(ext)) return 'typescript';
  if (ext === 'py') return 'python';
  if (['html', 'htm', 'svelte', 'vue'].includes(ext)) return 'html';
  if (['css', 'scss', 'sass', 'less'].includes(ext)) return 'css';
  if (ext === 'rs') return 'rust';
  if (ext === 'go') return 'go';
  if (['java', 'kt', 'cs'].includes(ext)) return 'jvm';
  if (['c', 'h', 'cpp', 'hpp', 'cc'].includes(ext)) return 'c_cpp';
  if (ext === 'json') return 'json';
  if (['md', 'markdown'].includes(ext)) return 'markdown';
  return ext || 'text';
}

function extractFileOutlineSymbols(text, language, limit) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const symbols = [];
  let truncated = false;

  const pushSymbol = (lineNumber, kind, rawText) => {
    if (symbols.length >= limit) {
      truncated = true;
      return false;
    }
    const clean = String(rawText || '').replace(/\s+/g, ' ').trim();
    if (!clean) return true;
    symbols.push({
      line: lineNumber,
      kind,
      text: clean.length > 96 ? `${clean.slice(0, 93)}...` : clean,
    });
    return true;
  };

  if (language === 'json') {
    for (let i = 0; i < lines.length; i++) {
      const m = /^\s{0,2}"([^"]{1,60})"\s*:\s*(.*)$/.exec(lines[i]);
      if (m) {
        const valPreview = m[2].trim().slice(0, 32);
        if (!pushSymbol(i + 1, 'key', `"${m[1]}": ${valPreview}`)) break;
      }
    }
    return { totalLines: lines.length, symbols, truncated };
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    if (language === 'python') {
      if (/^@(?:app|router|bp|blueprint)\.[a-z_]+\s*\(/i.test(trimmed)) {
        if (!pushSymbol(i + 1, 'route', trimmed)) break;
        continue;
      }
      if (/^(?:async\s+)?def\s+[A-Za-z_][A-Za-z0-9_]*\s*\(/.test(trimmed)) {
        if (!pushSymbol(i + 1, 'fn', trimmed.replace(/:$/, ''))) break;
        continue;
      }
      if (/^class\s+[A-Za-z_][A-Za-z0-9_]*/.test(trimmed)) {
        if (!pushSymbol(i + 1, 'class', trimmed.replace(/:$/, ''))) break;
        continue;
      }
      if (/^if\s+__name__\s*==/.test(trimmed)) {
        if (!pushSymbol(i + 1, 'entry', trimmed)) break;
      }
      continue;
    }

    if (language === 'javascript' || language === 'typescript') {
      if (/^(?:app|router|server|fastify)\.(?:get|post|put|patch|delete|use|route)\s*\(/i.test(trimmed)) {
        if (!pushSymbol(i + 1, 'route', trimmed.replace(/\{\s*$/, ''))) break;
        continue;
      }
      if (/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+[A-Za-z_$][A-Za-z0-9_$]*/.test(trimmed)) {
        if (!pushSymbol(i + 1, 'fn', trimmed.replace(/\{\s*$/, ''))) break;
        continue;
      }
      if (/^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+[A-Za-z_$][A-Za-z0-9_$]*/.test(trimmed)) {
        if (!pushSymbol(i + 1, 'class', trimmed.replace(/\{\s*$/, ''))) break;
        continue;
      }
      if (/^(?:export\s+)?(?:interface|type|enum)\s+[A-Za-z_$][A-Za-z0-9_$]*/.test(trimmed)) {
        if (!pushSymbol(i + 1, 'type', trimmed.replace(/\{\s*$/, ''))) break;
        continue;
      }
      if (
        /^(?:export\s+)?(?:const|let)\s+[A-Za-z_$][A-Za-z0-9_$]*\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/.test(
          trimmed,
        ) ||
        /^export\s+(?:const|let|var)\s+[A-Za-z_$][A-Za-z0-9_$]*/.test(trimmed)
      ) {
        if (!pushSymbol(i + 1, 'export', trimmed.replace(/\{\s*$/, ''))) break;
        continue;
      }
      if (
        /^\s{2,4}(?:public|private|protected|static|async|get|set)?\s*[A-Za-z_$][A-Za-z0-9_$]*\s*\([^)]*\)\s*(?::[^{]+)?\{/.test(
          raw,
        ) &&
        !/^\s*(?:if|for|while|switch|catch|return|else)\b/.test(raw)
      ) {
        if (!pushSymbol(i + 1, 'method', trimmed.replace(/\{\s*$/, ''))) break;
      }
      continue;
    }

    if (language === 'html') {
      const titleMatch = /<title[^>]*>([^<]+)<\/title>/i.exec(trimmed);
      if (titleMatch) {
        if (!pushSymbol(i + 1, 'title', `<title>${titleMatch[1].trim()}</title>`)) break;
        continue;
      }
      if (/<(?:form|header|nav|main|section|footer|dialog|table|canvas|script|link)\b/i.test(trimmed)) {
        if (!pushSymbol(i + 1, 'tag', trimmed.slice(0, 88))) break;
        continue;
      }
      const idMatch = /<([a-z0-9-]+)\b[^>]*\bid=["']([^"']+)["']/i.exec(trimmed);
      if (idMatch) {
        if (!pushSymbol(i + 1, 'id', `<${idMatch[1]} id="${idMatch[2]}">`)) break;
        continue;
      }
      const hMatch = /<(h[1-3])\b[^>]*>([^<]{1,60})/i.exec(trimmed);
      if (hMatch) {
        if (!pushSymbol(i + 1, 'heading', `<${hMatch[1]}> ${hMatch[2].trim()}`)) break;
      }
      continue;
    }

    if (language === 'css') {
      if (/^@(?:media|keyframes|layer|supports|import)\b/.test(trimmed)) {
        if (!pushSymbol(i + 1, 'at-rule', trimmed.replace(/\{\s*$/, ''))) break;
        continue;
      }
      if (/^(?::root|[.#a-zA-Z][^{};]{0,75})\{\s*$/.test(trimmed)) {
        if (!pushSymbol(i + 1, 'selector', trimmed.replace(/\{\s*$/, ''))) break;
      }
      continue;
    }

    if (language === 'markdown') {
      if (/^#{1,4}\s+\S/.test(trimmed)) {
        if (!pushSymbol(i + 1, 'heading', trimmed)) break;
      }
      continue;
    }

    if (language === 'rust') {
      if (/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|trait|impl|mod)\s+/.test(trimmed)) {
        if (!pushSymbol(i + 1, 'symbol', trimmed.replace(/\{\s*$/, ''))) break;
      }
      continue;
    }

    if (language === 'go') {
      if (/^(?:func|type)\s+/.test(trimmed)) {
        if (!pushSymbol(i + 1, 'symbol', trimmed.replace(/\{\s*$/, ''))) break;
      }
      continue;
    }

    if (
      /^(?:public|private|protected|static|final|abstract|export|async|virtual|inline)?\s*(?:class|interface|struct|enum|record|function|def|fn|void|int|bool|string|auto)\s+[A-Za-z_][A-Za-z0-9_]*/.test(
        trimmed,
      )
    ) {
      if (!pushSymbol(i + 1, 'symbol', trimmed.replace(/\{\s*$/, ''))) break;
    }
  }

  return { totalLines: lines.length, symbols, truncated };
}

function outlineProjectFile({ rootDir, filePath, maxSymbols = 60 }) {
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const targetCheck = resolveScopedPath(rootCheck.root, filePath, { forWrite: false });
  if (!targetCheck.ok) return targetCheck;

  let stat;
  try {
    stat = fs.statSync(targetCheck.targetPath);
  } catch (err) {
    return {
      ok: false,
      error: `Cannot inspect '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (stat.isDirectory()) {
    return { ok: false, error: `'${targetCheck.relPath}' is a directory, not a file.` };
  }
  if (stat.size > MAX_OUTLINE_FILE_BYTES) {
    return {
      ok: false,
      error: `'${targetCheck.relPath}' is too large (${Math.round(stat.size / 1024)} KB) for file_outline. Use search_in_files or read_file_lines.`,
    };
  }

  let buf;
  try {
    buf = fs.readFileSync(targetCheck.targetPath);
  } catch (err) {
    return {
      ok: false,
      error: `Cannot read '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const probeLen = Math.min(buf.length, 4096);
  for (let i = 0; i < probeLen; i++) {
    if (buf[i] === 0) {
      return { ok: false, error: `'${targetCheck.relPath}' appears to be a binary file.` };
    }
  }

  const limit = Math.max(10, Math.min(MAX_OUTLINE_SYMBOLS, Math.floor(Number(maxSymbols) || 60)));
  const language = inferOutlineLanguage(targetCheck.relPath);
  const text = buf.toString('utf8');
  const { totalLines, symbols, truncated } = extractFileOutlineSymbols(text, language, limit);

  return {
    ok: true,
    path: targetCheck.relPath,
    language,
    totalLines,
    symbols,
    truncated,
  };
}

function parseJpegDimensions(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 8 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (offset + 4 >= buf.length) break;
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2) break;
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (offset + 9 <= buf.length) {
        return {
          height: buf.readUInt16BE(offset + 5),
          width: buf.readUInt16BE(offset + 7),
        };
      }
      break;
    }
    offset += 2 + segLen;
  }
  return null;
}

function parseWebpDimensions(buf) {
  if (buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8 ' && buf.length >= 30) {
    return {
      width: buf.readUInt16LE(26) & 0x3fff,
      height: buf.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const bits = buf.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }
  if (chunk === 'VP8X' && buf.length >= 30) {
    return {
      width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)),
      height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)),
    };
  }
  return null;
}

function inferMimeGuess(ext, isBinary) {
  const map = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.pdf': 'application/pdf',
    '.csv': 'text/csv',
    '.tsv': 'text/tab-separated-values',
    '.json': 'application/json',
    '.jsonl': 'application/x-ndjson',
    '.md': 'text/markdown',
    '.wasm': 'application/wasm',
    '.gguf': 'application/octet-stream',
  };
  return map[ext] || (isBinary ? 'application/octet-stream' : 'text/plain');
}

function inspectProjectMedia({ rootDir, filePath }) {
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const targetCheck = resolveScopedPath(rootCheck.root, filePath, { forWrite: false });
  if (!targetCheck.ok) return targetCheck;
  if (targetCheck.targetPath === rootCheck.root || targetCheck.relPath === '.') {
    return { ok: false, error: 'inspect_media requires a file path inside the project folder.' };
  }
  if (isProtectedGitPath(targetCheck.relPath)) {
    return {
      ok: false,
      error: `Access denied: refusing to inspect protected '.git' file '${targetCheck.relPath}'.`,
    };
  }

  let stat;
  try {
    stat = fs.statSync(targetCheck.targetPath);
  } catch (err) {
    return {
      ok: false,
      error: `Unable to inspect '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!stat.isFile()) {
    return { ok: false, error: `'${targetCheck.relPath}' is not a regular file.` };
  }

  const probeSize = Math.min(stat.size, 64 * 1024);
  const buf = Buffer.alloc(probeSize);
  let fd;
  try {
    fd = fs.openSync(targetCheck.targetPath, 'r');
    if (probeSize > 0) {
      fs.readSync(fd, buf, 0, probeSize, 0);
    }
  } catch (err) {
    return {
      ok: false,
      error: `Unable to read '${targetCheck.relPath}': ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }

  const ext = path.extname(targetCheck.relPath).toLowerCase();
  const isBinary = buf.subarray(0, Math.min(buf.length, 4096)).includes(0);
  const metadata = {
    ok: true,
    path: targetCheck.relPath,
    extension: ext || '(none)',
    sizeBytes: stat.size,
    isBinary,
    mimeType: inferMimeGuess(ext, isBinary),
  };

  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    metadata.kind = 'image/png';
    metadata.width = buf.readUInt32BE(16);
    metadata.height = buf.readUInt32BE(20);
  } else if (
    buf.length >= 10 &&
    (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a')
  ) {
    metadata.kind = 'image/gif';
    metadata.width = buf.readUInt16LE(6);
    metadata.height = buf.readUInt16LE(8);
  } else if (buf.length >= 26 && buf.toString('ascii', 0, 2) === 'BM') {
    metadata.kind = 'image/bmp';
    metadata.width = Math.abs(buf.readInt32LE(18));
    metadata.height = Math.abs(buf.readInt32LE(22));
  } else if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    metadata.kind = 'image/jpeg';
    const dims = parseJpegDimensions(buf);
    if (dims) {
      metadata.width = dims.width;
      metadata.height = dims.height;
    }
  } else if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    metadata.kind = 'image/webp';
    const dims = parseWebpDimensions(buf);
    if (dims) {
      metadata.width = dims.width;
      metadata.height = dims.height;
    }
  } else if (buf.toString('ascii', 0, 5) === '%PDF-') {
    metadata.kind = 'application/pdf';
    const verMatch = /^%PDF-(\d+\.\d+)/.exec(buf.toString('ascii', 0, 16));
    if (verMatch) metadata.pdfVersion = verMatch[1];
    if (stat.size <= 4 * 1024 * 1024) {
      try {
        const pdfText = fs.readFileSync(targetCheck.targetPath, 'latin1');
        const pageMatches = pdfText.match(/\/Type\s*\/Page\b(?!s)/g);
        metadata.pageCountEstimate = pageMatches ? pageMatches.length : 0;
      } catch {
        // optional estimate only
      }
    }
  } else if (!isBinary) {
    const headText = buf.toString('utf8');
    const lines = headText === '' ? [] : headText.split(/\r?\n/);
    metadata.sampledLines = lines.length;
    if (ext === '.svg') {
      metadata.kind = 'image/svg+xml';
      const vb = /viewBox=["']([^"']+)["']/i.exec(headText);
      const w = /\bwidth=["']([^"']+)["']/i.exec(headText);
      const h = /\bheight=["']([^"']+)["']/i.exec(headText);
      if (vb) metadata.viewBox = vb[1];
      if (w) metadata.width = w[1];
      if (h) metadata.height = h[1];
    } else if (ext === '.csv' || ext === '.tsv') {
      metadata.kind = ext === '.csv' ? 'csv' : 'tsv';
      const sep = ext === '.csv' ? ',' : '\t';
      if (lines.length > 0) {
        metadata.columns = lines[0].split(sep).map((c) => c.trim().replace(/^"|"$/g, '')).slice(0, 30);
      }
    } else if (ext === '.json' && stat.size <= MAX_WRITE_BYTES) {
      metadata.kind = 'json';
      try {
        const parsed = JSON.parse(fs.readFileSync(targetCheck.targetPath, 'utf8'));
        if (Array.isArray(parsed)) {
          metadata.jsonType = 'array';
          metadata.length = parsed.length;
        } else if (parsed && typeof parsed === 'object') {
          metadata.jsonType = 'object';
          metadata.topLevelKeys = Object.keys(parsed).slice(0, 30);
        } else {
          metadata.jsonType = typeof parsed;
        }
      } catch {
        metadata.jsonValid = false;
      }
    }
  }

  return metadata;
}

function revertProjectChanges({ rootDir, steps = 1, filePath = '', approved }) {
  if (approved !== true) {
    return {
      ok: false,
      error: 'Explicit user Allow confirmation is required before reverting local project file changes.',
    };
  }
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  let pathFilter = '';
  if (typeof filePath === 'string' && filePath.trim()) {
    const filterCheck = validateScopedCandidateUnderRoot(rootCheck.root, filePath);
    if (!filterCheck.ok) return filterCheck;
    pathFilter = filterCheck.relPath;
  }

  const stack = projectMutationSnapshots.get(rootCheck.root) || [];
  const requestedSteps = Math.max(1, Math.min(10, Math.floor(Number(steps) || 1)));
  if (stack.length === 0) {
    return {
      ok: false,
      error: 'No recorded project edits or deletions are available to revert for this folder.',
    };
  }

  const toRevertIndices = [];
  for (let i = stack.length - 1; i >= 0 && toRevertIndices.length < requestedSteps; i--) {
    const snap = stack[i];
    if (
      !pathFilter ||
      snap.primaryPath === pathFilter ||
      snap.previousFiles.some((f) => f.relPath === pathFilter)
    ) {
      toRevertIndices.push(i);
    }
  }
  if (toRevertIndices.length === 0) {
    return {
      ok: false,
      error: `No recorded changes matched '${pathFilter}' in rollback history.`,
    };
  }

  const restoredPaths = [];
  const deletedPaths = [];
  const revertedIdxSet = new Set();

  try {
    for (const idx of toRevertIndices) {
      const snap = stack[idx];
      for (const prev of snap.previousFiles) {
        const check = validateScopedCandidateUnderRoot(rootCheck.root, prev.relPath);
        if (!check.ok) {
          return {
            ok: false,
            error: `Cannot revert '${prev.relPath}': ${check.error}`,
          };
        }
        if (fs.existsSync(check.targetPath) && fs.lstatSync(check.targetPath).isSymbolicLink()) {
          return {
            ok: false,
            error: `Access denied: refusing to revert symbolic link '${check.relPath}'.`,
          };
        }
        if (prev.existed) {
          fs.mkdirSync(path.dirname(check.targetPath), { recursive: true });
          const realParent = canonicalizeRealPath(path.dirname(check.targetPath));
          if (!isInsideRoot(rootCheck.root, realParent)) {
            return {
              ok: false,
              error: `Access denied: rollback parent for '${check.relPath}' resolves outside project root.`,
            };
          }
          fs.writeFileSync(check.targetPath, prev.contentBuffer);
          restoredPaths.push(check.relPath);
        } else if (fs.existsSync(check.targetPath)) {
          fs.unlinkSync(check.targetPath);
          deletedPaths.push(check.relPath);
        }
      }
      revertedIdxSet.add(idx);
    }
  } catch (err) {
    return {
      ok: false,
      error: `Rollback failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const remaining = stack.filter((_, idx) => !revertedIdxSet.has(idx));
  projectMutationSnapshots.set(rootCheck.root, remaining);

  return {
    ok: true,
    revertedCount: toRevertIndices.length,
    restoredPaths,
    deletedPaths,
    remainingSnapshots: remaining.length,
  };
}

const MAX_ACTIVE_WEBAPPS = 6;
const DEFAULT_WEBAPP_STARTUP_TIMEOUT_MS = 18_000;
const MAX_WEBAPP_STARTUP_TIMEOUT_MS = 35_000;
const MAX_WEBAPP_LOG_LINES = 140;
const activeWebApps = new Map();
let webAppSeq = 0;

const STATIC_MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function appendWebAppLog(instance, rawText, prefix = '') {
  if (!rawText) return;
  const lines = String(rawText).replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const clean = line.trimEnd();
    if (!clean) continue;
    instance.logs.push(prefix ? `${prefix}${clean}` : clean);
    if (instance.logs.length > MAX_WEBAPP_LOG_LINES) {
      instance.logs.shift();
    }
  }
}

const MAX_WEBAPP_CONSOLE_ENTRIES = 60;
const WEBAPP_CONSOLE_HOOK_MARKER = '__lowconPreviewHooked';
const WEBAPP_CONSOLE_HOOK_SCRIPT = `<script>(function(){if(window.${WEBAPP_CONSOLE_HOOK_MARKER})return;window.${WEBAPP_CONSOLE_HOOK_MARKER}=true;function fmt(a){try{if(a&&typeof a==='object'){if(a.message&&a.stack)return String(a.message);return JSON.stringify(a);}return String(a);}catch(_){return '[unserializable]';}}function send(lvl,msg,src,line){var m=String(msg||'').trim();if(!m)return;if(m.length>600)m=m.slice(0,600);var p={level:lvl,message:m,source:src?String(src).slice(0,240):'',line:line>0?line:undefined,timestamp:Date.now()};try{if(window.parent&&window.parent!==window){window.parent.postMessage({source:'lowcon-preview-console',level:p.level,message:p.message,sourceFile:p.source,line:p.line,timestamp:p.timestamp},'*');}}catch(_){}try{fetch('/__lowcon_preview_log',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p),keepalive:true}).catch(function(){});}catch(_){}}window.addEventListener('error',function(e){if(e&&e.target&&e.target!==window){var t=e.target;var u=t.src||t.href||'';if(u&&String(u).indexOf('/__lowcon_preview_log')===-1){send('error','Failed to load '+(t.tagName||'resource').toLowerCase()+': '+u,u,0);}return;}send('error',(e&&(e.message||(e.error&&e.error.message)))||'Uncaught script error',e&&e.filename,e&&e.lineno);},true);window.addEventListener('unhandledrejection',function(e){var r=e?e.reason:null;send('error','Unhandled promise rejection: '+fmt(r),'',0);});var oe=console.error;if(typeof oe==='function'){console.error=function(){try{var parts=[];for(var i=0;i<arguments.length;i++)parts.push(fmt(arguments[i]));send('error',parts.join(' '),'',0);}catch(_){}return oe.apply(console,arguments);};}var ow=console.warn;if(typeof ow==='function'){console.warn=function(){try{var parts=[];for(var i=0;i<arguments.length;i++)parts.push(fmt(arguments[i]));send('warning',parts.join(' '),'',0);}catch(_){}return ow.apply(console,arguments);};}})();</script>`;

function injectPreviewConsoleHook(html) {
  if (typeof html !== 'string' || html.includes(WEBAPP_CONSOLE_HOOK_MARKER)) {
    return html;
  }
  const headMatch = /<head(?:\s[^>]*)?>/i.exec(html);
  if (headMatch) {
    const idx = headMatch.index + headMatch[0].length;
    return `${html.slice(0, idx)}${WEBAPP_CONSOLE_HOOK_SCRIPT}${html.slice(idx)}`;
  }
  const doctypeMatch = /<!doctype[^>]*>/i.exec(html);
  if (doctypeMatch) {
    const idx = doctypeMatch.index + doctypeMatch[0].length;
    return `${html.slice(0, idx)}${WEBAPP_CONSOLE_HOOK_SCRIPT}${html.slice(idx)}`;
  }
  return `${WEBAPP_CONSOLE_HOOK_SCRIPT}${html}`;
}

function appendWebAppConsoleEntry(instance, rawEntry) {
  if (!instance || !rawEntry) return null;
  const level = rawEntry.level === 'warning' ? 'warning' : 'error';
  const message = String(rawEntry.message || '').trim().slice(0, 600);
  if (!message) return null;
  const source = typeof rawEntry.source === 'string' ? rawEntry.source.trim().slice(0, 240) : '';
  const line =
    typeof rawEntry.line === 'number' && Number.isFinite(rawEntry.line) && rawEntry.line > 0
      ? Math.floor(rawEntry.line)
      : undefined;
  const timestamp =
    typeof rawEntry.timestamp === 'number' && Number.isFinite(rawEntry.timestamp)
      ? rawEntry.timestamp
      : Date.now();
  if (!Array.isArray(instance.consoleEntries)) {
    instance.consoleEntries = [];
  }
  const recent = instance.consoleEntries.slice(-5);
  const isDuplicate = recent.some(
    (item) =>
      item.level === level &&
      item.message === message &&
      Math.abs(timestamp - item.timestamp) < 1500,
  );
  if (isDuplicate) return null;
  const entry = {
    level,
    message,
    ...(source ? { source } : {}),
    ...(line !== undefined ? { line } : {}),
    timestamp,
  };
  instance.consoleEntries.push(entry);
  while (instance.consoleEntries.length > MAX_WEBAPP_CONSOLE_ENTRIES) {
    instance.consoleEntries.shift();
  }
  return entry;
}

function recordWebAppConsoleEntry({ id, origin, level, message, source, line, timestamp }) {
  let instance = null;
  if (typeof id === 'string' && id.trim()) {
    instance = activeWebApps.get(id.trim()) || null;
  }
  if (!instance && typeof origin === 'string' && origin.trim()) {
    const cleanOrigin = origin.trim().replace(/\/+$/, '');
    for (const candidate of activeWebApps.values()) {
      if (candidate.baseUrl === cleanOrigin) {
        instance = candidate;
        break;
      }
    }
  }
  if (!instance) {
    return { ok: false, error: 'Web app preview session not found.' };
  }
  const entry = appendWebAppConsoleEntry(instance, { level, message, source, line, timestamp });
  return {
    ok: true,
    id: instance.id,
    recorded: Boolean(entry),
    consoleEntries: instance.consoleEntries.slice(-MAX_WEBAPP_CONSOLE_ENTRIES),
  };
}

function clearWebAppConsoleEntries({ id }) {
  if (typeof id !== 'string' || !id.trim()) {
    return { ok: false, error: 'Web app id is required.' };
  }
  const instance = activeWebApps.get(id.trim());
  if (!instance) {
    return { ok: false, error: 'Web app preview session not found.' };
  }
  instance.consoleEntries = [];
  return { ok: true, id: instance.id, consoleEntries: [] };
}

function normalizeWebAppEntryPath(rawPath, rootDir = '') {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return '/';
  let clean = rawPath.trim().replace(/\\/g, '/');
  if (/^https?:\/\//i.test(clean)) {
    try {
      const parsed = new URL(clean);
      clean = `${parsed.pathname || '/'}${parsed.search || ''}${parsed.hash || ''}`;
    } catch {
      clean = '/';
    }
  }
  const match = clean.match(/^([^?#]*)(.*)$/);
  let pathnamePart = match ? match[1] : clean;
  const suffixPart = match ? match[2] : '';

  if (rootDir) {
    const winDriveCandidate = pathnamePart.replace(/^\/+(?=[a-zA-Z]:\/)/, '');
    if (/^[a-zA-Z]:\//.test(winDriveCandidate)) {
      const normRoot = path.resolve(rootDir);
      const normTarget = path.resolve(winDriveCandidate);
      if (isInsideRoot(normRoot, normTarget)) {
        pathnamePart = normalizeSlashes(path.relative(normRoot, normTarget));
      }
    }
  }

  let normalizedPath = path.posix.normalize(`/${pathnamePart.replace(/^\/+/, '')}`);
  if (!normalizedPath || normalizedPath === '/.' || normalizedPath === '.') {
    normalizedPath = '/';
  }
  if (!normalizedPath.startsWith('/')) {
    normalizedPath = `/${normalizedPath}`;
  }
  if (normalizedPath.startsWith('//')) {
    normalizedPath = `/${normalizedPath.replace(/^\/+/, '')}`;
  }
  return `${normalizedPath}${suffixPart}` || '/';
}

function inferWebAppTitle({ title, entryPath, rootDir, command }) {
  if (typeof title === 'string' && title.trim()) {
    return title.trim().slice(0, 48);
  }
  if (entryPath && entryPath !== '/') {
    const cleanBase = entryPath.split(/[?#]/)[0].split('/').filter(Boolean).pop();
    if (cleanBase && cleanBase.toLowerCase() !== 'index.html') {
      return cleanBase.replace(/\.[^.]+$/, '').slice(0, 36) || cleanBase.slice(0, 36);
    }
  }
  if (typeof rootDir === 'string' && rootDir.trim()) {
    const dirName = path.basename(rootDir.trim().replace(/[\\/]+$/, ''));
    if (dirName) return dirName.slice(0, 36);
  }
  if (typeof command === 'string' && command.trim()) {
    const first = command.trim().split(/\s+/).slice(0, 2).join(' ');
    if (first) return first.slice(0, 36);
  }
  return 'Web App';
}

function sanitizeWebAppSandboxRelPath(rawName) {
  const clean = String(rawName || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s && s !== '.' && s !== '..')
    .map((s) => s.replace(/[\0<>:"|?*]/g, '_').trim())
    .filter(Boolean);
  return clean.length > 0 ? clean.join('/') : null;
}

function allocateFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const addr = probe.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      probe.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error('Failed to allocate a free localhost port.'));
      });
    });
  });
}

function checkTcpConnect(host, port, timeoutMs = 280) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
  });
}

async function probeLoopbackPort(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  if (await checkTcpConnect('127.0.0.1', port)) {
    return { host: '127.0.0.1', port };
  }
  if (await checkTcpConnect('::1', port)) {
    return { host: 'localhost', port };
  }
  return null;
}

function probeHttpStatus(host, port, reqPath, timeoutMs = 600) {
  return new Promise((resolve) => {
    const req = http.get(
      {
        host: host === 'localhost' ? '::1' : host,
        port,
        path: reqPath || '/',
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode || 0);
      },
    );
    req.on('timeout', () => {
      try {
        req.destroy();
      } catch {
        // ignore
      }
      resolve(0);
    });
    req.on('error', () => resolve(0));
  });
}

function extractCandidatePortsFromOutput(text) {
  const ports = [];
  if (!text) return ports;
  const urlRe = /https?:\/\/(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::\]|::1):(\d{2,5})/gi;
  let match;
  while ((match = urlRe.exec(text)) !== null) {
    const p = Number(match[1]);
    if (Number.isInteger(p) && p >= 1 && p <= 65535 && !ports.includes(p)) {
      ports.push(p);
    }
  }
  const portLineRe =
    /(?:listening|running|serving|started|bound|ready|server)[^\r\n]{0,60}?(?:port\s*[:=]?\s*|:)(\d{2,5})\b/gi;
  while ((match = portLineRe.exec(text)) !== null) {
    const p = Number(match[1]);
    if (Number.isInteger(p) && p >= 1024 && p <= 65535 && !ports.includes(p)) {
      ports.push(p);
    }
  }
  return ports;
}

function killChildProcessTree(child) {
  if (!child) return;
  const pid = child.pid;
  if (process.platform === 'win32') {
    if (typeof pid === 'number' && pid > 0) {
      try {
        const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
        killer.unref();
      } catch {
        // fallback below
      }
    }
    try {
      child.kill();
    } catch {
      // ignore
    }
    return;
  }
  try {
    if (typeof pid === 'number' && pid > 0) {
      process.kill(-pid, 'SIGTERM');
      setTimeout(() => {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          // already exited
        }
      }, 650).unref();
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }
  }
}

function killChildProcessTreeAndWait(child, timeoutMs = 1500) {
  if (!child) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        child.stdout?.destroy();
        child.stderr?.destroy();
      } catch {
        // ignore
      }
      try {
        child.unref();
      } catch {
        // ignore
      }
      resolve();
    };

    if (child.exitCode !== null || child.killed) {
      finish();
      return;
    }

    child.once('close', finish);
    timer = setTimeout(finish, timeoutMs);
    timer.unref();

    const pid = child.pid;
    if (process.platform === 'win32') {
      if (typeof pid === 'number' && pid > 0) {
        try {
          const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          });
          killer.once('close', () => {
            // Give Windows handle cleanup a tiny tick before resolving if close already pending
            setTimeout(finish, 30).unref();
          });
          killer.unref();
        } catch {
          try {
            child.kill();
          } catch {
            // ignore
          }
        }
      } else {
        try {
          child.kill();
        } catch {
          // ignore
        }
      }
      return;
    }

    killChildProcessTree(child);
  });
}

function killChildProcessTreeSync(child) {
  if (!child) return;
  const pid = child.pid;
  if (typeof pid !== 'number' || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } catch {
      // ignore
    }
    try {
      child.kill();
    } catch {
      // ignore
    }
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  }
}

function serializeWebAppInstance(instance) {
  return {
    id: instance.id,
    title: instance.title,
    command: instance.command,
    rootDir: instance.rootDir,
    port: instance.port,
    host: instance.host,
    entryPath: instance.entryPath,
    baseUrl: instance.baseUrl,
    url: instance.url,
    status: instance.status,
    startedAt: instance.startedAt,
    exitCode: instance.exitCode,
    error: instance.error,
    logs: instance.logs.slice(-80),
    consoleEntries: Array.isArray(instance.consoleEntries)
      ? instance.consoleEntries.slice(-MAX_WEBAPP_CONSOLE_ENTRIES)
      : [],
  };
}

async function stopWebAppInstance(instance) {
  if (!instance) return { ok: false, error: 'Web app instance not found.' };
  instance.manualStop = true;
  if (instance.status === 'running' || instance.status === 'starting') {
    instance.status = 'stopped';
  }
  if (instance.staticServer) {
    await new Promise((resolve) => {
      try {
        if (typeof instance.staticServer.closeAllConnections === 'function') {
          instance.staticServer.closeAllConnections();
        }
        instance.staticServer.close(() => resolve());
      } catch {
        resolve();
      }
    });
    instance.staticServer = null;
  }
  if (instance.child) {
    const childToStop = instance.child;
    instance.child = null;
    await killChildProcessTreeAndWait(childToStop);
  }
  if (instance.tempDir) {
    try {
      fs.rmSync(instance.tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
    instance.tempDir = null;
  }
  activeWebApps.delete(instance.id);
  return { ok: true, id: instance.id, stopped: true };
}

async function stopWebAppPreview({ id }) {
  if (typeof id !== 'string' || !id.trim()) {
    return { ok: false, error: 'Web app id is required.' };
  }
  const instance = activeWebApps.get(id.trim());
  if (!instance) {
    return { ok: true, id: id.trim(), stopped: false, alreadyStopped: true };
  }
  return stopWebAppInstance(instance);
}

async function stopAllWebAppPreviews() {
  const instances = [...activeWebApps.values()];
  await Promise.all(instances.map((inst) => stopWebAppInstance(inst)));
  return { ok: true, stoppedCount: instances.length };
}

function getWebAppPreviewStatus({ id }) {
  if (typeof id !== 'string' || !id.trim()) {
    return { ok: false, error: 'Web app id is required.' };
  }
  const instance = activeWebApps.get(id.trim());
  if (!instance) {
    return { ok: false, error: 'Web app preview session not found.' };
  }
  return { ok: true, app: serializeWebAppInstance(instance) };
}

function listWebAppPreviews() {
  return {
    ok: true,
    apps: [...activeWebApps.values()].map(serializeWebAppInstance),
  };
}

function cleanupWebAppsOnProcessExit() {
  for (const instance of activeWebApps.values()) {
    if (instance.staticServer) {
      try {
        instance.staticServer.close();
      } catch {
        // ignore
      }
    }
    if (instance.child) {
      killChildProcessTreeSync(instance.child);
    }
    if (instance.tempDir) {
      try {
        fs.rmSync(instance.tempDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }
  activeWebApps.clear();
}

process.once('exit', cleanupWebAppsOnProcessExit);

function createStaticWebAppServer(realCwd, instance) {
  const server = http.createServer((req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'POST' && reqUrl.pathname === '/__lowcon_preview_log') {
        const chunks = [];
        let total = 0;
        let overflowed = false;
        req.on('data', (chunk) => {
          total += chunk.length;
          if (total > 4096) {
            overflowed = true;
            return;
          }
          chunks.push(chunk);
        });
        req.on('end', () => {
          if (!overflowed) {
            try {
              const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              appendWebAppConsoleEntry(instance, body);
            } catch {
              // ignore malformed telemetry payload
            }
          }
          res.statusCode = 204;
          res.end();
        });
        req.on('error', () => {
          if (!res.writableEnded) {
            res.statusCode = 204;
            res.end();
          }
        });
        return;
      }

      let relPath = decodeURIComponent(reqUrl.pathname || '/');
      if (relPath === '/' || !relPath) {
        relPath = '/index.html';
      }
      const normalizedRel = relPath.replace(/^\/+/, '');
      let targetPath = path.resolve(realCwd, normalizedRel);
      if (!isInsideRoot(realCwd, targetPath)) {
        res.statusCode = 403;
        res.end('Forbidden');
        appendWebAppLog(instance, `${req.method || 'GET'} ${reqUrl.pathname} 403`);
        return;
      }

      if (fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory()) {
        const dirIndex = path.join(targetPath, 'index.html');
        if (fs.existsSync(dirIndex) && isInsideRoot(realCwd, dirIndex)) {
          targetPath = dirIndex;
        }
      }

      if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Not Found');
        appendWebAppLog(instance, `${req.method || 'GET'} ${reqUrl.pathname} 404`);
        return;
      }

      const ext = path.extname(targetPath).toLowerCase();
      res.statusCode = 200;
      res.setHeader('Content-Type', STATIC_MIME_TYPES[ext] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-store');
      if (ext === '.html' || ext === '.htm') {
        const rawHtml = fs.readFileSync(targetPath, 'utf8');
        const injectedHtml = injectPreviewConsoleHook(rawHtml);
        res.end(injectedHtml);
      } else {
        fs.createReadStream(targetPath).pipe(res);
      }
      appendWebAppLog(instance, `${req.method || 'GET'} ${reqUrl.pathname} 200`);
    } catch (err) {
      res.statusCode = 500;
      res.end('Internal Server Error');
      appendWebAppLog(instance, `Static server error: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  return server;
}

async function startWebAppPreview({
  command = '',
  rootDir = '',
  sessionFiles = [],
  port,
  entryPath = '/',
  title = '',
  approved,
  startupTimeoutMs = DEFAULT_WEBAPP_STARTUP_TIMEOUT_MS,
}) {
  if (approved !== true) {
    return {
      ok: false,
      error: 'Explicit user Allow approval is required before launching a localhost web app preview.',
    };
  }

  const trimmedCmd = typeof command === 'string' ? command.trim() : '';
  if (trimmedCmd && (trimmedCmd.length > 500 || trimmedCmd.includes('\0') || /[\r\n]/.test(trimmedCmd))) {
    return { ok: false, error: 'Invalid server command string for preview_webapp.' };
  }

  const requestedPort =
    port !== undefined && port !== null && Number.isFinite(Number(port))
      ? Math.floor(Number(port))
      : null;
  if (requestedPort !== null && (requestedPort < 1024 || requestedPort > 65535)) {
    return { ok: false, error: 'Requested port must be between 1024 and 65535.' };
  }

  let cwd;
  let tempDir = null;
  let scopeLabel;

  if (typeof rootDir === 'string' && rootDir.trim()) {
    const rootCheck = validateProjectRoot(rootDir);
    if (!rootCheck.ok) return rootCheck;
    cwd = rootCheck.root;
    scopeLabel = rootCheck.root;
  } else {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-webapp-'));
    cwd = tempDir;
    scopeLabel = 'ephemeral-session-sandbox';
    if (Array.isArray(sessionFiles)) {
      for (const item of sessionFiles.slice(0, 48)) {
        if (!item || typeof item.filename !== 'string' || typeof item.content !== 'string') continue;
        const safeRel = sanitizeWebAppSandboxRelPath(item.filename);
        if (!safeRel) continue;
        if (Buffer.byteLength(item.content, 'utf8') > MAX_WRITE_BYTES) continue;
        const targetFile = path.resolve(tempDir, safeRel);
        if (!isInsideRoot(tempDir, targetFile)) continue;
        try {
          fs.mkdirSync(path.dirname(targetFile), { recursive: true });
          fs.writeFileSync(targetFile, item.content, 'utf8');
        } catch {
          // ignore individual file errors
        }
      }
    }
  }

  const cleanupTempIfNeeded = () => {
    if (tempDir) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
      tempDir = null;
    }
  };

  let effectiveCmd = trimmedCmd;
  let normalizedEntryPath = normalizeWebAppEntryPath(entryPath, cwd);

  if (effectiveCmd && /^(?:node|python|python3|py|tsx|bun|deno)$/i.test(effectiveCmd)) {
    const relScript = normalizedEntryPath.replace(/^\/+/, '').split(/[?#]/)[0];
    const absScript = relScript ? path.resolve(cwd, relScript) : '';
    if (
      absScript &&
      isInsideRoot(cwd, absScript) &&
      fs.existsSync(absScript) &&
      fs.statSync(absScript).isFile() &&
      /\.(?:[cm]?js|[cm]?ts|py)$/i.test(absScript)
    ) {
      effectiveCmd = `${effectiveCmd} "${relScript}"`;
      normalizedEntryPath = '/';
    } else {
      cleanupTempIfNeeded();
      return {
        ok: false,
        error: `Command "${effectiveCmd}" is missing the server script filename (e.g. "${effectiveCmd} server.js").`,
      };
    }
  }

  // Stop any existing server for the exact same project root + command (or requestedPort) so restarts are clean
  const existingToStop = [...activeWebApps.values()].filter(
    (inst) =>
      (inst.rootDir === cwd && inst.command === (effectiveCmd || 'static-server')) ||
      (requestedPort !== null && inst.port === requestedPort),
  );
  if (existingToStop.length > 0) {
    await Promise.all(existingToStop.map((inst) => stopWebAppInstance(inst)));
  }

  // Enforce bounded active webapps to prevent resource exhaustion
  while (activeWebApps.size >= MAX_ACTIVE_WEBAPPS) {
    const oldest = activeWebApps.values().next().value;
    if (!oldest) break;
    await stopWebAppInstance(oldest);
  }

  const appId = `webapp_${++webAppSeq}`;
  const displayTitle = inferWebAppTitle({
    title,
    entryPath: normalizedEntryPath,
    rootDir: typeof rootDir === 'string' && rootDir.trim() ? rootDir : '',
    command: effectiveCmd,
  });

  // Mode A: Built-in static localhost server when no command is provided
  if (!effectiveCmd) {
    try {
      const filesInCwd = fs.readdirSync(cwd);
      const relEntry = normalizedEntryPath.replace(/^\/+/, '').split(/[?#]/)[0];
      const absEntry = relEntry ? path.resolve(cwd, relEntry) : cwd;

      if (relEntry && isInsideRoot(cwd, absEntry) && fs.existsSync(absEntry)) {
        const entryStat = fs.statSync(absEntry);
        if (entryStat.isDirectory()) {
          const dirFiles = fs.readdirSync(absEntry);
          const dirHtml = dirFiles.includes('index.html')
            ? 'index.html'
            : dirFiles.find((name) => /\.(html?|htm)$/i.test(name));
          if (dirHtml) {
            normalizedEntryPath = `/${relEntry.replace(/\/+$/, '')}/${dirHtml}`;
          }
        } else if (entryStat.isFile() && !/\.(html?|htm|svg)$/i.test(absEntry)) {
          // If a model passed a backend script path like "/clicker-app/server.js" without `command`,
          // prefer a sibling index.html / HTML entry in that folder instead of rendering raw JS/PY text.
          const parentDir = path.dirname(absEntry);
          const siblingFiles = fs.readdirSync(parentDir);
          const siblingHtml = siblingFiles.includes('index.html')
            ? 'index.html'
            : siblingFiles.find((name) => /\.(html?|htm)$/i.test(name));
          if (siblingHtml) {
            const relParent = normalizeSlashes(path.relative(cwd, parentDir)).replace(/\/+$/, '');
            normalizedEntryPath = relParent ? `/${relParent}/${siblingHtml}` : `/${siblingHtml}`;
          }
        }
      }

      const hasIndexHtml = fs.existsSync(path.join(cwd, 'index.html'));
      if (normalizedEntryPath === '/' && !hasIndexHtml) {
        const firstHtml = filesInCwd.find((name) => /\.(html?|htm)$/i.test(name));
        if (firstHtml) {
          normalizedEntryPath = `/${firstHtml}`;
        } else if (filesInCwd.length === 0) {
          cleanupTempIfNeeded();
          return {
            ok: false,
            error: 'No files or server command found to preview.',
          };
        }
      }
    } catch (err) {
      cleanupTempIfNeeded();
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const instance = {
      id: appId,
      title: displayTitle,
      command: 'static-server',
      rootDir: cwd,
      tempDir,
      port: 0,
      host: '127.0.0.1',
      entryPath: normalizedEntryPath,
      baseUrl: '',
      url: '',
      child: null,
      staticServer: null,
      status: 'starting',
      startedAt: Date.now(),
      exitCode: null,
      error: null,
      manualStop: false,
      logs: [`Serving static files from ${scopeLabel}`],
      consoleEntries: [],
    };

    const staticServer = createStaticWebAppServer(cwd, instance);
    instance.staticServer = staticServer;

    try {
      await new Promise((resolve, reject) => {
        staticServer.once('error', reject);
        staticServer.listen(0, '127.0.0.1', () => {
          staticServer.removeListener('error', reject);
          resolve();
        });
      });
    } catch (err) {
      cleanupTempIfNeeded();
      return {
        ok: false,
        error: `Failed to start static preview server: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    const addr = staticServer.address();
    const boundPort = addr && typeof addr === 'object' ? addr.port : 0;
    instance.port = boundPort;
    instance.baseUrl = `http://127.0.0.1:${boundPort}`;
    instance.url = `${instance.baseUrl}${normalizedEntryPath}`;
    instance.status = 'running';
    appendWebAppLog(instance, `Listening at ${instance.url}`);
    activeWebApps.set(instance.id, instance);

    return {
      ok: true,
      app: serializeWebAppInstance(instance),
    };
  }

  // Mode B: Launch agent-specified backend/dev server command
  let assignedPort;
  try {
    assignedPort = requestedPort ?? (await allocateFreeLoopbackPort());
  } catch (err) {
    cleanupTempIfNeeded();
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const instance = {
    id: appId,
    title: displayTitle,
    command: effectiveCmd,
    rootDir: cwd,
    tempDir,
    port: assignedPort,
    host: '127.0.0.1',
    entryPath: normalizedEntryPath,
    baseUrl: '',
    url: '',
    child: null,
    staticServer: null,
    status: 'starting',
    startedAt: Date.now(),
    exitCode: null,
    error: null,
    manualStop: false,
    logs: [`$ ${effectiveCmd}`],
    consoleEntries: [],
  };

  const useDetachedGroup = process.platform !== 'win32';
  const child = spawn(effectiveCmd, {
    cwd,
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: useDetachedGroup,
    windowsHide: true,
    env: {
      ...process.env,
      PORT: String(assignedPort),
      HOST: '127.0.0.1',
      BROWSER: 'none',
      CI: 'true',
      NO_COLOR: '1',
      FORCE_COLOR: '0',
      PYTHONUNBUFFERED: '1',
      PYTHONDONTWRITEBYTECODE: '1',
    },
  });
  instance.child = child;

  const detectedPorts = [];
  const rawStartupTimeout = Math.max(
    3000,
    Math.min(
      MAX_WEBAPP_STARTUP_TIMEOUT_MS,
      Math.floor(Number(startupTimeoutMs) || DEFAULT_WEBAPP_STARTUP_TIMEOUT_MS),
    ),
  );

  let exited = false;
  let exitCode = null;
  let spawnError = null;
  const stdoutChunks = [];
  const stderrChunks = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;

  const recordPortsFromChunk = (chunk) => {
    const text = chunk.toString('utf8');
    for (const p of extractCandidatePortsFromOutput(text)) {
      if (!detectedPorts.includes(p)) {
        detectedPorts.push(p);
      }
    }
    return text;
  };

  child.stdout?.on('data', (chunk) => {
    if (stdoutBytes < MAX_CHECK_CAPTURE_BYTES) {
      const slice = chunk.subarray(0, MAX_CHECK_CAPTURE_BYTES - stdoutBytes);
      stdoutChunks.push(slice);
      stdoutBytes += slice.length;
    }
    const text = recordPortsFromChunk(chunk);
    appendWebAppLog(instance, text);
  });

  child.stderr?.on('data', (chunk) => {
    if (stderrBytes < MAX_CHECK_CAPTURE_BYTES) {
      const slice = chunk.subarray(0, MAX_CHECK_CAPTURE_BYTES - stderrBytes);
      stderrChunks.push(slice);
      stderrBytes += slice.length;
    }
    const text = recordPortsFromChunk(chunk);
    appendWebAppLog(instance, text);
  });

  child.on('error', (err) => {
    spawnError = err.message;
    appendWebAppLog(instance, `Process error: ${err.message}`);
  });

  child.on('close', (code) => {
    exited = true;
    exitCode = typeof code === 'number' ? code : 1;
    instance.exitCode = exitCode;
    if (!instance.manualStop && instance.status === 'running') {
      instance.status = exitCode === 0 ? 'stopped' : 'error';
      if (exitCode !== 0 && !instance.error) {
        instance.error = `Server exited unexpectedly with code ${exitCode}.`;
      }
      appendWebAppLog(instance, `Server exited (code ${exitCode}).`);
    }
  });

  const startedDeadline = Date.now() + rawStartupTimeout;
  let readyEndpoint = null;

  while (Date.now() < startedDeadline) {
    if (exited) {
      // Allow a brief moment for final buffered stdio chunks
      await new Promise((r) => setTimeout(r, 80));
      break;
    }

    const candidates = [...detectedPorts];
    if (requestedPort !== null && !candidates.includes(requestedPort)) {
      candidates.push(requestedPort);
    }
    if (!candidates.includes(assignedPort)) {
      candidates.push(assignedPort);
    }

    for (const candidatePort of candidates) {
      const hit = await probeLoopbackPort(candidatePort);
      if (hit) {
        readyEndpoint = hit;
        break;
      }
    }
    if (readyEndpoint) break;

    await new Promise((r) => setTimeout(r, 160));
  }

  if (!readyEndpoint) {
    await killChildProcessTreeAndWait(child);
    instance.child = null;
    cleanupTempIfNeeded();
    const stdoutText = Buffer.concat(stdoutChunks).toString('utf8').trim();
    const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim();
    const reason = exited
      ? `Server process exited before listening on a localhost port (exit code ${exitCode ?? 1}).`
      : spawnError
        ? `Failed to launch server process: ${spawnError}`
        : `Timed out after ${Math.round(rawStartupTimeout / 1000)}s waiting for server to listen on localhost.`;
    return {
      ok: false,
      error: reason,
      exitCode,
      stdout: truncateCheckOutput(stdoutText, 1800).text,
      stderr: truncateCheckOutput(stderrText, 1800).text,
    };
  }

  instance.port = readyEndpoint.port;
  instance.host = readyEndpoint.host;
  instance.baseUrl = `http://${readyEndpoint.host}:${readyEndpoint.port}`;
  if (normalizedEntryPath !== '/') {
    const entryStatus = await probeHttpStatus(readyEndpoint.host, readyEndpoint.port, normalizedEntryPath);
    if (entryStatus >= 400 || entryStatus === 0) {
      const rootStatus = await probeHttpStatus(readyEndpoint.host, readyEndpoint.port, '/');
      if (rootStatus >= 200 && rootStatus < 400) {
        appendWebAppLog(
          instance,
          `[LowCon] Entry "${normalizedEntryPath}" returned HTTP ${entryStatus || 'no response'}; falling back to "/" (HTTP ${rootStatus}).`,
        );
        normalizedEntryPath = '/';
      }
    }
  }
  instance.entryPath = normalizedEntryPath;
  instance.url = `${instance.baseUrl}${normalizedEntryPath}`;
  instance.status = 'running';
  activeWebApps.set(instance.id, instance);

  return {
    ok: true,
    app: serializeWebAppInstance(instance),
  };
}

module.exports = {
  IGNORED_DIR_NAMES,
  MAX_READ_LINES,
  HARD_MAX_READ_LINES,
  MAX_LIST_ENTRIES,
  MAX_SEARCH_MATCHES,
  MAX_CHECK_RETURN_CHARS,
  validateProjectRoot,
  resolveScopedPath,
  listProjectFiles,
  findFilesInProject,
  outlineProjectFile,
  readProjectFileLines,
  readProjectFilesBatch,
  readProjectFileFull,
  searchInProjectFiles,
  writeProjectFile,
  editProjectFile,
  deleteProjectFile,
  deleteProjectDirectory,
  createProjectDirectory,
  moveProjectFile,
  copyProjectFile,
  previewProjectFileDiff,
  computeSimpleUnifiedDiff,
  classifyCheckCommand,
  runProjectCheck,
  truncateCheckOutput,
  getProjectGitStatus,
  getProjectGitDiff,
  getProjectGitLog,
  inspectProjectMedia,
  revertProjectChanges,
  startWebAppPreview,
  stopWebAppPreview,
  stopAllWebAppPreviews,
  getWebAppPreviewStatus,
  listWebAppPreviews,
  recordWebAppConsoleEntry,
  clearWebAppConsoleEntries,
  normalizeWebAppEntryPath,
};
