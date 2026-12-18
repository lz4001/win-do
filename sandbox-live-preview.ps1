param(
  [int]$Port = 47824
)
# Win Do isolated-desktop LIVE preview window (runs on the user's local desktop).
# Same window chrome & interactions as the foreground AI View preview (preview.ps1):
# rounded corners, frosted hover menu (minimize / pin / attached<->free / close),
# native smooth drag, edge resize + wheel zoom in free mode, state memory.
# Frame source: background thread polls sandbox bridge (port 47824) "liveframe"
# and the form paints the latest frame, so the UI never blocks on capture.
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$code = @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

internal static class Native
{
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int val, int size);
    [DllImport("user32.dll")] public static extern bool ReleaseCapture();
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, int msg, int wp, int lp);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int nIndex);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateRoundRectRgn(int x1, int y1, int x2, int y2, int cx, int cy);
    [DllImport("user32.dll")] public static extern int SetWindowRgn(IntPtr h, IntPtr rgn, bool redraw);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

    public const int WM_NCLBUTTONDOWN = 0xA1;
    public const int HTCAPTION = 2;
    public const int HEADER_H = 30;
    public const int RADIUS = 16;

    public static GraphicsPath RoundedPath(Rectangle r, int radius)
    {
        int d = radius * 2;
        GraphicsPath p = new GraphicsPath();
        if (d > r.Width) d = r.Width;
        if (d > r.Height) d = r.Height;
        if (d <= 0) { p.AddRectangle(r); return p; }
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    public static void ApplyRoundedRegion(Form f, int radius)
    {
        if (f == null || !f.IsHandleCreated) return;
        int r = Math.Max(4, Math.Min(radius * 2, Math.Min(f.Width, f.Height)));
        IntPtr rgn = CreateRoundRectRgn(0, 0, f.Width + 1, f.Height + 1, r, r);
        if (rgn != IntPtr.Zero)
        {
            SetWindowRgn(f.Handle, rgn, false);
            f.Invalidate();
        }
        int pref = 2;
        DwmSetWindowAttribute(f.Handle, 33, ref pref, sizeof(int));
    }

    public static void SetTopMost(Form f, bool top)
    {
        if (f == null || !f.IsHandleCreated) return;
        IntPtr after = top ? new IntPtr(-1) : new IntPtr(-2);
        SetWindowPos(f.Handle, after, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
    }

    public static bool IsTopMost(Form f)
    {
        if (f == null || !f.IsHandleCreated) return false;
        return (GetWindowLong(f.Handle, -20) & 0x8) != 0;
    }
}

// Floating menu: per-pixel layered window (same as preview.ps1).
public class AiMenuForm : Form
{
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int CX, CY; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    struct BLENDFUNCTION { public byte BlendOp, BlendFlags, SourceConstantAlpha, AlphaFormat; }
    [StructLayout(LayoutKind.Sequential)]
    struct BITMAPINFOHEADER
    {
        public uint biSize; public int biWidth, biHeight;
        public ushort biPlanes, biBitCount; public uint biCompression, biSizeImage;
        public int biXPelsPerMeter, biYPelsPerMeter; public uint biClrUsed, biClrImportant;
    }
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFOHEADER bmi, uint usage, out IntPtr bits, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
    [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int flags);

    string titleText = "AI View";
    bool attached = true;
    bool topMost = true;

    Rectangle[] btnRects = new Rectangle[0];
    int[] btnKind = new int[0];
    bool[] btnActive = new bool[0];
    int hoverIdx = -1;
    int pressIdx = -1;

    Image iconMin = null, iconPin = null, iconMag = null, iconFree = null, iconClose = null;

    public Action<int> OnButton;
    public Action OnDragStart;

    static Image LoadImage(string path)
    {
        try
        {
            if (!File.Exists(path)) return null;
            using (Image tmp = Image.FromFile(path))
                return new Bitmap(tmp);
        }
        catch { return null; }
    }

    public AiMenuForm(string title)
    {
        titleText = title;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.FromArgb(24, 30, 42);
        ClientSize = new Size(320, Native.HEADER_H);
        Text = "Win Do 隔离桌面预览菜单";
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint, true);
    }

    public void SetAssets(string dir)
    {
        if (string.IsNullOrEmpty(dir)) return;
        iconMin = LoadImage(Path.Combine(dir, "min.png"));
        iconPin = LoadImage(Path.Combine(dir, "pin.png"));
        iconMag = LoadImage(Path.Combine(dir, "attach.png"));
        iconFree = LoadImage(Path.Combine(dir, "free.png"));
        iconClose = LoadImage(Path.Combine(dir, "close.png"));
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams cp = base.CreateParams;
            cp.ExStyle |= 0x00080000 | 0x08000000 | 0x00000080;
            return cp;
        }
    }

    protected override void OnPaintBackground(PaintEventArgs e) { }
    protected override void OnPaint(PaintEventArgs e) { }

    public void UpdateSurface()
    {
        if (!IsHandleCreated || Width <= 0 || Height <= 0) return;
        IntPtr hdcScreen = GetDC(IntPtr.Zero);
        IntPtr hdcMem = CreateCompatibleDC(hdcScreen);
        BITMAPINFOHEADER bmi = new BITMAPINFOHEADER();
        bmi.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER));
        bmi.biWidth = Width;
        bmi.biHeight = -Height;
        bmi.biPlanes = 1;
        bmi.biBitCount = 32;
        bmi.biCompression = 0;
        IntPtr bits;
        IntPtr hBmp = CreateDIBSection(hdcMem, ref bmi, 0, out bits, IntPtr.Zero, 0);
        IntPtr old = IntPtr.Zero;
        if (hBmp != IntPtr.Zero)
        {
            old = SelectObject(hdcMem, hBmp);
            using (Graphics g = Graphics.FromHdc(hdcMem))
            {
                g.Clear(Color.FromArgb(0, 0, 0, 0));
                Render(g, Width, Height);
            }
        }
        POINT dst = new POINT(); dst.X = Left; dst.Y = Top;
        SIZE sz = new SIZE(); sz.CX = Width; sz.CY = Height;
        POINT src = new POINT(); src.X = 0; src.Y = 0;
        BLENDFUNCTION bf = new BLENDFUNCTION();
        bf.BlendOp = 0; bf.BlendFlags = 0; bf.SourceConstantAlpha = 255; bf.AlphaFormat = 1;
        UpdateLayeredWindow(Handle, hdcScreen, ref dst, ref sz, hdcMem, ref src, 0, ref bf, 2);
        if (hBmp != IntPtr.Zero)
        {
            SelectObject(hdcMem, old);
            DeleteObject(hBmp);
        }
        DeleteDC(hdcMem);
        ReleaseDC(IntPtr.Zero, hdcScreen);
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        Native.ShowWindow(Handle, 4);
        LayoutButtons();
        if (topMost) Native.SetTopMost(this, true);
        UpdateSurface();
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        LayoutButtons();
        if (IsHandleCreated && Visible) UpdateSurface();
    }

    public void Relayout()
    {
        LayoutButtons();
        if (IsHandleCreated && Visible) UpdateSurface();
    }

    public void SetPin(bool top)
    {
        topMost = top;
        if (IsHandleCreated)
        {
            if (topMost) Native.SetTopMost(this, true);
            else if (Native.IsTopMost(this)) Native.SetTopMost(this, false);
        }
        if (IsHandleCreated && Visible) UpdateSurface();
    }

    public void SetTitle(string title)
    {
        string t = string.IsNullOrEmpty(title) ? "Win Do 隔离桌面" : title;
        if (t == titleText) return;
        titleText = t;
        if (IsHandleCreated && Visible) UpdateSurface();
    }

    public void SetState(string title, bool isAttached, bool isTopMost)
    {
        titleText = string.IsNullOrEmpty(title) ? "Win Do 隔离桌面" : title;
        attached = isAttached;
        topMost = isTopMost;
        LayoutButtons();
        hoverIdx = -1;
        pressIdx = -1;
        if (IsHandleCreated && Visible) UpdateSurface();
    }

    void LayoutButtons()
    {
        btnKind = new int[] { 0, 1, 2, 3 };
        btnActive = new bool[] { false, topMost, attached, false };
        int[] widths = new int[] { 26, 26, 26, 26 };
        int bh = 22;
        int by = Math.Max(2, (ClientSize.Height - bh) / 2);
        int total = 0;
        for (int i = 0; i < widths.Length; i++) total += widths[i];
        total += 4 * (widths.Length - 1);
        int bx = ClientSize.Width - 6 - total;
        btnRects = new Rectangle[widths.Length];
        for (int i = 0; i < widths.Length; i++)
        {
            btnRects[i] = new Rectangle(bx, by, widths[i], bh);
            bx += widths[i] + 4;
        }
    }

    void Render(Graphics g, int W, int H)
    {
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.InterpolationMode = InterpolationMode.HighQualityBilinear;
        g.PixelOffsetMode = PixelOffsetMode.Half;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
        Rectangle r = new Rectangle(0, 0, W, H);
        using (GraphicsPath path = Native.RoundedPath(r, 11))
        {
            g.SetClip(path, CombineMode.Intersect);
            using (LinearGradientBrush lg = new LinearGradientBrush(new Rectangle(0, 0, Math.Max(1, W), Math.Max(1, H)),
                       Color.FromArgb(216, 253, 254, 255), Color.FromArgb(198, 226, 233, 243), LinearGradientMode.Vertical))
            {
                g.FillPath(lg, path);
            }
            using (LinearGradientBrush sheen = new LinearGradientBrush(new Rectangle(0, 0, Math.Max(1, W), Math.Max(1, H)),
                       Color.FromArgb(96, 255, 255, 255), Color.FromArgb(0, 255, 255, 255), 25f))
            {
                sheen.WrapMode = WrapMode.TileFlipX;
                g.FillPath(sheen, path);
            }
            g.ResetClip();
            using (Pen pen = new Pen(Color.FromArgb(64, 110, 124, 150), 1f))
            using (GraphicsPath bp0 = Native.RoundedPath(new Rectangle(0, 0, W - 1, H - 1), 11))
                g.DrawPath(pen, bp0);
            using (Pen hi = new Pen(Color.FromArgb(150, 255, 255, 255), 1f))
                g.DrawLine(hi, 12, 1, W - 12, 1);

            for (int i = 0; i < btnRects.Length; i++)
            {
                Rectangle br = btnRects[i];
                bool hov = hoverIdx == i;
                bool press = pressIdx == i;
                Color fill;
                if (press) fill = Color.FromArgb(96, 105, 125, 158);
                else if (hov) fill = Color.FromArgb(42, 110, 130, 165);
                else if (btnActive[i]) fill = Color.FromArgb(120, 96, 158, 250);
                else fill = Color.FromArgb(0, 255, 255, 255);
                if (fill.A > 0)
                {
                    using (GraphicsPath bp = Native.RoundedPath(br, 6))
                    using (SolidBrush b = new SolidBrush(fill))
                        g.FillPath(b, bp);
                }
                Image icon = btnKind[i] == 0 ? iconMin : btnKind[i] == 1 ? iconPin : btnKind[i] == 2 ? (attached ? iconFree : iconMag) : iconClose;
                if (icon != null)
                {
                    float alpha = press ? 0.62f : 1.0f;
                    float scale = press ? 0.86f : hov ? 1.08f : 1.0f;
                    int sz = (int)Math.Round(18f * scale);
                    Rectangle dr = new Rectangle(br.X + (br.Width - sz) / 2, br.Y + (br.Height - sz) / 2, sz, sz);
                    ColorMatrix cm = new ColorMatrix(new float[][] {
                        new float[] {-1,0,0,0,0.30f}, new float[] {0,-1,0,0,0.30f}, new float[] {0,0,-1,0,0.30f},
                        new float[] {0,0,0,alpha,0}, new float[] {0,0,0,0,1} });
                    using (ImageAttributes ia = new ImageAttributes())
                    {
                        ia.SetColorMatrix(cm);
                        g.DrawImage(icon, dr, 0, 0, icon.Width, icon.Height, GraphicsUnit.Pixel, ia);
                    }
                }
            }

            int titleRight = btnRects.Length > 0 ? btnRects[0].Left : W;
            titleRight -= 2;
            Rectangle tr = new Rectangle(13, 0, Math.Max(10, titleRight - 13), H);
            using (SolidBrush tb = new SolidBrush(Color.FromArgb(255, 40, 48, 62)))
            using (StringFormat sf = new StringFormat())
            {
                sf.Alignment = StringAlignment.Near;
                sf.LineAlignment = StringAlignment.Center;
                sf.FormatFlags = StringFormatFlags.NoWrap;
                sf.Trimming = StringTrimming.EllipsisCharacter;
                g.DrawString(titleText, Font, tb, new RectangleF(tr.X, tr.Y, tr.Width, tr.Height), sf);
            }
        }
    }

    int HitTest(Point p)
    {
        for (int i = 0; i < btnRects.Length; i++)
            if (btnRects[i].Contains(p)) return i;
        return -1;
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        int h = HitTest(e.Location);
        if (h != hoverIdx)
        {
            hoverIdx = h;
            Cursor = h >= 0 ? Cursors.Hand : Cursors.Default;
            UpdateSurface();
        }
    }

    protected override void OnMouseLeave(EventArgs e)
    {
        base.OnMouseLeave(e);
        if (hoverIdx != -1 || pressIdx != -1) { hoverIdx = -1; pressIdx = -1; UpdateSurface(); }
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button != MouseButtons.Left) return;
        int h = HitTest(e.Location);
        if (h >= 0)
        {
            pressIdx = h;
            UpdateSurface();
        }
        else
        {
            if (OnDragStart != null) OnDragStart();
        }
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if (e.Button != MouseButtons.Left) return;
        int h = HitTest(e.Location);
        int was = pressIdx;
        pressIdx = -1;
        UpdateSurface();
        if (h >= 0 && h == was)
        {
            if (OnButton != null) OnButton(btnKind[h]);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            if (iconMin != null) iconMin.Dispose();
            if (iconPin != null) iconPin.Dispose();
            if (iconMag != null) iconMag.Dispose();
            if (iconFree != null) iconFree.Dispose();
            if (iconClose != null) iconClose.Dispose();
        }
        base.Dispose(disposing);
    }
}

