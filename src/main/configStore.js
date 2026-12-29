const fs = require('fs');
const path = require('path');

const DEFAULT_CONFIG = {
  schemaVersion: 2,
  theme: 'light-frost', // 'light-frost' | 'crystal-frost' | 'dark-frost'
  wallpaperMode: 'system', // 'system' | 'preset-sonoma' | 'preset-sequoia' | 'preset-midnight' | 'preset-aurora' | 'custom' | 'transparent'
  customWallpaperPath: '',
  glassBlur: 28,
  glassOpacity: 0.22,
  showPublicDesktop: true,
  singleClickOpen: false,
  hideHubOnLaunch: false,
  hideOriginalIcons: true,
  playIntroOnLaunch: true,
  introPlayed: false,
  liquidGlass: true,
  adaptiveText: true,
  livePreviews: true,
  shelfEnabled: true,
  albumColors: true,
  karaoke: true,
  musicIdle: true,
  organizeMode: 'default', // 'default' | 'edge-peek' | 'dock-chest'
  layoutMode: 'grid', // 'grid' | 'free'
  boxPositions: {},
  categoryMoves: [], // Manual drag destinations, keyed by absolute path across scans.
  customBoxes: [], // [{ id, name, icon, accent, itemPaths: [], excludedPaths: [], matchKeywords: [], matchExts: [], exclusive: true }]
  dock: {
    visible: true,
    iconSize: 52,
    magnification: 1.55,
    position: 'above-taskbar', // 'above-taskbar' | 'screen-bottom'
    autoHide: false,
    hideOnMaximized: true,
    syncTaskbar: true,
    pinnedItems: null,
  },
  audioWave: {
    enabled: true,
    style: 'hybrid',    // 'hybrid' | 'fluid' | 'bars' | 'aurora'
    frame: 'frameless', // 'frameless' | 'glass'
    sensitivity: 1.15,
    position: null,     // null = auto centered above Dock; or { u, v }
  },
  lyricsWheel: {
    enabled: true,
    coverMode: 'album',   // 'album' | 'colorless' | 'grayscale'
    fontColor: '#F4F9FF', // frosted transparent glass text tint color
    position: null,       // null = auto centered on desktop; or { u, v }
    offsetMs: 0,
    neteaseBridge: true,  // Plan B: auto-connect NetEase CEF local WebSocket bridge (port 19222)
  },
};

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function deepMerge(base, patch) {
  if (!patch || typeof patch !== 'object') return structuredClone(base);
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const key of Object.keys(patch)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const pv = patch[key];
    const bv = base ? base[key] : undefined;
    if (
      pv &&
      typeof pv === 'object' &&
      !Array.isArray(pv) &&
      bv &&
      typeof bv === 'object' &&
      !Array.isArray(bv)
    ) {
      out[key] = deepMerge(bv, pv);
    } else if (pv !== undefined) {
      out[key] = pv;
    }
  }
  return out;
}

class ConfigStore {
  constructor(userDataDir) {
    this.filePath = path.join(userDataDir, 'glassdesk-config.json');
    this.config = this._load();
  }


  _read(file) {
    const raw = fs.readFileSync(file, 'utf8');
    const value = JSON.parse(raw);
    const record = v => v && typeof v === 'object' && !Array.isArray(v);
    if (!record(value) || !Object.keys(value).length ||
        ['dock', 'audioWave', 'lyricsWheel'].some(k => k in value && !record(value[k])) ||
        ('categoryMoves' in value && (!Array.isArray(value.categoryMoves) ||
          value.categoryMoves.some(m => !record(m) || typeof m.path !== 'string' || typeof m.boxId !== 'string'))) ||
        [value.customBoxes, value.dock?.pinnedItems].some(list =>
          list != null && (!Array.isArray(list) || !list.every(record)))) {
      throw new Error('Invalid GlassDesk settings');
    }
    return { raw, value };
  }

