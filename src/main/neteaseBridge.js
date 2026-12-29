const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const BRIDGE_PORT = 19222;
const PROBE_PORTS = [19222, 9222];

function httpGetJsonLocal(port, urlPath, timeoutMs = 900) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    try {
      const req = http.get(
        { hostname: '127.0.0.1', port, path: urlPath, timeout: timeoutMs },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            return done(null);
          }
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            try {
              done(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            } catch {
              done(null);
            }
          });
        }
      );
      req.on('timeout', () => { req.destroy(); done(null); });
      req.on('error', () => done(null));
    } catch {
      done(null);
    }
  });
}

/**
 * Minimal zero-dependency RFC6455 WebSocket client for loopback CDP (127.0.0.1).
 * Supports fragmented messages, ping/pong, close frames, and request/response correlation.
 */
class CdpClient {
  constructor(wsUrl, { onEvent, onClose }) {
    this.wsUrl = wsUrl;
    this.onEvent = onEvent;
    this.onClose = onClose;
    this.socket = null;
    this.closed = false;
    this.seq = 0;
    this.pending = new Map();
    this.buf = Buffer.alloc(0);
    this.fragOpcode = 0;
    this.fragChunks = [];
  }

  connect(timeoutMs = 2500) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.close();
          reject(err);
        }
      };
      const timer = setTimeout(() => fail(new Error('CDP connect timeout')), timeoutMs);

      try {
        const u = new URL(this.wsUrl);
        const key = crypto.randomBytes(16).toString('base64');
        const req = http.request({
          hostname: u.hostname,
          port: Number(u.port),
          path: u.pathname + u.search,
          headers: {
            Connection: 'Upgrade',
            Upgrade: 'websocket',
            'Sec-WebSocket-Version': '13',
            'Sec-WebSocket-Key': key,
          },
        });

        req.on('upgrade', (_res, socket, head) => {
          if (settled) {
            try { socket.destroy(); } catch {}
            return;
          }
          settled = true;
          clearTimeout(timer);
          this.socket = socket;
          if (head && head.length) this.buf = Buffer.concat([this.buf, head]);

          socket.on('data', (chunk) => this._onData(chunk));
          socket.on('close', () => this._handleClosed());
          socket.on('error', () => this._handleClosed());

          if (this.buf.length) this._drainFrames();
          resolve();
        });

        req.on('response', (res) => {
          res.resume();
          fail(new Error(`CDP HTTP ${res.statusCode}`));
        });
        req.on('error', fail);
        req.end();
      } catch (err) {
        fail(err);
      }
    });
  }

  _writeFrame(opcode, payloadBuf) {
    if (this.closed || !this.socket || this.socket.destroyed) return false;
    const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf || ''), 'utf8');
    const mask = crypto.randomBytes(4);
    let hdr;
    if (payload.length < 126) {
      hdr = Buffer.from([0x80 | opcode, 0x80 | payload.length]);
    } else if (payload.length < 65536) {
      hdr = Buffer.alloc(4);
      hdr[0] = 0x80 | opcode;
      hdr[1] = 0xfe;
      hdr.writeUInt16BE(payload.length, 2);
    } else {
      hdr = Buffer.alloc(10);
      hdr[0] = 0x80 | opcode;
      hdr[1] = 0xff;
      hdr.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    const masked = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i++) {
      masked[i] = payload[i] ^ mask[i & 3];
    }
    try {
      this.socket.write(Buffer.concat([hdr, mask, masked]));
      return true;
    } catch {
      this._handleClosed();
      return false;
    }
  }

  _onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    this._drainFrames();
  }

  _drainFrames() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2));
        off = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (this.buf.length < off + maskLen + len) return;

      let payload = this.buf.slice(off + maskLen, off + maskLen + len);
      if (masked) {
        const mk = this.buf.slice(off, off + 4);
        const unmasked = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i++) unmasked[i] = payload[i] ^ mk[i & 3];
        payload = unmasked;
      }
      this.buf = this.buf.slice(off + maskLen + len);

      if (opcode === 0x09) {
        // Ping -> Pong
        this._writeFrame(0x0a, payload);
        continue;
      }
      if (opcode === 0x08) {
        // Close
        this.close();
        return;
      }
      if (opcode === 0x0a) continue; // Pong

      if (opcode === 0x01 || opcode === 0x02) {
        if (fin) {
          if (opcode === 0x01) this._handleText(payload.toString('utf8'));
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
        }
      } else if (opcode === 0x00 && this.fragOpcode) {
        this.fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this.fragChunks);
          const op = this.fragOpcode;
          this.fragOpcode = 0;
          this.fragChunks = [];
          if (op === 0x01) this._handleText(full.toString('utf8'));
        }
      }
    }
  }

  _handleText(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (msg.id && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'));
      else entry.resolve(msg.result);
    } else if (msg.method) {
      this.onEvent?.(msg.method, msg.params || {});
    }
  }

  send(method, params = {}, timeoutMs = 3500) {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('CDP closed'));
      const id = ++this.seq;
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const ok = this._writeFrame(0x01, JSON.stringify({ id, method, params }));
      if (!ok) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error('CDP write failed'));
      }
    });
  }

  _handleClosed() {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('CDP closed'));
    }
    this.pending.clear();
    if (this.socket && !this.socket.destroyed) {
      try { this.socket.destroy(); } catch {}
    }
    this.socket = null;
    this.onClose?.();
  }

  close() {
    if (this.socket && !this.socket.destroyed) {
      try { this.socket.end(); } catch {}
      try { this.socket.destroy(); } catch {}
    }
    this._handleClosed();
  }
}

