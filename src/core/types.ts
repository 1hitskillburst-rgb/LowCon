import type { ModelOrigin } from './modelNames';

export type BackendType =
  | 'lowcon_local'
  | 'lm_studio'
  | 'ollama'
  | 'llama_cpp'
  | 'koboldcpp'
  | 'jan'
  | 'custom_local';

export type NavigationTab =
  | 'chat'
  | 'agent'
  | 'library'
  | 'models'
  | 'memory'
  | 'settings'
  | 'profile';

export type SessionKind = 'chat' | 'agent';

export type MessageRole = 'user' | 'assistant' | 'system';

export type ChatTemplateType = 'ChatML' | 'Llama3' | 'Llama2' | 'Mistral' | 'Gemma' | 'Raw';

export type DiagnosticLevel = 'disabled' | 'minimal_redacted' | 'debug_redacted';

export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh';

export type ChatWidthPreset = 'default' | 'medium' | 'wide' | 'fill';
export type ChatMessageAlignment = 'left' | 'right';
export type CompactSidebarPosition = 'top-right' | 'middle-right' | 'bottom-right';
export type ChatRetentionPeriod = 'forever' | '365d' | '180d' | '90d' | '30d' | '7d' | '1d';

export type PromptEffortPrompts = Record<EffortLevel, string>;

export type ContextSegmentKey =
  | 'core'
  | 'task'
  | 'mem'
  | 'recent'
  | 'tpl'
  | 'free'
  | 'out'
  | 'safe';

export type CandidateKind =
  | 'core_instruction'
  | 'current_user_message'
  | 'pinned_fact'
  | 'task_state'
  | 'retrieved_memory'
  | 'conversation_turn'
  | 'summary'
  | 'metadata'
  | 'template_overhead';

export interface ContextSegment {
  key: ContextSegmentKey;
  name: string;
  description: string;
  tokens: number;
  color: string;
  isHeld: boolean;
  isFree: boolean;
}

export interface BudgetPartition {
  modelLimit: number;
  promptBudget: number;
  outputReserve: number;
  safetyMargin: number;
}

export interface TurnContextBudget {
  totalLimit: number;
  segments: ContextSegment[];
  compactedToolRounds?: number;
}

export interface SectionTokenBreakdown {
  segmentKey: ContextSegmentKey;
  name: string;
  tokens: number;
  description: string;
}

export interface IncludedItem {
  id: string;
  kind: CandidateKind;
  label: string;
  tokens: number;
  sourceRef?: string;
}

export interface ExcludedCandidate {
  id: string;
  kind: CandidateKind;
  label: string;
  estimatedTokens: number;
  reason: string;
}

export interface ToolFunctionDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolDefinition {
  type: 'function';
  function: ToolFunctionDefinition;
}

export interface ToolCallRecord {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface GeneratedFileArtifact {
  id: string;
  filename: string;
  title: string;
  language: string;
  content: string;
  createdAt: number;
  updatedAt?: number;
  isEdited?: boolean;
}

export interface AttachedFileAttachment {
  name: string;
  content: string;
}

export interface AttachedImageAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  width?: number;
  height?: number;
  sizeBytes: number;
}

export type WorkspaceFileSource = 'upload' | 'chat' | 'ai';

export interface WorkspaceFile {
  id: string;
  filename: string;
  title: string;
  language: string;
  content: string;
  sizeBytes: number;
  createdAt: number;
  updatedAt: number;
  lockedByUser: boolean;
  source: WorkspaceFileSource;
}

export interface StructuredChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  imageUrls?: string[];
  tool_calls?: ToolCallRecord[];
  tool_call_id?: string;
  name?: string;
}

export interface PromptInspection {
  exactRenderedPrompt: string;
  structuredMessages: StructuredChatMessage[];
  tools?: ToolDefinition[];
  totalTokens: number;
  isExactCount: boolean;
  tokenizerName: string;
  templateType: ChatTemplateType;
  budgetPartition: BudgetPartition;
  remainingCapacity: number;
  sections: SectionTokenBreakdown[];
  includedItems: IncludedItem[];
  excludedCandidates: ExcludedCandidate[];
  includedMemoryIds: string[];
  /** Sticky turn-ID watermark for chunked Stage 3 trimming (keeps KV-cache prefix stable across turns). */
  nextTrimBeforeTurnId?: string;
}

