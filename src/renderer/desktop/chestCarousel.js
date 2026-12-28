/**
 * ChestCarousel — Dock "文件管理集" chest-open ("吐出来") 3-card horizontal shelf browser.
 * - Ejects category boxes out of the Dock chest icon with parabolic spring physics
 * - Strictly displays 3 category boxes at a time in a sleek frosted horizontal viewport
 * - Supports mouse wheel, trackpad swipe, horizontal mouse drag, edge chevrons, dots, and ←/→ keys
 * - Click anywhere outside (desktop empty space or another app) or press Esc to suck back into the chest
 */
const ChestCarousel = (() => {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function create(opts) {
    const {
      stageEl,
      burstEl,
      trayWrapEl,
      viewportEl,
      trackEl,
      prevBtn,
      nextBtn,
      pagerEl,
      dotsEl,
      hintEl,
      categorySvgs,
      fallbackIcon,
      escapeHtml,
      motion,
      getScan,
      getConfig,
      onOpenItem,
      onItemContextMenu,
      onBoxMenu,
      onExpandBox,
      onNewBox,
      onStateChange,
      onHideContextMenu,
      isMenuOpen,
    } = opts;

    const VISIBLE_SLOTS = 3;
    const CARD_GAP = 20;

    let openFlag = false;
    let closingFlag = false;
    let origin = { x: Math.round(innerWidth * 0.62), y: innerHeight - 46, size: 52 };
    let cardW = 320;
    let cardH = 380;
    let step = cardW + CARD_GAP;
    let maxOffset = 0;
    let currentOffset = 0;
    let targetOffset = 0;
    let animRaf = 0;
    let lastRafTime = 0;
    let snapTimer = null;
    let boxCount = 0;
    let activeCardAnims = [];
    let lastUiStateKey = '';

    // Drag-to-slide state
    let dragState = null;

    function cancelCardAnims() {
      for (const a of activeCardAnims) {
        try { a.cancel(); } catch {}
      }
      activeCardAnims = [];
    }

    function computeGeometry() {
      const cfg = getConfig() || {};
      const boxes = getScan()?.boxes || [];
      boxCount = boxes.length;
      const shownSlots = Math.min(VISIBLE_SLOTS, Math.max(1, boxCount));
      const sideAllowance = boxCount > VISIBLE_SLOTS ? 176 : 96;
      const maxPerCard = Math.floor((innerWidth - sideAllowance - CARD_GAP * (shownSlots - 1)) / shownSlots);
      cardW = clamp(maxPerCard, 250, 356);
      const dockReserve = cfg.dock?.visible ? Math.max((cfg.dock.iconSize || 52) + 86, 136) : 56;
      const availH = Math.max(300, innerHeight - dockReserve - 88);
      cardH = clamp(Math.round(Math.min(innerHeight * 0.50, availH)), 300, 446);
      step = cardW + CARD_GAP;
      const vpW = shownSlots * cardW + Math.max(0, shownSlots - 1) * CARD_GAP + 36;

      viewportEl.style.width = vpW + 'px';
      viewportEl.style.height = (cardH + 36) + 'px';
      stageEl.style.setProperty('--chest-card-w', cardW + 'px');
      stageEl.style.setProperty('--chest-card-h', cardH + 'px');
      stageEl.style.setProperty('--chest-gap', CARD_GAP + 'px');
      stageEl.style.setProperty('--chest-bottom', dockReserve + 'px');

      maxOffset = Math.max(0, (boxCount - VISIBLE_SLOTS) * step);
      currentOffset = clamp(currentOffset, 0, maxOffset);
      targetOffset = clamp(targetOffset, 0, maxOffset);
    }

    function applyTrackTransform(forceUi = false) {
      trackEl.style.transform = `translate3d(${(-currentOffset).toFixed(2)}px, 0, 0)`;

      // Only mutate DOM buttons/dots/text when discrete UI state actually changes (zero per-frame layout!)
      const hasOverflow = maxOffset > 2;
      const prevDis = currentOffset <= 2;
      const nextDis = currentOffset >= maxOffset - 2;
      const maxIdx = Math.max(0, boxCount - VISIBLE_SLOTS);
      const activeIdx = maxOffset > 0 ? clamp(Math.round(targetOffset / step), 0, maxIdx) : 0;
      const uiKey = `${hasOverflow ? 1 : 0}|${prevDis ? 1 : 0}|${nextDis ? 1 : 0}|${activeIdx}|${boxCount}`;
      if (!forceUi && uiKey === lastUiStateKey) return;
      lastUiStateKey = uiKey;

      prevBtn.classList.toggle('hidden', !hasOverflow);
      nextBtn.classList.toggle('hidden', !hasOverflow);
      prevBtn.disabled = prevDis;
      nextBtn.disabled = nextDis;
      updatePagerUI(activeIdx, maxIdx);
    }

    function tickScroll(now) {
      animRaf = 0;
      const dt = lastRafTime ? clamp(now - lastRafTime, 4, 48) : 16.67;
      lastRafTime = now;
      const diff = targetOffset - currentOffset;
      if (Math.abs(diff) < 0.35) {
        currentOffset = targetOffset;
        lastRafTime = 0;
        applyTrackTransform();
        return;
      }
      // Frame-rate independent Apple-style critically-damped glide (buttery at 60/120/144/165Hz)
      const alpha = 1 - Math.exp(-dt / 76);
      currentOffset += diff * alpha;
      applyTrackTransform();
      animRaf = requestAnimationFrame(tickScroll);
    }

    function kickScroll() {
      if (!animRaf) {
        lastRafTime = 0;
        animRaf = requestAnimationFrame(tickScroll);
      }
    }

    function slideBy(deltaPx, scheduleSnap = true) {
      if (maxOffset <= 0) return;
      targetOffset = clamp(targetOffset + deltaPx, 0, maxOffset);
      kickScroll();
      if (scheduleSnap) {
        clearTimeout(snapTimer);
        snapTimer = setTimeout(() => snapToNearest(), 180);
      }
    }

    function snapToNearest(overrideIndex = null) {
      clearTimeout(snapTimer);
      if (maxOffset <= 0) {
        targetOffset = 0;
        kickScroll();
        return;
      }
      const maxIdx = Math.max(0, boxCount - VISIBLE_SLOTS);
      const idx = overrideIndex !== null
        ? clamp(overrideIndex, 0, maxIdx)
        : clamp(Math.round(targetOffset / step), 0, maxIdx);
      targetOffset = idx * step;
      kickScroll();
    }

    function stepByCards(dir) {
      if (maxOffset <= 0) return;
      clearTimeout(snapTimer);
      const maxIdx = Math.max(0, boxCount - VISIBLE_SLOTS);
      const baseIdx = Math.round(targetOffset / step);
      snapToNearest(clamp(baseIdx + dir, 0, maxIdx));
    }

    function updatePagerUI(activeIdx, maxIdx) {
      const startNum = boxCount > 0 ? activeIdx + 1 : 0;
      const endNum = Math.min(boxCount, activeIdx + VISIBLE_SLOTS);

      if (boxCount <= VISIBLE_SLOTS) {
        dotsEl.innerHTML = '';
        hintEl.textContent = boxCount > 0
          ? `共 ${boxCount} 个分类 · 点击空白处收起`
          : '暂无分类 · 点击空白处收起';
        return;
      }

      const dotCount = maxIdx + 1;
      if (dotsEl.childElementCount !== dotCount) {
        dotsEl.replaceChildren();
        for (let i = 0; i < dotCount; i++) {
          const dot = document.createElement('button');
          dot.type = 'button';
          dot.className = 'chest-dot';
          dot.setAttribute('aria-label', `切换到第 ${i + 1}-${Math.min(boxCount, i + VISIBLE_SLOTS)} 组`);
          dot.addEventListener('click', (e) => {
            e.stopPropagation();
            snapToNearest(i);
          });
          dotsEl.append(dot);
        }
      }
      Array.from(dotsEl.children).forEach((d, i) => {
        d.classList.toggle('active', i === activeIdx);
      });
      hintEl.textContent = `显示 ${startNum}–${endNum} / ${boxCount} · 滑轮或拖动左右切换 · 点空白处收起`;
    }

    const expandGlyph = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4h4v4M8 16H4v-4m8-4 4-4M4 16l4-4"/></svg>';
    const plusGlyph = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M10 4.5v11M4.5 10h11"/></svg>';
    const dotsGlyph = '<svg viewBox="0 0 20 20" fill="currentColor"><circle cx="4" cy="10" r="1.45"/><circle cx="10" cy="10" r="1.45"/><circle cx="16" cy="10" r="1.45"/></svg>';

    function renderCards() {
      const scan = getScan();
      const cfg = getConfig();
      if (!scan || !cfg) return;
      computeGeometry();

      const prevScrolls = new Map(
        Array.from(trackEl.children, (el) => [el.dataset.boxId, el.querySelector('.shelf-grid')?.scrollTop || 0])
      );

      trackEl.replaceChildren();
      const boxes = scan.boxes || [];
      if (!boxes.length) {
        const empty = document.createElement('div');
        empty.className = 'chest-empty-card interactive-surface';
        empty.innerHTML = '<span>桌面暂无可显示的分类项目</span>';
        trackEl.append(empty);
        applyTrackTransform();
        return;
      }

      const cols = cardW >= 324 ? 4 : 3;
      const cell = Math.round(clamp((cardW - 22) / cols * 1.02, 64, 82));

      boxes.forEach((box) => {
        const card = document.createElement('article');
        card.className = 'glass-box chest-card interactive-surface';
        card.dataset.boxId = box.id;
        card.style.setProperty('--cols', cols);
        card.style.setProperty('--cell', cell + 'px');
        card.style.setProperty('--head', '48px');
        card.style.setProperty('--tint', box.accent || '#4F8BFF');

        // Omit per-card 100vw blurred .sample layer inside carousel so sliding stays pure 120FPS GPU transform!
        card.innerHTML =
          '<div class="box-header chest-card-header">' +
            '<i class="symbol">' + (categorySvgs[box.icon] || categorySvgs.star) + '</i>' +
            '<h2>' + escapeHtml(box.name) + '</h2>' +
            '<span class="number">' + box.items.length + '</span>' +
            '<span class="spacer"></span>' +
            '<button class="add-cat" title="新建自定义分类栏">' + plusGlyph + '</button>' +
            '<button class="more" title="分类管理">' + dotsGlyph + '</button>' +
            '<button class="expand" title="聚焦展开此分类">' + expandGlyph + '</button>' +
          '</div>' +
          '<div class="shelf-grid chest-card-grid"></div>';

        const grid = card.querySelector('.shelf-grid');
        if (!box.items.length) {
          grid.innerHTML = '<span class="box-empty-placeholder">暂无项目</span>';
        } else {
          box.items.forEach((item) => {
            const tile = document.createElement('button');
            tile.type = 'button';
            tile.className = 'shelf-item';
            tile.innerHTML = '<img draggable="false" alt="" src="' + (item.iconUrl || fallbackIcon) + '"><span>' + escapeHtml(item.name) + '</span>';
            tile.addEventListener('click', (e) => {
              e.stopPropagation();
              onHideContextMenu?.();
              if (dragState?.moved) return;
              if ((getConfig()?.singleClickOpen && e.detail === 1) || e.detail === 0) {
                onOpenItem(item);
                close();
              }
            });
            tile.addEventListener('dblclick', (e) => {
              e.stopPropagation();
              if (dragState?.moved) return;
              if (!getConfig()?.singleClickOpen) {
                onOpenItem(item);
                close();
              }
            });
            tile.addEventListener('contextmenu', (e) => {
              e.preventDefault();
              e.stopPropagation();
              onItemContextMenu(e.clientX, e.clientY, item, box);
            });
            grid.append(tile);
          });
        }

        card.querySelector('.add-cat').addEventListener('click', (e) => {
          e.stopPropagation();
          close({ instant: true });
          onNewBox();
        });
        card.querySelector('.expand').addEventListener('click', (e) => {
          e.stopPropagation();
          const rect = card.getBoundingClientRect();
          close({ instant: true });
          onExpandBox(box.id, rect);
        });
        const openMenu = (e) => {
          e.preventDefault();
          e.stopPropagation();
          onBoxMenu(e.clientX, e.clientY, box, card);
        };
        card.querySelector('.more').addEventListener('click', openMenu);
        card.addEventListener('contextmenu', openMenu);

        card.addEventListener('pointermove', (e) => {
          if (animRaf || dragState?.moved) return;
          const r = card.getBoundingClientRect();
          card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
          card.style.setProperty('--my', (e.clientY - r.top) + 'px');
        });

        trackEl.append(card);
        grid.scrollTop = prevScrolls.get(box.id) || 0;
      });

      applyTrackTransform(true);
    }

    function playBurstHalo(isClose = false) {
      if (!motion() || !burstEl) return;
      burstEl.style.left = origin.x + 'px';
      burstEl.style.top = origin.y + 'px';
      burstEl.getAnimations().forEach((a) => a.cancel());
      burstEl.animate(
        isClose
          ? [
              { opacity: 0.65, transform: 'translate(-50%, -50%) scale(1.25)' },
              { opacity: 0, transform: 'translate(-50%, -50%) scale(0.35)' },
            ]
          : [
              { opacity: 0, transform: 'translate(-50%, -50%) scale(0.35)' },
              { opacity: 0.92, transform: 'translate(-50%, -50%) scale(1.18)', offset: 0.36 },
              { opacity: 0, transform: 'translate(-50%, -50%) scale(2.05)' },
            ],
        { duration: isClose ? 240 : 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' }
      );
    }

    function open(nextOrigin) {
      if (closingFlag) return;
      if (nextOrigin && Number.isFinite(nextOrigin.x) && Number.isFinite(nextOrigin.y)) {
        origin = nextOrigin;
      }
      onHideContextMenu?.();
      cancelCardAnims();
      openFlag = true;
      currentOffset = 0;
      targetOffset = 0;
      renderCards();

      stageEl.classList.remove('hidden');
      stageEl.classList.remove('is-closing');
      onStateChange?.(true);

      if (!motion()) {
        stageEl.classList.add('visible');
        return;
      }

      playBurstHalo(false);

      const cards = Array.from(trackEl.children);
      const visibleCards = cards.slice(0, VISIBLE_SLOTS);
      const staggerOrder = visibleCards.length === 3 ? [1, 0, 2] : visibleCards.map((_, i) => i);

      // Measure final resting positions before launching from the Dock chest icon
      const rects = visibleCards.map((c) => c.getBoundingClientRect());

      visibleCards.forEach((card, idx) => {
        const r = rects[idx];
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = origin.x - cx;
        const dy = origin.y - cy;
        const tilt = visibleCards.length === 3 ? (idx === 0 ? -11 : idx === 2 ? 11 : 0) : (idx - 0.5) * 8;
        const orderPos = staggerOrder.indexOf(idx);
        const delay = Math.max(0, orderPos) * 46;

        const anim = card.animate(
          [
            {
              opacity: 0,
              transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.14) rotate(${tilt}deg)`,
              filter: 'blur(3px)',
            },
            {
              opacity: 0.96,
              transform: `translate3d(${(dx * 0.22).toFixed(1)}px, -42px, 0) scale(1.04) rotate(${(tilt * -0.18).toFixed(1)}deg)`,
              filter: 'blur(0px)',
              offset: 0.46,
            },
            {
              opacity: 1,
              transform: 'translate3d(0, 7px, 0) scale(0.992) rotate(0deg)',
              filter: 'blur(0px)',
              offset: 0.78,
            },
            {
              opacity: 1,
              transform: 'translate3d(0, 0, 0) scale(1) rotate(0deg)',
              filter: 'blur(0px)',
            },
          ],
          {
            duration: 510,
            delay,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'backwards',
          }
        );
        activeCardAnims.push(anim);
      });

      const chromeEls = [pagerEl, prevBtn, nextBtn].filter((el) => el && !el.classList.contains('hidden'));
      chromeEls.forEach((el) => {
        activeCardAnims.push(
          el.animate(
            [
              { opacity: 0, transform: 'translateY(14px) scale(0.94)' },
              { opacity: 1, transform: 'translateY(0) scale(1)' },
            ],
            { duration: 300, delay: 140, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' }
          )
        );
      });

      stageEl.classList.add('visible');
    }

    function close({ instant = false } = {}) {
      if (!openFlag) return;
      onHideContextMenu?.();
      clearTimeout(snapTimer);
      if (animRaf) {
        cancelAnimationFrame(animRaf);
        animRaf = 0;
      }

      if (instant || !motion()) {
        cancelCardAnims();
        openFlag = false;
        closingFlag = false;
        stageEl.classList.remove('visible', 'is-closing');
        stageEl.classList.add('hidden');
        onStateChange?.(false);
        return;
      }

      if (closingFlag) return;
      closingFlag = true;
      stageEl.classList.add('is-closing');
      cancelCardAnims();
      playBurstHalo(true);

      const cards = Array.from(trackEl.children);
      const vpRect = viewportEl.getBoundingClientRect();
      const visibleCards = cards.filter((c) => {
        const r = c.getBoundingClientRect();
        return r.right > vpRect.left - 30 && r.left < vpRect.right + 30;
      });

      const anims = [];
      visibleCards.forEach((card, i) => {
        const r = card.getBoundingClientRect();
        const dx = origin.x - (r.left + r.width / 2);
        const dy = origin.y - (r.top + r.height / 2);
        const tilt = visibleCards.length >= 3 ? (i === 0 ? -9 : i === visibleCards.length - 1 ? 9 : 0) : 0;
        const a = card.animate(
          [
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1) rotate(0deg)' },
            { opacity: 0.9, transform: `translate3d(${(dx * 0.25).toFixed(1)}px, -18px, 0) scale(0.84) rotate(${(tilt * 0.4).toFixed(1)}deg)`, offset: 0.28 },
            { opacity: 0, transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.14) rotate(${tilt}deg)` },
          ],
          { duration: 250, delay: i * 18, easing: 'cubic-bezier(0.38, 0.02, 0.68, 1)', fill: 'forwards' }
        );
        anims.push(a);
      });

      [pagerEl, prevBtn, nextBtn].forEach((el) => {
        if (!el || el.classList.contains('hidden')) return;
        anims.push(
          el.animate(
            [{ opacity: 1 }, { opacity: 0, transform: 'translateY(10px)' }],
            { duration: 150, easing: 'ease-in', fill: 'forwards' }
          )
        );
      });
      activeCardAnims = anims;

      const finish = () => {
        cancelCardAnims();
        openFlag = false;
        closingFlag = false;
        stageEl.classList.remove('visible', 'is-closing');
        stageEl.classList.add('hidden');
        onStateChange?.(false);
      };

      const lastAnim = anims[anims.length - 1];
      if (lastAnim) {
        lastAnim.onfinish = finish;
        lastAnim.oncancel = () => {
          if (closingFlag) finish();
        };
      } else {
        finish();
      }
    }

    function toggle(nextOrigin) {
      if (openFlag) close();
      else open(nextOrigin);
    }

    // Mouse wheel / trackpad horizontal & vertical sliding
    stageEl.addEventListener('wheel', (e) => {
      if (!openFlag || closingFlag || maxOffset <= 0) return;

      const absX = Math.abs(e.deltaX);
      const absY = Math.abs(e.deltaY);
      const grid = e.target.closest('.chest-card-grid');

      // If pointer is inside a scrollable card grid and scrolling vertically within bounds, let card scroll
      if (grid && absY > absX && grid.scrollHeight > grid.clientHeight + 2) {
        const atTop = grid.scrollTop <= 1;
        const atBottom = grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 2;
        if ((e.deltaY < 0 && !atTop) || (e.deltaY > 0 && !atBottom)) {
          return;
        }
      }

      e.preventDefault();
      const rawDelta = absX > absY ? e.deltaX : e.deltaY;
      if (Math.abs(rawDelta) >= 55) {
        // Discrete mouse wheel notch: glide smoothly straight to exact next/prev card slot
        // (eliminates 0.82 undershoot + 155ms snap-back double-jerk!)
        stepByCards(Math.sign(rawDelta));
      } else {
        // Precision trackpad / smooth-scroll wheel: continuous glide with gentle settle snap
        slideBy(rawDelta * 1.65, true);
      }
    }, { passive: false });

    // Horizontal drag-swipe with mouse across cards/headers/track
    viewportEl.addEventListener('pointerdown', (e) => {
      if (!openFlag || closingFlag || e.button !== 0 || maxOffset <= 0) return;
      if (e.target.closest('button.add-cat, button.more, button.expand')) return;
      dragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startOffset: targetOffset,
        lastX: e.clientX,
        velocity: 0,
        moved: false,
      };
    });

    window.addEventListener('pointermove', (e) => {
      if (!dragState) return;
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      if (!dragState.moved) {
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.15) return;
        dragState.moved = true;
        viewportEl.classList.add('is-dragging');
        clearTimeout(snapTimer);
        try { viewportEl.setPointerCapture(dragState.pointerId); } catch {}
      }
      dragState.velocity = e.clientX - dragState.lastX;
      dragState.lastX = e.clientX;
      targetOffset = clamp(dragState.startOffset - dx, 0, maxOffset);
      currentOffset = targetOffset;
      applyTrackTransform();
    });

    const endDrag = () => {
      if (!dragState) return;
      const st = dragState;
      dragState = null;
      viewportEl.classList.remove('is-dragging');
      if (st.moved) {
        targetOffset = clamp(targetOffset - st.velocity * 5, 0, maxOffset);
        snapToNearest();
        // Suppress accidental click right after horizontal swipe
        const blockClick = (ev) => {
          ev.stopPropagation();
          ev.preventDefault();
        };
        viewportEl.addEventListener('click', blockClick, { capture: true, once: true });
        setTimeout(() => viewportEl.removeEventListener('click', blockClick, { capture: true }), 60);
      }
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    // Clicking empty desktop space anywhere outside cards/controls immediately closes the chest
    stageEl.addEventListener('pointerdown', (e) => {
      if (!openFlag || closingFlag || e.button !== 0) return;
      if (isMenuOpen?.()) return;
      if (e.target.closest('.chest-card, .chest-nav-btn, .chest-pager, .chest-empty-card')) return;
      close();
    });

    prevBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      stepByCards(-1);
    });
    nextBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      stepByCards(1);
    });

    window.addEventListener('keydown', (e) => {
      if (!openFlag || closingFlag) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepByCards(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepByCards(1);
      }
    });

    window.addEventListener('resize', () => {
      if (!openFlag) return;
      renderCards();
    });

    return {
      open,
      close,
      toggle,
      isOpen: () => openFlag,
      refresh: () => {
        if (openFlag && !closingFlag) renderCards();
      },
    };
  }

  return { create };
})();
