import type { MemoryNote } from './types';

export interface ParsedWikilink {
  raw: string;
  target: string;
  alias?: string;
  normalizedTarget: string;
}

export interface VaultGraphNode {
  id: string;
  title: string;
  tags: string[];
  isPinned: boolean;
  isSummary: boolean;
  isDisabled: boolean;
  outLinkIds: string[];
  inLinkIds: string[];
  unresolvedTargets: string[];
  degree: number;
}

export interface VaultGraphEdge {
  sourceId: string;
  targetId: string;
  label: string;
}

export interface VaultTagCount {
  tag: string;
  count: number;
}

export interface VaultTreeNode {
  id: string;
  title: string;
  isGhost: boolean;
  /** Note ID of the parent when ghost, so clicking creates it linked cleanly. */
  parentNoteId?: string;
  depth: number;
  isPinned: boolean;
  degree: number;
  children: VaultTreeNode[];
}

export interface BacklinkSnippet {
  sourceNote: MemoryNote;
  snippet: string;
}

export interface VaultGraph {
  nodes: VaultGraphNode[];
  edges: VaultGraphEdge[];
  nodesById: Map<string, VaultGraphNode>;
  notesById: Map<string, MemoryNote>;
  backlinksById: Map<string, MemoryNote[]>;
  outgoingById: Map<string, MemoryNote[]>;
  unresolvedLinksById: Map<string, string[]>;
  allTags: VaultTagCount[];
}

export interface MarkdownImportResult {
  note: MemoryNote;
  filename: string;
}

const FENCED_CODE_BLOCK_RE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g;
const INLINE_CODE_RE = /`[^`\n]+`/g;
const WIKILINK_RE = /\[\[([^[\]\n]+?)\]\]/g;
const INLINE_TAG_RE = /(?:^|[\s([,;:])#([a-zA-Z][a-zA-Z0-9_/-]{0,40})/g;
const HEX_COLOR_RE = /^[0-9a-f]{3}([0-9a-f]{3})?([0-9a-f]{2})?$/i;

function stripCodeSpans(text: string): string {
  return text.replace(FENCED_CODE_BLOCK_RE, ' ').replace(INLINE_CODE_RE, ' ');
}

export function normalizeLinkTarget(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\.md$/i, '')
    .replace(/\s+/g, ' ');
}

export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_/-]/g, '')
    .replace(/^\/+|\/+$/g, '');
}

const PLACEHOLDER_LINK_TARGETS = new Set([
  'note title',
  'untitled note',
  'linked note',
  'target note',
  'example note',
  'other note',
  'page title',
]);

export function isPlaceholderLinkTarget(target: string): boolean {
  const norm = normalizeLinkTarget(target);
  return !norm || PLACEHOLDER_LINK_TARGETS.has(norm);
}

/**
 * Extracts Obsidian-style `[[Note Title]]` and `[[Note Title|Display]]` wikilinks,
 * skipping fenced/inline code spans and literal placeholder targets.
 */
export function extractWikilinks(text: string): ParsedWikilink[] {
  if (!text) return [];
  const clean = stripCodeSpans(text);
  const seen = new Set<string>();
  const results: ParsedWikilink[] = [];

  for (const match of clean.matchAll(WIKILINK_RE)) {
    const inner = match[1].trim();
    if (!inner) continue;
    const pipeIdx = inner.indexOf('|');
    const targetRaw = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).split('#')[0].trim();
    const alias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() || undefined : undefined;
    if (!targetRaw) continue;
    const normalizedTarget = normalizeLinkTarget(targetRaw);
    if (!normalizedTarget || seen.has(normalizedTarget)) continue;
    if (PLACEHOLDER_LINK_TARGETS.has(normalizedTarget)) continue;
    seen.add(normalizedTarget);
    results.push({
      raw: match[0],
      target: targetRaw,
      ...(alias ? { alias } : {}),
      normalizedTarget,
    });
  }

  return results;
}

/**
 * Extracts normalized `#tags` from note text merged with optional explicit `extraTags`.
 * Ignores Markdown headings, code blocks, and bare hex colors.
 */
