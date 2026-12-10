const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lowconDesktop', {
  isDesktop: true,
  platform: process.platform,
  pickDirectory: () => ipcRenderer.invoke('lowcon:pick-directory'),
  setTitleBarTheme: (theme) => ipcRenderer.invoke('lowcon:set-titlebar-theme', theme),
});
