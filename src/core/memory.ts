import type { SummaryExcerptCandidate } from './context';
import { buildVaultGraph, getNoteTags, normalizeTag } from './obsidianVault';
import { safeTruncateChars } from './privacy';
import type { MemoryNote, Session } from './types';

export interface ScoringWeights {
  keywordWeight: number;
  sessionWeight: number;
  pinnedWeight: number;
  recencyWeight: number;
  recencyHalfLifeSecs: number;
}

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  keywordWeight: 1.0,
  sessionWeight: 0.4,
  pinnedWeight: 0.8,
  recencyWeight: 0.3,
  recencyHalfLifeSecs: 7 * 86400, // 7 days
};

export interface ScoredMemoryNote {
  note: MemoryNote;
  finalScore: number;
  keywordScore: number;
  sessionScore: number;
  pinScore: number;
  recencyScore: number;
  rank: number;
  /** 0 for direct lexical/pinned match, 1 when pulled in via a `[[wikilink]]` or backlink. */
  hopDistance?: 0 | 1;
  /** Title of the directly matched note that pulled this neighbor in (when `hopDistance === 1`). */
  linkedVia?: string;
}

export interface RetrievalQueryOptions {
  query?: string;
  sessionId?: string;
  limit?: number;
  includeDisabled?: boolean;
  requireApproved?: boolean;
  pinnedOnly?: boolean;
  excludePinned?: boolean;
  summariesOnly?: boolean;
  /** Optional `#tag` filter (normalized case-insensitively). */
  tagFilter?: string;
  /** When true (default for queried searches), expands direct hits with 1-hop `[[wikilink]]` & backlink neighbors. */
  expandWithLinkedNotes?: boolean;
  /** Max number of 1-hop linked neighbor notes added per query when `expandWithLinkedNotes` is enabled. */
  maxLinkedExpansion?: number;
  /** When true, exclude notes tagged with a different sessionId instead of using sessionId as a ranking boost. */
  strictSessionScope?: boolean;
  weights?: ScoringWeights;
  nowMs?: number;
}

/**
 * Tokenizes and sanitizes raw text for full-text matching (strips FTS5 operators, quotes & punctuation).
 */
