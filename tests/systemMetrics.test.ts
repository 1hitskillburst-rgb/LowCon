import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ContextPanel } from '../src/components/chat/ContextPanel.tsx';
import { formatCapacityPair, type SystemMetricsSnapshot } from '../src/core/systemMetrics.ts';
import type { TurnContextBudget } from '../src/core/types.ts';

const require = createRequire(import.meta.url);
const systemMetrics = require('../desktop/systemMetrics.cjs') as {
  parseNvidiaSmiCsv: (stdout: string) => {
    usedBytes: number;
    totalBytes: number;
    pct: number;
    gpuName?: string;
  } | null;
  parseWindowsGpuVramJson: (stdout: string) => {
    usedBytes: number;
    totalBytes: number;
    pct: number;
    gpuName?: string;
  } | null;
  readLinuxDrmVram: (drmRoot?: string) => {
    usedBytes: number;
    totalBytes: number;
    pct: number;
  } | null;
  readDiskUsage: (dir?: string) => { usedBytes: number; totalBytes: number; pct: number } | null;
  collectSystemMetrics: () => Promise<SystemMetricsSnapshot>;
};

const sampleBudget: TurnContextBudget = {
  totalLimit: 32768,
  segments: [
    { key: 'core', name: 'Core instructions', description: '', tokens: 3800, color: '#fff', isHeld: false, isFree: false },
    { key: 'free', name: 'Free', description: '', tokens: 12000, color: '#0f0', isHeld: false, isFree: true },
  ],
};

test('systemMetrics parses NVIDIA CSV, Windows GPU JSON, Linux DRM sysfs, disk usage, and formats capacities cleanly', async () => {
  const parsed = systemMetrics.parseNvidiaSmiCsv('2350, 12227, NVIDIA GeForce RTX 5070\n');
  assert.ok(parsed);
  assert.equal(parsed.gpuName, 'NVIDIA GeForce RTX 5070');
  assert.equal(parsed.pct, 19);
  assert.equal(formatCapacityPair(parsed.usedBytes, parsed.totalBytes), '2.3 GB / 11.9 GB');

  const winParsed = systemMetrics.parseWindowsGpuVramJson(
    JSON.stringify({
      usedBytes: 4 * 1024 ** 3,
      totalBytes: 16 * 1024 ** 3,
      gpuName: 'AMD Radeon RX 7800 XT',
    }),
  );
  assert.ok(winParsed);
  assert.equal(winParsed.pct, 25);
  assert.equal(winParsed.gpuName, 'AMD Radeon RX 7800 XT');
  assert.equal(formatCapacityPair(winParsed.usedBytes, winParsed.totalBytes), '4.0 GB / 16.0 GB');

  const tmpDrm = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-drm-'));
  try {
    const devDir = path.join(tmpDrm, 'card0', 'device');
    fs.mkdirSync(devDir, { recursive: true });
    fs.writeFileSync(path.join(devDir, 'mem_info_vram_total'), String(8 * 1024 ** 3));
    fs.writeFileSync(path.join(devDir, 'mem_info_vram_used'), String(2 * 1024 ** 3));
    const drm = systemMetrics.readLinuxDrmVram(tmpDrm);
    assert.ok(drm);
    assert.equal(drm.pct, 25);
    assert.equal(formatCapacityPair(drm.usedBytes, drm.totalBytes), '2.0 GB / 8.0 GB');
  } finally {
    fs.rmSync(tmpDrm, { recursive: true, force: true });
  }

  assert.equal(
    formatCapacityPair(Math.round(839 * 1024 ** 3), Math.round(1.5 * 1024 ** 4)),
    '839 GB / 1.50 TB',
  );

  const disk = systemMetrics.readDiskUsage(process.cwd());
  assert.ok(disk);
  assert.ok(disk.totalBytes > 0);

  const snap = await systemMetrics.collectSystemMetrics();
  assert.ok(typeof snap.cpuPct === 'number' && snap.cpuPct >= 0 && snap.cpuPct <= 100);
  assert.ok(snap.memory.totalBytes > 0);
});