// Read-only observer injected into NetEase 3.x CEF page (orpheus://orpheus/pub/app.html).
// Uses NetEase's own React/Redux store + RxJS audioPlayerPlayProgress$ observables
// (discovered dynamically by export name — zero hardcoded module IDs, zero memory reading, zero DLL injection).
const OBSERVER_SCRIPT = `(() => {
  try {
    if (typeof window.__gdBridgeCleanup === 'function') {
      try { window.__gdBridgeCleanup(); } catch {}
    }

    const cleanups = [];
    const emit = (obj) => {
      try {
        if (typeof window.__gdEmit === 'function') {
          window.__gdEmit(JSON.stringify(obj));
        }
      } catch {}
    };

    // 1. Discover Redux store from #root React Fiber
    function findStore() {
      const root = document.getElementById('root');
      if (!root) return null;
      const rk = Object.keys(root).find((k) => k.startsWith('__reactContainer') || k.startsWith('__reactFiber'));
      if (!rk || !root[rk]) return null;
      const queue = [root[rk]];
      let steps = 0;
      while (queue.length && steps < 260) {
        const cur = queue.shift();
        steps++;
        if (!cur) continue;
        if (cur.memoizedProps && cur.memoizedProps.store && typeof cur.memoizedProps.store.getState === 'function') {
          return cur.memoizedProps.store;
        }
        if (cur.memoizedProps && cur.memoizedProps.value && cur.memoizedProps.value.store && typeof cur.memoizedProps.value.store.getState === 'function') {
          return cur.memoizedProps.value.store;
        }
        if (cur.child) queue.push(cur.child);
        if (cur.sibling) queue.push(cur.sibling);
      }
      return null;
    }

    // 2. Discover NetEase RxJS audioPlayer exports dynamically by name
    function findAudioExports() {
      if (!Array.isArray(window.webpackJsonp)) return null;
      let wpRequire = null;
      try {
        const tag = '__gd_br_' + Date.now() + '_' + Math.floor(Math.random() * 1e5);
        window.webpackJsonp.push([[tag], { [tag]: function(_m, _e, r) { wpRequire = r; } }, [[tag]]]);
      } catch {}
      if (!wpRequire || !wpRequire.c) return null;
      for (const m of Object.values(wpRequire.c)) {
        let ex;
        try { ex = m && m.exports; } catch { continue; }
        if (!ex || typeof ex !== 'object') continue;
        try {
          if ('audioPlayerPlayProgress$' in ex && 'audioPlayerPlayState$' in ex) {
            return ex;
          }
        } catch {}
      }
      return null;
    }

    function parseSliderTimeMs() {
      try {
        const el = document.querySelector('.slider-default') || document.querySelector('[aria-label="播放进度调节"]');
        const txt = (el && el.textContent) || '';
        const m = txt.match(/(\\d{1,2}):(\\d{2})\\s*\\/\\s*(\\d{1,2}):(\\d{2})/);
        if (m) {
          return {
            posMs: (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) * 1000,
            durMs: (parseInt(m[3], 10) * 60 + parseInt(m[4], 10)) * 1000,
          };
        }
      } catch {}
      return null;
    }

    const store = findStore();
    const audioEx = findAudioExports();

    const state = {
      songId: '',
      title: '',
      artist: '',
      album: '',
      coverUrl: '',
      durationMs: 0,
      positionMs: 0,
      status: 'Paused',
      buffering: false,
      lyricOffsetMs: 0,
      inlineLyrics: null,
    };

    let lastEmitAt = 0;
    let lastProgressTickAt = 0;
    let lastTrackKey = '';
    let lastStatus = '';
    let lastBuffering = false;
    let lastEmittedPosMs = -1;

    function readReduxTrack() {
      if (!store) return;
      let st;
      try { st = store.getState(); } catch { return; }
      const p = st && st.playing;
      if (!p) return;

      const curTrack = p.curTrack || (p.curPlaying && p.curPlaying.track) || null;
      const songId = String(p.resourceTrackId || (curTrack && curTrack.id) || (p.curPlaying && p.curPlaying.id) || '').trim();
      const title = String(p.resourceName || (curTrack && curTrack.name) || '').trim();
      const artistsArr = Array.isArray(p.resourceArtists) && p.resourceArtists.length
        ? p.resourceArtists
        : (curTrack && Array.isArray(curTrack.artists) ? curTrack.artists : []);
      const artist = artistsArr.map((a) => (a && a.name ? String(a.name).trim() : '')).filter(Boolean).join(' / ');
      const album = String((curTrack && curTrack.album && curTrack.album.name) || '').trim();
      const coverUrl = String(p.resourceCoverUrl || (curTrack && curTrack.album && curTrack.album.picUrl) || '').trim();
      const durMs = Math.round(
        Number(curTrack && curTrack.duration) ||
        (Number(p.resourceDuration) > 0 ? Number(p.resourceDuration) * 1000 : 0)
      );

      const trackChanged = songId !== state.songId || title !== state.title;
      state.songId = songId;
      state.title = title;
      state.artist = artist;
      state.album = album;
      state.coverUrl = coverUrl;
      if (durMs > 0) state.durationMs = durMs;

      // NetEase Redux playingState enum: 0=Stop, 1=Pause, 2=Playing, -1=End
      if (typeof p.playingState === 'number') {
        state.status = p.playingState === 2 ? 'Playing' : 'Paused';
        if (state.status !== 'Playing') state.buffering = false;
      }

      if (trackChanged) {
        // Seed initial position cleanly from restoreResource / DOM slider on initial load
        if (p.restoreResource && String(p.restoreResource.id || p.restoreResource.trackId || '') === songId && Number.isFinite(Number(p.restoreResource.current))) {
          state.positionMs = Math.max(0, Math.round(Number(p.restoreResource.current) * 1000));
        } else {
          const sl = parseSliderTimeMs();
          state.positionMs = sl ? sl.posMs : 0;
        }
        state.buffering = false;
        lastProgressTickAt = 0;
      }

      const lyr = st['async:lyric'];
      if (lyr && typeof lyr.offset === 'number' && Number.isFinite(lyr.offset)) {
        state.lyricOffsetMs = Math.round(lyr.offset);
      }
    }

    function pushState(force = false) {
      const now = Date.now();
      const trackKey = state.songId + '|' + state.title + '|' + state.artist;
      const changed =
        force ||
        trackKey !== lastTrackKey ||
        state.status !== lastStatus ||
        state.buffering !== lastBuffering ||
        Math.abs(state.positionMs - lastEmittedPosMs) >= 420;

      if (!changed && now - lastEmitAt < 180) return;

      lastEmitAt = now;
      lastTrackKey = trackKey;
      lastStatus = state.status;
      lastBuffering = state.buffering;
      lastEmittedPosMs = state.positionMs;

      emit({
        hasSession: Boolean(state.title),
        source: 'netease-cdp',
        appId: 'cloudmusic.exe',
        isNetEase: true,
        songId: state.songId,
        title: state.title,
        artist: state.artist,
        album: state.album,
        coverUrl: state.coverUrl,
        status: state.status,
        buffering: state.buffering,
        positionMs: state.positionMs,
        durationMs: state.durationMs,
        lyricOffsetMs: state.lyricOffsetMs,
        sampledAtMs: now,
      });
    }

    readReduxTrack();
    if (state.positionMs === 0) {
      const sl = parseSliderTimeMs();
      if (sl) {
        state.positionMs = sl.posMs;
        if (!state.durationMs && sl.durMs > 0) state.durationMs = sl.durMs;
      }
    }

    if (store && typeof store.subscribe === 'function') {
      const unsub = store.subscribe(() => {
        const prevKey = state.songId + '|' + state.title + '|' + state.status;
        readReduxTrack();
        const nextKey = state.songId + '|' + state.title + '|' + state.status;
        if (nextKey !== prevKey) pushState(true);
      });
      if (typeof unsub === 'function') cleanups.push(unsub);
    }

    if (audioEx) {
      // Exact native C++ audio decoder progress stream (seconds, ~100-250ms ticks)
      if (audioEx.audioPlayerPlayProgress$ && typeof audioEx.audioPlayerPlayProgress$.subscribe === 'function') {
        const sub = audioEx.audioPlayerPlayProgress$.subscribe((ev) => {
          let sec = NaN;
          if (typeof ev === 'number') sec = ev;
          else if (Array.isArray(ev)) {
            if (typeof ev[1] === 'number') sec = ev[1];
            else if (typeof ev[2] === 'number') sec = ev[2];
          }
          if (!Number.isFinite(sec) || sec < 0) return;
          const ms = Math.round(sec * 1000);
          const jumped = Math.abs(ms - state.positionMs) > 450;
          state.positionMs = ms;
          state.buffering = false;
          lastProgressTickAt = Date.now();
          if (state.status !== 'Playing') {
            readReduxTrack();
            state.status = 'Playing';
          }
          pushState(jumped);
        });
        cleanups.push(() => { try { sub.unsubscribe(); } catch {} });
      }

      // Exact play/pause/end state transitions
      if (audioEx.audioPlayerLiteralPlayState$ && typeof audioEx.audioPlayerLiteralPlayState$.subscribe === 'function') {
        const sub = audioEx.audioPlayerLiteralPlayState$.subscribe((lit) => {
          readReduxTrack();
          if (lit === 'PLAY_PLAYING') {
            state.status = 'Playing';
            lastProgressTickAt = Date.now();
          } else if (lit === 'PLAY_PAUSE' || lit === 'PLAY_END' || lit === 'PLAY_ERROR' || lit === 'PLAY_NULL') {
            state.status = 'Paused';
            state.buffering = false;
          }
          pushState(true);
        });
        cleanups.push(() => { try { sub.unsubscribe(); } catch {} });
      }

      // Exact seek jumps (even while paused or minimized!)
      if (audioEx.audioPlayerSeekSeconds$ && typeof audioEx.audioPlayerSeekSeconds$.subscribe === 'function') {
        const sub = audioEx.audioPlayerSeekSeconds$.subscribe((sec) => {
          if (typeof sec === 'number' && Number.isFinite(sec) && sec >= 0) {
            state.positionMs = Math.round(sec * 1000);
            state.buffering = false;
            lastProgressTickAt = Date.now();
            pushState(true);
          }
        });
        cleanups.push(() => { try { sub.unsubscribe(); } catch {} });
      }

      // Track loaded
      if (audioEx.audioPlayerLoad$ && typeof audioEx.audioPlayerLoad$.subscribe === 'function') {
        const sub = audioEx.audioPlayerLoad$.subscribe(() => {
          readReduxTrack();
          pushState(true);
        });
        cleanups.push(() => { try { sub.unsubscribe(); } catch {} });
      }
    }

    // Stall / network-buffering watchdog:
    // If NetEase reports Playing but its native decoder stops ticking audioPlayerPlayProgress$ for > 750ms,
    // immediately mark buffering=true so lyrics freeze cleanly until audio actually resumes!
    const stallTimer = setInterval(() => {
      if (state.status === 'Playing') {
        const now = Date.now();
        if (lastProgressTickAt > 0 && now - lastProgressTickAt > 750) {
          if (!state.buffering) {
            state.buffering = true;
            pushState(true);
          }
        } else if (lastProgressTickAt === 0) {
          // If Playing was already active before we connected and no tick arrived yet, read slider fallback
          const sl = parseSliderTimeMs();
          if (sl && Math.abs(sl.posMs - state.positionMs) >= 1000) {
            state.positionMs = sl.posMs;
            pushState(true);
          }
        }
      }
    }, 320);
    cleanups.push(() => clearInterval(stallTimer));

    // Expose safe playback controls strictly scoped to NetEase's bottom player bar
    // (NEVER match generic [title="播放"] on Home/Playlist song cards, which would switch songs instead of pausing!)
    window.__gdControl = (action) => {
      try {
        const selectors = action === 'next'
          ? [
              '#page_pc_mini_bar button[data-log*="btn_pc_next"]',
              'footer button[data-log*="btn_pc_next"]',
              'button[data-log*="btn_pc_next"]',
              '#page_pc_mini_bar button[title^="下一首"]',
              'footer button[title^="下一首"]',
            ]
          : action === 'prev'
            ? [
                '#page_pc_mini_bar button[data-log*="btn_pc_previous"]',
                'footer button[data-log*="btn_pc_previous"]',
                'button[data-log*="btn_pc_previous"]',
                '#page_pc_mini_bar button[title^="上一首"]',
                'footer button[title^="上一首"]',
              ]
            : [
                '#page_pc_mini_bar button[data-log*="btn_pc_minibar_play"]',
                'footer button[data-log*="btn_pc_minibar_play"]',
                'button[data-log*="btn_pc_minibar_play"]',
                '#page_pc_mini_bar button[title^="播放"], #page_pc_mini_bar button[title^="暂停"]',
              ];
        for (const sel of selectors) {
          const btn = document.querySelector(sel);
          if (btn) {
            btn.click();
            return true;
          }
        }
      } catch {}
      return false;
    };

    window.__gdBridgeCleanup = () => {
      for (const fn of cleanups) { try { fn(); } catch {} }
      delete window.__gdBridgeCleanup;
    };

    pushState(true);
    return { ok: true, hasStore: Boolean(store), hasAudioEx: Boolean(audioEx), songId: state.songId };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
})()`;

