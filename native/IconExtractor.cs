using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace GlassDeskNative
{
    internal static class Program
    {
        private const uint SPI_GETDESKWALLPAPER = 0x0073;
        private const int MAX_PATH = 260;

        [Flags]
        private enum SIIGBF : uint
        {
            SIIGBF_RESIZETOFIT = 0x00,
            SIIGBF_BIGGERSIZEOK = 0x01,
            SIIGBF_MEMORYONLY = 0x02,
            SIIGBF_ICONONLY = 0x04,
            SIIGBF_THUMBNAILONLY = 0x08,
            SIIGBF_INCACHEONLY = 0x10,
            SIIGBF_CROPTOSQUARE = 0x20,
            SIIGBF_SCALEUP = 0x100
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct SIZE
        {
            public int cx;
            public int cy;
            public SIZE(int x, int y) { cx = x; cy = y; }
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct BITMAP
        {
            public int bmType;
            public int bmWidth;
            public int bmHeight;
            public int bmWidthBytes;
            public short bmPlanes;
            public short bmBitsPixel;
            public IntPtr bmBits;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct BITMAPINFOHEADER
        {
            public uint biSize;
            public int biWidth;
            public int biHeight;
            public ushort biPlanes;
            public ushort biBitCount;
            public uint biCompression;
            public uint biSizeImage;
            public int biXPelsPerMeter;
            public int biYPelsPerMeter;
            public uint biClrUsed;
            public uint biClrImportant;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct BITMAPINFO
        {
            public BITMAPINFOHEADER bmiHeader;
            [MarshalAs(UnmanagedType.ByValArray, SizeConst = 1)]
            public uint[] bmiColors;
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b")]
        private interface IShellItemImageFactory
        {
            [PreserveSig]
            int GetImage(SIZE size, SIIGBF flags, out IntPtr phbm);
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
        private static extern int SHCreateItemFromParsingName(
            [MarshalAs(UnmanagedType.LPWStr)] string pszPath,
            IntPtr pbc,
            [In, MarshalAs(UnmanagedType.LPStruct)] Guid riid,
            [Out, MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv);

        [DllImport("gdi32.dll", SetLastError = true)]
        private static extern bool DeleteObject(IntPtr hObject);

        [DllImport("gdi32.dll", SetLastError = true)]
        private static extern int GetObject(IntPtr hgdiobj, int cbBuffer, out BITMAP lpvObject);

        [DllImport("user32.dll")]
        private static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        [DllImport("gdi32.dll")]
        private static extern int GetDIBits(
            IntPtr hdc,
            IntPtr hbmp,
            uint uStartScan,
            uint cScanLines,
            [Out] byte[] lpvBits,
            ref BITMAPINFO lpbi,
            uint uUsage);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool SystemParametersInfo(uint uiAction, uint uiParam, StringBuilder pvParam, uint fWinIni);

        private static readonly Guid IID_IShellItemImageFactory = new Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b");

        [STAThread]
        private static int Main(string[] args)
        {
            Console.InputEncoding = Encoding.UTF8;
            Console.OutputEncoding = Encoding.UTF8;

            if (args.Length > 0 && args[0] == "--wallpaper")
            {
                var sb = new StringBuilder(MAX_PATH * 4);
                if (SystemParametersInfo(SPI_GETDESKWALLPAPER, (uint)sb.Capacity, sb, 0))
                {
                    Console.WriteLine(sb.ToString());
                }
                return 0;
            }

            int size = 128;
            bool batch = false;
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--batch") batch = true;
                if (args[i] == "--size" && i + 1 < args.Length)
                {
                    int.TryParse(args[i + 1], out size);
                    if (size < 32) size = 32;
                    if (size > 256) size = 256;
                }
            }

            if (batch)
            {
                string line;
                while ((line = Console.ReadLine()) != null)
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    var parts = line.Split('\t');
                    if (parts.Length < 2) continue;
                    string src = parts[0].Trim();
                    string dst = parts[1].Trim();
                    bool ok = ExtractIconToPng(src, dst, size);
                    Console.WriteLine((ok ? "OK\t" : "ERR\t") + dst);
                }
                return 0;
            }

            if (args.Length >= 2)
            {
                bool ok = ExtractIconToPng(args[0], args[1], size);
                return ok ? 0 : 1;
            }

            return 0;
        }

        private static bool ExtractIconToPng(string path, string outputPng, int size)
        {
            IShellItemImageFactory factory = null;
            IntPtr hBitmap = IntPtr.Zero;
            try
            {
                int hr = SHCreateItemFromParsingName(path, IntPtr.Zero, IID_IShellItemImageFactory, out factory);
                if (hr != 0 || factory == null)
                {
                    return false;
                }

                var sz = new SIZE(size, size);
                // First try clean high-res icon; if it fails, allow thumbnail/general image.
                hr = factory.GetImage(sz, SIIGBF.SIIGBF_BIGGERSIZEOK | SIIGBF.SIIGBF_ICONONLY, out hBitmap);
                if (hr != 0 || hBitmap == IntPtr.Zero)
                {
                    hr = factory.GetImage(sz, SIIGBF.SIIGBF_BIGGERSIZEOK, out hBitmap);
                }
                if (hr != 0 || hBitmap == IntPtr.Zero)
                {
                    return false;
                }

                string dir = Path.GetDirectoryName(outputPng);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }

                using (Bitmap bmp = HBitmapToTransparentBitmap(hBitmap))
                {
                    if (bmp == null) return false;
                    bmp.Save(outputPng, ImageFormat.Png);
                    return true;
                }
            }
            catch
            {
                return false;
            }
            finally
            {
                if (hBitmap != IntPtr.Zero) DeleteObject(hBitmap);
                if (factory != null) Marshal.ReleaseComObject(factory);
            }
        }

        private static Bitmap HBitmapToTransparentBitmap(IntPtr hBitmap)
        {
            BITMAP bm;
            if (GetObject(hBitmap, Marshal.SizeOf(typeof(BITMAP)), out bm) == 0)
            {
                return Image.FromHbitmap(hBitmap);
            }

            int width = bm.bmWidth;
            int height = Math.Abs(bm.bmHeight);
            if (width <= 0 || height <= 0) return null;

            byte[] pixels = new byte[width * height * 4];
            var bmi = new BITMAPINFO();
            bmi.bmiHeader.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER));
            bmi.bmiHeader.biWidth = width;
            bmi.bmiHeader.biHeight = -height; // top-down
            bmi.bmiHeader.biPlanes = 1;
            bmi.bmiHeader.biBitCount = 32;
            bmi.bmiHeader.biCompression = 0; // BI_RGB
            bmi.bmiColors = new uint[1];

            IntPtr screenDc = GetDC(IntPtr.Zero);
            int lines;
            try
            {
                lines = GetDIBits(screenDc, hBitmap, 0, (uint)height, pixels, ref bmi, 0);
            }
            finally
            {
                ReleaseDC(IntPtr.Zero, screenDc);
            }

            if (lines == 0)
            {
                return Image.FromHbitmap(hBitmap);
            }

            bool hasAlpha = false;
            bool exceedsAlpha = false;
            for (int i = 0; i < pixels.Length; i += 4)
            {
                byte b = pixels[i];
                byte g = pixels[i + 1];
                byte r = pixels[i + 2];
                byte a = pixels[i + 3];
                if (a != 0) hasAlpha = true;
                if (r > a || g > a || b > a) exceedsAlpha = true;
            }

            if (!hasAlpha)
            {
                // Opaque 24/32bpp bitmap with zeroed alpha channel
                return Image.FromHbitmap(hBitmap);
            }

            // If all RGB <= A, treat as premultiplied PARGB (standard for Shell HBITMAPs);
            // otherwise straight ARGB.
            PixelFormat fmt = exceedsAlpha ? PixelFormat.Format32bppArgb : PixelFormat.Format32bppPArgb;
            var result = new Bitmap(width, height, fmt);
            var rect = new Rectangle(0, 0, width, height);
            BitmapData data = result.LockBits(rect, ImageLockMode.WriteOnly, fmt);
            try
            {
                int stride = data.Stride;
                int rowBytes = width * 4;
                if (stride == rowBytes)
                {
                    Marshal.Copy(pixels, 0, data.Scan0, pixels.Length);
                }
                else
                {
                    for (int y = 0; y < height; y++)
                    {
                        Marshal.Copy(pixels, y * rowBytes, IntPtr.Add(data.Scan0, y * stride), rowBytes);
                    }
                }
            }
            finally
            {
                result.UnlockBits(data);
            }

            return result;
        }
    }
}
