(() => {
  const CATEGORY_SVGS = {
    rocket: `<svg viewBox="0 0 24 24" fill="none"><path d="M14.5 4.5c2.9-.5 5 1.6 4.5 4.5-.6 3.5-3.4 6.3-6.9 6.9l-3.6-3.6c.6-3.5 3.4-6.3 6-7.8Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8.5 12.3 5 12.8l2.5-3.5M11.7 15.5l-.5 3.5 3.5-2.5M6.5 17.5 4.5 19.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    folder: `<svg viewBox="0 0 24 24" fill="none"><path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.4l2 2.2H18A2.5 2.5 0 0 1 20.5 9.7v7.8A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5v-10Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
    doc: `<svg viewBox="0 0 24 24" fill="none"><path d="M7 3.8h6.8L18.5 8.5V19a1.8 1.8 0 0 1-1.8 1.8H7A1.8 1.8 0 0 1 5.2 19V5.6A1.8 1.8 0 0 1 7 3.8Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M13.5 3.8V8.8h5M8.5 12.5h7M8.5 16h5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
    globe: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.2" stroke="currentColor" stroke-width="1.8"/><path d="M4.2 12h15.6M12 3.8c2.6 2.5 2.6 13.9 0 16.4M12 3.8c-2.6 2.5-2.6 13.9 0 16.4" stroke="currentColor" stroke-width="1.6"/></svg>`,
    media: `<svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="5" width="17" height="14" rx="2.8" stroke="currentColor" stroke-width="1.8"/><circle cx="8.8" cy="9.8" r="1.6" fill="currentColor"/><path d="m5 17 4.6-4.4 3.4 3.2 2.4-2.3L19 17" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    archive: `<svg viewBox="0 0 24 24" fill="none"><rect x="4" y="5" width="16" height="4.2" rx="1.5" stroke="currentColor" stroke-width="1.8"/><path d="M5.5 9.2v8.8A2 2 0 0 0 7.5 20h9a2 2 0 0 0 2-2V9.2M10 13.5h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
    star: `<svg viewBox="0 0 24 24" fill="none"><path d="m12 3.8 2.5 5.1 5.6.8-4.1 4 1 5.6-5-2.6-5 2.6 1-5.6-4.1-4 5.6-.8L12 3.8Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
    game: `<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="7.5" width="18" height="10" rx="4.5" stroke="currentColor" stroke-width="1.8"/><path d="M8.2 10.5v4M6.2 12.5h4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="15.5" cy="11.3" r="1.1" fill="currentColor"/><circle cx="17.6" cy="13.5" r="1.1" fill="currentColor"/></svg>`,
    briefcase: `<svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="7.5" width="17" height="12" rx="2.5" stroke="currentColor" stroke-width="1.8"/><path d="M8.5 7.5V5.8A1.8 1.8 0 0 1 10.3 4h3.4a1.8 1.8 0 0 1 1.8 1.8v1.7M3.5 12.2h17" stroke="currentColor" stroke-width="1.6"/></svg>`,
    palette: `<svg viewBox="0 0 24 24" fill="none"><path d="M12 3.8a8.2 8.2 0 1 0 0 16.4h1.4a2.2 2.2 0 0 0 1.6-3.7 1.8 1.8 0 0 1 1.3-3h1.6A2.3 2.3 0 0 0 20.2 11 8.2 8.2 0 0 0 12 3.8Z" stroke="currentColor" stroke-width="1.7"/><circle cx="8.2" cy="10.2" r="1.1" fill="currentColor"/><circle cx="11.6" cy="7.8" r="1.1" fill="currentColor"/><circle cx="15.4" cy="9.4" r="1.1" fill="currentColor"/></svg>`,
    bolt: `<svg viewBox="0 0 24 24" fill="none"><path d="M13.2 3.5 5.8 13h5.4l-.8 7.5L18.2 11h-5.4l.4-7.5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
  };

  const CREATOR_ICON_KEYS = ['star', 'folder', 'rocket', 'doc', 'game', 'briefcase', 'palette', 'bolt'];

  const FALLBACK_ITEM_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="10" y="6" width="44" height="52" rx="10" fill="#60A5FA" fill-opacity="0.88"/><path d="M22 24h20M22 34h20M22 44h13" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>`
  )}`;

  const state = {
    scan: null,
    config: null,
    hasSystemWallpaper: false,
    activeBoxId: null,
    isAnimatingModal: false,
    modalSearch: '',
    modalSort: 'name',
    modalListView: false,
    selectedItemId: null,
    spotlightIndex: 0,
    spotlightMatches: [],
    editingBoxId: null,
    newBoxIcon: 'star',
    newBoxAccent: '#4F8BFF',
    newBoxSelectedPaths: new Set(),
    lastIgnoreMouse: null,
  };

  // DOM References
  const wallpaperLayer = document.getElementById('wallpaper-layer');
  const boxesContainer = document.getElementById('boxes-container');
  const audioWaveWidget = document.getElementById('audio-wave-widget');
  const lyricsWheelWidget = document.getElementById('lyrics-wheel-widget');
  const glassBackdropLayer = document.getElementById('glass-backdrop-layer');
  const glassBackdropImage = document.getElementById('glass-backdrop-image');
  const glassBackdropTint = document.getElementById('glass-backdrop-tint');
  const expandedBackdrop = document.getElementById('expanded-backdrop');
  const expandedModal = document.getElementById('expanded-modal');
  const modalBadge = document.getElementById('modal-badge');
  const modalTitle = document.getElementById('modal-title');
  const modalSubtitle = document.getElementById('modal-subtitle');
  const modalCount = document.getElementById('modal-count');
  const modalSearchInput = document.getElementById('modal-search-input');
  const modalSortSelect = document.getElementById('modal-sort-select');
  const modalViewToggle = document.getElementById('modal-view-toggle');
  const modalEditBox = document.getElementById('modal-edit-box');
  const modalDeleteBox = document.getElementById('modal-delete-box');
  const modalCloseBtn = document.getElementById('modal-close-btn');
  const modalItemsGrid = document.getElementById('modal-items-grid');
  const modalOpenHint = document.getElementById('modal-open-hint');

  const spotlightBackdrop = document.getElementById('spotlight-backdrop');
  const spotlightInput = document.getElementById('spotlight-input');
  const spotlightResults = document.getElementById('spotlight-results');

  const chestStage = document.getElementById('chest-stage');
  const chestRing = document.getElementById('chest-ring');
  const chestWheel = document.getElementById('chest-wheel');
  const chestWheelPointer = document.getElementById('chest-wheel-pointer');
  const chestWheelNodes = document.getElementById('chest-wheel-nodes');
  const chestWheelHub = document.getElementById('chest-wheel-hub');
  const chestHubTitle = document.getElementById('chest-hub-title');
  const chestHubSub = document.getElementById('chest-hub-sub');

  const settingsBackdrop = document.getElementById('settings-backdrop');
  const newboxBackdrop = document.getElementById('newbox-backdrop');
  const recycleBackdrop = document.getElementById('recycle-backdrop');
  const newboxDialogTitle = document.getElementById('newbox-dialog-title');
  const newboxNameInput = document.getElementById('newbox-name-input');
  const newboxIconsRow = document.getElementById('newbox-icons');
  const newboxItemFilter = document.getElementById('newbox-item-filter');
  const newboxItemList = document.getElementById('newbox-item-list');
  const newboxSelectedCount = document.getElementById('newbox-selected-count');
  const newboxExtsInput = document.getElementById('newbox-exts-input');
  const newboxKeywordsInput = document.getElementById('newbox-keywords-input');
  const newboxExclusiveChk = document.getElementById('newbox-exclusive');
  const newboxRulesDetails = document.getElementById('newbox-rules-details');
  const newboxConfirmBtn = document.getElementById('newbox-confirm');
  const contextMenu = document.getElementById('context-menu');
  const toastEl = document.getElementById('toast');

  let toastTimer = null;

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2200);
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  let page = 0, dragging = false, finishIntro = null, finishReveal = null;
  let lastClosedBoxId = null;
  let origins = [], verify = false, entered = false;
  let pointer = { x: -1, y: -1 };
  let surfaceKey = '';
  let audioWaveCtrl = null;
  let lyricsWheelCtrl = null;
  let recycleModalCtrl = null;
  let chestCarouselCtrl = null;
  let revealBoxesTimer = null;
  let backdropActive = false;
  let backdropAnims = [];
  let backdropToken = 0;

  function cancelBackdropAnims() {
    for (const a of backdropAnims) {
      try { a.cancel(); } catch {}
    }
    backdropAnims = [];
  }

  async function prepareAndShowBackdrop(duration = 380) {
    const token = ++backdropToken;
    clearTimeout(revealBoxesTimer);
    finishReveal?.();
    document.body.classList.add('modal-open');

    if (backdropActive && !glassBackdropLayer.classList.contains('hidden')) {
      return;
    }

    // Wait 1 paint frame so #boxes-container is hidden before taking clean desktop/apps snapshot
    await new Promise(r => requestAnimationFrame(() => r()));
    if (token !== backdropToken) return;

    let snapUrl = null;
    try {
      snapUrl = await api.captureBackdrop();
    } catch {}
    if (token !== backdropToken) return;

    if (snapUrl) {
      await new Promise(resolve => {
        const img = new Image();
        img.onload = () => (img.decode ? img.decode().catch(() => {}).finally(resolve) : resolve());
        img.onerror = () => { snapUrl = null; resolve(); };
        img.src = snapUrl;
      });
    }
    if (token !== backdropToken) return;

    cancelBackdropAnims();
    backdropActive = true;
    glassBackdropLayer.classList.toggle('no-snap', !snapUrl);
    glassBackdropImage.style.backgroundImage = snapUrl ? `url("${snapUrl}")` : 'none';
    glassBackdropLayer.classList.remove('hidden');

    const dur = Shelves.motion() ? duration : 1;
    if (snapUrl) {
      backdropAnims.push(
        glassBackdropImage.animate(
          [
            { opacity: 0, filter: 'blur(0px) saturate(1)', transform: 'scale(1)' },
            { opacity: 1, filter: 'blur(13px) saturate(1.12)', transform: 'scale(1.026)' },
          ],
          { duration: dur, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
        )
      );
    }
    backdropAnims.push(
      glassBackdropTint.animate(
        [{ opacity: 0 }, { opacity: 1 }],
        { duration: dur, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
      )
    );
  }

  function dissolveBackdrop(duration = 300) {
    backdropToken++;
    if (!backdropActive || glassBackdropLayer.classList.contains('hidden')) {
      return Promise.resolve();
    }
    backdropActive = false;
    cancelBackdropAnims();

    const dur = Shelves.motion() ? duration : 1;
    const hasSnap = !glassBackdropLayer.classList.contains('no-snap');
    const anims = [];

    if (hasSnap) {
      anims.push(
        glassBackdropImage.animate(
          [
            { opacity: 1, filter: 'blur(13px) saturate(1.12)', transform: 'scale(1.026)' },
            { opacity: 0, filter: 'blur(0px) saturate(1)', transform: 'scale(1)' },
          ],
          { duration: dur, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
        )
      );
    }
    anims.push(
      glassBackdropTint.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        { duration: dur, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
      )
    );
    backdropAnims = anims;

    return new Promise(resolve => {
      const done = () => {
        if (!backdropActive) {
          cancelBackdropAnims();
          glassBackdropLayer.classList.add('hidden');
          glassBackdropImage.style.backgroundImage = 'none';
        }
        resolve();
      };
      const last = anims[anims.length - 1];
      if (last) last.onfinish = done;
      else done();
    });
  }

  function closeOverlaySmoothly(backdropEl, dialogEl) {
    if (backdropEl.classList.contains('hidden')) return;
    if (backdropEl.dataset.closing === '1') return;
    const otherOpen = modalOverlays.some(el => el !== backdropEl && !el.classList.contains('hidden'));
    if (otherOpen || !Shelves.motion()) {
      backdropEl.classList.add('hidden');
      if (!otherOpen) dissolveBackdrop(1);
      return;
    }
    backdropEl.dataset.closing = '1';
    const fadeTarget = dialogEl || backdropEl;
    const anim = fadeTarget.animate(
      [
        { opacity: 1, transform: 'scale(1) translateY(0)' },
        { opacity: 0, transform: 'scale(0.95) translateY(8px)' },
      ],
      { duration: 220, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
    );
    dissolveBackdrop(240).then(() => {
      anim.cancel();
      delete backdropEl.dataset.closing;
      backdropEl.classList.add('hidden');
    });
  }

  const api = window.glassAPI;
  const modalOverlays = [expandedBackdrop, settingsBackdrop, spotlightBackdrop, newboxBackdrop, recycleBackdrop];
  const overlays = [...modalOverlays, contextMenu];
  const modalOpen = () => modalOverlays.some(el => !el.classList.contains('hidden'));
  const chestOpen = () => Boolean(chestCarouselCtrl?.isOpen());
  const menuOpen = () => !contextMenu.classList.contains('hidden');
  const dialogOpen = () => overlays.some(el => !el.classList.contains('hidden')) || chestOpen();

  function getOrganizeMode() {
    return state.config?.organizeMode || 'default';
  }

  function retractAllEdgeBoxes(delayMs = 120) {
    if (getOrganizeMode() !== 'edge-peek') return;
    for (const el of boxesContainer.querySelectorAll('.glass-box.edge-box.is-edge-open')) {
      clearTimeout(el._edgeCloseTimer);
      clearTimeout(el._edgeShapeTimer);
      el._edgeCloseTimer = setTimeout(() => {
        if (dragging || draggingItemPayload || menuOpen() || modalOpen()) return;
        const r = el.getBoundingClientRect();
        if (pointer.x >= r.left - 4 && pointer.x <= r.right + 4 && pointer.y >= r.top - 4 && pointer.y <= r.bottom + 4) {
          return;
        }
        el.classList.remove('is-edge-open');
        el._edgeShapeTimer = setTimeout(() => {
          if (!el.classList.contains('is-edge-open')) syncSurface();
        }, 350);
      }, delayMs);
    }
  }

  function hitTest() {
    const hit = document.elementFromPoint(pointer.x, pointer.y);
    const ignore = !draggingItemPayload && !dragging && !modalOpen() && !chestOpen() && !menuOpen() && !hit?.closest('.interactive-surface');
    if (ignore !== state.lastIgnoreMouse) {
      state.lastIgnoreMouse = ignore;
      api.setIgnoreMouse(ignore);
    }
  }

  function syncSurface() {
    if (!entered) return;
    const isModal = modalOpen();
    const isChest = !isModal && chestOpen();
    if (isModal) {
      clearTimeout(revealBoxesTimer);
      finishReveal?.();
      document.body.classList.add('modal-open');
    }
    const mode = isModal
      ? 'dialog'
      : isChest
        ? 'chest'
        : dragging || draggingItemPayload
          ? 'drag'
          : finishIntro
            ? 'intro'
            : finishReveal || document.body.classList.contains('modal-open')
              ? 'reveal'
              : menuOpen()
                ? 'menu'
                : 'rest';
    const rects = [];
    if (mode === 'rest') {
      const showcase=document.body.classList.contains('music-showcase');
      if(showcase){
        const glow=document.getElementById('album-aura');
        rects.push({x:glow.offsetLeft,y:glow.offsetTop,width:glow.offsetWidth,height:glow.offsetHeight});
      }
      const orgMode = getOrganizeMode();
      if (!showcase && orgMode !== 'dock-chest') {
        for (const el of boxesContainer.children) {
          if (!el || el.classList.contains('hidden')) continue;
          if (orgMode === 'edge-peek' && el.classList.contains('edge-box')) {
            const side = el.dataset.edgeSide || 'left';
            const isOpen = el.classList.contains('is-edge-open');
            const y = Math.max(0, Math.round(el.offsetTop - (isOpen ? 10 : 6)));
            const h = Math.round(el.offsetHeight + (isOpen ? 20 : 12));
            if (isOpen) {
              const w = Math.round(el.offsetWidth + 16);
              rects.push({
                x: side === 'right' ? Math.max(0, innerWidth - w) : 0,
                y,
                width: w,
                height: h,
              });
            } else {
              const peekHitW = 48;
              rects.push({
                x: side === 'right' ? Math.max(0, innerWidth - peekHitW) : 0,
                y,
                width: peekHitW,
                height: h,
              });
            }
          } else {
            rects.push({
              x: Math.round(el.offsetLeft - 14),
              y: Math.round(el.offsetTop - 14),
              width: Math.round(el.offsetWidth + 28),
              height: Math.round(el.offsetHeight + 28),
            });
          }
        }
      }
      const extraEls = [lyricsWheelWidget, audioWaveWidget, toastEl, contextMenu];
      for (const el of extraEls) {
        if (!el || el.classList.contains('hidden')) continue;
        const r = el === toastEl || el === contextMenu ? el.getBoundingClientRect() : null;
        rects.push({
          x: Math.round((r ? r.left : el.offsetLeft) - 14),
          y: Math.round((r ? r.top : el.offsetTop) - 14),
          width: Math.round((r ? r.width : el.offsetWidth) + 28),
          height: Math.round((r ? r.height : el.offsetHeight) + 28),
        });
      }
    }
    const key = mode + JSON.stringify(rects);
    if (surfaceKey !== key) {
      api.surface(mode, rects);
      surfaceKey = key;
    }
    if (!isModal && document.body.classList.contains('modal-open') && !finishReveal) {
      // Wait briefly until DesktopSession has lowered HWND_BOTTOM (behind open apps),
      // then glide background boxes smoothly back in from the screen edges.
      clearTimeout(revealBoxesTimer);
      revealBoxesTimer = setTimeout(() => {
        if (modalOpen()) return;
        const anchorId = lastClosedBoxId;
        lastClosedBoxId = null;
        document.body.classList.remove('modal-open');
        const orgMode = getOrganizeMode();
        if (orgMode === 'default') {
          finishReveal = Shelves.revealFromEdges(boxesContainer, anchorId, () => {
            finishReveal = null;
            syncSurface();
          }, audioWaveWidget);
        } else {
          // In edge-peek / dock-chest modes, do not override edge-tab transforms
          if (orgMode === 'edge-peek') retractAllEdgeBoxes(40);
          finishReveal = Shelves.revealFromEdges({ children: [] }, null, () => {
            finishReveal = null;
            syncSurface();
          }, audioWaveWidget);
        }
        syncSurface();
      }, 55);
    }
    hitTest();
  }

  let preblurredWpBlobUrl = null;
  let preblurredWpKey = '';
  let preblurredWpSeq = 0;
  let preblurredWpTimer = null;
  let wallpaperReady = Promise.resolve();
  let finishWallpaper = () => {};

  function clearPreblurredWallpaper() {
    finishWallpaper();
    clearTimeout(preblurredWpTimer);
    preblurredWpKey = '';
    Liquid.sample(null);
    preblurredWpSeq++;
    document.body.classList.remove('has-preblurred-wp');
    if (preblurredWpBlobUrl) {
      try { URL.revokeObjectURL(preblurredWpBlobUrl); } catch {}
      preblurredWpBlobUrl = null;
    }
  }

  function schedulePreblurredWallpaper(rawUrl, blurPx, theme) {
    const targetW = Math.max(240, Math.min(640, Math.round(window.innerWidth * 0.25)));
    const targetH = Math.max(135, Math.min(360, Math.round(window.innerHeight * 0.25)));
    const key = `${rawUrl}|${blurPx}|${theme}|${targetW}x${targetH}`;
    if (key === preblurredWpKey && preblurredWpBlobUrl) {
      document.documentElement.style.setProperty('--wallpaper', `url("${preblurredWpBlobUrl}")`);
      document.body.classList.add('has-preblurred-wp');
      return;
    }

    clearTimeout(preblurredWpTimer);
    finishWallpaper();
    wallpaperReady = new Promise(resolve => { finishWallpaper = resolve; });
    const settle = finishWallpaper;
    const seq = ++preblurredWpSeq;
    preblurredWpTimer = setTimeout(() => {
      const img = new Image();
      img.onload = () => {
        if (seq !== preblurredWpSeq || !img.naturalWidth || !img.naturalHeight) return settle();
        try {
          const scale = targetW / Math.max(1, window.innerWidth);
          const scaledBlur = Math.max(1, Math.round(blurPx * scale * 10) / 10);
          const pad = Math.ceil(scaledBlur * 2.4) + 4;

          const work = document.createElement('canvas');
          work.width = targetW + pad * 2;
          work.height = targetH + pad * 2;
          const wctx = work.getContext('2d');
          if (!wctx) return settle();

          // Cover-fit image onto expanded canvas so edge pixels never darken during blur
          const imgRatio = img.naturalWidth / img.naturalHeight;
          const boxRatio = work.width / work.height;
          let dw = work.width;
          let dh = work.height;
          let dx = 0;
          let dy = 0;
          if (imgRatio > boxRatio) {
            dh = work.height;
            dw = dh * imgRatio;
            dx = (work.width - dw) / 2;
          } else {
            dw = work.width;
            dh = dw / imgRatio;
            dy = (work.height - dh) / 2;
          }

          let themeFilter = `blur(${scaledBlur}px) saturate(1.3)`;
          if (theme === 'light-frost') themeFilter = `blur(${scaledBlur}px) saturate(1.26) brightness(1.02)`;
          else if (theme === 'dark-frost') themeFilter = `blur(${scaledBlur}px) saturate(1.2) brightness(0.86)`;

          wctx.filter = themeFilter;
          wctx.drawImage(img, dx, dy, dw, dh);
          wctx.filter = 'none';

          const out = document.createElement('canvas');
          out.width = targetW;
          out.height = targetH;
          const octx = out.getContext('2d');
          if (!octx) return settle();
          octx.drawImage(work, pad, pad, targetW, targetH, 0, 0, targetW, targetH);

          Liquid.sample(out);
          out.toBlob((blob) => {
            if (!blob || seq !== preblurredWpSeq) return settle();
            const nextUrl = URL.createObjectURL(blob);
            const prevUrl = preblurredWpBlobUrl;
            preblurredWpBlobUrl = nextUrl;
            preblurredWpKey = key;
            const preview = new Image();
            preview.src = nextUrl;
            preview.decode().then(settle, settle);
            document.documentElement.style.setProperty('--wallpaper', `url("${nextUrl}")`);
            document.body.classList.add('has-preblurred-wp');
            if (prevUrl) {
              setTimeout(() => { try { URL.revokeObjectURL(prevUrl); } catch {} }, 1000);
            }
          }, 'image/jpeg', 0.88);
        } catch { settle(); }
      };
      img.onerror = () => {
        // The CSS sample can still use the original URL when a provider
        // disallows canvas access. Discard the stale tone map.
        if (seq === preblurredWpSeq) Liquid.sample(null);
        settle();
      };
      img.crossOrigin = 'anonymous';
      img.src = rawUrl;
    }, preblurredWpBlobUrl ? 85 : 0);
  }

  function applyConfig(cfg) {
    Liquid.apply(cfg);
    for (const box of document.querySelectorAll('[data-feature]')) box.checked = !!cfg[box.dataset.feature];
    document.getElementById('open-shelf').disabled = !cfg.shelfEnabled;
    state.config = cfg;
    const root = document.documentElement;
    root.dataset.theme = cfg.theme;
    const blurPx = cfg.glassBlur || 28;
    root.style.setProperty('--glass-blur', blurPx + 'px');
    root.style.setProperty('--glass-opacity', cfg.glassOpacity ?? .24);
    modalOpenHint.textContent = (cfg.singleClickOpen ? '单击' : '双击') + '打开 · 右键查看更多操作';
    // Only sample wallpaper inside the clipped glass, leaving real desktop pixels untouched.
    const sample = cfg.wallpaperMode === 'custom' || (cfg.wallpaperMode === 'system' && state.hasSystemWallpaper);
    const isPreset = String(cfg.wallpaperMode || '').startsWith('preset-');
    const rawUrl = sample ? 'glass-asset://wallpaper/current?v=' + encodeURIComponent(cfg.customWallpaperPath || 'system') : '';
    const imgCss = rawUrl ? `url("${rawUrl}")` : 'none';
    document.body.classList.toggle('no-sample-layer', !sample && !isPreset);

    if (sample) {
      if (!preblurredWpBlobUrl) {
        root.style.setProperty('--wallpaper', imgCss);
      }
      schedulePreblurredWallpaper(rawUrl, blurPx, cfg.theme || 'light-frost');
    } else {
      clearPreblurredWallpaper();
      root.style.setProperty('--wallpaper', imgCss);
    }

    if (verify && sample) wallpaperLayer.style.backgroundImage = imgCss;
    if (verify && !sample) wallpaperLayer.classList.add('preview-background');
    for (const el of boxesContainer.querySelectorAll('.sample')) el.className = 'sample wp-' + cfg.wallpaperMode;
    audioWaveCtrl?.applyConfig(cfg);
    lyricsWheelCtrl?.applyConfig(cfg);
    syncSettingsUI();
  }

  const expandGlyph = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4h4v4M8 16H4v-4m8-4 4-4M4 16l4-4"/></svg>';
  const plusGlyph = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M10 4.5v11M4.5 10h11"/></svg>';
  const dots = '<svg viewBox="0 0 20 20" fill="currentColor"><circle cx="4" cy="10" r="1.45"/><circle cx="10" cy="10" r="1.45"/><circle cx="16" cy="10" r="1.45"/></svg>';
  let draggingItemPayload = null;
  let targets = null, pendingArrival = null;
  const targetSelector = '.glass-box.drop-target, .move-target.drop-target';

  async function moveItem({from, item}, destination) {
    const arrival = { id: item.id, to: destination?.id };
    pendingArrival = arrival;
    try {
      const result = await api.moveBoxItem(from, destination?.id ?? null, item.id);
      if (!result?.ok) { showToast('分类或文件已变更，请重试'); return; }
      showToast(destination ? '已将「'+item.name+'」移至「'+destination.name+'」'
        : item.source === 'external' ? '已移出分类，原文件未改动' : '已恢复自动分类');
    } catch { showToast('调整分类失败，请重试'); }
    finally { if (pendingArrival === arrival) pendingArrival = null; }
  }

  function finishItemDrag() {
    if (!draggingItemPayload) return;
    draggingItemPayload = null;
    api.itemDrag(false);
    targets?.remove();
    targets = null;
    document.body.classList.remove('sorting-items');
    document.querySelectorAll(targetSelector).forEach(el => el.classList.remove('drop-target'));
    syncSurface();
    retractAllEdgeBoxes(300);
  }

  function bindCategoryDrop(el, box) {
    const allowed = e => draggingItemPayload ? draggingItemPayload.from !== box.id
      : box.isCustom && Array.from(e.dataTransfer?.types || []).includes('Files');
    el.addEventListener('dragover', e => {
      if (!allowed(e)) return;
      e.preventDefault();
      e.stopPropagation();
      pointer = { x:e.clientX, y:e.clientY };
      e.dataTransfer.dropEffect = draggingItemPayload && !box.shelf ? 'move' : 'copy';
      if (!el.classList.contains('drop-target')) {
        document.querySelectorAll(targetSelector).forEach(b=>b.classList.remove('drop-target'));
        el.classList.add('drop-target');
        if (el.classList.contains('edge-box')) {
          clearTimeout(el._edgeCloseTimer);
          el.classList.add('is-edge-open');
          syncSurface();
        }
      }
    });
    el.addEventListener('dragleave', e => {
      if (!el.contains(e.relatedTarget)) el.classList.remove('drop-target');
    });
    el.addEventListener('drop', async e => {
      el.classList.remove('drop-target');
      if (!allowed(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const source = draggingItemPayload;
      if (source) {
        pointer = { x:e.clientX, y:e.clientY };
        finishItemDrag();
        if (box.shelf) api.collectItem(source.item.path);
        else await moveItem(source, box);
        return;
      }
      // A file dragged from Explorer is still added by reference to a custom box.
      const files = Array.from(e.dataTransfer.files || [], f=>api.getFilePath(f)).filter(Boolean);
      if (files.length) {
        try {
          const result = await api.addItemsToCustomBox(box.id, files);
          showToast(result?.ok ? '已加入「'+box.name+'」' : '添加失败');
        } catch { showToast('添加失败，请重试'); }
      }
    });
  }

  // The compact strip keeps off-page, tucked and currently empty categories
  // reachable without rebuilding the source DOM in the middle of a Windows drag.
  function showDragTargets(from) {
    targets = document.createElement('div');
    targets.className = 'move-strip interactive-surface';
    const boxes = state.scan.boxes.slice();
    for (const cat of state.scan.builtinCategories || []) {
      if (!boxes.some(b=>b.id===cat.id)) boxes.push(cat);
    }
    if (state.config.shelfEnabled) boxes.push({id:'file-shelf',name:'暂存',accent:'#7592bf',shelf:true});
    for (const box of boxes) {
      if (box.id === from) continue;
      const chip = document.createElement('div');
      chip.className = 'move-target';
      chip.dataset.boxId = box.id;
      chip.style.setProperty('--tone', box.accent || '#5477f2');
      chip.textContent = box.name;
      chip.title = box.shelf ? '仅暂存，不改变分类' : '移至「'+box.name+'」';
      bindCategoryDrop(chip,box);
      targets.appendChild(chip);
    }
    targets.addEventListener('dragover', e=>{
      const r = targets.getBoundingClientRect();
      if (e.clientY<r.top+14) targets.scrollTop -= 14;
      if (e.clientY>r.bottom-14) targets.scrollTop += 14;
    }, true);
    document.body.appendChild(targets);
  }

  function bindItemDrag(tile,item,box) {
    tile.draggable = true;
    tile.addEventListener('dragstart', e => {
      if (!e.dataTransfer) return;
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('text/plain', item.path);
      e.dataTransfer.setData('application/x-glassdesk-item', item.path);
      const img = tile.querySelector('img');
      if (img?.naturalWidth) e.dataTransfer.setDragImage(img, 18, 18);
      draggingItemPayload = {from:box.id,item};
      api.itemDrag(true);
      document.body.classList.add('sorting-items');
      showDragTargets(box.id);
      syncSurface();
    });
    tile.addEventListener('dragend', finishItemDrag);
  }

  // Keep the drag inside GlassDesk when crossing transparent desktop gaps.
  document.addEventListener('dragover', e => {
    if (!draggingItemPayload) return;
    e.preventDefault();
    e.dataTransfer.dropEffect='none';
  });
  document.addEventListener('drop', e => {
    if (draggingItemPayload) { e.preventDefault(); finishItemDrag(); }
  });

  function renderBoxes(added = new Set(), { animateEdgeTuck = false } = {}) {
    if (!state.scan) return;
    const cfg = state.config;
    const orgMode = getOrganizeMode();
    document.body.dataset.organizeMode = orgMode;

    if (orgMode === 'dock-chest') {
      boxesContainer.replaceChildren();
      chestCarouselCtrl?.refresh();
      syncSurface();
      return;
    }

    const isEdgePeek = orgMode === 'edge-peek';
    const layout = isEdgePeek
      ? Shelves.edgeLayout(state.scan.boxes, cfg, page)
      : Shelves.layout(state.scan.boxes, cfg, page);
    page = layout.page;
    const scroll = new Map(Array.from(boxesContainer.children, el =>
      [el.dataset.boxId, el.querySelector('.shelf-grid')?.scrollTop || 0]));
    boxesContainer.replaceChildren();
    for (const itemLayout of layout.result) {
      const { box, width, height, cols, cell, header, x, y, edgeSide } = itemLayout;
      const el = document.createElement('article');
      el.className = 'glass-box interactive-surface' + (isEdgePeek ? ' edge-box edge-' + edgeSide : '');
      el.dataset.boxId = box.id;
      if (isEdgePeek) el.dataset.edgeSide = edgeSide;
      el.classList.toggle('is-expanding-source', state.activeBoxId === box.id);
      el.style.width = width + 'px';
      el.style.height = height + 'px';
      el.style.setProperty('--cols', cols);
      el.style.setProperty('--cell', cell + 'px');
      el.style.setProperty('--head', header + 'px');
      el.style.setProperty('--tint', box.accent);
      Shelves.place(el, x, y);
      Liquid.contrast(el);
      el.innerHTML = '<div class="sample"></div>' +
        (isEdgePeek
          ? '<div class="edge-peek-tab" aria-hidden="true">' +
              '<span class="edge-tab-dot"></span>' +
              '<span class="edge-tab-title">' + escapeHtml(box.name) + '</span>' +
              '<span class="edge-tab-count">' + box.items.length + '</span>' +
            '</div>'
          : '') +
        '<div class="box-header">' +
        '<i class="symbol">' + (CATEGORY_SVGS[box.icon] || CATEGORY_SVGS.star) + '</i>' +
        '<h2>' + escapeHtml(box.name) + '</h2><span class="number">' + box.items.length + '</span>' +
        '<span class="spacer"></span>' +
        (layout.pages > 1 ? '<button class="next" title="下一页分组">' + (page + 1) + '/' + layout.pages + ' ›</button>' : '') +
        '<button class="add-cat" title="新建自定义分类栏">' + plusGlyph + '</button>' +
        '<button class="more" title="分类管理与设置">' + dots + '</button>' +
        '<button class="expand" title="扩散到屏幕中央展开">' + expandGlyph + '</button></div>' +
        '<div class="shelf-grid"></div>';
      el.querySelector('.sample').classList.add('wp-' + cfg.wallpaperMode);
      const grid = el.querySelector('.shelf-grid');
      if (!box.items.length) grid.innerHTML = '<span class="box-empty-placeholder">' + (box.isCustom ? '拖入项目或点右上角编辑添加' : '暂无项目') + '</span>';
      box.items.forEach(item => {
        const tile = document.createElement('button');
        tile.className = 'shelf-item';
        tile.draggable = true;
        tile.innerHTML = '<img draggable="false" alt="" src="' + (item.iconUrl || FALLBACK_ITEM_SVG) + '"><span>' + escapeHtml(item.name) + '</span>';
        tile.onclick = e => {
          e.stopPropagation();
          hideContextMenu();
          if ((state.config.singleClickOpen && e.detail === 1) || e.detail === 0) openItemAction(item);
        };
        tile.ondblclick = e => {
          e.stopPropagation();
          if (!state.config.singleClickOpen) openItemAction(item);
        };
        tile.oncontextmenu = e => {
          e.stopPropagation(); e.preventDefault();
          showItemContextMenu(e.clientX, e.clientY, item, box);
        };
        bindItemDrag(tile, item, box);
        grid.append(tile);
        if (added.has(item.id) && Shelves.motion()) {
          tile.animate([{ transform: 'translateY(-20px) scale(.65)', opacity: 0 },
            { transform: 'translateY(3px) scale(1.08)', opacity: 1, offset: .7 },
            { transform: 'none', opacity: 1 }], { duration: 460, easing: 'ease-out' });
        }
      });

      bindCategoryDrop(el, box);

      const expand = () => openBoxWithDiffusionAnimation(box.id, el);
      el.onclick = () => {
        if (isEdgePeek && !el.classList.contains('is-edge-open')) {
          el.classList.add('is-edge-open');
          syncSurface();
          return;
        }
        if (!el.dataset.moved) expand();
      };
      el.querySelector('.next')?.addEventListener('click', e => {
        e.stopPropagation();
        page = (page + 1) % layout.pages;
        renderBoxes();
      });
      el.querySelector('.add-cat').onclick = e => {
        e.stopPropagation();
        openCategoryDialog(null);
      };
      const menu = e => {
        e.preventDefault(); e.stopPropagation();
        const items = [
          { label: '展开「' + box.name + '」', onClick: expand },
          { label: '+ 新建自定义分类栏', onClick: () => openCategoryDialog(null) },
        ];
        if (box.isCustom) {
          items.push({ label: '编辑分类 / 勾选项目', onClick: () => openCategoryDialog(box) });
          items.push({
            label: '删除此自定义分类',
            onClick: async () => {
              await api.deleteCustomBox(box.id);
              showToast(`已删除分类栏「${box.name}」（原文件不受影响）`);
            },
          });
        }
        items.push(
          { divider: true },
          {
            label: (orgMode === 'default' ? '✓ ' : '') + '整理模式：默认显示',
            onClick: () => api.updateConfig({ organizeMode: 'default' }),
          },
          {
            label: (orgMode === 'edge-peek' ? '✓ ' : '') + '整理模式：半隐藏（边缘悬停）',
            onClick: () => api.updateConfig({ organizeMode: 'edge-peek' }),
          },
          {
            label: (orgMode === 'dock-chest' ? '✓ ' : '') + '整理模式：全隐藏（Dock 文件管理集）',
            onClick: () => api.updateConfig({ organizeMode: 'dock-chest' }),
          },
          { divider: true },
          { label: '搜索桌面项目', onClick: openSpotlight },
          { label: '自动排列分组', onClick: resetLayout },
          { label: '重播归类动画', onClick: replay },
          { label: '桌面与 Dock 设置', onClick: openSettings },
          { label: '切回原桌面', onClick: api.hideHub }
        );
        showMenu(e.clientX, e.clientY, items);
      };
      el.oncontextmenu = menu;
      el.addEventListener('pointermove', e => {
        if (dragging) return;
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', (e.clientX - r.left) + 'px');
        el.style.setProperty('--my', (e.clientY - r.top) + 'px');
      });
      el.querySelector('.more').onclick = menu;

      if (isEdgePeek) {
        // Hover over protruding edge tab smoothly slides out the full box; leaving smoothly retracts it
        el.addEventListener('pointerenter', () => {
          clearTimeout(el._edgeCloseTimer);
          clearTimeout(el._edgeShapeTimer);
          if (!el.classList.contains('is-edge-open')) {
            el.classList.add('is-edge-open');
            syncSurface();
          }
        });
        el.addEventListener('pointerleave', () => {
          clearTimeout(el._edgeCloseTimer);
          clearTimeout(el._edgeShapeTimer);
          el._edgeCloseTimer = setTimeout(() => {
            if (dragging || draggingItemPayload || menuOpen() || modalOpen()) return;
            el.classList.remove('is-edge-open');
            el._edgeShapeTimer = setTimeout(() => {
              if (!el.classList.contains('is-edge-open')) syncSurface();
            }, 350);
          }, 230);
        });
      } else {
        Shelves.drag(el, {
          start() { dragging = true; syncSurface(); },
          end(pos) {
            dragging = false;
            api.updateConfig({ layoutMode: 'free', boxPositions: { [box.id]: pos } });
            syncSurface();
          }
        });
      }

      boxesContainer.append(el);
      grid.scrollTop = scroll.get(box.id) || 0;

      if (isEdgePeek && animateEdgeTuck && Shelves.motion()) {
        const fromX = edgeSide === 'right' ? '0px' : '0px';
        const toX = edgeSide === 'right' ? 'calc(100% - var(--peek-w))' : 'calc(-100% + var(--peek-w))';
        el.animate(
          [
            { transform: `translate3d(${fromX}, 0, 0)`, opacity: 0.96 },
            { transform: `translate3d(${toX}, 0, 0)`, opacity: 1 },
          ],
          { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
        );
      }
    }
    syncSurface();
  }

  function resetLayout() {
    page = 0;
    api.updateConfig({ layoutMode: 'grid', boxPositions: null }).then(() => renderBoxes());
    closeSettings();
  }

  function replay() {
    finishIntro?.();
    finishReveal?.();
    hideContextMenu();
    settingsBackdrop.classList.add('hidden');
    spotlightBackdrop.classList.add('hidden');
    newboxBackdrop.classList.add('hidden');
    dissolveBackdrop(1);
    document.body.classList.remove('modal-open');
    if (state.activeBoxId) {
      closeExpandedModal();
      setTimeout(replay, 380);
      return;
    }
    if (getOrganizeMode() !== 'default') {
      api.introComplete();
      syncSurface();
      return;
    }
    if (page !== 0) { page = 0; renderBoxes(); }
    for (const grid of boxesContainer.querySelectorAll('.shelf-grid')) grid.scrollTop = 0;
    if (!Shelves.motion()) { api.introComplete(); syncSurface(); return; }
    finishIntro = Shelves.gather(boxesContainer, state.scan.boxes, origins, () => {
      finishIntro = null;
      api.introComplete();
      syncSurface();
    });
    syncSurface();
  }

  async function openBoxWithDiffusionAnimation(boxId, sourceEl) {
    if (state.activeBoxId || state.isAnimatingModal) return;
    hideContextMenu();
    finishIntro?.();
    finishReveal?.();
    const box = state.scan?.boxes.find((b) => b.id === boxId);
    if (!box) return;

    state.isAnimatingModal = true;
    state.activeBoxId = boxId;
    state.modalSearch = '';
    modalItemsGrid.scrollTop = 0;
    state.selectedItemId = null;
    modalSearchInput.value = '';

    // Capture original box geometry BEFORE hiding boxes & elevating window to top
    const isDomEl = sourceEl && typeof sourceEl.getBoundingClientRect === 'function';
    const srcRect = isDomEl
      ? sourceEl.getBoundingClientRect()
      : (sourceEl && Number.isFinite(sourceEl.left)
          ? sourceEl
          : { left: innerWidth / 2 - 160, top: innerHeight / 2 - 180, width: 320, height: 360 });

    // Populate centered modal content
    populateExpandedModal(box);
    if (isDomEl) sourceEl.classList.add('is-expanding-source');

    // Capture real background & begin smooth frosted-glass blur bloom (0px -> 13px)
    await prepareAndShowBackdrop(420);
    if (state.activeBoxId !== boxId) {
      state.isAnimatingModal = false;
      return;
    }

    // Prepare backdrop & unclip window shape immediately BEFORE frame 1 of diffusion animation
    expandedBackdrop.classList.remove('hidden');
    expandedBackdrop.classList.remove('visible');
    syncSurface();
    expandedModal.style.transform = '';
    expandedModal.style.opacity = '';
    const dstRect = expandedModal.getBoundingClientRect();

    // Calculate exact center-to-center delta and scale ratios
    const dx = srcRect.left + srcRect.width / 2 - (dstRect.left + dstRect.width / 2);
    const dy = srcRect.top + srcRect.height / 2 - (dstRect.top + dstRect.height / 2);
    const sx = Math.max(0.18, srcRect.width / dstRect.width);
    const sy = Math.max(0.18, srcRect.height / dstRect.height);

    // Start FLIP morph on next frame after window shape is restored to full workArea
    expandedModal.style.opacity = '0';
    requestAnimationFrame(() => {
      expandedModal.style.opacity = '';
      expandedBackdrop.classList.add('visible');

      const anim = expandedModal.animate(
        [
          {
            transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
            borderRadius: '38px',
            opacity: 0.55,
            filter: 'blur(3px)',
          },
          {
            transform: `translate3d(${dx * 0.14}px, ${dy * 0.14}px, 0) scale(${0.96 + (1 - sx) * 0.04}, ${0.96 + (1 - sy) * 0.04})`,
            borderRadius: '31px',
            opacity: 0.96,
            filter: 'blur(0px)',
            offset: 0.62,
          },
          {
            transform: 'translate3d(0, 0, 0) scale(1, 1)',
            borderRadius: '30px',
            opacity: 1,
            filter: 'blur(0px)',
          },
        ],
        {
          duration: Shelves.motion() ? 460 : 1,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'none',
        }
      );

      const finishAnim = () => {
        state.isAnimatingModal = false;
        if (state.closeRequested) {
          state.closeRequested = false;
          closeExpandedModal();
        }
      };
      anim.onfinish = finishAnim;
      anim.oncancel = finishAnim;
    });
  }

  function closeExpandedModal() {
    if (!state.activeBoxId) return;
    if (state.isAnimatingModal) {
      state.closeRequested = expandedBackdrop.classList.contains('visible');
      return;
    }
    state.isAnimatingModal = true;
    hideContextMenu();

    const sourceEl = boxesContainer.querySelector(`.glass-box[data-box-id="${CSS.escape(state.activeBoxId)}"]`);
    expandedBackdrop.classList.remove('visible');

    // Smoothly un-blur & fade out the frosted glass background in exact lockstep with the modal shrinking
    const backdropDone = dissolveBackdrop(310);

    if (sourceEl) {
      const srcRect = sourceEl.getBoundingClientRect();
      const dstRect = expandedModal.getBoundingClientRect();
      const dx = srcRect.left + srcRect.width / 2 - (dstRect.left + dstRect.width / 2);
      const dy = srcRect.top + srcRect.height / 2 - (dstRect.top + dstRect.height / 2);
      const sx = Math.max(0.18, srcRect.width / dstRect.width);
      const sy = Math.max(0.18, srcRect.height / dstRect.height);

      const anim = expandedModal.animate(
        [
          {
            transform: 'translate3d(0, 0, 0) scale(1, 1)',
            borderRadius: '30px',
            opacity: 1,
          },
          {
            transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
            borderRadius: '38px',
            opacity: 0.14,
          },
        ],
        {
          duration: Shelves.motion() ? 310 : 1,
          easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
          fill: 'forwards',
        }
      );

      Promise.all([anim.finished.catch(() => {}), backdropDone]).then(() => {
        anim.cancel();
        lastClosedBoxId = state.activeBoxId;
        boxesContainer.querySelectorAll('.is-expanding-source').forEach(el => el.classList.remove('is-expanding-source'));
        expandedBackdrop.classList.add('hidden');
        state.activeBoxId = null;
        state.isAnimatingModal = false;
      });
    } else {
      const anim = expandedModal.animate(
        [
          { transform: 'scale(1)', opacity: 1 },
          { transform: 'scale(0.92) translateY(14px)', opacity: 0 },
        ],
        { duration: Shelves.motion() ? 240 : 1, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
      );
      Promise.all([anim.finished.catch(() => {}), backdropDone]).then(() => {
        anim.cancel();
        lastClosedBoxId = state.activeBoxId;
        expandedBackdrop.classList.add('hidden');
        state.activeBoxId = null;
        state.isAnimatingModal = false;
      });
    }
  }

  function populateExpandedModal(box) {
    modalBadge.style.background = `linear-gradient(135deg, ${box.accent}, ${shadeColor(box.accent, -24)})`;
    modalBadge.innerHTML = CATEGORY_SVGS[box.icon] || CATEGORY_SVGS.folder;
    modalTitle.textContent = box.name;
    modalSubtitle.textContent = box.subtitle;
    modalCount.textContent = `${box.items.length} 项`;
    modalEditBox.classList.toggle('hidden', !box.isCustom);
    modalDeleteBox.classList.toggle('hidden', !box.isCustom);
    renderModalItems(box);
  }

  function renderModalItems(box) {
    const query = state.modalSearch.trim().toLowerCase();
    let items = box.items.filter((it) => {
      if (!query) return true;
      return it.name.toLowerCase().includes(query) || it.fileName.toLowerCase().includes(query);
    });

    if (state.modalSort === 'mtime') {
      items = [...items].sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));
    } else if (state.modalSort === 'ext') {
      items = [...items].sort((a, b) => a.ext.localeCompare(b.ext) || a.name.localeCompare(b.name, 'zh-CN'));
    } else {
      items = [...items].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    }

    modalCount.textContent = query ? `${items.length} / ${box.items.length} 项` : `${box.items.length} 项`;
    modalItemsGrid.classList.toggle('list-view', state.modalListView);
    modalItemsGrid.innerHTML = '';

    if (items.length === 0) {
      modalItemsGrid.innerHTML = `<div class="box-empty-placeholder" style="height:180px">没有匹配的项目</div>`;
      return;
    }

    items.forEach((item, idx) => {
      const tile = document.createElement('div');
      tile.className = 'item-tile';
      if (state.selectedItemId === item.id) tile.classList.add('selected');
      tile.style.animationDelay = `${Math.min(idx * 14, 240)}ms`;

      if (state.modalListView) {
        tile.innerHTML = `
          <img src="${item.iconUrl || FALLBACK_ITEM_SVG}" alt="" loading="lazy" />
          <div class="item-tile-meta">
            <div class="item-tile-label">${escapeHtml(item.name)}</div>
            <div class="item-tile-sub">${escapeHtml(item.isDir ? '文件夹' : `${String(item.ext || '').toUpperCase()} · ${formatBytes(item.size)}`)}</div>
          </div>
        `;
      } else {
        tile.innerHTML = `
          <img src="${item.iconUrl || FALLBACK_ITEM_SVG}" alt="" loading="lazy" />
          <div class="item-tile-label">${escapeHtml(item.name)}</div>
        `;
      }

      tile.querySelector('img').draggable = false;
      bindItemDrag(tile, item, box);
      tile.addEventListener('click', (e) => {
        e.stopPropagation();
        hideContextMenu();
        state.selectedItemId = item.id;
        modalItemsGrid.querySelectorAll('.item-tile.selected').forEach((n) => n.classList.remove('selected'));
        tile.classList.add('selected');
        if (state.config?.singleClickOpen && e.detail === 1) {
          openItemAction(item);
        }
      });

      tile.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (!state.config?.singleClickOpen) {
          openItemAction(item);
        }
      });

      tile.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        showItemContextMenu(e.clientX, e.clientY, item, box);
      });

      modalItemsGrid.appendChild(tile);
    });
  }

  async function openItemAction(item) {
    const res = await window.glassAPI.openItem(item.path);
    if (!res?.ok) {
      showToast(`打开失败: ${res?.error || '无法访问目标'}`);
    }
  }

  /* === Right-Click Frosted Context Menu === */
  function showItemContextMenu(x, y, item, box) {
    const customBoxes = (state.scan?.boxes || []).filter((b) => b.isCustom);
    const actions = [
      { label: '打开项目', onClick: () => openItemAction(item) },
      ...(state.config.shelfEnabled ? [{label:'暂存到文件中转站',onClick:()=>api.collectItem(item.path)}] : []),
      { label: '在资源管理器中定位', onClick: () => window.glassAPI.revealItem(item.path) },
      {
        label: '固定到底部 Dock 栏',
        onClick: async () => {
          const r = await window.glassAPI.pinToDock(item);
          showToast(r.alreadyPinned ? '该项目已在 Dock 栏中' : `已将「${item.name}」固定到 Dock 栏`);
        },
      },
      {
        label: '复制完整路径',
        onClick: async () => {
          await window.glassAPI.copyPath(item.path);
          showToast('已复制路径到剪贴板');
        },
      },
    ];

    if (box && item.manualCategory === box.id && !box.isCustom) {
      actions.push({
        label: item.source === 'external' ? '移出分类（不删原文件）' : '恢复自动分类',
        onClick: () => moveItem({from:box.id, item}, null),
      });
    }
    if (box?.isCustom) {
      actions.push({ divider: true });
      actions.push({
        label: `从「${box.name}」移出（不删原文件）`,
        onClick: async () => {
          await window.glassAPI.removeItemFromCustomBox(box.id, item.path);
          showToast(`已从「${box.name}」移出`);
        },
      });
    } else if (customBoxes.length > 0) {
      actions.push({ divider: true });
      customBoxes.forEach((cb) => {
        actions.push({
          label: `加入分组「${cb.name}」`,
          onClick: async () => {
            await window.glassAPI.addItemToCustomBox(cb.id, item.path);
            showToast(`已添加到分组「${cb.name}」`);
          },
        });
      });
    }

    showMenu(x, y, actions);
  }

  function showMenu(x, y, actions) {
    contextMenu.innerHTML = '';
    actions.forEach((act) => {
      if (act.divider) {
        const d = document.createElement('div');
        d.className = 'ctx-divider';
        contextMenu.appendChild(d);
        return;
      }
      const btn = document.createElement('button');
      btn.className = 'ctx-item';
      btn.textContent = act.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        hideContextMenu();
        act.onClick();
      });
      contextMenu.appendChild(btn);
    });

    contextMenu.classList.remove('hidden');
    const mw = contextMenu.offsetWidth;
    const mh = contextMenu.offsetHeight;
    const left = Math.min(x, window.innerWidth - mw - 12);
    const top = Math.min(y, window.innerHeight - mh - 12);
    contextMenu.style.left = `${Math.max(8, left)}px`;
    contextMenu.style.top = `${Math.max(8, top)}px`;
    syncSurface();
  }

  function hideContextMenu() {
    if (contextMenu.classList.contains('hidden')) return;
    contextMenu.classList.add('hidden');
    syncSurface();
    retractAllEdgeBoxes(140);
  }

  /* === Spotlight Search === */
  async function openSpotlight() {
    hideContextMenu();
    await prepareAndShowBackdrop(320);
    spotlightBackdrop.classList.remove('hidden');
    spotlightInput.value = '';
    state.spotlightIndex = 0;
    renderSpotlightResults('');
    setTimeout(() => spotlightInput.focus(), 20);
  }

  function closeSpotlight() {
    closeOverlaySmoothly(spotlightBackdrop, document.getElementById('spotlight-dialog'));
  }

  function renderSpotlightResults(query) {
    const q = query.trim().toLowerCase();
    const all = state.scan?.allItems || [];
    const matches = (q
      ? all.filter((i) => i.name.toLowerCase().includes(q) || i.fileName.toLowerCase().includes(q))
      : all.slice(0, 12)
    ).slice(0, 18);

    state.spotlightMatches = matches;
    state.spotlightIndex = Math.min(state.spotlightIndex, Math.max(0, matches.length - 1));
    spotlightResults.innerHTML = '';

    if (matches.length === 0) {
      spotlightResults.innerHTML = `<div style="padding:26px;text-align:center;color:var(--text-muted);font-size:13px">未找到匹配的桌面项目</div>`;
      return;
    }

    const boxNames = new Map((state.scan?.boxes || []).map((b) => [b.id, b.name]));

    matches.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'spotlight-row' + (idx === state.spotlightIndex ? ' active' : '');
      row.innerHTML = `
        <img src="${item.iconUrl || FALLBACK_ITEM_SVG}" alt="" />
        <div class="spotlight-row-info">
          <div class="spotlight-row-name">${escapeHtml(item.name)}</div>
          <div class="spotlight-row-cat">${escapeHtml(boxNames.get(item.category) || '桌面项目')} · ${escapeHtml(item.fileName)}</div>
        </div>
      `;
      row.addEventListener('mouseenter', () => {
        state.spotlightIndex = idx;
        updateSpotlightActiveRow();
      });
      row.addEventListener('click', () => {
        closeSpotlight();
        openItemAction(item);
      });
      spotlightResults.appendChild(row);
    });
  }

  function updateSpotlightActiveRow() {
    spotlightResults.querySelectorAll('.spotlight-row').forEach((r, idx) => {
      r.classList.toggle('active', idx === state.spotlightIndex);
    });
  }

  function updateBridgeStatusUI(st) {
    const pill = document.getElementById('netease-bridge-status');
    if (!pill) return;
    const connected = Boolean(st?.connected || st?.bridgeConnected);
    const port = st?.port || st?.bridgePort;
    pill.classList.toggle('is-connected', connected);
    pill.textContent = connected
      ? `已连接 · 0ms 精确同步${port ? ` (:${port})` : ''}`
      : '未连接（常规模式）';
  }

  /* === Settings Modal === */
  async function openSettings() {
    hideContextMenu();
    syncSettingsUI();
    api.getAutoStart?.().then((res) => {
      const el = document.getElementById('chk-auto-start');
      if (el && res) el.checked = Boolean(res.enabled);
    }).catch(() => {});
    api.getNetEaseBridgeStatus?.().then(updateBridgeStatusUI).catch(() => {});
    await prepareAndShowBackdrop(320);
    settingsBackdrop.classList.remove('hidden');
  }

  function closeSettings() {
    closeOverlaySmoothly(settingsBackdrop, document.getElementById('settings-dialog'));
  }

  const ORGANIZE_MODE_DESCS = {
    default: '默认在桌面完整显示所有磨砂分类框。',
    'edge-peek': '分类框全部嵌入屏幕边缘，仅露出分类名标签；鼠标悬停标签即顺滑展开，移走自动收回。',
    'dock-chest': '隐藏桌面分类框，并在 Dock 回收站左侧新增「文件管理集」；点击后底部 3 框从 Dock 依次展开、左右边缘与顶部 3 框接力弹出，中央浮现快捷功能转盘，点空白处沿原路径动画收回。',
  };

  function syncSettingsUI() {
    const cfg = state.config;
    if (!cfg) return;

    const orgMode = cfg.organizeMode || 'default';
    document.querySelectorAll('#setting-organize-mode .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === orgMode);
    });
    const orgDesc = document.getElementById('organize-mode-desc');
    if (orgDesc) orgDesc.textContent = ORGANIZE_MODE_DESCS[orgMode] || ORGANIZE_MODE_DESCS.default;

    document.querySelectorAll('#setting-theme-group .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === cfg.theme);
    });
    document.querySelectorAll('#setting-wallpaper-group .wp-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === cfg.wallpaperMode);
    });
    document.querySelectorAll('#setting-dock-pos .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === cfg.dock.position);
    });

    const inputBlur = document.getElementById('input-blur');
    const inputOpacity = document.getElementById('input-opacity');
    const inputDockSize = document.getElementById('input-dock-size');
    const inputDockMag = document.getElementById('input-dock-mag');

    inputBlur.value = cfg.glassBlur;
    document.getElementById('val-blur').textContent = `${cfg.glassBlur}px`;

    const opPct = Math.round((cfg.glassOpacity ?? 0.24) * 100);
    inputOpacity.value = opPct;
    document.getElementById('val-opacity').textContent = `${opPct}%`;

    inputDockSize.value = cfg.dock.iconSize;
    document.getElementById('val-dock-size').textContent = `${cfg.dock.iconSize}px`;

    inputDockMag.value = cfg.dock.magnification;
    document.getElementById('val-dock-mag').textContent = `${Number(cfg.dock.magnification).toFixed(2)}x`;

    document.getElementById('chk-dock-visible').checked = Boolean(cfg.dock.visible);
    const syncTb = document.getElementById('chk-dock-sync-taskbar');
    if (syncTb) syncTb.checked = cfg.dock.syncTaskbar !== false;
    document.getElementById('chk-dock-autohide').checked = Boolean(cfg.dock.autoHide);
    const hideMaxEl = document.getElementById('chk-dock-hide-maximized');
    if (hideMaxEl) hideMaxEl.checked = cfg.dock.hideOnMaximized !== false;
    document.getElementById('chk-hide-icons').checked = Boolean(cfg.hideOriginalIcons && cfg.showPublicDesktop);
    document.getElementById('chk-hide-icons').disabled = !cfg.showPublicDesktop;
    const playIntroEl = document.getElementById('chk-play-intro');
    if (playIntroEl) playIntroEl.checked = cfg.playIntroOnLaunch !== false;
    document.getElementById('chk-public-desktop').checked = Boolean(cfg.showPublicDesktop);
    document.getElementById('chk-single-click').checked = Boolean(cfg.singleClickOpen);
    document.getElementById('chk-hide-on-launch').checked = Boolean(cfg.hideHubOnLaunch);

    const waveCfg = cfg.audioWave || {};
    const chkWave = document.getElementById('chk-wave-enabled');
    if (chkWave) chkWave.checked = waveCfg.enabled !== false;
    document.querySelectorAll('#setting-wave-style .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === (waveCfg.style || 'hybrid'));
    });
    document.querySelectorAll('#setting-wave-frame .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === (waveCfg.frame || 'frameless'));
    });
    const waveSens = document.getElementById('input-wave-sens');
    if (waveSens) {
      const sv = Number(waveCfg.sensitivity) || 1.15;
      waveSens.value = sv;
      document.getElementById('val-wave-sens').textContent = `${sv.toFixed(2)}x`;
    }

    const lwCfg = cfg.lyricsWheel || {};
    const chkLw = document.getElementById('chk-lyrics-enabled');
    if (chkLw) chkLw.checked = lwCfg.enabled !== false;
    const chkBridge = document.getElementById('chk-lyrics-bridge');
    if (chkBridge) chkBridge.checked = lwCfg.neteaseBridge !== false;
    document.querySelectorAll('#setting-lyrics-cover .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === (lwCfg.coverMode || 'album'));
    });
    const curFontColor = String(lwCfg.fontColor || '#F4F9FF').toUpperCase();
    document.querySelectorAll('#setting-lyrics-colors .color-dot').forEach((dot) => {
      dot.classList.toggle('active', String(dot.dataset.color || '').toUpperCase() === curFontColor);
    });
    const colorPicker = document.getElementById('input-lyrics-color');
    if (colorPicker && /^#[0-9A-F]{6}$/.test(curFontColor)) {
      colorPicker.value = curFontColor;
    }
  }

  let suppressClickAfterMenuDismiss = 0;

  function setupTransparentClickThrough() {
    const observer = new MutationObserver(syncSurface);
    for (const el of [...overlays, toastEl]) observer.observe(el, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('mousemove', e => {
      pointer = { x: e.clientX, y: e.clientY };
      hitTest();
    });
    window.addEventListener('pointerdown', e => {
      finishIntro?.();
      if (menuOpen() && !e.target.closest('#context-menu')) {
        hideContextMenu();
        if (e.button === 0) {
          suppressClickAfterMenuDismiss = Date.now() + 260;
        }
      }
    }, true);
    window.addEventListener('click', e => {
      if (suppressClickAfterMenuDismiss && Date.now() < suppressClickAfterMenuDismiss && !e.target.closest('#context-menu')) {
        suppressClickAfterMenuDismiss = 0;
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    }, true);
    window.addEventListener('blur', () => {
      hideContextMenu();
      retractAllEdgeBoxes(90);
    });
    document.addEventListener('pointerleave', () => retractAllEdgeBoxes(180));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        hideContextMenu();
        retractAllEdgeBoxes(40);
      }
    });
    let lastResizeW = window.innerWidth;
    let lastResizeH = window.innerHeight;
    window.addEventListener('resize', () => {
      const rw = window.innerWidth;
      const rh = window.innerHeight;
      // Ignore the tiny 4px Wallpaper-Engine-friendly bounds trim when toggling 'chest' mode
      // so opening/closing 文件管理集 never triggers wallpaper re-blur, box rerender, or widget jitter.
      if (Math.abs(rw - lastResizeW) <= 8 && Math.abs(rh - lastResizeH) <= 8) return;
      lastResizeW = rw;
      lastResizeH = rh;
      finishIntro?.();
      finishReveal?.();
      if (state.config) {
        const sample = state.config.wallpaperMode === 'custom' || (state.config.wallpaperMode === 'system' && state.hasSystemWallpaper);
        if (sample) {
          const rawUrl = 'glass-asset://wallpaper/current?v=' + encodeURIComponent(state.config.customWallpaperPath || 'system');
          schedulePreblurredWallpaper(rawUrl, state.config.glassBlur || 28, state.config.theme || 'light-frost');
        }
      }
      if (state.scan) renderBoxes();
      audioWaveCtrl?.place();
      lyricsWheelCtrl?.place();
      syncSurface();
    });
    document.addEventListener('error', e => {
      if (e.target instanceof HTMLImageElement && e.target.src !== FALLBACK_ITEM_SVG) e.target.src = FALLBACK_ITEM_SVG;
    }, true);
  }

  /* === Helpers === */
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function shadeColor(hex, percent) {
    const num = parseInt(hex.replace('#', ''), 16);
    const r = Math.min(255, Math.max(0, (num >> 16) + percent));
    const g = Math.min(255, Math.max(0, ((num >> 8) & 0xff) + percent));
    const b = Math.min(255, Math.max(0, (num & 0xff) + percent));
    return `rgb(${r}, ${g}, ${b})`;
  }

  /* === Create / Edit Custom Category Dialog === */
  function renderCreatorIcons() {
    newboxIconsRow.innerHTML = '';
    CREATOR_ICON_KEYS.forEach((key) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'icon-choice' + (state.newBoxIcon === key ? ' active' : '');
      btn.innerHTML = CATEGORY_SVGS[key] || CATEGORY_SVGS.star;
      btn.onclick = () => {
        state.newBoxIcon = key;
        renderCreatorIcons();
      };
      newboxIconsRow.appendChild(btn);
    });
  }

  function renderCreatorPickerList() {
    const q = (newboxItemFilter.value || '').trim().toLowerCase();
    const all = state.scan?.allItems || [];
    const filtered = q
      ? all.filter((i) => i.name.toLowerCase().includes(q) || i.fileName.toLowerCase().includes(q))
      : all;

    newboxSelectedCount.textContent = `已选 ${state.newBoxSelectedPaths.size} 项`;
    newboxItemList.innerHTML = '';

    if (!filtered.length) {
      newboxItemList.innerHTML = `<div style="grid-column:1/-1;padding:18px;text-align:center;color:var(--text-muted);font-size:12px">没有匹配的桌面项目</div>`;
      return;
    }

    filtered.forEach((item) => {
      const selected = state.newBoxSelectedPaths.has(item.path);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'picker-item' + (selected ? ' selected' : '');
      btn.title = item.path;
      btn.innerHTML = `
        <span class="picker-check">${selected ? '✓' : ''}</span>
        <img src="${item.iconUrl || FALLBACK_ITEM_SVG}" alt="" loading="lazy" />
        <span class="picker-name">${escapeHtml(item.name)}</span>
      `;
      btn.onclick = () => {
        if (state.newBoxSelectedPaths.has(item.path)) {
          state.newBoxSelectedPaths.delete(item.path);
        } else {
          state.newBoxSelectedPaths.add(item.path);
        }
        renderCreatorPickerList();
      };
      newboxItemList.appendChild(btn);
    });
  }

  function syncCreatorColors() {
    document.querySelectorAll('#newbox-colors .color-dot').forEach((d) => {
      d.classList.toggle('active', d.dataset.color === state.newBoxAccent);
    });
  }

  async function openCategoryDialog(existingBox) {
    hideContextMenu();
    await prepareAndShowBackdrop(320);
    settingsBackdrop.classList.add('hidden');
    state.editingBoxId = existingBox ? existingBox.id : null;
    newboxDialogTitle.textContent = existingBox ? `编辑分类栏「${existingBox.name}」` : '新建自定义分类栏';
    newboxConfirmBtn.textContent = existingBox ? '保存修改' : '创建分类栏';
    newboxNameInput.value = existingBox ? existingBox.name : '';
    state.newBoxIcon = existingBox?.icon || 'star';
    state.newBoxAccent = existingBox?.accent || '#4F8BFF';
    state.newBoxSelectedPaths = new Set(existingBox ? (existingBox.itemPaths || []) : []);
    newboxItemFilter.value = '';
    newboxExtsInput.value = (existingBox?.matchExts || []).join(', ');
    newboxKeywordsInput.value = (existingBox?.matchKeywords || []).join(', ');
    newboxExclusiveChk.checked = existingBox ? existingBox.exclusive !== false : true;
    newboxRulesDetails.open = Boolean((existingBox?.matchExts?.length || 0) + (existingBox?.matchKeywords?.length || 0));

    renderCreatorIcons();
    syncCreatorColors();
    renderCreatorPickerList();
    newboxBackdrop.classList.remove('hidden');
    setTimeout(() => newboxNameInput.focus(), 20);
  }

  function closeCategoryDialog() {
    closeOverlaySmoothly(newboxBackdrop, newboxBackdrop.querySelector('.mini-dialog'));
  }

  /* === Bind UI Events === */
  function bindEvents() {
    document.getElementById('btn-refresh').addEventListener('click', async () => {
      const res = await window.glassAPI.refreshDesktop();
      state.hasSystemWallpaper = res.hasSystemWallpaper;
      clearPreblurredWallpaper();
      applyConfig(state.config);
      state.scan = res.scan;
      renderBoxes();
      if (state.activeBoxId) {
        const box = state.scan.boxes.find((b) => b.id === state.activeBoxId);
        if (box) populateExpandedModal(box);
      }
      showToast(`已刷新 · 共识别 ${state.scan.totalItems} 个桌面项目`);
    });

    document.getElementById('btn-layout-toggle').onclick = resetLayout;
    document.getElementById('btn-replay').onclick = replay;
    document.getElementById('chk-hide-icons').onchange = e => api.updateConfig({ hideOriginalIcons: e.target.checked });
    document.getElementById('chk-play-intro').onchange = e => api.updateConfig({ playIntroOnLaunch: e.target.checked });

    for (const box of document.querySelectorAll('[data-feature]')) {
      box.onchange = () => api.updateConfig({[box.dataset.feature]:box.checked});
    }
    document.getElementById('open-shelf').onclick = () => api.collectItem();
    modalCloseBtn.addEventListener('click', closeExpandedModal);
    expandedBackdrop.addEventListener('click', (e) => {
      if (e.target === expandedBackdrop) closeExpandedModal();
    });

    modalSearchInput.addEventListener('input', () => {
      state.modalSearch = modalSearchInput.value;
      const box = state.scan?.boxes.find((b) => b.id === state.activeBoxId);
      if (box) renderModalItems(box);
    });

    modalSortSelect.addEventListener('change', () => {
      state.modalSort = modalSortSelect.value;
      const box = state.scan?.boxes.find((b) => b.id === state.activeBoxId);
      if (box) renderModalItems(box);
    });

    modalViewToggle.addEventListener('click', () => {
      state.modalListView = !state.modalListView;
      const box = state.scan?.boxes.find((b) => b.id === state.activeBoxId);
      if (box) renderModalItems(box);
    });

    modalEditBox.addEventListener('click', () => {
      if (!state.activeBoxId) return;
      const box = state.scan?.boxes.find((b) => b.id === state.activeBoxId);
      if (box && box.isCustom) openCategoryDialog(box);
    });

    modalDeleteBox.addEventListener('click', async () => {
      if (!state.activeBoxId) return;
      const targetId = state.activeBoxId;
      closeExpandedModal();
      await window.glassAPI.deleteCustomBox(targetId);
      showToast('已删除自定义分组（桌面文件未受影响）');
    });

    // Spotlight events
    spotlightBackdrop.addEventListener('click', (e) => {
      if (e.target === spotlightBackdrop) closeSpotlight();
    });
    spotlightInput.addEventListener('input', () => {
      state.spotlightIndex = 0;
      renderSpotlightResults(spotlightInput.value);
    });
    spotlightInput.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.spotlightIndex = Math.min(state.spotlightMatches.length - 1, state.spotlightIndex + 1);
        updateSpotlightActiveRow();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.spotlightIndex = Math.max(0, state.spotlightIndex - 1);
        updateSpotlightActiveRow();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const item = state.spotlightMatches[state.spotlightIndex];
        if (item) {
          closeSpotlight();
          openItemAction(item);
        }
      }
    });

    // Settings Events
    document.getElementById('settings-close-btn').addEventListener('click', closeSettings);
    settingsBackdrop.addEventListener('click', (e) => {
      if (e.target === settingsBackdrop) closeSettings();
    });

    document.querySelectorAll('#setting-organize-mode .seg-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextMode = btn.dataset.val;
        const prevMode = getOrganizeMode();
        if (nextMode === prevMode) return;
        const next = await window.glassAPI.updateConfig({ organizeMode: nextMode });
        applyConfig(next);
        if (nextMode !== 'dock-chest') chestCarouselCtrl?.close({ instant: true });
        renderBoxes(new Set(), { animateEdgeTuck: nextMode === 'edge-peek' });
        if (nextMode === 'edge-peek') showToast('已切换为「半隐藏」：分类栏已嵌入屏幕边缘，悬停标签展开');
        else if (nextMode === 'dock-chest') showToast('已切换为「全隐藏」：点击 Dock 回收站左侧「文件管理集」打开');
        else showToast('已切换为「默认」桌面分类框模式');
      });
    });

    document.querySelectorAll('#setting-theme-group .seg-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const next = await window.glassAPI.updateConfig({ theme: btn.dataset.val });
        applyConfig(next);
      });
    });

    document.querySelectorAll('#setting-wallpaper-group .wp-chip').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const next = await window.glassAPI.updateConfig({ wallpaperMode: btn.dataset.val });
        applyConfig(next);
      });
    });

    document.getElementById('btn-pick-wallpaper').addEventListener('click', async () => {
      const next = await window.glassAPI.pickWallpaper();
      if (next) applyConfig(next);
    });

    document.getElementById('input-blur').addEventListener('input', async (e) => {
      const v = Number(e.target.value);
      document.getElementById('val-blur').textContent = `${v}px`;
      document.documentElement.style.setProperty('--glass-blur', `${v}px`);
      await window.glassAPI.updateConfig({ glassBlur: v });
    });

    document.getElementById('input-opacity').addEventListener('input', async (e) => {
      const pct = Number(e.target.value);
      const v = Number((pct / 100).toFixed(2));
      document.getElementById('val-opacity').textContent = `${pct}%`;
      document.documentElement.style.setProperty('--glass-opacity', `${v}`);
      await window.glassAPI.updateConfig({ glassOpacity: v });
    });

    document.getElementById('input-dock-size').addEventListener('input', async (e) => {
      const v = Number(e.target.value);
      document.getElementById('val-dock-size').textContent = `${v}px`;
      await window.glassAPI.updateConfig({ dock: { iconSize: v } });
    });

    document.getElementById('input-dock-mag').addEventListener('input', async (e) => {
      const v = Number(e.target.value);
      document.getElementById('val-dock-mag').textContent = `${v.toFixed(2)}x`;
      await window.glassAPI.updateConfig({ dock: { magnification: v } });
    });

    document.querySelectorAll('#setting-dock-pos .seg-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const next = await window.glassAPI.updateConfig({ dock: { position: btn.dataset.val } });
        applyConfig(next);
      });
    });

    document.getElementById('chk-dock-visible').addEventListener('change', async (e) => {
      await window.glassAPI.updateConfig({ dock: { visible: e.target.checked } });
    });
    document.getElementById('chk-dock-sync-taskbar').addEventListener('change', async (e) => {
      await window.glassAPI.updateConfig({ dock: { syncTaskbar: e.target.checked } });
    });
    document.getElementById('btn-add-dock-shortcut')?.addEventListener('click', async () => {
      const res = await window.glassAPI.pickDockShortcut();
      if (!res || res.canceled) return;
      if (res.added > 0) {
        showToast(`已添加 ${res.added} 个快捷方式到 Dock 栏`);
      } else {
        showToast('所选项目已在 Dock 栏中');
      }
    });
    document.getElementById('btn-import-taskbar-pins').addEventListener('click', async e => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const res = await window.glassAPI.importTaskbarPins();
        if (!res?.ok) showToast('未读取到固定应用，请检查 Windows 任务栏后重试');
        else if (res.added) showToast('已从 Windows 任务栏同步 ' + res.added + ' 个固定应用到 Dock');
        else showToast('未发现新的固定应用');
      } catch {
        showToast('读取任务栏失败，请稍后重试');
      } finally { btn.disabled = false; }
    });
    document.getElementById('chk-dock-autohide').addEventListener('change', async (e) => {
      await window.glassAPI.updateConfig({ dock: { autoHide: e.target.checked } });
    });
    document.getElementById('chk-dock-hide-maximized')?.addEventListener('change', async (e) => {
      await window.glassAPI.updateConfig({ dock: { hideOnMaximized: e.target.checked } });
    });

    // Audio Wave Settings
    document.getElementById('chk-wave-enabled').addEventListener('change', async (e) => {
      const next = await window.glassAPI.updateConfig({ audioWave: { enabled: e.target.checked } });
      applyConfig(next);
      syncSurface();
    });
    document.querySelectorAll('#setting-wave-style .seg-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const next = await window.glassAPI.updateConfig({ audioWave: { style: btn.dataset.val } });
        applyConfig(next);
      });
    });
    document.querySelectorAll('#setting-wave-frame .seg-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const next = await window.glassAPI.updateConfig({ audioWave: { frame: btn.dataset.val } });
        applyConfig(next);
      });
    });
    document.getElementById('input-wave-sens').addEventListener('input', async (e) => {
      const v = Number(e.target.value);
      document.getElementById('val-wave-sens').textContent = `${v.toFixed(2)}x`;
      await window.glassAPI.updateConfig({ audioWave: { sensitivity: v } });
    });
    document.getElementById('btn-wave-reset-pos').addEventListener('click', async () => {
      const next = await window.glassAPI.updateConfig({ audioWave: { position: null } });
      applyConfig(next);
      syncSurface();
      showToast('声波已重置到桌面中下方');
    });

    // Lyrics Turntable Settings
    document.getElementById('chk-lyrics-enabled')?.addEventListener('change', async (e) => {
      const next = await window.glassAPI.updateConfig({ lyricsWheel: { enabled: e.target.checked } });
      applyConfig(next);
      syncSurface();
    });
    document.querySelectorAll('#setting-lyrics-cover .seg-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const next = await window.glassAPI.updateConfig({ lyricsWheel: { coverMode: btn.dataset.val } });
        applyConfig(next);
      });
    });
    document.querySelectorAll('#setting-lyrics-colors .color-dot').forEach((dot) => {
      dot.addEventListener('click', async () => {
        const next = await window.glassAPI.updateConfig({ lyricsWheel: { fontColor: dot.dataset.color } });
        applyConfig(next);
      });
    });
    document.getElementById('input-lyrics-color')?.addEventListener('input', async (e) => {
      const next = await window.glassAPI.updateConfig({ lyricsWheel: { fontColor: e.target.value } });
      applyConfig(next);
    });
    document.getElementById('btn-lyrics-reset-pos')?.addEventListener('click', async () => {
      const next = await window.glassAPI.updateConfig({ lyricsWheel: { position: null } });
      applyConfig(next);
      syncSurface();
      showToast('歌词转盘已重置到桌面居中位置');
    });
    document.getElementById('chk-lyrics-bridge')?.addEventListener('change', async (e) => {
      const next = await window.glassAPI.updateConfig({ lyricsWheel: { neteaseBridge: e.target.checked } });
      applyConfig(next);
      api.getNetEaseBridgeStatus?.().then(updateBridgeStatusUI).catch(() => {});
    });
    document.getElementById('btn-enable-netease-bridge')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const orig = btn.textContent;
      btn.disabled = true;
      btn.textContent = '正在重启网易云并建立精确连接...';
      try {
        const res = await window.glassAPI.enableNetEaseBridge({ patchShortcuts: true });
        if (res && res.ok) {
          updateBridgeStatusUI({ connected: res.connected, port: res.port });
          if (res.connected) {
            showToast(`已连接网易云毫秒级同步（端口 ${res.port}）${res.patchedShortcuts ? ` · 已同步更新 ${res.patchedShortcuts} 个快捷方式` : ''}`);
          } else {
            showToast('已携带调试参数重启网易云，等待页面加载完成将自动连接');
          }
        } else {
          showToast(res?.error || '未能开启网易云精确同步');
        }
      } finally {
        btn.disabled = false;
        btn.textContent = orig;
      }
    });
    document.getElementById('btn-restore-netease-shortcuts')?.addEventListener('click', async () => {
      const res = await window.glassAPI.restoreNetEaseShortcuts();
      if (res && res.ok) {
        showToast(res.updated > 0 ? `已还原 ${res.updated} 个网易云快捷方式` : '网易云快捷方式已是默认状态');
      }
    });
    document.getElementById('chk-auto-start')?.addEventListener('change', async (e) => {
      const want = e.target.checked;
      const res = await window.glassAPI.setAutoStart(want);
      e.target.checked = Boolean(res?.enabled);
      if (res && res.ok) {
        showToast(res.enabled ? '已开启开机自动启动（写入启动文件夹，不改注册表）' : '已关闭开机自动启动');
      } else {
        showToast('开机自启设置失败，请检查启动文件夹权限');
      }
    });
    document.getElementById('chk-public-desktop').addEventListener('change', async (e) => {
      await window.glassAPI.updateConfig({ showPublicDesktop: e.target.checked });
    });
    document.getElementById('chk-single-click').addEventListener('change', async (e) => {
      const next = await window.glassAPI.updateConfig({ singleClickOpen: e.target.checked });
      applyConfig(next);
    });
    document.getElementById('chk-hide-on-launch').addEventListener('change', async (e) => {
      await window.glassAPI.updateConfig({ hideHubOnLaunch: e.target.checked });
    });
    document.getElementById('btn-quit-app').addEventListener('click', () => window.glassAPI.quitApp());

    // Create / Edit Custom Category Dialog Events
    window.__openCategoryDialog = openCategoryDialog;

    document.getElementById('btn-new-box').addEventListener('click', () => openCategoryDialog(null));
    document.getElementById('newbox-cancel').addEventListener('click', closeCategoryDialog);
    document.getElementById('newbox-close-x').addEventListener('click', closeCategoryDialog);
    newboxBackdrop.addEventListener('click', (e) => {
      if (e.target === newboxBackdrop) closeCategoryDialog();
    });
    newboxItemFilter.addEventListener('input', renderCreatorPickerList);
    document.getElementById('newbox-clear-selection').addEventListener('click', () => {
      state.newBoxSelectedPaths.clear();
      renderCreatorPickerList();
    });
    document.querySelectorAll('#newbox-presets .preset-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        newboxNameInput.value = pill.dataset.name;
        state.newBoxIcon = pill.dataset.icon || 'star';
        state.newBoxAccent = pill.dataset.color || '#4F8BFF';
        renderCreatorIcons();
        syncCreatorColors();
        newboxNameInput.focus();
      });
    });
    document.querySelectorAll('#newbox-colors .color-dot').forEach((dot) => {
      dot.addEventListener('click', () => {
        state.newBoxAccent = dot.dataset.color;
        syncCreatorColors();
      });
    });

    const parseCsv = (str) =>
      String(str || '')
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);

    const submitNewBox = async () => {
      const name = newboxNameInput.value.trim();
      if (!name) {
        showToast('请先输入分类栏名称');
        newboxNameInput.focus();
        return;
      }
      const payload = {
        name,
        icon: state.newBoxIcon,
        accent: state.newBoxAccent,
        itemPaths: Array.from(state.newBoxSelectedPaths),
        matchExts: parseCsv(newboxExtsInput.value),
        matchKeywords: parseCsv(newboxKeywordsInput.value),
        exclusive: newboxExclusiveChk.checked,
      };
      if (state.editingBoxId) {
        await window.glassAPI.updateCustomBox({ id: state.editingBoxId, ...payload });
        closeCategoryDialog();
        showToast(`已更新分类栏「${name}」`);
      } else {
        const layout = getOrganizeMode() === 'edge-peek' ? Shelves.edgeLayout : Shelves.layout;
        const cap = layout(state.scan.boxes, state.config, 0).capacity;
        page = Math.floor(state.scan.boxes.length / Math.max(1, cap));
        await window.glassAPI.createCustomBox(payload);
        closeCategoryDialog();
        showToast(`已创建浅色磨砂分类栏「${name}」`);
      }
    };
    newboxConfirmBtn.addEventListener('click', submitNewBox);
    newboxNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitNewBox();
    });

    // Global Keyboard Shortcuts inside window
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openSpotlight();
        return;
      }
      if (e.key === 'Escape') {
        if (finishIntro) { finishIntro(); return; }
        if (!contextMenu.classList.contains('hidden')) {
          hideContextMenu();
        } else if (!spotlightBackdrop.classList.contains('hidden')) {
          closeSpotlight();
        } else if (!settingsBackdrop.classList.contains('hidden')) {
          closeSettings();
        } else if (!newboxBackdrop.classList.contains('hidden')) {
          closeCategoryDialog();
        } else if (recycleModalCtrl?.isOpen()) {
          recycleModalCtrl.close();
        } else if (chestCarouselCtrl?.isOpen()) {
          chestCarouselCtrl.close();
        } else if (state.activeBoxId) {
          closeExpandedModal();
        }
      }
    });

    window.addEventListener('click', () => hideContextMenu());
  }

  /* === Bootstrap === */
  async function init() {
    audioWaveCtrl = AudioWave.create({
      container: audioWaveWidget,
      onUpdateConfig: async (patch) => {
        const next = await api.updateConfig(patch);
        applyConfig(next);
        syncSurface();
      },
      onDragState: (isDragging) => {
        dragging = isDragging;
        syncSurface();
      },
      onOpenMenu: (x, y, wcfg) => {
        showMenu(x, y, [
          {
            label: (wcfg.style === 'hybrid' ? '✓ ' : '') + '流体 + 细柱融合',
            onClick: () => api.updateConfig({ audioWave: { style: 'hybrid' } }),
          },
          {
            label: (wcfg.style === 'fluid' ? '✓ ' : '') + '对称流体声波',
            onClick: () => api.updateConfig({ audioWave: { style: 'fluid' } }),
          },
          {
            label: (wcfg.style === 'bars' ? '✓ ' : '') + '细腻对称细柱',
            onClick: () => api.updateConfig({ audioWave: { style: 'bars' } }),
          },
          {
            label: (wcfg.style === 'aurora' ? '✓ ' : '') + '极光微粒',
            onClick: () => api.updateConfig({ audioWave: { style: 'aurora' } }),
          },
          { divider: true },
          {
            label: wcfg.frame === 'glass' ? '切换为纯净无框悬浮' : '切换为浅色磨砂玻璃底',
            onClick: () => api.updateConfig({ audioWave: { frame: wcfg.frame === 'glass' ? 'frameless' : 'glass' } }),
          },
          {
            label: '重置回桌面中下方',
            onClick: () => api.updateConfig({ audioWave: { position: null } }),
          },
          {
            label: '隐藏声波（可在设置恢复）',
            onClick: () => api.updateConfig({ audioWave: { enabled: false } }),
          },
          { divider: true },
          { label: '打开声波与桌面设置', onClick: openSettings },
        ]);
      },
    });
    window.__audioWaveDemo = (style) => audioWaveCtrl?.injectDemo(style);

    lyricsWheelCtrl = LyricsWheel.create({
      container: lyricsWheelWidget,
      onUpdateConfig: async (patch) => {
        const next = await api.updateConfig(patch);
        applyConfig(next);
        syncSurface();
      },
      onControlMedia: (action) => api.controlMedia(action),
      onDragState: (isDragging) => {
        dragging = isDragging;
        syncSurface();
      },
      onOpenMenu: (x, y, lwCfg) => {
        showMenu(x, y, [
          {
            label: (lwCfg.coverMode === 'album' ? '✓ ' : '') + '封面：音乐软件歌曲原图',
            onClick: () => api.updateConfig({ lyricsWheel: { coverMode: 'album' } }),
          },
          {
            label: (lwCfg.coverMode === 'colorless' ? '✓ ' : '') + '封面：无色透明玻璃',
            onClick: () => api.updateConfig({ lyricsWheel: { coverMode: 'colorless' } }),
          },
          {
            label: (lwCfg.coverMode === 'grayscale' ? '✓ ' : '') + '封面：歌曲原图去色',
            onClick: () => api.updateConfig({ lyricsWheel: { coverMode: 'grayscale' } }),
          },
          { divider: true },
          {
            label: '字体色：冰霜白',
            onClick: () => api.updateConfig({ lyricsWheel: { fontColor: '#F4F9FF' } }),
          },
          {
            label: '字体色：天空冰蓝',
            onClick: () => api.updateConfig({ lyricsWheel: { fontColor: '#7DD3FC' } }),
          },
          {
            label: '字体色：樱花粉',
            onClick: () => api.updateConfig({ lyricsWheel: { fontColor: '#FBCFE8' } }),
          },
          {
            label: '字体色：曜石深灰（亮色壁纸推荐）',
            onClick: () => api.updateConfig({ lyricsWheel: { fontColor: '#1E293B' } }),
          },
          { divider: true },
          {
            label: '重置转盘位置',
            onClick: () => api.updateConfig({ lyricsWheel: { position: null } }),
          },
          {
            label: '隐藏歌词转盘（可在设置恢复）',
            onClick: () => api.updateConfig({ lyricsWheel: { enabled: false } }),
          },
          { label: '更多颜色与设置...', onClick: openSettings },
        ]);
      },
    });
    window.__lyricsWheelDemo = (opts) => lyricsWheelCtrl?.injectDemo(opts);

    chestCarouselCtrl = ChestCarousel.create({
      stageEl: chestStage,
      ringEl: chestRing,
      wheelEl: chestWheel,
      wheelPointerEl: chestWheelPointer,
      wheelNodesEl: chestWheelNodes,
      wheelHubEl: chestWheelHub,
      hubTitleEl: chestHubTitle,
      hubSubEl: chestHubSub,
      categorySvgs: CATEGORY_SVGS,
      fallbackIcon: FALLBACK_ITEM_SVG,
      escapeHtml,
      motion: Shelves.motion,
      bindItemDrag,
      bindCategoryDrop,
      getScan: () => state.scan,
      getConfig: () => state.config,
      onOpenItem: (item) => openItemAction(item),
      onItemContextMenu: (x, y, item, box) => showItemContextMenu(x, y, item, box),
      onBoxMenu: (x, y, box, cardEl) => {
        const items = [
          {
            label: '聚焦展开「' + box.name + '」',
            onClick: () => {
              const r = cardEl.getBoundingClientRect();
              chestCarouselCtrl.close({ instant: true });
              openBoxWithDiffusionAnimation(box.id, r);
            },
          },
          {
            label: '+ 新建自定义分类栏',
            onClick: () => {
              chestCarouselCtrl.close({ instant: true });
              openCategoryDialog(null);
            },
          },
        ];
        if (box.isCustom) {
          items.push({
            label: '编辑分类 / 勾选项目',
            onClick: () => {
              chestCarouselCtrl.close({ instant: true });
              openCategoryDialog(box);
            },
          });
          items.push({
            label: '删除此自定义分类',
            onClick: async () => {
              await api.deleteCustomBox(box.id);
              showToast(`已删除分类栏「${box.name}」（原文件不受影响）`);
            },
          });
        }
        items.push(
          { divider: true },
          { label: '切回默认桌面分类框', onClick: () => api.updateConfig({ organizeMode: 'default' }) },
          { label: '切换为半隐藏（边缘悬停）', onClick: () => api.updateConfig({ organizeMode: 'edge-peek' }) },
          { label: '桌面与 Dock 设置', onClick: () => { chestCarouselCtrl.close({ instant: true }); openSettings(); } }
        );
        showMenu(x, y, items);
      },
      onExpandBox: (boxId, rect) => openBoxWithDiffusionAnimation(boxId, rect),
      onNewBox: () => openCategoryDialog(null),
      onSpotlight: () => openSpotlight(),
      onRefresh: async () => {
        const res = await window.glassAPI.refreshDesktop();
        state.hasSystemWallpaper = res.hasSystemWallpaper;
        clearPreblurredWallpaper();
        applyConfig(state.config);
        state.scan = res.scan;
        chestCarouselCtrl?.refresh();
        showToast(`已刷新 · 共 ${state.scan.totalItems} 个桌面项目`);
      },
      onRecycleCleaner: () => recycleModalCtrl?.open(),
      onOpenSettings: () => openSettings(),
      onSwitchDefaultMode: async () => {
        const next = await api.updateConfig({ organizeMode: 'default' });
        applyConfig(next);
        renderBoxes();
        showToast('已切回默认桌面分类框模式');
      },
      onStateChange: (isOpen) => {
        api.notifyChestState?.(isOpen);
        syncSurface();
      },
      onHideContextMenu: hideContextMenu,
      isMenuOpen: menuOpen,
    });

    recycleModalCtrl = RecycleModal.create({
      api,
      prepareAndShowBackdrop,
      dissolveBackdrop,
      syncSurface,
      motion: Shelves.motion,
      showToast,
      getBoxRects: () => {
        const rects = [];
        for (const el of boxesContainer.children) {
          if (!el || el.classList.contains('hidden')) continue;
          rects.push({
            x: el.offsetLeft,
            y: el.offsetTop,
            width: el.offsetWidth,
            height: el.offsetHeight,
          });
        }
        return rects;
      },
      closeOtherOverlays: () => {
        hideContextMenu();
        chestCarouselCtrl?.close({ instant: true });
        settingsBackdrop.classList.add('hidden');
        spotlightBackdrop.classList.add('hidden');
        newboxBackdrop.classList.add('hidden');
        if (state.activeBoxId) {
          expandedBackdrop.classList.add('hidden');
          boxesContainer.querySelectorAll('.is-expanding-source').forEach((el) => el.classList.remove('is-expanding-source'));
          state.activeBoxId = null;
        }
      },
    });

    bindEvents();
    setupTransparentClickThrough();

    window.addEventListener('showcase-changed',syncSurface);
    const data = await window.glassAPI.getInitialData();
    origins = data.origins;
    verify = data.verifying;
    state.hasSystemWallpaper = data.hasSystemWallpaper;
    state.scan = data.scan;
    applyConfig(data.config);
    renderBoxes();

    api.onAudioFrame((frame) => {
      audioWaveCtrl?.pushFrame(frame);
    });
    api.onMediaState((st) => {
      Liquid.playing(st?.status === 'Playing');
      lyricsWheelCtrl?.setMediaState(st);
      updateBridgeStatusUI(st);
    });
    api.getMediaState?.().then((st) => {
      if (st) {
        Liquid.playing(st.status === 'Playing');
        lyricsWheelCtrl?.setMediaState(st);
        updateBridgeStatusUI(st);
      }
    });

    api.onDesktopUpdated(scan => {
      const seen = new Set(state.scan.allItems.map(it => it.id));
      const added = new Set(scan.allItems.filter(it => !seen.has(it.id)).map(it => it.id));
      if (draggingItemPayload) finishItemDrag();
      if (pendingArrival) {
        added.add(pendingArrival.id);
        const index = scan.boxes.findIndex(b => b.id === pendingArrival.to);
        if (index >= 0 && !state.activeBoxId && getOrganizeMode() !== 'dock-chest') {
          const layout = getOrganizeMode() === 'edge-peek' ? Shelves.edgeLayout : Shelves.layout;
          page = Math.floor(index / layout(scan.boxes,state.config,0).capacity);
        }
      }
      finishIntro?.();
      finishReveal?.();
      state.scan = scan;
      renderBoxes(added);
      if (pendingArrival && !state.activeBoxId) {
        const dest = Array.from(boxesContainer.children).find(b=>b.dataset.boxId===pendingArrival.to);
        if(dest?.classList.contains('edge-box')){
          dest.classList.add('is-edge-open');
          syncSurface();
          retractAllEdgeBoxes(1200);
        }
        const itemIndex=scan.boxes.find(b=>b.id===pendingArrival.to)?.items.findIndex(i=>i.id===pendingArrival.id);
        dest?.querySelectorAll('.shelf-item')[itemIndex]?.scrollIntoView({block:'nearest'});
      }
      if (state.activeBoxId) {
        const box = scan.boxes.find(b => b.id === state.activeBoxId);
        if (box) populateExpandedModal(box);
        else closeExpandedModal();
      }
      if (!spotlightBackdrop.classList.contains('hidden')) renderSpotlightResults(spotlightInput.value);
    });
    api.onConfigUpdated(cfg => {
      const old = state.config;
      const modeChanged = (cfg.organizeMode || 'default') !== (old?.organizeMode || 'default');
      applyConfig(cfg);
      if (modeChanged && (cfg.organizeMode || 'default') !== 'dock-chest') {
        chestCarouselCtrl?.close({ instant: true });
      }
      if (modeChanged || cfg.layoutDisplayId !== old.layoutDisplayId || cfg.layoutMode !== old.layoutMode || cfg.dock.visible !== old.dock.visible ||
          cfg.dock.iconSize !== old.dock.iconSize || cfg.singleClickOpen !== old.singleClickOpen) {
        renderBoxes(new Set(), { animateEdgeTuck: modeChanged && cfg.organizeMode === 'edge-peek' });
      }
      chestCarouselCtrl?.refresh();
      syncSurface();
    });
    api.onCommand(cmd => {
      if (cmd.type === 'music-idle') Liquid.idle(cmd.idle);
      if (cmd.type === 'enter') {
        entered = true;
        document.body.classList.remove('waiting');
        if (getOrganizeMode() === 'default' && (state.config.playIntroOnLaunch !== false || verify)) {
          // Wait 2 paint frames so Chromium finishes initial GPU upload of blurred wallpaper & icons
          // before starting the fly-in gather animation (eliminates cold-start frame drops!)
          requestAnimationFrame(() => requestAnimationFrame(() => replay()));
        } else {
          api.introComplete();
          syncSurface();
        }
      }
      if (cmd.type === 'toggle-shelf-chest') {
        hideContextMenu();
        if (!chestCarouselCtrl?.isOpen()) {
          if (state.activeBoxId) closeExpandedModal();
          settingsBackdrop.classList.add('hidden');
          spotlightBackdrop.classList.add('hidden');
          newboxBackdrop.classList.add('hidden');
          if (recycleModalCtrl?.isOpen()) recycleModalCtrl.close();
          dissolveBackdrop(1);
          document.body.classList.remove('modal-open');
        }
        chestCarouselCtrl?.toggle(cmd.origin);
      }
      if (cmd.type === 'close-shelf-chest') {
        chestCarouselCtrl?.close();
      }
      if (cmd.type === 'open-new-box') { chestCarouselCtrl?.close({ instant: true }); window.__openCategoryDialog && window.__openCategoryDialog(null); }
      if (cmd.type === 'open-spotlight') { chestCarouselCtrl?.close({ instant: true }); openSpotlight(); }
      if (cmd.type === 'open-settings') { chestCarouselCtrl?.close({ instant: true }); openSettings(); }
      if (cmd.type === 'open-recycle-cleaner') { chestCarouselCtrl?.close({ instant: true }); recycleModalCtrl?.open(); }
      if (cmd.type === 'occlusion') {
        const occ = Boolean(cmd.occluded);
        audioWaveCtrl?.setOccluded(occ);
        lyricsWheelCtrl?.setOccluded(occ);
      }
      if (cmd.type === 'hide-context-menu') hideContextMenu();
      if (cmd.type === 'replay') replay();
    });
    await Promise.race([
      // Share the existing 800 ms deadline. Decode the actual blurred surface
      // alongside icons so its first upload doesn't interrupt the gathering arc.
      Promise.allSettled([
        ...(getOrganizeMode() === 'default' && (state.config.playIntroOnLaunch !== false || verify)
          ? [wallpaperReady] : []),
        ...Array.from(boxesContainer.querySelectorAll('img'), img => img.decode()),
      ]),
      new Promise(resolve => setTimeout(resolve, 800))
    ]);
    setInterval(() => api.heartbeat(), 2000);
    api.ready();
  }

  init().catch(err => { console.error(err); api.quitApp(); });
})();
