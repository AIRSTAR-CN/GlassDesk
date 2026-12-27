const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fxAPI', {
  onPlay: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('fx:play', handler);
    return () => ipcRenderer.removeListener('fx:play', handler);
  },
  onPrewarmSnap: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('fx:prewarm-snap', handler);
    return () => ipcRenderer.removeListener('fx:prewarm-snap', handler);
  },
  onWarmup: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('fx:warmup', handler);
    return () => ipcRenderer.removeListener('fx:warmup', handler);
  },
  onCancel: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('fx:cancel', handler);
    return () => ipcRenderer.removeListener('fx:cancel', handler);
  },
  notifyWarmupDone: () => ipcRenderer.send('fx:warmup-done'),
  notifyPhase: (runId, phase) => ipcRenderer.send('fx:phase', { runId, phase }),
  notifyDone: (runId) => ipcRenderer.send('fx:done', { runId }),
});
