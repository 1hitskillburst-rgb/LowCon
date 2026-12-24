import type { AgentExecutionProfile } from './agentPolicy';
import { getCanonicalModelKey, LOWCON_GGUF_PROFILE_PREFIX, resolveProfileDisplayName } from './ggufModelSync';
import { getActiveContextLimitOverride } from './localGgufConfig';
import { getEndpointForProvider, getLocalProviderMeta } from './localProviders';
import { isInProcessTestProfile } from './localProviders';
import { isEmbeddingOrUtilityModelId, resolveModelDisplayName } from './modelNames';
import { formatThinkingDuration } from './privacy';
import { normalizeToolArgumentsJsonString, parseToolArgumentsJson } from './tools';
import {
  getEffectiveContextLimit,
  type AppSettings,
  type BackendType,
  type ModelProfile,
  type SwarmRunRecord,
  type ToolDefinition,
} from './types';

export const SWARM_TOOL_NAME = 'swarm';
export const AUTO_SWARM_WORKER_ID = 'auto';

export type SwarmTaskMode = 'read_only' | 'edit';

export interface SwarmSubtaskSpec {
  id: string;
  title: string;
  instructions: string;
  targetFiles: string[];
  mode: SwarmTaskMode;
}

export interface ParsedSwarmArgs {
  tasks: SwarmSubtaskSpec[];
  reviewFocus?: string;
  workerModel?: string;
  workerReason?: string;
}

export interface SwarmWorkerOption {
  id: string;
  label: string;
  backendType: BackendType;
  detail: string;
  fileSizeBytes?: number;
  quantization?: string;
  architecture?: string;
  contextLimit?: number;
  visionSupported?: boolean;
}

export interface SwarmWorkerTarget {
  id: string;
  modelProfile: ModelProfile;
  lmModelName: string;
  displayName: string;
  backendType: BackendType;
  endpoint: string;
  effectiveContextLimit: number;
  selectionSource?: 'planner' | 'fallback' | 'manual';
}

export interface SwarmSubtaskResult {
  id: string;
  title: string;
  status: 'ok' | 'failed' | 'cancelled';
  summary: string;
  filesModified: string[];
  toolActions: string[];
  failedActions?: string[];
  error?: string;
}

export const SWARM_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: SWARM_TOOL_NAME,
    description:
      'HIGH-OVERHEAD BATCH SUBAGENT TOOL. Swapping models unloads you from VRAM and clears your cache. ONLY call swarm when the user explicitly asks for swarm/subagent delegation, OR the task obviously splits into 3+ independent, repetitive multi-file subtasks (bulk edits, multi-file audits, batch tests) that you cannot finish directly in a few tool calls. Keep subtasks non-overlapping (do NOT split one file across multiple read subtasks, and do NOT re-read delegated files yourself unless a subtask fails). Before calling swarm, write a brief 1–2 line note telling the user what you are delegating. NEVER call swarm for normal questions, single-file reads/edits, quick lookups, or small fixes—handle those yourself.',
    parameters: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          description: 'Ordered list of self-contained subtasks for the small worker model.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              instructions: { type: 'string' },
              target_files: {
                type: 'array',
                items: { type: 'string' },
              },
              mode: {
                type: 'string',
                enum: ['read_only', 'edit'],
              },
            },
            required: ['title', 'instructions'],
          },
        },
        review_focus: {
          type: 'string',
          description: 'Optional focus note for what the worker summaries should highlight.',
        },
        worker_model: {
          type: 'string',
          description:
            'Exact ID of the worker model to deploy when Auto worker selection is enabled.',
        },
        worker_reason: {
          type: 'string',
          description:
            'Optional brief reason why you chose this worker model for the batch.',
        },
      },
      required: ['tasks'],
      additionalProperties: false,
    },
  },
};

