const fs = require('fs');
const path = require('path');
const {
  app,
  BrowserWindow,
  ipcMain,
  shell,
  screen,
  Tray,
  Menu,
  nativeImage,
  globalShortcut,
  clipboard,
  dialog,
  protocol,
} = require('electron');
const { spawn } = require('child_process');

const { ConfigStore } = require('./configStore');
const { IconService } = require('./iconService');
const { DesktopScanner, categoryMovePatch } = require('./desktopScanner');
const { AudioService } = require('./audioService');
const { MediaService } = require('./mediaService');
const { pinIndex, TaskbarService, readWindowsTaskbarPinnedApps } = require('./taskbarService');
const { TrashCleanerService } = require('./trashCleanerService');
const { NativeHost } = require('./nativeHost');
const { isNetEaseItem, launchNetEaseWithBridge, patchNetEaseShortcuts, BRIDGE_PORT } = require('./neteaseBridge');
const { buildDefaultDockItems, getRunningProcessNames } = require('./dockApps');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const NATIVE_ROOT = app.isPackaged ? process.resourcesPath : PROJECT_ROOT;
const INSTALL_ROOT = app.isPackaged ? path.dirname(app.getPath('exe')) : PROJECT_ROOT;
// Keep userData unified across dev & packaged .exe so user config/custom boxes/Dock pins carry over seamlessly
try {
  app.setPath('userData', path.join(app.getPath('appData'), 'glassdesk-win11'));
} catch {}
const DOCK_WINDOW_HEIGHT = 360;

function getStartupShortcutPath() {
  return path.join(
    app.getPath('appData'),
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup',
    'GlassDesk.lnk'
  );
}

function isAutoStartEnabled() {
  try {
    return fs.existsSync(getStartupShortcutPath());
  } catch {
    return false;
  }
}

function setAutoStartEnabled(enabled) {
  const lnkPath = getStartupShortcutPath();
  try {
    if (enabled) {
      const dir = path.dirname(lnkPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const target = app.isPackaged
        ? (process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe'))
        : path.join(PROJECT_ROOT, 'start-glassdesk.vbs');
      const iconPath = app.isPackaged
        ? target
        : path.join(PROJECT_ROOT, 'assets', 'app-icon.ico');
      const ok = shell.writeShortcutLink(lnkPath, 'create', {
        target,
        cwd: path.dirname(target),
        description: 'GlassDesk 磨砂桌面管理',
        icon: fs.existsSync(iconPath) ? iconPath : undefined,
        iconIndex: 0,
      });
      if (!ok) return { ok: false, enabled: isAutoStartEnabled() };
    } else if (fs.existsSync(lnkPath)) {
      fs.unlinkSync(lnkPath);
    }
    if (tray) rebuildTray();
    return { ok: true, enabled: isAutoStartEnabled() };
  } catch (err) {
    return { ok: false, enabled: isAutoStartEnabled(), error: err.message };
  }
}
const { watchWindow, snapshot } = require('./desktopSession');
const verifying = process.argv.some(arg => arg.startsWith('--verify-dir='));
let session = () => {};
let origins = [];
let ready = false;
let mode = 'intro';
let lastChestToggleAt = 0;
let introCompleteFlag = false;
let fxWarmupRan = false;
let preShowHideTimer = null;
let rebuildTray = () => {};
let loweringTimer;
let chestBoundsRestoreTimer = null;
function lowerWhenIdle() {
  clearTimeout(loweringTimer);
  if (mode !== 'dialog' && mode !== 'chest' && desktopWindow && !desktopWindow.isDestroyed() && desktopWindow.isVisible()) {
    session('lower');
  }
}

function syncIcons() {
  const cfg = configStore.get();
  const active = ready && !isQuitting && desktopWindow?.isVisible() &&
    cfg.hideOriginalIcons && cfg.showPublicDesktop && cachedScanResult?.totalItems > 0 &&
    !cachedScanResult.scanIncomplete;
  session(active ? 'on' : 'off');
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'glass-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

let configStore;
let iconService;
let desktopScanner;
let nativeHost = null;
let audioService = null;
let mediaService = null;
let taskbarService = null;
let trashCleanerService = null;
let desktopWindow = null;
let extras;
let dockWindow = null;
let fxWindow = null;
let tray = null;
const windowSnapCache = new Map();
const preSnapCache = new Map();
const recentMinimizeFxAt = new Map();
const pendingFxRuns = new Map();
let desktopOccluded = false;
let pendingTrashRectResolver = null;
const pendingItemRectResolvers = new Map();
let lastResolvedDockData = null;
let cachedDockItemRects = Object.create(null);
let itemRectSeq = 0;
let fxRunSeq = 0;
let systemWallpaperPath = '';
let cachedScanResult = null;
let runningPollTimer = null;
let isQuitting = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showDesktopHub();
  });
}

function getMimeType(filePath) {
  const ext = path.extname(filePath || '').toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.bmp') return 'image/bmp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
}

function registerAssetProtocol() {
  protocol.handle('glass-asset', async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname === 'icon') {
        const key = path.basename(url.pathname, '.png');
        const filePath = iconService.resolveCachedFile(key);
        if (filePath && fs.existsSync(filePath)) {
          const buf = fs.readFileSync(filePath);
          return new Response(buf, {
            headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' },
          });
        }
        return new Response(null, { status: 404 });
      }

      if (url.hostname === 'win-snap') {
        const safeName = path.basename(url.pathname).replace(/[^a-zA-Z0-9._-]/g, '');
        const snapPath = path.join(app.getPath('userData'), 'win-snaps', safeName);
        if (fs.existsSync(snapPath)) {
          const buf = fs.readFileSync(snapPath);
          return new Response(buf, {
            headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' },
          });
        }
        return new Response(null, { status: 404 });
      }

      if (url.hostname === 'media-cover') {
        const coverPath = mediaService?.resolveCoverFile(path.basename(url.pathname));
        if (coverPath && fs.existsSync(coverPath)) {
          const buf = fs.readFileSync(coverPath);
          return new Response(buf, {
            headers: { 'access-control-allow-origin': 'null', 'content-type': getMimeType(coverPath), 'cache-control': 'public, max-age=3600' },
          });
        }
        return new Response(null, { status: 404 });
      }

      if (url.hostname === 'backdrop') {
        const snapPath = path.join(app.getPath('userData'), 'backdrop-snap.jpg');
        if (fs.existsSync(snapPath)) {
          const buf = fs.readFileSync(snapPath);
          return new Response(buf, {
            headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' },
          });
        }
        return new Response(null, { status: 404 });
      }

      if (url.hostname === 'wallpaper') {
        const cfg = configStore.get();
        let wpPath = '';
        if (cfg.wallpaperMode === 'custom' && cfg.customWallpaperPath && fs.existsSync(cfg.customWallpaperPath)) {
          wpPath = cfg.customWallpaperPath;
        } else if (systemWallpaperPath && fs.existsSync(systemWallpaperPath)) {
          wpPath = systemWallpaperPath;
        }
        if (wpPath) {
          const buf = fs.readFileSync(wpPath);
          return new Response(buf, {
            headers: { 'access-control-allow-origin': 'null', 'content-type': getMimeType(wpPath), 'cache-control': 'no-cache' },
          });
        }
        return new Response(null, { status: 404 });
      }

      return new Response(null, { status: 404 });
    } catch {
      return new Response(null, { status: 500 });
    }
  });
}

function createTrayIcon() {
  const iconPath = path.join(PROJECT_ROOT, 'assets', 'tray-icon.png');
  if (fs.existsSync(iconPath)) {
    return nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  }
  return nativeImage.createEmpty();
}

let preferredDisplayId = null;
function deskDisplay() {
  return (preferredDisplayId !== null && screen.getAllDisplays().find(d => d.id === preferredDisplayId))
    || screen.getPrimaryDisplay();
}

function selectDisplay(id, startup = false) {
  preferredDisplayId = id;
  const display = deskDisplay();
  if (id !== null || screen.getAllDisplays().length > 1 || configStore.get().layoutDisplayId != null) {
    configStore.useDisplay(id, display.id, screen.getPrimaryDisplay().id);
  }
  if (startup) return;
  windowSnapCache.clear();
  preSnapCache.clear();
  cachedDockItemRects = Object.create(null);
  origins = [];
  extras?.position();
  syncWindowGeometries();
  broadcastConfig(configStore.get());
}

function displayMenu() {
  const displays = screen.getAllDisplays();
  if (displays.length < 2 && preferredDisplayId === null) return [];
  const choice = (label, id) => ({
    label, type: 'radio', checked: preferredDisplayId === id,
    click: () => selectDisplay(id),
  });
  const submenu = [
    choice('跟随系统主屏', null),
    ...displays.map((d, i) => choice(
      (i + 1) + ' · ' + (d.label || '显示器') + ' (' + d.size.width + ' × ' + d.size.height + ')', d.id)),
  ];
  if (preferredDisplayId !== null && deskDisplay().id !== preferredDisplayId) {
    submenu.push({ label: '所选屏幕已断开，暂用主屏', enabled: false });
  }
  return [{ label: 'GlassDesk 所在屏幕', submenu }];
}

function getDesktopBounds() {
  const display = deskDisplay();
  return { ...display.workArea };
}

function getChestDesktopBounds() {
  const b = getDesktopBounds();
  // Keep the elevated "文件管理集" overlay strictly smaller than both display.bounds and workArea
  // (4 DIP off right & bottom, top-left anchored so desktop widgets never shift).
  // Prevents Wallpaper Engine's "pause when fullscreen/maximized" rules from pausing live wallpapers.
  return {
    x: b.x,
    y: b.y,
    width: Math.max(320, b.width - 4),
    height: Math.max(240, b.height - 4),
  };
}

function getDockBounds() {
  const display = deskDisplay();
  const cfg = configStore.get();
  const useBottom = cfg.dock && cfg.dock.position === 'screen-bottom';
  const area = useBottom ? display.bounds : display.workArea;
  return {
    x: area.x,
    y: area.y + area.height - DOCK_WINDOW_HEIGHT,
    width: area.width,
    height: DOCK_WINDOW_HEIGHT,
  };
}

function hardenWindowNavigation(win) {
  if (!win || win.isDestroyed()) return;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function cleanupStaleWindowSnaps() {
  try {
    const snapDir = path.join(app.getPath('userData'), 'win-snaps');
    if (!fs.existsSync(snapDir)) return;
    for (const name of fs.readdirSync(snapDir)) {
      if (name.endsWith('.jpg')) {
        try { fs.unlinkSync(path.join(snapDir, name)); } catch {}
      }
    }
  } catch {}
}

function createDesktopWindow() {
  const bounds = getDesktopBounds();
  desktopWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    skipTaskbar: true,
    focusable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    title: 'GlassDesk 磨砂桌面管理',
    webPreferences: {
      preload: path.join(__dirname, 'preloadDesktop.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (!verifying) session = watchWindow(desktopWindow, nativeHost);
  desktopWindow.setIgnoreMouseEvents(true, { forward: true });
  desktopWindow.on('show', () => {
    syncIcons();
    syncAudioService();
    syncMediaService();
    if (mode !== 'dialog' && mode !== 'chest') session('lower');
  });
  desktopWindow.on('hide', () => {
    syncAudioService();
    syncMediaService();
  });
  desktopWindow.on('focus', lowerWhenIdle);
  desktopWindow.on('blur', () => {
    if (mode === 'chest') {
      setTimeout(() => {
        if (mode !== 'chest' || isQuitting) return;
        if (Date.now() - lastChestToggleAt < 340) return;
        if (desktopWindow && !desktopWindow.isDestroyed()) {
          desktopWindow.webContents.send('desktop:command', { type: 'close-shelf-chest' });
        }
      }, 90);
      return;
    }
    if (mode !== 'dialog') session('lower');
  });
  desktopWindow.on('unresponsive', () => session('off'));
  desktopWindow.on('responsive', syncIcons);
  desktopWindow.webContents.on('render-process-gone', quitCleanly);
  desktopWindow.webContents.on('did-start-loading', () => {
    ready = false;
    session('off');
  });
  hardenWindowNavigation(desktopWindow);
  desktopWindow.loadFile(path.join(PROJECT_ROOT, 'src', 'renderer', 'desktop', 'index.html'))
    .catch(err => { console.error(err); quitCleanly(); });

  desktopWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      desktopWindow.hide();
    }
  });
}

