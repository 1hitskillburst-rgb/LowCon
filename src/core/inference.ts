import { estimateTokensConservative } from './context';
import { toUpstreamOpenAiMessages } from './imageAttachments';
import { isInProcessTestProfile } from './localProviders';
import { filterVisibleLmModels } from './modelNames';
import {
  COPY_PROJECT_FILE_TOOL_NAME,
  CREATE_DIRECTORY_TOOL_NAME,
  DELETE_DIRECTORY_TOOL_NAME,
  DELETE_PROJECT_FILE_TOOL_NAME,
  EDIT_PROJECT_FILE_TOOL_NAME,
  FIND_FILES_TOOL_NAME,
  GIT_DIFF_TOOL_NAME,
  GIT_LOG_TOOL_NAME,
  GIT_STATUS_TOOL_NAME,
  INSPECT_MEDIA_TOOL_NAME,
  LIST_FILES_TOOL_NAME,
  MOVE_PROJECT_FILE_TOOL_NAME,
  READ_FILE_LINES_TOOL_NAME,
  READ_FILES_BATCH_TOOL_NAME,
  REVERT_PROJECT_CHANGES_TOOL_NAME,
  RUN_CHECK_TOOL_NAME,
  SEARCH_IN_FILES_TOOL_NAME,
  UPDATE_PLAN_TOOL_NAME,
  WRITE_PROJECT_FILE_TOOL_NAME,
} from './localTools';
import { isLocalEndpoint, normalizeApiEndpoint, type DiagnosticLogger } from './privacy';
import {
  CALCULATE_TOOL_NAME,
  DELETE_FILE_TOOL_NAME,
  DELETE_MEMORY_TOOL_NAME,
  EDIT_FILE_TOOL_NAME,
  hasExplicitWorkspaceFileSaveIntent,
  LIST_WORKSPACE_FILES_TOOL_NAME,
  READ_ATTACHED_CHUNK_TOOL_NAME,
  SAVE_MEMORY_TOOL_NAME,
  SAVE_WORKSPACE_FILE_TOOL_NAME,
  SEARCH_ATTACHED_FILE_TOOL_NAME,
  SEARCH_MEMORY_TOOL_NAME,
  UPDATE_MEMORY_TOOL_NAME,
} from './tier1Tools';
import {
  CREATE_FILE_TOOL_NAME,
  normalizeToolArgumentsJsonString,
  parseToolArgumentsJson,
} from './tools';
import type {
  BackendType,
  ChatTemplateType,
  EffortLevel,
  GgufFlashAttentionMode,
  GgufKvCacheType,
  GgufEffortSupport,
  GgufKvGeometry,
  GgufMoeInfo,
  GgufRuntimeFamily,
  GpuLayersSetting,
  ModelProfile,
  StructuredChatMessage,
  ToolCallRecord,
  ToolDefinition,
  WorkerStatus,
} from './types';

export interface DiscoveredGgufModel {
  id: string;
  name: string;
  filename: string;
  relativePath: string;
  modelPath: string;
  mmprojPath?: string;
  mmprojSizeBytes?: number;
  visionSupported: boolean;
  architecture: string;
  quantization: string;
  contextLength: number;
  fileSizeBytes: number;
  tensorCount?: number;
  kvGeometry?: GgufKvGeometry;
  moeInfo?: GgufMoeInfo;
  chatTemplate?: string;
  effortSupport?: GgufEffortSupport;
  inferredTemplateType: ChatTemplateType;
  shardCount: number;
}

export interface LocalGgufRuntimeStatus {
  ok?: boolean;
  runtimeFound: boolean;
  selectedRuntime: {
    binaryPath: string;
    source: string;
    backendVariant: string;
    runtimeFamily?: GgufRuntimeFamily;
    supportedFamilies?: GgufRuntimeFamily[];
    runtimeLabel?: string;
    envPathDirs: string[];
  } | null;
  candidates: Array<{
    binaryPath: string;
    source: string;
    backendVariant: string;
    runtimeFamily?: GgufRuntimeFamily;
    supportedFamilies?: GgufRuntimeFamily[];
    runtimeLabel?: string;
  }>;
  status: 'stopped' | 'starting' | 'ready' | 'error';
  pid: number | null;
  port: number | null;
  endpoint: string;
  modelPath: string;
  mmprojPath?: string;
  modelId: string;
  ctxSize: number;
  gpuLayers: number | string;
  flashAttention?: GgufFlashAttentionMode;
  cacheTypeK?: GgufKvCacheType;
  cacheTypeV?: GgufKvCacheType;
  threads?: number;
  batchSize?: number;
  ubatchSize?: number;
  draftModelPath?: string;
  extraArgs?: string;
  backendVariant: string;
  binaryPath?: string;
  runtimeFamily?: GgufRuntimeFamily;
  runtimeLabel?: string;
  lastError?: string;
  logs: string[];
}

export interface GenerationParams {
  exactRenderedPrompt: string;
  structuredMessages: StructuredChatMessage[];
  maxTokens: number;
  contextLength?: number;
  temperature: number;
  topP: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  repeatPenalty?: number;
  stopSequences: string[];
  lmStudioEndpoint?: string;
  selectedLmModel?: string;
  backendType?: BackendType;
  localFilePath?: string;
  mmprojPath?: string;
  gpuLayers?: GpuLayersSetting;
  flashAttention?: GgufFlashAttentionMode;
  cacheTypeK?: GgufKvCacheType;
  cacheTypeV?: GgufKvCacheType;
  threads?: number;
  batchSize?: number;
  ubatchSize?: number;
  draftModelPath?: string;
  extraArgs?: string;
  llamaServerPath?: string;
  reasoningEffort?: EffortLevel;
  tools?: ToolDefinition[];
  toolChoice?: 'auto' | 'none' | 'required';
  activeToolNames?: string[];
}

export interface GenerationProgress {
  totalTokens: number;
  tokensPerSecond: number;
  isThinking: boolean;
}

export type StreamStopReason = 'done' | 'max_tokens' | 'stop_sequence' | 'tool_calls';

export type StreamCallbacks = {
  onToken: (token: string) => void;
  onThinkingToken?: (token: string) => void;
  onToolCallDetected?: (toolName: string) => void;
  onProgress?: (progress: GenerationProgress) => void;
  onComplete: (
    totalTokens: number,
    stopReason: StreamStopReason,
    stats?: {
      tokensPerSecond: number;
      promptTokens?: number;
      toolCalls?: ToolCallRecord[];
    },
  ) => void;
  onCancelled: () => void;
  onError: (message: string) => void;
};

export interface DeltaToolCallChunk {
  index: number;
  id?: string;
  type?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

export interface ParsedSseResult {
  deltaContent?: string;
  deltaThinking?: string;
  deltaToolCalls?: DeltaToolCallChunk[];
  stopReason?: StreamStopReason;
  usageCompletionTokens?: number;
  usagePromptTokens?: number;
  timingsPredictedPerSecond?: number;
  error?: string;
}

function serializeToolArgsValue(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    try {
      return JSON.stringify(raw);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function normalizeToolCallChunks(raw: unknown): DeltaToolCallChunk[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: DeltaToolCallChunk[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as {
      index?: unknown;
      id?: unknown;
      type?: unknown;
      function?: { name?: unknown; arguments?: unknown };
    };
    const index =
      typeof rec.index === 'number' && Number.isInteger(rec.index) && rec.index >= 0
        ? rec.index
        : i;
    const serializedArgs = rec.function ? serializeToolArgsValue(rec.function.arguments) : undefined;
    out.push({
      index,
      ...(typeof rec.id === 'string' ? { id: rec.id } : {}),
      ...(typeof rec.type === 'string' ? { type: rec.type } : {}),
      ...(rec.function && typeof rec.function === 'object'
        ? {
            function: {
              ...(typeof rec.function.name === 'string' ? { name: rec.function.name } : {}),
              ...(serializedArgs !== undefined ? { arguments: serializedArgs } : {}),
            },
          }
        : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Parses a single Server-Sent Events line from an OpenAI-compatible stream.
 * Supports standard `delta.content`, `delta.tool_calls`, reasoning fields
 * (`reasoning_content` / `reasoning`), usage/timing token counts, and inline `error` payloads.
 */
export function parseSseLine(line: string): ParsedSseResult | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith(':')) {
    return null;
  }
  if (!trimmed.startsWith('data:')) {
    return null;
  }

  const data = trimmed.slice(5).trim();
  if (!data) {
    return null;
  }
  if (data === '[DONE]') {
    return { stopReason: 'done' };
  }

  let parsed: {
    error?: string | { message?: string };
    usage?: { completion_tokens?: number; prompt_tokens?: number };
    timings?: { predicted_n?: number; prompt_n?: number; predicted_per_second?: number };
    choices?: Array<{
      delta?: {
        content?: string | null;
        reasoning_content?: string | null;
        reasoning?: string | null;
        tool_calls?: unknown;
        function_call?: { name?: unknown; arguments?: unknown } | null;
      };
      message?: {
        content?: string | null;
        reasoning_content?: string | null;
        reasoning?: string | null;
        tool_calls?: unknown;
        function_call?: { name?: unknown; arguments?: unknown } | null;
      };
      finish_reason?: string | null;
    }>;
  };
  try {
    parsed = JSON.parse(data) as typeof parsed;
  } catch {
    // Tolerate malformed/partial SSE JSON lines instead of crashing the entire generation turn
    return null;
  }
  if (!parsed || typeof parsed !== 'object') {
    return null;
  }

  if (parsed.error) {
    const errorMsg =
      typeof parsed.error === 'string'
        ? parsed.error
        : parsed.error.message?.trim() || 'Local inference server returned a stream error.';
    return { error: errorMsg };
  }

  const choice = parsed.choices?.[0];
  const rawContent = choice?.delta?.content ?? choice?.message?.content;
  const deltaContent = typeof rawContent === 'string' ? rawContent : undefined;

  const rawThinking =
    choice?.delta?.reasoning_content ??
    choice?.delta?.reasoning ??
    choice?.message?.reasoning_content ??
    choice?.message?.reasoning;
  const deltaThinking = typeof rawThinking === 'string' ? rawThinking : undefined;

  let deltaToolCalls = normalizeToolCallChunks(
    choice?.delta?.tool_calls ?? choice?.message?.tool_calls,
  );
  if (!deltaToolCalls) {
    const legacyFn = choice?.delta?.function_call ?? choice?.message?.function_call;
    if (legacyFn && typeof legacyFn === 'object') {
      const legacyArgs = serializeToolArgsValue(legacyFn.arguments);
      if (typeof legacyFn.name === 'string' || legacyArgs !== undefined) {
        deltaToolCalls = [
          {
            index: 0,
            type: 'function',
            function: {
              ...(typeof legacyFn.name === 'string' ? { name: legacyFn.name } : {}),
              ...(legacyArgs !== undefined ? { arguments: legacyArgs } : {}),
            },
          },
        ];
      }
    }
  }

  const finishReason = choice?.finish_reason;

  let stopReason: ParsedSseResult['stopReason'];
  if (finishReason === 'stop') stopReason = 'done';
  else if (finishReason === 'length') stopReason = 'max_tokens';
  else if (finishReason === 'tool_calls' || finishReason === 'function_call') {
    stopReason = 'tool_calls';
  } else if (typeof finishReason === 'string' && finishReason.length > 0) {
    stopReason = 'stop_sequence';
  }

  const rawUsage = parsed.usage?.completion_tokens ?? parsed.timings?.predicted_n;
  const usageCompletionTokens =
    typeof rawUsage === 'number' && Number.isFinite(rawUsage) && rawUsage > 0
      ? Math.round(rawUsage)
      : undefined;

  const rawPromptTokens = parsed.usage?.prompt_tokens ?? parsed.timings?.prompt_n;
  const usagePromptTokens =
    typeof rawPromptTokens === 'number' && Number.isFinite(rawPromptTokens) && rawPromptTokens > 0
      ? Math.round(rawPromptTokens)
      : undefined;

  const rawPredictedPerSec = parsed.timings?.predicted_per_second;
  const timingsPredictedPerSecond =
    typeof rawPredictedPerSec === 'number' &&
    Number.isFinite(rawPredictedPerSec) &&
    rawPredictedPerSec > 0
      ? rawPredictedPerSec
      : undefined;

  const result: ParsedSseResult = { deltaContent, stopReason };
  if (deltaThinking !== undefined) {
    result.deltaThinking = deltaThinking;
  }
  if (deltaToolCalls !== undefined) {
    result.deltaToolCalls = deltaToolCalls;
  }
  if (usageCompletionTokens !== undefined) {
    result.usageCompletionTokens = usageCompletionTokens;
  }
  if (usagePromptTokens !== undefined) {
    result.usagePromptTokens = usagePromptTokens;
  }
  if (timingsPredictedPerSecond !== undefined) {
    result.timingsPredictedPerSecond = timingsPredictedPerSecond;
  }
  return result;
}

const THINK_OPEN_TAG = '<think>';
const THINK_CLOSE_TAG = '</think>';
const TOOL_CALL_OPEN_TAG = '<tool_call>';
const TOOL_CALL_CLOSE_TAG = '</tool_call>';

function trailingTagPrefixLength(text: string, tag: string): number {
  const lower = text.toLowerCase();
  const maxCheck = Math.min(lower.length, tag.length - 1);
  for (let len = maxCheck; len >= 1; len--) {
    if (lower.endsWith(tag.slice(0, len))) {
      return len;
    }
  }
  return 0;
}

/**
 * Stateful splitter for inline `<tag>...</tag>` blocks split across arbitrary stream chunks.
 */
class TagBlockSplitter {
  private inside = false;
  private pending = '';
  private openTag: string;
  private closeTag: string;
  private onOutside: (text: string) => void;
  private onInside: (text: string) => void;
  private onCloseBlock?: () => void;

  constructor(
    openTag: string,
    closeTag: string,
    onOutside: (text: string) => void,
    onInside: (text: string) => void,
    onCloseBlock?: () => void,
  ) {
    this.openTag = openTag.toLowerCase();
    this.closeTag = closeTag.toLowerCase();
    this.onOutside = onOutside;
    this.onInside = onInside;
    this.onCloseBlock = onCloseBlock;
  }

  isInside(): boolean {
    return this.inside;
  }

  push(chunk: string): void {
    if (!chunk) return;
    this.pending += chunk;

    while (this.pending.length > 0) {
      if (!this.inside) {
        const idx = this.pending.toLowerCase().indexOf(this.openTag);
        if (idx !== -1) {
          if (idx > 0) {
            this.onOutside(this.pending.slice(0, idx));
          }
          this.pending = this.pending.slice(idx + this.openTag.length);
          this.inside = true;
          continue;
        }
        const hold = trailingTagPrefixLength(this.pending, this.openTag);
        const emitLen = this.pending.length - hold;
        if (emitLen > 0) {
          this.onOutside(this.pending.slice(0, emitLen));
          this.pending = this.pending.slice(emitLen);
        }
        break;
      } else {
        const idx = this.pending.toLowerCase().indexOf(this.closeTag);
        if (idx !== -1) {
          if (idx > 0) {
            this.onInside(this.pending.slice(0, idx));
          }
          this.pending = this.pending.slice(idx + this.closeTag.length);
          this.inside = false;
          this.onCloseBlock?.();
          continue;
        }
        const hold = trailingTagPrefixLength(this.pending, this.closeTag);
        const emitLen = this.pending.length - hold;
        if (emitLen > 0) {
          this.onInside(this.pending.slice(0, emitLen));
          this.pending = this.pending.slice(emitLen);
        }
        break;
      }
    }
  }

  flush(): void {
    if (!this.pending) return;
    if (this.inside) {
      this.onInside(this.pending);
      this.onCloseBlock?.();
    } else {
      this.onOutside(this.pending);
    }
    this.pending = '';
  }
}

const KNOWN_WORKSPACE_TOOL_NAMES = new Set<string>([
  CREATE_FILE_TOOL_NAME,
  EDIT_FILE_TOOL_NAME,
  DELETE_FILE_TOOL_NAME,
  CALCULATE_TOOL_NAME,
  READ_ATTACHED_CHUNK_TOOL_NAME,
  SEARCH_ATTACHED_FILE_TOOL_NAME,
  SEARCH_MEMORY_TOOL_NAME,
  SAVE_MEMORY_TOOL_NAME,
  UPDATE_MEMORY_TOOL_NAME,
  DELETE_MEMORY_TOOL_NAME,
  LIST_WORKSPACE_FILES_TOOL_NAME,
  SAVE_WORKSPACE_FILE_TOOL_NAME,
  LIST_FILES_TOOL_NAME,
  FIND_FILES_TOOL_NAME,
  READ_FILE_LINES_TOOL_NAME,
  READ_FILES_BATCH_TOOL_NAME,
  SEARCH_IN_FILES_TOOL_NAME,
  WRITE_PROJECT_FILE_TOOL_NAME,
  EDIT_PROJECT_FILE_TOOL_NAME,
  DELETE_PROJECT_FILE_TOOL_NAME,
  DELETE_DIRECTORY_TOOL_NAME,
  CREATE_DIRECTORY_TOOL_NAME,
  MOVE_PROJECT_FILE_TOOL_NAME,
  COPY_PROJECT_FILE_TOOL_NAME,
  GIT_STATUS_TOOL_NAME,
  GIT_DIFF_TOOL_NAME,
  GIT_LOG_TOOL_NAME,
  INSPECT_MEDIA_TOOL_NAME,
  REVERT_PROJECT_CHANGES_TOOL_NAME,
  RUN_CHECK_TOOL_NAME,
  UPDATE_PLAN_TOOL_NAME,
  'list_workspace_files',
  'read_workspace_file',
]);

function isRecognizedToolName(name: string, activeToolNames?: Set<string>): boolean {
  if (!name) return false;
  if (activeToolNames && activeToolNames.size > 0) {
    return activeToolNames.has(name);
  }
  return KNOWN_WORKSPACE_TOOL_NAMES.has(name) || name.startsWith('mcp_');
}

function parseSingleToolCallObject(
  parsed: Record<string, unknown>,
  index: number,
): ToolCallRecord | null {
  // Support both `{ name, arguments|parameters|args|input }` and `{ function: { name, arguments|parameters } }`
  const fnObj =
    parsed.function && typeof parsed.function === 'object' && !Array.isArray(parsed.function)
      ? (parsed.function as Record<string, unknown>)
      : null;

  const rawName =
    typeof parsed.name === 'string'
      ? parsed.name
      : typeof fnObj?.name === 'string'
        ? fnObj.name
        : typeof parsed.tool === 'string'
          ? parsed.tool
          : '';
  const name = rawName.trim();
  if (!name) return null;

  const rawArgs =
    parsed.arguments ??
    parsed.parameters ??
    parsed.args ??
    parsed.input ??
    fnObj?.arguments ??
    fnObj?.parameters ??
    fnObj?.args;
  let serializedArgs = '{}';
  if (typeof rawArgs === 'string') {
    serializedArgs = rawArgs;
  } else if (rawArgs && typeof rawArgs === 'object') {
    serializedArgs = JSON.stringify(rawArgs);
  }

  return {
    id: `call_tag_${index}_${Date.now().toString(36)}`,
    type: 'function',
    function: {
      name,
      arguments: serializedArgs,
    },
  };
}

function parseXmlFunctionCalls(rawText: string, startIndex: number): ToolCallRecord[] {
  const results: ToolCallRecord[] = [];
  const fnRegex = /<function=([a-zA-Z0-9_.-]+)\s*>([\s\S]*?)<\/function>/gi;
  let match: RegExpExecArray | null;
  while ((match = fnRegex.exec(rawText)) !== null) {
    const name = match[1].trim();
    const inner = match[2] ?? '';
    const args: Record<string, unknown> = {};
    const paramRegex = /<parameter=([a-zA-Z0-9_.-]+)\s*>([\s\S]*?)<\/parameter>/gi;
    let pMatch: RegExpExecArray | null;
    while ((pMatch = paramRegex.exec(inner)) !== null) {
      const key = pMatch[1].trim();
      const rawVal = pMatch[2].replace(/^\r?\n/, '').replace(/\r?\n$/, '');
      const trimmedVal = rawVal.trim();
      if (trimmedVal === 'true') {
        args[key] = true;
      } else if (trimmedVal === 'false') {
        args[key] = false;
      } else if (/^-?\d+(?:\.\d+)?$/.test(trimmedVal) && trimmedVal.length <= 12) {
        args[key] = Number(trimmedVal);
      } else if (
        (trimmedVal.startsWith('{') && trimmedVal.endsWith('}')) ||
        (trimmedVal.startsWith('[') && trimmedVal.endsWith(']'))
      ) {
        try {
          args[key] = JSON.parse(trimmedVal);
        } catch {
          args[key] = rawVal;
        }
      } else {
        args[key] = rawVal;
      }
    }
    results.push({
      id: `call_xml_${startIndex + results.length}_${Date.now().toString(36)}`,
      type: 'function',
      function: {
        name,
        arguments: JSON.stringify(args),
      },
    });
  }
  return results;
}

function parseTagToolCallPayloads(rawPayload: string, startIndex: number): ToolCallRecord[] {
  const trimmed = rawPayload.trim();
  if (!trimmed) return [];

  // Qwen3-Coder / Llama XML style inside <tool_call>...</tool_call>
  if (/<function=[a-zA-Z0-9_.-]+\s*>/i.test(trimmed)) {
    const xmlCalls = parseXmlFunctionCalls(trimmed, startIndex);
    if (xmlCalls.length > 0) return xmlCalls;
  }

  // JSON array of tool calls (e.g., Mistral / multi-tool)
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr)) {
        const out: ToolCallRecord[] = [];
        for (const item of arr) {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            const parsed = parseSingleToolCallObject(
              item as Record<string, unknown>,
              startIndex + out.length,
            );
            if (parsed) out.push(parsed);
          }
        }
        if (out.length > 0) return out;
      }
    } catch {
      // Fall through to object parser
    }
  }

  const parsed = parseToolArgumentsJson(trimmed);
  if (!parsed) return [];
  const single = parseSingleToolCallObject(parsed, startIndex);
  return single ? [single] : [];
}

function parseGemmaCallBlocks(text: string, baseIdx: number): ToolCallRecord[] {
  const out: ToolCallRecord[] = [];
  // Matches Gemma 3/4 style: <|call:tool_name{key:<|"|>val<|"|>}<|> or call:tool_name{...}
  const regex = /(?:<\|)?call:([a-zA-Z0-9_.-]+)\s*(\{[\s\S]*?\})(?:\s*<\|>|\s*\|>)?/g;
  for (const match of text.matchAll(regex)) {
    const name = match[1]?.trim();
    const rawObj = match[2]?.trim();
    if (!name || !rawObj) continue;
    // Convert Gemma <|"|> quote markers and unquoted keys to valid JSON
    const normalized = rawObj
      .replace(/<\|"\|>/g, '"')
      .replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_-]*)(\s*:)/g, '$1"$2"$3');
    const parsedArgs = parseToolArgumentsJson(normalized);
    if (parsedArgs !== null) {
      out.push({
        id: `call_gemma_${baseIdx + out.length}_${Date.now().toString(36)}`,
        type: 'function',
        function: {
          name,
          arguments: JSON.stringify(parsedArgs),
        },
      });
    }
  }
  return out;
}

