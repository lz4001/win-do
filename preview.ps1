param(
  [long]$Hwnd = 0,
  [string]$TitleB64 = "",
  [string]$CmdFile = "",
  [string]$StatusFile = "",
  [int]$LongEdge = 360,
  [switch]$DebugMenu
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$title = "AI View"
if ($TitleB64) {
  try { $title = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TitleB64)) } catch {}
}
if (-not $title) { $title = "AI View" }

$code = @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

internal static class Native
{
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct DWM_PROPS
    {
        public int dwFlags;
        public RECT rcDestination;
        public RECT rcSource;
        public byte opacity;
        [MarshalAs(UnmanagedType.Bool)] public bool fVisible;
        [MarshalAs(UnmanagedType.Bool)] public bool fSourceClientAreaOnly;
    }

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("dwmapi.dll")] public static extern int DwmRegisterThumbnail(IntPtr dest, IntPtr src, out IntPtr thumb);
    [DllImport("dwmapi.dll")] public static extern int DwmUnregisterThumbnail(IntPtr thumb);
    [DllImport("dwmapi.dll")] public static extern int DwmUpdateThumbnailProperties(IntPtr thumb, ref DWM_PROPS props);
    [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] public static extern int DwmGetWindowAttributeRect(IntPtr h, int attr, out RECT r, int size);
    [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] public static extern int DwmGetWindowAttributeInt(IntPtr h, int attr, out int val, int size);
    [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int val, int size);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int nIndex);
    [DllImport("user32.dll")] public static extern bool ReleaseCapture();
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, int msg, int wp, int lp);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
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

    // Put a normal (non-topmost) window directly BELOW the anchor window.
    // HWND_NOTOPMOST alone leaves it at the top of the normal z-order, which
    // looks like "still pinned" until some other z-order change happens.
    public static void PlaceBehind(Form f, IntPtr anchor)
    {
        if (f == null || !f.IsHandleCreated) return;
        IntPtr after = (anchor != IntPtr.Zero && IsWindow(anchor)) ? anchor : new IntPtr(1);
        SetWindowPos(f.Handle, after, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
    }

    public static string ReadWindowTitle(IntPtr h)
    {
        if (!IsWindow(h)) return "";
        int n = GetWindowTextLength(h);
        if (n <= 0) return "";
        StringBuilder sb = new StringBuilder(n + 2);
        GetWindowText(h, sb, sb.Capacity);
        return sb.ToString();
    }
}

