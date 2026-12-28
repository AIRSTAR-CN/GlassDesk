const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { spawn } = require('child_process');

function shortHash(str) {
  return crypto.createHash('sha1').update(String(str || '')).digest('hex').slice(0, 16);
}

function normalizeText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\s\(\)（）\[\]【】《》'"·•\-_.,!?，。！？]/g, '');
}

function parseLrc(lrcText, transText = '') {
  if (!lrcText || typeof lrcText !== 'string') return [];
  const lineRe = /\[(\d{1,3}):(\d{1,2})(?:\.(\d{1,3}))?\]/g;
  const rows = [];

  for (const rawLine of lrcText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const stamps = [];
    let m;
    lineRe.lastIndex = 0;
    while ((m = lineRe.exec(trimmed)) !== null) {
      const min = parseInt(m[1], 10) || 0;
      const sec = parseInt(m[2], 10) || 0;
      const fracStr = m[3] || '0';
      const ms = fracStr.length === 1 ? parseInt(fracStr, 10) * 100
        : fracStr.length === 2 ? parseInt(fracStr, 10) * 10
        : parseInt(fracStr.slice(0, 3), 10);
      stamps.push(min * 60000 + sec * 1000 + ms);
    }
    if (!stamps.length) continue;
    const text = trimmed.replace(lineRe, '').trim();
    if (!text) continue;
    // Skip pure metadata credits if timestamp is 0 and looks like metadata tag
    if (/^(作词|作曲|编曲|制作人|混音|母带)\s*[:：]/.test(text) && stamps[0] === 0 && rows.length === 0) {
      // Keep credit lines cleanly if user likes seeing them, only skip empty/broken brackets
    }
    for (const timeMs of stamps) {
      rows.push({ timeMs, text, trans: '' });
    }
  }

  rows.sort((a, b) => a.timeMs - b.timeMs);

  // Merge optional translation lyrics by closest timestamp within 450ms
  if (transText && rows.length > 0) {
    const tRows = parseLrc(transText, '');
    for (const r of rows) {
      let best = null;
      let bestDist = 450;
      for (const tr of tRows) {
        const d = Math.abs(tr.timeMs - r.timeMs);
        if (d < bestDist) {
          bestDist = d;
          best = tr;
        }
      }
      if (best && best.text && best.text !== r.text) {
        r.trans = best.text;
      }
    }
  }

  // Deduplicate identical consecutive timestamps
  const deduped = [];
  for (const r of rows) {
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(prev.timeMs - r.timeMs) < 30 && prev.text === r.text) continue;
    deduped.push(r);
  }
  return deduped;
}

function httpsGetJson(urlStr, headers = {}, timeoutMs = 4500) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    try {
      const req = https.get(
        urlStr,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Accept: 'application/json, text/plain, */*',
            ...headers,
          },
          timeout: timeoutMs,
        },
        (res) => {
          if (res.statusCode && res.statusCode >= 400) {
            res.resume();
            return finish(null);
          }
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            try {
              const txt = Buffer.concat(chunks).toString('utf8');
              finish(JSON.parse(txt));
            } catch {
              finish(null);
            }
          });
        }
      );
      req.on('timeout', () => {
        req.destroy();
        finish(null);
      });
      req.on('error', () => finish(null));
    } catch {
      finish(null);
    }
  });
}

