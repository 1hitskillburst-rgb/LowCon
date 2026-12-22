import type { ConversationTurnCandidate } from './context';
import { safeTruncateChars } from './privacy';
import type { GeneratedFileArtifact, PromptInspection } from './types';

export const MAX_AUTO_CONTINUATION_HOPS = 2;
export const THINKING_GUARD_RATIO = 0.7;

/**
 * Computes the actual `max_tokens` to send on a turn:
 * - Keeps `outputReserve` as the guaranteed floor during packing.
 * - When `expandToFreeContext` is true (default), allows the model to use
 *   all remaining unused free context (`outputReserve + remainingCapacity`).
 */
export function computeTurnMaxTokens(
  inspection: Pick<PromptInspection, 'budgetPartition' | 'remainingCapacity'>,
  expandToFreeContext = true,
): number {
  const floor = Math.max(16, Math.floor(inspection.budgetPartition.outputReserve));
  if (!expandToFreeContext) {
    return floor;
  }
  const free = Math.max(0, Math.floor(inspection.remainingCapacity));
  return Math.max(floor, floor + free);
}

/**
 * Condenses long `<think>` reasoning into a compact head+tail excerpt so a
 * Thinking-to-Answer handoff prompt fits comfortably even in 4K windows.
 */
export function summarizeThinkingForHandoff(thinkingContent: string, maxChars = 1600): string {
  const trimmed = thinkingContent.trim();
  if (!trimmed) return '';
  const chars = Array.from(trimmed);
  if (chars.length <= maxChars) {
    return trimmed;
  }
  const headChars = Math.min(400, Math.floor(maxChars * 0.25));
  const tailChars = Math.max(200, maxChars - headChars - 24);
  const head = chars.slice(0, headChars).join('').trimEnd();
  const tail = chars.slice(chars.length - tailChars).join('').trimStart();
  return `${head}\n\n[...earlier reasoning condensed...]\n\n${tail}`;
}

export function buildThinkingHandoffInstruction(
  thinkingContent: string,
  allowToolCalls = false,
  completedToolLabels?: string[],
): string {
  const summary = summarizeThinkingForHandoff(thinkingContent);
  const parts: string[] = [];
  if (summary) {
    parts.push(`[Reasoning Notes — same conversation context]\n${summary}`);
  }
  if (completedToolLabels && completedToolLabels.length > 0) {
    parts.push(`[Completed Tool Actions]\n- ${completedToolLabels.join('\n- ')}`);
  }
  parts.push(
    allowToolCalls
      ? 'All prior messages and tool outputs earlier in this conversation are still directly in your context above. Continue immediately without re-opening <think> and without re-reading files you already inspected above—emit your answer or the next unexecuted tool call now.'
      : 'All prior messages and tool outputs earlier in this conversation are still directly in your context above. Your analysis is ready—do NOT re-open <think> and do NOT call any tools. Write your complete final answer for the user directly now.',
  );
  return parts.join('\n\n');
}

const READ_ONLY_TOOL_NAMES = new Set([
  'list_files',
  'find_files',
  'file_outline',
  'read_file_lines',
  'read_files_batch',
  'search_in_files',
  'git_status',
  'git_diff',
  'git_log',
  'list_workspace_files',
  'read_attached_chunk',
  'search_attached_file',
  'search_memory',
]);

/**
 * Returns a canonical signature for read-only tool calls so duplicate identical reads
 * inside the same uncompacted turn can be short-circuited without context bloat.
 */
