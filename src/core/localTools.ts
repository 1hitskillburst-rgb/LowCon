import type { AgentExecutionProfile } from './agentPolicy';
import { isLocalEndpoint } from './privacy';
import {
  buildSwarmToolDefinition,
  canEnableSwarmTool,
  isAutoSwarmWorker,
  SWARM_TOOL_NAME,
  type SwarmWorkerOption,
} from './swarm';
import { parseToolArgumentsJson } from './tools';
import type {
  AgentPlanStep,
  AgentPlanStepStatus,
  AppSettings,
  LiveWebAppSession,
  LocalPermissionMode,
  McpServerConfig,
  McpToolDescriptor,
  ProjectToolsSettings,
  ToolDefinition,
  WebAppConsoleEntry,
} from './types';

export const LIST_FILES_TOOL_NAME = 'list_files';
export const FIND_FILES_TOOL_NAME = 'find_files';
export const FILE_OUTLINE_TOOL_NAME = 'file_outline';
export const READ_FILE_LINES_TOOL_NAME = 'read_file_lines';
export const READ_FILES_BATCH_TOOL_NAME = 'read_files_batch';
export const SEARCH_IN_FILES_TOOL_NAME = 'search_in_files';
export const WRITE_PROJECT_FILE_TOOL_NAME = 'write_project_file';
export const EDIT_PROJECT_FILE_TOOL_NAME = 'edit_project_file';
export const DELETE_PROJECT_FILE_TOOL_NAME = 'delete_project_file';
export const DELETE_DIRECTORY_TOOL_NAME = 'delete_directory';
export const CREATE_DIRECTORY_TOOL_NAME = 'create_directory';
export const MOVE_PROJECT_FILE_TOOL_NAME = 'move_project_file';
export const COPY_PROJECT_FILE_TOOL_NAME = 'copy_project_file';
export const GIT_STATUS_TOOL_NAME = 'git_status';
export const GIT_DIFF_TOOL_NAME = 'git_diff';
export const GIT_LOG_TOOL_NAME = 'git_log';
export const INSPECT_MEDIA_TOOL_NAME = 'inspect_media';
export const REVERT_PROJECT_CHANGES_TOOL_NAME = 'revert_project_changes';
export const RUN_CHECK_TOOL_NAME = 'run_check';
export const PREVIEW_WEBAPP_TOOL_NAME = 'preview_webapp';
export const UPDATE_PLAN_TOOL_NAME = 'update_plan';

export const SCOPED_FOLDER_TOOL_NAMES = new Set([
  LIST_FILES_TOOL_NAME,
  FIND_FILES_TOOL_NAME,
  FILE_OUTLINE_TOOL_NAME,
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
]);

export const LIST_FILES_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: LIST_FILES_TOOL_NAME,
    description:
      'List files and subfolders inside the user-selected local project folder (scoped; ignores node_modules/.git/dist/target).',
    parameters: {
      type: 'object',
      properties: {
        subdir: { type: 'string' },
        max_entries: { type: 'integer', minimum: 1, maximum: 500 },
        max_depth: { type: 'integer', minimum: 1, maximum: 8 },
      },
      additionalProperties: false,
    },
  },
};

export const FIND_FILES_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: FIND_FILES_TOOL_NAME,
    description:
      'Find files matching a glob or filename pattern (e.g. "*.test.ts", "src/**/*.tsx", "router") strictly inside the scoped local project folder.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string' },
        subdir: { type: 'string' },
        max_results: { type: 'integer', minimum: 1, maximum: 300 },
        include_dirs: { type: 'boolean' },
      },
      required: ['pattern'],
      additionalProperties: false,
    },
  },
};

export const FILE_OUTLINE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: FILE_OUTLINE_TOOL_NAME,
    description:
      'Extract a compact symbol/section outline (functions, classes, routes, exports, HTML IDs/forms) with line numbers from a file so you can jump straight to target lines with read_file_lines.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        max_symbols: { type: 'integer', minimum: 10, maximum: 80 },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
};

export const READ_FILE_LINES_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: READ_FILE_LINES_TOOL_NAME,
    description:
      'Read 1-indexed line ranges (max 120 lines per call) from a file inside the user-selected local project folder.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        start_line: { type: 'integer', minimum: 1 },
        end_line: { type: 'integer', minimum: 1 },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
};

export const READ_FILES_BATCH_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: READ_FILES_BATCH_TOOL_NAME,
    description:
      'Read line ranges from up to 8 files inside the scoped local project folder in a single call to save tool turns.',
    parameters: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              start_line: { type: 'integer', minimum: 1 },
              end_line: { type: 'integer', minimum: 1 },
            },
            required: ['path'],
          },
        },
        max_lines_per_file: { type: 'integer', minimum: 10, maximum: 120 },
      },
      required: ['files'],
      additionalProperties: false,
    },
  },
};

export const SEARCH_IN_FILES_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: SEARCH_IN_FILES_TOOL_NAME,
    description:
      'Search keywords or regex patterns across files (or a single large file via subdir/path) in the user-selected local project folder. Returns matching relative paths, line numbers, and optional context lines.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        subdir: { type: 'string' },
        file_pattern: { type: 'string' },
        case_sensitive: { type: 'boolean' },
        regex: { type: 'boolean' },
        context_lines: { type: 'integer', minimum: 0, maximum: 5 },
        max_matches: { type: 'integer', minimum: 1, maximum: 100 },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
};

export const WRITE_PROJECT_FILE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: WRITE_PROJECT_FILE_TOOL_NAME,
    description:
      'Create a new file or overwrite an entire file inside the user-selected local project folder. Requires explicit per-write user confirmation before touching disk.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  },
};

export const EDIT_PROJECT_FILE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: EDIT_PROJECT_FILE_TOOL_NAME,
    description:
      'Make a targeted surgical edit to an existing file in the scoped project folder without rewriting the entire file. Pass (old_text + new_text), an edits array, or (start_line + end_line + replacement). Requires explicit user Allow confirmation.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        old_text: { type: 'string' },
        new_text: { type: 'string' },
        replace_all: { type: 'boolean' },
        edits: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              old_text: { type: 'string' },
              new_text: { type: 'string' },
              replace_all: { type: 'boolean' },
            },
            required: ['old_text', 'new_text'],
          },
        },
        start_line: { type: 'integer', minimum: 1 },
        end_line: { type: 'integer', minimum: 1 },
        replacement: { type: 'string' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
};

export const DELETE_PROJECT_FILE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: DELETE_PROJECT_FILE_TOOL_NAME,
    description:
      'Delete a single regular file strictly inside the user-selected local project folder. Never deletes directories or paths outside the project root. Always requires explicit user Allow confirmation.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
};

export const CREATE_DIRECTORY_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: CREATE_DIRECTORY_TOOL_NAME,
    description:
      'Create a directory (including nested parents) strictly inside the scoped local project folder, and optionally move existing project files into it in one step (`move_files`). Requires user Allow confirmation.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        move_files: {
          type: 'array',
          items: { type: 'string' },
        },
        overwrite: { type: 'boolean' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
};

export const MOVE_PROJECT_FILE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: MOVE_PROJECT_FILE_TOOL_NAME,
    description:
      'Move or rename a file or folder strictly inside the scoped local project folder (creates destination parent directories automatically if needed). Requires user Allow confirmation.',
    parameters: {
      type: 'object',
      properties: {
        source: { type: 'string' },
        destination: { type: 'string' },
        overwrite: { type: 'boolean' },
      },
      required: ['source', 'destination'],
      additionalProperties: false,
    },
  },
};

export const DELETE_DIRECTORY_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: DELETE_DIRECTORY_TOOL_NAME,
    description:
      'Delete an empty (or recursive: true) directory strictly inside the scoped local project folder. Never deletes root, .git, symlinks, or paths outside project root. Always requires explicit user Allow confirmation.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        recursive: { type: 'boolean' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
};

export const COPY_PROJECT_FILE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: COPY_PROJECT_FILE_TOOL_NAME,
    description:
      'Copy a single regular file strictly inside the scoped local project folder (creates destination parent directories automatically if needed). Requires user Allow confirmation.',
    parameters: {
      type: 'object',
      properties: {
        source: { type: 'string' },
        destination: { type: 'string' },
        overwrite: { type: 'boolean' },
      },
      required: ['source', 'destination'],
      additionalProperties: false,
    },
  },
};

export const GIT_STATUS_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: GIT_STATUS_TOOL_NAME,
    description:
      'Read-only Git branch and changed-files status strictly inside the opened project folder.',
    parameters: {
      type: 'object',
      properties: {
        subdir: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
};

export const GIT_DIFF_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: GIT_DIFF_TOOL_NAME,
    description:
      'Read-only Git unified diff (working tree or staged) strictly inside the opened project folder.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        staged: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
};

export const GIT_LOG_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: GIT_LOG_TOOL_NAME,
    description:
      'Read-only recent Git commit history strictly inside the opened project folder.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 40 },
      },
      additionalProperties: false,
    },
  },
};

export const INSPECT_MEDIA_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: INSPECT_MEDIA_TOOL_NAME,
    description:
      'Inspect image/binary/data file metadata (dimensions, MIME type, PDF version/pages, CSV columns, JSON keys) strictly inside the scoped project folder.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
};

export const REVERT_PROJECT_CHANGES_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: REVERT_PROJECT_CHANGES_TOOL_NAME,
    description:
      'Revert recent local project edits/writes/deletes/moves/copies using pre-mutation snapshots strictly inside the scoped project folder. Requires user Allow confirmation.',
    parameters: {
      type: 'object',
      properties: {
        steps: { type: 'integer', minimum: 1, maximum: 10 },
        path: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
};

export const RUN_CHECK_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: RUN_CHECK_TOOL_NAME,
    description:
      'Run a finite, one-shot compiler, linter, or test command (e.g. "pytest", "npm test", "node --test", "python -c ...") after user Allow approval. Never run long-running watch modes or blocking dev servers when a one-shot test client or build check can verify the change.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        timeout_ms: { type: 'integer', minimum: 1000, maximum: 60000 },
      },
      required: ['command'],
      additionalProperties: false,
    },
  },
};

export const PREVIEW_WEBAPP_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: PREVIEW_WEBAPP_TOOL_NAME,
    description:
      'Launch a web app or game on an isolated localhost port and open its live preview mini-tab in the right sidebar. Pass `command` to run a backend or dev server (e.g. "node server.js", "python app.py", "npm run dev"; PORT env var is provided automatically), or omit `command` to serve static HTML/CSS/JS files. Keeps running until the user clicks X on the mini-tab.',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: 'Shell command to start the backend/dev server (e.g. "node clicker-app/server.js" or "python app.py"). Omit only for static HTML.',
        },
        port: { type: 'integer', minimum: 1024, maximum: 65535 },
        path: {
          type: 'string',
          description: 'Browser URL path to open (e.g. "/" or "/index.html" or "/clicker-app/index.html"). Never put server.js here.',
        },
        title: { type: 'string' },
        open: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
};

export const UPDATE_PLAN_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: UPDATE_PLAN_TOOL_NAME,
    description:
      'Create or update your visible multi-step Agent execution plan (3-8 short imperative steps). Call first on multi-step tasks, work through steps in order with at most one step in_progress, and mark each step done as soon as you complete it (never skip unfinished steps or check off only the last step).',
    parameters: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              status: {
                type: 'string',
                enum: ['pending', 'in_progress', 'done', 'failed', 'skipped'],
              },
            },
            required: ['title', 'status'],
            additionalProperties: false,
          },
        },
      },
      required: ['steps'],
      additionalProperties: false,
    },
  },
};

export interface RegisteredMcpTool {
  functionName: string;
  server: McpServerConfig;
  tool: McpToolDescriptor;
  definition: ToolDefinition;
}

function slugifyToolSegment(raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'tool';
}