function parseModelParamBillions(label: string, id: string): number {
  const combined = `${label} ${id}`;
  const match = /\b(?:e)?(\d+(?:\.\d+)?)b\b/i.exec(combined);
  if (!match) return 0;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function getWorkerCandidatePool(
  options: readonly SwarmWorkerOption[],
  activeModelId?: string,
): SwarmWorkerOption[] {
  const candidates = options.filter((o) => !activeModelId || o.id !== activeModelId);
  const pool = candidates.length > 0 ? candidates : [...options];
  return [...pool].sort((a, b) => {
    const pa = parseModelParamBillions(a.label, a.id);
    const pb = parseModelParamBillions(b.label, b.id);
    if (pa > 0 && pb > 0 && pa !== pb) return pa - pb;
    const sa = a.fileSizeBytes && a.fileSizeBytes > 0 ? a.fileSizeBytes : Number.MAX_SAFE_INTEGER;
    const sb = b.fileSizeBytes && b.fileSizeBytes > 0 ? b.fileSizeBytes : Number.MAX_SAFE_INTEGER;
    return sa - sb;
  });
}

function scoreWorkerCapabilityForFallback(option: SwarmWorkerOption): number {
  const paramsB = parseModelParamBillions(option.label, option.id);
  const quantUpper = (option.quantization || '').toUpperCase();
  // Favor strong mid/large models while lightly discounting extreme 2-bit quants for edits
  const quantFactor = quantUpper.includes('IQ2') || quantUpper.includes('Q2_') ? 0.72 : quantUpper.includes('Q8') ? 1.08 : 1.0;
  if (paramsB > 0) return paramsB * quantFactor;
  if (option.fileSizeBytes && option.fileSizeBytes > 0) {
    return (option.fileSizeBytes / 1024 ** 3) * quantFactor;
  }
  return 0;
}

export function isAutoSwarmWorker(settings: Pick<AppSettings, 'swarm'>): boolean {
  return settings.swarm?.workerModelId?.trim() === AUTO_SWARM_WORKER_ID;
}

/**
 * Formats a compact, factual catalog of ALL available worker models (params, quant,
 * size, vision) so the orchestrator has full control over which subagent to deploy.
 */
export function buildSwarmWorkerCatalogNote(
  options: readonly SwarmWorkerOption[],
  activeModelId?: string,
): string {
  const pool = getWorkerCandidatePool(options, activeModelId);
  if (pool.length === 0) return '';
  const lines = pool.slice(0, 16).map((o) => {
    const meta: string[] = [];
    const paramsB = parseModelParamBillions(o.label, o.id);
    if (paramsB > 0) meta.push(`${paramsB}B`);
    if (o.quantization && o.quantization !== 'Unknown' && o.quantization !== 'Server-managed') {
      meta.push(o.quantization);
    }
    if (o.fileSizeBytes && o.fileSizeBytes > 0) {
      meta.push(`${(o.fileSizeBytes / 1024 ** 3).toFixed(1)} GiB`);
    } else if (o.detail) {
      meta.push(o.detail);
    }
    if (o.visionSupported) meta.push('vision');
    return `- "${o.id}" (${o.label}${meta.length > 0 ? `, ${meta.join(', ')}` : ''})`;
  });
  return `Available worker models (you have full control — pick the exact ID in worker_model that best matches the task's complexity, coding/reasoning needs, and speed; list is ordered smallest to largest):\n${lines.join('\n')}`;
}

export function buildSwarmToolDefinition(options?: {
  allowModelChoice?: boolean;
  workerOptions?: readonly SwarmWorkerOption[];
  activeModelId?: string;
}): ToolDefinition {
  if (!options?.allowModelChoice) {
    return SWARM_TOOL_DEFINITION;
  }
  const pool = getWorkerCandidatePool(options.workerOptions ?? [], options.activeModelId);
  const catalog = buildSwarmWorkerCatalogNote(options.workerOptions ?? [], options.activeModelId);
  const desc = catalog
    ? `${SWARM_TOOL_DEFINITION.function.description}\n\n${catalog}`
    : SWARM_TOOL_DEFINITION.function.description;
  const baseProps = (SWARM_TOOL_DEFINITION.function.parameters.properties ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  const enumIds = pool.slice(0, 16).map((o) => o.id);
  const workerModelSchema = {
    ...baseProps.worker_model,
    description:
      'Required in Auto mode: exact ID of the worker model to deploy from the list above. Strictly follow the user preference if stated (e.g. cheap/fast/small -> smallest model; smartest/best/capable -> strongest model).',
    ...(enumIds.length > 0 ? { enum: enumIds } : {}),
  };
  return {
    type: 'function',
    function: {
      ...SWARM_TOOL_DEFINITION.function,
      description: desc,
      parameters: {
        ...SWARM_TOOL_DEFINITION.function.parameters,
        properties: {
          ...baseProps,
          worker_model: workerModelSchema,
        },
        required: enumIds.length > 0 ? ['tasks', 'worker_model'] : ['tasks'],
      },
    },
  };
}

export function isSwappableBackend(backendType: BackendType | string | undefined): boolean {
  return (
    backendType === 'lowcon_local' ||
    backendType === 'lm_studio' ||
    backendType === 'ollama'
  );
}

const EXPLICIT_SWARM_REQUEST_RE = /\b(swarm|sub-?agents?|worker\s*model|delegate\s+to\s+worker)\b/i;

export function hasExplicitSwarmRequest(rawUserText: string): boolean {
  return EXPLICIT_SWARM_REQUEST_RE.test(rawUserText || '');
}

/**
 * Checks whether explicit swarm/subagent intent applies to the current turn —
 * including follow-up prompts like "Get back to work" or "Back to work" when
 * a recent user turn or the active execution plan explicitly requested a swarm/subagent.
 */
export function hasExplicitSwarmIntent(
  rawInput: string,
  recentUserTexts?: readonly string[],
  planStepTitles?: readonly string[],
): boolean {
  if (hasExplicitSwarmRequest(rawInput)) {
    return true;
  }
  if (Array.isArray(recentUserTexts)) {
    const tail = recentUserTexts.slice(-4);
    if (tail.some((t) => hasExplicitSwarmRequest(t))) {
      return true;
    }
  }
  if (Array.isArray(planStepTitles) && planStepTitles.some((t) => hasExplicitSwarmRequest(t))) {
    return true;
  }
  return false;
}

const SWARM_EDIT_TOOL_NAMES = new Set([
  'edit_project_file',
  'write_project_file',
  'delete_project_file',
  'move_project_file',
  'copy_project_file',
  'edit_file',
  'create_file',
  'delete_file',
]);

/**
 * Extracts a clean, sentence- and list-aligned fallback summary from a worker's
 * `<think>` trace when thinking/repetition guards stop generation before visible
 * output is emitted, preventing both silent empty handoffs and mid-word cutoffs.
 */
export function extractSwarmThinkingFallbackSummary(
  thinkingText: string,
  maxChars = 2800,
): string {
  let cleaned = (thinkingText || '')
    .replace(/<\|channel>thought/gi, '')
    .replace(/<channel\|>/gi, '')
    .replace(/<\/?think>/gi, '')
    .trim();
  if (!cleaned) return '';

  // Keep the most recent substantive section when reasoning is very long,
  // preferring clean headings / findings starts so numbered lists stay intact.
  if (cleaned.length > maxChars) {
    const windowStart = cleaned.length - maxChars;
    const searchFrom = Math.max(0, windowStart - 400);
    const slice = cleaned.slice(searchFrom);

    let bestRelativeStart = -1;
    // 1. Prefer the last structured findings heading near the window start.
    const headingMatches = [...slice.matchAll(/(?:^|\n)(#{2,4}\s+[^\n]+|\*\*Key findings[^\n]*)/gi)];
    for (const m of headingMatches) {
      const pos = (m.index ?? 0) + (m[0].startsWith('\n') ? 1 : 0);
      if (pos >= 0 && searchFrom + pos >= Math.max(0, cleaned.length - maxChars - 300)) {
        bestRelativeStart = pos;
        break;
      }
    }
    // 2. Otherwise align to a "1. " list start, paragraph break, line break, or sentence break.
    if (bestRelativeStart === -1) {
      const offsetInSlice = windowStart - searchFrom;
      const tailSlice = slice.slice(offsetInSlice);
      const listStart = /(?:^|\n)1\.\s+/.exec(tailSlice);
      const paraBreak = tailSlice.indexOf('\n\n');
      const lineBreak = tailSlice.indexOf('\n');
      const sentBreak = tailSlice.indexOf('. ');
      if (listStart && (listStart.index ?? 0) <= 600) {
        bestRelativeStart =
          offsetInSlice + (listStart.index ?? 0) + (listStart[0].startsWith('\n') ? 1 : 0);
      } else if (paraBreak !== -1 && paraBreak <= 320) {
        bestRelativeStart = offsetInSlice + paraBreak + 2;
      } else if (lineBreak !== -1 && lineBreak <= 240) {
        bestRelativeStart = offsetInSlice + lineBreak + 1;
      } else if (sentBreak !== -1 && sentBreak <= 240) {
        bestRelativeStart = offsetInSlice + sentBreak + 2;
      } else {
        bestRelativeStart = offsetInSlice;
      }
    }
    cleaned = cleaned.slice(searchFrom + bestRelativeStart).trim();
  }

  // Iteratively strip trailing dangling list markers (e.g. "\n8.", "\n-"),
  // empty headings, and incomplete sentence fragments left by abrupt guard aborts.
  for (let i = 0; i < 4; i += 1) {
    const prev = cleaned;
    cleaned = cleaned
      .replace(/(?:^|\n)\s*\d+[.)]\s*(?:\*\*[^*\n]{0,40}\*\*[:\s]*)?$/g, '')
      .replace(/(?:^|\n)\s*[-*•]\s*$/g, '')
      .replace(/(?:^|\n)\s*#{1,6}\s*[^\n]{0,40}$/g, '')
      .trim();

    if (
      cleaned.length >= 120 &&
      (!/[.!?"'`),\]:;]$/.test(cleaned) || /(?:^|\n)\s*\d+\.$/.test(cleaned))
    ) {
      const lastBreak = Math.max(
        cleaned.lastIndexOf('\n\n'),
        cleaned.lastIndexOf('\n'),
        cleaned.lastIndexOf('. '),
        cleaned.lastIndexOf('! '),
        cleaned.lastIndexOf('? '),
      );
      if (lastBreak >= 100) {
        const candidate =
          cleaned[lastBreak] === '\n'
            ? cleaned.slice(0, lastBreak).trim()
            : cleaned.slice(0, lastBreak + 1).trim();
        if (candidate.length >= 80) {
          cleaned = candidate;
        }
      }
    }
    if (cleaned === prev) break;
  }

  return cleaned.trim();
}

/**
 * Computes whether a Swarm worker loop can grant one more recovery/wrap-up round
 * when a guard or fallback triggers at or near `maxWorkerRounds`.
 */
export function computeNextSwarmWorkerLoopLimit(
  currentRound: number,
  currentLoopLimit: number,
  maxWorkerRounds: number,
  maxExtraRecoveryRounds = 2,
): { canContinue: boolean; nextLoopLimit: number } {
  if (currentRound < currentLoopLimit) {
    return { canContinue: true, nextLoopLimit: currentLoopLimit };
  }
  const hardCap = maxWorkerRounds + Math.max(0, maxExtraRecoveryRounds);
  if (currentRound + 1 <= hardCap) {
    return { canContinue: true, nextLoopLimit: currentRound + 1 };
  }
  return { canContinue: false, nextLoopLimit: currentLoopLimit };
}

/**
 * Verifies a completed Swarm worker subtask against actual tool execution results
 * so hallucinated "edited file X, blockers: none" summaries cannot silently pass as `ok`
 * when 0 files were modified and edit tool calls failed, and empty read-only runs
 * cannot pass as `ok` (which invites planner hallucinations).
 */
export function resolveSwarmSubtaskVerification(params: {
  mode: SwarmTaskMode;
  workerCancelled: boolean;
  workerErrorText?: string;
  workerSummaryText: string;
  workerActions: readonly string[];
  filesModified: readonly string[];
  actionEntries: ReadonlyArray<{ verb?: string; label?: string; status?: string; kind?: string }>;
}): {
  status: 'ok' | 'failed' | 'cancelled';
  summary: string;
  error?: string;
  failedActions: string[];
} {
  const failedActions = params.actionEntries
    .filter((e) => e.status === 'failed')
    .map((e) => `${e.verb || 'Failed'} ${e.label || 'tool'}`.trim());

  const failedEditCount = failedActions.filter((lbl) => {
    const lower = lbl.toLowerCase();
    for (const toolName of SWARM_EDIT_TOOL_NAMES) {
      if (lower.includes(toolName)) return true;
    }
    return false;
  }).length;

  const baseSummary = params.workerSummaryText.trim();

  if (params.workerCancelled) {
    return {
      status: 'cancelled',
      summary: baseSummary || 'Stopped by user.',
      failedActions,
    };
  }
  if (params.workerErrorText) {
    return {
      status: 'failed',
      summary: baseSummary || params.workerErrorText,
      error: params.workerErrorText,
      failedActions,
    };
  }
  if (params.mode === 'edit' && params.filesModified.length === 0 && failedEditCount > 0) {
    const errMsg = `Edit subtask failed: 0 files were modified on disk and ${failedEditCount} edit/write tool call(s) failed.`;
    const verifiedNote = `[VERIFIED FAILURE: ${errMsg} Failed action(s): ${failedActions.slice(0, 3).join(' | ')}]`;
    return {
      status: 'failed',
      summary: baseSummary ? `${verifiedNote}\n\nUnverified worker note: ${baseSummary}` : verifiedNote,
      error: errMsg,
      failedActions,
    };
  }
  if (params.mode === 'edit' && params.filesModified.length === 0) {
    const errMsg =
      'Edit subtask made 0 file modifications on disk. Do NOT claim the file was edited or fixed.';
    const verifiedNote = `[NO FILES MODIFIED: ${errMsg}]`;
    return {
      status: 'failed',
      summary: baseSummary ? `${verifiedNote}\n\nWorker note: ${baseSummary}` : verifiedNote,
      error: errMsg,
      failedActions,
    };
  }
  if (params.mode === 'read_only' && !baseSummary) {
    const errMsg =
      params.workerActions.length > 0
        ? `Worker ran ${params.workerActions.length} tool action(s) but returned no written findings summary.`
        : 'Worker exited without running any tools or returning a findings summary.';
    const actionsDetail =
      params.workerActions.length > 0
        ? ` Actions executed: ${params.workerActions.join('; ')}`
        : '';
    return {
      status: 'failed',
      summary: `[NO ANALYSIS RETURNED — ${errMsg} Do NOT invent or assume findings; inspect the target files directly.]${actionsDetail}`,
      error: errMsg,
      failedActions,
    };
  }

  return {
    status: 'ok',
    summary:
      baseSummary ||
      (params.workerActions.length > 0
        ? `Completed ${params.workerActions.length} tool action(s): ${params.workerActions.join('; ')}`
        : 'No summary returned.'),
    failedActions,
  };
}

export function canEnableSwarmTool(
  settings: Pick<AppSettings, 'swarm' | 'activeBackendType'>,
  activeModel?: Pick<ModelProfile, 'backendType' | 'filePath'> | null,
): boolean {
  if (!settings.swarm?.enabled || !settings.swarm.workerModelId?.trim()) {
    return false;
  }
  if (isInProcessTestProfile(activeModel)) {
    return true;
  }
  const activeBackend = activeModel?.backendType ?? settings.activeBackendType;
  return isSwappableBackend(activeBackend);
}

const SWARM_READ_ONLY_VERB_RE =
  /\b(analy[sz]e|investigate|inspect|audit|review|report|check|find|identify|explain|understand|explore|diagnose|summarize|verify|look\s+into)\b/i;
const SWARM_EDIT_VERB_RE =
  /\b(edit|fix|patch|modify|write|create|update|delete|remove|refactor|implement|rewrite|replace|add\s+a\b)\b/i;

function inferDefaultSwarmTaskMode(title: string, instructions: string): SwarmTaskMode {
  const text = `${title} ${instructions}`;
  if (SWARM_READ_ONLY_VERB_RE.test(text) && !SWARM_EDIT_VERB_RE.test(text)) {
    return 'read_only';
  }
  return 'edit';
}

export function parseSwarmToolArgs(
  rawArgs: string,
  maxTasks = 4,
): { ok: true; args: ParsedSwarmArgs } | { ok: false; error: string } {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    return { ok: false, error: 'swarm requires a valid JSON object with a "tasks" array.' };
  }
  if (!Array.isArray(parsed.tasks) || parsed.tasks.length === 0) {
    return { ok: false, error: 'swarm requires a non-empty "tasks" array.' };
  }

  const limit = Math.max(1, Math.min(8, Math.floor(maxTasks)));
  const tasks: SwarmSubtaskSpec[] = [];
  for (let i = 0; i < Math.min(parsed.tasks.length, limit); i += 1) {
    const rawTask = parsed.tasks[i];
    if (!rawTask || typeof rawTask !== 'object' || Array.isArray(rawTask)) {
      return { ok: false, error: `tasks[${i}] must be an object with title and instructions.` };
    }
    const rec = rawTask as Record<string, unknown>;
    const title = typeof rec.title === 'string' ? rec.title.trim() : '';
    const instructions = typeof rec.instructions === 'string' ? rec.instructions.trim() : '';
    if (!title || !instructions) {
      return {
        ok: false,
        error: `tasks[${i}] requires non-empty "title" and "instructions" strings.`,
      };
    }
    const rawId = typeof rec.id === 'string' ? rec.id.trim() : '';
    const rawMode = typeof rec.mode === 'string' ? rec.mode.trim().toLowerCase() : '';
    const mode: SwarmTaskMode =
      rawMode === 'read_only'
        ? 'read_only'
        : rawMode === 'edit'
          ? 'edit'
          : inferDefaultSwarmTaskMode(title, instructions);
    const rawFiles = Array.isArray(rec.target_files)
      ? rec.target_files
      : Array.isArray(rec.targetFiles)
        ? rec.targetFiles
        : [];
    const targetFiles = rawFiles
      .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
      .map((f) => f.trim())
      .slice(0, 12);

    tasks.push({
      id: rawId || `t${i + 1}`,
      title: title.slice(0, 120),
      instructions: instructions.slice(0, 4000),
      targetFiles,
      mode,
    });
  }

  const reviewFocus =
    typeof parsed.review_focus === 'string' && parsed.review_focus.trim()
      ? parsed.review_focus.trim().slice(0, 400)
      : undefined;
  const workerModel =
    typeof parsed.worker_model === 'string' && parsed.worker_model.trim()
      ? parsed.worker_model.trim().slice(0, 300)
      : typeof parsed.workerModel === 'string' && parsed.workerModel.trim()
        ? parsed.workerModel.trim().slice(0, 300)
        : undefined;
  const workerReason =
    typeof parsed.worker_reason === 'string' && parsed.worker_reason.trim()
      ? parsed.worker_reason.trim().slice(0, 240)
      : typeof parsed.workerReason === 'string' && parsed.workerReason.trim()
        ? parsed.workerReason.trim().slice(0, 240)
        : undefined;

  return {
    ok: true,
    args: {
      tasks,
      ...(reviewFocus ? { reviewFocus } : {}),
      ...(workerModel ? { workerModel } : {}),
      ...(workerReason ? { workerReason } : {}),
    },
  };
}

/**
 * Lists selectable small worker models from scanned LowCon GGUF profiles and
 * connected swappable server models (LM Studio / Ollama).
 */
export function listAvailableSwarmWorkers(
  settings: Pick<
    AppSettings,
    | 'activeBackendType'
    | 'connectedLmModels'
    | 'hiddenModels'
    | 'modelDisplayAliases'
    | 'lmStudioEndpoint'
    | 'providerEndpoints'
  >,
  models: ModelProfile[],
): SwarmWorkerOption[] {
  const options: SwarmWorkerOption[] = [];
  const seenIds = new Set<string>();
  const hiddenSet = new Set(settings.hiddenModels ?? []);

  // 1. Scanned local GGUF profiles (can always be swapped in via LowCon Runner)
  for (const m of models) {
    if (m.backendType !== 'lowcon_local' || !m.localFilePath) continue;
    const canonical = getCanonicalModelKey(m);
    if (hiddenSet.has(canonical) || hiddenSet.has(m.id)) continue;
    if (isEmbeddingOrUtilityModelId(canonical) || isEmbeddingOrUtilityModelId(m.name)) continue;
    if (seenIds.has(m.id)) continue;
    seenIds.add(m.id);
    const label = resolveProfileDisplayName(m, settings.modelDisplayAliases);
    const sizeGb =
      m.fileSizeBytes > 0 ? `${(m.fileSizeBytes / 1024 ** 3).toFixed(1)} GiB` : 'GGUF';
    options.push({
      id: m.id,
      label,
      backendType: 'lowcon_local',
      detail: `LowCon Runner · ${sizeGb}`,
      fileSizeBytes: m.fileSizeBytes,
      quantization: m.quantization,
      architecture: m.architecture,
      contextLimit: m.contextOverride ?? m.contextLimit,
      visionSupported: Boolean(m.mmprojPath),
    });
  }

  // 2. Connected server models on swappable server backends (LM Studio / Ollama)
  const activeBackend = settings.activeBackendType;
  if (activeBackend === 'lm_studio' || activeBackend === 'ollama') {
    const providerName = getLocalProviderMeta(activeBackend).shortName;
    for (const modelId of settings.connectedLmModels ?? []) {
      const trimmed = modelId.trim();
      if (!trimmed || hiddenSet.has(trimmed)) continue;
      if (isEmbeddingOrUtilityModelId(trimmed)) continue;
      if (seenIds.has(trimmed)) continue;
      seenIds.add(trimmed);
      options.push({
        id: trimmed,
        label: resolveModelDisplayName(trimmed, settings.modelDisplayAliases),
        backendType: activeBackend,
        detail: providerName,
      });
    }
  }

  return options;
}

/**
 * Resolves the configured worker target for a Swarm batch, verifying backend
 * hot-swap support and preventing invalid endpoint targets.
 */
const PREFER_FAST_WORKER_RE =
  /\b(cheap(?:est)?|fast(?:est)?|light(?:est|weight)?|small(?:est)?|quick(?:est)?|tiny|dumb(?:est)?|mini)\b/i;
const PREFER_CAPABLE_WORKER_RE =
  /\b(smart(?:est)?|best|strong(?:est)?|big(?:gest)?|largest|most\s+capable|heav(?:y|iest))\b/i;

export function resolveSwarmWorkerTarget(
  settings: AppSettings,
  models: ModelProfile[],
  activeModel?: ModelProfile,
  requestedWorkerId?: string,
  vramTotalBytes?: number | null,
  options?: { preferCapableFallback?: boolean; userPromptHint?: string },
): { ok: true; target: SwarmWorkerTarget } | { ok: false; error: string } {
  const activeBackend = activeModel?.backendType ?? settings.activeBackendType;
  if (!isInProcessTestProfile(activeModel) && !isSwappableBackend(activeBackend)) {
    const label = getLocalProviderMeta(activeBackend).name;
    return {
      ok: false,
      error: `Swarm model swapping requires LowCon Runner, LM Studio, or Ollama (active backend "${label}" cannot unload/reload models via API).`,
    };
  }

  const configuredId = settings.swarm?.workerModelId?.trim() ?? '';
  const isAutoMode = configuredId === AUTO_SWARM_WORKER_ID;
  if (!configuredId) {
    return {
      ok: false,
      error: 'No Swarm worker model is selected. Choose Auto or a worker model in Settings -> Files & Tools -> Sequential Swarm.',
    };
  }

  let workerId = configuredId;
  let selectionSource: 'planner' | 'fallback' | 'manual' = 'manual';
  if (isAutoMode) {
    const available = listAvailableSwarmWorkers(settings, models);
    if (available.length === 0) {
      return {
        ok: false,
        error: 'Auto Swarm could not find any available local GGUF or connected server worker models.',
      };
    }
    const pool = getWorkerCandidatePool(available, activeModel?.id);
    const reqTrimmed = requestedWorkerId?.trim() ?? '';
    let chosen: SwarmWorkerOption | undefined;
    if (reqTrimmed) {
      const reqLower = reqTrimmed.toLowerCase();
      chosen =
        pool.find((o) => o.id === reqTrimmed || getCanonicalModelKey(o.id) === getCanonicalModelKey(reqTrimmed)) ??
        pool.find((o) => o.label.toLowerCase() === reqLower) ??
        pool.find(
          (o) =>
            o.label.toLowerCase().includes(reqLower) ||
            o.id.toLowerCase().includes(reqLower),
        );
    }
    if (chosen) {
      selectionSource = 'planner';
    } else {
      selectionSource = 'fallback';
      // Honor explicit user speed/capability wording even if the planner omitted worker_model;
      // otherwise use task-aware fallback (stronger for edits, lightest for read-only scans).
      const hint = options?.userPromptHint || '';
      const wantsFast = PREFER_FAST_WORKER_RE.test(hint);
      const wantsCapable = PREFER_CAPABLE_WORKER_RE.test(hint);
      const pickCapable = wantsCapable ? true : wantsFast ? false : Boolean(options?.preferCapableFallback);
      if (pickCapable) {
        chosen = [...pool].sort(
          (a, b) => scoreWorkerCapabilityForFallback(b) - scoreWorkerCapabilityForFallback(a),
        )[0];
      } else {
        chosen = [...pool].sort((a, b) => {
          const sa = a.fileSizeBytes && a.fileSizeBytes > 0 ? a.fileSizeBytes : Number.MAX_SAFE_INTEGER;
          const sb = b.fileSizeBytes && b.fileSizeBytes > 0 ? b.fileSizeBytes : Number.MAX_SAFE_INTEGER;
          return sa - sb;
        })[0];
      }
    }
    workerId = chosen.id;
  }

  // Match explicit ModelProfile (e.g., lowcon_gguf_* or in-process test profile)
  const matchedProfile = models.find(
    (m) =>
      m.id === workerId ||
      getCanonicalModelKey(m) === getCanonicalModelKey(workerId),
  );
  if (matchedProfile && (matchedProfile.backendType === 'lowcon_local' || isInProcessTestProfile(matchedProfile))) {
    const endpoint =
      matchedProfile.backendType === 'lowcon_local'
        ? getEndpointForProvider(settings, 'lowcon_local')
        : matchedProfile.filePath;
    const lmModelName = matchedProfile.id.startsWith(LOWCON_GGUF_PROFILE_PREFIX)
      ? matchedProfile.id.slice(LOWCON_GGUF_PROFILE_PREFIX.length)
      : matchedProfile.name;
    return {
      ok: true,
      target: {
        id: matchedProfile.id,
        modelProfile: { ...matchedProfile, filePath: endpoint },
        lmModelName,
        displayName: resolveProfileDisplayName(matchedProfile, settings.modelDisplayAliases),
        backendType: matchedProfile.backendType,
        endpoint,
        effectiveContextLimit: getEffectiveContextLimit(
          matchedProfile,
          getActiveContextLimitOverride(matchedProfile, settings, vramTotalBytes),
        ),
        selectionSource,
      },
    };
  }

  // Match connected LM Studio / Ollama model ID
  if (activeBackend === 'lm_studio' || activeBackend === 'ollama') {
    const serverProfile =
      models.find((m) => m.backendType === activeBackend) ?? activeModel;
    const endpoint = getEndpointForProvider(settings, activeBackend);
    const modelProfile: ModelProfile = serverProfile
      ? {
          ...serverProfile,
          id: `swarm_${activeBackend}_${workerId}`,
          name: resolveModelDisplayName(workerId, settings.modelDisplayAliases),
          filePath: endpoint,
          backendType: activeBackend,
        }
      : {
          id: `swarm_${activeBackend}_${workerId}`,
          name: resolveModelDisplayName(workerId, settings.modelDisplayAliases),
          filePath: endpoint,
          backendType: activeBackend,
          architecture: 'openai-compatible',
          quantization: 'Server-managed',
          contextLimit: settings.contextLimitOverride,
          chatTemplate: 'ChatML',
          fileSizeBytes: 0,
        };

    return {
      ok: true,
      target: {
        id: workerId,
        modelProfile,
        lmModelName: workerId,
        displayName: resolveModelDisplayName(workerId, settings.modelDisplayAliases),
        backendType: activeBackend,
        endpoint,
        effectiveContextLimit: getEffectiveContextLimit(
          modelProfile,
          getActiveContextLimitOverride(modelProfile, settings, vramTotalBytes),
        ),
        selectionSource,
      },
    };
  }

  return {
    ok: false,
    error: `Configured Swarm worker "${workerId}" was not found among local GGUF models or connected ${getLocalProviderMeta(activeBackend).name} models.`,
  };
}

const READ_ONLY_WORKER_TOOL_ALLOWLIST = new Set([
  'list_files',
  'find_files',
  'file_outline',
  'read_file_lines',
  'read_files_batch',
  'search_in_files',
  'git_status',
  'git_diff',
  'git_log',
  'inspect_media',
  'calculate',
  'search_memory',
  'list_workspace_files',
  'read_attached_chunk',
  'search_attached_file',
  'query_table',
  'compare_files',
]);

/**
 * Filters planner-level tools down to the safe subset a Swarm worker may call
 * (always excludes `swarm` and `update_plan`, and enforces `read_only` mode).
 */
export function selectSwarmWorkerTools(
  plannerTools: ToolDefinition[],
  mode: SwarmTaskMode,
): ToolDefinition[] {
  return plannerTools.filter((tool) => {
    const name = tool.function.name;
    if (name === SWARM_TOOL_NAME || name === 'update_plan' || name === 'preview_webapp') {
      return false;
    }
    if (mode === 'read_only') {
      return READ_ONLY_WORKER_TOOL_ALLOWLIST.has(name);
    }
    return true;
  });
}

export interface SwarmWorkerSampling {
  temperature: number;
  topP: number;
  frequencyPenalty: number;
  presencePenalty: number;
  repeatPenalty: number;
}

/**
 * Resolves bounded worker sampling parameters that stay focused without collapsing into
 * greedy token repetition loops, escalating penalties if a retry was triggered.
 */
export function resolveSwarmWorkerSampling(
  profile: AgentExecutionProfile,
  retryAttempt = 0,
): SwarmWorkerSampling {
  const attempt = Math.max(0, Math.floor(retryAttempt));
  if (attempt === 0) {
    return {
      temperature: Math.max(profile.toolTemperature, 0.28),
      topP: 0.9,
      frequencyPenalty: 0.12,
      presencePenalty: 0.15,
      repeatPenalty: 1.08,
    };
  }
  if (attempt === 1) {
    return {
      temperature: Math.max(profile.toolTemperature, 0.5),
      topP: 0.92,
      frequencyPenalty: 0.22,
      presencePenalty: 0.3,
      repeatPenalty: 1.15,
    };
  }
  return {
    temperature: Math.max(profile.toolTemperature, 0.58),
    topP: 0.94,
    frequencyPenalty: 0.28,
    presencePenalty: 0.35,
    repeatPenalty: 1.18,
  };
}

export function buildSwarmWorkerSystemPrompt(params: {
  task: SwarmSubtaskSpec;
  profile: AgentExecutionProfile;
  projectRootDir?: string;
  workerTools: ToolDefinition[];
  promptToolsBlock?: string;
}): string {
  const { task, profile, projectRootDir, workerTools, promptToolsBlock } = params;
  const toolNames = workerTools.map((t) => t.function.name).join(', ');
  const scopeNote = projectRootDir?.trim()
    ? `Project root: ${projectRootDir.trim()}`
    : 'Sandbox mode (session files only).';
  const modeNote =
    task.mode === 'read_only'
      ? 'Read-only research task: inspect and report findings only; do not modify files.'
      : 'Focused edit/implementation task: inspect target lines first, then call edit_project_file or write_project_file right away instead of drafting whole files inside <think>. Verify if needed.';

  const header =
    profile.promptStyle === 'micro'
      ? `You are a focused LowCon Swarm worker executing one subtask.\n${scopeNote}\n${modeNote}\nTools: ${toolNames || 'none'}.\nNever repeat prior thoughts, sentences, or identical tool calls. Only claim a file was edited if an edit/write tool returned status "ok". Stop as soon as you have the facts and write a short factual summary.`
      : `You are a focused LowCon Swarm worker model executing a single bounded subtask delegated by the planner.\n- ${scopeNote}\n- ${modeNote}\n- Available tools: ${toolNames || 'none'}.\n- Do NOT invent file contents, edit results, or test results. Only claim a file was modified if its edit/write tool returned status "ok"; if an edit failed, explicitly report the failure.\n- Never repeat thoughts, sentences, or identical tool calls. Keep reasoning minimal and stop as soon as you have verified the facts, finishing with a concise factual summary listing exact paths inspected/edited and any blockers.`;

  return promptToolsBlock ? `${header}\n\n${promptToolsBlock}` : header;
}

export function buildSwarmWrapUpPrompt(completedActions?: readonly string[]): string {
  const actionsNote =
    completedActions && completedActions.length > 0
      ? ` Tool actions already executed this subtask: ${completedActions.slice(-12).join('; ')}. Do NOT claim files listed there were not inspected.`
      : '';
  return `Stop calling tools now. Do NOT re-open <think>. Using only the file contents and tool results already visible above, immediately write a concise, non-repetitive factual summary of what you found or changed (listing exact paths, concrete issues observed, and any blockers or compacted/unseen sections). Never guess contents of files you did not see in full, and never claim an edit succeeded if the edit tool failed.${actionsNote}`;
}

export function buildSwarmRepetitionRecoveryPrompt(options: {
  hasPriorActions: boolean;
  cleanedPartial?: string;
  channel: 'thinking' | 'output';
}): string {
  const parts: string[] = [];
  const trimmedPartial = options.cleanedPartial?.trim();
  if (trimmedPartial) {
    parts.push(`[Progress so far — do not repeat this]\n${trimmedPartial.slice(0, 800)}`);
  }
  if (options.hasPriorActions) {
    parts.push(
      'Your previous response entered a repetition loop and was stopped. All tool outputs above are intact. Do NOT re-open <think>, do NOT call any tools, and do NOT repeat earlier phrasing—write your concise final factual summary once.',
    );
  } else if (options.channel === 'thinking') {
    parts.push(
      'Your previous internal reasoning entered a repetition loop and was stopped. Skip extended reasoning (do NOT re-open <think>) and immediately emit either your next concrete tool call or your concise final answer once.',
    );
  } else {
    parts.push(
      'Your previous response entered a repetition loop and was stopped. Write a fresh, concise response once without repeating prior sentences or phrases.',
    );
  }
  return parts.join('\n\n');
}

function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalizeJsonValue((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

export function buildSwarmWorkerRoundSignature(
  toolCalls: Array<{ function: { name: string; arguments: string } }>,
  cleanedText: string,
): string {
  const callsSig = toolCalls
    .map((tc) => {
      const normalized = normalizeToolArgumentsJsonString(tc.function.arguments);
      try {
        return `${tc.function.name}:${JSON.stringify(canonicalizeJsonValue(JSON.parse(normalized)))}`;
      } catch {
        return `${tc.function.name}:${normalized}`;
      }
    })
    .join('|');
  const normText = cleanedText.replace(/\s+/g, ' ').trim().slice(0, 240);
  return `${callsSig}::${normText}`;
}

export function buildSwarmWorkerTaskPrompt(
  task: SwarmSubtaskSpec,
  reviewFocus?: string,
): string {
  const lines: string[] = [
    `Subtask [${task.id}]: ${task.title}`,
    '',
    'Instructions:',
    task.instructions,
  ];
  if (task.targetFiles.length > 0) {
    lines.push('', `Target files: ${task.targetFiles.join(', ')}`);
  }
  if (reviewFocus) {
    lines.push('', `Reviewer focus: ${reviewFocus}`);
  }
  return lines.join('\n');
}

export function formatSwarmBatchResultForPlanner(params: {
  workerDisplayName: string;
  backendType: BackendType;
  tasks: SwarmSubtaskResult[];
  durationMs: number;
}): string {
  const { workerDisplayName, backendType, tasks, durationMs } = params;
  const completedCount = tasks.filter((t) => t.status === 'ok').length;
  const failedCount = tasks.filter((t) => t.status === 'failed').length;
  const cancelledCount = tasks.filter((t) => t.status === 'cancelled').length;
  const overallStatus =
    completedCount === tasks.length
      ? 'ok'
      : completedCount > 0
        ? 'partial'
        : 'error';

  const allModified = Array.from(new Set(tasks.flatMap((t) => t.filesModified)));
  const perTaskSummaryCap = tasks.length <= 1 ? 1400 : 900;

  return JSON.stringify({
    status: overallStatus,
    worker_model: workerDisplayName,
    backend: backendType,
    completed_count: completedCount,
    failed_count: failedCount,
    cancelled_count: cancelledCount,
    duration_ms: Math.max(0, Math.round(durationMs)),
    files_modified: allModified,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      summary: t.summary.slice(0, perTaskSummaryCap),
      files_modified: t.filesModified,
      tool_actions: t.toolActions.slice(0, 6),
      ...(t.failedActions && t.failedActions.length > 0
        ? { failed_actions: t.failedActions.slice(0, 5) }
        : {}),
      ...(t.error ? { error: t.error } : {}),
    })),
    next_step:
      failedCount > 0
        ? 'One or more worker subtasks failed (check `status`, `failed_actions`, and `files_modified` carefully — do NOT trust claims of unverified edits). Handle failed edits directly yourself or inspect the target file before wrapping up. Do NOT re-run swarm for the same completed step.'
        : allModified.length > 0
          ? 'Files listed in `files_modified` were already edited or deleted by the worker (do NOT re-apply or re-delete them). Briefly verify the result (e.g. git_diff, run_check, or targeted read) and wrap up. Do NOT re-run swarm for this completed step.'
          : 'Summarize ONLY the concrete worker findings actually reported above (do NOT invent or assume unmentioned issues in other files, and do NOT re-read already-inspected files unless you need exact lines to apply an edit). Proceed directly to the next step of your plan (do NOT re-run swarm for this completed step).',
  });
}

export function isSwarmRunActive(run: Pick<SwarmRunRecord, 'phase'>): boolean {
  return (
    run.phase === 'unloading_planner' ||
    run.phase === 'loading_worker' ||
    run.phase === 'running_tasks' ||
    run.phase === 'reloading_planner'
  );
}

export interface SwarmTriggerDisplay {
  primary: string;
  detail?: string;
  isActive: boolean;
  isFailed: boolean;
  isCancelled: boolean;
}

/**
 * Formats the inline chat status line for a Swarm subagent run so it matches
 * LowCon's calm "Working... Xs" / "Worked for Xs" aesthetic without cluttered badges.
 */
export function formatSwarmTriggerDisplay(
  run: SwarmRunRecord,
  liveElapsedMs?: number,
): SwarmTriggerDisplay {
  const isActive = isSwarmRunActive(run);
  const total = run.subtasks.length;
  const okCount = run.subtasks.filter((s) => s.status === 'ok').length;
  const failedCount = run.subtasks.filter((s) => s.status === 'failed').length;
  const runningIdx = run.subtasks.findIndex((s) => s.status === 'running');

  if (isActive) {
    const elapsed =
      typeof liveElapsedMs === 'number' && liveElapsedMs >= 1000
        ? ` ${formatThinkingDuration(liveElapsedMs)}`
        : '';
    const progressDetail =
      run.phase === 'unloading_planner'
        ? 'swapping model'
        : run.phase === 'loading_worker'
          ? `loading ${run.workerDisplayName}`
          : run.phase === 'reloading_planner'
            ? 'returning to planner'
            : runningIdx >= 0
              ? `${runningIdx + 1}/${total} · ${run.subtasks[runningIdx].title}`
              : total > 0
                ? `${okCount}/${total} ${total === 1 ? 'task' : 'tasks'}`
                : undefined;

    return {
      primary: `Subagent working...${elapsed}`,
      detail: progressDetail,
      isActive: true,
      isFailed: false,
      isCancelled: false,
    };
  }

  if (run.phase === 'cancelled') {
    return {
      primary: 'Subagent stopped',
      detail:
        total > 0 ? `${okCount}/${total} ${total === 1 ? 'task' : 'tasks'}` : undefined,
      isActive: false,
      isFailed: false,
      isCancelled: true,
    };
  }

  if (run.phase === 'failed' || (okCount === 0 && failedCount > 0)) {
    return {
      primary: 'Subagent failed',
      detail:
        total > 0 ? `${okCount}/${total} ${total === 1 ? 'task' : 'tasks'}` : run.phaseLabel,
      isActive: false,
      isFailed: true,
      isCancelled: false,
    };
  }

  const durationSuffix =
    typeof run.durationMs === 'number' && run.durationMs > 0
      ? ` for ${formatThinkingDuration(run.durationMs)}`
      : '';
  const taskSummary =
    total > 0
      ? failedCount > 0
        ? `${okCount}/${total} ${total === 1 ? 'task' : 'tasks'}`
        : `${total} ${total === 1 ? 'task' : 'tasks'}`
      : undefined;

  return {
    primary: `Subagent worked${durationSuffix}`,
    detail: taskSummary,
    isActive: false,
    isFailed: false,
    isCancelled: false,
  };
}

export type AssistantSwarmTimelineSegment =
  | { type: 'text'; key: string; text: string }
  | { type: 'swarm'; key: string; run: SwarmRunRecord };

/**
 * Splits an assistant message's visible markdown content around recorded Swarm run
 * character offsets so pre-delegation text renders above `Subagent working...` and
 * post-delegation review text renders cleanly below it.
 */
export function splitMessageContentForSwarmRuns(
  content: string,
  runs?: SwarmRunRecord[],
): AssistantSwarmTimelineSegment[] {
  const safeContent = content ?? '';
  if (!runs || runs.length === 0) {
    return safeContent.trim().length > 0
      ? [{ type: 'text', key: 'text-0', text: safeContent }]
      : [];
  }

  const segments: AssistantSwarmTimelineSegment[] = [];
  let cursor = 0;

  runs.forEach((run, idx) => {
    const rawOffset =
      typeof run.contentOffset === 'number' && Number.isFinite(run.contentOffset)
        ? Math.max(cursor, Math.min(safeContent.length, Math.floor(run.contentOffset)))
        : cursor;

    let splitAt = rawOffset;
    // Avoid splitting mid-word if leading whitespace trimming shifted the offset slightly
    if (
      splitAt > cursor &&
      splitAt < safeContent.length &&
      !/\s/.test(safeContent[splitAt - 1]) &&
      !/\s/.test(safeContent[splitAt])
    ) {
      const nextBreak = safeContent.indexOf('\n\n', splitAt);
      const prevBreak = safeContent.lastIndexOf('\n\n', splitAt);
      if (nextBreak !== -1 && nextBreak - splitAt <= 24) {
        splitAt = nextBreak;
      } else if (prevBreak >= cursor && splitAt - prevBreak <= 24) {
        splitAt = prevBreak;
      }
    }

    const beforeText = safeContent.slice(cursor, splitAt).trim();
    if (beforeText.length > 0) {
      segments.push({ type: 'text', key: `text-${idx}`, text: beforeText });
    }
    segments.push({ type: 'swarm', key: `swarm-${run.id}`, run });
    cursor = splitAt;
  });

  const trailingText = safeContent.slice(cursor).trim();
  if (trailingText.length > 0) {
    segments.push({ type: 'text', key: `text-tail`, text: trailingText });
  }

  return segments;
}
