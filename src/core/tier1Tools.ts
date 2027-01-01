import { compactTier1ToolDefinition } from './agentContext';
import { GENERATE_IMAGE_TOOL_DEFINITION, GENERATE_IMAGE_TOOL_NAME } from './localImage';
import { findDuplicateMemoryNote, retrieveMemoryNotes } from './memory';
import {
  buildVaultGraph,
  buildVaultTree,
  extractTags,
  extractWikilinks,
  getNoteTags,
  normalizeLinkTarget,
  normalizeTag,
} from './obsidianVault';
import { safeTruncateChars } from './privacy';
import {
  buildToolPolicyInstruction,
  countLines,
  CREATE_FILE_TOOL_DEFINITION,
  CREATE_FILE_TOOL_NAME,
  formatTitleFromFilename,
  inferLanguageFromFilename,
  parseToolArgumentsJson,
  sanitizeGeneratedFilename,
  TOOL_CALL_POLICY_INSTRUCTION,
} from './tools';
import type {
  AttachedFileAttachment,
  GeneratedFileArtifact,
  MemoryNote,
  ToolDefinition,
  WorkspaceFile,
} from './types';
import {
  deleteWorkspaceFile,
  filterAndSortWorkspaceFiles,
  upsertWorkspaceFile,
} from './workspaceFiles';
import {
  COMPARE_FILES_TOOL_DEFINITION,
  COMPARE_FILES_TOOL_NAME,
  QUERY_TABLE_TOOL_DEFINITION,
  QUERY_TABLE_TOOL_NAME,
  RUN_CODE_TOOL_DEFINITION,
  RUN_CODE_TOOL_NAME,
} from './offlineDataTools';

export const CALCULATE_TOOL_NAME = 'calculate';
export const EDIT_FILE_TOOL_NAME = 'edit_file';
export const DELETE_FILE_TOOL_NAME = 'delete_file';
export const READ_ATTACHED_CHUNK_TOOL_NAME = 'read_attached_chunk';
export const SEARCH_ATTACHED_FILE_TOOL_NAME = 'search_attached_file';
export const LIST_WORKSPACE_FILES_TOOL_NAME = 'list_workspace_files';
export const SEARCH_MEMORY_TOOL_NAME = 'search_memory';
export const SAVE_MEMORY_TOOL_NAME = 'save_memory_note';
export const UPDATE_MEMORY_TOOL_NAME = 'update_memory_note';
export const DELETE_MEMORY_TOOL_NAME = 'delete_memory_note';
export const SAVE_WORKSPACE_FILE_TOOL_NAME = 'save_workspace_file';
export const WEB_SEARCH_TOOL_NAME = 'web_search';
export const FETCH_WEBPAGE_TOOL_NAME = 'fetch_webpage';

export const MAX_ATTACHED_CHUNK_LINES = 120;
export const ATTACHED_FILE_INDEX_LINE_THRESHOLD = 80;
export const ATTACHED_FILE_INDEX_CHAR_THRESHOLD = 2500;
const MAX_SEARCH_MEMORY_LIMIT = 8;
const DEFAULT_SEARCH_MEMORY_LIMIT = 5;
const MAX_MATH_EXPRESSION_LENGTH = 2000;
const MAX_MATH_NESTING_DEPTH = 64;
const MAX_REGEX_MATCHES = 100;
const MAX_DIFF_PREVIEW_LINES = 24;
const MAX_DIFF_PREVIEW_CHARS = 1200;
const MAX_SAVED_NOTE_CONTENT_CHARS = 800;

export type CalculateMode =
  | 'math'
  | 'stats'
  | 'unit_convert'
  | 'base_convert'
  | 'json_validate'
  | 'regex_test'
  | 'date_diff';

export type AttachedFileInput = AttachedFileAttachment;

export type CalculateToolResult =
  | {
      ok: true;
      status: 'ok';
      mode: CalculateMode;
      result: unknown;
      formatted: string;
      toolResultJson: string;
    }
  | {
      ok: false;
      status: 'error';
      mode: CalculateMode;
      error: string;
      toolResultJson: string;
    };

export type EditFileToolResult =
  | {
      ok: true;
      artifact: GeneratedFileArtifact;
      renamedFrom?: string;
      linesChanged: number;
      totalLines: number;
      previewDiff: string;
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      toolResultJson: string;
    };

export type ReadAttachedChunkToolResult =
  | {
      ok: true;
      filename: string;
      startLine: number;
      endLine: number;
      totalLines: number;
      linesReturned: number;
      hasMore: boolean;
      capped: boolean;
      content: string;
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      toolResultJson: string;
    };

export interface SearchAttachedFileMatch {
  filename: string;
  line: number;
  text: string;
  contextBefore?: Array<{ line: number; text: string }>;
  contextAfter?: Array<{ line: number; text: string }>;
}

export type SearchAttachedFileToolResult =
  | {
      ok: true;
      query: string;
      filename?: string;
      filesSearched: number;
      totalMatches: number;
      truncated: boolean;
      matches: SearchAttachedFileMatch[];
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      toolResultJson: string;
    };

export interface MemorySearchHitExcerpt {
  id: string;
  title: string;
  content: string;
  sourceReference: string;
  isPinned: boolean;
  score: number;
  tags?: string[];
  outgoingLinks?: string[];
  backlinks?: string[];
  hopDistance?: 0 | 1;
  linkedVia?: string;
  truncated?: boolean;
}

export type SearchMemoryToolResult =
  | {
      ok: true;
      results: MemorySearchHitExcerpt[];
      count: number;
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      toolResultJson: string;
    };

export interface SaveMemoryNoteOptions {
  userApproved?: boolean;
  nowMs?: number;
  existingNotes?: MemoryNote[];
}

export type SaveMemoryNoteToolResult =
  | {
      ok: true;
      note: MemoryNote;
      action: 'created' | 'updated' | 'already_exists';
      deduplicated: boolean;
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      toolResultJson: string;
    };

export interface SaveWorkspaceFileOptions {
  allowAiFileEdits?: boolean;
  nowMs?: number;
}

export type DeleteFileToolResult =
  | {
      ok: true;
      deleted: WorkspaceFile;
      files: WorkspaceFile[];
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      toolResultJson: string;
    };

export type UpdateMemoryNoteToolResult =
  | {
      ok: true;
      note: MemoryNote;
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      toolResultJson: string;
    };

export type DeleteMemoryNoteToolResult =
  | {
      ok: true;
      deleted: MemoryNote;
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      toolResultJson: string;
    };

export type ListWorkspaceFilesToolResult =
  | {
      ok: true;
      count: number;
      files: Array<{
        id: string;
        filename: string;
        title: string;
        language: string;
        lines: number;
        sizeBytes: number;
        lockedByUser: boolean;
        updatedAt: number;
      }>;
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      toolResultJson: string;
    };

export type SaveWorkspaceFileToolResult =
  | {
      ok: true;
      file: WorkspaceFile;
      files: WorkspaceFile[];
      action: 'created' | 'updated';
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      toolResultJson: string;
    };

export const CALCULATE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: CALCULATE_TOOL_NAME,
    description:
      'Deterministic calculator: scientific math (+ - * / % ^, !, pi, e, log, log10, log2, ln, exp, sqrt, cbrt, pow, sin/cos/tan, asin/acos/atan, sinh/cosh/tanh, abs, round, floor, ceil, min, max, sum, avg, factorial, comb, perm, gcd, lcm), stats, unit_convert, base_convert, json_validate, regex_test, or date_diff.',
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: [
            'math',
            'stats',
            'unit_convert',
            'base_convert',
            'json_validate',
            'regex_test',
            'date_diff',
          ],
        },
        expression: { type: 'string' },
        input: { type: 'string' },
        values: { type: 'array', items: { type: 'number' } },
        from: { type: 'string' },
        to: { type: 'string' },
        base: { type: 'number' },
        pattern: { type: 'string' },
        flags: { type: 'string' },
        start_date: { type: 'string' },
        end_date: { type: 'string' },
      },
    },
  },
};

export const EDIT_FILE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: EDIT_FILE_TOOL_NAME,
    description:
      'Patch or rename an existing file: {filename, old_text, new_text}, {start_line, end_line, replacement}, edits[], or {filename, content} (add new_filename to rename).',
    parameters: {
      type: 'object',
      properties: {
        filename: { type: 'string' },
        new_filename: { type: 'string' },
        old_text: { type: 'string' },
        new_text: { type: 'string' },
        replace_all: { type: 'boolean' },
        content: { type: 'string' },
        edits: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              old_text: { type: 'string' },
              new_text: { type: 'string' },
              replace_all: { type: 'boolean' },
              start_line: { type: 'integer', minimum: 1 },
              end_line: { type: 'integer', minimum: 1 },
              replacement: { type: 'string' },
            },
          },
        },
        start_line: { type: 'integer', minimum: 1 },
        end_line: { type: 'integer', minimum: 1 },
        replacement: { type: 'string' },
      },
      required: ['filename'],
    },
  },
};

export const READ_ATTACHED_CHUNK_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: READ_ATTACHED_CHUNK_TOOL_NAME,
    description: `Read 1-indexed lines (max ${MAX_ATTACHED_CHUNK_LINES}) from an attached, persistent Files-tab, or generated session file (inspect a file before calling edit_file).`,
    parameters: {
      type: 'object',
      properties: {
        filename: { type: 'string' },
        start_line: { type: 'integer', minimum: 1 },
        end_line: { type: 'integer', minimum: 1 },
      },
      additionalProperties: false,
    },
  },
};

export const SEARCH_ATTACHED_FILE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: SEARCH_ATTACHED_FILE_TOOL_NAME,
    description:
      'Search keywords or regex patterns across attached, Files-tab, or generated session files. Returns matching line numbers and context snippets so you can jump straight to relevant lines with read_attached_chunk.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        filename: { type: 'string' },
        case_sensitive: { type: 'boolean' },
        regex: { type: 'boolean' },
        context_lines: { type: 'integer', minimum: 0, maximum: 5 },
        max_matches: { type: 'integer', minimum: 1, maximum: 50 },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
};

export const SEARCH_MEMORY_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: SEARCH_MEMORY_TOOL_NAME,
    description:
      'Search the Obsidian Lite Vault (notes + linked [[wikilinks]] + #tags). Returns matching notes and directly linked neighbors for full context.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        tag: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: MAX_SEARCH_MEMORY_LIMIT },
        pinned_only: { type: 'boolean' },
        include_linked: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
};

export const SAVE_MEMORY_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: SAVE_MEMORY_TOOL_NAME,
    description:
      'Save a high-value, durable note to the Obsidian Lite Vault ONLY when the user shares an explicit rule, preference, architecture decision, or asks to remember something. Never save greetings, transient debugging chatter, or guesses. Use [[Note Title]] wikilinks and #tags to connect related notes.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        content: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        links: { type: 'array', items: { type: 'string' } },
        is_pinned: { type: 'boolean' },
      },
      required: ['title', 'content'],
      additionalProperties: false,
    },
  },
};

export const UPDATE_MEMORY_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: UPDATE_MEMORY_TOOL_NAME,
    description:
      'Update, re-tag, link, or pin/unpin an existing Obsidian Lite Vault note by id (from search_memory) or exact match_title.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        match_title: { type: 'string' },
        title: { type: 'string' },
        content: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        links: { type: 'array', items: { type: 'string' } },
        is_pinned: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
};

export const DELETE_MEMORY_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: DELETE_MEMORY_TOOL_NAME,
    description:
      'Delete an obsolete or incorrect local memory note by id (from search_memory) or exact match_title.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        match_title: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
};

export const LIST_WORKSPACE_FILES_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: LIST_WORKSPACE_FILES_TOOL_NAME,
    description:
      'List files stored in the persistent Files tab (with language, line count, size, and lock status).',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
};

export const SAVE_WORKSPACE_FILE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: SAVE_WORKSPACE_FILE_TOOL_NAME,
    description:
      'Store a file in the persistent Files tab ONLY when the user explicitly asks to save, store, or remember it in the Files tab across chats. Do NOT call automatically after create_file or edit_file, and never use as a substitute for edit_file.',
    parameters: {
      type: 'object',
      properties: {
        filename: { type: 'string' },
        content: { type: 'string' },
        title: { type: 'string' },
        language: { type: 'string' },
      },
      required: ['filename'],
      additionalProperties: false,
    },
  },
};

export const DELETE_FILE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: DELETE_FILE_TOOL_NAME,
    description:
      'Delete a file strictly from the persistent Files tab (never touches OS disk files or chat attachments). Respects file locks and AI-edit settings, and requires user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        filename: { type: 'string' },
      },
      required: ['filename'],
      additionalProperties: false,
    },
  },
};

export const WEB_SEARCH_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: WEB_SEARCH_TOOL_NAME,
    description:
      'Search the live web for up-to-date information, documentation, news, or facts. Returns titles, URLs, domains, and short snippets. Falls back automatically to Wikipedia if the primary engine rate-limits or triggers a bot check.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Concise search query.',
        },
        max_results: {
          type: 'integer',
          minimum: 1,
          maximum: 8,
          description: 'Number of results to return (default 5).',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
};

export const FETCH_WEBPAGE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: FETCH_WEBPAGE_TOOL_NAME,
    description:
      'Fetch and extract readable text from a single public http/https webpage URL (for example a link returned by web_search). Truncates long pages to protect context budget and blocks local/private network addresses.',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Full public http:// or https:// URL to read.',
        },
        max_chars: {
          type: 'integer',
          minimum: 500,
          maximum: 10000,
          description: 'Maximum text characters to return (default 5000).',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
};

export const TIER1_TOOL_DEFINITIONS: ToolDefinition[] = [
  CALCULATE_TOOL_DEFINITION,
  EDIT_FILE_TOOL_DEFINITION,
  READ_ATTACHED_CHUNK_TOOL_DEFINITION,
  SEARCH_MEMORY_TOOL_DEFINITION,
  SAVE_MEMORY_TOOL_DEFINITION,
];

export const ALL_FILE_AND_TIER1_TOOLS: ToolDefinition[] = [
  CREATE_FILE_TOOL_DEFINITION,
  ...TIER1_TOOL_DEFINITIONS,
];

export const ALL_WORKSPACE_TOOLS: ToolDefinition[] = [
  ...ALL_FILE_AND_TIER1_TOOLS,
  SEARCH_ATTACHED_FILE_TOOL_DEFINITION,
  SAVE_WORKSPACE_FILE_TOOL_DEFINITION,
  DELETE_FILE_TOOL_DEFINITION,
];

export const TIER1_TOOL_POLICY_INSTRUCTION = `[Tier 1 Tools]
- \`${CALCULATE_TOOL_NAME}\`: Exact scientific math (log/log10/log2/ln/trig/exp/roots/factorial), stats, unit_convert, base_convert, json_validate, regex_test, or date_diff.
- \`${EDIT_FILE_TOOL_NAME}\`: Edit an existing session/Files-tab file via \`{filename, old_text, new_text}\`, \`{filename, start_line, end_line, replacement}\`, or \`{filename, content}\` for a full rewrite (pass \`new_filename\` to rename).
- \`${READ_ATTACHED_CHUNK_TOOL_NAME}\`: Read attached, Files-tab, or generated session files in <=${MAX_ATTACHED_CHUNK_LINES}-line chunks.
- \`${SEARCH_MEMORY_TOOL_NAME}\` / \`${SAVE_MEMORY_TOOL_NAME}\`: Recall prior facts or save durable rules/decisions.`;

export const FULL_TOOL_CALL_POLICY_INSTRUCTION = buildToolPolicyInstruction(
  TIER1_TOOL_POLICY_INSTRUCTION,
);

const TIER1_POLICY_BULLETS: Record<string, string> = {
  [CALCULATE_TOOL_NAME]: `- \`${CALCULATE_TOOL_NAME}\`: Exact scientific math (log/log10/log2/ln/trig/exp/roots/factorial), stats, unit_convert, base_convert, json_validate, regex_test, or date_diff.`,
  [EDIT_FILE_TOOL_NAME]: `- \`${EDIT_FILE_TOOL_NAME}\`: Edit an existing session/attached/Files-tab file via \`{filename, old_text, new_text}\`, \`{filename, start_line, end_line, replacement}\`, or \`{filename, content}\` for a full rewrite (pass \`new_filename\` to rename).`,
  [READ_ATTACHED_CHUNK_TOOL_NAME]: `- \`${READ_ATTACHED_CHUNK_TOOL_NAME}\`: Read attached, Files-tab, or generated session files in <=${MAX_ATTACHED_CHUNK_LINES}-line chunks.`,
  [SEARCH_ATTACHED_FILE_TOOL_NAME]: `- \`${SEARCH_ATTACHED_FILE_TOOL_NAME}\`: Search keywords or regex across large attached, Files-tab, or generated files before calling \`${READ_ATTACHED_CHUNK_TOOL_NAME}\`.`,
  [SEARCH_MEMORY_TOOL_NAME]: `- \`${SEARCH_MEMORY_TOOL_NAME}\`: Search the Obsidian Lite Vault (supports \`query\`, \`"*"\` for tree overview, \`tag\`, \`pinned_only\`, and 1-hop \`include_linked\`).`,
  [SAVE_MEMORY_TOOL_NAME]: `- \`${SAVE_MEMORY_TOOL_NAME}\`: Save durable Vault notes ONLY for explicit rules, decisions, preferences, or user requests—never trivial chatter. When mapping a multi-part topic, create a hub note and connect child notes with \`[[Note Title]]\` wikilinks and \`#tags\` to build a clean tree.`,
  [UPDATE_MEMORY_TOOL_NAME]: `- \`${UPDATE_MEMORY_TOOL_NAME}\`: Update, tag, link, or pin/unpin an existing Vault note by id or match_title.`,
  [DELETE_MEMORY_TOOL_NAME]: `- \`${DELETE_MEMORY_TOOL_NAME}\`: Remove an outdated Vault note by id or match_title.`,
  [LIST_WORKSPACE_FILES_TOOL_NAME]: `- \`${LIST_WORKSPACE_FILES_TOOL_NAME}\`: List files stored in the persistent Files tab.`,
  [SAVE_WORKSPACE_FILE_TOOL_NAME]: `- \`${SAVE_WORKSPACE_FILE_TOOL_NAME}\`: ONLY use when the user explicitly asks to save/remember a file in the persistent Files tab—never call automatically.`,
  [DELETE_FILE_TOOL_NAME]: `- \`${DELETE_FILE_TOOL_NAME}\`: Delete a file strictly from the persistent Files tab (never disk files; asks confirmation and respects file locks).`,
  [RUN_CODE_TOOL_NAME]: `- \`${RUN_CODE_TOOL_NAME}\`: Execute sandboxed offline JavaScript with a strict timeout; use \`console.log()\` or \`return\`, and read attached/workspace text via \`FILES[name]\` or \`parseTable(name)\`.`,
  [QUERY_TABLE_TOOL_NAME]: `- \`${QUERY_TABLE_TOOL_NAME}\`: Deterministically inspect schema, filter, sort, group, or aggregate CSV/TSV/JSON/spreadsheet attachments.`,
  [COMPARE_FILES_TOOL_NAME]: `- \`${COMPARE_FILES_TOOL_NAME}\`: Compute a deterministic unified diff and exact line change counts between two files or text snippets.`,
  [WEB_SEARCH_TOOL_NAME]: `- \`${WEB_SEARCH_TOOL_NAME}\`: Search the live web for current facts, documentation, or references. Avoid guessing a year in queries unless the user specified one. Cite source URLs clearly in your answer; note if a fallback provider (e.g. Wikipedia) was used.`,
  [FETCH_WEBPAGE_TOOL_NAME]: `- \`${FETCH_WEBPAGE_TOOL_NAME}\`: Read clean extracted text from one public URL returned by \`${WEB_SEARCH_TOOL_NAME}\` when snippets aren't enough.`,
  [GENERATE_IMAGE_TOOL_NAME]: `- \`${GENERATE_IMAGE_TOOL_NAME}\`: Generate a new local PNG or edit an image. If the user attached an image and asks to edit/change/dress/add/remove/restyle it (including outfit swaps), ALWAYS pass \`source_image: "latest_attached"\` (or \`"latest_generated"\` / an \`img_...\` ID for follow-up edits) and tell the image model to keep the subject's face, hair, expression, pose, and background unchanged unless requested.`,
};

/**
 * Returns true only when the user explicitly asks to persist/save/remember a file
 * in the cross-session Files tab (never for ordinary create_file / edit_file requests).
 */
export function hasExplicitWorkspaceFileSaveIntent(userText: string): boolean {
  const trimmed = userText.trim();
  if (!trimmed) return false;
  return (
    /\b(save_workspace_file|files\s+tab|persistent\s+files?)\b/i.test(trimmed) ||
    /\bremember\s+(?:this|the|that|my)?\s*file\b/i.test(trimmed) ||
    /\b(?:save|store|keep|put|add|copy|move)\b[\s\S]{0,60}\b(?:to|in|into|under)\s+(?:the\s+|my\s+)?files\b/i.test(
      trimmed,
    ) ||
    /\b(?:save|store|keep)\b[\s\S]{0,60}\bacross\s+(?:all\s+)?chats?\b/i.test(trimmed)
  );
}

export function buildToolPolicyForTools(tools: ToolDefinition[]): string {
  if (tools.length === 0) return '';
  const names = new Set(tools.map((t) => t.function.name));
  const sections: string[] = [];
  if (names.has(CREATE_FILE_TOOL_NAME)) {
    sections.push(TOOL_CALL_POLICY_INSTRUCTION);
  }
  const tier1Bullets = Object.entries(TIER1_POLICY_BULLETS)
    .filter(([name]) => names.has(name))
    .map(([, bullet]) => bullet);
  if (tier1Bullets.length > 0) {
    sections.push(`[Tier 1 Tools]\n${tier1Bullets.join('\n')}`);
  }
  return sections.join('\n\n');
}

