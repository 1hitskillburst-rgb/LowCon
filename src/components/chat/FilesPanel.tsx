import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Download,
  Eye,
  FolderOpen,
  Lock,
  LockOpen,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { extractUploadedFileContent, FILES_PANEL_UPLOAD_ACCEPT } from '../../core/fileExtractor';
import { SelectField } from '../ui/SelectField';
import { formatRelativeTime } from '../../core/privacy';
import { countLines, getFileExtensionBadge } from '../../core/tools';
import type { GeneratedFileArtifact, WorkspaceFile } from '../../core/types';
import {
  computeUtf8Bytes,
  DEFAULT_SORT_DIRECTIONS,
  filterAndSortWorkspaceFiles,
  formatWorkspaceFileSize,
  getWorkspaceFileExtension,
  MAX_WORKSPACE_FILE_BYTES,
  type SortDirection,
  type WorkspaceFileSortField,
} from '../../core/workspaceFiles';
import { FileTypeIcon } from './FileTypeIcon';

export interface SessionFileItem {
  id: string;
  filename: string;
  content: string;
  kind: 'attached' | 'generated' | 'explored';
  language?: string;
  artifact?: GeneratedFileArtifact;
  createdAt?: number;
}

interface FilesPanelProps {
  compact?: boolean;
  files: WorkspaceFile[];
  sessionFiles?: SessionFileItem[];
  allowAiFileEdits: boolean;
  onUploadFiles: (items: Array<{ filename: string; content: string }>) => void;
  onToggleFileLock: (fileId: string, locked: boolean) => void;
  onDeleteFile: (fileId: string) => void;
  onPreviewFile: (file: WorkspaceFile) => void;
  onPreviewSessionFile?: (item: SessionFileItem) => void;
  onSaveSessionFileToWorkspace?: (item: SessionFileItem) => void;
  onOpenFileSettings?: () => void;
}

const SORT_LABELS: Record<WorkspaceFileSortField, string> = {
  updatedAt: 'Modified',
  createdAt: 'Created',
  name: 'Name',
  type: 'Type',
  size: 'Size',
};

const SOURCE_LABELS: Record<WorkspaceFile['source'], string> = {
  upload: 'Uploaded',
  chat: 'Saved from chat',
  ai: 'Saved by AI',
};

const SESSION_KIND_META: Record<
  SessionFileItem['kind'],
  { label: string; badgeClass: string }
> = {
  attached: {
    label: 'Attached',
    badgeClass: 'border-[var(--lc-surf-line)] bg-[var(--lc-surf-hover)] text-[var(--lc-surf-ink2)]',
  },
  generated: {
    label: 'Generated',
    badgeClass: 'border-[var(--lc-accent)]/35 bg-[var(--lc-accent)]/10 text-[var(--lc-accent)]',
  },
  explored: {
    label: 'Explored',
    badgeClass: 'border-[var(--lc-surf-line)] bg-[var(--lc-panel)] text-[var(--lc-panel-ink2)]',
  },
};

