import type { ToolDefinition } from './types';

export type ModelSizeTier = 'tiny' | 'small' | 'medium' | 'large' | 'unknown';
export type ContextWindowTier = 'micro' | 'compact' | 'standard' | 'large' | 'xlarge';
export type AgentPromptStyle = 'micro' | 'compact' | 'full';

export interface AgentExecutionProfile {
  sizeTier: ModelSizeTier;
  contextTier: ContextWindowTier;
  estimatedParamsB: number | null;
  effectiveContextLimit: number;
  promptBudget: number;
  maxToolRounds: number;
  toolTemperature: number;
  maxReadLines: number;
  maxListEntries: number;
  maxSearchMatches: number;
  maxCheckOutputChars: number;
  maxToolResultChars: number;
  maxMcpTools: number;
  includeUpdatePlan: boolean;
  includeSearchTool: boolean;
  includeRunCheck: boolean;
  useCompactToolSchemas: boolean;
  promptStyle: AgentPromptStyle;
  keepRecentToolGroups: number;
  label: string;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/**
 * Infers an approximate model parameter count (in billions) from model IDs,
 * profile names, GGUF file size, or RAM footprint.
 * Handles formats like: `qwen2.5-coder-0.5b`, `gemma-4-e2b`, `llama-3.2-3b`,
 * `qwen3-30b-a3b`, `mixtral-8x7b`, `smollm2-360m`, `deepseek-r1-distill-qwen-14b`,
 * `llama-3.3-70b-instruct`.
 */
export function parseModelParameterCountBillions(params: {
  modelId?: string;
  profileName?: string;
  fileSizeBytes?: number;
  ramFootprintMb?: number;
}): number | null {
  const sources = [params.modelId, params.profileName].filter(
    (s): s is string => typeof s === 'string' && s.trim().length > 0,
  );

  for (const raw of sources) {
    const text = raw.toLowerCase();

    // MoE pattern e.g. 8x7b -> effective capacity closer to ~32-45B, use total*0.65
    const moeMatch = /(?:^|[^a-z0-9])(\d+)x(\d+(?:\.\d+)?)b(?:$|[^a-z0-9])/i.exec(text);
    if (moeMatch) {
      const experts = Number(moeMatch[1]);
      const perExpert = Number(moeMatch[2]);
      if (Number.isFinite(experts) && Number.isFinite(perExpert) && experts > 1 && perExpert > 0) {
        return Number((experts * perExpert * 0.65).toFixed(1));
      }
    }

    // Gemma effective-parameter style e.g. e2b, e4b
    const eSizeMatch = /(?:^|[^a-z0-9])e(\d+(?:\.\d+)?)b(?:$|[^a-z0-9])/i.exec(text);
    if (eSizeMatch) {
      const val = Number(eSizeMatch[1]);
      if (Number.isFinite(val) && val > 0 && val <= 1000) return val;
    }

    // Standard billion-parameter token e.g. 0.5b, 1.5b, 7b, 14b, 32b, 70b
    const bMatches = [...text.matchAll(/(?:^|[^a-z0-9])(\d+(?:\.\d+)?)b(?:$|[^a-z0-9])/gi)];
    if (bMatches.length > 0) {
      // Pick the largest plausible parameter token (e.g., 30b in 30b-a3b, avoiding version numbers)
      const vals = bMatches
        .map((m) => Number(m[1]))
        .filter((v) => Number.isFinite(v) && v >= 0.1 && v <= 1000);
      if (vals.length > 0) {
        return Math.max(...vals);
      }
    }

    // Million-parameter token e.g. 135m, 360m, 500m
    const mMatch = /(?:^|[^a-z0-9])(\d+(?:\.\d+)?)m(?:$|[^a-z0-9])/i.exec(text);
    if (mMatch) {
      const val = Number(mMatch[1]);
      if (Number.isFinite(val) && val >= 50 && val <= 999) {
        return Number((val / 1000).toFixed(2));
      }
    }
  }

  // Fallback heuristic from GGUF file size (assuming ~Q4_K_M ~0.65 bytes/param)
  if (typeof params.fileSizeBytes === 'number' && params.fileSizeBytes > 50 * 1024 * 1024) {
    const gb = params.fileSizeBytes / (1024 * 1024 * 1024);
    if (gb < 1.2) return 1.5;
    if (gb < 2.6) return 3;
    if (gb < 6.5) return 7;
    if (gb < 12) return 14;
    if (gb < 24) return 32;
    return 70;
  }

  if (typeof params.ramFootprintMb === 'number' && params.ramFootprintMb > 256) {
    const gb = params.ramFootprintMb / 1024;
    if (gb < 2) return 1.5;
    if (gb < 4.5) return 3;
    if (gb < 9) return 7;
    if (gb < 18) return 14;
    if (gb < 34) return 32;
    return 70;
  }

  return null;
}

export function classifyModelSizeTier(paramBillions: number | null): ModelSizeTier {
  if (paramBillions === null || !Number.isFinite(paramBillions) || paramBillions <= 0) {
    return 'unknown';
  }
  if (paramBillions <= 3.5) return 'tiny';
  if (paramBillions <= 9.5) return 'small';
  if (paramBillions <= 34) return 'medium';
  return 'large';
}

export function classifyContextTier(effectiveContextLimit: number): ContextWindowTier {
  const limit = Math.max(256, Math.floor(effectiveContextLimit || 4096));
  if (limit < 2048) return 'micro';
  if (limit < 4096) return 'compact';
  if (limit < 16384) return 'standard';
  if (limit < 65536) return 'large';
  return 'xlarge';
}

/**
 * Resolves a deterministic Agent execution profile tuned to BOTH the model's
 * effective context window and estimated parameter size.
 */
export function resolveAgentExecutionProfile(params: {
  effectiveContextLimit: number;
  promptBudget?: number;
  modelId?: string;
  profileName?: string;
  fileSizeBytes?: number;
  ramFootprintMb?: number;
}): AgentExecutionProfile {
  const effectiveContextLimit = Math.max(512, Math.floor(params.effectiveContextLimit || 4096));
  const promptBudget =
    typeof params.promptBudget === 'number' && params.promptBudget > 0
      ? Math.floor(params.promptBudget)
      : Math.floor(effectiveContextLimit * 0.7);

  const estimatedParamsB = parseModelParameterCountBillions(params);
  const sizeTier = classifyModelSizeTier(estimatedParamsB);
  const contextTier = classifyContextTier(effectiveContextLimit);

  let maxToolRounds: number;
  let maxReadLines: number;
  let maxListEntries: number;
  let maxSearchMatches: number;
  let maxCheckOutputChars: number;
  let maxMcpTools: number;
  let promptStyle: AgentPromptStyle;
  let keepRecentToolGroups: number;

  switch (contextTier) {
    case 'micro':
      maxToolRounds = 4;
      maxReadLines = 35;
      maxListEntries = 40;
      maxSearchMatches = 12;
      maxCheckOutputChars = 900;
      maxMcpTools = 0;
      promptStyle = 'micro';
      keepRecentToolGroups = 1;
      break;
    case 'compact':
      maxToolRounds = 6;
      maxReadLines = 60;
      maxListEntries = 80;
      maxSearchMatches = 20;
      maxCheckOutputChars = 1600;
      maxMcpTools = 2;
      promptStyle = 'compact';
      keepRecentToolGroups = 1;
      break;
    case 'standard':
      maxToolRounds = sizeTier === 'tiny' ? 8 : 10;
      maxReadLines = 120;
      maxListEntries = 180;
      maxSearchMatches = 40;
      maxCheckOutputChars = 3600;
      maxMcpTools = 8;
      promptStyle = sizeTier === 'large' ? 'full' : 'compact';
      keepRecentToolGroups = 3;
      break;
    case 'large':
      maxToolRounds = sizeTier === 'tiny' ? 10 : sizeTier === 'small' ? 12 : 14;
      maxReadLines = 200;
      maxListEntries = 300;
      maxSearchMatches = 75;
      maxCheckOutputChars = 6000;
      maxMcpTools = 16;
      promptStyle = 'full';
      keepRecentToolGroups = 5;
      break;
    case 'xlarge':
      maxToolRounds = sizeTier === 'tiny' ? 12 : sizeTier === 'small' ? 16 : 20;
      maxReadLines = 300;
      maxListEntries = 500;
      maxSearchMatches = 100;
      maxCheckOutputChars = 10000;
      maxMcpTools = 24;
      promptStyle = 'full';
      keepRecentToolGroups = 6;
      break;
  }

  const toolTemperature =
    sizeTier === 'tiny'
      ? 0.15
      : sizeTier === 'small'
        ? 0.2
        : sizeTier === 'large'
          ? 0.3
          : 0.25;

  // Hard per-tool-result character ceiling scaled to prompt budget (~1.1 chars per prompt token, bounded)
  const maxToolResultChars = clamp(Math.floor(promptBudget * 1.15), 900, 18000);
  const includeUpdatePlan = effectiveContextLimit >= 3072;
  const includeSearchTool = effectiveContextLimit >= 1536;
  const includeRunCheck = effectiveContextLimit >= 1536;
  const useCompactToolSchemas =
    effectiveContextLimit <= 32768 || sizeTier === 'tiny' || sizeTier === 'small';

  const sizeLabel =
    estimatedParamsB !== null
      ? `${estimatedParamsB}B`
      : sizeTier === 'unknown'
        ? 'Auto'
        : sizeTier.charAt(0).toUpperCase() + sizeTier.slice(1);
  const ctxLabel =
    effectiveContextLimit >= 1024
      ? `${Math.round(effectiveContextLimit / 1024)}K`
      : `${effectiveContextLimit}`;

  return {
    sizeTier,
    contextTier,
    estimatedParamsB,
    effectiveContextLimit,
    promptBudget,
    maxToolRounds,
    toolTemperature,
    maxReadLines,
    maxListEntries,
    maxSearchMatches,
    maxCheckOutputChars,
    maxToolResultChars,
    maxMcpTools,
    includeUpdatePlan,
    includeSearchTool,
    includeRunCheck,
    useCompactToolSchemas,
    promptStyle,
    keepRecentToolGroups,
    label: `${sizeLabel} · ${ctxLabel}`,
  };
}

/**
 * Builds an accurate, budget-aware core system prompt for Agent mode that
 * matches the actual tools registered (scoped local project folder vs sandbox).
 */
export function buildAgentCoreSystemInstruction(params: {
  hasScopedFolder: boolean;
  promptStyle: AgentPromptStyle;
  hasEditProjectFile: boolean;
  hasRunCheck: boolean;
  hasUpdatePlan: boolean;
  hasSwarm?: boolean;
  sizeTier?: ModelSizeTier;
}): string {
  const { hasScopedFolder, promptStyle, hasEditProjectFile, hasRunCheck, hasUpdatePlan, hasSwarm } =
    params;

  if (promptStyle === 'micro') {
    if (hasScopedFolder) {
      return `You are LowCon Coding Agent. Inspect files before editing (${hasEditProjectFile ? 'use edit_project_file for targeted changes or write_project_file for new files' : 'use write_project_file'}). Never invent file contents. Answer concisely.`;
    }
    return `You are LowCon Coding Agent (sandbox mode). Use create_file or edit_file for session code files${hasRunCheck ? ' and run_check to test' : ''}. Answer concisely.`;
  }

  if (promptStyle === 'compact') {
    if (hasScopedFolder) {
      return `LowCon Coding Agent inside a local project folder.
- Inspect with list_files, file_outline (large files first), search_in_files, read_file_lines.
- ${hasEditProjectFile ? 'edit_project_file for patches; write_project_file for new files.' : 'write_project_file to create/update files.'}
- ${hasUpdatePlan ? 'update_plan for multi-step work (in order, mark each done).' : 'Work step by step.'}${hasRunCheck ? ' run_check for finite checks (no watch/servers).' : ''}
- Never fabricate paths, lines, or results.`;
    }
    return `You are LowCon Coding Agent in sandbox mode (no local disk folder is open yet).
- Create or modify files using create_file and edit_file; inspect existing workspace files with list_workspace_files / read_workspace_file.
- ${hasUpdatePlan ? 'Use update_plan for multi-step work (in order, mark each done).' : 'Work step by step.'}${hasRunCheck ? ' Use run_check to test session files.' : ''}
- Never claim to read or write disk paths outside your available tools.`;
  }

  if (hasScopedFolder) {
    return `You are LowCon Coding Agent operating inside a user-scoped local project folder.
- Inspect before editing: use \`list_files\`, \`file_outline\` (for large files to jump straight to target line numbers), \`search_in_files\`, and \`read_file_lines\`.
- ${hasUpdatePlan ? 'For multi-step tasks, call `update_plan` first with 3-6 short imperative steps, execute every step automatically in order without pausing to ask the user to continue between steps, and update statuses as each step finishes (never skip unfinished steps).' : 'Break multi-step tasks into clear sequential steps and complete them continuously.'}
- ${hasEditProjectFile ? 'Prefer `edit_project_file` for surgical edits (`old_text`/`new_text`, `edits`, or `start_line`/`end_line`); use `write_project_file` for new files or full rewrites.' : 'Use `write_project_file` to create or update files.'}
- ${hasRunCheck ? 'Verify edits with finite one-shot `run_check` commands (never blocking dev servers or `--watch`; for web APIs prefer `pytest`, `app.test_client()`, or a short script that exits).' : 'Double-check your edits before wrapping up.'}${hasSwarm ? '\n- Do NOT call `swarm` for ordinary questions, quick lookups, or 1–2 file edits—do those directly. ONLY use `swarm` when explicitly requested or when a large task obviously breaks into 3+ independent bulk subtasks; when calling `swarm`, briefly state what you are delegating in 1–2 lines first.' : ''}
- Cite exact relative paths/lines, never fabricate unseen content or command output, and keep final summaries concise.`;
  }

  return `You are LowCon Coding Agent running in session sandbox mode (no local project folder is currently open).
- Use \`create_file\` to author new code/text files and \`edit_file\` for targeted changes to session or workspace files.
- Inspect persistent files with \`list_workspace_files\` and \`read_workspace_file\`, or uploaded files with \`read_attached_chunk\`.
- ${hasUpdatePlan ? 'For multi-step tasks, call `update_plan` first with 3-6 short imperative steps, execute every step automatically in order without pausing to ask the user to continue between steps, and mark each step done as you progress (never skip unfinished steps).' : 'Work cleanly step by step.'}
- ${hasRunCheck ? 'Use `run_check` to compile or test your session files (the user approves each command before execution).' : ''}
- Never claim to inspect or modify a local disk folder unless the user opens one in the Explorer sidebar.`;
}

/**
 * Truncates an individual JSON tool output cleanly to fit within `maxChars`
 * while preserving valid JSON and essential status/path/error metadata.
 */
export function compactToolResultForPrompt(
  toolName: string,
  rawJson: string,
  maxChars: number,
): string {
  const cap = Math.max(240, Math.floor(maxChars));
  if (rawJson.length <= cap) return rawJson;

  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return `${rawJson.slice(0, cap - 24)}... [truncated]`;
    }

