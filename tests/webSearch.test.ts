import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { compactToolResultForPrompt } from '../src/core/agentPolicy';
import {
  FETCH_WEBPAGE_TOOL_NAME,
  selectToolsForPromptBudget,
  WEB_SEARCH_TOOL_NAME,
} from '../src/core/tier1Tools';
import { createDefaultSettings } from '../src/core/storage';
import { resolveWebSearchSettings } from '../src/core/webSearch';

const require = createRequire(import.meta.url);
const webSearch = require('../desktop/webSearch.cjs') as {
  clearWebSearchCache: () => void;
  detectBotChallengeHtml: (html: string, status: number) => boolean;
  fetchWebpage: (
    params: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  htmlToReadableText: (html: string, maxChars?: number) => {
    title: string;
    text: string;
    truncated: boolean;
    charCount: number;
  };
  isLoopbackEndpoint: (url: string) => boolean;
  isPrivateOrReservedIp: (ip: string) => boolean;
  parseDuckDuckGoHtml: (
    html: string,
    maxResults?: number,
  ) => Array<{ title: string; url: string; domain: string; snippet: string }>;
  parseDuckDuckGoLite: (
    html: string,
    maxResults?: number,
  ) => Array<{ title: string; url: string; domain: string; snippet: string }>;
  performWebSearch: (
    params: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  unwrapDuckDuckGoUrl: (href: string) => string;
  validateSafePublicUrl: (
    url: string,
    options?: Record<string, unknown>,
  ) => Promise<{ ok: boolean; error?: string }>;
};

test('web search defaults strictly off and sanitizes invalid providers', () => {
  const defaults = createDefaultSettings();
  assert.equal(defaults.webSearch?.enabled, false);
  assert.equal(defaults.webSearch?.provider, 'duckduckgo');
  assert.equal(defaults.webSearch?.allowPageFetch, true);

  const sanitized = resolveWebSearchSettings({
    enabled: true,
    provider: 'google' as 'duckduckgo',
    searxngEndpoint: '  http://127.0.0.1:8888  ',
    allowPageFetch: false,
  });
  assert.equal(sanitized.enabled, true);
  assert.equal(sanitized.provider, 'duckduckgo');
  assert.equal(sanitized.searxngEndpoint, 'http://127.0.0.1:8888');
  assert.equal(sanitized.allowPageFetch, false);
});

test('selectToolsForPromptBudget strictly hides web tools when disabled', () => {
  const offTools = selectToolsForPromptBudget(16384, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    webSearchEnabled: false,
  });
  assert.equal(
    offTools.some((t) => t.function.name === WEB_SEARCH_TOOL_NAME),
    false,
  );
  assert.equal(
    offTools.some((t) => t.function.name === FETCH_WEBPAGE_TOOL_NAME),
    false,
  );

  const searchOnly = selectToolsForPromptBudget(16384, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    webSearchEnabled: true,
    allowWebPageFetch: false,
  });
  assert.equal(
    searchOnly.some((t) => t.function.name === WEB_SEARCH_TOOL_NAME),
    true,
  );
  assert.equal(
    searchOnly.some((t) => t.function.name === FETCH_WEBPAGE_TOOL_NAME),
    false,
  );

  const bothOn = selectToolsForPromptBudget(16384, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    webSearchEnabled: true,
    allowWebPageFetch: true,
  });
  assert.equal(
    bothOn.some((t) => t.function.name === WEB_SEARCH_TOOL_NAME),
    true,
  );
  assert.equal(
    bothOn.some((t) => t.function.name === FETCH_WEBPAGE_TOOL_NAME),
    true,
  );
});

test('unwrapDuckDuckGoUrl extracts destination and drops ads', () => {
  assert.equal(
    webSearch.unwrapDuckDuckGoUrl(
      '//duckduckgo.com/l/?uddg=https%3A%2F%2Frust-lang.org%2F&amp;rut=abc123',
    ),
    'https://rust-lang.org/',
  );
  assert.equal(
    webSearch.unwrapDuckDuckGoUrl('https://duckduckgo.com/y.js?ad_domain=spam.test'),
    '',
  );
});

