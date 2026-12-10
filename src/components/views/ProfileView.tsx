import React, { useMemo, useRef, useState } from 'react';
import { Check, FlaskConical, Plus, RotateCcw, Sparkles, Upload, User, Users, X } from 'lucide-react';
import { estimateTokensConservative } from '../../core/context';
import {
  IMAGE_FILE_UPLOAD_ACCEPT,
  isValidImageDataUrl,
  readImageFileForAvatarCrop,
} from '../../core/imageAttachments';
import { formatNumber } from '../../core/privacy';
import {
  AVATAR_BG_PRESETS,
  normalizeAvatarColor,
} from '../../core/theme';
import {
  buildRecentTokenHeatmapGrid,
  computeTokenUsageStats,
  formatCalendarTooltipText,
  formatCompactTokens,
  formatStreakDays,
  type CalendarDayCell,
} from '../../core/tokenUsage';
import type { WorkspaceAccountInfo } from '../../core/storage';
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
  const heatmapCardRef = useRef<HTMLDivElement | null>(null);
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
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between border-b border-[var(--lc-line)] px-6 py-3.5">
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
            className="flex h-8 w-8 items-center justify-center rounded-[7px] text-[var(--lc-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          onToggleLeftSidebar && (
            <LeftSidebarToggleButton open={leftSidebarOpen} onToggle={onToggleLeftSidebar} />
          )
        )}
      </header>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-7 py-6">
        <div className="mx-auto max-w-[1060px] space-y-5 pb-8">
          <div>
            <h1 className="text-[22px] font-bold tracking-tight text-[var(--lc-ink)]">
              Profile &amp; Token Usage
            </h1>
            <p className="mt-1 text-[13.5px] text-[var(--lc-ink2)]">
              Set the name local models address you by, add a custom system prompt, and track your
              daily and lifetime token usage locally.
            </p>
          </div>

          {onSwitchAccount && accounts.length > 0 && (
            <section
              data-testid="profile-accounts-section"
              className="rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-[var(--lc-surf-ink)]" />
                  <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">
                    Local Accounts &amp; Test Isolation
                  </h2>
                </div>
                {activeAccountId !== 'default' && onResetAccount && (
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
                        res.ok ? 'Reset account back to a fresh empty state.' : res.error || 'Reset failed.',
                      );
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[7px] border border-[var(--lc-danger)]/40 bg-[var(--lc-danger)]/10 px-2.5 py-1 text-[12px] font-medium text-[var(--lc-danger)] hover:bg-[var(--lc-danger)]/18 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset Empty State</span>
                  </button>
                )}
              </div>
              <p className="mt-1 text-[12.5px] text-[var(--lc-surf-mute)]">
                Your Personal account and the Test Account store chats, memory notes, files, and settings separately.
                {isUrlPinnedAccount ? ' This tab is pinned via URL query (?account=...).' : ''}
              </p>

              <div className="mt-3.5 flex flex-wrap gap-2">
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
                      className={`inline-flex items-center gap-2 rounded-[8px] border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                        isActive
                          ? 'border-[var(--lc-accent)] bg-[var(--lc-accent)]/12 text-[var(--lc-surf-ink)]'
                          : 'border-[var(--lc-surf-line)] bg-[var(--lc-bg)]/50 text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
                      } disabled:opacity-60`}
                    >
                      {acct.isTest ? (
                        <FlaskConical className="h-3.5 w-3.5 text-[var(--lc-warn)]" />
                      ) : (
                        <User className="h-3.5 w-3.5 text-[var(--lc-accent)]" />
                      )}
                      <span>{acct.label}</span>
                      {isActive && <Check className="h-3.5 w-3.5 text-[var(--lc-accent)]" />}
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
                  className="mt-3 flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    value={newAccountLabel}
                    onChange={(e) => setNewAccountLabel(e.target.value)}
                    placeholder="New local account name..."
                    aria-label="New local account name"
                    className="h-[34px] min-w-[200px] flex-1 rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)]/50 px-3 text-[12.5px] text-[var(--lc-surf-ink)] focus:border-[var(--lc-accent)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!newAccountLabel.trim() || isAccountBusy}
                    className="inline-flex h-[34px] items-center gap-1.5 rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 text-[12.5px] font-medium text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)] disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Account</span>
                  </button>
                </form>
              )}

              {accountNotice && (
                <p className="mt-2 text-[12px] text-[var(--lc-surf-ink2)]">{accountNotice}</p>
              )}
            </section>
          )}

          {/* 1. User Identity & Custom System Prompt */}
          <section className="rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-5 text-[var(--lc-surf-ink)]">
            <div className="flex items-center gap-2">
              <User className="h-4 w-4 text-[var(--lc-surf-ink)]" />
              <h2 className="text-[15px] font-bold text-[var(--lc-surf-ink)]">
                Identity &amp; Custom System Prompt
              </h2>
            </div>
            <p className="mt-1 text-[12.5px] text-[var(--lc-surf-mute)]">
              Stored locally in your workspace (and encrypted at rest when Vault is enabled).
            </p>

            <div className="mt-4 space-y-4">
              {/* Avatar Upload / Letter PFP & Background Color */}
              <div className="flex flex-wrap items-start gap-4 rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-bg)]/55 p-3.5">
                <UserAvatar
                  username={profile.username}
                  avatarDataUrl={profile.avatarDataUrl}
                  avatarColor={profile.avatarColor}
                  size="lg"
                  testId="profile-avatar-preview"
                />

                <div className="min-w-0 flex-1 space-y-2.5">
                  <div>
                    <div className="text-[12.5px] font-semibold text-[var(--lc-surf-ink)]">
                      Profile Picture
                    </div>
                    <p className="mt-0.5 text-[12px] text-[var(--lc-surf-mute)]">
                      {hasCustomAvatar
                        ? 'Using an uploaded local photo. Clear it to return to the letter avatar.'
                        : 'Using your letter avatar. Upload a photo or customize the badge background color.'}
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
                      className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1 text-[12px] font-semibold text-[var(--lc-surf-ink)] hover:bg-[var(--lc-surf-hover)]"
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
                        className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1 text-[12px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-danger)]"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Clear (letter avatar)</span>
                      </button>
                    )}
                  </div>

                  {!hasCustomAvatar && (
                    <div
                      data-testid="profile-avatar-color-controls"
                      className="flex flex-wrap items-center gap-2 pt-0.5"
                    >
                      <span className="text-[11.5px] font-medium text-[var(--lc-surf-ink2)]">
                        Letter background:
                      </span>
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
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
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
                          className="h-4 w-4 cursor-pointer rounded border-0 bg-transparent p-0"
                        />
                        <span>Custom</span>
                      </label>

                      {normalizedAvatarColor && (
                        <button
                          type="button"
                          data-testid="profile-avatar-color-reset"
                          onClick={() => onUpdateProfile({ avatarColor: undefined })}
                          className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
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
                      className="text-[11.5px] font-medium text-[var(--lc-danger)]"
                    >
                      {avatarError}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label
                  htmlFor="profile-username-input"
                  className="block text-[12.5px] font-semibold text-[var(--lc-surf-ink)]"
                >
                  Username
                </label>
                <p className="mt-0.5 text-[12px] text-[var(--lc-surf-mute)]">
                  The LLM is instructed to address you by this name, and your chat turns appear
                  under it.
                </p>
                <input
                  id="profile-username-input"
                  data-testid="profile-username-input"
                  type="text"
                  maxLength={64}
                  value={profile.username}
                  placeholder="Enter your name (e.g. Alex)"
                  onChange={(e) => onUpdateProfile({ username: e.target.value })}
                  className="mt-1.5 w-full max-w-[360px] rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[13px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
                />
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="profile-system-prompt-input"
                    className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--lc-surf-ink)]"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[var(--lc-accent)]" />
                    <span>Custom System Prompt</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <span
                      data-testid="profile-system-prompt-tokens"
                      className="text-[11.5px] font-medium text-[var(--lc-surf-mute)] tabular-nums"
                    >
                      ~{formatNumber(customPromptTokens)} tokens
                    </span>
                    {profile.customSystemPrompt.trim().length > 0 && (
                      <button
                        type="button"
                        onClick={() => onUpdateProfile({ customSystemPrompt: '' })}
                        className="rounded-[5px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <p className="mt-0.5 text-[12px] text-[var(--lc-surf-mute)]">
                  Appended to LowCon&apos;s core system instructions on every turn within your
                  prompt budget.
                </p>
                <textarea
                  id="profile-system-prompt-input"
                  data-testid="profile-system-prompt-input"
                  rows={4}
                  value={profile.customSystemPrompt}
                  placeholder="Optional persistent instructions (e.g. tone, preferred languages, formatting rules)..."
                  onChange={(e) => onUpdateProfile({ customSystemPrompt: e.target.value })}
                  className="mt-1.5 w-full rounded-[6px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3 py-2 text-[13px] leading-relaxed text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:border-[var(--lc-accent)] focus:outline-none"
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
            className="relative rounded-[12px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-6 text-[var(--lc-surf-ink)]"
          >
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
                  className={`pointer-events-none absolute z-30 -translate-x-1/2 rounded-[6px] border border-[var(--lc-surf-line)] bg-[#1B1E24] px-2.5 py-1 text-[11.5px] font-medium whitespace-nowrap text-white shadow-lg ${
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
                className="grid min-w-[540px] grid-cols-[repeat(26,minmax(0,1fr))] gap-[5px] sm:gap-[6px]"
              >
                {heatmapGrid.weeks.map((week, wIdx) => (
                  <div
                    key={week[0]?.dateKey ?? wIdx}
                    className="flex flex-col gap-[5px] sm:gap-[6px]"
                  >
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
                          className="block aspect-square w-full rounded-[5px] transition-[filter,transform] duration-150 hover:brightness-110 focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)] focus-visible:outline-none sm:rounded-[6px]"
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>

            {/* 4-Column Centered Stat Row */}
            <div
              data-testid="token-tracker-stats"
              className="mt-7 grid grid-cols-2 gap-y-5 sm:grid-cols-4 sm:gap-y-0 sm:divide-x sm:divide-[var(--lc-surf-line)]/55"
            >
              <div className="px-3 text-center">
                <div
                  data-testid="lifetime-tokens-value"
                  title={`${formatNumber(stats.lifetimeTokens)} tokens`}
                  className="text-[26px] leading-tight font-semibold tracking-tight text-[var(--lc-surf-ink)] tabular-nums sm:text-[28px]"
                >
                  {formatCompactTokens(stats.lifetimeTokens)}
                </div>
                <div className="mt-1.5 text-[13.5px] font-normal text-[var(--lc-surf-mute)]">
                  lifetime tokens
                </div>
              </div>

              <div className="px-3 text-center">
                <div
                  data-testid="peak-day-tokens-value"
                  title={
                    stats.peakDayDateKey
                      ? `${formatNumber(stats.peakDayTokens)} tokens on ${stats.peakDayDateKey}`
                      : 'No peak day recorded yet'
                  }
                  className="text-[26px] leading-tight font-semibold tracking-tight text-[var(--lc-surf-ink)] tabular-nums sm:text-[28px]"
                >
                  {formatCompactTokens(stats.peakDayTokens)}
                </div>
                <div className="mt-1.5 text-[13.5px] font-normal text-[var(--lc-surf-mute)]">
                  peak day
                </div>
              </div>

              <div className="px-3 text-center">
                <div
                  data-testid="current-streak-value"
                  className="text-[26px] leading-tight font-semibold tracking-tight text-[var(--lc-surf-ink)] tabular-nums sm:text-[28px]"
                >
                  {formatStreakDays(stats.currentStreakDays)}
                </div>
                <div className="mt-1.5 text-[13.5px] font-normal text-[var(--lc-surf-mute)]">
                  current streak
                </div>
              </div>

              <div className="px-3 text-center">
                <div
                  data-testid="longest-streak-value"
                  className="text-[26px] leading-tight font-semibold tracking-tight text-[var(--lc-surf-ink)] tabular-nums sm:text-[28px]"
                >
                  {formatStreakDays(stats.longestStreakDays)}
                </div>
                <div className="mt-1.5 text-[13.5px] font-normal text-[var(--lc-surf-mute)]">
                  longest streak
                </div>
              </div>
            </div>
          </section>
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

