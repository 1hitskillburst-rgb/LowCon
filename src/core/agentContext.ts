import {
  estimateTokensConservative,
  type ConversationTurnCandidate,
  type SummaryExcerptCandidate,
} from './context';
import type {
  AgentPlanStep,
  ChatMessage,
  ToolDefinition,
} from './types';

export interface InspectedFileRecord {
  ranges: string[];
  symbols: string[];
}

export interface ModifiedFileRecord {
  action: 'created' | 'edited' | 'overwritten';
  linesAdded?: number;
  linesRemoved?: number;
}

export interface LastCheckRecord {
  command: string;
  passed: boolean;
  exitCode?: number;
  timedOut?: boolean;
  serverProbe?: boolean;
  summary?: string;
}

export interface LivePreviewRecord {
  title: string;
  url: string;
  port: number;
  command: string;
}

export interface AgentWorkingState {
  listedDirs: string[];
  inspectedFiles: Record<string, InspectedFileRecord>;
  modifiedFiles: Record<string, ModifiedFileRecord>;
  searchQueries: string[];
  lastCheck: LastCheckRecord | null;
  livePreview?: LivePreviewRecord | null;
}

export type WorkingStateEvent =
  | { kind: 'list_files'; subdir?: string; entryCount: number; samplePaths?: string[] }
  | {
      kind: 'file_outline';
      path: string;
      totalLines?: number;
      symbols?: Array<{ line: number; text: string }>;
    }
  | { kind: 'read_file'; path: string; startLine: number; endLine: number; totalLines?: number }
  | { kind: 'search'; query: string; matchCount: number; matchedPaths?: string[] }
  | {
      kind: 'modify_file';
      path: string;
      action: 'created' | 'edited' | 'overwritten';
      linesAdded?: number;
      linesRemoved?: number;
    }
  | {
      kind: 'run_check';
      command: string;
      passed: boolean;
      exitCode?: number;
      timedOut?: boolean;
      serverProbe?: boolean;
      summary?: string;
    }
  | {
      kind: 'preview_webapp';
      title: string;
      url: string;
      port: number;
      command: string;
    };

export function createEmptyWorkingState(): AgentWorkingState {
  return {
    listedDirs: [],
    inspectedFiles: {},
    modifiedFiles: {},
    searchQueries: [],
    lastCheck: null,
  };
}

function normalizeRelPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

function pushUniqueBounded(arr: string[], value: string, maxLen: number): void {
  const trimmed = value.trim();
  if (!trimmed) return;
  if (!arr.includes(trimmed)) {
    arr.push(trimmed);
    if (arr.length > maxLen) {
      arr.shift();
    }
  }
}

export function recordToolActionInWorkingState(
  state: AgentWorkingState,
  event: WorkingStateEvent,
): AgentWorkingState {
  switch (event.kind) {
    case 'list_files': {
      const dirLabel = `${event.subdir?.trim() || '.'} (${event.entryCount})`;
      pushUniqueBounded(state.listedDirs, dirLabel, 6);
      return state;
    }
    case 'file_outline': {
      const p = normalizeRelPath(event.path);
      if (!p) return state;
      const rec = state.inspectedFiles[p] ?? { ranges: [], symbols: [] };
      if (typeof event.totalLines === 'number' && event.totalLines > 0) {
        pushUniqueBounded(rec.ranges, `outline(${event.totalLines}L)`, 5);
      }
      for (const sym of (event.symbols ?? []).slice(0, 8)) {
        const cleanText = sym.text.replace(/\s+/g, ' ').trim().slice(0, 44);
        if (cleanText) {
          pushUniqueBounded(rec.symbols, `L${sym.line}:${cleanText}`, 8);
        }
      }
      state.inspectedFiles[p] = rec;
      return state;
    }
    case 'read_file': {
      const p = normalizeRelPath(event.path);
      if (!p) return state;
      const rec = state.inspectedFiles[p] ?? { ranges: [], symbols: [] };
      const range =
        typeof event.totalLines === 'number' && event.totalLines > 0
          ? `L${event.startLine}-${event.endLine}/${event.totalLines}`
          : `L${event.startLine}-${event.endLine}`;
      pushUniqueBounded(rec.ranges, range, 5);
      state.inspectedFiles[p] = rec;
      return state;
    }
    case 'search': {
      const q = event.query.trim().slice(0, 32);
      if (q) {
        const pathsNote =
          event.matchedPaths && event.matchedPaths.length > 0
            ? `->${event.matchedPaths.slice(0, 3).join(',')}`
            : '';
        pushUniqueBounded(state.searchQueries, `"${q}"(${event.matchCount}${pathsNote})`, 4);
      }
      return state;
    }
    case 'modify_file': {
      const p = normalizeRelPath(event.path);
      if (!p) return state;
      const prev = state.modifiedFiles[p];
      state.modifiedFiles[p] = {
        action: prev?.action === 'created' ? 'created' : event.action,
        linesAdded: (prev?.linesAdded ?? 0) + (event.linesAdded ?? 0),
        linesRemoved: (prev?.linesRemoved ?? 0) + (event.linesRemoved ?? 0),
      };
      return state;
    }
    case 'run_check': {
      state.lastCheck = {
        command: event.command.trim().slice(0, 72),
        passed: event.passed,
        exitCode: event.exitCode,
        timedOut: event.timedOut,
        serverProbe: event.serverProbe,
        summary: event.summary?.replace(/\s+/g, ' ').trim().slice(0, 96),
      };
      return state;
    }
    case 'preview_webapp': {
      state.livePreview = {
        title: event.title.trim().slice(0, 48),
        url: event.url.trim().slice(0, 96),
        port: event.port,
        command: event.command.trim().slice(0, 72),
      };
      return state;
    }
  }
}

