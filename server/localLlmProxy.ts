import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import { isEmbeddingOrUtilityModelId } from '../src/core/modelNames';

const require = createRequire(import.meta.url);
const lmStudioContext = require('../desktop/lmStudioContext.cjs') as {
  computeFirstChunkTimeoutMs: (
    messages: SanitizedChatMessage[],
    tools?: SanitizedToolDefinition[],
  ) => number;
  estimateMinRequiredContextTokens: (
    messages: SanitizedChatMessage[],
    tools?: SanitizedToolDefinition[],
  ) => number;
  inspectLmStudioModelContext: (
    origin: string,
    requestedModel: string,
    parentSignal?: AbortSignal,
  ) => Promise<{
    supported: boolean;
    loadedContextLength?: number | null;
    loadedOffloadKvCacheToGpu?: boolean | null;
  }>;
  ensureLmStudioContextLength: (params: {
    origin: string;
    model: string;
    targetContextLength: number;
    minRequiredContextLength?: number;
    forceReload?: boolean;
    forceCpuKv?: boolean;
    signal?: AbortSignal;
  }) => Promise<{
    ok: boolean;
    checked?: boolean;
    reloaded?: boolean;
    activeContextLength?: number | null;
    offloadKvCacheToGpu?: boolean | null;
    modelToUse?: string;
    error?: string;
  }>;
  parseExceedContextError: (rawText: string) => {
    isContextError: boolean;
    nPromptTokens: number | null;
    nCtx: number | null;
  };
  formatContextLimitErrorMessage: (
    model: string,
    targetContextLength: number | undefined,
    parsedErr: { isContextError: boolean; nPromptTokens: number | null; nCtx: number | null },
    reloadError?: string,
  ) => string;
  ensureUserQueryInMessages: (messages: SanitizedChatMessage[]) => SanitizedChatMessage[];
  sanitizeMessagesForUpstream: (
    messages: SanitizedChatMessage[],
    options?: { hasTools?: boolean },
  ) => SanitizedChatMessage[];
};
const mcpBridge = require('../desktop/mcpBridge.cjs') as {
  isLoopbackMcpEndpoint: (raw: string) => boolean;
  listMcpTools: (
    rawEndpoint: string,
    timeoutMs?: number,
  ) => Promise<{
    ok: boolean;
    statusCode?: number;
    endpoint?: string;
    tools?: Array<{ name: string; description: string; inputSchema?: Record<string, unknown> }>;
    error?: string;
  }>;
  callMcpTool: (
    rawEndpoint: string,
    toolName: string,
    args?: Record<string, unknown>,
    timeoutMs?: number,
  ) => Promise<{
    ok: boolean;
    statusCode?: number;
    toolName?: string;
    isError?: boolean;
    content?: string;
    error?: string;
  }>;
};
const ggufScanner = require('../desktop/ggufScanner.cjs') as {
  scanGgufFolder: (
    rootDir: string,
    options?: { maxDepth?: number },
  ) => {
    ok: boolean;
    error?: string;
    rootDir: string;
    models: Array<{
      id: string;
      name: string;
      filename: string;
      relativePath: string;
      modelPath: string;
      mmprojPath?: string;
      visionSupported: boolean;
      architecture: string;
      quantization: string;
      contextLength: number;
      fileSizeBytes: number;
      tensorCount?: number;
      chatTemplate?: string;
      effortSupport?: {
        supportsThinking: boolean;
        supportsReasoningEffort: boolean;
        allowedReasoningEfforts?: string[];
        supportsEnableThinking: boolean;
        enableThinkingDefault?: boolean;
        supportsMediumEffort: boolean;
      };
      inferredTemplateType: string;
      shardCount: number;
    }>;
    mmprojFiles: Array<{ path: string; relativePath: string; filename: string; sizeBytes: number }>;
    excludedCount: number;
  };
  parseGgufHeaderFromFile: (filePath: string) => {
    chatTemplate?: string;
    effortSupport?: {
      supportsThinking: boolean;
      supportsReasoningEffort: boolean;
      allowedReasoningEfforts?: string[];
      supportsEnableThinking: boolean;
      enableThinkingDefault?: boolean;
      supportsMediumEffort: boolean;
    };
  } | null;
};
const localEffortControl = require('../desktop/localEffortControl.cjs') as {
  inspectModelEffortSupport: (
    modelPath: string,
    scanner: typeof ggufScanner,
  ) => {
    supportsThinking: boolean;
    supportsReasoningEffort: boolean;
    allowedReasoningEfforts?: string[];
    supportsEnableThinking: boolean;
    enableThinkingDefault?: boolean;
    supportsMediumEffort: boolean;
  } | null;
  buildLlamaServerEffortParams: (params: {
    effortLevel: string;
    maxTokens: number;
    effortSupport: {
      supportsThinking: boolean;
      supportsReasoningEffort: boolean;
      allowedReasoningEfforts?: string[];
      supportsEnableThinking: boolean;
      enableThinkingDefault?: boolean;
      supportsMediumEffort: boolean;
    } | null;
  }) => {
    reasoningEffort?: string;
    reasoningBudgetTokens?: number;
    reasoningBudgetMessage?: string;
    chatTemplateKwargs?: Record<string, unknown>;
  };
};
const localGgufRunner = require('../desktop/localGgufRunner.cjs') as {
  getRuntimeStatus: (customPath?: string) => {
    runtimeFound: boolean;
    selectedRuntime: {
      binaryPath: string;
      source: string;
      backendVariant: string;
      runtimeFamily?: string;
      supportedFamilies?: string[];
      runtimeLabel?: string;
      envPathDirs: string[];
    } | null;
    candidates: Array<{
      binaryPath: string;
      source: string;
      backendVariant: string;
      runtimeFamily?: string;
      supportedFamilies?: string[];
      runtimeLabel?: string;
    }>;
    status: string;
    pid: number | null;
    port: number | null;
    endpoint: string;
    modelPath: string;
    mmprojPath?: string;
    modelId: string;
    ctxSize: number;
    gpuLayers: number | string;
    flashAttention?: string;
    cacheTypeK?: string;
    cacheTypeV?: string;
    threads?: number;
    batchSize?: number;
    ubatchSize?: number;
    draftModelPath?: string;
    extraArgs?: string;
    backendVariant: string;
    binaryPath?: string;
    runtimeFamily?: string;
    runtimeLabel?: string;
    lastError?: string;
    logs: string[];
  };
  ensureModelLoaded: (options: {
    modelPath: string;
    mmprojPath?: string;
    modelId?: string;
    targetContextLength?: number;
    minRequiredContextLength?: number;
    gpuLayers?: number | 'auto';
    flashAttention?: string;
    cacheTypeK?: string;
    cacheTypeV?: string;
    threads?: number;
    batchSize?: number;
    ubatchSize?: number;
    draftModelPath?: string;
    extraArgs?: string;
    llamaServerPath?: string;
    forceReload?: boolean;
    signal?: AbortSignal;
  }) => Promise<{
    ok: boolean;
    reloaded?: boolean;
    endpoint?: string;
    port?: number;
    pid?: number | null;
    ctxSize?: number;
    gpuLayers?: number | string;
    flashAttention?: string;
    cacheTypeK?: string;
    cacheTypeV?: string;
    threads?: number;
    batchSize?: number;
    ubatchSize?: number;
    draftModelPath?: string;
    extraArgs?: string;
    modelId?: string;
    modelPath?: string;
    mmprojPath?: string;
    backendVariant?: string;
    binaryPath?: string;
    runtimeFamily?: string;
    runtimeLabel?: string;
    error?: string;
  }>;
  stopRunner: () => Promise<{ ok: boolean; stopped: boolean; pid: number | null }>;
};

const localImageRunner = require('../desktop/localImageRunner.cjs') as {
  getImageRunnerStatus: (customPath?: string) => Record<string, unknown>;
  installSdServerRuntime: () => Promise<Record<string, unknown>>;
  scanLocalImageModels: (params?: { imageModelsDir?: string; llmModelsDir?: string }) => Record<string, unknown>;
  ensureImageServerLoaded: (params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  stopImageServer: () => Promise<Record<string, unknown>>;
  generateImage: (params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  listGeneratedImages: (accountId?: string, overrideRoot?: string) => unknown[];
  getGeneratedImagePath: (accountId?: string, imageId?: string, overrideRoot?: string) => string | null;
  deleteGeneratedImage: (accountId?: string, imageId?: string, overrideRoot?: string) => Record<string, unknown>;
  saveGeneratedImageToProject: (params: {
    accountId?: string;
    imageId?: string;
    projectRootDir?: string;
    relativePath?: string;
    overrideRoot?: string;
  }) => Record<string, unknown>;
  inspectHfImageRepo: (repoId: string) => Promise<Record<string, unknown>>;
  startHfImageDownload: (params: {
    repoId?: string;
    files?: unknown[];
    targetDir?: string;
  }) => Record<string, unknown>;
  getHfDownloadStatus: () => Record<string, unknown>;
  cancelHfDownload: () => Record<string, unknown>;
};

export function stopLocalImageServer(): Promise<Record<string, unknown>> {
  return localImageRunner.stopImageServer();
}

const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

let lastTrackedEndpoint = '';
const lastTrackedModels = new Set<string>();

export function recordTrackedLocalEndpoint(endpoint: string, model?: string): void {
  if (isLocalLoopbackEndpoint(endpoint)) {
    lastTrackedEndpoint = normalizeLocalEndpoint(endpoint);
  }
  if (model && model.trim()) {
    lastTrackedModels.add(model.trim());
  }
}

async function fetchLoadedInstanceIds(
  origin: string,
  timeoutMs = 1500,
): Promise<{ restSupported: boolean; instanceIds: string[] }> {
  for (const url of [`${origin}/api/v1/models`, `${origin}/api/v0/models`]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { signal: controller.signal, redirect: 'error' });
      if (!resp.ok) {
        await resp.body?.cancel().catch(() => {});
        continue;
      }
      const payload = (await resp.json()) as {
        models?: Array<{
          loaded_instances?: Array<{ id?: unknown }>;
        }>;
        data?: Array<{ id?: unknown; state?: unknown }>;
      };
      const ids: string[] = [];
      if (Array.isArray(payload.models)) {
        for (const m of payload.models) {
          if (Array.isArray(m?.loaded_instances)) {
            for (const inst of m.loaded_instances) {
              if (typeof inst?.id === 'string' && inst.id.trim()) {
                ids.push(inst.id.trim());
              }
            }
          }
        }
      }
      if (Array.isArray(payload.data)) {
        for (const item of payload.data) {
          if (
            item &&
            typeof item.id === 'string' &&
            item.id.trim() &&
            (!item.state || item.state === 'loaded')
          ) {
            ids.push(item.id.trim());
          }
        }
      }
      return { restSupported: true, instanceIds: [...new Set(ids)] };
    } catch {
      // Try next endpoint
    } finally {
      clearTimeout(timer);
    }
  }
  return { restSupported: false, instanceIds: [] };
}