test('parseDuckDuckGoHtml skips ads and decodes entities', () => {
  const html = `
    <div class="result result--ad">
      <a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Buy Stuff</a>
      <a class="result__snippet">Sponsored ad</a>
    </div>
    <div class="result results_links">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Frust-lang.org%2F">Rust &amp; Friends</a>
      <a class="result__snippet">A language empowering <b>everyone</b>.</a>
    </div>
    <div class="result results_links">
      <a class="result__a" href="https://doc.rust-lang.org/book/">The Rust Book</a>
      <div class="result__snippet">Learn Rust&#39;s ownership model.</div>
    </div>
  `;
  const results = webSearch.parseDuckDuckGoHtml(html, 5);
  assert.equal(results.length, 2);
  assert.equal(results[0].title, 'Rust & Friends');
  assert.equal(results[0].url, 'https://rust-lang.org/');
  assert.equal(results[0].domain, 'rust-lang.org');
  assert.equal(results[0].snippet, 'A language empowering everyone.');
  assert.equal(results[1].snippet, "Learn Rust's ownership model.");
});

test('parseDuckDuckGoLite extracts anchors and snippets cleanly', () => {
  const html = `
    <table>
      <tr><td><a rel="nofollow" href="https://example.com/one" class="result-link">Example One</a></td></tr>
      <tr><td class="result-snippet">First snippet here.</td></tr>
      <tr><td><a class="result-link" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Ftwo">Example Two</a></td></tr>
      <tr><td class="result-snippet">Second snippet.</td></tr>
    </table>
  `;
  const results = webSearch.parseDuckDuckGoLite(html, 5);
  assert.equal(results.length, 2);
  assert.equal(results[0].url, 'https://example.com/one');
  assert.equal(results[1].url, 'https://example.org/two');
  assert.equal(results[1].snippet, 'Second snippet.');
});

test('bot challenge detection flags real challenges without false-positiving on meta robots', () => {
  const normalPage =
    '<html><head><meta name="robots" content="noindex,nofollow"></head><body><div class="result"><a class="result__a" href="https://a.test">OK</a></div></body></html>';
  assert.equal(webSearch.detectBotChallengeHtml(normalPage, 200), false);
  assert.equal(webSearch.detectBotChallengeHtml('<html></html>', 429), true);
  assert.equal(webSearch.detectBotChallengeHtml('<html></html>', 202), true);
  assert.equal(
    webSearch.detectBotChallengeHtml('<div class="anomaly-modal">Select all squares</div>', 200),
    true,
  );
  assert.equal(
    webSearch.detectBotChallengeHtml('<title>Just a moment...</title>cloudflare', 200),
    true,
  );
});

