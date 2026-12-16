import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  Loader2,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import { formatThinkingDuration } from '../../core/privacy';
import type { SwarmRunRecord, SwarmRunSubtaskRecord } from '../../core/types';
import { SidebarResizeHandle } from '../layout/SidebarToggleIcons';
import { AgentActionEntriesList } from './AgentActionsDropdown';
import { MarkdownMessage } from './MarkdownMessage';

export const SWARM_INSPECTOR_DEFAULT_WIDTH = 620;
export const SWARM_INSPECTOR_MIN_WIDTH = 440;
export const SWARM_INSPECTOR_MAX_WIDTH = 960;

interface SwarmInspectorPanelProps {
  runs: SwarmRunRecord[];
  initialRunId?: string;
  onClose: () => void;
  onOpenProjectFile?: (path: string) => void;
  onOpenFileDiff?: (path: string) => void;
  width?: number;
  onResizeWidth?: (width: number) => void;
  fullWidth?: boolean;
  latexEnabled?: boolean;
}

function SubtaskStatusIcon({ status }: { status: SwarmRunSubtaskRecord['status'] }) {
  switch (status) {
    case 'running':
      return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--lc-accent)]" />;
    case 'ok':
      return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--lc-success)]" />;
    case 'failed':
      return <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--lc-danger)]" />;
    case 'cancelled':
      return <Ban className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)]" />;
    default:
      return <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)]" />;
  }
}