function createDockWindow() {
  const bounds = getDockBounds();
  dockWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    show: false,
    title: 'GlassDesk Dock',
    webPreferences: {
      preload: path.join(__dirname, 'preloadDock.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  dockWindow.setAlwaysOnTop(true, 'floating');
  dockWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  dockWindow.setIgnoreMouseEvents(true, { forward: true });
  hardenWindowNavigation(dockWindow);

  dockWindow.loadFile(path.join(PROJECT_ROOT, 'src', 'renderer', 'dock', 'index.html'));

  dockWindow.once('ready-to-show', () => {
    if (!dockWindow || dockWindow.isDestroyed()) return;
    if (configStore.get().dock.visible) {
      dockWindow.showInactive();
    }
  });

  dockWindow.on('focus', () => {
    if (mode === 'menu' && desktopWindow && !desktopWindow.isDestroyed()) {
      desktopWindow.webContents.send('desktop:command', { type: 'hide-context-menu' });
    }
  });

  dockWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      dockWindow.hide();
    }
  });
}

function createFxWindow() {
  const b = deskDisplay().bounds;
  fxWindow = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    show: false,
    title: 'GlassDesk FX',
    webPreferences: {
      preload: path.join(__dirname, 'preloadFx.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  fxWindow.setAlwaysOnTop(true, 'screen-saver');
  fxWindow.setIgnoreMouseEvents(true);
  fxWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  hardenWindowNavigation(fxWindow);
  fxWindow.loadFile(path.join(PROJECT_ROOT, 'src', 'renderer', 'fx', 'index.html'));

  // Defer silent GPU/DirectComposition shader warmup until AFTER startup gather animation completes,
  // so it NEVER steals GPU frames during the initial desktop fly-in animation!
  fxWindow.webContents.once('did-finish-load', () => {
    if (verifying || isQuitting) return;
    setTimeout(() => triggerFxWarmupOnce(), 3600);
  });

  fxWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      fxWindow.hide();
    }
  });
}

function triggerFxWarmupOnce() {
  if (fxWarmupRan || verifying || isQuitting) return;
  if (!fxWindow || fxWindow.isDestroyed() || pendingFxRuns.size > 0) return;
  fxWarmupRan = true;
  try {
    fxWindow.setOpacity(0);
    fxWindow.showInactive();
    fxWindow.webContents.send('fx:warmup');
    taskbarService?.inspectAndCaptureWindow(0, '');
  } catch {}
  setTimeout(() => {
    if (!fxWindow || fxWindow.isDestroyed()) return;
    if (pendingFxRuns.size === 0) {
      try { fxWindow.hide(); } catch {}
    }
    try { fxWindow.setOpacity(1); } catch {}
  }, 420);
}

function showFxOverlay(primary) {
  if (!fxWindow || fxWindow.isDestroyed()) return;
  clearTimeout(preShowHideTimer);
  preShowHideTimer = null;
  const cur = fxWindow.getBounds();
  if (cur.x !== primary.x || cur.y !== primary.y || cur.width !== primary.width || cur.height !== primary.height) {
    fxWindow.setBounds(primary, false);
  }
  try { fxWindow.setOpacity(1); } catch {}
  if (!fxWindow.isVisible()) {
    fxWindow.showInactive();
  }
  fxWindow.moveTop();
}

function syncWindowGeometries() {
  clearTimeout(chestBoundsRestoreTimer);
  if (desktopWindow && !desktopWindow.isDestroyed()) {
    const b = mode === 'chest' ? getChestDesktopBounds() : getDesktopBounds();
    desktopWindow.setBounds(b, false);
  }
  if (dockWindow && !dockWindow.isDestroyed()) {
    const db = getDockBounds();
    dockWindow.setBounds(db, false);
  }
  if (fxWindow && !fxWindow.isDestroyed()) {
    const fb = deskDisplay().bounds;
    fxWindow.setBounds(fb, false);
  }
}

function showDesktopHub() {
  if (!ready || !desktopWindow || desktopWindow.isDestroyed()) return;
  if (desktopWindow.isMinimized()) desktopWindow.restore();
  desktopWindow.showInactive();
  if (mode !== 'dialog') session('lower');
  syncIcons();
  if (dockWindow && !dockWindow.isDestroyed() && configStore.get().dock.visible) {
    dockWindow.moveTop();
  }
}

function toggleDesktopHub() {
  if (!desktopWindow || desktopWindow.isDestroyed()) return;
  if (desktopWindow.isVisible() && !desktopWindow.isMinimized()) {
    desktopWindow.hide();
  } else {
    showDesktopHub();
  }
}

const PROCESS_ALIASES = {
  'wt.exe': 'windowsterminal.exe',
  'windowsterminal.exe': 'wt.exe',
  'calc.exe': 'calculatorapp.exe',
  'calculatorapp.exe': 'calc.exe',
};

function resolvePinnedTargetMeta(pin) {
  let targetPath = pin.targetPath || pin.path || '';
  let proc = (pin.processName || '').toLowerCase();
  let pkgPrefix = '';
  const rawPath = String(pin.path || '');
  const lowPath = rawPath.toLowerCase();
  if (lowPath.startsWith('shell:appsfolder\\')) {
    const aumid = rawPath.slice('shell:appsfolder\\'.length);
    const cut = aumid.search(/[_!]/);
    pkgPrefix = (cut > 0 ? aumid.slice(0, cut) : aumid).toLowerCase();
  } else if (!proc && targetPath) {
    const ext = path.extname(targetPath).toLowerCase();
    if (ext === '.lnk') {
      try {
        const lnk = shell.readShortcutLink(targetPath);
        if (lnk && lnk.target) {
          targetPath = lnk.target;
          proc = path.basename(lnk.target).toLowerCase();
        }
      } catch {}
    } else if (ext === '.exe') {
      proc = path.basename(targetPath).toLowerCase();
    }
  }
  return {
    targetLower: String(targetPath || '').toLowerCase(),
    proc,
    pkgPrefix,
    nameLower: String(pin.name || '').trim().toLowerCase(),
  };
}

function matchPinnedToTaskbarGroup(pinMeta, group) {
  if (!group || group.key === 'special:recyclebin') return false;
  const gExe = (group.exePath || '').toLowerCase();
  const gProc = (group.processName || '').toLowerCase();
  if (pinMeta.pkgPrefix) {
    if (gExe && gExe.includes('\\windowsapps\\' + pinMeta.pkgPrefix)) return true;
    const gName = String(group.name || '').trim().toLowerCase();
    if (pinMeta.nameLower && gName && (gName === pinMeta.nameLower || gName.includes(pinMeta.nameLower))) return true;
  }
  if (pinMeta.targetLower && !pinMeta.targetLower.startsWith('shell:') && gExe && pinMeta.targetLower === gExe) return true;
  if (pinMeta.proc && gProc) {
    if (pinMeta.proc === gProc) return true;
    if (PROCESS_ALIASES[pinMeta.proc] === gProc) return true;
  }
  return false;
}

async function resolveDockItemsWithIcons() {
  const cfg = configStore.get();
  let items = cfg.dock.pinnedItems;
  if (!Array.isArray(items)) {
    items = buildDefaultDockItems();
    configStore.update({ dock: { pinnedItems: items } });
  }

  const syncTaskbar = cfg.dock.syncTaskbar !== false;
  const taskbarGroups = syncTaskbar && taskbarService ? taskbarService.getLatestGroups() : [];

  // Match pinned items against live Windows Taskbar app groups
  const matchedGroupKeys = new Set();
  const metadata = items.map(resolvePinnedTargetMeta);
  const pinnedWithLive = items.map((pin, index) => {
    const meta = metadata[index];
    const ambiguous = meta.proc && metadata.some((other, i) => i !== index &&
      (other.proc === meta.proc || other.targetLower === meta.targetLower));
    // A shared executable cannot identify which profile or game is open.
    // Let those launchers open their own .lnk and keep live windows in the open group.
    const launcher = ambiguous && /\.lnk$/i.test(pin.path);
    const group = !launcher && taskbarGroups.find(g =>
      (!ambiguous || !g.exePath || g.exePath.toLowerCase() === meta.targetLower) &&
      matchPinnedToTaskbarGroup(meta, g));
    if (group) {
      matchedGroupKeys.add(group.key);
      return {
        ...pin,
        isPinned: true,
        isRunning: true,
        isActive: group.isActive,
        isMinimized: group.isMinimized,
        activeHwnd: group.activeHwnd,
        hwnds: group.hwnds,
        windowCount: group.windowCount,
        windowTitle: group.windowTitle,
        windows: group.windows,
      };
    }
    return {
      ...pin,
      processName: ambiguous ? '' : pin.processName,
      isPinned: true,
      isRunning: false,
      isActive: false,
      isMinimized: false,
      activeHwnd: null,
      hwnds: [],
      windowCount: 0,
      windowTitle: '',
      windows: [],
    };
  });

  // Separate Recycle Bin Explorer windows onto the right-side Recycle Bin Dock icon
  const recycleBinGroup = taskbarGroups.find((g) => g.key === 'special:recyclebin') || null;

  // Remaining open Windows Taskbar apps that are not pinned -> show dynamically in Dock!
  const unpinnedOpen = taskbarGroups.filter((g) => g.key !== 'special:recyclebin' && !matchedGroupKeys.has(g.key));

  const iconEntries = [];
  for (const i of pinnedWithLive) {
    if (i.path && (i.path.toLowerCase().startsWith('shell:') || fs.existsSync(i.path))) {
      let mtimeMs = 0;
      if (!i.path.toLowerCase().startsWith('shell:')) {
        try { mtimeMs = fs.statSync(i.path).mtimeMs; } catch {}
      }
      iconEntries.push({ path: i.path, mtimeMs });
    }
  }
  for (const g of unpinnedOpen) {
    if (g.exePath && fs.existsSync(g.exePath)) {
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(g.exePath).mtimeMs; } catch {}
      iconEntries.push({ path: g.exePath, mtimeMs });
    }
  }

  // Extract state-aware Full vs Empty Recycle Bin 128x128 icon once live count is known
  const recycleBinCount = taskbarService ? taskbarService.getRecycleBinCount() : null;
  const recycleBinIconMtime = recycleBinCount === null ? 1 : (recycleBinCount > 0 ? 20000 : 10000);
  iconEntries.push({ path: 'shell:RecycleBinFolder', mtimeMs: recycleBinIconMtime });

  const iconMap = await iconService.ensureIcons(iconEntries);

  const enrichedPinned = pinnedWithLive.map((item) => ({
    ...item,
    iconUrl: iconMap.get(item.path) || null,
  }));

  const enrichedOpen = unpinnedOpen.map((g) => {
    let iconUrl = g.exePath ? iconMap.get(g.exePath) || null : null;
    // Prefer UWP/window live HICON if available (e.g., Windows Settings, Calculator, Elevated Admin apps)
    if (g.hiconPath && fs.existsSync(g.hiconPath) && (g.isUwp || !iconUrl)) {
      const baseName = path.basename(g.hiconPath);
      iconUrl = `glass-asset://icon/${baseName}`;
    }
    return {
      id: `open-${g.key}`,
      name: g.name,
      windowTitle: g.windowTitle,
      path: g.exePath || '',
      processName: g.processName,
      isPinned: false,
      isOpenOnly: true,
      isRunning: true,
      isActive: g.isActive,
      isMinimized: g.isMinimized,
      activeHwnd: g.activeHwnd,
      hwnds: g.hwnds,
      windowCount: g.windowCount,
      windows: g.windows,
      iconUrl,
      fallbackIcon: 'app',
    };
  });

  const recycleBinIconUrl = iconMap.get('shell:RecycleBinFolder') || null;

  const hideOnMaximized = cfg.dock?.hideOnMaximized !== false;
  const maximizedHidden = Boolean(hideOnMaximized && taskbarService?.hasMaximizedForegroundWindow());

  const resolved = {
    items: enrichedPinned,
    openItems: enrichedOpen,
    recycleBinIconUrl,
    maximizedHidden,
    recycleBin: {
      count: recycleBinCount === null ? 0 : recycleBinCount,
      known: recycleBinCount !== null,
      iconUrl: recycleBinIconUrl,
      isRunning: Boolean(recycleBinGroup),
      isActive: Boolean(recycleBinGroup?.isActive),
      isMinimized: Boolean(recycleBinGroup?.isMinimized),
      activeHwnd: recycleBinGroup?.activeHwnd || null,
      hwnds: recycleBinGroup?.hwnds || [],
      windowCount: recycleBinGroup?.windowCount || 0,
      windows: recycleBinGroup?.windows || [],
      windowTitle: recycleBinGroup?.windowTitle || '',
    },
    config: configStore.get(),
  };
  lastResolvedDockData = resolved;
  return resolved;
}

