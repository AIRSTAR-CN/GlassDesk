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
    el.style.setProperty('--sample-x', px(-x - 38));
    el.style.setProperty('--sample-y', px(-y - 38));
  }

  function drag(el, hooks) {
    el.querySelector('.box-header').addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const id = e.pointerId;
      const x = el.offsetLeft, y = el.offsetTop;
      const w = innerWidth - el.offsetWidth, h = innerHeight - el.offsetHeight;
      let moving = false;
      const move = p => {
        const dx = p.clientX - e.clientX, dy = p.clientY - e.clientY;
        if (!moving && Math.hypot(dx, dy) < 5) return;
        if (!moving) {
          moving = true;
          el.setPointerCapture(id);
          el.classList.add('dragging');
          hooks.start();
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
        el.dataset.moved = 'true';
        setTimeout(() => delete el.dataset.moved, 0);
        if (p.type !== 'pointerup') place(el, x, y);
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

  // Each on-screen item lands in its own cell. Offscreen rows fold into
  // their group count. Limit transient layers on very large desktops.
  function gather(container, boxes, points, done) {
    if (!motion()) { done(); return () => {}; }
    const findPoint = indexOrigins(points);
    const layer = document.createElement('div');
    layer.className = 'flights';
    document.body.append(layer);
    const animations = [];
    let timer, finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      layer.remove();
      for (const animation of animations) animation.cancel();
      done();
    }
    const play = (el, frames, duration, delay = 0, easing = ease) => {
      animations.push(el.animate(frames, { duration, delay, easing, fill: 'both' }));
    };

    const jobs = [];
    for (const el of container.children) {
      const box = boxes.find(b => b.id === el.dataset.boxId);
      if (!box || !box.items.length) continue;
      const counter = el.querySelector('.number').getBoundingClientRect();
      const clip = el.querySelector('.shelf-grid').getBoundingClientRect();
      const tiles = el.querySelectorAll('.shelf-item');
      box.items.forEach((item, i) => {
        const tile = tiles[i];
        if (!tile) return;
        const image = tile.querySelector('img');
        if (!image) return;
        const r = image.getBoundingClientRect();
        const visible = r.top >= clip.top && r.bottom <= clip.bottom;
        jobs.push({ image, tile, item, visible, target: visible ? r : counter, i });
      });
    }
    const stride = Math.max(1, Math.ceil(jobs.filter(j => !j.visible).length / 128));
    jobs.forEach(({ image, tile, item, visible, target, i }, index) => {
      const from = findPoint(item, index);
      if (!visible && i % stride !== 0) return;
      const ghost = image.cloneNode();
      ghost.loading = 'eager';
      layer.append(ghost);
      const dx = target.left + target.width / 2 - from.x;
      const dy = target.top + target.height / 2 - from.y;
      const arc = Math.min(140, Math.hypot(dx, dy) * .24 + 18);
      const lift = from.y < 125 ? arc : -arc;
      const transform = (t, rise, scale) =>
        'translate3d(' + px(from.x - 20 + dx * t) + ',' + px(from.y - 20 + dy * t + rise) + ',0) scale(' + scale + ')';
      const delay = 230 + Math.round(index / Math.max(1, jobs.length - 1) * 940);
      const duration = 650 + Math.min(290, Math.hypot(dx, dy) * .18);
      play(ghost, [
        { transform: transform(0, 0, 1), opacity: 1 },
        { transform: transform(.38, lift, visible ? 1.09 : .84), opacity: 1, offset: .38 },
        { transform: transform(.82, lift * .55, visible ? 1 : .57), opacity: .98, offset: .82 },
        { transform: transform(1, 0, visible ? target.width / 40 : .1), opacity: visible ? .86 : 0 }
      ], duration, delay, 'cubic-bezier(.42,.02,.16,1)');
      if (visible) play(tile, [
        { opacity: 0, transform: 'scale(.84)' }, { opacity: 1, transform: 'scale(1.08)', offset: .55 },
        { opacity: 1, transform: 'scale(1)' }
      ], 310, delay + duration - 145);
    });
    Array.from(container.children).forEach((el, i) => {
      play(el, [{ opacity: 0, transform: 'scale(.93) translateY(12px)' }, { opacity: 1, transform: 'none' }], 500, 110 + i * 65);
      play(el.querySelector('.number'), [{ transform: 'scale(1)' }, { transform: 'scale(1.3)' },
        { transform: 'scale(1)' }], 350, 840 + i * 200);
    });
    timer = setTimeout(finish, 2370);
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

  return { layout, place, drag, gather, revealFromEdges, motion };
})();