// Only accept album images from NetEase's CDN. Some endpoints return
// HTML/error bodies with status 200, which must not poison the cover cache.
function coverFormat(buf) {
  if (!buf || buf.length < 64) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.readUInt32BE(0) === 0x89504e47) return 'png';
  if (buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

function usableCover(file) {
  try {
    if (!file || !fs.existsSync(file) || fs.statSync(file).size > 8388608) return false;
    const fd = fs.openSync(file, 'r');
    try {
      const header = Buffer.alloc(64);
      return fs.readSync(fd, header) === header.length && !!coverFormat(header);
    } finally { fs.closeSync(fd); }
  } catch { return false; }
}

function httpsDownloadToFile(urlStr, outPath, timeoutMs = 4500) {
  return new Promise((resolve) => {
    if (!urlStr || !/^https?:\/\//i.test(urlStr)) return resolve(false);
    let secureUrl;
    try {
      secureUrl = new URL(urlStr);
      if (!/(^|\.)music\.(126|163)\.net$/i.test(secureUrl.hostname)) return resolve(false);
      secureUrl.protocol = 'https:';
      secureUrl.searchParams.set('param', '320y320');
    } catch { return resolve(false); }
    let settled = false;
    const finish = (ok) => {
      if (!settled) {
        settled = true;
        resolve(ok);
      }
    };
    try {
      const req = https.get(
        secureUrl,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            Referer: 'https://music.163.com/',
          },
          timeout: timeoutMs,
        },
        (res) => {
          if (res.statusCode !== 200 || !/^image\//i.test(res.headers['content-type'] || '')) {
            res.resume();
            return finish(false);
          }
          let bytes = 0;
          const chunks = [];
          res.on('error', () => finish(false));
          res.on('data', chunk => {
            bytes += chunk.length;
            if (bytes > 8388608) { res.destroy(); finish(false); }
            else chunks.push(chunk);
          });
          res.on('end', () => {
            if (settled) return;
            try {
              const buf = Buffer.concat(chunks);
              const ext = coverFormat(buf);
              if (!ext) return finish(false);
              const file = outPath + '.' + ext;
              fs.writeFileSync(file, buf);
              return finish(file);
            } catch { finish(false); }
          });
        }
      );
      req.on('timeout', () => {
        req.destroy();
        finish(false);
      });
      req.on('error', () => finish(false));
    } catch {
      finish(false);
    }
  });
}

class MediaService {
  constructor(app, projectRoot, onState, nativeHost = null) {
    this.app = app;
    this.exePath = path.join(projectRoot, 'native', 'MediaSessionV2.exe');
    this.nativeHost = nativeHost && nativeHost.isAvailable() ? nativeHost : null;
    this.coverDir = path.join(app.getPath('userData'), 'media-covers');
    this.lyricsDir = path.join(app.getPath('userData'), 'lyrics-cache');
    fs.mkdirSync(this.coverDir, { recursive: true });
    fs.mkdirSync(this.lyricsDir, { recursive: true });

    this.onState = onState;
    this.child = null;
    this.running = false;
    this.restartTimer = null;
    this.hostUnsub = null;
    this.hostRestartUnsub = null;

    this.currentTrackKey = '';
    this.barSample = null;
    this.lyricReqSeq = 0;
    this.lastCoverAttempt = 0;
    this.latestState = {
      hasSession: false,
      isNetEase: false,
      appId: '',
      title: '',
      artist: '',
      album: '',
      status: 'Closed',
      positionMs: 0,
      durationMs: 0,
      sampledAtMs: Date.now(),
      coverUrl: null,
      lyrics: [],
      lyricsStatus: 'idle', // 'idle' | 'loading' | 'ready' | 'none'
      lyricsSource: '',
    };
  }

