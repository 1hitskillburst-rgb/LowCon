import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  FlaskConical,
  Plus,
  RotateCcw,
  Sparkles,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';
import { estimateTokensConservative } from '../../core/context';
import {
  IMAGE_FILE_UPLOAD_ACCEPT,
  isValidImageDataUrl,
  readImageFileForAvatarCrop,
} from '../../core/imageAttachments';
import { formatNumber } from '../../core/privacy';
import type { WorkspaceAccountInfo } from '../../core/storage';
import { AVATAR_BG_PRESETS, normalizeAvatarColor } from '../../core/theme';
import {
  buildRecentTokenHeatmapGrid,
  computeTokenUsageStats,
  formatCalendarTooltipText,
  formatCompactTokens,
  formatStreakDays,
  type CalendarDayCell,
} from '../../core/tokenUsage';
import type { TokenUsageHistory, UserProfileSettings } from '../../core/types';
import { LeftSidebarToggleButton } from '../layout/SidebarToggleIcons';
import { UserAvatar } from '../layout/UserAvatar';
import { AvatarCropModal } from './AvatarCropModal';

interface ProfileViewProps {
  profile: UserProfileSettings;
  tokenUsage: TokenUsageHistory;
  onUpdateProfile: (patch: Partial<UserProfileSettings>) => void;
  activeAccountId?: string;
  accounts?: WorkspaceAccountInfo[];
  isUrlPinnedAccount?: boolean;
  onSwitchAccount?: (accountId: string) => void;
  onCreateAccount?: (label: string) => Promise<{ ok: boolean; error?: string }>;
  onResetAccount?: (accountId: string) => Promise<{ ok: boolean; error?: string }>;
  leftSidebarOpen?: boolean;
  onToggleLeftSidebar?: () => void;
  onClose?: () => void;
}

const HEATMAP_WEEKS = 26;

const INPUT_CLASS =
  'h-[34px] rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 text-[12.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none';

const SECONDARY_BTN_CLASS =
  'inline-flex h-[34px] items-center gap-1.5 rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 text-[12.5px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:opacity-50';

const ProfileSectionHeading: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({ icon: Icon, title, description, action }) => (
  <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 text-[var(--lc-mute)]" aria-hidden="true" />
        <h2 className="text-[14.5px] font-semibold tracking-tight text-[var(--lc-ink)]">
          {title}
        </h2>
      </div>
      {description && (
        <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--lc-mute)]">{description}</p>
      )}
    </div>
    {action && <div className="shrink-0">{action}</div>}
  </div>
);

