import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDownAZ,
  ArrowUpDown,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileText,
  FolderOutput,
  Image as ImageIcon,
  Lock,
  Pencil,
  RefreshCw,
  RotateCw,
  Search,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { copyTextToClipboard } from '../../core/clipboard';
import { formatRelativeTime } from '../../core/privacy';
import {
  filterAndSortWorkspaceFiles,
  formatWorkspaceFileSize,
  getWorkspaceFileExtension,
  type SortDirection,
  type WorkspaceFileSortField,
} from '../../core/workspaceFiles';
import type { GeneratedImageArtifact, WorkspaceFile } from '../../core/types';
import { LeftSidebarToggleButton } from '../layout/SidebarToggleIcons';
import { FileTypeIcon } from '../chat/FileTypeIcon';

export type LibrarySubTab = 'images' | 'files';
export type ImageSortField = 'newest' | 'oldest' | 'size' | 'model';

interface LibraryViewProps {
  images: GeneratedImageArtifact[];
  workspaceFiles: WorkspaceFile[];
  initialTab?: LibrarySubTab;
  projectRootDir?: string;
  isGeneratingImage?: boolean;
  onRefreshImages?: () => void;
  onDeleteImage: (imageId: string) => void | Promise<void>;
  onRegenerateImage?: (image: GeneratedImageArtifact, newSeed?: boolean) => void | Promise<void>;
  onEditImageInChat?: (image: GeneratedImageArtifact) => void;
  onSaveImageToProject?: (image: GeneratedImageArtifact) => Promise<{ ok: boolean; relativePath?: string; error?: string }>;
  onOpenImageModelSettings?: () => void;
  onUploadWorkspaceFiles?: (items: Array<{ filename: string; content: string }>) => void;
  onPreviewWorkspaceFile?: (file: WorkspaceFile) => void;
  onToggleWorkspaceFileLock?: (fileId: string, locked: boolean) => void;
  onDeleteWorkspaceFile?: (fileId: string) => void;
  leftSidebarOpen?: boolean;
  onToggleLeftSidebar?: () => void;
  hideTopHeader?: boolean;
}

const IMAGE_SORT_OPTIONS: Array<{ value: ImageSortField; label: string }> = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'size', label: 'File size' },
  { value: 'model', label: 'Model' },
];

const FILE_SORT_OPTIONS: Array<{ value: WorkspaceFileSortField; label: string }> = [
  { value: 'type', label: 'Type' },
  { value: 'updatedAt', label: 'Updated' },
  { value: 'createdAt', label: 'Created' },
  { value: 'name', label: 'Name' },
  { value: 'size', label: 'Size' },
];

const SECONDARY_BTN_CLASS =
  'inline-flex h-[32px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-2.5 text-[12px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:opacity-50';

const SELECT_CLASS =
  'h-[32px] cursor-pointer appearance-none rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] py-0 pr-7 pl-2.5 text-[12px] font-medium leading-[30px] text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] focus:border-[var(--lc-accent)] focus:outline-none';