export function hasWorkingStateContent(
  state: AgentWorkingState,
  planSteps: AgentPlanStep[] = [],
): boolean {
  return (
    planSteps.length > 0 ||
    state.listedDirs.length > 0 ||
    Object.keys(state.inspectedFiles).length > 0 ||
    Object.keys(state.modifiedFiles).length > 0 ||
    state.searchQueries.length > 0 ||
    state.lastCheck !== null ||
    Boolean(state.livePreview)
  );
}

/**
 * Formats a compact (~150-250 token) structured working-state scratchpad so that
 * when older tool outputs are compacted mid-turn (or KV-cache prefix stays frozen),
 * the model retains exact file paths, line ranges, key symbols, edits, plan progress,
 * and last test result without re-reading files.
 */
export function formatWorkingStateDigest(
  state: AgentWorkingState,
  planSteps: AgentPlanStep[] = [],
  maxChars = 760,
  options?: { stalePlanRounds?: number },
): string {
  if (!hasWorkingStateContent(state, planSteps)) {
    return '';
  }

  const lines: string[] = ['[Working State]'];

  if (planSteps.length > 0) {
    const doneCount = planSteps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
    const active = planSteps.find((s) => s.status === 'in_progress');
    const nextPending = planSteps.find((s) => s.status === 'pending');
    const failed = planSteps.find((s) => s.status === 'failed');
    const stepSummary = planSteps
      .map((s, i) => {
        const tag =
          s.status === 'done'
            ? 'x'
            : s.status === 'in_progress'
              ? '>'
              : s.status === 'failed'
                ? '!'
                : s.status === 'skipped'
                  ? '-'
                  : ' ';
        return `${i + 1}[${tag}] ${s.title.slice(0, 48)}`;
      })
      .join('; ');
    const focusNote = active
      ? `active="${active.title.slice(0, 48)}"`
      : failed
        ? `failed="${failed.title.slice(0, 48)}"`
        : nextPending
          ? `next="${nextPending.title.slice(0, 48)}"`
          : 'all done';
    const hasUnfinished = doneCount < planSteps.length;
    const staleHint =
      hasUnfinished && (options?.stalePlanRounds ?? 0) >= 2
        ? ' — call update_plan to mark finished steps done before advancing'
        : '';
    lines.push(`Plan (${doneCount}/${planSteps.length}, ${focusNote}): ${stepSummary}${staleHint}`);
  }

  const modEntries = Object.entries(state.modifiedFiles);
  if (modEntries.length > 0) {
    const modText = modEntries
      .slice(-8)
      .map(([p, info]) => {
        const delta =
          info.linesAdded || info.linesRemoved
            ? ` (+${info.linesAdded ?? 0}/-${info.linesRemoved ?? 0})`
            : '';
        return `${p} [${info.action}${delta}]`;
      })
      .join(', ');
    lines.push(`Modified: ${modText}`);
  }

  const fileEntries = Object.entries(state.inspectedFiles);
  if (fileEntries.length > 0) {
    const fileParts = fileEntries.slice(-8).map(([p, rec]) => {
      const ranges = rec.ranges.length > 0 ? rec.ranges.join(',') : '';
      const syms = rec.symbols.length > 0 ? rec.symbols.slice(0, 4).join(', ') : '';
      const detail = [ranges, syms].filter(Boolean).join('; ');
      return detail ? `${p} (${detail})` : p;
    });
    lines.push(`Seen: ${fileParts.join(' | ')}`);
  }

  if (state.listedDirs.length > 0 && fileEntries.length < 4) {
    lines.push(`Dirs: ${state.listedDirs.join(', ')}`);
  }

  if (state.searchQueries.length > 0) {
    lines.push(`Searches: ${state.searchQueries.join(', ')}`);
  }

  if (state.lastCheck) {
    const c = state.lastCheck;
    const outcome = c.serverProbe
      ? 'server_probe_ok'
      : c.passed
        ? 'passed'
        : c.timedOut
          ? 'timed_out'
          : `exit ${c.exitCode ?? 1}`;
    const tail = c.summary ? ` — ${c.summary}` : '';
    lines.push(`Last check: "${c.command}" (${outcome})${tail}`);
  }

  if (state.livePreview) {
    lines.push(`Live preview: ${state.livePreview.title} @ ${state.livePreview.url}`);
  }

  const joined = lines.join('\n');
  const cap = Math.max(180, Math.floor(maxChars));
  if (joined.length <= cap) {
    return joined;
  }
  return `${joined.slice(0, cap - 15).trimEnd()}... [trimmed]`;
}