  start() {
    if (this.running) return;
    if (this.nativeHost) {
      this.running = true;
      if (!this.hostUnsub) {
        this.hostUnsub = this.nativeHost.on('MS', (line) => {
          if (!this.running || !line.startsWith('MEDIA\t')) return;
          try {
            const raw = JSON.parse(line.slice(6));
            this._handleMediaFrame(raw);
          } catch {}
        });
      }
      if (!this.hostRestartUnsub) {
        this.hostRestartUnsub = this.nativeHost.onRestart(() => {
          if (this.running) this.nativeHost.send('MS', 'start');
        });
      }
      this.nativeHost.send('MS', 'start');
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
      const child = spawn(this.exePath, [String(process.pid), '--cover-dir', this.coverDir], {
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
          if (line.startsWith('MEDIA\t')) {
            try {
              const raw = JSON.parse(line.slice(6));
              if (this.child === child) this._handleMediaFrame(raw);
            } catch {}
          }
        }
      });

      child.on('error', () => {});
      child.on('close', () => {
        if (this.child !== child) return;
        this.child = null;
        this._freezeClock();
        if (this.running) {
          this.restartTimer = setTimeout(() => this._spawn(), 3000);
        }
      });
    } catch {
      this.child = null;
    }
  }

  _freezeClock() {
    const state = this.latestState;
    if (state.status !== 'Playing') return;
    const now = Date.now();
    const elapsed = Math.max(0, Math.min(3600, now - state.sampledAtMs));
    this.latestState = { ...state, status: 'Paused', positionMs: state.positionMs + elapsed, sampledAtMs: now };
    this.onState?.(this.latestState);
  }

  _handleMediaFrame(raw) {
    if (!raw || !raw.hasSession || !raw.title) {
      const changed = this.latestState.hasSession;
      this.lyricReqSeq++;
      this.currentTrackKey = '';
      this.barSample = null;
      this.latestState = {
        hasSession: false,
        isNetEase: false,
        appId: '',
        title: '',
        artist: '',
        album: '',
        status: 'Closed',
        positionMs: 0,
        durationMs: 0,
        sampledAtMs: Date.now(),
        coverUrl: null,
        lyrics: [],
        lyricsStatus: 'idle',
        lyricsSource: '',
      };
      if (changed) this.onState?.(this.latestState);
      return;
    }

    const trackKey = JSON.stringify([raw.appId, raw.title, raw.artist || '', raw.album || '']);
    const isNewTrack = trackKey !== this.currentTrackKey;
    const now = Date.now();

    if (isNewTrack) this.currentTrackKey = trackKey;

    let coverUrl = null;
    if (raw.coverPath && usableCover(raw.coverPath)) {
      coverUrl = `glass-asset://media-cover/${path.basename(raw.coverPath)}`;
    } else if (!isNewTrack && this.latestState.coverUrl) {
      coverUrl = this.latestState.coverUrl;
    }

    // Prefer the system timeline. On title-only NetEase builds, advance the
    // clock between distinct bar samples and freeze it during pauses.
    const previous = this.latestState;
    const duration = Math.max(0, Number(raw.durationMs) || 0);
    const durMs = duration || (isNewTrack ? 0 : previous.durationMs);
    let posMs = Math.max(0, Number(raw.positionMs) || 0);
    const estimated = raw.source === 'window-title' || (!duration && !posMs);
    if (isNewTrack || !estimated) this.barSample = null;
    if (estimated) {
      const elapsed = previous.status === 'Playing'
        ? Math.min(3600, Math.max(0, now - previous.sampledAtMs)) : 0;
      posMs = isNewTrack ? 0 : previous.positionMs + elapsed;
      const ratio = raw.progressRatio;
      // Recheck the final position when the audio meter settles on pause.
      const pausing = raw.status === 'Paused' && previous.status === 'Playing';
      if (raw.isNetEase && Number.isFinite(ratio) && ratio >= 0 && ratio <= 1
          && (pausing || ratio !== this.barSample?.ratio)) {
        const first = !this.barSample;
        this.barSample = { ratio, clockMs: posMs };
        if (durMs > 0) {
          const measured = Math.round(ratio * durMs);
          // Ignore sub-pixel jitter on a moving bar, but always accept
          // paused seeks and a return to the very beginning.
          if (first || raw.status !== 'Playing' || ratio === 0 || Math.abs(measured - posMs) > 400) {
            posMs = measured;
          }
        }
      }
    }
    if (durMs > 0) posMs = Math.min(posMs, durMs);

    this.latestState = {
      ...this.latestState,
      hasSession: true,
      isNetEase: Boolean(raw.isNetEase),
      appId: raw.appId || '',
      title: raw.title,
      artist: raw.artist || '',
      album: raw.album || '',
      status: raw.status || 'Paused',
      positionMs: posMs,
      durationMs: durMs,
      sampledAtMs: now,
      coverUrl,
      lyrics: isNewTrack ? [] : this.latestState.lyrics,
      lyricsStatus: isNewTrack ? 'loading' : this.latestState.lyricsStatus,
      lyricsSource: isNewTrack ? '' : this.latestState.lyricsSource,
    };

    this.onState?.(this.latestState);

    const retryCover = raw.isNetEase && previous.status === 'Paused' && raw.status === 'Playing'
      && !this.latestState.coverUrl && now - this.lastCoverAttempt > 15000;
    if (isNewTrack || retryCover) {
      const title = raw.title, artist = raw.artist || '';
      // Coalesce the two metadata lookups. A lyric cache hit must not
      // short-circuit artwork, and a cover failure must not delay lyrics.
      let lookup;
      const getSong = () => lookup ??= this._findNetEaseTrack(title, artist, this.latestState.durationMs);
      if (isNewTrack) this._resolveLyricsForTrack(trackKey, title, artist, durMs, getSong);
      if (!this.latestState.coverUrl && (raw.isNetEase || lookup)) {
        this.lastCoverAttempt = now;
        this._resolveAlbumArt(trackKey, title, artist, getSong).catch(() => {});
      }
    }
  }

  async _resolveAlbumArt(trackKey, title, artist, getSong) {
    const seq = this.lyricReqSeq;
    const current = () => seq === this.lyricReqSeq && trackKey === this.currentTrackKey && !this.latestState.coverUrl;
    const key = shortHash(`${title.toLowerCase()}|${artist.toLowerCase()}`);
    const base = path.join(this.coverDir, 'ne_' + key);
    let file = ['jpg', 'png', 'webp'].map(ext => base + '.' + ext).find(usableCover);
    if (!file) {
      const song = await getSong();
      if (!song || !current()) return;
      let url = song.album?.picUrl || song.al?.picUrl;
      if (!url) {
        const id = String(song.id);
        if (!/^\d+$/.test(id)) return;
        const details = await httpsGetJson(
          `https://music.163.com/api/song/detail/?id=${id}&ids=[${id}]`,
          { Referer: 'https://music.163.com/' }
        );
        const detail = details?.songs?.find(item => String(item.id) === id);
        url = detail?.album?.picUrl || detail?.al?.picUrl;
      }
      if (!url || !current()) return;
      file = await httpsDownloadToFile(url, base);
    }
    if (!file || !current()) return;
    this.latestState = {
      ...this.latestState,
      coverUrl: `glass-asset://media-cover/${path.basename(file)}?v=${fs.statSync(file).mtimeMs}`,
    };
    this.onState?.(this.latestState);
  }

  // The first bar sample can precede the lyric cache or the metadata
  // response. Apply it as soon as the matching duration becomes known.
  _withTrackDuration(durationMs) {
    const state = this.latestState;
    if (state.durationMs || !(durationMs > 0) || !this.barSample) return { durationMs };
    const { ratio, clockMs } = this.barSample;
    const elapsed = Math.max(0, state.positionMs - clockMs);
    return { durationMs, positionMs: Math.min(durationMs, Math.round(durationMs * ratio) + elapsed) };
  }

  async _resolveLyricsForTrack(trackKey, title, artist, durationMs, getSong) {
    const seq = ++this.lyricReqSeq;
    const cacheKey = shortHash(`${title.toLowerCase()}|${artist.toLowerCase()}`);
    const cachePath = path.join(this.lyricsDir, `${cacheKey}.json`);

    // 1. Fast local disk cache hit
    try {
      if (fs.existsSync(cachePath)) {
        const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        if (seq !== this.lyricReqSeq || trackKey !== this.currentTrackKey) return;
        let coverUrl = this.latestState.coverUrl;
        if (!coverUrl && cached.fallbackCoverFile && usableCover(path.join(this.coverDir, path.basename(cached.fallbackCoverFile)))) {
          coverUrl = `glass-asset://media-cover/${path.basename(cached.fallbackCoverFile)}`;
        }
        this.latestState = {
          ...this.latestState,
          coverUrl,
          ...this._withTrackDuration(this.latestState.durationMs || cached.durationMs || 0),
          lyrics: Array.isArray(cached.lyrics) ? cached.lyrics : [],
          lyricsStatus: cached.lyrics?.length ? 'ready' : 'none',
          lyricsSource: cached.source || 'cache',
        };
        this.onState?.(this.latestState);
        return;
      }
    } catch {}

    // 2. Query NetEase Cloud Music public search + lyric API first!
    let result = await this._fetchFromNetEase(await getSong());

    // 3. Fallback to LRCLIB open lyrics API if NetEase didn't yield synced lines
    if (!result || !result.lyrics || result.lyrics.length === 0) {
      const lrcFallback = await this._fetchFromLrcLib(title, artist, durationMs);
      if (lrcFallback && lrcFallback.lyrics && lrcFallback.lyrics.length > 0) {
        result = lrcFallback;
      }
    }

    if (seq !== this.lyricReqSeq || trackKey !== this.currentTrackKey) return;

    const finalLyrics = result?.lyrics || [];
    const finalSource = result?.source || '';
    const finalDur = this.latestState.durationMs || result?.durationMs || 0;

    // Keep the lyric cache independent of album artwork.
    if (finalLyrics.length > 0) {
      try {
        fs.writeFileSync(
          cachePath,
          JSON.stringify({
            title,
            artist,
            durationMs: finalDur,
            source: finalSource,
            lyrics: finalLyrics,
            savedAt: Date.now(),
          }),
          'utf8'
        );
      } catch {}
    }

    this.latestState = {
      ...this.latestState,
      ...this._withTrackDuration(finalDur),
      lyrics: finalLyrics,
      lyricsStatus: finalLyrics.length > 0 ? 'ready' : 'none',
      lyricsSource: finalSource,
    };
    this.onState?.(this.latestState);
  }

  async _findNetEaseTrack(title, artist, durationMs, titleOnly = false) {
    const query = artist && !titleOnly ? `${title} ${artist}` : title;
    const searchUrl = `https://music.163.com/api/search/get?s=${encodeURIComponent(query)}&type=1&offset=0&limit=6`;
    const searchRes = await httpsGetJson(searchUrl, { Referer: 'https://music.163.com/' });
    const songs = searchRes?.result?.songs || [];
    if (!Array.isArray(songs) || !searchRes) return null;

    const normTitle = normalizeText(title);
    const normArtist = normalizeText(artist);

    let bestSong = songs[0];
    let bestScore = -1e9;
    for (const s of songs) {
      let score = 0;
      const st = normalizeText(s.name);
      if (!st || !normTitle) continue;
      const sa = (s.artists || s.ar || []).map(a => normalizeText(a.name)).join('');
      if (st === normTitle) score += 60;
      else if (st.includes(normTitle) || normTitle.includes(st)) score += 30;
      else continue;
      if (normArtist && sa) {
        const overlap = (s.artists || s.ar || []).some(a => a.name && normArtist.includes(normalizeText(a.name)));
        if (sa.includes(normArtist) || normArtist.includes(sa) || overlap) score += 45;
        else score -= 45;
      }
      if (durationMs > 0 && s.duration > 0) {
        const diffSec = Math.abs(durationMs - s.duration) / 1000;
        if (diffSec < 3) score += 35;
        else if (diffSec < 8) score += 15;
        else score -= Math.min(40, diffSec);
      }
      if (score > bestScore) {
        bestScore = score;
        bestSong = s;
      }
    }

    // Retry with the title alone when a window caption lists multiple artists.
    if (bestScore < 45 && artist && !titleOnly) return this._findNetEaseTrack(title, artist, durationMs, true);
    return bestScore >= 45 && bestSong?.id ? bestSong : null;
  }

  async _fetchFromNetEase(bestSong) {
    if (!bestSong) return null;

    const lyricUrl = `https://music.163.com/api/song/lyric?id=${bestSong.id}&lv=1&tv=1`;
    const lyricRes = await httpsGetJson(lyricUrl, { Referer: 'https://music.163.com/' });
    const rawLrc = lyricRes?.lrc?.lyric || '';
    const transLrc = lyricRes?.tlyric?.lyric || '';
    const lyrics = parseLrc(rawLrc, transLrc);

    return {
      source: 'netease',
      durationMs: Number(bestSong.duration) || 0,
      lyrics,
    };
  }

  async _fetchFromLrcLib(title, artist, durationMs) {
    const params = new URLSearchParams({ track_name: title });
    if (artist) params.set('artist_name', artist);
    if (durationMs > 0) params.set('duration', String(Math.round(durationMs / 1000)));
    const exact = await httpsGetJson(`https://lrclib.net/api/get?${params.toString()}`);
    if (exact && exact.syncedLyrics) {
      const lyrics = parseLrc(exact.syncedLyrics);
      if (lyrics.length > 0) {
        return { source: 'lrclib', durationMs: (exact.duration || 0) * 1000, lyrics };
      }
    }

    const q = artist ? `${title} ${artist}` : title;
    const list = await httpsGetJson(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`);
    if (Array.isArray(list)) {
      const hit = list.find((item) => item && item.syncedLyrics);
      if (hit) {
        const lyrics = parseLrc(hit.syncedLyrics);
        if (lyrics.length > 0) {
          return { source: 'lrclib', durationMs: (hit.duration || 0) * 1000, lyrics };
        }
      }
    }
    return null;
  }

  control(action) {
    if (action !== 'toggle' && action !== 'next' && action !== 'prev' && action !== 'refresh') return;
    if (this.nativeHost) {
      this.nativeHost.send('MS', action);
      return;
    }
    if (!this.child || !this.child.stdin.writable) return;
    this.child.stdin.write(action + '\n');
  }

  getState() {
    return this.latestState;
  }

  resolveCoverFile(fileName) {
    const safe = path.basename(String(fileName || '')).replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safe) return null;
    const full = path.join(this.coverDir, safe);
    return fs.existsSync(full) ? full : null;
  }

  stop() {
    if (!this.running && !this.child) return;
    this.running = false;
    this._freezeClock();
    clearTimeout(this.restartTimer);
    if (this.nativeHost) {
      this.nativeHost.send('MS', 'stop');
      return;
    }
    if (this.child) {
      const proc = this.child;
      this.child = null;
      try { proc.stdin.write('exit\n'); } catch {}
      try { proc.stdin.end(); } catch {}
      try { proc.kill(); } catch {}
    }
  }
}

module.exports = { MediaService, parseLrc };
