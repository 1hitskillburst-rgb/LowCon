import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  FolderOpen,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import {
  listProjectFilesApi,
  readProjectFileFullApi,
  validateProjectDirectory,
} from '../../core/localTools';
import { MAX_ATTACHED_FILES_PER_MESSAGE } from '../../core/fileExtractor';
import { getBasenameFromPath } from '../../core/projectTree';
import type { AttachedFileAttachment } from '../../core/types';
import { FileTypeIcon } from './FileTypeIcon';

export interface ScopeFolderModalProps {
  open: boolean;
  mode?: 'agent' | 'chat';
  currentRootDir: string;
  projectToolsEnabled: boolean;
  onClose: () => void;
  onApply: (next: { enabled: boolean; rootDir: string }) => void;
  onAttachFilesFromFolder?: (files: AttachedFileAttachment[]) => void;
  onOpenFolderSidebar?: () => void;
}

interface FolderFileEntry {
  path: string;
  sizeBytes?: number;
}

function formatCompactSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes >= 10240 ? 0 : 1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const ScopeFolderModal: React.FC<ScopeFolderModalProps> = ({
  open,
  mode = 'agent',
  currentRootDir,
  projectToolsEnabled,
  onClose,
  onApply,
  onAttachFilesFromFolder,
  onOpenFolderSidebar,
}) => {
  const isChatMode = mode === 'chat';
  const [pathInput, setPathInput] = useState(isChatMode ? '' : currentRootDir);
  const [loadedRoot, setLoadedRoot] = useState('');
  const [fileEntries, setFileEntries] = useState<FolderFileEntry[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [fileFilter, setFileFilter] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [isAttaching, setIsAttaching] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const inputId = useId();
  const titleId = useId();
  const prevOpenRef = useRef(false);

  const hasDesktopPicker =
    typeof window !== 'undefined' && typeof window.lowconDesktop?.pickDirectory === 'function';

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setErrorText(null);
      setFileFilter('');
      setSelectedPaths(new Set());
      if (isChatMode) {
        // Keep Chat's folder file picker completely independent from Agent's scoped project
        setPathInput('');
        setLoadedRoot('');
        setFileEntries([]);
      } else {
        setPathInput(currentRootDir);
      }
    }
    prevOpenRef.current = open;
  }, [open, isChatMode, currentRootDir]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const filteredFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    if (!q) return fileEntries;
    return fileEntries.filter((f) => f.path.toLowerCase().includes(q));
  }, [fileEntries, fileFilter]);

  if (!open) return null;

  const isAgentScoped = !isChatMode && Boolean(projectToolsEnabled && currentRootDir.trim());

  const loadChatFolder = async (overridePath?: string) => {
    const candidate = (overridePath ?? pathInput).trim();
    if (!candidate) {
      setErrorText('Enter a local folder path.');
      return;
    }
    setIsBusy(true);
    setErrorText(null);
    setSelectedPaths(new Set());
    const valid = await validateProjectDirectory(candidate);
    if (!valid.ok) {
      setIsBusy(false);
      setLoadedRoot('');
      setFileEntries([]);
      setErrorText(valid.error);
      return;
    }
    const listRes = await listProjectFilesApi({
      rootDir: valid.root,
      maxEntries: 200,
      maxDepth: 4,
    });
    setIsBusy(false);
    if (!listRes.ok) {
      setLoadedRoot('');
      setFileEntries([]);
      setErrorText(listRes.error || 'Could not read folder contents.');
      return;
    }
    const files = (listRes.entries ?? [])
      .filter((e) => e.type === 'file')
      .map((e) => ({ path: e.path, sizeBytes: e.sizeBytes }));
    setPathInput(valid.root);
    setLoadedRoot(valid.root);
    setFileEntries(files);
    if (files.length === 0) {
      setErrorText('No readable files found in this folder.');
    }
  };

  const applyAgentProject = async (overridePath?: string) => {
    const candidate = (overridePath ?? pathInput).trim();
    if (!candidate) {
      setErrorText('Enter a project directory path.');
      return;
    }
    setIsBusy(true);
    setErrorText(null);
    const res = await validateProjectDirectory(candidate);
    setIsBusy(false);
    if (!res.ok) {
      setErrorText(res.error);
      return;
    }
    onApply({ enabled: true, rootDir: res.root });
    onClose();
  };

  const handleBrowse = async () => {
    if (!window.lowconDesktop?.pickDirectory) return;
    const picked = await window.lowconDesktop.pickDirectory({
      title: isChatMode ? 'Choose Folder to Attach Files From' : 'Choose Project Directory',
    });
    if (!picked) return;
    setPathInput(picked);
    if (isChatMode) {
      await loadChatFolder(picked);
    } else {
      await applyAgentProject(picked);
    }
  };

  const toggleSelectFile = (relPath: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) {
        next.delete(relPath);
      } else if (next.size < MAX_ATTACHED_FILES_PER_MESSAGE) {
        next.add(relPath);
      }
      return next;
    });
  };

  const handleAttachSelected = async () => {
    if (!loadedRoot || selectedPaths.size === 0 || !onAttachFilesFromFolder) return;
    setIsAttaching(true);
    setErrorText(null);
    const picked = Array.from(selectedPaths);
    const results = await Promise.all(
      picked.map((relPath) => readProjectFileFullApi({ rootDir: loadedRoot, path: relPath })),
    );
    setIsAttaching(false);
    const attached: AttachedFileAttachment[] = [];
    const failed: string[] = [];
    results.forEach((r, idx) => {
      if (r.ok && typeof r.content === 'string') {
        attached.push({ name: picked[idx], content: r.content });
      } else {
        failed.push(picked[idx]);
      }
    });
    if (attached.length > 0) {
      onAttachFilesFromFolder(attached);
    }
    if (failed.length > 0) {
      setErrorText(`Could not read: ${failed.slice(0, 3).join(', ')}${failed.length > 3 ? '…' : ''}`);
      return;
    }
    onClose();
  };

  const handleClearAgentProject = () => {
    onApply({ enabled: false, rootDir: '' });
    setPathInput('');
    setErrorText(null);
  };

  const selectedCount = selectedPaths.size;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="scope-folder-modal"
        className="w-full max-w-[440px] rounded-[16px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[15px] font-semibold tracking-tight leading-tight">
              {isChatMode ? 'Attach from folder' : 'Project directory'}
            </h2>
            <p className="mt-1 text-[12px] text-[var(--lc-surf-mute)]">
              {isChatMode
                ? 'Pick files from a local folder to attach to this chat.'
                : 'Choose the workspace folder this Agent session works in.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isChatMode ? 'Close attach from folder dialog' : 'Close project directory dialog'}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Unified Path Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (isChatMode) {
              void loadChatFolder();
            } else {
              void applyAgentProject();
            }
          }}
          className="mt-4"
        >
          <label htmlFor={inputId} className="sr-only">
            {isChatMode ? 'Folder path' : 'Project directory path'}
          </label>
          <div className="flex h-10 items-center gap-2 rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)]/80 px-2.5 transition-colors focus-within:border-[var(--lc-accent)]">
            <FolderOpen className="h-4 w-4 shrink-0 text-[var(--lc-surf-mute)]" aria-hidden="true" />
            <input
              id={inputId}
              data-testid="scope-folder-path-input"
              type="text"
              value={pathInput}
              onChange={(e) => {
                setPathInput(e.target.value);
                if (errorText) setErrorText(null);
              }}
              placeholder={isChatMode ? 'D:\\docs\\notes' : 'D:\\projects\\my-app'}
              autoFocus
              className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:outline-none"
            />
            {isChatMode && (
              <button
                type="submit"
                disabled={isBusy || !pathInput.trim()}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[7px] px-2.5 text-[11.5px] font-medium text-[var(--lc-accent)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:opacity-45"
              >
                {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Load'}
              </button>
            )}
            {hasDesktopPicker && (
              <button
                type="button"
                onClick={() => void handleBrowse()}
                disabled={isBusy}
                className="h-7 shrink-0 rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 text-[11.5px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:opacity-45"
              >
                Browse
              </button>
            )}
          </div>
        </form>

        {/* Agent: Current Project Summary */}
        {isAgentScoped && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-[10px] bg-[var(--lc-surf-hover)]/45 px-3 py-2 text-[12px]">
            <div className="min-w-0">
              <div className="truncate font-medium text-[var(--lc-surf-ink)]">
                {getBasenameFromPath(currentRootDir)}
              </div>
              <div className="truncate font-mono text-[11px] text-[var(--lc-surf-mute)]">
                {currentRootDir}
              </div>
            </div>
            <button
              type="button"
              data-testid="scope-folder-clear-button"
              onClick={handleClearAgentProject}
              className="shrink-0 rounded-[6px] px-2 py-1 text-[11.5px] font-medium text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surface)] hover:text-[var(--lc-danger)]"
            >
              Clear
            </button>
          </div>
        )}

        {/* Chat: Clean File Checklist */}
        {isChatMode && fileEntries.length > 0 && (
          <div className="mt-3">
            {fileEntries.length > 6 && (
              <div className="mb-2 flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--lc-surf-line)]/80 bg-[var(--lc-bg)]/50 px-2.5 focus-within:border-[var(--lc-accent)]/70">
                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--lc-surf-mute)]" />
                <input
                  type="text"
                  value={fileFilter}
                  onChange={(e) => setFileFilter(e.target.value)}
                  placeholder="Filter files..."
                  className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:outline-none"
                />
              </div>
            )}
            <div
              data-testid="folder-attach-file-list"
              className="max-h-[240px] space-y-0.5 overflow-y-auto pr-0.5"
            >
              {filteredFiles.map((entry) => {
                const isSelected = selectedPaths.has(entry.path);
                const atLimit = !isSelected && selectedCount >= MAX_ATTACHED_FILES_PER_MESSAGE;
                return (
                  <button
                    key={entry.path}
                    type="button"
                    disabled={atLimit}
                    onClick={() => toggleSelectFile(entry.path)}
                    className={`flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-1.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-[var(--lc-accent)]/12 text-[var(--lc-surf-ink)]'
                        : atLimit
                          ? 'cursor-not-allowed opacity-45'
                          : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]'
                    }`}
                  >
                    <span
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors ${
                        isSelected
                          ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)] text-[var(--lc-accent-contrast)]'
                          : 'border-[var(--lc-surf-line)] bg-[var(--lc-bg)]'
                      }`}
                    >
                      {isSelected && <Check className="h-3 w-3" strokeWidth={2.5} />}
                    </span>
                    <FileTypeIcon filename={entry.path} size={14} />
                    <span className="min-w-0 flex-1 truncate font-mono text-[12px]">
                      {entry.path}
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums text-[var(--lc-surf-mute)]">
                      {formatCompactSize(entry.sizeBytes)}
                    </span>
                  </button>
                );
              })}
              {filteredFiles.length === 0 && (
                <div className="py-5 text-center text-[12px] text-[var(--lc-surf-mute)]">
                  No files match &ldquo;{fileFilter}&rdquo;.
                </div>
              )}
            </div>
          </div>
        )}

        {/* Calm Inline Error */}
        {errorText && (
          <p
            role="alert"
            data-testid="scope-folder-notice"
            className="mt-2.5 flex items-start gap-1.5 text-[12px] text-[var(--lc-danger)]"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 break-all">{errorText}</span>
          </p>
        )}

        {/* Balanced Footer */}
        <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--lc-surf-line)]/70 pt-3.5">
          <div className="min-w-0 text-[12px] text-[var(--lc-surf-mute)]">
            {isChatMode ? (
              selectedCount > 0 ? (
                <span className="flex items-center gap-2">
                  <span className="font-medium text-[var(--lc-surf-ink2)]">
                    {selectedCount} selected
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedPaths(new Set())}
                    className="text-[11.5px] hover:text-[var(--lc-surf-ink)]"
                  >
                    Clear
                  </button>
                </span>
              ) : (
                loadedRoot ? `Up to ${MAX_ATTACHED_FILES_PER_MESSAGE} files per message` : ''
              )
            ) : (
              isAgentScoped &&
              onOpenFolderSidebar && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenFolderSidebar();
                  }}
                  className="text-[12px] font-medium text-[var(--lc-accent)] hover:underline"
                >
                  Open Directory
                </button>
              )
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-[8px] px-3 py-1.5 text-[12.5px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
            >
              Cancel
            </button>
            {isChatMode ? (
              <button
                type="button"
                data-testid="scope-folder-submit-button"
                disabled={isAttaching || selectedCount === 0}
                onClick={() => void handleAttachSelected()}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--lc-accent)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isAttaching ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Attaching…</span>
                  </>
                ) : (
                  <span>
                    {selectedCount > 0 ? `Attach ${selectedCount}` : 'Attach files'}
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                data-testid="scope-folder-submit-button"
                disabled={isBusy || !pathInput.trim()}
                onClick={() => void applyAgentProject()}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--lc-accent)] px-3.5 py-1.5 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Opening…</span>
                  </>
                ) : (
                  <span>Open project</span>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
