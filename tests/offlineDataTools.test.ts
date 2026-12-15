import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPARE_FILES_TOOL_NAME,
  computeUnifiedFileDiff,
  executeCompareFilesTool,
  executeQueryTableTool,
  executeRunCodeTool,
  isTabularFilename,
  parseTabularData,
  QUERY_TABLE_TOOL_NAME,
  RUN_CODE_TOOL_NAME,
} from '../src/core/offlineDataTools';
import {
  buildToolPolicyForTools,
  getToolPendingActivityLabel,
  selectToolsForPromptBudget,
} from '../src/core/tier1Tools';
import type { AttachedFileAttachment } from '../src/core/types';

const SAMPLE_SALES_CSV = [
  'region,product,units,revenue,notes',
  'North,"Widget, Pro",10,250.5,"Top ""A"" tier"',
  'North,Gadget,5,100,Standard',
  'South,"Widget, Pro",20,500,Promo',
  'South,Gadget,8,160,Standard',
  'West,Widget,4,80,',
].join('\n');

const SAMPLE_MULTI_SHEET = [
  '--- Sheet: Q1 ---',
  'dept,spend',
  'Eng,1200',
  'Ops,800',
  '',
  '--- Sheet: Q2 ---',
  'dept,spend',
  'Eng,1500',
  'Ops,950',
].join('\n');

test('isTabularFilename recognizes CSV, TSV, JSON, JSONL, and spreadsheets only', () => {
  assert.equal(isTabularFilename('sales.csv'), true);
  assert.equal(isTabularFilename('export.TSV'), true);
  assert.equal(isTabularFilename('records.json'), true);
  assert.equal(isTabularFilename('events.jsonl'), true);
  assert.equal(isTabularFilename('budget.xlsx'), true);
  assert.equal(isTabularFilename('notes.md'), false);
  assert.equal(isTabularFilename('app.tsx'), false);
});

test('query_table parses RFC-4180 CSV, computes schema stats, filters, sorts, and groups deterministically', () => {
  const pool: AttachedFileAttachment[] = [{ name: 'sales.csv', content: SAMPLE_SALES_CSV }];

  // 1. Auto-select sole tabular file for schema inspection
  const schemaRes = executeQueryTableTool(JSON.stringify({ operation: 'schema' }), pool);
  assert.equal(schemaRes.ok, true);
  assert.equal(schemaRes.filename, 'sales.csv');
  assert.equal(schemaRes.rowCount, 5);
  assert.deepEqual(schemaRes.columns, ['region', 'product', 'units', 'revenue', 'notes']);
  const schemaData = schemaRes.data as {
    columns: Array<{ name: string; type: string; sum?: number; avg?: number }>;
  };
  const unitsCol = schemaData.columns.find((c) => c.name === 'units');
  assert.equal(unitsCol?.type, 'number');
  assert.equal(unitsCol?.sum, 47);

  // 2. Filter + sort + column projection
  const filterRes = executeQueryTableTool(
    JSON.stringify({
      filename: 'sales.csv',
      operation: 'filter',
      where: [
        { column: 'product', op: 'contains', value: 'Widget, Pro' },
        { column: 'units', op: '>=', value: 10 },
      ],
      sort_by: 'revenue',
      sort_dir: 'desc',
      columns: ['region', 'units', 'revenue', 'notes'],
    }),
    pool,
  );
  assert.equal(filterRes.ok, true);
  assert.equal(filterRes.matchedRows, 2);
  const filterRows = (filterRes.data as { rows: Array<Record<string, unknown>> }).rows;
  assert.equal(filterRows[0].region, 'South');
  assert.equal(filterRows[1].region, 'North');
  assert.equal(filterRows[1].notes, 'Top "A" tier');

  // 3. Group by + aggregates + descending sort on alias
  const groupRes = executeQueryTableTool(
    JSON.stringify({
      filename: 'sales.csv',
      operation: 'group_by',
      group_by: 'region',
      aggregates: [
        { fn: 'count', as: 'orders' },
        { fn: 'sum', column: 'revenue', as: 'total_rev' },
        { fn: 'max', column: 'units', as: 'max_units' },
      ],
      sort_by: 'total_rev',
      sort_dir: 'desc',
    }),
    pool,
  );
  assert.equal(groupRes.ok, true);
  const groups = (groupRes.data as { groups: Array<Record<string, unknown>> }).groups;
  assert.equal(groups.length, 3);
  assert.equal(groups[0].region, 'South');
  assert.equal(groups[0].total_rev, 660);
  assert.equal(groups[0].orders, 2);
  assert.equal(groups[1].region, 'North');
  assert.equal(groups[1].total_rev, 350.5);
});

