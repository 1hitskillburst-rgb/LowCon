import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatView } from '../src/components/chat/ChatView';
import { ModelOriginIcon } from '../src/components/chat/ModelOriginIcon';
import { ModelsView } from '../src/components/views/ModelsView';
import { PinnedModelsSetting } from '../src/components/views/PinnedModelsSetting';
import { SettingsView } from '../src/components/views/SettingsView';
import { LOCAL_PROVIDER_PRESETS } from '../src/core/localProviders';
import {
  detectModelOrigin,
  extractGgufRepoDisplayName,
  filterVisibleLmModels,
  formatCleanModelName,
  isEmbeddingOrUtilityModelId,
  MODEL_ICON_OPTIONS,
  MODEL_SORT_OPTIONS,
  movePinnedModel,
  pickPreferredDefaultModelId,
  pinModelAt,
  reorderPinnedModels,
  resolveModelDisplayName,
  resolveModelEffortLevel,
  resolveModelOrigin,
  resolveModelSortOrder,
  sanitizeModelEffortOverrides,
  sanitizePinnedModels,
  setModelEffortOverride,
  sortAndPinLmModels,
  sortAndPinModelProfiles,
  togglePinnedModel,
  unpinModel,
} from '../src/core/modelNames';
import { assembleContext } from '../src/core/context';
import { createDefaultWorkspace, loadUnsealedWorkspace } from '../src/core/storage';
import { DiagnosticLogger } from '../src/core/privacy';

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

  // Clean GGUF repo path resolution for LowCon Runner & LM Studio
  assert.equal(
    resolveModelDisplayName('LowCon/LowCon1.3-4b/lowcon1.3-4b-Q8_0.gguf'),
    'LowCon 1.3 4B',
  );
  assert.equal(
    resolveModelDisplayName('lmstudio-community/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf'),
    'Qwen 3.5 9B',
  );
  assert.equal(
    extractGgufRepoDisplayName(
      'unsloth/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF/NVIDIA-Nemotron-3.5-Bolt-E4B-UD-Q4_K_XL.gguf',
    ),
    'NVIDIA-Nemotron-3.5-Bolt-E4B',
  );
  assert.equal(
    extractGgufRepoDisplayName(
      'ISTA-DASLab/Qwen3.8-27B-GSQ-RCO-GGUF/Qwen3.8-27B-GSQ-RCO-IQ2_XS.gguf',
    ),
    'Qwen3.8-27B-GSQ-RCO',
  );
});