// Floating menu: per-pixel layered window (WS_EX_LAYERED + UpdateLayeredWindow):
// the white glass plate is semi-transparent (alpha ~200), while the icons and
// title stay fully opaque. Hover highlight + pressed feedback on 4 icon buttons.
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
    [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int flags);

    string titleText = "AI View";
    bool attached = true;
    bool topMost = true;

    Rectangle[] btnRects = new Rectangle[0];
    int[] btnKind = new int[0]; // 0 minimize, 1 pin, 2 attach<->free, 3 close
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
        Text = "AI View Menu";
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
            cp.ExStyle |= 0x00080000 | 0x08000000 | 0x00000080; // WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
            return cp;
        }
    }

    protected override void OnPaintBackground(PaintEventArgs e) { }
    protected override void OnPaint(PaintEventArgs e) { }

    // Push the rendered surface to the layered window.
    public void UpdateSurface()
    {
        if (!IsHandleCreated || Width <= 0 || Height <= 0) return;
        IntPtr hdcScreen = GetDC(IntPtr.Zero);
        IntPtr hdcMem = CreateCompatibleDC(hdcScreen);
        BITMAPINFOHEADER bmi = new BITMAPINFOHEADER();
        bmi.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER));
        bmi.biWidth = Width;
        bmi.biHeight = -Height; // top-down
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
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);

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
        string t = string.IsNullOrEmpty(title) ? "AI View" : title;
        if (t == titleText) return;
        titleText = t;
        if (IsHandleCreated && Visible) UpdateSurface();
    }

    public void SetState(string title, bool isAttached, bool isTopMost)
    {
        titleText = string.IsNullOrEmpty(title) ? "AI View" : title;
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
            // frosted white glass: semi-transparent vertical gradient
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
                g.DrawPath(pen, Native.RoundedPath(new Rectangle(0, 0, W - 1, H - 1), 11));
            using (Pen hi = new Pen(Color.FromArgb(150, 255, 255, 255), 1f))
                g.DrawLine(hi, 12, 1, W - 12, 1);

            // buttons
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
                    // icons stay opaque (only pressed state dims a little)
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

            // title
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
public class WinDoAiPreview : Form
{
    IntPtr target;
    IntPtr thumb = IntPtr.Zero;
    IntPtr thumbTarget = IntPtr.Zero;
    int thumbW = -1, thumbH = -1;
    AiMenuForm menu;
    Timer uiTimer;

    string currentTitle = "AI View";
    int zoomLongEdge = 360;
    int bodyW = 360;
    int bodyH = 220;
    int menuH = 0;
    int tickCount = 0;
    long lastHoverMs = long.MinValue / 2;

    bool attached = true;        // true: magnetic snapping, fixed size. false: free placement + resizable
    bool pinned = true;          // topmost
    bool userPlaced = false;     // user moved the preview manually while attached
    bool moving = false;
    Point moveOrig;
    Point lastLoc = Point.Empty;
    bool closing = false;
    bool debugMenu = false;

    int freeW = 480;             // remembered size of free mode
    int freeH = 270;
    bool sizeDirty = false;
    Point savedPos = Point.Empty; // remembered window position across sessions
    bool posDirty = false;
    Bitmap appIconImg = null;
    bool savedAttached = true;

    static string SizeFile
    {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "win-do", "preview_free_size.txt"); }
    }
    static string StateFile
    {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "win-do", "preview_state.txt"); }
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
            File.WriteAllText(SizeFile, freeW + " " + freeH);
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

    public WinDoAiPreview(long hwnd, string title, int longEdge, bool debugMenu, string assetDir)
    {
        this.debugMenu = debugMenu;
        target = new IntPtr(hwnd);
        currentTitle = title;
        zoomLongEdge = Math.Max(240, Math.Min(720, longEdge));

        try
        {
            if (File.Exists(StateFile))
            {
                string[] p = File.ReadAllText(StateFile).Trim().Split(' ');
                int x, y, fw, fh;
                if (p.Length >= 5 && int.TryParse(p[0], out x) && int.TryParse(p[1], out y) && int.TryParse(p[3], out fw) && int.TryParse(p[4], out fh))
                {
                    savedPos = new Point(x, y);
                    userPlaced = true;
                    savedAttached = p[2] != "0";
                    freeW = Math.Max(160, Math.Min(960, fw));
                    freeH = Math.Max(100, Math.Min(960, fh));
                }
            }
            if (File.Exists(SizeFile))
            {
                string[] parts = File.ReadAllText(SizeFile).Trim().Split(' ');
                int w, h;
                if (parts.Length >= 2 && int.TryParse(parts[0], out w) && int.TryParse(parts[1], out h))
                {
                    freeW = Math.Max(160, Math.Min(960, w));
                    freeH = Math.Max(100, Math.Min(960, h));
                }
            }
        }
        catch {}

        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = true;
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.FromArgb(10, 12, 16);
        ClientSize = new Size(zoomLongEdge, 220);
        DoubleBuffered = true;
        Text = "AI View";
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint, true);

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

        ComputeBodySize();
        if (!savedAttached)
        {
            attached = false;
            ClientSize = new Size(freeW, freeH);
            bodyW = freeW;
            bodyH = freeH;
        }
        else
        {
            ClientSize = new Size(bodyW, bodyH);
        }
        if (savedPos != Point.Empty) Location = ClampPoint(savedPos, bodyW, bodyH);
        else DockToTarget(true);

        uiTimer = new Timer();
        uiTimer.Interval = 20;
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
        if (savedPos != Point.Empty)
        {
            Location = ClampPoint(savedPos, Width, Height);
            lastLoc = Location;
        }
        RefreshMenuState();
        TopMost = pinned;
        Native.SetTopMost(this, pinned);
        ApplyThumb();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        Graphics g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using (SolidBrush b = new SolidBrush(Color.FromArgb(10, 12, 16)))
            g.FillRectangle(b, ClientRectangle);
        using (GraphicsPath path = Native.RoundedPath(new Rectangle(0, 0, ClientSize.Width - 1, ClientSize.Height - 1), Native.RADIUS))
        using (Pen pen = new Pen(Color.FromArgb(150, 139, 255), 1.4f))
            g.DrawPath(pen, path);
    }

    // ---- menu actions ----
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
        if (thumb != IntPtr.Zero) { Native.DwmUnregisterThumbnail(thumb); thumb = IntPtr.Zero; }
        WindowState = FormWindowState.Minimized;
    }

    static long NowMs()
    {
        return DateTime.UtcNow.Ticks / 10000L;
    }

    void TogglePin()
    {
        pinned = !pinned;
        ApplyPinOrder();
        RefreshMenuState();
    }

    void ApplyPinOrder()
    {
        if (pinned)
        {
            // A visible owned menu blocks its owner from entering the topmost
            // band (Windows promotes the menu instead). Hide it for the
            // transition, make the main window topmost, then re-show the menu.
            bool menuWasVisible = menu != null && menu.Visible;
            if (menuWasVisible) menu.Hide();
            TopMost = true;
            Native.SetTopMost(this, true);
            if (menu != null)
            {
                menu.SetPin(true);
                if (menuWasVisible)
                {
                    menu.Show();
                    SyncMenuBounds();
                    Native.SetTopMost(menu, true);
                }
            }
            return;
        }
        TopMost = false;
        Native.SetTopMost(this, false);
        if (menu != null) menu.SetPin(false);
        if (Native.IsWindow(target))
        {
            // Make "unpin" visually immediate: drop directly below the target
            // window instead of lingering above it at the top of normal z-order.
            Native.PlaceBehind(this, target);
            if (menu != null && menu.Visible) Native.PlaceBehind(menu, target);
        }
    }

    void ToggleAttached()
    {
        attached = !attached;
        if (attached)
        {
            // back to default fixed size anchored to target bottom-right
            zoomLongEdge = 360;
            ComputeBodySize();
            moving = false;
            userPlaced = false;
            ClientSize = new Size(bodyW, bodyH);
            DockToTarget(true);
        }
        else
        {
            // restore remembered free-mode size
            ClientSize = new Size(Math.Max(160, Math.Min(960, freeW)), Math.Max(100, Math.Min(960, freeH)));
            bodyW = ClientSize.Width;
            bodyH = ClientSize.Height;
        }
        lastLoc = Location;
        Native.ApplyRoundedRegion(this, Native.RADIUS);
        ApplyThumb();
        RefreshMenuState();
        savedPos = Location;
        SaveState();
    }

    void RefreshMenuState()
    {
        if (menu == null) return;
        menu.SetState(currentTitle, attached, pinned);
    }

    // ---- drag & snap ----
    void BeginMoveDrag()
    {
        bool wasAttached = attached;
        if (wasAttached) { moving = true; moveOrig = Location; }
        Native.ReleaseCapture();
        Native.SendMessage(Handle, Native.WM_NCLBUTTONDOWN, Native.HTCAPTION, 0);
        if (wasAttached && !closing)
        {
            moving = false;
            if (Location != moveOrig)
            {
                userPlaced = true;
                SnapToGuides();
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
        nw = Math.Max(160, Math.Min(960, nw));
        nh = Math.Max(100, Math.Min(960, nh));
        ClientSize = new Size(nw, nh);
        Native.ApplyRoundedRegion(this, Native.RADIUS);
        ApplyThumb();
        SyncMenuBounds();
    }

    void CollectGuides(List<Native.RECT> guides)
    {
        Rectangle wa = Screen.GetWorkingArea(this);
        guides.Add(new Native.RECT { Left = wa.Left, Top = wa.Top, Right = wa.Right, Bottom = wa.Bottom });
        Native.EnumWindows(delegate(IntPtr h, IntPtr l)
        {
            if (h == Handle || (menu != null && h == menu.Handle)) return true;
            if (!Native.IsWindowVisible(h) || Native.IsIconic(h)) return true;
            int ex = Native.GetWindowLong(h, -20);
            if ((ex & 0x80) != 0) return true;
            int cloaked = 0;
            Native.DwmGetWindowAttributeInt(h, 14, out cloaked, 4);
            if (cloaked != 0) return true;
            Native.RECT rr;
            if (Native.DwmGetWindowAttributeRect(h, 9, out rr, Marshal.SizeOf(typeof(Native.RECT))) != 0) return true;
            if (rr.Right - rr.Left < 60 || rr.Bottom - rr.Top < 60) return true;
            guides.Add(rr);
            return true;
        }, IntPtr.Zero);
    }

    bool SnapToGuides()
    {
        if (!attached) return false;
        List<Native.RECT> guides = new List<Native.RECT>();
        CollectGuides(guides);
        Native.RECT tr;
        if (TryGetTargetRect(out tr)) guides.Add(tr);
        int x = Left, y = Top, w = Width, h = Height;
        int bestDx = 99999, snappedX = x;
        int bestDy = 99999, snappedY = y;
        foreach (Native.RECT g in guides)
        {
            int[] candX = new int[] { g.Left, g.Right - w };
            int[] candY = new int[] { g.Top, g.Bottom - h };
            foreach (int cx in candX) { int d = Math.Abs(cx - x); if (d < bestDx) { bestDx = d; snappedX = cx; } }
            foreach (int cy in candY) { int d = Math.Abs(cy - y); if (d < bestDy) { bestDy = d; snappedY = cy; } }
        }
        int th = 24;
        int nx = bestDx <= th ? snappedX : x;
        int ny = bestDy <= th ? snappedY : y;
        Rectangle wa = Screen.GetWorkingArea(this);
        nx = Math.Max(wa.Left, Math.Min(nx, wa.Right - w));
        ny = Math.Max(wa.Top, Math.Min(ny, wa.Bottom - h));
        if (nx != x || ny != y)
        {
            Location = new Point(nx, ny);
            return true;
        }
        return bestDx <= th || bestDy <= th;
    }

    // ---- sizing / docking ----
    void ComputeBodySize()
    {
        Native.RECT cr;
        double aspect = 16.0 / 9.0;
        if (Native.GetClientRect(target, out cr) && cr.Right - cr.Left > 80 && cr.Bottom - cr.Top > 60)
            aspect = (double)(cr.Right - cr.Left) / (cr.Bottom - cr.Top);

        if (aspect >= 1.0)
        {
            bodyW = zoomLongEdge;
            bodyH = Math.Max(110, (int)Math.Round(zoomLongEdge / aspect));
        }
        else
        {
            bodyH = zoomLongEdge;
            bodyW = Math.Max(110, (int)Math.Round(zoomLongEdge * aspect));
        }
    }

    bool TryGetTargetRect(out Native.RECT r)
    {
        r = new Native.RECT();
        if (!Native.IsWindow(target)) return false;
        if (Native.DwmGetWindowAttributeRect(target, 9, out r, Marshal.SizeOf(typeof(Native.RECT))) != 0)
            Native.GetWindowRect(target, out r);
        return r.Right > r.Left && r.Bottom > r.Top;
    }

    void ClampLocation(Form f)
    {
        Rectangle wa = Screen.GetWorkingArea(f);
        int x = Math.Max(wa.Left + 4, Math.Min(f.Left, wa.Right - f.Width - 4));
        int y = Math.Max(wa.Top + 4, Math.Min(f.Top, wa.Bottom - f.Height - 4));
        if (x != f.Left || y != f.Top) f.Location = new Point(x, y);
    }

    void DockToTarget(bool force)
    {
        if (!attached || userPlaced || moving || WindowState != FormWindowState.Normal || !Visible) return;
        Native.RECT r;
        if (!TryGetTargetRect(out r)) return;
        int x = r.Right - Width - 14;
        int y = r.Bottom - Height - 14;
        if (force || Math.Abs(Left - x) > 2 || Math.Abs(Top - y) > 2)
            Location = new Point(x, y);
        ClampLocation(this);
    }

    // ---- hover menu ----
    void OnTick(object sender, EventArgs e)
    {
        tickCount++;
        if (!Native.IsWindow(target)) { Close(); return; }
        if (WindowState != FormWindowState.Normal || !Visible) return;

        // safety: if the window was moved without our drag path, snap it back to
        // the nearest guide instead of silently drifting free.
        if (attached && !moving && lastLoc != Point.Empty && Location != lastLoc)
        {
            userPlaced = true;
            SnapToGuides();
            savedPos = Location;
            SaveState();
            lastLoc = Location;
        }

        Point cp = Cursor.Position;
        bool overWindow = RectangleToScreen(new Rectangle(0, 0, Width, Height)).Contains(cp);
        bool overMenu = menu != null && menu.Visible && menu.Bounds.Contains(cp);
        if (overWindow || overMenu) lastHoverMs = NowMs();

        bool wantMenu = debugMenu || NowMs() - lastHoverMs < 120;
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
                else if (Native.IsWindow(target)) Native.PlaceBehind(menu, target);
            }
        }
        else
        {
            menuH = 0;
            if (menu.Visible) menu.Hide();
        }
        if (menu.Visible) SyncMenuBounds();

        if (tickCount % 12 == 0)
        {
            if (attached && !userPlaced && !moving) DockToTarget(false);
            if (thumb == IntPtr.Zero) ApplyThumb();
            string wt = Native.ReadWindowTitle(target);
            if (!string.IsNullOrEmpty(wt))
            {
                wt = wt.Trim();
                if (wt.Length > 0 && wt != currentTitle)
                {
                    currentTitle = wt;
                    if (menu != null) menu.SetTitle(currentTitle);
                }
            }
        }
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

    public void UpdateTarget(long hwnd, string title)
    {
        IntPtr newTarget = new IntPtr(hwnd);
        bool sameTarget = newTarget == target;
        target = newTarget;
        currentTitle = string.IsNullOrEmpty(title) ? "AI View" : title;
        RefreshMenuState();
        if (WindowState != FormWindowState.Normal) return;
        // Same window, only title changed (page loading/tab title refresh): do NOT
        // unregister/re-register the DWM thumbnail or invalidate the rounded region —
        // that caused the preview to flash dark every time the title updated.
        if (sameTarget) return;
        if (thumb != IntPtr.Zero)
        {
            Native.DwmUnregisterThumbnail(thumb);
            thumb = IntPtr.Zero;
        }
        thumbTarget = IntPtr.Zero; thumbW = -1; thumbH = -1;
        if (attached && !userPlaced)
        {
            ComputeBodySize();
            int oldRight = Right;
            int oldBottom = Bottom;
            ClientSize = new Size(bodyW, bodyH);
            Location = new Point(oldRight - Width, oldBottom - Height);
            DockToTarget(true);
            lastLoc = Location;
        }
        Native.ApplyRoundedRegion(this, Native.RADIUS);
        ApplyThumb();
        SyncMenuBounds();
    }

    void ApplyThumb()
    {
        if (closing || WindowState != FormWindowState.Normal || !Visible || !IsHandleCreated) return;
        int w = ClientSize.Width, h = ClientSize.Height;
        if (w <= 4 || h <= 4) return;
        if (thumb != IntPtr.Zero && thumbTarget == target && thumbW == w && thumbH == h) return;
        if (thumb == IntPtr.Zero)
        {
            int hr = Native.DwmRegisterThumbnail(Handle, target, out thumb);
            if (hr != 0 || thumb == IntPtr.Zero) { thumb = IntPtr.Zero; return; }
        }
        Native.DWM_PROPS p = new Native.DWM_PROPS();
        p.dwFlags = 0x1 | 0x4 | 0x8 | 0x10;
        p.rcDestination = new Native.RECT { Left = 1, Top = 1, Right = w - 1, Bottom = h - 1 };
        p.opacity = 255;
        p.fVisible = true;
        p.fSourceClientAreaOnly = true;
        Native.DwmUpdateThumbnailProperties(thumb, ref p);
        thumbTarget = target; thumbW = w; thumbH = h;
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
        if (m.Msg == 0x0084 && !attached && WindowState == FormWindowState.Normal) // WM_NCHITTEST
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
            if (thumb != IntPtr.Zero) { Native.DwmUnregisterThumbnail(thumb); thumb = IntPtr.Zero; }
            return;
        }
        if (WindowState == FormWindowState.Normal)
        {
            if (!attached && Visible && ClientSize.Width >= 120 && ClientSize.Height >= 80)
            {
                bodyW = ClientSize.Width;
                bodyH = ClientSize.Height;
                freeW = bodyW;
                freeH = bodyH;
                sizeDirty = true;
                Native.ApplyRoundedRegion(this, Native.RADIUS);
                ApplyThumb();
            }
            if (thumb == IntPtr.Zero && Visible) ApplyThumb();
            if (attached && !userPlaced && Visible && !moving) DockToTarget(true);
            lastLoc = Location;
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        closing = true;
        savedPos = Location;
        SaveState();
        if (uiTimer != null) uiTimer.Stop();
        if (menu != null)
        {
            try { menu.Close(); } catch {}
        }
        if (thumb != IntPtr.Zero)
        {
            Native.DwmUnregisterThumbnail(thumb);
            thumb = IntPtr.Zero;
        }
        base.OnFormClosing(e);
    }

    static string JsonStr(string s)
    {
        if (s == null) return "\"\"";
        return "\"" + s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", " ").Replace("\n", " ") + "\"";
    }

    public string StatusJson()
    {
        bool active = (NowMs() - lastHoverMs) < 20000;
        bool minimized = WindowState == FormWindowState.Minimized;
        return "{\"hwnd\":\"" + target.ToInt64() + "\",\"title\":" + JsonStr(currentTitle) +
               ",\"attached\":" + (attached ? "true" : "false") +
               ",\"detached\":" + (attached ? "false" : "true") +
               ",\"pinned\":" + (pinned ? "true" : "false") +
               ",\"minimized\":" + (minimized ? "true" : "false") +
               ",\"topMost\":" + (pinned ? "true" : "false") +
               ",\"userActive\":" + (active ? "true" : "false") +
               ",\"size\":\"" + ClientSize.Width + "x" + ClientSize.Height + "\"}";
    }
}
'@

