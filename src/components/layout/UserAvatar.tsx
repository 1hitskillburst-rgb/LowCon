import React from 'react';
import { User } from 'lucide-react';
import { isValidImageDataUrl } from '../../core/imageAttachments';
import { resolveAvatarColorStyle } from '../../core/theme';

interface UserAvatarProps {
  username?: string;
  avatarDataUrl?: string;
  avatarColor?: string;
  size?: 'sm' | 'lg';
  className?: string;
  testId?: string;
}

export const UserAvatar: React.FC<UserAvatarProps> = ({
  username,
  avatarDataUrl,
  avatarColor,
  size = 'sm',
  className = '',
  testId,
}) => {
  const trimmedUsername = username?.trim() ?? '';
  const displayInitial = trimmedUsername ? Array.from(trimmedUsername)[0].toUpperCase() : null;
  const hasPhoto = isValidImageDataUrl(avatarDataUrl);
  const customStyle = hasPhoto ? undefined : resolveAvatarColorStyle(avatarColor);

  const sizeClass =
    size === 'lg' ? 'h-14 w-14 text-[21px]' : 'h-7 w-7 text-[12px]';
  const iconClass = size === 'lg' ? 'h-6 w-6' : 'h-3.5 w-3.5';

  return (
    <span
      aria-hidden="true"
      data-testid={testId}
      style={customStyle}
      className={`grid shrink-0 place-items-center overflow-hidden rounded-full text-center font-bold leading-none select-none ${
        hasPhoto
          ? 'border border-[var(--lc-surf-line)] bg-[var(--lc-bg)]'
          : customStyle?.backgroundColor
            ? ''
            : 'bg-[var(--lc-accent)] text-[var(--lc-accent-contrast)]'
      } ${sizeClass} ${className}`.trim()}
    >
      {hasPhoto ? (
        <img
          src={avatarDataUrl}
          alt=""
          className="block h-full w-full aspect-square object-cover"
        />
      ) : displayInitial ? (
        <span
          data-testid={testId ? `${testId}-letter` : undefined}
          className="block leading-none tracking-normal -translate-y-[0.04em]"
        >
          {displayInitial}
        </span>
      ) : (
        <User className={iconClass} />
      )}
    </span>
  );
};
