// The layout uses CSS pixels (including at fractional Windows scaling).
const Shelves = (() => {
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const motion = () => !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ease = 'cubic-bezier(.22,.82,.23,1)';
  const px = n => Math.round(n) + 'px';

  function layout(boxes, cfg, page) {
    const w = innerWidth, h = innerHeight;
    const edge = Math.round(clamp(w * .019, 14, 46));
    const gap = Math.round(clamp(h * .018, 12, 24));
    const room = h - edge - (cfg.dock.visible ? Math.max(cfg.dock.iconSize + 52, 104) : edge);
    const width = Math.round(Math.min(clamp(.236 * w, 296, 464), (w - edge * 2 - gap) / 2));
    const cols = width >= 398 ? 5 : width < 283 ? 3 : 4;
    const header = h < 720 ? 43 : 52;
    const cell = Math.round(clamp((width - 20) / cols * 1.02, 64, 86));
    const perSide = Math.max(1, Math.floor((room + gap) / (header + cell + 12 + gap)));
    const capacity = Math.min(perSide, 4) * 2;
    const pages = Math.ceil(boxes.length / capacity);
    page = clamp(page, 0, Math.max(0, pages - 1));
    const visible = boxes.slice(page * capacity, (page + 1) * capacity);
    const left = Math.max(1, visible.length === 3 ? 2 : Math.ceil(visible.length / 2));
    const result = [];
    [visible.slice(0, left), visible.slice(left)].forEach((stack, side) => {
      let y = edge;
      const fixed = header + 12;
      const budget = Math.floor((room + gap - (fixed + gap) * stack.length) / cell);
      const desired = stack.map(b => clamp(Math.ceil(b.items.length / cols), 1, side ? 4 : 6));
      const rows = stack.map(() => 1);
      for (let i = stack.length; i < budget; i++) {
        let best = -1, score = 0;
        desired.forEach((n, j) => {
          if (n > rows[j] && n / rows[j] > score) {
            best = j;
            score = n / rows[j];
          }
        });
        if (best < 0) break;
        rows[best]++;
      }
      stack.forEach((box, i) => {
        const height = fixed + rows[i] * cell;
        const saved = cfg.layoutMode === 'free' && cfg.boxPositions?.[box.id];
        const x = side ? w - edge - width : edge;
        const pos = saved && Number.isFinite(saved.u) && Number.isFinite(saved.v);
        result.push({ box, width, height, cell, cols, header,
          x: pos ? clamp(saved.u * (w - width), 0, w - width) : x,
          y: pos ? clamp(saved.v * (h - height), 0, h - height) : y });
        y += height + gap;
      });
    });
    return { result, page, pages, capacity };
  }

  function place(el, x, y) {
    el.style.left = px(x);
    el.style.top = px(y);
    el.style.setProperty('--sample-x', px(38 - x));
    el.style.setProperty('--sample-y', px(38 - y));
  }

  function drag(el, hooks) {
    el.querySelector('.box-header').addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const id = e.pointerId;
      const x = el.offsetLeft, y = el.offsetTop;
      const w = innerWidth - el.offsetWidth, h = innerHeight - el.offsetHeight;
      let moving = false;
      let lastX=e.clientX,lastY=e.clientY;
      const move = p => {
        const dx = p.clientX - e.clientX, dy = p.clientY - e.clientY;
        if (!moving && Math.hypot(dx, dy) < 5) return;
        if (!moving) {
          moving = true;
          el.setPointerCapture(id);
          el.classList.add('dragging');
          hooks.start();
        }
        if(Liquid.movement()){
          el.style.setProperty('--rx',clamp((lastY-p.clientY)*.18,-5,5)+'deg');
          el.style.setProperty('--ry',clamp((p.clientX-lastX)*.18,-6,6)+'deg');
          lastX=p.clientX;lastY=p.clientY;
        }
        place(el, clamp(x + dx, 6, w - 6), clamp(y + dy, 6, h - 6));
      };
      const end = p => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
        window.removeEventListener('blur', end);
        if (!moving) return;
        el.classList.remove('dragging');
        el.style.removeProperty('--rx');
        el.style.removeProperty('--ry');
        el.dataset.moved = 'true';
        setTimeout(() => delete el.dataset.moved, 0);
        if (p.type !== 'pointerup') place(el, x, y);
        Liquid.contrast(el);
        hooks.end({ u: el.offsetLeft / Math.max(1, w), v: el.offsetTop / Math.max(1, h) });
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
      window.addEventListener('blur', end);
    });
  }

  function indexOrigins(points) {
    const byName = new Map();
    for (const point of points) {
      const key = point.name.toLowerCase();
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(point);
    }
    return (item, index) => {
      const names = [item.fileName, item.name, item.fileName.replace(/\.[^.]+$/, '')];
      for (const name of names) {
        const hit = byName.get(name.toLowerCase())?.shift();
        if (hit) return { x: clamp(hit.x, 18, innerWidth - 18), y: clamp(hit.y, 18, innerHeight - 18) };
      }
      const rows = Math.max(1, Math.floor((innerHeight - 65) / 86));
      return { x: 42 + (Math.floor(index / rows) * 76) % (innerWidth - 70), y: 42 + index % rows * 86 };
    };
  }

  // Each on-screen item lands in its own cell. Batch all layout reads before DOM writes,
  // cap simultaneous flying ghosts, and animate only compositor-friendly opacity/transform
  // so cold-start gather animation stays locked at 60/120 FPS with zero stutter!
  function gather(container, boxes, points, done) {
    if (!motion()) { done(); return () => {}; }
    const findPoint = indexOrigins(points);
    const boxEls = Array.from(container.children);
    if (!boxEls.length) { done(); return () => {}; }

    // Phase 1: Batch ALL DOM geometry reads BEFORE any DOM mutation (zero layout thrashing!)
    const jobs = [];
    const boxMeta = [];
    for (const el of boxEls) {
      const box = boxes.find(b => b.id === el.dataset.boxId);
      const numEl = el.querySelector('.number');
      boxMeta.push({ el, numEl });
      if (!box || !box.items.length) continue;
      const counter = numEl.getBoundingClientRect();
      const clip = el.querySelector('.shelf-grid').getBoundingClientRect();
      const tiles = el.querySelectorAll('.shelf-item');
      box.items.forEach((item, i) => {
        const tile = tiles[i];
        if (!tile) return;
        const image = tile.querySelector('img');
        if (!image) return;
        const r = image.getBoundingClientRect();
        const visible = r.top >= clip.top && r.bottom <= clip.bottom;
        jobs.push({ image, tile, item, visible, target: visible ? r : counter });
      });
    }

    // Phase 2: Cap concurrent flying icon ghosts to 36 evenly-sampled flights to keep GPU butter-smooth
    const MAX_GHOSTS = 36;
    const ghostStride = Math.max(1, Math.ceil(jobs.length / MAX_GHOSTS));
    const layer = document.createElement('div');
    layer.className = 'flights';
    const frag = document.createDocumentFragment();
    const flightSpecs = [];

    jobs.forEach((job, index) => {
      const from = findPoint(job.item, index);
      const spawnGhost = (index % ghostStride === 0);
      const delay = 120 + Math.round(index / Math.max(1, jobs.length - 1) * 580);
      const dx = job.target.left + job.target.width / 2 - from.x;
      const dy = job.target.top + job.target.height / 2 - from.y;
      const duration = 500 + Math.min(220, Math.hypot(dx, dy) * .14);

      let ghost = null;
      if (spawnGhost) {
        ghost = document.createElement('img');
        ghost.src = job.image.currentSrc || job.image.src;
        ghost.alt = '';
        ghost.decoding = 'sync';
        frag.append(ghost);
      }
      flightSpecs.push({ job, ghost, from, dx, dy, delay, duration });
    });

    layer.append(frag);
    document.body.append(layer);

    const animations = [];
    let timer, finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      layer.remove();
      for (const animation of animations) {
        try { animation.cancel(); } catch {}
      }
      done();
    }
    const play = (el, frames, duration, delay = 0, easing = ease) => {
      if (!el) return;
      animations.push(el.animate(frames, { duration, delay, easing, fill: 'both' }));
    };

    let maxEnd = 700;
    flightSpecs.forEach(({ job, ghost, from, dx, dy, delay, duration }) => {
      if (ghost) {
        const arc = Math.min(115, Math.hypot(dx, dy) * .22 + 16);
        const lift = from.y < 125 ? arc : -arc;
        const transform = (t, rise, scale) =>
          'translate3d(' + px(from.x - 20 + dx * t) + ',' + px(from.y - 20 + dy * t + rise) + ',0) scale(' + scale + ')';
        play(ghost, [
          { transform: transform(0, 0, 1), opacity: 0.95 },
          { transform: transform(.42, lift, job.visible ? 1.06 : .82), opacity: 1, offset: .42 },
          { transform: transform(1, 0, job.visible ? job.target.width / 40 : .15), opacity: job.visible ? .88 : 0 }
        ], duration, delay, 'cubic-bezier(.36,.04,.18,1)');
        maxEnd = Math.max(maxEnd, delay + duration);
      }
      if (job.visible) {
        const tileDelay = delay + Math.max(80, duration - 140);
        play(job.tile, [
          { opacity: 0, transform: 'translate3d(0, 6px, 0) scale(.88)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
        ], 260, tileDelay);
        maxEnd = Math.max(maxEnd, tileDelay + 260);
      }
    });

    // Pure GPU translate+opacity entrance on boxes (avoid scaling blurred 2K/4K .sample layers!)
    boxMeta.forEach(({ el, numEl }, i) => {
      play(el, [
        { opacity: 0, transform: 'translate3d(0, 12px, 0)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' }
      ], 420, 60 + i * 50);
      play(numEl, [
        { transform: 'scale(1)' },
        { transform: 'scale(1.22)' },
        { transform: 'scale(1)' }
      ], 300, 620 + i * 110);
    });

    timer = setTimeout(finish, Math.min(1850, maxEnd + 60));
    return finish;
  }
  /**
   * Smoothly glide background category boxes back in from their nearest screen edge
   * after closing an expanded category or modal dialog.
   */
  function revealFromEdges(container, anchorBoxId, done, extraBottomEl) {
    if (!motion()) { done(); return () => {}; }
    const children = Array.from(container.children);
    if (!children.length && !extraBottomEl) { done(); return () => {}; }

    const animations = [];
    let timer;
    let finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      for (const anim of animations) {
        try { anim.cancel(); } catch {}
      }
      done();
    }

    let leftOrder = 0;
    let rightOrder = 0;
    let maxEnd = 220;

    if (extraBottomEl && !extraBottomEl.classList.contains('hidden')) {
      const dur = 400;
      animations.push(
        extraBottomEl.animate(
          [
            { opacity: 0, transform: 'translate3d(0, 56px, 0) scale(0.96)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          ],
          { duration: dur, delay: 40, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' }
        )
      );
      maxEnd = Math.max(maxEnd, dur + 40);
    }

    for (const el of children) {
      const boxId = el.dataset.boxId;
      if (anchorBoxId && boxId === anchorBoxId) {
        // The box that just contracted back from center settles gently in place
        const dur = 190;
        animations.push(
          el.animate(
            [
              { opacity: 0.42, transform: 'scale(0.985)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            { duration: dur, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' }
          )
        );
        maxEnd = Math.max(maxEnd, dur);
        continue;
      }

      const left = el.offsetLeft;
      const width = el.offsetWidth || 320;
      const onLeft = left + width / 2 < innerWidth / 2;
      const order = onLeft ? leftOrder++ : rightOrder++;
      const distToEdge = onLeft ? left + width + 28 : innerWidth - left + 28;
      const travel = Math.min(distToEdge, width + 140);
      const startX = onLeft ? -travel : travel;
      const delay = order * 55;
      const dur = 430;

      animations.push(
        el.animate(
          [
            { opacity: 0, transform: `translate3d(${px(startX)}, 0, 0) scale(0.96)` },
            { opacity: 0.92, transform: `translate3d(${px(startX * 0.08)}, 0, 0) scale(0.996)`, offset: 0.68 },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          ],
          { duration: dur, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' }
        )
      );
      maxEnd = Math.max(maxEnd, delay + dur);
    }

    timer = setTimeout(finish, maxEnd + 24);
    return finish;
  }

  /**
   * Edge-tucked layout for "半隐藏" (edge-peek) mode:
   * Embeds all category boxes cleanly along the left & right screen edges
   * with zero overlap so only a slim labeled frosted tab peeks out until hovered.
   */
  function edgeLayout(boxes, cfg, requestedPage = 0) {
    const w = innerWidth, h = innerHeight;
    const topEdge = Math.round(clamp(h * 0.036, 18, 42));
    const gap = Math.round(clamp(h * 0.016, 10, 18));
    const bottomReserve = cfg.dock?.visible ? Math.max((cfg.dock.iconSize || 52) + 54, 106) : topEdge;
    const room = Math.max(220, h - topEdge - bottomReserve);
    const width = Math.round(clamp(0.24 * w, 300, 420));
    const cols = width >= 372 ? 4 : 3;
    const header = h < 720 ? 44 : 50;
    const cell = Math.round(clamp((width - 22) / cols * 1.02, 62, 80));

    // Reserve one full icon row and the header even on short or scaled screens.
    const perSide = clamp(Math.floor((room + gap) / (header + 14 + cell + gap)), 1, 5);
    const capacity = 2 * perSide;
    const pages = Math.max(1, Math.ceil(boxes.length / capacity));
    const page = clamp(requestedPage, 0, pages - 1);
    const visible = boxes.slice(page * capacity, (page + 1) * capacity);
    const leftCount = visible.length === 1 ? 1 : Math.ceil(visible.length / 2);
    const result = [];

    [visible.slice(0, leftCount), visible.slice(leftCount)].forEach((stack, side) => {
      if (!stack.length) return;
      const fixed = header + 14;
      const minBoxH = Math.min(148, Math.floor((room - gap * Math.max(0, stack.length - 1)) / stack.length));
      const desired = stack.map((b) => clamp(Math.ceil(Math.max(1, b.items.length) / cols), 1, 4));
      const rows = stack.map(() => 1);
      const maxPerBoxH = Math.floor((room - gap * Math.max(0, stack.length - 1)) / stack.length);

      let totalH = stack.reduce((sum, _, i) => sum + Math.max(minBoxH, fixed + rows[i] * cell), 0) + gap * (stack.length - 1);
      for (let guard = 0; guard < 16; guard++) {
        let best = -1, score = 0;
        desired.forEach((d, i) => {
          const curH = Math.max(minBoxH, fixed + rows[i] * cell);
          const nextH = Math.max(minBoxH, fixed + (rows[i] + 1) * cell);
          if (d > rows[i] && totalH + (nextH - curH) <= room && d / rows[i] > score) {
            best = i;
            score = d / rows[i];
          }
        });
        if (best < 0) break;
        const curH = Math.max(minBoxH, fixed + rows[best] * cell);
        rows[best]++;
        const nextH = Math.max(minBoxH, fixed + rows[best] * cell);
        totalH += (nextH - curH);
      }

      // Vertically center the stack along the screen edge for balanced visual symmetry
      const finalHeights = stack.map((_, i) => clamp(Math.max(minBoxH, fixed + rows[i] * cell), 108, Math.max(120, Math.min(room, maxPerBoxH + cell * 2))));
      const stackTotal = finalHeights.reduce((a, b) => a + b, 0) + gap * Math.max(0, stack.length - 1);
      let y = Math.round(topEdge + Math.max(0, (room - stackTotal) * 0.36));

      stack.forEach((box, i) => {
        const height = finalHeights[i];
        const x = side ? w - width : 0;
        result.push({
          box,
          width,
          height,
          cell,
          cols,
          header,
          x,
          y,
          edgeSide: side ? 'right' : 'left',
        });
        y += height + gap;
      });
    });

    return { result, page, pages, capacity };
  }

  return { layout, edgeLayout, place, drag, gather, revealFromEdges, motion };
})();
