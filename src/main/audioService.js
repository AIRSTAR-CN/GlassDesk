const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

class AudioService {
  constructor(projectRoot, onFrame, nativeHost = null) {
    this.exePath = path.join(projectRoot, 'native', 'AudioCapture.exe');
    this.nativeHost = nativeHost && nativeHost.isAvailable() ? nativeHost : null;
    this.onFrame = onFrame;
    this.child = null;
    this.running = false;
    this.restartTimer = null;
    this.hostUnsub = null;
    this.hostRestartUnsub = null;
  }

  _handleLine(line) {
    if (!line.startsWith('A\t')) return;
    const parts = line.split('\t');
    if (parts.length < 4) return;
    const vol = (parseInt(parts[1], 10) || 0) / 1000;
    const bass = (parseInt(parts[2], 10) || 0) / 1000;
    const bands = parts[3].split(',').map((s) => (parseInt(s, 10) || 0) / 1000);
    this.onFrame({ vol, bass, bands });
  }

  start() {
    if (this.running) return;
    if (this.nativeHost) {
      this.running = true;
      if (!this.hostUnsub) {
        this.hostUnsub = this.nativeHost.on('AC', (line) => {
          if (this.running) this._handleLine(line);
        });
      }
      if (!this.hostRestartUnsub) {
        this.hostRestartUnsub = this.nativeHost.onRestart(() => {
          if (this.running) this.nativeHost.send('AC', 'start');
        });
      }
      this.nativeHost.send('AC', 'start');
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
      const child = spawn(this.exePath, [String(process.pid)], {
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

  stop() {
    if (!this.running && !this.child) return;
    this.running = false;
    clearTimeout(this.restartTimer);
    if (this.nativeHost) {
      this.nativeHost.send('AC', 'stop');
      return;
    }
    if (this.child) {
      const proc = this.child;
      this.child = null;
      try { proc.stdin.end(); } catch {}
      try { proc.kill(); } catch {}
    }
  }
}

module.exports = { AudioService };