function runLmsUnloadAll(timeoutMs = 2500): Promise<boolean> {
  const candidates = ['lms'];
  const homeBin = path.join(
    os.homedir(),
    '.lmstudio',
    'bin',
    process.platform === 'win32' ? 'lms.exe' : 'lms',
  );
  if (fs.existsSync(homeBin)) {
    candidates.push(homeBin);
  }

  return new Promise((resolve) => {
    let idx = 0;
    const tryNext = () => {
      if (idx >= candidates.length) {
        resolve(false);
        return;
      }
      const bin = candidates[idx++];
      try {
        execFile(bin, ['unload', '--all'], { timeout: timeoutMs, windowsHide: true }, (err) => {
          if (!err) {
            resolve(true);
            return;
          }
          tryNext();
        });
      } catch {
        tryNext();
      }
    };
    tryNext();
  });
}

export async function unloadAllLocalModels(
  rawEndpoint?: string,
  fallbackModels: string[] = [],
  options: { backendType?: string } = {},
): Promise<{ ok: boolean; endpoint?: string; unloaded: string[]; cliFallbackUsed: boolean }> {
  const runnerSnapshot = localGgufRunner.getRuntimeStatus();
  const normalizedCandidate =
    rawEndpoint?.trim() && isLocalLoopbackEndpoint(rawEndpoint)
      ? normalizeLocalEndpoint(rawEndpoint)
      : '';
  const matchesManagedRunner =
    options.backendType === 'lowcon_local' ||
    Boolean(
      runnerSnapshot.endpoint &&
        normalizedCandidate &&
        normalizedCandidate === runnerSnapshot.endpoint,
    );

  let stoppedManagedId = '';
  if (runnerSnapshot.pid || matchesManagedRunner) {
    stoppedManagedId = runnerSnapshot.modelId || runnerSnapshot.modelPath || '';
    await localGgufRunner.stopRunner();
  }

  if (matchesManagedRunner) {
    lastTrackedModels.clear();
    return {
      ok: true,
      endpoint: runnerSnapshot.endpoint || normalizedCandidate || undefined,
      unloaded: stoppedManagedId ? [stoppedManagedId] : [],
      cliFallbackUsed: false,
    };
  }

  const candidate = rawEndpoint?.trim() || lastTrackedEndpoint;
  if (!candidate || !isLocalLoopbackEndpoint(candidate)) {
    const cliUsed = await runLmsUnloadAll();
    return {
      ok: true,
      unloaded: stoppedManagedId ? [stoppedManagedId] : [],
      cliFallbackUsed: cliUsed,
    };
  }

  const normalized = normalizeLocalEndpoint(candidate);
  const origin = new URL(normalized).origin;
  const { restSupported, instanceIds } = await fetchLoadedInstanceIds(origin);

  const targets = restSupported
    ? instanceIds
    : [...new Set([...fallbackModels.map((m) => m.trim()).filter(Boolean), ...lastTrackedModels])];

  const unloaded: string[] = [];
  let restFailed = false;

  if (targets.length > 0) {
    const results = await Promise.allSettled(
      targets.map(async (instanceId) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2000);
        try {
          const r = await fetch(`${origin}/api/v1/models/unload`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ instance_id: instanceId }),
            signal: controller.signal,
            redirect: 'error',
          });
          await r.body?.cancel().catch(() => {});
          if (r.ok) {
            return instanceId;
          }
          restFailed = true;
          return null;
        } catch {
          restFailed = true;
          return null;
        } finally {
          clearTimeout(timer);
        }
      }),
    );

    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) {
        unloaded.push(r.value);
      }
    }
  }

  let cliFallbackUsed = false;
  if (!restSupported || restFailed) {
    // Try Ollama running-model unload (`/api/ps` -> `/api/generate` keep_alive: 0) before LM Studio CLI fallback
    let ollamaUnloaded = false;
    try {
      const psController = new AbortController();
      const psTimer = setTimeout(() => psController.abort(), 1200);
      try {
        const psResp = await fetch(`${origin}/api/ps`, {
          signal: psController.signal,
          redirect: 'error',
        });
        if (psResp.ok) {
          const psJson = (await psResp.json()) as {
            models?: Array<{ name?: unknown; model?: unknown }>;
          };
          const runningNames = Array.isArray(psJson.models)
            ? psJson.models
                .map((m) =>
                  typeof m?.name === 'string'
                    ? m.name.trim()
                    : typeof m?.model === 'string'
                      ? m.model.trim()
                      : '',
                )
                .filter(Boolean)
            : [];
          ollamaUnloaded = true;
          await Promise.allSettled(
            runningNames.map(async (name) => {
              const uCtrl = new AbortController();
              const uTimer = setTimeout(() => uCtrl.abort(), 1500);
              try {
                const r = await fetch(`${origin}/api/generate`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ model: name, keep_alive: 0 }),
                  signal: uCtrl.signal,
                  redirect: 'error',
                });
                await r.body?.cancel().catch(() => {});
                if (r.ok) unloaded.push(name);
              } finally {
                clearTimeout(uTimer);
              }
            }),
          );
        } else {
          await psResp.body?.cancel().catch(() => {});
        }
      } finally {
        clearTimeout(psTimer);
      }
    } catch {
      // Not Ollama or not running
    }
    if (!ollamaUnloaded) {
      cliFallbackUsed = await runLmsUnloadAll();
    }
  }

  lastTrackedModels.clear();
  return { ok: true, endpoint: origin, unloaded, cliFallbackUsed };
}

export function isLocalLoopbackEndpoint(rawEndpoint: string): boolean {
  try {
    const trimmed = rawEndpoint.trim();
    if (!trimmed) return false;
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_LOOPBACK_HOSTS.has(host);
  } catch {
    return false;
  }
}