export function extractTags(text: string, extraTags?: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const pushTag = (raw: string) => {
    const normalized = normalizeTag(raw);
    if (!normalized || HEX_COLOR_RE.test(normalized) || seen.has(normalized)) return;
    seen.add(normalized);
    result.push(normalized);
  };

  if (Array.isArray(extraTags)) {
    for (const t of extraTags) {
      if (typeof t === 'string') pushTag(t);
    }
  }

  if (text) {
    const clean = stripCodeSpans(text).replace(WIKILINK_RE, ' ');
    for (const match of clean.matchAll(INLINE_TAG_RE)) {
      pushTag(match[1]);
    }
  }

  return result;
}

export function getNoteTags(note: Pick<MemoryNote, 'content' | 'tags'>): string[] {
  return extractTags(note.content, note.tags);
}

/**
 * Resolves a wikilink target string to a note in `notes` by exact ID or normalized title.
 */
export function resolveNoteByLinkTarget(
  notes: MemoryNote[],
  target: string,
): MemoryNote | null {
  const trimmed = target.trim();
  if (!trimmed) return null;
  const byId = notes.find((n) => n.id === trimmed);
  if (byId) return byId;
  const norm = normalizeLinkTarget(trimmed);
  if (!norm) return null;
  return notes.find((n) => normalizeLinkTarget(n.title) === norm) ?? null;
}

/**
 * Builds the full bidirectional link graph across all notes in the vault.
 */
export function buildVaultGraph(notes: MemoryNote[]): VaultGraph {
  const notesById = new Map<string, MemoryNote>();
  const titleToId = new Map<string, string>();
  const backlinksById = new Map<string, MemoryNote[]>();
  const outgoingById = new Map<string, MemoryNote[]>();
  const unresolvedLinksById = new Map<string, string[]>();
  const outIdsById = new Map<string, string[]>();
  const inIdsById = new Map<string, string[]>();
  const tagsById = new Map<string, string[]>();
  const tagCounts = new Map<string, number>();

  for (const note of notes) {
    notesById.set(note.id, note);
    const normTitle = normalizeLinkTarget(note.title);
    if (normTitle && !titleToId.has(normTitle)) {
      titleToId.set(normTitle, note.id);
    }
    backlinksById.set(note.id, []);
    outgoingById.set(note.id, []);
    unresolvedLinksById.set(note.id, []);
    outIdsById.set(note.id, []);
    inIdsById.set(note.id, []);
    const tags = getNoteTags(note);
    tagsById.set(note.id, tags);
    for (const tag of tags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }

  const edges: VaultGraphEdge[] = [];
  const edgeKeys = new Set<string>();

  for (const note of notes) {
    const links = extractWikilinks(note.content);
    const seenOutIds = new Set<string>();
    const unresolved: string[] = [];

    for (const link of links) {
      const targetId = notesById.has(link.target)
        ? link.target
        : titleToId.get(link.normalizedTarget);

      if (!targetId) {
        unresolved.push(link.target);
        continue;
      }
      if (targetId === note.id || seenOutIds.has(targetId)) {
        continue;
      }
      seenOutIds.add(targetId);

      const targetNote = notesById.get(targetId)!;
      outgoingById.get(note.id)!.push(targetNote);
      backlinksById.get(targetId)!.push(note);
      outIdsById.get(note.id)!.push(targetId);
      inIdsById.get(targetId)!.push(note.id);

      const edgeKey = `${note.id}->${targetId}`;
      if (!edgeKeys.has(edgeKey)) {
        edgeKeys.add(edgeKey);
        edges.push({
          sourceId: note.id,
          targetId,
          label: link.alias ?? link.target,
        });
      }
    }

    unresolvedLinksById.set(note.id, unresolved);
  }

  const nodesById = new Map<string, VaultGraphNode>();
  const nodes: VaultGraphNode[] = notes.map((note) => {
    const outLinkIds = outIdsById.get(note.id) ?? [];
    const inLinkIds = inIdsById.get(note.id) ?? [];
    const node: VaultGraphNode = {
      id: note.id,
      title: note.title,
      tags: tagsById.get(note.id) ?? [],
      isPinned: note.isPinned,
      isSummary: note.isSummary,
      isDisabled: note.isDisabled,
      outLinkIds,
      inLinkIds,
      unresolvedTargets: unresolvedLinksById.get(note.id) ?? [],
      degree: outLinkIds.length + inLinkIds.length,
    };
    nodesById.set(note.id, node);
    return node;
  });

  const allTags: VaultTagCount[] = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));

  return {
    nodes,
    edges,
    nodesById,
    notesById,
    backlinksById,
    outgoingById,
    unresolvedLinksById,
    allTags,
  };
}

