import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApiApp } from '../server.ts';
import { createMockGgufBytes } from '../src/core/gguf';
import {
  getLocalProviderMeta,
  isValidBackendType,
  LOCAL_PROVIDER_PRESETS,
  resolveBackendType,
} from '../src/core/localProviders';
import { createDefaultSettings, createDefaultWorkspace, loadUnsealedWorkspace } from '../src/core/storage';
import { DiagnosticLogger } from '../src/core/privacy';
import { ModelsView } from '../src/components/views/ModelsView';
import { SettingsView } from '../src/components/views/SettingsView';

const require = createRequire(import.meta.url);
const ggufScanner = require('../desktop/ggufScanner.cjs') as {
  parseGgufHeaderFromBuffer: (
    buf: Buffer,
    totalSize: number,
    defaultName: string,
  ) => {
    name: string;
    architecture: string;
    quantization: string;
    contextLength: number;
    fileSizeBytes: number;
    chatTemplate?: string;
    inferredTemplateType: string;
    isProjector: boolean;
    isEmbedding: boolean;
  };
  parseGgufHeaderFromFile: (filePath: string) => {
    name: string;
    architecture: string;
    quantization: string;
    contextLength: number;
    fileSizeBytes: number;
    chatTemplate?: string;
    inferredTemplateType: string;
    isProjector: boolean;
    isEmbedding: boolean;
  };
  extractRepoDisplayName: (
    relativePath: string,
    filename: string,
    internalGeneralName?: string,
  ) => string;
  SKIP_DIR_NAMES: Set<string>;
  scanGgufFolder: (
    rootDir: string,
    options?: { maxDepth?: number },
  ) => {
    ok: boolean;
    error?: string;
    rootDir: string;
    models: Array<{
      id: string;
      name: string;
      filename: string;
      relativePath: string;
      modelPath: string;
      mmprojPath?: string;
      visionSupported: boolean;
      architecture: string;
      quantization: string;
      contextLength: number;
      fileSizeBytes: number;
      shardCount: number;
    }>;
    mmprojFiles: Array<{ path: string; relativePath: string; filename: string; sizeBytes: number }>;
    excludedCount: number;
  };
};

const localGgufRunner = require('../desktop/localGgufRunner.cjs') as {
  buildLlamaServerArgs: (opts: {
    port: number;
    modelPath: string;
    mmprojPath?: string;
    ctxSize: number;
    gpuLayers: number | string;
    flashAttention?: string;
    cacheTypeK?: string;
    cacheTypeV?: string;
    threads?: number | null;
    batchSize?: number | null;
    ubatchSize?: number | null;
    draftModelPath?: string;
    extraArgs?: string;
  }) => string[];
  parseAndValidateExtraArgs: (raw?: string | string[] | null) =>
    | { ok: true; tokens: string[]; canonical: string }
    | { ok: false; error: string };
  validateDraftModelPath: (raw?: string | null) =>
    | { ok: true; resolved: string }
    | { ok: false; error: string };
  shouldReloadRunner: (
    state: Record<string, unknown>,
    next: Record<string, unknown>,
  ) => boolean;
  collectVendorDllDirs: (binaryPath: string) => string[];
  detectLlamaServerRuntimes: (
    customPath?: string,
    options?: {
      managedRuntimeDir?: string;
      resourcesBinDir?: string;
      pathDirs?: string[];
      standaloneBackendRoots?: string[];
      hasNvidia?: boolean;
      preferredFamily?: string;
      env?: Record<string, string | undefined>;
    },
  ) => {
    found: boolean;
    selected: {
      binaryPath: string;
      source: string;
      backendVariant: string;
      runtimeFamily: string;
      supportedFamilies: string[];
      runtimeLabel: string;
      envPathDirs: string[];
    } | null;
    candidates: Array<{
      binaryPath: string;
      source: string;
      backendVariant: string;
      runtimeFamily: string;
      supportedFamilies: string[];
      runtimeLabel: string;
    }>;
  };
  inferRequiredRuntimeFamily: (modelPath?: string, modelId?: string) => string;
  findLlamaServerBinary: (
    customPath?: string,
    options?: Record<string, unknown>,
  ) => {
    binaryPath: string;
    source: string;
    backendVariant: string;
    envPathDirs: string[];
  } | null;
  getRuntimeStatus: (customPath?: string, options?: Record<string, unknown>) => {
    runtimeFound: boolean;
    status: string;
  };
};

const desktopServer = require('../desktop/server.cjs') as {
  startDesktopServer: (
    distDir: string,
    options?: { port?: number },
  ) => Promise<{ server: http.Server; port: number; url: string }>;
};

function createSyntheticClipGgufBytes(name = 'mmproj-vision'): Buffer {
  const parts: Buffer[] = [];
  const pushU32 = (v: number) => {
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32LE(v, 0);
    parts.push(b);
  };
  const pushU64 = (v: number) => {
    const b = Buffer.allocUnsafe(8);
    b.writeBigUInt64LE(BigInt(v), 0);
    parts.push(b);
  };
  const pushStr = (s: string) => {
    const raw = Buffer.from(s, 'utf8');
    pushU64(raw.length);
    parts.push(raw);
  };
  const pushKvStr = (k: string, v: string) => {
    pushStr(k);
    pushU32(8);
    pushStr(v);
  };
  const pushKvBool = (k: string, v: boolean) => {
    pushStr(k);
    pushU32(7);
    parts.push(Buffer.from([v ? 1 : 0]));
  };

  parts.push(Buffer.from('GGUF', 'ascii'));
  pushU32(3);
  pushU64(64);
  pushU64(3);
  pushKvStr('general.architecture', 'clip');
  pushKvStr('general.name', name);
  pushKvBool('clip.has_vision_encoder', true);
  return Buffer.concat(parts);
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFakeGgufFile(
  filePath: string,
  opts: { arch: string; name: string; ctx: number; fileType: number; chatTemplate?: string; padBytes?: number },
): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const header = Buffer.from(
    createMockGgufBytes(opts.arch, opts.name, opts.ctx, opts.fileType, opts.chatTemplate),
  );
  const pad = opts.padBytes && opts.padBytes > 0 ? Buffer.alloc(opts.padBytes, 0) : Buffer.alloc(0);
  fs.writeFileSync(filePath, Buffer.concat([header, pad]));
}