    const out: Record<string, unknown> = { ...parsed, truncated_for_budget: true };
    const truncateStringField = (key: string, limit: number) => {
      const val = out[key];
      if (typeof val === 'string' && val.length > limit) {
        const head = Math.floor(limit * 0.65);
        const tail = Math.max(60, limit - head - 36);
        out[key] = `${val.slice(0, head)}\n... [${val.length - head - tail} chars omitted] ...\n${val.slice(val.length - tail)}`;
      }
    };

    // Trim bulky fields proportionally based on tool type
    if (toolName === 'list_files' && Array.isArray(out.entries)) {
      const entries = out.entries as unknown[];
      const keepCount = clamp(Math.floor(cap / 45), 10, entries.length);
      if (entries.length > keepCount) {
        out.entries = entries.slice(0, keepCount);
        out.omitted_entries = entries.length - keepCount;
      }
    } else if (toolName === 'file_outline' && Array.isArray(out.symbols)) {
      const symbols = out.symbols as unknown[];
      const keepCount = clamp(Math.floor(cap / 55), 8, symbols.length);
      if (symbols.length > keepCount) {
        out.symbols = symbols.slice(0, keepCount);
        out.omitted_symbols = symbols.length - keepCount;
      }
    } else if (toolName === 'search_in_files' && Array.isArray(out.matches)) {
      const matches = out.matches as unknown[];
      const keepCount = clamp(Math.floor(cap / 90), 5, matches.length);
      if (matches.length > keepCount) {
        out.matches = matches.slice(0, keepCount);
        out.omitted_matches = matches.length - keepCount;
      }
    } else if (toolName === 'run_check') {
      const hintLen = typeof out.hint === 'string' ? Math.min(260, out.hint.length) : 0;
      const fieldCap = Math.max(120, Math.floor((cap - 220 - hintLen) / 2));
      truncateStringField('stdout', fieldCap);
      truncateStringField('stderr', fieldCap);
      truncateStringField('hint', 260);
    } else if (toolName === 'web_search' && Array.isArray(out.results)) {
      const results = out.results as unknown[];
      const keepCount = clamp(Math.floor(cap / 140), 2, results.length);
      if (results.length > keepCount) {
        out.results = results.slice(0, keepCount);
        out.omitted_results = results.length - keepCount;
      }
    } else if (toolName === 'fetch_webpage') {
      const contentCap = Math.max(180, cap - 220);
      truncateStringField('content', contentCap);
    } else {
      const contentCap = Math.max(180, cap - 200);
      truncateStringField('content', contentCap);
      truncateStringField('diff_preview', Math.min(400, contentCap));
      truncateStringField('result', contentCap);
      truncateStringField('output', contentCap);
    }

