import { safeTruncateChars } from './privacy';
import { parseToolArgumentsJson } from './tools';
import type { AttachedFileAttachment, ToolDefinition } from './types';

export const RUN_CODE_TOOL_NAME = 'run_code';
export const QUERY_TABLE_TOOL_NAME = 'query_table';
export const COMPARE_FILES_TOOL_NAME = 'compare_files';

const MAX_TABLE_ROWS_RETURNED = 100;
const DEFAULT_TABLE_ROWS_RETURNED = 25;
const MAX_DIFF_OUTPUT_LINES = 240;
const MAX_DIFF_LCS_CELLS = 2_500_000;
const DEFAULT_RUN_CODE_TIMEOUT_MS = 2000;
const MAX_RUN_CODE_TIMEOUT_MS = 5000;
const MAX_RUN_CODE_OUTPUT_CHARS = 10_000;
const MAX_RUN_CODE_FILES_BYTES = 512 * 1024;

const TABULAR_EXTENSIONS = new Set([
  'csv',
  'tsv',
  'json',
  'jsonl',
  'ndjson',
  'xlsx',
  'xls',
  'ods',
]);

export function isTabularFilename(filename: string): boolean {
  const clean = filename.trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return false;
  return TABULAR_EXTENSIONS.has(clean.slice(dot + 1));
}

// ---------------------------------------------------------------------------
// Tool Definitions (compact schemas for 4B–32B consumer-hardware models)
// ---------------------------------------------------------------------------

export const RUN_CODE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: RUN_CODE_TOOL_NAME,
    description:
      'Run sandboxed offline JavaScript (no network/DOM/disk) with a strict timeout. Use console.log() or return a value. Attached/workspace text files are available via read-only FILES[name] and parseTable(name).',
    parameters: {
      type: 'object',
      properties: {
        code: {
          type: 'string',
          description: 'JavaScript body to execute (supports return and console.log).',
        },
        timeout_ms: {
          type: 'integer',
          minimum: 100,
          maximum: MAX_RUN_CODE_TIMEOUT_MS,
        },
      },
      required: ['code'],
      additionalProperties: false,
    },
  },
};

export const QUERY_TABLE_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: QUERY_TABLE_TOOL_NAME,
    description:
      'Deterministically inspect, filter, sort, group, or aggregate CSV, TSV, JSON, or spreadsheet attachments without loading every row into context.',
    parameters: {
      type: 'object',
      properties: {
        filename: { type: 'string' },
        sheet: { type: 'string' },
        operation: {
          type: 'string',
          enum: ['schema', 'preview', 'filter', 'sort', 'group_by', 'aggregate'],
        },
        columns: { type: 'array', items: { type: 'string' } },
        where: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              column: { type: 'string' },
              op: {
                type: 'string',
                enum: ['==', '!=', '>', '>=', '<', '<=', 'contains', 'starts_with', 'ends_with'],
              },
              value: {},
            },
            required: ['column', 'op', 'value'],
          },
        },
        group_by: { type: 'string' },
        aggregates: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              fn: {
                type: 'string',
                enum: ['count', 'sum', 'avg', 'min', 'max', 'distinct_count'],
              },
              column: { type: 'string' },
              as: { type: 'string' },
            },
            required: ['fn'],
          },
        },
        sort_by: { type: 'string' },
        sort_dir: { type: 'string', enum: ['asc', 'desc'] },
        limit: { type: 'integer', minimum: 1, maximum: MAX_TABLE_ROWS_RETURNED },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
  },
};

export const COMPARE_FILES_TOOL_DEFINITION: ToolDefinition = {
  type: 'function',
  function: {
    name: COMPARE_FILES_TOOL_NAME,
    description:
      'Compute a deterministic unified diff and exact line change counts between two attached, session, or Files-tab files (or raw text_a / text_b).',
    parameters: {
      type: 'object',
      properties: {
        file_a: { type: 'string' },
        file_b: { type: 'string' },
        text_a: { type: 'string' },
        text_b: { type: 'string' },
        context_lines: { type: 'integer', minimum: 0, maximum: 8 },
        ignore_whitespace: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
};

// ---------------------------------------------------------------------------
// Shared file lookup helper
// ---------------------------------------------------------------------------

function resolveFileFromPool(
  requestedName: string | undefined,
  files: AttachedFileAttachment[],
): AttachedFileAttachment | null {
  if (!requestedName || !requestedName.trim()) return null;
  const target = requestedName.trim().toLowerCase();
  const exact = files.find((f) => f.name.trim().toLowerCase() === target);
  if (exact) return exact;
  const targetBase = target.split(/[\\/]/).pop() ?? target;
  const byBase = files.find((f) => {
    const base = f.name.trim().toLowerCase().split(/[\\/]/).pop() ?? '';
    return base === targetBase;
  });
  if (byBase) return byBase;
  const partial = files.find((f) => f.name.trim().toLowerCase().includes(target));
  return partial ?? null;
}

// ---------------------------------------------------------------------------
// 1. Deterministic `query_table` parser & query engine
// ---------------------------------------------------------------------------

export type TableCellValue = string | number | boolean | null;
export type TableRow = Record<string, TableCellValue>;

export interface ParsedTableResult {
  columns: string[];
  rows: TableRow[];
  sheetName?: string;
  availableSheets?: string[];
  format: 'csv' | 'tsv' | 'json' | 'jsonl' | 'spreadsheet';
}

function coerceScalarValue(raw: string): TableCellValue {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'na') {
    return null;
  }
  if (trimmed === 'true' || trimmed === 'TRUE') return true;
  if (trimmed === 'false' || trimmed === 'FALSE') return false;
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  // Support currency / comma-grouped numbers like "$1,250.50" only when clean
  if (/^-?\$?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(trimmed)) {
    const cleaned = Number(trimmed.replace(/[$,]/g, ''));
    if (Number.isFinite(cleaned)) return cleaned;
  }
  return raw.trim();
}

export function parseDelimitedRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = '';
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
      continue;
    }
    field += ch;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) {
      rows.push(row);
    }
  }
  return rows;
}

