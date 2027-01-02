'use strict';

const fs = require('node:fs');
const path = require('node:path');

const EFFORT_LEVELS = Object.freeze(['low', 'medium', 'high', 'xhigh']);
const VALID_EFFORT_SET = new Set(EFFORT_LEVELS);
const KNOWN_TEMPLATE_EFFORTS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

const EFFORT_FALLBACK_ORDER = Object.freeze({
  low: ['low', 'minimal', 'medium', 'high', 'xhigh'],
  medium: ['medium', 'high', 'low', 'xhigh', 'minimal'],
  high: ['high', 'xhigh', 'medium', 'max', 'low'],
  xhigh: ['xhigh', 'max', 'high', 'medium', 'low'],
});

/**
 * Per-level thinking token budget configuration for local llama-server models.
 * `low` intentionally keeps a short thinking budget (never disables thinking).
 * `xhigh` keeps a generous ceiling (85% of `max_tokens`) so models still close
 * `</think>` and emit a final answer instead of exhausting `max_tokens` inside thinking.
 */
const REASONING_BUDGET_DEFAULTS = Object.freeze({
  low: Object.freeze({
    tokens: 512,
    maxFraction: 0.4,
    minCap: 64,
    message: '\n\nI have thought through this briefly. Let me give a clear, concise answer now.',
  }),
  medium: Object.freeze({
    tokens: 2048,
    maxFraction: 0.55,
    minCap: 128,
    message: '\n\nI should wrap up my thinking now and provide a clear answer.',
  }),
  high: Object.freeze({
    tokens: 6144,
    maxFraction: 0.65,
    minCap: 256,
    message: '\n\nI should finish my analysis now and present my answer.',
  }),
  xhigh: Object.freeze({
    tokens: -1,
    maxFraction: 0.85,
    minCap: 512,
    message: '\n\nI have analyzed this thoroughly. Let me conclude my thinking and write the final answer now.',
  }),
});