export function selectToolsForPromptBudget(
  modelContextLimit: number,
  options: {
    hasAttachments: boolean;
    hasGeneratedFiles: boolean;
    hasWorkspaceFiles?: boolean;
    includeWorkspaceFileTool?: boolean;
    allowAiFileEdits?: boolean;
    sessionKind?: 'chat' | 'agent';
    hasScopedProjectFolder?: boolean;
    memoryRetrievalEnabled?: boolean;
    useCompactToolSchemas?: boolean;
    codeRunnerEnabled?: boolean;
    hasTabularFiles?: boolean;
    canCompareFiles?: boolean;
    webSearchEnabled?: boolean;
    allowWebPageFetch?: boolean;
    generateImageEnabled?: boolean;
  } = {
    hasAttachments: false,
    hasGeneratedFiles: false,
  },
): ToolDefinition[] {
  const allowEdits = options.allowAiFileEdits !== false;
  const shouldCompact =
    Boolean(options.useCompactToolSchemas) ||
    modelContextLimit <= 4096 ||
    ((options.sessionKind === 'agent' ||
      options.hasScopedProjectFolder ||
      options.codeRunnerEnabled ||
      options.hasTabularFiles) &&
      modelContextLimit <= 16384);
  const appendOfflineDataTools = (list: ToolDefinition[]): ToolDefinition[] => {
    const out = [...list];
    const existing = new Set(out.map((t) => t.function.name));
    if (options.codeRunnerEnabled && modelContextLimit >= 2048) {
      if (!existing.has(RUN_CODE_TOOL_NAME)) {
        out.push(RUN_CODE_TOOL_DEFINITION);
        existing.add(RUN_CODE_TOOL_NAME);
      }
      if (!existing.has(QUERY_TABLE_TOOL_NAME)) {
        out.push(QUERY_TABLE_TOOL_DEFINITION);
        existing.add(QUERY_TABLE_TOOL_NAME);
      }
    } else if (options.hasTabularFiles && modelContextLimit >= 2048) {
      if (!existing.has(QUERY_TABLE_TOOL_NAME)) {
        out.push(QUERY_TABLE_TOOL_DEFINITION);
        existing.add(QUERY_TABLE_TOOL_NAME);
      }
    }
    if (options.canCompareFiles && modelContextLimit >= 4096 && !existing.has(COMPARE_FILES_TOOL_NAME)) {
      out.push(COMPARE_FILES_TOOL_DEFINITION);
      existing.add(COMPARE_FILES_TOOL_NAME);
    }
    if (options.webSearchEnabled === true && modelContextLimit >= 2048) {
      if (!existing.has(WEB_SEARCH_TOOL_NAME)) {
        out.push(WEB_SEARCH_TOOL_DEFINITION);
        existing.add(WEB_SEARCH_TOOL_NAME);
      }
      if (options.allowWebPageFetch !== false && !existing.has(FETCH_WEBPAGE_TOOL_NAME)) {
        out.push(FETCH_WEBPAGE_TOOL_DEFINITION);
        existing.add(FETCH_WEBPAGE_TOOL_NAME);
      }
    }
    if (options.generateImageEnabled === true && modelContextLimit >= 2048) {
      if (!existing.has(GENERATE_IMAGE_TOOL_NAME)) {
        out.push(GENERATE_IMAGE_TOOL_DEFINITION);
        existing.add(GENERATE_IMAGE_TOOL_NAME);
      }
    }
    return out;
  };
  const finalize = (list: ToolDefinition[]) => {
    const withOfflineTools = appendOfflineDataTools(list);
    const filtered = allowEdits
      ? withOfflineTools
      : withOfflineTools.filter(
          (t) => t.function.name !== EDIT_FILE_TOOL_NAME && t.function.name !== DELETE_FILE_TOOL_NAME,
        );
    return shouldCompact ? filtered.map(compactTier1ToolDefinition) : filtered;
  };

  if (options.sessionKind === 'agent' && options.hasScopedProjectFolder) {
    if (modelContextLimit < 2048) {
      return [];
    }
    if (modelContextLimit < 8192) {
      return finalize(
        options.hasAttachments
          ? [READ_ATTACHED_CHUNK_TOOL_DEFINITION, SEARCH_ATTACHED_FILE_TOOL_DEFINITION]
          : [],
      );
    }
    const includeMemoryTools =
      options.memoryRetrievalEnabled !== false && modelContextLimit > 8192;
    return finalize([
      ...(options.hasAttachments
        ? [READ_ATTACHED_CHUNK_TOOL_DEFINITION, SEARCH_ATTACHED_FILE_TOOL_DEFINITION]
        : []),
      ...(options.hasWorkspaceFiles || options.includeWorkspaceFileTool
        ? [LIST_WORKSPACE_FILES_TOOL_DEFINITION]
        : []),
      CALCULATE_TOOL_DEFINITION,
      ...(includeMemoryTools
        ? [
            SEARCH_MEMORY_TOOL_DEFINITION,
            SAVE_MEMORY_TOOL_DEFINITION,
            UPDATE_MEMORY_TOOL_DEFINITION,
            DELETE_MEMORY_TOOL_DEFINITION,
          ]
        : []),
    ]);
  }

  const hasReadable =
    options.hasAttachments || options.hasGeneratedFiles || Boolean(options.hasWorkspaceFiles);

  if (modelContextLimit >= 4096) {
    const base =
      options.memoryRetrievalEnabled === false
        ? ALL_FILE_AND_TIER1_TOOLS.filter(
            (t) =>
              t.function.name !== SEARCH_MEMORY_TOOL_NAME &&
              t.function.name !== SAVE_MEMORY_TOOL_NAME,
          )
        : [...ALL_FILE_AND_TIER1_TOOLS];
    if (hasReadable) {
      base.push(SEARCH_ATTACHED_FILE_TOOL_DEFINITION);
    }
    if (options.includeWorkspaceFileTool) {
      base.push(SAVE_WORKSPACE_FILE_TOOL_DEFINITION);
    }
    if (options.hasWorkspaceFiles && allowEdits) {
      base.push(DELETE_FILE_TOOL_DEFINITION);
    }
    if (modelContextLimit > 4096) {
      if (options.memoryRetrievalEnabled !== false) {
        base.push(UPDATE_MEMORY_TOOL_DEFINITION, DELETE_MEMORY_TOOL_DEFINITION);
      }
      if (options.hasWorkspaceFiles || options.includeWorkspaceFileTool) {
        base.push(LIST_WORKSPACE_FILES_TOOL_DEFINITION);
      }
    }
    return finalize(base);
  }
  if (modelContextLimit < 1536) {
    if (options.sessionKind === 'agent' && modelContextLimit >= 1024) {
      return finalize([CREATE_FILE_TOOL_DEFINITION, EDIT_FILE_TOOL_DEFINITION]);
    }
    return [];
  }
  // On ultra-low ~2K context windows, keep a lean contextual tool subset so
  // pinned notes + indexed attachments + active tools always fit inside promptBudget.
  const hasReadable2k = options.hasAttachments || Boolean(options.hasWorkspaceFiles);
  const hasEditable =
    options.hasAttachments || options.hasGeneratedFiles || Boolean(options.hasWorkspaceFiles);
  if (hasReadable2k && hasEditable) {
    return finalize([
      READ_ATTACHED_CHUNK_TOOL_DEFINITION,
      SEARCH_ATTACHED_FILE_TOOL_DEFINITION,
      EDIT_FILE_TOOL_DEFINITION,
    ]);
  }
  if (hasReadable2k) {
    return finalize([
      READ_ATTACHED_CHUNK_TOOL_DEFINITION,
      SEARCH_ATTACHED_FILE_TOOL_DEFINITION,
      CALCULATE_TOOL_DEFINITION,
      CREATE_FILE_TOOL_DEFINITION,
    ]);
  }
  if (hasEditable) {
    return finalize([EDIT_FILE_TOOL_DEFINITION, CALCULATE_TOOL_DEFINITION]);
  }
  const defaults2k: ToolDefinition[] = [
    CREATE_FILE_TOOL_DEFINITION,
    CALCULATE_TOOL_DEFINITION,
    ...(options.memoryRetrievalEnabled !== false ? [SEARCH_MEMORY_TOOL_DEFINITION] : []),
  ];
  if (options.includeWorkspaceFileTool) {
    defaults2k.push(SAVE_WORKSPACE_FILE_TOOL_DEFINITION);
  }
  return finalize(defaults2k);
}

export function getToolPendingActivityLabel(toolName: string): string {
  switch (toolName) {
    case CREATE_FILE_TOOL_NAME:
      return 'Writing file...';
    case EDIT_FILE_TOOL_NAME:
      return 'Editing file...';
    case DELETE_FILE_TOOL_NAME:
      return 'Waiting for Files-tab delete confirmation...';
    case CALCULATE_TOOL_NAME:
      return 'Calculating...';
    case READ_ATTACHED_CHUNK_TOOL_NAME:
      return 'Reading file...';
    case SEARCH_ATTACHED_FILE_TOOL_NAME:
      return 'Searching file...';
    case LIST_WORKSPACE_FILES_TOOL_NAME:
      return 'Listing Files tab...';
    case SEARCH_MEMORY_TOOL_NAME:
      return 'Searching local memory...';
    case SAVE_MEMORY_TOOL_NAME:
      return 'Saving memory note...';
    case UPDATE_MEMORY_TOOL_NAME:
      return 'Updating memory note...';
    case DELETE_MEMORY_TOOL_NAME:
      return 'Deleting memory note...';
    case SAVE_WORKSPACE_FILE_TOOL_NAME:
      return 'Saving to Files tab...';
    case RUN_CODE_TOOL_NAME:
      return 'Running code in offline sandbox...';
    case QUERY_TABLE_TOOL_NAME:
      return 'Querying table data...';
    case COMPARE_FILES_TOOL_NAME:
      return 'Comparing files...';
    case WEB_SEARCH_TOOL_NAME:
      return 'Searching the web...';
    case FETCH_WEBPAGE_TOOL_NAME:
      return 'Reading webpage...';
    case GENERATE_IMAGE_TOOL_NAME:
      return 'Generating local image...';
    case 'list_files':
      return 'Listing project files...';
    case 'find_files':
      return 'Finding matching files...';
    case 'file_outline':
      return 'Outlining file symbols...';
    case 'read_file_lines':
      return 'Reading project file...';
    case 'read_files_batch':
      return 'Reading multiple project files...';
    case 'search_in_files':
      return 'Searching project files...';
    case 'write_project_file':
      return 'Waiting for write confirmation...';
    case 'edit_project_file':
      return 'Preparing surgical file edit...';
    case 'delete_project_file':
      return 'Waiting for delete confirmation...';
    case 'delete_directory':
      return 'Waiting for directory delete confirmation...';
    case 'create_directory':
      return 'Waiting for directory confirmation...';
    case 'move_project_file':
      return 'Waiting for move confirmation...';
    case 'copy_project_file':
      return 'Waiting for copy confirmation...';
    case 'git_status':
      return 'Checking Git status...';
    case 'git_diff':
      return 'Reading Git diff...';
    case 'git_log':
      return 'Reading Git history...';
    case 'swarm':
      return 'Preparing subagent...';
    case 'inspect_media':
      return 'Inspecting file metadata...';
    case 'revert_project_changes':
      return 'Waiting for rollback confirmation...';
    case 'run_check':
      return 'Waiting for check approval...';
    case 'update_plan':
      return 'Updating execution plan...';
    default:
      return toolName.startsWith('mcp_') ? `Running MCP ${toolName}...` : `Running ${toolName}...`;
  }
}

export function shouldIndexAttachedFile(content: string): boolean {
  return (
    countLines(content) > ATTACHED_FILE_INDEX_LINE_THRESHOLD ||
    content.length > ATTACHED_FILE_INDEX_CHAR_THRESHOLD
  );
}

export function formatAttachedFileForPrompt(file: AttachedFileInput): {
  promptBlock: string;
  isIndexed: boolean;
} {
  if (shouldIndexAttachedFile(file.content)) {
    return {
      isIndexed: true,
      promptBlock: `[Attached local file index — use ${SEARCH_ATTACHED_FILE_TOOL_NAME} to search keywords or ${READ_ATTACHED_CHUNK_TOOL_NAME} to read line ranges]\n${buildAttachedFileIndex(file.name, file.content)}`,
    };
  }
  return {
    isIndexed: false,
    promptBlock: `[Attached local file: ${file.name}]\n${file.content}`,
  };
}

// ---------------------------------------------------------------------------
// 1. Safe deterministic `calculate` evaluator (pure recursive-descent parser)
// ---------------------------------------------------------------------------

type MathToken =
  | { type: 'number'; value: number }
  | { type: 'ident'; value: string; fromMathNs?: boolean }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '%' | '**' | '^' }
  | { type: 'bang' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

const SAFE_MATH_NAMESPACES = new Set(['Math', 'math', 'np']);

function normalizeUnicodeMathInput(raw: string): string {
  return raw
    .replace(/[×·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/[−–]/g, '-')
    .replace(/π/g, ' pi ')
    .replace(/τ/g, ' tau ')
    .replace(/φ/g, ' phi ')
    .replace(/√/g, ' sqrt ');
}

function tokenizeMathExpression(rawInput: string): MathToken[] {
  const input = normalizeUnicodeMathInput(rawInput);
  const tokens: MathToken[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if ((ch >= '0' && ch <= '9') || ch === '.') {
      const slice = input.slice(i);
      const match = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(slice);
      if (!match) {
        throw new Error(`Invalid number literal near '${slice.slice(0, 12)}'.`);
      }
      const num = Number(match[0]);
      if (!Number.isFinite(num)) {
        throw new Error(`Numeric literal '${match[0]}' is out of range.`);
      }
      tokens.push({ type: 'number', value: num });
      i += match[0].length;
      continue;
    }

    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      const slice = input.slice(i);
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(slice);
      if (!match) {
        throw new Error(`Invalid identifier near '${slice.slice(0, 12)}'.`);
      }
      const ident = match[0];
      i += ident.length;

      // Support safe Math.log / math.log10 / np.log2 prefixes without allowing arbitrary property access
      if (SAFE_MATH_NAMESPACES.has(ident) && input[i] === '.') {
        const memberSlice = input.slice(i + 1);
        const memberMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(memberSlice);
        if (memberMatch) {
          tokens.push({ type: 'ident', value: memberMatch[0], fromMathNs: true });
          i += 1 + memberMatch[0].length;
          continue;
        }
      }

      tokens.push({ type: 'ident', value: ident });
      continue;
    }

    if (ch === '*' && input[i + 1] === '*') {
      tokens.push({ type: 'op', value: '**' });
      i += 2;
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '%' || ch === '^') {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    if (ch === '!') {
      tokens.push({ type: 'bang' });
      i += 1;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }

    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i += 1;
      continue;
    }

    throw new Error(`Unsupported character '${ch}' in math expression.`);
  }

  return tokens;
}

function assertFiniteResult(value: number, context: string): number {
  if (!Number.isFinite(value)) {
    throw new Error(`${context} resulted in a non-finite number.`);
  }
  return Object.is(value, -0) ? 0 : value;
}

function computeFactorial(n: number): number {
  if (!Number.isInteger(n) || n < 0) {
    throw new Error('Factorial requires a non-negative integer.');
  }
  if (n > 170) {
    throw new Error('Factorial input exceeds maximum finite range (170).');
  }
  let acc = 1;
  for (let i = 2; i <= n; i += 1) {
    acc *= i;
  }
  return assertFiniteResult(acc, 'factorial');
}

function computeGcd(a: number, b: number): number {
  if (!Number.isInteger(a) || !Number.isInteger(b)) {
    throw new Error('gcd requires integer arguments.');
  }
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x;
}

const UNARY_BARE_FUNCTIONS = new Set([
  'sqrt',
  'cbrt',
  'abs',
  'sign',
  'round',
  'floor',
  'ceil',
  'trunc',
  'log',
  'log10',
  'log_10',
  'lg',
  'log2',
  'log_2',
  'lb',
  'ln',
  'log1p',
  'exp',
  'expm1',
  'exp2',
  'pow10',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'sinh',
  'cosh',
  'tanh',
  'asinh',
  'acosh',
  'atanh',
  'deg',
  'degrees',
  'rad',
  'radians',
  'factorial',
  'fact',
]);

const MATH_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  phi: (1 + Math.sqrt(5)) / 2,
  ln2: Math.LN2,
  ln10: Math.LN10,
  log2e: Math.LOG2E,
  log10e: Math.LOG10E,
  sqrt2: Math.SQRT2,
  sqrt1_2: Math.SQRT1_2,
};