export function buildReadToolSignature(toolName: string, rawArguments: string): string | null {
  if (!READ_ONLY_TOOL_NAMES.has(toolName)) {
    return null;
  }
  let parsed: Record<string, unknown> = {};
  try {
    const candidate = JSON.parse(rawArguments) as unknown;
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      parsed = candidate as Record<string, unknown>;
    }
  } catch {
    return `${toolName}:raw:${rawArguments.trim()}`;
  }
  if (toolName === 'list_files') {
    return `${toolName}:${JSON.stringify({
      subdir: typeof parsed.subdir === 'string' ? parsed.subdir.trim() : '',
      maxEntries: typeof parsed.max_entries === 'number' ? parsed.max_entries : null,
      maxDepth: typeof parsed.max_depth === 'number' ? parsed.max_depth : null,
    })}`;
  }
  if (toolName === 'file_outline') {
    const targetPath =
      typeof parsed.path === 'string'
        ? parsed.path.trim()
        : typeof parsed.file_path === 'string'
          ? parsed.file_path.trim()
          : typeof parsed.filename === 'string'
            ? parsed.filename.trim()
            : '';
    return `${toolName}:${JSON.stringify({
      path: targetPath,
      maxSymbols: typeof parsed.max_symbols === 'number' ? parsed.max_symbols : null,
    })}`;
  }
  if (toolName === 'read_file_lines') {
    const targetPath =
      typeof parsed.path === 'string'
        ? parsed.path.trim()
        : typeof parsed.filename === 'string'
          ? parsed.filename.trim()
          : '';
    return `${toolName}:${JSON.stringify({
      path: targetPath,
      startLine: typeof parsed.start_line === 'number' ? parsed.start_line : 1,
      endLine: typeof parsed.end_line === 'number' ? parsed.end_line : null,
    })}`;
  }
  if (toolName === 'search_in_files') {
    return `${toolName}:${JSON.stringify({
      query: typeof parsed.query === 'string' ? parsed.query : '',
      subdir: typeof parsed.subdir === 'string' ? parsed.subdir.trim() : '',
      filePattern: typeof parsed.file_pattern === 'string' ? parsed.file_pattern.trim() : '',
      caseSensitive: parsed.case_sensitive === true,
      regex: parsed.regex === true,
      contextLines: typeof parsed.context_lines === 'number' ? parsed.context_lines : 0,
      maxMatches: typeof parsed.max_matches === 'number' ? parsed.max_matches : null,
    })}`;
  }
  if (toolName === 'search_attached_file') {
    const filename =
      typeof parsed.filename === 'string'
        ? parsed.filename.trim()
        : typeof parsed.path === 'string'
          ? parsed.path.trim()
          : '';
    return `${toolName}:${JSON.stringify({
      query: typeof parsed.query === 'string' ? parsed.query : '',
      filename,
      caseSensitive: parsed.case_sensitive === true,
      regex: parsed.regex === true,
      contextLines: typeof parsed.context_lines === 'number' ? parsed.context_lines : 1,
      maxMatches: typeof parsed.max_matches === 'number' ? parsed.max_matches : null,
    })}`;
  }
  if (toolName === 'read_attached_chunk') {
    const filename =
      typeof parsed.filename === 'string'
        ? parsed.filename.trim()
        : typeof parsed.path === 'string'
          ? parsed.path.trim()
          : '';
    return `${toolName}:${JSON.stringify({
      filename,
      startLine: typeof parsed.start_line === 'number' ? parsed.start_line : 1,
      endLine: typeof parsed.end_line === 'number' ? parsed.end_line : null,
    })}`;
  }
  if (toolName === 'find_files') {
    return `${toolName}:${JSON.stringify({
      pattern: typeof parsed.pattern === 'string' ? parsed.pattern.trim() : '',
      subdir: typeof parsed.subdir === 'string' ? parsed.subdir.trim() : '',
      maxResults: typeof parsed.max_results === 'number' ? parsed.max_results : null,
    })}`;
  }
  if (toolName === 'read_files_batch') {
    const rawPaths = Array.isArray(parsed.paths)
      ? parsed.paths.filter((p): p is string => typeof p === 'string').map((p) => p.trim())
      : Array.isArray(parsed.files)
        ? parsed.files
            .map((entry) =>
              entry && typeof entry === 'object'
                ? JSON.stringify(entry)
                : typeof entry === 'string'
                  ? entry.trim()
                  : '',
            )
            .filter(Boolean)
        : [];
    return `${toolName}:${JSON.stringify({ paths: rawPaths })}`;
  }
  if (toolName === 'git_status' || toolName === 'git_diff' || toolName === 'git_log') {
    return `${toolName}:${JSON.stringify(parsed)}`;
  }
  if (toolName === 'list_workspace_files') {
    return `${toolName}:{}`;
  }
  if (toolName === 'search_memory') {
    return `${toolName}:${JSON.stringify({
      query: typeof parsed.query === 'string' ? parsed.query.trim().toLowerCase() : '',
      tag: typeof parsed.tag === 'string' ? parsed.tag.trim().toLowerCase() : '',
      pinned_only: parsed.pinned_only === true,
      include_linked: parsed.include_linked !== false,
      limit: typeof parsed.limit === 'number' && Number.isFinite(parsed.limit) ? Math.floor(parsed.limit) : null,
    })}`;
  }
  return `${toolName}:${JSON.stringify({
    query: typeof parsed.query === 'string' ? parsed.query.trim() : '',
  })}`;
}

