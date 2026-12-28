const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

function normalizeExeKey(win) {
  if (win.isRecycleBin) return 'special:recyclebin';
  if (win.exePath) return win.exePath.toLowerCase();
  if (win.processName) return `proc:${win.processName.toLowerCase()}`;
  return `hwnd:${win.hwnd}`;
}

function groupWindowsByApp(windows) {
  const map = new Map();
  for (const w of windows || []) {
    if (!w || !w.hwnd) continue;
    const key = normalizeExeKey(w);
    let group = map.get(key);
    if (!group) {
      group = {
        key,
        exePath: w.exePath || '',
        processName: (w.processName || '').toLowerCase(),
        name: w.appName || w.title || '应用窗口',
        windowTitle: w.title || w.appName || '',
        isActive: Boolean(w.isActive),
        isMinimized: Boolean(w.isMinimized),
        isMaximized: Boolean(w.isMaximized),
        isUwp: Boolean(w.isUwp),
        isRecycleBin: Boolean(w.isRecycleBin),
        hiconPath: w.hiconPath || '',
        activeHwnd: w.hwnd,
        hwnds: [w.hwnd],
        windows: [{ hwnd: w.hwnd, title: w.title || w.appName || '', isActive: Boolean(w.isActive), isMinimized: Boolean(w.isMinimized), isMaximized: Boolean(w.isMaximized) }],
      };
      map.set(key, group);
    } else {
      group.hwnds.push(w.hwnd);
      group.windows.push({ hwnd: w.hwnd, title: w.title || w.appName || '', isActive: Boolean(w.isActive), isMinimized: Boolean(w.isMinimized), isMaximized: Boolean(w.isMaximized) });
      if (w.isActive) {
        group.isActive = true;
        group.activeHwnd = w.hwnd;
        group.windowTitle = w.title || group.windowTitle;
        group.isMinimized = false;
        group.isMaximized = Boolean(w.isMaximized);
      } else if (!group.isActive && group.isMinimized && !w.isMinimized) {
        group.activeHwnd = w.hwnd;
        group.windowTitle = w.title || group.windowTitle;
        group.isMinimized = false;
        group.isMaximized = Boolean(w.isMaximized);
      }
      if (!group.hiconPath && w.hiconPath) group.hiconPath = w.hiconPath;
    }
  }
  return Array.from(map.values()).map((g) => ({
    ...g,
    windowCount: g.hwnds.length,
  }));
}

/**
 * Read ALL Windows 11 Taskbar pinned apps (read-only):
 * Uses GlassDeskNative.exe --taskbar-pins (falling back to TaskbarSyncV12.exe) to parse
 * Taskband\Favorites PIDLs + User Pinned\TaskBar + ImplicitAppShortcuts.
 */
