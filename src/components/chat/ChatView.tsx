import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  BookOpen,
  Brain,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ClipboardList,
  Clock,
  Code2,
  Copy,
  Eye,
  FileCode2,
  FilePenLine,
  FileText,
  FolderOpen,
  Globe,
  Image,
  Lock,
  MinusCircle,
  Paperclip,
  Plug,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  Square,
  Table2,
  Terminal,
  X,
  Play,
} from 'lucide-react';
import { detectArtifactPreviewKind, type ArtifactPreviewKind } from '../../core/artifactPreview';
import { getPackedTokens } from '../../core/context';
import { getBasenameFromPath } from '../../core/projectTree';
import {
  resolveModelDisplayName,
  resolveModelOrigin,
  type ModelOrigin,
} from '../../core/modelNames';
import { formatNumber, formatRelativeTime } from '../../core/privacy';
import { getTpsColorVar } from '../../core/theme';
import { shouldIndexAttachedFile } from '../../core/tier1Tools';
import { countLines, getFileExtensionBadge } from '../../core/tools';
import type {
  AgentPlanStep,
  ChatWidthPreset,
  ContextSegmentKey,
  EffortLevel,
  GeneratedFileArtifact,
  LocalPermissionMode,
  ModelProfile,
  PendingToolApproval,
  Session,
  WorkerStatus,
} from '../../core/types';
import { ContextStrip } from './ContextBudgetViz';
import {
  LeftSidebarToggleButton,
  RightSidebarToggleButton,
} from '../layout/SidebarToggleIcons';
import { MarkdownMessage } from './MarkdownMessage';
import { ModelOriginIcon } from './ModelOriginIcon';

const EFFORT_OPTIONS: Array<{ id: EffortLevel; label: string }> = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'Extra High' },
];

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

function renderToolActivityBadge(label: string, idx: number): React.ReactNode {
  const lower = label.toLowerCase();
  let icon: React.ReactNode = <FileCode2 className="h-3 w-3 shrink-0" />;
  let tone =
    'border-[var(--lc-panel-line)] bg-[var(--lc-panel)]/70 text-[var(--lc-panel-ink2)]';

  if (lower.startsWith('failed ')) {
    icon = <AlertCircle className="h-3 w-3 shrink-0" />;
    tone = 'border-[var(--lc-danger)]/35 bg-[var(--lc-danger)]/8 text-[var(--lc-danger)]';
  } else if (
    lower.startsWith('updated ') ||
    lower.startsWith('editing ') ||
    lower.startsWith('renamed ')
  ) {
    icon = <FilePenLine className="h-3 w-3 shrink-0 text-[var(--lc-accent)]" />;
    tone = 'border-[var(--lc-accent)]/30 bg-[var(--lc-accent)]/8 text-[var(--lc-ink2)]';
  } else if (lower.startsWith('calculated') || lower.startsWith('calculating')) {
    icon = <Calculator className="h-3 w-3 shrink-0 text-[var(--lc-accent)]" />;
  } else if (lower.startsWith('read ') || lower.startsWith('reading ')) {
    icon = <BookOpen className="h-3 w-3 shrink-0 text-[var(--lc-accent)]" />;
  } else if (lower.startsWith('searched memory') || lower.startsWith('searching ')) {
    icon = <Search className="h-3 w-3 shrink-0 text-[var(--lc-accent)]" />;
  } else if (
    lower.startsWith('saved note') ||
    lower.startsWith('saving memory') ||
    lower.startsWith('saved to files') ||
    lower.startsWith('updated files') ||
    lower.startsWith('saving to files') ||
    lower.startsWith('wrote ') ||
    lower.startsWith('check passed')
  ) {
    icon = <BookmarkPlus className="h-3 w-3 shrink-0 text-[var(--lc-success)]" />;
    tone = 'border-[var(--lc-success)]/30 bg-[var(--lc-success)]/8 text-[var(--lc-success)]';
  } else if (lower.startsWith('check failed') || lower.startsWith('denied ')) {
    icon = <AlertCircle className="h-3 w-3 shrink-0" />;
    tone = 'border-[var(--lc-danger)]/35 bg-[var(--lc-danger)]/8 text-[var(--lc-danger)]';
  } else if (lower.startsWith('listed ') || lower.startsWith('searched project')) {
    icon = <Search className="h-3 w-3 shrink-0 text-[var(--lc-accent)]" />;
  } else if (lower.startsWith('plan: ')) {
    const countsMatch = /^plan:\s*(\d+)\/(\d+)\s+done/.exec(lower);
    const allDone = Boolean(countsMatch && Number(countsMatch[2]) > 0 && countsMatch[1] === countsMatch[2]);
    icon = allDone ? (
      <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--lc-success)]" />
    ) : (
      <ClipboardList className="h-3 w-3 shrink-0 text-[var(--lc-accent)]" />
    );
    tone = allDone
      ? 'border-[var(--lc-success)]/30 bg-[var(--lc-success)]/8 text-[var(--lc-success)]'
      : 'border-[var(--lc-accent)]/30 bg-[var(--lc-accent)]/8 text-[var(--lc-ink2)]';
  } else if (lower.startsWith('mcp ')) {
    icon = <Plug className="h-3 w-3 shrink-0 text-[var(--lc-accent)]" />;
  } else if (lower.startsWith('waiting for ') || lower.startsWith('running check')) {
    icon = <Terminal className="h-3 w-3 shrink-0 text-[var(--lc-warn)]" />;
    tone = 'border-[var(--lc-warn)]/35 bg-[var(--lc-warn)]/10 text-[var(--lc-warn)]';
  }

  return (
    <span
      key={`${idx}-${label}`}
      className={`inline-flex items-center gap-1 rounded-[5px] border px-2 py-0.5 text-[11.5px] font-medium ${tone}`}
    >
      {icon}
      <span>{label}</span>
    </span>
  );
}

