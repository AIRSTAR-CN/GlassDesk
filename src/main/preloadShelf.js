const {ipcRenderer,contextBridge,webUtils}=require('electron');
contextBridge.exposeInMainWorld('shelf',{
  onState:fn=>ipcRenderer.on('shelf:state',(_,state)=>fn(state)),
  send:(cmd,ids)=>ipcRenderer.send('shelf:command',cmd,ids),
  drop:(files,item)=>ipcRenderer.send('shelf:drop',files.map(f=>webUtils?.getPathForFile?.(f)||f.path).filter(Boolean),item),
});