/**
 * Locate NetEase Cloud Music executable (read-only).
 */
function findNetEaseExePath(electronShell) {
  // 1. Check running cloudmusic.exe first
  try {
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process -Filter \"Name='cloudmusic.exe'\" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty ExecutablePath)"],
      { windowsHide: true, encoding: 'utf8', timeout: 2200 }
    ).trim();
    if (out && fs.existsSync(out)) return out;
  } catch {}

  // 2. Check common installation locations
  const candidates = [
    'C:\\Program Files\\NetEase\\CloudMusic\\cloudmusic.exe',
    'C:\\Program Files (x86)\\NetEase\\CloudMusic\\cloudmusic.exe',
    'D:\\CloudMusic\\cloudmusic.exe',
    'D:\\Program Files\\NetEase\\CloudMusic\\cloudmusic.exe',
    'D:\\Program Files (x86)\\NetEase\\CloudMusic\\cloudmusic.exe',
    'E:\\CloudMusic\\cloudmusic.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'NetEase', 'CloudMusic', 'cloudmusic.exe'),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }

  // 3. Check Desktop & Start Menu shortcuts
  if (electronShell) {
    for (const lnk of findNetEaseShortcutPaths(electronShell)) {
      try {
        const info = electronShell.readShortcutLink(lnk);
        if (info?.target && fs.existsSync(info.target)) return info.target;
      } catch {}
    }
  }
  return '';
}