    let serialized = JSON.stringify(out);
    if (serialized.length <= cap) return serialized;

    // Second pass: hard trim any remaining long string property
    for (const [k, v] of Object.entries(out)) {
      if (typeof v === 'string' && v.length > 160) {
        out[k] = `${v.slice(0, 140)}... [truncated]`;
      } else if (Array.isArray(v) && v.length > 8) {
        out[k] = v.slice(0, 8);
      }
    }
    serialized = JSON.stringify(out);
    if (serialized.length <= cap) return serialized;

    return JSON.stringify({
      status: typeof parsed.status === 'string' ? parsed.status : 'ok',
      tool: toolName,
      path: typeof parsed.path === 'string' ? parsed.path : undefined,
      error: typeof parsed.error === 'string' ? parsed.error.slice(0, 180) : undefined,
      summary: rawJson.slice(0, Math.max(80, cap - 120)),
      truncated_for_budget: true,
    });
  } catch {
    return `${rawJson.slice(0, cap - 24)}... [truncated]`;
  }
}

type CompactableToolTurn = {
  role: string;
  content: string | null;
  name?: string;
  tool_calls?: unknown[];
  toolCalls?: unknown[];
};

function summarizeSingleToolMessage(msg: CompactableToolTurn, aggressive: boolean): string {
  const content = msg.content ?? '';
  const threshold = aggressive ? 140 : 280;
  if (content.length <= threshold) return content;

  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    const status = typeof parsed.status === 'string' ? parsed.status : 'ok';
    const tool = msg.name || 'tool';
    if (status === 'error') {
      return JSON.stringify({
        status: 'error',
        tool,
        error: typeof parsed.error === 'string' ? parsed.error.slice(0, 140) : 'Tool failed.',
      });
    }

    if (tool === 'file_outline') {
      const symbols = Array.isArray(parsed.symbols) ? parsed.symbols : [];
      const sample = symbols
        .slice(0, aggressive ? 4 : 8)
        .map((s) =>
          s && typeof s === 'object'
            ? `L${(s as { line?: number }).line}:${String((s as { text?: string }).text ?? '').slice(0, 32)}`
            : String(s),
        );
      return JSON.stringify({
        status: 'ok',
        path: parsed.path ?? 'file',
        total_lines: parsed.totalLines ?? parsed.total_lines,
        symbol_count: symbols.length,
        sample,
      });
    }

    if (tool === 'read_file_lines' || tool === 'read_attached_chunk' || tool === 'read_workspace_file') {
      return JSON.stringify({
        status: 'ok',
        path: parsed.path ?? parsed.filename ?? 'file',
        lines:
          parsed.start_line !== undefined && parsed.end_line !== undefined
            ? `${parsed.start_line}-${parsed.end_line}/${parsed.total_lines ?? '?'}`
            : parsed.lines ?? undefined,
        note: 'Older read compacted to fit context budget. Use [Working State] above; only re-read a narrower range (20-40 lines) if exact text is still needed.',
      });
    }

    if (tool === 'list_files' || tool === 'find_files') {
      const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
      const sample = entries
        .slice(0, aggressive ? 4 : 8)
        .map((e) => (e && typeof e === 'object' ? (e as { path?: string }).path : String(e)))
        .filter(Boolean);
      return JSON.stringify({
        status: 'ok',
        subdir: parsed.subdir ?? '.',
        ...(parsed.pattern ? { pattern: parsed.pattern } : {}),
        entry_count: entries.length,
        sample,
        note: 'Older directory listing compacted.',
      });
    }

    if (tool === 'read_files_batch') {
      const results = Array.isArray(parsed.results) ? parsed.results : [];
      const files = results
        .slice(0, aggressive ? 4 : 8)
        .map((r) => (r && typeof r === 'object' ? (r as { path?: string }).path : String(r)))
        .filter(Boolean);
      return JSON.stringify({
        status: 'ok',
        count: results.length,
        files,
        note: 'Older batch read compacted.',
      });
    }

    if (tool === 'search_in_files') {
      const matches = Array.isArray(parsed.matches) ? parsed.matches : [];
      const sample = matches
        .slice(0, aggressive ? 3 : 5)
        .map((m) =>
          m && typeof m === 'object'
            ? `${(m as { path?: string }).path}:${(m as { line?: number }).line}`
            : String(m),
        );
      return JSON.stringify({
        status: 'ok',
        query: parsed.query,
        match_count: matches.length,
        sample,
        note: 'Older search results compacted.',
      });
    }

    if (tool === 'run_check') {
      const stderr = typeof parsed.stderr === 'string' ? parsed.stderr.slice(-140) : '';
      const stdout = typeof parsed.stdout === 'string' ? parsed.stdout.slice(-140) : '';
      const hint = typeof parsed.hint === 'string' ? parsed.hint.slice(0, 160) : '';
      return JSON.stringify({
        status,
        command: parsed.command,
        passed: parsed.passed,
        exit_code: parsed.exit_code,
        ...(parsed.timed_out ? { timed_out: true } : {}),
        ...(parsed.server_probe ? { server_probe: true } : {}),
        excerpt: (stderr || stdout).trim() || undefined,
        ...(hint ? { hint } : {}),
      });
    }

    if (tool === 'git_status' || tool === 'git_diff' || tool === 'git_log') {
      return JSON.stringify({
        status,
        tool,
        branch: parsed.branch,
        count: parsed.count,
        path: parsed.path,
        note: 'Older git output compacted.',
      });
    }

    if (tool === 'web_search') {
      const results = Array.isArray(parsed.results) ? parsed.results : [];
      const sample = results
        .slice(0, aggressive ? 3 : 5)
        .map((r) => {
          if (!r || typeof r !== 'object') return String(r);
          const item = r as { title?: string; url?: string; domain?: string };
          return `${(item.title ?? '').slice(0, 60)} (${item.domain ?? item.url ?? ''})`;
        })
        .filter(Boolean);
      return JSON.stringify({
        status,
        tool,
        query: parsed.query,
        provider: parsed.provider,
        ...(parsed.fallback_used ? { fallback_used: true } : {}),
        result_count: results.length,
        sample,
        note: 'Older web search compacted.',
      });
    }

    if (tool === 'fetch_webpage') {
      return JSON.stringify({
        status,
        tool,
        url: parsed.url,
        title: typeof parsed.title === 'string' ? parsed.title.slice(0, 120) : undefined,
        chars: parsed.char_count,
        note: 'Older fetched webpage compacted.',
      });
    }

    if (tool === 'search_memory') {
      const results = Array.isArray(parsed.results) ? parsed.results : [];
      const notes = results
        .slice(0, aggressive ? 3 : 6)
        .map((r) => {
          if (!r || typeof r !== 'object') return String(r);
          const item = r as { id?: string; title?: string };
          return item.id && item.title ? `${item.id}: ${item.title}` : item.title ?? item.id ?? '';
        })
        .filter(Boolean);
      return JSON.stringify({
        status,
        query: parsed.query,
        ...(parsed.tag ? { tag: parsed.tag } : {}),
        count: parsed.count ?? results.length,
        notes,
        note: 'Older vault search compacted.',
      });
    }

    if (
      tool === 'save_memory_note' ||
      tool === 'update_memory_note' ||
      tool === 'delete_memory_note'
    ) {
      return JSON.stringify({
        status,
        action: parsed.action,
        id: parsed.id,
        title: parsed.title,
        ...(parsed.isPinned !== undefined ? { isPinned: parsed.isPinned } : {}),
      });
    }

    if (
      tool === 'write_project_file' ||
      tool === 'edit_project_file' ||
      tool === 'delete_project_file' ||
      tool === 'delete_directory' ||
      tool === 'create_directory' ||
      tool === 'move_project_file' ||
      tool === 'copy_project_file' ||
      tool === 'revert_project_changes' ||
      tool === 'edit_file' ||
      tool === 'create_file' ||
      tool === 'delete_file'
    ) {
      return JSON.stringify({
        status,
        path: parsed.path ?? parsed.filename ?? parsed.destination,
        action: parsed.action ?? 'updated',
        lines: parsed.lines,
      });
    }

    if (tool === 'update_plan') {
      return JSON.stringify({
        status,
        completed_count: parsed.completed_count,
        total_count: parsed.total_count,
        current_step: parsed.current_step ?? null,
        next_pending_step: parsed.next_pending_step ?? null,
      });
    }

    if (tool === 'swarm') {
      const tasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
      const summaryCap = aggressive ? 320 : 650;
      return JSON.stringify({
        status,
        worker_model: parsed.worker_model,
        completed_count: parsed.completed_count,
        failed_count: parsed.failed_count,
        files_modified: Array.isArray(parsed.files_modified)
          ? parsed.files_modified.slice(0, 8)
          : [],
        tasks: tasks.slice(0, aggressive ? 4 : 6).map((t) => {
          if (!t || typeof t !== 'object') return t;
          const rec = t as {
            id?: unknown;
            title?: unknown;
            status?: unknown;
            summary?: unknown;
            error?: unknown;
            failed_actions?: unknown;
            files_modified?: unknown;
          };
          const rawSummary = typeof rec.summary === 'string' ? rec.summary.trim() : '';
          return {
            id: rec.id,
            title: rec.title,
            status: rec.status,
            ...(rawSummary
              ? {
                  summary:
                    rawSummary.length > summaryCap
                      ? `${rawSummary.slice(0, summaryCap - 3)}...`
                      : rawSummary,
                }
              : {}),
            ...(Array.isArray(rec.files_modified) && rec.files_modified.length > 0
              ? { files_modified: rec.files_modified.slice(0, 6) }
              : {}),
            ...(Array.isArray(rec.failed_actions) && rec.failed_actions.length > 0
              ? { failed_actions: rec.failed_actions.slice(0, 3) }
              : {}),
            ...(typeof rec.error === 'string' && rec.error ? { error: rec.error.slice(0, 200) } : {}),
          };
        }),
        ...(typeof parsed.next_step === 'string' ? { next_step: parsed.next_step } : {}),
      });
    }

    // Generic / MCP tool compaction
    return JSON.stringify({
      status,
      tool,
      summary: content.slice(0, aggressive ? 90 : 180) + '...',
      compacted: true,
    });
  } catch {
    return `${content.slice(0, aggressive ? 90 : 180)}... [compacted]`;
  }
}