export function tokenizeSearchTerms(input: string): string[] {
  const raw = input
    .toLowerCase()
    .replace(/["'‘’“”*:()^[\]{}.,!?;:/\\|<>~`@#$%&+=_-]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 0);
  const standard = raw.filter((w) => w.length >= 2);
  return standard.length > 0 ? standard : raw;
}

function getTokenMatchWeight(docTok: string, qTerm: string): number {
  if (docTok === qTerm) return 1.0;
  if (qTerm.length >= 2 && (docTok.startsWith(qTerm) || docTok.includes(qTerm))) {
    return 0.75;
  }
  if (
    qTerm.length >= 4 &&
    docTok.length >= 3 &&
    qTerm.startsWith(docTok) &&
    qTerm.length - docTok.length <= 3
  ) {
    return 0.6;
  }
  return 0;
}

/**
 * Normalizes memory note text for duplicate detection (case-insensitive, stripped punctuation/markdown).
 */
export function normalizeMemoryComparisonText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[`*_~>#"':()[\]{}.,!?;:/\\|<>@#$%&+=_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeTokenJaccard(aTokens: string[], bTokens: string[]): number {
  const setA = new Set(aTokens);
  const setB = new Set(bTokens);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Finds an existing active non-summary MemoryNote that matches or substantially duplicates
 * the candidate `(title, content)` so LLMs repeating `save_memory_note` cannot create duplicates.
 */
function stripRelatedLinksFooter(text: string): string {
  return text.replace(/\r?\n\r?\nRelated:\s*\[\[[^\n]+$/i, '').trim();
}

export function findDuplicateMemoryNote(
  notes: MemoryNote[],
  candidate: { title: string; content: string; sessionId?: string },
): MemoryNote | null {
  const normCandTitle = normalizeMemoryComparisonText(candidate.title);
  const candBody = stripRelatedLinksFooter(candidate.content);
  const normCandContent = normalizeMemoryComparisonText(candBody);
  if (!normCandContent) return null;

  const candContentTokens = tokenizeSearchTerms(candBody);

  for (const note of notes) {
    if (note.isDisabled || note.isSummary) continue;

    const normNoteTitle = normalizeMemoryComparisonText(note.title);
    const noteBody = stripRelatedLinksFooter(note.content);
    const normNoteContent = normalizeMemoryComparisonText(noteBody);
    if (!normNoteContent) continue;

    // 1. Exact normalized content match (catches identical saves & minor punctuation/casing diffs)
    if (normCandContent === normNoteContent) {
      return note;
    }

    // 2. Containment match when one note is a minor prefix/suffix expansion of the other
    const shorter = normCandContent.length <= normNoteContent.length ? normCandContent : normNoteContent;
    const longer = normCandContent.length <= normNoteContent.length ? normNoteContent : normCandContent;
    if (
      shorter.length >= 12 &&
      longer.includes(shorter) &&
      shorter.length / longer.length >= 0.78
    ) {
      return note;
    }

    // 3. High token overlap on content (catches slight LLM rewordings in the same turn)
    const noteContentTokens = tokenizeSearchTerms(noteBody);
    const contentJaccard = computeTokenJaccard(candContentTokens, noteContentTokens);
    if (candContentTokens.length >= 3 && noteContentTokens.length >= 3 && contentJaccard >= 0.85) {
      return note;
    }

    // 4. Same normalized title + high content overlap
    if (normCandTitle.length >= 4 && normCandTitle === normNoteTitle && contentJaccard >= 0.65) {
      return note;
    }
  }

  return null;
}

/**
 * Exponential half-life recency decay: 2^(-age / halfLifeSecs).
 */
export function calculateRecencyScore(
  updatedAtMs: number,
  nowMs: number,
  halfLifeSecs: number,
): number {
  if (halfLifeSecs <= 0) return 1.0;
  const ageSecs = Math.max(0, (nowMs - updatedAtMs) / 1000);
  return Math.min(1.0, Math.max(0.0, Math.pow(0.5, ageSecs / halfLifeSecs)));
}

/**
 * Computes Okapi BM25 relevance score for a note against a corpus of notes.
 */
function computeBm25(
  queryTerms: string[],
  docText: string,
  avgDocLen: number,
  docFreqs: Map<string, number>,
  totalDocs: number,
): number {
  if (queryTerms.length === 0 || totalDocs === 0) return 0;

  const docTokens = tokenizeSearchTerms(docText);
  if (docTokens.length === 0) return 0;

  const termCounts = new Map<string, number>();
  for (const tok of docTokens) {
    termCounts.set(tok, (termCounts.get(tok) ?? 0) + 1);
  }

  const k1 = 1.5;
  const b = 0.75;
  const docLen = docTokens.length;
  let score = 0;

  for (const qTerm of new Set(queryTerms)) {
    // Support exact token match, prefix/substring match, and simple plural/stem tolerance
    let tf = termCounts.get(qTerm) ?? 0;
    if (tf === 0) {
      for (const [docTok, count] of termCounts.entries()) {
        const w = getTokenMatchWeight(docTok, qTerm);
        if (w > 0) {
          tf += count * w;
        }
      }
    }
    if (tf <= 0) continue;

    const df = docFreqs.get(qTerm) ?? 1;
    const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
    const denom = tf + k1 * (1 - b + b * (docLen / Math.max(1, avgDocLen)));
    score += idf * ((tf * (k1 + 1)) / denom);
  }

  return score;
}

/**
 * Returns all active pinned rules so they are ALWAYS packed into prompt context
 * regardless of whether their text lexically matches the current user query.
 * Durable non-summary pinned rules apply across all chats; pinned summaries stay session-scoped.
 */
export function getPinnedNotesForPrompt(
  notes: MemoryNote[],
  sessionId?: string,
): MemoryNote[] {
  return notes
    .filter((n) => {
      if (!n.isPinned || n.isDisabled) return false;
      if (n.isSummary && !n.userApproved) return false;
      if (n.isSummary && sessionId && n.sessionId && n.sessionId !== sessionId) return false;
      return true;
    })
    .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

/**
 * Full-text BM25 + session + pin + recency retrieval across ALL notes (no arbitrary 50-row cap).
 */
export function retrieveMemoryNotes(
  notes: MemoryNote[],
  options: RetrievalQueryOptions = {},
): ScoredMemoryNote[] {
  const weights = options.weights ?? DEFAULT_SCORING_WEIGHTS;
  const nowMs = options.nowMs ?? Date.now();
  const limit = options.limit ?? notes.length;

  const normalizedTagFilter = options.tagFilter ? normalizeTag(options.tagFilter) : '';
  const eligible = notes.filter((n) => {
    if (!options.includeDisabled && n.isDisabled) return false;
    if (options.requireApproved && n.isSummary && !n.userApproved) return false;
    if (options.pinnedOnly && !n.isPinned) return false;
    if (options.excludePinned && n.isPinned) return false;
    if (options.summariesOnly && !n.isSummary) return false;
    if (normalizedTagFilter && !getNoteTags(n).includes(normalizedTagFilter)) return false;
    if (
      (options.strictSessionScope || options.summariesOnly) &&
      options.sessionId &&
      n.sessionId &&
      n.sessionId !== options.sessionId
    ) {
      return false;
    }
    return true;
  });

  if (eligible.length === 0) return [];

  const queryTerms = options.query ? tokenizeSearchTerms(options.query) : [];
  const hasQuery = queryTerms.length > 0;

  // Build corpus statistics for BM25 (including explicit + inline #tags)
  const docTexts = eligible.map(
    (n) => `${n.title} ${n.content} ${getNoteTags(n).join(' ')} ${n.sourceReference}`,
  );
  const tokenizedDocs = docTexts.map(tokenizeSearchTerms);
  const totalLen = tokenizedDocs.reduce((sum, toks) => sum + toks.length, 0);
  const avgDocLen = totalLen / Math.max(1, eligible.length);

  const docFreqs = new Map<string, number>();
  if (hasQuery) {
    for (const qTerm of new Set(queryTerms)) {
      let count = 0;
      for (const toks of tokenizedDocs) {
        if (toks.some((t) => getTokenMatchWeight(t, qTerm) > 0)) {
          count += 1;
        }
      }
      docFreqs.set(qTerm, count);
    }
  }

  const scored: ScoredMemoryNote[] = [];
  const directById = new Map<string, ScoredMemoryNote>();

  for (let i = 0; i < eligible.length; i++) {
    const note = eligible[i];
    const bm25Raw = hasQuery
      ? computeBm25(queryTerms, docTexts[i], avgDocLen, docFreqs, eligible.length)
      : 0;

    // When a search query is present, only include notes with a positive lexical match
    if (hasQuery && bm25Raw <= 0) {
      continue;
    }

    const keywordNorm = bm25Raw > 0 ? bm25Raw / (1 + bm25Raw) : 0;
    const keywordScore = keywordNorm * weights.keywordWeight;

    const sessionFactor =
      note.sessionId && options.sessionId && note.sessionId === options.sessionId
        ? 1.0
        : !note.sessionId
          ? 0.5
          : 0.0;
    const sessionScore = sessionFactor * weights.sessionWeight;

    const pinScore = note.isPinned ? weights.pinnedWeight : 0;
    const recencyScore =
      calculateRecencyScore(note.updatedAt, nowMs, weights.recencyHalfLifeSecs) *
      weights.recencyWeight;

    const finalScore = keywordScore + sessionScore + pinScore + recencyScore;

    const entry: ScoredMemoryNote = {
      note,
      finalScore,
      keywordScore,
      sessionScore,
      pinScore,
      recencyScore,
      rank: 0,
      hopDistance: 0,
    };
    scored.push(entry);
    directById.set(note.id, entry);
  }

  // 1-hop Obsidian Lite linked-note expansion:
  // When a query matches note A, pull directly linked neighbors (outgoing [[links]] + backlinks)
  // so small-context prompts and Agent searches get connected knowledge without scanning everything.
  const shouldExpandLinks = hasQuery && options.expandWithLinkedNotes !== false && directById.size > 0;
  if (shouldExpandLinks) {
    const graph = buildVaultGraph(eligible);
    const linkedBest = new Map<string, { score: number; viaTitle: string; note: MemoryNote }>();

    const topSeeds = [...scored].sort((a, b) => b.finalScore - a.finalScore).slice(0, 6);
    for (const seed of topSeeds) {
      const neighbors = [
        ...(graph.outgoingById.get(seed.note.id) ?? []),
        ...(graph.backlinksById.get(seed.note.id) ?? []),
      ];
      for (const neighbor of neighbors) {
        if (directById.has(neighbor.id)) continue;
        const candidateScore = seed.finalScore * 0.65;
        const prev = linkedBest.get(neighbor.id);
        if (!prev || candidateScore > prev.score) {
          linkedBest.set(neighbor.id, {
            score: candidateScore,
            viaTitle: seed.note.title,
            note: neighbor,
          });
        }
      }
    }

    const maxExpansion =
      options.maxLinkedExpansion !== undefined
        ? Math.max(0, options.maxLinkedExpansion)
        : Math.max(4, limit);
    const expanded = [...linkedBest.values()]
      .sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt)
      .slice(0, maxExpansion);

    for (const item of expanded) {
      const recencyScore =
        calculateRecencyScore(item.note.updatedAt, nowMs, weights.recencyHalfLifeSecs) *
        weights.recencyWeight;
      const sessionFactor =
        item.note.sessionId && options.sessionId && item.note.sessionId === options.sessionId
          ? 1.0
          : !item.note.sessionId
            ? 0.5
            : 0.0;
      const sessionScore = sessionFactor * weights.sessionWeight;
      const pinScore = item.note.isPinned ? weights.pinnedWeight : 0;
      scored.push({
        note: item.note,
        finalScore: item.score,
        keywordScore: 0,
        sessionScore,
        pinScore,
        recencyScore,
        rank: 0,
        hopDistance: 1,
        linkedVia: item.viaTitle,
      });
    }
  }

  scored.sort((a, b) => {
    if (a.note.isPinned !== b.note.isPinned) return a.note.isPinned ? -1 : 1;
    if (Math.abs(b.finalScore - a.finalScore) > 1e-9) return b.finalScore - a.finalScore;
    if ((a.hopDistance ?? 0) !== (b.hopDistance ?? 0)) {
      return (a.hopDistance ?? 0) - (b.hopDistance ?? 0);
    }
    if (b.note.updatedAt !== a.note.updatedAt) return b.note.updatedAt - a.note.updatedAt;
    return a.note.id.localeCompare(b.note.id);
  });

  const sliced = limit > 0 ? scored.slice(0, limit) : scored;
  return sliced.map((item, idx) => ({ ...item, rank: idx + 1 }));
}

function buildCompactSummaryText(content: string): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  const maxCompactChars = 120;
  if (Array.from(normalized).length <= maxCompactChars) {
    return normalized;
  }
  const truncated = safeTruncateChars(normalized, maxCompactChars - 3);
  return `${truncated}...`;
}

/**
 * Converts approved, enabled summary MemoryNotes into SummaryExcerptCandidates
 * for budget-first context assembly and Stage 2 summary compaction.
 */
export function buildSummaryCandidates(
  notes: MemoryNote[],
  sessionId?: string,
): SummaryExcerptCandidate[] {
  return notes
    .filter((n) => {
      if (n.isDisabled || !n.isSummary || !n.userApproved) return false;
      if (sessionId && n.sessionId && n.sessionId !== sessionId) return false;
      return true;
    })
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .map((n) => {
      const fullText = `${n.title}: ${n.content.trim()}`;
      const compactBody = buildCompactSummaryText(n.content);
      return {
        id: n.id,
        sourceTurnRange: n.sourceReference.trim() || 'session',
        fullText,
        compactText: `${n.title}: ${compactBody}`,
        isPinned: n.isPinned,
      };
    });
}

/**
 * Generates an extractive draft summary MemoryNote from a session's messages.
 * Draft summaries start with `userApproved: false` so users review and approve them
 * in Memory before prompt injection.
 */
export function buildDraftSessionSummary(
  session: Session,
  id: string,
  nowMs = Date.now(),
): MemoryNote | null {
  const validTurns = session.messages.filter(
    (m) => (m.role === 'user' || m.role === 'assistant') && !m.isError && m.content.trim().length > 0,
  );
  if (validTurns.length === 0) {
    return null;
  }

  const lines = validTurns.map((m, idx) => {
    const speaker = m.role === 'user' ? 'User' : 'Assistant';
    const compact = m.content.replace(/\s+/g, ' ').trim();
    const snippet = Array.from(compact).length > 140 ? `${safeTruncateChars(compact, 137)}...` : compact;
    return `${idx + 1}. ${speaker}: ${snippet}`;
  });

  const turnRange = validTurns.length === 1 ? '1' : `1-${validTurns.length}`;
  return {
    id,
    sessionId: session.id,
    title: `Summary: ${safeTruncateChars(session.title, 40)}`,
    content: lines.join('\n'),
    sourceReference: `Session "${session.title}" (turns ${turnRange})`,
    sourceMessageIds: validTurns.map((m) => m.id),
    isPinned: false,
    isSummary: true,
    isDisabled: false,
    userApproved: false,
    createdAt: nowMs,
    updatedAt: nowMs,
  };
}
