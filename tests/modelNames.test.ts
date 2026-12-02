import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ModelOriginIcon } from '../src/components/chat/ModelOriginIcon';
import {
  detectModelOrigin,
  formatCleanModelName,
  MODEL_ICON_OPTIONS,
  resolveModelDisplayName,
  resolveModelOrigin,
} from '../src/core/modelNames';

test('formatCleanModelName cleans publisher prefixes, noisy suffixes, and parameter tags', () => {
  assert.equal(formatCleanModelName('google/gemma-4-e2b'), 'Gemma 4 2B');
  assert.equal(formatCleanModelName('google/gemma-4-e4b-it'), 'Gemma 4 4B');
  assert.equal(formatCleanModelName('qwen2.5-7b-instruct'), 'Qwen 2.5 7B');
  assert.equal(formatCleanModelName('lmstudio-community/Meta-Llama-3.1-8B-Instruct-GGUF'), 'Llama 3.1 8B');
  assert.equal(formatCleanModelName('openai/gpt-oss-20b'), 'GPT OSS 20B');
  assert.equal(formatCleanModelName('lowcon1-4b'), 'LowCon 1.0 4B');
  assert.equal(formatCleanModelName('bartowski/DeepSeek-R1-Distill-Qwen-14B-Q4_K_M'), 'DeepSeek R1 Distill Qwen 14B Q4_K_M');
});

test('resolveModelDisplayName prefers user custom alias and falls back to auto-cleaned name', () => {
  const aliases = {
    'google/gemma-4-e2b': 'Gemma4 2B',
    'blank/model': '   ',
  };

  assert.equal(resolveModelDisplayName('google/gemma-4-e2b', aliases), 'Gemma4 2B');
  assert.equal(resolveModelDisplayName('blank/model', aliases), 'Model');
  assert.equal(resolveModelDisplayName('qwen/qwen3-8b', aliases), 'Qwen 3 8B');
});

test('detectModelOrigin identifies base model family across fine-tunes, architectures, and unknown fallbacks', () => {
  assert.equal(detectModelOrigin({ modelId: 'google/gemma-4-e2b' }), 'google');
  assert.equal(detectModelOrigin({ modelId: 'unsloth/gemma-3-4b-it-GGUF' }), 'google');
  assert.equal(detectModelOrigin({ modelId: 'qwen/qwen2.5-7b-instruct' }), 'qwen');
  assert.equal(detectModelOrigin({ modelId: 'bartowski/DeepSeek-R1-Distill-Qwen-14B-Q4_K_M' }), 'qwen');
  assert.equal(detectModelOrigin({ modelId: 'lmstudio-community/Meta-Llama-3.1-8B-Instruct-GGUF' }), 'meta');
  assert.equal(detectModelOrigin({ modelId: 'thinking-machines/Inkling-2-Mini' }), 'inkling');
  assert.equal(detectModelOrigin({ modelId: 'lowcon1-4b' }), 'lowcon');
  assert.equal(detectModelOrigin({ architecture: 'mistral' }), 'mistral');
  assert.equal(detectModelOrigin({ modelId: 'custom/unknown-model-v1' }), 'default');
  assert.equal(detectModelOrigin({ backendType: 'mock', architecture: 'qwen2' }), 'default');
});

test('resolveModelOrigin honors custom overrides (generic, ChatGPT, Claude) and falls back to auto-detection', () => {
  const overrides = {
    'google/gemma-4-12b-qat': 'anthropic' as const,
    'qwen/qwen2.5-7b-instruct': 'openai' as const,
    'custom/local-model': 'generic_spark' as const,
  };

  assert.equal(
    resolveModelOrigin({ modelId: 'google/gemma-4-12b-qat', backendType: 'lm_studio' }, overrides),
    'anthropic',
  );
  assert.equal(
    resolveModelOrigin({ modelId: 'qwen/qwen2.5-7b-instruct', backendType: 'lm_studio' }, overrides),
    'openai',
  );
  assert.equal(
    resolveModelOrigin({ modelId: 'custom/local-model', backendType: 'lm_studio' }, overrides),
    'generic_spark',
  );
  assert.equal(
    resolveModelOrigin({ modelId: 'google/gemma-4-e2b', backendType: 'lm_studio' }, overrides),
    'google',
  );
});

test('detectModelOrigin identifies newly added AI labs including NVIDIA, Kimi, xAI, Grok, Cohere, Hugging Face, Perplexity, Zhipu, MiniMax, IBM, 01.AI, Ollama, LM Studio, Apple, Amazon, Groq, and Liquid AI', () => {
  assert.equal(detectModelOrigin({ modelId: 'nvidia/Llama-3.1-Nemotron-70B-Instruct' }), 'nvidia');
  assert.equal(detectModelOrigin({ modelId: 'moonshotai/Kimi-K2-Instruct' }), 'kimi');
  assert.equal(detectModelOrigin({ modelId: 'xai-org/grok-2' }), 'grok');
  assert.equal(detectModelOrigin({ modelId: 'xai/custom-model' }), 'xai');
  assert.equal(detectModelOrigin({ modelId: 'CohereForAI/c4ai-command-r-plus' }), 'cohere');
  assert.equal(detectModelOrigin({ modelId: 'HuggingFaceTB/SmolLM2-1.7B-Instruct' }), 'huggingface');
  assert.equal(detectModelOrigin({ modelId: 'perplexity-ai/r1-1776' }), 'perplexity');
  assert.equal(detectModelOrigin({ modelId: 'THUDM/glm-4-9b-chat' }), 'zhipu');
  assert.equal(detectModelOrigin({ modelId: 'MiniMaxAI/MiniMax-M1-80k' }), 'minimax');
  assert.equal(detectModelOrigin({ modelId: 'ibm-granite/granite-3.1-8b-instruct' }), 'ibm');
  assert.equal(detectModelOrigin({ modelId: '01-ai/Yi-1.5-9B-Chat' }), 'yi');
  assert.equal(detectModelOrigin({ modelId: 'ollama/custom-local' }), 'ollama');
  assert.equal(detectModelOrigin({ modelId: 'lmstudio-community/custom-local' }), 'lmstudio');
  assert.equal(detectModelOrigin({ modelId: 'apple/OpenELM-3B-Instruct' }), 'apple');
  assert.equal(detectModelOrigin({ modelId: 'amazon/nova-pro-v1' }), 'amazon');
  assert.equal(detectModelOrigin({ modelId: 'groq/compound-beta' }), 'groq');
  assert.equal(detectModelOrigin({ modelId: 'LiquidAI/LFM2-1.2B' }), 'liquid');
});

test('ModelOriginIcon renders all MODEL_ICON_OPTIONS from official brand SVG catalog and Lucide icons', () => {
  assert.ok(MODEL_ICON_OPTIONS.filter((o) => o.group === 'generic').length === 3);
  assert.ok(MODEL_ICON_OPTIONS.filter((o) => o.group === 'provider').length >= 27);
  for (const opt of MODEL_ICON_OPTIONS) {
    const html = renderToStaticMarkup(React.createElement(ModelOriginIcon, { origin: opt.id, size: 14 }));
    assert.ok(html.includes(`data-testid="model-origin-icon-${opt.id}"`));
    assert.ok(html.includes('<svg'));
  }
});
