import type { AgentActionEntry, MessageFileChange } from './types';

export interface FileExtMeta {
  tag: string;
  color: string;
}

const EXT_META_MAP: Record<string, FileExtMeta> = {
  ts: { tag: 'TS', color: '#3b82f6' },
  tsx: { tag: 'TSX', color: '#3b82f6' },
  js: { tag: 'JS', color: '#eab308' },
  jsx: { tag: 'JSX', color: '#eab308' },
  mjs: { tag: 'JS', color: '#eab308' },
  cjs: { tag: 'JS', color: '#eab308' },
  py: { tag: 'PY', color: '#60a5fa' },
  html: { tag: 'HTML', color: '#f97316' },
  htm: { tag: 'HTML', color: '#f97316' },
  css: { tag: 'CSS', color: '#38bdf8' },
  scss: { tag: 'SCSS', color: '#ec4899' },
  json: { tag: 'JSON', color: '#facc15' },
  md: { tag: 'MD', color: '#94a3b8' },
  markdown: { tag: 'MD', color: '#94a3b8' },
  rs: { tag: 'RS', color: '#fb923c' },
  go: { tag: 'GO', color: '#22d3ee' },
  sh: { tag: 'SH', color: '#4ade80' },
  bash: { tag: 'SH', color: '#4ade80' },
  sql: { tag: 'SQL', color: '#a78bfa' },
  yaml: { tag: 'YML', color: '#f472b6' },
  yml: { tag: 'YML', color: '#f472b6' },
  toml: { tag: 'TOML', color: '#94a3b8' },
  svg: { tag: 'SVG', color: '#fbbf24' },
  csv: { tag: 'CSV', color: '#34d399' },
  txt: { tag: 'TXT', color: '#94a3b8' },
};

export function getFileExtMeta(filePath: string): FileExtMeta | null {
  const clean = filePath.trim().replace(/^\/+/, '');
  const base = clean.split(/[\\/]/).pop() ?? '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) return null;
  const ext = base.slice(dotIdx + 1).toLowerCase();
  return EXT_META_MAP[ext] ?? { tag: ext.slice(0, 4).toUpperCase(), color: '#94a3b8' };
}

export function getDisplayBasename(filePath: string): string {
  const clean = filePath.trim().replace(/^\/+/, '');
  return clean.split(/[\\/]/).pop() || clean || filePath;
}

/**
 * Parses legacy flat string `toolActivity` entries into structured `AgentActionEntry[]`
 * so existing persisted conversations render cleanly inside the collapsible dropdown.
 * Filters out redundant `Plan: X/Y done` pills because the Plan card already displays plan status.
 */