interface AgentPlanCardProps {
  messageId: string;
  steps: AgentPlanStep[];
  isStreaming: boolean;
}

const AgentPlanCard: React.FC<AgentPlanCardProps> = ({ messageId, steps, isStreaming }) => (
  <div
    data-testid={`agent-plan-card-${messageId}`}
    className="overflow-hidden rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]"
  >
    <div className="flex items-center gap-2 border-b border-[var(--lc-surf-line)] px-3.5 py-2.5">
      <ClipboardList className="h-4 w-4 shrink-0 text-[var(--lc-surf-ink2)]" />
      <span className="text-[13.5px] font-semibold text-[var(--lc-surf-ink)]">Plan</span>
    </div>
    <ul className="space-y-2.5 px-3.5 py-3">
      {steps.map((step, idx) => (
        <li key={`${messageId}-plan-${idx}`} className="flex items-start gap-2.5">
          <span className="mt-[2px] flex h-4 w-4 shrink-0 items-center justify-center">
            {step.status === 'in_progress' ? (
              <svg
                viewBox="0 0 16 16"
                aria-label="In progress"
                className={`h-4 w-4 text-[#3b82f6] ${isStreaming ? 'animate-spin' : ''}`}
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
  </div>
);

interface ThinkingProcessBoxProps {
  messageId: string;
  thinkingContent: string;
  thinkingLabel: string;
  isExpanded: boolean;
  isThinkingActive: boolean;
  isStreaming: boolean;
  onToggle: () => void;
}

const ThinkingProcessBox: React.FC<ThinkingProcessBoxProps> = ({
  messageId,
  thinkingContent,
  thinkingLabel,
  isExpanded,
  isThinkingActive,
  isStreaming,
  onToggle,
}) => {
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
  }, [isExpanded, isStreaming, thinkingContent]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom <= 40;
  };

  return (
    <div className="rounded-[8px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)]/85">
      <button
        type="button"
        aria-expanded={isExpanded}
        data-testid={`thinking-toggle-${messageId}`}
        onClick={() => {
          if (!isExpanded) {
            shouldAutoScrollRef.current = true;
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
          <span className={isThinkingActive ? 'lowcon-streaming-glow font-semibold' : ''}>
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
          className="max-h-72 overflow-y-auto border-t border-[var(--lc-panel-line)] px-3 py-2.5"
        >
          <MarkdownMessage content={thinkingContent} compact />
        </div>
      )}
    </div>
  );
};

interface ChatViewProps {
  mode?: 'chat' | 'agent';
  projectRootDir?: string;
  onOpenFolderSidebar?: () => void;
  session: Session;
  models: ModelProfile[];
  activeModelId: string;
  onSelectActiveModel: (modelId: string) => void;
  connectedLmModels: string[];
  selectedLmModel: string;
  modelDisplayAliases?: Record<string, string>;
  modelIconOverrides?: Record<string, ModelOrigin>;
  onSelectLmModel: (modelName: string) => void;
  effortLevel: EffortLevel;
  chatWidth?: ChatWidthPreset;
  onChangeEffortLevel: (level: EffortLevel) => void;
  backendLabel?: string;
  workerStatus: WorkerStatus;
  leftSidebarOpen?: boolean;
  onToggleLeftSidebar?: () => void;
  rightSidebarOpen?: boolean;
  onToggleRightSidebar?: () => void;
  composerText: string;
  onComposerTextChange: (text: string) => void;
  attachedFile: { name: string; content: string } | null;
  onAttachFile: (file: { name: string; content: string } | null) => void;
  memoryRetrievalEnabled: boolean;
  onToggleMemoryRetrieval: (enabled: boolean) => void;
  localPermissionMode?: LocalPermissionMode;
  onChangeLocalPermissionMode?: (mode: LocalPermissionMode) => void;
  isGenerating: boolean;
  liveTokensPerSecond?: number | null;
  hoveredSegment: ContextSegmentKey | null;
  onHoverSegment: (key: ContextSegmentKey | null) => void;
  onSendMessage: () => void;
  onStopGeneration: () => void;
  onNewSession: () => void;
  onSummarizeSession: () => boolean;
  onReviewSummaries: () => void;
  onOpenSources: (sources: string[]) => void;
  onSaveAsNote: (content: string, messageId: string) => void;
  activePreviewFileId?: string | null;
  onOpenFilePreview: (file: GeneratedFileArtifact) => void;
  workspaceFilenames?: Set<string>;
  onSaveArtifactToWorkspaceFiles?: (file: GeneratedFileArtifact) => void;
  onRetryUserMessage?: (messageId: string) => void;
  onContinueMessage?: (messageId: string) => void;
  pendingToolApproval?: PendingToolApproval | null;
  onResolveToolApproval?: (decision: 'allow' | 'deny') => void;
  queuedRequest?: {
    rawInput: string;
    attachedFile: { name: string; content: string } | null;
  } | null;
  hasQueuedRequestAnywhere?: boolean;
  onCancelQueuedRequest?: () => void;
  onSendQueuedNow?: () => void;
}

export const ChatView: React.FC<ChatViewProps> = ({
  mode = 'chat',
  projectRootDir = '',
  onOpenFolderSidebar,
  session,
  models,
  activeModelId,
  onSelectActiveModel,
  connectedLmModels,
  selectedLmModel,
  modelDisplayAliases,
  modelIconOverrides,
  onSelectLmModel,
  effortLevel,
  chatWidth = 'default',
  onChangeEffortLevel,
  workerStatus,
  leftSidebarOpen = true,
  onToggleLeftSidebar,
  rightSidebarOpen = true,
  onToggleRightSidebar,
  composerText,
  onComposerTextChange,
  attachedFile,
  onAttachFile,
  memoryRetrievalEnabled,
  onToggleMemoryRetrieval,
  localPermissionMode = 'default',
  onChangeLocalPermissionMode,
  isGenerating,
  liveTokensPerSecond,
  hoveredSegment,
  onHoverSegment,
  onSendMessage,
  onStopGeneration,
  onNewSession,
  onSummarizeSession,
  onReviewSummaries,
  onOpenSources,
  onSaveAsNote,
  activePreviewFileId,
  onOpenFilePreview,
  workspaceFilenames,
  onSaveArtifactToWorkspaceFiles,
  onRetryUserMessage,
  onContinueMessage,
  pendingToolApproval = null,
  onResolveToolApproval,
  queuedRequest = null,
  hasQueuedRequestAnywhere = false,
  onCancelQueuedRequest,
  onSendQueuedNow,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const modelMenuRef = useRef<HTMLDivElement | null>(null);
  const permissionMenuRef = useRef<HTMLDivElement | null>(null);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoScrollRef = useRef(true);
  const prevMessageCountRef = useRef(session.messages.length);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedNoteMsgId, setSavedNoteMsgId] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [summaryCreatedNotice, setSummaryCreatedNotice] = useState(false);
  const [expandedThinkingIds, setExpandedThinkingIds] = useState<Record<string, boolean>>({});
  const [showModelEffortMenu, setShowModelEffortMenu] = useState(false);
  const [showPermissionMenu, setShowPermissionMenu] = useState(false);

  const widthLayout = CHAT_WIDTH_CLASSES[chatWidth] ?? CHAT_WIDTH_CLASSES.default;
  const lastMessage = session.messages[session.messages.length - 1];
  const lastMessageId = lastMessage?.id;

  useEffect(() => {
    setSummaryCreatedNotice(false);
    shouldAutoScrollRef.current = true;
    prevMessageCountRef.current = session.messages.length;
    const el = transcriptScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [session.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = transcriptScrollRef.current;
    if (!el) return;

    const messageCountIncreased = session.messages.length > prevMessageCountRef.current;
    prevMessageCountRef.current = session.messages.length;

    if (messageCountIncreased) {
      shouldAutoScrollRef.current = true;
    }

    if (isGenerating && shouldAutoScrollRef.current) {
      el.scrollTop = el.scrollHeight;
    } else if (messageCountIncreased && shouldAutoScrollRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [
    isGenerating,
    session.messages.length,
    lastMessage?.content,
    lastMessage?.thinkingContent,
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
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [showModelEffortMenu, showPermissionMenu]);

  const activePermissionMeta =
    PERMISSION_MODE_OPTIONS.find((o) => o.id === localPermissionMode) ?? PERMISSION_MODE_OPTIONS[1];

  const activeModel = models.find((m) => m.id === activeModelId) ?? models[0];
  const activeModelDisplayName =
    activeModel?.backendType === 'lm_studio' && selectedLmModel
      ? resolveModelDisplayName(selectedLmModel, modelDisplayAliases)
      : activeModel?.name ?? 'Model';
  const activeModelOrigin = resolveModelOrigin(
    {
      modelId: activeModel?.backendType === 'lm_studio' ? selectedLmModel : undefined,
      profileName: activeModel?.name,
      architecture: activeModel?.architecture,
      backendType: activeModel?.backendType,
    },
    modelIconOverrides,
  );
  const activeEffortLabel =
    EFFORT_OPTIONS.find((e) => e.id === effortLevel)?.label ?? 'Medium';

  const hasValidTurns = session.messages.some(
    (m) => (m.role === 'user' || m.role === 'assistant') && !m.isError && m.content.trim().length > 0,
  );

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 128 * 1024) {
      setFileError('Local file exceeds 128 KB text attachment limit.');
      return;
    }
    try {
      const content = await file.text();
      onAttachFile({ name: file.name, content });
    } catch {
      setFileError('Failed to read selected local file.');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if ((composerText.trim() || attachedFile) && (!isGenerating || !hasQueuedRequestAnywhere)) {
        onSendMessage();
      }
    }
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--lc-bg)] text-[var(--lc-ink)]">
      {/* Top Header Bar */}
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
              className="inline-flex items-center gap-1.5 rounded-[5px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--lc-panel-ink)] hover:border-[var(--lc-accent)]/50"
            >
              <FolderOpen className="h-3 w-3 text-[var(--lc-accent)]" />
              <span className="max-w-[200px] truncate">
                {projectRootDir.trim() ? getBasenameFromPath(projectRootDir) : 'Open folder'}
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {workerStatus.state === 'generating' &&
            liveTokensPerSecond !== null &&
            liveTokensPerSecond !== undefined &&
            liveTokensPerSecond > 0 && (
              <span
                data-testid="live-tps-indicator"
                style={{ color: getTpsColorVar(liveTokensPerSecond) }}
                className="mr-1.5 text-[12px] font-semibold tabular-nums"
              >
                {liveTokensPerSecond.toFixed(1)} tok/s
              </span>
            )}
          {onToggleLeftSidebar && (
            <LeftSidebarToggleButton open={leftSidebarOpen} onToggle={onToggleLeftSidebar} />
          )}
          {onToggleRightSidebar && (
            <RightSidebarToggleButton open={rightSidebarOpen} onToggle={onToggleRightSidebar} />
          )}
        </div>
      </header>

      {/* Scrollable Transcript Column */}
      <div
        ref={transcriptScrollRef}
        onScroll={handleTranscriptScroll}
        data-testid="chat-transcript-scroll"
        className={`min-h-0 flex-1 overflow-y-auto py-5 ${widthLayout.outerPad}`}
      >
        <div className={`mx-auto w-full ${widthLayout.innerMax}`}>
          {/* Session Title Header */}
          <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
            <div className="min-w-0 flex-1">
              <h1 className="text-[24px] leading-snug font-bold tracking-tight text-[var(--lc-ink)]">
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
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => {
                    if (onSummarizeSession()) {
                      setSummaryCreatedNotice(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[13px] text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>Summarize chat</span>
                </button>
              )}
              <button
                type="button"
                onClick={onNewSession}
                className="shrink-0 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[13px] text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
              >
                New session
              </button>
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

          {/* Conversation Stream */}
          <div className="mt-7 space-y-6">
            {session.messages.length === 0 ? (
              mode === 'agent' ? (
                <div
                  data-testid="agent-empty-state"
                  className="rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-5 py-6 text-[var(--lc-surf-ink)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--lc-surf-ink)]">
                      <Code2 className="h-4 w-4 text-[var(--lc-accent)]" />
                      <span>Coding Agent workspace ready</span>
                    </div>
                    {!projectRootDir.trim() && onOpenFolderSidebar && (
                      <button
                        type="button"
                        data-testid="agent-empty-open-folder"
                        onClick={onOpenFolderSidebar}
                        className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--lc-accent)] px-3 py-1 text-[12px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        <span>Open Directory</span>
                      </button>
                    )}
                  </div>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--lc-surf-ink2)]">
                    {projectRootDir.trim() ? (
                      <>
                        Scoped strictly to{' '}
                        <span className="font-mono text-[12.5px] font-semibold text-[var(--lc-surf-ink)]">
                          {projectRootDir}
                        </span>
                        . Browse the directory sidebar to preview or attach files; every disk write
                        and test command requires your explicit Allow click.
                      </>
                    ) : (
                      'Open a project directory in the right sidebar to browse files, inspect code lines, apply confirmed writes, and run tests.'
                    )}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {[
                      'Explore the project folder structure and summarize key modules',
                      'Search for potential bugs or missing edge-case tests in this codebase',
                      'Implement a new module and verify it with run_check',
                    ].map((promptSample) => (
                      <button
                        key={promptSample}
                        type="button"
                        onClick={() => onComposerTextChange(promptSample)}
                        className="rounded-[6px] border border-[var(--lc-line)] bg-[var(--lc-bg)] px-3 py-1.5 text-left text-[12.5px] text-[var(--lc-ink2)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                      >
                        {promptSample}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-5 py-6 text-[var(--lc-surf-ink)]">
                  <div className="text-[14px] font-semibold text-[var(--lc-surf-ink)]">
                    Deterministic low-context session ready
                  </div>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--lc-surf-ink2)]">
                    Every turn computes prompt tokens, reserves reply space and safety margin first,
                    injects pinned project rules unconditionally, and never silently clips your
                    message.
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {[
                      'Why does my smaller model lose earlier constraints in long chats?',
                      'Explain how local memory scoring and pinned rules work',
                    ].map((promptSample) => (
                      <button
                        key={promptSample}
                        type="button"
                        onClick={() => onComposerTextChange(promptSample)}
                        className="rounded-[6px] border border-[var(--lc-line)] bg-[var(--lc-bg)] px-3 py-1.5 text-left text-[12.5px] text-[var(--lc-ink2)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                      >
                        {promptSample}
                      </button>
                    ))}
                  </div>
                </div>
              )
            ) : (
              session.messages.map((msg) => {
                const isMsgStreaming =
                  isGenerating && msg.role === 'assistant' && msg.id === lastMessageId;
                const hasThinking = Boolean(msg.thinkingContent?.trim());
                const hasVisibleContent = msg.content.trim().length > 0;
                const isThinkingExpanded = Boolean(expandedThinkingIds[msg.id]);
                const isThinkingActive = isMsgStreaming && hasThinking && !hasVisibleContent;
                const thinkingLabel = isThinkingActive
                  ? 'Thinking...'
                  : msg.thinkingDurationMs
                    ? `Thought for ${(msg.thinkingDurationMs / 1000).toFixed(1)}s`
                    : 'Thought process';
                const outputReserveTokens = msg.turnBudget?.segments.find(
                  (s) => s.key === 'out',
                )?.tokens;
                const msgModelName =
                  msg.modelName?.trim() ||
                  msg.modelInfo?.split(' · ')[0]?.trim() ||
                  activeModelDisplayName;
                const msgModelOrigin =
                  msg.modelOrigin ??
                  (msg.modelName || msg.modelInfo
                    ? resolveModelOrigin({ profileName: msgModelName }, modelIconOverrides)
                    : activeModelOrigin);

                return (
                  <article key={msg.id} className="space-y-1.5">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="text-[13px] font-bold text-[var(--lc-ink)]">{msg.authorName}</span>
                      <span className="text-[12px] text-[var(--lc-mute)]">
                        {formatRelativeTime(msg.createdAt)}
                        {msg.modelInfo ? ` · ${msg.modelInfo}` : ''}
                        {msg.tokensPerSecond && msg.tokensPerSecond > 0 && (
                          <>
                            {' · '}
                            <span
                              style={{ color: getTpsColorVar(msg.tokensPerSecond) }}
                              className="font-semibold tabular-nums"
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
                      return (
                        <div className="space-y-1.5">
                          <div className="space-y-2 border-l-[3px] border-[var(--lc-quote-bar)] py-0.5 pl-4 text-[15px] leading-relaxed text-[var(--lc-ink)]">
                            {msg.attachedFiles && msg.attachedFiles.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {msg.attachedFiles.map((att) => (
                                  <span
                                    key={`${msg.id}-att-${att.name}`}
                                    className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-2.5 py-1 text-[12px] text-[var(--lc-panel-ink)]"
                                  >
                                    <Paperclip className="h-3 w-3 shrink-0 text-[var(--lc-panel-mute)]" />
                                    <span className="font-medium">{att.name}</span>
                                    <span className="text-[var(--lc-panel-mute)]">
                                      ({countLines(att.content)} lines)
                                    </span>
                                  </span>
                                ))}
                              </div>
                            )}
                            <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{displayPromptText}</div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pl-4">
                            <button
                              type="button"
                              data-testid={`copy-user-message-${msg.id}`}
                              onClick={() => {
                                void navigator.clipboard?.writeText(displayPromptText || msg.content);
                                setCopiedId(msg.id);
                                setTimeout(() => setCopiedId(null), 1400);
                              }}
                              className="inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[12px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                            >
                              {copiedId === msg.id ? (
                                <Check className="h-3.5 w-3.5 text-[var(--lc-success)]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                            </button>

                            {onRetryUserMessage && (
                              <button
                                type="button"
                                data-testid={`retry-user-message-${msg.id}`}
                                disabled={isGenerating}
                                onClick={() => onRetryUserMessage(msg.id)}
                                title={
                                  isGenerating
                                    ? 'Wait for the current response to finish before retrying'
                                    : 'Retry this prompt'
                                }
                                className="inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[12px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)] disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                <span>Retry</span>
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

                        {msg.toolActivity && msg.toolActivity.length > 0 && (
                          <div
                            data-testid={`tool-activity-${msg.id}`}
                            className="flex flex-wrap items-center gap-1.5"
                          >
                            {msg.toolActivity.map((label, idx) =>
                              renderToolActivityBadge(label, idx),
                            )}
                          </div>
                        )}

                        {hasThinking && (
                          <ThinkingProcessBox
                            messageId={msg.id}
                            thinkingContent={msg.thinkingContent ?? ''}
                            thinkingLabel={thinkingLabel}
                            isExpanded={isThinkingExpanded}
                            isThinkingActive={isThinkingActive}
                            isStreaming={isMsgStreaming}
                            onToggle={() =>
                              setExpandedThinkingIds((prev) => ({
                                ...prev,
                                [msg.id]: !prev[msg.id],
                              }))
                            }
                          />
                        )}

                        {hasVisibleContent ? (
                          msg.isError ? (
                            <div className="rounded-[6px] border border-[var(--lc-danger)]/35 bg-[var(--lc-danger)]/8 px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[var(--lc-danger)]">
                              {msg.content}
                            </div>
                          ) : (
                            <MarkdownMessage content={msg.content} />
                          )
                        ) : isMsgStreaming ? (
                          <p
                            data-testid="streaming-placeholder"
                            className="lowcon-streaming-glow text-[14px] font-medium italic"
                          >
                            Streaming response within verified context budget...
                          </p>
                        ) : (
                          <div
                            data-testid="empty-response-notice"
                            className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-3.5 py-2.5 text-[13px] text-[var(--lc-panel-ink2)]"
                          >
                            <span>
                              {msg.stopReason === 'max_tokens' && hasThinking
                                ? `Output reply limit (${outputReserveTokens ?? 'current'} tokens) was reached during thinking before visible answer text started.`
                                : 'Model finished without returning visible answer text.'}
                            </span>
                            {msg.stopReason === 'max_tokens' && !isMsgStreaming && onContinueMessage && (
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
                                        {kindMeta.icon}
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

                        {/* Message Action Row */}
                        {hasVisibleContent && !msg.isError && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {msgModelName && (
                              <span
                                data-testid={`message-model-attribution-${msg.id}`}
                                className="inline-flex items-center gap-1.5 pr-1 text-[12px] text-[var(--lc-mute)]"
                              >
                                <span>by</span>
                                <ModelOriginIcon origin={msgModelOrigin} size={13} />
                                <span className="font-medium text-[var(--lc-ink2)]">
                                  {msgModelName}
                                </span>
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(msg.content);
                                setCopiedId(msg.id);
                                setTimeout(() => setCopiedId(null), 1400);
                              }}
                              className="inline-flex items-center gap-1 rounded-[5px] px-2 py-1 text-[12px] text-[var(--lc-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                            >
                              {copiedId === msg.id ? (
                                <Check className="h-3.5 w-3.5 text-[var(--lc-success)]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                              <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                            </button>

                            {msg.stopReason === 'max_tokens' && !isMsgStreaming && onContinueMessage && (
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

                            {msg.sources.length > 0 && (
                              <button
                                type="button"
                                onClick={() => onOpenSources(msg.sources)}
                                className="rounded-[5px] px-2 py-1 text-[12px] text-[var(--lc-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                              >
                                View sources ({msg.sources.length})
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                onSaveAsNote(msg.content, msg.id);
                                setSavedNoteMsgId(msg.id);
                                setTimeout(() => setSavedNoteMsgId(null), 1800);
                              }}
                              className="rounded-[5px] px-2 py-1 text-[12px] text-[var(--lc-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                            >
                              {savedNoteMsgId === msg.id ? 'Saved to Memory ✓' : 'Save as note'}
                            </button>
                          </div>
                        )}

                        {/* Per-Turn Context Strip */}
                        {msg.turnBudget && (
                          <div className="pt-2">
                            <div className="mb-1.5 flex items-center justify-between text-[12px]">
                              <span className="font-semibold text-[var(--lc-ink)]">
                                Context used for this reply
                              </span>
                              <span className="text-[var(--lc-mute)] tabular-nums">
                                {formatNumber(getPackedTokens(msg.turnBudget))} of{' '}
                                {formatNumber(msg.turnBudget.totalLimit)} tokens
                              </span>
                            </div>
                            <ContextStrip
                              budget={msg.turnBudget}
                              hoveredKey={hoveredSegment}
                              onHoverChange={onHoverSegment}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Bottom Composer Card */}
      <div className={`shrink-0 pb-4 pt-2 ${widthLayout.outerPad}`}>
        {pendingToolApproval && onResolveToolApproval && (
          <div
            data-testid="tool-approval-banner"
            className={`mx-auto mb-2.5 w-full ${widthLayout.innerMax} rounded-[10px] border border-[var(--lc-warn)]/45 bg-[var(--lc-surface)] p-3.5 text-[var(--lc-surf-ink)] shadow-sm`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] font-semibold text-[var(--lc-surf-ink)]">
                {pendingToolApproval.kind === 'run_check' ? (
                  <Terminal className="h-4 w-4 shrink-0 text-[var(--lc-warn)]" />
                ) : pendingToolApproval.kind === 'mcp_tool' ? (
                  <Plug className="h-4 w-4 shrink-0 text-[var(--lc-warn)]" />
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

        <div
          data-testid="chat-composer-card"
          className={`mx-auto w-full ${widthLayout.innerMax} rounded-[12px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-4 py-3 text-[var(--lc-surf-ink)] shadow-xs focus-within:border-[var(--lc-accent)]`}
        >
          {queuedRequest && (
            <div
              data-testid="queued-request-banner"
              className="mb-2 flex items-center justify-between gap-2 rounded-[7px] border border-[var(--lc-accent)]/30 bg-[var(--lc-accent)]/8 px-3 py-1.5 text-[12px] text-[var(--lc-surf-ink)]"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--lc-accent)]" />
                <span className="shrink-0 font-semibold text-[var(--lc-accent)]">
                  {isGenerating ? 'Queued (runs next):' : 'Queued (paused):'}
                </span>
                <span className="truncate text-[var(--lc-surf-ink2)]">
                  {queuedRequest.rawInput || queuedRequest.attachedFile?.name}
                </span>
                {queuedRequest.attachedFile && queuedRequest.rawInput && (
                  <span className="shrink-0 rounded border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-1.5 py-0.5 text-[10.5px] text-[var(--lc-panel-ink2)]">
                    +{queuedRequest.attachedFile.name}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!isGenerating && onSendQueuedNow && (
                  <button
                    type="button"
                    data-testid="send-queued-now"
                    onClick={onSendQueuedNow}
                    className="rounded-[5px] bg-[var(--lc-accent)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                  >
                    Send now
                  </button>
                )}
                {onCancelQueuedRequest && (
                  <button
                    type="button"
                    data-testid="cancel-queued-request"
                    onClick={onCancelQueuedRequest}
                    aria-label="Cancel queued request"
                    className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-danger)]"
                  >
                    <X className="h-3 w-3" />
                    <span>Cancel</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {attachedFile && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-[6px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] px-2.5 py-1 text-[12px] text-[var(--lc-panel-ink)]">
              <span className="flex min-w-0 items-center gap-1.5 truncate">
                <span className="truncate">
                  Attached local file: <strong>{attachedFile.name}</strong> (
                  {formatNumber(countLines(attachedFile.content))} lines ·{' '}
                  {formatNumber(attachedFile.content.length)} chars)
                </span>
                {shouldIndexAttachedFile(attachedFile.content) && (
                  <span
                    data-testid="attached-file-indexed-badge"
                    className="shrink-0 rounded-[4px] border border-[var(--lc-accent)]/30 bg-[var(--lc-accent)]/10 px-1.5 py-[1px] text-[10.5px] font-semibold text-[var(--lc-accent)]"
                  >
                    Indexed · chunked read
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => onAttachFile(null)}
                aria-label="Remove attached file"
                className="ml-2 shrink-0 text-[var(--lc-panel-mute)] hover:text-[var(--lc-danger)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {fileError && (
            <div className="mb-2 text-[12px] text-[var(--lc-danger)]" role="alert">
              {fileError}
            </div>
          )}

          <label className="sr-only" htmlFor="chat-composer-input">
            Message local model
          </label>
          <textarea
            id="chat-composer-input"
            value={composerText}
            onChange={(e) => onComposerTextChange(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            placeholder={
              mode === 'agent'
                ? 'Describe a coding task, refactor, bug investigation, or test check...'
                : 'Message local model. Nothing leaves this device.'
            }
            className="w-full resize-none border-0 bg-transparent text-[14.5px] leading-relaxed text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:outline-none"
          />

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.markdown,.log,.json,.csv,.tsv,.svg,.html,.htm,.yaml,.yml,.toml,.css,.sql,.sh,.rs,.ts,.tsx,.js,.jsx,.py,.go,.c,.cpp,.java"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Attach local file"
                title="Attach local file"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
              >
                <Paperclip className="h-3.5 w-3.5" />
              </button>

              {/* Model & Effort Popover Selector */}
              <div ref={modelMenuRef} className="relative">
                <button
                  type="button"
                  data-testid="composer-model-effort-trigger"
                  aria-expanded={showModelEffortMenu}
                  onClick={() => setShowModelEffortMenu((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-[6px] px-2 py-1 text-[12.5px] font-medium text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)]"
                >
                  <ModelOriginIcon origin={activeModelOrigin} size={14} />
                  <span className="max-w-[130px] truncate sm:max-w-[180px]">{activeModelDisplayName}</span>
                  <span className="text-[var(--lc-surf-mute)]">{activeEffortLabel}</span>
                  <ChevronDown className="h-3 w-3 text-[var(--lc-surf-mute)]" />
                </button>

                {showModelEffortMenu && (
                  <div
                    role="menu"
                    data-testid="composer-model-effort-menu"
                    className="absolute bottom-full left-0 z-40 mb-2 flex flex-col gap-2 sm:flex-row sm:items-end"
                  >
                    {/* Model list */}
                    <div className="w-[270px] rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-1.5 text-[var(--lc-surf-ink)] shadow-xl">
                      <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--lc-surf-mute)]">
                        Model
                      </div>
                      <div className="max-h-60 overflow-y-auto space-y-0.5">
                        {models.map((m) => {
                          const isSelected = m.id === activeModelId;
                          const itemOrigin = resolveModelOrigin(
                            {
                              modelId: m.id,
                              profileName: m.name,
                              architecture: m.architecture,
                              backendType: m.backendType,
                            },
                            modelIconOverrides,
                          );
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                onSelectActiveModel(m.id);
                                setShowModelEffortMenu(false);
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
                                isSelected
                                  ? 'bg-[var(--lc-surf-hover)] font-semibold text-[var(--lc-surf-ink)]'
                                  : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]/70 hover:text-[var(--lc-surf-ink)]'
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <ModelOriginIcon origin={itemOrigin} size={14} />
                                <span className="truncate">{m.name}</span>
                              </span>
                              {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--lc-accent)]" />}
                            </button>
                          );
                        })}

                        {connectedLmModels.length > 0 && (
                          <>
                            <div className="mt-1 border-t border-[var(--lc-surf-line)] px-2.5 pt-1.5 pb-0.5 text-[10.5px] font-semibold tracking-wide text-[var(--lc-surf-mute)] uppercase">
                              LM Studio Server Models
                            </div>
                            {connectedLmModels.map((lmName) => {
                              const isSelected =
                                activeModel?.backendType === 'lm_studio' &&
                                selectedLmModel === lmName;
                              const cleanLabel = resolveModelDisplayName(lmName, modelDisplayAliases);
                              const lmOrigin = resolveModelOrigin(
                                {
                                  modelId: lmName,
                                  backendType: 'lm_studio',
                                },
                                modelIconOverrides,
                              );
                              return (
                                <button
                                  key={lmName}
                                  type="button"
                                  title={lmName}
                                  onClick={() => {
                                    onSelectLmModel(lmName);
                                    setShowModelEffortMenu(false);
                                  }}
                                  className={`flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
                                    isSelected
                                      ? 'bg-[var(--lc-surf-hover)] font-semibold text-[var(--lc-surf-ink)]'
                                      : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]/70 hover:text-[var(--lc-surf-ink)]'
                                  }`}
                                >
                                  <span className="flex min-w-0 flex-1 items-center gap-2">
                                    <ModelOriginIcon origin={lmOrigin} size={14} />
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate">{cleanLabel}</div>
                                      {cleanLabel !== lmName && (
                                        <div className="truncate font-mono text-[10.5px] text-[var(--lc-surf-mute)]">
                                          {lmName}
                                        </div>
                                      )}
                                    </div>
                                  </span>
                                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--lc-accent)]" />}
                                </button>
                              );
                            })}
                          </>
                        )}
                      </div>
                    </div>

                    {/* Thinking Effort list */}
                    <div className="w-[175px] rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-1.5 text-[var(--lc-surf-ink)] shadow-xl">
                      <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--lc-surf-mute)]">
                        Thinking effort
                      </div>
                      <div className="space-y-0.5">
                        {EFFORT_OPTIONS.map((opt) => {
                          const isSelected = effortLevel === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              data-testid={`effort-option-${opt.id}`}
                              onClick={() => {
                                onChangeEffortLevel(opt.id);
                                setShowModelEffortMenu(false);
                              }}
                              className={`flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
                                isSelected
                                  ? 'bg-[var(--lc-surf-hover)] font-semibold text-[var(--lc-surf-ink)]'
                                  : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]/70 hover:text-[var(--lc-surf-ink)]'
                              }`}
                            >
                              <span>{opt.label}</span>
                              {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--lc-accent)]" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => onToggleMemoryRetrieval(!memoryRetrievalEnabled)}
                aria-pressed={memoryRetrievalEnabled}
                className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[12.5px] font-medium hover:bg-[var(--lc-surf-hover)] ${
                  memoryRetrievalEnabled ? 'text-[var(--lc-accent)]' : 'text-[var(--lc-surf-mute)]'
                }`}
              >
                <Brain className="h-3.5 w-3.5" />
                <span>{memoryRetrievalEnabled ? 'Memory on' : 'Memory off'}</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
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

              {isGenerating ? (
                <>
                  <button
                    type="button"
                    data-testid="queue-message-button"
                    onClick={onSendMessage}
                    disabled={hasQueuedRequestAnywhere || (!composerText.trim() && !attachedFile)}
                    title={
                      hasQueuedRequestAnywhere
                        ? '1 request is already queued'
                        : 'Queue this message to run right after the current response'
                    }
                    className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[13px] font-semibold text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    <span>{hasQueuedRequestAnywhere ? 'Queued (1/1)' : 'Queue'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onStopGeneration}
                    className="inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--lc-danger)] px-3.5 py-1.5 text-[13px] font-semibold text-[var(--lc-danger-contrast)] hover:opacity-90"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>Stop</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onSendMessage}
                  disabled={!composerText.trim() && !attachedFile}
                  className="rounded-[8px] bg-[var(--lc-accent)] px-4 py-1.5 text-[13px] font-semibold text-[var(--lc-accent-contrast)] transition-colors hover:bg-[var(--lc-accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Send
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
