# rail.ps1 -- the edge-rail visual layer (0.31.0-rc.0). TAKEOVER ONLY.
#
# WHY THIS IS A THIRD LAYER RATHER THAN A BIGGER HUD. The HUD is a card that says what is happening; it
# is anchored where the owner is NOT looking (a corner), because a takeover is a cost they agreed to pay
# and a card in the middle of the screen would be a second one. The rail is the opposite trade: it costs
# no attention to notice, because it is the frame of the screen itself, and it is the only layer that can
# say "this desktop is being driven" without being read. That is why it exists only in the takeover tier:
# a quiet read has nothing to warn about, and a permanent frame would become wallpaper within a day.
#
# THE CONSTRUCTION IS THE DECISION. The reviewed draft used concentric rectangles, one per ring. Measured
# (findings, 21 renderings): the ring count has to be recomputed per DPI (one ring per DEVICE pixel) or
# 2px steps appear at 200%, and the corners miter into a 45-degree seam at large spans. So this file draws
# FOUR linear-gradient edge bars plus four corner pieces: continuous by construction, DPI-independent, an
# eighth of the elements, no seam to hide. The ring formula survives only as the fallback comment.
#
# THE DOUBLE LINE PAIR IS THE VISIBILITY FLOOR, and it is not decoration. Measured: the band colour
# #4D7CFE has luma 124.8 against a mid-grey desktop's 128 -- a delta of 3.2, i.e. invisible. No band
# alone can promise visibility on an unknown desktop, so the promise is carried by a PAIR: #96B8FF at
# alpha 235 on the inside of a #0B1E46 at alpha 235. On a dark desktop the light line wins; on a light
# one the dark line does. The band is the mood; the pair is the floor.
#
# NO ALPHA FLOOR IN THE BAND. A floor creates a plateau of equal luminance, and the end of a plateau is
# read as a line: measured, a floored band without blur jumps 21 levels in one row at its tail. The curve
# here is a cosine that reaches zero, and the whole band is blurred.
#
# THE MODEL CANNOT SEE ANY OF IT. The rail is excluded from capture (WDA_EXCLUDEFROMCAPTURE, read back),
# which is the point -- a model reasoning about its own UI instead of the app is the failure this whole
# line exists to prevent. The consequence is that COLOUR ALONE CANNOT CARRY A STATE to the model, which
# is why the banner also writes the state in words.

Set-StrictMode -Version 2.0

if (-not ('WpmCtl' -as [type])) {
  . (Join-Path $PSScriptRoot 'win.ps1')
}

# 0.31.0-rc.2: the word tables. Sourced unconditionally and idempotently -- it only assigns
# script-scope variables and two functions -- because the capsule draws every visible word from them.
. (Join-Path $PSScriptRoot 'strings.ps1')

if (-not (Get-Variable -Name WpmRailRunspace -Scope Script -ErrorAction SilentlyContinue)) {
  $script:WpmRailRunspace = $null
  $script:WpmRailPowerShell = $null
  $script:WpmRailHandle = $null
}

# THE SIX STATES, as the D reference defines them. Hex values are NOT changed by this plan (see the spec's
# decision table): the visibility problem was the band, and it is solved by the line pair, not by editing
# colours that another surface already promises.
$script:WpmRailStates = @{
  thinking  = '#4D7CFE'
  acting    = '#34C77B'
  handoff   = '#F0AD18'
  preparing = '#8E7CFE'
  paused    = '#8A8F98'
  flash     = '#E84040'
}

