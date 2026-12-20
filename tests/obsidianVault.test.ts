import assert from 'node:assert/strict';
import test from 'node:test';
import { compactOlderAgentToolTurns } from '../src/core/agentPolicy.ts';
import { buildReadToolSignature } from '../src/core/continuation.ts';
import { retrieveMemoryNotes } from '../src/core/memory.ts';
import {
  buildVaultGraph,
  buildVaultTree,
  exportVaultAsSingleMarkdown,
  extractTags,
  extractWikilinks,
  getBacklinkSnippets,
  getLocalNeighborhoodIds,
  isPlaceholderLinkTarget,
  markdownFileToNote,
  noteToMarkdownFile,
  propagateRenamedNoteTitle,
  renameWikilinkReferences,
  splitBundledMarkdown,
} from '../src/core/obsidianVault.ts';
import {
  executeSaveMemoryNoteTool,
  executeSearchMemoryTool,
  executeUpdateMemoryNoteTool,
  SAVE_MEMORY_TOOL_NAME,
  SEARCH_MEMORY_TOOL_NAME,
  selectToolsForPromptBudget,
} from '../src/core/tier1Tools.ts';
import type { MemoryNote } from '../src/core/types.ts';

function makeNote(partial: Partial<MemoryNote> & { id: string; title: string; content: string }): MemoryNote {
  return {
    sourceReference: 'Vault note',
    sourceMessageIds: [],
    isPinned: false,
    isSummary: false,
    isDisabled: false,
    userApproved: true,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...partial,
  };
}

test('extractWikilinks parses targets, aliases, and skips code blocks', () => {
  const text = [
    'See [[Auth Flow]] and [[Database Schema|DB]] plus [[Auth Flow#Tokens]].',
    'Placeholder [[Note Title]] and [[Untitled Note]] must be skipped.',
    'Inline `[[Ignored Link]]` should not match.',
    '```md',
    '[[Also Ignored]]',
    '```',
  ].join('\n');

  const links = extractWikilinks(text);
  assert.deepEqual(
    links.map((l) => ({ target: l.target, alias: l.alias })),
    [
      { target: 'Auth Flow', alias: undefined },
      { target: 'Database Schema', alias: 'DB' },
    ],
  );
});

test('extractTags merges explicit and inline tags while skipping hex colors and code', () => {
  const tags = extractTags(
    'Design color #ff00aa and `#code-tag` with #Backend and #ui/sidebar.',
    ['Rules', '#backend'],
  );
  assert.deepEqual(tags, ['rules', 'backend', 'ui/sidebar']);
});

test('buildVaultGraph builds outgoing, backlinks, unresolved targets, and tag counts', () => {
  const a = makeNote({
    id: 'n_a',
    title: 'Auth Flow',
    content: 'Uses JWT tokens signed with [[Key Rotation]] and references [[Missing Note]]. #security',
  });
  const b = makeNote({
    id: 'n_b',
    title: 'Key Rotation',
    content: 'Rotate keys every 30 days. #security #ops',
  });
  const c = makeNote({
    id: 'n_c',
    title: 'Isolated Note',
    content: 'Standalone reference #misc',
  });

  const graph = buildVaultGraph([a, b, c]);
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.edges[0].sourceId, 'n_a');
  assert.equal(graph.edges[0].targetId, 'n_b');
  assert.deepEqual(graph.outgoingById.get('n_a')?.map((n) => n.id), ['n_b']);
  assert.deepEqual(graph.backlinksById.get('n_b')?.map((n) => n.id), ['n_a']);
  assert.deepEqual(graph.unresolvedLinksById.get('n_a'), ['Missing Note']);
  assert.equal(graph.nodesById.get('n_c')?.degree, 0);
  assert.deepEqual(graph.allTags[0], { tag: 'security', count: 2 });
});

