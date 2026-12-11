import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ALL_FILE_AND_TIER1_TOOLS,
  buildAttachedFileIndex,
  CALCULATE_TOOL_DEFINITION,
  CALCULATE_TOOL_NAME,
  DELETE_MEMORY_TOOL_NAME,
  EDIT_FILE_TOOL_DEFINITION,
  EDIT_FILE_TOOL_NAME,
  evaluateSafeMathExpression,
  executeCalculateTool,
  executeDeleteMemoryNoteTool,
  executeEditFileTool,
  executeListWorkspaceFilesTool,
  executeReadAttachedChunkTool,
  executeSaveMemoryNoteTool,
  executeSearchAttachedFileTool,
  executeSearchMemoryTool,
  executeUpdateMemoryNoteTool,
  LIST_WORKSPACE_FILES_TOOL_NAME,
  MAX_ATTACHED_CHUNK_LINES,
  READ_ATTACHED_CHUNK_TOOL_DEFINITION,
  READ_ATTACHED_CHUNK_TOOL_NAME,
  SAVE_MEMORY_TOOL_DEFINITION,
  SAVE_MEMORY_TOOL_NAME,
  SEARCH_ATTACHED_FILE_TOOL_NAME,
  SEARCH_MEMORY_TOOL_DEFINITION,
  SEARCH_MEMORY_TOOL_NAME,
  selectToolsForPromptBudget,
  TIER1_TOOL_DEFINITIONS,
  TIER1_TOOL_POLICY_INSTRUCTION,
  UPDATE_MEMORY_TOOL_NAME,
} from '../src/core/tier1Tools';
import { CREATE_FILE_TOOL_NAME } from '../src/core/tools';
import type { GeneratedFileArtifact, MemoryNote, WorkspaceFile } from '../src/core/types';

function makeFileArtifact(overrides: Partial<GeneratedFileArtifact> = {}): GeneratedFileArtifact {
  return {
    id: overrides.id ?? 'file_1',
    filename: overrides.filename ?? 'example.ts',
    title: overrides.title ?? 'Example',
    language: overrides.language ?? 'typescript',
    content: overrides.content ?? 'line 1\nline 2\nline 3',
    createdAt: overrides.createdAt ?? 1_700_000_000_000,
  };
}