function findNetEaseShortcutPaths(electronShell) {
  if (!electronShell) return [];
  const dirs = [
    path.join(process.env.USERPROFILE || '', 'Desktop'),
    path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop'),
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', '网易云音乐'),
    path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs', '网易云音乐'),
  ];
  const hits = [];
  const seen = new Set();
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent.isFile() || path.extname(ent.name).toLowerCase() !== '.lnk') continue;
      const full = path.join(dir, ent.name);
      const low = full.toLowerCase();
      if (seen.has(low)) continue;
      try {
        const link = electronShell.readShortcutLink(full);
        if (link && link.target && path.basename(link.target).toLowerCase() === 'cloudmusic.exe') {
          seen.add(low);
          hits.push(full);
        }
      } catch {}
    }
  }
  return hits;
}

function isNetEaseItem(itemPath, electronShell) {
  if (!itemPath || typeof itemPath !== 'string') return { isNetEase: false, exePath: '' };
  const ext = path.extname(itemPath).toLowerCase();
  if (ext === '.exe' && path.basename(itemPath).toLowerCase() === 'cloudmusic.exe' && fs.existsSync(itemPath)) {
    return { isNetEase: true, exePath: itemPath };
  }
  if (ext === '.lnk' && electronShell && fs.existsSync(itemPath)) {
    try {
      const link = electronShell.readShortcutLink(itemPath);
      if (link && link.target && path.basename(link.target).toLowerCase() === 'cloudmusic.exe' && fs.existsSync(link.target)) {
        return { isNetEase: true, exePath: link.target, args: link.args || '' };
      }
    } catch {}
  }
  return { isNetEase: false, exePath: '' };
}