function evaluateMathFunction(name: string, args: number[], fromMathNs = false): number {
  const fn = name.toLowerCase();

  const requireArity = (expected: number): void => {
    if (args.length !== expected) {
      throw new Error(`Function '${fn}' expects ${expected} argument(s), got ${args.length}.`);
    }
  };

  switch (fn) {
    case 'sqrt': {
      requireArity(1);
      if (args[0] < 0) {
        throw new Error('sqrt requires a non-negative argument.');
      }
      return assertFiniteResult(Math.sqrt(args[0]), 'sqrt');
    }
    case 'cbrt':
      requireArity(1);
      return assertFiniteResult(Math.cbrt(args[0]), 'cbrt');
    case 'root': {
      requireArity(2);
      const [x, n] = args;
      if (n === 0) throw new Error('root degree cannot be 0.');
      if (x < 0 && (!Number.isInteger(n) || Math.abs(n % 2) !== 1)) {
        throw new Error('Even root of a negative number is not real.');
      }
      const res = x < 0 ? -Math.pow(-x, 1 / n) : Math.pow(x, 1 / n);
      return assertFiniteResult(res, 'root');
    }
    case 'abs':
      requireArity(1);
      return assertFiniteResult(Math.abs(args[0]), 'abs');
    case 'sign':
      requireArity(1);
      return assertFiniteResult(Math.sign(args[0]), 'sign');
    case 'round': {
      if (args.length < 1 || args.length > 2) {
        throw new Error(`Function 'round' expects 1 or 2 arguments, got ${args.length}.`);
      }
      if (args.length === 1) {
        return assertFiniteResult(Math.round(args[0]), 'round');
      }
      const digits = args[1];
      if (!Number.isInteger(digits) || digits < 0 || digits > 15) {
        throw new Error('round second argument (digits) must be an integer between 0 and 15.');
      }
      const factor = Math.pow(10, digits);
      return assertFiniteResult(Math.round(args[0] * factor) / factor, 'round');
    }
    case 'floor':
      requireArity(1);
      return assertFiniteResult(Math.floor(args[0]), 'floor');
    case 'ceil':
      requireArity(1);
      return assertFiniteResult(Math.ceil(args[0]), 'ceil');
    case 'trunc':
      requireArity(1);
      return assertFiniteResult(Math.trunc(args[0]), 'trunc');
    case 'mod': {
      requireArity(2);
      if (args[1] === 0) throw new Error('Modulo by zero.');
      return assertFiniteResult(((args[0] % args[1]) + args[1]) % args[1], 'mod');
    }
    case 'clamp': {
      requireArity(3);
      const [x, lo, hi] = args;
      if (lo > hi) throw new Error('clamp min cannot exceed max.');
      return assertFiniteResult(Math.min(hi, Math.max(lo, x)), 'clamp');
    }
    case 'min':
      if (args.length < 1) {
        throw new Error('Function "min" requires at least 1 argument.');
      }
      return assertFiniteResult(Math.min(...args), 'min');
    case 'max':
      if (args.length < 1) {
        throw new Error('Function "max" requires at least 1 argument.');
      }
      return assertFiniteResult(Math.max(...args), 'max');
    case 'sum':
      if (args.length < 1) throw new Error('Function "sum" requires at least 1 argument.');
      return assertFiniteResult(
        args.reduce((a, b) => a + b, 0),
        'sum',
      );
    case 'avg':
    case 'mean':
      if (args.length < 1) throw new Error(`Function "${fn}" requires at least 1 argument.`);
      return assertFiniteResult(args.reduce((a, b) => a + b, 0) / args.length, fn);
    case 'median': {
      if (args.length < 1) throw new Error('Function "median" requires at least 1 argument.');
      const sorted = [...args].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const med = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      return assertFiniteResult(med, 'median');
    }
    case 'pow':
      requireArity(2);
      return assertFiniteResult(Math.pow(args[0], args[1]), 'pow');
    case 'hypot':
      if (args.length < 1) throw new Error('Function "hypot" requires at least 1 argument.');
      return assertFiniteResult(Math.hypot(...args), 'hypot');
    case 'exp':
      requireArity(1);
      return assertFiniteResult(Math.exp(args[0]), 'exp');
    case 'expm1':
      requireArity(1);
      return assertFiniteResult(Math.expm1(args[0]), 'expm1');
    case 'exp2':
      requireArity(1);
      return assertFiniteResult(Math.pow(2, args[0]), 'exp2');
    case 'pow10':
      requireArity(1);
      return assertFiniteResult(Math.pow(10, args[0]), 'pow10');
    case 'log':
    case 'logb': {
      if (args.length < 1 || args.length > 2) {
        throw new Error(`Function '${fn}' expects 1 or 2 arguments, got ${args.length}.`);
      }
      if (args[0] <= 0) {
        throw new Error(`${fn} requires a positive argument.`);
      }
      if (args.length === 1) {
        // Math.log(x) / math.log(x) in JS & Python is natural log; bare log(x) is base 10
        return assertFiniteResult(fromMathNs ? Math.log(args[0]) : Math.log10(args[0]), fn);
      }
      const base = args[1];
      if (base <= 0 || base === 1) {
        throw new Error('log base must be positive and not equal to 1.');
      }
      const rawLog = Math.log(args[0]) / Math.log(base);
      const nearestInt = Math.round(rawLog);
      const snapped =
        Math.abs(rawLog - nearestInt) <= 1e-13 * Math.max(1, Math.abs(nearestInt))
          ? nearestInt
          : rawLog;
      return assertFiniteResult(snapped, fn);
    }
    case 'log10':
    case 'log_10':
    case 'lg': {
      requireArity(1);
      if (args[0] <= 0) {
        throw new Error(`${fn} requires a positive argument.`);
      }
      return assertFiniteResult(Math.log10(args[0]), fn);
    }
    case 'log2':
    case 'log_2':
    case 'lb': {
      requireArity(1);
      if (args[0] <= 0) {
        throw new Error(`${fn} requires a positive argument.`);
      }
      return assertFiniteResult(Math.log2(args[0]), fn);
    }
    case 'ln': {
      requireArity(1);
      if (args[0] <= 0) {
        throw new Error('ln requires a positive argument.');
      }
      return assertFiniteResult(Math.log(args[0]), 'ln');
    }
    case 'log1p': {
      requireArity(1);
      if (args[0] <= -1) {
        throw new Error('log1p requires an argument > -1.');
      }
      return assertFiniteResult(Math.log1p(args[0]), 'log1p');
    }
    case 'sin':
      requireArity(1);
      return assertFiniteResult(Math.sin(args[0]), 'sin');
    case 'cos':
      requireArity(1);
      return assertFiniteResult(Math.cos(args[0]), 'cos');
    case 'tan':
      requireArity(1);
      return assertFiniteResult(Math.tan(args[0]), 'tan');
    case 'asin': {
      requireArity(1);
      if (args[0] < -1 || args[0] > 1) throw new Error('asin argument must be between -1 and 1.');
      return assertFiniteResult(Math.asin(args[0]), 'asin');
    }
    case 'acos': {
      requireArity(1);
      if (args[0] < -1 || args[0] > 1) throw new Error('acos argument must be between -1 and 1.');
      return assertFiniteResult(Math.acos(args[0]), 'acos');
    }
    case 'atan':
      requireArity(1);
      return assertFiniteResult(Math.atan(args[0]), 'atan');
    case 'atan2':
      requireArity(2);
      return assertFiniteResult(Math.atan2(args[0], args[1]), 'atan2');
    case 'sinh':
      requireArity(1);
      return assertFiniteResult(Math.sinh(args[0]), 'sinh');
    case 'cosh':
      requireArity(1);
      return assertFiniteResult(Math.cosh(args[0]), 'cosh');
    case 'tanh':
      requireArity(1);
      return assertFiniteResult(Math.tanh(args[0]), 'tanh');
    case 'asinh':
      requireArity(1);
      return assertFiniteResult(Math.asinh(args[0]), 'asinh');
    case 'acosh': {
      requireArity(1);
      if (args[0] < 1) throw new Error('acosh requires an argument >= 1.');
      return assertFiniteResult(Math.acosh(args[0]), 'acosh');
    }
    case 'atanh': {
      requireArity(1);
      if (args[0] <= -1 || args[0] >= 1) throw new Error('atanh requires -1 < x < 1.');
      return assertFiniteResult(Math.atanh(args[0]), 'atanh');
    }
    case 'deg':
    case 'degrees':
      requireArity(1);
      return assertFiniteResult((args[0] * 180) / Math.PI, fn);
    case 'rad':
    case 'radians':
      requireArity(1);
      return assertFiniteResult((args[0] * Math.PI) / 180, fn);
    case 'factorial':
    case 'fact':
      requireArity(1);
      return computeFactorial(args[0]);
    case 'comb':
    case 'ncr': {
      requireArity(2);
      const [n, k] = args;
      if (!Number.isInteger(n) || !Number.isInteger(k) || n < 0 || k < 0 || k > n) {
        throw new Error(`${fn} requires integers 0 <= k <= n.`);
      }
      const kk = Math.min(k, n - k);
      let num = 1;
      for (let i = 1; i <= kk; i += 1) {
        num = (num * (n - kk + i)) / i;
      }
      return assertFiniteResult(Math.round(num), fn);
    }
    case 'perm':
    case 'npr': {
      requireArity(2);
      const [n, k] = args;
      if (!Number.isInteger(n) || !Number.isInteger(k) || n < 0 || k < 0 || k > n) {
        throw new Error(`${fn} requires integers 0 <= k <= n.`);
      }
      let num = 1;
      for (let i = 0; i < k; i += 1) {
        num *= n - i;
      }
      return assertFiniteResult(num, fn);
    }
    case 'gcd':
      if (args.length < 2) throw new Error('gcd requires at least 2 integer arguments.');
      return args.slice(1).reduce((acc, cur) => computeGcd(acc, cur), computeGcd(args[0], args[0]));
    case 'lcm': {
      if (args.length < 2) throw new Error('lcm requires at least 2 integer arguments.');
      const lcmTwo = (a: number, b: number): number => {
        if (!Number.isInteger(a) || !Number.isInteger(b)) {
          throw new Error('lcm requires integer arguments.');
        }
        if (a === 0 || b === 0) return 0;
        return assertFiniteResult(Math.abs((a / computeGcd(a, b)) * b), 'lcm');
      };
      return args.slice(1).reduce((acc, cur) => lcmTwo(acc, cur), lcmTwo(args[0], args[0]));
    }
    default:
      throw new Error(`Unknown function '${name}'.`);
  }
}

class MathParser {
  private readonly tokens: MathToken[];
  private pos = 0;
  private depth = 0;

  constructor(tokens: MathToken[]) {
    this.tokens = tokens;
  }

  private peek(): MathToken | undefined {
    return this.tokens[this.pos];
  }

  private consume(): MathToken | undefined {
    const tok = this.tokens[this.pos];
    this.pos += 1;
    return tok;
  }

  private enterDepth(): void {
    this.depth += 1;
    if (this.depth > MAX_MATH_NESTING_DEPTH) {
      throw new Error(`Expression exceeds maximum nesting depth (${MAX_MATH_NESTING_DEPTH}).`);
    }
  }

  private exitDepth(): void {
    this.depth -= 1;
  }

  parse(): number {
    if (this.tokens.length === 0) {
      throw new Error('Empty math expression.');
    }
    const value = this.parseAddSub();
    const trailing = this.peek();
    if (trailing) {
      throw new Error(`Unexpected token '${this.describeToken(trailing)}' in expression.`);
    }
    return assertFiniteResult(value, 'Calculation');
  }

  private describeToken(tok: MathToken): string {
    switch (tok.type) {
      case 'number':
        return String(tok.value);
      case 'ident':
        return tok.value;
      case 'op':
        return tok.value;
      case 'bang':
        return '!';
      case 'lparen':
        return '(';
      case 'rparen':
        return ')';
      case 'comma':
        return ',';
    }
  }

  private parseAddSub(): number {
    let left = this.parseMulDivMod();
    while (true) {
      const tok = this.peek();
      if (tok?.type === 'op' && (tok.value === '+' || tok.value === '-')) {
        this.consume();
        const right = this.parseMulDivMod();
        left = assertFiniteResult(tok.value === '+' ? left + right : left - right, 'Arithmetic');
      } else {
        break;
      }
    }
    return left;
  }

  private parseMulDivMod(): number {
    let left = this.parseUnary();
    while (true) {
      const tok = this.peek();
      if (tok?.type === 'op' && (tok.value === '*' || tok.value === '/' || tok.value === '%')) {
        this.consume();
        const right = this.parseUnary();
        if (tok.value === '*') {
          left = assertFiniteResult(left * right, 'Multiplication');
        } else if (tok.value === '/') {
          if (right === 0) {
            throw new Error('Division by zero.');
          }
          left = assertFiniteResult(left / right, 'Division');
        } else {
          if (right === 0) {
            throw new Error('Modulo by zero.');
          }
          left = assertFiniteResult(left % right, 'Modulo');
        }
      } else if (tok && (tok.type === 'lparen' || tok.type === 'ident' || tok.type === 'number')) {
        // Implicit multiplication (e.g., 2pi, 3(4+5), (1+2)(3+4), 2sqrt(9))
        const right = this.parseUnary();
        left = assertFiniteResult(left * right, 'Multiplication');
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): number {
    const tok = this.peek();
    if (tok?.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      this.consume();
      this.enterDepth();
      try {
        const operand = this.parseUnary();
        return assertFiniteResult(tok.value === '-' ? -operand : operand, 'Unary operation');
      } finally {
        this.exitDepth();
      }
    }
    return this.parsePower();
  }

  private parsePower(): number {
    const base = this.parsePostfix();
    const tok = this.peek();
    if (tok?.type === 'op' && (tok.value === '**' || tok.value === '^')) {
      this.consume();
      this.enterDepth();
      try {
        const exponent = this.parseUnary();
        return assertFiniteResult(Math.pow(base, exponent), 'Exponentiation');
      } finally {
        this.exitDepth();
      }
    }
    return base;
  }

  private parsePostfix(): number {
    let value = this.parsePrimary();
    while (this.peek()?.type === 'bang') {
      this.consume();
      value = computeFactorial(value);
    }
    return value;
  }

  private parsePrimary(): number {
    const tok = this.peek();
    if (!tok) {
      throw new Error('Unexpected end of expression.');
    }

    if (tok.type === 'number') {
      this.consume();
      return tok.value;
    }

    if (tok.type === 'ident') {
      this.consume();
      if (this.peek()?.type === 'lparen') {
        this.consume();
        this.enterDepth();
        try {
          const fnArgs: number[] = [];
          if (this.peek()?.type !== 'rparen') {
            fnArgs.push(this.parseAddSub());
            while (this.peek()?.type === 'comma') {
              this.consume();
              fnArgs.push(this.parseAddSub());
            }
          }
          const closing = this.consume();
          if (closing?.type !== 'rparen') {
            throw new Error(`Expected ')' after arguments to '${tok.value}'.`);
          }
          return evaluateMathFunction(tok.value, fnArgs, Boolean(tok.fromMathNs));
        } finally {
          this.exitDepth();
        }
      }

      const lower = tok.value.toLowerCase();
      if (lower in MATH_CONSTANTS) {
        return MATH_CONSTANTS[lower];
      }
      // Support bare unary function calls without parens (e.g. "log 100", "ln 10", "sqrt 16")
      const next = this.peek();
      if (
        UNARY_BARE_FUNCTIONS.has(lower) &&
        next &&
        (next.type === 'number' ||
          next.type === 'ident' ||
          next.type === 'lparen' ||
          (next.type === 'op' && (next.value === '+' || next.value === '-')))
      ) {
        this.enterDepth();
        try {
          const arg = this.parseUnary();
          return evaluateMathFunction(tok.value, [arg], Boolean(tok.fromMathNs));
        } finally {
          this.exitDepth();
        }
      }
      throw new Error(`Unknown identifier '${tok.value}'.`);
    }

    if (tok.type === 'lparen') {
      this.consume();
      this.enterDepth();
      try {
        const inner = this.parseAddSub();
        const closing = this.consume();
        if (closing?.type !== 'rparen') {
          throw new Error("Expected closing ')'.");
        }
        return inner;
      } finally {
        this.exitDepth();
      }
    }

    throw new Error(`Unexpected token '${this.describeToken(tok)}' in expression.`);
  }
}

export function evaluateSafeMathExpression(expression: string): number {
  const trimmed = expression.trim();
  if (!trimmed) {
    throw new Error('calculate (mode="math") requires a non-empty "expression" string.');
  }
  if (trimmed.length > MAX_MATH_EXPRESSION_LENGTH) {
    throw new Error(`Math expression exceeds ${MAX_MATH_EXPRESSION_LENGTH} character limit.`);
  }
  const tokens = tokenizeMathExpression(trimmed);
  const parser = new MathParser(tokens);
  return parser.parse();
}

function formatCalculatedNumber(value: number): string {
  if (Number.isInteger(value)) {
    return String(value);
  }
  const snapped = Number(value.toPrecision(14));
  if (Math.abs(value - snapped) <= 1e-13 * Math.max(1, Math.abs(value))) {
    return String(snapped);
  }
  return String(value);
}

function makeCalculateError(mode: CalculateMode, error: string): CalculateToolResult {
  return {
    ok: false,
    status: 'error',
    mode,
    error,
    toolResultJson: JSON.stringify({ status: 'error', error }),
  };
}

function makeCalculateSuccess(
  mode: CalculateMode,
  result: unknown,
  formatted: string,
): CalculateToolResult {
  return {
    ok: true,
    status: 'ok',
    mode,
    result,
    formatted,
    toolResultJson: JSON.stringify({ status: 'ok', result, formatted }),
  };
}

function parseStrictDateMs(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    const utcMs = Date.UTC(year, month - 1, day);
    const check = new Date(utcMs);
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      return null;
    }
    return utcMs;
  }

  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

export function detectUnsafeRegexPattern(pattern: string): string | null {
  const MAX_QUANTIFIERS = 30;
  let quantifierCount = 0;
  let inCharClass = false;
  let escaped = false;

  interface GroupFrame {
    startIdx: number;
    hasQuantifier: boolean;
    hasAlternation: boolean;
    hasBackref: boolean;
    branches: string[];
    currentBranchStart: number;
  }

  const stack: GroupFrame[] = [];

  const readQuantifierAt = (idx: number): { endIdx: number; isRepeating: boolean } | null => {
    const c = pattern[idx];
    if (c === '*' || c === '+') {
      const next = pattern[idx + 1] === '?' ? idx + 2 : idx + 1;
      return { endIdx: next, isRepeating: true };
    }
    if (c === '?') {
      const next = pattern[idx + 1] === '?' ? idx + 2 : idx + 1;
      return { endIdx: next, isRepeating: false };
    }
    if (c === '{') {
      const match = /^\{(\d+)(?:,(\d*))?\}\??/.exec(pattern.slice(idx));
      if (match) {
        const min = Number(match[1]);
        const hasComma = match[0].includes(',');
        const maxStr = match[2];
        const max = !hasComma ? min : maxStr === '' ? Infinity : Number(maxStr);
        return { endIdx: idx + match[0].length, isRepeating: max > 1 };
      }
    }
    return null;
  };

  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      const next = pattern[i + 1];
      if (!inCharClass && next && next >= '1' && next <= '9' && stack.length > 0) {
        stack[stack.length - 1].hasBackref = true;
      }
      escaped = true;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === '(') {
      let bodyStart = i + 1;
      if (pattern[bodyStart] === '?') {
        if (
          pattern.startsWith('?:', bodyStart) ||
          pattern.startsWith('?=', bodyStart) ||
          pattern.startsWith('?!', bodyStart)
        ) {
          bodyStart += 2;
        } else if (
          pattern.startsWith('?<=', bodyStart) ||
          pattern.startsWith('?<!', bodyStart)
        ) {
          bodyStart += 3;
        } else if (pattern[bodyStart + 1] === '<') {
          const closeName = pattern.indexOf('>', bodyStart + 2);
          if (closeName !== -1) bodyStart = closeName + 1;
        }
      }
      stack.push({
        startIdx: i,
        hasQuantifier: false,
        hasAlternation: false,
        hasBackref: false,
        branches: [],
        currentBranchStart: bodyStart,
      });
      continue;
    }
    if (ch === '|' && stack.length > 0) {
      const top = stack[stack.length - 1];
      top.hasAlternation = true;
      top.branches.push(pattern.slice(top.currentBranchStart, i));
      top.currentBranchStart = i + 1;
      continue;
    }
    if (ch === ')' && stack.length > 0) {
      const closed = stack.pop()!;
      closed.branches.push(pattern.slice(closed.currentBranchStart, i));
      const quant = readQuantifierAt(i + 1);
      if (quant) {
        quantifierCount += 1;
        if (quantifierCount > MAX_QUANTIFIERS) {
          return `Regex pattern exceeds maximum complexity (${MAX_QUANTIFIERS} quantifiers).`;
        }
        if (quant.isRepeating) {
          if (closed.hasQuantifier) {
            return 'Unsafe regex pattern rejected: nested quantifiers can cause catastrophic backtracking.';
          }
          if (closed.hasBackref) {
            return 'Unsafe regex pattern rejected: backreference inside a repeated group.';
          }
          if (closed.hasAlternation) {
            const normalized = closed.branches.map((b) => b.trim());
            const hasEmptyBranch = normalized.some((b) => b.length === 0);
            if (hasEmptyBranch) {
              return 'Unsafe regex pattern rejected: empty alternation inside a repeated group.';
            }
            for (let a = 0; a < normalized.length; a += 1) {
              for (let b = a + 1; b < normalized.length; b += 1) {
                const ba = normalized[a];
                const bb = normalized[b];
                if (
                  ba === bb ||
                  ba.startsWith(bb) ||
                  bb.startsWith(ba) ||
                  ba.includes('.') ||
                  bb.includes('.') ||
                  /\\[wdsWDS]/.test(ba) ||
                  /\\[wdsWDS]/.test(bb)
                ) {
                  return 'Unsafe regex pattern rejected: overlapping alternation inside a repeated group.';
                }
              }
            }
          }
        }
        if (stack.length > 0 && quant.isRepeating) {
          stack[stack.length - 1].hasQuantifier = true;
        }
        i = quant.endIdx - 1;
      } else if (stack.length > 0 && closed.hasQuantifier) {
        stack[stack.length - 1].hasQuantifier = true;
      }
      continue;
    }
    const quant = readQuantifierAt(i);
    if (quant) {
      quantifierCount += 1;
      if (quantifierCount > MAX_QUANTIFIERS) {
        return `Regex pattern exceeds maximum complexity (${MAX_QUANTIFIERS} quantifiers).`;
      }
      if (quant.isRepeating && stack.length > 0) {
        stack[stack.length - 1].hasQuantifier = true;
      }
      i = quant.endIdx - 1;
    }
  }

  return null;
}

const MATH_EXPR_ALIAS_KEYS = [
  'expression',
  'expr',
  'input',
  'formula',
  'equation',
  'query',
  'calculation',
  'math',
] as const;

const UNIT_CONVERSION_TABLE: Record<
  string,
  { group: 'length' | 'mass' | 'data' | 'time' | 'angle' | 'temp'; factor: number; label: string }
> = {
  // Length -> meters
  mm: { group: 'length', factor: 0.001, label: 'mm' },
  millimeter: { group: 'length', factor: 0.001, label: 'mm' },
  millimeters: { group: 'length', factor: 0.001, label: 'mm' },
  cm: { group: 'length', factor: 0.01, label: 'cm' },
  centimeter: { group: 'length', factor: 0.01, label: 'cm' },
  centimeters: { group: 'length', factor: 0.01, label: 'cm' },
  m: { group: 'length', factor: 1, label: 'm' },
  meter: { group: 'length', factor: 1, label: 'm' },
  meters: { group: 'length', factor: 1, label: 'm' },
  km: { group: 'length', factor: 1000, label: 'km' },
  kilometer: { group: 'length', factor: 1000, label: 'km' },
  kilometers: { group: 'length', factor: 1000, label: 'km' },
  in: { group: 'length', factor: 0.0254, label: 'in' },
  inch: { group: 'length', factor: 0.0254, label: 'in' },
  inches: { group: 'length', factor: 0.0254, label: 'in' },
  ft: { group: 'length', factor: 0.3048, label: 'ft' },
  foot: { group: 'length', factor: 0.3048, label: 'ft' },
  feet: { group: 'length', factor: 0.3048, label: 'ft' },
  yd: { group: 'length', factor: 0.9144, label: 'yd' },
  yard: { group: 'length', factor: 0.9144, label: 'yd' },
  yards: { group: 'length', factor: 0.9144, label: 'yd' },
  mi: { group: 'length', factor: 1609.344, label: 'mi' },
  mile: { group: 'length', factor: 1609.344, label: 'mi' },
  miles: { group: 'length', factor: 1609.344, label: 'mi' },
  nmi: { group: 'length', factor: 1852, label: 'nmi' },
  // Mass -> grams
  mg: { group: 'mass', factor: 0.001, label: 'mg' },
  g: { group: 'mass', factor: 1, label: 'g' },
  gram: { group: 'mass', factor: 1, label: 'g' },
  grams: { group: 'mass', factor: 1, label: 'g' },
  kg: { group: 'mass', factor: 1000, label: 'kg' },
  kilogram: { group: 'mass', factor: 1000, label: 'kg' },
  kilograms: { group: 'mass', factor: 1000, label: 'kg' },
  t: { group: 'mass', factor: 1_000_000, label: 't' },
  tonne: { group: 'mass', factor: 1_000_000, label: 't' },
  oz: { group: 'mass', factor: 28.349523125, label: 'oz' },
  ounce: { group: 'mass', factor: 28.349523125, label: 'oz' },
  ounces: { group: 'mass', factor: 28.349523125, label: 'oz' },
  lb: { group: 'mass', factor: 453.59237, label: 'lb' },
  lbs: { group: 'mass', factor: 453.59237, label: 'lb' },
  pound: { group: 'mass', factor: 453.59237, label: 'lb' },
  pounds: { group: 'mass', factor: 453.59237, label: 'lb' },
  // Data -> bytes
  bit: { group: 'data', factor: 0.125, label: 'bit' },
  bits: { group: 'data', factor: 0.125, label: 'bit' },
  b: { group: 'data', factor: 1, label: 'B' },
  byte: { group: 'data', factor: 1, label: 'B' },
  bytes: { group: 'data', factor: 1, label: 'B' },
  kb: { group: 'data', factor: 1000, label: 'KB' },
  mb: { group: 'data', factor: 1_000_000, label: 'MB' },
  gb: { group: 'data', factor: 1_000_000_000, label: 'GB' },
  tb: { group: 'data', factor: 1_000_000_000_000, label: 'TB' },
  kib: { group: 'data', factor: 1024, label: 'KiB' },
  mib: { group: 'data', factor: 1024 ** 2, label: 'MiB' },
  gib: { group: 'data', factor: 1024 ** 3, label: 'GiB' },
  tib: { group: 'data', factor: 1024 ** 4, label: 'TiB' },
  // Time -> seconds
  ms: { group: 'time', factor: 0.001, label: 'ms' },
  s: { group: 'time', factor: 1, label: 's' },
  sec: { group: 'time', factor: 1, label: 's' },
  secs: { group: 'time', factor: 1, label: 's' },
  second: { group: 'time', factor: 1, label: 's' },
  seconds: { group: 'time', factor: 1, label: 's' },
  min: { group: 'time', factor: 60, label: 'min' },
  mins: { group: 'time', factor: 60, label: 'min' },
  minute: { group: 'time', factor: 60, label: 'min' },
  minutes: { group: 'time', factor: 60, label: 'min' },
  h: { group: 'time', factor: 3600, label: 'h' },
  hr: { group: 'time', factor: 3600, label: 'h' },
  hrs: { group: 'time', factor: 3600, label: 'h' },
  hour: { group: 'time', factor: 3600, label: 'h' },
  hours: { group: 'time', factor: 3600, label: 'h' },
  d: { group: 'time', factor: 86400, label: 'd' },
  day: { group: 'time', factor: 86400, label: 'd' },
  days: { group: 'time', factor: 86400, label: 'd' },
  wk: { group: 'time', factor: 604800, label: 'wk' },
  week: { group: 'time', factor: 604800, label: 'wk' },
  weeks: { group: 'time', factor: 604800, label: 'wk' },
  // Angle -> radians
  rad: { group: 'angle', factor: 1, label: 'rad' },
  radian: { group: 'angle', factor: 1, label: 'rad' },
  radians: { group: 'angle', factor: 1, label: 'rad' },
  deg: { group: 'angle', factor: Math.PI / 180, label: 'deg' },
  degree: { group: 'angle', factor: Math.PI / 180, label: 'deg' },
  degrees: { group: 'angle', factor: Math.PI / 180, label: 'deg' },
  turn: { group: 'angle', factor: Math.PI * 2, label: 'turn' },
  // Temperature (handled specially)
  c: { group: 'temp', factor: 1, label: 'C' },
  celsius: { group: 'temp', factor: 1, label: 'C' },
  f: { group: 'temp', factor: 1, label: 'F' },
  fahrenheit: { group: 'temp', factor: 1, label: 'F' },
  k: { group: 'temp', factor: 1, label: 'K' },
  kelvin: { group: 'temp', factor: 1, label: 'K' },
};