function detectDelimiter(sampleLine: string, ext: string): string {
  if (ext === 'tsv') return '\t';
  const tabCount = (sampleLine.match(/\t/g) ?? []).length;
  const commaCount = (sampleLine.match(/,/g) ?? []).length;
  const semiCount = (sampleLine.match(/;/g) ?? []).length;
  if (tabCount > commaCount && tabCount > 0) return '\t';
  if (semiCount > commaCount && commaCount === 0) return ';';
  return ',';
}

function normalizeJsonValue(value: unknown): TableCellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function objectsToTable(records: unknown[]): { columns: string[]; rows: TableRow[] } {
  const columnSet = new Set<string>();
  const rows: TableRow[] = [];
  for (const item of records) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      const row: TableRow = {};
      for (const [k, v] of Object.entries(obj)) {
        columnSet.add(k);
        row[k] = normalizeJsonValue(v);
      }
      rows.push(row);
    } else if (Array.isArray(item)) {
      const row: TableRow = {};
      item.forEach((v, idx) => {
        const key = `col_${idx + 1}`;
        columnSet.add(key);
        row[key] = normalizeJsonValue(v);
      });
      rows.push(row);
    } else {
      columnSet.add('value');
      rows.push({ value: normalizeJsonValue(item) });
    }
  }
  const columns = Array.from(columnSet);
  for (const row of rows) {
    for (const col of columns) {
      if (!(col in row)) row[col] = null;
    }
  }
  return { columns, rows };
}

function extractSpreadsheetSheets(content: string): Map<string, string> {
  const sheets = new Map<string, string>();
  const normalized = content.replace(/\r\n/g, '\n');
  const markerRegex = /^---\s*Sheet:\s*(.+?)\s*---\s*$/gm;
  const matches = Array.from(normalized.matchAll(markerRegex));
  if (matches.length === 0) return sheets;

  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    const sheetName = (match[1] ?? `Sheet${i + 1}`).trim();
    const start = (match.index ?? 0) + match[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? normalized.length) : normalized.length;
    sheets.set(sheetName, normalized.slice(start, end).trim());
  }
  return sheets;
}

export function parseTabularData(
  filename: string,
  content: string,
  requestedSheet?: string,
): ParsedTableResult {
  const cleanName = filename.trim().toLowerCase();
  const ext = cleanName.includes('.') ? cleanName.slice(cleanName.lastIndexOf('.') + 1) : '';
  const trimmed = content.trim();

  if (!trimmed) {
    return { columns: [], rows: [], format: ext === 'json' ? 'json' : 'csv' };
  }

  // Handle extracted spreadsheet sheets (`--- Sheet: Name ---`)
  const sheets = extractSpreadsheetSheets(trimmed);
  if (sheets.size > 0) {
    const availableSheets = Array.from(sheets.keys());
    const chosenName = requestedSheet
      ? availableSheets.find((s) => s.toLowerCase() === requestedSheet.trim().toLowerCase()) ??
        availableSheets[0]
      : availableSheets[0];
    const sheetBody = sheets.get(chosenName) ?? '';
    const firstLine = sheetBody.split('\n').find((l) => l.trim().length > 0) ?? '';
    const delimiter = detectDelimiter(firstLine, 'csv');
    const matrix = parseDelimitedRows(sheetBody, delimiter);
    if (matrix.length === 0) {
      return {
        columns: [],
        rows: [],
        sheetName: chosenName,
        availableSheets,
        format: 'spreadsheet',
      };
    }
    const headers = matrix[0].map((h, idx) => h.trim() || `col_${idx + 1}`);
    const rows: TableRow[] = matrix.slice(1).map((vals) => {
      const obj: TableRow = {};
      headers.forEach((h, idx) => {
        obj[h] = coerceScalarValue(vals[idx] ?? '');
      });
      return obj;
    });
    return {
      columns: headers,
      rows,
      sheetName: chosenName,
      availableSheets,
      format: 'spreadsheet',
    };
  }

  // Handle JSON / JSONL
  if (ext === 'json' || ext === 'jsonl' || ext === 'ndjson' || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const { columns, rows } = objectsToTable(parsed);
        return { columns, rows, format: 'json' };
      }
      if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        const arrayEntry = Object.entries(obj).find(([, val]) => Array.isArray(val));
        if (arrayEntry && Array.isArray(arrayEntry[1])) {
          const { columns, rows } = objectsToTable(arrayEntry[1]);
          return { columns, rows, format: 'json' };
        }
        const { columns, rows } = objectsToTable([obj]);
        return { columns, rows, format: 'json' };
      }
    } catch {
      // Try JSONL / NDJSON line-by-line
      const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const parsedLines: unknown[] = [];
      let allJson = lines.length > 0;
      for (const line of lines) {
        try {
          parsedLines.push(JSON.parse(line));
        } catch {
          allJson = false;
          break;
        }
      }
      if (allJson && parsedLines.length > 0) {
        const { columns, rows } = objectsToTable(parsedLines);
        return { columns, rows, format: 'jsonl' };
      }
    }
  }

  // Default: CSV / TSV delimited table
  const firstLine = trimmed.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
  const delimiter = detectDelimiter(firstLine, ext);
  const matrix = parseDelimitedRows(trimmed, delimiter);
  if (matrix.length === 0) {
    return { columns: [], rows: [], format: delimiter === '\t' ? 'tsv' : 'csv' };
  }
  const seenHeaders = new Map<string, number>();
  const headers = matrix[0].map((rawH, idx) => {
    const base = rawH.trim() || `col_${idx + 1}`;
    const count = seenHeaders.get(base) ?? 0;
    seenHeaders.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
  const rows: TableRow[] = matrix.slice(1).map((vals) => {
    const obj: TableRow = {};
    headers.forEach((h, idx) => {
      obj[h] = coerceScalarValue(vals[idx] ?? '');
    });
    return obj;
  });

  return {
    columns: headers,
    rows,
    format: delimiter === '\t' ? 'tsv' : 'csv',
  };
}

interface WhereClause {
  column: string;
  op: '==' | '!=' | '>' | '>=' | '<' | '<=' | 'contains' | 'starts_with' | 'ends_with';
  value: unknown;
}

interface AggregateSpec {
  fn: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'distinct_count';
  column?: string;
  as?: string;
}

function resolveColumnName(requested: string, columns: string[]): string | null {
  if (columns.includes(requested)) return requested;
  const lower = requested.trim().toLowerCase();
  return columns.find((c) => c.toLowerCase() === lower) ?? null;
}

function evaluateWhereClause(row: TableRow, clause: WhereClause, resolvedCol: string): boolean {
  const cell = row[resolvedCol];
  const target = clause.value;

  if (clause.op === '==' || clause.op === '!=') {
    let eq = false;
    if (cell === null || cell === undefined) {
      eq = target === null || target === undefined || target === '';
    } else if (typeof cell === 'number' && typeof target === 'number') {
      eq = cell === target;
    } else if (typeof cell === 'number' && typeof target === 'string' && target.trim() !== '' && Number.isFinite(Number(target))) {
      eq = cell === Number(target);
    } else {
      eq = String(cell).toLowerCase() === String(target ?? '').toLowerCase();
    }
    return clause.op === '==' ? eq : !eq;
  }

  if (clause.op === 'contains' || clause.op === 'starts_with' || clause.op === 'ends_with') {
    if (cell === null || cell === undefined) return false;
    const hay = String(cell).toLowerCase();
    const needle = String(target ?? '').toLowerCase();
    if (clause.op === 'contains') return hay.includes(needle);
    if (clause.op === 'starts_with') return hay.startsWith(needle);
    return hay.endsWith(needle);
  }

  // Numeric or lexicographical comparison
  if (cell === null || cell === undefined) return false;
  const numCell = typeof cell === 'number' ? cell : Number(cell);
  const numTarget = typeof target === 'number' ? target : Number(target);
  const bothNumeric = Number.isFinite(numCell) && Number.isFinite(numTarget) && String(cell).trim() !== '' && String(target ?? '').trim() !== '';

  const cmp = bothNumeric
    ? numCell - numTarget
    : String(cell).localeCompare(String(target ?? ''), undefined, { numeric: true, sensitivity: 'base' });

  switch (clause.op) {
    case '>':
      return cmp > 0;
    case '>=':
      return cmp >= 0;
    case '<':
      return cmp < 0;
    case '<=':
      return cmp <= 0;
    default:
      return false;
  }
}

function computeAggregateValue(rows: TableRow[], spec: AggregateSpec, columns: string[]): number | null {
  if (spec.fn === 'count') {
    if (!spec.column) return rows.length;
    const col = resolveColumnName(spec.column, columns);
    if (!col) return 0;
    return rows.filter((r) => r[col] !== null && r[col] !== undefined && r[col] !== '').length;
  }
  const col = spec.column ? resolveColumnName(spec.column, columns) : null;
  if (!col) return null;

  if (spec.fn === 'distinct_count') {
    const uniq = new Set<string>();
    for (const r of rows) {
      if (r[col] !== null && r[col] !== undefined) {
        uniq.add(String(r[col]));
      }
    }
    return uniq.size;
  }

  const nums: number[] = [];
  for (const r of rows) {
    const val = r[col];
    if (typeof val === 'number' && Number.isFinite(val)) {
      nums.push(val);
    } else if (typeof val === 'string' && val.trim() !== '') {
      const n = Number(val);
      if (Number.isFinite(n)) nums.push(n);
    }
  }
  if (nums.length === 0) return null;
  if (spec.fn === 'sum') return Number(nums.reduce((a, b) => a + b, 0).toFixed(6));
  if (spec.fn === 'avg') return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(6));
  if (spec.fn === 'min') return Math.min(...nums);
  if (spec.fn === 'max') return Math.max(...nums);
  return null;
}

