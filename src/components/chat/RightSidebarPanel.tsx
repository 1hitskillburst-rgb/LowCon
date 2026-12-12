import React from 'react';
import {
  RIGHT_SIDEBAR_DEFAULT,
  RIGHT_SIDEBAR_MAX,
  RIGHT_SIDEBAR_MIN,
} from '../../core/sidebarLayout';
import type {
  ContextSegmentKey,
  ExcludedCandidate,
  MemoryNote,
  TurnContextBudget,
  WorkspaceFile,
} from '../../core/types';
import { ProjectExplorerPanel } from '../agent/ProjectExplorerPanel';
import { SidebarResizeHandle } from '../layout/SidebarToggleIcons';
import { ContextPanel } from './ContextPanel';
import { FilesPanel } from './FilesPanel';

export type RightSidebarTab = 'context' | 'files' | 'explorer';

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
  allowAiFileEdits: boolean;
  onUploadWorkspaceFiles: (items: Array<{ filename: string; content: string }>) => void;
  onToggleWorkspaceFileLock: (fileId: string, locked: boolean) => void;
  onDeleteWorkspaceFile: (fileId: string) => void;
  onPreviewWorkspaceFile: (file: WorkspaceFile) => void;
  onOpenFileSettings?: () => void;
  width?: number;
  onResizeWidth?: (width: number) => void;
  floatingWindow?: boolean;
}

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
  allowAiFileEdits,
  onUploadWorkspaceFiles,
  onToggleWorkspaceFileLock,
  onDeleteWorkspaceFile,
  onPreviewWorkspaceFile,
  onOpenFileSettings,
  width = RIGHT_SIDEBAR_DEFAULT,
  onResizeWidth,
  floatingWindow = false,
}) => {
  const effectiveTab: RightSidebarTab =
    mode === 'agent'
      ? activeTab === 'context'
        ? 'context'
        : 'explorer'
      : activeTab === 'files'
        ? 'files'
        : 'context';

  return (
    <aside
      data-testid={floatingWindow ? 'right-sidebar-floating-window' : 'right-sidebar-docked'}
      aria-label={mode === 'agent' ? 'Project directory and context sidebar' : 'Context and local files sidebar'}
      style={{ width: `${width}px` }}
      className={
        floatingWindow
          ? 'relative flex max-h-[min(560px,100%)] shrink-0 flex-col overflow-hidden rounded-[16px] border border-[var(--lc-panel-line)] bg-[var(--lc-panel)] text-[var(--lc-panel-ink)] shadow-lg'
          : 'relative flex h-full shrink-0 flex-col overflow-hidden rounded-[14px] border border-[var(--lc-panel-line)]/80 bg-[var(--lc-panel)] text-[var(--lc-panel-ink)] shadow-xs'
      }
    >
      {/* Top Tab Bar */}
      <div className="shrink-0 border-b border-[var(--lc-panel-line)]/75 px-3.5 pt-2.5 pb-2.5">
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
                {workspaceFiles.length > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-[1px] text-[10.5px] tabular-nums ${
                      effectiveTab === 'files'
                        ? 'bg-[var(--lc-surf-active-badge-bg)] text-[var(--lc-surf-active-fg)]'
                        : 'bg-[var(--lc-surf-hover)] text-[var(--lc-surf-ink2)]'
                    }`}
                  >
                    {workspaceFiles.length}
                  </span>
                )}
              </button>
            </>
          )}
        </div>
      </div>

      {effectiveTab === 'explorer' ? (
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
          files={workspaceFiles}
          allowAiFileEdits={allowAiFileEdits}
          onUploadFiles={onUploadWorkspaceFiles}
          onToggleFileLock={onToggleWorkspaceFileLock}
          onDeleteFile={onDeleteWorkspaceFile}
          onPreviewFile={onPreviewWorkspaceFile}
          onOpenFileSettings={onOpenFileSettings}
        />
      ) : (
        <ContextPanel
          embedded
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

      {onResizeWidth && (
        <SidebarResizeHandle
          side="right"
          width={width}
          minWidth={RIGHT_SIDEBAR_MIN}
          maxWidth={RIGHT_SIDEBAR_MAX}
          defaultWidth={RIGHT_SIDEBAR_DEFAULT}
          onResize={onResizeWidth}
        />
      )}
    </aside>
  );
};