function parseDeepSeekToolBlocks(text: string, baseIdx: number): ToolCallRecord[] {
  const out: ToolCallRecord[] = [];
  const regex =
    /<[｜|]tool[▁_]call[▁_]begin[｜|]>[\s\S]*?<[｜|]tool[▁_]sep[｜|]>\s*([a-zA-Z0-9_.-]+)\s*(?:```(?:json)?\s*)?([\s\S]*?)(?:\s*```)?\s*<[｜|]tool[▁_]call[▁_]end[｜|]>/gi;
  for (const match of text.matchAll(regex)) {
    const name = match[1]?.trim();
    const rawArgs = match[2]?.trim() || '{}';
    if (!name) continue;
    const parsedArgs = parseToolArgumentsJson(rawArgs) ?? {};
    out.push({
      id: `call_ds_${baseIdx + out.length}_${Date.now().toString(36)}`,
      type: 'function',
      function: {
        name,
        arguments: JSON.stringify(parsedArgs),
      },
    });
  }
  return out;
}

function extractTruncatedToolCallName(rawSnippet: string): string | null {
  const trimmed = rawSnippet.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return null;
  }
  const match =
    /"(?:name|tool)"\s*:\s*"([a-zA-Z0-9_.-]+)"/.exec(trimmed) ||
    /"function"\s*:\s*\{\s*"name"\s*:\s*"([a-zA-Z0-9_.-]+)"/.exec(trimmed);
  return match?.[1]?.trim() || null;
}

/**
 * Strips raw fallback tool-call markup from visible assistant text when a round's
 * tool calls were emitted as plain text — including partial/truncated tool calls cut
 * off by `max_tokens` — so raw tool JSON/XML never leaks into the chat bubble.
 */
