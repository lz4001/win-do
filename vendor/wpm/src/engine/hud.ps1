# hud.ps1 -- the R3 safety surface: a three-phase window that says what the engine is doing with the
# owner's mouse/keyboard/focus, offers a real stop button, and owns the global abort chord. (spec.md §2)
#
# WHY THIS IS A HARD PREREQUISITE RATHER THAN A NICETY. R3 lets the engine move the real cursor and type
# into the foreground window. Both are invisible cost the owner pays; a takeover without a surface would
# mean the pointer moves and text appears with no way to tell "an agent did that" from "the machine did
# something". So: no HUD, no takeover -- enforced twice (engine refuses before any primitive call;
# scripts/check-takeover-path.mjs G3 asserts the call order is structural).
#
# ARCHITECTURE IS BORROWED, DELIBERATELY: an STA runspace + WPF + a DispatcherTimer pump that reads and
# writes ONLY [WpmCtl] fields. overlay.ps1 measured why (overlay.ps1:163-176): a cross-thread
# Dispatcher.Invoke of a PowerShell scriptblock cost 1818ms and sometimes never returned, because the
# pump thread is already inside Dispatcher.Run(). Three volatile fields cost nothing.
#
# TWO MEASURED DETAILS THAT CHANGED THE DESIGN (findings §G6, scripts/probe-hittest-children.ps1):
#   * the HwndSource hook DOES receive WM_NCHITTEST but its return value does not reach hit-testing
#     (empty point still answered HTCLIENT). So click-through is done with a WNDPROC subclass instead:
#     HTTRANSPARENT outside the button's rect, CallWindowProc inside it. Measured after the change:
#     empty point -> -1 and WindowFromPoint no longer returns this window; button point -> 1.
#   * WS_EX_NOACTIVATE + ShowActivated=false is what keeps the HUD from stealing the foreground while
#     the button stays clickable (measured: GetForegroundWindow unchanged across Show()).
#
# NO WATCHDOG, NO AUTO-CLOSE LOOP. The engine owns the lifecycle: it starts the HUD for one action and
# stops it in its own finally block. A window that decided on its own to shut down mid-action would be a
# second owner of the abort decision, which is exactly the bug the pause-flag comments elsewhere warn
# about.

Set-StrictMode -Version 2.0

if (-not ('WpmCtl' -as [type])) {
  . (Join-Path $PSScriptRoot 'win.ps1')
}

# 0.29.0: the word tables. Sourced unconditionally (and idempotently -- it only assigns script-scope
# variables and two functions), because hud.ps1 is dot-sourced again on every HUD request and the
# tables must be reachable from the scope that CREATES the runspace: the pump cannot call a function
# defined out here, so the resolution happens here and the table travels as data.
. (Join-Path $PSScriptRoot 'strings.ps1')

if (-not (Get-Variable -Name WpmHudRunspace -Scope Script -ErrorAction SilentlyContinue)) {
  $script:WpmHudRunspace = $null
  $script:WpmHudPowerShell = $null
  $script:WpmHudHandle = $null
}
$script:WpmHudHotkeyId = 0xB002

# Ctrl+Alt+Q is the PAUSE key and is already owned on this desktop; the abort chord needs its own space.
# The candidate table exists for the same reason overlay.ps1 has one: whatever registers is reported, so
# the owner reads the key that actually works instead of the one the docs promise.
$script:WpmAbortChords = @(
  @{ label = 'Ctrl+Alt+X';       mods = 0x0003; vk = 0x58 },
  @{ label = 'Ctrl+Alt+Z';       mods = 0x0003; vk = 0x5A },
  @{ label = 'Ctrl+Alt+C';       mods = 0x0003; vk = 0x43 },
  @{ label = 'Ctrl+Alt+V';       mods = 0x0003; vk = 0x56 },
  @{ label = 'Ctrl+Alt+B';       mods = 0x0003; vk = 0x42 },
  @{ label = 'Ctrl+Alt+N';       mods = 0x0003; vk = 0x4E },
  @{ label = 'Ctrl+Shift+X';     mods = 0x0006; vk = 0x58 },
  @{ label = 'Ctrl+Alt+Shift+X'; mods = 0x0007; vk = 0x58 }
)

# THE PHASE VOCABULARY (task_43). One list, in the same words the banner uses for its state line
# (stateThinking / stateActing / stateHandoff / stateSettle / ...), so a reader who learns the panel's
# word does not have to learn a second name for the HUD's. The THREE original phases keep their
# meaning: arming = a cancellable request, active = the pointer/focus are held, done = returned. Two
# phases join them: handoff = the PERSON holds it (task_39), settle = the winding-down interval where
# what was held is being released (task_43). Every branch of the pump and every ValidateSet below is
# written against this list; iconically the entry points take 'arming' or 'handoff' because those are
# the only two a window can OPEN in.
$script:WpmHudPhases = @('arming', 'active', 'settle', 'handoff', 'done')

if (-not ('WpmHud' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class WpmHud
{
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    public delegate IntPtr WndProc(IntPtr h, uint m, IntPtr w, IntPtr l);

    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] public static extern IntPtr SetWindowLongPtr(IntPtr h, int idx, IntPtr proc);
    [DllImport("user32.dll")] public static extern IntPtr CallWindowProc(IntPtr prev, IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);

    public const uint WM_NCHITTEST = 0x0084;
    public const int HTTRANSPARENT = -1;
    public const int SM_CXSCREEN = 0;
    public const int SM_CYSCREEN = 1;

    static IntPtr prev = IntPtr.Zero;
    static RECT zone;
    static WndProc keepAlive;
    public static int HitCount = 0;

    // Click-through outside the control zone, WPF's own hit-testing inside it. Installed AFTER Show()
    // so the button's physical rect is already known.
    // The zone is published so a test can ask "is THIS point click-through" about the rect the window
    // actually installed, instead of about a rect the test guessed.
    public static int ZoneLeft = 0, ZoneTop = 0, ZoneRight = 0, ZoneBottom = 0;
    public static bool InstallHitZone(IntPtr h, int left, int top, int right, int bottom) {
        zone = new RECT(); zone.Left = left; zone.Top = top; zone.Right = right; zone.Bottom = bottom;
        ZoneLeft = left; ZoneTop = top; ZoneRight = right; ZoneBottom = bottom;
        keepAlive = new WndProc(Proc);
        prev = SetWindowLongPtr(h, -4, Marshal.GetFunctionPointerForDelegate(keepAlive));
        return prev != IntPtr.Zero;
    }
    static IntPtr Proc(IntPtr h, uint m, IntPtr w, IntPtr l) {
        if (m == WM_NCHITTEST) {
            HitCount++;
            long packed = (long)l;
            int x = (short)(packed & 0xFFFF);
            int y = (short)((packed >> 16) & 0xFFFF);
            if (!(x >= zone.Left && x <= zone.Right && y >= zone.Top && y <= zone.Bottom)) return new IntPtr(HTTRANSPARENT);
        }
        return CallWindowProc(prev, h, m, w, l);
    }
    public static IntPtr HitTest(IntPtr h, int x, int y) {
        IntPtr lp = (IntPtr)((y << 16) | (x & 0xFFFF));
        return SendMessage(h, WM_NCHITTEST, IntPtr.Zero, lp);
    }
    public static IntPtr WindowAt(int x, int y) { POINT p; p.X = x; p.Y = y; return WindowFromPoint(p); }
}
'@
}

