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
    size === 'lg' ? 'h-14 w-14 text-[20px]' : 'h-7 w-7 text-[12px]';
  const iconClass = size === 'lg' ? 'h-6 w-6' : 'h-3.5 w-3.5';

  return (
    <span
      aria-hidden="true"
      data-testid={testId}
      style={customStyle}
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold ${
        hasPhoto
          ? 'border border-[var(--lc-surf-line)] bg-[var(--lc-bg)]'
          : customStyle?.backgroundColor
            ? ''
            : 'bg-[var(--lc-accent)] text-[var(--lc-accent-contrast)]'
      } ${sizeClass} ${className}`.trim()}
    >
      {hasPhoto ? (
        <img src={avatarDataUrl} alt="" className="h-full w-full object-cover" />
      ) : (
        (displayInitial ?? <User className={iconClass} />)
      )}
    </span>
  );
};