Add-Type -TypeDefinition $code -ReferencedAssemblies System.Windows.Forms, System.Drawing, System.Data

try { [Native]::SetProcessDPIAware() | Out-Null } catch {}
try { [Native]::SetCurrentProcessExplicitAppUserModelID("WinDo.AIView.v2") | Out-Null } catch {}

$iconsDir = Join-Path $PSScriptRoot "icons"
$dbgFlag = $false
if ($DebugMenu.IsPresent) { $dbgFlag = $true }
$form = New-Object -TypeName WinDoAiPreview -ArgumentList $Hwnd, $title, $LongEdge, $dbgFlag, $iconsDir
$poll = New-Object System.Windows.Forms.Timer
$poll.Interval = 250
$lastSeq = 0
$lastStatus = ""
$poll.Add_Tick({
  try {
    if ($CmdFile -and (Test-Path -LiteralPath $CmdFile)) {
      $raw = [IO.File]::ReadAllText($CmdFile, [Text.Encoding]::UTF8)
      if ($raw.Trim()) {
        $o = $raw | ConvertFrom-Json
        $seq = 0
        if ($o.seq) { $seq = [int]$o.seq }
        if ($seq -gt $lastSeq) {
          $lastSeq = $seq
          $h = [IntPtr]([long]$o.hwnd)
          $t = [string]$o.title
          $form.UpdateTarget($h, $t)
        }
      }
    }
  } catch {}
  try {
    if ($StatusFile) {
      $st = $form.StatusJson()
      if ($st -ne $lastStatus) {
        [IO.File]::WriteAllText($StatusFile, $st, (New-Object Text.UTF8Encoding($false)))
        $lastStatus = $st
      }
    }
  } catch {}
})
$poll.Start()
[System.Windows.Forms.Application]::Run($form)
$poll.Stop()