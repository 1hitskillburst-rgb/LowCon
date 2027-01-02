import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ArrowUp,
  BookmarkPlus,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardList,
  Clock,
  Code2,
  Copy,
  Download,
  Eye,
  FilePenLine,
  FileText,
  FolderOpen,
  FolderOutput,
  FolderPlus,
  GitBranch,
  GitCompareArrows,
  Globe,
  Image,
  Lock,
  Mic,
  MicOff,
  MinusCircle,
  NotebookPen,
  Paperclip,
  Pencil,
  Pin,
  Plug,
  RotateCcw,
  RotateCw,
  Shield,
  ShieldAlert,
  Square,
  Table2,
  Terminal,
  Trash2,
  X,
  Play,
  Zap,
} from 'lucide-react';
import {
  CHAT_COMPOSER_UPLOAD_ACCEPT,
  extractUploadedFileContent,
  MAX_ATTACHED_FILES_PER_MESSAGE,
} from '../../core/fileExtractor';
import {
  extractClipboardFiles,
  extractDataTransferFiles,
  isImageFileCandidate,
  MAX_ATTACHED_IMAGES_PER_MESSAGE,
  processImageFileForAttachment,
  shouldPreventDefaultOnFilePaste,
} from '../../core/imageAttachments';
import { ComposerAddMenu, type ComposerAddMenuSection } from './ComposerAddMenu';
import { detectArtifactPreviewKind, type ArtifactPreviewKind } from '../../core/artifactPreview';
import { copyTextToClipboard } from '../../core/clipboard';
import { getPackedTokens } from '../../core/context';
import { getBasenameFromPath } from '../../core/projectTree';
import { getLocalProviderMeta, isInProcessTestProfile } from '../../core/localProviders';
import {
  filterVisibleLmModels,
  MODEL_SORT_OPTIONS,
  resolveModelDisplayName,
  resolveModelOrigin,
  sortAndPinLmModels,
  type ModelOrigin,
} from '../../core/modelNames';
import { parseModelParameterCountBillions } from '../../core/agentPolicy';
import { formatNumber, formatRelativeTime, formatThinkingDuration } from '../../core/privacy';
import { formatSessionAsMarkdown, toSessionMarkdownFilename } from '../../core/storage';
import {
  formatSwarmTriggerDisplay,
  isSwarmRunActive,
  splitMessageContentForSwarmRuns,
} from '../../core/swarm';
import { getMessageTotalTokens } from '../../core/tokenUsage';
import { getTpsColorVar } from '../../core/theme';
import { countLines, getFileExtensionBadge } from '../../core/tools';
import {
  computeVoiceSampleAmplitude,
  createLiveVoiceSession,
  fetchVoiceEngineStatus,
  formatVoiceDictationError,
  getSpeechRecognitionConstructor,
  isLocalAudioCaptureSupported,
  isVoiceDictationSupported,
  pushVoiceTimelineSample,
  resolveEffectiveVoiceStrategy,
  UNSUPPORTED_VOICE_DICTATION_MESSAGE,
  VOICE_TIMELINE_BAR_COUNT,
  VOICE_WAVEFORM_BAR_COUNT,
  type LiveVoiceSession,
  type VoiceEngineStatus,
} from '../../core/voiceDictation';
import {
  getEffectiveContextLimit,
  type AgentPlanStep,
  type AttachedFileAttachment,
  type AttachedImageAttachment,
  type ChatMessageAlignment,
  type ChatWidthPreset,
  type ContextSegmentKey,
  type EffortLevel,
  type GeneratedFileArtifact,
  type GeneratedImageArtifact,
  type LocalPermissionMode,
  type MessageFileChange,
  type ModelProfile,
  type ModelSortOrder,
  type PendingToolApproval,
  type Session,
  type SwarmRunRecord,
  type VoiceDictationSettings,
  type WorkerStatus,
  type WorkspaceFile,
  type WorkTimelineItem,
} from '../../core/types';
import {
  AgentActionEntriesList,
  AgentActionsDropdown,
  resolveAgentActionEntries,
} from './AgentActionsDropdown';
import { CompareFilesModal, type CompareFileCandidate } from './CompareFilesModal';
import { DiffReviewBar } from './DiffReviewBar';
import { FileTypeIcon } from './FileTypeIcon';
import {
  LeftSidebarToggleButton,
  RightSidebarToggleButton,
} from '../layout/SidebarToggleIcons';
import { LowConLogoMark } from '../layout/LowConBrand';
import { MarkdownMessage, PromptMathText } from './MarkdownMessage';
import { ModelOriginIcon } from './ModelOriginIcon';
import { ScopeFolderModal } from './ScopeFolderModal';
import { UploadPreviewStrip } from './UploadPreviewStrip';

const EFFORT_OPTIONS: Array<{ id: EffortLevel; label: string }> = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'Extra High' },
];

const MAX_COMPOSER_HEIGHT_PX = 240;
const MIN_COMPOSER_HEIGHT_DEFAULT_PX = 48;
const MIN_COMPOSER_HEIGHT_COMPRESSED_PX = 24;
const COMPRESSED_SINGLE_LINE_MAX_PX = 38;
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const PERMISSION_MODE_OPTIONS: Array<{
  id: LocalPermissionMode;
  label: string;
  description: string;
  isDefaultBadge?: boolean;
}> = [
  {
    id: 'request_review',
    label: 'Request Review',
    description: 'Every command requires approval.',
  },
  {
    id: 'default',
    label: 'Default',
    description: 'Ask before sensitive operations.',
    isDefaultBadge: true,
  },
  {
    id: 'auto',
    label: 'Auto',
    description: 'Automatically decide if commands run.',
  },
  {
    id: 'turbo',
    label: 'Turbo',
    description: 'Run all commands without restrictions.',
  },
];

function renderPermissionModeIcon(mode: LocalPermissionMode, className = 'h-3.5 w-3.5 shrink-0') {
  switch (mode) {
    case 'request_review':
      return <Eye className={className} />;
    case 'auto':
      return <Shield className={className} />;
    case 'turbo':
      return <ShieldAlert className={className} />;
    default:
      return <Lock className={className} />;
  }
}

const CHAT_WIDTH_CLASSES: Record<ChatWidthPreset, { outerPad: string; innerMax: string }> = {
  default: { outerPad: 'px-6', innerMax: 'max-w-[660px]' },
  medium: { outerPad: 'px-6', innerMax: 'max-w-[840px]' },
  wide: { outerPad: 'px-6', innerMax: 'max-w-[1060px]' },
  fill: { outerPad: 'px-2.5', innerMax: 'max-w-none' },
};

const ARTIFACT_KIND_META: Record<
  ArtifactPreviewKind,
  { label: string; badge: string | null; icon: React.ReactNode }
> = {
  markdown: {
    label: 'Markdown',
    badge: 'Preview',
    icon: <FileText className="h-4 w-4" />,
  },
  csv: {
    label: 'Table',
    badge: 'Preview',
    icon: <Table2 className="h-4 w-4" />,
  },
  svg: {
    label: 'SVG',
    badge: 'Preview',
    icon: <Image className="h-4 w-4" />,
  },
  html: {
    label: 'HTML',
    badge: 'Sandbox',
    icon: <Globe className="h-4 w-4" />,
  },
  code: {
    label: 'Code',
    badge: null,
    icon: <Code2 className="h-4 w-4" />,
  },
};

interface AgentPlanCardProps {
  messageId: string;
  steps: AgentPlanStep[];
  isStreaming: boolean;
}

