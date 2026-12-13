import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { MODEL_ICON_OPTIONS, type ModelOrigin } from '../../core/modelNames';
import { ModelOriginIcon } from './ModelOriginIcon';

export interface ModelIconPickerProps {
  activeOrigin: ModelOrigin;
  autoOrigin: ModelOrigin;
  hasCustomIcon: boolean;
  onSelect: (nextOrigin: ModelOrigin | null) => void;
  /** Compact icon-only button (e.g. inline model row symbol) vs full labeled dropdown button */
  variant?: 'labeled' | 'compact';
  align?: 'left' | 'right';
  ariaLabel?: string;
  triggerTestId?: string;
  menuTestId?: string;
  optionTestIdPrefix?: string;
  triggerClassName?: string;
}

const GENERIC_OPTIONS = MODEL_ICON_OPTIONS.filter((o) => o.group === 'generic');
const PROVIDER_OPTIONS = MODEL_ICON_OPTIONS.filter((o) => o.group === 'provider');

export const ModelIconPicker: React.FC<ModelIconPickerProps> = ({
  activeOrigin,
  autoOrigin,
  hasCustomIcon,
  onSelect,
  variant = 'labeled',
  align = 'left',
  ariaLabel = 'Choose model symbol',
  triggerTestId,
  menuTestId,
  optionTestIdPrefix,
  triggerClassName,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const activeOptionLabel =
    MODEL_ICON_OPTIONS.find((o) => o.id === activeOrigin)?.label ?? 'Auto';

  const handleChoose = (next: ModelOrigin | null) => {
    onSelect(next);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative inline-flex">
      {variant === 'compact' ? (
        <button
          type="button"
          data-testid={triggerTestId}
          aria-label={ariaLabel}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          title={`Symbol: ${hasCustomIcon ? activeOptionLabel : `Auto (${activeOptionLabel})`} — click to change`}
          className={
            triggerClassName ??
            'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] transition-colors hover:border-[var(--lc-accent)]/60 hover:bg-[var(--lc-surf-hover)]'
          }
        >
          <ModelOriginIcon origin={activeOrigin} size={16} />
        </button>
      ) : (
        <button
          type="button"
          data-testid={triggerTestId}
          aria-label={ariaLabel}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          title={`Icon: ${hasCustomIcon ? activeOptionLabel : `Auto (${activeOptionLabel})`}`}
          className={
            triggerClassName ??
            'inline-flex h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 text-[12.5px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)]'
          }
        >
          <ModelOriginIcon origin={activeOrigin} size={15} />
          <span className="text-[var(--lc-surf-ink2)]">
            {hasCustomIcon ? activeOptionLabel : 'Auto'}
          </span>
          <ChevronDown className="h-3 w-3 text-[var(--lc-surf-mute)]" />
        </button>
      )}

      {open && (
        <div
          role="menu"
          data-testid={menuTestId}
          className={`absolute top-full z-40 mt-1.5 w-[376px] max-w-[calc(100vw-3rem)] rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-2 text-[var(--lc-surf-ink)] shadow-xl ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <button
            type="button"
            data-testid={optionTestIdPrefix ? `${optionTestIdPrefix}-auto` : undefined}
            onClick={() => handleChoose(null)}
            className={`flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[12px] transition-colors ${
              !hasCustomIcon
                ? 'bg-[var(--lc-accent)]/12 font-semibold text-[var(--lc-accent)]'
                : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
            }`}
          >
            <span className="flex items-center gap-2">
              <ModelOriginIcon origin={autoOrigin} size={14} />
              <span>Auto (from base model)</span>
            </span>
            {!hasCustomIcon && <span className="text-[10.5px]">Active</span>}
          </button>

          <div className="mt-2 px-1.5 pb-1 text-[10.5px] font-semibold tracking-wide text-[var(--lc-surf-mute)] uppercase">
            Generic AI
          </div>
          <div className="grid grid-cols-3 gap-1">
            {GENERIC_OPTIONS.map((opt) => {
              const selected = hasCustomIcon && activeOrigin === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={optionTestIdPrefix ? `${optionTestIdPrefix}-${opt.id}` : undefined}
                  onClick={() => handleChoose(opt.id)}
                  className={`flex items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-[11.5px] transition-colors ${
                    selected
                      ? 'bg-[var(--lc-accent)]/12 font-semibold text-[var(--lc-surf-ink)]'
                      : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
                  }`}
                >
                  <ModelOriginIcon origin={opt.id} size={14} />
                  <span className="truncate">{opt.label}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-2 px-1.5 pb-1 text-[10.5px] font-semibold tracking-wide text-[var(--lc-surf-mute)] uppercase">
            Models &amp; Providers
          </div>
          <div className="grid max-h-[300px] grid-cols-3 gap-1 overflow-y-auto pr-0.5">
            {PROVIDER_OPTIONS.map((opt) => {
              const selected = hasCustomIcon && activeOrigin === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={optionTestIdPrefix ? `${optionTestIdPrefix}-${opt.id}` : undefined}
                  onClick={() => handleChoose(opt.id)}
                  className={`flex items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-[11.5px] transition-colors ${
                    selected
                      ? 'bg-[var(--lc-accent)]/12 font-semibold text-[var(--lc-surf-ink)]'
                      : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
                  }`}
                >
                  <ModelOriginIcon origin={opt.id} size={14} />
                  <span className="truncate">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