test('SSRF validation blocks loopback, LAN, metadata IPs, credentials, and non-http schemes', async () => {
  assert.equal(webSearch.isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(webSearch.isPrivateOrReservedIp('10.0.0.5'), true);
  assert.equal(webSearch.isPrivateOrReservedIp('172.16.5.1'), true);
  assert.equal(webSearch.isPrivateOrReservedIp('192.168.1.2'), true);
  assert.equal(webSearch.isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(webSearch.isPrivateOrReservedIp('::1'), true);
  assert.equal(webSearch.isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(webSearch.isPrivateOrReservedIp('fe80::1'), true);
  assert.equal(webSearch.isPrivateOrReservedIp('93.184.216.34'), false);

  assert.equal((await webSearch.validateSafePublicUrl('http://localhost:1234/v1')).ok, false);
  assert.equal((await webSearch.validateSafePublicUrl('http://127.0.0.1:3000/')).ok, false);
  assert.equal((await webSearch.validateSafePublicUrl('file:///etc/passwd')).ok, false);
  assert.equal((await webSearch.validateSafePublicUrl('https://user:pass@example.com')).ok, false);
  assert.equal(
    (
      await webSearch.validateSafePublicUrl('https://rebind.example.com/', {
        dnsLookupFn: async () => [{ address: '127.0.0.1', family: 4 }],
      })
    ).ok,
    false,
  );
  assert.equal(
    (
      await webSearch.validateSafePublicUrl('https://example.com/', {
        dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      })
    ).ok,
    true,
  );
});

test('performWebSearch refuses when disabled and falls back to Wikipedia on DDG bot check', async () => {
  webSearch.clearWebSearchCache();
  const disabledRes = await webSearch.performWebSearch({ enabled: false, query: 'rust' });
  assert.equal(disabledRes.ok, false);
  assert.equal(disabledRes.disabled, true);

  const calledUrls: string[] = [];
  const mockFetch = async (url: string) => {
    calledUrls.push(String(url));
    if (String(url).includes('html.duckduckgo.com')) {
      return new Response('<div class="anomaly-modal">Unfortunately, bots use DuckDuckGo</div>', {
        status: 202,
      });
    }
    if (String(url).includes('lite.duckduckgo.com')) {
      throw new Error('Should skip DDG Lite immediately when DDG bot-check triggered');
    }
    if (String(url).includes('en.wikipedia.org')) {
      return new Response(
        JSON.stringify({
          query: {
            search: [
              {
                title: 'Rust (programming language)',
                snippet: '<span class="searchmatch">Rust</span> is a systems language.',
              },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const res = await webSearch.performWebSearch(
    { enabled: true, query: 'rust language', provider: 'duckduckgo', bypassCache: true },
    { fetchFn: mockFetch, nowFn: () => 1_000_000 },
  );
  assert.equal(res.ok, true);
  assert.equal(res.providerUsed, 'wikipedia');
  assert.equal(res.fallbackUsed, true);
  assert.equal(res.botCheckDetected, true);
  assert.equal(calledUrls.some((u) => u.includes('lite.duckduckgo.com')), false);
  assert.equal(Array.isArray(res.results) && (res.results as unknown[]).length, 1);

  // Subsequent call during cooldown skips DDG HTML too and hits Wikipedia directly.
  calledUrls.length = 0;
  const res2 = await webSearch.performWebSearch(
    { enabled: true, query: 'zig language', provider: 'duckduckgo', bypassCache: true },
    { fetchFn: mockFetch, nowFn: () => 1_010_000 },
  );
  assert.equal(res2.ok, true);
  assert.equal(res2.providerUsed, 'wikipedia');
  assert.equal(calledUrls.some((u) => u.includes('duckduckgo.com')), false);
  webSearch.clearWebSearchCache();
});

test('performWebSearch rejects non-loopback SearXNG endpoints', async () => {
  const res = await webSearch.performWebSearch({
    enabled: true,
    query: 'test',
    provider: 'searxng',
    searxngEndpoint: 'https://public-searx.example.com',
  });
  assert.equal(res.ok, false);
  assert.equal(webSearch.isLoopbackEndpoint('http://127.0.0.1:8888'), true);
  assert.equal(webSearch.isLoopbackEndpoint('https://public-searx.example.com'), false);
});

test('htmlToReadableText strips scripts/nav/footer and truncates cleanly', () => {
  const html = `
    <html>
      <head><title>Hello World &mdash; Docs</title><style>.x{color:red}</style></head>
      <body>
        <nav>Menu links</nav>
        <main>
          <h1>Guide Title</h1>
          <p>First paragraph with <strong>bold</strong> text.</p>
          <ul><li>Item one</li><li>Item two</li></ul>
        </main>
        <script>console.log("secret")</script>
        <footer>Copyright 2026</footer>
      </body>
    </html>
  `;
  const extracted = webSearch.htmlToReadableText(html, 5000);
  assert.equal(extracted.title, 'Hello World — Docs');
  assert.match(extracted.text, /# Guide Title/);
  assert.match(extracted.text, /- Item one/);
  assert.equal(extracted.text.includes('Menu links'), false);
  assert.equal(extracted.text.includes('console.log'), false);
  assert.equal(extracted.text.includes('Copyright 2026'), false);
});

test('fetchWebpage blocks SSRF redirects and bot challenge pages', async () => {
  webSearch.clearWebSearchCache();
  const redirectRes = await webSearch.fetchWebpage(
    { enabled: true, url: 'https://example.com/go', bypassCache: true },
    {
      dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchFn: async () =>
        new Response('', { status: 302, headers: { location: 'http://127.0.0.1:1234/v1/models' } }),
    },
  );
  assert.equal(redirectRes.ok, false);
  assert.match(String(redirectRes.error), /Blocked/i);

  const challengeRes = await webSearch.fetchWebpage(
    { enabled: true, url: 'https://example.com/blocked', bypassCache: true },
    {
      dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchFn: async () => new Response('<title>Just a moment...</title>cloudflare', { status: 403 }),
    },
  );
  assert.equal(challengeRes.ok, false);
  assert.equal(challengeRes.blockedByBotCheck, true);
});

test('compactToolResultForPrompt trims bulky web_search and fetch_webpage outputs', () => {
  const bigSearch = JSON.stringify({
    status: 'ok',
    query: 'rust',
    provider: 'duckduckgo',
    results: Array.from({ length: 8 }, (_, i) => ({
      title: `Result ${i}`,
      url: `https://example.com/${i}`,
      domain: 'example.com',
      snippet: 'x'.repeat(250),
    })),
  });
  const compacted = compactToolResultForPrompt('web_search', bigSearch, 500);
  assert.ok(compacted.length <= 500);
  const parsed = JSON.parse(compacted) as { truncated_for_budget?: boolean };
  assert.equal(parsed.truncated_for_budget, true);
});
