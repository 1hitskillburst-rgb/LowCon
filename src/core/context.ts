import {
  THEME_COLORS,
  type AgentPlanStep,
  type BudgetPartition,
  type ChatTemplateType,
  type ContextSegment,
  type ContextSegmentKey,
  type ExcludedCandidate,
  type IncludedItem,
  type PromptInspection,
  type SectionTokenBreakdown,
  type StructuredChatMessage,
  type ToolCallRecord,
  type ToolDefinition,
  type TurnContextBudget,
} from './types';
import { estimateImageTokensConservative, isValidImageDataUrl } from './imageAttachments';
import { safeTruncateChars } from './privacy';

export interface PinnedFactCandidate {
  id: string;
  title: string;
  content: string;
  sourceReference?: string;
}

export interface TaskStateCandidate {
  goal?: string;
  constraints?: string[];
  planSteps?: AgentPlanStep[];
}

export interface MemoryExcerptCandidate {
  id: string;
  title: string;
  excerpt: string;
  sourceMessageId?: string;
  relevanceScore: number;
  isPinned: boolean;
}

export interface SummaryExcerptCandidate {
  id: string;
  sourceTurnRange: string;
  fullText: string;
  compactText: string;
  isPinned: boolean;
}

export interface ConversationTurnCandidate {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  imageUrls?: string[];
  toolCalls?: ToolCallRecord[];
  toolCallId?: string;
  name?: string;
  isPinned?: boolean;
}

export interface AssemblyCandidates {
  coreInstruction: string;
  currentUserMessage: string;
  currentUserImageUrls?: string[];
  currentUserMetadata?: string;
  pinnedFacts: PinnedFactCandidate[];
  taskState?: TaskStateCandidate;
  retrievedMemories: MemoryExcerptCandidate[];
  conversationTurns: ConversationTurnCandidate[];
  summaries: SummaryExcerptCandidate[];
  tools?: ToolDefinition[];
}

export interface AssemblyOptions {
  modelContextLimit: number;
  outputReservePct: number;
  safetyMarginPct: number;
  templateType: ChatTemplateType;
  allowEmptyUserMessage?: boolean;
  /** Sticky watermark turn ID from the previous trim so the prompt prefix stays KV-cached across turns. */
  stickyTrimBeforeTurnId?: string;
  /** Low-water target ratio (0.4..0.95) used when Stage 3 trims old turns in a chunk (default 0.72). */
  trimToTargetRatio?: number;
}

export type AssemblyResult =
  | { ok: true; inspection: PromptInspection }
  | {
      ok: false;
      code: 'EMPTY_USER_MESSAGE' | 'INVALID_BUDGET' | 'MANDATORY_EXCEEDS_BUDGET';
      message: string;
      overflowInspection?: PromptInspection;
    };

const SPECIAL_TOKEN_PATTERNS = [
  '<|im_start|>',
  '<|im_end|>',
  '<|start_header_id|>',
  '<|end_header_id|>',
  '<|eot_id|>',
  '<|begin_of_text|>',
  '[INST]',
  '[/INST]',
  '<<SYS>>',
  '<</SYS>>',
  '<s>',
  '</s>',
  '<start_of_turn>',
  '<end_of_turn>',
];

function isCjkOrComplex(codePoint: number): boolean {
  return (
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x20000 && codePoint <= 0x2a6df) ||
    (codePoint >= 0x3040 && codePoint <= 0x309f) ||
    (codePoint >= 0x30a0 && codePoint <= 0x30ff) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7af) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff)
  );
}

/**
 * Conservative token estimator ported faithfully from Rust `ConservativeEstimator`:
 * ~15% safety cushion, CJK/emoji scaling, and special token accounting.
 */
export function estimateTokensConservative(text: string, safetyCushionFactor = 1.15): number {
  if (!text) return 0;

  let rawEstimate = 0;

  for (const pattern of SPECIAL_TOKEN_PATTERNS) {
    let idx = 0;
    while ((idx = text.indexOf(pattern, idx)) !== -1) {
      rawEstimate += 1;
      idx += pattern.length;
    }
  }

  const words = text.trim().split(/\s+/).filter(Boolean);
  for (const word of words) {
    let cjkCount = 0;
    let asciiCount = 0;
    let punctCount = 0;

    for (const ch of word) {
      const cp = ch.codePointAt(0) ?? 0;
      if (isCjkOrComplex(cp)) {
        cjkCount += 1;
      } else if (
        (cp >= 0x30 && cp <= 0x39) ||
        (cp >= 0x41 && cp <= 0x5a) ||
        (cp >= 0x61 && cp <= 0x7a)
      ) {
        asciiCount += 1;
      } else {
        punctCount += 1;
      }
    }

    rawEstimate += cjkCount * 1.5;
    rawEstimate += punctCount;
    if (asciiCount > 0) {
      rawEstimate += Math.ceil(asciiCount / 3.6);
    }
  }

  let newlines = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') newlines += 1;
  }
  rawEstimate += newlines * 0.5;

  return Math.max(1, Math.ceil(rawEstimate * Math.max(1.0, safetyCushionFactor)));
}

/**
 * Deterministic budget partition satisfying:
 * promptBudget + outputReserve + safetyMargin <= modelLimit.
 */
