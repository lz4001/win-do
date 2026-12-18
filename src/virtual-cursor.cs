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

    // ===== Codex 光标（从 codex-computer-use.exe 逆向出的原生矢量素材与绘制参数） =====
    // Codex 桌面操控光标不是位图，而是 Direct2D 矢量路径：归一化坐标 13 点多边形，
    // 画在 18 逻辑像素的盒子里（画布 126 逻辑像素，盒原点偏移 58.5），按 dpi/96 缩放。
    // 填充：RGB(0.03,0.03,0.03) 不透明；描边：白色 alpha 0.8，线宽 2 逻辑像素（随盒子等比）。
    const float ART_BOX = 18f;          // Codex 原始矢量盒边长（逻辑像素），1:1 不做放大
    const float ART_STROKE = 2f;        // Codex 描边线宽（逻辑像素，= 2/18 盒）
    const float ART_DPR = 18f;          // 按 Codex 原始尺寸 1:1 显示
    const int SS = 4;                   // 超采样倍数，矢量先 4× 光栅化再缩回 1×
    static readonly float[] ART_PTS = new float[] {
        0.00599f, 0.15864f,  -0.02364f, 0.06456f,  0.06169f, -0.02474f,  0.15158f, 0.00627f,
        0.87634f, 0.25652f,   0.97594f, 0.29096f,  0.98340f, 0.43547f,   0.88794f, 0.48095f,
        0.59343f, 0.62108f,   0.45955f, 0.92925f,  0.41611f, 1.02925f,   0.27801f, 1.02146f,
        0.24510f, 0.91717f };
    const float ART_MIN_U = -0.10f, ART_MIN_V = -0.10f, ART_SPAN = 1.24f; // 含描边外扩的光栅化范围
    const float ART_HOT_U = 0f, ART_HOT_V = 0f; // 热点＝设计盒原点（Codex 画布里盒原点 58.5,58.5 对准光标位置）
    // 光晕（fog，逆向自 codex-computer-use.exe 0x140054000–0x140054d59）：
    // 先在 126×126（逻辑px，盒原点在 59,59）的透明 D2D 位图上用 #339cff、alpha 0.5 填充一个
    // 圆心=(盒原点+6,7)、半径=28 的圆（FillEllipse），再用 D2D1 GaussianBlur（σ=16 逻辑px）模糊，
    // 最后把模糊结果按 SOURCE_OVER 画到光标表面、再在上面画矢量箭头。
    const float FOG_CENTER_X = 6f, FOG_CENTER_Y = 7f; // 圆心相对 18px 设计盒原点
    const float FOG_RADIUS = 28f;                     // FillEllipse 半径（逻辑px）
    const int FOG_CANVAS = 126;                       // 画布边长（96dpi）
    const int FOG_ORIGIN = 59;                        // roundf(58.5)：盒原点在画布中的像素坐标
    const float FOG_SIGMA = 16.0f;    // set cursor fog blur radius = 16 逻辑px
    const float FOG_OPACITY = 0.50f;  // fog brush color alpha = 0.5
    Bitmap sprCursor, sprFog;
    float fogOffX, fogOffY;
    float sprHotX, sprHotY;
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
    // ===== Codex cursor motion（从 codex-computer-use.exe 0x14004f4c1..0x14005264f 逆向移植） =====
    // 短距离(<=196px)：直 cubic；长距离：起点/终点切线沿固定对角 d=(-0.694658,0.71934) 的三次贝塞尔。
    // 进度由弹簧 ODE（60Hz 采样成关键帧）驱动：ω=2π/T，ζ=0.9(长)/0.84(短)；另有旋转倾斜与 Y 轴挤压关键帧。
    const double M_SPLIT = 196.0;
    const double M_DX = -0.694658, M_DY = 0.71934;
    const int M_MAXS = 340;
    double[] mPr = new double[M_MAXS], mAn = new double[M_MAXS], mSc = new double[M_MAXS];
    double[] mT = new double[M_MAXS];
    int mN = 0;
    bool mShort;
    double mQx0, mQy0, mQx1, mQy1, mQx2, mQy2, mQx3, mQy3;
    double mUx, mUy;
    double mStart = -1e9, mDurS = 1.0, mTotalT = 1.0;
    double curRot = 0.0, curScaleY = 1.0;
    double pressAnimT = -1e9;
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

        MoveSeg s = new MoveSeg();
        s.x0 = curX; s.y0 = curY; s.x1 = x; s.y1 = y;
        s.start = now; s.id = id;
        s.kind = kind; s.count = count; s.holdMs = holdMs;
        s.dragX = toX; s.dragY = toY; s.dragDur = dragDur;
        BuildCodexMotion(curX, curY, x, y, now);
        seg = s;
        EnsureShown(now);
    }

    static double Clamp01(double v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

    double BezX(double t) { double m = 1 - t; return m * m * m * mQx0 + 3 * m * m * t * mQx1 + 3 * m * t * t * mQx2 + t * t * t * mQx3; }
    double BezY(double t) { double m = 1 - t; return m * m * m * mQy0 + 3 * m * m * t * mQy1 + 3 * m * t * t * mQy2 + t * t * t * mQy3; }
    double dBx(double t) { double m = 1 - t; return 3 * m * m * (mQx1 - mQx0) + 6 * m * t * (mQx2 - mQx1) + 3 * t * t * (mQx3 - mQx2); }
    double dBy(double t) { double m = 1 - t; return 3 * m * m * (mQy1 - mQy0) + 6 * m * t * (mQy2 - mQy1) + 3 * t * t * (mQy3 - mQy2); }

    // Codex 0x140059637：方向向量 → 光标姿态角（以对角 d=(-0.694658,0.71934) 为 0 的逆时针偏角，单位度）
    static double TiltDeg(double nx, double ny)
    {
        double len = Math.Sqrt(nx * nx + ny * ny);
        if (len < 0.001) return 0;
        nx /= len; ny /= len;
        return Math.Atan2(-ny, nx) * 180.0 / Math.PI + 134.0;
    }

    double TiltAt(double p)
    {
        double pc = Clamp01(p);
        if (mShort)
        {
            // 短路径：基础项按方向角，叠加振幅 clamp(0.75*dx+0.62*dy,-1,1)*76 * 包络 min(t/0.22,1)*pow(1-t,0.62)
            double baseAng = TiltDeg(mUx, mUy);
            double amp = Math.Max(-1.0, Math.Min(1.0, 0.75 * mUx + 0.62 * mUy)) * 76.0;
            double env = Math.Min(pc / 0.22, 1.0) * Math.Pow(Math.Max(0.0, 1.0 - pc), 0.62);
            env = Clamp01(env);
            // 以 (baseAng, baseAng+amp) 为摆幅并随包络回零，保证静止姿态始终是标准箭头
            return (baseAng * 0.25 + amp) * env;
        }
        double tx = dBx(pc), ty = dBy(pc);
        double len = Math.Sqrt(tx * tx + ty * ty);
        if (len < 1e-9) return 0;
        double nx = tx / len, ny = ty / len;
        // 进度进入最后 1% 时，把切线方向按 w^3 渐变回固定的对角 d（Codex 0x140058e76..0x140058f57）
        double w = Clamp01((pc - 0.99) / 0.01);
        double k = w * w * w;
        nx = nx * (1 - k) + M_DX * k;
        ny = ny * (1 - k) + M_DY * k;
        return TiltDeg(nx, ny);
    }

    // 0x14004f4c1 entry：构造路径 + 弹簧进度/旋转/挤压关键帧（60Hz）
    void BuildCodexMotion(double x0, double y0, double x1, double y1, double nowMs)
    {
        mStart = nowMs;
        double dx = x1 - x0, dy = y1 - y0;
        double dist = Math.Sqrt(dx * dx + dy * dy);
        if (dist < 1e-6) dist = 1e-6;
        mUx = dx / dist; mUy = dy / dist;
        mQx0 = x0; mQy0 = y0; mQx3 = x1; mQy3 = y1;
        double T;
        if (dist <= M_SPLIT)
        {
            mShort = true;
            // 直 cubic：P1 = C + (T-C)/3, P2 = C + 2(T-C)/3
            mQx1 = x0 + dx / 3.0; mQy1 = y0 + dy / 3.0;
            mQx2 = x0 + dx * 2.0 / 3.0; mQy2 = y0 + dy * 2.0 / 3.0;
            T = 0.24; // Codex 短路径 PathState: 0.24 / 0.84 / 12.0
        }
        else
        {
            mShort = false;
            // 长路径：L=clamp(0.419603*d,48,640), M=clamp(0.15*d,48,640)
            // P1 = C + L*d_dir, P2 = T - M*d_dir, d_dir=(-0.694658,0.71934)
            double L = Math.Min(640.0, Math.Max(48.0, 0.419603 * dist));
            double M = Math.Min(640.0, Math.Max(48.0, 0.15 * dist));
            mQx1 = x0 + M_DX * L; mQy1 = y0 + M_DY * L;
            mQx2 = x1 - M_DX * M; mQy2 = y1 - M_DY * M;
            // 0x1400586d5 路径统计（24 段折线弧长/转角）→ 0x140050423 时长公式
            double arc = 0, turn = 0, maxTurn = 0, px = x0, py = y0, pdeg = 0; bool hasAng = false;
            for (int i = 1; i <= 24; i++)
            {
                double t = i / 24.0; double qx = BezX(t), qy = BezY(t);
                double sx = qx - px, sy = qy - py; arc += Math.Sqrt(sx * sx + sy * sy);
                double dg = Math.Atan2(sy, sx) * 180.0 / Math.PI;
                if (hasAng)
                {
                    double da = dg - pdeg; while (da > 180) da -= 360; while (da < -180) da += 360;
                    double ad = Math.Abs(da); turn += ad; if (ad > maxTurn) maxTurn = ad;
                }
                hasAng = true; pdeg = dg; px = qx; py = qy;
            }
            double turnRad = turn * Math.PI / 180.0;
            double x0c = Clamp01((arc - 180.0) / 760.0);
            double t1 = Clamp01((arc / dist - 1.0) / 0.55);
            double t2 = Clamp01(turnRad / 4.39823);
            double t3 = Clamp01(maxTurn / 1.25);
            T = 0.9 * (0.04 + 0.28 * x0c + 0.42 * t1 + 0.38 * t2 + 0.20 * t3);
            T = Math.Max(0.12, Math.Min(2.2, T));
        }
        double zeta = mShort ? 0.84 : 0.90;
        double eps = mShort ? 12.0 : 0.01;

        // 弹簧 ODE 积分（0x1400507da..0x140050956）：
        // ω=2π/T, 2ζω=2ζω, v += (ω²(1-p) - 2ζω·v)*dt; p += v*dt; dt=1/60
        double w = 2.0 * Math.PI / T, twoD = 2.0 * zeta * w;
        double dt = 1.0 / 60.0;
        double p = 0, v = 0, tt = 0;
        mN = 0;
        // sample 0 (t=0, p=0, angle=TiltAt(0), scale=1)
        double prevA = TiltAt(0);
        mT[0] = 0; mPr[0] = 0; mAn[0] = prevA; mSc[0] = 1.0; mN = 1;
        for (int k = 1; k < M_MAXS; k++)
        {
            double ax = w * w * (1.0 - p) - twoD * v;
            v += ax * dt;
            p += v * dt;
            tt += dt;
            bool done = false;
            if ((Math.Abs(v) <= eps && p >= 0.999) || tt >= 5.0) { p = 1.0; v = 0.0; done = true; }
            double pc = Clamp01(p);
            // 挤压：s = 1 / (1 + 1.5*min(1, |(vx+vy)*0.5|/3000))，其中 (vx,vy)=dPos/dp * dp/dt
            double vx = dBx(pc) * v, vy = dBy(pc) * v;
            double sq = 1.0 / (1.0 + 1.5 * Math.Min(1.0, Math.Abs((vx + vy) * 0.5) / 3000.0));
            double ang = TiltAt(pc);
            // unwrap：相邻角差回绕到 [-180,180) 再累加（0x1400512dc 附近）
            double rel = ang - prevA; while (rel > 180) rel -= 360; while (rel < -180) rel += 360;
            ang = prevA + rel; prevA = ang;
            mT[mN] = tt; mPr[mN] = pc; mAn[mN] = ang; mSc[mN] = sq; mN++;
            if (done) break;
        }
        mTotalT = tt; mDurS = Math.Max(tt, 0.001);
    }

    void SampleMotion(double tau, out double p, out double ang, out double sc)
    {
        if (mN <= 0) { p = 1; ang = 0; sc = 1; return; }
        if (tau <= 0) { p = mPr[0]; ang = mAn[0]; sc = mSc[0]; return; }
        if (tau >= 1) { p = mPr[mN - 1]; ang = mAn[mN - 1]; sc = mSc[mN - 1]; return; }
        double t = tau * mTotalT;
        int lo = 0, hi = mN - 1;
        while (lo + 1 < hi) { int mid = (lo + hi) / 2; if (mT[mid] <= t) lo = mid; else hi = mid; }
        double span = mT[hi] - mT[lo];
        double f = span > 1e-9 ? (t - mT[lo]) / span : 1.0;
        p = mPr[lo] + (mPr[hi] - mPr[lo]) * f;
        ang = mAn[lo] + (mAn[hi] - mAn[lo]) * f;
        sc = mSc[lo] + (mSc[hi] - mSc[lo]) * f;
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
        if (kind == "click" || kind == "press") pressAnimT = now;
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
            double el = (now - mStart) / 1000.0;
            double tau = Math.Max(0.0, Math.Min(1.0, el / mDurS));
            double p, ang, sc;
            SampleMotion(tau, out p, out ang, out sc);
            curX = Cubic(mQx0, mQx1, mQx2, mQx3, p);
            curY = Cubic(mQy0, mQy1, mQy2, mQy3, p);
            curRot = ang; curScaleY = sc;
            SampleTrail(now);
            if (tau >= 1.0)
            {
                curX = seg.x1; curY = seg.y1; curRot = 0.0; curScaleY = 1.0;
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
            curRot = 0.0; curScaleY = 1.0;
            SampleTrail(now);
            if (u >= 1.0) drag = null;
        }
        if (pressAnimT > 0 && now - pressAnimT > 600) pressAnimT = -1e9;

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
                      (pressStart > 0 && now - pressStart < 230) || (pressAnimT > 0 && now - pressAnimT < 500) || alpha < 1f || !wantVisible;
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
        pressAnimT = -1e9;
        curRot = 0.0; curScaleY = 1.0;
        forceHidden = false;
        lastPointAt = -1e9;
    }

    static int ClampA(int a) { return a < 0 ? 0 : (a > 255 ? 255 : a); }

    float TX(double wx, int baseX) { return OX + (float)(wx - baseX); }
    float TY(double wy, int baseY) { return OY + (float)(wy - baseY); }

    // ===== Codex 光标矢量光栅化 =====
    void EnsureSprites()
    {
        if (sprCursor != null) return;
        // Codex: 18px 盒子（画布 126 逻辑px，盒原点 58.5）→ 这里按 ART_DPR×SS 放大绘制
        int S = (int)Math.Round(ART_DPR * SS);           // 每归一化单位的像素数
        int pad = 10;
        int B = (int)Math.Ceiling(ART_SPAN * S) + pad * 2;
        Bitmap hi = new Bitmap(B, B, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(hi))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.CompositingMode = CompositingMode.SourceOver;
            g.Clear(Color.FromArgb(0, 0, 0, 0));
            int n = ART_PTS.Length / 2;
            PointF[] pts = new PointF[n];
            for (int i = 0; i < n; i++)
                pts[i] = new PointF(pad + (ART_PTS[i * 2] - ART_MIN_U) * S, pad + (ART_PTS[i * 2 + 1] - ART_MIN_V) * S);
            using (GraphicsPath path = new GraphicsPath())
            {
                path.AddPolygon(pts);
                // 填充 RGB(0.03,0.03,0.03) 不透明（Codex 0x3cf5c28f / 0x3f800000）
                using (SolidBrush fb = new SolidBrush(Color.FromArgb(255, 8, 8, 8))) g.FillPath(fb, path);
                // 描边 白色 alpha 0.8（0x3f4ccccd），线宽 2/18 盒
                using (Pen pen = new Pen(Color.FromArgb(204, 255, 255, 255), (ART_STROKE / ART_BOX) * S))
                {
                    pen.LineJoin = LineJoin.Round;
                    g.DrawPath(pen, path);
                }
            }
        }
        float hxHi = pad + (ART_HOT_U - ART_MIN_U) * S;
        float hyHi = pad + (ART_HOT_V - ART_MIN_V) * S;
        int W1 = (int)Math.Round((double)B / SS);
        sprCursor = new Bitmap(W1, W1, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(sprCursor))
        {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.CompositingMode = CompositingMode.SourceCopy;
            g.DrawImage(hi, new Rectangle(0, 0, W1, W1), new Rectangle(0, 0, B, B), GraphicsUnit.Pixel);
        }
        hi.Dispose();
        sprHotX = hxHi / SS;
        sprHotY = hyHi / SS;
        sprFog = BuildFog(sprHotX, sprHotY, out fogOffX, out fogOffY);
    }

    // 1:1 复刻 Codex fog（0x140054000–0x140054d59）：126×126 透明位图上用 #339cff、alpha 0.5
    // 填充圆（圆心=盒原点+(6,7)、半径 28），再按 D2D1 GaussianBlur（σ=16，画布外透明）高斯模糊。
    static Bitmap BuildFog(float hotX, float hotY, out float offX, out float offY)
    {
        int w = FOG_CANVAS, h = FOG_CANVAS;
        float cx = FOG_ORIGIN + FOG_CENTER_X, cy = FOG_ORIGIN + FOG_CENTER_Y;
        float r = FOG_RADIUS, r2 = r * r;
        float[] cov = new float[w * h];
        const int SUB = 16;
        int x0 = Math.Max(0, (int)Math.Floor(cx - r - 1f)), x1 = Math.Min(w - 1, (int)Math.Ceiling(cx + r + 1f));
        int y0 = Math.Max(0, (int)Math.Floor(cy - r - 1f)), y1 = Math.Min(h - 1, (int)Math.Ceiling(cy + r + 1f));
        for (int y = y0; y <= y1; y++)
        {
            for (int x = x0; x <= x1; x++)
            {
                float dxc = x + 0.5f - cx, dyc = y + 0.5f - cy;
                float d2 = dxc * dxc + dyc * dyc;
                if (d2 > (r + 0.8f) * (r + 0.8f)) continue;
                if (d2 < (r - 0.8f) * (r - 0.8f)) { cov[y * w + x] = 1f; continue; }
                int hit = 0;
                for (int sy = 0; sy < SUB; sy++)
                {
                    float py = y + (sy + 0.5f) / SUB - cy;
                    float py2 = py * py;
                    for (int sx = 0; sx < SUB; sx++)
                    {
                        float px = x + (sx + 0.5f) / SUB - cx;
                        if (px * px + py2 <= r2) hit++;
                    }
                }
                cov[y * w + x] = hit / (float)(SUB * SUB);
            }
        }
        // 可分离高斯卷积，画布外按透明（D2D1_BORDER_MODE_SOFT 默认）
        int rad = (int)Math.Ceiling(FOG_SIGMA * 4.0f);
        float[] kern = new float[rad * 2 + 1];
        double sum = 0;
        for (int k = -rad; k <= rad; k++)
        {
            double v = Math.Exp(-(k * k) / (2.0 * FOG_SIGMA * FOG_SIGMA));
            kern[k + rad] = (float)v; sum += v;
        }
        for (int k = 0; k < kern.Length; k++) kern[k] = (float)(kern[k] / sum);
        float[] tmp = new float[w * h];
        for (int y = 0; y < h; y++)
        {
            int row = y * w;
            for (int x = 0; x < w; x++)
            {
                float acc = 0f;
                int k0 = Math.Max(-rad, -x), k1 = Math.Min(rad, w - 1 - x);
                for (int k = k0; k <= k1; k++) acc += cov[row + x + k] * kern[k + rad];
                tmp[row + x] = acc;
            }
        }
        Bitmap bmpOut = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        for (int y = 0; y < h; y++)
        {
            for (int x = 0; x < w; x++)
            {
                float acc = 0f;
                int k0 = Math.Max(-rad, -y), k1 = Math.Min(rad, h - 1 - y);
                for (int k = k0; k <= k1; k++) acc += tmp[(y + k) * w + x] * kern[k + rad];
                int alpha = ClampA((int)(Math.Min(1f, acc * FOG_OPACITY) * 255f + 0.5f));
                if (alpha > 0) bmpOut.SetPixel(x, y, Color.FromArgb(alpha, 51, 156, 255));
            }
        }
        // 与箭头同一热点坐标系：箭头盒原点实际落在本地 (anchorL + hotX)；画布像素 (FOG_ORIGIN,FOG_ORIGIN) 对齐盒原点
        offX = -(int)Math.Round(hotX) + hotX - FOG_ORIGIN;
        offY = -(int)Math.Round(hotY) + hotY - FOG_ORIGIN;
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

        EnsureSprites();

        // 指针本体：Codex 两层 fog + 矢量箭头；按 motion 关键帧做旋转倾斜(curRot) + Y 轴挤压(curScaleY)，
        // 另叠加按压脉冲（pressed state：按下时缩到 0.86 并在 ~0.3s 内弹回）。旋转/缩放围绕 18px 设计盒中心。
        double pressS = 1.0;
        if (pressAnimT > 0)
        {
            double pp = (now - pressAnimT) / 1000.0;
            if (pp >= 0 && pp < 0.36) pressS = 1.0 - 0.14 * Math.Sin(Math.PI * pp / 0.36);
        }
        GraphicsState saved = rg.Save();
        float pivX = ART_BOX * 0.5f, pivY = ART_BOX * 0.5f;
        rg.TranslateTransform(hx + pivX, hy + pivY);
        rg.RotateTransform((float)curRot);
        rg.ScaleTransform((float)pressS, (float)(pressS * curScaleY));
        rg.TranslateTransform(-pivX, -pivY);
        using (ImageAttributes ia = new ImageAttributes())
        {
            float[][] cm = new float[][] {
                new float[]{1,0,0,0,0}, new float[]{0,1,0,0,0}, new float[]{0,0,1,0,0},
                new float[]{0,0,0, a, 0}, new float[]{0,0,0,0,1} };
            ia.SetColorMatrix(new ColorMatrix(cm));
            int anchorL = -(int)Math.Round(sprHotX), anchorT = -(int)Math.Round(sprHotY);
            if (sprFog != null)
            {
                GraphicsState fs = rg.Save();
                rg.TranslateTransform(fogOffX, fogOffY);
                rg.DrawImage(sprFog, new Rectangle(0, 0, sprFog.Width, sprFog.Height), 0, 0, sprFog.Width, sprFog.Height, GraphicsUnit.Pixel, ia);
                rg.Restore(fs);
            }
            if (sprCursor != null) rg.DrawImage(sprCursor, new Rectangle(anchorL, anchorT, sprCursor.Width, sprCursor.Height), 0, 0, sprCursor.Width, sprCursor.Height, GraphicsUnit.Pixel, ia);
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
        if (sprFog != null) sprFog.Dispose();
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