export interface StorageCapacityMetric {
  usedBytes: number;
  totalBytes: number;
  pct: number;
  gpuName?: string;
}

export interface SystemMetricsSnapshot {
  timestamp: number;
  cpuPct: number;
  memory: StorageCapacityMetric;
  vram: StorageCapacityMetric | null;
  disk: StorageCapacityMetric | null;
}

const GIB = 1024 ** 3;
const TIB = 1024 ** 4;
const MIB = 1024 ** 2;

export function formatCapacityPair(usedBytes: number, totalBytes: number): string {
  const safeUsed = Math.max(0, usedBytes);
  const safeTotal = Math.max(0, totalBytes);
  if (safeTotal >= TIB) {
    const usedStr =
      safeUsed >= TIB ? `${(safeUsed / TIB).toFixed(2)} TB` : `${Math.round(safeUsed / GIB)} GB`;
    const totalStr = `${(safeTotal / TIB).toFixed(2)} TB`;
    return `${usedStr} / ${totalStr}`;
  }
  if (safeTotal >= GIB) {
    const usedGb = safeUsed / GIB;
    const totalGb = safeTotal / GIB;
    const fmt = (n: number) => (n >= 100 ? n.toFixed(0) : n.toFixed(1));
    return `${fmt(usedGb)} GB / ${fmt(totalGb)} GB`;
  }
  const usedMb = Math.round(safeUsed / MIB);
  const totalMb = Math.round(safeTotal / MIB);
  return `${usedMb} MB / ${totalMb} MB`;
}

let cachedMetricsSnapshot: SystemMetricsSnapshot | null = null;

export function getCachedSystemMetrics(): SystemMetricsSnapshot | null {
  return cachedMetricsSnapshot;
}

export async function fetchSystemMetricsApi(
  signal?: AbortSignal,
): Promise<SystemMetricsSnapshot | null> {
  if (typeof fetch !== 'function' || typeof window === 'undefined') return null;
  try {
    const resp = await fetch('/api/system/metrics', { cache: 'no-store', signal });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      ok?: boolean;
      metrics?: SystemMetricsSnapshot;
    };
    if (data?.ok && data.metrics) {
      cachedMetricsSnapshot = data.metrics;
      return data.metrics;
    }
    return null;
  } catch {
    return null;
  }
}