export type AgentPlanStepStatus = 'pending' | 'in_progress' | 'done' | 'failed' | 'skipped';

export interface AgentPlanStep {
  title: string;
  status: AgentPlanStepStatus;
}

export type AgentActionKind =
  | 'read'
  | 'list'
  | 'search'
  | 'edit'
  | 'write'
  | 'command'
  | 'webapp'
  | 'memory'
  | 'calc'
  | 'mcp'
  | 'error'
  | 'denied'
  | 'other';

export interface AgentActionEntry {
  id: string;
  kind: AgentActionKind;
  verb: string;
  label: string;
  path?: string;
  lineRange?: string;
  ext?: string;
  addedLines?: number;
  removedLines?: number;
  command?: string;
  cwd?: string;
  output?: string;
  exitCode?: number | null;
  webappId?: string;
  webappUrl?: string;
  status?: 'running' | 'ok' | 'failed' | 'denied';
}

export interface WebAppConsoleEntry {
  level: 'error' | 'warning';
  message: string;
  source?: string;
  line?: number;
  timestamp: number;
}

export interface LiveWebAppSession {
  id: string;
  title: string;
  command: string;
  rootDir: string;
  port: number;
  host?: string;
  entryPath: string;
  baseUrl: string;
  url: string;
  status: 'starting' | 'running' | 'stopped' | 'error';
  startedAt: number;
  exitCode?: number | null;
  error?: string | null;
  logs: string[];
  consoleEntries?: WebAppConsoleEntry[];
  sessionId?: string;
}

export interface MessageFileChange {
  id: string;
  path: string;
  action: 'created' | 'modified';
  addedLines: number;
  removedLines: number;
  diffText: string;
  contentPreview?: string;
}

export interface SwarmRunSubtaskRecord {
  id: string;
  title: string;
  mode: 'read_only' | 'edit';
  instructions: string;
  targetFiles: string[];
  status: 'pending' | 'running' | 'ok' | 'failed' | 'cancelled';
  startedAt?: number;
  durationMs?: number;
  workerThinking?: string;
  summary: string;
  filesModified: string[];
  actionEntries: AgentActionEntry[];
  error?: string;
}

export interface SwarmRunRecord {
  id: string;
  workerModelId: string;
  workerDisplayName: string;
  /** Whether the planner explicitly picked this worker, Auto fell back, or user pinned it manually. */
  workerSelectionSource?: 'planner' | 'fallback' | 'manual';
  workerSelectionReason?: string;
  backendType: BackendType;
  phase:
    | 'unloading_planner'
    | 'loading_worker'
    | 'running_tasks'
    | 'reloading_planner'
    | 'done'
    | 'failed'
    | 'cancelled';
  phaseLabel: string;
  startedAt: number;
  durationMs?: number;
  /** Character offset in the parent assistant message content where this subagent batch was dispatched. */
  contentOffset?: number;
  subtasks: SwarmRunSubtaskRecord[];
}

export type WorkTimelineItem =
  | { kind: 'thinking'; id: string; text: string }
  | { kind: 'tool'; entryId: string };

export interface ChatMessage {
  id: string;
  role: MessageRole;
  authorName: string;
  createdAt: number;
  modelInfo?: string;
  modelName?: string;
  modelOrigin?: ModelOrigin;
  content: string;
  thinkingContent?: string;
  thinkingDurationMs?: number;
  thinkingStartedAt?: number;
  isThinkingActive?: boolean;
  tokensPerSecond?: number;
  stopReason?: 'done' | 'max_tokens' | 'stop_sequence' | 'tool_calls';
  aside?: string;
  sources: string[];
  turnBudget?: TurnContextBudget;
  generatedFiles?: GeneratedFileArtifact[];
  generatedImages?: GeneratedImageArtifact[];
  attachedFiles?: AttachedFileAttachment[];
  attachedImages?: AttachedImageAttachment[];
  toolActivity?: string[];
  actionEntries?: AgentActionEntry[];
  /** Chronological interleaved sequence of thinking segments and tool action entry IDs. */
  workTimeline?: WorkTimelineItem[];
  fileChanges?: MessageFileChange[];
  swarmRuns?: SwarmRunRecord[];
  planSteps?: AgentPlanStep[];
  isError?: boolean;
  tokenCount?: number;
}

