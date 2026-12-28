using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Manages Explorer's desktop icon visibility while the widget is alive, keeps the
// idle widget at HWND_BOTTOM, and provides fast downscaled screen snapshots so the
// renderer can animate smooth frosted-glass blur fade-in and fade-out at 60/120fps.
// No registry settings, Explorer hooks, window reparenting or file operations.
internal static class DesktopSession
{
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr FindWindowEx(IntPtr root, IntPtr prev, string cls, string name);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);

    static uint Owner(IntPtr h) {
        uint pid;
        return h != IntPtr.Zero && GetWindowThreadProcessId(h, out pid) != 0 ? pid : 0;
    }

    static IntPtr Icons() {
        IntPtr shell = GetShellWindow();
        uint pid = Owner(shell);
        if (pid == 0) return IntPtr.Zero;
        IntPtr view = FindWindowEx(shell, IntPtr.Zero, "SHELLDLL_DefView", null);
        IntPtr worker = IntPtr.Zero;
        while (view == IntPtr.Zero) {
            worker = FindWindowEx(IntPtr.Zero, worker, "WorkerW", null);
            if (worker == IntPtr.Zero) return IntPtr.Zero;
            if (Owner(worker) == pid) view = FindWindowEx(worker, IntPtr.Zero, "SHELLDLL_DefView", null);
        }
        IntPtr list = FindWindowEx(view, IntPtr.Zero, "SysListView32", null);
        return Owner(list) == pid ? list : IntPtr.Zero;
    }

    static bool CaptureBackdrop(int x, int y, int w, int h, string outPath) {
        if (w <= 8 || h <= 8 || string.IsNullOrWhiteSpace(outPath)) return false;
        try {
            string dir = Path.GetDirectoryName(outPath);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
            using (var full = new Bitmap(w, h, PixelFormat.Format24bppRgb))
            using (var g = Graphics.FromImage(full)) {
                g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
                int dw = Math.Max(320, w / 2);
                int dh = Math.Max(180, h / 2);
                using (var small = new Bitmap(dw, dh, PixelFormat.Format24bppRgb))
                using (var gs = Graphics.FromImage(small)) {
                    gs.InterpolationMode = InterpolationMode.Bilinear;
                    gs.CompositingQuality = CompositingQuality.HighSpeed;
                    gs.DrawImage(full, 0, 0, dw, dh);
                    small.Save(outPath, ImageFormat.Jpeg);
                    return true;
                }
            }
        } catch {
            return false;
        }
    }

    static IntPtr hidden = IntPtr.Zero;
    static void Restore() {
        if (hidden == IntPtr.Zero) return;
        if (hidden == Icons()) ShowWindowAsync(hidden, 8); // SW_SHOWNA
        hidden = IntPtr.Zero;
    }

    static volatile bool enabled, lower, done;
    static volatile int heartbeat;
    static volatile bool embeddedStarted;
    static Action<string> emitLine;
    static readonly AutoResetEvent wake = new AutoResetEvent(false);

    static void EmitOut(string line) {
        var fn = emitLine;
        if (fn != null) { fn(line); return; }
        Console.WriteLine(line);
        Console.Out.Flush();
    }

    internal static void HandleCommand(string cmd) {
        if (string.IsNullOrEmpty(cmd)) return;
        heartbeat = Environment.TickCount;
        if (cmd == "on") enabled = true;
        else if (cmd == "off") enabled = false;
        else if (cmd == "lower") lower = true;
        else if (cmd == "alive") { /* heartbeat already updated */ return; }
        else if (cmd.StartsWith("snap\t")) {
            var parts = cmd.Split('\t');
            bool ok = false;
            string id = parts.Length >= 2 ? parts[1] : "";
            if (parts.Length >= 7) {
                int x, y, w, h;
                if (int.TryParse(parts[2], out x) && int.TryParse(parts[3], out y) &&
                    int.TryParse(parts[4], out w) && int.TryParse(parts[5], out h)) {
                    ok = CaptureBackdrop(x, y, w, h, parts[6]);
                }
            }
            EmitOut((ok ? "SNAP_OK\t" : "SNAP_ERR\t") + id);
            return;
        }
        else if (cmd == "exit") {
            done = true;
            wake.Set();
            return;
        }
        wake.Set();
    }

    internal static void StartEmbedded(int parentPid, long hwndVal, Action<string> emit) {
        if (embeddedStarted) return;
        IntPtr widget = new IntPtr(hwndVal);
        if (parentPid < 1 || Owner(widget) != parentPid) return;
        embeddedStarted = true;
        done = false;
        enabled = false;
        lower = false;
        emitLine = emit;
        heartbeat = Environment.TickCount;
        new Thread(() => {
            try {
                using (var owner = Process.GetProcessById(parentPid)) {
                    while (!done && !owner.HasExited && Owner(widget) == parentPid) {
                        if (lower) {
                            lower = false;
                            SetWindowPos(widget, new IntPtr(1), 0, 0, 0, 0, 0x4013);
                        }
                        bool active = enabled && IsWindowVisible(widget) && !IsIconic(widget)
                            && unchecked((uint)(Environment.TickCount - heartbeat)) < 9000;
                        if (!active) Restore();
                        else {
                            IntPtr list = Icons();
                            if (hidden != list) Restore();
                            if (list != IntPtr.Zero && hidden == IntPtr.Zero &&
                                (GetWindowLong(list, -16) & 0x10000000) != 0 && ShowWindowAsync(list, 0))
                                hidden = list;
                        }
                        wake.WaitOne(700);
                    }
                }
            } catch { }
            finally {
                Restore();
                embeddedStarted = false;
            }
        }) { IsBackground = true }.Start();
    }

    internal static void ShutdownEmbedded() {
        done = true;
        wake.Set();
        Restore();
    }

    static void Input() {
        try {
            string cmd;
            while ((cmd = Console.ReadLine()) != null) {
                if (cmd == "exit") break;
                HandleCommand(cmd);
            }
        } finally { done = true; wake.Set(); }
    }

    static int Main(string[] args) {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;

        int parent; long hwnd;
        if (args.Length != 2 || !int.TryParse(args[0], out parent) || !long.TryParse(args[1], out hwnd)) return 1;
        IntPtr widget = new IntPtr(hwnd);
        if (Owner(widget) != parent || parent < 1) return 2;
        heartbeat = Environment.TickCount;
        new Thread(Input) { IsBackground = true }.Start();
        try {
            using (var owner = Process.GetProcessById(parent)) {
                while (!done && !owner.HasExited && Owner(widget) == parent) {
                    if (lower) {
                        lower = false;
                        // HWND_BOTTOM. Only reposition our own window, without activation.
                        SetWindowPos(widget, new IntPtr(1), 0, 0, 0, 0, 0x4013);
                    }
                    bool active = enabled && IsWindowVisible(widget) && !IsIconic(widget)
                        && unchecked((uint)(Environment.TickCount - heartbeat)) < 9000;
                    if (!active) Restore();
                    else {
                        IntPtr list = Icons();
                        if (hidden != list) Restore();
                        if (list != IntPtr.Zero && hidden == IntPtr.Zero &&
                            (GetWindowLong(list, -16) & 0x10000000) != 0 && ShowWindowAsync(list, 0))
                            hidden = list;
                    }
                    wake.WaitOne(700);
                }
            }
        } finally { Restore(); }
        return 0;
    }
}
