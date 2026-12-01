import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileDiff } from 'lucide-react';
import {
  getDisplayBasename,
  getFileExtMeta,
  summarizeFileChanges,
} from '../../core/agentActions';
import type { MessageFileChange } from '../../core/types';

interface DiffReviewBarProps {
  messageId: string;
  fileChanges: MessageFileChange[];
  onOpenReview: (selectedPath?: string) => void;
}

export const DiffReviewBar: React.FC<DiffReviewBarProps> = ({
  messageId,
  fileChanges,
  onOpenReview,
}) => {
  const [expanded, setExpanded] = useState(false);

  const summary = useMemo(() => summarizeFileChanges(fileChanges), [fileChanges]);

  if (fileChanges.length === 0) return null;

  return (
    <div
      data-testid={`diff-review-bar-${messageId}`}
      className="overflow-hidden rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]"
    >
      <div className="flex items-center justify-between gap-3 px-3.5 py-2">
        <button
          type="button"
          data-testid={`diff-review-expand-${messageId}`}
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="group flex min-w-0 flex-1 items-center gap-2 text-left text-[13px] transition-colors hover:text-[var(--lc-surf-ink)]"
        >
          <span className="font-medium text-[var(--lc-surf-ink)]">
            {summary.fileCount} {summary.fileCount === 1 ? 'file' : 'files'} changed
          </span>
          <span className="flex items-center gap-1 font-mono text-[12.5px] font-medium tabular-nums">
            <span className="text-[var(--lc-success)]">+{summary.totalAdded}</span>
            <span className="text-[var(--lc-danger)]">-{summary.totalRemoved}</span>
          </span>
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--lc-surf-mute)] transition-transform group-hover:text-[var(--lc-surf-ink)]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--lc-surf-mute)] transition-transform group-hover:text-[var(--lc-surf-ink)]" />
          )}
        </button>

        <button
          type="button"
          data-testid={`diff-review-button-${messageId}`}
          onClick={() => onOpenReview(fileChanges[0]?.path)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)]/55 px-3 py-1 text-[12.5px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)]"
        >
          <FileDiff className="h-3.5 w-3.5 text-[var(--lc-surf-ink2)]" />
          <span>Review</span>
        </button>
      </div>

      {expanded && (
        <div
          data-testid={`diff-review-file-list-${messageId}`}
          className="divide-y divide-[var(--lc-surf-line)]/70 border-t border-[var(--lc-surf-line)]"
        >
          {fileChanges.map((change) => {
            const extMeta = getFileExtMeta(change.path);
            const basename = getDisplayBasename(change.path);
            const dirPart =
              change.path.includes('/') ? change.path.slice(0, change.path.lastIndexOf('/')) : '';
            return (
              <button
                key={change.id}
                type="button"
                onClick={() => onOpenReview(change.path)}
                className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-[12.5px] transition-colors hover:bg-[var(--lc-surf-hover)]/70"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {extMeta && (
                    <span
                      style={{ color: extMeta.color }}
                      className="w-8 shrink-0 font-mono text-[10.5px] font-bold"
                    >
                      {extMeta.tag}
                    </span>
                  )}
                  <span className="truncate font-mono font-medium text-[var(--lc-surf-ink)]">
                    {basename}
                  </span>
                  {dirPart && (
                    <span className="truncate font-mono text-[11.5px] text-[var(--lc-surf-mute)]">
                      {dirPart}
                    </span>
                  )}
                  {change.action === 'created' && (
                    <span className="shrink-0 text-[11px] font-medium text-[var(--lc-success)]">
                      New
                    </span>
                  )}
                </div>
                <span className="flex shrink-0 items-center gap-1.5 font-mono text-[12px] tabular-nums">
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
      )}
    </div>
  );
};
