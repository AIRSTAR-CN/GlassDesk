const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const HIDDEN_SYSTEM_NAMES = new Set([
  '$recycle.bin',
  '$windows.~bt',
  '$windows.~ws',
  '$winreagent',
  'system volume information',
  'pagefile.sys',
  'hiberfil.sys',
  'swapfile.sys',
  'dumpstack.log',
  'dumpstack.log.tmp',
  'config.msi',
  'recovery',
  'msocache',
  'bootmgr',
  'bootnxt',
  'desktop.ini',
  'thumbs.db',
  'ntuser.dat',
]);

function normalizeWinPath(p) {
  let raw = String(p || '').trim();
  if (!raw) return '';
  if (/^[a-zA-Z]:$/.test(raw)) raw += '\\';
  try {
    return path.resolve(raw);
  } catch {
    return raw;
  }
}

function getDriveLetter(p) {
  const m = String(p || '').match(/^([a-zA-Z]):/);
  return m ? `${m[1].toUpperCase()}:` : '';
}

function isLocalDrivePath(p) {
  return /^[a-zA-Z]:[\\/]/.test(String(p || '').trim());
}

function isProtectedPath(targetPath, projectRoot) {
  const raw = String(targetPath || '').trim();
  if (!raw || raw.startsWith('\\\\') || raw.startsWith('//')) return true;
  const norm = normalizeWinPath(raw);
  if (!norm || !isLocalDrivePath(norm)) return true;
  const low = norm.toLowerCase().replace(/[\\\/]+$/, '');

  // Never delete a drive root (C:, D:, ...)
  if (/^[a-z]:$/.test(low)) return true;

  // Never delete critical OS roots or anything inside Windows/Boot/Recovery/Default User trees
  const winDir = normalizeWinPath(process.env.WINDIR || 'C:\\Windows').toLowerCase().replace(/[\\\/]+$/, '');
  const sysDrive = (process.env.SystemDrive || 'C:').toLowerCase();
  const protectedSubtrees = [
    winDir,
    `${sysDrive}\\users\\default`,
    `${sysDrive}\\boot`,
    `${sysDrive}\\recovery`,
  ];
  if (protectedSubtrees.some((sub) => low === sub || low.startsWith(sub + '\\'))) return true;

  const userHome = normalizeWinPath(os.homedir()).toLowerCase().replace(/[\\\/]+$/, '');
  const exactProtected = new Set([
    `${sysDrive}\\program files`,
    `${sysDrive}\\program files (x86)`,
    `${sysDrive}\\programdata`,
    `${sysDrive}\\users`,
    `${sysDrive}\\users\\public`,
    `${sysDrive}\\perflogs`,
    `${sysDrive}\\msocache`,
    userHome,
    `${userHome}\\appdata`,
    `${userHome}\\desktop`,
    `${userHome}\\documents`,
    `${userHome}\\downloads`,
  ]);
  if (exactProtected.has(low)) return true;

  // Never delete $Recycle.Bin or System Volume Information on any drive
  const segments = low.split('\\');
  if (segments.some((s) => s === '$recycle.bin' || s === 'system volume information')) {
    return true;
  }

  // Protect GlassDesk's own installation folder so user cannot accidentally delete the running app
  if (projectRoot) {
    const appLow = normalizeWinPath(projectRoot).toLowerCase().replace(/[\\\/]+$/, '');
    if (low === appLow || appLow.startsWith(low + '\\')) return true;
  }

  return false;
}

function isProtectedWithSymlinkCheck(targetPath, projectRoot) {
  if (isProtectedPath(targetPath, projectRoot)) return true;
  try {
    const lst = fs.lstatSync(targetPath);
    if (lst.isSymbolicLink()) {
      const real = fs.realpathSync(targetPath);
      if (real && isProtectedPath(real, projectRoot)) return true;
    }
  } catch {}
  return false;
}

class TrashCleanerService {
  constructor(app, iconService, projectRoot) {
    this.app = app;
    this.iconService = iconService;
    this.projectRoot = projectRoot;
    this.driveMetaCache = null;
    this.driveMetaFetchedAt = 0;
  }

