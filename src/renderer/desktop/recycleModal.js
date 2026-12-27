// Frosted Glass Recycle Bin & Multi-Disk Cleaner Modal Controller
const RecycleModal = (() => {
  const FALLBACK_FOLDER_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M5 17q0-5 5-5h15l6 6h23q5 0 5 5v24q0 5-5 5H10q-5 0-5-5z" fill="#F59E0B"/><rect x="5" y="22" width="54" height="30" rx="5" fill="#FCD34D"/></svg>`
  )}`;
  const FALLBACK_FILE_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="11" y="6" width="42" height="52" rx="9" fill="#60A5FA" fill-opacity="0.9"/><path d="M21 24h22M21 34h22M21 44h14" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>`
  )}`;
  const FALLBACK_DRIVE_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="8" y="16" width="48" height="32" rx="8" fill="#64748B"/><rect x="12" y="20" width="40" height="18" rx="4" fill="#CBD5E1"/><circle cx="48" cy="42" r="3" fill="#38BDF8"/></svg>`
  )}`;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function create(deps) {
    const {
      api,
      prepareAndShowBackdrop,
      dissolveBackdrop,
      syncSurface,
      getBoxRects,
      showToast,
      closeOtherOverlays,
      motion,
    } = deps;

    const backdrop = document.getElementById('recycle-backdrop');
    const modal = document.getElementById('recycle-modal');
    const selectedPill = document.getElementById('recycle-selected-pill');
    const searchInput = document.getElementById('recycle-search-input');
    const viewToggleBtn = document.getElementById('recycle-view-toggle');
    const openSystemBtn = document.getElementById('recycle-open-system-btn');
    const closeBtn = document.getElementById('recycle-close-btn');
    const drivesList = document.getElementById('recycle-drives-list');
    const quickList = document.getElementById('recycle-quick-list');
    const upBtn = document.getElementById('recycle-up-btn');
    const breadcrumbsEl = document.getElementById('recycle-breadcrumbs');
    const selectAllBtn = document.getElementById('recycle-select-all-btn');
    const clearBtn = document.getElementById('recycle-clear-btn');
    const itemsGrid = document.getElementById('recycle-items-grid');
    const queueBar = document.getElementById('recycle-queue-bar');
    const queueChips = document.getElementById('recycle-queue-chips');
    const summaryEl = document.getElementById('recycle-summary');
    const permWrap = document.getElementById('recycle-perm-wrap');
    const permChk = document.getElementById('recycle-perm-chk');
    const confirmBtn = document.getElementById('recycle-confirm-btn');
    const permGuard = document.getElementById('recycle-perm-guard');
    const permGuardDesc = document.getElementById('recycle-perm-guard-desc');
    const guardCancelBtn = document.getElementById('recycle-guard-cancel');
    const guardConfirmBtn = document.getElementById('recycle-guard-confirm');

    const st = {
      isOpen: false,
      isAnimating: false,
      drives: [],
      quickPaths: [],
      currentPath: '',
      currentDrive: '',
      parentPath: null,
      breadcrumbs: [],
      entries: [],
      truncated: false,
      totalCount: 0,
      listView: false,
      search: '',
      selected: new Map(), // lowerPath -> item object
      permanent: false,
      loadingDir: false,
      dirReqSeq: 0,
    };

    function isOpen() {
      return !backdrop.classList.contains('hidden');
    }

    function getDriveSelectionCounts() {
      const counts = new Map();
      for (const it of st.selected.values()) {
        if (!it.drive) continue;
        counts.set(it.drive, (counts.get(it.drive) || 0) + 1);
      }
      return counts;
    }

    function syncPermanentVisuals() {
      st.permanent = Boolean(permChk.checked);
      permWrap.classList.toggle('is-checked', st.permanent);
      modal.classList.toggle('is-permanent-mode', st.permanent);
      confirmBtn.classList.toggle('is-permanent', st.permanent);
      confirmBtn.textContent = st.permanent ? '确认永久清除' : '确认丢入回收站';
    }

    function renderDrivesStrip() {
      const counts = getDriveSelectionCounts();
      drivesList.innerHTML = '';

      for (const d of st.drives) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'recycle-drive-chip';
        if (st.currentDrive === d.letter) btn.classList.add('active');
        const selCount = counts.get(d.letter) || 0;
        if (selCount > 0) btn.classList.add('has-selected');
        const usedPct = Math.round((d.usedRatio || 0) * 100);

        btn.innerHTML = `
          <img src="${d.iconUrl || FALLBACK_DRIVE_SVG}" alt="" draggable="false" />
          <div class="recycle-drive-meta">
            <div class="recycle-drive-name">${escapeHtml(d.displayName)}</div>
            <div class="recycle-drive-bar"><span style="width:${usedPct}%"></span></div>
          </div>
          ${selCount > 0 ? `<span class="recycle-drive-badge">${selCount}</span>` : ''}
        `;
        btn.title = `${d.displayName}\n可用 ${formatBytes(d.freeBytes)} / 共 ${formatBytes(d.totalBytes)}`;
        btn.addEventListener('click', () => navigateTo(d.root));
        drivesList.appendChild(btn);
      }

      quickList.innerHTML = '';
      for (const q of st.quickPaths) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'recycle-quick-pill';
        if (st.currentPath.toLowerCase() === q.path.toLowerCase()) btn.classList.add('active');
        btn.textContent = q.name;
        btn.title = q.path;
        btn.addEventListener('click', () => navigateTo(q.path));
        quickList.appendChild(btn);
      }
    }

    function renderBreadcrumbs() {
      upBtn.disabled = !st.parentPath;
      breadcrumbsEl.innerHTML = '';
      st.breadcrumbs.forEach((crumb, idx) => {
        if (idx > 0) {
          const sep = document.createElement('span');
          sep.className = 'recycle-crumb-sep';
          sep.textContent = '›';
          breadcrumbsEl.appendChild(sep);
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'recycle-crumb-btn';
        if (idx === st.breadcrumbs.length - 1) btn.classList.add('current');
        btn.textContent = crumb.name;
        btn.title = crumb.path;
        btn.addEventListener('click', () => navigateTo(crumb.path));
        breadcrumbsEl.appendChild(btn);
      });
    }

    function getFilteredEntries() {
      const q = st.search.trim().toLowerCase();
      if (!q) return st.entries;
      return st.entries.filter((it) => it.name.toLowerCase().includes(q));
    }

    function renderEntries() {
      itemsGrid.classList.toggle('list-view', st.listView);
      itemsGrid.innerHTML = '';

      if (st.loadingDir) {
        itemsGrid.innerHTML = `<div class="box-empty-placeholder" style="height:200px">正在读取磁盘目录...</div>`;
        return;
      }

      const list = getFilteredEntries();
      if (list.length === 0) {
        itemsGrid.innerHTML = `<div class="box-empty-placeholder" style="height:200px">${st.search ? '没有匹配的文件或文件夹' : '此目录为空'}</div>`;
        return;
      }

      list.forEach((entry, idx) => {
        const key = entry.path.toLowerCase();
        const isSel = st.selected.has(key);
        const tile = document.createElement('div');
        tile.className = 'item-tile recycle-tile';
        if (isSel) tile.classList.add('selected');
        if (entry.isProtected) tile.classList.add('is-protected');
        tile.style.animationDelay = `${Math.min(idx * 10, 180)}ms`;
        tile.title = entry.isProtected
          ? `${entry.name}\n系统受保护路径，禁止清理以保障 Windows 安全`
          : `${entry.name}\n${entry.path}\n${entry.isDir ? '单击选中清理 · 双击进入文件夹' : '单击选中或取消清理'}`;

        const iconSrc = entry.iconUrl || (entry.isDir ? FALLBACK_FOLDER_SVG : FALLBACK_FILE_SVG);
        const badgeHtml = entry.isProtected
          ? `<span class="recycle-lock-tag" title="系统保护">保护</span>`
          : `<span class="recycle-check-dot">${isSel ? '✓' : ''}</span>`;

        if (st.listView) {
          tile.innerHTML = `
            ${badgeHtml}
            <img src="${iconSrc}" alt="" loading="lazy" draggable="false" />
            <div class="item-tile-meta">
              <div class="item-tile-label">${escapeHtml(entry.name)}</div>
              <div class="item-tile-sub">${entry.isDir ? '文件夹 · 双击进入' : `${escapeHtml((entry.ext || '文件').toUpperCase())} · ${formatBytes(entry.size)}`}</div>
            </div>
          `;
        } else {
          tile.innerHTML = `
            ${badgeHtml}
            <img src="${iconSrc}" alt="" loading="lazy" draggable="false" />
            <div class="item-tile-label">${escapeHtml(entry.name)}</div>
            <div class="recycle-tile-sub">${entry.isDir ? '文件夹' : formatBytes(entry.size)}</div>
          `;
        }

        tile.addEventListener('click', (e) => {
          e.stopPropagation();
          if (entry.isProtected) {
            if (entry.isDir) {
              showToast('系统受保护目录不可删除，双击可浏览子目录');
            } else {
              showToast('此为 Windows 系统保护项，已阻止清理');
            }
            return;
          }
          toggleSelectEntry(entry);
        });

        if (entry.isDir) {
          tile.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            navigateTo(entry.path);
          });
        }

        itemsGrid.appendChild(tile);
      });

      if (st.truncated) {
        const hint = document.createElement('div');
        hint.className = 'recycle-trunc-hint';
        hint.textContent = `当前目录共 ${st.totalCount} 项，已显示前 ${st.entries.length} 项，可通过上方搜索框快速定位`;
        itemsGrid.appendChild(hint);
      }
    }

    function toggleSelectEntry(entry) {
      const key = entry.path.toLowerCase();
      if (st.selected.has(key)) {
        st.selected.delete(key);
      } else {
        st.selected.set(key, entry);
      }
      renderEntries();
      renderDrivesStrip();
      renderSelectionState();
    }

    function renderSelectionState() {
      const items = Array.from(st.selected.values());
      const count = items.length;
      selectedPill.textContent = `已选 ${count} 项`;
      confirmBtn.disabled = count === 0;

      if (count === 0) {
        queueBar.classList.add('hidden');
        summaryEl.textContent = '请选择磁盘中需要清理的文件或文件夹';
        return;
      }

      let totalSize = 0;
      let folderCount = 0;
      const driveSet = new Set();
      for (const it of items) {
        if (it.isDir) folderCount++;
        else totalSize += it.size || 0;
        if (it.drive) driveSet.add(it.drive);
      }
      const drivesText = Array.from(driveSet).sort().join('、');
      const sizeText = totalSize > 0 ? ` · 文件约 ${formatBytes(totalSize)}` : '';
      const folderText = folderCount > 0 ? `（含 ${folderCount} 个文件夹）` : '';
      summaryEl.textContent = `已选 ${count} 项${folderText}${sizeText} · 涉及磁盘：${drivesText}`;

      queueBar.classList.remove('hidden');
      queueChips.innerHTML = '';
      items.slice(0, 36).forEach((it) => {
        const chip = document.createElement('span');
        chip.className = 'recycle-q-chip';
        chip.title = it.path;
        const iconSrc = it.iconUrl || (it.isDir ? FALLBACK_FOLDER_SVG : FALLBACK_FILE_SVG);
        chip.innerHTML = `
          <img src="${iconSrc}" alt="" />
          <span class="recycle-q-name">${escapeHtml(it.name)}</span>
          <span class="recycle-q-drive">${escapeHtml(it.drive)}</span>
          <button type="button" class="recycle-q-remove" title="移除">×</button>
        `;
        chip.querySelector('.recycle-q-remove').addEventListener('click', (e) => {
          e.stopPropagation();
          st.selected.delete(it.path.toLowerCase());
          renderEntries();
          renderDrivesStrip();
          renderSelectionState();
        });
        queueChips.appendChild(chip);
      });
      if (items.length > 36) {
        const more = document.createElement('span');
        more.className = 'recycle-q-more';
        more.textContent = `+${items.length - 36} 项`;
        queueChips.appendChild(more);
      }
    }

    async function navigateTo(dirPath) {
      if (!dirPath) return;
      const seq = ++st.dirReqSeq;
      st.loadingDir = true;
      st.search = '';
      searchInput.value = '';
      renderEntries();

      const res = await api.listDirectory(dirPath);
      if (seq !== st.dirReqSeq) return;
      st.loadingDir = false;

      if (!res || !res.ok) {
        showToast(res?.error || '无法读取该目录');
        renderEntries();
        return;
      }

      st.currentPath = res.path;
      st.currentDrive = res.drive;
      st.parentPath = res.parentPath;
      st.breadcrumbs = res.breadcrumbs || [];
      st.entries = res.entries || [];
      st.totalCount = res.totalCount || st.entries.length;
      st.truncated = Boolean(res.truncated);

      itemsGrid.scrollTop = 0;
      renderDrivesStrip();
      renderBreadcrumbs();
      renderEntries();
    }

    async function open() {
      if (backdrop.dataset.closing === '1') return;
      if (isOpen()) {
        close();
        return;
      }
      if (st.isAnimating) return;
      st.isAnimating = true;
      closeOtherOverlays?.();

      st.selected.clear();
      st.search = '';
      searchInput.value = '';
      permChk.checked = false;
      permGuard.classList.add('hidden');
      syncPermanentVisuals();
      renderSelectionState();

      await prepareAndShowBackdrop(380);

      backdrop.classList.remove('hidden');
      backdrop.classList.remove('visible');
      syncSurface();

      // Smooth center bloom entrance matching Category Box modal
      modal.style.opacity = '0';
      requestAnimationFrame(() => {
        modal.style.opacity = '';
        backdrop.classList.add('visible');
        const anim = modal.animate(
          [
            { opacity: 0, transform: 'translateY(26px) scale(0.92)', filter: 'blur(4px)' },
            { opacity: 1, transform: 'translateY(0) scale(1)', filter: 'blur(0px)' },
          ],
          { duration: motion() ? 380 : 1, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'none' }
        );
        const doneOpen = () => { st.isAnimating = false; };
        anim.onfinish = doneOpen;
        anim.oncancel = doneOpen;
      });

      // Load real Windows drives & open first drive (or desktop/user folder)
      const data = await api.listDrives();
      st.drives = data?.drives || [];
      st.quickPaths = data?.quickPaths || [];
      renderDrivesStrip();

      const initialTarget =
        (st.quickPaths.find((q) => q.id === 'desktop') || st.quickPaths[0])?.path ||
        st.drives[0]?.root ||
        'C:\\';
      await navigateTo(initialTarget);
    }

    function close(fast = false) {
      if (!isOpen() || backdrop.dataset.closing === '1') return Promise.resolve();
      permGuard.classList.add('hidden');
      if (!motion()) {
        backdrop.classList.add('hidden');
        backdrop.classList.remove('visible');
        dissolveBackdrop(1);
        syncSurface();
        return Promise.resolve();
      }
      backdrop.dataset.closing = '1';
      backdrop.classList.remove('visible');
      const dur = fast ? 220 : 270;
      const anim = modal.animate(
        [
          { opacity: 1, transform: 'scale(1) translateY(0)' },
          { opacity: 0, transform: 'scale(0.94) translateY(14px)' },
        ],
        { duration: dur, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
      );
      return dissolveBackdrop(dur).then(() => {
        anim.cancel();
        delete backdrop.dataset.closing;
        backdrop.classList.add('hidden');
        syncSurface();
      });
    }

    async function launchCleanupAndVacuum(dryRun = false) {
      const items = Array.from(st.selected.values());
      if (items.length === 0) return;

      const driveCountMap = new Map();
      for (const it of items) {
        const letter = it.drive || 'C:';
        driveCountMap.set(letter, (driveCountMap.get(letter) || 0) + 1);
      }
      const involvedDrives = Array.from(driveCountMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([letter, count]) => {
          const d = st.drives.find((x) => x.letter === letter);
          return {
            letter,
            root: d?.root || `${letter}\\`,
            shortLabel: d?.shortLabel || '本地磁盘',
            displayName: d?.displayName || `本地磁盘 (${letter})`,
            iconUrl: d?.iconUrl || null,
            count,
          };
        });

      const permanent = Boolean(st.permanent);
      const boxRects = getBoxRects ? getBoxRects() : [];

      permGuard.classList.add('hidden');

      // Close modal cleanly first so Category Boxes glide back into their edge positions
      // and the full Vacuum Cleaner animation plays unobstructed over the desktop!
      await close(true);

      const res = await api.runRecycleCleanup({
        items: items.map((it) => ({
          path: it.path,
          name: it.name,
          drive: it.drive,
          isDir: Boolean(it.isDir),
          mtimeMs: it.mtimeMs || 0,
          iconUrl: it.iconUrl || null,
        })),
        drives: involvedDrives,
        permanent,
        boxRects,
        dryRun: Boolean(dryRun),
      });

      if (res && res.ok) {
        const failedCount = res.failedItems?.length || 0;
        const skippedCount = res.skippedProtected?.length || 0;
        if (res.totalDeleted > 0) {
          const verb = permanent ? '永久清除' : '吸入回收站';
          const extra = failedCount > 0 ? `（${failedCount} 项因被占用未删除）` : '';
          showToast(`已将 ${res.totalDeleted} 个项目${verb}${extra}`);
        } else if (failedCount > 0) {
          showToast(`清理失败：${res.failedItems[0].name} 可能正在被程序占用`);
        } else if (skippedCount > 0) {
          showToast('选中的项目受系统保护，已跳过清理');
        }
      }
    }

    // Event bindings
    closeBtn.addEventListener('click', () => close());
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    openSystemBtn.addEventListener('click', () => {
      api.openSystemRecycleBin();
      close(true);
    });
    searchInput.addEventListener('input', (e) => {
      st.search = e.target.value;
      renderEntries();
    });
    viewToggleBtn.addEventListener('click', () => {
      st.listView = !st.listView;
      renderEntries();
    });
    upBtn.addEventListener('click', () => {
      if (st.parentPath) navigateTo(st.parentPath);
    });
    selectAllBtn.addEventListener('click', () => {
      const list = getFilteredEntries().filter((it) => !it.isProtected);
      const allSelected = list.length > 0 && list.every((it) => st.selected.has(it.path.toLowerCase()));
      if (allSelected) {
        for (const it of list) st.selected.delete(it.path.toLowerCase());
      } else {
        for (const it of list) st.selected.set(it.path.toLowerCase(), it);
      }
      renderEntries();
      renderDrivesStrip();
      renderSelectionState();
    });
    clearBtn.addEventListener('click', () => {
      st.selected.clear();
      renderEntries();
      renderDrivesStrip();
      renderSelectionState();
    });
    permChk.addEventListener('change', () => syncPermanentVisuals());

    confirmBtn.addEventListener('click', () => {
      if (st.selected.size === 0) return;
      if (st.permanent) {
        const drives = Array.from(getDriveSelectionCounts().keys()).sort().join('、');
        permGuardDesc.textContent = `即将永久删除已选中的 ${st.selected.size} 个项目（来自 ${drives}），删除后不会进入回收站且无法恢复。`;
        permGuard.classList.remove('hidden');
      } else {
        launchCleanupAndVacuum(false);
      }
    });

    guardCancelBtn.addEventListener('click', () => permGuard.classList.add('hidden'));
    guardConfirmBtn.addEventListener('click', () => launchCleanupAndVacuum(false));

    // Expose demo helper for automated visual verification (dryRun = true never touches real files!)
    window.__openRecycleCleanerDemo = async () => {
      await open();
      const selectable = st.entries.filter((it) => !it.isProtected).slice(0, 4);
      for (const it of selectable) st.selected.set(it.path.toLowerCase(), it);
      renderEntries();
      renderDrivesStrip();
      renderSelectionState();
    };
    window.__triggerVacuumDemo = (permanent = false) => {
      permChk.checked = Boolean(permanent);
      syncPermanentVisuals();
      return launchCleanupAndVacuum(true);
    };

    return { open, close, isOpen, backdrop };
  }

  return { create };
})();
