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
    // 残影向移动反方向拖出，画布放大到 640（四周各留 320px，保证 214px 尾迹 + 模糊雾半径不被窗口裁切）。
    const int W = 640, H = 640;
    const int OX = 320, OY = 320;        // hotspot position inside the overlay window
    const uint SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10, SWP_SHOWWINDOW = 0x40, SWP_HIDEWINDOW = 0x80;
    const uint GW_HWNDPREV = 3;
    const uint GA_ROOT = 2;
    const int DWMWA_CLOAKED = 14;
    const int GWL_EXSTYLE = -20, WS_EX_TOPMOST = 0x8;
    static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);

    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int CX, CY; }
    [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    struct BLENDFUNCTION { public byte BlendOp, BlendFlags, SourceConstantAlpha, AlphaFormat; }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateWindowEx(uint exStyle, string className, string windowName, uint style, int x, int y, int cx, int cy, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int nIndex);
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
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);
    [DllImport("user32.dll")] static extern IntPtr GetLastActivePopup(IntPtr hWnd);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int nIndex);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
    [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint uPeriod);
    [DllImport("winmm.dll")] static extern uint timeEndPeriod(uint uPeriod);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool PeekMessage(out MSG msg, IntPtr hWnd, uint min, uint max, uint remove);
    [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG msg);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr DispatchMessage(ref MSG msg);

    class MoveSeg
    {
        public double start;
        public int id;
        public string kind; public int count; public double holdMs, dragX, dragY, dragDur;
        // CursorTransitionState（内部坐标 y-up）
        public bool isStraight;
        public double sx, sy, ex, ey, dirx, diry, response, progress, px, py, chord;
        public double baseRot, tilt, axis, scaleX, scaleY, pivotX;
        public MotionPathData path;
        public SpringScalar progSpring, baseRotSpring, axisSpring, tiltSpring, scaleYSpring;
    }
    class DragSeg { public double x0, y0, x1, y1, start, dur; }
    class Ripple { public double x, y, start, delay, maxR; }

    // ===== 官方 CursorTransitionGeometry（Swift helper）数据模型 =====
    class BezSegData
    {
        public double ex, ey, c1x, c1y, c2x, c2y;
    }
    class MotionMeasurement
    {
        public double length, angleEnergy, maxAngleChange, totalTurn;
        public bool staysInBounds;
    }
    class MotionPathData
    {
        public double sx, sy, ex, ey;
        public bool rotatesAlongPath, hasArc;
        public double response;
        public List<BezSegData> segs = new List<BezSegData>();
        public MotionMeasurement meas;
        public double score;

        public double SamplePoint(double t, out double tanx, out double tany, out double posx, out double posy)
        {
            int n = segs.Count;
            if (n <= 0) { tanx = 0; tany = 0; posx = sx; posy = sy; return 0; }
            int idx; double local;
            if (t <= 0) { idx = 0; local = 0; }
            else if (t >= 1) { idx = n - 1; local = 1; }
            else
            {
                double ft = t * n;
                idx = (int)Math.Floor(ft);
                if (idx < 0) idx = 0;
                if (idx >= n) idx = n - 1;
                local = ft - idx;
            }
            double p0x, p0y;
            if (idx == 0) { p0x = sx; p0y = sy; }
            else { p0x = segs[idx - 1].ex; p0y = segs[idx - 1].ey; }
            BezSegData sg = segs[idx];
            double u = 1.0 - local;
            posx = u * u * u * p0x + 3 * u * u * local * sg.c1x + 3 * u * local * local * sg.c2x + local * local * local * sg.ex;
            posy = u * u * u * p0y + 3 * u * u * local * sg.c1y + 3 * u * local * local * sg.c2y + local * local * local * sg.ey;
            tanx = 3 * u * u * (sg.c1x - p0x) + 6 * u * local * (sg.c2x - sg.c1x) + 3 * local * local * (sg.ex - sg.c2x);
            tany = 3 * u * u * (sg.c1y - p0y) + 6 * u * local * (sg.c2y - sg.c1y) + 3 * local * local * (sg.ey - sg.c2y);
            return 1;
        }
    }
    class SpringScalar
    {
        public double x, v, target, response, damping, accum;
        const double DT = 1.0 / 240.0;
        public SpringScalar(double response, double damping, double x0, double target0)
        {
            this.response = response; this.damping = damping; this.x = x0; this.target = target0; this.v = 0; this.accum = 0;
        }
        public void Advance(double sec)
        {
            if (sec <= 0) return;
            accum += sec;
            if (accum > 0.2) accum = 0.2;
            while (accum >= DT - 1e-12)
            {
                Step(DT);
                accum -= DT;
            }
        }
        void Step(double dt)
        {
            double w = 2.0 * Math.PI / response;
            double k = w * w;
            double c = 2.0 * damping * w;
            // VelocityVerlet 框架（官方 sub_1402C4A40 构造、dt=1/240）
            double a0 = -k * (x - target) - c * v;
            double vh = v + a0 * (0.5 * dt);
            double x1 = x + vh * dt;
            double a1 = -k * (x1 - target) - c * vh;
            double v1 = vh + a1 * (0.5 * dt);
            x = x1; v = v1;
        }
    }

    readonly bool allowCapture;
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly Bitmap bmp = new Bitmap(W, H, PixelFormat.Format32bppArgb);
    readonly Queue<string> inbox = new Queue<string>();
    readonly object inboxLock = new object();
    readonly List<Ripple> ripples = new List<Ripple>();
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
    const int FOG_CANVAS = 126;                       // 画布边长（96dpi）
    const float FOG_SIGMA = 12.0f;   // Swift sub_140140190: sigma = 12*scale
    const float FOG_INNER = 21.0f;   // Swift sub_140140190: innerRadius = 21*scale
    const float FOG_CX = 64.5f, FOG_CY = 65.5f;
    const float FOG_OPACITY = 0.50f;
    const double VIS_BLUR_RADIUS = 7.0;               // CursorVisibilityConfiguration.blurRadius
    const double VIS_DURATION_MS = 440.0;             // CursorVisibilityConfiguration.duration = 0.44s
    Bitmap sprArt, sprArtBlur, sprFog, sprFogBlur;
    // Swift CursorMotionConfiguration 默认值（0x140284660 构造）：
    // CursorScootDeformation 无历史残影池，而是对整只光标沿运动轴做拉伸/压扁/倾斜，
    // 配合展示时的 visibility fade（模糊层 blurOpacity 1→0、compositeOpacity 0→1）。
    const double SCOOT_STRETCH_X = 0.38;          // scootStretchXAmount
    const double SCOOT_SQUASH_Y = 0.18;           // scootSquashYAmount
    const double SCOOT_PIVOT_X = 0.5;             // scootStretchPivotX
    const double SCOOT_ROTATION_MAX = 76.0;       // scootRotationMax
    const double SCOOT_TILT_X = 0.75, SCOOT_TILT_Y = 0.62;
    const double BASE_ROT_RESPONSE = 0.09;        // scootBaseRotationResponse
    const double BASE_ROT_DAMPING = 0.86;         // scootBaseRotationDampingFraction
    double compositeOpacity = 0.0, blurOpacity = 1.0;
    double showStart = -1e9, hideStart = -1e9;
    double hideFromComp = 1.0, hideFromBlur = 0.0;
    bool showing = false, hiding = false;
    // 当前帧 12 参 pose（Swift Cursor.pose），由 Step 按 Swift 公式生成
    double poseBaseRot = 0.0, poseTilt = 0.0, poseAxis = 0.0;
    double poseScaleX = 1.0, poseScaleY = 1.0, posePivotX = 0.5;
    double proportionalScale = 1.0; // 按压缩放：1.0→PRESS_SCALE→1.0（官方 1.0→0.7 太软太慢，看不清，改为更干脆的轻微下压）
    SpringScalar propScaleSpring = new SpringScalar(0.18, 0.72, 1.0, 1.0);
    double pressEndAt = -1e9;
    // 点击/滚动反馈：箭头轻微缩小 + fog 光晕略放大 + 单圈落点扩散涟漪
    const double PRESS_SCALE = 0.91;
    const double PRESS_HOLD_CLICK_MS = 120.0;
    const double PRESS_HOLD_SCROLL_MS = 90.0;
    const double FOG_PRESS_GROW = 0.12;  // 按下时 fog 半径最多放大 12%
    const double RIPPLE_MS = 260.0;
    const double RIPPLE_R0 = 5.0;
    const double RIPPLE_R1 = 26.0;
    const double RIPPLE_ALPHA = 0.34;
    // 0.3s 彗星尾：只记录光圈历史点，按年龄缩窄淡出；箭头永不进残影
    const double TRAIL_GHOST_MS = 533.0;
    const float TRAIL_HEAD_OPACITY = 0.24f;
    const double TRAIL_SAMPLE_MS = 12.0;
    const double TRAIL_CONNECT_STEP = 6.0;
    const float TRAIL_MIN_SCALE = 0.025f;
    const int TRAIL_LEVELS = 16;
    class TrailPoint
    {
        public double t, x, y;
    }
    List<TrailPoint> trailPts = new List<TrailPoint>();
    double lastTrailSampleAt = -1e9, lastTrailSampleX = 1e18, lastTrailSampleY = 1e18;
    Bitmap[] fogTrailLevels;
    float[] fogTrailScales;
    ColorMatrix trailCm = new ColorMatrix();
    ImageAttributes trailAttr = new ImageAttributes();
    const int TRAIL_MAX_DRAWS = 40;
    double poseBlur = 0.0; // 运动形变包络 → 模糊层权重（Swift blurOpacity 的运动项）
    SpringScalar freeRotSpring = new SpringScalar(BASE_ROT_RESPONSE, BASE_ROT_DAMPING, 0.0, 0.0);
    IntPtr hwnd = IntPtr.Zero;

    volatile bool quit = false;
    bool hasPos = false;
    bool isShown = false;
    float alpha = 0f;
    bool forceHidden = false;
    // 绑定目标窗口：随窗口移动/缩放按相对比例跟随，窗口关闭/最小化时隐藏光标
    IntPtr attachedHwnd = IntPtr.Zero;
    RECT lastWinRect;
    bool hasLastWinRect = false;
    double lastWinRectPollAt = -1e9;
    bool windowSuspended = false;
    double lastPointAt = -1e9;
    double lastTickAt = 0;
    double pressStart = -1e9;
    int bowSign = 1;
    int nextWait = 25;
    double curX, curY;
    MoveSeg seg = null;
    // ===== 官方 CursorMotionConfiguration / CursorTransition（Swift helper） =====
    const double M_SPLIT = 196.0;                         // scootDistanceThreshold
    const double CLICK_ANGLE = -44.0;                     // clickAngle
    const double START_HANDLE = 0.41960295031576633;      // startHandleFraction
    const double END_HANDLE = 0.15;                       // endpointHandleFraction
    const double ARC_SIZE = 0.2765523188064277;           // arcSize
    const double ARC_FLOW = 0.5783555327868779;           // arcFlow
    const double BOUNDS_MARGIN = 20.0;                    // boundsMargin
    const double SPRING_SCALER = 0.9;                     // springResponseScaler
    const double RESPONSE_MIN = 0.12, RESPONSE_MAX = 2.2;
    const double PROGRESS_DAMP_CURVE = 0.9;               // springDampingFraction
    const double SCOOT_POS_RESPONSE = 0.24;               // scootPositionResponse
    const double SCOOT_POS_DAMPING = 0.84;                // scootPositionDampingFraction
    const double AXIS_RESPONSE = 0.07, AXIS_DAMPING = 0.82;
    const double STRETCH_RESPONSE = 0.095, STRETCH_DAMPING = 0.72;
    const double TILT_RESPONSE = 0.055, TILT_DAMPING = 0.76;
    const double TERMINAL_BLEND_START = 0.99;             // terminalTangentBlendStart
    const double FINISH_PROGRESS = 0.995, FINISH_DISTANCE = 3.157;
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
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.CompositingMode = CompositingMode.SourceOver;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAlias;
        return g;
    }

    public void CreateOverlay()
    {
        // WS_POPUP; WS_EX_LAYERED|WS_EX_TRANSPARENT|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE。
        // 注意不要 WS_EX_TOPMOST：指针必须和它所属的目标窗口处在同一显示层（z 序），
        // 否则目标窗口被别的软件盖住时，指针还会浮在最上层，看起来像在点上面的软件。
        uint ex = 0x08080000u | 0x80u | 0x20u;
        hwnd = CreateWindowEx(ex, "STATIC", "win-do-cursor", 0x80000000u, 0, 0, W, H, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        if (hwnd == IntPtr.Zero) throw new InvalidOperationException("CreateWindowEx failed");
        if (!allowCapture)
        {
            try { SetWindowDisplayAffinity(hwnd, 0x11); } catch { } // WDA_EXCLUDEFROMCAPTURE
        }
        // 保持隐藏；显示时由 EnsureShown 插到目标窗口正上方。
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

    static bool HasTrue(string line, string key)
    {
        return Regex.IsMatch(line, "\"" + Regex.Escape(key) + "\"\\s*:\\s*true");
    }
    void AttachWindow(IntPtr h)
    {
        attachedHwnd = h;
        hasLastWinRect = false;
        lastWinRectPollAt = -1e9;
        windowSuspended = false;
    }
    bool TryGetLiveRect(out RECT r)
    {
        r = new RECT();
        if (attachedHwnd == IntPtr.Zero) return false;
        if (!IsWindow(attachedHwnd)) return false;
        if (!GetWindowRect(attachedHwnd, out r)) return false;
        return r.Right > r.Left && r.Bottom > r.Top;
    }
    // 目标窗口的顶层根窗口 + 它当前活动的 owned 弹窗（例如另存为/确认对话框）。
    IntPtr RootOf(IntPtr h)
    {
        if (h == IntPtr.Zero) return IntPtr.Zero;
        IntPtr root = GetAncestor(h, GA_ROOT);
        return root != IntPtr.Zero ? root : h;
    }
    IntPtr AnchorTarget()
    {
        if (attachedHwnd == IntPtr.Zero || !IsWindow(attachedHwnd)) return IntPtr.Zero;
        IntPtr root = RootOf(attachedHwnd);
        try
        {
            IntPtr pop = GetLastActivePopup(root);
            if (pop != IntPtr.Zero && pop != root && pop != hwnd && IsWindowVisible(pop) && !IsCloakedWindow(pop))
                return pop;
        }
        catch { }
        return root;
    }
    // 隐藏/在其他虚拟桌面上的窗口：DwmGetWindowAttribute(DWMWA_CLOAKED) 非 0。
    bool IsCloakedWindow(IntPtr h)
    {
        try
        {
            int cloaked = 0;
            if (DwmGetWindowAttribute(h, DWMWA_CLOAKED, out cloaked, 4) == 0) return cloaked != 0;
        }
        catch { }
        return false;
    }
    bool IsTopmostWindow(IntPtr h)
    {
        try { return (GetWindowLong(h, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0; }
        catch { return false; }
    }
    // 把指针层插在目标窗口正上方（同一 z 序层）：盖住目标窗口的其它软件也会盖住指针，
    // 目标窗口在前台时指针才显示在它上面；不会再有指针浮在最上层压着别的软件的错位感。
    // SetWindowPos 的 hWndInsertAfter 语义是“排在该窗口之后（下面）”，所以这里传入的是
    // 当前压在目标窗口上方的那个窗口（InsertAfter=上方邻居 → 指针落在邻居和目标之间）。
    void AnchorAboveTarget(bool show)
    {
        IntPtr target = AnchorTarget();
        if (target == IntPtr.Zero || target == hwnd)
        {
            if (show) SetWindowPos(hwnd, IntPtr.Zero, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
            return;
        }
        IntPtr above = GetWindow(target, GW_HWNDPREV);
        if (!show && above == hwnd) return; // 已紧贴在目标窗口上方
        IntPtr after;
        if (IsTopmostWindow(target))
        {
            after = (above != IntPtr.Zero && IsTopmostWindow(above)) ? above : HWND_TOPMOST;
        }
        else
        {
            after = (above != IntPtr.Zero && !IsTopmostWindow(above)) ? above : IntPtr.Zero; // HWND_TOP（普通层顶部）
        }
        uint flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | (show ? SWP_SHOWWINDOW : 0u);
        SetWindowPos(hwnd, after, 0, 0, 0, 0, flags);
    }
    void ClampToRect(ref double x, ref double y, RECT r)
    {
        double w = r.Right - r.Left, h = r.Bottom - r.Top;
        double m = Math.Min(16.0, Math.Min(w, h) * 0.25);
        x = Clamp(x, r.Left + m, r.Right - m);
        y = Clamp(y, r.Top + m, r.Bottom - m);
    }
    void SupersedeSeg()
    {
        if (seg == null) return;
        int oldId = seg.id;
        seg = null;
        if (oldId >= 0) Send("{\"id\":" + oldId + ",\"ok\":true,\"superseded\":true}");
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
            attachedHwnd = IntPtr.Zero;
            windowSuspended = false;
            hasLastWinRect = false;
            if (id >= 0) Send("{\"id\":" + id + ",\"ok\":true}");
            return;
        }
        if (op == "attach")
        {
            double h = Num(line, "hwnd", 0);
            if (h > 0) AttachWindow(new IntPtr((long)h));
            if (id >= 0) Send("{\"id\":" + id + ",\"ok\":true}");
            return;
        }
        // 基点定位：窗口刚接管时指针立即出现在窗口中心（实时窗口矩形），不做滑动，立刻可见。
        if (op == "place")
        {
            double pnow = clock.Elapsed.TotalMilliseconds;
            double hwn = Num(line, "hwnd", 0);
            if (hwn > 0) AttachWindow(new IntPtr((long)hwn));
            RECT wr;
            bool haveRect = TryGetLiveRect(out wr);
            double qx, qy;
            double rx, ry;
            if (HasTrue(line, "center") && haveRect)
            {
                qx = (wr.Left + wr.Right) * 0.5;
                qy = (wr.Top + wr.Bottom) * 0.5;
            }
            else if (haveRect && HasNum(line, "rx", out rx) && HasNum(line, "ry", out ry))
            {
                qx = wr.Left + rx; qy = wr.Top + ry;
            }
            else if (!HasNum(line, "x", out qx) || !HasNum(line, "y", out qy))
            {
                if (id >= 0) Send("{\"id\":" + id + ",\"ok\":false}");
                return;
            }
            if (haveRect) { ClampToRect(ref qx, ref qy, wr); lastWinRect = wr; hasLastWinRect = true; }
            if (seg != null)
            {
                int oldId = seg.id;
                seg = null;
                if (oldId >= 0) Send("{\"id\":" + oldId + ",\"ok\":true,\"superseded\":true}");
            }
            drag = null;
            curX = qx; curY = qy; hasPos = true; alpha = 1f; forceHidden = false; lastPointAt = pnow;
            windowSuspended = false;
            ripples.Clear(); pressStart = -1e9; pressEndAt = -1e9;
            proportionalScale = 1.0; propScaleSpring.x = 1.0; propScaleSpring.v = 0.0; propScaleSpring.target = 1.0; propScaleSpring.accum = 0.0;
            poseBaseRot = 0.0; poseTilt = 0.0; poseAxis = 0.0; poseScaleX = 1.0; poseScaleY = 1.0; posePivotX = SCOOT_PIVOT_X;
            ResetFreeRot();
            compositeOpacity = 1.0; blurOpacity = 0.0; showing = false; hiding = false;
            ResetTrail();
            lastTrailSampleAt = pnow; lastTrailSampleX = curX; lastTrailSampleY = curY;
            EnsureShown(pnow);
            Step();
            if (id >= 0) Send("{\"id\":" + id + ",\"ok\":true,\"placed\":true}");
            return;
        }
        if (op != "point") { if (id >= 0) Send("{\"id\":" + id + ",\"ok\":true}"); return; }

        double hwndN = Num(line, "hwnd", 0);
        if (hwndN > 0 && attachedHwnd != new IntPtr((long)hwndN)) AttachWindow(new IntPtr((long)hwndN));
        RECT liveRect;
        bool liveOk = TryGetLiveRect(out liveRect);
        double x = 0, y = 0;
        bool haveRx = HasNum(line, "rx", out x) && HasNum(line, "ry", out y) && liveOk;
        if (haveRx) { x = liveRect.Left + x; y = liveRect.Top + y; }
        else if (!HasNum(line, "x", out x) || !HasNum(line, "y", out y)) { if (id >= 0) Send("{\"id\":" + id + ",\"ok\":false}"); return; }
        string kind = Str(line, "gesture");
        if (string.IsNullOrEmpty(kind)) kind = "move";
        int count = Math.Max(1, Math.Min(9, (int)Num(line, "count", 1)));
        double holdMs = Math.Max(0, Num(line, "holdMs", 0));
        double toX = Num(line, "toX", x), toY = Num(line, "toY", y);
        double toxR, toyR;
        if (liveOk && HasNum(line, "toRx", out toxR) && HasNum(line, "toRy", out toyR)) { toX = liveRect.Left + toxR; toY = liveRect.Top + toyR; }
        double dragDur = Math.Max(80, Math.Min(10000, Num(line, "durationMs", 360)));
        if (liveOk) { lastWinRect = liveRect; hasLastWinRect = true; }

        double now = clock.Elapsed.TotalMilliseconds;
        forceHidden = false;
        lastPointAt = now;
        if (windowSuspended)
        {
            windowSuspended = false;
            showing = false; hiding = false; alpha = 1f; compositeOpacity = 1.0; blurOpacity = 0.0;
        }
        if (hiding)
        {
            // 重新出现：取官方隐藏终值（compositeOpacity 1, blurOpacity 0）
            hiding = false; alpha = 1f; compositeOpacity = 1.0; blurOpacity = 0.0;
        }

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
            alpha = 1f; proportionalScale = 1.0; propScaleSpring.x = 1.0; propScaleSpring.v = 0.0; propScaleSpring.target = 1.0; propScaleSpring.accum = 0.0; pressEndAt = -1e9; poseBaseRot = 0.0; poseTilt = 0.0; poseAxis = 0.0; poseScaleX = 1.0; poseScaleY = 1.0; posePivotX = SCOOT_PIVOT_X;
            ResetFreeRot();
            compositeOpacity = 0.0; blurOpacity = 1.0; showStart = now; showing = true; hiding = false;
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
        s.start = now; s.id = id;
        s.kind = kind; s.count = count; s.holdMs = holdMs;
        s.dragX = toX; s.dragY = toY; s.dragDur = dragDur;
        BuildTransition(s, curX, curY, x, y, now);
        seg = s;
        EnsureShown(now);
    }

    static double Clamp01(double v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

static double Clamp(double v, double lo, double hi) { return v < lo ? lo : (v > hi ? hi : v); }
    static double Wrap180(double a) { while (a > 180.0) a -= 360.0; while (a <= -180.0) a += 360.0; return a; }
    static double ClickSin() { return Math.Sin(CLICK_ANGLE * Math.PI / 180.0); }
    static double ClickCos() { return Math.Cos(CLICK_ANGLE * Math.PI / 180.0); }

    // 官方 Swift helper 内部坐标：y 轴向上；与 win-do 屏幕坐标 y-down 互为取反。
    static void GetInternalBounds(out double minX, out double minY, out double maxX, out double maxY)
    {
        int sx = GetSystemMetrics(76), sy = GetSystemMetrics(77), sw = GetSystemMetrics(78), sh = GetSystemMetrics(79);
        if (sw <= 0 || sh <= 0) { sx = 0; sy = 0; sw = 1920; sh = 1080; }
        minX = sx; maxX = sx + sw;
        minY = -(sy + sh); maxY = -sy;
    }

    // Swift sub_140285530：每段 24 次采样，统计弧长/角度能量/最大转角/总转角/是否在屏幕内
    static MotionMeasurement MeasurePath(MotionPathData path, double minX, double minY, double maxX, double maxY)
    {
        MotionMeasurement m = new MotionMeasurement();
        double prevx = path.sx, prevy = path.sy;
        double prevAng = 0.0; bool firstAng = true;
        double bx0 = minX + BOUNDS_MARGIN, bx1 = maxX - BOUNDS_MARGIN;
        double by0 = minY + BOUNDS_MARGIN, by1 = maxY - BOUNDS_MARGIN;
        bool inside = true;
        double p0x = path.sx, p0y = path.sy;
        for (int si = 0; si < path.segs.Count; si++)
        {
            BezSegData sg = path.segs[si];
            for (int k = 1; k <= 24; k++)
            {
                double t = k / 24.0, u = 1.0 - t;
                double x = u * u * u * p0x + 3 * u * u * t * sg.c1x + 3 * u * t * t * sg.c2x + t * t * t * sg.ex;
                double y = u * u * u * p0y + 3 * u * u * t * sg.c1y + 3 * u * t * t * sg.c2y + t * t * t * sg.ey;
                double dx = x - prevx, dy = y - prevy;
                double seglen = Math.Sqrt(dx * dx + dy * dy);
                m.length += seglen;
                if (seglen > 1e-12)
                {
                    double ang = Math.Atan2(dy, dx);
                    if (firstAng) { firstAng = false; prevAng = ang; }
                    else
                    {
                        double da = ang - prevAng;
                        while (da > Math.PI) da -= 2 * Math.PI;
                        while (da <= -Math.PI) da += 2 * Math.PI;
                        m.angleEnergy += da * da;
                        double ad = Math.Abs(da);
                        if (ad > m.maxAngleChange) m.maxAngleChange = ad;
                        m.totalTurn += ad;
                        prevAng = ang;
                    }
                }
                prevx = x; prevy = y;
                if (x < bx0 || x > bx1 || y < by0 || y > by1) inside = false;
            }
            p0x = sg.ex; p0y = sg.ey;
        }
        m.staysInBounds = inside;
        return m;
    }

    // Swift sub_140285D50：光标默认朝向 f 与位移方向的偏离因子
    static double DirectionFactor(double sx, double sy, double ex, double ey)
    {
        double dx = ex - sx, dy = ey - sy;
        double len = Math.Sqrt(dx * dx + dy * dy);
        double ux, uy;
        if (len < 0.001) { ux = ClickSin(); uy = ClickCos(); }
        else { ux = dx / len; uy = dy / len; }
        double dot = ClickSin() * ux + ClickCos() * uy;
        return Clamp((-0.08 - dot) / 0.92, 0.0, 1.0);
    }

    // Swift sub_140285A30：按路径测量值计算进度弹簧 response
    static double ComputePathResponse(MotionPathData p, double chord)
    {
        MotionMeasurement m = p.meas;
        double lengthFactor = Clamp((m.length - 180.0) / 760.0, 0.0, 1.0);
        double energyFactor = Clamp(m.angleEnergy / 1.25, 0.0, 1.0);
        double turnFactor = Clamp(m.totalTurn / 4.39822971502571, 0.0, 1.0);
        double excessFactor = Clamp(Math.Max(0.0, m.length / Math.Max(1.0, chord) - 1.0) / 0.55, 0.0, 1.0);
        double quality = energyFactor * 0.2 + turnFactor * 0.38 + excessFactor * 0.42;
        double af = DirectionFactor(p.sx, p.sy, p.ex, p.ey);
        double basev = 0.42 + af * 0.28 + Clamp(quality, 0.0, 1.0) * 0.12 + lengthFactor * 0.22;
        double resp;
        if (p.hasArc) resp = (basev + 0.04) * SPRING_SCALER * 0.9;
        else resp = basev * SPRING_SCALER;
        return Clamp(resp, RESPONSE_MIN, RESPONSE_MAX);
    }

    // Swift sub_140286280：生成 20 条候选曲线路径
    static MotionPathData MakePath(double sx, double sy, double ex, double ey, bool rotates, bool hasArc, params BezSegData[] segs)
    {
        MotionPathData p = new MotionPathData();
        p.sx = sx; p.sy = sy; p.ex = ex; p.ey = ey;
        p.rotatesAlongPath = rotates; p.hasArc = hasArc;
        for (int i = 0; i < segs.Length; i++) p.segs.Add(segs[i]);
        return p;
    }

    static BezSegData MakeSeg(double ex, double ey, double c1x, double c1y, double c2x, double c2y)
    {
        BezSegData s = new BezSegData();
        s.ex = ex; s.ey = ey; s.c1x = c1x; s.c1y = c1y; s.c2x = c2x; s.c2y = c2y;
        return s;
    }

    static MotionPathData BuildSelectedPath(double sx, double sy, double ex, double ey,
        double minX, double minY, double maxX, double maxY)
    {
        double dx = ex - sx, dy = ey - sy;
        double chord = Math.Sqrt(dx * dx + dy * dy);
        if (chord < 1e-9) chord = 1e-9;
        if (chord <= 10.0)
        {
            // 直线 path（Swift sub_140286160）
            MotionPathData sp = MakePath(sx, sy, ex, ey, false, false,
                MakeSeg(ex, ey, sx + dx / 3.0, sy + dy / 3.0, sx + dx * 2.0 / 3.0, sy + dy * 2.0 / 3.0));
            sp.response = 0.0;
            sp.meas = MeasurePath(sp, minX, minY, maxX, maxY);
            return sp;
        }

        double ux = dx / chord, uy = dy / chord;
        double fx = ClickSin(), fy = ClickCos();
        double startHLen = Clamp(Math.Min(0.9 * chord, START_HANDLE * chord), 48.0, 640.0);
        double endHLen = Clamp(Math.Min(0.9 * chord, END_HANDLE * chord), 48.0, 640.0);
        double c1x = sx + fx * startHLen, c1y = sy + fy * startHLen;
        double c2x = ex - fx * endHLen, c2y = ey - fy * endHLen;
        double s1x = sx + fx * startHLen * 0.65, s1y = sy + fy * startHLen * 0.65;
        double e1x = ex - fx * endHLen * 0.65, e1y = ey - fy * endHLen * 0.65;

        List<MotionPathData> cands = new List<MotionPathData>();
        cands.Add(MakePath(sx, sy, ex, ey, true, false, MakeSeg(ex, ey, c1x, c1y, c2x, c2y)));
        cands.Add(MakePath(sx, sy, ex, ey, true, false, MakeSeg(ex, ey, s1x, s1y, e1x, e1y)));

        double sign = (Math.Cos(CLICK_ANGLE * Math.PI / 180.0) * ux - Math.Sin(CLICK_ANGLE * Math.PI / 180.0) * uy >= 0.0) ? 1.0 : -1.0;
        double perpX = sign * (-uy), perpY = sign * ux;
        double perpBase = Clamp(ARC_SIZE * chord, 50.0, 520.0);
        double alongBase = Clamp(ARC_FLOW * chord, 38.0, 440.0);
        double midX = (sx + ex) * 0.5 + fx * (0.16 * startHLen);
        double midY = (sy + ey) * 0.5 + fy * (0.16 * startHLen);
        double[] arrA = new double[] { 0.55, 0.8, 1.05 };
        double[] arrB = new double[] { 0.65, 1.0, 1.35 };
        for (int i = 0; i < 3; i++)
        {
            double side = perpBase * arrA[i];
            double ax = midX + perpX * side, ay = midY + perpY * side;
            double bx = midX - perpX * side, by = midY - perpY * side;
            for (int j = 0; j < 3; j++)
            {
                double al = alongBase * arrB[j];
                double ox = ux * al, oy = uy * al;
                cands.Add(MakePath(sx, sy, ex, ey, true, true,
                    MakeSeg(ax, ay, c1x, c1y, ax - ox, ay - oy),
                    MakeSeg(ex, ey, ax + ox, ay + oy, c2x, c2y)));
                cands.Add(MakePath(sx, sy, ex, ey, true, true,
                    MakeSeg(bx, by, c1x, c1y, bx - ox, by - oy),
                    MakeSeg(ex, ey, bx + ox, by + oy, c2x, c2y)));
            }
        }

        List<MotionPathData> filtered = new List<MotionPathData>();
        for (int i = 0; i < cands.Count; i++)
        {
            cands[i].meas = MeasurePath(cands[i], minX, minY, maxX, maxY);
            if (cands[i].meas.staysInBounds) filtered.Add(cands[i]);
        }
        if (filtered.Count == 0) filtered = cands;

        MotionPathData best = null;
        double bestScore = double.PositiveInfinity; // 官方 286B70 取评分最小候选
        for (int ci = 0; ci < filtered.Count; ci++)
        {
            MotionPathData p = filtered[ci];
            MotionMeasurement m = p.meas;
            double excess = Math.Max(0.0, m.length / Math.Max(1.0, chord) - 1.0);
            double af = DirectionFactor(sx, sy, ex, ey);
            double score = excess * 320.0 + m.length + m.angleEnergy * 140.0 + m.maxAngleChange * 180.0 + m.totalTurn * 18.0;
            if (af > 0.0) score += (af > 1.0 ? 1.0 : af) * 90.0;
            if (p.hasArc) score += 45.0;
            p.score = score;
            if (score < bestScore) { bestScore = score; best = p; }
        }
        best.response = ComputePathResponse(best, chord);
        return best;
    }

    // Swift sub_140288170 的闭式形变（t = progress）
    void CalcScoot(double dx, double dy, double t,
        out double axisDeg, out double tiltDeg, out double scaleX, out double scaleY, out double pivotX)
    {
        double len = Math.Sqrt(dx * dx + dy * dy);
        if (len < 1e-9 || len < 0.001)
        {
            axisDeg = 0.0; tiltDeg = 0.0; scaleX = 1.0; scaleY = 1.0; pivotX = SCOOT_PIVOT_X;
            return;
        }
        double e = ScootEnvelope(t);
        double pFlag;
        axisDeg = ScootAxis(dx, dy, out pFlag);
        double ux = dx / len, uy = dy / len;
        double bias = Clamp(SCOOT_TILT_X * ux + SCOOT_TILT_Y * uy, -1.0, 1.0);
        tiltDeg = bias * SCOOT_ROTATION_MAX * e;
        scaleX = 1.0 + SCOOT_STRETCH_X * e;
        scaleY = 1.0 - SCOOT_SQUASH_Y * e;
        pivotX = pFlag * e + (1.0 - e) * SCOOT_PIVOT_X;
    }

    // Swift sub_140287C90：内部切线 -> baseRotation（内部 y-up）
    static double RotDeg(double tx, double ty)
    {
        double len = Math.Sqrt(tx * tx + ty * ty);
        if (len < 0.001) return 0.0;
        return Math.Atan2(-ty / len, tx / len) * 180.0 / Math.PI + 90.0 - CLICK_ANGLE;
    }

    // Swift sub_140287D50：进度最后 1% 把切线方向三次混合回固定对角 f=(sin(click),cos(click))
    static void BlendTangent(double tx, double ty, double progress, out double bx, out double by)
    {
        double fixedX = ClickSin(), fixedY = ClickCos();
        double tt = Clamp((progress - TERMINAL_BLEND_START) / (1.0 - TERMINAL_BLEND_START), 0.0, 1.0);
        double w = Math.Pow(1.0 - tt, 3.0); // w=1 纯切线，w=0 纯固定方向
        double len = Math.Sqrt(tx * tx + ty * ty);
        double ux, uy;
        if (len >= 0.001) { ux = tx / len; uy = ty / len; }
        else { ux = fixedX; uy = fixedY; }
        bx = fixedX * (1.0 - w) + ux * w;
        by = fixedY * (1.0 - w) + uy * w;
        double bl = Math.Sqrt(bx * bx + by * by);
        if (bl < 0.001) { bx = fixedX; by = fixedY; }
        else { bx /= bl; by /= bl; }
    }

    void ResetFreeRot()
    {
        freeRotSpring.x = 0.0; freeRotSpring.v = 0.0; freeRotSpring.target = 0.0; freeRotSpring.accum = 0.0;
    }

    // Swift sub_1402813D0 + sub_1400B6840：构造一次 CursorTransitionState
    void BuildTransition(MoveSeg s, double x0Screen, double y0Screen, double x1Screen, double y1Screen, double now)
    {
        // 转为官方内部 y-up 坐标
        double sx = x0Screen, sy = -y0Screen, ex = x1Screen, ey = -y1Screen;
        double dx = ex - sx, dy = ey - sy;
        double dist = Math.Sqrt(dx * dx + dy * dy);
        if (dist < 1e-6) dist = 1e-6;
        s.sx = sx; s.sy = sy; s.ex = ex; s.ey = ey; s.chord = dist;
        s.px = sx; s.py = sy; s.progress = 0.0;
        s.baseRot = poseBaseRot; s.tilt = poseTilt; s.axis = poseAxis;
        s.scaleX = poseScaleX; s.scaleY = poseScaleY; s.pivotX = posePivotX;

        double fx = ClickSin(), fy = ClickCos();
        if (dist <= M_SPLIT)
        {
            s.isStraight = true;
            s.response = SCOOT_POS_RESPONSE;
            if (dist >= 0.001) { s.dirx = (x1Screen - x0Screen) / dist; s.diry = (y1Screen - y0Screen) / dist; }
            else { s.dirx = ClickSin(); s.diry = -ClickCos(); }
            s.path = null;
            s.progSpring = new SpringScalar(s.response, SCOOT_POS_DAMPING, 0.0, 1.0);
            // 首帧 281AA0：target0 = baseRot 最近 0°，target1 = 288070 方向轴角最近等价角
            s.baseRotSpring = new SpringScalar(BASE_ROT_RESPONSE, BASE_ROT_DAMPING, s.baseRot, s.baseRot + Wrap180(0.0 - s.baseRot));
            double pf;
            double ax0 = ScootAxis(s.dirx, s.diry, out pf);
            s.axisSpring = new SpringScalar(AXIS_RESPONSE, AXIS_DAMPING, s.axis, s.axis + Wrap180(ax0 - s.axis));
            s.tiltSpring = new SpringScalar(TILT_RESPONSE, TILT_DAMPING, s.tilt, s.tilt);
            s.scaleYSpring = new SpringScalar(STRETCH_RESPONSE, STRETCH_DAMPING, s.scaleY, s.scaleY);
        }
        else
        {
            s.isStraight = false;
            s.dirx = fx; s.diry = -fy; // 屏幕 y-down 方向的回退方向
            double minX, minY, maxX, maxY;
            GetInternalBounds(out minX, out minY, out maxX, out maxY);
            s.path = BuildSelectedPath(sx, sy, ex, ey, minX, minY, maxX, maxY);
            s.response = s.path.response;
            s.progSpring = new SpringScalar(s.response, PROGRESS_DAMP_CURVE, 0.0, 1.0);
            // 首帧 281AA0 曲线分支：只算 baseRot，不动 axis/tilt/scaleY
            if (s.path.rotatesAlongPath)
            {
                double tanx, tany, posx, posy;
                s.path.SamplePoint(0.0, out tanx, out tany, out posx, out posy);
                s.baseRot = RotDeg(tanx, tany);
            }
            s.px = sx; s.py = sy;
            s.baseRotSpring = new SpringScalar(BASE_ROT_RESPONSE, BASE_ROT_DAMPING, s.baseRot, s.baseRot);
            s.axisSpring = new SpringScalar(AXIS_RESPONSE, AXIS_DAMPING, s.axis, s.axis);
            s.tiltSpring = new SpringScalar(TILT_RESPONSE, TILT_DAMPING, s.tilt, s.tilt);
            s.scaleYSpring = new SpringScalar(STRETCH_RESPONSE, STRETCH_DAMPING, s.scaleY, s.scaleY);
        }
        s.start = now;
    }

    // Swift sub_140281DE0（曲线）/ sub_140282140（直线）/ sub_1400B83F0 帧回调
    bool AdvanceTransition(MoveSeg s, double dtSec)
    {
        s.progSpring.Advance(dtSec);
        double rawP = s.progSpring.x;
        double pt = Clamp(rawP, 0.0, 1.0);

        if (s.isStraight)
        {
            s.progress = pt;
            s.px = s.sx + (s.ex - s.sx) * pt;
            s.py = s.sy + (s.ey - s.sy) * pt;
            double axT, tiltT, scXT, scYT, pivT;
            CalcScoot(s.dirx, s.diry, pt, out axT, out tiltT, out scXT, out scYT, out pivT);
            s.scaleX = scXT;      // 官方直线分支直接写 state.scaleX / pivotX
            s.pivotX = pivT;
            // step.targets：baseRot 初始目标保持最近 0；axis 最近等价角；scaleY/tilt 目标
            s.axisSpring.target = s.axisSpring.x + Wrap180(axT - s.axisSpring.x);
            s.tiltSpring.target = tiltT;
            s.scaleYSpring.target = scYT;
            s.baseRotSpring.Advance(dtSec);
            s.axisSpring.Advance(dtSec);
            s.tiltSpring.Advance(dtSec);
            s.scaleYSpring.Advance(dtSec);
            s.baseRot = s.baseRotSpring.x;
            s.axis = s.axisSpring.x;
            s.tilt = s.tiltSpring.x;
            s.scaleY = s.scaleYSpring.x;
        }
        else
        {
            s.progress = rawP;
            double tanx, tany, posx, posy;
            s.path.SamplePoint(pt, out tanx, out tany, out posx, out posy);
            s.px = posx; s.py = posy;
            int n = s.path.segs.Count;
            double vscale = s.progSpring.v; // d(progress)/dt
            double vx = tanx * n * vscale, vy = tany * n * vscale;
            if (Math.Abs(vx) + Math.Abs(vy) < 1e-12 && Math.Abs(vscale) > 1e-9)
            {
                // 官方切线退化时用 sample(t)-sample(prev) 回退
                double prevT = Math.Max(0.0, pt - 0.002);
                double tx0, ty0, x0, y0;
                s.path.SamplePoint(prevT, out tx0, out ty0, out x0, out y0);
                vx = (posx - x0) * (vscale / Math.Max(0.002, pt - prevT));
                vy = (posy - y0) * (vscale / Math.Max(0.002, pt - prevT));
            }
            if (s.path.rotatesAlongPath)
            {
                double bx, by;
                BlendTangent(tanx, tany, rawP, out bx, out by);
                s.baseRot = RotDeg(bx, by);
                s.baseRotSpring.x = s.baseRot; s.baseRotSpring.v = 0.0;
            }
            // 运动形变：把切线速度从内部 y-up 转成屏幕 y-down 方向，交给同一套 Scoot 公式；
            // 不叠加速度压扁，避免指针整体被压瘪——只做沿运动轴的拉伸 + 垂直轴轻压 0.82 + 前端锚定拖尾。
            {
                double svx = vx, svy = -vy; // 内部 y-up → 屏幕 y-down
                double vlen = Math.Sqrt(svx * svx + svy * svy);
                double mdx, mdy;
                if (vlen > 1e-9) { mdx = svx / vlen; mdy = svy / vlen; }
                else { mdx = s.dirx; mdy = s.diry; }
                double axT, tiltT, scXT, scYT, pivT;
                CalcScoot(mdx, mdy, pt, out axT, out tiltT, out scXT, out scYT, out pivT);
                s.scaleX = scXT;
                s.pivotX = pivT;
                s.axisSpring.target = s.axisSpring.x + Wrap180(axT - s.axisSpring.x);
                s.tiltSpring.target = tiltT;
                s.scaleYSpring.target = scYT;
            }
            s.axisSpring.Advance(dtSec);
            s.tiltSpring.Advance(dtSec);
            s.scaleYSpring.Advance(dtSec);
            s.axis = s.axisSpring.x;
            s.tilt = s.tiltSpring.x;
            s.scaleY = s.scaleYSpring.x;
            poseBlur = ScootEnvelope(pt);
        }

        if (s.isStraight) poseBlur = ScootEnvelope(pt);

        poseBaseRot = s.baseRot;
        poseTilt = s.tilt;
        poseAxis = s.axis;
        poseScaleX = s.scaleX;
        poseScaleY = s.scaleY;
        posePivotX = s.pivotX;
        curX = s.px;
        curY = -s.py;

        double rdx = s.px - s.ex, rdy = s.py - s.ey;
        double rem = Math.Sqrt(rdx * rdx + rdy * rdy);
        return (s.progress >= FINISH_PROGRESS && rem <= FINISH_DISTANCE) || rawP > 1.15;
    }

    // Swift sub_140282520 末帧：直线重置 pose；曲线落点 end
    void FinishTransition(MoveSeg s, double now)
    {
        curX = s.ex;
        curY = -s.ey;
        if (s.isStraight)
        {
            // 282520 直线分支：point=end, velocity=0, baseRot/tilt/axis=0, scaleX/scaleY=1, pivot=default
            poseBaseRot = 0.0; poseTilt = 0.0; poseAxis = 0.0;
            poseScaleX = 1.0; poseScaleY = 1.0; posePivotX = SCOOT_PIVOT_X;
            ResetFreeRot();
        }
        else
        {
            // 282520 曲线分支：point=end，baseRot=末端切线经 287C90；其余姿态字段保留当前值
            if (s.path != null && s.path.rotatesAlongPath)
            {
                double tx, ty, px, py;
                s.path.SamplePoint(1.0, out tx, out ty, out px, out py);
                s.baseRot = RotDeg(tx, ty);
            }
            poseBaseRot = s.baseRot;
            poseTilt = s.tilt; poseAxis = s.axis;
            poseScaleX = s.scaleX; poseScaleY = s.scaleY; posePivotX = s.pivotX;
            freeRotSpring.x = poseBaseRot; freeRotSpring.v = 0.0; freeRotSpring.target = poseBaseRot; freeRotSpring.accum = 0.0;
        }
        seg = null;
        FireGesture(s.kind, s.count, s.holdMs, s.dragDur, s.dragX, s.dragY, now);
        if (s.id >= 0)
        {
            double ms = Math.Round(now - s.start);
            Send("{\"id\":" + s.id + ",\"ok\":true,\"ms\":" + ms.ToString("0", CultureInfo.InvariantCulture) + "}");
        }
    }

        void EnsureShown(double now)
    {
        if (!isShown)
        {
            isShown = true;
            AnchorAboveTarget(true);
        }
        else
        {
            // 每次手势/轮询都确保仍在目标窗口正上方（目标激活、别的窗口置顶后 z 序会变）。
            AnchorAboveTarget(false);
        }
        lastTickAt = now;
        nextWait = 4;
    }

    void FireGesture(string kind, int count, double holdMs, double dragDur, double toX, double toY, double now)
    {
        bool isPress = kind == "click" || kind == "press" || kind == "scroll" || kind == "drag";
        if (isPress)
        {
            pressStart = now;
            pressEndAt = kind == "drag" ? now + dragDur
                : (kind == "press" ? now + Math.Max(90.0, holdMs)
                : (kind == "scroll" ? now + PRESS_HOLD_SCROLL_MS : now + PRESS_HOLD_CLICK_MS));
            if (kind == "click" || kind == "press") pressAnimT = now;
        }
        if (kind == "click")
        {
            int n = Math.Min(3, count);
            for (int i = 0; i < n; i++)
            {
                Ripple r = new Ripple();
                r.x = curX; r.y = curY; r.start = now; r.delay = i * 90; r.maxR = RIPPLE_R1;
                ripples.Add(r);
            }
        }
        else if (kind == "scroll")
        {
            Ripple r = new Ripple();
            r.x = curX; r.y = curY; r.start = now; r.delay = 0; r.maxR = 24;
            ripples.Add(r);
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

    // 箭头静止时 tip 朝左上（225°）。移动时让 tip 对齐运动方向 θ：旋转量 = θ - 225° = θ + 135°。
    static double AimDeg(double vx, double vy)
    {
        if (Math.Abs(vx) + Math.Abs(vy) < 1e-9) return 0;
        return Math.Atan2(vy, vx) * 180.0 / Math.PI + 135.0;
    }
    static double AngleDelta(double cur, double target)
    {
        double rel = target - cur;
        while (rel > 180.0) rel -= 360.0;
        while (rel < -180.0) rel += 360.0;
        return rel;
    }
    static double LerpAngle(double cur, double target, double k)
    {
        return cur + AngleDelta(cur, target) * k;
    }

    // Swift sub_140288170：CursorScootDeformation 包络 e(t)=pow(1-t,0.62)*min(1,t/0.22)
    static double ScootEnvelope(double t)
    {
        if (t <= 0.0 || t >= 1.0) return 0.0;
        return Math.Pow(1.0 - t, 0.62) * Math.Min(1.0, t / 0.22);
    }
    // Swift sub_140288070：运动方向 -> 拉伸轴角（归一化到 (-90,90]），并返回尾端枢轴标志
    static double ScootAxis(double dx, double dy, out double pivotFlag)
    {
        pivotFlag = 1.0;
        double len = Math.Sqrt(dx * dx + dy * dy);
        if (len < 0.001) return 0.0;
        double deg = Math.Atan2(dy, dx) * 180.0 / Math.PI;
        if (deg <= -90.0)
        {
            do { deg += 180.0; pivotFlag = 1.0 - pivotFlag; } while (deg <= -90.0);
        }
        for (; deg > 90.0; pivotFlag = 1.0 - pivotFlag) deg -= 180.0;
        return deg;
    }
    // 按 Swift sub_140288170 写入 poses：axis / tilt / scaleX / scaleY / pivotX
    void ApplyScootPose(double dx, double dy, double t)
    {
        double len = Math.Sqrt(dx * dx + dy * dy);
        if (len < 1e-9) { poseTilt = 0.0; poseScaleX = 1.0; poseScaleY = 1.0; posePivotX = SCOOT_PIVOT_X; return; }
        double e = ScootEnvelope(t);
        double pFlag;
        poseAxis = ScootAxis(dx, dy, out pFlag);
        double ux = dx / len, uy = dy / len;
        double bias = Math.Max(-1.0, Math.Min(1.0, SCOOT_TILT_X * ux + SCOOT_TILT_Y * uy));
        poseTilt = bias * SCOOT_ROTATION_MAX * e;
        poseScaleX = 1.0 + SCOOT_STRETCH_X * e;
        poseScaleY = 1.0 - SCOOT_SQUASH_Y * e;
        posePivotX = pFlag * e + (1.0 - e) * SCOOT_PIVOT_X;
    }

void PollAttachedWindow(double now)
    {
        lastWinRectPollAt = now;
        if (attachedHwnd == IntPtr.Zero) return;
        if (!IsWindow(attachedHwnd))
        {
            windowSuspended = false;
            HideOverlay();
            return;
        }
        RECT r;
        bool vis = IsWindowVisible(attachedHwnd) && !IsIconic(attachedHwnd) && !IsCloakedWindow(RootOf(attachedHwnd));
        if (!vis || !GetWindowRect(attachedHwnd, out r) || r.Right <= r.Left || r.Bottom <= r.Top)
        {
            if (!windowSuspended)
            {
                windowSuspended = true;
                SupersedeSeg();
                drag = null;
                ripples.Clear();
                ResetTrail();
                if (isShown)
                {
                    SetWindowPos(hwnd, IntPtr.Zero, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_HIDEWINDOW);
                    isShown = false;
                }
            }
            return;
        }
        if (windowSuspended)
        {
            windowSuspended = false;
            forceHidden = false;
            alpha = 1f; compositeOpacity = 1.0; blurOpacity = 0.0; showing = false; hiding = false;
            if (hasPos) EnsureShown(now);
        }
        if (isShown) AnchorAboveTarget(false);
        if (!hasLastWinRect)
        {
            lastWinRect = r;
            hasLastWinRect = true;
            return;
        }
        if (r.Left != lastWinRect.Left || r.Top != lastWinRect.Top || r.Right != lastWinRect.Right || r.Bottom != lastWinRect.Bottom)
        {
            int ow = lastWinRect.Right - lastWinRect.Left, oh = lastWinRect.Bottom - lastWinRect.Top;
            int nw = r.Right - r.Left, nh = r.Bottom - r.Top;
            if (ow > 0 && oh > 0 && nw > 0 && nh > 0 && hasPos)
            {
                // 记录窗口内相对位置，窗口移动/缩放后按同一相对位置映射，避免顶上突然跳到底部
                double u = Clamp01((curX - lastWinRect.Left) / ow);
                double v = Clamp01((curY - lastWinRect.Top) / oh);
                curX = r.Left + u * nw;
                curY = r.Top + v * nh;
                ClampToRect(ref curX, ref curY, r);
                SupersedeSeg();
                drag = null;
                ripples.Clear();
                ResetTrail();
                lastTrailSampleAt = now; lastTrailSampleX = curX; lastTrailSampleY = curY;
                poseBaseRot = 0.0; poseTilt = 0.0; poseAxis = 0.0; poseScaleX = 1.0; poseScaleY = 1.0; posePivotX = SCOOT_PIVOT_X;
                ResetFreeRot();
            }
            lastWinRect = r;
        }
    }

    void Step()
    {
        double now = clock.Elapsed.TotalMilliseconds;
        double dt = Math.Max(1.0, Math.Min(80.0, now - lastTickAt));
        lastTickAt = now;
        double dtSec = dt / 1000.0;

        if (attachedHwnd != IntPtr.Zero && now - lastWinRectPollAt >= 90.0) PollAttachedWindow(now);
        if (windowSuspended) { nextWait = 90; return; }
        if (!hasPos && !isShown) return;

        if (seg != null)
        {
            bool done = AdvanceTransition(seg, dtSec);
            if (done) FinishTransition(seg, now);
        }
        else if (drag != null)
        {
            double u = Math.Max(0, Math.Min(1, (now - drag.start) / drag.dur));
            double s = u * u * (3 - 2 * u);
            curX = drag.x0 + (drag.x1 - drag.x0) * s;
            curY = drag.y0 + (drag.y1 - drag.y0) * s;
            double mdx = drag.x1 - drag.x0, mdy = drag.y1 - drag.y0;
            double aimTarget = AimDeg(mdx, mdy);
            freeRotSpring.target = freeRotSpring.x + AngleDelta(freeRotSpring.x, aimTarget);
            freeRotSpring.Advance(dtSec);
            poseBaseRot = freeRotSpring.x;
            ApplyScootPose(mdx, mdy, u);
            if (u >= 1.0)
            {
                drag = null;
                poseTilt = 0.0; poseScaleX = 1.0; poseScaleY = 1.0; posePivotX = SCOOT_PIVOT_X;
                freeRotSpring.target = freeRotSpring.x + AngleDelta(freeRotSpring.x, 0.0);
            }
        }
        else
        {
            // 官方过渡结束后保留末帧姿态（282520）；仅在 idle 时让 baseRotation 回正
            if (poseBlur > 0.0) poseBlur = Math.Max(0.0, poseBlur - dt / 180.0);
            freeRotSpring.target = freeRotSpring.x + AngleDelta(freeRotSpring.x, 0.0);
            freeRotSpring.Advance(dtSec);
            poseBaseRot = freeRotSpring.x;
            if (Math.Abs(poseBaseRot) < 0.05 && Math.Abs(freeRotSpring.v) < 0.2)
            {
                poseBaseRot = 0.0; freeRotSpring.x = 0.0; freeRotSpring.v = 0.0;
            }
        }
        if (pressAnimT > 0 && now - pressAnimT > 600) pressAnimT = -1e9;

        // 按压弹簧：按住时快速缩到 PRESS_SCALE，松开带轻微回弹归位
        propScaleSpring.target = now < pressEndAt ? PRESS_SCALE : 1.0;
        propScaleSpring.Advance(dtSec);
        proportionalScale = propScaleSpring.x;

        // CursorVisibilityConfiguration：显形 0.44s，compositeOpacity 0→1、blurOpacity 1→0
        if (showing)
        {
            double u = Math.Max(0.0, Math.Min(1.0, (now - showStart) / VIS_DURATION_MS));
            compositeOpacity = u;
            blurOpacity = 1.0 - u;
            if (u >= 1.0) { compositeOpacity = 1.0; blurOpacity = 0.0; showing = false; }
        }

        // prune transient effects
        for (int i = ripples.Count - 1; i >= 0; i--)
            if (now - ripples[i].start - ripples[i].delay > 430) ripples.RemoveAt(i);
        if (pressStart > 0 && now - pressStart > 220 && drag == null) pressStart = -1e9;

        bool wantVisible = hasPos && !forceHidden;
        if (wantVisible)
        {
            if (hiding) { hiding = false; compositeOpacity = 1.0; blurOpacity = 0.0; }
            if (alpha < 1f) alpha = 1f;
        }
        else
        {
            // 官方隐藏动画同样是 0.44s：compositeOpacity 1→0，blurOpacity 0→1（终值完全模糊）
            if (!hiding)
            {
                hiding = true;
                hideStart = now;
                hideFromComp = compositeOpacity;
                hideFromBlur = blurOpacity;
                showing = false;
            }
            double u = Math.Max(0.0, Math.Min(1.0, (now - hideStart) / VIS_DURATION_MS));
            compositeOpacity = hideFromComp * (1.0 - u);
            blurOpacity = hideFromBlur + (1.0 - hideFromBlur) * u;
            if (u >= 1.0) { compositeOpacity = 0.0; blurOpacity = 1.0; alpha = 0f; }
        }

        // 彗星尾历史采样：只记录光圈位置，约 12ms 一个点，寿命固定 300ms
        if (wantVisible && hasPos && now - lastTrailSampleAt >= TRAIL_SAMPLE_MS)
        {
            if (Math.Abs(curX - lastTrailSampleX) > 0.5 || Math.Abs(curY - lastTrailSampleY) > 0.5)
            {
                TrailPoint tp = new TrailPoint(); tp.t = now; tp.x = curX; tp.y = curY;
                trailPts.Add(tp);
                lastTrailSampleAt = now; lastTrailSampleX = curX; lastTrailSampleY = curY;
            }
        }
        for (int i = trailPts.Count - 1; i >= 0; i--)
            if (now - trailPts[i].t > TRAIL_GHOST_MS) trailPts.RemoveAt(i);

        if (hasPos && (alpha > 0f || trailPts.Count > 0)) Render(now);
        if (hasPos && alpha <= 0f && !wantVisible && trailPts.Count == 0)
        {
            HideOverlay();
            nextWait = 25;
            return;
        }

        bool active = seg != null || drag != null || ripples.Count > 0 || showing || hiding || trailPts.Count > 0 ||
                      Math.Abs(proportionalScale - 1.0) > 0.0005 || Math.Abs(propScaleSpring.v) > 0.0005 ||
                      poseScaleX > 1.001 || poseScaleY < 0.999 || Math.Abs(poseTilt) > 0.05 ||
                      Math.Abs(poseBaseRot) > 0.2 || Math.Abs(freeRotSpring.v) > 0.5 ||
                      (pressStart > 0 && now - pressStart < 230) || (pressAnimT > 0 && now - pressAnimT < 500) || alpha < 1f || !wantVisible;
        nextWait = active ? 4 : 35;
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
        ripples.Clear();
        pressStart = -1e9;
        pressEndAt = -1e9;
        proportionalScale = 1.0; propScaleSpring.x = 1.0; propScaleSpring.v = 0.0; propScaleSpring.target = 1.0; propScaleSpring.accum = 0.0;
        pressAnimT = -1e9;
        poseBaseRot = 0.0; poseTilt = 0.0; poseAxis = 0.0; poseScaleX = 1.0; poseScaleY = 1.0; posePivotX = SCOOT_PIVOT_X;
        ResetFreeRot(); compositeOpacity = 0.0; blurOpacity = 1.0; showing = false; hiding = false; showStart = -1e9; hideStart = -1e9;
        ResetTrail();
        forceHidden = false;
        attachedHwnd = IntPtr.Zero;
        windowSuspended = false;
        hasLastWinRect = false;
        lastPointAt = -1e9;
    }

    static int ClampA(int a) { return a < 0 ? 0 : (a > 255 ? 255 : a); }

    float TX(double wx, int baseX) { return OX + (float)(wx - baseX); }
    float TY(double wy, int baseY) { return OY + (float)(wy - baseY); }

    // ===== Codex 光标矢量光栅化（Swift CursorRasterResources：126×126 逻辑画布） =====
    void EnsureSprites()
    {
        if (sprArt != null) return;
        const int S = 126;
        int hi = S * SS;
        Bitmap hiBmp = new Bitmap(hi, hi, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(hiBmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.CompositingMode = CompositingMode.SourceOver;
            g.Clear(Color.FromArgb(0, 0, 0, 0));
            int n = ART_PTS.Length / 2;
            PointF[] pts = new PointF[n];
            // 18px 设计盒原点在 126 画布 (58.5,58.5)，盒内归一化坐标 → 画布像素
            for (int i = 0; i < n; i++)
                pts[i] = new PointF((58.5f + ART_PTS[i * 2] * ART_BOX) * SS, (58.5f + ART_PTS[i * 2 + 1] * ART_BOX) * SS);
            using (GraphicsPath path = new GraphicsPath())
            {
                path.AddPolygon(pts);
                using (SolidBrush fb = new SolidBrush(Color.FromArgb(255, 8, 8, 8))) g.FillPath(fb, path);
                using (Pen pen = new Pen(Color.FromArgb(204, 255, 255, 255), ART_STROKE * SS))
                {
                    pen.LineJoin = LineJoin.Round;
                    g.DrawPath(pen, path);
                }
            }
        }
        sprArt = new Bitmap(S, S, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(sprArt))
        {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.CompositingMode = CompositingMode.SourceCopy;
            g.DrawImage(hiBmp, new Rectangle(0, 0, S, S), new Rectangle(0, 0, hi, hi), GraphicsUnit.Pixel);
        }
        hiBmp.Dispose();
        // Swift CursorRasterResources：blurredArtwork / blurredFog = 对 126 位图做半径 7 的盒式模糊
        int blurRadius = Math.Max(1, (int)Math.Ceiling(S * VIS_BLUR_RADIUS / 126.0));
        sprArtBlur = BoxBlur(sprArt, blurRadius);
        sprFog = BuildFog();
        sprFogBlur = BoxBlur(sprFog, blurRadius);
    }

    // Swift sub_140140630：可分离盒式模糊（预乘 BGRA，画布外按透明，固定除数 2r+1）
    static Bitmap BoxBlur(Bitmap src, int radius)
    {
        int w = src.Width, h = src.Height;
        BitmapData sd = src.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        int stride = Math.Abs(sd.Stride);
        byte[] srcBuf = new byte[stride * h];
        Marshal.Copy(sd.Scan0, srcBuf, 0, srcBuf.Length);
        src.UnlockBits(sd);
        // 直通 ARGB -> 预乘 BGRA
        int[] pm = new int[w * h * 4];
        for (int y = 0; y < h; y++)
        {
            for (int x = 0; x < w; x++)
            {
                int si = y * stride + x * 4;
                int a = srcBuf[si + 3];
                int di = (y * w + x) * 4;
                pm[di] = (srcBuf[si] * a + 127) / 255;     // B
                pm[di + 1] = (srcBuf[si + 1] * a + 127) / 255; // G
                pm[di + 2] = (srcBuf[si + 2] * a + 127) / 255; // R
                pm[di + 3] = a;                                // A
            }
        }
        int div = 2 * radius + 1;
        int[] tmp = new int[w * h * 4];
        int[] dst = new int[w * h * 4];
        // 水平
        for (int y = 0; y < h; y++)
        {
            for (int c = 0; c < 4; c++)
            {
                int sum = 0;
                for (int k = -radius; k <= radius; k++) if (k >= 0 && k < w) sum += pm[(y * w + k) * 4 + c];
                for (int x = 0; x < w; x++)
                {
                    tmp[(y * w + x) * 4 + c] = sum / div;
                    int add = x + radius + 1, sub = x - radius;
                    if (add < w) sum += pm[(y * w + add) * 4 + c];
                    if (sub >= 0) sum -= pm[(y * w + sub) * 4 + c];
                }
            }
        }
        // 垂直
        for (int x = 0; x < w; x++)
        {
            for (int c = 0; c < 4; c++)
            {
                int sum = 0;
                for (int k = -radius; k <= radius; k++) if (k >= 0 && k < h) sum += tmp[(k * w + x) * 4 + c];
                for (int y = 0; y < h; y++)
                {
                    dst[(y * w + x) * 4 + c] = sum / div;
                    int add = y + radius + 1, sub = y - radius;
                    if (add < h) sum += tmp[(add * w + x) * 4 + c];
                    if (sub >= 0) sum -= tmp[(sub * w + x) * 4 + c];
                }
            }
        }
        Bitmap outBmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        BitmapData dd = outBmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        int ostride = Math.Abs(dd.Stride);
        byte[] ob = new byte[ostride * h];
        for (int y = 0; y < h; y++)
        {
            for (int x = 0; x < w; x++)
            {
                int i = (y * w + x) * 4;
                int a = dst[i + 3];
                if (a <= 0) continue;
                int oi = y * ostride + x * 4;
                ob[oi] = (byte)Math.Min(255, dst[i] * 255 / a);
                ob[oi + 1] = (byte)Math.Min(255, dst[i + 1] * 255 / a);
                ob[oi + 2] = (byte)Math.Min(255, dst[i + 2] * 255 / a);
                ob[oi + 3] = (byte)Math.Min(255, a);
            }
        }
        Marshal.Copy(ob, 0, dd.Scan0, ob.Length);
        outBmp.UnlockBits(dd);
        return outBmp;
    }

    // Swift sub_140140190：126 画布生成 fog 径向光晕
    // center=(64.5,65.5), innerRadius=21, sigma=12；d=max(0, dist-inner)，alpha=round(0.5*exp(-0.5*d²/sigma²)*255)
    static Bitmap BuildFog()
    {
        int w = FOG_CANVAS, h = FOG_CANVAS;
        Bitmap bmpOut = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        BitmapData bd = bmpOut.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        int stride = Math.Abs(bd.Stride);
        byte[] buf = new byte[stride * h];
        double sigma2 = FOG_SIGMA * FOG_SIGMA;
        for (int y = 0; y < h; y++)
        {
            for (int x = 0; x < w; x++)
            {
                double dx = x + 0.5 - FOG_CX, dy = y + 0.5 - FOG_CY;
                double d = Math.Sqrt(dx * dx + dy * dy) - FOG_INNER;
                if (d <= 0.0) d = 0.0;
                double g = Math.Exp(-0.5 * d * d / sigma2);
                int alpha = ClampA((int)Math.Round(FOG_OPACITY * g * 255.0));
                if (alpha <= 0) continue;
                int oi = y * stride + x * 4;
                buf[oi] = 255; buf[oi + 1] = 156; buf[oi + 2] = 51; buf[oi + 3] = (byte)alpha;
            }
        }
        Marshal.Copy(buf, 0, bd.Scan0, buf.Length);
        bmpOut.UnlockBits(bd);
        return bmpOut;
    }
    void DrawLayer(Graphics g, Bitmap src, float opacity)
    {
        if (src == null || opacity <= 0.001f) return;
        if (opacity > 1f) opacity = 1f;
        using (ImageAttributes ia = new ImageAttributes())
        {
            float[][] cm = new float[][] {
                new float[]{1,0,0,0,0}, new float[]{0,1,0,0,0}, new float[]{0,0,1,0,0},
                new float[]{0,0,0,opacity,0}, new float[]{0,0,0,0,1} };
            ia.SetColorMatrix(new ColorMatrix(cm));
            g.DrawImage(src, new Rectangle(0, 0, FOG_CANVAS, FOG_CANVAS), 0, 0, FOG_CANVAS, FOG_CANVAS, GraphicsUnit.Pixel, ia);
        }
    }

    // Swift CursorVisual 层级（sub_14014DB10）：
    // placement(hotspot) → displayScale → stretchRotation(axis)→stretchScale(sx,sy)→stretchCounterRotation(-axis)
    // → composite(opacity) → { fog/fogBlur（仅随 proportionalScale）; artworkScale(prop)→artworkTilt→artworkRotation→artwork/artworkBlur }
    void DrawPose(Graphics g, float cx, float cy, double baseRot, double tilt, double axis,
                  double sx, double sy, double pivotX, double prop, float comp, float bl, int layerMask = 3,
                  double fogBoost = 1.0)
    {
        if (comp <= 0.001f) return;
        const float s = 1.0f; // p8 = Cursor+88 光栅缩放
        GraphicsState root = g.Save();
        // N10: Offset = (p0 - 63*s, p1 - 63*s)，窗口内 126 画布原点
        g.TranslateTransform(cx - 63f * s, cy - 63f * s);
        // N18: Scale(s, s)
        if (Math.Abs(s - 1.0f) > 1e-6f) g.ScaleTransform(s, s);

        // N20/N28/N30 共用锚点：AnchorPoint=(zpx/126, 67.5/126)，Offset=(zpx, 67.5)，
        // 等价于在画布 (zpx, 67.5) 处先绕轴旋转 -axis → 轴对齐缩放 (sx,sy) → 旋转 +axis
        float pivotPx = 58.5f + 18f * (float)Math.Max(0.0, Math.Min(1.0, pivotX));
        GraphicsState st = g.Save();
        g.TranslateTransform(pivotPx, 67.5f);
        g.RotateTransform((float)axis);
        g.ScaleTransform((float)sx, (float)sy);
        g.RotateTransform((float)(-axis));
        g.TranslateTransform(-pivotPx, -67.5f);

        // N40 artworkScale / N58 fog / N68 blurredFog：Scale(p9) = proportionalScale（C++ sub_1400C1CD0 p9）
        // 官方锚点（sub_14014BF30 常量）：雾层 (54,55)，artworkScale (60.3,60.3)
        float ps = (float)Math.Max(0.05, prop);

        // N38 总不透明度（compositeOpacity=p10），其下 z 序自底向上：
        // N68 模糊雾 → N58 清晰雾 → N40 美术支路（N48 tilt → N50 baseRot → N70 模糊美术 / N60 清晰美术）
        GraphicsState fsv = g.Save();
        if (Math.Abs(ps - 1f) > 1e-5f || Math.Abs(fogBoost - 1.0) > 1e-5)
        {
            float fscale = (float)(Math.Max(0.05, prop) * fogBoost);
            g.TranslateTransform(54f, 55f);
            g.ScaleTransform(fscale, fscale);
            g.TranslateTransform(-54f, -55f);
        }
        if ((layerMask & 1) != 0)
        {
            DrawLayer(g, sprFogBlur, comp * bl);
            DrawLayer(g, sprFog, comp * (1f - bl));
        }
        g.Restore(fsv);

        GraphicsState asv = g.Save();
        if (Math.Abs(ps - 1f) > 1e-5f)
        {
            g.TranslateTransform(60.3f, 60.3f);
            g.ScaleTransform(ps, ps);
            g.TranslateTransform(-60.3f, -60.3f);
        }
        // N50 baseRot 锚点 (65.8, 66.6)
        g.TranslateTransform(65.8f, 66.6f);
        g.RotateTransform((float)baseRot);
        g.TranslateTransform(-65.8f, -66.6f);
        // N48 tilt 锚点 (58.60782, 61.35552)
        g.TranslateTransform(58.60782f, 61.35552f);
        g.RotateTransform((float)tilt);
        g.TranslateTransform(-58.60782f, -61.35552f);
        if ((layerMask & 2) != 0)
        {
            DrawLayer(g, sprArtBlur, comp * bl);
            DrawLayer(g, sprArt, comp * (1f - bl));
        }
        g.Restore(asv);

        g.Restore(st);
        g.Restore(root);
    }

    static double LerpD(double a, double b, double f) { return a + (b - a) * f; }
    void EnsureFogTrailLevels()
    {
        if (fogTrailLevels != null || sprFog == null) return;
        fogTrailLevels = new Bitmap[TRAIL_LEVELS];
        fogTrailScales = new float[TRAIL_LEVELS];
        for (int i = 0; i < TRAIL_LEVELS; i++)
        {
            float s = 1.0f - (1.0f - TRAIL_MIN_SCALE) * i / (TRAIL_LEVELS - 1);
            int sz = Math.Max(1, (int)Math.Round(FOG_CANVAS * s));
            Bitmap b = new Bitmap(sz, sz, PixelFormat.Format32bppPArgb);
            using (Graphics g = Graphics.FromImage(b))
            {
                g.Clear(Color.Transparent);
                g.CompositingMode = CompositingMode.SourceCopy;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(sprFog, new Rectangle(0, 0, sz, sz), 0, 0, FOG_CANVAS, FOG_CANVAS, GraphicsUnit.Pixel);
            }
            fogTrailLevels[i] = b;
            fogTrailScales[i] = s;
        }
    }
    void ResetTrail()
    {
        trailPts.Clear();
        lastTrailSampleAt = -1e9; lastTrailSampleX = 1e18; lastTrailSampleY = 1e18;
    }
    void DrawFogGhost(float cx, float cy, float scale, float opacity)
    {
        if (opacity <= 0.002f || fogTrailLevels == null) return;
        if (scale < TRAIL_MIN_SCALE) scale = TRAIL_MIN_SCALE;
        if (scale > 1.0f) scale = 1.0f;
        int idx = (int)Math.Round((1.0f - scale) / (1.0f - TRAIL_MIN_SCALE) * (TRAIL_LEVELS - 1));
        if (idx < 0) idx = 0; else if (idx >= TRAIL_LEVELS) idx = TRAIL_LEVELS - 1;
        Bitmap b = fogTrailLevels[idx];
        float s = fogTrailScales[idx];
        float sz = FOG_CANVAS * s;
        float left = cx - 63f + 54f * (1f - s);
        float top = cy - 63f + 55f * (1f - s);
        trailCm.Matrix00 = 1f; trailCm.Matrix11 = 1f; trailCm.Matrix22 = 1f; trailCm.Matrix33 = opacity; trailCm.Matrix44 = 1f;
        trailAttr.SetColorMatrix(trailCm);
        rg.DrawImage(b, new Rectangle((int)Math.Round(left), (int)Math.Round(top), b.Width, b.Height), 0, 0, b.Width, b.Height, GraphicsUnit.Pixel, trailAttr);
    }
    void EmitTrailPoint(double wx, double wy, double t, double now, float hx, float hy, float comp)
    {
        double age = now - t;
        if (age < 0.0 || age >= TRAIL_GHOST_MS) return;
        double rem = 1.0 - age / TRAIL_GHOST_MS;
        float scale = (float)Math.Pow(rem, 2.4);
        if (scale < TRAIL_MIN_SCALE) scale = TRAIL_MIN_SCALE;
        float op = comp * TRAIL_HEAD_OPACITY * (float)Math.Pow(rem, 1.5);
        if (op <= 0.003f) return;
        DrawFogGhost(hx + (float)(wx - curX), hy + (float)(wy - curY), scale, op);
    }
    void EmitTrailSegment(TrailPoint a, TrailPoint b, bool includeEnd, double step, double now, float hx, float hy, float comp)
    {
        double dx = b.x - a.x, dy = b.y - a.y;
        double dist = Math.Sqrt(dx * dx + dy * dy);
        if (dist < 0.01) return;
        int n = Math.Max(1, (int)Math.Ceiling(dist / step));
        int lastK = includeEnd ? n : n - 1;
        for (int k = 1; k <= lastK; k++)
        {
            double f = k / (double)n;
            EmitTrailPoint(LerpD(a.x, b.x, f), LerpD(a.y, b.y, f), LerpD(a.t, b.t, f), now, hx, hy, comp);
        }
    }
    void DrawFogTrail(double now, float hx, float hy, float comp)
    {
        if (trailPts.Count == 0 || comp <= 0.001f) return;
        EnsureFogTrailLevels();
        if (fogTrailLevels == null) return;
        // 先统计总路程，动态放大采样步长，把单帧残影绘制数压到上限内
        double totalLen = 0.0;
        for (int i = 1; i < trailPts.Count; i++)
        {
            double dx = trailPts[i].x - trailPts[i - 1].x, dy = trailPts[i].y - trailPts[i - 1].y;
            totalLen += Math.Sqrt(dx * dx + dy * dy);
        }
        TrailPoint last = trailPts[trailPts.Count - 1];
        double ldx = curX - last.x, ldy = curY - last.y;
        totalLen += Math.Sqrt(ldx * ldx + ldy * ldy);
        double step = Math.Max(TRAIL_CONNECT_STEP, totalLen / TRAIL_MAX_DRAWS);

        TrailPoint prev = trailPts[0];
        EmitTrailPoint(prev.x, prev.y, prev.t, now, hx, hy, comp);
        for (int i = 1; i < trailPts.Count; i++)
        {
            TrailPoint cur = trailPts[i];
            EmitTrailSegment(prev, cur, true, step, now, hx, hy, comp);
            prev = cur;
        }
        // 最后采样点到当前指针之间补齐，但不再画当前点，避免和当前光圈叠加
        TrailPoint live = new TrailPoint(); live.t = now; live.x = curX; live.y = curY;
        EmitTrailSegment(prev, live, false, step, now, hx, hy, comp);
    }

    // 落点涟漪：单圈细环从落点中心向外扩散并淡出（#339cff，低透明度）
    void DrawRipples(double now, float hx, float hy, float comp)
    {
        if (ripples.Count == 0 || comp <= 0.001f) return;
        for (int i = 0; i < ripples.Count; i++)
        {
            Ripple rp = ripples[i];
            double u = (now - rp.start - rp.delay) / RIPPLE_MS;
            if (u < 0.0 || u >= 1.0) continue;
            double ease = 1.0 - (1.0 - u) * (1.0 - u);
            float rad = (float)LerpD(RIPPLE_R0, rp.maxR, ease);
            float op = comp * (float)(RIPPLE_ALPHA * Math.Pow(1.0 - u, 1.4));
            if (op <= 0.003f) continue;
            float cx = hx + (float)(rp.x - curX);
            float cy = hy + (float)(rp.y - curY);
            int a = ClampA((int)Math.Round(op * 255.0));
            using (Pen pen = new Pen(Color.FromArgb(a, 51, 156, 255), 1.8f))
            {
                pen.StartCap = System.Drawing.Drawing2D.LineCap.Round;
                pen.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                rg.DrawEllipse(pen, cx - rad, cy - rad, rad * 2f, rad * 2f);
            }
        }
    }

    void Render(double now)
    {
        int baseX = (int)Math.Round(curX);
        int baseY = (int)Math.Round(curY);
        float hx = OX + (float)(curX - baseX);
        float hy = OY + (float)(curY - baseY);
        float comp = (float)(Math.Max(0.0, Math.Min(1.0, compositeOpacity)) * alpha);
        // 已逆向的官方字段：p11 = Cursor+112 = blur 0..1（模糊精灵权重），p10 = Cursor+104 = N38 总不透明度
        float bl = (float)Math.Max(0.0, Math.Min(1.0, blurOpacity));

        rg.Clear(Color.FromArgb(0, 0, 0, 0));
        EnsureSprites();

        // 0.3s 彗星尾：只画光圈历史，按年龄缩窄成尖尾；箭头只画当前一帧
        DrawFogTrail(now, hx, hy, comp);
        DrawRipples(now, hx, hy, comp);
        // 按压程度 0..1：箭头缩小时 fog 半径略放大
        float press01 = (float)Math.Max(0.0, Math.Min(1.2, (1.0 - proportionalScale) / (1.0 - PRESS_SCALE)));
        float fogBoost = 1.0f + (float)FOG_PRESS_GROW * press01;
        DrawPose(rg, hx, hy, poseBaseRot, poseTilt, poseAxis, poseScaleX, poseScaleY, posePivotX, proportionalScale, comp, bl, 3, fogBoost);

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
        timeBeginPeriod(1);
        try
        {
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
        finally { timeEndPeriod(1); }
    }

    public void DisposeAll()
    {
        try { if (hwnd != IntPtr.Zero) DestroyWindow(hwnd); } catch { }
        try { if (rg != null) rg.Dispose(); } catch { }
        if (sprArt != null) sprArt.Dispose();
        if (sprArtBlur != null) sprArtBlur.Dispose();
        if (sprFog != null) sprFog.Dispose();
        if (sprFogBlur != null) sprFogBlur.Dispose();
        if (fogTrailLevels != null) { for (int i = 0; i < fogTrailLevels.Length; i++) if (fogTrailLevels[i] != null) fogTrailLevels[i].Dispose(); fogTrailLevels = null; }
        try { bmp.Dispose(); } catch { }
    }

    static void Main(string[] args)
    {
        bool capture = false;
        foreach (string a in args) if (a == "--capture") capture = true;
        Mutex single = null;
        bool created = false;
        try
        {
            try { single = new Mutex(true, "Local\\WinDoVirtualCursor", out created); } catch { created = true; }
            if (!created) return; // 已有实例在运行：静默退出，避免叠加两个指针覆盖层
            VirtualCursorApp app = new VirtualCursorApp(capture);
            try
            {
                app.CreateOverlay();
                app.StartInputThread();
                app.RunLoop();
            }
            finally { app.DisposeAll(); }
        }
        finally
        {
            if (single != null)
            {
                try { if (created) single.ReleaseMutex(); } catch { }
                try { single.Dispose(); } catch { }
            }
        }
    }
}