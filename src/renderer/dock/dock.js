(() => {
  const api = window.dockAPI;
  const byId = id => document.getElementById(id);
  const wrapper = byId('dock-wrapper');
  const pill = byId('dock-pill');
  const surface = byId('dock-surface');
  const apps = byId('dock-apps-group');
  const openGroup = byId('dock-open-group');
  const utils = byId('dock-utils-group');
  const openSep = byId('open-sep');
  const utilSep = byId('util-sep');
  const prev = byId('prev');
  const next = byId('next');
  const menu = byId('dock-context-menu');
  const picker = byId('dock-window-picker');
  const tooltip = byId('dock-tooltip');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

  // Only these locally drawn symbols are used as markup. File names always use textContent.
  function tile(id, top, bottom, glyph) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
      <defs>
        <linearGradient id="${id}" x1="0" x2=".23" y2="1">
          <stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/>
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="56" height="56" rx="15" fill="url(#${id})"/>
      <rect x="5" y="5" width="54" height="54" rx="14" stroke="white" stroke-opacity=".33"/>
      ${glyph}
    </svg>`;
  }

  const icons = {
    hub: tile('hubBlue', '#81dbff', '#2954d5', `
      <g fill="#fff">
        <rect x="15" y="15" width="14" height="14" rx="4.5"/>
        <rect x="34" y="15" width="15" height="14" rx="4.5" opacity=".77"/>
        <rect x="15" y="34" width="14" height="15" rx="4.5" opacity=".77"/>
        <rect x="34" y="34" width="15" height="15" rx="4.5"/>
      </g>`),
    newBox: tile('newBoxGlass', '#a5d8ff', '#4c7dff', `
      <rect x="14" y="14" width="36" height="36" rx="11" fill="#ffffff" fill-opacity=".26" stroke="#fff" stroke-width="2.2"/>
      <path d="M32 23v18M23 32h18" stroke="#fff" stroke-width="4.4" stroke-linecap="round"/>`),
    search: tile('searchMint', '#61f1db', '#047f9d', `
      <circle cx="29" cy="29" r="13" fill="#22627e" fill-opacity=".34" stroke="#fff" stroke-width="4.5"/>
      <path d="M39 39L49 49" stroke="#fff" stroke-width="6" stroke-linecap="round"/>
      <path d="M21.5 28a8 8 0 0 1 7-6.5" stroke="#fff" stroke-width="2.5" stroke-opacity=".7" stroke-linecap="round"/>`),
    settings: tile('settingsSilver', '#e6effc', '#76869f', `
      <circle cx="32" cy="32" r="21" fill="#40516c" stroke="#fcfdff" stroke-width="1.4"/>
      <g stroke="#c6d3e3" stroke-width="4">
        <circle cx="32" cy="32" r="12"/><circle cx="32" cy="32" r="16" stroke-dasharray="5 5.05"/>
      </g>
      <circle cx="32" cy="32" r="6" fill="#7b8da9" stroke="#e6f0ff" stroke-width="2"/>`),
    trash: `<svg viewBox="0 0 64 64" fill="none">
      <path d="M13 16h38L46 55H18z" fill="#deebf9" fill-opacity=".86" stroke="#fff" stroke-width="2"/>
      <path d="M11 15h42M25 10h14" stroke="#fff" stroke-width="4" stroke-linecap="round"/>
      <path d="M23 24l2 23m7-23v23m9-23-2 23" stroke="#6c86a6" stroke-width="3" stroke-linecap="round"/>
    </svg>`,
    chest: tile('chestFrost', '#7dd3fc', '#2563eb', `
      <rect x="14" y="25" width="36" height="24" rx="6" fill="#ffffff" fill-opacity=".28" stroke="#fff" stroke-width="2.1"/>
      <path d="M13 24.5c0-3.2 2.4-5.5 5.6-5.5h26.8c3.2 0 5.6 2.3 5.6 5.5v3.5H13v-3.5Z" fill="#eef7ff" fill-opacity=".88" stroke="#fff" stroke-width="1.8"/>
      <rect x="20" y="14" width="24" height="5" rx="2.5" fill="#fff" fill-opacity=".55"/>
      <rect x="27" y="25" width="10" height="7" rx="3" fill="#fff"/>
      <circle cx="32" cy="28.5" r="1.5" fill="#2563eb"/>`),
    folder: `<svg viewBox="0 0 64 64"><path d="M4 16q0-5 5-5h16l7 7h24q4 0 4 5v25q0 5-5 5H9q-5 0-5-5z" fill="#f8ae36"/><rect x="4" y="22" width="56" height="32" rx="5" fill="#ffdc72"/></svg>`,
    app: tile('defaultBlue', '#9bbaf9', '#3755b2', `
      <rect x="15" y="18" width="34" height="28" rx="5" fill="#edf7ff"/>
      <path d="M15 26h34" stroke="#8aa2ef" stroke-width="2"/>`),
  };

  const baseTools = [
    { id: 'util-hub', name: '显示或隐藏桌面分组', icon: icons.hub, open: api.toggleDesktopHub },
    { id: 'util-newbox', name: '新建分类栏', icon: icons.newBox, open: api.openNewBox },
    { id: 'util-spotlight', name: '搜索桌面', icon: icons.search, open: api.openSpotlight },
    { id: 'util-settings', name: '外观与 Dock 设置', icon: icons.settings, open: api.openSettings },
  ];
  const shelfChestTool = { id: 'util-shelf-chest', name: '文件管理集', icon: icons.chest, isShelfChest: true };
  let trashToolState = { id: 'util-trash', name: '回收站', icon: icons.trash, open: api.openRecycleBin, isRecycleBin: true };

  function getActiveTools() {
    if (config?.organizeMode === 'dock-chest') {
      return [...baseTools, shelfChestTool, trashToolState];
    }
    return [...baseTools, trashToolState];
  }

  let config, items = [], openItems = [], running = new Set();
  let page = 0, pages = 1, base, scale, nodes = [], dividers = [];
  let extension = 0, frame = 0, previousTime = 0, focusX = null;
  let mouse = null, ignored = true, dragId = null, dragGroup = null, hideTimer = null;
  let labelNode = null, halfLabel = 0, vacuumActive = false, maximizedHidden = false, chestOpenActive = false;

  function syncMaximizedHide() {
    const shouldHide = Boolean(maximizedHidden && !vacuumActive);
    const wasHidden = wrapper.classList.contains('is-max-hidden');
    wrapper.classList.toggle('is-max-hidden', shouldHide);
    if (shouldHide && !wasHidden) {
      clearTimeout(hideTimer);
      hideTimer = null;
      closeMenu();
      closePicker();
      showLabel(null);
      setFocus(null);
      ignoreMouse(true);
    } else if (!shouldHide && wasHidden) {
      track(mouse);
    }
  }

  function ignoreMouse(ignore) {
    if (ignored === ignore) return;
    ignored = ignore;
    api.setIgnoreMouse(ignore);
  }

  const fxTimers = new WeakMap();
  const FX_CLASSES = ['is-merging', 'is-ejecting', 'is-trash-open', 'is-trash-swallow', 'is-trash-clean', 'is-chest-open', 'is-chest-close'];

  function formatTooltip(item) {
    if (item.isRecycleBin) {
      if (item.windowCount > 1) {
        return `回收站（${item.windowCount} 个窗口 · 长按选择）`;
      }
      if (item.binKnown) {
        return item.binCount > 0 ? `回收站（${item.binCount} 项）` : '回收站（空）';
      }
      return '回收站';
    }
    if (item.windowCount > 1) {
      return `${item.name}（${item.windowCount} 个窗口 · 长按选择）`;
    }
    if (item.windowTitle && item.windowTitle !== item.name && item.windowCount > 0) {
      return `${item.name} · ${item.windowTitle}`;
    }
    return item.name;
  }

  function getIconCenterInDock(el) {
    const r = el.getBoundingClientRect();
    return {
      clientX: Math.round(r.left + r.width / 2),
      clientY: Math.round(r.top + r.height / 2),
      iconSize: Math.round(r.width),
    };
  }

  function triggerIconFx(itemId, type) {
    if (motion.matches) return;
    const node = nodes.find(n => n.item.id === itemId);
    if (!node) return;
    let cls = 'is-merging';
    let duration = 500;
    if (type === 'eject') {
      cls = 'is-ejecting';
      duration = 420;
    } else if (type === 'trash-open') {
      cls = 'is-trash-open';
      duration = 520;
    } else if (type === 'trash-swallow' || (type === 'merge' && itemId === 'util-trash')) {
      cls = 'is-trash-swallow';
      duration = 580;
    } else if (type === 'trash-clean') {
      cls = 'is-trash-clean';
      duration = 560;
    } else if (type === 'chest-open') {
      cls = 'is-chest-open';
      duration = 520;
    } else if (type === 'chest-close') {
      cls = 'is-chest-close';
      duration = 440;
    }
    clearTimeout(fxTimers.get(node.el));
    node.el.classList.remove(...FX_CLASSES);
    void node.el.offsetWidth;
    node.el.classList.add(cls);
    fxTimers.set(node.el, setTimeout(() => {
      node.el.classList.remove(cls);
      fxTimers.delete(node.el);
    }, duration));
  }

  picker.addEventListener('animationend',e=>{
    if(e.target===picker && currentPicker && !picker.hidden){
      clearTimeout(previewTimer);
      syncPreviews();
    }
  });
  const windowOrder = new Map();
  let hoverTimer, leaveTimer, previewTimer, previewTicket=0, currentPicker, hoverEl;
  function syncPreviews() {
    if(!currentPicker || picker.hidden || !config.livePreviews) return;
    const ticket=++previewTicket;
    const cards=[...picker.querySelectorAll('.window-canvas')];
    const tiles=cards.map(card=>{
      const r=card.getBoundingClientRect();
      return {hwnd:Number(card.dataset.hwnd),x:r.left,y:r.top,w:r.width,h:r.height};
    });
    api.previews(tiles).then(mask=>{
      if(ticket!==previewTicket)return;
      cards.forEach((card,i)=>card.classList.toggle('live',Boolean(mask & (1<<i))));
    });
  }
  function clearHover(){
    clearTimeout(hoverTimer);
    hoverEl=null;
  }
  function hoverPreview(point,overPicker) {
    if(!config.livePreviews || !menu.hidden || vacuumActive || dragId) return clearHover();
    if(currentPicker){
      if(currentPicker.auto){
        const r=currentPicker.el.getBoundingClientRect();
        const onSource=point && point.x>=r.left-5 && point.x<=r.right+5 && point.y>=r.top-10;
        if(overPicker||onSource) {clearTimeout(leaveTimer);leaveTimer=null;}
        else if(!leaveTimer)leaveTimer=setTimeout(closePicker,300);
      }
      return;
    }
    const el=point && document.elementFromPoint(point.x,point.y)?.closest('.dock-item');
    if(hoverEl===el)return;
    clearHover();
    if(!el || !nodes.find(n=>n.el===el)?.item.windows?.length)return;
    hoverEl=el;
    hoverTimer=setTimeout(()=>{
      const item=nodes.find(n=>n.el===el)?.item;
      if(item?.windows?.length && !dragId && menu.hidden && !el.classList.contains('is-holding')){
        openWindowPicker(el,item,true);
      }
    },640);
  }

  function openWindowPicker(el, item, auto=false, pageNo=0) {
    if (!item.windows || !item.windows.length) return;
    if(currentPicker)closePicker();
    clearHover();
    currentPicker={el,item,auto,pageNo};
    closeMenu();
    picker.replaceChildren();
    const live=!!config.livePreviews;
    picker.classList.toggle('preview-grid',live);
    const order=windowOrder.get(item.id)||[];
    const rank=w=>order.includes(w.hwnd)?order.indexOf(w.hwnd):Infinity;
    const sorted=[...item.windows].sort((a,b)=>rank(a)-rank(b));
    const perPage=Math.max(1,Math.min(4,Math.floor((innerWidth-52)/192)));
    let dragged=null;
    const pages=Math.ceil(sorted.length/perPage);
    const shown=live?sorted.slice(pageNo*perPage,(pageNo+1)*perPage):sorted;
    picker.style.width=live?Math.min(innerWidth-24,Math.max(246,shown.length*194+18))+'px':'';

    const header = document.createElement('div');
    header.className = 'picker-header';
    const title = document.createElement('span');
    title.className = 'picker-title';
    title.textContent = item.name;
    const sub = document.createElement('span');
    sub.className = 'picker-sub';
    sub.textContent = `${item.windows.length} 个窗口`;
    header.append(title, sub);
    if(live && pages>1) {
      for(const delta of [-1,1]) {
        const nav=document.createElement('button');
        nav.textContent=delta===1?'›':'‹';
        nav.title=delta===1?'下一页':'上一页';
        nav.onclick=e=>{e.stopPropagation();openWindowPicker(el,item,false,(pageNo+delta+pages)%pages);};
        nav.ondragover=e=>{if(dragged)e.preventDefault();};
        nav.ondrop=e=>{
          if(!dragged)return;
          e.preventDefault();e.stopPropagation();
          const dest=(pageNo+delta+pages)%pages;
          const ids=sorted.map(win=>win.hwnd);
          ids.splice(dest*perPage,0,ids.splice(ids.indexOf(dragged),1)[0]);
          windowOrder.set(item.id,ids);
          openWindowPicker(el,item,false,dest);
        };
        header.append(nav);
      }
      sub.textContent=(pageNo+1)+' / '+pages;
    }

    const rows = document.createElement('div');
    rows.className = 'picker-rows';

    for (const w of shown) {
      const row = document.createElement('div');
      row.className = 'picker-win-row';
      row.setAttribute('role', 'button');
      row.tabIndex = 0;

      const dot = document.createElement('span');
      dot.className = 'picker-win-dot' + (w.isActive ? ' active' : w.isMinimized ? ' minimized' : '');

      const lbl = document.createElement('span');
      lbl.className = 'picker-win-label';
      lbl.textContent = w.title || item.name;
      lbl.title = w.title || item.name;

      if(live){
        const canvas=document.createElement('div');
        canvas.className='window-canvas';
        canvas.dataset.hwnd=w.hwnd;
        canvas.textContent=w.isMinimized?'已最小化':'窗口预览';
        row.append(canvas);
        row.draggable=sorted.length>1;
        row.ondragstart=e=>{
          dragged=w.hwnd;
          currentPicker.auto=false;
          e.dataTransfer.effectAllowed='move';
          e.dataTransfer.setData('text/plain',String(w.hwnd));
          row.classList.add('sorting');
        };
        row.ondragover=e=>{if(dragged){e.preventDefault();row.classList.add('target');}};
        row.ondragleave=()=>row.classList.remove('target');
        row.ondragend=()=>{dragged=null;row.classList.remove('sorting');};
        row.ondrop=e=>{
          if(!dragged)return;
          e.preventDefault();e.stopPropagation();
          const ids=sorted.map(win=>win.hwnd);
          const from=ids.indexOf(dragged),to=ids.indexOf(w.hwnd);
          ids.splice(to,0,ids.splice(from,1)[0]);
          if(windowOrder.size>100)windowOrder.delete(windowOrder.keys().next().value);
          windowOrder.set(item.id,ids);
          openWindowPicker(el,item,false,pageNo);
        };
      }
      row.append(dot, lbl);

      if (w.isActive || w.isMinimized) {
        const tag = document.createElement('span');
        tag.className = 'picker-win-tag';
        tag.textContent = w.isActive ? '当前' : '已最小化';
        row.append(tag);
      }

      const closeBtn = document.createElement('button');
      closeBtn.className = 'picker-win-close';
      closeBtn.textContent = '×';
      closeBtn.title = '关闭此窗口';
      closeBtn.addEventListener('click', e => {
        e.stopPropagation();
        api.closeWindow(w.hwnd);
        closePicker();
      });
      row.append(closeBtn);

      row.addEventListener('click', e => {
        e.stopPropagation();
        const pos = getIconCenterInDock(el);
        closePicker();
        if (w.isMinimized) {
          api.toggleWindowWithFx({
            itemId: item.id,
            hwnd: w.hwnd,
            iconUrl: item.iconUrl || null,
            forceRestore: true,
            ...pos,
          });
        } else {
          api.focusWindow(w.hwnd);
        }
      });

      rows.append(row);
    }

    picker.append(header, rows);

    if (item.path || item.isRecycleBin) {
      const footer = document.createElement('div');
      footer.className = 'picker-footer';
      const newBtn = document.createElement('button');
      newBtn.className = 'picker-new-btn';
      newBtn.textContent = '+ 打开新窗口';
      newBtn.addEventListener('click', e => {
        e.stopPropagation();
        closePicker();
        if (item.isRecycleBin) {
          triggerIconFx(item.id, 'trash-open');
          api.openRecycleBin();
        } else {
          api.launchItem(item.path);
        }
      });
      footer.append(newBtn);
      picker.append(footer);
    }

    picker.hidden = false;
    const r = el.getBoundingClientRect();
    const pw = picker.offsetWidth || 286;
    const ph = picker.offsetHeight || 160;
    const left = clamp(r.left + r.width / 2 - pw / 2, 10, innerWidth - pw - 10);
    const top = clamp(r.top - ph - 14, 8, innerHeight - ph - 10);
    picker.style.left = left + 'px';
    picker.style.top = top + 'px';
    if(live)previewTimer=setTimeout(syncPreviews,230);

    clearTimeout(hideTimer);
    hideTimer = null;
    showLabel(null);
    ignoreMouse(false);
    setFocus(null);
  }

  function closePicker() {
    clearHover();
    clearTimeout(leaveTimer);leaveTimer=null;
    clearTimeout(previewTimer);
    currentPicker=null;
    if (picker.hidden) return;
    previewTicket++;
    api.previews([]);
    picker.hidden = true;
    track(mouse);
  }

  function makeButton(item) {
    const el = document.createElement('button');
    el.className = 'dock-item';
    el.dataset.id = item.id;
    el.setAttribute('aria-label', item.name);
    const icon = document.createElement('span');
    icon.className = 'dock-icon-wrap';
    const fallback = () => {
      icon.innerHTML = item.icon || (['folder', 'finder'].includes(item.fallbackIcon) ? icons.folder : icons.app);
    };
    if (item.iconUrl) {
      const image = new Image();
      image.alt = '';
      image.draggable = false;
      image.onerror = fallback;
      image.src = item.iconUrl;
      icon.append(image);
    } else fallback();

    const dot = document.createElement('span');
    dot.className = 'dock-running-dot';
    el.append(icon, dot);

    if (item.windowCount > 1) {
      const badge = document.createElement('span');
      badge.className = 'dock-win-badge';
      badge.textContent = String(item.windowCount);
      el.append(badge);
    }

    // Left long-press (>= 300ms) opens Apple-style Window Picker for multi-window / running apps
    let pressTimer = null;
    let pressStart = null;
    let didLongPress = false;

    const clearLongPress = () => {
      clearTimeout(pressTimer);
      pressTimer = null;
      pressStart = null;
      el.classList.remove('is-holding');
    };

    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 || (item.open && !item.isRecycleBin)) return;
      clearHover();
      const curItem = nodes.find(n => n.el === el)?.item || item;
      if (!curItem.windows || curItem.windows.length === 0) return;
      didLongPress = false;
      pressStart = { x: e.clientX, y: e.clientY };
      el.classList.add('is-holding');
      pressTimer = setTimeout(() => {
        pressTimer = null;
        el.classList.remove('is-holding');
        didLongPress = true;
        const freshItem = nodes.find(n => n.el === el)?.item || curItem;
        openWindowPicker(el, freshItem);
      }, 300);
    });

    el.addEventListener('pointermove', e => {
      if (!pressTimer || !pressStart) return;
      if (Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) > 6) {
        clearLongPress();
      }
    });

    el.addEventListener('pointerup', clearLongPress);
    el.addEventListener('pointercancel', clearLongPress);
    el.addEventListener('pointerleave', clearLongPress);

    el.addEventListener('click', e => {
      e.stopPropagation();
      if (didLongPress) {
        didLongPress = false;
        return;
      }
      closeMenu();
      closePicker();
      const curItem = nodes.find(n => n.el === el)?.item || item;
      if (curItem.isRecycleBin) {
        showLabel(null);
        triggerIconFx(curItem.id, 'trash-open');
        api.openRecycleCleaner();
      } else if (curItem.isShelfChest) {
        showLabel(null);
        triggerIconFx(curItem.id, chestOpenActive ? 'chest-close' : 'chest-open');
        const pos = getIconCenterInDock(el);
        api.toggleShelfChest(pos);
      } else if (curItem.open) {
        if (!motion.matches) {
          el.classList.remove('bouncing');
          void el.offsetWidth;
          el.classList.add('bouncing');
          showLabel(null);
        }
        curItem.open();
      } else if (curItem.activeHwnd) {
        // Trigger orb-minimize or orb-restore fusion animation!
        showLabel(null);
        const pos = getIconCenterInDock(el);
        api.toggleWindowWithFx({
          itemId: curItem.id,
          hwnd: curItem.activeHwnd,
          iconUrl: curItem.iconUrl || null,
          ...pos,
        });
      } else if (curItem.path) {
        if (!motion.matches) {
          el.classList.remove('bouncing');
          void el.offsetWidth;
          el.classList.add('bouncing');
          showLabel(null);
        }
        api.launchItem(curItem.path);
      }
    });

    // Middle click opens a fresh instance (just like Windows 11 Taskbar!)
    el.addEventListener('auxclick', e => {
      if (e.button === 1) {
        const curItem = nodes.find(n => n.el === el)?.item || item;
        if (curItem.isRecycleBin) {
          e.preventDefault();
          e.stopPropagation();
          triggerIconFx(curItem.id, 'trash-open');
          api.openRecycleBin();
        } else if (curItem.path) {
          e.preventDefault();
          e.stopPropagation();
          api.launchItem(curItem.path);
        }
      }
    });

    icon.addEventListener('animationend', () => {
      el.classList.remove('bouncing');
      animate();
    });
    el.addEventListener('contextmenu', e => {
      e.preventDefault();
      e.stopPropagation();
      const curItem = nodes.find(n => n.el === el)?.item || item;
      openMenu(e, curItem);
    });

    if ((item.isPinned && item.path) || item.isOpenOnly) {
      const groupKind = item.isOpenOnly ? 'open' : 'pinned';
      el.draggable = true;
      el.addEventListener('dragstart', e => {
        clearLongPress();
        dragId = item.id;
        dragGroup = groupKind;
        e.dataTransfer.effectAllowed = 'move';
        el.classList.add('dragging');
        setFocus(null);
      });
      el.addEventListener('dragover', e => {
        if (!dragId || dragId === item.id || dragGroup !== groupKind) return;
        e.preventDefault();
        el.classList.add('drag-target');
      });
      el.addEventListener('dragleave', () => el.classList.remove('drag-target'));
      el.addEventListener('drop', e => {
        if (dragGroup !== groupKind) return;
        e.preventDefault();
        const list = groupKind === 'open' ? openItems : items;
        const ids = list.map(i => i.id);
        const from = ids.indexOf(dragId), to = ids.indexOf(item.id);
        if (from >= 0 && to >= 0 && from !== to) {
          ids.splice(from, 1);
          ids.splice(to, 0, dragId);
          if (groupKind === 'open') api.reorderOpenItems(ids);
          else api.reorderItems(ids);
        }
      });
      el.addEventListener('dragend', () => {
        dragId = null;
        dragGroup = null;
        el.classList.remove('dragging');
        for (const child of apps.children) child.classList.remove('drag-target');
        for (const child of openGroup.children) child.classList.remove('drag-target');
        track(null);
      });
    }
    nodes.push({ el, item, zoom: 1, shift: 0 });
    return el;
  }

  function syncRunning() {
    for (const { el, item } of nodes) {
      const isRun = Boolean(item.isRunning) || running.has(item.processName?.toLowerCase());
      el.classList.toggle('is-running', isRun);
      el.classList.toggle('is-active', Boolean(item.isActive));
      if (item.isShelfChest) {
        el.classList.toggle('is-chest-active', chestOpenActive);
      }
    }
  }

  function render() {
    closePicker();
    const dock = config.dock;
    const width = innerWidth - 44;
    const desired = clamp(Number(dock.iconSize) || 52, 32, 72);
    const magnification = clamp(Number(dock.magnification) || 1, 1, 2);
    const wave = 2.5 * (magnification - 1);
    const visibleOpen = openItems.slice(0, 12);
    const activeTools = getActiveTools();
    const fixedTailCount = visibleOpen.length + activeTools.length;
    const extraSepWidth = visibleOpen.length > 0 ? 18 : 0;
    const maxPinned = Math.max(1, Math.floor((width - 35 - extraSepWidth - wave * 32) / 39) - fixedTailCount);
    const paged = items.length > maxPinned;
    const perPage = paged ? Math.max(1, maxPinned - 2) : maxPinned;
    pages = Math.max(1, Math.ceil(items.length / perPage));
    page = clamp(page, 0, pages - 1);
    const pinnedSlice = items.slice(page * perPage, (page + 1) * perPage);
    const count = pinnedSlice.length + fixedTailCount;
    const fit = (width - 35 - extraSepWidth - (paged ? 50 : 0) - 7 * count) / (count + wave);
    base = Math.max(16, Math.min(desired, Math.floor(fit)));
    scale = clamp(magnification, 1, (innerHeight - 70) / base);
    pill.style.setProperty('--base', base + 'px');
    prev.hidden = next.hidden = !paged;

    nodes = [];
    dragId = null;
    apps.replaceChildren(...pinnedSlice.map(makeButton));
    openGroup.replaceChildren(...visibleOpen.map(makeButton));
    utils.replaceChildren(...activeTools.map(makeButton));

    openSep.hidden = !(pinnedSlice.length > 0 && visibleOpen.length > 0);
    utilSep.hidden = !(pinnedSlice.length > 0 || visibleOpen.length > 0);

    syncRunning();

    // Cache resting positions only once. Animated geometry never feeds back into the next wave.
    for (const node of nodes) {
      node.center = node.el.parentElement.offsetLeft + node.el.offsetLeft + base / 2 - pill.offsetWidth / 2;
    }

    const pinnedCount = apps.childElementCount;
    const openCount = openGroup.childElementCount;
    dividers = [
      { el: prev, before: 0 },
      { el: next, before: pinnedCount },
      { el: openSep, before: pinnedCount },
      { el: utilSep, before: pinnedCount + openCount },
    ];
    extension = 0;
    wrapper.classList.add('ready');
    reportAllRestingRects();
    track(mouse);
    animate();
  }

  function reportAllRestingRects() {
    if (!api.reportAllItemRects || !nodes.length) return;
    const sz = Math.round(base || 52);
    const restingY = Math.round(innerHeight - 23 - sz / 2);
    const map = {};
    for (const node of nodes) {
      if (!node.item?.id) continue;
      map[node.item.id] = {
        clientX: Math.round(innerWidth / 2 + (node.center || 0)),
        clientY: restingY,
        iconSize: sz,
        iconUrl: node.item.iconUrl || null,
      };
    }
    api.reportAllItemRects(map);
  }

  function showLabel(node) {
    if (node === labelNode) return;
    labelNode = node;
    tooltip.classList.toggle('visible', !!node);
    if (!node) return;
    tooltip.textContent = formatTooltip(node.item);
    halfLabel = tooltip.offsetWidth / 2;
  }

  function setFocus(x) {
    if (x === focusX) return;
    focusX = x;
    pill.classList.toggle('active', x !== null);
    animate();
  }

  function animate() {
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function tick(now) {
    frame = 0;
    if (!nodes.length) return;
    const dt = previousTime ? Math.min(48, now - previousTime) : 16;
    const ease = motion.matches ? 1 : 1 - Math.exp(-dt / (focusX === null ? 58 : 42));
    const pointer = focusX === null ? null : focusX - innerWidth / 2;
    const center = clamp(pointer, nodes[0].center, nodes.at(-1).center);
    let moving = false, extra = 0;
    for (const node of nodes) {
      const distance = Math.abs(center - node.center) / (base * 2.45);
      const wave = pointer === null || distance >= 1 ? 0 : .5 + .5 * Math.cos(Math.PI * distance);
      const target = 1 + (scale - 1) * wave;
      if (Math.abs(node.zoom - target) > .001) {
        node.zoom += (target - node.zoom) * ease;
        moving = !motion.matches;
      } else node.zoom = target;
      node.before = extra;
      extra += (node.zoom - 1) * base;
    }

    extension = extra / 2;
    surface.style.setProperty('--extension', -extension + 'px');
    if (pointer !== null) surface.style.setProperty('--glint', `calc(50% + ${pointer}px)`);
    for (const { el, before } of dividers) {
      if (!el || el.hidden || before >= nodes.length) continue;
      const shift = nodes[before].before - extension;
      el.style.transform = `translateX(${shift}px)`;
    }
    let active = null;
    for (const node of nodes) {
      node.shift = node.before - extension + (node.zoom - 1) * base / 2;
      node.el.style.transform = `translate3d(${node.shift}px,0,0) scale(${node.zoom})`;
      node.el.style.setProperty('--inverse', 1 / node.zoom);
      const dx = Math.abs(pointer - node.center - node.shift);
      if (pointer !== null && dx <= node.zoom * base / 2 && !node.el.classList.contains('bouncing')) {
        active = node;
      }
    }
    showLabel(active);
    if (active) {
      const x = innerWidth / 2 + active.center + active.shift;
      tooltip.style.left = clamp(x - halfLabel, 8, innerWidth - 8 - halfLabel * 2) + 'px';
      tooltip.style.bottom = 33 + base * active.zoom + 'px';
    }
    previousTime = moving ? now : 0;
    if (moving) animate();
  }

  function openMenu(event, item) {
    closePicker();
    menu.replaceChildren();
    const add = (name, action) => {
      const button = document.createElement('button');
      button.setAttribute('role', 'menuitem');
      button.textContent = name;
      button.onclick = e => {
        e.stopPropagation();
        closeMenu();
        action();
      };
      menu.append(button);
    };

    if (item.windows && item.windows.length > 1) {
      item.windows.slice(0, 6).forEach((w) => {
        const prefix = w.isActive ? '● ' : '';
        add(`${prefix}${w.title || item.name}`, () => api.focusWindow(w.hwnd));
      });
      menu.append(document.createElement('hr'));
    } else if (item.activeHwnd) {
      add(item.isActive && !item.isMinimized ? '最小化窗口' : `切换到 ${item.name}`, () => api.activateWindow(item.activeHwnd));
      add('关闭窗口', () => api.closeWindow(item.activeHwnd));
      menu.append(document.createElement('hr'));
    }

    if (item.isOpenOnly) {
      if (item.path) {
        add('固定到 Dock 栏', () => api.pinItem({ name: item.name, path: item.path, processName: item.processName }));
        add('打开新窗口', () => api.launchItem(item.path));
        add('在文件夹中显示', () => api.revealItem(item.path));
        menu.append(document.createElement('hr'));
      }
    } else if (item.isPinned && item.path) {
      add(item.activeHwnd ? '打开新窗口' : '打开 ' + item.name, () => api.launchItem(item.path));
      if (!String(item.path).toLowerCase().startsWith('shell:')) {
        add('在文件夹中显示', () => api.revealItem(item.path));
      }
      add('从 Dock 移除', () => api.unpinItem(item.id));
      menu.append(document.createElement('hr'));
    }

    if (item.id === 'util-shelf-chest') {
      add(chestOpenActive ? '收起文件管理集' : '打开文件管理集', () => {
        const node = nodes.find(n => n.item.id === 'util-shelf-chest');
        const pos = node ? getIconCenterInDock(node.el) : {};
        triggerIconFx('util-shelf-chest', chestOpenActive ? 'chest-close' : 'chest-open');
        api.toggleShelfChest(pos);
      });
      add('新建自定义分类栏', api.openNewBox);
      menu.append(document.createElement('hr'));
      add('切回默认模式（桌面显示）', () => api.updateConfig?.({ organizeMode: 'default' }));
      add('切换为半隐藏（边缘悬停）', () => api.updateConfig?.({ organizeMode: 'edge-peek' }));
      menu.append(document.createElement('hr'));
    }

    if (item.id === 'util-trash') {
      add('打开回收站 · 磁盘清理', () => {
        triggerIconFx('util-trash', 'trash-open');
        api.openRecycleCleaner();
      });
      add('打开 Windows 系统回收站', () => {
        triggerIconFx('util-trash', 'trash-open');
        api.openRecycleBin();
      });
      if (!item.binKnown || item.binCount > 0) {
        const emptyLabel = item.binCount > 0 ? `清空回收站（${item.binCount} 项）...` : '清空回收站...';
        add(emptyLabel, () => api.emptyRecycleBin());
      }
      menu.append(document.createElement('hr'));
    }

    add('+ 添加快捷方式 / 应用到 Dock...', () => api.pickDockShortcut?.());
    add('显示或隐藏桌面分组', api.toggleDesktopHub);
    add('新建分类栏...', api.openNewBox);
    add('外观与 Dock 设置', api.openSettings);
    menu.append(document.createElement('hr'));
    add('退出 GlassDesk', api.quitApp);
    menu.hidden = false;
    menu.style.left = clamp(event.clientX, 8, innerWidth - menu.offsetWidth - 8) + 'px';
    menu.style.top = clamp(event.clientY - menu.offsetHeight, 6, innerHeight - menu.offsetHeight - 6) + 'px';
    clearTimeout(hideTimer);
    hideTimer = null;
    ignoreMouse(false);
    setFocus(null);
  }

  function closeMenu() {
    if (menu.hidden) return;
    menu.hidden = true;
    track(mouse);
  }

  function track(point) {
    mouse = point;
    if (!config || dragId) return;
    if (wrapper.classList.contains('is-max-hidden')) {
      setFocus(null);
      showLabel(null);
      ignoreMouse(true);
      return;
    }
    const { autoHide } = config.dock;
    const hidden = wrapper.classList.contains('is-autohidden');
    const x = point?.x, y = point?.y;
    const withinTray = Math.abs(x - innerWidth / 2) <= pill.offsetWidth / 2 + extension;
    const sensor = autoHide && withinTray && y >= innerHeight - 8;
    const overIcon = !hidden && point && nodes.some(node =>
      y >= innerHeight - 23 - base * node.zoom && y <= innerHeight - 23 &&
      Math.abs(x - innerWidth / 2 - node.center - node.shift) <= base * node.zoom / 2
    );
    const overTray = !hidden && withinTray && y >= innerHeight - base - 31 && y <= innerHeight - 10;
    let overMenu = false;
    if (!menu.hidden) {
      const r = menu.getBoundingClientRect();
      overMenu = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    }
    let overPicker = false;
    if (!picker.hidden) {
      const r = picker.getBoundingClientRect();
      const bridge = currentPicker?.el.getBoundingClientRect();
      const onBridge = bridge && Math.abs(x-(bridge.left+bridge.width/2)) < bridge.width/2+8 &&
        y >= r.bottom && y <= bridge.top+8;
      overPicker = onBridge || (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    }
    hoverPreview(point,overPicker);
    const popupOpen = !menu.hidden || !picker.hidden || vacuumActive;
    if (!autoHide || sensor || overTray || overIcon || popupOpen) {
      clearTimeout(hideTimer);
      hideTimer = null;
      wrapper.classList.remove('is-autohidden');
    } else if (!hidden && !hideTimer) {
      hideTimer = setTimeout(() => {
        hideTimer = null;
        wrapper.classList.add('is-autohidden');
      }, 440);
    }
    setFocus(!popupOpen && (overTray || overIcon) ? x : null);
    ignoreMouse(!(overTray || overIcon || overMenu || overPicker));
  }

  function changePage(delta) {
    page = (page + delta + pages) % pages;
    render();
  }
  prev.onclick = () => changePage(-1);
  next.onclick = () => changePage(1);
  pill.addEventListener('wheel', e => {
    if (pages > 1 && e.deltaY && menu.hidden) changePage(Math.sign(e.deltaY));
  });
  window.addEventListener('mousemove', e => track({ x: e.clientX, y: e.clientY }));
  window.addEventListener('mouseout', e => {
    if (!e.relatedTarget) track(null);
  });
  window.addEventListener('click', () => { closeMenu(); closePicker(); });
  window.addEventListener('blur', () => {
    closeMenu();
    closePicker();
    track(null);
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeMenu(); closePicker(); }
  });
  window.addEventListener('resize', () => {
    closeMenu();
    closePicker();
    if (config) render();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      closeMenu();
      closePicker();
      track(null);
    }
  });

  window.__simulateDockHover = x => {
    wrapper.classList.remove('is-autohidden');
    track({ x, y: innerHeight - 34 });
  };

  window.__injectDemoOpenApps = () => {
    openItems = [
      {
        id: 'demo-open-1',
        name: '文件资源管理器',
        windowTitle: 'Gemini-project',
        isOpenOnly: true,
        isRunning: true,
        isActive: true,
        activeHwnd: 1001,
        windowCount: 3,
        path: 'C:\\Windows\\explorer.exe',
        windows: [
          { hwnd: 1001, title: 'Gemini-project - 文件资源管理器', isActive: true, isMinimized: false },
          { hwnd: 1002, title: '下载 - 文件资源管理器', isActive: false, isMinimized: false },
          { hwnd: 1003, title: '桌面 - 文件资源管理器', isActive: false, isMinimized: true },
        ],
        fallbackIcon: 'folder',
      },
    ];
    if (items[1]) {
      items[1].isRunning = true;
    }
    if (config) render();
  };

  window.__openDemoPicker = () => {
    const node = nodes.find(n => n.item.id === 'demo-open-1');
    if (node) openWindowPicker(node.el, node.item);
  };

  function applyConfig(cfg, rebuild = false) {
    const old = config?.dock;
    const oldMode = config?.organizeMode || 'default';
    if(config && config.livePreviews!==cfg.livePreviews)closePicker();
    config = cfg;
    const nextMode = cfg?.organizeMode || 'default';
    if (nextMode !== 'dock-chest') chestOpenActive = false;
    document.documentElement.dataset.theme = cfg.theme || 'light-frost';
    if (cfg.dock.autoHide && !old?.autoHide && !mouse) wrapper.classList.add('is-autohidden');
    if (rebuild || oldMode !== nextMode || old?.iconSize !== cfg.dock.iconSize || old?.magnification !== cfg.dock.magnification) {
      render();
    } else track(mouse);
  }

  let lastStructureKey = '';

  function structureKey(pinnedList, openList, trashItem, organizeMode) {
    const p = pinnedList.map(i => `${i.id}|${i.iconUrl || ''}|${i.windowCount > 1 ? i.windowCount : 0}`).join(';');
    const o = openList.map(i => `${i.id}|${i.iconUrl || ''}|${i.windowCount > 1 ? i.windowCount : 0}`).join(';');
    const t = `${trashItem.iconUrl || ''}|${trashItem.windowCount > 1 ? trashItem.windowCount : 0}`;
    return `${organizeMode || 'default'}@${p}#${o}#${t}`;
  }

  function load(data) {
    const nextItems = data.items || [];
    const nextOpen = data.openItems || [];
    const rb = data.recycleBin || {};
    const trashTool = {
      ...trashToolState,
      iconUrl: rb.iconUrl || data.recycleBinIconUrl || null,
      binCount: typeof rb.count === 'number' ? rb.count : 0,
      binKnown: Boolean(rb.known),
      isRunning: Boolean(rb.isRunning),
      isActive: Boolean(rb.isActive),
      isMinimized: Boolean(rb.isMinimized),
      activeHwnd: rb.activeHwnd || null,
      hwnds: rb.hwnds || [],
      windowCount: rb.windowCount || 0,
      windows: rb.windows || [],
      windowTitle: rb.windowTitle || '',
    };
    trashToolState = trashTool;

    const nextKey = structureKey(nextItems, nextOpen, trashTool, data.config?.organizeMode);

    items = nextItems;
    openItems = nextOpen;
    maximizedHidden = Boolean(data.maximizedHidden);
    syncMaximizedHide();

    if (config && nextKey === lastStructureKey) {
      // Same icon set — update live window state & active indicator in place with zero jitter!
      const byId = new Map([...items, ...openItems, trashTool].map(i => [i.id, i]));
      for (const node of nodes) {
        const fresh = byId.get(node.item.id);
        if (fresh) node.item = fresh;
      }
      if(currentPicker){
        const fresh=byId.get(currentPicker.item.id);
        const signature=it=>it?.windows?.map(w=>w.hwnd).join(',');
        if(signature(fresh)!==signature(currentPicker.item))closePicker();
      }
      syncRunning();
      reportAllRestingRects();
      if (labelNode) {
        tooltip.textContent = formatTooltip(labelNode.item);
        halfLabel = tooltip.offsetWidth / 2;
      }
      applyConfig(data.config, false);
      return;
    }

    lastStructureKey = nextKey;
    applyConfig(data.config, true);
  }

  api.onRunningChanged(list => {
    running = new Set(list || []);
    syncRunning();
  });
  api.onDockUpdated(load);
  api.onConfigUpdated(cfg => applyConfig(cfg));
  api.onIconFx(fx => {
    if (fx && fx.itemId) triggerIconFx(fx.itemId, fx.type);
  });
  api.onRequestTrashRect(() => {
    const node = nodes.find(n => n.item.id === 'util-trash');
    if (node) {
      wrapper.classList.remove('is-autohidden');
      api.reportTrashRect(getIconCenterInDock(node.el));
    } else {
      api.reportTrashRect(null);
    }
  });
  api.onRequestItemRect?.(({ reqId, itemId } = {}) => {
    const node = nodes.find(n => n.item.id === itemId);
    if (!node) {
      api.reportItemRect(reqId, null);
      return;
    }
    if (!wrapper.classList.contains('is-max-hidden')) {
      wrapper.classList.remove('is-autohidden');
    }
    const sz = Math.round(base || 52);
    // Compute exact resting Dock icon center so even if Dock is mid-slide emerging from
    // a maximized window, the minimized orb still lands pixel-accurately on the icon!
    const restingX = Math.round(innerWidth / 2 + (node.center || 0) + (node.shift || 0));
    const restingY = Math.round(innerHeight - 23 - sz / 2);
    api.reportItemRect(reqId, {
      clientX: restingX,
      clientY: restingY,
      iconSize: sz,
      iconUrl: node.item.iconUrl || null,
    });
  });
  api.onVacuumState(st => {
    vacuumActive = Boolean(st && st.active);
    const node = nodes.find(n => n.item.id === 'util-trash');
    if (vacuumActive) {
      clearTimeout(hideTimer);
      hideTimer = null;
      wrapper.classList.remove('is-autohidden');
      syncMaximizedHide();
      showLabel(null);
      if (node) {
        node.el.classList.add('is-vacuum-host');
        node.el.classList.toggle('is-vacuum-permanent', Boolean(st.permanent));
      }
    } else {
      if (node) {
        node.el.classList.remove('is-vacuum-host', 'is-vacuum-permanent');
        if (st && st.fxType) triggerIconFx('util-trash', st.fxType);
      }
      syncMaximizedHide();
      track(mouse);
    }
  });
  pill.addEventListener('contextmenu', e => {
    if (e.target.closest('.dock-item')) return;
    e.preventDefault();
    openMenu(e, { id: 'dock-pill-bg', name: 'Dock' });
  });

  // Allow dragging & dropping .lnk / .exe / folders directly from Explorer onto the Dock to pin!
  pill.addEventListener('dragover', e => {
    if (!dragId && Array.from(e.dataTransfer?.types || []).includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  });
  pill.addEventListener('drop', async e => {
    if (dragId) return;
    const files = Array.from(e.dataTransfer?.files || [])
      .map(f => ({ name: f?.name || '', path: api.getFilePath ? api.getFilePath(f) : (f?.path || '') }))
      .filter(f => f.path);
    if (!files.length) return;
    e.preventDefault();
    for (const f of files) {
      const name = f.name ? f.name.replace(/\.(lnk|exe|url|bat|cmd)$/i, '') : '';
      await api.pinItem({ name, path: f.path });
    }
  });

  api.onChestState?.(st => {
    const nextOpen = Boolean(st && st.open);
    const wasOpen = chestOpenActive;
    chestOpenActive = nextOpen;
    syncRunning();
    if (!nextOpen && wasOpen) {
      triggerIconFx('util-shelf-chest', 'chest-close');
    }
  });
  api.getDockData().then(load);
})();
