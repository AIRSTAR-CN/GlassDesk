const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('glassAPI', {
  getFilePath: (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        return webUtils.getPathForFile(file) || file?.path || '';
      }
    } catch {}
    return file?.path || '';
  },
  collectItem: file => ipcRenderer.send('shelf:desktop',file),
  getInitialData: () => ipcRenderer.invoke('desktop:get-initial-data'),
  refreshDesktop: () => ipcRenderer.invoke('desktop:refresh'),
  openItem: (itemPath) => ipcRenderer.invoke('shell:open-item', itemPath),
  revealItem: (itemPath) => ipcRenderer.invoke('shell:reveal-item', itemPath),
  copyPath: (itemPath) => ipcRenderer.invoke('shell:copy-path', itemPath),
  updateConfig: (patch) => ipcRenderer.invoke('config:update', patch),
  pickWallpaper: () => ipcRenderer.invoke('config:pick-wallpaper'),
  pinToDock: (item) => ipcRenderer.invoke('dock:pin-item', item),
  pickDockShortcut: () => ipcRenderer.invoke('dock:pick-shortcut'),
  importTaskbarPins: () => ipcRenderer.invoke('dock:import-taskbar-pins'),
  moveBoxItem: (from,to,itemId) => ipcRenderer.invoke('boxes:move-item',{from,to,itemId}),
  itemDrag: active => ipcRenderer.send('boxes:dragging',active),
  createCustomBox: (payload) => ipcRenderer.invoke('boxes:create-custom', payload),
  updateCustomBox: (payload) => ipcRenderer.invoke('boxes:update-custom', payload),
  deleteCustomBox: (boxId) => ipcRenderer.invoke('boxes:delete-custom', boxId),
  addItemToCustomBox: (boxId, itemPath) => ipcRenderer.invoke('boxes:add-item', { boxId, itemPath }),
  addItemsToCustomBox: (boxId, itemPaths) => ipcRenderer.invoke('boxes:add-items', { boxId, itemPaths }),
  removeItemFromCustomBox: (boxId, itemPath) => ipcRenderer.invoke('boxes:remove-item', { boxId, itemPath }),
  saveBoxPositions: (positions) => ipcRenderer.invoke('boxes:save-positions', positions),
  setIgnoreMouse: (ignore) => ipcRenderer.send('desktop:set-ignore-mouse', ignore),
  ready: () => ipcRenderer.send('desktop:ready'),
  heartbeat: () => ipcRenderer.send('desktop:heartbeat'),
  surface: (mode, rects) => ipcRenderer.send('desktop:surface', mode, rects),
  captureBackdrop: () => ipcRenderer.invoke('desktop:capture-backdrop'),
  listDrives: () => ipcRenderer.invoke('recycle:list-drives'),
  listDirectory: (dirPath) => ipcRenderer.invoke('recycle:list-dir', dirPath),
  runRecycleCleanup: (payload) => ipcRenderer.invoke('recycle:execute-and-animate', payload),
  openSystemRecycleBin: () => ipcRenderer.invoke('shell:open-recycle-bin'),
  emptySystemRecycleBin: () => ipcRenderer.invoke('shell:empty-recycle-bin'),
  getMediaState: () => ipcRenderer.invoke('media:get-state'),
  controlMedia: (action) => ipcRenderer.invoke('media:control', action),
  getNetEaseBridgeStatus: () => ipcRenderer.invoke('media:get-bridge-status'),
  enableNetEaseBridge: (opts) => ipcRenderer.invoke('media:enable-netease-bridge', opts),
  restoreNetEaseShortcuts: () => ipcRenderer.invoke('media:restore-netease-shortcuts'),
  getAutoStart: () => ipcRenderer.invoke('system:get-autostart'),
  setAutoStart: (enabled) => ipcRenderer.invoke('system:set-autostart', enabled),
  introComplete: () => ipcRenderer.send('desktop:intro-complete'),
  notifyChestState: (open) => ipcRenderer.send('desktop:chest-state', Boolean(open)),
  hideHub: () => ipcRenderer.send('desktop:hide'),
  quitApp: () => ipcRenderer.send('app:quit'),

  onDesktopUpdated: (cb) => {
    const handler = (_, data) => cb(data);
    ipcRenderer.on('desktop:updated', handler);
    return () => ipcRenderer.removeListener('desktop:updated', handler);
  },
  onConfigUpdated: (cb) => {
    const handler = (_, cfg) => cb(cfg);
    ipcRenderer.on('config:updated', handler);
    return () => ipcRenderer.removeListener('config:updated', handler);
  },
  onCommand: (cb) => {
    const handler = (_, cmd) => cb(cmd);
    ipcRenderer.on('desktop:command', handler);
    return () => ipcRenderer.removeListener('desktop:command', handler);
  },
  onAudioFrame: (cb) => {
    const handler = (_, frame) => cb(frame);
    ipcRenderer.on('audio:frame', handler);
    return () => ipcRenderer.removeListener('audio:frame', handler);
  },
  onMediaState: (cb) => {
    const handler = (_, st) => cb(st);
    ipcRenderer.on('media:state', handler);
    return () => ipcRenderer.removeListener('media:state', handler);
  },
});