export const ProfileView: React.FC<ProfileViewProps> = ({
  profile,
  tokenUsage,
  onUpdateProfile,
  activeAccountId = 'default',
  accounts = [],
  isUrlPinnedAccount = false,
  onSwitchAccount,
  onCreateAccount,
  onResetAccount,
  leftSidebarOpen = true,
  onToggleLeftSidebar,
  onClose,
}) => {
  const now = useMemo(() => new Date(), []);
  const [newAccountLabel, setNewAccountLabel] = useState('');
  const [accountNotice, setAccountNotice] = useState<string | null>(null);
  const [isAccountBusy, setIsAccountBusy] = useState(false);
  const heatmapCardRef = useRef<HTMLElement | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [pendingCropImage, setPendingCropImage] = useState<{
    dataUrl: string;
    name: string;
  } | null>(null);
  const [hoveredCell, setHoveredCell] = useState<{
    cell: CalendarDayCell;
    dayIndex: number;
    centerX: number;
    topY: number;
    bottomY: number;
    cardWidth: number;
  } | null>(null);

  const handleCellActivate = (el: HTMLButtonElement, cell: CalendarDayCell, dayIndex: number) => {
    const cardEl = heatmapCardRef.current;
    if (!cardEl) return;
    const cardRect = cardEl.getBoundingClientRect();
    const cellRect = el.getBoundingClientRect();
    setHoveredCell({
      cell,
      dayIndex,
      centerX: cellRect.left - cardRect.left + cellRect.width / 2,
      topY: cellRect.top - cardRect.top,
      bottomY: cellRect.bottom - cardRect.top,
      cardWidth: cardRect.width,
    });
  };

  const heatmapGrid = useMemo(
    () => buildRecentTokenHeatmapGrid(tokenUsage.dailyTokens, HEATMAP_WEEKS, now),
    [tokenUsage.dailyTokens, now],
  );

  const stats = useMemo(
    () => computeTokenUsageStats(tokenUsage, now),
    [tokenUsage, now],
  );

  const customPromptTokens = profile.customSystemPrompt.trim()
    ? estimateTokensConservative(profile.customSystemPrompt.trim())
    : 0;

  const hasCustomAvatar = isValidImageDataUrl(profile.avatarDataUrl);
  const normalizedAvatarColor = normalizeAvatarColor(profile.avatarColor);

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setAvatarError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const res = await readImageFileForAvatarCrop(file);
    if (res.ok) {
      setPendingCropImage({ dataUrl: res.dataUrl, name: res.name });
    } else {
      setAvatarError(res.error);
    }
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--lc-bg)] text-[var(--lc-ink)]">
      {/* Top Bar */}
      <header className="flex shrink-0 items-center justify-between border-b border-[var(--lc-line-soft)] px-6 py-3">
        <div className="flex items-center text-[13px] whitespace-nowrap">
          {!onClose && <span className="mr-1 text-[var(--lc-mute)]">Workspace /</span>}
          <span className="font-semibold text-[var(--lc-ink)]">Profile</span>
        </div>
        {onClose ? (
          <button
            type="button"
            data-testid="close-profile-overlay"
            onClick={onClose}
            aria-label="Close profile"
            title="Close (Esc)"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          onToggleLeftSidebar && (
            <LeftSidebarToggleButton open={leftSidebarOpen} onToggle={onToggleLeftSidebar} />
          )
        )}
      </header>

      {/* Body — Clean flat divider-separated layout matching SettingsView */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 md:px-10">
        <div className="mx-auto max-w-[760px] pb-12">
          <div className="border-b border-[var(--lc-line-soft)] pb-5">
            <h1 className="text-[20px] font-semibold tracking-tight text-[var(--lc-ink)]">
              Profile &amp; Token Usage
            </h1>
            <p className="mt-1 text-[13px] text-[var(--lc-mute)]">
              Manage your local identity, system instructions, account isolation, and token activity.
            </p>
          </div>

          <div className="divide-y divide-[var(--lc-line-soft)]">
            {/* 1. Identity & Custom System Prompt */}
            <section className="py-6">
              <ProfileSectionHeading
                icon={User}
                title="Identity & Custom System Prompt"
                description="Stored strictly on-device and encrypted at rest when Vault mode is enabled."
              />

              <div className="divide-y divide-[var(--lc-line-soft)]/60">
                {/* Avatar Row */}
                <div className="flex flex-wrap items-start gap-4 py-3.5 first:pt-1">
                  <UserAvatar
                    username={profile.username}
                    avatarDataUrl={profile.avatarDataUrl}
                    avatarColor={profile.avatarColor}
                    size="lg"
                    testId="profile-avatar-preview"
                  />

                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-[13.5px] font-medium text-[var(--lc-ink)]">
                          Profile Picture
                        </div>
                        <p className="mt-0.5 text-[12px] text-[var(--lc-mute)]">
                          {hasCustomAvatar
                            ? 'Using an uploaded local photo.'
                            : 'Using letter avatar. Upload a photo or pick a badge color.'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={avatarInputRef}
                          data-testid="profile-avatar-input"
                          type="file"
                          accept={IMAGE_FILE_UPLOAD_ACCEPT}
                          onChange={(e) => void handleAvatarFileChange(e)}
                          className="hidden"
                        />
                        <button
                          type="button"
                          data-testid="profile-avatar-upload-button"
                          onClick={() => avatarInputRef.current?.click()}
                          className={SECONDARY_BTN_CLASS}
                        >
                          <Upload className="h-3.5 w-3.5" />
                          <span>{hasCustomAvatar ? 'Change photo' : 'Upload photo'}</span>
                        </button>

                        {hasCustomAvatar && (
                          <button
                            type="button"
                            data-testid="profile-avatar-clear-button"
                            onClick={() => {
                              setAvatarError(null);
                              onUpdateProfile({ avatarDataUrl: undefined });
                            }}
                            className={`${SECONDARY_BTN_CLASS} hover:text-[var(--lc-danger)]`}
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>Clear</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {!hasCustomAvatar && (
                      <div
                        data-testid="profile-avatar-color-controls"
                        className="flex flex-wrap items-center gap-2"
                      >
                        <span className="text-[12px] text-[var(--lc-mute)]">Badge color:</span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {AVATAR_BG_PRESETS.map((hex) => {
                            const isSelected = normalizedAvatarColor === hex;
                            return (
                              <button
                                key={hex}
                                type="button"
                                data-testid={`avatar-color-swatch-${hex}`}
                                aria-label={`Set avatar background ${hex}`}
                                aria-pressed={isSelected}
                                onClick={() => onUpdateProfile({ avatarColor: hex })}
                                style={{ backgroundColor: hex }}
                                className={`h-5 w-5 rounded-full border transition-transform hover:scale-110 ${
                                  isSelected
                                    ? 'scale-110 border-[var(--lc-ink)] ring-2 ring-[var(--lc-accent)]/40'
                                    : 'border-black/15 dark:border-white/20'
                                }`}
                              />
                            );
                          })}
                        </div>

                        <label
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-[7px] px-2 py-1 text-[11.5px] font-medium text-[var(--lc-ink2)] transition-colors hover:bg-[var(--lc-hover)]"
                          title="Pick custom avatar background color"
                        >
                          <input
                            type="color"
                            data-testid="profile-avatar-color-picker"
                            aria-label="Custom avatar background color"
                            value={normalizedAvatarColor ?? '#637BFF'}
                            onChange={(e) =>
                              onUpdateProfile({ avatarColor: e.target.value.toUpperCase() })
                            }
                            className="h-4 w-4 cursor-pointer rounded-full border-0 bg-transparent p-0"
                          />
                          <span>Custom</span>
                        </label>

                        {normalizedAvatarColor && (
                          <button
                            type="button"
                            data-testid="profile-avatar-color-reset"
                            onClick={() => onUpdateProfile({ avatarColor: undefined })}
                            className="inline-flex items-center gap-1 rounded-[7px] px-2 py-1 text-[11.5px] font-medium text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Reset</span>
                          </button>
                        )}
                      </div>
                    )}

                    {avatarError && (
                      <div
                        role="alert"
                        data-testid="profile-avatar-error"
                        className="text-[12px] font-medium text-[var(--lc-danger)]"
                      >
                        {avatarError}
                      </div>
                    )}
                  </div>
                </div>

                {/* Username Row */}
                <div className="flex flex-col gap-2.5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                  <div className="min-w-0 flex-1">
                    <label
                      htmlFor="profile-username-input"
                      className="block text-[13.5px] font-medium text-[var(--lc-ink)]"
                    >
                      Username
                    </label>
                    <p className="mt-0.5 text-[12px] text-[var(--lc-mute)]">
                      Local models address you by this name and display it on your chat turns.
                    </p>
                  </div>
                  <input
                    id="profile-username-input"
                    data-testid="profile-username-input"
                    type="text"
                    maxLength={64}
                    value={profile.username}
                    placeholder="Enter your name"
                    onChange={(e) => onUpdateProfile({ username: e.target.value })}
                    className={`${INPUT_CLASS} w-full sm:w-[260px]`}
                  />
                </div>

                {/* Custom System Prompt Row */}
                <div className="py-3.5 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="profile-system-prompt-input"
                      className="flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--lc-ink)]"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[var(--lc-accent)]" />
                      <span>Custom System Prompt</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <span
                        data-testid="profile-system-prompt-tokens"
                        className="font-mono text-[11.5px] font-medium text-[var(--lc-mute)] tabular-nums"
                      >
                        ~{formatNumber(customPromptTokens)} tok
                      </span>
                      {profile.customSystemPrompt.trim().length > 0 && (
                        <button
                          type="button"
                          onClick={() => onUpdateProfile({ customSystemPrompt: '' })}
                          className="rounded-[7px] px-2 py-0.5 text-[11.5px] font-medium text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)]"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="mt-0.5 text-[12px] text-[var(--lc-mute)]">
                    Appended to core system instructions on every turn within your prompt budget.
                  </p>
                  <textarea
                    id="profile-system-prompt-input"
                    data-testid="profile-system-prompt-input"
                    rows={3}
                    value={profile.customSystemPrompt}
                    placeholder="Optional persistent instructions (tone, preferred languages, formatting rules)..."
                    onChange={(e) => onUpdateProfile({ customSystemPrompt: e.target.value })}
                    className="mt-2 w-full rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 py-2 text-[13px] leading-relaxed text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
                  />
                </div>
              </div>
            </section>

            {/* 2. Token Activity Heatmap & 4-Stat Strip */}
            <section
              ref={heatmapCardRef}
              onMouseLeave={() => setHoveredCell(null)}
              aria-label="Token usage tracker"
              data-testid="token-tracker-card"
              className="relative py-6"
            >
              <ProfileSectionHeading
                icon={Activity}
                title="Token Activity"
                description="Daily prompt and completion tokens recorded locally over the last 26 weeks."
              />

              {/* Floating Hover Tooltip */}
              {hoveredCell && (() => {
                const edgePad = Math.min(145, hoveredCell.cardWidth / 2);
                return (
                  <div
                    role="status"
                    data-testid="calendar-tooltip"
                    style={{
                      left: `${Math.min(
                        Math.max(edgePad, hoveredCell.centerX),
                        Math.max(edgePad, hoveredCell.cardWidth - edgePad),
                      )}px`,
                      top:
                        hoveredCell.dayIndex <= 1
                          ? `${hoveredCell.bottomY + 8}px`
                          : `${hoveredCell.topY - 8}px`,
                    }}
                    className={`pointer-events-none absolute z-30 -translate-x-1/2 rounded-[7px] border border-[var(--lc-line)] bg-[#1B1E24] px-2.5 py-1 text-[11.5px] font-medium whitespace-nowrap text-white shadow-lg ${
                      hoveredCell.dayIndex <= 1 ? '' : '-translate-y-full'
                    }`}
                  >
                    {formatCalendarTooltipText(hoveredCell.cell.tokens, hoveredCell.cell.date, true)}
                  </div>
                );
              })()}

              {/* 26x7 Rounded-Square Heatmap */}
              <div className="overflow-x-auto pb-1">
                <div
                  role="grid"
                  aria-label="Daily token usage heatmap for the last 26 weeks"
                  className="grid min-w-[540px] grid-cols-[repeat(26,minmax(0,1fr))] gap-[5px]"
                >
                  {heatmapGrid.weeks.map((week, wIdx) => (
                    <div key={week[0]?.dateKey ?? wIdx} className="flex flex-col gap-[5px]">
                      {week.map((cell, dIdx) => {
                        if (!cell.inRange) {
                          return (
                            <span
                              key={cell.dateKey}
                              aria-hidden="true"
                              className="block aspect-square w-full"
                            />
                          );
                        }
                        const tooltip = formatCalendarTooltipText(cell.tokens, cell.date, true);
                        return (
                          <button
                            key={cell.dateKey}
                            type="button"
                            data-testid={`calendar-day-${cell.dateKey}`}
                            data-level={cell.level}
                            aria-label={tooltip}
                            onMouseEnter={(e) => handleCellActivate(e.currentTarget, cell, dIdx)}
                            onFocus={(e) => handleCellActivate(e.currentTarget, cell, dIdx)}
                            onBlur={() => setHoveredCell(null)}
                            style={{
                              backgroundColor: `var(--lc-contrib-${cell.level})`,
                            }}
                            className="block aspect-square w-full rounded-[4px] transition-[filter,transform] duration-150 hover:brightness-110 focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)] focus-visible:outline-none sm:rounded-[5px]"
                          />
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>

              {/* 4-Column Stat Strip */}
              <div
                data-testid="token-tracker-stats"
                className="mt-6 grid grid-cols-2 gap-y-4 sm:grid-cols-4 sm:gap-y-0 sm:divide-x sm:divide-[var(--lc-line-soft)]"
              >
                <div className="px-3 text-center">
                  <div
                    data-testid="lifetime-tokens-value"
                    title={`${formatNumber(stats.lifetimeTokens)} tokens`}
                    className="text-[24px] leading-tight font-semibold tracking-tight text-[var(--lc-ink)] tabular-nums sm:text-[26px]"
                  >
                    {formatCompactTokens(stats.lifetimeTokens)}
                  </div>
                  <div className="mt-1 text-[12.5px] text-[var(--lc-mute)]">lifetime tokens</div>
                </div>

                <div className="px-3 text-center">
                  <div
                    data-testid="peak-day-tokens-value"
                    title={
                      stats.peakDayDateKey
                        ? `${formatNumber(stats.peakDayTokens)} tokens on ${stats.peakDayDateKey}`
                        : 'No peak day recorded yet'
                    }
                    className="text-[24px] leading-tight font-semibold tracking-tight text-[var(--lc-ink)] tabular-nums sm:text-[26px]"
                  >
                    {formatCompactTokens(stats.peakDayTokens)}
                  </div>
                  <div className="mt-1 text-[12.5px] text-[var(--lc-mute)]">peak day</div>
                </div>

                <div className="px-3 text-center">
                  <div
                    data-testid="current-streak-value"
                    className="text-[24px] leading-tight font-semibold tracking-tight text-[var(--lc-ink)] tabular-nums sm:text-[26px]"
                  >
                    {formatStreakDays(stats.currentStreakDays)}
                  </div>
                  <div className="mt-1 text-[12.5px] text-[var(--lc-mute)]">current streak</div>
                </div>

                <div className="px-3 text-center">
                  <div
                    data-testid="longest-streak-value"
                    className="text-[24px] leading-tight font-semibold tracking-tight text-[var(--lc-ink)] tabular-nums sm:text-[26px]"
                  >
                    {formatStreakDays(stats.longestStreakDays)}
                  </div>
                  <div className="mt-1 text-[12.5px] text-[var(--lc-mute)]">longest streak</div>
                </div>
              </div>
            </section>

            {/* 3. Local Accounts & Test Isolation */}
            {onSwitchAccount && accounts.length > 0 && (
              <section data-testid="profile-accounts-section" className="py-6">
                <ProfileSectionHeading
                  icon={Users}
                  title="Local Accounts & Test Isolation"
                  description={
                    isUrlPinnedAccount
                      ? 'Personal and Test accounts stay completely separate. This tab is pinned via URL query (?account=...).'
                      : 'Personal and Test accounts store chats, memory notes, files, and settings completely separately.'
                  }
                  action={
                    activeAccountId !== 'default' &&
                    onResetAccount && (
                      <button
                        type="button"
                        data-testid="reset-test-account-btn"
                        disabled={isAccountBusy}
                        onClick={async () => {
                          setIsAccountBusy(true);
                          setAccountNotice(null);
                          const res = await onResetAccount(activeAccountId);
                          setIsAccountBusy(false);
                          setAccountNotice(
                            res.ok
                              ? 'Reset account back to a fresh empty state.'
                              : res.error || 'Reset failed.',
                          );
                        }}
                        className={`${SECONDARY_BTN_CLASS} text-[var(--lc-danger)] hover:text-[var(--lc-danger)]`}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Reset Empty State</span>
                      </button>
                    )
                  }
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div
                    className="inline-flex flex-wrap items-center gap-1 rounded-[9px] bg-[var(--lc-surface)] p-1"
                    role="group"
                    aria-label="Workspace accounts"
                  >
                    {accounts.map((acct) => {
                      const isActive = acct.id === activeAccountId;
                      return (
                        <button
                          key={acct.id}
                          type="button"
                          data-testid={`account-switch-${acct.id}`}
                          aria-pressed={isActive}
                          disabled={isAccountBusy || isUrlPinnedAccount}
                          onClick={() => {
                            setAccountNotice(null);
                            onSwitchAccount(acct.id);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-[7px] px-3 py-1 text-[12px] font-medium transition-colors ${
                            isActive
                              ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)] shadow-xs'
                              : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                          } disabled:opacity-60`}
                        >
                          {acct.isTest ? (
                            <FlaskConical className="h-3.5 w-3.5 text-[var(--lc-warn)]" />
                          ) : (
                            <User className="h-3.5 w-3.5" />
                          )}
                          <span>{acct.label}</span>
                          {isActive && <Check className="h-3 w-3" />}
                        </button>
                      );
                    })}
                  </div>

                  {onCreateAccount && !isUrlPinnedAccount && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const trimmed = newAccountLabel.trim();
                        if (!trimmed) return;
                        setIsAccountBusy(true);
                        setAccountNotice(null);
                        const res = await onCreateAccount(trimmed);
                        setIsAccountBusy(false);
                        if (res.ok) {
                          setNewAccountLabel('');
                          setAccountNotice(`Created and switched to "${trimmed}".`);
                        } else {
                          setAccountNotice(res.error || 'Could not create account.');
                        }
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={newAccountLabel}
                        onChange={(e) => setNewAccountLabel(e.target.value)}
                        placeholder="New account name..."
                        aria-label="New local account name"
                        className={`${INPUT_CLASS} w-[180px]`}
                      />
                      <button
                        type="submit"
                        disabled={!newAccountLabel.trim() || isAccountBusy}
                        className={SECONDARY_BTN_CLASS}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add Account</span>
                      </button>
                    </form>
                  )}
                </div>

                {accountNotice && (
                  <p className="mt-2.5 text-[12px] text-[var(--lc-ink2)]">{accountNotice}</p>
                )}
              </section>
            )}
          </div>
        </div>
      </div>

      <AvatarCropModal
        isOpen={Boolean(pendingCropImage)}
        imageSrc={pendingCropImage?.dataUrl ?? ''}
        fileName={pendingCropImage?.name ?? ''}
        onCancel={() => setPendingCropImage(null)}
        onConfirm={(croppedDataUrl) => {
          setPendingCropImage(null);
          onUpdateProfile({ avatarDataUrl: croppedDataUrl });
        }}
      />
    </div>
  );
};