export function buildMcpToolRegistry(
  mcpServers: McpServerConfig[] = [],
  maxTools = 16,
): {
  definitions: ToolDefinition[];
  entries: RegisteredMcpTool[];
  lookup: Map<string, RegisteredMcpTool>;
} {
  const definitions: ToolDefinition[] = [];
  const entries: RegisteredMcpTool[] = [];
  const lookup = new Map<string, RegisteredMcpTool>();
  const toolCap = Math.max(0, Math.floor(maxTools));
  if (toolCap === 0) {
    return { definitions, entries, lookup };
  }

  for (const server of mcpServers) {
    if (!server.enabled || !isLocalEndpoint(server.endpoint)) continue;
    const serverSlug = slugifyToolSegment(server.name).slice(0, 18);
    for (const tool of server.tools ?? []) {
      const toolSlug = slugifyToolSegment(tool.name).slice(0, 32);
      let fnName = `mcp_${serverSlug}_${toolSlug}`.slice(0, 60);
      let suffix = 2;
      while (lookup.has(fnName)) {
        fnName = `mcp_${serverSlug}_${toolSlug}_${suffix++}`.slice(0, 60);
      }

      const rawSchema =
        tool.inputSchema && typeof tool.inputSchema === 'object' && !Array.isArray(tool.inputSchema)
          ? tool.inputSchema
          : { type: 'object', properties: {} };

      const definition: ToolDefinition = {
        type: 'function',
        function: {
          name: fnName,
          description: `[MCP: ${server.name}] ${tool.description || tool.name}`.slice(0, 240),
          parameters: rawSchema,
        },
      };
      const entry: RegisteredMcpTool = {
        functionName: fnName,
        server,
        tool,
        definition,
      };
      definitions.push(definition);
      entries.push(entry);
      lookup.set(fnName, entry);
      if (definitions.length >= toolCap) {
        return { definitions, entries, lookup };
      }
    }
  }

  return { definitions, entries, lookup };
}

function stripSchemaDescriptions(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map((item) => stripSchemaDescriptions(item));
  }
  if (schema && typeof schema === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
      if (
        k === 'description' ||
        k === 'additionalProperties' ||
        k === 'minimum' ||
        k === 'maximum' ||
        k === 'default'
      ) {
        continue;
      }
      out[k] = stripSchemaDescriptions(v);
    }
    return out;
  }
  return schema;
}

function compactToolDefinition(def: ToolDefinition, micro = false): ToolDefinition {
  const shortDescriptions: Record<string, string> = {
    [LIST_FILES_TOOL_NAME]: 'Ls',
    [FIND_FILES_TOOL_NAME]: 'Glob',
    [FILE_OUTLINE_TOOL_NAME]: 'Outline',
    [READ_FILE_LINES_TOOL_NAME]: 'Read',
    [READ_FILES_BATCH_TOOL_NAME]: 'ReadBatch',
    [SEARCH_IN_FILES_TOOL_NAME]: 'Find',
    [WRITE_PROJECT_FILE_TOOL_NAME]: 'Write',
    [EDIT_PROJECT_FILE_TOOL_NAME]: micro ? 'Edit' : 'Edit',
    [DELETE_PROJECT_FILE_TOOL_NAME]: 'Del',
    [DELETE_DIRECTORY_TOOL_NAME]: 'Rmdir',
    [CREATE_DIRECTORY_TOOL_NAME]: 'Mkdir',
    [MOVE_PROJECT_FILE_TOOL_NAME]: 'Move',
    [COPY_PROJECT_FILE_TOOL_NAME]: 'Copy',
    [GIT_STATUS_TOOL_NAME]: 'GitStatus',
    [GIT_DIFF_TOOL_NAME]: 'GitDiff',
    [GIT_LOG_TOOL_NAME]: 'GitLog',
    [INSPECT_MEDIA_TOOL_NAME]: 'InspectMedia',
    [REVERT_PROJECT_CHANGES_TOOL_NAME]: 'Revert',
    [RUN_CHECK_TOOL_NAME]: 'Check',
    [PREVIEW_WEBAPP_TOOL_NAME]: 'Live localhost preview',
    [UPDATE_PLAN_TOOL_NAME]: 'Plan steps sequentially; mark each done.',
  };
  const compactDesc =
    shortDescriptions[def.function.name] ??
    (def.function.description.length > 64
      ? `${def.function.description.slice(0, 61)}...`
      : def.function.description);

  let compactParams = stripSchemaDescriptions(def.function.parameters) as Record<
    string,
    unknown
  >;
  if (def.function.name === EDIT_PROJECT_FILE_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        path: { type: 'string' },
        old_text: { type: 'string' },
        new_text: { type: 'string' },
      },
      required: ['path', 'old_text', 'new_text'],
    };
  } else if (def.function.name === WRITE_PROJECT_FILE_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['path', 'content'],
    };
  } else if (def.function.name === LIST_FILES_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        subdir: { type: 'string' },
      },
    };
  } else if (def.function.name === FIND_FILES_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        pattern: { type: 'string' },
        subdir: { type: 'string' },
      },
      required: ['pattern'],
    };
  } else if (def.function.name === READ_FILES_BATCH_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        files: { type: 'array' },
      },
      required: ['files'],
    };
  } else if (def.function.name === FILE_OUTLINE_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        path: { type: 'string' },
      },
      required: ['path'],
    };
  } else if (def.function.name === READ_FILE_LINES_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        path: { type: 'string' },
        start_line: { type: 'integer' },
        end_line: { type: 'integer' },
      },
      required: ['path'],
    };
  } else if (def.function.name === SEARCH_IN_FILES_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        query: { type: 'string' },
        subdir: { type: 'string' },
      },
      required: ['query'],
    };
  } else if (def.function.name === CREATE_DIRECTORY_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        path: { type: 'string' },
        move_files: { type: 'array' },
      },
      required: ['path'],
    };
  } else if (def.function.name === DELETE_DIRECTORY_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        path: { type: 'string' },
        recursive: { type: 'boolean' },
      },
      required: ['path'],
    };
  } else if (
    def.function.name === MOVE_PROJECT_FILE_TOOL_NAME ||
    def.function.name === COPY_PROJECT_FILE_TOOL_NAME
  ) {
    compactParams = {
      type: 'object',
      properties: {
        source: { type: 'string' },
        destination: { type: 'string' },
      },
      required: ['source', 'destination'],
    };
  } else if (def.function.name === RUN_CHECK_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        command: { type: 'string' },
      },
      required: ['command'],
    };
  } else if (def.function.name === PREVIEW_WEBAPP_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        command: { type: 'string' },
        path: { type: 'string' },
        title: { type: 'string' },
        open: { type: 'boolean' },
      },
    };
  } else if (def.function.name === UPDATE_PLAN_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              status: {
                type: 'string',
                enum: ['pending', 'in_progress', 'done', 'failed', 'skipped'],
              },
            },
            required: ['title', 'status'],
          },
        },
      },
      required: ['steps'],
    };
  } else if (def.function.name === SWARM_TOOL_NAME) {
    compactParams = {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              instructions: { type: 'string' },
              target_files: { type: 'array', items: { type: 'string' } },
              mode: { type: 'string', enum: ['read_only', 'edit'] },
            },
            required: ['title', 'instructions'],
          },
        },
        review_focus: { type: 'string' },
      },
      required: ['tasks'],
    };
  }

  return {
    type: 'function',
    function: {
      name: def.function.name,
      description: compactDesc,
      parameters: compactParams,
    },
  };
}

const WEBAPP_PREVIEW_INTENT_RE =
  /\b(web\s*app|webapp|website|web\s*page|webpage|html|frontend|full[-\s]?stack|game|canvas|localhost|preview|serve|server|react|vite|flask|fastapi|express|streamlit|interactive|play|launch|open\s+(?:the\s+)?(?:app|site|game|page))\b/i;

export function hasExplicitWebAppPreviewIntent(userMessage?: string): boolean {
  if (typeof userMessage !== 'string' || !userMessage.trim()) return false;
  return WEBAPP_PREVIEW_INTENT_RE.test(userMessage);
}

export function selectOptInLocalAndMcpTools(
  settings: Pick<AppSettings, 'projectTools' | 'mcpServers'> &
    Partial<Pick<AppSettings, 'swarm' | 'activeBackendType'>>,
  sessionKind: 'chat' | 'agent' = 'chat',
  options?: {
    profile?: AgentExecutionProfile;
    modelContextLimit?: number;
    includeSwarm?: boolean;
    userMessage?: string;
    swarmWorkerOptions?: readonly SwarmWorkerOption[];
    activeModelId?: string;
  },
): {
  definitions: ToolDefinition[];
  mcpLookup: Map<string, RegisteredMcpTool>;
} {
  const definitions: ToolDefinition[] = [];
  const project = settings.projectTools;
  const hasRootDir = Boolean(project?.rootDir?.trim());
  const hasScopedFolder =
    sessionKind === 'agent' ? hasRootDir : Boolean(project?.enabled && hasRootDir);

  const profile = options?.profile;
  const ctxLimit = profile?.effectiveContextLimit ?? options?.modelContextLimit;
  const isMicro = profile ? profile.contextTier === 'micro' : ctxLimit !== undefined && ctxLimit < 2048;
  const includeWriteProjectFile = ctxLimit === undefined || ctxLimit >= 1536;
  const includeDeleteProjectFile = ctxLimit === undefined || ctxLimit >= 4096;
  const includeDirectoryTools = ctxLimit === undefined || ctxLimit >= 4096;
  const includeExtraLifecycleTools = ctxLimit === undefined || ctxLimit > 8192;
  const includeOutline = ctxLimit === undefined || ctxLimit >= 2048;
  const includeSearch = profile ? profile.includeSearchTool : ctxLimit === undefined || ctxLimit >= 1536;
  const includeUpdatePlan = profile ? profile.includeUpdatePlan : ctxLimit === undefined || ctxLimit >= 3072;
  const includeRunCheck =
    (sessionKind === 'agent' || Boolean(project?.runCheckEnabled)) &&
    (profile ? profile.includeRunCheck : ctxLimit === undefined || ctxLimit >= 1536);
  const includePreviewWebApp =
    (sessionKind === 'agent' || Boolean(project?.runCheckEnabled) || hasScopedFolder) &&
    (profile ? profile.includeRunCheck : ctxLimit === undefined || ctxLimit >= 1536) &&
    (includeExtraLifecycleTools || hasExplicitWebAppPreviewIntent(options?.userMessage));
  const maxMcpTools = profile
    ? profile.maxMcpTools
    : ctxLimit !== undefined && ctxLimit < 2048
      ? 0
      : ctxLimit !== undefined && ctxLimit < 4096
        ? 2
        : 16;
  const useCompact =
    Boolean(profile?.useCompactToolSchemas) || (ctxLimit !== undefined && ctxLimit <= 32768);

  if (hasScopedFolder) {
    definitions.push(LIST_FILES_TOOL_DEFINITION);
    if (includeExtraLifecycleTools) {
      definitions.push(FIND_FILES_TOOL_DEFINITION);
    }
    if (includeOutline) {
      definitions.push(FILE_OUTLINE_TOOL_DEFINITION);
    }
    definitions.push(READ_FILE_LINES_TOOL_DEFINITION);
    if (includeExtraLifecycleTools) {
      definitions.push(READ_FILES_BATCH_TOOL_DEFINITION);
    }
    if (includeSearch) {
      definitions.push(SEARCH_IN_FILES_TOOL_DEFINITION);
    }
    definitions.push(EDIT_PROJECT_FILE_TOOL_DEFINITION);
    if (includeWriteProjectFile) {
      definitions.push(WRITE_PROJECT_FILE_TOOL_DEFINITION);
    }
    if (includeDirectoryTools) {
      definitions.push(CREATE_DIRECTORY_TOOL_DEFINITION);
      definitions.push(MOVE_PROJECT_FILE_TOOL_DEFINITION);
    }
    if (includeExtraLifecycleTools) {
      definitions.push(COPY_PROJECT_FILE_TOOL_DEFINITION);
    }
    if (includeDeleteProjectFile) {
      definitions.push(DELETE_PROJECT_FILE_TOOL_DEFINITION);
    }
    if (includeExtraLifecycleTools) {
      definitions.push(DELETE_DIRECTORY_TOOL_DEFINITION);
      definitions.push(REVERT_PROJECT_CHANGES_TOOL_DEFINITION);
      definitions.push(INSPECT_MEDIA_TOOL_DEFINITION);
      definitions.push(GIT_STATUS_TOOL_DEFINITION);
      definitions.push(GIT_DIFF_TOOL_DEFINITION);
      definitions.push(GIT_LOG_TOOL_DEFINITION);
    }
  }
  if (sessionKind === 'agent' && includeUpdatePlan) {
    definitions.push(UPDATE_PLAN_TOOL_DEFINITION);
  }
  const includeSwarm =
    sessionKind === 'agent' &&
    hasScopedFolder &&
    (ctxLimit === undefined || ctxLimit >= 2048) &&
    (options?.includeSwarm ??
      canEnableSwarmTool({
        swarm: settings.swarm,
        activeBackendType: settings.activeBackendType ?? 'lm_studio',
      }));
  if (includeSwarm) {
    definitions.push(
      buildSwarmToolDefinition({
        allowModelChoice: isAutoSwarmWorker(settings),
        workerOptions: options?.swarmWorkerOptions,
        activeModelId: options?.activeModelId,
      }),
    );
  }
  if (includeRunCheck) {
    definitions.push(RUN_CHECK_TOOL_DEFINITION);
  }
  if (includePreviewWebApp) {
    definitions.push(PREVIEW_WEBAPP_TOOL_DEFINITION);
  }

  const mcp = buildMcpToolRegistry(settings.mcpServers ?? [], maxMcpTools);
  definitions.push(...mcp.definitions);

  return {
    definitions: useCompact ? definitions.map((d) => compactToolDefinition(d, isMicro)) : definitions,
    mcpLookup: mcp.lookup,
  };
}