export type QueryTableToolResult =
  | {
      ok: true;
      filename: string;
      operation: string;
      rowCount: number;
      matchedRows: number;
      columns: string[];
      summary: string;
      data: unknown;
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      toolResultJson: string;
    };

export function executeQueryTableTool(
  rawArgs: string,
  filePool: AttachedFileAttachment[],
): QueryTableToolResult {
  const parsedArgs = parseToolArgumentsJson(rawArgs);
  if (!parsedArgs) {
    const error = 'Invalid JSON arguments for query_table.';
    return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
  }

  const requestedFilename =
    typeof parsedArgs.filename === 'string' ? parsedArgs.filename.trim() : '';
  let file = resolveFileFromPool(requestedFilename, filePool);
  if (!file && !requestedFilename) {
    const tabularCandidates = filePool.filter((f) => isTabularFilename(f.name));
    if (tabularCandidates.length === 1) {
      file = tabularCandidates[0];
    } else if (tabularCandidates.length > 1) {
      const error = `Multiple tabular files available (${tabularCandidates.map((f) => f.name).join(', ')}). Specify filename.`;
      return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
    }
  }

  if (!file) {
    const available = filePool.map((f) => f.name);
    const error = requestedFilename
      ? `File "${requestedFilename}" not found. Available files: ${available.join(', ') || 'none'}.`
      : `No tabular files available. Available files: ${available.join(', ') || 'none'}.`;
    return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
  }

  const sheet = typeof parsedArgs.sheet === 'string' ? parsedArgs.sheet : undefined;
  const table = parseTabularData(file.name, file.content, sheet);
  if (table.columns.length === 0) {
    const error = `Could not parse tabular rows from "${file.name}".`;
    return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
  }

  const operation =
    typeof parsedArgs.operation === 'string' ? parsedArgs.operation.trim().toLowerCase() : 'schema';
  const whereList: WhereClause[] = Array.isArray(parsedArgs.where)
    ? (parsedArgs.where.filter(
        (w): w is WhereClause =>
          Boolean(w) &&
          typeof w === 'object' &&
          typeof (w as WhereClause).column === 'string' &&
          typeof (w as WhereClause).op === 'string',
      ) as WhereClause[])
    : [];

  let filteredRows = table.rows;
  for (const clause of whereList) {
    const col = resolveColumnName(clause.column, table.columns);
    if (!col) {
      const error = `Column "${clause.column}" not found. Columns: ${table.columns.join(', ')}.`;
      return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
    }
    filteredRows = filteredRows.filter((row) => evaluateWhereClause(row, clause, col));
  }

  // Optional sorting
  const sortByRaw = typeof parsedArgs.sort_by === 'string' ? parsedArgs.sort_by.trim() : '';
  const sortDir = parsedArgs.sort_dir === 'desc' ? 'desc' : 'asc';
  if (sortByRaw && operation !== 'group_by') {
    const sortCol = resolveColumnName(sortByRaw, table.columns);
    if (!sortCol) {
      const error = `Sort column "${sortByRaw}" not found. Columns: ${table.columns.join(', ')}.`;
      return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
    }
    filteredRows = [...filteredRows].sort((a, b) => {
      const va = a[sortCol];
      const vb = b[sortCol];
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      const cmp =
        typeof va === 'number' && typeof vb === 'number'
          ? va - vb
          : String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
      return sortDir === 'desc' ? -cmp : cmp;
    });
  }

  const limit = Math.min(
    MAX_TABLE_ROWS_RETURNED,
    Math.max(
      1,
      typeof parsedArgs.limit === 'number' && Number.isFinite(parsedArgs.limit)
        ? Math.floor(parsedArgs.limit)
        : DEFAULT_TABLE_ROWS_RETURNED,
    ),
  );
  const offset = Math.max(
    0,
    typeof parsedArgs.offset === 'number' && Number.isFinite(parsedArgs.offset)
      ? Math.floor(parsedArgs.offset)
      : 0,
  );

  const selectedCols = Array.isArray(parsedArgs.columns)
    ? parsedArgs.columns
        .filter((c): c is string => typeof c === 'string')
        .map((c) => resolveColumnName(c, table.columns))
        .filter((c): c is string => Boolean(c))
    : table.columns;
  const projectRow = (row: TableRow): TableRow => {
    const out: TableRow = {};
    for (const col of selectedCols) {
      out[col] = row[col] ?? null;
    }
    return out;
  };

  let data: unknown;
  let summary = '';

  if (operation === 'schema') {
    const columnSummaries = table.columns.map((col) => {
      let nonNull = 0;
      let numericCount = 0;
      let boolCount = 0;
      let sum = 0;
      let min = Infinity;
      let max = -Infinity;
      const samples: TableCellValue[] = [];
      for (const r of filteredRows) {
        const v = r[col];
        if (v !== null && v !== undefined && v !== '') {
          nonNull += 1;
          if (samples.length < 3 && !samples.includes(v)) samples.push(v);
          if (typeof v === 'number') {
            numericCount += 1;
            sum += v;
            if (v < min) min = v;
            if (v > max) max = v;
          } else if (typeof v === 'boolean') {
            boolCount += 1;
          }
        }
      }
      const inferredType =
        nonNull === 0
          ? 'null'
          : numericCount === nonNull
            ? 'number'
            : boolCount === nonNull
              ? 'boolean'
              : 'string';
      return {
        name: col,
        type: inferredType,
        nonNull,
        samples,
        ...(numericCount > 0 && numericCount === nonNull
          ? {
              min,
              max,
              sum: Number(sum.toFixed(6)),
              avg: Number((sum / numericCount).toFixed(6)),
            }
          : {}),
      };
    });
    data = {
      format: table.format,
      ...(table.sheetName ? { sheet: table.sheetName, availableSheets: table.availableSheets } : {}),
      totalRows: table.rows.length,
      matchedRows: filteredRows.length,
      columns: columnSummaries,
      sampleRows: filteredRows.slice(0, Math.min(5, limit)).map(projectRow),
    };
    summary = `${file.name}: ${table.rows.length} rows, ${table.columns.length} cols`;
  } else if (operation === 'aggregate') {
    const specs: AggregateSpec[] = Array.isArray(parsedArgs.aggregates)
      ? (parsedArgs.aggregates.filter(
          (a): a is AggregateSpec => Boolean(a) && typeof a === 'object' && typeof (a as AggregateSpec).fn === 'string',
        ) as AggregateSpec[])
      : [{ fn: 'count', as: 'row_count' }];
    const resultObj: Record<string, number | null> = {};
    for (const spec of specs) {
      const label = spec.as?.trim() || (spec.column ? `${spec.fn}_${spec.column}` : spec.fn);
      resultObj[label] = computeAggregateValue(filteredRows, spec, table.columns);
    }
    data = {
      matchedRows: filteredRows.length,
      aggregates: resultObj,
    };
    summary = `Aggregated ${filteredRows.length} rows in ${file.name}`;
  } else if (operation === 'group_by') {
    const groupByRaw = typeof parsedArgs.group_by === 'string' ? parsedArgs.group_by.trim() : '';
    const groupCol = resolveColumnName(groupByRaw, table.columns);
    if (!groupCol) {
      const error = `group_by column "${groupByRaw}" not found. Columns: ${table.columns.join(', ')}.`;
      return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
    }
    const specs: AggregateSpec[] =
      Array.isArray(parsedArgs.aggregates) && parsedArgs.aggregates.length > 0
        ? (parsedArgs.aggregates.filter(
            (a): a is AggregateSpec =>
              Boolean(a) && typeof a === 'object' && typeof (a as AggregateSpec).fn === 'string',
          ) as AggregateSpec[])
        : [{ fn: 'count', as: 'count' }];

    const buckets = new Map<string, TableRow[]>();
    for (const row of filteredRows) {
      const key = row[groupCol] === null || row[groupCol] === undefined ? '(null)' : String(row[groupCol]);
      const list = buckets.get(key) ?? [];
      list.push(row);
      buckets.set(key, list);
    }

    let groups = Array.from(buckets.entries()).map(([groupKey, groupRows]) => {
      const out: Record<string, TableCellValue> = { [groupCol]: groupKey };
      for (const spec of specs) {
        const label = spec.as?.trim() || (spec.column ? `${spec.fn}_${spec.column}` : spec.fn);
        out[label] = computeAggregateValue(groupRows, spec, table.columns);
      }
      return out;
    });

    if (sortByRaw) {
      groups = groups.sort((a, b) => {
        const va = a[sortByRaw];
        const vb = b[sortByRaw];
        if (typeof va === 'number' && typeof vb === 'number') {
          return sortDir === 'desc' ? vb - va : va - vb;
        }
        const cmp = String(va ?? '').localeCompare(String(vb ?? ''), undefined, { numeric: true });
        return sortDir === 'desc' ? -cmp : cmp;
      });
    }

    const totalGroups = groups.length;
    const sliced = groups.slice(offset, offset + limit);
    data = {
      groupBy: groupCol,
      totalGroups,
      returnedGroups: sliced.length,
      truncated: offset + sliced.length < totalGroups,
      groups: sliced,
    };
    summary = `Grouped ${filteredRows.length} rows into ${totalGroups} groups by ${groupCol}`;
  } else {
    // 'preview' | 'filter' | 'sort'
    const sliced = filteredRows.slice(offset, offset + limit).map(projectRow);
    data = {
      totalRows: table.rows.length,
      matchedRows: filteredRows.length,
      offset,
      returnedRows: sliced.length,
      truncated: offset + sliced.length < filteredRows.length,
      columns: selectedCols,
      rows: sliced,
    };
    summary = `${file.name}: ${sliced.length}/${filteredRows.length} rows`;
  }

  const payload = {
    status: 'ok',
    filename: file.name,
    operation,
    summary,
    data,
  };
  let toolResultJson = JSON.stringify(payload);
  if (toolResultJson.length > 9000) {
    toolResultJson = JSON.stringify({
      status: 'ok',
      filename: file.name,
      operation,
      summary,
      truncatedForContext: true,
      preview: safeTruncateChars(JSON.stringify(data), 8200),
    });
  }

  return {
    ok: true,
    filename: file.name,
    operation,
    rowCount: table.rows.length,
    matchedRows: filteredRows.length,
    columns: table.columns,
    summary,
    data,
    toolResultJson,
  };
}

