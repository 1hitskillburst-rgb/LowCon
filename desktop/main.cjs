const { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ALLOWED_ELECTRON_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function isLoopbackPermissionOrigin(rawUrlOrOrigin) {
  if (typeof rawUrlOrOrigin !== 'string' || !rawUrlOrOrigin.trim()) return false;
  try {
    const parsed = new URL(rawUrlOrOrigin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return ALLOWED_ELECTRON_LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isAllowedLoopbackMediaPermission(permission, details, originUrl) {
  if (!isLoopbackPermissionOrigin(originUrl)) return false;
  if (
    permission === 'audioCapture' ||
    permission === 'clipboard-sanitized-write' ||
    permission === 'clipboard-read' ||
    permission === 'pointerLock' ||
    permission === 'fullscreen'
  ) {
    return true;
  }
  if (permission === 'media') {
    if (details && Array.isArray(details.mediaTypes) && details.mediaTypes.length > 0) {
      return details.mediaTypes.every((type) => type === 'audio');
    }
    if (details && details.mediaType && details.mediaType !== 'audio' && details.mediaType !== 'unknown') {
      return false;
    }
    return true;
  }
  return false;
}

let desktopServerModule = null;
function getDesktopServerModule() {
  if (!desktopServerModule) {
    desktopServerModule = require('./server.cjs');
  }
  return desktopServerModule;
}

let localGgufRunnerModule = null;
function getLocalGgufRunnerModule() {
  if (!localGgufRunnerModule) {
    localGgufRunnerModule = require('./localGgufRunner.cjs');
  }
  return localGgufRunnerModule;
}

let projectToolsModule = null;
function getProjectToolsModule() {
  if (!projectToolsModule) {
    projectToolsModule = require('./projectTools.cjs');
  }
  return projectToolsModule;
}

let mainWindow = null;
let embeddedServer = null;
let isUnloadingOnQuit = false;
let quitUnloadDone = false;

const DESKTOP_APP_ID = app.isPackaged ? 'com.lowcon.workbench' : 'com.lowcon.workbench.workspace';

app.setAppUserModelId(DESKTOP_APP_ID);

function resolveWindowIcon() {
  const buildDir = path.join(__dirname, 'build');
  const candidates =
    process.platform === 'win32'
      ? [path.join(buildDir, 'icon.ico'), path.join(buildDir, 'icon.png')]
      : [path.join(buildDir, 'icon.png')];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  if (!app.isPackaged) {
    try {
      require('./ensureIcons.cjs').ensureDesktopIcons(buildDir);
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    } catch {
      // Ignore if icon auto-generation fails
    }
  }
  return undefined;
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildStartupErrorHtml(title, detail, hint) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(title)}</title>
    <style>
      body {
        margin: 0;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        background: #F7F8F9;
        color: #161B26;
        display: flex;
        align-items: center;
        justify-content: center;
        min-height: 100vh;
      }
      .card {
        max-width: 560px;
        background: #FFFFFF;
        border: 1px solid #D8DEE6;
        border-radius: 12px;
        padding: 28px;
        box-shadow: 0 8px 24px rgba(22, 27, 38, 0.08);
      }
      h1 {
        margin: 0 0 12px;
        font-size: 20px;
      }
      p {
        margin: 0 0 12px;
        line-height: 1.5;
        color: #424B5C;
      }
      pre {
        margin: 12px 0 0;
        padding: 12px;
        background: #F1F3F6;
        border-radius: 8px;
        overflow-x: auto;
        font-size: 12px;
        color: #161B26;
      }
      @media (prefers-color-scheme: dark) {
        body {
          background: #11141A;
          color: #F3F6FA;
        }
        .card {
          background: #181C24;
          border-color: #2B3240;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
        }
        p {
          color: #C2CAD8;
        }
        pre {
          background: #141820;
          color: #E2E8F0;
        }
      }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(hint)}</p>
      <pre>${escapeHtml(detail)}</pre>
    </div>
  </body>
</html>`;
}

function isDevMode() {
  return process.env.LOWCON_DESKTOP_DEV === '1' || process.argv.includes('--dev');
}

async function showErrorPage(win, title, detail, hint) {
  const html = buildStartupErrorHtml(title, detail, hint);
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

async function createMainWindow() {
  const isDev = isDevMode();
  const iconPath = resolveWindowIcon();

  // Start embedded HTTP server concurrently while BrowserWindow initializes Chromium renderer
  const serverPromise = isDev
    ? Promise.resolve({ server: null, url: 'http://127.0.0.1:3000', startupError: null })
    : (() => {
        try {
          const distDir = path.join(__dirname, '..', 'dist');
          return getDesktopServerModule()
            .startDesktopServer(distDir)
            .then((started) => ({
              server: started.server,
              url: started.url,
              startupError: null,
            }))
            .catch((err) => ({
              server: null,
              url: 'http://127.0.0.1:3000',
              startupError: err instanceof Error ? err.message : String(err),
            }));
        } catch (err) {
          return Promise.resolve({
            server: null,
            url: 'http://127.0.0.1:3000',
            startupError: err instanceof Error ? err.message : String(err),
          });
        }
      })();

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: 'LowCon — Local Model Workbench',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#181C24' : '#E8EBEF',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    ...(process.platform !== 'darwin'
      ? {
          titleBarOverlay: {
            color: '#00000000',
            symbolColor: nativeTheme.shouldUseDarkColors ? '#F3F6FA' : '#161B26',
            height: 40,
          },
        }
      : {
          trafficLightPosition: { x: 14, y: 12 },
        }),
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  if (process.platform === 'win32') {
    if (iconPath) {
      try {
        mainWindow.setIcon(iconPath);
      } catch {
        // Ignore if native icon load fails
      }
    }
    const appIconPath = app.isPackaged ? process.execPath : iconPath;
    if (appIconPath && typeof mainWindow.setAppDetails === 'function') {
      try {
        mainWindow.setAppDetails({
          appId: DESKTOP_APP_ID,
          appIconPath,
          appIconIndex: 0,
          relaunchDisplayName: 'LowCon',
        });
      } catch {
        // Ignore optional Windows shell registration errors
      }
    }
  }

  const { server, url: appUrl, startupError } = await serverPromise;
  embeddedServer = server;
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const allowedOrigin = new URL(appUrl).origin;

  // Block untrusted external navigations inside the desktop window
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(url);
      }
    } catch {
      // Ignore malformed URLs
    }
    return { action: 'deny' };
  });

  // Prevent file:// drops (e.g. .gguf files) or off-origin links from navigating away
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    try {
      const parsed = new URL(targetUrl);
      if (parsed.protocol === 'file:' || parsed.origin !== allowedOrigin) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });

  // Forward console errors/warnings from loopback preview iframes back to the renderer UI
  mainWindow.webContents.on('console-message', (detailsOrEvent, legacyLevel, legacyMessage, legacyLine, legacySourceId) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    let level = '';
    let message = '';
    let lineNumber = 0;
    let sourceId = '';
    let frameUrl = '';
    if (detailsOrEvent && typeof detailsOrEvent.message === 'string') {
      level = String(detailsOrEvent.level || '').toLowerCase();
      message = detailsOrEvent.message;
      lineNumber = Number(detailsOrEvent.lineNumber) || 0;
      sourceId = typeof detailsOrEvent.sourceId === 'string' ? detailsOrEvent.sourceId : '';
      frameUrl =
        detailsOrEvent.frame && typeof detailsOrEvent.frame.url === 'string'
          ? detailsOrEvent.frame.url
          : '';
    } else {
      level = legacyLevel === 3 ? 'error' : legacyLevel === 2 ? 'warning' : 'info';
      message = typeof legacyMessage === 'string' ? legacyMessage : String(legacyMessage || '');
      lineNumber = Number(legacyLine) || 0;
      sourceId = typeof legacySourceId === 'string' ? legacySourceId : '';
    }
    if (level !== 'error' && level !== 'warning') return;
    const candidateHref = frameUrl || sourceId;
    if (!candidateHref || !isLoopbackPermissionOrigin(candidateHref)) return;
    let previewOrigin = '';
    try {
      previewOrigin = new URL(candidateHref).origin;
    } catch {
      return;
    }
    if (!previewOrigin || previewOrigin === allowedOrigin) return;
    const trimmedMsg = message.trim();
    if (!trimmedMsg) return;
    mainWindow.webContents.send('lowcon:webapp-console', {
      origin: previewOrigin,
      level,
      message: trimmedMsg.slice(0, 600),
      source: sourceId.slice(0, 240),
      line: lineNumber > 0 ? lineNumber : undefined,
      timestamp: Date.now(),
    });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (startupError) {
    console.error('[LowCon Desktop] Failed to start embedded server:', startupError);
    await showErrorPage(
      mainWindow,
      'LowCon Desktop Startup Failed',
      startupError,
      'Build the frontend bundle with "npm run build" before launching the desktop app.',
    );
    if (!mainWindow.isVisible()) mainWindow.show();
    return;
  }

  mainWindow.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      // -3 is ERR_ABORTED (normal cancellation); ignore sub-frame (iframe) preview failures
      // so a dead localhost preview tab never replaces the entire LowCon desktop window.
      if (errorCode === -3 || !isMainFrame || !mainWindow || validatedURL.startsWith('data:')) return;
      const hint = isDev
        ? 'Make sure the LowCon dev server is running on http://127.0.0.1:3000 ("npm run dev").'
        : 'Ensure the built assets in dist/ are intact and restart LowCon.';
      void showErrorPage(
        mainWindow,
        'LowCon Could Not Load',
        `${errorDescription} (code ${errorCode}) at ${validatedURL}`,
        hint,
      );
    },
  );

  try {
    await mainWindow.loadURL(appUrl);
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[LowCon Desktop] Failed to load URL:', msg);
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    // Allow microphone / audio capture for voice dictation strictly on loopback app origins
    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      const originUrl =
        requestingOrigin ||
        (details && details.securityOrigin) ||
        (webContents && typeof webContents.getURL === 'function' ? webContents.getURL() : '');
      return isAllowedLoopbackMediaPermission(permission, details, originUrl);
    });

    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const originUrl =
        (details && details.requestingUrl) ||
        (webContents && typeof webContents.getURL === 'function' ? webContents.getURL() : '');
      callback(isAllowedLoopbackMediaPermission(permission, details, originUrl));
    });

    // Defense-in-depth egress guard: block any non-loopback network request from the desktop renderer
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      try {
        const parsed = new URL(details.url);
        if (
          parsed.protocol === 'http:' ||
          parsed.protocol === 'https:' ||
          parsed.protocol === 'ws:' ||
          parsed.protocol === 'wss:'
        ) {
          const allowed = ALLOWED_ELECTRON_LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
          callback({ cancel: !allowed });
          return;
        }
      } catch {
        callback({ cancel: true });
        return;
      }
      callback({ cancel: false });
    });

    createMainWindow().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[LowCon Desktop] Fatal startup error:', msg);
      dialog.showErrorBox('LowCon Startup Error', msg);
      app.quit();
    });

    ipcMain.handle('lowcon:pick-directory', async (_event, options) => {
      const customTitle =
        options && typeof options === 'object' && typeof options.title === 'string' && options.title.trim()
          ? options.title.trim()
          : 'Choose Local Project Folder for LowCon';
      const res = await dialog.showOpenDialog(mainWindow || undefined, {
        title: customTitle,
        properties: ['openDirectory'],
      });
      if (res.canceled || !Array.isArray(res.filePaths) || res.filePaths.length === 0) {
        return null;
      }
      return res.filePaths[0];
    });

    ipcMain.handle('lowcon:write-clipboard', (event, rawText) => {
      const senderUrl =
        event && event.senderFrame && typeof event.senderFrame.url === 'string'
          ? event.senderFrame.url
          : '';
      if (senderUrl && !isLoopbackPermissionOrigin(senderUrl)) {
        return false;
      }
      if (typeof rawText !== 'string') {
        return false;
      }
      try {
        clipboard.writeText(rawText);
        return true;
      } catch {
        return false;
      }
    });

    ipcMain.handle('lowcon:set-titlebar-theme', (_event, payload) => {
      if (!mainWindow || mainWindow.isDestroyed() || !payload || typeof payload !== 'object') {
        return;
      }
      const hexRe = /^#[0-9a-fA-F]{6}$/;
      if (typeof payload.backgroundColor === 'string' && hexRe.test(payload.backgroundColor)) {
        try {
          mainWindow.setBackgroundColor(payload.backgroundColor);
        } catch {
          // Ignore optional platform error
        }
      }
      if (
        typeof payload.symbolColor === 'string' &&
        hexRe.test(payload.symbolColor) &&
        typeof mainWindow.setTitleBarOverlay === 'function'
      ) {
        try {
          mainWindow.setTitleBarOverlay({
            color: '#00000000',
            symbolColor: payload.symbolColor,
            height: 40,
          });
        } catch {
          // Ignore on platforms where titleBarOverlay is unavailable
        }
      }
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createMainWindow();
      }
    });
  });
}

function closeEmbeddedServer() {
  if (embeddedServer) {
    embeddedServer.close();
    if (typeof embeddedServer.closeAllConnections === 'function') {
      embeddedServer.closeAllConnections();
    }
    embeddedServer = null;
  }
}

app.on('before-quit', (event) => {
  if (quitUnloadDone) {
    closeEmbeddedServer();
    return;
  }
  const serverMod = desktopServerModule;
  const ggufRunner = getLocalGgufRunnerModule();
  const projectToolsMod = getProjectToolsModule();
  const hasActiveGguf = Boolean(ggufRunner.getRuntimeStatus().pid);
  const hasLocalUsage = Boolean(serverMod && serverMod.hasTrackedLocalUsage());
  const hasActiveWebApps = Boolean(projectToolsMod.listWebAppPreviews().apps?.length);
  const stopImageFn = serverMod && typeof serverMod.stopLocalImageServer === 'function' ? serverMod.stopLocalImageServer : null;
  if (!hasActiveGguf && !hasLocalUsage && !hasActiveWebApps && !stopImageFn) {
    quitUnloadDone = true;
    closeEmbeddedServer();
    return;
  }
  event.preventDefault();
  if (isUnloadingOnQuit) return;
  isUnloadingOnQuit = true;

  const timeout = new Promise((resolve) => setTimeout(resolve, 4500));
  const stopTasks = [
    ggufRunner.stopRunner().catch(() => {}),
    projectToolsMod.stopAllWebAppPreviews().catch(() => {}),
  ];
  if (stopImageFn) {
    stopTasks.push(stopImageFn().catch(() => {}));
  }
  if (hasLocalUsage && serverMod) {
    stopTasks.push(serverMod.unloadAllLocalModels().catch(() => {}));
  }
  Promise.race([Promise.all(stopTasks), timeout]).finally(() => {
    quitUnloadDone = true;
    closeEmbeddedServer();
    app.quit();
  });
});

app.on('will-quit', () => {
  void getLocalGgufRunnerModule().stopRunner().catch(() => {});
  void getProjectToolsModule().stopAllWebAppPreviews().catch(() => {});
  if (desktopServerModule && typeof desktopServerModule.stopLocalImageServer === 'function') {
    void desktopServerModule.stopLocalImageServer().catch(() => {});
  }
  closeEmbeddedServer();
});

app.on('window-all-closed', () => {
  closeEmbeddedServer();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