/**
 * Builds a cycle-safe hierarchical knowledge tree from the Vault graph so users
 * can browse connected hubs -> child notes (including unresolved ghost links) in
 * both the sidebar explorer and the Graph's Tree layout.
 */
export function buildVaultTree(
  graph: VaultGraph,
  visibleIds?: Set<string>,
): { roots: VaultTreeNode[]; unlinked: VaultGraphNode[] } {
  const allowed = (id: string) => !visibleIds || visibleIds.has(id);
  const candidates = graph.nodes.filter((n) => allowed(n.id));
  const candidateSet = new Set(candidates.map((n) => n.id));

  // Unlinked = neither outgoing nor incoming edges within the visible subset
  const connected = candidates.filter(
    (n) =>
      n.outLinkIds.some((id) => candidateSet.has(id)) ||
      n.inLinkIds.some((id) => candidateSet.has(id)) ||
      n.unresolvedTargets.length > 0,
  );
  const connectedSet = new Set(connected.map((n) => n.id));
  const unlinked = candidates
    .filter((n) => !connectedSet.has(n.id))
    .sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || a.title.localeCompare(b.title));

  // Root priority: nodes with 0 visible incoming links, then pinned/highest-out-degree hubs
  const sortRoots = (list: VaultGraphNode[]) =>
    [...list].sort(
      (a, b) =>
        Number(b.isPinned) - Number(a.isPinned) ||
        b.outLinkIds.length - a.outLinkIds.length ||
        b.degree - a.degree ||
        a.title.localeCompare(b.title),
    );

  const primaryRoots = sortRoots(
    connected.filter((n) => !n.inLinkIds.some((id) => candidateSet.has(id))),
  );
  // BFS spanning forest: assigns every node to its shallowest distance from a root hub
  // so multi-linked hubs fan out into clean, balanced trees (instead of flat DFS chains).
  const parentOf = new Map<string, string | null>();
  const childrenOf = new Map<string, string[]>();
  const depthOf = new Map<string, number>();
  const rootIds: string[] = [];

  const enqueueRoot = (rootNode: VaultGraphNode) => {
    if (parentOf.has(rootNode.id)) return;
    parentOf.set(rootNode.id, null);
    depthOf.set(rootNode.id, 0);
    childrenOf.set(rootNode.id, []);
    rootIds.push(rootNode.id);

    const queue: VaultGraphNode[] = [rootNode];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      const currDepth = depthOf.get(curr.id) ?? 0;
      if (currDepth >= 5) continue;

      const outNodes = curr.outLinkIds
        .filter((cid) => candidateSet.has(cid))
        .map((cid) => graph.nodesById.get(cid))
        .filter((cn): cn is VaultGraphNode => Boolean(cn))
        .sort(
          (a, b) =>
            Number(b.isPinned) - Number(a.isPinned) ||
            b.outLinkIds.length - a.outLinkIds.length ||
            a.title.localeCompare(b.title),
        );

      for (const child of outNodes) {
        if (!parentOf.has(child.id)) {
          parentOf.set(child.id, curr.id);
          depthOf.set(child.id, currDepth + 1);
          childrenOf.set(child.id, []);
          childrenOf.get(curr.id)!.push(child.id);
          queue.push(child);
        }
      }
    }
  };

  for (const r of primaryRoots) enqueueRoot(r);
  // Catch pure cycles (every node has an incoming edge)
  for (const n of sortRoots(connected)) enqueueRoot(n);

  const buildSubtree = (nodeId: string, depth: number): VaultTreeNode => {
    const node = graph.nodesById.get(nodeId)!;
    const childIds = childrenOf.get(nodeId) ?? [];
    const childIdSet = new Set(childIds);
    const children: VaultTreeNode[] = childIds.map((cid) => buildSubtree(cid, depth + 1));

    // Include cross-links (only forward/deeper links, not redundant back-to-parent refs)
    for (const outId of node.outLinkIds) {
      if (!candidateSet.has(outId) || childIdSet.has(outId)) continue;
      if (parentOf.get(nodeId) === outId) continue; // skip noisy parent back-link
      const target = graph.nodesById.get(outId);
      if (!target) continue;
      const targetDepth = depthOf.get(outId) ?? 0;
      if (targetDepth >= depth) {
        children.push({
          id: `${node.id}::ref::${target.id}`,
          title: target.title,
          isGhost: false,
          parentNoteId: target.id,
          depth: depth + 1,
          isPinned: target.isPinned,
          degree: target.degree,
          children: [],
        });
      }
    }

    for (const target of node.unresolvedTargets) {
      children.push({
        id: `${node.id}::ghost::${normalizeLinkTarget(target)}`,
        title: target,
        isGhost: true,
        parentNoteId: node.id,
        depth: depth + 1,
        isPinned: false,
        degree: 0,
        children: [],
      });
    }

    return {
      id: node.id,
      title: node.title,
      isGhost: false,
      depth,
      isPinned: node.isPinned,
      degree: node.degree,
      children,
    };
  };

  const roots = rootIds.map((rid) => buildSubtree(rid, 0));

  return { roots, unlinked };
}

