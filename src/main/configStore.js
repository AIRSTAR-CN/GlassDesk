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
  organizeMode: 'default', // 'default' | 'edge-peek' | 'dock-chest'
  layoutMode: 'grid', // 'grid' | 'free'
  boxPositions: {},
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
    style: 'hybrid',    // 'hybrid' | 'fluid' | 'bars'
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

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        const merged = deepMerge(DEFAULT_CONFIG, parsed);
        // One-time migration from v1 default dark-blue theme to requested light transparent glass
        if (!parsed.schemaVersion || parsed.schemaVersion < 2) {
          if (!parsed.theme || parsed.theme === 'crystal-frost') {
            merged.theme = 'light-frost';
          }
          if (parsed.glassOpacity === 0.24 || parsed.glassOpacity === undefined) {
            merged.glassOpacity = 0.22;
          }
          merged.schemaVersion = 2;
          try {
            fs.writeFileSync(this.filePath, JSON.stringify(merged, null, 2), 'utf8');
          } catch {}
        }
        return merged;
      }
    } catch (err) {
      console.warn('[ConfigStore] Failed to load config, using defaults:', err.message);
    }
    return structuredClone(DEFAULT_CONFIG);
  }

  _save() {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.config, null, 2), 'utf8');
    } catch (err) {
      console.warn('[ConfigStore] Failed to save config:', err.message);
    }
  }

  get() {
    return structuredClone(this.config);
  }

  update(patch) {
    this.config = deepMerge(this.config, patch);
    this._save();
    return this.get();
  }
}

module.exports = { ConfigStore, DEFAULT_CONFIG };