export function buildContinuationInstruction(partialContent: string, tailChars = 1000): string {
  const trimmed = partialContent.trimEnd();
  const chars = Array.from(trimmed);
  const tail =
    chars.length <= tailChars ? trimmed : `...${chars.slice(chars.length - tailChars).join('')}`;
  return `Your previous response stopped at the token limit mid-output. Continue seamlessly from the exact end below without repeating any text, headings, or code already written:\n\n[Already written tail]\n${tail}`;
}

const COMPACTED_TOOL_NOTE_RE =
  /"note"\s*:\s*"Older\s+(?:read|batch read|directory listing|search results|git output|web search|fetched webpage|vault search|swarm output)\s+compacted/i;

/**
 * Detects whether a `role: "tool"` message payload was compacted into a stub
 * or is a suppression marker rather than verbatim file/tool content.
 */
export function isCompactedToolResultContent(content: string | null | undefined): boolean {
  if (typeof content !== 'string' || !content.trim()) return true;
  if (COMPACTED_TOOL_NOTE_RE.test(content)) return true;
  if (/"status"\s*:\s*"already_in_context"/i.test(content)) return true;
  if (/"compacted"\s*:\s*true/i.test(content)) return true;
  if (/"truncated_for_budget"\s*:\s*true/i.test(content)) return true;
  return false;
}

/**
 * Checks whether a prior read-only tool call's verbatim (uncompacted) result is
 * actually still present in the active `structuredMessages` sent to the model.
 * Prevents `already_in_context` deadlocks after compaction or silent turn trimming.
 */
export function isReadResultVerbatimInMessages(
  messages: ReadonlyArray<{ role?: string; tool_call_id?: string; content?: unknown }> | undefined,
  toolCallId: string | undefined,
): boolean {
  if (!messages || !toolCallId) return false;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg && msg.role === 'tool' && msg.tool_call_id === toolCallId) {
      return typeof msg.content === 'string' && !isCompactedToolResultContent(msg.content);
    }
  }
  return false;
}

/**
 * Trims any accidental overlap when a continuation pass echoes the trailing
 * phrase or lines of the already-streamed response.
 */
export function dedupeContinuationOverlap(existingContent: string, nextChunk: string): string {
  if (!existingContent || !nextChunk) return nextChunk;
  const maxCheck = Math.min(existingContent.length, nextChunk.length, 240);
  for (let len = maxCheck; len >= 12; len--) {
    const suffix = existingContent.slice(existingContent.length - len);
    if (nextChunk.startsWith(suffix)) {
      return nextChunk.slice(len);
    }
  }
  const existingLines = existingContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const lastLine = existingLines[existingLines.length - 1]?.trim();
  if (lastLine && lastLine.length >= 12) {
    const trimmedNext = nextChunk.trimStart();
    if (trimmedNext.startsWith(lastLine)) {
      const idx = nextChunk.indexOf(lastLine);
      return nextChunk.slice(idx + lastLine.length).replace(/^\r?\n/, '');
    }
  }
  // Prevent gluing a brand-new sentence directly onto the end of a sentence terminator
  // (e.g. "first." + "Yes — continuing...") when no exact prefix overlap was matched.
  if (/[.!?]$/.test(existingContent.trimEnd()) && /^[A-Z]/.test(nextChunk)) {
    return `\n\n${nextChunk}`;
  }
  return nextChunk;
}