export function parseLegacyToolActivity(labels: string[]): AgentActionEntry[] {
  const entries: AgentActionEntry[] = [];
  labels.forEach((raw, idx) => {
    const label = raw.trim();
    if (!label) return;
    if (/^plan:\s*\d+\/\d+/i.test(label)) return;

    const id = `legacy_${idx}`;

    // Read <path> L1-50
    const readMatch = /^Read\s+(.+?)(?:\s+(L\d+-\d+))?$/i.exec(label);
    if (readMatch) {
      const targetPath = readMatch[1].trim();
      const extMeta = getFileExtMeta(targetPath);
      entries.push({
        id,
        kind: 'read',
        verb: 'Analyzed',
        label: getDisplayBasename(targetPath),
        path: targetPath,
        lineRange: readMatch[2] ? `#${readMatch[2]}` : undefined,
        ext: extMeta?.tag,
        status: 'ok',
      });
      return;
    }

    // Edited <path> (+N/-M)
    const editedMatch = /^(?:Edited|Updated)\s+(.+?)(?:\s+\(\+(\d+)\/-(\d+)\))?$/i.exec(label);
    if (editedMatch) {
      const targetPath = editedMatch[1].trim();
      const extMeta = getFileExtMeta(targetPath);
      entries.push({
        id,
        kind: 'edit',
        verb: 'Edited',
        label: getDisplayBasename(targetPath),
        path: targetPath,
        ext: extMeta?.tag,
        addedLines: editedMatch[2] ? Number(editedMatch[2]) : undefined,
        removedLines: editedMatch[3] ? Number(editedMatch[3]) : undefined,
        status: 'ok',
      });
      return;
    }

    // Wrote <path> (created|overwritten) or Created <path>
    const wroteMatch = /^(?:Wrote|Created)\s+(.+?)(?:\s+\(([^)]+)\))?$/i.exec(label);
    if (wroteMatch) {
      const targetPath = wroteMatch[1].trim();
      const extMeta = getFileExtMeta(targetPath);
      entries.push({
        id,
        kind: 'write',
        verb: label.toLowerCase().startsWith('created') || wroteMatch[2]?.toLowerCase() === 'created'
          ? 'Created'
          : 'Wrote',
        label: getDisplayBasename(targetPath),
        path: targetPath,
        ext: extMeta?.tag,
        status: 'ok',
      });
      return;
    }

    // Listed N path(s)
    if (/^Listed\s+/i.test(label)) {
      entries.push({
        id,
        kind: 'list',
        verb: 'Listed',
        label: label.replace(/^Listed\s+/i, ''),
        status: 'ok',
      });
      return;
    }

    // Searched ...
    if (/^Searched\s+/i.test(label)) {
      entries.push({
        id,
        kind: 'search',
        verb: 'Searched',
        label: label.replace(/^Searched\s+/i, ''),
        status: 'ok',
      });
      return;
    }

    // Check passed / failed / Running check
    const checkPassed = /^Check passed \(exit (\d+)\):\s*(.+)$/i.exec(label);
    if (checkPassed) {
      entries.push({
        id,
        kind: 'command',
        verb: 'Ran',
        label: checkPassed[2].trim(),
        command: checkPassed[2].trim(),
        exitCode: Number(checkPassed[1]),
        status: 'ok',
      });
      return;
    }
    const checkFailed = /^Check failed \(exit ([^)]+)\):\s*(.+)$/i.exec(label);
    if (checkFailed) {
      entries.push({
        id,
        kind: 'command',
        verb: 'Ran',
        label: checkFailed[2].trim(),
        command: checkFailed[2].trim(),
        exitCode: Number.isFinite(Number(checkFailed[1])) ? Number(checkFailed[1]) : 1,
        status: 'failed',
      });
      return;
    }
    if (/^(?:Running check|Waiting for )/i.test(label)) {
      entries.push({
        id,
        kind: 'command',
        verb: 'Running',
        label,
        status: 'running',
      });
      return;
    }

    if (/^Failed\s+/i.test(label)) {
      entries.push({
        id,
        kind: 'error',
        verb: 'Failed',
        label: label.replace(/^Failed\s+/i, ''),
        status: 'failed',
      });
      return;
    }

    if (/^Denied\s+/i.test(label)) {
      entries.push({
        id,
        kind: 'denied',
        verb: 'Denied',
        label: label.replace(/^Denied\s+/i, ''),
        status: 'denied',
      });
      return;
    }

    entries.push({
      id,
      kind: 'other',
      verb: 'Action',
      label,
      status: 'ok',
    });
  });

  return entries;
}

/**
 * Generates a concise natural-language dropdown header matching the modern agent UX:
 * e.g. "Explored files, ran commands, edited files" or live "Exploring files…".
 */
export function buildActionsSummaryLabel(
  entries: AgentActionEntry[],
  isStreaming: boolean,
): string {
  if (entries.length === 0) return '';

  const activeRunning = isStreaming
    ? [...entries].reverse().find((e) => e.status === 'running')
    : undefined;
  if (activeRunning) {
    if (activeRunning.kind === 'command') return `Running ${activeRunning.label}…`;
    if (activeRunning.kind === 'edit' || activeRunning.kind === 'write') {
      return `Editing ${activeRunning.label}…`;
    }
    return `${activeRunning.verb} ${activeRunning.label}…`;
  }

  let readCount = 0;
  let listSearchCount = 0;
  let commandCount = 0;
  let webappCount = 0;
  let editWriteCount = 0;
  let memoryCalcMcpCount = 0;
  let failedCount = 0;

  for (const e of entries) {
    if (e.kind === 'read') readCount += 1;
    else if (e.kind === 'list' || e.kind === 'search') listSearchCount += 1;
    else if (e.kind === 'command') commandCount += 1;
    else if (e.kind === 'webapp') webappCount += 1;
    else if (e.kind === 'edit' || e.kind === 'write') editWriteCount += 1;
    else if (e.kind === 'memory' || e.kind === 'calc' || e.kind === 'mcp') memoryCalcMcpCount += 1;
    else if (e.kind === 'error' || e.kind === 'denied') failedCount += 1;
  }

  const parts: string[] = [];
  if (readCount > 0 || listSearchCount > 0) {
    parts.push(isStreaming ? 'exploring files' : 'explored files');
  }
  if (commandCount > 0) {
    parts.push(
      isStreaming
        ? 'running commands'
        : commandCount === 1
          ? 'ran a command'
          : 'ran commands',
    );
  }
  if (editWriteCount > 0) {
    parts.push(
      isStreaming
        ? 'editing files'
        : editWriteCount === 1
          ? 'edited a file'
          : 'edited files',
    );
  }
  if (webappCount > 0) {
    parts.push(isStreaming ? 'launching preview' : 'launched live preview');
  }
  if (memoryCalcMcpCount > 0 && parts.length === 0) {
    parts.push(memoryCalcMcpCount === 1 ? 'ran 1 tool' : `ran ${memoryCalcMcpCount} tools`);
  }
  if (parts.length === 0 && failedCount > 0) {
    parts.push(failedCount === 1 ? '1 action blocked' : `${failedCount} actions blocked`);
  }
  if (parts.length === 0) {
    parts.push(entries.length === 1 ? '1 action' : `${entries.length} actions`);
  }

  const joined = parts.join(', ');
  const capitalized = joined.charAt(0).toUpperCase() + joined.slice(1);
  return isStreaming ? `${capitalized}…` : capitalized;
}

