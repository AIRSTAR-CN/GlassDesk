const fs = require('fs');
const path = require('path');

const SHORTCUT_EXTS = new Set(['.lnk', '.exe', '.bat', '.cmd', '.appref-ms', '.msc', '.com']);
const LINK_EXTS = new Set(['.url', '.webloc', '.html', '.htm', '.mht', '.mhtml']);
const DOC_EXTS = new Set([
  '.doc', '.docx', '.pdf', '.xls', '.xlsx', '.ppt', '.pptx',
  '.txt', '.md', '.rtf', '.csv', '.json', '.yaml', '.yml', '.xml',
  '.log', '.ini', '.conf', '.cfg', '.toml', '.odt', '.ods', '.odp',
  '.wps', '.et', '.dps', '.epub', '.xmind', '.sql', '.py', '.js', '.ts',
]);
const MEDIA_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.ico', '.heic', '.psd', '.tif', '.tiff',
  '.mp4', '.mkv', '.avi', '.mov', '.webm', '.wmv', '.flv',
  '.mp3', '.wav', '.flac', '.aac', '.m4a', '.ogg',
]);

const IGNORED_NAMES = new Set([
  'desktop.ini',
  'thumbs.db',
  '.ds_store',
  '$recycle.bin',
  'system volume information',
  'recovery',
  'config.msi',
  'pagefile.sys',
  'hiberfil.sys',
  'swapfile.sys',
  'dumpstack.log.tmp',
  'msdownld.tmp',
]);

const BUILTIN_CATEGORIES = [
  {
    id: 'shortcuts',
    name: '快捷方式',
    subtitle: '应用与程序入口',
    icon: 'rocket',
    accent: '#4F8BFF',
    alwaysShow: true,
  },
  {
    id: 'folders',
    name: '文件夹',
    subtitle: '桌面目录与项目',
    icon: 'folder',
    accent: '#FFB340',
    alwaysShow: true,
  },
  {
    id: 'documents',
    name: '文档',
    subtitle: '文本、表格与笔记',
    icon: 'doc',
    accent: '#34C759',
    alwaysShow: true,
  },
  {
    id: 'links',
    name: '网页与游戏',
    subtitle: '快捷网址与平台入口',
    icon: 'globe',
    accent: '#AF52DE',
    alwaysShow: false,
  },
  {
    id: 'media',
    name: '图片与影音',
    subtitle: '照片、视频与音频',
    icon: 'media',
    accent: '#FF375F',
    alwaysShow: false,
  },
  {
    id: 'others',
    name: '其他文件',
    subtitle: '归档及未分类文件',
    icon: 'archive',
    accent: '#5AC8FA',
    alwaysShow: false,
  },
];

function stripShortcutExtension(filename, ext) {
  if (ext === '.lnk' || ext === '.url' || ext === '.appref-ms') {
    return filename.slice(0, -ext.length);
  }
  return filename;
}

function classifyItem(isDir, ext) {
  if (isDir) return 'folders';
  if (SHORTCUT_EXTS.has(ext)) return 'shortcuts';
  if (LINK_EXTS.has(ext)) return 'links';
  if (DOC_EXTS.has(ext)) return 'documents';
  if (MEDIA_EXTS.has(ext)) return 'media';
  return 'others';
}

const builtinIds = new Set(BUILTIN_CATEGORIES.map(c => c.id));

// Dragging changes membership only. Use the scanned item, never a path received
// from an external drop or a renderer-supplied filesystem operation.
function categoryMovePatch(config, scan, { from, to, itemId } = {}) {
  const source = scan?.boxes?.find(box => box.id === from);
  const item = source?.items?.find(i => i.id === itemId);
  if (!item || from === to) return null;
  const custom = config.customBoxes || [];
  if (to !== null && !builtinIds.has(to) && !custom.some(b => b.id === to)) return null;
  const key = item.path.toLowerCase();
  const other = p => p.toLowerCase() !== key;
  const moves = (config.categoryMoves || []).filter(m => other(m.path));
  if (to !== null) {
    moves.push({ path: item.path, boxId: to, external: item.source === 'external' });
  }
  const customBoxes = custom.map(box => {
    if (box.id === to) {
      const paths = (box.itemPaths || []).filter(other);
      return { ...box, itemPaths: [...paths, item.path],
        excludedPaths: (box.excludedPaths || []).filter(other) };
    }
    if (box.id === from) {
      return { ...box, itemPaths: (box.itemPaths || []).filter(other) };
    }
    return box;
  });
  return { customBoxes, categoryMoves: moves };
}

class DesktopScanner {
  constructor(app, iconService, configStore) {
    this.app = app;
    this.iconService = iconService;
    this.configStore = configStore;
    this.watchers = [];
    this.debounceTimer = null;
  }