test('pickPreferredDefaultModelId prioritizes newest LowCon version and falls back to first model', () => {
  assert.equal(
    pickPreferredDefaultModelId([
      'ISTA-DASLab/Qwen3.8-27B-GSQ-RCO-GGUF/Qwen3.8-27B-GSQ-RCO-IQ2_XS.gguf',
      'LowCon/LowCon1.2-4b/lowcon1.2-4b-Q8_0.gguf',
      'LowCon/LowCon1.3-4b/lowcon1.3-4b-Q8_0.gguf',
      'lmstudio-community/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf',
    ]),
    'LowCon/LowCon1.3-4b/lowcon1.3-4b-Q8_0.gguf',
  );
  assert.equal(
    pickPreferredDefaultModelId(['qwen/qwen3.5-9b', 'google/gemma-4-e2b']),
    'qwen/qwen3.5-9b',
  );
  assert.equal(pickPreferredDefaultModelId([]), '');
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
  assert.equal(detectModelOrigin({ modelId: 'model_ollama', backendType: 'ollama' }), 'ollama');
  assert.equal(detectModelOrigin({ modelId: 'model_lmstudio', backendType: 'lm_studio' }), 'lmstudio');
  assert.equal(detectModelOrigin({ modelId: 'qwen3:8b', backendType: 'ollama' }), 'qwen');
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

test('togglePinnedModel and sanitizePinnedModels maintain clean unique pin order', () => {
  assert.deepEqual(sanitizePinnedModels([' a ', 'a', '', 123, 'b']), ['a', 'b']);

  const first = togglePinnedModel([], 'qwen/qwen3-8b');
  assert.deepEqual(first, ['qwen/qwen3-8b']);

  const second = togglePinnedModel(first, 'lowcon1.2-4b');
  assert.deepEqual(second, ['qwen/qwen3-8b', 'lowcon1.2-4b']);

  const removed = togglePinnedModel(second, 'qwen/qwen3-8b');
  assert.deepEqual(removed, ['lowcon1.2-4b']);
});

test('sortAndPinLmModels keeps pinned models on top and sorts remainder by provider, size, best_fit, and name', () => {
  const models = [
    'bartowski/Meta-Llama-3.1-70B-Instruct',
    'qwen/qwen2.5-0.5b-instruct',
    'google/gemma-4-e2b',
    'lowcon1.2-4b',
    'qwen/qwen3-8b',
  ];

  assert.equal(resolveModelSortOrder('unknown'), 'default');
  assert.equal(MODEL_SORT_OPTIONS.length, 6);

  // Default order preserves server list when unpinned
  assert.deepEqual(sortAndPinLmModels(models, { sortOrder: 'default' }), models);

  // Pinned models always float to the top in pin priority order
  const pinnedDefault = sortAndPinLmModels(models, {
    pinnedModels: ['qwen/qwen3-8b', 'google/gemma-4-e2b'],
    sortOrder: 'default',
  });
  assert.deepEqual(pinnedDefault.slice(0, 2), ['qwen/qwen3-8b', 'google/gemma-4-e2b']);
  assert.deepEqual(pinnedDefault.slice(2), [
    'bartowski/Meta-Llama-3.1-70B-Instruct',
    'qwen/qwen2.5-0.5b-instruct',
    'lowcon1.2-4b',
  ]);

  // Size ascending puts known smaller models before 70B
  const sizeAsc = sortAndPinLmModels(models, { sortOrder: 'size_asc' });
  assert.equal(sizeAsc[0], 'qwen/qwen2.5-0.5b-instruct');
  assert.equal(sizeAsc[sizeAsc.length - 1], 'bartowski/Meta-Llama-3.1-70B-Instruct');

  // Size descending puts 70B first even while pinned stays above it
  const sizeDescPinned = sortAndPinLmModels(models, {
    pinnedModels: ['qwen/qwen2.5-0.5b-instruct'],
    sortOrder: 'size_desc',
  });
  assert.equal(sizeDescPinned[0], 'qwen/qwen2.5-0.5b-instruct');
  assert.equal(sizeDescPinned[1], 'bartowski/Meta-Llama-3.1-70B-Instruct');

  // Provider grouping groups Google, LowCon, Meta, Qwen alphabetically by origin label
  const byProvider = sortAndPinLmModels(models, { sortOrder: 'provider' });
  assert.deepEqual(
    byProvider.map((id) => resolveModelOrigin({ modelId: id, backendType: 'lm_studio' })),
    ['google', 'lowcon', 'meta', 'qwen', 'qwen'],
  );

  // Best-fit prefers local sweet-spot / LowCon models ahead of extreme 0.5B and 70B on 8K context
  const bestFit = sortAndPinLmModels(models, { sortOrder: 'best_fit', contextLimit: 8192 });
  assert.ok(bestFit.indexOf('lowcon1.2-4b') < bestFit.indexOf('bartowski/Meta-Llama-3.1-70B-Instruct'));
  assert.ok(bestFit.indexOf('qwen/qwen3-8b') < bestFit.indexOf('qwen/qwen2.5-0.5b-instruct'));

  // Profile sorting also respects pinning & sorting
  const ws = createDefaultWorkspace();
  const sortedProfiles = sortAndPinModelProfiles(ws.models, {
    pinnedModels: [ws.models[ws.models.length - 1].id],
    sortOrder: 'name',
  });
  assert.equal(sortedProfiles[0].id, ws.models[ws.models.length - 1].id);
});

test('SettingsView prefills editable model rename value and omits redundant pin/hide clutter', () => {
  const ws = createDefaultWorkspace();
  const rawModel = 'qwen-3.5-qweqw-qweqwe-qweqwe';
  const html = renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings: {
        ...ws.settings,
        connectedLmModels: [rawModel, 'lowcon1.2-4b'],
        selectedLmModel: rawModel,
        pinnedModels: ['lowcon1.2-4b'],
        modelSortOrder: 'best_fit',
      },
      models: ws.models,
      activeModel: ws.models[0],
      diagnosticEntries: [],
      isTestingConnection: false,
      initialCategory: 'inference',
      onUpdateSettings: () => {},
      onSwitchBackend: () => {},
      onTestLmStudioConnection: async () => {},
      onSelectLmModel: () => {},
      onLockVault: async () => ({ ok: true }),
      onClearDiagnostics: () => {},
    }),
  );

  // Prefills live value instead of leaving value="" with fainted placeholder
  assert.match(html, /data-testid="lm-model-alias-input"[^>]*value="Qwen 3\.5 Qweqw Qweqwe Qweqwe"/);
  assert.equal(html.includes('placeholder="Qwen 3.5 Qweqw Qweqwe Qweqwe"'), false);

  // Renders sort order controls with Best Fit active, without Settings pin/hide clutter
  assert.match(html, /data-testid="model-sort-best_fit"[^>]*aria-pressed="true"/);
  assert.match(html, /data-testid="model-sort-provider"/);
  assert.match(html, /data-testid="model-sort-size_asc"/);
  assert.equal(html.includes('data-testid="settings-pin-selected-model"'), false);
  assert.equal(html.includes('data-testid="settings-hide-selected-model"'), false);
  assert.equal(html.includes('data-testid="settings-pin-list"'), false);

  // Offline Mock is completely removed; all 6 local non-API providers appear instead
  assert.equal(html.includes('Offline Mock'), false);
  for (const provider of LOCAL_PROVIDER_PRESETS) {
    assert.ok(html.includes(`data-testid="provider-card-${provider.id}"`));
  }
});