function parseBaseSpecifier(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 2 && raw <= 36) {
    return raw;
  }
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase();
    if (/^\d+$/.test(clean)) {
      const n = Number(clean);
      if (n >= 2 && n <= 36) return n;
    }
    if (clean === 'bin' || clean === 'binary') return 2;
    if (clean === 'oct' || clean === 'octal') return 8;
    if (clean === 'dec' || clean === 'decimal') return 10;
    if (clean === 'hex' || clean === 'hexadecimal') return 16;
  }
  return null;
}

function buildMathExpressionFromArgs(
  args: Record<string, unknown>,
  modeOverrideFn?: string,
): string {
  for (const key of MATH_EXPR_ALIAS_KEYS) {
    const val = args[key];
    if (typeof val === 'string' && val.trim()) {
      const trimmed = val.trim();
      if (
        modeOverrideFn &&
        !/[()+\-*/%^!]/.test(trimmed) &&
        !/^(?:log|log10|log2|ln|sqrt)\b/i.test(trimmed)
      ) {
        if (
          (modeOverrideFn === 'log' || modeOverrideFn === 'logb') &&
          (typeof args.base === 'number' || typeof args.base === 'string')
        ) {
          return `log(${trimmed}, ${String(args.base)})`;
        }
        return `${modeOverrideFn}(${trimmed})`;
      }
      return trimmed;
    }
  }

  const numericOperand =
    typeof args.value === 'number' && Number.isFinite(args.value)
      ? String(args.value)
      : typeof args.value === 'string' && args.value.trim()
        ? args.value.trim()
        : typeof args.x === 'number' && Number.isFinite(args.x)
          ? String(args.x)
          : typeof args.x === 'string' && args.x.trim()
            ? args.x.trim()
            : typeof args.number === 'number' && Number.isFinite(args.number)
              ? String(args.number)
              : typeof args.number === 'string' && args.number.trim()
                ? args.number.trim()
                : '';

  const opName =
    modeOverrideFn ??
    (typeof args.operation === 'string'
      ? args.operation.trim().toLowerCase()
      : typeof args.fn === 'string'
        ? args.fn.trim().toLowerCase()
        : typeof args.func === 'string'
          ? args.func.trim().toLowerCase()
          : '');

  if (numericOperand && opName) {
    if (
      (opName === 'log' || opName === 'logarithm' || opName === 'logb') &&
      (typeof args.base === 'number' || typeof args.base === 'string')
    ) {
      return `log(${numericOperand}, ${String(args.base)})`;
    }
    const normalizedOp = opName === 'logarithm' ? 'log' : opName;
    return `${normalizedOp}(${numericOperand})`;
  }

  return numericOperand;
}

export function executeCalculateTool(rawArguments: string): CalculateToolResult {
  const args = parseToolArgumentsJson(rawArguments);
  if (!args) {
    return makeCalculateError(
      'math',
      'Invalid JSON arguments for calculate. Provide an object with mode and parameters.',
    );
  }

  const rawModeVal = args.mode === undefined ? 'math' : args.mode;
  const rawModeStr = typeof rawModeVal === 'string' ? rawModeVal.trim().toLowerCase() : String(rawModeVal);

  const mathModeAliases = new Set(['math', 'calc', 'calculate', 'eval', 'arithmetic', 'expression']);
  const logFunctionModes: Record<string, string> = {
    log: 'log',
    logarithm: 'log',
    log10: 'log10',
    log_10: 'log10',
    log2: 'log2',
    log_2: 'log2',
    ln: 'ln',
    sqrt: 'sqrt',
  };

  if (
    !mathModeAliases.has(rawModeStr) &&
    !(rawModeStr in logFunctionModes) &&
    rawModeStr !== 'stats' &&
    rawModeStr !== 'unit_convert' &&
    rawModeStr !== 'base_convert' &&
    rawModeStr !== 'json_validate' &&
    rawModeStr !== 'regex_test' &&
    rawModeStr !== 'date_diff'
  ) {
    return makeCalculateError(
      'math',
      `Unsupported calculate mode '${String(rawModeVal)}'. Expected 'math', 'stats', 'unit_convert', 'base_convert', 'json_validate', 'regex_test', or 'date_diff'.`,
    );
  }

  if (mathModeAliases.has(rawModeStr) || rawModeStr in logFunctionModes) {
    const expr = buildMathExpressionFromArgs(args, logFunctionModes[rawModeStr]);
    if (!expr.trim()) {
      return makeCalculateError(
        'math',
        'calculate (mode="math") requires a non-empty "expression" string.',
      );
    }
    try {
      const value = evaluateSafeMathExpression(expr);
      return makeCalculateSuccess('math', value, formatCalculatedNumber(value));
    } catch (err) {
      return makeCalculateError('math', err instanceof Error ? err.message : String(err));
    }
  }

  if (rawModeStr === 'stats') {
    const nums: number[] = [];
    if (Array.isArray(args.values)) {
      for (const item of args.values) {
        if (typeof item === 'number' && Number.isFinite(item)) {
          nums.push(item);
        } else if (typeof item === 'string' && item.trim() && Number.isFinite(Number(item.trim()))) {
          nums.push(Number(item.trim()));
        } else {
          return makeCalculateError('stats', `Invalid numeric item in "values": ${String(item)}.`);
        }
      }
    } else {
      const rawText =
        typeof args.input === 'string'
          ? args.input
          : typeof args.expression === 'string'
            ? args.expression
            : typeof args.values === 'string'
              ? args.values
              : '';
      const parts = rawText
        .replace(/^\[|\]$/g, '')
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const p of parts) {
        const n = Number(p);
        if (!Number.isFinite(n)) {
          return makeCalculateError('stats', `Invalid number '${p}' in stats input.`);
        }
        nums.push(n);
      }
    }
    if (nums.length === 0) {
      return makeCalculateError(
        'stats',
        'calculate (mode="stats") requires a non-empty "values" array or comma-separated "input".',
      );
    }
    if (nums.length > 10_000) {
      return makeCalculateError('stats', 'stats input exceeds maximum of 10,000 numbers.');
    }
    const sorted = [...nums].sort((a, b) => a - b);
    const count = nums.length;
    const sum = nums.reduce((a, b) => a + b, 0);
    const mean = sum / count;
    const mid = Math.floor(count / 2);
    const median = count % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    const min = sorted[0];
    const max = sorted[count - 1];
    const range = max - min;
    const variance = nums.reduce((acc, x) => acc + (x - mean) ** 2, 0) / count;
    const stdDev = Math.sqrt(variance);
    const statsResult = {
      count,
      sum,
      mean,
      median,
      min,
      max,
      range,
      variance,
      std_dev: stdDev,
    };
    const formatted = `count=${count}, mean=${formatCalculatedNumber(mean)}, median=${formatCalculatedNumber(median)}, min=${formatCalculatedNumber(min)}, max=${formatCalculatedNumber(max)}, std_dev=${formatCalculatedNumber(stdDev)}`;
    return makeCalculateSuccess('stats', statsResult, formatted);
  }

  if (rawModeStr === 'unit_convert') {
    let valNum: number | null =
      typeof args.value === 'number' && Number.isFinite(args.value)
        ? args.value
        : typeof args.amount === 'number' && Number.isFinite(args.amount)
          ? args.amount
          : typeof args.value === 'string' && Number.isFinite(Number(args.value.trim()))
            ? Number(args.value.trim())
            : null;
    let fromRaw =
      typeof args.from === 'string'
        ? args.from.trim()
        : typeof args.from_unit === 'string'
          ? args.from_unit.trim()
          : '';
    let toRaw =
      typeof args.to === 'string'
        ? args.to.trim()
        : typeof args.to_unit === 'string'
          ? args.to_unit.trim()
          : '';

    if (valNum === null || !fromRaw || !toRaw) {
      const exprStr =
        typeof args.expression === 'string'
          ? args.expression
          : typeof args.input === 'string'
            ? args.input
            : '';
      const m = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z]+)\s+(?:to|in|as|->)\s+([a-zA-Z]+)\s*$/i.exec(
        exprStr,
      );
      if (m) {
        valNum = Number(m[1]);
        fromRaw = m[2];
        toRaw = m[3];
      }
    }

    if (valNum === null || !Number.isFinite(valNum) || !fromRaw || !toRaw) {
      return makeCalculateError(
        'unit_convert',
        'calculate (mode="unit_convert") requires value, from, and to units (or expression like "100 km to mi").',
      );
    }

    const fromDef = UNIT_CONVERSION_TABLE[fromRaw.toLowerCase()];
    const toDef = UNIT_CONVERSION_TABLE[toRaw.toLowerCase()];
    if (!fromDef || !toDef) {
      return makeCalculateError(
        'unit_convert',
        `Unsupported unit conversion '${fromRaw}' -> '${toRaw}'.`,
      );
    }
    if (fromDef.group !== toDef.group) {
      return makeCalculateError(
        'unit_convert',
        `Incompatible unit categories: '${fromDef.label}' (${fromDef.group}) vs '${toDef.label}' (${toDef.group}).`,
      );
    }

    let converted: number;
    if (fromDef.group === 'temp') {
      let celsius: number;
      if (fromDef.label === 'C') celsius = valNum;
      else if (fromDef.label === 'F') celsius = ((valNum - 32) * 5) / 9;
      else celsius = valNum - 273.15;

      if (toDef.label === 'C') converted = celsius;
      else if (toDef.label === 'F') converted = (celsius * 9) / 5 + 32;
      else converted = celsius + 273.15;
    } else {
      converted = (valNum * fromDef.factor) / toDef.factor;
    }
    const cleanVal = assertFiniteResult(converted, 'unit_convert');
    const formatted = `${formatCalculatedNumber(cleanVal)} ${toDef.label}`;
    return makeCalculateSuccess(
      'unit_convert',
      {
        value: cleanVal,
        from: fromDef.label,
        to: toDef.label,
        input_value: valNum,
      },
      formatted,
    );
  }

  if (rawModeStr === 'base_convert') {
    const rawVal =
      typeof args.value === 'string'
        ? args.value.trim()
        : typeof args.value === 'number' && Number.isInteger(args.value)
          ? String(args.value)
          : typeof args.input === 'string'
            ? args.input.trim()
            : typeof args.expression === 'string'
              ? args.expression.trim()
              : '';
    if (!rawVal) {
      return makeCalculateError(
        'base_convert',
        'calculate (mode="base_convert") requires a non-empty integer "value" or "input".',
      );
    }

    let detectedBase: number | null = parseBaseSpecifier(args.from_base ?? args.from);
    let digitsStr = rawVal;
    let sign = 1;
    if (digitsStr.startsWith('-')) {
      sign = -1;
      digitsStr = digitsStr.slice(1).trim();
    } else if (digitsStr.startsWith('+')) {
      digitsStr = digitsStr.slice(1).trim();
    }
    if (/^0x/i.test(digitsStr)) {
      detectedBase ??= 16;
      if (detectedBase === 16) digitsStr = digitsStr.slice(2);
    } else if (/^0b/i.test(digitsStr)) {
      detectedBase ??= 2;
      if (detectedBase === 2) digitsStr = digitsStr.slice(2);
    } else if (/^0o/i.test(digitsStr)) {
      detectedBase ??= 8;
      if (detectedBase === 8) digitsStr = digitsStr.slice(2);
    }
    const fromBase = detectedBase ?? 10;
    const toBase = parseBaseSpecifier(args.to_base ?? args.to ?? args.base) ?? 16;

    const validDigits = /^[0-9a-z]+$/i.test(digitsStr);
    if (!validDigits) {
      return makeCalculateError('base_convert', `Invalid integer digits '${rawVal}'.`);
    }
    const allowedChars = '0123456789abcdefghijklmnopqrstuvwxyz'.slice(0, fromBase);
    for (const ch of digitsStr.toLowerCase()) {
      if (!allowedChars.includes(ch)) {
        return makeCalculateError(
          'base_convert',
          `Digit '${ch}' is invalid for base ${fromBase}.`,
        );
      }
    }
    const parsedInt = sign * parseInt(digitsStr, fromBase);
    if (!Number.isSafeInteger(parsedInt)) {
      return makeCalculateError('base_convert', 'Integer exceeds safe precision range.');
    }
    const targetStr = parsedInt.toString(toBase).toUpperCase();
    const prefix = toBase === 16 ? '0x' : toBase === 2 ? '0b' : toBase === 8 ? '0o' : '';
    const formatted =
      parsedInt < 0 && prefix
        ? `-${prefix}${Math.abs(parsedInt).toString(toBase).toUpperCase()}`
        : `${prefix}${targetStr}`;
    return makeCalculateSuccess(
      'base_convert',
      {
        decimal: parsedInt,
        binary: parsedInt < 0 ? `-0b${Math.abs(parsedInt).toString(2)}` : `0b${parsedInt.toString(2)}`,
        octal: parsedInt < 0 ? `-0o${Math.abs(parsedInt).toString(8)}` : `0o${parsedInt.toString(8)}`,
        hex: parsedInt < 0 ? `-0x${Math.abs(parsedInt).toString(16).toUpperCase()}` : `0x${parsedInt.toString(16).toUpperCase()}`,
        from_base: fromBase,
        to_base: toBase,
        converted: formatted,
      },
      formatted,
    );
  }

  if (rawModeStr === 'json_validate') {
    const rawJson =
      typeof args.input === 'string'
        ? args.input
        : typeof args.json === 'string'
          ? args.json
          : typeof args.expression === 'string'
            ? args.expression
            : null;
    if (rawJson === null) {
      return makeCalculateError(
        'json_validate',
        'calculate (mode="json_validate") requires a string "input" field.',
      );
    }
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      const valueType =
        parsed === null ? 'null' : Array.isArray(parsed) ? 'array' : typeof parsed;
      const summary: Record<string, unknown> = {
        valid: true,
        type: valueType,
      };
      let formatted = `Valid JSON (${valueType})`;
      if (Array.isArray(parsed)) {
        summary.length = parsed.length;
        formatted = `Valid JSON array (${parsed.length} item${parsed.length === 1 ? '' : 's'})`;
      } else if (parsed !== null && typeof parsed === 'object') {
        const keys = Object.keys(parsed);
        summary.keyCount = keys.length;
        summary.keys = keys.slice(0, 25);
        formatted = `Valid JSON object (${keys.length} key${keys.length === 1 ? '' : 's'})`;
      }
      summary.parsed = parsed;
      return makeCalculateSuccess('json_validate', summary, formatted);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return makeCalculateError('json_validate', `Invalid JSON: ${msg}`);
    }
  }

  if (rawModeStr === 'regex_test') {
    const pattern = typeof args.pattern === 'string' ? args.pattern : '';
    const input =
      typeof args.input === 'string'
        ? args.input
        : typeof args.text === 'string'
          ? args.text
          : null;
    const flags = typeof args.flags === 'string' ? args.flags : '';

    if (!pattern || pattern.length > 500) {
      return makeCalculateError(
        'regex_test',
        'calculate (mode="regex_test") requires a non-empty "pattern" string (max 500 chars).',
      );
    }
    if (input === null || input.length > 20_000) {
      return makeCalculateError(
        'regex_test',
        'calculate (mode="regex_test") requires a string "input" field (max 20,000 chars).',
      );
    }
    if (args.flags !== undefined && typeof args.flags !== 'string') {
      return makeCalculateError('regex_test', 'Optional "flags" field must be a string.');
    }

    const unsafeReason = detectUnsafeRegexPattern(pattern);
    if (unsafeReason) {
      return makeCalculateError('regex_test', unsafeReason);
    }

    let regex: RegExp;
    try {
      regex = new RegExp(pattern, flags);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return makeCalculateError('regex_test', `Invalid regular expression: ${msg}`);
    }

    const matches: Array<{ match: string; index: number; groups: string[] }> = [];
    let truncated = false;

    if (regex.global || regex.sticky) {
      let execResult: RegExpExecArray | null;
      while ((execResult = regex.exec(input)) !== null) {
        if (matches.length >= MAX_REGEX_MATCHES) {
          truncated = true;
          break;
        }
        matches.push({
          match: execResult[0],
          index: execResult.index,
          groups: execResult.slice(1).map((g) => g ?? ''),
        });
        if (execResult[0].length === 0) {
          if (regex.lastIndex >= input.length) break;
          regex.lastIndex += 1;
        }
      }
    } else {
      const single = regex.exec(input);
      if (single) {
        matches.push({
          match: single[0],
          index: single.index,
          groups: single.slice(1).map((g) => g ?? ''),
        });
      }
    }

    const result = {
      matched: matches.length > 0,
      count: matches.length,
      matches,
      truncated,
    };
    const formatted =
      matches.length === 0
        ? 'No matches'
        : `Matched ${matches.length} occurrence${matches.length === 1 ? '' : 's'}${truncated ? ` (truncated at ${MAX_REGEX_MATCHES})` : ''}`;

    return makeCalculateSuccess('regex_test', result, formatted);
  }

  // mode === 'date_diff'
  const startRaw =
    typeof args.start_date === 'string'
      ? args.start_date
      : typeof args.start === 'string'
        ? args.start
        : typeof args.from === 'string'
          ? args.from
          : '';
  const endRaw =
    typeof args.end_date === 'string'
      ? args.end_date
      : typeof args.end === 'string'
        ? args.end
        : typeof args.to === 'string'
          ? args.to
          : '';

  if (!startRaw.trim() || !endRaw.trim()) {
    return makeCalculateError(
      'date_diff',
      'calculate (mode="date_diff") requires non-empty "start_date" and "end_date" strings.',
    );
  }

  const startMs = parseStrictDateMs(startRaw);
  if (startMs === null) {
    return makeCalculateError('date_diff', `Invalid start_date '${startRaw}'. Use ISO-8601 format.`);
  }
  const endMs = parseStrictDateMs(endRaw);
  if (endMs === null) {
    return makeCalculateError('date_diff', `Invalid end_date '${endRaw}'. Use ISO-8601 format.`);
  }

  const diffMs = endMs - startMs;
  const seconds = diffMs / 1000;
  const minutes = diffMs / 60_000;
  const hours = diffMs / 3_600_000;
  const days = diffMs / 86_400_000;
  const direction = diffMs > 0 ? 'future' : diffMs < 0 ? 'past' : 'same';

  const result = {
    milliseconds: diffMs,
    seconds,
    minutes,
    hours,
    days,
    direction,
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
  };

  let formatted: string;
  if (diffMs === 0) {
    formatted = '0 seconds (same timestamp)';
  } else if (Math.abs(days) >= 1) {
    formatted = `${formatCalculatedNumber(days)} days (${formatCalculatedNumber(hours)} hours)`;
  } else if (Math.abs(hours) >= 1) {
    formatted = `${formatCalculatedNumber(hours)} hours (${formatCalculatedNumber(minutes)} minutes)`;
  } else {
    formatted = `${formatCalculatedNumber(seconds)} seconds`;
  }

  return makeCalculateSuccess('date_diff', result, formatted);
}

// ---------------------------------------------------------------------------
// Shared file matching & line-splitting utilities
// ---------------------------------------------------------------------------

function normalizeFilePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

