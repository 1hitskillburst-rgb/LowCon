import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import type { VaultGraph, VaultGraphNode } from '../../core/obsidianVault';

interface VaultGraphCanvasProps {
  graph: VaultGraph;
  visibleNodeIds: Set<string>;
  selectedNoteId: string | null;
  inPromptIds: Set<string>;
  onSelectNote: (noteId: string) => void;
}

interface SimNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  meta: VaultGraphNode;
}

interface Palette {
  bg: string;
  surface: string;
  line: string;
  ink: string;
  ink2: string;
  mute: string;
  accent: string;
}

function readThemePalette(el: HTMLElement | null): Palette {
  const fallback: Palette = {
    bg: '#111318',
    surface: '#1b1f27',
    line: '#2c3340',
    ink: '#eef1f6',
    ink2: '#b6bfd0',
    mute: '#7b8597',
    accent: '#4f8cff',
  };
  if (!el || typeof window === 'undefined') return fallback;
  const cs = getComputedStyle(el);
  const pick = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb;
  return {
    bg: pick('--lc-bg', fallback.bg),
    surface: pick('--lc-surface', fallback.surface),
    line: pick('--lc-surf-line', pick('--lc-line', fallback.line)),
    ink: pick('--lc-ink', fallback.ink),
    ink2: pick('--lc-ink2', fallback.ink2),
    mute: pick('--lc-mute', fallback.mute),
    accent: pick('--lc-accent', fallback.accent),
  };
}

function hashSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function hexOrCssWithAlpha(color: string, alpha: number): string {
  const clamped = Math.max(0, Math.min(1, alpha));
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
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgba(${r}, ${g}, ${b}, ${clamped})`;
      }
    }
  }
  const rgbMatch = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}, ${clamped})`;
  }
  return c;
}