test('isEmbeddingOrUtilityModelId & filterVisibleLmModels hide LM Studio embedding models and custom hidden IDs', () => {
  assert.equal(isEmbeddingOrUtilityModelId('text-embedding-nomic-embed-text-v1.5'), true);
  assert.equal(isEmbeddingOrUtilityModelId('nomic-embed-text:latest'), true);
  assert.equal(isEmbeddingOrUtilityModelId('BAAI/bge-large-en-v1.5'), true);
  assert.equal(isEmbeddingOrUtilityModelId('custom/chat-helper', 'embedding'), true);
  assert.equal(isEmbeddingOrUtilityModelId('lowcon1.2-4b'), false);
  assert.equal(isEmbeddingOrUtilityModelId('qwen3:8b'), false);

  const visible = filterVisibleLmModels(
    [
      'lowcon1.2-4b',
      'text-embedding-nomic-embed-text-v1.5',
      'nomic-ai/nomic-embed-text-v1.5-GGUF',
      'qwen/qwen3-8b',
      'google/gemma-4-e2b',
    ],
    ['qwen/qwen3-8b'],
  );
  assert.deepEqual(visible, ['lowcon1.2-4b', 'google/gemma-4-e2b']);
});

test('Offline Mock is removed from defaults, ModelsView, and migrated cleanly on loadUnsealedWorkspace', () => {
  const fresh = createDefaultWorkspace();
  assert.equal(fresh.settings.activeBackendType, 'lm_studio');
  assert.equal(
    fresh.models.some((m) => m.id === 'model_offline_mock' || (m.backendType as string) === 'mock'),
    false,
  );
  assert.ok(fresh.models.some((m) => m.backendType === 'ollama'));
  assert.ok(fresh.models.some((m) => m.backendType === 'llama_cpp'));

  const modelsHtml = renderToStaticMarkup(
    React.createElement(ModelsView, {
      models: fresh.models,
      activeModelId: fresh.activeModelId,
      workerStatus: {
        state: 'loaded',
        modelId: fresh.activeModelId,
        modelName: fresh.models[0].name,
        backend: 'lm_studio',
        contextLimit: 32768,
      },
      globalContextOverride: 8192,
      lmStudioEndpoint: fresh.settings.lmStudioEndpoint,
      onSelectActiveModel: () => {},
      onLoadModel: () => {},
      onUnloadModel: () => {},
      onAddModel: () => {},
      onUpdateModel: () => {},
      onRemoveModel: () => {},
    }),
  );
  assert.equal(modelsHtml.includes('Offline Mock'), false);
  assert.ok(modelsHtml.includes('Ollama'));
  assert.ok(modelsHtml.includes('llama.cpp'));

  // Simulate legacy localStorage workspace still holding model_offline_mock & cached embedding model
  const legacyStorage = new Map<string, string>();
  const origLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => legacyStorage.get(k) ?? null,
    setItem: (k: string, v: string) => legacyStorage.set(k, v),
    removeItem: (k: string) => legacyStorage.delete(k),
  };
  try {
    legacyStorage.set(
      'lowcon.workspace.v1',
      JSON.stringify({
        ...fresh,
        activeModelId: 'model_offline_mock',
        models: [
          {
            id: 'model_offline_mock',
            name: 'Offline Mock · Deterministic Local Harness',
            filePath: 'in-process://deterministic-mock',
            backendType: 'mock',
            architecture: 'qwen2',
            quantization: 'Deterministic',
            contextLimit: 131072,
            chatTemplate: 'ChatML',
            fileSizeBytes: 0,
          },
          fresh.models[0],
        ],
        settings: {
          ...fresh.settings,
          activeBackendType: 'mock',
          connectedLmModels: ['text-embedding-nomic-embed-text-v1.5', 'lowcon1.2-4b'],
          selectedLmModel: 'text-embedding-nomic-embed-text-v1.5',
        },
      }),
    );

    const { workspace: migrated } = loadUnsealedWorkspace(new DiagnosticLogger('disabled'));
    assert.equal(migrated.settings.activeBackendType, 'lm_studio');
    assert.equal(migrated.activeModelId, 'model_lmstudio');
    assert.equal(migrated.models.some((m) => m.id === 'model_offline_mock'), false);
    assert.ok(migrated.models.some((m) => m.backendType === 'ollama'));
    assert.deepEqual(migrated.settings.connectedLmModels, ['lowcon1.2-4b']);
    assert.equal(migrated.settings.selectedLmModel, 'lowcon1.2-4b');
  } finally {
    (globalThis as { localStorage?: unknown }).localStorage = origLocalStorage;
  }
});

