import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Globe,
  Lock,
  LockOpen,
  WrapText,
  X,
} from 'lucide-react';
import { detectArtifactPreviewKind } from '../../core/artifactPreview';
import { copyTextToClipboard } from '../../core/clipboard';
import { countLines, getFileExtensionBadge } from '../../core/tools';
import type { GeneratedFileArtifact } from '../../core/types';
import {
  FILE_PREVIEW_DEFAULT_WIDTH,
  FILE_PREVIEW_MAX_WIDTH,
  FILE_PREVIEW_MIN_WIDTH,
} from '../../core/sidebarLayout';
import { SidebarResizeHandle } from '../layout/SidebarToggleIcons';
import { FileTypeIcon } from './FileTypeIcon';
import { highlightCodeHtml } from './MarkdownMessage';
import { RichArtifactPreview } from './RichArtifactPreview';

export { FILE_PREVIEW_DEFAULT_WIDTH, FILE_PREVIEW_MAX_WIDTH, FILE_PREVIEW_MIN_WIDTH };

interface FilePreviewPanelProps {
  file: GeneratedFileArtifact;
  onClose: () => void;
  isInWorkspaceFiles?: boolean;
  isLockedInWorkspace?: boolean;
  onToggleWorkspaceLock?: () => void;
  onSaveToWorkspaceFiles?: () => void;
  width?: number;
  onResizeWidth?: (width: number) => void;
  fullWidth?: boolean;
  latexEnabled?: boolean;
  onOpenInLocalhostTab?: (file: GeneratedFileArtifact) => void;
}