export function normalizeLocalEndpoint(rawEndpoint: string): string {
  let trimmed = rawEndpoint.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `http://${trimmed}`;
  }
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`;
}

interface SanitizedToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

interface SanitizedContentTextPart {
  type: 'text';
  text: string;
}

interface SanitizedContentImagePart {
  type: 'image_url';
  image_url: {
    url: string;
    detail?: 'auto' | 'low' | 'high';
  };
}

type SanitizedMessageContent = string | Array<SanitizedContentTextPart | SanitizedContentImagePart> | null;

interface SanitizedChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: SanitizedMessageContent;
  tool_calls?: SanitizedToolCall[];
  tool_call_id?: string;
  name?: string;
}

interface SanitizedToolDefinition {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

function validateToolCalls(input: unknown): SanitizedToolCall[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > 32) {
    return null;
  }
  const out: SanitizedToolCall[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') return null;
    const rec = item as {
      id?: unknown;
      type?: unknown;
      function?: { name?: unknown; arguments?: unknown };
    };
    if (typeof rec.id !== 'string' || !rec.id.trim()) return null;
    if (rec.type !== undefined && rec.type !== 'function') return null;
    if (!rec.function || typeof rec.function !== 'object') return null;
    if (typeof rec.function.name !== 'string' || !rec.function.name.trim()) return null;
    if (typeof rec.function.arguments !== 'string') return null;
    out.push({
      id: rec.id,
      type: 'function',
      function: {
        name: rec.function.name.trim(),
        arguments: rec.function.arguments,
      },
    });
  }
  return out;
}

export function validateTools(input: unknown): SanitizedToolDefinition[] | undefined | null {
  if (input === undefined) return undefined;
  if (!Array.isArray(input) || input.length > 48) return null;
  const out: SanitizedToolDefinition[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') return null;
    const rec = item as {
      type?: unknown;
      function?: { name?: unknown; description?: unknown; parameters?: unknown };
    };
    if (rec.type !== 'function' || !rec.function || typeof rec.function !== 'object') return null;
    if (typeof rec.function.name !== 'string' || !rec.function.name.trim()) return null;
    if (
      rec.function.description !== undefined &&
      typeof rec.function.description !== 'string'
    ) {
      return null;
    }
    if (
      rec.function.parameters !== undefined &&
      (!rec.function.parameters ||
        typeof rec.function.parameters !== 'object' ||
        Array.isArray(rec.function.parameters))
    ) {
      return null;
    }
    out.push({
      type: 'function',
      function: {
        name: rec.function.name.trim(),
        ...(typeof rec.function.description === 'string'
          ? { description: rec.function.description }
          : {}),
        ...(rec.function.parameters
          ? { parameters: rec.function.parameters as Record<string, unknown> }
          : {}),
      },
    });
  }
  return out;
}

function validateToolChoice(input: unknown): unknown {
  if (input === undefined) return undefined;
  if (typeof input === 'string') {
    return input === 'auto' || input === 'none' || input === 'required' ? input : undefined;
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const rec = input as { type?: unknown; function?: { name?: unknown } };
    if (
      rec.type === 'function' &&
      rec.function &&
      typeof rec.function.name === 'string' &&
      rec.function.name.trim()
    ) {
      return { type: 'function', function: { name: rec.function.name.trim() } };
    }
  }
  return undefined;
}

const SAFE_IMAGE_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

function sanitizeMultimodalContentParts(
  input: unknown,
): Array<SanitizedContentTextPart | SanitizedContentImagePart> | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > 16) {
    return null;
  }
  const parts: Array<SanitizedContentTextPart | SanitizedContentImagePart> = [];
  for (const part of input) {
    if (!part || typeof part !== 'object') return null;
    const p = part as {
      type?: unknown;
      text?: unknown;
      image_url?: { url?: unknown; detail?: unknown };
    };
    if (p.type === 'text') {
      if (typeof p.text !== 'string') return null;
      parts.push({ type: 'text', text: p.text });
    } else if (p.type === 'image_url') {
      if (
        !p.image_url ||
        typeof p.image_url !== 'object' ||
        typeof p.image_url.url !== 'string' ||
        !SAFE_IMAGE_DATA_URL_RE.test(p.image_url.url)
      ) {
        return null;
      }
      const detail =
        p.image_url.detail === 'auto' ||
        p.image_url.detail === 'low' ||
        p.image_url.detail === 'high'
          ? p.image_url.detail
          : undefined;
      parts.push({
        type: 'image_url',
        image_url: {
          url: p.image_url.url,
          ...(detail ? { detail } : {}),
        },
      });
    } else {
      return null;
    }
  }
  return parts;
}

export function validateChatMessages(input: unknown): SanitizedChatMessage[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > 500) {
    return null;
  }
  const allowedRoles = new Set(['system', 'user', 'assistant', 'tool']);
  const sanitized: SanitizedChatMessage[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') return null;
    const rec = item as {
      role?: unknown;
      content?: unknown;
      tool_calls?: unknown;
      tool_call_id?: unknown;
      name?: unknown;
    };
    if (typeof rec.role !== 'string' || !allowedRoles.has(rec.role)) return null;

    if (rec.role === 'tool') {
      if (typeof rec.content !== 'string') return null;
      if (typeof rec.tool_call_id !== 'string' || !rec.tool_call_id.trim()) return null;
      sanitized.push({
        role: 'tool',
        content: rec.content,
        tool_call_id: rec.tool_call_id,
        ...(typeof rec.name === 'string' && rec.name.trim() ? { name: rec.name.trim() } : {}),
      });
      continue;
    }

    if (rec.role === 'assistant' && rec.tool_calls !== undefined) {
      const toolCalls = validateToolCalls(rec.tool_calls);
      if (!toolCalls) return null;
      if (rec.content !== undefined && rec.content !== null && typeof rec.content !== 'string') {
        return null;
      }
      sanitized.push({
        role: 'assistant',
        content: typeof rec.content === 'string' ? rec.content : null,
        tool_calls: toolCalls,
      });
      continue;
    }

    if (rec.role === 'user' && Array.isArray(rec.content)) {
      const parts = sanitizeMultimodalContentParts(rec.content);
      if (!parts) return null;
      sanitized.push({
        role: 'user',
        content: parts,
      });
      continue;
    }

    if (typeof rec.content !== 'string') return null;
    sanitized.push({
      role: rec.role as SanitizedChatMessage['role'],
      content: rec.content,
    });
  }
  return sanitized;
}

function extractModelIds(payload: unknown): string[] {
  const models: string[] = [];
  const seen = new Set<string>();
  const pushIfChatModel = (rawId: unknown, rawType?: unknown) => {
    if (typeof rawId !== 'string') return;
    const trimmed = rawId.trim();
    if (!trimmed || seen.has(trimmed)) return;
    if (isEmbeddingOrUtilityModelId(trimmed, rawType)) return;
    seen.add(trimmed);
    models.push(trimmed);
  };
  if (!payload || typeof payload !== 'object') return models;
  const rec = payload as Record<string, unknown>;

  if (Array.isArray(rec.data)) {
    for (const item of rec.data) {
      if (typeof item === 'string') pushIfChatModel(item);
      else if (item && typeof item === 'object') {
        const entry = item as { id?: unknown; type?: unknown };
        pushIfChatModel(entry.id, entry.type);
      }
    }
  } else if (Array.isArray(rec.models)) {
    for (const item of rec.models) {
      if (typeof item === 'string') pushIfChatModel(item);
      else if (item && typeof item === 'object') {
        const entry = item as { name?: unknown; id?: unknown; type?: unknown };
        pushIfChatModel(
          typeof entry.name === 'string' ? entry.name : entry.id,
          entry.type,
        );
      }
    }
  } else if (Array.isArray(payload)) {
    for (const item of payload) {
      if (typeof item === 'string') pushIfChatModel(item);
      else if (item && typeof item === 'object') {
        const entry = item as { id?: unknown; type?: unknown };
        pushIfChatModel(entry.id, entry.type);
      }
    }
  }
  return models;
}

function parseJsonObjectBody(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return null;
  }
  return body as Record<string, unknown>;
}

function sanitizeUpstreamErrorSnippet(raw: string): string {
  const singleLine = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/"(?:prompt|content|messages|api[_-]?key|password|token)"\s*:\s*"[^"]*"/gi, '"[redacted]"')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return singleLine.length > 400 ? `${singleLine.slice(0, 397)}...` : singleLine;
}

export interface LocalLlmProxyOptions {
  firstChunkTimeoutMs?: number;
}

export function createLocalLlmProxyRouter(options: LocalLlmProxyOptions = {}): Router {
  const router = Router();

  router.use((req: Request, res: Response, next) => {
    const fetchSite = (req.headers['sec-fetch-site'] ?? '').toString().trim().toLowerCase();
    if (fetchSite === 'cross-site') {
      res.status(403).json({
        error: 'LowCon privacy boundary: Cross-site requests to local model proxy are blocked.',
      });
      return;
    }

    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.trim()) {
      const hostHeader = (req.headers.host ?? '').trim().toLowerCase();
      try {
        const parsedOrigin = new URL(originHeader);
        if (!hostHeader || parsedOrigin.host.toLowerCase() !== hostHeader) {
          res.status(403).json({
            error: 'LowCon privacy boundary: Cross-origin requests to local model proxy are blocked.',
          });
          return;
        }
      } catch {
        res.status(403).json({
          error: 'LowCon privacy boundary: Invalid request Origin header rejected.',
        });
        return;
      }
    }

    const contentType = (req.headers['content-type'] ?? '').toString().trim().toLowerCase();
    if (!contentType.startsWith('application/json')) {
      res.status(415).json({
        error: 'Unsupported Content-Type: expected application/json.',
      });
      return;
    }

    next();
  });

  router.post('/models', async (req: Request, res: Response) => {
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    };
    res.on('close', onClose);

    try {
      const body = parseJsonObjectBody(req.body);
      if (!body) {
        res.status(400).json({ error: 'Invalid request body: expected a JSON object.' });
        return;
      }

      const backendType = typeof body.backendType === 'string' ? body.backendType.trim() : '';
      const runnerStatus = localGgufRunner.getRuntimeStatus(
        typeof body.llamaServerPath === 'string' ? body.llamaServerPath.trim() : undefined,
      );
      const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';

      if (backendType === 'lowcon_local') {
        if (endpoint.trim() && !isLocalLoopbackEndpoint(endpoint)) {
          res.status(403).json({
            error: `LowCon privacy boundary: Remote endpoint '${endpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
          });
          return;
        }
        const modelsDir = typeof body.modelsDir === 'string' ? body.modelsDir.trim() : '';
        if (modelsDir) {
          const scan = ggufScanner.scanGgufFolder(modelsDir);
          if (!scan.ok) {
            res.status(400).json({ error: scan.error });
            return;
          }
          res.status(200).json({
            ok: true,
            endpoint: runnerStatus.endpoint || 'http://127.0.0.1:41740/v1',
            models: scan.models.map((m) => m.id),
            discoveredModels: scan.models,
            mmprojFiles: scan.mmprojFiles,
            excludedCount: scan.excludedCount,
            runtime: runnerStatus,
          });
          return;
        }
        res.status(200).json({
          ok: true,
          endpoint: runnerStatus.endpoint || 'http://127.0.0.1:41740/v1',
          models: runnerStatus.status === 'ready' && runnerStatus.modelId ? [runnerStatus.modelId] : [],
          discoveredModels: [],
          mmprojFiles: [],
          excludedCount: 0,
          runtime: runnerStatus,
        });
        return;
      }

      if (!isLocalLoopbackEndpoint(endpoint)) {
        res.status(403).json({
          error: `LowCon privacy boundary: Remote endpoint '${endpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
        });
        return;
      }

      const base = normalizeLocalEndpoint(endpoint);
      recordTrackedLocalEndpoint(base);
      const origin = new URL(base).origin;
      const primaryUrl = `${base}/models`;
      const fallbackUrl = base.endsWith('/v1') ? `${base.slice(0, -3)}/models` : primaryUrl;
      const ollamaTagsUrl = `${origin}/api/tags`;
      const urls = [...new Set([primaryUrl, fallbackUrl, ollamaTagsUrl])];

      let upstreamResp: globalThis.Response | null = null;
      let lastErr = '';

      for (const url of urls) {
        if (controller.signal.aborted) break;
        const attemptController = new AbortController();
        const onParentAbort = () => attemptController.abort();
        controller.signal.addEventListener('abort', onParentAbort, { once: true });
        const timer = setTimeout(() => attemptController.abort(), 5000);
        try {
          const r = await fetch(url, { signal: attemptController.signal, redirect: 'error' });
          if (r.ok) {
            upstreamResp = r;
            break;
          }
          await r.body?.cancel().catch(() => {});
          lastErr = `HTTP ${r.status} from ${url}`;
        } catch (err) {
          lastErr = err instanceof Error ? err.message : String(err);
        } finally {
          clearTimeout(timer);
          controller.signal.removeEventListener('abort', onParentAbort);
        }
      }

      if (!upstreamResp) {
        if (!res.headersSent && !res.destroyed) {
          res.status(502).json({
            error: `Failed to connect to local server at ${primaryUrl}: ${lastErr}. Is your local model server (LM Studio, Ollama, llama.cpp, KoboldCpp, Jan) running?`,
          });
        }
        return;
      }

      let payload: unknown;
      try {
        payload = await upstreamResp.json();
      } catch (err) {
        if (!res.headersSent && !res.destroyed) {
          const msg = err instanceof Error ? err.message : String(err);
          res.status(502).json({ error: `Invalid JSON response from local server at ${primaryUrl}: ${msg}` });
        }
        return;
      }

      if (!res.headersSent && !res.destroyed) {
        res.status(200).json({ endpoint: base, models: extractModelIds(payload) });
      }
    } catch (err) {
      if (!res.headersSent && !res.destroyed) {
        res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      res.off('close', onClose);
    }
  });

  router.post('/chat', async (req: Request, res: Response) => {
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    };
    res.on('close', onClose);

    try {
      const body = parseJsonObjectBody(req.body);
      if (!body) {
        res.status(400).json({ error: 'Invalid request body: expected a JSON object.' });
        return;
      }

      const backendType = typeof body.backendType === 'string' ? body.backendType.trim() : '';
      const localFilePath = typeof body.localFilePath === 'string' ? body.localFilePath.trim() : '';
      const mmprojPath = typeof body.mmprojPath === 'string' ? body.mmprojPath.trim() : '';
      const llamaServerPath =
        typeof body.llamaServerPath === 'string' ? body.llamaServerPath.trim() : undefined;
      const gpuLayers: number | 'auto' | undefined =
        body.gpuLayers === 'auto'
          ? 'auto'
          : typeof body.gpuLayers === 'number' && Number.isFinite(body.gpuLayers)
            ? body.gpuLayers
            : undefined;
      const flashAttention =
        typeof body.flashAttention === 'string' ? body.flashAttention.trim() : undefined;
      const cacheTypeK =
        typeof body.cacheTypeK === 'string' ? body.cacheTypeK.trim() : undefined;
      const cacheTypeV =
        typeof body.cacheTypeV === 'string' ? body.cacheTypeV.trim() : undefined;
      const threads =
        typeof body.threads === 'number' && Number.isFinite(body.threads)
          ? body.threads
          : undefined;
      const batchSize =
        typeof body.batchSize === 'number' && Number.isFinite(body.batchSize)
          ? body.batchSize
          : undefined;
      const ubatchSize =
        typeof body.ubatchSize === 'number' && Number.isFinite(body.ubatchSize)
          ? body.ubatchSize
          : undefined;
      const draftModelPath =
        typeof body.draftModelPath === 'string' ? body.draftModelPath.trim() : undefined;
      const extraArgs =
        typeof body.extraArgs === 'string' ? body.extraArgs.trim() : undefined;
      const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
      const runnerSnapshot = localGgufRunner.getRuntimeStatus(llamaServerPath);
      const endpointMatchesRunner =
        Boolean(runnerSnapshot.endpoint) &&
        Boolean(endpoint.trim()) &&
        isLocalLoopbackEndpoint(endpoint) &&
        normalizeLocalEndpoint(endpoint) === runnerSnapshot.endpoint;
      const isManagedLowconLocal =
        backendType === 'lowcon_local' || Boolean(localFilePath) || endpointMatchesRunner;

      if (!isManagedLowconLocal && !isLocalLoopbackEndpoint(endpoint)) {
        res.status(403).json({
          error: `LowCon privacy boundary: Remote endpoint '${endpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
        });
        return;
      }
      if (isManagedLowconLocal && endpoint.trim() && !isLocalLoopbackEndpoint(endpoint)) {
        res.status(403).json({
          error: `LowCon privacy boundary: Remote endpoint '${endpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
        });
        return;
      }

      const messages = validateChatMessages(body.messages);
      if (!messages) {
        res.status(400).json({ error: 'Invalid chat payload: messages array is required.' });
        return;
      }

      if (body.stream !== undefined && typeof body.stream !== 'boolean') {
        res.status(400).json({ error: 'Invalid chat payload: stream must be a boolean.' });
        return;
      }

      const stream = body.stream !== false;
      const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'local-model';
      const temperature =
        typeof body.temperature === 'number' && Number.isFinite(body.temperature)
          ? Math.min(2, Math.max(0, body.temperature))
          : 0.7;
      const topP =
        typeof body.top_p === 'number' && Number.isFinite(body.top_p)
          ? Math.min(1, Math.max(0.01, body.top_p))
          : 0.9;
      const frequencyPenalty =
        typeof body.frequency_penalty === 'number' && Number.isFinite(body.frequency_penalty)
          ? Math.min(2, Math.max(-2, body.frequency_penalty))
          : undefined;
      const presencePenalty =
        typeof body.presence_penalty === 'number' && Number.isFinite(body.presence_penalty)
          ? Math.min(2, Math.max(-2, body.presence_penalty))
          : undefined;
      const repeatPenalty =
        typeof body.repeat_penalty === 'number' && Number.isFinite(body.repeat_penalty)
          ? Math.min(2, Math.max(0.5, body.repeat_penalty))
          : undefined;
      const maxTokens =
        typeof body.max_tokens === 'number' && Number.isFinite(body.max_tokens)
          ? Math.min(131072, Math.max(16, Math.floor(body.max_tokens)))
          : 512;
      const stop = Array.isArray(body.stop)
        ? body.stop.filter((s): s is string => typeof s === 'string' && s.length > 0).slice(0, 8)
        : undefined;
      const allowedEfforts = new Set(['low', 'medium', 'high', 'xhigh']);
      const reasoningEffort =
        typeof body.reasoning_effort === 'string' && allowedEfforts.has(body.reasoning_effort)
          ? body.reasoning_effort
          : undefined;
      const tools = validateTools(body.tools);
      if (tools === null) {
        res.status(400).json({ error: 'Invalid chat payload: malformed tools array.' });
        return;
      }
      const toolChoice = tools && tools.length > 0 ? validateToolChoice(body.tool_choice) : undefined;
      const targetContextLength =
        typeof body.target_context_length === 'number' &&
        Number.isFinite(body.target_context_length) &&
        body.target_context_length >= 256
          ? Math.min(131072, Math.floor(body.target_context_length))
          : undefined;

      let base = isManagedLowconLocal ? runnerSnapshot.endpoint : normalizeLocalEndpoint(endpoint);
      let origin = base ? new URL(base).origin : 'http://127.0.0.1';
      const minRequiredContextLength = lmStudioContext.estimateMinRequiredContextTokens(
        messages,
        tools,
      );
      let effectiveModel = model;
      let loadedCpuKv = false;
      let resolvedGgufModelPath = '';
      if (isManagedLowconLocal) {
        const targetModelPath = localFilePath || runnerSnapshot.modelPath;
        resolvedGgufModelPath = targetModelPath;
        const loadRes = await localGgufRunner.ensureModelLoaded({
          modelPath: targetModelPath,
          mmprojPath: mmprojPath || (localFilePath ? '' : runnerSnapshot.mmprojPath),
          modelId: model,
          targetContextLength: targetContextLength ?? 8192,
          minRequiredContextLength,
          gpuLayers,
          flashAttention,
          cacheTypeK,
          cacheTypeV,
          threads,
          batchSize,
          ubatchSize,
          draftModelPath,
          extraArgs,
          llamaServerPath,
          signal: controller.signal,
        });
        if (!loadRes.ok || !loadRes.endpoint) {
          if (!res.headersSent && !res.destroyed) {
            res.status(502).json({
              error: loadRes.error || 'Failed to launch LowCon local llama-server runner.',
            });
          }
          return;
        }
        base = loadRes.endpoint;
        origin = new URL(base).origin;
        effectiveModel = loadRes.modelId || model;
      } else if (targetContextLength !== undefined) {
        const ensureRes = await lmStudioContext.ensureLmStudioContextLength({
          origin,
          model,
          targetContextLength,
          minRequiredContextLength,
          forceReload: false,
          signal: controller.signal,
        });
        if (!ensureRes.ok) {
          if (!res.headersSent && !res.destroyed) {
            res.status(400).json({
              error: ensureRes.error || 'Failed to configure model context length in LM Studio.',
            });
          }
          return;
        }
        if (ensureRes.modelToUse) {
          effectiveModel = ensureRes.modelToUse;
        }
        if (ensureRes.offloadKvCacheToGpu === false) {
          loadedCpuKv = true;
        }
      }

      recordTrackedLocalEndpoint(base, effectiveModel);
      const url = `${base}/chat/completions`;
      const parsedTarget = new URL(url);
      const transport = parsedTarget.protocol === 'https:' ? https : http;

      const effortParams =
        isManagedLowconLocal && reasoningEffort
          ? localEffortControl.buildLlamaServerEffortParams({
              effortLevel: reasoningEffort,
              maxTokens,
              effortSupport: localEffortControl.inspectModelEffortSupport(
                resolvedGgufModelPath,
                ggufScanner,
              ),
            })
          : reasoningEffort
            ? { reasoningEffort }
            : {};

      type ChatDispatchOverrides = {
        omitReasoningEffort?: boolean;
        omitReasoningBudget?: boolean;
        omitChatTemplateKwargs?: boolean;
        omitStop?: boolean;
        omitToolChoice?: boolean;
        omitRepetitionPenalties?: boolean;
      };
      let activeDispatchOverrides: ChatDispatchOverrides | undefined;

      const dispatchUpstreamChat = async (
        requestModel: string,
        overrides?: ChatDispatchOverrides,
      ): Promise<http.IncomingMessage> => {
        activeDispatchOverrides = overrides;
        const hasTools = Boolean(tools && tools.length > 0);
        const safeMessages = lmStudioContext.sanitizeMessagesForUpstream(messages, { hasTools });
        const effStop = !overrides?.omitStop && stop && stop.length > 0 ? stop : undefined;
        const effReasoningEffort = !overrides?.omitReasoningEffort
          ? effortParams.reasoningEffort
          : undefined;
        const effReasoningBudget = !overrides?.omitReasoningBudget
          ? effortParams.reasoningBudgetTokens
          : undefined;
        const effReasoningBudgetMessage =
          !overrides?.omitReasoningBudget && effReasoningBudget !== undefined && effReasoningBudget > 0
            ? effortParams.reasoningBudgetMessage
            : undefined;
        const effChatTemplateKwargs = !overrides?.omitChatTemplateKwargs
          ? effortParams.chatTemplateKwargs
          : undefined;
        const effToolChoice = !overrides?.omitToolChoice ? toolChoice : undefined;
        const includePenalties = !overrides?.omitRepetitionPenalties;
        const requestBody = JSON.stringify({
          model: requestModel,
          messages: safeMessages,
          temperature,
          top_p: topP,
          ...(includePenalties && frequencyPenalty !== undefined
            ? { frequency_penalty: frequencyPenalty }
            : {}),
          ...(includePenalties && presencePenalty !== undefined
            ? { presence_penalty: presencePenalty }
            : {}),
          ...(includePenalties && repeatPenalty !== undefined
            ? { repeat_penalty: repeatPenalty }
            : {}),
          max_tokens: maxTokens,
          stream,
          ...(effStop ? { stop: effStop } : {}),
          ...(effReasoningEffort ? { reasoning_effort: effReasoningEffort } : {}),
          ...(effReasoningBudget !== undefined ? { reasoning_budget_tokens: effReasoningBudget } : {}),
          ...(effReasoningBudgetMessage
            ? { reasoning_budget_message: effReasoningBudgetMessage }
            : {}),
          ...(effChatTemplateKwargs ? { chat_template_kwargs: effChatTemplateKwargs } : {}),
          ...(hasTools ? { tools } : {}),
          ...(effToolChoice !== undefined ? { tool_choice: effToolChoice } : {}),
        });

        return new Promise<http.IncomingMessage>((resolve, reject) => {
          const onAbort = () => {
            upstreamReq.destroy(new Error('Request aborted'));
          };
          if (controller.signal.aborted) {
            reject(new Error('Request aborted'));
            return;
          }
          const upstreamReq = transport.request(
            parsedTarget,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(requestBody, 'utf8'),
              },
              timeout: 0,
            },
            (incoming) => {
              controller.signal.removeEventListener('abort', onAbort);
              const status = incoming.statusCode ?? 0;
              if (status >= 300 && status < 400) {
                incoming.resume();
                reject(new Error(`Redirect from local server (${status}) rejected.`));
                return;
              }
              resolve(incoming);
            },
          );
          upstreamReq.setTimeout(0);
          upstreamReq.on('error', (err) => {
            controller.signal.removeEventListener('abort', onAbort);
            reject(err);
          });
          controller.signal.addEventListener('abort', onAbort, { once: true });
          upstreamReq.write(requestBody);
          upstreamReq.end();
        });
      };

      const readIncomingErrorBody = (incoming: http.IncomingMessage) =>
        new Promise<string>((resolve) => {
          const chunks: Buffer[] = [];
          incoming.on('data', (c: Buffer) => chunks.push(c));
          incoming.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
          incoming.on('error', () => resolve(''));
        });

      const resolveUpstreamErrorAndMaybeRetry = async (
        initialRes: http.IncomingMessage,
      ): Promise<http.IncomingMessage | null> => {
        let candidateRes = initialRes;
        let upstreamStatus = candidateRes.statusCode ?? 502;
        if (upstreamStatus >= 200 && upstreamStatus < 300) {
          return candidateRes;
        }
        let errText = await readIncomingErrorBody(candidateRes);
        const parsedCtxErr = lmStudioContext.parseExceedContextError(errText);
        let reloadErrMsg: string | undefined;

        if (
          parsedCtxErr.isContextError &&
          targetContextLength !== undefined &&
          (!parsedCtxErr.nCtx || parsedCtxErr.nCtx < targetContextLength)
        ) {
          const retryMinRequired = parsedCtxErr.nPromptTokens
            ? Math.max(minRequiredContextLength, parsedCtxErr.nPromptTokens + 1024)
            : Math.max(minRequiredContextLength, (parsedCtxErr.nCtx ?? 0) + 1024);
          const retryEnsure = isManagedLowconLocal
            ? await localGgufRunner.ensureModelLoaded({
                modelPath: localFilePath || localGgufRunner.getRuntimeStatus().modelPath,
                mmprojPath: mmprojPath || (localFilePath ? '' : localGgufRunner.getRuntimeStatus().mmprojPath),
                modelId: model,
                targetContextLength,
                minRequiredContextLength: retryMinRequired,
                gpuLayers,
                flashAttention,
                cacheTypeK,
                cacheTypeV,
                threads,
                batchSize,
                ubatchSize,
                draftModelPath,
                extraArgs,
                llamaServerPath,
                forceReload: true,
                signal: controller.signal,
              })
            : await lmStudioContext.ensureLmStudioContextLength({
                origin,
                model,
                targetContextLength,
                minRequiredContextLength: retryMinRequired,
                forceReload: true,
                signal: controller.signal,
              });
          if (retryEnsure.ok && retryEnsure.reloaded) {
            effectiveModel =
              ('modelToUse' in retryEnsure && retryEnsure.modelToUse) ||
              ('modelId' in retryEnsure && retryEnsure.modelId) ||
              effectiveModel;
            if ('offloadKvCacheToGpu' in retryEnsure && retryEnsure.offloadKvCacheToGpu === false) {
              loadedCpuKv = true;
            }
            candidateRes = await dispatchUpstreamChat(effectiveModel, activeDispatchOverrides);
            upstreamStatus = candidateRes.statusCode ?? 502;
            if (upstreamStatus < 200 || upstreamStatus >= 300) {
              errText = await readIncomingErrorBody(candidateRes);
            }
          } else if (!retryEnsure.ok) {
            reloadErrMsg = retryEnsure.error;
          }
        }

        // Compatibility retry: some local servers / LM Studio builds reject `reasoning_effort`,
        // `reasoning_budget_tokens`, `chat_template_kwargs`, `stop`, or `tool_choice` (HTTP 400/422,
        // or HTTP 500 when a Jinja template raises on an unsupported reasoning_effort).
        if (
          (upstreamStatus === 400 || upstreamStatus === 422 || upstreamStatus === 500) &&
          !lmStudioContext.parseExceedContextError(errText).isContextError
        ) {
          const lowerErr = errText.toLowerCase();
          const hasOptionalExt = Boolean(
            effortParams.reasoningEffort ||
              effortParams.reasoningBudgetTokens !== undefined ||
              effortParams.chatTemplateKwargs ||
              (stop && stop.length > 0) ||
              toolChoice !== undefined ||
              frequencyPenalty !== undefined ||
              presencePenalty !== undefined ||
              repeatPenalty !== undefined,
          );
          const mentionsEffortOrBudget =
            /reasoning[_ -]?effort|unexpected reasoning effort|unsupported reasoning_effort|reasoning_effort_rejected|reasoning[_ -]?budget|thinking[_ -]?budget|chat[_ -]?template[_ -]?kwargs/i.test(
              lowerErr,
            );
          const mentionsOptionalParam =
            mentionsEffortOrBudget ||
            /tool_choice|\bstop\b|repeat[_ -]?penalty|frequency[_ -]?penalty|presence[_ -]?penalty|extra_forbidden|unrecognized|unknown field|invalid value|unexpected keyword/i.test(
              lowerErr,
            );
          const shouldRetry =
            hasOptionalExt &&
            (upstreamStatus === 500
              ? mentionsEffortOrBudget
              : mentionsOptionalParam || upstreamStatus === 422);
          if (shouldRetry) {
            candidateRes = await dispatchUpstreamChat(effectiveModel, {
              omitReasoningEffort:
                upstreamStatus === 500
                  ? /reasoning[_ -]?effort|unexpected reasoning effort|unsupported reasoning_effort|reasoning_effort_rejected/i.test(
                      lowerErr,
                    )
                  : true,
              omitReasoningBudget:
                /reasoning[_ -]?budget|thinking[_ -]?budget|extra_forbidden|unrecognized|unknown field|unexpected keyword/i.test(
                  lowerErr,
                ) || upstreamStatus === 422,
              omitChatTemplateKwargs:
                /chat[_ -]?template[_ -]?kwargs|extra_forbidden|unrecognized|unknown field|unexpected keyword/i.test(
                  lowerErr,
                ) || upstreamStatus === 422,
              omitStop: upstreamStatus !== 500,
              omitToolChoice: /tool_choice/i.test(lowerErr) || upstreamStatus === 422,
              omitRepetitionPenalties:
                /repeat[_ -]?penalty|frequency[_ -]?penalty|presence[_ -]?penalty|extra_forbidden|unrecognized|unknown field|unexpected keyword/i.test(
                  lowerErr,
                ) || upstreamStatus === 422,
            });
            upstreamStatus = candidateRes.statusCode ?? 502;
            if (upstreamStatus < 200 || upstreamStatus >= 300) {
              errText = await readIncomingErrorBody(candidateRes);
            }
          }
        }

        if (upstreamStatus < 200 || upstreamStatus >= 300) {
          const finalCtxErr = lmStudioContext.parseExceedContextError(errText);
          const message = finalCtxErr.isContextError
            ? lmStudioContext.formatContextLimitErrorMessage(
                model,
                targetContextLength,
                finalCtxErr,
                reloadErrMsg,
              )
            : `Local server ${url} returned HTTP ${upstreamStatus}${
                sanitizeUpstreamErrorSnippet(errText)
                  ? `: ${sanitizeUpstreamErrorSnippet(errText)}`
                  : ''
              }`;
          if (!res.headersSent && !res.destroyed) {
            res.status(upstreamStatus || 502).json({ error: message });
          }
          return null;
        }
        return candidateRes;
      };

      const firstChunkTimeoutMs =
        typeof options.firstChunkTimeoutMs === 'number' && options.firstChunkTimeoutMs > 0
          ? options.firstChunkTimeoutMs
          : lmStudioContext.computeFirstChunkTimeoutMs(messages, tools);

      let upstreamRes = await resolveUpstreamErrorAndMaybeRetry(
        await dispatchUpstreamChat(effectiveModel),
      );
      if (!upstreamRes) {
        return;
      }

      const upstreamContentType = String(upstreamRes.headers['content-type'] ?? '').toLowerCase();
      if (!stream || upstreamContentType.includes('application/json')) {
        const text = await new Promise<string>((resolve, reject) => {
          const chunks: Buffer[] = [];
          const timer = setTimeout(() => {
            if (!upstreamRes!.destroyed) upstreamRes!.destroy();
            reject(
              new Error(
                `LM Studio timed out waiting for non-streaming response after ${Math.round(firstChunkTimeoutMs / 1000)}s.`,
              ),
            );
          }, Math.max(120000, firstChunkTimeoutMs * 2));
          upstreamRes!.on('data', (c: Buffer) => chunks.push(c));
          upstreamRes!.on('end', () => {
            clearTimeout(timer);
            resolve(Buffer.concat(chunks).toString('utf8'));
          });
          upstreamRes!.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
        });
        let jsonPayload: unknown;
        try {
          jsonPayload = JSON.parse(text);
        } catch {
          if (!res.headersSent && !res.destroyed) {
            res.status(502).json({ error: `Local server ${url} returned invalid JSON.` });
          }
          return;
        }
        if (!res.headersSent && !res.destroyed) {
          res.status(200).json(jsonPayload);
        }
        return;
      }

      const pipeStreamWithFirstChunkWatchdog = async (
        incoming: http.IncomingMessage,
        chunkTimeoutMs = firstChunkTimeoutMs,
      ): Promise<'streamed' | 'stalled' | 'aborted'> => {
        return new Promise<'streamed' | 'stalled' | 'aborted'>((resolve) => {
          let headersFlushed = false;
          let settled = false;
          let firstChunkTimer: ReturnType<typeof setTimeout> | null = null;
          let idleTimer: ReturnType<typeof setTimeout> | null = null;
          const idleTimeoutMs = Math.max(120000, firstChunkTimeoutMs * 2);

          const clearTimers = () => {
            if (firstChunkTimer) {
              clearTimeout(firstChunkTimer);
              firstChunkTimer = null;
            }
            if (idleTimer) {
              clearTimeout(idleTimer);
              idleTimer = null;
            }
          };

          const flushSseHeaders = () => {
            if (headersFlushed || res.headersSent || res.destroyed) return;
            headersFlushed = true;
            res.status(200);
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders();
          };

          const finish = (outcome: 'streamed' | 'stalled' | 'aborted') => {
            if (settled) return;
            settled = true;
            clearTimers();
            controller.signal.removeEventListener('abort', onAbortStream);
            resolve(outcome);
          };

          const armIdleTimer = () => {
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
              if (!incoming.destroyed) incoming.destroy();
              if (headersFlushed && !res.writableEnded && !res.destroyed) {
                res.write(
                  `data: ${JSON.stringify({
                    error: {
                      message: `LM Studio stream stalled (no tokens received for ${Math.round(idleTimeoutMs / 1000)}s).`,
                    },
                  })}\n\ndata: [DONE]\n\n`,
                );
              }
              finish('streamed');
            }, idleTimeoutMs);
          };

          const onAbortStream = () => {
            if (!incoming.destroyed) {
              incoming.destroy();
            }
            finish('aborted');
          };
          controller.signal.addEventListener('abort', onAbortStream, { once: true });

          firstChunkTimer = setTimeout(() => {
            if (!incoming.destroyed) {
              incoming.destroy();
            }
            finish('stalled');
          }, chunkTimeoutMs);

          incoming.on('data', (chunk: Buffer) => {
            if (settled) return;
            if (res.writableEnded || res.destroyed) {
              onAbortStream();
              return;
            }
            if (chunk.byteLength > 0) {
              if (!headersFlushed) {
                if (firstChunkTimer) {
                  clearTimeout(firstChunkTimer);
                  firstChunkTimer = null;
                }
                flushSseHeaders();
              }
              armIdleTimer();
              res.write(chunk);
            }
          });

          incoming.on('end', () => {
            if (settled) return;
            if (!headersFlushed) {
              flushSseHeaders();
            }
            finish('streamed');
          });

          incoming.on('error', () => {
            if (settled) return;
            if (!headersFlushed) {
              flushSseHeaders();
            }
            finish('streamed');
          });
        });
      };

      let streamResult = await pipeStreamWithFirstChunkWatchdog(upstreamRes);
      let reportedTimeoutMs = firstChunkTimeoutMs;
      if (streamResult === 'stalled' && !controller.signal.aborted) {
        let recovered = false;
        if (!isManagedLowconLocal && !loadedCpuKv) {
          let recoveryCtx = targetContextLength;
          if (recoveryCtx === undefined) {
            const inspected = await lmStudioContext
              .inspectLmStudioModelContext(origin, model, controller.signal)
              .catch(() => null);
            recoveryCtx = inspected?.loadedContextLength ?? 8192;
          }
          const stallEnsure = await lmStudioContext
            .ensureLmStudioContextLength({
              origin,
              model,
              targetContextLength: recoveryCtx,
              forceReload: true,
              forceCpuKv: true,
              signal: controller.signal,
            })
            .catch(() => ({ ok: false as const, reloaded: false }));
          if (stallEnsure.ok && stallEnsure.reloaded && !controller.signal.aborted) {
            loadedCpuKv = true;
            effectiveModel = ('modelToUse' in stallEnsure && stallEnsure.modelToUse) || effectiveModel;
            const retryRes = await resolveUpstreamErrorAndMaybeRetry(
              await dispatchUpstreamChat(effectiveModel, activeDispatchOverrides),
            );
            if (!retryRes) {
              return;
            }
            upstreamRes = retryRes;
            const retryChunkTimeoutMs =
              typeof options.firstChunkTimeoutMs === 'number' && options.firstChunkTimeoutMs > 0
                ? options.firstChunkTimeoutMs
                : Math.min(180000, Math.max(120000, firstChunkTimeoutMs * 2));
            reportedTimeoutMs = retryChunkTimeoutMs;
            streamResult = await pipeStreamWithFirstChunkWatchdog(upstreamRes, retryChunkTimeoutMs);
            recovered = streamResult !== 'stalled';
          }
        }
        if (!recovered && streamResult === 'stalled') {
          if (!res.headersSent && !res.destroyed) {
            res.status(504).json({
              error: `LM Studio stalled during prompt processing (no tokens emitted after ${Math.round(reportedTimeoutMs / 1000)}s). Try lowering Working Context Cap in Settings or switching to a smaller model/quant.`,
            });
          }
          return;
        }
      }

      if (!res.writableEnded) {
        res.end();
      }
    } catch (err) {
      if (!res.headersSent) {
        if (!res.destroyed) {
          let errMsg = err instanceof Error ? err.message : String(err);
          if (/fetch failed|econnreset|socket hang up/i.test(errMsg)) {
            const snap = localGgufRunner.getRuntimeStatus();
            if (snap.status !== 'ready' || snap.lastError) {
              const tail = Array.isArray(snap.logs) ? snap.logs.slice(-4).join(' | ') : '';
              errMsg = `Local llama-server exited unexpectedly during generation${snap.lastError ? ` (${snap.lastError})` : ''}${tail ? `: ${tail}` : ' — free up GPU VRAM or lower context/cache size and retry.'}`;
            }
          }
          res.status(502).json({ error: errMsg });
        }
      } else if (!res.writableEnded) {
        res.end();
      }
    } finally {
      res.off('close', onClose);
    }
  });

  router.post('/ensure-context', async (req: Request, res: Response) => {
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);
    try {
      const body = parseJsonObjectBody(req.body);
      if (!body) {
        res.status(400).json({ ok: false, error: 'Invalid request body: expected a JSON object.' });
        return;
      }
      const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
      const model = typeof body.model === 'string' ? body.model.trim() : '';
      const targetContextLength =
        typeof body.target_context_length === 'number' && Number.isFinite(body.target_context_length)
          ? Math.min(131072, Math.max(256, Math.floor(body.target_context_length)))
          : 0;
      if (!isLocalLoopbackEndpoint(endpoint)) {
        res.status(403).json({
          ok: false,
          error: `LowCon privacy boundary: Remote endpoint '${endpoint}' rejected.`,
        });
        return;
      }
      if (!model || !targetContextLength) {
        res.status(400).json({
          ok: false,
          error: 'model and target_context_length (>= 256) are required.',
        });
        return;
      }
      const origin = new URL(normalizeLocalEndpoint(endpoint)).origin;
      const result = await lmStudioContext.ensureLmStudioContextLength({
        origin,
        model,
        targetContextLength,
        forceReload: body.force_reload === true,
        signal: controller.signal,
      });
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      if (!res.headersSent && !res.destroyed) {
        res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      res.off('close', onClose);
    }
  });

  router.post('/unload-all', async (req: Request, res: Response) => {
    try {
      const body = parseJsonObjectBody(req.body);
      if (!body) {
        res.status(400).json({ error: 'Invalid request body: expected a JSON object.' });
        return;
      }

      const rawEndpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
      if (rawEndpoint && !isLocalLoopbackEndpoint(rawEndpoint)) {
        res.status(403).json({
          error: `LowCon privacy boundary: Remote endpoint '${rawEndpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
        });
        return;
      }

      const fallbackModels = Array.isArray(body.models)
        ? body.models.filter((m): m is string => typeof m === 'string' && m.trim().length > 0).slice(0, 32)
        : [];
      const backendType = typeof body.backendType === 'string' ? body.backendType.trim() : undefined;

      const result = await unloadAllLocalModels(rawEndpoint || undefined, fallbackModels, {
        backendType,
      });
      res.status(200).json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/mcp/tools', async (req: Request, res: Response) => {
    const body = parseJsonObjectBody(req.body);
    const endpoint = body && typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    if (!endpoint) {
      res.status(400).json({ ok: false, error: 'MCP loopback endpoint is required.' });
      return;
    }
    const result = await mcpBridge.listMcpTools(
      endpoint,
      body && typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
    );
    res.status(result.ok ? 200 : result.statusCode ?? 502).json(result);
  });

  router.post('/mcp/call', async (req: Request, res: Response) => {
    const body = parseJsonObjectBody(req.body);
    const endpoint = body && typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    const toolName = body && typeof body.toolName === 'string' ? body.toolName.trim() : '';
    if (!endpoint || !toolName) {
      res.status(400).json({ ok: false, error: 'endpoint and toolName strings are required.' });
      return;
    }
    const rawArgs =
      body && body.arguments && typeof body.arguments === 'object' && !Array.isArray(body.arguments)
        ? (body.arguments as Record<string, unknown>)
        : {};
    const result = await mcpBridge.callMcpTool(
      endpoint,
      toolName,
      rawArgs,
      body && typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
    );
    res.status(result.ok ? 200 : result.statusCode ?? 502).json(result);
  });

  return router;
}

