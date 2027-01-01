import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GitFork, Maximize2, Minus, Network, Plus } from 'lucide-react';
import {
  buildVaultTree,
  normalizeLinkTarget,
  type VaultGraph,
  type VaultTreeNode,
} from '../../core/obsidianVault';

export type VaultGraphLayout = 'force' | 'tree';

interface VaultGraphCanvasProps {
  graph: VaultGraph;
  visibleNodeIds: Set<string>;
  /** Optional search-match subset — non-matching nodes dim smoothly instead of disappearing. */
  highlightedNodeIds?: Set<string> | null;
  selectedNoteId: string | null;
  inPromptIds: Set<string>;
  variant?: 'full' | 'local';
  defaultLayout?: VaultGraphLayout;
  /** Optional right padding in pixels (e.g. when the floating Peek drawer covers the right side). */
  rightInsetPx?: number;
  onSelectNote: (noteId: string) => void;
  onCreateGhostNote?: (targetTitle: string, parentNoteId?: string) => void;
}

interface SimNode {
  id: string;
  title: string;
  isGhost: boolean;
  parentNoteId?: string;
  isPinned: boolean;
  isDisabled: boolean;
  degree: number;
  primaryTag?: string;
  x: number;
  y: number;
  tx: number; // target position in tree mode
  ty: number;
  vx: number;
  vy: number;
  radius: number;
}

interface RenderEdge {
  sourceId: string;
  targetId: string;
  isGhost: boolean;
}

interface Palette {
  bg: string;
  surface: string;
  line: string;
  ink: string;
  ink2: string;
  mute: string;
  accent: string;
  isDark: boolean;
}

const TAG_HUES_LIGHT = ['#2563eb', '#0d9488', '#7c3aed', '#d97706', '#db2777', '#059669'];
const TAG_HUES_DARK = ['#60a5fa', '#2dd4bf', '#a78bfa', '#fbbf24', '#f472b6', '#34d399'];