function makeMemoryNote(overrides: Partial<MemoryNote> = {}): MemoryNote {
  const now = 1_700_000_000_000;
  return {
    id: overrides.id ?? 'note_1',
    sessionId: overrides.sessionId,
    title: overrides.title ?? 'Default note',
    content: overrides.content ?? 'Default memory note content',
    sourceReference: overrides.sourceReference ?? 'Manual note',
    sourceMessageIds: overrides.sourceMessageIds ?? [],
    isPinned: overrides.isPinned ?? false,
    isSummary: overrides.isSummary ?? false,
    isDisabled: overrides.isDisabled ?? false,
    userApproved: overrides.userApproved ?? true,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

// ---------------------------------------------------------------------------
// Exports & tool registry sanity checks
// ---------------------------------------------------------------------------

test('tier 1 exports tool definitions, combined helper list, and concise policy instruction', () => {
  assert.equal(CALCULATE_TOOL_NAME, 'calculate');
  assert.equal(EDIT_FILE_TOOL_NAME, 'edit_file');
  assert.equal(READ_ATTACHED_CHUNK_TOOL_NAME, 'read_attached_chunk');
  assert.equal(SEARCH_MEMORY_TOOL_NAME, 'search_memory');
  assert.equal(SAVE_MEMORY_TOOL_NAME, 'save_memory_note');

  assert.equal(TIER1_TOOL_DEFINITIONS.length, 5);
  assert.deepEqual(
    TIER1_TOOL_DEFINITIONS.map((t) => t.function.name),
    [
      CALCULATE_TOOL_DEFINITION.function.name,
      EDIT_FILE_TOOL_DEFINITION.function.name,
      READ_ATTACHED_CHUNK_TOOL_DEFINITION.function.name,
      SEARCH_MEMORY_TOOL_DEFINITION.function.name,
      SAVE_MEMORY_TOOL_DEFINITION.function.name,
    ],
  );

  assert.equal(ALL_FILE_AND_TIER1_TOOLS.length, 6);
  assert.deepEqual(
    ALL_FILE_AND_TIER1_TOOLS.map((t) => t.function.name),
    [
      CREATE_FILE_TOOL_NAME,
      CALCULATE_TOOL_NAME,
      EDIT_FILE_TOOL_NAME,
      READ_ATTACHED_CHUNK_TOOL_NAME,
      SEARCH_MEMORY_TOOL_NAME,
      SAVE_MEMORY_TOOL_NAME,
    ],
  );

  for (const name of [
    CALCULATE_TOOL_NAME,
    EDIT_FILE_TOOL_NAME,
    READ_ATTACHED_CHUNK_TOOL_NAME,
    SEARCH_MEMORY_TOOL_NAME,
    SAVE_MEMORY_TOOL_NAME,
  ]) {
    assert.ok(TIER1_TOOL_POLICY_INSTRUCTION.includes(name));
  }

  const source = readFileSync(new URL('../src/core/tier1Tools.ts', import.meta.url), 'utf8');
  assert.equal(/\beval\s*\(/.test(source), false);
  assert.equal(/\bnew\s+Function\s*\(/.test(source), false);
});

// ---------------------------------------------------------------------------
// 1. calculate tool
// ---------------------------------------------------------------------------

test('calculate math mode evaluates precedence, associativity, unary ops, constants, and functions safely', () => {
  assert.equal(evaluateSafeMathExpression('2 + 3 * 4'), 14);
  assert.equal(evaluateSafeMathExpression('(2 + 3) * 4'), 20);
  assert.equal(evaluateSafeMathExpression('17 % 5'), 2);
  assert.equal(evaluateSafeMathExpression('2 ** 3 ** 2'), 512);
  assert.equal(evaluateSafeMathExpression('2 ^ 3 ^ 2'), 512);
  assert.equal(evaluateSafeMathExpression('-2 ^ 2'), -4);
  assert.equal(evaluateSafeMathExpression('(-2) ^ 2'), 4);
  assert.equal(evaluateSafeMathExpression('2 ^ -2'), 0.25);
  assert.equal(evaluateSafeMathExpression('--5 + +3'), 8);
  assert.equal(evaluateSafeMathExpression('1.5e2 / 3'), 50);

  assert.equal(evaluateSafeMathExpression('pi'), Math.PI);
  assert.equal(evaluateSafeMathExpression('e'), Math.E);
  assert.equal(evaluateSafeMathExpression('sqrt(144) + abs(-6)'), 18);
  assert.equal(evaluateSafeMathExpression('round(3.6) + floor(3.9) + ceil(3.1)'), 11);
  assert.equal(evaluateSafeMathExpression('round(pi, 2)'), 3.14);
  assert.equal(evaluateSafeMathExpression('min(10, 3, 7) + max(-5, 2, 9)'), 12);
  assert.equal(evaluateSafeMathExpression('pow(3, 4)'), 81);
  assert.equal(evaluateSafeMathExpression('log(1000)'), 3);
  assert.equal(evaluateSafeMathExpression('log(8, 2)'), 3);
  assert.ok(Math.abs(evaluateSafeMathExpression('ln(e ^ 2)') - 2) < 1e-12);
  assert.ok(Math.abs(evaluateSafeMathExpression('sin(pi / 6)') - 0.5) < 1e-12);
  assert.ok(Math.abs(evaluateSafeMathExpression('cos(0)') - 1) < 1e-12);
  assert.ok(Math.abs(evaluateSafeMathExpression('tan(pi / 4)') - 1) < 1e-12);

  const res = executeCalculateTool(JSON.stringify({ expression: '0.1 + 0.2' }));
  assert.equal(res.ok, true);
  assert.equal(res.status, 'ok');
  if (res.ok) {
    assert.equal(res.formatted, '0.3');
    const parsed = JSON.parse(res.toolResultJson) as {
      status: string;
      result: number;
      formatted: string;
    };
    assert.equal(parsed.status, 'ok');
    assert.equal(parsed.formatted, '0.3');
    assert.ok(Math.abs(parsed.result - 0.3) < 1e-12);
  }
});

test('calculate math mode rejects invalid syntax, division/modulo by zero, domain errors, and injection', () => {
  const errorCases = [
    JSON.stringify({ expression: '10 / 0' }),
    JSON.stringify({ expression: '10 % 0' }),
    JSON.stringify({ expression: 'sqrt(-4)' }),
    JSON.stringify({ expression: 'log(0)' }),
    JSON.stringify({ expression: 'ln(-1)' }),
    JSON.stringify({ expression: 'log(10, 1)' }),
    JSON.stringify({ expression: 'process.exit(1)' }),
    JSON.stringify({ expression: 'globalThis' }),
    JSON.stringify({ expression: '((1 + 2)' }),
    JSON.stringify({ expression: '1 + * 2' }),
    JSON.stringify({ expression: 'min()' }),
    JSON.stringify({ expression: 'pow(2)' }),
    JSON.stringify({ expression: '10 ** 1000' }),
    JSON.stringify({ expression: '   ' }),
    '{bad json',
  ];

  for (const raw of errorCases) {
    const res = executeCalculateTool(raw);
    assert.equal(res.ok, false, `Expected error for input: ${raw}`);
    assert.equal(res.status, 'error');
    const parsed = JSON.parse(res.toolResultJson) as { status: string; error?: string };
    assert.equal(parsed.status, 'error');
    assert.ok(typeof parsed.error === 'string' && parsed.error.length > 0);
  }
});

test('calculate supports json_validate, regex_test, and date_diff modes', () => {
  // json_validate ok
  const validJson = executeCalculateTool(
    JSON.stringify({ mode: 'json_validate', input: '{"a":1,"b":[true,null]}' }),
  );
  assert.equal(validJson.ok, true);
  if (validJson.ok) {
    const parsed = JSON.parse(validJson.toolResultJson) as {
      status: string;
      result: { valid: boolean; type: string; keyCount: number };
      formatted: string;
    };
    assert.equal(parsed.status, 'ok');
    assert.equal(parsed.result.valid, true);
    assert.equal(parsed.result.type, 'object');
    assert.equal(parsed.result.keyCount, 2);
  }

  // json_validate error
  const invalidJson = executeCalculateTool(
    JSON.stringify({ mode: 'json_validate', input: '{"a": }' }),
  );
  assert.equal(invalidJson.ok, false);
  assert.equal(invalidJson.status, 'error');

  // regex_test with matches & zero-width guard
  const regexHit = executeCalculateTool(
    JSON.stringify({
      mode: 'regex_test',
      pattern: 'item-(\\d+)',
      flags: 'g',
      input: 'item-12 and item-345',
    }),
  );
  assert.equal(regexHit.ok, true);
  if (regexHit.ok) {
    const payload = regexHit.result as {
      matched: boolean;
      count: number;
      matches: Array<{ match: string; index: number; groups: string[] }>;
    };
    assert.equal(payload.matched, true);
    assert.equal(payload.count, 2);
    assert.deepEqual(payload.matches[0], { match: 'item-12', index: 0, groups: ['12'] });
    assert.deepEqual(payload.matches[1], { match: 'item-345', index: 12, groups: ['345'] });
  }

  // zero-width regex must not hang
  const zeroWidth = executeCalculateTool(
    JSON.stringify({ mode: 'regex_test', pattern: 'a*', flags: 'g', input: 'bb' }),
  );
  assert.equal(zeroWidth.ok, true);

  // invalid regex
  const badRegex = executeCalculateTool(
    JSON.stringify({ mode: 'regex_test', pattern: '[unclosed', input: 'abc' }),
  );
  assert.equal(badRegex.ok, false);

  // catastrophic backtracking regex patterns must be rejected before executing
  for (const unsafePattern of ['(a+)+', '(a|aa)+', '([a-z]+)*', '(a+){2,10}']) {
    const blocked = executeCalculateTool(
      JSON.stringify({
        mode: 'regex_test',
        pattern: unsafePattern,
        input: `${'a'.repeat(35)}!`,
      }),
    );
    assert.equal(blocked.ok, false, `Expected catastrophic pattern '${unsafePattern}' to be blocked`);
  }

  // safe grouped alternation regex still succeeds
  const safeGrouped = executeCalculateTool(
    JSON.stringify({
      mode: 'regex_test',
      pattern: '(foo|bar)+',
      input: 'foobar',
    }),
  );
  assert.equal(safeGrouped.ok, true);

  // date_diff valid
  const dateDiff = executeCalculateTool(
    JSON.stringify({
      mode: 'date_diff',
      start_date: '2026-01-01',
      end_date: '2026-01-06',
    }),
  );
  assert.equal(dateDiff.ok, true);
  if (dateDiff.ok) {
    const payload = dateDiff.result as { days: number; hours: number; direction: string };
    assert.equal(payload.days, 5);
    assert.equal(payload.hours, 120);
    assert.equal(payload.direction, 'future');
  }

  // invalid calendar rollover date rejected
  const badDate = executeCalculateTool(
    JSON.stringify({
      mode: 'date_diff',
      start_date: '2026-02-30',
      end_date: '2026-03-01',
    }),
  );
  assert.equal(badDate.ok, false);
});

// ---------------------------------------------------------------------------
// 2. edit_file tool
// ---------------------------------------------------------------------------

test('edit_file applies single and multi line-range edits bottom-to-top without shifting lines', () => {
  const existing = [
    makeFileArtifact({
      id: 'f1',
      filename: 'src/math.ts',
      content: 'line1\nline2\nline3\nline4\nline5\n',
    }),
  ];

  // Multi-edit: expand lines 2..2 to two lines AND replace line 4..5
  const multi = executeEditFileTool(
    JSON.stringify({
      filename: 'math.ts', // basename match
      edits: [
        { start_line: 2, end_line: 2, replacement: 'line2a\nline2b' },
        { start_line: 4, end_line: 5, replacement: 'line4_5' },
      ],
    }),
    existing,
  );

  assert.equal(multi.ok, true);
  if (multi.ok) {
    assert.equal(multi.artifact.id, 'f1');
    assert.equal(multi.artifact.filename, 'src/math.ts');
    assert.equal(multi.artifact.content, 'line1\nline2a\nline2b\nline3\nline4_5\n');
    assert.equal(multi.linesChanged, 4); // 2 added/changed at L2 + 2->1 at L4-5
    assert.ok(multi.previewDiff.includes('+ line2a'));
    assert.ok(multi.previewDiff.includes('- line4'));

    const parsed = JSON.parse(multi.toolResultJson) as {
      status: string;
      filename: string;
      linesChanged: number;
      totalLines: number;
      previewDiff: string;
      message: string;
    };
    assert.equal(parsed.status, 'ok');
    assert.equal(parsed.filename, 'src/math.ts');
    assert.match(parsed.message, /Do NOT paste the full file/i);
  }
});

test('edit_file supports exact old_text/new_text edits, case-insensitive lookup, and clear errors', () => {
  const existing = [
    makeFileArtifact({
      id: 'f1',
      filename: 'app.py',
      language: 'python',
      content: 'def greet():\n    return "hi"\n\ndef bye():\n    return "hi"\n',
    }),
  ];

  // Ambiguous old_text without replace_all -> error
  const ambiguous = executeEditFileTool(
    JSON.stringify({
      filename: 'APP.PY',
      old_text: 'return "hi"',
      new_text: 'return "hello"',
    }),
    existing,
  );
  assert.equal(ambiguous.ok, false);

  // Unique old_text with surrounding context -> ok
  const unique = executeEditFileTool(
    JSON.stringify({
      filename: 'APP.PY',
      old_text: 'def greet():\n    return "hi"',
      new_text: 'def greet(name: str):\n    return f"hello {name}"',
    }),
    existing,
  );
  assert.equal(unique.ok, true);
  if (unique.ok) {
    assert.ok(unique.artifact.content.includes('def greet(name: str):'));
    assert.ok(unique.artifact.content.includes('def bye():\n    return "hi"'));
  }

  // Missing file lists available filenames
  const missingFile = executeEditFileTool(
    JSON.stringify({
      filename: 'nope.py',
      old_text: 'a',
      new_text: 'b',
    }),
    existing,
  );
  assert.equal(missingFile.ok, false);
  if (!missingFile.ok) {
    assert.ok(missingFile.error.includes('app.py'));
  }

  // Overlapping line-range edits rejected
  const overlap = executeEditFileTool(
    JSON.stringify({
      filename: 'app.py',
      edits: [
        { start_line: 1, end_line: 3, replacement: 'x' },
        { start_line: 2, end_line: 4, replacement: 'y' },
      ],
    }),
    existing,
  );
  assert.equal(overlap.ok, false);

  // Tolerates null/empty schema-filler fields and start_line hints alongside old_text/new_text
  const fillerAndHint = executeEditFileTool(
    JSON.stringify({
      filename: 'app.py',
      edits: [
        {
          start_line: 1,
          end_line: 2,
          replacement: '',
          old_text: 'def greet():\n    return "hi"',
          new_text: 'def greet():\n    return "hey"',
          replace_all: null,
        },
      ],
    }),
    existing,
  );
  assert.equal(fillerAndHint.ok, true);
  if (fillerAndHint.ok) {
    assert.ok(fillerAndHint.artifact.content.includes('return "hey"'));
  }

  // Tolerates synonym replacement with old_text
  const synonymRes = executeEditFileTool(
    JSON.stringify({
      filename: 'app.py',
      edits: [
        { old_text: 'def bye():\n    return "hi"', replacement: 'def bye():\n    return "cya"' },
      ],
    }),
    existing,
  );
  assert.equal(synonymRes.ok, true);
  if (synonymRes.ok) {
    assert.ok(synonymRes.artifact.content.includes('return "cya"'));
  }
});

// ---------------------------------------------------------------------------
// 3. read_attached_chunk & buildAttachedFileIndex
// ---------------------------------------------------------------------------

test('buildAttachedFileIndex builds compact index with stats and capped outline entries', () => {
  const lines = [
    '# System Overview',
    'Intro text.',
    ...Array.from({ length: 20 }, (_, i) => `export function helper${i}(x: number) { return x; }`),
  ];
  const index = buildAttachedFileIndex('helpers.ts', lines.join('\n'));
  assert.ok(index.includes('helpers.ts'));
  assert.ok(index.includes('22 lines'));
  assert.ok(index.includes('bytes'));
  assert.ok(index.includes('L1: # System Overview'));
  assert.ok(index.includes('L3: export function helper0'));
  // Capped at 15 entries (helper0..helper13 plus heading = 15)
  assert.equal(index.includes('helper14'), false);
});

test('executeReadAttachedChunkTool paginates lines, caps at 120 lines, and handles single-file default', () => {
  const content250 = Array.from({ length: 250 }, (_, i) => `row ${i + 1}`).join('\n');
  const attached = [{ name: 'big_log.txt', content: content250 }];

  // Omit filename when only 1 attached; request 1..200 -> capped to 1..120
  const chunk1 = executeReadAttachedChunkTool(
    JSON.stringify({ start_line: 1, end_line: 200 }),
    attached,
  );
  assert.equal(chunk1.ok, true);
  if (chunk1.ok) {
    assert.equal(chunk1.filename, 'big_log.txt');
    assert.equal(chunk1.startLine, 1);
    assert.equal(chunk1.endLine, MAX_ATTACHED_CHUNK_LINES);
    assert.equal(chunk1.linesReturned, MAX_ATTACHED_CHUNK_LINES);
    assert.equal(chunk1.totalLines, 250);
    assert.equal(chunk1.hasMore, true);
    assert.equal(chunk1.capped, true);
    assert.ok(chunk1.content.startsWith('1: row 1\n'));
    assert.ok(chunk1.content.endsWith('120: row 120'));

    const parsed = JSON.parse(chunk1.toolResultJson) as {
      has_more: boolean;
      next_start_line: number;
    };
    assert.equal(parsed.has_more, true);
    assert.equal(parsed.next_start_line, 121);
  }

  // Final chunk -> hasMore: false
  const chunk3 = executeReadAttachedChunkTool(
    JSON.stringify({ start_line: 241, end_line: 260 }),
    attached,
  );
  assert.equal(chunk3.ok, true);
  if (chunk3.ok) {
    assert.equal(chunk3.endLine, 250);
    assert.equal(chunk3.linesReturned, 10);
    assert.equal(chunk3.hasMore, false);
  }

  // Multiple attached files without filename -> error listing names
  const multiError = executeReadAttachedChunkTool(JSON.stringify({ start_line: 1 }), [
    { name: 'a.txt', content: 'alpha' },
    { name: 'b.txt', content: 'beta' },
  ]);
  assert.equal(multiError.ok, false);
  if (!multiError.ok) {
    assert.ok(multiError.error.includes('a.txt'));
    assert.ok(multiError.error.includes('b.txt'));
  }

  // Explicit mismatching filename even with 1 attached file -> error
  const wrongName = executeReadAttachedChunkTool(
    JSON.stringify({ filename: 'missing.txt' }),
    attached,
  );
  assert.equal(wrongName.ok, false);
});

test('executeReadAttachedChunkTool can inspect generated session files before executeEditFileTool', () => {
  const generated = makeFileArtifact({
    id: 'file_2048',
    filename: '2048.html',
    title: '2048 Game',
    language: 'html',
    content: [
      '<!doctype html>',
      '<html>',
      '<body>',
      '  <script>',
      '    function spawnTile() { return 2; }',
      '  </script>',
      '</body>',
      '</html>',
    ].join('\n'),
  });

  const readableFiles = [
    { name: 'notes.txt', content: 'user note' },
    { name: generated.filename, content: generated.content },
  ];

  const chunk = executeReadAttachedChunkTool(
    JSON.stringify({ filename: '2048.html', start_line: 4, end_line: 6 }),
    readableFiles,
  );
  assert.equal(chunk.ok, true);
  if (chunk.ok) {
    assert.equal(chunk.filename, '2048.html');
    assert.ok(chunk.content.includes('5:     function spawnTile() { return 2; }'));
  }

  const editRes = executeEditFileTool(
    JSON.stringify({
      filename: '2048.html',
      edits: [
        {
          old_text: '    function spawnTile() { return 2; }',
          new_text: '    function spawnTile() { return Math.random() < 0.1 ? "powerup" : 2; }',
        },
      ],
    }),
    [generated],
  );
  assert.equal(editRes.ok, true);
  if (editRes.ok) {
    assert.ok(editRes.artifact.content.includes('"powerup"'));
  }
});

// ---------------------------------------------------------------------------
// 4. search_memory & save_memory_note
// ---------------------------------------------------------------------------

test('executeSearchMemoryTool uses BM25 retrieval, recalls cross-chat notes, excludes disabled/unapproved, and caps limit 1..8', () => {
  const notes: MemoryNote[] = [
    ...Array.from({ length: 12 }, (_, i) =>
      makeMemoryNote({
        id: `n_${i}`,
        title: `Topic ${i}`,
        content: `Shared architecture keyword lowcon_cache item ${i}`,
        updatedAt: 1_700_000_000_000 + i * 1000,
      }),
    ),
    makeMemoryNote({
      id: 'disabled_hit',
      title: 'Disabled Note',
      content: 'lowcon_cache disabled secret',
      isDisabled: true,
    }),
    makeMemoryNote({
      id: 'unapproved_summary',
      title: 'Unapproved Summary',
      content: 'lowcon_cache draft summary',
      isSummary: true,
      userApproved: false,
    }),
    makeMemoryNote({
      id: 'other_session',
      sessionId: 'sess_other',
      title: 'Other Session Note',
      content: 'Unique cross-chat codename zephyr_falcon saved in earlier chat',
    }),
  ];

  // Limit > 8 is capped to 8; disabled and unapproved summary notes are excluded
  const res = executeSearchMemoryTool(
    JSON.stringify({ query: 'lowcon_cache', limit: 50 }),
    notes,
    'sess_active',
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.count, 8);
    assert.equal(res.results.length, 8);
    const ids = new Set(res.results.map((r) => r.id));
    assert.equal(ids.has('disabled_hit'), false);
    assert.equal(ids.has('unapproved_summary'), false);
    for (const item of res.results) {
      assert.equal(typeof item.score, 'number');
      assert.ok(item.score > 0);
      assert.ok(typeof item.sourceReference === 'string');
    }
  }

  // Notes saved in an earlier session MUST be recallable when searching in a brand-new chat
  const crossChat = executeSearchMemoryTool(
    JSON.stringify({ query: 'zephyr_falcon' }),
    notes,
    'sess_brand_new',
  );
  assert.equal(crossChat.ok, true);
  if (crossChat.ok) {
    assert.equal(crossChat.count, 1);
    assert.equal(crossChat.results[0].id, 'other_session');
  }

  // End-to-end: save a memory via save_memory_note in Chat 1, then recall it via search_memory in Chat 2
  const savedInChat1 = executeSaveMemoryNoteTool(
    JSON.stringify({
      title: 'User Dog Name',
      content: "The user's dog is named Barnaby.",
    }),
    () => 'dog12345',
    'Chat 1',
    'sess_chat_1',
  );
  assert.equal(savedInChat1.ok, true);
  if (savedInChat1.ok) {
    const recalledInChat2 = executeSearchMemoryTool(
      JSON.stringify({ query: "Barnaby's" }),
      [savedInChat1.note],
      'sess_chat_2',
    );
    assert.equal(recalledInChat2.ok, true);
    if (recalledInChat2.ok) {
      assert.equal(recalledInChat2.count, 1);
      assert.equal(recalledInChat2.results[0].id, savedInChat1.note.id);
    }

    const pluralRecall = executeSearchMemoryTool(
      JSON.stringify({ query: 'dogs' }),
      [savedInChat1.note],
      'sess_chat_2',
    );
    assert.equal(pluralRecall.ok, true);
    if (pluralRecall.ok) {
      assert.equal(pluralRecall.count, 1);
      assert.equal(pluralRecall.results[0].id, savedInChat1.note.id);
    }
  }

  // Empty query without pinned_only -> error
  const emptyQuery = executeSearchMemoryTool(JSON.stringify({ query: '   ' }), notes);
  assert.equal(emptyQuery.ok, false);
});

test('executeSaveMemoryNoteTool validates inputs and builds MemoryNote cleanly', () => {
  const created = executeSaveMemoryNoteTool(
    JSON.stringify({
      title: 'Preferred Test Runner',
      content: 'Use node:test via tsx --test tests/*.test.ts',
      is_pinned: true,
    }),
    () => 'abcd1234-ef56',
    'Tier 1 Tooling',
    'sess_123',
    { nowMs: 1_700_000_123_000 },
  );

  assert.equal(created.ok, true);
  if (created.ok) {
    assert.equal(created.note.id, 'note_abcd1234');
    assert.equal(created.note.sessionId, 'sess_123');
    assert.equal(created.note.title, 'Preferred Test Runner');
    assert.equal(created.note.content, 'Use node:test via tsx --test tests/*.test.ts');
    assert.equal(created.note.isPinned, true);
    assert.equal(created.note.isSummary, false);
    assert.equal(created.note.isDisabled, false);
    assert.equal(created.note.userApproved, true);
    assert.ok(created.note.sourceReference.startsWith('Saved via AI tool'));
    assert.ok(created.note.sourceReference.includes('Tier 1 Tooling'));
    assert.equal(created.note.createdAt, 1_700_000_123_000);

    // Caller override of userApproved=false works
    const unapproved = executeSaveMemoryNoteTool(
      JSON.stringify({ title: 'Draft', content: 'Review first' }),
      () => '99998888',
      undefined,
      undefined,
      { userApproved: false },
    );
    assert.equal(unapproved.ok, true);
    if (unapproved.ok) {
      assert.equal(unapproved.note.userApproved, false);
      assert.equal(unapproved.note.sourceReference, 'Saved via AI tool');
    }
  }

  // Validation errors
  assert.equal(
    executeSaveMemoryNoteTool(JSON.stringify({ title: '', content: 'x' }), () => '1').ok,
    false,
  );
  assert.equal(
    executeSaveMemoryNoteTool(JSON.stringify({ title: 'x', content: '  ' }), () => '2').ok,
    false,
  );
  assert.equal(
    executeSaveMemoryNoteTool(
      JSON.stringify({ title: 'x', content: 'y', is_pinned: 'yes' }),
      () => '3',
    ).ok,
    false,
  );
});

test('calculate covers edge cases: deep nesting guard, regex non-match, negative/zero date_diff, json arrays', () => {
  const deepParens = `${'('.repeat(70)}1${')'.repeat(70)}`;
  const tooDeep = executeCalculateTool(JSON.stringify({ expression: deepParens }));
  assert.equal(tooDeep.ok, false);

  const noMatch = executeCalculateTool(
    JSON.stringify({ mode: 'regex_test', pattern: '\\d+', input: 'no digits here' }),
  );
  assert.equal(noMatch.ok, true);
  if (noMatch.ok) {
    assert.deepEqual(noMatch.result, {
      matched: false,
      count: 0,
      matches: [],
      truncated: false,
    });
  }

  const pastDiff = executeCalculateTool(
    JSON.stringify({
      mode: 'date_diff',
      start_date: '2026-05-10T12:00:00Z',
      end_date: '2026-05-10T06:00:00Z',
    }),
  );
  assert.equal(pastDiff.ok, true);
  if (pastDiff.ok) {
    const res = pastDiff.result as { hours: number; direction: string };
    assert.equal(res.hours, -6);
    assert.equal(res.direction, 'past');
  }

  const sameDiff = executeCalculateTool(
    JSON.stringify({
      mode: 'date_diff',
      start_date: '2026-05-10T00:00:00Z',
      end_date: '2026-05-10',
    }),
  );
  assert.equal(sameDiff.ok, true);
  if (sameDiff.ok) {
    const res = sameDiff.result as { milliseconds: number; direction: string };
    assert.equal(res.milliseconds, 0);
    assert.equal(res.direction, 'same');
  }

  const jsonArray = executeCalculateTool(
    JSON.stringify({ mode: 'json_validate', input: '[1, 2, 3]' }),
  );
  assert.equal(jsonArray.ok, true);
  if (jsonArray.ok) {
    const res = jsonArray.result as { valid: boolean; type: string; length: number };
    assert.equal(res.valid, true);
    assert.equal(res.type, 'array');
    assert.equal(res.length, 3);
  }
});

test('edit_file handles CRLF, replace_all, deletion, ambiguous basenames, and mixed-mode rejection', () => {
  const crlfFile = makeFileArtifact({
    id: 'crlf_1',
    filename: 'win.txt',
    content: 'alpha\r\nbeta\r\nalpha\r\n',
  });

  const replacedAll = executeEditFileTool(
    JSON.stringify({
      filename: 'win.txt',
      old_text: 'alpha',
      new_text: 'omega',
      replace_all: true,
    }),
    [crlfFile],
  );
  assert.equal(replacedAll.ok, true);
  if (replacedAll.ok) {
    assert.equal(replacedAll.artifact.content, 'omega\r\nbeta\r\nomega\r\n');
    assert.equal(replacedAll.linesChanged, 2);
  }

  // Delete lines with empty replacement
  const deleted = executeEditFileTool(
    JSON.stringify({
      filename: 'win.txt',
      start_line: 2,
      end_line: 3,
      replacement: '',
    }),
    [crlfFile],
  );
  assert.equal(deleted.ok, true);
  if (deleted.ok) {
    assert.equal(deleted.artifact.content, 'alpha\r\n');
  }

  // Single newline replacement inserts exactly 1 blank line (not 2)
  const singleBlank = executeEditFileTool(
    JSON.stringify({
      filename: 'win.txt',
      start_line: 2,
      end_line: 2,
      replacement: '\n',
    }),
    [crlfFile],
  );
  assert.equal(singleBlank.ok, true);
  if (singleBlank.ok) {
    assert.equal(singleBlank.artifact.content, 'alpha\r\n\r\nalpha\r\n');
  }

  // Ambiguous basename across distinct directories
  const ambiguousFiles = [
    makeFileArtifact({ id: 'a1', filename: 'src/index.ts', content: 'export const a = 1;' }),
    makeFileArtifact({ id: 'a2', filename: 'tests/index.ts', content: 'export const b = 2;' }),
  ];
  const ambiguousLookup = executeEditFileTool(
    JSON.stringify({ filename: 'index.ts', old_text: '1', new_text: '2' }),
    ambiguousFiles,
  );
  assert.equal(ambiguousLookup.ok, false);
  if (!ambiguousLookup.ok) {
    assert.ok(ambiguousLookup.error.includes('ambiguous'));
  }

  // Mixed line-range and exact-text edits rejected
  const mixed = executeEditFileTool(
    JSON.stringify({
      filename: 'win.txt',
      edits: [
        { start_line: 1, replacement: 'x' },
        { old_text: 'beta', new_text: 'gamma' },
      ],
    }),
    [crlfFile],
  );
  assert.equal(mixed.ok, false);
});

test('read_attached_chunk and search_memory handle empty files, bounds, and compact excerpt limits', () => {
  const emptyIndex = buildAttachedFileIndex('empty.txt', '');
  assert.ok(emptyIndex.includes('0 lines, 0 bytes'));

  const emptyRead = executeReadAttachedChunkTool(JSON.stringify({}), [
    { name: 'empty.txt', content: '' },
  ]);
  assert.equal(emptyRead.ok, true);
  if (emptyRead.ok) {
    assert.equal(emptyRead.totalLines, 0);
    assert.equal(emptyRead.linesReturned, 0);
    assert.equal(emptyRead.hasMore, false);
  }

  const outOfRange = executeReadAttachedChunkTool(JSON.stringify({ start_line: 5 }), [
    { name: 'short.txt', content: 'only one line' },
  ]);
  assert.equal(outOfRange.ok, false);

  const longNote = makeMemoryNote({
    id: 'long_pinned',
    title: 'Long Architecture Note',
    content: 'word '.repeat(200),
    isPinned: true,
  });
  const pinnedOnly = executeSearchMemoryTool(
    JSON.stringify({ query: '', pinned_only: true, limit: 0 }),
    [longNote],
  );
  assert.equal(pinnedOnly.ok, true);
  if (pinnedOnly.ok) {
    assert.equal(pinnedOnly.count, 1);
    assert.ok(pinnedOnly.results[0].content.length <= 320);
  }

  const longSaved = executeSaveMemoryNoteTool(
    JSON.stringify({ title: 'Oversized', content: 'x'.repeat(1200), is_pinned: true }),
    () => 'caps1234',
  );
  assert.equal(longSaved.ok, true);
  if (longSaved.ok) {
    assert.ok(longSaved.note.content.length <= 800);
  }
});

test('edit_file recovers malformed local-LLM JSON, parameter aliases, stringified edits, and omitted single filename', () => {
  const file = makeFileArtifact({
    id: 'f_alias',
    filename: 'server.py',
    language: 'python',
    content: 'def start():\n    port = 8000\n    return port\n',
  });

  // 1. Raw unescaped literal newlines inside JSON strings + trailing comma + markdown fence
  const rawMalformed = [
    '```json',
    '{',
    '  "file_path": "./server.py",',
    '  "old_string": "def start():',
    '    port = 8000",',
    '  "new_string": "def start():',
    '    port = 9000",',
    '}',
    '```',
  ].join('\n');
  const res1 = executeEditFileTool(rawMalformed, [file]);
  assert.equal(res1.ok, true, res1.ok ? '' : res1.error);
  if (res1.ok) {
    assert.ok(res1.artifact.content.includes('port = 9000'));
  }

  // 2. Stringified `edits` array + omitted filename with single file + stringified line numbers
  const res2 = executeEditFileTool(
    JSON.stringify({
      edits: JSON.stringify([{ line: '2', replacement: '    port = 3000' }]),
    }),
    [file],
  );
  assert.equal(res2.ok, true, res2.ok ? '' : res2.error);
  if (res2.ok) {
    assert.ok(res2.artifact.content.includes('port = 3000'));
  }

  // 3. Single edit object passed as `edits` with camelCase aliases
  const res3 = executeEditFileTool(
    JSON.stringify({
      file: 'server.py',
      edits: { oldText: 'port = 8000', newText: 'port = 4000' },
    }),
    [file],
  );
  assert.equal(res3.ok, true, res3.ok ? '' : res3.error);
  if (res3.ok) {
    assert.ok(res3.artifact.content.includes('port = 4000'));
  }

  // 4. Full-file content replacement fallback
  const res4 = executeEditFileTool(
    JSON.stringify({ filename: 'server.py', content: 'print("rewritten")\n' }),
    [file],
  );
  assert.equal(res4.ok, true, res4.ok ? '' : res4.error);
  if (res4.ok) {
    assert.equal(res4.artifact.content, 'print("rewritten")\n');
  }
});

test('edit_file strips accidental read_attached_chunk line prefixes, tolerates indentation/trailing-space drift, disambiguates with start_line, and returns closest-line hints on miss', () => {
  const file = makeFileArtifact({
    id: 'f_fuzzy',
    filename: 'game.js',
    language: 'javascript',
    content: [
      'function init() {',
      '    const speed = 1;  ',
      '    return speed;',
      '}',
      '',
      'function reset() {',
      '    const speed = 1;',
      '    return speed;',
      '}',
      '',
    ].join('\n'),
  });

  // 1. Model copied "6: " / "7: " / "8: " line numbers straight from read_attached_chunk
  const prefixed = executeEditFileTool(
    JSON.stringify({
      filename: 'game.js',
      old_text: '6: function reset() {\n7:     const speed = 1;\n8:     return speed;',
      new_text: '6: function reset() {\n7:     const speed = 5;\n8:     return speed;',
    }),
    [file],
  );
  assert.equal(prefixed.ok, true, prefixed.ok ? '' : prefixed.error);
  if (prefixed.ok) {
    assert.equal(prefixed.artifact.content.includes('7: '), false);
    assert.ok(prefixed.artifact.content.includes('function reset() {\n    const speed = 5;'));
  }

  // 2. Line-range replacement with copied "2: " prefix gets cleaned automatically
  const prefixedLineRange = executeEditFileTool(
    JSON.stringify({
      filename: 'game.js',
      start_line: 2,
      end_line: 2,
      replacement: '2:     const speed = 9;',
    }),
    [file],
  );
  assert.equal(prefixedLineRange.ok, true, prefixedLineRange.ok ? '' : prefixedLineRange.error);
  if (prefixedLineRange.ok) {
    assert.equal(prefixedLineRange.artifact.content.includes('2: '), false);
    assert.ok(prefixedLineRange.artifact.content.includes('    const speed = 9;'));
  }

  // 3. Indentation drift (2 spaces instead of 4) matches uniquely & preserves 4-space base indent
  const indentDrift = executeEditFileTool(
    JSON.stringify({
      filename: 'game.js',
      old_text: 'function init() {\n  const speed = 1;\n  return speed;\n}',
      new_text: 'function init() {\n  const speed = 10;\n  return speed;\n}',
    }),
    [file],
  );
  assert.equal(indentDrift.ok, true, indentDrift.ok ? '' : indentDrift.error);
  if (indentDrift.ok) {
    assert.ok(indentDrift.artifact.content.includes('const speed = 10;'));
  }

  // 4. Duplicate old_text disambiguated by start_line hint
  const disambiguated = executeEditFileTool(
    JSON.stringify({
      filename: 'game.js',
      start_line: 7,
      old_text: '    return speed;',
      new_text: '    return speed * 2;',
    }),
    [file],
  );
  assert.equal(disambiguated.ok, true, disambiguated.ok ? '' : disambiguated.error);
  if (disambiguated.ok) {
    assert.ok(disambiguated.artifact.content.includes('function init() {\n    const speed = 1;  \n    return speed;'));
    assert.ok(disambiguated.artifact.content.includes('function reset() {\n    const speed = 1;\n    return speed * 2;'));
  }

  // 5. Append at EOF (start_line === total + 1) and unified diff patch support
  const appended = executeEditFileTool(
    JSON.stringify({
      filename: 'game.js',
      start_line: 10,
      end_line: 10,
      replacement: 'export { init, reset };',
    }),
    [file],
  );
  assert.equal(appended.ok, true, appended.ok ? '' : appended.error);
  if (appended.ok) {
    assert.ok(appended.artifact.content.includes('export { init, reset };'));
  }

  const patched = executeEditFileTool(
    JSON.stringify({
      filename: 'game.js',
      patch: '@@ -6,3 +6,3 @@\n function reset() {\n-    const speed = 1;\n+    const speed = 42;\n     return speed;',
    }),
    [file],
  );
  assert.equal(patched.ok, true, patched.ok ? '' : patched.error);
  if (patched.ok) {
    assert.ok(patched.artifact.content.includes('const speed = 42;'));
  }

  // 6. Miss returns closest matching lines to help the LLM self-correct on Round 2
  const miss = executeEditFileTool(
    JSON.stringify({
      filename: 'game.js',
      old_text: 'function reset() {\n    const speed = 999;\n}',
      new_text: 'function reset() {}',
    }),
    [file],
  );
  assert.equal(miss.ok, false);
  if (!miss.ok) {
    assert.ok(miss.error.includes('Closest lines in file'));
    assert.ok(miss.error.includes('function reset()'));
  }

  // 7. Handles schema-filler start_line: 0 / end_line: 0 alongside content or patch inside edits[]
  const contentInEdits = executeEditFileTool(
    JSON.stringify({
      filename: 'game.js',
      edits: [{ start_line: 0, end_line: 0, old_text: '', content: 'const full = true;' }],
    }),
    [file],
  );
  assert.equal(contentInEdits.ok, true, contentInEdits.ok ? '' : contentInEdits.error);
  if (contentInEdits.ok) {
    assert.equal(contentInEdits.artifact.content, 'const full = true;');
  }

  // 8. Empty old_text with new_text and 0-placeholder line fields gives actionable old_text error (not start_line error)
  const emptyOldText = executeEditFileTool(
    JSON.stringify({
      filename: 'game.js',
      edits: [{ start_line: 0, end_line: 0, old_text: '', new_text: 'const x = 1;' }],
    }),
    [file],
  );
  assert.equal(emptyOldText.ok, false);
  if (!emptyOldText.ok) {
    assert.ok(emptyOldText.error.includes('"old_text" cannot be empty'));
  }

  // 9. Replacement-only edit: full-file replacement succeeds, partial snippet explains missing start_line/old_text safely
  const fullFileReplacementOnly = executeEditFileTool(
    JSON.stringify({
      filename: 'game.js',
      edits: [
        {
          replacement:
            'function init() {\n    const speed = 1;\n    return speed;\n}\n\nfunction reset() {\n    const speed = 5;\n    return speed;\n}\n',
        },
      ],
    }),
    [file],
  );
  assert.equal(
    fullFileReplacementOnly.ok,
    true,
    fullFileReplacementOnly.ok ? '' : fullFileReplacementOnly.error,
  );
  if (fullFileReplacementOnly.ok) {
    assert.ok(fullFileReplacementOnly.artifact.content.includes('const speed = 5;'));
  }

  const partialReplacementOnly = executeEditFileTool(
    JSON.stringify({
      filename: 'game.js',
      edits: [{ replacement: 'const speed = 99;' }],
    }),
    [file],
  );
  assert.equal(partialReplacementOnly.ok, false);
  if (!partialReplacementOnly.ok) {
    assert.ok(partialReplacementOnly.error.includes('passed "replacement" without "start_line" or "old_text"'));
  }
});

test('edit_file supports pure rename, atomic edit + rename, case-only rename, and collision guards', () => {
  const draft = makeFileArtifact({
    id: 'art_draft',
    filename: 'draft_notes.txt',
    title: 'Draft notes',
    language: 'text',
    content: '# Overview\nconst count = 1;\n',
  });
  const other = makeFileArtifact({
    id: 'art_other',
    filename: 'existing.md',
    title: 'Existing',
    language: 'markdown',
    content: '# Existing\n',
  });

  // 1. Pure rename without content edits updates filename, title, language, and metadata
  const pureRename = executeEditFileTool(
    JSON.stringify({
      filename: 'draft_notes.txt',
      new_filename: 'final_report.md',
    }),
    [draft, other],
  );
  assert.equal(pureRename.ok, true, pureRename.ok ? '' : pureRename.error);
  if (pureRename.ok) {
    assert.equal(pureRename.renamedFrom, 'draft_notes.txt');
    assert.equal(pureRename.linesChanged, 0);
    assert.equal(pureRename.artifact.filename, 'final_report.md');
    assert.equal(pureRename.artifact.title, 'Final report');
    assert.equal(pureRename.artifact.language, 'markdown');
    assert.equal(pureRename.artifact.content, draft.content);
    const json = JSON.parse(pureRename.toolResultJson) as Record<string, unknown>;
    assert.equal(json.renamed_from, 'draft_notes.txt');
    assert.equal(json.filename, 'final_report.md');
  }

  // 2. Simultaneous edit + rename via alias (`rename_to`)
  const editAndRename = executeEditFileTool(
    JSON.stringify({
      filename: 'draft_notes.txt',
      rename_to: 'counter.ts',
      old_text: 'const count = 1;',
      new_text: 'const count: number = 2;',
    }),
    [draft, other],
  );
  assert.equal(editAndRename.ok, true, editAndRename.ok ? '' : editAndRename.error);
  if (editAndRename.ok) {
    assert.equal(editAndRename.renamedFrom, 'draft_notes.txt');
    assert.equal(editAndRename.linesChanged, 1);
    assert.equal(editAndRename.artifact.filename, 'counter.ts');
    assert.equal(editAndRename.artifact.language, 'typescript');
    assert.ok(editAndRename.artifact.content.includes('const count: number = 2;'));
  }

  // 3. Case-only rename succeeds on the same file
  const caseOnly = executeEditFileTool(
    JSON.stringify({
      filename: 'existing.md',
      newFilename: 'Existing.md',
    }),
    [draft, other],
  );
  assert.equal(caseOnly.ok, true, caseOnly.ok ? '' : caseOnly.error);
  if (caseOnly.ok) {
    assert.equal(caseOnly.renamedFrom, 'existing.md');
    assert.equal(caseOnly.artifact.filename, 'Existing.md');
  }

  // 4. Collision with another existing file is rejected clearly (case-insensitive)
  const collision = executeEditFileTool(
    JSON.stringify({
      filename: 'draft_notes.txt',
      new_filename: 'EXISTING.MD',
    }),
    [draft, other],
  );
  assert.equal(collision.ok, false);
  if (!collision.ok) {
    assert.ok(collision.error.includes('already exists'));
  }

  // 5. Empty new_filename is rejected clearly
  const emptyRename = executeEditFileTool(
    JSON.stringify({
      filename: 'draft_notes.txt',
      new_filename: '   ',
    }),
    [draft],
  );
  assert.equal(emptyRename.ok, false);
  if (!emptyRename.ok) {
    assert.ok(emptyRename.error.includes('"new_filename" must be a non-empty'));
  }
});

test('executeSaveMemoryNoteTool deduplicates repeated and near-duplicate saves across calls', () => {
  const existing: MemoryNote[] = [];

  // 1. First save creates note
  const first = executeSaveMemoryNoteTool(
    JSON.stringify({
      title: 'Dark mode preference',
      content: 'The user prefers dark mode for all editors and terminals.',
      is_pinned: false,
    }),
    () => '11112222',
    'Prefs',
    'sess_1',
    { nowMs: 1000, existingNotes: existing },
  );
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.action, 'created');
  assert.equal(first.deduplicated, false);
  existing.unshift(first.note);

  // 2. Identical save (even with different title/punctuation) is skipped
  const second = executeSaveMemoryNoteTool(
    JSON.stringify({
      title: 'Editor Theme',
      content: 'the user prefers dark mode for all editors and terminals',
      is_pinned: false,
    }),
    () => '33334444',
    'Prefs',
    'sess_1',
    { nowMs: 2000, existingNotes: existing },
  );
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.action, 'already_exists');
  assert.equal(second.deduplicated, true);
  assert.equal(second.note.id, first.note.id);
  assert.equal(existing.length, 1);

  // 3. Near-duplicate rephrasing is also skipped
  const third = executeSaveMemoryNoteTool(
    JSON.stringify({
      title: 'User Theme',
      content: 'User prefers dark mode for all editors and terminals',
      is_pinned: false,
    }),
    () => '55556666',
    'Prefs',
    'sess_1',
    { nowMs: 3000, existingNotes: existing },
  );
  assert.equal(third.ok, true);
  if (!third.ok) return;
  assert.equal(third.action, 'already_exists');
  assert.equal(third.deduplicated, true);
  assert.equal(third.note.id, first.note.id);

  // 4. Pinning an existing unpinned duplicate promotes it in place instead of creating a copy
  const promoted = executeSaveMemoryNoteTool(
    JSON.stringify({
      title: 'Dark mode preference',
      content: 'The user prefers dark mode for all editors and terminals.',
      is_pinned: true,
    }),
    () => '77778888',
    'Prefs',
    'sess_1',
    { nowMs: 4000, existingNotes: existing },
  );
  assert.equal(promoted.ok, true);
  if (!promoted.ok) return;
  assert.equal(promoted.action, 'updated');
  assert.equal(promoted.deduplicated, true);
  assert.equal(promoted.note.id, first.note.id);
  assert.equal(promoted.note.isPinned, true);

  // 5. Distinct memory fact is NOT merged
  const distinct = executeSaveMemoryNoteTool(
    JSON.stringify({
      title: 'Database Engine',
      content: 'Use PostgreSQL 16 for production persistence.',
    }),
    () => '99990000',
    'Prefs',
    'sess_1',
    { nowMs: 5000, existingNotes: existing },
  );
  assert.equal(distinct.ok, true);
  if (!distinct.ok) return;
  assert.equal(distinct.action, 'created');
  assert.equal(distinct.deduplicated, false);
});

test('calculate supports log variants, Math.* prefixes, scientific functions, implicit mult, and LLM argument aliases', () => {
  // Log variants
  assert.equal(evaluateSafeMathExpression('log10(1000)'), 3);
  assert.equal(evaluateSafeMathExpression('log_10(100)'), 2);
  assert.equal(evaluateSafeMathExpression('lg(10000)'), 4);
  assert.equal(evaluateSafeMathExpression('log2(64)'), 6);
  assert.equal(evaluateSafeMathExpression('log_2(32)'), 5);
  assert.equal(evaluateSafeMathExpression('lb(16)'), 4);
  assert.equal(evaluateSafeMathExpression('logb(27, 3)'), 3);
  assert.ok(Math.abs(evaluateSafeMathExpression('Math.log(Math.E)') - 1) < 1e-12);
  assert.equal(evaluateSafeMathExpression('Math.log10(1000)'), 3);
  assert.equal(evaluateSafeMathExpression('math.log2(8)'), 3);
  assert.equal(evaluateSafeMathExpression('np.log2(16)'), 4);
  assert.equal(evaluateSafeMathExpression('log 1000'), 3);
  assert.equal(evaluateSafeMathExpression('log2 8'), 3);

  // Wider scientific math, factorial, implicit multiplication, unicode operators
  assert.equal(evaluateSafeMathExpression('5!'), 120);
  assert.equal(evaluateSafeMathExpression('0! + factorial(4)'), 25);
  assert.equal(evaluateSafeMathExpression('2(3 + 4)'), 14);
  assert.equal(evaluateSafeMathExpression('(2 + 3)(4 + 5)'), 45);
  assert.equal(evaluateSafeMathExpression('3sqrt(16)'), 12);
  assert.ok(Math.abs(evaluateSafeMathExpression('2pi') - 2 * Math.PI) < 1e-12);
  assert.equal(evaluateSafeMathExpression('10 × 3 ÷ 2 − 5'), 10);
  assert.equal(evaluateSafeMathExpression('√25 + cbrt(27) + root(16, 4)'), 10);
  assert.equal(evaluateSafeMathExpression('hypot(3, 4)'), 5);
  assert.ok(Math.abs(evaluateSafeMathExpression('exp(0) + deg(pi) - rad(180)') - (1 + 180 - Math.PI)) < 1e-12);
  assert.equal(evaluateSafeMathExpression('sum(2, 4, 6) + avg(10, 20) + median(1, 9, 3)'), 30);
  assert.equal(evaluateSafeMathExpression('comb(5, 2) + perm(4, 2)'), 22);
  assert.equal(evaluateSafeMathExpression('gcd(24, 36) + lcm(4, 6)'), 24);
  assert.equal(evaluateSafeMathExpression('clamp(15, 0, 10) + mod(-1, 5)'), 14);

  // LLM parameter & mode aliases for log
  const inputAlias = executeCalculateTool(JSON.stringify({ mode: 'math', input: 'log10(1000)' }));
  assert.equal(inputAlias.ok, true);
  if (inputAlias.ok) assert.equal(inputAlias.result, 3);

  const formulaAlias = executeCalculateTool(JSON.stringify({ formula: 'log2(8) + 1' }));
  assert.equal(formulaAlias.ok, true);
  if (formulaAlias.ok) assert.equal(formulaAlias.result, 4);

  const logModeDefault = executeCalculateTool(JSON.stringify({ mode: 'log', value: 100 }));
  assert.equal(logModeDefault.ok, true);
  if (logModeDefault.ok) assert.equal(logModeDefault.result, 2);

  const logModeBase = executeCalculateTool(JSON.stringify({ mode: 'log', x: 8, base: 2 }));
  assert.equal(logModeBase.ok, true);
  if (logModeBase.ok) assert.equal(logModeBase.result, 3);

  const log2Mode = executeCalculateTool(JSON.stringify({ mode: 'log2', input: '32' }));
  assert.equal(log2Mode.ok, true);
  if (log2Mode.ok) assert.equal(log2Mode.result, 5);

  const opLog = executeCalculateTool(JSON.stringify({ operation: 'log', number: 1000 }));
  assert.equal(opLog.ok, true);
  if (opLog.ok) assert.equal(opLog.result, 3);
});

test('calculate supports stats, unit_convert, and base_convert modes', () => {
  const stats = executeCalculateTool(
    JSON.stringify({ mode: 'stats', values: [10, 20, 30, 40] }),
  );
  assert.equal(stats.ok, true);
  if (stats.ok) {
    const r = stats.result as { count: number; sum: number; mean: number; median: number; min: number; max: number };
    assert.equal(r.count, 4);
    assert.equal(r.sum, 100);
    assert.equal(r.mean, 25);
    assert.equal(r.median, 25);
    assert.equal(r.min, 10);
    assert.equal(r.max, 40);
  }

  const temp = executeCalculateTool(
    JSON.stringify({ mode: 'unit_convert', value: 212, from: 'F', to: 'C' }),
  );
  assert.equal(temp.ok, true);
  if (temp.ok) {
    const r = temp.result as { value: number; to: string };
    assert.equal(r.value, 100);
    assert.equal(r.to, 'C');
  }

  const dataConv = executeCalculateTool(
    JSON.stringify({ mode: 'unit_convert', expression: '2 GiB to MiB' }),
  );
  assert.equal(dataConv.ok, true);
  if (dataConv.ok) {
    const r = dataConv.result as { value: number };
    assert.equal(r.value, 2048);
  }

  const baseConv = executeCalculateTool(
    JSON.stringify({ mode: 'base_convert', value: '255', from_base: 10, to_base: 16 }),
  );
  assert.equal(baseConv.ok, true);
  if (baseConv.ok) {
    const r = baseConv.result as { decimal: number; hex: string; binary: string };
    assert.equal(r.decimal, 255);
    assert.equal(r.hex, '0xFF');
    assert.equal(r.binary, '0b11111111');
  }
});

test('update_memory_note, delete_memory_note, and list_workspace_files execute cleanly and respect budget gates', () => {
  const notes: MemoryNote[] = [
    {
      id: 'note_1',
      title: 'Indent style',
      content: 'Use 2 spaces in TypeScript.',
      sourceReference: 'user',
      sourceMessageIds: [],
      isPinned: false,
      isSummary: false,
      isDisabled: false,
      userApproved: true,
      createdAt: 1000,
      updatedAt: 1000,
    },
    {
      id: 'note_dup_a',
      title: 'Deploy target',
      content: 'Use staging cluster A',
      sourceReference: 'user',
      sourceMessageIds: [],
      isPinned: false,
      isSummary: false,
      isDisabled: false,
      userApproved: true,
      createdAt: 1000,
      updatedAt: 1000,
    },
    {
      id: 'note_dup_b',
      title: 'Deploy target',
      content: 'Use staging cluster B',
      sourceReference: 'user',
      sourceMessageIds: [],
      isPinned: false,
      isSummary: false,
      isDisabled: false,
      userApproved: true,
      createdAt: 1000,
      updatedAt: 1000,
    },
  ];

  // Update by match_title and pin
  const updRes = executeUpdateMemoryNoteTool(
    JSON.stringify({ match_title: 'indent style', content: 'Use 4 spaces in Python.', is_pinned: true }),
    notes,
    { nowMs: 2500 },
  );
  assert.equal(updRes.ok, true);
  if (updRes.ok) {
    assert.equal(updRes.note.id, 'note_1');
    assert.equal(updRes.note.content, 'Use 4 spaces in Python.');
    assert.equal(updRes.note.isPinned, true);
    assert.equal(updRes.note.updatedAt, 2500);
  }

  // Ambiguous title rejects cleanly with IDs
  const ambigRes = executeDeleteMemoryNoteTool(
    JSON.stringify({ match_title: 'Deploy target' }),
    notes,
  );
  assert.equal(ambigRes.ok, false);
  if (!ambigRes.ok) {
    assert.match(ambigRes.error, /note_dup_a/);
    assert.match(ambigRes.error, /note_dup_b/);
  }

  // Explicit id delete succeeds
  const delRes = executeDeleteMemoryNoteTool(JSON.stringify({ id: 'note_dup_a' }), notes);
  assert.equal(delRes.ok, true);
  if (delRes.ok) {
    assert.equal(delRes.deleted.id, 'note_dup_a');
  }

  // list_workspace_files filters and returns Files-tab metadata
  const wsFiles: WorkspaceFile[] = [
    {
      id: 'wf_1',
      filename: 'rules.md',
      title: 'Team Rules',
      language: 'markdown',
      content: '# Rules\n1. Test everything\n',
      sizeBytes: 30,
      createdAt: 1000,
      updatedAt: 2000,
      lockedByUser: true,
      source: 'user',
    },
    {
      id: 'wf_2',
      filename: 'schema.sql',
      title: 'DB Schema',
      language: 'sql',
      content: 'CREATE TABLE users (id INT);\n',
      sizeBytes: 29,
      createdAt: 1000,
      updatedAt: 1500,
      lockedByUser: false,
      source: 'ai',
    },
  ];
  const allList = executeListWorkspaceFilesTool('{}', wsFiles);
  assert.equal(allList.ok, true);
  if (allList.ok) {
    assert.equal(allList.count, 2);
    assert.equal(allList.files[0].filename, 'rules.md');
    assert.equal(allList.files[0].lockedByUser, true);
  }
  const filteredList = executeListWorkspaceFilesTool(JSON.stringify({ query: 'sql' }), wsFiles);
  assert.equal(filteredList.ok, true);
  if (filteredList.ok) {
    assert.equal(filteredList.count, 1);
    assert.equal(filteredList.files[0].filename, 'schema.sql');
  }

  // Budget gates: kept out of 8K scoped Agent & 4K workspace baseline, enabled at 8K+ Chat / 16K+ Agent
  const tools8kChat = selectToolsForPromptBudget(8192, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    hasWorkspaceFiles: true,
    memoryRetrievalEnabled: true,
  });
  assert.equal(tools8kChat.some((t) => t.function.name === UPDATE_MEMORY_TOOL_NAME), true);
  assert.equal(tools8kChat.some((t) => t.function.name === DELETE_MEMORY_TOOL_NAME), true);
  assert.equal(tools8kChat.some((t) => t.function.name === LIST_WORKSPACE_FILES_TOOL_NAME), true);

  const tools16kScoped = selectToolsForPromptBudget(16384, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    hasScopedProjectFolder: true,
    sessionKind: 'agent',
    memoryRetrievalEnabled: true,
  });
  assert.equal(tools16kScoped.some((t) => t.function.name === UPDATE_MEMORY_TOOL_NAME), true);
  assert.equal(tools16kScoped.some((t) => t.function.name === DELETE_MEMORY_TOOL_NAME), true);
});

