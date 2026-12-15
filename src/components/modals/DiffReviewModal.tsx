import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, FileDiff, X } from 'lucide-react';
import {
  getDisplayBasename,
  parseUnifiedDiffDisplayRows,
  summarizeFileChanges,
} from '../../core/agentActions';
import { copyTextToClipboard } from '../../core/clipboard';
import type { MessageFileChange } from '../../core/types';
import { FileTypeIcon } from '../chat/FileTypeIcon';

interface DiffReviewModalProps {
  isOpen: boolean;
  fileChanges: MessageFileChange[];
  initialSelectedPath?: string | null;
  onClose: () => void;
  onOpenProjectFile?: (path: string) => void;
}

export const DiffReviewModal: React.FC<DiffReviewModalProps> = ({
  isOpen,
  fileChanges,
  initialSelectedPath,
  onClose,
  onOpenProjectFile,
}) => {
  const [selectedPath, setSelectedPath] = useState<string>(
    initialSelectedPath || fileChanges[0]?.path || '',
  );
  const [copiedDiff, setCopiedDiff] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCopiedDiff(false);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [selectedPath, isOpen]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    if (initialSelectedPath && fileChanges.some((c) => c.path === initialSelectedPath)) {
      setSelectedPath(initialSelectedPath);
    } else if (fileChanges.length > 0) {
      setSelectedPath(fileChanges[0].path);
    }
  }, [isOpen, initialSelectedPath, fileChanges]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const summary = useMemo(() => summarizeFileChanges(fileChanges), [fileChanges]);
  const activeChange = useMemo(
    () => fileChanges.find((c) => c.path === selectedPath) ?? fileChanges[0] ?? null,
    [fileChanges, selectedPath],
  );

  const parsedRows = useMemo(
    () => parseUnifiedDiffDisplayRows(activeChange?.diffText || ''),
    [activeChange?.diffText],
  );

  const visibleRows = useMemo(() => {
    const metaRows = parsedRows.filter((row) => row.kind === 'meta');
    let isRename = false;
    if (metaRows.length >= 2) {
      const oldMeta = metaRows[0].text.replace(/^---\s+(?:a\/)?/, '').trim();
      const newMeta = metaRows[1].text.replace(/^\+\+\+\s+(?:b\/)?/, '').trim();
      if (oldMeta && newMeta && oldMeta !== newMeta) {
        isRename = true;
      }
    }
    return isRename ? parsedRows : parsedRows.filter((row) => row.kind !== 'meta');
  }, [parsedRows]);

  if (!isOpen || fileChanges.length === 0 || !activeChange) return null;

  const handleCopyDiff = async () => {
    const ok = await copyTextToClipboard(activeChange.diffText || '');
    if (!ok) return;
    setCopiedDiff(true);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => {
      setCopiedDiff(false);
      copiedTimerRef.current = null;
    }, 1400);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Review file changes"
      data-testid="diff-review-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-6"
    >
      <div className="flex h-[84vh] w-full max-w-[1060px] flex-col overflow-hidden rounded-[12px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] shadow-2xl">
        {/* Top Modal Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--lc-surf-line)] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <FileDiff className="h-4 w-4 shrink-0 text-[var(--lc-accent)]" />
            <h2 className="truncate text-[14.5px] font-bold text-[var(--lc-surf-ink)]">
              Review Changes
            </h2>
            <span className="text-[12.5px] text-[var(--lc-surf-mute)]">
              {summary.fileCount} {summary.fileCount === 1 ? 'file' : 'files'}
            </span>
            <span className="flex items-center gap-1 font-mono text-[12.5px] font-medium tabular-nums">
              <span className="text-[var(--lc-success)]">+{summary.totalAdded}</span>
              <span className="text-[var(--lc-danger)]">-{summary.totalRemoved}</span>
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close diff review"
            data-testid="diff-review-modal-close"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body: Left File Rail + Right Diff Viewer */}
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {/* File List Rail */}
          <nav
            aria-label="Changed files"
            className="max-h-40 shrink-0 overflow-y-auto border-b border-[var(--lc-surf-line)] bg-[var(--lc-panel)]/55 p-2 sm:max-h-none sm:w-[250px] sm:border-r sm:border-b-0"
          >
            <div className="space-y-0.5">
              {fileChanges.map((change) => {
                const isSelected = change.path === activeChange.path;
                const basename = getDisplayBasename(change.path);
                const dirPart = change.path.includes('/')
                  ? change.path.slice(0, change.path.lastIndexOf('/'))
                  : '';
                return (
                  <button
                    key={change.id}
                    type="button"
                    onClick={() => setSelectedPath(change.path)}
                    className={`flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-2 text-left text-[12.5px] transition-colors ${
                      isSelected
                        ? 'bg-[var(--lc-surface)] font-medium text-[var(--lc-surf-ink)] shadow-xs'
                        : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]/70 hover:text-[var(--lc-surf-ink)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <FileTypeIcon filename={change.path} size={14} />
                        <span className="truncate font-mono text-[12.5px]">{basename}</span>
                      </div>
                      {dirPart && (
                        <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--lc-surf-mute)]">
                          {dirPart}
                        </div>
                      )}
                    </div>
                    <span className="flex shrink-0 items-center gap-1 font-mono text-[11.5px] tabular-nums">
                      {change.addedLines > 0 && (
                        <span className="text-[var(--lc-success)]">+{change.addedLines}</span>
                      )}
                      {change.removedLines > 0 && (
                        <span className="text-[var(--lc-danger)]">-{change.removedLines}</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Active File Diff Viewer */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--lc-code-bg)] text-[var(--lc-code-text)]">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--lc-code-border)] bg-[var(--lc-code-header)] px-4 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono text-[12.5px] font-semibold text-[var(--lc-code-text)]">
                  {activeChange.path}
                </span>
                <span className="shrink-0 text-[11.5px] text-[var(--lc-code-mute)]">
                  {activeChange.action === 'created' ? 'Created' : 'Modified'}
                </span>
                <span className="flex shrink-0 items-center gap-1 font-mono text-[12px] tabular-nums">
                  {activeChange.addedLines > 0 && (
                    <span className="text-[var(--lc-success)]">+{activeChange.addedLines}</span>
                  )}
                  {activeChange.removedLines > 0 && (
                    <span className="text-[var(--lc-danger)]">-{activeChange.removedLines}</span>
                  )}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {onOpenProjectFile && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenProjectFile(activeChange.path);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--lc-code-border)] bg-[var(--lc-code-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--lc-code-text)] transition-colors hover:bg-[var(--lc-hover)]"
                  >
                    <ExternalLink className="h-3 w-3 text-[var(--lc-code-mute)]" />
                    <span>Open file</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="diff-review-copy"
                  aria-label="Copy diff"
                  title="Copy diff"
                  onClick={() => void handleCopyDiff()}
                  className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--lc-code-border)] bg-[var(--lc-code-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--lc-code-text)] transition-colors hover:bg-[var(--lc-hover)]"
                >
                  {copiedDiff ? (
                    <>
                      <Check className="h-3 w-3 text-[var(--lc-success)]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3 text-[var(--lc-code-mute)]" />
                      <span>Copy diff</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto font-mono text-[12px] leading-[20px]">
              <div className="min-w-max py-2" data-testid="diff-review-rows">
                {visibleRows.map((row, idx) => {
                  if (row.kind === 'hunk') {
                    return (
                      <div
                        key={`${activeChange.id}-diff-${idx}`}
                        data-diff-kind="hunk"
                        className="flex whitespace-pre border-y border-[var(--lc-accent)]/15 bg-[var(--lc-accent)]/10 pr-4 pl-3 py-1 font-semibold text-[var(--lc-accent)] first:border-t-0"
                      >
                        <span
                          aria-hidden="true"
                          className="mr-2 inline-flex w-[4.5rem] shrink-0 select-none justify-end border-r border-[var(--lc-accent)]/20 pr-2 text-[11px] text-[var(--lc-accent)]/60"
                        >
                          ···
                        </span>
                        <span className="pl-1">{row.text}</span>
                      </div>
                    );
                  }
                  if (row.kind === 'meta' || row.kind === 'note') {
                    return (
                      <div
                        key={`${activeChange.id}-diff-${idx}`}
                        data-diff-kind={row.kind}
                        className="flex whitespace-pre pr-4 pl-3 py-0.5 text-[11.5px] italic text-[var(--lc-code-mute)]"
                      >
                        <span
                          aria-hidden="true"
                          className="mr-2 inline-block w-[4.5rem] shrink-0 select-none border-r border-[var(--lc-code-border)]/70 pr-2"
                        />
                        <span className="pl-1">{row.text}</span>
                      </div>
                    );
                  }
                  const isAdd = row.kind === 'add';
                  const isDel = row.kind === 'del';
                  return (
                    <div
                      key={`${activeChange.id}-diff-${idx}`}
                      data-diff-kind={row.kind}
                      className={`flex whitespace-pre pr-4 pl-3 ${
                        isAdd
                          ? 'bg-[var(--lc-success)]/14 text-[var(--lc-success)]'
                          : isDel
                            ? 'bg-[var(--lc-danger)]/14 text-[var(--lc-danger)]'
                            : 'text-[var(--lc-code-text)]'
                      }`}
                    >
                      <span className="inline-block w-9 shrink-0 select-none pr-2 text-right text-[11px] text-[var(--lc-code-mute)]/65 tabular-nums">
                        {row.oldLine ?? ''}
                      </span>
                      <span className="mr-2 inline-block w-9 shrink-0 select-none border-r border-[var(--lc-code-border)]/70 pr-2 text-right text-[11px] text-[var(--lc-code-mute)]/65 tabular-nums">
                        {row.newLine ?? ''}
                      </span>
                      <span className="inline-block w-4 shrink-0 select-none text-center font-semibold">
                        {row.marker}
                      </span>
                      <span>{row.text || ' '}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
