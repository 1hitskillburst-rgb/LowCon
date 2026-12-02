import React, { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileText,
  Globe,
  Image,
  Lock,
  LockOpen,
  Table2,
  WrapText,
  X,
} from 'lucide-react';
import { detectArtifactPreviewKind, type ArtifactPreviewKind } from '../../core/artifactPreview';
import { countLines, getFileExtensionBadge } from '../../core/tools';
import type { GeneratedFileArtifact } from '../../core/types';
import { SidebarResizeHandle } from '../layout/SidebarToggleIcons';
import { highlightCodeHtml } from './MarkdownMessage';
import { RichArtifactPreview } from './RichArtifactPreview';

export const FILE_PREVIEW_MIN_WIDTH = 380;
export const FILE_PREVIEW_MAX_WIDTH = 960;
export const FILE_PREVIEW_DEFAULT_WIDTH = 560;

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
}

function renderKindIcon(kind: ArtifactPreviewKind): React.ReactNode {
  switch (kind) {
    case 'markdown':
      return <FileText className="h-4 w-4 shrink-0 text-[var(--lc-accent)]" />;
    case 'csv':
      return <Table2 className="h-4 w-4 shrink-0 text-[var(--lc-accent)]" />;
    case 'svg':
      return <Image className="h-4 w-4 shrink-0 text-[var(--lc-accent)]" />;
    case 'html':
      return <Globe className="h-4 w-4 shrink-0 text-[var(--lc-accent)]" />;
    case 'code':
      return <Code2 className="h-4 w-4 shrink-0 text-[var(--lc-accent)]" />;
  }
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
}) => {
  const [copied, setCopied] = useState(false);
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

  const handleCopy = () => {
    void navigator.clipboard?.writeText(file.content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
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
      style={fullWidth ? undefined : { width: `${width}px` }}
      className={`relative flex h-full min-w-0 shrink-0 flex-col overflow-hidden border-l border-[var(--lc-line)] bg-[var(--lc-code-bg)] text-[var(--lc-code-text)] ${
        fullWidth ? 'w-full' : ''
      }`}
    >
      {/* Top Preview Header — Row 1: Always-visible filename + Close; Row 2: Metadata + Actions */}
      <div className="shrink-0 border-b border-[var(--lc-code-border)] bg-[var(--lc-code-header)] px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {renderKindIcon(previewKind)}
            <span
              data-testid="file-preview-filename"
              title={file.filename}
              className="min-w-0 truncate font-mono text-[13px] font-semibold text-[var(--lc-code-text)]"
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
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--lc-code-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-code-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11.5px] text-[var(--lc-code-mute)] tabular-nums">
            <span className="font-mono font-semibold text-[var(--lc-code-text)]/85">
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

          <div className="flex flex-wrap items-center gap-1.5">
            {activeViewMode === 'code' && (
              <button
                type="button"
                onClick={() => setWordWrap((prev) => !prev)}
                aria-pressed={wordWrap}
                data-testid="file-preview-wrap-toggle"
                title={wordWrap ? 'Disable word wrap (horizontal scroll)' : 'Wrap long lines'}
                className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 text-[11.5px] font-medium transition-colors ${
                  wordWrap
                    ? 'border-[var(--lc-accent)]/45 bg-[var(--lc-accent)]/12 text-[var(--lc-accent)]'
                    : 'border-[var(--lc-code-border)] bg-[var(--lc-code-bg)] text-[var(--lc-code-mute)] hover:text-[var(--lc-code-text)]'
                }`}
              >
                <WrapText className="h-3 w-3" />
                <span>Wrap</span>
              </button>
            )}

            {onToggleWorkspaceLock ? (
              <button
                type="button"
                onClick={onToggleWorkspaceLock}
                data-testid="file-preview-lock-toggle"
                className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 text-[11.5px] font-medium transition-colors ${
                  isLockedInWorkspace
                    ? 'border-[var(--lc-warn)]/45 bg-[var(--lc-warn)]/12 text-[var(--lc-warn)]'
                    : 'border-[var(--lc-code-border)] bg-[var(--lc-code-bg)] text-[var(--lc-code-mute)] hover:text-[var(--lc-code-text)]'
                }`}
                title={
                  isLockedInWorkspace
                    ? 'Locked against LLM edits (click to unlock)'
                    : 'LLMs can edit this file (click to lock)'
                }
              >
                {isLockedInWorkspace ? (
                  <>
                    <Lock className="h-3 w-3" />
                    <span>Locked</span>
                  </>
                ) : (
                  <>
                    <LockOpen className="h-3 w-3" />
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
                  className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 text-[11.5px] font-medium transition-colors ${
                    isInWorkspaceFiles
                      ? 'border-[var(--lc-success)]/40 bg-[var(--lc-success)]/12 text-[var(--lc-success)]'
                      : 'border-[var(--lc-code-border)] bg-[var(--lc-code-bg)] text-[var(--lc-code-text)] hover:bg-[var(--lc-hover)]'
                  }`}
                  title="Store in the persistent Files tab across chats"
                >
                  {isInWorkspaceFiles ? (
                    <>
                      <Check className="h-3 w-3" />
                      <span>In Files</span>
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="h-3 w-3" />
                      <span>Save to Files</span>
                    </>
                  )}
                </button>
              )
            )}

            {isRichFormat && (
              <div
                role="group"
                aria-label="Preview mode"
                data-testid="file-preview-mode-toggle"
                className="inline-flex items-center rounded-[6px] border border-[var(--lc-code-border)] bg-[var(--lc-code-bg)] p-0.5"
              >
                <button
                  type="button"
                  data-testid="file-preview-mode-preview"
                  aria-pressed={activeViewMode === 'preview'}
                  onClick={() => setViewModeOverride({ fileId: file.id, mode: 'preview' })}
                  className={`inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                    activeViewMode === 'preview'
                      ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)]'
                      : 'text-[var(--lc-code-mute)] hover:text-[var(--lc-code-text)]'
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
                  className={`inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                    activeViewMode === 'code'
                      ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)]'
                      : 'text-[var(--lc-code-mute)] hover:text-[var(--lc-code-text)]'
                  }`}
                >
                  <Code2 className="h-3 w-3" />
                  <span>Code</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleCopy}
              data-testid="file-preview-copy"
              className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--lc-code-border)] bg-[var(--lc-code-bg)] px-2 py-1 text-[11.5px] font-medium text-[var(--lc-code-text)] transition-colors hover:bg-[var(--lc-hover)]"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-[var(--lc-success)]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3 text-[var(--lc-code-mute)]" />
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
              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--lc-code-border)] bg-[var(--lc-code-bg)] text-[var(--lc-code-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-code-text)]"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Rich Preview or Line-numbered Syntax-Highlighted Code */}
      {isRichFormat && activeViewMode === 'preview' ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <RichArtifactPreview file={file} kind={previewKind} latexEnabled={latexEnabled} />
        </div>
      ) : wordWrap ? (
        <div
          data-testid="file-preview-code-view"
          className="min-h-0 w-full flex-1 overflow-y-auto overflow-x-hidden py-3 font-mono text-[12.5px] leading-[20px]"
        >
          {codeLines.map((line, idx) => (
            <div key={idx} className="flex items-start">
              <span
                aria-hidden="true"
                className="w-12 shrink-0 select-none border-r border-[var(--lc-code-border)]/70 pr-3 text-right text-[var(--lc-code-mute)] tabular-nums"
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
          className="min-h-0 w-full flex-1 overflow-x-auto overflow-y-auto"
        >
          <div className="flex min-h-full min-w-max items-stretch">
            <div
              aria-hidden="true"
              className="sticky left-0 z-10 select-none border-r border-[var(--lc-code-border)] bg-[var(--lc-code-header)] px-3 py-3 text-right font-mono text-[12.5px] leading-[20px] text-[var(--lc-code-mute)] tabular-nums"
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