test('executeSearchAttachedFileTool searches large attached/session files by keyword and regex with context lines', () => {
  const bigLines = Array.from({ length: 1200 }, (_, i) => {
    if (i === 741) return 'const AUTH_TOKEN_TTL_SECONDS = 3600; // critical expiry';
    if (i === 999) return 'function refreshAuthToken(userId: string) { return AUTH_TOKEN_TTL_SECONDS; }';
    return `// filler log line ${i + 1}`;
  });
  const files = [
    { name: 'auth_config.ts', content: bigLines.join('\n') },
    { name: 'notes.md', content: 'Project checklist\nVerify AuthToken flow in auth_config.ts\nDone' },
  ];

  // Index instructs model about search_attached_file
  const idx = buildAttachedFileIndex('auth_config.ts', files[0].content);
  assert.ok(idx.includes(SEARCH_ATTACHED_FILE_TOOL_NAME));

  // Case-insensitive keyword search inside a specific 1200-line file with context lines
  const res1 = executeSearchAttachedFileTool(
    JSON.stringify({ filename: 'auth_config.ts', query: 'auth_token_ttl_seconds', context_lines: 1 }),
    files,
  );
  assert.equal(res1.ok, true);
  if (res1.ok) {
    assert.equal(res1.filesSearched, 1);
    assert.equal(res1.totalMatches, 2);
    assert.equal(res1.matches[0].line, 742);
    assert.ok(res1.matches[0].text.includes('AUTH_TOKEN_TTL_SECONDS = 3600'));
    assert.equal(res1.matches[0].contextBefore?.[0]?.line, 741);
    assert.equal(res1.matches[0].contextAfter?.[0]?.line, 743);
    assert.equal(res1.matches[1].line, 1000);
  }

  // Case-sensitive search respects casing
  const resCase = executeSearchAttachedFileTool(
    JSON.stringify({ filename: 'auth_config.ts', query: 'auth_token_ttl_seconds', case_sensitive: true }),
    files,
  );
  assert.equal(resCase.ok, true);
  if (resCase.ok) {
    assert.equal(resCase.totalMatches, 0);
  }

  // Omitting filename searches across all attached/session files; supports regex + alias keys
  const resRegexAll = executeSearchAttachedFileTool(
    JSON.stringify({ keyword: 'refreshAuthToken|AuthToken', regex: true, context_lines: 0 }),
    files,
  );
  assert.equal(resRegexAll.ok, true);
  if (resRegexAll.ok) {
    assert.equal(resRegexAll.filesSearched, 2);
    assert.equal(resRegexAll.totalMatches, 2);
    assert.equal(resRegexAll.matches[0].filename, 'auth_config.ts');
    assert.equal(resRegexAll.matches[1].filename, 'notes.md');
  }

  // Invalid regex & empty query return clean errors
  const badRegex = executeSearchAttachedFileTool(
    JSON.stringify({ query: '[unclosed(', regex: true }),
    files,
  );
  assert.equal(badRegex.ok, false);

  const emptyQ = executeSearchAttachedFileTool(JSON.stringify({ query: '   ' }), files);
  assert.equal(emptyQ.ok, false);

  // Tool budget selectors expose search_attached_file when readable files exist
  assert.ok(
    selectToolsForPromptBudget(2048, { hasAttachments: true, hasGeneratedFiles: false }).some(
      (t) => t.function.name === SEARCH_ATTACHED_FILE_TOOL_NAME,
    ),
  );
  assert.ok(
    selectToolsForPromptBudget(4096, { hasAttachments: true, hasGeneratedFiles: false }).some(
      (t) => t.function.name === SEARCH_ATTACHED_FILE_TOOL_NAME,
    ),
  );
  assert.ok(
    selectToolsForPromptBudget(4096, {
      hasAttachments: true,
      hasGeneratedFiles: false,
      sessionKind: 'agent',
      hasScopedProjectFolder: true,
    }).some((t) => t.function.name === SEARCH_ATTACHED_FILE_TOOL_NAME),
  );
});