let desktopScanSeq = 0;
async function broadcastDesktopRefresh() {
  const seq = ++desktopScanSeq;
  try {
    const result = await desktopScanner.scan();
    if (seq !== desktopScanSeq) return;
    cachedScanResult = result;
    if (desktopWindow && !desktopWindow.isDestroyed()) {
      syncIcons();
      desktopWindow.webContents.send('desktop:updated', cachedScanResult);
    }
  } catch (err) {
    console.warn('[Main] Refresh error:', err.message);
  }
}

async function broadcastDockUpdate() {
  try {
    const payload = await resolveDockItemsWithIcons();
    if (dockWindow && !dockWindow.isDestroyed()) {
      dockWindow.webContents.send('dock:updated', payload);
      // Derive running process names directly from TaskbarSync live groups (eliminates every-3.5s tasklist.exe spawning!)
      if (configStore.get().dock?.syncTaskbar !== false && taskbarService) {
        const runningSet = new Set();
        for (const g of taskbarService.getLatestGroups()) {
          const p = (g.processName || '').toLowerCase();
          if (!p) continue;
          runningSet.add(p);
          if (PROCESS_ALIASES[p]) runningSet.add(PROCESS_ALIASES[p]);
        }
        dockWindow.webContents.send('dock:running-updated', Array.from(runningSet));
      }
    }
  } catch (err) {
    console.warn('[Main] Dock update error:', err.message);
  }
}

function pruneClosedWindowCaches(groups) {
  if (!Array.isArray(groups)) return;
  const liveHwnds = new Set();
  for (const g of groups) {
    if (!g || !Array.isArray(g.hwnds)) continue;
    for (const h of g.hwnds) liveHwnds.add(h);
  }
  const now = Date.now();
  for (const h of Array.from(windowSnapCache.keys())) {
    if (!liveHwnds.has(h)) windowSnapCache.delete(h);
  }
  for (const [h, entry] of Array.from(preSnapCache.entries())) {
    if (!liveHwnds.has(h) || now - (entry?.ts || 0) > 8000) preSnapCache.delete(h);
  }
  for (const [h, ts] of Array.from(recentMinimizeFxAt.entries())) {
    if (!liveHwnds.has(h) || now - ts > 15000) recentMinimizeFxAt.delete(h);
  }
}

function syncDesktopOcclusion() {
  const nextOccluded = !verifying && !isQuitting &&
    mode !== 'dialog' && mode !== 'chest' &&
    Boolean(taskbarService?.hasMaximizedForegroundWindow());
  if (nextOccluded === desktopOccluded) return;
  desktopOccluded = nextOccluded;
  syncAudioService();
  syncMediaService();
  if (desktopWindow && !desktopWindow.isDestroyed()) {
    desktopWindow.webContents.send('desktop:command', { type: 'occlusion', occluded: desktopOccluded });
  }
}

function isIntroBlockingServices(cfg) {
  return !introCompleteFlag && !verifying &&
    cfg.playIntroOnLaunch !== false &&
    (cfg.organizeMode || 'default') === 'default';
}

function syncAudioService() {
  if (!audioService || verifying || isQuitting) return;
  const cfg = configStore.get();
  if (isIntroBlockingServices(cfg)) return;
  const shouldRun = !desktopOccluded && Boolean(cfg.audioWave?.enabled) && desktopWindow && !desktopWindow.isDestroyed() && desktopWindow.isVisible();
  if (shouldRun) audioService.start();
  else audioService.stop();
}

function syncMediaService() {
  if (!mediaService || verifying || isQuitting) return;
  const cfg = configStore.get();
  if (isIntroBlockingServices(cfg)) return;
  const lwEnabled = cfg.lyricsWheel?.enabled !== false;
  const bridgeEnabled = cfg.lyricsWheel?.neteaseBridge !== false;
  const visible = Boolean(desktopWindow && !desktopWindow.isDestroyed() && desktopWindow.isVisible());
  const shouldRunNative = !desktopOccluded && lwEnabled && visible;
  if (shouldRunNative) {
    mediaService.start(bridgeEnabled);
  } else {
    // Keep loopback NetEase WebSocket alive (0% CPU) during temporary maximized occlusion for 0ms resume
    mediaService.stop(Boolean(desktopOccluded && lwEnabled && visible && bridgeEnabled));
  }
}

function syncTaskbarService() {
  if (!taskbarService || verifying || isQuitting) return;
  const cfg = configStore.get();
  const shouldRun = Boolean(cfg.dock?.visible) && (cfg.dock?.syncTaskbar !== false || cfg.dock?.hideOnMaximized !== false);
  if (shouldRun) taskbarService.start();
  else {
    taskbarService.stop();
    syncDesktopOcclusion();
  }
}

function broadcastConfig(cfg) {
  extras?.update(cfg);
  if (tray) rebuildTray();
  if (desktopWindow && !desktopWindow.isDestroyed()) {
    desktopWindow.webContents.send('config:updated', cfg);
    syncIcons();
    syncAudioService();
    syncMediaService();
  }
  if (dockWindow && !dockWindow.isDestroyed()) {
    dockWindow.webContents.send('config:updated', cfg);
    if (cfg.dock.visible) {
      dockWindow.showInactive();
    } else {
      dockWindow.hide();
    }
    syncTaskbarService();
    broadcastDockUpdate();
  }
  syncWindowGeometries();
}

function setupTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('GlassDesk - Windows 11 磨砂桌面管理');

  rebuildTray = () => {
    const cfg = configStore.get();
    const menu = Menu.buildFromTemplate([
      {
        label: '显示 / 隐藏分类框 (Ctrl+Shift+Space)',
        click: () => toggleDesktopHub(),
      },
      ...(cfg.shelfEnabled ? [{ label: '文件中转站', click: () => extras?.show() }] : []),
      ...displayMenu(),
      {
        label: '桌面整理模式',
        submenu: [
          {
            label: '默认（完整显示分类框）',
            type: 'radio',
            checked: (cfg.organizeMode || 'default') === 'default',
            click: () => broadcastConfig(configStore.update({ organizeMode: 'default' })),
          },
          {
            label: '半隐藏（嵌入屏幕边缘 · 悬停展开）',
            type: 'radio',
            checked: cfg.organizeMode === 'edge-peek',
            click: () => broadcastConfig(configStore.update({ organizeMode: 'edge-peek' })),
          },
          {
            label: '全隐藏（收纳至 Dock 文件管理集）',
            type: 'radio',
            checked: cfg.organizeMode === 'dock-chest',
            click: () => broadcastConfig(configStore.update({ organizeMode: 'dock-chest' })),
          },
        ],
      },
      {
        label: cfg.dock.visible ? '隐藏 Dock 栏' : '显示 Dock 栏',
        click: () => {
          const next = configStore.update({ dock: { visible: !cfg.dock.visible } });
          broadcastConfig(next);
        },
      },
      {
        label: '新建自定义分类栏...',
        click: () => {
          showDesktopHub();
          desktopWindow?.webContents.send('desktop:command', { type: 'open-new-box' });
        },
      },
      {
        label: '重播归类动画',
        click: () => {
          showDesktopHub();
          desktopWindow.webContents.send('desktop:command', { type: 'replay' });
        },
      },
      {
        label: '刷新桌面项目',
        click: () => broadcastDesktopRefresh(),
      },
      {
        label: '开机自动启动 GlassDesk',
        type: 'checkbox',
        checked: isAutoStartEnabled(),
        click: () => setAutoStartEnabled(!isAutoStartEnabled()),
      },
      {
        label: '打开设置',
        click: () => {
          showDesktopHub();
          desktopWindow?.webContents.send('desktop:command', { type: 'open-settings' });
        },
      },
      { type: 'separator' },
      {
        label: '安全退出 GlassDesk (Ctrl+Alt+Q)',
        click: () => quitCleanly(),
      },
    ]);
    tray.setContextMenu(menu);
  };

  rebuildTray();
  tray.on('click', () => toggleDesktopHub());
}

function setupGlobalShortcuts() {
  try {
    globalShortcut.register('Control+Shift+Space', () => toggleDesktopHub());
  } catch {}

  try {
    globalShortcut.register('Control+Alt+Q', () => quitCleanly());
  } catch {}
}

function startRunningProcessPolling() {
  // Only falls back to tasklist.exe every 25s if the user explicitly disables TaskbarSync;
  // when syncTaskbar is enabled (default), running indicators come straight from TaskbarSync at 0 extra CPU!
  const poll = async () => {
    if (!dockWindow || dockWindow.isDestroyed() || !dockWindow.isVisible() || isQuitting) return;
    if (configStore.get().dock?.syncTaskbar !== false) return;
    try {
      const running = await getRunningProcessNames();
      dockWindow.webContents.send('dock:running-updated', Array.from(running));
    } catch {}
  };
  setTimeout(poll, 3200);
  runningPollTimer = setInterval(poll, 25000);
}

function quitCleanly() {
  if (isQuitting) return;
  session('exit');
  isQuitting = true;
  clearTimeout(loweringTimer);
  clearTimeout(chestBoundsRestoreTimer);
  clearInterval(runningPollTimer);
  try {
    globalShortcut.unregisterAll();
  } catch {}
  try {
    desktopScanner?.stopWatching();
  } catch {}
  try {
    audioService?.stop();
  } catch {}
  try {
    mediaService?.stop();
  } catch {}
  try {
    taskbarService?.stop();
  } catch {}
  try {
    nativeHost?.stop();
  } catch {}
  try {
    tray?.destroy();
  } catch {}
  app.quit();
}

