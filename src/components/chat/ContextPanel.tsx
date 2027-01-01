import React, { useEffect, useState } from 'react';
import {
  getFreeTokens,
  getOverflowTokens,
  getPackedPercentage,
  getPackedTokens,
} from '../../core/context';
import { formatNumber } from '../../core/privacy';
import {
  fetchSystemMetricsApi,
  formatCapacityPair,
  getCachedSystemMetrics,
  type SystemMetricsSnapshot,
} from '../../core/systemMetrics';
import type {
  ContextSegmentKey,
  ExcludedCandidate,
  MemoryNote,
  TurnContextBudget,
} from '../../core/types';
import {
  CompactContextSegmentCell,
  ContextSegmentRow,
  HorizontalContextBar,
  VerticalContextStack,
} from './ContextBudgetViz';

interface ContextPanelProps {
  embedded?: boolean;
  compact?: boolean;
  budget: TurnContextBudget;
  previewWarning?: string | null;
  excludedCandidates?: ExcludedCandidate[];
  activeSessionId?: string;
  taskGoal?: string;
  onUpdateTaskGoal: (goal: string) => void;
  memoryNotes: MemoryNote[];
  includedMemoryIds: string[];
  memoryRetrievalEnabled?: boolean;
  onToggleMemoryRetrieval?: (enabled: boolean) => void;
  initialMetrics?: SystemMetricsSnapshot | null;
  measuredPromptTokens?: { serverTokens: number; estimatedTokens: number } | null;
  hoveredSegment: ContextSegmentKey | null;
  onHoverSegment: (key: ContextSegmentKey | null) => void;
  onOpenPromptInspector: () => void;
}

const MetricBarRow: React.FC<{
  label: string;
  value: string;
  pct: number;
  title?: string;
  mutedValue?: boolean;
  compact?: boolean;
  testId: string;
}> = ({ label, value, pct, title, mutedValue = false, compact = false, testId }) => {
  const clamped = Math.max(0, Math.min(100, pct));
  const fillClass =
    clamped >= 95
      ? 'bg-[var(--lc-danger)]'
      : clamped >= 85
        ? 'bg-[var(--lc-warn)]'
        : 'bg-[var(--lc-panel-ink2)]/75';
  return (
    <div data-testid={testId} title={title} className="flex items-center gap-2">
      <span
        className={`${
          compact ? 'w-[46px] text-[11px]' : 'w-[52px] text-[12px]'
        } shrink-0 whitespace-nowrap text-[var(--lc-panel-mute)]`}
      >
        {label}
      </span>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={clamped}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={value}
        className="h-[5px] min-w-[20px] flex-1 overflow-hidden rounded-full bg-[var(--lc-seg-free)]"
      >
        <div
          style={{ width: `${clamped}%` }}
          className={`h-full rounded-full transition-[width] duration-300 ${fillClass}`}
        />
      </div>
      <span
        className={`${
          compact ? 'w-[96px] text-[11px]' : 'w-[108px] text-[11.5px]'
        } shrink-0 whitespace-nowrap text-right tabular-nums ${
          mutedValue ? 'text-[var(--lc-panel-mute)]' : 'text-[var(--lc-panel-ink2)]'
        }`}
      >
        {value}
      </span>
    </div>
  );
};

