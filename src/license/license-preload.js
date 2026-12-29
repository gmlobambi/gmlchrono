// src/license/license-preload.js
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  activateLicense: (code) => ipcRenderer.invoke('license:activate', code),
  getSavedCode: () => ipcRenderer.invoke('license:saved-code'),
  closeLicenseWindow: () => ipcRenderer.send('license:close')
});