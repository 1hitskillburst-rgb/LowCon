import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Globe,
  RotateCw,
  Terminal,
  X,
} from 'lucide-react';
import {
  FILE_PREVIEW_DEFAULT_WIDTH,
  FILE_PREVIEW_MAX_WIDTH,
  FILE_PREVIEW_MIN_WIDTH,
} from '../../core/sidebarLayout';
import type { LiveWebAppSession } from '../../core/types';
import { SidebarResizeHandle } from '../layout/SidebarToggleIcons';

export const WEBAPP_PANEL_DEFAULT_WIDTH = FILE_PREVIEW_DEFAULT_WIDTH;
export const WEBAPP_PANEL_MIN_WIDTH = FILE_PREVIEW_MIN_WIDTH;
export const WEBAPP_PANEL_MAX_WIDTH = FILE_PREVIEW_MAX_WIDTH;

interface WebAppPreviewPanelProps {
  app: LiveWebAppSession;
  onRestart?: (app: LiveWebAppSession) => void;
  onClose?: (id: string) => void;
}

function normalizePathInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '/';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export const WebAppPreviewPanel: React.FC<WebAppPreviewPanelProps> = ({
  app,
  onRestart,
  onClose,
}) => {
  const [pathDraft, setPathDraft] = useState(app.entryPath || '/');
  const [activePath, setActivePath] = useState(app.entryPath || '/');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isFrameLoading, setIsFrameLoading] = useState(true);
  const [showLogs, setShowLogs] = useState(false);
  const logsEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setPathDraft(app.entryPath || '/');
    setActivePath(app.entryPath || '/');
    setReloadNonce(0);
    setIsFrameLoading(true);
  }, [app.id, app.entryPath, app.url]);

  useEffect(() => {
    if (showLogs) {
      logsEndRef.current?.scrollIntoView({ block: 'end' });
    }
  }, [showLogs, app.logs.length]);

  const targetUrl = `${app.baseUrl}${activePath}`;

  const triggerReload = (nextPath?: string) => {
    if (nextPath !== undefined) {
      setPathDraft(nextPath);
      setActivePath(nextPath);
    }
    setIsFrameLoading(true);
    setReloadNonce((n) => n + 1);
  };

  const handleNavigateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    triggerReload(normalizePathInput(pathDraft));
  };

  const isRunning = app.status === 'running' || app.status === 'starting';

  return (
    <div
      data-testid="webapp-preview-panel"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--lc-bg)]"
    >
      {/* LowCon-consistent Address & Action Row */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-[var(--lc-panel-line)]/75 bg-[var(--lc-panel)] px-3 py-2">
        <span
          title={
            isRunning
              ? `Running on ${app.baseUrl}`
              : app.error || 'Server stopped'
          }
          className={`inline-flex shrink-0 items-center gap-1 rounded-[6px] border px-2 py-1 font-mono text-[11px] font-semibold tabular-nums ${
            isRunning
              ? 'border-[var(--lc-success)]/30 bg-[var(--lc-success)]/12 text-[var(--lc-success)]'
              : 'border-[var(--lc-danger)]/30 bg-[var(--lc-danger)]/12 text-[var(--lc-danger)]'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              app.status === 'starting'
                ? 'bg-[var(--lc-warn)] animate-pulse'
                : isRunning
                  ? 'bg-[var(--lc-success)]'
                  : 'bg-[var(--lc-danger)]'
            }`}
          />
          <span>:{app.port}</span>
        </span>

        <form
          onSubmit={handleNavigateSubmit}
          className="flex min-w-0 flex-1 items-center rounded-[7px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-2.5 py-1 text-[12px] font-mono text-[var(--lc-surf-ink)] focus-within:border-[var(--lc-accent)]"
        >
          <input
            type="text"
            aria-label="Localhost path"
            data-testid="webapp-preview-path-input"
            title={targetUrl}
            value={pathDraft}
            onChange={(e) => setPathDraft(e.target.value)}
            className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-[var(--lc-surf-ink)] focus:outline-none"
          />
        </form>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="webapp-preview-reload"
            onClick={() => triggerReload()}
            title="Reload preview"
            aria-label="Reload preview"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[7px] text-[var(--lc-panel-ink2)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]"
          >
            <RotateCw className={`h-3.5 w-3.5 ${isFrameLoading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            data-testid="webapp-preview-logs-toggle"
            aria-pressed={showLogs}
            onClick={() => setShowLogs((prev) => !prev)}
            title={showLogs ? 'Hide server logs' : 'Show server logs'}
            aria-label={showLogs ? 'Hide server logs' : 'Show server logs'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-[7px] transition-colors ${
              showLogs
                ? 'bg-[var(--lc-accent)]/14 text-[var(--lc-accent)]'
                : 'text-[var(--lc-panel-ink2)] hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            data-testid="webapp-preview-open-external"
            onClick={() => window.open(targetUrl, '_blank', 'noopener,noreferrer')}
            title={`Open ${targetUrl} in browser`}
            aria-label="Open in browser"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[7px] text-[var(--lc-panel-ink2)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Live App Viewport */}
      <div className="relative min-h-0 flex-1 bg-white">
        {!isRunning && (
          <div
            data-testid="webapp-preview-stopped-banner"
            className="flex items-center justify-between gap-2 border-b border-[var(--lc-danger)]/30 bg-[var(--lc-danger)]/10 px-3 py-1.5 text-[11.5px] text-[var(--lc-danger)]"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {app.error || `Server stopped${app.exitCode != null ? ` (exit ${app.exitCode})` : ''}.`}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {onRestart && (
                <button
                  type="button"
                  data-testid="webapp-preview-restart"
                  onClick={() => onRestart(app)}
                  className="rounded-[6px] bg-[var(--lc-accent)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                >
                  Restart
                </button>
              )}
              {onClose && (
                <button
                  type="button"
                  onClick={() => onClose(app.id)}
                  className="rounded-[6px] border border-[var(--lc-danger)]/35 px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--lc-danger)]/15"
                >
                  Close
                </button>
              )}
            </div>
          </div>
        )}

        <iframe
          key={`${app.id}-${reloadNonce}`}
          data-testid={`webapp-preview-iframe-${app.id}`}
          title={app.title}
          src={targetUrl}
          onLoad={() => setIsFrameLoading(false)}
          style={{ colorScheme: 'light' }}
          sandbox="allow-scripts allow-forms allow-same-origin allow-modals allow-popups allow-downloads allow-pointer-lock"
          className="h-full w-full border-0 bg-white"
        />
      </div>

      {/* Collapsible Server Output Drawer */}
      {showLogs && (
        <div
          data-testid="webapp-preview-logs"
          className="max-h-40 shrink-0 overflow-y-auto border-t border-[var(--lc-panel-line)] bg-[var(--lc-code-bg)] px-3 py-2 font-mono text-[11px] leading-relaxed text-[var(--lc-code-text)]"
        >
          {app.logs.length === 0 ? (
            <div className="text-[var(--lc-code-mute)]">(no server output yet)</div>
          ) : (
            app.logs.map((line, idx) => (
              <div key={idx} className="break-words whitespace-pre-wrap">
                {line}
              </div>
            ))
          )}
          <div ref={logsEndRef} />
        </div>
      )}
    </div>
  );
};

interface WebAppSidebarPanelProps {
  webApps: LiveWebAppSession[];
  activeWebAppId: string | null;
  onSelectWebApp: (id: string) => void;
  onCloseWebApp: (id: string) => void;
  onRestartWebApp?: (app: LiveWebAppSession) => void;
  width?: number;
  onResizeWidth?: (width: number) => void;
  fullWidth?: boolean;
  hidden?: boolean;
}

export const WebAppSidebarPanel: React.FC<WebAppSidebarPanelProps> = ({
  webApps,
  activeWebAppId,
  onSelectWebApp,
  onCloseWebApp,
  onRestartWebApp,
  width = WEBAPP_PANEL_DEFAULT_WIDTH,
  onResizeWidth,
  fullWidth = false,
  hidden = false,
}) => {
  if (webApps.length === 0) return null;

  const activeWebApp =
    webApps.find((w) => w.id === activeWebAppId) ?? webApps[webApps.length - 1];

  return (
    <aside
      aria-label="Live localhost web app sidebar"
      data-testid="webapp-sidebar-panel"
      style={fullWidth ? undefined : { width: `${width}px`, maxWidth: '62%' }}
      className={
        hidden
          ? 'hidden'
          : `lowcon-sidebar-slide-in-right relative flex h-full min-w-0 shrink-0 flex-col overflow-hidden bg-[var(--lc-panel)] text-[var(--lc-panel-ink)] ${
              fullWidth
                ? 'w-full'
                : 'rounded-[14px] border border-[var(--lc-panel-line)]/80 shadow-xs'
            }`
      }
    >
      {/* LowCon-matched Chrome-style Tab Strip */}
      <div
        role="tablist"
        aria-label="Running localhost web apps"
        data-testid="webapp-chrome-tabstrip"
        className="flex shrink-0 items-end gap-1 overflow-x-auto border-b border-[var(--lc-panel-line)]/75 bg-[var(--lc-bg)]/45 px-2.5 pt-2 select-none"
      >
        {webApps.map((app) => {
          const isSelected = activeWebApp?.id === app.id;
          return (
            <div
              key={app.id}
              role="tab"
              aria-selected={isSelected}
              data-testid={`webapp-chrome-tab-${app.id}`}
              className={`group relative flex max-w-[210px] min-w-[100px] shrink-0 items-center gap-1.5 rounded-t-[8px] pl-2.5 pr-1.5 transition-colors ${
                isSelected
                  ? 'z-10 -mb-px h-[30px] border border-b-0 border-[var(--lc-panel-line)]/80 bg-[var(--lc-panel)] text-[var(--lc-panel-ink)]'
                  : 'mb-[1px] h-[28px] border border-transparent text-[var(--lc-panel-mute)] hover:bg-[var(--lc-hover)]/60 hover:text-[var(--lc-panel-ink)]'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectWebApp(app.id)}
                title={`${app.title} (${app.url})`}
                className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left"
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    app.status === 'running'
                      ? 'bg-[var(--lc-success)]'
                      : app.status === 'starting'
                        ? 'bg-[var(--lc-warn)] animate-pulse'
                        : 'bg-[var(--lc-danger)]'
                  }`}
                />
                <Globe
                  className={`h-3.5 w-3.5 shrink-0 ${
                    isSelected ? 'text-[var(--lc-accent)]' : 'opacity-70'
                  }`}
                />
                <span className="truncate text-[12px] font-semibold">{app.title}</span>
              </button>

              <button
                type="button"
                data-testid={`webapp-chrome-tab-close-${app.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseWebApp(app.id);
                }}
                title={`Close ${app.title} and stop server`}
                aria-label={`Close ${app.title} and stop server`}
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] text-[var(--lc-panel-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-danger)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Connected Omnibox + Iframe Container */}
      <div className="flex min-h-0 flex-1 flex-col bg-[var(--lc-panel)]">
        {webApps.map((app) => {
          const isShown = activeWebApp?.id === app.id;
          return (
            <div
              key={app.id}
              className={isShown ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
            >
              <WebAppPreviewPanel
                app={app}
                onRestart={onRestartWebApp}
                onClose={onCloseWebApp}
              />
            </div>
          );
        })}
      </div>

      {!fullWidth && onResizeWidth && (
        <SidebarResizeHandle
          side="right"
          width={width}
          minWidth={WEBAPP_PANEL_MIN_WIDTH}
          maxWidth={WEBAPP_PANEL_MAX_WIDTH}
          defaultWidth={WEBAPP_PANEL_DEFAULT_WIDTH}
          onResize={onResizeWidth}
        />
      )}
    </aside>
  );
};
