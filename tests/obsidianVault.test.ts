import assert from 'node:assert/strict';
import test from 'node:test';
import { retrieveMemoryNotes } from '../src/core/memory.ts';
import {
  buildVaultGraph,
  buildVaultTree,
  exportVaultAsSingleMarkdown,
  extractTags,
  extractWikilinks,
  getBacklinkSnippets,
  getLocalNeighborhoodIds,
  markdownFileToNote,
  noteToMarkdownFile,
  splitBundledMarkdown,
} from '../src/core/obsidianVault.ts';
import {
  executeSaveMemoryNoteTool,
  executeSearchMemoryTool,
  executeUpdateMemoryNoteTool,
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