  _queryDriveLabels() {
    return new Promise((resolve) => {
      const now = Date.now();
      if (this.driveMetaCache && now - this.driveMetaFetchedAt < 15000) {
        return resolve(this.driveMetaCache);
      }
      const script =
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
        "[System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady } | " +
        "ForEach-Object { '{0}|{1}|{2}|{3}|{4}' -f $_.Name, ($_.VolumeLabel -replace '[|\\r\\n]',''), $_.DriveType, $_.TotalSize, $_.AvailableFreeSpace }";
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true, timeout: 1600, encoding: 'utf8' },
        (err, stdout) => {
          const map = new Map();
          if (!err && stdout) {
            for (const line of String(stdout).split(/\r?\n/)) {
              const parts = line.trim().split('|');
              if (parts.length < 5) continue;
              const root = normalizeWinPath(parts[0]);
              const letter = getDriveLetter(root);
              if (!letter) continue;
              map.set(letter, {
                letter,
                root,
                volumeLabel: parts[1].trim(),
                driveType: parts[2].trim(),
                totalBytes: Number(parts[3]) || 0,
                freeBytes: Number(parts[4]) || 0,
              });
            }
          }
          this.driveMetaCache = map;
          this.driveMetaFetchedAt = Date.now();
          resolve(map);
        }
      );
    });
  }

  async listDrives() {
    const psMeta = await this._queryDriveLabels();
    const drives = [];

    for (let code = 67; code <= 90; code++) {
      const letter = `${String.fromCharCode(code)}:`;
      const root = `${letter}\\`;
      const meta = psMeta.get(letter);
      if (meta) {
        drives.push(meta);
        continue;
      }
      try {
        if (typeof fs.statfsSync === 'function') {
          const st = fs.statfsSync(root);
          const totalBytes = Number(st.bsize) * Number(st.blocks);
          const freeBytes = Number(st.bsize) * Number(st.bavail);
          if (totalBytes > 0) {
            drives.push({
              letter,
              root,
              volumeLabel: '',
              driveType: 'Fixed',
              totalBytes,
              freeBytes,
            });
          }
        } else if (fs.existsSync(root)) {
          drives.push({
            letter,
            root,
            volumeLabel: '',
            driveType: 'Fixed',
            totalBytes: 0,
            freeBytes: 0,
          });
        }
      } catch {}
    }

    const quickCandidates = [
      { id: 'desktop', name: '桌面', path: this.app.getPath('desktop') },
      { id: 'downloads', name: '下载', path: this.app.getPath('downloads') },
      { id: 'documents', name: '文档', path: this.app.getPath('documents') },
    ].filter((q) => q.path && fs.existsSync(q.path));

    const iconEntries = [
      ...drives.map((d) => ({ path: d.root, mtimeMs: 1 })),
      ...quickCandidates.map((q) => ({ path: q.path, mtimeMs: 1 })),
    ];
    const iconMap = await this.iconService.ensureIcons(iconEntries);

    const enrichedDrives = drives.map((d) => {
      const typeLabel = d.driveType === 'Removable' ? '可移动磁盘' : d.driveType === 'Network' ? '网络驱动器' : '本地磁盘';
      const displayName = d.volumeLabel ? `${d.volumeLabel} (${d.letter})` : `${typeLabel} (${d.letter})`;
      return {
        ...d,
        displayName,
        shortLabel: d.volumeLabel || typeLabel,
        usedRatio: d.totalBytes > 0 ? Math.max(0, Math.min(1, 1 - d.freeBytes / d.totalBytes)) : 0,
        iconUrl: iconMap.get(d.root) || null,
      };
    });

    const quickPaths = quickCandidates.map((q) => ({
      ...q,
      drive: getDriveLetter(q.path),
      iconUrl: iconMap.get(q.path) || null,
    }));

    return { drives: enrichedDrives, quickPaths };
  }

  async listDirectory(rawDirPath) {
    const dirPath = normalizeWinPath(rawDirPath);
    if (!dirPath || !isLocalDrivePath(dirPath) || !fs.existsSync(dirPath)) {
      return { ok: false, error: '目录不存在或无法访问', path: dirPath, entries: [], breadcrumbs: [] };
    }

    let dirents;
    try {
      dirents = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch (err) {
      return { ok: false, error: `无权限读取此目录 (${err.code || err.message})`, path: dirPath, entries: [], breadcrumbs: [] };
    }

    const drive = getDriveLetter(dirPath);
    const items = [];
    for (const ent of dirents) {
      const name = ent.name;
      if (!name || HIDDEN_SYSTEM_NAMES.has(name.toLowerCase())) continue;
      const fullPath = path.join(dirPath, name);
      let isDir = ent.isDirectory();
      let size = 0;
      let mtimeMs = 0;
      try {
        const st = fs.statSync(fullPath);
        isDir = st.isDirectory();
        size = isDir ? 0 : st.size;
        mtimeMs = st.mtimeMs;
      } catch {
        // Keep entry if dirent is valid, skip completely unreadable system links
        if (!isDir && !ent.isFile()) continue;
      }

      const ext = isDir ? '' : path.extname(name).toLowerCase();
      items.push({
        path: fullPath,
        name,
        isDir,
        size,
        mtimeMs,
        ext,
        drive,
        isProtected: isProtectedPath(fullPath, this.projectRoot),
      });
    }

    items.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
    });

    // Limit icon batch extraction per folder so huge directories stay blazing fast
    const truncated = items.length > 260;
    const visible = items.slice(0, 260);
    const iconEntries = visible.slice(0, 180).map((it) => ({
      path: it.path,
      mtimeMs: it.isDir ? 1 : it.mtimeMs || 1,
    }));
    const iconMap = await this.iconService.ensureIcons(iconEntries);

    const enriched = visible.map((it) => ({
      ...it,
      iconUrl: iconMap.get(it.path) || null,
    }));

    // Build clickable breadcrumbs
    const breadcrumbs = [];
    const root = drive ? `${drive}\\` : path.parse(dirPath).root;
    if (root) {
      breadcrumbs.push({ name: drive || root, path: root });
      const rel = dirPath.slice(root.length).replace(/^[\\\/]+/, '');
      if (rel) {
        let acc = root;
        for (const seg of rel.split(/[\\\/]+/).filter(Boolean)) {
          acc = path.join(acc, seg);
          breadcrumbs.push({ name: seg, path: acc });
        }
      }
    }

    const parentPath = breadcrumbs.length > 1 ? breadcrumbs[breadcrumbs.length - 2].path : null;

    return {
      ok: true,
      path: dirPath,
      drive,
      parentPath,
      breadcrumbs,
      entries: enriched,
      totalCount: items.length,
      truncated,
    };
  }

  async executeCleanup({ paths = [], permanent = false }, electronShell) {
    // Normalize, deduplicate, and skip nested children when parent folder is already selected
    const normalized = [];
    const seen = new Set();
    for (const raw of paths) {
      const p = normalizeWinPath(raw);
      if (!p) continue;
      const low = p.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      normalized.push(p);
    }

    normalized.sort((a, b) => a.length - b.length);
    const effective = [];
    const effectiveLow = [];
    for (const p of normalized) {
      const low = p.toLowerCase();
      const coveredByParent = effectiveLow.some((parent) => low.startsWith(parent + '\\'));
      if (!coveredByParent) {
        effective.push(p);
        effectiveLow.push(low);
      }
    }

    const deletedPaths = [];
    const skippedProtected = [];
    const failedItems = [];

    for (const target of effective) {
      if (isProtectedWithSymlinkCheck(target, this.projectRoot)) {
        skippedProtected.push(target);
        continue;
      }
      if (!fs.existsSync(target)) {
        continue;
      }
      try {
        if (permanent) {
          await fs.promises.rm(target, { recursive: true, force: false, maxRetries: 1, retryDelay: 120 });
        } else {
          await electronShell.trashItem(target);
        }
        deletedPaths.push(target);
      } catch (err) {
        failedItems.push({ path: target, name: path.basename(target), error: err.message || String(err) });
      }
    }

    return {
      ok: true,
      permanent: Boolean(permanent),
      deletedPaths,
      skippedProtected,
      failedItems,
      totalDeleted: deletedPaths.length,
    };
  }
}

module.exports = { TrashCleanerService, isProtectedPath, getDriveLetter };