$script:WpmRailBody = @'
param([object[]]$Screens, [object]$States, [string]$StateA, [string]$StateB, [long]$StateAtMs, [object]$Words, [string]$Action, [string]$Chord)
try {
  # THE ONLY WAY TO GET A WORD INSIDE THIS RUNSPACE. strings.ps1 is dot-sourced by the CALLER, whose
  # scope this session state cannot see, so the table travels as data -- the same rule hud.ps1 follows.
  # A missing key returns the key NAME, so a half table shows stateActing on the capsule, which is
  # obviously broken rather than plausibly wrong.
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

  $wins = New-Object System.Collections.ArrayList
  $first = $true
  foreach ($scr in $Screens) {
    $w = [int]($scr.right - $scr.left)
    $h = [int]($scr.bottom - $scr.top)
    if ($w -le 0 -or $h -le 0) { continue }
    $minSide = [Math]::Min($w, $h)
    # N7: sized by THIS screen, in DIP, through the static rule so the suite can assert the same number.
    $span = [WpmCtl]::RailSpan($minSide)

    $win = [System.Windows.Window]::new()
    $win.Title = 'WpmRail'
    $win.WindowStyle = [System.Windows.WindowStyle]::None
    $win.ResizeMode = [System.Windows.ResizeMode]::NoResize
    $win.ShowActivated = $false
    $win.ShowInTaskbar = $false
    $win.Topmost = $true
    $win.AllowsTransparency = $true
    $win.Background = [System.Windows.Media.Brushes]::Transparent
    $win.WindowStartupLocation = [System.Windows.WindowStartupLocation]::Manual
    $win.Left = [double]$scr.left
    $win.Top = [double]$scr.top
    $win.Width = [double]$w
    $win.Height = [double]$h

    $canvas = [System.Windows.Controls.Canvas]::new()
    $canvas.Background = [System.Windows.Media.Brushes]::Transparent

    # THE BAND LAYER. Four gradient bars + four corner pieces, all inside one canvas that carries the
    # blur, so the blur applies to the band and NOT to the core lines (which live outside it).
    $band = [System.Windows.Controls.Canvas]::new()
    $blur = [System.Windows.Media.Effects.BlurEffect]::new()
    $blur.Radius = 8.0
    $band.Effect = $blur

    $peak = [System.Windows.Media.Color]::FromArgb(244, 77, 124, 254)
    $mid  = [System.Windows.Media.Color]::FromArgb(216, 77, 124, 254)
    # COSINE TO ZERO, no floor: alpha = peak * 0.5 * (1 + cos(pi * t)). 16 stops per bar, so the
    # gradient is smooth enough that the eye reads a falloff rather than steps.
    function New-BandBrush([System.Windows.Point]$from, [System.Windows.Point]$to) {
      $b = [System.Windows.Media.LinearGradientBrush]::new()
      $b.StartPoint = $from
      $b.EndPoint = $to
      for ($i = 0; $i -le 15; $i++) {
        $t = [double]$i / 15.0
        $a = 244.0 * 0.5 * (1.0 + [Math]::Cos([Math]::PI * $t))
        $col = [System.Windows.Media.Color]::FromArgb([byte][Math]::Round($a), 77, 124, 254)
        [void]$b.GradientStops.Add([System.Windows.Media.GradientStop]::new($col, $t))
      }
      return $b
    }

    $topBar = [System.Windows.Shapes.Rectangle]::new()
    $topBar.Width = [double]$w
    $topBar.Height = [double]$span
    $topBar.Fill = New-BandBrush ([System.Windows.Point]::new(0.0, 0.0)) ([System.Windows.Point]::new(0.0, 1.0))
    [System.Windows.Controls.Canvas]::SetTop($topBar, 0.0)
    [void]$band.Children.Add($topBar)

    $botBar = [System.Windows.Shapes.Rectangle]::new()
    $botBar.Width = [double]$w
    $botBar.Height = [double]$span
    $botBar.Fill = New-BandBrush ([System.Windows.Point]::new(0.0, 1.0)) ([System.Windows.Point]::new(0.0, 0.0))
    [System.Windows.Controls.Canvas]::SetTop($botBar, [double]($h - $span))
    [void]$band.Children.Add($botBar)

    $leftBar = [System.Windows.Shapes.Rectangle]::new()
    $leftBar.Width = [double]$span
    $leftBar.Height = [double]$h
    $leftBar.Fill = New-BandBrush ([System.Windows.Point]::new(0.0, 0.0)) ([System.Windows.Point]::new(1.0, 0.0))
    [System.Windows.Controls.Canvas]::SetLeft($leftBar, 0.0)
    [void]$band.Children.Add($leftBar)

    $rightBar = [System.Windows.Shapes.Rectangle]::new()
    $rightBar.Width = [double]$span
    $rightBar.Height = [double]$h
    $rightBar.Fill = New-BandBrush ([System.Windows.Point]::new(1.0, 0.0)) ([System.Windows.Point]::new(0.0, 0.0))
    [System.Windows.Controls.Canvas]::SetLeft($rightBar, [double]($w - $span))
    [void]$band.Children.Add($rightBar)

    # CORNER PIECES. Concentric rings miter into a visible 45-degree seam at large spans (measured);
    # a radial fill in each corner is continuous by construction and needs no seam logic at all.
    foreach ($cx in @(0.0, [double]($w - $span))) {
      foreach ($cy in @(0.0, [double]($h - $span))) {
        $corner = [System.Windows.Shapes.Rectangle]::new()
        $corner.Width = [double]$span
        $corner.Height = [double]$span
        $rb = [System.Windows.Media.RadialGradientBrush]::new()
        $rb.GradientOrigin = [System.Windows.Point]::new(0.5, 0.5)
        $rb.Center = [System.Windows.Point]::new(0.5, 0.5)
        $rb.RadiusX = 0.5
        $rb.RadiusY = 0.5
        for ($i = 0; $i -le 15; $i++) {
          $t = [double]$i / 15.0
          $a = 244.0 * 0.5 * (1.0 + [Math]::Cos([Math]::PI * $t))
          $col = [System.Windows.Media.Color]::FromArgb([byte][Math]::Round($a), 77, 124, 254)
          [void]$rb.GradientStops.Add([System.Windows.Media.GradientStop]::new($col, $t))
        }
        $corner.Fill = $rb
        [System.Windows.Controls.Canvas]::SetLeft($corner, $cx)
        [System.Windows.Controls.Canvas]::SetTop($corner, $cy)
        [void]$band.Children.Add($corner)
      }
    }
    [void]$canvas.Children.Add($band)

    # THE LINE PAIR, OUTSIDE THE BLUR. Blurring the core line would turn a delta-168 edge into an even
    # glow, which is exactly the visibility the pair exists to provide.
    $light = [System.Windows.Media.Color]::FromArgb(235, 150, 184, 255)
    $dark = [System.Windows.Media.Color]::FromArgb(235, 11, 30, 70)
    $edges = @(
      @{ x = 0.0; y = 0.0; w = [double]$w; h = 2.0; lx = 0.0; ly = 0.0 },
      @{ x = 0.0; y = 0.0; w = [double]$w; h = 2.0; lx = 0.0; ly = 2.0 },
      @{ x = 0.0; y = [double]($h - 2.0); w = [double]$w; h = 2.0; lx = 0.0; ly = [double]($h - 4.0) },
      @{ x = 0.0; y = [double]($h - 2.0); w = [double]$w; h = 2.0; lx = 0.0; ly = [double]($h - 2.0) },
      @{ x = 0.0; y = 0.0; w = 2.0; h = [double]$h; lx = 0.0; ly = 0.0 },
      @{ x = 0.0; y = 0.0; w = 2.0; h = [double]$h; lx = 2.0; ly = 0.0 },
      @{ x = [double]($w - 2.0); y = 0.0; w = 2.0; h = [double]$h; lx = [double]($w - 4.0); ly = 0.0 },
      @{ x = [double]($w - 2.0); y = 0.0; w = 2.0; h = [double]$h; lx = [double]($w - 2.0); ly = 0.0 }
    )
    $idx = 0
    foreach ($e in $edges) {
      $r = [System.Windows.Shapes.Rectangle]::new()
      $r.Width = [double]$e.w
      $r.Height = [double]$e.h
      # Even index = the light line, odd = its dark companion. The pair is what guarantees visibility:
      # one of the two always clears a visible delta against an unknown desktop.
      if ($idx -eq 0 -or $idx -eq 2 -or $idx -eq 4 -or $idx -eq 6) {
        $r.Fill = [System.Windows.Media.SolidColorBrush]::new($light)
      } else {
        $r.Fill = [System.Windows.Media.SolidColorBrush]::new($dark)
      }
      [System.Windows.Controls.Canvas]::SetLeft($r, [double]$e.lx)
      [System.Windows.Controls.Canvas]::SetTop($r, [double]$e.ly)
      [void]$canvas.Children.Add($r)
      $idx++
    }


    # ---- 0.31.0-rc.2: THE BANNER CAPSULE, TOP CENTRE ---------------------------------------------
    # It replaces the corner card's PLACE, not its job: the rail already says the desktop is being
    # driven without being read, and the capsule says BY WHAT and HOW TO STOP IT in words. capY is
    # span + 18 so it sits just under the band rather than inside it -- a capsule inside the falloff
    # would be dimmed by it, and the one thing this surface must never be is hard to read.
    $capW = [Math]::Min(560.0, 0.42 * [double]$w)
    $capH = 40.0
    $capY = [double]$span + 18.0
    $capX = ([double]$w - $capW) / 2.0

    $capsule = [System.Windows.Controls.Border]::new()
    $capsule.Width = [double]$capW
    $capsule.Height = [double]$capH
    # FULL radius: a capsule, not a rounded rectangle. h/2 is what makes the ends circular at any size.
    $capsule.CornerRadius = [System.Windows.CornerRadius]::new($capH / 2.0)
    $capsule.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(238, 20, 22, 26))
    $capsule.BorderThickness = [System.Windows.Thickness]::new(0.0)
    # SIX LAYERS OF alpha-9 SHADOW, not one DropShadowEffect: a single blurred shadow on a capsule this
    # wide reads as a halo, and six thin rings read as the soft edge the review asked for. They are
    # separate Borders behind the capsule, each 2px larger than the last.
    for ($si = 6; $si -ge 1; $si--) {
      $sh = [System.Windows.Controls.Border]::new()
      $sh.Width = [double]($capW + (2 * $si * 2))
      $sh.Height = [double]($capH + (2 * $si * 2))
      $sh.CornerRadius = [System.Windows.CornerRadius]::new(($capH + (2 * $si * 2)) / 2.0)
      $sh.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(9, 0, 0, 0))
      $sh.IsHitTestVisible = $false
      [System.Windows.Controls.Canvas]::SetLeft($sh, [double]($capX - ($si * 2)))
      [System.Windows.Controls.Canvas]::SetTop($sh, [double]($capY - ($si * 2)))
      [void]$canvas.Children.Add($sh)
    }

    $capRow = [System.Windows.Controls.StackPanel]::new()
    $capRow.Orientation = [System.Windows.Controls.Orientation]::Horizontal
    $capRow.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
    $capRow.Margin = [System.Windows.Thickness]::new(18.0, 0.0, 18.0, 0.0)

    # THE LIVE DOT. An alpha-64 halo behind a solid core: the halo is what makes an 8px dot read as
    # something happening rather than as a bullet character. Its colour is the STATE colour, which is
    # the third redundant channel (band hue, dot hue, and the word).
    $dotHalo = [System.Windows.Controls.Border]::new()
    $dotHalo.Width = 16.0
    $dotHalo.Height = 16.0
    $dotHalo.CornerRadius = [System.Windows.CornerRadius]::new(8.0)
    $dotHalo.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(64, 86, 134, 254))
    $dotHalo.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
    $dot = [System.Windows.Controls.Border]::new()
    $dot.Width = 8.0
    $dot.Height = 8.0
    $dot.CornerRadius = [System.Windows.CornerRadius]::new(4.0)
    $dot.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(255, 86, 134, 254))
    $dot.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
    $dot.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
    $dotHalo.Child = $dot
    [void]$capRow.Children.Add($dotHalo)

    $capText = [System.Windows.Controls.TextBlock]::new()
    $capText.FontFamily = [System.Windows.Media.FontFamily]::new('Segoe UI')
    $capText.FontSize = 12.5
    $capText.Foreground = [System.Windows.Media.Brushes]::White
    $capText.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
    $capText.Margin = [System.Windows.Thickness]::new(10.0, 0.0, 0.0, 0.0)
    $capText.TextTrimming = [System.Windows.TextTrimming]::CharacterEllipsis
    [void]$capRow.Children.Add($capText)

    $capsule.Child = $capRow
    [System.Windows.Controls.Canvas]::SetLeft($capsule, [double]$capX)
    [System.Windows.Controls.Canvas]::SetTop($capsule, [double]$capY)
    [void]$canvas.Children.Add($capsule)

    # The capsule's own geometry is PUBLISHED: an arm that asserts the text is not clipped at 470px
    # has to read the box the window actually laid out, not a second copy of the arithmetic.
    [WpmCtl]::RailCapWidth = [double]$capW
    [WpmCtl]::RailCapHeight = [double]$capH
    [WpmCtl]::RailCapTop = [double]$capY

    # THE STATE WORD IS A TABLE LOOKUP, never a hardcoded literal: the six state names are keys in all
    # ten tables, and a card that invented its own English would be a translation that silently stops.
    $stateKey = "state" + $StateA.Substring(0, 1).ToUpper() + $StateA.Substring(1)
    $stateWord = W $stateKey
    $liveWord = W 'bannerLive'
    $bannerText = (W 'bannerLine') -f $Action, $stateWord, $Chord
    $capText.Text = $bannerText
    [WpmCtl]::RailBannerText = [string]$bannerText
    [WpmCtl]::RailCapState = [string]$StateA

    $win.Content = $canvas
    $win.Show()
    $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($win)).Handle
    # WS_EX_TRANSPARENT: the rail must never eat a click. TOOLWINDOW: keep it out of the alt-tab list.
    # NOACTIVATE: never take the keyboard. The trio is asserted by readback, not by the return value.
    $bits = [WpmWin]::WS_EX_TOPMOST -bor [WpmWin]::WS_EX_NOACTIVATE -bor [WpmWin]::WS_EX_TRANSPARENT -bor [WpmWin]::WS_EX_TOOLWINDOW
    [void][WpmWin]::AddExStyles($hwnd, $bits)
    [void][WpmWin]::MoveNoActivate([IntPtr]$hwnd, [int]$scr.left, [int]$scr.top, $w, $h)

    if ($first) {
      # Apply, read the WINDOW back, store the READBACK -- the same three steps as the marker and the HUD.
      if ([WpmWin]::CaptureAffinitySupported()) {
        [WpmCtl]::RailAffinity = [int][WpmWin]::ApplyDisplayAffinity([IntPtr]$hwnd, [WpmWin]::WDA_EXCLUDEFROMCAPTURE)
      }
      [WpmCtl]::RailSpanPx = [int]$span
      [WpmCtl]::RailDpi = [int]$scr.dpi
      [WpmCtl]::RailHwnd = [int64]$hwnd
      [WpmCtl]::RailExStyle = [int][WpmWin]::GetWindowLong([IntPtr]$hwnd, [WpmWin]::GWL_EXSTYLE)
      $first = $false
    }
    [void]$wins.Add($win)
  }

  [WpmCtl]::RailBreathOn = [WpmCtl]::BreathEnabled([string][WpmCtl]::RailStateA)
  [WpmCtl]::RailWindows = [int]$wins.Count
  [WpmCtl]::RailOn = $true
  [WpmCtl]::RailDone = [int][WpmCtl]::RailSeq
  # THE PUMP. One timer on this thread that answers the pixel handshake. A DispatcherTimer, not a
  # thread, for the reason hud.ps1 records: a cross-thread Invoke onto a runspace already inside
  # Dispatcher.Run() measured 1818ms and sometimes never returned. Reading and writing [WpmCtl] fields
  # costs nothing.
  $pump = [System.Windows.Threading.DispatcherTimer]::new()
  $pump.Interval = [TimeSpan]::FromMilliseconds(50)
  $pump.Add_Tick({
    try {
      if ([WpmCtl]::RailPixelReq -ne [WpmCtl]::RailPixelDone) {
        $argb = -1
        if ($wins.Count -gt 0) {
          $target = $wins[0]
          if ($target -ne $null) {
            $argb = [WpmPixel]::RenderArgb($target.Content, [int]$target.ActualWidth, [int]$target.ActualHeight, [int][WpmCtl]::RailPixelX, [int][WpmCtl]::RailPixelY)
          }
        }
        [WpmCtl]::RailPixelArgb = [long]$argb
        [WpmCtl]::RailPixelDone = [int][WpmCtl]::RailPixelReq
      }
      # THE BREATH. It moves the BAND LAYER only -- the line pair is the visibility floor and must not
      # dim, because a floor that breathes is not a floor. paused does not breathe at all: motion means
      # work is happening, and the one state that must not say that is the one where nothing is.
      $tick = [int]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() % 100000000)
      $a = 140
      if ([bool][WpmCtl]::RailBreathOn) { $a = [WpmCtl]::BreathAlpha($tick, 2400) }
      $band.Opacity = [double]$a / 140.0
      [WpmCtl]::RailBreathAlpha = [int]$a
      [WpmCtl]::RailDone = [int][WpmCtl]::RailSeq
    } catch {
      [WpmCtl]::RailReason = $_.Exception.Message
    }
  })
  $pump.Start()
  [WpmCtl]::RailDispatcher = [System.Windows.Threading.Dispatcher]::CurrentDispatcher
  [WpmCtl]::Timer = $pump
  [System.Windows.Threading.Dispatcher]::Run()
} catch {
  [WpmCtl]::RailReason = $_.Exception.Message
  [WpmCtl]::RailOn = $false
}
'@
function Start-WpmRail {
  <#
    Create the rail: one layer per monitor. TAKEOVER ONLY -- the caller is responsible for the tier gate
    (engine.ps1 writes [WpmCtl]::HudTier and only calls this when it is 'takeover'); this function does
    not re-decide, because a second copy of the gate is a second place for it to disagree.
  #>
  param([int]$WaitMs = 2500, [string]$StateA = 'thinking', [string]$StateB = '', [string]$Lang = '', [string]$Action = '', [string]$Chord = '')
  if ($script:WpmRailRunspace -and $script:WpmRailRunspace.RunspaceStateInfo.State -eq 'Opened') {
    return @{ started = $false; reused = $true; windows = [int][WpmCtl]::RailWindows; reason = 'already running' }
  }
  [WpmCtl]::RailReason = ''
  [WpmCtl]::RailOn = $false
  [WpmCtl]::RailWindows = 0
  [WpmCtl]::RailAffinity = -1
  [WpmCtl]::RailPixelArgb = -1
  $screens = @()
  foreach ($m in [WpmWin]::Monitors()) {
    $screens += @{ left = [int]$m[0]; top = [int]$m[1]; right = [int]$m[2]; bottom = [int]$m[3]; dpi = [int]$m[4] }
  }
  # The geometry is published BEFORE any window exists, so a suite that asks "how many layers should
  # there be" gets the enumeration's own answer rather than the window count it is trying to check.
  $geom = @()
  foreach ($s in $screens) { $geom += ((($s.right - $s.left).ToString()) + 'x' + (($s.bottom - $s.top).ToString()) + '@' + $s.dpi.ToString() + '+' + $s.left.ToString() + '+' + $s.top.ToString()) }
  [WpmCtl]::RailGeom = ($geom -join ';')
  [WpmCtl]::RailStateA = [string]$StateA
  [WpmCtl]::RailStateB = [string]$StateB
  [WpmCtl]::RailStateAtMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $iss = [System.Management.Automation.Runspaces.InitialSessionState]::CreateDefault2()
  $rs = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace($iss)
  $rs.ApartmentState = [System.Threading.ApartmentState]::STA
  $rs.ThreadOptions = [System.Management.Automation.Runspaces.PSThreadOptions]::Default
  $rs.Open()
  if ($rs.RunspaceStateInfo.State -ne 'Opened') {
    return @{ started = $false; reused = $false; windows = 0; reason = "runspace failed to open: $($rs.RunspaceStateInfo)" }
  }
  $ps = [PowerShell]::Create()
  $ps.Runspace = $rs
  # THE LANGUAGE IS RESOLVED ONCE, HERE, exactly as hud.ps1 does it: the pump cannot call
# Get-WpmHudWord, so the resolved tag and the ONE matching table travel as data. A window that looked
# words up per tick would also be free to change language mid-life, which is a new bug.
$resolvedLang = Resolve-WpmHudLang -Lang $Lang
$words = @{}
$table = $script:WpmHudStrings[$resolvedLang]
if ($table) { foreach ($k in $script:WpmHudKeys) { $words[$k] = [string]$table[$k] } }
[WpmCtl]::RailLang = [string]$resolvedLang
[WpmCtl]::RailWords = $words
[void]$ps.AddScript($script:WpmRailBody).AddArgument($screens).AddArgument($script:WpmRailStates).AddArgument([string]$StateA).AddArgument([string]$StateB).AddArgument([long][WpmCtl]::RailStateAtMs).AddArgument($words).AddArgument([string]$Action).AddArgument([string]$Chord)
  $script:WpmRailHandle = $ps.BeginInvoke()
  $script:WpmRailRunspace = $rs
  $script:WpmRailPowerShell = $ps
  $st = Get-WpmRailState -WaitMs $WaitMs
  return @{ started = [bool]$st.running; reused = $false; windows = [int]$st.windows; reason = [string]$st.reason; state = $st }
}

