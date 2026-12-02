import React from 'react';

interface LowConLogoMarkProps {
  size?: number;
  className?: string;
  color?: string;
  'data-origin'?: string;
  'data-testid'?: string;
}

/**
 * LowCon interlocking rotated two-bracket geometric emblem (also used as the LowCon model icon).
 */
export const LowConLogoMark: React.FC<LowConLogoMarkProps> = ({
  size = 24,
  className = '',
  color = 'var(--lc-brand-mark, #596FB1)',
  ...rest
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 ${className}`.trim()}
    {...rest}
  >
    <title>LowCon</title>
    <g transform="translate(4 4) rotate(50 8 8)" fill={color}>
      <path d="M 4.5 0 H 16 V 7.2 H 13.3 V 2.7 H 7.2 V 11.4 H 4.5 Z" />
      <path d="M 11.5 16 H 0 V 8.8 H 2.7 V 13.3 H 8.8 V 4.6 H 11.5 Z" />
    </g>
  </svg>
);

export const LowConBrandLockup: React.FC = () => (
  <div className="flex items-center gap-2" data-testid="sidebar-brand-lockup">
    <LowConLogoMark size={24} data-testid="sidebar-brand-mark" />
    <div className="flex min-w-0 items-baseline gap-1.5">
      <span
        data-testid="sidebar-brand-wordmark"
        style={{
          backgroundImage:
            'linear-gradient(90deg, var(--lc-brand-start, #596EB0) 0%, var(--lc-brand-mid, #534D66) 52%, var(--lc-brand-end, #4C250E) 100%)',
          WebkitBackgroundClip: 'text',
          backgroundClip: 'text',
          color: 'transparent',
        }}
        className="text-[20px] leading-none font-bold tracking-tight"
      >
        LowCon
      </span>
      <span
        data-testid="sidebar-app-version"
        className="text-[11px] leading-none font-medium text-[var(--lc-side-mute)] tabular-nums"
      >
        v1.0.0
      </span>
    </div>
  </div>
);