$script:WpmHudBody = @'
param([string]$Action, [int]$MaxMs, [int]$ArmMs, [int]$HotkeyId, [object[]]$Chords, [string]$Lang, [object]$Words, [string]$StartPhase = 'arming')
try {
  # THE ONLY WAY TO GET A WORD INSIDE THIS RUNSPACE. strings.ps1's Get-WpmHudWord lives in the CALLER's
  # scope, which this session state cannot see (that is the whole reason the table travels as data).
  # A missing key returns the key name, exactly like the caller-side function: a half table then shows
  # `armingLine` on the window, which is obviously broken rather than plausibly wrong.
  function W { param([string]$K)
    if ($null -ne $Words -and $Words.ContainsKey($K)) {
      $v = [string]$Words[$K]
      if (-not [string]::IsNullOrEmpty($v)) { return $v }
    }
    return [string]$K
  }
  Add-Type -AssemblyName PresentationFramework
  Add-Type -AssemblyName PresentationCore
  Add-Type -AssemblyName WindowsBase

  $win = [System.Windows.Window]::new()
  $win.Title = 'WpmHud'
  $win.WindowStyle = [System.Windows.WindowStyle]::None
  $win.ResizeMode = [System.Windows.ResizeMode]::NoResize
  $win.ShowActivated = $false        # WPF half of NOACTIVATE: Show() must not steal the foreground
  $win.ShowInTaskbar = $false
  $win.Topmost = $true
  $win.Width = 470.0
  $win.Height = 104.0
  $win.Left = -3000.0
  $win.Top = -3000.0
  $win.WindowStartupLocation = [System.Windows.WindowStartupLocation]::Manual
  # The surface colour is a PHASE SIGNAL, not decoration (see the pump). It starts on the arming tint so a
  # window that somehow never gets a pump tick is still telling the truth about what it is waiting for.
  # 0.26.0-rc.0 moves the translucency from the WINDOW onto the SURFACE COLOUR. Window-level Opacity blends
  # every pixel the window draws -- glyphs included -- so the text takes on whatever happens to be behind
  # it and reads soft, and what is behind it is not under our control (measured on this machine: glyph core
  # luma 206 against a source colour of 218.7, so ~13 levels of the text are the desktop, not the text).
  # A per-pixel alpha on the background brush fades the body and leaves the text at full strength. That is
  # only legal once the window is a layered one, which is what AllowsTransparency asks for; the tint keeps
  # the same visible colour at alpha 238/255 = 0.933, essentially the 0.94 it replaces.
  $win.AllowsTransparency = $true
  # The human-control phase opens on its own tint: the window is created resident for a person who is
  # already driving, so an arming-coloured first frame would report "an agent is about to take over"
  # about a desktop nobody is taking over.
  if ($StartPhase -eq 'handoff') {
    $win.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(238, 12, 30, 56))
  } else {
    $win.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(238, 58, 44, 12))
  }
  $win.Opacity = 1.0

  # THREE COLUMNS: a 5px accent bar, the text, the button. The bar is the second channel for the phase
  # colour, because a tinted background alone is easy to miss when the window is 470x104 at the screen edge
  # and the owner is looking at the target window rather than at the HUD.
  $grid = [System.Windows.Controls.Grid]::new()
  $grid.Margin = [System.Windows.Thickness]::new(0.0, 0.0, 14.0, 0.0)
  $colBar = [System.Windows.Controls.ColumnDefinition]::new()
  $colBar.Width = [System.Windows.GridLength]::new(5.0)
  $colA = [System.Windows.Controls.ColumnDefinition]::new()
  $colA.Width = [System.Windows.GridLength]::new(1.0, [System.Windows.GridUnitType]::Star)
  $colB = [System.Windows.Controls.ColumnDefinition]::new()
  $colB.Width = [System.Windows.GridLength]::Auto
  [void]$grid.ColumnDefinitions.Add($colBar)
  [void]$grid.ColumnDefinitions.Add($colA)
  [void]$grid.ColumnDefinitions.Add($colB)
  # TWO ROWS IN THE TEXT COLUMN (0.28.0-rc.1): the message and the keycap are separate visuals, and
  # putting both in one cell without rows made them OVERLAP -- the cap drew on top of the second line of
  # the message instead of under it. Row 0 is the message, row 1 is the cap; the accent bar and the
  # button span both rows so the bar still runs the full height and the button stays vertically centred
  # against the whole block rather than against whichever row it happened to land in.
  $rowMsg = [System.Windows.Controls.RowDefinition]::new()
  $rowMsg.Height = [System.Windows.GridLength]::new(1.0, [System.Windows.GridUnitType]::Star)
  $rowCap = [System.Windows.Controls.RowDefinition]::new()
  $rowCap.Height = [System.Windows.GridLength]::Auto
  [void]$grid.RowDefinitions.Add($rowMsg)
  [void]$grid.RowDefinitions.Add($rowCap)

  $bar = [System.Windows.Controls.Border]::new()
  $bar.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromRgb(240, 173, 24))
  [System.Windows.Controls.Grid]::SetColumn($bar, 0)
  [System.Windows.Controls.Grid]::SetRowSpan($bar, 2)
  [void]$grid.Children.Add($bar)

  $tb = [System.Windows.Controls.TextBlock]::new()
  $tb.TextWrapping = [System.Windows.TextWrapping]::Wrap
  $tb.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
  $tb.Foreground = [System.Windows.Media.Brushes]::White
  $tb.FontSize = 13.0
  $tb.Text = 'WPM'
  $tb.Margin = [System.Windows.Thickness]::new(14.0, 10.0, 10.0, 4.0)
  [System.Windows.Controls.Grid]::SetColumn($tb, 1)
  [System.Windows.Controls.Grid]::SetRow($tb, 0)
  [void]$grid.Children.Add($tb)

  # THE ABORT CHORD AS A KEYCAP, not as a sentence fragment (0.28.0). "中断键 Ctrl+Alt+X 可取消" asks the
  # owner to parse a line while an agent is holding their pointer; a keycap block is read as a key. The
  # cap is its own visual so its WIDTH can come from the real text rather than a guessed constant --
  # Get-WpmKeycapWidth below measures the string with the same typeface the cap renders in, which is the
  # only way "the cap fits its label" survives a chord like Ctrl+Alt+Shift+X.
  #
  # It lives in its OWN row under the message, and the row is what gets hidden when no chord registered:
  # a cap showing nothing, or worse a cap around a key that does not work, is the fake-key failure the
  # degraded arm exists to prevent ("中断键不可用，请点按钮" stays as TEXT in that case).
  $keycapRow = [System.Windows.Controls.StackPanel]::new()
  $keycapRow.Orientation = [System.Windows.Controls.Orientation]::Horizontal
  $keycapRow.Margin = [System.Windows.Thickness]::new(14.0, 0.0, 10.0, 10.0)
  $keycapRow.Visibility = [System.Windows.Visibility]::Collapsed
  [System.Windows.Controls.Grid]::SetColumn($keycapRow, 1)
  [System.Windows.Controls.Grid]::SetRow($keycapRow, 1)
  [void]$grid.Children.Add($keycapRow)

  $keycap = [System.Windows.Controls.Border]::new()
  # 20-28px tall, 5px radius, white at alpha 34 over the phase tint with an alpha-64 edge: a cap that
  # reads as a raised key on amber, red and green alike, without competing with the 5px accent bar for
  # attention (the bar stays the most saturated element on the window).
  $keycap.Height = 24.0
  $keycap.CornerRadius = [System.Windows.CornerRadius]::new(5.0)
  $keycap.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(34, 255, 255, 255))
  $keycap.BorderBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(64, 255, 255, 255))
  $keycap.BorderThickness = [System.Windows.Thickness]::new(1.0)
  $keycap.Padding = [System.Windows.Thickness]::new(7.0, 0.0, 7.0, 0.0)
  $keycap.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
  [void]$keycapRow.Children.Add($keycap)

  $keycapText = [System.Windows.Controls.TextBlock]::new()
  $keycapText.FontFamily = [System.Windows.Media.FontFamily]::new('Segoe UI')
  $keycapText.FontSize = 8.5
  $keycapText.FontWeight = [System.Windows.FontWeights]::Bold
  $keycapText.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
  $keycapText.Foreground = [System.Windows.Media.Brushes]::White
  $keycap.Child = $keycapText

  # The explanatory half stays a plain sentence next to the cap: the cap names the key, this says what
  # pressing it does. Two channels again -- one for the eye, one for the reader.
  $keycapHint = [System.Windows.Controls.TextBlock]::new()
  $keycapHint.FontSize = 11.0
  $keycapHint.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
  $keycapHint.Margin = [System.Windows.Thickness]::new(8.0, 0.0, 0.0, 0.0)
  $keycapHint.Foreground = [System.Windows.Media.Brushes]::White
  [void]$keycapRow.Children.Add($keycapHint)

  $btn = [System.Windows.Controls.Button]::new()
  $btn.Content = 'WPM'
  $btn.Width = 92.0
  $btn.Height = 40.0
  $btn.FontSize = 13.0
  $btn.Focusable = $false
  $btn.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
  $btn.Margin = [System.Windows.Thickness]::new(0.0, 0.0, 0.0, 0.0)
  [System.Windows.Controls.Grid]::SetColumn($btn, 2)
  [System.Windows.Controls.Grid]::SetRowSpan($btn, 2)
  [void]$grid.Children.Add($btn)

  $win.Content = $grid
  $win.Show()
  $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($win)).Handle
  [WpmCtl]::HudHwnd = [int64]$hwnd

  # Topmost + no-activate, explicitly (the measured promise is the ex-style read-back, not the look).
  $bits = [WpmWin]::WS_EX_TOPMOST -bor [WpmWin]::WS_EX_NOACTIVATE
  [void][WpmWin]::AddExStyles($hwnd, $bits)

  # CAPTURE EXCLUSION, the same three steps as the marker: apply, read the WINDOW back, store the
  # READBACK. The HUD is the layer that says what is happening ("clicking your mouse", the abort
  # chord, the elapsed seconds) -- having it appear inside the model's own screenshot is how a
  # model ends up reasoning about its own UI instead of the app it was asked to drive.
  # CaptureAffinitySupported is the STATIC method, not the file-scope function: this code runs on the
  # HUD's own runspace, where win.ps1's file scope does not exist (the marker's first attempt at the
  # function form threw and took the whole overlay down).
  if ([WpmWin]::CaptureAffinitySupported()) {
    [WpmCtl]::HudAffinity = [int][WpmWin]::ApplyDisplayAffinity([IntPtr]$hwnd, [WpmWin]::WDA_EXCLUDEFROMCAPTURE)
  }

  # Physical placement bottom-right. WPF's Left/Top are device independent and did not agree with this
  # desktop at 150% (overlay.ps1 recorded marker at (303,263) for a target of (470,410)), so placement
  # is SetWindowPos in physical pixels after reading the real rect once.
  $rc0 = New-Object 'WpmWin+RECT'
  [void][WpmWin]::GetWindowRect([IntPtr]$hwnd, [ref]$rc0)
  $pw = [int]($rc0.Right - $rc0.Left); $ph = [int]($rc0.Bottom - $rc0.Top)
  if ($pw -le 0) { $pw = 470 }
  if ($ph -le 0) { $ph = 104 }
  $screenW = [WpmHud]::GetSystemMetrics([WpmHud]::SM_CXSCREEN)
  $screenH = [WpmHud]::GetSystemMetrics([WpmHud]::SM_CYSCREEN)
  [void][WpmWin]::MoveNoActivate([IntPtr]$hwnd, ($screenW - $pw - 24), ($screenH - $ph - 64), $pw, $ph)

  # Click-through outside the button. Measured in scripts/probe-hittest-children.ps1.
  $bp = $btn.PointToScreen([System.Windows.Point]::new(0.0, 0.0))
  $bw = [int]$btn.ActualWidth; $bh = [int]$btn.ActualHeight
  if ($bw -le 0) { $bw = 92 }
  if ($bh -le 0) { $bh = 40 }
  $hitOk = [WpmHud]::InstallHitZone([IntPtr]$hwnd, [int]$bp.X, [int]$bp.Y, [int]($bp.X + $bw), [int]($bp.Y + $bh))

  $hkOk = $false
  $hkLabel = ''
  foreach ($c in $Chords) {
    if ([WpmWin]::RegisterHotKey($hwnd, $HotkeyId, [uint32]$c.mods, [uint32]$c.vk)) {
      $hkOk = $true; $hkLabel = [string]$c.label; break
    }
  }
  [WpmCtl]::AbortChordOk = [bool]$hkOk
  [WpmCtl]::AbortChordLabel = $hkLabel

  $src = [System.Windows.Interop.HwndSource]::FromHwnd($hwnd)
  if ($src) {
    $hkId = $HotkeyId
    $hook = [System.Windows.Interop.HwndSourceHook] {
      param($h, $m, $wp, $lp, [ref]$handled)
      if ($m -eq [WpmWin]::WM_HOTKEY -and [int]$wp -eq $hkId) {
        # THE SAME CHORD MEANS THE OPPOSITE THING IN THE HUMAN-CONTROL PHASE (task_39). While the person
        # holds the desktop there is no action of ours to abort; pressing the chord there gives the
        # desktop BACK. Routing on the phase rather than bolting a second hotkey on keeps one key on the
        # cap -- and the key a person has already learned is the key that works.
        if ([string][WpmCtl]::HudPhase -eq 'handoff') { [WpmCtl]::HudReleaseReq = [WpmCtl]::HudReleaseReq + 1 }
        else { [WpmCtl]::TakeoverAbort = $true }
        $handled.Value = $true
        return [IntPtr]::Zero
      }
      $handled.Value = $false
      return [IntPtr]::Zero
    }
    [void]$src.AddHook($hook)
  }

  # Same routing as the chord: in the human-control phase the button gives the desktop back. Both
  # entry points read the phase at CLICK time, not at build time, because the window is reused and its
  # phase changes without the button being rebuilt.
  $btn.Add_Click({
    if ([string][WpmCtl]::HudPhase -eq 'handoff') { [WpmCtl]::HudReleaseReq = [WpmCtl]::HudReleaseReq + 1 }
    else { [WpmCtl]::TakeoverAbort = $true }
  })

  # THE PUMP. 50ms, reads fields, writes pixels. Nothing is marshalled from another thread.
  $lastPhase = ''
  $pump = [System.Windows.Threading.DispatcherTimer]::new()
  $pump.Interval = [TimeSpan]::FromMilliseconds(50)
  $pump.Add_Tick({
    $phase = [string][WpmCtl]::HudPhase
    $act = [string][WpmCtl]::HudAction
    $elapsed = [int][WpmCtl]::HudElapsedMs
    $max = [int][WpmCtl]::HudMaxMs
    $injected = [int][WpmCtl]::InjectedChars
    $chord = [string][WpmCtl]::AbortChordLabel
    $secs = [Math]::Round($elapsed / 1000.0, 1)
    $maxSecs = [Math]::Round($max / 1000.0, 1)
    # THE THREE PHASES MUST BE TELLABLE APART FROM ACROSS THE ROOM, not just by reading the words.
    # The owner's attention is on the target window while an agent borrows their pointer, so the phase is
    # encoded TWICE: the whole surface tint, and a 5px accent bar (a tint alone is easy to miss at the
    # screen edge). Colours are chosen for meaning rather than prettiness -- amber = not yet, red = now,
    # green = over -- and the accent stays the most saturated element so it reads at a glance.
    if ($phase -eq 'arming') {
      # AMBER: about to borrow. Nothing has moved yet; this is the cancellable window.
      $win.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(238, 58, 44, 12))
      $bar.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromRgb(240, 173, 24))
      $tb.Foreground = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromRgb(255, 216, 138))
      $tb.Text = ((W 'armingLine') -f $act)
      # The cap is shown only when a chord ACTUALLY registered. When none did, the row stays collapsed
      # and the sentence says so -- a cap around a key nobody can press is the fake-key failure this
      # whole surface exists to avoid.
      if ($chord) {
        $keycapText.Text = $chord
        # WIDTH MEASURED FROM THE REAL STRING, never a constant. A hardcoded width fits Ctrl+Alt+X and
        # clips Ctrl+Alt+Shift+X, and a clipped key label is worse than no cap: it names a key that
        # cannot be pressed. FormattedText measures with the same typeface and size the cap renders in,
        # then the horizontal padding (7+7) and the 1px border on each side are added.
        $ft = [System.Windows.Media.FormattedText]::new($chord,
          [System.Globalization.CultureInfo]::InvariantCulture,
          [System.Windows.FlowDirection]::LeftToRight,
          [System.Windows.Media.Typeface]::new('Segoe UI'),
          8.5, [System.Windows.Media.Brushes]::White, 1.0)
        $keycap.Width = [Math]::Ceiling($ft.WidthIncludingTrailingWhitespace) + 16.0
        [WpmCtl]::HudKeycapWidth = [double]$keycap.Width
        [WpmCtl]::HudKeycapText = [string]$chord
        $keycapHint.Text = (W 'chordCancel')
        $keycapHint.Foreground = $tb.Foreground
        $keycapRow.Visibility = [System.Windows.Visibility]::Visible
      } else {
        $keycapRow.Visibility = [System.Windows.Visibility]::Collapsed
        [WpmCtl]::HudKeycapWidth = -1.0
        [WpmCtl]::HudKeycapText = ''
        $tb.Text = $tb.Text + [char]0x000A + (W 'chordMissing')
      }
      $btn.Content = (W 'btnCancel')
      $btn.IsEnabled = $true
    } elseif ($phase -eq 'active') {
      # RED: the pointer/focus are actually held. The one state that costs the owner something right now.
      $win.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(238, 58, 18, 18))
      $bar.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromRgb(232, 64, 64))
      $tb.Foreground = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromRgb(255, 190, 190))
      $tb.Text = ((W 'activeLine') -f $act, $secs.ToString(), $maxSecs.ToString()) + [char]0x000A + ((W 'injected') -f $injected.ToString())
      # The cap stays visible while the takeover runs: this is the moment it matters most.
      if ($chord) {
        $keycapText.Text = $chord
        $ft = [System.Windows.Media.FormattedText]::new($chord,
          [System.Globalization.CultureInfo]::InvariantCulture,
          [System.Windows.FlowDirection]::LeftToRight,
          [System.Windows.Media.Typeface]::new('Segoe UI'),
          8.5, [System.Windows.Media.Brushes]::White, 1.0)
        $keycap.Width = [Math]::Ceiling($ft.WidthIncludingTrailingWhitespace) + 16.0
        [WpmCtl]::HudKeycapWidth = [double]$keycap.Width
        [WpmCtl]::HudKeycapText = [string]$chord
        $keycapHint.Text = (W 'chordActive')
        $keycapHint.Foreground = $tb.Foreground
        $keycapRow.Visibility = [System.Windows.Visibility]::Visible
      } else {
        $keycapRow.Visibility = [System.Windows.Visibility]::Collapsed
        [WpmCtl]::HudKeycapWidth = -1.0
        [WpmCtl]::HudKeycapText = ''
      }
      $btn.Content = (W 'btnStop')
      $btn.IsEnabled = $true
    } elseif ($phase -eq 'handoff') {
      # BLUE: the PERSON holds the desktop and the agent is standing off (task_39). This is the one phase
      # in which the surface is not asking the owner for permission -- it is telling them the machine is
      # theirs, and naming the way to give it back. So it must read as "yours", not as a warning: a fourth
      # hue is the only honest fourth signal, because amber/red/green already mean not-yet/now/over.
      # The window is RESIDENT here: it is not torn down between calls, because the lease outlives them.
      $win.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(238, 12, 30, 56))
      $bar.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromRgb(58, 140, 240))
      $tb.Foreground = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromRgb(186, 216, 255))
      $tb.Text = ((W 'handoffLine') -f $act)
      # The cap says "this key gives the desktop back", not "this key cancels": in this phase there is no
      # action of ours to cancel, and a cap labelled with the abort meaning would invite the person to
      # press it expecting a stopped agent.
      if ($chord) {
        $keycapText.Text = $chord
        $ft = [System.Windows.Media.FormattedText]::new($chord,
          [System.Globalization.CultureInfo]::InvariantCulture,
          [System.Windows.FlowDirection]::LeftToRight,
          [System.Windows.Media.Typeface]::new('Segoe UI'),
          8.5, [System.Windows.Media.Brushes]::White, 1.0)
        $keycap.Width = [Math]::Ceiling($ft.WidthIncludingTrailingWhitespace) + 16.0
        [WpmCtl]::HudKeycapWidth = [double]$keycap.Width
        [WpmCtl]::HudKeycapText = [string]$chord
        $keycapHint.Text = (W 'chordRelease')
        $keycapHint.Foreground = $tb.Foreground
        $keycapRow.Visibility = [System.Windows.Visibility]::Visible
      } else {
        # Same degraded rule as the other phases: no registered chord means the sentence says "use the
        # button" rather than showing a cap around a key nobody can press.
        $keycapRow.Visibility = [System.Windows.Visibility]::Collapsed
        [WpmCtl]::HudKeycapWidth = -1.0
        [WpmCtl]::HudKeycapText = ''
        $tb.Text = $tb.Text + [char]0x000A + (W 'chordMissing')
      }
      $btn.Content = (W 'btnRelease')
      $btn.IsEnabled = $true
    } elseif ($phase -eq 'settle') {
      # VIOLET: the borrow is ending -- what was held is being handed back, and the surface says so
      # between 'active' (red, held) and 'done' (green, returned) instead of jumping. The chord is
      # deliberately NOT shown: there is nothing left to interrupt and nothing to release, and a cap
      # here would invite a press that cannot do anything.
      $win.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(238, 34, 22, 54))
      $bar.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromRgb(168, 124, 236))
      $tb.Foreground = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromRgb(220, 206, 255))
      $tb.Text = (W 'settleLine')
      $keycapRow.Visibility = [System.Windows.Visibility]::Collapsed
      [WpmCtl]::HudKeycapWidth = -1.0
      [WpmCtl]::HudKeycapText = ''
      $btn.Content = (W 'btnDone')
      $btn.IsEnabled = $false
    } else {
      # GREEN: returned. A completed state that says "nothing is being held" without needing to be read.
      $win.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(238, 14, 46, 30))
      $bar.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromRgb(52, 199, 123))
      $tb.Foreground = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromRgb(178, 240, 205))
      $tb.Text = (W 'returned')
      # The cap is gone once returned: there is nothing left to interrupt, and leaving a key on screen
      # after the takeover ended is an invitation to press something that does nothing.
      $keycapRow.Visibility = [System.Windows.Visibility]::Collapsed
      [WpmCtl]::HudKeycapWidth = -1.0
      [WpmCtl]::HudKeycapText = ''
      $btn.Content = (W 'btnDone')
      $btn.IsEnabled = $false
    }
    # A REUSED WINDOW MUST NOT KEEP THE PREVIOUS STEP'S VERDICT. 0.30.0-rc.1 stops tearing the HUD down
    # at the end of every call, so the same window carries 'done' (green, faded, button disabled) into the
    # NEXT step of the turn. Two things have to be undone the moment the phase goes back to 'arming', and
    # both are appearance-only: the fade schedule (otherwise the second step starts at whatever opacity
    # the first one finished at -- measured: a full ramp left the window at 0.0, i.e. invisible) and the
    # published opacity (so an arm reading HudOpacity is reading this step, not the last one).
    if ($phase -eq 'arming' -and $lastPhase -ne 'arming') {
      [WpmCtl]::HudFadeAtMs = -1
      [WpmCtl]::HudFadeDurMs = 0
      $win.Opacity = 1.0
      [WpmCtl]::HudOpacity = 1.0
    }
    $lastPhase = $phase
    # FADE-OUT. Driven off HudElapsedMs, the clock the pump already reads, so a caller can ask for the
    # opacity at any point of the ramp without sleeping and a test can assert the curve exactly.
    # No fade is scheduled by default: the window holds at 1.0 and only leaves when someone stops it.
    $wantOpacity = [WpmCtl]::FadeOpacity($elapsed, [int][WpmCtl]::HudFadeAtMs, [int][WpmCtl]::HudFadeDurMs)
    if ([Math]::Abs([double]$win.Opacity - [double]$wantOpacity) -gt 0.0005) { $win.Opacity = $wantOpacity }
    # Publish what was applied, not what was asked for: the arm that asserts the fade reached the
    # window must read the pump's own output, or it would pass on a curve nobody ever applied.
    [WpmCtl]::HudOpacity = [double]$win.Opacity
    [WpmCtl]::HudLayered = [bool]$win.AllowsTransparency
    # WHAT THE LAYOUT ACTUALLY MEASURED. ActualWidth/ActualHeight are the ARRANGED size, which a fixed
    # window clips -- so they cannot answer "does this fit", they just report the clip. DesiredSize can:
    # Measure() with an infinite height asks "how tall does this content want to be", and that is the
    # number that overflows a 104px window when a second row is added. The measure pass is then redone
    # against the real constraint so the live layout is untouched by the probe.
    [WpmCtl]::HudContentWidth = [double]$grid.ActualWidth
    [WpmCtl]::HudWindowWidth = [double]$win.ActualWidth
    [WpmCtl]::HudWindowHeight = [double]$win.ActualHeight
    try {
      $grid.Measure([System.Windows.Size]::new([double]$win.ActualWidth, [double]::PositiveInfinity))
      [WpmCtl]::HudContentHeight = [double]$grid.DesiredSize.Height
      [WpmCtl]::HudContentWidth = [double]$grid.DesiredSize.Width
      # Restore the real layout pass, or the next tick would draw from the unbounded measurement.
      $grid.Measure([System.Windows.Size]::new([double]$win.ActualWidth, [double]$win.ActualHeight))
    } catch {
      [WpmCtl]::HudContentHeight = -1.0
    }
    # PIXEL SELF-READ, on request. This runs here rather than on the test thread for two reasons that
    # are the same reason the whole HUD lives on this runspace: RenderTargetBitmap must rasterise on the
    # thread that owns the visual, and the only oracle left after capture exclusion is that rasterisation
    # (measured 2026-12-06: under WDA_EXCLUDEFROMCAPTURE both the screen BitBlt and PrintWindow(...,2)
    # return nothing, so test/hud-test.ps1 C18 would otherwise be reading black). The request crosses as
    # a counter and the answer as two packed pixels -- no scriptblock is marshalled, same rule as above.
    # NOTE what this does NOT prove: it renders the visual, so it cannot say the window is on screen.
    # "The human can see it" is a separate arm that clears affinity and reads the screen.
    if ([WpmCtl]::HudPixelReq -ne [WpmCtl]::HudPixelDone) {
      try {
        # Render the WINDOW, not $win.Content. Measured the difference: the phase tint lives on
        # $win.Background, and the content grid is unpainted wherever it does not draw, so rasterising
        # the content returned alpha 0 at the tint sample point and the second channel looked dead while
        # the accent bar (which IS in the content) read perfectly. Rendering the window covers both.
        # The cost is that the window-level Opacity now comes back in the alpha channel -- which is the
        # truth of what the owner sees, and why the test asserts "substantially opaque" rather than 255.
        $cw = [int] [Math]::Ceiling([double] $win.ActualWidth)
        $ch = [int] [Math]::Ceiling([double] $win.ActualHeight)
        [WpmCtl]::HudPixelBar = [WpmPixel]::RenderArgb($win, $cw, $ch, 2, [int] ($ch / 2))
        [WpmCtl]::HudPixelBg = [WpmPixel]::RenderArgb($win, $cw, $ch, [int] ($cw / 2), [int] ($ch / 2) - 20)
        [WpmCtl]::PixelError = ''
      } catch {
        [WpmCtl]::HudPixelBar = -1
        [WpmCtl]::HudPixelBg = -1
        [WpmCtl]::PixelError = $_.Exception.Message
      }
      [WpmCtl]::HudPixelDone = [WpmCtl]::HudPixelReq
    }
    # FULL-FRAME EVIDENCE SHOT. scripts/capture-hud.ps1 asks for a PNG of the HUD; the file is written
    # HERE rather than by the caller because the render has to happen on the thread that owns the visual
    # -- the same reason the pixel read above does. PrintWindow is gone from this path too: it is the
    # exact call that capture exclusion kills, and an evidence script that quietly produces a black
    # rectangle is worse than one that errors, which is why the bright-pixel count comes back through
    # WpmCtl and the script refuses to claim success on a zero.
    if ([WpmCtl]::HudShotReq -ne [WpmCtl]::HudShotDone) {
      try {
        $sw = [int] [Math]::Ceiling([double] $win.ActualWidth)
        $sh = [int] [Math]::Ceiling([double] $win.ActualHeight)
        [WpmCtl]::HudShotBright = [WpmPixel]::RenderToPng($win, $sw, $sh, [string] [WpmCtl]::HudShotPath)
        if ([WpmCtl]::HudShotBright -lt 0) { [WpmCtl]::PixelError = 'the HUD render produced no pixels' }
      } catch {
        [WpmCtl]::HudShotBright = -1
        [WpmCtl]::PixelError = $_.Exception.Message
      }
      [WpmCtl]::HudShotDone = [WpmCtl]::HudShotReq
    }
  })
  $pump.Start()

  [WpmCtl]::HudDispatcher = [System.Windows.Threading.Dispatcher]::CurrentDispatcher
  [WpmCtl]::Window = $win
  [WpmCtl]::Timer = $pump
  [WpmCtl]::HudOn = $true
  [WpmCtl]::Reason = if ($hitOk) { '' } else { 'WNDPROC subclass failed; the HUD is hit-testable everywhere (degraded)' }

  [System.Windows.Threading.Dispatcher]::Run()
} catch {
  [WpmCtl]::Reason = $_.Exception.Message
} finally {
  [WpmCtl]::HudOn = $false
  [WpmCtl]::HudPhase = ''
  [WpmCtl]::HudHwnd = [int64]0
  [WpmCtl]::AbortChordOk = $false
  [WpmCtl]::AbortChordLabel = ''
  [WpmCtl]::Window = $null
  [WpmCtl]::Timer = $null
  [WpmCtl]::HudDispatcher = $null
}
'@

