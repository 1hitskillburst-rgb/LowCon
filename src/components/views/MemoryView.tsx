import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Columns2,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  FolderTree,
  GitFork,
  Hash,
  Link2,
  List,
  Pin,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { retrieveMemoryNotes } from '../../core/memory';
import {
  buildVaultGraph,
  buildVaultTree,
  exportVaultAsSingleMarkdown,
  extractTags,
  getBacklinkSnippets,
  getLocalNeighborhoodIds,
  getNoteTags,
  isPlaceholderLinkTarget,
  markdownFileToNote,
  normalizeTag,
  resolveNoteByLinkTarget,
  splitBundledMarkdown,
  type VaultTreeNode,
} from '../../core/obsidianVault';
import { formatRelativeTime } from '../../core/privacy';
import type { MemoryNote } from '../../core/types';
import { LeftSidebarToggleButton } from '../layout/SidebarToggleIcons';
import { VaultGraphCanvas } from './VaultGraphCanvas';

export type MemoryFilter = 'all' | 'pinned' | 'in_prompt' | 'summaries';
type VaultViewMode = 'split' | 'note' | 'graph';
type ExplorerMode = 'tree' | 'list';

interface MemoryViewProps {
  notes: MemoryNote[];
  includedMemoryIds: string[];
  activeSessionId: string;
  canSummarizeActiveSession: boolean;
  requestedFilter?: { filter: MemoryFilter; seq: number } | null;
  leftSidebarOpen?: boolean;
  onToggleLeftSidebar?: () => void;
  hideTopHeader?: boolean;
  onGenerateSessionSummary: () => void;
  onCreateNote: (input: {
    title: string;
    content: string;
    sourceReference: string;
    tags?: string[];
    isPinned: boolean;
    isSummary: boolean;
  }) => string | void;
  onUpdateNote: (
    noteId: string,
    patch: Partial<
      Pick<
        MemoryNote,
        'title' | 'content' | 'sourceReference' | 'tags' | 'isPinned' | 'isDisabled' | 'userApproved'
      >
    >,
  ) => void;
  onDeleteNote: (noteId: string) => void;
  onImportNotes?: (notes: MemoryNote[]) => number | void;
}

function renderInlineTokens(
  text: string,
  allNotes: MemoryNote[],
  onOpenLink: (target: string) => void,
  onSelectTag: (tag: string) => void,
  keyPrefix: string,
): React.ReactNode[] {
  const tokenRe =
    /(\[\[[^[\]\n]+?\]\]|\*\*[^*\n]+?\*\*|`[^`\n]+`|(?:^|[\s([,;:])#[a-zA-Z][a-zA-Z0-9_/-]{0,40})/g;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let k = 0;

  for (const match of text.matchAll(tokenRe)) {
    const start = match.index ?? 0;
    const raw = match[0];
    if (start > lastIndex) {
      nodes.push(<React.Fragment key={`${keyPrefix}_t_${k++}`}>{text.slice(lastIndex, start)}</React.Fragment>);
    }

    if (raw.startsWith('[[')) {
      const inner = raw.slice(2, -2).trim();
      const pipeIdx = inner.indexOf('|');
      const target = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).split('#')[0].trim();
      const label = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : target) || target;
      const resolved = resolveNoteByLinkTarget(allNotes, target);
      nodes.push(
        <button
          key={`${keyPrefix}_l_${k++}`}
          type="button"
          onClick={() => onOpenLink(target)}
          title={resolved ? `Open "${resolved.title}"` : `Create note "${target}"`}
          className={`inline-flex items-center gap-0.5 rounded-[5px] px-1.5 py-px font-medium transition-colors ${
            resolved
              ? 'bg-[var(--lc-accent)]/12 text-[var(--lc-accent)] hover:bg-[var(--lc-accent)]/22'
              : 'border border-dashed border-[var(--lc-surf-line)] text-[var(--lc-ink2)] hover:border-[var(--lc-accent)] hover:text-[var(--lc-accent)]'
          }`}
        >
          <span>{label}</span>
          <ArrowUpRight className="h-3 w-3 shrink-0 opacity-70" />
        </button>,
      );
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}_b_${k++}`} className="font-semibold text-[var(--lc-ink)]">
          {raw.slice(2, -2)}
        </strong>,
      );
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      nodes.push(
        <code
          key={`${keyPrefix}_c_${k++}`}
          className="rounded-[4px] bg-[var(--lc-surf-hover)] px-1 py-px font-mono text-[12px] text-[var(--lc-ink)]"
        >
          {raw.slice(1, -1)}
        </code>,
      );
    } else {
      const hashIdx = raw.indexOf('#');
      const prefix = raw.slice(0, hashIdx);
      const norm = normalizeTag(raw.slice(hashIdx));
      if (prefix) nodes.push(<React.Fragment key={`${keyPrefix}_p_${k++}`}>{prefix}</React.Fragment>);
      nodes.push(
        <button
          key={`${keyPrefix}_g_${k++}`}
          type="button"
          onClick={() => onSelectTag(norm)}
          className="inline rounded-[5px] bg-[var(--lc-surf-hover)] px-1.5 py-px text-[12px] font-medium text-[var(--lc-ink2)] hover:text-[var(--lc-accent)]"
        >
          #{norm}
        </button>,
      );
    }
    lastIndex = start + raw.length;
  }

  if (lastIndex < text.length) {
    nodes.push(<React.Fragment key={`${keyPrefix}_t_${k++}`}>{text.slice(lastIndex)}</React.Fragment>);
  }
  return nodes;
}