/**
 * Compacts older tool result messages across ALL Agent, Workspace, and MCP tools
 * while preserving the newest `keepRecentGroups` assistant+tool groups verbatim.
 */
export function compactOlderAgentToolTurns<T extends CompactableToolTurn>(
  turns: T[],
  keepRecentGroups = 2,
  aggressive = false,
): T[] {
  const groupStarts: number[] = [];
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i];
    const hasToolCalls =
      (Array.isArray(t.tool_calls) && t.tool_calls.length > 0) ||
      (Array.isArray(t.toolCalls) && t.toolCalls.length > 0);
    if (t.role === 'assistant' && hasToolCalls) {
      groupStarts.push(i);
    }
  }
  if (groupStarts.length <= keepRecentGroups) {
    if (!aggressive) return turns;
    // Preserve recent reads reasonably intact even under pressure; only trim truly oversized payloads
    const maxSingleLen = keepRecentGroups >= 1 ? 2400 : 900;
    const trimTarget = keepRecentGroups >= 1 ? 2000 : 800;
    return turns.map((m) =>
      m.role === 'tool' && typeof m.content === 'string' && m.content.length > maxSingleLen
        ? { ...m, content: compactToolResultForPrompt(m.name || 'tool', m.content, trimTarget) }
        : m,
    );
  }

  const preserveFromIdx =
    keepRecentGroups > 0 ? groupStarts[groupStarts.length - keepRecentGroups] : turns.length;

  return turns.map((msg, idx) => {
    if (idx >= preserveFromIdx || msg.role !== 'tool') return msg;
    return {
      ...msg,
      content: summarizeSingleToolMessage(msg, aggressive),
    };
  });
}

