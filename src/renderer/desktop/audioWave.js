// Symmetrical fluid soundwave & fine frosted-glass spectrum bars widget.
// Renders on a HiDPI canvas driven by real-time Windows WASAPI Loopback FFT frames.
const AudioWave = (() => {
  const BANDS = 24;
  const STYLE_ORDER = ['hybrid', 'fluid', 'bars', 'aurora'];
  const STYLE_LABELS = {
    hybrid: '流体+细柱',
    fluid: '流体声波',
    bars: '细腻细柱',
    aurora: '极光微粒',
  };

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  function create({ container, onUpdateConfig, onOpenMenu, onDragState }) {
    const canvas = container.querySelector('#audio-wave-canvas');
    const ctx = canvas.getContext('2d');
    const modeBtn = container.querySelector('#wave-style-btn');

    let cfg = {
      enabled: true,
      style: 'hybrid',
      frame: 'frameless',
      sensitivity: 1.15,
      position: null,
    };
    let theme = 'light-frost';
    let dockVisible = true;
    let dockIconSize = 52;

    const targetBands = new Float32Array(BANDS);
    const smoothBands = new Float32Array(BANDS);
    const peakBands = new Float32Array(BANDS);
    let targetVol = 0;
    let targetBass = 0;
    let smoothVol = 0;
    let smoothBass = 0;

    let rafId = 0;
    let lastTs = 0;
    let phase = 0;
    let idleMs = 0;
    let width = 460;
    let height = 124;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let dragging = false;
    let occluded = false;

    function resizeCanvas() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = container.getBoundingClientRect();
      width = Math.max(280, Math.round(rect.width || 460));
      height = Math.max(88, Math.round(rect.height || 124));
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawFrame(0);
    }

    function place() {
      const w = Math.round(clamp(window.innerWidth * 0.34, 380, 560));
      const h = 122;
      container.style.width = w + 'px';
      container.style.height = h + 'px';

      const dockReserve = dockVisible ? Math.max(dockIconSize + 44, 100) : 24;
      const maxX = Math.max(12, window.innerWidth - w - 12);
      const maxY = Math.max(12, window.innerHeight - h - 12);

      let x = Math.round((window.innerWidth - w) / 2);
      let y = Math.round(window.innerHeight - dockReserve - h - 10);

      const saved = cfg.position;
      if (saved && Number.isFinite(saved.u) && Number.isFinite(saved.v)) {
        x = Math.round(clamp(saved.u * (window.innerWidth - w), 12, maxX));
        y = Math.round(clamp(saved.v * (window.innerHeight - h), 12, maxY));
      } else {
        x = clamp(x, 12, maxX);
        y = clamp(y, 12, maxY);
      }

      container.style.left = x + 'px';
      container.style.top = y + 'px';
      resizeCanvas();
    }

    function applyConfig(fullCfg) {
      if (!fullCfg) return;
      theme = fullCfg.theme || 'light-frost';
      dockVisible = fullCfg.dock?.visible !== false;
      dockIconSize = fullCfg.dock?.iconSize || 52;
      cfg = {
        enabled: fullCfg.audioWave?.enabled !== false,
        style: fullCfg.audioWave?.style || 'hybrid',
        frame: fullCfg.audioWave?.frame || 'frameless',
        sensitivity: Number(fullCfg.audioWave?.sensitivity) || 1.15,
        position: fullCfg.audioWave?.position || null,
      };

      container.classList.toggle('hidden', !cfg.enabled);
      container.classList.toggle('with-glass-frame', cfg.frame === 'glass');
      if (modeBtn) modeBtn.textContent = STYLE_LABELS[cfg.style] || '流体+细柱';

      if (cfg.enabled) {
        place();
        ensureRunning();
      } else {
        stopLoop();
      }
    }

    function pushFrame(frame) {
      if (!cfg.enabled || occluded || !frame) return;
      const sens = cfg.sensitivity || 1.15;
      targetVol = clamp((frame.vol || 0) * sens, 0, 1.25);
      targetBass = clamp((frame.bass || 0) * sens, 0, 1.3);
      const arr = frame.bands || [];
      for (let i = 0; i < BANDS; i++) {
        targetBands[i] = clamp((arr[i] || 0) * sens, 0, 1.25);
      }
      idleMs = 0;
      ensureRunning();
    }

    function ensureRunning() {
      if (!rafId && cfg.enabled && !occluded) {
        lastTs = performance.now();
        rafId = requestAnimationFrame(loop);
      }
    }

    function setOccluded(next) {
      const flag = Boolean(next);
      if (flag === occluded) return;
      occluded = flag;
      if (occluded) {
        stopLoop();
      } else if (cfg.enabled) {
        ensureRunning();
      }
    }

    function stopLoop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    function loop(now) {
      rafId = 0;
      if (!cfg.enabled || occluded) return;

      const dt = Math.min(48, Math.max(8, now - lastTs));
      lastTs = now;
      const factor = dt / 16.67;

      // Smooth spring-like attack & silky gravity release
      const volEase = targetVol > smoothVol ? 0.36 : 0.14;
      const bassEase = targetBass > smoothBass ? 0.40 : 0.13;
      smoothVol += (targetVol - smoothVol) * Math.min(1, volEase * factor);
      smoothBass += (targetBass - smoothBass) * Math.min(1, bassEase * factor);

      let maxEnergy = Math.max(smoothVol, smoothBass);
      for (let i = 0; i < BANDS; i++) {
        const tv = targetBands[i];
        const ease = tv > smoothBands[i] ? 0.42 : 0.14;
        smoothBands[i] += (tv - smoothBands[i]) * Math.min(1, ease * factor);
        if (smoothBands[i] < 0.002) smoothBands[i] = 0;
        if (smoothBands[i] > peakBands[i]) {
          peakBands[i] = smoothBands[i];
        } else {
          peakBands[i] = Math.max(smoothBands[i], peakBands[i] - 0.014 * factor);
        }
        if (smoothBands[i] > maxEnergy) maxEnergy = smoothBands[i];
      }

      // Gently decay targets if no new IPC packet arrived recently
      targetVol *= Math.pow(0.92, factor);
      targetBass *= Math.pow(0.91, factor);
      for (let i = 0; i < BANDS; i++) targetBands[i] *= Math.pow(0.92, factor);

      phase += (0.022 + smoothVol * 0.065) * factor;
      drawFrame(maxEnergy);

      if (maxEnergy < 0.005) {
        idleMs += dt;
        // Keep gentle resting silk breathing for 1.8s, then pause RAF to use 0% CPU when silent
        if (idleMs > 1800) {
          drawFrame(0);
          return;
        }
      } else {
        idleMs = 0;
      }

      rafId = requestAnimationFrame(loop);
    }

    function getPalette() {
      if (Liquid.colors()) return Liquid.colors();
      if (theme === 'dark-frost') {
        return {
          barTop: 'rgba(186, 230, 255, 0.92)',
          barMid: 'rgba(240, 248, 255, 0.88)',
          barBot: 'rgba(147, 197, 253, 0.36)',
          peak: 'rgba(224, 242, 255, 0.90)',
          waveFill1: 'rgba(125, 211, 252, 0.24)',
          waveFill2: 'rgba(226, 240, 255, 0.32)',
          waveStroke: 'rgba(235, 248, 255, 0.86)',
          glow: 'rgba(96, 185, 255, 0.36)',
          baseline: 'rgba(226, 240, 255, 0.22)',
        };
      }
      if (theme === 'crystal-frost') {
        return {
          barTop: 'rgba(224, 242, 255, 0.92)',
          barMid: 'rgba(255, 255, 255, 0.90)',
          barBot: 'rgba(186, 218, 255, 0.38)',
          peak: 'rgba(255, 255, 255, 0.92)',
          waveFill1: 'rgba(147, 197, 253, 0.24)',
          waveFill2: 'rgba(240, 247, 255, 0.34)',
          waveStroke: 'rgba(255, 255, 255, 0.86)',
          glow: 'rgba(147, 197, 253, 0.34)',
          baseline: 'rgba(255, 255, 255, 0.24)',
        };
      }
      // Light transparent frosted glass (soft pearl-ice, crisp over both light & dark wallpapers)
      return {
        barTop: 'rgba(248, 252, 255, 0.92)',
        barMid: 'rgba(225, 238, 255, 0.86)',
        barBot: 'rgba(186, 214, 252, 0.36)',
        peak: 'rgba(255, 255, 255, 0.94)',
        waveFill1: 'rgba(186, 218, 255, 0.26)',
        waveFill2: 'rgba(244, 249, 255, 0.36)',
        waveStroke: 'rgba(255, 255, 255, 0.88)',
        glow: 'rgba(180, 216, 255, 0.32)',
        baseline: 'rgba(244, 249, 255, 0.28)',
      };
    }

    function drawFrame(energy) {
      ctx.clearRect(0, 0, width, height);
      const pal = getPalette();
      const cx = width / 2;
      const cy = height * 0.54;
      const padX = 24;
      const halfSpan = (width - padX * 2) / 2;
      const maxUp = height * 0.42;

      // Subtle elliptical center ambient acoustic aura (fades to 0 inside canvas bounds, zero box clipping)
      if (smoothBass > 0.02) {
        const rx = halfSpan * (0.48 + smoothBass * 0.38);
        const ry = height * 0.44;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, ry / Math.max(1, rx));
        const aura = ctx.createRadialGradient(0, 0, 2, 0, 0, rx);
        aura.addColorStop(0, pal.glow);
        aura.addColorStop(0.6, 'rgba(200, 224, 255, 0.06)');
        aura.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.globalAlpha = clamp(smoothBass * 0.58, 0, 0.48);
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Whisper-thin center-fading frosted horizon axis
      const lineGrad = ctx.createLinearGradient(padX, cy, width - padX, cy);
      lineGrad.addColorStop(0, 'rgba(255,255,255,0)');
      lineGrad.addColorStop(0.25, pal.baseline);
      lineGrad.addColorStop(0.5, pal.waveStroke);
      lineGrad.addColorStop(0.75, pal.baseline);
      lineGrad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.save();
      ctx.globalAlpha = 0.35 + clamp(smoothVol * 0.45, 0, 0.45);
      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, cy);
      ctx.lineTo(width - padX, cy);
      ctx.stroke();
      ctx.restore();

      const style = cfg.style || 'hybrid';
      if (style === 'aurora') {
        drawSymmetricalFluidWaves(pal,cx,cy,halfSpan,maxUp,.85,energy);
        ctx.save();
        ctx.fillStyle=pal.peak;
        for(let i=0;i<58;i++){
          const t=i/58,life=(i*.618+phase*.13)%1;
          const strength=smoothBands[Math.floor(t*BANDS)]||0;
          const x=halfSpan*(t*.9+.016*Math.sin(i+phase));
          const y=cy-maxUp*Math.sin(life*1.8)*(.13+.68*strength+.22*smoothBass)*(1-t*.55);
          ctx.globalAlpha=Math.sin(life*Math.PI)*Math.min(1,energy*1.8);
          for(const dir of [-1,1]){
            ctx.beginPath();ctx.arc(cx+dir*x,y,.65+strength*1.25,0,Math.PI*2);ctx.fill();
          }
        }
        ctx.restore();
      }
      if (style === 'fluid' || style === 'hybrid') {
        drawSymmetricalFluidWaves(pal, cx, cy, halfSpan, maxUp, style === 'hybrid' ? 0.82 : 1.0, energy);
      }
      if (style === 'bars' || style === 'hybrid') {
        drawSymmetricalFineBars(pal, cx, cy, halfSpan, maxUp, style === 'hybrid' ? 0.90 : 1.0);
      }
    }

    function drawSymmetricalFluidWaves(pal, cx, cy, halfSpan, maxUp, intensity, energy) {
      const layers = [
        { speed: 0.9, freq: 2.3, ampScale: 1.04 * intensity, mirrorRatio: 0.62, fill: pal.waveFill1, stroke: null, lw: 0 },
        { speed: 1.35, freq: 3.1, ampScale: 0.82 * intensity, mirrorRatio: 0.52, fill: pal.waveFill2, stroke: pal.waveStroke, lw: 1.35 },
        { speed: 1.85, freq: 4.2, ampScale: 0.58 * intensity, mirrorRatio: 0.38, fill: null, stroke: pal.waveStroke, lw: 0.9 },
      ];

      const halfSamples = 28;

      for (let li = 0; li < layers.length; li++) {
        const layer = layers[li];
        const ptsTop = [];
        const ptsBot = [];

        for (let s = -halfSamples; s <= halfSamples; s++) {
          const u = s / halfSamples; // -1 .. +1
          const absU = Math.abs(u);
          // Smooth Hann window envelope so both outer tips taper seamlessly to 0
          const env = Math.pow(0.5 * (1 + Math.cos(Math.PI * absU)), 1.35);

          // Sample symmetrical FFT band from center (bass) -> outward (mids/highs)
          const fIdx = absU * (BANDS - 1);
          const i0 = Math.floor(fIdx);
          const i1 = Math.min(BANDS - 1, i0 + 1);
          const frac = fIdx - i0;
          const bandVal = smoothBands[i0] * (1 - frac) + smoothBands[i1] * frac;

          // Symmetrical harmonic fluid ripple (cos(absU) keeps left & right 100% mirror-symmetrical!)
          const organic =
            0.58 +
            0.28 * Math.cos(absU * Math.PI * layer.freq - phase * layer.speed + li * 1.15) +
            0.14 * Math.cos(absU * Math.PI * (layer.freq * 1.7) + phase * (layer.speed * 0.7));

          const idleBreath = energy < 0.01 ? 1.5 * env : 0;
          const amp = (idleBreath + bandVal * maxUp * layer.ampScale * organic) * env;

          const x = cx + u * halfSpan;
          ptsTop.push({ x, y: cy - amp });
          ptsBot.push({ x, y: cy + amp * layer.mirrorRatio });
        }

        // Fill translucent symmetrical fluid glass body
        if (layer.fill) {
          ctx.save();
          const grad = ctx.createLinearGradient(cx, cy - maxUp, cx, cy + maxUp * 0.65);
          grad.addColorStop(0, layer.fill);
          grad.addColorStop(0.55, pal.waveFill2);
          grad.addColorStop(1, 'rgba(255,255,255,0.03)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          traceSmoothCurve(ctx, ptsTop, false);
          for (let i = ptsBot.length - 1; i >= 0; i--) {
            const cur = ptsBot[i];
            const prev = ptsBot[Math.max(0, i - 1)];
            const mx = (cur.x + prev.x) / 2;
            const my = (cur.y + prev.y) / 2;
            ctx.quadraticCurveTo(cur.x, cur.y, mx, my);
          }
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        // Luminous crisp glass filament crest (top + delicate lower mirror)
        if (layer.stroke) {
          ctx.save();
          ctx.strokeStyle = layer.stroke;
          ctx.lineWidth = layer.lw;
          ctx.lineCap = 'round';
          ctx.shadowColor = pal.glow;
          ctx.shadowBlur = 6 + smoothBass * 10;
          ctx.globalAlpha = li === 2 ? 0.55 : 0.88;
          ctx.beginPath();
          traceSmoothCurve(ctx, ptsTop, false);
          ctx.stroke();

          ctx.globalAlpha = li === 2 ? 0.24 : 0.42;
          ctx.shadowBlur = 4;
          ctx.beginPath();
          traceSmoothCurve(ctx, ptsBot, false);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    function traceSmoothCurve(c, pts, skipMove) {
      if (!pts.length) return;
      if (!skipMove) c.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2;
        const my = (pts[i].y + pts[i + 1].y) / 2;
        c.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      const last = pts[pts.length - 1];
      c.lineTo(last.x, last.y);
    }

    function drawSymmetricalFineBars(pal, cx, cy, halfSpan, maxUp, intensity) {
      const pairs = BANDS; // 24 mirrored pairs = 48 ultra-fine bars
      const step = halfSpan / (pairs + 0.5);
      const barW = clamp(step * 0.42, 2.0, 3.6);
      const r = barW / 2;

      ctx.save();
      for (let i = 0; i < pairs; i++) {
        const normPos = i / (pairs - 1); // 0 at center -> 1 at outer tip
        // Graceful center-weighted bell envelope so silhouette feels sculpted & symmetrical
        const env = 0.24 + 0.76 * Math.pow(0.5 * (1 + Math.cos(Math.PI * normPos)), 0.85);
        const val = smoothBands[i];
        const upH = Math.max(2.2 * env, val * maxUp * intensity * env);
        const downH = Math.max(1.4 * env, upH * 0.52);

        const offset = (i + 0.5) * step;
        const xs = [cx - offset - barW / 2, cx + offset - barW / 2];

        const barGrad = ctx.createLinearGradient(0, cy - upH, 0, cy + downH);
        barGrad.addColorStop(0, pal.barTop);
        barGrad.addColorStop(0.58, pal.barMid);
        barGrad.addColorStop(1, pal.barBot);

        ctx.fillStyle = barGrad;
        ctx.shadowColor = pal.glow;
        ctx.shadowBlur = val > 0.25 ? 8 : 3;

        for (const x of xs) {
          // Upper fine pill bar
          drawRoundedBar(ctx, x, cy - upH, barW, upH + downH, r);

          // Tiny luminous floating peak dot on active beats
          const pkH = peakBands[i] * maxUp * intensity * env;
          if (pkH > upH + 4 && peakBands[i] > 0.14) {
            ctx.save();
            ctx.shadowBlur = 5;
            ctx.fillStyle = pal.peak;
            ctx.globalAlpha = clamp(peakBands[i] * 0.85, 0.2, 0.88);
            ctx.beginPath();
            ctx.arc(x + barW / 2, cy - pkH - 2.5, Math.max(1.1, barW * 0.42), 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }
      }
      ctx.restore();
    }

    function drawRoundedBar(c, x, y, w, h, radius) {
      const rr = Math.min(radius, w / 2, h / 2);
      c.beginPath();
      c.moveTo(x + rr, y);
      c.lineTo(x + w - rr, y);
      c.quadraticCurveTo(x + w, y, x + w, y + rr);
      c.lineTo(x + w, y + h - rr);
      c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
      c.lineTo(x + rr, y + h);
      c.quadraticCurveTo(x, y + h, x, y + h - rr);
      c.lineTo(x, y + rr);
      c.quadraticCurveTo(x, y, x + rr, y);
      c.closePath();
      c.fill();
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
          onUpdateConfig?.({ audioWave: { position: pos } });
        }
        onDragState?.(false);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
      window.addEventListener('blur', onEnd);
    });

    // Quick style cycle button on hover
    if (modeBtn) {
      modeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextIdx = (STYLE_ORDER.indexOf(cfg.style) + 1) % STYLE_ORDER.length;
        const nextStyle = STYLE_ORDER[nextIdx];
        onUpdateConfig?.({ audioWave: { style: nextStyle } });
      });
    }

    container.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onOpenMenu?.(e.clientX, e.clientY, cfg);
    });

    // Demo helper for automated visual QA screenshots
    function injectDemo(styleOverride) {
      if (styleOverride) {
        cfg.style = styleOverride;
        if (modeBtn) modeBtn.textContent = STYLE_LABELS[styleOverride] || styleOverride;
      }
      const demoBands = [];
      for (let i = 0; i < BANDS; i++) {
        const u = i / (BANDS - 1);
        const v = Math.max(0.08, (0.88 - u * 0.52) * (0.68 + 0.32 * Math.sin(i * 0.85 + 0.4)));
        demoBands.push(v);
        smoothBands[i] = v;
        targetBands[i] = v;
        peakBands[i] = Math.min(1, v + 0.08);
      }
      smoothVol = 0.72;
      targetVol = 0.72;
      smoothBass = 0.84;
      targetBass = 0.84;
      phase = 1.4;
      drawFrame(0.84);
    }

    return {
      applyConfig,
      pushFrame,
      place,
      setOccluded,
      injectDemo,
      isDragging: () => dragging,
    };
  }

  return { create, STYLE_LABELS };
})();
