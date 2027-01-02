import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, FolderOpen, Globe, X } from 'lucide-react';
import { ChatView } from './components/chat/ChatView';
import { CreateProjectModal } from './components/chat/CreateProjectModal';
import { FilePreviewPanel } from './components/chat/FilePreviewPanel';
import { RightSidebarPanel, type RightSidebarTab } from './components/chat/RightSidebarPanel';
import { SwarmInspectorPanel } from './components/chat/SwarmInspectorPanel';
import { WebAppSidebarPanel } from './components/chat/WebAppPreviewPanel';
import {
  FILE_PREVIEW_DEFAULT_WIDTH as WEBAPP_PANEL_DEFAULT_WIDTH,
  FILE_PREVIEW_MAX_WIDTH as WEBAPP_PANEL_MAX_WIDTH,
  FILE_PREVIEW_MIN_WIDTH as WEBAPP_PANEL_MIN_WIDTH,
} from './core/sidebarLayout';
import type { SessionFileItem } from './components/chat/FilesPanel';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { LowConLogoMark } from './components/layout/LowConBrand';
import { SidebarNav } from './components/layout/SidebarNav';
import {
  LeftSidebarToggleButton,
  RightSidebarToggleButton,
} from './components/layout/SidebarToggleIcons';
import { VaultLockOverlay } from './components/modals/VaultLockOverlay';
import { CommandPaletteModal } from './components/modals/CommandPaletteModal';
import { DiffReviewModal } from './components/modals/DiffReviewModal';
import { PromptInspectorModal } from './components/modals/PromptInspectorModal';
import { SourcesModal } from './components/modals/SourcesModal';
import { WorkspaceOverlayModal } from './components/modals/WorkspaceOverlayModal';
import { LibraryView } from './components/views/LibraryView';
import { MemoryView, type MemoryFilter } from './components/views/MemoryView';
import { ModelsView } from './components/views/ModelsView';
import { ProfileView } from './components/views/ProfileView';
import { SettingsView } from './components/views/SettingsView';
import type { SettingsCategoryId } from './core/settingsCategories';
import {
  isWorkspaceOverlayTab,
  resolveNavigationTransition,
  type WorkspaceBaseTab,
  type WorkspaceOverlayKind,
} from './core/workspaceOverlay';
import {
  getProjectNameFromPath,
  normalizeProjectPathKey,
} from './core/agentProjects';
import {
  assembleContext,
  buildTurnContextBudget,
  calculateBudgetPartition,
  didAssembleDropInTurnCandidates,
  estimateTokensConservative,
  stopSequencesForTemplate,
  type AssemblyCandidates,
  type ConversationTurnCandidate,
} from './core/context';
import {
  attachWorkingStateToToolResult,
  compactAgentSessionHistoryIfNeeded,
  createEmptyWorkingState,
  formatWorkingStateDigest,
  recordToolActionInWorkingState,
} from './core/agentContext';
import {
  buildContinuationInstruction,
  buildEmptyReplyFallbackSummary,
  buildEmptyVisibleAnswerNudge,
  buildReadToolSignature,
  buildThinkingHandoffInstruction,
  computeTurnMaxTokens,
  dedupeContinuationOverlap,
  distillOlderToolTurns,
  isReadResultVerbatimInMessages,
  MAX_AUTO_CONTINUATION_HOPS,
  THINKING_GUARD_RATIO,
} from './core/continuation';
import {
  ensureLocalServerContext,
  fetchLocalGgufRuntime,
  fetchLocalLmStudioModels,
  InferenceController,
  loadLocalGgufModel,
  scanLocalGgufFolder,
  stripFallbackToolCallMarkup,
  unloadLocalGgufModel,
  unloadLocalLmModels,
  type DiscoveredGgufModel,
  type LocalGgufRuntimeStatus,
  type StreamStopReason,
} from './core/inference';
import {
  buildDraftSessionSummary,
  buildSummaryCandidates,
  getPinnedNotesForPrompt,
  retrieveMemoryNotes,
} from './core/memory';
import { normalizeLinkTarget, propagateRenamedNoteTitle } from './core/obsidianVault';
import { DiagnosticLogger, isLocalEndpoint, safeTruncateChars } from './core/privacy';
import {
  getCanonicalModelKey,
  syncModelIdentityUpdate,
  syncWorkspaceModelsWithSettingsIdentity,
} from './core/ggufModelSync';
import {
  getActiveContextLimitOverride,
  resolveEffectiveGgufLoadSettings,
} from './core/localGgufConfig';
import {
  getBackendDisplayLabel,
  getEndpointForProvider,
  getLocalProviderMeta,
  isInProcessTestProfile,
} from './core/localProviders';
import {
  filterVisibleLmModels,
  formatCleanModelName,
  pickPreferredDefaultModelId,
  resolveModelDisplayName,
  resolveModelEffortLevel,
  resolveModelOrigin,
  setModelEffortOverride,
  sortAndPinLmModels,
  togglePinnedModel,
} from './core/modelNames';
import {
  clampLeftSidebarWidth,
  clampRightSidebarWidth,
  FILE_PREVIEW_DEFAULT_WIDTH,
  FILE_PREVIEW_MAX_WIDTH,
  FILE_PREVIEW_MIN_WIDTH,
  LEFT_SIDEBAR_MIN,
  loadSidebarLayoutState,
  RIGHT_SIDEBAR_MIN,
  saveSidebarLayoutState,
  type SidebarLayoutState,
} from './core/sidebarLayout';
import {
  clearActiveVaultKey,
  applyWorkspaceBackupImport,
  clampCompactSidebarHeight,
  clampCompactSidebarWidth,
  COMPACT_SIDEBAR_MIN_HEIGHT,
  createUuid,
  createWorkspaceAccountApi,
  createWorkspaceBackupJson,
  createWorkspaceStarterForAccount,
  DEFAULT_ACCOUNT_ID,
  disableVaultEncryption,
  fetchWorkspaceAccountsApi,
  flushUnsealedWorkspaceOnExit,
  getActiveAccountId,
  getUrlPinnedAccountId,
  hydrateWorkspaceFromIdb,
  isVaultModeActive,
  isVaultSealed,
  loadCompactSidebarSize,
  loadUnsealedWorkspace,
  lockActiveVaultNow,
  parseWorkspaceBackupJson,
  persistActiveWorkspace,
  pruneExpiredSessions,
  resetAndWipeVault,
  resetIsolatedAccountWorkspace,
  resolveCompactSidebarPosition,
  resolveOrCreateEmptySession,
  saveCompactSidebarSize,
  saveThemePreference,
  saveTypographyPreference,
  sealWorkspaceVault,
  selectWorkspaceAccountApi,
  setActiveAccountId as persistSelectedAccountId,
  syncSealedVaultWhenLocked,
  syncWorkspaceWithServer,
  TEST_ACCOUNT_ID,
  unsealWorkspaceVault,
  type CompactSidebarSize,
  type WorkspaceAccountInfo,
} from './core/storage';
import { loadFontFamilyStylesheets } from './core/fontLoader';
import { applyThemeToDocument } from './core/theme';
import { addTokenUsage, createEmptyTokenUsage } from './core/tokenUsage';
import {
  buildToolPolicyForTools,
  CALCULATE_TOOL_NAME,
  DELETE_FILE_TOOL_NAME,
  DELETE_MEMORY_TOOL_NAME,
  EDIT_FILE_TOOL_NAME,
  executeCalculateTool,
  executeDeleteFileTool,
  executeDeleteMemoryNoteTool,
  executeEditFileTool,
  executeListWorkspaceFilesTool,
  executeReadAttachedChunkTool,
  executeSaveMemoryNoteTool,
  executeSaveWorkspaceFileTool,
  executeSearchAttachedFileTool,
  executeSearchMemoryTool,
  executeUpdateMemoryNoteTool,
  extractEditTargetFilename,
  FETCH_WEBPAGE_TOOL_NAME,
  formatAttachedFileForPrompt,
  getToolPendingActivityLabel,
  hasExplicitWorkspaceFileSaveIntent,
  LIST_WORKSPACE_FILES_TOOL_NAME,
  READ_ATTACHED_CHUNK_TOOL_NAME,
  SAVE_MEMORY_TOOL_NAME,
  SAVE_WORKSPACE_FILE_TOOL_NAME,
  SEARCH_ATTACHED_FILE_TOOL_NAME,
  SEARCH_MEMORY_TOOL_NAME,
  selectToolsForPromptBudget,
  UPDATE_MEMORY_TOOL_NAME,
  WEB_SEARCH_TOOL_NAME,
} from './core/tier1Tools';
import {
  fetchWebpageApi,
  resolveWebSearchSettings,
  runWebSearchApi,
} from './core/webSearch';
import {
  COMPARE_FILES_TOOL_NAME,
  computeUnifiedFileDiff,
  executeCompareFilesTool,
  executeQueryTableTool,
  executeRunCodeTool,
  isTabularFilename,
  QUERY_TABLE_TOOL_NAME,
  RUN_CODE_TOOL_NAME,
} from './core/offlineDataTools';
import {
  computeUtf8Bytes,
  formatWorkspaceFilesCatalogForPrompt,
  upsertWorkspaceFile,
  workspaceFileToArtifact,
} from './core/workspaceFiles';
import { MAX_ATTACHED_FILES_PER_MESSAGE } from './core/fileExtractor';
import {
  countLines,
  CREATE_FILE_TOOL_NAME,
  DuplicateFileCodeFilter,
  executeCreateFileTool,
  formatTitleFromFilename,
  inferLanguageFromFilename,
  normalizeToolArgumentsJsonString,
  parseToolArgumentsJson,
} from './core/tools';
import {
  buildAgentCoreSystemInstruction,
  buildFinalRoundWrapUpPrompt,
  buildPromptBasedToolsInstruction,
  buildUnfulfilledToolPromiseNudge,
  compactOlderAgentToolTurns,
  compactToolResultForPrompt,
  detectUnfulfilledToolPromise,
  isToolPayloadRejectionError,
  resolveAgentExecutionProfile,
  type AgentExecutionProfile,
} from './core/agentPolicy';
import {
  buildLocalToolsPolicySection,
  buildMcpToolRegistry,
  callMcpToolApi,
  clearWebAppConsoleApi,
  COPY_PROJECT_FILE_TOOL_NAME,
  buildIncompletePlanNudge,
  copyProjectFileApi,
  CREATE_DIRECTORY_TOOL_NAME,
  createProjectDirectoryApi,
  DELETE_DIRECTORY_TOOL_NAME,
  DELETE_PROJECT_FILE_TOOL_NAME,
  deleteProjectDirectoryApi,
  deleteProjectFileApi,
  EDIT_PROJECT_FILE_TOOL_NAME,
  editProjectFileApi,
  executeUpdatePlanTool,
  FILE_OUTLINE_TOOL_NAME,
  finalizeCompletedPlanSteps,
  FIND_FILES_TOOL_NAME,
  findProjectFilesApi,
  formatWebAppConsoleErrorsBlock,
  getIncompletePlanSteps,
  getWebAppPreviewStatusApi,
  GIT_DIFF_TOOL_NAME,
  GIT_LOG_TOOL_NAME,
  GIT_STATUS_TOOL_NAME,
  gitProjectDiffApi,
  gitProjectLogApi,
  gitProjectStatusApi,
  INSPECT_MEDIA_TOOL_NAME,
  inspectProjectMediaApi,
  isBriefStatusAnnouncement,
  LIST_FILES_TOOL_NAME,
  listProjectFilesApi,
  listWebAppPreviewsApi,
  MOVE_PROJECT_FILE_TOOL_NAME,
  moveProjectFileApi,
  outlineProjectFileApi,
  parseCopyProjectFileArgs,
  parseCreateDirectoryArgs,
  parseDeleteDirectoryArgs,
  parseDeleteProjectFileArgs,
  parseEditProjectFileArgs,
  parseFileOutlineArgs,
  parseFindFilesArgs,
  parseGitDiffArgs,
  parseGitLogArgs,
  parseGitStatusArgs,
  parseInspectMediaArgs,
  parseListFilesArgs,
  parseMoveProjectFileArgs,
  parsePreviewWebAppArgs,
  parseReadFileLinesArgs,
  parseReadFilesBatchArgs,
  parseRevertProjectChangesArgs,
  parseRunCheckArgs,
  parseSearchInFilesArgs,
  parseWriteProjectFileArgs,
  PREVIEW_WEBAPP_TOOL_NAME,
  previewProjectDiffApi,
  READ_FILE_LINES_TOOL_NAME,
  READ_FILES_BATCH_TOOL_NAME,
  readProjectFileFullApi,
  readProjectFileLinesApi,
  readProjectFilesBatchApi,
  reconcilePlanStepsAfterToolAction as reconcilePlanStepsCore,
  REVERT_PROJECT_CHANGES_TOOL_NAME,
  revertProjectChangesApi,
  RUN_CHECK_TOOL_NAME,
  runProjectCheckApi,
  SEARCH_IN_FILES_TOOL_NAME,
  searchInProjectFilesApi,
  selectOptInLocalAndMcpTools,
  shouldAutoApproveToolAction,
  shouldNudgeIncompletePlan,
  startWebAppPreviewApi,
  stopWebAppPreviewApi,
  UPDATE_PLAN_TOOL_NAME,
  WRITE_PROJECT_FILE_TOOL_NAME,
  writeProjectFileApi,
} from './core/localTools';
import { createLiveRepetitionMonitor, stripTrailingRepetition } from './core/repetitionGuard';
import {
  buildSwarmRepetitionRecoveryPrompt,
  buildSwarmWorkerRoundSignature,
  buildSwarmWorkerSystemPrompt,
  buildSwarmWorkerTaskPrompt,
  buildSwarmWrapUpPrompt,
  canEnableSwarmTool,
  computeNextSwarmWorkerLoopLimit,
  extractSwarmThinkingFallbackSummary,
  formatSwarmBatchResultForPlanner,
  hasExplicitSwarmIntent,
  listAvailableSwarmWorkers,
  parseSwarmToolArgs,
  resolveSwarmSubtaskVerification,
  resolveSwarmWorkerSampling,
  resolveSwarmWorkerTarget,
  selectSwarmWorkerTools,
  SWARM_TOOL_NAME,
  type SwarmSubtaskResult,
} from './core/swarm';
import {
  buildSyntheticCreateDiff,
  getDisplayBasename,
  getFileExtMeta,
  upsertMessageFileChange,
} from './core/agentActions';
import {
  computeAspectMatchedDimensions,
  deleteGeneratedImageApi,
  fetchGeneratedImageLibraryApi,
  GENERATE_IMAGE_TOOL_NAME,
  generateLocalImageApi,
  hasExplicitImageEditIntent,
  parseGenerateImageArgs,
  resolveEffectiveImageModelConfig,
  saveGeneratedImageToProjectApi,
  scanLocalImageModelsApi,
  unloadLocalImageModelApi,
} from './core/localImage';
import {
  getEffectiveContextLimit,
  type AgentActionEntry,
  type AgentPlanStep,
  type AgentProject,
  type AppSettings,
  type AttachedFileAttachment,
  type AttachedImageAttachment,
  type BackendType,
  type ChatMessage,
  type ChatRetentionPeriod,
  type ContextSegmentKey,
  type DiagnosticEntry,
  type EffortLevel,
  type GeneratedFileArtifact,
  type GeneratedImageArtifact,
  type LiveWebAppSession,
  type LocalImageModelProfile,
  type MemoryNote,
  type MessageFileChange,
  type ModelProfile,
  type NavigationTab,
  type PendingToolApproval,
  type PersistedWorkspace,
  type PromptInspection,
  type Session,
  type SessionKind,
  type SwarmRunRecord,
  type SwarmRunSubtaskRecord,
  type ToolCallRecord,
  type ToolDefinition,
  type WebAppConsoleEntry,
  type WorkerStatus,
  type WorkspaceFile,
} from './core/types';

const MAX_TOOL_ROUNDS = 8;

const CORE_SYSTEM_INSTRUCTION =
  'You are LowCon, a private, deterministic assistant running on this device. Respect all pinned project rules, cite local memory when relevant, and keep responses accurate and concise.';

function mergeWebAppConsoleEntries(
  existing: WebAppConsoleEntry[] | undefined,
  incoming: WebAppConsoleEntry[],
): WebAppConsoleEntry[] {
  const merged: WebAppConsoleEntry[] = Array.isArray(existing) ? [...existing] : [];
  for (const raw of incoming) {
    if (!raw || !raw.message) continue;
    const level: 'error' | 'warning' = raw.level === 'warning' ? 'warning' : 'error';
    const message = raw.message.trim().slice(0, 600);
    if (!message) continue;
    const timestamp = Number.isFinite(raw.timestamp) ? raw.timestamp : Date.now();
    const recent = merged.slice(-5);
    const isDup = recent.some(
      (item) =>
        item.level === level &&
        item.message === message &&
        Math.abs(timestamp - item.timestamp) < 1500,
    );
    if (isDup) continue;
    merged.push({
      level,
      message,
      ...(raw.source ? { source: raw.source.slice(0, 240) } : {}),
      ...(raw.line && raw.line > 0 ? { line: Math.floor(raw.line) } : {}),
      timestamp,
    });
  }
  return merged.slice(-60);
}

export function buildEffectiveCoreInstruction(
  settings: AppSettings,
  activeTools: ToolDefinition[],
  workspaceFiles: WorkspaceFile[] = [],
  sessionKind: SessionKind = 'chat',
  agentProfile?: AgentExecutionProfile,
  extraPromptToolsBlock?: string,
  extraRuntimeNotes?: string,
): string {
  const activeToolNames = new Set(activeTools.map((t) => t.function.name));
  const hasScopedFolder = Boolean(settings.projectTools?.rootDir?.trim());
  const coreLead =
    sessionKind === 'agent'
      ? buildAgentCoreSystemInstruction({
          hasScopedFolder,
          promptStyle: agentProfile?.promptStyle ?? 'full',
          hasEditProjectFile: activeToolNames.has(EDIT_PROJECT_FILE_TOOL_NAME),
          hasRunCheck: activeToolNames.has(RUN_CHECK_TOOL_NAME),
          hasUpdatePlan: activeToolNames.has(UPDATE_PLAN_TOOL_NAME),
          hasSwarm: activeToolNames.has(SWARM_TOOL_NAME),
          sizeTier: agentProfile?.sizeTier,
        })
      : CORE_SYSTEM_INSTRUCTION;

  const parts: string[] = [coreLead];
  const username = settings.userProfile?.username?.trim();
  if (username) {
    parts.push(
      `[User Profile]\nThe user's name is "${username}". Address them by this name when appropriate.`,
    );
  }
  const customSystemPrompt = settings.userProfile?.customSystemPrompt?.trim();
  if (customSystemPrompt) {
    parts.push(`[Custom System Prompt]\n${customSystemPrompt}`);
  }
  const toolPolicy = buildToolPolicyForTools(activeTools);
  if (toolPolicy) parts.push(toolPolicy);
  const maxMcpTools = agentProfile ? agentProfile.maxMcpTools : 16;
  const activeMcpEntries = buildMcpToolRegistry(settings.mcpServers ?? [], maxMcpTools).entries.filter(
    (e) => activeToolNames.has(e.functionName),
  );
  const localPolicy = buildLocalToolsPolicySection(
    settings.projectTools,
    activeMcpEntries,
    activeToolNames.has(RUN_CHECK_TOOL_NAME),
    activeToolNames.has(LIST_FILES_TOOL_NAME),
    activeToolNames.has(UPDATE_PLAN_TOOL_NAME),
    Boolean(agentProfile?.useCompactToolSchemas) || (hasScopedFolder && activeTools.length >= 10),
    activeToolNames.has(SWARM_TOOL_NAME),
    activeToolNames.has(PREVIEW_WEBAPP_TOOL_NAME),
  );
  if (localPolicy) parts.push(localPolicy);
  if (extraPromptToolsBlock) {
    parts.push(extraPromptToolsBlock);
  }
  if (extraRuntimeNotes) {
    parts.push(extraRuntimeNotes);
  }
  const filesCatalog =
    sessionKind === 'agent' && hasScopedFolder
      ? ''
      : formatWorkspaceFilesCatalogForPrompt(workspaceFiles, settings.allowAiFileEdits);
  if (filesCatalog) parts.push(filesCatalog);
  if (settings.promptEffortEnabled) {
    const effortPrompt = settings.promptEffortPrompts?.[settings.effortLevel]?.trim();
    if (effortPrompt) {
      parts.push(`[Reasoning Effort: ${settings.effortLevel.toUpperCase()}]\n${effortPrompt}`);
    }
  }
  return parts.join('\n\n');
}

function formatUserMessageWithAttachments(
  rawText: string,
  attachedFiles: AttachedFileAttachment[],
): string {
  if (attachedFiles.length === 0) return rawText;
  const promptBlocks = attachedFiles.map((file) => formatAttachedFileForPrompt(file).promptBlock);
  const joined = promptBlocks.join('\n\n');
  return rawText ? `${rawText}\n\n${joined}` : joined;
}

function mapSessionHistoryTurns(messages: ChatMessage[]): ConversationTurnCandidate[] {
  return messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && !m.isError && m.content.trim())
    .map((m) => {
      let content = m.content;
      if (
        m.role === 'user' &&
        m.attachedFiles &&
        m.attachedFiles.length > 0 &&
        !content.includes('[Attached local file')
      ) {
        content = formatUserMessageWithAttachments(content, m.attachedFiles);
      } else if (m.role === 'assistant') {
        const annotations: string[] = [];
        if (m.toolActivity && m.toolActivity.length > 0) {
          annotations.push(
            `[Tools already executed during that turn: ${m.toolActivity.join('; ')}]`,
          );
        }
        if (m.generatedFiles && m.generatedFiles.length > 0) {
          const fileSummary = m.generatedFiles
            .map((f) => `${f.filename} (${f.language}, ${countLines(f.content)} lines)`)
            .join(', ');
          annotations.push(
            `[Session generated files (use read_attached_chunk to inspect lines, edit_file to patch): ${fileSummary}]`,
          );
        }
        if (annotations.length > 0) {
          content = `${content}\n\n${annotations.join('\n')}`;
        }
      }
      return {
        id: m.id,
        role: m.role as 'user' | 'assistant',
        content,
        ...(m.role === 'user' && m.attachedImages && m.attachedImages.length > 0
          ? { imageUrls: m.attachedImages.map((img) => img.dataUrl) }
          : {}),
      };
    });
}

function takeNextWordChunk(
  queue: string,
  maxWords: number,
  flushPartial: boolean,
): { chunk: string; rest: string } {
  if (!queue) return { chunk: '', rest: '' };
  let cursor = 0;
  let wordsTaken = 0;

  while (cursor < queue.length && wordsTaken < maxWords) {
    const remaining = queue.slice(cursor);
    const match = /^(\s*\S+\s+|\s+)/.exec(remaining);
    if (match) {
      cursor += match[0].length;
      wordsTaken += 1;
    } else {
      if (flushPartial || remaining.length >= 24) {
        cursor = queue.length;
      }
      break;
    }
  }

  return {
    chunk: queue.slice(0, cursor),
    rest: queue.slice(cursor),
  };
}

function buildLivePreviewInspection(
  session: Session | undefined,
  activeModel: ModelProfile | undefined,
  allModels: ModelProfile[],
  memoryNotes: MemoryNote[],
  workspaceFiles: WorkspaceFile[],
  settings: AppSettings,
  composerText: string,
  attachedFiles: AttachedFileAttachment[],
  attachedImages: AttachedImageAttachment[] = [],
  vramTotalBytes?: number | null,
): { inspection: PromptInspection; previewWarning: string | null } {
  const effectiveLimit = getEffectiveContextLimit(
    activeModel,
    getActiveContextLimitOverride(activeModel, settings, vramTotalBytes),
  );
  const templateType = activeModel?.chatTemplate ?? 'ChatML';
  const sessionId = session?.id;

  const nonSummaryNotes = memoryNotes.filter((n) => !n.isSummary);
  const pinnedNotes = getPinnedNotesForPrompt(nonSummaryNotes, sessionId);
  const lastUserMsg = [...(session?.messages ?? [])].reverse().find((m) => m.role === 'user')?.content;
  const rawTitle = session?.title?.trim() ?? '';
  const isDefaultPlaceholderTitle =
    !rawTitle || /^(?:new conversation|new agent session|untitled)$/i.test(rawTitle);
  const queryBasis =
    composerText.trim() ||
    lastUserMsg?.trim() ||
    (!isDefaultPlaceholderTitle ? rawTitle : '');

  const retrievedScored =
    settings.memoryRetrievalEnabled && queryBasis
      ? retrieveMemoryNotes(nonSummaryNotes, {
          query: queryBasis,
          sessionId,
          excludePinned: true,
          requireApproved: true,
          limit: 8,
        })
      : [];

  const summaries = buildSummaryCandidates(memoryNotes, sessionId);
  const historyTurns = mapSessionHistoryTurns(session?.messages ?? []);

  const rawDraft = composerText.trim();
  const previewUserMsg = formatUserMessageWithAttachments(rawDraft, attachedFiles);

  const hasAttachments =
    attachedFiles.length > 0 ||
    Boolean(session?.messages.some((m) => (m.attachedFiles?.length ?? 0) > 0));
  const hasGeneratedFiles = Boolean(session?.messages.some((m) => (m.generatedFiles?.length ?? 0) > 0));
  const previewReadableNames = new Set<string>();
  for (const f of attachedFiles) previewReadableNames.add(f.name.toLowerCase());
  for (const m of session?.messages ?? []) {
    for (const f of m.attachedFiles ?? []) previewReadableNames.add(f.name.toLowerCase());
    for (const g of m.generatedFiles ?? []) previewReadableNames.add(g.filename.toLowerCase());
  }
  for (const wf of workspaceFiles) previewReadableNames.add(wf.filename.toLowerCase());
  const hasTabularFiles =
    attachedFiles.some((f) => isTabularFilename(f.name)) ||
    Boolean(
      session?.messages.some(
        (m) =>
          (m.attachedFiles ?? []).some((f) => isTabularFilename(f.name)) ||
          (m.generatedFiles ?? []).some((g) => isTabularFilename(g.filename)),
      ),
    );
  const canCompareFiles = previewReadableNames.size >= 2;
  const sessionKind: SessionKind = session?.kind ?? 'chat';
  const hasScopedProjectFolder = Boolean(settings.projectTools?.rootDir?.trim());
  const previewAgentProfile = resolveAgentExecutionProfile({
    effectiveContextLimit: effectiveLimit,
    modelId:
      !isInProcessTestProfile(activeModel) && settings.selectedLmModel
        ? settings.selectedLmModel
        : activeModel?.id,
    profileName: activeModel?.name,
    fileSizeBytes: activeModel?.fileSizeBytes,
    ramFootprintMb: activeModel?.ramFootprintMb,
  });
  const baseSelectedTools = selectToolsForPromptBudget(effectiveLimit, {
    hasAttachments,
    hasGeneratedFiles: sessionKind === 'agent' && hasScopedProjectFolder ? false : hasGeneratedFiles,
    hasWorkspaceFiles:
      sessionKind === 'agent' && hasScopedProjectFolder ? false : workspaceFiles.length > 0,
    includeWorkspaceFileTool:
      sessionKind === 'agent' && hasScopedProjectFolder
        ? false
        : hasExplicitWorkspaceFileSaveIntent(rawDraft),
    allowAiFileEdits: settings.allowAiFileEdits,
    sessionKind,
    hasScopedProjectFolder,
    memoryRetrievalEnabled: settings.memoryRetrievalEnabled,
    useCompactToolSchemas: sessionKind === 'agent' ? previewAgentProfile.useCompactToolSchemas : false,
    codeRunnerEnabled: Boolean(settings.codeRunnerEnabled),
    hasTabularFiles,
    canCompareFiles,
    webSearchEnabled: Boolean(settings.webSearch?.enabled),
    allowWebPageFetch: settings.webSearch?.allowPageFetch !== false,
    generateImageEnabled: Boolean(settings.localImage?.enabled),
  });
  const optInSelectedTools =
    effectiveLimit >= 1024
      ? selectOptInLocalAndMcpTools(settings, sessionKind, {
          profile: previewAgentProfile,
          modelContextLimit: effectiveLimit,
          includeSwarm: canEnableSwarmTool(settings, activeModel),
          swarmWorkerOptions: listAvailableSwarmWorkers(settings, allModels),
          activeModelId: activeModel?.id,
        }).definitions
      : [];
  const selectedTools = [...baseSelectedTools, ...optInSelectedTools];

  const previewCoreInstruction = buildEffectiveCoreInstruction(
    settings,
    selectedTools,
    workspaceFiles,
    sessionKind,
    sessionKind === 'agent' ? previewAgentProfile : undefined,
  );
  const previewPartition = calculateBudgetPartition(
    effectiveLimit,
    settings.outputReservePct,
    settings.safetyMarginPct,
  );
  const previewCoreAndToolsTokens =
    estimateTokensConservative(previewCoreInstruction) +
    (selectedTools.length > 0 ? estimateTokensConservative(JSON.stringify(selectedTools)) : 0);
  const previewHistoryCompaction =
    sessionKind === 'agent'
      ? compactAgentSessionHistoryIfNeeded(historyTurns, {
          promptBudget: previewPartition.ok
            ? previewPartition.partition.promptBudget
            : effectiveLimit,
          coreAndToolsTokens: previewCoreAndToolsTokens,
          currentUserTokens: estimateTokensConservative(previewUserMsg),
          sessionMessages: session?.messages,
          taskGoal: session?.taskGoal,
          activePlan: session?.activePlan,
        })
      : { compacted: false, turns: historyTurns, compactedTurnCount: 0, tokensSaved: 0 };
  const previewSummaries = previewHistoryCompaction.checkpointSummary
    ? [previewHistoryCompaction.checkpointSummary, ...summaries]
    : summaries;

  const candidates: AssemblyCandidates = {
    coreInstruction: previewCoreInstruction,
    currentUserMessage: previewUserMsg,
    ...(attachedImages.length > 0
      ? { currentUserImageUrls: attachedImages.map((img) => img.dataUrl) }
      : {}),
    pinnedFacts: pinnedNotes.map((n) => ({
      id: n.id,
      title: n.title,
      content: n.content,
      sourceReference: n.sourceReference,
    })),
    taskState:
      session?.taskGoal || (session?.activePlan && session.activePlan.length > 0)
        ? {
            ...(session?.taskGoal ? { goal: session.taskGoal } : {}),
            ...(session?.activePlan && session.activePlan.length > 0
              ? { planSteps: session.activePlan }
              : {}),
          }
        : undefined,
    retrievedMemories: retrievedScored.map((s) => ({
      id: s.note.id,
      title: s.note.title,
      excerpt: s.note.content,
      sourceMessageId: s.note.sourceMessageIds[0],
      relevanceScore: s.finalScore,
      isPinned: false,
    })),
    conversationTurns: previewHistoryCompaction.turns,
    summaries: previewSummaries,
    ...(selectedTools.length > 0 ? { tools: selectedTools } : {}),
  };

  const result = assembleContext(candidates, {
    modelContextLimit: effectiveLimit,
    outputReservePct: settings.outputReservePct,
    safetyMarginPct: settings.safetyMarginPct,
    templateType,
    allowEmptyUserMessage: true,
    stickyTrimBeforeTurnId: session?.trimmedBeforeTurnId,
  });

  if (result.ok) {
    return { inspection: result.inspection, previewWarning: null };
  }

  if (result.overflowInspection) {
    return { inspection: result.overflowInspection, previewWarning: result.message };
  }

  // Fallback inspection solely for read-only idle preview if user shrinks slider below pinned rules
  const fallback = assembleContext(
    {
      coreInstruction: CORE_SYSTEM_INSTRUCTION,
      currentUserMessage: '',
      pinnedFacts: [],
      retrievedMemories: [],
      conversationTurns: [],
      summaries: [],
    },
    {
      modelContextLimit: Math.max(512, effectiveLimit),
      outputReservePct: Math.min(50, Math.max(5, settings.outputReservePct)),
      safetyMarginPct: Math.min(25, Math.max(2, settings.safetyMarginPct)),
      templateType,
      allowEmptyUserMessage: true,
    },
  );
  if (fallback.ok) {
    return { inspection: fallback.inspection, previewWarning: result.message };
  }
  const emergency = assembleContext(
    {
      coreInstruction: '',
      currentUserMessage: '',
      pinnedFacts: [],
      retrievedMemories: [],
      conversationTurns: [],
      summaries: [],
    },
    {
      modelContextLimit: 2048,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType,
      allowEmptyUserMessage: true,
    },
  );
  if (emergency.ok) {
    return { inspection: emergency.inspection, previewWarning: result.message };
  }
  throw new Error(fallback.message);
}

export const App: React.FC = () => {
  const loggerRef = useRef<DiagnosticLogger | null>(null);
  if (!loggerRef.current) {
    loggerRef.current = new DiagnosticLogger('disabled');
  }
  const logger = loggerRef.current;

  const urlPinnedAccountId = useMemo(() => getUrlPinnedAccountId(), []);
  const [activeAccountId, setActiveAccountId] = useState<string>(() => getActiveAccountId());
  const activeAccountIdRef = useRef<string>(activeAccountId);
  activeAccountIdRef.current = activeAccountId;
  // Tracks which account `workspaceRef.current` actually belongs to, preventing cross-account writes during switches.
  const workspaceAccountIdRef = useRef<string>(activeAccountId);
  const [accounts, setAccounts] = useState<WorkspaceAccountInfo[]>(() => [
    { id: DEFAULT_ACCOUNT_ID, label: 'Personal', isTest: false, createdAt: 0 },
    { id: TEST_ACCOUNT_ID, label: 'Test Account', isTest: true, createdAt: 0 },
  ]);

  const [vaultLocked, setVaultLocked] = useState<boolean>(() => isVaultSealed(getActiveAccountId()));
  const [vaultModeActive, setVaultModeActive] = useState<boolean>(() => isVaultModeActive());
  const [bannerError, setBannerError] = useState<string | null>(null);
  const initialStorageWarningRef = useRef<string | null>(null);
  const lastHydratedWorkspaceRef = useRef<PersistedWorkspace | null>(null);
  const reconciledAccountOnBootRef = useRef(false);
  const initialSyncCompletedRef = useRef(false);

  const [workspace, setWorkspace] = useState<PersistedWorkspace>(() => {
    const acctId = getActiveAccountId();
    if (isVaultSealed(acctId)) {
      const starter = createWorkspaceStarterForAccount(acctId);
      lastHydratedWorkspaceRef.current = starter;
      return starter;
    }
    const loaded = loadUnsealedWorkspace(logger, acctId);
    if (loaded.storageWarning) {
      initialStorageWarningRef.current = loaded.storageWarning;
    }
    lastHydratedWorkspaceRef.current = loaded.workspace;
    return loaded.workspace;
  });

  useEffect(() => {
    if (initialStorageWarningRef.current) {
      setBannerError(initialStorageWarningRef.current);
      initialStorageWarningRef.current = null;
    }
  }, []);

  // Hydrate from IndexedDB overflow storage when localStorage was evicted or exceeded quota
  useEffect(() => {
    if (vaultLocked) return;
    let active = true;
    const targetAcct = activeAccountId;
    void hydrateWorkspaceFromIdb(logger, targetAcct).then((res) => {
      if (
        !active ||
        !res.hydrated ||
        generatingSessionIdRef.current ||
        activeAccountIdRef.current !== targetAcct
      ) {
        return;
      }
      workspaceAccountIdRef.current = targetAcct;
      lastHydratedWorkspaceRef.current = res.workspace;
      setWorkspace(res.workspace);
      applyThemeToDocument(res.workspace.settings.theme, {
        fontFamily: res.workspace.settings.fontFamily,
        fontSize: res.workspace.settings.fontSize,
      });
    });
    return () => {
      active = false;
    };
  }, [activeAccountId, vaultLocked, logger]);

  const [currentTab, setCurrentTab] = useState<WorkspaceBaseTab>('chat');
  const [activeOverlay, setActiveOverlay] = useState<WorkspaceOverlayKind | null>(null);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showCreateProjectModal, setShowCreateProjectModal] = useState(false);
  const [rightSidebarTab, setRightSidebarTab] = useState<RightSidebarTab>('context');
  const [sidebarLayout, setSidebarLayout] = useState<SidebarLayoutState>(() =>
    loadSidebarLayoutState(),
  );
  const [compactSidebarSize, setCompactSidebarSize] = useState<CompactSidebarSize>(() =>
    loadCompactSidebarSize(),
  );
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440,
  );
  const [viewportHeight, setViewportHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 900,
  );
  const [mobileDrawer, setMobileDrawer] = useState<'none' | 'left' | 'right'>('none');
  const [imageLibrary, setImageLibrary] = useState<GeneratedImageArtifact[]>([]);
  const imageLibraryRef = useRef<GeneratedImageArtifact[]>([]);
  imageLibraryRef.current = imageLibrary;
  const [discoveredImageModels, setDiscoveredImageModels] = useState<LocalImageModelProfile[]>([]);
  const [requestedModelsTab, setRequestedModelsTab] = useState<'gguf' | 'image' | 'servers' | undefined>(undefined);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const sdServerWarmRef = useRef(false);

  const refreshImageLibrary = useCallback(async (acctId?: string) => {
    try {
      const targetAcct = acctId ?? activeAccountIdRef.current;
      const res = await fetchGeneratedImageLibraryApi(targetAcct);
      if (res.ok && Array.isArray(res.images)) {
        setImageLibrary(res.images);
      }
    } catch {
      // ignore offline/SSR
    }
  }, []);

  useEffect(() => {
    void refreshImageLibrary(activeAccountId);
  }, [activeAccountId, refreshImageLibrary]);

  const resolveActiveImageModel = useCallback(async (): Promise<LocalImageModelProfile | null> => {
    const imgSettings = workspaceRef.current.settings.localImage;
    let pool = discoveredImageModels;
    if (!pool.length) {
      const scanRes = await scanLocalImageModelsApi({
        imageModelsDir: imgSettings?.modelsDir,
        llmModelsDir: workspaceRef.current.settings.localGguf?.modelsDir,
      }).catch(() => null);
      if (scanRes?.ok && scanRes.models.length > 0) {
        pool = scanRes.models;
        setDiscoveredImageModels(pool);
      }
    }
    if (!pool.length) return null;
    if (imgSettings?.selectedModelId) {
      const match = pool.find((m) => m.id === imgSettings.selectedModelId);
      if (match) return match;
    }
    return pool[0];
  }, [discoveredImageModels]);

  const handleDeleteGeneratedImage = useCallback(async (imageId: string) => {
    const res = await deleteGeneratedImageApi(activeAccountIdRef.current, imageId).catch(() => null);
    if (!res?.ok) {
      setBannerError(res?.error || 'Could not delete generated image.');
      return;
    }
    setImageLibrary((prev) => prev.filter((img) => img.id !== imageId));
    setWorkspace((prev) => ({
      ...prev,
      sessions: prev.sessions.map((s) => ({
        ...s,
        messages: s.messages.map((m) =>
          m.generatedImages?.some((img) => img.id === imageId)
            ? { ...m, generatedImages: m.generatedImages.filter((img) => img.id !== imageId) }
            : m,
        ),
      })),
    }));
  }, []);

  const handleSaveGeneratedImageToProject = useCallback(
    async (image: GeneratedImageArtifact) => {
      const rootDir = workspaceRef.current.settings.projectTools?.rootDir?.trim() ?? '';
      if (!rootDir) {
        return { ok: false, error: 'Set a project folder in Agent mode first.' };
      }
      const res = await saveGeneratedImageToProjectApi({
        accountId: activeAccountIdRef.current,
        imageId: image.id,
        projectRootDir: rootDir,
        relativePath: image.filename,
      });
      if (res.ok) {
        setBannerError(null);
        logger.info('images', `Saved ${image.filename} to ${res.relativePath ?? rootDir}`);
      } else {
        setBannerError(res.error || 'Could not save image to project folder.');
      }
      return res;
    },
    [logger],
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      const nextWidth = window.innerWidth;
      const nextHeight = window.innerHeight;
      setViewportWidth(nextWidth);
      setViewportHeight(nextHeight);
      if (nextWidth >= 900) {
        setMobileDrawer('none');
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isCompactViewport = viewportWidth < 900;
  const effectiveLeftOpen = isCompactViewport ? mobileDrawer === 'left' : sidebarLayout.leftOpen;
  const effectiveRightOpen = isCompactViewport ? mobileDrawer === 'right' : sidebarLayout.rightOpen;

  useEffect(() => {
    saveSidebarLayoutState(sidebarLayout);
  }, [sidebarLayout]);

  useEffect(() => {
    saveCompactSidebarSize(compactSidebarSize);
  }, [compactSidebarSize]);

  const handleToggleLeftSidebar = useCallback(() => {
    if (isCompactViewport) {
      setMobileDrawer((prev) => (prev === 'left' ? 'none' : 'left'));
      return;
    }
    setSidebarLayout((prev) => ({ ...prev, leftOpen: !prev.leftOpen }));
  }, [isCompactViewport]);

  const handleToggleRightSidebar = useCallback(() => {
    if (isCompactViewport) {
      setMobileDrawer((prev) => (prev === 'right' ? 'none' : 'right'));
      return;
    }
    setSidebarLayout((prev) => ({ ...prev, rightOpen: !prev.rightOpen }));
  }, [isCompactViewport]);

  const handleResizeLeftSidebar = useCallback((nextWidth: number) => {
    setSidebarLayout((prev) => ({
      ...prev,
      leftWidth: clampLeftSidebarWidth(nextWidth),
    }));
  }, []);

  const handleResizeRightSidebar = useCallback((nextWidth: number) => {
    setSidebarLayout((prev) => ({
      ...prev,
      rightWidth: clampRightSidebarWidth(nextWidth),
    }));
  }, []);

  const handleResizeCompactDimensions = useCallback(
    (dims: { width?: number; height?: number | null }) => {
      const leftOccupied = effectiveLeftOpen ? sidebarLayout.leftWidth + 24 : 24;
      const maxWidth = Math.max(RIGHT_SIDEBAR_MIN, viewportWidth - leftOccupied - 340);
      const maxHeight = Math.max(COMPACT_SIDEBAR_MIN_HEIGHT, viewportHeight - 104);
      setCompactSidebarSize((prev) => ({
        width:
          dims.width !== undefined
            ? clampCompactSidebarWidth(dims.width, maxWidth)
            : prev.width,
        height:
          dims.height !== undefined
            ? clampCompactSidebarHeight(dims.height, maxHeight)
            : prev.height,
      }));
    },
    [effectiveLeftOpen, sidebarLayout.leftWidth, viewportHeight, viewportWidth],
  );
  const [composerText, setComposerText] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<AttachedFileAttachment[]>([]);
  const [attachedImages, setAttachedImages] = useState<AttachedImageAttachment[]>([]);
  const [hoveredSegment, setHoveredSegment] = useState<ContextSegmentKey | null>(null);
  const [showPromptInspector, setShowPromptInspector] = useState(false);
  const [activeSources, setActiveSources] = useState<string[] | null>(null);
  const [activeDiffReview, setActiveDiffReview] = useState<{
    changes: MessageFileChange[];
    initialPath?: string;
  } | null>(null);
  const [filePreviewWidth, setFilePreviewWidth] = useState<number>(FILE_PREVIEW_DEFAULT_WIDTH);
  const handleResizeFilePreview = useCallback((nextWidth: number) => {
    setFilePreviewWidth(
      Math.max(FILE_PREVIEW_MIN_WIDTH, Math.min(FILE_PREVIEW_MAX_WIDTH, Math.round(nextWidth))),
    );
  }, []);
  const [swarmInspectorWidth, setSwarmInspectorWidth] = useState<number>(540);
  const handleResizeSwarmInspector = useCallback((nextWidth: number) => {
    setSwarmInspectorWidth(Math.max(380, Math.min(980, Math.round(nextWidth))));
  }, []);
  const [previewFile, setPreviewFile] = useState<{
    file: GeneratedFileArtifact;
    sessionId: string;
    workspaceFileId?: string;
    explorerPath?: string;
  } | null>(null);
  const [activeSwarmInspector, setActiveSwarmInspector] = useState<{
    sessionId: string;
    messageId: string;
    runId?: string;
  } | null>(null);
  const [liveWebApps, setLiveWebApps] = useState<LiveWebAppSession[]>([]);
  const [activeWebAppId, setActiveWebAppId] = useState<string | null>(null);
  const [webAppPanelOpen, setWebAppPanelOpen] = useState(false);
  const [webAppPanelWidth, setWebAppPanelWidth] = useState<number>(WEBAPP_PANEL_DEFAULT_WIDTH);
  const handleResizeWebAppPanel = useCallback((nextWidth: number) => {
    setWebAppPanelWidth(
      Math.max(WEBAPP_PANEL_MIN_WIDTH, Math.min(WEBAPP_PANEL_MAX_WIDTH, Math.round(nextWidth))),
    );
  }, []);
  const liveWebAppsRef = useRef<LiveWebAppSession[]>([]);
  liveWebAppsRef.current = liveWebApps;
  const [agentTreeRefreshSeq, setAgentTreeRefreshSeq] = useState(0);
  const [lastTurnInspection, setLastTurnInspection] = useState<PromptInspection | null>(null);
  const [measuredPromptTokensBySession, setMeasuredPromptTokensBySession] = useState<
    Record<string, { serverTokens: number; estimatedTokens: number }>
  >({});
  const [workerStatus, setWorkerStatus] = useState<WorkerStatus>({ state: 'unloaded' });
  const [generatingSessionId, setGeneratingSessionId] = useState<string | null>(null);
  const [queuedRequest, setQueuedRequest] = useState<{
    sessionId: string;
    rawInput: string;
    attachedFiles: AttachedFileAttachment[];
    attachedImages?: AttachedImageAttachment[];
  } | null>(null);
  const [pendingToolApproval, setPendingToolApproval] = useState<PendingToolApproval | null>(null);
  const pendingToolApprovalResolverRef = useRef<
    ((decision: 'allow' | 'deny' | 'cancel') => void) | null
  >(null);
  const activeRunCheckAbortRef = useRef<AbortController | null>(null);
  const activeSwarmAbortRef = useRef<AbortController | null>(null);
  const [liveTokensPerSecond, setLiveTokensPerSecond] = useState<number | null>(null);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [ggufRuntimeStatus, setGgufRuntimeStatus] = useState<LocalGgufRuntimeStatus | null>(null);
  const [detectedVramTotalBytes, setDetectedVramTotalBytes] = useState<number | null>(null);
  const detectedVramTotalBytesRef = useRef<number | null>(null);
  detectedVramTotalBytesRef.current = detectedVramTotalBytes;
  useEffect(() => {
    if (typeof fetch !== 'function') return;
    let cancelled = false;
    void (async () => {
      try {
        const resp = await fetch('/api/system/metrics', { method: 'GET' });
        if (!resp.ok) return;
        const json = (await resp.json().catch(() => null)) as {
          metrics?: { vram?: { totalBytes?: number } | null };
        } | null;
        const total = json?.metrics?.vram?.totalBytes;
        if (!cancelled && typeof total === 'number' && Number.isFinite(total) && total > 0) {
          setDetectedVramTotalBytes(total);
        }
      } catch {
        // Optional hardware detection; Auto falls back cleanly to model size / native window.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const [isScanningGguf, setIsScanningGguf] = useState(false);
  const [ggufScanNotice, setGgufScanNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [availableMmprojFiles, setAvailableMmprojFiles] = useState<
    Array<{ path: string; relativePath: string; filename: string; sizeBytes: number }>
  >([]);
  const bootedGgufScanRef = useRef(false);
  const [diagnosticEntries, setDiagnosticEntries] = useState<DiagnosticEntry[]>(() =>
    logger.getEntries(),
  );
  const [requestedMemoryFilter, setRequestedMemoryFilter] = useState<{
    filter: MemoryFilter;
    seq: number;
  } | null>(null);
  const [requestedSettingsCategory, setRequestedSettingsCategory] = useState<{
    category: SettingsCategoryId;
    seq: number;
  } | null>(null);
  const manuallyUnloadedRef = useRef(false);
  const pausedQueueOnStopRef = useRef(false);
  const activeDripCleanupRef = useRef<(() => void) | null>(null);
  const pendingUnloadRef = useRef<Promise<unknown> | null>(null);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const handleOpenProjectFileByPath = useCallback(
    async (relPath: string, explicitSessionId?: string) => {
      const cleanPath = relPath.trim();
      if (!cleanPath) return;
      const ws = workspaceRef.current;
      const sessionId =
        explicitSessionId ||
        (currentTab === 'agent' ? ws.activeAgentSessionId : ws.activeSessionId) ||
        ws.activeSessionId;
      const rootDir = ws.settings.projectTools?.rootDir?.trim() ?? '';

    if (rootDir) {
      try {
        const res = await readProjectFileFullApi({ rootDir, path: cleanPath });
        if (res.ok && typeof res.content === 'string') {
          const filename = getDisplayBasename(res.path || cleanPath);
          const artifact: GeneratedFileArtifact = {
            id: `proj_${res.path || cleanPath}`,
            filename,
            title: formatTitleFromFilename(filename),
            language: inferLanguageFromFilename(res.path || cleanPath),
            content: res.content,
            createdAt: Date.now(),
          };
          setPreviewFile({
            file: artifact,
            sessionId,
            explorerPath: res.path || cleanPath,
          });
          return;
        }
      } catch {
        // Fall through to workspace/session generated file lookup
      }
    }

    const basenameLower = getDisplayBasename(cleanPath).toLowerCase();
    const matchedWf = ws.workspaceFiles.find(
      (wf) =>
        wf.filename.toLowerCase() === cleanPath.toLowerCase() ||
        wf.filename.toLowerCase() === basenameLower,
    );
    if (matchedWf) {
      setPreviewFile({
        file: workspaceFileToArtifact(matchedWf),
        sessionId,
        workspaceFileId: matchedWf.id,
      });
      return;
    }

    const currSession = ws.sessions.find((s) => s.id === sessionId);
    if (currSession) {
      for (let i = currSession.messages.length - 1; i >= 0; i -= 1) {
        const gen = currSession.messages[i].generatedFiles?.find(
          (f) =>
            f.filename.toLowerCase() === cleanPath.toLowerCase() ||
            f.filename.toLowerCase() === basenameLower,
        );
        if (gen) {
          setPreviewFile({ file: gen, sessionId });
          return;
        }
      }
    }
  }, [currentTab]);

  const openWebAppInSidebar = useCallback(
    (app: LiveWebAppSession, autoOpen = true) => {
      setLiveWebApps((prev) => {
        const filtered = prev.filter(
          (item) =>
            item.id !== app.id &&
            !(
              item.rootDir === app.rootDir &&
              item.command === app.command &&
              item.status !== 'running'
            ),
        );
        return [...filtered, app];
      });
      if (autoOpen) {
        setActiveWebAppId(app.id);
        setWebAppPanelOpen(true);
        setPreviewFile(null);
        setActiveSwarmInspector(null);
        if (isCompactViewport) {
          setMobileDrawer('right');
        } else {
          setSidebarLayout((prev) => ({
            ...prev,
            rightOpen: true,
          }));
        }
      } else {
        setActiveWebAppId((curr) => curr ?? app.id);
      }
    },
    [isCompactViewport],
  );
  const openWebAppInSidebarRef = useRef(openWebAppInSidebar);
  openWebAppInSidebarRef.current = openWebAppInSidebar;

  const handleCloseWebApp = useCallback(
    (id: string) => {
      void stopWebAppPreviewApi(id).catch(() => {});
      setLiveWebApps((prev) => {
        const next = prev.filter((item) => item.id !== id);
        if (activeWebAppId === id) {
          const fallback = next[next.length - 1]?.id ?? null;
          setActiveWebAppId(fallback);
        }
        if (next.length === 0) {
          setWebAppPanelOpen(false);
        }
        return next;
      });
    },
    [activeWebAppId],
  );

  const handleRestartWebApp = useCallback(
    async (app: LiveWebAppSession) => {
      const res = await startWebAppPreviewApi({
        command: app.command === 'static-server' ? '' : app.command,
        rootDir: app.rootDir && !app.rootDir.includes('lowcon-webapp-') ? app.rootDir : '',
        entryPath: app.entryPath,
        title: app.title,
        approved: true,
      });
      if (res.ok && res.app) {
        const restarted = res.app;
        setLiveWebApps((prev) => {
          const withoutOld = prev.filter((item) => item.id !== app.id && item.id !== restarted.id);
          return [...withoutOld, restarted];
        });
        setActiveWebAppId(restarted.id);
        setWebAppPanelOpen(true);
      } else {
        setBannerError(res.error || 'Could not restart web app server.');
      }
    },
    [],
  );

  const handleOpenHtmlFileInLocalhost = useCallback(
    async (file: GeneratedFileArtifact) => {
      const ws = workspaceRef.current;
      const rootDir =
        previewFile?.explorerPath && ws.settings.projectTools?.rootDir?.trim()
          ? ws.settings.projectTools.rootDir.trim()
          : '';
      const entryPath = previewFile?.explorerPath
        ? `/${previewFile.explorerPath.replace(/^\/+/, '')}`
        : `/${file.filename.replace(/^\/+/, '')}`;
      const res = await startWebAppPreviewApi({
        rootDir,
        sessionFiles: rootDir ? [] : [{ filename: file.filename, content: file.content }],
        entryPath,
        title: file.title || file.filename,
        approved: true,
      });
      if (res.ok && res.app) {
        openWebAppInSidebar(res.app, true);
      } else {
        setBannerError(res.error || 'Could not start localhost preview server.');
      }
    },
    [openWebAppInSidebar, previewFile],
  );

  const handleWebAppConsoleEntry = useCallback((id: string, entry: WebAppConsoleEntry) => {
    const updateList = (prev: LiveWebAppSession[]) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              consoleEntries: mergeWebAppConsoleEntries(item.consoleEntries, [entry]),
            }
          : item,
      );
    liveWebAppsRef.current = updateList(liveWebAppsRef.current);
    setLiveWebApps(updateList);
  }, []);

  const handleClearWebAppConsole = useCallback((id: string) => {
    const clearList = (prev: LiveWebAppSession[]) =>
      prev.map((item) => (item.id === id ? { ...item, consoleEntries: [] } : item));
    liveWebAppsRef.current = clearList(liveWebAppsRef.current);
    setLiveWebApps(clearList);
    void clearWebAppConsoleApi(id).catch(() => {});
  }, []);

  useEffect(() => {
    const subscribe = window.lowconDesktop?.onWebAppConsole;
    if (typeof subscribe !== 'function') return;
    return subscribe((payload) => {
      if (!payload || typeof payload.origin !== 'string' || typeof payload.message !== 'string') {
        return;
      }
      const match = liveWebAppsRef.current.find((app) => app.baseUrl === payload.origin);
      if (!match) return;
      handleWebAppConsoleEntry(match.id, {
        level: payload.level === 'warning' ? 'warning' : 'error',
        message: payload.message,
        source: payload.source,
        line: payload.line,
        timestamp: payload.timestamp,
      });
    });
  }, [handleWebAppConsoleEntry]);

  const hasRunningWebApp = liveWebApps.some(
    (app) => app.status === 'running' || app.status === 'starting',
  );

  useEffect(() => {
    if (!hasRunningWebApp) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await listWebAppPreviewsApi();
        if (cancelled || !res.ok || !Array.isArray(res.apps)) return;
        const byId = new Map(res.apps.map((item) => [item.id, item]));
        setLiveWebApps((prev) =>
          prev.map((item) => {
            const live = byId.get(item.id);
            if (!live) {
              return item.status === 'running' || item.status === 'starting'
                ? { ...item, status: 'stopped' }
                : item;
            }
            const nextConsole =
              Array.isArray(live.consoleEntries) && live.consoleEntries.length > 0
                ? mergeWebAppConsoleEntries(item.consoleEntries, live.consoleEntries)
                : item.consoleEntries;
            return {
              ...item,
              status: live.status,
              exitCode: live.exitCode,
              error: live.error,
              logs: live.logs,
              consoleEntries: nextConsole,
            };
          }),
        );
      } catch {
        // Ignore transient status polling error
      }
    };
    const timer = setInterval(() => {
      void poll();
    }, 2500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hasRunningWebApp]);

  useEffect(() => {
    let unloadedForExit = false;
    const handleExitUnload = () => {
      if (unloadedForExit) return;
      unloadedForExit = true;
      if (persistDebounceTimerRef.current) {
        clearTimeout(persistDebounceTimerRef.current);
        persistDebounceTimerRef.current = null;
      }
      if (
        initialSyncCompletedRef.current &&
        !vaultLockedRef.current &&
        !isVaultModeActive() &&
        workspaceAccountIdRef.current === activeAccountIdRef.current
      ) {
        flushUnsealedWorkspaceOnExit(workspaceRef.current, activeAccountIdRef.current);
      }
      controllerRef.current?.cancelGeneration();
      controllerRef.current?.unloadModel();

      const settings = workspaceRef.current.settings;
      const candidateModels = [
        settings.selectedLmModel,
        ...settings.connectedLmModels,
      ].filter((m) => typeof m === 'string' && m.trim().length > 0);
      if (
        candidateModels.length > 0 ||
        settings.lmStudioEndpoint.trim() ||
        settings.activeBackendType === 'lowcon_local'
      ) {
        void unloadLocalLmModels(settings.lmStudioEndpoint, candidateModels, {
          beacon: true,
          backendType: settings.activeBackendType,
        });
      }
      if (liveWebAppsRef.current.length > 0 && typeof fetch === 'function') {
        try {
          void fetch('/api/project/webapp/stop-all', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
            keepalive: true,
          }).catch(() => {});
        } catch {
          // Ignore keepalive unload errors
        }
      }
    };

    window.addEventListener('pagehide', handleExitUnload);
    window.addEventListener('beforeunload', handleExitUnload);
    return () => {
      window.removeEventListener('pagehide', handleExitUnload);
      window.removeEventListener('beforeunload', handleExitUnload);
      activeDripCleanupRef.current?.();
    };
  }, []);

  // Subscribe to diagnostic logger updates and apply active theme + typography variables
  useEffect(() => {
    const typography = {
      fontFamily: workspace.settings.fontFamily,
      fontSize: workspace.settings.fontSize,
    };
    void loadFontFamilyStylesheets(typography.fontFamily);
    applyThemeToDocument(workspace.settings.theme, typography);
    if (!vaultLocked) {
      saveThemePreference(workspace.settings.theme);
      saveTypographyPreference(typography);
    } else {
      setActiveOverlay(null);
    }
  }, [
    workspace.settings.theme,
    workspace.settings.fontFamily,
    workspace.settings.fontSize,
    vaultLocked,
  ]);

  useEffect(() => {
    logger.setLevel(workspace.settings.diagnosticLevel);
  }, [logger, workspace.settings.diagnosticLevel]);

  useEffect(() => {
    return logger.subscribe(() => {
      setDiagnosticEntries(logger.getEntries());
    });
  }, [logger]);

  // Persistent inference worker controller
  const controllerRef = useRef<InferenceController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new InferenceController(logger, (nextStatus) => {
      setWorkerStatus(nextStatus);
    });
  }

  // Auto-load active model into worker whenever workspace unlocks or active model/profile changes
  const activeModel = useMemo(
    () =>
      workspace.models.find((m) => m.id === workspace.activeModelId) ?? workspace.models[0],
    [workspace.models, workspace.activeModelId],
  );

  const activeChatSession = useMemo(
    () =>
      workspace.sessions.find(
        (s) => s.id === workspace.activeSessionId && (s.kind ?? 'chat') === 'chat',
      ) ??
      workspace.sessions.find((s) => (s.kind ?? 'chat') === 'chat') ??
      workspace.sessions[0],
    [workspace.sessions, workspace.activeSessionId],
  );

  const activeAgentSession = useMemo(
    () =>
      workspace.sessions.find(
        (s) => s.id === workspace.activeAgentSessionId && s.kind === 'agent',
      ) ?? workspace.sessions.find((s) => s.kind === 'agent'),
    [workspace.sessions, workspace.activeAgentSessionId],
  );

  const activeSession =
    currentTab === 'agent' ? (activeAgentSession ?? activeChatSession) : activeChatSession;

  const agentProjects = useMemo(
    () => workspace.agentProjects ?? [],
    [workspace.agentProjects],
  );

  const activeAgentProjectId = useMemo(() => {
    if (activeAgentSession?.projectId && agentProjects.some((p) => p.id === activeAgentSession.projectId)) {
      return activeAgentSession.projectId;
    }
    const rootDir = workspace.settings.projectTools?.rootDir?.trim();
    if (!rootDir) return undefined;
    const key = normalizeProjectPathKey(rootDir);
    return agentProjects.find((p) => normalizeProjectPathKey(p.rootDir) === key)?.id;
  }, [activeAgentSession?.projectId, agentProjects, workspace.settings.projectTools?.rootDir]);

  useEffect(() => {
    if (vaultLocked || !activeModel || !controllerRef.current || manuallyUnloadedRef.current) return;
    const loaded = controllerRef.current.getLoadedModel();
    const effectiveCtx = getEffectiveContextLimit(
      activeModel,
      getActiveContextLimitOverride(activeModel, workspace.settings, detectedVramTotalBytes),
    );
    const shouldReload =
      !loaded ||
      loaded.id !== activeModel.id ||
      loaded.backendType !== activeModel.backendType ||
      loaded.filePath !== activeModel.filePath ||
      loaded.chatTemplate !== activeModel.chatTemplate ||
      (loaded.contextOverride ?? loaded.contextLimit) !== effectiveCtx;

    if (shouldReload && controllerRef.current.getStatus().state !== 'generating') {
      const res = controllerRef.current.loadModel({
        ...activeModel,
        contextOverride: effectiveCtx,
      });
      if (!res.ok) {
        setBannerError(res.error);
      }
    }
  }, [
    vaultLocked,
    activeModel,
    workspace.settings.contextLimitOverride,
    workspace.settings.contextLimitMode,
    workspace.settings.localGguf,
    detectedVramTotalBytes,
  ]);

  // Persist workspace reliably without thrashing JSON.stringify / storage on every streamed token
  const persistDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPersistedAtRef = useRef<number>(Date.now());
  const vaultLockedRef = useRef(vaultLocked);
  vaultLockedRef.current = vaultLocked;
  const generatingSessionIdRef = useRef(generatingSessionId);
  generatingSessionIdRef.current = generatingSessionId;

  useEffect(() => {
    if (vaultLocked || !initialSyncCompletedRef.current) return;
    if (workspace === lastHydratedWorkspaceRef.current) return;
    if (workspaceAccountIdRef.current !== activeAccountIdRef.current) return;
    let cancelled = false;
    const isStreaming = generatingSessionId !== null;
    const elapsedSinceSave = Date.now() - lastPersistedAtRef.current;
    const delayMs = isStreaming ? (elapsedSinceSave >= 4500 ? 180 : 1200) : 120;

    if (persistDebounceTimerRef.current) {
      clearTimeout(persistDebounceTimerRef.current);
    }
    const scheduledAcct = activeAccountIdRef.current;
    persistDebounceTimerRef.current = setTimeout(() => {
      persistDebounceTimerRef.current = null;
      if (
        workspaceAccountIdRef.current !== scheduledAcct ||
        activeAccountIdRef.current !== scheduledAcct
      ) {
        return;
      }
      lastPersistedAtRef.current = Date.now();
      void persistActiveWorkspace(workspaceRef.current, logger, scheduledAcct).then((res) => {
        if (!cancelled && !res.ok) {
          setBannerError(res.error);
        }
      });
    }, delayMs);

    return () => {
      cancelled = true;
    };
  }, [workspace, vaultLocked, generatingSessionId, activeAccountId, logger]);

  // Sync shared disk workspace (isolated per account across `.bat` and `.exe`) on boot, unlock, focus & visibility
  useEffect(() => {
    let active = true;
    const runSync = async () => {
      if (generatingSessionIdRef.current) return;

      // Refresh account list from local server and reconcile active account on boot (respecting ?account= URL override)
      const acctData = await fetchWorkspaceAccountsApi();
      if (!active) return;
      if (acctData) {
        setAccounts(acctData.accounts);
        if (!reconciledAccountOnBootRef.current) {
          reconciledAccountOnBootRef.current = true;
          if (
            !urlPinnedAccountId &&
            acctData.activeAccountId &&
            acctData.activeAccountId !== activeAccountIdRef.current
          ) {
            if (persistDebounceTimerRef.current) {
              clearTimeout(persistDebounceTimerRef.current);
              persistDebounceTimerRef.current = null;
            }
            initialSyncCompletedRef.current = false;
            clearActiveVaultKey();
            const nextId = persistSelectedAccountId(acctData.activeAccountId);
            activeAccountIdRef.current = nextId;
            setActiveAccountId(nextId);
            setPreviewFile(null);
            setLastTurnInspection(null);
            setActiveOverlay(null);
            setBannerError(null);

            if (isVaultSealed(nextId)) {
              const starter = createWorkspaceStarterForAccount(nextId);
              workspaceAccountIdRef.current = nextId;
              workspaceRef.current = starter;
              lastHydratedWorkspaceRef.current = starter;
              setWorkspace(starter);
              setVaultModeActive(true);
              setVaultLocked(true);
              await syncSealedVaultWhenLocked(nextId);
              initialSyncCompletedRef.current = true;
              return;
            }

            const loaded = loadUnsealedWorkspace(logger, nextId);
            workspaceAccountIdRef.current = nextId;
            workspaceRef.current = loaded.workspace;
            lastHydratedWorkspaceRef.current = loaded.workspace;
            setVaultModeActive(false);
            setVaultLocked(false);
            setWorkspace(loaded.workspace);
            const synced = await syncWorkspaceWithServer(loaded.workspace, logger, nextId);
            if (!active || activeAccountIdRef.current !== nextId) return;
            if ('vaultSealedFromServer' in synced && synced.vaultSealedFromServer) {
              const starter = createWorkspaceStarterForAccount(nextId);
              workspaceAccountIdRef.current = nextId;
              workspaceRef.current = starter;
              lastHydratedWorkspaceRef.current = starter;
              setWorkspace(starter);
              setVaultLocked(true);
              setVaultModeActive(false);
            } else if ('changed' in synced && synced.changed) {
              workspaceAccountIdRef.current = nextId;
              workspaceRef.current = synced.workspace;
              lastHydratedWorkspaceRef.current = synced.workspace;
              setWorkspace(synced.workspace);
            }
            initialSyncCompletedRef.current = true;
            return;
          }
        }
      }

      const targetAcct = activeAccountIdRef.current;
      if (vaultLockedRef.current) {
        await syncSealedVaultWhenLocked(targetAcct);
        initialSyncCompletedRef.current = true;
        return;
      }

      const res = await syncWorkspaceWithServer(workspaceRef.current, logger, targetAcct);
      if (!active || targetAcct !== activeAccountIdRef.current) return;
      if ('vaultSealedFromServer' in res && res.vaultSealedFromServer) {
        const starter = createWorkspaceStarterForAccount(targetAcct);
        lastHydratedWorkspaceRef.current = starter;
        setWorkspace(starter);
        setVaultLocked(true);
        setVaultModeActive(false);
        initialSyncCompletedRef.current = true;
        return;
      }
      if ('changed' in res && res.changed) {
        lastHydratedWorkspaceRef.current = res.workspace;
        setWorkspace(res.workspace);
      }
      initialSyncCompletedRef.current = true;
    };
    void runSync();

    const onWindowFocus = () => {
      void runSync();
    };
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void runSync();
      }
    };
    window.addEventListener('focus', onWindowFocus);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      active = false;
      window.removeEventListener('focus', onWindowFocus);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [vaultLocked, activeAccountId, logger, urlPinnedAccountId]);

  // Periodically prune expired chats when a timed retention policy is active
  useEffect(() => {
    const period: ChatRetentionPeriod = workspace.settings.chatRetentionPeriod ?? 'forever';
    if (vaultLocked || period === 'forever') return;
    const sweep = () => {
      setWorkspace((prev) => {
        const res = pruneExpiredSessions(
          prev.sessions,
          prev.activeSessionId,
          prev.settings.chatRetentionPeriod ?? 'forever',
          createUuid,
          { protectedSessionId: generatingSessionId },
        );
        if (res.removedCount === 0) return prev;
        logger.info('storage', `Auto-deleted ${res.removedCount} expired chat session(s).`);
        return {
          ...prev,
          sessions: res.sessions,
          activeSessionId: res.activeSessionId,
        };
      });
    };
    const timer = window.setInterval(sweep, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [vaultLocked, workspace.settings.chatRetentionPeriod, generatingSessionId, logger]);

  // Compute live preview inspection when composer/memory/settings change so ContextPanel & Inspector are NEVER stale/fake
  const { inspection: activeInspection, previewWarning } = useMemo(() => {
    if (
      lastTurnInspection &&
      !composerText.trim() &&
      attachedFiles.length === 0 &&
      attachedImages.length === 0 &&
      activeSession &&
      activeSession.messages.length > 0 &&
      generatingSessionId === activeSession.id
    ) {
      return { inspection: lastTurnInspection, previewWarning: null };
    }
    return buildLivePreviewInspection(
      activeSession,
      activeModel,
      workspace.models,
      workspace.memoryNotes,
      workspace.workspaceFiles,
      workspace.settings,
      composerText,
      attachedFiles,
      attachedImages,
      detectedVramTotalBytes,
    );
  }, [
    lastTurnInspection,
    composerText,
    attachedFiles,
    attachedImages,
    activeSession,
    generatingSessionId,
    activeModel,
    workspace.models,
    workspace.memoryNotes,
    workspace.workspaceFiles,
    workspace.settings,
    detectedVramTotalBytes,
  ]);

  const activeTurnBudget = useMemo(() => {
    const base = buildTurnContextBudget(activeInspection);
    if (generatingSessionId && activeSession?.id === generatingSessionId) {
      const liveMessages = activeSession.messages;
      const lastMsg = liveMessages[liveMessages.length - 1];
      const liveCompacted =
        lastMsg?.role === 'assistant' ? lastMsg.turnBudget?.compactedToolRounds : undefined;
      if (liveCompacted && liveCompacted > 0) {
        return { ...base, compactedToolRounds: liveCompacted };
      }
    }
    return base;
  }, [activeInspection, activeSession, generatingSessionId]);

  const triggerLmStudioUnloadAll = useCallback(
    (settings: AppSettings) => {
      const candidateModels = [
        settings.selectedLmModel,
        ...settings.connectedLmModels,
      ].filter((m) => typeof m === 'string' && m.trim().length > 0);
      if (
        !candidateModels.length &&
        !settings.lmStudioEndpoint.trim() &&
        settings.activeBackendType !== 'lowcon_local'
      ) {
        return null;
      }
      const unloadPromise = unloadLocalLmModels(settings.lmStudioEndpoint, candidateModels, {
        logger,
        backendType: settings.activeBackendType,
      }).finally(() => {
        if (pendingUnloadRef.current === unloadPromise) {
          pendingUnloadRef.current = null;
        }
      });
      pendingUnloadRef.current = unloadPromise;
      return unloadPromise;
    },
    [logger],
  );

  const unloadLlmForImageServer = useCallback(async () => {
    try {
      controllerRef.current?.unloadModel();
    } catch {
      // ignore
    }
    const backend = workspaceRef.current.settings.activeBackendType;
    if (backend === 'lowcon_local') {
      await unloadLocalGgufModel().catch(() => {});
    } else if (backend === 'lm_studio') {
      await triggerLmStudioUnloadAll(workspaceRef.current.settings);
    }
  }, [triggerLmStudioUnloadAll]);

  const handleRegenerateGeneratedImage = useCallback(
    async (image: GeneratedImageArtifact, useNewSeed = true) => {
      const model = await resolveActiveImageModel();
      if (!model) {
        setBannerError('No local image model configured. Open Servers › Image Models first.');
        return;
      }
      setIsGeneratingImage(true);
      setBannerError(null);
      try {
        await unloadLlmForImageServer();
        sdServerWarmRef.current = true;
        const cfg = resolveEffectiveImageModelConfig(model, workspaceRef.current.settings.localImage);
        const res = await generateLocalImageApi({
          ...cfg,
          accountId: activeAccountIdRef.current,
          prompt: image.prompt,
          negativePrompt: image.negativePrompt ?? '',
          width: image.width,
          height: image.height,
          steps: image.steps,
          cfgScale: image.cfgScale,
          seed: useNewSeed ? -1 : image.seed,
          sigmas: image.sigmas ?? cfg.sigmas,
          sessionId: image.sessionId,
          messageId: image.messageId,
        });
        if (!res.ok || !res.image) {
          setBannerError(res.error || 'Image generation failed.');
          return;
        }
        setImageLibrary((prev) => [res.image!, ...prev]);
        if (image.sessionId && image.messageId) {
          setWorkspace((prev) => ({
            ...prev,
            sessions: prev.sessions.map((s) =>
              s.id === image.sessionId
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === image.messageId
                        ? { ...m, generatedImages: [...(m.generatedImages ?? []), res.image!] }
                        : m,
                    ),
                  }
                : s,
            ),
          }));
        }
      } finally {
        setIsGeneratingImage(false);
      }
    },
    [resolveActiveImageModel, unloadLlmForImageServer],
  );

function isStaleAutoGeneratedGgufName(
  existingName: string,
  item: DiscoveredGgufModel,
): boolean {
  const trimmed = existingName.trim();
  if (!trimmed) return true;
  if (trimmed === item.name) return true;
  if (
    item.quantization &&
    item.quantization !== 'Unknown' &&
    trimmed.endsWith(` (${item.quantization})`)
  ) {
    return true;
  }
  const rawStem = item.filename.replace(/\.gguf$/i, '');
  const lower = trimmed.toLowerCase();
  if (
    lower === item.filename.toLowerCase() ||
    lower === rawStem.toLowerCase() ||
    lower === item.relativePath.toLowerCase() ||
    lower === formatCleanModelName(item.filename).toLowerCase() ||
    lower === formatCleanModelName(item.name).toLowerCase()
  ) {
    return true;
  }
  const normalizeComparable = (s: string) =>
    s
      .toLowerCase()
      .replace(/\(?(?:iq\d+_[a-z0-9]+|q\d+_[a-z0-9_]+|tq\d+_[a-z0-9]+|bf16|f16|f32)\)?/gi, '')
      .replace(/[^a-z0-9]+/g, '');
  const normExisting = normalizeComparable(trimmed);
  return (
    Boolean(normExisting) &&
    (normExisting === normalizeComparable(item.name) ||
      normExisting === normalizeComparable(rawStem))
  );
}

  const refreshGgufRuntime = useCallback(async (customPath?: string) => {
    const pathToUse =
      customPath !== undefined
        ? customPath
        : workspaceRef.current.settings.localGguf?.llamaServerPath;
    const res = await fetchLocalGgufRuntime(pathToUse);
    if (res.ok) {
      setGgufRuntimeStatus(res.status);
    }
  }, []);

  const applyDiscoveredGgufModels = useCallback(
    (
      discovered: DiscoveredGgufModel[],
      runtimeEndpoint: string,
      folderPath: string,
      excludedCount = 0,
      activateBackend = false,
    ) => {
      const endpointToUse = runtimeEndpoint || 'http://127.0.0.1:41740/v1';
      setWorkspace((prev) => {
        const existingByPath = new Map<string, ModelProfile>();
        for (const m of prev.models) {
          if (m.backendType === 'lowcon_local' && m.localFilePath) {
            existingByPath.set(m.localFilePath, m);
          }
        }
        const nonLowconModels = prev.models.filter((m) => m.backendType !== 'lowcon_local');
        const nextLowconModels: ModelProfile[] = discovered.map((item) => {
          const existing = existingByPath.get(item.modelPath);
          const profileId = existing?.id ?? `lowcon_gguf_${item.id}`;
          const manualAlias =
            prev.settings.modelDisplayAliases?.[item.id]?.trim() ||
            prev.settings.modelDisplayAliases?.[profileId]?.trim();
          const preservedManualName =
            manualAlias ||
            (existing?.name && !isStaleAutoGeneratedGgufName(existing.name, item)
              ? existing.name
              : undefined);
          const cleanedItemName = formatCleanModelName(item.name) || item.name;
          const displayName = preservedManualName || cleanedItemName;
          return {
            id: profileId,
            name: displayName,
            filePath: endpointToUse,
            localFilePath: item.modelPath,
            mmprojPath: existing?.mmprojPath ?? item.mmprojPath,
            mmprojSizeBytes:
              existing?.mmprojPath && existing.mmprojPath !== item.mmprojPath
                ? existing.mmprojSizeBytes
                : (item.mmprojSizeBytes ?? existing?.mmprojSizeBytes),
            ...(item.kvGeometry ? { kvGeometry: item.kvGeometry } : existing?.kvGeometry ? { kvGeometry: existing.kvGeometry } : {}),
            ...(item.moeInfo ? { moeInfo: item.moeInfo } : existing?.moeInfo ? { moeInfo: existing.moeInfo } : {}),
            ...(item.effortSupport ? { effortSupport: item.effortSupport } : existing?.effortSupport ? { effortSupport: existing.effortSupport } : {}),
            backendType: 'lowcon_local',
            architecture: item.architecture,
            quantization: item.quantization,
            contextLimit: item.contextLength,
            ...(existing?.contextOverride ? { contextOverride: existing.contextOverride } : {}),
            chatTemplate: existing?.chatTemplate ?? item.inferredTemplateType,
            fileSizeBytes: item.fileSizeBytes,
            tensorCount: item.tensorCount,
          };
        });

        const nextModels = [...nonLowconModels, ...nextLowconModels];
        const discoveredIds = discovered.map((d) => d.id);
        const displayNamesById = new Map(
          discovered.map((d) => [d.id, formatCleanModelName(d.name) || d.name]),
        );
        const isLowconActive =
          prev.settings.activeBackendType === 'lowcon_local' ||
          (activateBackend && discovered.length > 0);
        const prevSelected = prev.settings.selectedLmModel;
        const nextSelected =
          prevSelected && discoveredIds.includes(prevSelected)
            ? prevSelected
            : pickPreferredDefaultModelId(discoveredIds, displayNamesById);
        const matchingSelectedProfile = nextLowconModels.find(
          (m) => m.id === `lowcon_gguf_${nextSelected}` || m.localFilePath === nextSelected,
        );
        const nextActiveModelId = isLowconActive
          ? (matchingSelectedProfile?.id ??
              nextLowconModels[0]?.id ??
              (nextModels.some((m) => m.id === prev.activeModelId)
                ? prev.activeModelId
                : (nextModels[0]?.id ?? '')))
          : prev.activeModelId;

        return {
          ...prev,
          models: nextModels,
          activeModelId: nextActiveModelId,
          settings: {
            ...prev.settings,
            localGguf: {
              ...(prev.settings.localGguf ?? { modelsDir: '' }),
              modelsDir: folderPath,
            },
            ...(isLowconActive
              ? {
                  activeBackendType: 'lowcon_local' as const,
                  lmStudioEndpoint: endpointToUse,
                  providerEndpoints: {
                    ...(prev.settings.providerEndpoints ?? {}),
                    lowcon_local: endpointToUse,
                  },
                  connectedLmModels: discoveredIds,
                  selectedLmModel: nextSelected,
                  effortLevel: resolveModelEffortLevel(
                    nextSelected,
                    prev.settings.modelEffortOverrides,
                  ),
                  connectionStatus:
                    discovered.length > 0
                      ? `LowCon Runner ready (${discovered.length} GGUF${discovered.length === 1 ? '' : 's'}${excludedCount > 0 ? `, ${excludedCount} non-chat skipped` : ''})`
                      : 'Folder scanned — no chat GGUF files found.',
                }
              : {}),
          },
        };
      });
    },
    [],
  );

  const handleScanLocalGgufFolder = useCallback(
    async (overrideFolderPath?: string) => {
      const targetDir = (
        overrideFolderPath ??
        workspaceRef.current.settings.localGguf?.modelsDir ??
        ''
      ).trim();
      if (!targetDir) {
        setGgufScanNotice({ kind: 'err', text: 'Enter or browse to a GGUF models folder first.' });
        return;
      }
      setIsScanningGguf(true);
      setGgufScanNotice(null);
      const [scanRes, rtRes] = await Promise.all([
        scanLocalGgufFolder(targetDir),
        fetchLocalGgufRuntime(workspaceRef.current.settings.localGguf?.llamaServerPath),
      ]);
      setIsScanningGguf(false);
      if (rtRes.ok) {
        setGgufRuntimeStatus(rtRes.status);
      }
      if (!scanRes.ok) {
        setGgufScanNotice({ kind: 'err', text: scanRes.error });
        setWorkspace((prev) =>
          prev.settings.activeBackendType === 'lowcon_local'
            ? {
                ...prev,
                settings: {
                  ...prev.settings,
                  connectionStatus: `LowCon Runner scan error: ${scanRes.error}`,
                },
              }
            : prev,
        );
        return;
      }

      setAvailableMmprojFiles(scanRes.mmprojFiles);
      const runtimeEndpoint =
        (rtRes.ok && rtRes.status.endpoint) ||
        workspaceRef.current.settings.providerEndpoints?.lowcon_local ||
        'http://127.0.0.1:41740/v1';
      applyDiscoveredGgufModels(
        scanRes.models,
        runtimeEndpoint,
        scanRes.rootDir,
        scanRes.excludedCount,
        true,
      );
      const visionCount = scanRes.models.filter((m) => m.visionSupported).length;
      if (scanRes.models.length === 0) {
        setGgufScanNotice({
          kind: 'err',
          text: `No chat GGUF models found in ${scanRes.rootDir}${scanRes.excludedCount > 0 ? ` (${scanRes.excludedCount} utility/embedding file(s) excluded)` : ''}.`,
        });
      } else {
        setGgufScanNotice({
          kind: 'ok',
          text: `Found ${scanRes.models.length} chat GGUF model(s)${visionCount > 0 ? ` (${visionCount} with paired mmproj vision)` : ''}${scanRes.excludedCount > 0 ? ` · ${scanRes.excludedCount} utility/embedding file(s) excluded` : ''}.`,
        });
      }
    },
    [applyDiscoveredGgufModels],
  );

  const fetchModelsForProvider = useCallback(
    async (endpoint: string, targetBackend: BackendType) => {
      if (targetBackend === 'lowcon_local') {
        setIsTestingConnection(true);
        setBannerError(null);
        const modelsDir = workspaceRef.current.settings.localGguf?.modelsDir?.trim() ?? '';
        const llamaServerPath = workspaceRef.current.settings.localGguf?.llamaServerPath;
        const res = await fetchLocalLmStudioModels(endpoint, logger, {
          backendType: 'lowcon_local',
          modelsDir,
          llamaServerPath,
        });
        setIsTestingConnection(false);
        if (!res.ok) {
          setWorkspace((prev) => {
            if (prev.settings.activeBackendType !== 'lowcon_local') return prev;
            return {
              ...prev,
              settings: {
                ...prev.settings,
                connectionStatus: `LowCon Runner error: ${res.error}`,
              },
            };
          });
          return;
        }
        if (res.runtime) setGgufRuntimeStatus(res.runtime);
        if (res.mmprojFiles) setAvailableMmprojFiles(res.mmprojFiles);
        if (modelsDir && res.discoveredModels) {
          applyDiscoveredGgufModels(res.discoveredModels, res.endpoint, modelsDir);
        } else {
          await refreshGgufRuntime(llamaServerPath);
          setWorkspace((prev) => {
            if (prev.settings.activeBackendType !== 'lowcon_local') return prev;
            const visibleRunnerModels = filterVisibleLmModels(
              res.models,
              prev.settings.hiddenModels,
            );
            const prevSelected = prev.settings.selectedLmModel;
            const nextSelected =
              visibleRunnerModels.length > 0
                ? visibleRunnerModels.includes(prevSelected)
                  ? prevSelected
                  : pickPreferredDefaultModelId(visibleRunnerModels)
                : prevSelected === 'Providers'
                  ? ''
                  : prevSelected;
            return {
              ...prev,
              settings: {
                ...prev.settings,
                ...(visibleRunnerModels.length > 0
                  ? { connectedLmModels: visibleRunnerModels }
                  : {}),
                selectedLmModel: nextSelected,
                connectionStatus: modelsDir
                  ? prev.settings.connectionStatus
                  : 'LowCon Runner selected — choose a GGUF Models Folder in Servers or Settings.',
              },
            };
          });
        }
        return;
      }

      setIsTestingConnection(true);
      setBannerError(null);
      const res = await fetchLocalLmStudioModels(endpoint, logger);
      setIsTestingConnection(false);
      const providerMeta = getLocalProviderMeta(targetBackend);

      if (!res.ok) {
        setWorkspace((prev) => {
          if (prev.settings.activeBackendType !== targetBackend) return prev;
          return {
            ...prev,
            settings: {
              ...prev.settings,
              connectionStatus: `Not connected (${providerMeta.name}): ${res.error}`,
            },
          };
        });
        return;
      }

      setWorkspace((prev) => {
        if (prev.settings.activeBackendType !== targetBackend) return prev;
        const visibleModels = filterVisibleLmModels(res.models, prev.settings.hiddenModels);
        const currentSelected = prev.settings.selectedLmModel;
        const orderedModels = sortAndPinLmModels(visibleModels, {
          pinnedModels: prev.settings.pinnedModels,
          sortOrder: prev.settings.modelSortOrder,
          modelDisplayAliases: prev.settings.modelDisplayAliases,
          modelIconOverrides: prev.settings.modelIconOverrides,
          contextLimit: prev.settings.contextLimitOverride,
        });
        const hasPinnedSelected = (prev.settings.pinnedModels ?? []).some((p) =>
          orderedModels.includes(p),
        );
        const fallbackModel = hasPinnedSelected
          ? (orderedModels[0] ?? '')
          : pickPreferredDefaultModelId(orderedModels);
        const nextSelectedModel =
          visibleModels.length > 0
            ? visibleModels.includes(currentSelected)
              ? currentSelected
              : fallbackModel
            : '';
        const activeProfileMatches = prev.models.some(
          (m) => m.id === prev.activeModelId && m.backendType === targetBackend,
        );
        const nextActiveModelId = activeProfileMatches
          ? prev.activeModelId
          : (prev.models.find((m) => m.backendType === targetBackend)?.id ?? prev.activeModelId);

        return {
          ...prev,
          activeModelId: nextActiveModelId,
          models: prev.models.map((m) =>
            m.backendType === targetBackend ? { ...m, filePath: res.endpoint } : m,
          ),
          settings: {
            ...prev.settings,
            lmStudioEndpoint: res.endpoint,
            providerEndpoints: {
              ...(prev.settings.providerEndpoints ?? {}),
              [targetBackend]: res.endpoint,
            },
            connectedLmModels: visibleModels,
            selectedLmModel: nextSelectedModel,
            effortLevel: resolveModelEffortLevel(
              nextSelectedModel,
              prev.settings.modelEffortOverrides,
            ),
            connectionStatus:
              visibleModels.length > 0
                ? `Connected to ${providerMeta.name} (${visibleModels.length} model${visibleModels.length === 1 ? '' : 's'} available)`
                : `Connected to ${providerMeta.name}, but no chat models were found.`,
          },
        };
      });
    },
    [applyDiscoveredGgufModels, logger, refreshGgufRuntime],
  );

  useEffect(() => {
    if (vaultLocked) return;
    if (
      workspace.settings.activeBackendType === 'lowcon_local' ||
      currentTab === 'models' ||
      activeOverlay === 'settings'
    ) {
      void refreshGgufRuntime(workspace.settings.localGguf?.llamaServerPath);
    }
    if (
      !bootedGgufScanRef.current &&
      workspace.settings.activeBackendType === 'lowcon_local' &&
      workspace.settings.localGguf?.modelsDir?.trim()
    ) {
      bootedGgufScanRef.current = true;
      void handleScanLocalGgufFolder(workspace.settings.localGguf.modelsDir);
    }
  }, [
    activeOverlay,
    currentTab,
    handleScanLocalGgufFolder,
    refreshGgufRuntime,
    vaultLocked,
    workspace.settings.activeBackendType,
    workspace.settings.localGguf?.llamaServerPath,
    workspace.settings.localGguf?.modelsDir,
  ]);

  const handleSelectActiveModel = useCallback(
    (modelId: string) => {
      manuallyUnloadedRef.current = false;
      setBannerError(null);
      setLastTurnInspection(null);
      const currentWorkspace = workspaceRef.current;
      const prevModel =
        currentWorkspace.models.find((m) => m.id === currentWorkspace.activeModelId) ??
        currentWorkspace.models[0];
      const nextModel = currentWorkspace.models.find((m) => m.id === modelId);
      if (!nextModel) return;

      const switchingProvider =
        prevModel &&
        (prevModel.backendType !== nextModel.backendType || prevModel.filePath !== nextModel.filePath);
      if (switchingProvider) {
        triggerLmStudioUnloadAll(currentWorkspace.settings);
      }
      if (controllerRef.current?.isLoaded() && controllerRef.current.getLoadedModel()?.id !== modelId) {
        controllerRef.current.unloadModel();
      }
      const nextEndpoint = isLocalEndpoint(nextModel.filePath)
        ? nextModel.filePath
        : getEndpointForProvider(currentWorkspace.settings, nextModel.backendType);
      setWorkspace((prev) => {
        const prevBackend = prev.settings.activeBackendType;
        return {
          ...prev,
          activeModelId: modelId,
          settings: {
            ...prev.settings,
            activeBackendType: nextModel.backendType,
            lmStudioEndpoint: nextEndpoint,
            providerEndpoints: {
              ...(prev.settings.providerEndpoints ?? {}),
              [prevBackend]: prev.settings.lmStudioEndpoint,
              [nextModel.backendType]: nextEndpoint,
            },
            ...(switchingProvider
              ? nextModel.backendType === 'lowcon_local'
                ? (() => {
                    const ggufIds = prev.models
                      .filter((m) => m.backendType === 'lowcon_local' && Boolean(m.localFilePath))
                      .map((m) => getCanonicalModelKey(m));
                    const nextKey = getCanonicalModelKey(nextModel);
                    const connected = ggufIds.includes(nextKey)
                      ? ggufIds
                      : nextModel.localFilePath
                        ? [...ggufIds, nextKey]
                        : ggufIds;
                    return {
                      connectedLmModels: connected,
                      selectedLmModel: nextModel.localFilePath
                        ? nextKey
                        : pickPreferredDefaultModelId(connected),
                      connectionStatus:
                        connected.length > 0
                          ? `LowCon Runner ready (${connected.length} GGUF${connected.length === 1 ? '' : 's'})`
                          : `Switched to ${getLocalProviderMeta(nextModel.backendType).name} — checking connection...`,
                    };
                  })()
                : {
                    connectedLmModels: [],
                    selectedLmModel: '',
                    connectionStatus: `Switched to ${getLocalProviderMeta(nextModel.backendType).name} — checking connection...`,
                  }
              : nextModel.backendType === 'lowcon_local'
                ? {
                    selectedLmModel: nextModel.id.startsWith('lowcon_gguf_')
                      ? nextModel.id.slice('lowcon_gguf_'.length)
                      : prev.settings.connectedLmModels.includes(prev.settings.selectedLmModel)
                        ? prev.settings.selectedLmModel
                        : pickPreferredDefaultModelId(prev.settings.connectedLmModels),
                  }
                : {}),
          },
        };
      });
      if (switchingProvider && !isInProcessTestProfile(nextModel)) {
        void fetchModelsForProvider(nextEndpoint, nextModel.backendType);
      }
    },
    [fetchModelsForProvider, triggerLmStudioUnloadAll],
  );

  const handleLoadModel = useCallback(
    (modelId: string, options?: { forceReload?: boolean }) => {
      manuallyUnloadedRef.current = false;
      setBannerError(null);
      const target = workspace.models.find((m) => m.id === modelId);
      if (!target || !controllerRef.current) return;
      const activeCtxCap = getActiveContextLimitOverride(
        target,
        workspace.settings,
        detectedVramTotalBytesRef.current,
      );
      const effectiveCtx = getEffectiveContextLimit(target, activeCtxCap);
      if (target.backendType === 'lowcon_local' && target.localFilePath) {
        const selectedGgufId = target.id.startsWith('lowcon_gguf_')
          ? target.id.slice('lowcon_gguf_'.length)
          : target.name;
        const loadCfg = resolveEffectiveGgufLoadSettings(
          target,
          workspace.settings.localGguf,
          activeCtxCap,
        );
        setWorkerStatus({ state: 'loading', modelId: target.id, modelName: target.name });
        void loadLocalGgufModel({
          modelPath: target.localFilePath,
          mmprojPath: target.mmprojPath,
          modelId: selectedGgufId,
          contextLength: loadCfg.contextLength,
          gpuLayers: loadCfg.gpuLayers,
          flashAttention: loadCfg.flashAttention,
          cacheTypeK: loadCfg.cacheTypeK,
          cacheTypeV: loadCfg.cacheTypeV,
          threads: loadCfg.threads,
          batchSize: loadCfg.batchSize,
          ubatchSize: loadCfg.ubatchSize,
          draftModelPath: loadCfg.draftModelPath,
          extraArgs: loadCfg.extraArgs,
          llamaServerPath: loadCfg.runtimePath || workspace.settings.localGguf?.llamaServerPath,
          forceReload: Boolean(options?.forceReload),
        }).then(async (loadRes) => {
          await refreshGgufRuntime(workspaceRef.current.settings.localGguf?.llamaServerPath);
          if (!loadRes.ok) {
            setBannerError(loadRes.error);
            setWorkerStatus({ state: 'error', message: loadRes.error });
            return;
          }
          const updatedTarget: ModelProfile = {
            ...target,
            filePath: loadRes.endpoint,
            contextOverride: loadRes.ctxSize || loadCfg.contextLength,
          };
          setWorkspace((prev) => ({
            ...prev,
            activeModelId: target.id,
            models: prev.models.map((m) =>
              m.id === target.id ? { ...m, filePath: loadRes.endpoint } : m,
            ),
            settings: {
              ...prev.settings,
              activeBackendType: 'lowcon_local',
              lmStudioEndpoint: loadRes.endpoint,
              providerEndpoints: {
                ...(prev.settings.providerEndpoints ?? {}),
                lowcon_local: loadRes.endpoint,
              },
              selectedLmModel: selectedGgufId,
              connectionStatus: `LowCon Runner active (${loadRes.backendVariant} · :${loadRes.port})`,
            },
          }));
          const res = controllerRef.current?.loadModel(updatedTarget);
          if (res && !res.ok) {
            setBannerError(res.error);
          }
        });
        return;
      }
      const res = controllerRef.current.loadModel({
        ...target,
        contextOverride: effectiveCtx,
      });
      if (!res.ok) {
        setBannerError(res.error);
      }
    },
    [
      refreshGgufRuntime,
      workspace.models,
      workspace.settings,
    ],
  );

  const handleUnloadModel = useCallback(() => {
    manuallyUnloadedRef.current = true;
    controllerRef.current?.unloadModel();
    setGeneratingSessionId(null);
    if (workspaceRef.current.settings.activeBackendType === 'lowcon_local') {
      void unloadLocalGgufModel().then(() => refreshGgufRuntime());
    }
    triggerLmStudioUnloadAll(workspaceRef.current.settings);
  }, [refreshGgufRuntime, triggerLmStudioUnloadAll]);

  const handleSwitchBackend = useCallback(
    (backend: BackendType) => {
      manuallyUnloadedRef.current = false;
      setBannerError(null);
      setLastTurnInspection(null);
      const settings = workspaceRef.current.settings;
      if (settings.activeBackendType !== backend) {
        triggerLmStudioUnloadAll(settings);
      }
      const nextEndpoint = getEndpointForProvider(settings, backend);
      const providerMeta = getLocalProviderMeta(backend);
      setWorkspace((prev) => {
        const prevBackend = prev.settings.activeBackendType;
        const backendModels = prev.models.filter((m) => m.backendType === backend);
        const preferredModelId =
          backend === 'lowcon_local' && backendModels.length > 0
            ? pickPreferredDefaultModelId(
                backendModels.map((m) => m.id),
                new Map(backendModels.map((m) => [m.id, m.name])),
              )
            : backendModels[0]?.id;
        return {
          ...prev,
          activeModelId: preferredModelId ?? prev.activeModelId,
          settings: {
            ...prev.settings,
            activeBackendType: backend,
            lmStudioEndpoint: nextEndpoint,
            providerEndpoints: {
              ...(prev.settings.providerEndpoints ?? {}),
              [prevBackend]: prev.settings.lmStudioEndpoint,
              [backend]: nextEndpoint,
            },
            ...(prevBackend !== backend
              ? {
                  connectedLmModels: [],
                  selectedLmModel: '',
                  connectionStatus: `Switched to ${providerMeta.name} (${nextEndpoint}) — checking connection...`,
                }
              : {}),
          },
        };
      });
      if (settings.activeBackendType !== backend) {
        void fetchModelsForProvider(nextEndpoint, backend);
      }
    },
    [fetchModelsForProvider, triggerLmStudioUnloadAll],
  );

  const createSessionForMode = useCallback((kind: SessionKind, projectId?: string) => {
    setLastTurnInspection(null);
    setPreviewFile(null);
    setWorkspace((prev) => {
      const targetProject =
        kind === 'agent' && projectId
          ? (prev.agentProjects ?? []).find((p) => p.id === projectId)
          : undefined;
      const effectiveProjectId = targetProject?.id;
      const resolved = resolveOrCreateEmptySession(
        prev.sessions,
        kind,
        createUuid,
        Date.now(),
        effectiveProjectId,
      );
      const currentActiveId =
        kind === 'agent' ? prev.activeAgentSessionId : prev.activeSessionId;
      const needsProjectSync =
        Boolean(targetProject) &&
        (prev.settings.projectTools?.rootDir?.trim() !== targetProject!.rootDir ||
          !prev.settings.projectTools?.enabled);
      if (!resolved.created && currentActiveId === resolved.targetSessionId && !needsProjectSync) {
        return prev;
      }
      return {
        ...prev,
        sessions: resolved.sessions,
        ...(kind === 'agent'
          ? { activeAgentSessionId: resolved.targetSessionId }
          : { activeSessionId: resolved.targetSessionId }),
        ...(targetProject
          ? {
              settings: {
                ...prev.settings,
                projectTools: {
                  enabled: true,
                  rootDir: targetProject.rootDir,
                  runCheckEnabled: prev.settings.projectTools?.runCheckEnabled ?? false,
                },
              },
            }
          : {}),
      };
    });
    setActiveOverlay(null);
    setCurrentTab(kind);
    if (kind === 'agent') {
      setRightSidebarTab('context');
    }
  }, []);

  const handleNewSession = useCallback(() => {
    if (currentTab === 'agent') {
      createSessionForMode('agent', activeAgentProjectId);
    } else {
      createSessionForMode('chat');
    }
  }, [activeAgentProjectId, createSessionForMode, currentTab]);

  const handleCreateAgentProject = useCallback((rootDir: string) => {
    const trimmed = rootDir.trim();
    if (!trimmed) return;
    const key = normalizeProjectPathKey(trimmed);
    const now = Date.now();
    setLastTurnInspection(null);
    setPreviewFile(null);
    setWorkspace((prev) => {
      const existingProjects = prev.agentProjects ?? [];
      const matched = existingProjects.find((p) => normalizeProjectPathKey(p.rootDir) === key);
      let nextProjects: AgentProject[];
      let project: AgentProject;
      if (matched) {
        project = { ...matched, updatedAt: now };
        nextProjects = existingProjects.map((p) => (p.id === matched.id ? project : p));
      } else {
        project = {
          id: createUuid(),
          name: getProjectNameFromPath(trimmed),
          rootDir: trimmed,
          createdAt: now,
          updatedAt: now,
        };
        nextProjects = [project, ...existingProjects];
      }

      // If the user created a brand new project while on an empty unassigned agent session,
      // reuse that clean starter session; otherwise reuse/create one scoped to the project.
      const existingProjectSession = prev.sessions.find(
        (s) => s.kind === 'agent' && s.projectId === project.id && s.messages.length === 0,
      );
      let nextSessions = prev.sessions;
      let targetSessionId: string;
      if (existingProjectSession) {
        targetSessionId = existingProjectSession.id;
      } else if (matched) {
        const latestInProject = prev.sessions
          .filter((s) => s.kind === 'agent' && s.projectId === project.id)
          .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))[0];
        if (latestInProject) {
          targetSessionId = latestInProject.id;
        } else {
          const resolved = resolveOrCreateEmptySession(
            prev.sessions,
            'agent',
            createUuid,
            now,
            project.id,
          );
          nextSessions = resolved.sessions;
          targetSessionId = resolved.targetSessionId;
        }
      } else {
        const activeAgent = prev.sessions.find(
          (s) => s.id === prev.activeAgentSessionId && s.kind === 'agent',
        );
        if (
          activeAgent &&
          !activeAgent.projectId &&
          activeAgent.messages.length === 0 &&
          !activeAgent.taskGoal?.trim()
        ) {
          targetSessionId = activeAgent.id;
          nextSessions = prev.sessions.map((s) =>
            s.id === activeAgent.id ? { ...s, projectId: project.id, updatedAt: now } : s,
          );
        } else {
          const resolved = resolveOrCreateEmptySession(
            prev.sessions,
            'agent',
            createUuid,
            now,
            project.id,
          );
          nextSessions = resolved.sessions;
          targetSessionId = resolved.targetSessionId;
        }
      }

      return {
        ...prev,
        agentProjects: nextProjects,
        sessions: nextSessions,
        activeAgentSessionId: targetSessionId,
        settings: {
          ...prev.settings,
          projectTools: {
            enabled: true,
            rootDir: project.rootDir,
            runCheckEnabled: prev.settings.projectTools?.runCheckEnabled ?? false,
          },
        },
      };
    });
    setActiveOverlay(null);
    setCurrentTab('agent');
    setRightSidebarTab('context');
  }, []);

  const handleNewSessionInProject = useCallback(
    (projectId: string) => {
      createSessionForMode('agent', projectId);
    },
    [createSessionForMode],
  );

  const handleDeleteAgentProject = useCallback((projectId: string) => {
    setWorkspace((prev) => {
      const nextProjects = (prev.agentProjects ?? []).filter((p) => p.id !== projectId);
      const nextSessions = prev.sessions.map((s) => {
        if (s.projectId !== projectId) return s;
        const copy = { ...s };
        delete copy.projectId;
        return copy;
      });
      return {
        ...prev,
        agentProjects: nextProjects,
        sessions: nextSessions,
      };
    });
  }, []);

  const handleSelectTab = useCallback((tab: NavigationTab) => {
    if (isWorkspaceOverlayTab(tab)) {
      setActiveOverlay(tab);
      return;
    }
    setLastTurnInspection(null);
    const next = resolveNavigationTransition({ tab: currentTab, overlay: activeOverlay }, tab);
    setCurrentTab(next.tab);
    setActiveOverlay(next.overlay);
    if (next.tab === 'agent') {
      setRightSidebarTab('context');
      setWorkspace((prev) => {
        const existingAgent =
          prev.sessions.find((s) => s.id === prev.activeAgentSessionId && s.kind === 'agent') ??
          prev.sessions.find((s) => s.kind === 'agent');
        if (existingAgent) {
          return existingAgent.id === prev.activeAgentSessionId
            ? prev
            : { ...prev, activeAgentSessionId: existingAgent.id };
        }
        const now = Date.now();
        const id = createUuid();
        const starter: Session = {
          id,
          kind: 'agent',
          title: 'New agent task',
          subtitle:
            'Coding agent workspace with scoped directory explorer, confirmed writes, and check runner.',
          createdAt: now,
          updatedAt: now,
          messages: [],
        };
        return {
          ...prev,
          sessions: [starter, ...prev.sessions],
          activeAgentSessionId: id,
        };
      });
    } else if (next.tab === 'chat') {
      setRightSidebarTab((prev) => (prev === 'explorer' ? 'context' : prev));
    }
  }, [activeOverlay, currentTab]);

  const handleSelectSession = useCallback((sessionId: string) => {
    setLastTurnInspection(null);
    setActiveOverlay(null);
    setPreviewFile((curr) => (curr && curr.sessionId === sessionId ? curr : null));
    const target = workspaceRef.current.sessions.find((s) => s.id === sessionId);
    const kind: SessionKind = target?.kind ?? 'chat';
    setWorkspace((prev) => {
      const matchedProject =
        kind === 'agent' && target?.projectId
          ? (prev.agentProjects ?? []).find((p) => p.id === target.projectId)
          : undefined;
      return {
        ...prev,
        ...(kind === 'agent' ? { activeAgentSessionId: sessionId } : { activeSessionId: sessionId }),
        ...(matchedProject
          ? {
              settings: {
                ...prev.settings,
                projectTools: {
                  enabled: true,
                  rootDir: matchedProject.rootDir,
                  runCheckEnabled: prev.settings.projectTools?.runCheckEnabled ?? false,
                },
              },
            }
          : {}),
      };
    });
    setCurrentTab(kind);
    if (kind === 'agent') {
      setRightSidebarTab('context');
    } else {
      setRightSidebarTab((prev) => (prev === 'explorer' ? 'context' : prev));
    }
  }, []);

  const handleRenameSession = useCallback((sessionId: string, nextTitle: string) => {
    const trimmed = nextTitle.trim();
    if (!trimmed) return;
    setWorkspace((prev) => ({
      ...prev,
      sessions: prev.sessions.map((s) =>
        s.id === sessionId ? { ...s, title: trimmed, updatedAt: Date.now() } : s,
      ),
    }));
  }, []);

  const handleTogglePinSession = useCallback((sessionId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      sessions: prev.sessions.map((s) =>
        s.id === sessionId ? { ...s, isPinned: !(s.isPinned === true) } : s,
      ),
    }));
  }, []);

  const handleExportWorkspaceBackup = useCallback(() => {
    try {
      const json = createWorkspaceBackupJson(workspaceRef.current, activeAccountIdRef.current);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const dateStamp = new Date().toISOString().slice(0, 10);
      const link = document.createElement('a');
      link.href = url;
      link.download = `lowcon-backup-${activeAccountIdRef.current}-${dateStamp}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      setBannerError(
        `Failed to export workspace backup: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, []);

  const handleParseWorkspaceBackup = useCallback(
    (rawJson: string) => {
      const parsed = parseWorkspaceBackupJson(rawJson, logger);
      if (!parsed.ok) return parsed;
      return {
        ok: true as const,
        stats: parsed.stats,
        exportedAt: parsed.exportedAt,
        payload: rawJson,
      };
    },
    [logger],
  );

  const handleImportWorkspaceBackup = useCallback(
    (rawJson: string, mode: 'merge' | 'replace'): { ok: true } | { ok: false; error: string } => {
      const parsed = parseWorkspaceBackupJson(rawJson, logger);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      setLastTurnInspection(null);
      setQueuedRequest(null);
      setPreviewFile(null);
      setWorkspace((prev) => {
        const next = applyWorkspaceBackupImport(prev, parsed.workspace, mode);
        applyThemeToDocument(next.settings.theme, {
          fontFamily: next.settings.fontFamily,
          fontSize: next.settings.fontSize,
        });
        return next;
      });
      return { ok: true };
    },
    [logger],
  );

  const handleDeleteSession = useCallback((sessionId: string) => {
    setLastTurnInspection(null);
    setPreviewFile((curr) => (curr && curr.sessionId === sessionId ? null : curr));
    setQueuedRequest((curr) => (curr && curr.sessionId === sessionId ? null : curr));
    setWorkspace((prev) => {
      const target = prev.sessions.find((s) => s.id === sessionId);
      const kind: SessionKind = target?.kind ?? 'chat';
      const sameKindRemaining = prev.sessions.filter(
        (s) => s.id !== sessionId && (s.kind ?? 'chat') === kind,
      );
      if (sameKindRemaining.length === 0) return prev;
      const remaining = prev.sessions.filter((s) => s.id !== sessionId);
      if (kind === 'agent') {
        const nextAgent =
          prev.activeAgentSessionId === sessionId
            ? sameKindRemaining[0].id
            : prev.activeAgentSessionId;
        return {
          ...prev,
          sessions: remaining,
          activeAgentSessionId: nextAgent,
        };
      }
      const nextActive =
        prev.activeSessionId === sessionId ? sameKindRemaining[0].id : prev.activeSessionId;
      return {
        ...prev,
        sessions: remaining,
        activeSessionId: nextActive,
      };
    });
  }, []);

  const dispatchChatTurn = useCallback(
    async (params: {
      sessionId: string;
      rawInput: string;
      attachedFiles: AttachedFileAttachment[];
      attachedImages?: AttachedImageAttachment[];
      truncateFromMessageId?: string;
      continueAssistantMessageId?: string;
      clearComposer?: boolean;
    }) => {
      const currentWs = workspaceRef.current;
      const targetSession = currentWs.sessions.find((s) => s.id === params.sessionId);
      const currentModel =
        currentWs.models.find((m) => m.id === currentWs.activeModelId) ?? currentWs.models[0];
      const rawInput = params.rawInput.trim();
      const currentAttachedFiles = params.attachedFiles;
      const currentAttachedImages = params.attachedImages ?? [];
      if (
        (!rawInput &&
          currentAttachedFiles.length === 0 &&
          currentAttachedImages.length === 0 &&
          !params.continueAssistantMessageId) ||
        !targetSession ||
        !currentModel ||
        !controllerRef.current
      ) {
        return;
      }

      setBannerError(null);
      pausedQueueOnStopRef.current = false;

      // Free VRAM from any warm sd-server before running a new LLM chat/agent turn
      if (sdServerWarmRef.current) {
        sdServerWarmRef.current = false;
        await unloadLocalImageModelApi().catch(() => {});
        logger.info('images', 'Unloaded warm sd-server to free VRAM for the next LLM turn.');
      }

      const continueIdx = params.continueAssistantMessageId
        ? targetSession.messages.findIndex(
            (m) => m.id === params.continueAssistantMessageId && m.role === 'assistant',
          )
        : -1;
      if (params.continueAssistantMessageId && continueIdx < 0) {
        return;
      }
      const continueTargetMsg = continueIdx >= 0 ? targetSession.messages[continueIdx] : null;

      const truncateIdx = params.truncateFromMessageId
        ? targetSession.messages.findIndex((m) => m.id === params.truncateFromMessageId)
        : -1;
      const priorMessages =
        continueIdx >= 0
          ? targetSession.messages.slice(0, continueIdx)
          : truncateIdx >= 0
            ? targetSession.messages.slice(0, truncateIdx)
            : targetSession.messages;

      const userContent = formatUserMessageWithAttachments(rawInput, currentAttachedFiles);
      const existingVisibleText = continueTargetMsg?.content ?? '';
      const existingThinkingText = continueTargetMsg?.thinkingContent ?? '';
      const isThinkingHandoffResume =
        Boolean(continueTargetMsg) &&
        existingVisibleText.trim().length === 0 &&
        existingThinkingText.trim().length > 0;

      const targetSessionId = targetSession.id;
      const effectiveLimit = getEffectiveContextLimit(
        currentModel,
        getActiveContextLimitOverride(
          currentModel,
          currentWs.settings,
          detectedVramTotalBytesRef.current,
        ),
      );

      // 1. Ensure model is loaded into worker with the current effective context limit
      // (prevents "Prompt token estimate exceeds loaded model context limit" after slider changes).
      const loadedModelSnapshot = controllerRef.current.getLoadedModel();
      const loadedLimitSnapshot = loadedModelSnapshot
        ? (loadedModelSnapshot.contextOverride ?? loadedModelSnapshot.contextLimit)
        : null;
      if (
        !controllerRef.current.isLoaded() ||
        loadedModelSnapshot?.id !== currentModel.id ||
        loadedLimitSnapshot !== effectiveLimit
      ) {
        manuallyUnloadedRef.current = false;
        const loadRes = controllerRef.current.loadModel({
          ...currentModel,
          contextOverride: effectiveLimit,
        });
        if (!loadRes.ok) {
          setBannerError(loadRes.error);
          return;
        }
      }

      // 2. Fetch pinned project rules UNCONDITIONALLY (fixes keyword-gated pin bug)
      const nonSummaryNotes = currentWs.memoryNotes.filter((n) => !n.isSummary);
      const pinnedNotes = getPinnedNotesForPrompt(nonSummaryNotes, targetSessionId);

      // 3. Fetch unpinned relevant memories via BM25 FTS across ALL notes
      const retrievedScored = currentWs.settings.memoryRetrievalEnabled
        ? retrieveMemoryNotes(nonSummaryNotes, {
            query: userContent,
            sessionId: targetSessionId,
            excludePinned: true,
            requireApproved: true,
            limit: 8,
          })
        : [];

      const summaryCandidates = buildSummaryCandidates(currentWs.memoryNotes, targetSessionId);
      const historyTurns = mapSessionHistoryTurns(priorMessages);
      const sessionKind: SessionKind = targetSession.kind ?? 'chat';
      const initialTaskPlan =
        continueTargetMsg && sessionKind === 'agent'
          ? continueTargetMsg.planSteps?.some(
              (s) => s.status === 'pending' || s.status === 'in_progress' || s.status === 'failed',
            )
            ? continueTargetMsg.planSteps
            : targetSession.activePlan?.some(
                  (s) =>
                    s.status === 'pending' || s.status === 'in_progress' || s.status === 'failed',
                )
              ? targetSession.activePlan
              : undefined
          : undefined;
      const isResumingIncompletePlan = Boolean(
        continueTargetMsg &&
          initialTaskPlan &&
          continueTargetMsg.stopReason !== 'max_tokens',
      );
      const continuationSeedTurns: ConversationTurnCandidate[] = continueTargetMsg
        ? isResumingIncompletePlan && initialTaskPlan
          ? [
              ...(existingVisibleText.trim().length > 0
                ? [
                    {
                      id: `cont_prev_${continueTargetMsg.id}`,
                      role: 'assistant' as const,
                      content: existingVisibleText,
                    },
                  ]
                : []),
              {
                id: `cont_plan_${continueTargetMsg.id}`,
                role: 'user' as const,
                content: buildIncompletePlanNudge(initialTaskPlan),
              },
            ]
          : existingVisibleText.trim().length > 0
            ? [
                {
                  id: `cont_prev_${continueTargetMsg.id}`,
                  role: 'assistant',
                  content: existingVisibleText,
                },
                {
                  id: `cont_inst_${continueTargetMsg.id}`,
                  role: 'user',
                  content: buildContinuationInstruction(existingVisibleText),
                },
              ]
            : [
                {
                  id: `cont_handoff_${continueTargetMsg.id}`,
                  role: 'user',
                  content: buildThinkingHandoffInstruction(
                    existingThinkingText,
                    false,
                    continueTargetMsg.toolActivity,
                  ),
                },
              ]
        : [];
      const hasScopedProjectFolder = Boolean(currentWs.settings.projectTools?.rootDir?.trim());
      const agentProfile = resolveAgentExecutionProfile({
        effectiveContextLimit: effectiveLimit,
        modelId:
          !isInProcessTestProfile(currentModel) && currentWs.settings.selectedLmModel
            ? currentWs.settings.selectedLmModel
            : currentModel.id,
        profileName: currentModel.name,
        fileSizeBytes: currentModel.fileSizeBytes,
        ramFootprintMb: currentModel.ramFootprintMb,
      });
      let turnWorkspaceFiles = [...currentWs.workspaceFiles];
      const turnReadableNames = new Set<string>();
      for (const f of currentAttachedFiles) turnReadableNames.add(f.name.toLowerCase());
      for (const m of priorMessages) {
        for (const f of m.attachedFiles ?? []) turnReadableNames.add(f.name.toLowerCase());
        for (const g of m.generatedFiles ?? []) turnReadableNames.add(g.filename.toLowerCase());
      }
      for (const wf of turnWorkspaceFiles) turnReadableNames.add(wf.filename.toLowerCase());
      const turnHasTabularFiles =
        currentAttachedFiles.some((f) => isTabularFilename(f.name)) ||
        priorMessages.some(
          (m) =>
            (m.attachedFiles ?? []).some((f) => isTabularFilename(f.name)) ||
            (m.generatedFiles ?? []).some((g) => isTabularFilename(g.filename)),
        );
      const baseSelectedTools = selectToolsForPromptBudget(effectiveLimit, {
        hasAttachments:
          currentAttachedFiles.length > 0 ||
          priorMessages.some((m) => (m.attachedFiles?.length ?? 0) > 0),
        hasGeneratedFiles:
          sessionKind === 'agent' && hasScopedProjectFolder
            ? false
            : priorMessages.some((m) => (m.generatedFiles?.length ?? 0) > 0),
        hasWorkspaceFiles:
          sessionKind === 'agent' && hasScopedProjectFolder
            ? false
            : turnWorkspaceFiles.length > 0,
        includeWorkspaceFileTool:
          sessionKind === 'agent' && hasScopedProjectFolder
            ? false
            : hasExplicitWorkspaceFileSaveIntent(
                continueTargetMsg
                  ? priorMessages[priorMessages.length - 1]?.content ?? rawInput
                  : rawInput,
              ),
        allowAiFileEdits: currentWs.settings.allowAiFileEdits,
        sessionKind,
        hasScopedProjectFolder,
        memoryRetrievalEnabled: currentWs.settings.memoryRetrievalEnabled,
        useCompactToolSchemas: sessionKind === 'agent' ? agentProfile.useCompactToolSchemas : false,
        codeRunnerEnabled: Boolean(currentWs.settings.codeRunnerEnabled),
        hasTabularFiles: turnHasTabularFiles,
        canCompareFiles: turnReadableNames.size >= 2,
        webSearchEnabled: Boolean(currentWs.settings.webSearch?.enabled),
        allowWebPageFetch: currentWs.settings.webSearch?.allowPageFetch !== false,
        generateImageEnabled: Boolean(currentWs.settings.localImage?.enabled),
      });
      const optInLocal =
        effectiveLimit >= 1024
          ? selectOptInLocalAndMcpTools(currentWs.settings, sessionKind, {
              profile: agentProfile,
              modelContextLimit: effectiveLimit,
              includeSwarm: canEnableSwarmTool(currentWs.settings, currentModel),
              swarmWorkerOptions: listAvailableSwarmWorkers(currentWs.settings, currentWs.models),
              activeModelId: currentModel.id,
              userMessage: rawInput,
            })
          : { definitions: [], mcpLookup: new Map() };
      const selectedTools = [...baseSelectedTools, ...optInLocal.definitions];
      const optInMcpLookup = optInLocal.mcpLookup;

      const requestToolApproval = (
        approval: PendingToolApproval,
      ): Promise<'allow' | 'deny' | 'cancel'> => {
        if (
          shouldAutoApproveToolAction(workspaceRef.current.settings.localPermissionMode, {
            kind: approval.kind,
            command:
              approval.kind === 'run_check' || approval.kind === 'preview_webapp'
                ? approval.targetLabel
                : undefined,
            mcpRequireApproval: true,
          })
        ) {
          return Promise.resolve('allow');
        }
        return new Promise((resolve) => {
          if (pendingToolApprovalResolverRef.current) {
            pendingToolApprovalResolverRef.current('cancel');
          }
          pendingToolApprovalResolverRef.current = (decision) => {
            pendingToolApprovalResolverRef.current = null;
            setPendingToolApproval(null);
            resolve(decision);
          };
          setPendingToolApproval({ ...approval, sessionId: targetSessionId });
        });
      };

      let activePlanSteps: AgentPlanStep[] = initialTaskPlan ? [...initialTaskPlan] : [];
      const workingState = createEmptyWorkingState();

      const turnWebAppNotes = formatWebAppConsoleErrorsBlock(
        liveWebAppsRef.current,
        targetSessionId,
        currentWs.settings.projectTools?.rootDir,
      );
      const turnCoreInstruction = buildEffectiveCoreInstruction(
        currentWs.settings,
        selectedTools,
        turnWorkspaceFiles,
        sessionKind,
        sessionKind === 'agent' ? agentProfile : undefined,
        undefined,
        turnWebAppNotes || undefined,
      );
      const turnBudgetPartition = calculateBudgetPartition(
        effectiveLimit,
        currentWs.settings.outputReservePct,
        currentWs.settings.safetyMarginPct,
      );
      const turnCoreAndToolsTokens =
        estimateTokensConservative(turnCoreInstruction) +
        (selectedTools.length > 0 ? estimateTokensConservative(JSON.stringify(selectedTools)) : 0);
      const historyCompaction =
        sessionKind === 'agent'
          ? compactAgentSessionHistoryIfNeeded(historyTurns, {
              promptBudget: turnBudgetPartition.ok
                ? turnBudgetPartition.partition.promptBudget
                : effectiveLimit,
              coreAndToolsTokens: turnCoreAndToolsTokens,
              currentUserTokens: estimateTokensConservative(userContent),
              sessionMessages: priorMessages,
              taskGoal: targetSession.taskGoal,
              activePlan: targetSession.activePlan,
            })
          : { compacted: false, turns: historyTurns, compactedTurnCount: 0, tokensSaved: 0 };
      if (historyCompaction.compacted) {
        logger.info(
          'context',
          `Auto-compacted ${historyCompaction.compactedTurnCount} older Agent turn(s) into checkpoint (~${historyCompaction.tokensSaved} tokens saved).`,
        );
      }
      const effectiveHistoryTurns = historyCompaction.turns;
      const effectiveSummaries = historyCompaction.checkpointSummary
        ? [historyCompaction.checkpointSummary, ...summaryCandidates]
        : summaryCandidates;

      const baseAssemblyCandidates: Omit<
        AssemblyCandidates,
        'currentUserMessage' | 'conversationTurns'
      > = {
        coreInstruction: turnCoreInstruction,
        pinnedFacts: pinnedNotes.map((n) => ({
          id: n.id,
          title: n.title,
          content: n.content,
          sourceReference: n.sourceReference,
        })),
        taskState:
          targetSession.taskGoal || initialTaskPlan
            ? {
                ...(targetSession.taskGoal ? { goal: targetSession.taskGoal } : {}),
                ...(initialTaskPlan ? { planSteps: initialTaskPlan } : {}),
              }
            : undefined,
        retrievedMemories: retrievedScored.map((s) => ({
          id: s.note.id,
          title: s.note.title,
          excerpt: s.note.content,
          sourceMessageId: s.note.sourceMessageIds[0],
          relevanceScore: s.finalScore,
          isPinned: false,
        })),
        summaries: effectiveSummaries,
        ...(selectedTools.length > 0 ? { tools: selectedTools } : {}),
      };

      // 4. Deterministic budget-first context assembly with user's exact reserve % & model template
      const assemblyResult = continueTargetMsg
        ? assembleContext(
            {
              ...baseAssemblyCandidates,
              currentUserMessage: '',
              conversationTurns: [...effectiveHistoryTurns, ...continuationSeedTurns],
            },
            {
              modelContextLimit: effectiveLimit,
              outputReservePct: currentWs.settings.outputReservePct,
              safetyMarginPct: currentWs.settings.safetyMarginPct,
              templateType: currentModel.chatTemplate,
              allowEmptyUserMessage: true,
              stickyTrimBeforeTurnId: targetSession.trimmedBeforeTurnId,
            },
          )
        : assembleContext(
            {
              ...baseAssemblyCandidates,
              currentUserMessage: userContent,
              ...(currentAttachedImages.length > 0
                ? { currentUserImageUrls: currentAttachedImages.map((img) => img.dataUrl) }
                : {}),
              conversationTurns: effectiveHistoryTurns,
            },
            {
              modelContextLimit: effectiveLimit,
              outputReservePct: currentWs.settings.outputReservePct,
              safetyMarginPct: currentWs.settings.safetyMarginPct,
              templateType: currentModel.chatTemplate,
              stickyTrimBeforeTurnId: targetSession.trimmedBeforeTurnId,
            },
          );

      // 5. NEVER fall back to unbudgeted prompt on mandatory overflow
      if (!assemblyResult.ok) {
        logger.error('context', `Assembly aborted (${assemblyResult.code}): ${assemblyResult.message}`);
        setBannerError(assemblyResult.message);
        return;
      }

      const inspection = assemblyResult.inspection;
      const turnBudget = buildTurnContextBudget(inspection);
      setLastTurnInspection(inspection);

      // Persist sticky KV-cache trim watermark when Stage 3 trims a chunk of old turns
      if (
        inspection.nextTrimBeforeTurnId &&
        inspection.nextTrimBeforeTurnId !== targetSession.trimmedBeforeTurnId
      ) {
        const nextWm = inspection.nextTrimBeforeTurnId;
        setWorkspace((prev) => ({
          ...prev,
          sessions: prev.sessions.map((s) =>
            s.id === targetSessionId ? { ...s, trimmedBeforeTurnId: nextWm } : s,
          ),
        }));
      }

      const sources: string[] = [
        ...pinnedNotes.map((n) => `Pinned rule: ${n.title} (${n.sourceReference})`),
        ...retrievedScored
          .filter((s) => inspection.includedMemoryIds.includes(s.note.id))
          .map((s) => `Memory note: ${s.note.title} (${s.note.sourceReference})`),
        ...summaryCandidates
          .filter((s) => inspection.includedMemoryIds.includes(s.id))
          .map((s) => `Summary: Turns ${s.sourceTurnRange}`),
      ];

      const now = Date.now();
      const userMsgId = createUuid();
      const assistantMsgId = continueTargetMsg?.id ?? createUuid();
      const cleanModelName =
        !isInProcessTestProfile(currentModel) && currentWs.settings.selectedLmModel
          ? resolveModelDisplayName(
              currentWs.settings.selectedLmModel,
              currentWs.settings.modelDisplayAliases,
            )
          : currentModel.name;
      const resolvedModelOrigin = resolveModelOrigin(
        {
          modelId:
            !isInProcessTestProfile(currentModel) && currentWs.settings.selectedLmModel
              ? currentWs.settings.selectedLmModel
              : undefined,
          profileName: currentModel.name,
          architecture: currentModel.architecture,
          backendType: currentModel.backendType,
        },
        currentWs.settings.modelIconOverrides,
      );
      const modelDisplayLabel = `${cleanModelName} · ${currentModel.chatTemplate}`;

      const turnStartEpoch = continueTargetMsg
        ? now - (continueTargetMsg.thinkingDurationMs ?? 0)
        : now;
      const turnStartPerf =
        performance.now() - (continueTargetMsg?.thinkingDurationMs ?? 0);

      if (continueTargetMsg) {
        setWorkspace((prev) => ({
          ...prev,
          sessions: prev.sessions.map((s) => {
            if (s.id !== targetSessionId) return s;
            return {
              ...s,
              updatedAt: now,
              messages: s.messages.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      modelInfo: modelDisplayLabel,
                      modelName: cleanModelName,
                      modelOrigin: resolvedModelOrigin,
                      stopReason: undefined,
                      isThinkingActive: false,
                      thinkingStartedAt: turnStartEpoch,
                      turnBudget,
                    }
                  : m,
              ),
            };
          }),
        }));
      } else {
        const userMessage: ChatMessage = {
          id: userMsgId,
          role: 'user',
          authorName: currentWs.settings.userProfile?.username?.trim() || 'You',
          createdAt: now,
          content: rawInput,
          ...(currentAttachedFiles.length > 0 ? { attachedFiles: currentAttachedFiles } : {}),
          ...(currentAttachedImages.length > 0 ? { attachedImages: currentAttachedImages } : {}),
          sources: [],
        };

        const assistantPlaceholder: ChatMessage = {
          id: assistantMsgId,
          role: 'assistant',
          authorName: 'LowCon',
          createdAt: now + 1,
          thinkingStartedAt: turnStartEpoch,
          modelInfo: modelDisplayLabel,
          modelName: cleanModelName,
          modelOrigin: resolvedModelOrigin,
          ...(activePlanSteps.length > 0 ? { planSteps: activePlanSteps } : {}),
          content: '',
          sources,
          turnBudget,
        };

        // Append (or replace from retry point) messages & auto-title new sessions
        setWorkspace((prev) => ({
          ...prev,
          sessions: prev.sessions.map((s) => {
            if (s.id !== targetSessionId) return s;
            const idx = params.truncateFromMessageId
              ? s.messages.findIndex((m) => m.id === params.truncateFromMessageId)
              : -1;
            const baseMsgs = idx >= 0 ? s.messages.slice(0, idx) : s.messages;
            const shouldRename =
              baseMsgs.length === 0 &&
              (s.title === 'New local session' ||
                s.title === 'New agent task' ||
                s.title === 'Context strategy / 8K model');
            return {
              ...s,
              ...(sessionKind === 'agent' ? { activePlan: undefined } : {}),
              title: shouldRename
                ? safeTruncateChars(
                    rawInput ||
                      currentAttachedFiles[0]?.name ||
                      currentAttachedImages[0]?.name ||
                      'Attached file',
                    36,
                  )
                : s.title,
              updatedAt: now,
              messages: [...baseMsgs, userMessage, assistantPlaceholder],
            };
          }),
        }));
      }

      // Progressive word-by-word drip queue for visible answer text
      activeDripCleanupRef.current?.();

      if (params.clearComposer) {
        setComposerText('');
        setAttachedFiles([]);
        setAttachedImages([]);
      }
      setGeneratingSessionId(targetSessionId);
      setLiveTokensPerSecond(null);

      const initialMaxTokens = computeTurnMaxTokens(
        inspection,
        currentWs.settings.expandReplyToFreeContext !== false,
      );
      logger.info(
        'chat',
        `Dispatching turn (session=${targetSessionId.slice(0, 8)}, packed=${inspection.totalTokens}/${inspection.budgetPartition.promptBudget}, max_tokens=${initialMaxTokens}, reserve=${inspection.budgetPartition.outputReserve}, pinned=${pinnedNotes.length}, retrieved=${retrievedScored.length})`,
      );

      let pendingWordQueue = '';
      let activeThinkingStartPerf: number | null = null;
      let streamCompletion: {
        totalTokens: number;
        stopReason: StreamStopReason;
        tokensPerSecond: number;
      } | null = null;
      let dripStopped = false;
      const collectedFiles: GeneratedFileArtifact[] = [
        ...(continueTargetMsg?.generatedFiles ?? []),
      ];
      const collectedImages: GeneratedImageArtifact[] = [
        ...(continueTargetMsg?.generatedImages ?? []),
      ];
      let imageGenSummaryThisTurn = '';
      const toolActivityLabels: string[] = [...(continueTargetMsg?.toolActivity ?? [])];
      const actionEntries: AgentActionEntry[] = [...(continueTargetMsg?.actionEntries ?? [])];
      const workTimeline: Array<{ kind: 'thinking'; id: string; text: string } | { kind: 'tool'; entryId: string }> = [
        ...(continueTargetMsg?.workTimeline ?? []),
      ];
      let turnFileChanges: MessageFileChange[] = [...(continueTargetMsg?.fileChanges ?? [])];
      const turnSwarmRuns: SwarmRunRecord[] = [...(continueTargetMsg?.swarmRuns ?? [])];
      const turnFileBaselines = new Map<string, string>();
      const appendThinkingToTimeline = (delta: string) => {
        if (!delta) return;
        const last = workTimeline[workTimeline.length - 1];
        if (last && last.kind === 'thinking') {
          workTimeline[workTimeline.length - 1] = { ...last, text: last.text + delta };
        } else {
          workTimeline.push({
            kind: 'thinking',
            id: `tk_${workTimeline.length}_${createUuid().slice(0, 6)}`,
            text: delta,
          });
        }
      };
      // When a Swarm worker executes tools, route its entries to this isolated sink
      // so worker tool calls never pollute the planner's action list or timeline.
      let isolatedWorkerSink: {
        actionEntries: AgentActionEntry[];
        deletedPaths: string[];
      } | null = null;
      const pushActionEntry = (entry: AgentActionEntry) => {
        if (isolatedWorkerSink) {
          const idx = isolatedWorkerSink.actionEntries.findIndex((e) => e.id === entry.id);
          if (idx >= 0) {
            isolatedWorkerSink.actionEntries[idx] = entry;
          } else {
            isolatedWorkerSink.actionEntries.push(entry);
          }
          return;
        }
        const idx = actionEntries.findIndex((e) => e.id === entry.id);
        if (idx >= 0) {
          actionEntries[idx] = entry;
        } else {
          actionEntries.push(entry);
        }
        if (!workTimeline.some((item) => item.kind === 'tool' && item.entryId === entry.id)) {
          workTimeline.push({ kind: 'tool', entryId: entry.id });
        }
      };
      const sessionAttachedFiles: AttachedFileAttachment[] = [
        ...priorMessages.flatMap((m) => m.attachedFiles ?? []),
        ...currentAttachedFiles,
      ];
      let sessionMemoryNotes = [...currentWs.memoryNotes];

      const getSessionGeneratedFiles = (): GeneratedFileArtifact[] => {
        const byFilename = new Map<string, GeneratedFileArtifact>();
        for (const msg of priorMessages) {
          for (const file of msg.generatedFiles ?? []) {
            byFilename.set(file.filename.toLowerCase(), file);
          }
        }
        for (const file of collectedFiles) {
          byFilename.set(file.filename.toLowerCase(), file);
        }
        return Array.from(byFilename.values());
      };

    const upsertCollectedFile = (artifact: GeneratedFileArtifact) => {
      const existingIdx = collectedFiles.findIndex(
        (f) => f.id === artifact.id || f.filename.toLowerCase() === artifact.filename.toLowerCase(),
      );
      if (existingIdx !== -1) {
        collectedFiles[existingIdx] = artifact;
      } else {
        collectedFiles.push(artifact);
      }
    };

    const updateAssistantMessage = (updater: (m: ChatMessage) => ChatMessage) => {
      setWorkspace((prev) => ({
        ...prev,
        sessions: prev.sessions.map((s) => {
          if (s.id !== targetSessionId) return s;
          return {
            ...s,
            updatedAt: Date.now(),
            messages: s.messages.map((m) => (m.id === assistantMsgId ? updater(m) : m)),
          };
        }),
      }));
    };

    const getTotalThinkingDurationMs = (): number | undefined => {
      return Math.max(100, performance.now() - turnStartPerf);
    };

    const pauseThinkingTimer = () => {
      if (activeThinkingStartPerf === null) {
        return;
      }
      const elapsedMs = Math.max(100, performance.now() - turnStartPerf);
      activeThinkingStartPerf = null;
      const toolNameSet =
        selectedTools.length > 0 ? new Set(selectedTools.map((t) => t.function.name)) : null;
      updateAssistantMessage((m) => ({
        ...m,
        isThinkingActive: false,
        thinkingDurationMs: elapsedMs,
        ...(toolNameSet && m.thinkingContent
          ? { thinkingContent: stripFallbackToolCallMarkup(m.thinkingContent, toolNameSet) }
          : {}),
      }));
    };

    // KV-cache prefix stability: keep `baseAssemblyCandidates.taskState` frozen during
    // a multi-round turn so the top system message stays byte-identical across rounds;
    // live plan progress is delivered in the trailing tool result's `_working_state` digest.
    const applyPlanStepsUpdate = (nextSteps: AgentPlanStep[]) => {
      activePlanSteps = nextSteps;
      setWorkspace((prev) => ({
        ...prev,
        sessions: prev.sessions.map((s) =>
          s.id === targetSessionId ? { ...s, activePlan: nextSteps } : s,
        ),
      }));
      updateAssistantMessage((m) => ({
        ...m,
        planSteps: nextSteps,
      }));
    };

      let hadUnresolvedToolError = false;
      let hadDeniedApproval = false;
      let hitRoundLimit = false;
      let cancelledDuringApproval = false;
      let hadUnresolvedIncompletePlan = false;
      let usePromptToolFallback = false;

      const finalizeStream = (completion: NonNullable<typeof streamCompletion>) => {
      const finalizedPlan = finalizeCompletedPlanSteps(activePlanSteps, completion.stopReason, {
        hadError: hadUnresolvedToolError,
        hadDeniedApproval,
        hitRoundLimit,
        cancelled: cancelledDuringApproval,
        hadUnresolvedIncompletePlan,
      });
      if (finalizedPlan !== activePlanSteps) {
        applyPlanStepsUpdate(finalizedPlan);
      }
      const thinkingDurationMs = getTotalThinkingDurationMs();
      activeThinkingStartPerf = null;
      updateAssistantMessage((m) => {
        const toolNameSet =
          selectedTools.length > 0 ? new Set(selectedTools.map((t) => t.function.name)) : null;
        const rawStripped = toolNameSet
          ? stripFallbackToolCallMarkup(m.content, toolNameSet)
          : m.content;
        const strippedThinking =
          toolNameSet && m.thinkingContent
            ? stripFallbackToolCallMarkup(m.thinkingContent, toolNameSet)
            : m.thinkingContent;
        const cleaned = rawStripped.replace(/\n{3,}/g, '\n\n').trim();
        const fallbackSummary =
          cleaned || buildEmptyReplyFallbackSummary(collectedFiles, toolActivityLabels);
        return {
          ...m,
          content: fallbackSummary,
          ...(strippedThinking !== undefined ? { thinkingContent: strippedThinking } : {}),
          tokenCount: completion.totalTokens,
          tokensPerSecond:
            completion.tokensPerSecond > 0 ? completion.tokensPerSecond : m.tokensPerSecond,
          stopReason: completion.stopReason,
          isThinkingActive: false,
          thinkingDurationMs: thinkingDurationMs ?? m.thinkingDurationMs,
          ...(activePlanSteps.length > 0 ? { planSteps: [...activePlanSteps] } : {}),
          ...(collectedFiles.length > 0 ? { generatedFiles: [...collectedFiles] } : {}),
          ...(collectedImages.length > 0 ? { generatedImages: [...collectedImages] } : {}),
          ...(toolActivityLabels.length > 0 ? { toolActivity: [...toolActivityLabels] } : {}),
          ...(actionEntries.length > 0 ? { actionEntries: [...actionEntries] } : {}),
          ...(workTimeline.length > 0 ? { workTimeline: workTimeline.map((item) => ({ ...item })) } : {}),
          ...(turnFileChanges.length > 0 ? { fileChanges: [...turnFileChanges] } : {}),
          ...(turnSwarmRuns.length > 0 ? { swarmRuns: [...turnSwarmRuns] } : {}),
        };
      });
      setLiveTokensPerSecond(null);
      setLastTurnInspection(null);
      setGeneratingSessionId((curr) => (curr === targetSessionId ? null : curr));
    };

    const dripTimer = setInterval(() => {
      if (dripStopped) return;

      if (pendingWordQueue.length > 0) {
        const wordsPerTick =
          pendingWordQueue.length > 240
            ? 5
            : pendingWordQueue.length > 100
              ? 3
              : pendingWordQueue.length > 40
                ? 2
                : 1;
        const { chunk, rest } = takeNextWordChunk(
          pendingWordQueue,
          wordsPerTick,
          streamCompletion !== null,
        );
        pendingWordQueue = rest;

        if (chunk) {
          updateAssistantMessage((m) => ({ ...m, content: m.content + chunk }));
        }
      }

      if (streamCompletion && pendingWordQueue.length === 0) {
        stopDrip();
        finalizeStream(streamCompletion);
      }
    }, 22);

    const handleCancelDrip = () => {
      dripStopped = true;
      clearInterval(dripTimer);
      pendingWordQueue = '';
      if (activeDripCleanupRef.current === handleCancelDrip) {
        activeDripCleanupRef.current = null;
      }
      setLiveTokensPerSecond(null);
      const cancelledThinkingDurationMs = getTotalThinkingDurationMs();
      activeThinkingStartPerf = null;
      updateAssistantMessage((m) => ({
        ...m,
        isThinkingActive: false,
        ...(cancelledThinkingDurationMs !== undefined
          ? { thinkingDurationMs: cancelledThinkingDurationMs }
          : {}),
        content: m.content
          ? `${m.content}\n\n[Generation stopped by user]`
          : '[Generation stopped by user]',
      }));
      setGeneratingSessionId((curr) => (curr === targetSessionId ? null : curr));
    };

    const stopDrip = () => {
      dripStopped = true;
      clearInterval(dripTimer);
      pendingWordQueue = '';
      if (
        activeDripCleanupRef.current === stopDrip ||
        activeDripCleanupRef.current === handleCancelDrip
      ) {
        activeDripCleanupRef.current = null;
      }
    };
    activeDripCleanupRef.current = stopDrip;

    type StepOutcome =
      | {
          status: 'complete';
          totalTokens: number;
          stopReason: StreamStopReason;
          tokensPerSecond: number;
          promptTokens?: number;
          toolCalls?: ToolCallRecord[];
          rawText: string;
          dedupedText: string;
        }
      | { status: 'thinking_guard'; rawThinking: string }
      | { status: 'cancelled' }
      | { status: 'error'; message: string };

    const executedReadSignatures = new Set<string>();
    const plannerReadCallIds = new Map<string, string>();
    const clearExecutedReadSigs = () => {
      executedReadSignatures.clear();
      plannerReadCallIds.clear();
    };

    let lastTurnCompactedToolRounds = 0;
    const buildActiveTurnBudget = (insp: PromptInspection) => {
      const base = buildTurnContextBudget(insp);
      return lastTurnCompactedToolRounds > 0
        ? { ...base, compactedToolRounds: lastTurnCompactedToolRounds }
        : base;
    };
    const countCompactedToolTurns = (
      originalTurns: ConversationTurnCandidate[],
      candidateTurns: ConversationTurnCandidate[],
    ): number => {
      const origToolContents = new Map<string, string>();
      for (const t of originalTurns) {
        if (t.role === 'tool') origToolContents.set(t.id, t.content);
      }
      if (origToolContents.size === 0) return 0;
      let changed = 0;
      const seen = new Set<string>();
      for (const t of candidateTurns) {
        if (t.role !== 'tool') continue;
        seen.add(t.id);
        const orig = origToolContents.get(t.id);
        if (orig !== undefined && orig !== t.content) {
          changed += 1;
        }
      }
      for (const id of origToolContents.keys()) {
        if (!seen.has(id)) changed += 1;
      }
      return Math.max(changed, 1);
    };

    const assembleWithCompaction = (
      turnCandidates: ConversationTurnCandidate[],
      compactedCandidateTurns?: ConversationTurnCandidate[],
    ) => {
      const inTurnIds = new Set(turnCandidates.map((t) => t.id));
      const needsToolCompaction = (res: ReturnType<typeof assembleContext>) =>
        (!res.ok && res.code === 'MANDATORY_EXCEEDS_BUDGET') ||
        didAssembleDropInTurnCandidates(res, inTurnIds);
      const baseOptions = {
        modelContextLimit: effectiveLimit,
        outputReservePct: currentWs.settings.outputReservePct,
        safetyMarginPct: currentWs.settings.safetyMarginPct,
        templateType: currentModel.chatTemplate,
        allowEmptyUserMessage: true,
        trimToTargetRatio: 0.9,
      };
      let next = assembleContext(
        {
          ...baseAssemblyCandidates,
          currentUserMessage: '',
          conversationTurns: [...effectiveHistoryTurns, ...turnCandidates],
        },
        baseOptions,
      );
      let compactedCount = 0;
      if (needsToolCompaction(next) && compactedCandidateTurns) {
        clearExecutedReadSigs();
        const candidate = assembleContext(
          {
            ...baseAssemblyCandidates,
            currentUserMessage: '',
            conversationTurns: [...effectiveHistoryTurns, ...compactedCandidateTurns],
          },
          baseOptions,
        );
        if (candidate.ok || !next.ok) {
          next = candidate;
          compactedCount = countCompactedToolTurns(turnCandidates, compactedCandidateTurns);
        }
      }
      if (needsToolCompaction(next)) {
        clearExecutedReadSigs();
        const compactedAll = compactOlderAgentToolTurns(
          compactedCandidateTurns ?? turnCandidates,
          Math.max(1, agentProfile.keepRecentToolGroups - 1),
          false,
        );
        const candidate = assembleContext(
          {
            ...baseAssemblyCandidates,
            currentUserMessage: '',
            conversationTurns: [...effectiveHistoryTurns, ...compactedAll],
          },
          baseOptions,
        );
        if (candidate.ok || !next.ok) {
          next = candidate;
          compactedCount = countCompactedToolTurns(turnCandidates, compactedAll);
        }
      }
      if (needsToolCompaction(next)) {
        clearExecutedReadSigs();
        const distilled = distillOlderToolTurns(
          compactOlderAgentToolTurns(compactedCandidateTurns ?? turnCandidates, 1, true),
          2,
        );
        const candidate = assembleContext(
          {
            ...baseAssemblyCandidates,
            currentUserMessage: '',
            conversationTurns: [...effectiveHistoryTurns, ...distilled],
          },
          baseOptions,
        );
        if (candidate.ok || !next.ok) {
          next = candidate;
          compactedCount = countCompactedToolTurns(turnCandidates, distilled);
        }
      }
      if (needsToolCompaction(next)) {
        clearExecutedReadSigs();
        // Keep the newest tool group readable (avoid compacting the fresh read into a re-read loop)
        const tightKeepNewest = distillOlderToolTurns(
          compactOlderAgentToolTurns(compactedCandidateTurns ?? turnCandidates, 1, true),
          1,
        );
        const keepNewestCandidate = assembleContext(
          {
            ...baseAssemblyCandidates,
            currentUserMessage: '',
            conversationTurns: [...effectiveHistoryTurns, ...tightKeepNewest],
          },
          baseOptions,
        );
        if (keepNewestCandidate.ok || !next.ok) {
          next = keepNewestCandidate;
          compactedCount = countCompactedToolTurns(turnCandidates, tightKeepNewest);
        }
        // Only trim the newest tool payload if even a single preserved group exceeds the budget
        if (needsToolCompaction(next)) {
          const emergency = tightKeepNewest.map((t) =>
            t.role === 'tool' && t.content.length > 1200
              ? { ...t, content: compactToolResultForPrompt(t.name || 'tool', t.content, 1200) }
              : t,
          );
          const candidate = assembleContext(
            {
              ...baseAssemblyCandidates,
              currentUserMessage: '',
              conversationTurns: [...effectiveHistoryTurns, ...emergency],
            },
            baseOptions,
          );
          if (candidate.ok || !next.ok) {
            next = candidate;
            compactedCount = countCompactedToolTurns(turnCandidates, emergency);
          }
        }
      }
      if (compactedCount > 0 && compactedCount !== lastTurnCompactedToolRounds) {
        logger.warn(
          'chat',
          `Compacted ${compactedCount} older tool output(s) to fit the ${effectiveLimit}-token context window.`,
        );
      }
      lastTurnCompactedToolRounds = compactedCount;
      return next;
    };

    const runStep = (
      stepInspection: PromptInspection,
      isFinalRound: boolean,
      stepOptions?: {
        reasoningEffortOverride?: 'low' | 'medium' | 'high';
        allowThinkingGuard?: boolean;
        stripOverlapFromExisting?: string;
        needsParagraphBreakBeforeFirstToken?: boolean;
      },
    ): Promise<StepOutcome> =>
      new Promise((resolve) => {
        let stepRawText = '';
        let stepDedupedText = '';
        let stepThinkingText = '';
        let guardAborted = false;
        let overlapBuffer = '';
        let overlapResolved = !stepOptions?.stripOverlapFromExisting;
        let emittedFirstVisible = false;
        let pendingThinkingBuffer = '';
        let pendingThinkingEntered = false;
        let pendingProgressTps: number | undefined;
        let pendingProgressTokens: number | undefined;
        let uiFlushTimer: ReturnType<typeof setTimeout> | null = null;
        const flushBufferedUiUpdates = () => {
          if (uiFlushTimer) {
            clearTimeout(uiFlushTimer);
            uiFlushTimer = null;
          }
          const thinkingDelta = pendingThinkingBuffer;
          const enteredThinkingFlag = pendingThinkingEntered;
          const tps = pendingProgressTps;
          const tokCount = pendingProgressTokens;
          pendingThinkingBuffer = '';
          pendingThinkingEntered = false;
          pendingProgressTps = undefined;
          pendingProgressTokens = undefined;
          if (tps !== undefined && tps > 0) {
            setLiveTokensPerSecond(tps);
          }
          if (thinkingDelta || enteredThinkingFlag || tps !== undefined || tokCount !== undefined) {
            if (thinkingDelta) {
              appendThinkingToTimeline(thinkingDelta);
            }
            updateAssistantMessage((m) => ({
              ...m,
              ...(thinkingDelta ? { thinkingContent: (m.thinkingContent ?? '') + thinkingDelta } : {}),
              ...(workTimeline.length > 0 ? { workTimeline: workTimeline.map((item) => ({ ...item })) } : {}),
              ...(enteredThinkingFlag
                ? {
                    isThinkingActive: true,
                    thinkingStartedAt: m.thinkingStartedAt ?? turnStartEpoch,
                  }
                : {}),
              ...(tps !== undefined && tps > 0 ? { tokensPerSecond: tps } : {}),
              ...(tokCount !== undefined && tokCount > 0 ? { tokenCount: tokCount } : {}),
            }));
          }
        };
        const scheduleUiFlush = (immediate = false) => {
          if (immediate) {
            flushBufferedUiUpdates();
            return;
          }
          if (!uiFlushTimer) {
            uiFlushTimer = setTimeout(flushBufferedUiUpdates, 75);
          }
        };
        const stepMaxTokens = computeTurnMaxTokens(
          stepInspection,
          workspaceRef.current.settings.expandReplyToFreeContext !== false,
        );

        const pushVisibleChunk = (text: string) => {
          if (!text) return;
          let normalizedText = text;
          if (!emittedFirstVisible && text.trim()) {
            emittedFirstVisible = true;
            if (stepOptions?.needsParagraphBreakBeforeFirstToken && !/^\s/.test(text)) {
              normalizedText = `\n\n${text}`;
            }
          }
          stepDedupedText += normalizedText;
          codeFilter.push(normalizedText);
        };

        const codeFilter = new DuplicateFileCodeFilter(
          () => collectedFiles,
          (filteredText) => {
            if (!dripStopped && !toolCallStartedInStep && filteredText) {
              pendingWordQueue += filteredText;
            }
          },
        );
        const sendNativeTools = !isFinalRound && !usePromptToolFallback;
        const activeToolNamesForStep =
          !isFinalRound && selectedTools.length > 0
            ? selectedTools.map((t) => t.function.name)
            : undefined;
        void controllerRef.current!.startGeneration(
          targetSessionId,
          {
            exactRenderedPrompt: stepInspection.exactRenderedPrompt,
            structuredMessages: stepInspection.structuredMessages,
            maxTokens: stepMaxTokens,
            contextLength: stepInspection.budgetPartition.modelLimit,
            temperature: sessionKind === 'agent' ? agentProfile.toolTemperature : 0.7,
            topP: 0.9,
            // Let LM Studio apply the loaded model's native GGUF EOS/stop tokens rather than
            // injecting a hardcoded ChatML stop list that mismatches Gemma/Llama/Mistral models.
            stopSequences:
              !isInProcessTestProfile(currentModel)
                ? []
                : stopSequencesForTemplate(currentModel.chatTemplate),
            lmStudioEndpoint: workspaceRef.current.settings.lmStudioEndpoint,
            selectedLmModel: workspaceRef.current.settings.selectedLmModel,
            backendType: currentModel.backendType,
            localFilePath: currentModel.localFilePath,
            mmprojPath: currentModel.mmprojPath,
            ...(() => {
              if (currentModel.backendType !== 'lowcon_local') {
                return {
                  gpuLayers: workspaceRef.current.settings.localGguf?.gpuLayers,
                  llamaServerPath: workspaceRef.current.settings.localGguf?.llamaServerPath,
                };
              }
              const ggufCfg = resolveEffectiveGgufLoadSettings(
                currentModel,
                workspaceRef.current.settings.localGguf,
                getActiveContextLimitOverride(
                  currentModel,
                  workspaceRef.current.settings,
                  detectedVramTotalBytesRef.current,
                ),
              );
              return {
                gpuLayers: ggufCfg.gpuLayers,
                flashAttention: ggufCfg.flashAttention,
                cacheTypeK: ggufCfg.cacheTypeK,
                cacheTypeV: ggufCfg.cacheTypeV,
                threads: ggufCfg.threads,
                batchSize: ggufCfg.batchSize,
                ubatchSize: ggufCfg.ubatchSize,
                draftModelPath: ggufCfg.draftModelPath,
                extraArgs: ggufCfg.extraArgs,
                llamaServerPath: ggufCfg.runtimePath || workspaceRef.current.settings.localGguf?.llamaServerPath,
              };
            })(),
            reasoningEffort:
              stepOptions?.reasoningEffortOverride ??
              (workspaceRef.current.settings.promptEffortEnabled
                ? undefined
                : workspaceRef.current.settings.effortLevel),
            tools: sendNativeTools ? stepInspection.tools : undefined,
            toolChoice:
              sendNativeTools && stepInspection.tools?.length ? 'auto' : undefined,
            activeToolNames: activeToolNamesForStep,
          },
          {
            onThinkingToken: (token) => {
              if (dripStopped || guardAborted || !token) return;
              const enteredThinking = activeThinkingStartPerf === null;
              if (enteredThinking) {
                activeThinkingStartPerf = performance.now();
                pendingThinkingEntered = true;
              }
              const normalizedToken =
                stepThinkingText.length === 0 &&
                currentTurnThinkingText.trim().length > 0 &&
                !/\s$/.test(currentTurnThinkingText) &&
                !/^\s/.test(token)
                  ? `\n\n${token}`
                  : token;
              stepThinkingText += normalizedToken;
              currentTurnThinkingText += normalizedToken;
              pendingThinkingBuffer += normalizedToken;
              scheduleUiFlush(enteredThinking);

              if (
                stepOptions?.allowThinkingGuard &&
                workspaceRef.current.settings.thinkingGuardEnabled === true &&
                stepMaxTokens >= 256 &&
                !stepRawText.trim()
              ) {
                const estThinkingTokens = Math.ceil(stepThinkingText.length / 3.5);
                if (estThinkingTokens >= Math.floor(stepMaxTokens * THINKING_GUARD_RATIO)) {
                  guardAborted = true;
                  controllerRef.current?.cancelGeneration();
                }
              }
            },
            onToolCallDetected: (toolName) => {
              if (dripStopped || toolName === UPDATE_PLAN_TOOL_NAME) return;
              flushBufferedUiUpdates();
              pauseThinkingTimer();
              // Keep short user-facing status announcements visible outside "Worked for Xs",
              // while moving long/scratchpad thinking-out-loud atomically into workTimeline.
              let foldedProvisionalDelta = '';
              let keepBriefVisible = false;
              const provisionalNarration = stepDedupedText.trim();
              if (!toolCallStartedInStep) {
                toolCallStartedInStep = true;
                pendingWordQueue = '';
                preFoldTimeline = workTimeline.map((item) => ({ ...item }));
                hasPreFoldSnapshot = true;
                preFoldThinkingText = currentTurnThinkingText;
                if (provisionalNarration && isBriefStatusAnnouncement(provisionalNarration)) {
                  keepBriefVisible = true;
                } else if (provisionalNarration) {
                  const lastTl = workTimeline[workTimeline.length - 1];
                  const tlPrefix =
                    lastTl &&
                    lastTl.kind === 'thinking' &&
                    lastTl.text.trim() &&
                    !/\s$/.test(lastTl.text)
                      ? '\n\n'
                      : '';
                  appendThinkingToTimeline(`${tlPrefix}${provisionalNarration}`);
                  const thinkPrefix =
                    currentTurnThinkingText.trim() && !/\s$/.test(currentTurnThinkingText)
                      ? '\n\n'
                      : '';
                  foldedProvisionalDelta = `${thinkPrefix}${provisionalNarration}`;
                  provisionalFoldedDelta = foldedProvisionalDelta;
                  currentTurnThinkingText += foldedProvisionalDelta;
                }
              } else {
                pendingWordQueue = '';
                keepBriefVisible = Boolean(
                  provisionalNarration && isBriefStatusAnnouncement(provisionalNarration),
                );
              }
              const nextContent = keepBriefVisible
                ? `${committedVisibleContent}${stepDedupedText}`
                : committedVisibleContent;
              const label = getToolPendingActivityLabel(toolName);
              const liveEntry: AgentActionEntry = {
                id: 'live_pending_action',
                kind: toolName === RUN_CHECK_TOOL_NAME ? 'command' : 'other',
                verb: 'Running',
                label,
                status: 'running',
              };
              updateAssistantMessage((m) => ({
                ...m,
                content: nextContent,
                ...(foldedProvisionalDelta
                  ? {
                      thinkingContent: (m.thinkingContent ?? '') + foldedProvisionalDelta,
                      workTimeline: workTimeline.map((item) => ({ ...item })),
                    }
                  : {}),
                toolActivity: [...toolActivityLabels, label],
                actionEntries: [...actionEntries, liveEntry],
              }));
            },
            onToken: (token) => {
              if (dripStopped || guardAborted) return;
              if (token.trim() && activeThinkingStartPerf !== null) {
                flushBufferedUiUpdates();
                pauseThinkingTimer();
              }
              stepRawText += token;
              if (!overlapResolved && stepOptions?.stripOverlapFromExisting) {
                overlapBuffer += token;
                if (overlapBuffer.length >= 120 || overlapBuffer.includes('\n')) {
                  overlapResolved = true;
                  const deduped = dedupeContinuationOverlap(
                    stepOptions.stripOverlapFromExisting,
                    overlapBuffer,
                  );
                  overlapBuffer = '';
                  pushVisibleChunk(deduped);
                }
              } else {
                pushVisibleChunk(token);
              }
            },
            onProgress: (progress) => {
              if (dripStopped) return;
              const liveTokenCount = cumulativeTokens + progress.totalTokens;
              if (progress.tokensPerSecond > 0 || liveTokenCount > 0) {
                if (progress.tokensPerSecond > 0) {
                  pendingProgressTps = progress.tokensPerSecond;
                }
                if (liveTokenCount > 0) {
                  pendingProgressTokens = liveTokenCount;
                }
                scheduleUiFlush(false);
              }
            },
            onComplete: (totalTokens, stopReason, stats) => {
              flushBufferedUiUpdates();
              if (!overlapResolved && overlapBuffer.length > 0 && stepOptions?.stripOverlapFromExisting) {
                overlapResolved = true;
                const deduped = dedupeContinuationOverlap(
                  stepOptions.stripOverlapFromExisting,
                  overlapBuffer,
                );
                overlapBuffer = '';
                pushVisibleChunk(deduped);
              }
              codeFilter.flush();
              resolve({
                status: 'complete',
                totalTokens,
                stopReason,
                tokensPerSecond: stats?.tokensPerSecond ?? 0,
                ...(stats?.promptTokens !== undefined ? { promptTokens: stats.promptTokens } : {}),
                toolCalls: stats?.toolCalls,
                rawText: stepRawText,
                dedupedText: stepDedupedText,
              });
            },
            onCancelled: () => {
              flushBufferedUiUpdates();
              if (guardAborted) {
                resolve({ status: 'thinking_guard', rawThinking: stepThinkingText });
                return;
              }
              resolve({ status: 'cancelled' });
            },
            onError: (message) => {
              flushBufferedUiUpdates();
              if (!overlapResolved && overlapBuffer.length > 0 && stepOptions?.stripOverlapFromExisting) {
                overlapResolved = true;
                const deduped = dedupeContinuationOverlap(
                  stepOptions.stripOverlapFromExisting,
                  overlapBuffer,
                );
                overlapBuffer = '';
                pushVisibleChunk(deduped);
              }
              codeFilter.flush();
              resolve({ status: 'error', message });
            },
          },
        );
      });

    // Wait for any in-flight LM Studio model unload to complete before loading/running the next model
    if (pendingUnloadRef.current) {
      await pendingUnloadRef.current;
    }

    // 6. Execute bounded multi-turn tool + anti-stop continuation loop (session-isolated)
    const inTurnToolTurns: ConversationTurnCandidate[] = continueTargetMsg
      ? [...continuationSeedTurns]
      : [{ id: userMsgId, role: 'user', content: userContent, isPinned: true }];
    let currentInspection = inspection;
    let cumulativeTokens = continueTargetMsg?.tokenCount ?? 0;
    let latestTps = continueTargetMsg?.tokensPerSecond ?? 0;
    const failedCallCounts = new Map<string, number>();
    let plannerForceFinalText = false;
    let accumulatedVisibleText = existingVisibleText;
    let committedVisibleContent = existingVisibleText;
    let toolCallStartedInStep = false;
    let preFoldTimeline: typeof workTimeline = [];
    let hasPreFoldSnapshot = false;
    let preFoldThinkingText = '';
    let provisionalFoldedDelta = '';
    const stripThinkingTail = (base: string, tail: string) =>
      tail && base.endsWith(tail) ? base.slice(0, -tail.length) : base;
    let currentTurnThinkingText = existingThinkingText;
    let autoContinuationHops = 0;
    let incompletePlanNudgesUsed = 0;
    let consecutiveIncompletePlanNudges = 0;
    let unfulfilledPromiseNudges = 0;
    let roundsSincePlanUpdate = 0;
    let didEmptyAnswerNudge = false;
    let currentStepReasoningOverride: 'low' | 'medium' | 'high' | undefined =
      isThinkingHandoffResume ? 'low' : undefined;
    let currentStepOverlapPrefix: string | undefined =
      continueTargetMsg && !isResumingIncompletePlan && existingVisibleText.trim().length > 0
        ? existingVisibleText
        : undefined;

    const maxToolRounds =
      sessionKind === 'agent' ? agentProfile.maxToolRounds : MAX_TOOL_ROUNDS;
    const maxTotalSteps =
      maxToolRounds + MAX_AUTO_CONTINUATION_HOPS + (sessionKind === 'agent' ? 12 : 4);
    let toolRoundsCompleted = 0;
    let didInjectFinalRoundWrapUp = false;
    let didEmptyToolCallsWrapUp = false;

    for (let round = 0; round < maxTotalSteps; round++) {
      const reachedToolRoundCap = toolRoundsCompleted >= maxToolRounds;
      const isFinalTextRound = plannerForceFinalText || reachedToolRoundCap;
      if (
        reachedToolRoundCap &&
        !didInjectFinalRoundWrapUp &&
        sessionKind === 'agent' &&
        toolActivityLabels.length > 0 &&
        !plannerForceFinalText
      ) {
        didInjectFinalRoundWrapUp = true;
        hitRoundLimit = true;
        inTurnToolTurns.push({
          id: `final_wrapup_${round}_${createUuid().slice(0, 6)}`,
          role: 'user',
          content: buildFinalRoundWrapUpPrompt(maxToolRounds),
        });
        const wrapAssembly = assembleWithCompaction(inTurnToolTurns);
        if (wrapAssembly.ok) {
          currentInspection = wrapAssembly.inspection;
          setLastTurnInspection(currentInspection);
        }
      }

      toolCallStartedInStep = false;
      preFoldTimeline = [];
      hasPreFoldSnapshot = false;
      preFoldThinkingText = '';
      provisionalFoldedDelta = '';
      const outcome = await runStep(
        currentInspection,
        isFinalTextRound,
        {
          reasoningEffortOverride: currentStepReasoningOverride,
          allowThinkingGuard:
            !currentStepReasoningOverride && autoContinuationHops < MAX_AUTO_CONTINUATION_HOPS,
          stripOverlapFromExisting: currentStepOverlapPrefix,
          needsParagraphBreakBeforeFirstToken:
            !currentStepOverlapPrefix &&
            accumulatedVisibleText.trim().length > 0 &&
            !/\s$/.test(accumulatedVisibleText),
        },
      );

      if (outcome.status === 'cancelled') {
        stopDrip();
        setLiveTokensPerSecond(null);
        const cancelledThinkingDurationMs = getTotalThinkingDurationMs();
        activeThinkingStartPerf = null;
        logger.info('chat', `Generation cancelled (session=${targetSessionId.slice(0, 8)})`);
        updateAssistantMessage((m) => ({
          ...m,
          isThinkingActive: false,
          ...(cancelledThinkingDurationMs !== undefined
            ? { thinkingDurationMs: cancelledThinkingDurationMs }
            : {}),
          content: m.content
            ? `${m.content}\n\n[Generation stopped by user]`
            : '[Generation stopped by user]',
        }));
        setGeneratingSessionId((curr) => (curr === targetSessionId ? null : curr));
        return;
      }

      if (outcome.status === 'error') {
        // Automatic compatibility fallback: if the local model/Jinja template rejected the
        // OpenAI `tools` payload (on Round 1 OR Round 2+ when echoing role:"tool"), switch to
        // XML `<tool_call>` prompt-based tools and retry seamlessly.
        if (
          !usePromptToolFallback &&
          selectedTools.length > 0 &&
          isToolPayloadRejectionError(outcome.message)
        ) {
          usePromptToolFallback = true;
          const promptToolsBlock = buildPromptBasedToolsInstruction(
            selectedTools,
            agentProfile.useCompactToolSchemas,
          );
          baseAssemblyCandidates.coreInstruction = buildEffectiveCoreInstruction(
            workspaceRef.current.settings,
            selectedTools,
            turnWorkspaceFiles,
            sessionKind,
            sessionKind === 'agent' ? agentProfile : undefined,
            promptToolsBlock,
            turnWebAppNotes || undefined,
          );
          delete baseAssemblyCandidates.tools;
          const fallbackAssembly = assembleWithCompaction(inTurnToolTurns);
          if (fallbackAssembly.ok) {
            logger.warn(
              'chat',
              `Local server rejected native tools payload; switched to XML <tool_call> prompt fallback (${selectedTools.length} tools).`,
            );
            currentInspection = fallbackAssembly.inspection;
            setLastTurnInspection(currentInspection);
            continue;
          }
        }
        // Flush any already-queued visible words before tearing down the drip timer so
        // partial sentences never get clipped mid-word when an error interrupts streaming.
        const flushedBeforeError = pendingWordQueue;
        stopDrip();
        setLiveTokensPerSecond(null);
        const errorThinkingDurationMs = getTotalThinkingDurationMs();
        activeThinkingStartPerf = null;
        setBannerError(outcome.message);
        updateAssistantMessage((m) => {
          const combined = (m.content + flushedBeforeError).trim();
          return {
            ...m,
            isThinkingActive: false,
            ...(errorThinkingDurationMs !== undefined
              ? { thinkingDurationMs: errorThinkingDurationMs }
              : {}),
            content: combined ? `${combined}\n\n[Error: ${outcome.message}]` : outcome.message,
            isError: true,
          };
        });
        setGeneratingSessionId((curr) => (curr === targetSessionId ? null : curr));
        return;
      }

      if (outcome.status === 'thinking_guard') {
        logger.warn(
          'chat',
          `Live thinking guard interrupted long reasoning (round=${round + 1}); handing off to concise answer.`,
        );
        autoContinuationHops += 1;
        const hasNonPlanToolWork = toolActivityLabels.some((l) => !l.startsWith('Plan:'));
        if (hasNonPlanToolWork || autoContinuationHops >= MAX_AUTO_CONTINUATION_HOPS) {
          plannerForceFinalText = true;
        }
        inTurnToolTurns.push({
          id: `handoff_guard_${round}_${createUuid().slice(0, 6)}`,
          role: 'user',
          content: buildThinkingHandoffInstruction(
            currentTurnThinkingText || outcome.rawThinking,
            !plannerForceFinalText && !hasNonPlanToolWork,
          ),
        });
        currentStepReasoningOverride = 'low';
        currentStepOverlapPrefix = undefined;
        const guardAssembly = assembleWithCompaction(inTurnToolTurns);
        if (!guardAssembly.ok) {
          stopDrip();
          setLiveTokensPerSecond(null);
          const guardErrThinkingDurationMs = getTotalThinkingDurationMs();
          activeThinkingStartPerf = null;
          setBannerError(guardAssembly.message);
          updateAssistantMessage((m) => ({
            ...m,
            isThinkingActive: false,
            ...(guardErrThinkingDurationMs !== undefined
              ? { thinkingDurationMs: guardErrThinkingDurationMs }
              : {}),
            content: guardAssembly.message,
            isError: true,
          }));
          setGeneratingSessionId((curr) => (curr === targetSessionId ? null : curr));
          return;
        }
        currentInspection = guardAssembly.inspection;
        setLastTurnInspection(currentInspection);
        updateAssistantMessage((m) => ({
          ...m,
          turnBudget: buildActiveTurnBudget(currentInspection),
        }));
        continue;
      }

      cumulativeTokens += outcome.totalTokens;
      if (outcome.tokensPerSecond > 0) {
        latestTps = outcome.tokensPerSecond;
      }
      if (outcome.promptTokens !== undefined && outcome.promptTokens > 0) {
        const estimatedNow = currentInspection.totalTokens;
        const serverNow = outcome.promptTokens;
        setMeasuredPromptTokensBySession((prev) => ({
          ...prev,
          [targetSessionId]: { serverTokens: serverNow, estimatedTokens: estimatedNow },
        }));
      }

      const activeToolNameSet = new Set(selectedTools.map((t) => t.function.name));
      const normalizedRawText = outcome.rawText.replace(/\n{3,}/g, '\n\n').trim();
      const cleanedStepRaw =
        selectedTools.length > 0
          ? stripFallbackToolCallMarkup(outcome.rawText, activeToolNameSet)
          : normalizedRawText;
      const hadStrippedMarkup = selectedTools.length > 0 && cleanedStepRaw !== normalizedRawText;
      const cleanedStepDeduped = hadStrippedMarkup
        ? stripFallbackToolCallMarkup(outcome.dedupedText, activeToolNameSet)
        : outcome.dedupedText;

      if (cleanedStepDeduped) {
        if (
          hadStrippedMarkup &&
          accumulatedVisibleText.trim().length > 0 &&
          !/\s$/.test(accumulatedVisibleText) &&
          !/^\s/.test(cleanedStepDeduped)
        ) {
          accumulatedVisibleText += `\n\n${cleanedStepDeduped}`;
        } else {
          accumulatedVisibleText += cleanedStepDeduped;
        }
      }

      // Strip any leaked complete or truncated fallback tool-call markup from both
      // the pending drip queue and chat bubble on EVERY step outcome (including max_tokens).
      if (hadStrippedMarkup && outcome.dedupedText) {
        const bufferedTail = pendingWordQueue;
        pendingWordQueue = '';
        accumulatedVisibleText = stripFallbackToolCallMarkup(
          accumulatedVisibleText,
          activeToolNameSet,
        );
        updateAssistantMessage((m) => ({
          ...m,
          content: stripFallbackToolCallMarkup(m.content + bufferedTail, activeToolNameSet),
        }));
      }

      const stepTokensUsed = currentInspection.totalTokens + outcome.totalTokens;
      if (stepTokensUsed > 0) {
        setWorkspace((prev) => ({
          ...prev,
          tokenUsage: addTokenUsage(prev.tokenUsage, stepTokensUsed),
        }));
      }

      const hasToolCalls =
        !isFinalTextRound &&
        outcome.stopReason === 'tool_calls' &&
        outcome.toolCalls &&
        outcome.toolCalls.length > 0;

      if (!hasToolCalls) {
        committedVisibleContent = accumulatedVisibleText;
        if (toolCallStartedInStep) {
          pendingWordQueue = '';
          const rolledBackDelta = provisionalFoldedDelta;
          if (hasPreFoldSnapshot) {
            workTimeline.length = 0;
            workTimeline.push(...preFoldTimeline);
            currentTurnThinkingText = preFoldThinkingText;
          }
          preFoldTimeline = [];
          hasPreFoldSnapshot = false;
          provisionalFoldedDelta = '';
          updateAssistantMessage((m) => ({
            ...m,
            content: committedVisibleContent,
            ...(rolledBackDelta
              ? {
                  thinkingContent: stripThinkingTail(m.thinkingContent ?? '', rolledBackDelta),
                  workTimeline: workTimeline.map((item) => ({ ...item })),
                }
              : {}),
          }));
        }
        if (
          outcome.stopReason === 'tool_calls' &&
          !didEmptyToolCallsWrapUp &&
          round < maxTotalSteps - 1
        ) {
          didEmptyToolCallsWrapUp = true;
          plannerForceFinalText = true;
          logger.warn(
            'chat',
            'Model stopped with finish_reason=tool_calls but returned no executable tool calls; running text wrap-up round.',
          );
          inTurnToolTurns.push({
            id: `empty_tc_wrapup_${round}_${createUuid().slice(0, 6)}`,
            role: 'user',
            content:
              'Your previous tool call did not return executable arguments, so tool execution stopped. Do NOT output JSON tool calls or <tool_call> tags. Provide a clear final response summarizing what you inspected so far, what you found, and concrete next steps.',
          });
          currentStepReasoningOverride = 'low';
          const recoveryAssembly = assembleWithCompaction(inTurnToolTurns);
          if (recoveryAssembly.ok) {
            currentInspection = recoveryAssembly.inspection;
            setLastTurnInspection(currentInspection);
            updateAssistantMessage((m) => ({
              ...m,
              turnBudget: buildActiveTurnBudget(currentInspection),
            }));
            continue;
          }
        }

        const autoContinueEnabled =
          sessionKind === 'agent' ||
          workspaceRef.current.settings.autoContinueOnMaxTokens !== false;
        const canAutoContinue =
          autoContinueEnabled &&
          outcome.stopReason === 'max_tokens' &&
          autoContinuationHops < MAX_AUTO_CONTINUATION_HOPS &&
          round < maxTotalSteps - 1 &&
          (accumulatedVisibleText.trim().length > 0 || currentTurnThinkingText.trim().length > 0);

        if (canAutoContinue) {
          autoContinuationHops += 1;
          logger.info(
            'chat',
            `Hit max_tokens (hop ${autoContinuationHops}/${MAX_AUTO_CONTINUATION_HOPS}); running seamless ${
              accumulatedVisibleText.trim().length > 0 ? 'continuation' : 'thinking-to-answer handoff'
            }`,
          );
          const currentRoundVisibleText = cleanedStepDeduped.trim();
          if (currentRoundVisibleText.length > 0) {
            inTurnToolTurns.push(
              {
                id: `cont_partial_${round}_${createUuid().slice(0, 6)}`,
                role: 'assistant',
                content: currentRoundVisibleText,
              },
              {
                id: `cont_inst_${round}_${createUuid().slice(0, 6)}`,
                role: 'user',
                content: buildContinuationInstruction(currentRoundVisibleText),
              },
            );
            currentStepOverlapPrefix = currentRoundVisibleText;
            currentStepReasoningOverride = undefined;
          } else {
            const hasNonPlanToolWork = toolActivityLabels.some((l) => !l.startsWith('Plan:'));
            const hasRemainingPlanSteps =
              sessionKind === 'agent' && getIncompletePlanSteps(activePlanSteps).length > 0;
            if (
              !hasRemainingPlanSteps &&
              (hasNonPlanToolWork || autoContinuationHops >= MAX_AUTO_CONTINUATION_HOPS)
            ) {
              plannerForceFinalText = true;
            }
            inTurnToolTurns.push({
              id: `handoff_inst_${round}_${createUuid().slice(0, 6)}`,
              role: 'user',
              content: buildThinkingHandoffInstruction(
                currentTurnThinkingText,
                !plannerForceFinalText && (hasRemainingPlanSteps || !hasNonPlanToolWork),
                toolActivityLabels,
              ),
            });
            currentStepOverlapPrefix = undefined;
            currentStepReasoningOverride = 'low';
          }
          const contAssembly = assembleWithCompaction(inTurnToolTurns);
          if (contAssembly.ok) {
            currentInspection = contAssembly.inspection;
            setLastTurnInspection(currentInspection);
            updateAssistantMessage((m) => ({
              ...m,
              turnBudget: buildActiveTurnBudget(currentInspection),
            }));
            continue;
          }
          logger.warn(
            'chat',
            `Auto-continue context assembly failed (${contAssembly.code}); finalizing current output.`,
          );
        }

        // In Agent mode, automatically advance through remaining execution plan steps without
        // asking the user to click Continue. Check this BEFORE empty-answer finalization so a
        // silent pause mid-plan keeps tools enabled instead of forcing a premature text wrap-up.
        if (
          shouldNudgeIncompletePlan({
            sessionKind,
            steps: activePlanSteps,
            stopReason: outcome.stopReason,
            autoContinueEnabled,
            incompletePlanNudgesUsed,
            consecutiveIncompletePlanNudges,
            round,
            maxTotalSteps,
            toolRoundsCompleted,
            maxToolRounds,
            forceFinalTextRound: plannerForceFinalText,
            hadUnresolvedToolError,
            hadDeniedApproval,
            cancelledDuringApproval,
            hasVisibleText: accumulatedVisibleText.trim().length > 0,
          })
        ) {
          incompletePlanNudgesUsed += 1;
          consecutiveIncompletePlanNudges += 1;
          const remaining = getIncompletePlanSteps(activePlanSteps);
          logger.info(
            'chat',
            `Agent stopped with ${remaining.length} incomplete plan step(s); automatically advancing to next step (nudge #${incompletePlanNudgesUsed}, consecutive ${consecutiveIncompletePlanNudges}/2).`,
          );
          if (cleanedStepRaw.trim().length > 0) {
            inTurnToolTurns.push({
              id: `plan_pause_asst_${round}_${createUuid().slice(0, 6)}`,
              role: 'assistant',
              content: cleanedStepRaw,
            });
          }
          inTurnToolTurns.push({
            id: `plan_nudge_${round}_${createUuid().slice(0, 6)}`,
            role: 'user',
            content: buildIncompletePlanNudge(activePlanSteps),
          });
          currentStepOverlapPrefix = undefined;
          currentStepReasoningOverride = undefined;
          const planNudgeAssembly = assembleWithCompaction(inTurnToolTurns);
          if (planNudgeAssembly.ok) {
            currentInspection = planNudgeAssembly.inspection;
            setLastTurnInspection(currentInspection);
            updateAssistantMessage((m) => ({
              ...m,
              turnBudget: buildActiveTurnBudget(currentInspection),
            }));
            continue;
          }
          logger.warn(
            'chat',
            `Incomplete-plan nudge assembly failed (${planNudgeAssembly.code}); finalizing with current plan state.`,
          );
        }

        // If the Agent narrated its next tool action ("Let me check the gameState definition...:")
        // and stopped cleanly without calling a tool, nudge it to actually execute the tool!
        const shouldNudgeUnfulfilledPromise =
          sessionKind === 'agent' &&
          !plannerForceFinalText &&
          outcome.stopReason === 'done' &&
          autoContinueEnabled &&
          unfulfilledPromiseNudges < 2 &&
          round < maxTotalSteps - 1 &&
          toolRoundsCompleted < maxToolRounds &&
          !hadUnresolvedToolError &&
          !hadDeniedApproval &&
          !cancelledDuringApproval &&
          detectUnfulfilledToolPromise(cleanedStepRaw);

        if (shouldNudgeUnfulfilledPromise) {
          unfulfilledPromiseNudges += 1;
          logger.info(
            'chat',
            `Agent stopped after announcing an unexecuted action; auto-nudging tool call (#${unfulfilledPromiseNudges}/2).`,
          );
          if (cleanedStepRaw.trim().length > 0) {
            inTurnToolTurns.push({
              id: `promise_asst_${round}_${createUuid().slice(0, 6)}`,
              role: 'assistant',
              content: cleanedStepRaw,
            });
          }
          inTurnToolTurns.push({
            id: `promise_nudge_${round}_${createUuid().slice(0, 6)}`,
            role: 'user',
            content: buildUnfulfilledToolPromiseNudge(),
          });
          currentStepOverlapPrefix = undefined;
          currentStepReasoningOverride = undefined;
          const promiseAssembly = assembleWithCompaction(inTurnToolTurns);
          if (promiseAssembly.ok) {
            currentInspection = promiseAssembly.inspection;
            setLastTurnInspection(currentInspection);
            updateAssistantMessage((m) => ({
              ...m,
              turnBudget: buildActiveTurnBudget(currentInspection),
            }));
            continue;
          }
        }

        // If the model executed tools (or thought silently) and then stopped cleanly with 0 visible text,
        // issue one final text-only nudge (tools omitted, low reasoning effort) so the user gets an actual answer.
        const shouldNudgeEmptyAnswer =
          !didEmptyAnswerNudge &&
          autoContinueEnabled &&
          round < maxTotalSteps - 1 &&
          accumulatedVisibleText.trim().length === 0 &&
          (toolActivityLabels.length > 0 || currentTurnThinkingText.trim().length > 0);

        if (shouldNudgeEmptyAnswer) {
          didEmptyAnswerNudge = true;
          plannerForceFinalText = true;
          currentStepReasoningOverride = 'low';
          currentStepOverlapPrefix = undefined;
          logger.info(
            'chat',
            `Model stopped (${outcome.stopReason}) with empty visible text after ${toolActivityLabels.length} tool action(s); prompting concise final summary.`,
          );
          inTurnToolTurns.push({
            id: `nudge_answer_${round}_${createUuid().slice(0, 6)}`,
            role: 'user',
            content: buildEmptyVisibleAnswerNudge(toolActivityLabels, currentTurnThinkingText),
          });
          const nudgeAssembly = assembleWithCompaction(inTurnToolTurns);
          if (nudgeAssembly.ok) {
            currentInspection = nudgeAssembly.inspection;
            setLastTurnInspection(currentInspection);
            updateAssistantMessage((m) => ({
              ...m,
              turnBudget: buildActiveTurnBudget(currentInspection),
            }));
            continue;
          }
          logger.warn(
            'chat',
            `Empty-answer summary nudge assembly failed (${nudgeAssembly.code}); falling back to deterministic summary.`,
          );
        }

        if (
          incompletePlanNudgesUsed > 0 &&
          getIncompletePlanSteps(activePlanSteps).length > 0
        ) {
          hadUnresolvedIncompletePlan = true;
        }

        logger.info(
          'chat',
          `Generation complete (session=${targetSessionId.slice(0, 8)}, tokens=${cumulativeTokens}, stop=${outcome.stopReason}, tps=${latestTps})`,
        );
        pauseThinkingTimer();
        const completion = {
          totalTokens: cumulativeTokens,
          stopReason: outcome.stopReason,
          tokensPerSecond: latestTps,
        };
        if (pendingWordQueue.length === 0) {
          stopDrip();
          finalizeStream(completion);
        } else {
          streamCompletion = completion;
          activeDripCleanupRef.current = handleCancelDrip;
        }
        return;
      }

      // Tool round succeeded — reset continuation step hints and consecutive stall nudges
      pauseThinkingTimer();
      toolRoundsCompleted += 1;
      consecutiveIncompletePlanNudges = 0;
      currentStepOverlapPrefix = undefined;
      currentStepReasoningOverride = undefined;

      // Keep short user-facing status announcements visible outside "Worked for Xs",
      // and replace any provisional fold with the markup-stripped scratchpad narration inside it.
      pendingWordQueue = '';
      const rolledBackDelta = provisionalFoldedDelta;
      if (hasPreFoldSnapshot) {
        workTimeline.length = 0;
        workTimeline.push(...preFoldTimeline);
        currentTurnThinkingText = preFoldThinkingText;
      }
      preFoldTimeline = [];
      hasPreFoldSnapshot = false;
      provisionalFoldedDelta = '';
      const roundNarration = cleanedStepDeduped.trim();
      if (roundNarration && isBriefStatusAnnouncement(roundNarration)) {
        const prefix =
          committedVisibleContent.trim() && !/\s$/.test(committedVisibleContent) ? '\n\n' : '';
        committedVisibleContent = `${committedVisibleContent}${prefix}${roundNarration}`;
        accumulatedVisibleText = committedVisibleContent;
        updateAssistantMessage((m) => ({
          ...m,
          content: committedVisibleContent,
          ...(rolledBackDelta
            ? {
                thinkingContent: stripThinkingTail(m.thinkingContent ?? '', rolledBackDelta),
                workTimeline: workTimeline.map((item) => ({ ...item })),
              }
            : {}),
        }));
      } else if (roundNarration) {
        accumulatedVisibleText = committedVisibleContent;
        const lastTl = workTimeline[workTimeline.length - 1];
        const tlPrefix =
          lastTl && lastTl.kind === 'thinking' && lastTl.text.trim() && !/\s$/.test(lastTl.text)
            ? '\n\n'
            : '';
        appendThinkingToTimeline(`${tlPrefix}${roundNarration}`);
        const thinkPrefix =
          currentTurnThinkingText.trim() && !/\s$/.test(currentTurnThinkingText) ? '\n\n' : '';
        const foldedDelta = `${thinkPrefix}${roundNarration}`;
        currentTurnThinkingText += foldedDelta;
        updateAssistantMessage((m) => ({
          ...m,
          content: committedVisibleContent,
          thinkingContent: stripThinkingTail(m.thinkingContent ?? '', rolledBackDelta) + foldedDelta,
          ...(workTimeline.length > 0
            ? { workTimeline: workTimeline.map((item) => ({ ...item })) }
            : {}),
        }));
      } else {
        accumulatedVisibleText = committedVisibleContent;
        updateAssistantMessage((m) => ({
          ...m,
          content: committedVisibleContent,
          ...(rolledBackDelta
            ? {
                thinkingContent: stripThinkingTail(m.thinkingContent ?? '', rolledBackDelta),
                workTimeline: workTimeline.map((item) => ({ ...item })),
              }
            : {}),
        }));
      }

      const roundToolCalls = outcome.toolCalls!;
      // Re-serialize tool_call arguments to guaranteed-valid JSON strings before echoing
      // back to LM Studio / llama.cpp on Round 2+ (prevents Jinja `fromjson` crashes).
      const normalizedRoundToolCalls: ToolCallRecord[] = roundToolCalls.map((tc) => ({
        ...tc,
        function: {
          name: tc.function.name,
          arguments: normalizeToolArgumentsJsonString(tc.function.arguments),
        },
      }));
      inTurnToolTurns.push({
        id: `tool_req_${round}_${createUuid().slice(0, 6)}`,
        role: 'assistant',
        content: cleanedStepRaw,
        toolCalls: normalizedRoundToolCalls,
      });

      const executeToolRound = async (
        callsToExecute: ToolCallRecord[],
        roundCtx: {
          inTurnToolTurns: ConversationTurnCandidate[];
          executedReadSignatures: Set<string>;
          readResultCallIds: Map<string, string>;
          activeMessages?: ReadonlyArray<{ role?: string; tool_call_id?: string; content?: unknown }>;
          failedCallCounts: Map<string, number>;
          agentProfile: AgentExecutionProfile;
          selectedTools: ToolDefinition[];
          allowSwarm: boolean;
          allowPlanUpdates: boolean;
        },
      ): Promise<{
        compactCallsForBudget: ToolCallRecord[];
        duplicateReadCount: number;
        duplicateMemoryCount: number;
        forceFinalTextRound: boolean;
      }> => {
        const {
          inTurnToolTurns,
          executedReadSignatures,
          readResultCallIds,
          activeMessages,
          failedCallCounts,
          agentProfile,
          selectedTools,
          allowSwarm,
          allowPlanUpdates,
        } = roundCtx;
        const reconcilePlanStepsAfterToolAction = (
          steps: AgentPlanStep[],
          action: Parameters<typeof reconcilePlanStepsCore>[1],
        ) => (allowPlanUpdates ? reconcilePlanStepsCore(steps, action) : steps);
        const compactCallsForBudget: ToolCallRecord[] = [];
        const seenFailedSigsThisRound = new Set<string>();
        let duplicateReadCount = 0;
        let duplicateMemoryCount = 0;
        let forceFinalTextRound = false;

        const runSwarmToolBatch = async (tc: ToolCallRecord): Promise<string> => {
          const startedAt = performance.now();
          const liveSettings = workspaceRef.current.settings;
          const maxBatch = liveSettings.swarm?.maxWorkersPerBatch ?? 4;
          const parsedSwarm = parseSwarmToolArgs(tc.function.arguments, maxBatch);
          if (!parsedSwarm.ok) {
            hadUnresolvedToolError = true;
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `swarm: ${parsedSwarm.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed swarm: ${parsedSwarm.error}`);
            return JSON.stringify({ status: 'error', error: parsedSwarm.error });
          }

          // Prevent confusing duplicate re-invocation of swarm right after a completed swarm batch in the same turn,
          // AND re-surface the actual subtask summaries so the planner never loses sight of its subagent's report!
          const completedSwarmRun = turnSwarmRuns.find((r) => r.phase === 'done');
          if (completedSwarmRun && parsedSwarm.args.tasks.length < 3) {
            const doneMsg = `Swarm subagent batch (${completedSwarmRun.workerDisplayName}) already completed earlier in this turn (${completedSwarmRun.phaseLabel}). Do NOT re-run swarm for the same step — use the exact report below and proceed directly to the next step (verify, edit, or wrap up).`;
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'denied',
              verb: 'Skipped swarm',
              label: 'Already completed this turn',
              status: 'denied',
            });
            toolActivityLabels.push('Skipped duplicate swarm: already completed this turn');
            return JSON.stringify({
              status: 'already_completed',
              message: doneMsg,
              worker_model: completedSwarmRun.workerDisplayName,
              tasks: completedSwarmRun.subtasks.map((st) => ({
                id: st.id,
                title: st.title,
                status: st.status,
                summary: (st.summary || '').slice(0, 1000),
                files_modified: st.filesModified,
                ...(st.error ? { error: st.error } : {}),
              })),
            });
          }

          const recentUserTexts = priorMessages
            .filter((m) => m.role === 'user')
            .slice(-4)
            .map((m) => m.content || '');
          const explicitSwarm = hasExplicitSwarmIntent(
            rawInput,
            recentUserTexts,
            activePlanSteps.map((s) => s.title),
          );
          if (parsedSwarm.args.tasks.length < 3 && !explicitSwarm) {
            const skipMsg =
              'Swarm skipped before swapping models: reserve swarm for 3+ independent bulk subtasks or explicit user requests. Handle this smaller task directly.';
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'denied',
              verb: 'Skipped swarm',
              label: 'Small task — run directly',
              status: 'denied',
            });
            toolActivityLabels.push('Skipped swarm: small task should run directly');
            return JSON.stringify({ status: 'skipped', message: skipMsg });
          }

          const resolvedWorker = resolveSwarmWorkerTarget(
            liveSettings,
            workspaceRef.current.models,
            currentModel,
            parsedSwarm.args.workerModel,
            detectedVramTotalBytesRef.current,
            {
              preferCapableFallback: parsedSwarm.args.tasks.some((t) => t.mode === 'edit'),
              userPromptHint: rawInput,
            },
          );
          if (!resolvedWorker.ok) {
            hadUnresolvedToolError = true;
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `swarm: ${resolvedWorker.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed swarm: ${resolvedWorker.error}`);
            return JSON.stringify({ status: 'error', error: resolvedWorker.error });
          }

          const workerTarget = resolvedWorker.target;
          const swarmAbort = new AbortController();
          activeSwarmAbortRef.current = swarmAbort;
          const tasks = parsedSwarm.args.tasks;
          const taskResults: SwarmSubtaskResult[] = [];
          const plannerIsInProcess = isInProcessTestProfile(currentModel);
          const sameModelAndBackend =
            currentModel.backendType === workerTarget.backendType &&
            ((currentModel.backendType === 'lowcon_local' &&
              Boolean(currentModel.localFilePath) &&
              currentModel.localFilePath === workerTarget.modelProfile.localFilePath) ||
              (currentModel.backendType !== 'lowcon_local' &&
                liveSettings.selectedLmModel === workerTarget.lmModelName));

          // Flush any pending streamed planner prose immediately so pre-swarm text sits cleanly
          // above the inline "Subagent working..." row with an exact character offset.
          if (pendingWordQueue.length > 0) {
            const flushedTail = pendingWordQueue;
            pendingWordQueue = '';
            updateAssistantMessage((m) => ({
              ...m,
              content: m.content + flushedTail,
            }));
          }
          const preSwarmOffset = accumulatedVisibleText
            .replace(/\n{3,}/g, '\n\n')
            .trim()
            .length;

          const swarmRun: SwarmRunRecord = {
            id: `swarm_${tc.id}`,
            workerModelId: workerTarget.id,
            workerDisplayName: workerTarget.displayName,
            ...(workerTarget.selectionSource
              ? { workerSelectionSource: workerTarget.selectionSource }
              : {}),
            ...(parsedSwarm.args.workerReason
              ? { workerSelectionReason: parsedSwarm.args.workerReason }
              : {}),
            backendType: workerTarget.backendType,
            phase: plannerIsInProcess || sameModelAndBackend ? 'running_tasks' : 'unloading_planner',
            phaseLabel:
              plannerIsInProcess || sameModelAndBackend
                ? `Running ${tasks.length} subtask(s)`
                : `Unloading ${cleanModelName} to free VRAM...`,
            startedAt: Date.now(),
            contentOffset: preSwarmOffset,
            subtasks: tasks.map(
              (st): SwarmRunSubtaskRecord => ({
                id: st.id,
                title: st.title,
                mode: st.mode,
                instructions: st.instructions,
                targetFiles: [...st.targetFiles],
                status: 'pending',
                summary: '',
                filesModified: [],
                actionEntries: [],
              }),
            ),
          };
          turnSwarmRuns.push(swarmRun);

          const snapshotSwarmRuns = (): SwarmRunRecord[] =>
            turnSwarmRuns.map((run) => ({
              ...run,
              subtasks: run.subtasks.map((st) => ({
                ...st,
                targetFiles: [...st.targetFiles],
                filesModified: [...st.filesModified],
                actionEntries: [...st.actionEntries],
              })),
            }));

          const setSwarmLiveProgress = (label: string, phase?: SwarmRunRecord['phase']) => {
            if (phase) {
              swarmRun.phase = phase;
            }
            swarmRun.phaseLabel = label;
            // Let the inline "Subagent working..." trigger carry the live glow without
            // keeping a redundant "Working..." spinner active in the top planner block.
            updateAssistantMessage((m) => ({
              ...m,
              toolActivity: [...toolActivityLabels],
              actionEntries: [...actionEntries],
              ...(workTimeline.length > 0 ? { workTimeline: workTimeline.map((item) => ({ ...item })) } : {}),
              swarmRuns: snapshotSwarmRuns(),
            }));
          };

          let swappedToWorker = false;
          try {
            if (!plannerIsInProcess && !sameModelAndBackend) {
              setSwarmLiveProgress(`Unloading ${cleanModelName} to free VRAM...`, 'unloading_planner');
              setWorkerStatus({
                state: 'loading',
                modelId: workerTarget.id,
                modelName: `Swarm: ${workerTarget.displayName}`,
              });
              if (currentModel.backendType === 'lowcon_local') {
                await unloadLocalGgufModel(swarmAbort.signal);
              } else {
                await unloadLocalLmModels(
                  liveSettings.lmStudioEndpoint,
                  [liveSettings.selectedLmModel, currentModel.name].filter(Boolean),
                  { backendType: currentModel.backendType, logger, signal: swarmAbort.signal },
                );
              }

              if (swarmAbort.signal.aborted) {
                cancelledDuringApproval = true;
                swarmRun.phase = 'cancelled';
                swarmRun.phaseLabel = 'Stopped by user.';
                swarmRun.durationMs = Date.now() - swarmRun.startedAt;
                return JSON.stringify({ status: 'cancelled', error: 'Swarm stopped by user.' });
              }

              setSwarmLiveProgress(`Loading worker ${workerTarget.displayName}...`, 'loading_worker');
              if (workerTarget.backendType === 'lowcon_local') {
                if (!workerTarget.modelProfile.localFilePath) {
                  throw new Error(`Worker GGUF path missing for '${workerTarget.displayName}'.`);
                }
                const workerLoadCfg = resolveEffectiveGgufLoadSettings(
                  workerTarget.modelProfile,
                  workspaceRef.current.settings.localGguf,
                  getActiveContextLimitOverride(
                    workerTarget.modelProfile,
                    workspaceRef.current.settings,
                    detectedVramTotalBytesRef.current,
                  ),
                );
                const loadRes = await loadLocalGgufModel({
                  modelPath: workerTarget.modelProfile.localFilePath,
                  mmprojPath: workerTarget.modelProfile.mmprojPath,
                  modelId: workerTarget.lmModelName,
                  contextLength: workerTarget.effectiveContextLimit,
                  gpuLayers: workerLoadCfg.gpuLayers,
                  flashAttention: workerLoadCfg.flashAttention,
                  cacheTypeK: workerLoadCfg.cacheTypeK,
                  cacheTypeV: workerLoadCfg.cacheTypeV,
                  threads: workerLoadCfg.threads,
                  batchSize: workerLoadCfg.batchSize,
                  ubatchSize: workerLoadCfg.ubatchSize,
                  draftModelPath: workerLoadCfg.draftModelPath,
                  extraArgs: workerLoadCfg.extraArgs,
                  llamaServerPath: workerLoadCfg.runtimePath || workspaceRef.current.settings.localGguf?.llamaServerPath,
                  signal: swarmAbort.signal,
                });
                if (!loadRes.ok) {
                  throw new Error(loadRes.error);
                }
                workerTarget.endpoint = loadRes.endpoint;
                workerTarget.modelProfile = {
                  ...workerTarget.modelProfile,
                  filePath: loadRes.endpoint,
                };
              } else if (workerTarget.backendType === 'lm_studio') {
                const ensureRes = await ensureLocalServerContext({
                  endpoint: workerTarget.endpoint,
                  model: workerTarget.lmModelName,
                  targetContextLength: workerTarget.effectiveContextLimit,
                  signal: swarmAbort.signal,
                });
                if (!ensureRes.ok) {
                  throw new Error(ensureRes.error || 'Failed to load Swarm worker in LM Studio.');
                }
                if (ensureRes.modelToUse) {
                  workerTarget.lmModelName = ensureRes.modelToUse;
                }
              }
              swappedToWorker = true;
            }

            setWorkerStatus({
              state: 'generating',
              modelId: workerTarget.id,
              modelName: `Swarm: ${workerTarget.displayName}`,
              sessionId: targetSessionId,
            });

            const workerProfile = resolveAgentExecutionProfile({
              effectiveContextLimit: workerTarget.effectiveContextLimit,
              modelId: workerTarget.lmModelName,
              profileName: workerTarget.displayName,
              fileSizeBytes: workerTarget.modelProfile.fileSizeBytes,
              ramFootprintMb: workerTarget.modelProfile.ramFootprintMb,
            });
            const maxWorkerRounds = Math.max(
              2,
              Math.min(24, workspaceRef.current.settings.swarm?.maxWorkerToolRounds ?? 8),
            );

            for (let taskIdx = 0; taskIdx < tasks.length; taskIdx += 1) {
              const subtask = tasks[taskIdx];
              const subtaskRec = swarmRun.subtasks[taskIdx];
              const subtaskStartedAt = Date.now();
              if (swarmAbort.signal.aborted || cancelledDuringApproval) {
                subtaskRec.status = 'cancelled';
                subtaskRec.summary = 'Stopped by user.';
                taskResults.push({
                  id: subtask.id,
                  title: subtask.title,
                  status: 'cancelled',
                  summary: 'Stopped by user.',
                  filesModified: [],
                  toolActions: [],
                });
                continue;
              }

              subtaskRec.status = 'running';
              subtaskRec.startedAt = subtaskStartedAt;
              setSwarmLiveProgress(
                `${workerTarget.displayName} (${taskIdx + 1}/${tasks.length}): ${safeTruncateChars(subtask.title, 42)}`,
                'running_tasks',
              );
              const workerTools = selectSwarmWorkerTools(selectedTools, subtask.mode);
              let workerUsePromptFallback = false;
              const buildWorkerCore = () =>
                buildSwarmWorkerSystemPrompt({
                  task: subtask,
                  profile: workerProfile,
                  projectRootDir: workspaceRef.current.settings.projectTools?.rootDir,
                  workerTools,
                  promptToolsBlock: workerUsePromptFallback
                    ? buildPromptBasedToolsInstruction(workerTools, true)
                    : undefined,
                });
              let workerCore = buildWorkerCore();
              const workerTurns: ConversationTurnCandidate[] = [
                {
                  id: `swarm_task_${tc.id}_${taskIdx}`,
                  role: 'user',
                  content: buildSwarmWorkerTaskPrompt(subtask, parsedSwarm.args.reviewFocus),
                  isPinned: true,
                },
              ];
              const workerToolNameSet = new Set(workerTools.map((t) => t.function.name));
              const workerReadSigs = new Set<string>();
              const workerReadCallIds = new Map<string, string>();
              const workerFailedCounts = new Map<string, number>();
              const workerActions: string[] = [];
              const workerFilesModified = new Set<string>();
              let workerForceFinalText = false;
              let workerWrapUpInjected = false;
              let workerTruncatedRecoveryUsed = false;
              let workerThinkingGuardHits = 0;
              let workerRequireToolNext = false;
              let latestWorkerThinking = '';
              let workerRepetitionRetries = 0;
              let workerLoopLimit = maxWorkerRounds;
              let lastWorkerRoundSignature = '';
              let workerSummaryText = '';
              let workerErrorText: string | undefined;
              let workerCancelled = false;

              type SwarmStepOutcome =
                | {
                    status: 'complete';
                    totalTokens: number;
                    stopReason: StreamStopReason;
                    tokensPerSecond: number;
                    toolCalls?: ToolCallRecord[];
                    rawText: string;
                    rawThinking: string;
                    dedupedText: string;
                  }
                | { status: 'thinking_guard'; rawThinking: string }
                | {
                    status: 'repetition_guard';
                    channel: 'thinking' | 'output';
                    rawText: string;
                    rawThinking: string;
                    dedupedText: string;
                    dedupedThinking: string;
                  }
                | { status: 'cancelled' }
                | { status: 'error'; message: string };

              for (let wRound = 0; wRound <= workerLoopLimit; wRound += 1) {
                const tryGrantWorkerRecoveryRound = (): boolean => {
                  const decision = computeNextSwarmWorkerLoopLimit(
                    wRound,
                    workerLoopLimit,
                    maxWorkerRounds,
                    3,
                  );
                  workerLoopLimit = decision.nextLoopLimit;
                  return decision.canContinue;
                };
                if (swarmAbort.signal.aborted || cancelledDuringApproval) {
                  workerCancelled = true;
                  break;
                }
                const isWorkerFinalRound = workerForceFinalText || wRound >= maxWorkerRounds;
                if (isWorkerFinalRound && !workerWrapUpInjected) {
                  const lastTurn = workerTurns[workerTurns.length - 1];
                  if (lastTurn && (lastTurn.role === 'tool' || (lastTurn.toolCalls?.length ?? 0) > 0)) {
                    workerTurns.push({
                      id: `swarm_wrapup_${taskIdx}_${wRound}`,
                      role: 'user',
                      content: buildSwarmWrapUpPrompt(workerActions),
                    });
                    workerWrapUpInjected = true;
                  }
                }
                const workerBaseOptions = {
                  modelContextLimit: workerTarget.effectiveContextLimit,
                  outputReservePct: currentWs.settings.outputReservePct,
                  safetyMarginPct: currentWs.settings.safetyMarginPct,
                  templateType: workerTarget.modelProfile.chatTemplate,
                  allowEmptyUserMessage: true,
                  trimToTargetRatio: 0.92,
                };
                const workerTurnIds = new Set(workerTurns.map((t) => t.id));
                const workerNeedsCompaction = (res: ReturnType<typeof assembleContext>) =>
                  (!res.ok && res.code === 'MANDATORY_EXCEEDS_BUDGET') ||
                  didAssembleDropInTurnCandidates(res, workerTurnIds);
                const activeWorkerTools =
                  !isWorkerFinalRound && !workerUsePromptFallback && workerTools.length > 0
                    ? workerTools
                    : undefined;
                let workerAssembly = assembleContext(
                  {
                    coreInstruction: workerCore,
                    pinnedFacts: [],
                    retrievedMemories: [],
                    summaries: [],
                    ...(activeWorkerTools ? { tools: activeWorkerTools } : {}),
                    currentUserMessage: '',
                    conversationTurns: workerTurns,
                  },
                  workerBaseOptions,
                );
                // Progressively compact older worker tool turns whenever Stage 3 would drop ANY
                // live worker turn (not only on MANDATORY_EXCEEDS_BUDGET!) so recent file reads
                // stay visible instead of being silently deleted down to 72% context.
                const compactionSteps: ReadonlyArray<{ keepRecent: number; aggressive: boolean }> = [
                  { keepRecent: 6, aggressive: false },
                  { keepRecent: 4, aggressive: false },
                  { keepRecent: 2, aggressive: false },
                  { keepRecent: 1, aggressive: false },
                  { keepRecent: 1, aggressive: true },
                ];
                for (const step of compactionSteps) {
                  if (!workerNeedsCompaction(workerAssembly)) {
                    break;
                  }
                  const compactedTurns = compactOlderAgentToolTurns(
                    workerTurns,
                    step.keepRecent,
                    step.aggressive,
                  );
                  if (compactedTurns === workerTurns) continue;
                  workerReadSigs.clear();
                  workerReadCallIds.clear();
                  const candidateAssembly = assembleContext(
                    {
                      coreInstruction: workerCore,
                      pinnedFacts: [],
                      retrievedMemories: [],
                      summaries: [],
                      ...(activeWorkerTools ? { tools: activeWorkerTools } : {}),
                      currentUserMessage: '',
                      conversationTurns: compactedTurns,
                    },
                    workerBaseOptions,
                  );
                  if (!workerAssembly.ok || candidateAssembly.ok) {
                    workerAssembly = candidateAssembly;
                  }
                }
                if (didAssembleDropInTurnCandidates(workerAssembly, workerTurnIds)) {
                  workerReadSigs.clear();
                  workerReadCallIds.clear();
                }
                if (!workerAssembly.ok) {
                  workerErrorText = workerAssembly.message;
                  break;
                }

                const workerInspection = workerAssembly.inspection;
                const workerMaxTokens = computeTurnMaxTokens(
                  workerInspection,
                  workspaceRef.current.settings.expandReplyToFreeContext !== false,
                );
                const workerStepMaxTokens = Math.min(workerMaxTokens, 16384);
                const workerSampling = resolveSwarmWorkerSampling(
                  workerProfile,
                  workerRepetitionRetries,
                );
                // Keep reasoning effort at 'low' on wrap-up/final rounds so thinking models
                // emit a concise summary instead of burning the entire budget inside <think>.
                const workerReasoningEffort =
                  workspaceRef.current.settings.promptEffortEnabled
                    ? undefined
                    : ('low' as const);

                const workerStepAbort = new AbortController();
                const forwardSwarmAbort = () => workerStepAbort.abort();
                swarmAbort.signal.addEventListener('abort', forwardSwarmAbort, { once: true });

                const baseWorkerNotes = subtaskRec.workerThinking ?? '';
                const workerStepOutcome = await new Promise<SwarmStepOutcome>((resolve) => {
                  let wRawText = '';
                  let wThinkingText = '';
                  let wGuardAborted = false;
                  let wRepetitionChannel: 'thinking' | 'output' | null = null;
                  let lastLiveFlushAt = 0;
                  const outputLoopMonitor = createLiveRepetitionMonitor(24);
                  const thinkingLoopMonitor = createLiveRepetitionMonitor(24);

                  const flushLiveWorkerPreview = () => {
                    const now = performance.now();
                    if (now - lastLiveFlushAt < 180) return;
                    lastLiveFlushAt = now;
                    const rawLive = (wRawText || wThinkingText).trim();
                    if (!rawLive) return;
                    const liveClean = stripTrailingRepetition(rawLive).cleaned.trim();
                    if (!liveClean) return;
                    subtaskRec.workerThinking = baseWorkerNotes
                      ? `${baseWorkerNotes}\n\n${liveClean}`
                      : liveClean;
                    updateAssistantMessage((m) => ({
                      ...m,
                      swarmRuns: snapshotSwarmRuns(),
                    }));
                  };
                  void controllerRef.current!.runAuxiliaryGeneration(
                    workerTarget.modelProfile,
                    {
                      exactRenderedPrompt: workerInspection.exactRenderedPrompt,
                      structuredMessages: workerInspection.structuredMessages,
                      maxTokens: workerStepMaxTokens,
                      contextLength: workerInspection.budgetPartition.modelLimit,
                      temperature: workerSampling.temperature,
                      topP: workerSampling.topP,
                      frequencyPenalty: workerSampling.frequencyPenalty,
                      presencePenalty: workerSampling.presencePenalty,
                      repeatPenalty: workerSampling.repeatPenalty,
                      stopSequences: !isInProcessTestProfile(workerTarget.modelProfile)
                        ? []
                        : stopSequencesForTemplate(workerTarget.modelProfile.chatTemplate),
                      lmStudioEndpoint: workerTarget.endpoint,
                      selectedLmModel: workerTarget.lmModelName,
                      backendType: workerTarget.backendType,
                      localFilePath: workerTarget.modelProfile.localFilePath,
                      mmprojPath: workerTarget.modelProfile.mmprojPath,
                      ...(() => {
                        if (workerTarget.backendType !== 'lowcon_local') {
                          return {
                            gpuLayers: workspaceRef.current.settings.localGguf?.gpuLayers,
                            llamaServerPath: workspaceRef.current.settings.localGguf?.llamaServerPath,
                          };
                        }
                        const wCfg = resolveEffectiveGgufLoadSettings(
                          workerTarget.modelProfile,
                          workspaceRef.current.settings.localGguf,
                          getActiveContextLimitOverride(
                            workerTarget.modelProfile,
                            workspaceRef.current.settings,
                            detectedVramTotalBytesRef.current,
                          ),
                        );
                        return {
                          gpuLayers: wCfg.gpuLayers,
                          flashAttention: wCfg.flashAttention,
                          cacheTypeK: wCfg.cacheTypeK,
                          cacheTypeV: wCfg.cacheTypeV,
                          threads: wCfg.threads,
                          batchSize: wCfg.batchSize,
                          ubatchSize: wCfg.ubatchSize,
                          draftModelPath: wCfg.draftModelPath,
                          extraArgs: wCfg.extraArgs,
                          llamaServerPath: wCfg.runtimePath || workspaceRef.current.settings.localGguf?.llamaServerPath,
                        };
                      })(),
                      reasoningEffort: workerReasoningEffort,
                      tools:
                        !isWorkerFinalRound && !workerUsePromptFallback
                          ? workerInspection.tools
                          : undefined,
                      toolChoice:
                        !isWorkerFinalRound &&
                        !workerUsePromptFallback &&
                        workerInspection.tools?.length
                          ? workerRequireToolNext
                            ? 'required'
                            : 'auto'
                          : undefined,
                      activeToolNames: !isWorkerFinalRound
                        ? workerTools.map((t) => t.function.name)
                        : undefined,
                    },
                    workerStepAbort.signal,
                    {
                      onToken: (tok) => {
                        if (wGuardAborted || wRepetitionChannel) return;
                        wRawText += tok;
                        if (outputLoopMonitor.check(wRawText)) {
                          wRepetitionChannel = 'output';
                          logger.warn(
                            'chat',
                            `Swarm worker [${subtask.id}] tripped verbatim repetition guard on output; aborting round.`,
                          );
                          workerStepAbort.abort();
                          return;
                        }
                        flushLiveWorkerPreview();
                      },
                      onThinkingToken: (tok) => {
                        if (wGuardAborted || wRepetitionChannel) return;
                        wThinkingText += tok;
                        if (thinkingLoopMonitor.check(wThinkingText)) {
                          wRepetitionChannel = 'thinking';
                          logger.warn(
                            'chat',
                            `Swarm worker [${subtask.id}] tripped verbatim repetition guard on reasoning; aborting round.`,
                          );
                          workerStepAbort.abort();
                          return;
                        }
                        flushLiveWorkerPreview();
                        // Keep thinking guard proportional to the actual available output budget
                        // (no tiny 1200/2400 hard cap that cuts off coding/editing workers mid-thought).
                        const swarmThinkingBudget = Math.floor(
                          workerStepMaxTokens * (isWorkerFinalRound ? 0.65 : THINKING_GUARD_RATIO),
                        );
                        if (
                          workerStepMaxTokens >= 512 &&
                          !wRawText.trim() &&
                          Math.ceil(wThinkingText.length / 3.5) >= swarmThinkingBudget
                        ) {
                          wGuardAborted = true;
                          workerStepAbort.abort();
                        }
                      },
                      onComplete: (totalTokens, stopReason, stats) => {
                        resolve({
                          status: 'complete',
                          totalTokens,
                          stopReason,
                          tokensPerSecond: stats?.tokensPerSecond ?? 0,
                          toolCalls: stats?.toolCalls,
                          rawText: wRawText,
                          rawThinking: wThinkingText,
                          dedupedText: stripTrailingRepetition(wRawText).cleaned,
                        });
                      },
                      onCancelled: () => {
                        if (wRepetitionChannel) {
                          resolve({
                            status: 'repetition_guard',
                            channel: wRepetitionChannel,
                            rawText: wRawText,
                            rawThinking: wThinkingText,
                            dedupedText: stripTrailingRepetition(wRawText).cleaned,
                            dedupedThinking: stripTrailingRepetition(wThinkingText).cleaned,
                          });
                          return;
                        }
                        if (wGuardAborted) {
                          resolve({
                            status: 'thinking_guard',
                            rawThinking: stripTrailingRepetition(wThinkingText).cleaned,
                          });
                          return;
                        }
                        resolve({ status: 'cancelled' });
                      },
                      onError: (msg) => {
                        resolve({ status: 'error', message: msg });
                      },
                    },
                  );
                }).finally(() => {
                  swarmAbort.signal.removeEventListener('abort', forwardSwarmAbort);
                });

                if (workerStepOutcome.status === 'cancelled') {
                  workerCancelled = true;
                  cancelledDuringApproval = true;
                  break;
                }
                if (workerStepOutcome.status === 'error') {
                  if (
                    !workerUsePromptFallback &&
                    workerTools.length > 0 &&
                    isToolPayloadRejectionError(workerStepOutcome.message) &&
                    tryGrantWorkerRecoveryRound()
                  ) {
                    workerUsePromptFallback = true;
                    workerCore = buildWorkerCore();
                    continue;
                  }
                  workerErrorText = workerStepOutcome.message;
                  break;
                }
                const recordWorkerStepTokenUsage = (completionTokens: number) => {
                  const safeCompletion =
                    Number.isFinite(completionTokens) && completionTokens > 0
                      ? Math.round(completionTokens)
                      : 0;
                  const workerStepTokensUsed = workerInspection.totalTokens + safeCompletion;
                  if (workerStepTokensUsed > 0) {
                    setWorkspace((prev) => ({
                      ...prev,
                      tokenUsage: addTokenUsage(prev.tokenUsage, workerStepTokensUsed),
                    }));
                  }
                };

                if (workerStepOutcome.status === 'thinking_guard') {
                  const estGuardTokens = Math.ceil(workerStepOutcome.rawThinking.length / 3.5);
                  cumulativeTokens += estGuardTokens;
                  recordWorkerStepTokenUsage(estGuardTokens);
                  const guardThink = workerStepOutcome.rawThinking.trim();
                  if (guardThink) {
                    latestWorkerThinking = guardThink;
                    subtaskRec.workerThinking = baseWorkerNotes
                      ? `${baseWorkerNotes}\n\n${guardThink}`
                      : guardThink;
                    updateAssistantMessage((m) => ({
                      ...m,
                      swarmRuns: snapshotSwarmRuns(),
                    }));
                  }
                  workerThinkingGuardHits += 1;
                  const canRetryEditWithTools =
                    subtask.mode === 'edit' &&
                    workerFilesModified.size === 0 &&
                    workerThinkingGuardHits <= 1 &&
                    workerTools.length > 0;
                  if (canRetryEditWithTools && tryGrantWorkerRecoveryRound()) {
                    // Never strip edit tools on the first guard hit before the worker has made
                    // any edits — force an actual tool call right away instead of looping in <think>.
                    workerRequireToolNext = true;
                    workerTurns.push({
                      id: `swarm_guard_${taskIdx}_${wRound}`,
                      role: 'user',
                      content: `${buildThinkingHandoffInstruction(guardThink, true, workerActions)}\n\nStop drafting code in <think>. Immediately call write_project_file or edit_project_file right now to apply your edits on disk.`,
                    });
                    continue;
                  }
                  if (workerThinkingGuardHits <= 2 && tryGrantWorkerRecoveryRound()) {
                    workerForceFinalText = true;
                    workerWrapUpInjected = true;
                    workerTurns.push({
                      id: `swarm_guard_${taskIdx}_${wRound}`,
                      role: 'user',
                      content: buildThinkingHandoffInstruction(
                        guardThink,
                        false,
                        workerActions,
                      ),
                    });
                    continue;
                  }
                  const fallbackSummary = extractSwarmThinkingFallbackSummary(
                    latestWorkerThinking || guardThink,
                  );
                  if (fallbackSummary) {
                    workerSummaryText = fallbackSummary;
                  }
                  break;
                }
                if (workerStepOutcome.status === 'repetition_guard') {
                  const estRepTokens = Math.ceil(
                    (workerStepOutcome.rawText.length + workerStepOutcome.rawThinking.length) / 3.5,
                  );
                  cumulativeTokens += estRepTokens;
                  recordWorkerStepTokenUsage(estRepTokens);
                  const cleanOut = stripFallbackToolCallMarkup(
                    workerStepOutcome.dedupedText,
                    workerToolNameSet,
                  ).trim();
                  const cleanThink = workerStepOutcome.dedupedThinking.trim();
                  if (cleanThink) {
                    latestWorkerThinking = cleanThink;
                  }
                  const cleanPreview = cleanOut || cleanThink;
                  if (cleanPreview && baseWorkerNotes.split('\n\n').pop()?.trim() !== cleanPreview) {
                    subtaskRec.workerThinking = baseWorkerNotes
                      ? `${baseWorkerNotes}\n\n${cleanPreview}`
                      : cleanPreview;
                  } else {
                    subtaskRec.workerThinking = baseWorkerNotes || undefined;
                  }
                  updateAssistantMessage((m) => ({
                    ...m,
                    swarmRuns: snapshotSwarmRuns(),
                  }));

                  if (workerActions.length > 0 && cleanOut.length >= 80) {
                    workerSummaryText = cleanOut;
                    break;
                  }
                  if (workerRepetitionRetries < 2 && tryGrantWorkerRecoveryRound()) {
                    workerRepetitionRetries += 1;
                    if (workerActions.length > 0 || workerRepetitionRetries >= 2) {
                      workerForceFinalText = true;
                    }
                    workerWrapUpInjected = true;
                    workerTurns.push({
                      id: `swarm_repeat_recover_${taskIdx}_${wRound}_${workerRepetitionRetries}`,
                      role: 'user',
                      content: buildSwarmRepetitionRecoveryPrompt({
                        hasPriorActions: workerActions.length > 0,
                        cleanedPartial: cleanOut || undefined,
                        channel: workerStepOutcome.channel,
                      }),
                    });
                    continue;
                  }
                  if (cleanOut) {
                    workerSummaryText = cleanOut;
                    break;
                  }
                  const fallbackThinkSummary = extractSwarmThinkingFallbackSummary(
                    latestWorkerThinking || cleanThink,
                  );
                  if (fallbackThinkSummary) {
                    workerSummaryText = fallbackThinkSummary;
                    break;
                  }
                  if (workerActions.length > 0) {
                    break;
                  }
                  workerErrorText = 'Worker stopped after entering a repetition loop.';
                  break;
                }

                cumulativeTokens += workerStepOutcome.totalTokens;
                recordWorkerStepTokenUsage(workerStepOutcome.totalTokens);
                const cleanedWorkerRaw = stripFallbackToolCallMarkup(
                  workerStepOutcome.dedupedText,
                  workerToolNameSet,
                ).trim();
                if (
                  cleanedWorkerRaw &&
                  baseWorkerNotes.split('\n\n').pop()?.trim() !== cleanedWorkerRaw
                ) {
                  subtaskRec.workerThinking = baseWorkerNotes
                    ? `${baseWorkerNotes}\n\n${cleanedWorkerRaw}`
                    : cleanedWorkerRaw;
                } else {
                  subtaskRec.workerThinking = baseWorkerNotes || undefined;
                }

                const hasWorkerToolCalls =
                  !isWorkerFinalRound &&
                  workerStepOutcome.stopReason === 'tool_calls' &&
                  workerStepOutcome.toolCalls &&
                  workerStepOutcome.toolCalls.length > 0;

                if (!hasWorkerToolCalls) {
                  if (!cleanedWorkerRaw) {
                    const cleanThink = stripTrailingRepetition(
                      workerStepOutcome.rawThinking,
                    ).cleaned.trim();
                    if (cleanThink) {
                      latestWorkerThinking = cleanThink;
                    }
                    if (
                      workerStepOutcome.stopReason === 'max_tokens' &&
                      !workerTruncatedRecoveryUsed &&
                      cleanThink &&
                      tryGrantWorkerRecoveryRound()
                    ) {
                      workerTruncatedRecoveryUsed = true;
                      workerForceFinalText = true;
                      workerWrapUpInjected = true;
                      workerTurns.push({
                        id: `swarm_handoff_${taskIdx}_${wRound}`,
                        role: 'user',
                        content: buildThinkingHandoffInstruction(cleanThink, false, workerActions),
                      });
                      continue;
                    }
                    const fallbackSummary = extractSwarmThinkingFallbackSummary(
                      latestWorkerThinking || cleanThink,
                    );
                    if (fallbackSummary) {
                      workerSummaryText = fallbackSummary;
                      break;
                    }
                  }
                  workerSummaryText = cleanedWorkerRaw;
                  break;
                }

                const workerRoundCalls = workerStepOutcome.toolCalls!;
                const normalizedWorkerCalls: ToolCallRecord[] = workerRoundCalls.map((wtc) => ({
                  ...wtc,
                  function: {
                    name: wtc.function.name,
                    arguments: normalizeToolArgumentsJsonString(wtc.function.arguments),
                  },
                }));
                const roundSig = buildSwarmWorkerRoundSignature(
                  normalizedWorkerCalls,
                  cleanedWorkerRaw,
                );
                if (roundSig && roundSig === lastWorkerRoundSignature) {
                  logger.warn(
                    'chat',
                    `Swarm worker [${subtask.id}] repeated identical tool round; forcing wrap-up.`,
                  );
                  if (tryGrantWorkerRecoveryRound()) {
                    workerForceFinalText = true;
                    workerWrapUpInjected = true;
                    workerTurns.push({
                      id: `swarm_dedup_wrapup_${taskIdx}_${wRound}`,
                      role: 'user',
                      content: buildSwarmWrapUpPrompt(workerActions),
                    });
                    continue;
                  }
                  const fallbackSummary = extractSwarmThinkingFallbackSummary(latestWorkerThinking);
                  if (fallbackSummary) {
                    workerSummaryText = fallbackSummary;
                  }
                  break;
                }
                lastWorkerRoundSignature = roundSig;
                workerRequireToolNext = false;

                workerTurns.push({
                  id: `swarm_req_${taskIdx}_${wRound}`,
                  role: 'assistant',
                  content: cleanedWorkerRaw,
                  toolCalls: normalizedWorkerCalls,
                });

                const prevActLen = toolActivityLabels.length;
                const prevTimelineLen = workTimeline.length;
                const prevChangeCounts = new Map(
                  turnFileChanges.map((fc) => [fc.path, `${fc.addedLines}:${fc.removedLines}`]),
                );
                const workerSink = {
                  actionEntries: [] as AgentActionEntry[],
                  deletedPaths: [] as string[],
                };
                isolatedWorkerSink = workerSink;
                let workerRoundRes: Awaited<ReturnType<typeof executeToolRound>>;
                try {
                  workerRoundRes = await executeToolRound(workerRoundCalls, {
                    inTurnToolTurns: workerTurns,
                    executedReadSignatures: workerReadSigs,
                    readResultCallIds: workerReadCallIds,
                    activeMessages: workerInspection.structuredMessages,
                    failedCallCounts: workerFailedCounts,
                    agentProfile: workerProfile,
                    selectedTools: workerTools,
                    allowSwarm: false,
                    allowPlanUpdates: false,
                  });
                } finally {
                  isolatedWorkerSink = null;
                }

                // Move worker activity labels out of the planner's list so only the single
                // "Swarm (...)" summary row appears on the main agent message.
                for (const lbl of toolActivityLabels.slice(prevActLen)) {
                  workerActions.push(lbl);
                }
                toolActivityLabels.length = prevActLen;
                workTimeline.length = prevTimelineLen;
                for (const entry of workerSink.actionEntries) {
                  subtaskRec.actionEntries.push(entry);
                }
                for (const deletedFile of workerSink.deletedPaths) {
                  workerFilesModified.add(deletedFile);
                }
                for (const fc of turnFileChanges) {
                  const prevSig = prevChangeCounts.get(fc.path);
                  const nextSig = `${fc.addedLines}:${fc.removedLines}`;
                  if (prevSig !== nextSig) {
                    workerFilesModified.add(fc.path);
                  }
                }
                subtaskRec.filesModified = Array.from(workerFilesModified);
                updateAssistantMessage((m) => ({
                  ...m,
                  swarmRuns: snapshotSwarmRuns(),
                }));

                if (cancelledDuringApproval) {
                  workerCancelled = true;
                  break;
                }
                if (workerRoundRes.forceFinalTextRound) {
                  workerForceFinalText = true;
                }
              }

              const sanitizedSummaryText = stripTrailingRepetition(workerSummaryText).cleaned.trim();
              const verified = resolveSwarmSubtaskVerification({
                mode: subtask.mode,
                workerCancelled,
                workerErrorText,
                workerSummaryText: sanitizedSummaryText,
                workerActions,
                filesModified: Array.from(workerFilesModified),
                actionEntries: subtaskRec.actionEntries,
              });
              subtaskRec.status = verified.status;
              subtaskRec.durationMs = Date.now() - subtaskStartedAt;
              subtaskRec.summary = verified.summary;
              subtaskRec.filesModified = Array.from(workerFilesModified);
              if (verified.error) {
                subtaskRec.error = verified.error;
              }
              updateAssistantMessage((m) => ({
                ...m,
                swarmRuns: snapshotSwarmRuns(),
              }));

              taskResults.push({
                id: subtask.id,
                title: subtask.title,
                status: verified.status,
                summary: verified.summary,
                filesModified: Array.from(workerFilesModified),
                toolActions: workerActions,
                ...(verified.failedActions.length > 0 ? { failedActions: verified.failedActions } : {}),
                ...(verified.error ? { error: verified.error } : {}),
              });
            }

            const okCount = taskResults.filter((t) => t.status === 'ok').length;
            if (okCount > 0) {
              hadUnresolvedToolError = false;
            } else if (!cancelledDuringApproval) {
              hadUnresolvedToolError = true;
            }
            swarmRun.phase = cancelledDuringApproval ? 'cancelled' : okCount > 0 ? 'done' : 'failed';
            swarmRun.phaseLabel = `${okCount}/${tasks.length} subtask(s) completed`;
            swarmRun.durationMs = Date.now() - swarmRun.startedAt;

            if (sessionKind === 'agent' && activePlanSteps.length > 0 && !cancelledDuringApproval) {
              const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                toolName: SWARM_TOOL_NAME,
                ok: okCount > 0,
              });
              if (reconciled !== activePlanSteps) {
                applyPlanStepsUpdate(reconciled);
              }
            }

            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'other',
              verb: 'Swarm',
              label: `${workerTarget.displayName} (${okCount}/${tasks.length} tasks)`,
              status: okCount > 0 ? 'ok' : 'failed',
            });
            toolActivityLabels.push(
              `Swarm (${workerTarget.displayName}): ${okCount}/${tasks.length} subtask(s) done`,
            );
            logger.info(
              'chat',
              `Tool swarm (${workerTarget.displayName}) finished ${okCount}/${tasks.length} task(s) in ${Math.round(performance.now() - startedAt)}ms`,
            );

            return formatSwarmBatchResultForPlanner({
              workerDisplayName: workerTarget.displayName,
              backendType: workerTarget.backendType,
              tasks: taskResults,
              durationMs: performance.now() - startedAt,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            hadUnresolvedToolError = true;
            swarmRun.phase = 'failed';
            swarmRun.phaseLabel = msg;
            swarmRun.durationMs = Date.now() - swarmRun.startedAt;
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `swarm: ${msg}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed swarm: ${msg}`);
            logger.warn('chat', `Tool swarm error: ${msg}`);
            return JSON.stringify({ status: 'error', error: msg });
          } finally {
            if (activeSwarmAbortRef.current === swarmAbort) {
              activeSwarmAbortRef.current = null;
            }
            if (swappedToWorker && !plannerIsInProcess && !sameModelAndBackend) {
              const finalPhase = swarmRun.phase;
              const finalPhaseLabel = swarmRun.phaseLabel;
              setSwarmLiveProgress(
                `Unloading ${workerTarget.displayName} & reloading ${cleanModelName}...`,
                finalPhase === 'cancelled' || finalPhase === 'failed'
                  ? finalPhase
                  : 'reloading_planner',
              );
              setWorkerStatus({
                state: 'loading',
                modelId: currentModel.id,
                modelName: cleanModelName,
              });
              if (workerTarget.backendType === 'lowcon_local') {
                await unloadLocalGgufModel().catch(() => {});
              } else {
                await unloadLocalLmModels(workerTarget.endpoint, [workerTarget.lmModelName], {
                  backendType: workerTarget.backendType,
                  logger,
                }).catch(() => {});
              }

              if (!swarmAbort.signal.aborted && !cancelledDuringApproval) {
                if (currentModel.backendType === 'lowcon_local' && currentModel.localFilePath) {
                  const parentCfg = resolveEffectiveGgufLoadSettings(
                    currentModel,
                    workspaceRef.current.settings.localGguf,
                    getActiveContextLimitOverride(
                      currentModel,
                      workspaceRef.current.settings,
                      detectedVramTotalBytesRef.current,
                    ),
                  );
                  const reloadRes = await loadLocalGgufModel({
                    modelPath: currentModel.localFilePath,
                    mmprojPath: currentModel.mmprojPath,
                    modelId: workspaceRef.current.settings.selectedLmModel || currentModel.name,
                    contextLength: effectiveLimit,
                    gpuLayers: parentCfg.gpuLayers,
                    flashAttention: parentCfg.flashAttention,
                    cacheTypeK: parentCfg.cacheTypeK,
                    cacheTypeV: parentCfg.cacheTypeV,
                    threads: parentCfg.threads,
                    batchSize: parentCfg.batchSize,
                    ubatchSize: parentCfg.ubatchSize,
                    draftModelPath: parentCfg.draftModelPath,
                    extraArgs: parentCfg.extraArgs,
                    llamaServerPath: parentCfg.runtimePath || workspaceRef.current.settings.localGguf?.llamaServerPath,
                  }).catch((reloadErr) => {
                    logger.warn('chat', `Failed to reload planner after swarm: ${reloadErr instanceof Error ? reloadErr.message : String(reloadErr)}`);
                    return null;
                  });
                  if (reloadRes && !reloadRes.ok) {
                    logger.warn('chat', `Planner reload returned error after swarm: ${reloadRes.error}`);
                  }
                } else if (
                  currentModel.backendType === 'lm_studio' &&
                  workspaceRef.current.settings.selectedLmModel
                ) {
                  await ensureLocalServerContext({
                    endpoint: workspaceRef.current.settings.lmStudioEndpoint,
                    model: workspaceRef.current.settings.selectedLmModel,
                    targetContextLength: effectiveLimit,
                  }).catch(() => {});
                }
              }
              setSwarmLiveProgress(finalPhaseLabel, finalPhase);
              setWorkerStatus({
                state: 'generating',
                modelId: currentModel.id,
                modelName: cleanModelName,
                sessionId: targetSessionId,
              });
            }
            if (swarmRun.phase === 'reloading_planner') {
              const doneOk = swarmRun.subtasks.some((s) => s.status === 'ok');
              swarmRun.phase = cancelledDuringApproval ? 'cancelled' : doneOk ? 'done' : 'failed';
              swarmRun.phaseLabel = cancelledDuringApproval
                ? 'Stopped by user'
                : `${swarmRun.subtasks.filter((s) => s.status === 'ok').length}/${swarmRun.subtasks.length} subtask(s) completed`;
              swarmRun.durationMs = Date.now() - swarmRun.startedAt;
            }
            updateAssistantMessage((m) => ({
              ...m,
              swarmRuns: snapshotSwarmRuns(),
            }));
          }
        };

      for (const tc of callsToExecute) {
        const readSig = buildReadToolSignature(tc.function.name, tc.function.arguments);
        const cachedCallId = readSig ? readResultCallIds.get(readSig) : undefined;
        const canDedupeRead =
          Boolean(readSig) &&
          executedReadSignatures.has(readSig!) &&
          isReadResultVerbatimInMessages(activeMessages, cachedCallId);
        if (readSig && executedReadSignatures.has(readSig) && !canDedupeRead) {
          // Earlier read output was compacted or dropped from the active prompt; allow fresh re-read.
          executedReadSignatures.delete(readSig);
          readResultCallIds.delete(readSig);
        }
        if (canDedupeRead) {
          duplicateReadCount += 1;
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: JSON.stringify({
              status: 'already_in_context',
              message:
                'Note: The exact content from this identical read is already visible verbatim in an earlier tool message directly above (this is NOT an error — do not mark the file unavailable). Use that content above, or pass a different start_line/end_line range to read more lines.',
            }),
          });
          continue;
        }
        // Record this read call's ID so later rounds can verify its verbatim output is still in context.
        if (readSig) {
          readResultCallIds.set(readSig, tc.id);
        }

        if (tc.function.name === CREATE_FILE_TOOL_NAME) {
          const exec = executeCreateFileTool(tc.function.arguments, createUuid);
          if (exec.ok) {
            hadUnresolvedToolError = false;
            executedReadSignatures.clear();
            upsertCollectedFile(exec.artifact);
            const synthetic = buildSyntheticCreateDiff(
              exec.artifact.filename,
              exec.artifact.content,
            );
            const createdKey = exec.artifact.filename.toLowerCase();
            if (!turnFileBaselines.has(createdKey)) {
              turnFileBaselines.set(createdKey, '');
            }
            turnFileChanges = upsertMessageFileChange(turnFileChanges, {
              id: `fc_${tc.id}`,
              path: exec.artifact.filename,
              action: 'created',
              addedLines: synthetic.addedLines,
              removedLines: 0,
              diffText: synthetic.diffText,
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'write',
              verb: 'Created',
              label: getDisplayBasename(exec.artifact.filename),
              path: exec.artifact.filename,
              ext: getFileExtMeta(exec.artifact.filename)?.tag,
              addedLines: synthetic.addedLines,
              removedLines: 0,
              status: 'ok',
            });
            toolActivityLabels.push(`Created ${exec.artifact.filename}`);
            if (sessionKind === 'agent' && activePlanSteps.length > 0) {
              const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                toolName: CREATE_FILE_TOOL_NAME,
                targetPath: exec.artifact.filename,
                ok: true,
              });
              if (reconciled !== activePlanSteps) {
                applyPlanStepsUpdate(reconciled);
              }
            }
            logger.info(
              'chat',
              `Tool create_file wrote file (${countLines(exec.artifact.content)} lines)`,
            );
            compactCallsForBudget.push({
              ...tc,
              function: {
                name: tc.function.name,
                arguments: JSON.stringify({
                  filename: exec.artifact.filename,
                  title: exec.artifact.title,
                  language: exec.artifact.language,
                  content: '[omitted to fit context budget]',
                }),
              },
            });
          } else {
            hadUnresolvedToolError = true;
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `create_file: ${exec.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed create_file: ${exec.error}`);
            logger.warn('chat', `Tool create_file error: ${exec.error}`);
            compactCallsForBudget.push({
              ...tc,
              function: {
                name: tc.function.name,
                arguments: normalizeToolArgumentsJsonString(tc.function.arguments),
              },
            });
          }
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: exec.toolResultJson,
          });
        } else if (tc.function.name === DELETE_FILE_TOOL_NAME) {
          const liveWorkspaceFiles = workspaceRef.current.workspaceFiles;
          const allowEditsOverall = workspaceRef.current.settings.allowAiFileEdits;
          const preCheck = executeDeleteFileTool(tc.function.arguments, liveWorkspaceFiles, {
            allowAiFileEdits: allowEditsOverall,
          });
          let toolJson = preCheck.toolResultJson;
          if (!preCheck.ok) {
            hadUnresolvedToolError = true;
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `delete_file: ${preCheck.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed delete_file: ${preCheck.error}`);
            logger.warn('files', `Tool delete_file error: ${preCheck.error}`);
          } else {
            updateAssistantMessage((m) => ({
              ...m,
              toolActivity: [
                ...toolActivityLabels,
                `Waiting for Files-tab delete confirmation: ${preCheck.deleted.filename}`,
              ],
            }));
            const decision = await requestToolApproval({
              id: tc.id,
              toolName: DELETE_FILE_TOOL_NAME,
              kind: 'delete_file',
              summary: 'Confirm deleting file from your persistent Files tab',
              targetLabel: `${preCheck.deleted.filename} (Files tab only — does not touch OS disk)`,
            });
            if (decision === 'cancel') {
              cancelledDuringApproval = true;
              break;
            }
            if (decision === 'deny') {
              hadDeniedApproval = true;
              toolJson = JSON.stringify({
                status: 'denied',
                filename: preCheck.deleted.filename,
                message: 'User declined deleting this file from the Files tab.',
              });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'denied',
                verb: 'Denied delete',
                label: preCheck.deleted.filename,
                path: preCheck.deleted.filename,
                status: 'denied',
              });
              toolActivityLabels.push(`Denied delete: ${preCheck.deleted.filename}`);
            } else {
              // Re-run against latest state at commit time to honor any concurrent locks/edits
              const commitRes = executeDeleteFileTool(
                tc.function.arguments,
                workspaceRef.current.workspaceFiles,
                { allowAiFileEdits: workspaceRef.current.settings.allowAiFileEdits },
              );
              toolJson = commitRes.toolResultJson;
              if (commitRes.ok) {
                hadUnresolvedToolError = false;
                executedReadSignatures.clear();
                turnWorkspaceFiles = commitRes.files;
                setWorkspace((prev) => ({
                  ...prev,
                  workspaceFiles: prev.workspaceFiles.filter((wf) => wf.id !== commitRes.deleted.id),
                }));
                setPreviewFile((curr) =>
                  curr && curr.workspaceFileId === commitRes.deleted.id ? null : curr,
                );
                baseAssemblyCandidates.coreInstruction = buildEffectiveCoreInstruction(
                  workspaceRef.current.settings,
                  selectedTools,
                  turnWorkspaceFiles,
                  sessionKind,
                  sessionKind === 'agent' ? agentProfile : undefined,
                  usePromptToolFallback
                    ? buildPromptBasedToolsInstruction(selectedTools, agentProfile.useCompactToolSchemas)
                    : undefined,
                  turnWebAppNotes || undefined,
                );
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'write',
                  verb: 'Deleted',
                  label: commitRes.deleted.filename,
                  path: commitRes.deleted.filename,
                  ext: getFileExtMeta(commitRes.deleted.filename)?.tag,
                  status: 'ok',
                });
                toolActivityLabels.push(`Deleted from Files: ${commitRes.deleted.filename}`);
                logger.info(
                  'files',
                  `Tool delete_file deleted ${commitRes.deleted.filename} (${commitRes.deleted.id}) from Files tab`,
                );
              } else {
                hadUnresolvedToolError = true;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `delete_file: ${commitRes.error}`,
                  status: 'failed',
                });
                toolActivityLabels.push(`Failed delete_file: ${commitRes.error}`);
              }
            }
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: toolJson,
          });
        } else if (tc.function.name === EDIT_FILE_TOOL_NAME) {
          const parsedEditArgs = parseToolArgumentsJson(tc.function.arguments);
          const requestedEditName = extractEditTargetFilename(parsedEditArgs);
          const liveWorkspaceFiles = workspaceRef.current.workspaceFiles;
          const allowEditsOverall = workspaceRef.current.settings.allowAiFileEdits;
          const liveLockedMatch = requestedEditName
            ? liveWorkspaceFiles.find(
                (wf) => wf.filename.toLowerCase() === requestedEditName.toLowerCase(),
              )
            : undefined;

          // Sync any newly added or updated Files-tab entries from live state
          const turnWfById = new Map(turnWorkspaceFiles.map((wf) => [wf.id, wf]));
          for (const liveWf of liveWorkspaceFiles) {
            const existingTurnWf = turnWfById.get(liveWf.id);
            if (!existingTurnWf || liveWf.updatedAt > existingTurnWf.updatedAt) {
              turnWfById.set(liveWf.id, liveWf);
            } else if (existingTurnWf.lockedByUser !== liveWf.lockedByUser) {
              turnWfById.set(liveWf.id, { ...existingTurnWf, lockedByUser: liveWf.lockedByUser });
            }
          }
          turnWorkspaceFiles = Array.from(turnWfById.values());

          // Build editable file map across ALL local sources in precedence order:
          // 1. Chat-attached files  2. Prior generated files  3. Live Files-tab files  4. In-turn edits
          const mergedEditableByLower = new Map<string, GeneratedFileArtifact>();
          for (let attIdx = 0; attIdx < sessionAttachedFiles.length; attIdx++) {
            const att = sessionAttachedFiles[attIdx];
            mergedEditableByLower.set(att.name.toLowerCase(), {
              id: `att_${attIdx}_${att.name}`,
              filename: att.name,
              title: formatTitleFromFilename(att.name),
              language: inferLanguageFromFilename(att.name),
              content: att.content,
              createdAt: now,
            });
          }
          for (const msg of priorMessages) {
            for (const gen of msg.generatedFiles ?? []) {
              mergedEditableByLower.set(gen.filename.toLowerCase(), gen);
            }
          }
          for (const wf of turnWorkspaceFiles) {
            mergedEditableByLower.set(wf.filename.toLowerCase(), workspaceFileToArtifact(wf));
          }
          for (const file of collectedFiles) {
            mergedEditableByLower.set(file.filename.toLowerCase(), file);
          }

          let exec: ReturnType<typeof executeEditFileTool>;
          if (!allowEditsOverall) {
            const error = 'AI file edits are disabled overall in Settings.';
            exec = {
              ok: false,
              error,
              toolResultJson: JSON.stringify({ status: 'error', error }),
            };
          } else if (liveLockedMatch?.lockedByUser) {
            const error = `File '${liveLockedMatch.filename}' is locked against LLM edits in the Files tab.`;
            exec = {
              ok: false,
              error,
              toolResultJson: JSON.stringify({ status: 'error', error }),
            };
          } else {
            const candidateExec = executeEditFileTool(
              tc.function.arguments,
              Array.from(mergedEditableByLower.values()),
            );
            if (candidateExec.ok) {
              const previousFilenameLower = (
                candidateExec.renamedFrom ?? candidateExec.artifact.filename
              ).toLowerCase();
              const targetWorkspaceFile = liveWorkspaceFiles.find(
                (wf) => wf.filename.toLowerCase() === previousFilenameLower,
              );
              const renamedCollisionWorkspaceFile = candidateExec.renamedFrom
                ? liveWorkspaceFiles.find(
                    (wf) =>
                      wf.filename.toLowerCase() === candidateExec.artifact.filename.toLowerCase() &&
                      wf.id !== targetWorkspaceFile?.id,
                  )
                : undefined;
              if (targetWorkspaceFile?.lockedByUser) {
                const error = `File '${targetWorkspaceFile.filename}' is locked against LLM edits in the Files tab.`;
                exec = {
                  ok: false,
                  error,
                  toolResultJson: JSON.stringify({ status: 'error', error }),
                };
              } else if (renamedCollisionWorkspaceFile) {
                const error = `Cannot rename '${targetWorkspaceFile?.filename ?? candidateExec.renamedFrom}' to '${candidateExec.artifact.filename}': another file with that name already exists in the Files tab.`;
                exec = {
                  ok: false,
                  error,
                  toolResultJson: JSON.stringify({ status: 'error', error }),
                };
              } else {
                exec = candidateExec;
              }
            } else {
              exec = candidateExec;
            }
          }

          if (exec.ok) {
            const sourceArtifactId = exec.artifact.id;
            const previousFilenameLower = (
              exec.renamedFrom ?? exec.artifact.filename
            ).toLowerCase();
            const matchingWorkspaceFile = turnWorkspaceFiles.find(
              (wf) => wf.filename.toLowerCase() === previousFilenameLower,
            );
            const nowMs = Date.now();
            if (matchingWorkspaceFile) {
              const updatedWf: WorkspaceFile = {
                ...matchingWorkspaceFile,
                filename: exec.artifact.filename,
                title: exec.artifact.title,
                language: exec.artifact.language,
                content: exec.artifact.content,
                sizeBytes: computeUtf8Bytes(exec.artifact.content),
                updatedAt: nowMs,
              };
              turnWorkspaceFiles = turnWorkspaceFiles.map((wf) =>
                wf.id === matchingWorkspaceFile.id ? updatedWf : wf,
              );
              setWorkspace((prev) => ({
                ...prev,
                workspaceFiles: prev.workspaceFiles.map((wf) =>
                  wf.id === matchingWorkspaceFile.id
                    ? {
                        ...wf,
                        filename: exec.artifact.filename,
                        title: exec.artifact.title,
                        language: exec.artifact.language,
                        content: exec.artifact.content,
                        sizeBytes: computeUtf8Bytes(exec.artifact.content),
                        updatedAt: nowMs,
                      }
                    : wf,
                ),
              }));
              baseAssemblyCandidates.coreInstruction = buildEffectiveCoreInstruction(
                workspaceRef.current.settings,
                selectedTools,
                turnWorkspaceFiles,
                sessionKind,
                sessionKind === 'agent' ? agentProfile : undefined,
                usePromptToolFallback
                  ? buildPromptBasedToolsInstruction(selectedTools, agentProfile.useCompactToolSchemas)
                  : undefined,
                turnWebAppNotes || undefined,
              );
            }

            if (exec.renamedFrom) {
              for (let attIdx = 0; attIdx < sessionAttachedFiles.length; attIdx++) {
                if (sessionAttachedFiles[attIdx].name.toLowerCase() === previousFilenameLower) {
                  sessionAttachedFiles[attIdx] = {
                    name: exec.artifact.filename,
                    content: exec.artifact.content,
                  };
                }
              }
            }

            const inTurnMatch = collectedFiles.find(
              (f) =>
                f.id === sourceArtifactId ||
                f.filename.toLowerCase() === previousFilenameLower ||
                f.filename.toLowerCase() === exec.artifact.filename.toLowerCase(),
            );
            const updatedArtifact: GeneratedFileArtifact = {
              ...exec.artifact,
              id: inTurnMatch ? inTurnMatch.id : `file_${createUuid().slice(0, 8)}`,
              updatedAt: nowMs,
              isEdited: true,
            };
            upsertCollectedFile(updatedArtifact);
            if (!matchingWorkspaceFile) {
              setWorkspace((prev) => ({
                ...prev,
                sessions: prev.sessions.map((s) => {
                  if (s.id !== targetSessionId) return s;
                  return {
                    ...s,
                    messages: s.messages.map((m) => {
                      if (!m.generatedFiles || m.generatedFiles.length === 0) return m;
                      const hasMatch = m.generatedFiles.some(
                        (f) =>
                          f.id === sourceArtifactId ||
                          f.filename.toLowerCase() === previousFilenameLower ||
                          f.filename.toLowerCase() === updatedArtifact.filename.toLowerCase(),
                      );
                      if (!hasMatch) return m;
                      return {
                        ...m,
                        generatedFiles: m.generatedFiles.map((f) =>
                          f.id === sourceArtifactId ||
                          f.filename.toLowerCase() === previousFilenameLower ||
                          f.filename.toLowerCase() === updatedArtifact.filename.toLowerCase()
                            ? {
                                ...f,
                                filename: updatedArtifact.filename,
                                title: updatedArtifact.title,
                                language: updatedArtifact.language,
                                content: updatedArtifact.content,
                                updatedAt: nowMs,
                                isEdited: true,
                              }
                            : f,
                        ),
                      };
                    }),
                  };
                }),
              }));
            }
            setPreviewFile((curr) => {
              if (!curr) return curr;
              if (
                matchingWorkspaceFile &&
                curr.workspaceFileId === matchingWorkspaceFile.id
              ) {
                return {
                  ...curr,
                  file: workspaceFileToArtifact({
                    ...matchingWorkspaceFile,
                    filename: exec.artifact.filename,
                    title: exec.artifact.title,
                    language: exec.artifact.language,
                    content: exec.artifact.content,
                    sizeBytes: computeUtf8Bytes(exec.artifact.content),
                    updatedAt: nowMs,
                  }),
                };
              }
              if (
                curr.sessionId === targetSessionId &&
                (curr.file.id === sourceArtifactId ||
                  curr.file.id === updatedArtifact.id ||
                  curr.file.filename.toLowerCase() === previousFilenameLower ||
                  curr.file.filename.toLowerCase() === updatedArtifact.filename.toLowerCase())
              ) {
                return { ...curr, file: updatedArtifact };
              }
              return curr;
            });
            toolActivityLabels.push(
              exec.renamedFrom
                ? exec.linesChanged > 0
                  ? `Renamed ${exec.renamedFrom} → ${updatedArtifact.filename} (${exec.linesChanged} ${exec.linesChanged === 1 ? 'line' : 'lines'})`
                  : `Renamed ${exec.renamedFrom} → ${updatedArtifact.filename}`
                : `Updated ${updatedArtifact.filename} (${exec.linesChanged} ${exec.linesChanged === 1 ? 'line' : 'lines'})`,
            );
            if (sessionKind === 'agent' && activePlanSteps.length > 0) {
              const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                toolName: EDIT_FILE_TOOL_NAME,
                targetPath: updatedArtifact.filename,
                ok: true,
              });
              if (reconciled !== activePlanSteps) {
                applyPlanStepsUpdate(reconciled);
              }
            }
            hadUnresolvedToolError = false;
            const beforeContent = mergedEditableByLower.get(previousFilenameLower)?.content ?? '';
            const nextFilenameLower = updatedArtifact.filename.toLowerCase();
            let baselineContent =
              turnFileBaselines.get(previousFilenameLower) ??
              turnFileBaselines.get(nextFilenameLower);
            if (baselineContent === undefined) {
              baselineContent = beforeContent;
            }
            turnFileBaselines.set(nextFilenameLower, baselineContent);
            if (previousFilenameLower !== nextFilenameLower) {
              turnFileBaselines.delete(previousFilenameLower);
            }

            const stepDiff = computeUnifiedFileDiff(
              exec.renamedFrom ?? updatedArtifact.filename,
              beforeContent,
              updatedArtifact.filename,
              updatedArtifact.content,
              { contextLines: 3, maxOutputLines: 400 },
            );
            const netDiff =
              baselineContent === beforeContent
                ? stepDiff
                : computeUnifiedFileDiff(
                    exec.renamedFrom ?? updatedArtifact.filename,
                    baselineContent,
                    updatedArtifact.filename,
                    updatedArtifact.content,
                    { contextLines: 3, maxOutputLines: 400 },
                  );

            turnFileChanges = upsertMessageFileChange(
              turnFileChanges,
              {
                id: `fc_${tc.id}`,
                path: updatedArtifact.filename,
                action: 'modified',
                addedLines: netDiff.addedLines,
                removedLines: netDiff.removedLines,
                diffText:
                  netDiff.unifiedDiff ||
                  `--- a/${exec.renamedFrom ?? updatedArtifact.filename}\n+++ b/${updatedArtifact.filename}\n(no line changes)`,
              },
              { replaceExisting: true, matchPath: exec.renamedFrom },
            );
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'edit',
              verb: exec.renamedFrom ? 'Renamed' : 'Edited',
              label: getDisplayBasename(updatedArtifact.filename),
              path: updatedArtifact.filename,
              ext: getFileExtMeta(updatedArtifact.filename)?.tag,
              addedLines: stepDiff.addedLines,
              removedLines: stepDiff.removedLines,
              status: 'ok',
            });
            executedReadSignatures.clear();
            logger.info(
              'chat',
              `Tool edit_file ${exec.renamedFrom ? 'renamed/' : ''}updated file (${exec.linesChanged} line(s) changed)`,
            );
            compactCallsForBudget.push({
              ...tc,
              function: {
                name: tc.function.name,
                arguments: JSON.stringify({
                  filename: requestedEditName || previousFilenameLower,
                  ...(exec.renamedFrom ? { new_filename: updatedArtifact.filename } : {}),
                  summary: '[edit payload omitted to fit context budget]',
                }),
              },
            });
          } else {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            let repeatCount = failedCallCounts.get(sig) ?? 0;
            if (!seenFailedSigsThisRound.has(sig)) {
              seenFailedSigsThisRound.add(sig);
              repeatCount += 1;
              failedCallCounts.set(sig, repeatCount);
            }
            if (repeatCount >= 3) {
              forceFinalTextRound = true;
            }
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `edit_file: ${exec.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed edit_file: ${exec.error}`);
            logger.warn('chat', `Tool edit_file error: ${exec.error}`);
            compactCallsForBudget.push({
              ...tc,
              function: {
                name: tc.function.name,
                arguments: normalizeToolArgumentsJsonString(tc.function.arguments),
              },
            });
            const errorPayload =
              repeatCount >= 3
                ? JSON.stringify({
                    status: 'error',
                    error: `${exec.error} STOP repeating the exact same arguments—pass {"filename": "...", "content": "<full file>"} or {"filename": "...", "old_text": "<exact lines>", "new_text": "<new lines>"}, or reply to the user directly.`,
                  })
                : exec.toolResultJson;
            inTurnToolTurns.push({
              id: `tool_res_${tc.id}`,
              role: 'tool',
              toolCallId: tc.id,
              name: tc.function.name,
              content: errorPayload,
            });
            continue;
          }
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: exec.toolResultJson,
          });
        } else if (tc.function.name === CALCULATE_TOOL_NAME) {
          const exec = executeCalculateTool(tc.function.arguments);
          if (exec.ok) {
            hadUnresolvedToolError = false;
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'calc',
              verb: 'Calculated',
              label: safeTruncateChars(exec.formatted, 48),
              status: 'ok',
            });
            toolActivityLabels.push(`Calculated: ${safeTruncateChars(exec.formatted, 48)}`);
            logger.info('chat', `Tool calculate (${exec.mode}) succeeded`);
          } else {
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `calculate: ${exec.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed calculate: ${exec.error}`);
            logger.warn('chat', `Tool calculate error: ${exec.error}`);
          }
          compactCallsForBudget.push({
            ...tc,
            function: {
              name: tc.function.name,
              arguments: normalizeToolArgumentsJsonString(tc.function.arguments),
            },
          });
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: exec.toolResultJson,
          });
        } else if (
          tc.function.name === RUN_CODE_TOOL_NAME ||
          tc.function.name === QUERY_TABLE_TOOL_NAME ||
          tc.function.name === COMPARE_FILES_TOOL_NAME
        ) {
          const poolByLower = new Map<string, AttachedFileAttachment>();
          for (const att of sessionAttachedFiles) {
            poolByLower.set(att.name.toLowerCase(), att);
          }
          for (const msg of priorMessages) {
            for (const gen of msg.generatedFiles ?? []) {
              poolByLower.set(gen.filename.toLowerCase(), {
                name: gen.filename,
                content: gen.content,
              });
            }
          }
          for (const wf of turnWorkspaceFiles) {
            poolByLower.set(wf.filename.toLowerCase(), {
              name: wf.filename,
              content: wf.content,
            });
          }
          for (const gen of collectedFiles) {
            poolByLower.set(gen.filename.toLowerCase(), {
              name: gen.filename,
              content: gen.content,
            });
          }
          const readableFiles = Array.from(poolByLower.values());
          let toolJson: string;

          if (tc.function.name === RUN_CODE_TOOL_NAME) {
            const exec = await executeRunCodeTool(tc.function.arguments, readableFiles);
            toolJson = exec.toolResultJson;
            if (exec.ok) {
              hadUnresolvedToolError = false;
              const previewText = exec.stdout.trim() || exec.result || 'OK';
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'command',
                verb: 'Ran code',
                label: safeTruncateChars(previewText.replace(/\s+/g, ' '), 48),
                output: [exec.stdout, exec.result !== 'undefined' ? `=> ${exec.result}` : '']
                  .filter(Boolean)
                  .join('\n'),
                status: 'ok',
              });
              toolActivityLabels.push(
                `Ran code (${exec.durationMs}ms): ${safeTruncateChars(previewText.replace(/\s+/g, ' '), 48)}`,
              );
              logger.info('chat', `Tool run_code succeeded in ${exec.durationMs}ms`);
            } else {
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `run_code: ${safeTruncateChars(exec.error, 48)}`,
                output: exec.stdout || exec.error,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed run_code: ${exec.error}`);
              logger.warn('chat', `Tool run_code error: ${exec.error}`);
            }
          } else if (tc.function.name === QUERY_TABLE_TOOL_NAME) {
            const exec = executeQueryTableTool(tc.function.arguments, readableFiles);
            toolJson = exec.toolResultJson;
            if (exec.ok) {
              hadUnresolvedToolError = false;
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'calc',
                verb: 'Queried table',
                label: safeTruncateChars(exec.summary, 48),
                status: 'ok',
              });
              toolActivityLabels.push(`Queried table: ${safeTruncateChars(exec.summary, 48)}`);
              logger.info('chat', `Tool query_table (${exec.operation}) succeeded on ${exec.filename}`);
            } else {
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `query_table: ${safeTruncateChars(exec.error, 48)}`,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed query_table: ${exec.error}`);
              logger.warn('chat', `Tool query_table error: ${exec.error}`);
            }
          } else {
            const exec = executeCompareFilesTool(tc.function.arguments, readableFiles);
            toolJson = exec.toolResultJson;
            if (exec.ok) {
              hadUnresolvedToolError = false;
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'read',
                verb: 'Compared',
                label: safeTruncateChars(exec.diff.summary, 48),
                addedLines: exec.diff.addedLines,
                removedLines: exec.diff.removedLines,
                status: 'ok',
              });
              toolActivityLabels.push(`Compared: ${safeTruncateChars(exec.diff.summary, 48)}`);
              logger.info('chat', `Tool compare_files succeeded: ${exec.diff.summary}`);
            } else {
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `compare_files: ${safeTruncateChars(exec.error, 48)}`,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed compare_files: ${exec.error}`);
              logger.warn('chat', `Tool compare_files error: ${exec.error}`);
            }
          }

          compactCallsForBudget.push({
            ...tc,
            function: {
              name: tc.function.name,
              arguments: normalizeToolArgumentsJsonString(tc.function.arguments),
            },
          });
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: toolJson,
          });
        } else if (
          tc.function.name === READ_ATTACHED_CHUNK_TOOL_NAME ||
          tc.function.name === SEARCH_ATTACHED_FILE_TOOL_NAME
        ) {
          const readableByLower = new Map<string, AttachedFileAttachment>();
          for (const att of sessionAttachedFiles) {
            readableByLower.set(att.name.toLowerCase(), att);
          }
          for (const msg of priorMessages) {
            for (const gen of msg.generatedFiles ?? []) {
              readableByLower.set(gen.filename.toLowerCase(), {
                name: gen.filename,
                content: gen.content,
              });
            }
          }
          for (const wf of turnWorkspaceFiles) {
            readableByLower.set(wf.filename.toLowerCase(), {
              name: wf.filename,
              content: wf.content,
            });
          }
          for (const gen of collectedFiles) {
            readableByLower.set(gen.filename.toLowerCase(), {
              name: gen.filename,
              content: gen.content,
            });
          }
          const readableFiles = Array.from(readableByLower.values());
          let toolJson: string;
          if (tc.function.name === READ_ATTACHED_CHUNK_TOOL_NAME) {
            const exec = executeReadAttachedChunkTool(tc.function.arguments, readableFiles);
            toolJson = exec.toolResultJson;
            if (exec.ok) {
              hadUnresolvedToolError = false;
              if (readSig) executedReadSignatures.add(readSig);
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'read',
                verb: 'Analyzed',
                label: getDisplayBasename(exec.filename),
                path: exec.filename,
                lineRange: `#L${exec.startLine}-${exec.endLine}`,
                ext: getFileExtMeta(exec.filename)?.tag,
                status: 'ok',
              });
              toolActivityLabels.push(
                `Read ${exec.filename} L${exec.startLine}-${exec.endLine}`,
              );
              if (sessionKind === 'agent' && activePlanSteps.length > 0) {
                const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                  toolName: READ_ATTACHED_CHUNK_TOOL_NAME,
                  targetPath: exec.filename,
                  ok: true,
                });
                if (reconciled !== activePlanSteps) {
                  applyPlanStepsUpdate(reconciled);
                }
              }
              logger.info(
                'chat',
                `Tool read_attached_chunk read L${exec.startLine}-${exec.endLine}/${exec.totalLines}`,
              );
            } else {
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `read_attached_chunk: ${exec.error}`,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed read_attached_chunk: ${exec.error}`);
              logger.warn('chat', `Tool read_attached_chunk error: ${exec.error}`);
            }
          } else {
            const exec = executeSearchAttachedFileTool(tc.function.arguments, readableFiles);
            toolJson = exec.toolResultJson;
            if (exec.ok) {
              hadUnresolvedToolError = false;
              if (readSig) executedReadSignatures.add(readSig);
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'search',
                verb: 'Searched',
                label: `"${safeTruncateChars(exec.query, 36)}" (${exec.totalMatches} ${exec.totalMatches === 1 ? 'match' : 'matches'})`,
                ...(exec.filename ? { path: exec.filename } : {}),
                status: 'ok',
              });
              toolActivityLabels.push(
                `Searched ${exec.filename ?? `${exec.filesSearched} file(s)`} (${exec.totalMatches} match${exec.totalMatches === 1 ? '' : 'es'})`,
              );
              if (sessionKind === 'agent' && activePlanSteps.length > 0) {
                const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                  toolName: SEARCH_ATTACHED_FILE_TOOL_NAME,
                  targetPath: exec.filename,
                  ok: true,
                });
                if (reconciled !== activePlanSteps) {
                  applyPlanStepsUpdate(reconciled);
                }
              }
              logger.info(
                'chat',
                `Tool search_attached_file matched ${exec.totalMatches} hit(s) across ${exec.filesSearched} file(s)`,
              );
            } else {
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `search_attached_file: ${exec.error}`,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed search_attached_file: ${exec.error}`);
              logger.warn('chat', `Tool search_attached_file error: ${exec.error}`);
            }
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: toolJson,
          });
        } else if (tc.function.name === WEB_SEARCH_TOOL_NAME) {
          const parsedArgs = parseToolArgumentsJson(tc.function.arguments);
          const query =
            typeof parsedArgs?.query === 'string' ? parsedArgs.query.trim() : '';
          const maxResultsRaw = parsedArgs?.max_results;
          const maxResults =
            typeof maxResultsRaw === 'number' && Number.isFinite(maxResultsRaw)
              ? Math.max(1, Math.min(8, Math.floor(maxResultsRaw)))
              : 5;
          const webCfg = resolveWebSearchSettings(workspaceRef.current.settings.webSearch);
          const res = query
            ? await runWebSearchApi(query, webCfg, { maxResults })
            : { ok: false, error: 'Missing required "query" parameter.', results: [] };
          let toolJson: string;
          if (res.ok) {
            hadUnresolvedToolError = false;
            if (readSig) executedReadSignatures.add(readSig);
            const viaLabel = res.fallbackUsed
              ? `${res.providerUsed || 'fallback'}${res.botCheckDetected ? ', bot-check fallback' : ', fallback'}`
              : res.providerUsed || webCfg.provider;
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'search',
              verb: 'Searched web',
              label: `"${query.slice(0, 48)}" (${res.results.length} hits via ${viaLabel})`,
              status: 'ok',
            });
            toolActivityLabels.push(
              `Searched web for "${query.slice(0, 40)}" (${res.results.length} hits via ${viaLabel})`,
            );
            logger.info(
              'web',
              `Tool web_search returned ${res.results.length} result(s) via ${viaLabel}`,
            );
            toolJson = JSON.stringify({
              status: 'ok',
              query,
              provider: res.providerUsed || webCfg.provider,
              ...(res.fallbackUsed ? { fallback_used: true, fallback_reason: res.fallbackReason } : {}),
              ...(res.botCheckDetected ? { bot_check_detected: true } : {}),
              ...(res.cached ? { cached: true } : {}),
              results: res.results,
            });
          } else {
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `web_search: ${res.error || 'Search failed.'}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed web_search: ${res.error || 'Search failed.'}`);
            logger.warn('web', `Tool web_search failed: ${res.error || 'unknown error'}`);
            toolJson = JSON.stringify({
              status: 'error',
              query,
              ...(res.botCheckDetected ? { bot_check_detected: true } : {}),
              ...(res.disabled ? { disabled: true } : {}),
              error: res.error || 'Web search failed.',
            });
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: toolJson,
          });
        } else if (tc.function.name === FETCH_WEBPAGE_TOOL_NAME) {
          const parsedArgs = parseToolArgumentsJson(tc.function.arguments);
          const url = typeof parsedArgs?.url === 'string' ? parsedArgs.url.trim() : '';
          const maxCharsRaw = parsedArgs?.max_chars;
          const maxChars =
            typeof maxCharsRaw === 'number' && Number.isFinite(maxCharsRaw)
              ? Math.max(500, Math.min(10000, Math.floor(maxCharsRaw)))
              : 5000;
          const webCfg = resolveWebSearchSettings(workspaceRef.current.settings.webSearch);
          const res = url
            ? await fetchWebpageApi(url, webCfg, { maxChars })
            : { ok: false, error: 'Missing required "url" parameter.' };
          let toolJson: string;
          if (res.ok) {
            hadUnresolvedToolError = false;
            if (readSig) executedReadSignatures.add(readSig);
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'read',
              verb: 'Read page',
              label: `${res.domain || res.url || url} (${res.charCount ?? 0} chars)`,
              status: 'ok',
            });
            toolActivityLabels.push(`Read webpage ${res.domain || url}`);
            logger.info('web', `Tool fetch_webpage read ${res.charCount ?? 0} chars`);
            toolJson = JSON.stringify({
              status: 'ok',
              url: res.url || url,
              title: res.title,
              domain: res.domain,
              char_count: res.charCount,
              truncated: Boolean(res.truncated),
              ...(res.cached ? { cached: true } : {}),
              content: res.content || '',
            });
          } else {
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `fetch_webpage: ${res.error || 'Fetch failed.'}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed fetch_webpage: ${res.error || 'Fetch failed.'}`);
            logger.warn('web', `Tool fetch_webpage failed: ${res.error || 'unknown error'}`);
            toolJson = JSON.stringify({
              status: 'error',
              url,
              ...(res.blockedByBotCheck ? { blocked_by_bot_check: true } : {}),
              ...(res.disabled ? { disabled: true } : {}),
              error: res.error || 'Webpage fetch failed.',
            });
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: toolJson,
          });
        } else if (tc.function.name === SEARCH_MEMORY_TOOL_NAME) {
          const exec = executeSearchMemoryTool(
            tc.function.arguments,
            sessionMemoryNotes,
            targetSessionId,
          );
          if (exec.ok) {
            hadUnresolvedToolError = false;
            if (readSig) executedReadSignatures.add(readSig);
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'search',
              verb: 'Searched',
              label: `memory (${exec.count} ${exec.count === 1 ? 'hit' : 'hits'})`,
              status: 'ok',
            });
            toolActivityLabels.push(
              `Searched memory (${exec.count} ${exec.count === 1 ? 'hit' : 'hits'})`,
            );
            logger.info('memory', `Tool search_memory matched ${exec.count} note(s)`);
          } else {
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `search_memory: ${exec.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed search_memory: ${exec.error}`);
            logger.warn('memory', `Tool search_memory error: ${exec.error}`);
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: exec.toolResultJson,
          });
        } else if (tc.function.name === SAVE_MEMORY_TOOL_NAME) {
          const exec = executeSaveMemoryNoteTool(
            tc.function.arguments,
            createUuid,
            targetSession.title,
            undefined,
            { existingNotes: sessionMemoryNotes },
          );
          if (exec.ok) {
            hadUnresolvedToolError = false;
            if (exec.action === 'created') {
              executedReadSignatures.clear();
              sessionMemoryNotes = [exec.note, ...sessionMemoryNotes];
              setWorkspace((prev) => ({
                ...prev,
                memoryNotes: prev.memoryNotes.some((n) => n.id === exec.note.id)
                  ? prev.memoryNotes
                  : [exec.note, ...prev.memoryNotes],
              }));
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'memory',
                verb: 'Saved note',
                label: safeTruncateChars(exec.note.title, 40),
                status: 'ok',
              });
              toolActivityLabels.push(`Saved note: ${safeTruncateChars(exec.note.title, 40)}`);
              logger.info(
                'memory',
                `Tool save_memory_note created note ${exec.note.id} (pinned=${exec.note.isPinned})`,
              );
            } else if (exec.action === 'updated') {
              executedReadSignatures.clear();
              sessionMemoryNotes = sessionMemoryNotes.map((n) =>
                n.id === exec.note.id ? exec.note : n,
              );
              setWorkspace((prev) => ({
                ...prev,
                memoryNotes: prev.memoryNotes.map((n) => (n.id === exec.note.id ? exec.note : n)),
              }));
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'memory',
                verb: 'Updated note',
                label: safeTruncateChars(exec.note.title, 40),
                status: 'ok',
              });
              toolActivityLabels.push(`Updated note: ${safeTruncateChars(exec.note.title, 40)}`);
              logger.info(
                'memory',
                `Tool save_memory_note promoted existing note ${exec.note.id} (pinned=${exec.note.isPinned})`,
              );
            } else {
              duplicateMemoryCount += 1;
              const alreadyLabel = `Already in memory: ${safeTruncateChars(exec.note.title, 40)}`;
              if (!toolActivityLabels.includes(alreadyLabel)) {
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'memory',
                  verb: 'Already saved',
                  label: safeTruncateChars(exec.note.title, 40),
                  status: 'ok',
                });
                toolActivityLabels.push(alreadyLabel);
              }
              logger.info(
                'memory',
                `Tool save_memory_note skipped duplicate of ${exec.note.id}`,
              );
            }
          } else {
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `save_memory_note: ${exec.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed save_memory_note: ${exec.error}`);
            logger.warn('memory', `Tool save_memory_note error: ${exec.error}`);
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: exec.toolResultJson,
          });
        } else if (tc.function.name === UPDATE_MEMORY_TOOL_NAME) {
          const exec = executeUpdateMemoryNoteTool(tc.function.arguments, sessionMemoryNotes);
          if (exec.ok) {
            hadUnresolvedToolError = false;
            executedReadSignatures.clear();
            const previousNote = sessionMemoryNotes.find((n) => n.id === exec.note.id);
            const updatedSessionNotes = sessionMemoryNotes.map((n) =>
              n.id === exec.note.id ? exec.note : n,
            );
            sessionMemoryNotes =
              previousNote && previousNote.title !== exec.note.title
                ? propagateRenamedNoteTitle(
                    updatedSessionNotes,
                    exec.note.id,
                    previousNote.title,
                    exec.note.title,
                    exec.note.updatedAt,
                  )
                : updatedSessionNotes;
            setWorkspace((prev) => {
              const prevTarget = prev.memoryNotes.find((n) => n.id === exec.note.id);
              const mapped = prev.memoryNotes.map((n) => (n.id === exec.note.id ? exec.note : n));
              return {
                ...prev,
                memoryNotes:
                  prevTarget && prevTarget.title !== exec.note.title
                    ? propagateRenamedNoteTitle(
                        mapped,
                        exec.note.id,
                        prevTarget.title,
                        exec.note.title,
                        exec.note.updatedAt,
                      )
                    : mapped,
              };
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'memory',
              verb: 'Updated note',
              label: safeTruncateChars(exec.note.title, 40),
              status: 'ok',
            });
            toolActivityLabels.push(`Updated note: ${safeTruncateChars(exec.note.title, 40)}`);
            logger.info('memory', `Tool update_memory_note updated ${exec.note.id}`);
          } else {
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `update_memory_note: ${exec.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed update_memory_note: ${exec.error}`);
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: exec.toolResultJson,
          });
        } else if (tc.function.name === DELETE_MEMORY_TOOL_NAME) {
          const exec = executeDeleteMemoryNoteTool(tc.function.arguments, sessionMemoryNotes);
          if (exec.ok) {
            hadUnresolvedToolError = false;
            executedReadSignatures.clear();
            sessionMemoryNotes = sessionMemoryNotes.filter((n) => n.id !== exec.deleted.id);
            setWorkspace((prev) => ({
              ...prev,
              memoryNotes: prev.memoryNotes.filter((n) => n.id !== exec.deleted.id),
            }));
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'memory',
              verb: 'Deleted note',
              label: safeTruncateChars(exec.deleted.title, 40),
              status: 'ok',
            });
            toolActivityLabels.push(`Deleted note: ${safeTruncateChars(exec.deleted.title, 40)}`);
            logger.info('memory', `Tool delete_memory_note deleted ${exec.deleted.id}`);
          } else {
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `delete_memory_note: ${exec.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed delete_memory_note: ${exec.error}`);
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: exec.toolResultJson,
          });
        } else if (tc.function.name === LIST_WORKSPACE_FILES_TOOL_NAME) {
          const exec = executeListWorkspaceFilesTool(
            tc.function.arguments,
            workspaceRef.current.workspaceFiles,
          );
          if (exec.ok) {
            hadUnresolvedToolError = false;
            if (readSig) executedReadSignatures.add(readSig);
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'search',
              verb: 'Listed',
              label: `Files tab (${exec.count})`,
              status: 'ok',
            });
            toolActivityLabels.push(`Listed Files tab (${exec.count} file(s))`);
            if (sessionKind === 'agent' && activePlanSteps.length > 0) {
              const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                toolName: LIST_WORKSPACE_FILES_TOOL_NAME,
                ok: true,
              });
              if (reconciled !== activePlanSteps) {
                applyPlanStepsUpdate(reconciled);
              }
            }
          } else {
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `list_workspace_files: ${exec.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed list_workspace_files: ${exec.error}`);
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: exec.toolResultJson,
          });
        } else if (tc.function.name === SAVE_WORKSPACE_FILE_TOOL_NAME) {
          if (!hasExplicitWorkspaceFileSaveIntent(rawInput)) {
            const blockedMsg =
              'save_workspace_file is only allowed when the user explicitly asks to save a file to the persistent Files tab. Use create_file or edit_file instead.';
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'denied',
              verb: 'Skipped',
              label: 'Files tab save (not requested)',
              status: 'denied',
            });
            toolActivityLabels.push(`Skipped Files tab save: not requested by user`);
            logger.warn('files', `Blocked unrequested save_workspace_file call`);
            compactCallsForBudget.push(tc);
            inTurnToolTurns.push({
              id: `tool_res_${tc.id}`,
              role: 'tool',
              toolCallId: tc.id,
              name: tc.function.name,
              content: JSON.stringify({ status: 'error', error: blockedMsg }),
            });
            continue;
          }
          const sessionSources: AttachedFileAttachment[] = [
            ...sessionAttachedFiles,
            ...getSessionGeneratedFiles().map((gen) => ({
              name: gen.filename,
              content: gen.content,
            })),
          ];
          const liveWorkspaceFiles = workspaceRef.current.workspaceFiles;
          const exec = executeSaveWorkspaceFileTool(
            tc.function.arguments,
            liveWorkspaceFiles,
            sessionSources,
            createUuid,
            { allowAiFileEdits: workspaceRef.current.settings.allowAiFileEdits },
          );
          if (exec.ok) {
            hadUnresolvedToolError = false;
            executedReadSignatures.clear();
            turnWorkspaceFiles = exec.files;
            setWorkspace((prev) => ({
              ...prev,
              workspaceFiles: exec.files,
            }));
            setPreviewFile((curr) =>
              curr && curr.workspaceFileId === exec.file.id
                ? { ...curr, file: workspaceFileToArtifact(exec.file) }
                : curr,
            );
            baseAssemblyCandidates.coreInstruction = buildEffectiveCoreInstruction(
              workspaceRef.current.settings,
              selectedTools,
              turnWorkspaceFiles,
              sessionKind,
              sessionKind === 'agent' ? agentProfile : undefined,
              usePromptToolFallback
                ? buildPromptBasedToolsInstruction(selectedTools, agentProfile.useCompactToolSchemas)
                : undefined,
              turnWebAppNotes || undefined,
            );
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'write',
              verb: exec.action === 'updated' ? 'Updated' : 'Saved',
              label: exec.file.filename,
              path: exec.file.filename,
              ext: getFileExtMeta(exec.file.filename)?.tag,
              status: 'ok',
            });
            toolActivityLabels.push(
              `${exec.action === 'updated' ? 'Updated Files' : 'Saved to Files'}: ${exec.file.filename}`,
            );
            if (sessionKind === 'agent' && activePlanSteps.length > 0) {
              const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                toolName: SAVE_WORKSPACE_FILE_TOOL_NAME,
                targetPath: exec.file.filename,
                ok: true,
              });
              if (reconciled !== activePlanSteps) {
                applyPlanStepsUpdate(reconciled);
              }
            }
            logger.info(
              'files',
              `Tool save_workspace_file ${exec.action} file ${exec.file.id} (${exec.file.sizeBytes} bytes)`,
            );
          } else {
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `save_workspace_file: ${exec.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed save_workspace_file: ${exec.error}`);
            logger.warn('files', `Tool save_workspace_file error: ${exec.error}`);
          }
          const parsedSaveArgs = parseToolArgumentsJson(tc.function.arguments);
          compactCallsForBudget.push(
            exec.ok
              ? {
                  ...tc,
                  function: {
                    name: tc.function.name,
                    arguments: JSON.stringify({
                      filename:
                        typeof parsedSaveArgs?.filename === 'string'
                          ? parsedSaveArgs.filename
                          : exec.file.filename,
                      content: '[saved to Files tab]',
                    }),
                  },
                }
              : tc,
          );
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: exec.toolResultJson,
          });
        } else if (tc.function.name === LIST_FILES_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedListArgs = parseListFilesArgs(tc.function.arguments);
          let toolJson: string;
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'list_files: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed list_files: no folder opened');
          } else {
            try {
              const requestedEntries =
                parsedListArgs.maxEntries ?? agentProfile.maxListEntries;
              const res = await listProjectFilesApi({
                rootDir: projectCfg.rootDir,
                subdir: parsedListArgs.subdir,
                maxEntries: Math.min(requestedEntries, agentProfile.maxListEntries),
                maxDepth: parsedListArgs.maxDepth,
              });
              toolJson = JSON.stringify(res);
              if (res.ok && readSig) {
                executedReadSignatures.add(readSig);
              }
              if (!res.ok) {
                toolFailed = true;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `list_files: ${res.error ?? 'error'}`,
                  status: 'failed',
                });
              } else {
                hadUnresolvedToolError = false;
                const count = res.entries?.length ?? 0;
                const targetSub = parsedListArgs.subdir?.trim();
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'list',
                  verb: 'Listed',
                  label: targetSub
                    ? `${targetSub} (${count} ${count === 1 ? 'path' : 'paths'})`
                    : `${count} ${count === 1 ? 'path' : 'paths'}`,
                  status: 'ok',
                });
                recordToolActionInWorkingState(workingState, {
                  kind: 'list_files',
                  subdir: targetSub || '.',
                  entryCount: count,
                });
                const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                  toolName: LIST_FILES_TOOL_NAME,
                  targetPath: targetSub || undefined,
                  ok: true,
                });
                if (reconciled !== activePlanSteps) {
                  applyPlanStepsUpdate(reconciled);
                }
              }
              toolActivityLabels.push(
                res.ok
                  ? `Listed ${res.entries?.length ?? 0} path(s)`
                  : `Failed list_files: ${res.error ?? 'error'}`,
              );
            } catch (err) {
              toolFailed = true;
              const msg = err instanceof Error ? err.message : String(err);
              toolJson = JSON.stringify({ status: 'error', error: msg });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `list_files: ${msg}`,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed list_files: ${msg}`);
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === FIND_FILES_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedFind = parseFindFilesArgs(tc.function.arguments);
          let toolJson = '';
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'find_files: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed find_files: no folder opened');
          } else if (!parsedFind.ok) {
            toolFailed = true;
            toolJson = JSON.stringify({ status: 'error', error: parsedFind.error });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `find_files: ${parsedFind.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed find_files: ${parsedFind.error}`);
          } else {
            try {
              const res = await findProjectFilesApi({
                rootDir: projectCfg.rootDir,
                pattern: parsedFind.pattern,
                subdir: parsedFind.subdir,
                maxResults: Math.min(
                  parsedFind.maxResults ?? agentProfile.maxListEntries,
                  agentProfile.maxListEntries,
                ),
                includeDirs: parsedFind.includeDirs,
              });
              toolJson = JSON.stringify(res);
              if (res.ok && readSig) {
                executedReadSignatures.add(readSig);
              }
              if (!res.ok) {
                toolFailed = true;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `find_files: ${res.error ?? 'error'}`,
                  status: 'failed',
                });
              } else {
                hadUnresolvedToolError = false;
                const count = res.entries?.length ?? 0;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'search',
                  verb: 'Found',
                  label: `"${safeTruncateChars(parsedFind.pattern, 28)}" (${count} ${count === 1 ? 'file' : 'files'})`,
                  status: 'ok',
                });
                const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                  toolName: FIND_FILES_TOOL_NAME,
                  ok: true,
                });
                if (reconciled !== activePlanSteps) {
                  applyPlanStepsUpdate(reconciled);
                }
              }
              toolActivityLabels.push(
                res.ok
                  ? `Found ${res.entries?.length ?? 0} file(s) matching "${parsedFind.pattern}"`
                  : `Failed find_files: ${res.error ?? 'error'}`,
              );
            } catch (err) {
              toolFailed = true;
              const msg = err instanceof Error ? err.message : String(err);
              toolJson = JSON.stringify({ status: 'error', error: msg });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `find_files: ${msg}`,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed find_files: ${msg}`);
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === READ_FILES_BATCH_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedBatch = parseReadFilesBatchArgs(tc.function.arguments);
          let toolJson = '';
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'read_files_batch: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed read_files_batch: no folder opened');
          } else if (!parsedBatch.ok) {
            toolFailed = true;
            toolJson = JSON.stringify({ status: 'error', error: parsedBatch.error });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `read_files_batch: ${parsedBatch.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed read_files_batch: ${parsedBatch.error}`);
          } else {
            try {
              const res = await readProjectFilesBatchApi({
                rootDir: projectCfg.rootDir,
                files: parsedBatch.files,
                maxLinesPerFile: Math.min(
                  parsedBatch.maxLinesPerFile ?? agentProfile.maxReadLines,
                  agentProfile.maxReadLines,
                ),
              });
              toolJson = JSON.stringify(res);
              if (res.ok && readSig) {
                executedReadSignatures.add(readSig);
              }
              if (!res.ok) {
                toolFailed = true;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `read_files_batch: ${res.error ?? 'error'}`,
                  status: 'failed',
                });
              } else {
                hadUnresolvedToolError = false;
                const succeeded = res.succeeded ?? 0;
                const total = res.count ?? parsedBatch.files.length;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'read',
                  verb: 'Batch read',
                  label: `${succeeded}/${total} file(s)`,
                  status: 'ok',
                });
                for (const item of res.results ?? []) {
                  if (item.ok && item.path) {
                    recordToolActionInWorkingState(workingState, {
                      kind: 'read_file',
                      path: item.path,
                      startLine: item.startLine ?? 1,
                      endLine: item.endLine ?? item.startLine ?? 1,
                      totalLines: item.totalLines,
                    });
                  }
                }
                const firstOkPath = (res.results ?? []).find((r) => r.ok && r.path)?.path;
                const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                  toolName: READ_FILES_BATCH_TOOL_NAME,
                  targetPath: firstOkPath,
                  ok: true,
                });
                if (reconciled !== activePlanSteps) {
                  applyPlanStepsUpdate(reconciled);
                }
              }
              toolActivityLabels.push(
                res.ok
                  ? `Batch read ${res.succeeded ?? 0}/${res.count ?? parsedBatch.files.length} file(s)`
                  : `Failed read_files_batch: ${res.error ?? 'error'}`,
              );
            } catch (err) {
              toolFailed = true;
              const msg = err instanceof Error ? err.message : String(err);
              toolJson = JSON.stringify({ status: 'error', error: msg });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `read_files_batch: ${msg}`,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed read_files_batch: ${msg}`);
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (
          tc.function.name === GIT_STATUS_TOOL_NAME ||
          tc.function.name === GIT_DIFF_TOOL_NAME ||
          tc.function.name === GIT_LOG_TOOL_NAME
        ) {
          const gitToolName = tc.function.name;
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          let toolJson = '';
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `${gitToolName}: no folder opened`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed ${gitToolName}: no folder opened`);
          } else {
            try {
              let okResult = false;
              let errorText = '';
              let okLabel = gitToolName;
              if (gitToolName === GIT_STATUS_TOOL_NAME) {
                const args = parseGitStatusArgs(tc.function.arguments);
                const res = await gitProjectStatusApi({
                  rootDir: projectCfg.rootDir,
                  subdir: args.subdir,
                });
                toolJson = JSON.stringify(res);
                okResult = Boolean(res.ok);
                errorText = res.error ?? 'error';
                okLabel = `git status (${res.count ?? 0} changed)`;
              } else if (gitToolName === GIT_DIFF_TOOL_NAME) {
                const args = parseGitDiffArgs(tc.function.arguments);
                const res = await gitProjectDiffApi({
                  rootDir: projectCfg.rootDir,
                  path: args.path,
                  staged: args.staged,
                  maxChars: args.maxChars ?? agentProfile.maxCheckOutputChars,
                });
                toolJson = JSON.stringify(res);
                okResult = Boolean(res.ok);
                errorText = res.error ?? 'error';
                okLabel = res.empty ? 'git diff (clean)' : 'git diff';
              } else {
                const args = parseGitLogArgs(tc.function.arguments);
                const res = await gitProjectLogApi({
                  rootDir: projectCfg.rootDir,
                  path: args.path,
                  limit: args.limit,
                });
                toolJson = JSON.stringify(res);
                okResult = Boolean(res.ok);
                errorText = res.error ?? 'error';
                okLabel = `git log (${res.count ?? 0} commit(s))`;
              }
              if (okResult && readSig) {
                executedReadSignatures.add(readSig);
              }
              if (!okResult) {
                toolFailed = true;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `${gitToolName}: ${errorText}`,
                  status: 'failed',
                });
                toolActivityLabels.push(`Failed ${gitToolName}: ${errorText}`);
              } else {
                hadUnresolvedToolError = false;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'search',
                  verb: 'Inspected',
                  label: okLabel,
                  status: 'ok',
                });
                toolActivityLabels.push(okLabel);
              }
            } catch (err) {
              toolFailed = true;
              const msg = err instanceof Error ? err.message : String(err);
              toolJson = JSON.stringify({ status: 'error', error: msg });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `${gitToolName}: ${msg}`,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed ${gitToolName}: ${msg}`);
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === INSPECT_MEDIA_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedMedia = parseInspectMediaArgs(tc.function.arguments);
          let toolJson = '';
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'inspect_media: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed inspect_media: no folder opened');
          } else if (!parsedMedia.ok) {
            toolFailed = true;
            toolJson = JSON.stringify({ status: 'error', error: parsedMedia.error });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `inspect_media: ${parsedMedia.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed inspect_media: ${parsedMedia.error}`);
          } else {
            try {
              const res = await inspectProjectMediaApi({
                rootDir: projectCfg.rootDir,
                path: parsedMedia.path,
              });
              toolJson = JSON.stringify(res);
              if (res.ok && readSig) {
                executedReadSignatures.add(readSig);
              }
              if (!res.ok) {
                toolFailed = true;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `inspect_media: ${res.error ?? 'error'}`,
                  path: parsedMedia.path,
                  status: 'failed',
                });
                toolActivityLabels.push(`Failed inspect_media: ${res.error ?? 'error'}`);
              } else {
                hadUnresolvedToolError = false;
                const mediaPath = res.path || parsedMedia.path;
                const dimLabel =
                  res.width !== undefined && res.height !== undefined
                    ? ` (${res.width}x${res.height})`
                    : '';
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'read',
                  verb: 'Inspected',
                  label: `${getDisplayBasename(mediaPath)}${dimLabel}`,
                  path: mediaPath,
                  ext: getFileExtMeta(mediaPath)?.tag,
                  status: 'ok',
                });
                toolActivityLabels.push(`Inspected ${mediaPath}${dimLabel}`);
              }
            } catch (err) {
              toolFailed = true;
              const msg = err instanceof Error ? err.message : String(err);
              toolJson = JSON.stringify({ status: 'error', error: msg });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `inspect_media: ${msg}`,
                path: parsedMedia.path,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed inspect_media: ${msg}`);
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === REVERT_PROJECT_CHANGES_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedRevert = parseRevertProjectChangesArgs(tc.function.arguments);
          let toolJson = '';
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'revert_project_changes: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed revert_project_changes: no folder opened');
          } else {
            const targetDesc = parsedRevert.path
              ? `${parsedRevert.path} (${parsedRevert.steps} step(s))`
              : `latest ${parsedRevert.steps} change(s)`;
            updateAssistantMessage((m) => ({
              ...m,
              toolActivity: [...toolActivityLabels, `Waiting for rollback approval: ${targetDesc}`],
              actionEntries: [
                ...actionEntries,
                {
                  id: 'live_pending_action',
                  kind: 'edit',
                  verb: 'Awaiting approval',
                  label: targetDesc,
                  ...(parsedRevert.path ? { path: parsedRevert.path } : {}),
                  status: 'running',
                },
              ],
            }));
            const decision = await requestToolApproval({
              id: tc.id,
              toolName: REVERT_PROJECT_CHANGES_TOOL_NAME,
              kind: 'revert_project_changes',
              summary: 'Confirm reverting recent changes inside your scoped project folder',
              targetLabel: targetDesc,
              detailPreview: `Scoped root: ${projectCfg.rootDir}`,
            });
            if (decision === 'cancel') {
              cancelledDuringApproval = true;
              break;
            }
            if (decision === 'deny') {
              hadDeniedApproval = true;
              toolJson = JSON.stringify({
                status: 'denied',
                message: 'User declined reverting project changes.',
              });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'denied',
                verb: 'Denied rollback',
                label: targetDesc,
                status: 'denied',
              });
              toolActivityLabels.push(`Denied rollback: ${targetDesc}`);
            } else {
              try {
                const res = await revertProjectChangesApi({
                  rootDir: projectCfg.rootDir,
                  steps: parsedRevert.steps,
                  path: parsedRevert.path,
                  approved: true,
                });
                toolJson = JSON.stringify(res);
                if (res.ok) {
                  hadUnresolvedToolError = false;
                  executedReadSignatures.clear();
                  setAgentTreeRefreshSeq((n) => n + 1);
                  const count = res.revertedCount ?? 0;
                  toolActivityLabels.push(`Reverted ${count} project change(s)`);
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'edit',
                    verb: 'Reverted',
                    label: `${count} change(s)`,
                    ...(res.restoredPaths?.[0] ? { path: res.restoredPaths[0] } : {}),
                    status: 'ok',
                  });
                  if (res.deletedPaths && res.deletedPaths.length > 0) {
                    const deletedSet = new Set(res.deletedPaths);
                    setPreviewFile((curr) =>
                      curr?.explorerPath && deletedSet.has(curr.explorerPath) ? null : curr,
                    );
                  }
                  logger.info('files', `Tool revert_project_changes reverted ${count} snapshot(s)`);
                } else {
                  toolFailed = true;
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'error',
                    verb: 'Failed',
                    label: `revert_project_changes: ${res.error ?? 'error'}`,
                    status: 'failed',
                  });
                  toolActivityLabels.push(`Failed revert_project_changes: ${res.error ?? 'error'}`);
                }
              } catch (err) {
                toolFailed = true;
                const msg = err instanceof Error ? err.message : String(err);
                toolJson = JSON.stringify({ status: 'error', error: msg });
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `revert_project_changes: ${msg}`,
                  status: 'failed',
                });
                toolActivityLabels.push(`Failed revert_project_changes: ${msg}`);
              }
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === FILE_OUTLINE_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedOutlineArgs = parseFileOutlineArgs(tc.function.arguments);
          const relPath = parsedOutlineArgs.path;
          let toolJson: string;
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'file_outline: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed file_outline: no folder opened');
          } else if (!relPath) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'file_outline requires a non-empty "path" string.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'file_outline: missing path',
              status: 'failed',
            });
            toolActivityLabels.push('Failed file_outline: missing path');
          } else {
            try {
              const res = await outlineProjectFileApi({
                rootDir: projectCfg.rootDir,
                path: relPath,
                maxSymbols: parsedOutlineArgs.maxSymbols,
              });
              toolJson = JSON.stringify(res);
              if (res.ok && readSig) {
                executedReadSignatures.add(readSig);
              }
              if (!res.ok) {
                toolFailed = true;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `file_outline: ${res.error ?? 'error'}`,
                  status: 'failed',
                });
              } else {
                hadUnresolvedToolError = false;
                const outlinedPath = res.path || relPath;
                const symCount = res.symbols?.length ?? 0;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'read',
                  verb: 'Outlined',
                  label: `${getDisplayBasename(outlinedPath)} (${symCount} ${symCount === 1 ? 'symbol' : 'symbols'})`,
                  path: outlinedPath,
                  ext: getFileExtMeta(outlinedPath)?.tag,
                  status: 'ok',
                });
                recordToolActionInWorkingState(workingState, {
                  kind: 'file_outline',
                  path: outlinedPath,
                  totalLines: res.totalLines,
                  symbols: res.symbols?.map((s) => ({ line: s.line, text: s.text })),
                });
                const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                  toolName: FILE_OUTLINE_TOOL_NAME,
                  targetPath: outlinedPath,
                  ok: true,
                });
                if (reconciled !== activePlanSteps) {
                  applyPlanStepsUpdate(reconciled);
                }
              }
              toolActivityLabels.push(
                res.ok
                  ? `Outlined ${res.path || relPath} (${res.symbols?.length ?? 0} symbols)`
                  : `Failed file_outline: ${res.error ?? 'error'}`,
              );
            } catch (err) {
              toolFailed = true;
              const msg = err instanceof Error ? err.message : String(err);
              toolJson = JSON.stringify({ status: 'error', error: msg });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `file_outline: ${msg}`,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed file_outline: ${msg}`);
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === READ_FILE_LINES_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedReadArgs = parseReadFileLinesArgs(tc.function.arguments);
          const relPath = parsedReadArgs.path;
          let toolJson: string;
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'read_file_lines: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed read_file_lines: no folder opened');
          } else {
            try {
              const res = await readProjectFileLinesApi({
                rootDir: projectCfg.rootDir,
                path: relPath,
                startLine: parsedReadArgs.startLine,
                endLine: parsedReadArgs.endLine,
                maxLines: agentProfile.maxReadLines,
              });
              toolJson = JSON.stringify(res);
              if (res.ok && readSig) {
                executedReadSignatures.add(readSig);
              }
              if (!res.ok) {
                toolFailed = true;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `read_file_lines: ${res.error ?? 'error'}`,
                  status: 'failed',
                });
              } else {
                hadUnresolvedToolError = false;
                const readPath = res.path || relPath;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'read',
                  verb: 'Analyzed',
                  label: getDisplayBasename(readPath),
                  path: readPath,
                  lineRange: `#L${res.startLine}-${res.endLine}`,
                  ext: getFileExtMeta(readPath)?.tag,
                  status: 'ok',
                });
              }
              toolActivityLabels.push(
                res.ok
                  ? `Read ${res.path} L${res.startLine}-${res.endLine}`
                  : `Failed read_file_lines: ${res.error ?? 'error'}`,
              );
              if (res.ok && res.path) {
                recordToolActionInWorkingState(workingState, {
                  kind: 'read_file',
                  path: res.path,
                  startLine: res.startLine ?? parsedReadArgs.startLine,
                  endLine: res.endLine ?? parsedReadArgs.endLine ?? parsedReadArgs.startLine,
                  totalLines: res.totalLines,
                });
                const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                  toolName: READ_FILE_LINES_TOOL_NAME,
                  targetPath: res.path,
                  ok: true,
                });
                if (reconciled !== activePlanSteps) {
                  applyPlanStepsUpdate(reconciled);
                }
              }
            } catch (err) {
              toolFailed = true;
              const msg = err instanceof Error ? err.message : String(err);
              toolJson = JSON.stringify({ status: 'error', error: msg });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `read_file_lines: ${msg}`,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed read_file_lines: ${msg}`);
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === SEARCH_IN_FILES_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedSearchArgs = parseSearchInFilesArgs(tc.function.arguments);
          const query = parsedSearchArgs.query;
          let toolJson: string;
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'search_in_files: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed search_in_files: no folder opened');
          } else {
            try {
              const requestedMatches =
                parsedSearchArgs.maxMatches ?? agentProfile.maxSearchMatches;
              const res = await searchInProjectFilesApi({
                rootDir: projectCfg.rootDir,
                query,
                subdir: parsedSearchArgs.subdir,
                filePattern: parsedSearchArgs.filePattern,
                caseSensitive: parsedSearchArgs.caseSensitive,
                regex: parsedSearchArgs.regex,
                contextLines: parsedSearchArgs.contextLines,
                maxMatches: Math.min(requestedMatches, agentProfile.maxSearchMatches),
              });
              toolJson = JSON.stringify(res);
              if (res.ok && readSig) {
                executedReadSignatures.add(readSig);
              }
              if (!res.ok) {
                toolFailed = true;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `search_in_files: ${res.error ?? 'error'}`,
                  status: 'failed',
                });
              } else {
                hadUnresolvedToolError = false;
                const matchCount = res.matches?.length ?? 0;
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'search',
                  verb: 'Searched',
                  label: `"${safeTruncateChars(query, 36)}" (${matchCount} ${matchCount === 1 ? 'match' : 'matches'})`,
                  status: 'ok',
                });
                recordToolActionInWorkingState(workingState, {
                  kind: 'search',
                  query,
                  matchCount,
                  matchedPaths: Array.from(new Set((res.matches ?? []).map((m) => m.path))).slice(0, 3),
                });
                const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                  toolName: SEARCH_IN_FILES_TOOL_NAME,
                  ok: true,
                });
                if (reconciled !== activePlanSteps) {
                  applyPlanStepsUpdate(reconciled);
                }
              }
              toolActivityLabels.push(
                res.ok
                  ? `Searched project (${res.matches?.length ?? 0} match${(res.matches?.length ?? 0) === 1 ? '' : 'es'})`
                  : `Failed search_in_files: ${res.error ?? 'error'}`,
              );
            } catch (err) {
              toolFailed = true;
              const msg = err instanceof Error ? err.message : String(err);
              toolJson = JSON.stringify({ status: 'error', error: msg });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `search_in_files: ${msg}`,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed search_in_files: ${msg}`);
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === EDIT_PROJECT_FILE_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedEdit = parseEditProjectFileArgs(tc.function.arguments);
          let toolJson = '';
          let editedPath = '';
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'edit_project_file: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed edit_project_file: no folder opened');
          } else if (!parsedEdit.ok) {
            toolFailed = true;
            toolJson = JSON.stringify({ status: 'error', error: parsedEdit.error });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `edit_project_file: ${parsedEdit.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed edit_project_file: ${parsedEdit.error}`);
          } else {
            editedPath = parsedEdit.args.path;
            // Dry-run validate the edit and build a unified diff preview BEFORE prompting the user.
            let previewRes: Awaited<ReturnType<typeof previewProjectDiffApi>> | null = null;
            try {
              previewRes = await previewProjectDiffApi({
                rootDir: projectCfg.rootDir,
                mode: 'edit',
                ...parsedEdit.args,
              });
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              previewRes = { ok: false, error: msg };
            }

            if (!previewRes?.ok) {
              toolFailed = true;
              const errMsg = previewRes?.error || 'Proposed edit could not be applied cleanly.';
              toolJson = JSON.stringify({ status: 'error', path: editedPath, error: errMsg });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `edit_project_file: ${errMsg}`,
                path: editedPath,
                status: 'failed',
              });
              toolActivityLabels.push(`Failed edit_project_file: ${errMsg}`);
            } else {
              const added = previewRes.linesAdded ?? 0;
              const removed = previewRes.linesRemoved ?? 0;
              const changeSummary = `+${added} / -${removed} lines`;
              updateAssistantMessage((m) => ({
                ...m,
                toolActivity: [
                  ...toolActivityLabels,
                  `Waiting for edit confirmation: ${editedPath}`,
                ],
                actionEntries: [
                  ...actionEntries,
                  {
                    id: 'live_pending_action',
                    kind: 'edit',
                    verb: 'Awaiting approval',
                    label: getDisplayBasename(editedPath),
                    path: editedPath,
                    ext: getFileExtMeta(editedPath)?.tag,
                    status: 'running',
                  },
                ],
              }));
              const decision = await requestToolApproval({
                id: tc.id,
                toolName: EDIT_PROJECT_FILE_TOOL_NAME,
                kind: 'edit_project_file',
                summary: 'Confirm surgical edit to your local project file',
                targetLabel: `${editedPath}`,
                changeSummary,
                diffPreview: previewRes.diffPreview,
              });
              if (decision === 'cancel') {
                cancelledDuringApproval = true;
                break;
              }
              if (decision === 'deny') {
                hadDeniedApproval = true;
                toolJson = JSON.stringify({
                  status: 'denied',
                  path: editedPath,
                  message: 'User declined editing this file in the local project folder.',
                });
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'denied',
                  verb: 'Denied edit',
                  label: editedPath,
                  path: editedPath,
                  status: 'denied',
                });
                toolActivityLabels.push(`Denied edit: ${editedPath}`);
              } else {
                try {
                  const res = await editProjectFileApi({
                    rootDir: projectCfg.rootDir,
                    ...parsedEdit.args,
                    approved: true,
                  });
                  if (res.ok) {
                    hadUnresolvedToolError = false;
                    executedReadSignatures.clear();
                    setAgentTreeRefreshSeq((n) => n + 1);
                    const resPath = res.path || editedPath;
                    const resAdded = res.linesAdded ?? added;
                    const resRemoved = res.linesRemoved ?? removed;
                    toolJson = JSON.stringify({
                      ok: true,
                      status: 'ok',
                      path: resPath,
                      action: res.action ?? 'edited',
                      applied_edits: res.appliedEdits ?? 1,
                      lines: res.lines,
                      lines_added: resAdded,
                      lines_removed: resRemoved,
                    });
                    toolActivityLabels.push(
                      `Edited ${resPath} (+${resAdded}/-${resRemoved})`,
                    );
                    pushActionEntry({
                      id: `act_${tc.id}`,
                      kind: 'edit',
                      verb: 'Edited',
                      label: getDisplayBasename(resPath),
                      path: resPath,
                      ext: getFileExtMeta(resPath)?.tag,
                      addedLines: resAdded,
                      removedLines: resRemoved,
                      status: 'ok',
                    });
                    turnFileChanges = upsertMessageFileChange(turnFileChanges, {
                      id: `fc_${tc.id}`,
                      path: resPath,
                      action: 'modified',
                      addedLines: resAdded,
                      removedLines: resRemoved,
                      diffText: previewRes.diffPreview || '',
                    });
                    recordToolActionInWorkingState(workingState, {
                      kind: 'modify_file',
                      path: resPath,
                      action: 'edited',
                      linesAdded: resAdded,
                      linesRemoved: resRemoved,
                    });
                    const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                      toolName: EDIT_PROJECT_FILE_TOOL_NAME,
                      targetPath: resPath,
                      ok: true,
                    });
                    if (reconciled !== activePlanSteps) {
                      applyPlanStepsUpdate(reconciled);
                    }
                    // Live-refresh FilePreviewPanel if this exact project file is open
                    const refreshedContent =
                      typeof res.content === 'string'
                        ? res.content
                        : (
                            await readProjectFileFullApi({
                              rootDir: projectCfg.rootDir,
                              path: resPath,
                            }).catch(() => null)
                          )?.content;
                    if (typeof refreshedContent === 'string') {
                      setPreviewFile((curr) =>
                        curr && curr.explorerPath === resPath
                          ? {
                              ...curr,
                              file: {
                                ...curr.file,
                                content: refreshedContent,
                                updatedAt: Date.now(),
                                isEdited: true,
                              },
                            }
                          : curr,
                      );
                    }
                    logger.info(
                      'files',
                      `Tool edit_project_file edited ${resPath} (+${resAdded}/-${resRemoved})`,
                    );
                  } else {
                    toolFailed = true;
                    toolJson = JSON.stringify(res);
                    pushActionEntry({
                      id: `act_${tc.id}`,
                      kind: 'error',
                      verb: 'Failed',
                      label: `edit_project_file: ${res.error ?? 'error'}`,
                      path: editedPath,
                      status: 'failed',
                    });
                    toolActivityLabels.push(`Failed edit_project_file: ${res.error ?? 'error'}`);
                  }
                } catch (err) {
                  toolFailed = true;
                  const msg = err instanceof Error ? err.message : String(err);
                  toolJson = JSON.stringify({ status: 'error', error: msg });
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'error',
                    verb: 'Failed',
                    label: `edit_project_file: ${msg}`,
                    path: editedPath,
                    status: 'failed',
                  });
                  toolActivityLabels.push(`Failed edit_project_file: ${msg}`);
                }
              }
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) {
              forceFinalTextRound = true;
              toolJson = JSON.stringify({
                status: 'error',
                path: editedPath || undefined,
                error:
                  'Repeated failing edit_project_file call with identical arguments. Re-read the file lines first or explain the blocker to the user.',
              });
            }
          }
          compactCallsForBudget.push({
            ...tc,
            function: {
              name: tc.function.name,
              arguments: JSON.stringify({
                path: editedPath || 'file',
                summary: '[edit payload omitted to fit context budget]',
              }),
            },
          });
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === WRITE_PROJECT_FILE_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedWrite = parseWriteProjectFileArgs(tc.function.arguments);
          let toolJson = '';
          let writtenPath = '';
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'write_project_file: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed write_project_file: no folder opened');
          } else if (!parsedWrite.ok) {
            toolFailed = true;
            toolJson = JSON.stringify({ status: 'error', error: parsedWrite.error });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `write_project_file: ${parsedWrite.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed write_project_file: ${parsedWrite.error}`);
          } else {
            writtenPath = parsedWrite.path;
            // Compute diff / create-vs-overwrite preview before prompting the user
            const previewRes = await previewProjectDiffApi({
              rootDir: projectCfg.rootDir,
              path: parsedWrite.path,
              mode: 'write',
              content: parsedWrite.content,
            }).catch(() => null);
            const changeSummary = previewRes?.ok
              ? previewRes.existed
                ? `Overwrite · +${previewRes.linesAdded ?? 0} / -${previewRes.linesRemoved ?? 0} lines`
                : `New file · ${countLines(parsedWrite.content)} lines`
              : `${countLines(parsedWrite.content)} lines`;
            updateAssistantMessage((m) => ({
              ...m,
              toolActivity: [
                ...toolActivityLabels,
                `Waiting for write confirmation: ${parsedWrite.path}`,
              ],
              actionEntries: [
                ...actionEntries,
                {
                  id: 'live_pending_action',
                  kind: 'write',
                  verb: 'Awaiting approval',
                  label: getDisplayBasename(parsedWrite.path),
                  path: parsedWrite.path,
                  ext: getFileExtMeta(parsedWrite.path)?.tag,
                  status: 'running',
                },
              ],
            }));
            const decision = await requestToolApproval({
              id: tc.id,
              toolName: WRITE_PROJECT_FILE_TOOL_NAME,
              kind: 'write_project_file',
              summary: previewRes?.existed
                ? 'Confirm overwriting file in your scoped local project folder'
                : 'Confirm creating file in your scoped local project folder',
              targetLabel: `${parsedWrite.path} (${countLines(parsedWrite.content)} lines)`,
              changeSummary,
              diffPreview: previewRes?.ok ? previewRes.diffPreview : undefined,
              detailPreview: previewRes?.ok && previewRes.diffPreview
                ? undefined
                : safeTruncateChars(parsedWrite.content, 500),
            });
            if (decision === 'cancel') {
              cancelledDuringApproval = true;
              break;
            }
            if (decision === 'deny') {
              hadDeniedApproval = true;
              toolJson = JSON.stringify({
                status: 'denied',
                path: parsedWrite.path,
                message: 'User declined writing this file to the local project folder.',
              });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'denied',
                verb: 'Denied write',
                label: parsedWrite.path,
                path: parsedWrite.path,
                status: 'denied',
              });
              toolActivityLabels.push(`Denied write: ${parsedWrite.path}`);
            } else {
              try {
                const res = await writeProjectFileApi({
                  rootDir: projectCfg.rootDir,
                  path: parsedWrite.path,
                  content: parsedWrite.content,
                  approved: true,
                });
                toolJson = JSON.stringify(res);
                if (res.ok) {
                  hadUnresolvedToolError = false;
                  executedReadSignatures.clear();
                  setAgentTreeRefreshSeq((n) => n + 1);
                  const resPath = res.path || parsedWrite.path;
                  const syntheticDiff = buildSyntheticCreateDiff(resPath, parsedWrite.content);
                  const writeAdded =
                    previewRes?.ok && previewRes.existed
                      ? previewRes.linesAdded ?? syntheticDiff.addedLines
                      : syntheticDiff.addedLines;
                  const writeRemoved =
                    previewRes?.ok && previewRes.existed ? previewRes.linesRemoved ?? 0 : 0;
                  const writeDiffText =
                    previewRes?.ok && previewRes.diffPreview
                      ? previewRes.diffPreview
                      : syntheticDiff.diffText;
                  const isCreated = res.action === 'created' || !previewRes?.existed;
                  toolActivityLabels.push(`Wrote ${resPath} (${res.action})`);
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'write',
                    verb: isCreated ? 'Created' : 'Wrote',
                    label: getDisplayBasename(resPath),
                    path: resPath,
                    ext: getFileExtMeta(resPath)?.tag,
                    addedLines: writeAdded,
                    removedLines: writeRemoved,
                    status: 'ok',
                  });
                  turnFileChanges = upsertMessageFileChange(turnFileChanges, {
                    id: `fc_${tc.id}`,
                    path: resPath,
                    action: isCreated ? 'created' : 'modified',
                    addedLines: writeAdded,
                    removedLines: writeRemoved,
                    diffText: writeDiffText,
                  });
                  recordToolActionInWorkingState(workingState, {
                    kind: 'modify_file',
                    path: resPath,
                    action: isCreated ? 'created' : 'overwritten',
                    linesAdded: writeAdded,
                    linesRemoved: writeRemoved,
                  });
                  const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                    toolName: WRITE_PROJECT_FILE_TOOL_NAME,
                    targetPath: resPath,
                    ok: true,
                  });
                  if (reconciled !== activePlanSteps) {
                    applyPlanStepsUpdate(reconciled);
                  }
                  setPreviewFile((curr) =>
                    curr && curr.explorerPath === resPath
                      ? {
                          ...curr,
                          file: {
                            ...curr.file,
                            content: parsedWrite.content,
                            updatedAt: Date.now(),
                            isEdited: true,
                          },
                        }
                      : curr,
                  );
                  logger.info('files', `Tool write_project_file ${res.action} ${resPath}`);
                } else {
                  toolFailed = true;
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'error',
                    verb: 'Failed',
                    label: `write_project_file: ${res.error ?? 'error'}`,
                    path: parsedWrite.path,
                    status: 'failed',
                  });
                  toolActivityLabels.push(`Failed write_project_file: ${res.error ?? 'error'}`);
                }
              } catch (err) {
                toolFailed = true;
                const msg = err instanceof Error ? err.message : String(err);
                toolJson = JSON.stringify({ status: 'error', error: msg });
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `write_project_file: ${msg}`,
                  path: parsedWrite.path,
                  status: 'failed',
                });
                toolActivityLabels.push(`Failed write_project_file: ${msg}`);
              }
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push({
            ...tc,
            function: {
              name: tc.function.name,
              arguments: JSON.stringify({
                path: writtenPath || 'file',
                content: '[omitted to fit context budget]',
              }),
            },
          });
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === DELETE_PROJECT_FILE_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedDelete = parseDeleteProjectFileArgs(tc.function.arguments);
          let toolJson = '';
          let deletedPath = '';
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'delete_project_file: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed delete_project_file: no folder opened');
          } else if (!parsedDelete.ok) {
            toolFailed = true;
            toolJson = JSON.stringify({ status: 'error', error: parsedDelete.error });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `delete_project_file: ${parsedDelete.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed delete_project_file: ${parsedDelete.error}`);
          } else {
            deletedPath = parsedDelete.path;
            updateAssistantMessage((m) => ({
              ...m,
              toolActivity: [
                ...toolActivityLabels,
                `Waiting for delete confirmation: ${deletedPath}`,
              ],
              actionEntries: [
                ...actionEntries,
                {
                  id: 'live_pending_action',
                  kind: 'write',
                  verb: 'Awaiting approval',
                  label: getDisplayBasename(deletedPath),
                  path: deletedPath,
                  ext: getFileExtMeta(deletedPath)?.tag,
                  status: 'running',
                },
              ],
            }));
            const decision = await requestToolApproval({
              id: tc.id,
              toolName: DELETE_PROJECT_FILE_TOOL_NAME,
              kind: 'delete_project_file',
              summary: 'Confirm deleting file inside your scoped local project folder',
              targetLabel: deletedPath,
              detailPreview: `Scoped root: ${projectCfg.rootDir}`,
            });
            if (decision === 'cancel') {
              cancelledDuringApproval = true;
              break;
            }
            if (decision === 'deny') {
              hadDeniedApproval = true;
              toolJson = JSON.stringify({
                status: 'denied',
                path: deletedPath,
                message: 'User declined deleting this file from the local project folder.',
              });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'denied',
                verb: 'Denied delete',
                label: deletedPath,
                path: deletedPath,
                status: 'denied',
              });
              toolActivityLabels.push(`Denied delete: ${deletedPath}`);
            } else {
              try {
                const res = await deleteProjectFileApi({
                  rootDir: projectCfg.rootDir,
                  path: deletedPath,
                  approved: true,
                });
                toolJson = JSON.stringify(res);
                if (res.ok) {
                  hadUnresolvedToolError = false;
                  executedReadSignatures.clear();
                  setAgentTreeRefreshSeq((n) => n + 1);
                  const resPath = res.path || deletedPath;
                  if (isolatedWorkerSink) {
                    isolatedWorkerSink.deletedPaths.push(resPath);
                  }
                  toolActivityLabels.push(`Deleted ${resPath}`);
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'write',
                    verb: 'Deleted',
                    label: getDisplayBasename(resPath),
                    path: resPath,
                    ext: getFileExtMeta(resPath)?.tag,
                    status: 'ok',
                  });
                  setPreviewFile((curr) =>
                    curr && curr.explorerPath === resPath ? null : curr,
                  );
                  const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                    toolName: DELETE_PROJECT_FILE_TOOL_NAME,
                    targetPath: resPath,
                    ok: true,
                  });
                  if (reconciled !== activePlanSteps) {
                    applyPlanStepsUpdate(reconciled);
                  }
                  logger.info('files', `Tool delete_project_file deleted ${resPath}`);
                } else {
                  toolFailed = true;
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'error',
                    verb: 'Failed',
                    label: `delete_project_file: ${res.error ?? 'error'}`,
                    path: deletedPath,
                    status: 'failed',
                  });
                  toolActivityLabels.push(`Failed delete_project_file: ${res.error ?? 'error'}`);
                }
              } catch (err) {
                toolFailed = true;
                const msg = err instanceof Error ? err.message : String(err);
                toolJson = JSON.stringify({ status: 'error', error: msg });
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `delete_project_file: ${msg}`,
                  path: deletedPath,
                  status: 'failed',
                });
                toolActivityLabels.push(`Failed delete_project_file: ${msg}`);
              }
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === CREATE_DIRECTORY_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedDir = parseCreateDirectoryArgs(tc.function.arguments);
          let toolJson = '';
          let dirPath = '';
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'create_directory: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed create_directory: no folder opened');
          } else if (!parsedDir.ok) {
            toolFailed = true;
            toolJson = JSON.stringify({ status: 'error', error: parsedDir.error });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `create_directory: ${parsedDir.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed create_directory: ${parsedDir.error}`);
          } else {
            dirPath = parsedDir.path;
            const moveCount = parsedDir.moveFiles.length;
            const movePreview =
              moveCount > 0
                ? `Files to move into ${dirPath}:\n${parsedDir.moveFiles
                    .map((m) => (typeof m === 'string' ? `- ${m}` : `- ${m.source} -> ${m.destination ?? ''}`))
                    .join('\n')}`
                : `Scoped root: ${projectCfg.rootDir}`;
            updateAssistantMessage((m) => ({
              ...m,
              toolActivity: [
                ...toolActivityLabels,
                `Waiting for directory confirmation: ${dirPath}`,
              ],
              actionEntries: [
                ...actionEntries,
                {
                  id: 'live_pending_action',
                  kind: 'write',
                  verb: 'Awaiting approval',
                  label: dirPath,
                  path: dirPath,
                  status: 'running',
                },
              ],
            }));
            const decision = await requestToolApproval({
              id: tc.id,
              toolName: CREATE_DIRECTORY_TOOL_NAME,
              kind: 'create_directory',
              summary:
                moveCount > 0
                  ? `Confirm creating directory and moving ${moveCount} file(s)`
                  : 'Confirm creating directory in your scoped local project folder',
              targetLabel: dirPath,
              ...(moveCount > 0 ? { changeSummary: `Move ${moveCount} file(s)` } : {}),
              detailPreview: movePreview,
            });
            if (decision === 'cancel') {
              cancelledDuringApproval = true;
              break;
            }
            if (decision === 'deny') {
              hadDeniedApproval = true;
              toolJson = JSON.stringify({
                status: 'denied',
                path: dirPath,
                message: 'User declined creating this directory in the local project folder.',
              });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'denied',
                verb: 'Denied dir',
                label: dirPath,
                path: dirPath,
                status: 'denied',
              });
              toolActivityLabels.push(`Denied directory: ${dirPath}`);
            } else {
              try {
                const res = await createProjectDirectoryApi({
                  rootDir: projectCfg.rootDir,
                  path: parsedDir.path,
                  moveFiles: parsedDir.moveFiles,
                  overwrite: parsedDir.overwrite,
                  approved: true,
                });
                toolJson = JSON.stringify(res);
                if (res.ok) {
                  hadUnresolvedToolError = false;
                  executedReadSignatures.clear();
                  setAgentTreeRefreshSeq((n) => n + 1);
                  const resPath = res.path || dirPath;
                  const movedList = res.moved ?? [];
                  const movedSuffix =
                    movedList.length > 0 ? ` (+moved ${movedList.length})` : '';
                  toolActivityLabels.push(
                    `${res.existed ? 'Verified dir' : 'Created dir'} ${resPath}${movedSuffix}`,
                  );
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'write',
                    verb: res.existed ? 'Directory ready' : 'Created dir',
                    label: `${resPath}${movedSuffix}`,
                    path: resPath,
                    status: 'ok',
                  });
                  if (movedList.length > 0) {
                    setPreviewFile((curr) => {
                      if (!curr?.explorerPath) return curr;
                      const hit = movedList.find((m) => m.from === curr.explorerPath);
                      return hit
                        ? {
                            ...curr,
                            explorerPath: hit.to,
                            file: { ...curr.file, filename: hit.to },
                          }
                        : curr;
                    });
                  }
                  const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                    toolName: CREATE_DIRECTORY_TOOL_NAME,
                    targetPath: resPath,
                    ok: true,
                  });
                  if (reconciled !== activePlanSteps) {
                    applyPlanStepsUpdate(reconciled);
                  }
                  logger.info(
                    'files',
                    `Tool create_directory ${res.action} ${resPath}${movedSuffix}`,
                  );
                } else {
                  toolFailed = true;
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'error',
                    verb: 'Failed',
                    label: `create_directory: ${res.error ?? 'error'}`,
                    path: dirPath,
                    status: 'failed',
                  });
                  toolActivityLabels.push(`Failed create_directory: ${res.error ?? 'error'}`);
                }
              } catch (err) {
                toolFailed = true;
                const msg = err instanceof Error ? err.message : String(err);
                toolJson = JSON.stringify({ status: 'error', error: msg });
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `create_directory: ${msg}`,
                  path: dirPath,
                  status: 'failed',
                });
                toolActivityLabels.push(`Failed create_directory: ${msg}`);
              }
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === MOVE_PROJECT_FILE_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedMove = parseMoveProjectFileArgs(tc.function.arguments);
          let toolJson = '';
          let moveLabel = '';
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'move_project_file: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed move_project_file: no folder opened');
          } else if (!parsedMove.ok) {
            toolFailed = true;
            toolJson = JSON.stringify({ status: 'error', error: parsedMove.error });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `move_project_file: ${parsedMove.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed move_project_file: ${parsedMove.error}`);
          } else {
            moveLabel = `${parsedMove.source} -> ${parsedMove.destination}`;
            updateAssistantMessage((m) => ({
              ...m,
              toolActivity: [
                ...toolActivityLabels,
                `Waiting for move confirmation: ${moveLabel}`,
              ],
              actionEntries: [
                ...actionEntries,
                {
                  id: 'live_pending_action',
                  kind: 'edit',
                  verb: 'Awaiting approval',
                  label: moveLabel,
                  path: parsedMove.destination,
                  status: 'running',
                },
              ],
            }));
            const decision = await requestToolApproval({
              id: tc.id,
              toolName: MOVE_PROJECT_FILE_TOOL_NAME,
              kind: 'move_project_file',
              summary: 'Confirm moving file inside your scoped local project folder',
              targetLabel: moveLabel,
              detailPreview: `Scoped root: ${projectCfg.rootDir}`,
            });
            if (decision === 'cancel') {
              cancelledDuringApproval = true;
              break;
            }
            if (decision === 'deny') {
              hadDeniedApproval = true;
              toolJson = JSON.stringify({
                status: 'denied',
                source: parsedMove.source,
                destination: parsedMove.destination,
                message: 'User declined moving this file in the local project folder.',
              });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'denied',
                verb: 'Denied move',
                label: moveLabel,
                status: 'denied',
              });
              toolActivityLabels.push(`Denied move: ${moveLabel}`);
            } else {
              try {
                const res = await moveProjectFileApi({
                  rootDir: projectCfg.rootDir,
                  source: parsedMove.source,
                  destination: parsedMove.destination,
                  overwrite: parsedMove.overwrite,
                  approved: true,
                });
                toolJson = JSON.stringify(res);
                if (res.ok) {
                  hadUnresolvedToolError = false;
                  executedReadSignatures.clear();
                  setAgentTreeRefreshSeq((n) => n + 1);
                  const finalSrc = res.source || parsedMove.source;
                  const finalDest = res.destination || parsedMove.destination;
                  toolActivityLabels.push(`Moved ${finalSrc} -> ${finalDest}`);
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'edit',
                    verb: 'Moved',
                    label: `${finalSrc} -> ${finalDest}`,
                    path: finalDest,
                    ext: getFileExtMeta(finalDest)?.tag,
                    status: 'ok',
                  });
                  setPreviewFile((curr) =>
                    curr && curr.explorerPath === finalSrc
                      ? {
                          ...curr,
                          explorerPath: finalDest,
                          file: { ...curr.file, filename: finalDest },
                        }
                      : curr,
                  );
                  const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                    toolName: MOVE_PROJECT_FILE_TOOL_NAME,
                    targetPath: finalDest,
                    ok: true,
                  });
                  if (reconciled !== activePlanSteps) {
                    applyPlanStepsUpdate(reconciled);
                  }
                  logger.info('files', `Tool move_project_file moved ${finalSrc} -> ${finalDest}`);
                } else {
                  toolFailed = true;
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'error',
                    verb: 'Failed',
                    label: `move_project_file: ${res.error ?? 'error'}`,
                    status: 'failed',
                  });
                  toolActivityLabels.push(`Failed move_project_file: ${res.error ?? 'error'}`);
                }
              } catch (err) {
                toolFailed = true;
                const msg = err instanceof Error ? err.message : String(err);
                toolJson = JSON.stringify({ status: 'error', error: msg });
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `move_project_file: ${msg}`,
                  status: 'failed',
                });
                toolActivityLabels.push(`Failed move_project_file: ${msg}`);
              }
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === DELETE_DIRECTORY_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedDelDir = parseDeleteDirectoryArgs(tc.function.arguments);
          let toolJson = '';
          let delDirPath = '';
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'delete_directory: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed delete_directory: no folder opened');
          } else if (!parsedDelDir.ok) {
            toolFailed = true;
            toolJson = JSON.stringify({ status: 'error', error: parsedDelDir.error });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `delete_directory: ${parsedDelDir.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed delete_directory: ${parsedDelDir.error}`);
          } else {
            delDirPath = parsedDelDir.path;
            updateAssistantMessage((m) => ({
              ...m,
              toolActivity: [
                ...toolActivityLabels,
                `Waiting for directory delete confirmation: ${delDirPath}`,
              ],
              actionEntries: [
                ...actionEntries,
                {
                  id: 'live_pending_action',
                  kind: 'write',
                  verb: 'Awaiting approval',
                  label: delDirPath,
                  path: delDirPath,
                  status: 'running',
                },
              ],
            }));
            const decision = await requestToolApproval({
              id: tc.id,
              toolName: DELETE_DIRECTORY_TOOL_NAME,
              kind: 'delete_directory',
              summary: parsedDelDir.recursive
                ? 'Confirm recursively deleting directory inside your scoped local project folder'
                : 'Confirm deleting directory inside your scoped local project folder',
              targetLabel: delDirPath,
              detailPreview: `Scoped root: ${projectCfg.rootDir}${parsedDelDir.recursive ? ' (recursive: true)' : ''}`,
            });
            if (decision === 'cancel') {
              cancelledDuringApproval = true;
              break;
            }
            if (decision === 'deny') {
              hadDeniedApproval = true;
              toolJson = JSON.stringify({
                status: 'denied',
                path: delDirPath,
                message: 'User declined deleting this directory from the local project folder.',
              });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'denied',
                verb: 'Denied delete',
                label: delDirPath,
                path: delDirPath,
                status: 'denied',
              });
              toolActivityLabels.push(`Denied delete directory: ${delDirPath}`);
            } else {
              try {
                const res = await deleteProjectDirectoryApi({
                  rootDir: projectCfg.rootDir,
                  path: delDirPath,
                  recursive: parsedDelDir.recursive,
                  approved: true,
                });
                toolJson = JSON.stringify(res);
                if (res.ok) {
                  hadUnresolvedToolError = false;
                  executedReadSignatures.clear();
                  setAgentTreeRefreshSeq((n) => n + 1);
                  const resPath = res.path || delDirPath;
                  toolActivityLabels.push(`Deleted dir ${resPath}`);
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'write',
                    verb: 'Deleted dir',
                    label: resPath,
                    path: resPath,
                    status: 'ok',
                  });
                  setPreviewFile((curr) =>
                    curr?.explorerPath &&
                    (curr.explorerPath === resPath || curr.explorerPath.startsWith(`${resPath}/`))
                      ? null
                      : curr,
                  );
                  const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                    toolName: DELETE_DIRECTORY_TOOL_NAME,
                    targetPath: resPath,
                    ok: true,
                  });
                  if (reconciled !== activePlanSteps) {
                    applyPlanStepsUpdate(reconciled);
                  }
                  logger.info('files', `Tool delete_directory deleted ${resPath}`);
                } else {
                  toolFailed = true;
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'error',
                    verb: 'Failed',
                    label: `delete_directory: ${res.error ?? 'error'}`,
                    path: delDirPath,
                    status: 'failed',
                  });
                  toolActivityLabels.push(`Failed delete_directory: ${res.error ?? 'error'}`);
                }
              } catch (err) {
                toolFailed = true;
                const msg = err instanceof Error ? err.message : String(err);
                toolJson = JSON.stringify({ status: 'error', error: msg });
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `delete_directory: ${msg}`,
                  path: delDirPath,
                  status: 'failed',
                });
                toolActivityLabels.push(`Failed delete_directory: ${msg}`);
              }
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === COPY_PROJECT_FILE_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const folderToolsActive =
            Boolean(projectCfg?.rootDir?.trim()) &&
            (sessionKind === 'agent' || Boolean(projectCfg?.enabled));
          const parsedCopy = parseCopyProjectFileArgs(tc.function.arguments);
          let toolJson = '';
          let copyLabel = '';
          let toolFailed = false;
          if (!folderToolsActive || !projectCfg) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Scoped local project folder tools are not enabled or no folder is opened.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'copy_project_file: no folder opened',
              status: 'failed',
            });
            toolActivityLabels.push('Failed copy_project_file: no folder opened');
          } else if (!parsedCopy.ok) {
            toolFailed = true;
            toolJson = JSON.stringify({ status: 'error', error: parsedCopy.error });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `copy_project_file: ${parsedCopy.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed copy_project_file: ${parsedCopy.error}`);
          } else {
            copyLabel = `${parsedCopy.source} -> ${parsedCopy.destination}`;
            updateAssistantMessage((m) => ({
              ...m,
              toolActivity: [
                ...toolActivityLabels,
                `Waiting for copy confirmation: ${copyLabel}`,
              ],
              actionEntries: [
                ...actionEntries,
                {
                  id: 'live_pending_action',
                  kind: 'write',
                  verb: 'Awaiting approval',
                  label: copyLabel,
                  path: parsedCopy.destination,
                  status: 'running',
                },
              ],
            }));
            const decision = await requestToolApproval({
              id: tc.id,
              toolName: COPY_PROJECT_FILE_TOOL_NAME,
              kind: 'copy_project_file',
              summary: 'Confirm copying file inside your scoped local project folder',
              targetLabel: copyLabel,
              detailPreview: `Scoped root: ${projectCfg.rootDir}`,
            });
            if (decision === 'cancel') {
              cancelledDuringApproval = true;
              break;
            }
            if (decision === 'deny') {
              hadDeniedApproval = true;
              toolJson = JSON.stringify({
                status: 'denied',
                source: parsedCopy.source,
                destination: parsedCopy.destination,
                message: 'User declined copying this file in the local project folder.',
              });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'denied',
                verb: 'Denied copy',
                label: copyLabel,
                status: 'denied',
              });
              toolActivityLabels.push(`Denied copy: ${copyLabel}`);
            } else {
              try {
                const res = await copyProjectFileApi({
                  rootDir: projectCfg.rootDir,
                  source: parsedCopy.source,
                  destination: parsedCopy.destination,
                  overwrite: parsedCopy.overwrite,
                  approved: true,
                });
                toolJson = JSON.stringify(res);
                if (res.ok) {
                  hadUnresolvedToolError = false;
                  executedReadSignatures.clear();
                  setAgentTreeRefreshSeq((n) => n + 1);
                  const finalSrc = res.source || parsedCopy.source;
                  const finalDest = res.destination || parsedCopy.destination;
                  toolActivityLabels.push(`Copied ${finalSrc} -> ${finalDest}`);
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'write',
                    verb: 'Copied',
                    label: `${finalSrc} -> ${finalDest}`,
                    path: finalDest,
                    ext: getFileExtMeta(finalDest)?.tag,
                    status: 'ok',
                  });
                  const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                    toolName: COPY_PROJECT_FILE_TOOL_NAME,
                    targetPath: finalDest,
                    ok: true,
                  });
                  if (reconciled !== activePlanSteps) {
                    applyPlanStepsUpdate(reconciled);
                  }
                  logger.info('files', `Tool copy_project_file copied ${finalSrc} -> ${finalDest}`);
                } else {
                  toolFailed = true;
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'error',
                    verb: 'Failed',
                    label: `copy_project_file: ${res.error ?? 'error'}`,
                    status: 'failed',
                  });
                  toolActivityLabels.push(`Failed copy_project_file: ${res.error ?? 'error'}`);
                }
              } catch (err) {
                toolFailed = true;
                const msg = err instanceof Error ? err.message : String(err);
                toolJson = JSON.stringify({ status: 'error', error: msg });
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `copy_project_file: ${msg}`,
                  status: 'failed',
                });
                toolActivityLabels.push(`Failed copy_project_file: ${msg}`);
              }
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === RUN_CHECK_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const runCheckAllowed = sessionKind === 'agent' || Boolean(projectCfg?.runCheckEnabled);
          const parsedCheck = parseRunCheckArgs(tc.function.arguments);
          let toolJson = '';
          let toolFailed = false;
          if (!runCheckAllowed) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Command / Test Runner (run_check) is disabled in Settings.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'run_check: runner disabled in Settings',
              status: 'failed',
            });
            toolActivityLabels.push('Failed run_check: runner disabled in Settings');
          } else if (!parsedCheck.ok) {
            toolFailed = true;
            toolJson = JSON.stringify({ status: 'error', error: parsedCheck.error });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `run_check: ${parsedCheck.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed run_check: ${parsedCheck.error}`);
          } else {
            const targetRoot =
              projectCfg?.rootDir?.trim() &&
              (sessionKind === 'agent' || projectCfg.enabled)
                ? projectCfg.rootDir.trim()
                : '';
            const cwdDisplay = targetRoot ? getDisplayBasename(targetRoot) : 'sandbox';
            const sessionFiles = targetRoot
              ? []
              : [
                  ...sessionAttachedFiles.map((f) => ({ filename: f.name, content: f.content })),
                  ...getSessionGeneratedFiles().map((g) => ({
                    filename: g.filename,
                    content: g.content,
                  })),
                ];
            updateAssistantMessage((m) => ({
              ...m,
              toolActivity: [
                ...toolActivityLabels,
                `Waiting for approval: ${safeTruncateChars(parsedCheck.command, 44)}`,
              ],
              actionEntries: [
                ...actionEntries,
                {
                  id: 'live_pending_action',
                  kind: 'command',
                  verb: 'Awaiting approval',
                  label: parsedCheck.command,
                  command: parsedCheck.command,
                  cwd: cwdDisplay,
                  status: 'running',
                },
              ],
            }));
            const decision = await requestToolApproval({
              id: tc.id,
              toolName: RUN_CHECK_TOOL_NAME,
              kind: 'run_check',
              summary: 'Allow LowCon to run this local check/test command?',
              targetLabel: parsedCheck.command,
              detailPreview: targetRoot
                ? `Working directory: ${targetRoot}`
                : `Working directory: Ephemeral sandbox with ${sessionFiles.length} session file(s)`,
            });
            if (decision === 'cancel') {
              cancelledDuringApproval = true;
              break;
            }
            if (decision === 'deny') {
              hadDeniedApproval = true;
              toolJson = JSON.stringify({
                status: 'denied',
                command: parsedCheck.command,
                message: 'User declined executing this check command.',
              });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'denied',
                verb: 'Denied command',
                label: parsedCheck.command,
                status: 'denied',
              });
              toolActivityLabels.push(`Denied check: ${safeTruncateChars(parsedCheck.command, 36)}`);
            } else {
              updateAssistantMessage((m) => ({
                ...m,
                toolActivity: [
                  ...toolActivityLabels,
                  `Running check: ${safeTruncateChars(parsedCheck.command, 40)}`,
                ],
                actionEntries: [
                  ...actionEntries,
                  {
                    id: 'live_pending_action',
                    kind: 'command',
                    verb: 'Running',
                    label: parsedCheck.command,
                    command: parsedCheck.command,
                    cwd: cwdDisplay,
                    status: 'running',
                  },
                ],
              }));
              const checkAbortController = new AbortController();
              activeRunCheckAbortRef.current = checkAbortController;
              try {
                const res = await runProjectCheckApi(
                  {
                    command: parsedCheck.command,
                    rootDir: targetRoot,
                    sessionFiles,
                    approved: true,
                    timeoutMs: parsedCheck.timeoutMs,
                    maxReturnChars: agentProfile.maxCheckOutputChars,
                  },
                  checkAbortController.signal,
                );
                if (checkAbortController.signal.aborted || res.cancelled) {
                  cancelledDuringApproval = true;
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'command',
                    verb: 'Stopped',
                    label: parsedCheck.command,
                    command: parsedCheck.command,
                    cwd: cwdDisplay,
                    output: res.stdout || res.stderr || 'Command stopped by user.',
                    exitCode: 130,
                    status: 'denied',
                  });
                  toolActivityLabels.push(`Stopped check: ${safeTruncateChars(parsedCheck.command, 36)}`);
                  break;
                }
                if (!res.ok) {
                  toolFailed = true;
                  toolJson = JSON.stringify(res);
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'error',
                    verb: 'Failed',
                    label: `run_check: ${res.error ?? 'error'}`,
                    status: 'failed',
                  });
                  toolActivityLabels.push(`Failed run_check: ${res.error ?? 'error'}`);
                } else {
                  if (res.passed) {
                    hadUnresolvedToolError = false;
                  } else if (res.timedOut) {
                    toolFailed = true;
                  }
                  executedReadSignatures.clear();
                  const combinedOutput = [
                    res.stdout?.trim(),
                    res.stderr?.trim(),
                    res.hint?.trim() ? `[LowCon note] ${res.hint.trim()}` : '',
                  ]
                    .filter(Boolean)
                    .join('\n');
                  toolJson = JSON.stringify({
                    status: res.passed ? 'passed' : res.timedOut ? 'timed_out' : 'failed',
                    command: parsedCheck.command,
                    passed: res.passed,
                    exit_code: res.exitCode,
                    timed_out: res.timedOut,
                    ...(res.serverProbe ? { server_probe: true } : {}),
                    stdout: res.stdout,
                    stderr: res.stderr,
                    truncated: res.truncated,
                    ...(res.hint ? { hint: res.hint } : {}),
                  });
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'command',
                    verb: res.serverProbe
                      ? 'Probed server'
                      : res.timedOut
                        ? 'Timed out'
                        : 'Ran',
                    label: parsedCheck.command,
                    command: parsedCheck.command,
                    cwd: cwdDisplay,
                    output: combinedOutput,
                    exitCode: res.exitCode ?? (res.passed ? 0 : 1),
                    status: res.passed ? 'ok' : 'failed',
                  });
                  toolActivityLabels.push(
                    res.serverProbe
                      ? `Server probe passed: ${safeTruncateChars(parsedCheck.command, 32)}`
                      : res.passed
                        ? `Check passed (exit 0): ${safeTruncateChars(parsedCheck.command, 32)}`
                        : res.timedOut
                          ? `Check timed out: ${safeTruncateChars(parsedCheck.command, 32)}`
                          : `Check failed (exit ${res.exitCode}): ${safeTruncateChars(parsedCheck.command, 32)}`,
                  );
                  recordToolActionInWorkingState(workingState, {
                    kind: 'run_check',
                    command: parsedCheck.command,
                    passed: Boolean(res.passed),
                    exitCode: res.exitCode,
                    timedOut: res.timedOut,
                    serverProbe: res.serverProbe,
                    summary: res.hint || res.stderr?.split('\n').pop() || res.stdout?.split('\n').pop(),
                  });
                  const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                    toolName: RUN_CHECK_TOOL_NAME,
                    ok: Boolean(res.passed),
                  });
                  if (reconciled !== activePlanSteps) {
                    applyPlanStepsUpdate(reconciled);
                  }
                }
              } catch (err) {
                const isAbortErr =
                  checkAbortController.signal.aborted ||
                  (err instanceof Error && err.name === 'AbortError');
                if (isAbortErr) {
                  cancelledDuringApproval = true;
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'command',
                    verb: 'Stopped',
                    label: parsedCheck.command,
                    command: parsedCheck.command,
                    cwd: cwdDisplay,
                    output: 'Command stopped by user.',
                    exitCode: 130,
                    status: 'denied',
                  });
                  toolActivityLabels.push(`Stopped check: ${safeTruncateChars(parsedCheck.command, 36)}`);
                  break;
                }
                toolFailed = true;
                const msg = err instanceof Error ? err.message : String(err);
                toolJson = JSON.stringify({ status: 'error', error: msg });
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `run_check: ${msg}`,
                  status: 'failed',
                });
                toolActivityLabels.push(`Failed run_check: ${msg}`);
              } finally {
                if (activeRunCheckAbortRef.current === checkAbortController) {
                  activeRunCheckAbortRef.current = null;
                }
              }
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === PREVIEW_WEBAPP_TOOL_NAME) {
          const projectCfg = workspaceRef.current.settings.projectTools;
          const previewAllowed =
            sessionKind === 'agent' ||
            Boolean(projectCfg?.runCheckEnabled) ||
            Boolean(projectCfg?.enabled && projectCfg?.rootDir?.trim());
          const parsedPreview = parsePreviewWebAppArgs(tc.function.arguments);
          let toolJson = '';
          let toolFailed = false;
          if (!previewAllowed) {
            toolFailed = true;
            toolJson = JSON.stringify({
              status: 'error',
              error: 'Localhost Web App Preview is disabled in Settings.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: 'preview_webapp: disabled in Settings',
              status: 'failed',
            });
            toolActivityLabels.push('Failed preview_webapp: disabled in Settings');
          } else if (!parsedPreview.ok) {
            toolFailed = true;
            toolJson = JSON.stringify({ status: 'error', error: parsedPreview.error });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'error',
              verb: 'Failed',
              label: `preview_webapp: ${parsedPreview.error}`,
              status: 'failed',
            });
            toolActivityLabels.push(`Failed preview_webapp: ${parsedPreview.error}`);
          } else {
            const targetRoot =
              projectCfg?.rootDir?.trim() &&
              (sessionKind === 'agent' || projectCfg.enabled)
                ? projectCfg.rootDir.trim()
                : '';
            const sessionFiles = targetRoot
              ? []
              : [
                  ...sessionAttachedFiles.map((f) => ({ filename: f.name, content: f.content })),
                  ...getSessionGeneratedFiles().map((g) => ({
                    filename: g.filename,
                    content: g.content,
                  })),
                ];
            const actionLabel = parsedPreview.command || 'Static localhost server';
            updateAssistantMessage((m) => ({
              ...m,
              toolActivity: [
                ...toolActivityLabels,
                `Waiting for approval: ${safeTruncateChars(actionLabel, 44)}`,
              ],
              actionEntries: [
                ...actionEntries,
                {
                  id: 'live_pending_action',
                  kind: 'webapp',
                  verb: 'Awaiting approval',
                  label: actionLabel,
                  command: parsedPreview.command || undefined,
                  status: 'running',
                },
              ],
            }));
            const decision = await requestToolApproval({
              id: tc.id,
              toolName: PREVIEW_WEBAPP_TOOL_NAME,
              kind: 'preview_webapp',
              summary: parsedPreview.command
                ? 'Allow LowCon to start this localhost web app server?'
                : 'Allow LowCon to serve static project files on localhost?',
              targetLabel: parsedPreview.command || `${targetRoot || 'Session files'} (${parsedPreview.entryPath})`,
              detailPreview: targetRoot
                ? `Working directory: ${targetRoot}\nEntry path: ${parsedPreview.entryPath}`
                : `Working directory: Ephemeral sandbox with ${sessionFiles.length} session file(s)\nEntry path: ${parsedPreview.entryPath}`,
            });
            if (decision === 'cancel') {
              cancelledDuringApproval = true;
              break;
            }
            if (decision === 'deny') {
              hadDeniedApproval = true;
              toolJson = JSON.stringify({
                status: 'denied',
                command: parsedPreview.command,
                message: 'User declined launching the localhost web app preview.',
              });
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'denied',
                verb: 'Denied preview',
                label: actionLabel,
                status: 'denied',
              });
              toolActivityLabels.push(`Denied preview: ${safeTruncateChars(actionLabel, 36)}`);
            } else {
              updateAssistantMessage((m) => ({
                ...m,
                toolActivity: [
                  ...toolActivityLabels,
                  `Starting preview: ${safeTruncateChars(actionLabel, 40)}`,
                ],
                actionEntries: [
                  ...actionEntries,
                  {
                    id: 'live_pending_action',
                    kind: 'webapp',
                    verb: 'Launching',
                    label: parsedPreview.title || actionLabel,
                    command: parsedPreview.command || undefined,
                    status: 'running',
                  },
                ],
              }));
              const checkAbortController = new AbortController();
              activeRunCheckAbortRef.current = checkAbortController;
              try {
                const res = await startWebAppPreviewApi(
                  {
                    command: parsedPreview.command,
                    rootDir: targetRoot,
                    sessionFiles,
                    port: parsedPreview.port,
                    entryPath: parsedPreview.entryPath,
                    title: parsedPreview.title,
                    approved: true,
                  },
                  checkAbortController.signal,
                );
                if (checkAbortController.signal.aborted) {
                  cancelledDuringApproval = true;
                  break;
                }
                if (!res.ok || !res.app) {
                  toolFailed = true;
                  toolJson = JSON.stringify({
                    status: 'error',
                    error: res.error ?? 'Failed to start web app server.',
                    ...(res.exitCode !== undefined ? { exit_code: res.exitCode } : {}),
                    ...(res.stdout ? { stdout: res.stdout } : {}),
                    ...(res.stderr ? { stderr: res.stderr } : {}),
                  });
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'error',
                    verb: 'Failed',
                    label: `preview_webapp: ${res.error ?? 'startup failed'}`,
                    status: 'failed',
                  });
                  toolActivityLabels.push(`Failed preview_webapp: ${res.error ?? 'startup failed'}`);
                } else {
                  hadUnresolvedToolError = false;
                  executedReadSignatures.clear();
                  const launchedApp: LiveWebAppSession = {
                    ...res.app,
                    sessionId: targetSessionId,
                  };
                  openWebAppInSidebarRef.current(launchedApp, parsedPreview.open);
                  let runtimeEntries: WebAppConsoleEntry[] = launchedApp.consoleEntries ?? [];
                  if (parsedPreview.open) {
                    // Brief pause after mounting iframe so startup JS/WebGL errors can report back
                    await new Promise<void>((resolve) => {
                      const timer = setTimeout(resolve, 900);
                      const onAbort = () => {
                        clearTimeout(timer);
                        resolve();
                      };
                      if (checkAbortController.signal.aborted) {
                        clearTimeout(timer);
                        resolve();
                        return;
                      }
                      checkAbortController.signal.addEventListener('abort', onAbort, { once: true });
                    });
                    if (!checkAbortController.signal.aborted) {
                      const statusRes = await getWebAppPreviewStatusApi(launchedApp.id).catch(
                        () => null,
                      );
                      const fromServer = statusRes?.ok ? statusRes.app?.consoleEntries ?? [] : [];
                      const fromLive =
                        liveWebAppsRef.current.find((w) => w.id === launchedApp.id)
                          ?.consoleEntries ?? [];
                      runtimeEntries = mergeWebAppConsoleEntries(
                        mergeWebAppConsoleEntries(runtimeEntries, fromServer),
                        fromLive,
                      );
                    }
                  }
                  const runtimeErrorMsgs = runtimeEntries
                    .filter((e) => e.level === 'error')
                    .map((e) => {
                      const loc = e.source
                        ? ` (${e.source.split(/[\\/]/).pop()}${e.line ? `:${e.line}` : ''})`
                        : '';
                      return `${e.message}${loc}`;
                    });
                  const runtimeWarningMsgs = runtimeEntries
                    .filter((e) => e.level === 'warning')
                    .map((e) => e.message);
                  toolJson = JSON.stringify({
                    status: 'running',
                    id: launchedApp.id,
                    title: launchedApp.title,
                    url: launchedApp.url,
                    port: launchedApp.port,
                    opened_in_sidebar: parsedPreview.open,
                    ...(runtimeErrorMsgs.length > 0 ? { console_errors: runtimeErrorMsgs } : {}),
                    ...(runtimeWarningMsgs.length > 0
                      ? { console_warnings: runtimeWarningMsgs }
                      : {}),
                    note:
                      runtimeErrorMsgs.length > 0
                        ? `Runtime console errors detected on page load (${runtimeErrorMsgs.length})! Fix these errors (node --check does not catch GLSL shader or DOM/WebGL runtime errors) and call preview_webapp again.`
                        : 'Localhost server is running in the right sidebar mini-tab until the user clicks X on the tab.',
                  });
                  pushActionEntry({
                    id: `act_${tc.id}`,
                    kind: 'webapp',
                    verb: runtimeErrorMsgs.length > 0 ? 'Launched with errors' : 'Launched',
                    label:
                      runtimeErrorMsgs.length > 0
                        ? `${launchedApp.title} (:${launchedApp.port} · ${runtimeErrorMsgs.length} error${runtimeErrorMsgs.length === 1 ? '' : 's'})`
                        : `${launchedApp.title} (:${launchedApp.port})`,
                    command: launchedApp.command,
                    webappId: launchedApp.id,
                    webappUrl: launchedApp.url,
                    status: runtimeErrorMsgs.length > 0 ? 'failed' : 'ok',
                  });
                  toolActivityLabels.push(
                    `Live preview: ${launchedApp.title} (${launchedApp.url})`,
                  );
                  recordToolActionInWorkingState(workingState, {
                    kind: 'preview_webapp',
                    title: launchedApp.title,
                    url: launchedApp.url,
                    port: launchedApp.port,
                    command: launchedApp.command,
                  });
                  const reconciled = reconcilePlanStepsAfterToolAction(activePlanSteps, {
                    toolName: PREVIEW_WEBAPP_TOOL_NAME,
                    ok: true,
                  });
                  if (reconciled !== activePlanSteps) {
                    applyPlanStepsUpdate(reconciled);
                  }
                }
              } catch (err) {
                const isAbortErr =
                  checkAbortController.signal.aborted ||
                  (err instanceof Error && err.name === 'AbortError');
                if (isAbortErr) {
                  cancelledDuringApproval = true;
                  break;
                }
                toolFailed = true;
                const msg = err instanceof Error ? err.message : String(err);
                toolJson = JSON.stringify({ status: 'error', error: msg });
                pushActionEntry({
                  id: `act_${tc.id}`,
                  kind: 'error',
                  verb: 'Failed',
                  label: `preview_webapp: ${msg}`,
                  status: 'failed',
                });
                toolActivityLabels.push(`Failed preview_webapp: ${msg}`);
              } finally {
                if (activeRunCheckAbortRef.current === checkAbortController) {
                  activeRunCheckAbortRef.current = null;
                }
              }
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (optInMcpLookup.has(tc.function.name)) {
          const mcpEntry = optInMcpLookup.get(tc.function.name)!;
          const parsedMcpArgs = parseToolArgumentsJson(tc.function.arguments) ?? {};
          let toolJson = '';
          let allowCall = true;
          let toolFailed = false;
          if (
            !shouldAutoApproveToolAction(workspaceRef.current.settings.localPermissionMode, {
              kind: 'mcp_tool',
              mcpRequireApproval: mcpEntry.server.requireApproval,
            })
          ) {
            updateAssistantMessage((m) => ({
              ...m,
              toolActivity: [
                ...toolActivityLabels,
                `Waiting for MCP approval: ${mcpEntry.tool.name}`,
              ],
            }));
            const decision = await requestToolApproval({
              id: tc.id,
              toolName: mcpEntry.functionName,
              kind: 'mcp_tool',
              serverName: mcpEntry.server.name,
              summary: `Allow MCP tool call on ${mcpEntry.server.name}?`,
              targetLabel: `${mcpEntry.tool.name}`,
              detailPreview: safeTruncateChars(JSON.stringify(parsedMcpArgs, null, 2), 400),
            });
            if (decision === 'cancel') {
              cancelledDuringApproval = true;
              break;
            }
            allowCall = decision === 'allow';
          }
          if (!allowCall) {
            hadDeniedApproval = true;
            toolJson = JSON.stringify({
              status: 'denied',
              server: mcpEntry.server.name,
              tool: mcpEntry.tool.name,
              message: 'User declined this local MCP tool call.',
            });
            pushActionEntry({
              id: `act_${tc.id}`,
              kind: 'denied',
              verb: 'Denied MCP',
              label: mcpEntry.tool.name,
              status: 'denied',
            });
            toolActivityLabels.push(`Denied MCP: ${mcpEntry.tool.name}`);
          } else {
            const res = await callMcpToolApi({
              endpoint: mcpEntry.server.endpoint,
              toolName: mcpEntry.tool.name,
              arguments: parsedMcpArgs,
            });
            toolJson = JSON.stringify({
              status: res.ok && !res.isError ? 'ok' : 'error',
              server: mcpEntry.server.name,
              tool: mcpEntry.tool.name,
              ...(res.content !== undefined ? { content: res.content } : {}),
              ...(res.error ? { error: res.error } : {}),
            });
            if (res.ok && !res.isError) {
              hadUnresolvedToolError = false;
              executedReadSignatures.clear();
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'mcp',
                verb: `MCP ${mcpEntry.server.name}`,
                label: mcpEntry.tool.name,
                status: 'ok',
              });
              toolActivityLabels.push(`MCP ${mcpEntry.server.name}: ${mcpEntry.tool.name}`);
            } else {
              toolFailed = true;
              pushActionEntry({
                id: `act_${tc.id}`,
                kind: 'error',
                verb: 'Failed',
                label: `MCP ${mcpEntry.tool.name}: ${res.error ?? 'tool returned error'}`,
                status: 'failed',
              });
              toolActivityLabels.push(
                `Failed MCP ${mcpEntry.tool.name}: ${res.error ?? 'tool returned error'}`,
              );
            }
          }
          if (toolFailed) {
            hadUnresolvedToolError = true;
            const sig = `${tc.function.name}:${normalizeToolArgumentsJsonString(tc.function.arguments)}`;
            const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
            failedCallCounts.set(sig, repeatCount);
            if (repeatCount >= 2) forceFinalTextRound = true;
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: compactToolResultForPrompt(
              tc.function.name,
              toolJson,
              agentProfile.maxToolResultChars,
            ),
          });
        } else if (tc.function.name === GENERATE_IMAGE_TOOL_NAME) {
          const parsed = parseGenerateImageArgs(tc.function.arguments);
          let imgResultJson = '';
          if (!parsed.ok) {
            hadUnresolvedToolError = true;
            imgResultJson = JSON.stringify({ status: 'error', error: parsed.error });
            toolActivityLabels.push(`Failed generate_image: ${parsed.error}`);
            pushActionEntry({
              id: tc.id,
              kind: 'other',
              verb: 'Image failed',
              label: parsed.error,
              status: 'failed',
            });
          } else {
            const imgModel = await resolveActiveImageModel();
            if (!imgModel) {
              hadUnresolvedToolError = true;
              const errMsg = 'No local image model found. Configure one in Servers › Image Models.';
              imgResultJson = JSON.stringify({ status: 'error', error: errMsg });
              toolActivityLabels.push(`Failed generate_image: ${errMsg}`);
              pushActionEntry({
                id: tc.id,
                kind: 'other',
                verb: 'Image failed',
                label: errMsg,
                status: 'failed',
              });
            } else {
              pushActionEntry({
                id: tc.id,
                kind: 'other',
                verb: 'Generating image',
                label: imgModel.name,
                status: 'running',
              });
              setIsGeneratingImage(true);
              try {
                // Swap LLM out of 12 GB VRAM and keep sd-server warm for follow-up images
                await unloadLlmForImageServer();
                sdServerWarmRef.current = true;
                const imgSettings = workspaceRef.current.settings.localImage;
                let activeImgModel = imgModel;
                let cfg = resolveEffectiveImageModelConfig(activeImgModel, imgSettings);
                // Resolve optional source_image for editing user-uploaded or previously generated images
                let sourceImageDataUrl: string | undefined;
                let sourceImageId: string | undefined;
                let sourceWidth: number | undefined;
                let sourceHeight: number | undefined;
                let srcRef = parsed.value.sourceImage?.trim() || '';

                // Safety net: if a small local model omits source_image even though the user
                // attached or previously generated an image and clearly asked to edit it, bind
                // the most recent image automatically instead of silently running text-to-image.
                if (!srcRef && hasExplicitImageEditIntent(rawInput)) {
                  if (currentAttachedImages.length > 0) {
                    srcRef = 'latest_attached';
                  } else if (collectedImages.length > 0) {
                    srcRef = 'latest_generated';
                  } else {
                    const prevMsgs =
                      workspaceRef.current.sessions.find((s) => s.id === targetSessionId)?.messages ?? [];
                    for (let i = prevMsgs.length - 1; i >= 0; i -= 1) {
                      if (prevMsgs[i].attachedImages?.length) {
                        srcRef = 'latest_attached';
                        break;
                      }
                      if (prevMsgs[i].generatedImages?.length) {
                        srcRef = 'latest_generated';
                        break;
                      }
                    }
                  }
                }

                if (srcRef) {
                  const lowerSrc = srcRef.toLowerCase();
                  if (lowerSrc === 'latest_attached' || lowerSrc === 'attached') {
                    let chosen: AttachedImageAttachment | undefined;
                    if (currentAttachedImages.length > 0) {
                      chosen = currentAttachedImages[currentAttachedImages.length - 1];
                    } else {
                      const prevMsgs =
                        workspaceRef.current.sessions.find((s) => s.id === targetSessionId)?.messages ?? [];
                      for (let i = prevMsgs.length - 1; i >= 0; i -= 1) {
                        const imgs = prevMsgs[i].attachedImages;
                        if (imgs && imgs.length > 0) {
                          chosen = imgs[imgs.length - 1];
                          break;
                        }
                      }
                    }
                    if (!chosen) {
                      throw new Error('No attached image found in this conversation to edit.');
                    }
                    sourceImageDataUrl = chosen.dataUrl;
                    sourceWidth = chosen.width;
                    sourceHeight = chosen.height;
                  } else if (
                    lowerSrc === 'latest_generated' ||
                    lowerSrc === 'generated' ||
                    lowerSrc === 'previous'
                  ) {
                    let chosenGen: GeneratedImageArtifact | undefined;
                    if (collectedImages.length > 0) {
                      chosenGen = collectedImages[collectedImages.length - 1];
                    } else {
                      const prevMsgs =
                        workspaceRef.current.sessions.find((s) => s.id === targetSessionId)?.messages ?? [];
                      for (let i = prevMsgs.length - 1; i >= 0; i -= 1) {
                        const imgs = prevMsgs[i].generatedImages;
                        if (imgs && imgs.length > 0) {
                          chosenGen = imgs[imgs.length - 1];
                          break;
                        }
                      }
                    }
                    if (!chosenGen) {
                      throw new Error('No generated image found in this conversation to edit.');
                    }
                    sourceImageId = chosenGen.id;
                    sourceWidth = chosenGen.width;
                    sourceHeight = chosenGen.height;
                  } else if (/^img_[a-zA-Z0-9_-]{6,64}$/.test(srcRef)) {
                    sourceImageId = srcRef;
                    const known =
                      collectedImages.find((g) => g.id === srcRef) ??
                      imageLibraryRef.current.find((g) => g.id === srcRef);
                    if (known) {
                      sourceWidth = known.width;
                      sourceHeight = known.height;
                    }
                  } else {
                    throw new Error(
                      `Unrecognized source_image "${srcRef}". Use "latest_attached", "latest_generated", or an img_... ID.`,
                    );
                  }
                }
                // Avoid stale cached scan missing a newly added mmproj during diffusion edits
                if (
                  (sourceImageDataUrl || sourceImageId) &&
                  activeImgModel.kind === 'diffusion' &&
                  !cfg.visionProjectorPath
                ) {
                  const rescan = await scanLocalImageModelsApi({
                    imageModelsDir: imgSettings?.modelsDir,
                    llmModelsDir: workspaceRef.current.settings.localGguf?.modelsDir,
                  }).catch(() => null);
                  if (rescan?.ok && rescan.models.length > 0) {
                    setDiscoveredImageModels(rescan.models);
                    const freshMatch = rescan.models.find((m) => m.id === activeImgModel.id);
                    if (freshMatch) {
                      activeImgModel = freshMatch;
                      cfg = resolveEffectiveImageModelConfig(activeImgModel, imgSettings);
                    }
                  }
                }
                const editDims =
                  sourceImageDataUrl || sourceImageId
                    ? computeAspectMatchedDimensions(sourceWidth, sourceHeight)
                    : null;
                const genRes = await generateLocalImageApi({
                  ...cfg,
                  accountId: activeAccountIdRef.current,
                  prompt: parsed.value.prompt,
                  negativePrompt: parsed.value.negativePrompt,
                  width: parsed.value.width ?? editDims?.width ?? imgSettings?.defaultWidth ?? 1024,
                  height: parsed.value.height ?? editDims?.height ?? imgSettings?.defaultHeight ?? 1024,
                  steps: parsed.value.steps ?? cfg.steps,
                  cfgScale: parsed.value.cfgScale ?? cfg.cfgScale,
                  seed: parsed.value.seed ?? -1,
                  sigmas: cfg.sigmas,
                  ...(sourceImageDataUrl ? { sourceImageDataUrl } : {}),
                  ...(sourceImageId ? { sourceImageId } : {}),
                  ...(parsed.value.strength !== undefined ? { strength: parsed.value.strength } : {}),
                  sessionId: targetSessionId,
                  messageId: assistantMsgId,
                });
                if (!genRes.ok || !genRes.image) {
                  hadUnresolvedToolError = true;
                  const errMsg = genRes.error || 'Image generation failed.';
                  imgResultJson = JSON.stringify({ status: 'error', error: errMsg });
                  toolActivityLabels.push(`Failed generate_image: ${errMsg}`);
                  pushActionEntry({
                    id: tc.id,
                    kind: 'other',
                    verb: 'Image failed',
                    label: errMsg,
                    status: 'failed',
                  });
                } else {
                  const img = genRes.image;
                  collectedImages.push(img);
                  setImageLibrary((prev) => [img, ...prev]);
                  const secLabel = img.generationMs ? `, ${Math.round(img.generationMs / 1000)}s` : '';
                  const verbLabel = img.isEdit ? 'Edited' : 'Generated';
                  const fallbackNote = genRes.editFallbackWarning ? `\nNote: ${genRes.editFallbackWarning}` : '';
                  const line = `${verbLabel} image (${img.width}×${img.height}, ${img.steps} steps, seed ${img.seed}${secLabel}) with ${img.modelName || activeImgModel.name}. Saved to Library › Images.${fallbackNote}`;
                  imageGenSummaryThisTurn = imageGenSummaryThisTurn
                    ? `${imageGenSummaryThisTurn}\n${line}`
                    : line;
                  imgResultJson = JSON.stringify({
                    status: 'ok',
                    imageId: img.id,
                    filename: img.filename,
                    seed: img.seed,
                    ...(img.isEdit ? { isEdit: true } : {}),
                    ...(genRes.editMethod ? { editMethod: genRes.editMethod } : {}),
                    ...(genRes.editFallbackWarning ? { warning: genRes.editFallbackWarning } : {}),
                  });
                  toolActivityLabels.push(`${verbLabel} ${img.width}×${img.height} image`);
                  pushActionEntry({
                    id: tc.id,
                    kind: 'other',
                    verb: verbLabel,
                    label: `${img.width}×${img.height} PNG (${img.steps} steps)`,
                    status: 'ok',
                  });
                  updateAssistantMessage((m) => ({
                    ...m,
                    generatedImages: [...collectedImages],
                    actionEntries: [...actionEntries],
                    toolActivity: [...toolActivityLabels],
                  }));
                }
              } catch (srcErr) {
                hadUnresolvedToolError = true;
                const errMsg = srcErr instanceof Error ? srcErr.message : 'Image editing failed.';
                imgResultJson = JSON.stringify({ status: 'error', error: errMsg });
                toolActivityLabels.push(`Failed generate_image: ${errMsg}`);
                pushActionEntry({
                  id: tc.id,
                  kind: 'other',
                  verb: 'Image failed',
                  label: errMsg,
                  status: 'failed',
                });
              } finally {
                setIsGeneratingImage(false);
              }
            }
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: imgResultJson,
          });
        } else if (tc.function.name === UPDATE_PLAN_TOOL_NAME) {
          const exec = executeUpdatePlanTool(tc.function.arguments, activePlanSteps);
          if (exec.ok) {
            roundsSincePlanUpdate = 0;
            applyPlanStepsUpdate(exec.steps);
            logger.info('chat', `Tool update_plan set ${exec.steps.length} step(s) (${exec.completedCount} done)`);
            if (exec.warning) {
              logger.warn('chat', `Tool update_plan warning: ${exec.warning}`);
            }
          } else {
            toolActivityLabels.push(`Failed update_plan: ${exec.error}`);
            logger.warn('chat', `Tool update_plan error: ${exec.error}`);
          }
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: exec.toolResultJson,
          });
        } else if (allowSwarm && tc.function.name === SWARM_TOOL_NAME) {
          const swarmResultJson = await runSwarmToolBatch(tc);
          if (cancelledDuringApproval) {
            break;
          }
          compactCallsForBudget.push({
            ...tc,
            function: {
              name: tc.function.name,
              arguments: normalizeToolArgumentsJsonString(tc.function.arguments),
            },
          });
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: swarmResultJson,
          });
        } else {
          hadUnresolvedToolError = true;
          const availableList = selectedTools.map((t) => t.function.name).join(', ');
          const errJson = JSON.stringify({
            status: 'error',
            error: `Unsupported tool '${tc.function.name}'. Available tools: ${availableList}.`,
          });
          const sig = `unsupported:${tc.function.name}`;
          const repeatCount = (failedCallCounts.get(sig) ?? 0) + 1;
          failedCallCounts.set(sig, repeatCount);
          if (repeatCount >= 2) forceFinalTextRound = true;
          compactCallsForBudget.push(tc);
          inTurnToolTurns.push({
            id: `tool_res_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.function.name,
            content: errJson,
          });
        }
      }

      return {
        compactCallsForBudget,
        duplicateReadCount,
        duplicateMemoryCount,
        forceFinalTextRound,
      };
      };

      const {
        compactCallsForBudget,
        duplicateReadCount,
        duplicateMemoryCount,
        forceFinalTextRound: roundForceFinalText,
      } = await executeToolRound(roundToolCalls, {
        inTurnToolTurns,
        executedReadSignatures,
        readResultCallIds: plannerReadCallIds,
        activeMessages: currentInspection.structuredMessages,
        failedCallCounts,
        agentProfile,
        selectedTools,
        allowSwarm: sessionKind === 'agent',
        allowPlanUpdates: sessionKind === 'agent',
      });
      if (roundForceFinalText) {
        plannerForceFinalText = true;
      }

      if (cancelledDuringApproval) {
        stopDrip();
        setLiveTokensPerSecond(null);
        logger.info(
          'chat',
          `Generation cancelled while awaiting tool approval (session=${targetSessionId.slice(0, 8)})`,
        );
        updateAssistantMessage((m) => ({
          ...m,
          content: m.content
            ? `${m.content}\n\n[Generation stopped by user]`
            : '[Generation stopped by user]',
          toolActivity: toolActivityLabels.length > 0 ? [...toolActivityLabels] : m.toolActivity,
          actionEntries: actionEntries.length > 0 ? [...actionEntries] : m.actionEntries,
          fileChanges: turnFileChanges.length > 0 ? [...turnFileChanges] : m.fileChanges,
          swarmRuns: turnSwarmRuns.length > 0 ? [...turnSwarmRuns] : m.swarmRuns,
          planSteps: activePlanSteps.length > 0 ? activePlanSteps : m.planSteps,
        }));
        setGeneratingSessionId((curr) => (curr === targetSessionId ? null : curr));
        return;
      }

      if (imageGenSummaryThisTurn) {
        // Keep sd-server warm and skip reloading the LLM until the next non-image prompt
        stopDrip();
        setLiveTokensPerSecond(null);
        setLastTurnInspection(null);
        updateAssistantMessage((m) => {
          const prefix = m.content.trim();
          return {
            ...m,
            content: prefix ? `${prefix}\n\n${imageGenSummaryThisTurn}` : imageGenSummaryThisTurn,
            generatedImages: [...collectedImages],
            toolActivity: toolActivityLabels.length > 0 ? [...toolActivityLabels] : m.toolActivity,
            actionEntries: actionEntries.length > 0 ? [...actionEntries] : m.actionEntries,
            stopReason: 'done',
            isThinkingActive: false,
            thinkingDurationMs: getTotalThinkingDurationMs() ?? m.thinkingDurationMs,
          };
        });
        setGeneratingSessionId((curr) => (curr === targetSessionId ? null : curr));
        return;
      }

      if (duplicateReadCount + duplicateMemoryCount === roundToolCalls.length) {
        plannerForceFinalText = true;
        currentStepReasoningOverride = 'low';
        logger.info(
          'chat',
          `Round ${round + 1} repeated only already-executed calls; switching next step to text-only answer.`,
        );
      }

      updateAssistantMessage((m) => ({
        ...m,
        generatedFiles: collectedFiles.length > 0 ? [...collectedFiles] : m.generatedFiles,
        toolActivity: toolActivityLabels.length > 0 ? [...toolActivityLabels] : m.toolActivity,
        actionEntries: actionEntries.length > 0 ? [...actionEntries] : m.actionEntries,
        fileChanges: turnFileChanges.length > 0 ? [...turnFileChanges] : m.fileChanges,
        swarmRuns: turnSwarmRuns.length > 0 ? [...turnSwarmRuns] : m.swarmRuns,
        planSteps: activePlanSteps.length > 0 ? activePlanSteps : m.planSteps,
      }));

      // Attach the rolling [Working State] digest (files seen, symbols, edits, checks,
      // and live plan status) to this round's trailing tool result so the top system
      // message never mutates mid-turn (preserving KV prefix cache) and compacted older
      // tool turns never cause compaction amnesia.
      if (sessionKind === 'agent') {
        const calledPlanThisRound = roundToolCalls.some(
          (c) => c.function.name === UPDATE_PLAN_TOOL_NAME,
        );
        if (!calledPlanThisRound && activePlanSteps.length > 0) {
          roundsSincePlanUpdate += 1;
        }
        const digest = formatWorkingStateDigest(
          workingState,
          activePlanSteps,
          agentProfile.contextTier === 'micro' ? 420 : 720,
          { stalePlanRounds: roundsSincePlanUpdate },
        );
        if (digest) {
          for (let ti = inTurnToolTurns.length - 1; ti >= 0; ti -= 1) {
            if (inTurnToolTurns[ti]?.role === 'tool') {
              inTurnToolTurns[ti] = {
                ...inTurnToolTurns[ti],
                content: attachWorkingStateToToolResult(inTurnToolTurns[ti].content, digest),
              };
              break;
            }
          }
        }
      }

      const withCompactLatestCallArgs = inTurnToolTurns.map((t) =>
        t.role === 'assistant' && t.toolCalls === normalizedRoundToolCalls
          ? { ...t, toolCalls: compactCallsForBudget }
          : t,
      );
      const compactedTurns = compactOlderAgentToolTurns(
        withCompactLatestCallArgs,
        agentProfile.keepRecentToolGroups,
        false,
      );
      const nextAssembly = assembleWithCompaction(inTurnToolTurns, compactedTurns);

      if (!nextAssembly.ok) {
        stopDrip();
        setLiveTokensPerSecond(null);
        setBannerError(nextAssembly.message);
        updateAssistantMessage((m) => ({
          ...m,
          content: nextAssembly.message,
          isError: true,
        }));
        setGeneratingSessionId((curr) => (curr === targetSessionId ? null : curr));
        return;
      }

      currentInspection = nextAssembly.inspection;
      setLastTurnInspection(currentInspection);
      updateAssistantMessage((m) => ({
        ...m,
        turnBudget: buildActiveTurnBudget(currentInspection),
      }));
    }
    },
    [logger, resolveActiveImageModel, unloadLlmForImageServer],
  );

  const handleSendMessage = useCallback(async (overrideText?: string) => {
    const rawInput = (overrideText !== undefined ? overrideText : composerText).trim();
    if ((!rawInput && attachedFiles.length === 0 && attachedImages.length === 0) || !activeSession) {
      return;
    }
    if (generatingSessionId) {
      if (!queuedRequest) {
        setQueuedRequest({
          sessionId: activeSession.id,
          rawInput,
          attachedFiles,
          attachedImages,
        });
        setComposerText('');
        setAttachedFiles([]);
        setAttachedImages([]);
      }
      return;
    }
    await dispatchChatTurn({
      sessionId: activeSession.id,
      rawInput,
      attachedFiles,
      attachedImages,
      clearComposer: true,
    });
  }, [
    composerText,
    attachedFiles,
    attachedImages,
    activeSession,
    generatingSessionId,
    queuedRequest,
    dispatchChatTurn,
  ]);

  useEffect(() => {
    if (generatingSessionId !== null || !queuedRequest) return;
    if (pausedQueueOnStopRef.current) {
      return;
    }
    const next = queuedRequest;
    setQueuedRequest(null);
    void dispatchChatTurn({
      sessionId: next.sessionId,
      rawInput: next.rawInput,
      attachedFiles: next.attachedFiles,
      attachedImages: next.attachedImages,
      clearComposer: false,
    });
  }, [generatingSessionId, queuedRequest, dispatchChatTurn]);

  const handleCancelQueuedRequest = useCallback(() => {
    setQueuedRequest(null);
  }, []);

  const handleSendQueuedNow = useCallback(() => {
    if (!queuedRequest || generatingSessionId) return;
    const next = queuedRequest;
    setQueuedRequest(null);
    pausedQueueOnStopRef.current = false;
    void dispatchChatTurn({
      sessionId: next.sessionId,
      rawInput: next.rawInput,
      attachedFiles: next.attachedFiles,
      attachedImages: next.attachedImages,
      clearComposer: false,
    });
  }, [queuedRequest, generatingSessionId, dispatchChatTurn]);

  const handleEditQueuedRequest = useCallback(() => {
    if (!queuedRequest) return;
    const next = queuedRequest;
    setQueuedRequest(null);
    setComposerText(next.rawInput);
    setAttachedFiles(next.attachedFiles);
    setAttachedImages(next.attachedImages ?? []);
  }, [queuedRequest]);

  const handleRetryUserMessage = useCallback(
    async (messageId: string) => {
      if (!activeSession || generatingSessionId) return;
      const targetMsg = activeSession.messages.find(
        (m) => m.id === messageId && m.role === 'user',
      );
      if (!targetMsg) return;
      const cleanPrompt =
        targetMsg.attachedFiles && targetMsg.attachedFiles.length > 0
          ? targetMsg.content.replace(/\n\n\[Attached local file[\s\S]*$/, '').trim()
          : targetMsg.content.trim();
      const targetAttachments = targetMsg.attachedFiles ?? [];
      const targetImages = targetMsg.attachedImages ?? [];
      if (!cleanPrompt && targetAttachments.length === 0 && targetImages.length === 0) return;
      await dispatchChatTurn({
        sessionId: activeSession.id,
        rawInput: cleanPrompt,
        attachedFiles: targetAttachments,
        attachedImages: targetImages,
        truncateFromMessageId: messageId,
        clearComposer: false,
      });
    },
    [activeSession, generatingSessionId, dispatchChatTurn],
  );

  const handleEditUserMessage = useCallback(
    async (messageId: string, nextPrompt: string) => {
      if (!activeSession || generatingSessionId) return;
      const trimmed = nextPrompt.trim();
      if (!trimmed) return;
      const targetMsg = activeSession.messages.find(
        (m) => m.id === messageId && m.role === 'user',
      );
      if (!targetMsg) return;
      await dispatchChatTurn({
        sessionId: activeSession.id,
        rawInput: trimmed,
        attachedFiles: targetMsg.attachedFiles ?? [],
        attachedImages: targetMsg.attachedImages ?? [],
        truncateFromMessageId: messageId,
        clearComposer: false,
      });
    },
    [activeSession, generatingSessionId, dispatchChatTurn],
  );

  const handleBranchFromUserMessage = useCallback(
    (messageId: string) => {
      if (!activeSession) return;
      const idx = activeSession.messages.findIndex((m) => m.id === messageId);
      if (idx < 0) return;
      const now = Date.now();
      const branchedId = createUuid();
      const kind: SessionKind = activeSession.kind ?? 'chat';
      const baseTitle = activeSession.title.replace(/\s*\(branch\)\s*$/i, '').trim() || 'Session';
      const branchedMessages = activeSession.messages.slice(0, idx + 1).map((m) => ({
        ...m,
        id: createUuid(),
      }));
      const branchedSession: Session = {
        ...activeSession,
        id: branchedId,
        kind,
        isPinned: false,
        title: `${baseTitle} (branch)`,
        createdAt: now,
        updatedAt: now,
        messages: branchedMessages,
      };
      setLastTurnInspection(null);
      setWorkspace((prev) => ({
        ...prev,
        sessions: [branchedSession, ...prev.sessions],
        ...(kind === 'agent'
          ? { activeAgentSessionId: branchedId }
          : { activeSessionId: branchedId }),
      }));
      setCurrentTab(kind);
      setActiveOverlay(null);
    },
    [activeSession],
  );

  // Global keyboard shortcuts (Command Palette, New Session, Settings, Left Sidebar)
  useEffect(() => {
    if (vaultLocked) return;
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
      } else if (key === ',') {
        e.preventDefault();
        setActiveOverlay((prev) => (prev === 'settings' ? null : 'settings'));
      } else if (key === 'n') {
        e.preventDefault();
        createSessionForMode(currentTab === 'agent' ? 'agent' : 'chat');
      } else if (key === 'b') {
        const target = e.target as HTMLElement | null;
        const isEditable =
          target?.tagName === 'INPUT' ||
          target?.tagName === 'TEXTAREA' ||
          target?.isContentEditable;
        if (isEditable) return;
        e.preventDefault();
        handleToggleLeftSidebar();
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [vaultLocked, currentTab, createSessionForMode, handleToggleLeftSidebar]);

  const handleContinueMessage = useCallback(
    async (messageId: string) => {
      if (!activeSession || generatingSessionId) return;
      await dispatchChatTurn({
        sessionId: activeSession.id,
        rawInput: '',
        attachedFiles: [],
        continueAssistantMessageId: messageId,
        clearComposer: false,
      });
    },
    [activeSession, generatingSessionId, dispatchChatTurn],
  );

  const handleResolveToolApproval = useCallback((decision: 'allow' | 'deny') => {
    pendingToolApprovalResolverRef.current?.(decision);
  }, []);

  const handleStopGeneration = useCallback(() => {
    pausedQueueOnStopRef.current = true;
    const wasAwaitingApproval = Boolean(pendingToolApprovalResolverRef.current);
    pendingToolApprovalResolverRef.current?.('cancel');
    const wasRunningCheck = Boolean(activeRunCheckAbortRef.current);
    if (activeRunCheckAbortRef.current) {
      activeRunCheckAbortRef.current.abort();
      activeRunCheckAbortRef.current = null;
    }
    const wasRunningSwarm = Boolean(activeSwarmAbortRef.current);
    if (activeSwarmAbortRef.current) {
      activeSwarmAbortRef.current.abort();
      activeSwarmAbortRef.current = null;
    }
    if (controllerRef.current?.getStatus().state === 'generating') {
      controllerRef.current.cancelGeneration();
    } else if (!wasAwaitingApproval && !wasRunningCheck && !wasRunningSwarm) {
      activeDripCleanupRef.current?.();
    }
  }, []);

  const handleSaveReplyAsNote = useCallback(
    (content: string, messageId: string) => {
      const now = Date.now();
      const firstLine = content.split('\n')[0] || 'Saved assistant note';
      const newNote: MemoryNote = {
        id: `note_${createUuid().slice(0, 8)}`,
        sessionId: undefined,
        title: safeTruncateChars(firstLine, 48),
        content: safeTruncateChars(content, 400),
        sourceReference: `Session "${activeSession?.title ?? 'Chat'}"`,
        sourceMessageIds: [messageId],
        isPinned: false,
        isSummary: false,
        isDisabled: false,
        userApproved: true,
        createdAt: now,
        updatedAt: now,
      };
      setLastTurnInspection(null);
      setWorkspace((prev) => ({
        ...prev,
        memoryNotes: [newNote, ...prev.memoryNotes],
      }));
      logger.info('memory', `Saved chat reply as memory note ${newNote.id}`);
    },
    [activeSession, logger],
  );

  const handleUpdateTaskGoal = useCallback(
    (goal: string) => {
      if (!activeSession) return;
      const trimmed = goal.trim();
      setLastTurnInspection(null);
      setWorkspace((prev) => ({
        ...prev,
        sessions: prev.sessions.map((s) =>
          s.id === activeSession.id
            ? { ...s, taskGoal: trimmed || undefined, updatedAt: Date.now() }
            : s,
        ),
      }));
      logger.info(
        'chat',
        trimmed ? 'Updated active session task goal' : 'Cleared active session task goal',
      );
    },
    [activeSession, logger],
  );

  const handleGenerateSessionSummary = useCallback((): boolean => {
    if (!activeSession) return false;
    const draft = buildDraftSessionSummary(activeSession, `summary_${createUuid().slice(0, 8)}`);
    if (!draft) return false;
    setLastTurnInspection(null);
    setWorkspace((prev) => ({
      ...prev,
      memoryNotes: [draft, ...prev.memoryNotes],
    }));
    logger.info('memory', `Generated draft session summary ${draft.id} (awaiting approval)`);
    return true;
  }, [activeSession, logger]);

  const handleCreateNote = useCallback(
    (input: {
      title: string;
      content: string;
      sourceReference: string;
      tags?: string[];
      isPinned: boolean;
      isSummary?: boolean;
    }): string => {
      const now = Date.now();
      const isSummary = Boolean(input.isSummary);
      const note: MemoryNote = {
        id: `${isSummary ? 'summary' : 'note'}_${createUuid().slice(0, 8)}`,
        sessionId: isSummary ? activeSession?.id : undefined,
        title: input.title,
        content: input.content,
        sourceReference: input.sourceReference,
        sourceMessageIds: [],
        ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
        isPinned: input.isPinned,
        isSummary,
        isDisabled: false,
        userApproved: !isSummary,
        createdAt: now,
        updatedAt: now,
      };
      setLastTurnInspection(null);
      setWorkspace((prev) => ({
        ...prev,
        memoryNotes: [note, ...prev.memoryNotes],
      }));
      logger.info(
        'memory',
        `Created ${isSummary ? 'draft summary' : 'vault note'} ${note.id} (pinned=${note.isPinned})`,
      );
      return note.id;
    },
    [activeSession?.id, logger],
  );

  const handleImportNotes = useCallback(
    (importedNotes: MemoryNote[]): number => {
      if (importedNotes.length === 0) return 0;
      const seenTitles = new Set(
        workspaceRef.current.memoryNotes
          .map((n) => normalizeLinkTarget(n.title))
          .filter(Boolean),
      );
      const fresh: MemoryNote[] = [];
      for (const note of importedNotes) {
        const norm = normalizeLinkTarget(note.title);
        if (norm && seenTitles.has(norm)) continue;
        if (norm) seenTitles.add(norm);
        fresh.push(note);
      }
      if (fresh.length === 0) {
        logger.info('memory', `Skipped ${importedNotes.length} duplicate vault note(s) on import`);
        return 0;
      }
      setLastTurnInspection(null);
      setWorkspace((prev) => {
        const existingTitles = new Set(
          prev.memoryNotes.map((n) => normalizeLinkTarget(n.title)).filter(Boolean),
        );
        const deduped = fresh.filter((n) => {
          const norm = normalizeLinkTarget(n.title);
          if (norm && existingTitles.has(norm)) return false;
          if (norm) existingTitles.add(norm);
          return true;
        });
        if (deduped.length === 0) return prev;
        return {
          ...prev,
          memoryNotes: [...deduped, ...prev.memoryNotes],
        };
      });
      logger.info('memory', `Imported ${fresh.length} markdown vault note(s)`);
      return fresh.length;
    },
    [logger],
  );

  const handleUpdateNote = useCallback(
    (
      noteId: string,
      patch: Partial<
        Pick<
          MemoryNote,
          'title' | 'content' | 'sourceReference' | 'tags' | 'isPinned' | 'isDisabled' | 'userApproved'
        >
      >,
    ) => {
      setLastTurnInspection(null);
      const nowMs = Date.now();
      setWorkspace((prev) => {
        const existing = prev.memoryNotes.find((n) => n.id === noteId);
        const updatedNotes = prev.memoryNotes.map((n) =>
          n.id === noteId ? { ...n, ...patch, updatedAt: nowMs } : n,
        );
        const nextTitle = patch.title;
        return {
          ...prev,
          memoryNotes:
            existing && typeof nextTitle === 'string' && nextTitle !== existing.title
              ? propagateRenamedNoteTitle(updatedNotes, noteId, existing.title, nextTitle, nowMs)
              : updatedNotes,
        };
      });
      logger.info('memory', `Updated memory note ${noteId}`);
    },
    [logger],
  );

  const handleDeleteNote = useCallback(
    (noteId: string) => {
      setLastTurnInspection(null);
      setWorkspace((prev) => ({
        ...prev,
        memoryNotes: prev.memoryNotes.filter((n) => n.id !== noteId),
      }));
      logger.info('memory', `Deleted memory note ${noteId}`);
    },
    [logger],
  );

  const workspaceFilenames = useMemo(
    () => new Set(workspace.workspaceFiles.map((f) => f.filename.toLowerCase())),
    [workspace.workspaceFiles],
  );

  const activeSessionFiles = useMemo<SessionFileItem[]>(() => {
    if (!activeSession || currentTab === 'agent') return [];
    const byKey = new Map<string, SessionFileItem>();

    for (const msg of activeSession.messages) {
      for (const att of msg.attachedFiles ?? []) {
        byKey.set(`attached:${att.name.toLowerCase()}`, {
          id: `${msg.id}-${att.name}`,
          filename: att.name,
          content: att.content,
          kind: 'attached',
          language: inferLanguageFromFilename(att.name),
          createdAt: msg.createdAt,
        });
      }
      for (const gen of msg.generatedFiles ?? []) {
        byKey.set(`generated:${gen.filename.toLowerCase()}`, {
          id: gen.id,
          filename: gen.filename,
          content: gen.content,
          kind: 'generated',
          language: gen.language,
          artifact: gen,
          createdAt: gen.updatedAt ?? gen.createdAt,
        });
      }
      for (const act of msg.actionEntries ?? []) {
        if (act.kind === 'read' && act.path) {
          const base = getDisplayBasename(act.path);
          byKey.set(`explored:${act.path.toLowerCase()}`, {
            id: act.id,
            filename: act.path,
            content: '',
            kind: 'explored',
            language: inferLanguageFromFilename(base),
            createdAt: msg.createdAt,
          });
        }
      }
    }

    for (const att of attachedFiles) {
      byKey.set(`attached:${att.name.toLowerCase()}`, {
        id: `draft-${att.name}`,
        filename: att.name,
        content: att.content,
        kind: 'attached',
        language: inferLanguageFromFilename(att.name),
        createdAt: Date.now(),
      });
    }

    return Array.from(byKey.values()).reverse();
  }, [activeSession, attachedFiles, currentTab]);

  const handleUploadWorkspaceFiles = useCallback(
    (items: Array<{ filename: string; content: string }>) => {
      setBannerError(null);
      setLastTurnInspection(null);
      let nextFiles = workspaceRef.current.workspaceFiles;
      const errors: string[] = [];
      let addedCount = 0;

      for (const item of items) {
        const res = upsertWorkspaceFile(
          nextFiles,
          {
            filename: item.filename,
            content: item.content,
            source: 'upload',
          },
          createUuid,
        );
        if (res.ok) {
          nextFiles = res.files;
          addedCount += 1;
        } else {
          errors.push(res.error);
        }
      }

      if (addedCount > 0) {
        setWorkspace((prev) => ({
          ...prev,
          workspaceFiles: nextFiles,
        }));
        logger.info('files', `Uploaded ${addedCount} file(s) to persistent Files tab`);
      }
      if (errors.length > 0) {
        setBannerError(errors.join(' '));
      }
    },
    [logger],
  );

  const handleSaveArtifactToWorkspaceFiles = useCallback(
    (artifact: GeneratedFileArtifact) => {
      setBannerError(null);
      setLastTurnInspection(null);
      const res = upsertWorkspaceFile(
        workspaceRef.current.workspaceFiles,
        {
          filename: artifact.filename,
          content: artifact.content,
          title: artifact.title,
          language: artifact.language,
          source: 'chat',
        },
        createUuid,
      );
      if (!res.ok) {
        setBannerError(res.error);
        return;
      }
      setWorkspace((prev) => ({
        ...prev,
        workspaceFiles: res.files,
      }));
      logger.info('files', `Saved file ${res.file.id} from chat to persistent Files tab`);
    },
    [logger],
  );

  const handleToggleWorkspaceFileLock = useCallback(
    (fileId: string, locked: boolean) => {
      setLastTurnInspection(null);
      setWorkspace((prev) => ({
        ...prev,
        workspaceFiles: prev.workspaceFiles.map((f) =>
          f.id === fileId ? { ...f, lockedByUser: locked } : f,
        ),
      }));
      logger.info('files', `Set LLM edit lock=${locked} on file ${fileId}`);
    },
    [logger],
  );

  const handleDeleteWorkspaceFile = useCallback(
    (fileId: string) => {
      setLastTurnInspection(null);
      setPreviewFile((curr) => (curr?.workspaceFileId === fileId ? null : curr));
      setWorkspace((prev) => ({
        ...prev,
        workspaceFiles: prev.workspaceFiles.filter((f) => f.id !== fileId),
      }));
      logger.info('files', `Deleted file ${fileId} from persistent Files tab`);
    },
    [logger],
  );

  const handleTestLmStudioConnection = useCallback(async () => {
    await fetchModelsForProvider(
      workspace.settings.lmStudioEndpoint,
      workspace.settings.activeBackendType,
    );
  }, [fetchModelsForProvider, workspace.settings.lmStudioEndpoint, workspace.settings.activeBackendType]);

  const handleSelectLmModel = useCallback(
    (modelName: string, explicitEffort?: EffortLevel) => {
      manuallyUnloadedRef.current = false;
      setBannerError(null);
      setLastTurnInspection(null);
      const currentWorkspace = workspaceRef.current;
      const prevSettings = currentWorkspace.settings;
      if (prevSettings.selectedLmModel && prevSettings.selectedLmModel !== modelName) {
        triggerLmStudioUnloadAll(prevSettings);
      }
      if (controllerRef.current?.isLoaded()) {
        controllerRef.current.unloadModel();
      }
      const targetBackend = prevSettings.activeBackendType;
      const matchingProfile =
        (targetBackend === 'lowcon_local'
          ? currentWorkspace.models.find(
              (m) =>
                m.backendType === 'lowcon_local' &&
                (m.id === `lowcon_gguf_${modelName}` ||
                  m.localFilePath === modelName ||
                  m.id === modelName),
            )
          : undefined) ??
        currentWorkspace.models.find((m) => m.backendType === targetBackend) ??
        currentWorkspace.models[0];
      setWorkspace((prev) => {
        const nextProfile =
          (prev.settings.activeBackendType === 'lowcon_local'
            ? prev.models.find(
                (m) =>
                  m.backendType === 'lowcon_local' &&
                  (m.id === `lowcon_gguf_${modelName}` ||
                    m.localFilePath === modelName ||
                    m.id === modelName),
              )
            : undefined) ??
          prev.models.find((m) => m.backendType === prev.settings.activeBackendType) ??
          prev.models[0];
        const nextActiveModelId = nextProfile ? nextProfile.id : prev.activeModelId;
        const nextEffortOverrides = explicitEffort
          ? setModelEffortOverride(prev.settings.modelEffortOverrides, modelName, explicitEffort)
          : prev.settings.modelEffortOverrides;
        const nextEffortLevel =
          explicitEffort ??
          resolveModelEffortLevel(modelName, prev.settings.modelEffortOverrides);
        return {
          ...prev,
          activeModelId: nextActiveModelId,
          settings: {
            ...prev.settings,
            selectedLmModel: modelName,
            effortLevel: nextEffortLevel,
            modelEffortOverrides: nextEffortOverrides,
          },
        };
      });
      if (matchingProfile && controllerRef.current) {
        const effectiveCtx = getEffectiveContextLimit(
          matchingProfile,
          getActiveContextLimitOverride(
            matchingProfile,
            prevSettings,
            detectedVramTotalBytesRef.current,
          ),
        );
        const loadRes = controllerRef.current.loadModel({
          ...matchingProfile,
          contextOverride: effectiveCtx,
        });
        if (!loadRes.ok) {
          setBannerError(loadRes.error);
        }
      }
      logger.info(
        'settings',
        `Selected ${getLocalProviderMeta(targetBackend).name} model '${modelName}' (previous model unloaded)`,
      );
    },
    [logger, triggerLmStudioUnloadAll],
  );

  const handleTogglePinModel = useCallback((modelId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        pinnedModels: togglePinnedModel(prev.settings.pinnedModels, modelId),
      },
    }));
  }, []);

  const handleSwitchAccount = useCallback(
    async (nextAccountId: string) => {
      if (urlPinnedAccountId) return;
      const prevId = activeAccountIdRef.current;
      if (nextAccountId === prevId) return;

      if (persistDebounceTimerRef.current) {
        clearTimeout(persistDebounceTimerRef.current);
        persistDebounceTimerRef.current = null;
      }
      controllerRef.current?.cancelGeneration();
      controllerRef.current?.unloadModel();

      if (!vaultLockedRef.current && workspaceAccountIdRef.current === prevId) {
        await persistActiveWorkspace(workspaceRef.current, logger, prevId);
      }
      initialSyncCompletedRef.current = false;
      reconciledAccountOnBootRef.current = true;
      await selectWorkspaceAccountApi(nextAccountId);
      clearActiveVaultKey();
      const safeNextId = persistSelectedAccountId(nextAccountId);
      activeAccountIdRef.current = safeNextId;
      setPreviewFile(null);
      setLastTurnInspection(null);
      setActiveOverlay(null);
      setBannerError(null);

      if (isVaultSealed(safeNextId)) {
        const starter = createWorkspaceStarterForAccount(safeNextId);
        workspaceAccountIdRef.current = safeNextId;
        workspaceRef.current = starter;
        lastHydratedWorkspaceRef.current = starter;
        setActiveAccountId(safeNextId);
        setWorkspace(starter);
        setVaultModeActive(true);
        setVaultLocked(true);
        initialSyncCompletedRef.current = true;
        return;
      }

      const loaded = loadUnsealedWorkspace(logger, safeNextId);
      workspaceAccountIdRef.current = safeNextId;
      workspaceRef.current = loaded.workspace;
      lastHydratedWorkspaceRef.current = loaded.workspace;
      setVaultModeActive(false);
      setVaultLocked(false);
      setActiveAccountId(safeNextId);
      setWorkspace(loaded.workspace);
      const synced = await syncWorkspaceWithServer(loaded.workspace, logger, safeNextId);
      if (activeAccountIdRef.current === safeNextId) {
        if ('vaultSealedFromServer' in synced && synced.vaultSealedFromServer) {
          const starter = createWorkspaceStarterForAccount(safeNextId);
          workspaceAccountIdRef.current = safeNextId;
          workspaceRef.current = starter;
          lastHydratedWorkspaceRef.current = starter;
          setWorkspace(starter);
          setVaultLocked(true);
          setVaultModeActive(false);
        } else if ('changed' in synced && synced.changed) {
          workspaceAccountIdRef.current = safeNextId;
          workspaceRef.current = synced.workspace;
          lastHydratedWorkspaceRef.current = synced.workspace;
          setWorkspace(synced.workspace);
        }
        initialSyncCompletedRef.current = true;
      }
    },
    [logger, urlPinnedAccountId],
  );

  const handleCreateAccount = useCallback(
    async (label: string): Promise<{ ok: boolean; error?: string }> => {
      const res = await createWorkspaceAccountApi(label);
      if (!res.ok || !res.account) {
        return { ok: false, error: res.error || 'Could not create account.' };
      }
      if (Array.isArray(res.accounts)) {
        setAccounts(res.accounts);
      }
      await handleSwitchAccount(res.account.id);
      return { ok: true };
    },
    [handleSwitchAccount],
  );

  const handleResetAccount = useCallback(
    async (accountId: string): Promise<{ ok: boolean; error?: string }> => {
      controllerRef.current?.cancelGeneration();
      controllerRef.current?.unloadModel();
      const res = await resetIsolatedAccountWorkspace(accountId, logger);
      if (!res.ok) return res;
      if (activeAccountIdRef.current === accountId) {
        lastHydratedWorkspaceRef.current = res.workspace;
        setWorkspace(res.workspace);
        setPreviewFile(null);
        setLastTurnInspection(null);
        setVaultModeActive(false);
        setVaultLocked(false);
      }
      return { ok: true };
    },
    [logger],
  );

  const handleLockVault = useCallback(
    async (passphrase: string): Promise<{ ok: true } | { ok: false; error: string }> => {
      controllerRef.current?.cancelGeneration();
      controllerRef.current?.unloadModel();
      const res = await sealWorkspaceVault(
        workspaceRef.current,
        passphrase,
        logger,
        activeAccountIdRef.current,
      );
      if (res.ok) {
        const starter = createWorkspaceStarterForAccount(activeAccountIdRef.current);
        lastHydratedWorkspaceRef.current = starter;
        setVaultModeActive(true);
        setPreviewFile(null);
        setLastTurnInspection(null);
        setWorkspace(starter);
        setVaultLocked(true);
      }
      return res;
    },
    [logger],
  );

  const handleUnlockVault = useCallback(
    async (passphrase: string): Promise<{ ok: true } | { ok: false; error: string }> => {
      const res = await unsealWorkspaceVault(
        passphrase,
        logger,
        activeAccountIdRef.current,
      );
      if (!res.ok) {
        return res;
      }
      lastHydratedWorkspaceRef.current = res.workspace;
      setWorkspace(res.workspace);
      setVaultModeActive(true);
      setLastTurnInspection(null);
      setVaultLocked(false);
      return { ok: true };
    },
    [logger],
  );

  const handleLockActiveVaultNow = useCallback(async () => {
    controllerRef.current?.cancelGeneration();
    controllerRef.current?.unloadModel();
    const res = await lockActiveVaultNow(
      workspaceRef.current,
      logger,
      activeAccountIdRef.current,
    );
    if (!res.ok) {
      setBannerError(res.error);
      return;
    }
    const starter = createWorkspaceStarterForAccount(activeAccountIdRef.current);
    lastHydratedWorkspaceRef.current = starter;
    setPreviewFile(null);
    setLastTurnInspection(null);
    setWorkspace(starter);
    setVaultLocked(true);
  }, [logger]);

  const handleDisableVaultEncryption = useCallback(() => {
    const res = disableVaultEncryption(
      workspaceRef.current,
      logger,
      activeAccountIdRef.current,
    );
    if (!res.ok) {
      setBannerError(res.error);
      return;
    }
    lastHydratedWorkspaceRef.current = res.workspace;
    setWorkspace(res.workspace);
    setVaultModeActive(false);
  }, [logger]);

  const handleResetVault = useCallback(() => {
    controllerRef.current?.cancelGeneration();
    controllerRef.current?.unloadModel();
    const fresh = resetAndWipeVault(logger, activeAccountIdRef.current);
    setWorkspace(fresh);
    setVaultModeActive(false);
    setPreviewFile(null);
    setLastTurnInspection(null);
    setBannerError(null);
    setVaultLocked(false);
  }, [logger]);

  if (vaultLocked) {
    return <VaultLockOverlay onUnlock={handleUnlockVault} onResetVault={handleResetVault} />;
  }

  const backendLabel = getBackendDisplayLabel(
    activeModel?.backendType ?? workspace.settings.activeBackendType,
  );

  const compactLeftWidth = Math.min(sidebarLayout.leftWidth, Math.max(220, viewportWidth - 56));
  const compactRightWidth = Math.min(sidebarLayout.rightWidth, Math.max(260, viewportWidth - 40));
  const hasChatCenter = currentTab === 'chat' || currentTab === 'agent';
  const desktopRightShown =
    hasChatCenter && !previewFile && !(webAppPanelOpen && liveWebApps.length > 0) && effectiveRightOpen;
  const minDesktopCenterWidth = Math.max(320, Math.min(440, Math.floor(viewportWidth * 0.36)));
  let desktopLeftWidth = Math.min(
    sidebarLayout.leftWidth,
    Math.max(LEFT_SIDEBAR_MIN, Math.floor(viewportWidth * 0.42)),
  );
  let desktopRightWidth = Math.min(
    sidebarLayout.rightWidth,
    Math.max(RIGHT_SIDEBAR_MIN, Math.floor(viewportWidth * 0.58)),
  );
  if (!isCompactViewport && effectiveLeftOpen && desktopRightShown) {
    const maxCombined = Math.max(
      LEFT_SIDEBAR_MIN + RIGHT_SIDEBAR_MIN,
      viewportWidth - minDesktopCenterWidth - 28,
    );
    if (desktopLeftWidth + desktopRightWidth > maxCombined) {
      const excess = desktopLeftWidth + desktopRightWidth - maxCombined;
      const rightSlack = Math.max(0, desktopRightWidth - RIGHT_SIDEBAR_MIN);
      const takeRight = Math.min(rightSlack, excess);
      desktopRightWidth -= takeRight;
      const remainingExcess = excess - takeRight;
      if (remainingExcess > 0) {
        desktopLeftWidth = Math.max(LEFT_SIDEBAR_MIN, desktopLeftWidth - remainingExcess);
      }
    }
  }
  const isDesktopEnv = typeof window !== 'undefined' && Boolean(window.lowconDesktop?.isDesktop);
  const desktopPlatform = typeof window !== 'undefined' ? window.lowconDesktop?.platform : undefined;
  const isMacDesktop = isDesktopEnv && desktopPlatform === 'darwin';
  const isWinOrLinuxDesktop = isDesktopEnv && desktopPlatform !== 'darwin';
  const activeFolderPath = workspace.settings.projectTools?.rootDir ?? '';
  const activeFolderName =
    activeFolderPath.trim().replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[var(--lc-side)] text-[var(--lc-ink)]">
      {/* Unified App Titlebar (merged with native Electron window controls) */}
      <header
        data-testid="app-titlebar"
        className={`lc-titlebar-drag flex h-[40px] shrink-0 items-center justify-between gap-2 bg-[var(--lc-side)] px-3 select-none ${
          isMacDesktop ? 'pl-[76px]' : ''
        } ${isWinOrLinuxDesktop ? 'pr-[142px]' : ''}`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <div className="lc-titlebar-no-drag flex shrink-0 items-center gap-1.5 pr-0.5">
            <LowConLogoMark size={18} data-testid="titlebar-brand-mark" />
            <span
              data-testid="titlebar-brand-wordmark"
              className="hidden text-[13.5px] font-bold tracking-tight text-[var(--lc-side-ink)] sm:inline"
            >
              LowCon
            </span>
          </div>

          <div className="lc-titlebar-no-drag flex shrink-0 items-center">
            <LeftSidebarToggleButton open={effectiveLeftOpen} onToggle={handleToggleLeftSidebar} />
          </div>

          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-[var(--lc-line)]/85" />

          <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
            <span className="shrink-0 text-[var(--lc-side-mute)]">
              {currentTab === 'agent'
                ? 'Agent'
                : currentTab === 'chat'
                  ? 'Chat'
                  : currentTab === 'library'
                    ? 'Library'
                    : currentTab === 'models'
                      ? 'Servers'
                      : 'Vault'}
            </span>
            <span className="shrink-0 text-[var(--lc-side-mute)]/65">/</span>
            <span className="truncate font-medium text-[var(--lc-side-ink)]">
              {(currentTab === 'chat' || currentTab === 'agent') && activeSession
                ? activeSession.title
                : currentTab === 'library'
                  ? 'Images & Workspace Files'
                  : currentTab === 'models'
                    ? 'Inference Servers & Local GGUF Runtime'
                    : 'Obsidian Lite'}
            </span>
            {currentTab === 'agent' && (
              <button
                type="button"
                data-testid="agent-header-folder-pill"
                onClick={() => {
                  setPreviewFile(null);
                  setWebAppPanelOpen(false);
                  setRightSidebarTab('explorer');
                  if (isCompactViewport) {
                    setMobileDrawer('right');
                  } else {
                    setSidebarLayout((prev) => ({ ...prev, rightOpen: true }));
                  }
                }}
                title={
                  activeFolderPath
                    ? `Opened directory: ${activeFolderPath}`
                    : 'Open a project directory'
                }
                className="lc-titlebar-no-drag ml-1 inline-flex shrink-0 items-center gap-1.5 rounded-[7px] border border-[var(--lc-line)]/80 bg-[var(--lc-surface)]/55 px-2 py-0.5 text-[11.5px] font-medium text-[var(--lc-side-ink)] hover:border-[var(--lc-accent)]/50 hover:bg-[var(--lc-surface)]"
              >
                <FolderOpen className="h-3 w-3 text-[var(--lc-accent)]" />
                <span className="max-w-[160px] truncate">{activeFolderName || 'Open folder'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="lc-titlebar-no-drag flex shrink-0 items-center gap-1.5">
          {(currentTab === 'chat' || currentTab === 'agent') &&
            liveWebApps.length > 0 &&
            !(webAppPanelOpen && effectiveRightOpen && !previewFile && !activeSwarmInspector) && (() => {
              const activeApp =
                liveWebApps.find((w) => w.id === activeWebAppId) ?? liveWebApps[liveWebApps.length - 1];
              return (
                <button
                  type="button"
                  data-testid="titlebar-webapp-pill"
                  onClick={() => {
                    setPreviewFile(null);
                    setActiveSwarmInspector(null);
                    setWebAppPanelOpen(true);
                    if (isCompactViewport) {
                      setMobileDrawer('right');
                    } else {
                      setSidebarLayout((prev) => ({ ...prev, rightOpen: true }));
                    }
                  }}
                  title={`Show running localhost preview: ${activeApp.title} (${activeApp.url})`}
                  aria-label={`Show running localhost preview: ${activeApp.title}`}
                  className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[var(--lc-line)] bg-[var(--lc-panel)]/70 px-2 text-[11.5px] font-medium text-[var(--lc-ink)] transition-colors hover:bg-[var(--lc-hover)]"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      activeApp.status === 'running'
                        ? 'bg-[var(--lc-success)]'
                        : activeApp.status === 'starting'
                          ? 'bg-[var(--lc-warn)] animate-pulse'
                          : 'bg-[var(--lc-danger)]'
                    }`}
                  />
                  <Globe className="h-3.5 w-3.5 text-[var(--lc-accent)]" />
                  <span className="max-w-[110px] truncate">{activeApp.title}</span>
                </button>
              );
            })()}
          {(currentTab === 'chat' || currentTab === 'agent') && (
            <RightSidebarToggleButton
              open={effectiveRightOpen}
              onToggle={handleToggleRightSidebar}
            />
          )}
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Compact viewport drawer backdrop */}
        {isCompactViewport && mobileDrawer !== 'none' && (
          <div
            aria-hidden="true"
            onClick={() => setMobileDrawer('none')}
            className="fixed inset-0 z-30 bg-black/40"
          />
        )}

        {/* Left Navigation Sidebar */}
        {effectiveLeftOpen && (
          <div
            className={
              isCompactViewport
                ? 'fixed inset-y-0 left-0 z-40 flex h-full shadow-2xl'
                : 'flex h-full shrink-0'
            }
          >
            <SidebarNav
              hideBrandHeader={!isCompactViewport}
              currentTab={currentTab}
              activeOverlay={activeOverlay}
              onSelectTab={(tab) => {
                handleSelectTab(tab);
                if (isCompactViewport) setMobileDrawer('none');
              }}
              sessions={workspace.sessions}
              activeSessionId={activeSession?.id ?? workspace.activeSessionId}
              generatingSessionId={generatingSessionId}
              onSelectSession={(sessionId) => {
                handleSelectSession(sessionId);
                if (isCompactViewport) setMobileDrawer('none');
              }}
              onNewSession={() => {
                handleNewSession();
                if (isCompactViewport) setMobileDrawer('none');
              }}
              onRenameSession={handleRenameSession}
              onTogglePinSession={handleTogglePinSession}
              onDeleteSession={handleDeleteSession}
              agentProjects={agentProjects}
              activeAgentProjectId={activeAgentProjectId}
              onOpenCreateProject={() => {
                setShowCreateProjectModal(true);
                if (isCompactViewport) setMobileDrawer('none');
              }}
              onNewSessionInProject={(projectId) => {
                handleNewSessionInProject(projectId);
                if (isCompactViewport) setMobileDrawer('none');
              }}
              onDeleteAgentProject={handleDeleteAgentProject}
              username={workspace.settings.userProfile?.username}
              avatarDataUrl={workspace.settings.userProfile?.avatarDataUrl}
              avatarColor={workspace.settings.userProfile?.avatarColor}
              accountBadgeLabel={
                activeAccountId !== DEFAULT_ACCOUNT_ID
                  ? accounts.find((a) => a.id === activeAccountId)?.label ?? activeAccountId
                  : undefined
              }
              totalLifetimeTokens={workspace.tokenUsage?.totalLifetimeTokens ?? 0}
              width={isCompactViewport ? compactLeftWidth : desktopLeftWidth}
              onResizeWidth={isCompactViewport ? undefined : handleResizeLeftSidebar}
            />
          </div>
        )}

        {/* Main Content Area + Dismissible System Banner */}
        <div
          className={`flex min-w-0 flex-1 flex-col overflow-hidden pb-2 pr-2 ${
            effectiveLeftOpen && !isCompactViewport ? 'pl-0.5' : 'pl-2'
          }`}
        >
          {bannerError && (
            <div
              role="alert"
              data-testid="system-error-banner"
              className="mb-2 flex shrink-0 items-center justify-between gap-3 rounded-[10px] border border-[var(--lc-danger)]/35 bg-[var(--lc-danger)]/10 px-4 py-2 text-[13px] text-[var(--lc-danger)]"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--lc-danger)]" />
                <span>{bannerError}</span>
              </div>
              <button
                type="button"
                onClick={() => setBannerError(null)}
                aria-label="Dismiss error banner"
                className="rounded p-0.5 text-[var(--lc-danger)] hover:bg-[var(--lc-danger)]/15"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <main className="flex min-h-0 min-w-0 flex-1 gap-2 overflow-hidden">
            {(currentTab === 'chat' || currentTab === 'agent') && activeSession && (() => {
              const activeSwarmMessage =
                activeSwarmInspector && activeSwarmInspector.sessionId === activeSession.id
                  ? activeSession.messages.find((m) => m.id === activeSwarmInspector.messageId)
                  : undefined;
              const activeSwarmRuns = activeSwarmMessage?.swarmRuns ?? [];
              const hasActiveSwarm = activeSwarmRuns.length > 0;
              const hasActivePreview =
                !hasActiveSwarm &&
                Boolean(previewFile) &&
                (previewFile!.sessionId === activeSession.id || Boolean(previewFile!.workspaceFileId));
              const hasActiveWebAppPanel =
                !hasActiveSwarm &&
                !hasActivePreview &&
                webAppPanelOpen &&
                liveWebApps.length > 0;
              const isWebAppVisuallyShown = hasActiveWebAppPanel && effectiveRightOpen;
              const useFloatingRightSlot = !isCompactViewport;
              const isFloatingRightWindow = Boolean(
                useFloatingRightSlot &&
                  !hasActivePreview &&
                  !hasActiveSwarm &&
                  !hasActiveWebAppPanel &&
                  effectiveRightOpen,
              );
              const isRightSidebarVisuallyShown =
                effectiveRightOpen && !hasActivePreview && !hasActiveSwarm && !hasActiveWebAppPanel;
              const shouldKeepRightSidebarMounted = isRightSidebarVisuallyShown;
              const compactPosition = resolveCompactSidebarPosition(
                workspace.settings.compactSidebarPosition,
              );
              const leftOccupiedWidth = effectiveLeftOpen ? sidebarLayout.leftWidth + 24 : 24;
              const maxCompactWidth = Math.max(
                RIGHT_SIDEBAR_MIN,
                viewportWidth - leftOccupiedWidth - 340,
              );
              const maxCompactHeight = Math.max(COMPACT_SIDEBAR_MIN_HEIGHT, viewportHeight - 104);
              const effectiveCompactWidth = clampCompactSidebarWidth(
                compactSidebarSize.width,
                maxCompactWidth,
              );
              const effectiveCompactHeight = clampCompactSidebarHeight(
                compactSidebarSize.height,
                maxCompactHeight,
              );
              const rightPanelWidth = isCompactViewport
                ? compactRightWidth
                : useFloatingRightSlot
                  ? effectiveCompactWidth
                  : desktopRightWidth;
              const rightSidebarElement = shouldKeepRightSidebarMounted ? (
                <RightSidebarPanel
                  floatingWindow={useFloatingRightSlot}
                  compactPosition={compactPosition}
                  mode={currentTab === 'agent' ? 'agent' : 'chat'}
                  activeTab={rightSidebarTab}
                  onSelectTab={setRightSidebarTab}
                  projectRootDir={workspace.settings.projectTools?.rootDir ?? ''}
                  projectTreeRefreshSeq={agentTreeRefreshSeq}
                  activeExplorerPreviewPath={
                    previewFile?.sessionId === activeSession.id
                      ? previewFile.explorerPath ?? null
                      : null
                  }
                  onSetProjectRootDir={(nextRoot) => {
                    setLastTurnInspection(null);
                    setWorkspace((prev) => ({
                      ...prev,
                      settings: {
                        ...prev.settings,
                        projectTools: {
                          enabled: prev.settings.projectTools?.enabled ?? false,
                          runCheckEnabled: prev.settings.projectTools?.runCheckEnabled ?? false,
                          rootDir: nextRoot,
                        },
                      },
                    }));
                  }}
                  onPreviewProjectFile={({ path: relPath, content }) => {
                    const artifact: GeneratedFileArtifact = {
                      id: `proj_${relPath}`,
                      filename: relPath.split('/').pop() || relPath,
                      title: formatTitleFromFilename(relPath.split('/').pop() || relPath),
                      language: inferLanguageFromFilename(relPath),
                      content,
                      createdAt: Date.now(),
                    };
                    setPreviewFile((curr) =>
                      curr &&
                      curr.explorerPath === relPath &&
                      curr.sessionId === activeSession.id
                        ? null
                        : { file: artifact, sessionId: activeSession.id, explorerPath: relPath },
                    );
                  }}
                  onAttachProjectFile={(att) => {
                    setAttachedFiles((prev) => {
                      const withoutDup = prev.filter((item) => item.name !== att.name);
                      return [...withoutDup, att].slice(0, MAX_ATTACHED_FILES_PER_MESSAGE);
                    });
                  }}
                  budget={activeTurnBudget}
                  previewWarning={previewWarning}
                  excludedCandidates={activeInspection.excludedCandidates}
                  activeSessionId={activeSession.id}
                  taskGoal={activeSession.taskGoal}
                  onUpdateTaskGoal={handleUpdateTaskGoal}
                  memoryNotes={workspace.memoryNotes}
                  includedMemoryIds={activeInspection.includedMemoryIds}
                  memoryRetrievalEnabled={workspace.settings.memoryRetrievalEnabled}
                  onToggleMemoryRetrieval={(enabled) => {
                    setLastTurnInspection(null);
                    setWorkspace((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, memoryRetrievalEnabled: enabled },
                    }));
                  }}
                  hoveredSegment={hoveredSegment}
                  onHoverSegment={setHoveredSegment}
                  onOpenPromptInspector={() => setShowPromptInspector(true)}
                  measuredPromptTokens={measuredPromptTokensBySession[activeSession.id] ?? null}
                  workspaceFiles={workspace.workspaceFiles}
                  sessionFiles={activeSessionFiles}
                  allowAiFileEdits={workspace.settings.allowAiFileEdits}
                  onUploadWorkspaceFiles={handleUploadWorkspaceFiles}
                  onToggleWorkspaceFileLock={handleToggleWorkspaceFileLock}
                  onDeleteWorkspaceFile={handleDeleteWorkspaceFile}
                  onPreviewWorkspaceFile={(wf) =>
                    setPreviewFile({
                      file: workspaceFileToArtifact(wf),
                      sessionId: activeSession.id,
                      workspaceFileId: wf.id,
                    })
                  }
                  onPreviewSessionFile={(item) => {
                    if (item.kind === 'explored') {
                      void handleOpenProjectFileByPath(item.filename, activeSession.id);
                      return;
                    }
                    const artifact: GeneratedFileArtifact = item.artifact ?? {
                      id: `session_${item.kind}_${item.id}`,
                      filename: item.filename,
                      title: formatTitleFromFilename(item.filename),
                      language: item.language ?? inferLanguageFromFilename(item.filename),
                      content: item.content,
                      createdAt: item.createdAt ?? Date.now(),
                    };
                    setPreviewFile({
                      file: artifact,
                      sessionId: activeSession.id,
                    });
                  }}
                  onSaveSessionFileToWorkspace={(item) => {
                    const artifact: GeneratedFileArtifact = item.artifact ?? {
                      id: `session_${item.kind}_${item.id}`,
                      filename: item.filename,
                      title: formatTitleFromFilename(item.filename),
                      language: item.language ?? inferLanguageFromFilename(item.filename),
                      content: item.content,
                      createdAt: item.createdAt ?? Date.now(),
                    };
                    handleSaveArtifactToWorkspaceFiles(artifact);
                  }}
                  onOpenFileSettings={() => {
                    setRequestedSettingsCategory((prev) => ({
                      category: 'tools',
                      seq: (prev?.seq ?? 0) + 1,
                    }));
                    setActiveOverlay('settings');
                  }}
                  width={rightPanelWidth}
                  maxWidth={useFloatingRightSlot ? maxCompactWidth : undefined}
                  height={useFloatingRightSlot ? effectiveCompactHeight : undefined}
                  minHeight={COMPACT_SIDEBAR_MIN_HEIGHT}
                  maxHeight={useFloatingRightSlot ? maxCompactHeight : undefined}
                  onResizeWidth={
                    isCompactViewport
                      ? undefined
                      : useFloatingRightSlot
                        ? (w) => handleResizeCompactDimensions({ width: w })
                        : handleResizeRightSidebar
                  }
                  onResizeHeight={
                    useFloatingRightSlot
                      ? (h) => handleResizeCompactDimensions({ height: h })
                      : undefined
                  }
                  onResizeDimensions={
                    useFloatingRightSlot ? handleResizeCompactDimensions : undefined
                  }
                />
              ) : null;

              const chatPaneNode = (
                  <ChatView
                    hideTopHeader
                    mode={currentTab === 'agent' ? 'agent' : 'chat'}
                    username={workspace.settings.userProfile?.username}
                projectRootDir={workspace.settings.projectTools?.rootDir ?? ''}
                projectToolsEnabled={Boolean(workspace.settings.projectTools?.enabled)}
                onUpdateProjectTools={(next) => {
                  setLastTurnInspection(null);
                  setWorkspace((prev) => ({
                    ...prev,
                    settings: {
                      ...prev.settings,
                      projectTools: {
                        enabled: next.enabled,
                        rootDir: next.rootDir,
                        runCheckEnabled: prev.settings.projectTools?.runCheckEnabled ?? false,
                      },
                    },
                  }));
                }}
                workspaceFiles={workspace.workspaceFiles}
                codeRunnerEnabled={Boolean(workspace.settings.codeRunnerEnabled)}
                onToggleCodeRunner={(enabled) => {
                  setLastTurnInspection(null);
                  setWorkspace((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, codeRunnerEnabled: enabled },
                  }));
                }}
                onOpenFolderSidebar={() => {
                  setPreviewFile(null);
                  setWebAppPanelOpen(false);
                  setRightSidebarTab('explorer');
                  if (isCompactViewport) {
                    setMobileDrawer('right');
                  } else {
                    setSidebarLayout((prev) => ({ ...prev, rightOpen: true }));
                  }
                }}
                onOpenInferenceSettings={() => {
                  setRequestedSettingsCategory((prev) => ({
                    category: 'inference',
                    seq: (prev?.seq ?? 0) + 1,
                  }));
                  setActiveOverlay('settings');
                }}
                session={activeSession}
                models={workspace.models}
                activeModelId={workspace.activeModelId}
                onSelectActiveModel={handleSelectActiveModel}
                connectedLmModels={workspace.settings.connectedLmModels}
                selectedLmModel={workspace.settings.selectedLmModel}
                modelDisplayAliases={workspace.settings.modelDisplayAliases}
                modelIconOverrides={workspace.settings.modelIconOverrides}
                pinnedModels={workspace.settings.pinnedModels ?? []}
                hiddenModels={workspace.settings.hiddenModels ?? []}
                modelSortOrder={workspace.settings.modelSortOrder ?? 'default'}
                contextLimitOverride={getActiveContextLimitOverride(
                  activeModel,
                  workspace.settings,
                  detectedVramTotalBytes,
                )}
                onTogglePinModel={handleTogglePinModel}
                onSelectLmModel={handleSelectLmModel}
                effortLevel={workspace.settings.effortLevel}
                modelEffortOverrides={workspace.settings.modelEffortOverrides}
                chatWidth={workspace.settings.chatWidth ?? 'default'}
                chatMessageAlignment="right"
                latexEnabled={workspace.settings.latexRenderingEnabled ?? true}
                mergeToolUseAndThinking={true}
                compressedChatBar={workspace.settings.compressedChatBar === true}
                voiceDictationSettings={workspace.settings.voiceDictation}
                onChangeEffortLevel={(level) => {
                  setLastTurnInspection(null);
                  setWorkspace((prev) => ({
                    ...prev,
                    settings: {
                      ...prev.settings,
                      effortLevel: level,
                      modelEffortOverrides: setModelEffortOverride(
                        prev.settings.modelEffortOverrides,
                        prev.settings.selectedLmModel,
                        level,
                      ),
                    },
                  }));
                }}
                backendLabel={backendLabel}
                workerStatus={workerStatus}
                leftSidebarOpen={effectiveLeftOpen}
                onToggleLeftSidebar={handleToggleLeftSidebar}
                rightSidebarOpen={effectiveRightOpen}
                onToggleRightSidebar={handleToggleRightSidebar}
                composerText={composerText}
                onComposerTextChange={setComposerText}
                attachedFiles={attachedFiles}
                onAttachFiles={setAttachedFiles}
                attachedImages={attachedImages}
                onAttachImages={setAttachedImages}
                memoryRetrievalEnabled={workspace.settings.memoryRetrievalEnabled}
                onToggleMemoryRetrieval={(enabled) => {
                  setLastTurnInspection(null);
                  setWorkspace((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, memoryRetrievalEnabled: enabled },
                  }));
                }}
                localPermissionMode={workspace.settings.localPermissionMode ?? 'default'}
                onChangeLocalPermissionMode={(mode) => {
                  setWorkspace((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, localPermissionMode: mode },
                  }));
                }}
                isGenerating={generatingSessionId === activeSession.id}
                liveTokensPerSecond={
                  generatingSessionId === activeSession.id ? liveTokensPerSecond : null
                }
                hoveredSegment={hoveredSegment}
                onHoverSegment={setHoveredSegment}
                onSendMessage={(overrideText) => void handleSendMessage(overrideText)}
                onStopGeneration={handleStopGeneration}
                onNewSession={handleNewSession}
                onSummarizeSession={handleGenerateSessionSummary}
                onReviewSummaries={() => {
                  setRequestedMemoryFilter((prev) => ({
                    filter: 'summaries',
                    seq: (prev?.seq ?? 0) + 1,
                  }));
                  setCurrentTab('memory');
                }}
                onOpenSources={setActiveSources}
                onSaveAsNote={handleSaveReplyAsNote}
                activePreviewFileId={
                  previewFile && previewFile.sessionId === activeSession.id
                    ? previewFile.file.id
                    : null
                }
                onOpenFilePreview={(file) => {
                  setActiveSwarmInspector(null);
                  setPreviewFile((curr) =>
                    curr && curr.file.id === file.id && curr.sessionId === activeSession.id
                      ? null
                      : { file, sessionId: activeSession.id },
                  );
                }}
                onOpenLibraryImages={() => handleSelectTab('library')}
                onRegenerateGeneratedImage={(img, newSeed) =>
                  void handleRegenerateGeneratedImage(img, newSeed)
                }
                onEditGeneratedImage={(img) => {
                  setComposerText(`Edit image ${img.id}: `);
                }}
                onSaveGeneratedImageToProject={(img) =>
                  void handleSaveGeneratedImageToProject(img)
                }
                activeSwarmRunId={
                  hasActiveSwarm
                    ? (activeSwarmInspector?.runId ?? activeSwarmRuns[activeSwarmRuns.length - 1]?.id ?? null)
                    : null
                }
                onOpenSwarmInspector={(messageId, runId) => {
                  setPreviewFile(null);
                  setActiveSwarmInspector((curr) =>
                    curr &&
                    curr.sessionId === activeSession.id &&
                    curr.messageId === messageId &&
                    curr.runId === runId
                      ? null
                      : { sessionId: activeSession.id, messageId, runId },
                  );
                }}
                onOpenProjectFileByPath={(relPath) =>
                  void handleOpenProjectFileByPath(relPath, activeSession.id)
                }
                onOpenWebApp={(webappId) => {
                  const target = liveWebAppsRef.current.find((w) => w.id === webappId);
                  if (target) {
                    openWebAppInSidebar(target, true);
                  }
                }}
                onOpenDiffReview={(changes, initialPath) =>
                  setActiveDiffReview({ changes, initialPath })
                }
                workspaceFilenames={workspaceFilenames}
                onSaveArtifactToWorkspaceFiles={handleSaveArtifactToWorkspaceFiles}
                onRetryUserMessage={(msgId) => void handleRetryUserMessage(msgId)}
                onEditUserMessage={(msgId, nextPrompt) => void handleEditUserMessage(msgId, nextPrompt)}
                onBranchFromUserMessage={handleBranchFromUserMessage}
                onContinueMessage={(msgId) => void handleContinueMessage(msgId)}
                pendingToolApproval={
                  generatingSessionId === activeSession.id &&
                  pendingToolApproval &&
                  (!pendingToolApproval.sessionId ||
                    pendingToolApproval.sessionId === activeSession.id)
                    ? pendingToolApproval
                    : null
                }
                onResolveToolApproval={handleResolveToolApproval}
                queuedRequest={
                  queuedRequest && queuedRequest.sessionId === activeSession.id
                    ? queuedRequest
                    : null
                }
                hasQueuedRequestAnywhere={Boolean(queuedRequest)}
                onCancelQueuedRequest={handleCancelQueuedRequest}
                onSendQueuedNow={handleSendQueuedNow}
                onEditQueuedRequest={handleEditQueuedRequest}
              />
              );

              return (
                <>
                  <div
                    className={
                      isFloatingRightWindow
                        ? 'flex min-h-0 min-w-0 flex-1 flex-row overflow-hidden rounded-[14px] border border-[var(--lc-line)]/80 bg-[var(--lc-bg)] shadow-xs'
                        : 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-[var(--lc-line)]/80 bg-[var(--lc-bg)] shadow-xs'
                    }
                  >
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                      {chatPaneNode}
                    </div>
                    {useFloatingRightSlot && rightSidebarElement && (
                      <div
                        data-testid="floating-right-window-slot"
                        data-compact-position={compactPosition}
                        className={
                          !isRightSidebarVisuallyShown
                            ? 'hidden'
                            : `lowcon-sidebar-slide-in-right flex h-full shrink-0 py-5 pr-5 pl-2 ${
                                compactPosition === 'bottom-right'
                                  ? 'items-end'
                                  : compactPosition === 'middle-right'
                                    ? 'items-center'
                                    : 'items-start'
                              }`
                        }
                      >
                        {rightSidebarElement}
                      </div>
                    )}
                  </div>

                  {hasActiveSwarm ? (
                (() => {
                  const leftOccupiedWidth = effectiveLeftOpen ? sidebarLayout.leftWidth + 28 : 24;
                  const availableMainWidth = Math.max(380, viewportWidth - leftOccupiedWidth);
                  const effectiveSwarmWidth = Math.min(
                    swarmInspectorWidth,
                    Math.max(380, Math.floor(availableMainWidth * 0.62)),
                  );
                  const swarmPanelNode = (
                    <ErrorBoundary
                      inline
                      title="Sub-agent inspector encountered an error"
                      onClose={() => setActiveSwarmInspector(null)}
                    >
                      <SwarmInspectorPanel
                        runs={activeSwarmRuns}
                        initialRunId={activeSwarmInspector?.runId}
                        onClose={() => setActiveSwarmInspector(null)}
                        onOpenProjectFile={(relPath) => {
                          setActiveSwarmInspector(null);
                          void handleOpenProjectFileByPath(relPath, activeSession.id);
                        }}
                        onOpenFileDiff={
                          activeSwarmMessage?.fileChanges?.length
                            ? (relPath) => {
                                setActiveDiffReview({
                                  changes: activeSwarmMessage.fileChanges!,
                                  initialPath: relPath,
                                });
                              }
                            : undefined
                        }
                        width={isCompactViewport ? undefined : effectiveSwarmWidth}
                        onResizeWidth={isCompactViewport ? undefined : handleResizeSwarmInspector}
                        fullWidth={isCompactViewport}
                        latexEnabled={workspace.settings.latexRenderingEnabled ?? true}
                      />
                    </ErrorBoundary>
                  );
                  return isCompactViewport ? (
                    <div className="fixed inset-0 z-40 flex bg-[var(--lc-bg)]">
                      {swarmPanelNode}
                    </div>
                  ) : (
                    swarmPanelNode
                  );
                })()
              ) : hasActivePreview ? (
                (() => {
                  const matchedWorkspaceFile = previewFile!.workspaceFileId
                    ? workspace.workspaceFiles.find((wf) => wf.id === previewFile!.workspaceFileId)
                    : undefined;
                  const displayedPreviewFile = matchedWorkspaceFile
                    ? workspaceFileToArtifact(matchedWorkspaceFile)
                    : previewFile!.file;
                  const leftOccupiedWidth = effectiveLeftOpen ? sidebarLayout.leftWidth + 28 : 24;
                  const availableMainWidth = Math.max(
                    FILE_PREVIEW_MIN_WIDTH,
                    viewportWidth - leftOccupiedWidth,
                  );
                  const effectiveDesktopPreviewWidth = Math.min(
                    filePreviewWidth,
                    Math.max(FILE_PREVIEW_MIN_WIDTH, Math.floor(availableMainWidth * 0.56)),
                  );
                  const previewPanelNode = (
                    <ErrorBoundary
                      inline
                      title="File preview encountered an error"
                      onClose={() => setPreviewFile(null)}
                    >
                      <FilePreviewPanel
                        file={displayedPreviewFile}
                        onClose={() => setPreviewFile(null)}
                        width={isCompactViewport ? undefined : effectiveDesktopPreviewWidth}
                        onResizeWidth={isCompactViewport ? undefined : handleResizeFilePreview}
                        fullWidth={isCompactViewport}
                        latexEnabled={workspace.settings.latexRenderingEnabled ?? true}
                        isInWorkspaceFiles={
                          Boolean(matchedWorkspaceFile) ||
                          workspaceFilenames.has(displayedPreviewFile.filename.toLowerCase())
                        }
                        isLockedInWorkspace={matchedWorkspaceFile?.lockedByUser ?? false}
                        onToggleWorkspaceLock={
                          matchedWorkspaceFile
                            ? () =>
                                handleToggleWorkspaceFileLock(
                                  matchedWorkspaceFile.id,
                                  !matchedWorkspaceFile.lockedByUser,
                                )
                            : undefined
                        }
                        onSaveToWorkspaceFiles={
                          !matchedWorkspaceFile
                            ? () => handleSaveArtifactToWorkspaceFiles(displayedPreviewFile)
                            : undefined
                        }
                        onOpenInLocalhostTab={(f) => void handleOpenHtmlFileInLocalhost(f)}
                      />
                    </ErrorBoundary>
                  );
                  return isCompactViewport ? (
                    <div className="fixed inset-0 z-40 flex bg-[var(--lc-bg)]">
                      {previewPanelNode}
                    </div>
                  ) : (
                    previewPanelNode
                  );
                })()
              ) : null}
              {liveWebApps.length > 0 && (() => {
                const leftOccupiedWidth = effectiveLeftOpen ? sidebarLayout.leftWidth + 28 : 24;
                const availableMainWidth = Math.max(
                  WEBAPP_PANEL_MIN_WIDTH,
                  viewportWidth - leftOccupiedWidth,
                );
                const effectiveDesktopWebAppWidth = Math.min(
                  webAppPanelWidth,
                  Math.max(WEBAPP_PANEL_MIN_WIDTH, Math.floor(availableMainWidth * 0.62)),
                );
                const webAppPanelNode = (
                  <ErrorBoundary
                    inline
                    title="Web preview encountered an error"
                    onClose={() => setWebAppPanelOpen(false)}
                  >
                    <WebAppSidebarPanel
                      webApps={liveWebApps}
                      activeWebAppId={activeWebAppId}
                      onSelectWebApp={(id) => {
                        setActiveWebAppId(id);
                        setWebAppPanelOpen(true);
                      }}
                      onCloseWebApp={handleCloseWebApp}
                      onRestartWebApp={(app) => void handleRestartWebApp(app)}
                      onConsoleEntry={handleWebAppConsoleEntry}
                      onClearConsole={handleClearWebAppConsole}
                      width={isCompactViewport ? undefined : effectiveDesktopWebAppWidth}
                      onResizeWidth={isCompactViewport ? undefined : handleResizeWebAppPanel}
                      fullWidth={isCompactViewport}
                      hidden={!isWebAppVisuallyShown}
                    />
                  </ErrorBoundary>
                );
                if (isCompactViewport && isWebAppVisuallyShown) {
                  return (
                    <div className="fixed inset-0 z-40 flex bg-[var(--lc-bg)]">
                      {webAppPanelNode}
                    </div>
                  );
                }
                return webAppPanelNode;
              })()}
              {!useFloatingRightSlot && rightSidebarElement && (
                <div
                  className={
                    !isRightSidebarVisuallyShown
                      ? 'hidden'
                      : isCompactViewport
                        ? 'lowcon-sidebar-slide-in-right fixed inset-y-0 right-0 z-40 flex h-full shadow-2xl'
                        : 'lowcon-sidebar-slide-in-right flex h-full shrink-0'
                  }
                >
                  {rightSidebarElement}
                </div>
              )}
                </>
              );
            })()}

          {currentTab === 'models' && (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-[var(--lc-line)]/80 bg-[var(--lc-bg)] shadow-xs">
            <ErrorBoundary
              key="models-view-boundary"
              inline
              title="Models view encountered an error"
            >
            <ModelsView
              hideTopHeader
              models={workspace.models}
              activeModelId={workspace.activeModelId}
              workerStatus={workerStatus}
              globalContextOverride={workspace.settings.contextLimitOverride}
              contextLimitMode={workspace.settings.contextLimitMode}
              lmStudioEndpoint={workspace.settings.lmStudioEndpoint}
              activeBackendType={workspace.settings.activeBackendType}
              localGgufSettings={workspace.settings.localGguf}
              onUpdateLocalGgufSettings={(patch) => {
                setWorkspace((prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    localGguf: {
                      ...(prev.settings.localGguf ?? { modelsDir: '' }),
                      ...patch,
                    },
                  },
                }));
              }}
              onScanLocalGgufFolder={handleScanLocalGgufFolder}
              localImageSettings={workspace.settings.localImage}
              initialSectionTab={requestedModelsTab}
              onUpdateLocalImageSettings={(patch) => {
                setLastTurnInspection(null);
                setWorkspace((prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    localImage: {
                      ...(prev.settings.localImage ?? { enabled: false }),
                      ...patch,
                    },
                  },
                }));
              }}
              onBeforeLoadImageModel={async () => {
                await unloadLlmForImageServer();
                sdServerWarmRef.current = true;
              }}
              onDiscoveredImageModelsChange={setDiscoveredImageModels}
              ggufRuntimeStatus={ggufRuntimeStatus}
              isScanningGguf={isScanningGguf}
              ggufScanNotice={ggufScanNotice}
              availableMmprojFiles={availableMmprojFiles}
              modelDisplayAliases={workspace.settings.modelDisplayAliases}
              modelIconOverrides={workspace.settings.modelIconOverrides}
              pinnedModels={workspace.settings.pinnedModels}
              onUpdateModelIdentity={(targetKeyOrProfileId, patch) => {
                setLastTurnInspection(null);
                setWorkspace((prev) => {
                  const synced = syncModelIdentityUpdate(
                    {
                      models: prev.models,
                      modelDisplayAliases: prev.settings.modelDisplayAliases,
                      modelIconOverrides: prev.settings.modelIconOverrides,
                    },
                    {
                      targetKeyOrProfileId,
                      alias: patch.alias,
                      iconOrigin: patch.iconOrigin,
                    },
                  );
                  return {
                    ...prev,
                    models: synced.models,
                    settings: {
                      ...prev.settings,
                      modelDisplayAliases: synced.modelDisplayAliases,
                      modelIconOverrides: synced.modelIconOverrides,
                    },
                  };
                });
              }}
              onTogglePinModel={(canonicalModelKey) => {
                setWorkspace((prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    pinnedModels: togglePinnedModel(
                      prev.settings.pinnedModels,
                      canonicalModelKey,
                    ),
                  },
                }));
              }}
              leftSidebarOpen={effectiveLeftOpen}
              onToggleLeftSidebar={handleToggleLeftSidebar}
              onSelectActiveModel={handleSelectActiveModel}
              onLoadModel={handleLoadModel}
              onUnloadModel={handleUnloadModel}
              onAddModel={(profile) => {
                setWorkspace((prev) => ({
                  ...prev,
                  models: [...prev.models, profile],
                }));
                logger.info('models', `Added model profile ${profile.id}`);
              }}
              onUpdateModel={(modelId, patch) => {
                setLastTurnInspection(null);
                setWorkspace((prev) => {
                  const target = prev.models.find((m) => m.id === modelId);
                  if (typeof patch.name === 'string' && target?.backendType === 'lowcon_local') {
                    const synced = syncModelIdentityUpdate(
                      {
                        models: prev.models.map((m) =>
                          m.id === modelId ? { ...m, ...patch } : m,
                        ),
                        modelDisplayAliases: prev.settings.modelDisplayAliases,
                        modelIconOverrides: prev.settings.modelIconOverrides,
                      },
                      {
                        targetKeyOrProfileId: modelId,
                        alias: patch.name.trim() || null,
                      },
                    );
                    return {
                      ...prev,
                      models: synced.models,
                      settings: {
                        ...prev.settings,
                        modelDisplayAliases: synced.modelDisplayAliases,
                        modelIconOverrides: synced.modelIconOverrides,
                      },
                    };
                  }
                  return {
                    ...prev,
                    models: prev.models.map((m) => (m.id === modelId ? { ...m, ...patch } : m)),
                  };
                });
              }}
              onRemoveModel={(modelId) => {
                setWorkspace((prev) => {
                  const removed = prev.models.find((m) => m.id === modelId);
                  const remaining = prev.models.filter((m) => m.id !== modelId);
                  if (remaining.length === 0) return prev;
                  const nextActive =
                    prev.activeModelId === modelId ? remaining[0].id : prev.activeModelId;
                  if (removed?.backendType === 'lowcon_local') {
                    const canonicalKey = getCanonicalModelKey(removed);
                    const nextConnected = prev.settings.connectedLmModels.filter(
                      (id) => id !== canonicalKey && id !== modelId,
                    );
                    const nextSelected =
                      prev.settings.selectedLmModel === canonicalKey ||
                      prev.settings.selectedLmModel === modelId
                        ? (nextConnected[0] ?? '')
                        : prev.settings.selectedLmModel;
                    return {
                      ...prev,
                      models: remaining,
                      activeModelId: nextActive,
                      settings: {
                        ...prev.settings,
                        connectedLmModels: nextConnected,
                        selectedLmModel: nextSelected,
                      },
                    };
                  }
                  return { ...prev, models: remaining, activeModelId: nextActive };
                });
                logger.info('models', `Removed model profile ${modelId}`);
              }}
            />
            </ErrorBoundary>
            </div>
          )}

          {currentTab === 'library' && (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-[var(--lc-line)]/80 bg-[var(--lc-bg)] shadow-xs">
            <ErrorBoundary
              key="library-view-boundary"
              inline
              title="Library view encountered an error"
            >
            <LibraryView
              hideTopHeader
              images={imageLibrary}
              workspaceFiles={workspace.workspaceFiles}
              projectRootDir={workspace.settings.projectTools?.rootDir ?? ''}
              isGeneratingImage={isGeneratingImage}
              onRefreshImages={() => void refreshImageLibrary()}
              onDeleteImage={handleDeleteGeneratedImage}
              onRegenerateImage={handleRegenerateGeneratedImage}
              onEditImageInChat={(img) => {
                setCurrentTab('chat');
                setComposerText(`Edit image ${img.id}: `);
              }}
              onSaveImageToProject={handleSaveGeneratedImageToProject}
              onOpenImageModelSettings={() => {
                setRequestedModelsTab('image');
                setCurrentTab('models');
              }}
              onUploadWorkspaceFiles={handleUploadWorkspaceFiles}
              onPreviewWorkspaceFile={(file) => {
                setPreviewFile({
                  sessionId: activeSession?.id ?? '',
                  file: workspaceFileToArtifact(file),
                  workspaceFileId: file.id,
                });
                setCurrentTab('chat');
              }}
              onToggleWorkspaceFileLock={handleToggleWorkspaceFileLock}
              onDeleteWorkspaceFile={handleDeleteWorkspaceFile}
              leftSidebarOpen={effectiveLeftOpen}
              onToggleLeftSidebar={handleToggleLeftSidebar}
            />
            </ErrorBoundary>
            </div>
          )}

          {currentTab === 'memory' && (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-[var(--lc-line)]/80 bg-[var(--lc-bg)] shadow-xs">
            <ErrorBoundary
              key="memory-view-boundary"
              inline
              title="Memory view encountered an error"
            >
            <MemoryView
              hideTopHeader
              notes={workspace.memoryNotes}
              includedMemoryIds={activeInspection.includedMemoryIds}
              activeSessionId={workspace.activeSessionId}
              canSummarizeActiveSession={Boolean(
                activeSession?.messages.some(
                  (m) =>
                    (m.role === 'user' || m.role === 'assistant') &&
                    !m.isError &&
                    m.content.trim().length > 0,
                ),
              )}
              requestedFilter={requestedMemoryFilter}
              leftSidebarOpen={effectiveLeftOpen}
              onToggleLeftSidebar={handleToggleLeftSidebar}
              onGenerateSessionSummary={() => {
                handleGenerateSessionSummary();
              }}
              onCreateNote={handleCreateNote}
              onUpdateNote={handleUpdateNote}
              onDeleteNote={handleDeleteNote}
              onImportNotes={handleImportNotes}
            />
            </ErrorBoundary>
            </div>
          )}
        </main>
        </div>
      </div>

      {/* Floating Curved Overlays (Settings & Profile) */}
      <WorkspaceOverlayModal
        isOpen={activeOverlay === 'settings'}
        ariaLabel="Settings"
        testId="settings-overlay-dialog"
        maxWidthClass="max-w-[1260px]"
        onClose={() => setActiveOverlay(null)}
      >
        <ErrorBoundary
          inline
          title="Settings failed to load"
          onClose={() => setActiveOverlay(null)}
        >
        <SettingsView
          settings={workspace.settings}
          sessions={workspace.sessions}
          generatingSessionId={generatingSessionId}
          models={workspace.models}
          activeModel={activeModel}
          diagnosticEntries={diagnosticEntries}
          isTestingConnection={isTestingConnection}
          onClose={() => setActiveOverlay(null)}
          requestedCategory={requestedSettingsCategory}
          onUpdateSettings={(patch) => {
            setLastTurnInspection(null);
            setWorkspace((prev) => {
              const nextSettings = { ...prev.settings, ...patch };
              if (
                patch.modelDisplayAliases !== undefined ||
                patch.modelIconOverrides !== undefined
              ) {
                const synced = syncWorkspaceModelsWithSettingsIdentity(
                  prev.models,
                  nextSettings.modelDisplayAliases,
                  nextSettings.modelIconOverrides,
                );
                return {
                  ...prev,
                  models: synced.models,
                  settings: {
                    ...nextSettings,
                    modelDisplayAliases: synced.modelDisplayAliases,
                    modelIconOverrides: synced.modelIconOverrides,
                  },
                };
              }
              return {
                ...prev,
                settings: nextSettings,
              };
            });
          }}
          onPruneExpiredChatsNow={(period) => {
            const currentWs = workspaceRef.current;
            const res = pruneExpiredSessions(
              currentWs.sessions,
              currentWs.activeSessionId,
              period,
              createUuid,
              { protectedSessionId: generatingSessionId },
            );
            if (res.removedCount > 0) {
              setWorkspace((prev) => {
                const applied = pruneExpiredSessions(
                  prev.sessions,
                  prev.activeSessionId,
                  period,
                  createUuid,
                  { protectedSessionId: generatingSessionId },
                );
                if (applied.removedCount === 0) return prev;
                return {
                  ...prev,
                  sessions: applied.sessions,
                  activeSessionId: applied.activeSessionId,
                };
              });
              logger.info(
                'storage',
                `Deleted ${res.removedCount} expired chat session(s) under retention policy '${period}'.`,
              );
            }
            return res.removedCount;
          }}
          onSwitchBackend={handleSwitchBackend}
          onTestLmStudioConnection={handleTestLmStudioConnection}
          onSelectLmModel={handleSelectLmModel}
          ggufRuntimeStatus={ggufRuntimeStatus}
          detectedVramTotalBytes={detectedVramTotalBytes}
          isScanningGguf={isScanningGguf}
          ggufScanNotice={ggufScanNotice}
          onScanLocalGgufFolder={handleScanLocalGgufFolder}
          onRefreshGgufRuntime={refreshGgufRuntime}
          vaultModeActive={vaultModeActive}
          onLockVault={handleLockVault}
          onLockActiveVaultNow={() => void handleLockActiveVaultNow()}
          onDisableVaultEncryption={handleDisableVaultEncryption}
          onExportWorkspaceBackup={handleExportWorkspaceBackup}
          onParseWorkspaceBackup={handleParseWorkspaceBackup}
          onImportWorkspaceBackup={handleImportWorkspaceBackup}
          onClearDiagnostics={() => logger.clear()}
        />
        </ErrorBoundary>
      </WorkspaceOverlayModal>

      <WorkspaceOverlayModal
        isOpen={activeOverlay === 'profile'}
        ariaLabel="Profile"
        testId="profile-overlay-dialog"
        maxWidthClass="max-w-[1160px]"
        onClose={() => setActiveOverlay(null)}
      >
        <ErrorBoundary
          inline
          title="Profile failed to load"
          onClose={() => setActiveOverlay(null)}
        >
        <ProfileView
          profile={
            workspace.settings.userProfile ?? {
              username: '',
              customSystemPrompt: '',
            }
          }
          tokenUsage={workspace.tokenUsage ?? createEmptyTokenUsage()}
          activeAccountId={activeAccountId}
          accounts={accounts}
          isUrlPinnedAccount={Boolean(urlPinnedAccountId)}
          onSwitchAccount={(id) => void handleSwitchAccount(id)}
          onCreateAccount={handleCreateAccount}
          onResetAccount={handleResetAccount}
          onClose={() => setActiveOverlay(null)}
          onUpdateProfile={(patch) => {
            setLastTurnInspection(null);
            setWorkspace((prev) => ({
              ...prev,
              settings: {
                ...prev.settings,
                userProfile: {
                  username: prev.settings.userProfile?.username ?? '',
                  customSystemPrompt: prev.settings.userProfile?.customSystemPrompt ?? '',
                  ...(prev.settings.userProfile ?? {}),
                  ...patch,
                },
              },
            }));
          }}
        />
        </ErrorBoundary>
      </WorkspaceOverlayModal>

      {/* Modals */}
      <CreateProjectModal
        open={showCreateProjectModal}
        onClose={() => setShowCreateProjectModal(false)}
        onCreateProject={handleCreateAgentProject}
      />

      <PromptInspectorModal
        isOpen={showPromptInspector}
        inspection={activeInspection}
        onClose={() => setShowPromptInspector(false)}
      />

      <SourcesModal sources={activeSources} onClose={() => setActiveSources(null)} />

      <DiffReviewModal
        isOpen={Boolean(activeDiffReview)}
        fileChanges={activeDiffReview?.changes ?? []}
        initialSelectedPath={activeDiffReview?.initialPath}
        onClose={() => setActiveDiffReview(null)}
        onOpenProjectFile={(relPath) =>
          void handleOpenProjectFileByPath(relPath, activeSession?.id)
        }
      />

      <CommandPaletteModal
        open={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        sessions={workspace.sessions}
        activeSessionId={activeSession?.id ?? workspace.activeSessionId}
        currentTab={currentTab}
        onSelectSession={(sessionId) => {
          handleSelectSession(sessionId);
          setActiveOverlay(null);
        }}
        onSelectTab={handleSelectTab}
        onNewChat={() => createSessionForMode('chat')}
        onNewAgentTask={() => createSessionForMode('agent')}
        onToggleLeftSidebar={handleToggleLeftSidebar}
        onToggleRightSidebar={handleToggleRightSidebar}
        onExportBackup={handleExportWorkspaceBackup}
      />
    </div>
  );
};

export default App;
