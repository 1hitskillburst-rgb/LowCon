'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');

const DEFAULT_TIMEOUT_MS = 8000;
const MAX_SEARCH_RESULTS = 8;
const DEFAULT_SEARCH_RESULTS = 5;
const MAX_FETCH_BYTES = 1_500_000;
const DEFAULT_FETCH_MAX_CHARS = 5000;
const HARD_MAX_FETCH_CHARS = 10000;
const MAX_REDIRECT_HOPS = 4;
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_SEARCH_CACHE = 60;
const MAX_FETCH_CACHE = 40;
const DDG_COOLDOWN_MS = 2 * 60 * 1000;

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const POLITE_APP_USER_AGENT =
  'LowCon/1.0 (local-first desktop AI workbench; https://github.com/1hitskillburst-rgb/LowCon)';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const searchCache = new Map();
const fetchCache = new Map();
let ddgCooldownUntil = 0;

function clearWebSearchCache() {
  searchCache.clear();
  fetchCache.clear();
  ddgCooldownUntil = 0;
}

function getCacheEntry(cache, key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
}

function setCacheEntry(cache, key, value, maxEntries) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  while (cache.size > maxEntries) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

function decodeHtmlEntities(input) {
  if (!input) return '';
  return String(input)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '...')
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    });
}

function stripTagsAndCollapse(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

function isLoopbackEndpoint(rawEndpoint) {
  try {
    const trimmed = String(rawEndpoint || '').trim();
    if (!trimmed) return false;
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isPrivateOrReservedIpv4(ip) {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIp(ipRaw) {
  const ip = String(ipRaw || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    const mappedV4 = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
    if (mappedV4) {
      return isPrivateOrReservedIpv4(mappedV4[1]);
    }
    const firstHextetMatch = ip.match(/^([0-9a-f]{1,4}):/i);
    if (firstHextetMatch) {
      const first = Number.parseInt(firstHextetMatch[1], 16);
      if ((first & 0xfe00) === 0xfc00) return true; // Unique local fc00::/7
      if ((first & 0xffc0) === 0xfe80) return true; // Link-local fe80::/10
      if ((first & 0xff00) === 0xff00) return true; // Multicast ff00::/8
    }
    return false;
  }
  return true;
}

function isBlockedHostname(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.arpa')
  ) {
    return true;
  }
  return false;
}

async function validateSafePublicUrl(rawUrl, options = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URLs containing credentials are not allowed.' };
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(hostname)) {
    return { ok: false, error: 'Blocked private or local hostname.' };
  }
  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      return { ok: false, error: 'Blocked private, loopback, or reserved IP address.' };
    }
    return { ok: true, url: parsed };
  }
  if (options.skipDns !== true) {
    const lookupFn = options.dnsLookupFn || ((host) => dns.lookup(host, { all: true }));
    let records;
    try {
      records = await lookupFn(hostname);
    } catch {
      return { ok: false, error: `Could not resolve host "${hostname}".` };
    }
    if (!Array.isArray(records) || records.length === 0) {
      return { ok: false, error: `Host "${hostname}" resolved to no addresses.` };
    }
    for (const rec of records) {
      if (!rec || !rec.address || isPrivateOrReservedIp(rec.address)) {
        return {
          ok: false,
          error: `Blocked host "${hostname}" because it resolves to a private or reserved address.`,
        };
      }
    }
  }
  return { ok: true, url: parsed };
}