const AgentPlanCard: React.FC<AgentPlanCardProps> = ({
  messageId,
  steps,
  isStreaming,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const doneCount = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  const incompleteCount = steps.length - doneCount;
  const hasFailed = steps.some((s) => s.status === 'failed');
  const allComplete = steps.length > 0 && doneCount === steps.length;

  return (
    <div
      data-testid={`agent-plan-card-${messageId}`}
      className="overflow-hidden rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]"
    >
      <button
        type="button"
        data-testid={`agent-plan-toggle-${messageId}`}
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--lc-surf-hover)]/45"
      >
        <div className="flex min-w-0 items-center gap-2">
          <ClipboardList className="h-4 w-4 shrink-0 text-[var(--lc-surf-ink2)]" />
          <span className="text-[13.5px] font-semibold text-[var(--lc-surf-ink)]">Plan</span>
          <span
            className={`text-[12px] tabular-nums ${
              allComplete
                ? 'text-[var(--lc-success)]'
                : !isStreaming && hasFailed
                  ? 'text-[var(--lc-danger)]'
                  : !isStreaming && incompleteCount > 0
                    ? 'text-[var(--lc-warn)]'
                    : 'text-[var(--lc-surf-mute)]'
            }`}
          >
            {doneCount}/{steps.length}
          </span>
          {!isStreaming && incompleteCount > 0 && (
            <span
              data-testid={`agent-plan-incomplete-status-${messageId}`}
              className={`text-[11.5px] font-medium ${
                hasFailed ? 'text-[var(--lc-danger)]' : 'text-[var(--lc-warn)]'
              }`}
            >
              · {hasFailed ? 'Failed' : `${incompleteCount} remaining`}
            </span>
          )}
        </div>
        {collapsed ? (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--lc-surf-mute)]" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--lc-surf-mute)]" />
        )}
      </button>
      {!collapsed && (
        <ul className="space-y-2 border-t border-[var(--lc-surf-line)] px-3.5 py-2.5">
          {steps.map((step, idx) => (
            <li key={`${messageId}-plan-${idx}`} className="flex items-start gap-2.5">
              <span className="mt-[2px] flex h-4 w-4 shrink-0 items-center justify-center">
                {step.status === 'in_progress' && isStreaming ? (
                  <svg
                    viewBox="0 0 16 16"
                    aria-label="In progress"
                    className="h-4 w-4 animate-spin text-[#3b82f6]"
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
                ) : step.status === 'in_progress' ? (
                  <Clock className="h-4 w-4 text-[var(--lc-warn)]" aria-label="Paused" />
                ) : step.status === 'done' ? (
                  <CheckCircle2 className="h-4 w-4 text-[var(--lc-success)]" aria-label="Done" />
                ) : step.status === 'failed' ? (
                  <AlertCircle className="h-4 w-4 text-[var(--lc-danger)]" aria-label="Failed" />
                ) : step.status === 'skipped' ? (
                  <MinusCircle className="h-4 w-4 text-[var(--lc-mute)]" aria-label="Skipped" />
                ) : (
                  <Circle
                    className="h-4 w-4 text-[var(--lc-surf-ink2)]/75"
                    strokeWidth={2}
                    aria-label="Pending"
                  />
                )}
              </span>
              <span
                className={`text-[13.5px] leading-snug ${
                  step.status === 'in_progress'
                    ? 'font-medium text-[var(--lc-surf-ink)]'
                    : step.status === 'done'
                      ? 'text-[var(--lc-surf-ink2)]'
                      : step.status === 'failed'
                        ? 'text-[var(--lc-danger)]'
                        : step.status === 'skipped'
                          ? 'text-[var(--lc-surf-mute)] line-through'
                          : 'text-[var(--lc-surf-ink)]/90'
                }`}
              >
                {step.title}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

interface ThinkingProcessBoxProps {
  messageId: string;
  thinkingContent: string;
  thinkingDurationMs?: number;
  thinkingStartedAt?: number;
  isExpanded: boolean;
  isThinkingActive: boolean;
  isStreaming: boolean;
  isWaitingBetweenSteps?: boolean;
  latexEnabled?: boolean;
  onToggle: () => void;
}

/** Minimal instant timer shown immediately after submit before thinking/tools arrive. */
const InstantWorkingIndicator: React.FC<{ startedAt?: number }> = ({ startedAt }) => {
  const elapsedMs = useLiveElapsedMs(true, startedAt);
  return (
    <div
      data-testid="streaming-placeholder"
      className="inline-flex items-center gap-1.5 py-1 text-[13px] font-semibold leading-none text-[var(--lc-ink)] tabular-nums"
    >
      <Brain className="lowcon-streaming-glow-icon block h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="lowcon-streaming-glow leading-snug">
        Working... {formatThinkingDuration(elapsedMs)}
      </span>
    </div>
  );
};

/** Tracks live elapsed milliseconds while an active thinking/working block is streaming. */
function useLiveElapsedMs(isActive: boolean, startedAt?: number): number {
  const fallbackStartRef = useRef<number | null>(null);
  const [liveElapsedMs, setLiveElapsedMs] = useState<number>(() =>
    isActive && startedAt !== undefined ? Math.max(0, Date.now() - startedAt) : 0,
  );

  useEffect(() => {
    if (!isActive) {
      fallbackStartRef.current = null;
      return;
    }
    if (startedAt === undefined && fallbackStartRef.current === null) {
      fallbackStartRef.current = Date.now();
    }
    let cancelled = false;
    let timerId: number | null = null;
    const readElapsedMs = () => {
      const startEpoch = startedAt ?? fallbackStartRef.current;
      return startEpoch !== null ? Math.max(0, Date.now() - startEpoch) : 0;
    };
    const scheduleNextTick = () => {
      if (cancelled) return;
      const elapsed = readElapsedMs();
      setLiveElapsedMs(elapsed);
      // Align each update to the next exact whole-second boundary (+12ms guard)
      // so "0s -> 1s -> 2s -> 3s" ticks evenly with zero drift or stutter.
      const delayMs = Math.max(25, 1000 - (elapsed % 1000) + 12);
      timerId = window.setTimeout(scheduleNextTick, delayMs);
    };
    scheduleNextTick();
    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [isActive, startedAt]);

  if (!isActive) return 0;
  return startedAt !== undefined ? Math.max(0, Date.now() - startedAt) : liveElapsedMs;
}

/** Shared auto-scroll helper for collapsible thinking and merged work containers. */
function useContainerAutoScroll(isExpanded: boolean, watchKey: unknown) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoScrollRef = useRef(true);

  useEffect(() => {
    if (!isExpanded) {
      shouldAutoScrollRef.current = true;
      return;
    }
    const el = scrollRef.current;
    if (!el) return;
    if (shouldAutoScrollRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [isExpanded, watchKey]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom <= 40;
  };

  const resetAutoScroll = () => {
    shouldAutoScrollRef.current = true;
  };

  return { scrollRef, handleScroll, resetAutoScroll };
}

export const AGENT_WELCOME_GREETINGS = [
  'Ready to build',
  'What are we shipping?',
  "Let's trace some code",
  'Ready to debug & ship',
  'Point me at a repo',
] as const;

export function getTimeOfDayGreeting(
  hour = new Date().getHours(),
): 'Good morning' | 'Good afternoon' | 'Good evening' {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function formatEmptySessionGreeting(options: {
  mode: 'chat' | 'agent';
  username?: string;
  agentIndex?: number;
  hour?: number;
}): string {
  if (options.mode === 'agent') {
    const count = AGENT_WELCOME_GREETINGS.length;
    const rawIdx = options.agentIndex ?? 0;
    const safeIdx = ((rawIdx % count) + count) % count;
    return AGENT_WELCOME_GREETINGS[safeIdx];
  }
  const baseGreeting = getTimeOfDayGreeting(options.hour);
  const cleanName = options.username?.trim();
  return cleanName ? `${baseGreeting}, ${cleanName}` : baseGreeting;
}

const ThinkingProcessBox: React.FC<ThinkingProcessBoxProps> = ({
  messageId,
  thinkingContent,
  thinkingDurationMs,
  thinkingStartedAt,
  isExpanded,
  isThinkingActive,
  isStreaming,
  latexEnabled = true,
  onToggle,
}) => {
  const { scrollRef, handleScroll, resetAutoScroll } = useContainerAutoScroll(
    isExpanded,
    `${isStreaming}:${thinkingContent.length}`,
  );
  const displayedLiveMs = useLiveElapsedMs(isThinkingActive, thinkingStartedAt);

  const thinkingLabel = isThinkingActive
    ? `Thinking... ${formatThinkingDuration(displayedLiveMs)}`
    : thinkingDurationMs
      ? `Thought for ${formatThinkingDuration(thinkingDurationMs)}`
      : 'Thought process';

  return (
    <div className="rounded-[12px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)]/85">
      <button
        type="button"
        aria-expanded={isExpanded}
        data-testid={`thinking-toggle-${messageId}`}
        onClick={() => {
          if (!isExpanded) {
            resetAutoScroll();
          }
          onToggle();
        }}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12.5px] font-medium text-[var(--lc-panel-ink2)] hover:text-[var(--lc-panel-ink)]"
      >
        <span className="inline-flex items-center gap-1.5">
          {isExpanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          )}
          <span className={isThinkingActive ? 'lowcon-streaming-glow font-semibold tabular-nums' : 'tabular-nums'}>
            {thinkingLabel}
          </span>
        </span>
        <span className="text-[11px] text-[var(--lc-panel-mute)]">
          {isExpanded ? 'Hide' : 'Show'}
        </span>
      </button>
      {isExpanded && (
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          data-testid={`thinking-content-${messageId}`}
          className="max-h-[190px] overflow-y-auto overscroll-contain border-t border-[var(--lc-panel-line)] px-3 py-2.5"
        >
          <MarkdownMessage content={thinkingContent} compact latexEnabled={latexEnabled} />
        </div>
      )}
    </div>
  );
};

interface MergedToolThinkingBoxProps {
  messageId: string;
  thinkingContent: string;
  thinkingDurationMs?: number;
  thinkingStartedAt?: number;
  actionEntries: ReturnType<typeof resolveAgentActionEntries>;
  workTimeline?: WorkTimelineItem[];
  isExpanded: boolean;
  isThinkingActive: boolean;
  isStreaming: boolean;
  latexEnabled?: boolean;
  onToggle: () => void;
  onOpenProjectFile?: (path: string) => void;
  onOpenFileDiff?: (path: string) => void;
  onOpenWebApp?: (webappId: string) => void;
}

/** Codex-style unified collapsible "Worked for Xs >" summary with fixed-height mini-scroll
 *  and chronological interleaved Thinking -> Tool -> Thinking -> Tool timeline. */
const MergedToolThinkingBox: React.FC<MergedToolThinkingBoxProps> = ({
  messageId,
  thinkingContent,
  thinkingDurationMs,
  thinkingStartedAt,
  actionEntries,
  workTimeline,
  isExpanded,
  isThinkingActive,
  isStreaming,
  latexEnabled = true,
  onToggle,
  onOpenProjectFile,
  onOpenFileDiff,
  onOpenWebApp,
}) => {
  const hasThinking = Boolean(thinkingContent.trim());
  const hasTools = actionEntries.length > 0;
  const hasRunningTools = isStreaming && actionEntries.some((e) => e.status === 'running');
  // Keep the work timer running continuously for the entire streaming turn until output is
  // completely done (never pause/flicker to "Worked" during tool gaps or narration).
  const isActive = isStreaming || isThinkingActive;
  const displayedLiveMs = useLiveElapsedMs(isActive, thinkingStartedAt);
  const hasInterleaved = Boolean(workTimeline && workTimeline.length > 0);
  const { scrollRef, handleScroll, resetAutoScroll } = useContainerAutoScroll(
    isExpanded,
    `${isStreaming}:${thinkingContent.length}:${actionEntries.length}:${hasRunningTools}:${workTimeline?.length ?? 0}`,
  );
  const entriesById = useMemo(() => {
    const map = new Map<string, (typeof actionEntries)[number]>();
    for (const entry of actionEntries) map.set(entry.id, entry);
    return map;
  }, [actionEntries]);

  const summaryText = isActive
    ? `Working... ${formatThinkingDuration(displayedLiveMs)}`
    : thinkingDurationMs
      ? `Worked for ${formatThinkingDuration(thinkingDurationMs)}`
      : hasTools
        ? `Worked · ${actionEntries.length} ${actionEntries.length === 1 ? 'step' : 'steps'}`
        : 'Worked';

  return (
    <div data-testid={`merged-work-${messageId}`} className="space-y-1.5">
      <button
        type="button"
        aria-expanded={isExpanded}
        data-testid={`merged-work-toggle-${messageId}`}
        onClick={() => {
          if (!isExpanded) {
            resetAutoScroll();
          }
          onToggle();
        }}
        className="group -ml-1 inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-[7px] px-1 py-1 text-left text-[13px] font-medium leading-none text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)]/60 hover:text-[var(--lc-ink)]"
      >
        <Brain
          className={`block h-3.5 w-3.5 shrink-0 ${
            isActive
              ? 'lowcon-streaming-glow-icon'
              : 'text-[var(--lc-mute)] group-hover:text-[var(--lc-ink)]'
          }`}
          aria-hidden="true"
        />
        <span className={isActive ? 'lowcon-streaming-glow font-semibold leading-snug tabular-nums text-[var(--lc-ink)]' : 'leading-snug tabular-nums'}>
          {summaryText}
        </span>
        {!isActive && hasTools && thinkingDurationMs && (
          <span className="shrink-0 text-[11.5px] font-normal leading-none text-[var(--lc-mute)]/80 tabular-nums">
            · {actionEntries.length} {actionEntries.length === 1 ? 'tool' : 'tools'}
          </span>
        )}
        {isExpanded ? (
          <ChevronDown className="block h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)] transition-transform group-hover:text-[var(--lc-ink)]" />
        ) : (
          <ChevronRight className="block h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)] transition-transform group-hover:text-[var(--lc-ink)]" />
        )}
      </button>

      {isExpanded && hasInterleaved && (
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          data-testid={`merged-work-content-${messageId}`}
          className="max-h-[220px] space-y-2 overflow-y-auto overscroll-contain border-l border-[var(--lc-line)] pl-3.5 pr-1"
        >
          {workTimeline!.map((item) => {
            if (item.kind === 'thinking') {
              const text = item.text.trim();
              if (!text) return null;
              return (
                <div key={item.id} className="text-[12.5px] text-[var(--lc-ink2)]">
                  <MarkdownMessage content={text} compact latexEnabled={latexEnabled} />
                </div>
              );
            }
            const entry = entriesById.get(item.entryId);
            if (!entry) return null;
            return (
              <AgentActionEntriesList
                key={`tl_${item.entryId}`}
                entries={[entry]}
                onOpenProjectFile={onOpenProjectFile}
                onOpenFileDiff={onOpenFileDiff}
                onOpenWebApp={onOpenWebApp}
              />
            );
          })}
        </div>
      )}

      {isExpanded && !hasInterleaved && (
        <div
          data-testid={`merged-work-content-${messageId}`}
          className="space-y-2 border-l border-[var(--lc-line)] pl-3.5 pr-1"
        >
          {hasThinking && (
            <div
              ref={scrollRef}
              onScroll={handleScroll}
              className="max-h-36 overflow-y-auto overscroll-contain pr-1 text-[12.5px] text-[var(--lc-ink2)]"
            >
              <MarkdownMessage content={thinkingContent} compact latexEnabled={latexEnabled} />
            </div>
          )}
          {hasTools && (
            <div className="max-h-36 overflow-y-auto overscroll-contain pr-1">
              <AgentActionEntriesList
                entries={actionEntries}
                onOpenProjectFile={onOpenProjectFile}
                onOpenFileDiff={onOpenFileDiff}
                onOpenWebApp={onOpenWebApp}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const SwarmSubagentTrigger: React.FC<{
  messageId: string;
  run: SwarmRunRecord;
  isSelected?: boolean;
  onOpenRun?: (messageId: string, runId: string) => void;
}> = ({ messageId, run, isSelected = false, onOpenRun }) => {
  const isLive = isSwarmRunActive(run);
  const displayedLiveMs = useLiveElapsedMs(isLive, run.startedAt);
  const display = formatSwarmTriggerDisplay(run, displayedLiveMs);

  return (
    <div className="py-0.5">
      <button
        type="button"
        data-testid={`swarm-subagent-trigger-${messageId}-${run.id}`}
        aria-pressed={isSelected}
        onClick={() => onOpenRun?.(messageId, run.id)}
        className={`group -ml-1 inline-flex max-w-full items-center gap-1.5 rounded-[7px] px-1 py-1 text-left text-[13px] font-medium leading-none transition-colors ${
          isSelected
            ? 'bg-[var(--lc-hover)]/75 text-[var(--lc-ink)]'
            : display.isFailed
              ? 'text-[var(--lc-danger)] hover:bg-[var(--lc-hover)]/60'
              : 'text-[var(--lc-mute)] hover:bg-[var(--lc-hover)]/60 hover:text-[var(--lc-ink)]'
        }`}
      >
        <Brain
          className={`block h-3.5 w-3.5 shrink-0 ${
            display.isActive
              ? 'lowcon-streaming-glow-icon'
              : display.isFailed
                ? 'text-[var(--lc-danger)]'
                : 'text-[var(--lc-mute)] group-hover:text-[var(--lc-ink)]'
          }`}
          aria-hidden="true"
        />
        <span
          className={
            display.isActive
              ? 'lowcon-streaming-glow shrink-0 font-semibold leading-snug tabular-nums'
              : 'shrink-0 leading-snug tabular-nums'
          }
        >
          {display.primary}
        </span>
        {display.detail && (
          <span
            className={`min-w-0 truncate text-[11.5px] font-normal leading-none tabular-nums ${
              display.isFailed
                ? 'text-[var(--lc-danger)]/80'
                : 'text-[var(--lc-mute)]/80'
            }`}
          >
            · {display.detail}
          </span>
        )}
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--lc-mute)] transition-transform group-hover:translate-x-[1px] group-hover:text-[var(--lc-ink)]" />
      </button>
    </div>
  );
};

interface ChatViewProps {
  mode?: 'chat' | 'agent';
  username?: string;
  projectRootDir?: string;
  projectToolsEnabled?: boolean;
  onUpdateProjectTools?: (next: { enabled: boolean; rootDir: string }) => void;
  workspaceFiles?: WorkspaceFile[];
  codeRunnerEnabled?: boolean;
  onToggleCodeRunner?: (enabled: boolean) => void;
  onOpenFolderSidebar?: () => void;
  onOpenInferenceSettings?: () => void;
  onOpenModelsTab?: () => void;
  session: Session;
  models: ModelProfile[];
  activeModelId: string;
  onSelectActiveModel: (modelId: string) => void;
  connectedLmModels: string[];
  selectedLmModel: string;
  modelDisplayAliases?: Record<string, string>;
  modelIconOverrides?: Record<string, ModelOrigin>;
  pinnedModels?: string[];
  hiddenModels?: string[];
  modelSortOrder?: ModelSortOrder;
  contextLimitOverride?: number;
  onTogglePinModel?: (modelId: string) => void;
  onSelectLmModel: (modelName: string, explicitEffort?: EffortLevel) => void;
  effortLevel: EffortLevel;
  modelEffortOverrides?: Record<string, EffortLevel>;
  chatWidth?: ChatWidthPreset;
  chatMessageAlignment?: ChatMessageAlignment;
  latexEnabled?: boolean;
  mergeToolUseAndThinking?: boolean;
  compressedChatBar?: boolean;
  voiceDictationSettings?: VoiceDictationSettings;
  onChangeEffortLevel: (level: EffortLevel) => void;
  backendLabel?: string;
  workerStatus: WorkerStatus;
  leftSidebarOpen?: boolean;
  onToggleLeftSidebar?: () => void;
  rightSidebarOpen?: boolean;
  onToggleRightSidebar?: () => void;
  composerText: string;
  onComposerTextChange: (text: string) => void;
  attachedFiles?: AttachedFileAttachment[];
  onAttachFiles?: React.Dispatch<React.SetStateAction<AttachedFileAttachment[]>>;
  attachedFile?: { name: string; content: string } | null;
  onAttachFile?: (file: { name: string; content: string } | null) => void;
  attachedImages?: AttachedImageAttachment[];
  onAttachImages?: React.Dispatch<React.SetStateAction<AttachedImageAttachment[]>>;
  memoryRetrievalEnabled: boolean;
  onToggleMemoryRetrieval: (enabled: boolean) => void;
  localPermissionMode?: LocalPermissionMode;
  onChangeLocalPermissionMode?: (mode: LocalPermissionMode) => void;
  isGenerating: boolean;
  liveTokensPerSecond?: number | null;
  hoveredSegment: ContextSegmentKey | null;
  onHoverSegment: (key: ContextSegmentKey | null) => void;
  onSendMessage: (overrideText?: string) => void;
  onStopGeneration: () => void;
  onNewSession?: () => void;
  onSummarizeSession: () => boolean;
  onReviewSummaries: () => void;
  onOpenSources: (sources: string[]) => void;
  onSaveAsNote: (content: string, messageId: string) => void;
  activePreviewFileId?: string | null;
  onOpenFilePreview: (file: GeneratedFileArtifact) => void;
  onOpenLibraryImages?: () => void;
  onRegenerateGeneratedImage?: (image: GeneratedImageArtifact, newSeed?: boolean) => void;
  onEditGeneratedImage?: (image: GeneratedImageArtifact) => void;
  onSaveGeneratedImageToProject?: (image: GeneratedImageArtifact) => void;
  activeSwarmRunId?: string | null;
  onOpenSwarmInspector?: (messageId: string, runId?: string) => void;
  onOpenProjectFileByPath?: (relPath: string) => void;
  onOpenWebApp?: (webappId: string) => void;
  onOpenDiffReview?: (changes: MessageFileChange[], initialPath?: string) => void;
  workspaceFilenames?: Set<string>;
  onSaveArtifactToWorkspaceFiles?: (file: GeneratedFileArtifact) => void;
  onRetryUserMessage?: (messageId: string) => void;
  onEditUserMessage?: (messageId: string, nextPrompt: string) => void;
  onBranchFromUserMessage?: (messageId: string) => void;
  onContinueMessage?: (messageId: string) => void;
  pendingToolApproval?: PendingToolApproval | null;
  onResolveToolApproval?: (decision: 'allow' | 'deny') => void;
  queuedRequest?: {
    rawInput: string;
    attachedFiles?: AttachedFileAttachment[];
    attachedFile?: { name: string; content: string } | null;
    attachedImages?: AttachedImageAttachment[];
  } | null;
  hasQueuedRequestAnywhere?: boolean;
  onCancelQueuedRequest?: () => void;
  onSendQueuedNow?: () => void;
  onEditQueuedRequest?: () => void;
  hideTopHeader?: boolean;
}

export const ChatView: React.FC<ChatViewProps> = ({
  mode = 'chat',
  username,
  projectRootDir = '',
  projectToolsEnabled = false,
  onUpdateProjectTools,
  workspaceFiles = [],
  codeRunnerEnabled = false,
  onToggleCodeRunner,
  onOpenFolderSidebar,
  onOpenInferenceSettings,
  onOpenModelsTab,
  session,
  models,
  activeModelId,
  onSelectActiveModel: _onSelectActiveModel,
  connectedLmModels,
  selectedLmModel,
  modelDisplayAliases,
  modelIconOverrides,
  pinnedModels = [],
  hiddenModels = [],
  modelSortOrder = 'default',
  contextLimitOverride = 8192,
  onTogglePinModel,
  onSelectLmModel,
  effortLevel,
  modelEffortOverrides: _modelEffortOverrides,
  chatWidth = 'default',
  chatMessageAlignment = 'right',
  latexEnabled = true,
  mergeToolUseAndThinking = true,
  compressedChatBar = false,
  voiceDictationSettings,
  onChangeEffortLevel,
  leftSidebarOpen = true,
  onToggleLeftSidebar,
  rightSidebarOpen = true,
  onToggleRightSidebar,
  composerText,
  onComposerTextChange,
  attachedFiles,
  onAttachFiles,
  attachedFile,
  onAttachFile,
  attachedImages = [],
  onAttachImages,
  memoryRetrievalEnabled,
  onToggleMemoryRetrieval,
  localPermissionMode = 'default',
  onChangeLocalPermissionMode,
  isGenerating,
  hoveredSegment: _hoveredSegment,
  onHoverSegment: _onHoverSegment,
  onSendMessage,
  onStopGeneration,
  onSummarizeSession,
  onReviewSummaries,
  onOpenSources: _onOpenSources,
  onSaveAsNote,
  activePreviewFileId,
  onOpenFilePreview,
  onOpenLibraryImages,
  onRegenerateGeneratedImage,
  onEditGeneratedImage,
  onSaveGeneratedImageToProject,
  activeSwarmRunId,
  onOpenSwarmInspector,
  onOpenProjectFileByPath,
  onOpenWebApp,
  onOpenDiffReview,
  workspaceFilenames,
  onSaveArtifactToWorkspaceFiles,
  onRetryUserMessage,
  onEditUserMessage,
  onBranchFromUserMessage,
  onContinueMessage,
  pendingToolApproval = null,
  onResolveToolApproval,
  queuedRequest = null,
  hasQueuedRequestAnywhere = false,
  onCancelQueuedRequest,
  onSendQueuedNow,
  onEditQueuedRequest,
  hideTopHeader = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const modelMenuRef = useRef<HTMLDivElement | null>(null);
  const permissionMenuRef = useRef<HTMLDivElement | null>(null);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoScrollRef = useRef(true);
  const wasGeneratingRef = useRef(isGenerating);
  const prevMessageCountRef = useRef(session.messages.length);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessageDraft, setEditingMessageDraft] = useState('');
  const [visibleMessageLimit, setVisibleMessageLimit] = useState(40);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [savedNoteMsgId, setSavedNoteMsgId] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isComposerDragOver, setIsComposerDragOver] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<AttachedImageAttachment | null>(null);
  const [showScopeFolderModal, setShowScopeFolderModal] = useState(false);
  const [showCompareFilesModal, setShowCompareFilesModal] = useState(false);
  const [summaryCreatedNotice, setSummaryCreatedNotice] = useState(false);
  const [expandedThinkingIds, setExpandedThinkingIds] = useState<Record<string, boolean>>({});
  const [showModelEffortMenu, setShowModelEffortMenu] = useState(false);
  const [modelMenuView, setModelMenuView] = useState<'slider' | 'models'>('slider');
  const [isDraggingEffort, setIsDraggingEffort] = useState(false);
  const effortTrackRef = useRef<HTMLDivElement | null>(null);
  const modelListScrollRef = useRef<HTMLDivElement | null>(null);
  const [showPermissionMenu, setShowPermissionMenu] = useState(false);
  const [agentGreetingIdx, setAgentGreetingIdx] = useState(0);
  const voiceSessionRef = useRef<LiveVoiceSession | null>(null);
  const voiceBaseTextRef = useRef<string>('');
  const pendingVoiceSendRef = useRef(false);
  const activeVoiceStopPromiseRef = useRef<Promise<string | null> | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [isComposerExpanded, setIsComposerExpanded] = useState(false);
  const [isQueueCollapsed, setIsQueueCollapsed] = useState(false);
  const compressedExpandThresholdRef = useRef<number | null>(null);
  const composerTextRef = useRef(composerText);
  composerTextRef.current = composerText;
  const [isVoiceListening, setIsVoiceListening] = useState(false);
  const [isVoiceTranscribing, setIsVoiceTranscribing] = useState(false);
  const [voiceWaveformBars, setVoiceWaveformBars] = useState<number[]>(() =>
    new Array<number>(VOICE_TIMELINE_BAR_COUNT).fill(0),
  );
  const voiceTimelineLastPushRef = useRef<number>(0);
  const voiceTimelinePeakRef = useRef<number>(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [isVoiceSupported, setIsVoiceSupported] = useState(true);
  const [voiceEngineStatus, setVoiceEngineStatus] = useState<VoiceEngineStatus | null>(null);
  const prevEmptyAgentKeyRef = useRef<string | null>(
    mode === 'agent' && session.messages.length === 0 ? session.id : null,
  );

  const widthLayout = CHAT_WIDTH_CLASSES[chatWidth] ?? CHAT_WIDTH_CLASSES.default;
  const isEmptySession = session.messages.length === 0;
  const lastMessage = session.messages[session.messages.length - 1];
  const lastMessageId = lastMessage?.id;
  const lastActionCount = lastMessage?.actionEntries?.length ?? 0;
  const lastActionStatus =
    lastActionCount > 0 ? lastMessage?.actionEntries?.[lastActionCount - 1]?.status : undefined;
  const lastToolActivityCount = lastMessage?.toolActivity?.length ?? 0;

  const isCompressedStacked =
    compressedChatBar && (isComposerExpanded || isVoiceListening || isVoiceTranscribing);
  const isCompressedInline = compressedChatBar && !isCompressedStacked;
  const hasComposerTopContent =
    (attachedFiles?.length ?? 0) > 0 ||
    Boolean(attachedFile) ||
    attachedImages.length > 0 ||
    Boolean(fileError) ||
    Boolean(voiceError);

  useIsomorphicLayoutEffect(() => {
    const el = composerInputRef.current;
    if (!el) return;
    const minH = compressedChatBar
      ? MIN_COMPOSER_HEIGHT_COMPRESSED_PX
      : MIN_COMPOSER_HEIGHT_DEFAULT_PX;

    if (!composerText) {
      el.style.height = `${minH}px`;
      el.style.overflowY = 'hidden';
      compressedExpandThresholdRef.current = null;
      if (isComposerExpanded) setIsComposerExpanded(false);
      return;
    }

    el.style.height = 'auto';
    const scrollH = el.scrollHeight;
    const nextH = Math.min(MAX_COMPOSER_HEIGHT_PX, Math.max(minH, scrollH));
    el.style.height = `${nextH}px`;
    el.style.overflowY = scrollH > MAX_COMPOSER_HEIGHT_PX ? 'auto' : 'hidden';

    if (!compressedChatBar) {
      compressedExpandThresholdRef.current = null;
      if (isComposerExpanded) setIsComposerExpanded(false);
      return;
    }

    if (composerText.includes('\n')) {
      compressedExpandThresholdRef.current = null;
      if (!isComposerExpanded) setIsComposerExpanded(true);
      return;
    }

    if (!isComposerExpanded && scrollH > COMPRESSED_SINGLE_LINE_MAX_PX) {
      compressedExpandThresholdRef.current = Math.max(1, composerText.length - 4);
      setIsComposerExpanded(true);
    } else if (isComposerExpanded) {
      const threshold = compressedExpandThresholdRef.current;
      if (threshold !== null && composerText.length <= threshold) {
        compressedExpandThresholdRef.current = null;
        setIsComposerExpanded(false);
      } else if (threshold === null && scrollH <= COMPRESSED_SINGLE_LINE_MAX_PX && composerText.length <= 36) {
        setIsComposerExpanded(false);
      }
    }
  }, [composerText, compressedChatBar, isComposerExpanded]);

  useEffect(() => {
    if (mode === 'agent' && isEmptySession) {
      if (prevEmptyAgentKeyRef.current !== null && prevEmptyAgentKeyRef.current !== session.id) {
        setAgentGreetingIdx((prev) => (prev + 1) % AGENT_WELCOME_GREETINGS.length);
      } else if (prevEmptyAgentKeyRef.current === null) {
        setAgentGreetingIdx((prev) => (prev + 1) % AGENT_WELCOME_GREETINGS.length);
      }
      prevEmptyAgentKeyRef.current = session.id;
    } else if (mode !== 'agent') {
      prevEmptyAgentKeyRef.current = null;
    }
  }, [mode, isEmptySession, session.id]);

  const emptyGreetingText = formatEmptySessionGreeting({
    mode,
    username,
    agentIndex: agentGreetingIdx,
  });

  useEffect(() => {
    setSummaryCreatedNotice(false);
    shouldAutoScrollRef.current = true;
    prevMessageCountRef.current = session.messages.length;
    const el = transcriptScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    const rafId = window.requestAnimationFrame(() => {
      if (transcriptScrollRef.current) {
        transcriptScrollRef.current.scrollTop = transcriptScrollRef.current.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [session.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = transcriptScrollRef.current;
    const messageCountIncreased = session.messages.length > prevMessageCountRef.current;
    const justFinishedGenerating = wasGeneratingRef.current && !isGenerating;
    prevMessageCountRef.current = session.messages.length;
    wasGeneratingRef.current = isGenerating;

    if (!el) return;

    if (messageCountIncreased) {
      shouldAutoScrollRef.current = true;
    }

    if ((isGenerating || justFinishedGenerating || messageCountIncreased) && shouldAutoScrollRef.current) {
      el.scrollTop = el.scrollHeight;
      const rafId = window.requestAnimationFrame(() => {
        if (shouldAutoScrollRef.current && transcriptScrollRef.current) {
          transcriptScrollRef.current.scrollTop = transcriptScrollRef.current.scrollHeight;
        }
      });
      return () => window.cancelAnimationFrame(rafId);
    }
    return undefined;
  }, [
    isGenerating,
    session.messages.length,
    lastMessage?.content,
    lastMessage?.thinkingContent,
    lastMessage?.thinkingDurationMs,
    lastMessage?.isThinkingActive,
    lastMessage?.stopReason,
    lastMessage?.aside,
    lastMessage?.generatedFiles?.length,
    lastMessage?.swarmRuns?.length,
    lastMessage?.turnBudget,
    lastActionCount,
    lastActionStatus,
    lastToolActivityCount,
  ]);

  const handleTranscriptScroll = () => {
    const el = transcriptScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom <= 80;
  };

  useEffect(() => {
    if (!showModelEffortMenu && !showPermissionMenu) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target as Node)) {
        setShowModelEffortMenu(false);
      }
      if (permissionMenuRef.current && !permissionMenuRef.current.contains(e.target as Node)) {
        setShowPermissionMenu(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowModelEffortMenu(false);
        setShowPermissionMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [showModelEffortMenu, showPermissionMenu]);

  useEffect(() => {
    if (!lightboxImage) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxImage(null);
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [lightboxImage]);

  const scrollComposerToEnd = () => {
    const el = composerInputRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  };

  const onComposerTextChangeRef = useRef(onComposerTextChange);
  useEffect(() => {
    onComposerTextChangeRef.current = onComposerTextChange;
  }, [onComposerTextChange]);

  const cancelVoiceDictation = useCallback(async (restoreBaseText = false) => {
    pendingVoiceSendRef.current = false;
    activeVoiceStopPromiseRef.current = null;
    const session = voiceSessionRef.current;
    voiceSessionRef.current = null;
    if (session) {
      await session.cancel().catch(() => {});
    }
    if (restoreBaseText) {
      onComposerTextChangeRef.current(voiceBaseTextRef.current);
    }
    setIsVoiceListening(false);
    setIsVoiceTranscribing(false);
    voiceTimelineLastPushRef.current = 0;
    voiceTimelinePeakRef.current = 0;
    setVoiceWaveformBars(new Array<number>(VOICE_TIMELINE_BAR_COUNT).fill(0));
  }, []);

  const stopAndTranscribeVoiceDictation = async (): Promise<string | null> => {
    const session = voiceSessionRef.current;
    voiceSessionRef.current = null;
    setIsVoiceListening(false);
    voiceTimelineLastPushRef.current = 0;
    voiceTimelinePeakRef.current = 0;
    if (!session) {
      setVoiceWaveformBars(new Array<number>(VOICE_TIMELINE_BAR_COUNT).fill(0));
      return composerTextRef.current;
    }

    const stopPromise = (async (): Promise<string | null> => {
      try {
        const result = await session.stop();
        if (!result.spokenText) {
          onComposerTextChange(voiceBaseTextRef.current);
          return voiceBaseTextRef.current;
        }
        scrollComposerToEnd();
        composerInputRef.current?.focus();
        return result.text;
      } catch (err) {
        const msg = formatVoiceDictationError(err);
        if (msg) {
          setVoiceError(msg);
        }
        return null;
      } finally {
        activeVoiceStopPromiseRef.current = null;
        setIsVoiceTranscribing(false);
        setVoiceWaveformBars(new Array<number>(VOICE_TIMELINE_BAR_COUNT).fill(0));
      }
    })();

    activeVoiceStopPromiseRef.current = stopPromise;
    return stopPromise;
  };

  const handleCopyText = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (!ok) return;
    setCopiedKey(key);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => {
      setCopiedKey((curr) => (curr === key ? null : curr));
      copiedTimerRef.current = null;
    }, 1400);
  };

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setIsVoiceSupported(isVoiceDictationSupported());
    return () => {
      void cancelVoiceDictation(false);
    };
  }, [cancelVoiceDictation]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchVoiceEngineStatus({
      whisperCliPath: voiceDictationSettings?.whisperCliPath,
      whisperModelPath: voiceDictationSettings?.whisperModelPath,
      selectedLocalModel: voiceDictationSettings?.selectedLocalModel,
      signal: controller.signal,
    }).then((status) => {
      if (!controller.signal.aborted && status) {
        setVoiceEngineStatus(status);
      }
    });
    return () => controller.abort();
  }, [
    voiceDictationSettings?.selectedLocalModel,
    voiceDictationSettings?.whisperCliPath,
    voiceDictationSettings?.whisperModelPath,
  ]);

  useEffect(() => {
    void cancelVoiceDictation(false);
    setVoiceError(null);
    setVisibleMessageLimit(40);
  }, [session.id, cancelVoiceDictation]);

  const effectiveVoiceStrategy = resolveEffectiveVoiceStrategy({
    requestedMode: voiceDictationSettings?.mode,
    hasSpeechRecognition:
      typeof window !== 'undefined' && Boolean(getSpeechRecognitionConstructor(window)),
    canCaptureLocal: typeof window !== 'undefined' && isLocalAudioCaptureSupported(window),
    hasLocalWhisper: Boolean(voiceEngineStatus?.hasWhisper),
  });

  const handleToggleVoiceDictation = async () => {
    if (isVoiceTranscribing) return;
    if (isVoiceListening) {
      await stopAndTranscribeVoiceDictation();
      return;
    }

    setVoiceError(null);
    if (!isVoiceDictationSupported()) {
      setIsVoiceSupported(false);
      setVoiceError(UNSUPPORTED_VOICE_DICTATION_MESSAGE);
      return;
    }

    try {
      const baseText = composerTextRef.current;
      voiceBaseTextRef.current = baseText;
      voiceTimelineLastPushRef.current = 0;
      voiceTimelinePeakRef.current = 0;
      setVoiceWaveformBars(new Array<number>(VOICE_TIMELINE_BAR_COUNT).fill(0));
      const language =
        voiceDictationSettings?.language?.trim() ||
        (typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US');
      const voiceSession = await createLiveVoiceSession({
        baseText,
        language,
        barCount: VOICE_WAVEFORM_BAR_COUNT,
        voiceSettings: voiceDictationSettings,
        hasLocalWhisper: Boolean(voiceEngineStatus?.hasWhisper),
        onTranscriptChange: (fullText) => {
          onComposerTextChange(fullText);
          scrollComposerToEnd();
        },
        onLevels: (bars) => {
          const sample = computeVoiceSampleAmplitude(bars);
          if (sample > voiceTimelinePeakRef.current) {
            voiceTimelinePeakRef.current = sample;
          }
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (voiceTimelineLastPushRef.current === 0 || now - voiceTimelineLastPushRef.current >= 55) {
            const nextSample = voiceTimelinePeakRef.current;
            voiceTimelineLastPushRef.current = now;
            voiceTimelinePeakRef.current = 0;
            setVoiceWaveformBars((prev) =>
              pushVoiceTimelineSample(prev, nextSample, VOICE_TIMELINE_BAR_COUNT),
            );
          }
        },
        onStateChange: (state) => {
          if (state === 'listening') {
            setIsVoiceListening(true);
            setIsVoiceTranscribing(false);
          } else if (state === 'transcribing') {
            setIsVoiceListening(false);
            setIsVoiceTranscribing(true);
          } else {
            setIsVoiceListening(false);
            setIsVoiceTranscribing(false);
            voiceTimelineLastPushRef.current = 0;
            voiceTimelinePeakRef.current = 0;
            setVoiceWaveformBars(new Array<number>(VOICE_TIMELINE_BAR_COUNT).fill(0));
          }
        },
        onError: (msg) => {
          voiceSessionRef.current = null;
          setIsVoiceListening(false);
          setIsVoiceTranscribing(false);
          voiceTimelineLastPushRef.current = 0;
          voiceTimelinePeakRef.current = 0;
          setVoiceWaveformBars(new Array<number>(VOICE_TIMELINE_BAR_COUNT).fill(0));
          if (msg) {
            setVoiceError(msg);
          }
        },
      });
      voiceSessionRef.current = voiceSession;
      setIsVoiceListening(true);
    } catch (err) {
      voiceSessionRef.current = null;
      setIsVoiceListening(false);
      setIsVoiceTranscribing(false);
      setVoiceError(formatVoiceDictationError(err));
    }
  };

  const handleTriggerSend = () => {
    if (isVoiceListening || (isVoiceTranscribing && activeVoiceStopPromiseRef.current)) {
      if (pendingVoiceSendRef.current) return;
      pendingVoiceSendRef.current = true;
      const finalizePromise = isVoiceListening
        ? stopAndTranscribeVoiceDictation()
        : (activeVoiceStopPromiseRef.current ?? Promise.resolve(composerTextRef.current));
      void finalizePromise.then((finalText) => {
        if (!pendingVoiceSendRef.current) return;
        pendingVoiceSendRef.current = false;
        const resolvedText = finalText !== null ? finalText : composerTextRef.current;
        if (
          resolvedText.trim() ||
          resolvedAttachedFiles.length > 0 ||
          attachedImages.length > 0
        ) {
          onSendMessage(resolvedText);
        }
      });
      return;
    }
    onSendMessage();
  };

  const activePermissionMeta =
    PERMISSION_MODE_OPTIONS.find((o) => o.id === localPermissionMode) ?? PERMISSION_MODE_OPTIONS[1];

  const activeModel = models.find((m) => m.id === activeModelId) ?? models[0];
  const effectiveContextLimit = activeModel
    ? getEffectiveContextLimit(activeModel, contextLimitOverride)
    : contextLimitOverride;
  const pinnedModelSet = new Set(pinnedModels);
  const visibleConnectedLmModels = filterVisibleLmModels(connectedLmModels, hiddenModels);
  const sortedLmModels = sortAndPinLmModels(visibleConnectedLmModels, {
    pinnedModels,
    sortOrder: modelSortOrder,
    modelDisplayAliases,
    modelIconOverrides,
    contextLimit: effectiveContextLimit,
  });
  const activeSortMeta = MODEL_SORT_OPTIONS.find((opt) => opt.id === modelSortOrder);
  const effectiveLmModel =
    !isInProcessTestProfile(activeModel)
      ? selectedLmModel &&
        selectedLmModel.trim().toLowerCase() !== 'providers' &&
        (sortedLmModels.length === 0 || sortedLmModels.includes(selectedLmModel))
        ? selectedLmModel
        : sortedLmModels[0] ?? ''
      : '';
  const hasActiveServerModel = Boolean(effectiveLmModel);
  const activeProviderMeta = getLocalProviderMeta(activeModel?.backendType);
  const activeModelDisplayName = hasActiveServerModel
    ? resolveModelDisplayName(effectiveLmModel, modelDisplayAliases)
    : 'Select LLM';
  const activeModelOrigin = resolveModelOrigin(
    {
      modelId: hasActiveServerModel ? effectiveLmModel : undefined,
      architecture: hasActiveServerModel ? activeModel?.architecture : undefined,
      backendType: activeModel?.backendType,
    },
    modelIconOverrides,
  );
  const activeEffortLabel =
    EFFORT_OPTIONS.find((e) => e.id === effortLevel)?.label ?? 'Medium';

  const hasValidTurns = session.messages.some(
    (m) => (m.role === 'user' || m.role === 'assistant') && !m.isError && m.content.trim().length > 0,
  );

  const attachIncomingImages = async (imageFiles: File[]) => {
    if (!onAttachImages || imageFiles.length === 0) return;
    setFileError(null);
    const remainingSlots = Math.max(0, MAX_ATTACHED_IMAGES_PER_MESSAGE - attachedImages.length);
    if (remainingSlots <= 0) {
      setFileError(`You can attach up to ${MAX_ATTACHED_IMAGES_PER_MESSAGE} images per message.`);
      return;
    }

    const accepted = imageFiles.slice(0, remainingSlots);
    const processed: AttachedImageAttachment[] = [];
    const errors: string[] = [];

    for (let i = 0; i < accepted.length; i++) {
      const res = await processImageFileForAttachment(
        accepted[i],
        () =>
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        { clipboardIndex: attachedImages.length + i + 1 },
      );
      if (res.ok) {
        processed.push(res.image);
      } else {
        errors.push(res.error);
      }
    }

    if (processed.length > 0) {
      onAttachImages((prev) => [...prev, ...processed].slice(0, MAX_ATTACHED_IMAGES_PER_MESSAGE));
    }
    if (imageFiles.length > remainingSlots) {
      errors.push(`Max ${MAX_ATTACHED_IMAGES_PER_MESSAGE} images per message (extras skipped).`);
    }
    if (errors.length > 0) {
      setFileError(errors[0]);
    }
  };

  const resolvedAttachedFiles = useMemo(
    () => attachedFiles ?? (attachedFile ? [attachedFile] : []),
    [attachedFiles, attachedFile],
  );

  const applyAttachedFilesUpdate = (
    updater: (prev: AttachedFileAttachment[]) => AttachedFileAttachment[],
  ) => {
    if (onAttachFiles) {
      onAttachFiles(updater);
    } else if (onAttachFile) {
      const next = updater(resolvedAttachedFiles);
      onAttachFile(next[0] ?? null);
    }
  };

  const handleIncomingFileList = async (files: File[]) => {
    if (files.length === 0) return;
    const imageFiles = files.filter((f) => isImageFileCandidate(f));
    const docOrTextFiles = files.filter((f) => !isImageFileCandidate(f));

    if (imageFiles.length > 0) {
      await attachIncomingImages(imageFiles);
    }

    if (docOrTextFiles.length > 0) {
      const existingNames = new Set(resolvedAttachedFiles.map((f) => f.name));
      const newFileCount = docOrTextFiles.filter((f) => !existingNames.has(f.name)).length;
      const availableSlots = Math.max(0, MAX_ATTACHED_FILES_PER_MESSAGE - resolvedAttachedFiles.length);
      if (newFileCount > 0 && availableSlots <= 0) {
        setFileError(`You can attach up to ${MAX_ATTACHED_FILES_PER_MESSAGE} files per message.`);
        return;
      }

      const accepted: AttachedFileAttachment[] = [];
      const errors: string[] = [];
      let usedNewSlots = 0;

      for (const file of docOrTextFiles) {
        const isReplacement = existingNames.has(file.name);
        if (!isReplacement && usedNewSlots >= availableSlots) {
          errors.push(`Max ${MAX_ATTACHED_FILES_PER_MESSAGE} files per message (extras skipped).`);
          break;
        }
        const extracted = await extractUploadedFileContent(file);
        if (extracted.ok) {
          accepted.push({ name: extracted.filename, content: extracted.content });
          if (!isReplacement && !accepted.slice(0, -1).some((a) => a.name === extracted.filename)) {
            usedNewSlots += 1;
          }
        } else {
          errors.push(extracted.error);
        }
      }

      if (accepted.length > 0) {
        applyAttachedFilesUpdate((prev) => {
          const merged = [...prev];
          for (const nextFile of accepted) {
            const idx = merged.findIndex((item) => item.name === nextFile.name);
            if (idx >= 0) {
              merged[idx] = nextFile;
            } else if (merged.length < MAX_ATTACHED_FILES_PER_MESSAGE) {
              merged.push(nextFile);
            }
          }
          return merged;
        });
      }
      if (errors.length > 0) {
        setFileError(errors[0]);
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    await handleIncomingFileList(files);
  };

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLElement>) => {
    const dt = e.clipboardData;
    if (!dt) return;
    const pastedFiles = extractClipboardFiles(dt);
    if (pastedFiles.length > 0) {
      const plainText = dt.getData('text/plain') || '';
      if (shouldPreventDefaultOnFilePaste(plainText, pastedFiles)) {
        e.preventDefault();
      }
      setFileError(null);
      void handleIncomingFileList(pastedFiles);
    }
  };

  const handleComposerDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsComposerDragOver(false);
    const dt = e.dataTransfer;
    if (!dt) return;
    setFileError(null);
    void extractDataTransferFiles(dt).then((files) => {
      if (files.length > 0) {
        void handleIncomingFileList(files);
      }
    });
  };

  const attachSingleFile = useCallback((nextFile: AttachedFileAttachment) => {
    setFileError(null);
    if (onAttachFiles) {
      onAttachFiles((prev) => {
        const merged = [...prev];
        const idx = merged.findIndex(
          (item) => item.name.toLowerCase() === nextFile.name.toLowerCase(),
        );
        if (idx >= 0) {
          merged[idx] = nextFile;
        } else if (merged.length < MAX_ATTACHED_FILES_PER_MESSAGE) {
          merged.push(nextFile);
        } else {
          setFileError(`You can attach up to ${MAX_ATTACHED_FILES_PER_MESSAGE} files per message.`);
        }
        return merged;
      });
    } else if (onAttachFile) {
      onAttachFile(nextFile);
    }
  }, [onAttachFiles, onAttachFile]);

  const compareFileCandidates = useMemo<CompareFileCandidate[]>(() => {
    const list: CompareFileCandidate[] = [];
    const seen = new Set<string>();
    const addCandidate = (id: string, name: string, sourceLabel: string, content: string) => {
      const key = `${sourceLabel}:${name.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push({ id, name, sourceLabel, content });
    };
    for (const att of resolvedAttachedFiles) {
      addCandidate(`att:${att.name}`, att.name, 'Attached', att.content);
    }
    for (const wf of workspaceFiles) {
      addCandidate(`ws:${wf.id}`, wf.filename, 'Files tab', wf.content);
    }
    for (const msg of session.messages) {
      for (const att of msg.attachedFiles ?? []) {
        addCandidate(`msg_att:${msg.id}:${att.name}`, att.name, 'Session', att.content);
      }
      for (const gen of msg.generatedFiles ?? []) {
        addCandidate(`msg_gen:${gen.id}`, gen.filename, 'Generated', gen.content);
      }
    }
    return list;
  }, [resolvedAttachedFiles, workspaceFiles, session.messages]);

  const attachedFileNamesLower = useMemo(
    () => new Set(resolvedAttachedFiles.map((f) => f.name.toLowerCase())),
    [resolvedAttachedFiles],
  );

  const isLocalFolderScoped = Boolean(projectToolsEnabled && projectRootDir.trim());
  const scopedFolderBasename = projectRootDir.trim() ? getBasenameFromPath(projectRootDir) : '';

  const composerAddMenuSections = useMemo<ComposerAddMenuSection[]>(() => {
    const workspaceMenuItem =
      workspaceFiles.length > 0
        ? {
            id: 'attach-workspace-file',
            label: 'Attach Workspace file',
            icon: <FileText className="h-4 w-4" />,
            testId: 'composer-menu-attach-workspace-file',
            hint: `${workspaceFiles.length}`,
            title: 'Attach a saved file from your Files tab',
            children: workspaceFiles.map((wf) => {
              const isAttached = attachedFileNamesLower.has(wf.filename.toLowerCase());
              return {
                id: `ws-file-${wf.id}`,
                label: wf.filename,
                icon: <FileTypeIcon filename={wf.filename} size={15} />,
                hint: `${countLines(wf.content)}L`,
                active: isAttached,
                title: isAttached
                  ? `${wf.filename} is already attached (click to refresh)`
                  : `Attach ${wf.filename} from Files tab`,
                testId: `composer-menu-ws-file-${wf.filename}`,
                onSelect: () => attachSingleFile({ name: wf.filename, content: wf.content }),
              };
            }),
          }
        : {
            id: 'attach-workspace-file',
            label: 'Attach Workspace file',
            icon: <FileText className="h-4 w-4" />,
            testId: 'composer-menu-attach-workspace-file',
            hint: 'Empty',
            disabled: true,
            title: 'Save a file to the Files tab first to attach it here',
          };

    const inputsSection: ComposerAddMenuSection = {
      id: 'inputs',
      items: [
        {
          id: 'upload-files',
          label: 'Upload files',
          icon: <Paperclip className="h-4 w-4" />,
          testId: 'composer-menu-upload-files',
          title:
            'Upload documents, archives, code, or images (or paste/drag them into the chat bar)',
          onSelect: () => fileInputRef.current?.click(),
        },
        workspaceMenuItem,
        {
          id: 'scope-local-folder',
          label: mode === 'agent' ? 'Project directory' : 'Attach from folder',
          icon: <FolderPlus className="h-4 w-4" />,
          testId: 'composer-menu-scope-local-folder',
          hint: mode === 'agent' && isLocalFolderScoped ? scopedFolderBasename : undefined,
          active: mode === 'agent' && isLocalFolderScoped,
          title:
            mode === 'agent'
              ? isLocalFolderScoped
                ? `Project directory: ${projectRootDir} — click to change or clear`
                : 'Choose the project directory for Agent mode'
              : 'Browse a local folder and pick files to attach to this chat',
          onSelect: () => setShowScopeFolderModal(true),
        },
      ],
    };

    const toolsSection: ComposerAddMenuSection = {
      id: 'tools',
      items: [
        {
          id: 'code-data-runner',
          label: 'Code & data runner',
          icon: <Terminal className="h-4 w-4" />,
          testId: 'composer-menu-code-runner',
          hint: codeRunnerEnabled ? 'On' : undefined,
          active: codeRunnerEnabled,
          title: codeRunnerEnabled
            ? 'Offline run_code & query_table tools enabled — click to disable (0 tokens when off)'
            : 'Enable sandboxed offline run_code & query_table tools for math, scripts, and tables',
          onSelect: () => onToggleCodeRunner?.(!codeRunnerEnabled),
        },
        {
          id: 'compare-two-files',
          label: 'Compare two files',
          icon: <GitCompareArrows className="h-4 w-4" />,
          testId: 'composer-menu-compare-files',
          title: 'Compute an offline unified diff between two files and attach only changed lines',
          onSelect: () => setShowCompareFilesModal(true),
        },
      ],
    };

    return [inputsSection, toolsSection];
  }, [
    mode,
    workspaceFiles,
    attachedFileNamesLower,
    isLocalFolderScoped,
    scopedFolderBasename,
    projectRootDir,
    codeRunnerEnabled,
    onToggleCodeRunner,
    attachSingleFile,
  ]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (
        (isVoiceListening ||
          composerText.trim() ||
          resolvedAttachedFiles.length > 0 ||
          attachedImages.length > 0) &&
        (!isGenerating || !hasQueuedRequestAnywhere)
      ) {
        handleTriggerSend();
      }
    }
  };

  useEffect(() => {
    if (!showModelEffortMenu) {
      setModelMenuView('slider');
      setIsDraggingEffort(false);
    }
  }, [showModelEffortMenu]);

  const activeEffortIdx = Math.max(
    0,
    EFFORT_OPTIONS.findIndex((o) => o.id === effortLevel),
  );
  const activeEffortRatio =
    EFFORT_OPTIONS.length > 1 ? activeEffortIdx / (EFFORT_OPTIONS.length - 1) : 0;

  const setEffortFromClientX = (clientX: number) => {
    const track = effortTrackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const pad = 13;
    const usable = Math.max(1, rect.width - pad * 2);
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left - pad) / usable));
    const idx = Math.round(ratio * (EFFORT_OPTIONS.length - 1));
    const opt = EFFORT_OPTIONS[idx];
    if (opt && opt.id !== effortLevel) {
      onChangeEffortLevel(opt.id);
    }
  };

  const handleEffortSliderKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      const prevIdx = Math.max(0, activeEffortIdx - 1);
      onChangeEffortLevel(EFFORT_OPTIONS[prevIdx].id);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      const nextIdx = Math.min(EFFORT_OPTIONS.length - 1, activeEffortIdx + 1);
      onChangeEffortLevel(EFFORT_OPTIONS[nextIdx].id);
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChangeEffortLevel(EFFORT_OPTIONS[0].id);
    } else if (e.key === 'End') {
      e.preventDefault();
      onChangeEffortLevel(EFFORT_OPTIONS[EFFORT_OPTIONS.length - 1].id);
    }
  };

  const renderModelPinButton = (modelKey: string, displayLabel: string, isPinned: boolean) => {
    if (!onTogglePinModel) return null;
    return (
      <button
        type="button"
        data-testid={`pin-model-${modelKey}`}
        aria-label={isPinned ? `Unpin ${displayLabel}` : `Pin ${displayLabel}`}
        aria-pressed={isPinned}
        title={isPinned ? 'Unpin from top' : 'Pin to top'}
        onClick={(e) => {
          e.stopPropagation();
          onTogglePinModel(modelKey);
        }}
        className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] transition-opacity ${
          isPinned
            ? 'text-[var(--lc-accent)] opacity-100 hover:bg-[var(--lc-surface)]'
            : 'text-[var(--lc-surf-mute)] opacity-0 group-hover:opacity-80 focus-visible:opacity-100 hover:!opacity-100 hover:bg-[var(--lc-surface)] hover:text-[var(--lc-surf-ink)]'
        }`}
      >
        <Pin className={`h-3 w-3 ${isPinned ? 'fill-current' : ''}`} />
      </button>
    );
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--lc-bg)] text-[var(--lc-ink)]">
      {/* Top Header Bar (standalone fallback when not rendered under unified app titlebar) */}
      {!hideTopHeader && (
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--lc-line)] bg-[var(--lc-bg)] px-4 py-3 sm:gap-3 sm:px-7">
          <div className="flex items-center gap-2 text-[13px]">
            <div className="flex items-center">
              <span className="text-[var(--lc-mute)]">Workspace /</span>
              <span className="ml-1 font-semibold text-[var(--lc-ink)]">
                {mode === 'agent' ? 'Agent' : 'Chat'}
              </span>
            </div>
            {mode === 'agent' && (
              <button
                type="button"
                data-testid="agent-header-folder-pill"
                onClick={onOpenFolderSidebar}
                title={projectRootDir ? `Opened directory: ${projectRootDir}` : 'Open a project directory'}
                className="inline-flex items-center gap-1.5 rounded-[7px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--lc-panel-ink)] hover:border-[var(--lc-accent)]/50"
              >
                <FolderOpen className="h-3 w-3 text-[var(--lc-accent)]" />
                <span className="max-w-[200px] truncate">
                  {projectRootDir.trim() ? getBasenameFromPath(projectRootDir) : 'Open folder'}
                </span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {onToggleLeftSidebar && (
              <LeftSidebarToggleButton open={leftSidebarOpen} onToggle={onToggleLeftSidebar} />
            )}
            {onToggleRightSidebar && (
              <RightSidebarToggleButton open={rightSidebarOpen} onToggle={onToggleRightSidebar} />
            )}
          </div>
        </header>
      )}

      {/* Main Chat Workspace (centers Hero + Composer on empty sessions, scrolls transcript once active) */}
      <div
        className={
          isEmptySession
            ? 'flex min-h-0 flex-1 flex-col overflow-y-auto'
            : 'flex min-h-0 flex-1 flex-col overflow-hidden'
        }
      >
      {/* Scrollable Transcript Column */}
      <div
        ref={transcriptScrollRef}
        onScroll={handleTranscriptScroll}
        data-testid="chat-transcript-scroll"
        className={
          isEmptySession
            ? `mt-auto shrink-0 pt-6 pb-5 ${widthLayout.outerPad}`
            : `min-h-0 flex-1 overflow-y-auto py-5 ${widthLayout.outerPad}`
        }
      >
        <div className={`mx-auto w-full ${widthLayout.innerMax}`}>
          {!isEmptySession && (
            <>
              {/* Session Title Header */}
              <div className="flex items-start justify-between gap-3 sm:gap-4">
                <div className="min-w-0 flex-1">
                  <h1
                    title={session.title}
                    className="truncate text-[24px] leading-snug font-bold tracking-tight text-[var(--lc-ink)]"
                  >
                    {session.title}
                  </h1>
                  <p className="mt-0.5 text-[13px] text-[var(--lc-mute)]">{session.subtitle}</p>
                  {session.taskGoal?.trim() && (
                    <div className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-[6px] border border-[var(--lc-accent)]/25 bg-[var(--lc-accent)]/10 px-2.5 py-1 text-[12px] text-[var(--lc-accent)]">
                      <span className="shrink-0 font-semibold">Task goal:</span>
                      <span className="truncate">{session.taskGoal}</span>
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {hasValidTurns && (
                    <>
                      <button
                        type="button"
                        data-testid="export-session-md-button"
                        onClick={() => {
                          const md = formatSessionAsMarkdown(session);
                          const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = toSessionMarkdownFilename(session);
                          a.click();
                          URL.revokeObjectURL(url);
                        }}
                        title="Export session transcript as Markdown"
                        className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1.5 text-[13px] text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Export</span>
                      </button>
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => {
                          if (onSummarizeSession()) {
                            setSummaryCreatedNotice(true);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[13px] text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        <span>{session.kind === 'agent' ? 'Summarize session' : 'Summarize chat'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {summaryCreatedNotice && (
                <div
                  role="status"
                  className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--lc-success)]/30 bg-[var(--lc-success)]/10 px-3.5 py-2 text-[12.5px] text-[var(--lc-success)]"
                >
                  <span>
                    Draft summary saved (unapproved). Approve it in Memory → Summaries to include it in prompts.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onReviewSummaries}
                      className="rounded-[5px] bg-[var(--lc-success)] px-2.5 py-1 text-[12px] font-semibold text-[var(--lc-success-contrast)] hover:opacity-90"
                    >
                      Review &amp; Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => setSummaryCreatedNotice(false)}
                      aria-label="Dismiss summary notice"
                      className="rounded p-0.5 opacity-75 hover:opacity-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {/* Conversation Stream */}
          <div className={isEmptySession ? '' : 'mt-7 space-y-6'}>
            {isEmptySession ? (
              <div
                key={`empty-hero-${mode}-${session.id}`}
                data-testid={mode === 'agent' ? 'agent-empty-state' : 'chat-empty-state'}
                className="lowcon-start-rise flex flex-col items-center text-center"
              >
                <div className="flex items-center justify-center gap-3.5">
                  <LowConLogoMark size={40} data-testid="empty-state-logo" />
                  <h1
                    data-testid="empty-state-greeting"
                    className="text-[28px] font-medium tracking-tight text-[var(--lc-ink)] sm:text-[32px]"
                  >
                    {emptyGreetingText}
                  </h1>
                </div>
              </div>
            ) : (
              <>
                {session.messages.length > visibleMessageLimit && (
                  <div
                    data-testid="message-window-banner"
                    className="flex flex-wrap items-center justify-center gap-2 py-2"
                  >
                    <button
                      type="button"
                      data-testid="show-earlier-messages-btn"
                      onClick={() => setVisibleMessageLimit((prev) => prev + 40)}
                      className="rounded-full border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3.5 py-1 text-[12px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
                    >
                      Show earlier messages ({session.messages.length - visibleMessageLimit} hidden)
                    </button>
                    <button
                      type="button"
                      data-testid="show-all-messages-btn"
                      onClick={() => setVisibleMessageLimit(session.messages.length)}
                      className="rounded-full px-2.5 py-1 text-[12px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                    >
                      Show all
                    </button>
                  </div>
                )}
                {session.messages
                  .slice(Math.max(0, session.messages.length - visibleMessageLimit))
                  .map((msg) => {
                const isMsgStreaming =
                  isGenerating && msg.role === 'assistant' && msg.id === lastMessageId;
                const hasThinking = Boolean(msg.thinkingContent?.trim());
                const hasVisibleContent = msg.content.trim().length > 0;
                const isThinkingExpanded = Boolean(expandedThinkingIds[msg.id]);
                const isThinkingActive =
                  isMsgStreaming &&
                  hasThinking &&
                  (msg.isThinkingActive !== undefined ? msg.isThinkingActive : !hasVisibleContent);
                const outputReserveTokens = msg.turnBudget?.segments.find(
                  (s) => s.key === 'out',
                )?.tokens;
                const msgTotalTokens = getMessageTotalTokens(msg);
                const msgPromptTokens = msg.turnBudget ? getPackedTokens(msg.turnBudget) : 0;
                const msgCompletionTokens = Math.max(0, msgTotalTokens - msgPromptTokens);
                const msgModelName =
                  msg.modelName?.trim() ||
                  msg.modelInfo?.split(' · ')[0]?.trim() ||
                  activeModelDisplayName;
                const msgModelOrigin =
                  msg.modelOrigin ??
                  (msg.modelName || msg.modelInfo
                    ? resolveModelOrigin({ profileName: msgModelName }, modelIconOverrides)
                    : activeModelOrigin);

                const isUserRightAligned = msg.role === 'user' && chatMessageAlignment === 'right';

                return (
                  <article
                    key={msg.id}
                    data-testid={`chat-message-${msg.id}`}
                    data-user-align={msg.role === 'user' ? chatMessageAlignment : undefined}
                    className="space-y-1.5"
                  >
                    <div
                      className={`flex flex-wrap items-baseline gap-2 ${
                        isUserRightAligned ? 'justify-end' : ''
                      }`}
                    >
                      <span className="text-[13px] font-bold text-[var(--lc-ink)]">{msg.authorName}</span>
                      <span className="text-[12px] text-[var(--lc-mute)]">
                        {formatRelativeTime(msg.createdAt)}
                        {msg.role !== 'assistant' && msg.modelInfo ? ` · ${msg.modelInfo}` : ''}
                        {msg.tokensPerSecond && msg.tokensPerSecond > 0 && (
                          <>
                            {' · '}
                            <span
                              style={{ color: getTpsColorVar(msg.tokensPerSecond) }}
                              className="whitespace-nowrap font-semibold tabular-nums"
                            >
                              {msg.tokensPerSecond.toFixed(1)} tok/s
                            </span>
                          </>
                        )}
                      </span>
                    </div>

                    {msg.role === 'user' ? (() => {
                      const displayPromptText =
                        msg.attachedFiles && msg.attachedFiles.length > 0
                          ? msg.content.replace(/\n\n\[Attached local file[\s\S]*$/, '')
                          : msg.content;
                      const isEditingThis = editingMessageId === msg.id;
                      const commitMessageEdit = () => {
                        if (!onEditUserMessage || isGenerating) return;
                        const trimmed = editingMessageDraft.trim();
                        if (!trimmed) return;
                        setEditingMessageId(null);
                        setEditingMessageDraft('');
                        onEditUserMessage(msg.id, trimmed);
                      };
                      return (
                        <div
                          className={`space-y-1.5 ${
                            isUserRightAligned ? 'flex flex-col items-end' : ''
                          }`}
                        >
                          {isEditingThis ? (
                            <div
                              data-testid={`edit-user-message-box-${msg.id}`}
                              className="w-full max-w-[92%] space-y-2 rounded-[12px] border border-[var(--lc-accent)]/60 bg-[var(--lc-surface)] p-3"
                            >
                              <textarea
                                data-testid={`edit-user-message-input-${msg.id}`}
                                aria-label="Edit message"
                                autoFocus
                                rows={Math.min(8, Math.max(2, editingMessageDraft.split('\n').length))}
                                value={editingMessageDraft}
                                onChange={(e) => setEditingMessageDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    e.preventDefault();
                                    setEditingMessageId(null);
                                    setEditingMessageDraft('');
                                  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                    e.preventDefault();
                                    commitMessageEdit();
                                  }
                                }}
                                className="w-full resize-y bg-transparent text-[length:calc(14.5px*var(--lc-font-scale,1))] leading-relaxed text-[var(--lc-surf-ink)] focus:outline-none"
                              />
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMessageId(null);
                                    setEditingMessageDraft('');
                                  }}
                                  className="rounded-[7px] border border-[var(--lc-surf-line)] px-2.5 py-1 text-[12px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  data-testid={`save-edit-user-message-${msg.id}`}
                                  disabled={isGenerating || !editingMessageDraft.trim()}
                                  onClick={commitMessageEdit}
                                  className="rounded-[7px] bg-[var(--lc-accent)] px-3 py-1 text-[12px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)] disabled:opacity-45"
                                >
                                  Save &amp; Resend
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div
                              data-testid={
                                isUserRightAligned ? `user-bubble-right-${msg.id}` : undefined
                              }
                              className={`space-y-2 text-[length:calc(15px*var(--lc-font-scale,1))] leading-relaxed text-[var(--lc-ink)] ${
                                isUserRightAligned
                                  ? 'max-w-[85%] rounded-[14px] rounded-tr-[4px] border border-[var(--lc-accent)]/30 bg-[var(--lc-accent)]/12 px-4 py-2.5 sm:max-w-[78%]'
                                  : 'border-l-[3px] border-[var(--lc-quote-bar)] py-0.5 pl-4'
                              }`}
                            >
                              {((msg.attachedFiles && msg.attachedFiles.length > 0) ||
                                (msg.attachedImages && msg.attachedImages.length > 0)) && (
                                <UploadPreviewStrip
                                  variant="message"
                                  messageId={msg.id}
                                  files={msg.attachedFiles ?? []}
                                  images={msg.attachedImages ?? []}
                                  onPreviewImage={(img) => setLightboxImage(img)}
                                />
                              )}
                              <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                                <PromptMathText content={displayPromptText} latexEnabled={latexEnabled} />
                              </div>
                            </div>
                          )}

                          <div
                            className={`flex flex-wrap items-center gap-0.5 ${
                              isUserRightAligned ? 'justify-end' : 'pl-3'
                            }`}
                          >
                            <button
                              type="button"
                              data-testid={`copy-user-message-${msg.id}`}
                              aria-label={copiedKey === `user:${msg.id}` ? 'Copied prompt' : 'Copy prompt'}
                              title={copiedKey === `user:${msg.id}` ? 'Copied' : 'Copy prompt'}
                              onClick={(e) => {
                                e.stopPropagation();
                                const promptText = displayPromptText.trim()
                                  ? displayPromptText
                                  : msg.content;
                                void handleCopyText(`user:${msg.id}`, promptText);
                              }}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                            >
                              {copiedKey === `user:${msg.id}` ? (
                                <Check className="h-3.5 w-3.5 text-[var(--lc-success)]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>

                            {onEditUserMessage && !isEditingThis && (
                              <button
                                type="button"
                                data-testid={`edit-user-message-${msg.id}`}
                                aria-label="Edit prompt"
                                disabled={isGenerating}
                                onClick={() => {
                                  setEditingMessageId(msg.id);
                                  setEditingMessageDraft(displayPromptText.trim() ? displayPromptText : msg.content);
                                }}
                                title={
                                  isGenerating
                                    ? 'Wait for the current response to finish before editing'
                                    : 'Edit and resend from here'
                                }
                                className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)] disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {onBranchFromUserMessage && (
                              <button
                                type="button"
                                data-testid={`branch-user-message-${msg.id}`}
                                aria-label="Branch from message"
                                onClick={() => onBranchFromUserMessage(msg.id)}
                                title="Fork into a new session from this message"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                              >
                                <GitBranch className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {onRetryUserMessage && (
                              <button
                                type="button"
                                data-testid={`retry-user-message-${msg.id}`}
                                aria-label="Retry prompt"
                                disabled={isGenerating}
                                onClick={() => onRetryUserMessage(msg.id)}
                                title={
                                  isGenerating
                                    ? 'Wait for the current response to finish before retrying'
                                    : 'Retry this prompt'
                                }
                                className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)] disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })() : (
                      <div className="space-y-3 pt-0.5">
                        {msg.planSteps && msg.planSteps.length > 0 && (
                          <AgentPlanCard
                            messageId={msg.id}
                            steps={msg.planSteps}
                            isStreaming={isMsgStreaming}
                          />
                        )}

                        {(() => {
                          const resolvedActions = resolveAgentActionEntries(
                            msg.actionEntries,
                            msg.toolActivity,
                          );
                          const hasTools = resolvedActions.length > 0;
                          const handleOpenDiff =
                            msg.fileChanges && msg.fileChanges.length > 0 && onOpenDiffReview
                              ? (selectedPath: string) =>
                                  onOpenDiffReview(msg.fileChanges!, selectedPath)
                              : undefined;
                          const toggleExpanded = () =>
                            setExpandedThinkingIds((prev) => ({
                              ...prev,
                              [msg.id]: !prev[msg.id],
                            }));

                          if (mergeToolUseAndThinking && (hasTools || hasThinking)) {
                            return (
                              <MergedToolThinkingBox
                                messageId={msg.id}
                                thinkingContent={msg.thinkingContent ?? ''}
                                thinkingDurationMs={msg.thinkingDurationMs}
                                thinkingStartedAt={msg.thinkingStartedAt ?? msg.createdAt}
                                actionEntries={resolvedActions}
                                workTimeline={msg.workTimeline}
                                isExpanded={isThinkingExpanded}
                                isThinkingActive={isThinkingActive}
                                isStreaming={isMsgStreaming}
                                latexEnabled={latexEnabled}
                                onToggle={toggleExpanded}
                                onOpenProjectFile={onOpenProjectFileByPath}
                                onOpenFileDiff={handleOpenDiff}
                                onOpenWebApp={onOpenWebApp}
                              />
                            );
                          }

                          return (
                            <>
                              {hasTools && (
                                <AgentActionsDropdown
                                  messageId={msg.id}
                                  actionEntries={msg.actionEntries}
                                  legacyToolActivity={msg.toolActivity}
                                  isStreaming={isMsgStreaming}
                                  onOpenProjectFile={onOpenProjectFileByPath}
                                  onOpenFileDiff={handleOpenDiff}
                                  onOpenWebApp={onOpenWebApp}
                                />
                              )}

                              {hasThinking && (
                                <ThinkingProcessBox
                                  messageId={msg.id}
                                  thinkingContent={msg.thinkingContent ?? ''}
                                  thinkingDurationMs={msg.thinkingDurationMs}
                                  thinkingStartedAt={msg.thinkingStartedAt}
                                  isExpanded={isThinkingExpanded}
                                  isThinkingActive={isThinkingActive}
                                  isStreaming={isMsgStreaming}
                                  latexEnabled={latexEnabled}
                                  onToggle={toggleExpanded}
                                />
                              )}
                            </>
                          );
                        })()}

                        {hasVisibleContent || (msg.swarmRuns && msg.swarmRuns.length > 0) ? (
                          msg.isError ? (
                            <div className="rounded-[8px] border border-[var(--lc-danger)]/35 bg-[var(--lc-danger)]/8 px-3.5 py-2.5 text-[13px] leading-relaxed text-[var(--lc-danger)]">
                              <MarkdownMessage content={msg.content} compact latexEnabled={latexEnabled} />
                            </div>
                          ) : msg.swarmRuns && msg.swarmRuns.length > 0 ? (
                            <div className="space-y-3">
                              {splitMessageContentForSwarmRuns(msg.content, msg.swarmRuns).map(
                                (segment) =>
                                  segment.type === 'text' ? (
                                    <MarkdownMessage
                                      key={segment.key}
                                      content={segment.text}
                                      latexEnabled={latexEnabled}
                                    />
                                  ) : (
                                    <SwarmSubagentTrigger
                                      key={segment.key}
                                      messageId={msg.id}
                                      run={segment.run}
                                      isSelected={activeSwarmRunId === segment.run.id}
                                      onOpenRun={onOpenSwarmInspector}
                                    />
                                  ),
                              )}
                            </div>
                          ) : (
                            <MarkdownMessage content={msg.content} latexEnabled={latexEnabled} />
                          )
                        ) : isMsgStreaming ? (
                          mergeToolUseAndThinking &&
                          ((msg.actionEntries?.length ?? 0) > 0 ||
                            (msg.toolActivity?.length ?? 0) > 0 ||
                            hasThinking) ? null : (
                            <InstantWorkingIndicator startedAt={msg.thinkingStartedAt ?? msg.createdAt} />
                          )
                        ) : (
                          <div
                            data-testid="empty-response-notice"
                            className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-3.5 py-2.5 text-[13px] text-[var(--lc-panel-ink2)]"
                          >
                            <span>
                              {msg.stopReason === 'max_tokens'
                                ? hasThinking
                                  ? `Output reply limit (${outputReserveTokens ?? 'current'} tokens) was reached during thinking before visible answer text started.`
                                  : `Output reply limit (${outputReserveTokens ?? 'current'} tokens) was reached before visible answer text completed.`
                                : 'Model finished without returning visible answer text.'}
                            </span>
                            {session.kind !== 'agent' &&
                              msg.stopReason === 'max_tokens' &&
                              !isMsgStreaming &&
                              onContinueMessage && (
                              <button
                                type="button"
                                data-testid={`continue-message-${msg.id}`}
                                onClick={() => onContinueMessage(msg.id)}
                                disabled={isGenerating}
                                className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--lc-accent)]/40 bg-[var(--lc-accent)]/12 px-2.5 py-1 text-[12px] font-medium text-[var(--lc-accent)] hover:bg-[var(--lc-accent)]/20 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <Play className="h-3 w-3" />
                                <span>Continue</span>
                              </button>
                            )}
                          </div>
                        )}

                        {msg.aside && (
                          <div className="border-l-[2px] border-[var(--lc-seg-tpl)] pl-3.5 text-[13px] italic text-[var(--lc-ink2)]">
                            {msg.aside}
                          </div>
                        )}

                        {/* Generated File Artifact Cards */}
                        {msg.generatedFiles && msg.generatedFiles.length > 0 && (
                          <div className="flex flex-col gap-2 pt-1">
                            {msg.generatedFiles.map((file) => {
                              const isPreviewActive = activePreviewFileId === file.id;
                              const extBadge = getFileExtensionBadge(file.filename, file.language);
                              const lines = countLines(file.content);
                              const previewKind = detectArtifactPreviewKind(
                                file.filename,
                                file.language,
                              );
                              const kindMeta = ARTIFACT_KIND_META[previewKind];
                              const inWorkspace = Boolean(
                                workspaceFilenames?.has(file.filename.toLowerCase()),
                              );
                              return (
                                <div
                                  key={file.id}
                                  data-testid={`file-artifact-row-${file.id}`}
                                  className={`flex max-w-[520px] items-stretch overflow-hidden rounded-[10px] border transition-colors ${
                                    isPreviewActive
                                      ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)]/8'
                                      : 'border-[var(--lc-surf-line)] bg-[var(--lc-surface)]'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    data-testid={`file-artifact-card-${file.id}`}
                                    onClick={() => onOpenFilePreview(file)}
                                    className={`group flex min-w-0 flex-1 items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors ${
                                      isPreviewActive
                                        ? 'hover:bg-[var(--lc-accent)]/12'
                                        : 'hover:bg-[var(--lc-surf-hover)]/60'
                                    }`}
                                  >
                                    <div className="flex min-w-0 items-center gap-3">
                                      <div
                                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border ${
                                          isPreviewActive
                                            ? 'border-[var(--lc-accent)]/40 bg-[var(--lc-accent)]/15 text-[var(--lc-accent)]'
                                            : 'border-[var(--lc-surf-line)] bg-[var(--lc-surf-hover)] text-[var(--lc-surf-ink2)] group-hover:text-[var(--lc-surf-ink)]'
                                        }`}
                                      >
                                        <FileTypeIcon
                                          filename={file.filename}
                                          language={file.language}
                                          size={19}
                                        />
                                      </div>
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                          <span className="truncate text-[13.5px] font-semibold text-[var(--lc-surf-ink)]">
                                            {file.title}
                                          </span>
                                          {kindMeta.badge && (
                                            <span
                                              data-testid={`file-artifact-rich-badge-${file.id}`}
                                              className="shrink-0 rounded-[4px] border border-[var(--lc-accent)]/30 bg-[var(--lc-accent)]/10 px-1.5 py-[1px] text-[10px] font-semibold text-[var(--lc-accent)]"
                                            >
                                              {kindMeta.badge}
                                            </span>
                                          )}
                                          {file.isEdited && (
                                            <span
                                              data-testid={`file-artifact-edited-badge-${file.id}`}
                                              className="shrink-0 rounded-[4px] border border-[var(--lc-success)]/35 bg-[var(--lc-success)]/10 px-1.5 py-[1px] text-[10px] font-semibold text-[var(--lc-success)]"
                                            >
                                              Edited
                                            </span>
                                          )}
                                        </div>
                                        <div className="truncate text-[12px] text-[var(--lc-surf-mute)]">
                                          {kindMeta.label} · {extBadge} · {lines}{' '}
                                          {lines === 1 ? 'line' : 'lines'}
                                        </div>
                                      </div>
                                    </div>
                                    <ChevronRight
                                      className={`h-4 w-4 shrink-0 transition-transform ${
                                        isPreviewActive
                                          ? 'text-[var(--lc-accent)]'
                                          : 'text-[var(--lc-surf-mute)] group-hover:translate-x-0.5 group-hover:text-[var(--lc-surf-ink)]'
                                      }`}
                                    />
                                  </button>
                                  {onSaveArtifactToWorkspaceFiles && (
                                    <button
                                      type="button"
                                      data-testid={`save-artifact-to-files-${file.id}`}
                                      onClick={() => onSaveArtifactToWorkspaceFiles(file)}
                                      title={
                                        inWorkspace
                                          ? 'Update copy in Files tab'
                                          : 'Save to persistent Files tab'
                                      }
                                      className={`flex shrink-0 items-center justify-center gap-1.5 border-l px-3.5 text-[12px] font-medium transition-colors ${
                                        isPreviewActive
                                          ? 'border-[var(--lc-accent)]/30'
                                          : 'border-[var(--lc-surf-line)]'
                                      } ${
                                        inWorkspace
                                          ? 'bg-[var(--lc-success)]/10 text-[var(--lc-success)] hover:bg-[var(--lc-success)]/16'
                                          : 'bg-[var(--lc-surf-hover)]/35 text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]'
                                      }`}
                                    >
                                      {inWorkspace ? (
                                        <>
                                          <Check className="h-3.5 w-3.5" />
                                          <span>In Files</span>
                                        </>
                                      ) : (
                                        <>
                                          <BookmarkPlus className="h-3.5 w-3.5" />
                                          <span>Save</span>
                                        </>
                                      )}
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Generated Image Cards */}
                        {msg.generatedImages && msg.generatedImages.length > 0 && (
                          <div className="grid max-w-[520px] grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                            {msg.generatedImages.map((img) => (
                              <div
                                key={img.id}
                                data-testid={`generated-image-card-${img.id}`}
                                className="space-y-1.5"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxImage({
                                      id: img.id,
                                      name: img.filename,
                                      mimeType: 'image/png',
                                      dataUrl: img.url,
                                      width: img.width,
                                      height: img.height,
                                      sizeBytes: img.sizeBytes,
                                    })
                                  }
                                  className="block aspect-square w-full overflow-hidden rounded-[10px] border border-[var(--lc-line-soft)] bg-[var(--lc-surface)] transition-colors hover:border-[var(--lc-accent)]/50"
                                >
                                  <img
                                    src={img.url}
                                    alt={img.prompt}
                                    className="h-full w-full object-cover"
                                  />
                                </button>
                                <div className="space-y-1 text-[11px] text-[var(--lc-mute)]">
                                  <div className="tabular-nums">
                                    {img.width}×{img.height} · {img.steps} steps
                                    {img.generationMs ? ` · ${Math.round(img.generationMs / 1000)}s` : ''}
                                    {img.isEdit ? ' · Edited' : ''}
                                  </div>
                                  <div className="flex items-center gap-0.5">
                                    {onEditGeneratedImage && (
                                      <button
                                        type="button"
                                        aria-label="Edit image"
                                        title="Edit this image in chat"
                                        onClick={() => onEditGeneratedImage(img)}
                                        className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                                      >
                                        <Pencil className="h-3 w-3" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      aria-label="Download image"
                                      title="Download PNG"
                                      onClick={() => {
                                        const a = document.createElement('a');
                                        a.href = img.url;
                                        a.download = img.filename;
                                        document.body.appendChild(a);
                                        a.click();
                                        a.remove();
                                      }}
                                      className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                                    >
                                      <Download className="h-3 w-3" />
                                    </button>
                                    {onRegenerateGeneratedImage && (
                                      <button
                                        type="button"
                                        aria-label="Regenerate with new seed"
                                        title="Regenerate with new seed"
                                        onClick={() => onRegenerateGeneratedImage(img, true)}
                                        className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                                      >
                                        <RotateCw className="h-3 w-3" />
                                      </button>
                                    )}
                                    {projectRootDir && onSaveGeneratedImageToProject && (
                                      <button
                                        type="button"
                                        aria-label="Save to project folder"
                                        title="Save to project folder"
                                        onClick={() => onSaveGeneratedImageToProject(img)}
                                        className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                                      >
                                        <FolderOutput className="h-3 w-3" />
                                      </button>
                                    )}
                                    {onOpenLibraryImages && (
                                      <button
                                        type="button"
                                        aria-label="Open Library Images"
                                        title="View in Library › Images"
                                        onClick={onOpenLibraryImages}
                                        className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                                      >
                                        <Image className="h-3 w-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Completed Response File-Diff Review Bar */}
                        {!isMsgStreaming &&
                          !msg.isError &&
                          msg.fileChanges &&
                          msg.fileChanges.length > 0 &&
                          onOpenDiffReview && (
                            <DiffReviewBar
                              messageId={msg.id}
                              fileChanges={msg.fileChanges}
                              onOpenReview={(selectedPath) =>
                                onOpenDiffReview(msg.fileChanges!, selectedPath)
                              }
                            />
                          )}

                        {/* Message Action Row */}
                        {(hasVisibleContent ||
                          Boolean(msg.generatedFiles && msg.generatedFiles.length > 0) ||
                          Boolean(msg.generatedImages && msg.generatedImages.length > 0)) &&
                          !msg.isError &&
                          !isMsgStreaming && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {(msgModelName || msgTotalTokens > 0) && (
                              <span className="inline-flex flex-wrap items-center gap-1.5 pr-1 text-[12px] text-[var(--lc-mute)]">
                                {msgModelName && (
                                  <span
                                    data-testid={`message-model-attribution-${msg.id}`}
                                    className="inline-flex items-center gap-1.5"
                                  >
                                    <span>by</span>
                                    <ModelOriginIcon origin={msgModelOrigin} size={13} />
                                    <span className="font-medium text-[var(--lc-ink2)]">
                                      {msgModelName}
                                    </span>
                                  </span>
                                )}
                                {msgTotalTokens > 0 && (
                                  <span
                                    data-testid={`message-turn-tokens-${msg.id}`}
                                    title={
                                      msgPromptTokens > 0 && msgCompletionTokens > 0
                                        ? `Last pass prompt: ${formatNumber(msgPromptTokens)} + total output: ${formatNumber(msgCompletionTokens)} tokens (lifetime usage sums all intermediate tool passes)`
                                        : msgPromptTokens > 0
                                          ? `Last pass prompt: ${formatNumber(msgPromptTokens)} tokens`
                                          : `Total output: ${formatNumber(msgCompletionTokens)} tokens`
                                    }
                                    className="tabular-nums"
                                  >
                                    {msgModelName ? '· ' : ''}
                                    {formatNumber(msgTotalTokens)}{' '}
                                    {msgTotalTokens === 1 ? 'token' : 'tokens'}
                                  </span>
                                )}
                              </span>
                            )}

                            <button
                              type="button"
                              data-testid={`copy-assistant-message-${msg.id}`}
                              aria-label={copiedKey === `assistant:${msg.id}` ? 'Copied response' : 'Copy response'}
                              title={copiedKey === `assistant:${msg.id}` ? 'Copied' : 'Copy response'}
                              onClick={(e) => {
                                e.stopPropagation();
                                const assistantCopyText = hasVisibleContent
                                  ? msg.content
                                  : (msg.generatedFiles ?? [])
                                      .map((f) => f.content)
                                      .filter((c) => c.length > 0)
                                      .join('\n\n');
                                void handleCopyText(`assistant:${msg.id}`, assistantCopyText);
                              }}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                            >
                              {copiedKey === `assistant:${msg.id}` ? (
                                <Check className="h-3.5 w-3.5 text-[var(--lc-success)]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>

                            {session.kind !== 'agent' &&
                              msg.stopReason === 'max_tokens' &&
                              !isMsgStreaming &&
                              onContinueMessage && (
                              <button
                                type="button"
                                data-testid={`continue-message-${msg.id}`}
                                onClick={() => onContinueMessage(msg.id)}
                                disabled={isGenerating}
                                className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--lc-accent)]/35 bg-[var(--lc-accent)]/10 px-2 py-1 text-[12px] font-medium text-[var(--lc-accent)] hover:bg-[var(--lc-accent)]/18 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <Play className="h-3 w-3" />
                                <span>Continue</span>
                              </button>
                            )}

                            <button
                              type="button"
                              data-testid={`save-note-assistant-message-${msg.id}`}
                              aria-label={savedNoteMsgId === msg.id ? 'Saved to Memory' : 'Save as note'}
                              title={savedNoteMsgId === msg.id ? 'Saved to Memory' : 'Save as note'}
                              onClick={() => {
                                onSaveAsNote(msg.content, msg.id);
                                setSavedNoteMsgId(msg.id);
                                setTimeout(() => setSavedNoteMsgId(null), 1800);
                              }}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                            >
                              {savedNoteMsgId === msg.id ? (
                                <Check className="h-3.5 w-3.5 text-[var(--lc-success)]" />
                              ) : (
                                <NotebookPen className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Bottom / Centered Composer Card */}
      <div
        key={isEmptySession ? `empty-composer-${mode}-${session.id}` : 'bottom-composer'}
        data-testid={isEmptySession ? 'centered-composer-slot' : 'bottom-composer-slot'}
        className={
          isEmptySession
            ? `lowcon-start-rise mb-auto shrink-0 pt-1 pb-8 ${widthLayout.outerPad}`
            : `shrink-0 pb-4 pt-2 ${widthLayout.outerPad}`
        }
      >
        {pendingToolApproval && onResolveToolApproval && (
          <div
            data-testid="tool-approval-banner"
            className={`mx-auto mb-2.5 w-full ${widthLayout.innerMax} rounded-[10px] border border-[var(--lc-warn)]/45 bg-[var(--lc-surface)] p-3.5 text-[var(--lc-surf-ink)] shadow-sm`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] font-semibold text-[var(--lc-surf-ink)]">
                {pendingToolApproval.kind === 'run_check' ? (
                  <Terminal className="h-4 w-4 shrink-0 text-[var(--lc-warn)]" />
                ) : pendingToolApproval.kind === 'preview_webapp' ? (
                  <Globe className="h-4 w-4 shrink-0 text-[var(--lc-accent)]" />
                ) : pendingToolApproval.kind === 'mcp_tool' ? (
                  <Plug className="h-4 w-4 shrink-0 text-[var(--lc-warn)]" />
                ) : pendingToolApproval.kind === 'delete_project_file' ||
                  pendingToolApproval.kind === 'delete_directory' ||
                  pendingToolApproval.kind === 'delete_file' ? (
                  <Trash2 className="h-4 w-4 shrink-0 text-[var(--lc-danger)]" />
                ) : pendingToolApproval.kind === 'create_directory' ||
                  pendingToolApproval.kind === 'move_project_file' ||
                  pendingToolApproval.kind === 'copy_project_file' ||
                  pendingToolApproval.kind === 'revert_project_changes' ? (
                  <FolderPlus className="h-4 w-4 shrink-0 text-[var(--lc-warn)]" />
                ) : (
                  <FilePenLine className="h-4 w-4 shrink-0 text-[var(--lc-warn)]" />
                )}
                <span>{pendingToolApproval.summary}</span>
                {pendingToolApproval.changeSummary && (
                  <span className="rounded-[4px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--lc-panel-ink2)]">
                    {pendingToolApproval.changeSummary}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  data-testid="deny-tool-action"
                  onClick={() => onResolveToolApproval('deny')}
                  className="rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-danger)]"
                >
                  Deny
                </button>
                <button
                  type="button"
                  data-testid="approve-tool-action"
                  onClick={() => onResolveToolApproval('allow')}
                  className="rounded-[6px] bg-[var(--lc-accent)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                >
                  Allow
                </button>
              </div>
            </div>

            <div className="mt-2 rounded-[6px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--lc-panel-ink)] break-all">
              {pendingToolApproval.targetLabel}
            </div>
            {pendingToolApproval.diffPreview ? (
              <pre
                data-testid="tool-approval-diff-preview"
                className="mt-2 max-h-44 overflow-x-auto overflow-y-auto rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)] px-2.5 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap"
              >
                {pendingToolApproval.diffPreview.split('\n').map((line, i) => {
                  const cls =
                    line.startsWith('+') && !line.startsWith('+++')
                      ? 'text-[var(--lc-success)]'
                      : line.startsWith('-') && !line.startsWith('---')
                        ? 'text-[var(--lc-danger)]'
                        : line.startsWith('@@')
                          ? 'text-[var(--lc-accent)] font-semibold'
                          : 'text-[var(--lc-ink2)]';
                  return (
                    <div key={i} className={cls}>
                      {line || ' '}
                    </div>
                  );
                })}
              </pre>
            ) : (
              pendingToolApproval.detailPreview && (
                <pre className="mt-2 max-h-32 overflow-y-auto rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)] px-2.5 py-2 font-mono text-[11.5px] whitespace-pre-wrap text-[var(--lc-ink2)]">
                  {pendingToolApproval.detailPreview}
                </pre>
              )
            )}
          </div>
        )}

        {queuedRequest && (() => {
          const queuedFiles =
            queuedRequest.attachedFiles ??
            (queuedRequest.attachedFile ? [queuedRequest.attachedFile] : []);
          const queuedLabel =
            queuedRequest.rawInput ||
            (queuedFiles.length > 0 ? queuedFiles.map((f) => f.name).join(', ') : '') ||
            (queuedRequest.attachedImages?.length
              ? `${queuedRequest.attachedImages.length} image(s)`
              : '');
          return (
            <div
              data-testid="queued-request-banner"
              className={`relative z-20 mx-auto mb-2 w-full ${widthLayout.innerMax} rounded-[14px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-4 py-2.5 text-[var(--lc-surf-ink)] shadow-sm`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="shrink-0 text-[12.5px] font-semibold text-[var(--lc-surf-ink)]">
                    Queued Messages
                  </span>
                  <span
                    data-testid="queued-messages-count"
                    className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--lc-surf-hover)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--lc-surf-ink2)]"
                  >
                    1
                  </span>
                  <span className="min-w-0 truncate text-[12px] text-[var(--lc-surf-mute)]">
                    {isGenerating ? 'Waiting for current response...' : 'Paused'}
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="queued-messages-toggle"
                  onClick={() => setIsQueueCollapsed((prev) => !prev)}
                  aria-expanded={!isQueueCollapsed}
                  aria-label={
                    isQueueCollapsed ? 'Expand queued messages' : 'Collapse queued messages'
                  }
                  title={isQueueCollapsed ? 'Expand' : 'Collapse'}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-150 ${
                      isQueueCollapsed ? '-rotate-90' : ''
                    }`}
                  />
                </button>
              </div>
              {!isQueueCollapsed && (
                <div className="mt-1.5 flex items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="min-w-0 truncate text-[13px] font-medium text-[var(--lc-surf-ink)]">
                      {queuedLabel}
                    </span>
                    {queuedFiles.length > 0 && queuedRequest.rawInput && (
                      <span className="shrink-0 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-panel)] px-1.5 py-0.5 text-[10.5px] text-[var(--lc-surf-ink2)]">
                        {queuedFiles.length === 1
                          ? `+${queuedFiles[0].name}`
                          : `+${queuedFiles.length} files`}
                      </span>
                    )}
                    {queuedRequest.attachedImages && queuedRequest.attachedImages.length > 0 && (
                      <span className="shrink-0 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-panel)] px-1.5 py-0.5 text-[10.5px] text-[var(--lc-surf-ink2)]">
                        +{queuedRequest.attachedImages.length} image
                        {queuedRequest.attachedImages.length === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {onSendQueuedNow && (
                      <button
                        type="button"
                        data-testid="send-queued-now"
                        onClick={onSendQueuedNow}
                        disabled={isGenerating}
                        title={
                          isGenerating ? 'Wait for current response to finish' : 'Send now'
                        }
                        aria-label="Send queued message now"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--lc-surf-mute)]"
                      >
                        <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    )}
                    {onEditQueuedRequest && (
                      <button
                        type="button"
                        data-testid="edit-queued-request"
                        onClick={() => {
                          onEditQueuedRequest();
                          requestAnimationFrame(() => composerInputRef.current?.focus());
                        }}
                        title="Edit queued message"
                        aria-label="Edit queued message"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
                      >
                        <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    )}
                    {onCancelQueuedRequest && (
                      <button
                        type="button"
                        data-testid="cancel-queued-request"
                        onClick={onCancelQueuedRequest}
                        title="Delete queued message"
                        aria-label="Delete queued message"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        <div
          data-testid="chat-composer-card"
          onPaste={handleComposerPaste}
          onDragOver={(e) => {
            const hasFiles =
              e.dataTransfer?.types?.includes('Files') ||
              (e.dataTransfer?.items && e.dataTransfer.items.length > 0);
            if (hasFiles) {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              setIsComposerDragOver(true);
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setIsComposerDragOver(false);
            }
          }}
          onDrop={handleComposerDrop}
          className={`relative z-20 mx-auto w-full ${widthLayout.innerMax} border bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] transition-colors focus-within:border-[var(--lc-accent)] ${
            compressedChatBar && mode === 'agent' ? 'shadow-md' : 'shadow-sm'
          } ${
            isCompressedInline && !hasComposerTopContent
              ? 'rounded-full px-2.5 py-1.5'
              : compressedChatBar
                ? 'rounded-[20px] px-4 py-3'
                : 'rounded-[16px] px-4 py-3'
          } ${
            isComposerDragOver ? 'border-[var(--lc-accent)] ring-2 ring-[var(--lc-accent)]/20' : 'border-[var(--lc-surf-line)]'
          }`}
        >
          <UploadPreviewStrip
            variant="composer"
            files={resolvedAttachedFiles}
            images={attachedImages}
            onRemoveFile={(filename) =>
              applyAttachedFilesUpdate((prev) => prev.filter((item) => item.name !== filename))
            }
            onClearAllFiles={() => applyAttachedFilesUpdate(() => [])}
            onRemoveImage={(imageId) =>
              onAttachImages?.((prev) => prev.filter((item) => item.id !== imageId))
            }
            onPreviewImage={(img) => setLightboxImage(img)}
          />

          {fileError && (
            <div className="mb-2 text-[12px] text-[var(--lc-danger)]" role="alert">
              {fileError}
            </div>
          )}

          {voiceError && (
            <div
              role="alert"
              data-testid="voice-dictation-error"
              className="mb-2 flex items-center justify-between gap-2 rounded-[7px] border border-[var(--lc-danger)]/30 bg-[var(--lc-danger)]/8 px-2.5 py-1.5 text-[12px] text-[var(--lc-danger)]"
            >
              <span className="min-w-0 flex-1">{voiceError}</span>
              <div className="flex shrink-0 items-center gap-1.5">
                {onOpenInferenceSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setVoiceError(null);
                      onOpenInferenceSettings();
                    }}
                    className="rounded px-1.5 py-0.5 text-[11px] font-medium underline underline-offset-2 opacity-90 hover:opacity-100"
                  >
                    Voice Settings
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Dismiss voice dictation notice"
                  onClick={() => setVoiceError(null)}
                  className="shrink-0 rounded p-0.5 opacity-75 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          <div
            className={
              isCompressedInline
                ? 'flex flex-row items-center gap-1.5'
                : isCompressedStacked
                  ? 'flex flex-col gap-2'
                  : ''
            }
          >
            <label className="sr-only" htmlFor="chat-composer-input">
              Message local model
            </label>
            <textarea
              ref={composerInputRef}
              id="chat-composer-input"
              value={composerText}
              onChange={(e) => onComposerTextChange(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={compressedChatBar ? 1 : 2}
              placeholder={
                isVoiceListening
                  ? 'Listening... speak and your words will appear here'
                  : isCompressedInline
                    ? mode === 'agent'
                      ? 'Describe a task...'
                      : 'Ask anything...'
                    : mode === 'agent'
                      ? 'Describe a coding task, refactor, bug investigation, or paste/drop files...'
                      : 'Message local model (or paste/drop files & images). Nothing leaves this device.'
              }
              className={`max-h-[240px] resize-none border-0 bg-transparent text-[length:calc(14.5px*var(--lc-font-scale,1))] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:outline-none ${
                isCompressedInline
                  ? 'order-2 min-h-[24px] min-w-0 flex-1 overflow-hidden py-0.5 leading-[1.45] placeholder:truncate'
                  : isCompressedStacked
                    ? 'order-first min-h-[24px] w-full leading-relaxed'
                    : 'min-h-[48px] w-full leading-relaxed'
              }`}
            />

            <div
              className={
                isCompressedInline
                  ? 'contents'
                  : `relative ${compressedChatBar ? 'order-2' : 'mt-2'} flex min-h-[36px] flex-nowrap items-center justify-between gap-2`
              }
            >
              <div
                className={
                  isCompressedInline
                    ? 'contents'
                    : `flex min-w-0 flex-1 flex-nowrap items-center gap-1 transition-opacity duration-150 ${
                        isVoiceListening || isVoiceTranscribing
                          ? 'pointer-events-none opacity-0'
                          : 'opacity-100'
                      }`
                }
                aria-hidden={isVoiceListening || isVoiceTranscribing ? true : undefined}
              >
                <div className={isCompressedInline ? 'order-1 flex shrink-0 items-center gap-1' : 'flex shrink-0 items-center gap-1'}>
                  <input
                    ref={fileInputRef}
                    data-testid="chat-file-upload-input"
                    type="file"
                    multiple
                    accept={CHAT_COMPOSER_UPLOAD_ACCEPT}
                    onChange={(e) => void handleFileChange(e)}
                    className="hidden"
                  />
                  <ComposerAddMenu
                    sections={composerAddMenuSections}
                    placement={isEmptySession ? 'below' : 'above'}
                    triggerTestId="attach-file-button"
                    menuTestId="composer-add-menu"
                    ariaLabel="Add files and tools"
                  />
                </div>

                {/* Model & Effort Popover Selector */}
                <div
                  ref={modelMenuRef}
                  className={`relative min-w-0 ${isCompressedInline ? 'order-3 shrink-0' : ''}`}
                >
                <button
                  type="button"
                  data-testid="composer-model-effort-trigger"
                  aria-expanded={showModelEffortMenu}
                  title={`${activeModelDisplayName} · ${activeEffortLabel}`}
                  onClick={() => setShowModelEffortMenu((prev) => !prev)}
                  className={`inline-flex max-w-full items-center gap-1.5 overflow-hidden rounded-[8px] py-1 font-medium text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)] ${
                    isCompressedInline ? 'px-1.5 text-[12px]' : 'px-2 text-[12.5px]'
                  }`}
                >
                  <ModelOriginIcon origin={activeModelOrigin} size={14} />
                  <span
                    className={`min-w-0 truncate ${
                      isCompressedInline
                        ? 'max-w-[96px] sm:max-w-[125px]'
                        : 'max-w-[140px] sm:max-w-[200px]'
                    }`}
                  >
                    {activeModelDisplayName}
                  </span>
                  <span className="shrink-0 text-[var(--lc-surf-mute)]">{activeEffortLabel}</span>
                  <ChevronDown
                    className={`h-3 w-3 shrink-0 text-[var(--lc-surf-mute)] transition-transform duration-150 ${
                      showModelEffortMenu && !isEmptySession ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {showModelEffortMenu && (
                  <div
                    role="dialog"
                    aria-label="Thinking effort and model selector"
                    data-testid="composer-model-effort-menu"
                    className={`lowcon-overlay-panel absolute z-50 ${
                      isEmptySession ? 'top-full mt-2' : 'bottom-full mb-2'
                    } ${compressedChatBar ? 'right-[-72px]' : 'left-0'}`}
                  >
                    {modelMenuView === 'slider' ? (
                      <div
                        data-testid="effort-slider-card"
                        className="w-[216px] rounded-[14px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-2.5 text-[var(--lc-surf-ink)] shadow-xl"
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <button
                            type="button"
                            onClick={() => onChangeEffortLevel('low')}
                            title="Low / fast effort"
                            aria-label="Set effort to Low"
                            aria-pressed={effortLevel === 'low'}
                            className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-[var(--lc-surf-hover)] ${
                              effortLevel === 'low'
                                ? 'text-white'
                                : 'text-[var(--lc-surf-mute)] hover:text-[var(--lc-surf-ink)]'
                            }`}
                          >
                            <Zap
                              className={`h-3.5 w-3.5 ${
                                effortLevel === 'low' ? 'fill-white text-white' : ''
                              }`}
                            />
                          </button>

                          <div className="flex min-w-0 flex-1 flex-col items-center text-center">
                            <span
                              data-testid="effort-slider-label"
                              className="text-[13px] font-semibold leading-tight text-[var(--lc-accent)]"
                            >
                              {activeEffortLabel}
                            </span>
                            <button
                              type="button"
                              data-testid="effort-slider-model-switch"
                              onClick={() => setModelMenuView('models')}
                              title="Switch model"
                              className="mt-0.5 inline-flex max-w-[144px] items-center justify-center gap-0.5 rounded-[5px] px-1 py-[1px] text-[11.5px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
                            >
                              <span className="truncate">{activeModelDisplayName}</span>
                              <ChevronRight className="h-3 w-3 shrink-0 opacity-75" />
                            </button>
                          </div>

                          <button
                            type="button"
                            data-testid="effort-slider-reset"
                            onClick={() => onChangeEffortLevel('medium')}
                            title="Reset effort to Medium"
                            aria-label="Reset effort to Medium"
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div
                          ref={effortTrackRef}
                          role="slider"
                          tabIndex={0}
                          data-testid="effort-slider-track"
                          aria-label="Thinking effort"
                          aria-valuemin={0}
                          aria-valuemax={EFFORT_OPTIONS.length - 1}
                          aria-valuenow={activeEffortIdx}
                          aria-valuetext={activeEffortLabel}
                          onKeyDown={handleEffortSliderKeyDown}
                          onPointerDown={(e) => {
                            e.currentTarget.setPointerCapture(e.pointerId);
                            setIsDraggingEffort(true);
                            setEffortFromClientX(e.clientX);
                          }}
                          onPointerMove={(e) => {
                            if (isDraggingEffort) {
                              setEffortFromClientX(e.clientX);
                            }
                          }}
                          onPointerUp={(e) => {
                            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                              e.currentTarget.releasePointerCapture(e.pointerId);
                            }
                            setIsDraggingEffort(false);
                          }}
                          onPointerCancel={() => setIsDraggingEffort(false)}
                          className="relative mt-2 h-[26px] w-full cursor-pointer touch-none select-none rounded-full bg-[var(--lc-surf-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)]/60"
                        >
                          <div
                            aria-hidden="true"
                            style={{
                              width: `calc(26px + (100% - 26px) * ${activeEffortRatio})`,
                            }}
                            className={`pointer-events-none absolute inset-y-0 left-0 rounded-full bg-[var(--lc-accent)] ${
                              isDraggingEffort ? '' : 'transition-[width] duration-150 ease-out'
                            }`}
                          />

                          {EFFORT_OPTIONS.map((opt, idx) => {
                            const stopRatio =
                              EFFORT_OPTIONS.length > 1
                                ? idx / (EFFORT_OPTIONS.length - 1)
                                : 0;
                            const isPast = idx < activeEffortIdx;
                            const isCurrent = idx === activeEffortIdx;
                            return (
                              <span
                                key={opt.id}
                                data-testid={`effort-slider-dot-${opt.id}`}
                                aria-hidden="true"
                                style={{
                                  left: `calc(13px + (100% - 26px) * ${stopRatio})`,
                                }}
                                className={`pointer-events-none absolute top-1/2 z-10 h-[3px] w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-colors ${
                                  isCurrent
                                    ? 'opacity-0'
                                    : isPast
                                      ? 'bg-[var(--lc-accent-contrast)]/75'
                                      : 'bg-[var(--lc-surf-mute)]/55'
                                }`}
                              />
                            );
                          })}

                          <div
                            aria-hidden="true"
                            style={{
                              left: `calc(13px + (100% - 26px) * ${activeEffortRatio})`,
                            }}
                            className={`pointer-events-none absolute top-1/2 z-20 h-[20px] w-[20px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-sm ring-1 ring-black/10 ${
                              isDraggingEffort ? '' : 'transition-[left] duration-150 ease-out'
                            }`}
                          />
                        </div>
                      </div>
                    ) : (
                      <div
                        data-testid="composer-model-list-card"
                        className="w-[min(276px,calc(100vw-3rem))] rounded-[16px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-1.5 text-[var(--lc-surf-ink)] shadow-xl"
                      >
                        <div className="flex items-center justify-between gap-2 px-1.5 py-1 text-[11px] font-semibold text-[var(--lc-surf-mute)]">
                          <button
                            type="button"
                            data-testid="model-list-back-button"
                            onClick={() => setModelMenuView('slider')}
                            className="inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[11.5px] font-semibold text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" />
                            <span>{sortedLmModels.length > 0 ? `${activeProviderMeta.name} LLMs` : 'Select model'}</span>
                          </button>
                          {(() => {
                            const visiblePinnedCount = sortedLmModels.filter((id) =>
                              pinnedModelSet.has(id),
                            ).length;
                            if (modelSortOrder === 'default' && visiblePinnedCount === 0) {
                              return null;
                            }
                            return (
                              <span className="truncate pr-1 text-[10.5px] font-medium text-[var(--lc-surf-mute)]">
                                {visiblePinnedCount > 0 ? `${visiblePinnedCount} pinned` : ''}
                                {visiblePinnedCount > 0 && modelSortOrder !== 'default' ? ' · ' : ''}
                                {modelSortOrder !== 'default' && activeSortMeta ? activeSortMeta.label : ''}
                              </span>
                            );
                          })()}
                        </div>
                        <div
                          ref={modelListScrollRef}
                          className="mt-0.5 max-h-64 space-y-0.5 overflow-y-auto"
                        >
                          {sortedLmModels.length > 0 ? (
                            sortedLmModels.map((lmName) => {
                              const isSelected =
                                !isInProcessTestProfile(activeModel) &&
                                effectiveLmModel === lmName;
                              const isPinned = pinnedModelSet.has(lmName);
                              const cleanLabel = resolveModelDisplayName(lmName, modelDisplayAliases);
                              const sizeB = parseModelParameterCountBillions({ modelId: lmName });
                              const lmOrigin = resolveModelOrigin(
                                {
                                  modelId: lmName,
                                  backendType: activeModel?.backendType ?? 'lm_studio',
                                },
                                modelIconOverrides,
                              );
                              return (
                                <div
                                  key={lmName}
                                  data-testid={`model-menu-row-${lmName}`}
                                  className={`group flex items-center gap-1 rounded-[8px] pr-1.5 transition-colors ${
                                    isSelected
                                      ? 'bg-[var(--lc-surf-hover)] text-[var(--lc-surf-ink)]'
                                      : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]/75 hover:text-[var(--lc-surf-ink)]'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    title={lmName}
                                    onClick={() => {
                                      onSelectLmModel(lmName);
                                      setModelMenuView('slider');
                                    }}
                                    className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-[7px] px-2 py-1.5 text-left text-[12.5px]"
                                  >
                                    <span className="flex min-w-0 flex-1 items-center gap-2">
                                      <ModelOriginIcon origin={lmOrigin} size={14} />
                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-1.5">
                                          <span
                                            className={`truncate ${
                                              isSelected ? 'font-semibold text-[var(--lc-surf-ink)]' : 'font-medium'
                                            }`}
                                          >
                                            {cleanLabel}
                                          </span>
                                          {sizeB !== null && (
                                            <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[var(--lc-surf-mute)]">
                                              {sizeB}B
                                            </span>
                                          )}
                                        </div>
                                        {cleanLabel !== lmName && (
                                          <div className="truncate font-mono text-[10px] text-[var(--lc-surf-mute)]">
                                            {lmName}
                                          </div>
                                        )}
                                      </div>
                                    </span>
                                  </button>
                                  {renderModelPinButton(lmName, cleanLabel, isPinned)}
                                  {isSelected && (
                                    <Check className="h-3.5 w-3.5 shrink-0 text-[var(--lc-accent)]" />
                                  )}
                                </div>
                              );
                            })
                          ) : (
                            <div
                              data-testid="no-llms-servers-note"
                              className="px-2.5 py-2 text-[12px] leading-relaxed text-[var(--lc-surf-mute)]"
                            >
                              No LLMs connected or scanned.{' '}
                              {onOpenModelsTab ? (
                                <button
                                  type="button"
                                  data-testid="open-servers-tab-button"
                                  onClick={() => {
                                    setShowModelEffortMenu(false);
                                    onOpenModelsTab();
                                  }}
                                  className="font-semibold text-[var(--lc-accent)] underline underline-offset-2 hover:opacity-85"
                                >
                                  Open Servers tab
                                </button>
                              ) : (
                                <span>
                                  Open the <strong className="text-[var(--lc-surf-ink)]">Servers</strong> tab to connect or scan models.
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {!compressedChatBar && (
                <button
                  type="button"
                  data-testid="composer-memory-toggle"
                  onClick={() => onToggleMemoryRetrieval(!memoryRetrievalEnabled)}
                  aria-pressed={memoryRetrievalEnabled}
                  title={
                    memoryRetrievalEnabled
                      ? 'Memory active — click to turn off'
                      : 'Memory off — click to turn on'
                  }
                  className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[12.5px] font-medium transition-colors hover:bg-[var(--lc-surf-hover)] ${
                    memoryRetrievalEnabled
                      ? 'text-[var(--lc-accent)]'
                      : 'text-[var(--lc-surf-mute)] hover:text-[var(--lc-surf-ink)]'
                  }`}
                >
                  <Brain className="block h-[14px] w-[14px] shrink-0 -translate-y-[1px]" />
                  <span className="leading-[1]">Memory</span>
                </button>
              )}

              {codeRunnerEnabled && (
                <button
                  type="button"
                  data-testid="composer-code-runner-active-toggle"
                  onClick={() => onToggleCodeRunner?.(false)}
                  aria-pressed={true}
                  aria-label="Code runner active"
                  title="Code & data runner active (run_code + query_table) — click to turn off"
                  className={`inline-flex h-7 items-center gap-1.5 rounded-[6px] text-[12.5px] font-medium text-[var(--lc-accent)] transition-colors hover:bg-[var(--lc-surf-hover)] ${
                    isCompressedInline ? 'order-1 w-7 shrink-0 justify-center rounded-full' : 'px-2'
                  }`}
                >
                  <Terminal className="block h-[14px] w-[14px] shrink-0 -translate-y-[1px]" />
                  {!isCompressedInline && <span className="leading-[1]">Code</span>}
                </button>
              )}
            </div>

            <div
              className={`flex shrink-0 items-center ${isCompressedInline ? 'order-4 gap-1' : 'gap-2'} transition-opacity duration-150 ${
                isVoiceListening || isVoiceTranscribing
                  ? 'pointer-events-none opacity-0'
                  : 'opacity-100'
              }`}
              aria-hidden={isVoiceListening || isVoiceTranscribing ? true : undefined}
            >
              {!compressedChatBar && (
              <div ref={permissionMenuRef} className="relative">
                <button
                  type="button"
                  data-testid="local-permissions-trigger"
                  onClick={() => {
                    setShowPermissionMenu((v) => !v);
                    setShowModelEffortMenu(false);
                  }}
                  aria-expanded={showPermissionMenu}
                  title={`Local Permissions: ${activePermissionMeta.label}`}
                  className={`inline-flex items-center gap-1.5 rounded-[7px] px-2.5 py-1.5 text-[12.5px] font-medium transition-colors hover:bg-[var(--lc-surf-hover)] ${
                    localPermissionMode === 'turbo'
                      ? 'text-[var(--lc-warn)]'
                      : localPermissionMode === 'auto'
                        ? 'text-[var(--lc-accent)]'
                        : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                  }`}
                >
                  {renderPermissionModeIcon(localPermissionMode, 'h-3.5 w-3.5 shrink-0')}
                  <span>{activePermissionMeta.label}</span>
                  <ChevronDown className="h-3 w-3 opacity-70" />
                </button>

                {showPermissionMenu && (
                  <div
                    data-testid="local-permissions-menu"
                    className="absolute right-0 bottom-full z-30 mb-2 w-[310px] rounded-[12px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-1.5 text-[var(--lc-surf-ink)] shadow-xl"
                  >
                    <div className="px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--lc-surf-mute)]">
                      Local Permissions
                    </div>
                    <div className="space-y-0.5">
                      {PERMISSION_MODE_OPTIONS.map((opt) => {
                        const isSelected = localPermissionMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            data-testid={`permission-option-${opt.id}`}
                            onClick={() => {
                              onChangeLocalPermissionMode?.(opt.id);
                              setShowPermissionMenu(false);
                            }}
                            className={`flex w-full items-center justify-between gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors ${
                              isSelected
                                ? 'bg-[var(--lc-surf-hover)] text-[var(--lc-surf-ink)]'
                                : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]/70 hover:text-[var(--lc-surf-ink)]'
                            }`}
                          >
                            <div className="flex min-w-0 items-start gap-2.5">
                              <span className="mt-0.5 text-[var(--lc-surf-ink2)]">
                                {renderPermissionModeIcon(opt.id, 'h-4 w-4 shrink-0')}
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[13px] font-semibold text-[var(--lc-surf-ink)]">
                                    {opt.label}
                                  </span>
                                  {opt.isDefaultBadge && (
                                    <span className="rounded-full border border-[var(--lc-surf-line)] bg-[var(--lc-bg)]/50 px-1.5 py-[1px] text-[10px] font-medium text-[var(--lc-surf-mute)]">
                                      Default
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 text-[11.5px] leading-snug text-[var(--lc-surf-mute)]">
                                  {opt.description}
                                </div>
                              </div>
                            </div>
                            {isSelected && (
                              <Check className="h-4 w-4 shrink-0 text-[var(--lc-surf-ink)]" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
              )}

              <button
                type="button"
                data-testid={isVoiceListening || isVoiceTranscribing ? undefined : 'voice-dictation-button'}
                tabIndex={isVoiceListening || isVoiceTranscribing ? -1 : undefined}
                onClick={() => void handleToggleVoiceDictation()}
                aria-pressed={false}
                aria-label="Start live voice dictation"
                title={
                  isVoiceSupported
                    ? `Live voice dictation (${effectiveVoiceStrategy.engineLabel}${
                        voiceEngineStatus?.hasWhisper && voiceEngineStatus.selectedModelLabel
                          ? ` · ${voiceEngineStatus.selectedModelLabel}`
                          : ''
                      })`
                    : 'Microphone access unavailable in this browser'
                }
                className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)]/60 ${
                  isVoiceSupported
                    ? 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]'
                    : 'text-[var(--lc-surf-mute)] opacity-60 hover:opacity-100'
                }`}
              >
                {isVoiceSupported ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              </button>

              {isGenerating ? (
                <button
                  type="button"
                  data-testid={isVoiceListening || isVoiceTranscribing ? undefined : 'composer-stop-button'}
                  tabIndex={isVoiceListening || isVoiceTranscribing ? -1 : undefined}
                  onClick={onStopGeneration}
                  aria-label="Stop generating"
                  title="Stop generating"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--lc-danger)] text-[var(--lc-danger-contrast)] transition-opacity hover:opacity-90"
                >
                  <Square className="h-3 w-3 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  data-testid={isVoiceListening || isVoiceTranscribing ? undefined : 'composer-send-button'}
                  tabIndex={isVoiceListening || isVoiceTranscribing ? -1 : undefined}
                  onClick={handleTriggerSend}
                  aria-label="Send message"
                  title="Send message"
                  disabled={
                    !composerText.trim() &&
                    resolvedAttachedFiles.length === 0 &&
                    attachedImages.length === 0
                  }
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--lc-accent)] text-[var(--lc-accent-contrast)] transition-colors hover:bg-[var(--lc-accent-hover)] disabled:cursor-not-allowed disabled:bg-[var(--lc-surf-hover)] disabled:text-[var(--lc-surf-mute)] disabled:opacity-70"
                >
                  <ArrowUp className="h-4 w-4" strokeWidth={2.25} aria-hidden="true" />
                </button>
              )}
            </div>

            {(isVoiceListening || isVoiceTranscribing) && (
              <div
                role="status"
                aria-live="polite"
                data-testid="voice-dictation-waveform-strip"
                className="lowcon-voice-expand-left absolute inset-0 z-10 flex items-center gap-3 bg-[var(--lc-surface)]"
              >
                <button
                  type="button"
                  data-testid="voice-dictation-cancel"
                  onClick={() => void cancelVoiceDictation(true)}
                  aria-label="Cancel voice recording"
                  title="Cancel dictation and restore previous text"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--lc-surf-line)]/85 bg-[var(--lc-surf-hover)]/45 text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)]/60"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>

                <div
                  data-testid="voice-waveform"
                  aria-label={isVoiceTranscribing ? 'Transcribing audio' : 'Live microphone waveform'}
                  className={`flex h-8 min-w-0 flex-1 items-center justify-between gap-[2px] overflow-hidden px-1 [mask-image:linear-gradient(to_right,transparent,black_20px,black_calc(100%-16px),transparent)] ${
                    isVoiceTranscribing ? 'opacity-55 animate-pulse' : ''
                  }`}
                >
                  {voiceWaveformBars.map((level, idx) => {
                    const clamped = Math.max(0, Math.min(1, level));
                    const isQuiet = clamped <= 0.04;
                    const heightPx = isQuiet ? 2 : Math.round(4 + clamped * 20);
                    return (
                      <span
                        key={idx}
                        data-testid="voice-waveform-bar"
                        style={{ height: `${heightPx}px` }}
                        className={`w-[2px] shrink-0 rounded-full transition-[height,background-color] duration-75 ${
                          isQuiet
                            ? 'bg-[var(--lc-surf-mute)]/45'
                            : clamped >= 0.55
                              ? 'bg-[var(--lc-surf-ink)]/90'
                              : 'bg-[var(--lc-surf-ink2)]/75'
                        }`}
                      />
                    );
                  })}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    data-testid="voice-dictation-button"
                    disabled={isVoiceTranscribing}
                    aria-pressed={isVoiceListening}
                    aria-busy={isVoiceTranscribing || undefined}
                    onClick={() => void handleToggleVoiceDictation()}
                    aria-label={
                      isVoiceTranscribing ? 'Transcribing voice' : 'Finish voice dictation'
                    }
                    title={
                      isVoiceTranscribing
                        ? 'Finalizing transcription...'
                        : 'Stop recording and keep text'
                    }
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--lc-surf-line)]/85 bg-[var(--lc-surf-hover)]/70 text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)]/60 disabled:cursor-wait disabled:opacity-80"
                  >
                    {isVoiceTranscribing ? (
                      <svg
                        viewBox="0 0 16 16"
                        data-testid="voice-transcribing-spinner"
                        aria-hidden="true"
                        className="h-4 w-4 animate-spin text-[var(--lc-surf-ink)]"
                        fill="none"
                      >
                        <circle
                          cx="8"
                          cy="8"
                          r="5.75"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeDasharray="24 12"
                        />
                      </svg>
                    ) : (
                      <Square className="h-3 w-3 fill-current" />
                    )}
                  </button>

                  {isGenerating ? (
                    <button
                      type="button"
                      data-testid="composer-stop-button"
                      onClick={onStopGeneration}
                      aria-label="Stop generating"
                      title="Stop generating"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--lc-danger)] text-[var(--lc-danger-contrast)] transition-opacity hover:opacity-90"
                    >
                      <Square className="h-3 w-3 fill-current" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="composer-voice-send-button"
                      onClick={handleTriggerSend}
                      aria-label="Send dictated message"
                      title={
                        isVoiceListening
                          ? 'Finish transcription and send message'
                          : isVoiceTranscribing
                            ? 'Finalizing transcription and sending...'
                            : 'Send message'
                      }
                      disabled={
                        isVoiceTranscribing && !activeVoiceStopPromiseRef.current
                      }
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--lc-accent)] text-[var(--lc-accent-contrast)] transition-all hover:bg-[var(--lc-accent-hover)] disabled:cursor-not-allowed disabled:bg-[var(--lc-surf-hover)] disabled:text-[var(--lc-surf-mute)] disabled:opacity-70"
                    >
                      <ArrowUp className="h-4 w-4" strokeWidth={2.25} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            )}
            </div>
          </div>
        </div>

        {compressedChatBar && mode === 'agent' && (
          <div className={`mx-auto w-full ${widthLayout.innerMax}`}>
            <div
              data-testid="agent-compact-underbar"
              className={`relative mx-auto -mt-2.5 flex w-[calc(100%-24px)] flex-wrap items-center gap-1 rounded-b-[14px] border border-t-0 border-[var(--lc-surf-line)]/75 bg-[var(--lc-surface)]/55 px-3 pt-3.5 pb-1.5 shadow-sm backdrop-blur-xs ${
                showPermissionMenu ? 'z-30' : 'z-10'
              }`}
            >
              <button
                type="button"
                data-testid="agent-underbar-directory"
                onClick={() => setShowScopeFolderModal(true)}
                title={
                  isLocalFolderScoped
                    ? `Scoped directory: ${projectRootDir} — click to change`
                    : 'Choose project directory'
                }
                className="inline-flex h-7 max-w-[180px] items-center gap-1.5 rounded-[7px] px-2 text-[12px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
              >
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--lc-surf-mute)]" />
                <span className="truncate">
                  {isLocalFolderScoped ? scopedFolderBasename : 'Choose directory'}
                </span>
              </button>

              <button
                type="button"
                data-testid="composer-memory-toggle"
                onClick={() => onToggleMemoryRetrieval(!memoryRetrievalEnabled)}
                aria-pressed={memoryRetrievalEnabled}
                title={
                  memoryRetrievalEnabled
                    ? 'Memory active — click to turn off'
                    : 'Memory off — click to turn on'
                }
                className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] px-2 text-[12px] font-medium transition-colors hover:bg-[var(--lc-surf-hover)] ${
                  memoryRetrievalEnabled
                    ? 'text-[var(--lc-accent)]'
                    : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                }`}
              >
                <Brain className="h-3.5 w-3.5 shrink-0" />
                <span>Memory</span>
              </button>

              <div ref={permissionMenuRef} className="relative">
                <button
                  type="button"
                  data-testid="local-permissions-trigger"
                  onClick={() => {
                    setShowPermissionMenu((v) => !v);
                    setShowModelEffortMenu(false);
                  }}
                  aria-expanded={showPermissionMenu}
                  title={`Local Permissions: ${activePermissionMeta.label}`}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2 text-[12px] font-medium transition-colors hover:bg-[var(--lc-surf-hover)] ${
                    localPermissionMode === 'turbo'
                      ? 'text-[var(--lc-warn)]'
                      : localPermissionMode === 'auto'
                        ? 'text-[var(--lc-accent)]'
                        : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                  }`}
                >
                  {renderPermissionModeIcon(localPermissionMode, 'h-3.5 w-3.5 shrink-0')}
                  <span>{activePermissionMeta.label}</span>
                  <ChevronDown
                    className={`h-3 w-3 opacity-70 transition-transform duration-150 ${
                      showPermissionMenu && !isEmptySession ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {showPermissionMenu && (
                  <div
                    data-testid="local-permissions-menu"
                    className={`absolute left-0 z-50 w-[300px] rounded-[12px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-1.5 text-[var(--lc-surf-ink)] shadow-xl ${
                      isEmptySession ? 'top-full mt-1.5' : 'bottom-[calc(100%+10px)]'
                    }`}
                  >
                    <div className="px-2.5 py-1.5 text-[11.5px] font-semibold text-[var(--lc-surf-mute)]">
                      Local Permissions
                    </div>
                    <div className="space-y-0.5">
                      {PERMISSION_MODE_OPTIONS.map((opt) => {
                        const isSelected = localPermissionMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            data-testid={`permission-option-${opt.id}`}
                            onClick={() => {
                              onChangeLocalPermissionMode?.(opt.id);
                              setShowPermissionMenu(false);
                            }}
                            className={`flex w-full items-center justify-between gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors ${
                              isSelected
                                ? 'bg-[var(--lc-surf-hover)] text-[var(--lc-surf-ink)]'
                                : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]/70 hover:text-[var(--lc-surf-ink)]'
                            }`}
                          >
                            <div className="flex min-w-0 items-start gap-2.5">
                              <span className="mt-0.5 text-[var(--lc-surf-ink2)]">
                                {renderPermissionModeIcon(opt.id, 'h-4 w-4 shrink-0')}
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[13px] font-semibold text-[var(--lc-surf-ink)]">
                                    {opt.label}
                                  </span>
                                  {opt.isDefaultBadge && (
                                    <span className="rounded-full border border-[var(--lc-surf-line)] bg-[var(--lc-bg)]/50 px-1.5 py-[1px] text-[10px] font-medium text-[var(--lc-surf-mute)]">
                                      Default
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 text-[11.5px] leading-snug text-[var(--lc-surf-mute)]">
                                  {opt.description}
                                </div>
                              </div>
                            </div>
                            {isSelected && (
                              <Check className="h-4 w-4 shrink-0 text-[var(--lc-surf-ink)]" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {isEmptySession &&
          ((mode === 'agent' && !projectRootDir.trim() && onOpenFolderSidebar) ||
            (mode !== 'agent' &&
              visibleConnectedLmModels.length === 0 &&
              (onOpenModelsTab || onOpenInferenceSettings))) && (
          <div className={`mx-auto mt-4 flex w-full ${widthLayout.innerMax} flex-wrap items-center justify-center gap-2`}>
            {mode === 'agent' ? (
              <button
                type="button"
                data-testid="agent-empty-open-folder"
                onClick={onOpenFolderSidebar}
                className="inline-flex items-center gap-1.5 rounded-[7px] bg-[var(--lc-accent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--lc-accent-contrast)] transition-colors hover:bg-[var(--lc-accent-hover)]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>Open Directory</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="empty-connect-server-button"
                onClick={onOpenModelsTab ?? onOpenInferenceSettings}
                className="inline-flex items-center gap-1.5 rounded-[7px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
              >
                <Plug className="h-3.5 w-3.5 text-[var(--lc-accent)]" />
                <span>Connect Local Model</span>
              </button>
            )}
          </div>
        )}
      </div>
      </div>

      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Image preview: ${lightboxImage.name}`}
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[90vh] max-w-[90vw] rounded-[12px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-3 shadow-2xl"
          >
            <div className="mb-2 flex items-center justify-between gap-4 text-[12.5px] text-[var(--lc-surf-ink)]">
              <span className="truncate font-semibold">
                {lightboxImage.name}
                {lightboxImage.width && lightboxImage.height
                  ? ` (${lightboxImage.width}×${lightboxImage.height})`
                  : ''}
              </span>
              <button
                type="button"
                aria-label="Close image preview"
                onClick={() => setLightboxImage(null)}
                className="rounded p-1 text-[var(--lc-surf-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={lightboxImage.dataUrl}
              alt={lightboxImage.name}
              className="max-h-[78vh] max-w-[84vw] rounded-[6px] object-contain"
            />
          </div>
        </div>
      )}

      <ScopeFolderModal
        open={showScopeFolderModal}
        mode={mode === 'agent' ? 'agent' : 'chat'}
        currentRootDir={projectRootDir}
        projectToolsEnabled={projectToolsEnabled}
        onClose={() => setShowScopeFolderModal(false)}
        onApply={(next) => onUpdateProjectTools?.(next)}
        onAttachFilesFromFolder={(files) => {
          files.forEach((f) => attachSingleFile(f));
        }}
        onOpenFolderSidebar={onOpenFolderSidebar}
      />

      <CompareFilesModal
        open={showCompareFilesModal}
        candidates={compareFileCandidates}
        onClose={() => setShowCompareFilesModal(false)}
        onAttachDiff={(diffAtt) => attachSingleFile(diffAtt)}
      />
    </div>
  );
};
