import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Minus, Plus, RotateCcw, X } from 'lucide-react';
import {
  clampAvatarCropOffset,
  computeAvatarCoverGeometry,
  renderCroppedAvatarDataUrl,
  type AvatarCropState,
} from '../../core/imageAttachments';

export const AVATAR_CROP_VIEWPORT_PX = 256;

interface AvatarCropModalProps {
  isOpen: boolean;
  imageSrc: string;
  fileName: string;
  onCancel: () => void;
  onConfirm: (croppedDataUrl: string) => void;
}

export const AvatarCropModal: React.FC<AvatarCropModalProps> = ({
  isOpen,
  imageSrc,
  fileName,
  onCancel,
  onConfirm,
}) => {
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>({
    width: AVATAR_CROP_VIEWPORT_PX,
    height: AVATAR_CROP_VIEWPORT_PX,
  });
  const [crop, setCrop] = useState<AvatarCropState>({ zoom: 1, offsetX: 0, offsetY: 0 });
  const [isApplying, setIsApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseOffsetX: number;
    baseOffsetY: number;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCrop({ zoom: 1, offsetX: 0, offsetY: 0 });
    setErrorMsg(null);
    setIsApplying(false);
  }, [isOpen, imageSrc]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onCancel]);

  const geom = useMemo(
    () =>
      computeAvatarCoverGeometry(
        naturalSize.width,
        naturalSize.height,
        AVATAR_CROP_VIEWPORT_PX,
        crop.zoom,
      ),
    [naturalSize.width, naturalSize.height, crop.zoom],
  );

  if (!isOpen) return null;

  const updateZoom = (nextZoom: number) => {
    const clampedZoom = Math.min(3, Math.max(1, Number(nextZoom.toFixed(2))));
    setCrop((prev) =>
      clampAvatarCropOffset(naturalSize.width, naturalSize.height, AVATAR_CROP_VIEWPORT_PX, {
        ...prev,
        zoom: clampedZoom,
      }),
    );
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseOffsetX: crop.offsetX,
      baseOffsetY: crop.offsetY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    setCrop((prev) =>
      clampAvatarCropOffset(naturalSize.width, naturalSize.height, AVATAR_CROP_VIEWPORT_PX, {
        zoom: prev.zoom,
        offsetX: drag.baseOffsetX + dx,
        offsetY: drag.baseOffsetY + dy,
      }),
    );
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handleApply = async () => {
    setIsApplying(true);
    setErrorMsg(null);
    const res = await renderCroppedAvatarDataUrl(
      imageSrc,
      AVATAR_CROP_VIEWPORT_PX,
      crop,
    );
    setIsApplying(false);
    if (res.ok) {
      onConfirm(res.dataUrl);
    } else {
      setErrorMsg(res.error);
    }
  };

  const imgLeft = AVATAR_CROP_VIEWPORT_PX / 2 + crop.offsetX - geom.renderedWidth / 2;
  const imgTop = AVATAR_CROP_VIEWPORT_PX / 2 + crop.offsetY - geom.renderedHeight / 2;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Crop profile picture"
      data-testid="avatar-crop-modal"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onCancel();
        }
      }}
    >
      <div className="w-full max-w-[380px] overflow-hidden rounded-[12px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--lc-surf-line)] px-4 py-3">
          <div className="min-w-0">
            <h3 className="text-[14px] font-bold text-[var(--lc-surf-ink)]">
              Crop Profile Picture
            </h3>
            <p className="truncate text-[11.5px] text-[var(--lc-surf-mute)]" title={fileName}>
              Drag to reposition · scroll or slide to zoom
            </p>
          </div>
          <button
            type="button"
            data-testid="avatar-crop-close"
            aria-label="Close crop dialog"
            onClick={onCancel}
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-surf-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Interactive 1:1 Viewport with Circular Spotlight Mask */}
          <div className="flex justify-center">
            <div
              data-testid="avatar-crop-viewport"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onWheel={(e) => {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.1 : -0.1;
                updateZoom(crop.zoom + delta);
              }}
              style={{
                width: `${AVATAR_CROP_VIEWPORT_PX}px`,
                height: `${AVATAR_CROP_VIEWPORT_PX}px`,
              }}
              className="relative cursor-grab touch-none overflow-hidden rounded-[10px] border border-[var(--lc-surf-line)] bg-[#0F131A] select-none active:cursor-grabbing"
            >
              <img
                src={imageSrc}
                alt="Crop preview"
                draggable={false}
                data-testid="avatar-crop-image"
                onLoad={(e) => {
                  const target = e.currentTarget;
                  const w = target.naturalWidth || AVATAR_CROP_VIEWPORT_PX;
                  const h = target.naturalHeight || AVATAR_CROP_VIEWPORT_PX;
                  setNaturalSize({ width: w, height: h });
                  setCrop((prev) =>
                    clampAvatarCropOffset(w, h, AVATAR_CROP_VIEWPORT_PX, prev),
                  );
                }}
                style={{
                  position: 'absolute',
                  left: `${imgLeft}px`,
                  top: `${imgTop}px`,
                  width: `${geom.renderedWidth}px`,
                  height: `${geom.renderedHeight}px`,
                  maxWidth: 'none',
                  maxHeight: 'none',
                }}
              />
              {/* Circular cut-out mask */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-white/90"
                style={{ boxShadow: '0 0 0 9999px rgba(10, 13, 18, 0.58)' }}
              />
            </div>
          </div>

          {/* Zoom Controls */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="avatar-crop-zoom-out"
              aria-label="Zoom out"
              disabled={crop.zoom <= 1}
              onClick={() => updateZoom(crop.zoom - 0.15)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] disabled:opacity-40"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <input
              type="range"
              data-testid="avatar-crop-zoom-slider"
              aria-label="Zoom level"
              min={1}
              max={3}
              step={0.05}
              value={crop.zoom}
              onChange={(e) => updateZoom(Number(e.target.value))}
              className="h-1.5 flex-1 cursor-pointer accent-[var(--lc-accent)]"
            />
            <button
              type="button"
              data-testid="avatar-crop-zoom-in"
              aria-label="Zoom in"
              disabled={crop.zoom >= 3}
              onClick={() => updateZoom(crop.zoom + 0.15)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="avatar-crop-reset"
              aria-label="Reset crop"
              title="Reset zoom and position"
              onClick={() => setCrop({ zoom: 1, offsetX: 0, offsetY: 0 })}
              className="flex h-7 items-center gap-1 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 text-[11px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </button>
          </div>

          {errorMsg && (
            <div role="alert" className="text-[12px] font-medium text-[var(--lc-danger)]">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--lc-surf-line)] px-4 py-3">
          <button
            type="button"
            data-testid="avatar-crop-cancel"
            onClick={onCancel}
            className="rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="avatar-crop-confirm"
            disabled={isApplying}
            onClick={() => void handleApply()}
            className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--lc-accent)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)] disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            <span>{isApplying ? 'Applying...' : 'Save photo'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