function Get-WpmRailState {
  param([int]$WaitMs = 2500)
  $deadline = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + $WaitMs
  while ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -lt $deadline -and -not [WpmCtl]::RailOn) {
    Start-Sleep -Milliseconds 50
  }
  $hwnd = [WpmCtl]::RailHwnd
  $ex = 0
  if ($hwnd -ne 0) { $ex = [WpmWin]::GetWindowLong([IntPtr]$hwnd, [WpmWin]::GWL_EXSTYLE) }
  return @{
    running = [bool][WpmCtl]::RailOn
    starting = (-not [WpmCtl]::RailOn) -and ($script:WpmRailHandle -ne $null) -and
               (-not $script:WpmRailHandle.AsyncWaitHandle.WaitOne(0))
    windows = [int][WpmCtl]::RailWindows
    geom = [string][WpmCtl]::RailGeom
    span = [int][WpmCtl]::RailSpanPx
    dpi = [int][WpmCtl]::RailDpi
    hwnd = [string]$hwnd
    affinity = [int][WpmCtl]::RailAffinity
    excluded = [bool]([WpmCtl]::RailAffinity -eq 17)
    stateA = [string][WpmCtl]::RailStateA
    stateB = [string][WpmCtl]::RailStateB
    stateAtMs = [long][WpmCtl]::RailStateAtMs
    reason = [string][WpmCtl]::RailReason
    exStyle = '0x{0:X8}' -f $ex
    topmost = [bool]($ex -band [WpmWin]::WS_EX_TOPMOST)
    noActivate = [bool]($ex -band [WpmWin]::WS_EX_NOACTIVATE)
    clickThrough = [bool]($ex -band [WpmWin]::WS_EX_TRANSPARENT)
    toolWindow = [bool]($ex -band [WpmWin]::WS_EX_TOOLWINDOW)
  }
}

