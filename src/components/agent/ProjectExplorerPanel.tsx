import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  Paperclip,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  listProjectFilesApi,
  readProjectFileFullApi,
  validateProjectDirectory,
} from '../../core/localTools';
import {
  buildProjectTree,
  filterProjectTree,
  getBasenameFromPath,
  type ProjectDirectoryEntry,
  type ProjectTreeNode,
} from '../../core/projectTree';
import { getFileExtensionBadge } from '../../core/tools';
import { formatWorkspaceFileSize } from '../../core/workspaceFiles';

interface ProjectExplorerPanelProps {
  rootDir: string;
  refreshSeq?: number;
  activePreviewPath?: string | null;
  onSetRootDir: (nextRoot: string) => void;
  onPreviewProjectFile: (file: { path: string; content: string }) => void;
  onAttachProjectFile?: (file: { name: string; content: string }) => void;
}

export const ProjectExplorerPanel: React.FC<ProjectExplorerPanelProps> = ({
  rootDir,
  refreshSeq = 0,
  activePreviewPath = null,
  onSetRootDir,
  onPreviewProjectFile,
  onAttachProjectFile,
}) => {
  const [entries, setEntries] = useState<ProjectDirectoryEntry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showPathEditor, setShowPathEditor] = useState(() => !rootDir.trim());
  const [pathDraft, setPathDraft] = useState(rootDir);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [loadingFilePath, setLoadingFilePath] = useState<string | null>(null);
  const pathInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setPathDraft(rootDir);
    if (!rootDir.trim()) {
      setShowPathEditor(true);
      setEntries([]);
      setErrorMsg(null);
    }
  }, [rootDir]);

  const fetchTree = useCallback(async (dir: string) => {
    const trimmed = dir.trim();
    if (!trimmed) {
      setEntries([]);
      setTruncated(false);
      setErrorMsg(null);
      return;
    }
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await listProjectFilesApi({
        rootDir: trimmed,
        maxEntries: 500,
        maxDepth: 6,
      });
      if (!res.ok) {
        setEntries([]);
        setErrorMsg(res.error || 'Failed to read project folder.');
        return;
      }
      const nextEntries = res.entries ?? [];
      setEntries(nextEntries);
      setTruncated(Boolean(res.truncated));
      setExpandedDirs((prev) => {
        if (Object.keys(prev).length > 0) return prev;
        const next: Record<string, boolean> = {};
        for (const item of nextEntries) {
          if (item.type === 'dir' && !item.path.includes('/')) {
            next[item.path] = true;
          }
        }
        return next;
      });
    } catch (err) {
      setEntries([]);
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (rootDir.trim()) {
      void fetchTree(rootDir);
    }
  }, [rootDir, refreshSeq, fetchTree]);

  const treeNodes = useMemo(() => buildProjectTree(entries), [entries]);
  const visibleNodes = useMemo(
    () => filterProjectTree(treeNodes, searchQuery),
    [treeNodes, searchQuery],
  );
  const rootBasename = useMemo(() => getBasenameFromPath(rootDir), [rootDir]);
  const hasDesktopPicker =
    typeof window !== 'undefined' && typeof window.lowconDesktop?.pickDirectory === 'function';

  const handleOpenPathSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = pathDraft.trim();
    if (!trimmed) {
      setErrorMsg('Enter a local project folder path.');
      return;
    }
    setIsLoading(true);
    setErrorMsg(null);
    const check = await validateProjectDirectory(trimmed);
    setIsLoading(false);
    if (!check.ok) {
      setErrorMsg(check.error);
      return;
    }
    setExpandedDirs({});
    onSetRootDir(check.root);
    setShowPathEditor(false);
  };

  const handleNativeBrowse = async () => {
    if (!window.lowconDesktop?.pickDirectory) {
      setShowPathEditor(true);
      setTimeout(() => pathInputRef.current?.focus(), 0);
      return;
    }
    const picked = await window.lowconDesktop.pickDirectory();
    if (picked) {
      const check = await validateProjectDirectory(picked);
      if (check.ok) {
        setExpandedDirs({});
        onSetRootDir(check.root);
        setShowPathEditor(false);
      } else {
        setErrorMsg(check.error);
      }
    }
  };

  const handleOpenFile = async (relPath: string, mode: 'preview' | 'attach') => {
    if (!rootDir.trim()) return;
    setLoadingFilePath(relPath);
    setErrorMsg(null);
    try {
      const res = await readProjectFileFullApi({ rootDir, path: relPath });
      if (!res.ok || typeof res.content !== 'string') {
        setErrorMsg(res.error || `Unable to read '${relPath}'.`);
        return;
      }
      if (mode === 'attach' && onAttachProjectFile) {
        onAttachProjectFile({ name: relPath, content: res.content });
      } else {
        onPreviewProjectFile({ path: relPath, content: res.content });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingFilePath(null);
    }
  };

  const toggleDir = (dirPath: string) => {
    setExpandedDirs((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }));
  };

  const isSearching = searchQuery.trim().length > 0;

  const renderTreeNode = (node: ProjectTreeNode, depth: number): React.ReactNode => {
    const padLeft = 8 + depth * 14;
    if (node.type === 'dir') {
      const isExpanded = isSearching || Boolean(expandedDirs[node.path]);
      return (
        <div key={`dir-${node.path}`}>
          <button
            type="button"
            onClick={() => toggleDir(node.path)}
            style={{ paddingLeft: `${padLeft}px` }}
            className="flex w-full items-center gap-1.5 rounded-[5px] py-1 pr-2 text-left text-[12.5px] text-[var(--lc-panel-ink)] hover:bg-[var(--lc-surf-hover)]/70"
          >
            {isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--lc-panel-mute)]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--lc-panel-mute)]" />
            )}
            {isExpanded ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--lc-accent)]" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--lc-panel-mute)]" />
            )}
            <span className="truncate font-medium">{node.name}</span>
          </button>
          {isExpanded && node.children.map((child) => renderTreeNode(child, depth + 1))}
        </div>
      );
    }

    const isActive = activePreviewPath === node.path;
    const isBusy = loadingFilePath === node.path;
    const ext = getFileExtensionBadge(node.name, '');

    return (
      <div
        key={`file-${node.path}`}
        className={`group flex items-center rounded-[5px] pr-1 transition-colors ${
          isActive
            ? 'bg-[var(--lc-accent)]/12 text-[var(--lc-panel-ink)]'
            : 'text-[var(--lc-panel-ink2)] hover:bg-[var(--lc-surf-hover)]/70 hover:text-[var(--lc-panel-ink)]'
        }`}
      >
        <button
          type="button"
          data-testid={`explorer-file-${node.path}`}
          onClick={() => void handleOpenFile(node.path, 'preview')}
          disabled={isBusy}
          style={{ paddingLeft: `${padLeft + 14}px` }}
          title={node.path}
          className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pr-1.5 text-left text-[12.5px]"
        >
          <FileCode2
            className={`h-3.5 w-3.5 shrink-0 ${
              isActive ? 'text-[var(--lc-accent)]' : 'text-[var(--lc-panel-mute)]'
            }`}
          />
          <span className={`truncate ${isActive ? 'font-semibold' : ''}`}>{node.name}</span>
          <span className="ml-auto shrink-0 font-mono text-[10px] text-[var(--lc-panel-mute)]">
            {isBusy
              ? '...'
              : node.sizeBytes !== undefined
                ? formatWorkspaceFileSize(node.sizeBytes)
                : ext}
          </span>
        </button>
        {onAttachProjectFile && (
          <button
            type="button"
            onClick={() => void handleOpenFile(node.path, 'attach')}
            title={`Attach ${node.path} to Agent prompt`}
            aria-label={`Attach ${node.path} to Agent prompt`}
            className="hidden h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--lc-panel-mute)] hover:bg-[var(--lc-surface)] hover:text-[var(--lc-accent)] group-hover:flex focus:flex"
          >
            <Paperclip className="h-3 w-3" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div
      data-testid="project-explorer-panel"
      className="flex min-h-0 flex-1 flex-col text-[var(--lc-panel-ink)]"
    >
      {/* Open / Switch Directory Bar */}
      <div className="shrink-0 border-b border-[var(--lc-panel-line)] px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            {rootDir.trim() ? (
              <div className="flex items-center gap-1.5">
                <FolderOpen className="h-4 w-4 shrink-0 text-[var(--lc-accent)]" />
                <span
                  className="truncate text-[13px] font-semibold text-[var(--lc-panel-ink)]"
                  title={rootDir}
                >
                  {rootBasename || rootDir}
                </span>
              </div>
            ) : (
              <span className="text-[12.5px] font-medium text-[var(--lc-panel-mute)]">
                No directory opened
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {rootDir.trim() && (
              <button
                type="button"
                data-testid="explorer-refresh-button"
                onClick={() => void fetchTree(rootDir)}
                disabled={isLoading}
                aria-label="Refresh directory tree"
                title="Refresh directory"
                className="flex h-6 w-6 items-center justify-center rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${isLoading ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              type="button"
              data-testid="explorer-open-folder-button"
              onClick={() => {
                if (hasDesktopPicker) {
                  void handleNativeBrowse();
                } else {
                  setShowPathEditor((v) => !v);
                  setTimeout(() => pathInputRef.current?.focus(), 0);
                }
              }}
              className="rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-1 text-[11.5px] font-semibold text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)]"
            >
              {rootDir.trim() ? 'Switch' : 'Open Folder'}
            </button>
            {rootDir.trim() && (
              <button
                type="button"
                onClick={() => {
                  onSetRootDir('');
                  setShowPathEditor(true);
                }}
                aria-label="Close directory"
                title="Close directory"
                className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--lc-panel-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-danger)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {rootDir.trim() && (
          <div className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--lc-panel-mute)]" title={rootDir}>
            {rootDir}
          </div>
        )}

        {showPathEditor && (
          <form onSubmit={(e) => void handleOpenPathSubmit(e)} className="mt-2 flex gap-1.5">
            <input
              ref={pathInputRef}
              type="text"
              data-testid="explorer-folder-path-input"
              value={pathDraft}
              onChange={(e) => setPathDraft(e.target.value)}
              placeholder="C:\path\to\project"
              className="min-w-0 flex-1 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1 font-mono text-[11.5px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
            />
            <button
              type="submit"
              data-testid="explorer-apply-path-button"
              disabled={isLoading}
              className="shrink-0 rounded-[6px] bg-[var(--lc-accent)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)] disabled:opacity-50"
            >
              Open
            </button>
          </form>
        )}

        {rootDir.trim() && (
          <div className="relative mt-2">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--lc-surf-mute)]" />
            <input
              type="text"
              data-testid="explorer-filter-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter project files..."
              className="w-full rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] py-1 pr-2.5 pl-8 text-[12px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
            />
          </div>
        )}
      </div>

      {/* Tree Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {errorMsg && (
          <div
            role="alert"
            className="mx-1.5 mb-2 rounded-[6px] border border-[var(--lc-danger)]/35 bg-[var(--lc-danger)]/10 px-2.5 py-2 text-[12px] text-[var(--lc-danger)]"
          >
            {errorMsg}
          </div>
        )}

        {!rootDir.trim() ? (
          <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
            <FolderOpen className="h-8 w-8 text-[var(--lc-panel-mute)]" />
            <div className="mt-2 text-[13px] font-semibold text-[var(--lc-panel-ink)]">
              Open a coding directory
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-[var(--lc-panel-mute)]">
              Paste a folder path above{hasDesktopPicker ? ' or pick one' : ''} to browse files and
              scope the Coding Agent strictly inside that project.
            </p>
          </div>
        ) : visibleNodes.length === 0 && !isLoading ? (
          <div className="px-3 py-6 text-center text-[12px] text-[var(--lc-panel-mute)]">
            {searchQuery.trim()
              ? `No files match "${searchQuery.trim()}".`
              : 'This folder has no inspectable files.'}
          </div>
        ) : (
          <div className="space-y-0.5" data-testid="explorer-tree">
            {visibleNodes.map((node) => renderTreeNode(node, 0))}
            {truncated && (
              <div className="px-2 pt-2 text-[11px] text-[var(--lc-panel-mute)]">
                Showing first 500 entries (use filter or search_in_files for deep paths).
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scoped Safety Footer */}
      <div className="shrink-0 border-t border-[var(--lc-panel-line)] px-3.5 py-2 text-[11px] text-[var(--lc-panel-mute)]">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--lc-success)]" />
          <span className="truncate">
            Scoped folder + per-write &amp; check approval active
          </span>
        </div>
      </div>
    </div>
  );
};
