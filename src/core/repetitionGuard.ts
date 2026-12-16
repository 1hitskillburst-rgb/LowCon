export interface RepetitionMatch {
  kind: 'exact_tail_cycle' | 'consecutive_lines';
  unit: string;
  repeats: number;
  /** Character offset in the input string where the kept content (including first copy) ends. */
  keepEnd: number;
  /** Character offset in the input string where the repeated copies start. */
  repeatStart: number;
}

export interface RepetitionSanitizeResult {
  cleaned: string;
  detected: RepetitionMatch | null;
}

export interface LiveRepetitionMonitorState {
  tripped: boolean;
  match: RepetitionMatch | null;
}

export interface LiveRepetitionMonitor {
  /** Feed the latest full accumulated buffer string (not a delta). Returns non-null match if tripped. */
  check(buffer: string): RepetitionMatch | null;
  getState(): LiveRepetitionMonitorState;
  reset(): void;
}

const TAIL_WINDOW_CHARS = 3600;
const MIN_PERIOD_CHARS = 10;
const MAX_LINE_SCAN = 80;

/**
 * Lexical gate that rejects structural code/Markdown/JSON repetition (e.g., closing tags,
 * braces, horizontal rules, indentation, table dividers) while matching natural-language or
 * prose-like loops.
 */
function passesLexicalGate(unit: string, minWords: number, minNonWs: number): boolean {
  const nonWs = unit.replace(/\s+/g, '').length;
  if (nonWs < minNonWs) return false;
  const words = unit.match(/[A-Za-z\u00C0-\u024F]{2,}/g) ?? [];
  if (words.length >= minWords) return true;
  const alnum = unit.replace(/[^A-Za-z0-9_]/g, '').length;
  return words.length >= 2 && alnum >= Math.max(24, minNonWs + 8);
}

function requiredRepeatsForPeriod(period: number): number {
  if (period >= 60) return 3;
  if (period >= 24) return 4;
  if (period >= 16) return 6;
  return 8;
}

/**
 * Computes Z-array on a reversed slice `tail` so `z[p]` equals the length of the longest
 * suffix over which `tail[i] === tail[i - p]` holds going backwards from `tail.length - 1`.
 * Runs in strict O(N) time and memory.
 */
function computeReversedZ(tail: string): Int32Array {
  const n = tail.length;
  const z = new Int32Array(n);
  let left = 0;
  let right = 0;

  for (let i = 1; i < n; i++) {
    let k = 0;
    if (i <= right) {
      k = Math.min(right - i + 1, z[i - left]);
    }
    while (i + k < n && tail.charCodeAt(n - 1 - k) === tail.charCodeAt(n - 1 - (i + k))) {
      k++;
    }
    z[i] = k;
    if (i + k - 1 > right) {
      left = i;
      right = i + k - 1;
    }
  }
  return z;
}

/**
 * Adjusts `keepEnd` slightly forward (at most `min(r, 4)` chars) if prefix-bleed caused the
 * boundary to cut right before a sentence terminator or newline (e.g. "Done. Repeat. Repeat."
 * bleeding the "." and chopping the trailing "." of the first copy).
 */
function adjustKeepEndForBoundary(tail: string, rawKeepEnd: number, remainder: number): number {
  const maxShift = Math.min(remainder, 4, tail.length - rawKeepEnd);
  if (maxShift <= 0 || rawKeepEnd <= 0) return rawKeepEnd;

  const prev = tail[rawKeepEnd - 1];
  if (prev === '\n') return rawKeepEnd;

  for (let k = 1; k <= maxShift; k++) {
    const ch = tail[rawKeepEnd + k - 1];
    if (ch === '\n') {
      return rawKeepEnd + k;
    }
  }

  if (prev === '.' || prev === '!' || prev === '?') {
    return rawKeepEnd;
  }

  for (let k = 1; k <= maxShift; k++) {
    const ch = tail[rawKeepEnd + k - 1];
    const next = rawKeepEnd + k < tail.length ? tail[rawKeepEnd + k] : '';
    if ((ch === '.' || ch === '!' || ch === '?') && (!next || /\s/.test(next))) {
      // Also include an immediate newline right after the punctuation if present inside maxShift
      if (k + 1 <= maxShift && tail[rawKeepEnd + k] === '\n') {
        return rawKeepEnd + k + 1;
      }
      return rawKeepEnd + k;
    }
  }

  return rawKeepEnd;
}

function detectExactTailCycle(text: string): RepetitionMatch | null {
  const tailOffset = Math.max(0, text.length - TAIL_WINDOW_CHARS);
  const tail = tailOffset > 0 ? text.slice(tailOffset) : text;
  const n = tail.length;
  if (n < MIN_PERIOD_CHARS * 3) return null;

  const z = computeReversedZ(tail);
  const maxPeriod = Math.floor(n / 3);

  for (let p = MIN_PERIOD_CHARS; p <= maxPeriod; p++) {
    const m = z[p];
    const minRepeats = requiredRepeatsForPeriod(p);
    // Total copies covering the tail = 1 (the base copy) + floor(m / p)
    const fullCopies = 1 + Math.floor(m / p);
    if (fullCopies < minRepeats) continue;

    // Ensure `p` is the primitive period rather than an integer multiple of a shorter period
    // that wouldn't pass on its own, or pick the shortest valid `p` (loop iterates ascending).
    const rawKeepEnd = n - m;
    const remainder = m % p;
    const adjustedTailKeepEnd = adjustKeepEndForBoundary(tail, rawKeepEnd, remainder);
    const unitStart = Math.max(0, adjustedTailKeepEnd - p);
    const unit = tail.slice(unitStart, adjustedTailKeepEnd);

    const minWords = p >= 24 ? 3 : 3;
    const minNonWs = p >= 24 ? 14 : 8;
    if (!passesLexicalGate(unit, minWords, minNonWs)) {
      continue;
    }

    const keepEnd = tailOffset + adjustedTailKeepEnd;
    return {
      kind: 'exact_tail_cycle',
      unit,
      repeats: fullCopies,
      keepEnd,
      repeatStart: keepEnd,
    };
  }

  return null;
}