/**
 * Detects whether an upstream local LLM HTTP error indicates that the loaded
 * model or server Jinja chat template rejected the OpenAI `tools` payload.
 */
export function isToolPayloadRejectionError(rawError: string): boolean {
  const lower = rawError.toLowerCase();
  if (/exceed_context_size_error|exceeds the available context size|context length/i.test(lower)) {
    return false;
  }
  const hasHttp4xxOr5xx = /\b(http\s*400|http\s*422|http\s*500|400|422|500)\b/.test(lower);
  const explicitToolOrTemplateRejection =
    /does not support tools|tools? (?:are |is )?not supported|cannot use tools|model does not support function|function calling.*not|unsupported role[:\s]*['"]?tool|error rendering prompt|jinja template|chat template|template error|roles must alternate|no user query found|fromjson|failed to parse tool call|cannot apply filter|peg[-_\s]*native/i.test(
      lower,
    );
  const mentionsToolsOrGrammar =
    /tool_choice|tool_calls|invalid.*tools|unsupported.*tool|grammar|function calling/i.test(lower);
  return explicitToolOrTemplateRejection || (hasHttp4xxOr5xx && mentionsToolsOrGrammar);
}

/**
 * Generates a prompt-based tool calling fallback instruction block for local
 * models/templates that reject native OpenAI `tools` arrays.
 */