export interface AgentProject {
  id: string;
  name: string;
  rootDir: string;
  createdAt: number;
  updatedAt?: number;
}

export interface Session {
  id: string;
  kind?: SessionKind;
  projectId?: string;
  title: string;
  subtitle: string;
  createdAt: number;
  updatedAt: number;
  isPinned?: boolean;
  taskGoal?: string;
  activePlan?: AgentPlanStep[];
  /** Sticky KV-cache watermark: ID of oldest unpinned turn kept after last chunk trim. */
  trimmedBeforeTurnId?: string;
  messages: ChatMessage[];
}

export interface MemoryNote {
  id: string;
  sessionId?: string;
  title: string;
  content: string;
  sourceReference: string;
  sourceMessageIds: string[];
  /** Optional explicit #tags (in addition to inline #tags parsed from content). */
  tags?: string[];
  isPinned: boolean;
  isSummary: boolean;
  isDisabled: boolean;
  userApproved: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface GgufEffortSupport {
  supportsThinking: boolean;
  supportsReasoningEffort: boolean;
  allowedReasoningEfforts?: string[];
  supportsEnableThinking: boolean;
  enableThinkingDefault?: boolean;
  supportsMediumEffort: boolean;
}

export interface GgufMoeInfo {
  isMoe: boolean;
  expertCount?: number;
  expertUsedCount?: number;
  hasPleTable?: boolean;
}

export interface GgufKvGeometry {
  blockCount: number;
  headCountKv: number;
  keyLength: number;
  valueLength: number;
  /** Optional hybrid / sliding-window attention metadata (e.g. Gemma 4). */
  globalLayerCount?: number;
  globalHeadCountKv?: number;
  swaLayerCount?: number;
  swaHeadCountKv?: number;
  swaWindow?: number;
  swaKeyLength?: number;
  swaValueLength?: number;
}

export interface ModelProfile {
  id: string;
  name: string;
  filePath: string;
  localFilePath?: string;
  mmprojPath?: string;
  mmprojSizeBytes?: number;
  kvGeometry?: GgufKvGeometry;
  moeInfo?: GgufMoeInfo;
  effortSupport?: GgufEffortSupport;
  backendType: BackendType;
  architecture: string;
  quantization: string;
  contextLimit: number;
  contextOverride?: number;
  chatTemplate: ChatTemplateType;
  fileSizeBytes: number;
  tensorCount?: number;
  ramFootprintMb?: number;
}

export type ThemePresetId =
  | 'white'
  | 'gray'
  | 'black'
  | 'codex'
  | 'claude_code'
  | 'github_dark'
  | 'tokyo_night'
  | 'catppuccin_mocha'
  | 'dracula'
  | 'nord'
  | 'gruvbox_dark'
  | 'solarized_light'
  | 'custom';

export type FontFamilyPresetId =
  | 'system'
  | 'inter'
  | 'plus_jakarta_sans'
  | 'dm_sans'
  | 'comfortaa'
  | 'cormorant_garamond'
  | 'lora'
  | 'merriweather'
  | 'jetbrains_mono';

export interface ThemeSettings {
  preset: ThemePresetId;
  bg: string;
  surface: string;
  sidebar: string;
  accent: string;
}

export interface UserProfileSettings {
  username: string;
  customSystemPrompt: string;
  avatarDataUrl?: string;
  avatarColor?: string;
}

export interface TokenUsageHistory {
  totalLifetimeTokens: number;
  dailyTokens: Record<string, number>;
}

export interface ProjectToolsSettings {
  enabled: boolean;
  rootDir: string;
  runCheckEnabled: boolean;
}

export type GgufFlashAttentionMode = 'auto' | 'on' | 'off';

export type GgufKvCacheType = 'f16' | 'q8_0' | 'q4_0';

export type GpuLayersSetting = 'auto' | number;

export type GgufRuntimeFamily = 'standard' | 'prism' | 'dory' | 'loyal';

export interface LocalGgufModelLoadSettings {
  flashAttention?: GgufFlashAttentionMode;
  cacheTypeK?: GgufKvCacheType;
  cacheTypeV?: GgufKvCacheType;
  contextLength?: number;
  gpuLayers?: GpuLayersSetting;
  threads?: number;
  batchSize?: number;
  ubatchSize?: number;
  draftModelPath?: string;
  runtimePath?: string;
  extraArgs?: string;
}

export interface LocalGgufSettings {
  modelsDir: string;
  llamaServerPath?: string;
  gpuLayers?: number;
  flashAttention?: GgufFlashAttentionMode;
  cacheTypeK?: GgufKvCacheType;
  cacheTypeV?: GgufKvCacheType;
  threads?: number;
  batchSize?: number;
  ubatchSize?: number;
  extraArgs?: string;
  modelLoadOverrides?: Record<string, LocalGgufModelLoadSettings>;
}

export interface LocalImageModelOverride {
  textEncoderPath?: string;
  visionProjectorPath?: string;
  vaePath?: string;
  steps?: number;
  cfgScale?: number;
  sigmas?: string;
}

export interface LocalImageSettings {
  enabled: boolean;
  sdServerPath?: string;
  modelsDir?: string;
  selectedModelId?: string;
  defaultWidth?: number;
  defaultHeight?: number;
  defaultSteps?: number;
  defaultCfgScale?: number;
  diffusionFlashAttn?: boolean;
  offloadTextEncoderToCpu?: boolean;
  vaeTiling?: boolean;
  threads?: number;
  modelOverrides?: Record<string, LocalImageModelOverride>;
}

export interface LocalImageModelProfile {
  id: string;
  name: string;
  filePath: string;
  relativePath: string;
  filename: string;
  kind: 'diffusion' | 'checkpoint';
  sizeBytes: number;
  textEncoderPath?: string;
  textEncoderSource?: 'image_dir' | 'llm_dir' | 'manual';
  visionProjectorPath?: string;
  visionProjectorSource?: 'image_dir' | 'llm_dir' | 'manual';
  vaePath?: string;
  isTurbo: boolean;
  isDistilled?: boolean;
  defaultSigmas?: string;
  defaultSteps: number;
  defaultCfgScale: number;
  needsTextEncoder: boolean;
  needsVae: boolean;
}

export interface GeneratedImageArtifact {
  id: string;
  filename: string;
  url: string;
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  steps: number;
  cfgScale: number;
  seed: number;
  sigmas?: string;
  modelId?: string;
  modelName?: string;
  createdAt: number;
  sizeBytes: number;
  sessionId?: string;
  messageId?: string;
  generationMs?: number;
  isEdit?: boolean;
  sourceImageId?: string;
}

export interface SwarmSettings {
  enabled: boolean;
  workerModelId: string;
  maxWorkersPerBatch?: number;
  maxWorkerToolRounds?: number;
}

export type VoiceDictationMode = 'auto' | 'local_whisper' | 'browser';

export type WebSearchProvider = 'duckduckgo' | 'searxng';

export interface WebSearchSettings {
  enabled: boolean;
  provider: WebSearchProvider;
  searxngEndpoint: string;
  allowPageFetch: boolean;
}

export interface VoiceDictationSettings {
  mode: VoiceDictationMode;
  whisperCliPath?: string;
  whisperModelPath?: string;
  selectedLocalModel?: string;
  language?: string;
}

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpServerConfig {
  id: string;
  name: string;
  endpoint: string;
  enabled: boolean;
  requireApproval?: boolean;
  tools: McpToolDescriptor[];
  lastStatus?: string;
}

export interface PendingToolApproval {
  id: string;
  sessionId?: string;
  toolName: string;
  kind:
    | 'write_project_file'
    | 'edit_project_file'
    | 'delete_project_file'
    | 'delete_directory'
    | 'delete_file'
    | 'create_directory'
    | 'move_project_file'
    | 'copy_project_file'
    | 'revert_project_changes'
    | 'run_check'
    | 'preview_webapp'
    | 'mcp_tool';
  summary: string;
  targetLabel: string;
  detailPreview?: string;
  diffPreview?: string;
  changeSummary?: string;
  serverName?: string;
}

export type LocalPermissionMode = 'request_review' | 'default' | 'auto' | 'turbo';

export type ModelSortOrder =
  | 'default'
  | 'best_fit'
  | 'provider'
  | 'size_asc'
  | 'size_desc'
  | 'name';

export type ContextLimitMode = 'manual' | 'auto';

export interface AppSettings {
  outputReservePct: number;
  safetyMarginPct: number;
  contextLimitOverride: number;
  contextLimitMode?: ContextLimitMode;
  memoryRetrievalEnabled: boolean;
  diagnosticLevel: DiagnosticLevel;
  lmStudioEndpoint: string;
  providerEndpoints?: Partial<Record<BackendType, string>>;
  activeBackendType: BackendType;
  connectedLmModels: string[];
  selectedLmModel: string;
  pinnedModels?: string[];
  hiddenModels?: string[];
  modelSortOrder?: ModelSortOrder;
  modelDisplayAliases?: Record<string, string>;
  modelIconOverrides?: Record<string, ModelOrigin>;
  allowAiFileEdits: boolean;
  codeRunnerEnabled?: boolean;
  localPermissionMode?: LocalPermissionMode;
  connectionStatus: string;
  storageNamespace: string;
  theme?: ThemeSettings;
  fontFamily?: FontFamilyPresetId;
  fontSize?: number;
  chatWidth?: ChatWidthPreset;
  chatMessageAlignment?: ChatMessageAlignment;
  chatRetentionPeriod?: ChatRetentionPeriod;
  latexRenderingEnabled?: boolean;
  mergeToolUseAndThinking?: boolean;
  floatingRightSidebar?: boolean;
  compactSidebarPosition?: CompactSidebarPosition;
  compressedChatBar?: boolean;
  effortLevel: EffortLevel;
  modelEffortOverrides?: Record<string, EffortLevel>;
  promptEffortEnabled: boolean;
  promptEffortPrompts: PromptEffortPrompts;
  expandReplyToFreeContext?: boolean;
  autoContinueOnMaxTokens?: boolean;
  thinkingGuardEnabled?: boolean;
  userProfile?: UserProfileSettings;
  projectTools?: ProjectToolsSettings;
  localGguf?: LocalGgufSettings;
  localImage?: LocalImageSettings;
  swarm?: SwarmSettings;
  voiceDictation?: VoiceDictationSettings;
  webSearch?: WebSearchSettings;
  mcpServers?: McpServerConfig[];
}

declare global {
  interface Window {
    lowconDesktop?: {
      isDesktop: boolean;
      platform: string;
      pickDirectory?: (options?: { title?: string }) => Promise<string | null>;
      setTitleBarTheme?: (theme: { symbolColor: string; backgroundColor: string }) => Promise<void>;
      writeClipboard?: (text: string) => Promise<boolean>;
      onWebAppConsole?: (
        cb: (entry: {
          origin: string;
          level: 'error' | 'warning';
          message: string;
          source?: string;
          line?: number;
          timestamp: number;
        }) => void,
      ) => () => void;
    };
  }
}

export type WorkerStatus =
  | { state: 'unloaded' }
  | { state: 'loading'; modelId: string; modelName: string }
  | { state: 'loaded'; modelId: string; modelName: string; backend: BackendType; contextLimit: number }
  | { state: 'generating'; modelId: string; modelName: string; sessionId: string }
  | { state: 'error'; message: string };

export interface DiagnosticEntry {
  id: string;
  timestamp: number;
  level: 'INFO' | 'WARN' | 'ERROR';
  module: string;
  message: string;
}

export interface PersistedWorkspace {
  version: number;
  sessions: Session[];
  activeSessionId: string;
  activeAgentSessionId?: string;
  agentProjects?: AgentProject[];
  models: ModelProfile[];
  activeModelId: string;
  memoryNotes: MemoryNote[];
  workspaceFiles: WorkspaceFile[];
  settings: AppSettings;
  tokenUsage?: TokenUsageHistory;
}

export const THEME_COLORS = {
  ink: '#161B26',
  ink2: '#444D5C',
  mute: '#778091',
  line: '#D3D8DF',
  bg: '#F7F8F9',
  side: '#E8EBEF',
  panel: '#EEF0F3',
  blue: '#2A3FE0',
  blue2: '#8F9CF3',
  hl: '#F2D452',
  grey: '#AAB2BF',
  green: '#1D7A4E',
  white: '#FFFFFF',
  hover: '#DDE1E7',
  hold: '#C6CCD6',
  danger: '#D9383A',
  segFree: '#EAEEF2',
} as const;

export function getEffectiveContextLimit(
  model: ModelProfile | undefined,
  globalOverride: number,
): number {
  if (!model) return Math.max(256, globalOverride);
  const modelLimit = model.contextOverride ?? model.contextLimit;
  return Math.max(256, Math.min(modelLimit, globalOverride));
}