// ---------------------------------------------------------------------------
// 2. Deterministic `compare_files` unified diff engine
// ---------------------------------------------------------------------------

export interface UnifiedFileDiffResult {
  identical: boolean;
  nameA: string;
  nameB: string;
  linesA: number;
  linesB: number;
  addedLines: number;
  removedLines: number;
  hunkCount: number;
  truncated: boolean;
  unifiedDiff: string;
  summary: string;
}

type DiffOp =
  | { type: 'eq'; lineA: number; lineB: number; text: string }
  | { type: 'del'; lineA: number; text: string }
  | { type: 'add'; lineB: number; text: string };

function normalizeLineForCompare(line: string, ignoreWhitespace: boolean): string {
  return ignoreWhitespace ? line.replace(/\s+/g, ' ').trim() : line;
}

function splitDiffLines(content: string): string[] {
  if (!content) return [];
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function buildLineDiffOps(
  aLines: string[],
  bLines: string[],
  ignoreWhitespace: boolean,
): DiffOp[] {
  const aKey = aLines.map((l) => normalizeLineForCompare(l, ignoreWhitespace));
  const bKey = bLines.map((l) => normalizeLineForCompare(l, ignoreWhitespace));

  // Trim identical prefix & suffix for speed and minimal DP footprint
  let prefix = 0;
  const minLen = Math.min(aKey.length, bKey.length);
  while (prefix < minLen && aKey[prefix] === bKey[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < aKey.length - prefix &&
    suffix < bKey.length - prefix &&
    aKey[aKey.length - 1 - suffix] === bKey[bKey.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const ops: DiffOp[] = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({ type: 'eq', lineA: i + 1, lineB: i + 1, text: bLines[i] });
  }

  const midAStart = prefix;
  const midAEnd = aKey.length - suffix;
  const midBStart = prefix;
  const midBEnd = bKey.length - suffix;
  const m = midAEnd - midAStart;
  const n = midBEnd - midBStart;

  if (m === 0 && n > 0) {
    for (let j = midBStart; j < midBEnd; j += 1) {
      ops.push({ type: 'add', lineB: j + 1, text: bLines[j] });
    }
  } else if (n === 0 && m > 0) {
    for (let i = midAStart; i < midAEnd; i += 1) {
      ops.push({ type: 'del', lineA: i + 1, text: aLines[i] });
    }
  } else if (m > 0 && n > 0) {
    if (m * n <= MAX_DIFF_LCS_CELLS) {
      // Exact LCS dynamic programming table
      const dp = new Int32Array((m + 1) * (n + 1));
      const stride = n + 1;
      for (let i = m - 1; i >= 0; i -= 1) {
        const rowOffset = i * stride;
        const nextRowOffset = (i + 1) * stride;
        for (let j = n - 1; j >= 0; j -= 1) {
          if (aKey[midAStart + i] === bKey[midBStart + j]) {
            dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
          } else {
            const down = dp[nextRowOffset + j];
            const right = dp[rowOffset + j + 1];
            dp[rowOffset + j] = down >= right ? down : right;
          }
        }
      }
      let i = 0;
      let j = 0;
      while (i < m && j < n) {
        if (aKey[midAStart + i] === bKey[midBStart + j]) {
          ops.push({
            type: 'eq',
            lineA: midAStart + i + 1,
            lineB: midBStart + j + 1,
            text: bLines[midBStart + j],
          });
          i += 1;
          j += 1;
        } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
          ops.push({ type: 'del', lineA: midAStart + i + 1, text: aLines[midAStart + i] });
          i += 1;
        } else {
          ops.push({ type: 'add', lineB: midBStart + j + 1, text: bLines[midBStart + j] });
          j += 1;
        }
      }
      while (i < m) {
        ops.push({ type: 'del', lineA: midAStart + i + 1, text: aLines[midAStart + i] });
        i += 1;
      }
      while (j < n) {
        ops.push({ type: 'add', lineB: midBStart + j + 1, text: bLines[midBStart + j] });
        j += 1;
      }
    } else {
      // Guarded linear fallback for massive differing files
      for (let i = midAStart; i < midAEnd; i += 1) {
        ops.push({ type: 'del', lineA: i + 1, text: aLines[i] });
      }
      for (let j = midBStart; j < midBEnd; j += 1) {
        ops.push({ type: 'add', lineB: j + 1, text: bLines[j] });
      }
    }
  }

  for (let s = 0; s < suffix; s += 1) {
    const idxA = midAEnd + s;
    const idxB = midBEnd + s;
    ops.push({ type: 'eq', lineA: idxA + 1, lineB: idxB + 1, text: bLines[idxB] });
  }

  // Canonical GitHub-style hunk ordering: within any contiguous block of
  // non-equal lines, group all deletions (-) together before all additions (+).
  const grouped: DiffOp[] = [];
  let delRun: DiffOp[] = [];
  let addRun: DiffOp[] = [];
  const flushRuns = () => {
    if (delRun.length > 0) {
      grouped.push(...delRun);
      delRun = [];
    }
    if (addRun.length > 0) {
      grouped.push(...addRun);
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
      grouped.push(op);
    }
  }
  flushRuns();

  return grouped;
}

export function computeUnifiedFileDiff(
  nameA: string,
  contentA: string,
  nameB: string,
  contentB: string,
  options?: {
    contextLines?: number;
    ignoreWhitespace?: boolean;
    maxOutputLines?: number;
  },
): UnifiedFileDiffResult {
  const contextLines = Math.max(0, Math.min(8, options?.contextLines ?? 3));
  const ignoreWhitespace = Boolean(options?.ignoreWhitespace);
  const maxOutputLines = Math.max(20, options?.maxOutputLines ?? MAX_DIFF_OUTPUT_LINES);

  const aLines = splitDiffLines(contentA);
  const bLines = splitDiffLines(contentB);
  const ops = buildLineDiffOps(aLines, bLines, ignoreWhitespace);

  let addedLines = 0;
  let removedLines = 0;
  const changedIndices: number[] = [];
  ops.forEach((op, idx) => {
    if (op.type === 'add') {
      addedLines += 1;
      changedIndices.push(idx);
    } else if (op.type === 'del') {
      removedLines += 1;
      changedIndices.push(idx);
    }
  });

  if (changedIndices.length === 0) {
    return {
      identical: true,
      nameA,
      nameB,
      linesA: aLines.length,
      linesB: bLines.length,
      addedLines: 0,
      removedLines: 0,
      hunkCount: 0,
      truncated: false,
      unifiedDiff: '',
      summary: `${nameA} and ${nameB} are identical (${aLines.length} lines).`,
    };
  }

  // Group changed indices into unified hunks
  const ranges: Array<{ start: number; end: number }> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end + 1) {
      last.end = Math.max(last.end, end);
    } else {
      ranges.push({ start, end });
    }
  }

  const outLines: string[] = [`--- a/${nameA}`, `+++ b/${nameB}`];
  let truncated = false;

  for (const range of ranges) {
    const hunkOps = ops.slice(range.start, range.end + 1);
    let startA = 1;
    let startB = 1;
    let countA = 0;
    let countB = 0;

    // Derive hunk starting 1-based line numbers
    let seenA = 0;
    let seenB = 0;
    for (let k = 0; k < range.start; k += 1) {
      const op = ops[k];
      if (op.type === 'eq') {
        seenA += 1;
        seenB += 1;
      } else if (op.type === 'del') {
        seenA += 1;
      } else {
        seenB += 1;
      }
    }
    startA = seenA + 1;
    startB = seenB + 1;

    const body: string[] = [];
    for (const op of hunkOps) {
      if (op.type === 'eq') {
        countA += 1;
        countB += 1;
        body.push(` ${op.text}`);
      } else if (op.type === 'del') {
        countA += 1;
        body.push(`-${op.text}`);
      } else {
        countB += 1;
        body.push(`+${op.text}`);
      }
    }

    if (countA === 0) startA = seenA;
    if (countB === 0) startB = seenB;

    if (outLines.length + 1 + body.length > maxOutputLines) {
      const remaining = Math.max(0, maxOutputLines - outLines.length - 1);
      if (remaining > 1) {
        outLines.push(`@@ -${startA},${countA} +${startB},${countB} @@`);
        outLines.push(...body.slice(0, remaining - 1));
      }
      outLines.push(`... diff truncated at ${maxOutputLines} lines (+${addedLines} / -${removedLines} total)`);
      truncated = true;
      break;
    }

    outLines.push(`@@ -${startA},${countA} +${startB},${countB} @@`);
    outLines.push(...body);
  }

  return {
    identical: false,
    nameA,
    nameB,
    linesA: aLines.length,
    linesB: bLines.length,
    addedLines,
    removedLines,
    hunkCount: ranges.length,
    truncated,
    unifiedDiff: outLines.join('\n'),
    summary: `${nameA} -> ${nameB}: +${addedLines} / -${removedLines} lines (${ranges.length} hunk${ranges.length === 1 ? '' : 's'})`,
  };
}