test('query_table supports JSON arrays, NDJSON, and multi-sheet extracted spreadsheets', () => {
  const jsonPool: AttachedFileAttachment[] = [
    {
      name: 'users.json',
      content: JSON.stringify({
        items: [
          { name: 'Ada', score: 98 },
          { name: 'Linus', score: 92 },
        ],
      }),
    },
    { name: 'budget.xlsx', content: SAMPLE_MULTI_SHEET },
  ];

  const jsonAgg = executeQueryTableTool(
    JSON.stringify({
      filename: 'users.json',
      operation: 'aggregate',
      aggregates: [{ fn: 'avg', column: 'score', as: 'avg_score' }],
    }),
    jsonPool,
  );
  assert.equal(jsonAgg.ok, true);
  assert.equal((jsonAgg.data as { aggregates: { avg_score: number } }).aggregates.avg_score, 95);

  const q2Parsed = parseTabularData('budget.xlsx', SAMPLE_MULTI_SHEET, 'Q2');
  assert.equal(q2Parsed.sheetName, 'Q2');
  assert.deepEqual(q2Parsed.availableSheets, ['Q1', 'Q2']);
  assert.equal(q2Parsed.rows[0].spend, 1500);
});

test('compare_files computes exact unified diff hunks, whitespace ignoring, and identical detection', () => {
  const fileA = ['alpha', 'beta', 'gamma', 'delta'].join('\n');
  const fileB = ['alpha', 'beta-updated', 'gamma', 'delta', 'epsilon'].join('\n');

  const diff = computeUnifiedFileDiff('v1.txt', fileA, 'v2.txt', fileB);
  assert.equal(diff.identical, false);
  assert.equal(diff.addedLines, 2);
  assert.equal(diff.removedLines, 1);
  assert.ok(diff.unifiedDiff.includes('--- a/v1.txt'));
  assert.ok(diff.unifiedDiff.includes('+++ b/v2.txt'));
  assert.ok(diff.unifiedDiff.includes('-beta'));
  assert.ok(diff.unifiedDiff.includes('+beta-updated'));
  assert.ok(diff.unifiedDiff.includes('+epsilon'));

  // Identical when ignoring whitespace
  const wsDiff = computeUnifiedFileDiff('a.ts', 'const  x = 1;\n', 'b.ts', '  const x = 1;\n', {
    ignoreWhitespace: true,
  });
  assert.equal(wsDiff.identical, true);
  assert.equal(wsDiff.addedLines, 0);

  // Tool execution resolves filenames from pool
  const toolRes = executeCompareFilesTool(
    JSON.stringify({ file_a: 'v1.txt', file_b: 'v2.txt' }),
    [
      { name: 'v1.txt', content: fileA },
      { name: 'v2.txt', content: fileB },
    ],
  );
  assert.equal(toolRes.ok, true);
  assert.equal(toolRes.diff.addedLines, 2);
  assert.equal(toolRes.diff.removedLines, 1);
});