function unwrapDuckDuckGoUrl(rawHref) {
  const decoded = decodeHtmlEntities(String(rawHref || '').trim());
  if (!decoded) return '';
  let candidate = decoded;
  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  } else if (candidate.startsWith('/')) {
    candidate = `https://duckduckgo.com${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    if (host.includes('duckduckgo.com') && parsed.pathname.startsWith('/l/')) {
      const uddg = parsed.searchParams.get('uddg');
      if (uddg) {
        const target = new URL(uddg);
        if (target.protocol === 'http:' || target.protocol === 'https:') {
          return target.toString();
        }
      }
      return '';
    }
    if (host.includes('duckduckgo.com') && parsed.pathname.includes('/y.js')) {
      return '';
    }
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function safeDomainFromUrl(urlStr) {
  try {
    return new URL(urlStr).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function detectBotChallengeHtml(html, status) {
  if (status === 202 || status === 403 || status === 429 || status === 503) {
    return true;
  }
  const lower = String(html || '').toLowerCase();
  if (!lower) return false;
  if (
    lower.includes('anomaly-modal') ||
    lower.includes('id="challenge-form"') ||
    lower.includes("id='challenge-form'") ||
    lower.includes('cc=botnet') ||
    lower.includes('unfortunately, bots use duckduckgo') ||
    lower.includes('select all squares') ||
    lower.includes('cf-browser-verification') ||
    lower.includes('cf-challenge-running') ||
    lower.includes('verify you are human') ||
    lower.includes('enable javascript and cookies to continue') ||
    (lower.includes('<title>just a moment') && lower.includes('cloudflare'))
  ) {
    return true;
  }
  return false;
}

function parseDuckDuckGoHtml(html, maxResults = DEFAULT_SEARCH_RESULTS) {
  const results = [];
  const seen = new Set();
  const text = String(html || '');

  // Split by result container boundaries when present so ads & snippets stay paired accurately.
  const blocks = text.split(/<div[^>]*class=["'][^"']*\bresult\b[^"']*["'][^>]*>/i);
  const scanBlocks = blocks.length > 1 ? blocks.slice(1) : [text];

  for (const block of scanBlocks) {
    if (results.length >= maxResults) break;
    if (/\bresult--ad\b|\bbadge--ad\b|ad_domain/i.test(block.slice(0, 600))) {
      continue;
    }
    const anchorMatch = block.match(
      /<a[^>]*class=["'][^"']*\bresult__a\b[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i,
    );
    if (!anchorMatch) continue;
    const url = unwrapDuckDuckGoUrl(anchorMatch[1]);
    if (!url || seen.has(url)) continue;
    const title = stripTagsAndCollapse(anchorMatch[2]);
    if (!title) continue;
    const snippetMatch = block.match(
      /<(?:a|div|span)[^>]*class=["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|span)>/i,
    );
    const snippet = snippetMatch ? stripTagsAndCollapse(snippetMatch[1]).slice(0, 320) : '';
    seen.add(url);
    results.push({
      title: title.slice(0, 180),
      url,
      domain: safeDomainFromUrl(url),
      snippet,
    });
  }

  return results;
}

function parseDuckDuckGoLite(html, maxResults = DEFAULT_SEARCH_RESULTS) {
  const results = [];
  const seen = new Set();
  const text = String(html || '');

  const anchorRegex =
    /<a[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*\bresult-link\b[^"']*["'][^>]*>([\s\S]*?)<\/a>|<a[^>]*class=["'][^"']*\bresult-link\b[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex = /<td[^>]*class=["'][^"']*\bresult-snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/gi;

  const anchors = [];
  let match;
  while ((match = anchorRegex.exec(text)) !== null) {
    const rawHref = match[1] || match[3];
    const rawTitle = match[2] || match[4];
    anchors.push({ index: match.index, rawHref, rawTitle });
  }
  const snippets = [];
  while ((match = snippetRegex.exec(text)) !== null) {
    snippets.push({ index: match.index, text: stripTagsAndCollapse(match[1]).slice(0, 320) });
  }

  for (let i = 0; i < anchors.length && results.length < maxResults; i += 1) {
    const url = unwrapDuckDuckGoUrl(anchors[i].rawHref);
    if (!url || seen.has(url)) continue;
    const title = stripTagsAndCollapse(anchors[i].rawTitle);
    if (!title) continue;
    const nextAnchorIdx = i + 1 < anchors.length ? anchors[i + 1].index : text.length;
    const pairedSnippet = snippets.find(
      (s) => s.index > anchors[i].index && s.index < nextAnchorIdx,
    );
    seen.add(url);
    results.push({
      title: title.slice(0, 180),
      url,
      domain: safeDomainFromUrl(url),
      snippet: pairedSnippet ? pairedSnippet.text : '',
    });
  }

  return results;
}

function htmlToReadableText(html, maxChars = DEFAULT_FETCH_MAX_CHARS) {
  let raw = String(html || '');
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTagsAndCollapse(titleMatch[1]).slice(0, 180) : '';

  // Remove non-content elements aggressively to preserve LLM context budget.
  raw = raw
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
    .replace(/<form[\s\S]*?<\/form>/gi, ' ');

  // Prefer <article> or <main> if substantial.
  const mainMatch =
    raw.match(/<main[^>]*>([\s\S]*?)<\/main>/i) ||
    raw.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  if (mainMatch && mainMatch[1] && mainMatch[1].length > 400) {
    raw = mainMatch[1];
  }

  raw = raw
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, lvl, inner) => {
      const hashes = '#'.repeat(Math.min(6, Math.max(1, Number(lvl))));
      return `\n\n${hashes} ${stripTagsAndCollapse(inner)}\n`;
    })
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner) => `\n- ${stripTagsAndCollapse(inner)}`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|section|tr|pre|blockquote)>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ');

  let text = decodeHtmlEntities(raw)
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const limit = Math.max(500, Math.min(HARD_MAX_FETCH_CHARS, Math.floor(maxChars || DEFAULT_FETCH_MAX_CHARS)));
  const truncated = text.length > limit;
  if (truncated) {
    text = `${text.slice(0, limit).trimEnd()}\n... [truncated for context budget]`;
  }
  return { title, text, truncated, charCount: text.length };
}

async function readResponseTextCapped(resp, maxBytes = MAX_FETCH_BYTES) {
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const full = await resp.text();
    if (Buffer.byteLength(full, 'utf8') > maxBytes) {
      return { text: full.slice(0, maxBytes), byteTruncated: true };
    }
    return { text: full, byteTruncated: false };
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  let byteTruncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        const remaining = Math.max(0, maxBytes - total);
        if (remaining > 0) chunks.push(Buffer.from(value.buffer, value.byteOffset, remaining));
        byteTruncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      total += value.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
  return { text: Buffer.concat(chunks).toString('utf8'), byteTruncated };
}

async function fetchWithTimeout(url, options, timeoutMs = DEFAULT_TIMEOUT_MS, fetchFn = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function searchWikipedia(query, maxResults, options = {}) {
  const fetchFn = options.fetchFn || fetch;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query,
  )}&srlimit=${maxResults}&format=json&utf8=1`;
  const resp = await fetchWithTimeout(
    wikiUrl,
    {
      method: 'GET',
      headers: {
        'User-Agent': POLITE_APP_USER_AGENT,
        Accept: 'application/json',
      },
      redirect: 'manual',
    },
    timeoutMs,
    fetchFn,
  );
  if (!resp.ok) {
    return {
      ok: false,
      error: `Wikipedia search returned HTTP ${resp.status}.`,
      results: [],
    };
  }
  const data = await resp.json();
  const items = Array.isArray(data?.query?.search) ? data.query.search : [];
  const results = items.slice(0, maxResults).map((item) => {
    const title = String(item?.title || '').trim();
    const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
    return {
      title,
      url,
      domain: 'en.wikipedia.org',
      snippet: stripTagsAndCollapse(item?.snippet || '').slice(0, 320),
    };
  });
  return { ok: true, results };
}

