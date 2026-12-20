import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  GitFork,
  Hash,
  Link2,
  Pin,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { retrieveMemoryNotes } from '../../core/memory';
import {
  buildVaultGraph,
  exportVaultAsSingleMarkdown,
  extractTags,
  getNoteTags,
  markdownFileToNote,
  normalizeTag,
  resolveNoteByLinkTarget,
  splitBundledMarkdown,
} from '../../core/obsidianVault';
import { formatRelativeTime } from '../../core/privacy';
import type { MemoryNote } from '../../core/types';
import { LeftSidebarToggleButton } from '../layout/SidebarToggleIcons';
import { VaultGraphCanvas } from './VaultGraphCanvas';

export type MemoryFilter = 'all' | 'pinned' | 'in_prompt' | 'summaries';
type VaultMode = 'note' | 'graph';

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
  onImportNotes?: (notes: MemoryNote[]) => void;
}

/**
 * Renders note content with clickable `[[wikilinks]]` and `#tags`.
 */
function renderLinkedNoteContent(
  content: string,
  allNotes: MemoryNote[],
  onOpenLink: (target: string) => void,
  onSelectTag: (tag: string) => void,
): React.ReactNode[] {
  const tokenRe = /(\[\[[^[\]\n]+?\]\]|(?:^|[\s([,;:])#[a-zA-Z][a-zA-Z0-9_/-]{0,40})/g;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let keyCounter = 0;

  for (const match of content.matchAll(tokenRe)) {
    const start = match.index ?? 0;
    const raw = match[0];

    if (start > lastIndex) {
      nodes.push(<React.Fragment key={`t_${keyCounter++}`}>{content.slice(lastIndex, start)}</React.Fragment>);
    }

    if (raw.startsWith('[[')) {
      const inner = raw.slice(2, -2).trim();
      const pipeIdx = inner.indexOf('|');
      const target = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).split('#')[0].trim();
      const label = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : target) || target;
      const resolved = resolveNoteByLinkTarget(allNotes, target);
      nodes.push(
        <button
          key={`l_${keyCounter++}`}
          type="button"
          onClick={() => onOpenLink(target)}
          title={resolved ? `Open "${resolved.title}"` : `Create note "${target}"`}
          className={`inline-flex items-center gap-0.5 rounded-[5px] px-1.5 py-0.5 text-[13px] font-medium transition-colors ${
            resolved
              ? 'bg-[var(--lc-accent)]/14 text-[var(--lc-accent)] hover:bg-[var(--lc-accent)]/24'
              : 'border border-dashed border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-ink2)] hover:border-[var(--lc-accent)] hover:text-[var(--lc-accent)]'
          }`}
        >
          <span>{label}</span>
          <ArrowUpRight className="h-3 w-3 shrink-0 opacity-75" />
        </button>,
      );
    } else {
      const hashIdx = raw.indexOf('#');
      const prefix = raw.slice(0, hashIdx);
      const tagRaw = raw.slice(hashIdx);
      const norm = normalizeTag(tagRaw);
      if (prefix) {
        nodes.push(<React.Fragment key={`p_${keyCounter++}`}>{prefix}</React.Fragment>);
      }
      nodes.push(
        <button
          key={`g_${keyCounter++}`}
          type="button"
          onClick={() => onSelectTag(norm)}
          className="inline rounded-[5px] bg-[var(--lc-surf-hover)] px-1.5 py-0.5 text-[12px] font-medium text-[var(--lc-ink2)] hover:text-[var(--lc-accent)]"
        >
          #{norm}
        </button>,
      );
    }

    lastIndex = start + raw.length;
  }

  if (lastIndex < content.length) {
    nodes.push(<React.Fragment key={`t_${keyCounter++}`}>{content.slice(lastIndex)}</React.Fragment>);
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
  const [vaultMode, setVaultMode] = useState<VaultMode>('note');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(notes[0]?.id ?? null);
  const [isEditing, setIsEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftSource, setDraftSource] = useState('');
  const [draftTagsText, setDraftTagsText] = useState('');
  const [draftPinned, setDraftPinned] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [expandLinkedInSearch, setExpandLinkedInSearch] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const editorTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (requestedFilter) {
      setFilter(requestedFilter.filter);
    }
  }, [requestedFilter]);

  const includedSet = useMemo(() => new Set(includedMemoryIds), [includedMemoryIds]);

  const isNoteInActivePrompt = useMemo(
    () => (note: MemoryNote) =>
      !note.isDisabled &&
      (includedSet.has(note.id) || (note.isPinned && !note.isSummary)),
    [includedSet],
  );

  const inPromptIds = useMemo(
    () => new Set(notes.filter(isNoteInActivePrompt).map((n) => n.id)),
    [notes, isNoteInActivePrompt],
  );

  const vaultGraph = useMemo(() => buildVaultGraph(notes), [notes]);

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

  const visibleNodeIds = useMemo(
    () => new Set(filteredEntries.map((entry) => entry.note.id)),
    [filteredEntries],
  );

  // Keep a valid selected note whenever the note list changes
  useEffect(() => {
    if (selectedNoteId && notes.some((n) => n.id === selectedNoteId)) return;
    setSelectedNoteId(filteredEntries[0]?.note.id ?? notes[0]?.id ?? null);
    setIsEditing(false);
  }, [notes, selectedNoteId, filteredEntries]);

  const selectedNote = useMemo(
    () => notes.find((n) => n.id === selectedNoteId) ?? null,
    [notes, selectedNoteId],
  );

  const selectedGraphNode = selectedNote ? vaultGraph.nodesById.get(selectedNote.id) ?? null : null;
  const outgoingNotes = selectedNote ? vaultGraph.outgoingById.get(selectedNote.id) ?? [] : [];
  const backlinkNotes = selectedNote ? vaultGraph.backlinksById.get(selectedNote.id) ?? [] : [];
  const unresolvedTargets = selectedNote
    ? vaultGraph.unresolvedLinksById.get(selectedNote.id) ?? []
    : [];

  const startEditing = (note: MemoryNote) => {
    setDraftTitle(note.title);
    setDraftContent(note.content);
    setDraftSource(note.sourceReference);
    setDraftTagsText(getNoteTags(note).join(', '));
    setDraftPinned(note.isPinned);
    setIsEditing(true);
    setVaultMode('note');
  };

  const handleSaveEdit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedNote || !draftTitle.trim() || !draftContent.trim()) return;
    const explicitTags = draftTagsText
      .split(',')
      .map((t) => normalizeTag(t))
      .filter(Boolean);
    const mergedTags = extractTags(draftContent, explicitTags);
    onUpdateNote(selectedNote.id, {
      title: draftTitle.trim(),
      content: draftContent.trim(),
      sourceReference: draftSource.trim() || 'Vault note',
      tags: mergedTags.length > 0 ? mergedTags : undefined,
      isPinned: draftPinned,
    });
    setIsEditing(false);
  };

  const createAndOpenNote = (initialTitle = 'Untitled Note', initialContent = '') => {
    const newId = onCreateNote({
      title: initialTitle,
      content:
        initialContent ||
        `Write durable rules, architecture decisions, or notes here.\n\nLink related notes with [[Note Title]] and categorize with #tags.`,
      sourceReference: 'Vault note',
      isPinned: false,
      isSummary: false,
    });
    if (typeof newId === 'string') {
      setSelectedNoteId(newId);
      setDraftTitle(initialTitle);
      setDraftContent(initialContent);
      setDraftSource('Vault note');
      setDraftTagsText('');
      setDraftPinned(false);
      setIsEditing(true);
      setVaultMode('note');
    } else {
      setIsEditing(false);
    }
  };

  const handleOpenLinkTarget = (target: string) => {
    const existing = resolveNoteByLinkTarget(notes, target);
    if (existing) {
      setSelectedNoteId(existing.id);
      setIsEditing(false);
      setVaultMode('note');
      return;
    }
    createAndOpenNote(target, `Created from [[${selectedNote?.title ?? 'Vault'}]].\n\n`);
  };

  const handleInsertLinkAtCursor = (targetTitle: string) => {
    const token = `[[${targetTitle}]]`;
    const ta = editorTextareaRef.current;
    if (!ta) {
      setDraftContent((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${token}`);
      return;
    }
    const start = ta.selectionStart ?? draftContent.length;
    const end = ta.selectionEnd ?? start;
    const next = `${draftContent.slice(0, start)}${token}${draftContent.slice(end)}`;
    setDraftContent(next);
    requestAnimationFrame(() => {
      ta.focus();
      const pos = start + token.length;
      ta.setSelectionRange(pos, pos);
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
      const chunks = splitBundledMarkdown(file.name, raw);
      for (const chunk of chunks) {
        parsed.push(
          markdownFileToNote(chunk.filename, chunk.raw, () =>
            `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
          ),
        );
      }
    }
    if (parsed.length > 0) {
      onImportNotes(parsed);
      setImportNotice(`Imported ${parsed.length} note${parsed.length === 1 ? '' : 's'} from Markdown`);
      window.setTimeout(() => setImportNotice(null), 3500);
    }
  };

  const filterChips: Array<{ id: MemoryFilter; label: string }> = [
    { id: 'all', label: `All (${notes.length})` },
    { id: 'pinned', label: `Pinned (${notes.filter((n) => n.isPinned).length})` },
    { id: 'in_prompt', label: `Active (${inPromptIds.size})` },
    { id: 'summaries', label: `Summaries (${notes.filter((n) => n.isSummary).length})` },
  ];

  const linkableSuggestions = useMemo(
    () =>
      notes
        .filter((n) => n.id !== selectedNote?.id)
        .slice(0, 10)
        .map((n) => n.title),
    [notes, selectedNote?.id],
  );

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

      {/* Top toolbar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--lc-line)] px-4 py-2.5">
        <div className="flex items-center gap-3">
          {!hideTopHeader && onToggleLeftSidebar && (
            <LeftSidebarToggleButton open={leftSidebarOpen} onToggle={onToggleLeftSidebar} />
          )}
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-semibold text-[var(--lc-ink)]">Vault</span>
            <span className="rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--lc-mute)]">
              {notes.length} notes · {vaultGraph.edges.length} links
            </span>
          </div>

          {/* Note / Graph mode toggle */}
          <div className="inline-flex rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-0.5">
            <button
              type="button"
              data-testid="vault-mode-note"
              onClick={() => setVaultMode('note')}
              className={`inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-colors ${
                vaultMode === 'note'
                  ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)]'
                  : 'text-[var(--lc-ink2)] hover:text-[var(--lc-ink)]'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              Note
            </button>
            <button
              type="button"
              data-testid="vault-mode-graph"
              onClick={() => setVaultMode('graph')}
              className={`inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-colors ${
                vaultMode === 'graph'
                  ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)]'
                  : 'text-[var(--lc-ink2)] hover:text-[var(--lc-ink)]'
              }`}
            >
              <GitFork className="h-3.5 w-3.5" />
              Graph
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {importNotice && (
            <span className="rounded-[6px] bg-[var(--lc-accent)]/15 px-2 py-1 text-[11.5px] font-medium text-[var(--lc-accent)]">
              {importNotice}
            </span>
          )}
          {canSummarizeActiveSession && (
            <button
              type="button"
              onClick={() => {
                onGenerateSessionSummary();
                setFilter('summaries');
              }}
              className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Summarize</span>
            </button>
          )}
          {onImportNotes && (
            <button
              type="button"
              title="Import Obsidian .md files"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import .md</span>
            </button>
          )}
          {notes.length > 0 && (
            <button
              type="button"
              title="Export Vault as Markdown"
              onClick={handleExportMarkdown}
              className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export</span>
            </button>
          )}
          <button
            type="button"
            data-testid="vault-new-note-button"
            onClick={() => createAndOpenNote('Untitled Note', '')}
            className="inline-flex items-center gap-1 rounded-[7px] bg-[var(--lc-accent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Note</span>
          </button>
        </div>
      </header>

      {/* Main split layout: Explorer left, Note / Graph right */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Explorer Pane */}
        <aside className="flex w-[280px] shrink-0 flex-col border-r border-[var(--lc-line)] bg-[var(--lc-side)]/55">
          <div className="space-y-2.5 border-b border-[var(--lc-line)] p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--lc-mute)]" />
              <input
                id="memory-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search notes, [[links]], #tags..."
                className="w-full rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] py-1.5 pr-2.5 pl-8 text-[12.5px] text-[var(--lc-ink)] placeholder:text-[var(--lc-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {filterChips.map((chip) => {
                const active = filter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setFilter(chip.id)}
                    className={`rounded-[6px] px-2 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)]'
                        : 'border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)]'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            {searchQuery.trim() && (
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--lc-ink2)]">
                <input
                  type="checkbox"
                  checked={expandLinkedInSearch}
                  onChange={(e) => setExpandLinkedInSearch(e.target.checked)}
                  className="accent-[var(--lc-accent)]"
                />
                <span>Include 1-hop linked notes</span>
              </label>
            )}

            {vaultGraph.allTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                {activeTag && (
                  <button
                    type="button"
                    onClick={() => setActiveTag(null)}
                    className="rounded-[5px] bg-[var(--lc-accent)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--lc-accent-contrast)]"
                  >
                    #{activeTag} ×
                  </button>
                )}
                {vaultGraph.allTags
                  .filter((t) => t.tag !== activeTag)
                  .slice(0, 8)
                  .map(({ tag, count }) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setActiveTag(tag)}
                      className="inline-flex items-center gap-0.5 rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--lc-ink2)] hover:border-[var(--lc-accent)] hover:text-[var(--lc-accent)]"
                    >
                      <Hash className="h-2.5 w-2.5 opacity-70" />
                      {tag}
                      <span className="opacity-60">{count}</span>
                    </button>
                  ))}
              </div>
            )}
          </div>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {filteredEntries.length === 0 ? (
              <div className="px-3 py-8 text-center text-[12px] text-[var(--lc-mute)]">
                No matching notes in Vault.
              </div>
            ) : (
              filteredEntries.map(({ note, hopDistance, linkedVia }) => {
                const isSelected = note.id === selectedNoteId;
                const gNode = vaultGraph.nodesById.get(note.id);
                const degree = gNode?.degree ?? 0;
                const inPrompt = inPromptIds.has(note.id);
                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => {
                      setSelectedNoteId(note.id);
                      setIsEditing(false);
                    }}
                    className={`group flex w-full flex-col gap-1 rounded-[8px] border px-2.5 py-2 text-left transition-colors ${
                      isSelected
                        ? 'border-[var(--lc-accent)]/50 bg-[var(--lc-surface)] text-[var(--lc-ink)]'
                        : 'border-transparent hover:bg-[var(--lc-surface)]/65 text-[var(--lc-ink2)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-[12.5px] font-medium text-[var(--lc-ink)]">
                        {note.title}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {note.isPinned && <Pin className="h-3 w-3 text-[var(--lc-accent)]" />}
                        {degree > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-[var(--lc-mute)]">
                            <Link2 className="h-2.5 w-2.5" />
                            {degree}
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="line-clamp-2 text-[11px] leading-snug text-[var(--lc-mute)]">
                      {note.content}
                    </p>

                    <div className="flex flex-wrap items-center gap-1 pt-0.5 text-[10px]">
                      {hopDistance === 1 && linkedVia && (
                        <span className="rounded-[4px] bg-[var(--lc-accent)]/14 px-1.5 py-0.5 font-medium text-[var(--lc-accent)]">
                          via {linkedVia}
                        </span>
                      )}
                      {inPrompt && (
                        <span className="rounded-[4px] bg-[var(--lc-surf-hover)] px-1.5 py-0.5 text-[var(--lc-ink2)]">
                          In prompt
                        </span>
                      )}
                      {note.isDisabled && (
                        <span className="rounded-[4px] bg-[var(--lc-surf-hover)] px-1.5 py-0.5 text-[var(--lc-mute)]">
                          Muted
                        </span>
                      )}
                      {note.isSummary && !note.userApproved && (
                        <span className="rounded-[4px] bg-[var(--lc-accent)]/12 px-1.5 py-0.5 text-[var(--lc-accent)]">
                          Draft
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Main Pane: Graph or Note Reader/Editor */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {vaultMode === 'graph' ? (
            <VaultGraphCanvas
              graph={vaultGraph}
              visibleNodeIds={visibleNodeIds}
              selectedNoteId={selectedNoteId}
              inPromptIds={inPromptIds}
              onSelectNote={(id) => {
                setSelectedNoteId(id);
                setIsEditing(false);
                setVaultMode('note');
              }}
            />
          ) : !selectedNote ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-[14px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-accent)]">
                <GitFork className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-[var(--lc-ink)]">
                  Your Obsidian Lite Vault
                </h2>
                <p className="mt-1 max-w-[400px] text-[13px] text-[var(--lc-ink2)]">
                  Save durable rules, architecture decisions, and notes connected with{' '}
                  <code className="rounded bg-[var(--lc-surface)] px-1 py-0.5 text-[12px]">
                    [[wikilinks]]
                  </code>{' '}
                  and <code className="rounded bg-[var(--lc-surface)] px-1 py-0.5 text-[12px]">#tags</code>.
                  Both Chat and Agent mode automatically retrieve linked neighbor notes.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => createAndOpenNote('Project Rules', '#rules\n\nWrite key conventions here and link related notes with [[Architecture]].')}
                  className="inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--lc-accent)] px-3.5 py-2 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                >
                  <Plus className="h-4 w-4" />
                  Create first note
                </button>
                {onImportNotes && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--lc-ink)] hover:bg-[var(--lc-surf-hover)]"
                  >
                    <Upload className="h-4 w-4" />
                    Import Obsidian .md
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-7 py-5">
              <div className="mx-auto w-full max-w-[780px] space-y-5">
                {isEditing ? (
                  <form onSubmit={handleSaveEdit} className="space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-medium uppercase tracking-wide text-[var(--lc-mute)]">
                        Editing Note
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setIsEditing(false)}
                          className="rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)]"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          data-testid="vault-save-note-button"
                          className="rounded-[7px] bg-[var(--lc-accent)] px-3.5 py-1.5 text-[12px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                        >
                          Save Note
                        </button>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      placeholder="Note title..."
                      className="w-full rounded-[9px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3.5 py-2 text-[18px] font-bold text-[var(--lc-ink)] placeholder:text-[var(--lc-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
                    />

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <input
                        type="text"
                        value={draftTagsText}
                        onChange={(e) => setDraftTagsText(e.target.value)}
                        placeholder="Tags (comma-separated, e.g. rules, architecture)"
                        className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12.5px] text-[var(--lc-ink)] placeholder:text-[var(--lc-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
                      />
                      <input
                        type="text"
                        value={draftSource}
                        onChange={(e) => setDraftSource(e.target.value)}
                        placeholder="Source reference"
                        className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12.5px] text-[var(--lc-ink)] placeholder:text-[var(--lc-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
                      />
                    </div>

                    <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--lc-ink2)]">
                      <input
                        type="checkbox"
                        checked={draftPinned}
                        onChange={(e) => setDraftPinned(e.target.checked)}
                        className="accent-[var(--lc-accent)]"
                      />
                      <span>Pin rule (always include in active prompt)</span>
                    </label>

                    <textarea
                      ref={editorTextareaRef}
                      rows={12}
                      value={draftContent}
                      onChange={(e) => setDraftContent(e.target.value)}
                      placeholder="Write concise durable facts or rules. Link other notes using [[Note Title]] and add #tags..."
                      className="w-full resize-y rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-3.5 font-mono text-[13px] leading-relaxed text-[var(--lc-ink)] placeholder:text-[var(--lc-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
                    />

                    {linkableSuggestions.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[11px] text-[var(--lc-mute)]">Insert link:</span>
                        {linkableSuggestions.map((title) => (
                          <button
                            key={title}
                            type="button"
                            onClick={() => handleInsertLinkAtCursor(title)}
                            className="rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-0.5 text-[11px] text-[var(--lc-ink2)] hover:border-[var(--lc-accent)] hover:text-[var(--lc-accent)]"
                          >
                            + [[{title}]]
                          </button>
                        ))}
                      </div>
                    )}
                  </form>
                ) : (
                  <>
                    {/* Reader header */}
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--lc-line)] pb-4">
                      <div className="min-w-0 flex-1 space-y-2">
                        <h1 className="text-[22px] font-bold tracking-tight text-[var(--lc-ink)]">
                          {selectedNote.title}
                        </h1>
                        <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--lc-mute)]">
                          <span>{selectedNote.sourceReference || 'Vault note'}</span>
                          <span>·</span>
                          <span>Updated {formatRelativeTime(selectedNote.updatedAt)}</span>
                          {selectedNote.isPinned && (
                            <span className="rounded-[5px] bg-[var(--lc-accent)]/15 px-1.5 py-0.5 font-medium text-[var(--lc-accent)]">
                              Pinned
                            </span>
                          )}
                          {inPromptIds.has(selectedNote.id) && (
                            <span className="rounded-[5px] bg-[var(--lc-surf-hover)] px-1.5 py-0.5 font-medium text-[var(--lc-ink2)]">
                              In active prompt
                            </span>
                          )}
                          {selectedNote.isDisabled && (
                            <span className="rounded-[5px] bg-[var(--lc-surf-hover)] px-1.5 py-0.5 text-[var(--lc-mute)]">
                              Muted
                            </span>
                          )}
                        </div>
                        {(selectedGraphNode?.tags.length ?? 0) > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {selectedGraphNode!.tags.map((tag) => (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => setActiveTag(tag)}
                                className="inline-flex items-center gap-0.5 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-0.5 text-[11.5px] text-[var(--lc-ink2)] hover:border-[var(--lc-accent)] hover:text-[var(--lc-accent)]"
                              >
                                <Hash className="h-3 w-3 opacity-70" />
                                {tag}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {selectedNote.isSummary && !selectedNote.userApproved && (
                          <button
                            type="button"
                            onClick={() => onUpdateNote(selectedNote.id, { userApproved: true })}
                            className="inline-flex items-center gap-1 rounded-[7px] bg-[var(--lc-accent)] px-2.5 py-1.5 text-[12px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Approve
                          </button>
                        )}
                        <button
                          type="button"
                          title={selectedNote.isPinned ? 'Unpin rule' : 'Pin rule'}
                          onClick={() =>
                            onUpdateNote(selectedNote.id, { isPinned: !selectedNote.isPinned })
                          }
                          className={`rounded-[7px] border p-1.5 transition-colors ${
                            selectedNote.isPinned
                              ? 'border-[var(--lc-accent)]/50 bg-[var(--lc-accent)]/14 text-[var(--lc-accent)]'
                              : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)]'
                          }`}
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title={selectedNote.isDisabled ? 'Enable note' : 'Mute note'}
                          onClick={() =>
                            onUpdateNote(selectedNote.id, { isDisabled: !selectedNote.isDisabled })
                          }
                          className="rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-1.5 text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)]"
                        >
                          {selectedNote.isDisabled ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          data-testid="vault-edit-note-button"
                          onClick={() => startEditing(selectedNote)}
                          className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--lc-ink)] hover:bg-[var(--lc-surf-hover)]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          title="Delete note"
                          aria-label="Delete note"
                          onClick={() => onDeleteNote(selectedNote.id)}
                          className="rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-1.5 text-[var(--lc-ink2)] hover:border-red-500/40 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Linked note body */}
                    <div className="whitespace-pre-wrap rounded-[12px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]/55 p-5 text-[14px] leading-relaxed text-[var(--lc-ink)]">
                      {renderLinkedNoteContent(
                        selectedNote.content,
                        notes,
                        handleOpenLinkTarget,
                        (tag) => setActiveTag(tag),
                      )}
                    </div>

                    {/* Connections panel: Outgoing / Backlinks / Unresolved */}
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div className="rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]/45 p-3.5">
                        <div className="mb-2 flex items-center justify-between text-[11.5px] font-semibold uppercase tracking-wide text-[var(--lc-mute)]">
                          <span>Outgoing Links</span>
                          <span>{outgoingNotes.length + unresolvedTargets.length}</span>
                        </div>
                        {outgoingNotes.length === 0 && unresolvedTargets.length === 0 ? (
                          <p className="text-[12px] text-[var(--lc-mute)]">
                            No links yet. Edit and add <code className="text-[11px]">[[Note Title]]</code>.
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {outgoingNotes.map((target) => (
                              <button
                                key={target.id}
                                type="button"
                                onClick={() => {
                                  setSelectedNoteId(target.id);
                                  setIsEditing(false);
                                }}
                                className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--lc-accent)]/14 px-2 py-1 text-[12px] font-medium text-[var(--lc-accent)] hover:bg-[var(--lc-accent)]/24"
                              >
                                <Link2 className="h-3 w-3" />
                                {target.title}
                              </button>
                            ))}
                            {unresolvedTargets.map((target) => (
                              <button
                                key={target}
                                type="button"
                                onClick={() => handleOpenLinkTarget(target)}
                                className="inline-flex items-center gap-1 rounded-[6px] border border-dashed border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-1 text-[12px] text-[var(--lc-ink2)] hover:border-[var(--lc-accent)] hover:text-[var(--lc-accent)]"
                              >
                                <Plus className="h-3 w-3" />
                                Create &ldquo;{target}&rdquo;
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]/45 p-3.5">
                        <div className="mb-2 flex items-center justify-between text-[11.5px] font-semibold uppercase tracking-wide text-[var(--lc-mute)]">
                          <span>Backlinks</span>
                          <span>{backlinkNotes.length}</span>
                        </div>
                        {backlinkNotes.length === 0 ? (
                          <p className="text-[12px] text-[var(--lc-mute)]">
                            No other notes link to this note yet.
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {backlinkNotes.map((src) => (
                              <button
                                key={src.id}
                                type="button"
                                onClick={() => {
                                  setSelectedNoteId(src.id);
                                  setIsEditing(false);
                                }}
                                className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-1 text-[12px] font-medium text-[var(--lc-ink)] hover:border-[var(--lc-accent)] hover:text-[var(--lc-accent)]"
                              >
                                <ArrowUpRight className="h-3 w-3 rotate-180 opacity-70" />
                                {src.title}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