test('ContextPanel renders Memory followed immediately by Vram bar with live GPU metrics', () => {
  const html = renderToStaticMarkup(
    React.createElement(ContextPanel, {
      embedded: true,
      budget: sampleBudget,
      memoryNotes: [],
      includedMemoryIds: [],
      onUpdateTaskGoal: () => {},
      onHoverSegment: () => {},
      onOpenPromptInspector: () => {},
      initialMetrics: {
        timestamp: 1700000000000,
        cpuPct: 14,
        memory: { usedBytes: Math.round(24.7 * 1024 ** 3), totalBytes: Math.round(62.4 * 1024 ** 3), pct: 40 },
        vram: {
          usedBytes: Math.round(2.3 * 1024 ** 3),
          totalBytes: Math.round(11.9 * 1024 ** 3),
          pct: 19,
          gpuName: 'NVIDIA GeForce RTX 5070',
        },
        disk: { usedBytes: Math.round(839 * 1024 ** 3), totalBytes: Math.round(1.5 * 1024 ** 4), pct: 55 },
      },
    }),
  );

  assert.equal(html.includes('Memory retrieval'), false);
  assert.equal(html.includes('role="switch"'), false);
  assert.ok(html.includes('data-testid="system-performance-metrics"'));
  assert.ok(html.includes('data-testid="metric-row-cpu"'));
  assert.ok(html.includes('14%'));
  assert.ok(html.includes('data-testid="metric-row-memory"'));
  assert.ok(html.includes('>Memory<'));
  assert.ok(html.includes('24.7 GB / 62.4 GB'));
  assert.ok(html.includes('data-testid="metric-row-vram"'));
  assert.ok(html.includes('>Vram<'));
  assert.ok(html.includes('2.3 GB / 11.9 GB'));
  assert.ok(html.includes('NVIDIA GeForce RTX 5070'));
  assert.ok(html.includes('data-testid="metric-row-disk"'));
  assert.ok(html.includes('839 GB / 1.50 TB'));

  const cpuIdx = html.indexOf('metric-row-cpu');
  const ramIdx = html.indexOf('metric-row-memory');
  const vramIdx = html.indexOf('metric-row-vram');
  const diskIdx = html.indexOf('metric-row-disk');
  assert.ok(cpuIdx < ramIdx && ramIdx < vramIdx && vramIdx < diskIdx);
});

test('ContextPanel still renders Vram bar below Memory with N/A when no GPU sensor is present', () => {
  const html = renderToStaticMarkup(
    React.createElement(ContextPanel, {
      embedded: true,
      budget: sampleBudget,
      memoryNotes: [],
      includedMemoryIds: [],
      onUpdateTaskGoal: () => {},
      onHoverSegment: () => {},
      onOpenPromptInspector: () => {},
      initialMetrics: {
        timestamp: 1700000000000,
        cpuPct: 5,
        memory: { usedBytes: 8 * 1024 ** 3, totalBytes: 32 * 1024 ** 3, pct: 25 },
        vram: null,
        disk: { usedBytes: 250 * 1024 ** 3, totalBytes: 1000 * 1024 ** 3, pct: 25 },
      },
    }),
  );

  assert.ok(html.includes('data-testid="metric-row-memory"'));
  assert.ok(html.includes('>Memory<'));
  assert.ok(html.includes('data-testid="metric-row-vram"'));
  assert.ok(html.includes('>Vram<'));
  assert.ok(html.includes('>N/A<'));
  assert.ok(html.indexOf('metric-row-memory') < html.indexOf('metric-row-vram'));
});

test('desktop embedded server serves GET /api/system/metrics without Content-Type header and blocks cross-site requests', async () => {
  const desktopServer = require('../desktop/server.cjs') as {
    startDesktopServer: (
      distDir: string,
      options?: { ports?: number[] },
    ) => Promise<{ server: { close: () => void }; url: string }>;
  };

  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-desktop-dist-'));
  fs.writeFileSync(path.join(tmpDist, 'index.html'), '<!doctype html><title>LowCon</title>');
  const started = await desktopServer.startDesktopServer(tmpDist, { ports: [0] });
  try {
    const resp = await fetch(`${started.url}/api/system/metrics`, { cache: 'no-store' });
    assert.equal(resp.status, 200);
    const body = (await resp.json()) as { ok?: boolean; metrics?: SystemMetricsSnapshot };
    assert.equal(body.ok, true);
    assert.ok(body.metrics && body.metrics.memory.totalBytes > 0);

    const accountsResp = await fetch(`${started.url}/api/accounts`, { cache: 'no-store' });
    assert.equal(accountsResp.status, 200);

    const blockedResp = await fetch(`${started.url}/api/system/metrics`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(blockedResp.status, 403);
  } finally {
    started.server.close();
    fs.rmSync(tmpDist, { recursive: true, force: true });
  }
});
