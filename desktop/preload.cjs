const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lowconDesktop', {
  isDesktop: true,
  platform: process.platform,
  pickDirectory: (options) => ipcRenderer.invoke('lowcon:pick-directory', options),
  setTitleBarTheme: (theme) => ipcRenderer.invoke('lowcon:set-titlebar-theme', theme),
  writeClipboard: (text) => ipcRenderer.invoke('lowcon:write-clipboard', text),
});
