// win-do virtual cursor: a lightweight click-through layered overlay that glides
// smoothly between screen points without touching the real OS mouse.
// Pure Win32 layered window + GDI+ raster drawing; no WinForms dependency.
// Compiled with the in-box .NET Framework csc (C# 5 compatible).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;

class VirtualCursorApp
{
    // 画布放大到 192，给指针身后约 80px 的残光拖尾留出空间（热点仍在 OX/OY）。
    const int W = 192, H = 192;
    const int OX = 80, OY = 80;          // hotspot position inside the overlay window
    const double TRAIL_LIFE = 560.0;     // 残光寿命 ms
    const int TRAIL_MAX = 96;
    const uint SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10, SWP_SHOWWINDOW = 0x40, SWP_HIDEWINDOW = 0x80;
    static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);

    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int CX, CY; }
    [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    struct BLENDFUNCTION { public byte BlendOp, BlendFlags, SourceConstantAlpha, AlphaFormat; }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateWindowEx(uint exStyle, string className, string windowName, uint style, int x, int y, int cx, int cy, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
    [DllImport("user32.dll", SetLastError = true)] static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int dwFlags);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hWnd);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr hDC);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr hdc);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr hObject);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr hWnd, uint dwAffinity);
    [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool PeekMessage(out MSG msg, IntPtr hWnd, uint min, uint max, uint remove);
    [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG msg);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr DispatchMessage(ref MSG msg);

    class MoveSeg
    {
        public double x0, y0, x1, y1, cx1, cy1, cx2, cy2;
        public double start, dur;
        public int id;
        public string kind;
        public int count;
        public double holdMs;
        public double dragX, dragY, dragDur;
    }
    class DragSeg { public double x0, y0, x1, y1, start, dur; }
    class Ripple { public double x, y, start, delay, maxR; }
    class TrailDot { public double x, y, at; }

    readonly bool allowCapture;
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly Bitmap bmp = new Bitmap(W, H, PixelFormat.Format32bppArgb);
    readonly Queue<string> inbox = new Queue<string>();
    readonly object inboxLock = new object();
    readonly List<Ripple> ripples = new List<Ripple>();
    readonly List<TrailDot> trail = new List<TrailDot>();
    Graphics rg;

    // ===== Codex 风格光标 =====
    // 素材取自 Codex 安装包 webview.asar 内 browser-agent-cursor 组件引用的 46×48 箭头 PNG（黑底白描边），Codex 以 23×24 显示。
    const string CODEX_CURSOR_PNG_B64 = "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";
    const float SPR_TIP_X = 4.9f, SPR_TIP_Y = 4.2f; // 素材箭头尖端（46×48 里的 7,6）按 1.4 缩放后相对图左上角的位置
    const int SPR_W = 32, SPR_H = 33; // 比 Codex 原始 23×24 放大约 1.4 倍（用户要求稍大一点）
    const float GLOW1_SIGMA = 3.0f;   // Codex: drop-shadow(0 0 6px accent 90%)
    const float GLOW2_SIGMA = 7.5f;   // Codex: drop-shadow(0 0 15px accent 48%)
    const float GLOW1_OPACITY = 0.90f, GLOW2_OPACITY = 0.48f;
    Bitmap sprCursor, sprGlow1, sprGlow2;
    int glow1Pad, glow2Pad;
    double curRot = 0, rotTarget = 0, wobbleStart = -1e9;
    double lastStepX = double.NaN, lastStepY = double.NaN;
    double lastMoveX, lastMoveY;
    double lastRenderAt = 0;
    bool wasMoving = false;
    IntPtr hwnd = IntPtr.Zero;

    volatile bool quit = false;
    bool hasPos = false;
    bool isShown = false;
    float alpha = 0f;
    bool forceHidden = false;
    double lastPointAt = -1e9;
    double lastTickAt = 0;
    double pressStart = -1e9;
    double lastTrailAt = -1e9;
    int bowSign = 1;
    int nextWait = 25;
    double curX, curY;
    MoveSeg seg = null;
    DragSeg drag = null;

    public VirtualCursorApp(bool allowCapture)
    {
        this.allowCapture = allowCapture;
        rg = NewGraphics();
    }

    Graphics NewGraphics()
    {
        Graphics g = Graphics.FromImage(bmp);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.CompositingMode = CompositingMode.SourceOver;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAlias;
        return g;
    }

    public void CreateOverlay()
    {
        // WS_POPUP; WS_EX_TOPMOST|WS_EX_LAYERED|WS_EX_TRANSPARENT|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE
        uint ex = 0x08080000u | 0x80u | 0x20u | 0x8u;
        hwnd = CreateWindowEx(ex, "STATIC", "win-do-cursor", 0x80000000u, 0, 0, W, H, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        if (hwnd == IntPtr.Zero) throw new InvalidOperationException("CreateWindowEx failed");
        if (!allowCapture)
        {
            try { SetWindowDisplayAffinity(hwnd, 0x11); } catch { } // WDA_EXCLUDEFROMCAPTURE
        }
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, W, H, SWP_NOACTIVATE | SWP_HIDEWINDOW);
    }

    public void StartInputThread()
    {
        Thread th = new Thread(delegate()
        {
            try
            {
                string line;
                while ((line = Console.In.ReadLine()) != null)
                {
                    lock (inboxLock) inbox.Enqueue(line);
                }
            }
            catch { }
            lock (inboxLock) inbox.Enqueue("\0EOF");
        });
        th.IsBackground = true;
        th.Start();
    }

    void DrainInbox()
    {
        while (true)
        {
            string line = null;
            lock (inboxLock)
            {
                if (inbox.Count > 0) line = inbox.Dequeue();
            }
            if (line == null) break;
            if (line == "\0EOF") { quit = true; break; }
            HandleLine(line);
        }
    }

    // ---- lightweight JSON field helpers (flat payload) ---------------------
    static double Num(string line, string key, double def)
    {
        Match m = Regex.Match(line, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(-?[0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)");
        if (!m.Success) return def;
        double v;
        return double.TryParse(m.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out v) ? v : def;
    }
    static bool HasNum(string line, string key, out double v)
    {
        v = 0;
        Match m = Regex.Match(line, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(-?[0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)");
        return m.Success && double.TryParse(m.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out v);
    }
    static string Str(string line, string key)
    {
        Match m = Regex.Match(line, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"([^\"]*)\"");
        return m.Success ? m.Groups[1].Value : "";
    }

    void Send(string json)
    {
        try { Console.Out.WriteLine(json); Console.Out.Flush(); } catch { }
    }

    void HandleLine(string line)
    {
        if (string.IsNullOrEmpty(line)) return;
        string op = Str(line, "op");
        double idD = Num(line, "id", -1);
        int id = idD >= 0 ? (int)idD : -1;

        if (op == "quit" || op == "exit") { quit = true; return; }
        if (op == "hide")
        {
            forceHidden = true;
            if (id >= 0) Send("{\"id\":" + id + ",\"ok\":true}");
            return;
        }
        // 基点定位：窗口刚接管时指针直接出现在窗口中心，不做滑动、不播特效，之后原地不动。
        if (op == "place")
        {
            double qx, qy;
            if (!HasNum(line, "x", out qx) || !HasNum(line, "y", out qy)) { if (id >= 0) Send("{\"id\":" + id + ",\"ok\":false}"); return; }
            double pnow = clock.Elapsed.TotalMilliseconds;
            if (seg != null)
            {
                int oldId = seg.id;
                seg = null;
                if (oldId >= 0) Send("{\"id\":" + oldId + ",\"ok\":true,\"superseded\":true}");
            }
            drag = null;
            curX = qx; curY = qy; hasPos = true; alpha = 1f; forceHidden = false; lastPointAt = pnow;
            ripples.Clear(); trail.Clear(); pressStart = -1e9;
            EnsureShown(pnow);
            Step();
            if (id >= 0) Send("{\"id\":" + id + ",\"ok\":true,\"placed\":true}");
            return;
        }
        if (op != "point") { if (id >= 0) Send("{\"id\":" + id + ",\"ok\":true}"); return; }

        double x, y;
        if (!HasNum(line, "x", out x) || !HasNum(line, "y", out y)) { if (id >= 0) Send("{\"id\":" + id + ",\"ok\":false}"); return; }
        string kind = Str(line, "gesture");
        if (string.IsNullOrEmpty(kind)) kind = "move";
        int count = Math.Max(1, Math.Min(9, (int)Num(line, "count", 1)));
        double holdMs = Math.Max(0, Num(line, "holdMs", 0));
        double toX = Num(line, "toX", x), toY = Num(line, "toY", y);
        double dragDur = Math.Max(80, Math.Min(10000, Num(line, "durationMs", 360)));

        double now = clock.Elapsed.TotalMilliseconds;
        forceHidden = false;
        lastPointAt = now;

        // Replace any unfinished animation; reply so the server is never blocked.
        if (seg != null)
        {
            int oldId = seg.id;
            seg = null;
            if (oldId >= 0) Send("{\"id\":" + oldId + ",\"ok\":true,\"superseded\":true}");
        }
        drag = null;

        if (!hasPos)
        {
            curX = x; curY = y; hasPos = true;
            alpha = 0f;
            FireGesture(kind, count, holdMs, dragDur, toX, toY, now);
            EnsureShown(now);
            if (id >= 0) Send("{\"id\":" + id + ",\"ok\":true,\"ms\":0}");
            return;
        }

        double dx = x - curX, dy = y - curY;
        double dist = Math.Sqrt(dx * dx + dy * dy);
        if (dist < 1.5)
        {
            curX = x; curY = y;
            FireGesture(kind, count, holdMs, dragDur, toX, toY, now);
            EnsureShown(now);
            if (id >= 0) Send("{\"id\":" + id + ",\"ok\":true,\"ms\":0}");
            return;
        }

        // Distance-adaptive duration: visible glide, capped tight so clicks stay snappy.
        double dur = Math.Max(90.0, Math.Min(220.0, 75.0 + dist * 0.13));
        double ux = dx / dist, uy = dy / dist;
        double px = -uy, py = ux; // perpendicular
        double bow = Math.Min(18.0, Math.Max(1.5, dist * 0.032)) * bowSign;
        bowSign = -bowSign;
        MoveSeg s = new MoveSeg();
        s.x0 = curX; s.y0 = curY; s.x1 = x; s.y1 = y;
        s.cx1 = curX + dx * 0.30 + px * bow;
        s.cy1 = curY + dy * 0.30 + py * bow;
        s.cx2 = curX + dx * 0.70 + px * bow;
        s.cy2 = curY + dy * 0.70 + py * bow;
        s.start = now; s.dur = dur; s.id = id;
        s.kind = kind; s.count = count; s.holdMs = holdMs;
        s.dragX = toX; s.dragY = toY; s.dragDur = dragDur;
        seg = s;
        EnsureShown(now);
    }

    void EnsureShown(double now)
    {
        if (!isShown)
        {
            isShown = true;
            SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, W, H, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }
        else
        {
            // Re-assert topmost once per gesture (not every frame) so later topmost windows can't bury it.
            SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
        lastTickAt = now;
        nextWait = 8;
    }

    void FireGesture(string kind, int count, double holdMs, double dragDur, double toX, double toY, double now)
    {
        pressStart = now;
        if (kind == "click")
        {
            int n = Math.Min(3, count);
            for (int i = 0; i < n; i++)
            {
                Ripple r = new Ripple();
                r.x = curX; r.y = curY; r.start = now; r.delay = i * 90; r.maxR = 30;
                ripples.Add(r);
            }
        }
        else if (kind == "drag")
        {
            DragSeg d = new DragSeg();
            d.x0 = curX; d.y0 = curY; d.x1 = toX; d.y1 = toY;
            d.start = now; d.dur = dragDur;
            drag = d;
            Ripple r = new Ripple();
            r.x = curX; r.y = curY; r.start = now; r.delay = 0; r.maxR = 22;
            ripples.Add(r);
        }
    }

    static double Cubic(double p0, double p1, double p2, double p3, double s)
    {
        double m = 1 - s;
        return m * m * m * p0 + 3 * m * m * s * p1 + 3 * m * s * s * p2 + s * s * s * p3;
    }

    void Step()
    {
        double now = clock.Elapsed.TotalMilliseconds;
        double dt = Math.Max(1.0, Math.Min(80.0, now - lastTickAt));
        lastTickAt = now;
        lastMoveX = curX; lastMoveY = curY;

        if (seg != null)
        {
            double u = Math.Max(0, Math.Min(1, (now - seg.start) / seg.dur));
            double s = u * u * (3 - 2 * u);
            curX = Cubic(seg.x0, seg.cx1, seg.cx2, seg.x1, s);
            curY = Cubic(seg.y0, seg.cy1, seg.cy2, seg.y1, s);
            SampleTrail(now);
            if (u >= 1.0)
            {
                curX = seg.x1; curY = seg.y1;
                MoveSeg done = seg; seg = null;
                FireGesture(done.kind, done.count, done.holdMs, done.dragDur, done.dragX, done.dragY, now);
                if (done.id >= 0)
                {
                    double ms = Math.Round(now - done.start);
                    Send("{\"id\":" + done.id + ",\"ok\":true,\"ms\":" + ms.ToString("0", CultureInfo.InvariantCulture) + "}");
                }
            }
        }
        else if (drag != null)
        {
            double u = Math.Max(0, Math.Min(1, (now - drag.start) / drag.dur));
            double s = u * u * (3 - 2 * u);
            curX = drag.x0 + (drag.x1 - drag.x0) * s;
            curY = drag.y0 + (drag.y1 - drag.y0) * s;
            SampleTrail(now);
            if (u >= 1.0) drag = null;
        }

        // prune transient effects
        for (int i = ripples.Count - 1; i >= 0; i--)
            if (now - ripples[i].start - ripples[i].delay > 430) ripples.RemoveAt(i);
        for (int i = trail.Count - 1; i >= 0; i--)
            if (now - trail[i].at > TRAIL_LIFE) trail.RemoveAt(i);
        if (pressStart > 0 && now - pressStart > 220 && drag == null) pressStart = -1e9;

        // 指针不再按时间自动消失：窗口接管期间一直可见并停在基点/最后点击点，
        // 只有 hide（结束接管/清高光）或进程退出才隐藏。
        bool wantVisible = hasPos && !forceHidden;
        if (wantVisible)
        {
            if (alpha < 1f) alpha = (float)Math.Min(1.0, alpha + dt / 70.0);
        }
        else
        {
            alpha -= (float)(dt / 260.0);
            if (alpha <= 0f) alpha = 0f;
        }

        if (hasPos && alpha > 0f) Render(now);
        if (hasPos && alpha <= 0f && !wantVisible)
        {
            HideOverlay();
            nextWait = 25;
            return;
        }

        bool active = seg != null || drag != null || ripples.Count > 0 || trail.Count > 0 ||
                      (pressStart > 0 && now - pressStart < 230) || alpha < 1f || !wantVisible;
        nextWait = active ? 8 : 35;
    }

    void SampleTrail(double now)
    {
        if (now - lastTrailAt < 9) return;
        lastTrailAt = now;
        TrailDot d = new TrailDot(); d.x = curX; d.y = curY; d.at = now;
        trail.Add(d);
        while (trail.Count > TRAIL_MAX) trail.RemoveAt(0);
    }

    void HideOverlay()
    {
        if (isShown)
        {
            SetWindowPos(hwnd, IntPtr.Zero, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_HIDEWINDOW);
            isShown = false;
        }
        hasPos = false;
        alpha = 0f;
        seg = null; drag = null;
        ripples.Clear(); trail.Clear();
        pressStart = -1e9;
        forceHidden = false;
        lastPointAt = -1e9;
    }

    static int ClampA(int a) { return a < 0 ? 0 : (a > 255 ? 255 : a); }

    float TX(double wx, int baseX) { return OX + (float)(wx - baseX); }
    float TY(double wy, int baseY) { return OY + (float)(wy - baseY); }

    // ===== Codex 光标素材与光晕烘焙 =====
    void EnsureSprites()
    {
        if (sprCursor != null) return;
        byte[] raw = Convert.FromBase64String(CODEX_CURSOR_PNG_B64);
        Bitmap src;
        using (System.IO.MemoryStream ms = new System.IO.MemoryStream(raw)) src = new Bitmap(ms);
        // 缩到 23×24（Codex 显示尺寸），保留 alpha
        sprCursor = new Bitmap(SPR_W, SPR_H, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(sprCursor))
        {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.CompositingMode = CompositingMode.SourceCopy;
            g.DrawImage(src, new Rectangle(0, 0, SPR_W, SPR_H), new Rectangle(0, 0, src.Width, src.Height), GraphicsUnit.Pixel);
        }
        src.Dispose();
        sprGlow1 = BuildGlow(sprCursor, GLOW1_SIGMA, GLOW1_OPACITY, out glow1Pad);
        sprGlow2 = BuildGlow(sprCursor, GLOW2_SIGMA, GLOW2_OPACITY, out glow2Pad);
    }

    // 模拟 CSS drop-shadow(0 0 Rpx color)：对剪影 alpha 做高斯模糊再上 accent 色
    static Bitmap BuildGlow(Bitmap spr, float sigma, float opacity, out int pad)
    {
        pad = (int)Math.Ceiling(sigma * 3.2f);
        int w = spr.Width + pad * 2, h = spr.Height + pad * 2;
        float[] al = new float[w * h];
        for (int y = 0; y < spr.Height; y++)
            for (int x = 0; x < spr.Width; x++)
                al[(y + pad) * w + (x + pad)] = spr.GetPixel(x, y).A / 255f;
        int rad = Math.Max(1, (int)Math.Ceiling(sigma * 3f));
        float[] kern = new float[rad * 2 + 1];
        float sum = 0;
        for (int k = -rad; k <= rad; k++) { float v = (float)Math.Exp(-(k * k) / (2f * sigma * sigma)); kern[k + rad] = v; sum += v; }
        for (int k = 0; k < kern.Length; k++) kern[k] /= sum;
        float[] tmp = new float[w * h];
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
            {
                float acc = 0;
                for (int k = -rad; k <= rad; k++) { int xx = x + k; if (xx >= 0 && xx < w) acc += al[y * w + xx] * kern[k + rad]; }
                tmp[y * w + x] = acc;
            }
        Bitmap bmpOut = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
            {
                float acc = 0;
                for (int k = -rad; k <= rad; k++) { int yy = y + k; if (yy >= 0 && yy < h) acc += tmp[yy * w + x] * kern[k + rad]; }
                int alpha = ClampA((int)(Math.Min(1f, acc) * opacity * 255f));
                if (alpha > 0) bmpOut.SetPixel(x, y, Color.FromArgb(alpha, 51, 156, 255));
            }
        return bmpOut;
    }
    void Render(double now)
    {
        int baseX = (int)Math.Round(curX);
        int baseY = (int)Math.Round(curY);
        float hx = OX + (float)(curX - baseX);
        float hy = OY + (float)(curY - baseY);
        float a = alpha;

        rg.Clear(Color.FromArgb(0, 0, 0, 0));

        // --- 残光拖尾：沿运动轨迹画一条由粗到细、由亮到灭的蓝色光带（accent #339cff，外雾光 + 中层 + 亮芯三层）---
        if (trail.Count > 1)
        {
            using (Pen pWide = new Pen(Color.FromArgb(255, 51, 156, 255)))
            using (Pen pMid = new Pen(Color.FromArgb(255, 80, 172, 255)))
            using (Pen pCore = new Pen(Color.FromArgb(255, 214, 240, 255)))
            {
                pWide.StartCap = LineCap.Round; pWide.EndCap = LineCap.Round; pWide.LineJoin = LineJoin.Round;
                pMid.StartCap = LineCap.Round; pMid.EndCap = LineCap.Round; pMid.LineJoin = LineJoin.Round;
                pCore.StartCap = LineCap.Round; pCore.EndCap = LineCap.Round; pCore.LineJoin = LineJoin.Round;
                for (int i = 0; i + 1 < trail.Count; i++)
                {
                    TrailDot d = trail[i], e = trail[i + 1];
                    float ageE = (float)((now - e.at) / TRAIL_LIFE);
                    if (ageE < 0f) ageE = 0f;
                    if (ageE >= 1f) continue;
                    float dx = (float)(e.x - d.x), dy = (float)(e.y - d.y);
                    if (dx * dx + dy * dy < 0.25f) continue;
                    float fade = (float)Math.Pow(1f - ageE, 1.9);
                    float x0 = TX(d.x, baseX), y0 = TY(d.y, baseY), x1 = TX(e.x, baseX), y1 = TY(e.y, baseY);
                    pWide.Width = 2.5f + 20f * fade;
                    pWide.Color = Color.FromArgb(ClampA((int)(40 * fade * fade * a)), 51, 156, 255);
                    rg.DrawLine(pWide, x0, y0, x1, y1);
                    pMid.Width = 1.5f + 8.5f * fade;
                    pMid.Color = Color.FromArgb(ClampA((int)(88 * fade * fade * a)), 90, 180, 255);
                    rg.DrawLine(pMid, x0, y0, x1, y1);
                    pCore.Width = 0.6f + 3.0f * fade;
                    pCore.Color = Color.FromArgb(ClampA((int)(190 * fade * fade * a)), 214, 240, 255);
                    rg.DrawLine(pCore, x0, y0, x1, y1);
                }
                // 头部亮点（最新采样点）
                TrailDot headDot = trail[trail.Count - 1];
                float hx2 = TX(headDot.x, baseX), hy2 = TY(headDot.y, baseY);
                float headFade = 1f - (float)Math.Min(1.0, (now - headDot.at) / TRAIL_LIFE);
                float hr = 3.4f + 2.2f * headFade;
                using (SolidBrush hb = new SolidBrush(Color.FromArgb(ClampA((int)(120 * headFade * a)), 51, 156, 255)))
                    rg.FillEllipse(hb, hx2 - hr * 2f, hy2 - hr * 2f, hr * 4f, hr * 4f);
                using (SolidBrush cb = new SolidBrush(Color.FromArgb(ClampA((int)(205 * headFade * a)), 226, 244, 255)))
                    rg.FillEllipse(cb, hx2 - hr, hy2 - hr, hr * 2, hr * 2);
            }
        }

        EnsureSprites();

        // click / drag ripple rings（保留点击波纹反馈）
        for (int ri = 0; ri < ripples.Count; ri++)
        {
            Ripple r = ripples[ri];
            double ageMs = now - r.start - r.delay;
            if (ageMs < 0 || ageMs > 430) continue;
            double u = ageMs / 430.0;
            double ease = 1.0 - (1.0 - u) * (1.0 - u);
            float rad = (float)(4.5 + (r.maxR - 4.5) * ease);
            int ra = ClampA((int)(170 * (1.0 - u) * (1.0 - u) * a));
            float rw = (float)(1.9 * (1.0 - 0.35 * u));
            float rx = TX(r.x, baseX), ry = TY(r.y, baseY);
            using (Pen pen = new Pen(Color.FromArgb(ra, 108, 188, 255), rw))
            {
                pen.LineJoin = LineJoin.Round;
                rg.DrawEllipse(pen, rx - rad, ry - rad, rad * 2, rad * 2);
            }
        }

        // 指针本体：固定朝向不旋转不缩放（用户要求朝一个方向），热点在箭头尖端；光晕两层在下，箭头素材在上
        GraphicsState saved = rg.Save();
        rg.TranslateTransform(hx, hy);
        using (ImageAttributes ia = new ImageAttributes())
        {
            float[][] cm = new float[][] {
                new float[]{1,0,0,0,0}, new float[]{0,1,0,0,0}, new float[]{0,0,1,0,0},
                new float[]{0,0,0, a, 0}, new float[]{0,0,0,0,1} };
            ia.SetColorMatrix(new ColorMatrix(cm));
            int anchorL = -(int)Math.Round(SPR_TIP_X), anchorT = -(int)Math.Round(SPR_TIP_Y);
            if (sprGlow2 != null) rg.DrawImage(sprGlow2, new Rectangle(anchorL - glow2Pad, anchorT - glow2Pad, sprGlow2.Width, sprGlow2.Height), 0, 0, sprGlow2.Width, sprGlow2.Height, GraphicsUnit.Pixel, ia);
            if (sprGlow1 != null) rg.DrawImage(sprGlow1, new Rectangle(anchorL - glow1Pad, anchorT - glow1Pad, sprGlow1.Width, sprGlow1.Height), 0, 0, sprGlow1.Width, sprGlow1.Height, GraphicsUnit.Pixel, ia);
            if (sprCursor != null) rg.DrawImage(sprCursor, new Rectangle(anchorL, anchorT, SPR_W, SPR_H), 0, 0, SPR_W, SPR_H, GraphicsUnit.Pixel, ia);
        }
        rg.Restore(saved);

        // Release the Graphics BEFORE GetHbitmap; otherwise GDI+ may hand back an empty DIB.
        rg.Flush(FlushIntention.Sync);
        rg.Dispose();
        rg = null;
        PushBitmap(baseX - OX, baseY - OY);
        rg = NewGraphics();
    }
    void PushBitmap(int left, int top)
    {
        POINT dst; dst.X = left; dst.Y = top;
        SIZE sz; sz.CX = W; sz.CY = H;
        POINT src; src.X = 0; src.Y = 0;
        BLENDFUNCTION blend = new BLENDFUNCTION();
        blend.BlendOp = 0; blend.BlendFlags = 0; blend.SourceConstantAlpha = 255; blend.AlphaFormat = 1; // AC_SRC_ALPHA

        IntPtr screenDc = GetDC(IntPtr.Zero);
        IntPtr memDc = CreateCompatibleDC(screenDc);
        IntPtr hBmp = bmp.GetHbitmap(Color.FromArgb(0));
        IntPtr old = SelectObject(memDc, hBmp);
        UpdateLayeredWindow(hwnd, screenDc, ref dst, ref sz, memDc, ref src, 0, ref blend, 2); // ULW_ALPHA
        SelectObject(memDc, old);
        DeleteObject(hBmp);
        DeleteDC(memDc);
        ReleaseDC(IntPtr.Zero, screenDc);
    }

    public void RunLoop()
    {
        MSG msg;
        while (!quit)
        {
            while (PeekMessage(out msg, IntPtr.Zero, 0, 0, 1)) // PM_REMOVE
            {
                TranslateMessage(ref msg);
                DispatchMessage(ref msg);
            }
            DrainInbox();
            if (quit) break;
            if (hasPos || isShown) Step();
            Thread.Sleep(nextWait);
        }
    }

    public void DisposeAll()
    {
        try { if (hwnd != IntPtr.Zero) DestroyWindow(hwnd); } catch { }
        try { if (rg != null) rg.Dispose(); } catch { }
        if (sprCursor != null) sprCursor.Dispose();
        if (sprGlow1 != null) sprGlow1.Dispose();
        if (sprGlow2 != null) sprGlow2.Dispose();
        try { bmp.Dispose(); } catch { }
    }

    static void Main(string[] args)
    {
        bool capture = false;
        foreach (string a in args) if (a == "--capture") capture = true;
        VirtualCursorApp app = new VirtualCursorApp(capture);
        try
        {
            app.CreateOverlay();
            app.StartInputThread();
            app.RunLoop();
        }
        finally { app.DisposeAll(); }
    }
}