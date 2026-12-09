import React, { useEffect } from 'react';

interface WorkspaceOverlayModalProps {
  isOpen: boolean;
  ariaLabel: string;
  testId: string;
  maxWidthClass?: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const WorkspaceOverlayModal: React.FC<WorkspaceOverlayModalProps> = ({
  isOpen,
  ariaLabel,
  testId,
  maxWidthClass = 'max-w-[1260px]',
  onClose,
  children,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      data-testid="workspace-overlay-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-2.5 backdrop-blur-[5px] sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        data-testid={testId}
        className={`lowcon-overlay-panel flex h-[min(92vh,920px)] w-full ${maxWidthClass} flex-col overflow-hidden rounded-[18px] border border-[var(--lc-line)] bg-[var(--lc-bg)] text-[var(--lc-ink)] shadow-[0_24px_70px_-16px_rgba(0,0,0,0.34)]`}
      >
        {children}
      </div>
    </div>
  );
};
