const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const execFileAsync = require('util').promisify(execFile);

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
async function readWindowsTaskbarPinnedApps(electronShell, projectRoot) {
  const rows = new Map();
  const add = row => {
    const file = String(row?.path || '').trim();
    if (file && !rows.has(file.toLowerCase())) rows.set(file.toLowerCase(), { ...row, path: file });
  };
  for (const name of ['GlassDeskNative.exe', 'TaskbarSyncV12.exe']) {
    if (!projectRoot) break;
    try {
      const { stdout } = await execFileAsync(path.join(projectRoot, 'native', name), ['--taskbar-pins'], {
        windowsHide: true, encoding: 'utf8', timeout: 3500, maxBuffer: 4 * 1024 * 1024,
      });
      const parsed = JSON.parse(stdout.replace(/^\uFEFF/, ''));
      if (Array.isArray(parsed)) parsed.forEach(add);
      if (rows.size) break;
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn('[Taskbar] Native import failed:', err.message);
    }
  }

  // Supplement partial native results. ImplicitAppShortcuts can also contain
  // unpinned apps, so only enumerate that cache as a last resort.
  const root = path.join(process.env.APPDATA || '', 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned');
  const dirs = [path.join(root, 'TaskBar')];
  const entries = dir => fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  if (!rows.size) {
    const implicit = path.join(root, 'ImplicitAppShortcuts');
    for (const sub of await entries(implicit)) if (sub.isDirectory()) dirs.push(path.join(implicit, sub.name));
  }
  for (const dir of dirs) {
    for (const ent of await entries(dir)) {
      if (ent.isFile() && /\.lnk$/i.test(ent.name)) add({ path: path.join(dir, ent.name) });
    }
  }

  const results = [];
  for (const row of rows.values()) {
    const ext = path.extname(row.path);
    let targetPath = row.path;
    if (ext.toLowerCase() === '.lnk') {
      // Electron's shell API is synchronous. Yield between shortcuts.
      await new Promise(resolve => setImmediate(resolve));
      try { targetPath = electronShell.readShortcutLink(row.path).target || row.path; } catch {}
    }
    results.push({
      id: 'tb-' + require('crypto').randomUUID(),
      name: String(row.name || path.basename(row.path, ext)),
      path: row.path, targetPath,
      processName: /\.exe$/i.test(targetPath) ? path.basename(targetPath).toLowerCase() : '',
      aumid: row.aumid || '',
      isUwp: Boolean(row.isUwp) || /^shell:appsfolder\\/i.test(row.path),
      fallbackIcon: 'app',
    });
  }
  return results;
}

// Resolve the original .lnk even for older pins that already have targetPath.
// Arguments can contain case-sensitive URLs or profile names. Never persist them.
function pinIndex(items, shell) {
  const keys = new Set();
  function add(pin) {
    const file = String(pin.path || '');
    const raw = file.toLowerCase();
    if (!raw || keys.has('file:' + raw)) return false;
    let target = pin.targetPath || file;
    let args = '';
    let appId = pin.aumid || '';
    if (/\.lnk$/i.test(file)) {
      try {
        const link = shell.readShortcutLink(file);
        target = link.target || file;
        args = String(link.args || '').trim();
        appId = appId || link.appUserModelId || '';
      } catch { target = file; }
    }
    target = String(target).toLowerCase();
    if (target.startsWith('shell:appsfolder\\')) appId = target.slice('shell:appsfolder\\'.length);
    const identity = appId && String(appId).includes('!')
      ? ['app', String(appId).toLowerCase(), args]
      : ['target', target, args, args ? String(appId).toLowerCase() : ''];
    const key = JSON.stringify(identity);
    if (keys.has(key)) return false;
    keys.add('file:' + raw);
    keys.add(key);
    return true;
  }
  items.forEach(add);
  return add;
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

module.exports = { pinIndex, TaskbarService, readWindowsTaskbarPinnedApps };
