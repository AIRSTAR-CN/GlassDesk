const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

function firstExisting(paths) {
  for (const p of paths) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

/**
 * Auto-detect commonly installed Windows 11 apps for the initial macOS-style Dock
 */
function buildDefaultDockItems() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const winDir = process.env.WINDIR || 'C:\\Windows';

  const candidates = [
    {
      id: 'app-explorer',
      name: '访达 / 资源管理器',
      path: path.join(winDir, 'explorer.exe'),
      processName: 'explorer.exe',
      fallbackIcon: 'finder',
    },
    {
      id: 'app-edge',
      name: 'Microsoft Edge',
      path: firstExisting([
        path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ]),
      processName: 'msedge.exe',
      fallbackIcon: 'browser',
    },
    {
      id: 'app-chrome',
      name: 'Google Chrome',
      path: firstExisting([
        path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ]),
      processName: 'chrome.exe',
      fallbackIcon: 'browser',
    },
    {
      id: 'app-vscode',
      name: 'VS Code',
      path: firstExisting([
        path.join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe'),
        path.join(programFiles, 'Microsoft VS Code', 'Code.exe'),
      ]),
      processName: 'code.exe',
      fallbackIcon: 'code',
    },
    {
      id: 'app-terminal',
      name: 'Windows 终端',
      path: firstExisting([
        path.join(localAppData, 'Microsoft', 'WindowsApps', 'wt.exe'),
        path.join(winDir, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ]),
      processName: 'windowsterminal.exe',
      fallbackIcon: 'terminal',
    },
    {
      id: 'app-notepad',
      name: '记事本',
      path: firstExisting([
        path.join(winDir, 'System32', 'notepad.exe'),
        path.join(winDir, 'notepad.exe'),
      ]),
      processName: 'notepad.exe',
      fallbackIcon: 'notes',
    },
    {
      id: 'app-calc',
      name: '计算器',
      path: path.join(winDir, 'System32', 'calc.exe'),
      processName: 'calculatorapp.exe',
      fallbackIcon: 'calc',
    },
  ];

  return candidates
    .filter((c) => c.path && fs.existsSync(c.path))
    .map((c) => ({
      id: c.id,
      name: c.name,
      path: c.path,
      processName: c.processName,
      fallbackIcon: c.fallbackIcon,
    }));
}

/**
 * Lightweight, non-blocking check of currently running Windows process image names (lowercase)
 */
function getRunningProcessNames() {
  return new Promise((resolve) => {
    execFile(
      'tasklist.exe',
      ['/FO', 'CSV', '/NH'],
      { windowsHide: true, timeout: 3000, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(new Set());
          return;
        }
        const set = new Set();
        const lines = stdout.split(/\r?\n/);
        for (const line of lines) {
          if (!line.startsWith('"')) continue;
          const endQuote = line.indexOf('"', 1);
          if (endQuote > 1) {
            set.add(line.slice(1, endQuote).toLowerCase());
          }
        }
        resolve(set);
      }
    );
  });
}

module.exports = { buildDefaultDockItems, getRunningProcessNames };