function Start-WpmHud {
  param([string]$Action = 'action', [int]$MaxMs = 10000, [int]$ArmMs = 800, [int]$WaitMs = 3000, [string]$Lang = '',
    [string]$TurnKey = '', [int]$TurnStep = 0, [ValidateSet('arming', 'handoff')][string]$Phase = 'arming')
  if ($script:WpmHudRunspace -and $script:WpmHudRunspace.RunspaceStateInfo.State -eq 'Opened') {
    # 0.30.0-rc.1: THE SAME TURN REUSES THE WINDOW. Before this, "already running" was answered with
    # started=false, which every caller reads as "the HUD did not come up" -- true when the previous call
    # forgot to stop it, and wrong now that a turn deliberately keeps it. The two cases are told apart by
    # the TURN KEY, not by timing: same key means the same task is still running, so the surface is reset
    # to arming (its own phase, its own elapsed clock, no inherited fade) and reported ready. A different
    # key -- or no key at all, which is the pre-0.30 caller and the MCP projection -- means the old
    # window belongs to a task that is over: it is stopped first, and a new one is built below. Doing it
    # the other way round would leave a done-phase window on screen for the first action of a new task,
    # which is the one failure this design has.
    $sameTurn = $TurnKey -and ([string][WpmCtl]::HudTurnKey -eq $TurnKey) -and [bool][WpmCtl]::HudOn
    if ($sameTurn) {
      [WpmCtl]::HudTurnKey = $TurnKey
      [WpmCtl]::HudTurnStep = $TurnStep
      [WpmCtl]::HudReuses = [int][WpmCtl]::HudReuses + 1
      [WpmCtl]::HudFadeAtMs = -1
      [WpmCtl]::HudFadeDurMs = 0
      [WpmCtl]::HudElapsedMs = 0
      [WpmCtl]::InjectedChars = 0
      [void](Set-WpmHudPhase -Phase 'arming' -Action $Action -MaxMs $MaxMs -ElapsedMs 0)
      return @{ started = $true; ready = $true; reused = $true; reason = 'same turn: the window was reused' }
    }
    [void](Stop-WpmHud)
  }
  # A NEW WINDOW STARTS WITH A CLEAN COUNT. The reuse counter belongs to one window's life; carrying it
  # across a teardown would make "this turn reused the window twice" unreadable from the outside.
  [WpmCtl]::HudReuses = 0
  [WpmCtl]::HudTurnKey = $TurnKey
  [WpmCtl]::HudTurnStep = $TurnStep
  [WpmCtl]::Reason = ''
  [WpmCtl]::HudPhase = $Phase
  [WpmCtl]::HudAction = $Action
  [WpmCtl]::HudMaxMs = $MaxMs
  [WpmCtl]::HudElapsedMs = 0
  [WpmCtl]::InjectedChars = 0
  # THE LANGUAGE IS RESOLVED HERE, ONCE, OUTSIDE THE RUNSPACE. strings.ps1 is dot-sourced by this file,
  # so `Get-WpmHudWord` and the tables are reachable from THIS scope; the pump's runspace is a separate
  # session state where neither exists. So the resolved tag and the ONE matching table are copied into
  # WpmCtl and travel as arguments -- the pump then does a dictionary lookup and nothing else, which
  # also means the window cannot change language mid-life (a HUD that switched scripts halfway through
  # would be a new bug, not a feature).
  $resolvedLang = Resolve-WpmHudLang -Lang $Lang
  $words = @{}
  $table = $script:WpmHudStrings[$resolvedLang]
  if ($table) { foreach ($k in $script:WpmHudKeys) { $words[$k] = [string]$table[$k] } }
  [WpmCtl]::HudLang = [string]$resolvedLang
  [WpmCtl]::HudWords = $words
  $iss = [System.Management.Automation.Runspaces.InitialSessionState]::CreateDefault2()
  $rs = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace($iss)
  $rs.ApartmentState = [System.Threading.ApartmentState]::STA
  $rs.ThreadOptions = [System.Management.Automation.Runspaces.PSThreadOptions]::Default
  $rs.Open()
  if ($rs.RunspaceStateInfo.State -ne 'Opened') {
    return @{ started = $false; ready = $false; reused = $false; reason = "runspace failed to open: $($rs.RunspaceStateInfo)" }
  }
  $ps = [PowerShell]::Create()
  $ps.Runspace = $rs
  [void]$ps.AddScript($script:WpmHudBody).AddArgument($Action).AddArgument($MaxMs).AddArgument($ArmMs).AddArgument($script:WpmHudHotkeyId).AddArgument($script:WpmAbortChords).AddArgument($resolvedLang).AddArgument($words).AddArgument($Phase)
  $script:WpmHudHandle = $ps.BeginInvoke()
  $script:WpmHudRunspace = $rs
  $script:WpmHudPowerShell = $ps
  $st = Get-WpmHudState -WaitMs $WaitMs
  # `reused` is always present, false for a fresh window: the arms read it under StrictMode, and a key
  # that is missing on one branch and present on another is a difference the caller has to special-case.
  return @{ started = [bool]$st.running; ready = [bool]$st.running; reused = $false; reason = [string]$st.reason; state = $st }
}