test('retrieveMemoryNotes expands direct hits with 1-hop linked neighbors and supports tagFilter', () => {
  const hub = makeNote({
    id: 'n_hub',
    title: 'Local Server Rules',
    content: 'Always bind previews to loopback 127.0.0.1. See [[Port Cleanup]]. #rules',
    updatedAt: 1_700_000_000_000,
  });
  const linked = makeNote({
    id: 'n_linked',
    title: 'Port Cleanup',
    content: 'Kill spawned child processes when the user closes the sidebar tab. #ops',
    updatedAt: 1_700_000_000_000,
  });
  const unrelated = makeNote({
    id: 'n_other',
    title: 'Typography',
    content: 'Prefer Inter for UI and JetBrains Mono for code. #design',
    updatedAt: 1_700_000_000_000,
  });

  const hits = retrieveMemoryNotes([hub, linked, unrelated], {
    query: 'loopback',
    expandWithLinkedNotes: true,
    nowMs: 1_700_000_000_000,
  });
  assert.equal(hits.length, 2);
  assert.equal(hits[0].note.id, 'n_hub');
  assert.equal(hits[0].hopDistance, 0);
  assert.equal(hits[1].note.id, 'n_linked');
  assert.equal(hits[1].hopDistance, 1);
  assert.equal(hits[1].linkedVia, 'Local Server Rules');

  const noExpand = retrieveMemoryNotes([hub, linked, unrelated], {
    query: 'loopback',
    expandWithLinkedNotes: false,
    nowMs: 1_700_000_000_000,
  });
  assert.equal(noExpand.length, 1);

  const tagged = retrieveMemoryNotes([hub, linked, unrelated], {
    tagFilter: '#design',
    nowMs: 1_700_000_000_000,
  });
  assert.deepEqual(tagged.map((h) => h.note.id), ['n_other']);
});

test('Markdown frontmatter round-trip and bundle split preserve tags, pin, and links', () => {
  const original = makeNote({
    id: 'n_1',
    title: 'Agent Architecture',
    content: 'Agent uses [[Local Tools]] to inspect files safely. #agent',
    tags: ['architecture', 'agent'],
    isPinned: true,
    sourceReference: 'Design Doc',
  });
  const md = noteToMarkdownFile(original);
  const parsed = markdownFileToNote('Agent Architecture.md', md, () => 'abcdef1234', 1_700_000_000_000);
  assert.equal(parsed.title, 'Agent Architecture');
  assert.equal(parsed.isPinned, true);
  assert.equal(parsed.sourceReference, 'Design Doc');
  assert.deepEqual(parsed.tags, ['architecture', 'agent']);
  assert.match(parsed.content, /\[\[Local Tools\]\]/);

  const bundle = exportVaultAsSingleMarkdown([
    original,
    makeNote({ id: 'n_2', title: 'Local Tools', content: 'Scoped file access #tools' }),
  ]);
  const split = splitBundledMarkdown('vault.md', bundle);
  assert.equal(split.length, 2);
});

test('Vault agent tools return linked neighbors, support tags, and block trivial junk saves', () => {
  const junk = executeSaveMemoryNoteTool(
    JSON.stringify({ title: 'Hi', content: 'ok' }),
    () => '11112222',
  );
  assert.equal(junk.ok, false);

  const saved = executeSaveMemoryNoteTool(
    JSON.stringify({
      title: 'API Rule',
      content: 'Always validate localhost origins on Express routes.',
      tags: ['security'],
      links: ['Port Cleanup'],
    }),
    () => 'aaaabbbb',
    'Security Audit',
  );
  assert.equal(saved.ok, true);
  assert.equal(saved.action, 'created');
  assert.match(saved.note.content, /\[\[Port Cleanup\]\]/);
  assert.deepEqual(saved.note.tags, ['security']);

  const target = makeNote({
    id: 'note_cleanup',
    title: 'Port Cleanup',
    content: 'Terminate child server PIDs cleanly on close. #ops',
  });

  const search = executeSearchMemoryTool(
    JSON.stringify({ query: 'Express origins', include_linked: true }),
    [saved.note, target],
  );
  assert.equal(search.ok, true);
  assert.equal(search.count, 2);
  assert.equal(search.results[0].outgoingLinks?.[0], 'Port Cleanup');
  assert.equal(search.results[1].title, 'Port Cleanup');
  assert.equal(search.results[1].hopDistance, 1);
  assert.equal(search.results[1].linkedVia, 'API Rule');

  const updated = executeUpdateMemoryNoteTool(
    JSON.stringify({ id: saved.note.id, tags: ['security', 'express'] }),
    [saved.note, target],
  );
  assert.equal(updated.ok, true);
  assert.deepEqual(updated.note.tags, ['security', 'express']);
});

