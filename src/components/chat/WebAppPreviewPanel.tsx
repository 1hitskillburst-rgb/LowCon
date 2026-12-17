import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  RotateCw,
  Terminal,
} from 'lucide-react';
import type { LiveWebAppSession } from '../../core/types';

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
  const [showLogs, setShowLogs] = useState(false);
  const logsEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setPathDraft(app.entryPath || '/');
    setActivePath(app.entryPath || '/');
    setReloadNonce(0);
  }, [app.id, app.entryPath, app.url]);

  useEffect(() => {
    if (showLogs) {
      logsEndRef.current?.scrollIntoView({ block: 'end' });
    }
  }, [showLogs, app.logs.length]);

  const targetUrl = `${app.baseUrl}${activePath}`;

  const handleNavigateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const nextPath = normalizePathInput(pathDraft);
    setPathDraft(nextPath);
    setActivePath(nextPath);
    setReloadNonce((n) => n + 1);
  };

  const isRunning = app.status === 'running' || app.status === 'starting';

  return (
    <div
      data-testid="webapp-preview-panel"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--lc-bg)]"
    >
      {/* Slim localhost toolbar */}
      <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-[var(--lc-panel-line)]/75 bg-[var(--lc-panel)] px-2">
        <span
          title={
            isRunning
              ? `Running on localhost:${app.port}`
              : app.error || 'Server stopped'
          }
          className={`inline-flex shrink-0 items-center gap-1 rounded-[5px] px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
            isRunning
              ? 'bg-[var(--lc-success)]/12 text-[var(--lc-success)]'
              : 'bg-[var(--lc-danger)]/12 text-[var(--lc-danger)]'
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
          className="flex min-w-0 flex-1 items-center rounded-[5px] border border-[var(--lc-surf-line)]/80 bg-[var(--lc-surface)] px-1.5 py-0.5 text-[11px] font-mono text-[var(--lc-surf-ink2)] focus-within:border-[var(--lc-accent)]"
        >
          <input
            type="text"
            aria-label="Localhost path"
            data-testid="webapp-preview-path-input"
            title={targetUrl}
            value={pathDraft}
            onChange={(e) => setPathDraft(e.target.value)}
            className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-[var(--lc-surf-ink)] focus:outline-none"
          />
        </form>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-testid="webapp-preview-reload"
            onClick={() => setReloadNonce((n) => n + 1)}
            title="Reload preview"
            aria-label="Reload preview"
            className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--lc-panel-ink2)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            data-testid="webapp-preview-logs-toggle"
            aria-pressed={showLogs}
            onClick={() => setShowLogs((prev) => !prev)}
            title={showLogs ? 'Hide server logs' : 'Show server logs'}
            aria-label={showLogs ? 'Hide server logs' : 'Show server logs'}
            className={`inline-flex h-6 w-6 items-center justify-center rounded-[5px] transition-colors ${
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
            className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--lc-panel-ink2)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-panel-ink)]"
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
                  className="rounded-[5px] bg-[var(--lc-accent)] px-2 py-0.5 text-[11px] font-semibold text-[var(--lc-accent-contrast)] hover:bg-[var(--lc-accent-hover)]"
                >
                  Restart
                </button>
              )}
              {onClose && (
                <button
                  type="button"
                  onClick={() => onClose(app.id)}
                  className="rounded-[5px] border border-[var(--lc-danger)]/35 px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--lc-danger)]/15"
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
          sandbox="allow-scripts allow-forms allow-same-origin allow-modals allow-popups allow-downloads allow-pointer-lock"
          className="h-full w-full border-0 bg-white"
        />
      </div>

      {/* Collapsible Server Output Drawer */}
      {showLogs && (
        <div
          data-testid="webapp-preview-logs"
          className="max-h-36 shrink-0 overflow-y-auto border-t border-[var(--lc-panel-line)] bg-[var(--lc-code-bg)] px-2.5 py-2 font-mono text-[11px] leading-relaxed text-[var(--lc-code-text)]"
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