test('run_code executes sandboxed offline JavaScript, reads FILES/parseTable, blocks globals, and enforces timeout', async () => {
  const pool: AttachedFileAttachment[] = [{ name: 'sales.csv', content: SAMPLE_SALES_CSV }];

  // 1. Math + console.log + parseTable
  const okRes = await executeRunCodeTool(
    JSON.stringify({
      code: `
        const rows = parseTable('sales.csv');
        const total = rows.reduce((acc, r) => acc + r.revenue, 0);
        console.log('rows:', rows.length);
        return { total, hasFetch: typeof fetch, hasProcess: typeof process, hasRequire: typeof require };
      `,
    }),
    pool,
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.stdout, 'rows: 5');
  const parsed = JSON.parse(okRes.result) as {
    total: number;
    hasFetch: string;
    hasProcess: string;
    hasRequire: string;
  };
  assert.equal(parsed.total, 1090.5);
  assert.equal(parsed.hasFetch, 'undefined');
  assert.equal(parsed.hasProcess, 'undefined');
  assert.equal(parsed.hasRequire, 'undefined');

  // 2. Read-only FILES enforcement
  const mutateRes = await executeRunCodeTool(
    JSON.stringify({ code: `FILES['sales.csv'] = 'hacked'; return FILES['sales.csv'];` }),
    pool,
  );
  assert.equal(mutateRes.ok, false);

  // 3. Hard timeout kills infinite loops cleanly
  const timeoutRes = await executeRunCodeTool(
    JSON.stringify({ code: 'while (true) {}', timeout_ms: 150 }),
    pool,
  );
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutRes.timedOut, true);
  assert.match(timeoutRes.error, /timed out/i);
});

test('selectToolsForPromptBudget enforces 0-token overhead when disabled and auto-injects contextually', () => {
  // Default: off, no tabular files, <2 files -> none of the 3 new tools included
  const defaultTools = selectToolsForPromptBudget(8192, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    codeRunnerEnabled: false,
    hasTabularFiles: false,
    canCompareFiles: false,
  });
  const defaultNames = new Set(defaultTools.map((t) => t.function.name));
  assert.equal(defaultNames.has(RUN_CODE_TOOL_NAME), false);
  assert.equal(defaultNames.has(QUERY_TABLE_TOOL_NAME), false);
  assert.equal(defaultNames.has(COMPARE_FILES_TOOL_NAME), false);

  // Tabular attachment auto-injects query_table without injecting run_code
  const csvTools = selectToolsForPromptBudget(8192, {
    hasAttachments: true,
    hasGeneratedFiles: false,
    codeRunnerEnabled: false,
    hasTabularFiles: true,
    canCompareFiles: false,
  });
  const csvNames = new Set(csvTools.map((t) => t.function.name));
  assert.equal(csvNames.has(QUERY_TABLE_TOOL_NAME), true);
  assert.equal(csvNames.has(RUN_CODE_TOOL_NAME), false);

  // Enabling Code & data runner injects run_code + query_table, and >=2 files injects compare_files
  const allTools = selectToolsForPromptBudget(8192, {
    hasAttachments: true,
    hasGeneratedFiles: false,
    codeRunnerEnabled: true,
    hasTabularFiles: false,
    canCompareFiles: true,
  });
  const allNames = new Set(allTools.map((t) => t.function.name));
  assert.equal(allNames.has(RUN_CODE_TOOL_NAME), true);
  assert.equal(allNames.has(QUERY_TABLE_TOOL_NAME), true);
  assert.equal(allNames.has(COMPARE_FILES_TOOL_NAME), true);

  const policy = buildToolPolicyForTools(allTools);
  assert.ok(policy.includes(RUN_CODE_TOOL_NAME));
  assert.ok(policy.includes(QUERY_TABLE_TOOL_NAME));
  assert.ok(policy.includes(COMPARE_FILES_TOOL_NAME));
  assert.ok(getToolPendingActivityLabel(RUN_CODE_TOOL_NAME).toLowerCase().includes('sandbox'));
  assert.ok(getToolPendingActivityLabel(QUERY_TABLE_TOOL_NAME).toLowerCase().includes('table'));
  assert.ok(getToolPendingActivityLabel(COMPARE_FILES_TOOL_NAME).toLowerCase().includes('comparing'));
});
