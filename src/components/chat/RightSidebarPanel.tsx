import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  RIGHT_SIDEBAR_DEFAULT,
  RIGHT_SIDEBAR_MAX,
  RIGHT_SIDEBAR_MIN,
} from '../../core/sidebarLayout';
import {
  COMPACT_SIDEBAR_DEFAULT_WIDTH,
  COMPACT_SIDEBAR_MAX_HEIGHT,
  COMPACT_SIDEBAR_MIN_HEIGHT,
} from '../../core/storage';
import type {
  CompactSidebarPosition,
  ContextSegmentKey,
  ExcludedCandidate,
  LiveWebAppSession,
  MemoryNote,
  TurnContextBudget,
  WorkspaceFile,
} from '../../core/types';
import { ProjectExplorerPanel } from '../agent/ProjectExplorerPanel';
import { SidebarResizeHandle } from '../layout/SidebarToggleIcons';
import { ContextPanel } from './ContextPanel';
import { FilesPanel, type SessionFileItem } from './FilesPanel';
import { WebAppPreviewPanel } from './WebAppPreviewPanel';

export type RightSidebarTab = 'context' | 'files' | 'explorer' | 'webapp';

interface RightSidebarPanelProps {
  mode?: 'chat' | 'agent';
  activeTab: RightSidebarTab;
  onSelectTab: (tab: RightSidebarTab) => void;
  // Project explorer props (Agent mode)
  projectRootDir?: string;
  projectTreeRefreshSeq?: number;
  activeExplorerPreviewPath?: string | null;
  onSetProjectRootDir?: (nextRoot: string) => void;
  onPreviewProjectFile?: (file: { path: string; content: string }) => void;
  onAttachProjectFile?: (file: { name: string; content: string }) => void;
  // Context panel props
  budget: TurnContextBudget;
  previewWarning?: string | null;
  excludedCandidates?: ExcludedCandidate[];
  activeSessionId?: string;
  taskGoal?: string;
  onUpdateTaskGoal: (goal: string) => void;
  memoryNotes: MemoryNote[];
  includedMemoryIds: string[];
  memoryRetrievalEnabled: boolean;
  onToggleMemoryRetrieval: (enabled: boolean) => void;
  hoveredSegment: ContextSegmentKey | null;
  onHoverSegment: (key: ContextSegmentKey | null) => void;
  onOpenPromptInspector: () => void;
  // Files panel props
  workspaceFiles: WorkspaceFile[];
  sessionFiles?: SessionFileItem[];
  allowAiFileEdits: boolean;
  onUploadWorkspaceFiles: (items: Array<{ filename: string; content: string }>) => void;
  onToggleWorkspaceFileLock: (fileId: string, locked: boolean) => void;
  onDeleteWorkspaceFile: (fileId: string) => void;
  onPreviewWorkspaceFile: (file: WorkspaceFile) => void;
  onPreviewSessionFile?: (item: SessionFileItem) => void;
  onSaveSessionFileToWorkspace?: (item: SessionFileItem) => void;
  onOpenFileSettings?: () => void;
  // Live localhost web app mini-tabs
  webApps?: LiveWebAppSession[];
  activeWebAppId?: string | null;
  onSelectWebApp?: (id: string) => void;
  onCloseWebApp?: (id: string) => void;
  onRestartWebApp?: (app: LiveWebAppSession) => void;
  // Layout & 2D resizing
  width?: number;
  maxWidth?: number;
  height?: number | null;
  minHeight?: number;
  maxHeight?: number;
  onResizeWidth?: (width: number) => void;
  onResizeHeight?: (height: number | null) => void;
  onResizeDimensions?: (dims: { width?: number; height?: number | null }) => void;
  floatingWindow?: boolean;
  compactPosition?: CompactSidebarPosition;
}

type ResizeHandleId = 'top' | 'bottom' | 'top-left' | 'bottom-left';