const DESTRUCTIVE_OR_RISKY_CMD_PATTERN =
  /(^|[\s;|&])(rm|del|erase|rmdir|rd|remove-item|format|mkfs|dd|shutdown|reboot|git\s+reset\s+--hard|git\s+push|git\s+clean|curl|wget|invoke-webrequest|iwr)\b/i;

export function shouldAutoApproveToolAction(
  mode: LocalPermissionMode | undefined,
  action: {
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
    command?: string;
    mcpRequireApproval?: boolean;
  },
): boolean {
  const effectiveMode: LocalPermissionMode = mode ?? 'default';
  if (effectiveMode === 'turbo') {
    return true;
  }
  if (effectiveMode === 'request_review') {
    return false;
  }
  if (
    action.kind === 'delete_project_file' ||
    action.kind === 'delete_directory' ||
    action.kind === 'delete_file'
  ) {
    // Destructive deletes always ask explicit user confirmation unless in turbo mode
    return false;
  }
  if (effectiveMode === 'default') {
    if (action.kind === 'preview_webapp' && !(action.command && action.command.trim())) {
      return true;
    }
    return action.kind === 'mcp_tool' && action.mcpRequireApproval === false;
  }
  // 'auto': auto-approve scoped folder writes/edits/dirs/moves/copies/reverts and non-destructive check/test commands
  if (
    action.kind === 'write_project_file' ||
    action.kind === 'edit_project_file' ||
    action.kind === 'create_directory' ||
    action.kind === 'move_project_file' ||
    action.kind === 'copy_project_file' ||
    action.kind === 'revert_project_changes' ||
    action.kind === 'mcp_tool'
  ) {
    return true;
  }
  if (action.kind === 'preview_webapp' && !(action.command && action.command.trim())) {
    return true;
  }
  const cmd = action.command?.trim() ?? '';
  return cmd.length > 0 && !DESTRUCTIVE_OR_RISKY_CMD_PATTERN.test(cmd);
}

export function buildLocalToolsPolicySection(
  projectTools: ProjectToolsSettings | undefined,
  mcpEntries: RegisteredMcpTool[],
  hasRunCheck: boolean,
  hasScopedFolderTools = Boolean(projectTools?.enabled && projectTools?.rootDir?.trim()),
  hasUpdatePlan = false,
  compact = false,
  hasSwarm = false,
  hasPreviewWebApp = false,
): string {
  const sections: string[] = [];

  if (hasUpdatePlan) {
    sections.push(
      compact
        ? `[Plan] update_plan: run steps in order, mark each done.`
        : `[Agent Execution Plan]
- \`update_plan\`: Track your visible task checklist (\`pending\`, \`in_progress\`, \`done\`, \`failed\`, \`skipped\`). For multi-step work, set an initial 3-6 step plan first, keep exactly one active step \`in_progress\`, work in order, and call \`update_plan\` to mark each step \`done\` as it finishes (or \`skipped\` if no longer needed). Never jump ahead to check off only the last step while earlier steps remain unfinished.`,
    );
  }

  if (hasScopedFolderTools && projectTools?.rootDir?.trim()) {
    sections.push(
      compact
        ? `[Project Root] ${projectTools.rootDir.trim()}`
        : `[Scoped Local Project Folder]
Root folder: ${projectTools.rootDir.trim()}
- \`list_files\`, \`find_files\`, \`file_outline\`, \`read_file_lines\`, \`read_files_batch\`, \`search_in_files\`: Inspect files strictly inside this project folder (\`find_files\` globs filenames; \`read_files_batch\` reads up to 8 files at once; call \`file_outline\` first on large files to locate exact line numbers).
- \`edit_project_file\`: Make targeted surgical edits to existing files (preferred over full rewrites; asks user confirmation with diff preview).
- \`write_project_file\`: Create a new file or overwrite an entire file in this folder (always asks the user for per-write confirmation).
- \`create_directory\` / \`move_project_file\` / \`copy_project_file\`: Create directories, move/rename, or copy files strictly inside this project folder.
- \`delete_project_file\` / \`delete_directory\`: Delete a regular file or directory strictly inside this project folder (always asks confirmation).
- \`revert_project_changes\` / \`inspect_media\`: Roll back recent project mutations from snapshots or inspect binary/image/PDF/structured metadata.
- \`git_status\` / \`git_diff\` / \`git_log\`: Read-only Git status, diff, and commit history scoped to this project folder.`,
    );
  }

  if (hasRunCheck) {
    sections.push(
      compact
        ? `[Checks] run_check: finite one-shot tests/builds only.`
        : `[Command / Test Runner]
- \`run_check\`: Propose a finite, one-shot compiler, build, or test command (waits for user Allow confirmation unless auto-approved). Always prefer commands that exit automatically (e.g. \`pytest\`, \`python -c "from app import app; ..."\`, \`node --test\`, \`npm test\`, \`npm run build\`) instead of blocking dev servers or \`--watch\` modes.`,
    );
  }

  if (hasPreviewWebApp) {
    sections.push(
      compact
        ? `[WebApp] preview_webapp: launch/serve localhost app/game (external CDNs blocked; use vanilla JS/local files; fix any returned console_errors).`
        : `[Live Localhost Web App Preview]
- \`preview_webapp\`: Launch a web app or game server (e.g. \`node server.js\`, \`python app.py\`, \`npm run dev\`) or omit \`command\` to serve static HTML/CSS/JS files directly (never run \`python3 -m http.server\` manually for static HTML). \`PORT\` is injected automatically—bind \`process.env.PORT\` or \`os.environ.get("PORT")\` on \`127.0.0.1\`. Use \`preview_webapp\` instead of \`run_check\` when launching interactive web apps or games so the server stays running until the user closes the tab.
- Runtime verification: \`preview_webapp\` captures iframe runtime \`console_errors\` (JS exceptions, failed script loads, GLSL shader compile errors) shortly after opening—always inspect and fix any reported \`console_errors\` (\`node --check\` does NOT catch GLSL or runtime DOM/WebGL errors).
- Offline privacy note: LowCon's desktop preview blocks all external CDN URLs (e.g. \`cdnjs.cloudflare.com\`, \`cdn.jsdelivr.net\`, \`unpkg.com\`). External \`<script>\` / \`<link>\` libraries will fail to load and cause a blank screen—use self-contained vanilla JS/Canvas/WebGL or local bundled files instead.`,
    );
  }

  if (hasSwarm) {
    sections.push(
      compact
        ? `[Swarm] ${SWARM_TOOL_NAME}: ONLY for explicit user request or 3+ repetitive multi-file subtasks; state your plan in 1–2 lines before calling.`
        : `[Sequential Local Swarm (Use Sparingly)]
- \`${SWARM_TOOL_NAME}\`: High-latency model-swap batch tool (unloads you, loads the small worker into VRAM, runs subtasks, then reloads you). Do NOT call \`${SWARM_TOOL_NAME}\` for ordinary questions, quick lookups, or 1–2 file edits—handle those directly. ONLY use \`${SWARM_TOOL_NAME}\` when explicitly requested by the user or when a large task obviously breaks into 3+ independent, repetitive subtasks across multiple files. Before calling \`${SWARM_TOOL_NAME}\`, write a brief 1–2 line summary of the subtasks you are delegating.`,
    );
  }

  if (mcpEntries.length > 0) {
    const toolLines = mcpEntries
      .map((e) => `- \`${e.functionName}\` (${e.server.name} · ${e.tool.name})`)
      .join('\n');
    sections.push(`[Local Loopback MCP Tools (127.0.0.1 Only)]\n${toolLines}`);
  }

  return sections.join('\n\n');
}

function normalizePlanStepStatus(raw: unknown): AgentPlanStepStatus {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (val === 'in_progress' || val === 'in-progress' || val === 'active' || val === 'running' || val === 'working') {
    return 'in_progress';
  }
  if (val === 'done' || val === 'completed' || val === 'complete' || val === 'finished') {
    return 'done';
  }
  if (val === 'failed' || val === 'error') {
    return 'failed';
  }
  if (val === 'skipped' || val === 'skip') {
    return 'skipped';
  }
  return 'pending';
}

export function enforceSingleInProgressPlanStep(steps: AgentPlanStep[]): AgentPlanStep[] {
  let seenInProgress = false;
  let changed = false;
  const normalized = steps.map((s) => {
    if (s.status === 'in_progress') {
      if (!seenInProgress) {
        seenInProgress = true;
        return s;
      }
      changed = true;
      return { ...s, status: 'pending' as const };
    }
    return s;
  });
  return changed ? normalized : steps;
}

export function promoteFirstPendingPlanStep(steps: AgentPlanStep[]): AgentPlanStep[] {
  const singleActive = enforceSingleInProgressPlanStep(steps);
  if (singleActive.length === 0 || singleActive.some((s) => s.status === 'in_progress')) {
    return singleActive;
  }
  const firstPendingIdx = singleActive.findIndex((s) => s.status === 'pending');
  if (firstPendingIdx < 0) {
    return singleActive;
  }
  return singleActive.map((s, idx) => (idx === firstPendingIdx ? { ...s, status: 'in_progress' } : s));
}

function buildTargetKeywordRegex(rawTarget: string): RegExp | null {
  const ext = rawTarget.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'html' || ext === 'htm') return /\b(html|markup|page|template|dom|frontend)\b/i;
  if (ext === 'css' || ext === 'scss') return /\b(css|style|styles|styling|stylesheet|layout)\b/i;
  if (ext === 'js' || ext === 'jsx' || ext === 'ts' || ext === 'tsx') {
    return /\b(js|ts|javascript|typescript|script|client|frontend|logic)\b/i;
  }
  if (ext === 'py') return /\b(py|python|flask|fastapi|django|server|backend|api)\b/i;
  if (ext === 'json' || ext === 'yaml' || ext === 'yml' || ext === 'toml') {
    return /\b(config|json|yaml|toml|data|schema|package)\b/i;
  }
  if (ext === 'md') return /\b(readme|docs|documentation|markdown)\b/i;
  return null;
}

const PLAN_VERIFY_STEP_RE = /\b(test|tests|build|check|verify|verification|lint|compile|run|validate|pytest)\b/i;
const PLAN_EDIT_STEP_RE =
  /\b(fix|edit|update|modify|implement|create|write|add|wire|connect|refactor|change|build|remove|delete|save|patch|rename|move)\b/i;
