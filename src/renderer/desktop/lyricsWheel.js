// Counter-Clockwise Semicircle Frosted-Glass Lyrics Turntable Widget
// Right: Circular song disc (album art / colorless frosted glass / grayscale cover)
// Left : Lyrics orbiting counter-clockwise along a left semicircle arc (top -> 9 o'clock -> bottom)
//        with frosted transparent glass typography and customizable font color.
const LyricsWheel = (() => {
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  const WIDGET_W = 560;
  const WIDGET_H = 310;
  const DISC_CX = 472;
  const DISC_CY = 152;
  const ORBIT_R = 118;
  const STEP_DEG = 26.5;
  const LINE_WIDTH = 312;

  function create({ container, onUpdateConfig, onControlMedia, onOpenMenu, onDragState }) {
    const orbitEl = container.querySelector('#lyrics-wheel-orbit');
    const discWrap = container.querySelector('#lyrics-disc-wrap');
    const discImg = container.querySelector('#lyrics-disc-img');
    const titleEl = container.querySelector('#lyrics-song-title');
    const artistEl = container.querySelector('#lyrics-song-artist');
    const prevBtn = container.querySelector('#lyrics-btn-prev');
    const toggleBtn = container.querySelector('#lyrics-btn-toggle');
    const nextBtn = container.querySelector('#lyrics-btn-next');

    let cfg = {
      enabled: true,
      coverMode: 'album', // 'album' | 'colorless' | 'grayscale'
      fontColor: '#F4F9FF',
      position: null,
      offsetMs: 0,
    };

    let media = {
      hasSession: false,
      isNetEase: false,
      title: '',
      artist: '',
      status: 'Closed',
      positionMs: 0,
      durationMs: 0,
      sampledAtMs: Date.now(),
      coverUrl: null,
      lyrics: [],
      lyricsStatus: 'idle',
    };

    let smoothIdx = 0;
    let targetIdx = 0;
    let lastRenderedTrack = '';
    let requestedCover = null;
    let decodedCover = null;
    let lineNodes = new Map(); // lineIdx -> DOM element
    let rafId = 0;
    let lastNow = 0;
    let dragging = false;
    let occluded = false;

    function place() {
      container.style.width = WIDGET_W + 'px';
      container.style.height = WIDGET_H + 'px';

      const maxX = Math.max(12, window.innerWidth - WIDGET_W - 12);
      const maxY = Math.max(12, window.innerHeight - WIDGET_H - 12);

      // Default: center-upper open corridor between left & right Category Boxes and above Audio Wave
      let x = Math.round((window.innerWidth - WIDGET_W) / 2);
      let y = Math.round(clamp(window.innerHeight * 0.24, 34, Math.max(34, window.innerHeight - WIDGET_H - 220)));

      const saved = cfg.position;
      if (saved && Number.isFinite(saved.u) && Number.isFinite(saved.v)) {
        x = Math.round(clamp(saved.u * (window.innerWidth - WIDGET_W), 12, maxX));
        y = Math.round(clamp(saved.v * (window.innerHeight - WIDGET_H), 12, maxY));
      } else {
        x = clamp(x, 12, maxX);
        y = clamp(y, 12, maxY);
      }

      container.style.left = x + 'px';
      container.style.top = y + 'px';
    }

    function applyConfig(fullCfg) {
      if (!fullCfg) return;
      const lw = fullCfg.lyricsWheel || {};
      cfg = {
        enabled: lw.enabled !== false,
        karaoke: !!fullCfg.karaoke,
        coverMode: lw.coverMode || 'album',
        fontColor: lw.fontColor || '#F4F9FF',
        position: lw.position || null,
        offsetMs: Number(lw.offsetMs) || 0,
      };

      container.classList.toggle('hidden', !cfg.enabled);
      container.style.setProperty('--lyric-color', cfg.fontColor);
      syncDiscVisuals();

      if (cfg.enabled) {
        place();
        renderOrbitFrame(0);
        ensureRunning();
      } else {
        stopLoop();
      }
    }

    const rotor=discWrap.querySelector('.lw-disc-rotor');
    let lastSpin=null,spinFrame=0,retireTimer;
    function spin(playing) {
      if(lastSpin===playing)return;
      lastSpin=playing;
      cancelAnimationFrame(spinFrame);
      const vinyl=rotor.getAnimations().find(a=>a.animationName==='lwVinylSpin');
      if(!vinyl)return;
      if(playing || occluded || matchMedia('(prefers-reduced-motion: reduce)').matches) {
        vinyl.playbackRate=1;
        rotor.style.animationPlayState=playing?'running':'paused';
        return;
      }
      rotor.style.animationPlayState='running';
      const begin=performance.now();
      function coast(t){
        const fraction=clamp((t-begin)/970,0,1);
        if(fraction>=1 || occluded){
          rotor.style.animationPlayState='paused';
          vinyl.playbackRate=1;
          return;
        }
        vinyl.playbackRate=(1-fraction)**2;
        spinFrame=requestAnimationFrame(coast);
      }
      spinFrame=requestAnimationFrame(coast);
    }
    function retireCover(){
      const old=rotor.querySelector('.retiring');
      if(!old)return;
      clearTimeout(retireTimer);
      const fade=old.animate([{opacity:1},{opacity:0}],{duration:matchMedia('(prefers-reduced-motion: reduce)').matches?1:560,fill:'forwards'});
      fade.finished.catch(()=>{}).finally(()=>old.remove());
    }
    function syncDiscVisuals() {
      const url = media.hasSession ? media.coverUrl : null;
      if (url !== requestedCover) {
        requestedCover = url;
        decodedCover = null;
        if(discImg.hasAttribute('src')&&!discImg.classList.contains('hidden')){
          rotor.querySelector('.retiring')?.remove();
          const old=discImg.cloneNode(false);
          old.removeAttribute('id');
          old.classList.add('retiring');
          discImg.after(old);
          clearTimeout(retireTimer);
          retireTimer=setTimeout(retireCover,1300);
        }
        discImg.removeAttribute('src');
        if(!url)Liquid.artwork(null);
        if (url) {
          // Decode outside the DOM so a failed cover never becomes a file icon.
          // A late response for the previous song cannot replace the current disc.
          const image = new Image();
          image.crossOrigin='anonymous';
          image.onload = () => {
            if (url !== requestedCover || !image.naturalWidth) return;
            decodedCover = url;
            Liquid.artwork(image);
            syncDiscVisuals();
            retireCover();
          };
          image.onerror=()=>{
            if(url!==requestedCover)return;
            if(image.hasAttribute('crossorigin')){
              image.removeAttribute('crossorigin'); image.src=url;
            }else{Liquid.artwork(null);retireCover();}
          };
          image.src = url;
        }
      }
      const hasCover = Boolean(decodedCover && decodedCover === url);
      const mode = cfg.coverMode || 'album';
      const showImg = hasCover && (mode === 'album' || mode === 'grayscale');

      discWrap.classList.toggle('mode-colorless', !showImg || mode === 'colorless');
      discWrap.classList.toggle('mode-grayscale', showImg && mode === 'grayscale');
      const spinning=Boolean(media.hasSession && media.status === 'Playing' && !media.buffering && cfg.enabled);
      discWrap.classList.toggle('is-playing',spinning);
      spin(spinning);

      if (showImg) {
        if (discImg.getAttribute('src') !== media.coverUrl) {
          discImg.src = media.coverUrl;
        }
        discImg.classList.remove('hidden');
      } else {
        discImg.classList.add('hidden');
      }

      if (toggleBtn) {
        const playing = media.hasSession && media.status === 'Playing';
        toggleBtn.innerHTML = playing
          ? '<svg viewBox="0 0 20 20" fill="currentColor"><rect x="5.3" y="4.2" width="3.3" height="11.6" rx="1.1"/><rect x="11.4" y="4.2" width="3.3" height="11.6" rx="1.1"/></svg>'
          : '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M6.4 4.5a1 1 0 0 1 1.52-.85l8.1 5.5a1 1 0 0 1 0 1.66l-8.1 5.5A1 1 0 0 1 6.4 15.5v-11Z"/></svg>';
        toggleBtn.title = playing ? '暂停' : '播放';
      }

      if (media.hasSession && media.title) {
        titleEl.textContent = media.title;
        artistEl.textContent = media.artist || (media.isNetEase ? '网易云音乐' : '正在播放');
      } else {
        titleEl.textContent = '音乐歌词转盘';
        artistEl.textContent = '播放网易云音乐自动同步';
      }
    }

    function getActiveDisplayLines() {
      if (!media.hasSession) {
        return [
          { timeMs: 0, text: '打开网易云音乐开始播放', trans: '' },
          { timeMs: 1, text: '半圆逆时针磨砂歌词转盘', trans: '' },
          { timeMs: 2, text: '可在设置更换字体颜色与无色封面', trans: '' },
        ];
      }
      if (media.lyrics && media.lyrics.length > 0) {
        return media.lyrics;
      }
      if (media.lyricsStatus === 'loading') {
        return [
          { timeMs: 0, text: media.title || '正在识别歌曲...', trans: '' },
          { timeMs: 1, text: '正在匹配同步歌词...', trans: '' },
        ];
      }
      return [
        { timeMs: 0, text: media.title || '正在播放', trans: '' },
        { timeMs: 1, text: media.artist ? `${media.artist} · 暂无同步歌词` : '纯音乐或暂无同步歌词', trans: '' },
      ];
    }

    function getLivePositionMs() {
      if (!media.hasSession) return 0;
      let pos = Number(media.positionMs) || 0;
      if (media.status === 'Playing' && !media.buffering) {
        // In NetEase CDP bridge mode, native decoder ticks every ~180ms; keep drift clamp tight (550ms)
        // so network buffering freezes cleanly instead of running ahead.
        const maxDrift = media.preciseSync ? 550 : 3600;
        pos += clamp(Date.now() - (media.sampledAtMs || Date.now()), 0, maxDrift);
      }
      pos += cfg.offsetMs || 0;
      if (media.durationMs > 0) pos = clamp(pos, 0, media.durationMs);
      return Math.max(0, pos);
    }

    function findTargetIndex(lines, posMs) {
      if (!media.hasSession) return 1;
      if (!media.lyrics || media.lyrics.length === 0) return 0;
      let lo = 0;
      let hi = lines.length - 1;
      let ans = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (lines[mid].timeMs <= posMs + 120) {
          ans = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return ans;
    }

    function clearLineNodes() {
      orbitEl.replaceChildren();
      lineNodes.clear();
    }

    function setMediaState(nextState) {
      if (!nextState) return;
      const trackSig = `${nextState.hasSession}|${nextState.title}|${nextState.artist}|${nextState.lyricsStatus}|${nextState.lyrics?.length || 0}`;
      const trackChanged = trackSig !== lastRenderedTrack;
      const beforeMs = getLivePositionMs();
      media = { ...media, ...nextState };

      if (trackChanged) {
        lastRenderedTrack = trackSig;
        clearLineNodes();
        const lines = getActiveDisplayLines();
        const idx = findTargetIndex(lines, getLivePositionMs());
        targetIdx = idx;
        smoothIdx = Math.max(0, idx - 0.65);
      } else if (Math.abs(getLivePositionMs() - beforeMs) > 400) {
        // A seek should show the destination immediately, without rotating
        // through intermediate lines. Normal line changes keep the spring.
        smoothIdx = targetIdx = findTargetIndex(getActiveDisplayLines(), getLivePositionMs());
      }

      syncDiscVisuals();
      if (media.status !== 'Playing') stopLoop();
      if (cfg.enabled) {
        renderOrbitFrame(0);
        ensureRunning();
      }
    }

    function ensureLineNode(idx, line) {
      let el = lineNodes.get(idx);
      if (!el) {
        el = document.createElement('div');
        el.className = 'lw-line';
        for (const [kind, text] of [['main', line.text], ['trans', line.trans]]) {
          if (kind === 'trans' && !text) continue;
          const viewport = document.createElement('div');
          viewport.className = 'lw-line-' + kind;
          const content = document.createElement('span');
          content.textContent = text || '';
          viewport.appendChild(content);
          el.appendChild(viewport);
        }
        orbitEl.appendChild(el);
        lineNodes.set(idx, el);
      }
      return el;
    }

    // One pass per line, with a short hold at each end. Derive the offset
    // from media time so a pause, seek or delayed lyrics response stays in sync.
    function highlight(el,line,posMs,end) {
      const span=el.querySelector('.lw-line-main > span');
      if(!cfg.karaoke){
        if(el.timings){ span.textContent=line.text; el.timings=null; }
        return;
      }
      if(!el.timings){
        const glyphs=typeof Intl.Segmenter==='function'
          ? Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(line.text),part=>part.segment)
          : Array.from(line.text);
        const step=(end-line.timeMs)/Math.max(1,glyphs.length);
        const words=line.words?.length?line.words:glyphs.map((text,j)=>({
          text,start:line.timeMs+j*step,end:line.timeMs+(j+1)*step,
        }));
        const frag=document.createDocumentFragment();
        el.timings=words.map(w=>{
          const node=document.createElement('span');
          node.textContent=w.text;
          node.className='sung';
          frag.append(node);
          return {node,start:w.start,end:w.end,amount:-1};
        });
        span.replaceChildren(frag);
      }
      for(const word of el.timings){
        const amount=Math.round(100*clamp((posMs-word.start)/Math.max(1,word.end-word.start),0,1));
        if(word.amount===amount)continue;
        word.amount=amount;
        word.node.style.setProperty('--sung',amount+'%');
      }
    }
    function scrollCurrentLine(el, lines, i, posMs) {
      const start = lines[i].timeMs;
      let end = lines[i + 1]?.timeMs ?? media.durationMs;
      if (!(end > start)) end = start + 8500;
      highlight(el, lines[i], posMs, end);
      const duration = end - start;
      const hold = Math.min(520, duration * .14);
      const tail = Math.min(480, duration * .16);
      const progress = clamp((posMs - start - hold) / (duration - hold - tail), 0, 1);
      // Measure after the active font and border have taken effect. Each
      // translation has its own travel distance, independent of the main line.
      if (!el.tracks) {
        el.tracks = Array.from(el.children, viewport => ({
          text: viewport.firstElementChild,
          distance: Math.max(0, viewport.firstElementChild.scrollWidth - viewport.clientWidth),
        }));
      }
      for (const track of el.tracks) {
        if (!track.distance) continue;
        const x = track.distance * progress;
        track.text.style.transform = 'translate3d(' + (-x).toFixed(2) + 'px,0,0)';
      }
    }

    function renderOrbitFrame(dtMs) {
      const lines = getActiveDisplayLines();
      if (!lines.length) return false;

      const posMs = getLivePositionMs();
      targetIdx = findTargetIndex(lines, posMs);

      // Smooth damped spring progression along the counter-clockwise semicircle
      const isPlaying = Boolean(media.hasSession && media.status === 'Playing');
      if (!isPlaying) smoothIdx = targetIdx;
      else if (dtMs > 0) {
        const factor = Math.min(1, (dtMs / 16.67) * 0.14);
        const delta = targetIdx - smoothIdx;
        if (Math.abs(delta) > 4) {
          smoothIdx = targetIdx - Math.sign(delta) * 1.4;
        } else if (Math.abs(delta) < 0.002) {
          smoothIdx = targetIdx;
        } else {
          smoothIdx += delta * factor;
        }
      }

      const centerInt = Math.round(smoothIdx);
      const minVis = Math.max(0, centerInt - 3);
      const maxVis = Math.min(lines.length - 1, centerInt + 3);

      // Remove out-of-window line elements cleanly
      for (const [idx, node] of lineNodes.entries()) {
        if (idx < minVis || idx > maxVis) {
          node.remove();
          lineNodes.delete(idx);
        }
      }

      // Position each visible lyric along the LEFT semicircle (COUNTER-CLOCKWISE!):
      // diff = idx - smoothIdx
      //   diff > 0 (upcoming) -> alpha < 0 -> TOP-LEFT (11 o'clock)
      //   diff = 0 (active)   -> alpha = 0 -> DEAD LEFT (9 o'clock, horizontal & crisp!)
      //   diff < 0 (passed)   -> alpha > 0 -> BOTTOM-LEFT (7 o'clock)
      // As song progresses, smoothIdx increases -> diff decreases -> alpha increases (-60° -> 0° -> +60°)
      // moving TOP -> LEFT -> BOTTOM = COUNTER-CLOCKWISE around the right-side album disc!
      for (let i = minVis; i <= maxVis; i++) {
        const el = ensureLineNode(i, lines[i]);
        const diff = i - smoothIdx;
        const absDiff = Math.abs(diff);

        const alphaDeg = clamp(-diff * STEP_DEG, -86, 86);
        const alphaRad = (alphaDeg * Math.PI) / 180;

        // Right edge of lyric text anchors cleanly onto the left semicircle perimeter
        const anchorX = DISC_CX - ORBIT_R * Math.cos(alphaRad);
        const anchorY = DISC_CY + ORBIT_R * Math.sin(alphaRad);
        const tiltDeg = -alphaDeg * 0.68;

        const isCurrent = absDiff < 0.42;
        // Never upscale above 1.0x so the active lyric line renders at 1:1 native DPI without bitmap blur!
        const scale = clamp(1.0 - absDiff * 0.11, 0.74, 1.0);
        const opacity = absDiff >= 2.85 ? 0 : clamp(1 - Math.pow(absDiff / 2.75, 1.45), 0, 1);

        el.classList.toggle('is-active', isCurrent);
        el.style.width = LINE_WIDTH + 'px';
        if (isCurrent && i === targetIdx && media.lyrics?.length) {
          scrollCurrentLine(el, lines, i, posMs);
        } else if (el.tracks) {
          for (const track of el.tracks) track.text.style.transform = '';
          if (el.timings) { el.tracks[0].text.textContent=lines[i].text; el.timings=null; }
          el.tracks = null;
        }
        el.style.opacity = opacity.toFixed(3);
        el.style.filter = 'none';
        const tx = isCurrent && absDiff < 0.02 ? Math.round(anchorX - LINE_WIDTH) : (anchorX - LINE_WIDTH).toFixed(1);
        const ty = isCurrent && absDiff < 0.02 ? Math.round(anchorY - 22) : (anchorY - 22).toFixed(1);
        el.style.transform = isCurrent && absDiff < 0.02
          ? `translate3d(${tx}px, ${ty}px, 0)`
          : `translate3d(${tx}px, ${ty}px, 0) rotate(${tiltDeg.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
      }

      return isPlaying && Date.now() - media.sampledAtMs < 3600;
    }

    function ensureRunning() {
      if (!rafId && cfg.enabled && !occluded && media.hasSession && media.status === 'Playing') {
        lastNow = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    }

    function setOccluded(next) {
      const flag = Boolean(next);
      if (flag === occluded) return;
      occluded = flag;
      container.classList.toggle('is-occluded', occluded);
      if (occluded) {
        stopLoop();
      } else if (cfg.enabled) {
        renderOrbitFrame(0);
        ensureRunning();
      }
    }

    function stopLoop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    function tick(now) {
      rafId = 0;
      if (!cfg.enabled || occluded) return;
      const dt = Math.min(50, Math.max(4, now - lastNow));
      lastNow = now;
      const keepGoing = renderOrbitFrame(dt);
      if (keepGoing) {
        rafId = requestAnimationFrame(tick);
      }
    }

    // Drag to position freely anywhere on desktop
    container.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const pid = e.pointerId;
      const startX = container.offsetLeft;
      const startY = container.offsetTop;
      const maxW = Math.max(1, window.innerWidth - container.offsetWidth);
      const maxH = Math.max(1, window.innerHeight - container.offsetHeight);
      let moved = false;

      const onMove = (p) => {
        const dx = p.clientX - e.clientX;
        const dy = p.clientY - e.clientY;
        if (!moved && Math.hypot(dx, dy) < 5) return;
        if (!moved) {
          moved = true;
          dragging = true;
          container.setPointerCapture(pid);
          container.classList.add('dragging');
          onDragState?.(true);
        }
        container.style.left = Math.round(clamp(startX + dx, 8, maxW - 8)) + 'px';
        container.style.top = Math.round(clamp(startY + dy, 8, maxH - 8)) + 'px';
      };

      const onEnd = (p) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onEnd);
        window.removeEventListener('blur', onEnd);
        if (!moved) return;
        dragging = false;
        container.classList.remove('dragging');
        if (p.type !== 'pointerup') {
          container.style.left = startX + 'px';
          container.style.top = startY + 'px';
        } else {
          const pos = {
            u: container.offsetLeft / maxW,
            v: container.offsetTop / maxH,
          };
          cfg.position = pos;
          onUpdateConfig?.({ lyricsWheel: { position: pos } });
        }
        onDragState?.(false);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
      window.addEventListener('blur', onEnd);
    });

    prevBtn?.addEventListener('click', (e) => { e.stopPropagation(); onControlMedia?.('prev'); });
    toggleBtn?.addEventListener('click', (e) => { e.stopPropagation(); onControlMedia?.('toggle'); });
    nextBtn?.addEventListener('click', (e) => { e.stopPropagation(); onControlMedia?.('next'); });

    container.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onOpenMenu?.(e.clientX, e.clientY, cfg);
    });

    // Demo injection helper for automated visual QA verification
    function injectDemo(opts = {}) {
      const demoCoverSvg = `data:image/svg+xml;utf8,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
          <defs>
            <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="#38bdf8"/>
              <stop offset="52%" stop-color="#6366f1"/>
              <stop offset="100%" stop-color="#f472b6"/>
            </linearGradient>
          </defs>
          <rect width="240" height="240" fill="url(#g)"/>
          <circle cx="120" cy="120" r="78" fill="rgba(255,255,255,0.18)"/>
          <circle cx="120" cy="120" r="46" fill="rgba(255,255,255,0.28)"/>
          <path d="M106 86v56a14 14 0 1 1-10-13.4V78l54-12v64a14 14 0 1 1-10-13.4V80l-34 6Z" fill="#fff" fill-opacity="0.92"/>
        </svg>`
      )}`;
      if (opts.coverMode) cfg.coverMode = opts.coverMode;
      if (opts.fontColor) {
        cfg.fontColor = opts.fontColor;
        container.style.setProperty('--lyric-color', cfg.fontColor);
      }
      setMediaState({
        hasSession: true,
        isNetEase: true,
        title: '晴天',
        artist: '周杰伦 · 网易云音乐',
        status: 'Playing',
        positionMs: 16400,
        durationMs: 269000,
        sampledAtMs: Date.now(),
        coverUrl: demoCoverSvg,
        lyricsStatus: 'ready',
        lyrics: [
          { timeMs: 0, text: '故事的小黄花', trans: '' },
          { timeMs: 6000, text: '从出生那年就飘着', trans: '' },
          { timeMs: 11000, text: '童年的荡秋千', trans: '' },
          { timeMs: 16000, text: '随记忆一直晃到现在', trans: '' },
          { timeMs: 22000, text: 'Re So So Si Do Si La', trans: '' },
          { timeMs: 28000, text: '吹着前奏望着天空', trans: '' },
          { timeMs: 34000, text: '我想起花瓣试着掉落', trans: '' },
        ],
      });
      smoothIdx = 3;
      targetIdx = 3;
      renderOrbitFrame(0);
    }

    return {
      applyConfig,
      setMediaState,
      place,
      setOccluded,
      injectDemo,
      isDragging: () => dragging,
    };
  }

  return { create };
})();