export type CompareFilesToolResult =
  | {
      ok: true;
      diff: UnifiedFileDiffResult;
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      toolResultJson: string;
    };

export function executeCompareFilesTool(
  rawArgs: string,
  filePool: AttachedFileAttachment[],
): CompareFilesToolResult {
  const parsedArgs = parseToolArgumentsJson(rawArgs);
  if (!parsedArgs) {
    const error = 'Invalid JSON arguments for compare_files.';
    return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
  }

  const fileAName = typeof parsedArgs.file_a === 'string' ? parsedArgs.file_a.trim() : '';
  const fileBName = typeof parsedArgs.file_b === 'string' ? parsedArgs.file_b.trim() : '';
  const rawTextA = typeof parsedArgs.text_a === 'string' ? parsedArgs.text_a : undefined;
  const rawTextB = typeof parsedArgs.text_b === 'string' ? parsedArgs.text_b : undefined;

  let nameA = fileAName || 'text_a';
  let contentA = rawTextA;
  let nameB = fileBName || 'text_b';
  let contentB = rawTextB;

  if (contentA === undefined) {
    const foundA = resolveFileFromPool(fileAName, filePool);
    if (!foundA) {
      const error = `Source file_a "${fileAName}" not found. Available files: ${filePool.map((f) => f.name).join(', ') || 'none'}.`;
      return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
    }
    nameA = foundA.name;
    contentA = foundA.content;
  }

  if (contentB === undefined) {
    const foundB = resolveFileFromPool(fileBName, filePool);
    if (!foundB) {
      const error = `Source file_b "${fileBName}" not found. Available files: ${filePool.map((f) => f.name).join(', ') || 'none'}.`;
      return { ok: false, error, toolResultJson: JSON.stringify({ status: 'error', error }) };
    }
    nameB = foundB.name;
    contentB = foundB.content;
  }

  const contextLines =
    typeof parsedArgs.context_lines === 'number' && Number.isFinite(parsedArgs.context_lines)
      ? Math.max(0, Math.min(8, Math.floor(parsedArgs.context_lines)))
      : 3;
  const ignoreWhitespace = parsedArgs.ignore_whitespace === true;

  const diff = computeUnifiedFileDiff(nameA, contentA, nameB, contentB, {
    contextLines,
    ignoreWhitespace,
  });

  const payload = {
    status: 'ok',
    identical: diff.identical,
    fileA: diff.nameA,
    fileB: diff.nameB,
    linesA: diff.linesA,
    linesB: diff.linesB,
    addedLines: diff.addedLines,
    removedLines: diff.removedLines,
    hunkCount: diff.hunkCount,
    truncated: diff.truncated,
    summary: diff.summary,
    diff: safeTruncateChars(diff.unifiedDiff, 8000),
  };

  return {
    ok: true,
    diff,
    toolResultJson: JSON.stringify(payload),
  };
}