function registerIpcHandlers() {
  ipcMain.handle('desktop:get-initial-data', async () => {
    if (!cachedScanResult) {
      cachedScanResult = await desktopScanner.scan();
    }
    return {
      origins, verifying,
      scan: cachedScanResult,
      config: configStore.get(),
      hasSystemWallpaper: Boolean(systemWallpaperPath && !/WallpaperEngineOverride/i.test(systemWallpaperPath) && fs.existsSync(systemWallpaperPath)),
    };
  });

  ipcMain.handle('system:get-autostart', () => {
    return { enabled: isAutoStartEnabled() };
  });

  ipcMain.handle('system:set-autostart', (_, enabled) => {
    return setAutoStartEnabled(Boolean(enabled));
  });

  ipcMain.handle('desktop:refresh', async () => {
    systemWallpaperPath = await iconService.getSystemWallpaperPath();
    cachedScanResult = await desktopScanner.scan();
    syncIcons();
    return {
      scan: cachedScanResult,
      hasSystemWallpaper: Boolean(systemWallpaperPath && !/WallpaperEngineOverride/i.test(systemWallpaperPath) && fs.existsSync(systemWallpaperPath)),
    };
  });

  function flushPendingWindowFx() {
    const cancelledIds = [];
    for (const [id, run] of Array.from(pendingFxRuns.entries())) {
      if (run.mode === 'vacuum') continue;
      clearTimeout(run.safetyTimer);
      if (!run.actionDone) {
        run.actionDone = true;
        if (run.direction === 'minimize') taskbarService?.minimize(run.hwnd);
        else taskbarService?.focus(run.hwnd);
      }
      pendingFxRuns.delete(id);
      cancelledIds.push(id);
    }
    if (cancelledIds.length > 0 && fxWindow && !fxWindow.isDestroyed()) {
      fxWindow.webContents.send('fx:cancel', { runIds: cancelledIds });
      if (pendingFxRuns.size === 0) fxWindow.hide();
    }
  }

  ipcMain.handle('shell:open-item', async (_, itemPath) => {
    if (!itemPath || typeof itemPath !== 'string') return { ok: false, error: '无效路径' };
    const trimmed = itemPath.trim();
    if (!trimmed) return { ok: false, error: '无效路径' };
    flushPendingWindowFx();
    try {
      if (trimmed.startsWith('ms-settings:') || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        await shell.openExternal(trimmed);
      } else if (trimmed === 'shell:RecycleBinFolder') {
        const explorerExe = path.join(process.env.WINDIR || 'C:\\Windows', 'explorer.exe');
        spawn(explorerExe, ['::{645FF040-5081-101B-9F08-00AA002F954E}'], { detached: true, windowsHide: false, stdio: 'ignore' }).unref();
      } else if (/^shell:AppsFolder\\[A-Za-z0-9._\-!]+$/i.test(trimmed)) {
        const explorerExe = path.join(process.env.WINDIR || 'C:\\Windows', 'explorer.exe');
        spawn(explorerExe, [trimmed], { detached: true, windowsHide: false, stdio: 'ignore' }).unref();
      } else if (/^[a-zA-Z]:[\\/]/.test(trimmed)) {
        const cfgNow = configStore.get();
        const ne = cfgNow.lyricsWheel?.neteaseBridge !== false ? isNetEaseItem(trimmed, shell) : { isNetEase: false };
        if (ne.isNetEase && ne.exePath) {
          launchNetEaseWithBridge(ne.exePath, ne.args || '', BRIDGE_PORT);
          setTimeout(() => mediaService?.bridge?.triggerImmediateProbe(), 2600);
        } else {
          const errMsg = await shell.openPath(trimmed);
          if (errMsg) return { ok: false, error: errMsg };
        }
      } else {
        return { ok: false, error: '不支持的路径或协议类型' };
      }
      const cfg = configStore.get();
      if (cfg.hideHubOnLaunch && desktopWindow && !desktopWindow.isDestroyed()) {
        desktopWindow.hide();
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('shell:open-recycle-bin', async () => {
    try {
      const explorerExe = path.join(process.env.WINDIR || 'C:\\Windows', 'explorer.exe');
      spawn(explorerExe, ['::{645FF040-5081-101B-9F08-00AA002F954E}'], {
        detached: true,
        windowsHide: false,
        stdio: 'ignore',
      }).unref();
      setTimeout(() => taskbarService?.refresh(), 220);
      return { ok: true };
    } catch (err) {
      try {
        await shell.openExternal('shell:RecycleBinFolder');
        setTimeout(() => taskbarService?.refresh(), 220);
        return { ok: true };
      } catch (e2) {
        return { ok: false, error: e2.message || err.message };
      }
    }
  });

  ipcMain.handle('shell:empty-recycle-bin', async () => {
    if (!taskbarService) return { ok: false };
    taskbarService.emptyRecycleBin();
    return { ok: true };
  });

  ipcMain.handle('shell:reveal-item', async (_, itemPath) => {
    if (!itemPath || typeof itemPath !== 'string') return { ok: false };
    try {
      shell.showItemInFolder(itemPath);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('shell:copy-path', async (_, itemPath) => {
    if (itemPath) clipboard.writeText(String(itemPath));
    return { ok: true };
  });

  ipcMain.handle('config:update', async (_, patch) => {
    const previous = configStore.get();
    const prevShowPub = previous.showPublicDesktop;
    // Keep UI updates immediate while coalescing slider changes into one disk commit.
    const keys = Object.keys(patch || {});
    const key = keys[0];
    const slider = keys.length === 1 && (
      key === 'glassOpacity' || key === 'glassBlur' ||
      (key === 'dock' && ['iconSize', 'magnification'].includes(Object.keys(patch.dock || {}).join())) ||
      (key === 'audioWave' && Object.keys(patch.audioWave || {}).join() === 'sensitivity')
    );
    const next = configStore.update(patch, slider);
    broadcastConfig(next);
    if (patch && patch.showPublicDesktop !== undefined && patch.showPublicDesktop !== prevShowPub) {
      desktopScanner.startWatching(() => broadcastDesktopRefresh());
      await broadcastDesktopRefresh();
    }
    return next;
  });

  ipcMain.handle('config:pick-wallpaper', async () => {
    const res = await dialog.showOpenDialog(desktopWindow, {
      title: '选择桌面壁纸图片',
      properties: ['openFile'],
      filters: [{ name: '图片文件', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }],
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) return null;
    const chosen = res.filePaths[0];
    const next = configStore.update({
      wallpaperMode: 'custom',
      customWallpaperPath: chosen,
    });
    broadcastConfig(next);
    return next;
  });

  ipcMain.handle('dock:get-data', async () => {
    return resolveDockItemsWithIcons();
  });

  ipcMain.handle('dock:activate-window', async (_, hwnd) => {
    flushPendingWindowFx();
    taskbarService?.activate(hwnd);
    return { ok: true };
  });

  ipcMain.handle('dock:focus-window', async (_, hwnd) => {
    flushPendingWindowFx();
    taskbarService?.focus(hwnd);
    return { ok: true };
  });

  const inFlightToggleHwnds = new Set();

  ipcMain.handle('dock:toggle-window-fx', async (_, payload) => {
    const { itemId, hwnd, clientX, clientY, iconSize, iconUrl, forceRestore } = payload || {};
    if (!hwnd || !taskbarService) return { ok: false };

    // Ignore duplicate rapid clicks on the exact same window while capture or animation is in flight
    if (inFlightToggleHwnds.has(hwnd)) {
      return { ok: true, action: 'in-flight' };
    }
    for (const run of pendingFxRuns.values()) {
      if (run.mode !== 'vacuum' && run.hwnd === hwnd) {
        return { ok: true, action: 'in-flight' };
      }
    }

    inFlightToggleHwnds.add(hwnd);
    let info;
    try {
      info = await taskbarService.inspectAndCaptureWindow(hwnd, forceRestore ? '' : 'mem');
    } finally {
      inFlightToggleHwnds.delete(hwnd);
    }
    if (!info || !info.ok) {
      flushPendingWindowFx();
      taskbarService.activate(hwnd);
      return { ok: true };
    }

    const display = deskDisplay();
    const primary = display.bounds;
    const dockBounds = dockWindow && !dockWindow.isDestroyed() ? dockWindow.getBounds() : getDockBounds();
    const target = {
      x: Math.round(dockBounds.x - primary.x + (clientX || dockBounds.width / 2)),
      y: Math.round(dockBounds.y - primary.y + (clientY || dockBounds.height - 46)),
      size: Math.round(iconSize || 52),
    };

    const toDipRect = (phys) => {
      if (!phys || phys.width <= 0 || phys.height <= 0) return null;
      try {
        const d = screen.screenToDipRect(null, phys);
        return {
          x: Math.round(d.x - primary.x),
          y: Math.round(d.y - primary.y),
          width: Math.round(d.width),
          height: Math.round(d.height),
        };
      } catch {
        const sf = display.scaleFactor || 1;
        return {
          x: Math.round(phys.x / sf - primary.x),
          y: Math.round(phys.y / sf - primary.y),
          width: Math.round(phys.width / sf),
          height: Math.round(phys.height / sf),
        };
      }
    };

    const cached = windowSnapCache.get(hwnd);
    const liveRect = toDipRect({ x: info.x, y: info.y, width: info.width, height: info.height });
    const fxReady = fxWindow && !fxWindow.isDestroyed();

    // Case 1: Window is minimized (or explicit restore from Window Picker) -> Reverse Orb-Restore Fusion!
    if (info.isMinimized || forceRestore) {
      recentMinimizeFxAt.delete(hwnd);
      const rect = cached?.rect || liveRect;
      const inPrimary = rect && rect.x + rect.width > 0 && rect.x < primary.width && rect.y + rect.height > 0 && rect.y < primary.height;
      if (!fxReady || !inPrimary) {
        flushPendingWindowFx();
        taskbarService.focus(hwnd);
        return { ok: true };
      }

      const runId = ++fxRunSeq;
      const safetyTimer = setTimeout(() => {
        const run = pendingFxRuns.get(runId);
        if (run) {
          if (!run.actionDone) {
            run.actionDone = true;
            taskbarService.focus(hwnd);
          }
          pendingFxRuns.delete(runId);
          if (pendingFxRuns.size === 0 && fxWindow && !fxWindow.isDestroyed()) fxWindow.hide();
        }
      }, 1250);
      pendingFxRuns.set(runId, { hwnd, itemId, direction: 'restore', actionDone: false, safetyTimer });
      showFxOverlay(primary);
      fxWindow.webContents.send('fx:play', {
        runId,
        direction: 'restore',
        rect,
        target,
        snapshotUrl: cached?.snapUrl || null,
        iconUrl: iconUrl || null,
      });
      return { ok: true, action: 'restore' };
    }

    // Case 2: Window is visible on screen
    if (!info.wasActive) {
      // Flush any earlier in-flight restore first (FIFO) so this latest clicked window stays on top!
      flushPendingWindowFx();
      taskbarService.focus(hwnd);
      return { ok: true, action: 'focus' };
    }

    // Active/visible window -> Minimize into glowing orb -> fly to Dock icon -> Apple liquid merge!
    recentMinimizeFxAt.set(hwnd, Date.now());
    const snapUrl = info.captured && info.snapDataUrl ? info.snapDataUrl : null;
    if (liveRect) {
      windowSnapCache.set(hwnd, { rect: liveRect, snapUrl });
      if (windowSnapCache.size > 10) {
        const firstKey = windowSnapCache.keys().next().value;
        windowSnapCache.delete(firstKey);
      }
    }

    const inPrimary = liveRect && liveRect.x + liveRect.width > 0 && liveRect.x < primary.width && liveRect.y + liveRect.height > 0 && liveRect.y < primary.height;
    if (!fxReady || !inPrimary) {
      flushPendingWindowFx();
      taskbarService.minimize(hwnd);
      return { ok: true, action: 'minimize' };
    }

    const runId = ++fxRunSeq;
    const safetyTimer = setTimeout(() => {
      const run = pendingFxRuns.get(runId);
      if (run) {
        if (!run.actionDone) {
          run.actionDone = true;
          taskbarService.minimize(hwnd);
        }
        pendingFxRuns.delete(runId);
        if (pendingFxRuns.size === 0 && fxWindow && !fxWindow.isDestroyed()) fxWindow.hide();
      }
    }, 1050);
    pendingFxRuns.set(runId, { hwnd, itemId, direction: 'minimize', actionDone: false, safetyTimer });
    showFxOverlay(primary);
    fxWindow.webContents.send('fx:play', {
      runId,
      direction: 'minimize',
      rect: liveRect,
      target,
      snapshotUrl: snapUrl,
      iconUrl: iconUrl || null,
    });

    return { ok: true, action: 'minimize' };
  });

  ipcMain.on('fx:warmup-done', () => {
    if (!fxWindow || fxWindow.isDestroyed()) return;
    if (pendingFxRuns.size === 0) {
      try { fxWindow.hide(); } catch {}
    }
    try { fxWindow.setOpacity(1); } catch {}
  });

  ipcMain.on('fx:phase', (_, { runId, phase }) => {
    const run = pendingFxRuns.get(runId);
    if (!run) return;
    if (run.mode === 'vacuum') {
      if (phase === 'vacuum-start') {
        if (dockWindow && !dockWindow.isDestroyed()) {
          dockWindow.webContents.send('dock:vacuum-state', { active: true, permanent: Boolean(run.permanent) });
        }
      } else if (phase === 'vacuum-dock-touchdown') {
        if (dockWindow && !dockWindow.isDestroyed()) {
          dockWindow.webContents.send('dock:vacuum-state', {
            active: false,
            fxType: run.permanent ? 'trash-clean' : 'trash-swallow',
          });
        }
      }
      return;
    }
    if (phase === 'hide-real-window' && !run.actionDone) {
      run.actionDone = true;
      taskbarService?.minimize(run.hwnd);
    } else if (phase === 'show-real-window' && !run.actionDone) {
      run.actionDone = true;
      taskbarService?.focus(run.hwnd);
    } else if (phase === 'icon-merge') {
      if (dockWindow && !dockWindow.isDestroyed()) {
        dockWindow.webContents.send('dock:icon-fx', { itemId: run.itemId, type: 'merge' });
      }
    } else if (phase === 'icon-eject') {
      if (dockWindow && !dockWindow.isDestroyed()) {
        dockWindow.webContents.send('dock:icon-fx', { itemId: run.itemId, type: 'eject' });
      }
    }
  });

  ipcMain.on('fx:done', (_, { runId }) => {
    const run = pendingFxRuns.get(runId);
    if (run) {
      clearTimeout(run.safetyTimer);
      if (run.mode === 'vacuum') {
        if (dockWindow && !dockWindow.isDestroyed()) {
          dockWindow.webContents.send('dock:vacuum-state', {
            active: false,
            fxType: run.permanent ? 'trash-clean' : 'trash-swallow',
          });
        }
      } else if (!run.actionDone) {
        run.actionDone = true;
        if (run.direction === 'minimize') taskbarService?.minimize(run.hwnd);
        else taskbarService?.focus(run.hwnd);
      }
      pendingFxRuns.delete(runId);
    }
    if (pendingFxRuns.size === 0 && fxWindow && !fxWindow.isDestroyed()) {
      fxWindow.hide();
    }
  });

  ipcMain.on('dock:trash-rect-reply', (_, rect) => {
    if (pendingTrashRectResolver) {
      const fn = pendingTrashRectResolver;
      pendingTrashRectResolver = null;
      fn(rect);
    }
  });

  ipcMain.on('dock:item-rects', (_, rects) => {
    if (rects && typeof rects === 'object') {
      cachedDockItemRects = rects;
    }
  });

  ipcMain.on('dock:item-rect-reply', (_, { reqId, rect } = {}) => {
    const fn = pendingItemRectResolvers.get(reqId);
    if (fn) {
      pendingItemRectResolvers.delete(reqId);
      fn(rect || null);
    }
  });

  const queryDockItemTarget = (itemId) => {
    return new Promise((resolve) => {
      const primary = deskDisplay().bounds;
      const dockBounds = dockWindow && !dockWindow.isDestroyed() ? dockWindow.getBounds() : getDockBounds();
      const fallback = {
        x: Math.round(dockBounds.x - primary.x + dockBounds.width / 2),
        y: Math.round(dockBounds.y - primary.y + dockBounds.height - 46),
        size: Math.round(configStore.get().dock?.iconSize || 52),
        iconUrl: null,
      };
      if (!itemId || !dockWindow || dockWindow.isDestroyed() || !dockWindow.isVisible()) {
        return resolve(fallback);
      }
      const reqId = ++itemRectSeq;
      const timer = setTimeout(() => {
        if (pendingItemRectResolvers.delete(reqId)) resolve(fallback);
      }, 150);
      pendingItemRectResolvers.set(reqId, (r) => {
        clearTimeout(timer);
        if (r && Number.isFinite(r.clientX) && Number.isFinite(r.clientY)) {
          resolve({
            x: Math.round(dockBounds.x - primary.x + r.clientX),
            y: Math.round(dockBounds.y - primary.y + r.clientY),
            size: Math.round(r.iconSize || fallback.size),
            iconUrl: r.iconUrl || null,
          });
        } else {
          resolve(fallback);
        }
      });
      dockWindow.webContents.send('dock:request-item-rect', { reqId, itemId });
    });
  };

  async function playExternalMinimizeFx(evt, { preHideIntercept = false } = {}) {
    if (!evt || !evt.hwnd || verifying || isQuitting) return;
    if (!fxWindow || fxWindow.isDestroyed() || !dockWindow || dockWindow.isDestroyed()) {
      if (preHideIntercept) taskbarService?.minimize(evt.hwnd);
      return;
    }
    if (!configStore.get().dock?.visible) {
      if (preHideIntercept) taskbarService?.minimize(evt.hwnd);
      return;
    }

    const hwnd = evt.hwnd;
    // Defense-in-depth cooldown: never replay a duplicate retract animation right after minimizing
    const lastMinAt = recentMinimizeFxAt.get(hwnd) || 0;
    if (Date.now() - lastMinAt < 2200) {
      if (preHideIntercept) taskbarService?.minimize(hwnd);
      return;
    }
    if (inFlightToggleHwnds.has(hwnd)) return;

    let activeWinFxCount = 0;
    for (const run of pendingFxRuns.values()) {
      if (run.mode === 'vacuum') {
        if (preHideIntercept) taskbarService?.minimize(hwnd);
        return;
      }
      if (run.hwnd === hwnd) return;
      activeWinFxCount++;
    }
    // Cap concurrent animations on bulk Win+D minimize to stay buttery 60 FPS
    if (activeWinFxCount >= 4) {
      if (preHideIntercept) taskbarService?.minimize(hwnd);
      return;
    }
    recentMinimizeFxAt.set(hwnd, Date.now());
    if (recentMinimizeFxAt.size > 48) {
      const oldest = recentMinimizeFxAt.keys().next().value;
      recentMinimizeFxAt.delete(oldest);
    }

    const display = deskDisplay();
    const primary = display.bounds;
    let liveRect = null;
    try {
      const d = screen.screenToDipRect(null, {
        x: evt.x, y: evt.y, width: evt.width, height: evt.height,
      });
      liveRect = {
        x: Math.round(d.x - primary.x),
        y: Math.round(d.y - primary.y),
        width: Math.round(d.width),
        height: Math.round(d.height),
      };
    } catch {
      const sf = display.scaleFactor || 1;
      liveRect = {
        x: Math.round(evt.x / sf - primary.x),
        y: Math.round(evt.y / sf - primary.y),
        width: Math.round(evt.width / sf),
        height: Math.round(evt.height / sf),
      };
    }

    const inPrimary = liveRect && liveRect.width > 40 && liveRect.height > 40 &&
      liveRect.x + liveRect.width > 0 && liveRect.x < primary.width &&
      liveRect.y + liveRect.height > 0 && liveRect.y < primary.height;
    if (!inPrimary) {
      if (preHideIntercept) taskbarService?.minimize(hwnd);
      return;
    }

    const prevCached = windowSnapCache.get(hwnd);
    const preSnap = preSnapCache.get(hwnd);
    const freshSnapUrl = preSnap && Date.now() - preSnap.ts < 5000 ? preSnap.snapDataUrl : null;
    if (freshSnapUrl) preSnapCache.delete(hwnd);
    windowSnapCache.set(hwnd, { rect: liveRect, snapUrl: freshSnapUrl || prevCached?.snapUrl || null });
    if (windowSnapCache.size > 10) {
      const firstKey = windowSnapCache.keys().next().value;
      windowSnapCache.delete(firstKey);
    }

    // Synchronous 0ms Dock item + target lookup (avoids 50-90ms post-hide gap that caused flashing!)
    let matchedItem = null;
    const dockData = lastResolvedDockData;
    if (dockData) {
      const allDock = [...(dockData.items || []), ...(dockData.openItems || [])];
      matchedItem = allDock.find((it) => it.activeHwnd === hwnd || (Array.isArray(it.hwnds) && it.hwnds.includes(hwnd)));
      if (!matchedItem && dockData.recycleBin && (dockData.recycleBin.activeHwnd === hwnd || dockData.recycleBin.hwnds?.includes(hwnd))) {
        matchedItem = { id: 'util-trash', iconUrl: dockData.recycleBin.iconUrl || null };
      }
    }

    const itemId = matchedItem?.id || null;
    const cachedRect = itemId ? cachedDockItemRects[itemId] : null;
    let target = null;
    if (cachedRect && Number.isFinite(cachedRect.clientX) && Number.isFinite(cachedRect.clientY)) {
      const dockBounds = dockWindow && !dockWindow.isDestroyed() ? dockWindow.getBounds() : getDockBounds();
      target = {
        x: Math.round(dockBounds.x - primary.x + cachedRect.clientX),
        y: Math.round(dockBounds.y - primary.y + cachedRect.clientY),
        size: Math.round(cachedRect.iconSize || configStore.get().dock?.iconSize || 52),
        iconUrl: cachedRect.iconUrl || null,
      };
    } else {
      target = await queryDockItemTarget(itemId);
    }
    const iconUrl = matchedItem?.iconUrl || target.iconUrl || null;

    const runId = ++fxRunSeq;
    const safetyTimer = setTimeout(() => {
      const run = pendingFxRuns.get(runId);
      if (run) {
        if (!run.actionDone) {
          run.actionDone = true;
          taskbarService?.minimize(hwnd);
        }
        pendingFxRuns.delete(runId);
        if (pendingFxRuns.size === 0 && fxWindow && !fxWindow.isDestroyed()) fxWindow.hide();
      }
    }, 950);

    // When preHideIntercept=true (confirmed HTMINBUTTON click), the real window is STILL visible on screen!
    // Paint Frame 1 of the 1:1 screenshot first, then hide-real-window at t=0.04 -> 0 frames of flash!
    pendingFxRuns.set(runId, {
      hwnd,
      itemId,
      direction: 'minimize',
      external: !preHideIntercept,
      actionDone: !preHideIntercept,
      safetyTimer,
    });
    showFxOverlay(primary);
    fxWindow.webContents.send('fx:play', {
      runId,
      direction: 'minimize',
      external: !preHideIntercept,
      prewarmedHwnd: freshSnapUrl ? hwnd : null,
      rect: liveRect,
      target: { x: target.x, y: target.y, size: target.size },
      snapshotUrl: freshSnapUrl,
      iconUrl,
    });
  }
  global.__playExternalMinimizeFx = playExternalMinimizeFx;

  const queryDockTrashTarget = () => {
    return new Promise((resolve) => {
      const primary = deskDisplay().bounds;
      const dockBounds = dockWindow && !dockWindow.isDestroyed() ? dockWindow.getBounds() : getDockBounds();
      const fallback = {
        x: Math.round(dockBounds.x - primary.x + dockBounds.width / 2 + 220),
        y: Math.round(dockBounds.y - primary.y + dockBounds.height - 46),
        size: Math.round(configStore.get().dock?.iconSize || 52),
      };
      if (!dockWindow || dockWindow.isDestroyed() || !dockWindow.isVisible()) {
        return resolve(fallback);
      }
      const timer = setTimeout(() => {
        if (pendingTrashRectResolver) {
          pendingTrashRectResolver = null;
          resolve(fallback);
        }
      }, 180);
      pendingTrashRectResolver = (r) => {
        clearTimeout(timer);
        if (r && Number.isFinite(r.clientX) && Number.isFinite(r.clientY)) {
          resolve({
            x: Math.round(dockBounds.x - primary.x + r.clientX),
            y: Math.round(dockBounds.y - primary.y + r.clientY),
            size: Math.round(r.iconSize || fallback.size),
          });
        } else {
          resolve(fallback);
        }
      };
      dockWindow.webContents.send('dock:request-trash-rect');
    });
  };

  ipcMain.handle('recycle:list-drives', async () => {
    if (!trashCleanerService) return { drives: [], quickPaths: [] };
    return trashCleanerService.listDrives();
  });

  ipcMain.handle('recycle:list-dir', async (_, dirPath) => {
    if (!trashCleanerService) return { ok: false, error: '服务未就绪', entries: [], breadcrumbs: [] };
    return trashCleanerService.listDirectory(dirPath);
  });

  ipcMain.handle('media:get-state', async () => {
    return mediaService ? mediaService.getState() : { hasSession: false };
  });

  ipcMain.handle('media:control', async (_, action) => {
    await mediaService?.control(action);
    return { ok: true };
  });

  ipcMain.handle('media:get-bridge-status', () => {
    return mediaService ? mediaService.getBridgeStatus() : { enabled: false, connected: false, port: null };
  });

  ipcMain.handle('media:enable-netease-bridge', async (_, opts) => {
    if (!mediaService) return { ok: false, error: '媒体服务未就绪' };
    const res = await mediaService.restartNetEaseWithBridge(shell, {
      patchShortcuts: opts?.patchShortcuts !== false,
    });
    return res;
  });

  ipcMain.handle('media:restore-netease-shortcuts', () => {
    const res = patchNetEaseShortcuts(shell, false, BRIDGE_PORT);
    return { ok: true, ...res };
  });

  ipcMain.handle('recycle:execute-and-animate', async (_, payload) => {
    const { items = [], drives = [], permanent = false, boxRects = [], dryRun = false } = payload || {};
    if (!Array.isArray(items) || items.length === 0) {
      return { ok: false, error: '未选择任何清理项目' };
    }

    // Ensure every involved drive and item has its crisp 128x128 native icon ready BEFORE deletion
    const curBinCount = taskbarService ? taskbarService.getRecycleBinCount() : null;
    const curTrashMtime = curBinCount === null ? 1 : (curBinCount > 0 ? 20000 : 10000);
    const iconEntries = [{ path: 'shell:RecycleBinFolder', mtimeMs: curTrashMtime }];
    for (const d of drives) {
      if (d && d.root && !d.iconUrl) iconEntries.push({ path: d.root, mtimeMs: 1 });
    }
    for (const it of items.slice(0, 28)) {
      if (it && it.path && !it.iconUrl && fs.existsSync(it.path)) {
        iconEntries.push({ path: it.path, mtimeMs: it.isDir ? 1 : (it.mtimeMs || 1) });
      }
    }
    const iconMap = await iconService.ensureIcons(iconEntries);

    const primary = deskDisplay().bounds;
    const work = deskDisplay().workArea;
    const desktopOriginX = work.x - primary.x;
    const desktopOriginY = work.y - primary.y;

    const screenBoxRects = (boxRects || []).map((r) => ({
      x: Math.round(desktopOriginX + r.x),
      y: Math.round(desktopOriginY + r.y),
      width: Math.round(r.width),
      height: Math.round(r.height),
    }));

    const trashTarget = await queryDockTrashTarget();
    const trashIconUrl = iconMap.get('shell:RecycleBinFolder') || null;
    const trashFullKey = iconService.getCacheKey('shell:RecycleBinFolder', 20000);
    const trashFullIconUrl = fs.existsSync(iconService.getIconFilePath(trashFullKey))
      ? `glass-asset://icon/${trashFullKey}.png`
      : trashIconUrl;

    const animDrives = drives.map((d) => ({
      letter: d.letter,
      label: d.shortLabel || d.displayName || d.letter,
      count: d.count || 0,
      iconUrl: d.iconUrl || iconMap.get(d.root) || null,
    }));

    // Round-robin sample up to 26 representative items across all involved drives so every drive peels files visibly!
    const byDriveBuckets = new Map();
    for (const it of items) {
      const k = it.drive || 'C:';
      if (!byDriveBuckets.has(k)) byDriveBuckets.set(k, []);
      byDriveBuckets.get(k).push(it);
    }
    const sampledItems = [];
    const bucketList = Array.from(byDriveBuckets.values());
    let round = 0;
    while (sampledItems.length < 26) {
      let addedAny = false;
      for (const b of bucketList) {
        if (round < b.length) {
          sampledItems.push(b[round]);
          addedAny = true;
          if (sampledItems.length >= 26) break;
        }
      }
      if (!addedAny) break;
      round++;
    }

    const animItems = sampledItems.map((it) => ({
      name: it.name,
      drive: it.drive,
      isDir: Boolean(it.isDir),
      iconUrl: it.iconUrl || iconMap.get(it.path) || null,
    }));

    // Kick off real cleanup in parallel (skipping deletion only when dryRun is explicitly set for automated visual QA)
    const cleanupPromise = dryRun
      ? Promise.resolve({ ok: true, permanent: Boolean(permanent), deletedPaths: items.map(i => i.path), skippedProtected: [], failedItems: [], totalDeleted: items.length })
      : trashCleanerService.executeCleanup({ paths: items.map((i) => i.path), permanent: Boolean(permanent) }, shell);

    // Launch full-screen Vacuum Cleaner Animation in fxWindow!
    if (fxWindow && !fxWindow.isDestroyed()) {
      flushPendingWindowFx();
      const runId = ++fxRunSeq;
      const estimatedMs = Math.min(9500, 2600 + animDrives.length * 240 + animItems.length * 165);
      const safetyTimer = setTimeout(() => {
        const run = pendingFxRuns.get(runId);
        if (run) {
          pendingFxRuns.delete(runId);
          if (dockWindow && !dockWindow.isDestroyed()) {
            dockWindow.webContents.send('dock:vacuum-state', { active: false });
          }
          if (pendingFxRuns.size === 0 && fxWindow && !fxWindow.isDestroyed()) fxWindow.hide();
        }
      }, estimatedMs + 2500);

      pendingFxRuns.set(runId, { mode: 'vacuum', permanent: Boolean(permanent), safetyTimer });
      showFxOverlay(primary);
      fxWindow.webContents.send('fx:play', {
        mode: 'vacuum',
        runId,
        permanent: Boolean(permanent),
        theme: configStore.get().theme || 'light-frost',
        totalItemCount: items.length,
        target: trashTarget,
        trashIconUrl,
        trashFullIconUrl,
        drives: animDrives,
        items: animItems,
        boxRects: screenBoxRects,
        workArea: {
          x: desktopOriginX,
          y: desktopOriginY,
          width: work.width,
          height: work.height,
        },
      });
    }

    const result = await cleanupPromise;

    if (!dryRun && result.totalDeleted > 0) {
      setTimeout(() => {
        broadcastDesktopRefresh();
        taskbarService?.refresh();
        broadcastDockUpdate();
      }, 450);
    }

    return result;
  });

  ipcMain.handle('dock:minimize-window', async (_, hwnd) => {
    taskbarService?.minimize(hwnd);
    return { ok: true };
  });

  ipcMain.handle('dock:close-window', async (_, hwnd) => {
    taskbarService?.close(hwnd);
    return { ok: true };
  });

  ipcMain.handle('dock:import-taskbar-pins', async () => {
    const winPins = await readWindowsTaskbarPinnedApps(shell, NATIVE_ROOT);
    if (!winPins.length) return { ok: false, added: 0 };
    const cfg = configStore.get();
    const list = Array.isArray(cfg.dock.pinnedItems) ? [...cfg.dock.pinnedItems] : buildDefaultDockItems();
    const accept = pinIndex(list, shell);
    const additions = winPins.filter(accept);
    const added = additions.length;
    list.push(...additions);
    if (added > 0) {
      configStore.update({ dock: { pinnedItems: list } });
      await broadcastDockUpdate();
    }
    return { ok: true, added, totalFound: winPins.length };
  });

  ipcMain.handle('dock:pick-shortcut', async () => {
    const parentWin = (desktopWindow && !desktopWindow.isDestroyed() && desktopWindow.isVisible())
      ? desktopWindow
      : (dockWindow && !dockWindow.isDestroyed() ? dockWindow : null);
    const res = await dialog.showOpenDialog(parentWin, {
      title: '选择要添加到 Dock 栏的快捷方式或应用程序',
      defaultPath: app.getPath('desktop'),
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '快捷方式与应用程序', extensions: ['lnk', 'exe', 'url', 'bat', 'cmd'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    if (res.canceled || !Array.isArray(res.filePaths) || res.filePaths.length === 0) {
      return { ok: true, canceled: true, added: 0 };
    }

    const cfg = configStore.get();
    const list = Array.isArray(cfg.dock.pinnedItems) ? [...cfg.dock.pinnedItems] : buildDefaultDockItems();
    const accept = pinIndex(list, shell);
    let added = 0;
    for (const chosenPath of res.filePaths) {
      if (!chosenPath || !fs.existsSync(chosenPath)) continue;
      const ext = path.extname(chosenPath).toLowerCase();
      const displayName = path.basename(chosenPath, ext) || path.basename(chosenPath);
      const meta = resolvePinnedTargetMeta({ path: chosenPath });
      if (!accept({ path: chosenPath })) continue;

      let procName = meta.proc || '';
      if (!procName && ext === '.exe') procName = path.basename(chosenPath).toLowerCase();
      let isDir = false;
      try { isDir = fs.statSync(chosenPath).isDirectory(); } catch {}

      list.push({
        id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: displayName,
        path: chosenPath,
        targetPath: meta.targetLower || undefined,
        processName: procName,
        fallbackIcon: isDir ? 'folder' : 'app',
      });
      added++;
    }

    if (added > 0) {
      configStore.update({ dock: { pinnedItems: list } });
      await broadcastDockUpdate();
    }
    return { ok: true, canceled: false, added, totalSelected: res.filePaths.length };
  });

  ipcMain.handle('dock:pin-item', async (_, item) => {
    if (!item || !item.path) return { ok: false };
    const cfg = configStore.get();
    const list = Array.isArray(cfg.dock.pinnedItems) ? [...cfg.dock.pinnedItems] : buildDefaultDockItems();
    const incomingMeta = resolvePinnedTargetMeta(item);
    const exists = !pinIndex(list, shell)(item);
    if (!exists) {
      let procName = (item.processName || incomingMeta.proc || '').toLowerCase();
      if (!procName && path.extname(item.path).toLowerCase() === '.exe') {
        procName = path.basename(item.path).toLowerCase();
      }
      list.push({
        id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: item.name || path.basename(item.path),
        path: item.path,
        targetPath: incomingMeta.targetLower ? item.targetPath || incomingMeta.targetLower : undefined,
        processName: procName,
        fallbackIcon: item.isDir ? 'folder' : 'app',
      });
      configStore.update({ dock: { pinnedItems: list } });
      await broadcastDockUpdate();
    }
    return { ok: true, alreadyPinned: exists };
  });

  ipcMain.handle('dock:unpin-item', async (_, itemId) => {
    const cfg = configStore.get();
    const list = (cfg.dock.pinnedItems || []).filter((i) => i.id !== itemId);
    configStore.update({ dock: { pinnedItems: list } });
    await broadcastDockUpdate();
    return { ok: true };
  });

  ipcMain.handle('dock:reorder', async (_, orderedIds) => {
    const cfg = configStore.get();
    const byId = new Map((cfg.dock.pinnedItems || []).map((i) => [i.id, i]));
    const nextList = [];
    for (const id of orderedIds || []) {
      if (byId.has(id)) {
        nextList.push(byId.get(id));
        byId.delete(id);
      }
    }
    for (const rem of byId.values()) nextList.push(rem);
    configStore.update({ dock: { pinnedItems: nextList } });
    await broadcastDockUpdate();
    return { ok: true };
  });

  ipcMain.handle('dock:reorder-open', async (_, orderedIds) => {
    const keys = (orderedIds || [])
      .map((id) => (String(id).startsWith('open-') ? String(id).slice(5) : String(id)))
      .filter(Boolean);
    taskbarService?.reorderOpenApps(keys);
    await broadcastDockUpdate();
    return { ok: true };
  });

  ipcMain.handle('boxes:move-item', async (event, payload) => {
    if (event.sender !== desktopWindow?.webContents || !payload) return { ok: false };
    const patch = categoryMovePatch(configStore.get(), cachedScanResult, payload);
    if (!patch) return { ok: false };
    configStore.update(patch);
    await broadcastDesktopRefresh();
    return { ok: true };
  });

  ipcMain.handle('boxes:create-custom', async (_, payload) => {
    const { name, icon, accent, itemPaths, matchKeywords, matchExts, exclusive } = payload || {};
    const trimmed = String(name || '').trim();
    if (!trimmed) return { ok: false };
    const cfg = configStore.get();
    const customBoxes = [...(cfg.customBoxes || [])];
    const id = `custom-${Date.now()}`;
    customBoxes.push({
      id,
      name: trimmed,
      icon: icon || 'star',
      accent: accent || '#4F8BFF',
      itemPaths: Array.isArray(itemPaths) ? itemPaths.filter(Boolean) : [],
      excludedPaths: [],
      matchKeywords: Array.isArray(matchKeywords) ? matchKeywords.filter(Boolean) : [],
      matchExts: Array.isArray(matchExts) ? matchExts.filter(Boolean) : [],
      exclusive: exclusive !== false,
    });
    configStore.update({ customBoxes });
    await broadcastDesktopRefresh();
    return { ok: true, id };
  });

  ipcMain.handle('boxes:update-custom', async (_, payload) => {
    const { id, name, icon, accent, itemPaths, matchKeywords, matchExts, exclusive } = payload || {};
    if (!id) return { ok: false };
    const trimmed = String(name || '').trim();
    const cfg = configStore.get();
    const customBoxes = (cfg.customBoxes || []).map((b) => {
      if (b.id !== id) return b;
      return {
        ...b,
        name: trimmed || b.name,
        icon: icon || b.icon || 'star',
        accent: accent || b.accent || '#4F8BFF',
        itemPaths: Array.isArray(itemPaths) ? itemPaths.filter(Boolean) : b.itemPaths || [],
        excludedPaths: [],
        matchKeywords: Array.isArray(matchKeywords) ? matchKeywords.filter(Boolean) : b.matchKeywords || [],
        matchExts: Array.isArray(matchExts) ? matchExts.filter(Boolean) : b.matchExts || [],
        exclusive: exclusive !== undefined ? Boolean(exclusive) : b.exclusive !== false,
      };
    });
    const kept = new Set((customBoxes.find(b => b.id === id)?.itemPaths || []).map(p => p.toLowerCase()));
    configStore.update({ customBoxes,
      categoryMoves: cfg.categoryMoves.filter(m => m.boxId !== id || kept.has(m.path.toLowerCase())) });
    await broadcastDesktopRefresh();
    return { ok: true };
  });

  ipcMain.handle('boxes:delete-custom', async (_, boxId) => {
    const cfg = configStore.get();
    const customBoxes = (cfg.customBoxes || []).filter((b) => b.id !== boxId);
    const boxPositions = { ...(cfg.boxPositions || {}) };
    delete boxPositions[boxId];
    configStore.update({ customBoxes, boxPositions,
      categoryMoves: cfg.categoryMoves.filter(m => m.boxId !== boxId) });
    await broadcastDesktopRefresh();
    return { ok: true };
  });

  ipcMain.handle('boxes:add-item', async (_, { boxId, itemPath }) => {
    if (!boxId || !itemPath) return { ok: false };
    const lower = String(itemPath).toLowerCase();
    const cfg = configStore.get();
    const customBoxes = (cfg.customBoxes || []).map((b) => {
      if (b.id !== boxId) return b;
      const set = new Set((b.itemPaths || []).map((p) => p.toLowerCase()));
      const excluded = (b.excludedPaths || []).filter((p) => p.toLowerCase() !== lower);
      if (!set.has(lower)) {
        return { ...b, itemPaths: [...(b.itemPaths || []), itemPath], excludedPaths: excluded };
      }
      return { ...b, excludedPaths: excluded };
    });
    const destination = customBoxes.find(b => b.id === boxId);
    if (!destination) return { ok: false };
    const categoryMoves = destination.exclusive === false ? cfg.categoryMoves :
      cfg.categoryMoves.filter(m => m.path.toLowerCase() !== lower);
    configStore.update({ customBoxes, categoryMoves });
    await broadcastDesktopRefresh();
    return { ok: true };
  });

  ipcMain.handle('boxes:add-items', async (_, { boxId, itemPaths }) => {
    if (!boxId || !Array.isArray(itemPaths) || !itemPaths.length) return { ok: false };
    const cfg = configStore.get();
    const customBoxes = (cfg.customBoxes || []).map((b) => {
      if (b.id !== boxId) return b;
      const existing = new Set((b.itemPaths || []).map((p) => p.toLowerCase()));
      const next = [...(b.itemPaths || [])];
      const addedLowers = new Set();
      for (const p of itemPaths) {
        if (!p) continue;
        const low = String(p).toLowerCase();
        addedLowers.add(low);
        if (!existing.has(low)) {
          existing.add(low);
          next.push(p);
        }
      }
      const excluded = (b.excludedPaths || []).filter((p) => !addedLowers.has(p.toLowerCase()));
      return { ...b, itemPaths: next, excludedPaths: excluded };
    });
    const destination = customBoxes.find(b => b.id === boxId);
    if (!destination) return { ok: false };
    const keys = new Set(itemPaths.map(p => String(p).toLowerCase()));
    const categoryMoves = destination.exclusive === false ? cfg.categoryMoves :
      cfg.categoryMoves.filter(m => !keys.has(m.path.toLowerCase()));
    configStore.update({ customBoxes, categoryMoves });
    await broadcastDesktopRefresh();
    return { ok: true };
  });

  ipcMain.handle('boxes:remove-item', async (_, { boxId, itemPath }) => {
    const lower = String(itemPath || '').toLowerCase();
    const cfg = configStore.get();
    const customBoxes = (cfg.customBoxes || []).map((b) => {
      if (b.id !== boxId) return b;
      const hasRules = (b.matchKeywords?.length || 0) > 0 || (b.matchExts?.length || 0) > 0;
      const excluded = new Set((b.excludedPaths || []).map((p) => p.toLowerCase()));
      const nextExcluded = [...(b.excludedPaths || [])];
      if (hasRules && !excluded.has(lower)) nextExcluded.push(itemPath);
      return {
        ...b,
        itemPaths: (b.itemPaths || []).filter((p) => p.toLowerCase() !== lower),
        excludedPaths: nextExcluded,
      };
    });
    configStore.update({ customBoxes,
      categoryMoves: cfg.categoryMoves.filter(m => m.boxId !== boxId || m.path.toLowerCase() !== lower) });
    await broadcastDesktopRefresh();
    return { ok: true };
  });

  ipcMain.handle('boxes:save-positions', async (_, positions) => {
    configStore.update({ boxPositions: positions || {} });
    return { ok: true };
  });

  ipcMain.on('dock:set-ignore-mouse', (_, ignore) => {
    if (dockWindow && !dockWindow.isDestroyed()) {
      dockWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
    }
  });

  ipcMain.on('desktop:set-ignore-mouse', (_, ignore) => {
    if (!desktopWindow.isDestroyed()) desktopWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
  });
  ipcMain.on('desktop:ready', () => {
    ready = true;
    desktopWindow.showInactive();
    syncIcons();
    desktopWindow.webContents.send('desktop:command', { type: 'enter' });
    // Safety fallback: ensure audio/media services & fx warmup always start even if intro finishes/skips
    setTimeout(() => {
      if (!introCompleteFlag) {
        introCompleteFlag = true;
        syncAudioService();
        syncMediaService();
        setTimeout(() => triggerFxWarmupOnce(), 350);
      }
    }, 3000);
  });
  ipcMain.on('desktop:heartbeat', () => session('alive'));
  ipcMain.on('desktop:intro-complete', () => {
    introCompleteFlag = true;
    if (!verifying && !configStore.get().introPlayed) configStore.update({ introPlayed: true });
    syncAudioService();
    syncMediaService();
    setTimeout(() => triggerFxWarmupOnce(), 450);
  });
  ipcMain.handle('desktop:capture-backdrop', async () => {
    if (verifying || !desktopWindow || desktopWindow.isDestroyed() || typeof session.capture !== 'function') {
      return null;
    }
    const snapPath = path.join(app.getPath('userData'), 'backdrop-snap.jpg');
    const ok = await session.capture(getDesktopBounds(), snapPath);
    if (!ok) return null;
    return `glass-asset://backdrop/snap.jpg?v=${Date.now()}`;
  });

  ipcMain.on('desktop:surface', (_, next, rects) => {
    if (desktopWindow.isDestroyed()) return;
    // Cut the idle native window into islands. Keep it non-activating at HWND_BOTTOM
    // so clicking a box never pulls other boxes over foreground app windows.
    const isElevated = next === 'dialog' || next === 'chest';
    const wasElevated = mode === 'dialog' || mode === 'chest';
    const isChest = next === 'chest';
    const wasChest = mode === 'chest';
    if (isElevated) {
      clearTimeout(chestBoundsRestoreTimer);
      if (isChest) {
        // Apply non-fullscreen bounds BEFORE elevating so Wallpaper Engine never pauses for even 1 frame
        if (!verifying) {
          try { desktopWindow.setBounds(getChestDesktopBounds(), false); } catch {}
        }
      } else if (wasChest) {
        // Restore full workArea for modal backdrop (e.g. expanding a box or opening settings from chest)
        try { desktopWindow.setBounds(getDesktopBounds(), false); } catch {}
      }
      if (!verifying) {
        try { desktopWindow.setShape([]); } catch (err) { console.warn(err.message); }
      }
      if (mode !== next) {
        try { desktopWindow.setFocusable(true); } catch {}
        if (!desktopWindow.isVisible()) desktopWindow.show();
        desktopWindow.moveTop();
        desktopWindow.focus();
        if (next === 'chest' && dockWindow && !dockWindow.isDestroyed() && dockWindow.isVisible()) {
          try { dockWindow.moveTop(); } catch {}
        }
      }
    } else {
      if (wasElevated) {
        try { desktopWindow.blur(); } catch {}
        try { desktopWindow.setFocusable(false); } catch {}
        session('lower');
      } else if (next === 'rest' || next === 'reveal' || next === 'menu') {
        session('lower');
      }
      if (!verifying) {
        // In 'menu' mode, unclip island shapes (while staying at HWND_BOTTOM & non-focusable)
        // so clicking anywhere on the empty desktop immediately dismisses the context menu!
        const shapes = next === 'rest' && Array.isArray(rects) ? rects : [];
        try { desktopWindow.setShape(shapes); } catch (err) { console.warn(err.message); }
      }
      if (wasChest && !verifying) {
        // Restore full workArea bounds AFTER DesktopSession has lowered the window to HWND_BOTTOM
        clearTimeout(chestBoundsRestoreTimer);
        chestBoundsRestoreTimer = setTimeout(() => {
          if (mode === 'chest' || isQuitting || !desktopWindow || desktopWindow.isDestroyed()) return;
          try { desktopWindow.setBounds(getDesktopBounds(), false); } catch {}
        }, 90);
      }
    }
    mode = next;
    syncDesktopOcclusion();
  });
  ipcMain.on('desktop:toggle-hub', () => toggleDesktopHub());
  ipcMain.on('desktop:toggle-shelf-chest', (_, pos) => {
    if (!desktopWindow || desktopWindow.isDestroyed()) return;
    lastChestToggleAt = Date.now();
    if (desktopWindow.isMinimized()) desktopWindow.restore();
    if (!desktopWindow.isVisible()) desktopWindow.showInactive();
    const dockBounds = dockWindow && !dockWindow.isDestroyed() ? dockWindow.getBounds() : getDockBounds();
    const deskBounds = desktopWindow.getBounds();
    const origin = {
      x: Math.round(dockBounds.x + (Number.isFinite(pos?.clientX) ? pos.clientX : dockBounds.width / 2) - deskBounds.x),
      y: Math.round(dockBounds.y + (Number.isFinite(pos?.clientY) ? pos.clientY : dockBounds.height - 46) - deskBounds.y),
      size: Math.round(pos?.iconSize || configStore.get().dock?.iconSize || 52),
    };
    desktopWindow.webContents.send('desktop:command', { type: 'toggle-shelf-chest', origin });
  });
  ipcMain.on('desktop:chest-state', (_, open) => {
    if (dockWindow && !dockWindow.isDestroyed()) {
      dockWindow.webContents.send('dock:chest-state', { open: Boolean(open) });
    }
  });
  ipcMain.on('desktop:hide', () => desktopWindow?.hide());
  ipcMain.on('desktop:open-new-box', () => {
    showDesktopHub();
    desktopWindow?.webContents.send('desktop:command', { type: 'open-new-box' });
  });
  ipcMain.on('desktop:open-spotlight', () => {
    showDesktopHub();
    desktopWindow?.webContents.send('desktop:command', { type: 'open-spotlight' });
  });
  ipcMain.on('desktop:open-settings', () => {
    showDesktopHub();
    desktopWindow?.webContents.send('desktop:command', { type: 'open-settings' });
  });
  ipcMain.on('desktop:open-recycle-cleaner', () => {
    showDesktopHub();
    desktopWindow?.webContents.send('desktop:command', { type: 'open-recycle-cleaner' });
  });
  ipcMain.on('app:quit', () => quitCleanly());
}

/**
 * Optional automated verification capture mode (--verify-dir=<path>)
 * Captures screenshots of Desktop Boxes, Center Expanded Modal, and Dock for visual QA
 */
async function runVerificationCaptureIfRequested() {
  const arg = process.argv.find((a) => a.startsWith('--verify-dir='));
  if (!arg) return;
  const outDir = arg.slice('--verify-dir='.length).trim();
  if (!outDir) return;
  fs.mkdirSync(outDir, { recursive: true });

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i=0; i<60 && !ready; i++) await sleep(100);
  if (!ready) throw new Error('Desktop did not initialize');
  await sleep(840);
  const sorting = await desktopWindow.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, '00-sorting.png'), sorting.toPNG());
  await sleep(1800);

  if (desktopWindow && !desktopWindow.isDestroyed()) {
    // 1. Desktop Boxes + Symmetrical Audio Wave + Lyrics Turntable (Album & Colorless modes)
    await desktopWindow.webContents.executeJavaScript(`window.__audioWaveDemo && window.__audioWaveDemo('hybrid')`);
    await desktopWindow.webContents.executeJavaScript(`window.__lyricsWheelDemo && window.__lyricsWheelDemo({ coverMode: 'album', fontColor: '#F4F9FF' })`);
    await sleep(160);
    const img1 = await desktopWindow.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '01-desktop-wave-hybrid.png'), img1.toPNG());
    fs.writeFileSync(path.join(outDir, '13-lyrics-wheel-album.png'), img1.toPNG());

    await desktopWindow.webContents.executeJavaScript(`window.__lyricsWheelDemo && window.__lyricsWheelDemo({ coverMode: 'colorless', fontColor: '#7DD3FC' })`);
    await sleep(120);
    const imgLwColorless = await desktopWindow.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '14-lyrics-wheel-colorless.png'), imgLwColorless.toPNG());
    await desktopWindow.webContents.executeJavaScript(`window.__lyricsWheelDemo && window.__lyricsWheelDemo({ coverMode: 'album', fontColor: '#F4F9FF' })`);

    await desktopWindow.webContents.executeJavaScript(`window.__audioWaveDemo && window.__audioWaveDemo('fluid')`);
    await sleep(100);
    const imgFluid = await desktopWindow.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '07-wave-fluid.png'), imgFluid.toPNG());

    await desktopWindow.webContents.executeJavaScript(`window.__audioWaveDemo && window.__audioWaveDemo('bars')`);
    await sleep(100);
    const imgBars = await desktopWindow.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '08-wave-bars.png'), imgBars.toPNG());

    await desktopWindow.webContents.executeJavaScript(`window.__audioWaveDemo && window.__audioWaveDemo('hybrid')`);
    await sleep(80);

    // 2. Trigger click on first box to test center diffusion animation!
    await desktopWindow.webContents.executeJavaScript(`
      (() => {
        const firstBox = document.querySelector('.glass-box');
        if (firstBox) firstBox.click();
      })()
    `);
    await sleep(650);
    const img2 = await desktopWindow.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '02-expanded-center-box.png'), img2.toPNG());

    // 3. Close expanded box, capture mid-edge-glide return animation, then test New Custom Category dialog!
    await desktopWindow.webContents.executeJavaScript(`
      (() => {
        const closeBtn = document.querySelector('#modal-close-btn');
        if (closeBtn) closeBtn.click();
      })()
    `);
    await sleep(490);
    const imgEdge = await desktopWindow.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '06-edge-return-glide.png'), imgEdge.toPNG());
    await sleep(480);

    await desktopWindow.webContents.executeJavaScript(`
      (async () => {
        if (window.__openCategoryDialog) await window.__openCategoryDialog(null);
        const preset = document.querySelector('#newbox-presets .preset-pill');
        if (preset) preset.click();
        const items = document.querySelectorAll('#newbox-item-list .picker-item');
        for (let i = 0; i < Math.min(4, items.length); i++) items[i].click();
      })()
    `);
    await sleep(420);
    const img4 = await desktopWindow.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '04-new-category-dialog.png'), img4.toPNG());

    await desktopWindow.webContents.executeJavaScript(`
      (() => {
        const confirmBtn = document.querySelector('#newbox-confirm');
        if (confirmBtn) confirmBtn.click();
      })()
    `);
    await sleep(950);
    const img5 = await desktopWindow.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '05-with-custom-box.png'), img5.toPNG());
  }

  if (dockWindow && !dockWindow.isDestroyed()) {
    // Inject a demo synced open taskbar app and hover over it to verify layout + active pill + magnification!
    await dockWindow.webContents.executeJavaScript(`
      (() => {
        window.__injectDemoOpenApps && window.__injectDemoOpenApps();
      })()
    `);
    await sleep(160);
    await dockWindow.webContents.executeJavaScript(`
      (() => {
        const openItem = document.querySelector('#dock-open-group .dock-item');
        const items = document.querySelectorAll('.dock-item');
        const target = openItem || items[2];
        if (target) {
          const r = target.getBoundingClientRect();
          window.__simulateDockHover && window.__simulateDockHover(r.left + r.width / 2);
        }
      })()
    `);
    await sleep(350);
    const img3 = await dockWindow.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '03-macos-dock-magnify.png'), img3.toPNG());

    // Capture Long-Press Window Picker Popover above Dock!
    await dockWindow.webContents.executeJavaScript(`window.__openDemoPicker && window.__openDemoPicker()`);
    await sleep(260);
    const imgPicker = await dockWindow.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '09-dock-longpress-picker.png'), imgPicker.toPNG());
  }

  if (fxWindow && !fxWindow.isDestroyed()) {
    // Capture mid-flight Orb-Minimize swoop with comet trail!
    const primary = deskDisplay().bounds;
    fxWindow.showInactive();
    fxWindow.webContents.send('fx:play', {
      runId: 999,
      direction: 'minimize',
      rect: { x: Math.round(primary.width * 0.24), y: Math.round(primary.height * 0.14), width: 760, height: 500 },
      target: { x: Math.round(primary.width * 0.52), y: primary.height - 46, size: 52 },
      snapshotUrl: null,
      iconUrl: null,
    });
    await sleep(340);
    const imgFx = await fxWindow.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '10-fx-orb-flight.png'), imgFx.toPNG());
    await sleep(320);
  }

  // Capture Frosted Glass Recycle Bin Disk Cleaner Modal + Mid-Suction Vacuum Animation (dryRun=true, zero real deletes!)
  if (desktopWindow && !desktopWindow.isDestroyed()) {
    await desktopWindow.webContents.executeJavaScript(`window.__openRecycleCleanerDemo && window.__openRecycleCleanerDemo()`);
    await sleep(750);
    const imgRecycleModal = await desktopWindow.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, '11-recycle-cleaner-modal.png'), imgRecycleModal.toPNG());

    // Trigger dryRun vacuum suction with synthetic multi-drive demo so we verify horizontal drives + peel/flight + enlarged hero Recycle Bin!
    await desktopWindow.webContents.executeJavaScript(`
      (() => {
        const btn = document.getElementById('recycle-close-btn');
        if (btn) btn.click();
      })()
    `);
    await sleep(420);

    if (fxWindow && !fxWindow.isDestroyed()) {
      const primary = deskDisplay().bounds;
      const work = deskDisplay().workArea;
      const boxRects = await desktopWindow.webContents.executeJavaScript(`
        (() => Array.from(document.querySelectorAll('.glass-box')).map(el => ({
          x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight
        })))()
      `);
      const drivesInfo = await trashCleanerService.listDrives();
      const demoDrives = (drivesInfo.drives || []).slice(0, 3).map((d, i) => ({
        letter: d.letter,
        label: d.shortLabel || '本地磁盘',
        count: i === 0 ? 3 : 2,
        iconUrl: d.iconUrl,
      }));
      if (demoDrives.length < 2) {
        demoDrives.push({ letter: 'D:', label: '数据盘', count: 2, iconUrl: demoDrives[0]?.iconUrl || null });
      }
      const demoItems = [];
      const scanItems = (cachedScanResult?.allItems || []).slice(0, 7);
      for (let i = 0; i < Math.max(5, scanItems.length); i++) {
        const d = demoDrives[i % demoDrives.length];
        const src = scanItems[i];
        demoItems.push({
          name: src?.name || `示例文件_${i + 1}.docx`,
          drive: d.letter,
          isDir: Boolean(src?.isDir),
          iconUrl: src?.iconUrl || null,
        });
      }
      const trashKey = iconService.getCacheKey('shell:RecycleBinFolder', 1);
      const trashUrl = fs.existsSync(iconService.getIconFilePath(trashKey))
        ? `glass-asset://icon/${trashKey}.png`
        : null;

      fxWindow.setBounds(primary, false);
      fxWindow.showInactive();
      fxWindow.moveTop();
      fxWindow.webContents.send('fx:play', {
        mode: 'vacuum',
        runId: 998,
        permanent: false,
        theme: configStore.get().theme || 'light-frost',
        totalItemCount: demoItems.length,
        target: { x: Math.round(primary.width * 0.62), y: primary.height - 46, size: 52 },
        trashIconUrl: trashUrl,
        trashFullIconUrl: trashUrl,
        drives: demoDrives,
        items: demoItems,
        boxRects: (boxRects || []).map(r => ({
          x: work.x - primary.x + r.x,
          y: work.y - primary.y + r.y,
          width: r.width,
          height: r.height,
        })),
        workArea: { x: work.x - primary.x, y: work.y - primary.y, width: work.width, height: work.height },
      });
      await sleep(1780);
      const imgVacuum = await fxWindow.webContents.capturePage();
      fs.writeFileSync(path.join(outDir, '12-fx-vacuum-suction.png'), imgVacuum.toPNG());
      await sleep(200);
    }
  }

  quitCleanly();
}