export function stripFallbackToolCallMarkup(
  text: string,
  activeToolNames?: Set<string>,
): string {
  if (!text) return '';
  let cleaned = text
    .replace(/<(?:tool_call|function_call)\b[\s\S]*?(?:<\/(?:tool_call|function_call)>|$)/gi, '')
    .replace(/<\|tool_call\|?>[\s\S]*?(?:<\|\/tool_call\|?>|<\/tool_call>|tool_call\|>|$)/gi, '')
    .replace(/<\|tool_call\|?>|<\|\/tool_call\|?>|<\|tool_response\|?>|<\|channel>\s*thought\b|<channel\|>/gi, '')
    .replace(/<function=[a-zA-Z0-9_.-]+\s*>[\s\S]*?(?:<\/function>|$)/gi, '')
    .replace(/\[TOOL_CALLS\][\s\S]*$/i, '')
    .replace(/<\|python_tag\|>[\s\S]*$/i, '')
    .replace(
      /<[｜|]tool[▁_]call[▁_]begin[｜|]>[\s\S]*?(?:<[｜|]tool[▁_]call[▁_]end[｜|]>|$)/gi,
      '',
    )
    .replace(/(?:<\|)?call:[a-zA-Z0-9_.-]+\s*\{[\s\S]*?\}(?:\s*<\|>|\s*\|>)?/g, '')
    .replace(/(?:<\|)call:[a-zA-Z0-9_.-]+\s*\{[\s\S]*$/g, '')
    .replace(/\bcall:([a-zA-Z0-9_.-]+)\s*\{[\s\S]*$/g, (full, name: string) =>
      isRecognizedToolName(name.trim(), activeToolNames) ? '' : full,
    );

  // Strip closed fenced JSON code blocks that represent complete or truncated recognized tool calls
  cleaned = cleaned.replace(/```(?:json)?\s*([\s\S]*?)```/gi, (full, body: string) => {
    const trimmedBody = body.trim();
    const calls = parseTagToolCallPayloads(trimmedBody, 0).filter((c) =>
      isRecognizedToolName(c.function.name, activeToolNames),
    );
    if (calls.length > 0) return '';
    const truncatedName = extractTruncatedToolCallName(trimmedBody);
    return truncatedName && isRecognizedToolName(truncatedName, activeToolNames) ? '' : full;
  });

  // Strip unclosed trailing fenced JSON block if it starts a recognized tool call (cut off by max_tokens)
  cleaned = cleaned.replace(/```(?:json)?\s*([\s\S]+)$/i, (full, body: string) => {
    const trimmedBody = body.trim();
    const calls = parseTagToolCallPayloads(trimmedBody, 0).filter((c) =>
      isRecognizedToolName(c.function.name, activeToolNames),
    );
    if (calls.length > 0) return '';
    const truncatedName = extractTruncatedToolCallName(trimmedBody);
    return truncatedName && isRecognizedToolName(truncatedName, activeToolNames) ? '' : full;
  });

  // Strip trailing bare JSON (complete or truncated at max_tokens) on its own line if it invokes a recognized tool
  cleaned = cleaned.replace(
    /(?:^|\r?\n)((?:\{|\[)[\s\S]*"(?:name|tool|function)"\s*:[\s\S]*)$/,
    (full, jsonCandidate: string) => {
      const bare = parseTagToolCallPayloads(jsonCandidate.trim(), 0).filter((c) =>
        isRecognizedToolName(c.function.name, activeToolNames),
      );
      if (bare.length > 0) return '';
      const truncatedName = extractTruncatedToolCallName(jsonCandidate);
      return truncatedName && isRecognizedToolName(truncatedName, activeToolNames) ? '' : full;
    },
  );

  return cleaned.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Extracts fallback tool calls emitted as plain text by local models that do not
 * emit native OpenAI `delta.tool_calls` (Mistral `[TOOL_CALLS]`, XML `<function=...>`,
 * Llama `<|python_tag|>`, Gemma `call:name{...}`, DeepSeek tool markers, unclosed
 * `<tool_call>`, prose + fenced JSON, or bare JSON objects/arrays).
 */
export function extractFallbackToolCallsFromText(
  visibleText: string,
  activeToolNames?: Set<string>,
): ToolCallRecord[] {
  const trimmed = visibleText.trim();
  if (!trimmed) return [];

  // 0. Explicit <tool_call>...</tool_call> or <function_call>...</function_call> blocks
  const tagMatches = [
    ...trimmed.matchAll(/<(?:tool_call|function_call)>([\s\S]*?)<\/(?:tool_call|function_call)>/gi),
  ];
  if (tagMatches.length > 0) {
    const out: ToolCallRecord[] = [];
    for (const m of tagMatches) {
      const parsed = parseTagToolCallPayloads(m[1], out.length).filter((c) =>
        isRecognizedToolName(c.function.name, activeToolNames),
      );
      out.push(...parsed);
    }
    if (out.length > 0) return out;
  }

  // 0b. Unclosed <tool_call> or <function_call> when model hit EOS before closing tag
  const unclosedTagMatch = /<(?:tool_call|function_call)>([\s\S]+)$/i.exec(trimmed);
  if (unclosedTagMatch) {
    const parsed = parseTagToolCallPayloads(unclosedTagMatch[1], 0).filter((c) =>
      isRecognizedToolName(c.function.name, activeToolNames),
    );
    if (parsed.length > 0) return parsed;
  }

  // 1. Standalone Qwen3-Coder / Llama XML <function=name><parameter=k>v</parameter></function>
  if (/<function=[a-zA-Z0-9_.-]+\s*>/i.test(trimmed)) {
    const xmlCalls = parseXmlFunctionCalls(trimmed, 0).filter((c) =>
      isRecognizedToolName(c.function.name, activeToolNames),
    );
    if (xmlCalls.length > 0) return xmlCalls;
  }

  // 1b. DeepSeek <｜tool▁call▁begin｜> ... <｜tool▁call▁end｜>
  if (/tool[▁_]call[▁_]begin/i.test(trimmed)) {
    const dsCalls = parseDeepSeekToolBlocks(trimmed, 0).filter((c) =>
      isRecognizedToolName(c.function.name, activeToolNames),
    );
    if (dsCalls.length > 0) return dsCalls;
  }

  // 1c. Llama 3.1/3.2 `<|python_tag|> {...}`
  const pyTagIdx = trimmed.indexOf('<|python_tag|>');
  if (pyTagIdx !== -1) {
    const afterPy = trimmed.slice(pyTagIdx + '<|python_tag|>'.length).trim();
    const pyCalls = parseTagToolCallPayloads(afterPy, 0).filter((c) =>
      isRecognizedToolName(c.function.name, activeToolNames),
    );
    if (pyCalls.length > 0) return pyCalls;
  }

  // 1d. Gemma 3/4 `<|call:tool_name{...}|>` or `call:tool_name{...}`
  if (/(?:<\|)?call:[a-zA-Z0-9_.-]+\s*\{/.test(trimmed)) {
    const gemmaCalls = parseGemmaCallBlocks(trimmed, 0).filter((c) =>
      isRecognizedToolName(c.function.name, activeToolNames),
    );
    if (gemmaCalls.length > 0) return gemmaCalls;
  }

  // 2. Mistral `[TOOL_CALLS] [...]` or `[TOOL_CALLS] {...}`
  const mistralIdx = trimmed.indexOf('[TOOL_CALLS]');
  if (mistralIdx !== -1) {
    const afterMarker = trimmed.slice(mistralIdx + '[TOOL_CALLS]'.length).trim();
    const mistralCalls = parseTagToolCallPayloads(afterMarker, 0).filter((c) =>
      isRecognizedToolName(c.function.name, activeToolNames),
    );
    if (mistralCalls.length > 0) return mistralCalls;
  }

  // 3. Fenced JSON blocks embedded inside prose (strictly gated by recognized tool names)
  const fencedMatches = [...trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  if (fencedMatches.length > 0) {
    const out: ToolCallRecord[] = [];
    for (const m of fencedMatches) {
      const candidate = (m[1] ?? '').trim();
      if (
        (candidate.startsWith('{') && candidate.endsWith('}')) ||
        (candidate.startsWith('[') && candidate.endsWith(']'))
      ) {
        const parsed = parseTagToolCallPayloads(candidate, out.length).filter((c) =>
          isRecognizedToolName(c.function.name, activeToolNames),
        );
        out.push(...parsed);
      }
    }
    if (out.length > 0) return out;
  }

  // 4. Bare or fully-fenced JSON object / array matching known/active tool names
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (
    (unfenced.startsWith('{') && unfenced.endsWith('}')) ||
    (unfenced.startsWith('[') && unfenced.endsWith(']'))
  ) {
    const bareCalls = parseTagToolCallPayloads(unfenced, 0).filter((c) =>
      isRecognizedToolName(c.function.name, activeToolNames),
    );
    if (bareCalls.length > 0) return bareCalls;
  }

  return [];
}

/**
 * Consumes an OpenAI-compatible SSE ReadableStream, flushing any trailing
 * decoder bytes and buffered line data if the stream closes without a newline.
 */
export async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  callbacks: StreamCallbacks,
  activeToolNames?: string[],
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const startedAt = performance.now();
  let firstOutputTokenAt: number | null = null;
  let buffer = '';
  let streamedDeltas = 0;
  let latestUsageTokens: number | undefined;
  let latestPromptTokens: number | undefined;
  let latestServerTps: number | undefined;
  let stopReason: StreamStopReason = 'done';
  let sawFinishReason = false;
  const activeToolSet =
    activeToolNames && activeToolNames.length > 0 ? new Set(activeToolNames) : undefined;

  let emittedThinkingInChunk = false;
  let emittedContentInChunk = false;

  const nativeToolCallSlots: ToolCallRecord[] = [];
  const toolIndexToSlot = new Map<number, number>();
  const toolIdToSlot = new Map<string, number>();
  const notifiedToolNames = new Set<string>();
  const tagToolCalls: ToolCallRecord[] = [];
  let activeTagToolBuffer = '';
  let activeFnTagBuffer = '';
  let accumulatedVisibleText = '';

  const recordParsedTagTool = (rawPayload: string) => {
    const parsedCalls = parseTagToolCallPayloads(rawPayload, tagToolCalls.length);
    for (const parsed of parsedCalls) {
      tagToolCalls.push(parsed);
      if (!notifiedToolNames.has(parsed.function.name)) {
        notifiedToolNames.add(parsed.function.name);
        callbacks.onToolCallDetected?.(parsed.function.name);
      }
    }
  };

  const fnTagSplitter = new TagBlockSplitter(
    '<function_call>',
    '</function_call>',
    (text) => {
      if (text) {
        emittedContentInChunk = true;
        accumulatedVisibleText += text;
        callbacks.onToken(text);
      }
    },
    (tagInner) => {
      activeFnTagBuffer += tagInner;
    },
    () => {
      const payload = activeFnTagBuffer;
      activeFnTagBuffer = '';
      recordParsedTagTool(payload);
    },
  );

  const toolTagSplitter = new TagBlockSplitter(
    TOOL_CALL_OPEN_TAG,
    TOOL_CALL_CLOSE_TAG,
    (text) => {
      if (text) {
        fnTagSplitter.push(text);
      }
    },
    (tagInner) => {
      activeTagToolBuffer += tagInner;
    },
    () => {
      const payload = activeTagToolBuffer;
      activeTagToolBuffer = '';
      recordParsedTagTool(payload);
    },
  );

  const thinkSplitter = new TagBlockSplitter(
    THINK_OPEN_TAG,
    THINK_CLOSE_TAG,
    (text) => {
      if (text) {
        toolTagSplitter.push(text);
      }
    },
    (text) => {
      if (text) {
        emittedThinkingInChunk = true;
        callbacks.onThinkingToken?.(text);
      }
    },
  );

  const calcTokensPerSecond = (tokens: number): number => {
    if (latestServerTps !== undefined && latestServerTps > 0) {
      return Number(latestServerTps.toFixed(1));
    }
    if (tokens <= 0) return 0;
    // Measure decode speed from the first output token so prompt prefill (e.g. read_file results)
    // does not drag down the live tok/s readout.
    if (firstOutputTokenAt !== null) {
      const decodeSecs = Math.max(0.05, (performance.now() - firstOutputTokenAt) / 1000);
      const decodeTokens = tokens > 1 ? tokens - 1 : tokens;
      return Number((decodeTokens / decodeSecs).toFixed(1));
    }
    const elapsedSecs = Math.max(0.05, (performance.now() - startedAt) / 1000);
    return Number((tokens / elapsedSecs).toFixed(1));
  };

  const mergeToolCallChunks = (chunks: DeltaToolCallChunk[]) => {
    for (const chunk of chunks) {
      let slotIdx: number | undefined;
      const incomingId = typeof chunk.id === 'string' && chunk.id.trim() ? chunk.id.trim() : '';

      if (incomingId && toolIdToSlot.has(incomingId)) {
        slotIdx = toolIdToSlot.get(incomingId);
      } else if (incomingId) {
        // New explicit tool call ID — allocate a distinct slot even if llama.cpp reused index 0!
        slotIdx = nativeToolCallSlots.length;
        nativeToolCallSlots.push({
          id: incomingId,
          type: 'function',
          function: { name: '', arguments: '' },
        });
        toolIdToSlot.set(incomingId, slotIdx);
        toolIndexToSlot.set(chunk.index, slotIdx);
      } else if (toolIndexToSlot.has(chunk.index)) {
        slotIdx = toolIndexToSlot.get(chunk.index);
      } else {
        slotIdx = nativeToolCallSlots.length;
        nativeToolCallSlots.push({
          id: `call_${slotIdx}_${Date.now().toString(36)}`,
          type: 'function',
          function: { name: '', arguments: '' },
        });
        toolIndexToSlot.set(chunk.index, slotIdx);
      }

      const existing = nativeToolCallSlots[slotIdx!];
      if (chunk.function?.name) {
        // Guard against llama.cpp / LM Studio resending the complete function name on subsequent chunks
        if (existing.function.name !== chunk.function.name) {
          existing.function.name += chunk.function.name;
        }
        const cleanName = existing.function.name.trim();
        if (cleanName && !notifiedToolNames.has(cleanName)) {
          notifiedToolNames.add(cleanName);
          callbacks.onToolCallDetected?.(cleanName);
        }
      }
      if (chunk.function?.arguments) {
        // Guard against duplicate full-JSON resend
        const trimmedIncoming = chunk.function.arguments.trim();
        if (
          !(
            existing.function.arguments.trim().length > 0 &&
            trimmedIncoming === existing.function.arguments.trim() &&
            trimmedIncoming.startsWith('{') &&
            trimmedIncoming.endsWith('}')
          )
        ) {
          existing.function.arguments += chunk.function.arguments;
        }
      }
    }
  };

  const finalizeAndComplete = () => {
    thinkSplitter.flush();
    toolTagSplitter.flush();
    fnTagSplitter.flush();
    // Handle unclosed <tool_call> or <function_call> buffer if model hit EOS before closing tag
    if (activeTagToolBuffer.trim()) {
      const payload = activeTagToolBuffer;
      activeTagToolBuffer = '';
      recordParsedTagTool(payload);
    }
    if (activeFnTagBuffer.trim()) {
      const payload = activeFnTagBuffer;
      activeFnTagBuffer = '';
      recordParsedTagTool(payload);
    }

    const collectedNative = nativeToolCallSlots
      .map((call) => ({
        ...call,
        function: {
          name: call.function.name.trim(),
          arguments: call.function.arguments,
        },
      }))
      .filter((call) => call.function.name.length > 0);
    let collectedTools = collectedNative.length > 0 ? collectedNative : tagToolCalls;

    // Fallback: some local models emit Mistral [TOOL_CALLS], XML <function=...>,
    // Gemma call:name{...}, Llama <|python_tag|>, prose + fenced JSON, or bare JSON tool calls
    if (collectedTools.length === 0 && accumulatedVisibleText.trim()) {
      const fallbackCalls = extractFallbackToolCallsFromText(
        accumulatedVisibleText,
        activeToolSet,
      );
      if (fallbackCalls.length > 0) {
        collectedTools = fallbackCalls;
      }
    }

    // Deduplicate identical (name + canonical arguments) tool calls within a single model step
    // so models that emit 2-3 duplicate tool calls in one response execute only once.
    if (collectedTools.length > 1) {
      const canonicalizeValue = (val: unknown): unknown => {
        if (Array.isArray(val)) return val.map(canonicalizeValue);
        if (val && typeof val === 'object') {
          const sorted: Record<string, unknown> = {};
          for (const k of Object.keys(val as Record<string, unknown>).sort()) {
            sorted[k] = canonicalizeValue((val as Record<string, unknown>)[k]);
          }
          return sorted;
        }
        return val;
      };
      const seenCallKeys = new Set<string>();
      collectedTools = collectedTools.filter((call) => {
        const parsedArgs = parseToolArgumentsJson(call.function.arguments);
        const canonicalArgs = parsedArgs
          ? JSON.stringify(canonicalizeValue(parsedArgs))
          : normalizeToolArgumentsJsonString(call.function.arguments);
        const key = `${call.function.name}:${canonicalArgs}`;
        if (seenCallKeys.has(key)) return false;
        seenCallKeys.add(key);
        return true;
      });
    }

    // Preserve tool_calls whenever valid tool calls were emitted — even if llama.cpp /
    // LM Studio ended the turn with finish_reason="stop_sequence" or "eos".
    const hasValidCollectedTools =
      collectedTools.length > 0 &&
      (stopReason !== 'max_tokens' ||
        collectedTools.every((call) => parseToolArgumentsJson(call.function.arguments) !== null));
    const finalReason: StreamStopReason = hasValidCollectedTools ? 'tool_calls' : stopReason;
    const finalTokens = latestUsageTokens ?? streamedDeltas;
    callbacks.onComplete(finalTokens, finalReason, {
      tokensPerSecond: calcTokensPerSecond(finalTokens),
      ...(latestPromptTokens !== undefined ? { promptTokens: latestPromptTokens } : {}),
      ...(collectedTools.length > 0 ? { toolCalls: collectedTools } : {}),
    });
  };

  const processLines = (lines: string[]): 'done' | 'error' | null => {
    for (const line of lines) {
      const parsed = parseSseLine(line);
      if (!parsed) continue;

      if (parsed.error) {
        thinkSplitter.flush();
        toolTagSplitter.flush();
        callbacks.onError(parsed.error);
        return 'error';
      }

      if (parsed.usageCompletionTokens !== undefined) {
        latestUsageTokens = parsed.usageCompletionTokens;
      }
      if (parsed.usagePromptTokens !== undefined) {
        latestPromptTokens = parsed.usagePromptTokens;
      }
      if (parsed.timingsPredictedPerSecond !== undefined) {
        latestServerTps = parsed.timingsPredictedPerSecond;
      }

      emittedThinkingInChunk = false;
      emittedContentInChunk = false;
      const hadPayload =
        (parsed.deltaThinking && parsed.deltaThinking.length > 0) ||
        (parsed.deltaContent && parsed.deltaContent.length > 0) ||
        (parsed.deltaToolCalls && parsed.deltaToolCalls.length > 0);

      if (parsed.deltaThinking) {
        emittedThinkingInChunk = true;
        callbacks.onThinkingToken?.(parsed.deltaThinking);
      }

      if (parsed.deltaContent) {
        thinkSplitter.push(parsed.deltaContent);
      }

      if (parsed.deltaToolCalls) {
        mergeToolCallChunks(parsed.deltaToolCalls);
      }

      if (hadPayload) {
        if (firstOutputTokenAt === null) {
          firstOutputTokenAt = performance.now();
        }
        streamedDeltas += 1;
        const currentTotal = latestUsageTokens ?? streamedDeltas;
        callbacks.onProgress?.({
          totalTokens: currentTotal,
          tokensPerSecond: calcTokensPerSecond(currentTotal),
          isThinking:
            thinkSplitter.isInside() || (emittedThinkingInChunk && !emittedContentInChunk),
        });
      }

      const trimmedLine = line.trim();
      const isDoneMarker =
        trimmedLine.startsWith('data:') && trimmedLine.slice(5).trim() === '[DONE]';

      if (isDoneMarker) {
        if (!sawFinishReason) {
          stopReason = 'done';
        }
        finalizeAndComplete();
        return 'done';
      }

      if (parsed.stopReason) {
        stopReason = parsed.stopReason;
        sawFinishReason = true;
      }
    }
    return null;
  };

  while (true) {
    if (signal.aborted) {
      await reader.cancel().catch(() => {});
      callbacks.onCancelled();
      return;
    }

    const { done, value } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    const outcome = processLines(lines);
    if (outcome) {
      return;
    }
  }

  if (buffer.trim()) {
    const outcome = processLines(buffer.split('\n'));
    if (outcome) {
      return;
    }
  }

  finalizeAndComplete();
}

/**
 * Deterministic offline mock text generator ported from `src/inference/mock.rs`,
 * enriched to inspect the assembled prompt and confirm packed pinned rules/memories.
 */
export function generateDeterministicMockReply(
  exactPrompt: string,
  messages: StructuredChatMessage[],
): string {
  const lastMsg = messages[messages.length - 1];
  if (lastMsg?.role === 'tool') {
    const parsed = parseToolArgumentsJson(lastMsg.content ?? '');
    if (parsed?.status === 'error') {
      const errMsg = typeof parsed.error === 'string' ? parsed.error : 'Unknown tool error.';
      return `The \`${lastMsg.name ?? 'tool'}\` tool reported an error: ${errMsg}`;
    }

    if (lastMsg.name === CALCULATE_TOOL_NAME) {
      const formatted =
        typeof parsed?.formatted === 'string'
          ? parsed.formatted
          : JSON.stringify(parsed?.result ?? '');
      return `Deterministic calculation result: **${formatted}**`;
    }

    if (lastMsg.name === EDIT_FILE_TOOL_NAME) {
      const filename = typeof parsed?.filename === 'string' ? parsed.filename : 'file';
      const renamedFrom = typeof parsed?.renamed_from === 'string' ? parsed.renamed_from : '';
      const linesChanged = typeof parsed?.linesChanged === 'number' ? parsed.linesChanged : 0;
      const totalLines = typeof parsed?.totalLines === 'number' ? parsed.totalLines : 0;
      const previewDiff = typeof parsed?.previewDiff === 'string' ? parsed.previewDiff : '';
      const diffSection =
        previewDiff && !(renamedFrom && linesChanged === 0)
          ? `\n\n\`\`\`diff\n${previewDiff}\n\`\`\``
          : '';
      if (renamedFrom) {
        return linesChanged > 0
          ? `Renamed \`${renamedFrom}\` to \`${filename}\` and updated ${linesChanged} line(s) (${totalLines} total lines).${diffSection}\n\nOpen the updated file card below to review the changes.`
          : `Renamed \`${renamedFrom}\` to \`${filename}\` (${totalLines} total lines).\n\nOpen the file card below to review.`;
      }
      return `Updated \`${filename}\` (${linesChanged} line(s) changed, ${totalLines} total lines).${diffSection}\n\nOpen the updated file card below to review the changes.`;
    }

    if (lastMsg.name === READ_ATTACHED_CHUNK_TOOL_NAME) {
      const filename = typeof parsed?.filename === 'string' ? parsed.filename : 'attached file';
      const startLine = typeof parsed?.start_line === 'number' ? parsed.start_line : 1;
      const endLine = typeof parsed?.end_line === 'number' ? parsed.end_line : startLine;
      const totalLines = typeof parsed?.total_lines === 'number' ? parsed.total_lines : endLine;
      const hasMore = parsed?.has_more === true;
      const chunkContent = typeof parsed?.content === 'string' ? parsed.content : '';
      const previewLines = chunkContent.split('\n').slice(0, 8).join('\n');
      const snippetBlock = previewLines ? `\n\n\`\`\`text\n${previewLines}\n\`\`\`` : '';
      return `Read \`${filename}\` lines ${startLine}–${endLine} of ${totalLines}${hasMore ? ' (more lines remain)' : ''}.${snippetBlock}`;
    }

    if (lastMsg.name === SEARCH_ATTACHED_FILE_TOOL_NAME) {
      const query = typeof parsed?.query === 'string' ? parsed.query : '';
      const totalMatches = typeof parsed?.total_matches === 'number' ? parsed.total_matches : 0;
      const matches = Array.isArray(parsed?.matches)
        ? (parsed.matches as Array<Record<string, unknown>>)
        : [];
      if (totalMatches === 0 || matches.length === 0) {
        return `Searched attached/session files for "${query}" and found no matches.`;
      }
      const bullets = matches
        .slice(0, 6)
        .map((m) => {
          const fname = typeof m.filename === 'string' ? m.filename : 'file';
          const lineNum = typeof m.line === 'number' ? m.line : 1;
          const txt = typeof m.text === 'string' ? m.text : '';
          return `- \`${fname}:${lineNum}\`: ${txt}`;
        })
        .join('\n');
      return `Found ${totalMatches} match${totalMatches === 1 ? '' : 'es'} for "${query}":\n\n${bullets}`;
    }

    if (lastMsg.name === SEARCH_MEMORY_TOOL_NAME) {
      const query = typeof parsed?.query === 'string' ? parsed.query : '';
      const count = typeof parsed?.count === 'number' ? parsed.count : 0;
      const results = Array.isArray(parsed?.results)
        ? (parsed.results as Array<Record<string, unknown>>)
        : [];
      if (count === 0 || results.length === 0) {
        return `Searched local memory${query ? ` for "${query}"` : ''} and found no matching approved notes.`;
      }
      const bullets = results
        .slice(0, 5)
        .map((r) => {
          const title = typeof r.title === 'string' ? r.title : 'Note';
          const content = typeof r.content === 'string' ? r.content : '';
          return `- **${title}**: ${content}`;
        })
        .join('\n');
      return `Found ${count} matching local memory note${count === 1 ? '' : 's'}${query ? ` for "${query}"` : ''}:\n\n${bullets}`;
    }

    if (lastMsg.name === SAVE_MEMORY_TOOL_NAME) {
      const title = typeof parsed?.title === 'string' ? parsed.title : 'Saved note';
      const isPinned = parsed?.isPinned === true;
      const sourceRef =
        typeof parsed?.sourceReference === 'string' ? parsed.sourceReference : 'Saved via AI tool';
      if (parsed?.action === 'already_exists') {
        return `Memory note **"${title}"** is already saved — ${sourceRef}.`;
      }
      if (parsed?.action === 'updated') {
        return `Updated existing memory note **"${title}"**${isPinned ? ' (pinned to persistent context)' : ''} — ${sourceRef}.`;
      }
      return `Saved memory note **"${title}"**${isPinned ? ' (pinned to persistent context)' : ''} — ${sourceRef}.`;
    }

    if (lastMsg.name === UPDATE_MEMORY_TOOL_NAME) {
      const title = typeof parsed?.title === 'string' ? parsed.title : 'memory note';
      return `Updated memory note **"${title}"**.`;
    }

    if (lastMsg.name === DELETE_MEMORY_TOOL_NAME) {
      const title = typeof parsed?.title === 'string' ? parsed.title : 'memory note';
      return `Deleted memory note **"${title}"** from local memory.`;
    }

    if (lastMsg.name === LIST_WORKSPACE_FILES_TOOL_NAME) {
      const count = typeof parsed?.count === 'number' ? parsed.count : 0;
      return `Found ${count} file${count === 1 ? '' : 's'} in the persistent **Files** tab.`;
    }

    if (lastMsg.name === SAVE_WORKSPACE_FILE_TOOL_NAME) {
      const filename = typeof parsed?.filename === 'string' ? parsed.filename : 'file';
      const action = parsed?.action === 'updated' ? 'Updated' : 'Saved';
      const lines = typeof parsed?.lines === 'number' ? parsed.lines : undefined;
      return `${action} \`${filename}\`${lines ? ` (${lines} lines)` : ''} in the persistent **Files** tab so you can reference it in any chat without re-uploading.`;
    }

    if (lastMsg.name === DELETE_FILE_TOOL_NAME) {
      const filename = typeof parsed?.filename === 'string' ? parsed.filename : 'file';
      return `Deleted \`${filename}\` from the persistent **Files** tab.`;
    }

    if (lastMsg.name === DELETE_PROJECT_FILE_TOOL_NAME) {
      if (parsed?.status === 'denied') {
        return `Deletion of \`${typeof parsed.path === 'string' ? parsed.path : 'project file'}\` was declined. No disk files were deleted.`;
      }
      const filePath = typeof parsed?.path === 'string' ? parsed.path : 'project file';
      return `Deleted \`${filePath}\` from the scoped project folder.`;
    }

    if (lastMsg.name === CREATE_DIRECTORY_TOOL_NAME) {
      if (parsed?.status === 'denied') {
        return `Directory creation (\`${typeof parsed.path === 'string' ? parsed.path : 'directory'}\`) was declined. No disk changes were made.`;
      }
      const dirPath = typeof parsed?.path === 'string' ? parsed.path : 'directory';
      const moved = Array.isArray(parsed?.moved) ? parsed.moved : [];
      const movedNote = moved.length > 0 ? ` and moved ${moved.length} file(s) into it` : '';
      return `${parsed?.existed ? 'Verified existing' : 'Created'} directory \`${dirPath}\`${movedNote} inside the scoped project folder.`;
    }

    if (lastMsg.name === MOVE_PROJECT_FILE_TOOL_NAME) {
      if (parsed?.status === 'denied') {
        return `Move operation (\`${typeof parsed.source === 'string' ? parsed.source : 'file'}\`) was declined. No disk files were moved.`;
      }
      const src = typeof parsed?.source === 'string' ? parsed.source : 'source';
      const dest = typeof parsed?.destination === 'string' ? parsed.destination : 'destination';
      return `Moved \`${src}\` to \`${dest}\` inside the scoped project folder.`;
    }

    if (lastMsg.name === DELETE_DIRECTORY_TOOL_NAME) {
      if (parsed?.status === 'denied') {
        return `Directory deletion (\`${typeof parsed.path === 'string' ? parsed.path : 'directory'}\`) was declined. No disk directories were deleted.`;
      }
      const dirPath = typeof parsed?.path === 'string' ? parsed.path : 'directory';
      return `Deleted directory \`${dirPath}\` inside the scoped project folder.`;
    }

    if (lastMsg.name === COPY_PROJECT_FILE_TOOL_NAME) {
      if (parsed?.status === 'denied') {
        return `Copy operation (\`${typeof parsed.source === 'string' ? parsed.source : 'file'}\`) was declined. No disk files were copied.`;
      }
      const src = typeof parsed?.source === 'string' ? parsed.source : 'source';
      const dest = typeof parsed?.destination === 'string' ? parsed.destination : 'destination';
      return `Copied \`${src}\` to \`${dest}\` inside the scoped project folder.`;
    }

    if (lastMsg.name === GIT_STATUS_TOOL_NAME) {
      const branch = typeof parsed?.branch === 'string' ? parsed.branch : 'repo';
      const count = typeof parsed?.count === 'number' ? parsed.count : 0;
      return `Git status on \`${branch}\`: ${count} changed file${count === 1 ? '' : 's'}.`;
    }

    if (lastMsg.name === GIT_DIFF_TOOL_NAME) {
      return parsed?.empty ? 'No Git diff changes.' : 'Retrieved scoped Git diff.';
    }

    if (lastMsg.name === GIT_LOG_TOOL_NAME) {
      const count = typeof parsed?.count === 'number' ? parsed.count : 0;
      return `Retrieved ${count} recent Git commit${count === 1 ? '' : 's'}.`;
    }

    if (lastMsg.name === INSPECT_MEDIA_TOOL_NAME) {
      const target = typeof parsed?.path === 'string' ? parsed.path : 'file';
      return `Inspected metadata for \`${target}\`.`;
    }

    if (lastMsg.name === REVERT_PROJECT_CHANGES_TOOL_NAME) {
      if (parsed?.status === 'denied') {
        return 'Rollback operation was declined. No disk files were changed.';
      }
      const reverted = typeof parsed?.revertedCount === 'number' ? parsed.revertedCount : 0;
      return `Reverted ${reverted} recent project change${reverted === 1 ? '' : 's'}.`;
    }

    if (lastMsg.name === LIST_FILES_TOOL_NAME || lastMsg.name === FIND_FILES_TOOL_NAME) {
      const entries = Array.isArray(parsed?.entries)
        ? (parsed.entries as Array<{ path?: string; type?: string }>)
        : [];
      const subdir = typeof parsed?.subdir === 'string' ? parsed.subdir : '.';
      const preview = entries
        .slice(0, 12)
        .map((e) => `- \`${e.path ?? '?'}\`${e.type === 'dir' ? '/' : ''}`)
        .join('\n');
      return entries.length > 0
        ? `Inspected \`${subdir}\` and found **${entries.length}** item${entries.length === 1 ? '' : 's'}:\n\n${preview}${entries.length > 12 ? `\n- ...and ${entries.length - 12} more` : ''}`
        : `Inspected \`${subdir}\` — the folder is currently empty.`;
    }

    if (lastMsg.name === READ_FILE_LINES_TOOL_NAME) {
      const filePath = typeof parsed?.path === 'string' ? parsed.path : 'file';
      const startLine = typeof parsed?.start_line === 'number' ? parsed.start_line : 1;
      const endLine = typeof parsed?.end_line === 'number' ? parsed.end_line : startLine;
      const totalLines = typeof parsed?.total_lines === 'number' ? parsed.total_lines : endLine;
      const content = typeof parsed?.content === 'string' ? parsed.content : '';
      const snippet = content.split('\n').slice(0, 10).join('\n');
      return `Read \`${filePath}\` lines ${startLine}–${endLine} of ${totalLines}.${snippet ? `\n\n\`\`\`text\n${snippet}\n\`\`\`` : ''}`;
    }

    if (lastMsg.name === SEARCH_IN_FILES_TOOL_NAME) {
      const query = typeof parsed?.query === 'string' ? parsed.query : '';
      const matches = Array.isArray(parsed?.matches)
        ? (parsed.matches as Array<{ path?: string; line?: number; text?: string }>)
        : [];
      if (matches.length === 0) {
        return `Searched the project for \`${query}\` and found no matches.`;
      }
      const bullets = matches
        .slice(0, 8)
        .map((m) => `- \`${m.path ?? '?'}:${m.line ?? '?'}\` — ${(m.text ?? '').trim()}`)
        .join('\n');
      return `Found **${matches.length}** match${matches.length === 1 ? '' : 'es'} for \`${query}\`:\n\n${bullets}`;
    }

    if (lastMsg.name === EDIT_PROJECT_FILE_TOOL_NAME) {
      if (parsed?.status === 'denied') {
        return `Edit to \`${typeof parsed.path === 'string' ? parsed.path : 'project file'}\` was declined. No disk files were modified.`;
      }
      const filePath = typeof parsed?.path === 'string' ? parsed.path : 'project file';
      const appliedEdits = typeof parsed?.applied_edits === 'number' ? parsed.applied_edits : 1;
      const diffPreview = typeof parsed?.diff_preview === 'string' ? parsed.diff_preview : '';
      return `Applied ${appliedEdits} surgical edit${appliedEdits === 1 ? '' : 's'} to \`${filePath}\`.${diffPreview ? `\n\n\`\`\`diff\n${diffPreview}\n\`\`\`` : ''}`;
    }

    if (lastMsg.name === WRITE_PROJECT_FILE_TOOL_NAME) {
      if (parsed?.status === 'denied') {
        return `Write to \`${typeof parsed.path === 'string' ? parsed.path : 'project file'}\` was declined. No disk files were modified.`;
      }
      const filePath = typeof parsed?.path === 'string' ? parsed.path : 'project file';
      const action = parsed?.action === 'overwritten' ? 'Updated' : 'Created';
      const lines = typeof parsed?.lines === 'number' ? parsed.lines : undefined;
      return `${action} \`${filePath}\`${lines !== undefined ? ` (${lines} lines)` : ''} inside the scoped project folder.`;
    }

    if (lastMsg.name === RUN_CHECK_TOOL_NAME) {
      if (parsed?.status === 'denied') {
        return `Command execution (\`${typeof parsed.command === 'string' ? parsed.command : 'check'}\`) was declined by the user.`;
      }
      const command = typeof parsed?.command === 'string' ? parsed.command : 'check';
      const passed = parsed?.passed === true;
      const exitCode = typeof parsed?.exit_code === 'number' ? parsed.exit_code : passed ? 0 : 1;
      const output = (
        (typeof parsed?.stdout === 'string' ? parsed.stdout : '') +
        '\n' +
        (typeof parsed?.stderr === 'string' ? parsed.stderr : '')
      ).trim();
      const excerpt = output ? `\n\n\`\`\`text\n${output.slice(0, 600)}\n\`\`\`` : '';
      return `Check \`${command}\` ${passed ? 'passed' : 'failed'} (exit code ${exitCode}).${excerpt}`;
    }

    if (lastMsg.name === UPDATE_PLAN_TOOL_NAME) {
      const guidance = typeof parsed?.guidance === 'string' ? parsed.guidance : 'Plan updated.';
      return guidance;
    }

    if (lastMsg.name?.startsWith('mcp_')) {
      const text = typeof parsed?.content === 'string' ? parsed.content : JSON.stringify(parsed ?? {});
      return `Completed MCP tool \`${lastMsg.name}\`:\n\n\`\`\`text\n${text.slice(0, 600)}\n\`\`\``;
    }

    const filename = typeof parsed?.filename === 'string' ? parsed.filename : 'generated_file';
    const lines = typeof parsed?.lines === 'number' ? parsed.lines : undefined;
    const language = typeof parsed?.language === 'string' ? parsed.language : 'code';
    const lineNote = lines ? ` (${lines} lines)` : '';
    return `I've created \`${filename}\`${lineNote} and attached it as a preview card below so you can inspect, copy, or download the ${language} file without cluttering the chat.\n\nClick the file card at the bottom of this message to open the right-side preview drawer.`;
  }

  const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
  const lastUser = lastUserMsg?.content ?? exactPrompt;
  const attachedImgCount = lastUserMsg?.imageUrls?.length ?? 0;
  const sysContent = messages.find((m) => m.role === 'system')?.content ?? '';
  const lowerUser = (lastUser ?? '').toLowerCase();

  if (attachedImgCount > 0) {
    return `Received ${attachedImgCount} attached image${attachedImgCount === 1 ? '' : 's'} with your prompt (${lastUser?.trim() ? `"${lastUser.trim()}"` : 'image inspection'}). Switch to a loaded vision-capable local model (e.g. LowCon 1.2 4B or Qwen 3.5) in LM Studio for pixel-level visual analysis.`;
  }

  const hasPinnedRules = sysContent.includes('[Pinned Instructions & Facts]');
  const hasRetrievedMem = sysContent.includes('[Retrieved Memory]');
  const hasCustomSystemPrompt = sysContent.includes('[Custom System Prompt]');
  const profileNameMatch = /The user's name is "([^"]+)"/.exec(sysContent);
  const profileUsername = profileNameMatch?.[1]?.trim();

  let base: string;
  if (
    lowerUser.includes('example') ||
    lowerUser.includes('snippet') ||
    lowerUser.includes('show me how')
  ) {
    base =
      'Here is a concise inline snippet example (kept in chat rather than creating a standalone file):\n\n```rust\nfn factorial(n: u64) -> u64 {\n    match n {\n        0 | 1 => 1,\n        _ => n * factorial(n - 1),\n    }\n}\n```';
  } else if (lowerUser.includes('smaller model') || lowerUser.includes('constraint') || lowerUser.includes('context')) {
    base =
      "The model isn't remembering the whole conversation — it only sees the tokens packed into this turn's prompt. As chat history grows, unbudgeted interfaces silently push out earlier constraints.\n\nLowCon separates stored transcript history from active prompt context. Every turn reserves explicit reply space and safety margin first, packs core instructions, pinned rules, and the full user message without silent clipping, then fills remaining budget with scored local memory and newest turns.";
  } else if (lowerUser.includes('rust') || lowerUser.includes('memory')) {
    base =
      'Local memory notes are indexed with BM25 relevance scoring combined with session match, pin boost, and exponential recency decay. Pinned rules are packed independently into the prompt before keyword retrieval so critical constraints are never dropped when wording changes.';
  } else if (lowerUser.includes('offline') || lowerUser.includes('privacy') || lowerUser.includes('vault')) {
    base =
      'LowCon enforces a strict local boundary: remote endpoints are rejected before any request is issued, diagnostic logs scrub sensitive fields before storage, and the local storage vault seals persisted state using AES-256-GCM authenticated encryption derived via PBKDF2-SHA256.';
  } else {
    base = profileUsername
      ? `Hi ${profileUsername} — received your prompt cleanly within the active context budget. Running deterministic local inference on the loaded model profile with strict token accounting.`
      : `Received your prompt cleanly within the active context budget. Running deterministic local inference on the loaded model profile with strict token accounting.`;
  }

  const notes: string[] = [];
  if (hasPinnedRules) notes.push('active pinned project rules were verified in the system block');
  if (hasRetrievedMem) notes.push('relevant local memory excerpts were injected');
  if (hasCustomSystemPrompt) notes.push('your custom system prompt was applied');

  if (notes.length > 0) {
    return `${base}\n\nContext verification: ${notes.join(' and ')}.`;
  }
  return base;
}

