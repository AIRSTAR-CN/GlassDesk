const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

class AudioService {
  constructor(projectRoot, onFrame) {
    this.exePath = path.join(projectRoot, 'native', 'AudioCapture.exe');
    this.onFrame = onFrame;
    this.child = null;
    this.running = false;
    this.restartTimer = null;
  }

  start() {
    if (this.running || !fs.existsSync(this.exePath)) return;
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
          if (!line.startsWith('A\t')) continue;
          const parts = line.split('\t');
          if (parts.length < 4) continue;
          const vol = (parseInt(parts[1], 10) || 0) / 1000;
          const bass = (parseInt(parts[2], 10) || 0) / 1000;
          const bands = parts[3].split(',').map((s) => (parseInt(s, 10) || 0) / 1000);
          this.onFrame({ vol, bass, bands });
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
    this.running = false;
    clearTimeout(this.restartTimer);
    if (this.child) {
      const proc = this.child;
      this.child = null;
      try { proc.stdin.end(); } catch {}
      try { proc.kill(); } catch {}
    }
  }
}

module.exports = { AudioService };