export function createLocalGgufRouter(): Router {
  const router = Router();

  router.use((req: Request, res: Response, next) => {
    const fetchSite = (req.headers['sec-fetch-site'] ?? '').toString().trim().toLowerCase();
    if (fetchSite === 'cross-site') {
      res.status(403).json({
        error: 'LowCon privacy boundary: Cross-site requests to local GGUF runner are blocked.',
      });
      return;
    }

    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.trim()) {
      const hostHeader = (req.headers.host ?? '').trim().toLowerCase();
      try {
        const parsedOrigin = new URL(originHeader);
        if (!hostHeader || parsedOrigin.host.toLowerCase() !== hostHeader) {
          res.status(403).json({
            error: 'LowCon privacy boundary: Cross-origin requests to local GGUF runner are blocked.',
          });
          return;
        }
      } catch {
        res.status(403).json({
          error: 'LowCon privacy boundary: Invalid request Origin header rejected.',
        });
        return;
      }
    }

    const method = req.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      const contentType = (req.headers['content-type'] ?? '').toString().trim().toLowerCase();
      if (!contentType.startsWith('application/json')) {
        res.status(415).json({
          error: 'Unsupported Content-Type: expected application/json.',
        });
        return;
      }
    }

    next();
  });

  router.get('/runtime', (req: Request, res: Response) => {
    const customPath =
      typeof req.query.customPath === 'string' && req.query.customPath.trim()
        ? req.query.customPath.trim()
        : undefined;
    res.status(200).json({ ok: true, ...localGgufRunner.getRuntimeStatus(customPath) });
  });

  router.post('/scan', (req: Request, res: Response) => {
    const body = parseJsonObjectBody(req.body);
    if (!body) {
      res.status(400).json({ ok: false, error: 'Invalid request body: expected a JSON object.' });
      return;
    }
    const folderPath = typeof body.folderPath === 'string' ? body.folderPath : '';
    const maxDepth = typeof body.maxDepth === 'number' ? body.maxDepth : undefined;
    const result = ggufScanner.scanGgufFolder(folderPath, { maxDepth });
    res.status(result.ok ? 200 : 400).json(result);
  });

  router.post('/load', async (req: Request, res: Response) => {
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);
    try {
      const body = parseJsonObjectBody(req.body);
      if (!body) {
        res.status(400).json({ ok: false, error: 'Invalid request body: expected a JSON object.' });
        return;
      }
      const result = await localGgufRunner.ensureModelLoaded({
        modelPath: typeof body.modelPath === 'string' ? body.modelPath : '',
        mmprojPath: typeof body.mmprojPath === 'string' ? body.mmprojPath : undefined,
        modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
        targetContextLength:
          typeof body.contextLength === 'number' && Number.isFinite(body.contextLength)
            ? body.contextLength
            : 8192,
        gpuLayers:
          body.gpuLayers === 'auto'
            ? 'auto'
            : typeof body.gpuLayers === 'number' && Number.isFinite(body.gpuLayers)
              ? body.gpuLayers
              : undefined,
        flashAttention: typeof body.flashAttention === 'string' ? body.flashAttention : undefined,
        cacheTypeK: typeof body.cacheTypeK === 'string' ? body.cacheTypeK : undefined,
        cacheTypeV: typeof body.cacheTypeV === 'string' ? body.cacheTypeV : undefined,
        threads:
          typeof body.threads === 'number' && Number.isFinite(body.threads)
            ? body.threads
            : undefined,
        batchSize:
          typeof body.batchSize === 'number' && Number.isFinite(body.batchSize)
            ? body.batchSize
            : undefined,
        ubatchSize:
          typeof body.ubatchSize === 'number' && Number.isFinite(body.ubatchSize)
            ? body.ubatchSize
            : undefined,
        draftModelPath: typeof body.draftModelPath === 'string' ? body.draftModelPath : undefined,
        extraArgs: typeof body.extraArgs === 'string' ? body.extraArgs : undefined,
        llamaServerPath:
          typeof body.llamaServerPath === 'string' ? body.llamaServerPath : undefined,
        forceReload: body.forceReload === true,
        signal: controller.signal,
      });
      if (!res.headersSent && !res.destroyed) {
        res.status(result.ok ? 200 : 400).json(result);
      }
    } catch (err) {
      if (!res.headersSent && !res.destroyed) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      res.off('close', onClose);
    }
  });

  router.post('/unload', async (_req: Request, res: Response) => {
    try {
      const result = await localGgufRunner.stopRunner();
      res.status(200).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return router;
}

export function createLocalImageRouter(options?: { imagesRootDir?: string }): Router {
  const router = Router();
  const overrideRoot = options?.imagesRootDir;

  router.use((req: Request, res: Response, next) => {
    const fetchSite = (req.headers['sec-fetch-site'] ?? '').toString().trim().toLowerCase();
    if (fetchSite === 'cross-site') {
      res.status(403).json({
        error: 'LowCon privacy boundary: Cross-site requests to local image runner are blocked.',
      });
      return;
    }

    const originHeader = req.headers.origin;
    if (typeof originHeader === 'string' && originHeader.trim()) {
      const hostHeader = (req.headers.host ?? '').trim().toLowerCase();
      try {
        const parsedOrigin = new URL(originHeader);
        if (!hostHeader || parsedOrigin.host.toLowerCase() !== hostHeader) {
          res.status(403).json({
            error: 'LowCon privacy boundary: Cross-origin requests to local image runner are blocked.',
          });
          return;
        }
      } catch {
        res.status(403).json({
          error: 'LowCon privacy boundary: Invalid request Origin header rejected.',
        });
        return;
      }
    }

    const method = req.method.toUpperCase();
    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
      const contentType = (req.headers['content-type'] ?? '').toString().trim().toLowerCase();
      if (!contentType.startsWith('application/json')) {
        res.status(415).json({
          error: 'Unsupported Content-Type: expected application/json.',
        });
        return;
      }
    }

    next();
  });

  router.get('/runtime', (req: Request, res: Response) => {
    const customPath =
      typeof req.query.customPath === 'string' && req.query.customPath.trim()
        ? req.query.customPath.trim()
        : undefined;
    res.status(200).json({ ok: true, ...localImageRunner.getImageRunnerStatus(customPath) });
  });

  router.post('/runtime/install', async (_req: Request, res: Response) => {
    try {
      const result = await localImageRunner.installSdServerRuntime();
      res.status(result.ok === false ? 400 : 200).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/scan', (req: Request, res: Response) => {
    const body = parseJsonObjectBody(req.body);
    if (!body) {
      res.status(400).json({ ok: false, error: 'Invalid request body: expected a JSON object.' });
      return;
    }
    const result = localImageRunner.scanLocalImageModels({
      imageModelsDir: typeof body.imageModelsDir === 'string' ? body.imageModelsDir : undefined,
      llmModelsDir: typeof body.llmModelsDir === 'string' ? body.llmModelsDir : undefined,
    });
    res.status(200).json(result);
  });

  router.post('/load', async (req: Request, res: Response) => {
    try {
      const body = parseJsonObjectBody(req.body);
      if (!body) {
        res.status(400).json({ ok: false, error: 'Invalid request body: expected a JSON object.' });
        return;
      }
      const result = await localImageRunner.ensureImageServerLoaded({
        sdServerPath: typeof body.sdServerPath === 'string' ? body.sdServerPath : undefined,
        modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
        modelName: typeof body.modelName === 'string' ? body.modelName : undefined,
        modelPath: typeof body.modelPath === 'string' ? body.modelPath : '',
        kind: body.kind === 'checkpoint' ? 'checkpoint' : 'diffusion',
        textEncoderPath: typeof body.textEncoderPath === 'string' ? body.textEncoderPath : '',
        visionProjectorPath: typeof body.visionProjectorPath === 'string' ? body.visionProjectorPath : '',
        vaePath: typeof body.vaePath === 'string' ? body.vaePath : '',
        diffusionFlashAttn: body.diffusionFlashAttn !== false,
        offloadTextEncoderToCpu: body.offloadTextEncoderToCpu === true,
        vaeTiling: body.vaeTiling !== false,
        threads: typeof body.threads === 'number' && Number.isFinite(body.threads) ? body.threads : undefined,
        forceReload: body.forceReload === true,
      });
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/unload', async (_req: Request, res: Response) => {
    try {
      const result = await localImageRunner.stopImageServer();
      res.status(200).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/generate', async (req: Request, res: Response) => {
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);
    try {
      const body = parseJsonObjectBody(req.body);
      if (!body) {
        res.status(400).json({ ok: false, error: 'Invalid request body: expected a JSON object.' });
        return;
      }
      const result = await localImageRunner.generateImage({
        accountId: typeof body.accountId === 'string' ? body.accountId : 'default',
        prompt: typeof body.prompt === 'string' ? body.prompt : '',
        negativePrompt: typeof body.negativePrompt === 'string' ? body.negativePrompt : '',
        width: typeof body.width === 'number' ? body.width : undefined,
        height: typeof body.height === 'number' ? body.height : undefined,
        steps: typeof body.steps === 'number' ? body.steps : undefined,
        cfgScale: typeof body.cfgScale === 'number' ? body.cfgScale : undefined,
        seed: typeof body.seed === 'number' ? body.seed : -1,
        sigmas: typeof body.sigmas === 'string' ? body.sigmas : '',
        sourceImageDataUrl: typeof body.sourceImageDataUrl === 'string' ? body.sourceImageDataUrl : '',
        sourceImageId: typeof body.sourceImageId === 'string' ? body.sourceImageId : '',
        strength: typeof body.strength === 'number' && Number.isFinite(body.strength) ? body.strength : 0.75,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        messageId: typeof body.messageId === 'string' ? body.messageId : undefined,
        sdServerPath: typeof body.sdServerPath === 'string' ? body.sdServerPath : undefined,
        modelId: typeof body.modelId === 'string' ? body.modelId : undefined,
        modelName: typeof body.modelName === 'string' ? body.modelName : undefined,
        modelPath: typeof body.modelPath === 'string' ? body.modelPath : '',
        kind: body.kind === 'checkpoint' ? 'checkpoint' : 'diffusion',
        textEncoderPath: typeof body.textEncoderPath === 'string' ? body.textEncoderPath : '',
        visionProjectorPath: typeof body.visionProjectorPath === 'string' ? body.visionProjectorPath : '',
        vaePath: typeof body.vaePath === 'string' ? body.vaePath : '',
        diffusionFlashAttn: body.diffusionFlashAttn !== false,
        offloadTextEncoderToCpu: body.offloadTextEncoderToCpu === true,
        vaeTiling: body.vaeTiling !== false,
        threads: typeof body.threads === 'number' && Number.isFinite(body.threads) ? body.threads : undefined,
        overrideRoot,
        signal: controller.signal,
      });
      if (!res.headersSent && !res.destroyed) {
        res.status(result.ok ? 200 : 400).json(result);
      }
    } catch (err) {
      if (!res.headersSent && !res.destroyed) {
        res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      res.off('close', onClose);
    }
  });

  router.get('/library', (req: Request, res: Response) => {
    const accountId = typeof req.query.account === 'string' ? req.query.account : 'default';
    res.status(200).json({
      ok: true,
      images: localImageRunner.listGeneratedImages(accountId, overrideRoot),
    });
  });

  router.get('/file/:id', (req: Request, res: Response) => {
    const accountId = typeof req.query.account === 'string' ? req.query.account : 'default';
    const imageId = String(req.params.id || '');
    const filePath = localImageRunner.getGeneratedImagePath(accountId, imageId, overrideRoot);
    if (!filePath) {
      res.status(404).json({ ok: false, error: 'Image not found.' });
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(filePath);
  });

  router.delete('/file/:id', (req: Request, res: Response) => {
    const accountId = typeof req.query.account === 'string' ? req.query.account : 'default';
    const imageId = String(req.params.id || '');
    const result = localImageRunner.deleteGeneratedImage(accountId, imageId, overrideRoot);
    res.status(result.ok ? 200 : 400).json(result);
  });

  router.post('/save-to-project', (req: Request, res: Response) => {
    const body = parseJsonObjectBody(req.body);
    if (!body) {
      res.status(400).json({ ok: false, error: 'Invalid request body: expected a JSON object.' });
      return;
    }
    const result = localImageRunner.saveGeneratedImageToProject({
      accountId: typeof body.accountId === 'string' ? body.accountId : 'default',
      imageId: typeof body.imageId === 'string' ? body.imageId : '',
      projectRootDir: typeof body.projectRootDir === 'string' ? body.projectRootDir : '',
      relativePath: typeof body.relativePath === 'string' ? body.relativePath : undefined,
      overrideRoot,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  router.post('/hf/inspect', async (req: Request, res: Response) => {
    const body = parseJsonObjectBody(req.body);
    if (!body) {
      res.status(400).json({ ok: false, error: 'Invalid request body: expected a JSON object.' });
      return;
    }
    const result = await localImageRunner.inspectHfImageRepo(
      typeof body.repoId === 'string' ? body.repoId : '',
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  router.post('/hf/download', (req: Request, res: Response) => {
    const body = parseJsonObjectBody(req.body);
    if (!body) {
      res.status(400).json({ ok: false, error: 'Invalid request body: expected a JSON object.' });
      return;
    }
    const result = localImageRunner.startHfImageDownload({
      repoId: typeof body.repoId === 'string' ? body.repoId : '',
      files: Array.isArray(body.files) ? body.files : [],
      targetDir: typeof body.targetDir === 'string' ? body.targetDir : undefined,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  router.get('/hf/status', (_req: Request, res: Response) => {
    res.status(200).json({ ok: true, ...localImageRunner.getHfDownloadStatus() });
  });

  router.post('/hf/cancel', (_req: Request, res: Response) => {
    res.status(200).json(localImageRunner.cancelHfDownload());
  });

  return router;
}