function makeMockToolCall(name: string, args: Record<string, unknown>): ToolCallRecord {
  return {
    id: `call_mock_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    type: 'function',
    function: {
      name,
      arguments: JSON.stringify(args),
    },
  };
}

function findGeneratedFilesInMessages(messages: StructuredChatMessage[]): string[] {
  const filenames: string[] = [];
  const pushUnique = (name: string) => {
    const cleaned = name.trim();
    if (!cleaned) return;
    const idx = filenames.indexOf(cleaned);
    if (idx !== -1) filenames.splice(idx, 1);
    filenames.push(cleaned);
  };

  for (const msg of messages) {
    if (msg.role === 'assistant' && msg.tool_calls) {
      for (const tc of msg.tool_calls) {
        if (tc.function.name === CREATE_FILE_TOOL_NAME || tc.function.name === EDIT_FILE_TOOL_NAME) {
          const parsed = parseToolArgumentsJson(tc.function.arguments);
          if (typeof parsed?.filename === 'string') {
            pushUnique(parsed.filename);
          }
        }
      }
    }
    if (msg.role === 'assistant' && typeof msg.content === 'string') {
      const attachedMatches = msg.content.matchAll(
        /\[(?:Attached|Session) generated files[^:\]]*:\s*([^\]]+)\]/g,
      );
      for (const match of attachedMatches) {
        for (const entry of match[1].split(',')) {
          const name = entry.trim().replace(/\s*\([^)]*\)\s*$/, '').trim();
          if (name) pushUnique(name);
        }
      }
    }
    if (msg.role === 'system' && typeof msg.content === 'string') {
      const filesTabIdx = msg.content.indexOf('[Local Files Tab');
      if (filesTabIdx !== -1) {
        const block = msg.content.slice(filesTabIdx);
        for (const match of block.matchAll(/^- ([^\s(]+)\s*\(/gm)) {
          if (match[1]) pushUnique(match[1]);
        }
      }
    }
    if (msg.role === 'user' && typeof msg.content === 'string') {
      const inlineAttachMatches = msg.content.matchAll(
        /\[Attached local file:\s*([^\]]+)\]/gi,
      );
      for (const match of inlineAttachMatches) {
        if (match[1]) pushUnique(match[1]);
      }
      const indexedAttachMatches = msg.content.matchAll(
        /Attached file:\s*([^\s(]+)\s*\(/gi,
      );
      for (const match of indexedAttachMatches) {
        if (match[1]) pushUnique(match[1]);
      }
    }
    if (msg.role === 'tool' && typeof msg.content === 'string') {
      const parsed = parseToolArgumentsJson(msg.content);
      if (typeof parsed?.filename === 'string' && parsed.status === 'ok') {
        pushUnique(parsed.filename);
      }
    }
  }

  return filenames;
}

function buildMockCommentLineForFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.py') || lower.endsWith('.sh') || lower.endsWith('.yaml') || lower.endsWith('.yml')) {
    return '# Updated via LowCon edit_file tool';
  }
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    return '# Updated Markdown Report';
  }
  if (lower.endsWith('.html') || lower.endsWith('.htm') || lower.endsWith('.svg') || lower.endsWith('.xml')) {
    return '<!-- Updated via LowCon edit_file tool -->';
  }
  if (lower.endsWith('.rs')) {
    return '//! Updated via LowCon edit_file tool';
  }
  return '// Updated via LowCon edit_file tool';
}

function extractMathExpressionForMock(instruction: string): string | null {
  const backticked = /`([^`]+)`/.exec(instruction);
  if (backticked?.[1]?.trim()) {
    return backticked[1].trim();
  }
  const stripped = instruction
    .replace(
      /^(?:please\s+)?(?:use\s+calculate(?:\s+tool)?\s*(?:to|on|for|:)?\s*|calculate\s*|compute\s*|evaluate\s*|solve\s*|what\s+is\s*)/i,
      '',
    )
    .replace(/[?.!\s]+$/, '')
    .trim();
  if (!stripped) return null;
  const exprMatch = /[A-Za-z0-9_+\-*/%^().,\s]+/.exec(stripped);
  const candidate = (exprMatch ? exprMatch[0] : stripped).trim();
  return candidate.length > 0 ? candidate : null;
}

function detectMockToolCallRequest(
  messages: StructuredChatMessage[],
  tools?: ToolDefinition[],
): ToolCallRecord | null {
  if (!tools || tools.length === 0) return null;
  const lastMsg = messages[messages.length - 1];
  if (!lastMsg) return null;

  const availableNames = new Set(tools.map((t) => t.function.name));

  // Collect tool messages executed since the latest user message so Agent mode can run multi-step flows
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  const turnToolMsgs =
    lastUserIdx >= 0
      ? messages.slice(lastUserIdx + 1).filter((m) => m.role === 'tool')
      : [];
  const calledInThisTurn = new Set(turnToolMsgs.map((m) => m.name ?? ''));

  const lastUser = lastUserIdx >= 0 ? (messages[lastUserIdx].content ?? '') : '';
  const attachIdx = lastUser.search(/\n*\[Attached local file/i);
  const userInstruction = (attachIdx >= 0 ? lastUser.slice(0, attachIdx) : lastUser).trim();
  const attachmentSection = attachIdx >= 0 ? lastUser.slice(attachIdx) : '';
  const lower = userInstruction.toLowerCase();

  const explicitFilenameMatch = /\b([a-z0-9_./-]+\.(?:rs|ts|tsx|js|jsx|py|go|cpp|c|html|htm|css|json|sh|yaml|yml|md|markdown|csv|tsv|svg|txt))\b/i.exec(
    userInstruction,
  );
  const knownFiles = findGeneratedFilesInMessages(messages);

  // --- Agent mode multi-step deterministic mock flow ---
  const isAgentScopedMode =
    availableNames.has(LIST_FILES_TOOL_NAME) && availableNames.has(READ_FILE_LINES_TOOL_NAME);
  if (isAgentScopedMode || availableNames.has(UPDATE_PLAN_TOOL_NAME)) {
    const wantsRunCheck =
      availableNames.has(RUN_CHECK_TOOL_NAME) &&
      /\b(run_check|run check|run tests?|execute command|run command|verify tests?|npm test|pytest|node\s+-e)\b/i.test(
        userInstruction,
      );
    const wantsProjectEdit =
      availableNames.has(EDIT_PROJECT_FILE_TOOL_NAME) &&
      Boolean(explicitFilenameMatch) &&
      /\b(edit|modify|update|patch|change|replace|fix|refactor)\b/i.test(userInstruction);
    const wantsProjectWrite =
      availableNames.has(WRITE_PROJECT_FILE_TOOL_NAME) &&
      Boolean(explicitFilenameMatch) &&
      !wantsProjectEdit &&
      /\b(create|write|add|generate)\b/i.test(userInstruction);
    const wantsProjectSearch =
      availableNames.has(SEARCH_IN_FILES_TOOL_NAME) &&
      /\b(search_in_files|search|grep|find occurrences|find all|look for)\b/i.test(userInstruction) &&
      !/\bmemory\b/i.test(userInstruction);
    const wantsProjectRead =
      availableNames.has(READ_FILE_LINES_TOOL_NAME) &&
      Boolean(explicitFilenameMatch) &&
      /\b(read|inspect|open|show|check|review|view)\b/i.test(userInstruction);
    const wantsProjectList =
      availableNames.has(LIST_FILES_TOOL_NAME) &&
      /\b(list_files|list files|list project|explore|inspect (?:the )?(?:project|folder|repo|directory)|what files|project structure)\b/i.test(
        userInstruction,
      );

    // If a terminal action already ran in this turn, stop calling tools and summarize cleanly
    const finishedTerminalAgentStep =
      calledInThisTurn.has(EDIT_PROJECT_FILE_TOOL_NAME) ||
      calledInThisTurn.has(WRITE_PROJECT_FILE_TOOL_NAME) ||
      calledInThisTurn.has(RUN_CHECK_TOOL_NAME) ||
      (calledInThisTurn.has(SEARCH_IN_FILES_TOOL_NAME) && !wantsProjectEdit && !wantsRunCheck) ||
      (calledInThisTurn.has(LIST_FILES_TOOL_NAME) &&
        !wantsProjectRead &&
        !wantsProjectEdit &&
        !wantsProjectWrite &&
        !wantsRunCheck) ||
      (calledInThisTurn.has(READ_FILE_LINES_TOOL_NAME) && !wantsProjectEdit && !wantsRunCheck);

    if (finishedTerminalAgentStep) {
      return null;
    }

    const hasAgentIntent =
      wantsRunCheck ||
      wantsProjectEdit ||
      wantsProjectWrite ||
      wantsProjectSearch ||
      wantsProjectRead ||
      wantsProjectList;

    if (hasAgentIntent) {
      // Step 1: Set an execution plan first when update_plan is available
      if (
        availableNames.has(UPDATE_PLAN_TOOL_NAME) &&
        !calledInThisTurn.has(UPDATE_PLAN_TOOL_NAME)
      ) {
        const target = explicitFilenameMatch?.[1] ?? 'project files';
        const steps = wantsProjectEdit
          ? [
              { title: `Inspect ${target}`, status: 'in_progress' },
              { title: `Apply surgical edit to ${target}`, status: 'pending' },
              { title: 'Summarize verified changes', status: 'pending' },
            ]
          : wantsRunCheck
            ? [
                { title: 'Prepare verification command', status: 'in_progress' },
                { title: 'Run project check', status: 'pending' },
                { title: 'Report check outcome', status: 'pending' },
              ]
            : [
                { title: `Inspect ${target}`, status: 'in_progress' },
                { title: 'Report findings accurately', status: 'pending' },
              ];
        return makeMockToolCall(UPDATE_PLAN_TOOL_NAME, { steps });
      }

      if (wantsProjectSearch && !calledInThisTurn.has(SEARCH_IN_FILES_TOOL_NAME)) {
        const quoted = /[`"']([^`"']{2,60})[`"']/.exec(userInstruction);
        const query = quoted?.[1] ?? userInstruction.split(/\s+/).pop()?.replace(/[?.!]+$/, '') ?? 'export';
        return makeMockToolCall(SEARCH_IN_FILES_TOOL_NAME, { query });
      }

      if (
        (wantsProjectRead || wantsProjectEdit) &&
        explicitFilenameMatch?.[1] &&
        !calledInThisTurn.has(READ_FILE_LINES_TOOL_NAME)
      ) {
        return makeMockToolCall(READ_FILE_LINES_TOOL_NAME, {
          path: explicitFilenameMatch[1],
          start_line: 1,
          end_line: 40,
        });
      }

      if (wantsProjectEdit && explicitFilenameMatch?.[1] && !calledInThisTurn.has(EDIT_PROJECT_FILE_TOOL_NAME)) {
        const targetPath = explicitFilenameMatch[1];
        const replaceMatch = /\breplace\s+[`"']([^`"']+)[`"']\s+with\s+[`"']([^`"']*)[`"']/i.exec(
          userInstruction,
        );
        if (replaceMatch) {
          return makeMockToolCall(EDIT_PROJECT_FILE_TOOL_NAME, {
            path: targetPath,
            old_text: replaceMatch[1],
            new_text: replaceMatch[2],
          });
        }
        return makeMockToolCall(EDIT_PROJECT_FILE_TOOL_NAME, {
          path: targetPath,
          start_line: 1,
          end_line: 1,
          replacement: buildMockCommentLineForFilename(targetPath),
        });
      }

      if (wantsProjectWrite && explicitFilenameMatch?.[1] && !calledInThisTurn.has(WRITE_PROJECT_FILE_TOOL_NAME)) {
        const targetPath = explicitFilenameMatch[1];
        return makeMockToolCall(WRITE_PROJECT_FILE_TOOL_NAME, {
          path: targetPath,
          content: `${buildMockCommentLineForFilename(targetPath)}\nexport const ready = true;\n`,
        });
      }

      if (wantsRunCheck && !calledInThisTurn.has(RUN_CHECK_TOOL_NAME)) {
        const backtickedCmd = /`([^`]+)`/.exec(userInstruction)?.[1]?.trim();
        const command = backtickedCmd || 'node -e "console.log(\'agent-check-ok\')"';
        return makeMockToolCall(RUN_CHECK_TOOL_NAME, { command });
      }

      if (wantsProjectList && !calledInThisTurn.has(LIST_FILES_TOOL_NAME)) {
        return makeMockToolCall(LIST_FILES_TOOL_NAME, { max_depth: 3 });
      }
    }
  }

  // Standard single-step Chat/Tier1 tools stop once a tool message was just returned
  if (lastMsg.role === 'tool') return null;

  // 0. save_workspace_file (remember/store a file in the persistent Files tab ONLY when explicitly requested)
  const wantsFilesTabSave =
    availableNames.has(SAVE_WORKSPACE_FILE_TOOL_NAME) &&
    (hasExplicitWorkspaceFileSaveIntent(userInstruction) ||
      (/\bremember\b/i.test(userInstruction) &&
        (Boolean(attachmentSection) || Boolean(explicitFilenameMatch))));

  if (wantsFilesTabSave) {
    const attachmentNameMatch =
      /filename="([^"]+)"/i.exec(attachmentSection) ??
      /Attached local file:\s*([^\s\]]+)/i.exec(attachmentSection);
    const targetName =
      explicitFilenameMatch?.[1] ??
      attachmentNameMatch?.[1] ??
      knownFiles[knownFiles.length - 1] ??
      'remembered_notes.md';
    const quotedMatch = /[`"]([^`"\n]{4,})[`"]/.exec(userInstruction);
    const colonIdx = userInstruction.indexOf(':');
    const inlineContent =
      colonIdx !== -1 && userInstruction.slice(colonIdx + 1).trim().length > 0
        ? userInstruction.slice(colonIdx + 1).trim()
        : quotedMatch?.[1];
    return makeMockToolCall(SAVE_WORKSPACE_FILE_TOOL_NAME, {
      filename: targetName,
      ...(inlineContent ? { content: inlineContent } : {}),
    });
  }

  // 1. save_memory_note
  if (
    availableNames.has(SAVE_MEMORY_TOOL_NAME) &&
    /\b(save_memory_note|save (?:a |this )?(?:memory |vault )?note|remember that|pin (?:this )?(?:rule|note)(?: to (?:memory|vault|the vault))?|save (?:this )?to (?:memory|vault|the vault))\b/i.test(
      userInstruction,
    )
  ) {
    const isPinned = /\b(pin|pinned|always keep|project rule)\b/i.test(userInstruction);
    const cleanedBody = userInstruction
      .replace(
        /^(?:please\s+)?(?:call\s+save_memory_note\s*(?:with|for|:)?\s*|save (?:a |this )?(?:memory |vault )?note(?:\s+(?:saying|that|about|:))?\s*|remember that\s*|pin (?:this )?(?:rule|note)(?: to (?:memory|vault|the vault))?(?:\s*:|\s+that)?\s*|save (?:this )?to (?:memory|vault|the vault)(?:\s*:|\s+that)?\s*)/i,
        '',
      )
      .trim();
    const content = cleanedBody || userInstruction.trim() || 'Saved project note';
    const title = content.split(/[:.\n]/)[0]?.trim().slice(0, 48) || 'Saved memory note';
    return makeMockToolCall(SAVE_MEMORY_TOOL_NAME, {
      title,
      content,
      is_pinned: isPinned,
    });
  }

  // 2. search_memory
  if (
    availableNames.has(SEARCH_MEMORY_TOOL_NAME) &&
    /\b(search_memory|search (?:local )?(?:memory|vault|the vault)|search (?:my )?notes|check (?:memory|vault|the vault)|look up in (?:memory|vault|the vault)|recall from (?:memory|vault|the vault)|find (?:memory|vault) notes?)\b/i.test(
      userInstruction,
    )
  ) {
    const cleanedQuery = userInstruction
      .replace(
        /^(?:please\s+)?(?:call\s+search_memory\s*(?:for|with|:)?\s*|search (?:local )?(?:memory|vault|the vault)(?:\s+(?:for|about))?\s*|search (?:my )?notes(?:\s+(?:for|about))?\s*|check (?:memory|vault|the vault)(?:\s+(?:for|about))?\s*|look up in (?:memory|vault|the vault)(?:\s+(?:for|about))?\s*|recall from (?:memory|vault|the vault)(?:\s+(?:for|about))?\s*|find (?:memory|vault) notes?(?:\s+(?:for|about))?\s*)/i,
        '',
      )
      .replace(/[?.!]+$/, '')
      .trim();
    const pinnedOnly = /\bpinned\b/i.test(userInstruction) && !cleanedQuery;
    return makeMockToolCall(SEARCH_MEMORY_TOOL_NAME, {
      query: cleanedQuery || 'memory',
      limit: 5,
      ...(pinnedOnly ? { pinned_only: true } : {}),
    });
  }

  // 3. explicit read_attached_chunk command / line range
  const isIndexedAttachment =
    /\[Attached local file \(?index/i.test(attachmentSection) ||
    /Use read_attached_chunk\(/i.test(attachmentSection);
  const wantsExplicitReadChunk =
    /\b(read_attached_chunk|read chunk|read lines?|inspect lines?|show lines?)\b/i.test(
      userInstruction,
    ) ||
    (isIndexedAttachment && /\blines?\s*\d+(?:\s*(?:-|to|through)\s*\d+)?/i.test(userInstruction));

  const buildReadAttachedChunkCall = (): ToolCallRecord => {
    const filenameMatch =
      /filename="([^"]+)"/i.exec(attachmentSection) ??
      /Attached file:\s*([^\s(]+)/i.exec(attachmentSection) ??
      explicitFilenameMatch;
    const lineRangeMatch = /\blines?\s*(\d+)(?:\s*(?:-|to|through)\s*(\d+))?/i.exec(userInstruction);
    const startLine = lineRangeMatch ? Math.max(1, Number(lineRangeMatch[1])) : 1;
    const endLine = lineRangeMatch?.[2]
      ? Math.max(startLine, Number(lineRangeMatch[2]))
      : startLine + 39;
    return makeMockToolCall(READ_ATTACHED_CHUNK_TOOL_NAME, {
      ...(filenameMatch?.[1] ? { filename: filenameMatch[1] } : {}),
      start_line: startLine,
      end_line: endLine,
    });
  };

  if (availableNames.has(READ_ATTACHED_CHUNK_TOOL_NAME) && wantsExplicitReadChunk) {
    return buildReadAttachedChunkCall();
  }

  // 4. calculate (math, json_validate, regex_test, date_diff)
  if (availableNames.has(CALCULATE_TOOL_NAME)) {
    if (/\b(json_validate|validate json|check json|verify json)\b/i.test(userInstruction)) {
      const objStart = userInstruction.indexOf('{');
      const arrStart = userInstruction.indexOf('[');
      let jsonInput = '{}';
      if (objStart !== -1 && (arrStart === -1 || objStart < arrStart)) {
        const objEnd = userInstruction.lastIndexOf('}');
        if (objEnd > objStart) jsonInput = userInstruction.slice(objStart, objEnd + 1);
      } else if (arrStart !== -1) {
        const arrEnd = userInstruction.lastIndexOf(']');
        if (arrEnd > arrStart) jsonInput = userInstruction.slice(arrStart, arrEnd + 1);
      }
      return makeMockToolCall(CALCULATE_TOOL_NAME, { mode: 'json_validate', input: jsonInput });
    }

    if (/\b(regex_test|test regex|match regex)\b/i.test(userInstruction)) {
      const quoted = [...userInstruction.matchAll(/[`"']([^`"']+)[`"']/g)].map((m) => m[1]);
      return makeMockToolCall(CALCULATE_TOOL_NAME, {
        mode: 'regex_test',
        pattern: quoted[0] ?? '\\d+',
        input: quoted[1] ?? userInstruction,
        flags: 'g',
      });
    }

    if (/\b(date_diff|days between|difference between|how many days)\b/i.test(userInstruction)) {
      const dates = userInstruction.match(/\d{4}-\d{2}-\d{2}(?:T[0-9:.+-Z]+)?/g) ?? [];
      if (dates.length >= 2) {
        return makeMockToolCall(CALCULATE_TOOL_NAME, {
          mode: 'date_diff',
          start_date: dates[0],
          end_date: dates[1],
        });
      }
    }

    const looksLikeFileIntent =
      /\b(create|generate|write|build|make|save|edit|modify|update|patch)\b.*\b(file|script|module|program|\.[a-z0-9]{1,6})\b/i.test(
        userInstruction,
      );
    const sanitizedForMathCheck = userInstruction
      .replace(/\blines?\s*\d+(?:\s*[-–]\s*\d+)?/gi, ' ')
      .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');
    const hasMathOperatorOrFunc =
      /\d+\s*(?:\*\*|[+\-*/%^])\s*\d+|\d+\s*!|\b(?:sqrt|cbrt|root|sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|log|log10|log_10|log2|log_2|ln|lg|lb|exp|exp2|abs|round|floor|ceil|trunc|pow|min|max|sum|avg|mean|median|factorial|fact|comb|perm|gcd|lcm|hypot)\s*\(/i.test(
        sanitizedForMathCheck,
      );
    const wantsMath =
      !looksLikeFileIntent &&
      ((/\b(calculate|compute|evaluate|solve)\b/i.test(userInstruction) &&
        (/\d/.test(sanitizedForMathCheck) || hasMathOperatorOrFunc)) ||
        hasMathOperatorOrFunc);
    if (wantsMath) {
      const expr = extractMathExpressionForMock(userInstruction);
      if (expr) {
        return makeMockToolCall(CALCULATE_TOOL_NAME, { mode: 'math', expression: expr });
      }
    }
  }

  // 5. edit_file
  const hasEditVerb = /\b(edit|modify|update|patch|change|replace|fix|refactor|rename)\b/i.test(
    userInstruction,
  );
  const hasFileOrCodeTarget =
    Boolean(explicitFilenameMatch) ||
    /\b(file|script|module|program|code|function|line|lines)\b/i.test(userInstruction);
  const wantsEdit =
    /\b(edit_file)\b/i.test(userInstruction) ||
    (hasEditVerb &&
      (Boolean(explicitFilenameMatch) || (knownFiles.length > 0 && hasFileOrCodeTarget)));

  if (availableNames.has(EDIT_FILE_TOOL_NAME) && wantsEdit) {
    const renameMatch =
      /\brename\s+(?:the\s+file\s+)?[`"']?([A-Za-z0-9_.\-/\\]+\.[A-Za-z0-9]{1,8})[`"']?\s+to\s+[`"']?([A-Za-z0-9_.\-/\\]+\.[A-Za-z0-9]{1,8})[`"']?/i.exec(
        userInstruction,
      ) ??
      /\brename\b[^.\n]*?\bto\s+[`"']?([A-Za-z0-9_.\-/\\]+\.[A-Za-z0-9]{1,8})[`"']?/i.exec(
        userInstruction,
      );
    if (renameMatch) {
      const targetFilename =
        renameMatch.length >= 3 && renameMatch[2]
          ? renameMatch[1]
          : explicitFilenameMatch?.[1] ?? knownFiles[knownFiles.length - 1] ?? 'example.ts';
      const newFilename = renameMatch.length >= 3 && renameMatch[2] ? renameMatch[2] : renameMatch[1];
      return makeMockToolCall(EDIT_FILE_TOOL_NAME, {
        filename: targetFilename,
        new_filename: newFilename,
      });
    }

    const targetFilename =
      explicitFilenameMatch?.[1] ?? knownFiles[knownFiles.length - 1] ?? 'example.ts';
    const replaceMatch = /\breplace\s+[`"']([^`"']+)[`"']\s+with\s+[`"']([^`"']*)[`"']/i.exec(
      userInstruction,
    );
    if (replaceMatch) {
      return makeMockToolCall(EDIT_FILE_TOOL_NAME, {
        filename: targetFilename,
        old_text: replaceMatch[1],
        new_text: replaceMatch[2],
      });
    }

    const lineRangeMatch = /\blines?\s*(\d+)(?:\s*(?:-|to|through)\s*(\d+))?/i.exec(userInstruction);
    const startLine = lineRangeMatch ? Number(lineRangeMatch[1]) : 1;
    const endLine = lineRangeMatch?.[2] ? Number(lineRangeMatch[2]) : startLine;
    return makeMockToolCall(EDIT_FILE_TOOL_NAME, {
      filename: targetFilename,
      start_line: startLine,
      end_line: Math.max(startLine, endLine),
      replacement: buildMockCommentLineForFilename(targetFilename),
    });
  }

  // 6. implicit indexed attachment chunk read
  if (availableNames.has(READ_ATTACHED_CHUNK_TOOL_NAME) && isIndexedAttachment) {
    return buildReadAttachedChunkCall();
  }

  // 6. create_file
  if (!availableNames.has(CREATE_FILE_TOOL_NAME)) return null;

  const wantsSnippetOnly =
    /\b(example|snippet|one-liner|short code|show me how)\b/.test(lower) &&
    !/\b(file|script|module|program)\b/.test(lower);
  if (wantsSnippetOnly) return null;

  const wantsFile =
    /\b(create|generate|write|build|make|save)\b.*\b(file|script|module|program|report|chart|diagram|widget|table|\.[a-z0-9]{1,8})\b/.test(
      lower,
    ) ||
    /\b[a-z0-9_-]+\.(rs|ts|tsx|js|py|go|cpp|c|html|htm|css|json|sh|yaml|yml|md|markdown|csv|tsv|svg)\b/.test(
      lower,
    );
  if (!wantsFile) return null;

  if (lower.includes('rust') || lower.includes('.rs')) {
    const content = `//! A singly linked list where the \`Node<T>\` methods do the work recursively.
//!
//! Run the demo:  rustc recursive_linked_list.rs && ./recursive_linked_list
//! Run the tests: rustc --test recursive_linked_list.rs && ./recursive_linked_list

use std::fmt;

type Link<T> = Option<Box<Node<T>>>;

#[derive(Debug)]
struct Node<T> {
    value: T,
    next: Link<T>,
}

impl<T> Node<T> {
    fn new(value: T) -> Self {
        Node { value, next: None }
    }

    /// Recursively walk to the tail and attach a new node.
    fn push_back(&mut self, value: T) {
        match &mut self.next {
            Some(next) => next.push_back(value),
            None => self.next = Some(Box::new(Node::new(value))),
        }
    }

    /// Length of the chain starting at this node.
    fn len(&self) -> usize {
        1 + self.next.as_ref().map_or(0, |n| n.len())
    }

    /// Borrow the value \`index\` nodes further down the chain.
    fn get(&self, index: usize) -> Option<&T> {
        if index == 0 {
            Some(&self.value)
        } else {
            self.next.as_ref()?.get(index - 1)
        }
    }
}

#[derive(Debug, Default)]
pub struct List<T> {
    head: Link<T>,
}

impl<T> List<T> {
    pub fn new() -> Self {
        List { head: None }
    }

    pub fn push_back(&mut self, value: T) {
        match &mut self.head {
            Some(head) => head.push_back(value),
            None => self.head = Some(Box::new(Node::new(value))),
        }
    }

    pub fn len(&self) -> usize {
        self.head.as_ref().map_or(0, |n| n.len())
    }

    pub fn is_empty(&self) -> bool {
        self.head.is_none()
    }

    pub fn get(&self, index: usize) -> Option<&T> {
        self.head.as_ref()?.get(index)
    }
}

impl<T: fmt::Display> fmt::Display for List<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "[")?;
        let mut cur = self.head.as_ref();
        while let Some(node) = cur {
            write!(f, "{}", node.value)?;
            if node.next.is_some() {
                write!(f, " -> ")?;
            }
            cur = node.next.as_ref();
        }
        write!(f, "]")
    }
}

fn main() {
    let mut list = List::new();
    list.push_back(1);
    list.push_back(2);
    list.push_back(3);
    println!("List: {} (len={})", list, list.len());
}
`;
    return makeMockToolCall(CREATE_FILE_TOOL_NAME, {
      filename: 'recursive_linked_list.rs',
      title: 'Recursive linked list',
      language: 'rust',
      content,
    });
  }

  if (lower.includes('.svg') || /\bsvg\b/.test(lower)) {
    return makeMockToolCall(CREATE_FILE_TOOL_NAME, {
      filename: 'context_budget.svg',
      title: 'Context Budget Diagram',
      language: 'svg',
      content: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 120" width="360" height="120">
  <rect x="0" y="0" width="360" height="120" rx="10" fill="#F7F8F9" stroke="#D3D8DF" />
  <text x="16" y="28" font-family="sans-serif" font-size="14" font-weight="700" fill="#161B26">LowCon 8K Budget Partition</text>
  <rect x="16" y="46" width="230" height="24" rx="4" fill="#2A3FE0" />
  <rect x="250" y="46" width="64" height="24" rx="4" fill="#1D7A4E" />
  <rect x="318" y="46" width="26" height="24" rx="4" fill="#AAB2BF" />
  <text x="16" y="92" font-family="sans-serif" font-size="11" fill="#444D5C">Prompt (75%) · Reply Reserve (20%) · Safety (5%)</text>
</svg>`,
    });
  }

  if (lower.includes('.csv') || lower.includes('.tsv') || /\b(csv|tsv)\b/.test(lower)) {
    const isTsv = lower.includes('.tsv') || /\btsv\b/.test(lower);
    const sep = isTsv ? '\t' : ',';
    return makeMockToolCall(CREATE_FILE_TOOL_NAME, {
      filename: isTsv ? 'metrics.tsv' : 'metrics.csv',
      title: 'Local Benchmark Metrics',
      language: isTsv ? 'tsv' : 'csv',
      content: [
        ['Profile', 'ContextLimit', 'PromptBudget', 'Status'].join(sep),
        ['Qwen2.5-7B', '8192', '6144', 'Ready'].join(sep),
        ['Llama3-8B', '16384', '12288', 'Verified'].join(sep),
        ['OfflineMock', '131072', '98304', 'Deterministic'].join(sep),
      ].join('\n'),
    });
  }

  if (lower.includes('.html') || lower.includes('.htm') || /\bhtml\b/.test(lower)) {
    return makeMockToolCall(CREATE_FILE_TOOL_NAME, {
      filename: 'widget.html',
      title: 'Budget Calculator Widget',
      language: 'html',
      content: `<!DOCTYPE html>
<html>
<head><title>LowCon Widget</title></head>
<body style="font-family: system-ui, sans-serif; padding: 16px; color: #161B26;">
  <h2 style="margin-top:0;">Context Partition Preview</h2>
  <p id="summary">8192 total tokens · 20% reply reserve</p>
  <button id="btn" style="padding: 6px 12px; border-radius: 6px; border: 1px solid #2A3FE0; background: #2A3FE0; color: #fff; cursor: pointer;">Test 16K</button>
  <script>
    document.getElementById('btn').addEventListener('click', function () {
      document.getElementById('summary').textContent = '16384 total tokens · 12288 prompt budget';
    });
  </script>
</body>
</html>`,
    });
  }

  if (lower.includes('.md') || lower.includes('.markdown') || /\bmarkdown\b/.test(lower)) {
    return makeMockToolCall(CREATE_FILE_TOOL_NAME, {
      filename: 'summary.md',
      title: 'Context Strategy Summary',
      language: 'markdown',
      content: `# LowCon Context Strategy\n\n- **Budget-first assembly:** Reserves output and safety margin before packing history.\n- **Pinned rules:** Always preserved regardless of keyword overlap.\n- **Tier 1 tools:** Safe math, surgical file edits, chunked attachments, and local memory.\n`,
    });
  }

  const isPython = lower.includes('python') || lower.includes('.py');
  const filename = isPython ? 'script.py' : 'example.ts';
  const language = isPython ? 'python' : 'typescript';
  const content = isPython
    ? `#!/usr/bin/env python3
"""Generated local Python script."""


def main() -> None:
    print("Hello from LowCon generated file!")


if __name__ == "__main__":
    main()
`
    : `export function greetLocal(name: string): string {
  return \`Hello from \${name}!\`;
}

console.log(greetLocal('LowCon'));
`;

  return makeMockToolCall(CREATE_FILE_TOOL_NAME, {
    filename,
    title: isPython ? 'Generated Python script' : 'Generated TypeScript module',
    language,
    content,
  });
}

export async function fetchLocalGgufRuntime(
  customPath?: string,
): Promise<{ ok: true; status: LocalGgufRuntimeStatus } | { ok: false; error: string }> {
  try {
    const query = customPath?.trim()
      ? `?customPath=${encodeURIComponent(customPath.trim())}`
      : '';
    const resp = await fetch(`/api/local-gguf/runtime${query}`, { method: 'GET' });
    const data = (await resp.json().catch(() => null)) as
      | (LocalGgufRuntimeStatus & { error?: string })
      | null;
    if (!resp.ok || !data) {
      return { ok: false, error: data?.error ?? `HTTP ${resp.status}` };
    }
    return { ok: true, status: data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function scanLocalGgufFolder(
  folderPath: string,
): Promise<
  | {
      ok: true;
      rootDir: string;
      models: DiscoveredGgufModel[];
      mmprojFiles: Array<{ path: string; relativePath: string; filename: string; sizeBytes: number }>;
      excludedCount: number;
    }
  | { ok: false; error: string }
> {
  try {
    const resp = await fetch('/api/local-gguf/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderPath }),
    });
    const data = (await resp.json().catch(() => null)) as {
      ok?: boolean;
      rootDir?: string;
      models?: DiscoveredGgufModel[];
      mmprojFiles?: Array<{ path: string; relativePath: string; filename: string; sizeBytes: number }>;
      excludedCount?: number;
      error?: string;
    } | null;
    if (!resp.ok || !data?.ok) {
      return { ok: false, error: data?.error ?? `HTTP ${resp.status}` };
    }
    return {
      ok: true,
      rootDir: data.rootDir ?? folderPath,
      models: Array.isArray(data.models) ? data.models : [],
      mmprojFiles: Array.isArray(data.mmprojFiles) ? data.mmprojFiles : [],
      excludedCount: typeof data.excludedCount === 'number' ? data.excludedCount : 0,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function loadLocalGgufModel(params: {
  modelPath: string;
  mmprojPath?: string;
  modelId?: string;
  contextLength?: number;
  gpuLayers?: GpuLayersSetting;
  flashAttention?: GgufFlashAttentionMode;
  cacheTypeK?: GgufKvCacheType;
  cacheTypeV?: GgufKvCacheType;
  threads?: number;
  batchSize?: number;
  ubatchSize?: number;
  draftModelPath?: string;
  extraArgs?: string;
  llamaServerPath?: string;
  forceReload?: boolean;
  signal?: AbortSignal;
}): Promise<
  | {
      ok: true;
      endpoint: string;
      port: number;
      pid: number | null;
      ctxSize: number;
      gpuLayers?: number | string;
      flashAttention?: GgufFlashAttentionMode;
      cacheTypeK?: GgufKvCacheType;
      cacheTypeV?: GgufKvCacheType;
      threads?: number;
      batchSize?: number;
      ubatchSize?: number;
      draftModelPath?: string;
      extraArgs?: string;
      modelId: string;
      backendVariant: string;
      binaryPath?: string;
      runtimeFamily?: GgufRuntimeFamily;
      runtimeLabel?: string;
      reloaded?: boolean;
    }
  | { ok: false; error: string }
> {
  try {
    const { signal, ...bodyParams } = params;
    const resp = await fetch('/api/local-gguf/load', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyParams),
      signal,
    });
    const data = (await resp.json().catch(() => null)) as {
      ok?: boolean;
      endpoint?: string;
      port?: number;
      pid?: number | null;
      ctxSize?: number;
      gpuLayers?: number | string;
      flashAttention?: GgufFlashAttentionMode;
      cacheTypeK?: GgufKvCacheType;
      cacheTypeV?: GgufKvCacheType;
      threads?: number;
      batchSize?: number;
      ubatchSize?: number;
      draftModelPath?: string;
      extraArgs?: string;
      modelId?: string;
      backendVariant?: string;
      binaryPath?: string;
      runtimeFamily?: GgufRuntimeFamily;
      runtimeLabel?: string;
      reloaded?: boolean;
      error?: string;
    } | null;
    if (!resp.ok || !data?.ok || !data.endpoint) {
      return { ok: false, error: data?.error ?? `HTTP ${resp.status}` };
    }
    return {
      ok: true,
      endpoint: data.endpoint,
      port: data.port ?? 0,
      pid: data.pid ?? null,
      ctxSize: data.ctxSize ?? params.contextLength ?? 8192,
      gpuLayers: data.gpuLayers,
      flashAttention: data.flashAttention,
      cacheTypeK: data.cacheTypeK,
      cacheTypeV: data.cacheTypeV,
      threads: data.threads,
      batchSize: data.batchSize,
      ubatchSize: data.ubatchSize,
      draftModelPath: data.draftModelPath,
      extraArgs: data.extraArgs,
      modelId: data.modelId ?? params.modelId ?? params.modelPath,
      backendVariant: data.backendVariant ?? 'Native',
      binaryPath: data.binaryPath,
      runtimeFamily: data.runtimeFamily,
      runtimeLabel: data.runtimeLabel,
      reloaded: data.reloaded,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function ensureLocalServerContext(params: {
  endpoint: string;
  model: string;
  targetContextLength: number;
  forceReload?: boolean;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; reloaded?: boolean; modelToUse?: string; error?: string }> {
  const normalized = normalizeApiEndpoint(params.endpoint);
  if (!isLocalEndpoint(normalized)) {
    return {
      ok: false,
      error: `LowCon privacy boundary: Remote endpoint '${normalized}' rejected.`,
    };
  }
  try {
    const resp = await fetch('/api/local-llm/ensure-context', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: normalized,
        model: params.model,
        target_context_length: params.targetContextLength,
        force_reload: Boolean(params.forceReload),
      }),
      signal: params.signal,
    });
    const data = (await resp.json().catch(() => null)) as {
      ok?: boolean;
      reloaded?: boolean;
      modelToUse?: string;
      error?: string;
    } | null;
    if (!resp.ok || !data?.ok) {
      return { ok: false, error: data?.error ?? `HTTP ${resp.status}` };
    }
    return {
      ok: true,
      reloaded: data.reloaded,
      modelToUse: data.modelToUse,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function unloadLocalGgufModel(signal?: AbortSignal): Promise<{ ok: boolean; error?: string }> {
  try {
    const resp = await fetch('/api/local-gguf/unload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      signal,
    });
    const data = (await resp.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (!resp.ok) {
      return { ok: false, error: data?.error ?? `HTTP ${resp.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Async non-blocking model fetch against a local OpenAI-compatible server via the loopback proxy.
 */
export async function fetchLocalLmStudioModels(
  rawEndpoint: string,
  logger: DiagnosticLogger,
  options: {
    backendType?: BackendType;
    modelsDir?: string;
    llamaServerPath?: string;
  } = {},
): Promise<
  | {
      ok: true;
      endpoint: string;
      models: string[];
      discoveredModels?: DiscoveredGgufModel[];
      mmprojFiles?: Array<{ path: string; relativePath: string; filename: string; sizeBytes: number }>;
      runtime?: LocalGgufRuntimeStatus;
    }
  | { ok: false; error: string }
> {
  const isLowconLocal = options.backendType === 'lowcon_local';
  const normalized = rawEndpoint.trim() ? normalizeApiEndpoint(rawEndpoint) : 'http://127.0.0.1:41740/v1';
  if (!isLowconLocal && !isLocalEndpoint(normalized)) {
    const err = `LowCon privacy boundary: Remote endpoint '${normalized}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`;
    logger.warn('inference', err);
    return { ok: false, error: err };
  }

  logger.info(
    'inference',
    isLowconLocal
      ? `Scanning local GGUF folder (${options.modelsDir || 'unconfigured'})`
      : `Testing local server connection at ${normalized}`,
  );
  try {
    const resp = await fetch('/api/local-llm/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: normalized,
        ...(options.backendType ? { backendType: options.backendType } : {}),
        ...(options.modelsDir !== undefined ? { modelsDir: options.modelsDir } : {}),
        ...(options.llamaServerPath ? { llamaServerPath: options.llamaServerPath } : {}),
      }),
    });
    const data = (await resp.json()) as {
      endpoint?: string;
      models?: string[];
      discoveredModels?: DiscoveredGgufModel[];
      mmprojFiles?: Array<{ path: string; relativePath: string; filename: string; sizeBytes: number }>;
      runtime?: LocalGgufRuntimeStatus;
      error?: string;
    };
    if (!resp.ok) {
      const msg = data.error ?? `HTTP ${resp.status} while querying ${normalized}/models`;
      logger.error('inference', `Model fetch failed: ${msg}`);
      return { ok: false, error: msg };
    }
    const rawModels = Array.isArray(data.models) ? data.models : [];
    const models = filterVisibleLmModels(rawModels);
    logger.info('inference', `Connected to ${normalized}: found ${models.length} model(s)`);
    return {
      ok: true,
      endpoint: data.endpoint ?? normalized,
      models,
      ...(data.discoveredModels ? { discoveredModels: data.discoveredModels } : {}),
      ...(data.mmprojFiles ? { mmprojFiles: data.mmprojFiles } : {}),
      ...(data.runtime ? { runtime: data.runtime } : {}),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error('inference', `Network error contacting local proxy: ${msg}`);
    return { ok: false, error: `Failed to reach local server proxy: ${msg}` };
  }
}

/**
 * Unloads all loaded models on the local OpenAI-compatible / LM Studio server.
 * Supports `beacon` mode (`navigator.sendBeacon` / `keepalive`) for tab/app exit.
 */
export async function unloadLocalLmModels(
  rawEndpoint: string,
  models: string[],
  options: { beacon?: boolean; logger?: DiagnosticLogger; backendType?: BackendType; signal?: AbortSignal } = {},
): Promise<{ ok: boolean; unloaded?: string[]; error?: string }> {
  const normalized = rawEndpoint.trim() ? normalizeApiEndpoint(rawEndpoint) : '';
  if (normalized && !isLocalEndpoint(normalized)) {
    const err = `LowCon privacy boundary: Remote endpoint '${normalized}' rejected for unload.`;
    options.logger?.warn('inference', err);
    return { ok: false, error: err };
  }

  const payload = JSON.stringify({
    endpoint: normalized,
    models: models.filter((m) => typeof m === 'string' && m.trim().length > 0),
    ...(options.backendType ? { backendType: options.backendType } : {}),
  });

  if (options.beacon) {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        const sent = navigator.sendBeacon(
          '/api/local-llm/unload-all',
          new Blob([payload], { type: 'application/json' }),
        );
        if (sent) {
          return { ok: true };
        }
      }
      void fetch('/api/local-llm/unload-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      }).catch(() => {});
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  try {
    const resp = await fetch('/api/local-llm/unload-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: options.signal,
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      unloaded?: string[];
      error?: string;
    };
    if (!resp.ok) {
      return { ok: false, error: data.error ?? `HTTP ${resp.status}` };
    }
    return { ok: true, unloaded: Array.isArray(data.unloaded) ? data.unloaded : [] };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    options.logger?.warn('inference', `Failed to unload local server models: ${msg}`);
    return { ok: false, error: msg };
  }
}

function splitIntoStreamTokens(text: string): string[] {
  const tokens: string[] = [];
  let buf = '';
  for (const ch of text) {
    buf += ch;
    if (/\s/.test(ch) || /[.,!?;:]/.test(ch)) {
      tokens.push(buf);
      buf = '';
    }
  }
  if (buf) tokens.push(buf);
  return tokens;
}

/**
 * Manages real worker lifecycle (loading, loaded, generating, cancellation) so UI badges
 * and generation preconditions always reflect actual backend readiness.
 */
export class InferenceController {
  private status: WorkerStatus = { state: 'unloaded' };
  private loadedModel: ModelProfile | null = null;
  private activeAbort: AbortController | null = null;
  private auxiliaryAbort: AbortController | null = null;
  private logger: DiagnosticLogger;
  private onStatusChange: (status: WorkerStatus) => void;

  constructor(logger: DiagnosticLogger, onStatusChange: (status: WorkerStatus) => void) {
    this.logger = logger;
    this.onStatusChange = onStatusChange;
  }

  getStatus(): WorkerStatus {
    return this.status;
  }

  getLoadedModel(): ModelProfile | null {
    return this.loadedModel;
  }

  isLoaded(): boolean {
    return this.status.state === 'loaded' || this.status.state === 'generating';
  }

  private setStatus(next: WorkerStatus): void {
    this.status = next;
    this.onStatusChange(next);
  }

  loadModel(profile: ModelProfile): { ok: true } | { ok: false; error: string } {
    this.cancelGeneration();
    this.setStatus({ state: 'loading', modelId: profile.id, modelName: profile.name });

    const isLowconManaged = profile.backendType === 'lowcon_local';
    if (!isInProcessTestProfile(profile) && !isLowconManaged && !isLocalEndpoint(profile.filePath)) {
      const msg = `Privacy boundary rejected non-loopback endpoint '${profile.filePath}'.`;
      this.loadedModel = null;
      this.setStatus({ state: 'error', message: msg });
      this.logger.error('worker', msg);
      return { ok: false, error: msg };
    }

    this.loadedModel = profile;
    const contextLimit = profile.contextOverride ?? profile.contextLimit;
    this.setStatus({
      state: 'loaded',
      modelId: profile.id,
      modelName: profile.name,
      backend: profile.backendType,
      contextLimit,
    });
    this.logger.info(
      'worker',
      `Loaded model '${profile.name}' (backend=${profile.backendType}, context_limit=${contextLimit})`,
    );
    return { ok: true };
  }

  unloadModel(): void {
    this.cancelGeneration();
    const prevName = this.loadedModel?.name;
    this.loadedModel = null;
    this.setStatus({ state: 'unloaded' });
    if (prevName) {
      this.logger.info('worker', `Unloaded model '${prevName}'`);
    }
  }

  cancelGeneration(): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    if (this.auxiliaryAbort) {
      this.auxiliaryAbort.abort();
      this.auxiliaryAbort = null;
    }
  }

  /**
   * Executes a single isolated inference step against `modelOverride` (used by
   * sequential Swarm workers) without overwriting `loadedModel` or persistent state.
   */
  async runAuxiliaryGeneration(
    modelOverride: ModelProfile,
    params: GenerationParams,
    externalSignal: AbortSignal | undefined,
    callbacks: StreamCallbacks,
  ): Promise<void> {
    const contextLimit = modelOverride.contextOverride ?? modelOverride.contextLimit;
    const renderedTokens = estimateTokensConservative(params.exactRenderedPrompt);
    const toolsTokens =
      params.tools && params.tools.length > 0
        ? estimateTokensConservative(JSON.stringify(params.tools))
        : 0;
    const promptTokens = renderedTokens + toolsTokens;
    const effectiveMaxAllowed =
      params.tools && params.tools.length > 0 ? Math.ceil(contextLimit * 1.15) : contextLimit;
    if (renderedTokens > contextLimit || promptTokens > effectiveMaxAllowed) {
      const msg = `Worker prompt token estimate (${promptTokens}) exceeds worker context limit (${contextLimit}).`;
      this.logger.error('worker', msg);
      callbacks.onError(msg);
      return;
    }

    if (this.auxiliaryAbort) {
      this.auxiliaryAbort.abort();
    }
    const abortController = new AbortController();
    this.auxiliaryAbort = abortController;
    const onExternalAbort = () => abortController.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        abortController.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      if (isInProcessTestProfile(modelOverride)) {
        await this.streamFromMock(params, abortController.signal, callbacks);
      } else {
        await this.streamFromLmStudio(modelOverride, params, abortController.signal, callbacks);
      }
    } catch (err) {
      if (abortController.signal.aborted) {
        callbacks.onCancelled();
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error('worker', `Swarm worker inference error: ${msg}`);
        callbacks.onError(msg);
      }
    } finally {
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
      if (this.auxiliaryAbort === abortController) {
        this.auxiliaryAbort = null;
      }
    }
  }

  async startGeneration(
    sessionId: string,
    params: GenerationParams,
    callbacks: StreamCallbacks,
  ): Promise<void> {
    if (!this.loadedModel || !this.isLoaded()) {
      const msg = 'No model is loaded in the inference worker. Load a model in Models or Settings first.';
      this.logger.error('worker', msg);
      callbacks.onError(msg);
      return;
    }

    const activeModel = this.loadedModel;
    const contextLimit = activeModel.contextOverride ?? activeModel.contextLimit;
    const renderedTokens = estimateTokensConservative(params.exactRenderedPrompt);
    const toolsTokens =
      params.tools && params.tools.length > 0
        ? estimateTokensConservative(JSON.stringify(params.tools))
        : 0;
    const promptTokens = renderedTokens + toolsTokens;
    const effectiveMaxAllowed =
      params.tools && params.tools.length > 0 ? Math.ceil(contextLimit * 1.15) : contextLimit;
    if (renderedTokens > contextLimit || promptTokens > effectiveMaxAllowed) {
      const msg = `Prompt token estimate (${promptTokens}) exceeds loaded model context limit (${contextLimit}).`;
      this.logger.error('worker', msg);
      callbacks.onError(msg);
      return;
    }

    this.cancelGeneration();
    const abortController = new AbortController();
    this.activeAbort = abortController;
    this.setStatus({
      state: 'generating',
      modelId: activeModel.id,
      modelName: activeModel.name,
      sessionId,
    });

    const restoreLoadedStatus = () => {
      if (this.loadedModel && this.loadedModel.id === activeModel.id) {
        this.setStatus({
          state: 'loaded',
          modelId: activeModel.id,
          modelName: activeModel.name,
          backend: activeModel.backendType,
          contextLimit: activeModel.contextOverride ?? activeModel.contextLimit,
        });
      }
    };

    try {
      if (isInProcessTestProfile(activeModel)) {
        await this.streamFromMock(params, abortController.signal, callbacks);
      } else {
        await this.streamFromLmStudio(activeModel, params, abortController.signal, callbacks);
      }
    } catch (err) {
      if (abortController.signal.aborted) {
        callbacks.onCancelled();
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error('worker', `Inference error: ${msg}`);
        callbacks.onError(msg);
      }
    } finally {
      if (this.activeAbort === abortController) {
        this.activeAbort = null;
      }
      restoreLoadedStatus();
    }
  }

  private async streamFromMock(
    params: GenerationParams,
    signal: AbortSignal,
    callbacks: StreamCallbacks,
  ): Promise<void> {
    if (params.tools && params.tools.length > 0 && params.toolChoice !== 'none') {
      const mockToolCall = detectMockToolCallRequest(params.structuredMessages, params.tools);
      if (mockToolCall) {
        callbacks.onToolCallDetected?.(mockToolCall.function.name);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 120);
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
        if (signal.aborted) {
          callbacks.onCancelled();
          return;
        }
        callbacks.onComplete(18, 'tool_calls', {
          tokensPerSecond: 45,
          toolCalls: [mockToolCall],
        });
        return;
      }
    }

    const fullReply = generateDeterministicMockReply(
      params.exactRenderedPrompt,
      params.structuredMessages,
    );
    const tokens = splitIntoStreamTokens(fullReply);
    const startedAt = performance.now();
    let emitted = 0;
    let stopReason: StreamStopReason = 'done';

    const calcTps = (count: number): number => {
      if (count <= 0) return 0;
      const elapsedSecs = Math.max(0.05, (performance.now() - startedAt) / 1000);
      return Number((count / elapsedSecs).toFixed(1));
    };

    for (const token of tokens) {
      if (signal.aborted) {
        callbacks.onCancelled();
        return;
      }

      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 14);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });

      if (signal.aborted) {
        callbacks.onCancelled();
        return;
      }

      if (params.stopSequences.some((seq) => seq && token.includes(seq))) {
        stopReason = 'stop_sequence';
        break;
      }

      emitted += 1;
      callbacks.onToken(token);
      callbacks.onProgress?.({
        totalTokens: emitted,
        tokensPerSecond: calcTps(emitted),
        isThinking: false,
      });

      if (emitted >= params.maxTokens) {
        stopReason = 'max_tokens';
        break;
      }
    }

    callbacks.onComplete(emitted, stopReason, { tokensPerSecond: calcTps(emitted) });
  }

  private async streamFromLmStudio(
    activeModel: ModelProfile,
    params: GenerationParams,
    signal: AbortSignal,
    callbacks: StreamCallbacks,
    allowContextRetry = true,
  ): Promise<void> {
    const backendType = params.backendType ?? activeModel.backendType;
    const isLowconLocal = backendType === 'lowcon_local';
    const rawEndpoint = params.lmStudioEndpoint || activeModel.filePath || 'http://127.0.0.1:41740/v1';
    const endpoint = normalizeApiEndpoint(rawEndpoint);
    if (!isLowconLocal && !isLocalEndpoint(endpoint)) {
      throw new Error(`LowCon privacy boundary rejected remote endpoint '${endpoint}'.`);
    }

    const modelName = params.selectedLmModel?.trim() || activeModel.name;
    const localFilePath = params.localFilePath ?? activeModel.localFilePath;
    const mmprojPath = params.mmprojPath ?? activeModel.mmprojPath;
    const targetContextLength =
      typeof params.contextLength === 'number' &&
      Number.isFinite(params.contextLength) &&
      params.contextLength >= 256
        ? Math.floor(params.contextLength)
        : undefined;
    this.logger.info(
      'inference',
      `POST ${endpoint}/chat/completions backend=${backendType} model=${modelName} max_tokens=${params.maxTokens} messages=${params.structuredMessages.length}${targetContextLength ? ` target_ctx=${targetContextLength}` : ''}${params.reasoningEffort ? ` reasoning_effort=${params.reasoningEffort}` : ''}`,
    );

    const resp = await fetch('/api/local-llm/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint,
        backendType,
        model: modelName,
        ...(localFilePath ? { localFilePath } : {}),
        ...(mmprojPath ? { mmprojPath } : {}),
        ...(params.gpuLayers !== undefined ? { gpuLayers: params.gpuLayers } : {}),
        ...(params.flashAttention ? { flashAttention: params.flashAttention } : {}),
        ...(params.cacheTypeK ? { cacheTypeK: params.cacheTypeK } : {}),
        ...(params.cacheTypeV ? { cacheTypeV: params.cacheTypeV } : {}),
        ...(typeof params.threads === 'number' ? { threads: params.threads } : {}),
        ...(typeof params.batchSize === 'number' ? { batchSize: params.batchSize } : {}),
        ...(typeof params.ubatchSize === 'number' ? { ubatchSize: params.ubatchSize } : {}),
        ...(params.draftModelPath ? { draftModelPath: params.draftModelPath } : {}),
        ...(params.extraArgs ? { extraArgs: params.extraArgs } : {}),
        ...(params.llamaServerPath ? { llamaServerPath: params.llamaServerPath } : {}),
        messages: toUpstreamOpenAiMessages(params.structuredMessages),
        temperature: params.temperature,
        top_p: params.topP,
        ...(typeof params.frequencyPenalty === 'number' && Number.isFinite(params.frequencyPenalty)
          ? { frequency_penalty: params.frequencyPenalty }
          : {}),
        ...(typeof params.presencePenalty === 'number' && Number.isFinite(params.presencePenalty)
          ? { presence_penalty: params.presencePenalty }
          : {}),
        ...(typeof params.repeatPenalty === 'number' && Number.isFinite(params.repeatPenalty)
          ? { repeat_penalty: params.repeatPenalty }
          : {}),
        max_tokens: params.maxTokens,
        stop: params.stopSequences,
        ...(targetContextLength ? { target_context_length: targetContextLength } : {}),
        ...(params.reasoningEffort ? { reasoning_effort: params.reasoningEffort } : {}),
        ...(params.tools && params.tools.length > 0 ? { tools: params.tools } : {}),
        ...(params.tools && params.tools.length > 0 && params.toolChoice
          ? { tool_choice: params.toolChoice }
          : {}),
      }),
      signal,
    });

    if (!resp.ok || !resp.body) {
      const errBody = (await resp.json().catch(() => null)) as { error?: string } | null;
      throw new Error(
        errBody?.error ??
          `Local server at ${endpoint} returned HTTP ${resp.status}. Ensure LM Studio Local Server is running with a model loaded.`,
      );
    }

    const activeToolNames =
      params.activeToolNames ?? params.tools?.map((t) => t.function.name);
    const respContentType = (resp.headers.get('content-type') ?? '').toLowerCase();
    const streamBody = respContentType.includes('application/json')
      ? (() => {
          return resp.text().then((rawJsonText) => {
            const syntheticSse = `data: ${rawJsonText.trim()}\n\ndata: [DONE]\n\n`;
            const encoder = new TextEncoder();
            return new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(encoder.encode(syntheticSse));
                controller.close();
              },
            });
          });
        })()
      : Promise.resolve(resp.body);

    const resolvedStream = await streamBody;

    let emittedAnyContent = false;
    let recoverableCtxError: string | null = null;
    const wrappedCallbacks: StreamCallbacks =
      allowContextRetry && targetContextLength
        ? {
            ...callbacks,
            onToken: (t) => {
              emittedAnyContent = true;
              callbacks.onToken(t);
            },
            onThinkingToken: (t) => {
              emittedAnyContent = true;
              callbacks.onThinkingToken?.(t);
            },
            onToolCallDetected: (name) => {
              emittedAnyContent = true;
              callbacks.onToolCallDetected?.(name);
            },
            onError: (errMsg) => {
              const ctxMatch =
                /exceed_context_size_error|exceeds the available context size|"n_ctx"\s*:\s*(\d+)/i.test(
                  errMsg,
                );
              const nCtxMatch =
                /"n_ctx"\s*:\s*(\d+)/i.exec(errMsg) ??
                /available context size\s*\((\d+)\s*tokens?\)/i.exec(errMsg);
              const detectedNCtx = nCtxMatch ? Number(nCtxMatch[1]) : null;
              if (
                !emittedAnyContent &&
                ctxMatch &&
                (detectedNCtx === null || detectedNCtx < targetContextLength)
              ) {
                recoverableCtxError = errMsg;
                return;
              }
              callbacks.onError(errMsg);
            },
          }
        : callbacks;

    await consumeSseStream(resolvedStream, signal, wrappedCallbacks, activeToolNames);

    if (recoverableCtxError !== null && !signal.aborted && targetContextLength) {
      this.logger.warn(
        'inference',
        `Detected LM Studio context mismatch on SSE stream; attempting reload to ${targetContextLength} tokens.`,
      );
      try {
        const ensureResp = await fetch('/api/local-llm/ensure-context', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            endpoint,
            model: modelName,
            target_context_length: targetContextLength,
            force_reload: true,
          }),
          signal,
        });
        const ensureJson = (await ensureResp.json().catch(() => null)) as {
          ok?: boolean;
          reloaded?: boolean;
          modelToUse?: string;
          error?: string;
        } | null;
        if (ensureResp.ok && ensureJson?.ok && ensureJson.reloaded) {
          await this.streamFromLmStudio(
            activeModel,
            {
              ...params,
              selectedLmModel: ensureJson.modelToUse || params.selectedLmModel,
            },
            signal,
            callbacks,
            false,
          );
          return;
        }
        callbacks.onError(ensureJson?.error || recoverableCtxError);
      } catch (retryErr) {
        callbacks.onError(
          retryErr instanceof Error ? retryErr.message : recoverableCtxError,
        );
      }
    }
  }
}
