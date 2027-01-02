import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import express from 'express';
import { createLocalLlmProxyRouter } from '../server/localLlmProxy';

const require = createRequire(import.meta.url);
const {
  buildLlamaServerEffortParams,
  clampReasoningEffort,
  detectEffortSupportFromTemplate,
  REASONING_BUDGET_DEFAULTS,
} = require('../desktop/localEffortControl.cjs') as {
  detectEffortSupportFromTemplate: (tpl?: string) => {
    supportsThinking: boolean;
    supportsReasoningEffort: boolean;
    allowedReasoningEfforts?: string[];
    supportsEnableThinking: boolean;
    enableThinkingDefault?: boolean;
    supportsMediumEffort: boolean;
  };
  clampReasoningEffort: (effort: string, allowed?: string[]) => string | undefined;
  buildLlamaServerEffortParams: (params: {
    effortLevel: string;
    maxTokens: number;
    effortSupport: ReturnType<typeof detectEffortSupportFromTemplate> | null;
  }) => {
    reasoningEffort?: string;
    reasoningBudgetTokens?: number;
    reasoningBudgetMessage?: string;
    chatTemplateKwargs?: Record<string, unknown>;
  };
  REASONING_BUDGET_DEFAULTS: Record<string, { tokens: number }>;
};

test('detectEffortSupportFromTemplate recognizes Qwen3.8/Bonsai/loyal-6gb allowlist without high', () => {
  const tpl = `
    {%- if enable_thinking is undefined or enable_thinking is true %}
      {%- set resolved_reasoning_effort = reasoning_effort|default('xhigh') %}
      {%- if resolved_reasoning_effort not in ('xhigh', 'medium', 'low') %}
        {{- raise_exception('Unexpected reasoning effort ' ~ reasoning_effort) }}
      {%- endif %}
    {%- endif %}
    {{- '<think>\\n' }}
  `;
  const support = detectEffortSupportFromTemplate(tpl);
  assert.equal(support.supportsThinking, true);
  assert.equal(support.supportsReasoningEffort, true);
  assert.deepEqual(support.allowedReasoningEfforts, ['xhigh', 'medium', 'low']);
  assert.equal(support.supportsEnableThinking, true);
  assert.equal(support.enableThinkingDefault, true);
  assert.equal(support.supportsMediumEffort, false);
});

test('detectEffortSupportFromTemplate recognizes Muse Glimmer reasoning_effort_map', () => {
  const tpl = `
    {%- set reasoning_effort = reasoning_effort | default('xhigh', true) -%}
    {%- set reasoning_effort_map = {'low': 8, 'medium': 32, 'high': 256, 'xhigh': 512} -%}
    {%- if not (reasoning_effort is string and reasoning_effort in reasoning_effort_map) -%}
      {{- raise_exception('Unsupported reasoning_effort') -}}
    {%- endif -%}
  `;
  const support = detectEffortSupportFromTemplate(tpl);
  assert.equal(support.supportsThinking, true);
  assert.equal(support.supportsReasoningEffort, true);
  assert.deepEqual(support.allowedReasoningEfforts, ['low', 'medium', 'high', 'xhigh']);
  assert.equal(support.supportsEnableThinking, false);
});

test('detectEffortSupportFromTemplate recognizes Gemma 4 enable_thinking default false', () => {
  const tpl = `
    {%- set enable_thinking = enable_thinking | default(false) -%}
    {%- if enable_thinking -%}{{- '<|think|>\\n' -}}{%- endif -%}
  `;
  const support = detectEffortSupportFromTemplate(tpl);
  assert.equal(support.supportsThinking, true);
  assert.equal(support.supportsReasoningEffort, false);
  assert.equal(support.supportsEnableThinking, true);
  assert.equal(support.enableThinkingDefault, false);
});

test('detectEffortSupportFromTemplate recognizes Dory 2.0 medium_effort flag', () => {
  const tpl = `
    {%- set enable_thinking = enable_thinking if enable_thinking is defined else True %}
    {%- set medium_effort = medium_effort if medium_effort is defined else False %}
    {%- if message.role == "user" and medium_effort %}
      {{- content + '\\n\\n{reasoning effort: efficient}' }}
    {%- endif %}
    {{- '<think>\\n' }}
  `;
  const support = detectEffortSupportFromTemplate(tpl);
  assert.equal(support.supportsThinking, true);
  assert.equal(support.supportsReasoningEffort, false);
  assert.equal(support.supportsEnableThinking, true);
  assert.equal(support.enableThinkingDefault, true);
  assert.equal(support.supportsMediumEffort, true);
});

