// win-do native helper: monitors / window ops / UIA focus & property / wait / clipboard / mouse / idle.
// Compiled with the in-box .NET Framework csc; startup ~20-40ms, no PowerShell cold start.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

class WinNative
{
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }

    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hWnd, out RECT r);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int cmd);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int idx);
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);

    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr hWnd, ref POINT pt);
    [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr hWnd, POINT pt, uint flags);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    static string Esc(string s)
    {
        if (s == null) return "";
        StringBuilder b = new StringBuilder(s.Length + 8);
        foreach (char c in s)
        {
            switch (c)
            {
                case '\\': b.Append("\\\\"); break;
                case '"': b.Append("\\\""); break;
                case '\n': b.Append("\\n"); break;
                case '\r': b.Append("\\r"); break;
                case '\t': b.Append("\\t"); break;
                default:
                    if (c < 0x20) b.Append("\\u").Append(((int)c).ToString("x4"));
                    else b.Append(c);
                    break;
            }
        }
        return b.ToString();
    }

    static string Q(string s) { return "\"" + Esc(s) + "\""; }
    static string B(bool v) { return v ? "true" : "false"; }

    static IntPtr Hwnd(string s)
    {
        long v;
        if (!long.TryParse(s, out v)) throw new ArgumentException("bad hwnd: " + s);
        return new IntPtr(v);
    }

    static string BoundsJson(IntPtr h)
    {
        RECT r;
        if (!GetWindowRect(h, out r)) return "null";
        return "{\"x\":" + r.Left + ",\"y\":" + r.Top + ",\"width\":" + (r.Right - r.Left) + ",\"height\":" + (r.Bottom - r.Top) + "}";
    }

    static string WindowJson(IntPtr h)
    {
        return "{\"ok\":true,\"hwnd\":\"" + h.ToInt64() + "\",\"bounds\":" + BoundsJson(h)
            + ",\"visible\":" + B(IsWindowVisible(h)) + ",\"minimized\":" + B(IsIconic(h))
            + ",\"maximized\":" + B(IsZoomed(h)) + ",\"topmost\":" + B((GetWindowLong(h, -20) & 0x8) != 0) + "}";
    }

    static AutomationElement FindElement(IntPtr h, string query)
    {
        if (string.IsNullOrEmpty(query)) throw new ArgumentException("elementName required");
        AutomationElement root = AutomationElement.FromHandle(h);
        if (root == null) return null;
        List<AutomationElement> hits = new List<AutomationElement>();
        try
        {
            var byName = new PropertyCondition(AutomationElement.NameProperty, query);
            var c1 = new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Window), byName);
            // First pass: exact Name matches, then exact AutomationId matches.
            AutomationElementCollection col = root.FindAll(TreeScope.Descendants, byName);
            foreach (AutomationElement e in col) hits.Add(e);
            if (hits.Count == 0)
            {
                var byId = new PropertyCondition(AutomationElement.AutomationIdProperty, query);
                col = root.FindAll(TreeScope.Descendants, byId);
                foreach (AutomationElement e in col) hits.Add(e);
            }
            if (hits.Count == 0)
            {
                // Case-insensitive fallback over names & automation ids.
                col = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
                foreach (AutomationElement e in col)
                {
                    try
                    {
                        string n = e.Current.Name ?? "";
                        string id = e.Current.AutomationId ?? "";
                        if (string.Equals(n, query, StringComparison.OrdinalIgnoreCase)
                            || string.Equals(id, query, StringComparison.OrdinalIgnoreCase)) hits.Add(e);
                    }
                    catch { }
                }
            }
        }
        catch { }
        if (hits.Count == 0) return null;
        if (hits.Count > 1) throw new InvalidOperationException("ambiguous_target: " + hits.Count + " elements answer to '" + query + "'");
        return hits[0];
    }

    static string PatternsOf(AutomationElement el)
    {
        List<string> k = new List<string>();
        object obj = null;
        try { if (el.TryGetCurrentPattern(ValuePattern.Pattern, out obj)) k.Add("value"); } catch { }
        try { if (el.TryGetCurrentPattern(InvokePattern.Pattern, out obj)) k.Add("invoke"); } catch { }
        try { if (el.TryGetCurrentPattern(TogglePattern.Pattern, out obj)) k.Add("toggle"); } catch { }
        try { if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out obj)) k.Add("select"); } catch { }
        try { if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out obj)) k.Add("expand"); } catch { }
        try { if (el.TryGetCurrentPattern(ScrollPattern.Pattern, out obj)) k.Add("scroll"); } catch { }
        try { if (el.TryGetCurrentPattern(WindowPattern.Pattern, out obj)) k.Add("window"); } catch { }
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < k.Count; i++) { if (i > 0) b.Append(","); b.Append(Q(k[i])); }
        return b.Append("]").ToString();
    }

    static string ReadProperty(AutomationElement el, string prop)
    {
        string p = (prop ?? "value").ToLowerInvariant();
        switch (p)
        {
            case "value":
                {
                    object obj = null;
                    if (el.TryGetCurrentPattern(ValuePattern.Pattern, out obj))
                        return Q(((ValuePattern)obj).Current.Value);
                    return "null";
                }
            case "bounds":
                {
                    var r = el.Current.BoundingRectangle;
                    if (r.IsEmpty) return "null";
                    return "{\"left\":" + (int)Math.Round(r.Left) + ",\"top\":" + (int)Math.Round(r.Top)
                        + ",\"right\":" + (int)Math.Round(r.Right) + ",\"bottom\":" + (int)Math.Round(r.Bottom)
                        + ",\"width\":" + (int)Math.Round(r.Width) + ",\"height\":" + (int)Math.Round(r.Height) + "}";
                }
            case "name": return Q(el.Current.Name);
            case "enabled": return B(el.Current.IsEnabled);
            case "offscreen": return B(el.Current.IsOffscreen);
            case "automationid": return Q(el.Current.AutomationId);
            case "controltype": return Q((el.Current.ControlType.ProgrammaticName ?? "").Replace("ControlType.", ""));
            case "patterns": return PatternsOf(el);
            case "toggle":
                {
                    object obj = null;
                    if (el.TryGetCurrentPattern(TogglePattern.Pattern, out obj))
                        return Q(((TogglePattern)obj).Current.ToggleState.ToString());
                    return "null";
                }
            case "selected":
                {
                    object obj = null;
                    if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out obj))
                        return B(((SelectionItemPattern)obj).Current.IsSelected);
                    return "null";
                }
            default: throw new ArgumentException("invalid_argument: unknown property '" + prop + "'");
        }
    }

    static string HandleGet(string[] a)
    {
        try
        {
            IntPtr h = Hwnd(a[0]);
            string prop = a.Length > 1 ? a[1] : "value";
            string q = a.Length > 2 ? a[2] : "";
            AutomationElement el = FindElement(h, q);
            if (el == null) return "{\"ok\":false,\"code\":\"unreachable\",\"error\":\"no element named '" + Esc(q) + "'\"}";
            string val = ReadProperty(el, prop);
            string note = "";
            if (prop.ToLowerInvariant() == "value" && val == "null")
                note = "this control exposes no ValuePattern, so it has no value to read; try property=name, enabled, patterns or bounds";
            return "{\"ok\":true,\"property\":" + Q(prop.ToLowerInvariant()) + ",\"value\":" + val
                + (note.Length > 0 ? ",\"note\":" + Q(note) : "") + ",\"resolvedBy\":" + Q("name=" + q) + "}";
        }
        catch (Exception ex)
        {
            string m = ex.Message ?? "";
            bool amb = m.StartsWith("ambiguous_target");
            return "{\"ok\":false,\"code\":\"" + (amb ? "ambiguous_target" : m.StartsWith("invalid_argument") ? "invalid_argument" : "uia_probe_failed") + "\",\"error\":" + Q(m) + "}";
        }
    }

    static string HandleFocus(string[] a)
    {
        try
        {
            IntPtr h = Hwnd(a[0]);
            AutomationElement el = FindElement(h, a.Length > 1 ? a[1] : "");
            if (el == null) return "{\"ok\":false,\"code\":\"unreachable\",\"error\":\"element not found\"}";
            try { el.SetFocus(); }
            catch
            {
                object obj = null;
                if (el.TryGetCurrentPattern(InvokePattern.Pattern, out obj)) { }
                return "{\"ok\":false,\"code\":\"action_failed\",\"error\":\"SetFocus failed\"}";
            }
            bool hasFocus = false;
            try { hasFocus = el.Current.HasKeyboardFocus; } catch { }
            return "{\"ok\":true,\"focused\":" + B(hasFocus) + ",\"element\":{\"name\":" + Q(el.Current.Name) + ",\"controlType\":" + Q((el.Current.ControlType.ProgrammaticName ?? "").Replace("ControlType.", "")) + ",\"automationId\":" + Q(el.Current.AutomationId) + "}}";
        }
        catch (Exception ex)
        {
            string m = ex.Message ?? "";
            return "{\"ok\":false,\"code\":\"" + (m.StartsWith("ambiguous_target") ? "ambiguous_target" : "action_failed") + "\",\"error\":" + Q(m) + "}";
        }
    }

    static string HandleWaitElement(string[] a)
    {
        try
        {
            IntPtr h = Hwnd(a[0]);
            string q = a[1];
            string state = a.Length > 2 ? a[2] : "exists";
            int timeout = a.Length > 3 ? int.Parse(a[3]) : 3000;
            var sw = System.Diagnostics.Stopwatch.StartNew();
            int polls = 0;
            while (true)
            {
                polls++;
                try
                {
                    AutomationElement el = FindElement(h, q);
                    if (el != null)
                    {
                        bool enabled = true;
                        try { enabled = el.Current.IsEnabled; } catch { }
                        if (state != "enabled" || enabled)
                            return "{\"ok\":true,\"found\":true,\"enabled\":" + B(enabled) + ",\"polls\":" + polls + ",\"elapsedMs\":" + sw.ElapsedMilliseconds + "}";
                    }
                }
                catch (InvalidOperationException) { throw; }
                catch { }
                if (sw.ElapsedMilliseconds >= timeout)
                    return "{\"ok\":false,\"code\":\"timeout\",\"detail\":\"timeout\",\"polls\":" + polls + ",\"elapsedMs\":" + sw.ElapsedMilliseconds + "}";
                Thread.Sleep(50);
            }
        }
        catch (Exception ex)
        {
            string m = ex.Message ?? "";
            return "{\"ok\":false,\"code\":\"" + (m.StartsWith("ambiguous_target") ? "ambiguous_target" : "action_failed") + "\",\"error\":" + Q(m) + "}";
        }
    }

    static string HandleWindow(string[] a)
    {
        try
        {
            string op = a[0].ToLowerInvariant();
            IntPtr h = Hwnd(a[1]);
            if (!IsWindow(h)) return "{\"ok\":false,\"code\":\"window_unavailable\",\"error\":\"window no longer exists\"}";
            if (op == "min" || op == "minimize") { ShowWindow(h, 6); }
            else if (op == "rest" || op == "restore") { ShowWindow(h, 9); }
            else if (op == "max" || op == "maximize") { ShowWindow(h, 3); }
            else if (op == "max" || op == "maximize") { ShowWindow(h, 3); }
            else if (op == "move")
            {
                RECT r; GetWindowRect(h, out r);
                int x = int.Parse(a[2]), y = int.Parse(a[3]);
                SetWindowPos(h, IntPtr.Zero, x, y, r.Right - r.Left, r.Bottom - r.Top, 0x0004 | 0x0010);
            }
            else if (op == "resize")
            {
                RECT r; GetWindowRect(h, out r);
                int w = Math.Max(1, int.Parse(a[2])), hh = Math.Max(1, int.Parse(a[3]));
                SetWindowPos(h, IntPtr.Zero, r.Left, r.Top, w, hh, 0x0004 | 0x0010);
            }
            else if (op == "topmost")
            {
                bool on = a.Length > 2 && (a[2] == "1" || a[2].ToLowerInvariant() == "true" || a[2].ToLowerInvariant() == "on");
                SetWindowPos(h, on ? new IntPtr(-1) : new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
            }
            else if (op == "get") { return WindowJson(h); }
            else return "{\"ok\":false,\"code\":\"invalid_argument\",\"error\":\"unknown window op\"}";
            Thread.Sleep(40);
            return WindowJson(h);
        }
        catch (Exception ex)
        {
            return "{\"ok\":false,\"code\":\"action_failed\",\"error\":" + Q(ex.Message) + "}";
        }
    }

    static string MonitorsJson()
    {
        StringBuilder b = new StringBuilder("[");
        Screen[] ss = Screen.AllScreens;
        for (int i = 0; i < ss.Length; i++)
        {
            Screen s = ss[i];
            if (i > 0) b.Append(",");
            b.Append("{\"id\":").Append(i).Append(",\"deviceName\":").Append(Q(s.DeviceName))
             .Append(",\"primary\":").Append(B(s.Primary))
             .Append(",\"bounds\":{\"x\":").Append(s.Bounds.X).Append(",\"y\":").Append(s.Bounds.Y)
             .Append(",\"width\":").Append(s.Bounds.Width).Append(",\"height\":").Append(s.Bounds.Height).Append("}")
             .Append(",\"workingArea\":{\"x\":").Append(s.WorkingArea.X).Append(",\"y\":").Append(s.WorkingArea.Y)
             .Append(",\"width\":").Append(s.WorkingArea.Width).Append(",\"height\":").Append(s.WorkingArea.Height).Append("}}");
        }
        return b.Append("]").ToString();
    }

    static string HandleScreenCap(string[] a)
    {
        try
        {
            string outPath = a[0];
            int maxW = a.Length > 1 ? int.Parse(a[1]) : 0;
            int maxE = a.Length > 2 ? int.Parse(a[2]) : 0;
            Rectangle full = SystemInformation.VirtualScreen;
            using (Bitmap bmp = new Bitmap(full.Width, full.Height))
            {
                using (Graphics g = Graphics.FromImage(bmp)) g.CopyFromScreen(full.Left, full.Top, 0, 0, full.Size);
                SaveProcessed(bmp, outPath, 0, 0, full.Width, full.Height, maxW, maxE, full.Left, full.Top);
            }
            return ImageResult(outPath, full.Left, full.Top, full.Width, full.Height, maxW, maxE);
        }
        catch (Exception ex) { return "{\"ok\":false,\"code\":\"action_failed\",\"error\":" + Q(ex.Message) + "}"; }
    }

    static string HandlePrintShot(string[] a)
    {
        try
        {
            IntPtr h = Hwnd(a[0]);
            string outPath = a[1];
            int maxW = a.Length > 2 ? int.Parse(a[2]) : 0;
            int maxE = a.Length > 3 ? int.Parse(a[3]) : 0;
            RECT r;
            if (!GetWindowRect(h, out r)) return "{\"ok\":false,\"code\":\"window_unavailable\",\"error\":\"GetWindowRect failed\"}";
            int w = Math.Max(1, r.Right - r.Left), ht = Math.Max(1, r.Bottom - r.Top);
            using (Bitmap bmp = new Bitmap(w, ht))
            {
                bool pw;
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    IntPtr hdc = g.GetHdc();
                    try { pw = PrintWindow(h, hdc, 2); } finally { g.ReleaseHdc(hdc); }
                    if (!pw)
                    {
                        IntPtr hdc2 = g.GetHdc();
                        try { pw = PrintWindow(h, hdc2, 0); } finally { g.ReleaseHdc(hdc2); }
                    }
                }
                if (!pw) return "{\"ok\":false,\"code\":\"action_failed\",\"error\":\"PrintWindow failed\"}";
                SaveProcessed(bmp, outPath, 0, 0, w, ht, maxW, maxE, 0, 0);
            }
            return ImageResult(outPath, 0, 0, w, ht, maxW, maxE);
        }
        catch (Exception ex) { return "{\"ok\":false,\"code\":\"action_failed\",\"error\":" + Q(ex.Message) + "}"; }
    }

    static void SaveProcessed(Bitmap src, string outPath, int cx, int cy, int cw, int ch, int maxW, int maxE, int originX, int originY)
    {
        cx = Math.Max(0, Math.Min(cx, src.Width));
        cy = Math.Max(0, Math.Min(cy, src.Height));
        cw = Math.Max(1, Math.Min(cw, src.Width - cx));
        ch = Math.Max(1, Math.Min(ch, src.Height - cy));
        using (Bitmap crop = src.Clone(new Rectangle(cx, cy, cw, ch), System.Drawing.Imaging.PixelFormat.Format32bppArgb))
        {
            double scale = 1.0;
            if (maxW > 0 && crop.Width > maxW) scale = Math.Min(scale, (double)maxW / crop.Width);
            if (maxE > 0 && Math.Max(crop.Width, crop.Height) * scale > maxE) scale = Math.Min(scale, (double)maxE / Math.Max(crop.Width, crop.Height));
            int ow = Math.Max(1, (int)Math.Round(crop.Width * scale));
            int oh = Math.Max(1, (int)Math.Round(crop.Height * scale));
            using (Bitmap final = scale < 1.0 ? new Bitmap(crop, ow, oh) : null)
            {
                if (final != null) final.Save(outPath, ImageFormat.Png);
                else crop.Save(outPath, ImageFormat.Png);
            }
        }
    }

    static string ImageResult(string outPath, int ox, int oy, int srcW, int srcH, int maxW, int maxE)
    {
        using (Image img = Image.FromFile(outPath))
        {
            double scale = (double)img.Width / Math.Max(1, srcW);
            return "{\"ok\":true,\"path\":" + Q(outPath) + ",\"width\":" + img.Width + ",\"height\":" + img.Height
                + ",\"sourceWidth\":" + srcW + ",\"sourceHeight\":" + srcH
                + ",\"scale\":" + scale.ToString(System.Globalization.CultureInfo.InvariantCulture)
                + ",\"originX\":" + ox + ",\"originY\":" + oy + "}";
        }
    }

    static string HandleImg(string[] a)
    {
        try
        {
            string inPath = a[0], outPath = a[1];
            int cx = a.Length > 2 ? int.Parse(a[2]) : 0;
            int cy = a.Length > 3 ? int.Parse(a[3]) : 0;
            int cw = a.Length > 4 ? int.Parse(a[4]) : 0;
            int ch = a.Length > 5 ? int.Parse(a[5]) : 0;
            int maxW = a.Length > 6 ? int.Parse(a[6]) : 0;
            int maxE = a.Length > 7 ? int.Parse(a[7]) : 0;
            using (Bitmap src = new Bitmap(inPath))
            {
                if (cw <= 0) cw = src.Width; if (ch <= 0) ch = src.Height;
                SaveProcessed(src, outPath, cx, cy, cw, ch, maxW, maxE, 0, 0);
                using (Image img = Image.FromFile(outPath))
                {
                    double scale = (double)img.Width / Math.Max(1, cw);
                    return "{\"ok\":true,\"path\":" + Q(outPath) + ",\"width\":" + img.Width + ",\"height\":" + img.Height
                        + ",\"scale\":" + scale.ToString(System.Globalization.CultureInfo.InvariantCulture)
                        + ",\"originX\":" + cx + ",\"originY\":" + cy + ",\"sourceWidth\":" + cw + ",\"sourceHeight\":" + ch + "}";
                }
            }
        }
        catch (Exception ex) { return "{\"ok\":false,\"code\":\"action_failed\",\"error\":" + Q(ex.Message) + "}"; }
    }

    static string HandleMouse(string[] a)
    {
        try
        {
            string op = a[0].ToLowerInvariant();
            string btn = a.Length > 1 ? a[1].ToLowerInvariant() : "left";
            uint downFlag, upFlag;
            if (btn == "right") { downFlag = 0x0008; upFlag = 0x0010; }
            else if (btn == "middle") { downFlag = 0x0020; upFlag = 0x0040; }
            else { downFlag = 0x0002; upFlag = 0x0004; }
            if (op == "down") mouse_event(downFlag, 0, 0, 0, UIntPtr.Zero);
            else if (op == "up") mouse_event(upFlag, 0, 0, 0, UIntPtr.Zero);
            else return "{\"ok\":false,\"code\":\"invalid_argument\",\"error\":\"mouse op must be down|up\"}";
            return "{\"ok\":true,\"direction\":" + Q(op) + ",\"mouseButton\":" + Q(btn) + "}";
        }
        catch (Exception ex) { return "{\"ok\":false,\"code\":\"mouse_inject_unavailable\",\"error\":" + Q(ex.Message) + "}"; }
    }

    // 真实滚轮（L1 真键鼠/完全仿人类）：移动系统光标到目标点并发送系统鼠标滚轮事件。
    // 与 bgscroll 相反：这是真正会占用用户鼠标的输入，必须经策略门显式 takeover:true 才调用。
    static string HandleRealWheel(string[] a)
    {
        try
        {
            if (a.Length < 4) return "{\"ok\":false,\"code\":\"invalid_argument\",\"error\":\"realwheel needs sx sy dy dx\"}";
            int sx = 0, sy = 0;
            int.TryParse(a[0], out sx); int.TryParse(a[1], out sy);
            double dy = 0, dx = 0;
            double.TryParse(a[2], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out dy);
            double.TryParse(a[3], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out dx);
            // API 约定 deltaLinesY 正数=向下滚；Win32 MOUSEEVENTF_WHEEL 正 delta=向上滚，故取反
            int wdy = -(int)Math.Round(dy * 120.0);
            int wdx = (int)Math.Round(dx * 120.0);
            if (dy != 0.0 && wdy == 0) wdy = dy > 0 ? -120 : 120;
            if (dx != 0.0 && wdx == 0) wdx = dx > 0 ? 120 : -120;
            bool moved = SetCursorPos(sx, sy);
            if (wdy != 0) mouse_event(0x0800, 0, 0, unchecked((uint)wdy), UIntPtr.Zero);
            if (wdx != 0) mouse_event(0x01000, 0, 0, unchecked((uint)wdx), UIntPtr.Zero);
            return "{\"ok\":true,\"moved\":" + B(moved) + ",\"x\":" + sx + ",\"y\":" + sy + ",\"wheelY\":" + wdy + ",\"wheelX\":" + wdx + "}";
        }
        catch (Exception ex) { return "{\"ok\":false,\"code\":\"mouse_inject_unavailable\",\"error\":" + Q(ex.Message) + "}"; }
    }

    // 后台滚轮：PostMessage WM_MOUSEWHEEL / WM_MOUSEHWHEEL 给目标窗口（光标点处最深子窗口），
    // 不调用 SetForegroundWindow、不移动真实鼠标、不发系统输入，前台窗口不受影响。
    static string HandleBgScroll(string[] a)
    {
        try
        {
            if (a.Length < 5) return "{\"ok\":false,\"code\":\"invalid_argument\",\"error\":\"bgscroll needs hwnd sx sy dy dx\"}";
            IntPtr h = Hwnd(a[0]);
            if (h == IntPtr.Zero || !IsWindow(h)) return "{\"ok\":false,\"code\":\"window_unavailable\",\"error\":\"invalid hwnd\"}";
            int sx = 0, sy = 0;
            int.TryParse(a[1], out sx); int.TryParse(a[2], out sy);
            double dy = 0, dx = 0;
            double.TryParse(a[3], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out dy);
            double.TryParse(a[4], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out dx);
            IntPtr target = h;
            for (int depth = 0; depth < 16; depth++)
            {
                POINT cp; cp.X = sx; cp.Y = sy;
                if (!ScreenToClient(target, ref cp)) break;
                IntPtr child = ChildWindowFromPointEx(target, cp, 0x1 | 0x2 | 0x4);
                if (child == IntPtr.Zero || child == target) break;
                target = child;
            }
            // API 约定 deltaLinesY 正数=向下滚；Win32 WM_MOUSEWHEEL 正 delta=向上滚，故取反
            int wdy = -(int)Math.Round(dy * 120.0);
            int wdx = (int)Math.Round(dx * 120.0);
            if (dy != 0.0 && wdy == 0) wdy = dy > 0 ? -120 : 120;
            if (dx != 0.0 && wdx == 0) wdx = dx > 0 ? 120 : -120;
            IntPtr lparam = (IntPtr)(((sy & 0xFFFF) << 16) | (sx & 0xFFFF));
            bool ok = true; int sent = 0;
            if (wdy != 0)
            {
                IntPtr wp = (IntPtr)((int)((wdy & 0xFFFF) << 16));
                ok = PostMessage(target, 0x020A, wp, lparam) && ok;
                sent++;
            }
            if (wdx != 0)
            {
                IntPtr wp = (IntPtr)((int)((wdx & 0xFFFF) << 16));
                ok = PostMessage(target, 0x020E, wp, lparam) && ok;
                sent++;
            }
            return "{\"ok\":" + B(ok) + ",\"sent\":" + sent + ",\"target\":\"" + target.ToInt64() + "\",\"wheelY\":" + wdy + ",\"wheelX\":" + wdx + "}";
        }
        catch (Exception ex) { return "{\"ok\":false,\"code\":\"action_failed\",\"error\":" + Q(ex.Message) + "}"; }
    }

    // Read the main document text through UI Automation (TextPattern) - no keyboard,
    // no selection, no clipboard. Sends nothing to any foreground window.
    static string HandleDocText(string[] a)
    {
        try
        {
            IntPtr h = Hwnd(a[0]);
            int max = 200000;
            if (a.Length > 1) int.TryParse(a[1], out max);
            if (max <= 0) max = 200000;
            string best = null;
            string bestType = "";
            for (int attempt = 0; attempt < 2 && best == null; attempt++)
            {
                AutomationElement root = AutomationElement.FromHandle(h);
                if (root == null) return "{\"ok\":false,\"code\":\"window_unavailable\",\"error\":\"no automation element for hwnd\"}";
                List<AutomationElement> cands = new List<AutomationElement>();
                try
                {
                    AutomationElementCollection docs = root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
                    foreach (AutomationElement e in docs) cands.Add(e);
                }
                catch { }
                if (cands.Count == 0) cands.Add(root);
                foreach (AutomationElement el in cands)
                {
                    try
                    {
                        object p;
                        if (!el.TryGetCurrentPattern(TextPattern.Pattern, out p)) continue;
                        TextPattern tp = (TextPattern)p;
                        string t = tp.DocumentRange.GetText(max);
                        if (t != null && (best == null || t.Length > best.Length))
                        {
                            best = t;
                            try { bestType = el.Current.ControlType.ProgrammaticName ?? ""; } catch { bestType = ""; }
                        }
                    }
                    catch { }
                }
                if (best == null) Thread.Sleep(350);
            }
            if (best == null) return "{\"ok\":false,\"code\":\"no_text\",\"error\":\"no TextPattern document in this window\"}";
            return "{\"ok\":true,\"source\":\"uia\",\"controlType\":" + Q(bestType) + ",\"length\":" + best.Length + ",\"text\":" + Q(best) + "}";
        }
        catch (Exception ex) { return "{\"ok\":false,\"code\":\"action_failed\",\"error\":" + Q(ex.Message) + "}"; }
    }

    [STAThread]
    static void Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "--serve")
        {
            // 常驻模式（桥维护一个长期子进程，按行收发，避免每次动作冷启动 .NET 进程）：
            // 请求行 = base64(UTF-8 参数) 用 TAB 连接（避免文本参数里的换行/制表符破坏帧界）；
            // 响应行 = 单行 JSON（与一次性命令行输出一致）。
            var utf8 = new UTF8Encoding(false);
            var reader = new StreamReader(Console.OpenStandardInput(), utf8);
            var writer = new StreamWriter(Console.OpenStandardOutput(), utf8);
            writer.AutoFlush = true;
            var realOut = Console.Out;
            string line;
            while ((line = reader.ReadLine()) != null)
            {
                if (line.Length == 0) continue;
                string[] enc = line.Split('\t');
                string[] parts = new string[enc.Length];
                for (int i = 0; i < enc.Length; i++)
                {
                    try { parts[i] = Encoding.UTF8.GetString(Convert.FromBase64String(enc[i])); }
                    catch { parts[i] = enc[i]; }
                }
                var sw = new StringWriter();
                Console.SetOut(sw);
                try { Exec(parts); }
                catch (Exception ex) { sw.Write("{\"ok\":false,\"code\":\"action_failed\",\"error\":" + Q(ex.Message) + "}"); }
                finally { Console.SetOut(realOut); }
                string outp = sw.ToString().TrimEnd('\r', '\n');
                if (outp.IndexOf('\n') >= 0 || outp.IndexOf('\r') >= 0) outp = outp.Replace("\r", "").Replace("\n", " ");
                writer.WriteLine(outp);
            }
            return;
        }
        Console.OutputEncoding = Encoding.UTF8;
        Exec(args);
    }

    static void Exec(string[] args)
    {
        if (args.Length == 0) { Console.WriteLine("{\"ok\":false,\"error\":\"no command\"}"); return; }
        string cmd = args[0].ToLowerInvariant();
        string[] rest = new string[Math.Max(0, args.Length - 1)];
        if (args.Length > 1) Array.Copy(args, 1, rest, 0, args.Length - 1);
        try
        {
            switch (cmd)
            {
                case "monitors": Console.WriteLine("{\"ok\":true,\"monitors\":" + MonitorsJson() + "}"); break;
                case "screencap": Console.WriteLine(HandleScreenCap(rest)); break;
                case "printshot": Console.WriteLine(HandlePrintShot(rest)); break;
                case "img": Console.WriteLine(HandleImg(rest)); break;
                case "window": Console.WriteLine(HandleWindow(rest)); break;
                case "focus": Console.WriteLine(HandleFocus(rest)); break;
                case "get": Console.WriteLine(HandleGet(rest)); break;
                case "waitel": Console.WriteLine(HandleWaitElement(rest)); break;
                case "mouse": Console.WriteLine(HandleMouse(rest)); break;
                case "doctext": Console.WriteLine(HandleDocText(rest)); break;
                case "bgscroll": Console.WriteLine(HandleBgScroll(rest)); break;
                case "realwheel": Console.WriteLine(HandleRealWheel(rest)); break;
                case "idle":
                    {
                        LASTINPUTINFO li = new LASTINPUTINFO(); li.cbSize = (uint)Marshal.SizeOf(li);
                        if (!GetLastInputInfo(ref li)) { Console.WriteLine("{\"ok\":false,\"error\":\"GetLastInputInfo failed\"}"); break; }
                        uint idle = (uint)Environment.TickCount - li.dwTime;
                        Console.WriteLine("{\"ok\":true,\"idleMs\":" + idle + "}");
                        break;
                    }
                case "clip":
                    {
                        string op = rest.Length > 0 ? rest[0].ToLowerInvariant() : "get";
                        if (op == "set")
                        {
                            string text = rest.Length > 1 ? rest[1] : "";
                            Clipboard.SetText(text);
                            Console.WriteLine("{\"ok\":true,\"op\":\"write\",\"length\":" + text.Length + "}");
                        }
                        else if (op == "setimage")
                        {
                            string imgPath = rest.Length > 1 ? rest[1] : "";
                            using (Image img = Image.FromFile(imgPath))
                            {
                                Clipboard.SetImage(img);
                                Console.WriteLine("{\"ok\":true,\"op\":\"write\",\"format\":\"image\",\"path\":" + Q(imgPath) + ",\"width\":" + img.Width + ",\"height\":" + img.Height + "}");
                            }
                        }
                        else if (op == "clear")
                        {
                            Clipboard.Clear();
                            Console.WriteLine("{\"ok\":true,\"op\":\"clear\"}");
                        }
                        else if (op == "get")
                        {
                            string fmt = rest.Length > 1 ? rest[1].ToLowerInvariant() : "text";
                            if (fmt == "image")
                            {
                                Image img = Clipboard.GetImage();
                                if (img == null) { Console.WriteLine("{\"ok\":true,\"format\":\"image\",\"present\":false}"); break; }
                                string outPath = rest.Length > 2 ? rest[2] : "";
                                if (outPath.Length == 0) outPath = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "windo-clip-" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + ".png");
                                img.Save(outPath, ImageFormat.Png);
                                Console.WriteLine("{\"ok\":true,\"format\":\"image\",\"present\":true,\"path\":" + Q(outPath) + ",\"width\":" + img.Width + ",\"height\":" + img.Height + "}");
                            }
                            else
                            {
                                string txt = Clipboard.ContainsText() ? Clipboard.GetText() : "";
                                // Report length + text (caller decides whether to surface contents; audited as length only).
                                Console.WriteLine("{\"ok\":true,\"format\":\"text\",\"length\":" + txt.Length + ",\"text\":" + Q(txt) + "}");
                            }
                        }
                        else Console.WriteLine("{\"ok\":false,\"code\":\"invalid_argument\",\"error\":\"clip op must be get|set|clear\"}");
                        break;
                    }
                case "activate":
                    {
                        IntPtr h = Hwnd(rest[0]);
                        bool ok = SetForegroundWindow(h);
                        Console.WriteLine("{\"ok\":" + B(ok) + ",\"hwnd\":\"" + h.ToInt64() + "\"}");
                        break;
                    }
                default: Console.WriteLine("{\"ok\":false,\"error\":\"unknown command\"}"); break;
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine("{\"ok\":false,\"code\":\"action_failed\",\"error\":" + Q(ex.Message) + "}");
        }
    }
}