const PLAN_EXPLORE_STEP_RE =
  /\b(explore|list|discover|scan|search|find|locate|understand|project structure|codebase|workspace)\b/i;
const PLAN_READ_STEP_RE = /\b(inspect|read|review|examine|check|open|analyze|locate)\b/i;
const PLAN_VERIFY_ONLY_STEP_RE =
  /^\s*(verify|test|validate|run|build|lint|compile)\b|\b(test script|manual check|verification)\b/i;
const PLAN_FINAL_SUMMARY_STEP_RE =
  /^\s*(summarize|report|explain|present|deliver|share|outline|recap|respond|answer|conclude|wrap\s+up|final\s+summary)\b/i;

export function isFinalSummaryPlanStepTitle(title: string): boolean {
  const clean = title.trim();
  if (!clean) return false;
  if (PLAN_EDIT_STEP_RE.test(clean) && !/\b(changes|edits|fixes|results|findings|outcome)\b/i.test(clean)) {
    return false;
  }
  if (/\b(run|execute)\s+(tests?|build|check|lint|pytest|npm|node)\b/i.test(clean)) {
    return false;
  }
  return PLAN_FINAL_SUMMARY_STEP_RE.test(clean);
}

const SANDBOX_EXPLORE_TOOLS = new Set([
  LIST_FILES_TOOL_NAME,
  FIND_FILES_TOOL_NAME,
  SEARCH_IN_FILES_TOOL_NAME,
  'list_workspace_files',
  'search_attached_file',
]);

const SANDBOX_READ_TOOLS = new Set([
  READ_FILE_LINES_TOOL_NAME,
  READ_FILES_BATCH_TOOL_NAME,
  FILE_OUTLINE_TOOL_NAME,
  'read_attached_chunk',
]);

function isOpenPlanStatus(status: AgentPlanStepStatus): boolean {
  return status === 'in_progress' || status === 'pending';
}

function isReconcilablePlanStatus(status: AgentPlanStepStatus): boolean {
  return status === 'in_progress' || status === 'pending' || status === 'failed';
}

/**
 * Searches candidate indices in priority order: active `in_progress` step first,
 * then earlier/subsequent open steps up to `maxIndexInclusive`.
 */
function findPrioritizedPlanStepIndex(
  steps: AgentPlanStep[],
  predicate: (step: AgentPlanStep, idx: number) => boolean,
  maxIndexInclusive = steps.length - 1,
): number {
  const activeIdx = steps.findIndex((s) => s.status === 'in_progress');
  if (activeIdx >= 0 && activeIdx <= maxIndexInclusive && predicate(steps[activeIdx], activeIdx)) {
    return activeIdx;
  }
  const bound = Math.min(steps.length - 1, maxIndexInclusive);
  for (let i = 0; i <= bound; i++) {
    if (i === activeIdx) continue;
    if (predicate(steps[i], i)) {
      return i;
    }
  }
  return -1;
}

export function reconcilePlanStepsAfterToolAction(
  steps: AgentPlanStep[],
  action: { toolName: string; targetPath?: string; ok: boolean },
): AgentPlanStep[] {
  if (steps.length === 0) {
    return steps;
  }

  // Handle failed check or swarm runs by marking the matching step failed (until a later pass)
  if (!action.ok) {
    if (action.toolName === RUN_CHECK_TOOL_NAME) {
      const idx = findPrioritizedPlanStepIndex(
        steps,
        (s) => isOpenPlanStatus(s.status) && PLAN_VERIFY_STEP_RE.test(s.title),
      );
      if (idx >= 0) {
        return steps.map((s, i) => (i === idx ? { ...s, status: 'failed' as const } : s));
      }
    } else if (action.toolName === 'swarm') {
      const idx = findPrioritizedPlanStepIndex(
        steps,
        (s) =>
          isOpenPlanStatus(s.status) &&
          /\b(swarm|sub-?agents?|delegate|worker\s*model)\b/i.test(s.title),
      );
      if (idx >= 0) {
        return steps.map((s, i) => (i === idx ? { ...s, status: 'failed' as const } : s));
      }
    }
    return steps;
  }

  // Boundary guard: never let an early read/list/search jump past an unfinished
  // edit/write/create/implement step to prematurely check off a trailing review/verify step.
  const firstOpenEditIdx = steps.findIndex(
    (s) =>
      isReconcilablePlanStatus(s.status) &&
      !/^\s*(inspect|read|review|examine|explore|list|search|find)\b/i.test(s.title) &&
      PLAN_EDIT_STEP_RE.test(s.title),
  );
  const readSearchMaxIdx = firstOpenEditIdx >= 0 ? firstOpenEditIdx - 1 : steps.length - 1;

  let matchedIdx = -1;
  if (action.toolName === 'swarm') {
    matchedIdx = findPrioritizedPlanStepIndex(
      steps,
      (s) =>
        isReconcilablePlanStatus(s.status) &&
        /\b(swarm|sub-?agents?|delegate|worker\s*model)\b/i.test(s.title),
    );
  } else if (SANDBOX_EXPLORE_TOOLS.has(action.toolName)) {
    if (readSearchMaxIdx >= 0) {
      matchedIdx = findPrioritizedPlanStepIndex(
        steps,
        (s) => isOpenPlanStatus(s.status) && PLAN_EXPLORE_STEP_RE.test(s.title),
        readSearchMaxIdx,
      );
    }
  } else if (SANDBOX_READ_TOOLS.has(action.toolName) && action.targetPath?.trim()) {
    const rawTarget = action.targetPath.trim().toLowerCase();
    const baseName = rawTarget.split(/[\\/]/).pop() ?? rawTarget;
    const kwRegex = buildTargetKeywordRegex(baseName);
    if (readSearchMaxIdx >= 0) {
      matchedIdx = findPrioritizedPlanStepIndex(
        steps,
        (s) =>
          isOpenPlanStatus(s.status) &&
          PLAN_READ_STEP_RE.test(s.title) &&
          !PLAN_VERIFY_ONLY_STEP_RE.test(s.title) &&
          !PLAN_FINAL_SUMMARY_STEP_RE.test(s.title) &&
          (s.title.toLowerCase().includes(rawTarget) ||
            (baseName.length > 0 && s.title.toLowerCase().includes(baseName))),
        readSearchMaxIdx,
      );
      if (matchedIdx < 0 && kwRegex) {
        matchedIdx = findPrioritizedPlanStepIndex(
          steps,
          (s) =>
            isOpenPlanStatus(s.status) &&
            PLAN_READ_STEP_RE.test(s.title) &&
            !PLAN_VERIFY_ONLY_STEP_RE.test(s.title) &&
            !PLAN_FINAL_SUMMARY_STEP_RE.test(s.title) &&
            kwRegex.test(s.title),
          readSearchMaxIdx,
        );
      }
      // Generic inspect/read active step fallback (only when it is the active step)
      if (matchedIdx < 0) {
        const activeIdx = steps.findIndex((s) => s.status === 'in_progress');
        if (
          activeIdx >= 0 &&
          activeIdx <= readSearchMaxIdx &&
          /^\s*(inspect|read|examine|analyze|open)\b/i.test(steps[activeIdx].title) &&
          !PLAN_EDIT_STEP_RE.test(steps[activeIdx].title)
        ) {
          matchedIdx = activeIdx;
        }
      }
    }
  } else if (action.toolName === RUN_CHECK_TOOL_NAME || action.toolName === PREVIEW_WEBAPP_TOOL_NAME) {
    // Only mark a verify/test/build/preview step done when it is already active/failed OR
    // all earlier non-verify implementation steps are already done/skipped.
    // This prevents an early baseline test from prematurely checking off the final verify step.
    const candidateIdx = findPrioritizedPlanStepIndex(
      steps,
      (s) =>
        isReconcilablePlanStatus(s.status) &&
        (PLAN_VERIFY_STEP_RE.test(s.title) ||
          (action.toolName === PREVIEW_WEBAPP_TOOL_NAME &&
            /\b(preview|launch|start|serve|open)\b/i.test(s.title))),
    );
    if (candidateIdx >= 0) {
      const candidate = steps[candidateIdx];
      const hasEarlierUnfinishedWork = steps
        .slice(0, candidateIdx)
        .some((s) => s.status === 'pending' || s.status === 'in_progress' || s.status === 'failed');
      if (candidate.status === 'in_progress' || candidate.status === 'failed' || !hasEarlierUnfinishedWork) {
        matchedIdx = candidateIdx;
      }
    }
  } else if (action.targetPath?.trim()) {
    const rawTarget = action.targetPath.trim().toLowerCase();
    const baseName = rawTarget.split(/[\\/]/).pop() ?? rawTarget;
    const kwRegex = buildTargetKeywordRegex(baseName);
    // 1. Exact path / basename match on non-read, non-summary steps (active step prioritized)
    matchedIdx = findPrioritizedPlanStepIndex(
      steps,
      (s) =>
        isReconcilablePlanStatus(s.status) &&
        !/^\s*(inspect|read|review|examine)\b/i.test(s.title) &&
        !PLAN_FINAL_SUMMARY_STEP_RE.test(s.title) &&
        (s.title.toLowerCase().includes(rawTarget) ||
          (baseName.length > 0 && s.title.toLowerCase().includes(baseName))),
    );
    // 2. Exact path / basename match on any open non-summary step
    if (matchedIdx < 0) {
      matchedIdx = findPrioritizedPlanStepIndex(
        steps,
        (s) =>
          isReconcilablePlanStatus(s.status) &&
          !PLAN_FINAL_SUMMARY_STEP_RE.test(s.title) &&
          (s.title.toLowerCase().includes(rawTarget) ||
            (baseName.length > 0 && s.title.toLowerCase().includes(baseName))),
      );
    }
    // 3. Extension/domain keyword match (e.g. "Fix any missing HTML elements" <-> "index.html")
    if (matchedIdx < 0 && kwRegex) {
      matchedIdx = findPrioritizedPlanStepIndex(
        steps,
        (s) =>
          isReconcilablePlanStatus(s.status) &&
          !/^\s*(inspect|read|review|examine|test|verify|run)\b/i.test(s.title) &&
          !PLAN_FINAL_SUMMARY_STEP_RE.test(s.title) &&
          kwRegex.test(s.title),
      );
    }
    // 4. Active in_progress edit/fix/implement step fallback
    if (matchedIdx < 0) {
      matchedIdx = steps.findIndex(
        (s) => s.status === 'in_progress' && PLAN_EDIT_STEP_RE.test(s.title),
      );
    }
  }

  if (matchedIdx < 0) {
    return steps;
  }

  const next = steps.map((s, idx) => (idx === matchedIdx ? { ...s, status: 'done' as const } : s));
  return promoteFirstPendingPlanStep(next);
}

export function finalizeCompletedPlanSteps(
  steps: AgentPlanStep[],
  stopReason?: string,
  options?: {
    hadError?: boolean;
    hadDeniedApproval?: boolean;
    hitRoundLimit?: boolean;
    cancelled?: boolean;
    hadUnresolvedIncompletePlan?: boolean;
  },
): AgentPlanStep[] {
  if (
    steps.length === 0 ||
    stopReason === 'max_tokens' ||
    options?.hadError ||
    options?.hadDeniedApproval ||
    options?.hitRoundLimit ||
    options?.cancelled ||
    options?.hadUnresolvedIncompletePlan ||
    steps.some((s) => s.status === 'failed')
  ) {
    return steps;
  }

  // Never falsely rubber-stamp untouched `pending` steps as `done`.
  // Only auto-complete the single final active `in_progress` step when zero `pending` steps remain.
  if (steps.some((s) => s.status === 'pending')) {
    return steps;
  }

  const inProgressIndices = steps
    .map((s, idx) => (s.status === 'in_progress' ? idx : -1))
    .filter((idx) => idx >= 0);

  if (inProgressIndices.length !== 1) {
    return steps;
  }

  const finalIdx = inProgressIndices[0];
  return steps.map((s, idx) => (idx === finalIdx ? { ...s, status: 'done' as const } : s));
}