test('buildVaultTree, getLocalNeighborhoodIds, getBacklinkSnippets, and "*" index overview work cleanly', () => {
  const root = makeNote({
    id: 'n_root',
    title: 'Game Engine',
    content: 'Root hub connecting [[Physics]] and [[Planned Audio]]. #engine',
    isPinned: true,
  });
  const child = makeNote({
    id: 'n_phys',
    title: 'Physics',
    content: 'Uses fixed timestep. Backed by [[Collision]]. #sim',
  });
  const grand = makeNote({
    id: 'n_col',
    title: 'Collision',
    content: 'AABB broadphase detection. #sim',
  });
  const orphan = makeNote({
    id: 'n_orp',
    title: 'Scratchpad',
    content: 'Unlinked note.',
  });

  const notes = [root, child, grand, orphan];
  const graph = buildVaultGraph(notes);
  const tree = buildVaultTree(graph);
  assert.equal(tree.roots.length, 1);
  assert.equal(tree.roots[0].title, 'Game Engine');
  assert.equal(tree.roots[0].children.length, 2);
  assert.equal(tree.roots[0].children[0].title, 'Physics');
  assert.equal(tree.roots[0].children[0].children[0].title, 'Collision');
  assert.equal(tree.roots[0].children[1].isGhost, true);
  assert.equal(tree.roots[0].children[1].title, 'Planned Audio');
  assert.deepEqual(tree.unlinked.map((n) => n.id), ['n_orp']);

  const local1 = getLocalNeighborhoodIds(graph, 'n_phys', 1);
  assert.deepEqual([...local1].sort(), ['n_col', 'n_phys', 'n_root']);

  const snippets = getBacklinkSnippets(child, [root]);
  assert.equal(snippets.length, 1);
  assert.match(snippets[0].snippet, /\[\[Physics\]\]/);

  const overview = executeSearchMemoryTool(JSON.stringify({ query: '*' }), notes);
  assert.equal(overview.ok, true);
  const parsed = JSON.parse(overview.toolResultJson);
  assert.equal(parsed.rootTrees[0].title, 'Game Engine');
  assert.ok(parsed.rootTrees[0].children.includes('Physics'));

  // BFS spanning tree keeps direct children at depth 1 even when siblings cross-link
  const sm = makeNote({
    id: 'sm',
    title: 'Space Miner',
    content: 'Root hub [[Game Loop]] [[Upgrades]] #game',
    isPinned: true,
  });
  const gl = makeNote({
    id: 'gl',
    title: 'Game Loop',
    content: 'Main loop [[Space Miner]] [[Upgrades]] #game',
  });
  const up = makeNote({
    id: 'up',
    title: 'Upgrades',
    content: 'Upgrades [[Space Miner]] [[Save System]] #game',
  });
  const ss = makeNote({
    id: 'ss',
    title: 'Save System',
    content: 'Saves [[Upgrades]] #game',
  });
  const smTree = buildVaultTree(buildVaultGraph([sm, gl, up, ss]));
  assert.equal(smTree.roots.length, 1);
  assert.equal(smTree.roots[0].title, 'Space Miner');
  const depth1Real = smTree.roots[0].children.filter((c) => !c.id.includes('::ref::')).map((c) => c.title);
  assert.deepEqual(depth1Real.sort(), ['Game Loop', 'Upgrades']);
  const upNode = smTree.roots[0].children.find((c) => c.title === 'Upgrades');
  assert.equal(upNode?.children.find((c) => c.title === 'Save System')?.depth, 2);
});