app.whenReady().then(async () => {
  configStore = new ConfigStore(app.getPath('userData'));
  selectDisplay(configStore.get().preferredDisplayId ?? null, true);
  iconService = new IconService(app, NATIVE_ROOT);
  desktopScanner = new DesktopScanner(app, iconService, configStore);
  trashCleanerService = new TrashCleanerService(app, iconService, INSTALL_ROOT);
  cleanupStaleWindowSnaps();
  const mediaCoverDir = path.join(app.getPath('userData'), 'media-covers');
  fs.mkdirSync(mediaCoverDir, { recursive: true });
  nativeHost = new NativeHost(NATIVE_ROOT, iconService.cacheDir, mediaCoverDir);
  if (!verifying && nativeHost.isAvailable()) nativeHost.start();

  audioService = new AudioService(NATIVE_ROOT, (frame) => {
    if (
      !desktopOccluded &&
      desktopWindow &&
      !desktopWindow.isDestroyed() &&
      desktopWindow.isVisible() &&
      mode !== 'dialog'
    ) {
      desktopWindow.webContents.send('audio:frame', frame);
    }
  }, nativeHost);
  mediaService = new MediaService(app, NATIVE_ROOT, (st) => {
    if (desktopWindow && !desktopWindow.isDestroyed()) {
      desktopWindow.webContents.send('media:state', st);
    }
  }, nativeHost);
  let dockSyncTimer = null;
  const scheduleDockSync = (delay = 40) => {
    clearTimeout(dockSyncTimer);
    dockSyncTimer = setTimeout(() => broadcastDockUpdate(), delay);
  };
  let lastActiveTaskbarHwnd = null;
  taskbarService = new TaskbarService(
    NATIVE_ROOT,
    iconService.cacheDir,
    (groups) => {
      scheduleDockSync(40);
      pruneClosedWindowCaches(groups);
      syncDesktopOcclusion();
      const curActive = groups?.find((g) => g.isActive)?.activeHwnd || null;
      if (curActive !== lastActiveTaskbarHwnd) {
        lastActiveTaskbarHwnd = curActive;
        if (mode === 'menu' && desktopWindow && !desktopWindow.isDestroyed()) {
          desktopWindow.webContents.send('desktop:command', { type: 'hide-context-menu' });
        }
      }
    },
    (count, prev, initialized) => {
      scheduleDockSync(120);
      if (initialized && prev !== null && dockWindow && !dockWindow.isDestroyed()) {
        if (count > prev) {
          dockWindow.webContents.send('dock:icon-fx', { itemId: 'util-trash', type: 'trash-swallow' });
        } else if (count === 0 && prev > 0) {
          dockWindow.webContents.send('dock:icon-fx', { itemId: 'util-trash', type: 'trash-clean' });
        }
      }
    },
    (evt) => {
      global.__playExternalMinimizeFx?.(evt, { preHideIntercept: false });
    },
    (snapEvt) => {
      if (!snapEvt || !snapEvt.hwnd || !snapEvt.snapDataUrl || isQuitting) return;
      preSnapCache.set(snapEvt.hwnd, {
        snapDataUrl: snapEvt.snapDataUrl,
        ts: Date.now(),
      });
      if (preSnapCache.size > 4) {
        const oldest = preSnapCache.keys().next().value;
        preSnapCache.delete(oldest);
      }
      if (fxWindow && !fxWindow.isDestroyed()) {
        // Pre-attach transparent empty fxWindow in DWM BEFORE WM_LBUTTONUP minimizes the window,
        // eliminating the 40-60ms hidden->showInactive() swapchain flash on custom-chrome apps!
        if (pendingFxRuns.size === 0 && !verifying) {
          const primary = deskDisplay().bounds;
          showFxOverlay(primary);
          clearTimeout(preShowHideTimer);
          preShowHideTimer = setTimeout(() => {
            if (pendingFxRuns.size === 0 && fxWindow && !fxWindow.isDestroyed()) {
              try { fxWindow.hide(); } catch {}
            }
          }, 1600);
        }
        fxWindow.webContents.send('fx:prewarm-snap', {
          hwnd: snapEvt.hwnd,
          snapDataUrl: snapEvt.snapDataUrl,
        });
      }
    },
    (reqEvt) => {
      global.__playExternalMinimizeFx?.(reqEvt, { preHideIntercept: true });
    },
    nativeHost
  );
  syncTaskbarService();

  registerAssetProtocol();
  registerIpcHandlers();

  [systemWallpaperPath, cachedScanResult, origins] = await Promise.all([
    iconService.getSystemWallpaperPath(), desktopScanner.scan(), snapshot(getDesktopBounds()),
  ]);

  createDesktopWindow();
  createDockWindow();
  createFxWindow();
  if (!verifying) extras = require('./extras').setupExtras({
    root: PROJECT_ROOT, nativeRoot: NATIVE_ROOT, desktop: desktopWindow, dock: dockWindow,
    display: deskDisplay, config: configStore.get(), scan: () => cachedScanResult,
    groups: () => taskbarService?.getLatestGroups() || [], harden: hardenWindowNavigation,
    refresh: broadcastDesktopRefresh,
  });
  setupTray();
  if (!verifying) setupGlobalShortcuts();
  startRunningProcessPolling();

  desktopScanner.startWatching(() => broadcastDesktopRefresh());

  let displayTimer;
  const refreshDisplays = () => {
    clearTimeout(displayTimer);
    displayTimer = setTimeout(() => {
      if (!isQuitting) selectDisplay(preferredDisplayId);
    }, 120);
  };
  screen.on('display-metrics-changed', refreshDisplays);
  screen.on('display-added', refreshDisplays);
  screen.on('display-removed', refreshDisplays);

  runVerificationCaptureIfRequested().catch(err => { console.error(err); quitCleanly(); });
});

app.on('before-quit', () => {
  configStore?.flush();
  isQuitting = true;
  try { audioService?.stop(); } catch {}
  try { mediaService?.stop(); } catch {}
  try { taskbarService?.stop(); } catch {}
  session('exit');
  try { nativeHost?.stop(); } catch {}
});

app.on('will-quit', () => {
  clearTimeout(loweringTimer);
  clearTimeout(chestBoundsRestoreTimer);
  clearInterval(runningPollTimer);
  try {
    globalShortcut.unregisterAll();
  } catch {}
  try {
    desktopScanner?.stopWatching();
  } catch {}
});