// ---------------------------------------------------------------------------
// 3. Sandboxed offline `run_code` executor (Web Worker + Node vm test fallback)
// ---------------------------------------------------------------------------

export type RunCodeToolResult =
  | {
      ok: true;
      stdout: string;
      result: string;
      durationMs: number;
      toolResultJson: string;
    }
  | {
      ok: false;
      error: string;
      stdout: string;
      timedOut?: boolean;
      durationMs: number;
      toolResultJson: string;
    };

function buildBoundedFilesSnapshot(filePool: AttachedFileAttachment[]): Record<string, string> {
  const snapshot: Record<string, string> = {};
  let totalBytes = 0;
  for (const file of filePool) {
    if (totalBytes >= MAX_RUN_CODE_FILES_BYTES) break;
    const remaining = MAX_RUN_CODE_FILES_BYTES - totalBytes;
    const content =
      file.content.length <= remaining ? file.content : file.content.slice(0, remaining);
    snapshot[file.name] = content;
    totalBytes += content.length;
  }
  return snapshot;
}

function serializeSandboxValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

const WORKER_SANDBOX_SOURCE = `
"use strict";
const __post = self.postMessage.bind(self);
const __blockedNames = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "importScripts",
  "indexedDB",
  "caches",
  "BroadcastChannel",
  "SharedWorker",
  "Worker",
  "navigator",
  "location",
  "FileReaderSync",
  "openDatabase",
  "webkitRequestFileSystem",
  "requestFileSystem",
  "Notification"
];
for (const __name of __blockedNames) {
  try {
    Object.defineProperty(self, __name, {
      value: undefined,
      writable: false,
      configurable: false
    });
  } catch (_) {
    try { self[__name] = undefined; } catch (_) {}
  }
}

function __formatVal(v) {
  if (v === undefined) return "undefined";
  if (v === null) return "null";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return String(v);
  try { return JSON.stringify(v); } catch (_) { return String(v); }
}

function __parseCsvText(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const norm = String(text || "").replace(/\\r\\n/g, "\\n").replace(/\\r/g, "\\n");
  const firstLine = norm.split("\\n").find((l) => l.trim().length > 0) || "";
  const delim = (firstLine.match(/\\t/g) || []).length > (firstLine.match(/,/g) || []).length ? "\\t" : ",";
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i];
    if (inQuotes) {
      if (ch === '"') {
        if (norm[i + 1] === '"') { field += '"'; i++; }
        else { inQuotes = false; }
      } else { field += ch; }
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field); field = "";
    } else if (ch === "\\n") {
      row.push(field); field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.trim() !== "")) rows.push(row);
  }
  if (rows.length === 0) return [];
  const headers = rows[0].map((h, idx) => h.trim() || ("col_" + (idx + 1)));
  return rows.slice(1).map((vals) => {
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      const raw = (vals[c] || "").trim();
      if (raw === "") obj[headers[c]] = null;
      else if (/^[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?$/.test(raw)) obj[headers[c]] = Number(raw);
      else if (raw === "true") obj[headers[c]] = true;
      else if (raw === "false") obj[headers[c]] = false;
      else obj[headers[c]] = raw;
    }
    return obj;
  });
}

self.onmessage = function(ev) {
  const payload = ev.data || {};
  const code = String(payload.code || "");
  const files = Object.freeze(Object.assign(Object.create(null), payload.files || {}));
  const logs = [];
  let totalLogChars = 0;
  const maxChars = Number(payload.maxChars || 10000);
  const pushLog = (...args) => {
    if (totalLogChars >= maxChars) return;
    const line = args.map(__formatVal).join(" ");
    logs.push(line);
    totalLogChars += line.length + 1;
  };
  const sandboxConsole = Object.freeze({
    log: pushLog,
    info: pushLog,
    warn: (...args) => pushLog("[warn]", ...args),
    error: (...args) => pushLog("[error]", ...args)
  });
  const parseTable = (name) => {
    const raw = files[name];
    if (typeof raw !== "string") return [];
    const t = raw.trim();
    if (t.startsWith("[") || t.startsWith("{")) {
      try {
        const parsed = JSON.parse(t);
        return Array.isArray(parsed) ? parsed : [parsed];
      } catch (_) {}
    }
    return __parseCsvText(raw);
  };

  try {
    const runner = new Function(
      "console",
      "FILES",
      "parseTable",
      "fetch",
      "XMLHttpRequest",
      "WebSocket",
      "importScripts",
      "self",
      "globalThis",
      "postMessage",
      "Function",
      "setTimeout",
      "setInterval",
      '"use strict";\\n' + code
    );
    const returnVal = runner(
      sandboxConsole,
      files,
      parseTable,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    );
    __post({
      ok: true,
      stdout: logs.join("\\n").slice(0, maxChars),
      result: __formatVal(returnVal).slice(0, maxChars)
    });
  } catch (err) {
    __post({
      ok: false,
      stdout: logs.join("\\n").slice(0, maxChars),
      error: err && err.message ? String(err.message) : String(err)
    });
  }
};
`;

