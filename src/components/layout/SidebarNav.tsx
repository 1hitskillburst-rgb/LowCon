import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Edit3,
  Folder,
  FolderPlus,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildProjectSessionGroups,
  DEFAULT_PROJECT_VISIBLE_SESSIONS,
  formatCompactRelativeAge,
} from '../../core/agentProjects';
import {
  LEFT_SIDEBAR_DEFAULT,
  LEFT_SIDEBAR_MAX,
  LEFT_SIDEBAR_MIN,
} from '../../core/sidebarLayout';
import { formatCompactTokens } from '../../core/tokenUsage';
import type { AgentProject, NavigationTab, Session } from '../../core/types';
import type { WorkspaceOverlayKind } from '../../core/workspaceOverlay';
import { LowConBrandLockup } from './LowConBrand';
import { SidebarResizeHandle } from './SidebarToggleIcons';
import { UserAvatar } from './UserAvatar';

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
  onTogglePinSession?: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  agentProjects?: AgentProject[];
  activeAgentProjectId?: string;
  onOpenCreateProject?: () => void;
  onNewSessionInProject?: (projectId: string) => void;
  onDeleteAgentProject?: (projectId: string) => void;
  username?: string;
  avatarDataUrl?: string;
  avatarColor?: string;
  accountBadgeLabel?: string;
  totalLifetimeTokens?: number;
  width?: number;
  onResizeWidth?: (width: number) => void;
  hideBrandHeader?: boolean;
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
  onTogglePinSession,
  onDeleteSession,
  agentProjects = [],
  activeAgentProjectId,
  onOpenCreateProject,
  onNewSessionInProject,
  onDeleteAgentProject,
  username,
  avatarDataUrl,
  avatarColor,
  accountBadgeLabel,
  totalLifetimeTokens = 0,
  width = LEFT_SIDEBAR_DEFAULT,
  onResizeWidth,
  hideBrandHeader = false,
}) => {
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [sessionSearch, setSessionSearch] = useState('');
  const [showProjectsMenu, setShowProjectsMenu] = useState(false);
  const [collapsedProjectIds, setCollapsedProjectIds] = useState<Set<string>>(() => new Set());
  const [expandedProjectIds, setExpandedProjectIds] = useState<Set<string>>(() => new Set());
  const projectsMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showProjectsMenu) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (projectsMenuRef.current && !projectsMenuRef.current.contains(event.target as Node)) {
        setShowProjectsMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowProjectsMenu(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showProjectsMenu]);

  const toggleProjectCollapsed = (groupId: string) => {
    setCollapsedProjectIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const toggleProjectExpanded = (groupId: string) => {
    setExpandedProjectIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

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
  const tabSessions = isAgentView ? agentSessions : chatSessions;
  const visibleSessions = useMemo(() => {
    const q = sessionSearch.trim().toLowerCase();
    const filtered = q
      ? tabSessions.filter((s) => {
          if (s.title.toLowerCase().includes(q)) return true;
          return s.messages.some((m) => m.content.toLowerCase().includes(q));
        })
      : tabSessions;
    return [...filtered].sort(
      (a, b) => Number(b.isPinned === true) - Number(a.isPinned === true),
    );
  }, [tabSessions, sessionSearch]);

  const projectGroups = useMemo(
    () =>
      isAgentView
        ? buildProjectSessionGroups({
            projects: agentProjects,
            agentSessions,
            searchQuery: sessionSearch,
          })
        : [],
    [isAgentView, agentProjects, agentSessions, sessionSearch],
  );

  const renderSessionRow = (session: Session, options?: { inProject?: boolean; showAge?: boolean }) => {
    const sessionKind = session.kind ?? 'chat';
    const isActive =
      session.id === activeSessionId &&
      ((sessionKind === 'agent' && currentTab === 'agent') ||
        (sessionKind === 'chat' && currentTab === 'chat'));
    const isGeneratingHere = generatingSessionId === session.id;
    const isPinned = session.isPinned === true;
    const relativeAge = options?.showAge
      ? formatCompactRelativeAge(session.updatedAt || session.createdAt)
      : '';
    return (
      <div
        key={session.id}
        data-testid={`sidebar-session-row-${session.id}`}
        className={`group relative flex items-center rounded-[9px] transition-colors ${
          isActive ? 'bg-[var(--lc-surface)] shadow-2xs' : 'hover:bg-[var(--lc-hover)]'
        }`}
      >
        {isActive && (
          <span
            aria-hidden="true"
            className="absolute top-1.5 bottom-1.5 left-1 w-[3px] rounded-full bg-[var(--lc-accent)]"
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
              className={`flex h-8 min-w-0 flex-1 items-center gap-1.5 pr-1.5 text-left text-[13px] ${
                options?.inProject ? 'pl-6' : 'pl-2.5'
              } ${
                isActive ? 'font-medium text-[var(--lc-surf-ink)]' : 'text-[var(--lc-side-ink2)]'
              }`}
              title={session.title}
            >
              {isPinned && (
                <Pin
                  aria-label="Pinned session"
                  className="h-3 w-3 shrink-0 text-[var(--lc-accent)]"
                />
              )}
              <span className="min-w-0 flex-1 truncate">{session.title}</span>
              {isGeneratingHere && (
                <span
                  aria-label="Generating response"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--lc-accent)]"
                />
              )}
              {relativeAge && !isGeneratingHere && (
                <span className="shrink-0 pl-1 text-[11px] font-normal text-[var(--lc-side-mute)] tabular-nums group-hover:hidden">
                  {relativeAge}
                </span>
              )}
            </button>
            {onTogglePinSession && (
              <button
                type="button"
                data-testid={`pin-session-${session.id}`}
                onClick={() => onTogglePinSession(session.id)}
                aria-label={
                  isPinned
                    ? `Unpin session ${session.title}`
                    : `Pin session ${session.title}`
                }
                title={isPinned ? 'Unpin session' : 'Pin session'}
                className="mr-0.5 hidden h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--lc-side-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-accent)] group-hover:flex focus:flex"
              >
                {isPinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
              </button>
            )}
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
            {tabSessions.length > 1 && (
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
  };

  const navItems: Array<{ id: NavigationTab; label: string; count?: number }> = [
    { id: 'chat', label: 'Chat', count: chatSessions.length },
    { id: 'agent', label: 'Agent', count: agentSessions.length },
    { id: 'library', label: 'Library' },
    { id: 'models', label: 'Servers' },
    { id: 'memory', label: 'Vault' },
  ];

  const trimmedUsername = username?.trim() ?? '';
  const displayName = trimmedUsername || 'Profile';
  const isProfileActive = activeOverlay === 'profile' || currentTab === 'profile';
  const isSettingsActive = activeOverlay === 'settings' || currentTab === 'settings';

  return (
    <aside
      aria-label="Workspace navigation"
      style={{ width: `${width}px` }}
      className={`relative flex h-full shrink-0 flex-col bg-[var(--lc-side)] text-[var(--lc-side-ink)] ${
        hideBrandHeader
          ? 'px-3 pt-1.5 pb-3'
          : 'border-r border-[var(--lc-line)] px-3.5 pt-5 pb-4'
      }`}
    >
      {/* Brand Header + New Conversation Action */}
      {!hideBrandHeader && <LowConBrandLockup />}
      <button
        type="button"
        data-testid="sidebar-new-session-button"
        onClick={onNewSession}
        className={`${hideBrandHeader ? '' : 'mt-4 '}flex h-9 w-full items-center gap-2 rounded-[10px] border border-[var(--lc-line)]/85 bg-[var(--lc-surface)]/45 px-3 text-left text-[13px] font-medium text-[var(--lc-side-ink)] transition-colors hover:bg-[var(--lc-hover)]`}
      >
        <Plus className="h-3.5 w-3.5 shrink-0 text-[var(--lc-side-ink2)]" />
        <span className="truncate">{isAgentView ? 'New Agent Task' : 'New Conversation'}</span>
      </button>

      {/* Primary Navigation Tabs */}
      <nav aria-label="Main sections" className="mt-3 flex flex-col gap-1">
        {navItems.map((item) => {
          const isSelected = currentTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isSelected ? 'page' : undefined}
              className={`flex h-[34px] w-full items-center justify-between rounded-[9px] border px-2.5 text-left text-[13.5px] transition-colors ${
                isSelected
                  ? 'border-[var(--lc-line)]/80 bg-[var(--lc-surface)]/75 font-semibold text-[var(--lc-side-ink)] shadow-2xs'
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

      {/* Recent Sessions / Agent Projects Section */}
      {isAgentView ? (
        <div className="relative mt-5 flex items-center justify-between" ref={projectsMenuRef}>
          <span
            data-testid="sidebar-projects-heading"
            className="text-[12px] font-semibold text-[var(--lc-side-ink2)]"
          >
            Projects
          </span>
          <button
            type="button"
            data-testid="projects-options-button"
            aria-label="Project options"
            aria-haspopup="menu"
            aria-expanded={showProjectsMenu}
            onClick={() => setShowProjectsMenu((prev) => !prev)}
            title="Project options"
            className={`inline-flex h-6 w-6 items-center justify-center rounded-[6px] transition-colors ${
              showProjectsMenu
                ? 'bg-[var(--lc-hover)] text-[var(--lc-side-ink)]'
                : 'text-[var(--lc-side-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-side-ink)]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>

          {showProjectsMenu && (
            <div
              role="menu"
              data-testid="projects-options-menu"
              className="absolute top-[calc(100%+4px)] right-0 z-30 min-w-[172px] rounded-[10px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] p-1 shadow-xl"
            >
              <button
                type="button"
                role="menuitem"
                data-testid="projects-create-new-option"
                onClick={() => {
                  setShowProjectsMenu(false);
                  onOpenCreateProject?.();
                }}
                className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12.5px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)]"
              >
                <FolderPlus className="h-3.5 w-3.5 shrink-0 text-[var(--lc-surf-ink2)]" />
                <span>Create New Project</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-5 flex items-center justify-between">
          <span className="text-[11px] font-bold tracking-wider text-[var(--lc-side-mute)]">
            RECENT SESSIONS
          </span>
        </div>
      )}

      <div className="mt-2 flex h-[30px] shrink-0 items-center gap-1.5 rounded-[8px] border border-[var(--lc-line)]/75 bg-[var(--lc-surface)]/45 px-2 focus-within:border-[var(--lc-accent)]/60">
        <Search className="h-3.5 w-3.5 shrink-0 text-[var(--lc-side-mute)]" />
        <input
          type="text"
          data-testid="sidebar-session-search"
          aria-label="Search sessions"
          value={sessionSearch}
          onChange={(e) => setSessionSearch(e.target.value)}
          placeholder="Search titles or messages..."
          className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--lc-side-ink)] placeholder:text-[var(--lc-side-mute)] focus:outline-none"
        />
        {sessionSearch && (
          <button
            type="button"
            data-testid="sidebar-session-search-clear"
            aria-label="Clear session search"
            onClick={() => setSessionSearch('')}
            className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[var(--lc-side-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-side-ink)]"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      <div className="mt-1.5 -mr-[10px] flex-1 space-y-1 overflow-y-auto [scrollbar-gutter:stable]">
        {isAgentView ? (
          projectGroups.length === 0 ? (
            <div className="px-2.5 py-4 text-center text-[12px] text-[var(--lc-side-mute)]">
              No matching sessions.
            </div>
          ) : (
            <div className="space-y-2.5 pb-1">
              {projectGroups.map((group) => {
                const showHeader = !group.isUnassigned || agentProjects.length > 0;
                const isCollapsed = showHeader && collapsedProjectIds.has(group.id);
                const isExpanded =
                  Boolean(sessionSearch.trim()) || expandedProjectIds.has(group.id);
                const hasMore =
                  group.sessions.length > DEFAULT_PROJECT_VISIBLE_SESSIONS;
                const displaySessions = isExpanded
                  ? group.sessions
                  : group.sessions.slice(0, DEFAULT_PROJECT_VISIBLE_SESSIONS);
                const remainingCount =
                  group.sessions.length - DEFAULT_PROJECT_VISIBLE_SESSIONS;
                const isActiveGroup =
                  !group.isUnassigned && activeAgentProjectId === group.id;

                return (
                  <div
                    key={group.id}
                    data-testid={
                      group.isUnassigned
                        ? 'sidebar-project-group-unassigned'
                        : `sidebar-project-group-${group.id}`
                    }
                    className="space-y-0.5"
                  >
                    {showHeader && (
                      <div className="group flex h-7 items-center gap-1 rounded-[7px] px-1.5 transition-colors hover:bg-[var(--lc-hover)]/70">
                        <button
                          type="button"
                          onClick={() => toggleProjectCollapsed(group.id)}
                          title={group.rootDir || group.name}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <Folder
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isActiveGroup
                                ? 'text-[var(--lc-accent)]'
                                : 'text-[var(--lc-side-mute)]'
                            }`}
                          />
                          <span
                            className={`min-w-0 flex-1 truncate text-[12.5px] font-medium ${
                              isActiveGroup
                                ? 'text-[var(--lc-side-ink)]'
                                : 'text-[var(--lc-side-ink2)]'
                            }`}
                          >
                            {group.name}
                          </span>
                        </button>
                        {!group.isUnassigned && onNewSessionInProject && (
                          <button
                            type="button"
                            data-testid={`project-new-task-${group.id}`}
                            aria-label={`New task in ${group.name}`}
                            title={`New task in ${group.name}`}
                            onClick={() => onNewSessionInProject(group.id)}
                            className="hidden h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--lc-side-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-side-ink)] group-hover:flex focus:flex"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        )}
                        {!group.isUnassigned && onDeleteAgentProject && (
                          <button
                            type="button"
                            data-testid={`project-remove-${group.id}`}
                            aria-label={`Remove project ${group.name}`}
                            title={`Remove project ${group.name}`}
                            onClick={() => onDeleteAgentProject(group.id)}
                            className="hidden h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--lc-side-mute)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-danger)] group-hover:flex focus:flex"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    )}

                    {!isCollapsed && (
                      <div className="space-y-0.5">
                        {displaySessions.length === 0 ? (
                          <div className="py-1 pl-6 text-[11.5px] text-[var(--lc-side-mute)]">
                            No tasks yet
                          </div>
                        ) : (
                          displaySessions.map((session) =>
                            renderSessionRow(session, {
                              inProject: showHeader,
                              showAge: true,
                            }),
                          )
                        )}
                        {hasMore && !sessionSearch.trim() && (
                          <button
                            type="button"
                            data-testid={`project-show-more-${group.id}`}
                            onClick={() => toggleProjectExpanded(group.id)}
                            className={`flex h-7 w-full items-center rounded-[7px] pr-2 text-left text-[12px] text-[var(--lc-side-mute)] transition-colors hover:bg-[var(--lc-hover)]/60 hover:text-[var(--lc-side-ink2)] ${
                              showHeader ? 'pl-6' : 'pl-2.5'
                            }`}
                          >
                            {isExpanded ? 'Show Less' : `Show ${remainingCount} More`}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : visibleSessions.length === 0 ? (
          <div className="px-2.5 py-4 text-center text-[12px] text-[var(--lc-side-mute)]">
            No matching sessions.
          </div>
        ) : (
          visibleSessions.map((session) => renderSessionRow(session))
        )}
      </div>

      {/* Bottom Profile & Settings Entry */}
      <div className="mt-3 flex items-stretch gap-1.5 border-t border-[var(--lc-line)]/65 pt-2.5">
        <button
          type="button"
          data-testid="sidebar-profile-button"
          onClick={() => onSelectTab('profile')}
          aria-current={isProfileActive ? 'page' : undefined}
          className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] border px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)] ${
            isProfileActive
              ? 'border-[var(--lc-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] shadow-2xs'
              : 'border-transparent bg-transparent text-[var(--lc-side-ink)] hover:bg-[var(--lc-hover)]'
          }`}
        >
          <UserAvatar
            username={trimmedUsername}
            avatarDataUrl={avatarDataUrl}
            avatarColor={avatarColor}
            size="sm"
            testId="sidebar-profile-avatar"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <div
                className={`truncate text-[13px] leading-tight font-semibold ${
                  isProfileActive ? 'text-[var(--lc-surf-ink)]' : 'text-[var(--lc-side-ink)]'
                }`}
              >
                {displayName}
              </div>
              {accountBadgeLabel && (
                <span
                  data-testid="sidebar-account-badge"
                  title={accountBadgeLabel}
                  className="shrink-0 rounded-[4px] bg-[var(--lc-warn)]/18 px-1 py-[1px] text-[9.5px] font-semibold text-[var(--lc-warn)] uppercase"
                >
                  {accountBadgeLabel.replace(/\s+ACCOUNT$/i, '')}
                </span>
              )}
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
          className={`flex w-10 shrink-0 items-center justify-center rounded-[10px] border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--lc-accent)] ${
            isSettingsActive
              ? 'border-[var(--lc-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] shadow-2xs'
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