function getBasename(path: string): string {
  const norm = normalizeFilePath(path);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

type MatchResolution<T> =
  | { ok: true; item: T }
  | { ok: false; error: string };

function resolveFileByName<T>(
  items: T[],
  requestedName: string | undefined,
  getName: (item: T) => string,
  emptyError: string,
  allowSingleDefault: boolean,
): MatchResolution<T> {
  if (items.length === 0) {
    return { ok: false, error: emptyError };
  }

  const availableNames = items.map(getName);
  const trimmed = requestedName?.trim() ?? '';

  if (!trimmed) {
    if (allowSingleDefault && items.length === 1) {
      return { ok: true, item: items[0] };
    }
    return {
      ok: false,
      error:
        items.length === 1
          ? `A non-empty "filename" is required. Available file: ${availableNames[0]}`
          : `Multiple files are available; specify "filename". Available files: ${availableNames.join(', ')}`,
    };
  }

  const normReq = normalizeFilePath(trimmed);
  const baseReq = getBasename(normReq);

  const pickUniqueOrLatestSameName = (candidates: T[]): MatchResolution<T> | null => {
    if (candidates.length === 0) return null;
    const distinctNames = new Set(candidates.map((c) => normalizeFilePath(getName(c))));
    if (distinctNames.size === 1) {
      return { ok: true, item: candidates[candidates.length - 1] };
    }
    return {
      ok: false,
      error: `Filename '${trimmed}' is ambiguous. Matching files: ${candidates.map(getName).join(', ')}`,
    };
  };

  // 1. Exact path match
  const exact = items.filter((item) => normalizeFilePath(getName(item)) === normReq);
  const exactPick = pickUniqueOrLatestSameName(exact);
  if (exactPick) return exactPick;

  // 2. Exact basename match
  const baseExact = items.filter((item) => getBasename(getName(item)) === baseReq);
  const basePick = pickUniqueOrLatestSameName(baseExact);
  if (basePick) return basePick;

  // 3. Case-insensitive path match
  const normReqLower = normReq.toLowerCase();
  const ciExact = items.filter(
    (item) => normalizeFilePath(getName(item)).toLowerCase() === normReqLower,
  );
  const ciExactPick = pickUniqueOrLatestSameName(ciExact);
  if (ciExactPick) return ciExactPick;

  // 4. Case-insensitive basename match
  const baseReqLower = baseReq.toLowerCase();
  const ciBase = items.filter((item) => getBasename(getName(item)).toLowerCase() === baseReqLower);
  const ciBasePick = pickUniqueOrLatestSameName(ciBase);
  if (ciBasePick) return ciBasePick;

  return {
    ok: false,
    error: `File '${trimmed}' not found. Available files: ${availableNames.join(', ')}`,
  };
}

function splitFileLines(content: string): {
  lines: string[];
  hasTrailingNewline: boolean;
  eol: '\r\n' | '\n';
} {
  if (!content) {
    return { lines: [], hasTrailingNewline: false, eol: '\n' };
  }
  const hasCrlf = content.includes('\r\n');
  const hasBareLf = content.replace(/\r\n/g, '').includes('\n');
  const eol: '\r\n' | '\n' = hasCrlf && !hasBareLf ? '\r\n' : '\n';
  const hasTrailingNewline = content.endsWith('\n');
  const raw = content.split(/\r?\n/);
  if (hasTrailingNewline) {
    raw.pop();
  }
  return { lines: raw, hasTrailingNewline, eol };
}

function joinFileLines(lines: string[], hasTrailingNewline: boolean, eol: '\r\n' | '\n'): string {
  if (lines.length === 0) {
    return '';
  }
  return lines.join(eol) + (hasTrailingNewline ? eol : '');
}

// ---------------------------------------------------------------------------
// 2. `edit_file` tool
// ---------------------------------------------------------------------------

interface LineRangeEditOp {
  kind: 'line_range';
  startLine: number;
  endLine: number;
  replacement: string;
}

interface ExactTextEditOp {
  kind: 'exact_text';
  oldText: string;
  newText: string;
  replaceAll: boolean;
  hintStartLine?: number;
  hintEndLine?: number;
}

interface FullContentEditOp {
  kind: 'full_content';
  content: string;
}

interface UnifiedPatchEditOp {
  kind: 'unified_patch';
  patch: string;
}

interface ReplacementOnlyEditOp {
  kind: 'replacement_only';
  replacement: string;
  indexLabel: string;
}

type ParsedEditOp =
  | LineRangeEditOp
  | ExactTextEditOp
  | FullContentEditOp
  | UnifiedPatchEditOp
  | ReplacementOnlyEditOp;

function parsePositiveIntLike(val: unknown): number | null {
  if (typeof val === 'number' && Number.isInteger(val) && val >= 1) {
    return val;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isSafeInteger(n) && n >= 1) {
        return n;
      }
    }
  }
  return null;
}

function parseBooleanLike(val: unknown): boolean | null {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'true') return true;
    if (lower === 'false') return false;
  }
  return null;
}

function pickFirstStringField(
  rec: Record<string, unknown>,
  keys: readonly string[],
): { key: string; value: string } | null {
  for (const key of keys) {
    const v = rec[key];
    if (typeof v === 'string') {
      return { key, value: v };
    }
  }
  return null;
}

function pickFirstNonEmptyStringField(
  rec: Record<string, unknown>,
  keys: readonly string[],
): { key: string; value: string } | null {
  for (const key of keys) {
    const v = rec[key];
    if (typeof v === 'string' && v.length > 0) {
      return { key, value: v };
    }
  }
  return null;
}

function pickFirstDefinedField(
  rec: Record<string, unknown>,
  keys: readonly string[],
): { key: string; value: unknown } | null {
  for (const key of keys) {
    if (rec[key] !== undefined && rec[key] !== null) {
      return { key, value: rec[key] };
    }
  }
  return null;
}

const FILENAME_ALIAS_KEYS = [
  'filename',
  'file',
  'file_path',
  'filepath',
  'filePath',
  'path',
  'target_file',
  'targetFile',
  'name',
] as const;

const NEW_FILENAME_ALIAS_KEYS = [
  'new_filename',
  'newFilename',
  'rename_to',
  'renameTo',
  'new_name',
  'newName',
  'target_filename',
  'targetFilename',
] as const;

const OLD_TEXT_ALIAS_KEYS = [
  'old_text',
  'old_string',
  'oldText',
  'oldString',
  'search',
  'find',
  'target',
  'original',
  'original_text',
  'before',
] as const;

const NEW_TEXT_ALIAS_KEYS = [
  'new_text',
  'new_string',
  'newText',
  'newString',
  'replace',
  'replace_with',
  'updated',
  'updated_text',
  'after',
] as const;

const REPLACEMENT_ALIAS_KEYS = ['replacement', 'text', 'code', 'new_content', 'content'] as const;

const START_LINE_ALIAS_KEYS = [
  'start_line',
  'startLine',
  'from_line',
  'fromLine',
  'line',
  'line_number',
  'lineNumber',
] as const;

const END_LINE_ALIAS_KEYS = ['end_line', 'endLine', 'to_line', 'toLine'] as const;

const REPLACE_ALL_ALIAS_KEYS = ['replace_all', 'replaceAll', 'all'] as const;

export function extractEditTargetFilename(args: Record<string, unknown> | null): string {
  if (!args) return '';
  const hit = pickFirstNonEmptyStringField(args, FILENAME_ALIAS_KEYS);
  return hit ? hit.value.trim() : '';
}

function hasExplicitContentEditFields(rec: Record<string, unknown>): boolean {
  const opKeys: readonly string[] = [
    ...OLD_TEXT_ALIAS_KEYS,
    ...NEW_TEXT_ALIAS_KEYS,
    ...REPLACEMENT_ALIAS_KEYS,
    ...START_LINE_ALIAS_KEYS,
    ...END_LINE_ALIAS_KEYS,
    'patch',
    'diff',
    'unified_diff',
    'content',
    'new_content',
    'full_content',
  ];
  return pickFirstDefinedField(rec, opKeys) !== null;
}

function parseSingleEditOp(raw: unknown, indexLabel: string): ParsedEditOp | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return `${indexLabel} must be an object.`;
  }
  const rec = raw as Record<string, unknown>;

  const oldTextHit = pickFirstNonEmptyStringField(rec, OLD_TEXT_ALIAS_KEYS);
  const newTextHit = pickFirstStringField(rec, NEW_TEXT_ALIAS_KEYS);
  const replacementHit = pickFirstStringField(rec, REPLACEMENT_ALIAS_KEYS);
  const startLineField = pickFirstDefinedField(rec, START_LINE_ALIAS_KEYS);
  const endLineField = pickFirstDefinedField(rec, END_LINE_ALIAS_KEYS);
  const parsedStartLine = startLineField ? parsePositiveIntLike(startLineField.value) : null;
  const parsedEndLine = endLineField ? parsePositiveIntLike(endLineField.value) : null;

  // 1. Exact-text mode (preferred when old_text / alias is non-empty).
  // Tolerates null/empty/default line-range fields and uses start_line/end_line as
  // location hints to disambiguate multiple matches.
  if (oldTextHit) {
    const hasExplicitNewText = newTextHit !== null;
    const hasNonEmptyReplacement =
      replacementHit !== null &&
      replacementHit.key === 'replacement' &&
      replacementHit.value.length > 0;
    if (
      hasExplicitNewText &&
      hasNonEmptyReplacement &&
      newTextHit.value !== replacementHit.value
    ) {
      return `${indexLabel} has both "new_text" and "replacement". Pass ONLY {"old_text": "...", "new_text": "..."}.`;
    }
    const targetNewText = hasExplicitNewText
      ? newTextHit.value
      : replacementHit !== null
        ? replacementHit.value
        : null;
    if (targetNewText === null) {
      return `${indexLabel} requires a string "new_text" field alongside "old_text".`;
    }

    const replaceAllField = pickFirstDefinedField(rec, REPLACE_ALL_ALIAS_KEYS);
    let replaceAll = false;
    if (replaceAllField !== null) {
      const parsedBool = parseBooleanLike(replaceAllField.value);
      if (parsedBool === null) {
        return `${indexLabel} optional "replace_all" must be a boolean.`;
      }
      replaceAll = parsedBool;
    }

    return {
      kind: 'exact_text',
      oldText: oldTextHit.value,
      newText: targetNewText,
      replaceAll,
      ...(parsedStartLine ? { hintStartLine: parsedStartLine } : {}),
      ...(parsedEndLine ? { hintEndLine: parsedEndLine } : {}),
    };
  }

  // 2. Unified diff / patch string fallback (check before placeholder start_line=0 checks)
  const patchHit = pickFirstNonEmptyStringField(rec, ['patch', 'diff', 'unified_diff']);
  if (patchHit && parsedStartLine === null) {
    return { kind: 'unified_patch', patch: patchHit.value };
  }

  // 3. Full-file content replacement fallback (e.g. { filename, content: "..." } or inside edits[0])
  const fullContentHit = pickFirstStringField(rec, ['content', 'new_content', 'full_content']);
  if (fullContentHit && fullContentHit.value.length > 0 && parsedStartLine === null) {
    return { kind: 'full_content', content: fullContentHit.value };
  }

  // 4. Line-range mode (start_line provided and old_text is absent/empty).
  // Ignore zero/empty placeholder values on start_line/end_line unless replacement is non-empty.
  const hasRealEndLine = parsedEndLine !== null;
  const hasStrictReplacement =
    replacementHit !== null && replacementHit.key === 'replacement' && replacementHit.value.length > 0;
  const hasNonZeroInvalidStart =
    startLineField !== null && startLineField.value !== 0 && startLineField.value !== '0' && startLineField.value !== '';
  const hasNonZeroInvalidEnd =
    endLineField !== null && endLineField.value !== 0 && endLineField.value !== '0' && endLineField.value !== '';

  if (
    parsedStartLine !== null ||
    hasRealEndLine ||
    hasStrictReplacement ||
    hasNonZeroInvalidStart ||
    hasNonZeroInvalidEnd
  ) {
    if (
      newTextHit !== null &&
      newTextHit.value.length > 0 &&
      !hasStrictReplacement &&
      parsedStartLine === null
    ) {
      return `${indexLabel} provided "new_text" without a non-empty "old_text". Pass {"filename": "...", "old_text": "<exact existing lines>", "new_text": "<updated lines>"}.`;
    }
    if (parsedStartLine === null) {
      if (hasStrictReplacement && !hasRealEndLine && !hasNonZeroInvalidStart && !hasNonZeroInvalidEnd && replacementHit) {
        if (/^@@\s*-\d+/m.test(replacementHit.value)) {
          return { kind: 'unified_patch', patch: replacementHit.value };
        }
        return {
          kind: 'replacement_only',
          replacement: replacementHit.value,
          indexLabel,
        };
      }
      const receivedKeys = Object.keys(rec).join(', ') || 'none';
      return `${indexLabel} requires a positive integer "start_line" (>= 1) OR non-empty "old_text" + "new_text" (received keys: ${receivedKeys}).`;
    }
    let endLine = parsedStartLine;
    if (endLineField !== null && endLineField.value !== '' && endLineField.value !== 0 && endLineField.value !== '0') {
      if (parsedEndLine === null || parsedEndLine < parsedStartLine) {
        return `${indexLabel} "end_line" must be an integer >= start_line (${parsedStartLine}).`;
      }
      endLine = parsedEndLine;
    }
    const replacementStr =
      replacementHit !== null
        ? replacementHit.value
        : newTextHit !== null
          ? newTextHit.value
          : null;
    if (replacementStr === null) {
      return `${indexLabel} requires a string "replacement" field alongside "start_line".`;
    }
    return {
      kind: 'line_range',
      startLine: parsedStartLine,
      endLine,
      replacement: replacementStr,
    };
  }

  if (
    pickFirstDefinedField(rec, OLD_TEXT_ALIAS_KEYS) !== null ||
    pickFirstDefinedField(rec, NEW_TEXT_ALIAS_KEYS) !== null
  ) {
    const rawOldField = pickFirstDefinedField(rec, OLD_TEXT_ALIAS_KEYS);
    const replaceAllVal = pickFirstDefinedField(rec, REPLACE_ALL_ALIAS_KEYS);
    const isExplicitReplaceAll =
      replaceAllVal !== null && parseBooleanLike(replaceAllVal.value) === true;
    const oldWasOmitted = rawOldField === null;
    if (
      newTextHit &&
      newTextHit.value.length > 0 &&
      parsedStartLine === null &&
      (isExplicitReplaceAll || (oldWasOmitted && startLineField === null && endLineField === null))
    ) {
      return {
        kind: 'replacement_only',
        replacement: newTextHit.value,
        indexLabel,
      };
    }
    return `${indexLabel} "old_text" cannot be empty. Copy exact existing lines into "old_text" with "new_text", or pass "content" for full-file replacement.`;
  }

  const receivedKeys = Object.keys(rec).join(', ') || 'none';
  return `${indexLabel} must specify {"old_text": "...", "new_text": "..."} OR {"start_line": 1, "end_line": 1, "replacement": "..."} (received keys: ${receivedKeys}).`;
}

function splitReplacementLines(replacement: string): string[] {
  if (replacement === '') {
    return [];
  }
  const normalized = replacement.replace(/\r\n/g, '\n');
  const trimmedSingleTrailing = normalized.endsWith('\n')
    ? normalized.slice(0, -1)
    : normalized;
  return trimmedSingleTrailing.split('\n');
}

interface DiffLineOp {
  type: 'equal' | 'del' | 'add';
  oldLineNum?: number;
  newLineNum?: number;
  text: string;
}

function computeLineDiff(oldContent: string, newContent: string): {
  linesChanged: number;
  previewDiff: string;
} {
  const oldLines = splitFileLines(oldContent).lines;
  const newLines = splitFileLines(newContent).lines;

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const oldMid = oldLines.slice(prefix, oldLines.length - suffix);
  const newMid = newLines.slice(prefix, newLines.length - suffix);

  if (oldMid.length === 0 && newMid.length === 0) {
    return { linesChanged: 0, previewDiff: '(no changes)' };
  }

  const ops: DiffLineOp[] = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({ type: 'equal', oldLineNum: i + 1, newLineNum: i + 1, text: oldLines[i] });
  }

  const m = oldMid.length;
  const n = newMid.length;

  if (m * n <= 40_000) {
    const dp = new Uint32Array((m + 1) * (n + 1));
    const cols = n + 1;
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (oldMid[i] === newMid[j]) {
          dp[i * cols + j] = dp[(i + 1) * cols + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * cols + j];
          const right = dp[i * cols + (j + 1)];
          dp[i * cols + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldMid[i] === newMid[j]) {
        ops.push({
          type: 'equal',
          oldLineNum: prefix + i + 1,
          newLineNum: prefix + j + 1,
          text: oldMid[i],
        });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
        ops.push({ type: 'del', oldLineNum: prefix + i + 1, text: oldMid[i] });
        i += 1;
      } else {
        ops.push({ type: 'add', newLineNum: prefix + j + 1, text: newMid[j] });
        j += 1;
      }
    }
    while (i < m) {
      ops.push({ type: 'del', oldLineNum: prefix + i + 1, text: oldMid[i] });
      i += 1;
    }
    while (j < n) {
      ops.push({ type: 'add', newLineNum: prefix + j + 1, text: newMid[j] });
      j += 1;
    }
  } else {
    for (let i = 0; i < m; i++) {
      ops.push({ type: 'del', oldLineNum: prefix + i + 1, text: oldMid[i] });
    }
    for (let j = 0; j < n; j++) {
      ops.push({ type: 'add', newLineNum: prefix + j + 1, text: newMid[j] });
    }
  }

  for (let s = 0; s < suffix; s++) {
    const oi = oldLines.length - suffix + s;
    const ni = newLines.length - suffix + s;
    ops.push({ type: 'equal', oldLineNum: oi + 1, newLineNum: ni + 1, text: oldLines[oi] });
  }

  // Group all deletions (-) before additions (+) within each contiguous change hunk
  const normalizedOps: DiffLineOp[] = [];
  let delRun: DiffLineOp[] = [];
  let addRun: DiffLineOp[] = [];
  const flushRuns = () => {
    if (delRun.length > 0) {
      normalizedOps.push(...delRun);
      delRun = [];
    }
    if (addRun.length > 0) {
      normalizedOps.push(...addRun);
      addRun = [];
    }
  };
  for (const op of ops) {
    if (op.type === 'del') {
      delRun.push(op);
    } else if (op.type === 'add') {
      addRun.push(op);
    } else {
      flushRuns();
      normalizedOps.push(op);
    }
  }
  flushRuns();
  ops.length = 0;
  ops.push(...normalizedOps);

  // Count linesChanged per contiguous change hunk: max(deleted, added)
  let linesChanged = 0;
  let hunkDel = 0;
  let hunkAdd = 0;
  for (const op of ops) {
    if (op.type === 'del') {
      hunkDel += 1;
    } else if (op.type === 'add') {
      hunkAdd += 1;
    } else {
      linesChanged += Math.max(hunkDel, hunkAdd);
      hunkDel = 0;
      hunkAdd = 0;
    }
  }
  linesChanged += Math.max(hunkDel, hunkAdd);

  // Build compact unified preview diff with 1 line of context around changes
  const previewLines: string[] = [];
  const includeIdx = new Set<number>();
  for (let idx = 0; idx < ops.length; idx++) {
    if (ops[idx].type !== 'equal') {
      if (idx > 0) includeIdx.add(idx - 1);
      includeIdx.add(idx);
      if (idx + 1 < ops.length) includeIdx.add(idx + 1);
    }
  }

  let prevIncluded = -2;
  let truncatedLines = 0;
  for (let idx = 0; idx < ops.length; idx++) {
    if (!includeIdx.has(idx)) continue;
    const op = ops[idx];
    if (idx > prevIncluded + 1) {
      const lineRef = op.newLineNum ?? op.oldLineNum ?? 1;
      if (previewLines.length < MAX_DIFF_PREVIEW_LINES) {
        previewLines.push(`@@ L${lineRef} @@`);
      }
    }
    prevIncluded = idx;

    const prefixChar = op.type === 'del' ? '-' : op.type === 'add' ? '+' : ' ';
    const lineText = `${prefixChar} ${safeTruncateChars(op.text, 120)}`;
    if (previewLines.length < MAX_DIFF_PREVIEW_LINES) {
      previewLines.push(lineText);
    } else if (op.type !== 'equal') {
      truncatedLines += 1;
    }
  }

  if (truncatedLines > 0) {
    previewLines.push(`... (+${truncatedLines} more changed line(s))`);
  }

  const previewDiff = safeTruncateChars(previewLines.join('\n'), MAX_DIFF_PREVIEW_CHARS);
  return { linesChanged, previewDiff };
}

function makeEditFileError(error: string): EditFileToolResult {
  return {
    ok: false,
    error,
    toolResultJson: JSON.stringify({ status: 'error', error }),
  };
}

/**
 * Strips `read_attached_chunk` line-number prefixes like `12: code` or `  12: code`
 * when EVERY non-empty line in a block carries a plausible numeric prefix (sequential
 * for multi-line blocks, or matching a given expected start line).
 */
function stripReadChunkLineNumberPrefixes(
  text: string,
  expectedStartLine?: number,
): { stripped: string; didStrip: boolean; firstLineNum?: number } {
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const nonEmptyEntries: Array<{ idx: number; lineNum: number; rest: string }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') continue;
    const m = /^\s*(\d+):\s?(.*)$/.exec(line);
    if (!m) {
      return { stripped: text, didStrip: false };
    }
    const lineNum = Number(m[1]);
    if (!Number.isSafeInteger(lineNum) || lineNum < 1) {
      return { stripped: text, didStrip: false };
    }
    nonEmptyEntries.push({ idx: i, lineNum, rest: m[2] });
  }

  if (nonEmptyEntries.length === 0) {
    return { stripped: text, didStrip: false };
  }

  const firstNum = nonEmptyEntries[0].lineNum;
  if (expectedStartLine !== undefined && firstNum !== expectedStartLine) {
    return { stripped: text, didStrip: false };
  }

  // For multi-line blocks, verify line numbers are strictly increasing and match line offsets
  if (nonEmptyEntries.length >= 2) {
    for (let k = 1; k < nonEmptyEntries.length; k++) {
      const prev = nonEmptyEntries[k - 1];
      const curr = nonEmptyEntries[k];
      if (curr.lineNum <= prev.lineNum || curr.lineNum - prev.lineNum > curr.idx - prev.idx + 1) {
        return { stripped: text, didStrip: false };
      }
    }
  } else if (expectedStartLine === undefined) {
    // Single line: only treat as a line-number prefix if it's clearly "12: ..." (not e.g. JSON/YAML `"12":` or `8080:`)
    if (!/^\s*\d+:\s/.test(lines[nonEmptyEntries[0].idx])) {
      return { stripped: text, didStrip: false };
    }
  }

  const outLines = [...lines];
  for (const entry of nonEmptyEntries) {
    outLines[entry.idx] = entry.rest;
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return {
    stripped: outLines.join(eol),
    didStrip: true,
    firstLineNum: firstNum,
  };
}