async function executeCodeInWebWorker(
  code: string,
  filesSnapshot: Record<string, string>,
  timeoutMs: number,
): Promise<{ ok: boolean; stdout: string; result: string; error?: string; timedOut?: boolean }> {
  return new Promise((resolve) => {
    const blob = new Blob([WORKER_SANDBOX_SOURCE], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    let settled = false;
    let worker: Worker | null = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // ignore
        }
        worker = null;
      }
      URL.revokeObjectURL(workerUrl);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        ok: false,
        stdout: '',
        result: '',
        timedOut: true,
        error: `Execution timed out after ${timeoutMs}ms (sandbox terminated).`,
      });
    }, timeoutMs);

    try {
      worker = new Worker(workerUrl);
      worker.onmessage = (event: MessageEvent) => {
        if (settled) return;
        settled = true;
        cleanup();
        const data = (event.data ?? {}) as {
          ok?: boolean;
          stdout?: string;
          result?: string;
          error?: string;
        };
        if (data.ok) {
          resolve({
            ok: true,
            stdout: String(data.stdout ?? ''),
            result: String(data.result ?? 'undefined'),
          });
        } else {
          resolve({
            ok: false,
            stdout: String(data.stdout ?? ''),
            result: '',
            error: String(data.error ?? 'Execution error'),
          });
        }
      };
      worker.onerror = (event: ErrorEvent) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          ok: false,
          stdout: '',
          result: '',
          error: event.message || 'Sandbox runtime error.',
        });
      };
      worker.postMessage({
        code,
        files: filesSnapshot,
        maxChars: MAX_RUN_CODE_OUTPUT_CHARS,
      });
    } catch (err) {
      if (!settled) {
        settled = true;
        cleanup();
        resolve({
          ok: false,
          stdout: '',
          result: '',
          error: err instanceof Error ? err.message : 'Failed to start code sandbox.',
        });
      }
    }
  });
}