test('edit_file accepts new_text + replace_all=true and omitted old_text for full-file replacement without failing', () => {
  const existing = makeFileArtifact({
    id: 'py_1',
    filename: 'complexity_analyzer.py',
    language: 'python',
    content: [
      'import ast',
      '',
      'def analyze_code_complexity(code):',
      '    tree = ast.parse(code)',
      '    def count_loops(node, depth=0):',
      '        if isinstance(node, (ast.For, ast.While)):',
      '            return 1 + sum(count_loops(c, depth + 1) for c in ast.iter_child_nodes(node))',
      '        return 0',
      '    return f"O(n^{count_loops(tree)})"',
    ].join('\n'),
  });

  const refactored = [
    'import ast',
    '',
    'def analyze_code_complexity(code):',
    '    tree = ast.parse(code)',
    '    def get_max_depth(node, depth=0):',
    '        best = depth',
    '        for child in ast.iter_child_nodes(node):',
    '            if isinstance(child, (ast.For, ast.While)):',
    '                best = max(best, get_max_depth(child, depth + 1))',
    '            else:',
    '                best = max(best, get_max_depth(child, depth))',
    '        return best',
    '    d = get_max_depth(tree)',
    '    if d == 0:',
    '        return "O(1)"',
    '    return "O(n)" if d == 1 else f"O(n^{d})"',
  ].join('\n');

  // Reproduces Gemma 4 call: { filename, new_text: "<full file>", replace_all: true }
  const viaReplaceAllNewText = executeEditFileTool(
    JSON.stringify({
      filename: 'complexity_analyzer.py',
      new_text: refactored,
      replace_all: true,
    }),
    [existing],
  );
  assert.equal(
    viaReplaceAllNewText.ok,
    true,
    viaReplaceAllNewText.ok ? '' : viaReplaceAllNewText.error,
  );
  if (viaReplaceAllNewText.ok) {
    assert.ok(viaReplaceAllNewText.artifact.content.includes('get_max_depth'));
  }

  // Omitted old_text with full-file new_text also succeeds
  const viaOmittedOldText = executeEditFileTool(
    JSON.stringify({
      filename: 'complexity_analyzer.py',
      new_text: refactored,
    }),
    [existing],
  );
  assert.equal(viaOmittedOldText.ok, true, viaOmittedOldText.ok ? '' : viaOmittedOldText.error);

  // Partial 1-line snippet without old_text is still rejected safely (prevents accidental file wipe)
  const partialSnippet = executeEditFileTool(
    JSON.stringify({
      filename: 'complexity_analyzer.py',
      new_text: 'return "O(1)"',
    }),
    [existing],
  );
  assert.equal(partialSnippet.ok, false);
});
