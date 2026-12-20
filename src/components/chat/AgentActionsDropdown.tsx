import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  ChevronDown,
  ChevronRight,
  FolderSearch,
  Globe,
  Loader2,
  Plug,
  Search,
  Terminal,
} from 'lucide-react';
import {
  buildActionsSummaryLabel,
  getFileExtMeta,
  parseLegacyToolActivity,
} from '../../core/agentActions';
import type { AgentActionEntry } from '../../core/types';

export function resolveAgentActionEntries(
  actionEntries?: AgentActionEntry[],
  legacyToolActivity?: string[],
): AgentActionEntry[] {
  if (actionEntries && actionEntries.length > 0) {
    return actionEntries;
  }
  if (legacyToolActivity && legacyToolActivity.length > 0) {
    return parseLegacyToolActivity(legacyToolActivity);
  }
  return [];
}

interface AgentActionEntriesListProps {
  entries: AgentActionEntry[];
  onOpenProjectFile?: (path: string) => void;
  onOpenFileDiff?: (path: string) => void;
  onOpenWebApp?: (webappId: string) => void;
  className?: string;
}

/** Shared expandable action list used by both AgentActionsDropdown and the merged Worked summary. */
export const AgentActionEntriesList: React.FC<AgentActionEntriesListProps> = ({
  entries,
  onOpenProjectFile,
  onOpenFileDiff,
  onOpenWebApp,
  className,
}) => {
  const [expandedCommandIds, setExpandedCommandIds] = useState<Record<string, boolean>>({});
  const toggleCommand = (id: string) => {
    setExpandedCommandIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className={className ?? 'space-y-1'}>
      {entries.map((entry) => {
        const extMeta =
          entry.path ? getFileExtMeta(entry.path) : entry.ext ? { tag: entry.ext, color: '#94a3b8' } : null;

        if (entry.kind === 'command') {
          const hasOutput = Boolean(entry.output?.trim() || entry.command);
          const cmdExpanded = Boolean(expandedCommandIds[entry.id]);
          const cmdLabel = entry.command || entry.label;
          const statusText =
            entry.status === 'running'
              ? 'running…'
              : entry.status === 'failed'
                ? `failed${entry.exitCode !== undefined && entry.exitCode !== null ? ` (exit ${entry.exitCode})` : ''}`
                : 'finished';

          return (
            <div key={entry.id} className="space-y-1.5 py-0.5">
              <button
                type="button"
                disabled={!hasOutput}
                aria-expanded={cmdExpanded}
                onClick={() => hasOutput && toggleCommand(entry.id)}
                className="group flex w-full items-center gap-2 rounded-[6px] px-1.5 py-1 text-left text-[12.5px] transition-colors hover:bg-[var(--lc-hover)]/60 disabled:cursor-default disabled:hover:bg-transparent"
              >
                <Terminal
                  className={`h-3.5 w-3.5 shrink-0 ${
                    entry.status === 'failed'
                      ? 'text-[var(--lc-danger)]'
                      : entry.status === 'running'
                        ? 'text-[var(--lc-warn)]'
                        : 'text-[var(--lc-mute)]'
                  }`}
                />
                <span className="truncate font-mono text-[12px] text-[var(--lc-ink)]">
                  {cmdLabel}
                </span>
                <span
                  className={`shrink-0 text-[11.5px] ${
                    entry.status === 'failed'
                      ? 'text-[var(--lc-danger)]'
                      : entry.status === 'running'
                        ? 'text-[var(--lc-warn)]'
                        : 'text-[var(--lc-mute)]'
                  }`}
                >
                  {statusText}
                </span>
                {hasOutput &&
                  (cmdExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)]" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)]" />
                  ))}
              </button>

              {cmdExpanded && hasOutput && (
                <div
                  data-testid={`agent-command-output-${entry.id}`}
                  className="overflow-hidden rounded-[8px] border border-[var(--lc-code-border)] bg-[var(--lc-code-bg)] text-[var(--lc-code-text)]"
                >
                  <div className="flex items-center gap-2 overflow-x-auto border-b border-[var(--lc-code-border)] bg-[var(--lc-code-header)] px-3 py-1.5 font-mono text-[11.5px]">
                    {entry.cwd && (
                      <span className="shrink-0 text-[var(--lc-code-mute)]">{entry.cwd}</span>
                    )}
                    <span className="shrink-0 text-[var(--lc-code-mute)]">$</span>
                    <span className="whitespace-nowrap text-[var(--lc-code-text)]">
                      {cmdLabel}
                    </span>
                  </div>
                  <pre className="max-h-56 overflow-auto px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-[var(--lc-code-text)]">
                    {entry.output?.trim() || '(no output)'}
                  </pre>
                </div>
              )}
            </div>
          );
        }

        if (entry.kind === 'error' || entry.kind === 'denied') {
          return (
            <div
              key={entry.id}
              className="flex items-start gap-2 px-1.5 py-0.5 text-[12.5px] text-[var(--lc-danger)]"
            >
              {entry.kind === 'denied' ? (
                <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <span className="min-w-0 break-words">
                <span className="font-medium">{entry.verb}</span> {entry.label}
              </span>
            </div>
          );
        }

        const isEditableDiffClickable =
          (entry.kind === 'edit' || entry.kind === 'write') && entry.path && onOpenFileDiff;
        const isPreviewClickable = entry.kind === 'read' && entry.path && onOpenProjectFile;
        const isWebAppClickable = entry.kind === 'webapp' && entry.webappId && onOpenWebApp;
        const isInteractive = Boolean(isEditableDiffClickable || isPreviewClickable || isWebAppClickable);

        const rowContent = (
          <>
            {entry.kind === 'list' ? (
              <FolderSearch className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)]" />
            ) : entry.kind === 'search' ? (
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)]" />
            ) : entry.kind === 'webapp' ? (
              <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--lc-accent)]" />
            ) : entry.kind === 'mcp' ? (
              <Plug className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)]" />
            ) : null}

            <span className="shrink-0 text-[var(--lc-mute)]">{entry.verb}</span>

            {extMeta && (
              <span
                style={{ color: extMeta.color }}
                className="shrink-0 font-mono text-[10.5px] font-bold tracking-tight"
              >
                {extMeta.tag}
              </span>
            )}

            <span
              title={entry.path || entry.label}
              className="min-w-0 truncate text-[var(--lc-ink)]"
            >
              {entry.label}
            </span>

            {entry.lineRange && (
              <span className="shrink-0 font-mono text-[11.5px] text-[var(--lc-mute)] tabular-nums">
                {entry.lineRange}
              </span>
            )}

            {(entry.addedLines !== undefined || entry.removedLines !== undefined) && (
              <span className="ml-auto flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] tabular-nums">
                {entry.addedLines !== undefined && entry.addedLines > 0 && (
                  <span className="text-[var(--lc-success)]">+{entry.addedLines}</span>
                )}
                {entry.removedLines !== undefined && entry.removedLines > 0 && (
                  <span className="text-[var(--lc-danger)]">-{entry.removedLines}</span>
                )}
              </span>
            )}
          </>
        );

        if (isInteractive) {
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => {
                if (isEditableDiffClickable && entry.path) {
                  onOpenFileDiff?.(entry.path);
                } else if (isPreviewClickable && entry.path) {
                  onOpenProjectFile?.(entry.path);
                } else if (isWebAppClickable && entry.webappId) {
                  onOpenWebApp?.(entry.webappId);
                }
              }}
              className="flex w-full items-center gap-1.5 rounded-[5px] px-1.5 py-0.5 text-left text-[12.5px] transition-colors hover:bg-[var(--lc-hover)]/70"
            >
              {rowContent}
            </button>
          );
        }

        return (
          <div
            key={entry.id}
            className="flex items-center gap-1.5 px-1.5 py-0.5 text-[12.5px]"
          >
            {rowContent}
          </div>
        );
      })}
    </div>
  );
};