export function calculateBudgetPartition(
  modelLimit: number,
  outputReservePct: number,
  safetyMarginPct: number,
): { ok: true; partition: BudgetPartition } | { ok: false; error: string } {
  if (!Number.isFinite(modelLimit) || modelLimit < 256) {
    return { ok: false, error: `Model context limit (${modelLimit}) must be at least 256 tokens.` };
  }
  if (outputReservePct < 1 || safetyMarginPct < 1 || outputReservePct + safetyMarginPct >= 95) {
    return {
      ok: false,
      error: `Invalid reserve percentages (output: ${outputReservePct}%, safety: ${safetyMarginPct}%). Combined reserves must be under 95%.`,
    };
  }

  const outputReserve = Math.max(64, Math.floor((modelLimit * outputReservePct) / 100));
  const safetyMargin = Math.max(32, Math.floor((modelLimit * safetyMarginPct) / 100));
  const promptBudget = Math.max(0, modelLimit - outputReserve - safetyMargin);

  if (promptBudget < 64) {
    return {
      ok: false,
      error: `Remaining prompt budget (${promptBudget} tokens) is too small for context limit ${modelLimit}.`,
    };
  }

  return {
    ok: true,
    partition: {
      modelLimit,
      promptBudget,
      outputReserve,
      safetyMargin,
    },
  };
}

export function renderFullChatTemplate(
  templateType: ChatTemplateType,
  systemContent: string | undefined,
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  currentUserContent: string,
): string {
  const sys = systemContent?.trim() ?? '';
  const userTrimmed = currentUserContent.trim();
  const omitTrailingEmptyUser =
    !userTrimmed && history.length > 0 && history[history.length - 1].role === 'assistant';

  switch (templateType) {
    case 'ChatML': {
      let out = '';
      if (sys) out += `<|im_start|>system\n${sys}<|im_end|>\n`;
      for (const h of history) {
        out += `<|im_start|>${h.role}\n${h.content.trim()}<|im_end|>\n`;
      }
      if (!omitTrailingEmptyUser) {
        out += `<|im_start|>user\n${userTrimmed}<|im_end|>\n<|im_start|>assistant\n`;
      }
      return out;
    }
    case 'Llama3': {
      let out = '<|begin_of_text|>';
      if (sys) out += `<|start_header_id|>system<|end_header_id|>\n\n${sys}<|eot_id|>`;
      for (const h of history) {
        out += `<|start_header_id|>${h.role}<|end_header_id|>\n\n${h.content.trim()}<|eot_id|>`;
      }
      if (!omitTrailingEmptyUser) {
        out += `<|start_header_id|>user<|end_header_id|>\n\n${userTrimmed}<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n\n`;
      }
      return out;
    }
    case 'Llama2': {
      const sysBlock = sys ? `<<SYS>>\n${sys}\n<</SYS>>\n\n` : '';
      if (history.length === 0) {
        return `[INST] ${sysBlock}${userTrimmed} [/INST] `;
      }
      let out = '';
      let firstUser = true;
      for (const h of history) {
        if (h.role === 'user') {
          if (firstUser) {
            out += `[INST] ${sysBlock}${h.content.trim()} [/INST]`;
            firstUser = false;
          } else {
            out += `<s>[INST] ${h.content.trim()} [/INST]`;
          }
        } else {
          out += ` ${h.content.trim()} </s>`;
        }
      }
      if (!omitTrailingEmptyUser) {
        out += firstUser
          ? `[INST] ${sysBlock}${userTrimmed} [/INST] `
          : `<s>[INST] ${userTrimmed} [/INST] `;
      }
      return out;
    }
    case 'Mistral': {
      const sysPrefix = sys ? `System: ${sys}\n\n` : '';
      if (history.length === 0) {
        return `<s>[INST] ${sysPrefix}${userTrimmed} [/INST]`;
      }
      let out = '<s>';
      let firstUser = true;
      for (const h of history) {
        if (h.role === 'user') {
          if (firstUser) {
            out += `[INST] ${sysPrefix}${h.content.trim()} [/INST]`;
            firstUser = false;
          } else {
            out += `[INST] ${h.content.trim()} [/INST]`;
          }
        } else {
          out += ` ${h.content.trim()}</s>`;
        }
      }
      if (!omitTrailingEmptyUser) {
        out += firstUser
          ? `[INST] ${sysPrefix}${userTrimmed} [/INST]`
          : `[INST] ${userTrimmed} [/INST]`;
      }
      return out;
    }
    case 'Gemma': {
      let out = '';
      if (sys) out += `<start_of_turn>user\nSystem instructions:\n${sys}<end_of_turn>\n`;
      for (const h of history) {
        const gRole = h.role === 'assistant' ? 'model' : 'user';
        out += `<start_of_turn>${gRole}\n${h.content.trim()}<end_of_turn>\n`;
      }
      if (!omitTrailingEmptyUser) {
        out += `<start_of_turn>user\n${userTrimmed}<end_of_turn>\n<start_of_turn>model\n`;
      }
      return out;
    }
    case 'Raw': {
      let out = '';
      if (sys) out += `System: ${sys}\n\n`;
      for (const h of history) {
        const label = h.role === 'assistant' ? 'Assistant' : 'User';
        out += `${label}: ${h.content.trim()}\n\n`;
      }
      if (!omitTrailingEmptyUser) {
        out += `User: ${userTrimmed}\n\nAssistant:\n`;
      }
      return out;
    }
  }
}

export function stopSequencesForTemplate(templateType: ChatTemplateType): string[] {
  switch (templateType) {
    case 'ChatML':
      return ['<|im_end|>', '<|endoftext|>'];
    case 'Llama3':
      return ['<|eot_id|>', '<|end_of_text|>'];
    case 'Llama2':
    case 'Mistral':
      return ['</s>'];
    case 'Gemma':
      return ['<end_of_turn>'];
    case 'Raw':
      return ['\nUser:'];
  }
}

