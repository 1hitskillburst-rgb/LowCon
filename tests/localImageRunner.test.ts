import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import express from 'express';
import { createLocalImageRouter } from '../server/localLlmProxy';
import { LibraryView } from '../src/components/views/LibraryView';
import {
  computeAspectMatchedDimensions,
  GENERATE_IMAGE_TOOL_NAME,
  hasExplicitImageEditIntent,
  parseGenerateImageArgs,
  resolveAutoImageDefaults,
  resolveEffectiveImageModelConfig,
  sanitizeLocalImageSettings,
} from '../src/core/localImage';
import { selectToolsForPromptBudget } from '../src/core/tier1Tools';
import { isWorkspaceOverlayTab, resolveNavigationTransition } from '../src/core/workspaceOverlay';

const require = createRequire(import.meta.url);
const localImageRunner = require('../desktop/localImageRunner.cjs');

test('localImageRunner classifies files, auto-pairs Qwen-Image-2.1 with reused LLM text encoder, and detects Turbo', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-img-scan-'));
  const imgDir = path.join(tmpRoot, 'image-models');
  const llmDir = path.join(tmpRoot, 'llm-models');
  fs.mkdirSync(path.join(imgDir, 'qwen'), { recursive: true });
  fs.mkdirSync(llmDir, { recursive: true });

  const ditFile = path.join(imgDir, 'qwen', 'qwen-image-2.1-turbo-Q4_K_M.gguf');
  const vaeFile = path.join(imgDir, 'qwen', 'qwen_image_2.1_vae_bf16.safetensors');
  const sdxlFile = path.join(imgDir, 'realistic_sdxl_v1.safetensors');
  const teFile = path.join(llmDir, 'Qwen3-VL-8B-Instruct-Q4_K_M.gguf');
  const mmprojFile = path.join(llmDir, 'mmproj-Qwen3-VL-8B-f16.gguf');

  for (const f of [ditFile, vaeFile, sdxlFile, teFile, mmprojFile]) {
    fs.writeFileSync(f, Buffer.alloc(128, 1));
  }

  try {
    const res = localImageRunner.scanLocalImageModels({
      imageModelsDir: imgDir,
      llmModelsDir: llmDir,
    });
    assert.equal(res.ok, true);
    assert.equal(res.models.length, 2);

    const qwenModel = res.models.find((m: { filename: string }) => m.filename.includes('qwen-image-2.1'));
    assert.ok(qwenModel);
    assert.equal(qwenModel.kind, 'diffusion');
    assert.equal(qwenModel.isTurbo, true);
    assert.equal(qwenModel.defaultSteps, 8);
    assert.equal(qwenModel.defaultSigmas, 'qwen-image-2.1-turbo');
    assert.equal(qwenModel.textEncoderPath, path.resolve(teFile));
    assert.equal(qwenModel.textEncoderSource, 'llm_dir');
    assert.equal(qwenModel.vaePath, path.resolve(vaeFile));

    const sdxl = res.models.find((m: { filename: string }) => m.filename.includes('sdxl'));
    assert.ok(sdxl);
    assert.equal(sdxl.kind, 'checkpoint');
    assert.equal(sdxl.needsTextEncoder, false);

    // mmproj must never show up as a text encoder, and should classify as vision_projector
    assert.equal(
      res.textEncoders.some((te: { filename: string }) => te.filename.includes('mmproj')),
      false,
    );
    assert.equal(
      res.visionProjectors.some((vp: { filename: string }) => vp.filename.includes('mmproj')),
      true,
    );
    assert.equal(qwenModel.visionProjectorPath, path.resolve(mmprojFile));
    assert.equal(qwenModel.visionProjectorSource, 'llm_dir');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('localImageRunner enforces loopback-only sd-server args, reload check, and payload clamping', () => {
  const args = localImageRunner.buildSdServerArgs({
    port: 8368,
    modelPath: 'C:/models/qwen-image-2.1-Q4_K_M.gguf',
    kind: 'diffusion',
    textEncoderPath: 'C:/models/Qwen3-VL-8B-Instruct-Q4_K_M.gguf',
    vaePath: 'C:/models/qwen_image_2.1_vae_bf16.safetensors',
    diffusionFlashAttn: true,
    offloadTextEncoderToCpu: true,
    vaeTiling: true,
    threads: 8,
  });

  assert.deepEqual(args.slice(0, 4), ['--listen-ip', '127.0.0.1', '--listen-port', '8368']);
  assert.ok(args.includes('--diffusion-model'));
  assert.ok(args.includes('--llm'));
  assert.ok(args.includes('--vae'));
  assert.ok(args.includes('--diffusion-fa'));
  assert.ok(args.includes('--offload-to-cpu'));
  assert.ok(args.includes('--vae-tiling'));
  assert.ok(args.includes('-t'));

  const ckptArgs = localImageRunner.buildSdServerArgs({
    port: 8369,
    modelPath: 'C:/models/sdxl.safetensors',
    kind: 'checkpoint',
  });
  assert.ok(ckptArgs.includes('-m'));
  assert.equal(ckptArgs.includes('--diffusion-model'), false);

  const built = localImageRunner.buildTxt2ImgPayload({
    prompt: 'a neon wolf',
    width: 1000,
    height: 3000,
    steps: 250,
    cfgScale: 1.0,
    seed: 42,
    sigmas: 'qwen-image-2.1-turbo',
  });
  assert.equal(built.width, 1024); // snapped to 64
  assert.equal(built.height, 2048); // clamped to 2048
  assert.equal(built.steps, 100); // clamped
  assert.equal(built.sigmas, 'qwen-image-2.1-turbo');

  // Unsafe sigmas stripped
  const safeSigmas = localImageRunner.buildTxt2ImgPayload({
    prompt: 'ok',
    sigmas: 'bad; rm -rf /',
  });
  assert.equal(safeSigmas.sigmas, '');

  const running = {
    status: 'ready',
    child: {},
    port: 8368,
    modelPath: 'a.gguf',
    kind: 'diffusion',
    textEncoderPath: 'te.gguf',
    vaePath: 'vae.safetensors',
    diffusionFlashAttn: true,
    offloadTextEncoderToCpu: false,
    vaeTiling: true,
    threads: null,
  };
  assert.equal(
    localImageRunner.shouldReloadImageServer(running, {
      modelPath: 'a.gguf',
      kind: 'diffusion',
      textEncoderPath: 'te.gguf',
      vaePath: 'vae.safetensors',
      diffusionFlashAttn: true,
      offloadTextEncoderToCpu: false,
      vaeTiling: true,
      threads: null,
    }),
    false,
  );
  assert.equal(
    localImageRunner.shouldReloadImageServer(running, {
      modelPath: 'a.gguf',
      kind: 'diffusion',
      textEncoderPath: 'te2.gguf',
      vaePath: 'vae.safetensors',
      diffusionFlashAttn: true,
      offloadTextEncoderToCpu: false,
      vaeTiling: true,
      threads: null,
    }),
    true,
  );
});

test('localImageRunner isolates library by account, prevents traversal, and saves cleanly to project folder', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-img-lib-'));
  const libRoot = path.join(tmpRoot, 'generated-images');
  const projectRoot = path.join(tmpRoot, 'project');
  fs.mkdirSync(projectRoot, { recursive: true });

  try {
    const fakePng = Buffer.alloc(128, 7);
    const savedDefault = localImageRunner.saveGeneratedImagePng({
      accountId: 'default',
      pngBuffer: fakePng,
      prompt: 'default secret cat',
      width: 1024,
      height: 1024,
      steps: 8,
      cfgScale: 1,
      seed: 123,
      modelName: 'Qwen-Image-2.1',
      overrideRoot: libRoot,
    });
    const savedTest = localImageRunner.saveGeneratedImagePng({
      accountId: 'test',
      pngBuffer: fakePng,
      prompt: 'test dog',
      width: 512,
      height: 512,
      steps: 8,
      cfgScale: 1,
      seed: 456,
      modelName: 'Qwen-Image-2.1',
      overrideRoot: libRoot,
    });

    assert.equal(localImageRunner.listGeneratedImages('default', libRoot).length, 1);
    assert.equal(localImageRunner.listGeneratedImages('test', libRoot).length, 1);
    assert.equal(localImageRunner.listGeneratedImages('default', libRoot)[0].prompt, 'default secret cat');
    assert.equal(localImageRunner.listGeneratedImages('test', libRoot)[0].prompt, 'test dog');

    // Traversal rejected
    assert.equal(localImageRunner.getGeneratedImagePath('test', '../default/' + savedDefault.id, libRoot), null);
    assert.equal(
      localImageRunner.saveGeneratedImageToProject({
        accountId: 'test',
        imageId: savedTest.id,
        projectRootDir: projectRoot,
        relativePath: '../escape.png',
        overrideRoot: libRoot,
      }).ok,
      false,
    );

    const copyRes = localImageRunner.saveGeneratedImageToProject({
      accountId: 'test',
      imageId: savedTest.id,
      projectRootDir: projectRoot,
      relativePath: 'assets/hero.png',
      overrideRoot: libRoot,
    });
    assert.equal(copyRes.ok, true);
    assert.ok(fs.existsSync(path.join(projectRoot, 'assets', 'hero.png')));

    const delRes = localImageRunner.deleteGeneratedImage('test', savedTest.id, libRoot);
    assert.equal(delRes.ok, true);
    assert.equal(localImageRunner.listGeneratedImages('test', libRoot).length, 0);
    assert.equal(localImageRunner.listGeneratedImages('default', libRoot).length, 1);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('selectReleaseAssets and validateHfRepoId pick valid Windows CUDA assets and reject bad repos', () => {
  const assets = [
    { name: 'sd-master-abc-bin-win-cuda12-x64.zip', size: 100 },
    { name: 'cudart-sd-bin-win-cu12-x64.zip', size: 200 },
    { name: 'sd-master-abc-bin-win-vulkan-x64.zip', size: 80 },
  ];
  const nvidiaPick = localImageRunner.selectReleaseAssets(assets, 'win32', 'x64', true);
  assert.equal(nvidiaPick.variant, 'cuda');
  assert.equal(nvidiaPick.assets.length, 2);

  const nonNvidiaPick = localImageRunner.selectReleaseAssets(assets, 'win32', 'x64', false);
  assert.equal(nonNvidiaPick.variant, 'vulkan');
  assert.equal(nonNvidiaPick.assets.length, 1);

  assert.equal(localImageRunner.validateHfRepoId('unsloth/Qwen-Image-2.1-GGUF'), 'unsloth/Qwen-Image-2.1-GGUF');
  assert.equal(
    localImageRunner.validateHfRepoId('https://huggingface.co/chatrlabs/Qwen-Image-2.1-Uncensored-Omni-Quantized/'),
    'chatrlabs/Qwen-Image-2.1-Uncensored-Omni-Quantized',
  );
  assert.equal(localImageRunner.validateHfRepoId('../evil/repo'), null);
  assert.equal(localImageRunner.validateHfRepoId('not-a-repo'), null);
});

test('generate_image tool, storage sanitization, navigation, and Express routes work end-to-end', async () => {
  const sanitized = sanitizeLocalImageSettings({
    enabled: true,
    defaultWidth: 1000,
    defaultHeight: 5000,
    defaultSteps: 0,
    defaultCfgScale: 99,
  });
  assert.equal(sanitized.enabled, true);
  assert.equal(sanitized.defaultWidth, 1024);
  assert.equal(sanitized.defaultHeight, 2048);
  assert.equal(sanitized.defaultSteps, 1);
  assert.equal(sanitized.defaultCfgScale, 30);

  const parsed = parseGenerateImageArgs(JSON.stringify({ prompt: 'a sunset cabin', width: 750, steps: 8 }));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.width, 768);
    assert.equal(parsed.value.steps, 8);
  }

  const toolsOff = selectToolsForPromptBudget(8192, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    generateImageEnabled: false,
  });
  assert.equal(toolsOff.some((t) => t.function.name === GENERATE_IMAGE_TOOL_NAME), false);

  const toolsOn = selectToolsForPromptBudget(8192, {
    hasAttachments: false,
    hasGeneratedFiles: false,
    generateImageEnabled: true,
  });
  assert.equal(toolsOn.some((t) => t.function.name === GENERATE_IMAGE_TOOL_NAME), true);

  assert.equal(isWorkspaceOverlayTab('library'), false);
  assert.deepEqual(resolveNavigationTransition({ tab: 'chat', overlay: null }, 'library'), {
    tab: 'library',
    overlay: null,
  });

  const cfg = resolveEffectiveImageModelConfig(
    {
      id: 'img_1',
      name: 'Qwen Turbo',
      filePath: 'a.gguf',
      relativePath: 'a.gguf',
      filename: 'a.gguf',
      kind: 'diffusion',
      sizeBytes: 1000,
      isTurbo: true,
      defaultSigmas: 'qwen-image-2.1-turbo',
      defaultSteps: 8,
      defaultCfgScale: 1,
      needsTextEncoder: true,
      needsVae: true,
    },
    { enabled: true, defaultSteps: 20, defaultCfgScale: 4 },
  );
  assert.equal(cfg.steps, 8);
  assert.equal(cfg.cfgScale, 1);
  assert.equal(cfg.sigmas, 'qwen-image-2.1-turbo');

  // Verify Express router security + library endpoints in isolated temp dir
  const tmpLib = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-img-router-'));
  const app = express();
  app.use(express.json());
  app.use('/api/local-image', createLocalImageRouter({ imagesRootDir: tmpLib }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  try {
    const addr = server.address();
    const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
    const runtimeRes = await fetch(`${base}/api/local-image/runtime`);
    assert.equal(runtimeRes.status, 200);
    const runtimeJson = (await runtimeRes.json()) as { ok: boolean; curatedRepos: unknown[] };
    assert.equal(runtimeJson.ok, true);
    assert.ok(runtimeJson.curatedRepos.length >= 2);

    const blockedRes = await fetch(`${base}/api/local-image/unload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
      body: '{}',
    });
    assert.equal(blockedRes.status, 403);

    const saved = localImageRunner.saveGeneratedImagePng({
      accountId: 'test',
      pngBuffer: Buffer.alloc(128, 3),
      prompt: 'router test',
      width: 512,
      height: 512,
      steps: 8,
      cfgScale: 1,
      seed: 1,
      overrideRoot: tmpLib,
    });
    const libRes = await fetch(`${base}/api/local-image/library?account=test`);
    const libJson = (await libRes.json()) as { images: Array<{ id: string }> };
    assert.equal(libJson.images.length, 1);
    assert.equal(libJson.images[0].id, saved.id);

    const fileRes = await fetch(`${base}/api/local-image/file/${saved.id}?account=test`);
    assert.equal(fileRes.status, 200);
    assert.equal(fileRes.headers.get('content-type'), 'image/png');

    const delRes = await fetch(`${base}/api/local-image/file/${saved.id}?account=test`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);
    const libAfter = await fetch(`${base}/api/local-image/library?account=test`);
    const libAfterJson = (await libAfter.json()) as { images: unknown[] };
    assert.equal(libAfterJson.images.length, 0);
  } finally {
    server.close();
    fs.rmSync(tmpLib, { recursive: true, force: true });
  }
});

test('LibraryView keeps Images and Files strictly separated into two tabs', () => {
  const images = [
    {
      id: 'img_abc123',
      filename: 'img_abc123.png',
      url: '/api/local-image/file/img_abc123?account=test',
      prompt: 'Cybernetic wolf in Tokyo',
      width: 1024,
      height: 1024,
      steps: 8,
      cfgScale: 1,
      seed: 77,
      sizeBytes: 2048,
      createdAt: Date.now(),
    },
  ];
  const files = [
    {
      id: 'wf_1',
      filename: 'notes.md',
      title: 'Notes',
      language: 'markdown',
      content: '# Hello',
      sizeBytes: 7,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      lockedByUser: false,
    },
  ];

  const imagesHtml = renderToStaticMarkup(
    React.createElement(LibraryView, {
      initialTab: 'images',
      images,
      workspaceFiles: files,
      onDeleteImage: () => {},
    }),
  );
  assert.ok(imagesHtml.includes('data-testid="library-tab-images"'));
  assert.ok(imagesHtml.includes('data-testid="library-tab-files"'));
  assert.ok(imagesHtml.includes('data-testid="library-image-card-img_abc123"'));
  assert.equal(imagesHtml.includes('notes.md'), false);

  const filesHtml = renderToStaticMarkup(
    React.createElement(LibraryView, {
      initialTab: 'files',
      images,
      workspaceFiles: files,
      onDeleteImage: () => {},
    }),
  );
  assert.ok(filesHtml.includes('data-testid="library-file-card-wf_1"'));
  assert.ok(filesHtml.includes('notes.md'));
  assert.ok(filesHtml.includes('data-testid="file-type-icon-markdown"'));
  assert.equal(filesHtml.includes('Cybernetic wolf in Tokyo'), false);
});

test('image editing args, real seed resolution, data URL validation, and --llm_vision flag work cleanly', () => {
  const argsWithVision = localImageRunner.buildSdServerArgs({
    port: 8370,
    modelPath: 'C:/models/qwen-image-2.1-Q4_K_M.gguf',
    kind: 'diffusion',
    textEncoderPath: 'C:/models/Qwen3-VL-8B.gguf',
    visionProjectorPath: 'C:/models/mmproj-Qwen3-VL-8B-f16.gguf',
    vaePath: 'C:/models/qwen_image_2.1_vae_bf16.safetensors',
  });
  assert.ok(argsWithVision.includes('--llm_vision'));
  assert.ok(argsWithVision.includes('C:/models/mmproj-Qwen3-VL-8B-f16.gguf'));

  // Negative seed resolves to a real positive 31-bit integer
  const randomSeedBuilt = localImageRunner.buildTxt2ImgPayload({ prompt: 'cabin', seed: -1 });
  assert.ok(Number.isInteger(randomSeedBuilt.seed) && randomSeedBuilt.seed >= 1);
  assert.equal(randomSeedBuilt.payload.seed, randomSeedBuilt.seed);

  // Explicit seed preserved
  const fixedSeedBuilt = localImageRunner.buildTxt2ImgPayload({ prompt: 'cabin', seed: 12345 });
  assert.equal(fixedSeedBuilt.seed, 12345);

  // Data URL validation
  const fakePngB64 = Buffer.alloc(64, 9).toString('base64');
  const validImg = localImageRunner.parseSourceImageDataUrl(`data:image/png;base64,${fakePngB64}`);
  assert.ok(validImg && validImg.mimeType === 'image/png');
  assert.equal(localImageRunner.parseSourceImageDataUrl('data:text/html;base64,PGh0bWw+'), null);
  assert.equal(localImageRunner.parseSourceImageDataUrl('not-a-data-url'), null);

  // Reload required when visionProjectorPath changes
  const running = {
    status: 'ready',
    child: {},
    port: 8370,
    modelPath: 'a.gguf',
    kind: 'diffusion',
    textEncoderPath: 'te.gguf',
    visionProjectorPath: '',
    vaePath: 'vae.safetensors',
    diffusionFlashAttn: true,
    offloadTextEncoderToCpu: false,
    vaeTiling: true,
    threads: null,
  };
  assert.equal(
    localImageRunner.shouldReloadImageServer(running, {
      ...running,
      visionProjectorPath: 'mmproj.gguf',
    }),
    true,
  );

  // Tool arg parser supports source_image & clamped strength
  const parsedEdit = parseGenerateImageArgs(
    JSON.stringify({ prompt: 'add snow', source_image: 'latest_attached', strength: 2.5 }),
  );
  assert.equal(parsedEdit.ok, true);
  if (parsedEdit.ok) {
    assert.equal(parsedEdit.value.sourceImage, 'latest_attached');
    assert.equal(parsedEdit.value.strength, 1);
  }
});

test('resolveAutoImageDefaults adapts to model type and GPU VRAM cleanly', () => {
  const base = resolveAutoImageDefaults();
  assert.deepEqual(base.patch, {
    defaultWidth: 1024,
    defaultHeight: 1024,
    defaultSteps: 20,
    defaultCfgScale: 4,
    diffusionFlashAttn: true,
    vaeTiling: true,
    offloadTextEncoderToCpu: false,
  });

  const gib = 1024 * 1024 * 1024;
  const turboModel = {
    id: 'img_turbo',
    name: 'Qwen-Image-2.1 Turbo',
    filePath: 'qwen-turbo.gguf',
    relativePath: 'qwen-turbo.gguf',
    filename: 'qwen-turbo.gguf',
    kind: 'diffusion' as const,
    sizeBytes: 4.5 * gib,
    isTurbo: true,
    defaultSigmas: 'qwen-image-2.1-turbo',
    defaultSteps: 8,
    defaultCfgScale: 1,
    needsTextEncoder: true,
    needsVae: true,
  };

  const on12Gb = resolveAutoImageDefaults(turboModel, { totalBytes: 12 * gib, freeBytes: 10 * gib });
  assert.equal(on12Gb.patch.defaultSteps, 8);
  assert.equal(on12Gb.patch.defaultCfgScale, 1);
  assert.equal(on12Gb.patch.defaultWidth, 1024);
  assert.equal(on12Gb.patch.offloadTextEncoderToCpu, false);

  const on8Gb = resolveAutoImageDefaults(turboModel, { totalBytes: 8 * gib, freeBytes: 7 * gib });
  assert.equal(on8Gb.patch.defaultWidth, 1024);
  assert.equal(on8Gb.patch.offloadTextEncoderToCpu, true);

  const on6Gb = resolveAutoImageDefaults(turboModel, { totalBytes: 6 * gib, freeBytes: 5 * gib });
  assert.equal(on6Gb.patch.defaultWidth, 768);
  assert.equal(on6Gb.patch.defaultHeight, 768);
  assert.equal(on6Gb.patch.offloadTextEncoderToCpu, true);
});

test('hasExplicitImageEditIntent and computeAspectMatchedDimensions handle uploaded photos cleanly', () => {
  assert.equal(hasExplicitImageEditIntent('Edit this image to add sunglasses'), true);
  assert.equal(hasExplicitImageEditIntent('Turn the sky into northern lights in this photo'), true);
  assert.equal(hasExplicitImageEditIntent('Remove the tree from the background'), true);
  assert.equal(hasExplicitImageEditIntent('Make this picture snowy at night'), true);
  assert.equal(hasExplicitImageEditIntent('Dress him in a red hoodie'), true);
  assert.equal(hasExplicitImageEditIntent('Change his sweater to a black suit and burgundy tie'), true);
  assert.equal(hasExplicitImageEditIntent('Switch his clothes to a uniform'), true);
  assert.equal(hasExplicitImageEditIntent('Give her a leather jacket'), true);
  assert.equal(hasExplicitImageEditIntent('Put on a tuxedo'), true);
  assert.equal(hasExplicitImageEditIntent('Try a green dress instead'), true);
  assert.equal(hasExplicitImageEditIntent('New outfit: dark blue blazer'), true);
  assert.equal(hasExplicitImageEditIntent('In a red hoodie instead'), true);
  assert.equal(hasExplicitImageEditIntent('Describe this image in detail'), false);
  assert.equal(hasExplicitImageEditIntent('Explain this screenshot'), false);
  assert.equal(hasExplicitImageEditIntent('What outfit is he wearing?'), false);
  assert.equal(hasExplicitImageEditIntent('Generate a new image of a man in a suit'), false);
  assert.equal(hasExplicitImageEditIntent('Make a new image of a woman in a red dress'), false);

  const wide = computeAspectMatchedDimensions(1920, 1080);
  assert.ok(wide && wide.width > wide.height);
  assert.equal(wide.width % 64, 0);
  assert.equal(wide.height % 64, 0);

  const tall = computeAspectMatchedDimensions(720, 1280);
  assert.ok(tall && tall.height > tall.width);
  assert.equal(tall.width % 64, 0);
  assert.equal(tall.height % 64, 0);

  const sq = computeAspectMatchedDimensions(1024, 1024);
  assert.deepEqual(sq, { width: 1024, height: 1024 });

  assert.equal(computeAspectMatchedDimensions(undefined, 1024), null);
});

test('scanLocalImageModels auto-pairs FLUX.3 Image Klein with Qwen3-VL-4B uncensored TE and 16-step CFG 1 defaults', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-flux3-scan-'));
  try {
    const qwenDir = path.join(tmpRoot, 'qwen-image-2.1-omni');
    const fluxDir = path.join(tmpRoot, 'flux-3-image-klein');
    fs.mkdirSync(qwenDir, { recursive: true });
    fs.mkdirSync(fluxDir, { recursive: true });

    fs.writeFileSync(path.join(qwenDir, 'Qwen3-VL-8B-Instruct-Q4_K_M.gguf'), 'te8');
    fs.writeFileSync(path.join(qwenDir, 'qwen_image_2.1_vae_bf16.safetensors'), 'qvae');
    fs.writeFileSync(path.join(fluxDir, 'FLUX-3-Image-Klein-Q8_0.gguf'), 'flux3');
    fs.writeFileSync(path.join(fluxDir, 'FLUX-3-Image-Klein-Base-Q8_0.gguf'), 'flux3base');
    fs.writeFileSync(path.join(fluxDir, 'Qwen3-VL-4B-Instruct-Q4_K.gguf'), 'te4stock');
    fs.writeFileSync(path.join(fluxDir, 'Qwen3-VL-4B-Instruct-Uncensored-AD-Q6_K.gguf'), 'te4uncensored');
    fs.writeFileSync(path.join(fluxDir, 'ae.safetensors'), 'fluxvae');

    const res = localImageRunner.scanLocalImageModels({ imageModelsDir: tmpRoot });
    assert.equal(res.ok, true);
    const distilled = res.models.find((m) => m.filename === 'FLUX-3-Image-Klein-Q8_0.gguf');
    assert.ok(distilled);
    assert.equal(path.basename(distilled.textEncoderPath || ''), 'Qwen3-VL-4B-Instruct-Uncensored-AD-Q6_K.gguf');
    assert.equal(path.basename(distilled.vaePath || ''), 'ae.safetensors');
    assert.equal(distilled.visionProjectorPath, undefined);
    assert.equal(distilled.isDistilled, true);
    assert.equal(distilled.defaultSteps, 16);
    assert.equal(distilled.defaultCfgScale, 1.0);

    // Global Qwen defaults (20 steps / CFG 4) must NOT overwrite distilled FLUX.3 defaults
    const effective = resolveEffectiveImageModelConfig(distilled, sanitizeLocalImageSettings({
      enabled: true,
      defaultSteps: 20,
      defaultCfgScale: 4.0,
    }));
    assert.equal(effective.steps, 16);
    assert.equal(effective.cfgScale, 1.0);

    // Explicit per-model override still wins
    const overridden = resolveEffectiveImageModelConfig(distilled, sanitizeLocalImageSettings({
      enabled: true,
      defaultSteps: 20,
      defaultCfgScale: 4.0,
      modelOverrides: { [distilled.id]: { steps: 12, cfgScale: 1.5 } },
    }));
    assert.equal(overridden.steps, 12);
    assert.equal(overridden.cfgScale, 1.5);

    const base = res.models.find((m) => m.filename === 'FLUX-3-Image-Klein-Base-Q8_0.gguf');
    assert.ok(base);
    assert.equal(base.isDistilled, false);
    assert.equal(base.defaultSteps, 50);
    assert.equal(base.defaultCfgScale, 3.5);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('buildOpenAiExtraArgs uses sd-server nested sample_params schema so cfg/steps are honored', () => {
  const args = localImageRunner.buildOpenAiExtraArgs({
    steps: 16,
    cfgScale: 1.0,
    seed: 42,
    strength: 0.75,
    sigmas: 'qwen-image-2.1-turbo',
    negativePrompt: 'blurry',
  });
  assert.equal(args.seed, 42);
  assert.equal(args.strength, 0.75);
  assert.equal(args.negative_prompt, 'blurry');
  assert.deepEqual(args.sample_params, {
    sample_steps: 16,
    guidance: { txt_cfg: 1.0 },
    custom_sigmas: 'qwen-image-2.1-turbo',
  });
  assert.equal('cfg_scale' in args, false);
  assert.equal('steps' in args, false);
  assert.equal('sigmas' in args, false);

  const sdcpp = localImageRunner.buildSdcppImgGenPayload({
    prompt: 'swap outfit',
    width: 640,
    height: 832,
    steps: 16,
    cfgScale: 1.0,
    seed: 42,
    refImageDataUrls: ['data:image/png;base64,AAAA'],
  });
  assert.deepEqual(sdcpp.ref_images, ['data:image/png;base64,AAAA']);
  assert.equal(sdcpp.auto_resize_ref_image, true);
  assert.equal(sdcpp.output_format, 'png');
  assert.deepEqual(sdcpp.sample_params, {
    sample_steps: 16,
    guidance: { txt_cfg: 1.0 },
  });
});