test('Vault audit regressions: CRLF split, wikilink rename, placeholder check, and tag isolation', () => {
  // 1. CRLF bundled markdown splits properly
  const bundle = exportVaultAsSingleMarkdown([
    makeNote({ id: 'a', title: 'Alpha', content: 'First note' }),
    makeNote({ id: 'b', title: 'Beta', content: 'Second note' }),
  ]).replace(/\n/g, '\r\n');
  const parts = splitBundledMarkdown('vault.md', bundle);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].filename, 'Alpha.md');
  assert.equal(parts[1].filename, 'Beta.md');

  // 2. extractTags ignores #hashtags inside wikilinks
  assert.deepEqual(extractTags('Check [[Design Doc #part2]] and #real-tag'), ['real-tag']);

  // 3. Placeholder link target check
  assert.equal(isPlaceholderLinkTarget('Example Note'), true);
  assert.equal(isPlaceholderLinkTarget('target note.md'), true);
  assert.equal(isPlaceholderLinkTarget('Auth Architecture'), false);

  // 4. renameWikilinkReferences preserves aliases, headings, and skips code spans
  const renamed = renameWikilinkReferences(
    'See [[Old Name]], [[Old Name|Alias]], [[Old Name#Section]], [[Old Name#Sec|Display]], `[[Old Name]]`, and ```\n[[Old Name]]\n```.',
    'old name',
    'New Name',
  );
  assert.equal(renamed.changed, true);
  assert.equal(
    renamed.content,
    'See [[New Name]], [[New Name|Alias]], [[New Name#Section]], [[New Name#Sec|Display]], `[[Old Name]]`, and ```\n[[Old Name]]\n```.',
  );

  const hub = makeNote({ id: 'n1', title: 'New Name', content: 'Hub note' });
  const ref = makeNote({ id: 'n2', title: 'Caller', content: 'Depends on [[Old Name|Hub]].' });
  const propagated = propagateRenamedNoteTitle([hub, ref], 'n1', 'Old Name', 'New Name', 123);
  assert.equal(propagated[1].content, 'Depends on [[New Name|Hub]].');
  assert.equal(propagated[1].updatedAt, 123);
});