function patchNetEaseShortcuts(electronShell, enable = true, port = BRIDGE_PORT) {
  const shortcuts = findNetEaseShortcutPaths(electronShell);
  let updated = 0;
  const flag = `--remote-debugging-port=${port}`;
  for (const lnk of shortcuts) {
    try {
      const info = electronShell.readShortcutLink(lnk);
      if (!info || !info.target) continue;
      let args = String(info.args || '').trim();
      const cleaned = args.replace(/--remote-debugging-port=\d+/gi, '').replace(/\s+/g, ' ').trim();
      const nextArgs = enable ? (cleaned ? `${cleaned} ${flag}` : flag) : cleaned;
      if (nextArgs !== args) {
        const ok = electronShell.writeShortcutLink(lnk, 'update', {
          target: info.target,
          args: nextArgs,
          cwd: info.cwd || path.dirname(info.target),
          description: info.description || '',
          icon: info.icon || info.target,
          iconIndex: info.iconIndex || 0,
        });
        if (ok) updated++;
      }
    } catch {}
  }
  return { total: shortcuts.length, updated };
}

function launchNetEaseWithBridge(exePath, extraArgs = '', port = BRIDGE_PORT) {
  if (!exePath || !fs.existsSync(exePath)) return false;
  const cleaned = String(extraArgs || '').replace(/--remote-debugging-port=\d+/gi, '').trim();
  const argv = cleaned ? cleaned.split(/\s+/).filter(Boolean) : [];
  argv.push(`--remote-debugging-port=${port}`);
  const child = spawn(exePath, argv, {
    cwd: path.dirname(exePath),
    detached: true,
    windowsHide: false,
    stdio: 'ignore',
  });
  child.unref();
  return true;
}

