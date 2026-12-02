import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  parseInlineTokens,
  parseMarkdownBlocks,
  sanitizeHref,
  sanitizeImageSrc,
  tokenizeMathSegments,
} from '../src/core/markdown.ts';
import { MarkdownMessage, PromptMathText } from '../src/components/chat/MarkdownMessage.tsx';

test('parses closed and streaming unclosed fenced code blocks', () => {
  const md = [
    '# Rust Example',
    '',
    '```rust',
    'fn main() {',
    '    println!("hello");',
    '}',
    '```',
    '',
    '~~~python',
    'print("streaming")',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks.length, 3);
  assert.deepEqual(blocks[0], { type: 'heading', depth: 1, text: 'Rust Example' });
  assert.deepEqual(blocks[1], {
    type: 'code',
    lang: 'rust',
    code: 'fn main() {\n    println!("hello");\n}',
    closed: true,
  });
  assert.deepEqual(blocks[2], {
    type: 'code',
    lang: 'python',
    code: 'print("streaming")',
    closed: false,
  });
});

test('parses display math ($$ and \\[) and inline math ($ and \\() while preserving currency', () => {
  const blocks = parseMarkdownBlocks([
    '$$',
    'E = mc^2',
    '$$',
    '',
    '\\[ a^2 + b^2 = c^2 \\]',
    '',
    'Inline $x^2 + y^2$ and \\(\\alpha + \\beta\\) cost $100 and $25.50.',
  ].join('\n'));

  assert.equal(blocks[0].type, 'math');
  if (blocks[0].type === 'math') {
    assert.equal(blocks[0].expr, 'E = mc^2');
    assert.equal(blocks[0].closed, true);
  }

  assert.equal(blocks[1].type, 'math');
  if (blocks[1].type === 'math') {
    assert.equal(blocks[1].expr, 'a^2 + b^2 = c^2');
    assert.equal(blocks[1].closed, true);
  }

  assert.equal(blocks[2].type, 'paragraph');
  if (blocks[2].type === 'paragraph') {
    const tokens = parseInlineTokens(blocks[2].text);
    const mathTokens = tokens.filter((t) => t.type === 'math');
    assert.equal(mathTokens.length, 2);
    assert.deepEqual(mathTokens[0], { type: 'math', expr: 'x^2 + y^2' });
    assert.deepEqual(mathTokens[1], { type: 'math', expr: '\\alpha + \\beta' });

    const joinedText = tokens
      .filter((t): t is { type: 'text'; text: string } => t.type === 'text')
      .map((t) => t.text)
      .join('');
    assert.ok(joinedText.includes('$100'));
    assert.ok(joinedText.includes('$25.50'));
  }
});

test('parses GFM tables, GitHub callouts, task lists, nested lists, and details', () => {
  const md = [
    '> [!WARNING]',
    '> Watch the context budget.',
    '',
    '| Feature | Status | Score |',
    '| :--- | :---: | ---: |',
    '| Code | Ready | 100 |',
    '| Math | Ready | 99 |',
    '',
    '- [x] Task one',
    '  1. Nested step',
    '- [ ] Task two',
    '',
    '<details>',
    '<summary>More info</summary>',
    'Inside **details** with <kbd>Ctrl</kbd>',
    '</details>',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0].type, 'callout');
  if (blocks[0].type === 'callout') {
    assert.equal(blocks[0].kind, 'warning');
    assert.equal(blocks[0].title, 'Warning');
  }

  assert.equal(blocks[1].type, 'table');
  if (blocks[1].type === 'table') {
    assert.deepEqual(blocks[1].headers, ['Feature', 'Status', 'Score']);
    assert.deepEqual(blocks[1].alignments, ['left', 'center', 'right']);
    assert.equal(blocks[1].rows.length, 2);
  }

  assert.equal(blocks[2].type, 'list');
  if (blocks[2].type === 'list') {
    assert.equal(blocks[2].items[0].checked, true);
    assert.equal(blocks[2].items[0].children?.[0].ordered, true);
    assert.equal(blocks[2].items[1].checked, false);
  }

  assert.equal(blocks[3].type, 'details');
  if (blocks[3].type === 'details') {
    assert.equal(blocks[3].summary, 'More info');
    assert.equal(blocks[3].blocks[0].type, 'paragraph');
  }
});

