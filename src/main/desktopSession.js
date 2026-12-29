const { spawn, execFile } = require('child_process');
const path = require('path');
const { app, screen } = require('electron');

const native = name => {
  const base = app && app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../..');
  return path.join(base, 'native', name + '.exe');
};

function snapshot(bounds) {
  return new Promise(resolve => {
    execFile(native('DesktopPositions'), [], { windowsHide: true, timeout: 2000, encoding: 'utf8' },
      (error, output) => {
        if (error) return resolve([]);
        try {
          resolve(JSON.parse(output).map(({ name, x, y }) => {
            const point = screen.screenToDipPoint({ x, y });
            return { name, x: point.x - bounds.x, y: point.y - bounds.y };
          }));
        } catch { resolve([]); }
      });
  });
}

// Independent watcher. A closed pipe or a stalled renderer releases Explorer's icons.
// Also serves fast downscaled screen snapshots for smooth GPU frosted-glass transitions.
// When nativeHost is supplied, shares the unified GlassDeskNative.exe CLR process.
function watchWindow(win, nativeHost = null) {
  const hwndBuf = win.getNativeWindowHandle();
  const hwnd = hwndBuf.length >= 8 ? hwndBuf.readBigUInt64LE().toString() : String(hwndBuf.readUInt32LE());

  const pendingSnaps = new Map();
  let snapSeq = 0;

  const handleLine = (line) => {
    if (line.startsWith('SNAP_OK\t') || line.startsWith('SNAP_ERR\t')) {
      const ok = line.startsWith('SNAP_OK\t');
      const id = line.slice(line.indexOf('\t') + 1).trim();
      const resolver = pendingSnaps.get(id);
      if (resolver) {
        pendingSnaps.delete(id);
        resolver(ok);
      }
    }
  };

  if (nativeHost && nativeHost.isAvailable()) {
    let closed = false;
    let lastIconState = 'off';
    const offMsg = nativeHost.on('DS', handleLine);
    const offRestart = nativeHost.onRestart(() => {
      if (closed) return;
      nativeHost.send('DS', `init\t${hwnd}`);
      nativeHost.send('DS', lastIconState);
    });
    nativeHost.send('DS', `init\t${hwnd}`);

    function send(command) {
      if (closed) return;
      if (command === 'exit') {
        closed = true;
        nativeHost.send('DS', 'off');
        offMsg();
        offRestart();
        return;
      }
      if (command === 'on' || command === 'off') lastIconState = command;
      nativeHost.send('DS', command);
    }

    send.capture = (dipBounds, outPath) => {
      return new Promise(resolve => {
        if (closed || !nativeHost.isWritable()) return resolve(false);
        let phys;
        try {
          phys = screen.dipToScreenRect(win, dipBounds);
        } catch {
          const scale = screen.getDisplayMatching(dipBounds).scaleFactor || 1;
          phys = {
            x: Math.round(dipBounds.x * scale),
            y: Math.round(dipBounds.y * scale),
            width: Math.round(dipBounds.width * scale),
            height: Math.round(dipBounds.height * scale),
          };
        }
        const id = String(++snapSeq);
        const timer = setTimeout(() => {
          if (pendingSnaps.delete(id)) resolve(false);
        }, 260);
        pendingSnaps.set(id, ok => {
          clearTimeout(timer);
          resolve(ok);
        });
        nativeHost.send('DS', `snap\t${id}\t${phys.x}\t${phys.y}\t${phys.width}\t${phys.height}\t${outPath}`);
      });
    };

    win.on('hide', () => send('off'));
    win.on('closed', () => send('exit'));
    return send;
  }

  // Standalone fallback if unified GlassDeskNative.exe is absent
  const child = spawn(native('DesktopSessionV4'), [String(process.pid), hwnd], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  child.on('error', err => console.warn('Desktop session unavailable:', err.message));
  child.stdin.on('error', () => {});

  let buf = '';
  if (child.stdout) {
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        handleLine(line);
      }
    });
  }

  function send(command) {
    if (child.stdin.writable) child.stdin.write(command + '\n');
  }

  send.capture = (dipBounds, outPath) => {
    return new Promise(resolve => {
      if (!child.stdin.writable) return resolve(false);
      let phys;
      try {
        phys = screen.dipToScreenRect(win, dipBounds);
      } catch {
        const scale = screen.getDisplayMatching(dipBounds).scaleFactor || 1;
        phys = {
          x: Math.round(dipBounds.x * scale),
          y: Math.round(dipBounds.y * scale),
          width: Math.round(dipBounds.width * scale),
          height: Math.round(dipBounds.height * scale),
        };
      }
      const id = String(++snapSeq);
      const timer = setTimeout(() => {
        if (pendingSnaps.delete(id)) resolve(false);
      }, 260);
      pendingSnaps.set(id, ok => {
        clearTimeout(timer);
        resolve(ok);
      });
      child.stdin.write(`snap\t${id}\t${phys.x}\t${phys.y}\t${phys.width}\t${phys.height}\t${outPath}\n`);
    });
  };

  win.on('hide', () => send('off'));
  win.on('closed', () => child.stdin.end('exit\n'));
  return send;
}

module.exports = { snapshot, watchWindow };