function formatTaskStateLines(taskState: TaskStateCandidate | undefined): string {
  if (!taskState) return '';
  const parts: string[] = [];
  if (taskState.goal?.trim()) {
    parts.push(`Goal: ${taskState.goal.trim()}`);
  }
  if (taskState.constraints && taskState.constraints.length > 0) {
    parts.push(`Constraints: ${taskState.constraints.join('; ')}`);
  }
  if (taskState.planSteps && taskState.planSteps.length > 0) {
    parts.push('Execution Plan:');
    taskState.planSteps.forEach((step, idx) => {
      const marker =
        step.status === 'done'
          ? '[x]'
          : step.status === 'in_progress'
            ? '[>]'
            : step.status === 'failed'
              ? '[!]'
              : step.status === 'skipped'
                ? '[-]'
                : '[ ]';
      parts.push(`${idx + 1}. ${marker} ${step.title}`);
    });
  }
  return parts.join('\n');
}

/**
 * Static KV-cache-friendly system prefix: ONLY core instructions + pinned rules.
 * Dynamic per-turn sections (`[Active Task State]`, `[Retrieved Memory]`, `[Earlier History Summaries]`)
 * are injected right before the current user turn so LM Studio never invalidates its cached prefix
 * when BM25 retrieves different Vault notes or task state shifts.
 */
function buildStaticSystemText(
  coreInstruction: string,
  pinnedFacts: PinnedFactCandidate[],
): string {
  let systemText = coreInstruction.trim();

  if (pinnedFacts.length > 0) {
    systemText += '\n\n[Pinned Instructions & Facts]';
    for (const fact of pinnedFacts) {
      systemText += `\n- ${fact.title}: ${fact.content}`;
    }
  }

  return systemText;
}

function buildDynamicContextBlock(
  taskState: TaskStateCandidate | undefined,
  memories: MemoryExcerptCandidate[],
  summaries: SummaryExcerptCandidate[],
  useCompactSummaries: boolean,
): string {
  const sections: string[] = [];

  const formattedTask = formatTaskStateLines(taskState);
  if (formattedTask) {
    sections.push(`[Active Task State]\n${formattedTask}`);
  }

  if (memories.length > 0) {
    const lines = ['[Retrieved Memory]'];
    for (const mem of memories) {
      const ref = mem.sourceMessageId ? ` [src:${mem.sourceMessageId.slice(0, 8)}]` : '';
      lines.push(`- ${mem.title}: ${mem.excerpt}${ref}`);
    }
    sections.push(lines.join('\n'));
  }

  if (summaries.length > 0) {
    const lines = ['[Earlier History Summaries]'];
    for (const sum of summaries) {
      const text = useCompactSummaries ? sum.compactText : sum.fullText;
      lines.push(`- (Turns ${sum.sourceTurnRange}) ${text}`);
    }
    sections.push(lines.join('\n'));
  }

  return sections.join('\n\n');
}

function formatTurnForTemplate(turn: ConversationTurnCandidate): {
  role: 'user' | 'assistant';
  content: string;
} {
  if (turn.role === 'tool') {
    return {
      role: 'user',
      content: `[Tool result (${turn.name ?? 'tool'})]: ${turn.content}`,
    };
  }
  if (turn.role === 'assistant' && turn.toolCalls && turn.toolCalls.length > 0) {
    const callsSummary = turn.toolCalls
      .map((tc) => `${tc.function.name}(${tc.function.arguments})`)
      .join('\n');
    const prefix = turn.content.trim() ? `${turn.content.trim()}\n` : '';
    return {
      role: 'assistant',
      content: `${prefix}[Tool call]: ${callsSummary}`,
    };
  }
  return { role: turn.role, content: turn.content };
}

function renderStructuredAndPrompt(
  templateType: ChatTemplateType,
  coreInstruction: string,
  pinnedFacts: PinnedFactCandidate[],
  taskState: TaskStateCandidate | undefined,
  memories: MemoryExcerptCandidate[],
  summaries: SummaryExcerptCandidate[],
  useCompactSummaries: boolean,
  turns: ConversationTurnCandidate[],
  userMessage: string,
  userImageUrls: string[],
  userMetadata: string | undefined,
  includeMetadata: boolean,
): { exactRenderedPrompt: string; structuredMessages: StructuredChatMessage[] } {
  const staticSystemText = buildStaticSystemText(coreInstruction, pinnedFacts);
  const dynamicContextBlock = buildDynamicContextBlock(
    taskState,
    memories,
    summaries,
    useCompactSummaries,
  );

  let finalUserText = userMessage.trim();
  if (!finalUserText && userImageUrls.length > 0) {
    finalUserText = 'Please analyze the attached image(s).';
  }
  if (includeMetadata && userMetadata?.trim()) {
    finalUserText += `\n[Context Metadata: ${userMetadata.trim()}]`;
  }

  const hasTrailingUserContent = finalUserText.length > 0 || userImageUrls.length > 0;
  const isContinuationWithoutNewUser = !hasTrailingUserContent && turns.length > 0;

  // Keep `system` 100% static across BOTH normal user turns AND tool continuation rounds:
  // attach dynamic context right before the active user message so Round 1 -> Round 2 -> Turn N
  // keep an identical KV-cache prefix.
  const systemText = staticSystemText;
  let effectiveTurns = turns;
  if (!isContinuationWithoutNewUser && dynamicContextBlock) {
    finalUserText = finalUserText ? `${dynamicContextBlock}\n\n${finalUserText}` : dynamicContextBlock;
  } else if (isContinuationWithoutNewUser && dynamicContextBlock) {
    let targetUserIdx = -1;
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].role === 'user') {
        targetUserIdx = i;
        break;
      }
    }
    if (targetUserIdx >= 0) {
      effectiveTurns = turns.map((t, idx) =>
        idx === targetUserIdx
          ? {
              ...t,
              content: t.content.trim()
                ? `${dynamicContextBlock}\n\n${t.content.trim()}`
                : dynamicContextBlock,
            }
          : t,
      );
    }
  }
  const templateTurns = effectiveTurns.map(formatTurnForTemplate);
  const lastTemplateTurnIsUser =
    templateTurns.length > 0 && templateTurns[templateTurns.length - 1].role === 'user';
  const exactRenderedPrompt =
    isContinuationWithoutNewUser && lastTemplateTurnIsUser
      ? renderFullChatTemplate(
          templateType,
          systemText,
          templateTurns.slice(0, -1),
          templateTurns[templateTurns.length - 1].content,
        )
      : renderFullChatTemplate(templateType, systemText, templateTurns, finalUserText);

  const structuredMessages: StructuredChatMessage[] = [];
  if (systemText.trim()) {
    structuredMessages.push({ role: 'system', content: systemText });
  }
  for (const t of effectiveTurns) {
    if (t.role === 'tool') {
      structuredMessages.push({
        role: 'tool',
        content: t.content,
        tool_call_id: t.toolCallId,
        ...(t.name ? { name: t.name } : {}),
      });
    } else if (t.role === 'assistant' && t.toolCalls && t.toolCalls.length > 0) {
      structuredMessages.push({
        role: 'assistant',
        content: t.content.trim() ? t.content : null,
        tool_calls: t.toolCalls,
      });
    } else {
      structuredMessages.push({
        role: t.role,
        content: t.content,
        ...(t.role === 'user' && t.imageUrls && t.imageUrls.length > 0
          ? { imageUrls: t.imageUrls }
          : {}),
      });
    }
  }
  if (!isContinuationWithoutNewUser) {
    structuredMessages.push({
      role: 'user',
      content: finalUserText,
      ...(userImageUrls.length > 0 ? { imageUrls: userImageUrls } : {}),
    });
  } else if (
    !structuredMessages.some(
      (m) =>
        m.role === 'user' &&
        typeof m.content === 'string' &&
        m.content.trim().length > 0 &&
        !(m.content.trim().startsWith('<tool_response>') && m.content.trim().endsWith('</tool_response>')),
    )
  ) {
    // Qwen 3 / 3.5 ChatML Jinja templates require at least one user query message before tool turns
    const insertAt = structuredMessages.findIndex((m) => m.role !== 'system');
    const fallbackUserMsg: StructuredChatMessage = { role: 'user', content: 'Continue.' };
    if (insertAt === -1) {
      structuredMessages.push(fallbackUserMsg);
    } else {
      structuredMessages.splice(insertAt, 0, fallbackUserMsg);
    }
  }

  return { exactRenderedPrompt, structuredMessages };
}

