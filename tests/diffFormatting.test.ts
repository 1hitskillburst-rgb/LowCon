import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { computeUnifiedFileDiff } from '../src/core/offlineDataTools';
import { executeEditFileTool } from '../src/core/tier1Tools';
import {
  parseUnifiedDiffDisplayRows,
  upsertMessageFileChange,
} from '../src/core/agentActions';
import type { GeneratedFileArtifact, MessageFileChange } from '../src/core/types';

const require = createRequire(import.meta.url);
const { computeSimpleUnifiedDiff } = require('../desktop/projectTools.cjs') as {
  computeSimpleUnifiedDiff: (
    relPath: string,
    beforeText: string,
    afterText: string,
    maxPreviewLines?: number,
  ) => {
    linesAdded: number;
    linesRemoved: number;
    diffPreview: string;
    truncated: boolean;
  };
};

/**
 * Asserts that no contiguous change block switches from '+' back to '-' without
 * an intervening context/hunk line (no red-green-red-green interleaving).
 */
function assertNoInterleavedAddDel(diffText: string): void {
  const lines = diffText.split('\n');
  let sawAddInRun = false;
  for (const line of lines) {
    if (line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('@@')) {
      sawAddInRun = false;
      continue;
    }
    if (line.startsWith('+')) {
      sawAddInRun = true;
    } else if (line.startsWith('-')) {
      assert.equal(
        sawAddInRun,
        false,
        `Found '-' line after '+' line in the same contiguous edit block:\n${diffText}`,
      );
    } else {
      sawAddInRun = false;
    }
  }
}

test('computeUnifiedFileDiff groups multi-line replacement as red chunk then green chunk', () => {
  const before = [
    'const header = "v1";',
    'function greet(name: string) {',
    '  const msg = "Hi " + name;',
    '  console.log(msg);',
    '  return msg;',
    '}',
    'export { greet };',
  ].join('\n');

  const after = [
    'const header = "v1";',
    'function greet(name: string) {',
    '  const clean = name.trim();',
    '  const greeting = `Hello, ${clean}!`;',
    '  console.info(greeting);',
    '  return greeting;',
    '}',
    'export { greet };',
  ].join('\n');

  const result = computeUnifiedFileDiff('greet.ts', before, 'greet.ts', after);
  assert.equal(result.identical, false);
  assert.equal(result.removedLines, 3);
  assert.equal(result.addedLines, 4);
  assert.equal(result.hunkCount, 1);
  assertNoInterleavedAddDel(result.unifiedDiff);

  const changeLines = result.unifiedDiff
    .split('\n')
    .filter((l) => (l.startsWith('-') && !l.startsWith('---')) || (l.startsWith('+') && !l.startsWith('+++')));
  assert.deepEqual(
    changeLines.map((l) => l[0]),
    ['-', '-', '-', '+', '+', '+', '+'],
  );
});

test('computeUnifiedFileDiff handles single-line insertion near top without shifting whole file', () => {
  const lines = Array.from({ length: 20 }, (_, i) => `const line${i + 1} = ${i + 1};`);
  const before = lines.join('\n');
  const after = [lines[0], 'const inserted = 0;', ...lines.slice(1)].join('\n');

  const result = computeUnifiedFileDiff('sample.ts', before, 'sample.ts', after);
  assert.equal(result.addedLines, 1);
  assert.equal(result.removedLines, 0);
  assert.equal(result.hunkCount, 1);
  assertNoInterleavedAddDel(result.unifiedDiff);
});

test('computeUnifiedFileDiff splits separated edits into distinct hunks', () => {
  const lines = Array.from({ length: 26 }, (_, i) => `row_${i + 1}`);
  const before = lines.join('\n');
  const updated = [...lines];
  updated[2] = 'row_3_edited';
  updated[22] = 'row_23_edited_a';
  updated.splice(23, 0, 'row_23_edited_b');

  const result = computeUnifiedFileDiff('list.txt', before, 'list.txt', updated.join('\n'));
  assert.equal(result.hunkCount, 2);
  assert.equal(result.removedLines, 2);
  assert.equal(result.addedLines, 3);
  assertNoInterleavedAddDel(result.unifiedDiff);
});

test('executeEditFileTool previewDiff groups deletions before additions cleanly', () => {
  const existing: GeneratedFileArtifact = {
    id: 'file_1',
    filename: 'calc.ts',
    title: 'calc.ts',
    language: 'typescript',
    content: [
      'export function total(items: number[]) {',
      '  let sum = 0;',
      '  for (const x of items) sum += x;',
      '  return sum;',
      '}',
    ].join('\n'),
    createdAt: 1,
    updatedAt: 1,
  };

  const res = executeEditFileTool(
    JSON.stringify({
      filename: 'calc.ts',
      old_text: '  let sum = 0;\n  for (const x of items) sum += x;\n  return sum;',
      new_text: '  const valid = items.filter(Number.isFinite);\n  return valid.reduce((acc, n) => acc + n, 0);',
    }),
    [existing],
  );

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assertNoInterleavedAddDel(res.previewDiff);
  assert.match(res.previewDiff, /-\s+let sum = 0;[\s\S]*-\s+return sum;\n\+\s+const valid/);
});