public class SbxFeed
{
    volatile bool running = false;
    Thread th;
    int port;
    string livePath;
    string stopPath;
    object sync = new object();
    byte[] data = null;
    string title = "";
    string status = "连接隔离桌面中…";
    public int Version = 0;

    public SbxFeed(int p, string lp, string sp) { port = p; livePath = lp; stopPath = sp; }
    public void Start() { if (running) return; running = true; th = new Thread(Loop); th.IsBackground = true; th.Start(); }
    public void Stop() { running = false; }
    public void Snapshot(out byte[] d, out string t, out string s, out int v)
    {
        lock (sync) { d = data; t = title; s = status; v = Version; }
    }

    static bool Same(byte[] a, byte[] b)
    {
        if (a == null) return b == null;
        if (b == null || a.Length != b.Length) return false;
        for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false;
        return true;
    }

    void Update(string ti, string st, byte[] d)
    {
        lock (sync)
        {
            if (ti == title && st == status && Same(d, data)) return;
            title = ti; status = st; data = d; Version++;
        }
    }

    static string Send(string json, int port)
    {
        try
        {
            using (TcpClient c = new TcpClient())
            {
                IAsyncResult ar = c.BeginConnect("127.0.0.1", port, null, null);
                if (!ar.AsyncWaitHandle.WaitOne(250)) return null;
                c.EndConnect(ar);
                c.ReceiveTimeout = 1200; c.SendTimeout = 400;
                using (NetworkStream ns = c.GetStream())
                {
                    byte[] b = Encoding.UTF8.GetBytes(json + "\n");
                    ns.Write(b, 0, b.Length);
                    byte[] buf = new byte[8192];
                    int n = ns.Read(buf, 0, buf.Length);
                    if (n <= 0) return null;
                    return Encoding.UTF8.GetString(buf, 0, n);
                }
            }
        }
        catch { return null; }
    }

