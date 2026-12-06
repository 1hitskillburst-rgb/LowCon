import React, { useState } from 'react';
import { Edit3, Plus, Settings, Trash2, User } from 'lucide-react';
import { safeTruncateChars } from '../../core/privacy';
import {
  LEFT_SIDEBAR_DEFAULT,
  LEFT_SIDEBAR_MAX,
  LEFT_SIDEBAR_MIN,
} from '../../core/sidebarLayout';
import { formatCompactTokens } from '../../core/tokenUsage';
import type { NavigationTab, Session } from '../../core/types';
import type { WorkspaceOverlayKind } from '../../core/workspaceOverlay';
import { LowConBrandLockup } from './LowConBrand';
import { SidebarResizeHandle } from './SidebarToggleIcons';

interface SidebarNavProps {
  currentTab: NavigationTab;
  activeOverlay?: WorkspaceOverlayKind | null;
  onSelectTab: (tab: NavigationTab) => void;
  sessions: Session[];
  activeSessionId: string;
  generatingSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onNewSession: () => void;
  onRenameSession?: (sessionId: string, nextTitle: string) => void;
  onDeleteSession: (sessionId: string) => void;
  username?: string;
  totalLifetimeTokens?: number;
  width?: number;
  onResizeWidth?: (width: number) => void;
}