interface TextMatchSpan {
  start: number;
  end: number;
  lineNumber: number; // 1-indexed
  indentDelta?: string;
  removeIndentCols?: number;
}

function lineNumberAtOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function findExactSpans(haystack: string, needle: string): TextMatchSpan[] {
  const spans: TextMatchSpan[] = [];
  if (!needle) return spans;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    spans.push({
      start: idx,
      end: idx + needle.length,
      lineNumber: lineNumberAtOffset(haystack, idx),
    });
    pos = idx + needle.length;
  }
  return spans;
}

function computeLineOffsets(text: string): Array<{ start: number; end: number; raw: string }> {
  const result: Array<{ start: number; end: number; raw: string }> = [];
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text[i] === '\n') {
      const endWithoutNl = i > start && text[i - 1] === '\r' ? i - 1 : i;
      result.push({
        start,
        end: endWithoutNl,
        raw: text.slice(start, endWithoutNl),
      });
      start = i + 1;
    }
  }
  // Drop trailing synthetic empty entry when file ends with \n
  if (text.endsWith('\n') && result.length > 0 && result[result.length - 1].raw === '') {
    result.pop();
  }
  return result;
}

function getLeadingWhitespace(line: string): string {
  const m = /^[ \t]*/.exec(line);
  return m ? m[0] : '';
}

/**
 * Matches a multi-line (or single-line) needle against file lines with normalized
 * trailing whitespace or normalized leading indentation.
 */
function findLineNormalizedSpans(
  haystack: string,
  needle: string,
  mode: 'trim_end' | 'trim_both',
): TextMatchSpan[] {
  const needleNorm = needle.replace(/\r\n/g, '\n');
  const hadTrailingNl = needleNorm.endsWith('\n');
  const rawNeedleLines = (hadTrailingNl ? needleNorm.slice(0, -1) : needleNorm).split('\n');
  if (rawNeedleLines.length === 0) return [];

  const fileLines = computeLineOffsets(haystack);
  if (fileLines.length < rawNeedleLines.length) return [];

  const normFn = (s: string) =>
    mode === 'trim_end' ? s.replace(/[ \t]+$/, '') : s.trim();

  const normNeedle = rawNeedleLines.map(normFn);
  // Avoid matching purely blank lines in trim_both mode
  if (mode === 'trim_both' && normNeedle.every((l) => l === '')) {
    return [];
  }

  const spans: TextMatchSpan[] = [];
  const winLen = normNeedle.length;

  for (let i = 0; i <= fileLines.length - winLen; i++) {
    let matched = true;
    for (let j = 0; j < winLen; j++) {
      if (normFn(fileLines[i + j].raw) !== normNeedle[j]) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;

    const firstFileLine = fileLines[i];
    const lastFileLine = fileLines[i + winLen - 1];
    let endPos = lastFileLine.end;
    if (hadTrailingNl) {
      if (haystack.slice(endPos, endPos + 2) === '\r\n') endPos += 2;
      else if (haystack[endPos] === '\n') endPos += 1;
    }

    let indentDelta: string | undefined;
    let removeIndentCols: number | undefined;
    if (mode === 'trim_both') {
      // Compute indentation adjustment from the first non-empty line in the match
      const firstNonEmptyIdx = rawNeedleLines.findIndex((l) => l.trim().length > 0);
      if (firstNonEmptyIdx !== -1) {
        const needleIndent = getLeadingWhitespace(rawNeedleLines[firstNonEmptyIdx]);
        const fileIndent = getLeadingWhitespace(fileLines[i + firstNonEmptyIdx].raw);
        if (fileIndent.length > needleIndent.length && fileIndent.endsWith(needleIndent)) {
          indentDelta = fileIndent.slice(0, fileIndent.length - needleIndent.length);
        } else if (needleIndent.length > fileIndent.length && needleIndent.endsWith(fileIndent)) {
          removeIndentCols = needleIndent.length - fileIndent.length;
        } else if (fileIndent !== needleIndent) {
          // Different indent chars (e.g. tabs vs spaces): replace needleIndent prefix with fileIndent
          removeIndentCols = needleIndent.length;
          indentDelta = fileIndent;
        }
      }
    }

    spans.push({
      start: firstFileLine.start,
      end: endPos,
      lineNumber: i + 1,
      ...(indentDelta ? { indentDelta } : {}),
      ...(removeIndentCols ? { removeIndentCols } : {}),
    });
  }

  return spans;
}

function adjustReplacementIndentation(
  replacement: string,
  span: TextMatchSpan,
  eol: '\r\n' | '\n',
): string {
  const normalized = replacement.replace(/\r?\n/g, '\n');
  const adjusted =
    !span.indentDelta && !span.removeIndentCols
      ? normalized
      : normalized
          .split('\n')
          .map((line) => {
            if (line.trim() === '') return line;
            let next = line;
            if (span.removeIndentCols && span.removeIndentCols > 0) {
              const leading = getLeadingWhitespace(next);
              const cut = Math.min(leading.length, span.removeIndentCols);
              next = next.slice(cut);
            }
            if (span.indentDelta) {
              next = span.indentDelta + next;
            }
            return next;
          })
          .join('\n');
  return eol === '\r\n' ? adjusted.replace(/\n/g, '\r\n') : adjusted;
}

/**
 * Finds the closest matching line window in a file when `old_text` is not found,
 * returning a compact 1-indexed numbered preview so the LLM can self-correct on Round 2.
 */
function buildClosestMatchHint(content: string, oldText: string): string {
  const { lines } = splitFileLines(content);
  if (lines.length === 0) return ' (File is currently empty.)';

  const needleLines = oldText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const tokens = new Set(
    needleLines
      .join(' ')
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter((t) => t.length >= 2),
  );

  let bestLineIdx = 0;
  let bestScore = -1;
  if (tokens.size > 0) {
    for (let i = 0; i < lines.length; i++) {
      const lowerLine = lines[i].toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        if (lowerLine.includes(tok)) score += tok.length;
      }
      // Bonus for exact trimmed first-line match
      if (needleLines[0] && lines[i].trim() === needleLines[0]) {
        score += 100;
      }
      if (score > bestScore) {
        bestScore = score;
        bestLineIdx = i;
      }
    }
  }

  const windowRadius = 3;
  const startIdx = bestScore > 0 ? Math.max(0, bestLineIdx - 1) : 0;
  const endIdx = Math.min(lines.length, startIdx + Math.max(6, needleLines.length + windowRadius));
  const snippet = lines
    .slice(startIdx, endIdx)
    .map((line, offset) => `${startIdx + offset + 1}: ${safeTruncateChars(line, 120)}`)
    .join('\n');

  return `\nClosest lines in file (do NOT include "N: " line-number prefixes in old_text):\n${snippet}`;
}

/**
 * Applies a simple unified diff patch (`@@ -oldStart,oldCount +newStart,newCount @@` or `-`/`+` hunk)
 * to file content.
 */
function applyUnifiedDiffPatch(
  content: string,
  rawPatch: string,
): { ok: true; content: string } | { ok: false; error: string } {
  const { lines, hasTrailingNewline, eol } = splitFileLines(content);
  const patchLines = rawPatch.replace(/\r\n/g, '\n').split('\n');

  interface Hunk {
    oldStart?: number;
    entries: Array<{ op: ' ' | '-' | '+'; text: string }>;
  }

  const hunks: Hunk[] = [];
  let current: Hunk | null = null;

  for (const rawLine of patchLines) {
    if (rawLine.startsWith('--- ') || rawLine.startsWith('+++ ') || rawLine.startsWith('diff ')) {
      continue;
    }
    const header = /^@@\s*-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s*@@/.exec(rawLine);
    if (header) {
      current = { oldStart: Number(header[1]), entries: [] };
      hunks.push(current);
      continue;
    }
    if (rawLine === '\\ No newline at end of file') {
      continue;
    }
    if (rawLine.startsWith('+') || rawLine.startsWith('-') || rawLine.startsWith(' ')) {
      if (!current) {
        current = { entries: [] };
        hunks.push(current);
      }
      current.entries.push({ op: rawLine[0] as ' ' | '-' | '+', text: rawLine.slice(1) });
    }
  }

  if (hunks.length === 0 || hunks.every((h) => h.entries.length === 0)) {
    return { ok: false, error: 'edit_file "patch" did not contain any valid unified diff hunks.' };
  }

  const working = [...lines];
  let lineOffset = 0;

  for (const hunk of hunks) {
    const expectedOld = hunk.entries.filter((e) => e.op !== '+').map((e) => e.text);
    const replacementNew = hunk.entries.filter((e) => e.op !== '-').map((e) => e.text);

    if (expectedOld.length === 0) {
      const insertAt = Math.min(
        working.length,
        Math.max(0, (hunk.oldStart ?? working.length + 1) - 1 + lineOffset),
      );
      working.splice(insertAt, 0, ...replacementNew);
      lineOffset += replacementNew.length;
      continue;
    }

    const findMatchAt = (strict: boolean): number => {
      const matches: number[] = [];
      for (let i = 0; i <= working.length - expectedOld.length; i++) {
        let ok = true;
        for (let j = 0; j < expectedOld.length; j++) {
          const a = strict ? working[i + j] : working[i + j].trim();
          const b = strict ? expectedOld[j] : expectedOld[j].trim();
          if (a !== b) {
            ok = false;
            break;
          }
        }
        if (ok) matches.push(i);
      }
      if (matches.length === 0) return -1;
      if (matches.length === 1) return matches[0];
      if (hunk.oldStart !== undefined) {
        const expectedIdx = Math.max(0, hunk.oldStart - 1 + lineOffset);
        matches.sort((a, b) => Math.abs(a - expectedIdx) - Math.abs(b - expectedIdx));
        return matches[0];
      }
      return -2; // ambiguous
    };

    let idx = findMatchAt(true);
    if (idx === -1) idx = findMatchAt(false);
    if (idx === -1) {
      return {
        ok: false,
        error: `Unified diff hunk did not match file content.${buildClosestMatchHint(
          joinFileLines(working, hasTrailingNewline, eol),
          expectedOld.join('\n'),
        )}`,
      };
    }
    if (idx === -2) {
      return {
        ok: false,
        error: 'Unified diff hunk matched multiple locations; add @@ line headers or more context.',
      };
    }

    working.splice(idx, expectedOld.length, ...replacementNew);
    lineOffset += replacementNew.length - expectedOld.length;
  }

  return {
    ok: true,
    content: joinFileLines(working, hasTrailingNewline, eol),
  };
}

function isLikelyFullFileReplacement(existingContent: string, candidateReplacement: string): boolean {
  const existingLines = splitFileLines(existingContent).lines;
  const candidateLines = splitFileLines(candidateReplacement).lines;
  if (existingLines.length === 0) {
    return candidateLines.length > 0;
  }
  if (candidateLines.length >= 8 && candidateLines.length >= Math.floor(existingLines.length * 0.55)) {
    return true;
  }
  const firstExisting = existingLines.find((l) => l.trim().length > 0)?.trim() ?? '';
  const firstCandidate = candidateLines.find((l) => l.trim().length > 0)?.trim() ?? '';
  return candidateLines.length >= 4 && firstExisting.length > 0 && firstExisting === firstCandidate;
}

export function executeEditFileTool(
  rawArguments: string,
  existingFiles: GeneratedFileArtifact[],
): EditFileToolResult {
  const args = parseToolArgumentsJson(rawArguments);
  if (!args) {
    return makeEditFileError(
      'Invalid JSON arguments for edit_file. Provide an object with filename and edit parameters.',
    );
  }

  const requestedFilename = extractEditTargetFilename(args);
  const match = resolveFileByName(
    existingFiles,
    requestedFilename || undefined,
    (f) => f.filename,
    'No editable files exist in this session yet. Attach a file, add one in the Files tab, or use create_file first.',
    true,
  );
  if (!match.ok) {
    return makeEditFileError(match.error);
  }

  const target = match.item;
  const newFilenameField = pickFirstDefinedField(args, NEW_FILENAME_ALIAS_KEYS);
  const explicitLanguage =
    typeof args.language === 'string' && args.language.trim() ? args.language.trim() : undefined;
  const explicitTitle =
    typeof args.title === 'string' && args.title.trim() ? args.title.trim() : undefined;

  let nextFilename = target.filename;
  let renamedFrom: string | undefined;
  if (newFilenameField !== null) {
    if (typeof newFilenameField.value !== 'string' || !newFilenameField.value.trim()) {
      return makeEditFileError('edit_file "new_filename" must be a non-empty filename string.');
    }
    const candidateFilename = sanitizeGeneratedFilename(
      newFilenameField.value,
      explicitLanguage ?? target.language,
    );
    const collision = existingFiles.find(
      (f) => f !== target && f.filename.toLowerCase() === candidateFilename.toLowerCase(),
    );
    if (collision) {
      return makeEditFileError(
        `Cannot rename '${target.filename}' to '${candidateFilename}': another file named '${collision.filename}' already exists.`,
      );
    }
    nextFilename = candidateFilename;
    if (nextFilename !== target.filename) {
      renamedFrom = target.filename;
    }
  }

  const parsedOps: ParsedEditOp[] = [];

  if (args.edits !== undefined && args.edits !== null) {
    let rawEdits: unknown = args.edits;
    // Recover stringified JSON array or single edit object passed in `edits`
    if (typeof rawEdits === 'string') {
      const trimmedEdits = rawEdits.trim();
      try {
        rawEdits = JSON.parse(trimmedEdits) as unknown;
      } catch {
        const recovered = parseToolArgumentsJson(trimmedEdits);
        if (recovered) {
          rawEdits = [recovered];
        }
      }
    } else if (rawEdits && typeof rawEdits === 'object' && !Array.isArray(rawEdits)) {
      rawEdits = [rawEdits];
    }

    if (!Array.isArray(rawEdits) || rawEdits.length === 0) {
      return makeEditFileError('edit_file "edits" must be a non-empty array of edit operations.');
    }
    for (let i = 0; i < rawEdits.length; i++) {
      const op = parseSingleEditOp(rawEdits[i], `edits[${i}]`);
      if (typeof op === 'string') {
        return makeEditFileError(op);
      }
      parsedOps.push(op);
    }
  } else if (newFilenameField === null || hasExplicitContentEditFields(args)) {
    const singleOp = parseSingleEditOp(args, 'edit_file');
    if (typeof singleOp === 'string') {
      return makeEditFileError(singleOp);
    }
    parsedOps.push(singleOp);
  }

  const lineOps = parsedOps.filter((op): op is LineRangeEditOp => op.kind === 'line_range');
  const textOps = parsedOps.filter((op): op is ExactTextEditOp => op.kind === 'exact_text');
  const fullOps = parsedOps.filter((op): op is FullContentEditOp => op.kind === 'full_content');
  const patchOps = parsedOps.filter((op): op is UnifiedPatchEditOp => op.kind === 'unified_patch');
  const replacementOnlyOps = parsedOps.filter(
    (op): op is ReplacementOnlyEditOp => op.kind === 'replacement_only',
  );

  if (lineOps.length > 0 && textOps.length > 0) {
    return makeEditFileError(
      'edit_file cannot mix line-range edits and old_text/new_text edits in the same call.',
    );
  }

  let updatedContent = target.content;
  const targetEol: '\r\n' | '\n' =
    target.content.includes('\r\n') && !target.content.replace(/\r\n/g, '').includes('\n')
      ? '\r\n'
      : '\n';

  // Replacement-only fallback (when model passes { replacement: "..." } without start_line/old_text):
  // apply if it looks like a full-file replacement, otherwise reject cleanly without truncating the file.
  if (replacementOnlyOps.length > 0) {
    if (parsedOps.length > 1) {
      return makeEditFileError(
        `${replacementOnlyOps[0].indexLabel} passed "replacement" without "start_line" or "old_text". Add "start_line" and "end_line" (>= 1), OR use {"old_text": "<exact lines>", "new_text": "<new lines>"}.`,
      );
    }
    const onlyOp = replacementOnlyOps[0];
    if (!isLikelyFullFileReplacement(updatedContent, onlyOp.replacement)) {
      return makeEditFileError(
        `${onlyOp.indexLabel} passed "replacement" without "start_line" or "old_text" (cannot tell which lines to replace). Add "start_line" and "end_line" (>= 1), OR use {"old_text": "<exact existing lines>", "new_text": "<new lines>"}.`,
      );
    }
    updatedContent =
      targetEol === '\r\n' ? onlyOp.replacement.replace(/\r?\n/g, '\r\n') : onlyOp.replacement;
  }

  // Full-file replacement fallback
  if (fullOps.length > 0) {
    const nextRaw = fullOps[fullOps.length - 1].content;
    updatedContent = targetEol === '\r\n' ? nextRaw.replace(/\r?\n/g, '\r\n') : nextRaw;
  }

  // Unified diff patch fallback
  for (const op of patchOps) {
    const patched = applyUnifiedDiffPatch(updatedContent, op.patch);
    if (!patched.ok) {
      return makeEditFileError(patched.error);
    }
    updatedContent = patched.content;
  }

  // Apply line-range edits validated against original line bounds and applied bottom-to-top
  if (lineOps.length > 0) {
    const { lines, hasTrailingNewline, eol } = splitFileLines(updatedContent);
    const total = lines.length;

    const normalizedLineOps: LineRangeEditOp[] = [];
    for (const op of lineOps) {
      // Allow appending right after EOF (start_line === total + 1) or inserting into empty file (start_line === 1)
      if (total === 0) {
        if (op.startLine !== 1) {
          return makeEditFileError(
            `Line range ${op.startLine}-${op.endLine} is out of bounds for empty file '${target.filename}' (use start_line: 1).`,
          );
        }
        normalizedLineOps.push({ ...op, startLine: 1, endLine: 0 });
        continue;
      }

      if (op.startLine > total + 1) {
        return makeEditFileError(
          `Line range ${op.startLine}-${op.endLine} is out of bounds for '${target.filename}' (${total} lines).`,
        );
      }

      const clampedEnd = op.startLine === total + 1 ? total : Math.min(op.endLine, total);
      // Automatically strip accidental `read_attached_chunk` "12: " prefixes if they match startLine
      const prefixCheck = stripReadChunkLineNumberPrefixes(op.replacement, op.startLine);
      normalizedLineOps.push({
        ...op,
        endLine: clampedEnd,
        replacement: prefixCheck.didStrip ? prefixCheck.stripped : op.replacement,
      });
    }

    const sortedByStart = [...normalizedLineOps].sort((a, b) => a.startLine - b.startLine);
    for (let i = 1; i < sortedByStart.length; i++) {
      const prev = sortedByStart[i - 1];
      const curr = sortedByStart[i];
      if (curr.startLine <= prev.endLine) {
        return makeEditFileError(
          `Overlapping line-range edits: ${prev.startLine}-${prev.endLine} and ${curr.startLine}-${curr.endLine}.`,
        );
      }
    }

    const workingLines = [...lines];
    const descending = [...sortedByStart].reverse();
    for (const op of descending) {
      const replacementLines = splitReplacementLines(op.replacement);
      if (op.endLine < op.startLine) {
        // Pure insertion (empty file or append at total + 1)
        workingLines.splice(op.startLine - 1, 0, ...replacementLines);
      } else {
        workingLines.splice(op.startLine - 1, op.endLine - op.startLine + 1, ...replacementLines);
      }
    }

    updatedContent = joinFileLines(
      workingLines,
      hasTrailingNewline || (total === 0 && workingLines.length > 0 && target.content.endsWith('\n')),
      eol,
    );
  }

  // Apply exact-text edits sequentially with multi-tier local-LLM resilience:
  // 1. Exact match (with CRLF alignment)
  // 2. Strip accidental `read_attached_chunk` "12: " prefixes
  // 3. Trailing-whitespace normalized line match
  // 4. Indentation-agnostic trimmed line-block match (preserving file base indentation)
  for (const op of textOps) {
    const fileHasCrlf = updatedContent.includes('\r\n');
    const alignEol = (s: string) => (fileHasCrlf ? s.replace(/\r?\n/g, '\r\n') : s.replace(/\r\n/g, '\n'));

    let effectiveOld = op.oldText;
    let effectiveNew = op.newText;

    // Tier 1: Exact substring match (raw, then EOL-aligned)
    let spans = findExactSpans(updatedContent, effectiveOld);
    if (spans.length === 0) {
      const eolOld = alignEol(effectiveOld);
      if (eolOld !== effectiveOld) {
        const eolSpans = findExactSpans(updatedContent, eolOld);
        if (eolSpans.length > 0) {
          spans = eolSpans;
          effectiveOld = eolOld;
          effectiveNew = alignEol(effectiveNew);
        }
      }
    }

    // Tier 2: Strip accidental `read_attached_chunk` "12: " line-number prefixes
    let inferredStartHint = op.hintStartLine;
    if (spans.length === 0) {
      const strippedOld = stripReadChunkLineNumberPrefixes(effectiveOld);
      if (strippedOld.didStrip) {
        const strippedNew = stripReadChunkLineNumberPrefixes(effectiveNew);
        const candidateOld = alignEol(strippedOld.stripped);
        const candidateNew = strippedNew.didStrip
          ? alignEol(strippedNew.stripped)
          : alignEol(effectiveNew);
        let candidateSpans = findExactSpans(updatedContent, candidateOld);
        if (candidateSpans.length === 0) {
          candidateSpans = findLineNormalizedSpans(updatedContent, candidateOld, 'trim_end');
        }
        if (candidateSpans.length === 0) {
          candidateSpans = findLineNormalizedSpans(updatedContent, candidateOld, 'trim_both');
        }
        if (candidateSpans.length > 0) {
          spans = candidateSpans;
          effectiveOld = candidateOld;
          effectiveNew = candidateNew;
          if (!inferredStartHint && strippedOld.firstLineNum) {
            inferredStartHint = strippedOld.firstLineNum;
          }
        }
      }
    }

    // Tier 3: Trailing-whitespace normalized line-block match
    if (spans.length === 0) {
      const trimEndSpans = findLineNormalizedSpans(updatedContent, effectiveOld, 'trim_end');
      if (trimEndSpans.length > 0) {
        spans = trimEndSpans;
        effectiveNew = alignEol(effectiveNew);
      }
    }

    // Tier 4: Indentation-agnostic trimmed line-block match (re-indents replacement)
    if (spans.length === 0) {
      const trimBothSpans = findLineNormalizedSpans(updatedContent, effectiveOld, 'trim_both');
      if (trimBothSpans.length > 0) {
        spans = trimBothSpans;
      }
    }

    if (spans.length === 0) {
      return makeEditFileError(
        `old_text was not found in '${target.filename}'.${buildClosestMatchHint(updatedContent, op.oldText)}`,
      );
    }

    // Disambiguate multiple matches using start_line hint if available
    if (spans.length > 1 && !op.replaceAll) {
      if (inferredStartHint !== undefined) {
        const ranked = [...spans].sort(
          (a, b) =>
            Math.abs(a.lineNumber - inferredStartHint!) -
            Math.abs(b.lineNumber - inferredStartHint!),
        );
        const bestDist = Math.abs(ranked[0].lineNumber - inferredStartHint);
        const secondDist = Math.abs(ranked[1].lineNumber - inferredStartHint);
        if (bestDist <= 15 && bestDist < secondDist) {
          spans = [ranked[0]];
        }
      }

      if (spans.length > 1) {
        const locations = spans.slice(0, 6).map((s) => `L${s.lineNumber}`).join(', ');
        return makeEditFileError(
          `old_text matched ${spans.length} locations in '${target.filename}' (${locations}). Include more surrounding context, pass start_line to pick one, or set replace_all: true.`,
        );
      }
    }

    // Apply replacements from end to start so offsets stay valid
    const targets = op.replaceAll ? [...spans].reverse() : [spans[0]];
    const currentEol: '\r\n' | '\n' = fileHasCrlf ? '\r\n' : '\n';
    for (const span of targets) {
      const replacementPiece =
        span.indentDelta || span.removeIndentCols
          ? adjustReplacementIndentation(effectiveNew, span, currentEol)
          : alignEol(effectiveNew);
      updatedContent =
        updatedContent.slice(0, span.start) + replacementPiece + updatedContent.slice(span.end);
    }
  }

  const nextTitle =
    explicitTitle ?? (renamedFrom ? formatTitleFromFilename(nextFilename) : target.title);
  const nextLanguage = renamedFrom
    ? inferLanguageFromFilename(nextFilename, explicitLanguage)
    : explicitLanguage
      ? inferLanguageFromFilename(nextFilename, explicitLanguage)
      : target.language;

  const updatedArtifact: GeneratedFileArtifact = {
    ...target,
    filename: nextFilename,
    title: nextTitle,
    language: nextLanguage,
    content: updatedContent,
  };

  const { linesChanged, previewDiff: rawDiff } = computeLineDiff(target.content, updatedContent);
  const previewDiff =
    renamedFrom && linesChanged === 0 ? `(renamed ${renamedFrom} -> ${nextFilename})` : rawDiff;
  const totalLines = countLines(updatedContent);
  const resultMessage = renamedFrom
    ? linesChanged > 0
      ? `Renamed '${renamedFrom}' to '${updatedArtifact.filename}' and updated ${linesChanged} line(s) (${totalLines} total lines). Do NOT paste the full file contents in your reply—only summarize the changes made.`
      : `Renamed '${renamedFrom}' to '${updatedArtifact.filename}' (${totalLines} total lines). Do NOT paste the full file contents in your reply.`
    : `Updated '${updatedArtifact.filename}' (${linesChanged} line(s) changed, ${totalLines} total lines). Do NOT paste the full file contents in your reply—only summarize the changes made.`;

  return {
    ok: true,
    artifact: updatedArtifact,
    ...(renamedFrom ? { renamedFrom } : {}),
    linesChanged,
    totalLines,
    previewDiff,
    toolResultJson: JSON.stringify({
      status: 'ok',
      filename: updatedArtifact.filename,
      ...(renamedFrom ? { renamed_from: renamedFrom } : {}),
      linesChanged,
      totalLines,
      previewDiff,
      message: resultMessage,
    }),
  };
}