export function getIncompletePlanSteps(
  steps: AgentPlanStep[],
): Array<{ index: number; step: AgentPlanStep }> {
  const result: Array<{ index: number; step: AgentPlanStep }> = [];
  steps.forEach((step, idx) => {
    if (step.status === 'pending' || step.status === 'in_progress' || step.status === 'failed') {
      result.push({ index: idx + 1, step });
    }
  });
  return result;
}

export function shouldNudgeIncompletePlan(params: {
  sessionKind: 'chat' | 'agent';
  steps: AgentPlanStep[];
  stopReason?: string;
  autoContinueEnabled?: boolean;
  incompletePlanNudgesUsed: number;
  consecutiveIncompletePlanNudges?: number;
  maxIncompletePlanNudges?: number;
  maxConsecutivePlanNudges?: number;
  round: number;
  maxTotalSteps: number;
  toolRoundsCompleted: number;
  maxToolRounds: number;
  forceFinalTextRound: boolean;
  hadUnresolvedToolError: boolean;
  hadDeniedApproval: boolean;
  cancelledDuringApproval: boolean;
  hasVisibleText: boolean;
}): boolean {
  const maxNudges =
    params.maxIncompletePlanNudges ?? Math.min(12, Math.max(4, params.steps.length * 2));
  const maxConsecutive = params.maxConsecutivePlanNudges ?? 2;
  const consecutiveUsed =
    params.consecutiveIncompletePlanNudges ?? params.incompletePlanNudgesUsed;

  if (
    params.sessionKind !== 'agent' ||
    params.steps.length === 0 ||
    params.stopReason === 'max_tokens' ||
    params.incompletePlanNudgesUsed >= maxNudges ||
    consecutiveUsed >= maxConsecutive ||
    params.round >= params.maxTotalSteps - 1 ||
    params.toolRoundsCompleted >= params.maxToolRounds ||
    params.forceFinalTextRound ||
    params.hadUnresolvedToolError ||
    params.hadDeniedApproval ||
    params.cancelledDuringApproval
  ) {
    return false;
  }

  const unfinished = getIncompletePlanSteps(params.steps);
  if (unfinished.length === 0) {
    return false;
  }

  // If only one step remains, it is currently `in_progress`, it is a pure final summary/report step,
  // and the model already emitted visible answer text, let it finish cleanly without another round.
  if (
    unfinished.length === 1 &&
    unfinished[0].step.status === 'in_progress' &&
    params.hasVisibleText &&
    isFinalSummaryPlanStepTitle(unfinished[0].step.title)
  ) {
    return false;
  }

  return true;
}

export function buildIncompletePlanNudge(steps: AgentPlanStep[]): string {
  const doneCount = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  const unfinished = getIncompletePlanSteps(steps);
  if (unfinished.length === 0) {
    return 'All plan steps are complete. Provide a concise final summary.';
  }
  const listing = unfinished
    .slice(0, 6)
    .map(({ index, step }) => {
      const marker =
        step.status === 'in_progress' ? '[>]' : step.status === 'failed' ? '[!]' : '[ ]';
      return `${index}. ${marker} ${step.title}`;
    })
    .join('; ');
  const first = unfinished[0];
  return `Execution plan is still incomplete (${doneCount}/${steps.length} done). Remaining steps: ${listing}. Do NOT pause to ask the user to continue or confirm, and do NOT skip unfinished steps. Execute step ${first.index} ("${first.step.title}") automatically right now using your tools, and call \`update_plan\` with the full checklist to mark each step \`done\` as you finish it (or \`skipped\` if genuinely unnecessary) until every step is complete.`;
}

function normalizePlanTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function findMatchingPreviousPlanIndex(
  title: string,
  previousSteps: AgentPlanStep[],
  usedIndices: Set<number>,
): number {
  const key = normalizePlanTitleKey(title);
  if (!key) return -1;
  // 1. Exact normalized title match
  for (let i = 0; i < previousSteps.length; i++) {
    if (usedIndices.has(i)) continue;
    if (normalizePlanTitleKey(previousSteps[i].title) === key) {
      return i;
    }
  }
  // 2. Substring match for minor rewording on partial updates
  for (let i = 0; i < previousSteps.length; i++) {
    if (usedIndices.has(i)) continue;
    const prevKey = normalizePlanTitleKey(previousSteps[i].title);
    if (prevKey.length >= 6 && key.length >= 6 && (prevKey.includes(key) || key.includes(prevKey))) {
      return i;
    }
  }
  return -1;
}

function formatCompactPlanList(steps: AgentPlanStep[]): string[] {
  return steps.map((s, idx) => {
    const tag =
      s.status === 'done'
        ? 'x'
        : s.status === 'in_progress'
          ? '>'
          : s.status === 'failed'
            ? '!'
            : s.status === 'skipped'
              ? '-'
              : ' ';
    return `${idx + 1}[${tag}] ${s.title}`;
  });
}

function parseSinglePlanStatusUpdate(
  parsed: Record<string, unknown>,
  previousSteps: AgentPlanStep[],
): AgentPlanStep[] | null {
  if (previousSteps.length === 0) return null;
  const rawStatus = parsed.status;
  if (typeof rawStatus !== 'string') return null;

  const rawIdx = parseFiniteInt(parsed.step_index ?? parsed.stepIndex ?? parsed.index);
  const rawTitle = pickFirstString(parsed, ['title', 'step', 'label']);
  let targetIdx = -1;

  if (rawIdx !== undefined) {
    // Support 1-based indexing (most common from models reading `1. [x] ...`) as well as 0-based `0`
    if (rawIdx >= 1 && rawIdx <= previousSteps.length) {
      targetIdx = rawIdx - 1;
    } else if (rawIdx === 0) {
      targetIdx = 0;
    }
  } else if (rawTitle) {
    targetIdx = findMatchingPreviousPlanIndex(rawTitle, previousSteps, new Set());
  }

  if (targetIdx < 0) return null;
  const nextStatus = normalizePlanStepStatus(rawStatus);
  return previousSteps.map((s, idx) => (idx === targetIdx ? { ...s, status: nextStatus } : s));
}

export function executeUpdatePlanTool(
  rawArgs: string,
  previousSteps: AgentPlanStep[] = [],
):
  | {
      ok: true;
      steps: AgentPlanStep[];
      completedCount: number;
      guidance: string;
      warning?: string;
      toolResultJson: string;
    }
  | { ok: false; error: string; toolResultJson: string } {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    const error = 'update_plan requires a "steps" array of { title, status } items.';
    return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
  }

  let candidateSteps: AgentPlanStep[] | null = null;
  const rawList = Array.isArray(parsed.steps)
    ? parsed.steps
    : Array.isArray(parsed.updates)
      ? parsed.updates
      : null;

  if (!rawList) {
    // Allow graceful single-step update calls like { step_index: 2, status: "done" }
    candidateSteps = parseSinglePlanStatusUpdate(parsed, previousSteps);
    if (!candidateSteps) {
      const error = 'update_plan requires a "steps" array of { title, status } items.';
      return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
    }
  } else {
    const parsedItems: Array<{ title: string; status: AgentPlanStepStatus; explicitIdx?: number }> = [];
    for (const item of rawList.slice(0, 10)) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const rawTitle =
        typeof obj.title === 'string'
          ? obj.title
          : typeof obj.step === 'string'
            ? obj.step
            : typeof obj.label === 'string'
              ? obj.label
              : '';
      const title = rawTitle.trim();
      const explicitIdx = parseFiniteInt(obj.step_index ?? obj.stepIndex ?? obj.index);
      if (!title && explicitIdx === undefined) continue;
      parsedItems.push({
        title: title.slice(0, 180),
        status: normalizePlanStepStatus(obj.status),
        explicitIdx,
      });
    }

    if (parsedItems.length === 0) {
      const error = 'update_plan requires at least 1 step with a non-empty "title".';
      return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
    }

    // If the model sent a partial subset matching existing steps in `previousSteps`,
    // merge those status updates into `previousSteps` instead of erasing the rest of the plan!
    if (previousSteps.length > 0 && parsedItems.length < previousSteps.length) {
      const usedIndices = new Set<number>();
      const matchedPairs: Array<{ prevIdx: number; status: AgentPlanStepStatus; title?: string }> = [];
      let allMatched = true;
      for (const item of parsedItems) {
        let matchIdx = -1;
        if (item.explicitIdx !== undefined) {
          if (item.explicitIdx >= 1 && item.explicitIdx <= previousSteps.length) {
            matchIdx = item.explicitIdx - 1;
          } else if (item.explicitIdx === 0) {
            matchIdx = 0;
          }
        }
        if (matchIdx < 0 && item.title) {
          matchIdx = findMatchingPreviousPlanIndex(item.title, previousSteps, usedIndices);
        }
        if (matchIdx >= 0 && !usedIndices.has(matchIdx)) {
          usedIndices.add(matchIdx);
          matchedPairs.push({ prevIdx: matchIdx, status: item.status, title: item.title || undefined });
        } else {
          allMatched = false;
          break;
        }
      }
      if (allMatched && matchedPairs.length > 0) {
        const merged = previousSteps.map((s) => ({ ...s }));
        for (const pair of matchedPairs) {
          merged[pair.prevIdx] = {
            ...merged[pair.prevIdx],
            status: pair.status,
          };
        }
        candidateSteps = merged;
      }
    }

    if (!candidateSteps) {
      // Full-list update: filter to items with non-empty titles and preserve already-`done`
      // progress if the model copied its initial template and accidentally left prior done steps as `pending`.
      const fullItems = parsedItems.filter((item) => item.title.length > 0);
      if (fullItems.length === 0) {
        const error = 'update_plan requires at least 1 step with a non-empty "title".';
        return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
      }

      const prevUsed = new Set<number>();
      const matchedCount = fullItems.reduce((count, item) => {
        const idx = findMatchingPreviousPlanIndex(item.title, previousSteps, prevUsed);
        if (idx >= 0) {
          prevUsed.add(idx);
          return count + 1;
        }
        return count;
      }, 0);
      const isSamePlanRevision =
        previousSteps.length > 0 &&
        matchedCount >= Math.max(1, Math.ceil(Math.min(fullItems.length, previousSteps.length) * 0.6));

      const usedForMerge = new Set<number>();
      candidateSteps = fullItems.map((item) => {
        let nextStatus = item.status;
        if (isSamePlanRevision && nextStatus === 'pending') {
          const prevIdx = findMatchingPreviousPlanIndex(item.title, previousSteps, usedForMerge);
          if (prevIdx >= 0) {
            usedForMerge.add(prevIdx);
            if (previousSteps[prevIdx].status === 'done') {
              nextStatus = 'done';
            }
          }
        }
        return {
          title: item.title,
          status: nextStatus,
        };
      });
    }
  }

  const steps = promoteFirstPendingPlanStep(candidateSteps);
  const completedCount = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  const activeStep = steps.find((s) => s.status === 'in_progress');
  const nextPendingStep = steps.find((s) => s.status === 'pending');

  // Detect out-of-order completion: any step marked `done` while earlier steps remain `pending`/`in_progress`
  let lastDoneIdx = -1;
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i].status === 'done') {
      lastDoneIdx = i;
      break;
    }
  }
  const skippedEarlierSteps =
    lastDoneIdx > 0
      ? steps
          .slice(0, lastDoneIdx)
          .map((step, idx) => ({ index: idx + 1, title: step.title, status: step.status }))
          .filter((entry) => entry.status === 'pending' || entry.status === 'in_progress')
      : [];

  let warning: string | undefined;
  if (skippedEarlierSteps.length > 0) {
    const skippedList = skippedEarlierSteps
      .map((s) => `${s.index}: "${s.title}" (${s.status})`)
      .join(', ');
    warning = `Out-of-order plan update: step ${lastDoneIdx + 1} ("${steps[lastDoneIdx].title}") was marked done while earlier step(s) remain unfinished (${skippedList}). Complete earlier steps in order, mark them done if already completed, or mark them skipped.`;
  }

  let guidance: string;
  if (warning) {
    guidance = `${warning} Current focus: "${activeStep?.title ?? skippedEarlierSteps[0].title}".`;
  } else if (activeStep) {
    guidance = `Plan active (${completedCount}/${steps.length} done). Focus on current step: "${activeStep.title}".${nextPendingStep ? ` Next pending: "${nextPendingStep.title}".` : ''}`;
  } else if (nextPendingStep) {
    guidance = `Plan recorded (${completedCount}/${steps.length} done). Begin "${nextPendingStep.title}" next and update it to in_progress when working through steps.`;
  } else {
    guidance = `All ${steps.length} plan steps are finished. Deliver a concise, accurate final summary to the user now.`;
  }

  return {
    ok: true,
    steps,
    completedCount,
    guidance,
    ...(warning ? { warning } : {}),
    toolResultJson: JSON.stringify({
      status: 'ok',
      completed_count: completedCount,
      total_count: steps.length,
      remaining_count: steps.length - completedCount,
      current_step: activeStep?.title ?? null,
      next_pending_step: nextPendingStep?.title ?? null,
      steps: formatCompactPlanList(steps),
      ...(warning
        ? {
            warning,
            skipped_earlier_steps: skippedEarlierSteps.map((s) => `${s.index}. ${s.title}`),
          }
        : {}),
      guidance,
    }),
  };
}

