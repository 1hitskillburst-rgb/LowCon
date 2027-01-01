import React from 'react';
import { ChevronDown } from 'lucide-react';

export interface SelectFieldProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  /** Wrapper layout classes (e.g. `w-full`, `min-w-[200px]`, `flex-1`). */
  containerClassName?: string;
}

/**
 * Unified native `<select>` wrapper with consistent single-line truncation,
 * clean border/focus styling, and a crisp right-aligned Lucide chevron.
 */
export const SelectField: React.FC<SelectFieldProps> = ({
  containerClassName = '',
  className = '',
  children,
  ...rest
}) => (
  <span className={`relative inline-flex min-w-0 items-center ${containerClassName}`}>
    <select
      {...rest}
      className={`cursor-pointer appearance-none truncate overflow-hidden whitespace-nowrap py-0 ${className}`}
      style={{ paddingRight: '1.85rem', ...(rest.style ?? {}) }}
    >
      {children}
    </select>
    <ChevronDown
      aria-hidden="true"
      className="pointer-events-none absolute right-2 h-3.5 w-3.5 shrink-0 text-[var(--lc-surf-mute)]"
    />
  </span>
);