async function executeCodeInNodeSandbox(
  code: string,
  filesSnapshot: Record<string, string>,
  timeoutMs: number,
): Promise<{ ok: boolean; stdout: string; result: string; error?: string; timedOut?: boolean }> {
  // Dynamic specifier prevents Vite/Rollup browser bundles from trying to bundle node:vm
  const vmSpecifier = 'node:' + 'vm';
  const vm = (await import(/* @vite-ignore */ vmSpecifier)) as typeof import('node:vm');

  const logs: string[] = [];
  let totalLogChars = 0;
  const pushLog = (...args: unknown[]) => {
    if (totalLogChars >= MAX_RUN_CODE_OUTPUT_CHARS) return;
    const line = args.map(serializeSandboxValue).join(' ');
    logs.push(line);
    totalLogChars += line.length + 1;
  };

  const frozenFiles = Object.freeze(Object.assign(Object.create(null), filesSnapshot));
  const parseTable = (name: string) => {
    const raw = frozenFiles[name];
    if (typeof raw !== 'string') return [];
    return parseTabularData(name, raw).rows;
  };

  const sandbox = {
    console: Object.freeze({
      log: pushLog,
      info: pushLog,
      warn: (...args: unknown[]) => pushLog('[warn]', ...args),
      error: (...args: unknown[]) => pushLog('[error]', ...args),
    }),
    FILES: frozenFiles,
    parseTable,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Date,
    RegExp,
    Map,
    Set,
    Error,
    TypeError,
    RangeError,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    fetch: undefined,
    XMLHttpRequest: undefined,
    WebSocket: undefined,
    process: undefined,
    require: undefined,
    global: undefined,
    globalThis: undefined,
  };

  const ctx = vm.createContext(sandbox, {
    codeGeneration: { strings: false, wasm: false },
  });

  try {
    const wrapped = `(function() { "use strict";\n${code}\n})()`;
    const returnVal = vm.runInContext(wrapped, ctx, { timeout: timeoutMs });
    return {
      ok: true,
      stdout: logs.join('\n').slice(0, MAX_RUN_CODE_OUTPUT_CHARS),
      result: serializeSandboxValue(returnVal).slice(0, MAX_RUN_CODE_OUTPUT_CHARS),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const timedOut = /timed out/i.test(msg);
    return {
      ok: false,
      stdout: logs.join('\n').slice(0, MAX_RUN_CODE_OUTPUT_CHARS),
      result: '',
      timedOut,
      error: timedOut ? `Execution timed out after ${timeoutMs}ms (sandbox terminated).` : msg,
    };
  }
}

export async function executeRunCodeTool(
  rawArgs: string,
  filePool: AttachedFileAttachment[],
  options?: { timeoutMs?: number },
): Promise<RunCodeToolResult> {
  const startedAt = Date.now();
  const parsedArgs = parseToolArgumentsJson(rawArgs);
  if (!parsedArgs || typeof parsedArgs.code !== 'string' || !parsedArgs.code.trim()) {
    const error = 'Missing required string parameter "code" for run_code.';
    return {
      ok: false,
      error,
      stdout: '',
      durationMs: 0,
      toolResultJson: JSON.stringify({ status: 'error', error }),
    };
  }

  const requestedTimeout =
    typeof parsedArgs.timeout_ms === 'number' && Number.isFinite(parsedArgs.timeout_ms)
      ? Math.floor(parsedArgs.timeout_ms)
      : options?.timeoutMs ?? DEFAULT_RUN_CODE_TIMEOUT_MS;
  const timeoutMs = Math.max(100, Math.min(MAX_RUN_CODE_TIMEOUT_MS, requestedTimeout));
  const filesSnapshot = buildBoundedFilesSnapshot(filePool);

  const canUseWebWorker =
    typeof Worker !== 'undefined' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function';

  const outcome = canUseWebWorker
    ? await executeCodeInWebWorker(parsedArgs.code, filesSnapshot, timeoutMs)
    : await executeCodeInNodeSandbox(parsedArgs.code, filesSnapshot, timeoutMs);

  const durationMs = Math.max(0, Date.now() - startedAt);

  if (outcome.ok) {
    const payload = {
      status: 'ok',
      durationMs,
      stdout: safeTruncateChars(outcome.stdout, MAX_RUN_CODE_OUTPUT_CHARS),
      result: safeTruncateChars(outcome.result, MAX_RUN_CODE_OUTPUT_CHARS),
    };
    return {
      ok: true,
      stdout: outcome.stdout,
      result: outcome.result,
      durationMs,
      toolResultJson: JSON.stringify(payload),
    };
  }

  const error = outcome.error || 'Code execution failed.';
  const payload = {
    status: 'error',
    timedOut: Boolean(outcome.timedOut),
    durationMs,
    stdout: safeTruncateChars(outcome.stdout, MAX_RUN_CODE_OUTPUT_CHARS),
    error,
  };
  return {
    ok: false,
    error,
    stdout: outcome.stdout,
    timedOut: outcome.timedOut,
    durationMs,
    toolResultJson: JSON.stringify(payload),
  };
}