function pickFirstString(
  obj: Record<string, unknown>,
  keys: string[],
): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

function parseFiniteInt(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.floor(val);
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) return Number(val.trim());
  return undefined;
}

export function parseListFilesArgs(rawArgs: string): {
  subdir: string;
  maxEntries?: number;
  maxDepth?: number;
} {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) return { subdir: '' };
  const subdir = pickFirstString(parsed, ['subdir', 'path', 'dir', 'directory', 'folder']);
  const maxEntries = parseFiniteInt(parsed.max_entries ?? parsed.maxEntries ?? parsed.limit);
  const maxDepth = parseFiniteInt(parsed.max_depth ?? parsed.maxDepth ?? parsed.depth);
  return {
    subdir,
    ...(maxEntries !== undefined ? { maxEntries } : {}),
    ...(maxDepth !== undefined ? { maxDepth } : {}),
  };
}

export function parseFindFilesArgs(rawArgs: string):
  | { ok: true; pattern: string; subdir: string; maxResults?: number; includeDirs: boolean }
  | { ok: false; error: string } {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    return { ok: false, error: 'Invalid JSON arguments for find_files.' };
  }
  const pattern = pickFirstString(parsed, ['pattern', 'glob', 'query', 'name', 'file_pattern']);
  if (!pattern) {
    return { ok: false, error: 'find_files requires a non-empty "pattern" glob/name string.' };
  }
  const subdir = pickFirstString(parsed, ['subdir', 'path', 'dir', 'directory', 'folder']);
  const maxResults = parseFiniteInt(parsed.max_results ?? parsed.maxResults ?? parsed.limit);
  return {
    ok: true,
    pattern,
    subdir,
    ...(maxResults !== undefined ? { maxResults } : {}),
    includeDirs: parsed.include_dirs === true || parsed.includeDirs === true,
  };
}

export function parseReadFilesBatchArgs(rawArgs: string):
  | {
      ok: true;
      files: Array<{ path: string; startLine?: number; endLine?: number }>;
      maxLinesPerFile?: number;
    }
  | { ok: false; error: string } {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    return { ok: false, error: 'Invalid JSON arguments for read_files_batch.' };
  }
  let rawFiles = parsed.files ?? parsed.paths ?? parsed.items;
  if (typeof rawFiles === 'string' && rawFiles.trim()) {
    const rawStr = rawFiles.trim();
    try {
      const maybeArr = JSON.parse(rawStr) as unknown;
      rawFiles = Array.isArray(maybeArr) ? maybeArr : [rawStr];
    } catch {
      rawFiles = [rawStr];
    }
  }
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
    return { ok: false, error: 'read_files_batch requires a non-empty "files" array.' };
  }
  const files: Array<{ path: string; startLine?: number; endLine?: number }> = [];
  for (const item of rawFiles.slice(0, 8)) {
    if (typeof item === 'string' && item.trim()) {
      files.push({ path: item.trim() });
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      const filePath = pickFirstString(obj, [
        'path',
        'file_path',
        'filepath',
        'filename',
        'file',
        'target',
      ]);
      if (!filePath) continue;
      const startLine = parseFiniteInt(obj.start_line ?? obj.startLine ?? obj.from_line);
      const endLine = parseFiniteInt(obj.end_line ?? obj.endLine ?? obj.to_line);
      files.push({
        path: filePath,
        ...(startLine !== undefined ? { startLine: Math.max(1, startLine) } : {}),
        ...(endLine !== undefined ? { endLine: Math.max(1, endLine) } : {}),
      });
    }
  }
  if (files.length === 0) {
    return { ok: false, error: 'read_files_batch requires at least one valid file path.' };
  }
  const maxLinesPerFile = parseFiniteInt(
    parsed.max_lines_per_file ?? parsed.maxLinesPerFile ?? parsed.max_lines,
  );
  return {
    ok: true,
    files,
    ...(maxLinesPerFile !== undefined ? { maxLinesPerFile } : {}),
  };
}

export function parseFileOutlineArgs(rawArgs: string): {
  path: string;
  maxSymbols?: number;
} {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) return { path: '' };
  const filePath = pickFirstString(parsed, [
    'path',
    'file_path',
    'filepath',
    'filename',
    'file',
    'target',
  ]);
  const maxSymbols = parseFiniteInt(parsed.max_symbols ?? parsed.maxSymbols ?? parsed.limit);
  return {
    path: filePath,
    ...(maxSymbols !== undefined ? { maxSymbols } : {}),
  };
}

export function parseReadFileLinesArgs(rawArgs: string): {
  path: string;
  startLine: number;
  endLine?: number;
} {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) return { path: '', startLine: 1 };
  const filePath = pickFirstString(parsed, [
    'path',
    'file_path',
    'filepath',
    'filename',
    'file',
    'target',
  ]);
  const startLine = parseFiniteInt(parsed.start_line ?? parsed.startLine ?? parsed.from_line) ?? 1;
  const endLine = parseFiniteInt(parsed.end_line ?? parsed.endLine ?? parsed.to_line);
  return {
    path: filePath,
    startLine: Math.max(1, startLine),
    ...(endLine !== undefined ? { endLine } : {}),
  };
}

export function parseSearchInFilesArgs(rawArgs: string): {
  query: string;
  subdir: string;
  filePattern: string;
  caseSensitive: boolean;
  regex?: boolean;
  contextLines?: number;
  maxMatches?: number;
} {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    return { query: '', subdir: '', filePattern: '', caseSensitive: false };
  }
  const query = pickFirstString(parsed, ['query', 'pattern', 'search', 'text', 'term', 'keyword']);
  const subdir = pickFirstString(parsed, ['subdir', 'path', 'dir', 'directory', 'folder']);
  const filePattern = pickFirstString(parsed, ['file_pattern', 'filePattern', 'glob', 'include']);
  const caseSensitive = parsed.case_sensitive === true || parsed.caseSensitive === true;
  const regex = parsed.regex === true || parsed.use_regex === true || parsed.is_regex === true;
  const contextLines = parseFiniteInt(
    parsed.context_lines ?? parsed.contextLines ?? parsed.context,
  );
  const maxMatches = parseFiniteInt(parsed.max_matches ?? parsed.maxMatches ?? parsed.limit);
  return {
    query,
    subdir,
    filePattern,
    caseSensitive,
    ...(regex ? { regex: true } : {}),
    ...(contextLines !== undefined
      ? { contextLines: Math.max(0, Math.min(5, contextLines)) }
      : {}),
    ...(maxMatches !== undefined ? { maxMatches } : {}),
  };
}

export function parseWriteProjectFileArgs(rawArgs: string):
  | { ok: true; path: string; content: string }
  | { ok: false; error: string } {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    return { ok: false, error: 'Invalid JSON arguments for write_project_file.' };
  }
  const rawPath = pickFirstString(parsed, [
    'path',
    'filename',
    'file_path',
    'filepath',
    'file',
    'target',
  ]);
  const content =
    typeof parsed.content === 'string'
      ? parsed.content
      : typeof parsed.text === 'string'
        ? parsed.text
        : typeof parsed.code === 'string'
          ? parsed.code
          : typeof parsed.file_content === 'string'
            ? parsed.file_content
            : typeof parsed.body === 'string'
              ? parsed.body
              : null;
  if (!rawPath) {
    return { ok: false, error: 'write_project_file requires a non-empty "path" string.' };
  }
  if (content === null) {
    return { ok: false, error: 'write_project_file requires string "content".' };
  }
  return { ok: true, path: rawPath, content };
}

export interface ParsedEditProjectFileArgs {
  path: string;
  oldText?: string;
  newText?: string;
  replaceAll?: boolean;
  edits?: Array<{ oldText: string; newText: string; replaceAll?: boolean }>;
  startLine?: number;
  endLine?: number;
  replacement?: string;
}

export function parseEditProjectFileArgs(rawArgs: string):
  | { ok: true; args: ParsedEditProjectFileArgs }
  | { ok: false; error: string } {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    return { ok: false, error: 'Invalid JSON arguments for edit_project_file.' };
  }
  const rawPath = pickFirstString(parsed, [
    'path',
    'file_path',
    'filepath',
    'filename',
    'file',
    'target',
  ]);
  if (!rawPath) {
    return { ok: false, error: 'edit_project_file requires a non-empty "path" string.' };
  }

  const startLine = parseFiniteInt(parsed.start_line ?? parsed.startLine);
  const endLine = parseFiniteInt(parsed.end_line ?? parsed.endLine);
  const replacement =
    typeof parsed.replacement === 'string'
      ? parsed.replacement
      : typeof parsed.new_content === 'string'
        ? parsed.new_content
        : typeof parsed.content === 'string' && startLine !== undefined
          ? parsed.content
          : undefined;

  if (startLine !== undefined && replacement !== undefined) {
    return {
      ok: true,
      args: {
        path: rawPath,
        startLine,
        endLine: endLine ?? startLine,
        replacement,
      },
    };
  }

  if (Array.isArray(parsed.edits) && parsed.edits.length > 0) {
    const edits: Array<{ oldText: string; newText: string; replaceAll?: boolean }> = [];
    for (const item of parsed.edits.slice(0, 20)) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const oldText =
        typeof obj.old_text === 'string'
          ? obj.old_text
          : typeof obj.oldText === 'string'
            ? obj.oldText
            : typeof obj.old_string === 'string'
              ? obj.old_string
              : typeof obj.search === 'string'
                ? obj.search
                : null;
      const newText =
        typeof obj.new_text === 'string'
          ? obj.new_text
          : typeof obj.newText === 'string'
            ? obj.newText
            : typeof obj.new_string === 'string'
              ? obj.new_string
              : typeof obj.replace === 'string'
                ? obj.replace
                : null;
      if (oldText !== null && newText !== null) {
        edits.push({
          oldText,
          newText,
          replaceAll: obj.replace_all === true || obj.replaceAll === true,
        });
      }
    }
    if (edits.length > 0) {
      return { ok: true, args: { path: rawPath, edits } };
    }
  }

  const oldText =
    typeof parsed.old_text === 'string'
      ? parsed.old_text
      : typeof parsed.oldText === 'string'
        ? parsed.oldText
        : typeof parsed.old_string === 'string'
          ? parsed.old_string
          : typeof parsed.search === 'string'
            ? parsed.search
            : typeof parsed.find === 'string'
              ? parsed.find
              : null;
  const newText =
    typeof parsed.new_text === 'string'
      ? parsed.new_text
      : typeof parsed.newText === 'string'
        ? parsed.newText
        : typeof parsed.new_string === 'string'
          ? parsed.new_string
          : typeof parsed.replace === 'string'
            ? parsed.replace
            : typeof parsed.new_content === 'string'
              ? parsed.new_content
              : null;

  if (oldText !== null && newText !== null) {
    return {
      ok: true,
      args: {
        path: rawPath,
        oldText,
        newText,
        replaceAll: parsed.replace_all === true || parsed.replaceAll === true,
      },
    };
  }

  return {
    ok: false,
    error:
      'edit_project_file requires (old_text + new_text), an "edits" array, or (start_line + end_line + replacement).',
  };
}