test('Vault audit regressions: read-dedup signatures, disabled-note isolation, and compaction', () => {
  // 1. buildReadToolSignature differentiates tag, pinned_only, include_linked, and limit
  const sigTagA = buildReadToolSignature('search_memory', JSON.stringify({ tag: 'rules' }));
  const sigTagB = buildReadToolSignature('search_memory', JSON.stringify({ tag: 'ops' }));
  const sigPinned = buildReadToolSignature('search_memory', JSON.stringify({ pinned_only: true }));
  const sigLimit2 = buildReadToolSignature('search_memory', JSON.stringify({ query: 'auth', limit: 2 }));
  const sigLimit5 = buildReadToolSignature('search_memory', JSON.stringify({ query: 'auth', limit: 5 }));
  assert.notEqual(sigTagA, sigTagB);
  assert.notEqual(sigTagA, sigPinned);
  assert.notEqual(sigLimit2, sigLimit5);

  // 2. Disabled notes cannot hijack titleToId in 1-hop expansion or leak into search_memory overview
  const disabledCollision = makeNote({
    id: 'n_dis',
    title: 'Target Rule',
    content: 'Muted stale note #secret-muted',
    isDisabled: true,
  });
  const unapprovedDraft = makeNote({
    id: 'n_draft',
    title: 'Draft Summary',
    content: 'Unapproved summary #hidden-draft',
    isSummary: true,
    userApproved: false,
  });
  const activeTarget = makeNote({
    id: 'n_active',
    title: 'Target Rule',
    content: 'Active authoritative target rule #ops',
  });
  const seed = makeNote({
    id: 'n_seed',
    title: 'Entry Note',
    content: 'Uses [[Target Rule]] and [[Draft Summary]] for alpha-query.',
  });
  const standalone = makeNote({
    id: 'n_solo',
    title: 'Solo Note',
    content: 'Standalone rule with no links.',
  });

  const hits = retrieveMemoryNotes([disabledCollision, unapprovedDraft, activeTarget, seed], {
    query: 'alpha-query',
    expandWithLinkedNotes: true,
  });
  assert.equal(hits.some((h) => h.note.id === 'n_active'), true);
  assert.equal(hits.some((h) => h.note.id === 'n_dis'), false);

  const overview = executeSearchMemoryTool(
    JSON.stringify({ query: '*' }),
    [disabledCollision, unapprovedDraft, activeTarget, seed, standalone],
  );
  assert.equal(overview.ok, true);
  const overviewJson = JSON.parse(overview.toolResultJson);
  assert.equal(overviewJson.totalSavedNotes, 3);
  assert.equal(overviewJson.unlinkedCount, 1);
  assert.deepEqual(overviewJson.unlinkedTitles, ['Solo Note']);
  assert.equal(
    overviewJson.allTags.some((t: { tag: string }) => t.tag === 'secret-muted' || t.tag === 'hidden-draft'),
    false,
  );
  const seedHit = overviewJson.results.find((r: { id: string }) => r.id === 'n_seed');
  assert.equal(seedHit?.outgoingLinks?.includes('Draft Summary'), false);

  // 3. compactOlderAgentToolTurns keeps search_memory ids/titles compactly
  const compacted = compactOlderAgentToolTurns(
    [
      {
        id: 'a1',
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'c1', index: 0, function: { name: 'search_memory', arguments: '{"query":"auth"}' } }],
      },
      {
        id: 't1',
        role: 'tool',
        toolCallId: 'c1',
        name: 'search_memory',
        content: JSON.stringify({
          status: 'ok',
          query: 'auth',
          count: 2,
          results: [
            { id: 'note_1', title: 'Auth Policy', content: 'Long body text explaining localhost origin validation and token expiration rules. '.repeat(3) },
            { id: 'note_2', title: 'Token TTL', content: 'Another long body detailing refresh intervals and session cleanup policies. '.repeat(3) },
          ],
        }),
      },
      {
        id: 'a2',
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'c2', index: 0, function: { name: 'calculate', arguments: '{"expression":"2+2"}' } }],
      },
      {
        id: 't2',
        role: 'tool',
        toolCallId: 'c2',
        name: 'calculate',
        content: JSON.stringify({ status: 'ok', formatted: '4' }),
      },
    ],
    1,
    false,
  );
  const compactedSearch = JSON.parse(compacted[1].content);
  assert.deepEqual(compactedSearch.notes, ['note_1: Auth Policy', 'note_2: Token TTL']);
});

