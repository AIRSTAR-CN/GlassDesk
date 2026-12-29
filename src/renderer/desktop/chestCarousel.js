/**
 * ChestCarousel — Dock "文件管理集" 3×3 Cube Grid (8 Perimeter Boxes + 1 Center Radial Turntable).
 *
 * Wave Entrance Choreography (pure GPU transform + opacity, zero rAF loops, zero per-card backdrop-filter):
 *   1. Wave 1 (Bottom 3): Rise straight UP from the Dock bar sequentially (left -> center -> right).
 *   2. Wave 2 (Mid-Left & Mid-Right): Slide horizontally out from the left & right screen edges.
 *   3. Wave 3 (Top 3): Slide straight DOWN from the top screen edge sequentially (left -> center -> right).
 *   4. Wave 4 (Center [1,1]): Frosted Radial Turntable Command Wheel spins & blooms in the center cell.
 *
 * Exact Reverse-Path Return (click empty space / center hub / Esc):
 *   Center wheel retracts -> Top 3 return UP -> Mid-Left/Right return to Left/Right edges ->
 *   Bottom 3 sink straight DOWN into the Dock bar (right -> center -> left) -> DOM freed (0 idle load).
 */
const ChestCarousel = (() => {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const PAGE_CAPACITY = 8; // 8 outer cells of the 3x3 cube around the center turntable

  const WHEEL_ICONS = {
    search: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="9" cy="9" r="5.2"/><path d="M13.2 13.2 16.8 16.8"/></svg>',
    plus: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M10 4.2v11.6M4.2 10h11.6"/></svg>',
    trash: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4.2 6h11.6M7.6 6V4.5a1 1 0 0 1 1-1h2.8a1 1 0 0 1 1 1V6M6 6l.7 9.4a1.5 1.5 0 0 0 1.5 1.4h3.6a1.5 1.5 0 0 0 1.5-1.4L14 6"/></svg>',
    settings: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="2.7"/><path d="M10 3.2v1.6M10 15.2v1.6M3.2 10h1.6M15.2 10h1.6M5.2 5.2l1.1 1.1M13.7 13.7l1.1 1.1M14.8 5.2l-1.1 1.1M6.3 13.7l-1.1 1.1"/></svg>',
    refresh: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M15.8 9.6a5.8 5.8 0 1 1-1.4-3.8"/><path d="M15.8 3.8v3.1h-3.1"/></svg>',
    layout: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="5.2" height="5.2" rx="1.3"/><rect x="11.3" y="3.5" width="5.2" height="5.2" rx="1.3"/><rect x="3.5" y="11.3" width="5.2" height="5.2" rx="1.3"/><rect x="11.3" y="11.3" width="5.2" height="5.2" rx="1.3"/></svg>',
    page: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 5 12.5 10l-5 5"/></svg>',
  };

  function create(opts) {
    const {
      stageEl,
      ringEl,
      wheelEl,
      wheelPointerEl,
      wheelNodesEl,
      wheelHubEl,
      hubTitleEl,
      hubSubEl,
      categorySvgs,
      fallbackIcon,
      escapeHtml,
      motion,
      getScan,
      getConfig,
      bindItemDrag,
      bindCategoryDrop,
      onOpenItem,
      onItemContextMenu,
      onBoxMenu,
      onExpandBox,
      onNewBox,
      onSpotlight,
      onRefresh,
      onRecycleCleaner,
      onOpenSettings,
      onSwitchDefaultMode,
      onStateChange,
      onHideContextMenu,
      isMenuOpen,
    } = opts;

    let openFlag = false;
    let closingFlag = false;
    let currentPage = 0;
    let activeAnims = [];
    let renderedSlots = []; // [{ el, zone, wave, orderInWave, x, y, w, h }]
    let wheelCenter = { x: Math.round(innerWidth / 2), y: Math.round(innerHeight * 0.46) };
    let lastLayoutW = 0;
    let lastLayoutH = 0;
    let defaultHubTitle = '文件集';
    let defaultHubSub = '点空白收起';

    function cancelAllAnims() {
      for (const a of activeAnims) {
        try { a.cancel(); } catch {}
      }
      activeAnims = [];
    }

    function setHubText(title, sub) {
      if (hubTitleEl) hubTitleEl.textContent = title;
      if (hubSubEl) hubSubEl.textContent = sub;
    }

    /**
     * Tight 3×3 Cube Grid:
     *   Row 0 (Top wave,    L->C->R): cols 0, 1, 2
     *   Row 1 (Side wave,   L & R  ): col 0 (left), col 1 (CENTER TURNTABLE), col 2 (right)
     *   Row 2 (Bottom wave, L->C->R): cols 0, 1, 2
     * All 8 cards share uniform cube cell size (cellW × cellH) with tight uniform seam `gap`.
     */
    function computeCubeLayout(pageBoxes, cfg) {
      const W = Math.max(800, window.innerWidth);
      const H = Math.max(560, window.innerHeight);
      lastLayoutW = window.innerWidth;
      lastLayoutH = window.innerHeight;
      const count = pageBoxes.length;

      const dockReserve = cfg.dock?.visible !== false
        ? Math.max((cfg.dock?.iconSize || 52) + 64, 114)
        : 24;
      const topPad = Math.round(clamp(H * 0.022, 16, 28));
      const sideMargin = Math.round(clamp(W * 0.028, 20, 48));
      const gap = Math.round(clamp(Math.min(W, H) * 0.014, 12, 16));

      const usableH = Math.max(460, H - dockReserve - topPad);
      const usableW = Math.max(660, W - sideMargin * 2);

      // Uniform near-square cube cells tightly assembled into a 3×3 square-ish block
      const maxCellH = Math.floor((usableH - gap * 2) / 3);
      const maxCellW = Math.floor((usableW - gap * 2) / 3);
      const cellH = clamp(maxCellH, 168, 286);
      const cellW = clamp(Math.min(maxCellW, Math.round(cellH * 1.12)), 210, 326);

      const gridW = cellW * 3 + gap * 2;
      const gridH = cellH * 3 + gap * 2;
      const gridX = Math.round((W - gridW) / 2);
      const gridY = Math.round(topPad + Math.max(0, (usableH - gridH) / 2));

      const cellRect = (col, row) => ({
        x: gridX + col * (cellW + gap),
        y: gridY + row * (cellH + gap),
        w: cellW,
        h: cellH,
      });

      // Center cell (col=1, row=1) holds the Radial Turntable Command Wheel
      const centerCell = cellRect(1, 1);
      wheelCenter = {
        x: Math.round(centerCell.x + centerCell.w / 2),
        y: Math.round(centerCell.y + centerCell.h / 2),
      };
      const wheelDia = clamp(Math.round(Math.min(cellW, cellH) * 0.90), 196, 256);

      // Order outer cells by wave:
      //   Wave 1 (Bottom row, L->C->R): (0,2), (1,2), (2,2)
      //   Wave 2 (Side edges, L then R): (0,1), (2,1)
      //   Wave 3 (Top row, L->C->R): (0,0), (1,0), (2,0)
      const nBottom = Math.min(3, count);
      const afterBottom = Math.max(0, count - nBottom);
      const nSide = Math.min(2, afterBottom);
      const nTop = Math.min(3, Math.max(0, afterBottom - nSide));

      const bottomCols = nBottom === 1 ? [1] : nBottom === 2 ? [0, 2] : [0, 1, 2];
      const sideCols = nSide === 1 ? [0] : nSide === 2 ? [0, 2] : [];
      const topCols = nTop === 1 ? [1] : nTop === 2 ? [0, 2] : [0, 1, 2];

      const slots = [];
      let cursor = 0;

      // Wave 1: Bottom 3 rising straight up from Dock bar
      bottomCols.forEach((col, i) => {
        if (cursor >= count) return;
        const r = cellRect(col, 2);
        slots.push({
          box: pageBoxes[cursor++],
          zone: 'bottom',
          wave: 1,
          orderInWave: i,
          ...r,
        });
      });

      // Wave 2: Left & Right edges of middle row
      sideCols.forEach((col, i) => {
        if (cursor >= count) return;
        const r = cellRect(col, 1);
        slots.push({
          box: pageBoxes[cursor++],
          zone: col === 0 ? 'left' : 'right',
          wave: 2,
          orderInWave: i,
          ...r,
        });
      });

      // Wave 3: Top 3 dropping straight down from top edge
      topCols.forEach((col, i) => {
        if (cursor >= count) return;
        const r = cellRect(col, 0);
        slots.push({
          box: pageBoxes[cursor++],
          zone: 'top',
          wave: 3,
          orderInWave: i,
          ...r,
        });
      });

      return { slots, wheelDia };
    }

    function buildRadialWheel(totalBoxes, totalItems, pageCount, wheelDia) {
      wheelEl.style.width = wheelDia + 'px';
      wheelEl.style.height = wheelDia + 'px';
      wheelEl.style.left = wheelCenter.x + 'px';
      wheelEl.style.top = wheelCenter.y + 'px';

      defaultHubTitle = `${totalBoxes} 分类`;
      defaultHubSub = pageCount > 1
        ? `第 ${currentPage + 1}/${pageCount} 页 · 点此收起`
        : `${totalItems} 项 · 点此收起`;
      setHubText(defaultHubTitle, defaultHubSub);

      const sixthAction = pageCount > 1
        ? {
            id: 'next-page',
            label: `换页 ${currentPage + 1}/${pageCount}`,
            sub: '切换其余分类框',
            icon: WHEEL_ICONS.page,
            accent: '#38BDF8',
            onClick: () => switchPage((currentPage + 1) % pageCount),
          }
        : {
            id: 'mode-default',
            label: '常驻桌面',
            sub: '切回默认分类模式',
            icon: WHEEL_ICONS.layout,
            accent: '#38BDF8',
            onClick: () => {
              close({ instant: true });
              onSwitchDefaultMode?.();
            },
          };

      const actions = [
        {
          id: 'spotlight',
          label: '全局搜索',
          sub: 'Ctrl+K 查找文件',
          icon: WHEEL_ICONS.search,
          accent: '#60A5FA',
          onClick: () => { close({ instant: true }); onSpotlight?.(); },
        },
        {
          id: 'new-box',
          label: '新建分类',
          sub: '创建自定义分类框',
          icon: WHEEL_ICONS.plus,
          accent: '#34D399',
          onClick: () => { close({ instant: true }); onNewBox?.(); },
        },
        {
          id: 'recycle',
          label: '磁盘清理',
          sub: '磨砂回收站吸尘清理',
          icon: WHEEL_ICONS.trash,
          accent: '#FB7185',
          onClick: () => { close({ instant: true }); onRecycleCleaner?.(); },
        },
        {
          id: 'settings',
          label: '桌面设置',
          sub: '外观 · Dock · 歌词',
          icon: WHEEL_ICONS.settings,
          accent: '#A78BFA',
          onClick: () => { close({ instant: true }); onOpenSettings?.(); },
        },
        {
          id: 'refresh',
          label: '刷新桌面',
          sub: '重新扫描桌面文件',
          icon: WHEEL_ICONS.refresh,
          accent: '#FBBF24',
          onClick: () => { onRefresh?.(); },
        },
        sixthAction,
      ];

      const radius = Math.round(wheelDia * 0.336);
      wheelNodesEl.replaceChildren();
      wheelEl.classList.remove('has-hover');

      actions.forEach((act, idx) => {
        const angleDeg = -90 + idx * 60; // 12, 2, 4, 6, 8, 10 o'clock
        const rad = (angleDeg * Math.PI) / 180;
        const nx = Math.round(Math.cos(rad) * radius);
        const ny = Math.round(Math.sin(rad) * radius);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chest-wheel-node';
        btn.style.setProperty('--nx', nx + 'px');
        btn.style.setProperty('--ny', ny + 'px');
        btn.style.setProperty('--node-accent', act.accent);
        btn.setAttribute('aria-label', act.label);
        btn.innerHTML = `<span class="cw-node-ico">${act.icon}</span><span class="cw-node-lbl">${escapeHtml(act.label)}</span>`;

        btn.addEventListener('pointerenter', () => {
          wheelEl.classList.add('has-hover');
          if (wheelPointerEl) {
            wheelPointerEl.style.transform = `translate(-50%, -50%) rotate(${angleDeg + 90}deg)`;
          }
          setHubText(act.label, act.sub);
        });
        btn.addEventListener('pointerleave', () => {
          wheelEl.classList.remove('has-hover');
          setHubText(defaultHubTitle, defaultHubSub);
        });
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          onHideContextMenu?.();
          act.onClick();
        });
        wheelNodesEl.append(btn);
      });
    }

    const expandGlyph = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4h4v4M8 16H4v-4m8-4 4-4M4 16l4-4"/></svg>';
    const plusGlyph = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M10 4.5v11M4.5 10h11"/></svg>';
    const dotsGlyph = '<svg viewBox="0 0 20 20" fill="currentColor"><circle cx="4" cy="10" r="1.45"/><circle cx="10" cy="10" r="1.45"/><circle cx="16" cy="10" r="1.45"/></svg>';

    function renderRing() {
      const scan = getScan();
      const cfg = getConfig();
      if (!scan || !cfg) return;

      const allBoxes = scan.boxes || [];
      const pageCount = Math.max(1, Math.ceil(allBoxes.length / PAGE_CAPACITY));
      currentPage = clamp(currentPage, 0, pageCount - 1);
      const pageBoxes = allBoxes.slice(currentPage * PAGE_CAPACITY, (currentPage + 1) * PAGE_CAPACITY);

      const prevScrolls = new Map(
        Array.from(ringEl.children, (el) => [el.dataset.boxId, el.querySelector('.shelf-grid')?.scrollTop || 0])
      );

      ringEl.replaceChildren();
      renderedSlots = [];

      const { slots, wheelDia } = computeCubeLayout(pageBoxes, cfg);
      buildRadialWheel(allBoxes.length, scan.totalItems || 0, pageCount, wheelDia);

      for (const slot of slots) {
        const { box, zone, wave, orderInWave, x, y, w, h } = slot;
        const cols = w >= 296 ? 4 : 3;
        const cell = Math.round(clamp((w - 18) / cols * 0.96, 56, 74));

        const card = document.createElement('article');
        card.className = `glass-box chest-card chest-zone-${zone} interactive-surface`;
        card.dataset.boxId = box.id;
        card.dataset.zone = zone;
        card.style.left = x + 'px';
        card.style.top = y + 'px';
        card.style.width = w + 'px';
        card.style.height = h + 'px';
        card.style.setProperty('--cols', cols);
        card.style.setProperty('--cell', cell + 'px');
        card.style.setProperty('--head', '44px');
        card.style.setProperty('--tint', box.accent || '#4F8BFF');

        bindCategoryDrop?.(card, box);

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
            bindItemDrag?.(tile, item, box);
            // Zero hover tooltips (clean presentation per user preference)
            tile.innerHTML = '<img draggable="false" alt="" src="' + (item.iconUrl || fallbackIcon) + '"><span>' + escapeHtml(item.name) + '</span>';
            tile.addEventListener('click', (e) => {
              e.stopPropagation();
              onHideContextMenu?.();
              if ((getConfig()?.singleClickOpen && e.detail === 1) || e.detail === 0) {
                onOpenItem(item);
                close();
              }
            });
            tile.addEventListener('dblclick', (e) => {
              e.stopPropagation();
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

        ringEl.append(card);
        grid.scrollTop = prevScrolls.get(box.id) || 0;
        renderedSlots.push({ el: card, zone, wave, orderInWave, x, y, w, h });
      }
    }

    function getOffscreenStartTransform(slot) {
      const W = window.innerWidth;
      const H = window.innerHeight;
      if (slot.zone === 'bottom') {
        // Rise straight UP out of the Dock bar directly beneath each card (NOT from the chest icon!)
        const dy = Math.round(H - slot.y + 32);
        return {
          start: `translate3d(0, ${dy}px, 0) scale(0.92)`,
          mid: 'translate3d(0, -10px, 0) scale(1.01)',
          retMid: 'translate3d(0, -6px, 0) scale(0.985)',
        };
      }
      if (slot.zone === 'left') {
        // Pop straight IN from the left screen edge
        const dx = -(slot.x + slot.w + 48);
        return {
          start: `translate3d(${dx.toFixed(1)}px, 0, 0) scale(0.94)`,
          mid: 'translate3d(10px, 0, 0) scale(1.01)',
          retMid: 'translate3d(6px, 0, 0) scale(0.985)',
        };
      }
      if (slot.zone === 'right') {
        // Pop straight IN from the right screen edge
        const dx = W - slot.x + 48;
        return {
          start: `translate3d(${dx.toFixed(1)}px, 0, 0) scale(0.94)`,
          mid: 'translate3d(-10px, 0, 0) scale(1.01)',
          retMid: 'translate3d(-6px, 0, 0) scale(0.985)',
        };
      }
      // zone === 'top': drop straight DOWN from the top screen edge
      const dy = -(slot.y + slot.h + 48);
      return {
        start: `translate3d(0, ${dy.toFixed(1)}px, 0) scale(0.94)`,
        mid: 'translate3d(0, 10px, 0) scale(1.01)',
        retMid: 'translate3d(0, 6px, 0) scale(0.985)',
      };
    }

    function animateEntrance() {
      cancelAllAnims();

      const bottomSlots = renderedSlots.filter((s) => s.wave === 1);
      const sideSlots = renderedSlots.filter((s) => s.wave === 2);
      const topSlots = renderedSlots.filter((s) => s.wave === 3);

      // Wave 1 (Bottom 3 from Dock, L->C->R): 0ms, 70ms, 140ms
      // Wave 2 (Left & Right screen edges): starts right after bottom wave
      // Wave 3 (Top 3 from Top edge, L->C->R): starts right after side wave
      // Wave 4 (Center Radial Turntable): spins & blooms into center cell (1,1)
      const wave2Base = bottomSlots.length > 0 ? 155 + (bottomSlots.length - 1) * 50 : 0;
      const wave3Base = sideSlots.length > 0 ? wave2Base + 125 : wave2Base;
      const wheelDelay = topSlots.length > 0
        ? wave3Base + 95
        : (sideSlots.length > 0 ? wave2Base + 85 : 130);

      for (const slot of renderedSlots) {
        const { start, mid } = getOffscreenStartTransform(slot);
        let delay = 0;
        let duration = 400;
        if (slot.wave === 1) {
          delay = slot.orderInWave * 70;
          duration = 410;
        } else if (slot.wave === 2) {
          delay = wave2Base + slot.orderInWave * 55;
          duration = 410;
        } else {
          delay = wave3Base + slot.orderInWave * 60;
          duration = 400;
        }

        const anim = slot.el.animate(
          [
            { opacity: 0, transform: start },
            { opacity: 1, transform: mid, offset: 0.72 },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          ],
          {
            duration,
            delay,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'backwards',
          }
        );
        activeAnims.push(anim);
      }

      // Wave 4: Center Radial Turntable spin-bloom
      const wheelAnim = wheelEl.animate(
        [
          { opacity: 0, transform: 'translate(-50%, -50%) scale(0.32) rotate(-42deg)' },
          { opacity: 1, transform: 'translate(-50%, -50%) scale(1.04) rotate(4deg)', offset: 0.72 },
          { opacity: 1, transform: 'translate(-50%, -50%) scale(1) rotate(0deg)' },
        ],
        {
          duration: 400,
          delay: wheelDelay,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards',
        }
      );
      activeAnims.push(wheelAnim);
    }

    function switchPage(nextPage) {
      if (!openFlag || closingFlag) return;
      currentPage = nextPage;
      renderRing();
      if (motion()) animateEntrance();
    }

    function open() {
      if (closingFlag) return;
      onHideContextMenu?.();
      cancelAllAnims();
      openFlag = true;
      currentPage = 0;
      renderRing();

      stageEl.classList.remove('hidden', 'is-closing');
      stageEl.classList.add('visible');
      onStateChange?.(true);

      if (motion()) animateEntrance();
    }

    function close({ instant = false } = {}) {
      if (!openFlag) return;
      onHideContextMenu?.();

      if (instant || !motion()) {
        cancelAllAnims();
        openFlag = false;
        closingFlag = false;
        stageEl.classList.remove('visible', 'is-closing');
        stageEl.classList.add('hidden');
        ringEl.replaceChildren();
        renderedSlots = [];
        onStateChange?.(false);
        return;
      }

      if (closingFlag) return;
      closingFlag = true;
      stageEl.classList.add('is-closing');
      cancelAllAnims();

      // Exact reverse-path return:
      //   1. Center Radial Wheel retracts (0ms)
      //   2. Top 3 slide straight UP off the top edge (right -> center -> left)
      //   3. Left & Right edges slide straight back OUT to left & right screen edges
      //   4. Bottom 3 sink straight DOWN back into the Dock bar (right -> center -> left)
      const topSlots = renderedSlots.filter((s) => s.wave === 3).reverse();
      const sideSlots = renderedSlots.filter((s) => s.wave === 2).reverse();
      const bottomSlots = renderedSlots.filter((s) => s.wave === 1).reverse();

      const anims = [];

      anims.push(
        wheelEl.animate(
          [
            { opacity: 1, transform: 'translate(-50%, -50%) scale(1) rotate(0deg)' },
            { opacity: 0, transform: 'translate(-50%, -50%) scale(0.32) rotate(42deg)' },
          ],
          { duration: 190, delay: 0, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' }
        )
      );

      let cursorDelay = 30;
      topSlots.forEach((slot, idx) => {
        const { start, retMid } = getOffscreenStartTransform(slot);
        anims.push(
          slot.el.animate(
            [
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
              { opacity: 0.92, transform: retMid, offset: 0.2 },
              { opacity: 0, transform: start },
            ],
            { duration: 220, delay: cursorDelay + idx * 32, easing: 'cubic-bezier(0.4, 0, 0.85, 1)', fill: 'forwards' }
          )
        );
      });
      if (topSlots.length > 0) cursorDelay += 75 + (topSlots.length - 1) * 26;

      sideSlots.forEach((slot, idx) => {
        const { start, retMid } = getOffscreenStartTransform(slot);
        anims.push(
          slot.el.animate(
            [
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
              { opacity: 0.92, transform: retMid, offset: 0.2 },
              { opacity: 0, transform: start },
            ],
            { duration: 230, delay: cursorDelay + idx * 32, easing: 'cubic-bezier(0.4, 0, 0.85, 1)', fill: 'forwards' }
          )
        );
      });
      if (sideSlots.length > 0) cursorDelay += 80;

      bottomSlots.forEach((slot, idx) => {
        const { start, retMid } = getOffscreenStartTransform(slot);
        anims.push(
          slot.el.animate(
            [
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
              { opacity: 0.92, transform: retMid, offset: 0.2 },
              { opacity: 0, transform: start },
            ],
            { duration: 235, delay: cursorDelay + idx * 38, easing: 'cubic-bezier(0.4, 0, 0.85, 1)', fill: 'forwards' }
          )
        );
      });

      activeAnims = anims;

      const finish = () => {
        if (!closingFlag) return;
        cancelAllAnims();
        openFlag = false;
        closingFlag = false;
        stageEl.classList.remove('visible', 'is-closing');
        stageEl.classList.add('hidden');
        ringEl.replaceChildren();
        renderedSlots = [];
        onStateChange?.(false);
      };

      Promise.allSettled(anims.map((a) => a.finished)).then(finish);
    }

    function toggle() {
      if (openFlag) close();
      else open();
    }

    wheelHubEl?.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
    });

    // Click ANY empty area outside the 3x3 cube cards & center wheel -> reverse-path return!
    stageEl.addEventListener('pointerdown', (e) => {
      if (!openFlag || closingFlag || e.button !== 0) return;
      if (isMenuOpen?.()) return;
      if (e.target.closest('.chest-card, .chest-wheel')) return;
      close();
    });

    // Mouse-wheel page flip when > 8 boxes exist and pointer is outside a scrollable card grid
    stageEl.addEventListener('wheel', (e) => {
      if (!openFlag || closingFlag) return;
      if (e.target.closest('.chest-card-grid')) return;
      const total = getScan()?.boxes?.length || 0;
      const pageCount = Math.ceil(total / PAGE_CAPACITY);
      if (pageCount <= 1) return;
      e.preventDefault();
      const dir = (e.deltaY || e.deltaX) > 0 ? 1 : -1;
      switchPage((currentPage + dir + pageCount) % pageCount);
    }, { passive: false });

    window.addEventListener('resize', () => {
      if (!openFlag || closingFlag) return;
      if (Math.abs(window.innerWidth - lastLayoutW) <= 8 && Math.abs(window.innerHeight - lastLayoutH) <= 8) return;
      renderRing();
    });

    return {
      open,
      close,
      toggle,
      isOpen: () => openFlag,
      refresh: () => {
        if (openFlag && !closingFlag) renderRing();
      },
    };
  }

  return { create };
})();