// ---------------------------------------------------------------------------
// 3. `read_attached_chunk` tool & `buildAttachedFileIndex`
// ---------------------------------------------------------------------------

const MAX_OUTLINE_ENTRIES = 15;

const OUTLINE_PATTERNS: RegExp[] = [
  /^(#{1,6}\s+.+)$/,
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
  /^(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
  /^(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
  /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/,
  /^(?:async\s+)?def\s+([A-Za-z_][\w]*)\s*\(/,
  /^class\s+([A-Za-z_][\w]*)\s*[:(]/,
  /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|trait|impl|mod)\s+([A-Za-z_][\w:<>,\s]*)/,
  /^func\s+(?:\([^)]+\)\s+)?([A-Za-z_][\w]*)\s*\(/,
  /^type\s+([A-Za-z_][\w]*)\s+(?:struct|interface)\b/,
  /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|INDEX|FUNCTION|PROCEDURE)\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)/i,
  /^\[([^\]]+)\]\s*$/,
];

function extractOutlineEntries(lines: string[]): string[] {
  const entries: string[] = [];

  for (let i = 0; i < lines.length && entries.length < MAX_OUTLINE_ENTRIES; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.length > 240) continue;

    let matched = false;
    for (const pattern of OUTLINE_PATTERNS) {
      if (pattern.test(trimmed)) {
        entries.push(`L${i + 1}: ${safeTruncateChars(trimmed, 80)}`);
        matched = true;
        break;
      }
    }

    if (
      !matched &&
      (/^([A-Za-z0-9_.-]+):(?:\s|$)/.test(lines[i]) ||
        /^\s{1,2}"([^"]{1,60})"\s*:/.test(lines[i]))
    ) {
      entries.push(`L${i + 1}: ${safeTruncateChars(trimmed, 80)}`);
    }
  }

  return entries;
}

export function buildAttachedFileIndex(name: string, content: string): string {
  const { lines } = splitFileLines(content);
  const totalLines = lines.length;
  const byteCount = new TextEncoder().encode(content).length;
  const outline = extractOutlineEntries(lines);

  const header = `Attached file: ${name} (${totalLines} lines, ${byteCount} bytes)`;
  const outlineBlock =
    outline.length > 0
      ? `Outline (${outline.length}${outline.length === MAX_OUTLINE_ENTRIES ? '+' : ''}):\n${outline.map((entry) => `- ${entry}`).join('\n')}`
      : 'Outline: no structural headings/symbols detected';

  return `${header}\n${outlineBlock}\nUse ${SEARCH_ATTACHED_FILE_TOOL_NAME}(filename="${name}", query="...") to search keywords, or ${READ_ATTACHED_CHUNK_TOOL_NAME}(filename="${name}", start_line=1, end_line=${Math.min(MAX_ATTACHED_CHUNK_LINES, Math.max(1, totalLines))}) to read numbered lines.`;
}

function makeReadChunkError(error: string): ReadAttachedChunkToolResult {
  return {
    ok: false,
    error,
    toolResultJson: JSON.stringify({ status: 'error', error }),
  };
}

export function executeReadAttachedChunkTool(
  rawArguments: string,
  attachedFiles: AttachedFileInput[],
): ReadAttachedChunkToolResult {
  const args = parseToolArgumentsJson(rawArguments);
  if (!args) {
    return makeReadChunkError(
      'Invalid JSON arguments for read_attached_chunk. Provide an object with optional filename, start_line, and end_line.',
    );
  }

  const requestedReadFilename = extractEditTargetFilename(args);
  if (args.filename !== undefined && args.filename !== null && typeof args.filename !== 'string') {
    return makeReadChunkError('read_attached_chunk "filename" must be a string when provided.');
  }

  const match = resolveFileByName(
    attachedFiles,
    requestedReadFilename || undefined,
    (f) => f.name,
    'No attached files are available in this conversation.',
    true,
  );
  if (!match.ok) {
    return makeReadChunkError(match.error);
  }

  const target = match.item;
  const startField = pickFirstDefinedField(args, START_LINE_ALIAS_KEYS);
  const startLine = startField === null ? 1 : parsePositiveIntLike(startField.value);
  if (startLine === null) {
    return makeReadChunkError('read_attached_chunk "start_line" must be a positive integer (>= 1).');
  }

  const endField = pickFirstDefinedField(args, END_LINE_ALIAS_KEYS);
  let parsedEndLine: number | undefined;
  if (endField !== null) {
    const candidateEnd = parsePositiveIntLike(endField.value);
    if (candidateEnd === null || candidateEnd < startLine) {
      return makeReadChunkError(
        `read_attached_chunk "end_line" must be an integer >= start_line (${startLine}).`,
      );
    }
    parsedEndLine = candidateEnd;
  }

  const { lines } = splitFileLines(target.content);
  const totalLines = lines.length;

  if (totalLines === 0) {
    if (startLine > 1) {
      return makeReadChunkError(
        `start_line (${startLine}) exceeds total lines (0) in '${target.name}'.`,
      );
    }
    return {
      ok: true,
      filename: target.name,
      startLine: 1,
      endLine: 0,
      totalLines: 0,
      linesReturned: 0,
      hasMore: false,
      capped: false,
      content: '',
      toolResultJson: JSON.stringify({
        status: 'ok',
        filename: target.name,
        start_line: 1,
        end_line: 0,
        total_lines: 0,
        lines_returned: 0,
        has_more: false,
        content: '',
      }),
    };
  }

  if (startLine > totalLines) {
    return makeReadChunkError(
      `start_line (${startLine}) exceeds total lines (${totalLines}) in '${target.name}'.`,
    );
  }

  const maxAllowedEnd = startLine + MAX_ATTACHED_CHUNK_LINES - 1;
  const requestedEnd = parsedEndLine ?? maxAllowedEnd;
  const capped = requestedEnd - startLine + 1 > MAX_ATTACHED_CHUNK_LINES;
  const effectiveEnd = Math.min(totalLines, requestedEnd, maxAllowedEnd);

  const slice = lines.slice(startLine - 1, effectiveEnd);
  const numberedContent = slice.map((line, idx) => `${startLine + idx}: ${line}`).join('\n');
  const hasMore = effectiveEnd < totalLines;

  return {
    ok: true,
    filename: target.name,
    startLine,
    endLine: effectiveEnd,
    totalLines,
    linesReturned: slice.length,
    hasMore,
    capped,
    content: numberedContent,
    toolResultJson: JSON.stringify({
      status: 'ok',
      filename: target.name,
      start_line: startLine,
      end_line: effectiveEnd,
      total_lines: totalLines,
      lines_returned: slice.length,
      has_more: hasMore,
      ...(hasMore ? { next_start_line: effectiveEnd + 1 } : {}),
      ...(capped ? { note: `Capped at ${MAX_ATTACHED_CHUNK_LINES} lines per read.` } : {}),
      content: numberedContent,
    }),
  };
}

const DEFAULT_ATTACHED_SEARCH_MATCHES = 25;
const MAX_ATTACHED_SEARCH_MATCHES = 50;
const MAX_ATTACHED_SEARCH_LINE_CHARS = 220;
const MAX_ATTACHED_SEARCH_CONTEXT_LINES = 5;

function makeSearchAttachedFileError(error: string): SearchAttachedFileToolResult {
  return {
    ok: false,
    error,
    toolResultJson: JSON.stringify({ status: 'error', error }),
  };
}

/**
 * Searches keywords or regex patterns across attached, Files-tab, or generated session files,
 * returning compact line-numbered matches and optional context lines so models can jump directly
 * to relevant sections of large files without reading hundreds of lines sequentially.
 */