async function searchSearxng(query, maxResults, endpoint, options = {}) {
  const fetchFn = options.fetchFn || fetch;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const trimmed = String(endpoint || '').trim().replace(/\/+$/, '');
  if (!trimmed || !isLoopbackEndpoint(trimmed)) {
    return {
      ok: false,
      providerUsed: 'searxng',
      error:
        'Local SearXNG endpoint must be a loopback URL (e.g. http://127.0.0.1:8888) with no credentials.',
      results: [],
    };
  }
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  const parsed = new URL(withProto);
  const searchUrl = `${parsed.origin}/search?q=${encodeURIComponent(query)}&format=json`;
  let resp;
  try {
    resp = await fetchWithTimeout(
      searchUrl,
      {
        method: 'GET',
        headers: {
          'User-Agent': POLITE_APP_USER_AGENT,
          Accept: 'application/json',
        },
        redirect: 'error',
      },
      timeoutMs,
      fetchFn,
    );
  } catch (err) {
    return {
      ok: false,
      providerUsed: 'searxng',
      error: `Could not reach local SearXNG at ${parsed.origin}: ${
        err instanceof Error ? err.message : String(err)
      }`,
      results: [],
    };
  }
  if (!resp.ok) {
    return {
      ok: false,
      providerUsed: 'searxng',
      error: `Local SearXNG returned HTTP ${resp.status}.`,
      results: [],
    };
  }
  const data = await resp.json();
  const rawResults = Array.isArray(data?.results) ? data.results : [];
  const results = [];
  const seen = new Set();
  for (const item of rawResults) {
    if (results.length >= maxResults) break;
    const url = String(item?.url || '').trim();
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
    const title = stripTagsAndCollapse(item?.title || url).slice(0, 180);
    const snippet = stripTagsAndCollapse(item?.content || '').slice(0, 320);
    seen.add(url);
    results.push({
      title,
      url,
      domain: safeDomainFromUrl(url),
      snippet,
    });
  }
  return {
    ok: true,
    providerUsed: 'searxng',
    fallbackUsed: false,
    botCheckDetected: false,
    cached: false,
    results,
  };
}

