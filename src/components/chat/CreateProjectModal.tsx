import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, FolderPlus, Loader2, X } from 'lucide-react';
import { validateProjectDirectory } from '../../core/localTools';

export interface CreateProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreateProject: (rootDir: string) => void;
}

export const CreateProjectModal: React.FC<CreateProjectModalProps> = ({
  open,
  onClose,
  onCreateProject,
}) => {
  const hasDesktopPicker =
    typeof window !== 'undefined' && typeof window.lowconDesktop?.pickDirectory === 'function';

  const [showPathInput, setShowPathInput] = useState(!hasDesktopPicker);
  const [pathInput, setPathInput] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const titleId = useId();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const prevOpenRef = useRef(false);

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setErrorText(null);
      setPathInput('');
      setIsBusy(false);
      setShowPathInput(!hasDesktopPicker);
    }
    prevOpenRef.current = open;
  }, [open, hasDesktopPicker]);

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

  const submitPath = async (rawPath: string) => {
    const candidate = rawPath.trim();
    if (!candidate) {
      setErrorText('Select or enter a local folder path.');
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
    onCreateProject(res.root);
    onClose();
  };

  const handleAddFolder = async () => {
    if (hasDesktopPicker && window.lowconDesktop?.pickDirectory) {
      const picked = await window.lowconDesktop.pickDirectory({
        title: 'Select Project Folder',
      });
      if (!picked) return;
      setPathInput(picked);
      await submitPath(picked);
      return;
    }
    setShowPathInput(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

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
        data-testid="create-project-modal"
        className="w-full max-w-[420px] rounded-[16px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-[15.5px] font-semibold tracking-tight leading-tight">
            Create Project
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close create project dialog"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Single Option: Select Folder */}
        <div className="mt-4">
          <label
            htmlFor={showPathInput ? inputId : undefined}
            className="block text-[12.5px] font-medium text-[var(--lc-surf-ink)]"
          >
            Select Folder
          </label>

          <button
            type="button"
            data-testid="create-project-add-folder-button"
            onClick={handleAddFolder}
            disabled={isBusy}
            className="mt-2 flex h-10 w-full items-center justify-center gap-2 rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surf-hover)]/55 px-3 text-[13px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:opacity-60"
          >
            {isBusy ? (
              <Loader2 className="h-4 w-4 animate-spin text-[var(--lc-surf-mute)]" />
            ) : (
              <FolderPlus className="h-4 w-4 text-[var(--lc-surf-ink2)]" />
            )}
            <span>Add Folder</span>
          </button>

          {showPathInput ? (
            <form
              className="mt-3 space-y-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                void submitPath(pathInput);
              }}
            >
              <input
                ref={inputRef}
                id={inputId}
                type="text"
                data-testid="create-project-path-input"
                value={pathInput}
                onChange={(e) => {
                  setPathInput(e.target.value);
                  if (errorText) setErrorText(null);
                }}
                placeholder="e.g. C:\Users\you\Projects\my-app"
                className="h-9 w-full rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)] px-3 text-[12.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-8 rounded-[8px] border border-[var(--lc-surf-line)] bg-transparent px-3 text-[12.5px] font-medium text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="create-project-submit-button"
                  disabled={isBusy || !pathInput.trim()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--lc-accent)] px-3.5 text-[12.5px] font-medium text-[var(--lc-accent-ink)] transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Create Project</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="mt-2.5 flex items-center justify-between">
              <button
                type="button"
                data-testid="create-project-manual-path-toggle"
                onClick={() => {
                  setShowPathInput(true);
                  requestAnimationFrame(() => inputRef.current?.focus());
                }}
                className="text-[11.5px] text-[var(--lc-surf-mute)] transition-colors hover:text-[var(--lc-surf-ink)]"
              >
                Or enter folder path
              </button>
              <button
                type="button"
                onClick={onClose}
                className="h-7 rounded-[8px] px-2.5 text-[12px] font-medium text-[var(--lc-surf-mute)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
              >
                Cancel
              </button>
            </div>
          )}

          {errorText && (
            <div
              role="alert"
              data-testid="create-project-error"
              className="mt-2.5 flex items-start gap-2 rounded-[8px] border border-[var(--lc-danger)]/35 bg-[var(--lc-danger)]/10 px-2.5 py-2 text-[12px] text-[var(--lc-danger)]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{errorText}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