test('desktop computeSimpleUnifiedDiff emits multi-hunk GitHub-style diffs without interleaving', () => {
  const lines = Array.from({ length: 24 }, (_, i) => `line ${i + 1}`);
  const before = lines.join('\n');
  const afterArr = [...lines];
  afterArr[1] = 'line 2 replaced A';
  afterArr[2] = 'line 3 replaced B';
  afterArr[20] = 'line 21 replaced C';
  afterArr.splice(21, 0, 'line 21 inserted D');

  const diff = computeSimpleUnifiedDiff('src/demo.ts', before, afterArr.join('\n'));
  assert.equal(diff.linesRemoved, 3);
  assert.equal(diff.linesAdded, 4);
  assertNoInterleavedAddDel(diff.diffPreview);

  const hunkHeaders = diff.diffPreview.split('\n').filter((l) => l.startsWith('@@'));
  assert.equal(hunkHeaders.length, 2);
});

test('desktop computeSimpleUnifiedDiff handles insertion at top as +1/-0', () => {
  const lines = Array.from({ length: 18 }, (_, i) => `item_${i + 1}`);
  const diff = computeSimpleUnifiedDiff(
    'src/items.ts',
    lines.join('\n'),
    ['// header', ...lines].join('\n'),
  );
  assert.equal(diff.linesAdded, 1);
  assert.equal(diff.linesRemoved, 0);
  assertNoInterleavedAddDel(diff.diffPreview);
});

test('upsertMessageFileChange supports replaceExisting for net baseline diffs and rename matching', () => {
  const first: MessageFileChange = {
    id: 'fc_1',
    path: 'old.ts',
    action: 'modified',
    addedLines: 3,
    removedLines: 2,
    diffText: '--- a/old.ts\n+++ b/old.ts\n@@ -1,2 +1,3 @@\n-a\n-b\n+x\n+y\n+z',
  };

  const replaced = upsertMessageFileChange(
    [first],
    {
      id: 'fc_2',
      path: 'new.ts',
      action: 'modified',
      addedLines: 1,
      removedLines: 1,
      diffText: '--- a/old.ts\n+++ b/new.ts\n@@ -1,1 +1,1 @@\n-a\n+x',
    },
    { replaceExisting: true, matchPath: 'old.ts' },
  );

  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].path, 'new.ts');
  assert.equal(replaced[0].addedLines, 1);
  assert.equal(replaced[0].removedLines, 1);
  assert.ok(!replaced[0].diffText.includes('+z'));
});

test('upsertMessageFileChange strips duplicate ---/+++ headers when merging sequential hunks', () => {
  const first: MessageFileChange = {
    id: 'fc_1',
    path: 'app.ts',
    action: 'modified',
    addedLines: 1,
    removedLines: 1,
    diffText: '--- a/app.ts\n+++ b/app.ts\n@@ -2,3 +2,3 @@\n keep\n-old1\n+new1',
  };
  const merged = upsertMessageFileChange([first], {
    id: 'fc_2',
    path: 'app.ts',
    action: 'modified',
    addedLines: 1,
    removedLines: 1,
    diffText: '--- a/app.ts\n+++ b/app.ts\n@@ -20,3 +20,3 @@\n keep2\n-old2\n+new2',
  });

  assert.equal(merged.length, 1);
  const headerMatches = merged[0].diffText.match(/^--- /gm) ?? [];
  assert.equal(headerMatches.length, 1);
  assert.equal((merged[0].diffText.match(/^@@ /gm) ?? []).length, 2);
});

test('parseUnifiedDiffDisplayRows tracks real old/new line numbers and regroups legacy interleaved diffs', () => {
  const legacyInterleaved = [
    '--- a/foo.ts',
    '+++ b/foo.ts',
    '@@ -10,4 +10,4 @@',
    ' const a = 1;',
    '-const b = 2;',
    '+const b = 20;',
    '-const c = 3;',
    '+const c = 30;',
    ' const d = 4;',
  ].join('\n');

  const rows = parseUnifiedDiffDisplayRows(legacyInterleaved);
  const codeRows = rows.filter((r) => r.kind === 'context' || r.kind === 'del' || r.kind === 'add');

  assert.deepEqual(
    codeRows.map((r) => ({
      kind: r.kind,
      oldLine: r.oldLine,
      newLine: r.newLine,
      text: r.text,
    })),
    [
      { kind: 'context', oldLine: 10, newLine: 10, text: 'const a = 1;' },
      { kind: 'del', oldLine: 11, newLine: null, text: 'const b = 2;' },
      { kind: 'del', oldLine: 12, newLine: null, text: 'const c = 3;' },
      { kind: 'add', oldLine: null, newLine: 11, text: 'const b = 20;' },
      { kind: 'add', oldLine: null, newLine: 12, text: 'const c = 30;' },
      { kind: 'context', oldLine: 13, newLine: 13, text: 'const d = 4;' },
    ],
  );
});