function normalizeListLine(line: string): string {
  return line
    .trim()
    .replace(/^(?:[-*•]+|\d+[.)])\s+/, '')
    .replace(/\s+/g, ' ');
}

function detectConsecutiveRepeatedLines(text: string): RepetitionMatch | null {
  if (text.length < 60) return null;

  const lines: Array<{ start: number; end: number; raw: string; norm: string }> = [];
  let cursor = 0;
  while (cursor <= text.length) {
    const nlIdx = text.indexOf('\n', cursor);
    const end = nlIdx === -1 ? text.length : nlIdx;
    const raw = text.slice(cursor, end);
    const norm = normalizeListLine(raw);
    if (norm.length > 0) {
      lines.push({ start: cursor, end: nlIdx === -1 ? end : end + 1, raw, norm });
    }
    if (nlIdx === -1) break;
    cursor = nlIdx + 1;
  }

  if (lines.length < 4) return null;
  const recent = lines.slice(-MAX_LINE_SCAN);

  // Check if the final non-empty line might be a partial in-flight copy of the preceding repeated line.
  const last = recent[recent.length - 1];
  const prev = recent[recent.length - 2];
  let anchorIdx = recent.length - 1;
  if (
    last.norm.length > 0 &&
    last.norm !== prev.norm &&
    prev.norm.startsWith(last.norm) &&
    text[text.length - 1] !== '\n'
  ) {
    anchorIdx = recent.length - 2;
  }

  const targetNorm = recent[anchorIdx].norm;
  if (!passesLexicalGate(targetNorm, 3, 16)) {
    return null;
  }

  let runStartIdx = anchorIdx;
  while (runStartIdx > 0 && recent[runStartIdx - 1].norm === targetNorm) {
    runStartIdx--;
  }

  const repeatCount = anchorIdx - runStartIdx + 1;
  if (repeatCount < 4) return null;

  const firstCopy = recent[runStartIdx];
  return {
    kind: 'consecutive_lines',
    unit: firstCopy.raw.trim(),
    repeats: repeatCount,
    keepEnd: firstCopy.end,
    repeatStart: firstCopy.end,
  };
}

/**
 * Detects whether the trailing portion of `text` has entered a verbatim or normalized-line
 * repetition loop. Safe against normal code, Markdown tables, braces, and short 2x emphasis.
 */
export function detectVerbatimRepetition(text: string): RepetitionMatch | null {
  if (!text || text.length < MIN_PERIOD_CHARS * 3) return null;
  return detectExactTailCycle(text) ?? detectConsecutiveRepeatedLines(text);
}

/**
 * Strips any trailing verbatim repetition loop from `text`, preserving a single clean copy of
 * the repeated unit and discarding duplicate and partial trailing copies.
 */
export function stripTrailingRepetition(text: string): RepetitionSanitizeResult {
  if (!text) return { cleaned: '', detected: null };
  let current = text;
  let firstMatch: RepetitionMatch | null = null;

  // Run up to 2 passes in case stripping an inner fast cycle exposes a slower outer cycle.
  for (let pass = 0; pass < 2; pass++) {
    const match = detectVerbatimRepetition(current);
    if (!match) break;
    if (!firstMatch) firstMatch = match;
    const truncated = current.slice(0, match.keepEnd).trimEnd();
    if (truncated.length >= current.length) break;
    current = truncated;
  }

  return { cleaned: current, detected: firstMatch };
}

/**
 * Creates a throttled streaming monitor intended to run inside `onToken` / `onThinkingToken`.
 * Inspects the accumulated buffer every `checkIntervalChars` chars (default 24) to keep streaming
 * overhead negligible while tripping almost immediately when a loop starts.
 */
export function createLiveRepetitionMonitor(checkIntervalChars = 24): LiveRepetitionMonitor {
  let lastCheckedLength = 0;
  let state: LiveRepetitionMonitorState = { tripped: false, match: null };

  return {
    check(buffer: string): RepetitionMatch | null {
      if (state.tripped) return state.match;
      if (buffer.length < MIN_PERIOD_CHARS * 3) return null;
      if (buffer.length - lastCheckedLength < checkIntervalChars) return null;
      lastCheckedLength = buffer.length;

      const match = detectVerbatimRepetition(buffer);
      if (match) {
        state = { tripped: true, match };
        return match;
      }
      return null;
    },
    getState(): LiveRepetitionMonitorState {
      return state;
    },
    reset(): void {
      lastCheckedLength = 0;
      state = { tripped: false, match: null };
    },
  };
}