/**
 * Returns the set of note IDs within `hops` link steps (outgoing or incoming) of `centerId`.
 */
export function getLocalNeighborhoodIds(
  graph: VaultGraph,
  centerId: string,
  hops = 1,
): Set<string> {
  const visited = new Set<string>();
  if (!graph.nodesById.has(centerId)) return visited;
  visited.add(centerId);
  let frontier = [centerId];

  for (let h = 0; h < hops; h++) {
    const next: string[] = [];
    for (const id of frontier) {
      const node = graph.nodesById.get(id);
      if (!node) continue;
      for (const nbr of [...node.outLinkIds, ...node.inLinkIds]) {
        if (!visited.has(nbr)) {
          visited.add(nbr);
          next.push(nbr);
        }
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }

  return visited;
}

/**
 * Extracts short context lines from backlink notes showing where `targetNote` is cited.
 */
export function getBacklinkSnippets(
  targetNote: MemoryNote,
  backlinks: MemoryNote[],
): BacklinkSnippet[] {
  const normTitle = normalizeLinkTarget(targetNote.title);
  const normId = targetNote.id.toLowerCase();

  return backlinks.map((src) => {
    const lines = src.content.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const matchLine = lines.find((line) => {
      const links = extractWikilinks(line);
      return links.some(
        (l) => l.normalizedTarget === normTitle || l.target.toLowerCase() === normId,
      );
    });
    const raw = matchLine ?? lines[0] ?? '';
    const snippet = raw.length > 140 ? `${raw.slice(0, 137)}...` : raw;
    return { sourceNote: src, snippet };
  });
}

/**
 * Returns a filesystem-safe `.md` filename for a note title (compatible with Obsidian).
 */
export function toSafeMarkdownFilename(title: string): string {
  const withoutControls = Array.from(title.trim())
    .map((ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch))
    .join('');
  const cleaned = withoutControls
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${cleaned || 'Untitled Note'}.md`;
}

/**
 * Serializes a MemoryNote as an Obsidian-compatible Markdown note with YAML frontmatter.
 */
export function noteToMarkdownFile(note: MemoryNote): string {
  const tags = getNoteTags(note);
  const lines = ['---'];
  lines.push(`title: ${JSON.stringify(note.title)}`);
  if (tags.length > 0) {
    lines.push(`tags: [${tags.map((t) => JSON.stringify(t)).join(', ')}]`);
  }
  if (note.isPinned) lines.push('pinned: true');
  if (note.isSummary) lines.push('summary: true');
  if (note.isDisabled) lines.push('disabled: true');
  lines.push(`approved: ${note.userApproved ? 'true' : 'false'}`);
  if (note.sourceReference.trim()) {
    lines.push(`source: ${JSON.stringify(note.sourceReference.trim())}`);
  }
  lines.push(`created: ${new Date(note.createdAt).toISOString()}`);
  lines.push(`updated: ${new Date(note.updatedAt).toISOString()}`);
  lines.push('---', '');
  lines.push(note.content.trim());
  return `${lines.join('\n')}\n`;
}

function parseYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    try {
      if (trimmed.startsWith('"')) return String(JSON.parse(trimmed));
    } catch {
      // fall through
    }
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Parses an Obsidian-compatible Markdown file (with optional YAML frontmatter) into a MemoryNote.
 */
export function markdownFileToNote(
  filename: string,
  rawMarkdown: string,
  createId: () => string,
  nowMs = Date.now(),
): MemoryNote {
  const text = rawMarkdown.replace(/\r\n/g, '\n');
  let body = text;
  let title = filename.replace(/\.md$/i, '').replace(/\.markdown$/i, '').trim() || 'Untitled Note';
  const tags: string[] = [];
  let isPinned = false;
  let isSummary = false;
  let isDisabled = false;
  let userApproved = true;
  let sourceReference = `Imported from ${filename}`;
  let createdAt = nowMs;
  let updatedAt = nowMs;

  const fmMatch = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (fmMatch) {
    body = text.slice(fmMatch[0].length);
    const fmLines = fmMatch[1].split('\n');
    let inTagsList = false;

    for (const line of fmLines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      if (inTagsList && trimmed.startsWith('- ')) {
        const tagVal = normalizeTag(parseYamlScalar(trimmed.slice(2)));
        if (tagVal && !tags.includes(tagVal)) tags.push(tagVal);
        continue;
      }
      inTagsList = false;

      const colonIdx = trimmed.indexOf(':');
      if (colonIdx <= 0) continue;
      const key = trimmed.slice(0, colonIdx).trim().toLowerCase();
      const val = trimmed.slice(colonIdx + 1).trim();

      if (key === 'title' && val) {
        title = parseYamlScalar(val) || title;
      } else if (key === 'tags') {
        if (!val) {
          inTagsList = true;
        } else if (val.startsWith('[') && val.endsWith(']')) {
          const inner = val.slice(1, -1);
          for (const item of inner.split(',')) {
            const tagVal = normalizeTag(parseYamlScalar(item));
            if (tagVal && !tags.includes(tagVal)) tags.push(tagVal);
          }
        } else {
          for (const item of val.split(/[,\s]+/)) {
            const tagVal = normalizeTag(parseYamlScalar(item));
            if (tagVal && !tags.includes(tagVal)) tags.push(tagVal);
          }
        }
      } else if (key === 'pinned') {
        isPinned = val.toLowerCase() === 'true';
      } else if (key === 'summary') {
        isSummary = val.toLowerCase() === 'true';
      } else if (key === 'disabled') {
        isDisabled = val.toLowerCase() === 'true';
      } else if (key === 'approved') {
        userApproved = val.toLowerCase() !== 'false';
      } else if (key === 'source' && val) {
        sourceReference = parseYamlScalar(val) || sourceReference;
      } else if (key === 'created' && val) {
        const parsed = Date.parse(parseYamlScalar(val));
        if (Number.isFinite(parsed)) createdAt = parsed;
      } else if (key === 'updated' && val) {
        const parsed = Date.parse(parseYamlScalar(val));
        if (Number.isFinite(parsed)) updatedAt = parsed;
      }
    }
  }

  const trimmedBody = body.trim();
  const mergedTags = extractTags(trimmedBody, tags);

  return {
    id: `note_${createId().slice(0, 8)}`,
    title,
    content: trimmedBody || title,
    sourceReference,
    sourceMessageIds: [],
    ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
    isPinned,
    isSummary,
    isDisabled,
    userApproved,
    createdAt,
    updatedAt,
  };
}

/**
 * Bundles notes into a single readable Markdown export file (delimited per note)
 * that can also be imported cleanly back into LowCon's Obsidian Lite vault.
 */
export function exportVaultAsSingleMarkdown(notes: MemoryNote[]): string {
  if (notes.length === 0) return '';
  return notes
    .map((n) => `<!-- lowcon-note: ${toSafeMarkdownFilename(n.title)} -->\n${noteToMarkdownFile(n)}`)
    .join('\n\n---\n\n');
}

/**
 * Splits a single bundled Markdown export back into individual `{filename, raw}` entries.
 * If no `<!-- lowcon-note: ... -->` markers exist, treats the entire text as one note.
 */
export function splitBundledMarkdown(
  filename: string,
  raw: string,
): Array<{ filename: string; raw: string }> {
  const markerRe = /<!--\s*lowcon-note:\s*(.+?)\s*-->\r?\n/g;
  const matches = [...raw.matchAll(markerRe)];
  if (matches.length === 0) {
    return [{ filename, raw }];
  }
  const parts: Array<{ filename: string; raw: string }> = [];
  for (let i = 0; i < matches.length; i++) {
    const start = (matches[i].index ?? 0) + matches[i][0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? raw.length) : raw.length;
    const chunk = raw.slice(start, end).replace(/\r?\n\r?\n---\r?\n\r?\n$/, '').trim();
    if (chunk) {
      parts.push({ filename: matches[i][1].trim() || filename, raw: chunk });
    }
  }
  return parts;
}

const CODE_SEGMENT_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;

/**
 * Rewrites `[[oldTitle]]`, `[[oldTitle|Alias]]`, `[[oldTitle#Heading]]`, and
 * `[[oldTitle#Heading|Alias]]` references outside fenced/inline code spans.
 */
export function renameWikilinkReferences(
  content: string,
  oldTitle: string,
  newTitle: string,
): { content: string; changed: boolean } {
  const oldNorm = normalizeLinkTarget(oldTitle);
  const trimmedNew = newTitle.trim();
  if (!content || !oldNorm || !trimmedNew || oldNorm === normalizeLinkTarget(trimmedNew)) {
    return { content, changed: false };
  }

  let changed = false;
  const segments = content.split(CODE_SEGMENT_RE);
  const updated = segments.map((segment, idx) => {
    // Odd indices are captured code blocks / inline code spans; leave untouched.
    if (idx % 2 === 1) return segment;
    return segment.replace(WIKILINK_RE, (full, inner: string) => {
      const pipeIdx = inner.indexOf('|');
      const targetPart = pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner;
      const aliasPart = pipeIdx >= 0 ? inner.slice(pipeIdx) : '';
      const hashIdx = targetPart.indexOf('#');
      const baseTarget = hashIdx >= 0 ? targetPart.slice(0, hashIdx) : targetPart;
      const headingPart = hashIdx >= 0 ? targetPart.slice(hashIdx) : '';
      if (normalizeLinkTarget(baseTarget) !== oldNorm) {
        return full;
      }
      changed = true;
      return `[[${trimmedNew}${headingPart}${aliasPart}]]`;
    });
  });

  return { content: changed ? updated.join('') : content, changed };
}

/**
 * Propagates a renamed note title to wikilinks across all other notes in `notes`.
 * Leaves `notes` untouched when the normalized title did not change.
 */
export function propagateRenamedNoteTitle(
  notes: MemoryNote[],
  renamedNoteId: string,
  oldTitle: string,
  newTitle: string,
  nowMs: number = Date.now(),
): MemoryNote[] {
  const oldNorm = normalizeLinkTarget(oldTitle);
  const newNorm = normalizeLinkTarget(newTitle);
  if (!oldNorm || !newNorm || oldNorm === newNorm) {
    return notes;
  }

  let anyChanged = false;
  const next = notes.map((note) => {
    if (note.id === renamedNoteId) return note;
    const res = renameWikilinkReferences(note.content, oldTitle, newTitle);
    if (!res.changed) return note;
    anyChanged = true;
    return {
      ...note,
      content: res.content,
      updatedAt: nowMs,
    };
  });
  return anyChanged ? next : notes;
}
