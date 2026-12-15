import React from 'react';
import { X } from 'lucide-react';
import { formatNumber } from '../../core/privacy';
import { shouldIndexAttachedFile } from '../../core/tier1Tools';
import { countLines, getFileExtensionBadge } from '../../core/tools';
import type { AttachedFileAttachment, AttachedImageAttachment } from '../../core/types';
import { FileTypeIcon } from './FileTypeIcon';

/**
 * Formats long filenames with middle ellipsis so both the leading prefix and trailing
 * suffix/extension remain recognizable inside compact square upload preview tiles.
 */
export function formatUploadPreviewFilename(filename: string, maxChars = 26): string {
  const clean = filename.trim();
  if (clean.length <= maxChars) return clean;
  const dotIdx = clean.lastIndexOf('.');
  const hasExt = dotIdx > 0 && dotIdx < clean.length - 1 && clean.length - dotIdx <= 8;
  const ext = hasExt ? clean.slice(dotIdx) : '';
  const tailLen = Math.min(Math.max(ext.length + 5, 8), Math.floor(maxChars * 0.48));
  const headLen = Math.max(4, maxChars - tailLen - 3);
  return `${clean.slice(0, headLen)}...${clean.slice(clean.length - tailLen)}`;
}

export interface UploadPreviewStripProps {
  files: AttachedFileAttachment[];
  images: AttachedImageAttachment[];
  variant: 'composer' | 'message';
  messageId?: string;
  onRemoveFile?: (filename: string) => void;
  onClearAllFiles?: () => void;
  onRemoveImage?: (imageId: string) => void;
  onPreviewImage?: (image: AttachedImageAttachment) => void;
}

export const UploadPreviewStrip: React.FC<UploadPreviewStripProps> = ({
  files,
  images,
  variant,
  messageId,
  onRemoveFile,
  onClearAllFiles,
  onRemoveImage,
  onPreviewImage,
}) => {
  if (files.length === 0 && images.length === 0) return null;

  const isComposer = variant === 'composer';
  const tileSizeClass = isComposer ? 'h-[94px] w-[118px] rounded-[14px]' : 'h-[86px] w-[114px] rounded-[12px]';
  const imageTileSizeClass = isComposer
    ? 'h-[94px] w-[138px] rounded-[14px]'
    : 'h-[86px] w-[136px] rounded-[12px]';

  return (
    <div className={isComposer ? 'mb-2.5' : 'max-w-full'}>
      <div
        data-testid={
          isComposer
            ? 'composer-upload-previews-rail'
            : `message-upload-previews-rail-${messageId ?? 'msg'}`
        }
        className="lc-upload-rail flex max-w-full items-stretch gap-2.5 overflow-x-auto pb-2"
      >
        {files.length > 0 && (
          <div
            data-testid={isComposer ? 'composer-attached-files-strip' : undefined}
            className="flex shrink-0 items-stretch gap-2.5"
          >
            {files.map((file) => {
              const extBadge = getFileExtensionBadge(file.name, 'TXT');
              const lines = countLines(file.content);
              const isIndexed = isComposer && shouldIndexAttachedFile(file.content);
              const displayName = formatUploadPreviewFilename(file.name);
              const tooltip = `${file.name} (${formatNumber(lines)} lines · ${formatNumber(file.content.length)} chars${
                isIndexed ? ' · Indexed for chunked read' : ''
              })`;

              return (
                <div
                  key={isComposer ? file.name : `${messageId ?? 'm'}-att-${file.name}`}
                  data-testid={isComposer ? `composer-attached-file-${file.name}` : undefined}
                  title={tooltip}
                  className={`group relative flex shrink-0 flex-col justify-between border border-[var(--lc-panel-line)]/85 bg-[var(--lc-panel)] p-2.5 text-[var(--lc-panel-ink)] transition-colors hover:border-[var(--lc-accent)]/45 ${tileSizeClass}`}
                >
                  {/* Top Row: File-Type Symbol + Short Type Label + Optional Remove */}
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <FileTypeIcon filename={file.name} size={15} className="shrink-0" />
                      <span className="truncate font-mono text-[11px] font-semibold tracking-wide text-[var(--lc-panel-ink2)]">
                        {extBadge}
                      </span>
                    </div>

                    {isComposer && onRemoveFile && (
                      <button
                        type="button"
                        data-testid={`remove-attached-file-${file.name}`}
                        onClick={() => onRemoveFile(file.name)}
                        aria-label={`Remove attached file ${file.name}`}
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--lc-panel-mute)] opacity-75 transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-danger)] group-hover:opacity-100 focus-visible:opacity-100"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  {/* Bottom Area: Filename (up to 2 lines) + subtle Indexed indicator when chunked */}
                  <div className="mt-auto pt-1.5">
                    <div className="line-clamp-2 break-all text-[12px] leading-[1.3] font-medium text-[var(--lc-panel-ink)]">
                      {displayName}
                    </div>
                    {isIndexed && (
                      <div
                        data-testid="attached-file-indexed-badge"
                        className="mt-0.5 truncate text-[10px] font-semibold text-[var(--lc-accent)]"
                      >
                        Indexed
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {images.length > 0 && (
          <div
            data-testid={isComposer ? 'composer-image-strip' : undefined}
            className="flex shrink-0 items-stretch gap-2.5"
          >
            {images.map((img) => {
              const sizeLabel =
                img.width && img.height
                  ? `${img.width}×${img.height}`
                  : `${Math.max(1, Math.round(img.sizeBytes / 1024))} KB`;
              const displayName = formatUploadPreviewFilename(img.name, 18);

              return (
                <div
                  key={isComposer ? img.id : `${messageId ?? 'm'}-img-${img.id}`}
                  data-testid={isComposer ? 'composer-attached-image' : undefined}
                  className={`group relative shrink-0 overflow-hidden border border-[var(--lc-panel-line)]/85 bg-[var(--lc-bg)] transition-colors hover:border-[var(--lc-accent)]/60 ${imageTileSizeClass}`}
                >
                  <button
                    type="button"
                    data-testid={isComposer ? undefined : 'message-attached-image'}
                    onClick={() => onPreviewImage?.(img)}
                    title={`${img.name}${img.width && img.height ? ` (${img.width}×${img.height})` : ''} — click to preview`}
                    className="block h-full w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--lc-accent)]"
                  >
                    <img
                      src={img.dataUrl}
                      alt={img.name}
                      className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.03]"
                    />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/82 via-black/42 to-transparent px-2 pt-5 pb-1.5">
                      <div className="truncate text-[11px] leading-tight font-medium text-white">
                        {displayName}
                      </div>
                      <div className="truncate text-[9.5px] leading-tight text-white/80 tabular-nums">
                        {sizeLabel}
                      </div>
                    </div>
                  </button>

                  {isComposer && onRemoveImage && (
                    <button
                      type="button"
                      data-testid={`remove-attached-image-${img.id}`}
                      aria-label={`Remove ${img.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveImage(img.id);
                      }}
                      className="absolute top-1.5 right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white/90 transition-colors hover:bg-black/85 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {isComposer && files.length > 1 && onClearAllFiles && (
        <div className="mt-0.5 flex justify-end">
          <button
            type="button"
            data-testid="clear-all-attached-files"
            onClick={onClearAllFiles}
            className="text-[11px] font-medium text-[var(--lc-panel-mute)] transition-colors hover:text-[var(--lc-danger)]"
          >
            Clear all ({files.length} files)
          </button>
        </div>
      )}
    </div>
  );
};