function renderLinkedContent(
  content: string,
  allNotes: MemoryNote[],
  onOpenLink: (target: string) => void,
  onSelectTag: (tag: string) => void,
): React.ReactNode[] {
  const lines = content.split('\n');
  const nodes: React.ReactNode[] = [];
  let activeFence: '```' | '~~~' | null = null;
  let codeLines: string[] = [];
  let codeStartIdx = 0;

  const flushCodeBlock = () => {
    if (codeLines.length === 0) return;
    nodes.push(
      <pre
        key={`code_${codeStartIdx}`}
        className="my-1.5 overflow-x-auto rounded-lg border border-[var(--lc-line)] bg-[var(--lc-panel)] px-3 py-2 font-mono text-[12px] leading-[1.55] text-[var(--lc-ink2)]"
      >
        <code>{codeLines.join('\n')}</code>
      </pre>,
    );
    codeLines = [];
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const trimmed = line.trim();
    const fenceMatch = /^(```|~~~)/.exec(trimmed);
    if (fenceMatch) {
      const fence = fenceMatch[1] as '```' | '~~~';
      if (!activeFence) {
        activeFence = fence;
        codeStartIdx = idx;
        continue;
      }
      if (activeFence === fence) {
        flushCodeBlock();
        activeFence = null;
        continue;
      }
    }
    if (activeFence) {
      codeLines.push(line);
      continue;
    }

    const key = `ln_${idx}`;
    if (!trimmed) {
      nodes.push(<div key={key} className="h-2.5" />);
      continue;
    }
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const cls =
        level === 1
          ? 'mt-1 mb-1 text-[16px] font-bold tracking-tight text-[var(--lc-ink)]'
          : level === 2
            ? 'mt-2.5 mb-1 text-[14.5px] font-semibold text-[var(--lc-ink)]'
            : 'mt-2 mb-0.5 text-[13.5px] font-semibold text-[var(--lc-ink2)]';
      nodes.push(
        <div key={key} className={cls}>
          {renderInlineTokens(headingMatch[2], allNotes, onOpenLink, onSelectTag, key)}
        </div>,
      );
      continue;
    }
    const bulletMatch = /^[-*]\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      nodes.push(
        <div key={key} className="flex items-start gap-2 pl-1 leading-[1.62]">
          <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--lc-accent)]/70" />
          <div className="min-w-0 flex-1">
            {renderInlineTokens(bulletMatch[1], allNotes, onOpenLink, onSelectTag, key)}
          </div>
        </div>,
      );
      continue;
    }
    nodes.push(
      <div key={key} className="leading-[1.66]">
        {renderInlineTokens(line, allNotes, onOpenLink, onSelectTag, key)}
      </div>,
    );
  }
  if (activeFence) {
    flushCodeBlock();
  }
  return nodes;
}