function parseColorRgb(color: string): [number, number, number] | null {
  const c = color.trim();
  if (c.startsWith('#')) {
    const hex = c.slice(1);
    const full =
      hex.length === 3
        ? hex
            .split('')
            .map((ch) => ch + ch)
            .join('')
        : hex.slice(0, 6);
    if (full.length === 6) {
      const r = Number.parseInt(full.slice(0, 2), 16);
      const g = Number.parseInt(full.slice(2, 4), 16);
      const b = Number.parseInt(full.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    }
  }
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return null;
}

function withAlpha(color: string, alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  const rgb = parseColorRgb(color);
  return rgb ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamped})` : color;
}

function readThemePalette(el: HTMLElement | null): Palette {
  const fallback: Palette = {
    bg: '#f7f8fa',
    surface: '#ffffff',
    line: '#e2e6ed',
    ink: '#17191d',
    ink2: '#4d5563',
    mute: '#8b93a1',
    accent: '#2563eb',
    isDark: false,
  };
  if (!el || typeof window === 'undefined') return fallback;
  const cs = getComputedStyle(el);
  const pick = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb;
  const bg = pick('--lc-bg', fallback.bg);
  const rgb = parseColorRgb(bg);
  const luminance = rgb ? (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255 : 0.9;
  return {
    bg,
    surface: pick('--lc-surface', fallback.surface),
    line: pick('--lc-surf-line', pick('--lc-line', fallback.line)),
    ink: pick('--lc-ink', fallback.ink),
    ink2: pick('--lc-ink2', fallback.ink2),
    mute: pick('--lc-mute', fallback.mute),
    accent: pick('--lc-accent', fallback.accent),
    isDark: luminance < 0.48,
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function getTagColor(tag: string | undefined, palette: Palette): string {
  if (!tag) return palette.ink2;
  const list = palette.isDark ? TAG_HUES_DARK : TAG_HUES_LIGHT;
  return list[hashString(tag) % list.length];
}

function computeTreeLayoutPositions(
  roots: VaultTreeNode[],
  unlinkedIds: string[],
  nodeIds: Set<string>,
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  const xStep = 220;
  const yStep = 64;
  let nextLeafY = 0;

  const visit = (node: VaultTreeNode, depth: number) => {
    const realId = node.id;
    const isRef = realId.includes('::ref::');
    if (isRef) return null;
    if (!nodeIds.has(realId)) return null;

    const childYs: number[] = [];
    for (const child of node.children) {
      const cy = visit(child, depth + 1);
      if (cy !== null) childYs.push(cy);
    }

    let y: number;
    if (childYs.length === 0) {
      y = nextLeafY;
      nextLeafY += yStep;
    } else {
      y = (childYs[0] + childYs[childYs.length - 1]) / 2;
    }

    positions.set(realId, { x: depth * xStep, y });
    return y;
  };

  for (let i = 0; i < roots.length; i++) {
    if (i > 0) nextLeafY += 28;
    visit(roots[i], 0);
  }

  // Place unlinked notes in a neat secondary row below the tree
  if (unlinkedIds.length > 0) {
    const baseY = nextLeafY + (roots.length > 0 ? 52 : 0);
    const cols = Math.max(3, Math.ceil(Math.sqrt(unlinkedIds.length)));
    unlinkedIds.forEach((id, idx) => {
      if (!nodeIds.has(id)) return;
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      positions.set(id, { x: col * 175, y: baseY + row * 60 });
    });
  }

  // Center around (0, 0)
  if (positions.size > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of positions.values()) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    for (const [id, p] of positions.entries()) {
      positions.set(id, { x: p.x - cx, y: p.y - cy });
    }
  }

  return positions;
}

export const VaultGraphCanvas: React.FC<VaultGraphCanvasProps> = ({
  graph,
  visibleNodeIds,
  highlightedNodeIds = null,
  selectedNoteId,
  inPromptIds,
  variant = 'full',
  defaultLayout = 'force',
  rightInsetPx = 0,
  onSelectNote,
  onCreateGhostNote,
}) => {
  const isLocal = variant === 'local';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [layout, setLayout] = useState<VaultGraphLayout>(defaultLayout);
  const [showIsolated, setShowIsolated] = useState(true);
  const [showGhosts, setShowGhosts] = useState(!isLocal);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: isLocal ? 280 : 680, height: isLocal ? 190 : 480 });

  const cameraRef = useRef({ x: 0, y: 0, zoom: 1 });
  const targetCameraRef = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const energyRef = useRef(1);
  const rafRef = useRef<number | null>(null);
  const needsAutoFitRef = useRef(true);
  const dragRef = useRef<{
    mode: 'none' | 'pan' | 'node';
    nodeId?: string;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  }>({ mode: 'none', startX: 0, startY: 0, originX: 0, originY: 0, moved: false });

  const { nodes: graphNodes, edges: graphEdges, treePositions } = useMemo(() => {
    const baseNodes = graph.nodes.filter((n) => visibleNodeIds.has(n.id));
    const baseSet = new Set(baseNodes.map((n) => n.id));
    const realEdges: RenderEdge[] = graph.edges
      .filter((e) => baseSet.has(e.sourceId) && baseSet.has(e.targetId))
      .map((e) => ({ sourceId: e.sourceId, targetId: e.targetId, isGhost: false }));

    const connectedIds = new Set<string>();
    for (const e of realEdges) {
      connectedIds.add(e.sourceId);
      connectedIds.add(e.targetId);
    }

    const activeNodes =
      showIsolated || isLocal
        ? baseNodes
        : baseNodes.filter((n) => connectedIds.has(n.id) || (showGhosts && n.unresolvedTargets.length > 0));
    const activeSet = new Set(activeNodes.map((n) => n.id));

    const ghostMap = new Map<string, { id: string; title: string; parentNoteId: string }>();
    const ghostEdges: RenderEdge[] = [];
    if (showGhosts) {
      for (const n of activeNodes) {
        for (const target of n.unresolvedTargets) {
          const gid = `ghost::${normalizeLinkTarget(target)}`;
          if (!ghostMap.has(gid)) {
            ghostMap.set(gid, { id: gid, title: target, parentNoteId: n.id });
          }
          ghostEdges.push({ sourceId: n.id, targetId: gid, isGhost: true });
        }
      }
    }

    const tree = buildVaultTree(graph, activeSet);
    const allIds = new Set([...activeSet, ...ghostMap.keys()]);

    // Build augmented tree roots using canonical ghost IDs for Tree layout
    const mapGhostIds = (tn: VaultTreeNode): VaultTreeNode => {
      if (tn.isGhost) {
        return { ...tn, id: `ghost::${normalizeLinkTarget(tn.title)}` };
      }
      return { ...tn, children: tn.children.map(mapGhostIds) };
    };
    const augmentedRoots = showGhosts
      ? tree.roots.map(mapGhostIds)
      : tree.roots.map((r) => {
          const strip = (tn: VaultTreeNode): VaultTreeNode => ({
            ...tn,
            children: tn.children.filter((c) => !c.isGhost).map(strip),
          });
          return strip(r);
        });

    const tPos = computeTreeLayoutPositions(
      augmentedRoots,
      tree.unlinked.map((n) => n.id),
      allIds,
    );

    const nodes = [
      ...activeNodes.map((n) => ({
        id: n.id,
        title: n.title,
        isGhost: false,
        isPinned: n.isPinned,
        isDisabled: n.isDisabled,
        degree: n.degree,
        primaryTag: n.tags[0],
        radius: isLocal
          ? n.id === selectedNoteId
            ? 8.5
            : 5.5
          : Math.min(16, 6.2 + Math.sqrt(n.degree) * 2.8 + (n.isPinned ? 1.5 : 0)),
      })),
      ...[...ghostMap.values()].map((g) => ({
        id: g.id,
        title: g.title,
        isGhost: true,
        parentNoteId: g.parentNoteId,
        isPinned: false,
        isDisabled: false,
        degree: 0,
        primaryTag: undefined,
        radius: 6,
      })),
    ];

    return {
      nodes,
      edges: [...realEdges.filter((e) => activeSet.has(e.sourceId) && activeSet.has(e.targetId)), ...ghostEdges],
      treePositions: tPos,
    };
  }, [graph, visibleNodeIds, showIsolated, showGhosts, isLocal, selectedNoteId]);

  const adjacency = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const n of graphNodes) map.set(n.id, new Set());
    for (const e of graphEdges) {
      map.get(e.sourceId)?.add(e.targetId);
      map.get(e.targetId)?.add(e.sourceId);
    }
    return map;
  }, [graphNodes, graphEdges]);

  // Sync simulation nodes cleanly without jumping positions
  useEffect(() => {
    const prev = new Map(simNodesRef.current.map((n) => [n.id, n]));
    const count = Math.max(1, graphNodes.length);
    const spread = isLocal ? 68 : Math.max(115, Math.min(260, Math.sqrt(count) * 74));

    simNodesRef.current = graphNodes.map((meta, i) => {
      const existing = prev.get(meta.id);
      const tPos = treePositions.get(meta.id) ?? { x: 0, y: 0 };
      if (existing) {
        return { ...existing, ...meta, tx: tPos.x, ty: tPos.y };
      }
      const golden = i * 2.399963229728653;
      const dist = isLocal && meta.id === selectedNoteId ? 0 : spread * Math.sqrt((i + 0.5) / count);
      const seed = (hashString(meta.id) % 80) / 80 - 0.5;
      return {
        ...meta,
        x: layout === 'tree' ? tPos.x : Math.cos(golden) * dist + seed * 14,
        y: layout === 'tree' ? tPos.y : Math.sin(golden) * dist + seed * 14,
        tx: tPos.x,
        ty: tPos.y,
        vx: 0,
        vy: 0,
      };
    });
    energyRef.current = 1.0;
    if (isLocal || needsAutoFitRef.current) {
      needsAutoFitRef.current = false;
      requestAnimationFrame(() => fitView(true));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphNodes, treePositions, layout, isLocal]);

  // Observe container resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      setCanvasSize({
        width: Math.max(160, Math.floor(rect.width)),
        height: Math.max(140, Math.floor(rect.height)),
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitView = (instant = false) => {
    const nodes = simNodesRef.current;
    if (nodes.length === 0) {
      const home = { x: 0, y: 0, zoom: 1 };
      if (instant) cameraRef.current = home;
      else targetCameraRef.current = home;
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      const px = layout === 'tree' ? n.tx : n.x;
      const py = layout === 'tree' ? n.ty : n.y;
      minX = Math.min(minX, px - n.radius);
      maxX = Math.max(maxX, px + n.radius);
      minY = Math.min(minY, py - n.radius);
      maxY = Math.max(maxY, py + n.radius);
    }
    const effectiveW = Math.max(180, canvasSize.width - rightInsetPx);
    const padX = isLocal ? 95 : 140;
    const padY = isLocal ? 65 : 110;
    const spanX = Math.max(isLocal ? 140 : 220, maxX - minX + padX);
    const spanY = Math.max(isLocal ? 110 : 180, maxY - minY + padY);
    const zoom = Math.max(
      0.35,
      Math.min(isLocal ? 1.25 : 1.35, Math.min(effectiveW / spanX, canvasSize.height / spanY)),
    );
    const shiftWorldX = rightInsetPx > 0 ? rightInsetPx / (2 * zoom) : 0;
    const target = { x: (minX + maxX) / 2 + shiftWorldX, y: (minY + maxY) / 2, zoom };
    if (instant) {
      cameraRef.current = target;
      targetCameraRef.current = null;
    } else {
      targetCameraRef.current = target;
    }
  };

  // Re-fit smoothly when toggling Force <-> Tree
  useEffect(() => {
    energyRef.current = 1.0;
    fitView(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  // Smooth RAF loop: physics + curved edges + subtle pulse + camera interpolation
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cancelled = false;
    let t = 0;

    const render = () => {
      if (cancelled) return;
      t += 0.035;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = rect.width > 16 ? rect.width : canvasSize.width;
      const height = rect.height > 16 ? rect.height : canvasSize.height;
      const targetW = Math.max(1, Math.round(width * dpr));
      const targetH = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      // Smooth camera glide
      const targetCam = targetCameraRef.current;
      if (targetCam) {
        const cam = cameraRef.current;
        cam.x += (targetCam.x - cam.x) * 0.14;
        cam.y += (targetCam.y - cam.y) * 0.14;
        cam.zoom += (targetCam.zoom - cam.zoom) * 0.14;
        if (
          Math.abs(targetCam.x - cam.x) < 0.4 &&
          Math.abs(targetCam.y - cam.y) < 0.4 &&
          Math.abs(targetCam.zoom - cam.zoom) < 0.004
        ) {
          cameraRef.current = targetCam;
          targetCameraRef.current = null;
        }
      }

      const nodes = simNodesRef.current;
      const byId = new Map(nodes.map((n) => [n.id, n]));
      const palette = readThemePalette(containerRef.current);

      // Update positions (Tree glides smoothly; Force runs spring simulation)
      if (layout === 'tree') {
        for (const n of nodes) {
          if (dragRef.current.mode === 'node' && dragRef.current.nodeId === n.id) continue;
          n.x += (n.tx - n.x) * 0.16;
          n.y += (n.ty - n.y) * 0.16;
          n.vx = 0;
          n.vy = 0;
        }
      } else if (energyRef.current > 0.008 && nodes.length > 0) {
        const repulsion = isLocal ? 2400 : 7200;
        const springLen = isLocal ? 74 : 148;
        const springK = 0.036;
        const gravity = isLocal ? 0.025 : 0.009;
        const damping = 0.82;

        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i];
          if (dragRef.current.mode === 'node' && dragRef.current.nodeId === a.id) continue;
          if (isLocal && a.id === selectedNoteId) {
            a.vx -= a.x * 0.25;
            a.vy -= a.y * 0.25;
          } else {
            a.vx -= a.x * gravity;
            a.vy -= a.y * gravity;
          }

          for (let j = i + 1; j < nodes.length; j++) {
            const b = nodes[j];
            let dx = a.x - b.x;
            let dy = a.y - b.y;
            let distSq = dx * dx + dy * dy;
            if (distSq < 1) {
              dx = i % 2 === 0 ? 1 : -1;
              dy = 0.5;
              distSq = 1.25;
            }
            const dist = Math.sqrt(distSq);
            const minGap = a.radius + b.radius + (isLocal ? 34 : 56);
            const rep = repulsion / Math.max(distSq, 800);
            const push = dist < minGap ? rep + (minGap - dist) * 0.2 : rep;
            const fx = (dx / dist) * push;
            const fy = (dy / dist) * push;
            a.vx += fx;
            a.vy += fy;
            if (!(dragRef.current.mode === 'node' && dragRef.current.nodeId === b.id)) {
              b.vx -= fx;
              b.vy -= fy;
            }
          }
        }

        for (const e of graphEdges) {
          const src = byId.get(e.sourceId);
          const dst = byId.get(e.targetId);
          if (!src || !dst) continue;
          const dx = dst.x - src.x;
          const dy = dst.y - src.y;
          const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
          const targetLen = e.isGhost ? springLen * 0.8 : springLen;
          const delta = (dist - targetLen) * springK;
          const fx = (dx / dist) * delta;
          const fy = (dy / dist) * delta;
          if (!(dragRef.current.mode === 'node' && dragRef.current.nodeId === src.id)) {
            src.vx += fx;
            src.vy += fy;
          }
          if (!(dragRef.current.mode === 'node' && dragRef.current.nodeId === dst.id)) {
            dst.vx -= fx;
            dst.vy -= fy;
          }
        }

        let maxSpeed = 0;
        for (const n of nodes) {
          if (dragRef.current.mode === 'node' && dragRef.current.nodeId === n.id) {
            n.vx = 0;
            n.vy = 0;
            continue;
          }
          n.vx *= damping;
          n.vy *= damping;
          const spd = Math.hypot(n.vx, n.vy);
          if (spd > 13) {
            n.vx = (n.vx / spd) * 13;
            n.vy = (n.vy / spd) * 13;
          }
          n.x += n.vx;
          n.y += n.vy;
          maxSpeed = Math.max(maxSpeed, spd);
        }
        energyRef.current = Math.max(maxSpeed * 0.08, energyRef.current * 0.96);
      }

      // Draw frame
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = palette.bg;
      ctx.fillRect(0, 0, width, height);

      const cam = cameraRef.current;
      // Subtle ambient dot grid (only on full graph)
      if (!isLocal) {
        const step = 32 * cam.zoom;
        if (step >= 16) {
          const ox = (((width / 2 - cam.x * cam.zoom) % step) + step) % step;
          const oy = (((height / 2 - cam.y * cam.zoom) % step) + step) % step;
          ctx.fillStyle = withAlpha(palette.mute, palette.isDark ? 0.16 : 0.18);
          for (let gx = ox; gx < width; gx += step) {
            for (let gy = oy; gy < height; gy += step) {
              ctx.beginPath();
              ctx.arc(gx, gy, 0.95, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      }

      const sx = (wx: number) => (wx - cam.x) * cam.zoom + width / 2;
      const sy = (wy: number) => (wy - cam.y) * cam.zoom + height / 2;

      const focusId = hoveredId ?? (isLocal ? null : selectedNoteId);
      const focusNbrs = focusId ? adjacency.get(focusId) : null;
      const hasFocus = Boolean(focusId && byId.has(focusId));
      const hasSearch = Boolean(highlightedNodeIds && highlightedNodeIds.size >= 0);

      // Draw edges (cubic S-curves in Tree layout, gentle quadratic arcs in Force layout)
      for (const e of graphEdges) {
        const src = byId.get(e.sourceId);
        const dst = byId.get(e.targetId);
        if (!src || !dst) continue;

        const isActiveEdge = hasFocus && (e.sourceId === focusId || e.targetId === focusId);
        const searchDim =
          hasSearch &&
          !(highlightedNodeIds?.has(e.sourceId) || highlightedNodeIds?.has(e.targetId));
        const alpha = searchDim
          ? 0.08
          : hasFocus
            ? isActiveEdge
              ? 0.88
              : 0.1
            : e.isGhost
              ? 0.28
              : 0.34;

        const x1 = sx(src.x);
        const y1 = sy(src.y);
        const x2 = sx(dst.x);
        const y2 = sy(dst.y);

        ctx.save();
        if (e.isGhost) ctx.setLineDash([4, 4]);
        const edgeColor = isActiveEdge
          ? palette.accent
          : e.isGhost
            ? palette.mute
            : palette.isDark
              ? palette.ink2
              : palette.mute;
        ctx.strokeStyle = withAlpha(edgeColor, alpha);
        ctx.lineWidth = isActiveEdge ? 2.1 : 1.25;

        let arrowAngle = Math.atan2(y2 - y1, x2 - x1);
        let ex = x2;
        let ey = y2;

        ctx.beginPath();
        if (layout === 'tree') {
          const sameCol = Math.abs(x2 - x1) < 28;
          const isBackEdge = x2 < x1 - 28;
          const isSkipEdge = Math.abs(y2 - y1) < 18 && Math.abs(x2 - x1) > 260;

          if (sameCol) {
            // Side arc for sibling cross-links (e.g. Game Loop -> Upgrades in the same column)
            const bow = Math.max(26, Math.abs(y2 - y1) * 0.35);
            const cx = x1 + bow;
            const cy = (y1 + y2) / 2;
            const endDist = Math.max(1, Math.hypot(x2 - cx, y2 - cy));
            ex = x2 - ((x2 - cx) / endDist) * (dst.radius * cam.zoom + 3);
            ey = y2 - ((y2 - cy) / endDist) * (dst.radius * cam.zoom + 3);
            arrowAngle = Math.atan2(y2 - cy, x2 - cx);
            ctx.moveTo(x1, y1);
            ctx.quadraticCurveTo(cx, cy, ex, ey);
          } else if (isBackEdge || isSkipEdge) {
            // Arc gently above/below so return links never slash straight through middle nodes
            const arcSign = isBackEdge ? 1 : -1;
            const bow = Math.min(64, Math.max(30, Math.abs(x2 - x1) * 0.16)) * arcSign;
            const cx = (x1 + x2) / 2;
            const cy = (y1 + y2) / 2 + bow;
            const endDist = Math.max(1, Math.hypot(x2 - cx, y2 - cy));
            ex = x2 - ((x2 - cx) / endDist) * (dst.radius * cam.zoom + 3);
            ey = y2 - ((y2 - cy) / endDist) * (dst.radius * cam.zoom + 3);
            arrowAngle = Math.atan2(y2 - cy, x2 - cx);
            ctx.moveTo(x1, y1);
            ctx.quadraticCurveTo(cx, cy, ex, ey);
          } else {
            const midX = (x1 + x2) / 2;
            const r2 = dst.radius * cam.zoom + 3;
            ex = x2 - (x2 >= x1 ? r2 : -r2);
            ey = y2;
            arrowAngle = x2 >= x1 ? 0 : Math.PI;
            ctx.moveTo(x1 + (x2 >= x1 ? src.radius * cam.zoom : -src.radius * cam.zoom), y1);
            ctx.bezierCurveTo(midX, y1, midX, y2, ex, ey);
          }
        } else {
          const dx = x2 - x1;
          const dy = y2 - y1;
          const dist = Math.max(1, Math.hypot(dx, dy));
          const curve = Math.min(24, dist * 0.12);
          const nx = -dy / dist;
          const ny = dx / dist;
          const cx = (x1 + x2) / 2 + nx * curve;
          const cy = (y1 + y2) / 2 + ny * curve;
          const endDist = Math.max(1, Math.hypot(x2 - cx, y2 - cy));
          const ux = (x2 - cx) / endDist;
          const uy = (y2 - cy) / endDist;
          ex = x2 - ux * (dst.radius * cam.zoom + 3);
          ey = y2 - uy * (dst.radius * cam.zoom + 3);
          arrowAngle = Math.atan2(y2 - cy, x2 - cx);
          ctx.moveTo(x1, y1);
          ctx.quadraticCurveTo(cx, cy, ex, ey);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        if (!e.isGhost && Math.hypot(x2 - x1, y2 - y1) > 30) {
          const aLen = isActiveEdge ? 7 : 5;
          ctx.beginPath();
          ctx.moveTo(ex, ey);
          ctx.lineTo(
            ex - aLen * Math.cos(arrowAngle - Math.PI / 6),
            ey - aLen * Math.sin(arrowAngle - Math.PI / 6),
          );
          ctx.lineTo(
            ex - aLen * Math.cos(arrowAngle + Math.PI / 6),
            ey - aLen * Math.sin(arrowAngle + Math.PI / 6),
          );
          ctx.closePath();
          ctx.fillStyle = withAlpha(edgeColor, alpha);
          ctx.fill();
        }
        ctx.restore();
      }

      // Draw nodes
      ctx.font = `${isLocal ? '500 10.5px' : '500 11.5px'} Inter, ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      for (const n of nodes) {
        const px = sx(n.x);
        const py = sy(n.y);
        const r = Math.max(isLocal ? 4.5 : 5, n.radius * cam.zoom);
        const isSelected = n.id === selectedNoteId;
        const isHovered = n.id === hoveredId;
        const isNbr = Boolean(focusNbrs?.has(n.id));
        const inPrompt = inPromptIds.has(n.id);
        const searchMiss = hasSearch && !n.isGhost && !highlightedNodeIds?.has(n.id);
        const dimmed = searchMiss || (hasFocus && !isHovered && !isSelected && !isNbr);

        // Soft animated pulse on active/selected node
        if ((isSelected || (inPrompt && !dimmed)) && !n.isGhost) {
          const pulse = isSelected ? Math.sin(t * 2) * 1.6 : 0;
          ctx.beginPath();
          ctx.arc(px, py, r + 5.5 + pulse, 0, Math.PI * 2);
          ctx.fillStyle = withAlpha(palette.accent, isHovered || isSelected ? 0.2 : 0.1);
          ctx.fill();
        }

        if (n.isGhost) {
          ctx.save();
          ctx.setLineDash([2.5, 2.5]);
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fillStyle = withAlpha(palette.surface, dimmed ? 0.2 : 0.9);
          ctx.fill();
          ctx.strokeStyle = withAlpha(isHovered ? palette.accent : palette.mute, dimmed ? 0.22 : 0.78);
          ctx.lineWidth = isHovered ? 1.8 : 1.2;
          ctx.stroke();
          ctx.restore();
        } else {
          const nodeColor = n.isDisabled
            ? palette.mute
            : n.isPinned || isSelected || isHovered
              ? palette.accent
              : n.primaryTag
                ? getTagColor(n.primaryTag, palette)
                : n.degree > 0
                  ? palette.ink2
                  : palette.mute;

          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fillStyle = withAlpha(nodeColor, dimmed ? 0.18 : n.isDisabled ? 0.45 : 0.94);
          ctx.fill();

          ctx.strokeStyle = withAlpha(
            isSelected || isHovered ? palette.ink : palette.bg,
            dimmed ? 0.18 : 0.9,
          );
          ctx.lineWidth = isSelected || isHovered ? 2.2 : 1.5;
          ctx.stroke();

          if (inPrompt && !dimmed && r >= 6) {
            ctx.beginPath();
            ctx.arc(px, py, Math.max(1.8, r * 0.28), 0, Math.PI * 2);
            ctx.fillStyle = palette.bg;
            ctx.fill();
          }
        }

        const showLabel =
          !dimmed
            ? isHovered ||
              isSelected ||
              isNbr ||
              layout === 'tree' ||
              isLocal ||
              cam.zoom >= 0.68 ||
              nodes.length <= 18
            : layout === 'tree' && !isLocal && !n.isGhost;

        if (showLabel) {
          const maxLen = isLocal ? 18 : 24;
          const label = n.title.length > maxLen ? `${n.title.slice(0, maxLen - 1)}…` : n.title;
          const ly = py + r + 5;
          const tw = ctx.measureText(label).width;
          ctx.fillStyle = withAlpha(
            palette.bg,
            dimmed ? 0.45 : isHovered || isSelected ? 0.92 : 0.78,
          );
          ctx.beginPath();
          ctx.roundRect(px - tw / 2 - 4, ly - 1.5, tw + 8, isLocal ? 13 : 15, 4);
          ctx.fill();

          ctx.fillStyle = withAlpha(
            n.isGhost ? palette.mute : isHovered || isSelected ? palette.ink : palette.ink2,
            dimmed ? 0.28 : 1,
          );
          ctx.fillText(label, px, ly + 0.5);
        }
      }

      ctx.restore();
      rafRef.current = requestAnimationFrame(render);
    };

    rafRef.current = requestAnimationFrame(render);
    return () => {
      cancelled = true;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [
    canvasSize,
    graphEdges,
    adjacency,
    hoveredId,
    selectedNoteId,
    inPromptIds,
    layout,
    isLocal,
    highlightedNodeIds,
  ]);

  const hitTest = (clientX: number, clientY: number): SimNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const cam = cameraRef.current;
    const nodes = simNodesRef.current;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      const sx = (n.x - cam.x) * cam.zoom + canvasSize.width / 2;
      const sy = (n.y - cam.y) * cam.zoom + canvasSize.height / 2;
      if (Math.hypot(px - sx, py - sy) <= Math.max(11, n.radius * cam.zoom + 6)) {
        return n;
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const hit = hitTest(e.clientX, e.clientY);
    e.currentTarget.setPointerCapture(e.pointerId);
    targetCameraRef.current = null;
    if (hit) {
      dragRef.current = {
        mode: 'node',
        nodeId: hit.id,
        startX: e.clientX,
        startY: e.clientY,
        originX: hit.x,
        originY: hit.y,
        moved: false,
      };
    } else {
      dragRef.current = {
        mode: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        originX: cameraRef.current.x,
        originY: cameraRef.current.y,
        moved: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag.mode === 'node' && drag.nodeId) {
      const dx = (e.clientX - drag.startX) / cameraRef.current.zoom;
      const dy = (e.clientY - drag.startY) / cameraRef.current.zoom;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      const node = simNodesRef.current.find((n) => n.id === drag.nodeId);
      if (node) {
        node.x = drag.originX + dx;
        node.y = drag.originY + dy;
        node.tx = node.x;
        node.ty = node.y;
        energyRef.current = Math.max(energyRef.current, 0.35);
      }
      return;
    }
    if (drag.mode === 'pan') {
      const dx = (e.clientX - drag.startX) / cameraRef.current.zoom;
      const dy = (e.clientY - drag.startY) / cameraRef.current.zoom;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      cameraRef.current.x = drag.originX - dx;
      cameraRef.current.y = drag.originY - dy;
      return;
    }
    const hit = hitTest(e.clientX, e.clientY);
    setHoveredId(hit ? hit.id : null);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag.mode === 'node' && drag.nodeId && !drag.moved) {
      const node = simNodesRef.current.find((n) => n.id === drag.nodeId);
      if (node?.isGhost) {
        onCreateGhostNote?.(node.title, node.parentNoteId);
      } else if (node) {
        onSelectNote(node.id);
      }
    }
    dragRef.current = { mode: 'none', startX: 0, startY: 0, originX: 0, originY: 0, moved: false };
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    targetCameraRef.current = null;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    cameraRef.current.zoom = Math.max(0.3, Math.min(2.6, cameraRef.current.zoom * factor));
  };

  const realCount = graphNodes.filter((n) => !n.isGhost).length;
  const realEdgeCount = graphEdges.filter((e) => !e.isGhost).length;

  return (
    <div
      data-testid={isLocal ? 'vault-local-graph' : 'vault-graph-container'}
      className={`relative flex w-full flex-1 flex-col overflow-hidden bg-[var(--lc-bg)] ${
        isLocal ? 'h-[190px] rounded-[10px] border border-[var(--lc-surf-line)]' : 'h-full min-h-[260px]'
      }`}
    >
      {!isLocal && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-[var(--lc-line)]/70 bg-[var(--lc-bg)] px-2.5 py-1.5">
          <div className="flex items-center gap-0.5 rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-0.5">
            <button
              type="button"
              data-testid="vault-layout-force"
              onClick={() => setLayout('force')}
              className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[11px] font-medium transition-colors ${
                layout === 'force'
                  ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)]'
                  : 'text-[var(--lc-ink2)] hover:text-[var(--lc-ink)]'
              }`}
            >
              <Network className="h-3 w-3" />
              Force
            </button>
            <button
              type="button"
              data-testid="vault-layout-tree"
              onClick={() => setLayout('tree')}
              className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[11px] font-medium transition-colors ${
                layout === 'tree'
                  ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)]'
                  : 'text-[var(--lc-ink2)] hover:text-[var(--lc-ink)]'
              }`}
            >
              <GitFork className="h-3 w-3" />
              Tree
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-0.5 rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-0.5">
            <button
              type="button"
              title="Toggle planned/unresolved wikilinks"
              onClick={() => setShowGhosts((v) => !v)}
              className={`rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                showGhosts
                  ? 'bg-[var(--lc-surf-hover)] text-[var(--lc-ink)]'
                  : 'text-[var(--lc-mute)] hover:text-[var(--lc-ink2)]'
              }`}
            >
              Ghosts
            </button>
            <button
              type="button"
              title="Toggle unlinked notes"
              onClick={() => setShowIsolated((v) => !v)}
              className={`rounded-[5px] px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                showIsolated
                  ? 'bg-[var(--lc-surf-hover)] text-[var(--lc-ink)]'
                  : 'text-[var(--lc-mute)] hover:text-[var(--lc-ink2)]'
              }`}
            >
              Unlinked
            </button>
            <div className="mx-0.5 h-3.5 w-px bg-[var(--lc-surf-line)]" />
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => {
                targetCameraRef.current = null;
                cameraRef.current.zoom = Math.max(0.3, cameraRef.current.zoom * 0.82);
              }}
              className="rounded-[5px] p-1 text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
            >
              <Minus className="h-3 w-3" />
            </button>
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => {
                targetCameraRef.current = null;
                cameraRef.current.zoom = Math.min(2.6, cameraRef.current.zoom * 1.22);
              }}
              className="rounded-[5px] p-1 text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
            >
              <Plus className="h-3 w-3" />
            </button>
            <button
              type="button"
              aria-label="Fit graph"
              title="Fit graph"
              onClick={() => fitView(false)}
              className="rounded-[5px] p-1 text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
            >
              <Maximize2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-hidden">
        {graphNodes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-[12.5px] text-[var(--lc-mute)]">
            <p>{isLocal ? 'No linked notes yet.' : 'No notes in graph.'}</p>
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            data-testid={isLocal ? 'vault-local-graph-canvas' : 'vault-graph-canvas'}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              setHoveredId(null);
              dragRef.current.mode = 'none';
            }}
            onWheel={handleWheel}
            className={`block h-full w-full touch-none ${
              hoveredId ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'
            }`}
          />
        )}

        {!isLocal && (
          <div className="pointer-events-none absolute bottom-2.5 left-2.5 flex flex-wrap items-center gap-2 rounded-[8px] border border-[var(--lc-surf-line)]/80 bg-[var(--lc-surface)]/88 px-2.5 py-1 text-[10.5px] text-[var(--lc-ink2)] backdrop-blur-sm">
            <span className="font-medium text-[var(--lc-ink)]">
              {realCount} {realCount === 1 ? 'note' : 'notes'} · {realEdgeCount}{' '}
              {realEdgeCount === 1 ? 'link' : 'links'}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--lc-accent)]" />
              Pinned
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full border border-dashed border-[var(--lc-mute)]" />
              Ghost
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
