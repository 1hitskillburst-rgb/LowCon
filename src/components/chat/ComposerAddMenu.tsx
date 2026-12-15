import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Plus } from 'lucide-react';

export interface ComposerAddMenuItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  onSelect?: () => void;
  /** Optional nested submenu items (for groups like "Attach Workspace file" or "More tools"). */
  children?: ComposerAddMenuItem[];
  /** Optional quiet inline hint shown on the right (plain text, not a pill). */
  hint?: string;
  /** Marks a toggleable tool or already-selected item as active with a crisp checkmark. */
  active?: boolean;
  disabled?: boolean;
  title?: string;
  testId?: string;
}

export interface ComposerAddMenuSection {
  id: string;
  label?: string;
  items: ComposerAddMenuItem[];
}

export interface ComposerAddMenuProps {
  sections: ComposerAddMenuSection[];
  /** Opens below the trigger on centered empty screens, or above when pinned to the bottom. */
  placement?: 'above' | 'below';
  disabled?: boolean;
  triggerTestId?: string;
  menuTestId?: string;
  ariaLabel?: string;
}

export const ComposerAddMenu: React.FC<ComposerAddMenuProps> = ({
  sections,
  placement = 'above',
  disabled = false,
  triggerTestId = 'attach-file-button',
  menuTestId = 'composer-add-menu',
  ariaLabel = 'Add files and tools',
}) => {
  const [open, setOpen] = useState(false);
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  const visibleSections = useMemo(
    () => sections.filter((section) => section.items.length > 0),
    [sections],
  );

  useEffect(() => {
    if (!open) {
      setOpenSubmenuId(null);
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = menuRef.current?.querySelectorAll<HTMLButtonElement>(
      'button[role="menuitem"]:not(:disabled)',
    );
    if (!buttons || buttons.length === 0) return;
    event.preventDefault();
    const list = Array.from(buttons);
    const activeIdx = list.indexOf(document.activeElement as HTMLButtonElement);
    const nextIdx =
      event.key === 'ArrowDown'
        ? activeIdx < 0
          ? 0
          : (activeIdx + 1) % list.length
        : activeIdx <= 0
          ? list.length - 1
          : activeIdx - 1;
    list[nextIdx]?.focus();
  };

  const handleSelectItem = (item: ComposerAddMenuItem) => {
    if (item.disabled) return;
    if (item.children && item.children.length > 0) {
      setOpenSubmenuId((prev) => (prev === item.id ? null : item.id));
      return;
    }
    setOpen(false);
    item.onSelect?.();
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-testid={triggerTestId}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={open ? 'Close add menu' : ariaLabel}
        title={open ? 'Close menu' : ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)]/60 disabled:opacity-40 ${
          open
            ? 'bg-[var(--lc-surf-hover)] text-[var(--lc-surf-ink)]'
            : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]'
        }`}
      >
        <Plus
          aria-hidden="true"
          className={`h-4 w-4 transition-transform duration-150 ease-out ${
            open ? 'rotate-45' : 'rotate-0'
          }`}
        />
      </button>

      {open && visibleSections.length > 0 && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={ariaLabel}
          data-testid={menuTestId}
          data-placement={placement}
          onKeyDown={handleMenuKeyDown}
          className={`absolute left-0 z-50 min-w-[238px] max-w-[296px] rounded-[16px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-1.5 text-[var(--lc-surf-ink)] shadow-xl ${
            placement === 'below' ? 'top-full mt-2' : 'bottom-full mb-2'
          }`}
        >
          {visibleSections.map((section, sectionIdx) => (
            <div key={section.id} role="group" aria-label={section.label}>
              {sectionIdx > 0 && (
                <div
                  role="separator"
                  className="my-1.5 border-t border-[var(--lc-surf-line)]/80"
                />
              )}
              {section.label && (
                <div className="px-3 pt-1 pb-0.5 text-[11px] font-medium text-[var(--lc-surf-mute)]">
                  {section.label}
                </div>
              )}
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const hasChildren = Boolean(item.children && item.children.length > 0);
                  const isSubmenuOpen = hasChildren && openSubmenuId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="relative"
                      onMouseEnter={() => {
                        if (hasChildren && !item.disabled) {
                          setOpenSubmenuId(item.id);
                        } else {
                          setOpenSubmenuId(null);
                        }
                      }}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        disabled={item.disabled}
                        title={item.title}
                        data-testid={item.testId ?? `composer-menu-item-${item.id}`}
                        aria-haspopup={hasChildren ? 'menu' : undefined}
                        aria-expanded={hasChildren ? isSubmenuOpen : undefined}
                        aria-checked={item.active !== undefined ? item.active : undefined}
                        onClick={() => handleSelectItem(item)}
                        className="group flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left text-[13.5px] font-medium whitespace-nowrap text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] focus-visible:bg-[var(--lc-surf-hover)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <span
                          aria-hidden="true"
                          className={`flex h-4 w-4 shrink-0 items-center justify-center transition-colors ${
                            item.active
                              ? 'text-[var(--lc-accent)]'
                              : 'text-[var(--lc-surf-ink2)] group-hover:text-[var(--lc-surf-ink)]'
                          }`}
                        >
                          {item.icon}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.hint && (
                          <span className="max-w-[92px] shrink-0 truncate text-[11.5px] font-normal text-[var(--lc-surf-mute)]">
                            {item.hint}
                          </span>
                        )}
                        {item.active && !hasChildren && (
                          <Check
                            aria-hidden="true"
                            className="h-3.5 w-3.5 shrink-0 text-[var(--lc-accent)]"
                          />
                        )}
                        {hasChildren && (
                          <ChevronRight
                            aria-hidden="true"
                            className="h-3.5 w-3.5 shrink-0 text-[var(--lc-surf-mute)]"
                          />
                        )}
                      </button>

                      {isSubmenuOpen && item.children && (
                        <div className="sm:absolute sm:top-0 sm:left-full sm:z-50 sm:pl-2">
                          <div
                            key={item.id}
                            role="menu"
                            aria-label={item.label}
                            data-testid={`composer-submenu-${item.id}`}
                            className="lowcon-flyout-right mt-1 ml-3 max-h-64 space-y-0.5 overflow-y-auto border-l border-[var(--lc-surf-line)]/80 pl-2 sm:mt-0 sm:ml-0 sm:min-w-[228px] sm:max-w-[290px] sm:rounded-[14px] sm:border sm:border-[var(--lc-surf-line)] sm:bg-[var(--lc-surface)] sm:p-1.5 sm:shadow-xl"
                          >
                            {item.children.map((child) => (
                              <button
                                key={child.id}
                                type="button"
                                role="menuitem"
                                disabled={child.disabled}
                                title={child.title}
                                data-testid={child.testId ?? `composer-menu-item-${child.id}`}
                                onClick={() => handleSelectItem(child)}
                                className="group flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left text-[13px] font-medium whitespace-nowrap text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] focus-visible:bg-[var(--lc-surf-hover)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <span
                                  aria-hidden="true"
                                  className="flex h-4 w-4 shrink-0 items-center justify-center text-[var(--lc-surf-ink2)] group-hover:text-[var(--lc-surf-ink)]"
                                >
                                  {child.icon}
                                </span>
                                <span className="min-w-0 flex-1 truncate">{child.label}</span>
                                {child.hint && (
                                  <span className="shrink-0 text-[11px] font-normal text-[var(--lc-surf-mute)]">
                                    {child.hint}
                                  </span>
                                )}
                                {child.active && (
                                  <Check
                                    aria-hidden="true"
                                    className="h-3.5 w-3.5 shrink-0 text-[var(--lc-accent)]"
                                  />
                                )}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