  getDesktopDirs() {
    const dirs = [];
    const userDesktop = this.app.getPath('desktop');
    if (userDesktop && fs.existsSync(userDesktop)) {
      dirs.push({ dir: userDesktop, source: 'user' });
    }
    const cfg = this.configStore.get();
    if (cfg.showPublicDesktop) {
      const pubDesktop = path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop');
      if (pubDesktop && pubDesktop.toLowerCase() !== (userDesktop || '').toLowerCase() && fs.existsSync(pubDesktop)) {
        dirs.push({ dir: pubDesktop, source: 'public' });
      }
    }
    return dirs;
  }

  async scan() {
    const dirs = this.getDesktopDirs();
    let scanIncomplete = !dirs.some(d => d.source === 'user');
    const rawItems = [];
    const seenPaths = new Set();

    for (const { dir, source } of dirs) {
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (err) {
        scanIncomplete = true;
        console.warn('[DesktopScanner] Cannot read dir:', dir, err.message);
        continue;
      }

      for (const entry of entries) {
        const lowerName = entry.name.toLowerCase();
        if (
          IGNORED_NAMES.has(lowerName) ||
          entry.name.startsWith('~$') ||
          entry.name.startsWith('$') ||
          entry.name.startsWith('._')
        ) {
          continue;
        }
        const fullPath = path.join(dir, entry.name);
        const key = fullPath.toLowerCase();
        if (seenPaths.has(key)) continue;
        seenPaths.add(key);

        let isDir = entry.isDirectory();
        let size = 0;
        let mtimeMs = 0;
        try {
          const stat = fs.statSync(fullPath);
          isDir = stat.isDirectory();
          size = isDir ? 0 : stat.size || 0;
          mtimeMs = stat.mtimeMs || 0;
        } catch {
          // Keep item even if statSync is restricted (e.g., cloud placeholder or ACL)
        }

        const ext = isDir ? '' : path.extname(entry.name).toLowerCase();
        const displayName = isDir ? entry.name : stripShortcutExtension(entry.name, ext);
        const category = classifyItem(isDir, ext);

        rawItems.push({
          id: key,
          name: displayName,
          fileName: entry.name,
          path: fullPath,
          ext: isDir ? 'folder' : ext || 'file',
          isDir,
          source,
          category,
          size,
          mtimeMs,
          iconUrl: null,
        });
      }
    }

    // Sort items alphabetically (Chinese-aware locale sort)
    rawItems.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }));

    // Resolve external (non-desktop) paths referenced by custom boxes so users can pin any file/folder
    const cfg = this.configStore.get();
    const itemByLowerPath = new Map(rawItems.map((it) => [it.path.toLowerCase(), it]));
    const extraEntries = [];
    const customPaths = new Map((cfg.customBoxes || []).map(b =>
      [b.id, new Set((b.itemPaths || []).map(p => p.toLowerCase()))]));
    const manual = new Map();
    for (const m of cfg.categoryMoves || []) {
      const key = m.path.toLowerCase();
      if (builtinIds.has(m.boxId) || customPaths.get(m.boxId)?.has(key)) manual.set(key, m);
    }
    const externalPins = [...manual.values()].filter(m => m.external && builtinIds.has(m.boxId));
    for (const custom of [...(cfg.customBoxes || []), { itemPaths: externalPins.map(m => m.path) }]) {
      for (const p of custom.itemPaths || []) {
        const key = String(p || '').toLowerCase();
        if (!key || itemByLowerPath.has(key)) continue;
        if (!fs.existsSync(p)) continue;
        let isDir = false;
        let size = 0;
        let mtimeMs = 0;
        try {
          const stat = fs.statSync(p);
          isDir = stat.isDirectory();
          size = isDir ? 0 : stat.size || 0;
          mtimeMs = stat.mtimeMs || 0;
        } catch {}
        const baseName = path.basename(p);
        const ext = isDir ? '' : path.extname(baseName).toLowerCase();
        const extraItem = {
          id: key,
          name: isDir ? baseName : stripShortcutExtension(baseName, ext),
          fileName: baseName,
          path: p,
          ext: isDir ? 'folder' : ext || 'file',
          isDir,
          source: 'external',
          category: classifyItem(isDir, ext),
          size,
          mtimeMs,
          iconUrl: null,
        };
        itemByLowerPath.set(key, extraItem);
        extraEntries.push(extraItem);
      }
    }

    // Extract/resolve HD icons in batch for desktop + any external custom-box items
    const allForIcons = extraEntries.length ? [...rawItems, ...extraEntries] : rawItems;
    const iconMap = await this.iconService.ensureIcons(allForIcons);
    for (const item of allForIcons) {
      item.iconUrl = iconMap.get(item.path) || null;
      item.manualCategory = manual.get(item.id)?.boxId || null;
    }

    // Resolve custom boxes first so exclusive custom categories cleanly claim their desktop items
    const claimedPaths = new Set();
    const customBoxModels = [];

    for (const custom of cfg.customBoxes || []) {
      const manualSet = new Set((custom.itemPaths || []).map((p) => String(p).toLowerCase()));
      const excludedSet = new Set((custom.excludedPaths || []).map((p) => String(p).toLowerCase()));
      const keywords = (custom.matchKeywords || []).map((k) => String(k).trim().toLowerCase()).filter(Boolean);
      const exts = (custom.matchExts || [])
        .map((e) => {
          const s = String(e).trim().toLowerCase();
          return s ? (s.startsWith('.') ? s : '.' + s) : '';
        })
        .filter(Boolean);
      const exclusive = custom.exclusive !== false;

      const pickedMap = new Map();

      // 1. Manually added items (preserve user selection)
      for (const p of custom.itemPaths || []) {
        const key = String(p || '').toLowerCase();
        if (excludedSet.has(key)) continue;
        const found = itemByLowerPath.get(key);
        if (found) pickedMap.set(key, found);
      }

      // 2. Optional smart auto-match rules (keywords / extensions) on desktop items
      if (keywords.length > 0 || exts.length > 0) {
        for (const item of rawItems) {
          if (item.manualCategory || excludedSet.has(item.id) || pickedMap.has(item.id)) continue;
          const nameLower = item.name.toLowerCase();
          const fileLower = item.fileName.toLowerCase();
          const hitKeyword = keywords.some((kw) => nameLower.includes(kw) || fileLower.includes(kw));
          const hitExt = !item.isDir && exts.includes(item.ext.toLowerCase());
          if (hitKeyword || hitExt) {
            pickedMap.set(item.id, item);
          }
        }
      }

      const items = Array.from(pickedMap.values()).sort((a, b) =>
        a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' })
      );

      if (exclusive) {
        for (const it of items) claimedPaths.add(it.id);
      }

      const ruleParts = [];
      if (exts.length) ruleParts.push(exts.join(' '));
      if (keywords.length) ruleParts.push('含「' + keywords.slice(0, 2).join('、') + '」');

      customBoxModels.push({
        id: custom.id,
        name: custom.name,
        subtitle: ruleParts.length ? `自定义规则 · ${ruleParts.join(' / ')}` : '自定义分类栏',
        icon: custom.icon || 'star',
        accent: custom.accent || '#4F8BFF',
        isCustom: true,
        exclusive,
        matchKeywords: custom.matchKeywords || [],
        matchExts: custom.matchExts || [],
        itemPaths: custom.itemPaths || [],
        manualPaths: Array.from(manualSet),
        items,
      });
    }

    // Group remaining desktop items into built-in boxes
    const bucketMap = new Map();
    for (const cat of BUILTIN_CATEGORIES) {
      bucketMap.set(cat.id, []);
    }
    for (const item of allForIcons) {
      if (item.manualCategory) {
        // A custom destination already owns the item via itemPaths, even when
        // its automatic rule is non-exclusive. A built-in can take any type.
        bucketMap.get(item.manualCategory)?.push(item);
      } else if (item.source !== 'external' && !claimedPaths.has(item.id)) {
        (bucketMap.get(item.category) || bucketMap.get('others')).push(item);
      }
    }

    const boxes = [];
    for (const cat of BUILTIN_CATEGORIES) {
      const items = bucketMap.get(cat.id) || [];
      if (cat.alwaysShow || items.length > 0) {
        boxes.push({
          id: cat.id,
          name: cat.name,
          subtitle: cat.subtitle,
          icon: cat.icon,
          accent: cat.accent,
          isCustom: false,
          items,
        });
      }
    }

    boxes.push(...customBoxModels);

    return {
      scanIncomplete,
      totalItems: rawItems.length,
      builtinCategories: BUILTIN_CATEGORIES,
      boxes,
      allItems: rawItems,
      desktopDirs: dirs.map((d) => d.dir),
      scannedAt: Date.now(),
    };
  }

  startWatching(onChange) {
    this.stopWatching();
    const dirs = this.getDesktopDirs();
    for (const { dir } of dirs) {
      try {
        const watcher = fs.watch(dir, { persistent: false }, () => {
          clearTimeout(this.debounceTimer);
          this.debounceTimer = setTimeout(() => {
            onChange();
          }, 450);
        });
        watcher.on('error', () => {});
        this.watchers.push(watcher);
      } catch (err) {
        console.warn('[DesktopScanner] Watch skipped for:', dir, err.message);
      }
    }
  }

  stopWatching() {
    clearTimeout(this.debounceTimer);
    for (const w of this.watchers) {
      try {
        w.close();
      } catch {}
    }
    this.watchers = [];
  }
}

module.exports = { DesktopScanner, categoryMovePatch };
