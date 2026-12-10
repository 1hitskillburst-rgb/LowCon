const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CACHE_TTL_MS = 2500;

function readCpuTotals() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  return { idle, total };
}

let prevCpuTimes = readCpuTotals();
let lastSnapshot = null;
let lastSnapshotAt = 0;
let inflightSnapshotPromise = null;
let nvidiaCommand = null;
let nvidiaUnavailable = false;
let windowsGpuUnavailable = false;

function sampleCpuPercent() {
  const current = readCpuTotals();
  if (!prevCpuTimes) {
    prevCpuTimes = current;
    return 0;
  }
  const idleDelta = current.idle - prevCpuTimes.idle;
  const totalDelta = current.total - prevCpuTimes.total;
  prevCpuTimes = current;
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

function getNvidiaSmiCandidates() {
  if (nvidiaCommand) return [nvidiaCommand];
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    return [
      'nvidia-smi',
      path.join(systemRoot, 'System32', 'nvidia-smi.exe'),
      path.join(programFiles, 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe'),
    ];
  }
  return ['nvidia-smi'];
}

function execFilePromise(cmd, args, options) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, options, (err, stdout) => {
        resolve({ err, stdout: typeof stdout === 'string' ? stdout : '' });
      });
    } catch (err) {
      resolve({ err, stdout: '' });
    }
  });
}

async function queryNvidiaVram() {
  if (nvidiaUnavailable) {
    return null;
  }
  const candidates = getNvidiaSmiCandidates();
  let allMissing = true;
  for (const cmd of candidates) {
    if (path.isAbsolute(cmd) && !fs.existsSync(cmd)) {
      continue;
    }
    const { err, stdout } = await execFilePromise(
      cmd,
      ['--query-gpu=memory.used,memory.total,name', '--format=csv,noheader,nounits'],
      { timeout: 2500, windowsHide: true },
    );
    if (!err) {
      const parsed = parseNvidiaSmiCsv(stdout);
      if (parsed) {
        nvidiaCommand = cmd;
        return parsed;
      }
      allMissing = false;
      continue;
    }
    if (err.code !== 'ENOENT') {
      allMissing = false;
    }
  }
  if (allMissing) {
    nvidiaUnavailable = true;
  }
  return null;
}

function readLinuxDrmVram(drmRoot = '/sys/class/drm') {
  try {
    if (!fs.existsSync(drmRoot)) return null;
    const entries = fs.readdirSync(drmRoot);
    let usedBytes = 0;
    let totalBytes = 0;
    for (const entry of entries) {
      if (!/^card\d+$/.test(entry)) continue;
      const devDir = path.join(drmRoot, entry, 'device');
      const totalPath = path.join(devDir, 'mem_info_vram_total');
      const usedPath = path.join(devDir, 'mem_info_vram_used');
      if (!fs.existsSync(totalPath) || !fs.existsSync(usedPath)) continue;
      const total = Number(fs.readFileSync(totalPath, 'utf8').trim());
      const used = Number(fs.readFileSync(usedPath, 'utf8').trim());
      if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(used) || used < 0) continue;
      totalBytes += total;
      usedBytes += Math.min(used, total);
    }
    if (totalBytes <= 0) return null;
    const pct = Math.max(0, Math.min(100, Math.round((usedBytes / totalBytes) * 100)));
    return { usedBytes, totalBytes, pct };
  } catch {
    return null;
  }
}

function parseWindowsGpuVramJson(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return null;
  try {
    const parsed = JSON.parse(stdout.trim());
    const usedBytes = Number(parsed?.usedBytes ?? 0);
    const totalBytes = Number(parsed?.totalBytes ?? 0);
    if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null;
    const clampedUsed = Math.max(0, Math.min(totalBytes, Number.isFinite(usedBytes) ? usedBytes : 0));
    const pct = Math.max(0, Math.min(100, Math.round((clampedUsed / totalBytes) * 100)));
    const gpuName =
      typeof parsed?.gpuName === 'string' && parsed.gpuName.trim()
        ? parsed.gpuName.trim()
        : undefined;
    return {
      usedBytes: Math.round(clampedUsed),
      totalBytes: Math.round(totalBytes),
      pct,
      gpuName,
    };
  } catch {
    return null;
  }
}

async function queryWindowsGpuVram() {
  if (process.platform !== 'win32' || windowsGpuUnavailable) {
    return null;
  }
  const psScript = [
    '$used = 0;',
    'try { $c = Get-Counter "\\GPU Adapter Memory(*)\\Dedicated Usage" -ErrorAction Stop; $used = ($c.CounterSamples | Measure-Object -Property CookedValue -Sum).Sum } catch { $used = 0 }',
    '$total = 0; $names = @();',
    'try {',
    '  $keys = Get-ItemProperty -Path "HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*" -ErrorAction SilentlyContinue;',
    '  foreach ($k in $keys) {',
    '    $mem = $k."HardwareInformation.qwMemorySize";',
    '    if ($mem -and [double]$mem -gt 0) {',
    '      $total += [double]$mem;',
    '      if ($k."HardwareInformation.AdapterString") { $names += [string]$k."HardwareInformation.AdapterString" }',
    '    }',
    '  }',
    '} catch {}',
    'if ($total -le 0) {',
    '  try {',
    '    $gpus = Get-CimInstance Win32_VideoController -ErrorAction Stop;',
    '    foreach ($g in $gpus) {',
    '      if ($g.AdapterRAM -and [double]$g.AdapterRAM -gt 0) { $total += [double]$g.AdapterRAM; if ($g.Name) { $names += [string]$g.Name } }',
    '    }',
    '  } catch {}',
    '}',
    'if ($total -gt 0) { @{ usedBytes = [double]$used; totalBytes = [double]$total; gpuName = ($names | Select-Object -Unique) -join " + " } | ConvertTo-Json -Compress }',
  ].join(' ');

  const { err, stdout } = await execFilePromise(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    { timeout: 2500, windowsHide: true },
  );
  if (err) {
    if (err.code === 'ENOENT') {
      windowsGpuUnavailable = true;
    }
    return null;
  }
  const parsed = parseWindowsGpuVramJson(stdout);
  if (!parsed) {
    windowsGpuUnavailable = true;
  }
  return parsed;
}

async function queryVram() {
  const nvidia = await queryNvidiaVram();
  if (nvidia) return nvidia;
  if (process.platform === 'linux') {
    const drm = readLinuxDrmVram();
    if (drm) return drm;
  }
  if (process.platform === 'win32') {
    const winGpu = await queryWindowsGpuVram();
    if (winGpu) return winGpu;
  }
  return null;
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
      const vram = await queryVram();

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
  parseWindowsGpuVramJson,
  readDiskUsage,
  readLinuxDrmVram,
};