test('detectEffortSupportFromTemplate ignores Jinja comments and plain ChatML', () => {
  const tpl = `{# reasoning_effort enable_thinking #}<|im_start|>user\n{{ content }}<|im_end|>`;
  const support = detectEffortSupportFromTemplate(tpl);
  assert.equal(support.supportsThinking, false);
  assert.equal(support.supportsReasoningEffort, false);
  assert.equal(support.supportsEnableThinking, false);
  assert.equal(support.supportsMediumEffort, false);
});

test('clampReasoningEffort prevents unsupported values from reaching strict templates', () => {
  assert.equal(clampReasoningEffort('high', ['xhigh', 'medium', 'low']), 'xhigh');
  assert.equal(clampReasoningEffort('medium', ['xhigh', 'medium', 'low']), 'medium');
  assert.equal(clampReasoningEffort('low', ['xhigh', 'medium', 'low']), 'low');
  assert.equal(clampReasoningEffort('xhigh', ['low', 'medium', 'high']), 'high');
  assert.equal(clampReasoningEffort('low', ['minimal', 'medium']), 'minimal');
});

test('buildLlamaServerEffortParams keeps short thinking on low and scales budgets upward', () => {
  const qwen35 = detectEffortSupportFromTemplate(
    `{%- if enable_thinking is defined and enable_thinking is false %}<think></think>{%- else %}<think>\n{%- endif %}`,
  );
  const low = buildLlamaServerEffortParams({ effortLevel: 'low', maxTokens: 8192, effortSupport: qwen35 });
  const med = buildLlamaServerEffortParams({ effortLevel: 'medium', maxTokens: 8192, effortSupport: qwen35 });
  const high = buildLlamaServerEffortParams({ effortLevel: 'high', maxTokens: 8192, effortSupport: qwen35 });
  const xhigh = buildLlamaServerEffortParams({ effortLevel: 'xhigh', maxTokens: 8192, effortSupport: qwen35 });

  assert.equal(low.reasoningEffort, undefined);
  assert.ok((low.reasoningBudgetTokens ?? 0) > 0, 'low must keep short thinking, never 0');
  assert.equal(low.reasoningBudgetTokens, REASONING_BUDGET_DEFAULTS.low.tokens);
  assert.ok((low.reasoningBudgetTokens ?? 0) < (med.reasoningBudgetTokens ?? 0));
  assert.ok((med.reasoningBudgetTokens ?? 0) < (high.reasoningBudgetTokens ?? 0));
  assert.ok((high.reasoningBudgetTokens ?? 0) < (xhigh.reasoningBudgetTokens ?? 0));
  assert.equal(xhigh.reasoningBudgetTokens, Math.floor(8192 * 0.85));
  assert.ok(low.reasoningBudgetMessage && low.reasoningBudgetMessage.length > 0);
  assert.ok(
    low.reasoningBudgetMessage.startsWith('\n\n'),
    'budget wrap-up message must start with a blank line so it never glues mid-word',
  );
  assert.ok(xhigh.reasoningBudgetMessage && xhigh.reasoningBudgetMessage.length > 0);
  assert.ok(xhigh.reasoningBudgetMessage.startsWith('\n\n'));
  assert.equal(low.chatTemplateKwargs, undefined);
});

test('buildLlamaServerEffortParams clamps budget proportionally when maxTokens is small', () => {
  const support = detectEffortSupportFromTemplate('<think>\n</think>');
  const low = buildLlamaServerEffortParams({ effortLevel: 'low', maxTokens: 512, effortSupport: support });
  const med = buildLlamaServerEffortParams({ effortLevel: 'medium', maxTokens: 512, effortSupport: support });
  const high = buildLlamaServerEffortParams({ effortLevel: 'high', maxTokens: 512, effortSupport: support });
  const xhigh = buildLlamaServerEffortParams({ effortLevel: 'xhigh', maxTokens: 512, effortSupport: support });
  assert.equal(low.reasoningBudgetTokens, 204);
  assert.equal(med.reasoningBudgetTokens, 281);
  assert.equal(high.reasoningBudgetTokens, 332);
  assert.equal(xhigh.reasoningBudgetTokens, 435);
});

