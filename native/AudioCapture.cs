using System;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Read-only Windows Core Audio (WASAPI) Loopback spectrum analyzer.
// Captures the default playback device mix without modifying audio settings,
// installing drivers, or requesting microphone access. Exits automatically
// when the parent process ends or stdin closes.
internal static class AudioCapture
{
    private const int FFT_SIZE = 1024;
    private const int BANDS = 24;
    private const uint CLSCTX_ALL = 23;
    private const int AUDCLNT_SHAREMODE_SHARED = 0;
    private const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
    private const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x00000002;
    private const ushort WAVE_FORMAT_PCM = 1;
    private const ushort WAVE_FORMAT_IEEE_FLOAT = 3;
    private const ushort WAVE_FORMAT_EXTENSIBLE = 0xFFFE;

    private static readonly Guid CLSID_MMDeviceEnumerator = new Guid("bcde0395-e52f-467c-8e3d-c4579291692e");
    private static readonly Guid IID_IAudioClient = new Guid("1cb9ad4c-dbfa-4c32-b178-c2f568a703b2");
    private static readonly Guid IID_IAudioCaptureClient = new Guid("c8adbd64-e71e-48a0-a4de-185c395cd317");
    private static readonly Guid SUBTYPE_IEEE_FLOAT = new Guid("00000003-0000-0010-8000-00aa00389b71");