    static string GetTitle(string line)
    {
        try
        {
            Match m = Regex.Match(line, "\"title\":\"((?:[^\"\\\\]|\\\\.)*)\"");
            if (!m.Success) return "";
            return Regex.Unescape(m.Groups[1].Value);
        }
        catch { return ""; }
    }

    void Loop()
    {
        while (running)
        {
            try
            {
                if (File.Exists(stopPath)) { Thread.Sleep(150); continue; }
                string line = Send("{\"action\":\"liveframe\"}", port);
                if (line == null) { Update("", "隔离桌面桥未就绪，等待中…", null); Thread.Sleep(450); continue; }
                if (line.Contains("\"empty\":true")) { Update("", "隔离桌面已打开，尚无窗口", null); Thread.Sleep(350); continue; }
                if (line.Contains("\"ok\":true"))
                {
                    byte[] bytes = null;
                    for (int i = 0; i < 3 && bytes == null; i++)
                    {
                        try { bytes = File.ReadAllBytes(livePath); } catch { Thread.Sleep(80); }
                    }
                    if (bytes != null) { Update(GetTitle(line), "", bytes); Thread.Sleep(360); continue; }
                }
                Thread.Sleep(250);
            }
            catch { Thread.Sleep(400); }
        }
    }
}

public class WinDoSbxPreview : Form
{
    AiMenuForm menu;
    System.Windows.Forms.Timer uiTimer;
    SbxFeed feed;
    string livePath;
    string stopPath;