function readWindowsTaskbarPinnedApps(electronShell, projectRoot) {
  const results = [];
  const seenPaths = new Set();

  const unifiedExe = projectRoot ? path.join(projectRoot, 'native', 'GlassDeskNative.exe') : '';
  const legacyExe = projectRoot ? path.join(projectRoot, 'native', 'TaskbarSyncV12.exe') : '';
  const exePath = (unifiedExe && fs.existsSync(unifiedExe)) ? unifiedExe : legacyExe;
  if (exePath && fs.existsSync(exePath)) {
    try {
      const rawOut = execFileSync(exePath, ['--taskbar-pins'], {
        windowsHide: true,
        encoding: 'utf8',
        timeout: 3500,
        maxBuffer: 2 * 1024 * 1024,
      });
      const parsed = JSON.parse(String(rawOut || '[]').trim() || '[]');
      if (Array.isArray(parsed)) {
        for (const row of parsed) {
          if (!row || !row.path) continue;
          const fullPath = String(row.path).trim();
          const low = fullPath.toLowerCase();
          if (!fullPath || seenPaths.has(low)) continue;
          seenPaths.add(low);

          let targetPath = fullPath;
          let processName = '';
          const isUwp = Boolean(row.isUwp) || fullPath.toLowerCase().startsWith('shell:appsfolder\\');
          if (!isUwp && path.extname(fullPath).toLowerCase() === '.lnk') {
            try {
              const link = electronShell.readShortcutLink(fullPath);
              if (link && link.target && fs.existsSync(link.target)) {
                targetPath = link.target;
                processName = path.basename(link.target).toLowerCase();
              }
            } catch {}
          } else if (!isUwp && path.extname(fullPath).toLowerCase() === '.exe') {
            processName = path.basename(fullPath).toLowerCase();
          }

          results.push({
            id: `tb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: String(row.name || path.basename(fullPath, path.extname(fullPath))),
            path: fullPath,
            targetPath,
            processName,
            aumid: row.aumid || '',
            isUwp,
            fallbackIcon: 'app',
          });
        }
      }
    } catch {}
  }

  if (results.length > 0) return results;

  // Fallback: scan User Pinned\TaskBar + ImplicitAppShortcuts .lnk files directly
  const pinnedRoot = path.join(
    process.env.APPDATA || '',
    'Microsoft',
    'Internet Explorer',
    'Quick Launch',
    'User Pinned'
  );
  const dirs = [path.join(pinnedRoot, 'TaskBar')];
  const impDir = path.join(pinnedRoot, 'ImplicitAppShortcuts');
  if (fs.existsSync(impDir)) {
    try {
      for (const sub of fs.readdirSync(impDir, { withFileTypes: true })) {
        if (sub.isDirectory()) dirs.push(path.join(impDir, sub.name));
      }
    } catch {}
  }

  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (ext !== '.lnk') continue;
      const fullPath = path.join(dir, ent.name);
      if (seenPaths.has(fullPath.toLowerCase())) continue;
      seenPaths.add(fullPath.toLowerCase());
      const displayName = ent.name.slice(0, -ext.length);
      let targetPath = fullPath;
      let processName = '';
      try {
        const link = electronShell.readShortcutLink(fullPath);
        if (link && link.target && fs.existsSync(link.target)) {
          targetPath = link.target;
          processName = path.basename(link.target).toLowerCase();
        }
      } catch {}
      results.push({
        id: `tb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: displayName,
        path: fullPath,
        targetPath,
        processName,
        fallbackIcon: 'app',
      });
    }
  }
  return results;
}

class TaskbarService {
  constructor(projectRoot, iconCacheDir, onUpdate, onBinUpdate, onExternalMinimize, onPreSnap, onMinimizeRequest, nativeHost = null) {
    this.exePath = path.join(projectRoot, 'native', 'TaskbarSyncV12.exe');
    this.nativeHost = nativeHost && nativeHost.isAvailable() ? nativeHost : null;
    this.iconCacheDir = iconCacheDir;
    this.onUpdate = onUpdate;
    this.onBinUpdate = onBinUpdate;
    this.onExternalMinimize = onExternalMinimize;
    this.onPreSnap = onPreSnap;
    this.onMinimizeRequest = onMinimizeRequest;
    this.child = null;
    this.running = false;
    this.restartTimer = null;
    this.hostUnsub = null;
    this.hostRestartUnsub = null;
    this.latestGroups = [];
    this.stableAppOrder = [];
    this.stableHwndOrder = [];
    this.pendingSnaps = new Map();
    this.snapSeq = 0;
    this.recycleBinCount = null;
    this.hasBinInit = false;
    this.hasMaximizedForeground = false;
  }

  _stabilizeOrder(rawGroups) {
    const presentKeys = new Set(rawGroups.map((g) => g.key));
    // Prune closed apps, keep existing apps in their fixed order, append brand-new apps to end
    this.stableAppOrder = this.stableAppOrder.filter((k) => presentKeys.has(k));
    const knownKeys = new Set(this.stableAppOrder);
    for (const g of rawGroups) {
      if (!knownKeys.has(g.key)) {
        knownKeys.add(g.key);
        this.stableAppOrder.push(g.key);
      }
    }

    const presentHwnds = new Set();
    for (const g of rawGroups) {
      for (const h of g.hwnds) presentHwnds.add(h);
    }
    this.stableHwndOrder = this.stableHwndOrder.filter((h) => presentHwnds.has(h));
    const knownHwnds = new Set(this.stableHwndOrder);
    for (const g of rawGroups) {
      for (const h of g.hwnds) {
        if (!knownHwnds.has(h)) {
          knownHwnds.add(h);
          this.stableHwndOrder.push(h);
        }
      }
    }

    const appRank = new Map(this.stableAppOrder.map((k, idx) => [k, idx]));
    const hwndRank = new Map(this.stableHwndOrder.map((h, idx) => [h, idx]));

    const sorted = [...rawGroups].sort((a, b) => (appRank.get(a.key) ?? 0) - (appRank.get(b.key) ?? 0));
    for (const g of sorted) {
      g.windows.sort((a, b) => (hwndRank.get(a.hwnd) ?? 0) - (hwndRank.get(b.hwnd) ?? 0));
      g.hwnds = g.windows.map((w) => w.hwnd);
    }
    return sorted;
  }

  reorderOpenApps(orderedKeys) {
    if (!Array.isArray(orderedKeys) || !orderedKeys.length) return;
    const valid = new Set(this.stableAppOrder);
    const next = [];
    const used = new Set();
    for (const k of orderedKeys) {
      if (valid.has(k) && !used.has(k)) {
        used.add(k);
        next.push(k);
      }
    }
    for (const k of this.stableAppOrder) {
      if (!used.has(k)) next.push(k);
    }
    this.stableAppOrder = next;
    const rank = new Map(this.stableAppOrder.map((k, idx) => [k, idx]));
    this.latestGroups = [...this.latestGroups].sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0));
  }

  _handleLine(line) {
    if (line.startsWith('WIN\t')) {
      try {
        const raw = JSON.parse(line.slice(4));
        this.hasMaximizedForeground = Array.isArray(raw) && raw.some((w) => w && !w.isMinimized && w.isActive && w.isMaximized);
        this.latestGroups = this._stabilizeOrder(groupWindowsByApp(raw));
        this.onUpdate?.(this.latestGroups);
      } catch {}
    } else if (line.startsWith('BIN\t')) {
      const parsed = parseInt(line.slice(4), 10);
      if (!Number.isNaN(parsed) && parsed >= 0) {
        const prev = this.recycleBinCount;
        const initialized = this.hasBinInit;
        this.recycleBinCount = parsed;
        this.hasBinInit = true;
        this.onBinUpdate?.(parsed, prev, initialized);
      }
    } else if (line.startsWith('PRESNAP\t')) {
      try {
        const evt = JSON.parse(line.slice(8));
        if (evt && evt.hwnd && evt.snapDataUrl) this.onPreSnap?.(evt);
      } catch {}
    } else if (line.startsWith('MINIMIZE_REQ\t')) {
      try {
        const evt = JSON.parse(line.slice(13));
        if (evt && evt.hwnd) this.onMinimizeRequest?.(evt);
      } catch {}
    } else if (line.startsWith('MINIMIZED\t')) {
      try {
        const evt = JSON.parse(line.slice(10));
        if (evt && evt.hwnd) this.onExternalMinimize?.(evt);
      } catch {}
    } else if (line.startsWith('SNAPWIN\t')) {
      const firstTab = line.indexOf('\t');
      const secondTab = line.indexOf('\t', firstTab + 1);
      if (secondTab > firstTab) {
        const reqId = line.slice(firstTab + 1, secondTab);
        const resolver = this.pendingSnaps.get(reqId);
        if (resolver) {
          this.pendingSnaps.delete(reqId);
          try {
            resolver(JSON.parse(line.slice(secondTab + 1)));
          } catch {
            resolver({ ok: false });
          }
        }
      }
    }
  }

  start() {
    if (this.running) return;
    if (this.nativeHost) {
      this.running = true;
      if (!this.hostUnsub) {
        this.hostUnsub = this.nativeHost.on('TS', (line) => {
          if (this.running) this._handleLine(line);
        });
      }
      if (!this.hostRestartUnsub) {
        this.hostRestartUnsub = this.nativeHost.onRestart(() => {
          if (this.running) this.nativeHost.send('TS', 'start');
        });
      }
      this.nativeHost.send('TS', 'start');
      return;
    }
    if (!fs.existsSync(this.exePath)) return;
    this.running = true;
    this._spawn();
  }

  _spawn() {
    if (!this.running || this.child) return;
    clearTimeout(this.restartTimer);
    try {
      const child = spawn(this.exePath, [String(process.pid), '--icon-dir', this.iconCacheDir], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      this.child = child;
      child.stdin.on('error', () => {});

      let buf = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          this._handleLine(line);
        }
      });

      child.on('error', () => {});
      child.on('close', () => {
        if (this.child === child) this.child = null;
        if (this.running) {
          this.restartTimer = setTimeout(() => this._spawn(), 2500);
        }
      });
    } catch {
      this.child = null;
    }
  }

  _send(cmd) {
    if (this.nativeHost) {
      this.nativeHost.send('TS', cmd);
      return;
    }
    if (this.child && this.child.stdin.writable) {
      this.child.stdin.write(cmd + '\n');
    }
  }

  activate(hwnd) {
    if (hwnd) this._send(`activate\t${hwnd}`);
  }

  focus(hwnd) {
    if (hwnd) this._send(`focus\t${hwnd}`);
  }

  minimize(hwnd) {
    if (hwnd) this._send(`minimize\t${hwnd}`);
  }

  close(hwnd) {
    if (hwnd) this._send(`close\t${hwnd}`);
  }

  inspectAndCaptureWindow(hwnd, outPath = '') {
    return new Promise((resolve) => {
      const writable = this.nativeHost ? this.nativeHost.isWritable() : Boolean(this.child && this.child.stdin.writable);
      if (!hwnd || !writable) return resolve({ ok: false });
      const reqId = String(++this.snapSeq);
      const timer = setTimeout(() => {
        if (this.pendingSnaps.delete(reqId)) resolve({ ok: false });
      }, 360);
      this.pendingSnaps.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res || { ok: false });
      });
      this._send(`snapwin\t${reqId}\t${hwnd}\t${outPath || ''}`);
    });
  }

  refresh() {
    this._send('refresh');
  }

  getLatestGroups() {
    return this.latestGroups;
  }

  hasMaximizedForegroundWindow() {
    return Boolean(this.hasMaximizedForeground);
  }

  getRecycleBinCount() {
    return this.recycleBinCount;
  }

  emptyRecycleBin() {
    this._send('empty_trash');
  }

  stop() {
    this.running = false;
    clearTimeout(this.restartTimer);
    this.latestGroups = [];
    this.hasMaximizedForeground = false;
    if (this.nativeHost) {
      this.nativeHost.send('TS', 'stop');
      return;
    }
    if (this.child) {
      const proc = this.child;
      this.child = null;
      // Graceful exit so TaskbarSync runs finally { RestoreAllManagedTransitions(); }
      // before terminating (never synchronously TerminateProcess before DWM restore completes).
      const killTimer = setTimeout(() => {
        try { proc.kill(); } catch {}
      }, 1200);
      if (typeof killTimer.unref === 'function') killTimer.unref();
      proc.once('exit', () => clearTimeout(killTimer));
      try { proc.stdin.write('exit\n'); } catch {}
      try { proc.stdin.end(); } catch {}
    }
  }
}

module.exports = { TaskbarService, readWindowsTaskbarPinnedApps };