export function executeSearchAttachedFileTool(
  rawArguments: string,
  attachedFiles: AttachedFileInput[],
): SearchAttachedFileToolResult {
  const args = parseToolArgumentsJson(rawArguments);
  if (!args) {
    return makeSearchAttachedFileError(
      'Invalid JSON arguments for search_attached_file. Provide an object with a non-empty "query" string.',
    );
  }

  const queryField = pickFirstNonEmptyStringField(args, [
    'query',
    'keyword',
    'pattern',
    'search',
    'text',
    'term',
  ]);
  const query = queryField?.value.trim() ?? '';
  if (!query) {
    return makeSearchAttachedFileError('search_attached_file requires a non-empty "query" string.');
  }

  if (args.filename !== undefined && args.filename !== null && typeof args.filename !== 'string') {
    return makeSearchAttachedFileError('search_attached_file "filename" must be a string when provided.');
  }
  const requestedFilename = extractEditTargetFilename(args);

  if (attachedFiles.length === 0) {
    return makeSearchAttachedFileError('No attached or session files are available to search.');
  }

  let filesToSearch: AttachedFileInput[];
  if (requestedFilename) {
    const match = resolveFileByName(
      attachedFiles,
      requestedFilename,
      (f) => f.name,
      'No attached or session files are available to search.',
      false,
    );
    if (!match.ok) {
      return makeSearchAttachedFileError(match.error);
    }
    filesToSearch = [match.item];
  } else {
    filesToSearch = attachedFiles;
  }

  const caseSensitiveField = pickFirstDefinedField(args, ['case_sensitive', 'caseSensitive']);
  const caseSensitive =
    caseSensitiveField !== null ? parseBooleanLike(caseSensitiveField.value) === true : false;

  const regexField = pickFirstDefinedField(args, ['regex', 'use_regex', 'is_regex']);
  const useRegex = regexField !== null ? parseBooleanLike(regexField.value) === true : false;

  const contextField = pickFirstDefinedField(args, ['context_lines', 'contextLines', 'context']);
  let contextLines = 1;
  if (contextField !== null) {
    const val = contextField.value;
    if (val === 0 || val === '0') {
      contextLines = 0;
    } else {
      const parsedCtx = parsePositiveIntLike(val);
      if (parsedCtx === null) {
        return makeSearchAttachedFileError(
          'search_attached_file "context_lines" must be an integer between 0 and 5.',
        );
      }
      contextLines = Math.min(MAX_ATTACHED_SEARCH_CONTEXT_LINES, parsedCtx);
    }
  }

  const maxMatchesField = pickFirstDefinedField(args, ['max_matches', 'maxMatches', 'limit']);
  let maxMatches = DEFAULT_ATTACHED_SEARCH_MATCHES;
  if (maxMatchesField !== null) {
    const parsedMax = parsePositiveIntLike(maxMatchesField.value);
    if (parsedMax === null) {
      return makeSearchAttachedFileError(
        `search_attached_file "max_matches" must be a positive integer (1..${MAX_ATTACHED_SEARCH_MATCHES}).`,
      );
    }
    maxMatches = Math.min(MAX_ATTACHED_SEARCH_MATCHES, parsedMax);
  }

  let compiledRegex: RegExp | null = null;
  if (useRegex) {
    try {
      compiledRegex = new RegExp(query, caseSensitive ? '' : 'i');
    } catch (err) {
      return makeSearchAttachedFileError(
        `Invalid search regex: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: SearchAttachedFileMatch[] = [];
  let totalMatches = 0;
  let truncated = false;

  const formatSnippet = (line: string) =>
    line.length > MAX_ATTACHED_SEARCH_LINE_CHARS
      ? `${line.slice(0, MAX_ATTACHED_SEARCH_LINE_CHARS - 3)}...`
      : line;

  for (const file of filesToSearch) {
    const { lines } = splitFileLines(file.content);
    for (let idx = 0; idx < lines.length; idx++) {
      const lineText = lines[idx];
      const isMatch = compiledRegex
        ? compiledRegex.test(lineText)
        : (caseSensitive ? lineText : lineText.toLowerCase()).includes(needle);
      if (!isMatch) continue;

      totalMatches += 1;
      if (matches.length >= maxMatches) {
        truncated = true;
        continue;
      }

      const matchEntry: SearchAttachedFileMatch = {
        filename: file.name,
        line: idx + 1,
        text: formatSnippet(lineText),
      };

      if (contextLines > 0) {
        const beforeStart = Math.max(0, idx - contextLines);
        if (beforeStart < idx) {
          matchEntry.contextBefore = [];
          for (let b = beforeStart; b < idx; b++) {
            matchEntry.contextBefore.push({ line: b + 1, text: formatSnippet(lines[b]) });
          }
        }
        const afterEnd = Math.min(lines.length - 1, idx + contextLines);
        if (afterEnd > idx) {
          matchEntry.contextAfter = [];
          for (let a = idx + 1; a <= afterEnd; a++) {
            matchEntry.contextAfter.push({ line: a + 1, text: formatSnippet(lines[a]) });
          }
        }
      }

      matches.push(matchEntry);
    }
  }

  const serializedMatches = matches.map((m) => ({
    filename: m.filename,
    line: m.line,
    text: m.text,
    ...(m.contextBefore?.length ? { context_before: m.contextBefore } : {}),
    ...(m.contextAfter?.length ? { context_after: m.contextAfter } : {}),
  }));

  return {
    ok: true,
    query,
    ...(requestedFilename ? { filename: filesToSearch[0].name } : {}),
    filesSearched: filesToSearch.length,
    totalMatches,
    truncated,
    matches,
    toolResultJson: JSON.stringify({
      status: 'ok',
      query,
      ...(requestedFilename ? { filename: filesToSearch[0].name } : {}),
      files_searched: filesToSearch.length,
      total_matches: totalMatches,
      matches_returned: matches.length,
      truncated,
      matches: serializedMatches,
    }),
  };
}

// ---------------------------------------------------------------------------
// 4. `search_memory` & `save_memory_note` tools
// ---------------------------------------------------------------------------

function makeSearchMemoryError(error: string): SearchMemoryToolResult {
  return {
    ok: false,
    error,
    toolResultJson: JSON.stringify({ status: 'error', error }),
  };
}

export function executeSearchMemoryTool(
  rawArguments: string,
  notes: MemoryNote[],
  sessionId?: string,
): SearchMemoryToolResult {
  const args = parseToolArgumentsJson(rawArguments);
  if (!args) {
    return makeSearchMemoryError(
      'Invalid JSON arguments for search_memory. Provide an object with a query string.',
    );
  }

  if (args.pinned_only !== undefined && typeof args.pinned_only !== 'boolean') {
    return makeSearchMemoryError('search_memory "pinned_only" must be a boolean.');
  }
  const pinnedOnly = args.pinned_only === true;

  if (args.include_linked !== undefined && typeof args.include_linked !== 'boolean') {
    return makeSearchMemoryError('search_memory "include_linked" must be a boolean.');
  }
  const includeLinked = args.include_linked !== false;

  const rawTag = typeof args.tag === 'string' ? normalizeTag(args.tag) : '';

  const rawQueryArg =
    args.query !== undefined
      ? args.query
      : args.keyword !== undefined
        ? args.keyword
        : args.search !== undefined
          ? args.search
          : args.term;

  if (rawQueryArg !== undefined && typeof rawQueryArg !== 'string') {
    return makeSearchMemoryError('search_memory "query" must be a string.');
  }
  const query = typeof rawQueryArg === 'string' ? rawQueryArg.trim() : '';

  if (!pinnedOnly && !query && !rawTag) {
    return makeSearchMemoryError(
      'search_memory requires a non-empty "query" or "tag" string (unless pinned_only is true).',
    );
  }

  let limit = DEFAULT_SEARCH_MEMORY_LIMIT;
  if (args.limit !== undefined) {
    if (typeof args.limit !== 'number' || !Number.isFinite(args.limit)) {
      return makeSearchMemoryError('search_memory "limit" must be a finite number.');
    }
    limit = Math.max(1, Math.min(MAX_SEARCH_MEMORY_LIMIT, Math.floor(args.limit)));
  }

  const isIndexOverview = /^(?:\*|all|index|overview|tree)$/i.test(query);
  const hits = retrieveMemoryNotes(notes, {
    query: !isIndexOverview && query ? query : undefined,
    tagFilter: rawTag || undefined,
    sessionId,
    limit,
    includeDisabled: false,
    requireApproved: true,
    pinnedOnly,
    expandWithLinkedNotes: includeLinked && !isIndexOverview,
  });

  const activeNotes = notes.filter((n) => !n.isDisabled && (!n.isSummary || n.userApproved));
  const graph = buildVaultGraph(activeNotes);
  const vaultTree = isIndexOverview ? buildVaultTree(graph) : undefined;
  const treeOverview = vaultTree
    ? vaultTree.roots.map((r) => ({
        title: r.title,
        children: r.children.map((c) => c.title),
      }))
    : undefined;
  const unlinkedTitles = vaultTree
    ? vaultTree.unlinked.slice(0, 12).map((n) => n.title)
    : undefined;

  const contentCharLimit =
    !pinnedOnly && !isIndexOverview && Boolean(query) && (limit <= 2 || hits.length === 1)
      ? MAX_SAVED_NOTE_CONTENT_CHARS
      : 320;
  const results: MemorySearchHitExcerpt[] = hits.map((hit) => {
    const tags = getNoteTags(hit.note);
    const outgoingLinks = (graph.outgoingById.get(hit.note.id) ?? []).map((n) => n.title);
    const backlinks = (graph.backlinksById.get(hit.note.id) ?? []).map((n) => n.title);
    const trimmedContent = hit.note.content.trim();
    const content = safeTruncateChars(trimmedContent, contentCharLimit);
    const isTruncated = content.length < trimmedContent.length;
    return {
      id: hit.note.id,
      title: hit.note.title,
      content,
      sourceReference: hit.note.sourceReference,
      isPinned: hit.note.isPinned,
      score: Number(hit.finalScore.toFixed(4)),
      ...(tags.length > 0 ? { tags } : {}),
      ...(outgoingLinks.length > 0 ? { outgoingLinks } : {}),
      ...(backlinks.length > 0 ? { backlinks } : {}),
      hopDistance: hit.hopDistance ?? 0,
      ...(hit.linkedVia ? { linkedVia: hit.linkedVia } : {}),
      ...(isTruncated ? { truncated: true } : {}),
    };
  });

  const activeNoteCount = activeNotes.length;

  return {
    ok: true,
    results,
    count: results.length,
    toolResultJson: JSON.stringify({
      status: 'ok',
      query,
      ...(rawTag ? { tag: rawTag } : {}),
      ...(treeOverview
        ? {
            rootTrees: treeOverview,
            unlinkedCount: vaultTree?.unlinked.length ?? 0,
            ...(unlinkedTitles && unlinkedTitles.length > 0 ? { unlinkedTitles } : {}),
            allTags: graph.allTags.slice(0, 12),
          }
        : {}),
      count: results.length,
      totalSavedNotes: activeNoteCount,
      results,
    }),
  };
}

const TRIVIAL_NOTE_FILLER_RE =
  /^(?:ok(?:ay)?|hi|hello|hey|yes|no|yep|nope|thanks?|thank you|thx|sure|cool|nice|test|testing|done|got it|n\/a|none)\.?$/i;

function normalizeStringListArg(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }
  return [];
}

function normalizeLinkListArg(value: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of normalizeStringListArg(value)) {
    const cleaned = raw.replace(/^\[\[|\]\]$/g, '').trim();
    const norm = normalizeLinkTarget(cleaned);
    if (!cleaned || !norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(cleaned);
  }
  return out;
}

function appendMissingWikilinksBounded(
  rawContent: string,
  requestedLinks: string[],
  maxChars: number,
): { content: string; truncated: boolean; addedLinks: string[] } {
  const existingTargets = new Set(extractWikilinks(rawContent).map((l) => l.normalizedTarget));
  const missingLinks: string[] = [];
  for (const linkTitle of requestedLinks) {
    const norm = normalizeLinkTarget(linkTitle.split('|')[0].split('#')[0]);
    if (!norm || existingTargets.has(norm)) continue;
    existingTargets.add(norm);
    missingLinks.push(linkTitle);
  }

  if (missingLinks.length === 0) {
    const bounded = safeTruncateChars(rawContent, maxChars);
    return {
      content: bounded,
      truncated: bounded.length < rawContent.length,
      addedLinks: [],
    };
  }

  const suffix = `\n\nRelated: ${missingLinks.map((l) => `[[${l}]]`).join(' · ')}`;
  if (rawContent.length + suffix.length <= maxChars) {
    return {
      content: `${rawContent}${suffix}`,
      truncated: false,
      addedLinks: missingLinks,
    };
  }

  // Reserve room for trailing wikilinks so `[[...]]` syntax is never sliced mid-bracket.
  const bodyBudget = maxChars - suffix.length;
  if (bodyBudget >= 24) {
    const boundedBody = safeTruncateChars(rawContent, bodyBudget).trimEnd();
    return {
      content: `${boundedBody}${suffix}`,
      truncated: boundedBody.length < rawContent.length,
      addedLinks: missingLinks,
    };
  }

  // Extreme edge case: the requested link suffix alone consumes nearly the whole budget.
  const boundedBody = safeTruncateChars(rawContent, maxChars);
  return {
    content: boundedBody,
    truncated: true,
    addedLinks: [],
  };
}

function makeSaveMemoryError(error: string): SaveMemoryNoteToolResult {
  return {
    ok: false,
    error,
    toolResultJson: JSON.stringify({ status: 'error', error }),
  };
}

export function executeSaveMemoryNoteTool(
  rawArguments: string,
  createId: () => string,
  sessionTitle?: string,
  sessionId?: string,
  options?: SaveMemoryNoteOptions,
): SaveMemoryNoteToolResult {
  const args = parseToolArgumentsJson(rawArguments);
  if (!args) {
    return makeSaveMemoryError(
      'Invalid JSON arguments for save_memory_note. Provide an object with title and content.',
    );
  }

  const rawTitle = typeof args.title === 'string' ? args.title.trim() : '';
  if (!rawTitle) {
    return makeSaveMemoryError('save_memory_note requires a non-empty string "title" field.');
  }

  const rawContent = typeof args.content === 'string' ? args.content.trim() : '';
  if (!rawContent) {
    return makeSaveMemoryError('save_memory_note requires a non-empty string "content" field.');
  }

  if (args.is_pinned !== undefined && typeof args.is_pinned !== 'boolean') {
    return makeSaveMemoryError('save_memory_note optional "is_pinned" field must be a boolean.');
  }

  const isPinned = args.is_pinned === true;
  const nowMs = options?.nowMs ?? Date.now();
  const userApproved = options?.userApproved ?? true;

  // Reject trivial/filler saves so the Vault stays clean and high-signal while allowing short real rules (e.g. "Use Go").
  const plainCheck = rawContent.replace(/\[\[[^\]]+\]\]/g, '').replace(/#[a-z0-9_/-]+/gi, '').trim();
  if (!isPinned && (plainCheck.length < 4 || TRIVIAL_NOTE_FILLER_RE.test(plainCheck))) {
    return makeSaveMemoryError(
      'Vault note content is too short or trivial to save. Only save concise, durable rules, architecture decisions, or preferences.',
    );
  }

  const explicitTags = normalizeStringListArg(args.tags);
  const requestedLinks = normalizeLinkListArg(args.links);

  const boundedTitle = safeTruncateChars(rawTitle, 120);
  const { content: boundedContent, truncated: wasTruncated } = appendMissingWikilinksBounded(
    rawContent,
    requestedLinks,
    MAX_SAVED_NOTE_CONTENT_CHARS,
  );

  const mergedTags = extractTags(boundedContent, explicitTags);

  const trimmedSessionTitle = sessionTitle?.trim();
  const sourceReference = trimmedSessionTitle
    ? `Saved via AI tool (${safeTruncateChars(trimmedSessionTitle, 60)})`
    : 'Saved via AI tool';

  const duplicate = options?.existingNotes
    ? findDuplicateMemoryNote(options.existingNotes, {
        title: boundedTitle,
        content: boundedContent,
        sessionId,
      })
    : null;

  if (duplicate) {
    const existingTags = duplicate.tags ?? [];
    const combinedTags = extractTags(duplicate.content, [...existingTags, ...explicitTags]);
    const tagsChanged =
      combinedTags.length !== existingTags.length ||
      combinedTags.some((t, i) => t !== existingTags[i]);

    const linkMerge = appendMissingWikilinksBounded(
      duplicate.content,
      requestedLinks,
      MAX_SAVED_NOTE_CONTENT_CHARS,
    );
    const linksChanged = linkMerge.addedLinks.length > 0;
    const pinPromoted = isPinned && !duplicate.isPinned;

    if (pinPromoted || tagsChanged || linksChanged) {
      const updatedDuplicate: MemoryNote = {
        ...duplicate,
        content: linksChanged ? linkMerge.content : duplicate.content,
        ...(combinedTags.length > 0 ? { tags: combinedTags } : {}),
        isPinned: duplicate.isPinned || isPinned,
        updatedAt: nowMs,
      };
      const changes: string[] = [];
      if (pinPromoted) changes.push('pinned');
      if (tagsChanged) changes.push('tags');
      if (linksChanged) changes.push('links');
      return {
        ok: true,
        note: updatedDuplicate,
        action: 'updated',
        deduplicated: true,
        toolResultJson: JSON.stringify({
          status: 'ok',
          action: 'updated',
          deduplicated: true,
          id: updatedDuplicate.id,
          title: updatedDuplicate.title,
          isPinned: updatedDuplicate.isPinned,
          ...(combinedTags.length > 0 ? { tags: combinedTags } : {}),
          userApproved: updatedDuplicate.userApproved,
          sourceReference: updatedDuplicate.sourceReference,
          message: `Updated existing memory note '${updatedDuplicate.title}' (${changes.join(', ')}; no duplicate created). Do NOT call save_memory_note again for this fact.`,
        }),
      };
    }

    return {
      ok: true,
      note: duplicate,
      action: 'already_exists',
      deduplicated: true,
      toolResultJson: JSON.stringify({
        status: 'ok',
        action: 'already_exists',
        deduplicated: true,
        id: duplicate.id,
        title: duplicate.title,
        isPinned: duplicate.isPinned,
        userApproved: duplicate.userApproved,
        sourceReference: duplicate.sourceReference,
        message: `Memory note '${duplicate.title}' is already saved (skipped duplicate). Do NOT call save_memory_note again for this fact—reply directly to the user.`,
      }),
    };
  }

  const note: MemoryNote = {
    id: `note_${createId().slice(0, 8)}`,
    ...(sessionId ? { sessionId } : {}),
    title: boundedTitle,
    content: boundedContent,
    sourceReference,
    sourceMessageIds: [],
    ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
    isPinned,
    isSummary: false,
    isDisabled: false,
    userApproved,
    createdAt: nowMs,
    updatedAt: nowMs,
  };

  return {
    ok: true,
    note,
    action: 'created',
    deduplicated: false,
    toolResultJson: JSON.stringify({
      status: 'ok',
      action: 'created',
      deduplicated: false,
      id: note.id,
      title: note.title,
      isPinned: note.isPinned,
      ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
      userApproved: note.userApproved,
      sourceReference: note.sourceReference,
      ...(wasTruncated ? { truncated: true } : {}),
      message: `Saved memory note '${note.title}'${note.isPinned ? ' (pinned)' : ''}. Do NOT call save_memory_note again for this fact.`,
    }),
  };
}

function makeSaveWorkspaceFileError(error: string): SaveWorkspaceFileToolResult {
  return {
    ok: false,
    error,
    toolResultJson: JSON.stringify({ status: 'error', error }),
  };
}

export function executeSaveWorkspaceFileTool(
  rawArguments: string,
  existingFiles: WorkspaceFile[],
  sessionSourceFiles: AttachedFileAttachment[],
  createId: () => string,
  options: SaveWorkspaceFileOptions = {},
): SaveWorkspaceFileToolResult {
  const args = parseToolArgumentsJson(rawArguments);
  if (!args) {
    return makeSaveWorkspaceFileError(
      'Invalid JSON arguments for save_workspace_file. Provide an object with filename and optional content.',
    );
  }

  const rawFilename = typeof args.filename === 'string' ? args.filename.trim() : '';
  if (!rawFilename) {
    return makeSaveWorkspaceFileError('save_workspace_file requires a non-empty string "filename".');
  }

  let resolvedContent = typeof args.content === 'string' ? args.content : '';
  if (!resolvedContent.trim()) {
    const match = resolveFileByName(
      sessionSourceFiles,
      rawFilename,
      (f) => f.name,
      'No content provided and no matching attached or generated file exists in this session.',
      true,
    );
    if (!match.ok) {
      return makeSaveWorkspaceFileError(
        `save_workspace_file requires "content" or a matching session file for '${rawFilename}'.`,
      );
    }
    resolvedContent = match.item.content;
  }

  if (!resolvedContent.trim()) {
    return makeSaveWorkspaceFileError('save_workspace_file content cannot be empty.');
  }

  const res = upsertWorkspaceFile(
    existingFiles,
    {
      filename: rawFilename,
      content: resolvedContent,
      title: typeof args.title === 'string' ? args.title : undefined,
      language: typeof args.language === 'string' ? args.language : undefined,
      source: 'ai',
    },
    createId,
    {
      allowAiEdit: options.allowAiFileEdits,
      nowMs: options.nowMs,
    },
  );

  if (!res.ok) {
    return makeSaveWorkspaceFileError(res.error);
  }

  const lines = countLines(res.file.content);
  return {
    ok: true,
    file: res.file,
    files: res.files,
    action: res.action,
    toolResultJson: JSON.stringify({
      status: 'ok',
      action: res.action,
      id: res.file.id,
      filename: res.file.filename,
      language: res.file.language,
      lines,
      sizeBytes: res.file.sizeBytes,
      message: `${res.action === 'created' ? 'Saved' : 'Updated'} '${res.file.filename}' (${lines} lines) in the persistent Files tab. Future chats can inspect it via read_attached_chunk.`,
    }),
  };
}

function makeDeleteFileError(error: string): DeleteFileToolResult {
  return {
    ok: false,
    error,
    toolResultJson: JSON.stringify({ status: 'error', error }),
  };
}

export function executeDeleteFileTool(
  rawArguments: string,
  existingFiles: WorkspaceFile[],
  options: { allowAiFileEdits?: boolean } = {},
): DeleteFileToolResult {
  const args = parseToolArgumentsJson(rawArguments);
  if (!args) {
    return makeDeleteFileError(
      'Invalid JSON arguments for delete_file. Provide an object with "filename".',
    );
  }

  const rawFilename = extractEditTargetFilename(args);
  if (!rawFilename) {
    return makeDeleteFileError('delete_file requires a non-empty string "filename" in the Files tab.');
  }

  const res = deleteWorkspaceFile(existingFiles, rawFilename, {
    allowAiEdit: options.allowAiFileEdits,
  });
  if (!res.ok) {
    return makeDeleteFileError(res.error);
  }

  return {
    ok: true,
    deleted: res.deleted,
    files: res.files,
    toolResultJson: JSON.stringify({
      status: 'ok',
      action: 'deleted',
      id: res.deleted.id,
      filename: res.deleted.filename,
      message: `Deleted '${res.deleted.filename}' from the persistent Files tab.`,
    }),
  };
}

function resolveMemoryNoteTarget(
  notes: MemoryNote[],
  args: Record<string, unknown>,
  toolName: string,
): { ok: true; note: MemoryNote } | { ok: false; error: string } {
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  const rawMatchTitle =
    typeof args.match_title === 'string'
      ? args.match_title.trim()
      : typeof args.target_title === 'string'
        ? args.target_title.trim()
        : !id && toolName === DELETE_MEMORY_TOOL_NAME && typeof args.title === 'string'
          ? args.title.trim()
          : '';

  if (!id && !rawMatchTitle) {
    return {
      ok: false,
      error: `${toolName} requires "id" (from search_memory) or "match_title" to identify the note.`,
    };
  }

  const activeNotes = notes.filter((n) => !n.isDisabled);
  if (id) {
    const byId = activeNotes.find((n) => n.id === id);
    if (!byId) {
      const disabledMatch = notes.find((n) => n.id === id && n.isDisabled);
      if (disabledMatch) {
        return {
          ok: false,
          error: `Memory note '${disabledMatch.title}' (${disabledMatch.id}) exists but is currently disabled/muted in the Vault.`,
        };
      }
      return { ok: false, error: `No active memory note found with id '${id}'.` };
    }
    return { ok: true, note: byId };
  }

  const targetNorm = normalizeLinkTarget(rawMatchTitle);
  const matches = activeNotes.filter((n) => normalizeLinkTarget(n.title) === targetNorm);
  if (matches.length === 0) {
    const disabledMatch = notes.find(
      (n) => n.isDisabled && normalizeLinkTarget(n.title) === targetNorm,
    );
    if (disabledMatch) {
      return {
        ok: false,
        error: `Memory note '${disabledMatch.title}' (${disabledMatch.id}) exists but is currently disabled/muted in the Vault.`,
      };
    }
    return { ok: false, error: `No active memory note found matching title '${rawMatchTitle}'.` };
  }
  if (matches.length > 1) {
    const ids = matches.map((n) => n.id).join(', ');
    return {
      ok: false,
      error: `Multiple memory notes match '${rawMatchTitle}' (${ids}). Re-call ${toolName} with an explicit "id".`,
    };
  }
  return { ok: true, note: matches[0] };
}

export function executeUpdateMemoryNoteTool(
  rawArguments: string,
  notes: MemoryNote[],
  options: { nowMs?: number } = {},
): UpdateMemoryNoteToolResult {
  const args = parseToolArgumentsJson(rawArguments);
  if (!args) {
    return {
      ok: false,
      error: 'Invalid JSON arguments for update_memory_note.',
      toolResultJson: JSON.stringify({
        status: 'error',
        error: 'Invalid JSON arguments for update_memory_note.',
      }),
    };
  }

  const target = resolveMemoryNoteTarget(notes, args, UPDATE_MEMORY_TOOL_NAME);
  if (!target.ok) {
    return {
      ok: false,
      error: target.error,
      toolResultJson: JSON.stringify({ status: 'error', error: target.error }),
    };
  }

  const hasNewTitle = typeof args.title === 'string' && args.title.trim().length > 0;
  const hasNewContent = typeof args.content === 'string' && args.content.trim().length > 0;
  const hasNewPin = typeof args.is_pinned === 'boolean';
  const hasNewTags = Array.isArray(args.tags) || typeof args.tags === 'string';
  const requestedLinks = normalizeLinkListArg(args.links);
  const hasNewLinks = requestedLinks.length > 0;
  if (!hasNewTitle && !hasNewContent && !hasNewPin && !hasNewTags && !hasNewLinks) {
    const err =
      'update_memory_note requires at least one updated field: "title", "content", "tags", "links", or "is_pinned".';
    return {
      ok: false,
      error: err,
      toolResultJson: JSON.stringify({ status: 'error', error: err }),
    };
  }

  const baseContent = hasNewContent ? String(args.content).trim() : target.note.content;
  const linkResult = hasNewLinks
    ? appendMissingWikilinksBounded(baseContent, requestedLinks, MAX_SAVED_NOTE_CONTENT_CHARS)
    : {
        content: hasNewContent
          ? safeTruncateChars(baseContent, MAX_SAVED_NOTE_CONTENT_CHARS)
          : baseContent,
        truncated: false,
      };
  const nextContent = linkResult.content;
  const nextExplicitTags = hasNewTags ? normalizeStringListArg(args.tags) : target.note.tags;
  const mergedUpdatedTags = extractTags(nextContent, nextExplicitTags);

  const updated: MemoryNote = {
    ...target.note,
    title: hasNewTitle ? safeTruncateChars(String(args.title).trim(), 120) : target.note.title,
    content: nextContent,
    ...(mergedUpdatedTags.length > 0 ? { tags: mergedUpdatedTags } : { tags: undefined }),
    isPinned: hasNewPin ? Boolean(args.is_pinned) : target.note.isPinned,
    updatedAt: options.nowMs ?? Date.now(),
  };

  return {
    ok: true,
    note: updated,
    toolResultJson: JSON.stringify({
      status: 'ok',
      action: 'updated',
      id: updated.id,
      title: updated.title,
      isPinned: updated.isPinned,
      ...(mergedUpdatedTags.length > 0 ? { tags: mergedUpdatedTags } : {}),
      ...(linkResult.truncated ? { truncated: true } : {}),
      message: `Updated memory note '${updated.title}' (${updated.id}).`,
    }),
  };
}

export function executeDeleteMemoryNoteTool(
  rawArguments: string,
  notes: MemoryNote[],
): DeleteMemoryNoteToolResult {
  const args = parseToolArgumentsJson(rawArguments);
  if (!args) {
    return {
      ok: false,
      error: 'Invalid JSON arguments for delete_memory_note.',
      toolResultJson: JSON.stringify({
        status: 'error',
        error: 'Invalid JSON arguments for delete_memory_note.',
      }),
    };
  }

  const target = resolveMemoryNoteTarget(notes, args, DELETE_MEMORY_TOOL_NAME);
  if (!target.ok) {
    return {
      ok: false,
      error: target.error,
      toolResultJson: JSON.stringify({ status: 'error', error: target.error }),
    };
  }

  return {
    ok: true,
    deleted: target.note,
    toolResultJson: JSON.stringify({
      status: 'ok',
      action: 'deleted',
      id: target.note.id,
      title: target.note.title,
      message: `Deleted memory note '${target.note.title}' (${target.note.id}).`,
    }),
  };
}

export function executeListWorkspaceFilesTool(
  rawArguments: string,
  workspaceFiles: WorkspaceFile[],
): ListWorkspaceFilesToolResult {
  const parsed = rawArguments.trim() ? parseToolArgumentsJson(rawArguments) : {};
  if (rawArguments.trim() && !parsed) {
    return {
      ok: false,
      error: 'Invalid JSON arguments for list_workspace_files.',
      toolResultJson: JSON.stringify({
        status: 'error',
        error: 'Invalid JSON arguments for list_workspace_files.',
      }),
    };
  }
  const query = typeof parsed?.query === 'string' ? parsed.query.trim() : '';
  const sorted = filterAndSortWorkspaceFiles(workspaceFiles, query, 'updatedAt', 'desc');
  const files = sorted.map((f) => ({
    id: f.id,
    filename: f.filename,
    title: f.title,
    language: f.language,
    lines: countLines(f.content),
    sizeBytes: f.sizeBytes,
    lockedByUser: f.lockedByUser,
    updatedAt: f.updatedAt,
  }));

  return {
    ok: true,
    count: files.length,
    files,
    toolResultJson: JSON.stringify({
      status: 'ok',
      query: query || undefined,
      count: files.length,
      files,
    }),
  };
}