export function buildPromptBasedToolsInstruction(
  tools: ToolDefinition[],
  compact = false,
): string {
  if (tools.length === 0) return '';
  const toolLines = tools.map((t) => {
    const fn = t.function;
    const props = (fn.parameters?.properties ?? {}) as Record<string, { type?: string }>;
    const required = Array.isArray(fn.parameters?.required)
      ? new Set(fn.parameters.required.map(String))
      : new Set<string>();
    const argSig = Object.entries(props)
      .map(([k, v]) => `${k}${required.has(k) ? '' : '?'}:${v?.type ?? 'any'}`)
      .join(', ');
    if (compact) {
      return `- ${fn.name}(${argSig})`;
    }
    const shortDesc = fn.description.length > 100 ? `${fn.description.slice(0, 97)}...` : fn.description;
    return `- ${fn.name}(${argSig}): ${shortDesc}`;
  });

  return `[Tool Calling Format]
To call a tool, output ONLY this XML tag (no markdown fences around it):
<tool_call>{"name":"tool_name","arguments":{...}}</tool_call>
Available tools:
${toolLines.join('\n')}
Wait for the tool result before giving your final answer.`;
}

/**
 * Guidance injected when Agent mode reaches its final text-only synthesis round
 * so models do not emit raw JSON tool calls as plain text.
 */