function extractQuotedEffortWords(rawList) {
  if (!rawList) return [];
  const found = [];
  const seen = new Set();
  const re = /['"]([a-zA-Z0-9_-]+)['"]/g;
  let m;
  while ((m = re.exec(rawList)) !== null) {
    const word = m[1].trim().toLowerCase();
    if (KNOWN_TEMPLATE_EFFORTS.has(word) && !seen.has(word)) {
      seen.add(word);
      found.push(word);
    }
  }
  return found;
}

/**
 * Inspects a GGUF `tokenizer.chat_template` string and extracts compact
 * reasoning/effort capability flags used to map LowCon's 4-level effort slider
 * (`low | medium | high | xhigh`) onto native llama-server request fields.
 */
function detectEffortSupportFromTemplate(chatTemplate) {
  if (typeof chatTemplate !== 'string' || !chatTemplate.trim()) {
    return {
      supportsThinking: false,
      supportsReasoningEffort: false,
      supportsEnableThinking: false,
      supportsMediumEffort: false,
    };
  }

  // Strip Jinja comments so documentation text doesn't trigger false positives.
  const stripped = chatTemplate.replace(/\{#[\s\S]*?#\}/g, ' ');
  const supportsReasoningEffort = /\breasoning_effort\b/.test(stripped);
  const supportsEnableThinking = /\benable_thinking\b/.test(stripped);
  const supportsMediumEffort = /\bmedium_effort\b/.test(stripped);
  const supportsThinking =
    supportsReasoningEffort ||
    supportsEnableThinking ||
    supportsMediumEffort ||
    /<think>|<\/think>|<\|think\|>|<\|channel\|?>|reasoning_content/i.test(stripped);

  let allowedReasoningEfforts;
  if (supportsReasoningEffort) {
    const collected = [];
    const seen = new Set();
    const pushAll = (words) => {
      for (const w of words) {
        if (!seen.has(w)) {
          seen.add(w);
          collected.push(w);
        }
      }
    };

    // Pattern 1: `reasoning_effort not in ('xhigh', 'medium', 'low')` or `in [...]`
    const membershipRe = /reasoning_effort\s+(?:not\s+)?in\s*[(\[]([^)\]]+)[)\]]/gi;
    let m;
    while ((m = membershipRe.exec(stripped)) !== null) {
      pushAll(extractQuotedEffortWords(m[1]));
    }

    // Pattern 2: `reasoning_effort_map = {'low': 8, 'medium': 32, 'high': 256, 'xhigh': 512}`
    if (collected.length === 0) {
      const mapRe = /reasoning_effort_map\s*=\s*\{([^}]+)\}/gi;
      while ((m = mapRe.exec(stripped)) !== null) {
        const keyRe = /['"]([a-zA-Z0-9_-]+)['"]\s*:/g;
        let km;
        while ((km = keyRe.exec(m[1])) !== null) {
          const word = km[1].trim().toLowerCase();
          if (KNOWN_TEMPLATE_EFFORTS.has(word) && !seen.has(word)) {
            seen.add(word);
            collected.push(word);
          }
        }
      }
    }

    // Pattern 3: `if resolved_reasoning_effort == 'low'` style branches when no explicit allowlist exists
    if (collected.length === 0) {
      const branchRe = /reasoning_effort\s*==\s*['"]([a-zA-Z0-9_-]+)['"]/gi;
      while ((m = branchRe.exec(stripped)) !== null) {
        const word = m[1].trim().toLowerCase();
        if (KNOWN_TEMPLATE_EFFORTS.has(word) && !seen.has(word)) {
          seen.add(word);
          collected.push(word);
        }
      }
      // Only treat branch scanning as an exhaustive allowlist if the template raises on unsupported values.
      if (!/raise_exception/.test(stripped)) {
        collected.length = 0;
      }
    }

    if (collected.length > 0) {
      allowedReasoningEfforts = collected;
    }
  }

  let enableThinkingDefault;
  if (supportsEnableThinking) {
    if (
      /enable_thinking\s*\|\s*default\s*\(\s*false\b/i.test(stripped) ||
      /enable_thinking\s+if\s+enable_thinking\s+is\s+defined\s+else\s+false\b/i.test(stripped)
    ) {
      enableThinkingDefault = false;
    } else if (
      /enable_thinking\s*\|\s*default\s*\(\s*true\b/i.test(stripped) ||
      /enable_thinking\s+if\s+enable_thinking\s+is\s+defined\s+else\s+true\b/i.test(stripped) ||
      /enable_thinking\s+is\s+undefined\s+or\s+enable_thinking\s+is\s+true\b/i.test(stripped) ||
      /enable_thinking\s+is\s+defined\s+and\s+enable_thinking\s+is\s+false\b/i.test(stripped)
    ) {
      enableThinkingDefault = true;
    }
  }

  return {
    supportsThinking,
    supportsReasoningEffort,
    ...(allowedReasoningEfforts ? { allowedReasoningEfforts } : {}),
    supportsEnableThinking,
    ...(enableThinkingDefault !== undefined ? { enableThinkingDefault } : {}),
    supportsMediumEffort,
  };
}

/**
 * Clamps a LowCon effort level (`low | medium | high | xhigh`) to the closest
 * value accepted by a model's chat template, avoiding Jinja `raise_exception` HTTP 500s.
 */
function clampReasoningEffort(effortLevel, allowedEfforts) {
  if (!VALID_EFFORT_SET.has(effortLevel)) return undefined;
  if (!Array.isArray(allowedEfforts) || allowedEfforts.length === 0) {
    return effortLevel;
  }
  const normalized = new Set(
    allowedEfforts
      .filter((v) => typeof v === 'string')
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean),
  );
  if (normalized.size === 0 || normalized.has(effortLevel)) {
    return effortLevel;
  }
  const order = EFFORT_FALLBACK_ORDER[effortLevel] || [effortLevel];
  for (const candidate of order) {
    if (normalized.has(candidate)) {
      return candidate;
    }
  }
  return allowedEfforts[0];
}

/**
 * Maps a LowCon effort level onto native llama-server `/v1/chat/completions` parameters:
 * - `reasoning_effort` (only when supported, clamped to template allowlist)
 * - `reasoning_budget_tokens` + `reasoning_budget_message` (for thinking models)
 * - `chat_template_kwargs` (`enable_thinking: true` when template defaults false,
 *   and `medium_effort` boolean for Dory-style templates)
 *
 * `low` always preserves short thinking (never disables thinking).
 */
function buildLlamaServerEffortParams({ effortLevel, maxTokens, effortSupport }) {
  if (typeof effortLevel !== 'string' || !VALID_EFFORT_SET.has(effortLevel)) {
    return {};
  }

  const support = effortSupport || null;
  const result = {};

  // 1. Template-aware `reasoning_effort`
  if (!support) {
    result.reasoningEffort = effortLevel;
  } else if (support.supportsReasoningEffort) {
    const clamped = clampReasoningEffort(effortLevel, support.allowedReasoningEfforts);
    if (clamped) {
      result.reasoningEffort = clamped;
    }
  }

  // 2. Native llama-server thinking token budget (works across all thinking models)
  const shouldApplyBudget = !support || support.supportsThinking;
  if (shouldApplyBudget) {
    const cfg = REASONING_BUDGET_DEFAULTS[effortLevel];
    const safeMaxTokens =
      typeof maxTokens === 'number' && Number.isFinite(maxTokens) && maxTokens > 0
        ? Math.floor(maxTokens)
        : 4096;
    const proportionalCap = Math.max(16, Math.floor(safeMaxTokens * cfg.maxFraction));
    const budget = cfg.tokens === -1 ? proportionalCap : Math.min(cfg.tokens, proportionalCap);
    result.reasoningBudgetTokens = budget;
    if (cfg.message) {
      result.reasoningBudgetMessage = cfg.message;
    }
  }

  // 3. Template-specific `chat_template_kwargs`
  const kwargs = {};
  if (support && support.supportsEnableThinking && support.enableThinkingDefault === false) {
    // Models like Gemma 4 / Nemotron Bolt default enable_thinking=false.
    // Keep thinking enabled across all 4 levels (low uses short budget).
    kwargs.enable_thinking = true;
  }
  if (support && support.supportsMediumEffort) {
    // Dory 2.0 template toggles `{reasoning effort: efficient}` via `medium_effort`.
    kwargs.medium_effort = effortLevel === 'low' || effortLevel === 'medium';
  }
  if (Object.keys(kwargs).length > 0) {
    result.chatTemplateKwargs = kwargs;
  }

  return result;
}

const headerEffortCache = new Map();
const MAX_CACHE_ENTRIES = 64;

/**
 * Reads and caches `effortSupport` directly from a local GGUF file header so
 * cached workspace profiles work immediately without requiring a manual rescan.
 */
function inspectModelEffortSupport(modelPath, ggufScanner) {
  if (typeof modelPath !== 'string' || !modelPath.trim() || !ggufScanner?.parseGgufHeaderFromFile) {
    return null;
  }
  const resolved = path.resolve(modelPath.trim());
  let stat;
  try {
    stat = fs.statSync(resolved);
    if (!stat.isFile()) return null;
  } catch {
    return null;
  }

  const cacheKey = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  const cached = headerEffortCache.get(cacheKey);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.support;
  }

  try {
    const parsed = ggufScanner.parseGgufHeaderFromFile(resolved);
    const support = parsed?.effortSupport || detectEffortSupportFromTemplate(parsed?.chatTemplate);
    if (headerEffortCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = headerEffortCache.keys().next().value;
      if (oldestKey !== undefined) headerEffortCache.delete(oldestKey);
    }
    headerEffortCache.set(cacheKey, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      support,
    });
    return support;
  } catch {
    return null;
  }
}

function clearEffortSupportCache() {
  headerEffortCache.clear();
}

module.exports = {
  buildLlamaServerEffortParams,
  clampReasoningEffort,
  clearEffortSupportCache,
  detectEffortSupportFromTemplate,
  EFFORT_LEVELS,
  inspectModelEffortSupport,
  REASONING_BUDGET_DEFAULTS,
};