export function parseDeleteProjectFileArgs(rawArgs: string):
  | { ok: true; path: string }
  | { ok: false; error: string } {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    return { ok: false, error: 'Invalid JSON arguments for delete_project_file.' };
  }
  const rawPath = pickFirstString(parsed, [
    'path',
    'file_path',
    'filepath',
    'filename',
    'file',
    'target',
  ]);
  if (!rawPath) {
    return { ok: false, error: 'delete_project_file requires a non-empty "path" string.' };
  }
  return { ok: true, path: rawPath };
}

export function parseCreateDirectoryArgs(rawArgs: string):
  | {
      ok: true;
      path: string;
      moveFiles: Array<string | { source: string; destination?: string }>;
      overwrite: boolean;
    }
  | { ok: false; error: string } {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    return { ok: false, error: 'Invalid JSON arguments for create_directory.' };
  }
  const rawPath = pickFirstString(parsed, [
    'path',
    'dir',
    'directory',
    'folder',
    'dir_path',
    'name',
    'target',
  ]);
  if (!rawPath) {
    return { ok: false, error: 'create_directory requires a non-empty "path" string.' };
  }

  let rawMove = parsed.move_files ?? parsed.moveFiles ?? parsed.files ?? parsed.move;
  if (typeof rawMove === 'string' && rawMove.trim()) {
    const rawMoveStr = rawMove.trim();
    try {
      const maybeArr = JSON.parse(rawMoveStr) as unknown;
      rawMove = Array.isArray(maybeArr) ? maybeArr : [rawMoveStr];
    } catch {
      rawMove = [rawMoveStr];
    }
  }

  const moveFiles: Array<string | { source: string; destination?: string }> = [];
  if (Array.isArray(rawMove)) {
    for (const item of rawMove.slice(0, 50)) {
      if (typeof item === 'string' && item.trim()) {
        moveFiles.push(item.trim());
      } else if (item && typeof item === 'object' && !Array.isArray(item)) {
        const obj = item as Record<string, unknown>;
        const src = pickFirstString(obj, ['source', 'src', 'from', 'path', 'file']);
        if (src) {
          const dest = pickFirstString(obj, ['destination', 'dest', 'to', 'name']);
          moveFiles.push(dest ? { source: src, destination: dest } : { source: src });
        }
      }
    }
  }

  return {
    ok: true,
    path: rawPath,
    moveFiles,
    overwrite: parsed.overwrite === true,
  };
}

function parseSourceDestOverwriteArgs(
  rawArgs: string,
  toolLabel: string,
):
  | { ok: true; source: string; destination: string; overwrite: boolean }
  | { ok: false; error: string } {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    return { ok: false, error: `Invalid JSON arguments for ${toolLabel}.` };
  }
  const source = pickFirstString(parsed, [
    'source',
    'src',
    'from',
    'old_path',
    'oldPath',
    'path',
    'file',
  ]);
  const destination = pickFirstString(parsed, [
    'destination',
    'dest',
    'to',
    'target',
    'new_path',
    'newPath',
    'dir',
    'directory',
  ]);
  if (!source) {
    return { ok: false, error: `${toolLabel} requires a non-empty "source" string.` };
  }
  if (!destination) {
    return { ok: false, error: `${toolLabel} requires a non-empty "destination" string.` };
  }
  return {
    ok: true,
    source,
    destination,
    overwrite: parsed.overwrite === true,
  };
}

export function parseMoveProjectFileArgs(rawArgs: string):
  | { ok: true; source: string; destination: string; overwrite: boolean }
  | { ok: false; error: string } {
  return parseSourceDestOverwriteArgs(rawArgs, MOVE_PROJECT_FILE_TOOL_NAME);
}

export function parseCopyProjectFileArgs(rawArgs: string):
  | { ok: true; source: string; destination: string; overwrite: boolean }
  | { ok: false; error: string } {
  return parseSourceDestOverwriteArgs(rawArgs, COPY_PROJECT_FILE_TOOL_NAME);
}

export function parseDeleteDirectoryArgs(rawArgs: string):
  | { ok: true; path: string; recursive: boolean }
  | { ok: false; error: string } {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    return { ok: false, error: 'Invalid JSON arguments for delete_directory.' };
  }
  const rawPath = pickFirstString(parsed, [
    'path',
    'dir',
    'directory',
    'folder',
    'dir_path',
    'target',
  ]);
  if (!rawPath) {
    return { ok: false, error: 'delete_directory requires a non-empty "path" string.' };
  }
  return {
    ok: true,
    path: rawPath,
    recursive: parsed.recursive === true,
  };
}

export function parseRunCheckArgs(rawArgs: string):
  | { ok: true; command: string; timeoutMs?: number }
  | { ok: false; error: string } {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    return { ok: false, error: 'Invalid JSON arguments for run_check.' };
  }
  const cmd = pickFirstString(parsed, ['command', 'cmd', 'script', 'shell_command']);
  if (!cmd) {
    return { ok: false, error: 'run_check requires a non-empty "command" string.' };
  }
  const timeoutMs = parseFiniteInt(parsed.timeout_ms ?? parsed.timeoutMs);
  return { ok: true, command: cmd, ...(timeoutMs !== undefined ? { timeoutMs } : {}) };
}

export function parsePreviewWebAppArgs(rawArgs: string):
  | {
      ok: true;
      command: string;
      port?: number;
      entryPath: string;
      title: string;
      open: boolean;
    }
  | { ok: false; error: string } {
  const parsed = rawArgs.trim() ? parseToolArgumentsJson(rawArgs) : {};
  if (!parsed) {
    return { ok: false, error: 'Invalid JSON arguments for preview_webapp.' };
  }
  const command = pickFirstString(parsed, ['command', 'cmd', 'script', 'start_command', 'shell_command']);
  const port = parseFiniteInt(parsed.port ?? parsed.server_port);
  const rawPath = pickFirstString(parsed, ['path', 'entry_path', 'entryPath', 'route', 'entry', 'url']);
  const title = pickFirstString(parsed, ['title', 'name', 'label', 'app_name']);
  const openRaw = parsed.open ?? parsed.auto_open ?? parsed.autoOpen;
  const open = openRaw === false || openRaw === 'false' ? false : true;
  return {
    ok: true,
    command,
    ...(port !== undefined ? { port } : {}),
    entryPath: rawPath || '/',
    title,
    open,
  };
}

export function parseGitStatusArgs(rawArgs: string): { subdir: string } {
  const parsed = rawArgs.trim() ? parseToolArgumentsJson(rawArgs) : {};
  if (!parsed) return { subdir: '' };
  return { subdir: pickFirstString(parsed, ['subdir', 'path', 'dir', 'folder']) };
}

export function parseGitDiffArgs(rawArgs: string): {
  path: string;
  staged: boolean;
  maxChars?: number;
} {
  const parsed = rawArgs.trim() ? parseToolArgumentsJson(rawArgs) : {};
  if (!parsed) return { path: '', staged: false };
  const filePath = pickFirstString(parsed, ['path', 'file_path', 'filepath', 'file', 'target']);
  const maxChars = parseFiniteInt(parsed.max_chars ?? parsed.maxChars);
  return {
    path: filePath,
    staged: parsed.staged === true,
    ...(maxChars !== undefined ? { maxChars } : {}),
  };
}

export function parseGitLogArgs(rawArgs: string): { path: string; limit?: number } {
  const parsed = rawArgs.trim() ? parseToolArgumentsJson(rawArgs) : {};
  if (!parsed) return { path: '' };
  const filePath = pickFirstString(parsed, ['path', 'file_path', 'filepath', 'file', 'target']);
  const limit = parseFiniteInt(parsed.limit ?? parsed.n ?? parsed.max_count ?? parsed.count);
  return {
    path: filePath,
    ...(limit !== undefined ? { limit } : {}),
  };
}

export function parseInspectMediaArgs(rawArgs: string):
  | { ok: true; path: string }
  | { ok: false; error: string } {
  const parsed = parseToolArgumentsJson(rawArgs);
  if (!parsed) {
    return { ok: false, error: 'Invalid JSON arguments for inspect_media.' };
  }
  const filePath = pickFirstString(parsed, [
    'path',
    'file_path',
    'filepath',
    'filename',
    'file',
    'target',
  ]);
  if (!filePath) {
    return { ok: false, error: 'inspect_media requires a non-empty "path" string.' };
  }
  return { ok: true, path: filePath };
}

export function parseRevertProjectChangesArgs(rawArgs: string): {
  steps: number;
  path: string;
} {
  const parsed = rawArgs.trim() ? parseToolArgumentsJson(rawArgs) : {};
  if (!parsed) return { steps: 1, path: '' };
  const steps = Math.max(
    1,
    Math.min(10, parseFiniteInt(parsed.steps ?? parsed.count ?? parsed.n) ?? 1),
  );
  const filePath = pickFirstString(parsed, [
    'path',
    'file_path',
    'filepath',
    'filename',
    'file',
    'target',
  ]);
  return { steps, path: filePath };
}

async function postJsonApi<T>(
  url: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  const payload = (await resp.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!resp.ok) {
    throw new Error(payload?.error || `Local tool API returned HTTP ${resp.status}.`);
  }
  if (!payload) {
    throw new Error('Local tool API returned an invalid JSON response.');
  }
  return payload;
}