test('movePinnedModel, reorderPinnedModels, pinModelAt, and unpinModel support arbitrary custom pin ordering', () => {
  const initial = ['alpha-7b', 'beta-14b', 'gamma-4b'];

  // Move up/down and clamp safely at boundaries
  assert.deepEqual(movePinnedModel(initial, 'beta-14b', 'up'), ['beta-14b', 'alpha-7b', 'gamma-4b']);
  assert.deepEqual(movePinnedModel(initial, 'beta-14b', 'down'), ['alpha-7b', 'gamma-4b', 'beta-14b']);
  assert.deepEqual(movePinnedModel(initial, 'alpha-7b', 'up'), initial);
  assert.deepEqual(movePinnedModel(initial, 'gamma-4b', 'down'), initial);
  assert.deepEqual(movePinnedModel(initial, 'missing-model', 'up'), initial);

  // Drag-and-drop arbitrary index reorder
  assert.deepEqual(reorderPinnedModels(initial, 2, 0), ['gamma-4b', 'alpha-7b', 'beta-14b']);
  assert.deepEqual(reorderPinnedModels(initial, 0, 2), ['beta-14b', 'gamma-4b', 'alpha-7b']);
  assert.deepEqual(reorderPinnedModels(initial, 0, 99), ['beta-14b', 'gamma-4b', 'alpha-7b']);

  // Pin at custom index / append / unpin without disturbing remaining order
  assert.deepEqual(pinModelAt(initial, 'delta-9b', 1), ['alpha-7b', 'delta-9b', 'beta-14b', 'gamma-4b']);
  assert.deepEqual(pinModelAt(initial, 'gamma-4b', 0), ['gamma-4b', 'alpha-7b', 'beta-14b']);
  assert.deepEqual(unpinModel(initial, 'beta-14b'), ['alpha-7b', 'gamma-4b']);

  // sortAndPinLmModels strictly honors custom pinned order regardless of sortOrder
  const customPinned = reorderPinnedModels(initial, 2, 0); // ['gamma-4b', 'alpha-7b', 'beta-14b']
  const sorted = sortAndPinLmModels(['zeta-70b', 'alpha-7b', 'beta-14b', 'gamma-4b', 'aardvark-1b'], {
    pinnedModels: customPinned,
    sortOrder: 'name',
  });
  assert.deepEqual(sorted, ['gamma-4b', 'alpha-7b', 'beta-14b', 'aardvark-1b', 'zeta-70b']);
});

