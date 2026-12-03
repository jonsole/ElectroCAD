// ElectroCAD - preload bridge. Exposes a small, explicit API to the renderer
// (same pattern as DabbleCAD's preload).
const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('electroNative', {
  getSettings: call('settings:get'),
  setSettings: call('settings:set'),
  listProjects: call('store:list'),
  loadProject: call('store:load'),
  storeProject: call('store:save'),
  deleteProject: call('store:delete'),
  openProjectsFolder: call('store:folder'),
  listLibraries: call('lib:list'),
  saveLibrary: call('lib:save'),
  deleteLibrary: call('lib:delete'),
  listChats: call('chat:list'),
  loadChat: call('chat:load'),
  saveChat: call('chat:save'),
  deleteChat: call('chat:delete'),
  importFile: call('file:import'),
  importFiles: call('file:importMany'),
  importBytes: call('file:importBytes'),
  exportFile: call('file:export'),
  copyText: call('clipboard:write'),
  readClipboard: call('clipboard:read'),
  onBeforeClose: (fn) => ipcRenderer.on('app:before-close', () => fn()),
  closeReady: () => ipcRenderer.send('app:close-ready'),
  // AI chat (#129): keys stay in the main process, which makes the provider requests
  aiSetKey: call('ai:set-key'),
  aiHasKey: call('ai:has-key'),
  aiClearKey: call('ai:clear-key'),
  aiFetch: call('ai:fetch'),
  aiCancel: call('ai:cancel'),
  aiWebFetch: call('ai:web-fetch'),
  aiWebFetchBytes: call('ai:web-fetch-bytes'),
  onAiEvent: (fn) => { const h = (_e, ev) => fn(ev); ipcRenderer.on('ai:event', h); return () => ipcRenderer.removeListener('ai:event', h); },
  smokeShot: call('smoke:shot'),
  smokeDialog: call('smoke:dialog'),
});