export const RightSidebarPanel: React.FC<RightSidebarPanelProps> = ({
  mode = 'chat',
  activeTab,
  onSelectTab,
  projectRootDir = '',
  projectTreeRefreshSeq = 0,
  activeExplorerPreviewPath = null,
  onSetProjectRootDir,
  onPreviewProjectFile,
  onAttachProjectFile,
  budget,
  previewWarning,
  excludedCandidates,
  activeSessionId,
  taskGoal,
  onUpdateTaskGoal,
  memoryNotes,
  includedMemoryIds,
  memoryRetrievalEnabled,
  onToggleMemoryRetrieval,
  hoveredSegment,
  onHoverSegment,
  onOpenPromptInspector,
  workspaceFiles,
  sessionFiles = [],
  allowAiFileEdits,
  onUploadWorkspaceFiles,
  onToggleWorkspaceFileLock,
  onDeleteWorkspaceFile,
  onPreviewWorkspaceFile,
  onPreviewSessionFile,
  onSaveSessionFileToWorkspace,
  onOpenFileSettings,
  webApps = [],
  activeWebAppId = null,
  onSelectWebApp,
  onCloseWebApp,
  onRestartWebApp,
  width = RIGHT_SIDEBAR_DEFAULT,
  maxWidth = RIGHT_SIDEBAR_MAX,
  height = null,
  minHeight = COMPACT_SIDEBAR_MIN_HEIGHT,
  maxHeight = COMPACT_SIDEBAR_MAX_HEIGHT,
  onResizeWidth,
  onResizeHeight,
  onResizeDimensions,
  floatingWindow = false,
  compactPosition = 'top-right',
}) => {
  const asideRef = useRef<HTMLElement | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [activeHandle, setActiveHandle] = useState<ResizeHandleId | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const effectiveTab: RightSidebarTab =
    activeTab === 'webapp' && webApps.length > 0
      ? 'webapp'
      : mode === 'agent'
        ? activeTab === 'context'
          ? 'context'
          : 'explorer'
        : activeTab === 'files'
          ? 'files'
          : 'context';
  const activeWebApp =
    webApps.find((w) => w.id === activeWebAppId) ?? webApps[webApps.length - 1] ?? null;

  const filesTabCount = workspaceFiles.length + sessionFiles.length;
  const canResizeTop =
    floatingWindow &&
    Boolean(onResizeHeight || onResizeDimensions) &&
    (compactPosition === 'bottom-right' || compactPosition === 'middle-right');
  const canResizeBottom =
    floatingWindow &&
    Boolean(onResizeHeight || onResizeDimensions) &&
    (compactPosition === 'top-right' || compactPosition === 'middle-right');

  const startResizeDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    axes: { horizontal?: boolean; vertical?: 'top' | 'bottom' },
    handleId: ResizeHandleId,
    cursor: string,
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const startWidth = width;
    const startHeight =
      height ?? asideRef.current?.getBoundingClientRect().height ?? 400;
    // Middle-right is vertically centered, so symmetric height growth keeps the dragged border aligned 1:1 with the cursor.
    const yMultiplier = compactPosition === 'middle-right' ? 2 : 1;

    setActiveHandle(handleId);
    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = cursor;

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const nextWidth = axes.horizontal ? startWidth - dx : undefined;
      const nextHeight =
        axes.vertical === 'bottom'
          ? startHeight + dy * yMultiplier
          : axes.vertical === 'top'
            ? startHeight - dy * yMultiplier
            : undefined;

      if (onResizeDimensions) {
        onResizeDimensions({
          ...(nextWidth !== undefined ? { width: nextWidth } : {}),
          ...(nextHeight !== undefined ? { height: nextHeight } : {}),
        });
      } else {
        if (nextWidth !== undefined) onResizeWidth?.(nextWidth);
        if (nextHeight !== undefined) onResizeHeight?.(nextHeight);
      }
    };

    const cleanup = () => {
      setActiveHandle(null);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = prevCursor;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  const resetHeight = () => {
    if (onResizeDimensions) {
      onResizeDimensions({ height: null });
    } else {
      onResizeHeight?.(null);
    }
  };

  const resetBothDimensions = () => {
    if (onResizeDimensions) {
      onResizeDimensions({ width: COMPACT_SIDEBAR_DEFAULT_WIDTH, height: null });
    } else {
      onResizeWidth?.(COMPACT_SIDEBAR_DEFAULT_WIDTH);
      onResizeHeight?.(null);
    }
  };

  const handleHeightKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    edge: 'top' | 'bottom',
  ) => {
    const baseHeight = height ?? 400;
    let nextHeight: number | null | undefined;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      nextHeight = edge === 'top' ? baseHeight + 16 : baseHeight - 16;
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      nextHeight = edge === 'top' ? baseHeight - 16 : baseHeight + 16;
    } else if (e.key === 'Home') {
      e.preventDefault();
      nextHeight = null;
    }
    if (nextHeight === undefined) return;
    if (onResizeDimensions) {
      onResizeDimensions({ height: nextHeight });
    } else {
      onResizeHeight?.(nextHeight);
    }
  };

  const handleWidthResize = (nextWidth: number) => {
    if (onResizeDimensions) {
      onResizeDimensions({ width: nextWidth });
    } else {
      onResizeWidth?.(nextWidth);
    }
  };

  const inlineStyle: React.CSSProperties = {
    width: `${width}px`,
    ...(floatingWindow && height != null
      ? {
          height: `${height}px`,
          maxHeight: `${maxHeight}px`,
        }
      : floatingWindow && effectiveTab === 'webapp'
        ? {
            height: `${Math.min(560, maxHeight)}px`,
            maxHeight: `${maxHeight}px`,
          }
        : floatingWindow && maxHeight !== COMPACT_SIDEBAR_MAX_HEIGHT
          ? { maxHeight: `${Math.min(560, maxHeight)}px` }
          : {}),
  };

  return (
    <aside
      ref={asideRef}
      data-testid={floatingWindow ? 'right-sidebar-floating-window' : 'right-sidebar-docked'}
      data-compact-position={floatingWindow ? compactPosition : undefined}
      aria-label={mode === 'agent' ? 'Project directory and context sidebar' : 'Context and local files sidebar'}
      style={inlineStyle}
      className={
        floatingWindow
          ? `relative flex ${
              height != null ? 'max-h-full' : 'max-h-[min(560px,100%)]'
            } shrink-0 flex-col overflow-hidden rounded-[16px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] text-[var(--lc-panel-ink)] shadow-lg`
          : 'relative flex h-full shrink-0 flex-col overflow-hidden rounded-[14px] border border-[var(--lc-panel-line)]/80 bg-[var(--lc-panel)] text-[var(--lc-panel-ink)] shadow-xs'
      }
    >
      {/* Top Tab Bar */}
      <div
        className={`shrink-0 border-b border-[var(--lc-panel-line)]/75 ${
          floatingWindow ? 'px-3 pt-2 pb-2' : 'px-3.5 pt-2.5 pb-2.5'
        }`}
      >
        <div
          role="tablist"
          aria-label="Right sidebar tabs"
          className="grid grid-cols-2 gap-1 rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-1"
        >
          {mode === 'agent' ? (
            <>
              <button
                type="button"
                role="tab"
                data-testid="right-tab-explorer"
                aria-selected={effectiveTab === 'explorer'}
                onClick={() => onSelectTab('explorer')}
                className={`rounded-[6px] px-2.5 py-1 text-[12.5px] font-semibold transition-colors ${
                  effectiveTab === 'explorer'
                    ? 'bg-[var(--lc-surf-active-bg)] text-[var(--lc-surf-active-fg)]'
                    : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                }`}
              >
                Directory
              </button>
              <button
                type="button"
                role="tab"
                data-testid="right-tab-context"
                aria-selected={effectiveTab === 'context'}
                onClick={() => onSelectTab('context')}
                className={`rounded-[6px] px-2.5 py-1 text-[12.5px] font-semibold transition-colors ${
                  effectiveTab === 'context'
                    ? 'bg-[var(--lc-surf-active-bg)] text-[var(--lc-surf-active-fg)]'
                    : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                }`}
              >
                Context
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="tab"
                data-testid="right-tab-context"
                aria-selected={effectiveTab === 'context'}
                onClick={() => onSelectTab('context')}
                className={`rounded-[6px] px-2.5 py-1 text-[12.5px] font-semibold transition-colors ${
                  effectiveTab === 'context'
                    ? 'bg-[var(--lc-surf-active-bg)] text-[var(--lc-surf-active-fg)]'
                    : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                }`}
              >
                Context
              </button>
              <button
                type="button"
                role="tab"
                data-testid="right-tab-files"
                aria-selected={effectiveTab === 'files'}
                onClick={() => onSelectTab('files')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12.5px] font-semibold transition-colors ${
                  effectiveTab === 'files'
                    ? 'bg-[var(--lc-surf-active-bg)] text-[var(--lc-surf-active-fg)]'
                    : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                }`}
              >
                <span>Files</span>
                {filesTabCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-[1px] text-[10.5px] tabular-nums ${
                      effectiveTab === 'files'
                        ? 'bg-[var(--lc-surf-active-badge-bg)] text-[var(--lc-surf-active-fg)]'
                        : 'bg-[var(--lc-surf-hover)] text-[var(--lc-surf-ink2)]'
                    }`}
                  >
                    {filesTabCount}
                  </span>
                )}
              </button>
            </>
          )}
        </div>

        {webApps.length > 0 && (
          <div
            role="tablist"
            aria-label="Live web app previews"
            data-testid="right-sidebar-webapp-tabs"
            className="mt-1.5 flex items-center gap-1 overflow-x-auto"
          >
            {webApps.map((app) => {
              const isAppActive = effectiveTab === 'webapp' && activeWebApp?.id === app.id;
              return (
                <div
                  key={app.id}
                  role="tab"
                  aria-selected={isAppActive}
                  data-testid={`webapp-mini-tab-${app.id}`}
                  className={`group inline-flex h-[24px] max-w-[148px] shrink-0 items-center gap-1 rounded-[6px] pl-1.5 pr-0.5 text-[11px] font-medium transition-colors ${
                    isAppActive
                      ? 'bg-[var(--lc-surf-active-bg)] text-[var(--lc-surf-active-fg)] shadow-2xs'
                      : 'border border-[var(--lc-surf-line)]/80 bg-[var(--lc-surface)] text-[var(--lc-surf-ink2)] hover:border-[var(--lc-panel-line)] hover:text-[var(--lc-surf-ink)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectWebApp?.(app.id);
                      onSelectTab('webapp');
                    }}
                    title={`${app.title} (${app.url})`}
                    className="flex min-w-0 flex-1 items-center gap-1 py-0.5 text-left"
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        app.status === 'running'
                          ? 'bg-[var(--lc-success)]'
                          : app.status === 'starting'
                            ? 'bg-[var(--lc-warn)] animate-pulse'
                            : 'bg-[var(--lc-danger)]'
                      }`}
                    />
                    <span className="truncate">{app.title}</span>
                  </button>
                  <button
                    type="button"
                    data-testid={`webapp-mini-tab-close-${app.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseWebApp?.(app.id);
                    }}
                    title={`Close ${app.title} and stop server`}
                    aria-label={`Close ${app.title} and stop server`}
                    className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] transition-colors ${
                      isAppActive
                        ? 'text-[var(--lc-surf-active-fg)]/75 hover:bg-white/18 hover:text-[var(--lc-surf-active-fg)]'
                        : 'text-[var(--lc-surf-mute)] hover:bg-[var(--lc-danger)]/14 hover:text-[var(--lc-danger)]'
                    }`}
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {webApps.map((app) => {
        const isShown = effectiveTab === 'webapp' && activeWebApp?.id === app.id;
        return (
          <div
            key={app.id}
            className={isShown ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
          >
            <WebAppPreviewPanel
              app={app}
              onRestart={onRestartWebApp}
              onClose={onCloseWebApp}
            />
          </div>
        );
      })}

      {effectiveTab === 'webapp' ? null : effectiveTab === 'explorer' ? (
        <ProjectExplorerPanel
          rootDir={projectRootDir}
          refreshSeq={projectTreeRefreshSeq}
          activePreviewPath={activeExplorerPreviewPath}
          onSetRootDir={onSetProjectRootDir ?? (() => {})}
          onPreviewProjectFile={onPreviewProjectFile ?? (() => {})}
          onAttachProjectFile={onAttachProjectFile}
        />
      ) : effectiveTab === 'files' ? (
        <FilesPanel
          compact={floatingWindow}
          files={workspaceFiles}
          sessionFiles={sessionFiles}
          allowAiFileEdits={allowAiFileEdits}
          onUploadFiles={onUploadWorkspaceFiles}
          onToggleFileLock={onToggleWorkspaceFileLock}
          onDeleteFile={onDeleteWorkspaceFile}
          onPreviewFile={onPreviewWorkspaceFile}
          onPreviewSessionFile={onPreviewSessionFile}
          onSaveSessionFileToWorkspace={onSaveSessionFileToWorkspace}
          onOpenFileSettings={onOpenFileSettings}
        />
      ) : (
        <ContextPanel
          embedded
          compact={floatingWindow}
          budget={budget}
          previewWarning={previewWarning}
          excludedCandidates={excludedCandidates}
          activeSessionId={activeSessionId}
          taskGoal={taskGoal}
          onUpdateTaskGoal={onUpdateTaskGoal}
          memoryNotes={memoryNotes}
          includedMemoryIds={includedMemoryIds}
          memoryRetrievalEnabled={memoryRetrievalEnabled}
          onToggleMemoryRetrieval={onToggleMemoryRetrieval}
          hoveredSegment={hoveredSegment}
          onHoverSegment={onHoverSegment}
          onOpenPromptInspector={onOpenPromptInspector}
        />
      )}

      {(onResizeWidth || onResizeDimensions) && (
        <SidebarResizeHandle
          side="right"
          width={width}
          minWidth={RIGHT_SIDEBAR_MIN}
          maxWidth={maxWidth}
          defaultWidth={floatingWindow ? COMPACT_SIDEBAR_DEFAULT_WIDTH : RIGHT_SIDEBAR_DEFAULT}
          onResize={handleWidthResize}
        />
      )}

      {canResizeTop && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label="Resize compact sidebar height from top"
          aria-valuemin={minHeight}
          aria-valuemax={maxHeight}
          aria-valuenow={height ?? undefined}
          data-testid="right-sidebar-resizer-top"
          title="Drag to resize height (double-click to reset)"
          onPointerDown={(e) => startResizeDrag(e, { vertical: 'top' }, 'top', 'ns-resize')}
          onDoubleClick={resetHeight}
          onKeyDown={(e) => handleHeightKeyDown(e, 'top')}
          className="group/resizer-top absolute -top-[3px] right-2 left-2 z-20 h-[7px] cursor-ns-resize select-none focus:outline-none"
        >
          <div
            className={`my-auto h-[2px] w-full transition-colors ${
              activeHandle === 'top'
                ? 'bg-[var(--lc-accent)]'
                : 'bg-transparent group-hover/resizer-top:bg-[var(--lc-accent)]/55 group-focus-visible/resizer-top:bg-[var(--lc-accent)]'
            }`}
          />
        </div>
      )}

      {canResizeBottom && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label="Resize compact sidebar height from bottom"
          aria-valuemin={minHeight}
          aria-valuemax={maxHeight}
          aria-valuenow={height ?? undefined}
          data-testid="right-sidebar-resizer-bottom"
          title="Drag to resize height (double-click to reset)"
          onPointerDown={(e) => startResizeDrag(e, { vertical: 'bottom' }, 'bottom', 'ns-resize')}
          onDoubleClick={resetHeight}
          onKeyDown={(e) => handleHeightKeyDown(e, 'bottom')}
          className="group/resizer-bottom absolute right-2 -bottom-[3px] left-2 z-20 h-[7px] cursor-ns-resize select-none focus:outline-none"
        >
          <div
            className={`my-auto h-[2px] w-full transition-colors ${
              activeHandle === 'bottom'
                ? 'bg-[var(--lc-accent)]'
                : 'bg-transparent group-hover/resizer-bottom:bg-[var(--lc-accent)]/55 group-focus-visible/resizer-bottom:bg-[var(--lc-accent)]'
            }`}
          />
        </div>
      )}

      {canResizeTop && (onResizeWidth || onResizeDimensions) && (
        <div
          data-testid="right-sidebar-resizer-top-left"
          title="Drag corner to resize width and height (double-click to reset)"
          onPointerDown={(e) =>
            startResizeDrag(e, { horizontal: true, vertical: 'top' }, 'top-left', 'nwse-resize')
          }
          onDoubleClick={resetBothDimensions}
          className="absolute -top-[3px] -left-[3px] z-30 h-3.5 w-3.5 cursor-nwse-resize select-none"
        />
      )}

      {canResizeBottom && (onResizeWidth || onResizeDimensions) && (
        <div
          data-testid="right-sidebar-resizer-bottom-left"
          title="Drag corner to resize width and height (double-click to reset)"
          onPointerDown={(e) =>
            startResizeDrag(
              e,
              { horizontal: true, vertical: 'bottom' },
              'bottom-left',
              'nesw-resize',
            )
          }
          onDoubleClick={resetBothDimensions}
          className="absolute -bottom-[3px] -left-[3px] z-30 h-3.5 w-3.5 cursor-nesw-resize select-none"
        />
      )}
    </aside>
  );
};