    [ComImport, Guid("a95664d2-9614-4f35-a746-de8db63617e6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, uint dwStateMask, out IntPtr ppDevices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
    }

    [ComImport, Guid("d666063f-1587-4e43-81f1-b948e807363f"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, uint dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
        [PreserveSig] int OpenPropertyStore(uint stgmAccess, out IntPtr ppProperties);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
    }

    [ComImport, Guid("1cb9ad4c-dbfa-4c32-b178-c2f568a703b2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioClient
    {
        [PreserveSig] int Initialize(int shareMode, uint streamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr audioSessionGuid);
        [PreserveSig] int GetBufferSize(out uint pNumBufferFrames);
        [PreserveSig] int GetStreamLatency(out long phnsLatency);
        [PreserveSig] int GetCurrentPadding(out uint pNumPaddingFrames);
        [PreserveSig] int IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
        [PreserveSig] int GetMixFormat(out IntPtr ppDeviceFormat);
        [PreserveSig] int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr eventHandle);
        [PreserveSig] int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }

    [ComImport, Guid("c8adbd64-e71e-48a0-a4de-185c395cd317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioCaptureClient
    {
        [PreserveSig] int GetBuffer(out IntPtr ppData, out uint pNumFramesAvailable, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
        [PreserveSig] int ReleaseBuffer(uint numFramesRead);
        [PreserveSig] int GetNextPacketSize(out uint pNumFramesInNextPacket);
    }

    [StructLayout(LayoutKind.Sequential, Pack = 2)]
    private struct WAVEFORMATEX
    {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    private static volatile bool stopRequested = false;
    private static volatile bool activeFlag = true;
    private static volatile bool embeddedStarted = false;
    private static readonly ManualResetEvent activeEvent = new ManualResetEvent(true);
    private static Action<string> emitLine = null;

    internal static void StartEmbedded(Action<string> emit)
    {
        if (embeddedStarted) return;
        embeddedStarted = true;
        stopRequested = false;
        activeFlag = false;
        activeEvent.Reset();
        emitLine = emit;
        var t = new Thread(() => RunLoop(null, false)) { IsBackground = true };
        t.SetApartmentState(ApartmentState.MTA);
        t.Start();
    }

    internal static void SetActive(bool active)
    {
        activeFlag = active;
        if (active) activeEvent.Set();
        else activeEvent.Reset();
    }

    internal static void ShutdownEmbedded()
    {
        stopRequested = true;
        activeFlag = false;
        activeEvent.Set();
    }

    [MTAThread]
    private static int Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        int parentPid = 0;
        bool selfTest = false;
        foreach (string a in args)
        {
            if (a == "--test") selfTest = true;
            else int.TryParse(a, out parentPid);
        }

        if (!selfTest)
        {
            new Thread(() =>
            {
                try
                {
                    while (Console.ReadLine() != null) { }
                }
                catch { }
                stopRequested = true;
                activeEvent.Set();
            }) { IsBackground = true }.Start();
        }

        Process parent = null;
        if (parentPid > 0)
        {
            try { parent = Process.GetProcessById(parentPid); } catch { return 0; }
        }
        activeFlag = true;
        activeEvent.Set();
        return RunLoop(parent, selfTest);
    }

    private static int RunLoop(Process parent, bool selfTest)
    {
        double[] hann = new double[FFT_SIZE];
        for (int i = 0; i < FFT_SIZE; i++)
        {
            hann[i] = 0.5 * (1.0 - Math.Cos(2.0 * Math.PI * i / (FFT_SIZE - 1)));
        }

        float[] ring = new float[FFT_SIZE];
        int ringPos = 0;
        double[] re = new double[FFT_SIZE];
        double[] im = new double[FFT_SIZE];
        double[] smoothBands = new double[BANDS];
        double smoothVol = 0;
        double smoothBass = 0;
        int silentFrames = 0;
        var sb = new StringBuilder(256);

        try
        {
            while (!stopRequested && (parent == null || !parent.HasExited))
            {
                // When paused (disabled or desktop covered by maximized app), release WASAPI and sleep at 0% CPU!
                if (!activeFlag && !selfTest)
                {
                    activeEvent.WaitOne(1000);
                    continue;
                }

                IMMDeviceEnumerator enumerator = null;
                IMMDevice device = null;
                IAudioClient client = null;
                IAudioCaptureClient capture = null;
                IntPtr fmtPtr = IntPtr.Zero;

                try
                {
                    Type enumType = Type.GetTypeFromCLSID(CLSID_MMDeviceEnumerator);
                    enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(enumType);
                    int hr = enumerator.GetDefaultAudioEndpoint(0, 1, out device);
                    if (hr != 0 || device == null)
                    {
                        if (selfTest) { Console.WriteLine("ERR\tNO_DEVICE"); return 1; }
                        Thread.Sleep(1500);
                        continue;
                    }

                    string currentDevId;
                    device.GetId(out currentDevId);

                    Guid iidClient = IID_IAudioClient;
                    object clientObj;
                    hr = device.Activate(ref iidClient, CLSCTX_ALL, IntPtr.Zero, out clientObj);
                    if (hr != 0 || clientObj == null)
                    {
                        if (selfTest) { Console.WriteLine("ERR\tACTIVATE_" + hr); return 1; }
                        Thread.Sleep(1500);
                        continue;
                    }
                    client = (IAudioClient)clientObj;

                    hr = client.GetMixFormat(out fmtPtr);
                    if (hr != 0 || fmtPtr == IntPtr.Zero)
                    {
                        if (selfTest) { Console.WriteLine("ERR\tFORMAT_" + hr); return 1; }
                        Thread.Sleep(1500);
                        continue;
                    }

                    WAVEFORMATEX wf = (WAVEFORMATEX)Marshal.PtrToStructure(fmtPtr, typeof(WAVEFORMATEX));
                    bool isFloat = wf.wFormatTag == WAVE_FORMAT_IEEE_FLOAT;
                    if (wf.wFormatTag == WAVE_FORMAT_EXTENSIBLE && wf.cbSize >= 22)
                    {
                        byte[] guidBytes = new byte[16];
                        Marshal.Copy(IntPtr.Add(fmtPtr, 24), guidBytes, 0, 16);
                        isFloat = new Guid(guidBytes) == SUBTYPE_IEEE_FLOAT;
                    }
                    int channels = Math.Max(1, (int)wf.nChannels);
                    int bits = wf.wBitsPerSample;
                    int sampleRate = Math.Max(8000, (int)wf.nSamplesPerSec);
                    int bytesPerSample = Math.Max(1, bits / 8);

                    hr = client.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, 300000, 0, fmtPtr, IntPtr.Zero);
                    if (hr != 0)
                    {
                        if (selfTest) { Console.WriteLine("ERR\tINIT_" + hr); return 1; }
                        Thread.Sleep(1500);
                        continue;
                    }

                    Guid iidCap = IID_IAudioCaptureClient;
                    object capObj;
                    hr = client.GetService(ref iidCap, out capObj);
                    if (hr != 0 || capObj == null)
                    {
                        if (selfTest) { Console.WriteLine("ERR\tSERVICE_" + hr); return 1; }
                        Thread.Sleep(1500);
                        continue;
                    }
                    capture = (IAudioCaptureClient)capObj;

                    hr = client.Start();
                    if (hr != 0)
                    {
                        if (selfTest) { Console.WriteLine("ERR\tSTART_" + hr); return 1; }
                        Thread.Sleep(1500);
                        continue;
                    }

                    if (selfTest)
                    {
                        Console.WriteLine(string.Format("OK\t{0}Hz\t{1}ch\t{2}bit\tfloat={3}", sampleRate, channels, bits, isFloat));
                        return 0;
                    }

                    // Precompute log-spaced FFT bin ranges for 24 perceptual bands (38Hz -> 10500Hz)
                    int[] binStart = new int[BANDS];
                    int[] binEnd = new int[BANDS];
                    double minFreq = 38.0;
                    double maxFreq = Math.Min(10500.0, sampleRate * 0.45);
                    for (int b = 0; b < BANDS; b++)
                    {
                        double f0 = minFreq * Math.Pow(maxFreq / minFreq, (double)b / BANDS);
                        double f1 = minFreq * Math.Pow(maxFreq / minFreq, (double)(b + 1) / BANDS);
                        int i0 = Math.Max(1, (int)Math.Floor(f0 * FFT_SIZE / sampleRate));
                        int i1 = Math.Min(FFT_SIZE / 2 - 1, Math.Max(i0, (int)Math.Ceiling(f1 * FFT_SIZE / sampleRate)));
                        binStart[b] = i0;
                        binEnd[b] = i1;
                    }

                    int deviceCheckTick = Environment.TickCount;
                    byte[] rawBuf = new byte[65536];

                    while (!stopRequested && activeFlag && (parent == null || !parent.HasExited))
                    {
                        // Check every 2.5s if user switched output device (e.g. speakers -> headphones)
                        if (unchecked(Environment.TickCount - deviceCheckTick) > 2500)
                        {
                            deviceCheckTick = Environment.TickCount;
                            IMMDevice probe = null;
                            try
                            {
                                if (enumerator.GetDefaultAudioEndpoint(0, 1, out probe) == 0 && probe != null)
                                {
                                    string newId;
                                    probe.GetId(out newId);
                                    if (!string.Equals(newId, currentDevId, StringComparison.OrdinalIgnoreCase))
                                    {
                                        break; // Re-initialize on the new default playback device
                                    }
                                }
                            }
                            finally
                            {
                                if (probe != null) Marshal.ReleaseComObject(probe);
                            }
                        }

                        bool gotSignal = false;
                        uint packetFrames = 0;
                        if (capture.GetNextPacketSize(out packetFrames) != 0) break;

                        while (packetFrames > 0)
                        {
                            IntPtr dataPtr;
                            uint framesAvail, flags;
                            ulong devPos, qpcPos;
                            int ghr = capture.GetBuffer(out dataPtr, out framesAvail, out flags, out devPos, out qpcPos);
                            if (ghr != 0) break;

                            try
                            {
                                int count = (int)framesAvail;
                                if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0 || dataPtr == IntPtr.Zero)
                                {
                                    for (int i = 0; i < count; i++)
                                    {
                                        ring[ringPos] = 0f;
                                        ringPos = (ringPos + 1) & (FFT_SIZE - 1);
                                    }
                                }
                                else
                                {
                                    int totalBytes = count * channels * bytesPerSample;
                                    if (rawBuf.Length < totalBytes) rawBuf = new byte[totalBytes];
                                    Marshal.Copy(dataPtr, rawBuf, 0, totalBytes);

                                    int stride = channels * bytesPerSample;
                                    for (int i = 0; i < count; i++)
                                    {
                                        float mono = 0f;
                                        int frameOffset = i * stride;
                                        if (isFloat && bits == 32)
                                        {
                                            for (int c = 0; c < channels; c++)
                                                mono += BitConverter.ToSingle(rawBuf, frameOffset + c * 4);
                                            mono /= channels;
                                        }
                                        else if (bits == 16)
                                        {
                                            for (int c = 0; c < channels; c++)
                                                mono += BitConverter.ToInt16(rawBuf, frameOffset + c * 2) / 32768f;
                                            mono /= channels;
                                        }
                                        if (Math.Abs(mono) > 0.00025f) gotSignal = true;
                                        ring[ringPos] = mono;
                                        ringPos = (ringPos + 1) & (FFT_SIZE - 1);
                                    }
                                }
                            }
                            finally
                            {
                                capture.ReleaseBuffer(framesAvail);
                            }

                            if (capture.GetNextPacketSize(out packetFrames) != 0) break;
                        }

                        if (!gotSignal)
                        {
                            silentFrames++;
                            // Smoothly decay ring & output to zero, then idle cleanly until audio resumes
                            smoothVol *= 0.80;
                            smoothBass *= 0.78;
                            bool anyLeft = smoothVol > 0.004 || smoothBass > 0.004;
                            for (int b = 0; b < BANDS; b++)
                            {
                                smoothBands[b] *= 0.78;
                                if (smoothBands[b] > 0.004) anyLeft = true;
                                else smoothBands[b] = 0;
                            }
                            if (anyLeft || silentFrames <= 6)
                            {
                                EmitFrame(sb, smoothVol, smoothBass, smoothBands);
                            }
                            else if (silentFrames == 7)
                            {
                                // Emit one clean final zero frame so renderer settles completely flat
                                Array.Clear(smoothBands, 0, BANDS);
                                EmitFrame(sb, 0, 0, smoothBands);
                            }
                            Thread.Sleep(silentFrames > 40 ? 90 : 20);
                            continue;
                        }

                        silentFrames = 0;
                        double sumSq = 0;
                        for (int i = 0; i < FFT_SIZE; i++)
                        {
                            double s = ring[(ringPos + i) & (FFT_SIZE - 1)];
                            sumSq += s * s;
                            re[i] = s * hann[i];
                            im[i] = 0.0;
                        }

                        double rms = Math.Sqrt(sumSq / FFT_SIZE);
                        double targetVol = Math.Min(1.0, Math.Pow(rms * 3.8, 0.72));

                        FftInPlace(re, im);

                        double bassAcc = 0;
                        for (int b = 0; b < BANDS; b++)
                        {
                            double peak = 0;
                            double avg = 0;
                            int n = 0;
                            for (int k = binStart[b]; k <= binEnd[b]; k++)
                            {
                                double mag = Math.Sqrt(re[k] * re[k] + im[k] * im[k]) / (FFT_SIZE * 0.25);
                                if (mag > peak) peak = mag;
                                avg += mag;
                                n++;
                            }
                            double raw = n > 0 ? (peak * 0.65 + (avg / n) * 0.35) : 0;
                            // Mild high-frequency lift so treble melody dances nicely alongside bass
                            double tilt = 1.0 + (b / (double)BANDS) * 0.85;
                            double norm = Math.Min(1.0, Math.Log10(1.0 + raw * 11.5 * tilt) / 1.15);
                            if (b < 4) bassAcc += norm;
                            double alpha = norm > smoothBands[b] ? 0.56 : 0.24;
                            smoothBands[b] += (norm - smoothBands[b]) * alpha;
                        }

                        double targetBass = Math.Min(1.0, bassAcc / 3.4);
                        smoothVol += (targetVol - smoothVol) * (targetVol > smoothVol ? 0.52 : 0.22);
                        smoothBass += (targetBass - smoothBass) * (targetBass > smoothBass ? 0.58 : 0.20);

                        EmitFrame(sb, smoothVol, smoothBass, smoothBands);
                        Thread.Sleep(16);
                    }
                }
                catch
                {
                    if (selfTest) return 1;
                    Thread.Sleep(1500);
                }
                finally
                {
                    if (client != null) { try { client.Stop(); } catch { } }
                    if (fmtPtr != IntPtr.Zero) Marshal.FreeCoTaskMem(fmtPtr);
                    if (capture != null) Marshal.ReleaseComObject(capture);
                    if (client != null) Marshal.ReleaseComObject(client);
                    if (device != null) Marshal.ReleaseComObject(device);
                    if (enumerator != null) Marshal.ReleaseComObject(enumerator);
                }
            }
        }
        finally
        {
            if (parent != null) parent.Dispose();
        }
        return 0;
    }

    private static void EmitFrame(StringBuilder sb, double vol, double bass, double[] bands)
    {
        sb.Clear();
        sb.Append('A').Append('\t');
        sb.Append((int)Math.Round(vol * 1000.0)).Append('\t');
        sb.Append((int)Math.Round(bass * 1000.0)).Append('\t');
        for (int i = 0; i < bands.Length; i++)
        {
            if (i > 0) sb.Append(',');
            sb.Append((int)Math.Round(bands[i] * 1000.0));
        }
        string outStr = sb.ToString();
        var fn = emitLine;
        if (fn != null) { fn(outStr); return; }
        Console.WriteLine(outStr);
        Console.Out.Flush();
    }

    // Fast iterative Radix-2 Cooley-Tukey FFT (FFT_SIZE = 1024)
    private static void FftInPlace(double[] re, double[] im)
    {
        int n = re.Length;
        for (int i = 1, j = 0; i < n; i++)
        {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j)
            {
                double tr = re[i]; re[i] = re[j]; re[j] = tr;
                double ti = im[i]; im[i] = im[j]; im[j] = ti;
            }
        }
        for (int len = 2; len <= n; len <<= 1)
        {
            double ang = -2.0 * Math.PI / len;
            double wlenRe = Math.Cos(ang);
            double wlenIm = Math.Sin(ang);
            int half = len >> 1;
            for (int i = 0; i < n; i += len)
            {
                double wRe = 1.0, wIm = 0.0;
                for (int j = 0; j < half; j++)
                {
                    int u = i + j;
                    int v = u + half;
                    double vRe = re[v] * wRe - im[v] * wIm;
                    double vIm = re[v] * wIm + im[v] * wRe;
                    re[v] = re[u] - vRe;
                    im[v] = im[u] - vIm;
                    re[u] += vRe;
                    im[u] += vIm;
                    double nextRe = wRe * wlenRe - wIm * wlenIm;
                    wIm = wRe * wlenIm + wIm * wlenRe;
                    wRe = nextRe;
                }
            }
        }
    }
}