    Image frameImg = null;
    MemoryStream frameStream = null;
    string currentTitle = "Win Do 隔离桌面";
    string currentStatus = "连接隔离桌面中…";

    int bodyW = 430;
    int bodyH = 340;
    int menuH = 0;
    int tickCount = 0;
    int lastVersion = -1;
    long lastHoverMs = long.MinValue / 2;

    bool attached = true;
    bool pinned = true;
    bool sizeDirty = false;
    bool posDirty = false;
    bool closing = false;

    int freeW = 430;
    int freeH = 340;
    Point savedPos = Point.Empty;
    Point lastLoc = Point.Empty;
    bool savedAttached = true;
    Bitmap appIconImg = null;

    static string StateFile
    {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "win-do", "sandbox_preview_state.txt"); }
    }

    void SaveState()
    {
        posDirty = false;
        sizeDirty = false;
        try
        {
            string dir = Path.GetDirectoryName(StateFile);
            Directory.CreateDirectory(dir);
            if (WindowState == FormWindowState.Normal)
                File.WriteAllText(StateFile, Left + " " + Top + " " + (attached ? "1" : "0") + " " + freeW + " " + freeH);
        }
        catch {}
    }

    Point ClampPoint(Point p, int w, int h)
    {
        Rectangle vs = SystemInformation.VirtualScreen;
        int x = Math.Max(vs.Left, Math.Min(p.X, vs.Right - w));
        int y = Math.Max(vs.Top, Math.Min(p.Y, vs.Bottom - h));
        return new Point(x, y);
    }

    public WinDoSbxPreview(int port, string assetDir, string livePath, string stopPath)
    {
        this.livePath = livePath;
        this.stopPath = stopPath;
        feed = new SbxFeed(port, livePath, stopPath);

        try
        {
            if (File.Exists(StateFile))
            {
                string[] p = File.ReadAllText(StateFile).Trim().Split(' ');
                int x, y, fw, fh;
                if (p.Length >= 5 && int.TryParse(p[0], out x) && int.TryParse(p[1], out y) && int.TryParse(p[3], out fw) && int.TryParse(p[4], out fh))
                {
                    savedPos = new Point(x, y);
                    savedAttached = p[2] != "0";
                    freeW = Math.Max(180, Math.Min(960, fw));
                    freeH = Math.Max(120, Math.Min(960, fh));
                }
            }
        }
        catch {}

        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = true;
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.FromArgb(10, 12, 16);
        MinimumSize = new Size(180, 120);
        Text = "Win Do 隔离桌面 · 实时预览";
        DoubleBuffered = true;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint, true);
        ClientSize = new Size(bodyW, bodyH);

        menu = new AiMenuForm(currentTitle);
        menu.Owner = this;
        menu.SetAssets(assetDir);
        menu.OnButton = OnMenuButton;
        menu.OnDragStart = delegate { BeginMoveDrag(); };

        try
        {
            string ip = Path.Combine(assetDir ?? "", "app.png");
            if (File.Exists(ip))
            {
                appIconImg = new Bitmap(ip);
                this.Icon = Icon.FromHandle(appIconImg.GetHicon());
            }
        }
        catch {}

        if (!savedAttached)
        {
            attached = false;
            ClientSize = new Size(freeW, freeH);
        }
        if (savedPos != Point.Empty)
        {
            Location = ClampPoint(savedPos, Width, Height);
        }
        else
        {
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            Location = new Point(wa.Right - Width - 18, wa.Top + 18);
        }

        uiTimer = new System.Windows.Forms.Timer();
        uiTimer.Interval = 30;
        uiTimer.Tick += OnTick;
        uiTimer.Start();
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams cp = base.CreateParams;
            cp.ExStyle |= 0x08000000 | 0x00040000; // WS_EX_NOACTIVATE | WS_EX_APPWINDOW
            return cp;
        }
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        Native.ShowWindow(Handle, 4);
        Native.ApplyRoundedRegion(this, Native.RADIUS);
        lastLoc = Location;
        RefreshMenuState();
        TopMost = pinned;
        Native.SetTopMost(this, pinned);
        feed.Start();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        Graphics g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.InterpolationMode = InterpolationMode.HighQualityBilinear;
        g.PixelOffsetMode = PixelOffsetMode.Half;
        using (SolidBrush b = new SolidBrush(Color.FromArgb(10, 12, 16)))
            g.FillRectangle(b, ClientRectangle);
        Rectangle area = new Rectangle(1, 1, Math.Max(1, ClientSize.Width - 2), Math.Max(1, ClientSize.Height - 2));
        using (GraphicsPath clip = Native.RoundedPath(new Rectangle(0, 0, Math.Max(1, ClientSize.Width - 1), Math.Max(1, ClientSize.Height - 1)), Native.RADIUS))
        {
            g.SetClip(clip, CombineMode.Intersect);
            if (frameImg != null)
            {
                g.DrawImage(frameImg, area);
            }
            else
            {
                using (SolidBrush tb = new SolidBrush(Color.FromArgb(186, 196, 212)))
                using (StringFormat sf = new StringFormat())
                {
                    sf.Alignment = StringAlignment.Center;
                    sf.LineAlignment = StringAlignment.Center;
                    g.DrawString(currentStatus, Font, tb, new RectangleF(0, 0, ClientSize.Width, ClientSize.Height), sf);
                }
            }
            g.ResetClip();
        }
        using (GraphicsPath path = Native.RoundedPath(new Rectangle(0, 0, ClientSize.Width - 1, ClientSize.Height - 1), Native.RADIUS))
        using (Pen pen = new Pen(Color.FromArgb(150, 139, 255), 1.4f))
            g.DrawPath(pen, path);
    }

    void OnMenuButton(int kind)
    {
        if (kind == 0) MinimizeToTaskbar();
        else if (kind == 1) TogglePin();
        else if (kind == 2) ToggleAttached();
        else if (kind == 3) Close();
    }

    void MinimizeToTaskbar()
    {
        if (menuH > 0) { menuH = 0; menu.Hide(); }
        lastHoverMs = long.MinValue / 2;
        WindowState = FormWindowState.Minimized;
    }

    static long NowMs() { return DateTime.UtcNow.Ticks / 10000L; }

    void RefreshMenuState()
    {
        if (menu == null) return;
        menu.SetState(currentTitle, attached, pinned);
    }

    void TogglePin()
    {
        pinned = !pinned;
        bool menuWasVisible = menu != null && menu.Visible;
        if (menuWasVisible) menu.Hide();
        TopMost = pinned;
        Native.SetTopMost(this, pinned);
        if (menu != null)
        {
            menu.SetPin(pinned);
            if (menuWasVisible)
            {
                menu.Show();
                SyncMenuBounds();
                if (pinned) Native.SetTopMost(menu, true);
            }
        }
        RefreshMenuState();
    }

    void ToggleAttached()
    {
        attached = !attached;
        if (attached)
        {
            ClientSize = new Size(bodyW, bodyH);
        }
        else
        {
            ClientSize = new Size(Math.Max(180, Math.Min(960, freeW)), Math.Max(120, Math.Min(960, freeH)));
        }
        lastLoc = Location;
        Native.ApplyRoundedRegion(this, Native.RADIUS);
        Invalidate();
        RefreshMenuState();
        savedPos = Location;
        SaveState();
    }

    void BeginMoveDrag()
    {
        Native.ReleaseCapture();
        Native.SendMessage(Handle, Native.WM_NCLBUTTONDOWN, Native.HTCAPTION, 0);
        if (!closing)
        {
            if (Location != lastLoc)
            {
                savedPos = Location;
                SaveState();
            }
            lastLoc = Location;
        }
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button == MouseButtons.Left) BeginMoveDrag();
    }

    protected override void OnMouseWheel(MouseEventArgs e)
    {
        base.OnMouseWheel(e);
        if (attached) return;
        if (WindowState != FormWindowState.Normal) return;
        double f = e.Delta > 0 ? 1.1 : 0.9;
        int nw = (int)Math.Round(Width * f);
        int nh = (int)Math.Round(Height * f);
        nw = Math.Max(180, Math.Min(960, nw));
        nh = Math.Max(120, Math.Min(960, nh));
        ClientSize = new Size(nw, nh);
        Native.ApplyRoundedRegion(this, Native.RADIUS);
        Invalidate();
        SyncMenuBounds();
    }

    void OnTick(object sender, EventArgs e)
    {
        tickCount++;
        if (closing) return;
        if (File.Exists(stopPath))
        {
            try { File.Delete(stopPath); } catch {}
            Close();
            return;
        }

        byte[] d; string ti; string st; int v;
        feed.Snapshot(out d, out ti, out st, out v);
        if (v != lastVersion)
        {
            lastVersion = v;
            Image oldImg = frameImg;
            MemoryStream oldMs = frameStream;
            frameImg = null;
            frameStream = null;
            if (d != null && d.Length > 0)
            {
                try
                {
                    MemoryStream ms = new MemoryStream(d);
                    Image im = Image.FromStream(ms);
                    frameImg = im;
                    frameStream = ms;
                }
                catch { }
            }
            if (oldImg != null) oldImg.Dispose();
            if (oldMs != null) oldMs.Dispose();
            currentTitle = string.IsNullOrEmpty(ti) ? "Win Do 隔离桌面" : ti;
            currentStatus = string.IsNullOrEmpty(st) ? "连接隔离桌面中…" : st;
            if (menu != null) menu.SetTitle(currentTitle);
            Invalidate();
        }

        if (WindowState != FormWindowState.Normal || !Visible) return;

        Point cp = Cursor.Position;
        bool overWindow = RectangleToScreen(new Rectangle(0, 0, Width, Height)).Contains(cp);
        bool overMenu = menu != null && menu.Visible && menu.Bounds.Contains(cp);
        if (overWindow || overMenu) lastHoverMs = NowMs();

        bool wantMenu = NowMs() - lastHoverMs < 120;
        if (wantMenu)
        {
            menuH = Native.HEADER_H;
            if (!menu.Visible)
            {
                menu.Size = new Size(Math.Max(180, Width - 12), Native.HEADER_H);
                RefreshMenuState();
                SyncMenuBounds();
                menu.Show();
                if (pinned) Native.SetTopMost(menu, true);
            }
        }
        else
        {
            menuH = 0;
            if (menu.Visible) menu.Hide();
        }
        if (menu.Visible) SyncMenuBounds();

        if ((sizeDirty || posDirty) && tickCount % 6 == 0)
        {
            savedPos = Location;
            SaveState();
        }
        lastLoc = Location;
    }

    void SyncMenuBounds()
    {
        if (menu == null) return;
        int h = Math.Max(1, menuH);
        int w = Math.Max(180, Width - 4);
        if (menu.Width != w || menu.Height != h || menu.Left != Left + 2 || menu.Top != Top + 1)
        {
            menu.SetBounds(Left + 2, Top + 1, w, h);
            menu.Relayout();
        }
    }

    int HitTestEdge(Point p)
    {
        int edge = 6;
        bool l = p.X < edge;
        bool r = p.X >= ClientSize.Width - edge;
        bool t = p.Y < edge;
        bool b = p.Y >= ClientSize.Height - edge;
        if (t && l) return 13;
        if (t && r) return 14;
        if (b && l) return 16;
        if (b && r) return 17;
        if (l) return 10;
        if (r) return 11;
        if (t) return 12;
        if (b) return 15;
        return 0;
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x0084 && !attached && WindowState == FormWindowState.Normal)
        {
            int lp = m.LParam.ToInt32();
            int sx = (short)(lp & 0xFFFF);
            int sy = (short)((lp >> 16) & 0xFFFF);
            int hit = HitTestEdge(PointToClient(new Point(sx, sy)));
            if (hit != 0)
            {
                m.Result = (IntPtr)hit;
                return;
            }
        }
        base.WndProc(ref m);
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (WindowState == FormWindowState.Minimized)
        {
            if (menuH > 0) { menuH = 0; menu.Hide(); }
            return;
        }
        if (WindowState == FormWindowState.Normal)
        {
            if (!attached && Visible && ClientSize.Width >= 180 && ClientSize.Height >= 120)
            {
                freeW = ClientSize.Width;
                freeH = ClientSize.Height;
                sizeDirty = true;
                Native.ApplyRoundedRegion(this, Native.RADIUS);
                Invalidate();
            }
            else if (Visible)
            {
                Native.ApplyRoundedRegion(this, Native.RADIUS);
            }
            lastLoc = Location;
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        closing = true;
        try { savedPos = Location; SaveState(); } catch {}
        if (uiTimer != null) uiTimer.Stop();
        if (feed != null) feed.Stop();
        if (menu != null) { try { menu.Close(); } catch {} }
        if (frameImg != null) { try { frameImg.Dispose(); } catch {} frameImg = null; }
        if (frameStream != null) { try { frameStream.Dispose(); } catch {} frameStream = null; }
        try { if (File.Exists(stopPath)) File.Delete(stopPath); } catch {}
        base.OnFormClosing(e);
    }
}
'@

Add-Type -TypeDefinition $code -ReferencedAssemblies System.Windows.Forms, System.Drawing, System.Data

try { [Native]::SetProcessDPIAware() | Out-Null } catch {}
try { [Native]::SetCurrentProcessExplicitAppUserModelID("WinDo.AIView.v2") | Out-Null } catch {}

$stateDir = Join-Path $env:LOCALAPPDATA "win-do"
$livePath = Join-Path $stateDir "sandbox_live.png"
$stopFlag = Join-Path $stateDir "sandbox_preview_stop.txt"
$iconsDir = Join-Path $PSScriptRoot "icons"

$form = New-Object -TypeName WinDoSbxPreview -ArgumentList $Port, $iconsDir, $livePath, $stopFlag
[System.Windows.Forms.Application]::Run($form)