async function performWebSearch(params = {}, options = {}) {
  if (params.enabled !== true) {
    return {
      ok: false,
      disabled: true,
      error: 'Web search is disabled in Settings → Files & Tools.',
      results: [],
    };
  }
  const query = String(params.query || '').trim().slice(0, 300);
  if (!query) {
    return { ok: false, error: 'Search query cannot be empty.', results: [] };
  }
  const maxResults = Math.max(
    1,
    Math.min(MAX_SEARCH_RESULTS, Math.floor(Number(params.maxResults) || DEFAULT_SEARCH_RESULTS)),
  );
  const provider = params.provider === 'searxng' ? 'searxng' : 'duckduckgo';
  const searxngEndpoint = String(params.searxngEndpoint || '').trim();
  const bypassCache = params.bypassCache === true;
  const cacheKey = `${provider}|${searxngEndpoint}|${maxResults}|${query.toLowerCase()}`;

  if (!bypassCache) {
    const cached = getCacheEntry(searchCache, cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  if (provider === 'searxng') {
    const sx = await searchSearxng(query, maxResults, searxngEndpoint, options);
    if (sx.ok) {
      setCacheEntry(searchCache, cacheKey, sx, MAX_SEARCH_CACHE);
    }
    return { ...sx, query };
  }

  const fetchFn = options.fetchFn || fetch;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const now = options.nowFn ? options.nowFn() : Date.now();
  let botCheckDetected = false;
  let fallbackReason = '';

  if (now >= ddgCooldownUntil) {
    // 1. Primary: DuckDuckGo HTML
    try {
      const ddgHtmlUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      const resp = await fetchWithTimeout(
        ddgHtmlUrl,
        {
          method: 'GET',
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml',
            'Accept-Language': 'en-US,en;q=0.9',
          },
          redirect: 'manual',
        },
        timeoutMs,
        fetchFn,
      );
      const { text } = await readResponseTextCapped(resp, 750_000);
      if (detectBotChallengeHtml(text, resp.status)) {
        botCheckDetected = true;
        ddgCooldownUntil = now + DDG_COOLDOWN_MS;
        fallbackReason = `DuckDuckGo challenged or rate-limited the request (HTTP ${resp.status}). Fell back to Wikipedia.`;
      } else if (resp.ok) {
        const parsed = parseDuckDuckGoHtml(text, maxResults);
        if (parsed.length > 0) {
          const out = {
            ok: true,
            query,
            providerUsed: 'duckduckgo',
            fallbackUsed: false,
            botCheckDetected: false,
            cached: false,
            results: parsed,
          };
          setCacheEntry(searchCache, cacheKey, out, MAX_SEARCH_CACHE);
          return out;
        }
        fallbackReason = 'DuckDuckGo HTML returned no parseable results.';
      } else {
        fallbackReason = `DuckDuckGo HTML returned HTTP ${resp.status}.`;
      }
    } catch (err) {
      fallbackReason = `DuckDuckGo HTML request failed: ${
        err instanceof Error ? err.message : String(err)
      }`;
    }

    // 2. Secondary (only if NOT a bot challenge): DuckDuckGo Lite
    if (!botCheckDetected) {
      try {
        const ddgLiteUrl = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`;
        const resp = await fetchWithTimeout(
          ddgLiteUrl,
          {
            method: 'GET',
            headers: {
              'User-Agent': BROWSER_USER_AGENT,
              Accept: 'text/html,application/xhtml+xml',
              'Accept-Language': 'en-US,en;q=0.9',
            },
            redirect: 'manual',
          },
          timeoutMs,
          fetchFn,
        );
        const { text } = await readResponseTextCapped(resp, 750_000);
        if (detectBotChallengeHtml(text, resp.status)) {
          botCheckDetected = true;
          ddgCooldownUntil = now + DDG_COOLDOWN_MS;
          fallbackReason = `DuckDuckGo challenged or rate-limited the request (HTTP ${resp.status}). Fell back to Wikipedia.`;
        } else if (resp.ok) {
          const parsed = parseDuckDuckGoLite(text, maxResults);
          if (parsed.length > 0) {
            const out = {
              ok: true,
              query,
              providerUsed: 'duckduckgo_lite',
              fallbackUsed: true,
              fallbackReason: fallbackReason || 'Used DuckDuckGo Lite fallback.',
              botCheckDetected: false,
              cached: false,
              results: parsed,
            };
            setCacheEntry(searchCache, cacheKey, out, MAX_SEARCH_CACHE);
            return out;
          }
        }
      } catch {
        // Proceed to Wikipedia fallback below.
      }
    }
  } else {
    botCheckDetected = true;
    fallbackReason =
      'DuckDuckGo is in temporary cooldown after a recent bot check or rate limit. Fell back to Wikipedia.';
  }

  // 3. Polite non-DDG fallback: Wikipedia Search API
  try {
    const wiki = await searchWikipedia(query, maxResults, options);
    if (wiki.ok && wiki.results.length > 0) {
      const out = {
        ok: true,
        query,
        providerUsed: 'wikipedia',
        fallbackUsed: true,
        fallbackReason:
          fallbackReason || 'Primary search unavailable; fell back to Wikipedia Search.',
        botCheckDetected,
        cached: false,
        results: wiki.results,
      };
      setCacheEntry(searchCache, cacheKey, out, MAX_SEARCH_CACHE);
      return out;
    }
    return {
      ok: false,
      query,
      providerUsed: 'wikipedia',
      fallbackUsed: true,
      fallbackReason,
      botCheckDetected,
      error:
        botCheckDetected
          ? 'DuckDuckGo blocked this request with a bot check and the Wikipedia fallback returned no matching articles. Try again shortly or connect a local SearXNG instance in Settings → Files & Tools.'
          : wiki.error || 'No search results found across DuckDuckGo and Wikipedia.',
      results: [],
    };
  } catch (err) {
    return {
      ok: false,
      query,
      botCheckDetected,
      fallbackUsed: true,
      fallbackReason,
      error: `${fallbackReason} Wikipedia fallback also failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
      results: [],
    };
  }
}

async function fetchWebpage(params = {}, options = {}) {
  if (params.enabled !== true) {
    return {
      ok: false,
      disabled: true,
      error: 'Web search is disabled in Settings → Files & Tools.',
    };
  }
  const rawUrl = String(params.url || '').trim();
  const maxChars = Math.max(
    500,
    Math.min(HARD_MAX_FETCH_CHARS, Math.floor(Number(params.maxChars) || DEFAULT_FETCH_MAX_CHARS)),
  );
  const bypassCache = params.bypassCache === true;
  const cacheKey = `${maxChars}|${rawUrl}`;

  if (!bypassCache) {
    const cached = getCacheEntry(fetchCache, cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  const fetchFn = options.fetchFn || fetch;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const check = await validateSafePublicUrl(currentUrl, options);
    if (!check.ok) {
      return { ok: false, url: rawUrl, error: check.error };
    }
    const targetUrl = check.url.toString();
    let resp;
    try {
      resp = await fetchWithTimeout(
        targetUrl,
        {
          method: 'GET',
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5',
            'Accept-Language': 'en-US,en;q=0.9',
          },
          redirect: 'manual',
        },
        timeoutMs,
        fetchFn,
      );
    } catch (err) {
      return {
        ok: false,
        url: targetUrl,
        error: `Failed to fetch page: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers && typeof resp.headers.get === 'function'
        ? resp.headers.get('location')
        : null;
      if (!loc) {
        return { ok: false, url: targetUrl, error: `Redirect (HTTP ${resp.status}) had no Location header.` };
      }
      if (hop === MAX_REDIRECT_HOPS) {
        return { ok: false, url: targetUrl, error: 'Too many redirects.' };
      }
      try {
        currentUrl = new URL(loc, targetUrl).toString();
      } catch {
        return { ok: false, url: targetUrl, error: 'Invalid redirect target URL.' };
      }
      continue;
    }

    const contentType = String(
      (resp.headers && typeof resp.headers.get === 'function'
        ? resp.headers.get('content-type')
        : '') || '',
    ).toLowerCase();

    if (
      contentType &&
      !contentType.includes('text/') &&
      !contentType.includes('html') &&
      !contentType.includes('json') &&
      !contentType.includes('xml')
    ) {
      return {
        ok: false,
        url: targetUrl,
        error: `Unsupported content type "${contentType.split(';')[0]}" (expected text, HTML, or JSON).`,
      };
    }

    const { text: rawBody, byteTruncated } = await readResponseTextCapped(resp, MAX_FETCH_BYTES);

    if (detectBotChallengeHtml(rawBody, resp.status)) {
      return {
        ok: false,
        url: targetUrl,
        blockedByBotCheck: true,
        error: `Site returned a bot check or access block (HTTP ${resp.status}). Try another search result.`,
      };
    }

    if (!resp.ok) {
      return {
        ok: false,
        url: targetUrl,
        error: `Page returned HTTP ${resp.status}.`,
      };
    }

    let out;
    if (contentType.includes('json') || contentType.includes('text/plain')) {
      const trimmed = rawBody.trim();
      const truncated = byteTruncated || trimmed.length > maxChars;
      const content =
        trimmed.length > maxChars
          ? `${trimmed.slice(0, maxChars).trimEnd()}\n... [truncated for context budget]`
          : trimmed;
      out = {
        ok: true,
        url: targetUrl,
        domain: safeDomainFromUrl(targetUrl),
        title: safeDomainFromUrl(targetUrl),
        content,
        truncated,
        charCount: content.length,
        cached: false,
      };
    } else {
      const extracted = htmlToReadableText(rawBody, maxChars);
      out = {
        ok: true,
        url: targetUrl,
        domain: safeDomainFromUrl(targetUrl),
        title: extracted.title || safeDomainFromUrl(targetUrl),
        content: extracted.text,
        truncated: byteTruncated || extracted.truncated,
        charCount: extracted.charCount,
        cached: false,
      };
    }

    setCacheEntry(fetchCache, cacheKey, out, MAX_FETCH_CACHE);
    return out;
  }

  return { ok: false, url: rawUrl, error: 'Too many redirects.' };
}

module.exports = {
  clearWebSearchCache,
  detectBotChallengeHtml,
  fetchWebpage,
  htmlToReadableText,
  isLoopbackEndpoint,
  isPrivateOrReservedIp,
  parseDuckDuckGoHtml,
  parseDuckDuckGoLite,
  performWebSearch,
  unwrapDuckDuckGoUrl,
  validateSafePublicUrl,
};