/**
 * Local NetEase Cloud Music CEF DevTools WebSocket Bridge (Plan B).
 * Connects solely to 127.0.0.1:19222 (or 9222), subscribes to NetEase's own
 * Redux store & RxJS audioPlayerPlayProgress$ observables for 0ms exact sync.
 */
class NeteaseBridge {
  constructor({ onState, onStatusChange }) {
    this.onState = onState;
    this.onStatusChange = onStatusChange;
    this.enabled = false;
    this.connected = false;
    this.connectedPort = null;
    this.client = null;
    this.probeTimer = null;
    this.probing = false;
    this.latestFrame = null;
  }

  isConnected() {
    return this.connected;
  }

  getStatus() {
    return {
      enabled: this.enabled,
      connected: this.connected,
      port: this.connectedPort,
    };
  }

  start() {
    if (this.enabled) return;
    this.enabled = true;
    this._scheduleProbe(150);
  }

  stop() {
    this.enabled = false;
    clearTimeout(this.probeTimer);
    this.probeTimer = null;
    this._disconnect();
  }

  triggerImmediateProbe() {
    if (!this.enabled || this.connected) return;
    this._scheduleProbe(120);
  }

  _scheduleProbe(delayMs) {
    clearTimeout(this.probeTimer);
    if (!this.enabled || this.connected) return;
    this.probeTimer = setTimeout(() => this._probeOnce(), delayMs);
  }

  async _probeOnce() {
    if (!this.enabled || this.connected || this.probing) return;
    this.probing = true;
    try {
      for (const port of PROBE_PORTS) {
        if (!this.enabled) return;
        const targets = await httpGetJsonLocal(port, '/json', 700);
        if (!Array.isArray(targets) || !targets.length) continue;
        // Identify NetEase CEF main page specifically (never attach to random Chrome tabs!)
        const page = targets.find((t) =>
          t && t.type === 'page' && t.webSocketDebuggerUrl &&
          typeof t.url === 'string' && t.url.toLowerCase().startsWith('orpheus://')
        );
        if (!page) continue;

        const ok = await this._attach(page.webSocketDebuggerUrl, port);
        if (ok) return;
      }
    } catch {} finally {
      this.probing = false;
      if (this.enabled && !this.connected) {
        this._scheduleProbe(3200);
      }
    }
  }