/**
 * Collapses older `assistant(tool_calls) + tool` turn groups into a single compact
 * summary turn when a multi-round tool session approaches `MANDATORY_EXCEEDS_BUDGET`.
 */
export function distillOlderToolTurns(
  turns: ConversationTurnCandidate[],
  keepRecentGroups = 2,
): ConversationTurnCandidate[] {
  const groupStarts: number[] = [];
  for (let i = 0; i < turns.length; i++) {
    if (turns[i].role === 'assistant' && (turns[i].toolCalls?.length ?? 0) > 0) {
      groupStarts.push(i);
    }
  }
  if (groupStarts.length <= keepRecentGroups) {
    return turns;
  }

  const preserveFromIdx = groupStarts[groupStarts.length - keepRecentGroups];
  const prefix = turns.slice(0, preserveFromIdx);
  const recent = turns.slice(preserveFromIdx);

  const keptNonToolPrefix: ConversationTurnCandidate[] = [];
  const distilledActions: string[] = [];

  for (const turn of prefix) {
    if (turn.role === 'assistant' && turn.toolCalls && turn.toolCalls.length > 0) {
      const names = turn.toolCalls.map((tc) => tc.function.name).join(', ');
      distilledActions.push(names);
    } else if (turn.role === 'tool') {
      const preview = safeTruncateChars(turn.content.replace(/\s+/g, ' ').trim(), 80);
      distilledActions.push(`${turn.name ?? 'tool'} -> ${preview}`);
    } else {
      keptNonToolPrefix.push(turn);
    }
  }

  if (distilledActions.length === 0) {
    return turns;
  }

  return [
    ...keptNonToolPrefix,
    {
      id: 'distilled_tool_history',
      role: 'assistant',
      content: `[Completed earlier tool steps (${distilledActions.length}): ${safeTruncateChars(distilledActions.join(' | '), 500)}]`,
    },
    ...recent,
  ];
}

/**
 * Builds a one-shot recovery prompt when a model completes tool calls or finishes
 * thinking with `stop` / EOS without emitting any visible user-facing text.
 */
export function buildEmptyVisibleAnswerNudge(
  toolActivityLabels: string[],
  thinkingContent: string,
): string {
  const parts: string[] = [];
  const trimmedThinking = summarizeThinkingForHandoff(thinkingContent, 1000);
  if (trimmedThinking) {
    parts.push(`[Reasoning Notes — same conversation context]\n${trimmedThinking}`);
  }
  if (toolActivityLabels.length > 0) {
    parts.push(`[Completed Tool Actions]\n- ${toolActivityLabels.join('\n- ')}`);
  }
  parts.push(
    'All earlier messages and tool results from this turn remain intact in context above. You finished running your steps without writing a visible reply to the user. Provide a concise, clear final answer summarizing what you found, created, changed, or verified—do NOT call any tools and do NOT re-open <think>.',
  );
  return parts.join('\n\n');
}

/**
 * Synthesizes a clean fallback note only when downloadable file artifacts were
 * created and no prose accompanied them. Executed tool actions stay exclusively
 * in the collapsible tool-use dropdown (`AgentActionsDropdown`) instead of being
 * echoed as plain-text chat output.
 */
export function buildEmptyReplyFallbackSummary(
  collectedFiles: Array<Pick<GeneratedFileArtifact, 'filename' | 'isEdited'>>,
  _toolActivityLabels: string[],
): string {
  if (collectedFiles.length > 0) {
    const verb = collectedFiles.every((f) => f.isEdited) ? 'Updated' : 'Created';
    return `${verb} ${collectedFiles.map((f) => `\`${f.filename}\``).join(', ')}. Open the file card below to preview, copy, or download.`;
  }
  return '';
}