  _replace(file, data) {
    const tmp = file + '.' + process.pid + '.tmp';
    try {
      fs.writeFileSync(tmp, data, { encoding: 'utf8', flush: true });
      fs.renameSync(tmp, file);
    } finally {
      try { fs.unlinkSync(tmp); } catch {}
    }
  }

  _load() {
    this.backups = [1, 2, 3].map(i => this.filePath + '.bak' + i);
    this.lastGood = null;
    for (const file of [this.filePath, ...this.backups]) {
      try {
        const { raw, value: parsed } = this._read(file);
        const merged = deepMerge(DEFAULT_CONFIG, parsed);
        const migrate = !parsed.schemaVersion || parsed.schemaVersion < 2;
        if (migrate) {
          if (!parsed.theme || parsed.theme === 'crystal-frost') merged.theme = 'light-frost';
          if (parsed.glassOpacity === 0.24 || parsed.glassOpacity === undefined) merged.glassOpacity = 0.22;
          merged.schemaVersion = 2;
        }
        // Never rotate a damaged main file into the recovery chain.
        if (file === this.filePath) {
          this.lastGood = raw;
          if (!migrate && !this.backups.some(f => fs.existsSync(f))) {
            try { this._replace(this.backups[0], raw); }
            catch (err) { console.warn('[ConfigStore] Initial backup failed:', err.message); }
          }
        }
        if (migrate || file !== this.filePath) this._save(merged);
        return merged;
      } catch (err) {
        if (err.code !== 'ENOENT') console.warn('[ConfigStore] Invalid settings:', file, err.message);
      }
    }
    return structuredClone(DEFAULT_CONFIG);
  }

  _save(config = this.config) {
    try {
      const raw = JSON.stringify(config, null, 2);
      if (raw === this.lastGood) return;
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      if (this.lastGood !== null) {
        for (let i = this.backups.length - 1; i > 0; i--) {
          try { fs.renameSync(this.backups[i - 1], this.backups[i]); }
          catch (err) { if (err.code !== 'ENOENT') throw err; }
        }
        this._replace(this.backups[0], this.lastGood);
      } else if (!this.backups.some(f => fs.existsSync(f))) {
        this._replace(this.backups[0], raw);
      }
      this._replace(this.filePath, raw);
      this.lastGood = raw;
    } catch (err) {
      console.warn('[ConfigStore] Failed to save config:', err.message);
    }
  }

  // Keep the live fields compatible with older renderers. Swap complete
  // position maps, never deep-merge two monitors' free layouts.
  useDisplay(preferredId, currentId, primaryId) {
    const cfg = this.config;
    const previous = cfg.layoutDisplayId ?? primaryId;
    if (previous === currentId && (cfg.preferredDisplayId ?? null) === preferredId &&
        cfg.layoutDisplayId != null) return;
    const layouts = { ...cfg.displayLayouts };
    if (previous !== currentId) {
      layouts[previous] = {
        layoutMode: cfg.layoutMode, boxPositions: cfg.boxPositions,
        wave: cfg.audioWave.position, lyrics: cfg.lyricsWheel.position,
      };
      const next = layouts[currentId];
      if (next) {
        cfg.layoutMode = next.layoutMode;
        cfg.boxPositions = next.boxPositions;
        cfg.audioWave.position = next.wave;
        cfg.lyricsWheel.position = next.lyrics;
      }
      delete layouts[currentId];
    }
    cfg.displayLayouts = layouts;
    cfg.layoutDisplayId = currentId;
    cfg.preferredDisplayId = preferredId;
    this._save();
  }

  get() {
    return structuredClone(this.config);
  }

  flush() {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this._save();
  }

  update(patch, defer = false) {
    this.config = deepMerge(this.config, patch);
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (defer) this.saveTimer = setTimeout(() => this.flush(), 180);
    else this._save();
    return this.get();
  }
}

module.exports = { ConfigStore, DEFAULT_CONFIG };