test('Vault audit regressions: save/update/search edge cases and memoryRetrievalEnabled gating', () => {
  // 1. Short real rules pass while filler words fail
  const shortRule = executeSaveMemoryNoteTool(
    JSON.stringify({ title: 'Lang', content: 'Use Go', tags: 'backend, cli', links: 'API Rules' }),
    () => 'go112233',
  );
  assert.equal(shortRule.ok, true);
  assert.deepEqual(shortRule.note.tags, ['backend', 'cli']);
  const shortJson = JSON.parse(shortRule.toolResultJson);
  assert.equal(shortJson.truncated, undefined);

  const filler = executeSaveMemoryNoteTool(
    JSON.stringify({ title: 'Ack', content: 'thanks' }),
    () => 'fill1234',
  );
  assert.equal(filler.ok, false);

  // 2. Duplicate link detection handles aliases & headings, and long notes never slice [[wikilinks]]
  const longBody = 'Rule detail word '.repeat(60); // > 800 chars
  const longSaved = executeSaveMemoryNoteTool(
    JSON.stringify({
      title: 'Long Rule',
      content: longBody,
      links: ['Target Hub'],
    }),
    () => 'long1234',
  );
  assert.equal(longSaved.ok, true);
  assert.match(longSaved.note.content, /Related: \[\[Target Hub\]\]$/);
  assert.equal(longSaved.note.content.length <= 800, true);
  assert.equal(JSON.parse(longSaved.toolResultJson).truncated, true);

  // 3. Aliased link already in body is not duplicated as Related: [[Target]]
  const aliasedSaved = executeSaveMemoryNoteTool(
    JSON.stringify({
      title: 'Aliased Rule',
      content: 'Follow [[Target Hub|Hub Docs]] for deployments.',
      links: ['Target Hub'],
    }),
    () => 'alias123',
  );
  assert.equal(aliasedSaved.ok, true);
  assert.equal(aliasedSaved.note.content.includes('Related:'), false);

  // 4. Duplicate save merges new tags & links instead of silently dropping them
  const mergedDup = executeSaveMemoryNoteTool(
    JSON.stringify({
      title: 'Lang',
      content: 'Use Go',
      tags: ['go'],
      links: ['Error Handling'],
      is_pinned: true,
    }),
    () => 'dup99999',
    undefined,
    undefined,
    { existingNotes: [shortRule.note] },
  );
  assert.equal(mergedDup.ok, true);
  assert.equal(mergedDup.action, 'updated');
  assert.equal(mergedDup.note.isPinned, true);
  assert.deepEqual(mergedDup.note.tags, ['backend', 'cli', 'go']);
  assert.match(mergedDup.note.content, /\[\[Error Handling\]\]/);

  // 5. update_memory_note supports links and comma-separated tags, and reports muted notes clearly
  const updated = executeUpdateMemoryNoteTool(
    JSON.stringify({ id: shortRule.note.id, tags: 'go, systems', links: ['Build Pipeline'] }),
    [shortRule.note],
  );
  assert.equal(updated.ok, true);
  assert.deepEqual(updated.note.tags, ['go', 'systems']);
  assert.match(updated.note.content, /\[\[Build Pipeline\]\]/);

  const mutedErr = executeUpdateMemoryNoteTool(
    JSON.stringify({ match_title: 'Muted Rule', is_pinned: true }),
    [makeNote({ id: 'n_muted', title: 'Muted Rule', content: 'Old rule', isDisabled: true })],
  );
  assert.equal(mutedErr.ok, false);
  assert.match(mutedErr.error, /disabled\/muted/i);

  // 6. Single-hit search_memory returns fuller content (up to 800 chars) and reports truncated accurately
  const longSearch = executeSearchMemoryTool(
    JSON.stringify({ query: 'Rule detail word', limit: 1 }),
    [longSaved.note],
  );
  assert.equal(longSearch.ok, true);
  assert.equal(longSearch.results[0].content.length > 320, true);
  assert.equal(longSearch.results[0].truncated, undefined);

  // 7. selectToolsForPromptBudget hides memory tools when memoryRetrievalEnabled === false
  const tools8kOff = selectToolsForPromptBudget(8192, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    memoryRetrievalEnabled: false,
  });
  assert.equal(tools8kOff.some((t) => t.function.name === SEARCH_MEMORY_TOOL_NAME), false);
  assert.equal(tools8kOff.some((t) => t.function.name === SAVE_MEMORY_TOOL_NAME), false);

  const tools2kOff = selectToolsForPromptBudget(2048, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    memoryRetrievalEnabled: false,
  });
  assert.equal(tools2kOff.some((t) => t.function.name === SEARCH_MEMORY_TOOL_NAME), false);
});
