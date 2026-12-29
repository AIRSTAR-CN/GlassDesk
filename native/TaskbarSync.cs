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
using Microsoft.Win32;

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
    private const uint SRCCOPY = 0x00CC0020;
    private const int HALFTONE = 4;
    private const int WH_MOUSE_LL = 14;
    private const int WM_MOUSEMOVE = 0x0200;
    private const int WM_LBUTTONDOWN = 0x0201;
    private const int WM_LBUTTONUP = 0x0202;
    private const uint WM_NCHITTEST = 0x0084;
    private const int HTMINBUTTON = 8;
    private const uint GA_ROOT = 2;
    private const uint SIGDN_NORMALDISPLAY = 0x00000000;
    private const uint SIGDN_PARENTRELATIVEPARSING = 0x80018001;
    private const uint SIGDN_DESKTOPABSOLUTEPARSING = 0x80028000;
    private const uint SIGDN_FILESYSPATH = 0x80058000;
    private const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
    private const uint EVENT_SYSTEM_MINIMIZESTART = 0x0016;
    private const uint EVENT_SYSTEM_MINIMIZEEND = 0x0017;
    private const uint EVENT_OBJECT_SHOW = 0x8002;
    private const uint EVENT_OBJECT_HIDE = 0x8003;
    private const uint WINEVENT_OUTOFCONTEXT = 0x0000;
    private const uint WINEVENT_SKIPOWNPROCESS = 0x0002;
    private const int OBJID_WINDOW = 0;
    private const uint WM_QUIT = 0x0012;

    private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);
    private delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);
    private delegate void WinEventDelegate(
        IntPtr hWinEventHook, uint eventType, IntPtr hwnd,
        int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);

    [StructLayout(LayoutKind.Sequential)]
    private struct MSLLHOOKSTRUCT
    {
        public POINT pt;
        public uint mouseData;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public POINT pt;
    }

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

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SHGetNameFromIDList(IntPtr pidl, uint sigdnName, out IntPtr ppszName);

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
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hWnd);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
    [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr hdc, int mode);
    [DllImport("gdi32.dll")] static extern bool SetBrushOrgEx(IntPtr hdc, int x, int y, IntPtr lppt);
    [DllImport("gdi32.dll")] static extern bool BitBlt(
        IntPtr hdcDest, int xDest, int yDest, int wDest, int hDest,
        IntPtr hdcSrc, int xSrc, int ySrc, uint rop);
    [DllImport("gdi32.dll")] static extern bool StretchBlt(
        IntPtr hdcDest, int xDest, int yDest, int wDest, int hDest,
        IntPtr hdcSrc, int xSrc, int ySrc, int wSrc, int hSrc, uint rop);
    [DllImport("user32.dll")]
    static extern IntPtr SetWinEventHook(
        uint eventMin, uint eventMax, IntPtr hmodWinEventProc,
        WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hWinEventHook);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);
    [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG lpMsg);
    [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG lpMsg);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc lpfn, IntPtr hMod, uint dwThreadId);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool UnhookWindowsHookEx(IntPtr hhk);
    [DllImport("user32.dll")]
    static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr GetModuleHandle(string lpModuleName);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT pt);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);

    private static readonly HashSet<long> ManagedTransitionHwnds = new HashSet<long>();

    private static void EnsureTransitionSuppressed(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return;
        long hv = hwnd.ToInt64();
        lock (minimizeStateLock)
        {
            if (ManagedTransitionHwnds.Contains(hv)) return;
        }
        try
        {
            int disable = 1;
            if (DwmSetWindowAttribute(hwnd, DWMWA_TRANSITIONS_FORCEDISABLED, ref disable, 4) == 0)
            {
                lock (minimizeStateLock)
                {
                    ManagedTransitionHwnds.Add(hv);
                }
            }
        }
        catch { }
    }

    private static void RestoreAllManagedTransitions()
    {
        List<long> hwnds;
        lock (minimizeStateLock)
        {
            hwnds = new List<long>(ManagedTransitionHwnds);
            ManagedTransitionHwnds.Clear();
        }
        int enable = 0;
        foreach (long hv in hwnds)
        {
            try
            {
                IntPtr h = new IntPtr(hv);
                if (IsWindow(h))
                {
                    DwmSetWindowAttribute(h, DWMWA_TRANSITIONS_FORCEDISABLED, ref enable, 4);
                }
            }
            catch { }
        }
    }

    private static void PruneClosedManagedTransitions()
    {
        List<long> stale = null;
        lock (minimizeStateLock)
        {
            if (ManagedTransitionHwnds.Count <= 32) return;
            foreach (long hv in ManagedTransitionHwnds)
            {
                if (!IsWindow(new IntPtr(hv)))
                {
                    if (stale == null) stale = new List<long>();
                    stale.Add(hv);
                }
            }
            if (stale != null)
            {
                foreach (long hv in stale) ManagedTransitionHwnds.Remove(hv);
            }
        }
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
    private static readonly object minimizeStateLock = new object();
    private static readonly Dictionary<long, RECT> KnownWindowBounds = new Dictionary<long, RECT>();
    private static readonly Dictionary<long, bool> KnownWindowWasVisible = new Dictionary<long, bool>();
    private static readonly Dictionary<long, int> SelfMinimizedTicks = new Dictionary<long, int>();
    private static readonly Dictionary<long, int> LastEmittedMinimizeTicks = new Dictionary<long, int>();
    private static volatile bool stopRequested = false;
    private static string iconCacheDir = "";
    private static uint excludePid = 0;
    private static long lastActiveAppHwnd = 0;
    private static WinEventDelegate keptMinEventDelegate = null;
    private static WinEventDelegate keptFgEventDelegate = null;
    private static WinEventDelegate keptObjEventDelegate = null;
    private static LowLevelMouseProc keptMouseHookDelegate = null;
    private static readonly AutoResetEvent tsWake = new AutoResetEvent(false);
    private static readonly AutoResetEvent tsPreSnapTrigger = new AutoResetEvent(false);
    private static readonly ManualResetEvent tsPreSnapDone = new ManualResetEvent(true);
    private static readonly AutoResetEvent tsHoverProbeTrigger = new AutoResetEvent(false);
    private static readonly ManualResetEvent tsActiveEvent = new ManualResetEvent(true);
    private static readonly object tsOutLock = new object();
    private static volatile bool tsForceBinCheck = true;
    private static volatile bool tsActiveFlag = true;
    private static volatile bool tsEmbeddedStarted = false;
    private static uint tsHookThreadId = 0;
    private static Action<string> tsEmitLine = null;
    private static JavaScriptSerializer tsSerializer = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };

    internal static string DumpTaskbarPinsJson()
    {
        var s = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };
        return s.Serialize(ReadWindowsTaskbarPins());
    }

    internal static string DumpOnceJson()
    {
        var s = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };
        return s.Serialize(CollectTaskbarWindows(false));
    }

    private static void EmitTsLine(string line)
    {
        var fn = tsEmitLine;
        if (fn != null) { fn(line); return; }
        lock (tsOutLock)
        {
            Console.WriteLine(line);
            Console.Out.Flush();
        }
    }

    internal static void HandleCommand(string line)
    {
        if (string.IsNullOrWhiteSpace(line)) return;
        var parts = line.Trim().Split('\t');
        if (parts.Length == 0) return;
        string cmd = parts[0];
        if (cmd == "start")
        {
            tsActiveFlag = true;
            tsForceBinCheck = true;
            tsActiveEvent.Set();
            tsWake.Set();
            return;
        }
        if (cmd == "stop")
        {
            tsActiveFlag = false;
            tsActiveEvent.Reset();
            tsWake.Set();
            RestoreAllManagedTransitions();
            return;
        }
        if (cmd == "refresh") { tsForceBinCheck = true; tsWake.Set(); return; }
        if (cmd == "empty_trash")
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try { SHEmptyRecycleBin(IntPtr.Zero, null, 0); } catch { }
                tsForceBinCheck = true;
                tsWake.Set();
            });
            return;
        }
        if (cmd == "snapwin" && parts.Length >= 3)
        {
            string reqId = parts[1];
            long hv;
            string outPath = parts.Length >= 4 ? parts[3] : "";
            WindowSnapResult r = long.TryParse(parts[2], out hv)
                ? InspectAndCaptureWindow(hv, outPath)
                : new WindowSnapResult { ok = false };
            EmitTsLine("SNAPWIN\t" + reqId + "\t" + tsSerializer.Serialize(r));
            return;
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
                tsWake.Set();
            }
        }
    }

    internal static void StartEmbedded(int parentPid, string iconDir, Action<string> emit)
    {
        if (tsEmbeddedStarted) return;
        tsEmbeddedStarted = true;
        stopRequested = false;
        tsActiveFlag = false;
        tsActiveEvent.Reset();
        if (parentPid > 0) excludePid = (uint)parentPid;
        if (!string.IsNullOrEmpty(iconDir)) iconCacheDir = iconDir;
        tsEmitLine = emit;
        new Thread(() => RunDaemonLoop(null)) { IsBackground = true }.Start();
    }

    internal static void ShutdownEmbedded()
    {
        stopRequested = true;
        tsActiveFlag = false;
        tsActiveEvent.Set();
        tsWake.Set();
        tsPreSnapTrigger.Set();
        tsPreSnapDone.Set();
        tsHoverProbeTrigger.Set();
        if (tsHookThreadId != 0)
        {
            try { PostThreadMessage(tsHookThreadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero); } catch { }
        }
        RestoreAllManagedTransitions();
    }
    private static int pendingClickX = 0;
    private static int pendingClickY = 0;
    private static long preSnapBusyHwnd = 0;
    private static int pendingHoverX = 0;
    private static int pendingHoverY = 0;
    private static int lastHoverSignalTick = 0;
    private static long hoveredMinBtnHwnd = 0;
    private static int hoveredMinBtnX = 0;
    private static int hoveredMinBtnY = 0;
    private static int hoveredMinBtnTick = 0;
    private static long interceptedMinHwnd = 0;
    private static int interceptDownX = 0;
    private static int interceptDownY = 0;

    private sealed class TaskbarPinItem
    {
        public string name;
        public string path;
        public string aumid;
        public bool isUwp;
    }

    private static string GetPidlName(IntPtr pidl, uint sigdn)
    {
        try
        {
            IntPtr p;
            if (SHGetNameFromIDList(pidl, sigdn, out p) == 0 && p != IntPtr.Zero)
            {
                string s = Marshal.PtrToStringUni(p);
                Marshal.FreeCoTaskMem(p);
                return s ?? "";
            }
        }
        catch { }
        return "";
    }

    private static List<TaskbarPinItem> ReadWindowsTaskbarPins()
    {
        var list = new List<TaskbarPinItem>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        string pinnedRoot = Path.Combine(appData, @"Microsoft\Internet Explorer\Quick Launch\User Pinned");
        string taskBarDir = Path.Combine(pinnedRoot, "TaskBar");
        string implicitDir = Path.Combine(pinnedRoot, "ImplicitAppShortcuts");

        // Index all .lnk files under TaskBar + ImplicitAppShortcuts (case-insensitive filename -> full path)
        var lnkIndex = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        try
        {
            if (Directory.Exists(taskBarDir))
            {
                foreach (string f in Directory.GetFiles(taskBarDir, "*.lnk", SearchOption.TopDirectoryOnly))
                {
                    string fn = Path.GetFileName(f);
                    if (!string.IsNullOrEmpty(fn) && !lnkIndex.ContainsKey(fn)) lnkIndex[fn] = f;
                }
            }
            if (Directory.Exists(implicitDir))
            {
                foreach (string f in Directory.GetFiles(implicitDir, "*.lnk", SearchOption.AllDirectories))
                {
                    string fn = Path.GetFileName(f);
                    if (!string.IsNullOrEmpty(fn) && !lnkIndex.ContainsKey(fn)) lnkIndex[fn] = f;
                }
            }
        }
        catch { }

        // Read-only parse of HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\Taskband\Favorites
        // Captures ALL pinned apps in exact Windows 11 taskbar order (classic .lnk, ImplicitAppShortcuts, and Store/MSIX/UWP!)
        try
        {
            byte[] fav = Registry.GetValue(
                @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\Taskband",
                "Favorites",
                null) as byte[];
            if (fav != null && fav.Length > 5)
            {
                GCHandle h = GCHandle.Alloc(fav, GCHandleType.Pinned);
                try
                {
                    IntPtr basePtr = h.AddrOfPinnedObject();
                    int pos = 0;
                    while (pos < fav.Length)
                    {
                        byte tag = fav[pos++];
                        if (tag == 0xFF) break;
                        if (pos + 4 > fav.Length) break;
                        int len = BitConverter.ToInt32(fav, pos);
                        pos += 4;
                        if (len <= 0 || pos + len > fav.Length) break;

                        IntPtr pidl = IntPtr.Add(basePtr, pos);
                        pos += len;

                        string disp = GetPidlName(pidl, SIGDN_NORMALDISPLAY).Trim();
                        string fsPath = GetPidlName(pidl, SIGDN_FILESYSPATH).Trim();
                        string relParse = GetPidlName(pidl, SIGDN_PARENTRELATIVEPARSING).Trim();
                        string absParse = GetPidlName(pidl, SIGDN_DESKTOPABSOLUTEPARSING).Trim();

                        string resolvedPath = "";
                        string aumid = "";
                        bool isUwp = false;

                        if (!string.IsNullOrEmpty(fsPath) && File.Exists(fsPath))
                        {
                            resolvedPath = fsPath;
                        }
                        else if (!string.IsNullOrEmpty(relParse) && relParse.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase))
                        {
                            string found;
                            if (lnkIndex.TryGetValue(relParse, out found) && File.Exists(found))
                            {
                                resolvedPath = found;
                            }
                        }
                        else if (!string.IsNullOrEmpty(relParse) && relParse.IndexOf('!') > 0)
                        {
                            aumid = relParse;
                            resolvedPath = "shell:AppsFolder\\" + aumid;
                            isUwp = true;
                        }
                        else if (!string.IsNullOrEmpty(absParse) && absParse.IndexOf('!') > 0)
                        {
                            int bang = absParse.LastIndexOf('\\');
                            aumid = bang >= 0 ? absParse.Substring(bang + 1) : absParse;
                            resolvedPath = "shell:AppsFolder\\" + aumid;
                            isUwp = true;
                        }

                        if (string.IsNullOrEmpty(resolvedPath)) continue;
                        if (!seen.Add(resolvedPath)) continue;

                        string finalName = !string.IsNullOrEmpty(disp)
                            ? disp
                            : (isUwp ? aumid : Path.GetFileNameWithoutExtension(resolvedPath));

                        list.Add(new TaskbarPinItem
                        {
                            name = finalName,
                            path = resolvedPath,
                            aumid = aumid,
                            isUwp = isUwp,
                        });
                    }
                }
                finally
                {
                    h.Free();
                }
            }
        }
        catch { }

        // Fallback: include any remaining TaskBar .lnk files if Favorites registry value was unavailable
        if (list.Count == 0 && Directory.Exists(taskBarDir))
        {
            try
            {
                foreach (string f in Directory.GetFiles(taskBarDir, "*.lnk", SearchOption.TopDirectoryOnly))
                {
                    if (!seen.Add(f)) continue;
                    list.Add(new TaskbarPinItem
                    {
                        name = Path.GetFileNameWithoutExtension(f),
                        path = f,
                        aumid = "",
                        isUwp = false,
                    });
                }
            }
            catch { }
        }

        return list;
    }

    private static void MarkSelfMinimized(long hwndVal)
    {
        lock (minimizeStateLock)
        {
            SelfMinimizedTicks[hwndVal] = Environment.TickCount;
            KnownWindowWasVisible[hwndVal] = false;
        }
    }

    private static int GetSelfMinimizedTick(long hwndVal)
    {
        lock (minimizeStateLock)
        {
            int t;
            return SelfMinimizedTicks.TryGetValue(hwndVal, out t) ? t : 0;
        }
    }

    private static void ClearMinimizeSuppression(long hwndVal)
    {
        lock (minimizeStateLock)
        {
            SelfMinimizedTicks.Remove(hwndVal);
            LastEmittedMinimizeTicks.Remove(hwndVal);
        }
    }

    private static void UpdateLastActiveFromForeground(IntPtr fg)
    {
        if (fg == IntPtr.Zero || !IsWindow(fg)) return;
        try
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
        catch { }
    }

    private static bool TryConsumeExternalMinimize(IntPtr hwnd, out RECT rect)
    {
        rect = new RECT();
        if (hwnd == IntPtr.Zero) return false;
        long hv = hwnd.ToInt64();
        int now = Environment.TickCount;
        bool hadKnownBounds = false;

        lock (minimizeStateLock)
        {
            int selfTick;
            if (SelfMinimizedTicks.TryGetValue(hv, out selfTick) && unchecked(now - selfTick) < 2500)
            {
                // Crucial: clear KnownWindowWasVisible so the 220ms fallback poll never
                // replays a phantom second MINIMIZED event after the suppression window expires!
                KnownWindowWasVisible[hv] = false;
                return false;
            }
            int prevEmit;
            if (LastEmittedMinimizeTicks.TryGetValue(hv, out prevEmit) && unchecked(now - prevEmit) < 2000)
            {
                KnownWindowWasVisible[hv] = false;
                return false;
            }
            hadKnownBounds = KnownWindowBounds.TryGetValue(hv, out rect);
            if (!hadKnownBounds)
            {
                KnownWindowWasVisible[hv] = false;
                return false;
            }
            LastEmittedMinimizeTicks[hv] = now;
            KnownWindowWasVisible[hv] = false;
        }

        if (rect.Right <= rect.Left || rect.Bottom <= rect.Top)
        {
            if (!TryGetWindowBounds(hwnd, out rect)) return false;
        }
        return rect.Right > rect.Left && rect.Bottom > rect.Top;
    }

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

    internal static long DesktopWidget;

    private static bool IsMaximizedOrFullscreenOnDesktop(IntPtr hwnd)
    {
        try
        {
            IntPtr mon = MonitorFromWindow(hwnd, 2); // MONITOR_DEFAULTTONEAREST
            if (mon == IntPtr.Zero) return false;
            var mi = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
            if (!GetMonitorInfo(mon, ref mi)) return false;
            // Track the actual desktop HWND even after a DPI change or hot unplug.
            IntPtr widget = new IntPtr(Interlocked.Read(ref DesktopWidget));
            IntPtr desktopMonitor = widget == IntPtr.Zero ? IntPtr.Zero : MonitorFromWindow(widget, 2);
            if (desktopMonitor != IntPtr.Zero ? mon != desktopMonitor : (mi.dwFlags & 1) == 0) return false;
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
        public string snapDataUrl;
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

    private static readonly ImageCodecInfo JpegCodec = FindJpegCodec();
    private static readonly EncoderParameters JpegHighQualityParams = BuildJpegParams(86L);

    private static ImageCodecInfo FindJpegCodec()
    {
        try
        {
            foreach (var c in ImageCodecInfo.GetImageEncoders())
            {
                if (string.Equals(c.MimeType, "image/jpeg", StringComparison.OrdinalIgnoreCase)) return c;
            }
        }
        catch { }
        return null;
    }

    private static EncoderParameters BuildJpegParams(long quality)
    {
        try
        {
            var ep = new EncoderParameters(1);
            ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
            return ep;
        }
        catch { return null; }
    }

    private static string CaptureRectToDataUrl(RECT r, string optionalDiskPath)
    {
        int srcW = r.Right - r.Left;
        int srcH = r.Bottom - r.Top;
        if (srcW <= 16 || srcH <= 16) return null;

        try
        {
            double scale = Math.Min(1.0, 1920.0 / Math.Max(srcW, srcH));
            int dw = Math.Max(160, (int)Math.Round(srcW * scale));
            int dh = Math.Max(100, (int)Math.Round(srcH * scale));
            bool nativeCopy = (dw == srcW && dh == srcH);

            IntPtr screenDc = GetDC(IntPtr.Zero);
            if (screenDc == IntPtr.Zero) return null;
            try
            {
                using (var snap = new Bitmap(dw, dh, PixelFormat.Format24bppRgb))
                {
                    bool bltOk = false;
                    using (var g = Graphics.FromImage(snap))
                    {
                        IntPtr dstDc = g.GetHdc();
                        try
                        {
                            if (nativeCopy)
                            {
                                bltOk = BitBlt(dstDc, 0, 0, dw, dh, screenDc, r.Left, r.Top, SRCCOPY);
                            }
                            else
                            {
                                SetStretchBltMode(dstDc, HALFTONE);
                                SetBrushOrgEx(dstDc, 0, 0, IntPtr.Zero);
                                bltOk = StretchBlt(dstDc, 0, 0, dw, dh, screenDc, r.Left, r.Top, srcW, srcH, SRCCOPY);
                            }
                        }
                        finally
                        {
                            g.ReleaseHdc(dstDc);
                        }
                    }

                    if (!bltOk) return null;

                    if (string.IsNullOrEmpty(optionalDiskPath) || optionalDiskPath.Equals("mem", StringComparison.OrdinalIgnoreCase))
                    {
                        using (var ms = new MemoryStream(98304))
                        {
                            if (JpegCodec != null && JpegHighQualityParams != null)
                                snap.Save(ms, JpegCodec, JpegHighQualityParams);
                            else
                                snap.Save(ms, ImageFormat.Jpeg);
                            return "data:image/jpeg;base64," + Convert.ToBase64String(ms.ToArray());
                        }
                    }
                    else
                    {
                        string dir = Path.GetDirectoryName(optionalDiskPath);
                        if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
                        if (JpegCodec != null && JpegHighQualityParams != null)
                            snap.Save(optionalDiskPath, JpegCodec, JpegHighQualityParams);
                        else
                            snap.Save(optionalDiskPath, ImageFormat.Jpeg);
                        return "";
                    }
                }
            }
            finally
            {
                ReleaseDC(IntPtr.Zero, screenDc);
            }
        }
        catch
        {
            return null;
        }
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

        // Crisp in-memory capture: 1:1 native BitBlt up to 1920px, or HALFTONE filtered downscale
        // on 2K/4K windows, encoded as Q=86 JPEG in memory (~15-28ms, zero disk I/O, zero pixelation on restore!).
        if (res.wasActive && !iconic && !string.IsNullOrWhiteSpace(outPath) && res.width > 16 && res.height > 16)
        {
            string dataUrl = CaptureRectToDataUrl(r, outPath);
            if (dataUrl != null)
            {
                res.captured = true;
                if (dataUrl.Length > 0) res.snapDataUrl = dataUrl;
            }
        }

        return res;
    }

    private static List<WindowItem> CollectTaskbarWindows(bool suppressTransitions)
    {
        var list = new List<WindowItem>();
        IntPtr fg = GetForegroundWindow();
        UpdateLastActiveFromForeground(fg);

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
            bool maximized = !iconic && IsMaximizedOrFullscreenOnDesktop(hwnd);
            if (suppressTransitions) EnsureTransitionSuppressed(hwnd);
            if (!iconic)
            {
                RECT curRect;
                bool gotRect =
                    (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out curRect, Marshal.SizeOf(typeof(RECT))) == 0 &&
                     curRect.Right > curRect.Left && curRect.Bottom > curRect.Top) ||
                    (GetWindowRect(hwnd, out curRect) && curRect.Right > curRect.Left && curRect.Bottom > curRect.Top);
                if (gotRect && !IsIconic(hwnd))
                {
                    int nowTick = Environment.TickCount;
                    lock (minimizeStateLock)
                    {
                        // Guard against hook/main-thread race: never overwrite KnownWindowWasVisible
                        // back to true while a minimize for this hwnd just occurred!
                        int selfTick;
                        bool recentlySelfMin = SelfMinimizedTicks.TryGetValue(hv, out selfTick) && unchecked(nowTick - selfTick) < 1200;
                        int emitTick;
                        bool recentlyEmitMin = LastEmittedMinimizeTicks.TryGetValue(hv, out emitTick) && unchecked(nowTick - emitTick) < 1200;
                        if (!IsIconic(hwnd) && !recentlySelfMin && !recentlyEmitMin)
                        {
                            KnownWindowBounds[hv] = curRect;
                            KnownWindowWasVisible[hv] = true;
                        }
                    }
                }
            }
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
            MarkSelfMinimized(hwndVal);
            EnsureTransitionSuppressed(hwnd);
            ShowWindow(hwnd, SW_MINIMIZE);
            if (lastActiveAppHwnd == hwndVal) lastActiveAppHwnd = 0;
            return;
        }

        if (iconic)
        {
            EnsureTransitionSuppressed(hwnd);
            ClearMinimizeSuppression(hwndVal);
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
            MarkSelfMinimized(hwndVal);
            EnsureTransitionSuppressed(hwnd);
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
        bool dumpTaskbarPins = false;
        int parentPid = 0;

        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--once") once = true;
            else if (args[i] == "--taskbar-pins") dumpTaskbarPins = true;
            else if (args[i] == "--icon-dir" && i + 1 < args.Length) iconCacheDir = args[++i];
            else if (parentPid == 0) int.TryParse(args[i], out parentPid);
        }

        if (parentPid > 0) excludePid = (uint)parentPid;
        var serializer = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };

        if (dumpTaskbarPins)
        {
            var pins = ReadWindowsTaskbarPins();
            Console.WriteLine(serializer.Serialize(pins));
            return 0;
        }

        if (once)
        {
            var items = CollectTaskbarWindows(false);
            Console.WriteLine(serializer.Serialize(items));
            return 0;
        }

        Process parent = null;
        if (parentPid > 0)
        {
            try { parent = Process.GetProcessById(parentPid); } catch { return 0; }
        }

        tsActiveFlag = true;
        tsActiveEvent.Set();
        new Thread(() =>
        {
            try
            {
                string line;
                while ((line = Console.ReadLine()) != null)
                {
                    if (line.Trim() == "exit") break;
                    HandleCommand(line);
                }
            }
            catch { }
            finally
            {
                stopRequested = true;
                tsActiveEvent.Set();
                tsWake.Set();
            }
        }) { IsBackground = true }.Start();

        return RunDaemonLoop(parent);
    }

    private static int RunDaemonLoop(Process parent)
    {
        var wake = tsWake;
        var preSnapTrigger = tsPreSnapTrigger;
        var preSnapDone = tsPreSnapDone;
        var hoverProbeTrigger = tsHoverProbeTrigger;
        var serializer = tsSerializer;

        // Lightweight background hover probe: ONLY when cursor enters a window's top-right
        // caption strip, checks WM_NCHITTEST == HTMINBUTTON (8) so standard minimize button clicks
        // can play the zero-flash Dock-identical orb animation BEFORE ShowWindow(SW_MINIMIZE) hides the window!
        var hoverProbeThread = new Thread(() =>
        {
            while (!stopRequested)
            {
                hoverProbeTrigger.WaitOne();
                if (stopRequested) break;
                if (!tsActiveFlag) continue;
                try
                {
                    var pt = new POINT
                    {
                        X = Thread.VolatileRead(ref pendingHoverX),
                        Y = Thread.VolatileRead(ref pendingHoverY),
                    };
                    IntPtr hAt = WindowFromPoint(pt);
                    IntPtr root = hAt != IntPtr.Zero ? GetAncestor(hAt, GA_ROOT) : IntPtr.Zero;
                    if (root == IntPtr.Zero || !IsWindow(root) || IsIconic(root))
                    {
                        Interlocked.Exchange(ref hoveredMinBtnHwnd, 0);
                        continue;
                    }
                    uint pid;
                    GetWindowThreadProcessId(root, out pid);
                    if (pid == 0 || (excludePid != 0 && pid == excludePid))
                    {
                        Interlocked.Exchange(ref hoveredMinBtnHwnd, 0);
                        continue;
                    }
                    RECT r;
                    if (!TryGetWindowBounds(root, out r))
                    {
                        Interlocked.Exchange(ref hoveredMinBtnHwnd, 0);
                        continue;
                    }
                    bool inZone =
                        pt.X >= r.Left &&
                        pt.X >= r.Right - 280 &&
                        pt.X <= r.Right + 10 &&
                        pt.Y >= r.Top - 8 &&
                        pt.Y <= r.Top + 80;
                    if (!inZone)
                    {
                        Interlocked.Exchange(ref hoveredMinBtnHwnd, 0);
                        continue;
                    }
                    IntPtr lp = new IntPtr(((pt.Y & 0xFFFF) << 16) | (pt.X & 0xFFFF));
                    IntPtr hitRes;
                    if (SendMessageTimeout(root, WM_NCHITTEST, IntPtr.Zero, lp, SMTO_ABORTIFHUNG, 20, out hitRes) != IntPtr.Zero &&
                        hitRes.ToInt32() == HTMINBUTTON)
                    {
                        Thread.VolatileWrite(ref hoveredMinBtnX, pt.X);
                        Thread.VolatileWrite(ref hoveredMinBtnY, pt.Y);
                        Thread.VolatileWrite(ref hoveredMinBtnTick, Environment.TickCount);
                        Interlocked.Exchange(ref hoveredMinBtnHwnd, root.ToInt64());
                    }
                    else
                    {
                        Interlocked.Exchange(ref hoveredMinBtnHwnd, 0);
                    }
                }
                catch
                {
                    Interlocked.Exchange(ref hoveredMinBtnHwnd, 0);
                }
            }
        }) { IsBackground = true };
        hoverProbeThread.Start();

        // Background pre-capture worker: when the user presses left mouse down in a window's
        // top-right titlebar button zone (— / □ / ×), captures the live 1:1 window pixels BEFORE
        // WM_LBUTTONUP minimizes it (~70-120ms head start so fxWindow pre-decodes it in advance!).
        var preSnapThread = new Thread(() =>
        {
            while (!stopRequested)
            {
                preSnapTrigger.WaitOne();
                if (stopRequested) break;
                if (!tsActiveFlag) continue;
                try
                {
                    var clickPt = new POINT
                    {
                        X = Thread.VolatileRead(ref pendingClickX),
                        Y = Thread.VolatileRead(ref pendingClickY),
                    };
                    IntPtr hAt = WindowFromPoint(clickPt);
                    IntPtr root = hAt != IntPtr.Zero ? GetAncestor(hAt, GA_ROOT) : IntPtr.Zero;
                    if (root == IntPtr.Zero || !IsWindow(root) || IsIconic(root)) continue;

                    uint pid;
                    GetWindowThreadProcessId(root, out pid);
                    if (pid == 0 || (excludePid != 0 && pid == excludePid)) continue;

                    var clsBuf = new StringBuilder(64);
                    GetClassName(root, clsBuf, clsBuf.Capacity);
                    if (IgnoredClasses.Contains(clsBuf.ToString())) continue;

                    RECT r;
                    if (!TryGetWindowBounds(root, out r)) continue;
                    int rw = r.Right - r.Left;
                    int rh = r.Bottom - r.Top;
                    if (rw < 160 || rh < 80) continue;

                    bool inCaptionBtnZone =
                        clickPt.X >= r.Left &&
                        clickPt.X >= r.Right - 280 &&
                        clickPt.X <= r.Right + 10 &&
                        clickPt.Y >= r.Top - 8 &&
                        clickPt.Y <= r.Top + 80;
                    if (!inCaptionBtnZone) continue;

                    long hv = root.ToInt64();
                    Interlocked.Exchange(ref preSnapBusyHwnd, hv);
                    preSnapDone.Reset();
                    try
                    {
                        string dataUrl = CaptureRectToDataUrl(r, "mem");
                        if (!string.IsNullOrEmpty(dataUrl))
                        {
                            var snapObj = new
                            {
                                hwnd = hv,
                                x = r.Left,
                                y = r.Top,
                                width = rw,
                                height = rh,
                                snapDataUrl = dataUrl,
                            };
                            EmitTsLine("PRESNAP\t" + serializer.Serialize(snapObj));
                        }
                    }
                    finally
                    {
                        preSnapDone.Set();
                        Interlocked.Exchange(ref preSnapBusyHwnd, 0);
                    }
                }
                catch { }
            }
        }) { IsBackground = true };
        preSnapThread.Start();

        Action<IntPtr> emitExternalMinimize = (targetHwnd) =>
        {
            if (!tsActiveFlag) return;
            RECT r;
            if (!TryConsumeExternalMinimize(targetHwnd, out r)) return;
            if (Interlocked.Read(ref preSnapBusyHwnd) == targetHwnd.ToInt64())
            {
                preSnapDone.WaitOne(45);
            }
            var evtObj = new
            {
                hwnd = targetHwnd.ToInt64(),
                x = r.Left,
                y = r.Top,
                width = Math.Max(120, r.Right - r.Left),
                height = Math.Max(80, r.Bottom - r.Top),
            };
            EmitTsLine("MINIMIZED\t" + serializer.Serialize(evtObj));
            wake.Set();
        };

        // Dedicated out-of-context WinEvent + non-blocking WH_MOUSE_LL thread (<5ms response)
        var hookThread = new Thread(() =>
        {
            tsHookThreadId = GetCurrentThreadId();
            keptMinEventDelegate = (hHook, evtType, hwnd, idObject, idChild, dwThread, dwTime) =>
            {
                if (idObject != OBJID_WINDOW || idChild != 0 || hwnd == IntPtr.Zero) return;
                if (evtType == EVENT_SYSTEM_MINIMIZESTART)
                {
                    emitExternalMinimize(hwnd);
                }
                else if (evtType == EVENT_SYSTEM_MINIMIZEEND)
                {
                    ClearMinimizeSuppression(hwnd.ToInt64());
                    wake.Set();
                }
            };
            keptFgEventDelegate = (hHook, evtType, hwnd, idObject, idChild, dwThread, dwTime) =>
            {
                if (evtType == EVENT_SYSTEM_FOREGROUND && idObject == OBJID_WINDOW && idChild == 0 && hwnd != IntPtr.Zero)
                {
                    UpdateLastActiveFromForeground(hwnd);
                    wake.Set();
                }
            };
            int lastObjWakeTick = 0;
            keptObjEventDelegate = (hHook, evtType, hwnd, idObject, idChild, dwThread, dwTime) =>
            {
                if (!tsActiveFlag || idObject != OBJID_WINDOW || idChild != 0 || hwnd == IntPtr.Zero) return;
                int nowTick = Environment.TickCount;
                if (unchecked(nowTick - lastObjWakeTick) >= 65)
                {
                    lastObjWakeTick = nowTick;
                    wake.Set();
                }
            };
            IntPtr hMouseHook = IntPtr.Zero;
            keptMouseHookDelegate = (nCode, wParam, lParam) =>
            {
                if (nCode >= 0 && tsActiveFlag)
                {
                    int msgId = wParam.ToInt32();
                    if (msgId == WM_MOUSEMOVE)
                    {
                        int nowTick = Environment.TickCount;
                        if (unchecked(nowTick - lastHoverSignalTick) >= 40)
                        {
                            try
                            {
                                var ms = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
                                lastHoverSignalTick = nowTick;
                                Interlocked.Exchange(ref pendingHoverX, ms.pt.X);
                                Interlocked.Exchange(ref pendingHoverY, ms.pt.Y);
                                hoverProbeTrigger.Set();
                            }
                            catch { }
                        }
                    }
                    else if (msgId == WM_LBUTTONDOWN)
                    {
                        try
                        {
                            var ms = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
                            Interlocked.Exchange(ref pendingClickX, ms.pt.X);
                            Interlocked.Exchange(ref pendingClickY, ms.pt.Y);
                            preSnapTrigger.Set();

                            long hovHwnd = Interlocked.Read(ref hoveredMinBtnHwnd);
                            if (hovHwnd != 0 &&
                                unchecked(Environment.TickCount - Thread.VolatileRead(ref hoveredMinBtnTick)) <= 220 &&
                                Math.Abs(ms.pt.X - Thread.VolatileRead(ref hoveredMinBtnX)) <= 16 &&
                                Math.Abs(ms.pt.Y - Thread.VolatileRead(ref hoveredMinBtnY)) <= 16)
                            {
                                Interlocked.Exchange(ref interceptDownX, ms.pt.X);
                                Interlocked.Exchange(ref interceptDownY, ms.pt.Y);
                                Interlocked.Exchange(ref interceptedMinHwnd, hovHwnd);
                                return new IntPtr(1);
                            }
                        }
                        catch { }
                    }
                    else if (msgId == WM_LBUTTONUP)
                    {
                        long targetHv = Interlocked.Exchange(ref interceptedMinHwnd, 0);
                        if (targetHv != 0)
                        {
                            try
                            {
                                var ms = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
                                int dx = Math.Abs(ms.pt.X - Thread.VolatileRead(ref interceptDownX));
                                int dy = Math.Abs(ms.pt.Y - Thread.VolatileRead(ref interceptDownY));
                                if (dx <= 36 && dy <= 36)
                                {
                                    long capturedHv = targetHv;
                                    ThreadPool.QueueUserWorkItem(_ =>
                                    {
                                        try
                                        {
                                            IntPtr th = new IntPtr(capturedHv);
                                            if (!IsWindow(th) || IsIconic(th)) return;
                                            if (Interlocked.Read(ref preSnapBusyHwnd) == capturedHv)
                                            {
                                                preSnapDone.WaitOne(45);
                                            }
                                            RECT rr;
                                            if (!TryGetWindowBounds(th, out rr)) return;
                                            var reqObj = new
                                            {
                                                hwnd = capturedHv,
                                                x = rr.Left,
                                                y = rr.Top,
                                                width = Math.Max(120, rr.Right - rr.Left),
                                                height = Math.Max(80, rr.Bottom - rr.Top),
                                            };
                                            int prevSelfMinTick = GetSelfMinimizedTick(capturedHv);
                                            EmitTsLine("MINIMIZE_REQ\t" + serializer.Serialize(reqObj));
                                            Thread.Sleep(420);
                                            if (GetSelfMinimizedTick(capturedHv) == prevSelfMinTick && IsWindow(th) && !IsIconic(th))
                                            {
                                                MinimizeWindow(capturedHv);
                                            }
                                        }
                                        catch { }
                                    });
                                }
                            }
                            catch { }
                            return new IntPtr(1);
                        }
                    }
                }
                return CallNextHookEx(hMouseHook, nCode, wParam, lParam);
            };
            IntPtr hMinHook = SetWinEventHook(
                EVENT_SYSTEM_MINIMIZESTART,
                EVENT_SYSTEM_MINIMIZEEND,
                IntPtr.Zero,
                keptMinEventDelegate,
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
            IntPtr hFgHook = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                IntPtr.Zero,
                keptFgEventDelegate,
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
            IntPtr hObjHook = SetWinEventHook(
                EVENT_OBJECT_SHOW,
                EVENT_OBJECT_HIDE,
                IntPtr.Zero,
                keptObjEventDelegate,
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
            hMouseHook = SetWindowsHookEx(WH_MOUSE_LL, keptMouseHookDelegate, GetModuleHandle(null), 0);
            try
            {
                MSG msg;
                while (!stopRequested && GetMessage(out msg, IntPtr.Zero, 0, 0) > 0)
                {
                    TranslateMessage(ref msg);
                    DispatchMessage(ref msg);
                }
            }
            catch { }
            finally
            {
                if (hMouseHook != IntPtr.Zero) UnhookWindowsHookEx(hMouseHook);
                if (hObjHook != IntPtr.Zero) UnhookWinEvent(hObjHook);
                if (hMinHook != IntPtr.Zero) UnhookWinEvent(hMinHook);
                if (hFgHook != IntPtr.Zero) UnhookWinEvent(hFgHook);
                GC.KeepAlive(keptMouseHookDelegate);
                GC.KeepAlive(keptObjEventDelegate);
                GC.KeepAlive(keptMinEventDelegate);
                GC.KeepAlive(keptFgEventDelegate);
            }
        }) { IsBackground = true };
        hookThread.SetApartmentState(ApartmentState.STA);
        hookThread.Start();

        string lastJson = "";
        long lastBinCount = -1;
        int binCheckTick = 0;
        try
        {
            while (!stopRequested && (parent == null || !parent.HasExited))
            {
                if (!tsActiveFlag)
                {
                    lastJson = "";
                    lastBinCount = -1;
                    tsActiveEvent.WaitOne(1000);
                    continue;
                }
                try
                {
                    var items = CollectTaskbarWindows(true);
                    PruneClosedManagedTransitions();
                    foreach (var it in items)
                    {
                        if (!it.isMinimized) continue;
                        bool wasVis = false;
                        lock (minimizeStateLock)
                        {
                            KnownWindowWasVisible.TryGetValue(it.hwnd, out wasVis);
                        }
                        if (wasVis) emitExternalMinimize(new IntPtr(it.hwnd));
                    }
                    string json = serializer.Serialize(items);
                    if (json != lastJson)
                    {
                        lastJson = json;
                        EmitTsLine("WIN\t" + json);
                    }

                    if (tsForceBinCheck || lastBinCount < 0 || unchecked(Environment.TickCount - binCheckTick) >= 2200)
                    {
                        tsForceBinCheck = false;
                        binCheckTick = Environment.TickCount;
                        long binCount = QueryRecycleBinCount();
                        if (binCount != lastBinCount)
                        {
                            lastBinCount = binCount;
                            EmitTsLine("BIN\t" + binCount);
                        }
                    }
                }
                catch { }
                // Event-driven WinEvent hooks wake immediately on window focus/open/close/minimize;
                // lazy 850ms fallback heartbeat cuts idle EnumWindows scans by ~4x!
                wake.WaitOne(850);
            }
        }
        finally
        {
            stopRequested = true;
            preSnapTrigger.Set();
            preSnapDone.Set();
            hoverProbeTrigger.Set();
            if (tsHookThreadId != 0)
            {
                try { PostThreadMessage(tsHookThreadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero); } catch { }
            }
            RestoreAllManagedTransitions();
            if (parent != null) parent.Dispose();
        }
        return 0;
    }
}