/**
 * Budget-First Context Assembly Engine.
 * Enforces deterministic priority packing, 4-stage overflow trimming,
 * zero silent clipping of user message/pinned facts, and accurate segment mapping.
 */
export function didAssembleDropInTurnCandidates(
  result: AssemblyResult,
  inTurnCandidateIds: ReadonlySet<string>,
): boolean {
  if (!result.ok || inTurnCandidateIds.size === 0) return false;
  return result.inspection.excludedCandidates.some(
    (c) => c.kind === 'conversation_turn' && inTurnCandidateIds.has(c.id),
  );
}

export function assembleContext(
  candidates: AssemblyCandidates,
  options: AssemblyOptions,
): AssemblyResult {
  const budgetRes = calculateBudgetPartition(
    options.modelContextLimit,
    options.outputReservePct,
    options.safetyMarginPct,
  );
  if (!budgetRes.ok) {
    return { ok: false, code: 'INVALID_BUDGET', message: budgetRes.error };
  }
  const partition = budgetRes.partition;
  const promptBudget = partition.promptBudget;

  const currentUserImageUrls = (candidates.currentUserImageUrls ?? []).filter((u) =>
    isValidImageDataUrl(u),
  );
  if (!candidates.currentUserMessage.trim() && currentUserImageUrls.length === 0 && !options.allowEmptyUserMessage) {
    return { ok: false, code: 'EMPTY_USER_MESSAGE', message: 'Cannot assemble context for an empty user message.' };
  }

  const coreInstruction =
    candidates.coreInstruction.trim() ||
    'You are LowCon, a private, deterministic assistant running on this device.';
  const pinnedFacts = [...candidates.pinnedFacts];
  const taskState = candidates.taskState;
  const workingMemories = [...candidates.retrievedMemories].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return b.relevanceScore - a.relevanceScore;
  });
  const workingTurns = [...candidates.conversationTurns];
  const workingSummaries = [...candidates.summaries];

  const activeTools = candidates.tools && candidates.tools.length > 0 ? candidates.tools : undefined;
  const toolsTokens = activeTools ? estimateTokensConservative(JSON.stringify(activeTools)) : 0;

  let useCompactSummaries = false;
  let includeMetadata = Boolean(candidates.currentUserMetadata?.trim());
  const excludedCandidates: ExcludedCandidate[] = [];
  let didTrimTurns = false;

  // Apply sticky KV-cache trim watermark from previous turn so the conversation prefix
  // remains byte-for-byte identical across turns instead of shifting by 1 turn every send.
  const watermarkId = options.stickyTrimBeforeTurnId;
  if (watermarkId) {
    const watermarkIdx = workingTurns.findIndex((t) => t.id === watermarkId);
    if (watermarkIdx > 0) {
      const kept: ConversationTurnCandidate[] = [];
      for (let i = 0; i < workingTurns.length; i++) {
        const turn = workingTurns[i];
        if (i < watermarkIdx && !turn.isPinned) {
          didTrimTurns = true;
          const preview =
            turn.content || turn.toolCalls?.map((c) => c.function.name).join(', ') || 'tool';
          excludedCandidates.push({
            id: turn.id,
            kind: 'conversation_turn',
            label: `Turn (${turn.role}): ${safeTruncateChars(preview, 28)}`,
            estimatedTokens:
              estimateTokensConservative(formatTurnForTemplate(turn).content) +
              estimateImageTokensConservative(turn.imageUrls?.length ?? 0),
            reason: `Trimmed via sticky cache watermark (kept prefix frozen to avoid full re-prefill).`,
          });
        } else {
          kept.push(turn);
        }
      }
      workingTurns.length = 0;
      workingTurns.push(...kept);
    }
  }

  const calcRenderedTokens = (
    promptText: string,
    turns: ConversationTurnCandidate[],
  ): number => {
    const historyImgs = turns.reduce((sum, t) => sum + (t.imageUrls?.length ?? 0), 0);
    return (
      estimateTokensConservative(promptText) +
      toolsTokens +
      estimateImageTokensConservative(historyImgs + currentUserImageUrls.length)
    );
  };

  let rendered = renderStructuredAndPrompt(
    options.templateType,
    coreInstruction,
    pinnedFacts,
    taskState,
    workingMemories,
    workingSummaries,
    useCompactSummaries,
    workingTurns,
    candidates.currentUserMessage,
    currentUserImageUrls,
    candidates.currentUserMetadata,
    includeMetadata,
  );
  let currentTokens = calcRenderedTokens(rendered.exactRenderedPrompt, workingTurns);

  // Stage 1: Drop lowest-ranked unpinned retrieved memory notes
  while (currentTokens > promptBudget) {
    let removeIdx = -1;
    for (let i = workingMemories.length - 1; i >= 0; i--) {
      if (!workingMemories[i].isPinned) {
        removeIdx = i;
        break;
      }
    }
    if (removeIdx === -1) break;

    const [removed] = workingMemories.splice(removeIdx, 1);
    excludedCandidates.push({
      id: removed.id,
      kind: 'retrieved_memory',
      label: `Memory Note: ${removed.title}`,
      estimatedTokens: estimateTokensConservative(`${removed.title}: ${removed.excerpt}`),
      reason: `Trimmed during Stage 1 overflow pass: unpinned memory note (score ${removed.relevanceScore.toFixed(2)}) excluded to fit ${promptBudget} token prompt budget.`,
    });

    rendered = renderStructuredAndPrompt(
      options.templateType,
      coreInstruction,
      pinnedFacts,
      taskState,
      workingMemories,
      workingSummaries,
      useCompactSummaries,
      workingTurns,
      candidates.currentUserMessage,
      currentUserImageUrls,
      candidates.currentUserMetadata,
      includeMetadata,
    );
    currentTokens = calcRenderedTokens(rendered.exactRenderedPrompt, workingTurns);
  }

  // Stage 2: Compact then drop unpinned summaries
  if (currentTokens > promptBudget && workingSummaries.length > 0 && !useCompactSummaries) {
    useCompactSummaries = true;
    rendered = renderStructuredAndPrompt(
      options.templateType,
      coreInstruction,
      pinnedFacts,
      taskState,
      workingMemories,
      workingSummaries,
      useCompactSummaries,
      workingTurns,
      candidates.currentUserMessage,
      currentUserImageUrls,
      candidates.currentUserMetadata,
      includeMetadata,
    );
    currentTokens = calcRenderedTokens(rendered.exactRenderedPrompt, workingTurns);
  }

  while (currentTokens > promptBudget) {
    let removeIdx = -1;
    for (let i = workingSummaries.length - 1; i >= 0; i--) {
      if (!workingSummaries[i].isPinned) {
        removeIdx = i;
        break;
      }
    }
    if (removeIdx === -1) break;

    const [removed] = workingSummaries.splice(removeIdx, 1);
    excludedCandidates.push({
      id: removed.id,
      kind: 'summary',
      label: `Summary (Turns ${removed.sourceTurnRange})`,
      estimatedTokens: estimateTokensConservative(removed.compactText),
      reason: `Trimmed during Stage 2 overflow pass: unpinned summary removed to fit ${promptBudget} token budget.`,
    });

    rendered = renderStructuredAndPrompt(
      options.templateType,
      coreInstruction,
      pinnedFacts,
      taskState,
      workingMemories,
      workingSummaries,
      useCompactSummaries,
      workingTurns,
      candidates.currentUserMessage,
      currentUserImageUrls,
      candidates.currentUserMetadata,
      includeMetadata,
    );
    currentTokens = calcRenderedTokens(rendered.exactRenderedPrompt, workingTurns);
  }

  // Stage 3: Hysteresis chunk trimming (keeps KV-cache prefix frozen for many turns!).
  // Once overflow triggers (`currentTokens > promptBudget`), trim a chunk down to
  // `lowWaterBudget` (~72% of promptBudget) instead of dropping 1 turn every message.
  const clampedTargetRatio =
    typeof options.trimToTargetRatio === 'number' && Number.isFinite(options.trimToTargetRatio)
      ? Math.max(0.4, Math.min(0.95, options.trimToTargetRatio))
      : 0.72;
  const lowWaterBudget = Math.floor(promptBudget * clampedTargetRatio);
  const trimTargetBudget = currentTokens > promptBudget ? lowWaterBudget : promptBudget;
  let stage3Triggered = false;

  while (currentTokens > (stage3Triggered ? trimTargetBudget : promptBudget)) {
    const unpinnedCount = workingTurns.filter((t) => !t.isPinned).length;
    // Once under promptBudget, always keep at least the newest 2 unpinned turns
    if (stage3Triggered && currentTokens <= promptBudget && unpinnedCount <= 2) {
      break;
    }
    stage3Triggered = true;
    const removeIdx = workingTurns.findIndex((t) => !t.isPinned);
    if (removeIdx === -1) break;
    didTrimTurns = true;

    let removeCount = 1;
    const candidate = workingTurns[removeIdx];
    if (candidate.role === 'assistant' && candidate.toolCalls && candidate.toolCalls.length > 0) {
      while (
        removeIdx + removeCount < workingTurns.length &&
        workingTurns[removeIdx + removeCount].role === 'tool' &&
        !workingTurns[removeIdx + removeCount].isPinned
      ) {
        removeCount += 1;
      }
    }

    const removedGroup = workingTurns.splice(removeIdx, removeCount);
    // Never leave orphaned leading `role: 'tool'` turns without a preceding assistant tool_calls turn
    while (workingTurns.length > 0 && workingTurns[0].role === 'tool' && !workingTurns[0].isPinned) {
      removedGroup.push(workingTurns.shift()!);
    }
    // If removing the oldest plain user turn exposed an orphaned leading plain assistant reply
    // (and another turn or current user message remains), drop that paired reply too so
    // role-alternating templates (Llama2/Mistral/Gemma) never begin with an assistant turn.
    if (
      removeIdx === 0 &&
      candidate.role === 'user' &&
      workingTurns.length > 0 &&
      workingTurns[0].role === 'assistant' &&
      !workingTurns[0].isPinned &&
      !(workingTurns[0].toolCalls && workingTurns[0].toolCalls.length > 0) &&
      (workingTurns.length > 1 ||
        candidates.currentUserMessage.trim().length > 0 ||
        currentUserImageUrls.length > 0)
    ) {
      removedGroup.push(workingTurns.shift()!);
    }

    for (const removed of removedGroup) {
      const removedPreview =
        removed.content || removed.toolCalls?.map((c) => c.function.name).join(', ') || 'tool';
      excludedCandidates.push({
        id: removed.id,
        kind: 'conversation_turn',
        label: `Turn (${removed.role}): ${safeTruncateChars(removedPreview, 28)}`,
        estimatedTokens:
          estimateTokensConservative(formatTurnForTemplate(removed).content) +
          estimateImageTokensConservative(removed.imageUrls?.length ?? 0),
        reason: `Trimmed during Stage 3 overflow pass: oldest unpinned turn removed to preserve newer turns within ${promptBudget} token budget.`,
      });
    }

    rendered = renderStructuredAndPrompt(
      options.templateType,
      coreInstruction,
      pinnedFacts,
      taskState,
      workingMemories,
      workingSummaries,
      useCompactSummaries,
      workingTurns,
      candidates.currentUserMessage,
      currentUserImageUrls,
      candidates.currentUserMetadata,
      includeMetadata,
    );
    currentTokens = calcRenderedTokens(rendered.exactRenderedPrompt, workingTurns);
  }

  // Stage 4: Strip optional metadata
  if (currentTokens > promptBudget && includeMetadata) {
    includeMetadata = false;
    excludedCandidates.push({
      id: 'metadata',
      kind: 'metadata',
      label: 'Attached Context Metadata',
      estimatedTokens: estimateTokensConservative(candidates.currentUserMetadata ?? ''),
      reason: 'Trimmed during Stage 4 overflow pass: optional metadata stripped to fit prompt budget.',
    });

    rendered = renderStructuredAndPrompt(
      options.templateType,
      coreInstruction,
      pinnedFacts,
      taskState,
      workingMemories,
      workingSummaries,
      useCompactSummaries,
      workingTurns,
      candidates.currentUserMessage,
      currentUserImageUrls,
      candidates.currentUserMetadata,
      includeMetadata,
    );
    currentTokens = calcRenderedTokens(rendered.exactRenderedPrompt, workingTurns);
  }

  const exceedsMandatoryBudget = currentTokens > promptBudget;
  const coreTokForError = estimateTokensConservative(coreInstruction) + toolsTokens;
  const userTokForError =
    estimateTokensConservative(candidates.currentUserMessage) +
    estimateImageTokensConservative(currentUserImageUrls.length);
  const pinnedTokForError = pinnedFacts.reduce(
    (sum, f) => sum + estimateTokensConservative(`${f.title}: ${f.content}`),
    0,
  );

  // Section breakdown using explicit segmentKey (fixes section-name mismatch bug)
  const sections: SectionTokenBreakdown[] = [];
  const includedItems: IncludedItem[] = [];

  const coreBaseTokens = estimateTokensConservative(coreInstruction);
  const coreTokens = coreBaseTokens + toolsTokens;
  sections.push({
    segmentKey: 'core',
    name: 'Core instructions',
    tokens: coreTokens,
    description: activeTools ? 'Always included + tool schema' : 'Always included, compact',
  });
  includedItems.push({
    id: 'core_instruction',
    kind: 'core_instruction',
    label: 'Core system prompt',
    tokens: coreBaseTokens,
  });
  if (activeTools) {
    includedItems.push({
      id: 'tool_definitions',
      kind: 'core_instruction',
      label: `Tool schemas (${activeTools.map((t) => t.function.name).join(', ')})`,
      tokens: toolsTokens,
    });
  }

  // Pinned rules + active task state -> 'task' segment
  let pinnedAndTaskTokens = 0;
  let pinnedAndTaskParts = 0;
  if (pinnedFacts.length > 0) {
    const pinnedBlock = pinnedFacts.map((f) => `${f.title}: ${f.content}`).join('\n');
    pinnedAndTaskTokens += estimateTokensConservative(pinnedBlock);
    pinnedAndTaskParts += pinnedFacts.length;
    for (const f of pinnedFacts) {
      includedItems.push({
        id: f.id,
        kind: 'pinned_fact',
        label: f.title,
        tokens: estimateTokensConservative(`${f.title}: ${f.content}`),
        sourceRef: f.sourceReference,
      });
    }
  }
  const formattedTaskState = formatTaskStateLines(taskState);
  if (formattedTaskState) {
    const tTok = estimateTokensConservative(formattedTaskState);
    pinnedAndTaskTokens += tTok;
    pinnedAndTaskParts += 1;
    includedItems.push({
      id: 'task_state',
      kind: 'task_state',
      label: taskState?.goal?.trim()
        ? `Task goal: ${safeTruncateChars(taskState.goal, 40)}`
        : `Execution plan (${taskState?.planSteps?.length ?? 0} steps)`,
      tokens: tTok,
    });
  }
  if (pinnedAndTaskTokens > 0) {
    sections.push({
      segmentKey: 'task',
      name: 'Pinned rules & task state',
      tokens: pinnedAndTaskTokens,
      description: `${pinnedAndTaskParts} pinned rule${pinnedAndTaskParts === 1 ? '' : 's'} / task constraints`,
    });
  }

  // Retrieved memory notes & approved summaries -> 'mem' segment
  const memTokens =
    workingMemories.length > 0
      ? estimateTokensConservative(workingMemories.map((m) => `${m.title}: ${m.excerpt}`).join('\n'))
      : 0;
  const summaryTokens =
    workingSummaries.length > 0
      ? estimateTokensConservative(
          workingSummaries
            .map((s) => `(Turns ${s.sourceTurnRange}) ${useCompactSummaries ? s.compactText : s.fullText}`)
            .join('\n'),
        )
      : 0;

  if (workingMemories.length > 0 || workingSummaries.length > 0) {
    const descParts: string[] = [];
    if (workingMemories.length > 0) {
      descParts.push(
        `${workingMemories.length} source-linked local note${workingMemories.length === 1 ? '' : 's'}`,
      );
    }
    if (workingSummaries.length > 0) {
      descParts.push(
        `${workingSummaries.length} ${useCompactSummaries ? 'compact ' : ''}summar${workingSummaries.length === 1 ? 'y' : 'ies'}`,
      );
    }

    const sectionName =
      workingSummaries.length > 0 && workingMemories.length === 0
        ? `History summaries (${workingSummaries.length})`
        : workingSummaries.length > 0
          ? `Memory & summaries (${workingMemories.length + workingSummaries.length})`
          : `Retrieved memory (${workingMemories.length})`;

    sections.push({
      segmentKey: 'mem',
      name: sectionName,
      tokens: memTokens + summaryTokens,
      description: descParts.join(' · '),
    });

    for (const m of workingMemories) {
      includedItems.push({
        id: m.id,
        kind: 'retrieved_memory',
        label: m.title,
        tokens: estimateTokensConservative(`${m.title}: ${m.excerpt}`),
        sourceRef: m.sourceMessageId,
      });
    }
    for (const s of workingSummaries) {
      const text = useCompactSummaries ? s.compactText : s.fullText;
      includedItems.push({
        id: s.id,
        kind: 'summary',
        label: `Summary (Turns ${s.sourceTurnRange})${useCompactSummaries ? ' [compact]' : ''}`,
        tokens: estimateTokensConservative(`(Turns ${s.sourceTurnRange}) ${text}`),
        sourceRef: s.sourceTurnRange,
      });
    }
  }

  // Conversation turns + current user message -> 'recent' segment
  const turnsBlock = workingTurns.map((t) => formatTurnForTemplate(t).content).join('\n');
  const turnsImgTokens = estimateImageTokensConservative(
    workingTurns.reduce((sum, t) => sum + (t.imageUrls?.length ?? 0), 0),
  );
  const turnsTokens =
    (workingTurns.length > 0 ? estimateTokensConservative(turnsBlock) : 0) + turnsImgTokens;
  const hasCurrentUserMsg =
    candidates.currentUserMessage.trim().length > 0 || currentUserImageUrls.length > 0;
  const currentImgTokens = estimateImageTokensConservative(currentUserImageUrls.length);
  const effectiveCurrentUserText = (() => {
    let txt = candidates.currentUserMessage.trim();
    if (!txt && currentUserImageUrls.length > 0) {
      txt = 'Please analyze the attached image(s).';
    }
    if (includeMetadata && candidates.currentUserMetadata?.trim()) {
      txt += `\n[Context Metadata: ${candidates.currentUserMetadata.trim()}]`;
    }
    return txt;
  })();
  const userTokens =
    (effectiveCurrentUserText.length > 0
      ? estimateTokensConservative(effectiveCurrentUserText)
      : 0) + currentImgTokens;
  const recentTotal = turnsTokens + userTokens;
  sections.push({
    segmentKey: 'recent',
    name: 'Recent turns & prompt',
    tokens: recentTotal,
    description: hasCurrentUserMsg
      ? `${workingTurns.length} prior turn${workingTurns.length === 1 ? '' : 's'} + current message`
      : `${workingTurns.length} conversation turn${workingTurns.length === 1 ? '' : 's'} in context`,
  });
  for (const t of workingTurns) {
    const formatted = formatTurnForTemplate(t);
    const imgCount = t.imageUrls?.length ?? 0;
    includedItems.push({
      id: t.id,
      kind: 'conversation_turn',
      label: `Turn (${t.role}): ${safeTruncateChars(formatted.content, 36)}${imgCount > 0 ? ` [+${imgCount} img]` : ''}`,
      tokens: estimateTokensConservative(formatted.content) + estimateImageTokensConservative(imgCount),
    });
  }
  if (hasCurrentUserMsg) {
    includedItems.push({
      id: 'current_user_message',
      kind: 'current_user_message',
      label:
        currentUserImageUrls.length > 0
          ? `Current user message + ${currentUserImageUrls.length} image(s) (unclipped)`
          : 'Current user message (unclipped)',
      tokens: userTokens,
    });
  }

  // Reconcile per-section rounding so sum(sections) === currentTokens === getPackedTokens(budget)
  let contentSum = sections.reduce((sum, s) => sum + s.tokens, 0);
  if (contentSum > currentTokens) {
    let excess = contentSum - currentTokens;
    // Trim 1 token at a time from the largest sections (never dropping non-empty sections below 1)
    while (excess > 0) {
      let largestIdx = -1;
      let largestTokens = 1;
      for (let i = 0; i < sections.length; i++) {
        if (sections[i].tokens > largestTokens) {
          largestTokens = sections[i].tokens;
          largestIdx = i;
        }
      }
      if (largestIdx === -1) break;
      sections[largestIdx].tokens -= 1;
      excess -= 1;
    }
    contentSum = sections.reduce((sum, s) => sum + s.tokens, 0);
  }

  // Template syntax overhead -> 'tpl' segment
  const templateOverhead = Math.max(0, currentTokens - contentSum);
  sections.push({
    segmentKey: 'tpl',
    name: 'Chat template',
    tokens: templateOverhead,
    description: `${options.templateType} framing tokens`,
  });

  const packedTotal = sections.reduce((sum, s) => sum + s.tokens, 0);
  const remainingCapacity = Math.max(0, promptBudget - packedTotal);
  const includedMemoryIds = [
    ...pinnedFacts.map((f) => f.id),
    ...workingMemories.map((m) => m.id),
    ...workingSummaries.map((s) => s.id),
  ];

  const nextTrimBeforeTurnId = didTrimTurns
    ? workingTurns.find((t) => !t.isPinned)?.id
    : options.stickyTrimBeforeTurnId;

  const inspection: PromptInspection = {
    exactRenderedPrompt: rendered.exactRenderedPrompt,
    structuredMessages: rendered.structuredMessages,
    ...(activeTools ? { tools: activeTools } : {}),
    totalTokens: packedTotal,
    isExactCount: false,
    tokenizerName: 'Conservative Token Estimator (heuristic + 15% cushion)',
    templateType: options.templateType,
    budgetPartition: partition,
    remainingCapacity,
    sections,
    includedItems,
    excludedCandidates,
    includedMemoryIds,
    ...(nextTrimBeforeTurnId ? { nextTrimBeforeTurnId } : {}),
  };

  // Stage 5: Mandatory Content Verification (NEVER silently clip, while exposing true overflow breakdown for preview)
  if (exceedsMandatoryBudget) {
    return {
      ok: false,
      code: 'MANDATORY_EXCEEDS_BUDGET',
      message: `Mandatory content requires ${currentTokens} tokens (User message: ${userTokForError}, Core: ${coreTokForError}, Pinned rules: ${pinnedTokForError}), exceeding the ${promptBudget}-token prompt budget (Model limit: ${partition.modelLimit}, Output reserve: ${partition.outputReserve}, Safety margin: ${partition.safetyMargin}). Shorten your message, unpin notes, or increase the context limit in Settings.`,
      overflowInspection: inspection,
    };
  }

  return {
    ok: true,
    inspection,
  };
}

