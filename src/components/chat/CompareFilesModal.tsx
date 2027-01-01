import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Check, Copy, GitCompareArrows, Paperclip, Upload, X } from 'lucide-react';
import { SelectField } from '../ui/SelectField';
import { copyTextToClipboard } from '../../core/clipboard';
import { CHAT_COMPOSER_UPLOAD_ACCEPT, extractUploadedFileContent } from '../../core/fileExtractor';
import { computeUnifiedFileDiff } from '../../core/offlineDataTools';
import type { AttachedFileAttachment } from '../../core/types';

export interface CompareFileCandidate {
  id: string;
  name: string;
  sourceLabel: string;
  content: string;
}

export interface CompareFilesModalProps {
  open: boolean;
  candidates: CompareFileCandidate[];
  onClose: () => void;
  onAttachDiff: (diffAttachment: AttachedFileAttachment) => void;
}

function sanitizeDiffBasename(name: string): string {
  const base = name.split(/[\\/]/).pop() || name;
  return base.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 28) || 'file';
}

export const CompareFilesModal: React.FC<CompareFilesModalProps> = ({
  open,
  candidates,
  onClose,
  onAttachDiff,
}) => {
  const titleId = useId();
  const selectAId = useId();
  const selectBId = useId();
  const uploadARef = useRef<HTMLInputElement | null>(null);
  const uploadBRef = useRef<HTMLInputElement | null>(null);

  const [extraUploads, setExtraUploads] = useState<CompareFileCandidate[]>([]);
  const [selectedAId, setSelectedAId] = useState<string>('');
  const [selectedBId, setSelectedBId] = useState<string>('');
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const allCandidates = useMemo(() => {
    const map = new Map<string, CompareFileCandidate>();
    for (const c of candidates) map.set(c.id, c);
    for (const u of extraUploads) map.set(u.id, u);
    return Array.from(map.values());
  }, [candidates, extraUploads]);

  useEffect(() => {
    if (!open) return;
    setUploadError(null);
    setCopied(false);
    setSelectedAId((prev) =>
      prev && allCandidates.some((c) => c.id === prev) ? prev : allCandidates[0]?.id ?? '',
    );
    setSelectedBId((prev) =>
      prev && allCandidates.some((c) => c.id === prev)
        ? prev
        : allCandidates[1]?.id ?? allCandidates[0]?.id ?? '',
    );
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, allCandidates, onClose]);

  const fileA = useMemo(
    () => allCandidates.find((c) => c.id === selectedAId) ?? null,
    [allCandidates, selectedAId],
  );
  const fileB = useMemo(
    () => allCandidates.find((c) => c.id === selectedBId) ?? null,
    [allCandidates, selectedBId],
  );

  const diffResult = useMemo(() => {
    if (!fileA || !fileB) return null;
    return computeUnifiedFileDiff(fileA.name, fileA.content, fileB.name, fileB.content, {
      contextLines: 3,
      ignoreWhitespace,
      maxOutputLines: 300,
    });
  }, [fileA, fileB, ignoreWhitespace]);

  if (!open) return null;

  const handleUploadSide = async (side: 'a' | 'b', fileList: FileList | null) => {
    setUploadError(null);
    const file = fileList?.[0];
    if (!file) return;
    const extracted = await extractUploadedFileContent(file);
    if (!extracted.ok) {
      setUploadError(extracted.error);
      return;
    }
    const id = `compare_upload_${side}_${Date.now()}_${extracted.filename}`;
    const candidate: CompareFileCandidate = {
      id,
      name: extracted.filename,
      sourceLabel: 'Uploaded',
      content: extracted.content,
    };
    setExtraUploads((prev) => [...prev, candidate]);
    if (side === 'a') {
      setSelectedAId(id);
    } else {
      setSelectedBId(id);
    }
  };

  const handleSwap = () => {
    setSelectedAId(selectedBId);
    setSelectedBId(selectedAId);
  };

  const handleCopyDiff = async () => {
    if (!diffResult) return;
    const text = diffResult.identical ? diffResult.summary : diffResult.unifiedDiff;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleAttachDiff = () => {
    if (!diffResult || !fileA || !fileB) return;
    const diffName = `diff-${sanitizeDiffBasename(fileA.name)}-vs-${sanitizeDiffBasename(fileB.name)}.diff`;
    const body = diffResult.identical
      ? `# ${diffResult.summary}\n`
      : `# ${diffResult.summary}\n\n${diffResult.unifiedDiff}\n`;
    onAttachDiff({ name: diffName, content: body });
    onClose();
  };

  const diffLines = diffResult && !diffResult.identical ? diffResult.unifiedDiff.split('\n') : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="compare-files-modal"
        className="flex max-h-[85vh] w-full max-w-[740px] flex-col rounded-[16px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--lc-surf-line)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-panel)] text-[var(--lc-accent)]">
              <GitCompareArrows className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 id={titleId} className="text-[15px] font-semibold leading-tight">
                Compare two files
              </h2>
              <p className="mt-0.5 text-[12px] text-[var(--lc-surf-mute)]">
                Generate a deterministic unified diff offline and attach only the changed lines.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close compare files dialog"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* File pickers */}
        <div className="grid grid-cols-1 gap-3 border-b border-[var(--lc-surf-line)] px-5 py-3.5 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
          <div className="min-w-0">
            <div className="mb-1 flex items-center justify-between gap-2">
              <label htmlFor={selectAId} className="text-[11.5px] font-medium text-[var(--lc-surf-ink2)]">
                Original (A)
              </label>
              <button
                type="button"
                onClick={() => uploadARef.current?.click()}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--lc-accent)] hover:underline"
              >
                <Upload className="h-3 w-3" />
                Load file
              </button>
              <input
                ref={uploadARef}
                type="file"
                accept={CHAT_COMPOSER_UPLOAD_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  void handleUploadSide('a', e.target.files);
                  e.target.value = '';
                }}
              />
            </div>
            <SelectField
              id={selectAId}
              data-testid="compare-select-a"
              value={selectedAId}
              onChange={(e) => setSelectedAId(e.target.value)}
              containerClassName="w-full"
              className="h-[34px] w-full rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)] pl-2.5 text-[12.5px] leading-[32px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
            >
              {allCandidates.length === 0 ? (
                <option value="">No files loaded yet</option>
              ) : (
                allCandidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.sourceLabel})
                  </option>
                ))
              )}
            </SelectField>
          </div>

          <button
            type="button"
            onClick={handleSwap}
            disabled={!fileA || !fileB}
            title="Swap Original and Revised"
            aria-label="Swap files"
            className="inline-flex h-9 w-9 items-center justify-center self-center rounded-[9px] border border-[var(--lc-surf-line)] text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)] disabled:opacity-40 sm:self-end"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>

          <div className="min-w-0">
            <div className="mb-1 flex items-center justify-between gap-2">
              <label htmlFor={selectBId} className="text-[11.5px] font-medium text-[var(--lc-surf-ink2)]">
                Revised (B)
              </label>
              <button
                type="button"
                onClick={() => uploadBRef.current?.click()}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--lc-accent)] hover:underline"
              >
                <Upload className="h-3 w-3" />
                Load file
              </button>
              <input
                ref={uploadBRef}
                type="file"
                accept={CHAT_COMPOSER_UPLOAD_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  void handleUploadSide('b', e.target.files);
                  e.target.value = '';
                }}
              />
            </div>
            <SelectField
              id={selectBId}
              data-testid="compare-select-b"
              value={selectedBId}
              onChange={(e) => setSelectedBId(e.target.value)}
              containerClassName="w-full"
              className="h-[34px] w-full rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)] pl-2.5 text-[12.5px] leading-[32px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
            >
              {allCandidates.length === 0 ? (
                <option value="">No files loaded yet</option>
              ) : (
                allCandidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.sourceLabel})
                  </option>
                ))
              )}
            </SelectField>
          </div>
        </div>

        {/* Summary & options strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--lc-surf-line)] bg-[var(--lc-panel)]/50 px-5 py-2 text-[12px]">
          <div data-testid="compare-diff-summary" className="flex items-center gap-2 font-medium">
            {diffResult ? (
              diffResult.identical ? (
                <span className="text-[var(--lc-surf-ink2)]">
                  Identical ({diffResult.linesA} lines)
                </span>
              ) : (
                <>
                  <span className="text-[var(--lc-success)]">+{diffResult.addedLines}</span>
                  <span className="text-[var(--lc-danger)]">-{diffResult.removedLines}</span>
                  <span className="text-[var(--lc-surf-mute)]">
                    · {diffResult.hunkCount} hunk{diffResult.hunkCount === 1 ? '' : 's'}
                  </span>
                </>
              )
            ) : (
              <span className="text-[var(--lc-surf-mute)]">
                Choose or load two files to preview the diff.
              </span>
            )}
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-[var(--lc-surf-ink2)]">
            <input
              type="checkbox"
              checked={ignoreWhitespace}
              onChange={(e) => setIgnoreWhitespace(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-[var(--lc-surf-line)] accent-[var(--lc-accent)]"
            />
            Ignore whitespace
          </label>
        </div>

        {uploadError && (
          <div role="alert" className="mx-5 mt-3 rounded-[8px] border border-[var(--lc-danger)]/35 bg-[var(--lc-danger)]/10 px-3 py-2 text-[12px] text-[var(--lc-danger)]">
            {uploadError}
          </div>
        )}

        {/* Diff preview */}
        <div className="min-h-[180px] flex-1 overflow-auto bg-[var(--lc-bg)] px-4 py-3 font-mono text-[12px] leading-[1.55]">
          {!diffResult ? (
            <div className="flex h-full min-h-[150px] items-center justify-center text-center font-sans text-[13px] text-[var(--lc-surf-mute)]">
              Load files from disk or pick from your attached and Files-tab documents above.
            </div>
          ) : diffResult.identical ? (
            <div className="flex h-full min-h-[150px] items-center justify-center text-center font-sans text-[13px] text-[var(--lc-surf-mute)]">
              No differences found between {fileA?.name} and {fileB?.name}.
            </div>
          ) : (
            <pre data-testid="compare-diff-preview" className="m-0 whitespace-pre">
              {diffLines.map((line, idx) => {
                const isAdd = line.startsWith('+') && !line.startsWith('+++');
                const isDel = line.startsWith('-') && !line.startsWith('---');
                const isMeta =
                  line.startsWith('@@') || line.startsWith('---') || line.startsWith('+++');
                return (
                  <div
                    key={idx}
                    className={`px-2 ${
                      isAdd
                        ? 'bg-[var(--lc-success)]/12 text-[var(--lc-success)]'
                        : isDel
                          ? 'bg-[var(--lc-danger)]/12 text-[var(--lc-danger)]'
                          : isMeta
                            ? 'text-[var(--lc-surf-mute)]'
                            : 'text-[var(--lc-surf-ink2)]'
                    }`}
                  >
                    {line || ' '}
                  </div>
                );
              })}
            </pre>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--lc-surf-line)] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[9px] px-3 py-1.5 text-[12.5px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)]"
          >
            Close
          </button>
          <button
            type="button"
            data-testid="compare-copy-diff-button"
            disabled={!diffResult}
            onClick={() => void handleCopyDiff()}
            className="inline-flex items-center gap-1.5 rounded-[9px] border border-[var(--lc-surf-line)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:opacity-45"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[var(--lc-success)]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy diff'}
          </button>
          <button
            type="button"
            data-testid="compare-attach-diff-button"
            disabled={!diffResult}
            onClick={handleAttachDiff}
            className="inline-flex items-center gap-1.5 rounded-[9px] bg-[var(--lc-accent)] px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-45"
          >
            <Paperclip className="h-3.5 w-3.5" />
            Attach diff to prompt
          </button>
        </div>
      </div>
    </div>
  );
};
