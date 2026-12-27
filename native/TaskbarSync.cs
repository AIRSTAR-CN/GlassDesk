using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

// Read-only Windows 11 Taskbar window enumerator, window switcher, and fast
// window-rect / snapshot helper for smooth minimize-to-Dock and restore animations.
internal static class TaskbarSync
{
    private const int GWL_EXSTYLE = -20;
    private const uint WS_EX_TOOLWINDOW = 0x00000080;
    private const uint WS_EX_APPWINDOW = 0x00040000;
    private const uint WS_EX_NOACTIVATE = 0x08000000;
    private const uint GW_OWNER = 4;
    private const int DWMWA_TRANSITIONS_FORCEDISABLED = 3;
    private const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
    private const int DWMWA_CLOAKED = 14;
    private const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
    private const uint WM_CLOSE = 0x0010;
    private const uint WM_GETICON = 0x007F;
    private const uint SMTO_ABORTIFHUNG = 0x0002;
    private const int GCL_HICON = -14;
    private const int GCL_HICONSM = -34;
    private const int SW_SHOW = 5;
    private const int SW_MINIMIZE = 6;
    private const int SW_RESTORE = 9;
    private const uint PW_RENDERFULLCONTENT = 0x00000002;

    private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct WINDOWPLACEMENT
    {
        public int length;
        public int flags;
        public int showCmd;
        public POINT ptMinPosition;
        public POINT ptMaxPosition;
        public RECT rcNormalPosition;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SHQUERYRBINFO
    {
        public int cbSize;
        public long i64Size;
        public long i64NumItems;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SHQueryRecycleBin(string pszRootPath, ref SHQUERYRBINFO pSHQueryRBInfo);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SHEmptyRecycleBin(IntPtr hwnd, string pszRootPath, uint dwFlags);

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hWnd);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT lpwndpl);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] static extern uint GetWindowLong(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);
    [DllImport("user32.dll", EntryPoint = "GetClassLongPtrW")] static extern IntPtr GetClassLongPtr64(IntPtr hWnd, int nIndex);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr hObject);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(IntPtr hProcess, uint dwFlags, StringBuilder lpExeName, ref uint lpdwSize);
    [StructLayout(LayoutKind.Sequential)]
    private struct MONITORINFO
    {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    private static void SuppressTransitionsTemporarily(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return;
        try
        {
            int disable = 1;
            DwmSetWindowAttribute(hwnd, DWMWA_TRANSITIONS_FORCEDISABLED, ref disable, 4);
            ThreadPool.QueueUserWorkItem(_ =>
            {
                Thread.Sleep(340);
                try
                {
                    if (IsWindow(hwnd))
                    {
                        int enable = 0;
                        DwmSetWindowAttribute(hwnd, DWMWA_TRANSITIONS_FORCEDISABLED, ref enable, 4);
                    }
                }
                catch { }
            });
        }
        catch { }
    }

    private static readonly HashSet<string> IgnoredClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "Progman",
        "WorkerW",
        "Shell_TrayWnd",
        "Shell_SecondaryTrayWnd",
        "Windows.UI.Core.CoreWindow",
        "DummyDWMListenerWindow",
        "EdgeUiInputTopWndClass",
        "NativeHWNDHost",
        "MultitaskingViewFrame",
        "ForegroundStaging",
        "ApplicationManager_DesktopShellWindow",
    };

    private static readonly HashSet<string> IgnoredProcesses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "textinputhost.exe",
        "searchhost.exe",
        "startmenuexperiencehost.exe",
        "shellexperiencehost.exe",
        "lockapp.exe",
        "widgets.exe",
        "screenclippinghost.exe",
        "nvidia overlay.exe",
        "applicationframehost.exe",
    };

    private static readonly Dictionary<uint, string> PidExeCache = new Dictionary<uint, string>();
    private static readonly Dictionary<string, string> FriendlyNameCache = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    private static volatile bool stopRequested = false;
    private static string iconCacheDir = "";
    private static uint excludePid = 0;
    private static long lastActiveAppHwnd = 0;

    private sealed class WindowItem
    {
        public long hwnd;
        public uint pid;
        public string exePath;
        public string processName;
        public string appName;
        public string title;
        public bool isActive;
        public bool isMinimized;
        public bool isMaximized;
        public bool isUwp;
        public bool isRecycleBin;
        public string hiconPath;
    }

    private static bool IsMaximizedOrFullscreenOnPrimary(IntPtr hwnd)
    {
        try
        {
            IntPtr mon = MonitorFromWindow(hwnd, 2); // MONITOR_DEFAULTTONEAREST
            if (mon == IntPtr.Zero) return false;
            var mi = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
            if (!GetMonitorInfo(mon, ref mi)) return false;
            // Only hide the primary-monitor Dock when a window is maximized/fullscreen on the primary monitor
            if ((mi.dwFlags & 1) == 0) return false;
            if (IsZoomed(hwnd)) return true;
            RECT r;
            if (GetWindowRect(hwnd, out r))
            {
                if (r.Left <= mi.rcMonitor.Left + 2 &&
                    r.Top <= mi.rcMonitor.Top + 2 &&
                    r.Right >= mi.rcMonitor.Right - 2 &&
                    r.Bottom >= mi.rcMonitor.Bottom - 2)
                {
                    return true;
                }
            }
        }
        catch { }
        return false;
    }

    private static long QueryRecycleBinCount()
    {
        try
        {
            var info = new SHQUERYRBINFO { cbSize = Marshal.SizeOf(typeof(SHQUERYRBINFO)) };
            if (SHQueryRecycleBin(null, ref info) == 0)
            {
                return Math.Max(0, info.i64NumItems);
            }
        }
        catch { }
        return 0;
    }

    private sealed class WindowSnapResult
    {
        public bool ok;
        public bool isMinimized;
        public bool wasActive;
        public int x;
        public int y;
        public int width;
        public int height;
        public bool captured;
    }

    private static string GetProcessPath(uint pid)
    {
        if (pid == 0) return "";
        string cached;
        if (PidExeCache.TryGetValue(pid, out cached)) return cached;

        string path = "";
        IntPtr hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (hProc != IntPtr.Zero)
        {
            try
            {
                var sb = new StringBuilder(1024);
                uint size = (uint)sb.Capacity;
                if (QueryFullProcessImageName(hProc, 0, sb, ref size))
                {
                    path = sb.ToString();
                }
            }
            finally
            {
                CloseHandle(hProc);
            }
        }
        if (PidExeCache.Count > 512) PidExeCache.Clear();
        PidExeCache[pid] = path;
        return path;
    }

    private static string GetFriendlyAppName(string exePath, string fallbackTitle)
    {
        if (string.IsNullOrEmpty(exePath)) return fallbackTitle;
        string cached;
        if (FriendlyNameCache.TryGetValue(exePath, out cached)) return cached;

        string name = "";
        try
        {
            if (File.Exists(exePath))
            {
                var info = FileVersionInfo.GetVersionInfo(exePath);
                if (!string.IsNullOrWhiteSpace(info.FileDescription)) name = info.FileDescription.Trim();
                else if (!string.IsNullOrWhiteSpace(info.ProductName)) name = info.ProductName.Trim();
            }
        }
        catch { }

        if (string.IsNullOrWhiteSpace(name) || name.Equals("Application Frame Host", StringComparison.OrdinalIgnoreCase))
        {
            name = Path.GetFileNameWithoutExtension(exePath);
        }
        if (name.Equals("Windows Explorer", StringComparison.OrdinalIgnoreCase)) name = "文件资源管理器";
        if (name.Length > 34) name = Path.GetFileNameWithoutExtension(exePath);

        FriendlyNameCache[exePath] = name;
        return name;
    }

    private static uint ResolveUwpChildPid(IntPtr frameHwnd, uint framePid)
    {
        uint realPid = 0;
        EnumChildWindows(frameHwnd, (child, _) =>
        {
            uint cpid;
            GetWindowThreadProcessId(child, out cpid);
            if (cpid != 0 && cpid != framePid)
            {
                realPid = cpid;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return realPid;
    }

    private static string TrySaveWindowHicon(IntPtr hwnd, string keySeed)
    {
        if (string.IsNullOrEmpty(iconCacheDir)) return "";
        try
        {
            string hash;
            using (var sha = SHA1.Create())
            {
                byte[] bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(keySeed.ToLowerInvariant()));
                var sb = new StringBuilder(16);
                for (int i = 0; i < 8; i++) sb.Append(bytes[i].ToString("x2"));
                hash = sb.ToString();
            }
            string outFile = Path.Combine(iconCacheDir, "hicon_" + hash + ".png");
            if (File.Exists(outFile)) return outFile;

            IntPtr hIcon = IntPtr.Zero;
            IntPtr res;
            if (SendMessageTimeout(hwnd, WM_GETICON, new IntPtr(1), IntPtr.Zero, SMTO_ABORTIFHUNG, 120, out res) != IntPtr.Zero && res != IntPtr.Zero)
                hIcon = res;
            if (hIcon == IntPtr.Zero && SendMessageTimeout(hwnd, WM_GETICON, new IntPtr(2), IntPtr.Zero, SMTO_ABORTIFHUNG, 120, out res) != IntPtr.Zero && res != IntPtr.Zero)
                hIcon = res;
            if (hIcon == IntPtr.Zero)
                hIcon = GetClassLongPtr64(hwnd, GCL_HICON);
            if (hIcon == IntPtr.Zero)
                hIcon = GetClassLongPtr64(hwnd, GCL_HICONSM);
            if (hIcon == IntPtr.Zero) return "";

            if (!Directory.Exists(iconCacheDir)) Directory.CreateDirectory(iconCacheDir);
            using (Icon ic = Icon.FromHandle(hIcon))
            using (Bitmap bmp = ic.ToBitmap())
            {
                bmp.Save(outFile, ImageFormat.Png);
                return outFile;
            }
        }
        catch
        {
            return "";
        }
    }

    private static bool TryGetWindowBounds(IntPtr hwnd, out RECT rect)
    {
        rect = new RECT();
        if (!IsIconic(hwnd))
        {
            if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out rect, Marshal.SizeOf(typeof(RECT))) == 0 &&
                rect.Right > rect.Left && rect.Bottom > rect.Top)
            {
                return true;
            }
            if (GetWindowRect(hwnd, out rect) && rect.Right > rect.Left && rect.Bottom > rect.Top)
            {
                return true;
            }
        }

        // For minimized windows, read their normal restored placement rect (or monitor workArea if restored maximized!)
        var wp = new WINDOWPLACEMENT { length = Marshal.SizeOf(typeof(WINDOWPLACEMENT)) };
        if (GetWindowPlacement(hwnd, ref wp))
        {
            if ((wp.flags & 2) != 0) // WPF_RESTORETOMAXIMIZED
            {
                IntPtr mon = MonitorFromWindow(hwnd, 2); // MONITOR_DEFAULTTONEAREST
                var mi = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
                if (mon != IntPtr.Zero && GetMonitorInfo(mon, ref mi) &&
                    mi.rcWork.Right > mi.rcWork.Left && mi.rcWork.Bottom > mi.rcWork.Top)
                {
                    rect = mi.rcWork;
                    return true;
                }
            }
            if (wp.rcNormalPosition.Right > wp.rcNormalPosition.Left &&
                wp.rcNormalPosition.Bottom > wp.rcNormalPosition.Top)
            {
                rect = wp.rcNormalPosition;
                return true;
            }
        }
        return false;
    }

    private static WindowSnapResult InspectAndCaptureWindow(long hwndVal, string outPath)
    {
        var res = new WindowSnapResult { ok = false };
        IntPtr hwnd = new IntPtr(hwndVal);
        if (!IsWindow(hwnd)) return res;

        bool iconic = IsIconic(hwnd);
        IntPtr fg = GetForegroundWindow();
        res.ok = true;
        res.isMinimized = iconic;
        res.wasActive = (fg == hwnd) || (lastActiveAppHwnd == hwndVal);

        RECT r;
        if (TryGetWindowBounds(hwnd, out r))
        {
            res.x = r.Left;
            res.y = r.Top;
            res.width = Math.Max(120, r.Right - r.Left);
            res.height = Math.Max(80, r.Bottom - r.Top);
        }

        if (!iconic && !string.IsNullOrWhiteSpace(outPath) && res.width > 16 && res.height > 16)
        {
            try
            {
                string dir = Path.GetDirectoryName(outPath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);

                int srcW = res.width;
                int srcH = res.height;
                using (var full = new Bitmap(srcW, srcH, PixelFormat.Format24bppRgb))
                {
                    bool capturedOk = false;
                    using (var g = Graphics.FromImage(full))
                    {
                        // Active foreground window: CopyFromScreen captures exact live DWM pixels
                        // (avoids black/unscaled frames that PrintWindow produces on GPU/Electron apps).
                        if (res.wasActive)
                        {
                            try
                            {
                                g.CopyFromScreen(res.x, res.y, 0, 0, new Size(srcW, srcH), CopyPixelOperation.SourceCopy);
                                capturedOk = true;
                            }
                            catch { capturedOk = false; }
                        }

                        if (!capturedOk)
                        {
                            IntPtr hdc = g.GetHdc();
                            try
                            {
                                capturedOk = PrintWindow(hwnd, hdc, PW_RENDERFULLCONTENT);
                            }
                            finally
                            {
                                g.ReleaseHdc(hdc);
                            }
                        }

                        if (!capturedOk)
                        {
                            g.CopyFromScreen(res.x, res.y, 0, 0, new Size(srcW, srcH), CopyPixelOperation.SourceCopy);
                            capturedOk = true;
                        }
                    }

                    if (capturedOk)
                    {
                        double scale = Math.Min(1.0, 960.0 / Math.Max(srcW, srcH));
                        int dw = Math.Max(160, (int)Math.Round(srcW * scale));
                        int dh = Math.Max(100, (int)Math.Round(srcH * scale));
                        using (var small = new Bitmap(dw, dh, PixelFormat.Format24bppRgb))
                        using (var gs = Graphics.FromImage(small))
                        {
                            gs.InterpolationMode = InterpolationMode.Bilinear;
                            gs.DrawImage(full, 0, 0, dw, dh);
                            small.Save(outPath, ImageFormat.Jpeg);
                            res.captured = true;
                        }
                    }
                }
            }
            catch
            {
                res.captured = false;
            }
        }

        return res;
    }

    private static List<WindowItem> CollectTaskbarWindows()
    {
        var list = new List<WindowItem>();
        IntPtr fg = GetForegroundWindow();
        if (fg != IntPtr.Zero)
        {
            uint fgPid;
            GetWindowThreadProcessId(fg, out fgPid);
            if (fgPid != 0 && (excludePid == 0 || fgPid != excludePid))
            {
                var fgClsBuf = new StringBuilder(64);
                GetClassName(fg, fgClsBuf, fgClsBuf.Capacity);
                string fgCls = fgClsBuf.ToString();
                if (fgCls.Equals("Progman", StringComparison.OrdinalIgnoreCase) ||
                    fgCls.Equals("WorkerW", StringComparison.OrdinalIgnoreCase))
                {
                    lastActiveAppHwnd = 0;
                }
                else if (!IgnoredClasses.Contains(fgCls))
                {
                    lastActiveAppHwnd = fg.ToInt64();
                }
            }
        }

        var titleBuf = new StringBuilder(256);
        var clsBuf = new StringBuilder(128);

        EnumWindows((hwnd, _) =>
        {
            if (!IsWindowVisible(hwnd)) return true;

            uint exStyle = GetWindowLong(hwnd, GWL_EXSTYLE);
            bool isAppWin = (exStyle & WS_EX_APPWINDOW) != 0;
            if (!isAppWin)
            {
                if ((exStyle & WS_EX_TOOLWINDOW) != 0) return true;
                if ((exStyle & WS_EX_NOACTIVATE) != 0) return true;
                if (GetWindow(hwnd, GW_OWNER) != IntPtr.Zero) return true;
            }

            int cloaked = 0;
            if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0)
            {
                return true;
            }

            int titleLen = GetWindowTextLength(hwnd);
            if (titleLen <= 0) return true;

            clsBuf.Clear();
            GetClassName(hwnd, clsBuf, clsBuf.Capacity);
            string cls = clsBuf.ToString();
            if (IgnoredClasses.Contains(cls)) return true;

            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            if (pid == 0 || (excludePid != 0 && pid == excludePid)) return true;

            string exePath = GetProcessPath(pid);
            string procName = string.IsNullOrEmpty(exePath) ? "" : Path.GetFileName(exePath);
            bool isUwp = false;

            if (procName.Equals("ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase))
            {
                uint realPid = ResolveUwpChildPid(hwnd, pid);
                if (realPid == 0) return true;
                pid = realPid;
                exePath = GetProcessPath(pid);
                procName = string.IsNullOrEmpty(exePath) ? "" : Path.GetFileName(exePath);
                isUwp = true;
            }

            if (!string.IsNullOrEmpty(procName) && IgnoredProcesses.Contains(procName)) return true;

            titleBuf.Clear();
            GetWindowText(hwnd, titleBuf, titleBuf.Capacity);
            string title = titleBuf.ToString().Trim();
            if (string.IsNullOrEmpty(title)) return true;

            if (title == "Program Manager" || title == "Windows 输入体验" || title == "Windows Input Experience") return true;

            string appName = !string.IsNullOrEmpty(exePath) ? GetFriendlyAppName(exePath, title) : title;
            if (isUwp && (string.IsNullOrWhiteSpace(appName) || appName.Equals(Path.GetFileNameWithoutExtension(exePath), StringComparison.OrdinalIgnoreCase)))
            {
                appName = title;
            }
            if (string.IsNullOrEmpty(procName)) procName = "pid_" + pid;

            string hiconPath = (isUwp || string.IsNullOrEmpty(exePath))
                ? TrySaveWindowHicon(hwnd, (exePath ?? "") + "|" + appName + "|" + cls)
                : "";

            long hv = hwnd.ToInt64();
            bool iconic = IsIconic(hwnd);
            bool maximized = !iconic && IsMaximizedOrFullscreenOnPrimary(hwnd);
            bool isExplorerWin = procName.Equals("explorer.exe", StringComparison.OrdinalIgnoreCase) &&
                (cls.Equals("CabinetWClass", StringComparison.OrdinalIgnoreCase) ||
                 cls.Equals("ExploreWClass", StringComparison.OrdinalIgnoreCase));
            bool isRecycleBin = isExplorerWin &&
                (title.Equals("回收站", StringComparison.OrdinalIgnoreCase) ||
                 title.Equals("Recycle Bin", StringComparison.OrdinalIgnoreCase) ||
                 title.StartsWith("回收站 -", StringComparison.OrdinalIgnoreCase) ||
                 title.StartsWith("回收站 ", StringComparison.OrdinalIgnoreCase) ||
                 title.StartsWith("Recycle Bin -", StringComparison.OrdinalIgnoreCase) ||
                 title.StartsWith("Recycle Bin ", StringComparison.OrdinalIgnoreCase));

            list.Add(new WindowItem
            {
                hwnd = hv,
                pid = pid,
                exePath = exePath,
                processName = procName.ToLowerInvariant(),
                appName = isRecycleBin ? "回收站" : appName,
                title = title,
                isActive = !iconic && (hwnd == fg || hv == lastActiveAppHwnd),
                isMinimized = iconic,
                isMaximized = maximized,
                isUwp = isUwp,
                isRecycleBin = isRecycleBin,
                hiconPath = hiconPath,
            });
            return true;
        }, IntPtr.Zero);

        return list;
    }

    private static void ActivateWindow(long hwndVal, bool toggleMinimize)
    {
        IntPtr hwnd = new IntPtr(hwndVal);
        if (!IsWindow(hwnd)) return;

        IntPtr fg = GetForegroundWindow();
        bool iconic = IsIconic(hwnd);

        if (toggleMinimize && !iconic && (hwnd == fg || hwndVal == lastActiveAppHwnd))
        {
            ShowWindowAsync(hwnd, SW_MINIMIZE);
            if (lastActiveAppHwnd == hwndVal) lastActiveAppHwnd = 0;
            return;
        }

        if (iconic)
        {
            SuppressTransitionsTemporarily(hwnd);
            ShowWindow(hwnd, SW_RESTORE);
        }
        else
        {
            ShowWindowAsync(hwnd, SW_SHOW);
        }

        uint dummyPid;
        uint fgTid = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummyPid) : 0;
        uint targetTid = GetWindowThreadProcessId(hwnd, out dummyPid);
        uint curTid = GetCurrentThreadId();

        bool attachedFg = false;
        bool attachedTarget = false;
        try
        {
            if (fgTid != 0 && fgTid != curTid) attachedFg = AttachThreadInput(curTid, fgTid, true);
            if (targetTid != 0 && targetTid != curTid && targetTid != fgTid) attachedTarget = AttachThreadInput(curTid, targetTid, true);
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            lastActiveAppHwnd = hwndVal;
        }
        finally
        {
            if (attachedTarget) AttachThreadInput(curTid, targetTid, false);
            if (attachedFg) AttachThreadInput(curTid, fgTid, false);
        }
    }

    private static void MinimizeWindow(long hwndVal)
    {
        IntPtr hwnd = new IntPtr(hwndVal);
        if (IsWindow(hwnd))
        {
            SuppressTransitionsTemporarily(hwnd);
            ShowWindow(hwnd, SW_MINIMIZE);
            if (lastActiveAppHwnd == hwndVal) lastActiveAppHwnd = 0;
        }
    }

    private static void CloseWindow(long hwndVal)
    {
        IntPtr hwnd = new IntPtr(hwndVal);
        if (IsWindow(hwnd)) PostMessage(hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
    }

    private static int Main(string[] args)
    {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;

        bool once = false;
        int parentPid = 0;

        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--once") once = true;
            else if (args[i] == "--icon-dir" && i + 1 < args.Length) iconCacheDir = args[++i];
            else if (parentPid == 0) int.TryParse(args[i], out parentPid);
        }

        if (parentPid > 0) excludePid = (uint)parentPid;
        var serializer = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };

        if (once)
        {
            var items = CollectTaskbarWindows();
            Console.WriteLine(serializer.Serialize(items));
            return 0;
        }

        Process parent = null;
        if (parentPid > 0)
        {
            try { parent = Process.GetProcessById(parentPid); } catch { return 0; }
        }

        var wake = new AutoResetEvent(false);
        var outLock = new object();
        bool forceBinCheck = true;

        new Thread(() =>
        {
            try
            {
                string line;
                while ((line = Console.ReadLine()) != null)
                {
                    var parts = line.Trim().Split('\t');
                    if (parts.Length == 0) continue;
                    string cmd = parts[0];
                    if (cmd == "exit") break;
                    if (cmd == "refresh") { forceBinCheck = true; wake.Set(); continue; }
                    if (cmd == "empty_trash")
                    {
                        ThreadPool.QueueUserWorkItem(_ =>
                        {
                            try { SHEmptyRecycleBin(IntPtr.Zero, null, 0); } catch { }
                            forceBinCheck = true;
                            wake.Set();
                        });
                        continue;
                    }

                    if (cmd == "snapwin" && parts.Length >= 3)
                    {
                        string reqId = parts[1];
                        long hv;
                        string outPath = parts.Length >= 4 ? parts[3] : "";
                        WindowSnapResult r = long.TryParse(parts[2], out hv)
                            ? InspectAndCaptureWindow(hv, outPath)
                            : new WindowSnapResult { ok = false };
                        lock (outLock)
                        {
                            Console.WriteLine("SNAPWIN\t" + reqId + "\t" + serializer.Serialize(r));
                            Console.Out.Flush();
                        }
                        continue;
                    }

                    if (parts.Length >= 2)
                    {
                        long hwndVal;
                        if (long.TryParse(parts[1], out hwndVal))
                        {
                            if (cmd == "activate") ActivateWindow(hwndVal, true);
                            else if (cmd == "focus") ActivateWindow(hwndVal, false);
                            else if (cmd == "minimize") MinimizeWindow(hwndVal);
                            else if (cmd == "close") CloseWindow(hwndVal);
                            wake.Set();
                        }
                    }
                }
            }
            catch { }
            finally
            {
                stopRequested = true;
                wake.Set();
            }
        }) { IsBackground = true }.Start();

        string lastJson = "";
        long lastBinCount = -1;
        int binCheckTick = 0;
        try
        {
            while (!stopRequested && (parent == null || !parent.HasExited))
            {
                try
                {
                    var items = CollectTaskbarWindows();
                    string json = serializer.Serialize(items);
                    if (json != lastJson)
                    {
                        lastJson = json;
                        lock (outLock)
                        {
                            Console.WriteLine("WIN\t" + json);
                            Console.Out.Flush();
                        }
                    }

                    if (forceBinCheck || lastBinCount < 0 || unchecked(Environment.TickCount - binCheckTick) >= 1500)
                    {
                        forceBinCheck = false;
                        binCheckTick = Environment.TickCount;
                        long binCount = QueryRecycleBinCount();
                        if (binCount != lastBinCount)
                        {
                            lastBinCount = binCount;
                            lock (outLock)
                            {
                                Console.WriteLine("BIN\t" + binCount);
                                Console.Out.Flush();
                            }
                        }
                    }
                }
                catch { }
                wake.WaitOne(220);
            }
        }
        finally
        {
            if (parent != null) parent.Dispose();
        }
        return 0;
    }
}