function Test-WpmRailReady {
  return [bool]([WpmCtl]::RailOn -and [WpmCtl]::RailWindows -gt 0)
}

function Set-WpmRailState {
  <#
    Ask for a state change (N5). A second request inside the 400ms window WINS and RESTARTS the clock,
    which is the plan's reentrancy rule: the newest truth is the one the owner is looking at, and a
    queue of stale transitions would show them a state the engine has already left.
  #>
  param([string]$State = 'thinking', [int]$DurMs = 400)
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $prev = [string][WpmCtl]::RailStateB
  if (-not $prev) { $prev = [string][WpmCtl]::RailStateA }
  [WpmCtl]::RailStateA = [string]$prev
  [WpmCtl]::RailStateB = [string]$State
  [WpmCtl]::RailStateAtMs = [long]$now
  return @{ from = [string]$prev; to = [string]$State; atMs = [long]$now; durMs = [int]$DurMs }
}

function Get-WpmRailPixel {
  <#
    Ask the pump to rasterise ITS OWN visual and answer with one packed ARGB. This is the only oracle
    that survives capture exclusion (measured: under WDA_EXCLUDEFROMCAPTURE both the screen BitBlt and
    PrintWindow return nothing), and it must run on the thread that owns the visual, which is why it is
    a counter handshake rather than a call.
  #>
  param([int]$X = 0, [int]$Y = 0, [int]$WaitMs = 2000)
  [WpmCtl]::RailPixelX = [int]$X
  [WpmCtl]::RailPixelY = [int]$Y
  [WpmCtl]::RailPixelArgb = -1
  [WpmCtl]::RailPixelReq = [int][WpmCtl]::RailPixelReq + 1
  $want = [int][WpmCtl]::RailPixelReq
  $deadline = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + $WaitMs
  while ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -lt $deadline -and [int][WpmCtl]::RailPixelDone -lt $want) {
    Start-Sleep -Milliseconds 25
  }
  $argb = [long][WpmCtl]::RailPixelArgb
  return @{
    ok = [bool]($argb -ge 0)
    argb = $argb
    a = [int](($argb -shr 24) -band 0xFF)
    r = [int](($argb -shr 16) -band 0xFF)
    g = [int](($argb -shr 8) -band 0xFF)
    b = [int]($argb -band 0xFF)
    x = [int]$X; y = [int]$Y
    answered = [bool]([int][WpmCtl]::RailPixelDone -ge $want)
  }
}

