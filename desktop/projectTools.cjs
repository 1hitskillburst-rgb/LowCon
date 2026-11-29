const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_READ_LINES = 120;
const MAX_LIST_ENTRIES = 250;
const MAX_SEARCH_MATCHES = 50;
const MAX_SEARCH_FILE_BYTES = 512 * 1024;
const MAX_WRITE_BYTES = 512 * 1024;
const MAX_CHECK_CAPTURE_BYTES = 128 * 1024;
const MAX_CHECK_RETURN_CHARS = 3600;
const DEFAULT_CHECK_TIMEOUT_MS = 30_000;
const MAX_CHECK_TIMEOUT_MS = 60_000;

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

function isInsideRoot(realRoot, targetPath) {
  const rel = path.relative(realRoot, targetPath);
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
    realRoot = fs.realpathSync(resolved);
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
  if (path.isAbsolute(input)) {
    candidate = path.resolve(input);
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
      realTarget = fs.realpathSync(candidate);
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
      realTarget = fs.realpathSync(candidate);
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
    const realAncestor = fs.realpathSync(probe);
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

  const startStat = fs.statSync(targetCheck.targetPath);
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
        realItem = fs.realpathSync(absItem);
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

function readProjectFileLines({ rootDir, filePath, startLine = 1, endLine }) {
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const targetCheck = resolveScopedPath(rootCheck.root, filePath);
  if (!targetCheck.ok) return targetCheck;

  const stat = fs.statSync(targetCheck.targetPath);
  if (!stat.isFile()) {
    return { ok: false, error: `'${targetCheck.relPath}' is not a regular file.` };
  }
  if (stat.size > 2 * 1024 * 1024) {
    return {
      ok: false,
      error: `File '${targetCheck.relPath}' exceeds 2 MB text inspection limit (${stat.size} bytes).`,
    };
  }

  const rawBuffer = fs.readFileSync(targetCheck.targetPath);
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
      : parsedStart + MAX_READ_LINES - 1;
  const maxAllowedEnd = parsedStart + MAX_READ_LINES - 1;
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

  const stat = fs.statSync(targetCheck.targetPath);
  if (!stat.isFile()) {
    return { ok: false, error: `'${targetCheck.relPath}' is not a regular file.` };
  }
  if (stat.size > 256 * 1024) {
    return {
      ok: false,
      error: `File '${targetCheck.relPath}' exceeds 256 KB preview limit (${stat.size} bytes). Use read_file_lines for bounded ranges.`,
    };
  }
  const buf = fs.readFileSync(targetCheck.targetPath);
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

function searchInProjectFiles({
  rootDir,
  query,
  subdir = '',
  filePattern = '',
  caseSensitive = false,
  maxMatches = MAX_SEARCH_MATCHES,
}) {
  if (typeof query !== 'string' || !query.trim()) {
    return { ok: false, error: 'search_in_files requires a non-empty query string.' };
  }
  const rootCheck = validateProjectRoot(rootDir);
  if (!rootCheck.ok) return rootCheck;

  const targetCheck = resolveScopedPath(rootCheck.root, subdir, { allowRootSelf: true });
  if (!targetCheck.ok) return targetCheck;

  const needle = caseSensitive ? query : query.toLowerCase();
  const limit = Math.max(1, Math.min(100, Math.floor(Number(maxMatches) || MAX_SEARCH_MATCHES)));
  const matches = [];
  let filesSearched = 0;
  let truncated = false;

  const scanFile = (absPath) => {
    if (matches.length >= limit) {
      truncated = true;
      return;
    }
    let realItem;
    try {
      realItem = fs.realpathSync(absPath);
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
    if (!stat.isFile() || stat.size > MAX_SEARCH_FILE_BYTES) return;
    const rel = normalizeSlashes(path.relative(rootCheck.root, absPath));
    if (!matchesGlobSimple(rel, filePattern)) return;

    const buf = fs.readFileSync(realItem);
    if (buf.includes(0)) return; // skip binary files
    filesSearched += 1;

    const lines = buf.toString('utf8').split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx++) {
      const lineText = lines[idx];
      const hay = caseSensitive ? lineText : lineText.toLowerCase();
      if (hay.includes(needle)) {
        const snippet = lineText.length > 220 ? `${lineText.slice(0, 217)}...` : lineText;
        matches.push({ path: rel, line: idx + 1, text: snippet });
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
        scanFile(absItem);
      }
    }
  };

  const startStat = fs.statSync(targetCheck.targetPath);
  if (startStat.isFile()) {
    scanFile(targetCheck.targetPath);
  } else if (startStat.isDirectory()) {
    walk(targetCheck.targetPath);
  }

  return {
    ok: true,
    query,
    filesSearched,
    matches,
    truncated,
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
  fs.mkdirSync(path.dirname(targetCheck.targetPath), { recursive: true });
  fs.writeFileSync(targetCheck.targetPath, content, 'utf8');

  const lines = content === '' ? 0 : content.split(/\r?\n/).length;
  return {
    ok: true,
    path: targetCheck.relPath,
    action: existed ? 'overwritten' : 'created',
    lines,
    sizeBytes: bytes,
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

async function runProjectCheck({
  command,
  rootDir = '',
  sessionFiles = [],
  approved,
  timeoutMs = DEFAULT_CHECK_TIMEOUT_MS,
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
        fs.writeFileSync(path.join(tempDir, safeName), item.content, 'utf8');
      }
    }
  }

  const boundedTimeout = Math.max(
    1000,
    Math.min(MAX_CHECK_TIMEOUT_MS, Math.floor(Number(timeoutMs) || DEFAULT_CHECK_TIMEOUT_MS)),
  );

  try {
    const execResult = await new Promise((resolve) => {
      const stdoutChunks = [];
      const stderrChunks = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let timedOut = false;
      let settled = false;

      const finish = (payload) => {
        if (settled) return;
        settled = true;
        resolve(payload);
      };

      const child = spawn(trimmedCmd, {
        cwd,
        shell: true,
        windowsHide: true,
        env: { ...process.env, CI: 'true', NO_COLOR: '1' },
      });

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill('SIGTERM');
          setTimeout(() => {
            try {
              child.kill('SIGKILL');
            } catch {
              // ignore
            }
          }, 800).unref();
        } catch {
          // ignore
        }
      }, boundedTimeout);

      child.stdout?.on('data', (chunk) => {
        if (stdoutBytes >= MAX_CHECK_CAPTURE_BYTES) return;
        const slice = chunk.subarray(0, MAX_CHECK_CAPTURE_BYTES - stdoutBytes);
        stdoutChunks.push(slice);
        stdoutBytes += slice.length;
      });

      child.stderr?.on('data', (chunk) => {
        if (stderrBytes >= MAX_CHECK_CAPTURE_BYTES) return;
        const slice = chunk.subarray(0, MAX_CHECK_CAPTURE_BYTES - stderrBytes);
        stderrChunks.push(slice);
        stderrBytes += slice.length;
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        finish({
          exitCode: 1,
          timedOut,
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: `${Buffer.concat(stderrChunks).toString('utf8')}\n${err.message}`.trim(),
        });
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        finish({
          exitCode: typeof code === 'number' ? code : timedOut ? 124 : 1,
          timedOut,
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
        });
      });
    });

    const halfBudget = Math.floor(MAX_CHECK_RETURN_CHARS / 2);
    const outTrunc = truncateCheckOutput(execResult.stdout, halfBudget);
    const errTrunc = truncateCheckOutput(execResult.stderr, halfBudget);

    return {
      ok: true,
      passed: execResult.exitCode === 0 && !execResult.timedOut,
      exitCode: execResult.exitCode,
      timedOut: execResult.timedOut,
      command: trimmedCmd,
      scope: scopeLabel,
      stdout: outTrunc.text,
      stderr: errTrunc.text,
      truncated: outTrunc.truncated || errTrunc.truncated,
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

module.exports = {
  IGNORED_DIR_NAMES,
  MAX_READ_LINES,
  MAX_LIST_ENTRIES,
  MAX_SEARCH_MATCHES,
  MAX_CHECK_RETURN_CHARS,
  validateProjectRoot,
  resolveScopedPath,
  listProjectFiles,
  readProjectFileLines,
  readProjectFileFull,
  searchInProjectFiles,
  writeProjectFile,
  runProjectCheck,
  truncateCheckOutput,
};