export const VaultGraphCanvas: React.FC<VaultGraphCanvasProps> = ({
  graph,
  visibleNodeIds,
  selectedNoteId,
  inPromptIds,
  onSelectNote,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [showIsolated, setShowIsolated] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 640, height: 460 });

  // Camera transform in world coords -> screen coords
  const cameraRef = useRef({ x: 0, y: 0, zoom: 1 });
  const simNodesRef = useRef<SimNode[]>([]);
  const energyRef = useRef(1);
  const rafRef = useRef<number | null>(null);
  const dragRef = useRef<{
    mode: 'none' | 'pan' | 'node';
    nodeId?: string;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  }>({ mode: 'none', startX: 0, startY: 0, originX: 0, originY: 0, moved: false });

  const filteredGraph = useMemo(() => {
    const baseNodes = graph.nodes.filter((n) => visibleNodeIds.has(n.id));
    const baseSet = new Set(baseNodes.map((n) => n.id));
    const edges = graph.edges.filter((e) => baseSet.has(e.sourceId) && baseSet.has(e.targetId));
    const connectedIds = new Set<string>();
    for (const e of edges) {
      connectedIds.add(e.sourceId);
      connectedIds.add(e.targetId);
    }
    const nodes = showIsolated ? baseNodes : baseNodes.filter((n) => connectedIds.has(n.id));
    const finalSet = new Set(nodes.map((n) => n.id));
    return {
      nodes,
      edges: edges.filter((e) => finalSet.has(e.sourceId) && finalSet.has(e.targetId)),
    };
  }, [graph, visibleNodeIds, showIsolated]);

  const adjacency = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const n of filteredGraph.nodes) map.set(n.id, new Set());
    for (const e of filteredGraph.edges) {
      map.get(e.sourceId)?.add(e.targetId);
      map.get(e.targetId)?.add(e.sourceId);
    }
    return map;
  }, [filteredGraph]);

  // Keep simulation node positions stable across small updates
  useEffect(() => {
    const prevById = new Map(simNodesRef.current.map((sn) => [sn.id, sn]));
    const count = Math.max(1, filteredGraph.nodes.length);
    const baseSpread = Math.max(120, Math.min(280, Math.sqrt(count) * 78));

    simNodesRef.current = filteredGraph.nodes.map((meta, i) => {
      const existing = prevById.get(meta.id);
      const radius = Math.min(18, 6.5 + Math.sqrt(meta.degree) * 3.1 + (meta.isPinned ? 1.5 : 0));
      if (existing) {
        return { ...existing, meta, radius };
      }
      const goldenAngle = i * 2.399963229728653;
      const dist = baseSpread * Math.sqrt((i + 0.5) / count);
      const jitter = ((hashSeed(meta.id) % 100) / 100 - 0.5) * 24;
      return {
        id: meta.id,
        x: Math.cos(goldenAngle) * dist + jitter,
        y: Math.sin(goldenAngle) * dist + jitter,
        vx: 0,
        vy: 0,
        radius,
        meta,
      };
    });
    energyRef.current = 1.0;
  }, [filteredGraph.nodes]);

  // Observe container resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      setCanvasSize({
        width: Math.max(260, Math.floor(rect.width)),
        height: Math.max(240, Math.floor(rect.height)),
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitView = () => {
    const nodes = simNodesRef.current;
    if (nodes.length === 0) {
      cameraRef.current = { x: 0, y: 0, zoom: 1 };
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x - n.radius);
      maxX = Math.max(maxX, n.x + n.radius);
      minY = Math.min(minY, n.y - n.radius);
      maxY = Math.max(maxY, n.y + n.radius);
    }
    const spanX = Math.max(180, maxX - minX + 140);
    const spanY = Math.max(160, maxY - minY + 120);
    const zoom = Math.max(0.35, Math.min(1.6, Math.min(canvasSize.width / spanX, canvasSize.height / spanY)));
    cameraRef.current = {
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
      zoom,
    };
    energyRef.current = Math.max(energyRef.current, 0.05);
  };

  // Main physics + canvas draw loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cancelled = false;
    const render = () => {
      if (cancelled) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const { width, height } = canvasSize;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      const nodes = simNodesRef.current;
      const byId = new Map(nodes.map((n) => [n.id, n]));
      const palette = readThemePalette(containerRef.current);

      // Gentle force simulation step
      if (energyRef.current > 0.008 && nodes.length > 0) {
        const repulsion = 6200;
        const springLen = 135;
        const springK = 0.032;
        const gravity = 0.0085;
        const damping = 0.84;

        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i];
          if (dragRef.current.mode === 'node' && dragRef.current.nodeId === a.id) continue;

          // Center gravity
          a.vx -= a.x * gravity;
          a.vy -= a.y * gravity;

          for (let j = i + 1; j < nodes.length; j++) {
            const b = nodes[j];
            let dx = a.x - b.x;
            let dy = a.y - b.y;
            let distSq = dx * dx + dy * dy;
            if (distSq < 1) {
              dx = ((i % 2 === 0 ? 1 : -1) * 0.5);
              dy = 0.5;
              distSq = 0.5;
            }
            const dist = Math.sqrt(distSq);
            const minGap = a.radius + b.radius + 42;
            const repForce = repulsion / Math.max(distSq, 900);
            const push = dist < minGap ? repForce + (minGap - dist) * 0.22 : repForce;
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

        for (const e of filteredGraph.edges) {
          const src = byId.get(e.sourceId);
          const dst = byId.get(e.targetId);
          if (!src || !dst) continue;
          const dx = dst.x - src.x;
          const dy = dst.y - src.y;
          const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
          const delta = (dist - springLen) * springK;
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
          const speed = Math.sqrt(n.vx * n.vx + n.vy * n.vy);
          if (speed > 14) {
            n.vx = (n.vx / speed) * 14;
            n.vy = (n.vy / speed) * 14;
          }
          n.x += n.vx;
          n.y += n.vy;
          maxSpeed = Math.max(maxSpeed, speed);
        }
        energyRef.current = Math.max(maxSpeed * 0.09, energyRef.current * 0.96);
      }

      // Clear & draw background dots (subtle graph paper feel)
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = palette.bg;
      ctx.fillRect(0, 0, width, height);

      const cam = cameraRef.current;
      const gridStep = 36 * cam.zoom;
      if (gridStep >= 18) {
        const offsetX = ((width / 2 - cam.x * cam.zoom) % gridStep + gridStep) % gridStep;
        const offsetY = ((height / 2 - cam.y * cam.zoom) % gridStep + gridStep) % gridStep;
        ctx.fillStyle = hexOrCssWithAlpha(palette.mute, 0.14);
        for (let gx = offsetX; gx < width; gx += gridStep) {
          for (let gy = offsetY; gy < height; gy += gridStep) {
            ctx.beginPath();
            ctx.arc(gx, gy, 1, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      const toScreenX = (wx: number) => (wx - cam.x) * cam.zoom + width / 2;
      const toScreenY = (wy: number) => (wy - cam.y) * cam.zoom + height / 2;

      const focusId = hoveredId ?? selectedNoteId;
      const focusNeighbors = focusId ? adjacency.get(focusId) : null;
      const hasFocus = Boolean(focusId && byId.has(focusId));

      // Draw edges with subtle arrowheads
      for (const e of filteredGraph.edges) {
        const src = byId.get(e.sourceId);
        const dst = byId.get(e.targetId);
        if (!src || !dst) continue;

        const isHighlighted = hasFocus && (e.sourceId === focusId || e.targetId === focusId);
        const alpha = hasFocus ? (isHighlighted ? 0.92 : 0.12) : 0.36;

        const sx = toScreenX(src.x);
        const sy = toScreenY(src.y);
        const dx = toScreenX(dst.x);
        const dy = toScreenY(dst.y);
        const dist = Math.max(1, Math.hypot(dx - sx, dy - sy));
        const ux = (dx - sx) / dist;
        const uy = (dy - sy) / dist;
        const targetR = dst.radius * cam.zoom + 3;
        const ex = dx - ux * targetR;
        const ey = dy - uy * targetR;

        ctx.beginPath();
        ctx.moveTo(sx + ux * src.radius * cam.zoom, sy + uy * src.radius * cam.zoom);
        ctx.lineTo(ex, ey);
        ctx.strokeStyle = hexOrCssWithAlpha(isHighlighted ? palette.accent : palette.mute, alpha);
        ctx.lineWidth = isHighlighted ? 2 : 1.15;
        ctx.stroke();

        // Subtle directional arrowhead
        if (dist > 28) {
          const arrowLen = isHighlighted ? 7.5 : 5.5;
          const angle = Math.atan2(ey - sy, ex - sx);
          ctx.beginPath();
          ctx.moveTo(ex, ey);
          ctx.lineTo(
            ex - arrowLen * Math.cos(angle - Math.PI / 6),
            ey - arrowLen * Math.sin(angle - Math.PI / 6),
          );
          ctx.lineTo(
            ex - arrowLen * Math.cos(angle + Math.PI / 6),
            ey - arrowLen * Math.sin(angle + Math.PI / 6),
          );
          ctx.closePath();
          ctx.fillStyle = hexOrCssWithAlpha(isHighlighted ? palette.accent : palette.mute, alpha);
          ctx.fill();
        }
      }

      // Draw nodes
      ctx.font = '500 11.5px Inter, ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      for (const n of nodes) {
        const sx = toScreenX(n.x);
        const sy = toScreenY(n.y);
        const sr = Math.max(4.5, n.radius * cam.zoom);
        const isSelected = n.id === selectedNoteId;
        const isHovered = n.id === hoveredId;
        const isNeighbor = Boolean(focusNeighbors?.has(n.id));
        const inPrompt = inPromptIds.has(n.id);
        const dimmed = hasFocus && !isHovered && !isSelected && !isNeighbor;

        // Soft halo on pinned / hovered / selected nodes
        if ((n.meta.isPinned || isSelected || isHovered || inPrompt) && !dimmed) {
          ctx.beginPath();
          ctx.arc(sx, sy, sr + (isHovered || isSelected ? 6 : 4), 0, Math.PI * 2);
          ctx.fillStyle = hexOrCssWithAlpha(palette.accent, isHovered || isSelected ? 0.24 : 0.13);
          ctx.fill();
        }

        // Main circle
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        const fillBase = n.meta.isDisabled
          ? palette.mute
          : n.meta.isPinned || isSelected || isHovered
            ? palette.accent
            : n.meta.degree > 0
              ? palette.ink2
              : palette.mute;
        ctx.fillStyle = hexOrCssWithAlpha(fillBase, dimmed ? 0.22 : n.meta.isDisabled ? 0.5 : 0.96);
        ctx.fill();

        ctx.strokeStyle = hexOrCssWithAlpha(
          isSelected || isHovered ? palette.ink : palette.bg,
          dimmed ? 0.2 : 0.85,
        );
        ctx.lineWidth = isSelected || isHovered ? 2 : 1.5;
        ctx.stroke();

        // In-prompt indicator dot (tiny subtle center pip)
        if (inPrompt && !n.meta.isDisabled && !dimmed && sr >= 6) {
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(1.8, sr * 0.3), 0, Math.PI * 2);
          ctx.fillStyle = palette.bg;
          ctx.fill();
        }

        // Node labels — always show when zoomed in, hovered, selected, neighbor, or high-degree
        const showLabel =
          !dimmed &&
          (isHovered || isSelected || isNeighbor || cam.zoom >= 0.72 || n.meta.degree >= 2 || nodes.length <= 16);
        if (showLabel) {
          const shortTitle = n.meta.title.length > 26 ? `${n.meta.title.slice(0, 24)}…` : n.meta.title;
          const labelY = sy + sr + 5;
          const tw = ctx.measureText(shortTitle).width;
          ctx.fillStyle = hexOrCssWithAlpha(palette.bg, isHovered || isSelected ? 0.9 : 0.72);
          ctx.beginPath();
          ctx.roundRect(sx - tw / 2 - 4, labelY - 1, tw + 8, 15, 4);
          ctx.fill();

          ctx.fillStyle = hexOrCssWithAlpha(
            isHovered || isSelected ? palette.ink : palette.ink2,
            dimmed ? 0.3 : 1,
          );
          ctx.fillText(shortTitle, sx, labelY + 1);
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
  }, [canvasSize, filteredGraph, adjacency, hoveredId, selectedNoteId, inPromptIds]);

  const hitTestNode = (clientX: number, clientY: number): SimNode | null => {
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
      const hitR = Math.max(10, n.radius * cam.zoom + 5);
      if (Math.hypot(px - sx, py - sy) <= hitR) {
        return n;
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const hit = hitTestNode(e.clientX, e.clientY);
    e.currentTarget.setPointerCapture(e.pointerId);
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
    const hit = hitTestNode(e.clientX, e.clientY);
    setHoveredId(hit ? hit.id : null);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag.mode === 'node' && drag.nodeId && !drag.moved) {
      onSelectNote(drag.nodeId);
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
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    cameraRef.current.zoom = Math.max(0.3, Math.min(2.6, cameraRef.current.zoom * factor));
  };

  const zoomBy = (factor: number) => {
    cameraRef.current.zoom = Math.max(0.3, Math.min(2.6, cameraRef.current.zoom * factor));
  };

  return (
    <div
      ref={containerRef}
      data-testid="vault-graph-container"
      className="relative flex h-full min-h-[360px] w-full flex-1 flex-col overflow-hidden bg-[var(--lc-bg)]"
    >
      {filteredGraph.nodes.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-[13.5px] text-[var(--lc-mute)]">
          <p>No notes match the current graph filter.</p>
          {!showIsolated && (
            <button
              type="button"
              onClick={() => setShowIsolated(true)}
              className="rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--lc-ink)] hover:bg-[var(--lc-surf-hover)]"
            >
              Show unlinked notes
            </button>
          )}
        </div>
      ) : (
        <canvas
          ref={canvasRef}
          data-testid="vault-graph-canvas"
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

      {/* Floating top-right controls */}
      <div className="pointer-events-auto absolute top-3 right-3 flex items-center gap-1.5 rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]/90 p-1 backdrop-blur-sm">
        <button
          type="button"
          onClick={() => setShowIsolated((prev) => !prev)}
          className={`rounded-[6px] px-2 py-1 text-[11.5px] font-medium transition-colors ${
            showIsolated
              ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)]'
              : 'text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)]'
          }`}
        >
          Unlinked
        </button>
        <div className="h-4 w-px bg-[var(--lc-surf-line)]" />
        <button
          type="button"
          title="Zoom out"
          aria-label="Zoom out"
          onClick={() => zoomBy(0.82)}
          className="rounded-[6px] p-1 text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Zoom in"
          aria-label="Zoom in"
          onClick={() => zoomBy(1.22)}
          className="rounded-[6px] p-1 text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Fit graph"
          aria-label="Fit graph"
          onClick={fitView}
          className="rounded-[6px] p-1 text-[var(--lc-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-ink)]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Bottom-left stats + legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-3 rounded-[9px] border border-[var(--lc-surf-line)]/80 bg-[var(--lc-surface)]/85 px-2.5 py-1.5 text-[11px] text-[var(--lc-ink2)] backdrop-blur-sm">
        <span className="font-medium text-[var(--lc-ink)]">
          {filteredGraph.nodes.length} {filteredGraph.nodes.length === 1 ? 'note' : 'notes'} ·{' '}
          {filteredGraph.edges.length} {filteredGraph.edges.length === 1 ? 'link' : 'links'}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[var(--lc-accent)]" />
          Pinned / Active
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[var(--lc-ink2)]" />
          Linked
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[var(--lc-mute)]" />
          Unlinked
        </span>
      </div>
    </div>
  );
};
