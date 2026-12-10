const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CACHE_TTL_MS = 2500;

let prevCpuTimes = null;
let lastSnapshot = null;
let lastSnapshotAt = 0;
let inflightSnapshotPromise = null;
let nvidiaUnavailable = false;

function sampleCpuPercent() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  if (!prevCpuTimes) {
    prevCpuTimes = { idle, total };
    return 0;
  }
  const idleDelta = idle - prevCpuTimes.idle;
  const totalDelta = total - prevCpuTimes.total;
  prevCpuTimes = { idle, total };
  if (totalDelta <= 0) return 0;
  const pct = Math.round(((totalDelta - idleDelta) / totalDelta) * 100);
  return Math.max(0, Math.min(100, pct));
}

function readDiskUsage(targetPath = process.cwd()) {
  try {
    if (typeof fs.statfsSync !== 'function') return null;
    const root = path.parse(path.resolve(targetPath)).root || targetPath;
    const stat = fs.statfsSync(root);
    const bsize = Number(stat.bsize || 0);
    const blocks = Number(stat.blocks || 0);
    const bavail = Number(stat.bavail ?? stat.bfree ?? 0);
    const totalBytes = bsize * blocks;
    const freeBytes = bsize * bavail;
    if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null;
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const pct = Math.max(0, Math.min(100, Math.round((usedBytes / totalBytes) * 100)));
    return { usedBytes, totalBytes, pct };
  } catch {
    return null;
  }
}

function parseNvidiaSmiCsv(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return null;
  let usedMiB = 0;
  let totalMiB = 0;
  const names = [];
  for (const rawLine of stdout.trim().split(/\r?\n/)) {
    const parts = rawLine.split(',').map((p) => p.trim());
    if (parts.length < 2) continue;
    const used = Number(parts[0]);
    const total = Number(parts[1]);
    if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) continue;
    usedMiB += used;
    totalMiB += total;
    if (parts[2]) names.push(parts[2]);
  }
  if (totalMiB <= 0) return null;
  const usedBytes = Math.round(usedMiB * 1024 * 1024);
  const totalBytes = Math.round(totalMiB * 1024 * 1024);
  const pct = Math.max(0, Math.min(100, Math.round((usedMiB / totalMiB) * 100)));
  return {
    usedBytes,
    totalBytes,
    pct,
    gpuName: names.length > 0 ? names.join(' + ') : undefined,
  };
}

function queryNvidiaVram() {
  if (nvidiaUnavailable) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      execFile(
        'nvidia-smi',
        ['--query-gpu=memory.used,memory.total,name', '--format=csv,noheader,nounits'],
        { timeout: 1000, windowsHide: true },
        (err, stdout) => {
          if (err) {
            if (err.code === 'ENOENT') {
              nvidiaUnavailable = true;
            }
            resolve(null);
            return;
          }
          resolve(parseNvidiaSmiCsv(stdout));
        },
      );
    } catch {
      nvidiaUnavailable = true;
      resolve(null);
    }
  });
}

async function collectSystemMetrics() {
  const now = Date.now();
  if (lastSnapshot && now - lastSnapshotAt < CACHE_TTL_MS) {
    return lastSnapshot;
  }
  if (inflightSnapshotPromise) {
    return inflightSnapshotPromise;
  }

  inflightSnapshotPromise = (async () => {
    try {
      const cpuPct = sampleCpuPercent();
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const usedMem = Math.max(0, totalMem - freeMem);
      const memPct = totalMem > 0 ? Math.max(0, Math.min(100, Math.round((usedMem / totalMem) * 100))) : 0;
      const disk = readDiskUsage(process.cwd());
      const vram = await queryNvidiaVram();

      const snapshot = {
        timestamp: Date.now(),
        cpuPct,
        memory: {
          usedBytes: usedMem,
          totalBytes: totalMem,
          pct: memPct,
        },
        vram,
        disk,
      };
      lastSnapshot = snapshot;
      lastSnapshotAt = snapshot.timestamp;
      return snapshot;
    } finally {
      inflightSnapshotPromise = null;
    }
  })();

  return inflightSnapshotPromise;
}

module.exports = {
  collectSystemMetrics,
  parseNvidiaSmiCsv,
  readDiskUsage,
};