export const SidebarNav: React.FC<SidebarNavProps> = ({
  currentTab,
  activeOverlay = null,
  onSelectTab,
  sessions,
  activeSessionId,
  generatingSessionId,
  onSelectSession,
  onNewSession,
  onRenameSession,
  onDeleteSession,
  username,
  totalLifetimeTokens = 0,
  width = LEFT_SIDEBAR_DEFAULT,
  onResizeWidth,
}) => {
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');

  const commitSessionRename = () => {
    if (!editingSessionId) return;
    const trimmed = titleDraft.trim();
    if (trimmed && onRenameSession) {
      onRenameSession(editingSessionId, trimmed);
    }
    setEditingSessionId(null);
    setTitleDraft('');
  };

  const isAgentView = currentTab === 'agent';
  const chatSessions = sessions.filter((s) => (s.kind ?? 'chat') === 'chat');
  const agentSessions = sessions.filter((s) => s.kind === 'agent');
  const visibleSessions = isAgentView ? agentSessions : chatSessions;

  const navItems: Array<{ id: NavigationTab; label: string; count?: number }> = [
    { id: 'chat', label: 'Chat', count: chatSessions.length },
    { id: 'agent', label: 'Agent', count: agentSessions.length },
    { id: 'models', label: 'Models' },
    { id: 'memory', label: 'Memory' },
  ];

  const trimmedUsername = username?.trim() ?? '';
  const displayName = trimmedUsername || 'Profile';
  const displayInitial = trimmedUsername ? Array.from(trimmedUsername)[0].toUpperCase() : null;
  const isProfileActive = activeOverlay === 'profile' || currentTab === 'profile';
  const isSettingsActive = activeOverlay === 'settings' || currentTab === 'settings';

  return (
    <aside
      aria-label="Workspace navigation"
      style={{ width: `${width}px` }}
      className="relative flex h-full shrink-0 flex-col border-r border-[var(--lc-line)] bg-[var(--lc-side)] px-3.5 pt-5 pb-4 text-[var(--lc-side-ink)]"
    >
      {/* Brand Header */}
      <LowConBrandLockup />

      {/* Primary Navigation Tabs */}
      <nav aria-label="Main sections" className="mt-5 flex flex-col gap-1">
        {navItems.map((item) => {
          const isSelected = currentTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isSelected ? 'page' : undefined}
              className={`flex h-[34px] w-full items-center justify-between rounded-[6px] border px-2.5 text-left text-[14px] transition-colors ${
                isSelected
                  ? 'border-[var(--lc-active-pill-bg)] bg-transparent font-semibold text-[var(--lc-side-ink)]'
                  : 'border-transparent bg-transparent text-[var(--lc-side-ink2)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-side-ink)]'
              }`}
            >
              <span>{item.label}</span>
              {typeof item.count === 'number' && (
                <span
                  className={`text-[12.5px] ${
                    isSelected ? 'text-[var(--lc-side-ink2)]' : 'text-[var(--lc-side-mute)]'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Recent Sessions Section */}
      <div className="mt-6 flex items-center justify-between">
        <span className="text-[11px] font-bold tracking-wider text-[var(--lc-side-mute)]">
          {isAgentView ? 'AGENT SESSIONS' : 'RECENT SESSIONS'}
        </span>
        <button
          type="button"
          onClick={onNewSession}
          aria-label={isAgentView ? 'Start new agent session' : 'Start new chat session'}
          title={isAgentView ? 'Start new agent session' : 'Start new chat session'}
          className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--lc-side-ink2)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-side-ink)]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-1.5 flex-1 space-y-1 overflow-y-auto pr-0.5">
        {visibleSessions.map((session) => {
          const sessionKind = session.kind ?? 'chat';
          const isActive =
            session.id === activeSessionId &&
            ((sessionKind === 'agent' && currentTab === 'agent') ||
              (sessionKind === 'chat' && currentTab === 'chat'));
          const isGeneratingHere = generatingSessionId === session.id;
          return (
            <div
              key={session.id}
              className={`group relative flex items-center rounded-[6px] transition-colors ${
                isActive ? 'bg-[var(--lc-surface)]' : 'hover:bg-[var(--lc-hover)]'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 bottom-0 left-0 w-[3px] rounded-l-[6px] bg-[var(--lc-accent)]"
                />
              )}
              {editingSessionId === session.id ? (
                <input
                  type="text"
                  autoFocus
                  data-testid={`rename-session-input-${session.id}`}
                  aria-label="Edit session title"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitSessionRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitSessionRename();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setEditingSessionId(null);
                      setTitleDraft('');
                    }
                  }}
                  className="mx-1.5 my-1 h-6 min-w-0 flex-1 rounded-[4px] border border-[var(--lc-accent)] bg-[var(--lc-surface)] px-2 text-[12.5px] text-[var(--lc-surf-ink)] focus:outline-none"
                />
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onSelectSession(session.id)}
                    onDoubleClick={() => {
                      if (!onRenameSession) return;
                      setEditingSessionId(session.id);
                      setTitleDraft(session.title);
                    }}
                    className={`flex h-8 flex-1 items-center gap-1.5 truncate pr-2 pl-2.5 text-left text-[13px] ${
                      isActive ? 'font-medium text-[var(--lc-surf-ink)]' : 'text-[var(--lc-side-ink2)]'
                    }`}
                    title={session.title}
                  >
                    <span className="truncate">{safeTruncateChars(session.title, 22)}</span>
                    {isGeneratingHere && (
                      <span
                        aria-label="Generating response"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--lc-accent)]"
                      />
                    )}
                  </button>
                  {onRenameSession && (
                    <button
                      type="button"
                      data-testid={`rename-session-${session.id}`}
                      onClick={() => {
                        setEditingSessionId(session.id);
                        setTitleDraft(session.title);
                      }}
                      aria-label={`Rename session ${session.title}`}
                      title="Rename session"
                      className="mr-0.5 hidden h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--lc-side-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-side-ink)] group-hover:flex focus:flex"
                    >
                      <Edit3 className="h-3 w-3" />
                    </button>
                  )}
                  {visibleSessions.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteSession(session.id)}
                      aria-label={`Delete session ${session.title}`}
                      title="Delete session"
                      className="mr-1 hidden h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--lc-side-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-danger)] group-hover:flex focus:flex"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom Profile & Settings Entry */}
      <div className="mt-3 flex items-stretch gap-1.5 border-t border-[var(--lc-line)] pt-2.5">
        <button
          type="button"
          data-testid="sidebar-profile-button"
          onClick={() => onSelectTab('profile')}
          aria-current={isProfileActive ? 'page' : undefined}
          className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-[7px] border px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)] ${
            isProfileActive
              ? 'border-[var(--lc-active-pill-bg)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)]'
              : 'border-transparent bg-transparent text-[var(--lc-side-ink)] hover:bg-[var(--lc-hover)]'
          }`}
        >
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--lc-accent)] text-[12px] font-bold text-[var(--lc-accent-contrast)]"
          >
            {displayInitial ?? <User className="h-3.5 w-3.5" />}
          </span>
          <div className="min-w-0 flex-1">
            <div
              className={`truncate text-[13px] leading-tight font-semibold ${
                isProfileActive ? 'text-[var(--lc-surf-ink)]' : 'text-[var(--lc-side-ink)]'
              }`}
            >
              {displayName}
            </div>
            <div
              className={`truncate text-[11px] leading-tight tabular-nums ${
                isProfileActive ? 'text-[var(--lc-surf-mute)]' : 'text-[var(--lc-side-mute)]'
              }`}
            >
              {formatCompactTokens(totalLifetimeTokens)} tokens lifetime
            </div>
          </div>
        </button>

        <button
          type="button"
          data-testid="sidebar-settings-button"
          onClick={() => onSelectTab('settings')}
          aria-label="Settings"
          title="Settings"
          aria-current={isSettingsActive ? 'page' : undefined}
          className={`flex w-10 shrink-0 items-center justify-center rounded-[7px] border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)] ${
            isSettingsActive
              ? 'border-[var(--lc-active-pill-bg)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)]'
              : 'border-transparent bg-transparent text-[var(--lc-side-ink2)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-side-ink)]'
          }`}
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {onResizeWidth && (
        <SidebarResizeHandle
          side="left"
          width={width}
          minWidth={LEFT_SIDEBAR_MIN}
          maxWidth={LEFT_SIDEBAR_MAX}
          defaultWidth={LEFT_SIDEBAR_DEFAULT}
          onResize={onResizeWidth}
        />
      )}
    </aside>
  );
};
