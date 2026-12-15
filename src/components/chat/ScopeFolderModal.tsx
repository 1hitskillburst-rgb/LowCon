import React, { useEffect, useId, useState } from 'react';
import { AlertCircle, CheckCircle2, FolderOpen, FolderX, X } from 'lucide-react';
import { validateProjectDirectory } from '../../core/localTools';

export interface ScopeFolderModalProps {
  open: boolean;
  currentRootDir: string;
  projectToolsEnabled: boolean;
  onClose: () => void;
  onApply: (next: { enabled: boolean; rootDir: string }) => void;
  onOpenFolderSidebar?: () => void;
}

export const ScopeFolderModal: React.FC<ScopeFolderModalProps> = ({
  open,
  currentRootDir,
  projectToolsEnabled,
  onClose,
  onApply,
  onOpenFolderSidebar,
}) => {
  const [pathInput, setPathInput] = useState(currentRootDir);
  const [isValidating, setIsValidating] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const inputId = useId();
  const titleId = useId();

  const hasDesktopPicker =
    typeof window !== 'undefined' && typeof window.lowconDesktop?.pickDirectory === 'function';

  const prevOpenRef = React.useRef(false);

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setPathInput(currentRootDir);
      setNotice(null);
    }
    prevOpenRef.current = open;
  }, [open, currentRootDir]);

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

  if (!open) return null;

  const isCurrentlyScoped = Boolean(projectToolsEnabled && currentRootDir.trim());

  const handleValidateAndScope = async (overridePath?: string) => {
    const candidate = (overridePath ?? pathInput).trim();
    if (!candidate) {
      setNotice({ kind: 'err', text: 'Enter a local folder path to scope.' });
      return;
    }
    setIsValidating(true);
    setNotice(null);
    const res = await validateProjectDirectory(candidate);
    setIsValidating(false);
    if (res.ok) {
      setPathInput(res.root);
      onApply({ enabled: true, rootDir: res.root });
      setNotice({ kind: 'ok', text: `Scoped to ${res.root}` });
    } else {
      setNotice({ kind: 'err', text: res.error });
    }
  };

  const handleBrowse = async () => {
    if (!window.lowconDesktop?.pickDirectory) return;
    const picked = await window.lowconDesktop.pickDirectory({
      title: 'Choose Local Folder to Scope',
    });
    if (picked) {
      setPathInput(picked);
      await handleValidateAndScope(picked);
    }
  };

  const handleUnscope = () => {
    onApply({ enabled: false, rootDir: '' });
    setPathInput('');
    setNotice({ kind: 'ok', text: 'Folder scope cleared.' });
  };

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
        data-testid="scope-folder-modal"
        className="w-full max-w-[460px] rounded-[16px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-panel)] text-[var(--lc-accent)]">
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 id={titleId} className="text-[15px] font-semibold leading-tight">
                Scope local folder
              </h2>
              <p className="mt-0.5 text-[12px] text-[var(--lc-surf-mute)]">
                Give the local model read, search, and diff access strictly inside one folder.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scope folder dialog"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleValidateAndScope();
          }}
          className="mt-4 space-y-3"
        >
          <div>
            <label
              htmlFor={inputId}
              className="mb-1.5 block text-[12px] font-medium text-[var(--lc-surf-ink2)]"
            >
              Local directory path
            </label>
            <div className="flex items-center gap-2">
              <input
                id={inputId}
                data-testid="scope-folder-path-input"
                type="text"
                value={pathInput}
                onChange={(e) => {
                  setPathInput(e.target.value);
                  if (notice) setNotice(null);
                }}
                placeholder="/Users/you/projects/my-app"
                autoFocus
                className="min-w-0 flex-1 rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)] px-3 py-2 font-mono text-[12.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
              />
              {hasDesktopPicker && (
                <button
                  type="button"
                  onClick={() => void handleBrowse()}
                  disabled={isValidating}
                  className="shrink-0 rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-panel)] px-3 py-2 text-[12.5px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:opacity-50"
                >
                  Browse
                </button>
              )}
            </div>
          </div>

          {notice && (
            <div
              role={notice.kind === 'err' ? 'alert' : 'status'}
              data-testid="scope-folder-notice"
              className={`flex items-start gap-2 rounded-[10px] border px-3 py-2 text-[12.5px] ${
                notice.kind === 'ok'
                  ? 'border-[var(--lc-success)]/35 bg-[var(--lc-success)]/10 text-[var(--lc-success)]'
                  : 'border-[var(--lc-danger)]/35 bg-[var(--lc-danger)]/10 text-[var(--lc-danger)]'
              }`}
            >
              {notice.kind === 'ok' ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <span className="min-w-0 break-all">{notice.text}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex items-center gap-2">
              {isCurrentlyScoped && (
                <button
                  type="button"
                  data-testid="scope-folder-clear-button"
                  onClick={handleUnscope}
                  className="inline-flex items-center gap-1.5 rounded-[9px] px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-danger)]"
                >
                  <FolderX className="h-3.5 w-3.5" />
                  Unscope
                </button>
              )}
              {isCurrentlyScoped && onOpenFolderSidebar && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenFolderSidebar();
                  }}
                  className="rounded-[9px] px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--lc-accent)] transition-colors hover:bg-[var(--lc-surf-hover)]"
                >
                  Browse files
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-[9px] px-3 py-1.5 text-[12.5px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)]"
              >
                Close
              </button>
              <button
                type="submit"
                data-testid="scope-folder-submit-button"
                disabled={isValidating}
                className="rounded-[9px] bg-[var(--lc-accent)] px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {isValidating ? 'Verifying...' : 'Scope folder'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