const SEGMENT_COLORS: Record<ContextSegmentKey, string> = {
  core: THEME_COLORS.ink,
  task: THEME_COLORS.blue,
  mem: THEME_COLORS.blue2,
  recent: THEME_COLORS.hl,
  tpl: THEME_COLORS.grey,
  free: THEME_COLORS.segFree,
  out: THEME_COLORS.hold,
  safe: THEME_COLORS.hold,
};

/**
 * Converts a PromptInspection directly into UI TurnContextBudget segments
 * using explicit `segmentKey` mapping (zero fragile string matching).
 */
export function buildTurnContextBudget(inspection: PromptInspection): TurnContextBudget {
  const segments: ContextSegment[] = inspection.sections.map((s) => ({
    key: s.segmentKey,
    name: s.name,
    description: s.description,
    tokens: s.tokens,
    color: SEGMENT_COLORS[s.segmentKey],
    isHeld: false,
    isFree: false,
  }));

  segments.push({
    key: 'free',
    name: 'Free',
    description: 'Room for more history or memory',
    tokens: inspection.remainingCapacity,
    color: SEGMENT_COLORS.free,
    isHeld: false,
    isFree: true,
  });

  segments.push({
    key: 'out',
    name: 'Reply space',
    description: 'Reserved for assistant output',
    tokens: inspection.budgetPartition.outputReserve,
    color: SEGMENT_COLORS.out,
    isHeld: true,
    isFree: false,
  });

  segments.push({
    key: 'safe',
    name: 'Safety margin',
    description: 'Buffer against context overflow',
    tokens: inspection.budgetPartition.safetyMargin,
    color: SEGMENT_COLORS.safe,
    isHeld: true,
    isFree: false,
  });

  return {
    totalLimit: inspection.budgetPartition.modelLimit,
    segments,
  };
}

export function getPackedTokens(budget: TurnContextBudget): number {
  return budget.segments
    .filter((s) => !s.isFree && !s.isHeld)
    .reduce((sum, s) => sum + s.tokens, 0);
}

export function getFreeTokens(budget: TurnContextBudget): number {
  return budget.segments.find((s) => s.key === 'free')?.tokens ?? 0;
}

export function getHeldTokens(budget: TurnContextBudget): number {
  return budget.segments
    .filter((s) => s.isHeld)
    .reduce((sum, s) => sum + s.tokens, 0);
}

export function getPromptBudgetTokens(budget: TurnContextBudget): number {
  return Math.max(0, budget.totalLimit - getHeldTokens(budget));
}

export function getOverflowTokens(budget: TurnContextBudget): number {
  const promptBudget = getPromptBudgetTokens(budget);
  const packed = getPackedTokens(budget);
  return Math.max(0, packed - promptBudget);
}

export function getPackedPercentage(budget: TurnContextBudget): number {
  if (budget.totalLimit <= 0) return 0;
  return (getPackedTokens(budget) / budget.totalLimit) * 100;
}
