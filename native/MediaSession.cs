using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Windows.Foundation;
using Windows.Media.Control;
using Windows.Storage.Streams;

// Read-only Windows 11 GSMTC (Global System Media Transport Controls) session reader
// with NetEase Cloud Music prioritization, thumbnail caching, and playback controls.
// Zero process injection, zero registry edits, exits cleanly with parent PID.
internal static class MediaSessionHelper
{
    private static volatile bool stopRequested = false;
    private static string coverCacheDir = "";
    private static string lastCoverKey = "";
    private static string lastCoverPath = "";
    private static GlobalSystemMediaTransportControlsSession activeSession = null;
    private static readonly object sessionLock = new object();

    private const uint WM_APPCOMMAND = 0x0319;
    private const uint SMTO_ABORTIFHUNG = 0x0002;
    private const int APPCOMMAND_MEDIA_NEXTTRACK = 11;
    private const int APPCOMMAND_MEDIA_PREVIOUSTRACK = 12;
    private const int APPCOMMAND_MEDIA_PLAY_PAUSE = 14;
    private const ushort VK_MEDIA_NEXT_TRACK = 0xB0;
    private const ushort VK_MEDIA_PREV_TRACK = 0xB1;
    private const ushort VK_MEDIA_PLAY_PAUSE = 0xB3;
    private const uint INPUT_KEYBOARD = 1;
    private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    private const uint KEYEVENTF_KEYUP = 0x0002;

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct INPUTUNION
    {
        [FieldOffset(0)] public KEYBDINPUT ki;
        // Pad union to match MOUSEINPUT/HARDWAREINPUT size on 64-bit Windows
        [FieldOffset(0)] public long pad0;
        [FieldOffset(8)] public long pad1;
        [FieldOffset(16)] public long pad2;
        [FieldOffset(24)] public long pad3;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT
    {
        public uint type;
        public INPUTUNION u;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    private static extern IntPtr SendMessageTimeout(
        IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam,
        uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

    private static void SendHardwareMediaKey(ushort vk)
    {
        try
        {
            var inputs = new INPUT[2];
            inputs[0].type = INPUT_KEYBOARD;
            inputs[0].u.ki.wVk = vk;
            inputs[0].u.ki.dwFlags = KEYEVENTF_EXTENDEDKEY;
            inputs[1].type = INPUT_KEYBOARD;
            inputs[1].u.ki.wVk = vk;
            inputs[1].u.ki.dwFlags = KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP;
            SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        }
        catch { }
    }

    private static bool TrySendAppCommandToNetEase(int appCmd)
    {
        try
        {
            var procs = Process.GetProcessesByName("cloudmusic");
            try
            {
                foreach (var p in procs)
                {
                    IntPtr h = IntPtr.Zero;
                    try { h = p.MainWindowHandle; } catch { }
                    if (h == IntPtr.Zero) continue;
                    IntPtr res;
                    IntPtr ret = SendMessageTimeout(
                        h,
                        WM_APPCOMMAND,
                        h,
                        new IntPtr(appCmd << 16),
                        SMTO_ABORTIFHUNG,
                        400,
                        out res);
                    if (ret != IntPtr.Zero && res != IntPtr.Zero) return true;
                }
            }
            finally { foreach (var p in procs) p.Dispose(); }
        }
        catch { }
        return false;
    }

    private sealed class MediaPayload
    {
        public bool hasSession;
        public string source;
        public string appId;
        public bool isNetEase;
        public string title;
        public string artist;
        public string album;
        public string status;
        public long positionMs;
        public long durationMs;
        public double? progressRatio;
        public long sampledAtMs;
        public string coverPath;
    }

    private static bool IsNetEaseAppId(string appId)
    {
        if (string.IsNullOrEmpty(appId)) return false;
        string low = appId.ToLowerInvariant();
        return low.Contains("cloudmusic") || low.Contains("netease") || low.Contains("163");
    }

    private static string ComputeShortHash(string input)
    {
        using (var sha = SHA1.Create())
        {
            byte[] bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(input ?? ""));
            var sb = new StringBuilder(16);
            for (int i = 0; i < 8; i++) sb.Append(bytes[i].ToString("x2"));
            return sb.ToString();
        }
    }

    private static T AwaitOp<T>(IAsyncOperation<T> op, int timeoutMs)
    {
        if (op == null) return default(T);
        using (var done = new ManualResetEventSlim(false))
        {
            op.Completed = (info, status) => { try { done.Set(); } catch (ObjectDisposedException) { } };
            if (op.Status == AsyncStatus.Started) done.Wait(timeoutMs);
            if (op.Status == AsyncStatus.Completed) return op.GetResults();
            return default(T);
        }
    }

    private static string SaveThumbnailIfNeeded(IRandomAccessStreamReference thumbRef, string trackKey)
    {
        if (thumbRef == null || string.IsNullOrEmpty(coverCacheDir)) return "";
        if (trackKey == lastCoverKey && !string.IsNullOrEmpty(lastCoverPath) && File.Exists(lastCoverPath))
        {
            return lastCoverPath;
        }
        try
        {
            if (!Directory.Exists(coverCacheDir)) Directory.CreateDirectory(coverCacheDir);
            string hash = ComputeShortHash(trackKey);
            string outFile = Path.Combine(coverCacheDir, "cover_" + hash + ".png");

            var stream = AwaitOp(thumbRef.OpenReadAsync(), 2000);
            if (stream != null)
            {
                try
                {
                    uint size = stream.Size <= 8UL * 1024UL * 1024UL ? (uint)stream.Size : 0;
                    if (size > 32)
                    {
                        using (var reader = new DataReader(stream))
                        {
                            uint loaded = AwaitOp(reader.LoadAsync(size), 2000);
                            if (loaded == size)
                            {
                                byte[] data = new byte[loaded];
                                reader.ReadBytes(data);
                                if (data[0] == 0xff && data[1] == 0xd8) outFile = Path.ChangeExtension(outFile, ".jpg");
                                else if (data[0] == 0x52 && data[1] == 0x49) outFile = Path.ChangeExtension(outFile, ".webp");
                                File.WriteAllBytes(outFile, data);
                                lastCoverKey = trackKey;
                                lastCoverPath = outFile;
                                return outFile;
                            }
                        }
                    }
                }
                finally
                {
                    stream.Dispose();
                }
            }
        }
        catch { }
        return "";
    }

    private static GlobalSystemMediaTransportControlsSession PickBestSession(GlobalSystemMediaTransportControlsSessionManager mgr)
    {
        if (mgr == null) return null;
        try
        {
            var sessions = mgr.GetSessions();
            if (sessions != null && sessions.Count > 0)
            {
                GlobalSystemMediaTransportControlsSession neteasePlaying = null;
                GlobalSystemMediaTransportControlsSession anyPlaying = null;
                GlobalSystemMediaTransportControlsSession neteasePaused = null;
                GlobalSystemMediaTransportControlsSession fallback = null;

                for (int i = 0; i < sessions.Count; i++)
                {
                    var s = sessions[i];
                    if (s == null) continue;
                    string aid = "";
                    try { aid = s.SourceAppUserModelId ?? ""; } catch { }
                    bool isNe = IsNetEaseAppId(aid);

                    GlobalSystemMediaTransportControlsSessionPlaybackStatus st = GlobalSystemMediaTransportControlsSessionPlaybackStatus.Closed;
                    try
                    {
                        var pb = s.GetPlaybackInfo();
                        if (pb != null) st = pb.PlaybackStatus;
                    }
                    catch { }

                    bool playing = st == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
                    if (isNe && playing) { neteasePlaying = s; break; }
                    if (playing && anyPlaying == null) anyPlaying = s;
                    if (isNe && neteasePaused == null && st != GlobalSystemMediaTransportControlsSessionPlaybackStatus.Closed) neteasePaused = s;
                    if (fallback == null && st != GlobalSystemMediaTransportControlsSessionPlaybackStatus.Closed) fallback = s;
                }

                if (neteasePlaying != null) return neteasePlaying;
                if (anyPlaying != null) return anyPlaying;
                if (neteasePaused != null) return neteasePaused;
                if (fallback != null) return fallback;
            }
        }
        catch { }

        try { return mgr.GetCurrentSession(); } catch { return null; }
    }

    // A title identifies a track, not playback. Older NetEase clients do not
    // expose a Windows transport session. Read only cloudmusic's render meters
    // (including non-default outputs), never the microphone or the system mix.
    private static class PlayerMeter
    {
        [ComImport, Guid("a95664d2-9614-4f35-a746-de8db63617e6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IDevices
        {
            void EnumAudioEndpoints(int flow, uint states, out IDeviceList list);
        }
        [ComImport, Guid("0bd7a1be-7a1a-44db-8397-cc5392387b5e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IDeviceList
        {
            void GetCount(out uint n);
            void Item(uint i, out IDevice device);
        }
        [ComImport, Guid("d666063f-1587-4e43-81f1-b948e807363f"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IDevice
        {
            void Activate(ref Guid iid, uint context, IntPtr args, [MarshalAs(UnmanagedType.IUnknown)] out object manager);
        }
        [ComImport, Guid("77aa99a0-1bd6-484f-8bc7-2c654c9a9b6f"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface ISessionManager
        {
            void SkipControl(); void SkipVolume();
            void GetSessionEnumerator(out ISessions sessions);
        }
        [ComImport, Guid("e2f5bb11-0570-40ca-acdd-3aa01277dee8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface ISessions
        {
            void GetCount(out int n);
            void GetSession(int i, [MarshalAs(UnmanagedType.IUnknown)] out object session);
        }
        [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface ISessionControl
        {
            void GetState(out int state);
            void SkipGetName(); void SkipSetName(); void SkipGetIcon(); void SkipSetIcon();
            void SkipGetGroup(); void SkipSetGroup(); void SkipRegister(); void SkipUnregister();
            void SkipIdentifier(); void SkipInstanceIdentifier();
            void GetProcessId(out int pid);
        }
        [ComImport, Guid("c02216f6-8c67-4b5b-9d00-d008e73e0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IMeter { void GetPeakValue(out float peak); }

        static readonly Guid Enumerator = new Guid("bcde0395-e52f-467c-8e3d-c4579291692e");
        static readonly Stopwatch lastSound = new Stopwatch();
        static void Release(object item) { if (item != null) Marshal.ReleaseComObject(item); }

        static bool Audible(IDevice device, HashSet<int> pids, ref bool active)
        {
            object manager = null;
            ISessions sessions = null;
            try
            {
                Guid iid = typeof(ISessionManager).GUID;
                device.Activate(ref iid, 23, IntPtr.Zero, out manager);
                ((ISessionManager)manager).GetSessionEnumerator(out sessions);
                int count;
                sessions.GetCount(out count);
                for (int i = 0; i < count; i++)
                {
                    object item = null;
                    try
                    {
                        sessions.GetSession(i, out item);
                        var ctl = (ISessionControl)item;
                        int pid, state;
                        ctl.GetProcessId(out pid);
                        if (!pids.Contains(pid)) continue;
                        ctl.GetState(out state);
                        if (state != 1) continue;
                        active = true;
                        float peak;
                        ((IMeter)item).GetPeakValue(out peak);
                        if (peak > 0.000001f) return true;
                    }
                    catch (COMException) { }
                    finally { Release(item); }
                }
            }
            finally { Release(sessions); Release(manager); }
            return false;
        }

        public static string Read(HashSet<int> pids)
        {
            IDevices devices = null;
            IDeviceList list = null;
            bool active = false;
            try
            {
                devices = (IDevices)Activator.CreateInstance(Type.GetTypeFromCLSID(Enumerator));
                devices.EnumAudioEndpoints(0, 1, out list);
                uint n;
                list.GetCount(out n);
                for (uint i = 0; i < n; i++)
                {
                    IDevice device = null;
                    try
                    {
                        list.Item(i, out device);
                        if (Audible(device, pids, ref active))
                        {
                            lastSound.Restart();
                            return "Playing";
                        }
                    }
                    catch (COMException) { }
                    finally { Release(device); }
                }
            }
            catch (COMException) { }
            finally { Release(list); Release(devices); }
            // A closed stream stops immediately. Keep grace short (220ms) so network
            // buffering stalls freeze the fallback clock instead of drifting ahead.
            if (!active) lastSound.Reset();
            return lastSound.IsRunning && lastSound.ElapsedMilliseconds < 220 ? "Playing" : "Paused";
        }
    }

    // CloudMusic 3.x on Windows can omit the entire system media timeline.
    // Read only its own full-width transport strip, never the desktop. The
    // temporary window bitmap stays in memory. Only a fraction leaves here.
    private static class NetEaseProgress
    {
        [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
        [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr window);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern int GetDpiForWindow(IntPtr window);
        [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
        [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);

        private static Task<double?> capture;
        private static int lastPoll;
        private static IntPtr lastWindow;
        private static string lastTitle, lastStatus;
        private static double? cached;

        public static double? Read(IntPtr window, string title, string status)
        {
            try
            {
                if (window == IntPtr.Zero || IsIconic(window) || !IsWindowVisible(window) || IsHungAppWindow(window))
                {
                    lastWindow = IntPtr.Zero;
                    return null;
                }
                int now = Environment.TickCount;
                // Sample quickly during a drag, more sparingly behind other apps.
                if (window == lastWindow && title == lastTitle && status == lastStatus
                    && GetForegroundWindow() != window
                    && unchecked(now - lastPoll) < 2100) return cached;
                if (capture != null && !capture.IsCompleted) return null;
                lastWindow = window;
                lastTitle = title;
                lastStatus = status;
                lastPoll = now;
                cached = null;
                // PrintWindow is synchronous. Bound the wait and never queue a
                // second request behind an unresponsive player.
                capture = Task.Run(() => Sample(window));
                if (capture.Wait(90)) cached = capture.Result;
                return cached;
            }
            catch { return null; }
        }

        private static double? Sample(IntPtr window)
        {
            IntPtr before = SetThreadDpiAwarenessContext(new IntPtr(-4));
            try
            {
                Rect rect;
                if (!GetClientRect(window, out rect)) return null;
                int w = rect.R, h = rect.B;
                double scale = GetDpiForWindow(window) / 96.0;
                if (scale <= 0 || w < 600 * scale || h < 340 * scale || (long)w * h > 12000000) return null;
                int center = (int)Math.Round(82 * scale);
                int radius = (int)Math.Ceiling(6 * scale);
                int margin = (int)Math.Ceiling(9 * scale);
                int half = radius + margin + 1;
                var strip = new Rectangle(0, h - center - half, w, half * 2 + 1);
                using (var bitmap = new Bitmap(w, h, PixelFormat.Format32bppRgb))
                {
                    using (var g = Graphics.FromImage(bitmap))
                    {
                        IntPtr dc = g.GetHdc();
                        try { if (!PrintWindow(window, dc, 3)) return null; } // CLIENTONLY | RENDERFULLCONTENT
                        finally { g.ReleaseHdc(dc); }
                    }
                    var data = bitmap.LockBits(strip, ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
                    try
                    {
                        if (data.Stride != w * 4) return null;
                        int[] pixels = new int[w * strip.Height];
                        Marshal.Copy(data.Scan0, pixels, 0, pixels.Length);
                        return FindFraction(pixels, w, half, radius, margin);
                    }
                    finally { bitmap.UnlockBits(data); }
                }
            }
            catch { return null; }
            finally { if (before != IntPtr.Zero) SetThreadDpiAwarenessContext(before); }
        }

        // Require a thin, contrasting rail across the window and matching
        // edges on adjacent rows. White chapter ticks can split the pink fill.
        internal static double? FindFraction(int[] pixels, int width, int center, int radius, int margin)
        {
            int previous = -1;
            for (int y = center - radius; y <= center + radius; ++y)
            {
                int row = y * width, contrast = 0;
                for (int i = 1; i <= 16; i++)
                {
                    int p = row + width * i / 17;
                    int g = (pixels[p] >> 8) & 255;
                    int above = (pixels[p - width * margin] >> 8) & 255;
                    int below = (pixels[p + width * margin] >> 8) & 255;
                    if (Math.Abs(g - above) >= 9 && Math.Abs(g - below) >= 9) ++contrast;
                }
                if (contrast < 13) { previous = -1; continue; }
                int filled = 0, edge = 0, rail = 0;
                for (int x = 0; x < width; ++x)
                {
                    int color = pixels[row + x];
                    int r = (color >> 16) & 255, g = (color >> 8) & 255, b = color & 255;
                    if (r > 150 && r - g >= 36 && r - b >= 20)
                    {
                        ++filled;
                        edge = x + 1;
                    }
                    else if (Math.Abs(r - g) < 22 && Math.Abs(b - g) < 22 && g >= 24 && g <= 245) ++rail;
                }
                if (filled + rail < width * .93 || edge - filled > Math.Max(margin, edge / 20))
                {
                    previous = -1;
                    continue;
                }
                if (previous >= 0 && Math.Abs(previous - edge) <= radius)
                    return (double)Math.Max(previous, edge) / width;
                previous = edge;
            }
            return null;
        }
    }

    private static MediaPayload TryFallbackNetEaseWindowTitle(string transportStatus = null)
    {
        try
        {
            var procs = Process.GetProcessesByName("cloudmusic");
            var ids = new HashSet<int>();
            try
            {
                foreach (var proc in procs) ids.Add(proc.Id);
                foreach (var p in procs)
                {
                    try
                    {
                        string wt = (p.MainWindowTitle ?? "").Trim();
                        if (string.IsNullOrEmpty(wt) || wt == "网易云音乐") continue;
                        int sep = wt.LastIndexOf(" - ");
                        if (sep > 0 && sep + 3 < wt.Length)
                        {
                            string title = wt.Substring(0, sep).Trim();
                            string artist = wt.Substring(sep + 3).Trim();
                            if (!string.IsNullOrEmpty(title))
                            {
                                string status = transportStatus ?? PlayerMeter.Read(ids);
                                return new MediaPayload
                                {
                                    hasSession = true,
                                    source = "window-title",
                                    appId = "cloudmusic.exe",
                                    isNetEase = true,
                                    title = title,
                                    artist = artist,
                                    album = "",
                                    status = status,
                                    progressRatio = NetEaseProgress.Read(p.MainWindowHandle, wt, status),
                                    positionMs = 0,
                                    durationMs = 0,
                                    sampledAtMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                                    coverPath = "",
                                };
                            }
                        }
                    }
                    catch { }
                }
            }
            finally { foreach (var proc in procs) proc.Dispose(); }
        }
        catch { }
        return null;
    }

    private static MediaPayload ReadCurrentState(GlobalSystemMediaTransportControlsSessionManager mgr)
    {
        var session = PickBestSession(mgr);
        lock (sessionLock) { activeSession = session; }

        if (session == null)
        {
            var fb = TryFallbackNetEaseWindowTitle();
            if (fb != null) return fb;
            return new MediaPayload
            {
                hasSession = false,
                source = "none",
                appId = "",
                isNetEase = false,
                title = "",
                artist = "",
                album = "",
                status = "Closed",
                positionMs = 0,
                durationMs = 0,
                sampledAtMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                coverPath = "",
            };
        }

        string appId = "";
        try { appId = session.SourceAppUserModelId ?? ""; } catch { }

        string title = "";
        string artist = "";
        string album = "";
        IRandomAccessStreamReference thumb = null;
        try
        {
            var props = AwaitOp(session.TryGetMediaPropertiesAsync(), 1500);
            if (props != null)
            {
                title = (props.Title ?? "").Trim();
                artist = (props.Artist ?? "").Trim();
                album = (props.AlbumTitle ?? "").Trim();
                thumb = props.Thumbnail;
            }
        }
        catch { }

        // Some NetEase / Chinese players pack "Title - Artist" into Title with empty Artist
        if (string.IsNullOrEmpty(artist) && title.Contains(" - "))
        {
            int sep = title.LastIndexOf(" - ");
            if (sep > 0 && sep + 3 < title.Length)
            {
                artist = title.Substring(sep + 3).Trim();
                title = title.Substring(0, sep).Trim();
            }
        }

        string status = "Paused";
        try
        {
            var pb = session.GetPlaybackInfo();
            if (pb != null) status = pb.PlaybackStatus.ToString();
        }
        catch { }

        long posMs = 0;
        long durMs = 0;
        long nowUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        long sampledAtMs = nowUnixMs;
        try
        {
            var tl = session.GetTimelineProperties();
            if (tl != null)
            {
                posMs = Math.Max(0, (long)tl.Position.TotalMilliseconds);
                durMs = Math.Max(0, (long)tl.EndTime.TotalMilliseconds);
                if (tl.LastUpdatedTime != default(DateTimeOffset))
                {
                    long updatedUnix = tl.LastUpdatedTime.ToUnixTimeMilliseconds();
                    if (updatedUnix > 1577836800000L && Math.Abs(nowUnixMs - updatedUnix) < 3600000L)
                    {
                        if (status == "Playing")
                        {
                            long drift = Math.Max(0, nowUnixMs - updatedUnix);
                            posMs = durMs > 0 ? Math.Min(durMs, posMs + drift) : posMs + drift;
                        }
                    }
                }
            }
        }
        catch { }

        // Never let a paused/idle browser tab (e.g. Douyin open in Edge/Chrome) hijack NetEase!
        // When NetEase is running: prefer NetEase whenever NetEase is playing OR the GSMTC session is not playing.
        if (!IsNetEaseAppId(appId))
        {
            var neFb = TryFallbackNetEaseWindowTitle();
            if (neFb != null && (neFb.status == "Playing" || status != "Playing"))
            {
                lock (sessionLock) { activeSession = null; }
                return neFb;
            }
        }

        if (string.IsNullOrEmpty(title))
        {
            bool netease = IsNetEaseAppId(appId);
            var fb = TryFallbackNetEaseWindowTitle(netease ? status : null);
            if (fb != null)
            {
                if (netease && durMs > 0)
                {
                    fb.source = "gsmtc";
                    fb.positionMs = posMs;
                    fb.durationMs = durMs;
                    fb.progressRatio = null;
                }
                return fb;
            }
            return new MediaPayload
            {
                hasSession = false,
                source = "gsmtc-empty",
                appId = appId,
                isNetEase = IsNetEaseAppId(appId),
                title = "",
                artist = "",
                album = "",
                status = status,
                positionMs = 0,
                durationMs = 0,
                sampledAtMs = sampledAtMs,
                coverPath = "",
            };
        }

        double? progress = null;
        if (IsNetEaseAppId(appId) && durMs == 0 && posMs == 0)
        {
            var fb = TryFallbackNetEaseWindowTitle(status);
            if (fb != null && fb.title == title) progress = fb.progressRatio;
        }
        string trackKey = appId + "|" + title + "|" + artist + "|" + album;
        string coverPath = SaveThumbnailIfNeeded(thumb, trackKey);

        return new MediaPayload
        {
            hasSession = true,
            source = "gsmtc",
            progressRatio = progress,
            appId = appId,
            isNetEase = IsNetEaseAppId(appId),
            title = title,
            artist = artist,
            album = album,
            status = status,
            positionMs = posMs,
            durationMs = durMs,
            sampledAtMs = sampledAtMs,
            coverPath = coverPath,
        };
    }

    private static void RunControlCommand(string cmd)
    {
        GlobalSystemMediaTransportControlsSession s;
        lock (sessionLock) { s = activeSession; }

        // Tier 1: Official Windows GSMTC transport command when session is available
        bool handled = false;
        if (s != null)
        {
            try
            {
                if (cmd == "toggle") handled = AwaitOp(s.TryTogglePlayPauseAsync(), 600);
                else if (cmd == "next") handled = AwaitOp(s.TrySkipNextAsync(), 600);
                else if (cmd == "prev") handled = AwaitOp(s.TrySkipPreviousAsync(), 600);
            }
            catch { handled = false; }
        }
        if (handled) return;

        // Tier 2: Direct WM_APPCOMMAND to NetEase Cloud Music main window (handles clients with SMTC disabled)
        int appCmd = cmd == "next"
            ? APPCOMMAND_MEDIA_NEXTTRACK
            : cmd == "prev"
                ? APPCOMMAND_MEDIA_PREVIOUSTRACK
                : APPCOMMAND_MEDIA_PLAY_PAUSE;
        if (TrySendAppCommandToNetEase(appCmd)) return;

        // Tier 3: Standard Windows hardware multimedia key via SendInput (works even when player is in tray)
        ushort vk = cmd == "next"
            ? VK_MEDIA_NEXT_TRACK
            : cmd == "prev"
                ? VK_MEDIA_PREV_TRACK
                : VK_MEDIA_PLAY_PAUSE;
        SendHardwareMediaKey(vk);
    }

    private static volatile bool activeFlag = true;
    private static volatile bool embeddedStarted = false;
    private static readonly AutoResetEvent embeddedWake = new AutoResetEvent(false);
    private static readonly ManualResetEvent activeEvent = new ManualResetEvent(true);
    private static Action<string> emitLine = null;

    internal static void StartEmbedded(string coverDir, Action<string> emit)
    {
        if (embeddedStarted) return;
        embeddedStarted = true;
        stopRequested = false;
        activeFlag = false;
        activeEvent.Reset();
        if (!string.IsNullOrEmpty(coverDir)) coverCacheDir = coverDir;
        emitLine = emit;
        var t = new Thread(() => RunEmbeddedLoop()) { IsBackground = true };
        t.SetApartmentState(ApartmentState.MTA);
        t.Start();
    }

    internal static void SetActive(bool active)
    {
        activeFlag = active;
        if (active)
        {
            activeEvent.Set();
            embeddedWake.Set();
        }
        else
        {
            activeEvent.Reset();
            embeddedWake.Set();
        }
    }

    internal static void HandleCommand(string line)
    {
        if (string.IsNullOrEmpty(line)) return;
        string cmd = line.Trim().ToLowerInvariant();
        if (cmd == "start") { SetActive(true); return; }
        if (cmd == "stop") { SetActive(false); return; }
        if (cmd == "toggle" || cmd == "next" || cmd == "prev")
        {
            RunControlCommand(cmd);
            embeddedWake.Set();
            ThreadPool.QueueUserWorkItem(_ =>
            {
                Thread.Sleep(220);
                try { embeddedWake.Set(); } catch { }
            });
            return;
        }
        if (cmd == "refresh")
        {
            embeddedWake.Set();
        }
    }

    internal static void ShutdownEmbedded()
    {
        stopRequested = true;
        activeFlag = false;
        activeEvent.Set();
        embeddedWake.Set();
    }

    private static void RunEmbeddedLoop()
    {
        var serializer = new JavaScriptSerializer { MaxJsonLength = 2 * 1024 * 1024 };
        GlobalSystemMediaTransportControlsSessionManager mgr = null;
        string lastSignature = "";
        int lastEmitTick = 0;

        while (!stopRequested)
        {
            if (!activeFlag)
            {
                lastSignature = "";
                activeEvent.WaitOne(1000);
                continue;
            }
            if (mgr == null)
            {
                try { mgr = AwaitOp(GlobalSystemMediaTransportControlsSessionManager.RequestAsync(), 3000); }
                catch { }
            }
            int waitMs = 1500;
            try
            {
                var payload = ReadCurrentState(mgr);
                long position = payload.status == "Playing" ? payload.positionMs / 300 : payload.positionMs;
                string sig = string.Format("{0}|{1}|{2}|{3}|{4}|{5}|{6}|{7}|{8}",
                    payload.hasSession, payload.appId, payload.title, payload.artist,
                    payload.status, payload.durationMs, payload.coverPath, position, payload.progressRatio);
                int nowTick = Environment.TickCount;
                bool playingTick = payload.hasSession && payload.status == "Playing" && unchecked(nowTick - lastEmitTick) >= 1200;
                if (sig != lastSignature || playingTick)
                {
                    lastSignature = sig;
                    lastEmitTick = nowTick;
                    var fn = emitLine;
                    string outLine = "MEDIA\t" + serializer.Serialize(payload);
                    if (fn != null) fn(outLine);
                    else { Console.WriteLine(outLine); Console.Out.Flush(); }
                }
                if (payload.hasSession && payload.status == "Playing") waitMs = 360;
                else if (payload.hasSession) waitMs = 950;
                else waitMs = 1800;
            }
            catch { waitMs = 1200; }
            embeddedWake.WaitOne(waitMs);
        }
    }

    [MTAThread]
    private static int Main(string[] args)
    {
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;

        int parentPid = 0;
        bool once = false;
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--once") once = true;
            else if (args[i] == "--cover-dir" && i + 1 < args.Length) coverCacheDir = args[++i];
            else if (parentPid == 0) int.TryParse(args[i], out parentPid);
        }

        var serializer = new JavaScriptSerializer { MaxJsonLength = 2 * 1024 * 1024 };
        GlobalSystemMediaTransportControlsSessionManager mgr = null;
        try
        {
            mgr = AwaitOp(GlobalSystemMediaTransportControlsSessionManager.RequestAsync(), 3000);
        }
        catch { }

        if (once)
        {
            var state = ReadCurrentState(mgr);
            Console.WriteLine(serializer.Serialize(state));
            return 0;
        }

        Process parent = null;
        if (parentPid > 0)
        {
            try { parent = Process.GetProcessById(parentPid); } catch { return 0; }
        }

        var wake = new AutoResetEvent(false);
        new Thread(() =>
        {
            try
            {
                string line;
                while ((line = Console.ReadLine()) != null)
                {
                    string cmd = line.Trim().ToLowerInvariant();
                    if (cmd == "exit") break;
                    if (cmd == "toggle" || cmd == "next" || cmd == "prev")
                    {
                        RunControlCommand(cmd);
                        wake.Set();
                        ThreadPool.QueueUserWorkItem(_ =>
                        {
                            Thread.Sleep(220);
                            try { wake.Set(); } catch { }
                        });
                    }
                    else if (cmd == "refresh")
                    {
                        wake.Set();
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

        string lastSignature = "";
        int lastEmitTick = 0;
        try
        {
            while (!stopRequested && (parent == null || !parent.HasExited))
            {
                try
                {
                    var payload = ReadCurrentState(mgr);
                    // A seek can be the only change, even while paused.
                    long position = payload.status == "Playing" ? payload.positionMs / 300 : payload.positionMs;
                    string sig = string.Format("{0}|{1}|{2}|{3}|{4}|{5}|{6}|{7}|{8}",
                        payload.hasSession, payload.appId, payload.title, payload.artist,
                        payload.status, payload.durationMs, payload.coverPath, position, payload.progressRatio);
                    int nowTick = Environment.TickCount;
                    bool playingTick = payload.hasSession && payload.status == "Playing" && unchecked(nowTick - lastEmitTick) >= 1200;
                    if (sig != lastSignature || playingTick)
                    {
                        lastSignature = sig;
                        lastEmitTick = nowTick;
                        Console.WriteLine("MEDIA\t" + serializer.Serialize(payload));
                        Console.Out.Flush();
                    }
                }
                catch { }
                wake.WaitOne(300);
            }
        }
        finally
        {
            if (parent != null) parent.Dispose();
        }
        return 0;
    }
}