test('buildLlamaServerEffortParams enables thinking on Gemma 4 and toggles medium_effort on Dory 2.0', () => {
  const gemma4 = detectEffortSupportFromTemplate(
    `{%- set enable_thinking = enable_thinking | default(false) -%}<|think|>`,
  );
  assert.deepEqual(
    buildLlamaServerEffortParams({ effortLevel: 'low', maxTokens: 4096, effortSupport: gemma4 }).chatTemplateKwargs,
    { enable_thinking: true },
  );
  assert.deepEqual(
    buildLlamaServerEffortParams({ effortLevel: 'xhigh', maxTokens: 4096, effortSupport: gemma4 }).chatTemplateKwargs,
    { enable_thinking: true },
  );

  const dory = detectEffortSupportFromTemplate(
    `{%- set enable_thinking = enable_thinking if enable_thinking is defined else True %}{%- set medium_effort = medium_effort if medium_effort is defined else False %}<think>`,
  );
  assert.deepEqual(
    buildLlamaServerEffortParams({ effortLevel: 'low', maxTokens: 4096, effortSupport: dory }).chatTemplateKwargs,
    { medium_effort: true },
  );
  assert.deepEqual(
    buildLlamaServerEffortParams({ effortLevel: 'medium', maxTokens: 4096, effortSupport: dory }).chatTemplateKwargs,
    { medium_effort: true },
  );
  assert.deepEqual(
    buildLlamaServerEffortParams({ effortLevel: 'high', maxTokens: 4096, effortSupport: dory }).chatTemplateKwargs,
    { medium_effort: false },
  );
  assert.deepEqual(
    buildLlamaServerEffortParams({ effortLevel: 'xhigh', maxTokens: 4096, effortSupport: dory }).chatTemplateKwargs,
    { medium_effort: false },
  );
});

test('buildLlamaServerEffortParams omits effort and budget fields for non-thinking models', () => {
  const plain = detectEffortSupportFromTemplate('<|im_start|>user\n{{ content }}<|im_end|>');
  assert.deepEqual(
    buildLlamaServerEffortParams({ effortLevel: 'high', maxTokens: 4096, effortSupport: plain }),
    {},
  );
});

test('HTTP proxy retries cleanly when upstream returns HTTP 500 Unexpected reasoning effort', async () => {
  let calls = 0;
  let secondBody: Record<string, unknown> | null = null;
  const fakeUpstream = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      calls += 1;
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      if (calls === 1) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            error: { message: 'Unexpected reasoning effort high. Supported types are xhigh, medium, and low.' },
          }),
        );
        return;
      }
      secondBody = parsed;
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          id: 'chatcmpl-test',
          object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        }),
      );
    });
  });

  await new Promise<void>((resolve) => fakeUpstream.listen(0, '127.0.0.1', resolve));
  const upstreamAddr = fakeUpstream.address();
  const upstreamPort = typeof upstreamAddr === 'object' && upstreamAddr ? upstreamAddr.port : 0;

  const app = express();
  app.use(express.json());
  app.use('/api/local-llm', createLocalLlmProxyRouter({ firstChunkTimeoutMs: 5000 }));
  const proxyServer = await new Promise<http.Server>((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const proxyAddr = proxyServer.address();
  const proxyPort = typeof proxyAddr === 'object' && proxyAddr ? proxyAddr.port : 0;

  try {
    const resp = await fetch(`http://127.0.0.1:${proxyPort}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: `http://127.0.0.1:${upstreamPort}/v1`,
        model: 'test-model',
        stream: false,
        max_tokens: 1024,
        reasoning_effort: 'high',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    assert.equal(resp.status, 200);
    assert.equal(calls, 2);
    assert.equal(secondBody?.reasoning_effort, undefined);
  } finally {
    await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
    await new Promise<void>((resolve) => fakeUpstream.close(() => resolve()));
  }
});
