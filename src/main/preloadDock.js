const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('dockAPI', {
  getFilePath: (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        return webUtils.getPathForFile(file) || file?.path || '';
      }
    } catch {}
    return file?.path || '';
  },
  previews: tiles => ipcRenderer.invoke('preview:set',tiles).catch(()=>0),
  getDockData: () => ipcRenderer.invoke('dock:get-data'),
  launchItem: (itemPath) => ipcRenderer.invoke('shell:open-item', itemPath),
  revealItem: (itemPath) => ipcRenderer.invoke('shell:reveal-item', itemPath),
  activateWindow: (hwnd) => ipcRenderer.invoke('dock:activate-window', hwnd),
  focusWindow: (hwnd) => ipcRenderer.invoke('dock:focus-window', hwnd),
  toggleWindowWithFx: (payload) => ipcRenderer.invoke('dock:toggle-window-fx', payload),
  minimizeWindow: (hwnd) => ipcRenderer.invoke('dock:minimize-window', hwnd),
  closeWindow: (hwnd) => ipcRenderer.invoke('dock:close-window', hwnd),
  pinItem: (item) => ipcRenderer.invoke('dock:pin-item', item),
  pickDockShortcut: () => ipcRenderer.invoke('dock:pick-shortcut'),
  unpinItem: (itemId) => ipcRenderer.invoke('dock:unpin-item', itemId),
  reorderItems: (orderedIds) => ipcRenderer.invoke('dock:reorder', orderedIds),
  reorderOpenItems: (orderedIds) => ipcRenderer.invoke('dock:reorder-open', orderedIds),
  toggleDesktopHub: () => ipcRenderer.send('desktop:toggle-hub'),
  toggleShelfChest: (pos) => ipcRenderer.send('desktop:toggle-shelf-chest', pos),
  openNewBox: () => ipcRenderer.send('desktop:open-new-box'),
  openSpotlight: () => ipcRenderer.send('desktop:open-spotlight'),
  openSettings: () => ipcRenderer.send('desktop:open-settings'),
  openRecycleCleaner: () => ipcRenderer.send('desktop:open-recycle-cleaner'),
  updateConfig: (patch) => ipcRenderer.invoke('config:update', patch),
  openRecycleBin: () => ipcRenderer.invoke('shell:open-recycle-bin'),
  emptyRecycleBin: () => ipcRenderer.invoke('shell:empty-recycle-bin'),
  reportTrashRect: (rect) => ipcRenderer.send('dock:trash-rect-reply', rect),
  reportItemRect: (reqId, rect) => ipcRenderer.send('dock:item-rect-reply', { reqId, rect }),
  reportAllItemRects: (rects) => ipcRenderer.send('dock:item-rects', rects),
  setIgnoreMouse: (ignore) => ipcRenderer.send('dock:set-ignore-mouse', ignore),
  quitApp: () => ipcRenderer.send('app:quit'),

  onDockUpdated: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('dock:updated', handler);
    return () => ipcRenderer.removeListener('dock:updated', handler);
  },
  onRunningChanged: (cb) => {
    const handler = (_, runningList) => cb(runningList);
    ipcRenderer.on('dock:running-updated', handler);
    return () => ipcRenderer.removeListener('dock:running-updated', handler);
  },
  onConfigUpdated: (cb) => {
    const handler = (_, cfg) => cb(cfg);
    ipcRenderer.on('config:updated', handler);
    return () => ipcRenderer.removeListener('config:updated', handler);
  },
  onIconFx: (cb) => {
    const handler = (_, fx) => cb(fx);
    ipcRenderer.on('dock:icon-fx', handler);
    return () => ipcRenderer.removeListener('dock:icon-fx', handler);
  },
  onVacuumState: (cb) => {
    const handler = (_, st) => cb(st);
    ipcRenderer.on('dock:vacuum-state', handler);
    return () => ipcRenderer.removeListener('dock:vacuum-state', handler);
  },
  onChestState: (cb) => {
    const handler = (_, st) => cb(st);
    ipcRenderer.on('dock:chest-state', handler);
    return () => ipcRenderer.removeListener('dock:chest-state', handler);
  },
  onRequestTrashRect: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('dock:request-trash-rect', handler);
    return () => ipcRenderer.removeListener('dock:request-trash-rect', handler);
  },
  onRequestItemRect: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('dock:request-item-rect', handler);
    return () => ipcRenderer.removeListener('dock:request-item-rect', handler);
  },
});
