const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

/**
 * Manages the single unified GlassDeskNative.exe (.NET Framework 4.8) host process.
 * Consolidates DesktopSession (DS), TaskbarSync (TS), AudioCapture (AC), and MediaSession (MS)
 * into one shared CLR (~35-45 MB total instead of ~130 MB across 4 processes) with multiplexed
 * prefixed stdio and on-demand 0% CPU module pause/resume.
 */
class NativeHost {
  constructor(nativeRoot, iconCacheDir = '', coverDir = '') {
    this.exePath = path.join(nativeRoot, 'native', 'GlassDeskNative.exe');
    this.iconCacheDir = iconCacheDir || '';
    this.coverDir = coverDir || '';
    this.child = null;
    this.stopping = false;
    this.spawnCount = 0;
    this.restartTimer = null;
    this.listeners = new Map();
    this.restartListeners = new Set();
  }

  isAvailable() {
    return fs.existsSync(this.exePath);
  }

  isWritable() {
    return Boolean(this.child && this.child.stdin && this.child.stdin.writable);
  }

  start() {
    if (this.stopping || this.child || !this.isAvailable()) return false;
    clearTimeout(this.restartTimer);
    try {
      const args = [String(process.pid)];
      if (this.iconCacheDir) args.push('--icon-dir', this.iconCacheDir);
      if (this.coverDir) args.push('--cover-dir', this.coverDir);

      const child = spawn(this.exePath, args, {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      this.child = child;
      this.spawnCount += 1;
      const currentSpawn = this.spawnCount;
      child.stdin.on('error', () => {});

      let buf = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        if (this.child !== child) return;
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, idx).replace(/\r$/, '');
          buf = buf.slice(idx + 1);
          if (!line) continue;
          const tab = line.indexOf('\t');
          if (tab <= 0) continue;
          const mod = line.slice(0, tab);
          const payload = line.slice(tab + 1);
          if (mod === 'HOST' && payload.trim() === 'READY') {
            if (currentSpawn > 1) {
              for (const fn of this.restartListeners) {
                try { fn(); } catch {}
              }
            }
          }
          const set = this.listeners.get(mod);
          if (set) {
            for (const fn of set) {
              try { fn(payload); } catch {}
            }
          }
        }
      });

      child.on('error', (err) => {
        console.warn('[NativeHost] process error:', err.message);
      });
      child.on('close', () => {
        if (this.child === child) this.child = null;
        if (!this.stopping) {
          this.restartTimer = setTimeout(() => this.start(), 1800);
        }
      });
      return true;
    } catch (err) {
      console.warn('[NativeHost] failed to start:', err.message);
      this.child = null;
      return false;
    }
  }

  on(mod, fn) {
    if (!this.listeners.has(mod)) this.listeners.set(mod, new Set());
    const set = this.listeners.get(mod);
    set.add(fn);
    return () => set.delete(fn);
  }

  onRestart(fn) {
    this.restartListeners.add(fn);
    return () => this.restartListeners.delete(fn);
  }

  send(mod, cmd) {
    if (this.stopping) return false;
    if (!this.child) this.start();
    if (this.child && this.child.stdin && this.child.stdin.writable) {
      this.child.stdin.write(`${mod}\t${cmd}\n`);
      return true;
    }
    return false;
  }

  trimWorkingSet() {
    if (this.child && this.child.stdin && this.child.stdin.writable) {
      this.child.stdin.write('TRIM\n');
    }
  }

  stop() {
    if (this.stopping) return;
    this.stopping = true;
    clearTimeout(this.restartTimer);
    if (this.child) {
      const proc = this.child;
      this.child = null;
      // Graceful exit so DesktopSession restores Explorer icons and TaskbarSync restores DWM transitions
      const killTimer = setTimeout(() => {
        try { proc.kill(); } catch {}
      }, 1400);
      if (typeof killTimer.unref === 'function') killTimer.unref();
      proc.once('exit', () => clearTimeout(killTimer));
      try { proc.stdin.write('EXIT\n'); } catch {}
      try { proc.stdin.end(); } catch {}
    }
  }
}

module.exports = { NativeHost };