interface AgentActionsDropdownProps {
  messageId: string;
  actionEntries?: AgentActionEntry[];
  legacyToolActivity?: string[];
  isStreaming: boolean;
  onOpenProjectFile?: (path: string) => void;
  onOpenFileDiff?: (path: string) => void;
  onOpenWebApp?: (webappId: string) => void;
}

export const AgentActionsDropdown: React.FC<AgentActionsDropdownProps> = ({
  messageId,
  actionEntries,
  legacyToolActivity,
  isStreaming,
  onOpenProjectFile,
  onOpenFileDiff,
  onOpenWebApp,
}) => {
  const [isOpen, setIsOpen] = useState(false);

  const entries = useMemo(
    () => resolveAgentActionEntries(actionEntries, legacyToolActivity),
    [actionEntries, legacyToolActivity],
  );

  if (entries.length === 0) return null;

  const summaryLabel = buildActionsSummaryLabel(entries, isStreaming);
  const hasActiveRunning = isStreaming && entries.some((e) => e.status === 'running');

  return (
    <div data-testid={`tool-activity-${messageId}`} className="space-y-1.5">
      <button
        type="button"
        data-testid={`agent-actions-toggle-${messageId}`}
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className="group inline-flex max-w-full items-center gap-1.5 rounded-[7px] px-1.5 py-1 text-left text-[13px] font-medium text-[var(--lc-ink2)] transition-colors hover:bg-[var(--lc-hover)]/70 hover:text-[var(--lc-ink)]"
      >
        {hasActiveRunning && (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--lc-accent)]" />
        )}
        <span className="truncate">{summaryLabel}</span>
        <span className="shrink-0 text-[11.5px] font-normal text-[var(--lc-mute)] tabular-nums">
          ({entries.length})
        </span>
        {isOpen ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)] transition-transform group-hover:text-[var(--lc-ink)]" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)] transition-transform group-hover:text-[var(--lc-ink)]" />
        )}
      </button>

      {isOpen && (
        <div
          data-testid={`agent-actions-list-${messageId}`}
          className="max-h-48 overflow-y-auto overscroll-contain border-l border-[var(--lc-line)] pl-3.5 pr-1"
        >
          <AgentActionEntriesList
            entries={entries}
            onOpenProjectFile={onOpenProjectFile}
            onOpenFileDiff={onOpenFileDiff}
            onOpenWebApp={onOpenWebApp}
          />
        </div>
      )}
    </div>
  );
};