  async _attach(wsUrl, port) {
    this._disconnect();
    const client = new CdpClient(wsUrl, {
      onEvent: (method, params) => {
        if (method === 'Runtime.bindingCalled' && params.name === '__gdEmit') {
          try {
            const parsed = JSON.parse(params.payload);
            this.latestFrame = parsed;
            this.onState?.(parsed);
          } catch {}
        }
      },
      onClose: () => {
        if (this.client === client) {
          this.client = null;
          const wasConn = this.connected;
          this.connected = false;
          this.connectedPort = null;
          this.latestFrame = null;
          if (wasConn) this.onStatusChange?.(this.getStatus());
          if (this.enabled) this._scheduleProbe(2000);
        }
      },
    });
    this.client = client;

    try {
      await client.connect(2200);
      await client.send('Runtime.enable');
      await client.send('Runtime.addBinding', { name: '__gdEmit' });
      const evalRes = await client.send('Runtime.evaluate', {
        expression: OBSERVER_SCRIPT,
        returnByValue: true,
      });
      const val = evalRes?.result?.value;
      if (!val || !val.ok) {
        // Page might still be on start.html before redirecting to app.html; retry shortly
        client.close();
        return false;
      }
      if (!val.hasStore && !val.hasAudioEx) {
        // Still booting start.html -> reconnect after app.html mounts
        client.close();
        return false;
      }
      this.connected = true;
      this.connectedPort = port;
      this.onStatusChange?.(this.getStatus());
      return true;
    } catch {
      client.close();
      return false;
    }
  }

  _disconnect() {
    const c = this.client;
    this.client = null;
    const wasConn = this.connected;
    this.connected = false;
    this.connectedPort = null;
    this.latestFrame = null;
    if (c) {
      try {
        c.send('Runtime.evaluate', {
          expression: 'window.__gdBridgeCleanup && window.__gdBridgeCleanup()',
        }, 500).catch(() => {});
      } catch {}
      c.close();
    }
    if (wasConn) this.onStatusChange?.(this.getStatus());
  }

  async control(action) {
    if (!this.connected || !this.client) return false;
    try {
      const safe = action === 'next' ? 'next' : action === 'prev' ? 'prev' : 'toggle';
      const r = await this.client.send('Runtime.evaluate', {
        expression: `Boolean(window.__gdControl && window.__gdControl('${safe}'))`,
        returnByValue: true,
      }, 900);
      return Boolean(r?.result?.value);
    } catch {
      return false;
    }
  }

  async restartNetEaseWithBridge(electronShell, { patchShortcuts = true } = {}) {
    const exePath = findNetEaseExePath(electronShell);
    if (!exePath) {
      return { ok: false, error: '未检测到网易云音乐安装路径，请先打开网易云音乐后重试' };
    }

    let shortcutRes = { total: 0, updated: 0 };
    if (patchShortcuts && electronShell) {
      shortcutRes = patchNetEaseShortcuts(electronShell, true, BRIDGE_PORT);
    }

    // Close existing cloudmusic processes gracefully then force-close remaining sub-processes
    try {
      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-Command', "Get-Process cloudmusic -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue"],
        { windowsHide: true, timeout: 4000 }
      );
    } catch {}

    await new Promise((r) => setTimeout(r, 900));
    launchNetEaseWithBridge(exePath, '', BRIDGE_PORT);

    // Wait up to 9 seconds for NetEase app.html to mount and bridge to connect
    this.enabled = true;
    for (let i = 0; i < 18; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (this.connected) break;
      await this._probeOnce();
      if (this.connected) break;
    }

    return {
      ok: true,
      connected: this.connected,
      port: this.connectedPort || BRIDGE_PORT,
      exePath,
      patchedShortcuts: shortcutRes.updated,
      totalShortcuts: shortcutRes.total,
    };
  }
}

module.exports = {
  NeteaseBridge,
  BRIDGE_PORT,
  findNetEaseExePath,
  isNetEaseItem,
  patchNetEaseShortcuts,
  launchNetEaseWithBridge,
};