test('sanitizes unsafe link protocols, blocks protocol-relative URLs, and handles nested brackets & privacy-safe images', () => {
  assert.equal(sanitizeHref('https://example.com/docs'), 'https://example.com/docs');
  assert.equal(sanitizeHref('/local/path'), '/local/path');
  assert.equal(sanitizeHref('//evil.test/leak'), null);
  assert.equal(sanitizeHref('javascript:alert(1)'), null);
  assert.equal(sanitizeHref('data:text/html,hi'), null);

  assert.deepEqual(sanitizeImageSrc('data:image/png;base64,AAA'), {
    src: 'data:image/png;base64,AAA',
    isInlineSafe: true,
  });
  assert.deepEqual(sanitizeImageSrc('https://tracker.test/pixel.png'), {
    src: 'https://tracker.test/pixel.png',
    isInlineSafe: false,
  });
  assert.equal(sanitizeImageSrc('javascript:alert(1)'), null);
  assert.equal(sanitizeImageSrc('//evil.test/px.png'), null);

  const tokens = parseInlineTokens(
    '**bold** *italic* ~~old~~ `code` [safe](https://ok.test) [bad](javascript:alert(1)) [docs [v2]](https://example.com/v2) ![tracker](https://tracker.test/px.png) ![logo](data:image/png;base64,AAA)',
  );
  assert.ok(tokens.some((t) => t.type === 'bold'));
  assert.ok(tokens.some((t) => t.type === 'italic'));
  assert.ok(tokens.some((t) => t.type === 'strike'));
  assert.ok(tokens.some((t) => t.type === 'code' && t.code === 'code'));
  assert.ok(tokens.some((t) => t.type === 'link' && t.href === 'https://ok.test/'));
  assert.ok(
    tokens.some(
      (t) =>
        t.type === 'link' &&
        t.href === 'https://example.com/v2' &&
        t.label.map((child) => (child.type === 'text' ? child.text : '')).join('') === 'docs [v2]',
    ),
  );
  assert.ok(!tokens.some((t) => t.type === 'link' && t.href.includes('javascript:')));
  assert.ok(
    tokens.some(
      (t) =>
        t.type === 'image' &&
        t.alt === 'tracker' &&
        t.src === 'https://tracker.test/px.png' &&
        t.isInlineSafe === false,
    ),
  );
  assert.ok(
    tokens.some(
      (t) =>
        t.type === 'image' &&
        t.alt === 'logo' &&
        t.src === 'data:image/png;base64,AAA' &&
        t.isInlineSafe === true,
    ),
  );

  // MarkdownMessage must never emit an <img src="https://..."> auto-fetch for remote markdown images
  const rendered = renderToStaticMarkup(
    React.createElement(MarkdownMessage, {
      content: '![Secret Pixel](https://tracker.test/px.png)\n\n![Inline Logo](data:image/png;base64,AAA)',
    }),
  );
  assert.ok(rendered.includes('data-testid="blocked-remote-image"'));
  assert.equal(rendered.includes('<img src="https://tracker.test/px.png"'), false);
  assert.ok(rendered.includes('src="data:image/png;base64,AAA"'));
});

test('renders spaced inline $ math, inline \\\\[...\\\\], raw environments, ```math blocks, and multi-block lines without breaking currency or code', () => {
  const md = [
    'Spaced math $ x + y = z $ and $ \\alpha_1 $ plus $100 and $25.50 or `$x$` in code.',
    '',
    'Inline display: \\[ \\frac{a}{b} = c \\] after text.',
    '',
    '1. First step \\[ \\begin{pmatrix} 1 \\\\ 2 \\end{pmatrix} \\]',
    '2. Piecewise \\begin{cases} 1 & x > 0 \\\\ 0 & x \\le 0 \\end{cases}',
    '',
    '$$ a = 1 $$ and $$ b = 2 $$',
    '',
    '$$',
    'y = mx + b',
    '$$ where $m$ is slope.',
    '',
    '```math',
    '\\int_0^1 x^2 \\, dx = \\frac{1}{3}',
    '```',
    '',
    '\\begin{align*}',
    'u &= v + 1 \\\\',
    'w &= u^2',
    '\\end{align*}',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  const inlineParagraph = blocks[0];
  assert.equal(inlineParagraph.type, 'paragraph');
  if (inlineParagraph.type === 'paragraph') {
    const tokens = parseInlineTokens(inlineParagraph.text);
    const mathExprs = tokens.filter((t) => t.type === 'math').map((t) => t.expr);
    assert.deepEqual(mathExprs, ['x + y = z', '\\alpha_1']);
    assert.ok(tokens.some((t) => t.type === 'code' && t.code === '$x$'));
    const plain = tokens
      .filter((t): t is { type: 'text'; text: string } => t.type === 'text')
      .map((t) => t.text)
      .join('');
    assert.ok(plain.includes('$100'));
    assert.ok(plain.includes('$25.50'));
  }

  const rendered = renderToStaticMarkup(React.createElement(MarkdownMessage, { content: md }));
  assert.ok(rendered.includes('class="katex"'));
  assert.ok(rendered.includes('data-testid="math-block"'));
  assert.ok(rendered.includes('where '));
  assert.ok(rendered.includes('$100'));
  assert.ok(rendered.includes('>$x$</code>'));

  // Disabling LaTeX leaves math delimiters unrendered while preserving markdown
  const disabledHtml = renderToStaticMarkup(
    React.createElement(MarkdownMessage, {
      content: '**Bold** $x^2 + 1$',
      latexEnabled: false,
    }),
  );
  assert.equal(disabledHtml.includes('class="katex"'), false);
  assert.ok(disabledHtml.includes('$x^2 + 1$'));
  assert.ok(disabledHtml.includes('<strong'));

  // User prompt math segments keep plain text verbatim and render math cleanly
  const promptSegs = tokenizeMathSegments('Solve $ x^2 = 4 $ and `$ignored$`');
  assert.equal(promptSegs.filter((s) => s.type === 'math').length, 1);
  const promptHtml = renderToStaticMarkup(
    React.createElement(PromptMathText, { content: 'Solve \\[ x^2 = 4 \\] cleanly' }),
  );
  assert.ok(promptHtml.includes('class="katex"'));
});
