using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Unified single-process native helper host for GlassDesk (Windows 11 x64).
// Consolidates DesktopSession + TaskbarSync + AudioCapture + MediaSession into ONE shared
// .NET Framework 4.8 CLR (~35-45 MB total instead of ~130 MB across 4 separate processes),
// with multiplexed prefixed stdio (DS/TS/AC/MS), on-demand pause/resume at 0% CPU,
// and guaranteed cleanup of Explorer icons + DWM transitions on exit or crash.
internal static class GlassDeskHost
{
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] static extern bool SetProcessWorkingSetSize(IntPtr hProcess, IntPtr minSize, IntPtr maxSize);

    private static readonly object outLock = new object();
    private static volatile bool stopAll = false;
    private static readonly ManualResetEvent stopEvent = new ManualResetEvent(false);

    private static void EmitPrefixed(string prefix, string payload)
    {
        if (stopAll) return;
        lock (outLock)
        {
            Console.WriteLine(prefix + "\t" + payload);
            Console.Out.Flush();
        }
    }

    private static void TrimWorkingSet()
    {
        try
        {
            GC.Collect(1, GCCollectionMode.Optimized, false);
            SetProcessWorkingSetSize(GetCurrentProcess(), new IntPtr(-1), new IntPtr(-1));
        }
        catch { }
    }

    [MTAThread]
    private static int Main(string[] args)
    {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;

        int parentPid = 0;
        string iconDir = "";
        string coverDir = "";
        bool dumpTaskbarPins = false;
        bool onceTaskbar = false;

        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--taskbar-pins") dumpTaskbarPins = true;
            else if (args[i] == "--once-taskbar") onceTaskbar = true;
            else if (args[i] == "--icon-dir" && i + 1 < args.Length) iconDir = args[++i];
            else if (args[i] == "--cover-dir" && i + 1 < args.Length) coverDir = args[++i];
            else if (parentPid == 0) int.TryParse(args[i], out parentPid);
        }

        if (dumpTaskbarPins)
        {
            Console.WriteLine(TaskbarSync.DumpTaskbarPinsJson());
            return 0;
        }
        if (onceTaskbar)
        {
            Console.WriteLine(TaskbarSync.DumpOnceJson());
            return 0;
        }

        Process parent = null;
        if (parentPid > 0)
        {
            try { parent = Process.GetProcessById(parentPid); } catch { return 0; }
        }

        // Start embedded workers in idle/paused state; Electron activates each module on demand
        TaskbarSync.StartEmbedded(parentPid, iconDir, line => EmitPrefixed("TS", line));
        AudioCapture.StartEmbedded(line => EmitPrefixed("AC", line));
        MediaSessionHelper.StartEmbedded(coverDir, line => EmitPrefixed("MS", line));

        // Multiplexed stdin command dispatcher
        new Thread(() =>
        {
            try
            {
                string line;
                while ((line = Console.ReadLine()) != null)
                {
                    if (string.IsNullOrEmpty(line)) continue;
                    string trimmed = line.Trim();
                    if (trimmed == "EXIT") break;
                    if (trimmed == "TRIM") { TrimWorkingSet(); continue; }

                    int tab = line.IndexOf('\t');
                    if (tab <= 0) continue;
                    string mod = line.Substring(0, tab);
                    string cmd = line.Substring(tab + 1);

                    if (mod == "DS")
                    {
                        if (cmd.StartsWith("init\t"))
                        {
                            long hwndVal;
                            if (long.TryParse(cmd.Substring(5).Trim(), out hwndVal))
                            {
                                System.Threading.Interlocked.Exchange(ref TaskbarSync.DesktopWidget, hwndVal);
                                DesktopSession.StartEmbedded(parentPid, hwndVal, payload => EmitPrefixed("DS", payload));
                            }
                        }
                        else
                        {
                            DesktopSession.HandleCommand(cmd);
                        }
                    }
                    else if (mod == "TS")
                    {
                        TaskbarSync.HandleCommand(cmd);
                    }
                    else if (mod == "AC")
                    {
                        string acCmd = cmd.Trim();
                        if (acCmd == "start") AudioCapture.SetActive(true);
                        else if (acCmd == "stop") AudioCapture.SetActive(false);
                    }
                    else if (mod == "MS")
                    {
                        MediaSessionHelper.HandleCommand(cmd);
                    }
                }
            }
            catch { }
            finally
            {
                stopAll = true;
                stopEvent.Set();
            }
        }) { IsBackground = true }.Start();

        // Gentle working-set trim 8s after startup & every 90s to release one-time JIT/init pages
        new Thread(() =>
        {
            if (stopEvent.WaitOne(8000)) return;
            TrimWorkingSet();
            while (!stopAll)
            {
                if (stopEvent.WaitOne(90000)) break;
                TrimWorkingSet();
            }
        }) { IsBackground = true }.Start();

        EmitPrefixed("HOST", "READY");

        try
        {
            while (!stopAll && (parent == null || !parent.HasExited))
            {
                stopEvent.WaitOne(500);
            }
        }
        finally
        {
            stopAll = true;
            stopEvent.Set();
            try { DesktopSession.ShutdownEmbedded(); } catch { }
            try { TaskbarSync.ShutdownEmbedded(); } catch { }
            try { AudioCapture.ShutdownEmbedded(); } catch { }
            try { MediaSessionHelper.ShutdownEmbedded(); } catch { }
            if (parent != null) parent.Dispose();
        }
        return 0;
    }
}