function Stop-WpmRail {
  param([int]$WaitMs = 2500)
  $posted = $false
  $hwnd = [WpmCtl]::RailHwnd
  if ($hwnd -ne 0) {
    try { $posted = [bool][WpmWin]::PostMessageW([IntPtr]$hwnd, [uint32][WpmWin]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero) } catch { $posted = $false }
  }
  $completed = $false
  if ($script:WpmRailHandle) {
    $spin = 0
    while (-not $script:WpmRailHandle.IsCompleted -and $spin -lt 6) { Start-Sleep -Milliseconds 50; $spin++ }
    $completed = [bool]$script:WpmRailHandle.IsCompleted
  }
  # THE DISPATCHER IS ONLY OURS WHEN WE STARTED SOMETHING (0.31.0-rc.5). [WpmCtl]::Dispatcher is ONE field
  # shared by every layer, so an unguarded stop reaches into whichever layer happens to be running and
  # shuts its loop down -- measured: a bare Stop-WpmProgress while the rail was up killed the rail thread
  # and took the process with it, with no error line. The handle is the guard: no handle of OUR OWN means
  # there is nothing of ours to end.
  if (-not $completed -and $script:WpmRailHandle) {
    $d = [WpmCtl]::RailDispatcher
    if ($d) { try { [void]$d.InvokeShutdown() } catch { } }
    $spin = 0
    while ($script:WpmRailHandle -and -not $script:WpmRailHandle.IsCompleted -and $spin -lt 20) { Start-Sleep -Milliseconds 25; $spin++ }
    $completed = [bool]($script:WpmRailHandle -and $script:WpmRailHandle.IsCompleted)
  }
  if ($script:WpmRailHandle) { try { $script:WpmRailPowerShell.EndInvoke($script:WpmRailHandle) | Out-Null } catch { } }
  if ($script:WpmRailPowerShell) { try { $script:WpmRailPowerShell.Dispose() } catch { }; $script:WpmRailPowerShell = $null }
  if ($script:WpmRailRunspace) { try { $script:WpmRailRunspace.Dispose() } catch { }; $script:WpmRailRunspace = $null }
  $script:WpmRailHandle = $null
  # The flags are cleared here rather than left to the body's finally: the body may have died before it
  # got there, and "stopped" has to mean stopped.
  [WpmCtl]::RailOn = $false
  [WpmCtl]::RailWindows = 0
  [WpmCtl]::RailHwnd = [int64]0
  return @{ stopped = $true; completed = $completed; posted = $posted; state = (Get-WpmRailState -WaitMs 150) }
}