export const ContextPanel: React.FC<ContextPanelProps> = ({
  embedded = false,
  compact = false,
  budget,
  previewWarning,
  excludedCandidates = [],
  activeSessionId,
  taskGoal,
  onUpdateTaskGoal,
  memoryNotes,
  includedMemoryIds,
  memoryRetrievalEnabled = true,
  onToggleMemoryRetrieval,
  initialMetrics,
  measuredPromptTokens = null,
  hoveredSegment,
  onHoverSegment,
  onOpenPromptInspector,
}) => {
  const [isEditingGoal, setIsEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState(taskGoal ?? '');
  const [metrics, setMetrics] = useState<SystemMetricsSnapshot | null>(() =>
    initialMetrics !== undefined ? initialMetrics : getCachedSystemMetrics(),
  );

  useEffect(() => {
    setIsEditingGoal(false);
    setGoalDraft(taskGoal ?? '');
  }, [taskGoal]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return;
    let active = true;
    let inflightController: AbortController | null = null;

    const poll = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      inflightController?.abort();
      inflightController = new AbortController();
      const snap = await fetchSystemMetricsApi(inflightController.signal);
      if (active && snap) {
        setMetrics(snap);
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 3000);

    const onVisibilityChange = () => {
      if (!document.hidden) {
        void poll();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      active = false;
      inflightController?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const estimatedPacked = getPackedTokens(budget);
  const hasServerMeasurement = Boolean(
    measuredPromptTokens && measuredPromptTokens.serverTokens > 0,
  );
  const packed = hasServerMeasurement ? measuredPromptTokens!.serverTokens : estimatedPacked;
  const outputReserveTokens = budget.segments
    .filter((s) => s.key === 'out')
    .reduce((sum, s) => sum + s.tokens, 0);
  const safetyMarginTokens = budget.segments
    .filter((s) => s.key === 'safe')
    .reduce((sum, s) => sum + s.tokens, 0);
  const promptBudgetCeiling = Math.max(
    1,
    budget.totalLimit - outputReserveTokens - safetyMarginTokens,
  );
  const free = hasServerMeasurement
    ? Math.max(0, promptBudgetCeiling - packed)
    : getFreeTokens(budget);
  const overflowTokens = hasServerMeasurement
    ? Math.max(0, packed - promptBudgetCeiling)
    : getOverflowTokens(budget);
  const isOverBudget = overflowTokens > 0 || Boolean(previewWarning);
  const pct = hasServerMeasurement
    ? Math.min(100, (packed / Math.max(1, budget.totalLimit)) * 100)
    : getPackedPercentage(budget);
  const measurementTitle = hasServerMeasurement
    ? `Actual server prompt_tokens: ${formatNumber(measuredPromptTokens!.serverTokens)} (conservative estimate: ${formatNumber(measuredPromptTokens!.estimatedTokens)})`
    : undefined;
  const limitLabel =
    budget.totalLimit >= 1024 && budget.totalLimit % 1024 === 0
      ? `${budget.totalLimit / 1024}K model`
      : `${formatNumber(budget.totalLimit)} tok`;

  const eligibleMemoryNotes = memoryNotes.filter(
    (n) =>
      !n.isDisabled &&
      (!n.isSummary ||
        (n.userApproved && (!activeSessionId || !n.sessionId || n.sessionId === activeSessionId))),
  );
  const includedSet = new Set(includedMemoryIds);
  const activeNotesInPrompt = eligibleMemoryNotes.filter((n) => includedSet.has(n.id));

  const trimmedTurnsCount = excludedCandidates.filter((c) => c.kind === 'conversation_turn').length;
  const trimmedMemoryCount = excludedCandidates.filter(
    (c) => c.kind === 'retrieved_memory' || c.kind === 'summary',
  ).length;
  const trimmedSummaryLabel = (() => {
    const parts: string[] = [];
    if (trimmedTurnsCount > 0) {
      parts.push(`${trimmedTurnsCount} older turn${trimmedTurnsCount === 1 ? '' : 's'}`);
    }
    if (trimmedMemoryCount > 0) {
      parts.push(`${trimmedMemoryCount} memory item${trimmedMemoryCount === 1 ? '' : 's'}`);
    }
    if (parts.length === 0 && excludedCandidates.length > 0) {
      parts.push(`${excludedCandidates.length} item${excludedCandidates.length === 1 ? '' : 's'}`);
    }
    return parts.join(' & ');
  })();

  const content = compact ? (
    <>
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-bold text-[var(--lc-panel-ink)]">Context window</h2>
        <span className="text-[11.5px] text-[var(--lc-panel-mute)]">{limitLabel}</span>
      </div>

      {/* Compact Token Packed Summary */}
      <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <div className="flex items-baseline gap-1.5">
          <span
            data-testid="context-packed-tokens"
            title={measurementTitle}
            className={`text-[22px] leading-none font-bold tracking-tight tabular-nums ${
              isOverBudget ? 'text-[var(--lc-danger)]' : 'text-[var(--lc-panel-ink)]'
            }`}
          >
            {formatNumber(packed)}
          </span>
          <span className="text-[11.5px] text-[var(--lc-panel-mute)]" title={measurementTitle}>
            of {formatNumber(budget.totalLimit)} · {Math.round(pct)}%
            {hasServerMeasurement ? ' (actual)' : ''}
          </span>
        </div>
      </div>

      <p
        data-testid="context-capacity-summary"
        className={`mt-0.5 text-[11.5px] leading-snug ${
          isOverBudget ? 'font-medium text-[var(--lc-danger)]' : 'text-[var(--lc-panel-ink2)]'
        }`}
      >
        {overflowTokens > 0
          ? `Over prompt budget by ${formatNumber(overflowTokens)} tokens.`
          : free === 0
            ? 'Prompt budget full — oldest turns trim next.'
            : `${formatNumber(free)} free for history or memory.`}
      </p>

      {previewWarning && (
        <div
          role="alert"
          data-testid="context-overflow-warning"
          className="mt-1.5 rounded-[6px] border border-[var(--lc-danger)]/40 bg-[var(--lc-danger)]/10 px-2 py-1 text-[11px] leading-snug text-[var(--lc-danger)]"
        >
          {previewWarning}
        </div>
      )}

      {excludedCandidates.length > 0 && (
        <button
          type="button"
          data-testid="context-trimmed-notice"
          onClick={onOpenPromptInspector}
          className="mt-1.5 flex w-full items-center justify-between rounded-[6px] border border-[var(--lc-warn)]/40 bg-[var(--lc-warn)]/10 px-2 py-1 text-left text-[11px] font-medium text-[var(--lc-panel-ink)] transition-colors hover:bg-[var(--lc-warn)]/15"
        >
          <span className="truncate">{trimmedSummaryLabel} trimmed</span>
          <span className="ml-2 shrink-0 font-semibold text-[var(--lc-accent)]">Inspect</span>
        </button>
      )}

      {/* Horizontal Context Bar + 2-Column Segment Grid */}
      <div className="mt-2.5">
        <HorizontalContextBar
          budget={budget}
          hoveredKey={hoveredSegment}
          onHoverChange={onHoverSegment}
        />
        <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5">
          {budget.segments.map((seg) => (
            <CompactContextSegmentCell
              key={`${seg.key}-${seg.name}`}
              segment={seg}
              isHovered={hoveredSegment === seg.key}
              onHoverChange={onHoverSegment}
            />
          ))}
        </div>
        {(budget.compactedToolRounds ?? 0) > 0 && (
          <div
            data-testid="context-compacted-tool-reads"
            className="mt-2 rounded-[6px] border border-[var(--lc-warn)]/35 bg-[var(--lc-warn)]/10 px-2 py-1 text-[11px] font-medium text-[var(--lc-warn)]"
          >
            {budget.compactedToolRounds}{' '}
            {budget.compactedToolRounds === 1 ? 'older tool read' : 'older tool reads'} compacted
            to fit budget
          </div>
        )}
      </div>

      {/* Inspect Exact Prompt Button */}
      <button
        type="button"
        onClick={onOpenPromptInspector}
        className="mt-2.5 h-[30px] w-full rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[12px] font-semibold text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)]"
      >
        Inspect exact prompt
      </button>

      {/* Active Session Task Goal (Compact) */}
      <div className="mt-1.5 border-t border-[var(--lc-panel-line)] pt-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <h3 className="shrink-0 text-[11.5px] font-bold text-[var(--lc-panel-ink)]">Active task goal</h3>
            {!isEditingGoal && !taskGoal?.trim() && (
              <span className="truncate text-[11px] italic text-[var(--lc-panel-mute)]">None</span>
            )}
          </div>
          {!isEditingGoal && (
            <div className="flex shrink-0 items-center gap-2">
              {taskGoal?.trim() && (
                <button
                  type="button"
                  onClick={() => onUpdateTaskGoal('')}
                  className="text-[11px] font-medium text-[var(--lc-panel-mute)] hover:text-[var(--lc-danger)]"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setGoalDraft(taskGoal ?? '');
                  setIsEditingGoal(true);
                }}
                className="text-[11px] font-semibold text-[var(--lc-accent)] hover:underline"
              >
                {taskGoal?.trim() ? 'Edit' : 'Set goal'}
              </button>
            </div>
          )}
        </div>

        {isEditingGoal ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onUpdateTaskGoal(goalDraft);
              setIsEditingGoal(false);
            }}
            className="mt-1 space-y-1"
          >
            <label htmlFor="session-task-goal-input" className="sr-only">
              Active session task goal
            </label>
            <textarea
              id="session-task-goal-input"
              rows={2}
              value={goalDraft}
              onChange={(e) => setGoalDraft(e.target.value)}
              placeholder="e.g. Keep answers under 150 words"
              className="w-full rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-1 text-[11.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setGoalDraft(taskGoal ?? '');
                  setIsEditingGoal(false);
                }}
                className="rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-[5px] bg-[var(--lc-accent)] px-2 py-0.5 text-[11px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
              >
                Save
              </button>
            </div>
          </form>
        ) : taskGoal?.trim() ? (
          <p
            data-testid="active-task-goal-display"
            className="mt-1 line-clamp-1 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-1 text-[11px] leading-snug text-[var(--lc-surf-ink)]"
          >
            {taskGoal}
          </p>
        ) : null}
      </div>
    </>
  ) : (
    <>
      {/* Header */}
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-bold text-[var(--lc-panel-ink)]">Context window</h2>
        <span className="text-[12.5px] text-[var(--lc-panel-mute)]">{limitLabel}</span>
      </div>

      {/* Big Total Tokens Packed */}
      <div className="mt-3.5 flex flex-wrap items-baseline gap-1.5">
        <span
          data-testid="context-packed-tokens"
          title={measurementTitle}
          className={`text-[32px] leading-none font-bold tracking-tight tabular-nums ${
            isOverBudget ? 'text-[var(--lc-danger)]' : 'text-[var(--lc-panel-ink)]'
          }`}
        >
          {formatNumber(packed)}
        </span>
        <span className="text-[13px] text-[var(--lc-panel-mute)]" title={measurementTitle}>
          of {formatNumber(budget.totalLimit)} tokens packed · {Math.round(pct)}%
          {hasServerMeasurement ? ' (actual)' : ''}
        </span>
      </div>

      <p
        data-testid="context-capacity-summary"
        className={`mt-1.5 text-[13px] ${
          isOverBudget ? 'font-medium text-[var(--lc-danger)]' : 'text-[var(--lc-panel-ink2)]'
        }`}
      >
        {overflowTokens > 0
          ? `Over prompt budget by ${formatNumber(overflowTokens)} tokens.`
          : free === 0
            ? 'Prompt budget is full — oldest turns will trim next.'
            : `${formatNumber(free)} still free for more history or memory.`}
      </p>

      {previewWarning && (
        <div
          role="alert"
          data-testid="context-overflow-warning"
          className="mt-2.5 rounded-[6px] border border-[var(--lc-danger)]/40 bg-[var(--lc-danger)]/10 px-2.5 py-2 text-[12px] leading-snug text-[var(--lc-danger)]"
        >
          {previewWarning}
        </div>
      )}

      {excludedCandidates.length > 0 && (
        <button
          type="button"
          data-testid="context-trimmed-notice"
          onClick={onOpenPromptInspector}
          className="mt-2.5 flex w-full items-center justify-between rounded-[6px] border border-[var(--lc-warn)]/40 bg-[var(--lc-warn)]/10 px-2.5 py-1.5 text-left text-[11.5px] font-medium text-[var(--lc-panel-ink)] transition-colors hover:bg-[var(--lc-warn)]/15"
        >
          <span className="truncate">{trimmedSummaryLabel} trimmed to fit budget</span>
          <span className="ml-2 shrink-0 font-semibold text-[var(--lc-accent)]">Inspect</span>
        </button>
      )}

      {/* Dual 44px Vertical Stack + Row Breakdown */}
      <div className="mt-4 flex items-start gap-3">
        <VerticalContextStack
          budget={budget}
          hoveredKey={hoveredSegment}
          onHoverChange={onHoverSegment}
        />
        <div className="min-w-0 flex-1">
          {budget.segments.map((seg) => (
            <ContextSegmentRow
              key={`${seg.key}-${seg.name}`}
              segment={seg}
              isHovered={hoveredSegment === seg.key}
              onHoverChange={onHoverSegment}
            />
          ))}
        </div>
      </div>

      {(budget.compactedToolRounds ?? 0) > 0 && (
        <div
          data-testid="context-compacted-tool-reads"
          className="mt-2.5 rounded-[7px] border border-[var(--lc-warn)]/35 bg-[var(--lc-warn)]/10 px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--lc-warn)]"
        >
          {budget.compactedToolRounds}{' '}
          {budget.compactedToolRounds === 1 ? 'older tool read' : 'older tool reads'} compacted to
          fit budget
        </div>
      )}

      {/* Inspect Exact Prompt Button */}
      <button
        type="button"
        onClick={onOpenPromptInspector}
        className="mt-4 h-[38px] w-full rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[13.5px] font-semibold text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)]"
      >
        Inspect exact prompt
      </button>

      {/* Active Session Task Goal */}
      <div className="mt-3.5 border-t border-[var(--lc-panel-line)] pt-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="shrink-0 text-[12.5px] font-bold text-[var(--lc-panel-ink)]">Active task goal</h3>
            {!isEditingGoal && !taskGoal?.trim() && (
              <span className="truncate text-[11.5px] italic text-[var(--lc-panel-mute)]">None</span>
            )}
          </div>
          {!isEditingGoal && (
            <div className="flex shrink-0 items-center gap-2">
              {taskGoal?.trim() && (
                <button
                  type="button"
                  onClick={() => onUpdateTaskGoal('')}
                  className="text-[11px] font-medium text-[var(--lc-panel-mute)] hover:text-[var(--lc-danger)]"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setGoalDraft(taskGoal ?? '');
                  setIsEditingGoal(true);
                }}
                className="text-[11.5px] font-semibold text-[var(--lc-accent)] hover:underline"
              >
                {taskGoal?.trim() ? 'Edit' : 'Set goal'}
              </button>
            </div>
          )}
        </div>

        {isEditingGoal ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onUpdateTaskGoal(goalDraft);
              setIsEditingGoal(false);
            }}
            className="mt-1.5 space-y-1.5"
          >
            <label htmlFor="session-task-goal-input" className="sr-only">
              Active session task goal
            </label>
            <textarea
              id="session-task-goal-input"
              rows={2}
              value={goalDraft}
              onChange={(e) => setGoalDraft(e.target.value)}
              placeholder="e.g. Keep answers under 150 words and cite local files only"
              className="w-full rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1.5 text-[12px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setGoalDraft(taskGoal ?? '');
                  setIsEditingGoal(false);
                }}
                className="rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-[5px] bg-[var(--lc-accent)] px-2.5 py-1 text-[11px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
              >
                Save goal
              </button>
            </div>
          </form>
        ) : taskGoal?.trim() ? (
          <p
            data-testid="active-task-goal-display"
            className="mt-1 line-clamp-2 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-1 text-[11.5px] leading-snug text-[var(--lc-surf-ink)]"
          >
            {taskGoal}
          </p>
        ) : null}
      </div>

      {/* Memory in this prompt */}
      <div className="mt-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[14px] font-bold text-[var(--lc-panel-ink)]">Memory in this prompt</h3>
          <span className="text-[12px] text-[var(--lc-panel-mute)]">
            {activeNotesInPrompt.length} of {eligibleMemoryNotes.length} notes
          </span>
        </div>

        {!memoryRetrievalEnabled && (
          <div className="mt-2 flex items-center justify-between rounded-[6px] border border-[var(--lc-panel-line)] bg-[var(--lc-surface)]/70 px-2.5 py-1.5 text-[11.5px] text-[var(--lc-panel-mute)]">
            <span>Auto-retrieval paused (pinned rules still apply)</span>
            {onToggleMemoryRetrieval && (
              <button
                type="button"
                onClick={() => onToggleMemoryRetrieval(true)}
                className="ml-2 shrink-0 font-semibold text-[var(--lc-accent)] hover:underline"
              >
                Enable
              </button>
            )}
          </div>
        )}

        <div className="mt-2.5 space-y-2.5">
          {activeNotesInPrompt.length === 0 ? (
            <p className="text-[12.5px] italic text-[var(--lc-panel-mute)]">
              No memory excerpts injected for this prompt.
            </p>
          ) : (
            activeNotesInPrompt.map((note) => (
              <div
                key={note.id}
                className="border-l-[3px] pl-3"
                style={{ borderColor: note.isPinned ? 'var(--lc-panel-ink)' : 'var(--lc-seg-mem)' }}
              >
                <div className="text-[11.5px] text-[var(--lc-panel-mute)]">
                  {note.isSummary
                    ? 'Approved history summary'
                    : note.isPinned
                      ? 'Pinned project rule (always included)'
                      : 'Retrieved as relevant'}
                </div>
                <div className="text-[13px] font-medium text-[var(--lc-panel-ink)]">{note.title}</div>
                <div className="line-clamp-2 text-[12px] text-[var(--lc-panel-ink2)]">{note.content}</div>
                <div className="mt-0.5 text-[11px] text-[var(--lc-panel-mute)]">{note.sourceReference}</div>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );

  const metricsFooter = (
    <div
      data-testid="system-performance-metrics"
      aria-label="System performance metrics"
      className={`shrink-0 border-t border-[var(--lc-panel-line)] bg-[var(--lc-panel)] ${
        compact ? 'space-y-1 px-3.5 py-2' : 'space-y-2 px-[22px] py-3.5'
      }`}
    >
      <MetricBarRow
        label="CPU"
        value={metrics ? `${metrics.cpuPct}%` : '--%'}
        pct={metrics?.cpuPct ?? 0}
        mutedValue={!metrics}
        compact={compact}
        testId="metric-row-cpu"
      />
      <MetricBarRow
        label="Memory"
        value={
          metrics
            ? formatCapacityPair(metrics.memory.usedBytes, metrics.memory.totalBytes)
            : '-- / --'
        }
        pct={metrics?.memory.pct ?? 0}
        mutedValue={!metrics}
        compact={compact}
        testId="metric-row-memory"
      />
      <MetricBarRow
        label="Vram"
        value={
          metrics?.vram
            ? formatCapacityPair(metrics.vram.usedBytes, metrics.vram.totalBytes)
            : metrics
              ? 'N/A'
              : '-- / --'
        }
        pct={metrics?.vram?.pct ?? 0}
        title={
          metrics?.vram?.gpuName ??
          (metrics && !metrics.vram
            ? 'No compatible GPU VRAM sensor detected on this host'
            : undefined)
        }
        mutedValue={!metrics?.vram}
        compact={compact}
        testId="metric-row-vram"
      />
      <MetricBarRow
        label="Disk"
        value={
          metrics?.disk
            ? formatCapacityPair(metrics.disk.usedBytes, metrics.disk.totalBytes)
            : metrics
              ? 'N/A'
              : '-- / --'
        }
        pct={metrics?.disk?.pct ?? 0}
        mutedValue={!metrics?.disk}
        compact={compact}
        testId="metric-row-disk"
      />
    </div>
  );

  if (embedded) {
    return (
      <div className="flex min-h-0 flex-1 flex-col text-[var(--lc-panel-ink)]">
        <div
          className={`min-h-0 ${compact ? 'px-3.5 pt-2.5 pb-2' : 'flex-1 px-[22px] pt-4 pb-5'} overflow-y-auto`}
        >
          {content}
        </div>
        {metricsFooter}
      </div>
    );
  }

  return (
    <aside
      aria-label="Context window and active memory"
      className="flex h-full w-[344px] shrink-0 flex-col overflow-hidden border-l border-[var(--lc-panel-line)] bg-[var(--lc-panel)] text-[var(--lc-panel-ink)]"
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-[22px] pt-[22px] pb-5">{content}</div>
      {metricsFooter}
    </aside>
  );
};