/**
 * Generates a unified-diff string for newly created files so the Review Differences
 * modal can display them cleanly alongside surgical edits.
 */
export function buildSyntheticCreateDiff(
  filePath: string,
  content: string,
): { diffText: string; addedLines: number } {
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.length === 0 ? [] : normalized.split('\n');
  // Avoid counting a trailing empty line caused by final newline
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  const addedLines = lines.length;
  const maxPreviewLines = 400;
  const shown = lines.slice(0, maxPreviewLines);
  const header = `@@ -0,0 +1,${Math.max(1, addedLines)} @@ ${filePath}`;
  const body = shown.map((l) => `+${l}`);
  if (lines.length > maxPreviewLines) {
    body.push(`... (${lines.length - maxPreviewLines} more added lines omitted in diff preview)`);
  }
  return {
    diffText: [header, ...body].join('\n'),
    addedLines,
  };
}

function stripLeadingUnifiedFileHeaders(diffText: string): string {
  const lines = diffText.split('\n');
  let start = 0;
  if (lines[start]?.startsWith('--- ')) start += 1;
  if (lines[start]?.startsWith('+++ ')) start += 1;
  return lines.slice(start).join('\n');
}

export interface UpsertFileChangeOptions {
  /**
   * When true, replaces the existing entry's diffText and +/- line counts with the
   * incoming net diff (computed from the turn's pre-edit baseline to current content)
   * instead of summing/concatenating repeated edits to the same file.
   */
  replaceExisting?: boolean;
  /** Optional previous path (e.g. before a rename) to match against existing entries. */
  matchPath?: string;
}

/**
 * Upserts a file change into a turn's `fileChanges` list, merging or replacing multiple edits
 * to the same path while keeping diff hunks clean.
 */
export function upsertMessageFileChange(
  existing: MessageFileChange[],
  incoming: MessageFileChange,
  options?: UpsertFileChangeOptions,
): MessageFileChange[] {
  const normPath = incoming.path.trim().replace(/^\/+/, '');
  const normMatchPath = options?.matchPath
    ? options.matchPath.trim().replace(/^\/+/, '').toLowerCase()
    : '';
  const normalizedIncoming: MessageFileChange = { ...incoming, path: normPath };
  const idx = existing.findIndex((c) => {
    const existingLower = c.path.trim().replace(/^\/+/, '').toLowerCase();
    return (
      existingLower === normPath.toLowerCase() ||
      (normMatchPath.length > 0 && existingLower === normMatchPath)
    );
  });
  if (idx < 0) {
    return [...existing, normalizedIncoming];
  }
  const prev = existing[idx];
  if (options?.replaceExisting) {
    const replaced: MessageFileChange = {
      ...prev,
      path: normPath,
      action: prev.action === 'created' ? 'created' : normalizedIncoming.action,
      addedLines: normalizedIncoming.addedLines,
      removedLines: normalizedIncoming.removedLines,
      diffText: normalizedIncoming.diffText || prev.diffText,
      contentPreview: normalizedIncoming.contentPreview ?? prev.contentPreview,
    };
    return existing.map((item, i) => (i === idx ? replaced : item));
  }

  let combinedDiff = normalizedIncoming.diffText || prev.diffText;
  if (prev.diffText && normalizedIncoming.diffText && prev.diffText !== normalizedIncoming.diffText) {
    const prevHasHeader = prev.diffText.startsWith('--- ');
    const incomingBody = prevHasHeader
      ? stripLeadingUnifiedFileHeaders(normalizedIncoming.diffText)
      : normalizedIncoming.diffText;
    combinedDiff = incomingBody ? `${prev.diffText}\n${incomingBody}` : prev.diffText;
  }

  const merged: MessageFileChange = {
    ...prev,
    path: normPath,
    action: prev.action === 'created' ? 'created' : normalizedIncoming.action,
    addedLines: prev.addedLines + normalizedIncoming.addedLines,
    removedLines: prev.removedLines + normalizedIncoming.removedLines,
    diffText: combinedDiff,
    contentPreview: normalizedIncoming.contentPreview ?? prev.contentPreview,
  };
  return existing.map((item, i) => (i === idx ? merged : item));
}