function Get-WpmHudState {
  # Wait for HudOn -- the same flag the readiness verdict uses. A budget that expired mid-init is
  # 'starting', not 'dead': the caller can tell a slow start from a body that threw (overlay.ps1:250-262).
  param([int]$WaitMs = 2500)
  $deadline = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + $WaitMs
  while ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -lt $deadline -and -not [WpmCtl]::HudOn) {
    Start-Sleep -Milliseconds 50
  }
  $hwnd = [WpmCtl]::HudHwnd
  $ex = 0
  if ($hwnd -ne 0) { $ex = [WpmWin]::GetWindowLong([IntPtr]$hwnd, [WpmWin]::GWL_EXSTYLE) }
  return @{
    running = [bool][WpmCtl]::HudOn
    starting = (-not [WpmCtl]::HudOn) -and ($script:WpmHudHandle -ne $null) -and (-not $script:WpmHudHandle.AsyncWaitHandle.WaitOne(0))
    hwnd = [string]$hwnd
    phase = [string][WpmCtl]::HudPhase
    abortChordRegistered = [bool][WpmCtl]::AbortChordOk
    abortChordLabel = [string][WpmCtl]::AbortChordLabel
    injectedChars = [int][WpmCtl]::InjectedChars
    abortRequested = [bool][WpmCtl]::TakeoverAbort
    reason = [string][WpmCtl]::Reason
    exStyle = '0x{0:X8}' -f $ex
    topmost = [bool]($ex -band [WpmWin]::WS_EX_TOPMOST)
    noActivate = [bool]($ex -band [WpmWin]::WS_EX_NOACTIVATE)
    transparent = [bool]($ex -band [WpmWin]::WS_EX_TRANSPARENT)
    foregroundNow = [WpmWin]::Fg()
  }
}

