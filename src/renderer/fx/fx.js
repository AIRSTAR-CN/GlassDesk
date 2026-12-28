(() => {
  const canvas = document.getElementById('fx-canvas');
  const ctx = canvas.getContext('2d');
  let windowRafId = 0;
  let vacuumRafId = 0;
  let activeVacuumRunId = 0;
  let vramReleaseTimer = 0;
  const activeWindowRuns = new Map(); // runId -> concurrent orb-flight animation state
  const cancelledRunIds = new Set();

  function cancelVramRelease() {
    if (vramReleaseTimer) {
      clearTimeout(vramReleaseTimer);
      vramReleaseTimer = 0;
    }
  }

  // Release the full-screen HiDPI canvas VRAM backing store when FX is idle
  function scheduleVramRelease(delayMs = 4000) {
    cancelVramRelease();
    vramReleaseTimer = setTimeout(() => {
      vramReleaseTimer = 0;
      if (activeWindowRuns.size === 0 && !vacuumRafId && !windowRafId) {
        canvas.width = 1;
        canvas.height = 1;
        prewarmedSnap = null;
      }
    }, delayMs);
  }

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInCubic = t => t * t * t;
  const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
  const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeInQuart = t => t * t * t * t;
  const easeOutQuart = t => 1 - Math.pow(1 - t, 4);

  function syncCanvas() {
    cancelVramRelease();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w, h };
  }

  const iconImgCache = new Map();
  let prewarmedSnap = null; // { hwnd, promise, img, ts }

  function loadImg(url, { cache = false, timeoutMs = 120 } = {}) {
    if (!url) return Promise.resolve(null);
    if (cache && iconImgCache.has(url)) {
      return Promise.resolve(iconImgCache.get(url));
    }
    return new Promise(resolve => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (cache && val) {
          iconImgCache.set(url, val);
          if (iconImgCache.size > 64) {
            const oldest = iconImgCache.keys().next().value;
            iconImgCache.delete(oldest);
          }
        }
        resolve(val);
      };
      const timer = setTimeout(() => done(null), timeoutMs);
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (typeof img.decode === 'function') {
          img.decode().then(() => done(img)).catch(() => done(img));
        } else {
          done(img);
        }
      };
      img.onerror = () => done(null);
      img.src = url;
    });
  }

  function roundedRectPath(c, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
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
  }

  function quadBezier(p0, p1, p2, t) {
    const mt = 1 - t;
    return {
      x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
      y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
    };
  }

  function drawLiquidOrb(cx, cy, w, h, radius, orbFactor, snapImg, iconImg, angle, stretch, alpha) {
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.translate(cx, cy);
    if (stretch > 1.005) {
      ctx.rotate(angle);
      ctx.scale(stretch, 1 / Math.sqrt(stretch));
    }

    const hw = w / 2;
    const hh = h / 2;

    // Zero-shadowBlur luminous liquid-glass aura (eliminates giant per-frame Skia Gaussian
    // offscreen texture allocations during window scale-up, preventing cold-start GPU stutter!)
    if (orbFactor > 0.02) {
      const maxDim = Math.max(w, h);
      if (maxDim <= 180) {
        const glowR = maxDim * 0.92;
        const glow = ctx.createRadialGradient(0, 0, maxDim * 0.25, 0, 0, glowR);
        glow.addColorStop(0, `rgba(145, 206, 255, ${(0.52 * orbFactor).toFixed(3)})`);
        glow.addColorStop(0.55, `rgba(110, 185, 255, ${(0.24 * orbFactor).toFixed(3)})`);
        glow.addColorStop(1, 'rgba(110, 185, 255, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, glowR, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Soft multi-pass outer glow rim for large morphing window (0.05ms, zero offscreen blur!)
        roundedRectPath(ctx, -hw - 2, -hh - 2, w + 4, h + 4, radius + 2);
        ctx.lineWidth = 10 * orbFactor;
        ctx.strokeStyle = `rgba(110, 185, 255, ${(0.18 * orbFactor).toFixed(3)})`;
        ctx.stroke();

        roundedRectPath(ctx, -hw, -hh, w, h, radius);
        ctx.fillStyle = `rgba(232, 242, 255, ${(orbFactor * 0.55).toFixed(3)})`;
        ctx.fill();
      }
    }

    // Clip to morphing window -> circle silhouette
    ctx.save();
    roundedRectPath(ctx, -hw, -hh, w, h, radius);
    ctx.clip();

    if (snapImg) {
      // At orbFactor == 0 (full window), render crisp 100% opaque snapshot matching the live app pixel-for-pixel
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.globalAlpha = clamp(alpha * (1 - orbFactor * 0.35), 0, 1);
      ctx.drawImage(snapImg, -hw, -hh, w, h);
    } else {
      const bg = ctx.createLinearGradient(-hw, -hh, hw, hh);
      bg.addColorStop(0, 'rgba(244, 249, 255, 0.92)');
      bg.addColorStop(1, 'rgba(196, 222, 255, 0.82)');
      ctx.fillStyle = bg;
      ctx.fillRect(-hw, -hh, w, h);
    }

    // As it condenses into an orb, gently blend the app icon inside the frosted sphere
    // (show earlier when no live screenshot is available, e.g. external window '-' minimize!)
    const iconThreshold = snapImg ? 0.25 : 0.04;
    if (iconImg && orbFactor > iconThreshold) {
      const iconAlpha = clamp((orbFactor - iconThreshold) / (1 - iconThreshold), 0, 1) * (snapImg ? 0.78 : 0.92);
      const isz = Math.min(w, h) * (snapImg ? 0.66 : 0.56);
      ctx.globalAlpha = clamp(alpha * iconAlpha, 0, 1);
      ctx.drawImage(iconImg, -isz / 2, -isz / 2, isz, isz);
    }

    // Apple VisionOS / Liquid-Glass spherical refraction highlight
    if (orbFactor > 0.04) {
      ctx.globalAlpha = clamp(alpha * orbFactor, 0, 1);
      const sheen = ctx.createRadialGradient(-hw * 0.34, -hh * 0.36, 1, 0, 0, Math.max(hw, hh) * 1.15);
      sheen.addColorStop(0, 'rgba(255, 255, 255, 0.88)');
      sheen.addColorStop(0.35, 'rgba(220, 238, 255, 0.28)');
      sheen.addColorStop(0.76, 'rgba(120, 184, 255, 0.14)');
      sheen.addColorStop(1, 'rgba(255, 255, 255, 0.44)');
      ctx.fillStyle = sheen;
      ctx.fillRect(-hw, -hh, w, h);
    }
    ctx.restore();

    // Crisp specular glass rim (fades smoothly to 0 as window reaches full size -> zero flash!)
    if (orbFactor > 0.03) {
      roundedRectPath(ctx, -hw, -hh, w, h, radius);
      ctx.lineWidth = lerp(1.0, 2.0, orbFactor);
      ctx.strokeStyle = `rgba(255, 255, 255, ${(orbFactor * 0.88).toFixed(3)})`;
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawCometTrail(points) {
    if (points.length < 2) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Fast dual-stroke glow (zero per-segment shadowBlur passes -> silky 60 FPS!)
    for (let i = 1; i < points.length; i++) {
      const p0 = points[i - 1];
      const p1 = points[i];
      const frac = i / (points.length - 1);
      const sq = frac * frac;
      ctx.strokeStyle = `rgba(120, 196, 255, ${(sq * 0.22).toFixed(3)})`;
      ctx.lineWidth = Math.max(4, frac * 24);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();

      ctx.strokeStyle = `rgba(225, 242, 255, ${(sq * 0.52).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.5, frac * 13);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawMergeImpact(x, y, progress, iconSize) {
    // Liquid metaball fusion burst + concentric Apple glass ring right where orb merges into icon
    ctx.save();
    const p = easeOutCubic(clamp(progress, 0, 1));
    const fade = 1 - p;

    // Soft glowing liquid ingestion bloom
    const glowR = iconSize * (0.45 + p * 0.72);
    const g = ctx.createRadialGradient(x, y, 2, x, y, glowR);
    g.addColorStop(0, `rgba(255, 255, 255, ${(0.78 * fade).toFixed(3)})`);
    g.addColorStop(0.45, `rgba(140, 206, 255, ${(0.42 * fade).toFixed(3)})`);
    g.addColorStop(1, 'rgba(140, 206, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, glowR, 0, Math.PI * 2);
    ctx.fill();

    // Crisp expanding glass ripple ring
    const ringR = iconSize * (0.42 + p * 0.62);
    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.82 * fade).toFixed(3)})`;
    ctx.lineWidth = Math.max(1, 2.8 * (1 - p * 0.7));
    ctx.beginPath();
    ctx.arc(x, y, ringR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawWindowRun(run, now) {
    if (!run.startTime) run.startTime = now;
    const elapsed = now - run.startTime;
    const t = clamp(elapsed / run.totalMs, 0, 1);

    if (run.isMinimize) {
      if (!run.external && t >= 0.04) run.emitOnce('hide-real-window');
      const stage1End = run.external ? 0.31 : 0.35;

      if (t < stage1End) {
        // For external fallback (where OS already hid the window), launch immediately into motion
        // (no zero-velocity hesitation at 100% size!) so it flows seamlessly without flashing!
        const raw = t / stage1End;
        const p = run.external ? (0.06 + 0.94 * easeOutCubic(raw)) : easeInOutCubic(raw);
        const curW = lerp(run.rect.width, 54, p);
        const curH = lerp(run.rect.height, 54, p);
        const curR = lerp(12, Math.min(curW, curH) / 2, Math.pow(p, 0.72));
        const cx = lerp(run.winCenter.x, lerp(run.winCenter.x, run.target.x, 0.08), p);
        const cy = lerp(run.winCenter.y, lerp(run.winCenter.y, run.target.y, 0.06) - 10 * Math.sin(p * Math.PI) * p, p);
        // When we have the live 1:1 screenshot (Dock click OR '-' pre-captured on mouse-down),
        // render at full opaque 1.0 seamlessly; for keyboard-only fallback without snapImg,
        // gently fade in a sleek frosted silhouette so it never pops harshly!
        const entryAlpha = run.snapImg ? 1 : easeOutCubic(clamp(t / 0.07, 0, 1)) * 0.88;
        drawLiquidOrb(cx, cy, curW, curH, curR, run.snapImg ? p : Math.max(0.18, p), run.snapImg, run.iconImg, 0, 1, entryAlpha);
      } else if (t < 0.84) {
        const p = easeInQuart((t - stage1End) / (0.84 - stage1End));
        const p0 = { x: lerp(run.winCenter.x, run.target.x, 0.08), y: lerp(run.winCenter.y, run.target.y, 0.06) };
        const pos = quadBezier(p0, run.ctrlPoint, run.target, p);
        const prevPos = quadBezier(p0, run.ctrlPoint, run.target, Math.max(0, p - 0.03));
        const angle = Math.atan2(pos.y - prevPos.y, pos.x - prevPos.x);
        const speed = Math.hypot(pos.x - prevPos.x, pos.y - prevPos.y);
        const stretch = clamp(1 + speed * 0.012, 1, 1.42);
        const size = lerp(54, 24, p);

        run.trail.push(pos);
        if (run.trail.length > 15) run.trail.shift();
        drawCometTrail(run.trail);
        drawLiquidOrb(pos.x, pos.y, size, size, size / 2, 1, run.snapImg, run.iconImg, angle, stretch, 1);

        if (t >= 0.78) run.emitOnce('icon-merge');
      } else {
        run.emitOnce('icon-merge');
        const p = (t - 0.84) / 0.16;
        if (run.trail.length > 1) run.trail.shift();
        drawCometTrail(run.trail);
        const shrink = lerp(24, 6, easeOutCubic(p));
        drawLiquidOrb(run.target.x, run.target.y, shrink, shrink, shrink / 2, 1, null, run.iconImg, 0, 1, 1 - p);
        drawMergeImpact(run.target.x, run.target.y, p, run.target.size || 52);
      }
    } else {
      if (elapsed < 210) {
        const p = easeOutQuart(elapsed / 210);
        const endPt = { x: lerp(run.winCenter.x, run.target.x, 0.08), y: lerp(run.winCenter.y, run.target.y, 0.06) };
        const pos = quadBezier(run.target, run.ctrlPoint, endPt, p);
        const prevPos = quadBezier(run.target, run.ctrlPoint, endPt, Math.max(0, p - 0.03));
        const angle = Math.atan2(pos.y - prevPos.y, pos.x - prevPos.x);
        const speed = Math.hypot(pos.x - prevPos.x, pos.y - prevPos.y);
        const stretch = clamp(1 + speed * 0.011, 1, 1.38);
        const size = lerp(22, 58, p);

        if (elapsed < 105) drawMergeImpact(run.target.x, run.target.y, elapsed / 105, run.target.size || 52);
        run.trail.push(pos);
        if (run.trail.length > 14) run.trail.shift();
        drawCometTrail(run.trail);
        drawLiquidOrb(pos.x, pos.y, size, size, size / 2, 1, run.snapImg, run.iconImg, angle, stretch, clamp((elapsed / 210) * 5, 0.25, 1));
      } else {
        const bloomP = clamp(easeOutCubic((elapsed - 210) / 185), 0, 1);
        const curW = lerp(58, run.rect.width, bloomP);
        const curH = lerp(58, run.rect.height, bloomP);
        const curR = lerp(29, 8, bloomP);
        const startPt = { x: lerp(run.winCenter.x, run.target.x, 0.08), y: lerp(run.winCenter.y, run.target.y, 0.06) };
        const cx = lerp(startPt.x, run.winCenter.x, bloomP);
        const cy = lerp(startPt.y, run.winCenter.y, bloomP);

        if (run.trail.length > 1) {
          run.trail.shift();
          run.trail.shift();
          drawCometTrail(run.trail);
        }

        // At 375ms bloomP is ~0.998 (edge-aligned within ~1px), so trigger SW_RESTORE immediately
        // underneath and hand off cleanly over 435..500ms (zero 170ms static snapshot linger!).
        if (elapsed >= 375) run.emitOnce('show-real-window');
        const fadeOut = elapsed > 435 ? clamp(1 - (elapsed - 435) / 65, 0, 1) : 1;
        drawLiquidOrb(cx, cy, curW, curH, curR, 1 - bloomP, run.snapImg, run.iconImg, 0, 1, fadeOut);
      }
    }

    return t >= 1;
  }

  function tickWindowRuns(now) {
    windowRafId = 0;
    const { w: vw, h: vh } = syncCanvas();
    ctx.clearRect(0, 0, vw, vh);

    const finished = [];
    for (const [id, run] of activeWindowRuns.entries()) {
      const done = drawWindowRun(run, now);
      if (done) finished.push(id);
    }

    for (const id of finished) {
      activeWindowRuns.delete(id);
    }

    if (activeWindowRuns.size > 0) {
      for (const id of finished) window.fxAPI.notifyDone(id);
      windowRafId = requestAnimationFrame(tickWindowRuns);
    } else if (!vacuumRafId) {
      // Clear canvas and commit ONE guaranteed empty transparent frame before hiding fxWindow,
      // eliminating any stale-surface flash on the next showInactive()!
      ctx.clearRect(0, 0, vw, vh);
      if (finished.length > 0) {
        requestAnimationFrame(() => {
          if (activeWindowRuns.size === 0 && !vacuumRafId) ctx.clearRect(0, 0, vw, vh);
          for (const id of finished) window.fxAPI.notifyDone(id);
        });
      }
      scheduleVramRelease(4000);
    } else {
      for (const id of finished) window.fxAPI.notifyDone(id);
    }
  }

  async function playAnimation(payload) {
    const runId = payload.runId;
    const { w: vw, h: vh } = syncCanvas();
    if (activeWindowRuns.size === 0 && !vacuumRafId) {
      ctx.clearRect(0, 0, vw, vh);
    }

    // Synchronous zero-latency fast path using pre-decoded WM_LBUTTONDOWN screenshot + cached icon!
    let snapImg = null;
    let iconImg = null;
    const matchedPrewarm = payload.prewarmedHwnd && prewarmedSnap &&
      prewarmedSnap.hwnd === payload.prewarmedHwnd &&
      Date.now() - prewarmedSnap.ts < 5000
      ? prewarmedSnap
      : null;
    if (matchedPrewarm) prewarmedSnap = null;

    const hasSnap = Boolean(payload.snapshotUrl) || Boolean(matchedPrewarm);
    const hasIcon = Boolean(payload.iconUrl);
    const cachedIcon = hasIcon ? iconImgCache.get(payload.iconUrl) : null;

    if ((!hasSnap || matchedPrewarm?.img) && (!hasIcon || cachedIcon)) {
      snapImg = matchedPrewarm?.img || null;
      iconImg = cachedIcon || null;
    } else {
      const snapPromise = matchedPrewarm
        ? (matchedPrewarm.img ? Promise.resolve(matchedPrewarm.img) : matchedPrewarm.promise)
        : (payload.snapshotUrl ? loadImg(payload.snapshotUrl, { cache: false, timeoutMs: 140 }) : Promise.resolve(null));
      [snapImg, iconImg] = await Promise.all([
        snapPromise,
        hasIcon ? loadImg(payload.iconUrl, { cache: true, timeoutMs: 120 }) : Promise.resolve(null),
      ]);
    }
    if (cancelledRunIds.delete(runId) || vacuumRafId) return;

    const rect = payload.rect || {
      x: Math.round(vw * 0.2),
      y: Math.round(vh * 0.14),
      width: Math.round(vw * 0.6),
      height: Math.round(vh * 0.65),
    };
    const target = payload.target || { x: vw / 2, y: vh - 46, size: 52 };
    const isMinimize = payload.direction === 'minimize';
    const external = Boolean(payload.external);
    const totalMs = isMinimize ? 540 : 500;

    const winCenter = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const ctrlPoint = {
      x: lerp(winCenter.x, target.x, 0.42) + (winCenter.x < target.x ? -46 : 46),
      y: Math.min(winCenter.y, target.y) + Math.abs(target.y - winCenter.y) * 0.22 - 36,
    };

    const sentPhases = new Set();
    const emitOnce = (name) => {
      if (!sentPhases.has(name)) {
        sentPhases.add(name);
        window.fxAPI.notifyPhase(runId, name);
      }
    };

    if (!isMinimize) {
      emitOnce('icon-eject');
    }

    activeWindowRuns.set(runId, {
      runId,
      isMinimize,
      external,
      totalMs,
      rect,
      target,
      winCenter,
      ctrlPoint,
      snapImg,
      iconImg,
      startTime: 0,
      trail: [],
      emitOnce,
    });

    if (!windowRafId) {
      windowRafId = requestAnimationFrame(tickWindowRuns);
    }
  }

  /* =========================================================================
   * Recycle Bin Vacuum Cleaner Suction Animation
   * 1. Enlarges & spotlights Recycle Bin icon above Dock
   * 2. Sequentially drops involved Disk icons horizontally along a guaranteed
   *    non-overlapping top strip (never covers Category Boxes!)
   * 3. Vacuum vortex peels each selected file/folder (with its REAL original
   *    Windows icon!) out of its parent drive and sweeps it into the Recycle Bin
   * 4. Drives glide smoothly back up and Recycle Bin returns to its Dock slot
   * ========================================================================= */

  const easeOutBack = t => {
    const c1 = 1.62;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };
  const easeInBack = t => {
    const c1 = 1.25;
    const c3 = c1 + 1;
    return c3 * t * t * t - c1 * t * t;
  };

  function computeNonOverlappingDriveRow(drives, boxRects, workArea, vw) {
    const wa = workArea || { x: 0, y: 0, width: vw, height: window.innerHeight };
    const count = Math.max(1, drives.length);
    const padX = 20;
    const boxPadX = 18;
    const boxPadY = 12;

    const findBestSlot = (rowY, cardH) => {
      // Subtract all category boxes overlapping vertically with [rowY, rowY + cardH]
      let intervals = [[wa.x + padX, wa.x + wa.width - padX]];
      for (const b of boxRects || []) {
        if (!b || b.width <= 0 || b.height <= 0) continue;
        if (b.y + b.height + boxPadY <= rowY || b.y - boxPadY >= rowY + cardH) continue;
        const bl = b.x - boxPadX;
        const br = b.x + b.width + boxPadX;
        const next = [];
        for (const [a, c] of intervals) {
          if (br <= a || bl >= c) {
            next.push([a, c]);
          } else {
            if (bl > a) next.push([a, bl]);
            if (br < c) next.push([br, c]);
          }
        }
        intervals = next;
      }
      if (!intervals.length) return null;
      const midX = wa.x + wa.width / 2;
      intervals.sort((i1, i2) => {
        const w1 = i1[1] - i1[0];
        const w2 = i2[1] - i2[0];
        if (Math.abs(w2 - w1) > 40) return w2 - w1;
        const c1 = (i1[0] + i1[1]) / 2;
        const c2 = (i2[0] + i2[1]) / 2;
        return Math.abs(c1 - midX) - Math.abs(c2 - midX);
      });
      return intervals[0];
    };

    const cardH = 98;
    let chosenY = wa.y + 20;
    let chosenInterval = findBestSlot(chosenY, cardH);

    // If top-center is blocked (e.g. user manually dragged boxes across top), scan downward
    const minNeeded = count * 82 + (count - 1) * 8;
    if (!chosenInterval || chosenInterval[1] - chosenInterval[0] < minNeeded) {
      let bestScore = chosenInterval ? chosenInterval[1] - chosenInterval[0] : 0;
      for (let y = wa.y + 20; y <= wa.y + wa.height * 0.44; y += 26) {
        const slot = findBestSlot(y, cardH);
        if (!slot) continue;
        const w = slot[1] - slot[0];
        if (w >= minNeeded) {
          chosenY = y;
          chosenInterval = slot;
          break;
        }
        if (w > bestScore) {
          bestScore = w;
          chosenY = y;
          chosenInterval = slot;
        }
      }
    }

    const [freeL, freeR] = chosenInterval || [wa.x + padX, wa.x + wa.width - padX];
    const availW = Math.max(120, freeR - freeL);
    let gap = 16;
    let cardW = 108;
    if (count * cardW + (count - 1) * gap > availW) {
      gap = Math.max(8, Math.floor(availW * 0.03));
      cardW = clamp(Math.floor((availW - (count - 1) * gap) / count), 70, 108);
    }

    const totalRowW = count * cardW + (count - 1) * gap;
    const startX = freeL + (availW - totalRowW) / 2;

    return drives.map((d, i) => ({
      ...d,
      cardW,
      cardH,
      x: startX + i * (cardW + gap) + cardW / 2,
      y: chosenY + cardH / 2,
    }));
  }

  function drawFallbackDriveIcon(cx, cy, sz) {
    const hw = sz * 0.44;
    const hh = sz * 0.30;
    ctx.save();
    roundedRectPath(ctx, cx - hw, cy - hh, hw * 2, hh * 2, 7);
    const g = ctx.createLinearGradient(cx - hw, cy - hh, cx + hw, cy + hh);
    g.addColorStop(0, '#94a3b8');
    g.addColorStop(1, '#475569');
    ctx.fillStyle = g;
    ctx.fill();
    roundedRectPath(ctx, cx - hw + 4, cy - hh + 4, hw * 2 - 8, hh * 1.05, 4);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(cx + hw - 8, cy + hh - 6, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawFallbackItemIcon(cx, cy, sz, isDir) {
    ctx.save();
    if (isDir) {
      roundedRectPath(ctx, cx - sz * 0.44, cy - sz * 0.32, sz * 0.88, sz * 0.66, 7);
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
      roundedRectPath(ctx, cx - sz * 0.44, cy - sz * 0.16, sz * 0.88, sz * 0.50, 6);
      ctx.fillStyle = '#fcd34d';
      ctx.fill();
    } else {
      roundedRectPath(ctx, cx - sz * 0.34, cy - sz * 0.42, sz * 0.68, sz * 0.84, 7);
      ctx.fillStyle = '#60a5fa';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - sz * 0.16, cy - sz * 0.12);
      ctx.lineTo(cx + sz * 0.16, cy - sz * 0.12);
      ctx.moveTo(cx - sz * 0.16, cy + sz * 0.06);
      ctx.lineTo(cx + sz * 0.16, cy + sz * 0.06);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawFallbackTrashIcon(cx, cy, sz) {
    ctx.save();
    ctx.translate(cx, cy);
    const s = sz / 64;
    ctx.scale(s, s);
    ctx.beginPath();
    ctx.moveTo(-19, -16);
    ctx.lineTo(19, -16);
    ctx.lineTo(14, 23);
    ctx.lineTo(-14, 23);
    ctx.closePath();
    ctx.fillStyle = 'rgba(222, 235, 249, 0.92)';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-21, -17);
    ctx.lineTo(21, -17);
    ctx.moveTo(-7, -22);
    ctx.lineTo(7, -22);
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = '#6c86a6';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-9, -8); ctx.lineTo(-7, 15);
    ctx.moveTo(0, -8); ctx.lineTo(0, 15);
    ctx.moveTo(9, -8); ctx.lineTo(7, 15);
    ctx.stroke();
    ctx.restore();
  }

  async function playVacuumAnimation(payload) {
    if (windowRafId) {
      cancelAnimationFrame(windowRafId);
      windowRafId = 0;
    }
    activeWindowRuns.clear();
    if (vacuumRafId) {
      cancelAnimationFrame(vacuumRafId);
      vacuumRafId = 0;
    }
    const runId = payload.runId;
    activeVacuumRunId = runId;
    const { w: vw, h: vh } = syncCanvas();
    ctx.clearRect(0, 0, vw, vh);

    const permanent = Boolean(payload.permanent);
    const isLight = (payload.theme || 'light-frost') === 'light-frost';
    const drivesRaw = Array.isArray(payload.drives) && payload.drives.length
      ? payload.drives
      : [{ letter: 'C:', label: '本地磁盘', count: (payload.items || []).length, iconUrl: null }];
    const itemsRaw = Array.isArray(payload.items) ? payload.items : [];
    const totalItemCount = Math.max(itemsRaw.length, payload.totalItemCount || 0);

    // Preload real Windows 128x128 icons for Recycle Bin, Drives, and every Selected File/Folder!
    const [trashImg, trashFullImg, driveImgs, itemImgs] = await Promise.all([
      loadImg(payload.trashIconUrl),
      loadImg(payload.trashFullIconUrl),
      Promise.all(drivesRaw.map(d => loadImg(d.iconUrl))),
      Promise.all(itemsRaw.map(it => loadImg(it.iconUrl))),
    ]);
    if (activeVacuumRunId !== runId) return;

    const target = payload.target || { x: vw * 0.62, y: vh - 46, size: 52 };
    const baseSize = target.size || 52;
    const heroSize = clamp(baseSize * 2.15, 102, 128);
    const heroX = clamp(target.x, 90, vw - 90);
    const heroY = Math.min(target.y - 68, vh - 126);
    const mouthPos = { x: heroX, y: heroY - heroSize * 0.22 };

    const driveNodes = computeNonOverlappingDriveRow(drivesRaw, payload.boxRects, payload.workArea, vw).map((d, i) => {
      const total = d.count || itemsRaw.filter(it => it.drive === d.letter).length || 1;
      return {
        ...d,
        img: driveImgs[i] || null,
        totalCount: total,
        remaining: total,
        flightsTotal: 0,
        flightsPeeled: 0,
        recoil: 0,
        peelFlash: 0,
      };
    });
    const driveByLetter = new Map(driveNodes.map(d => [d.letter, d]));

    // Color palette: Apple icy blue-cyan for normal Trash, ruby-crimson for Permanent Delete
    const accent = permanent
      ? { r: 244, g: 63, b: 94, glow: 'rgba(244, 63, 94,', soft: 'rgba(255, 130, 148,', bright: 'rgba(255, 224, 230,' }
      : { r: 56, g: 189, b: 248, glow: 'rgba(56, 189, 248,', soft: 'rgba(130, 210, 255,', bright: 'rgba(232, 247, 255,' };

    // Timeline choreography (ms)
    const binGrowDur = 460;
    const driveStartBase = 300;
    const driveStagger = 145;
    const driveEnterDur = 430;
    const drivesReadyAt = driveStartBase + (driveNodes.length - 1) * driveStagger + driveEnterDur;

    const suctionStartAt = drivesReadyAt - 40;
    const fileStagger = itemsRaw.length > 1 ? clamp(Math.round(1480 / itemsRaw.length), 72, 195) : 0;
    const peelDur = 250;
    const flyDur = 540;

    // Schedule each selected file's peel-out & aerodynamic flight from its exact parent drive
    const flights = itemsRaw.map((it, idx) => {
      const parent = driveByLetter.get(it.drive) || driveNodes[0];
      parent.flightsTotal++;
      const launchAt = suctionStartAt + 120 + idx * fileStagger;
      const landAt = launchAt + peelDur + flyDur;
      // Alternating subtle aerodynamic spiral curvature so files swirl into the vacuum funnel!
      const sideSign = (idx % 2 === 0 ? 1 : -1) * (0.6 + ((idx * 37) % 10) * 0.05);
      const midX = lerp(parent.x, mouthPos.x, 0.45) + sideSign * Math.min(115, 42 + Math.abs(parent.x - mouthPos.x) * 0.16);
      const midY = lerp(parent.y + 20, mouthPos.y, 0.46) - 12;
      return {
        item: it,
        img: itemImgs[idx] || null,
        parent,
        launchAt,
        peelEndAt: launchAt + peelDur,
        landAt,
        ctrl: { x: midX, y: midY },
        swirlSign: sideSign,
        peeled: false,
        landed: false,
        trail: [],
      };
    });

    const lastLandAt = flights.length ? flights[flights.length - 1].landAt : suctionStartAt + 500;
    const suctionFadeAt = lastLandAt + 140;
    const driveExitBase = suctionFadeAt + 40;
    const driveExitStagger = 85;
    const driveExitDur = 350;
    const drivesGoneAt = driveExitBase + (driveNodes.length - 1) * driveExitStagger + driveExitDur;

    const binReturnStartAt = driveExitBase + 160;
    const binReturnDur = 460;
    const totalMs = Math.max(drivesGoneAt, binReturnStartAt + binReturnDur) + 90;

    // Ambient vacuum dust motes & impact particles
    const sparks = [];
    const motes = Array.from({ length: 24 }, (_, i) => ({
      driveIdx: i % driveNodes.length,
      phase: (i / 24) % 1,
      speed: 0.0011 + (i % 5) * 0.00022,
      spread: ((i * 73) % 100 - 50) * 0.9,
      size: 2.0 + (i % 3) * 1.1,
    }));

    let gulpEnergy = 0;
    let absorbedCount = 0;
    let sentStart = false;
    let sentTouchdown = false;
    let startTime = 0;
    let prevNow = 0;

    function tick(now) {
      if (activeVacuumRunId !== runId) return;
      if (!startTime) {
        startTime = now;
        prevNow = now;
      }
      const dt = Math.min(48, Math.max(1, now - prevNow));
      prevNow = now;
      const elapsed = now - startTime;

      if (!sentStart) {
        sentStart = true;
        window.fxAPI.notifyPhase(runId, 'vacuum-start');
      }

      ctx.clearRect(0, 0, vw, vh);

      // Compute current hero Recycle Bin state (enlargement -> suction spotlight -> return to Dock)
      let binX = target.x;
      let binY = target.y;
      let binSize = baseSize;
      let binSpotlight = 0;
      let binTilt = 0;

      if (elapsed < binGrowDur) {
        const p = easeOutBack(clamp(elapsed / binGrowDur, 0, 1));
        binX = lerp(target.x, heroX, p);
        binY = lerp(target.y, heroY, p);
        binSize = lerp(baseSize, heroSize, p);
        binSpotlight = easeOutCubic(clamp(elapsed / binGrowDur, 0, 1));
      } else if (elapsed < binReturnStartAt) {
        binX = heroX;
        binY = heroY;
        binSize = heroSize;
        binSpotlight = 1;
      } else {
        const p = easeInOutCubic(clamp((elapsed - binReturnStartAt) / binReturnDur, 0, 1));
        binX = lerp(heroX, target.x, p);
        binY = lerp(heroY, target.y, p);
        binSize = lerp(heroSize, baseSize, p);
        binSpotlight = 1 - p;
        if (p >= 0.94 && !sentTouchdown) {
          sentTouchdown = true;
          window.fxAPI.notifyPhase(runId, 'vacuum-dock-touchdown');
        }
      }

      // Compute vacuum suction intensity [0..1]
      let vacuumPower = 0;
      if (elapsed >= suctionStartAt && elapsed <= suctionFadeAt + 240) {
        const rampIn = easeOutCubic(clamp((elapsed - suctionStartAt) / 260, 0, 1));
        const rampOut = elapsed > suctionFadeAt ? 1 - easeInCubic(clamp((elapsed - suctionFadeAt) / 240, 0, 1)) : 1;
        vacuumPower = rampIn * rampOut;
      }

      // Decay gulp bounce & per-drive recoil smoothly
      gulpEnergy = Math.max(0, gulpEnergy - dt * 0.0046);
      for (const d of driveNodes) {
        d.recoil = Math.max(0, d.recoil - dt * 0.0055);
        d.peelFlash = Math.max(0, d.peelFlash - dt * 0.0045);
      }

      // 1. Draw Vacuum Airflow Vortex Funnel & Contracting Suction Rings (behind icons)
      if (vacuumPower > 0.01) {
        ctx.save();
        // Translucent conical suction beam narrowing from the Drives row straight into Recycle Bin mouth
        const leftDriveX = driveNodes[0].x - driveNodes[0].cardW * 0.42;
        const rightDriveX = driveNodes[driveNodes.length - 1].x + driveNodes[driveNodes.length - 1].cardW * 0.42;
        const topBeamY = driveNodes[0].y + driveNodes[0].cardH * 0.40;
        const coneGrad = ctx.createLinearGradient(binX, topBeamY, binX, binY - binSize * 0.2);
        coneGrad.addColorStop(0, `${accent.soft} 0.01)`);
        coneGrad.addColorStop(0.55, `${accent.soft} ${(0.11 * vacuumPower).toFixed(3)})`);
        coneGrad.addColorStop(1, `${accent.glow} ${(0.26 * vacuumPower).toFixed(3)})`);
        ctx.fillStyle = coneGrad;
        ctx.beginPath();
        ctx.moveTo(leftDriveX, topBeamY);
        ctx.lineTo(rightDriveX, topBeamY);
        ctx.quadraticCurveTo(lerp(rightDriveX, binX, 0.55), lerp(topBeamY, binY, 0.62), binX + binSize * 0.26, binY - binSize * 0.22);
        ctx.lineTo(binX - binSize * 0.26, binY - binSize * 0.22);
        ctx.quadraticCurveTo(lerp(leftDriveX, binX, 0.55), lerp(topBeamY, binY, 0.62), leftDriveX, topBeamY);
        ctx.closePath();
        ctx.fill();

        // Curved translucent airflow ribbons streaming from each drive into the Recycle Bin mouth
        for (let di = 0; di < driveNodes.length; di++) {
          const dn = driveNodes[di];
          const fromX = dn.x;
          const fromY = dn.y + dn.cardH * 0.42;
          const toX = binX;
          const toY = binY - binSize * 0.22;

          for (let s = -1; s <= 1; s++) {
            const cpx = lerp(fromX, toX, 0.5) + s * 38 + Math.sin(elapsed * 0.006 + di + s) * 14;
            const cpy = lerp(fromY, toY, 0.48);
            const grad = ctx.createLinearGradient(fromX, fromY, toX, toY);
            grad.addColorStop(0, `${accent.soft} 0.03)`);
            grad.addColorStop(0.50, `${accent.glow} ${(0.32 * vacuumPower).toFixed(3)})`);
            grad.addColorStop(1, `${accent.bright} ${(0.62 * vacuumPower).toFixed(3)})`);

            ctx.strokeStyle = grad;
            ctx.lineWidth = s === 0 ? 3.5 : 1.9;
            ctx.lineCap = 'round';
            ctx.setLineDash([22, 14]);
            ctx.lineDashOffset = -(elapsed * 0.28 + di * 22 + s * 11);
            ctx.beginPath();
            ctx.moveTo(fromX + s * 18, fromY);
            ctx.quadraticCurveTo(cpx, cpy, toX + s * 6, toY);
            ctx.stroke();
          }
        }
        ctx.setLineDash([]);

        // Swirling air mist motes pulled down into the vacuum mouth
        for (const m of motes) {
          m.phase = (m.phase + dt * m.speed * (0.65 + vacuumPower * 0.7)) % 1;
          const dn = driveNodes[m.driveIdx % driveNodes.length];
          const p = easeInCubic(m.phase);
          const p0 = { x: dn.x + m.spread * 0.45, y: dn.y + dn.cardH * 0.36 };
          const cp = { x: lerp(p0.x, binX, 0.45) + m.spread * 0.85, y: lerp(p0.y, binY - binSize * 0.2, 0.45) };
          const pt = quadBezier(p0, cp, { x: binX, y: binY - binSize * 0.2 }, p);
          const alpha = Math.sin(m.phase * Math.PI) * 0.65 * vacuumPower;
          ctx.fillStyle = `${accent.bright} ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, m.size * (1 - p * 0.55), 0, Math.PI * 2);
          ctx.fill();
        }

        // Contracting concentric vacuum intake rings pulling INTO Recycle Bin mouth
        for (let rIdx = 0; rIdx < 3; rIdx++) {
          const cyc = ((elapsed * 0.0022 + rIdx / 3) % 1);
          const inv = 1 - cyc;
          const ringR = lerp(binSize * 0.16, binSize * 0.96, inv);
          const ringAlpha = Math.sin(cyc * Math.PI) * 0.58 * vacuumPower;
          ctx.strokeStyle = `${accent.bright} ${ringAlpha.toFixed(3)})`;
          ctx.lineWidth = lerp(2.4, 1.0, inv);
          ctx.beginPath();
          ctx.ellipse(binX, binY - binSize * 0.24, ringR, ringR * 0.46, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 2. Draw Top Horizontal Drive Capsules (staggered sequential entrance & exit, never blocking boxes!)
      for (let i = 0; i < driveNodes.length; i++) {
        const d = driveNodes[i];
        const enterStart = driveStartBase + i * driveStagger;
        if (elapsed < enterStart) continue;

        let alpha = 1;
        let scale = 1;
        let curY = d.y;

        if (elapsed < enterStart + driveEnterDur) {
          const p = clamp((elapsed - enterStart) / driveEnterDur, 0, 1);
          const sp = easeOutBack(p);
          curY = lerp(-d.cardH - 22, d.y, sp);
          scale = lerp(0.76, 1, clamp(sp, 0, 1.06));
          alpha = easeOutCubic(clamp(p * 1.8, 0, 1));
        } else {
          const exitStart = driveExitBase + (driveNodes.length - 1 - i) * driveExitStagger;
          if (elapsed >= exitStart) {
            const p = clamp((elapsed - exitStart) / driveExitDur, 0, 1);
            if (p >= 1) continue;
            const ep = easeInBack(p);
            curY = lerp(d.y, -d.cardH - 28, clamp(ep, -0.15, 1.2));
            scale = lerp(1, 0.78, p);
            alpha = 1 - easeInCubic(p);
          }
        }

        const recoilY = d.recoil * 5.5;
        const recoilScaleX = 1 + d.recoil * 0.035;
        const recoilScaleY = 1 - d.recoil * 0.04;

        ctx.save();
        ctx.globalAlpha = clamp(alpha, 0, 1);
        ctx.translate(d.x, curY + recoilY);
        ctx.scale(scale * recoilScaleX, scale * recoilScaleY);

        const hw = d.cardW / 2;
        const hh = d.cardH / 2;

        // Frosted glass card matching GlassDesk boxes
        ctx.save();
        ctx.shadowColor = isLight ? 'rgba(15, 28, 54, 0.22)' : 'rgba(4, 10, 22, 0.45)';
        ctx.shadowBlur = 22;
        ctx.shadowOffsetY = 8;
        roundedRectPath(ctx, -hw, -hh, d.cardW, d.cardH, 20);
        const cardGrad = ctx.createLinearGradient(-hw, -hh, hw, hh);
        if (isLight) {
          cardGrad.addColorStop(0, '#f3f8ff');
          cardGrad.addColorStop(1, '#dde9f8');
        } else {
          cardGrad.addColorStop(0, '#2a374e');
          cardGrad.addColorStop(1, '#182234');
        }
        ctx.fillStyle = cardGrad;
        ctx.fill();
        ctx.restore();

        // Glass rim + peel flash highlight
        roundedRectPath(ctx, -hw, -hh, d.cardW, d.cardH, 20);
        ctx.lineWidth = 1.25 + d.peelFlash * 1.4;
        ctx.strokeStyle = d.peelFlash > 0.05
          ? `${accent.glow} ${(0.55 + d.peelFlash * 0.45).toFixed(3)})`
          : (isLight ? 'rgba(255, 255, 255, 0.86)' : 'rgba(225, 240, 255, 0.36)');
        ctx.stroke();

        // Native 128x128 Drive icon
        const iconSz = Math.min(46, d.cardW * 0.48);
        if (d.img) {
          ctx.drawImage(d.img, -iconSz / 2, -hh + 11, iconSz, iconSz);
        } else {
          drawFallbackDriveIcon(0, -hh + 11 + iconSz / 2, iconSz);
        }

        // Peel flash aura around drive icon when a file detaches
        if (d.peelFlash > 0.04) {
          const pg = ctx.createRadialGradient(0, -hh + 34, 4, 0, -hh + 34, 34);
          pg.addColorStop(0, `${accent.bright} ${(0.52 * d.peelFlash).toFixed(3)})`);
          pg.addColorStop(1, `${accent.glow} 0)`);
          ctx.fillStyle = pg;
          ctx.beginPath();
          ctx.arc(0, -hh + 34, 34, 0, Math.PI * 2);
          ctx.fill();
        }

        // Drive label text
        ctx.fillStyle = isLight ? '#12243b' : '#f2f7ff';
        ctx.font = '600 11.5px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const shortLbl = d.label && d.label !== d.letter ? (d.label.length > 5 ? d.label.slice(0, 5) : d.label) : '';
        const titleTxt = shortLbl ? `${shortLbl} (${d.letter})` : `磁盘 (${d.letter})`;
        ctx.fillText(titleTxt, 0, hh - 26);

        ctx.fillStyle = isLight ? 'rgba(18, 36, 59, 0.68)' : 'rgba(225, 238, 255, 0.72)';
        ctx.font = '500 10.5px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        const subTxt = d.remaining > 0 ? `剩余 ${d.remaining} 项` : '已清空';
        ctx.fillText(subTxt, 0, hh - 11);

        // Live badge pill in top-right corner of drive card (auto-widens for 2-3 digits like 100!)
        if (d.remaining > 0) {
          const badgeTxt = String(d.remaining);
          ctx.font = '700 10px "Segoe UI", sans-serif';
          const bw = Math.max(19, ctx.measureText(badgeTxt).width + 10);
          const bh = 18;
          const bx = hw - bw - 3;
          const by = -hh + 3;
          ctx.fillStyle = permanent ? '#e11d48' : '#007aff';
          roundedRectPath(ctx, bx, by, bw, bh, bh / 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.fillText(badgeTxt, bx + bw / 2, by + bh / 2 + 0.5);
        }

        ctx.restore();
      }

      // 3. Draw Peeling & Vacuum-Flying File/Folder Icons (using their REAL original Windows icons!)
      for (const fl of flights) {
        if (elapsed < fl.launchAt) continue;

        if (!fl.peeled) {
          fl.peeled = true;
          fl.parent.recoil = 1;
          fl.parent.peelFlash = 1;
          fl.parent.flightsPeeled++;
          const ratioLeft = fl.parent.flightsTotal > 0
            ? Math.max(0, 1 - fl.parent.flightsPeeled / fl.parent.flightsTotal)
            : 0;
          fl.parent.remaining = Math.round(fl.parent.totalCount * ratioLeft);
        }

        if (elapsed >= fl.landAt) {
          if (!fl.landed) {
            fl.landed = true;
            absorbedCount++;
            gulpEnergy = Math.min(1.45, gulpEnergy + 0.95);
            // Spawn crisp splash sparkles right at Recycle Bin mouth!
            for (let sp = 0; sp < 6; sp++) {
              const ang = -Math.PI + (sp / 5) * Math.PI + (Math.random() - 0.5) * 0.45;
              const spd = 1.4 + Math.random() * 2.4;
              sparks.push({
                x: binX + (Math.random() - 0.5) * 18,
                y: binY - binSize * 0.22,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd - 0.6,
                life: 1,
                r: 2.2 + Math.random() * 2.2,
              });
            }
          }
          continue;
        }

        const dirToBin = Math.atan2((binY - binSize * 0.22) - fl.parent.y, binX - fl.parent.x);
        const peelAnchor = {
          x: fl.parent.x + Math.cos(dirToBin) * 32,
          y: fl.parent.y + Math.sin(dirToBin) * 34 + 14,
        };

        if (elapsed < fl.peelEndAt) {
          // Sub-phase 3a: Peel-Out from Disk! Pops out, tugs & wobbles free from parent drive
          const p = clamp((elapsed - fl.launchAt) / peelDur, 0, 1);
          const ep = easeOutCubic(p);
          const wobble = Math.sin(p * Math.PI * 5) * (1 - p * 0.35) * 5.2;
          const curX = lerp(fl.parent.x, peelAnchor.x, ep) + wobble;
          const curY = lerp(fl.parent.y - 6, peelAnchor.y, ep);
          const sz = lerp(18, 48, easeOutBack(clamp(p * 1.1, 0, 1)));
          const rot = Math.sin(p * Math.PI * 4) * 0.16;

          ctx.save();
          // Subtle glass peel halo tether back to the drive
          ctx.strokeStyle = `${accent.soft} ${(0.46 * (1 - p * 0.5)).toFixed(3)})`;
          ctx.lineWidth = Math.max(1.2, 3.2 * (1 - p * 0.6));
          ctx.beginPath();
          ctx.moveTo(fl.parent.x, fl.parent.y + 8);
          ctx.lineTo(curX, curY);
          ctx.stroke();

          ctx.translate(curX, curY);
          ctx.rotate(rot);
          ctx.shadowColor = `${accent.glow} 0.42)`;
          ctx.shadowBlur = 12;
          if (fl.img) {
            ctx.drawImage(fl.img, -sz / 2, -sz / 2, sz, sz);
          } else {
            drawFallbackItemIcon(0, 0, sz, fl.item.isDir);
          }
          ctx.restore();
        } else {
          // Sub-phase 3b: Aerodynamic Vacuum Flight into Enlarged Recycle Bin!
          const rawP = clamp((elapsed - fl.peelEndAt) / flyDur, 0, 1);
          const p = Math.pow(rawP, 2.35);
          const targetPt = { x: binX, y: binY - binSize * 0.22 };
          const pos = quadBezier(peelAnchor, fl.ctrl, targetPt, p);
          // Funnel spiral wobble that tightens cleanly to 0 at mouth
          const swirl = Math.sin(rawP * Math.PI * 2.5) * (1 - rawP) * 16 * fl.swirlSign;
          pos.x += swirl;

          const prevRaw = Math.max(0, rawP - 0.035);
          const prevP = Math.pow(prevRaw, 2.35);
          const prevPos = quadBezier(peelAnchor, fl.ctrl, targetPt, prevP);
          prevPos.x += Math.sin(prevRaw * Math.PI * 2.5) * (1 - prevRaw) * 16 * fl.swirlSign;

          const angle = Math.atan2(pos.y - prevPos.y, pos.x - prevPos.x);
          const speed = Math.hypot(pos.x - prevPos.x, pos.y - prevPos.y);
          const stretch = clamp(1 + speed * 0.012 + rawP * 0.26, 1, 1.56);
          const sz = lerp(48, 12, Math.pow(rawP, 1.45));
          const alpha = rawP > 0.88 ? clamp(1 - (rawP - 0.88) / 0.12, 0, 1) : 1;

          fl.trail.push({ x: pos.x, y: pos.y });
          if (fl.trail.length > 11) fl.trail.shift();

          // Glowing aerodynamic wind trail behind the file icon
          if (fl.trail.length > 1) {
            ctx.save();
            ctx.lineCap = 'round';
            for (let ti = 1; ti < fl.trail.length; ti++) {
              const frac = ti / (fl.trail.length - 1);
              ctx.strokeStyle = `${accent.bright} ${(frac * frac * 0.45 * alpha).toFixed(3)})`;
              ctx.lineWidth = Math.max(1.2, frac * sz * 0.28);
              ctx.beginPath();
              ctx.moveTo(fl.trail[ti - 1].x, fl.trail[ti - 1].y);
              ctx.lineTo(fl.trail[ti].x, fl.trail[ti].y);
              ctx.stroke();
            }
            ctx.restore();
          }

          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.translate(pos.x, pos.y);
          ctx.rotate(angle);
          ctx.scale(stretch, 1 / Math.sqrt(stretch));
          ctx.rotate(-angle + rawP * 0.65 * fl.swirlSign);
          ctx.shadowColor = `${accent.glow} 0.45)`;
          ctx.shadowBlur = 14;
          if (fl.img) {
            ctx.drawImage(fl.img, -sz / 2, -sz / 2, sz, sz);
          } else {
            drawFallbackItemIcon(0, 0, sz, fl.item.isDir);
          }
          ctx.restore();
        }
      }

      // 4. Draw Enlarged Hero Recycle Bin Spotlight (with vacuum tremble & gulp pulse!)
      ctx.save();
      const trembleX = vacuumPower * Math.sin(elapsed * 0.068) * 1.6;
      const trembleY = vacuumPower * Math.cos(elapsed * 0.055) * 1.4;
      const gulpScaleX = 1 + Math.sin(Math.min(1, gulpEnergy) * Math.PI) * 0.17;
      const gulpScaleY = 1 - Math.sin(Math.min(1, gulpEnergy) * Math.PI) * 0.12 + vacuumPower * 0.03 * Math.sin(elapsed * 0.02);
      const drivesCenterX = driveNodes.reduce((s, d) => s + d.x, 0) / driveNodes.length;
      binTilt = vacuumPower * clamp((drivesCenterX - binX) / 900, -0.14, 0.14);

      // Luminous spotlight halo behind enlarged Recycle Bin
      if (binSpotlight > 0.02) {
        const haloR = binSize * (0.98 + gulpEnergy * 0.16 + vacuumPower * 0.12);
        const halo = ctx.createRadialGradient(binX, binY, binSize * 0.12, binX, binY, haloR);
        halo.addColorStop(0, `${accent.bright} ${(0.52 * binSpotlight).toFixed(3)})`);
        halo.addColorStop(0.48, `${accent.glow} ${(0.34 * binSpotlight).toFixed(3)})`);
        halo.addColorStop(1, `${accent.glow} 0)`);
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(binX, binY, haloR, 0, Math.PI * 2);
        ctx.fill();

        // Frosted glass circular spotlight pedestal ring
        ctx.strokeStyle = `${accent.bright} ${(0.42 * binSpotlight + gulpEnergy * 0.35).toFixed(3)})`;
        ctx.lineWidth = 1.8 + gulpEnergy * 1.4;
        ctx.beginPath();
        ctx.arc(binX, binY, binSize * 0.66 + gulpEnergy * 10, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Draw the Hero Recycle Bin icon itself (switches to Full icon once first file is swallowed!)
      ctx.translate(binX + trembleX, binY + trembleY);
      ctx.rotate(binTilt);
      ctx.scale(gulpScaleX, gulpScaleY);
      ctx.shadowColor = `${accent.glow} ${(0.48 * binSpotlight).toFixed(3)})`;
      ctx.shadowBlur = 24 * binSpotlight;
      ctx.shadowOffsetY = 8 * binSpotlight;

      const activeBinImg = (!permanent && absorbedCount > 0 && trashFullImg) ? trashFullImg : trashImg;
      if (activeBinImg) {
        ctx.drawImage(activeBinImg, -binSize / 2, -binSize / 2, binSize, binSize);
      } else {
        drawFallbackTrashIcon(0, 0, binSize);
      }
      ctx.restore();

      // 5. Draw Impact Sparkles around Recycle Bin Mouth
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        sp.x += sp.vx;
        sp.y += sp.vy;
        sp.vy += 0.08;
        sp.life -= dt * 0.0028;
        if (sp.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.fillStyle = `${accent.bright} ${clamp(sp.life, 0, 1).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.r * sp.life, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 6. Sleek Translucent Status Pill under Hero Recycle Bin while active
      if (binSpotlight > 0.35 && elapsed < binReturnStartAt + 80) {
        const pillAlpha = clamp((binSpotlight - 0.35) / 0.65, 0, 1);
        const shownDone = flights.length > 0
          ? Math.min(totalItemCount, Math.round((absorbedCount / flights.length) * totalItemCount))
          : totalItemCount;
        const label = permanent
          ? (shownDone >= totalItemCount ? `已永久清除 ${totalItemCount} 项` : `正在永久清除 ${shownDone} / ${totalItemCount}`)
          : (shownDone >= totalItemCount ? `已吸入回收站 ${totalItemCount} 项` : `正在吸入 ${shownDone} / ${totalItemCount}`);

        ctx.save();
        ctx.globalAlpha = pillAlpha;
        ctx.font = '600 12px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        const tw = ctx.measureText(label).width;
        const pw = tw + 26;
        const ph = 26;
        const px = binX - pw / 2;
        const py = binY + binSize * 0.54 + 8;

        roundedRectPath(ctx, px, py, pw, ph, 13);
        ctx.shadowColor = 'rgba(12, 24, 48, 0.22)';
        ctx.shadowBlur = 12;
        ctx.shadowOffsetY = 3;
        ctx.fillStyle = permanent
          ? '#be123c'
          : (isLight ? '#f2f7ff' : '#182438');
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = permanent ? 'rgba(255, 200, 210, 0.75)' : `${accent.glow} 0.58)`;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.fillStyle = permanent ? '#ffffff' : (isLight ? '#12243b' : '#f4f8ff');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, binX, py + ph / 2 + 0.5);
        ctx.restore();
      }

      if (elapsed < totalMs) {
        vacuumRafId = requestAnimationFrame(tick);
      } else {
        vacuumRafId = 0;
        ctx.clearRect(0, 0, vw, vh);
        if (!sentTouchdown) {
          sentTouchdown = true;
          window.fxAPI.notifyPhase(runId, 'vacuum-dock-touchdown');
        }
        window.fxAPI.notifyDone(runId);
        scheduleVramRelease(4000);
      }
    }

    vacuumRafId = requestAnimationFrame(tick);
  }

  function runGpuWarmup() {
    if (windowRafId || vacuumRafId || activeWindowRuns.size > 0) return;
    const { w: vw, h: vh } = syncCanvas();
    const dummy = document.createElement('canvas');
    dummy.width = 64;
    dummy.height = 64;
    const dctx = dummy.getContext('2d');
    dctx.fillStyle = '#d8e8ff';
    dctx.fillRect(0, 0, 64, 64);

    // Run 2 invisible warmup frames to pre-allocate VRAM backing store & pre-compile Skia shaders
    requestAnimationFrame(() => {
      if (windowRafId || vacuumRafId || activeWindowRuns.size > 0) return;
      ctx.clearRect(0, 0, vw, vh);
      drawLiquidOrb(vw * 0.5, vh * 0.5, 56, 56, 28, 1, dummy, dummy, 0.2, 1.15, 0.002);
      drawLiquidOrb(vw * 0.5, vh * 0.5, vw * 0.65, vh * 0.65, 14, 0.35, dummy, dummy, 0, 1, 0.002);
      drawCometTrail([{ x: vw * 0.4, y: vh * 0.4 }, { x: vw * 0.5, y: vh * 0.6 }]);
      drawMergeImpact(vw * 0.5, vh - 46, 0.5, 52);
      requestAnimationFrame(() => {
        if (!windowRafId && !vacuumRafId && activeWindowRuns.size === 0) ctx.clearRect(0, 0, vw, vh);
        window.fxAPI.notifyWarmupDone?.();
        scheduleVramRelease(1800);
      });
    });
  }

  window.fxAPI.onPrewarmSnap?.(({ hwnd, snapDataUrl } = {}) => {
    if (!hwnd || !snapDataUrl) return;
    const entry = {
      hwnd,
      img: null,
      ts: Date.now(),
      promise: loadImg(snapDataUrl, { cache: false, timeoutMs: 160 }),
    };
    entry.promise.then((img) => {
      if (prewarmedSnap === entry) entry.img = img;
    });
    prewarmedSnap = entry;
  });

  window.fxAPI.onWarmup?.(runGpuWarmup);
  window.fxAPI.onCancel?.(({ runIds = [] } = {}) => {
    for (const id of runIds) {
      cancelledRunIds.add(id);
      activeWindowRuns.delete(id);
    }
    if (activeWindowRuns.size === 0 && windowRafId) {
      cancelAnimationFrame(windowRafId);
      windowRafId = 0;
      if (!vacuumRafId) {
        const { w: vw, h: vh } = syncCanvas();
        ctx.clearRect(0, 0, vw, vh);
        scheduleVramRelease(4000);
      }
    }
  });

  window.fxAPI.onPlay((payload) => {
    if (payload && payload.mode === 'vacuum') {
      playVacuumAnimation(payload);
    } else {
      playAnimation(payload);
    }
  });
})();
