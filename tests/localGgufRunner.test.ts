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
  }) => string[];
  collectVendorDllDirs: (binaryPath: string) => string[];
  detectLlamaServerRuntimes: (
    customPath?: string,
    options?: {
      managedRuntimeDir?: string;
      resourcesBinDir?: string;
      pathDirs?: string[];
      standaloneBackendRoots?: string[];
      hasNvidia?: boolean;
      env?: Record<string, string | undefined>;
    },
  ) => {
    found: boolean;
    selected: {
      binaryPath: string;
      source: string;
      backendVariant: string;
      envPathDirs: string[];
    } | null;
    candidates: Array<{
      binaryPath: string;
      source: string;
      backendVariant: string;
    }>;
  };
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