function Test-WpmHudReady {
  return [bool]([WpmCtl]::HudOn -and [WpmCtl]::HudHwnd -ne 0)
}

function Set-WpmHudPhase {
  # A REQUEST, not an action: three field writes, applied by the HUD's own pump. Called on every phase
  # change and every 50ms while active (for the elapsed clock).
  param([ValidateSet('arming', 'active', 'settle', 'handoff', 'done')][string]$Phase, [string]$Action = '', [int]$MaxMs = -1, [int]$ElapsedMs = -1)
  [WpmCtl]::HudPhase = $Phase
  if ($Action) { [WpmCtl]::HudAction = $Action }
  if ($MaxMs -ge 0) { [WpmCtl]::HudMaxMs = $MaxMs }
  if ($ElapsedMs -ge 0) { [WpmCtl]::HudElapsedMs = $ElapsedMs }
  return @{ phase = $Phase; hudOn = [bool][WpmCtl]::HudOn }
}

function Get-WpmHudFadeOpacity {
  <#
    Read the fade curve. Thin wrapper over [WpmCtl]::FadeOpacity, which is the same code the pump runs --
    the wrapper exists so a caller can ask "what opacity will the HUD have at elapsed 3400" without
    touching a live window, not as a second implementation that is free to drift.
  #>
  param([int]$ElapsedMs, [int]$FadeAtMs, [int]$FadeDurMs)
  return [WpmCtl]::FadeOpacity($ElapsedMs, $FadeAtMs, $FadeDurMs)
}

