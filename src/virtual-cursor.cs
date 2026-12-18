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
    const int W = 112, H = 112;
    const int OX = 38, OY = 38;          // hotspot position inside the overlay window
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
            if (now - trail[i].at > 240) trail.RemoveAt(i);
        if (pressStart > 0 && now - pressStart > 220 && drag == null) pressStart = -1e9;

        bool idleExpired = (now - lastPointAt > 30000);
        bool wantVisible = hasPos && !forceHidden && !idleExpired;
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
        if (now - lastTrailAt < 16) return;
        lastTrailAt = now;
        TrailDot d = new TrailDot(); d.x = curX; d.y = curY; d.at = now;
        trail.Add(d);
        if (trail.Count > 16) trail.RemoveAt(0);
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

    void Render(double now)
    {
        int baseX = (int)Math.Round(curX);
        int baseY = (int)Math.Round(curY);
        float hx = OX + (float)(curX - baseX);
        float hy = OY + (float)(curY - baseY);
        float a = alpha;

        rg.Clear(Color.FromArgb(0, 0, 0, 0));

        // --- motion trail (subtle blue comet tail) ---
        for (int i = 0; i < trail.Count; i++)
        {
            TrailDot d = trail[i];
            float age = (float)((now - d.at) / 240.0);
            if (age < 0 || age >= 1) continue;
            float tx = TX(d.x, baseX), ty = TY(d.y, baseY);
            float rad = 2.3f * (1f - age * 0.72f);
            int ta = ClampA((int)(78 * (1f - age) * (1f - age) * a));
            using (SolidBrush b = new SolidBrush(Color.FromArgb(ta, 96, 176, 255)))
                rg.FillEllipse(b, tx - rad, ty - rad, rad * 2, rad * 2);
        }

        // --- breathing glow halo ---
        bool moving = seg != null || drag != null;
        float breath = 0.5f + 0.5f * (float)Math.Sin(now * 0.0026);
        float activeBoost = moving ? 1.15f : 1f;
        int ga = ClampA((int)((16 + 16 * breath) * a * activeBoost));
        int gaEdge = ClampA((int)((2 + 3 * breath) * a));
        float gr = 17f + 1.5f * breath;
        RectangleF glowRect = new RectangleF(hx + 5f - gr, hy + 14f - gr, gr * 2, gr * 2);
        using (GraphicsPath gp = new GraphicsPath())
        {
            gp.AddEllipse(glowRect);
            using (PathGradientBrush pgb = new PathGradientBrush(gp))
            {
                pgb.CenterColor = Color.FromArgb(ga, 70, 158, 255);
                pgb.SurroundColors = new Color[] { Color.FromArgb(gaEdge, 70, 158, 255) };
                rg.FillPath(pgb, gp);
            }
        }

        // --- click / drag ripple rings ---
        for (int i = 0; i < ripples.Count; i++)
        {
            Ripple r = ripples[i];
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

        // --- translucent blue pointer arrow (compact, crisp silhouette) ---
        float scale = 1f;
        double pt = now - pressStart;
        if (drag != null) scale = 0.88f;
        else if (pressStart > 0 && pt >= 0 && pt < 60) scale = 1f - 0.12f * (float)(pt / 60.0);
        else if (pressStart > 0 && pt >= 60 && pt < 150) scale = 0.88f + 0.12f * (float)((pt - 60) / 90.0);

        float[] px = { 0f, 0f, 7.1f, 11.7f, 16.2f, 11.6f, 20.6f };
        float[] py = { 0f, 27.5f, 21.2f, 31.6f, 29.7f, 19.9f, 19.9f };
        PointF[] pts = new PointF[px.Length];
        PointF[] shadow = new PointF[px.Length];
        for (int i = 0; i < px.Length; i++)
        {
            float sx = px[i] * scale, sy = py[i] * scale;
            pts[i] = new PointF(hx + sx, hy + sy);
            shadow[i] = new PointF(hx + sx + 1.4f, hy + sy + 2.0f);
        }
        using (SolidBrush sb = new SolidBrush(Color.FromArgb(ClampA((int)(58 * a)), 6, 18, 42)))
            rg.FillPolygon(sb, shadow);
        using (GraphicsPath arrow = new GraphicsPath())
        {
            arrow.AddPolygon(pts);
            RectangleF fillRect = new RectangleF(hx - 1f, hy - 1f, 24f * scale + 2f, 34f * scale + 2f);
            using (LinearGradientBrush blue = new LinearGradientBrush(fillRect,
                Color.FromArgb(ClampA((int)(216 * a)), 126, 205, 255),
                Color.FromArgb(ClampA((int)(188 * a)), 30, 112, 242), 90f))
            {
                rg.FillPath(blue, arrow);
            }
            using (Pen op = new Pen(Color.FromArgb(ClampA((int)(228 * a)), 228, 245, 255), 1.55f))
            {
                op.LineJoin = LineJoin.Round;
                rg.DrawPath(op, arrow);
            }
            using (Pen inner = new Pen(Color.FromArgb(ClampA((int)(130 * a)), 255, 255, 255), 1.0f))
            {
                inner.StartCap = LineCap.Round; inner.EndCap = LineCap.Round;
                rg.DrawLine(inner, hx + 2.6f * scale, hy + 4.0f * scale, hx + 2.6f * scale, hy + 18.5f * scale);
            }
        }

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