export const FilePreviewPanel: React.FC<FilePreviewPanelProps> = ({
  file,
  onClose,
  isInWorkspaceFiles = false,
  isLockedInWorkspace = false,
  onToggleWorkspaceLock,
  onSaveToWorkspaceFiles,
  width = FILE_PREVIEW_DEFAULT_WIDTH,
  onResizeWidth,
  fullWidth = false,
  latexEnabled = true,
  onOpenInLocalhostTab,
}) => {
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [wordWrap, setWordWrap] = useState(false);
  const [viewModeOverride, setViewModeOverride] = useState<{
    fileId: string;
    mode: 'preview' | 'code';
  } | null>(null);

  const previewKind = useMemo(
    () => detectArtifactPreviewKind(file.filename, file.language),
    [file.filename, file.language],
  );
  const isRichFormat = previewKind !== 'code';
  const activeViewMode: 'preview' | 'code' = !isRichFormat
    ? 'code'
    : viewModeOverride && viewModeOverride.fileId === file.id
      ? viewModeOverride.mode
      : 'preview';

  const lineCount = useMemo(() => countLines(file.content), [file.content]);
  const extBadge = useMemo(
    () => getFileExtensionBadge(file.filename, file.language),
    [file.filename, file.language],
  );
  const { html } = useMemo(
    () => highlightCodeHtml(file.content, file.language),
    [file.content, file.language],
  );
  const codeLines = useMemo(() => {
    const normalized = file.content.replace(/\r\n/g, '\n');
    return normalized.length === 0 ? [''] : normalized.split('\n');
  }, [file.content]);
  const lineNumbers = useMemo(
    () => Array.from({ length: Math.max(1, lineCount) }, (_, idx) => idx + 1),
    [lineCount],
  );

  useEffect(() => {
    setCopied(false);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [file.id]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const handleCopy = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const ok = await copyTextToClipboard(file.content ?? '');
    if (!ok) return;
    setCopied(true);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => {
      setCopied(false);
      copiedTimerRef.current = null;
    }, 1400);
  };

  const handleDownload = () => {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <aside
      aria-label={`File preview: ${file.filename}`}
      data-testid="file-preview-panel"
      style={fullWidth ? undefined : { width: `${width}px`, maxWidth: '58%' }}
      className={`relative flex h-full min-w-0 shrink-0 flex-col overflow-hidden bg-[var(--lc-panel)] text-[var(--lc-panel-ink)] ${
        fullWidth
          ? 'w-full'
          : 'rounded-[14px] border border-[var(--lc-panel-line)]/80 shadow-xs'
      }`}
    >
      {/* Top Preview Header — Row 1: Filename + Close; Row 2: Metadata + Themed Actions */}
      <div className="shrink-0 border-b border-[var(--lc-panel-line)]/75 bg-[var(--lc-panel)] px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <FileTypeIcon filename={file.filename} language={file.language} size={17} />
            <span
              data-testid="file-preview-filename"
              title={file.filename}
              className="min-w-0 truncate font-mono text-[13px] font-semibold text-[var(--lc-panel-ink)]"
            >
              {file.filename}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            title="Close file preview"
            aria-label="Close file preview"
            data-testid="file-preview-close"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[var(--lc-panel-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-[var(--lc-panel-mute)] tabular-nums">
            <span className="font-mono font-semibold text-[var(--lc-panel-ink2)]">
              {extBadge}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {lineCount} {lineCount === 1 ? 'line' : 'lines'}
            </span>
            {file.isEdited && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  data-testid="file-preview-edited-badge"
                  className="font-semibold text-[var(--lc-accent)]"
                >
                  Edited
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {activeViewMode === 'code' && (
              <button
                type="button"
                onClick={() => setWordWrap((prev) => !prev)}
                aria-pressed={wordWrap}
                data-testid="file-preview-wrap-toggle"
                title={wordWrap ? 'Disable word wrap (horizontal scroll)' : 'Wrap long lines'}
                className={`inline-flex items-center gap-1 rounded-[7px] px-2 py-1 text-[11.5px] font-medium transition-colors ${
                  wordWrap
                    ? 'bg-[var(--lc-accent)]/14 text-[var(--lc-accent)]'
                    : 'text-[var(--lc-panel-ink2)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]'
                }`}
              >
                <WrapText className="h-3.5 w-3.5" />
                <span>Wrap</span>
              </button>
            )}

            {onToggleWorkspaceLock ? (
              <button
                type="button"
                onClick={onToggleWorkspaceLock}
                data-testid="file-preview-lock-toggle"
                className={`inline-flex items-center gap-1 rounded-[7px] px-2 py-1 text-[11.5px] font-medium transition-colors ${
                  isLockedInWorkspace
                    ? 'bg-[var(--lc-warn)]/14 text-[var(--lc-warn)]'
                    : 'text-[var(--lc-panel-ink2)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]'
                }`}
                title={
                  isLockedInWorkspace
                    ? 'Locked against LLM edits (click to unlock)'
                    : 'LLMs can edit this file (click to lock)'
                }
              >
                {isLockedInWorkspace ? (
                  <>
                    <Lock className="h-3.5 w-3.5" />
                    <span>Locked</span>
                  </>
                ) : (
                  <>
                    <LockOpen className="h-3.5 w-3.5" />
                    <span>Editable</span>
                  </>
                )}
              </button>
            ) : (
              onSaveToWorkspaceFiles && (
                <button
                  type="button"
                  onClick={onSaveToWorkspaceFiles}
                  data-testid="file-preview-save-workspace"
                  className={`inline-flex items-center gap-1 rounded-[7px] px-2 py-1 text-[11.5px] font-medium transition-colors ${
                    isInWorkspaceFiles
                      ? 'bg-[var(--lc-success)]/14 text-[var(--lc-success)]'
                      : 'text-[var(--lc-panel-ink2)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]'
                  }`}
                  title="Store in the persistent Files tab across chats"
                >
                  {isInWorkspaceFiles ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>In Files</span>
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      <span>Save to Files</span>
                    </>
                  )}
                </button>
              )
            )}

            {previewKind === 'html' && onOpenInLocalhostTab && (
              <button
                type="button"
                data-testid="file-preview-open-localhost"
                onClick={() => onOpenInLocalhostTab(file)}
                title="Open on localhost in right sidebar mini-tab"
                className="inline-flex items-center gap-1 rounded-[7px] px-2 py-1 text-[11.5px] font-medium text-[var(--lc-accent)] transition-colors hover:bg-[var(--lc-accent)]/12"
              >
                <Globe className="h-3.5 w-3.5" />
                <span>Localhost</span>
              </button>
            )}

            {isRichFormat && (
              <div
                role="group"
                aria-label="Preview mode"
                data-testid="file-preview-mode-toggle"
                className="inline-flex items-center rounded-[8px] border border-[var(--lc-panel-line)]/70 bg-[var(--lc-bg)]/55 p-0.5"
              >
                <button
                  type="button"
                  data-testid="file-preview-mode-preview"
                  aria-pressed={activeViewMode === 'preview'}
                  onClick={() => setViewModeOverride({ fileId: file.id, mode: 'preview' })}
                  className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                    activeViewMode === 'preview'
                      ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)]'
                      : 'text-[var(--lc-panel-mute)] hover:text-[var(--lc-panel-ink)]'
                  }`}
                >
                  <Eye className="h-3 w-3" />
                  <span>Preview</span>
                </button>
                <button
                  type="button"
                  data-testid="file-preview-mode-code"
                  aria-pressed={activeViewMode === 'code'}
                  onClick={() => setViewModeOverride({ fileId: file.id, mode: 'code' })}
                  className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                    activeViewMode === 'code'
                      ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)]'
                      : 'text-[var(--lc-panel-mute)] hover:text-[var(--lc-panel-ink)]'
                  }`}
                >
                  <Code2 className="h-3 w-3" />
                  <span>Code</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={(e) => void handleCopy(e)}
              title={`Copy ${file.filename}`}
              aria-label={`Copy ${file.filename}`}
              data-testid="file-preview-copy"
              className="inline-flex items-center gap-1 rounded-[7px] px-2 py-1 text-[11.5px] font-medium text-[var(--lc-panel-ink2)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[var(--lc-success)]" />
                  <span className="text-[var(--lc-success)]">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownload}
              title={`Download ${file.filename}`}
              aria-label={`Download ${file.filename}`}
              data-testid="file-preview-download"
              className="inline-flex h-7 w-7 items-center justify-center rounded-[7px] text-[var(--lc-panel-ink2)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Rich Preview or Line-numbered Syntax-Highlighted Code */}
      {isRichFormat && activeViewMode === 'preview' ? (
        <div className="min-h-0 flex-1 overflow-hidden bg-[var(--lc-bg)]/45">
          <RichArtifactPreview file={file} kind={previewKind} latexEnabled={latexEnabled} />
        </div>
      ) : wordWrap ? (
        <div
          data-testid="file-preview-code-view"
          className="min-h-0 w-full flex-1 overflow-y-auto overflow-x-hidden bg-[var(--lc-bg)]/50 py-3 font-mono text-[12.5px] leading-[20px] text-[var(--lc-code-text)]"
        >
          {codeLines.map((line, idx) => (
            <div key={idx} className="flex items-start">
              <span
                aria-hidden="true"
                className="w-12 shrink-0 select-none border-r border-[var(--lc-panel-line)]/55 pr-3 text-right text-[var(--lc-panel-mute)] tabular-nums"
              >
                {idx + 1}
              </span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere] pr-4 pl-3.5">
                {line || ' '}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div
          data-testid="file-preview-code-view"
          className="min-h-0 w-full flex-1 overflow-x-auto overflow-y-auto bg-[var(--lc-bg)]/50 text-[var(--lc-code-text)]"
        >
          <div className="flex min-h-full min-w-max items-stretch">
            <div
              aria-hidden="true"
              className="sticky left-0 z-10 select-none border-r border-[var(--lc-panel-line)]/55 bg-[var(--lc-panel)] px-3 py-3 text-right font-mono text-[12.5px] leading-[20px] text-[var(--lc-panel-mute)] tabular-nums"
            >
              {lineNumbers.map((num) => (
                <div key={num}>{num}</div>
              ))}
            </div>
            <pre className="py-3 pr-6 pl-4 font-mono text-[12.5px] leading-[20px]">
              <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
            </pre>
          </div>
        </div>
      )}

      {!fullWidth && onResizeWidth && (
        <SidebarResizeHandle
          side="right"
          width={width}
          minWidth={FILE_PREVIEW_MIN_WIDTH}
          maxWidth={FILE_PREVIEW_MAX_WIDTH}
          defaultWidth={FILE_PREVIEW_DEFAULT_WIDTH}
          onResize={onResizeWidth}
        />
      )}
    </aside>
  );
};
