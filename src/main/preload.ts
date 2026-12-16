// Preload da janela principal: expõe `window.host` ao renderer (contextIsolation + sandbox).
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { OpenRequest } from '../core/launchFiles';
import type { HostApi } from './api';

const api: HostApi = {
  platform: process.platform,
  showOpenDialog: (folder) => ipcRenderer.invoke('file:open-dialog', folder ?? null),
  showExternalLibraryDialog: (folder) => ipcRenderer.invoke('file:external-library-dialog', folder ?? null),
  showSaveDialog: (suggestedPath) => ipcRenderer.invoke('file:save-dialog', suggestedPath),
  showExportDialog: (defaultPath, filters, title, dirs) => ipcRenderer.invoke('file:export-dialog', defaultPath, filters, title, dirs),
  showFolderDialog: (current) => ipcRenderer.invoke('file:folder-dialog', current),
  rememberOpenFolder: (filePath) => ipcRenderer.send('folders:remember-open', filePath),
  showSwatchOpenDialog: () => ipcRenderer.invoke('file:swatch-open-dialog'),
  getDefaultSwatches: () => ipcRenderer.invoke('swatches:get-default'),
  setDefaultSwatches: (bytes) => ipcRenderer.send('swatches:set-default', bytes),
  showImportDialog: (title) => ipcRenderer.invoke('file:import-dialog', title),
  readImportFile: (path, maxBytes) => ipcRenderer.invoke('file:import-read', path, maxBytes),
  listDirectory: (dir) => ipcRenderer.invoke('file:list-dir', dir),
  droppedPaths: (files) => files.map((f) => webUtils.getPathForFile(f)),
  getTempDir: () => ipcRenderer.invoke('app:temp-dir'),
  openTestMovie: (request) => ipcRenderer.invoke('testMovie:open', request),
  setTestMovieTab: (state) => ipcRenderer.send('testMovie:set-tab', state),
  onTestMovieClosed(listener) {
    const handler = () => listener();
    ipcRenderer.on('testMovie:closed', handler);
    return () => void ipcRenderer.removeListener('testMovie:closed', handler);
  },
  testMovieData: () => ipcRenderer.invoke('testMovie:data'),
  testMovieReady: () => ipcRenderer.send('testMovie:ready'),
  testMovieState: (state) => ipcRenderer.send('testMovie:state', state),
  onTestMovieCommand(listener) {
    const handler = (_e: unknown, cmd: Parameters<typeof listener>[0]) => listener(cmd);
    ipcRenderer.on('testMovie:command', handler);
    return () => void ipcRenderer.removeListener('testMovie:command', handler);
  },
  closeTestMovie: () => ipcRenderer.send('testMovie:close'),
  writeBinaryFile: (path, bytes) => ipcRenderer.invoke('file:write-binary', path, bytes),
  writeFileChecked: (path, data, overwrite) => ipcRenderer.invoke('file:write-checked', path, data, overwrite),
  getExportPrefs: () => ipcRenderer.invoke('exportPrefs:get'),
  setExportPrefs: (text) => ipcRenderer.send('exportPrefs:set', text),
  getOptimizePrefs: () => ipcRenderer.invoke('optimizePrefs:get'),
  setOptimizePrefs: (text) => ipcRenderer.send('optimizePrefs:set', text),
  getExpandSoftenPrefs: () => ipcRenderer.invoke('expandSoftenPrefs:get'),
  setExpandSoftenPrefs: (text) => ipcRenderer.send('expandSoftenPrefs:set', text),
  getAlignPrefs: () => ipcRenderer.invoke('alignPrefs:get'),
  setAlignPrefs: (text) => ipcRenderer.send('alignPrefs:set', text),
  getNewDocumentPrefs: () => ipcRenderer.invoke('newDocPrefs:get'),
  setNewDocumentPrefs: (text) => ipcRenderer.send('newDocPrefs:set', text),
  getInfoPrefs: () => ipcRenderer.invoke('infoPrefs:get'),
  setInfoPrefs: (text) => ipcRenderer.send('infoPrefs:set', text),
  listFonts: () => ipcRenderer.invoke('fonts:list'),
  readFontFile: (file) => ipcRenderer.invoke('fonts:read', file),
  pickFontFile: () => ipcRenderer.invoke('fonts:pick-file'),
  storeUserFonts: (paths) => ipcRenderer.invoke('fonts:store', paths),
  loadFontFile: (path) => ipcRenderer.invoke('fonts:load', path),
  listLoadedFonts: () => ipcRenderer.invoke('fonts:list-loaded'),
  getFontMapping: () => ipcRenderer.invoke('fontMapping:get'),
  setFontMapping: (text) => ipcRenderer.send('fontMapping:set', text),
  getColorPanelPrefs: () => ipcRenderer.invoke('colorPanelPrefs:get'),
  setColorPanelPrefs: (text) => ipcRenderer.send('colorPanelPrefs:set', text),
  getPreferences: () => ipcRenderer.invoke('prefs:get'),
  setPreferences: (text) => ipcRenderer.send('prefs:set', text),
  getViewPrefs: () => ipcRenderer.invoke('viewPrefs:get'),
  setViewPrefs: (text) => ipcRenderer.send('viewPrefs:set', text),
  getTimelinePrefs: () => ipcRenderer.invoke('timelinePrefs:get'),
  setTimelinePrefs: (text) => ipcRenderer.send('timelinePrefs:set', text),
  getToolbarPrefs: () => ipcRenderer.invoke('toolbarPrefs:get'),
  setToolbarPrefs: (text) => ipcRenderer.send('toolbarPrefs:set', text),
  getShortcuts: () => ipcRenderer.invoke('shortcuts:get'),
  setShortcuts: (text) => ipcRenderer.send('shortcuts:set', text),
  getToolsPanel: () => ipcRenderer.invoke('toolsPanel:get'),
  setToolsPanel: (text) => ipcRenderer.send('toolsPanel:set', text),
  getDocumentPrefs: () => ipcRenderer.invoke('documentPrefs:get'),
  setDocumentPrefs: (text) => ipcRenderer.send('documentPrefs:set', text),
  readFile: (path) => ipcRenderer.invoke('file:read', path),
  readBinaryFile: (path) => ipcRenderer.invoke('file:read-binary', path),
  readXflFolder: (path) => ipcRenderer.invoke('file:read-xfl-folder', path),
  writeFile: (path, text) => ipcRenderer.invoke('file:write', path, text),
  getRecentFiles: () => ipcRenderer.invoke('recent:get'),
  launchArgument: process.argv.find((a) => a.startsWith('--flush-launch=')) ?? null,
  getLaunchState: () => ipcRenderer.invoke('launch:get'),
  getLastDocuments: () => ipcRenderer.invoke('lastDocuments:get'),
  setLastDocuments: (text) => ipcRenderer.send('lastDocuments:set', text),
  pathsExist: (paths) => ipcRenderer.invoke('files:exist', paths),
  setRecentFiles: (list) => ipcRenderer.invoke('recent:set', list),
  listDictionaries: () => ipcRenderer.invoke('spelling:list'),
  loadDictionary: (id) => ipcRenderer.invoke('spelling:load', id),
  getSpellingSetup: () => ipcRenderer.invoke('spelling:setup-get'),
  setSpellingSetup: (text) => ipcRenderer.send('spelling:setup-set', text),
  personalDictionaryDefaultPath: () => ipcRenderer.invoke('spelling:personal-default'),
  readPersonalDictionary: (path) => ipcRenderer.invoke('spelling:personal-read', path),
  writePersonalDictionary: (path, text) => ipcRenderer.send('spelling:personal-write', path, text),
  browsePersonalDictionary: (current) => ipcRenderer.invoke('spelling:personal-browse', current),
  getWorkspaceLayout: () => ipcRenderer.invoke('layout:get'),
  setWorkspaceLayout: (text) => ipcRenderer.send('layout:set', text),
  getFilterPresets: () => ipcRenderer.invoke('filterPresets:get'),
  setFilterPresets: (text) => ipcRenderer.send('filterPresets:set', text),
  onCloseRequested(listener) {
    const handler = () => listener();
    ipcRenderer.on('window:close-requested', handler);
    return () => void ipcRenderer.removeListener('window:close-requested', handler);
  },
  closeWindow: (options) => ipcRenderer.send('window:close', options),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  getUpdateNotice: () => ipcRenderer.invoke('update:get-notice'),
  onUpdateNotice(listener) {
    const handler = (_e: unknown, notice: Parameters<typeof listener>[0]) => listener(notice);
    ipcRenderer.on('update:notice', handler);
    return () => void ipcRenderer.removeListener('update:notice', handler);
  },
  answerUpdateNotice: (answer) => ipcRenderer.send('update:answer', answer),
  openPreview: (htmlPath) => ipcRenderer.invoke('app:open-preview', htmlPath),
  onExitRequested(listener) {
    const handler = () => listener();
    ipcRenderer.on('app:exit-requested', handler);
    return () => void ipcRenderer.removeListener('app:exit-requested', handler);
  },
  requestExit: () => ipcRenderer.send('app:exit'),
  onOpenRequest(listener) {
    const handler = (_e: unknown, request: OpenRequest) => listener(request);
    ipcRenderer.on('app:open-request', handler);
    // Avisa o main só depois de ligar o ouvinte: o que esperava na fila chega agora.
    ipcRenderer.send('app:open-ready');
    return () => void ipcRenderer.removeListener('app:open-request', handler);
  },
  associateNflFiles: () => ipcRenderer.invoke('app:associate-nfl'),
  pickSystemColor: (initial) => ipcRenderer.invoke('color:system-picker', initial),
  print: (request) => ipcRenderer.invoke('print:run', request),
  readClipboardText: () => ipcRenderer.invoke('clipboard:read-text'),
  readClipboardImage: () => ipcRenderer.invoke('clipboard:read-image'),
  hasClipboardImage: () => ipcRenderer.invoke('clipboard:has-image'),
  writeClipboardText: (text) => ipcRenderer.send('clipboard:write-text', text),
  setThemePref: (pref) => ipcRenderer.invoke('theme:set', pref),
  setInterfaceScale: (scale) => ipcRenderer.invoke('ui:scale', scale),
  onThemeChanged(listener) {
    const handler = (_e: unknown, theme: Parameters<typeof listener>[0]) => listener(theme);
    ipcRenderer.on('theme:changed', handler);
    return () => void ipcRenderer.removeListener('theme:changed', handler);
  },
  mcpConfigure: (config) => ipcRenderer.invoke('mcp:configure', config),
  cliJob: () => ipcRenderer.invoke('cli:job'),
  cliDone: (outcome) => ipcRenderer.send('cli:done', outcome),
  onMcpStatus(listener) {
    const handler = (_e: unknown, status: Parameters<typeof listener>[0]) => listener(status);
    ipcRenderer.on('mcp:status', handler);
    return () => void ipcRenderer.removeListener('mcp:status', handler);
  },
  onMcpCall(listener) {
    const handler = (_e: unknown, call: Parameters<typeof listener>[0]) => listener(call);
    ipcRenderer.on('mcp:call', handler);
    // Avisa o main só depois de ligar o ouvinte: daqui em diante o renderer responde às chamadas.
    ipcRenderer.send('mcp:ready');
    return () => void ipcRenderer.removeListener('mcp:call', handler);
  },
  mcpReply: (id, result) => ipcRenderer.send('mcp:result', id, result),
  recoveryWrite: (req) => ipcRenderer.invoke('recovery:write', req),
  recoveryRemove: (docId) => ipcRenderer.invoke('recovery:remove', docId),
  recoveryList: () => ipcRenderer.invoke('recovery:list'),
  recoveryDiscard: (keys) => ipcRenderer.invoke('recovery:discard', keys),
  recoveryEndSession: () => void ipcRenderer.sendSync('recovery:end-session'),
  onRecoveryNow(listener) {
    const handler = (_e: unknown, id: number) => listener(id);
    ipcRenderer.on('recovery:now', handler);
    return () => void ipcRenderer.removeListener('recovery:now', handler);
  },
  recoveryNowDone: (id, result) => ipcRenderer.send('recovery:now-done', id, result),
};

contextBridge.exposeInMainWorld('host', api);
