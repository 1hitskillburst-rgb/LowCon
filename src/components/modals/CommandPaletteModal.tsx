import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Brain,
  Download,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Pin,
  Plus,
  Search,
  Server,
  Settings,
  User,
  X,
} from 'lucide-react';
import type { NavigationTab, Session } from '../../core/types';

export interface CommandPaletteAction {
  id: string;
  label: string;
  group: 'Actions' | 'Navigate' | 'Sessions';
  hint?: string;
  keywords?: string;
  isPinned?: boolean;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  sessions: Session[];
  activeSessionId: string;
  currentTab: NavigationTab;
  onSelectSession: (sessionId: string) => void;
  onSelectTab: (tab: NavigationTab) => void;
  onNewChat: () => void;
  onNewAgentTask: () => void;
  onToggleLeftSidebar: () => void;
  onToggleRightSidebar: () => void;
  onExportBackup?: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  onClose,
  sessions,
  activeSessionId,
  currentTab,
  onSelectSession,
  onSelectTab,
  onNewChat,
  onNewAgentTask,
  onToggleLeftSidebar,
  onToggleRightSidebar,
  onExportBackup,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const allItems = useMemo<CommandPaletteAction[]>(() => {
    const actions: CommandPaletteAction[] = [
      {
        id: 'act-new-chat',
        label: 'New Conversation',
        group: 'Actions',
        hint: 'Ctrl+N',
        keywords: 'new chat session create',
        icon: Plus,
        onSelect: onNewChat,
      },
      {
        id: 'act-new-agent',
        label: 'New Agent Task',
        group: 'Actions',
        keywords: 'new agent coding task create',
        icon: Bot,
        onSelect: onNewAgentTask,
      },
      {
        id: 'act-toggle-left',
        label: 'Toggle Left Sidebar',
        group: 'Actions',
        hint: 'Ctrl+B',
        keywords: 'sidebar navigation hide show',
        icon: PanelLeft,
        onSelect: onToggleLeftSidebar,
      },
      {
        id: 'act-toggle-right',
        label: 'Toggle Right Sidebar',
        group: 'Actions',
        keywords: 'context files preview sidebar hide show',
        icon: PanelRight,
        onSelect: onToggleRightSidebar,
      },
    ];
    if (onExportBackup) {
      actions.push({
        id: 'act-export-backup',
        label: 'Export Workspace Backup (.json)',
        group: 'Actions',
        keywords: 'export backup json download save',
        icon: Download,
        onSelect: onExportBackup,
      });
    }

    const nav: CommandPaletteAction[] = [
      {
        id: 'nav-chat',
        label: 'Go to Chat',
        group: 'Navigate',
        hint: currentTab === 'chat' ? 'Current' : undefined,
        keywords: 'chat conversations',
        icon: MessageSquare,
        onSelect: () => onSelectTab('chat'),
      },
      {
        id: 'nav-agent',
        label: 'Go to Agent',
        group: 'Navigate',
        hint: currentTab === 'agent' ? 'Current' : undefined,
        keywords: 'agent coding workspace',
        icon: Bot,
        onSelect: () => onSelectTab('agent'),
      },
      {
        id: 'nav-models',
        label: 'Go to Servers',
        group: 'Navigate',
        keywords: 'servers models gguf lm studio ollama',
        icon: Server,
        onSelect: () => onSelectTab('models'),
      },
      {
        id: 'nav-memory',
        label: 'Go to Vault',
        group: 'Navigate',
        keywords: 'vault memory notes rules pinned graph links',
        icon: Brain,
        onSelect: () => onSelectTab('memory'),
      },
      {
        id: 'nav-settings',
        label: 'Open Settings',
        group: 'Navigate',
        hint: 'Ctrl+,',
        keywords: 'settings preferences theme vault backup',
        icon: Settings,
        onSelect: () => onSelectTab('settings'),
      },
      {
        id: 'nav-profile',
        label: 'Open Profile',
        group: 'Navigate',
        keywords: 'profile account usage tokens',
        icon: User,
        onSelect: () => onSelectTab('profile'),
      },
    ];

    const sortedSessions = [...sessions].sort((a, b) => {
      const pinDiff = Number(b.isPinned === true) - Number(a.isPinned === true);
      if (pinDiff !== 0) return pinDiff;
      return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
    });

    const sessionItems: CommandPaletteAction[] = sortedSessions.map((session) => {
      const isAgent = session.kind === 'agent';
      const snippet = session.messages
        .slice(0, 6)
        .map((m) => m.content)
        .join(' ')
        .slice(0, 400);
      return {
        id: `sess-${session.id}`,
        label: session.title,
        group: 'Sessions',
        hint:
          session.id === activeSessionId
            ? 'Active'
            : `${isAgent ? 'Agent' : 'Chat'} · ${session.messages.length}`,
        keywords: `${session.title} ${isAgent ? 'agent' : 'chat'} ${snippet}`,
        isPinned: session.isPinned === true,
        icon: isAgent ? Bot : MessageSquare,
        onSelect: () => onSelectSession(session.id),
      };
    });

    return [...actions, ...nav, ...sessionItems];
  }, [
    sessions,
    activeSessionId,
    currentTab,
    onSelectSession,
    onSelectTab,
    onNewChat,
    onNewAgentTask,
    onToggleLeftSidebar,
    onToggleRightSidebar,
    onExportBackup,
  ]);