export function buildFinalRoundWrapUpPrompt(maxRounds: number): string {
  return `Tool calls are now disabled because this turn reached the ${maxRounds}-step tool budget. Do NOT output JSON tool calls or <tool_call> tags. Provide a clear, concise final response summarizing what was inspected or completed and any remaining next steps.`;
}

const UNFULFILLED_PROMISE_ACTION_RE =
  /\b(?:let me|i(?:'ll| will|'m going to)|now let me|now i(?:'ll| will)|next,?\s+(?:let me|i(?:'ll| will)))\s+(?:(?:now|next|first|then|also|immediately|directly|go ahead and)\s+)*(?:(?:start|begin|proceed|continue)\s+(?:by|with)\s+)?(?:check(?:ing)?|read(?:ing)?|inspect(?:ing)?|open(?:ing)?|search(?:ing)?|find(?:ing)?|list(?:ing)?|look(?:ing)?\s+(?:at|into|up)|examin(?:e|ing)|edit(?:ing)?|fix(?:ing)?|patch(?:ing)?|updat(?:e|ing)|modif(?:y|ying)|writ(?:e|ing)|creat(?:e|ing)|run(?:ning)?|test(?:ing)?|verif(?:y|ying)|restart(?:ing)?|reload(?:ing)?|launch(?:ing)?|start(?:ing)?|debug(?:ging)?|trac(?:e|ing))\b/i;

