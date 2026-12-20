import { isLocalEndpoint } from './privacy';
import type { WebSearchSettings } from './types';

export interface WebSearchResultItem {
  title: string;
  url: string;
  domain: string;
  snippet: string;
}

export interface WebSearchApiResponse {
  ok: boolean;
  query?: string;
  providerUsed?: string;
  fallbackUsed?: boolean;
  fallbackReason?: string;
  botCheckDetected?: boolean;
  cached?: boolean;
  disabled?: boolean;
  error?: string;
  results: WebSearchResultItem[];
}

export interface FetchWebpageApiResponse {
  ok: boolean;
  url?: string;
  domain?: string;
  title?: string;
  content?: string;
  truncated?: boolean;
  charCount?: number;
  cached?: boolean;
  blockedByBotCheck?: boolean;
  disabled?: boolean;
  error?: string;
}

export const DEFAULT_WEB_SEARCH_SETTINGS: WebSearchSettings = {
  enabled: false,
  provider: 'duckduckgo',
  searxngEndpoint: '',
  allowPageFetch: true,
};

export function resolveWebSearchSettings(raw?: Partial<WebSearchSettings>): WebSearchSettings {
  return {
    enabled: raw?.enabled === true,
    provider: raw?.provider === 'searxng' ? 'searxng' : 'duckduckgo',
    searxngEndpoint: typeof raw?.searxngEndpoint === 'string' ? raw.searxngEndpoint.trim() : '',
    allowPageFetch: raw?.allowPageFetch !== false,
  };
}

export async function runWebSearchApi(
  query: string,
  settings: WebSearchSettings,
  options?: { maxResults?: number; bypassCache?: boolean },
): Promise<WebSearchApiResponse> {
  if (!settings.enabled) {
    return {
      ok: false,
      disabled: true,
      error: 'Web search is disabled in Settings → Files & Tools.',
      results: [],
    };
  }
  if (settings.provider === 'searxng' && !isLocalEndpoint(settings.searxngEndpoint)) {
    return {
      ok: false,
      providerUsed: 'searxng',
      error:
        'Local SearXNG endpoint must be a loopback URL (e.g. http://127.0.0.1:8888) with no credentials.',
      results: [],
    };
  }
  try {
    const resp = await fetch('/api/web/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: true,
        query,
        maxResults: options?.maxResults ?? 5,
        provider: settings.provider,
        searxngEndpoint: settings.searxngEndpoint,
        bypassCache: options?.bypassCache === true,
      }),
    });
    const data = (await resp.json().catch(() => null)) as WebSearchApiResponse | null;
    if (!data || typeof data !== 'object') {
      return {
        ok: false,
        error: `Web search request failed (HTTP ${resp.status}).`,
        results: [],
      };
    }
    return {
      ...data,
      results: Array.isArray(data.results) ? data.results : [],
    };
  } catch (err) {
    return {
      ok: false,
      error: `Could not reach LowCon backend for web search: ${
        err instanceof Error ? err.message : String(err)
      }`,
      results: [],
    };
  }
}

export async function fetchWebpageApi(
  url: string,
  settings: WebSearchSettings,
  options?: { maxChars?: number; bypassCache?: boolean },
): Promise<FetchWebpageApiResponse> {
  if (!settings.enabled || !settings.allowPageFetch) {
    return {
      ok: false,
      disabled: true,
      error: !settings.enabled
        ? 'Web search is disabled in Settings → Files & Tools.'
        : 'Webpage reading is disabled in Settings → Files & Tools.',
    };
  }
  try {
    const resp = await fetch('/api/web/fetch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: true,
        url,
        maxChars: options?.maxChars ?? 5000,
        bypassCache: options?.bypassCache === true,
      }),
    });
    const data = (await resp.json().catch(() => null)) as FetchWebpageApiResponse | null;
    if (!data || typeof data !== 'object') {
      return {
        ok: false,
        error: `Webpage fetch failed (HTTP ${resp.status}).`,
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      error: `Could not reach LowCon backend to fetch page: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }
}

export async function clearWebSearchCacheApi(): Promise<boolean> {
  try {
    const resp = await fetch('/api/web/clear-cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    return resp.ok;
  } catch {
    return false;
  }
}
