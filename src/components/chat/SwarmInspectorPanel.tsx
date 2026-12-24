import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import { getDisplayBasename, getFileExtMeta } from '../../core/agentActions';
import { formatThinkingDuration } from '../../core/privacy';
import { isSwarmRunActive } from '../../core/swarm';
import type { SwarmRunRecord, SwarmRunSubtaskRecord } from '../../core/types';
import { SidebarResizeHandle } from '../layout/SidebarToggleIcons';
import { AgentActionEntriesList } from './AgentActionsDropdown';
import { MarkdownMessage } from './MarkdownMessage';

export const SWARM_INSPECTOR_DEFAULT_WIDTH = 540;
export const SWARM_INSPECTOR_MIN_WIDTH = 380;
export const SWARM_INSPECTOR_MAX_WIDTH = 980;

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

function useLiveTimerMs(active: boolean, startedAt?: number): number {
  const [elapsedMs, setElapsedMs] = useState<number>(() =>
    active && startedAt !== undefined ? Math.max(0, Date.now() - startedAt) : 0,
  );

  useEffect(() => {
    if (!active || startedAt === undefined) return;
    const tick = () => setElapsedMs(Math.max(0, Date.now() - startedAt));
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [active, startedAt]);

  if (!active || startedAt === undefined) return 0;
  return Math.max(0, Date.now() - startedAt) || elapsedMs;
}

function SubtaskStatusIcon({ status }: { status: SwarmRunSubtaskRecord['status'] }) {
  switch (status) {
    case 'running':
      return (
        <svg
          viewBox="0 0 16 16"
          aria-label="Working"
          className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--lc-accent)]"
          fill="none"
        >
          <circle
            cx="8"
            cy="8"
            r="5.75"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeDasharray="26 12"
          />
        </svg>
      );
    case 'ok':
      return (
        <CheckCircle2
          aria-label="Completed"
          className="h-3.5 w-3.5 shrink-0 text-[var(--lc-success)]"
        />
      );
    case 'failed':
      return (
        <AlertCircle
          aria-label="Failed"
          className="h-3.5 w-3.5 shrink-0 text-[var(--lc-danger)]"
        />
      );
    case 'cancelled':
      return (
        <Ban aria-label="Stopped" className="h-3.5 w-3.5 shrink-0 text-[var(--lc-panel-mute)]" />
      );
    default:
      return (
        <Circle
          aria-label="Queued"
          className="h-3.5 w-3.5 shrink-0 text-[var(--lc-panel-mute)]/75"
          strokeWidth={2}
        />
      );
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
  const notesScrollRef = useRef<HTMLDivElement | null>(null);
  const pinnedToBottomRef = useRef(true);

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
      { key: 'running', label: 'Working', items: [] },
      { key: 'pending', label: 'Queued', items: [] },
      { key: 'ok', label: 'Completed', items: [] },
      { key: 'failed', label: 'Failed', items: [] },
      { key: 'cancelled', label: 'Stopped', items: [] },
    ];
    for (const st of activeRun.subtasks) {
      const target = groups.find((g) => g.key === st.status) ?? groups[1];
      target.items.push(st);
    }
    return groups.filter((g) => g.items.length > 0);
  }, [activeRun]);

  const isLive = activeRun ? isSwarmRunActive(activeRun) : false;
  const runLiveMs = useLiveTimerMs(isLive, activeRun?.startedAt);
  const subtaskLiveMs = useLiveTimerMs(
    activeSubtask?.status === 'running',
    activeSubtask?.startedAt,
  );

  const activeSubtaskId = activeSubtask?.id;
  const activeSubtaskStatus = activeSubtask?.status;
  const activeSubtaskStreamKey = `${activeSubtask?.summary?.length ?? 0}:${activeSubtask?.workerThinking?.length ?? 0}`;

  useEffect(() => {
    pinnedToBottomRef.current = activeSubtaskStatus === 'running';
    const el = notesScrollRef.current;
    if (!el) return;
    el.scrollTop = activeSubtaskStatus === 'running' ? el.scrollHeight : 0;
  }, [activeSubtaskId, activeSubtaskStatus]);

  useEffect(() => {
    if (!pinnedToBottomRef.current) return;
    const el = notesScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeSubtaskStreamKey]);

  const handleNotesScroll = () => {
    const el = notesScrollRef.current;
    if (!el) return;
    pinnedToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 48;
  };

  if (!activeRun) {
    return null;
  }

  const totalCount = activeRun.subtasks.length;
  const okCount = activeRun.subtasks.filter((s) => s.status === 'ok').length;
  const failedCount = activeRun.subtasks.filter((s) => s.status === 'failed').length;
  const displayRunDurationMs = isLive ? runLiveMs : activeRun.durationMs;
  const useWideSplit = isFullView || (!fullWidth && width >= 760);

  const renderTaskRow = (st: SwarmRunSubtaskRecord) => {
    const isSelected = activeSubtask?.id === st.id;
    const trailingLabel =
      st.status === 'running'
        ? 'Working'
        : st.durationMs && st.durationMs > 0
          ? formatThinkingDuration(st.durationMs)
          : st.status === 'pending'
            ? 'Queued'
            : st.status === 'failed'
              ? 'Failed'
              : st.status === 'cancelled'
                ? 'Stopped'
                : 'Done';

    return (
      <button
        key={st.id}
        type="button"
        data-testid={`swarm-roster-item-${st.id}`}
        aria-current={isSelected ? 'true' : undefined}
        onClick={() => setSelectedSubtaskId(st.id)}
        className={`flex w-full items-center gap-2 rounded-[8px] border px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
          isSelected
            ? 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)] font-medium text-[var(--lc-surf-ink)] shadow-[0_1px_2px_rgba(0,0,0,0.03)]'
            : 'border-transparent text-[var(--lc-panel-ink2)] hover:bg-[var(--lc-hover)]/65 hover:text-[var(--lc-panel-ink)]'
        }`}
      >
        <SubtaskStatusIcon status={st.status} />
        <span className="min-w-0 flex-1 truncate">{st.title}</span>
        <span
          className={`shrink-0 text-[11px] tabular-nums ${
            st.status === 'running'
              ? 'lowcon-streaming-glow font-semibold'
              : st.status === 'failed'
                ? 'text-[var(--lc-danger)]'
                : isSelected
                  ? 'text-[var(--lc-surf-mute)]'
                  : 'text-[var(--lc-panel-mute)]'
          }`}
        >
          {trailingLabel}
        </span>
      </button>
    );
  };

  const panelBody = (
    <aside
      aria-label="Subagent activity inspector"
      data-testid="swarm-inspector-panel"
      style={fullWidth || isFullView ? undefined : { width: `${width}px`, maxWidth: '62%' }}
      className={`relative flex h-full min-w-0 shrink-0 flex-col overflow-hidden bg-[var(--lc-panel)] text-[var(--lc-panel-ink)] ${
        fullWidth || isFullView
          ? 'w-full'
          : 'rounded-[14px] border border-[var(--lc-panel-line)]/80 shadow-xs'
      }`}
    >
      {/* Top Header — mirrors FilePreviewPanel 2-row rhythm and theme tokens */}
      <div className="shrink-0 border-b border-[var(--lc-panel-line)]/75 bg-[var(--lc-panel)] px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="truncate text-[13.5px] font-semibold text-[var(--lc-panel-ink)]">
              Subagent
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!fullWidth && (
              <button
                type="button"
                data-testid="swarm-inspector-fullview-toggle"
                onClick={() => setIsFullView((v) => !v)}
                title={isFullView ? 'Restore split panel' : 'Expand to full view'}
                className="inline-flex h-7 items-center gap-1 rounded-[7px] px-2 text-[11.5px] font-medium text-[var(--lc-panel-ink2)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)] whitespace-nowrap shrink-0"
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
              aria-label="Close subagent panel"
              title="Close"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[var(--lc-panel-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Row 2: Clean unboxed metadata strip */}
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] text-[var(--lc-panel-mute)] tabular-nums">
          <span
            className="truncate font-medium text-[var(--lc-panel-ink2)]"
            title={activeRun.workerSelectionReason || undefined}
          >
            {activeRun.workerDisplayName}
          </span>
          {activeRun.workerSelectionSource === 'planner' && (
            <span
              className="rounded px-1.5 py-0 text-[10px] font-medium bg-[var(--lc-surface)] text-[var(--lc-panel-mute)]"
              title={activeRun.workerSelectionReason || 'Chosen directly by the planner model'}
            >
              planner choice
            </span>
          )}
          {activeRun.workerSelectionSource === 'fallback' && (
            <span
              className="rounded px-1.5 py-0 text-[10px] font-medium bg-[var(--lc-surface)] text-[var(--lc-warn)]"
              title="Planner omitted worker_model; used task-aware fallback"
            >
              fallback
            </span>
          )}
          <span aria-hidden="true">·</span>
          {isLive ? (
            <span className="lowcon-streaming-glow max-w-[260px] truncate font-semibold">
              {activeRun.phaseLabel}
            </span>
          ) : activeRun.phase === 'failed' ? (
            <span className="font-medium text-[var(--lc-danger)]">
              Failed ({okCount}/{totalCount})
            </span>
          ) : activeRun.phase === 'cancelled' ? (
            <span>
              Stopped ({okCount}/{totalCount})
            </span>
          ) : (
            <span>
              {failedCount > 0 ? `${okCount}/${totalCount} completed` : `${totalCount} ${totalCount === 1 ? 'task' : 'tasks'}`}
            </span>
          )}
          {displayRunDurationMs && displayRunDurationMs >= 1000 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{formatThinkingDuration(displayRunDurationMs)}</span>
            </>
          )}
        </div>

        {/* Multi-batch segmented switcher (matches RightSidebarPanel tab bar) */}
        {runs.length > 1 && (
          <div
            role="tablist"
            aria-label="Subagent runs"
            className="mt-2.5 flex items-center gap-1 overflow-x-auto rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-1"
          >
            {runs.map((r, idx) => {
              const selected = r.id === activeRun.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setSelectedRunId(r.id);
                    setSelectedSubtaskId('');
                  }}
                  className={`shrink-0 whitespace-nowrap rounded-[6px] px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                    selected
                      ? 'bg-[var(--lc-surf-active-bg)] text-[var(--lc-surf-active-fg)]'
                      : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                  }`}
                >
                  Run {idx + 1} · {r.workerDisplayName}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Content: Adapts cleanly between compact vertical list (docked) and 2-column split (wide/full) */}
      <div
        className={`flex min-h-0 flex-1 overflow-hidden ${
          useWideSplit ? 'flex-row' : 'flex-col'
        }`}
      >
        {/* Subtask List */}
        {activeRun.subtasks.length > 0 && (
          <nav
            aria-label="Subagent tasks"
            className={
              useWideSplit
                ? 'w-64 shrink-0 space-y-3 overflow-y-auto border-r border-[var(--lc-panel-line)]/75 bg-[var(--lc-panel)] p-2.5'
                : 'max-h-[184px] shrink-0 space-y-1 overflow-y-auto border-b border-[var(--lc-panel-line)]/75 bg-[var(--lc-panel)] px-2.5 py-2'
            }
          >
            {useWideSplit && groupedSubtasks.length > 1 ? (
              groupedSubtasks.map((group) => (
                <div key={group.key} className="space-y-1">
                  <div className="px-2 text-[11px] font-medium text-[var(--lc-panel-mute)]">
                    {group.label}
                  </div>
                  {group.items.map(renderTaskRow)}
                </div>
              ))
            ) : (
              <div className="space-y-1">{activeRun.subtasks.map(renderTaskRow)}</div>
            )}
          </nav>
        )}

        {/* Selected Subtask Reading Feed (matches ChatView + FilePreviewPanel canvas) */}
        <div
          className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--lc-bg)]/55 text-[var(--lc-ink)] ${
            useWideSplit ? 'px-6 py-5' : 'px-4 py-3.5'
          }`}
        >
          {activeSubtask ? (() => {
            const subtaskActions = activeSubtask.actionEntries ?? [];
            const subtaskTargets = activeSubtask.targetFiles ?? [];
            const subtaskModified = activeSubtask.filesModified ?? [];
            return (
            <div className="mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col gap-4">
              {/* Subtask Heading + Quiet Status Line */}
              <div className="shrink-0">
                <h3 className="text-[14.5px] font-semibold leading-snug text-[var(--lc-ink)]">
                  {activeSubtask.title}
                </h3>
                <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[var(--lc-mute)] tabular-nums">
                  {activeSubtask.status === 'running' ? (
                    <span className="lowcon-streaming-glow font-semibold">
                      Working...
                      {subtaskLiveMs >= 1000 ? ` ${formatThinkingDuration(subtaskLiveMs)}` : ''}
                    </span>
                  ) : activeSubtask.status === 'failed' ? (
                    <span className="font-medium text-[var(--lc-danger)]">Failed</span>
                  ) : activeSubtask.status === 'cancelled' ? (
                    <span>Stopped</span>
                  ) : activeSubtask.status === 'pending' ? (
                    <span>Queued</span>
                  ) : activeSubtask.durationMs && activeSubtask.durationMs > 0 ? (
                    <span>Worked for {formatThinkingDuration(activeSubtask.durationMs)}</span>
                  ) : (
                    <span>Completed</span>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{activeSubtask.mode === 'read_only' ? 'Read-only' : 'Edit'}</span>
                  {subtaskActions.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {subtaskActions.length}{' '}
                        {subtaskActions.length === 1 ? 'action' : 'actions'}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Planner Instructions Disclosure (matches ChatView disclosure line) */}
              <div className="shrink-0 space-y-1.5">
                <button
                  type="button"
                  aria-expanded={showPlannerTask}
                  onClick={() => setShowPlannerTask((v) => !v)}
                  className="group -ml-1 inline-flex items-center gap-1.5 rounded-[7px] px-1 py-0.5 text-left text-[12.5px] font-medium text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)]/60 hover:text-[var(--lc-ink)]"
                >
                  <span>Task from planner</span>
                  {showPlannerTask ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)] group-hover:text-[var(--lc-ink)]" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)] group-hover:text-[var(--lc-ink)]" />
                  )}
                </button>

                {showPlannerTask && (
                  <div className="max-h-36 space-y-2 overflow-y-auto overscroll-contain border-l border-[var(--lc-line)] pl-3.5 pr-1 text-[13px] leading-relaxed text-[var(--lc-ink2)]">
                    <p className="whitespace-pre-wrap break-words">{activeSubtask.instructions}</p>
                    {subtaskTargets.length > 0 && (
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5">
                        {subtaskTargets.map((filePath) => {
                          const extMeta = getFileExtMeta(filePath);
                          return (
                            <button
                              key={filePath}
                              type="button"
                              onClick={() => onOpenProjectFile?.(filePath)}
                              title={filePath}
                              className="inline-flex max-w-full items-center gap-1.5 rounded-[5px] px-1.5 py-0.5 font-mono text-[11.5px] text-[var(--lc-ink)] transition-colors hover:bg-[var(--lc-hover)]/70"
                            >
                              {extMeta && (
                                <span
                                  style={{ color: extMeta.color }}
                                  className="shrink-0 text-[10px] font-bold tracking-tight"
                                >
                                  {extMeta.tag}
                                </span>
                              )}
                              <span className="truncate">{filePath}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Tool Actions Disclosure (exact same AgentActionEntriesList used in ChatView) */}
              {subtaskActions.length > 0 && (
                <div className="shrink-0 space-y-1.5">
                  <button
                    type="button"
                    aria-expanded={showActions}
                    onClick={() => setShowActions((v) => !v)}
                    className="group -ml-1 inline-flex items-center gap-1.5 rounded-[7px] px-1 py-0.5 text-left text-[12.5px] font-medium text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)]/60 hover:text-[var(--lc-ink)]"
                  >
                    <span>
                      Explored · {subtaskActions.length}{' '}
                      {subtaskActions.length === 1 ? 'action' : 'actions'}
                    </span>
                    {showActions ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)] group-hover:text-[var(--lc-ink)]" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)] group-hover:text-[var(--lc-ink)]" />
                    )}
                  </button>
                  {showActions && (
                    <div className="max-h-48 overflow-y-auto overscroll-contain border-l border-[var(--lc-line)] pl-3.5 pr-1">
                      <AgentActionEntriesList
                        entries={subtaskActions}
                        onOpenProjectFile={onOpenProjectFile}
                        onOpenFileDiff={onOpenFileDiff}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Worker Output / Live Progress (borderless mini-scroll reaching bottom of sidebar with sticky autoscroll) */}
              <div className="flex min-h-0 flex-1 flex-col border-t border-[var(--lc-line-soft)] pt-3.5">
                {activeSubtask.summary ? (
                  <div className="flex min-h-0 flex-1 flex-col gap-2">
                    <div className="shrink-0 text-[12px] font-medium text-[var(--lc-mute)]">Output</div>
                    <div
                      ref={notesScrollRef}
                      onScroll={handleNotesScroll}
                      data-testid="swarm-output-scroll"
                      className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1"
                    >
                      <MarkdownMessage
                        content={activeSubtask.summary}
                        compact
                        latexEnabled={latexEnabled}
                      />
                    </div>
                  </div>
                ) : activeSubtask.workerThinking ? (
                  <div className="flex min-h-0 flex-1 flex-col gap-2">
                    <div className="shrink-0 text-[12px] font-medium text-[var(--lc-mute)]">
                      {activeSubtask.status === 'running' ? 'Working notes' : 'Notes'}
                    </div>
                    <div
                      ref={notesScrollRef}
                      onScroll={handleNotesScroll}
                      data-testid="swarm-notes-scroll"
                      className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1"
                    >
                      <MarkdownMessage
                        content={activeSubtask.workerThinking}
                        compact
                        latexEnabled={latexEnabled}
                      />
                    </div>
                  </div>
                ) : activeSubtask.status === 'running' ? (
                  <p className="lowcon-streaming-glow text-[13px] font-medium">
                    Subagent working on this task...
                  </p>
                ) : activeSubtask.status === 'pending' ? (
                  <p className="text-[12.5px] text-[var(--lc-mute)]">
                    Waiting in queue until earlier tasks finish.
                  </p>
                ) : null}
              </div>

              {/* Modified Files */}
              {subtaskModified.length > 0 && (
                <div className="shrink-0 space-y-1.5 border-t border-[var(--lc-line-soft)] pt-3.5">
                  <div className="text-[12px] font-medium text-[var(--lc-mute)]">
                    Modified files
                  </div>
                  <div className="space-y-0.5">
                    {subtaskModified.map((filePath) => {
                      const extMeta = getFileExtMeta(filePath);
                      return (
                        <button
                          key={filePath}
                          type="button"
                          onClick={() =>
                            onOpenFileDiff ? onOpenFileDiff(filePath) : onOpenProjectFile?.(filePath)
                          }
                          title={filePath}
                          className="flex w-full items-center gap-2 rounded-[6px] px-1.5 py-1 text-left text-[12.5px] transition-colors hover:bg-[var(--lc-hover)]/70"
                        >
                          {extMeta && (
                            <span
                              style={{ color: extMeta.color }}
                              className="shrink-0 font-mono text-[10.5px] font-bold tracking-tight"
                            >
                              {extMeta.tag}
                            </span>
                          )}
                          <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-[var(--lc-ink)]">
                            {getDisplayBasename(filePath)}
                          </span>
                          <span className="shrink-0 text-[11px] text-[var(--lc-mute)]">
                            {onOpenFileDiff ? 'Diff' : 'Open'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Error */}
              {activeSubtask.error && (
                <div className="shrink-0 rounded-[8px] border border-[var(--lc-danger)]/35 bg-[var(--lc-danger)]/8 px-3 py-2 text-[12.5px] text-[var(--lc-danger)]">
                  {activeSubtask.error}
                </div>
              )}
            </div>
            );
          })() : (
            <p className="text-[13px] text-[var(--lc-mute)]">{activeRun.phaseLabel}</p>
          )}
        </div>
      </div>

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
    </aside>
  );

  if (isFullView && !fullWidth) {
    return (
      <div className="fixed inset-0 z-40 flex bg-[var(--lc-side)] p-2">
        <div className="flex h-full w-full overflow-hidden rounded-[14px] border border-[var(--lc-panel-line)]/80 shadow-lg">
          {panelBody}
        </div>
      </div>
    );
  }

  return panelBody;
};