/**
 * Detects when an Agent response stops cleanly without emitting any tool call right after
 * narrating an immediate next action (e.g. `"Let me check the initial gameState definition...:"`),
 * which otherwise leaves the user hanging mid-task.
 */
export function detectUnfulfilledToolPromise(visibleText: string): boolean {
  const trimmed = visibleText.trim();
  if (!trimmed) return false;
  // Inspect only the tail (~260 chars / last paragraph) so earlier prose never triggers false positives
  const lastParagraph = trimmed.split(/\n{2,}/).pop()?.trim() ?? trimmed;
  const tail = lastParagraph.slice(-260).trim();
  if (!tail) return false;
  // Never nudge when asking the user a question
  if (tail.endsWith('?')) return false;
  if (tail.endsWith(':') && UNFULFILLED_PROMISE_ACTION_RE.test(tail)) {
    return true;
  }
  const lastSentence = tail.split(/(?<=[.!?])\s+/).pop()?.trim() ?? tail;
  return (
    lastSentence.length <= 180 &&
    UNFULFILLED_PROMISE_ACTION_RE.test(lastSentence) &&
    !/\b(?:if you(?:'d| would)?|when you|you can|feel free|let me know)\b/i.test(lastSentence)
  );
}

export function buildUnfulfilledToolPromiseNudge(): string {
  return 'You described a next action without actually calling a tool. Execute that tool call right now instead of stopping to narrate it. If the task is already finished, write a concise final summary with no trailing "let me check..." statement.';
}