function triggerDownloadUrl(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function triggerDownloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  triggerDownloadUrl(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatDurationSec(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '';
  return `${Math.round(ms / 1000)}s`;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  images,
  workspaceFiles,
  initialTab = 'images',
  projectRootDir = '',
  isGeneratingImage = false,
  onRefreshImages,
  onDeleteImage,
  onRegenerateImage,
  onEditImageInChat,
  onSaveImageToProject,
  onOpenImageModelSettings,
  onUploadWorkspaceFiles,
  onPreviewWorkspaceFile,
  onToggleWorkspaceFileLock,
  onDeleteWorkspaceFile,
  leftSidebarOpen = true,
  onToggleLeftSidebar,
  hideTopHeader = false,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<LibrarySubTab>(initialTab);
  const [imageQuery, setImageQuery] = useState('');
  const [imageSort, setImageSort] = useState<ImageSortField>('newest');
  const [selectedImage, setSelectedImage] = useState<GeneratedImageArtifact | null>(null);
  const [copiedPromptId, setCopiedPromptId] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [fileQuery, setFileQuery] = useState('');
  const [fileSortBy, setFileSortBy] = useState<WorkspaceFileSortField>('type');
  const [fileSortDir, setFileSortDir] = useState<SortDirection>('asc');
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  // Strictly separate images from workspace files
  const filteredImages = useMemo(() => {
    const q = imageQuery.trim().toLowerCase();
    const list = q
      ? images.filter(
          (img) =>
            img.prompt.toLowerCase().includes(q) ||
            (img.modelName ?? '').toLowerCase().includes(q) ||
            img.filename.toLowerCase().includes(q),
        )
      : [...images];
    list.sort((a, b) => {
      if (imageSort === 'oldest') return a.createdAt - b.createdAt;
      if (imageSort === 'size') return b.sizeBytes - a.sizeBytes;
      if (imageSort === 'model') return (a.modelName ?? '').localeCompare(b.modelName ?? '');
      return b.createdAt - a.createdAt;
    });
    return list;
  }, [images, imageQuery, imageSort]);

  const filteredFiles = useMemo(
    () => filterAndSortWorkspaceFiles(workspaceFiles, fileQuery, fileSortBy, fileSortDir),
    [workspaceFiles, fileQuery, fileSortBy, fileSortDir],
  );

  const handleCopyPrompt = async (img: GeneratedImageArtifact) => {
    const ok = await copyTextToClipboard(img.prompt);
    if (ok) {
      setCopiedPromptId(img.id);
      setTimeout(() => setCopiedPromptId((curr) => (curr === img.id ? null : curr)), 1600);
    }
  };

  const handleSaveToProject = async (img: GeneratedImageArtifact) => {
    if (!onSaveImageToProject) return;
    setSaveNotice(null);
    const res = await onSaveImageToProject(img);
    if (res.ok) {
      setSaveNotice({ kind: 'ok', text: `Saved to ${res.relativePath || img.filename}` });
    } else {
      setSaveNotice({ kind: 'err', text: res.error || 'Could not save to project folder.' });
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!list.length || !onUploadWorkspaceFiles) return;
    const items: Array<{ filename: string; content: string }> = [];
    for (const file of list) {
      const content = await file.text().catch(() => '');
      if (content !== undefined) {
        items.push({ filename: file.name, content });
      }
    }
    if (items.length > 0) {
      onUploadWorkspaceFiles(items);
    }
  };

  return (
    <div
      data-testid="library-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--lc-bg)] text-[var(--lc-ink)]"
    >
      {!hideTopHeader && (
        <header className="flex shrink-0 items-center justify-between border-b border-[var(--lc-line-soft)] px-6 py-3">
          <div className="flex items-center text-[13px] whitespace-nowrap">
            <span className="mr-1 text-[var(--lc-mute)]">Workspace /</span>
            <span className="font-semibold text-[var(--lc-ink)]">Library</span>
          </div>
          {onToggleLeftSidebar && (
            <LeftSidebarToggleButton open={leftSidebarOpen} onToggle={onToggleLeftSidebar} />
          )}
        </header>
      )}

      {/* Page Header + Clean Underline Tabs matching ModelsView */}
      <div className="shrink-0 px-6 pt-6 md:px-10">
        <div className="mx-auto max-w-[960px]">
          <div className="pb-4">
            <h1 className="text-[20px] font-semibold tracking-tight text-[var(--lc-ink)]">
              Library
            </h1>
            <p className="mt-1 text-[13px] text-[var(--lc-mute)]">
              Generated images and saved workspace files, kept in separate collections.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Library sections"
            className="flex items-center gap-6 border-b border-[var(--lc-line)]"
          >
            <button
              type="button"
              role="tab"
              data-testid="library-tab-images"
              aria-selected={activeSubTab === 'images'}
              onClick={() => setActiveSubTab('images')}
              className={`relative inline-flex items-center gap-2 whitespace-nowrap pb-2.5 text-[13px] font-medium transition-colors ${
                activeSubTab === 'images'
                  ? 'text-[var(--lc-ink)]'
                  : 'text-[var(--lc-mute)] hover:text-[var(--lc-ink2)]'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Images</span>
              <span className="text-[11.5px] text-[var(--lc-mute)] tabular-nums">
                {images.length}
              </span>
              {activeSubTab === 'images' && (
                <span
                  aria-hidden="true"
                  className="absolute right-0 bottom-[-1px] left-0 h-[2px] rounded-full bg-[var(--lc-accent)]"
                />
              )}
            </button>

            <button
              type="button"
              role="tab"
              data-testid="library-tab-files"
              aria-selected={activeSubTab === 'files'}
              onClick={() => setActiveSubTab('files')}
              className={`relative inline-flex items-center gap-2 whitespace-nowrap pb-2.5 text-[13px] font-medium transition-colors ${
                activeSubTab === 'files'
                  ? 'text-[var(--lc-ink)]'
                  : 'text-[var(--lc-mute)] hover:text-[var(--lc-ink2)]'
              }`}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Files</span>
              <span className="text-[11.5px] text-[var(--lc-mute)] tabular-nums">
                {workspaceFiles.length}
              </span>
              {activeSubTab === 'files' && (
                <span
                  aria-hidden="true"
                  className="absolute right-0 bottom-[-1px] left-0 h-[2px] rounded-full bg-[var(--lc-accent)]"
                />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 md:px-10">
        <div className="mx-auto max-w-[960px] pb-12">
          {activeSubTab === 'images' ? (
            <section data-testid="library-images-panel" aria-label="Saved generated images">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative min-w-[200px] max-w-[360px] flex-1">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--lc-mute)]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    data-testid="library-images-search"
                    value={imageQuery}
                    onChange={(e) => setImageQuery(e.target.value)}
                    placeholder="Search prompts or models..."
                    className="h-[32px] w-full rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] pr-3 pl-8 text-[12.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--lc-mute)]">
                    <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="relative inline-flex items-center">
                      <select
                        aria-label="Sort images"
                        value={imageSort}
                        onChange={(e) => setImageSort(e.target.value as ImageSortField)}
                        className={SELECT_CLASS}
                      >
                        {IMAGE_SORT_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[var(--lc-mute)]"
                        aria-hidden="true"
                      />
                    </span>
                  </label>
                  {onRefreshImages && (
                    <button
                      type="button"
                      onClick={onRefreshImages}
                      className={SECONDARY_BTN_CLASS}
                      title="Refresh image library"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Refresh</span>
                    </button>
                  )}
                </div>
              </div>

              {filteredImages.length === 0 ? (
                <div
                  data-testid="library-images-empty"
                  className="flex flex-col items-center justify-center px-6 py-20 text-center"
                >
                  <ImageIcon className="h-7 w-7 text-[var(--lc-mute)]/55" aria-hidden="true" />
                  <h2 className="mt-3 text-[14.5px] font-semibold text-[var(--lc-ink)]">
                    {images.length === 0 ? 'No generated images yet' : 'No matching images'}
                  </h2>
                  <p className="mt-1 max-w-[380px] text-[12.5px] leading-relaxed text-[var(--lc-mute)]">
                    {images.length === 0
                      ? 'Enable a local image model in Servers › Image Models, then ask any chat or agent to generate an image. Every image saves here automatically on disk.'
                      : 'Try clearing your search query.'}
                  </p>
                  {images.length === 0 && onOpenImageModelSettings && (
                    <button
                      type="button"
                      onClick={onOpenImageModelSettings}
                      className="mt-4 inline-flex h-[34px] items-center gap-1.5 rounded-[8px] bg-[var(--lc-accent)] px-3.5 text-[12.5px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Set up Image Models</span>
                    </button>
                  )}
                </div>
              ) : (
                <div
                  data-testid="library-images-grid"
                  className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4"
                >
                  {filteredImages.map((img) => (
                    <article
                      key={img.id}
                      data-testid={`library-image-card-${img.id}`}
                      className="group space-y-2"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSaveNotice(null);
                          setSelectedImage(img);
                        }}
                        className="block aspect-square w-full overflow-hidden rounded-[10px] border border-[var(--lc-line-soft)] bg-[var(--lc-surface)] transition-colors group-hover:border-[var(--lc-accent)]/50"
                      >
                        <img
                          src={img.url}
                          alt={img.prompt}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                        />
                      </button>

                      <div className="space-y-1">
                        <p className="line-clamp-1 text-[12px] text-[var(--lc-ink)]">
                          {img.prompt}
                        </p>
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate text-[11px] text-[var(--lc-mute)] tabular-nums">
                            {img.width}×{img.height} · {img.steps} steps
                            {img.generationMs ? ` · ${formatDurationSec(img.generationMs)}` : ''}
                          </span>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              aria-label="Copy prompt"
                              title="Copy prompt"
                              onClick={() => void handleCopyPrompt(img)}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--lc-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                            >
                              {copiedPromptId === img.id ? (
                                <Check className="h-3 w-3 text-[var(--lc-success)]" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              aria-label="Download image"
                              title="Download PNG"
                              onClick={() => triggerDownloadUrl(img.url, img.filename)}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--lc-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                            >
                              <Download className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              aria-label="Delete image"
                              title="Delete image"
                              onClick={() => void onDeleteImage(img.id)}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--lc-mute)] hover:bg-[var(--lc-danger)]/10 hover:text-[var(--lc-danger)]"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          ) : (
            <section data-testid="library-files-panel" aria-label="Saved workspace files">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative min-w-[200px] max-w-[360px] flex-1">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--lc-mute)]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    data-testid="library-files-search"
                    value={fileQuery}
                    onChange={(e) => setFileQuery(e.target.value)}
                    placeholder="Search filenames or types..."
                    className="h-[32px] w-full rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] pr-3 pl-8 text-[12.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--lc-mute)]">
                    <ArrowDownAZ className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="relative inline-flex items-center">
                      <select
                        aria-label="Sort files by"
                        data-testid="library-files-sort"
                        value={fileSortBy}
                        onChange={(e) => setFileSortBy(e.target.value as WorkspaceFileSortField)}
                        className={SELECT_CLASS}
                      >
                        {FILE_SORT_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            Sort: {opt.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[var(--lc-mute)]"
                        aria-hidden="true"
                      />
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setFileSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                    className={SECONDARY_BTN_CLASS}
                    title={`Direction: ${fileSortDir === 'asc' ? 'Ascending' : 'Descending'}`}
                  >
                    <ArrowUpDown className="h-3.5 w-3.5" />
                    <span>{fileSortDir === 'asc' ? 'Asc' : 'Desc'}</span>
                  </button>
                  {onUploadWorkspaceFiles && (
                    <>
                      <input
                        ref={uploadInputRef}
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => void handleFilesSelected(e)}
                      />
                      <button
                        type="button"
                        onClick={() => uploadInputRef.current?.click()}
                        className={SECONDARY_BTN_CLASS}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>Upload</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {filteredFiles.length === 0 ? (
                <div
                  data-testid="library-files-empty"
                  className="flex flex-col items-center justify-center px-6 py-20 text-center"
                >
                  <FileText className="h-7 w-7 text-[var(--lc-mute)]/55" aria-hidden="true" />
                  <h2 className="mt-3 text-[14.5px] font-semibold text-[var(--lc-ink)]">
                    {workspaceFiles.length === 0 ? 'No saved files yet' : 'No matching files'}
                  </h2>
                  <p className="mt-1 max-w-[380px] text-[12.5px] leading-relaxed text-[var(--lc-mute)]">
                    {workspaceFiles.length === 0
                      ? 'Save documents, notes, or code files here to share them across conversations. Generated images stay separate in the Images tab.'
                      : 'Try clearing your search query.'}
                  </p>
                </div>
              ) : (
                <div
                  data-testid="library-files-grid"
                  className="divide-y divide-[var(--lc-line-soft)] border-t border-[var(--lc-line-soft)]"
                >
                  {filteredFiles.map((file) => {
                    const ext = (getWorkspaceFileExtension(file) || 'txt').toUpperCase();
                    return (
                      <article
                        key={file.id}
                        data-testid={`library-file-card-${file.id}`}
                        className="flex items-center justify-between gap-4 py-3 transition-colors hover:bg-[var(--lc-hover)]/25"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] bg-[var(--lc-panel)]/70">
                            <FileTypeIcon
                              filename={file.filename}
                              extension={ext.toLowerCase()}
                              language={file.language}
                              size={18}
                            />
                          </span>
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => onPreviewWorkspaceFile?.(file)}
                              className="block max-w-full truncate text-left text-[13px] font-medium text-[var(--lc-ink)] hover:text-[var(--lc-accent)]"
                              title={file.filename}
                            >
                              {file.filename}
                            </button>
                            <div className="mt-0.5 text-[11.5px] text-[var(--lc-mute)] tabular-nums">
                              {ext} · {formatWorkspaceFileSize(file.sizeBytes)} · {formatRelativeTime(file.updatedAt)}
                              {file.lockedByUser ? ' · Locked' : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          {onToggleWorkspaceFileLock && (
                            <button
                              type="button"
                              aria-label={file.lockedByUser ? 'Unlock file' : 'Lock file'}
                              title={file.lockedByUser ? 'Unlock file' : 'Lock file'}
                              onClick={() => onToggleWorkspaceFileLock(file.id, !file.lockedByUser)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                            >
                              {file.lockedByUser ? (
                                <Unlock className="h-3.5 w-3.5" />
                              ) : (
                                <Lock className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label="Download file"
                            title="Download file"
                            onClick={() => triggerDownloadText(file.filename, file.content)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          {onDeleteWorkspaceFile && (
                            <button
                              type="button"
                              aria-label="Delete file"
                              title="Delete file"
                              onClick={() => onDeleteWorkspaceFile(file.id)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] hover:bg-[var(--lc-danger)]/10 hover:text-[var(--lc-danger)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {/* Image Detail Lightbox Modal */}
      {selectedImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Image details"
          data-testid="library-image-modal"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSelectedImage(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
        >
          <div className="flex max-h-[92vh] w-full max-w-[980px] flex-col overflow-hidden rounded-[14px] border border-[var(--lc-line)] bg-[var(--lc-bg)] shadow-2xl md:flex-row">
            <div className="flex min-h-[260px] flex-1 items-center justify-center bg-black/80 p-3">
              <img
                src={selectedImage.url}
                alt={selectedImage.prompt}
                className="max-h-[78vh] w-auto rounded-[8px] object-contain"
              />
            </div>
            <div className="flex w-full shrink-0 flex-col border-t border-[var(--lc-line)] p-4 md:w-[320px] md:border-t-0 md:border-l">
              <div className="flex items-center justify-between gap-2 pb-3">
                <h2 className="text-[14px] font-semibold text-[var(--lc-ink)]">Generated Image</h2>
                <button
                  type="button"
                  onClick={() => setSelectedImage(null)}
                  aria-label="Close preview"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--lc-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 text-[12px]">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--lc-mute)]">
                    Prompt
                  </div>
                  <p className="mt-1 whitespace-pre-wrap rounded-[8px] border border-[var(--lc-line-soft)] bg-[var(--lc-surface)] p-2.5 text-[12px] leading-relaxed text-[var(--lc-surf-ink)]">
                    {selectedImage.prompt}
                  </p>
                </div>

                {selectedImage.negativePrompt && (
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--lc-mute)]">
                      Negative prompt
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-[11.5px] text-[var(--lc-ink2)]">
                      {selectedImage.negativePrompt}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 rounded-[8px] border border-[var(--lc-line-soft)] bg-[var(--lc-surface)] p-2.5 tabular-nums">
                  <div>
                    <span className="block text-[10.5px] text-[var(--lc-mute)]">Size</span>
                    <span className="font-medium text-[var(--lc-surf-ink)]">
                      {selectedImage.width}×{selectedImage.height}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10.5px] text-[var(--lc-mute)]">Steps / CFG</span>
                    <span className="font-medium text-[var(--lc-surf-ink)]">
                      {selectedImage.steps} / {selectedImage.cfgScale}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10.5px] text-[var(--lc-mute)]">Seed</span>
                    <span className="font-medium text-[var(--lc-surf-ink)]">{selectedImage.seed}</span>
                  </div>
                  <div>
                    <span className="block text-[10.5px] text-[var(--lc-mute)]">File size</span>
                    <span className="font-medium text-[var(--lc-surf-ink)]">
                      {formatWorkspaceFileSize(selectedImage.sizeBytes)}
                    </span>
                  </div>
                </div>

                {selectedImage.modelName && (
                  <div className="text-[11.5px] text-[var(--lc-mute)]">
                    Model: <span className="font-medium text-[var(--lc-ink2)]">{selectedImage.modelName}</span>
                    {selectedImage.isEdit ? ' · Edited' : ''}
                  </div>
                )}

                {saveNotice && (
                  <div
                    className={`rounded-[7px] px-2.5 py-1.5 text-[11.5px] ${
                      saveNotice.kind === 'ok'
                        ? 'bg-[var(--lc-success)]/12 text-[var(--lc-success)]'
                        : 'bg-[var(--lc-danger)]/12 text-[var(--lc-danger)]'
                    }`}
                  >
                    {saveNotice.text}
                  </div>
                )}
              </div>

              <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--lc-line-soft)] pt-3">
                <button
                  type="button"
                  onClick={() => void handleCopyPrompt(selectedImage)}
                  className={SECONDARY_BTN_CLASS}
                >
                  {copiedPromptId === selectedImage.id ? (
                    <Check className="h-3.5 w-3.5 text-[var(--lc-success)]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedPromptId === selectedImage.id ? 'Copied' : 'Copy prompt'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => triggerDownloadUrl(selectedImage.url, selectedImage.filename)}
                  className={SECONDARY_BTN_CLASS}
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>PNG</span>
                </button>
                {onEditImageInChat && (
                  <button
                    type="button"
                    data-testid="library-edit-image-btn"
                    onClick={() => {
                      const img = selectedImage;
                      setSelectedImage(null);
                      onEditImageInChat(img);
                    }}
                    className={SECONDARY_BTN_CLASS}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Edit in chat</span>
                  </button>
                )}
                {onRegenerateImage && (
                  <button
                    type="button"
                    disabled={isGeneratingImage}
                    onClick={() => void onRegenerateImage(selectedImage, true)}
                    className={SECONDARY_BTN_CLASS}
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    <span>New seed</span>
                  </button>
                )}
                {projectRootDir && onSaveImageToProject && (
                  <button
                    type="button"
                    onClick={() => void handleSaveToProject(selectedImage)}
                    className={SECONDARY_BTN_CLASS}
                  >
                    <FolderOutput className="h-3.5 w-3.5" />
                    <span>Save to folder</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const id = selectedImage.id;
                    setSelectedImage(null);
                    void onDeleteImage(id);
                  }}
                  className={`${SECONDARY_BTN_CLASS} text-[var(--lc-danger)] hover:text-[var(--lc-danger)]`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