test('ggufScanner parses synthetic GGUF headers including arch, quant, ctx, template, and clip projector flags', () => {
  const tmpDir = makeTempDir('lowcon-gguf-hdr-');
  try {
    const modelFile = path.join(tmpDir, 'Qwen3-8B-Q4_K_M.gguf');
    writeFakeGgufFile(modelFile, {
      arch: 'qwen2',
      name: 'Qwen3-8B-Instruct',
      ctx: 32768,
      fileType: 15, // Q4_K_M
      chatTemplate: '<|im_start|>user\n{{ msg }}<|im_end|>',
      padBytes: 128,
    });

    const parsed = ggufScanner.parseGgufHeaderFromFile(modelFile);
    assert.equal(parsed.name, 'Qwen3-8B-Instruct');
    assert.equal(parsed.architecture, 'qwen2');
    assert.equal(parsed.quantization, 'Q4_K_M');
    assert.equal(parsed.contextLength, 32768);
    assert.equal(parsed.inferredTemplateType, 'ChatML');
    assert.equal(parsed.isProjector, false);
    assert.equal(parsed.isEmbedding, false);
    assert.ok(parsed.fileSizeBytes > 128);

    const clipBuf = createSyntheticClipGgufBytes('custom-vision-adapter');
    const clipParsed = ggufScanner.parseGgufHeaderFromBuffer(
      clipBuf,
      clipBuf.length,
      'vision-adapter.gguf',
    );
    assert.equal(clipParsed.architecture, 'clip');
    assert.equal(clipParsed.isProjector, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ggufScanner walks folders recursively, groups shards, excludes embeddings, and pairs prefix/infix/generic mmproj files', () => {
  const tmpDir = makeTempDir('lowcon-gguf-scan-');
  try {
    // 1. Prefix mmproj + chat model in subfolder
    const qwenDir = path.join(tmpDir, 'qwen3.8');
    writeFakeGgufFile(path.join(qwenDir, 'Qwen3.8-27B-Q4_K_M.gguf'), {
      arch: 'qwen2',
      name: 'Qwen3.8-27B',
      ctx: 32768,
      fileType: 15,
      padBytes: 400,
    });
    fs.writeFileSync(path.join(qwenDir, 'mmproj-Qwen3.8-27B-BF16.gguf'), createSyntheticClipGgufBytes('mmproj-Qwen3.8-27B'));

    // 2. Infix -mmproj- + chat model in another subfolder
    const bonsaiDir = path.join(tmpDir, 'bonsai');
    writeFakeGgufFile(path.join(bonsaiDir, 'Ternary-Bonsai-2.5-27B-Q2_0.gguf'), {
      arch: 'llama',
      name: 'Ternary-Bonsai-2.5-27B',
      ctx: 16384,
      fileType: 10,
      padBytes: 300,
    });
    fs.writeFileSync(
      path.join(bonsaiDir, 'Ternary-Bonsai-2.5-27B-mmproj-BF16.gguf'),
      createSyntheticClipGgufBytes('Ternary-Bonsai-2.5-27B-mmproj'),
    );

    // 3. Single-model generic mmproj-F16.gguf fallback
    const inklingDir = path.join(tmpDir, 'inkling');
    writeFakeGgufFile(path.join(inklingDir, 'Inkling-2-Mini-Q8_0.gguf'), {
      arch: 'gemma3',
      name: 'Inkling-2-Mini',
      ctx: 8192,
      fileType: 7,
      padBytes: 200,
    });
    fs.writeFileSync(path.join(inklingDir, 'mmproj-F16.gguf'), createSyntheticClipGgufBytes('mmproj-F16'));

    // 4. Multi-part shard group (00001 + 00002 + 00003)
    const shardDir = path.join(tmpDir, 'sharded');
    writeFakeGgufFile(path.join(shardDir, 'Llama-3.3-70B-Q4_K_M-00001-of-00003.gguf'), {
      arch: 'llama',
      name: 'Llama-3.3-70B',
      ctx: 16384,
      fileType: 15,
      padBytes: 100,
    });
    fs.writeFileSync(path.join(shardDir, 'Llama-3.3-70B-Q4_K_M-00002-of-00003.gguf'), Buffer.alloc(500, 1));
    fs.writeFileSync(path.join(shardDir, 'Llama-3.3-70B-Q4_K_M-00003-of-00003.gguf'), Buffer.alloc(700, 2));

    // 5. Embedding model (must be excluded)
    writeFakeGgufFile(path.join(tmpDir, 'nomic-embed-text-v1.5.Q4_K_M.gguf'), {
      arch: 'nomic-bert',
      name: 'nomic-embed-text-v1.5',
      ctx: 2048,
      fileType: 15,
    });

    // 6. Hidden and temp dirs (must be skipped)
    writeFakeGgufFile(path.join(tmpDir, '.hidden', 'Secret-Model-Q4_K_M.gguf'), {
      arch: 'llama',
      name: 'Secret',
      ctx: 4096,
      fileType: 15,
    });
    writeFakeGgufFile(path.join(tmpDir, 'tmp', 'Temp-Model-Q4_K_M.gguf'), {
      arch: 'llama',
      name: 'Temp',
      ctx: 4096,
      fileType: 15,
    });

    const scan = ggufScanner.scanGgufFolder(tmpDir);
    assert.equal(scan.ok, true);
    assert.equal(scan.excludedCount, 1);
    assert.equal(scan.mmprojFiles.length, 3);
    assert.equal(scan.models.length, 4);

    const qwen = scan.models.find((m) => m.name === 'Qwen3.8-27B');
    assert.ok(qwen);
    assert.equal(qwen.visionSupported, true);
    assert.match(qwen.mmprojPath || '', /mmproj-Qwen3\.8-27B-BF16\.gguf$/);

    const bonsai = scan.models.find((m) => m.name === 'Ternary-Bonsai-2.5-27B');
    assert.ok(bonsai);
    assert.equal(bonsai.visionSupported, true);
    assert.match(bonsai.mmprojPath || '', /Ternary-Bonsai-2\.5-27B-mmproj-BF16\.gguf$/);

    const inkling = scan.models.find((m) => m.name === 'Inkling-2-Mini');
    assert.ok(inkling);
    assert.equal(inkling.visionSupported, true);
    assert.match(inkling.mmprojPath || '', /mmproj-F16\.gguf$/);

    const sharded = scan.models.find((m) => m.name === 'Llama-3.3-70B');
    assert.ok(sharded);
    assert.equal(sharded.shardCount, 3);
    assert.equal(sharded.visionSupported, false);
    assert.ok(sharded.fileSizeBytes >= 1300, `Expected summed shard bytes >= 1300, got ${sharded.fileSizeBytes}`);

    // Reject drive/root path
    const rootReject = ggufScanner.scanGgufFolder(path.parse(tmpDir).root);
    assert.equal(rootReject.ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('localGgufRunner resolves llama-server binary precedence and collects matching vendor DLL directories', () => {
  const tmpDir = makeTempDir('lowcon-runtime-');
  const exeName = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
  try {
    const backendsDir = path.join(tmpDir, 'backends');
    const cudaDir = path.join(backendsDir, 'llama.cpp-win-x86_64-nvidia-cuda12-avx2-2.86.1');
    const vulkanDir = path.join(backendsDir, 'llama.cpp-win-x86_64-vulkan-avx2-2.24.0');
    const vendorCuda12 = path.join(backendsDir, 'vendor', 'win-llama-cuda12-vendor-v2');
    const vendorVulkan = path.join(backendsDir, 'vendor', 'win-llama-vulkan-vendor-v2');
    const managedDir = path.join(tmpDir, 'managed-runtime');
    const customExe = path.join(tmpDir, 'custom', exeName);

    fs.mkdirSync(cudaDir, { recursive: true });
    fs.mkdirSync(vulkanDir, { recursive: true });
    fs.mkdirSync(vendorCuda12, { recursive: true });
    fs.mkdirSync(vendorVulkan, { recursive: true });
    fs.mkdirSync(managedDir, { recursive: true });
    fs.mkdirSync(path.dirname(customExe), { recursive: true });

    const cudaExe = path.join(cudaDir, exeName);
    const vulkanExe = path.join(vulkanDir, exeName);
    const managedExe = path.join(managedDir, exeName);
    fs.writeFileSync(cudaExe, 'stub');
    fs.writeFileSync(vulkanExe, 'stub');
    fs.writeFileSync(managedExe, 'stub');
    fs.writeFileSync(customExe, 'stub');

    // 1. Standalone backend selection prefers CUDA12 when NVIDIA GPU present, and puts cuda12 vendor DLL dir first after binDir
    const detectedStandalone = localGgufRunner.detectLlamaServerRuntimes(undefined, {
      managedRuntimeDir: path.join(tmpDir, 'nonexistent-managed'),
      resourcesBinDir: path.join(tmpDir, 'nonexistent-res'),
      pathDirs: [],
      standaloneBackendRoots: [backendsDir],
      hasNvidia: true,
      env: {},
    });
    assert.equal(detectedStandalone.found, true);
    assert.equal(detectedStandalone.selected?.binaryPath, cudaExe);
    assert.equal(detectedStandalone.selected?.backendVariant, 'CUDA 12');
    assert.equal(detectedStandalone.selected?.envPathDirs[0], cudaDir);
    assert.equal(detectedStandalone.selected?.envPathDirs[1], vendorCuda12);

    // 2. LowCon-managed runtime folder takes priority over standalone backends
    const detectedManaged = localGgufRunner.detectLlamaServerRuntimes(undefined, {
      managedRuntimeDir: managedDir,
      resourcesBinDir: path.join(tmpDir, 'nonexistent-res'),
      pathDirs: [],
      standaloneBackendRoots: [backendsDir],
      hasNvidia: true,
      env: {},
    });
    assert.equal(detectedManaged.selected?.binaryPath, managedExe);
    assert.equal(detectedManaged.selected?.source, 'lowcon-runtime');

    // 3. Explicit customPath takes highest priority
    const detectedCustom = localGgufRunner.findLlamaServerBinary(customExe, {
      managedRuntimeDir: managedDir,
      standaloneBackendRoots: [backendsDir],
      env: {},
    });
    assert.equal(detectedCustom?.binaryPath, customExe);
    assert.equal(detectedCustom?.source, 'custom');

    // 4. Verify CLI argument construction includes -mm when mmprojPath is provided
    const argsWithMmproj = localGgufRunner.buildLlamaServerArgs({
      port: 41741,
      modelPath: 'C:\\models\\qwen.gguf',
      mmprojPath: 'C:\\models\\mmproj-qwen.gguf',
      ctxSize: 16384,
      gpuLayers: 'auto',
    });
    assert.ok(argsWithMmproj.includes('--no-webui'));
    assert.ok(argsWithMmproj.includes('--jinja'));
    assert.ok(argsWithMmproj.includes('--parallel'));
    assert.ok(argsWithMmproj.includes('-mm'));
    assert.ok(argsWithMmproj.includes('C:\\models\\mmproj-qwen.gguf'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('lowcon_local provider preset, storage normalization, and ModelsView/SettingsView UI render cleanly', () => {
  assert.equal(isValidBackendType('lowcon_local'), true);
  assert.equal(resolveBackendType('lowcon_local'), 'lowcon_local');
  const meta = getLocalProviderMeta('lowcon_local');
  assert.equal(meta.id, 'lowcon_local');
  assert.match(meta.name, /LowCon Runner/i);
  assert.ok(LOCAL_PROVIDER_PRESETS.some((p) => p.id === 'lowcon_local'));

  const defaults = createDefaultSettings();
  assert.deepEqual(defaults.localGguf, { modelsDir: '', llamaServerPath: '' });

  // Verify storage round-trip normalization of localGguf & lowcon_local profiles
  const store = new Map<string, string>();
  const origLS = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    removeItem: (k: string) => {
      store.delete(k);
    },
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  try {
    const ws = createDefaultWorkspace();
    ws.settings.activeBackendType = 'lowcon_local';
    ws.settings.localGguf = { modelsDir: '  C:\\Models\\GGUF  ', llamaServerPath: '', gpuLayers: 32 };
    ws.models.push({
      id: 'lowcon_gguf_qwen',
      name: 'Qwen 3 8B (Q4_K_M)',
      filePath: 'http://127.0.0.1:41740/v1',
      localFilePath: 'C:\\Models\\GGUF\\Qwen3-8B-Q4_K_M.gguf',
      mmprojPath: 'C:\\Models\\GGUF\\mmproj-Qwen3-8B-F16.gguf',
      backendType: 'lowcon_local',
      architecture: 'qwen2',
      quantization: 'Q4_K_M',
      contextLimit: 32768,
      chatTemplate: 'ChatML',
      fileSizeBytes: 5_000_000_000,
    });
    store.set('lowcon.workspace.v1', JSON.stringify(ws));
    const reloaded = loadUnsealedWorkspace(new DiagnosticLogger('disabled'));
    assert.equal(reloaded.workspace.settings.activeBackendType, 'lowcon_local');
    assert.equal(reloaded.workspace.settings.localGguf?.modelsDir, 'C:\\Models\\GGUF');
    assert.equal(reloaded.workspace.settings.localGguf?.gpuLayers, 32);
    const savedProfile = reloaded.workspace.models.find((m) => m.id === 'lowcon_gguf_qwen');
    assert.equal(savedProfile?.localFilePath, 'C:\\Models\\GGUF\\Qwen3-8B-Q4_K_M.gguf');
    assert.equal(savedProfile?.mmprojPath, 'C:\\Models\\GGUF\\mmproj-Qwen3-8B-F16.gguf');

    const modelsHtml = renderToStaticMarkup(
      React.createElement(ModelsView, {
        models: reloaded.workspace.models,
        activeModelId: 'lowcon_gguf_qwen',
        workerStatus: { state: 'unloaded' },
        globalContextOverride: 8192,
        lmStudioEndpoint: reloaded.workspace.settings.lmStudioEndpoint,
        activeBackendType: 'lowcon_local',
        localGgufSettings: reloaded.workspace.settings.localGguf,
        onUpdateLocalGgufSettings: () => {},
        onScanLocalGgufFolder: async () => {},
        ggufRuntimeStatus: {
          runtimeFound: true,
          selectedRuntime: {
            binaryPath: 'C:\\bin\\llama-server.exe',
            source: 'custom',
            backendVariant: 'CUDA 12',
            envPathDirs: [],
          },
          candidates: [],
          status: 'stopped',
          pid: null,
          port: null,
          endpoint: '',
          modelPath: '',
          modelId: '',
          ctxSize: 0,
          gpuLayers: 'auto',
          backendVariant: 'CUDA 12',
          logs: [],
        },
        availableMmprojFiles: [
          {
            path: 'C:\\Models\\GGUF\\mmproj-Qwen3-8B-F16.gguf',
            relativePath: 'mmproj-Qwen3-8B-F16.gguf',
            filename: 'mmproj-Qwen3-8B-F16.gguf',
          },
        ],
        onSelectActiveModel: () => {},
        onLoadModel: () => {},
        onUnloadModel: () => {},
        onAddModel: () => {},
        onUpdateModel: () => {},
        onRemoveModel: () => {},
      }),
    );
    assert.ok(modelsHtml.includes('data-testid="lowcon-gguf-folder-panel"'));
    assert.ok(modelsHtml.includes('data-testid="mmproj-paired-badge"'));
    assert.ok(modelsHtml.includes('Runtime: CUDA 12'));
    assert.ok(modelsHtml.includes('Servers'));
    assert.ok(modelsHtml.includes('Inference Servers &amp; Local GGUF Runtime'));
    assert.ok(modelsHtml.includes('Inspect .gguf header...'));
    assert.equal(modelsHtml.includes('data-testid="gguf-dropzone"'), false);

    const settingsHtml = renderToStaticMarkup(
      React.createElement(SettingsView, {
        settings: reloaded.workspace.settings,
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
    assert.ok(settingsHtml.includes('data-testid="provider-card-lowcon_local"'));
    assert.ok(settingsHtml.includes('data-testid="settings-gguf-dir-input"'));
    assert.ok(settingsHtml.includes('data-testid="settings-gguf-scan-btn"'));
  } finally {
    if (origLS === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage: Storage }).localStorage = origLS;
    }
  }
});

test('HTTP integration: Express and desktop servers validate /api/local-gguf/* and lowcon_local proxy routes', async () => {
  const tmpDir = makeTempDir('lowcon-gguf-http-');
  const distDir = path.join(tmpDir, 'dist');
  const modelsDir = path.join(tmpDir, 'models');
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>ok</body></html>');

  writeFakeGgufFile(path.join(modelsDir, 'Sample-4B-Q8_0.gguf'), {
    arch: 'qwen2',
    name: 'Sample-4B',
    ctx: 8192,
    fileType: 7,
  });
  fs.writeFileSync(
    path.join(modelsDir, 'mmproj-Sample-4B-BF16.gguf'),
    createSyntheticClipGgufBytes('mmproj-Sample-4B'),
  );

  // Start Express app
  const expressApp = createApiApp();
  const expressSrv = http.createServer(expressApp);
  await new Promise<void>((resolve) => expressSrv.listen(0, '127.0.0.1', resolve));
  const expressUrl = `http://127.0.0.1:${(expressSrv.address() as AddressInfo).port}`;

  // Start desktop/server.cjs
  const desktopStarted = await desktopServer.startDesktopServer(distDir, { port: 0 });

  try {
    for (const baseUrl of [expressUrl, desktopStarted.url]) {
      // 1. GET /api/local-gguf/runtime
      const rtResp = await fetch(`${baseUrl}/api/local-gguf/runtime`);
      assert.equal(rtResp.status, 200);
      const rtJson = (await rtResp.json()) as { ok: boolean; status: string };
      assert.equal(rtJson.ok, true);
      assert.equal(typeof rtJson.status, 'string');

      // 2. POST /api/local-gguf/scan (valid)
      const scanResp = await fetch(`${baseUrl}/api/local-gguf/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderPath: modelsDir }),
      });
      assert.equal(scanResp.status, 200);
      const scanJson = (await scanResp.json()) as {
        ok: boolean;
        models: Array<{ name: string; visionSupported: boolean }>;
      };
      assert.equal(scanJson.ok, true);
      assert.equal(scanJson.models.length, 1);
      assert.equal(scanJson.models[0].name, 'Sample-4B');
      assert.equal(scanJson.models[0].visionSupported, true);

      // 3. POST /api/local-gguf/scan (drive root rejected with 400)
      const badScanResp = await fetch(`${baseUrl}/api/local-gguf/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderPath: path.parse(tmpDir).root }),
      });
      assert.equal(badScanResp.status, 400);

      // 4. POST /api/local-gguf/load (missing model file -> 400)
      const badLoadResp = await fetch(`${baseUrl}/api/local-gguf/load`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelPath: path.join(modelsDir, 'nonexistent.gguf') }),
      });
      assert.equal(badLoadResp.status, 400);

      // 5. POST /api/local-gguf/unload
      const unloadResp = await fetch(`${baseUrl}/api/local-gguf/unload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(unloadResp.status, 200);

      // 6. POST /api/local-llm/models with backendType: 'lowcon_local'
      const modelsResp = await fetch(`${baseUrl}/api/local-llm/models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backendType: 'lowcon_local', modelsDir }),
      });
      assert.equal(modelsResp.status, 200);
      const modelsJson = (await modelsResp.json()) as {
        models: string[];
        discoveredModels: Array<{ name: string }>;
      };
      assert.equal(modelsJson.models.length, 1);
      assert.equal(modelsJson.discoveredModels[0].name, 'Sample-4B');

      // 7. POST /api/local-llm/unload-all with backendType: 'lowcon_local' never uses lms CLI fallback
      const unloadAllResp = await fetch(`${baseUrl}/api/local-llm/unload-all`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backendType: 'lowcon_local' }),
      });
      assert.equal(unloadAllResp.status, 200);
      const unloadAllJson = (await unloadAllResp.json()) as { ok: boolean; cliFallbackUsed: boolean };
      assert.equal(unloadAllJson.ok, true);
      assert.equal(unloadAllJson.cliFallbackUsed, false);

      // 8. Cross-site request blocked on /api/local-gguf/scan
      const crossSiteResp = await fetch(`${baseUrl}/api/local-gguf/scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Sec-Fetch-Site': 'cross-site',
        },
        body: JSON.stringify({ folderPath: modelsDir }),
      });
      assert.equal(crossSiteResp.status, 403);
    }
  } finally {
    desktopStarted.server.closeAllConnections?.();
    await new Promise<void>((resolve) => desktopStarted.server.close(() => resolve()));
    expressSrv.closeAllConnections?.();
    await new Promise<void>((resolve) => expressSrv.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ggufScanner derives clean repo names, disambiguates multi-quant repos, skips system dirs, and sorts LowCon first', () => {
  assert.equal(
    ggufScanner.extractRepoDisplayName(
      'LowCon/LowCon1.3-4b/lowcon1.3-4b-Q8_0.gguf',
      'lowcon1.3-4b-Q8_0.gguf',
      'noisy-internal-general-name',
    ),
    'LowCon1.3-4b',
  );
  assert.equal(
    ggufScanner.extractRepoDisplayName(
      'lmstudio-community/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf',
      'Qwen3.5-9B-Q4_K_M.gguf',
      'Qwen3.5 9B Instruct Weird Meta',
    ),
    'Qwen3.5-9B',
  );
  assert.equal(
    ggufScanner.extractRepoDisplayName(
      'unsloth/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF/NVIDIA-Nemotron-3.5-Bolt-E4B-UD-Q4_K_XL.gguf',
      'NVIDIA-Nemotron-3.5-Bolt-E4B-UD-Q4_K_XL.gguf',
      'nemotron',
    ),
    'NVIDIA-Nemotron-3.5-Bolt-E4B',
  );
  assert.equal(
    ggufScanner.extractRepoDisplayName(
      'ISTA-DASLab/Qwen3.8-27B-GSQ-RCO-GGUF/Qwen3.8-27B-GSQ-RCO-IQ2_XS.gguf',
      'Qwen3.8-27B-GSQ-RCO-IQ2_XS.gguf',
      'qwen',
    ),
    'Qwen3.8-27B-GSQ-RCO',
  );

  for (const skipped of [
    'appdata',
    '.cache',
    '.unsloth',
    '.gemini',
    '.npm',
    '.venv',
    'site-packages',
    '__pycache__',
  ]) {
    assert.equal(ggufScanner.SKIP_DIR_NAMES.has(skipped), true);
  }

  const tmpDir = makeTempDir('lowcon-gguf-repo-names-');
  try {
    writeFakeGgufFile(
      path.join(tmpDir, 'ISTA-DASLab', 'Qwen3.8-27B-GSQ-RCO-GGUF', 'Qwen3.8-27B-GSQ-RCO-IQ2_XS.gguf'),
      { arch: 'qwen2', name: 'ugly-internal-qwen', ctx: 32768, fileType: 20 },
    );
    writeFakeGgufFile(
      path.join(tmpDir, 'LowCon', 'LowCon1.2-4b', 'lowcon1.2-4b-Q8_0.gguf'),
      { arch: 'qwen2', name: 'ugly-lowcon-1.2', ctx: 32768, fileType: 7 },
    );
    writeFakeGgufFile(
      path.join(tmpDir, 'LowCon', 'LowCon1.3-4b', 'lowcon1.3-4b-Q8_0.gguf'),
      { arch: 'qwen2', name: 'ugly-lowcon-1.3', ctx: 32768, fileType: 7 },
    );
    // Two quants inside the exact same repo folder must disambiguate cleanly
    writeFakeGgufFile(
      path.join(tmpDir, 'lmstudio-community', 'Qwen3.5-9B-GGUF', 'Qwen3.5-9B-Q4_K_M.gguf'),
      { arch: 'qwen2', name: 'qwen3.5', ctx: 32768, fileType: 15 },
    );
    writeFakeGgufFile(
      path.join(tmpDir, 'lmstudio-community', 'Qwen3.5-9B-GGUF', 'Qwen3.5-9B-Q8_0.gguf'),
      { arch: 'qwen2', name: 'qwen3.5', ctx: 32768, fileType: 7 },
    );
    // Skipped dir must not be scanned
    writeFakeGgufFile(
      path.join(tmpDir, 'site-packages', 'Ignored-1B-Q4_K_M.gguf'),
      { arch: 'llama', name: 'Ignored', ctx: 4096, fileType: 15 },
    );

    const scan = ggufScanner.scanGgufFolder(tmpDir);
    assert.equal(scan.ok, true);
    assert.equal(scan.models.length, 5);
    assert.equal(scan.models[0].name, 'LowCon1.3-4b');
    assert.equal(scan.models[0].quantization, 'Q8_0');
    assert.equal(scan.models[1].name, 'LowCon1.2-4b');
    assert.ok(scan.models.some((m) => m.name === 'Qwen3.8-27B-GSQ-RCO' && m.quantization === 'IQ2_XS'));
    assert.ok(scan.models.some((m) => m.name === 'Qwen3.5-9B · Q4_K_M'));
    assert.ok(scan.models.some((m) => m.name === 'Qwen3.5-9B · Q8_0'));
    assert.equal(scan.models.some((m) => m.name.includes('Ignored')), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ggufModelSync unifies Native GGUF display names, symbols, legacy key cleanup, and ModelsView tab rendering', async () => {
  const {
    filterGgufModels,
    getCanonicalModelKey,
    getDefaultModelDisplayName,
    resolveProfileDisplayName,
    resolveProfileIconOrigin,
    syncModelIdentityUpdate,
    syncWorkspaceModelsWithSettingsIdentity,
  } = await import('../src/core/ggufModelSync.ts');

  const relId = 'lmstudio-community/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf';
  const ggufProfile = {
    id: `lowcon_gguf_${relId}`,
    name: 'Qwen3.5-9B',
    filePath: 'http://127.0.0.1:41740/v1',
    localFilePath: `C:\\Models\\${relId}`,
    mmprojPath: 'C:\\Models\\mmproj-Qwen3.5.gguf',
    backendType: 'lowcon_local' as const,
    architecture: 'qwen2',
    quantization: 'Q4_K_M',
    contextLimit: 32768,
    chatTemplate: 'ChatML' as const,
    fileSizeBytes: 5_400_000_000,
  };
  const llamaProfile = {
    id: 'lowcon_gguf_meta/Llama-3.1-8B-GGUF/Llama-3.1-8B-Q8_0.gguf',
    name: 'Llama-3.1-8B',
    filePath: 'http://127.0.0.1:41740/v1',
    localFilePath: 'C:\\Models\\meta\\Llama-3.1-8B-Q8_0.gguf',
    backendType: 'lowcon_local' as const,
    architecture: 'llama',
    quantization: 'Q8_0',
    contextLimit: 16384,
    chatTemplate: 'Llama3' as const,
    fileSizeBytes: 8_200_000_000,
  };

  assert.equal(getCanonicalModelKey(ggufProfile), relId);
  assert.equal(getDefaultModelDisplayName(relId, ggufProfile), 'Qwen 3.5 9B');

  // Updating name & symbol from Servers updates aliases, icons, and ModelProfile.name while pruning legacy lowcon_gguf_ keys
  const updated = syncModelIdentityUpdate(
    {
      models: [ggufProfile, llamaProfile],
      modelDisplayAliases: { [`lowcon_gguf_${relId}`]: 'Old Legacy Name' },
      modelIconOverrides: { [`lowcon_gguf_${relId}`]: 'default' },
    },
    {
      targetKeyOrProfileId: ggufProfile.id,
      alias: 'My Custom Qwen',
      iconOrigin: 'lowcon',
    },
  );
  assert.equal(updated.modelDisplayAliases[relId], 'My Custom Qwen');
  assert.equal(updated.modelDisplayAliases[`lowcon_gguf_${relId}`], undefined);
  assert.equal(updated.modelIconOverrides[relId], 'lowcon');
  assert.equal(updated.modelIconOverrides[`lowcon_gguf_${relId}`], undefined);
  assert.equal(updated.models[0].name, 'My Custom Qwen');
  assert.equal(resolveProfileDisplayName(updated.models[0], updated.modelDisplayAliases), 'My Custom Qwen');
  assert.deepEqual(resolveProfileIconOrigin(updated.models[0], updated.modelIconOverrides), {
    activeOrigin: 'lowcon',
    autoOrigin: 'qwen',
    hasCustomIcon: true,
  });

  // Bidirectional sync: editing/resetting in Settings syncs back to ModelProfile.name immediately
  const resetFromSettings = syncWorkspaceModelsWithSettingsIdentity(
    updated.models,
    {},
    {},
  );
  assert.equal(resetFromSettings.models[0].name, 'Qwen 3.5 9B');
  assert.deepEqual(resetFromSettings.modelDisplayAliases, {});
  assert.deepEqual(resetFromSettings.modelIconOverrides, {});

  // Filtering & pinning order
  const pinnedOrdered = filterGgufModels(updated.models, {
    pinnedModels: [getCanonicalModelKey(llamaProfile)],
    aliases: updated.modelDisplayAliases,
  });
  assert.equal(pinnedOrdered[0].id, llamaProfile.id);

  const visionOnly = filterGgufModels(updated.models, {
    filter: 'vision',
    aliases: updated.modelDisplayAliases,
  });
  assert.equal(visionOnly.length, 1);
  assert.equal(visionOnly[0].id, ggufProfile.id);

  const queryMatch = filterGgufModels(updated.models, {
    query: 'custom qwen',
    aliases: updated.modelDisplayAliases,
  });
  assert.equal(queryMatch.length, 1);
  assert.equal(queryMatch[0].id, ggufProfile.id);

  // SSR render verifies clean tabbed ModelsView with synced display name & symbol button
  const html = renderToStaticMarkup(
    React.createElement(ModelsView, {
      models: updated.models,
      activeModelId: ggufProfile.id,
      workerStatus: { state: 'unloaded' },
      globalContextOverride: 32768,
      lmStudioEndpoint: 'http://127.0.0.1:41740/v1',
      activeBackendType: 'lowcon_local',
      localGgufSettings: { modelsDir: 'C:\\Models' },
      onUpdateLocalGgufSettings: () => {},
      onScanLocalGgufFolder: async () => {},
      modelDisplayAliases: updated.modelDisplayAliases,
      modelIconOverrides: updated.modelIconOverrides,
      pinnedModels: [relId],
      onUpdateModelIdentity: () => {},
      onTogglePinModel: () => {},
      onSelectActiveModel: () => {},
      onLoadModel: () => {},
      onUnloadModel: () => {},
      onAddModel: () => {},
      onUpdateModel: () => {},
      onRemoveModel: () => {},
    }),
  );
  assert.ok(html.includes('data-testid="servers-section-tabs"'));
  assert.ok(html.includes('data-testid="servers-tab-gguf"'));
  assert.ok(html.includes('data-testid="servers-tab-endpoints"'));
  assert.ok(html.includes('My Custom Qwen'));
  assert.ok(html.includes(`data-testid="gguf-row-icon-${ggufProfile.id}"`));
  assert.ok(html.includes(`data-testid="gguf-customize-btn-${ggufProfile.id}"`));
});

test('lmStudioContext exports queryNvidiaFreeVramBytes for localGgufRunner VRAM sizing', async () => {
  const lmStudioContext = require('../desktop/lmStudioContext.cjs') as {
    queryNvidiaFreeVramBytes?: () => Promise<{ freeBytes: number; totalBytes: number } | null>;
  };
  assert.equal(typeof lmStudioContext.queryNvidiaFreeVramBytes, 'function');
  const result = await lmStudioContext.queryNvidiaFreeVramBytes!();
  assert.ok(
    result === null ||
      (typeof result.freeBytes === 'number' && typeof result.totalBytes === 'number'),
  );
});

test('localGgufRunner buildLlamaServerArgs emits KV cache, FA auto-upgrade, threads/batch/ubatch, draft model, and allowlisted extraArgs', () => {
  const args = localGgufRunner.buildLlamaServerArgs({
    port: 41741,
    modelPath: 'C:\\models\\qwen.gguf',
    mmprojPath: 'C:\\models\\mmproj.gguf',
    ctxSize: 16384,
    gpuLayers: 40,
    flashAttention: 'off', // Must auto-upgrade to 'on' when cacheTypeV is quantized
    cacheTypeK: 'q8_0',
    cacheTypeV: 'q4_0',
    threads: 8,
    batchSize: 1024,
    ubatchSize: 256,
    draftModelPath: 'C:\\models\\draft.gguf',
    extraArgs: '--mlock --no-context-shift --rope-scale=1.5',
  });

  const valueOf = (flag: string) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  assert.equal(valueOf('--host'), '127.0.0.1');
  assert.equal(valueOf('--flash-attn'), 'on');
  assert.equal(valueOf('-ctk'), 'q8_0');
  assert.equal(valueOf('-ctv'), 'q4_0');
  assert.equal(valueOf('-t'), '8');
  assert.equal(valueOf('-b'), '1024');
  assert.equal(valueOf('-ub'), '256');
  assert.equal(valueOf('-mm'), 'C:\\models\\mmproj.gguf');
  assert.equal(valueOf('-md'), 'C:\\models\\draft.gguf');
  assert.ok(args.includes('--mlock'));
  assert.ok(args.includes('--no-context-shift'));
  assert.equal(valueOf('--rope-scale'), '1.5');

  // Default f16 omits -ctk/-ctv and respects explicit flashAttention: 'off'
  const defArgs = localGgufRunner.buildLlamaServerArgs({
    port: 41742,
    modelPath: 'C:\\models\\qwen.gguf',
    ctxSize: 8192,
    gpuLayers: 'auto',
    flashAttention: 'off',
    cacheTypeK: 'f16',
    cacheTypeV: 'f16',
  });
  assert.equal(defArgs[defArgs.indexOf('--flash-attn') + 1], 'off');
  assert.equal(defArgs.includes('-ctk'), false);
  assert.equal(defArgs.includes('-ctv'), false);
});

test('localGgufRunner extraArgs blocks host/port/network/shell/managed flags and allows safe tuning flags', async () => {
  const { validateExtraArgsClient } = await import('../src/core/localGgufConfig.ts');
  for (const bad of [
    '--host 0.0.0.0',
    '-H 0.0.0.0',
    '--port 8080',
    '-p 8080',
    '--api-key secret',
    '--webui',
    '--cors *',
    '--ssl-cert-file cert.pem',
    '--mlock; whoami',
    '--mlock | cat',
    '--no-mmap $(id)',
    '--unknown-weird-flag',
    '--ctx-size 4096',
    'positional-arg',
    '"--mlock',
  ]) {
    const res = localGgufRunner.parseAndValidateExtraArgs(bad);
    assert.equal(res.ok, false, `Expected '${bad}' to be rejected`);
  }

  const good = localGgufRunner.parseAndValidateExtraArgs('--mlock --cache-ram 2048 --spec-draft-n-max=4');
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.deepEqual(good.tokens, ['--mlock', '--cache-ram', '2048', '--spec-draft-n-max', '4']);
  }

  // Qwen4 / MoE caching & lazy PLE flags pass both server and client allowlists
  const moeArgs =
    '-cmoe --moe-cache-mib 8192 --moe-cache-host-mib 4096 --moe-cache-cpu-share 0.25 --moe-cache-fit -ot per_layer_token_embd=CPU --load-mode mmap --lazy-mode on --ple C:\\models\\qwen4-engram.gguf --fit on --fit-ctx 32768';
  const moeServer = localGgufRunner.parseAndValidateExtraArgs(moeArgs);
  assert.equal(moeServer.ok, true, moeServer.error);
  const moeClient = validateExtraArgsClient(moeArgs);
  assert.equal(moeClient.ok, true);
  assert.equal(localGgufRunner.hasMoEOrOffloadExtraArgs(moeServer.tokens), true);
  assert.equal(localGgufRunner.hasMoEOrOffloadExtraArgs(['--mlock']), false);

  // --ple / --shard reject non-.gguf paths
  assert.equal(localGgufRunner.parseAndValidateExtraArgs('--ple C:\\models\\not-a-model.txt').ok, false);
  assert.equal(validateExtraArgsClient('--shard C:\\models\\bad.bin').ok, false);

  assert.throws(() =>
    localGgufRunner.buildLlamaServerArgs({
      port: 41743,
      modelPath: 'C:\\models\\qwen.gguf',
      ctxSize: 8192,
      gpuLayers: 'auto',
      extraArgs: '--host 0.0.0.0',
    }),
  );
});

test('localGgufRunner validateDraftModelPath rejects missing files, directories, and non-gguf files', () => {
  const tmpDir = makeTempDir('lowcon-draft-');
  try {
    const validDraft = path.join(tmpDir, 'draft.gguf');
    const txtFile = path.join(tmpDir, 'notes.txt');
    fs.writeFileSync(validDraft, 'stub');
    fs.writeFileSync(txtFile, 'not a model');

    assert.equal(localGgufRunner.validateDraftModelPath('').ok, true);
    const okRes = localGgufRunner.validateDraftModelPath(validDraft);
    assert.equal(okRes.ok, true);
    assert.equal(localGgufRunner.validateDraftModelPath(path.join(tmpDir, 'missing.gguf')).ok, false);
    assert.equal(localGgufRunner.validateDraftModelPath(txtFile).ok, false);
    assert.equal(localGgufRunner.validateDraftModelPath(tmpDir).ok, false);
    assert.equal(localGgufRunner.validateDraftModelPath(`${validDraft}\0bad`).ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('localGgufRunner shouldReloadRunner invalidates on any load-affecting option change', () => {
  const baseState = {
    status: 'ready',
    child: {},
    port: 41741,
    modelPath: 'C:\\models\\qwen.gguf',
    mmprojPath: '',
    ctxSize: 16384,
    gpuLayers: 32,
    flashAttention: 'on',
    cacheTypeK: 'q8_0',
    cacheTypeV: 'q8_0',
    threads: 8,
    batchSize: 1024,
    ubatchSize: 512,
    draftModelPath: '',
    extraArgs: '--mlock',
  };
  const baseNext = {
    modelPath: 'C:\\models\\qwen.gguf',
    mmprojPath: '',
    requestedCtx: 8192,
    requestedGpuLayers: 32,
    flashAttention: 'on',
    cacheTypeK: 'q8_0',
    cacheTypeV: 'q8_0',
    threads: 8,
    batchSize: 1024,
    ubatchSize: 512,
    draftModelPath: '',
    extraArgs: '--mlock',
  };
  // Identical (with sufficient ctx) reuses active process
  assert.equal(localGgufRunner.shouldReloadRunner(baseState, baseNext), false);

  // Every single load-affecting change forces reload
  const diffs: Array<[string, Record<string, unknown>]> = [
    ['ctx larger', { requestedCtx: 32768 }],
    ['gpuLayers', { requestedGpuLayers: 20 }],
    ['flashAttention', { flashAttention: 'auto' }],
    ['cacheTypeK', { cacheTypeK: 'f16' }],
    ['cacheTypeV', { cacheTypeV: 'q4_0' }],
    ['threads', { threads: 12 }],
    ['batchSize', { batchSize: 2048 }],
    ['ubatchSize', { ubatchSize: 256 }],
    ['draftModelPath', { draftModelPath: 'C:\\models\\draft.gguf' }],
    ['extraArgs', { extraArgs: '--no-mmap' }],
    ['mmprojPath', { mmprojPath: 'C:\\models\\mmproj.gguf' }],
    ['modelPath', { modelPath: 'C:\\models\\other.gguf' }],
  ];
  for (const [label, patch] of diffs) {
    assert.equal(
      localGgufRunner.shouldReloadRunner(baseState, { ...baseNext, ...patch }),
      true,
      `Expected reload when ${label} changes`,
    );
  }
});

test('localGgufConfig sanitizes per-model overrides, resolves fallbacks, validates extraArgs, and estimates VRAM accurately', async () => {
  const {
    estimateGgufVramUsage,
    resolveEffectiveGgufLoadSettings,
    sanitizeLocalGgufSettings,
    validateExtraArgsClient,
  } = await import('../src/core/localGgufConfig.ts');

  const sanitized = sanitizeLocalGgufSettings({
    modelsDir: '  C:\\Models  ',
    gpuLayers: 9999,
    flashAttention: 'on',
    cacheTypeK: 'q8_0',
    cacheTypeV: 'q4_0',
    threads: 0,
    batchSize: 2048,
    ubatchSize: 512,
    extraArgs: '  --mlock  ',
    modelLoadOverrides: {
      'lowcon_gguf_owner/repo/model.gguf': {
        flashAttention: 'off',
        cacheTypeK: 'f16',
        cacheTypeV: 'f16',
        gpuLayers: 'auto',
        contextLength: 24576,
        threads: 6,
        draftModelPath: '  C:\\draft.gguf  ',
      },
      'bad/empty.gguf': {},
    },
  });
  assert.equal(sanitized.gpuLayers, 999);
  assert.equal(sanitized.threads, 1);
  assert.equal(sanitized.extraArgs, '--mlock');
  assert.equal(sanitized.modelLoadOverrides?.['lowcon_gguf_owner/repo/model.gguf'], undefined);
  const ov = sanitized.modelLoadOverrides?.['owner/repo/model.gguf'];
  assert.ok(ov);
  assert.equal(ov.gpuLayers, 'auto');
  assert.equal(ov.contextLength, 24576);
  assert.equal(ov.draftModelPath, 'C:\\draft.gguf');
  assert.equal(sanitized.modelLoadOverrides?.['bad/empty.gguf'], undefined);

  const profile = {
    id: 'lowcon_gguf_owner/repo/model.gguf',
    backendType: 'lowcon_local' as const,
    contextLimit: 32768,
    contextOverride: 8192,
  };
  const resolved = resolveEffectiveGgufLoadSettings(profile, sanitized, 16384);
  assert.equal(resolved.flashAttention, 'off');
  assert.equal(resolved.cacheTypeK, 'f16');
  assert.equal(resolved.gpuLayers, 'auto');
  assert.equal(resolved.contextLength, 24576);
  assert.equal(resolved.batchSize, 2048); // inherited from global default
  assert.equal(resolved.hasOverride, true);

  // Quantized V auto-upgrades effectiveFlashAttention to 'on'
  const fallbackProfile = {
    id: 'lowcon_gguf_owner/other/m.gguf',
    backendType: 'lowcon_local' as const,
    contextLimit: 32768,
  };
  const fbResolved = resolveEffectiveGgufLoadSettings(fallbackProfile, sanitized, 16384);
  assert.equal(fbResolved.cacheTypeK, 'q8_0');
  assert.equal(fbResolved.cacheTypeV, 'q4_0');
  assert.equal(fbResolved.effectiveFlashAttention, 'on');
  assert.equal(fbResolved.hasOverride, false);

  // Client extraArgs validator mirrors server loopback safety
  assert.equal(validateExtraArgsClient('--host 0.0.0.0').ok, false);
  assert.equal(validateExtraArgsClient('--mlock --no-warmup').ok, true);

  // VRAM estimator responds to quantization, context length, mmproj, and gpuLayers
  const geom = { blockCount: 32, headCountKv: 8, keyLength: 128, valueLength: 128 };
  const estF16 = estimateGgufVramUsage({
    modelFileSizeBytes: 5 * 1024 ** 3,
    mmprojSizeBytes: 600 * 1024 ** 2,
    hasMmproj: true,
    ctxSize: 16384,
    cacheTypeK: 'f16',
    cacheTypeV: 'f16',
    gpuLayers: 'auto',
    kvGeometry: geom,
    vramTotalBytes: 12 * 1024 ** 3,
    vramFreeBytes: 10.5 * 1024 ** 3,
  });
  const estQ8 = estimateGgufVramUsage({
    modelFileSizeBytes: 5 * 1024 ** 3,
    mmprojSizeBytes: 600 * 1024 ** 2,
    hasMmproj: true,
    ctxSize: 16384,
    cacheTypeK: 'q8_0',
    cacheTypeV: 'q8_0',
    gpuLayers: 'auto',
    kvGeometry: geom,
    vramTotalBytes: 12 * 1024 ** 3,
    vramFreeBytes: 10.5 * 1024 ** 3,
  });
  assert.equal(estF16.usedHeaderGeometry, true);
  assert.ok(estQ8.kvCacheBytes < estF16.kvCacheBytes * 0.6);
  assert.ok(estQ8.totalEstimatedBytes < estF16.totalEstimatedBytes);
  assert.equal(estF16.mmprojBytes, 600 * 1024 ** 2);

  // CPU-only (gpuLayers = 0) removes weights/KV/overhead from VRAM
  const estCpu = estimateGgufVramUsage({
    modelFileSizeBytes: 5 * 1024 ** 3,
    hasMmproj: false,
    ctxSize: 16384,
    cacheTypeK: 'f16',
    cacheTypeV: 'f16',
    gpuLayers: 0,
    kvGeometry: geom,
    vramTotalBytes: 12 * 1024 ** 3,
  });
  assert.equal(estCpu.weightsBytes, 0);
  assert.equal(estCpu.kvCacheBytes, 0);
  assert.equal(estCpu.fit, 'good');
});

test('ggufRunner extraArgs loopback safety is enforced over HTTP /api/local-gguf/load', async () => {
  const tmpDir = makeTempDir('lowcon-gguf-sec-');
  const distDir = path.join(tmpDir, 'dist');
  const modelsDir = path.join(tmpDir, 'models');
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>ok</body></html>');
  const modelPath = path.join(modelsDir, 'Sample-4B-Q8_0.gguf');
  writeFakeGgufFile(modelPath, { arch: 'qwen2', name: 'Sample-4B', ctx: 8192, fileType: 7 });

  const expressApp = createApiApp();
  const expressSrv = http.createServer(expressApp);
  await new Promise<void>((resolve) => expressSrv.listen(0, '127.0.0.1', resolve));
  const expressUrl = `http://127.0.0.1:${(expressSrv.address() as AddressInfo).port}`;
  const desktopStarted = await desktopServer.startDesktopServer(distDir, { port: 0 });

  try {
    for (const baseUrl of [expressUrl, desktopStarted.url]) {
      const badExtra = await fetch(`${baseUrl}/api/local-gguf/load`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelPath, extraArgs: '--host 0.0.0.0 --port 9999' }),
      });
      assert.equal(badExtra.status, 400);
      const badExtraJson = (await badExtra.json()) as { ok: boolean; error: string };
      assert.equal(badExtraJson.ok, false);
      assert.match(badExtraJson.error, /blocked|loopback/i);

      const badDraft = await fetch(`${baseUrl}/api/local-gguf/load`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelPath, draftModelPath: path.join(modelsDir, 'nope.gguf') }),
      });
      assert.equal(badDraft.status, 400);
      const badDraftJson = (await badDraft.json()) as { ok: boolean; error: string };
      assert.equal(badDraftJson.ok, false);
      assert.match(badDraftJson.error, /draft model/i);
    }
  } finally {
    desktopStarted.server.closeAllConnections?.();
    await new Promise<void>((resolve) => desktopStarted.server.close(() => resolve()));
    expressSrv.closeAllConnections?.();
    await new Promise<void>((resolve) => expressSrv.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Auto Context mode picks best-fit context per model and hardware VRAM, respects overrides, and renders Auto pill', async () => {
  const { getActiveContextLimitOverride, resolveAutoContextLimit } = await import(
    '../src/core/localGgufConfig.ts'
  );
  const vram12Gb = 12 * 1024 ** 3;

  const small3B = {
    id: 'lowcon_gguf_small-3b.gguf',
    name: 'Small 3B',
    backendType: 'lowcon_local' as const,
    contextLimit: 131072,
    fileSizeBytes: 3.1 * 1024 ** 3,
    kvGeometry: { blockCount: 28, headCountKv: 4, keyLength: 128, valueLength: 128 },
  };
  const mid9B = {
    id: 'lowcon_gguf_mid-9b.gguf',
    name: 'Mid 9B',
    backendType: 'lowcon_local' as const,
    contextLimit: 262144,
    fileSizeBytes: 5.24 * 1024 ** 3,
    kvGeometry: { blockCount: 32, headCountKv: 4, keyLength: 256, valueLength: 256 },
  };
  const big12B = {
    id: 'lowcon_gguf_big-12b.gguf',
    name: 'Big 12B',
    backendType: 'lowcon_local' as const,
    contextLimit: 262144,
    fileSizeBytes: 6.5 * 1024 ** 3,
    kvGeometry: { blockCount: 48, headCountKv: 16, keyLength: 512, valueLength: 512 },
  };

  // 1. Small model gets a larger context than a heavy KV model on the same 12 GB GPU
  const res3B = resolveAutoContextLimit({ model: small3B, vramTotalBytes: vram12Gb });
  const res9B = resolveAutoContextLimit({ model: mid9B, vramTotalBytes: vram12Gb });
  const res12B = resolveAutoContextLimit({ model: big12B, vramTotalBytes: vram12Gb });
  assert.equal(res3B.source, 'vram');
  assert.ok(res3B.contextLimit >= res9B.contextLimit);
  assert.ok(res9B.contextLimit >= res12B.contextLimit);
  assert.ok(res12B.contextLimit >= 2048);

  // 1b. Gemma 4 12B hybrid SWA (both full scanned metadata AND legacy cached profile)
  // must NOT overestimate KV as 96 GB — it should easily select >= 32K on a 12 GB GPU.
  const gemma4Exact = {
    id: 'lowcon_gguf_gemma-4-12b.gguf',
    name: 'Gemma 4 12B',
    architecture: 'gemma4',
    backendType: 'lowcon_local' as const,
    contextLimit: 262144,
    fileSizeBytes: 6.5 * 1024 ** 3,
    kvGeometry: {
      blockCount: 48,
      headCountKv: 8,
      keyLength: 512,
      valueLength: 512,
      globalLayerCount: 8,
      globalHeadCountKv: 1,
      swaLayerCount: 40,
      swaHeadCountKv: 8,
      swaWindow: 1024,
      swaKeyLength: 256,
      swaValueLength: 256,
    },
  };
  const gemma4Legacy = {
    id: 'lowcon_gguf_gemma-4-12b.gguf',
    name: 'Gemma 4 12B',
    architecture: 'gemma4',
    backendType: 'lowcon_local' as const,
    contextLimit: 262144,
    fileSizeBytes: 6.5 * 1024 ** 3,
    kvGeometry: { blockCount: 48, headCountKv: 16, keyLength: 512, valueLength: 512 },
  };
  const resGemmaExact = resolveAutoContextLimit({ model: gemma4Exact, vramTotalBytes: vram12Gb });
  const resGemmaLegacy = resolveAutoContextLimit({ model: gemma4Legacy, vramTotalBytes: vram12Gb });
  assert.ok(resGemmaExact.contextLimit >= 32768, `Expected >=32768 for Gemma 4 exact, got ${resGemmaExact.contextLimit}`);
  assert.equal(resGemmaLegacy.contextLimit, resGemmaExact.contextLimit);

  // 1c. Qwen 3.5 / LowCon 1.3 hybrid Gated DeltaNet + full attention (1 in 4 KV layers)
  // must NOT overestimate KV by 4× — LowCon 1.3 4B & Qwen 3.5 9B both fit 64K on a 12 GB GPU.
  const lowcon4BExact = {
    id: 'lowcon_gguf_lowcon1.3-4b.gguf',
    name: 'LowCon 1.3 4B',
    architecture: 'qwen35',
    backendType: 'lowcon_local' as const,
    contextLimit: 262144,
    fileSizeBytes: 4.29 * 1024 ** 3,
    mmprojPath: 'mmproj.gguf',
    mmprojSizeBytes: 644 * 1024 ** 2,
    kvGeometry: {
      blockCount: 33,
      headCountKv: 4,
      keyLength: 256,
      valueLength: 256,
      globalLayerCount: 9,
      globalHeadCountKv: 4,
    },
  };
  const lowcon4BLegacy = {
    id: 'lowcon_gguf_lowcon1.3-4b.gguf',
    name: 'LowCon 1.3 4B',
    architecture: 'qwen35',
    backendType: 'lowcon_local' as const,
    contextLimit: 262144,
    fileSizeBytes: 4.29 * 1024 ** 3,
    mmprojPath: 'mmproj.gguf',
    mmprojSizeBytes: 644 * 1024 ** 2,
    kvGeometry: { blockCount: 33, headCountKv: 4, keyLength: 256, valueLength: 256 },
  };
  assert.equal(resolveAutoContextLimit({ model: lowcon4BExact, vramTotalBytes: vram12Gb }).contextLimit, 65536);
  assert.equal(resolveAutoContextLimit({ model: lowcon4BLegacy, vramTotalBytes: vram12Gb }).contextLimit, 65536);

  // 1d. Dory 2.0 4B (hybrid Mamba/SSM + looped attention, 6 of 52 blocks are `*`)
  // must NOT overestimate KV across all 52 layers — 64K easily fits on a 12 GB GPU.
  const doryExact = {
    id: 'lowcon_gguf_dory2.0-4b.gguf',
    name: 'Dory2.0 4B',
    architecture: 'dory2',
    backendType: 'lowcon_local' as const,
    contextLimit: 262144,
    fileSizeBytes: 4640014912,
    kvGeometry: {
      blockCount: 52,
      headCountKv: 8,
      keyLength: 128,
      valueLength: 128,
      globalLayerCount: 15,
      globalHeadCountKv: 8,
    },
  };
  const doryLegacy = {
    id: 'lowcon_gguf_dory2.0-4b.gguf',
    name: 'Dory2.0 4B',
    architecture: 'dory2',
    backendType: 'lowcon_local' as const,
    contextLimit: 262144,
    fileSizeBytes: 4640014912,
    kvGeometry: { blockCount: 52, headCountKv: 8, keyLength: 128, valueLength: 128 },
  };
  assert.equal(resolveAutoContextLimit({ model: doryExact, vramTotalBytes: vram12Gb }).contextLimit, 65536);
  assert.equal(resolveAutoContextLimit({ model: doryLegacy, vramTotalBytes: vram12Gb }).contextLimit, 65536);

  // 2. Respects explicit per-model load override
  const pinnedRes = resolveAutoContextLimit({
    model: mid9B,
    localGguf: {
      modelsDir: '',
      modelLoadOverrides: { 'mid-9b.gguf': { contextLength: 12288 } },
    },
    vramTotalBytes: vram12Gb,
  });
  assert.equal(pinnedRes.source, 'override');
  assert.equal(pinnedRes.contextLimit, 12288);

  // 3. Fallback by model size when VRAM is unavailable
  const noVramSmall = resolveAutoContextLimit({ model: small3B, vramTotalBytes: null });
  assert.equal(noVramSmall.source, 'model_size');
  assert.equal(noVramSmall.contextLimit, 32768);

  // 4. getActiveContextLimitOverride switches cleanly between manual and auto
  assert.equal(
    getActiveContextLimitOverride(
      small3B,
      { contextLimitOverride: 8192, contextLimitMode: 'manual' },
      vram12Gb,
    ),
    8192,
  );
  assert.equal(
    getActiveContextLimitOverride(
      small3B,
      { contextLimitOverride: 8192, contextLimitMode: 'auto' },
      vram12Gb,
    ),
    res3B.contextLimit,
  );

  // 5. SettingsView renders Auto preset pill right alongside manual context presets
  const defaults = createDefaultSettings();
  assert.equal(defaults.contextLimitMode, 'manual');
  const autoSettings = { ...defaults, contextLimitMode: 'auto' as const };
  const html = renderToStaticMarkup(
    React.createElement(SettingsView, {
      settings: autoSettings,
      models: [],
      diagnosticEntries: [],
      isTestingConnection: false,
      onUpdateSettings: () => {},
      onSwitchBackend: () => {},
      onTestLmStudioConnection: async () => {},
      onSelectLmModel: () => {},
      onLockVault: async () => ({ ok: true }),
      onClearDiagnostics: () => {},
      initialCategory: 'context',
      detectedVramTotalBytes: vram12Gb,
    }),
  );
  assert.match(html, /data-testid="ctx-preset-Auto"/);
  assert.match(html, /aria-pressed="true"/);
});