export const SwarmInspectorPanel: React.FC<SwarmInspectorPanelProps> = ({
  runs,
  initialRunId,
  onClose,
  onOpenProjectFile,
  onOpenFileDiff,
  width = SWARM_INSPECTOR_DEFAULT_WIDTH,
  onResizeWidth,
  fullWidth = false,
  latexEnabled = true,
}) => {
  const [selectedRunId, setSelectedRunId] = useState<string>(
    () => initialRunId || runs[runs.length - 1]?.id || '',
  );
  const [selectedSubtaskId, setSelectedSubtaskId] = useState<string>('');
  const [showPlannerTask, setShowPlannerTask] = useState(true);
  const [showActions, setShowActions] = useState(true);
  const [isFullView, setIsFullView] = useState(false);

  const activeRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) ?? runs[runs.length - 1],
    [runs, selectedRunId],
  );

  useEffect(() => {
    if (initialRunId && runs.some((r) => r.id === initialRunId)) {
      setSelectedRunId(initialRunId);
    }
  }, [initialRunId, runs]);

  const activeSubtask = useMemo(() => {
    if (!activeRun || activeRun.subtasks.length === 0) return undefined;
    const explicit = activeRun.subtasks.find((s) => s.id === selectedSubtaskId);
    if (explicit) return explicit;
    return (
      activeRun.subtasks.find((s) => s.status === 'running') ??
      activeRun.subtasks[0]
    );
  }, [activeRun, selectedSubtaskId]);

  const groupedSubtasks = useMemo(() => {
    if (!activeRun) return [];
    const groups: Array<{
      key: string;
      label: string;
      items: SwarmRunSubtaskRecord[];
    }> = [
      { key: 'running', label: 'Running', items: [] },
      { key: 'pending', label: 'Queued', items: [] },
      { key: 'ok', label: 'Completed', items: [] },
      { key: 'failed', label: 'Failed', items: [] },
      { key: 'cancelled', label: 'Cancelled', items: [] },
    ];
    for (const st of activeRun.subtasks) {
      const target = groups.find((g) => g.key === st.status) ?? groups[1];
      target.items.push(st);
    }
    return groups.filter((g) => g.items.length > 0);
  }, [activeRun]);

  if (!activeRun) {
    return null;
  }

  const isLive =
    activeRun.phase === 'unloading_planner' ||
    activeRun.phase === 'loading_worker' ||
    activeRun.phase === 'running_tasks' ||
    activeRun.phase === 'reloading_planner';

  const panelBody = (
    <aside
      aria-label="Swarm subagent inspector"
      data-testid="swarm-inspector-panel"
      style={fullWidth || isFullView ? undefined : { width: `${width}px` }}
      className={
        fullWidth || isFullView
          ? 'relative flex h-full w-full flex-col overflow-hidden bg-[var(--lc-bg)]'
          : 'relative flex h-full shrink-0 flex-col overflow-hidden rounded-[14px] border border-[var(--lc-line)]/80 bg-[var(--lc-bg)] shadow-xs'
      }
    >
      {!fullWidth && !isFullView && onResizeWidth && (
        <SidebarResizeHandle
          side="right"
          width={width}
          minWidth={SWARM_INSPECTOR_MIN_WIDTH}
          maxWidth={SWARM_INSPECTOR_MAX_WIDTH}
          defaultWidth={SWARM_INSPECTOR_DEFAULT_WIDTH}
          onResize={onResizeWidth}
        />
      )}

      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--lc-line)] bg-[var(--lc-surface)] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Cpu className="h-4 w-4 shrink-0 text-[var(--lc-accent)]" />
          <span className="truncate text-[13.5px] font-semibold text-[var(--lc-surf-ink)]">
            {activeSubtask ? activeSubtask.title : activeRun.workerDisplayName}
          </span>
          <span className="shrink-0 rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--lc-mute)]">
            {activeRun.workerDisplayName}
          </span>
          {isLive && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--lc-accent)]/12 px-2 py-0.5 text-[11px] font-medium text-[var(--lc-accent)]">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span className="max-w-[180px] truncate">{activeRun.phaseLabel}</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!fullWidth && (
            <button
              type="button"
              onClick={() => setIsFullView((v) => !v)}
              title={isFullView ? 'Restore split view' : 'Expand to full view'}
              className="inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-medium text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
            >
              {isFullView ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
              <span>{isFullView ? 'Split' : 'Full View'}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="swarm-inspector-close"
            onClick={onClose}
            aria-label="Close Swarm inspector"
            title="Close"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Split Body: Subagent Feed + Subtask Roster */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: Selected Subtask Feed */}
        <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-4">
          {runs.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--lc-line-soft)] pb-2.5">
              {runs.map((r, idx) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setSelectedRunId(r.id);
                    setSelectedSubtaskId('');
                  }}
                  className={`rounded-[6px] px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    r.id === activeRun.id
                      ? 'bg-[var(--lc-accent)] text-[var(--lc-accent-contrast)]'
                      : 'bg-[var(--lc-surface)] text-[var(--lc-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]'
                  }`}
                >
                  Batch {idx + 1} · {r.workerDisplayName}
                </button>
              ))}
            </div>
          )}

          {activeSubtask ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--lc-mute)]">
                  <SubtaskStatusIcon status={activeSubtask.status} />
                  <span>
                    {activeSubtask.status === 'running'
                      ? 'Working...'
                      : activeSubtask.durationMs
                        ? `Worked for ${formatThinkingDuration(activeSubtask.durationMs)}`
                        : activeSubtask.status === 'pending'
                          ? 'Queued'
                          : 'Finished'}
                  </span>
                </div>
                <span className="rounded-[5px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--lc-mute)]">
                  {activeSubtask.mode === 'read_only' ? 'read_only' : 'edit'}
                </span>
              </div>

              {/* Message / Task from Planner */}
              <div className="rounded-[8px] border border-[var(--lc-line-soft)] bg-[var(--lc-surface)]/70">
                <button
                  type="button"
                  onClick={() => setShowPlannerTask((v) => !v)}
                  className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[12.5px] font-medium text-[var(--lc-ink2)] hover:text-[var(--lc-ink)]"
                >
                  {showPlannerTask ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>Task from Planner</span>
                </button>
                {showPlannerTask && (
                  <div className="space-y-2 border-t border-[var(--lc-line-soft)] px-3 py-2.5 text-[12.5px] text-[var(--lc-ink2)]">
                    <p className="whitespace-pre-wrap leading-relaxed">
                      {activeSubtask.instructions}
                    </p>
                    {activeSubtask.targetFiles.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {activeSubtask.targetFiles.map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => onOpenProjectFile?.(f)}
                            className="rounded-[5px] border border-[var(--lc-line)] bg-[var(--lc-bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--lc-ink)] hover:border-[var(--lc-accent)]"
                          >
                            {f}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Explored / Tool Actions */}
              {activeSubtask.actionEntries.length > 0 && (
                <div className="rounded-[8px] border border-[var(--lc-line-soft)] bg-[var(--lc-surface)]/45">
                  <button
                    type="button"
                    onClick={() => setShowActions((v) => !v)}
                    className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[12.5px] font-medium text-[var(--lc-ink2)] hover:text-[var(--lc-ink)]"
                  >
                    {showActions ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>
                      Explored · {activeSubtask.actionEntries.length}{' '}
                      {activeSubtask.actionEntries.length === 1 ? 'action' : 'actions'}
                    </span>
                  </button>
                  {showActions && (
                    <div className="border-t border-[var(--lc-line-soft)] px-2.5 py-2">
                      <AgentActionEntriesList
                        entries={activeSubtask.actionEntries}
                        onOpenProjectFile={onOpenProjectFile}
                        onOpenFileDiff={onOpenFileDiff}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Worker Intermediate Notes / Output */}
              {activeSubtask.summary ? (
                <div className="space-y-2">
                  <div className="text-[11.5px] font-semibold uppercase tracking-wide text-[var(--lc-mute)]">
                    Worker Output
                  </div>
                  <MarkdownMessage content={activeSubtask.summary} compact latexEnabled={latexEnabled} />
                </div>
              ) : activeSubtask.workerThinking ? (
                <div className="space-y-2">
                  <div className="text-[11.5px] font-semibold uppercase tracking-wide text-[var(--lc-mute)]">
                    Worker Notes
                  </div>
                  <MarkdownMessage
                    content={activeSubtask.workerThinking}
                    compact
                    latexEnabled={latexEnabled}
                  />
                </div>
              ) : null}

              {activeSubtask.filesModified.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11.5px] font-semibold uppercase tracking-wide text-[var(--lc-mute)]">
                    Modified Files
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeSubtask.filesModified.map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => (onOpenFileDiff ? onOpenFileDiff(f) : onOpenProjectFile?.(f))}
                        className="rounded-[5px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--lc-ink)] hover:border-[var(--lc-accent)]"
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeSubtask.error && (
                <div className="rounded-[6px] border border-[var(--lc-danger)]/35 bg-[var(--lc-danger)]/10 px-3 py-2 text-[12.5px] text-[var(--lc-danger)]">
                  {activeSubtask.error}
                </div>
              )}
            </>
          ) : (
            <p className="text-[13px] text-[var(--lc-mute)]">{activeRun.phaseLabel}</p>
          )}
        </div>

        {/* Right: Subtask Roster Sidebar */}
        <div className="w-52 shrink-0 space-y-4 overflow-y-auto border-l border-[var(--lc-line)] bg-[var(--lc-surface)]/45 p-3">
          {groupedSubtasks.map((group) => (
            <div key={group.key} className="space-y-1">
              <div className="px-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--lc-mute)]">
                {group.label}
              </div>
              {group.items.map((st) => {
                const isSelected = activeSubtask?.id === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    data-testid={`swarm-roster-item-${st.id}`}
                    onClick={() => setSelectedSubtaskId(st.id)}
                    className={`flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[12.5px] transition-colors ${
                      isSelected
                        ? 'bg-[var(--lc-hover)] font-medium text-[var(--lc-ink)]'
                        : 'text-[var(--lc-ink2)] hover:bg-[var(--lc-hover)]/60 hover:text-[var(--lc-ink)]'
                    }`}
                  >
                    <SubtaskStatusIcon status={st.status} />
                    <span className="min-w-0 truncate">{st.title}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </aside>
  );

  if (isFullView && !fullWidth) {
    return (
      <div className="fixed inset-0 z-40 flex bg-[var(--lc-bg)]">
        {panelBody}
      </div>
    );
  }

  return panelBody;
};
