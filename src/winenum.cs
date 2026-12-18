using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;

class WinEnum
{
    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out RECT r, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out int val, int size);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int index);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int n);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hWnd, uint flags);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr hWnd, bool altTab);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool QueryFullProcessImageName(IntPtr h, uint flags, StringBuilder sb, ref uint size);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

    [StructLayout(LayoutKind.Sequential)]
    struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

    // 距离上一次真实键鼠输入过去了多少毫秒（用户是不是正在用电脑）
    static uint IdleMs()
    {
        LASTINPUTINFO lii = new LASTINPUTINFO();
        lii.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
        if (!GetLastInputInfo(ref lii)) return 0;
        return unchecked((uint)Environment.TickCount - lii.dwTime);
    }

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

    static string ExeOf(uint pid)
    {
        IntPtr h = OpenProcess(0x1000, false, pid);
        if (h == IntPtr.Zero) return "";
        try
        {
            StringBuilder sb = new StringBuilder(1024);
            uint len = (uint)sb.Capacity;
            if (QueryFullProcessImageName(h, 0, sb, ref len)) return sb.ToString();
            return "";
        }
        finally { CloseHandle(h); }
    }

    // pid -> command line (empty string when unavailable). Chromium PWA/app-mode
    // windows share the same exe as the browser, so the command line is the only
    // reliable way to tell a real browser window from an installed web app.
    static Dictionary<uint, string> cmdCache = new Dictionary<uint, string>();

    static string CmdlineOf(uint pid)
    {
        string c;
        if (cmdCache.TryGetValue(pid, out c)) return c;
        c = "";
        try
        {
            using (ManagementObjectSearcher s = new ManagementObjectSearcher("SELECT CommandLine FROM Win32_Process WHERE ProcessId=" + pid))
            using (ManagementObjectCollection col = s.Get())
            {
                foreach (ManagementBaseObject o in col)
                {
                    object v = o["CommandLine"];
                    if (v != null) c = v.ToString();
                    break;
                }
            }
        }
        catch { c = ""; }
        cmdCache[pid] = c;
        return c;
    }

    // browser = 真正的浏览器窗口；pwa = 应用模式/PWA 窗口；webview = WebView2 宿主
    // 窗口；app = 其它普通应用窗口。
    // 判据优先级：窗口标题里的产品名 > 进程命令行。Chromium 同一进程可能同时持有 PWA
    // 窗口和普通标签页窗口（Edge 把 --app-id 进程也用来开新标签页），所以进程级命令行
    // 只能当兜底，不能当唯一依据。
    static string KindOf(string exe, uint pid, string title)
    {
        string name = "";
        try { name = System.IO.Path.GetFileName(exe ?? "").ToLowerInvariant(); } catch { name = ""; }
        if (name == "msedgewebview2.exe") return "webview";
        bool chromium = name == "msedge.exe" || name == "chrome.exe" || name == "brave.exe" ||
                        name == "vivaldi.exe" || name == "opera.exe" || name == "thorium.exe";
        if (!chromium) return "app";
        // 标题判据：浏览器窗口标题一定带产品名（"… - 个人 - Microsoft Edge"）。标题里
        // 可能夹零宽字符，先归一化去掉空白与不可见字符。
        StringBuilder norm = new StringBuilder();
        foreach (char ch in (title ?? ""))
        {
            if (char.IsWhiteSpace(ch) || ch < 0x20 || ch == '\u200B' || ch == '\u200C' ||
                ch == '\u200D' || ch == '\uFEFF' || ch == '\u00A0' || ch == '\u2060') continue;
            norm.Append(ch);
        }
        string n2 = norm.ToString();
        if (n2.IndexOf("MicrosoftEdge", StringComparison.OrdinalIgnoreCase) >= 0 ||
            n2.IndexOf("GoogleChrome", StringComparison.OrdinalIgnoreCase) >= 0 ||
            n2.IndexOf("Brave", StringComparison.OrdinalIgnoreCase) >= 0)
            return "browser";
        string c = CmdlineOf(pid);
        if (c.Length > 0)
        {
            string lc = c.ToLowerInvariant();
            if (lc.Contains("--app-id=") || lc.Contains("--app=") || lc.Contains("--kiosk") ||
                lc.Contains("--embedded-browser") || lc.Contains("--source-shortcut="))
                return "pwa";
        }
        // 没有产品名标题、也没有命令行证据：当作组件窗口，宁可不给调用方用（安全方向）
        return "pwa";
    }

    static bool RectIntersectsVirtual(RECT r)
    {
        int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77);
        int vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
        if (r.Right <= vx || r.Bottom <= vy || r.Left >= vx + vw || r.Top >= vy + vh) return false;
        return true;
    }

    static bool DoRestore(IntPtr h)
    {
        if (h == IntPtr.Zero || !IsWindow(h)) return false;
        if (GetForegroundWindow() == h) return true;
        // nudge the foreground lock with an ALT tap, then attach input threads
        keybd_event(0x12, 0, 0, UIntPtr.Zero);
        keybd_event(0x12, 0, 2, UIntPtr.Zero);
        IntPtr cur = GetForegroundWindow();
        uint pid;
        uint fgThread = GetWindowThreadProcessId(cur, out pid);
        uint me = GetCurrentThreadId();
        bool attached = false;
        if (fgThread != 0 && fgThread != me) attached = AttachThreadInput(me, fgThread, true);
        bool ok = SetForegroundWindow(h);
        if (!ok || GetForegroundWindow() != h) { BringWindowToTop(h); ok = SetForegroundWindow(h); }
        if (GetForegroundWindow() != h) { SwitchToThisWindow(h, true); }
        if (attached) AttachThreadInput(me, fgThread, false);
        return GetForegroundWindow() == h;
    }

    static void Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        if (args.Length >= 1 && args[0] == "--fg")
        {
            Console.WriteLine(GetForegroundWindow().ToInt64());
            return;
        }
        if (args.Length >= 2 && args[0] == "--restore")
        {
            long v;
            if (!long.TryParse(args[1], out v)) { Console.WriteLine("0"); return; }
            Console.WriteLine(DoRestore(new IntPtr(v)) ? "1" : "0");
            return;
        }
        if (args.Length >= 1 && args[0] == "--serve")
        {
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                line = line.Trim();
                if (line == "fg")
                {
                    Console.WriteLine(GetForegroundWindow().ToInt64());
                }
                else if (line == "idle")
                {
                    Console.WriteLine(IdleMs());
                }
                else if (line.StartsWith("pid "))
                {
                    long v;
                    uint pid = 0;
                    if (long.TryParse(line.Substring(4).Trim(), out v))
                        GetWindowThreadProcessId(new IntPtr(v), out pid);
                    Console.WriteLine(pid);
                }
                else if (line.StartsWith("restore "))
                {
                    long v;
                    bool ok = long.TryParse(line.Substring(8).Trim(), out v) && DoRestore(new IntPtr(v));
                    Console.WriteLine(ok ? "1" : "0");
                }
                else if (line.StartsWith("root "))
                {
                    long v;
                    long r = 0;
                    if (long.TryParse(line.Substring(5).Trim(), out v))
                    {
                        IntPtr h = new IntPtr(v);
                        IntPtr ra = GetAncestor(h, 2);
                        if (ra == IntPtr.Zero && IsWindow(h)) ra = h;
                        r = ra.ToInt64();
                    }
                    Console.WriteLine(r);
                }
                else
                {
                    Console.WriteLine("0");
                }
                Console.Out.Flush();
            }
            return;
        }
        IntPtr fg = GetForegroundWindow();
        List<string> rows = new List<string>();
        EnumWindows(delegate(IntPtr h, IntPtr l)
        {
            if (!IsWindowVisible(h)) return true;
            StringBuilder title = new StringBuilder(1024);
            GetWindowText(h, title, title.Capacity);
            string t = title.ToString();
            if (t.Length == 0) return true;
            int ex = GetWindowLong(h, -20);
            if ((ex & 0x80) != 0 && GetWindow(h, 4) == IntPtr.Zero) return true; // tool window without owner
            int cloaked = 0;
            if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
            RECT r;
            if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0)
                GetWindowRect(h, out r);
            int w = r.Right - r.Left, hgt = r.Bottom - r.Top;
            if (w <= 0 || hgt <= 0) return true;
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            string exe = ExeOf(pid);
            string app = "";
            try { app = Process.GetProcessById((int)pid).ProcessName; } catch {}
            if (app == null) app = "";
            bool min = IsIconic(h);
            bool onScreen = !min && RectIntersectsVirtual(r);
            StringBuilder cls = new StringBuilder(256);
            GetClassName(h, cls, cls.Capacity);
            string row = "{\"hwnd\":\"" + h.ToInt64() + "\",\"title\":\"" + Esc(t) + "\",\"class\":\"" + Esc(cls.ToString()) +
                "\",\"pid\":" + pid + ",\"exe\":\"" + Esc(exe) + "\",\"app\":\"" + Esc(app) +
                "\",\"kind\":\"" + KindOf(exe, pid, t) +
                "\",\"bounds\":{\"x\":" + r.Left + ",\"y\":" + r.Top + ",\"width\":" + w + ",\"height\":" + hgt +
                "},\"isOnScreen\":" + (onScreen ? "true" : "false") + ",\"minimized\":" + (min ? "true" : "false") +
                ",\"foreground\":" + (h == fg ? "true" : "false") + "}";
            rows.Add(row);
            return true;
        }, IntPtr.Zero);
        Console.WriteLine("[" + string.Join(",", rows.ToArray()) + "]");
    }
}