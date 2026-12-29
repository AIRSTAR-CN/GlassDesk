const path = require('path');
const fs = require('fs');
const {BrowserWindow, dialog, ipcMain, screen, powerMonitor, app, nativeImage} = require('electron');

function handle(win) {
  return Number(win.getNativeWindowHandle().readBigUInt64LE());
}

function setupExtras({root, nativeRoot, desktop, dock, display, config, scan, groups, harden, refresh}) {
  let bridge;
  try { bridge = require(path.join(nativeRoot, 'native', 'GlassBridge.node')); }
  catch (err) { console.warn('[GlassBridge]',err.message); }
  const senderIs = (evt,win) => win && !win.isDestroyed() && evt.sender === win.webContents;
  const clear = () => bridge?.previews(0, []);
  dock.on('hide',clear);
  dock.webContents.on('render-process-gone', clear);
  dock.webContents.on('did-start-loading',clear);
  ipcMain.handle('preview:set',(evt, tiles) => {
    if (!senderIs(evt,dock) || !bridge) return 0;
    if (!tiles?.length || !dock.isVisible() || !config.livePreviews) return clear();
    const live = new Set(groups().flatMap(g => g.hwnds || []).map(Number));
    const data = [], scale = screen.getDisplayMatching(dock.getBounds()).scaleFactor;
    const [width,height] = dock.getContentSize();
    for (const t of tiles.slice(0,4)) {
      const {x,y,w,h} = t;
      if (!live.has(Number(t.hwnd)) || ![x,y,w,h].every(Number.isFinite) ||
          x<0 || y<0 || w<1 || h<1 || x+w>width+1 || y+h>height+1) return clear();
      data.push(Number(t.hwnd),...[x,y,w,h].map(v=>Math.round(v*scale)));
    }
    return bridge.previews(handle(dock),data);
  });

  let tray = null, transferActive=false, auto=false, hideTimer, dragTimer, idleTimer;
  const entries = new Map();
  const view = () => [...entries].map(([id,file]) => ({id,name:path.basename(file),dir:path.dirname(file)}));
  const emit = (message='') => {
    if (tray && !tray.isDestroyed()) tray.webContents.send('shelf:state',{items:view(),message,busy:transferActive});
  };
  const filesFor = ids => Array.from(new Set(ids)).map(id=>entries.get(id)).filter(Boolean);
  const position = () => {
    if (!tray || tray.isDestroyed()) return;
    const area=display().workArea;
    const width=Math.min(356,area.width), height=Math.min(414,area.height);
    tray.setBounds({x:area.x+area.width-width,y:area.y+Math.round((area.height-height)/2),width,height});
  };
  function show(transient=false) {
    if (!config.shelfEnabled) return;
    clearTimeout(hideTimer);hideTimer=null;
    auto=transient;
    if (!tray || tray.isDestroyed()) {
      tray=new BrowserWindow({
        width:356,height:414,frame:false,show:false,transparent:true,skipTaskbar:true,
        alwaysOnTop:true,resizable:false,maximizable:false,minimizable:false,hasShadow:false,
        title:'GlassDesk · 文件中转站',
        webPreferences:{preload:path.join(__dirname,'preloadShelf.js'),contextIsolation:true,sandbox:true,nodeIntegration:false},
      });
      harden(tray);
      tray.on('closed',()=>{tray=null;});
      tray.loadFile(path.join(root,'src/renderer/shelf/index.html'));
    }
    position();
    tray.showInactive();
    emit();
  }
  async function collect(files) {
    if (!config.shelfEnabled || !Array.isArray(files)) return;
    const added = [];
    for (const file of files.slice(0,256)) {
      if (entries.size>=256 || typeof file!=='string' || !path.isAbsolute(file) ||
        /[\0*?]/.test(file) || path.parse(file).root===file) continue;
      const id=path.normalize(file).toLowerCase();
      if(entries.has(id)) continue;
      try { await fs.promises.access(file); } catch { continue; }
      if(entries.size>=256 || entries.has(id))continue;
      entries.set(id,file);
      added.push(id);
    }
    show();
    emit(added.length?'暂存了 '+added.length+' 项，原文件未移动':entries.size>=256?'中转站已满（256 项）':'没有新增文件');
  }
  const isDesktopItem = f => scan()?.allItems?.some(i=>i.path===f) ||
    scan()?.boxes?.some(b=>b.items?.some(i=>i.path===f));
  ipcMain.on('shelf:desktop',(evt,file)=>{
    if(!senderIs(evt,desktop))return;
    if(!file) show();
    else if(isDesktopItem(file)) collect([file]);
  });
  ipcMain.on('shelf:drop',(evt,files,internal)=>{
    if(!senderIs(evt,tray))return;
    if(files?.length) collect(files);
    else if(internal && isDesktopItem(internal)) collect([internal]);
  });
  ipcMain.on('shelf:command',async(evt,command,ids=[])=>{
    if(!senderIs(evt,tray) || !Array.isArray(ids))return;
    if(command==='ready')return emit();
    if(command==='hide'){if(!transferActive)tray.hide();return;}
    if(transferActive)return;
    const files=filesFor(ids);
    if(command==='remove'){ids.forEach(id=>entries.delete(id));return emit('仅移除暂存记录');}
    if(command==='add'){
      auto=false;
      const pick=await dialog.showOpenDialog(tray,{title:'暂存文件',properties:['openFile','multiSelections']});
      if(!pick.canceled)await collect(pick.filePaths);
      return;
    }
    if(!files.length)return;
    if(command==='drag'){
      try {
        evt.sender.startDrag({file:files[0],files,icon:nativeImage.createFromPath(path.join(root,'assets','app-icon.png')).resize({width:36,height:36})});
      } catch { emit('无法拖出，请使用下方复制或移动按钮'); }
      return;
    }
    if(!['copy','move'].includes(command))return;
    if(!bridge)return emit('未加载 Windows 组件，请使用拖出操作');
    transferActive=true;auto=false;emit('正在选择目标文件夹…');
    let message='';
    try {
      const move=command==='move';
      const pick=await dialog.showOpenDialog(tray,{title:move?'移动到…':'复制到…',properties:['openDirectory','createDirectory']});
      if(pick.canceled)return;
      const dest=pick.filePaths[0];
      const inside=(a,b)=>{const rel=path.relative(a,b);return rel==='' || (!path.isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+path.sep));};
      for(const file of files){
        await fs.promises.access(file);
        if(inside(file,dest)||files.some(other=>file!==other && inside(file,other))){
          message='不能选择自身、子目录或重叠的源目录';return;
        }
        if(move && !path.relative(path.dirname(file),dest)){message='目标文件夹包含原文件，请选择其他位置';return;}
      }
      if(move){
        const result=await dialog.showMessageBox(tray,{type:'question',title:'移动原文件',message:'移动所选 '+files.length+' 项？',
          detail:'原文件将移到 '+dest+'。同名文件会自动改名。',buttons:['取消','移动'],defaultId:0,cancelId:0});
        if(result.response!==1)return;
      }
      emit(move?'正在移动…':'正在复制…');
      const ok=await bridge.transfer(handle(tray),files,dest,move?1:0);
      if(move){
        for(const id of ids)if(entries.has(id)&&!fs.existsSync(entries.get(id)))entries.delete(id);
        refresh();
      }
      message=ok?(move?'已移动 ':'已复制 ')+files.length+' 项':'操作未全部完成，请检查目标文件夹';
    } catch {message='无法访问文件，请检查路径和权限';}
    finally {transferActive=false; emit(message);}
  });
  let start=null, inEdge=false, idle=false;
  const idleState=flag=>{
    if(idle===flag)return;
    idle=flag;
    if(!desktop.isDestroyed())desktop.webContents.send('desktop:command',{type:'music-idle',idle});
  };
  // While sorting GlassDesk items, reserve the right edge for category tabs.
  // The drag strip offers an explicit file-shelf target.
  let sorting = false;
  ipcMain.on('boxes:dragging',(evt,active)=>{
    if(senderIs(evt,desktop)) sorting=!!active;
  });
  desktop.webContents.on('did-start-loading',()=>{sorting=false;});
  function tick(){
    if(!bridge.leftDown()){
      start=null; inEdge=false;
      if(auto && tray?.isVisible() && !hideTimer)hideTimer=setTimeout(()=>{
        hideTimer=null;if(auto&&!transferActive)tray?.hide();
      },850);
      return;
    }
    if(sorting && config.organizeMode==='edge-peek')return;
    const p=screen.getCursorScreenPoint();
    if(!start){start=p;return;}
    if(inEdge || tray?.isVisible() || Math.hypot(p.x-start.x,p.y-start.y)<24)return;
    const area=display().workArea;
    const dx=area.x+area.width-p.x;
    if(dx>0 && dx<=(sorting?10:34) && Math.abs(p.y-area.y-area.height/2)<180){
      inEdge=true;
      show(true);
    }
  }
  function update(next){
    config=next;
    if(!config.livePreviews)clear();
    if(!config.shelfEnabled){
      clearInterval(dragTimer);dragTimer=null;start=null;
      if(!transferActive)tray?.hide();
    } else if(bridge&&!dragTimer)dragTimer=setInterval(tick,90);
    if(!config.musicIdle){clearInterval(idleTimer);idleTimer=null;idleState(false);}
    else if(!idleTimer)idleTimer=setInterval(()=>idleState(powerMonitor.getSystemIdleTime()>=60),600);
  }
  update(config);
  app.once('before-quit',()=>{clearInterval(dragTimer);clearInterval(idleTimer);clearTimeout(hideTimer);clear();tray?.destroy();});
  return {show:()=>show(false),update,position};
}
module.exports={setupExtras};

