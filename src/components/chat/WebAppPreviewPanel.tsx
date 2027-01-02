import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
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
import type { LiveWebAppSession, WebAppConsoleEntry } from '../../core/types';
import { SidebarResizeHandle } from '../layout/SidebarToggleIcons';

export const WEBAPP_PANEL_DEFAULT_WIDTH = FILE_PREVIEW_DEFAULT_WIDTH;
export const WEBAPP_PANEL_MIN_WIDTH = FILE_PREVIEW_MIN_WIDTH;
export const WEBAPP_PANEL_MAX_WIDTH = FILE_PREVIEW_MAX_WIDTH;

interface WebAppPreviewPanelProps {
  app: LiveWebAppSession;
  onRestart?: (app: LiveWebAppSession) => void;
  onClose?: (id: string) => void;
  onConsoleEntry?: (id: string, entry: WebAppConsoleEntry) => void;
  onClearConsole?: (id: string) => void;
}

function normalizePathInput(raw: string, baseUrl?: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '/';
  if (baseUrl && trimmed.startsWith(baseUrl)) {
    const rest = trimmed.slice(baseUrl.length).trim();
    if (!rest) return '/';
    return rest.startsWith('/') ? rest : `/${rest}`;
  }
  const hostPortMatch = trimmed.match(/^(?:https?:\/\/)?(?:127\.0\.0\.1|localhost)(?::\d+)?(\/.*)?$/i);
  if (hostPortMatch) {
    return hostPortMatch[1] || '/';
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

function getDisplayOrigin(app: LiveWebAppSession): string {
  try {
    const parsed = new URL(app.baseUrl);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return `http://${app.host}:${app.port}`;
  }
}

export const WebAppPreviewPanel: React.FC<WebAppPreviewPanelProps> = ({
  app,
  onRestart,
  onClose,
  onConsoleEntry,
  onClearConsole,
}) => {
  const initialPath = app.entryPath || '/';
  const [pathDraft, setPathDraft] = useState(initialPath);
  const [history, setHistory] = useState<string[]>([initialPath]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isFrameLoading, setIsFrameLoading] = useState(true);
  const [showLogs, setShowLogs] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const logsEndRef = useRef<HTMLDivElement | null>(null);
  const consoleEntries = app.consoleEntries ?? [];
  const errorEntries = consoleEntries.filter((e) => e.level === 'error');
  const warningCount = consoleEntries.length - errorEntries.length;
  const errorCount = errorEntries.length;
  const latestError = errorEntries[errorEntries.length - 1];

  useEffect(() => {
    const nextEntry = app.entryPath || '/';
    setPathDraft(nextEntry);
    setHistory([nextEntry]);
    setHistoryIndex(0);
    setReloadNonce(0);
    setIsFrameLoading(true);
  }, [app.id, app.entryPath, app.url]);

  useEffect(() => {
    if (!onConsoleEntry) return;
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (event.origin !== app.baseUrl) return;
      const data = event.data;
      if (!data || typeof data !== 'object' || data.source !== 'lowcon-preview-console') return;
      const message = typeof data.message === 'string' ? data.message.trim() : '';
      if (!message) return;
      const level = data.level === 'warning' ? 'warning' : 'error';
      const source = typeof data.sourceFile === 'string' ? data.sourceFile : undefined;
      const line =
        typeof data.line === 'number' && Number.isFinite(data.line) && data.line > 0
          ? Math.floor(data.line)
          : undefined;
      const timestamp =
        typeof data.timestamp === 'number' && Number.isFinite(data.timestamp)
          ? data.timestamp
          : Date.now();
      onConsoleEntry(app.id, {
        level,
        message: message.slice(0, 600),
        ...(source ? { source: source.slice(0, 240) } : {}),
        ...(line !== undefined ? { line } : {}),
        timestamp,
      });
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [app.baseUrl, app.id, onConsoleEntry]);

  useEffect(() => {
    if (showLogs) {
      logsEndRef.current?.scrollIntoView({ block: 'end' });
    }
  }, [showLogs, app.logs.length, consoleEntries.length]);

  const activePath = history[historyIndex] ?? initialPath;
  const displayOrigin = getDisplayOrigin(app);
  const targetUrl = `${app.baseUrl}${activePath}`;
  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex < history.length - 1;

  const triggerReload = () => {
    onClearConsole?.(app.id);
    setIsFrameLoading(true);
    setReloadNonce((n) => n + 1);
  };

  const navigateTo = (nextPath: string) => {
    const normalized = normalizePathInput(nextPath, app.baseUrl);
    setPathDraft(normalized);
    onClearConsole?.(app.id);
    if (normalized === activePath) {
      setIsFrameLoading(true);
      setReloadNonce((n) => n + 1);
      return;
    }
    const nextHistory = history.slice(0, historyIndex + 1);
    nextHistory.push(normalized);
    setHistory(nextHistory);
    setHistoryIndex(nextHistory.length - 1);
    setIsFrameLoading(true);
    setReloadNonce((n) => n + 1);
  };

  const handleBack = () => {
    if (!canGoBack) return;
    const nextIndex = historyIndex - 1;
    onClearConsole?.(app.id);
    setHistoryIndex(nextIndex);
    setPathDraft(history[nextIndex] ?? '/');
    setIsFrameLoading(true);
    setReloadNonce((n) => n + 1);
  };

  const handleForward = () => {
    if (!canGoForward) return;
    const nextIndex = historyIndex + 1;
    onClearConsole?.(app.id);
    setHistoryIndex(nextIndex);
    setPathDraft(history[nextIndex] ?? '/');
    setIsFrameLoading(true);
    setReloadNonce((n) => n + 1);
  };

  const handleNavigateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    navigateTo(pathDraft);
  };

  const isRunning = app.status === 'running' || app.status === 'starting';

  return (
    <div
      data-testid="webapp-preview-panel"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--lc-bg)]"
    >
      {/* Chrome-style Navigation & Omnibox Toolbar */}
      <div className="relative flex shrink-0 items-center gap-1.5 border-b border-[var(--lc-surf-line)]/75 bg-[var(--lc-surface)] px-2.5 py-[7px]">
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-testid="webapp-preview-back"
            onClick={handleBack}
            disabled={!canGoBack}
            title="Back"
            aria-label="Back"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)] disabled:pointer-events-none disabled:opacity-35"
          >
            <ArrowLeft className="h-[15px] w-[15px]" strokeWidth={1.9} />
          </button>

          <button
            type="button"
            data-testid="webapp-preview-forward"
            onClick={handleForward}
            disabled={!canGoForward}
            title="Forward"
            aria-label="Forward"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)] disabled:pointer-events-none disabled:opacity-35"
          >
            <ArrowRight className="h-[15px] w-[15px]" strokeWidth={1.9} />
          </button>

          <button
            type="button"
            data-testid="webapp-preview-reload"
            onClick={triggerReload}
            title="Reload preview"
            aria-label="Reload preview"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
          >
            <RotateCw
              className={`h-[14px] w-[14px] ${isFrameLoading ? 'animate-spin' : ''}`}
              strokeWidth={1.9}
            />
          </button>
        </div>

        <form
          onSubmit={handleNavigateSubmit}
          data-testid="webapp-preview-omnibox"
          className="flex h-[30px] min-w-0 flex-1 items-center rounded-full border border-[var(--lc-surf-line)]/55 bg-[var(--lc-panel)] px-3 transition-[border-color,box-shadow,background-color] duration-150 focus-within:border-[var(--lc-accent)]/60 focus-within:ring-2 focus-within:ring-[var(--lc-accent)]/20"
        >
          <div className="flex min-w-0 flex-1 items-center text-[12.5px] leading-none tracking-[-0.005em] tabular-nums">
            <span
              data-testid="webapp-preview-origin"
              title={targetUrl}
              className="shrink-0 select-all text-[var(--lc-surf-ink)]"
            >
              {displayOrigin}
            </span>
            <input
              type="text"
              aria-label="Localhost URL path"
              data-testid="webapp-preview-path-input"
              title={targetUrl}
              value={pathDraft}
              onChange={(e) => setPathDraft(e.target.value)}
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-surf-mute)] focus:outline-none"
            />
          </div>
        </form>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-testid="webapp-preview-logs-toggle"
            aria-pressed={showLogs}
            onClick={() => setShowLogs((prev) => !prev)}
            title={
              errorCount > 0
                ? `${showLogs ? 'Hide' : 'Show'} console & server logs (${errorCount} error${errorCount === 1 ? '' : 's'})`
                : showLogs
                  ? 'Hide console & server logs'
                  : 'Show console & server logs'
            }
            aria-label={
              errorCount > 0
                ? `${showLogs ? 'Hide' : 'Show'} console & server logs (${errorCount} error${errorCount === 1 ? '' : 's'})`
                : showLogs
                  ? 'Hide console & server logs'
                  : 'Show console & server logs'
            }
            className={`relative inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
              showLogs
                ? 'bg-[var(--lc-accent)]/15 text-[var(--lc-accent)]'
                : errorCount > 0
                  ? 'text-[var(--lc-danger)] hover:bg-[var(--lc-danger)]/10'
                  : 'text-[var(--lc-surf-ink2)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]'
            }`}
          >
            <Terminal className="h-[14px] w-[14px]" strokeWidth={1.9} />
            {errorCount > 0 && (
              <span
                data-testid="webapp-preview-error-badge"
                className="pointer-events-none absolute -top-0.5 -right-0.5 inline-flex h-[14px] min-w-[14px] items-center justify-center rounded-full bg-[var(--lc-danger)] px-1 text-[9px] font-bold leading-none tabular-nums text-white"
              >
                {errorCount > 9 ? '9+' : errorCount}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="webapp-preview-open-external"
            onClick={() => window.open(targetUrl, '_blank', 'noopener,noreferrer')}
            title={`Open ${targetUrl} in browser`}
            aria-label="Open in browser"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--lc-surf-ink2)] transition-colors hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]"
          >
            <ExternalLink className="h-[14px] w-[14px]" strokeWidth={1.9} />
          </button>
        </div>

        {isFrameLoading && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-0 bottom-[-1px] left-0 h-[2px] animate-pulse bg-[var(--lc-accent)]/65"
          />
        )}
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
                  className="rounded-full bg-[var(--lc-accent)] px-3 py-0.5 text-[11px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                >
                  Restart
                </button>
              )}
              {onClose && (
                <button
                  type="button"
                  onClick={() => onClose(app.id)}
                  className="rounded-full border border-[var(--lc-danger)]/35 px-2.5 py-0.5 text-[11px] font-medium hover:bg-[var(--lc-danger)]/15"
                >
                  Close
                </button>
              )}
            </div>
          </div>
        )}

        <iframe
          ref={iframeRef}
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

      {/* Slim Runtime Error Strip when Console Drawer is collapsed */}
      {errorCount > 0 && !showLogs && latestError && (
        <button
          type="button"
          data-testid="webapp-preview-error-strip"
          onClick={() => setShowLogs(true)}
          className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--lc-danger)]/30 bg-[var(--lc-danger)]/10 px-3 py-1.5 text-left text-[11.5px] text-[var(--lc-danger)] transition-colors hover:bg-[var(--lc-danger)]/15"
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="shrink-0 font-semibold">
              {errorCount} console error{errorCount === 1 ? '' : 's'}:
            </span>
            <span className="truncate font-mono text-[11px] opacity-90">
              {latestError.message}
            </span>
          </span>
          <span className="shrink-0 text-[11px] font-semibold underline underline-offset-2">
            Show
          </span>
        </button>
      )}

      {/* Collapsible Console & Server Output Drawer */}
      {showLogs && (
        <div
          data-testid="webapp-preview-logs"
          className="flex max-h-48 shrink-0 flex-col border-t border-[var(--lc-panel-line)] bg-[var(--lc-code-bg)] text-[var(--lc-code-text)]"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--lc-panel-line)]/60 px-3 py-1 text-[10.5px] text-[var(--lc-code-mute)]">
            <div className="flex items-center gap-2">
              <span className="font-semibold uppercase tracking-wide">Console &amp; Server</span>
              {errorCount > 0 && (
                <span className="font-semibold text-[var(--lc-danger)]">
                  {errorCount} error{errorCount === 1 ? '' : 's'}
                </span>
              )}
              {warningCount > 0 && (
                <span className="font-medium text-[var(--lc-warn)]">
                  {warningCount} warning{warningCount === 1 ? '' : 's'}
                </span>
              )}
            </div>
            {consoleEntries.length > 0 && onClearConsole && (
              <button
                type="button"
                data-testid="webapp-preview-console-clear"
                onClick={() => onClearConsole(app.id)}
                className="rounded-[4px] px-1.5 py-0.5 text-[10.5px] text-[var(--lc-code-mute)] transition-colors hover:bg-[var(--lc-hover)]/20 hover:text-[var(--lc-code-text)]"
              >
                Clear console
              </button>
            )}
          </div>
          <div className="overflow-y-auto px-3 py-2 font-mono text-[11px] leading-relaxed">
            {consoleEntries.map((entry, idx) => {
              const sourceName = entry.source
                ? entry.source.split(/[\\/]/).pop()
                : '';
              const locLabel = sourceName
                ? `${sourceName}${entry.line ? `:${entry.line}` : ''}`
                : '';
              return (
                <div
                  key={`c-${idx}`}
                  className={`mb-1 flex items-start gap-1.5 break-words whitespace-pre-wrap ${
                    entry.level === 'error'
                      ? 'text-[var(--lc-danger)]'
                      : 'text-[var(--lc-warn)]'
                  }`}
                >
                  <span className="shrink-0 font-semibold uppercase">
                    [{entry.level === 'error' ? 'err' : 'warn'}]
                  </span>
                  <span className="min-w-0 flex-1">
                    {entry.message}
                    {locLabel && (
                      <span className="ml-1.5 text-[var(--lc-code-mute)]">({locLabel})</span>
                    )}
                  </span>
                </div>
              );
            })}
            {consoleEntries.length > 0 && app.logs.length > 0 && (
              <div className="my-1.5 border-t border-[var(--lc-panel-line)]/50" />
            )}
            {app.logs.length === 0 && consoleEntries.length === 0 ? (
              <div className="text-[var(--lc-code-mute)]">(no console or server output yet)</div>
            ) : (
              app.logs.map((line, idx) => (
                <div key={`s-${idx}`} className="break-words whitespace-pre-wrap">
                  {line}
                </div>
              ))
            )}
            <div ref={logsEndRef} />
          </div>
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
  onConsoleEntry?: (id: string, entry: WebAppConsoleEntry) => void;
  onClearConsole?: (id: string) => void;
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
  onConsoleEntry,
  onClearConsole,
  width = WEBAPP_PANEL_DEFAULT_WIDTH,
  onResizeWidth,
  fullWidth = false,
  hidden = false,
}) => {
  if (webApps.length === 0) return null;

  const activeWebApp =
    webApps.find((w) => w.id === activeWebAppId) ?? webApps[webApps.length - 1];
  const activeIndex = webApps.findIndex((w) => w.id === activeWebApp?.id);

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
      {/* Google Chrome-style Curved Tab Strip */}
      <div
        role="tablist"
        aria-label="Running localhost web apps"
        data-testid="webapp-chrome-tabstrip"
        className="flex shrink-0 items-end overflow-x-auto overflow-y-hidden bg-[var(--lc-panel)] px-3 pt-2 select-none"
      >
        {webApps.map((app, index) => {
          const isSelected = activeWebApp?.id === app.id;
          const nextIsSelected = index + 1 === activeIndex;
          const showTrailingDivider =
            !isSelected && !nextIsSelected && index < webApps.length - 1;

          return (
            <div
              key={app.id}
              role="tab"
              aria-selected={isSelected}
              data-testid={`webapp-chrome-tab-${app.id}`}
              className={`group relative flex shrink-0 items-center transition-[background-color,color] duration-150 ease-out ${
                isSelected
                  ? 'z-10 h-[34px] max-w-[228px] min-w-[128px] rounded-t-[10px] bg-[var(--lc-surface)] pl-3 pr-2 text-[var(--lc-surf-ink)]'
                  : 'mb-[5px] h-[28px] max-w-[216px] min-w-[116px] rounded-[8px] px-2.5 text-[var(--lc-panel-mute)] hover:bg-[var(--lc-hover)]/80 hover:text-[var(--lc-panel-ink)]'
              }`}
            >
              {/* Smooth concave bottom flares merging active tab into toolbar */}
              {isSelected && (
                <>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 10 10"
                    className="pointer-events-none absolute bottom-0 -left-[10px] h-[10px] w-[10px]"
                  >
                    <path d="M 10 0 A 10 10 0 0 1 0 10 L 10 10 Z" fill="var(--lc-surface)" />
                  </svg>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 10 10"
                    className="pointer-events-none absolute -right-[10px] bottom-0 h-[10px] w-[10px]"
                  >
                    <path d="M 0 0 A 10 10 0 0 0 10 10 L 0 10 Z" fill="var(--lc-surface)" />
                  </svg>
                </>
              )}

              <button
                type="button"
                onClick={() => onSelectWebApp(app.id)}
                title={`${app.title} (${app.url})`}
                className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
              >
                <span className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center">
                  <Globe
                    className={`h-[14px] w-[14px] ${
                      isSelected ? 'text-[var(--lc-surf-ink2)]' : 'opacity-75'
                    }`}
                    strokeWidth={1.85}
                  />
                  <span
                    aria-hidden="true"
                    className={`absolute -right-[1px] -bottom-[1px] h-[6px] w-[6px] rounded-full ring-[1.5px] ${
                      isSelected
                        ? 'ring-[var(--lc-surface)]'
                        : 'ring-[var(--lc-panel)] group-hover:ring-[var(--lc-hover)]'
                    } ${
                      app.status === 'running'
                        ? 'bg-[var(--lc-success)]'
                        : app.status === 'starting'
                          ? 'bg-[var(--lc-warn)] animate-pulse'
                          : 'bg-[var(--lc-danger)]'
                    }`}
                  />
                </span>
                <span className="truncate text-[12px] font-medium leading-none">
                  {app.title}
                </span>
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
                className={`ml-1 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full transition-colors ${
                  isSelected
                    ? 'text-[var(--lc-surf-mute)] hover:bg-[var(--lc-surf-hover)] hover:text-[var(--lc-surf-ink)]'
                    : 'text-[var(--lc-panel-mute)] hover:bg-[var(--lc-hold)]/55 hover:text-[var(--lc-panel-ink)]'
                }`}
              >
                <X className="h-[11px] w-[11px]" strokeWidth={2.2} />
              </button>

              {showTrailingDivider && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 -right-px h-4 w-px -translate-y-1/2 bg-[var(--lc-panel-line)] group-hover:opacity-0"
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Connected Toolbar + Iframe Container */}
      <div className="flex min-h-0 flex-1 flex-col bg-[var(--lc-surface)]">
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
                onConsoleEntry={onConsoleEntry}
                onClearConsole={onClearConsole}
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