test('PinnedModelsSetting and ChatView render custom pin controls and clean Memory toggle label', () => {
  const pinHtml = renderToStaticMarkup(
    React.createElement(PinnedModelsSetting, {
      pinnedModels: ['qwen/qwen3-8b', 'google/gemma-4-e2b'],
      availableModels: ['qwen/qwen3-8b', 'google/gemma-4-e2b', 'lowcon1.3-4b'],
      activeBackendType: 'lm_studio',
      onChangePinnedModels: () => {},
    }),
  );
  assert.ok(pinHtml.includes('data-testid="pinned-models-list"'));
  assert.ok(pinHtml.includes('data-testid="pinned-move-up-qwen/qwen3-8b"'));
  assert.ok(pinHtml.includes('data-testid="pinned-move-down-qwen/qwen3-8b"'));
  assert.ok(pinHtml.includes('data-testid="pinned-remove-qwen/qwen3-8b"'));
  assert.ok(pinHtml.includes('data-testid="settings-pin-model-lowcon1.3-4b"'));
  assert.ok(pinHtml.includes('LowCon 1.3 4B'));

  // Split active vs offline pins so "Pinned order" always matches the active model picker 1:1
  const splitPinHtml = renderToStaticMarkup(
    React.createElement(PinnedModelsSetting, {
      pinnedModels: [
        'google/gemma-4-12b-qat',
        'unsloth/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF/NVIDIA-Nemotron-3.5-Bolt-E4B-UD-Q4_K_XL.gguf',
        'qwen/qwen3.5-9b',
      ],
      availableModels: [
        'unsloth/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF/NVIDIA-Nemotron-3.5-Bolt-E4B-UD-Q4_K_XL.gguf',
      ],
      activeBackendType: 'lowcon_local',
      onChangePinnedModels: () => {},
    }),
  );
  assert.ok(splitPinHtml.includes('data-testid="offline-pinned-models"'));
  assert.ok(splitPinHtml.includes('Other backends / offline'));
  assert.ok(splitPinHtml.includes('data-testid="pinned-models-clear-offline"'));
  assert.ok(splitPinHtml.includes('data-testid="pinned-model-item-unsloth/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF/NVIDIA-Nemotron-3.5-Bolt-E4B-UD-Q4_K_XL.gguf"'));
  assert.ok(splitPinHtml.includes('data-testid="offline-pinned-item-google/gemma-4-12b-qat"'));

  const ws = createDefaultWorkspace();
  const session = ws.sessions[0];
  const activeModel = ws.models[0];
  const assembled = assembleContext(
    {
      coreInstruction: 'Helpful assistant.',
      pinnedFacts: [],
      retrievedMemories: [],
      summaries: [],
      conversationTurns: [],
      currentUserMessage: '',
    },
    {
      modelContextLimit: 8192,
      outputReservePct: 20,
      safetyMarginPct: 5,
    },
  );
  const chatHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      mode: 'chat',
      session,
      activeModel,
      models: ws.models,
      connectedLmModels: ['lowcon1.3-4b', 'qwen/qwen3-8b'],
      selectedLmModel: 'lowcon1.3-4b',
      pinnedModels: ['lowcon1.3-4b'],
      assembled,
      effortLevel: 'high',
      composerText: '',
      memoryRetrievalEnabled: true,
      isGenerating: false,
      hoveredSegment: null,
      onHoverSegment: () => {},
      onSelectModel: () => {},
      onSelectLmModel: () => {},
      onChangeEffortLevel: () => {},
      onComposerTextChange: () => {},
      onToggleMemoryRetrieval: () => {},
      onSendMessage: () => {},
      onStopGeneration: () => {},
      onSummarizeSession: () => {},
      onReviewSummaries: () => {},
      onOpenSources: () => {},
      onSaveAsNote: () => {},
    }),
  );
  // Memory toggle reads just "Memory" (no "Memory on" / "Memory off"), preserves aria-pressed, and has no persistent active box
  assert.match(chatHtml, /data-testid="composer-memory-toggle"[^>]*aria-pressed="true"/);
  assert.ok(chatHtml.includes('>Memory<'));
  assert.equal(chatHtml.includes('Memory on'), false);
  assert.equal(chatHtml.includes('Memory off'), false);
  assert.equal(chatHtml.includes('bg-[var(--lc-accent)]/12'), false);
  // Effort flyout is not rendered before opening/hovering a model
  assert.equal(chatHtml.includes('data-testid="composer-effort-flyout"'), false);
});

test('per-model effort helpers default every model to medium and remember custom selections independently', () => {
  // Any model without a saved override defaults to medium
  assert.equal(resolveModelEffortLevel('lowcon1.3-4b', undefined), 'medium');
  assert.equal(resolveModelEffortLevel('qwen/qwen3-8b', {}), 'medium');

  // Selecting a different effort for one model remembers it without affecting other models
  let overrides = setModelEffortOverride(undefined, 'lowcon1.3-4b', 'xhigh');
  assert.equal(resolveModelEffortLevel('lowcon1.3-4b', overrides), 'xhigh');
  assert.equal(resolveModelEffortLevel('qwen/qwen3-8b', overrides), 'medium');

  overrides = setModelEffortOverride(overrides, 'qwen/qwen3-8b', 'low');
  assert.equal(resolveModelEffortLevel('lowcon1.3-4b', overrides), 'xhigh');
  assert.equal(resolveModelEffortLevel('qwen/qwen3-8b', overrides), 'low');
  assert.equal(resolveModelEffortLevel('google/gemma-4-e2b', overrides), 'medium');

  // Sanitizer drops invalid entries cleanly
  assert.deepEqual(
    sanitizeModelEffortOverrides({
      'lowcon1.3-4b': 'high',
      'bad-model': 'turbo',
      '': 'low',
    }),
    { 'lowcon1.3-4b': 'high' },
  );
});

