'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('dsNative', {
  isElectron: true,
  bootstrap: () => ipcRenderer.invoke('bootstrap:get'),
  saveSettings: (data) => ipcRenderer.invoke('settings:save', data),
  saveChats: (chats) => ipcRenderer.invoke('chats:save', chats),

  startChat: (payload) => ipcRenderer.invoke('chat:start', payload),
  stopChat: (requestId) => ipcRenderer.invoke('chat:stop', { requestId }),

  listModels: (baseUrl) => ipcRenderer.invoke('models:list', { baseUrl }),
  testConnection: (baseUrl) => ipcRenderer.invoke('connection:test', { baseUrl }),
  detectOllama: (baseUrl) => ipcRenderer.invoke('ollama:detect', { baseUrl }),

  hfSearch: (opts) => ipcRenderer.invoke('hf:search', opts),
  hfRepoFiles: (opts) => ipcRenderer.invoke('hf:repo-files', opts),

  localStatus: () => ipcRenderer.invoke('local:status'),
  ensureEngine: (opts) => ipcRenderer.invoke('local:ensure-engine', opts || {}),
  downloadPresetModel: (modelId) => ipcRenderer.invoke('local:download-model', { modelId }),
  downloadModelUrl: (opts) => ipcRenderer.invoke('local:download-url', opts),
  pauseDownload: (key) => ipcRenderer.invoke('local:pause', { key }),
  cancelDownload: (key, removePartial) => ipcRenderer.invoke('local:cancel', { key, removePartial }),
  startLocalServer: (opts) => ipcRenderer.invoke('local:start-server', opts),
  stopLocalServer: () => ipcRenderer.invoke('local:stop-server'),
  deleteModelFile: (fileName) => ipcRenderer.invoke('local:delete-model', { fileName }),
  pickModelDir: () => ipcRenderer.invoke('local:pick-model-dir'),
  addExternalModel: () => ipcRenderer.invoke('local:add-external-model'),
  removeExternalModel: (modelPath) => ipcRenderer.invoke('local:remove-external', { modelPath }),
  openModelDir: () => ipcRenderer.invoke('local:open-model-dir'),
  openDataDir: () => ipcRenderer.invoke('app:open-data-dir'),
  showInFolder: (modelPath) => ipcRenderer.invoke('local:show-file', { modelPath }),

  pickAttachments: () => ipcRenderer.invoke('app:pick-attachments'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', { url }),
  exportMarkdown: (markdown, fileName) => ipcRenderer.invoke('export:markdown', { markdown, fileName }),
  exportAll: (json) => ipcRenderer.invoke('export:all', { json }),
  importAll: () => ipcRenderer.invoke('import:all'),

  onChatEvent: on('chat:event'),
  onLocalEvent: on('local:event'),
  onMenuAction: on('menu:action')
});
