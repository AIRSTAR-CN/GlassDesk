const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

class IconService {
  constructor(app, projectRoot) {
    this.app = app;
    this.extractorPath = path.join(projectRoot, 'native', 'IconExtractor.exe');
    this.cacheDir = path.join(app.getPath('userData'), 'icon-cache-v1');
    if (!fs.existsSync(this.cacheDir)) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    }
    this.memoryMap = new Map(); // cacheKey -> png file path
  }

  getCacheKey(targetPath, mtimeMs = 0) {
    const normalized = String(targetPath || '').toLowerCase();
    return crypto
      .createHash('sha1')
      .update(`${normalized}|${Math.floor(mtimeMs / 1000)}`)
      .digest('hex')
      .slice(0, 20);
  }

  getIconFilePath(cacheKey) {
    return path.join(this.cacheDir, `${cacheKey}.png`);
  }

  resolveCachedFile(cacheKey) {
    const sanitized = String(cacheKey || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const p = path.join(this.cacheDir, `${sanitized}.png`);
    if (fs.existsSync(p)) return p;
    return null;
  }

  /**
   * Batch extract HD 128x128 icons for a list of entries: [{ path, mtimeMs }]
   * Returns Map<itemPath, iconUrl>
   */
  async ensureIcons(entries) {
    const result = new Map();
    const pending = [];

    for (const entry of entries) {
      if (!entry || !entry.path) continue;
      const key = this.getCacheKey(entry.path, entry.mtimeMs || 0);
      const outFile = this.getIconFilePath(key);

      if (this.memoryMap.has(key) || fs.existsSync(outFile)) {
        this.memoryMap.set(key, outFile);
        result.set(entry.path, `glass-asset://icon/${key}.png`);
      } else {
        pending.push({ path: entry.path, key, outFile });
      }
    }

    if (pending.length === 0) {
      return result;
    }

    // Tier 1: Native IShellItemImageFactory batch extraction (128x128 crisp ARGB PNGs)
    const remaining = [];
    if (fs.existsSync(this.extractorPath)) {
      try {
        const okSet = await this._runNativeBatch(pending);
        for (const item of pending) {
          if (okSet.has(item.outFile) && fs.existsSync(item.outFile)) {
            this.memoryMap.set(item.key, item.outFile);
            result.set(item.path, `glass-asset://icon/${item.key}.png`);
          } else {
            remaining.push(item);
          }
        }
      } catch (err) {
        console.warn('[IconService] Native batch extraction warning:', err.message);
        remaining.push(...pending);
      }
    } else {
      remaining.push(...pending);
    }

    // Tier 2: Electron built-in app.getFileIcon fallback for anything missed
    if (remaining.length > 0) {
      await Promise.all(
        remaining.map(async (item) => {
          try {
            if (item.path.startsWith('shell:') || item.path.startsWith('ms-settings:')) {
              return;
            }
            const nativeImg = await this.app.getFileIcon(item.path, { size: 'large' });
            if (nativeImg && !nativeImg.isEmpty()) {
              const png = nativeImg.toPNG();
              if (png && png.length > 0) {
                fs.writeFileSync(item.outFile, png);
                this.memoryMap.set(item.key, item.outFile);
                result.set(item.path, `glass-asset://icon/${item.key}.png`);
              }
            }
          } catch {
            // Keep null so renderer uses clean category SVG fallback
          }
        })
      );
    }

    return result;
  }

  _runNativeBatch(items) {
    return new Promise((resolve) => {
      const okSet = new Set();
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve(okSet);
        }
      };

      const child = spawn(this.extractorPath, ['--batch', '--size', '128'], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      });

      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {}
        done();
      }, 12000);

      child.stdin.on('error', () => done());
      let buf = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line.startsWith('OK\t')) {
            okSet.add(line.slice(3).trim());
          }
        }
      });

      child.on('error', () => {
        clearTimeout(timer);
        done();
      });

      child.on('close', () => {
        clearTimeout(timer);
        done();
      });

      try {
        const payload = items.map((i) => `${i.path}\t${i.outFile}`).join('\n') + '\n';
        child.stdin.write(payload, 'utf8');
        child.stdin.end();
      } catch {
        clearTimeout(timer);
        done();
      }
    });
  }

  /**
   * Read Windows real wallpaper path via SPI_GETDESKWALLPAPER (read-only)
   */
  getSystemWallpaperPath() {
    return new Promise((resolve) => {
      const tryTranscoded = () => {
        const transcoded = path.join(
          process.env.APPDATA || '',
          'Microsoft',
          'Windows',
          'Themes',
          'TranscodedWallpaper'
        );
        if (transcoded && fs.existsSync(transcoded)) {
          return transcoded;
        }
        return '';
      };

      if (!fs.existsSync(this.extractorPath)) {
        resolve(tryTranscoded());
        return;
      }

      const child = spawn(this.extractorPath, ['--wallpaper'], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });

      const timer = setTimeout(() => {
        child.kill();
        resolve(tryTranscoded());
      }, 2000);
      child.once('close', () => clearTimeout(timer));
      let out = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d) => (out += d));
      child.on('error', () => resolve(tryTranscoded()));
      child.on('close', () => {
        const wp = out.trim();
        if (wp && fs.existsSync(wp)) {
          resolve(wp);
        } else {
          resolve(tryTranscoded());
        }
      });
    });
  }
}

module.exports = { IconService };