function Set-WpmHudFade {
  <#
    Schedule a fade-out on the running HUD: opacity ramps 1.0 -> 0.0 starting at -AtMs of HudElapsedMs and
    lasting -DurationMs. -AtMs -1 cancels and holds at full opacity. This only changes the appearance; it
    never closes the window and never releases anything -- who tears the HUD down stays the host's call.
  #>
  param([Parameter(Mandatory = $true)][int]$AtMs, [Parameter(Mandatory = $true)][int]$DurationMs)
  [WpmCtl]::HudFadeAtMs = $AtMs
  [WpmCtl]::HudFadeDurMs = $DurationMs
  return @{ ok = $true; atMs = $AtMs; durationMs = $DurationMs }
}

function Stop-WpmHud {
  param([int]$WaitMs = 2500)
  $hwnd = [WpmCtl]::HudHwnd
  $posted = $false
  if ($hwnd -ne 0) {
    try { $posted = [bool][WpmWin]::PostMessageW([IntPtr]$hwnd, [uint32][WpmWin]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero) } catch { $posted = $false }
  }
  $completed = $false
  if ($script:WpmHudHandle) {
    $spin = 0
    while (-not $script:WpmHudHandle.IsCompleted -and $spin -lt 6) { Start-Sleep -Milliseconds 50; $spin++ }
    $completed = [bool]$script:WpmHudHandle.IsCompleted
  }
  # THE DISPATCHER IS ONLY OURS WHEN WE STARTED SOMETHING (0.31.0-rc.5). [WpmCtl]::Dispatcher is ONE field
  # shared by every layer, so an unguarded stop reaches into whichever layer happens to be running and
  # shuts its loop down -- measured: a bare Stop-WpmProgress while the rail was up killed the rail thread
  # and took the process with it, with no error line. The handle is the guard: no handle of OUR OWN means
  # there is nothing of ours to end.
  if (-not $completed -and $script:WpmHudHandle) {
    $d = [WpmCtl]::HudDispatcher
    if ($d) { try { [void]$d.InvokeShutdown() } catch { } }
    $spin = 0
    while ($script:WpmHudHandle -and -not $script:WpmHudHandle.IsCompleted -and $spin -lt 20) { Start-Sleep -Milliseconds 25; $spin++ }
    $completed = [bool]($script:WpmHudHandle -and $script:WpmHudHandle.IsCompleted)
  }
  if ($script:WpmHudHandle) { try { $script:WpmHudPowerShell.EndInvoke($script:WpmHudHandle) | Out-Null } catch { } }
  if ($script:WpmHudPowerShell) { try { $script:WpmHudPowerShell.Dispose() } catch { }; $script:WpmHudPowerShell = $null }
  if ($script:WpmHudRunspace) { try { $script:WpmHudRunspace.Dispose() } catch { }; $script:WpmHudRunspace = $null }
  $script:WpmHudHandle = $null
  $st = Get-WpmHudState -WaitMs 150
  if (-not $completed) {
    [WpmCtl]::HudOn = $false
    [WpmCtl]::HudPhase = ''
    [WpmCtl]::HudHwnd = [int64]0
    [WpmCtl]::AbortChordOk = $false
    [WpmCtl]::AbortChordLabel = ''
    [WpmCtl]::Window = $null
    [WpmCtl]::Timer = $null
    [WpmCtl]::HudDispatcher = $null
    $st = Get-WpmHudState -WaitMs 100
    $st.reason = 'hud pipeline did not end within the bound; state cleared by Stop-WpmHud'
  }
  return @{ stopped = $true; completed = $completed; posted = $posted; state = $st }
}