export async function validateProjectDirectory(
  rootDir: string,
): Promise<{ ok: true; root: string } | { ok: false; error: string }> {
  try {
    return await postJsonApi<{ ok: true; root: string } | { ok: false; error: string }>(
      '/api/project/validate',
      { rootDir },
    );
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function listProjectFilesApi(params: {
  rootDir: string;
  subdir?: string;
  maxEntries?: number;
  maxDepth?: number;
}) {
  return postJsonApi<{
    ok: boolean;
    root?: string;
    subdir?: string;
    entries?: Array<{ path: string; type: 'file' | 'dir'; sizeBytes?: number }>;
    truncated?: boolean;
    error?: string;
  }>('/api/project/list-files', params);
}

export async function findProjectFilesApi(params: {
  rootDir: string;
  pattern: string;
  subdir?: string;
  maxResults?: number;
  includeDirs?: boolean;
}) {
  return postJsonApi<{
    ok: boolean;
    pattern?: string;
    subdir?: string;
    count?: number;
    entries?: Array<{ path: string; type: 'file' | 'dir'; sizeBytes?: number }>;
    truncated?: boolean;
    error?: string;
  }>('/api/project/find-files', params);
}

export async function readProjectFilesBatchApi(params: {
  rootDir: string;
  files: Array<{ path: string; startLine?: number; endLine?: number }>;
  maxLinesPerFile?: number;
}) {
  return postJsonApi<{
    ok: boolean;
    count?: number;
    succeeded?: number;
    truncatedBatch?: boolean;
    results?: Array<{
      ok: boolean;
      path?: string;
      startLine?: number;
      endLine?: number;
      totalLines?: number;
      hasMore?: boolean;
      capped?: boolean;
      content?: string;
      error?: string;
    }>;
    error?: string;
  }>('/api/project/read-batch', params);
}

export async function outlineProjectFileApi(params: {
  rootDir: string;
  path: string;
  maxSymbols?: number;
}) {
  return postJsonApi<{
    ok: boolean;
    path?: string;
    language?: string;
    totalLines?: number;
    symbols?: Array<{ line: number; kind: string; text: string }>;
    truncated?: boolean;
    error?: string;
  }>('/api/project/file-outline', params);
}

export async function readProjectFileLinesApi(params: {
  rootDir: string;
  path: string;
  startLine?: number;
  endLine?: number;
  maxLines?: number;
}) {
  return postJsonApi<{
    ok: boolean;
    path?: string;
    startLine?: number;
    endLine?: number;
    totalLines?: number;
    hasMore?: boolean;
    capped?: boolean;
    content?: string;
    error?: string;
  }>('/api/project/read-lines', params);
}

export async function readProjectFileFullApi(params: { rootDir: string; path: string }) {
  return postJsonApi<{
    ok: boolean;
    path?: string;
    content?: string;
    lines?: number;
    sizeBytes?: number;
    error?: string;
  }>('/api/project/read-file', params);
}

export async function searchInProjectFilesApi(params: {
  rootDir: string;
  query: string;
  subdir?: string;
  filePattern?: string;
  caseSensitive?: boolean;
  regex?: boolean;
  contextLines?: number;
  maxMatches?: number;
}) {
  return postJsonApi<{
    ok: boolean;
    query?: string;
    filesSearched?: number;
    skippedLargeFiles?: number;
    matches?: Array<{
      path: string;
      line: number;
      text: string;
      contextBefore?: Array<{ line: number; text: string }>;
      contextAfter?: Array<{ line: number; text: string }>;
    }>;
    truncated?: boolean;
    error?: string;
  }>('/api/project/search', params);
}

export async function writeProjectFileApi(params: {
  rootDir: string;
  path: string;
  content: string;
  approved: boolean;
}) {
  return postJsonApi<{
    ok: boolean;
    path?: string;
    action?: 'created' | 'overwritten';
    lines?: number;
    sizeBytes?: number;
    error?: string;
  }>('/api/project/write-file', params);
}

export async function deleteProjectFileApi(params: {
  rootDir: string;
  path: string;
  approved: boolean;
}) {
  return postJsonApi<{
    ok: boolean;
    path?: string;
    action?: 'deleted';
    sizeBytes?: number;
    error?: string;
  }>('/api/project/delete-file', params);
}

export async function createProjectDirectoryApi(params: {
  rootDir: string;
  path: string;
  moveFiles?: Array<string | { source: string; destination?: string }>;
  overwrite?: boolean;
  approved: boolean;
}) {
  return postJsonApi<{
    ok: boolean;
    path?: string;
    action?: 'created' | 'existed';
    existed?: boolean;
    moved?: Array<{ from: string; to: string }>;
    error?: string;
  }>('/api/project/create-directory', params);
}

export async function moveProjectFileApi(params: {
  rootDir: string;
  source: string;
  destination: string;
  overwrite?: boolean;
  approved: boolean;
}) {
  return postJsonApi<{
    ok: boolean;
    source?: string;
    destination?: string;
    action?: 'moved' | 'unchanged';
    error?: string;
  }>('/api/project/move-file', params);
}

export async function deleteProjectDirectoryApi(params: {
  rootDir: string;
  path: string;
  recursive?: boolean;
  approved: boolean;
}) {
  return postJsonApi<{
    ok: boolean;
    path?: string;
    action?: 'deleted';
    recursive?: boolean;
    removedFiles?: number;
    removedDirs?: number;
    error?: string;
  }>('/api/project/delete-directory', params);
}

export async function gitProjectStatusApi(params: { rootDir: string; subdir?: string }) {
  return postJsonApi<{
    ok: boolean;
    branch?: string;
    scope?: string;
    clean?: boolean;
    count?: number;
    changes?: Array<{ status: string; path: string }>;
    truncated?: boolean;
    error?: string;
  }>('/api/project/git-status', params);
}

export async function gitProjectDiffApi(params: {
  rootDir: string;
  path?: string;
  staged?: boolean;
  maxChars?: number;
}) {
  return postJsonApi<{
    ok: boolean;
    staged?: boolean;
    path?: string;
    empty?: boolean;
    diff?: string;
    truncated?: boolean;
    error?: string;
  }>('/api/project/git-diff', params);
}

export async function gitProjectLogApi(params: {
  rootDir: string;
  path?: string;
  limit?: number;
}) {
  return postJsonApi<{
    ok: boolean;
    path?: string;
    count?: number;
    commits?: Array<{ hash: string; date: string; author: string; subject: string }>;
    error?: string;
  }>('/api/project/git-log', params);
}

export async function inspectProjectMediaApi(params: { rootDir: string; path: string }) {
  return postJsonApi<{
    ok: boolean;
    path?: string;
    extension?: string;
    sizeBytes?: number;
    isBinary?: boolean;
    mimeType?: string;
    kind?: string;
    width?: number | string;
    height?: number | string;
    pdfVersion?: string;
    pageCountEstimate?: number;
    columns?: string[];
    topLevelKeys?: string[];
    error?: string;
  }>('/api/project/inspect-media', params);
}

export async function revertProjectChangesApi(params: {
  rootDir: string;
  steps?: number;
  path?: string;
  approved: boolean;
}) {
  return postJsonApi<{
    ok: boolean;
    revertedCount?: number;
    restoredPaths?: string[];
    deletedPaths?: string[];
    remainingSnapshots?: number;
    error?: string;
  }>('/api/project/revert-changes', params);
}

export async function copyProjectFileApi(params: {
  rootDir: string;
  source: string;
  destination: string;
  overwrite?: boolean;
  approved: boolean;
}) {
  return postJsonApi<{
    ok: boolean;
    source?: string;
    destination?: string;
    action?: 'copied' | 'overwritten' | 'unchanged';
    sizeBytes?: number;
    error?: string;
  }>('/api/project/copy-file', params);
}

export async function editProjectFileApi(params: {
  rootDir: string;
  path: string;
  oldText?: string;
  newText?: string;
  replaceAll?: boolean;
  edits?: Array<{ oldText: string; newText: string; replaceAll?: boolean }>;
  startLine?: number;
  endLine?: number;
  replacement?: string;
  approved: boolean;
}) {
  return postJsonApi<{
    ok: boolean;
    path?: string;
    action?: 'edited';
    appliedEdits?: number;
    lines?: number;
    sizeBytes?: number;
    linesAdded?: number;
    linesRemoved?: number;
    diffPreview?: string;
    content?: string;
    error?: string;
  }>('/api/project/edit-file', params);
}

export async function previewProjectDiffApi(params: {
  rootDir: string;
  path: string;
  mode: 'write' | 'edit';
  content?: string;
  oldText?: string;
  newText?: string;
  replaceAll?: boolean;
  edits?: Array<{ oldText: string; newText: string; replaceAll?: boolean }>;
  startLine?: number;
  endLine?: number;
  replacement?: string;
}) {
  return postJsonApi<{
    ok: boolean;
    path?: string;
    action?: 'created' | 'overwritten' | 'edited';
    existed?: boolean;
    appliedEdits?: number;
    lines?: number;
    sizeBytes?: number;
    linesAdded?: number;
    linesRemoved?: number;
    diffPreview?: string;
    diffTruncated?: boolean;
    error?: string;
  }>('/api/project/preview-diff', params);
}

export async function runProjectCheckApi(
  params: {
    command: string;
    rootDir?: string;
    sessionFiles?: Array<{ filename: string; content: string }>;
    approved: boolean;
    timeoutMs?: number;
    maxReturnChars?: number;
  },
  signal?: AbortSignal,
) {
  return postJsonApi<{
    ok: boolean;
    passed?: boolean;
    exitCode?: number;
    timedOut?: boolean;
    cancelled?: boolean;
    serverProbe?: boolean;
    command?: string;
    scope?: string;
    stdout?: string;
    stderr?: string;
    truncated?: boolean;
    hint?: string;
    error?: string;
  }>('/api/project/run-check', params, signal);
}

export async function startWebAppPreviewApi(
  params: {
    command?: string;
    rootDir?: string;
    sessionFiles?: Array<{ filename: string; content: string }>;
    port?: number;
    entryPath?: string;
    title?: string;
    approved: boolean;
    startupTimeoutMs?: number;
  },
  signal?: AbortSignal,
) {
  return postJsonApi<{
    ok: boolean;
    app?: LiveWebAppSession;
    stdout?: string;
    stderr?: string;
    exitCode?: number | null;
    error?: string;
  }>('/api/project/webapp/start', params, signal);
}

export async function stopWebAppPreviewApi(id: string) {
  return postJsonApi<{
    ok: boolean;
    id?: string;
    stopped?: boolean;
    alreadyStopped?: boolean;
    error?: string;
  }>('/api/project/webapp/stop', { id });
}

export async function listWebAppPreviewsApi() {
  return postJsonApi<{
    ok: boolean;
    apps?: LiveWebAppSession[];
    error?: string;
  }>('/api/project/webapp/list', {});
}

export async function getWebAppPreviewStatusApi(id: string) {
  return postJsonApi<{
    ok: boolean;
    app?: LiveWebAppSession;
    error?: string;
  }>('/api/project/webapp/status', { id });
}

export async function clearWebAppConsoleApi(id: string) {
  return postJsonApi<{
    ok: boolean;
    id?: string;
    consoleEntries?: WebAppConsoleEntry[];
    error?: string;
  }>('/api/project/webapp/console-clear', { id });
}

export function formatWebAppConsoleErrorsBlock(
  webApps: LiveWebAppSession[],
  sessionId?: string,
  projectRootDir?: string,
): string {
  if (!Array.isArray(webApps) || webApps.length === 0) return '';
  const cleanRoot = (projectRootDir || '').trim().toLowerCase().replace(/[\\/]+$/, '');
  const matches = webApps.filter((app) => {
    if (sessionId && app.sessionId === sessionId) return true;
    if (
      cleanRoot &&
      app.rootDir &&
      app.rootDir.trim().toLowerCase().replace(/[\\/]+$/, '') === cleanRoot
    ) {
      return true;
    }
    return false;
  });
  const candidateApps = matches.length > 0 ? matches : [];
  const lines: string[] = [];
  for (const app of candidateApps) {
    const errors = (app.consoleEntries ?? []).filter((e) => e.level === 'error');
    if (errors.length === 0) continue;
    for (const err of errors.slice(-8)) {
      const loc = err.source
        ? ` (${err.source.split(/[\\/]/).pop()}${err.line ? `:${err.line}` : ''})`
        : '';
      lines.push(`- [${app.title}] ${err.message.slice(0, 300)}${loc}`);
    }
  }
  if (lines.length === 0) return '';
  return `[Active Web Preview Console Errors]\nThe live preview iframe reported these browser runtime errors:\n${lines.slice(-8).join('\n')}`;
}

/**
 * Classifies pre-tool regular-content text as either a brief, user-facing
 * status announcement (keep visible outside "Worked for Xs") or long/scratchpad
 * thinking-out-loud (fold inside the collapsible "Worked for Xs" timeline).
 */
export function isBriefStatusAnnouncement(rawText: string): boolean {
  const text = rawText.trim();
  if (!text) return false;
  if (text.includes('```') || text.includes('\n\n')) return false;
  if (text.length > 260) return false;
  const sentences = text
    .replace(/\b\w+\.\w+/g, 'file')
    .split(/[.!?]+(?:\s|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length > 3) return false;
  if (
    /^(?:wait\s*[—–-]|hmm\b|actually,\s*i\s+(?:need|think|should)|let me re-read|let me rethink)/i.test(
      text,
    )
  ) {
    return false;
  }
  return true;
}

export async function discoverMcpToolsApi(endpoint: string): Promise<{
  ok: boolean;
  endpoint?: string;
  tools?: McpToolDescriptor[];
  error?: string;
}> {
  if (!isLocalEndpoint(endpoint)) {
    return {
      ok: false,
      error: `LowCon privacy boundary: Remote MCP endpoint '${endpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
    };
  }
  try {
    return await postJsonApi<{
      ok: boolean;
      endpoint?: string;
      tools?: McpToolDescriptor[];
      error?: string;
    }>('/api/local-llm/mcp/tools', { endpoint });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function callMcpToolApi(params: {
  endpoint: string;
  toolName: string;
  arguments: Record<string, unknown>;
}): Promise<{
  ok: boolean;
  toolName?: string;
  isError?: boolean;
  content?: string;
  error?: string;
}> {
  if (!isLocalEndpoint(params.endpoint)) {
    return {
      ok: false,
      error: `LowCon privacy boundary: Remote MCP endpoint '${params.endpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
    };
  }
  try {
    return await postJsonApi<{
      ok: boolean;
      toolName?: string;
      isError?: boolean;
      content?: string;
      error?: string;
    }>('/api/local-llm/mcp/call', params);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
