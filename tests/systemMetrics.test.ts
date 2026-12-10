import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import assert from 'node:assert/strict';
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
  readDiskUsage: (dir?: string) => { usedBytes: number; totalBytes: number; pct: number } | null;
  collectSystemMetrics: () => Promise<SystemMetricsSnapshot>;
};

test('systemMetrics parses NVIDIA VRAM CSV, reads disk usage, and formats capacities cleanly', async () => {
  const parsed = systemMetrics.parseNvidiaSmiCsv('2350, 12227, NVIDIA GeForce RTX 5070\n');
  assert.ok(parsed);
  assert.equal(parsed.gpuName, 'NVIDIA GeForce RTX 5070');
  assert.equal(parsed.pct, 19);
  assert.equal(formatCapacityPair(parsed.usedBytes, parsed.totalBytes), '2.3 GB / 11.9 GB');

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

test('ContextPanel replaces the right-sidebar memory switch with system performance metrics including VRAM', () => {
  const budget: TurnContextBudget = {
    totalLimit: 32768,
    segments: [
      { key: 'core', name: 'Core instructions', description: '', tokens: 3800, color: '#fff', isHeld: false, isFree: false },
      { key: 'free', name: 'Free', description: '', tokens: 12000, color: '#0f0', isHeld: false, isFree: true },
    ],
  };

  const html = renderToStaticMarkup(
    React.createElement(ContextPanel, {
      embedded: true,
      budget,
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
  assert.ok(html.includes('24.7 GB / 62.4 GB'));
  assert.ok(html.includes('data-testid="metric-row-vram"'));
  assert.ok(html.includes('2.3 GB / 11.9 GB'));
  assert.ok(html.includes('data-testid="metric-row-disk"'));
  assert.ok(html.includes('839 GB / 1.50 TB'));
});