function Start-WpmHudHandoff {
  <#
    THE HUMAN-CONTROL SURFACE (task_39). Starts the SAME HUD with the person-facing phase, and reports
    it as resident: no arming countdown, no fade, no auto-close. The lifecycle belongs to whoever holds
    the lease, not to this window, so this function never decides when it ends.

    The three promises the plan asks for are all inherited rather than re-implemented: the window is
    shown with ShowActivated=false + WS_EX_NOACTIVATE and moved with MoveNoActivate (so GetForegroundWindow
    is unchanged -- measured in hud-test.ps1 C6), the abort chord is registered by the same table, and in
    this phase that chord raises HudReleaseReq instead of TakeoverAbort.
  #>
  param([string]$Action = 'handoff', [int]$MaxMs = 600000, [string]$Lang = '', [int]$WaitMs = 3000)
  # A stale release request from a previous resident run would make the next host release instantly and
  # report success for a press nobody made, so the counter is cleared on entry.
  [WpmCtl]::HudReleaseReq = 0
  return Start-WpmHud -Action $Action -MaxMs $MaxMs -Phase 'handoff' -Lang $Lang -WaitMs $WaitMs
}

function Get-WpmHudReleaseRequest {
  <#
    TAKE, not read: the request is consumed so one press releases one lease. -Peek leaves it in place for
    the pump-side arms that only want to read it back.
  #>
  param([switch]$Peek)
  $n = [int][WpmCtl]::HudReleaseReq
  if ($n -le 0) { return @{ requested = $false; count = 0 } }
  if (-not $Peek) { [WpmCtl]::HudReleaseReq = 0 }
  return @{ requested = $true; count = $n }
}

function Get-WpmHudPhaseVocabulary {
  <#
    The phase names, as data (task_43). Exposed so a test can assert the pump's branches, the state
    machine's closed set and the banner's state words all describe the same five phases instead of
    three files quietly agreeing by hand.
  #>
  return @($script:WpmHudPhases)
}
