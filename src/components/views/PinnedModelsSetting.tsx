import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Pin, Search, X } from 'lucide-react';
import { parseModelParameterCountBillions } from '../../core/agentPolicy';
import {
  movePinnedModel,
  pinModelAt,
  reorderPinnedModels,
  resolveModelDisplayName,
  resolveModelOrigin,
  sanitizePinnedModels,
  unpinModel,
  type ModelOrigin,
} from '../../core/modelNames';
import type { BackendType } from '../../core/types';
import { ModelOriginIcon } from '../chat/ModelOriginIcon';

export interface PinnedModelsSettingProps {
  pinnedModels: readonly string[];
  availableModels: readonly string[];
  activeBackendType: BackendType;
  modelDisplayAliases?: Record<string, string>;
  modelIconOverrides?: Record<string, ModelOrigin>;
  onChangePinnedModels: (nextPinned: string[]) => void;
}

export const PinnedModelsSetting: React.FC<PinnedModelsSettingProps> = ({
  pinnedModels,
  availableModels,
  activeBackendType,
  modelDisplayAliases,
  modelIconOverrides,
  onChangePinnedModels,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const normalizedPinned = useMemo(() => sanitizePinnedModels(pinnedModels), [pinnedModels]);
  const availableSet = useMemo(() => new Set(availableModels), [availableModels]);
  const pinnedSet = useMemo(() => new Set(normalizedPinned), [normalizedPinned]);

  // Split pins into active (present in current backend / model selector) vs offline (other backends/unloaded)
  // so "Pinned order" always matches the chat model selector 1:1 without silently wiping other backends' pins.
  const activePinned = useMemo(
    () => normalizedPinned.filter((id) => availableSet.has(id)),
    [normalizedPinned, availableSet],
  );
  const offlinePinned = useMemo(
    () => normalizedPinned.filter((id) => !availableSet.has(id)),
    [normalizedPinned, availableSet],
  );

  const unpinnedModels = useMemo(() => {
    const base = availableModels.filter((id) => !pinnedSet.has(id));
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((id) => {
      const label = resolveModelDisplayName(id, modelDisplayAliases).toLowerCase();
      return label.includes(q) || id.toLowerCase().includes(q);
    });
  }, [availableModels, pinnedSet, searchQuery, modelDisplayAliases]);

  const totalUnpinnedCount = useMemo(
    () => availableModels.filter((id) => !pinnedSet.has(id)).length,
    [availableModels, pinnedSet],
  );

  const commitActiveOrder = (nextActive: string[]) => {
    onChangePinnedModels([...nextActive, ...offlinePinned]);
  };

  const handleDropOnIndex = (targetIdx: number) => {
    if (draggedIdx !== null && draggedIdx !== targetIdx) {
      commitActiveOrder(reorderPinnedModels(activePinned, draggedIdx, targetIdx));
    }
    setDraggedIdx(null);
    setDragOverIdx(null);
  };

  return (
    <div data-testid="settings-pinned-models" className="space-y-3">
      {/* Active Pinned Ordered List (matches chat model selector 1:1) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-[var(--lc-ink2)]">
            Pinned order
            {activePinned.length > 0 && (
              <span className="ml-1.5 font-mono tabular-nums text-[var(--lc-mute)]">
                ({activePinned.length})
              </span>
            )}
          </span>
          {activePinned.length > 0 && (
            <button
              type="button"
              data-testid="pinned-models-clear-all"
              onClick={() => onChangePinnedModels([...offlinePinned])}
              className="text-[11.5px] font-medium text-[var(--lc-mute)] transition-colors hover:text-[var(--lc-danger)]"
            >
              Clear
            </button>
          )}
        </div>

        {activePinned.length > 0 ? (
          <div
            role="list"
            aria-label="Pinned models order"
            data-testid="pinned-models-list"
            className="divide-y divide-[var(--lc-line-soft)]/70 overflow-hidden rounded-[10px] border border-[var(--lc-line)] bg-[var(--lc-surface)]"
          >
            {activePinned.map((modelId, idx) => {
              const displayName = resolveModelDisplayName(modelId, modelDisplayAliases);
              const sizeB = parseModelParameterCountBillions({ modelId });
              const origin = resolveModelOrigin(
                { modelId, backendType: activeBackendType },
                modelIconOverrides,
              );
              const isDragging = draggedIdx === idx;
              const isDropTarget = dragOverIdx === idx && draggedIdx !== null && draggedIdx !== idx;

              return (
                <div
                  key={modelId}
                  role="listitem"
                  data-testid={`pinned-model-item-${modelId}`}
                  draggable
                  onDragStart={(e) => {
                    setDraggedIdx(idx);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', String(idx));
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverIdx !== idx) setDragOverIdx(idx);
                  }}
                  onDragLeave={() => {
                    if (dragOverIdx === idx) setDragOverIdx(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleDropOnIndex(idx);
                  }}
                  onDragEnd={() => {
                    setDraggedIdx(null);
                    setDragOverIdx(null);
                  }}
                  className={`group flex items-center gap-2.5 px-3 py-2 transition-colors ${
                    isDragging ? 'opacity-45' : ''
                  } ${
                    isDropTarget
                      ? 'bg-[var(--lc-accent)]/8 ring-1 ring-inset ring-[var(--lc-accent)]/40'
                      : 'hover:bg-[var(--lc-surf-hover)]/45'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    title="Drag to reorder"
                    className="inline-flex cursor-grab items-center text-[var(--lc-surf-mute)]/70 transition-colors group-hover:text-[var(--lc-surf-ink2)] active:cursor-grabbing"
                  >
                    <GripVertical className="h-3.5 w-3.5" />
                  </span>

                  <span className="w-4 shrink-0 text-right font-mono text-[11px] tabular-nums text-[var(--lc-surf-mute)]">
                    {idx + 1}
                  </span>

                  <ModelOriginIcon origin={origin} size={15} />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium text-[var(--lc-surf-ink)]">
                        {displayName}
                      </span>
                      {sizeB !== null && (
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--lc-surf-mute)]">
                          · {sizeB}B
                        </span>
                      )}
                    </div>
                    {displayName !== modelId && (
                      <div className="truncate font-mono text-[10.5px] text-[var(--lc-surf-mute)]">
                        {modelId}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      data-testid={`pinned-move-up-${modelId}`}
                      disabled={idx === 0}
                      aria-label={`Move ${displayName} up`}
                      title="Move up"
                      onClick={() =>
                        commitActiveOrder(movePinnedModel(activePinned, modelId, 'up'))
                      }
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)] disabled:pointer-events-none disabled:opacity-30"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      data-testid={`pinned-move-down-${modelId}`}
                      disabled={idx === activePinned.length - 1}
                      aria-label={`Move ${displayName} down`}
                      title="Move down"
                      onClick={() =>
                        commitActiveOrder(movePinnedModel(activePinned, modelId, 'down'))
                      }
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)] disabled:pointer-events-none disabled:opacity-30"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      data-testid={`pinned-remove-${modelId}`}
                      aria-label={`Unpin ${displayName}`}
                      title="Unpin model"
                      onClick={() => onChangePinnedModels(unpinModel(normalizedPinned, modelId))}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-danger)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div
            data-testid="pinned-models-empty"
            className="rounded-[10px] border border-dashed border-[var(--lc-line)] px-3.5 py-3 text-[12px] text-[var(--lc-mute)]"
          >
            No models from the active provider are pinned yet. Pin models below to set their top order in the model selector.
          </div>
        )}
      </div>

      {/* Offline / Other-Backend Pins (kept safely without polluting active count or order) */}
      {offlinePinned.length > 0 && (
        <div data-testid="offline-pinned-models" className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--lc-mute)]">
              Other backends / offline
              <span className="ml-1.5 font-mono tabular-nums">({offlinePinned.length})</span>
            </span>
            <button
              type="button"
              data-testid="pinned-models-clear-offline"
              onClick={() => onChangePinnedModels([...activePinned])}
              className="text-[11.5px] font-medium text-[var(--lc-mute)] transition-colors hover:text-[var(--lc-danger)]"
            >
              Clear offline
            </button>
          </div>
          <div className="divide-y divide-[var(--lc-line-soft)]/50 overflow-hidden rounded-[10px] border border-[var(--lc-line)]/70 bg-[var(--lc-bg)]/50">
            {offlinePinned.map((modelId) => {
              const displayName = resolveModelDisplayName(modelId, modelDisplayAliases);
              const origin = resolveModelOrigin(
                { modelId, backendType: activeBackendType },
                modelIconOverrides,
              );
              return (
                <div
                  key={modelId}
                  data-testid={`offline-pinned-item-${modelId}`}
                  className="flex items-center gap-2.5 px-3 py-1.5 opacity-75"
                >
                  <ModelOriginIcon origin={origin} size={14} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-medium text-[var(--lc-ink2)]">
                      {displayName}
                    </div>
                    {displayName !== modelId && (
                      <div className="truncate font-mono text-[10.5px] text-[var(--lc-mute)]">
                        {modelId}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    data-testid={`pinned-remove-${modelId}`}
                    aria-label={`Remove offline pin ${displayName}`}
                    title="Remove offline pin"
                    onClick={() => onChangePinnedModels(unpinModel(normalizedPinned, modelId))}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-danger)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Available Unpinned Models Picker */}
      {totalUnpinnedCount > 0 && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--lc-ink2)]">
              Add models to pinned order
              <span className="ml-1.5 font-mono tabular-nums text-[var(--lc-mute)]">
                ({totalUnpinnedCount} available)
              </span>
            </span>
            {totalUnpinnedCount > 5 && (
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3 w-3 -translate-y-1/2 text-[var(--lc-mute)]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter models..."
                  aria-label="Filter available models to pin"
                  data-testid="pinned-models-search"
                  className="h-7 w-[180px] rounded-[7px] border border-[var(--lc-line)] bg-[var(--lc-surface)] pr-2.5 pl-7 text-[11.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
                />
              </div>
            )}
          </div>

          <div
            data-testid="unpinned-models-list"
            className="max-h-[196px] divide-y divide-[var(--lc-line-soft)]/60 overflow-y-auto rounded-[10px] border border-[var(--lc-line)]/80 bg-[var(--lc-bg)]/55"
          >
            {unpinnedModels.length > 0 ? (
              unpinnedModels.map((modelId) => {
                const displayName = resolveModelDisplayName(modelId, modelDisplayAliases);
                const sizeB = parseModelParameterCountBillions({ modelId });
                const origin = resolveModelOrigin(
                  { modelId, backendType: activeBackendType },
                  modelIconOverrides,
                );
                return (
                  <div
                    key={modelId}
                    className="flex items-center justify-between gap-2.5 px-3 py-1.5 transition-colors hover:bg-[var(--lc-surface)]/75"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <ModelOriginIcon origin={origin} size={14} />
                      <span className="truncate text-[12.5px] font-medium text-[var(--lc-ink)]">
                        {displayName}
                      </span>
                      {sizeB !== null && (
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--lc-mute)]">
                          · {sizeB}B
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      data-testid={`settings-pin-model-${modelId}`}
                      aria-label={`Pin ${displayName}`}
                      onClick={() => onChangePinnedModels(pinModelAt(normalizedPinned, modelId))}
                      className="inline-flex shrink-0 items-center gap-1 rounded-[6px] px-2 py-1 text-[11.5px] font-medium text-[var(--lc-ink2)] transition-colors hover:bg-[var(--lc-surface)] hover:text-[var(--lc-accent)]"
                    >
                      <Pin className="h-3 w-3" />
                      <span>Pin</span>
                    </button>
                  </div>
                );
              })
            ) : (
              <div className="px-3 py-2.5 text-[12px] text-[var(--lc-mute)]">
                No unpinned models match “{searchQuery.trim()}”.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