/**
 * Attaches the compact live Working State digest to a JSON tool result string
 * (inside a `_working_state` field when valid JSON, or appended text otherwise)
 * so the prefix system message never mutates mid-turn (preserving KV cache).
 */
export function attachWorkingStateToToolResult(
  rawToolResult: string,
  digest: string,
): string {
  const cleanDigest = digest.trim();
  if (!cleanDigest) return rawToolResult;
  try {
    const parsed = JSON.parse(rawToolResult) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return JSON.stringify({
        ...parsed,
        _working_state: cleanDigest,
      });
    }
  } catch {
    // Non-JSON tool output fallback
  }
  return `${rawToolResult}\n\n${cleanDigest}`;
}

export interface AgentHistoryCompactionOptions {
  promptBudget: number;
  coreAndToolsTokens: number;
  currentUserTokens?: number;
  thresholdRatio?: number;
  keepRecentTurns?: number;
  sessionMessages?: ChatMessage[];
  taskGoal?: string;
  activePlan?: AgentPlanStep[];
}

export interface AgentHistoryCompactionResult {
  compacted: boolean;
  turns: ConversationTurnCandidate[];
  checkpointSummary?: SummaryExcerptCandidate;
  compactedTurnCount: number;
  tokensSaved: number;
}

function summarizeTurnSnippet(text: string, maxLen = 110): string {
  const clean = text
    .replace(/\[Tools already executed during that turn:[^\]]*\]/g, '')
    .replace(/\[Session generated files[^\]]*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3).trimEnd()}...`;
}

/**
 * Automatically compacts older conversation turns in long Agent sessions when
 * estimated prompt utilization crosses `thresholdRatio` (default 70%) between turns.
 * Produces a deterministic, structured engineering checkpoint (Goal, Files Changed,
 * Actions/Findings, Plan state) and preserves the newest `keepRecentTurns` verbatim.
 */
export function compactAgentSessionHistoryIfNeeded(
  historyTurns: ConversationTurnCandidate[],
  options: AgentHistoryCompactionOptions,
): AgentHistoryCompactionResult {
  const thresholdRatio = options.thresholdRatio ?? 0.7;
  const keepRecentTurns = Math.max(2, Math.floor(options.keepRecentTurns ?? 4));
  const promptBudget = Math.max(512, Math.floor(options.promptBudget));

  if (historyTurns.length <= keepRecentTurns) {
    return {
      compacted: false,
      turns: historyTurns,
      compactedTurnCount: 0,
      tokensSaved: 0,
    };
  }

  const historyTokens = historyTurns.reduce(
    (sum, t) => sum + estimateTokensConservative(t.content) + 6,
    0,
  );
  const projectedTokens =
    options.coreAndToolsTokens + (options.currentUserTokens ?? 0) + historyTokens;

  if (projectedTokens <= Math.floor(promptBudget * thresholdRatio)) {
    return {
      compacted: false,
      turns: historyTurns,
      compactedTurnCount: 0,
      tokensSaved: 0,
    };
  }

  const splitIdx = historyTurns.length - keepRecentTurns;
  const olderTurns = historyTurns.slice(0, splitIdx);
  const recentTurns = historyTurns.slice(splitIdx);
  const olderIds = new Set(olderTurns.map((t) => t.id));

  const msgById = new Map<string, ChatMessage>();
  for (const m of options.sessionMessages ?? []) {
    msgById.set(m.id, m);
  }

  const goals: string[] = [];
  const filesChanged = new Map<string, string>();
  const filesInspected = new Set<string>();
  const checkNotes: string[] = [];
  const assistantOutcomes: string[] = [];

  for (const turn of olderTurns) {
    const rawMsg = msgById.get(turn.id);
    if (turn.role === 'user') {
      const snip = summarizeTurnSnippet(turn.content, 90);
      if (snip) goals.push(snip);
    } else if (turn.role === 'assistant') {
      const snip = summarizeTurnSnippet(turn.content, 96);
      if (snip) assistantOutcomes.push(snip);
      if (rawMsg) {
        for (const fc of rawMsg.fileChanges ?? []) {
          filesChanged.set(
            fc.path,
            `${fc.path} (${fc.action} +${fc.addedLines}/-${fc.removedLines})`,
          );
        }
        for (const act of rawMsg.actionEntries ?? []) {
          if (act.kind === 'read' && act.path) {
            filesInspected.add(act.path);
          } else if (act.kind === 'command') {
            checkNotes.push(`${act.label} (${act.status === 'ok' ? 'ok' : `exit ${act.exitCode ?? 1}`})`);
          }
        }
        for (const label of rawMsg.toolActivity ?? []) {
          const readMatch = /^(?:Read|Outlined)\s+([^\s]+)/i.exec(label);
          if (readMatch) filesInspected.add(readMatch[1]);
        }
      }
    }
  }

  // Filter inspected list to exclude already-listed modified files for brevity
  const pureInspected = Array.from(filesInspected).filter((p) => !filesChanged.has(p));

  const fullParts: string[] = [];
  const compactParts: string[] = [];

  const primaryGoal = options.taskGoal?.trim() || goals[0] || 'Continue coding task';
  fullParts.push(`Goal: ${primaryGoal}`);
  compactParts.push(`Goal: ${primaryGoal.slice(0, 72)}`);

  if (filesChanged.size > 0) {
    const changedList = Array.from(filesChanged.values()).slice(0, 8).join(', ');
    fullParts.push(`Files changed: ${changedList}`);
    compactParts.push(`Changed: ${Array.from(filesChanged.keys()).slice(0, 6).join(', ')}`);
  }

  if (pureInspected.length > 0) {
    fullParts.push(`Files inspected: ${pureInspected.slice(0, 8).join(', ')}`);
  }

  if (checkNotes.length > 0) {
    const latestCheck = checkNotes[checkNotes.length - 1];
    fullParts.push(`Checks: ${latestCheck}`);
    compactParts.push(`Check: ${latestCheck.slice(0, 48)}`);
  }

  if (options.activePlan && options.activePlan.length > 0) {
    const done = options.activePlan.filter((s) => s.status === 'done').length;
    const nextStep = options.activePlan.find(
      (s) => s.status === 'in_progress' || s.status === 'pending',
    );
    fullParts.push(
      `Plan: ${done}/${options.activePlan.length} done${nextStep ? `; next: ${nextStep.title}` : ''}`,
    );
  }

  if (assistantOutcomes.length > 0) {
    const latestOutcome = assistantOutcomes[assistantOutcomes.length - 1];
    fullParts.push(`Latest outcome: ${latestOutcome}`);
    compactParts.push(`Outcome: ${latestOutcome.slice(0, 76)}`);
  }

  const fullText = fullParts.join(' | ').slice(0, 560);
  const compactText = compactParts.join(' | ').slice(0, 260);

  const olderTokens = olderTurns.reduce(
    (sum, t) => sum + estimateTokensConservative(t.content) + 6,
    0,
  );
  const summaryTokens = estimateTokensConservative(fullText) + 12;
  const tokensSaved = Math.max(0, olderTokens - summaryTokens);

  // Only compact if it actually saves meaningful context tokens
  if (tokensSaved < 40 || olderIds.size === 0) {
    return {
      compacted: false,
      turns: historyTurns,
      compactedTurnCount: 0,
      tokensSaved: 0,
    };
  }

  return {
    compacted: true,
    turns: recentTurns,
    checkpointSummary: {
      id: `agent_ckpt_1_${olderTurns.length}`,
      fullText: `[Agent Checkpoint] ${fullText}`,
      compactText: `[Agent Checkpoint] ${compactText}`,
      sourceTurnRange: `1-${olderTurns.length}`,
      isPinned: true,
    },
    compactedTurnCount: olderTurns.length,
    tokensSaved,
  };
}

/**
 * Strips verbose JSON Schema metadata (`description`, `additionalProperties`,
 * `minimum`, `maximum`, `default`, `minItems`, `maxItems`) recursively so
 * tool schemas stay lean on 4K–16K local models without breaking argument parsing.
 */
export function stripVerboseSchemaFields(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map((item) => stripVerboseSchemaFields(item));
  }
  if (schema && typeof schema === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
      if (
        k === 'description' ||
        k === 'additionalProperties' ||
        k === 'minimum' ||
        k === 'maximum' ||
        k === 'default' ||
        k === 'minItems' ||
        k === 'maxItems'
      ) {
        continue;
      }
      out[k] = stripVerboseSchemaFields(v);
    }
    return out;
  }
  return schema;
}

const COMPACT_TIER1_DESCRIPTIONS: Record<string, string> = {
  calculate: 'Math/log/stats/convert/regex/json/date.',
  edit_file:
    'Edit file: {filename, old_text, new_text}, {start_line, end_line, replacement}, or {filename, content}.',
  delete_file: 'Delete Files-tab file.',
  read_attached_chunk: 'Read lines.',
  search_attached_file: 'Search keywords in file.',
  list_workspace_files: 'List Files tab.',
  search_memory: 'Search memory.',
  save_memory_note: 'Save memory.',
  update_memory_note: 'Update memory.',
  delete_memory_note: 'Delete memory.',
  save_workspace_file: 'Save Files tab.',
  create_file: 'Create file.',
  run_code: 'Run offline JS sandbox (FILES, parseTable).',
  query_table: 'Query/filter/group CSV/TSV/JSON/XLSX table.',
  compare_files: 'Unified diff between two files.',
  web_search: 'Search the live web for titles, URLs, and snippets.',
  fetch_webpage: 'Extract clean readable text from a public URL.',
  generate_image: 'Generate a local PNG image via stable-diffusion.cpp.',
};

/**
 * Compacts Tier-1 / session tool definitions when running under tight context windows.
 */
export function compactTier1ToolDefinition(def: ToolDefinition): ToolDefinition {
  const name = def.function.name;
  const description =
    COMPACT_TIER1_DESCRIPTIONS[name] ??
    (def.function.description.length > 60
      ? `${def.function.description.slice(0, 57)}...`
      : def.function.description);

  let parameters = stripVerboseSchemaFields(def.function.parameters) as Record<string, unknown>;
  if (name === 'calculate') {
    parameters = {
      type: 'object',
      properties: {
        expression: { type: 'string' },
        mode: { type: 'string' },
        input: { type: 'string' },
      },
    };
  } else if (name === 'edit_file') {
    parameters = {
      type: 'object',
      properties: {
        filename: { type: 'string' },
        new_filename: { type: 'string' },
        old_text: { type: 'string' },
        new_text: { type: 'string' },
        replace_all: { type: 'boolean' },
        content: { type: 'string' },
        start_line: { type: 'integer' },
        end_line: { type: 'integer' },
        replacement: { type: 'string' },
      },
      required: ['filename'],
    };
  } else if (name === 'search_attached_file') {
    parameters = {
      type: 'object',
      properties: {
        query: { type: 'string' },
        filename: { type: 'string' },
        regex: { type: 'boolean' },
      },
      required: ['query'],
    };
  } else if (name === 'query_table') {
    parameters = {
      type: 'object',
      properties: {
        filename: { type: 'string' },
        operation: { type: 'string' },
        where: { type: 'array' },
        group_by: { type: 'string' },
        aggregates: { type: 'array' },
        sort_by: { type: 'string' },
        sort_dir: { type: 'string' },
        limit: { type: 'integer' },
      },
    };
  } else if (name === 'compare_files') {
    parameters = {
      type: 'object',
      properties: {
        file_a: { type: 'string' },
        file_b: { type: 'string' },
        ignore_whitespace: { type: 'boolean' },
      },
    };
  } else if (name === 'run_code') {
    parameters = {
      type: 'object',
      properties: {
        code: { type: 'string' },
        timeout_ms: { type: 'integer' },
      },
      required: ['code'],
    };
  }

  return {
    type: 'function',
    function: {
      name,
      description,
      parameters,
    },
  };
}