export const FilesPanel: React.FC<FilesPanelProps> = ({
  compact = false,
  files,
  sessionFiles = [],
  allowAiFileEdits,
  onUploadFiles,
  onToggleFileLock,
  onDeleteFile,
  onPreviewFile,
  onPreviewSessionFile,
  onSaveSessionFileToWorkspace,
  onOpenFileSettings,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<WorkspaceFileSortField>('updatedAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const visibleFiles = useMemo(
    () => filterAndSortWorkspaceFiles(files, searchQuery, sortBy, sortDir),
    [files, searchQuery, sortBy, sortDir],
  );

  const visibleSessionFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sessionFiles;
    return sessionFiles.filter(
      (item) =>
        item.filename.toLowerCase().includes(q) ||
        (item.language ?? '').toLowerCase().includes(q) ||
        item.kind.toLowerCase().includes(q),
    );
  }, [sessionFiles, searchQuery]);

  const workspaceFilenameSet = useMemo(
    () => new Set(files.map((f) => f.filename.toLowerCase())),
    [files],
  );

  const totalBytes = useMemo(
    () => files.reduce((sum, f) => sum + f.sizeBytes, 0),
    [files],
  );

  const totalFileCount = files.length + sessionFiles.length;

  const ingestFileList = async (list: FileList | null) => {
    setUploadError(null);
    if (!list || list.length === 0) return;
    const accepted: Array<{ filename: string; content: string }> = [];
    const rejected: string[] = [];

    for (const file of Array.from(list)) {
      const res = await extractUploadedFileContent(file, {
        maxOutputBytes: MAX_WORKSPACE_FILE_BYTES,
      });
      if (res.ok) {
        accepted.push({ filename: res.filename, content: res.content });
      } else {
        rejected.push(res.error);
      }
    }

    if (accepted.length > 0) {
      onUploadFiles(accepted);
    }
    if (rejected.length > 0) {
      setUploadError(`Skipped: ${rejected.join(', ')}`);
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    await ingestFileList(e.target.files);
    e.target.value = '';
  };

  const handleSortFieldChange = (nextField: WorkspaceFileSortField) => {
    setSortBy(nextField);
    setSortDir(DEFAULT_SORT_DIRECTIONS[nextField]);
  };

  const handleDownloadContent = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      data-testid="files-panel"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        void ingestFileList(e.dataTransfer.files);
      }}
      className={`flex min-h-0 flex-1 flex-col overflow-y-auto transition-colors ${
        compact ? 'px-3.5 pt-2.5 pb-3' : 'px-[18px] pt-3 pb-4'
      } ${isDragOver ? 'bg-[var(--lc-accent)]/6' : ''}`}
    >
      {/* Compact Header & Upload */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2
            className={`${
              compact ? 'text-[13px]' : 'text-[14.5px]'
            } font-bold text-[var(--lc-panel-ink)]`}
          >
            Files
          </h2>
          <span className="truncate text-[11px] text-[var(--lc-panel-mute)] tabular-nums">
            {totalFileCount === 0
              ? 'Persistent across chats'
              : files.length > 0
                ? `${totalFileCount} · ${formatWorkspaceFileSize(totalBytes)}`
                : `${totalFileCount} in chat`}
          </span>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          data-testid="files-upload-input"
          onChange={(e) => void handleFileInputChange(e)}
          className="hidden"
          accept={FILES_PANEL_UPLOAD_ACCEPT}
        />
        <button
          type="button"
          data-testid="files-upload-button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-[var(--lc-accent)] px-2 py-1 text-[11.5px] font-semibold text-[var(--lc-accent-contrast)] transition-colors hover:bg-[var(--lc-accent-hover)]"
        >
          <Upload className="h-3 w-3" />
          <span>Upload</span>
        </button>
      </div>

      {/* Global Edit Disabled Notice */}
      {!allowAiFileEdits && (
        <div
          data-testid="files-global-edits-disabled-banner"
          className="mt-2 flex items-center justify-between gap-2 rounded-[6px] border border-[var(--lc-warn)]/40 bg-[var(--lc-warn)]/10 px-2 py-1 text-[11px] text-[var(--lc-warn)]"
        >
          <span className="flex items-center gap-1.5 font-medium">
            <ShieldAlert className="h-3 w-3 shrink-0" />
            <span>AI edits disabled overall</span>
          </span>
          {onOpenFileSettings && (
            <button
              type="button"
              onClick={onOpenFileSettings}
              className="shrink-0 font-semibold underline hover:opacity-80"
            >
              Settings
            </button>
          )}
        </div>
      )}

      {uploadError && (
        <div
          role="alert"
          className="mt-2 flex items-center justify-between gap-2 rounded-[6px] border border-[var(--lc-danger)]/40 bg-[var(--lc-danger)]/10 px-2 py-1 text-[11px] text-[var(--lc-danger)]"
        >
          <span className="truncate">{uploadError}</span>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            aria-label="Dismiss upload warning"
            className="shrink-0 rounded p-0.5 hover:bg-[var(--lc-danger)]/15"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Single-row Search & Sort Bar */}
      <div className="mt-2 flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-[var(--lc-surf-mute)]" />
          <label htmlFor="files-search-input" className="sr-only">
            Search local files by name
          </label>
          <input
            id="files-search-input"
            data-testid="files-search-input"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter files..."
            className="w-full rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] py-1 pr-6 pl-6.5 text-[11.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear file search"
              onClick={() => setSearchQuery('')}
              className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-[var(--lc-surf-mute)] hover:text-[var(--lc-surf-ink)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <label htmlFor="files-sort-select" className="sr-only">
          Sort files by
        </label>
        <SelectField
          id="files-sort-select"
          data-testid="files-sort-select"
          value={sortBy}
          onChange={(e) => handleSortFieldChange(e.target.value as WorkspaceFileSortField)}
          containerClassName="w-[96px] shrink-0"
          className="h-[28px] w-full rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] pl-2 text-[11.5px] leading-[26px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
        >
          {(Object.keys(SORT_LABELS) as WorkspaceFileSortField[]).map((field) => (
            <option key={field} value={field}>
              {SORT_LABELS[field]}
            </option>
          ))}
        </SelectField>
        <button
          type="button"
          data-testid="files-sort-dir"
          aria-label={`Sort direction: ${sortDir === 'asc' ? 'ascending' : 'descending'}`}
          title={sortDir === 'asc' ? 'Ascending (click to reverse)' : 'Descending (click to reverse)'}
          onClick={() => setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
          className="inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
        >
          {sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
        </button>
      </div>

      {/* Session Files (Attached / Generated / Explored in active chat) */}
      {visibleSessionFiles.length > 0 && (
        <div className="mt-2.5">
          <div className="mb-1 flex items-center justify-between text-[10.5px] font-semibold tracking-wide text-[var(--lc-panel-mute)] uppercase">
            <span>In this chat</span>
            <span className="tabular-nums">{visibleSessionFiles.length}</span>
          </div>
          <div
            data-testid="session-files-list"
            className="divide-y divide-[var(--lc-surf-line)]/70 overflow-hidden rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]"
          >
            {visibleSessionFiles.map((item) => {
              const ext = getFileExtensionBadge(item.filename, item.language ?? '');
              const kindMeta = SESSION_KIND_META[item.kind];
              const hasContent = item.content.length > 0;
              const isAlreadySaved = workspaceFilenameSet.has(item.filename.toLowerCase());
              const sizeStr = hasContent
                ? formatWorkspaceFileSize(computeUtf8Bytes(item.content))
                : '';

              return (
                <div
                  key={`${item.kind}-${item.id}`}
                  data-testid={`session-file-${item.filename}`}
                  className="flex items-center gap-1.5 px-2 py-1.5 text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)]/45"
                >
                  <button
                    type="button"
                    onClick={() => onPreviewSessionFile?.(item)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:opacity-85"
                    title={`Preview ${item.filename}`}
                  >
                    <FileTypeIcon filename={item.filename} extension={ext} size={14} />
                    <span className="truncate text-[12px] font-medium text-[var(--lc-surf-ink)]">
                      {item.filename}
                    </span>
                  </button>

                  <span
                    className={`shrink-0 rounded-[4px] border px-1.5 py-[1px] text-[9.5px] font-semibold ${kindMeta.badgeClass}`}
                  >
                    {kindMeta.label}
                  </span>

                  {sizeStr && !compact && (
                    <span className="shrink-0 text-[10.5px] text-[var(--lc-surf-mute)] tabular-nums">
                      {sizeStr}
                    </span>
                  )}

                  <div className="flex shrink-0 items-center gap-0.5">
                    {onSaveSessionFileToWorkspace && hasContent && !isAlreadySaved && (
                      <button
                        type="button"
                        onClick={() => onSaveSessionFileToWorkspace(item)}
                        aria-label={`Save ${item.filename} to Files`}
                        title="Save to persistent Files"
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--lc-surf-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-accent)]"
                      >
                        <BookmarkPlus className="h-3 w-3" />
                      </button>
                    )}
                    {hasContent && (
                      <button
                        type="button"
                        onClick={() => handleDownloadContent(item.filename, item.content)}
                        aria-label={`Download ${item.filename}`}
                        title="Download file"
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--lc-surf-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
                      >
                        <Download className="h-3 w-3" />
                      </button>
                    )}
                    {onPreviewSessionFile && (
                      <button
                        type="button"
                        onClick={() => onPreviewSessionFile(item)}
                        aria-label={`Preview ${item.filename}`}
                        title="View file"
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--lc-surf-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
                      >
                        <Eye className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Persistent Workspace Files */}
      <div className="mt-2.5">
        {sessionFiles.length > 0 && files.length > 0 && (
          <div className="mb-1 flex items-center justify-between text-[10.5px] font-semibold tracking-wide text-[var(--lc-panel-mute)] uppercase">
            <span>Saved across chats</span>
            <span className="tabular-nums">{visibleFiles.length}</span>
          </div>
        )}

        {files.length === 0 && sessionFiles.length === 0 ? (
          <div className="rounded-[8px] border border-dashed border-[var(--lc-surf-line)] bg-[var(--lc-surface)]/75 px-3 py-4 text-center">
            <FolderOpen className="mx-auto h-4 w-4 text-[var(--lc-surf-mute)]" />
            <p className="mt-1.5 text-[12px] font-medium text-[var(--lc-surf-ink)]">
              No files in this chat yet
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-[var(--lc-surf-mute)]">
              Upload files here or attach/generate files in chat for quick access.
            </p>
          </div>
        ) : visibleFiles.length === 0 && visibleSessionFiles.length === 0 ? (
          <div className="rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-4 text-center text-[11.5px] text-[var(--lc-surf-mute)]">
            No files match &ldquo;{searchQuery}&rdquo;.
          </div>
        ) : visibleFiles.length > 0 ? (
          <div className="divide-y divide-[var(--lc-surf-line)]/70 overflow-hidden rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]">
            {visibleFiles.map((file) => {
              const ext = getWorkspaceFileExtension(file);
              const lines = countLines(file.content);
              return (
                <div
                  key={file.id}
                  data-testid={`workspace-file-${file.filename}`}
                  className={`text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)]/35 ${
                    compact ? 'px-2 py-1.5' : 'px-2.5 py-2'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onPreviewFile(file)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:opacity-85"
                      title={`Open ${file.filename}`}
                    >
                      <FileTypeIcon filename={file.filename} extension={ext} size={14} />
                      <span className="truncate text-[12px] font-semibold text-[var(--lc-surf-ink)]">
                        {file.filename}
                      </span>
                    </button>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={file.lockedByUser}
                      data-testid={`file-lock-toggle-${file.filename}`}
                      onClick={() => onToggleFileLock(file.id, !file.lockedByUser)}
                      title={
                        file.lockedByUser
                          ? 'Locked: LLMs cannot edit this file (click to unlock)'
                          : 'Unlocked: LLMs can edit this file if global edits are enabled (click to lock)'
                      }
                      className={`inline-flex shrink-0 items-center gap-0.5 rounded-[4px] border px-1.5 py-[1px] text-[10px] font-semibold transition-colors ${
                        file.lockedByUser
                          ? 'border-[var(--lc-warn)]/45 bg-[var(--lc-warn)]/12 text-[var(--lc-warn)]'
                          : 'border-[var(--lc-surf-line)] bg-[var(--lc-surf-hover)]/75 text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                      }`}
                    >
                      {file.lockedByUser ? (
                        <>
                          <Lock className="h-2.5 w-2.5" />
                          <span>Locked</span>
                        </>
                      ) : (
                        <>
                          <LockOpen className="h-2.5 w-2.5" />
                          <span>Editable</span>
                        </>
                      )}
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => onPreviewFile(file)}
                        aria-label={`Preview ${file.filename}`}
                        title="View file"
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--lc-surf-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
                      >
                        <Eye className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadContent(file.filename, file.content)}
                        aria-label={`Download ${file.filename}`}
                        title="Download file"
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--lc-surf-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
                      >
                        <Download className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteFile(file.id)}
                        data-testid={`file-delete-${file.filename}`}
                        aria-label={`Delete ${file.filename}`}
                        title="Remove from Files tab"
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--lc-surf-mute)] hover:bg-[var(--lc-danger)]/10 hover:text-[var(--lc-danger)]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-0.5 flex items-center gap-1.5 pl-[20px] text-[10.5px] text-[var(--lc-surf-mute)] tabular-nums">
                    <span className="truncate">
                      {lines}L · {formatWorkspaceFileSize(file.sizeBytes)} ·{' '}
                      {SOURCE_LABELS[file.source]} · {formatRelativeTime(file.updatedAt)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
};