test('localGgufRunner supports multi-runtime families (standard, prism, dory, loyal) without hijacking standard models', async () => {
  const {
    resolveEffectiveGgufLoadSettings,
    sanitizeLocalGgufSettings,
    suggestGgufRuntimeFamily,
    validateExtraArgsClient,
  } = await import('../src/core/localGgufConfig');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-multi-rt-'));
  try {
    const exeName = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
    const managedRoot = path.join(tmpDir, 'managed');
    const prismDir = path.join(managedRoot, 'prism-cuda13');
    const doryDir = path.join(managedRoot, 'dory-cuda13');
    const backendsRoot = path.join(tmpDir, 'backends');
    const stockDir = path.join(backendsRoot, 'llama.cpp-win-x86_64-nvidia-cuda12-avx2-2.89.0');
    const vendorCuda13 = path.join(backendsRoot, 'vendor', 'win-llama-cuda13-vendor-v1');
    const vendorCuda12 = path.join(backendsRoot, 'vendor', 'win-llama-cuda12-vendor-v2');
    for (const d of [prismDir, doryDir, stockDir, vendorCuda13, vendorCuda12]) {
      fs.mkdirSync(d, { recursive: true });
    }

    const prismExe = path.join(prismDir, exeName);
    const doryExe = path.join(doryDir, exeName);
    const stockExe = path.join(stockDir, exeName);
    fs.writeFileSync(prismExe, 'stub');
    fs.writeFileSync(doryExe, 'stub');
    fs.writeFileSync(stockExe, 'stub');
    fs.writeFileSync(
      path.join(prismDir, 'lowcon-runtime.json'),
      '\uFEFF' +
        JSON.stringify({
          family: 'prism',
          label: 'PrismML + Loyal (CUDA 13.5)',
          supports: ['prism', 'loyal'],
        }),
    );

    const commonOpts = {
      managedRuntimeDir: managedRoot,
      resourcesBinDir: path.join(tmpDir, 'no-res'),
      pathDirs: [],
      standaloneBackendRoots: [backendsRoot],
      hasNvidia: true,
      env: {},
    };

    // 1. Standard model must select stock standard build, NOT managed prism/dory forks
    const stdRes = localGgufRunner.detectLlamaServerRuntimes(undefined, commonOpts);
    assert.equal(stdRes.selected?.binaryPath, stockExe);
    assert.equal(stdRes.selected?.runtimeFamily, 'standard');
    assert.equal(stdRes.candidates.length, 3);

    // 2. Specialized preferredFamily selects matching fork + manifest label
    const prismRes = localGgufRunner.detectLlamaServerRuntimes(undefined, {
      ...commonOpts,
      preferredFamily: 'prism',
    });
    assert.equal(prismRes.selected?.binaryPath, prismExe);
    assert.equal(prismRes.selected?.runtimeFamily, 'prism');
    assert.equal(prismRes.selected?.runtimeLabel, 'PrismML + Loyal (CUDA 13.5)');

    const loyalRes = localGgufRunner.detectLlamaServerRuntimes(undefined, {
      ...commonOpts,
      preferredFamily: 'loyal',
    });
    assert.equal(loyalRes.selected?.binaryPath, prismExe);

    const doryRes = localGgufRunner.detectLlamaServerRuntimes(undefined, {
      ...commonOpts,
      preferredFamily: 'dory',
    });
    assert.equal(doryRes.selected?.binaryPath, doryExe);
    assert.equal(doryRes.selected?.runtimeFamily, 'dory');
    assert.equal(doryRes.selected?.backendVariant, 'CUDA 13');

    // 3. Explicit customPath overrides preferredFamily completely
    const explicitRes = localGgufRunner.detectLlamaServerRuntimes(stockExe, {
      ...commonOpts,
      preferredFamily: 'dory',
    });
    assert.equal(explicitRes.selected?.binaryPath, stockExe);
    assert.equal(explicitRes.selected?.source, 'custom');

    // 4. inferRequiredRuntimeFamily and suggestGgufRuntimeFamily match consistently
    assert.equal(
      localGgufRunner.inferRequiredRuntimeFamily('C:\\models\\maternion\\NVIDIA-Nemotron-Labs-Dory2.0-4B-Q6_K_XL.gguf'),
      'dory',
    );
    assert.equal(
      localGgufRunner.inferRequiredRuntimeFamily('C:\\models\\DogukanUrker\\loyal-6gb-PTQ1_0-GGUF\\loyal-6gb-PTQ1_0.gguf'),
      'prism',
    );
    assert.equal(
      localGgufRunner.inferRequiredRuntimeFamily('C:\\models\\OmarAlaaeldein\\Loyal-Puli-1.5-30B-PTQ1G-GGUF\\Loyal-Puli-1.5-30B-PTQ1G.gguf'),
      'prism',
    );
    assert.equal(
      localGgufRunner.inferRequiredRuntimeFamily('C:\\models\\prism-ml\\Ternary-Bonsai-2.5-27B-Q2_0.gguf'),
      'prism',
    );
    assert.equal(
      localGgufRunner.inferRequiredRuntimeFamily('C:\\models\\LoyalAI\\loyal-6gb\\loyal-6gb.gguf'),
      'loyal',
    );
    assert.equal(
      localGgufRunner.inferRequiredRuntimeFamily('C:\\models\\lmstudio\\gemma-4-12B-it-QAT-Q4_0.gguf'),
      'standard',
    );
    assert.equal(
      suggestGgufRuntimeFamily({
        id: 'lowcon_gguf_dory',
        name: 'Dory 2.0 4B',
        localFilePath: 'C:\\models\\Dory2.0-4B-NVFP4.gguf',
        quantization: 'NVFP4',
        architecture: 'dory',
      }),
      'dory',
    );
    assert.equal(
      suggestGgufRuntimeFamily({
        id: 'lowcon_gguf_puli',
        name: 'Loyal Puli 1.5 30B',
        localFilePath: 'C:\\models\\Loyal-Puli-1.5-30B-PTQ1G.gguf',
        quantization: 'PTQ1_G',
        architecture: 'muse-glimmer',
      }),
      'prism',
    );

    // 5. shouldReloadRunner reloads when runtime binaryPath changes
    const readyState = {
      status: 'ready',
      child: {},
      port: 41741,
      binaryPath: stockExe,
      modelPath: 'C:\\models\\x.gguf',
      mmprojPath: '',
      ctxSize: 8192,
      gpuLayers: 'auto',
      flashAttention: 'auto',
      cacheTypeK: 'f16',
      cacheTypeV: 'f16',
      threads: null,
      batchSize: null,
      ubatchSize: null,
      draftModelPath: '',
      extraArgs: '',
    };
    assert.equal(
      localGgufRunner.shouldReloadRunner(readyState, {
        binaryPath: stockExe,
        modelPath: 'C:\\models\\x.gguf',
        mmprojPath: '',
        requestedCtx: 8192,
        flashAttention: 'auto',
        cacheTypeK: 'f16',
        cacheTypeV: 'f16',
        threads: null,
        batchSize: null,
        ubatchSize: null,
        draftModelPath: '',
        extraArgs: '',
      }),
      false,
    );
    assert.equal(
      localGgufRunner.shouldReloadRunner(readyState, {
        binaryPath: doryExe,
        modelPath: 'C:\\models\\x.gguf',
        mmprojPath: '',
        requestedCtx: 8192,
        flashAttention: 'auto',
        cacheTypeK: 'f16',
        cacheTypeV: 'f16',
        threads: null,
        batchSize: null,
        ubatchSize: null,
        draftModelPath: '',
        extraArgs: '',
      }),
      true,
    );

    // 6. collectVendorDllDirs prioritizes cuda13 over cuda12 for cuda13 binaries
    const cuda13Bin = path.join(backendsRoot, 'llama.cpp-win-x86_64-cuda13', exeName);
    fs.mkdirSync(path.dirname(cuda13Bin), { recursive: true });
    fs.writeFileSync(cuda13Bin, 'stub');
    const dirs = localGgufRunner.collectVendorDllDirs(cuda13Bin);
    assert.equal(dirs[1], vendorCuda13);

    // 7. sanitizeLocalGgufSettings & resolveEffectiveGgufLoadSettings preserve runtimePath
    const sanitized = sanitizeLocalGgufSettings({
      modelsDir: 'C:\\models',
      modelLoadOverrides: {
        'lowcon_gguf_dory': {
          runtimePath: `  ${doryExe}  `,
          extraArgs:
            '--no-context-shift --override-kv dory.num_loops=int:2,dory.recurrent_kv_cache_mode=str:per_loop',
        },
      },
    });
    const eff = resolveEffectiveGgufLoadSettings(
      { id: 'lowcon_gguf_dory', backendType: 'lowcon_local', contextLimit: 65536 },
      sanitized,
      16384,
    );
    assert.equal(eff.runtimePath, doryExe);
    assert.equal(eff.hasOverride, true);

    // 8. Dory & Puli recommended extra args pass both client and server allowlists
    const doryExtra =
      '--no-context-shift --override-kv dory.num_loops=int:2,dory.recurrent_kv_cache_mode=str:per_loop';
    assert.equal(localGgufRunner.parseAndValidateExtraArgs(doryExtra).ok, true);
    assert.equal(validateExtraArgsClient(doryExtra).ok, true);
    assert.equal(localGgufRunner.parseAndValidateExtraArgs('-ot token_embd=CPU').ok, true);
    assert.equal(validateExtraArgsClient('-ot token_embd=CPU').ok, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('computeAutoMoePlan and resolveAutoContextLimit auto-tune oversized MoE and Qwen4 PLE models', async () => {
  const { resolveAutoContextLimit } = await import('../src/core/localGgufConfig.ts');
  const qwen4Moe = { isMoe: true, expertCount: 128, expertUsedCount: 8, hasPleTable: true };
  const capsModern = {
    supportsMoeCache: true,
    supportsMoeCacheCpuShare: true,
    supportsLazyMode: true,
    supportsPle: true,
  };
  const capsLegacy = {
    supportsMoeCache: false,
    supportsMoeCacheCpuShare: false,
    supportsLazyMode: false,
    supportsPle: false,
  };

  // 12 GB RTX 5070 (~11.0 GiB free), 30 GiB Qwen4-35B-A3B + 858 MiB mmproj at 32K ctx
  const plan = localGgufRunner.computeAutoMoePlan({
    modelSizeBytes: 30 * 1024 ** 3,
    availableVramBytes: 11.0 * 1024 ** 3,
    mmprojSizeBytes: 858 * 1024 ** 2,
    ctxSize: 32768,
    cacheTypeK: 'f16',
    cacheTypeV: 'f16',
    flashAttention: 'auto',
    moeInfo: qwen4Moe,
    runtimeCaps: capsModern,
    userExtraArgsTokens: [],
  });
  assert.equal(plan.applied, true);
  assert.equal(plan.gpuLayersOverride, 999);
  assert.equal(plan.autoCacheTypeK, 'q8_0');
  assert.equal(plan.autoCacheTypeV, 'q8_0');
  assert.equal(plan.autoFlashAttention, 'on');
  assert.ok(plan.autoExtraArgsTokens.includes('-ot'));
  assert.ok(plan.autoExtraArgsTokens.includes('per_layer_token_embd=CPU'));
  assert.ok(plan.autoExtraArgsTokens.includes('--lazy-mode'));
  assert.ok(plan.autoExtraArgsTokens.includes('-cmoe'));
  assert.ok(plan.autoExtraArgsTokens.includes('--moe-cache-mib'));
  assert.ok(plan.autoExtraArgsTokens.includes('--moe-cache-cpu-share'));
  assert.ok(plan.cacheMiB >= 4608 && plan.cacheMiB <= 6144, `Expected safe cacheMiB with >=1 GiB cushion, got ${plan.cacheMiB}`);

  // Explicit KV cache / FA choice is respected without auto-upgrading
  const explicitKvPlan = localGgufRunner.computeAutoMoePlan({
    modelSizeBytes: 30 * 1024 ** 3,
    availableVramBytes: 11.0 * 1024 ** 3,
    mmprojSizeBytes: 858 * 1024 ** 2,
    ctxSize: 32768,
    cacheTypeK: 'q4_0',
    cacheTypeV: 'q4_0',
    flashAttention: 'on',
    moeInfo: qwen4Moe,
    runtimeCaps: capsModern,
    userExtraArgsTokens: [],
  });
  assert.equal(explicitKvPlan.autoCacheTypeK, undefined);
  assert.equal(explicitKvPlan.autoFlashAttention, undefined);

  // Older runtime without --moe-cache-mib / --lazy-mode falls back cleanly to -ot + -cmoe
  const legacyPlan = localGgufRunner.computeAutoMoePlan({
    modelSizeBytes: 30 * 1024 ** 3,
    availableVramBytes: 11.4 * 1024 ** 3,
    moeInfo: qwen4Moe,
    runtimeCaps: capsLegacy,
    userExtraArgsTokens: [],
  });
  assert.equal(legacyPlan.applied, true);
  assert.deepEqual(legacyPlan.autoExtraArgsTokens, ['-ot', 'per_layer_token_embd=CPU', '-cmoe']);

  // Small MoE that fits comfortably in VRAM stays fully on GPU
  const smallPlan = localGgufRunner.computeAutoMoePlan({
    modelSizeBytes: 4 * 1024 ** 3,
    availableVramBytes: 11.4 * 1024 ** 3,
    moeInfo: { isMoe: true, expertCount: 32 },
    runtimeCaps: capsModern,
    userExtraArgsTokens: [],
  });
  assert.equal(smallPlan.applied, false);

  // Explicit user MoE flags are never overridden
  const manualPlan = localGgufRunner.computeAutoMoePlan({
    modelSizeBytes: 30 * 1024 ** 3,
    availableVramBytes: 11.4 * 1024 ** 3,
    moeInfo: qwen4Moe,
    runtimeCaps: capsModern,
    userExtraArgsTokens: ['-ncmoe', '20'],
  });
  assert.equal(manualPlan.applied, false);

  // Auto Context picks 32K for oversized MoE on 12 GB VRAM instead of collapsing to 4K
  const autoCtx = resolveAutoContextLimit({
    model: {
      id: 'lowcon_gguf_qwen4',
      name: 'Qwen4 35B A3B',
      backendType: 'lowcon_local',
      contextLimit: 262144,
      fileSizeBytes: 30 * 1024 ** 3,
      moeInfo: qwen4Moe,
    },
    vramTotalBytes: 12 * 1024 ** 3,
  });
  assert.equal(autoCtx.contextLimit, 32768);
  assert.match(autoCtx.reason, /MoE hybrid offload/);
});