export const MemoryView: React.FC<MemoryViewProps> = ({
  notes,
  includedMemoryIds,
  activeSessionId: _activeSessionId,
  canSummarizeActiveSession,
  requestedFilter,
  leftSidebarOpen = true,
  onToggleLeftSidebar,
  hideTopHeader = false,
  onGenerateSessionSummary,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onImportNotes,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<MemoryFilter>('all');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<VaultViewMode>('split');
  const [explorerMode, setExplorerMode] = useState<ExplorerMode>('tree');
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<Set<string>>(() => new Set());
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(notes[0]?.id ?? null);
  const [peekOpen, setPeekOpen] = useState(true);
  const [showAllTags, setShowAllTags] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isCreatingDraft, setIsCreatingDraft] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftSource, setDraftSource] = useState('');
  const [draftTagsText, setDraftTagsText] = useState('');
  const [draftPinned, setDraftPinned] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [expandLinkedInSearch, setExpandLinkedInSearch] = useState(true);
  const [linkQuery, setLinkQuery] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const editorTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (requestedFilter) setFilter(requestedFilter.filter);
  }, [requestedFilter]);

  const includedSet = useMemo(() => new Set(includedMemoryIds), [includedMemoryIds]);

  const isNoteInActivePrompt = useMemo(
    () => (note: MemoryNote) =>
      !note.isDisabled && (includedSet.has(note.id) || (note.isPinned && !note.isSummary)),
    [includedSet],
  );

  const inPromptIds = useMemo(
    () => new Set(notes.filter(isNoteInActivePrompt).map((n) => n.id)),
    [notes, isNoteInActivePrompt],
  );

  const vaultGraph = useMemo(() => buildVaultGraph(notes), [notes]);

  const hasSearch = searchQuery.trim().length > 0;

  // Base filtered set (by filter chip + active tag)
  const baseVisibleNotes = useMemo(
    () =>
      notes.filter((note) => {
        if (filter === 'pinned' && !note.isPinned) return false;
        if (filter === 'in_prompt' && !isNoteInActivePrompt(note)) return false;
        if (filter === 'summaries' && !note.isSummary) return false;
        if (activeTag && !getNoteTags(note).includes(activeTag)) return false;
        return true;
      }),
    [notes, filter, activeTag, isNoteInActivePrompt],
  );

  const baseVisibleIds = useMemo(() => new Set(baseVisibleNotes.map((n) => n.id)), [baseVisibleNotes]);

  // Search-scored entries (with optional 1-hop linked expansion)
  const filteredEntries = useMemo(() => {
    const scored = retrieveMemoryNotes(notes, {
      query: searchQuery.trim() || undefined,
      tagFilter: activeTag ?? undefined,
      includeDisabled: true,
      limit: notes.length,
      expandWithLinkedNotes: expandLinkedInSearch,
    });
    return scored.filter(({ note }) => {
      if (filter === 'pinned') return note.isPinned;
      if (filter === 'in_prompt') return isNoteInActivePrompt(note);
      if (filter === 'summaries') return note.isSummary;
      return true;
    });
  }, [notes, searchQuery, activeTag, filter, expandLinkedInSearch, isNoteInActivePrompt]);

  const matchedIds = useMemo(
    () => (hasSearch ? new Set(filteredEntries.map((e) => e.note.id)) : null),
    [hasSearch, filteredEntries],
  );

  const vaultTree = useMemo(
    () => buildVaultTree(vaultGraph, hasSearch && matchedIds ? matchedIds : baseVisibleIds),
    [vaultGraph, hasSearch, matchedIds, baseVisibleIds],
  );

  // Keep a valid selection when notes exist (without reopening a dismissed Graph Peek drawer)
  useEffect(() => {
    if (viewMode === 'graph' && !peekOpen) return;
    if (selectedNoteId && notes.some((n) => n.id === selectedNoteId)) return;
    setSelectedNoteId(filteredEntries[0]?.note.id ?? notes[0]?.id ?? null);
    setIsEditing(false);
  }, [notes, selectedNoteId, filteredEntries, viewMode, peekOpen]);

  const selectedNote = useMemo(
    () => notes.find((n) => n.id === selectedNoteId) ?? null,
    [notes, selectedNoteId],
  );

  const selectedGraphNode = selectedNote ? vaultGraph.nodesById.get(selectedNote.id) ?? null : null;
  const outgoingNotes = useMemo(
    () => (selectedNote ? vaultGraph.outgoingById.get(selectedNote.id) ?? [] : []),
    [selectedNote, vaultGraph],
  );
  const backlinkNotes = useMemo(
    () => (selectedNote ? vaultGraph.backlinksById.get(selectedNote.id) ?? [] : []),
    [selectedNote, vaultGraph],
  );
  const backlinkSnippets = useMemo(
    () => (selectedNote ? getBacklinkSnippets(selectedNote, backlinkNotes) : []),
    [selectedNote, backlinkNotes],
  );
  const unresolvedTargets = selectedNote
    ? vaultGraph.unresolvedLinksById.get(selectedNote.id) ?? []
    : [];

  const localNeighborIds = useMemo(
    () => (selectedNote ? getLocalNeighborhoodIds(vaultGraph, selectedNote.id, 1) : new Set<string>()),
    [vaultGraph, selectedNote],
  );

  const startEditing = (note: MemoryNote) => {
    setIsCreatingDraft(false);
    setDraftTitle(note.title);
    setDraftContent(note.content);
    setDraftSource(note.sourceReference);
    setDraftTagsText(getNoteTags(note).join(', '));
    setDraftPinned(note.isPinned);
    setLinkQuery(null);
    setIsEditing(true);
    if (viewMode === 'graph') setViewMode('split');
  };

  const handleSaveEdit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanTitle = draftTitle.trim();
    const cleanContent = draftContent.trim();
    if (!cleanTitle || !cleanContent) return;
    const explicitTags = draftTagsText
      .split(',')
      .map((t) => normalizeTag(t))
      .filter(Boolean);
    const mergedTags = extractTags(cleanContent, explicitTags);

    if (isCreatingDraft) {
      const createdId = onCreateNote({
        title: cleanTitle,
        content: cleanContent,
        sourceReference: draftSource.trim() || 'Vault note',
        ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
        isPinned: draftPinned,
        isSummary: false,
      });
      if (typeof createdId === 'string') {
        setSelectedNoteId(createdId);
      }
      setIsCreatingDraft(false);
      setIsEditing(false);
      setLinkQuery(null);
      return;
    }

    if (!selectedNote) return;
    onUpdateNote(selectedNote.id, {
      title: cleanTitle,
      content: cleanContent,
      sourceReference: draftSource.trim() || 'Vault note',
      tags: mergedTags.length > 0 ? mergedTags : undefined,
      isPinned: draftPinned,
    });
    setIsEditing(false);
    setLinkQuery(null);
  };

  // Opens a clean UNSAVED draft editor — never creates empty "Untitled Note" or fake [[Note Title]] links!
  const createAndOpenNote = (initialTitle = '', initialContent = '') => {
    setIsCreatingDraft(true);
    setDraftTitle(initialTitle);
    setDraftContent(initialContent);
    setDraftSource('Vault note');
    setDraftTagsText('');
    setDraftPinned(false);
    setLinkQuery(null);
    setIsEditing(true);
    if (viewMode === 'graph') setViewMode('split');
  };

  const handleOpenLinkTarget = (target: string, parentNoteId?: string) => {
    const existing = resolveNoteByLinkTarget(notes, target);
    if (existing) {
      setIsCreatingDraft(false);
      setSelectedNoteId(existing.id);
      setIsEditing(false);
      return;
    }
    if (isPlaceholderLinkTarget(target)) return;
    const parentNote = parentNoteId ? notes.find((n) => n.id === parentNoteId) : selectedNote;
    createAndOpenNote(
      target.trim(),
      parentNote && parentNote.title.trim().toLowerCase() !== 'untitled note'
        ? `Related to [[${parentNote.title}]].\n\n`
        : '',
    );
  };

  // Detect live `[[query` while typing for instant autocomplete
  const handleContentChange = (val: string, cursorPos: number) => {
    setDraftContent(val);
    const before = val.slice(0, cursorPos);
    const m = /\[\[([^[\]\n]*)$/.exec(before);
    setLinkQuery(m ? m[1] : null);
  };

  const autocompleteTargets = useMemo(() => {
    if (linkQuery === null) return [];
    const q = linkQuery.trim().toLowerCase();
    return notes
      .filter((n) => n.id !== selectedNote?.id && (!q || n.title.toLowerCase().includes(q)))
      .slice(0, 6);
  }, [linkQuery, notes, selectedNote?.id]);

  const applyAutocomplete = (title: string) => {
    const ta = editorTextareaRef.current;
    if (!ta) return;
    const pos = ta.selectionStart ?? draftContent.length;
    const before = draftContent.slice(0, pos);
    const after = draftContent.slice(pos);
    const replaced = before.replace(/\[\[([^[\]\n]*)$/, `[[${title}]]`);
    setDraftContent(replaced + after);
    setLinkQuery(null);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(replaced.length, replaced.length);
    });
  };

  const toggleTreeCollapse = (id: string) => {
    setCollapsedTreeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExportMarkdown = () => {
    const content = exportVaultAsSingleMarkdown(notes);
    if (!content) return;
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lowcon-vault-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0 || !onImportNotes) return;

    const parsed: MemoryNote[] = [];
    for (const file of files) {
      const raw = await file.text();
      for (const chunk of splitBundledMarkdown(file.name, raw)) {
        parsed.push(
          markdownFileToNote(chunk.filename, chunk.raw, () =>
            `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
          ),
        );
      }
    }
    if (parsed.length > 0) {
      const result = onImportNotes(parsed);
      const importedCount = typeof result === 'number' ? result : parsed.length;
      const skippedCount = Math.max(0, parsed.length - importedCount);
      if (importedCount === 0) {
        setImportNotice(
          `Skipped ${skippedCount} duplicate note${skippedCount === 1 ? '' : 's'}`,
        );
      } else if (skippedCount > 0) {
        setImportNotice(
          `Imported ${importedCount}, skipped ${skippedCount} duplicate${skippedCount === 1 ? '' : 's'}`,
        );
      } else {
        setImportNotice(`Imported ${importedCount} note${importedCount === 1 ? '' : 's'}`);
      }
      window.setTimeout(() => setImportNotice(null), 3500);
    }
  };

  const renderTreeNodes = (items: VaultTreeNode[]): React.ReactNode =>
    items.map((node) => {
      const isRef = node.id.includes('::ref::');
      const targetId = isRef ? node.parentNoteId ?? node.id : node.id;
      const isSelected = !node.isGhost && !isRef && targetId === selectedNoteId;
      const hasKids = node.children.length > 0;
      const collapsed = collapsedTreeIds.has(node.id);

      return (
        <div key={node.id}>
          <div
            style={{ paddingLeft: `${8 + node.depth * 14}px` }}
            className={`group relative flex items-center gap-1 rounded-[6px] py-1 pr-2 text-[12.5px] transition-colors ${
              isSelected
                ? 'bg-[var(--lc-accent)]/12 font-medium text-[var(--lc-ink)]'
                : node.isGhost
                  ? 'text-[var(--lc-mute)] hover:bg-[var(--lc-surface)]/70 hover:text-[var(--lc-ink2)]'
                  : 'text-[var(--lc-ink2)] hover:bg-[var(--lc-surface)]/75 hover:text-[var(--lc-ink)]'
            }`}
          >
            {node.depth > 0 && (
              <span
                style={{ left: `${node.depth * 14 + 2}px` }}
                className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--lc-line)]/80"
              />
            )}
            {hasKids ? (
              <button
                type="button"
                aria-label={collapsed ? 'Expand branch' : 'Collapse branch'}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleTreeCollapse(node.id);
                }}
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--lc-mute)] hover:text-[var(--lc-ink)]"
              >
                {collapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </button>
            ) : (
              <span className="h-4 w-4 shrink-0" />
            )}

            <button
              type="button"
              onClick={() => {
                if (node.isGhost) {
                  handleOpenLinkTarget(node.title, node.parentNoteId);
                } else {
                  setSelectedNoteId(targetId);
                  setIsEditing(false);
                }
              }}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              {node.isGhost ? (
                <Plus className="h-3 w-3 shrink-0 opacity-65" />
              ) : node.isPinned ? (
                <Pin className="h-3 w-3 shrink-0 text-[var(--lc-accent)]" />
              ) : (
                <FileText className="h-3 w-3 shrink-0 opacity-55" />
              )}
              <span className={`truncate ${node.isGhost ? 'italic' : ''}`}>{node.title}</span>
              {isRef && <ArrowUpRight className="h-2.5 w-2.5 shrink-0 opacity-45" />}
            </button>
          </div>
          {hasKids && !collapsed && <div>{renderTreeNodes(node.children)}</div>}
        </div>
      );
    });

  const renderNoteBody = (compact = false) => {
    if (!selectedNote && !isCreatingDraft) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-[12px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-accent)]">
            <GitFork className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-[15.5px] font-semibold text-[var(--lc-ink)]">
              {notes.length === 0 ? 'Your Vault is empty' : 'Select a note'}
            </h2>
            <p className="mt-1 max-w-[340px] text-[12.5px] leading-relaxed text-[var(--lc-ink2)]">
              Connect ideas with{' '}
              <code className="rounded bg-[var(--lc-surface)] px-1 py-0.5 text-[11.5px]">
                [[wikilinks]]
              </code>{' '}
              and{' '}
              <code className="rounded bg-[var(--lc-surface)] px-1 py-0.5 text-[11.5px]">
                #tags
              </code>
              . Chat & Agent mode read and build trees here automatically.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => createAndOpenNote('', '')}
              className="inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--lc-accent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
            >
              <Plus className="h-3.5 w-3.5" />
              New note
            </button>
            {onImportNotes && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--lc-ink)] hover:bg-[var(--lc-surf-hover)]"
              >
                <Upload className="h-3.5 w-3.5" />
                Import .md
              </button>
            )}
          </div>
        </div>
      );
    }

    if (isEditing) {
      return (
        <form
          onSubmit={handleSaveEdit}
          className="relative flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--lc-mute)]">
              Editing
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setIsEditing(false);
                  setIsCreatingDraft(false);
                  setLinkQuery(null);
                }}
                className="rounded-[6px] px-2.5 py-1 text-[12px] text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!draftTitle.trim() || !draftContent.trim()}
                data-testid="vault-save-note-button"
                className="rounded-[6px] bg-[var(--lc-accent)] px-3 py-1 text-[12px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)] disabled:opacity-45"
              >
                Save
              </button>
            </div>
          </div>

          <input
            type="text"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            placeholder="Note title..."
            className="w-full border-b border-[var(--lc-line)] bg-transparent pb-1.5 text-[20px] font-bold text-[var(--lc-ink)] placeholder:text-[var(--lc-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
          />

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={draftTagsText}
              onChange={(e) => setDraftTagsText(e.target.value)}
              placeholder="Tags (comma-separated)"
              className="min-w-[140px] flex-1 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]/70 px-2.5 py-1 text-[12px] text-[var(--lc-ink)] placeholder:text-[var(--lc-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
            />
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]/70 px-2.5 py-1 text-[11.5px] text-[var(--lc-ink2)]">
              <input
                type="checkbox"
                checked={draftPinned}
                onChange={(e) => setDraftPinned(e.target.checked)}
                className="accent-[var(--lc-accent)]"
              />
              Pinned
            </label>
          </div>

          <div className="relative flex flex-1 flex-col">
            <textarea
              ref={editorTextareaRef}
              rows={compact ? 10 : 16}
              value={draftContent}
              onChange={(e) => handleContentChange(e.target.value, e.target.selectionStart)}
              placeholder="Type [[ to link another note, # for tags..."
              className="w-full flex-1 resize-none bg-transparent font-mono text-[13px] leading-relaxed text-[var(--lc-ink)] placeholder:text-[var(--lc-mute)] focus:outline-none"
            />

            {linkQuery !== null && autocompleteTargets.length > 0 && (
              <div className="absolute top-8 left-0 z-20 w-[240px] overflow-hidden rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] shadow-lg">
                <div className="border-b border-[var(--lc-line)] px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-[var(--lc-mute)]">
                  Link note
                </div>
                {autocompleteTargets.map((target) => (
                  <button
                    key={target.id}
                    type="button"
                    onClick={() => applyAutocomplete(target.title)}
                    className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[12px] text-[var(--lc-ink)] hover:bg-[var(--lc-accent)]/12"
                  >
                    <Link2 className="h-3 w-3 text-[var(--lc-accent)]" />
                    <span className="truncate">{target.title}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </form>
      );
    }

    if (!selectedNote) return null;

    return (
      <div className="flex flex-1 flex-col overflow-y-auto px-5 py-4">
        {/* Borderless Obsidian-style document header */}
        <div className="flex items-start justify-between gap-2 pb-3">
          <div className="min-w-0 flex-1">
            <h1 className={`${compact ? 'text-[18px]' : 'text-[22px]'} font-bold tracking-tight text-[var(--lc-ink)]`}>
              {selectedNote.title}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--lc-mute)]">
              <span>{formatRelativeTime(selectedNote.updatedAt)}</span>
              {selectedNote.isPinned && (
                <span className="rounded-[4px] bg-[var(--lc-accent)]/14 px-1.5 py-px font-medium text-[var(--lc-accent)]">
                  Pinned
                </span>
              )}
              {inPromptIds.has(selectedNote.id) && (
                <span className="rounded-[4px] bg-[var(--lc-surf-hover)] px-1.5 py-px text-[var(--lc-ink2)]">
                  Active
                </span>
              )}
              {selectedNote.isDisabled && (
                <span className="rounded-[4px] bg-[var(--lc-surf-hover)] px-1.5 py-px">Muted</span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {selectedNote.isSummary && !selectedNote.userApproved && (
              <button
                type="button"
                onClick={() => onUpdateNote(selectedNote.id, { userApproved: true })}
                className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--lc-accent)] px-2 py-1 text-[11.5px] font-semibold text-[var(--lc-accent-contrast)]"
              >
                <CheckCircle2 className="h-3 w-3" />
                Approve
              </button>
            )}
            <button
              type="button"
              title={selectedNote.isPinned ? 'Unpin rule' : 'Pin rule'}
              onClick={() => onUpdateNote(selectedNote.id, { isPinned: !selectedNote.isPinned })}
              className={`rounded-[6px] p-1.5 transition-colors ${
                selectedNote.isPinned
                  ? 'bg-[var(--lc-accent)]/14 text-[var(--lc-accent)]'
                  : 'text-[var(--lc-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]'
              }`}
            >
              <Pin className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title={selectedNote.isDisabled ? 'Enable note' : 'Mute note'}
              onClick={() => onUpdateNote(selectedNote.id, { isDisabled: !selectedNote.isDisabled })}
              className="rounded-[6px] p-1.5 text-[var(--lc-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
            >
              {selectedNote.isDisabled ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              data-testid="vault-edit-note-button"
              title="Edit note"
              onClick={() => startEditing(selectedNote)}
              className="rounded-[6px] p-1.5 text-[var(--lc-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Delete note"
              aria-label="Delete note"
              onClick={() => onDeleteNote(selectedNote.id)}
              className="rounded-[6px] p-1.5 text-[var(--lc-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {(selectedGraphNode?.tags.length ?? 0) > 0 && (
          <div className="mb-3 flex flex-wrap gap-1">
            {selectedGraphNode!.tags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setActiveTag(tag)}
                className="inline-flex items-center gap-0.5 rounded-[5px] bg-[var(--lc-surf-hover)]/80 px-1.5 py-0.5 text-[11px] text-[var(--lc-ink2)] hover:text-[var(--lc-accent)]"
              >
                <Hash className="h-2.5 w-2.5 opacity-65" />
                {tag}
              </button>
            ))}
          </div>
        )}

        {/* Calm borderless document body */}
        <div
          onDoubleClick={() => startEditing(selectedNote)}
          className="space-y-0.5 border-t border-[var(--lc-line)]/70 pt-3.5 text-[13.5px] break-words [overflow-wrap:anywhere] text-[var(--lc-ink)]"
        >
          {renderLinkedContent(selectedNote.content, notes, handleOpenLinkTarget, (tag) =>
            setActiveTag(tag),
          )}
        </div>

        {/* Compact inline Connections section when in Split / Peek mode */}
        {compact && (
          <div className="mt-5 space-y-3 border-t border-[var(--lc-line)]/70 pt-3.5">
            {(outgoingNotes.length > 0 || unresolvedTargets.length > 0) && (
              <div>
                <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--lc-mute)]">
                  Outgoing ({outgoingNotes.length + unresolvedTargets.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {outgoingNotes.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setSelectedNoteId(t.id);
                        setIsEditing(false);
                      }}
                      className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--lc-accent)]/12 px-2 py-0.5 text-[11.5px] font-medium text-[var(--lc-accent)] hover:bg-[var(--lc-accent)]/20"
                    >
                      <Link2 className="h-3 w-3" />
                      {t.title}
                    </button>
                  ))}
                  {unresolvedTargets.map((target) => (
                    <button
                      key={target}
                      type="button"
                      onClick={() => handleOpenLinkTarget(target)}
                      className="inline-flex items-center gap-1 rounded-[5px] border border-dashed border-[var(--lc-surf-line)] px-2 py-0.5 text-[11.5px] text-[var(--lc-ink2)] hover:border-[var(--lc-accent)] hover:text-[var(--lc-accent)]"
                    >
                      <Plus className="h-3 w-3" />
                      {target}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {backlinkSnippets.length > 0 && (
              <div>
                <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--lc-mute)]">
                  Backlinks ({backlinkSnippets.length})
                </div>
                <div className="space-y-1.5">
                  {backlinkSnippets.map(({ sourceNote, snippet }) => (
                    <button
                      key={sourceNote.id}
                      type="button"
                      onClick={() => {
                        setSelectedNoteId(sourceNote.id);
                        setIsEditing(false);
                      }}
                      className="flex w-full flex-col gap-0.5 rounded-[7px] bg-[var(--lc-surface)]/75 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--lc-surf-hover)]"
                    >
                      <span className="text-[12px] font-medium text-[var(--lc-ink)]">
                        {sourceNote.title}
                      </span>
                      {snippet && (
                        <span className="line-clamp-1 text-[11px] text-[var(--lc-mute)]">
                          {snippet}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--lc-bg)] text-[var(--lc-ink)]">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".md,.markdown,text/markdown"
        onChange={handleImportFiles}
        className="hidden"
      />

      {/* Sleek single-line header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--lc-line)] px-3.5 py-2">
        <div className="flex items-center gap-2.5">
          {!hideTopHeader && onToggleLeftSidebar && (
            <LeftSidebarToggleButton open={leftSidebarOpen} onToggle={onToggleLeftSidebar} />
          )}
          <div className="flex items-center gap-2">
            <span className="text-[13.5px] font-semibold text-[var(--lc-ink)]">Vault</span>
            <span className="text-[11.5px] text-[var(--lc-mute)]">
              {notes.length} · {vaultGraph.edges.length} links
            </span>
          </div>

          <div className="inline-flex rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-0.5">
            {([
              { id: 'split', label: 'Split', Icon: Columns2 },
              { id: 'note', label: 'Note', Icon: FileText },
              { id: 'graph', label: 'Graph', Icon: GitFork },
            ] as const).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                data-testid={`vault-mode-${id}`}
                onClick={() => setViewMode(id)}
                className={`inline-flex items-center gap-1 rounded-[6px] px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  viewMode === id
                    ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)]'
                    : 'text-[var(--lc-ink2)] hover:text-[var(--lc-ink)]'
                }`}
              >
                <Icon className="h-3 w-3" />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {importNotice && (
            <span className="rounded-[5px] bg-[var(--lc-accent)]/14 px-2 py-0.5 text-[11px] font-medium text-[var(--lc-accent)]">
              {importNotice}
            </span>
          )}
          {canSummarizeActiveSession && (
            <button
              type="button"
              title="Summarize active chat into a draft note"
              onClick={() => {
                onGenerateSessionSummary();
                setFilter('summaries');
              }}
              className="rounded-[7px] px-2 py-1 text-[11.5px] font-medium text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
            >
              Summarize
            </button>
          )}
          {onImportNotes && (
            <button
              type="button"
              title="Import Obsidian .md files"
              onClick={() => fileInputRef.current?.click()}
              className="rounded-[7px] p-1.5 text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
            >
              <Upload className="h-3.5 w-3.5" />
            </button>
          )}
          {notes.length > 0 && (
            <button
              type="button"
              title="Export Vault as Markdown"
              onClick={handleExportMarkdown}
              className="rounded-[7px] p-1.5 text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            data-testid="vault-new-note-button"
            onClick={() => createAndOpenNote('', '')}
            className="inline-flex items-center gap-1 rounded-[7px] bg-[var(--lc-accent)] px-2.5 py-1 text-[12px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
          >
            <Plus className="h-3.5 w-3.5" />
            New
          </button>
        </div>
      </header>

      {/* Main Fluid Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Tree / List Explorer */}
        <aside className="flex w-[216px] shrink-0 flex-col border-r border-[var(--lc-line)] bg-[var(--lc-side)]/40">
          <div className="space-y-2 p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--lc-mute)]" />
              <input
                id="memory-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search vault..."
                className="w-full rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]/80 py-1.5 pr-7 pl-8 text-[12px] text-[var(--lc-ink)] placeholder:text-[var(--lc-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-[var(--lc-mute)] hover:text-[var(--lc-ink)]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-1">
              <div className="flex flex-wrap items-center gap-0.5 text-[11px]">
                {([
                  { id: 'all', label: 'All' },
                  { id: 'pinned', label: 'Pinned' },
                  { id: 'in_prompt', label: 'Active' },
                  { id: 'summaries', label: 'Summaries' },
                ] as const).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setFilter(c.id)}
                    className={`rounded-[5px] px-1.5 py-0.5 font-medium transition-colors ${
                      filter === c.id
                        ? 'bg-[var(--lc-surf-hover)] text-[var(--lc-ink)]'
                        : 'text-[var(--lc-mute)] hover:text-[var(--lc-ink2)]'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <div className="inline-flex rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]/60 p-0.5">
                <button
                  type="button"
                  data-testid="vault-explorer-tree"
                  title="Tree view"
                  onClick={() => setExplorerMode('tree')}
                  className={`rounded-[4px] p-1 ${
                    explorerMode === 'tree'
                      ? 'bg-[var(--lc-surf-hover)] text-[var(--lc-ink)]'
                      : 'text-[var(--lc-mute)]'
                  }`}
                >
                  <FolderTree className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  data-testid="vault-explorer-list"
                  title="List view"
                  onClick={() => setExplorerMode('list')}
                  className={`rounded-[4px] p-1 ${
                    explorerMode === 'list'
                      ? 'bg-[var(--lc-surf-hover)] text-[var(--lc-ink)]'
                      : 'text-[var(--lc-mute)]'
                  }`}
                >
                  <List className="h-3 w-3" />
                </button>
              </div>
            </div>

            {hasSearch && (
              <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px] text-[var(--lc-ink2)]">
                <input
                  type="checkbox"
                  checked={expandLinkedInSearch}
                  onChange={(e) => setExpandLinkedInSearch(e.target.checked)}
                  className="accent-[var(--lc-accent)]"
                />
                <span>Include 1-hop linked notes</span>
              </label>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
            {filteredEntries.length === 0 ? (
              <div className="px-3 py-8 text-center text-[11.5px] text-[var(--lc-mute)]">
                No matching notes.
              </div>
            ) : explorerMode === 'tree' && !hasSearch ? (
              <div className="space-y-3">
                {vaultTree.roots.length > 0 && (
                  <div className="space-y-0.5">{renderTreeNodes(vaultTree.roots)}</div>
                )}
                {vaultTree.unlinked.length > 0 && (
                  <div className="space-y-0.5">
                    {vaultTree.roots.length > 0 && (
                      <div className="px-2 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--lc-mute)]">
                        Unlinked
                      </div>
                    )}
                    {vaultTree.unlinked.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          setSelectedNoteId(n.id);
                          setIsEditing(false);
                        }}
                        className={`flex w-full items-center gap-1.5 rounded-[6px] px-2 py-1 text-left text-[12.5px] transition-colors ${
                          n.id === selectedNoteId
                            ? 'bg-[var(--lc-accent)]/12 font-medium text-[var(--lc-ink)]'
                            : 'text-[var(--lc-ink2)] hover:bg-[var(--lc-surface)]/75 hover:text-[var(--lc-ink)]'
                        }`}
                      >
                        {n.isPinned ? (
                          <Pin className="h-3 w-3 shrink-0 text-[var(--lc-accent)]" />
                        ) : (
                          <FileText className="h-3 w-3 shrink-0 opacity-50" />
                        )}
                        <span className="truncate">{n.title}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-0.5">
                {filteredEntries.map(({ note, hopDistance, linkedVia }) => {
                  const isSelected = note.id === selectedNoteId;
                  const deg = vaultGraph.nodesById.get(note.id)?.degree ?? 0;
                  return (
                    <button
                      key={note.id}
                      type="button"
                      onClick={() => {
                        setSelectedNoteId(note.id);
                        setIsEditing(false);
                      }}
                      className={`flex w-full flex-col gap-0.5 rounded-[6px] px-2.5 py-1.5 text-left transition-colors ${
                        isSelected
                          ? 'bg-[var(--lc-accent)]/12 text-[var(--lc-ink)]'
                          : 'text-[var(--lc-ink2)] hover:bg-[var(--lc-surface)]/75'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-[12.5px] font-medium text-[var(--lc-ink)]">
                          {note.title}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          {note.isPinned && <Pin className="h-2.5 w-2.5 text-[var(--lc-accent)]" />}
                          {deg > 0 && (
                            <span className="text-[10px] text-[var(--lc-mute)]">{deg}</span>
                          )}
                        </div>
                      </div>
                      {hopDistance === 1 && linkedVia && (
                        <span className="text-[10px] font-medium text-[var(--lc-accent)]">
                          via {linkedVia}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {vaultGraph.allTags.length > 0 && (
            <div className="flex shrink-0 flex-wrap items-center gap-1 border-t border-[var(--lc-line)] px-2.5 py-2">
              {activeTag && (
                <button
                  type="button"
                  onClick={() => setActiveTag(null)}
                  className="rounded-[4px] bg-[var(--lc-accent)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--lc-accent-contrast)]"
                >
                  #{activeTag} ×
                </button>
              )}
              {(() => {
                const rest = vaultGraph.allTags.filter((t) => t.tag !== activeTag);
                const visible = showAllTags ? rest : rest.slice(0, 6);
                const hiddenCount = rest.length - visible.length;
                return (
                  <>
                    {visible.map(({ tag, count }) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setActiveTag(tag)}
                        className="rounded-[4px] bg-[var(--lc-surface)]/70 px-1.5 py-0.5 text-[10.5px] text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-accent)]"
                      >
                        #{tag} <span className="opacity-55">{count}</span>
                      </button>
                    ))}
                    {hiddenCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowAllTags(true)}
                        className="rounded-[4px] px-1.5 py-0.5 text-[10px] text-[var(--lc-mute)] hover:text-[var(--lc-ink)]"
                      >
                        +{hiddenCount}
                      </button>
                    )}
                    {showAllTags && rest.length > 6 && (
                      <button
                        type="button"
                        onClick={() => setShowAllTags(false)}
                        className="rounded-[4px] px-1.5 py-0.5 text-[10px] text-[var(--lc-mute)] hover:text-[var(--lc-ink)]"
                      >
                        Less
                      </button>
                    )}
                  </>
                );
              })()}
            </div>
          )}
        </aside>

        {/* Center Stage: Split | Note | Graph */}
        {viewMode === 'split' && (
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <div className="relative flex min-h-0 min-w-0 flex-1 border-r border-[var(--lc-line)]">
              <VaultGraphCanvas
                graph={vaultGraph}
                visibleNodeIds={baseVisibleIds}
                highlightedNodeIds={matchedIds}
                selectedNoteId={selectedNoteId}
                inPromptIds={inPromptIds}
                defaultLayout="force"
                onSelectNote={(id) => {
                  setSelectedNoteId(id);
                  setIsEditing(false);
                }}
                onCreateGhostNote={(target, parentId) => handleOpenLinkTarget(target, parentId)}
              />
            </div>
            <div className="flex min-h-0 w-[clamp(270px,33%,380px)] shrink-0 flex-col bg-[var(--lc-bg)]">
              {renderNoteBody(true)}
            </div>
          </div>
        )}

        {viewMode === 'graph' && (
          <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <VaultGraphCanvas
              graph={vaultGraph}
              visibleNodeIds={baseVisibleIds}
              highlightedNodeIds={matchedIds}
              selectedNoteId={selectedNoteId}
              inPromptIds={inPromptIds}
              defaultLayout="force"
              rightInsetPx={selectedNote && peekOpen ? 336 : 0}
              onSelectNote={(id) => {
                setSelectedNoteId(id);
                setPeekOpen(true);
                setIsEditing(false);
              }}
              onCreateGhostNote={(target, parentId) => handleOpenLinkTarget(target, parentId)}
            />
            {selectedNote && peekOpen && (
              <div
                data-testid="vault-peek-drawer"
                className="pointer-events-auto absolute top-12 right-3 bottom-3 flex w-[316px] flex-col overflow-hidden rounded-[12px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]/95 shadow-lg backdrop-blur-md"
              >
                <div className="flex items-center justify-between border-b border-[var(--lc-line)] px-3 py-1.5 text-[11px] text-[var(--lc-mute)]">
                  <span>Peek</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setViewMode('split')}
                      className="rounded px-1.5 py-0.5 text-[11px] text-[var(--lc-accent)] hover:bg-[var(--lc-accent)]/12"
                    >
                      Split
                    </button>
                    <button
                      type="button"
                      data-testid="vault-close-peek-button"
                      aria-label="Close peek"
                      onClick={() => {
                        setPeekOpen(false);
                        setSelectedNoteId(null);
                      }}
                      className="rounded p-0.5 hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {renderNoteBody(true)}
              </div>
            )}
          </div>
        )}

        {viewMode === 'note' && (
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <div className="mx-auto flex min-h-0 w-full max-w-[780px] flex-1 flex-col">
              {renderNoteBody(false)}
            </div>

            {selectedNote && (
              <aside className="flex w-[270px] shrink-0 flex-col gap-4 overflow-y-auto border-l border-[var(--lc-line)] bg-[var(--lc-side)]/35 p-3.5">
                <div>
                  <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--lc-mute)]">
                    Local Graph
                  </div>
                  <VaultGraphCanvas
                    variant="local"
                    graph={vaultGraph}
                    visibleNodeIds={localNeighborIds}
                    selectedNoteId={selectedNote.id}
                    inPromptIds={inPromptIds}
                    onSelectNote={(id) => {
                      setSelectedNoteId(id);
                      setIsEditing(false);
                    }}
                    onCreateGhostNote={(target, parentId) => handleOpenLinkTarget(target, parentId)}
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider text-[var(--lc-mute)]">
                    <span>Outgoing</span>
                    <span>{outgoingNotes.length + unresolvedTargets.length}</span>
                  </div>
                  {outgoingNotes.length === 0 && unresolvedTargets.length === 0 ? (
                    <p className="text-[11.5px] text-[var(--lc-mute)]">
                      Type <code className="text-[10.5px]">[[</code> while editing to link notes.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {outgoingNotes.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setSelectedNoteId(t.id);
                            setIsEditing(false);
                          }}
                          className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--lc-accent)]/12 px-2 py-0.5 text-[11.5px] font-medium text-[var(--lc-accent)] hover:bg-[var(--lc-accent)]/20"
                        >
                          <Link2 className="h-3 w-3" />
                          {t.title}
                        </button>
                      ))}
                      {unresolvedTargets.map((target) => (
                        <button
                          key={target}
                          type="button"
                          onClick={() => handleOpenLinkTarget(target)}
                          className="inline-flex items-center gap-1 rounded-[5px] border border-dashed border-[var(--lc-surf-line)] px-2 py-0.5 text-[11.5px] text-[var(--lc-ink2)] hover:border-[var(--lc-accent)] hover:text-[var(--lc-accent)]"
                        >
                          <Plus className="h-3 w-3" />
                          {target}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider text-[var(--lc-mute)]">
                    <span>Backlinks</span>
                    <span>{backlinkSnippets.length}</span>
                  </div>
                  {backlinkSnippets.length === 0 ? (
                    <p className="text-[11.5px] text-[var(--lc-mute)]">
                      No other notes link here yet.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {backlinkSnippets.map(({ sourceNote, snippet }) => (
                        <button
                          key={sourceNote.id}
                          type="button"
                          onClick={() => {
                            setSelectedNoteId(sourceNote.id);
                            setIsEditing(false);
                          }}
                          className="flex w-full flex-col gap-0.5 rounded-[7px] bg-[var(--lc-surface)]/80 px-2.5 py-1.5 text-left hover:bg-[var(--lc-surf-hover)]"
                        >
                          <span className="text-[12px] font-medium text-[var(--lc-ink)]">
                            {sourceNote.title}
                          </span>
                          {snippet && (
                            <span className="line-clamp-2 text-[11px] leading-snug text-[var(--lc-mute)]">
                              {snippet}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </aside>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
