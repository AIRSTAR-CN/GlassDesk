using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;

// Read-only snapshot for the opening animation. Keep the UIA calls in a
// separate process so the caller can time out if Explorer is unresponsive.
internal static class DesktopPositions
{
    private delegate bool WindowVisitor(IntPtr window, IntPtr context);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(WindowVisitor visitor, IntPtr context);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string type, string title);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr window);

    private static IntPtr FindIconList()
    {
        IntPtr list = IntPtr.Zero;
        var className = new StringBuilder(64);
        EnumWindows(delegate(IntPtr host, IntPtr unused)
        {
            if (GetClassName(host, className, className.Capacity) == 0) return true;
            string name = className.ToString();
            if (name != "Progman" && name != "WorkerW") return true;
            IntPtr view = FindWindowEx(host, IntPtr.Zero, "SHELLDLL_DefView", null);
            if (view == IntPtr.Zero) return true;
            IntPtr child = FindWindowEx(view, IntPtr.Zero, "SysListView32", null);
            if (child == IntPtr.Zero || !IsWindowVisible(child)) return true;
            list = child;
            return false;
        }, IntPtr.Zero);
        return list;
    }

    private static List<object> Snapshot()
    {
        var result = new List<object>();
        IntPtr handle = FindIconList();
        if (handle == IntPtr.Zero) return result;

        var list = AutomationElement.FromHandle(handle);
        double scale = Math.Max(1.0, GetDpiForWindow(handle) / 96.0);
        // Read all visible rows in a single cache request. Depending on the
        // Explorer provider, the icon itself may also be exposed as an Image.
        var cache = new CacheRequest {
            TreeScope = TreeScope.Element | TreeScope.Children,
            AutomationElementMode = AutomationElementMode.None
        };
        cache.Add(AutomationElement.NameProperty);
        cache.Add(AutomationElement.BoundingRectangleProperty);
        cache.Add(AutomationElement.ControlTypeProperty);
        cache.Add(AutomationElement.IsOffscreenProperty);
        var rowFilter = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem);
        AutomationElementCollection items;
        using (cache.Activate()) items = list.FindAll(TreeScope.Children, rowFilter);
        foreach (AutomationElement item in items)
        {
            var row = item.Cached;
            var rect = row.BoundingRectangle;
            if (row.IsOffscreen || rect.IsEmpty || string.IsNullOrEmpty(row.Name)) continue;

            // Some providers expose a single rectangle including the caption.
            // Subtract an estimated caption height in that case only.
            double x = rect.Left + rect.Width / 2;
            double y = rect.Top + Math.Max(rect.Height / 4, (rect.Height - 19 * scale) / 2);
            var children = item.CachedChildren;
            if (children != null)
            {
                foreach (AutomationElement child in children)
                {
                    Rect icon = child.Cached.BoundingRectangle;
                    if (child.Cached.ControlType != ControlType.Image || icon.IsEmpty) continue;
                    x = icon.Left + icon.Width / 2;
                    y = icon.Top + icon.Height / 2;
                    break;
                }
            }
            result.Add(new { name = row.Name, x = (int)Math.Round(x), y = (int)Math.Round(y) });
        }
        return result;
    }

    [MTAThread]
    public static void Main()
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        try
        {
            SetProcessDpiAwarenessContext(new IntPtr(-4)); // per-monitor aware v2
            Console.WriteLine(new JavaScriptSerializer().Serialize(Snapshot()));
        }
        catch (Exception)
        {
            // A shell restart or inaccessible desktop should never block startup.
            Console.WriteLine("[]");
        }
    }
}