export function summarizeFileChanges(changes: MessageFileChange[]): {
  fileCount: number;
  totalAdded: number;
  totalRemoved: number;
} {
  let totalAdded = 0;
  let totalRemoved = 0;
  for (const c of changes) {
    totalAdded += Math.max(0, c.addedLines || 0);
    totalRemoved += Math.max(0, c.removedLines || 0);
  }
  return {
    fileCount: changes.length,
    totalAdded,
    totalRemoved,
  };
}

export interface UnifiedDiffDisplayRow {
  kind: 'meta' | 'hunk' | 'context' | 'del' | 'add' | 'note';
  oldLine: number | null;
  newLine: number | null;
  marker: ' ' | '-' | '+' | '';
  /** Line content without the leading diff sign (+/- /space) for code lines; full line for meta/hunk/note. */
  text: string;
  rawLine: string;
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;

/**
 * Parses a unified diff string into display rows with real old/new line numbers
 * and canonical GitHub-style chunk grouping (all `-` deletions in a contiguous
 * edit block rendered together before all `+` additions).
 */
export function parseUnifiedDiffDisplayRows(diffText: string): UnifiedDiffDisplayRow[] {
  if (!diffText) return [];
  const rawLines = diffText.replace(/\r\n/g, '\n').split('\n');
  const rows: UnifiedDiffDisplayRow[] = [];
  let delRun: UnifiedDiffDisplayRow[] = [];
  let addRun: UnifiedDiffDisplayRow[] = [];

  let oldLine = 1;
  let newLine = 1;
  let hasSeenHunk = false;

  const flushRuns = () => {
    if (delRun.length > 0) {
      rows.push(...delRun);
      delRun = [];
    }
    if (addRun.length > 0) {
      rows.push(...addRun);
      addRun = [];
    }
  };

  for (let i = 0; i < rawLines.length; i += 1) {
    const rawLine = rawLines[i];

    // Skip trailing empty artifact line from a trailing newline
    if (i === rawLines.length - 1 && rawLine === '' && rows.length + delRun.length + addRun.length > 0) {
      break;
    }

    if (rawLine.startsWith('--- ') || rawLine.startsWith('+++ ')) {
      flushRuns();
      rows.push({
        kind: 'meta',
        oldLine: null,
        newLine: null,
        marker: '',
        text: rawLine,
        rawLine,
      });
      continue;
    }

    const hunkMatch = HUNK_HEADER_RE.exec(rawLine);
    if (hunkMatch) {
      flushRuns();
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[3]);
      hasSeenHunk = true;
      rows.push({
        kind: 'hunk',
        oldLine: null,
        newLine: null,
        marker: '',
        text: rawLine,
        rawLine,
      });
      continue;
    }

    if (
      rawLine.startsWith('... ') ||
      rawLine === '\\ No newline at end of file' ||
      (!hasSeenHunk && rawLine.trim() === '')
    ) {
      flushRuns();
      if (rawLine.trim() !== '') {
        rows.push({
          kind: 'note',
          oldLine: null,
          newLine: null,
          marker: '',
          text: rawLine,
          rawLine,
        });
      }
      continue;
    }

    if (rawLine.startsWith('-')) {
      delRun.push({
        kind: 'del',
        oldLine: hasSeenHunk ? oldLine : null,
        newLine: null,
        marker: '-',
        text: rawLine.slice(1),
        rawLine,
      });
      if (hasSeenHunk) oldLine += 1;
      continue;
    }

    if (rawLine.startsWith('+')) {
      addRun.push({
        kind: 'add',
        oldLine: null,
        newLine: hasSeenHunk ? newLine : null,
        marker: '+',
        text: rawLine.slice(1),
        rawLine,
      });
      if (hasSeenHunk) newLine += 1;
      continue;
    }

    flushRuns();
    if (rawLine.startsWith(' ')) {
      rows.push({
        kind: 'context',
        oldLine: hasSeenHunk ? oldLine : null,
        newLine: hasSeenHunk ? newLine : null,
        marker: ' ',
        text: rawLine.slice(1),
        rawLine,
      });
      if (hasSeenHunk) {
        oldLine += 1;
        newLine += 1;
      }
    } else {
      rows.push({
        kind: 'note',
        oldLine: null,
        newLine: null,
        marker: '',
        text: rawLine,
        rawLine,
      });
    }
  }

  flushRuns();
  return rows;
}