  const filteredItems = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return allItems;
    return allItems.filter((item) => {
      const haystack = `${item.label} ${item.group} ${item.keywords ?? ''}`.toLowerCase();
      return haystack.includes(needle);
    });
  }, [allItems, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-palette-idx="${activeIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) return null;

  const runItem = (item: CommandPaletteAction | undefined) => {
    if (!item) return;
    onClose();
    item.onSelect();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filteredItems.length === 0 ? 0 : (prev + 1) % filteredItems.length,
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filteredItems.length === 0 ? 0 : (prev - 1 + filteredItems.length) % filteredItems.length,
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      runItem(filteredItems[activeIndex]);
    }
  };

  let lastGroup = '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      data-testid="command-palette-modal"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-[12vh] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="lowcon-overlay-panel flex max-h-[68vh] w-full max-w-[540px] flex-col overflow-hidden rounded-[14px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] text-[var(--lc-surf-ink)] shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-[var(--lc-surf-line)]/80 px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[var(--lc-surf-mute)]" />
          <input
            ref={inputRef}
            type="text"
            data-testid="command-palette-input"
            aria-label="Search commands and sessions"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search chats, agent tasks, or actions..."
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--lc-surf-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div ref={listRef} className="flex-1 overflow-y-auto p-1.5">
          {filteredItems.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12.5px] text-[var(--lc-surf-mute)]">
              No matching commands or sessions.
            </div>
          ) : (
            filteredItems.map((item, idx) => {
              const showHeader = item.group !== lastGroup;
              lastGroup = item.group;
              const Icon = item.icon;
              const isSelected = idx === activeIndex;
              return (
                <React.Fragment key={item.id}>
                  {showHeader && (
                    <div className="px-2.5 pt-2 pb-1 text-[10.5px] font-bold tracking-wider text-[var(--lc-surf-mute)] uppercase">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    data-palette-idx={idx}
                    data-testid={`command-palette-item-${item.id}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => runItem(item)}
                    className={`flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left text-[13px] transition-colors ${
                      isSelected
                        ? 'bg-[var(--lc-accent)]/12 text-[var(--lc-surf-ink)]'
                        : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)]'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isSelected ? 'text-[var(--lc-accent)]' : 'text-[var(--lc-surf-mute)]'
                      }`}
                    />
                    <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                    {item.isPinned && (
                      <Pin className="h-3 w-3 shrink-0 text-[var(--lc-accent)]" />
                    )}
                    {item.hint && (
                      <span className="shrink-0 rounded-[5px] bg-[var(--lc-panel)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--lc-panel-mute)]">
                        {item.hint}
                      </span>
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--lc-surf-line)]/70 bg-[var(--lc-panel)]/55 px-3.5 py-1.5 text-[11px] text-[var(--lc-surf-mute)]">
          <span>↑↓ Navigate · Enter Select · Esc Close</span>
          <span>Ctrl/Cmd+K</span>
        </div>
      </div>
    </div>
  );
};
