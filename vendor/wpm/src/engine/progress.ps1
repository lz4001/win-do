# progress.ps1 -- the task-level progress surface (0.30.0-rc.2). OFF by default.
#
# WHY THIS IS A SEPARATE FILE FROM hud.ps1. The HUD is a SAFETY surface: it exists because a takeover
# costs the owner their pointer, so it must be up whenever an action runs and must never be a setting.
# This window is the opposite -- a convenience that says which step of a longer task is running. Putting
# the two in one file would mean one lifecycle, one setting, and one reason for a bug to be ambiguous.
# They share the ARCHITECTURE (STA runspace + WPF + a DispatcherTimer that only reads and writes
# [WpmCtl] fields -- overlay.ps1:163-176 measured why a cross-thread Dispatcher.Invoke is unusable
# here), not the code.
#
# COST WHEN OFF IS ZERO, AND THAT IS ASSERTED RATHER THAN PROMISED. Nothing in this file runs unless a
# caller asks: no runspace, no thread, no window, and `status` does not carry the progress fields at all.
# A switch whose off still starts a thread is the failure test/progress-test.ps1 is written against.
#
# THE CORNER LABEL IS EARNED. The window carries a capture-excluded marker, and the only honest way to
# show it is to apply WDA_EXCLUDEFROMCAPTURE, READ THE WINDOW BACK, and reveal the label only when the
# readback says 17. A label drawn because we called the API is a claim, not a fact -- this repository
# has already shipped that bug once (the whole 0.32.0 line exists because of it).

Set-StrictMode -Version 2.0

if (-not ('WpmCtl' -as [type])) {
  . (Join-Path $PSScriptRoot 'win.ps1')
}


# ---- 0.30.0-rc.3: the card's WORDS come from the same ten tables the HUD uses -------------------
# Dot-sourced here rather than by the caller, for the same reason hud.ps1 does it: the resolution has to
# happen in the scope that CREATES the runspace (the pump cannot call a function defined out here), and
# a card that invented its own vocabulary would be an eleventh place to translate.
. (Join-Path $PSScriptRoot 'strings.ps1')

function Get-WpmProgressShape {
  <#
    The HUMAN name of the action, derived from the action NAME and nothing else.

    THE WHOLE POINT IS WHAT IT DOES NOT LOOK AT. A subtitle built from the call's arguments would put the
    owner's typed text, a URL, a selector or a coordinate pair on a surface that sits on top of everything
    and is excluded from the model's own screenshots -- i.e. in front of the owner's eyes and invisible to
    the agent that wrote it. So the mapping is a fixed table over the action name; an unknown action gets
    the generic word rather than its own name echoed back.
  #>
  param([string]$Action)
  $key = switch ([string]$Action) {
    'snapshot' { 'shapeRead' }
    'screenshot' { 'shapeRead' }
    'preview' { 'shapeRead' }
    'windows' { 'shapeRead' }
    'status' { 'shapeRead' }
    'get' { 'shapeRead' }
    'click' { 'shapeWrite' }
    'type' { 'shapeWrite' }
    'key' { 'shapeWrite' }
    'focus' { 'shapeWrite' }
    'window' { 'shapeWrite' }
    'scroll' { 'shapeWrite' }
    'hover' { 'shapeWrite' }
    'drag' { 'shapeWrite' }
    'mouse' { 'shapeWrite' }
    'sequence' { 'shapeWrite' }
    'launch' { 'shapeWrite' }
    'takeover' { 'shapeTakeover' }
    default { 'actionOther' }
  }
  return [string]$key
}

function Get-WpmProgressLines {
  <#
    The three lines the card shows, composed from the word table. A PURE function: no window, no clock,
    no [WpmCtl] -- so the arms that assert "no user text reaches the card" can call it directly instead
    of scraping a screenshot.

    -Step is the turn's step number, -ElapsedMs the accumulated time, -InjectedChars the characters typed,
    -Done switches the last line from the running body to the returned line.
  #>
  param(
    [hashtable]$Words,
    [string]$Action = '',
    [int]$Step = 1,
    [int]$ElapsedMs = 0,
    [int]$InjectedChars = 0,
    [switch]$Done
  )
  $w = { param($k) if ($Words -and $Words.ContainsKey($k)) { [string]$Words[$k] } else { [string]$k } }
  $secs = [Math]::Round(([double]$ElapsedMs / 1000.0), 1).ToString([System.Globalization.CultureInfo]::InvariantCulture)
  $state = if ($Done) { (& $w 'stateReturned') } else { (& $w 'stateRunning') }
  $shape = & $w (Get-WpmProgressShape -Action $Action)
  $title = ((& $w 'progressTitle') -f $Step.ToString(), $state)
  $body = ((& $w 'progressBody') -f $Step.ToString(), $secs, $InjectedChars.ToString())
  if ($Done) { $body = ((& $w 'progressDoneLine') -f $secs) }
  return @{ title = $title; subtitle = $shape; body = $body; state = $state; shape = $shape }
}
if (-not (Get-Variable -Name WpmProgressRunspace -Scope Script -ErrorAction SilentlyContinue)) {
  $script:WpmProgressRunspace = $null
  $script:WpmProgressPowerShell = $null
  $script:WpmProgressHandle = $null
}

$script:WpmProgressBody = @'
param([int]$Width, [int]$Height, [int]$PlaceLeft, [int]$PlaceTop)
try {
  Add-Type -AssemblyName PresentationFramework
  Add-Type -AssemblyName PresentationCore
  Add-Type -AssemblyName WindowsBase

  $win = [System.Windows.Window]::new()
  $win.Title = 'WpmProgress'
  $win.WindowStyle = [System.Windows.WindowStyle]::None
  $win.ResizeMode = [System.Windows.ResizeMode]::NoResize
  $win.ShowActivated = $false
  $win.ShowInTaskbar = $false
  $win.Topmost = $true
  $win.Width = [double]$Width
  $win.Height = [double]$Height
  $win.Left = -3000.0
  $win.Top = -3000.0
  $win.WindowStartupLocation = [System.Windows.WindowStartupLocation]::Manual
  # A rounded card needs a layered window: WPF can only draw corners that are not the desktop's corners
  # when the window itself is transparent.
  $win.AllowsTransparency = $true
  $win.Background = [System.Windows.Media.Brushes]::Transparent

  $card = [System.Windows.Controls.Border]::new()
  $card.CornerRadius = [System.Windows.CornerRadius]::new(8.0)
  $card.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(238, 25, 29, 38))
  $card.BorderBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(140, 117, 161, 218))
  $card.BorderThickness = [System.Windows.Thickness]::new(1.0)
  $card.Padding = [System.Windows.Thickness]::new(16.0, 14.0, 16.0, 14.0)

  $stack = [System.Windows.Controls.StackPanel]::new()
  $stack.Orientation = [System.Windows.Controls.Orientation]::Vertical
  $card.Child = $stack

  # A 0.75px black shadow under white text: on a dark card the text does not need it for contrast, it
  # needs it for the edges the eye uses to keep a line steady while the number beside it changes.
  function New-Text([double]$size, [bool]$bold) {
    $t = [System.Windows.Controls.TextBlock]::new()
    $t.FontFamily = [System.Windows.Media.FontFamily]::new('Segoe UI')
    $t.FontSize = $size
    $t.Foreground = [System.Windows.Media.Brushes]::White
    $t.TextWrapping = [System.Windows.TextWrapping]::Wrap
    if ($bold) { $t.FontWeight = [System.Windows.FontWeights]::SemiBold }
    $fx = [System.Windows.Media.Effects.DropShadowEffect]::new()
    $fx.BlurRadius = 1.0
    $fx.ShadowDepth = 0.75
    $fx.Direction = 270.0
    $fx.Opacity = 0.75
    $fx.Color = [System.Windows.Media.Colors]::Black
    $t.Effect = $fx
    return $t
  }

  $title = New-Text 14.0 $true
  $title.Text = 'WPM'
  [void]$stack.Children.Add($title)

  $subtitle = New-Text 11.0 $false
  $subtitle.Margin = [System.Windows.Thickness]::new(0.0, 6.0, 0.0, 0.0)
  $subtitle.Opacity = 0.82
  [void]$stack.Children.Add($subtitle)

  $body = New-Text 11.0 $false
  $body.Margin = [System.Windows.Thickness]::new(0.0, 10.0, 0.0, 0.0)
  [void]$stack.Children.Add($body)

  # THE CORNER LABEL STARTS HIDDEN AND IS EARNED BY THE READBACK BELOW.
  $excl = New-Text 10.0 $false
  $excl.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Right
  $excl.Margin = [System.Windows.Thickness]::new(0.0, 10.0, 0.0, 0.0)
  $excl.Opacity = 0.6
  $excl.Visibility = [System.Windows.Visibility]::Collapsed
  [void]$stack.Children.Add($excl)

  $win.Content = $card
  $win.Show()
  $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($win)).Handle
  [WpmCtl]::ProgressHwnd = [int64]$hwnd

  # CLICK-THROUGH BY DEFAULT (0.30.0-rc.4). The card is decoration: it must never eat a click meant for
  # the window underneath, so WS_EX_TRANSPARENT goes on at creation and only comes off while the lock is
  # open. The lock's hit box is published AFTER the layout has run (below) -- a hardcoded rectangle would
  # be a second, drifting copy of where the corner actually is.
  $bits = [WpmWin]::WS_EX_TOPMOST -bor [WpmWin]::WS_EX_NOACTIVATE -bor [WpmWin]::WS_EX_TRANSPARENT
  [void][WpmWin]::AddExStyles($hwnd, $bits)
  [WpmCtl]::ProgressPassThrough = $true
  [WpmCtl]::ProgressUnlocked = $false
  [WpmCtl]::ProgressExStyle = [int][WpmWin]::GetWindowLong([IntPtr]$hwnd, [WpmWin]::GWL_EXSTYLE)

  # Apply, then read the WINDOW back, then reveal the label from the READBACK. SetWindowDisplayAffinity
  # can return true and leave the previous value (win.ps1 records that), so its return value is not
  # evidence -- the readback is.
  if ([WpmWin]::CaptureAffinitySupported()) {
    [WpmCtl]::ProgressAffinity = [int][WpmWin]::ApplyDisplayAffinity([IntPtr]$hwnd, [WpmWin]::WDA_EXCLUDEFROMCAPTURE)
  }
  if ([WpmCtl]::ProgressAffinity -eq 17) {
    $excl.Text = 'capture-excluded'
    $excl.Visibility = [System.Windows.Visibility]::Visible
  }
  # Physical placement, from the rect the caller computed. WPF's Left/Top are device independent and did
  # not agree with this desktop at 150%, so placement is SetWindowPos in physical pixels after reading
  # the real rect once (same sequence as hud.ps1). The preset itself is decided OUTSIDE this runspace:
  # the window places itself where it is told, and the thing that decided is the thing that can be asked.
  $rc0 = New-Object 'WpmWin+RECT'
  [void][WpmWin]::GetWindowRect([IntPtr]$hwnd, [ref]$rc0)
  $pw = [int]($rc0.Right - $rc0.Left); $ph = [int]($rc0.Bottom - $rc0.Top)
  if ($pw -le 0) { $pw = $Width }
  if ($ph -le 0) { $ph = $Height }
  [void][WpmWin]::MoveNoActivate([IntPtr]$hwnd, $PlaceLeft, $PlaceTop, $pw, $ph)

  # THE LOCK. A small badge in the corner, drawn INSIDE the card so it moves with it. It is the only part
  # of the window that can take a click, and only while the card is unlocked: the badge is the handle, the
  # card is the thing being handled.
  $lock = [System.Windows.Controls.Border]::new()
  $lock.Width = 18.0
  $lock.Height = 18.0
  $lock.CornerRadius = [System.Windows.CornerRadius]::new(4.0)
  $lock.Background = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(40, 255, 255, 255))
  $lock.BorderBrush = [System.Windows.Media.SolidColorBrush]::new([System.Windows.Media.Color]::FromArgb(70, 255, 255, 255))
  $lock.BorderThickness = [System.Windows.Thickness]::new(1.0)
  $lock.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Right
  $lock.VerticalAlignment = [System.Windows.VerticalAlignment]::Top
  $lock.Cursor = [System.Windows.Input.Cursors]::Hand
  $lockGlyph = [System.Windows.Controls.TextBlock]::new()
  $lockGlyph.FontFamily = [System.Windows.Media.FontFamily]::new('Segoe UI Symbol')
  $lockGlyph.FontSize = 9.0
  $lockGlyph.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Center
  $lockGlyph.VerticalAlignment = [System.Windows.VerticalAlignment]::Center
  $lockGlyph.Foreground = [System.Windows.Media.Brushes]::White
  # U+1F512 / U+1F513 are emoji; the symbol range keeps the glyph monochrome and readable at 9pt on every
  # Windows build this product runs on (measured: the emoji font renders them in colour and 4px too tall).
  $lockGlyph.Text = [char]0xE72E
  $lock.Child = $lockGlyph
  # The close button exists ONLY while unlocked. A card that is click-through cannot be closed by a click,
  # so offering the button while locked would be a control that does nothing.
  $close = [System.Windows.Controls.Button]::new()
  $close.Content = 'x'
  $close.Width = 18.0
  $close.Height = 18.0
  $close.FontSize = 10.0
  $close.Focusable = $false
  $close.Padding = [System.Windows.Thickness]::new(0.0)
  $close.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Right
  $close.VerticalAlignment = [System.Windows.VerticalAlignment]::Top
  $close.Visibility = [System.Windows.Visibility]::Collapsed
  $close.Add_Click({
    [WpmCtl]::ProgressCloseRequested = $true
  })
  # The badge sits in a 2-column row of its own, right-aligned, above the exclusion label.
  $corner = [System.Windows.Controls.StackPanel]::new()
  $corner.Orientation = [System.Windows.Controls.Orientation]::Horizontal
  $corner.HorizontalAlignment = [System.Windows.HorizontalAlignment]::Right
  $corner.Margin = [System.Windows.Thickness]::new(0.0, 8.0, 0.0, 0.0)
  [void]$corner.Children.Add($lock)
  [void]$corner.Children.Add($close)
  [void]$stack.Children.Add($corner)

  # ONE TIMER, READS ONLY. The window never decides anything: which step it is showing is written by the
  # host, and a surface that computed its own state would be a second owner of it -- the same rule the
  # HUD follows with HudPhase. The two exceptions are the LOCK's own hover clock and its click, which are
  # the owner's hand talking to the card and to nobody else.
  $pump = [System.Windows.Threading.DispatcherTimer]::new()
  $pump.Interval = [TimeSpan]::FromMilliseconds(100)
  $pump.Add_Tick({
    try {
      $rc = New-Object 'WpmWin+RECT'
      if ([WpmWin]::GetWindowRect([IntPtr][WpmCtl]::ProgressHwnd, [ref]$rc)) {
        [WpmCtl]::ProgressLeft = [int]$rc.Left
        [WpmCtl]::ProgressTop = [int]$rc.Top
        [WpmCtl]::ProgressWidth = [int]($rc.Right - $rc.Left)
        [WpmCtl]::ProgressHeight = [int]($rc.Bottom - $rc.Top)
      }
      $title.Text = [string][WpmCtl]::ProgressTitle
      $subtitle.Text = [string][WpmCtl]::ProgressSubtitle
      $body.Text = [string][WpmCtl]::ProgressBody
      # Publish what the layout MEASURED, not what was asked for: the arm that asserts the card really
      # drew has to read the window's own number, or it would pass on a window that never laid out.
      [WpmCtl]::ProgressRendered = [bool]($win.ActualWidth -gt 0.0 -and $title.ActualWidth -gt 0.0)
      # THE LOCK BOX, measured once the badge has a size: 0 until the first layout, which is why the
      # published rect is checked for a non-zero size before it is used.
      try {
        if ($lock.ActualWidth -gt 0.0) {
          $lp = $lock.PointToScreen([System.Windows.Point]::new(0.0, 0.0))
          [WpmCtl]::ProgressLockLeft = [int][Math]::Round($lp.X)
          [WpmCtl]::ProgressLockTop = [int][Math]::Round($lp.Y)
          [WpmCtl]::ProgressLockRight = [int][Math]::Round($lp.X + $lock.ActualWidth)
          [WpmCtl]::ProgressLockBottom = [int][Math]::Round($lp.Y + $lock.ActualHeight)
        }
      } catch { }
      $lockGlyph.Text = if ([WpmCtl]::ProgressUnlocked) { [char]0xE785 } else { [char]0xE72E }
      $close.Visibility = if ([WpmCtl]::ProgressUnlocked) { [System.Windows.Visibility]::Visible } else { [System.Windows.Visibility]::Collapsed }
      # THE PUMP OWNS THE EX-STYLE, because it is the thread that owns the window: removing the
      # TRANSPARENT bit from another thread is the cross-thread write this file's header warns about.
      $wantPass = -not [bool][WpmCtl]::ProgressUnlocked
      $curPass = [bool]([WpmCtl]::ProgressExStyle -band [WpmWin]::WS_EX_TRANSPARENT)
      if ($wantPass -ne $curPass) {
        if ($wantPass) { [void][WpmWin]::AddExStyles([IntPtr][WpmCtl]::ProgressHwnd, [WpmWin]::WS_EX_TRANSPARENT) }
        else { [void][WpmWin]::RemoveExStyles([IntPtr][WpmCtl]::ProgressHwnd, [WpmWin]::WS_EX_TRANSPARENT) }
      }
      # EVIDENCE SHOT, on request. Rendered HERE because RenderTargetBitmap must run on the thread that
      # owns the visual, and written here because the file is only ever touched by that thread.
      if ([WpmCtl]::ProgressShotReq -ne [WpmCtl]::ProgressShotDone) {
        try {
          $sw = [int][Math]::Ceiling([double]$win.ActualWidth)
          $sh = [int][Math]::Ceiling([double]$win.ActualHeight)
          [WpmCtl]::ProgressShotBright = [WpmPixel]::RenderToPng($win, $sw, $sh, [string][WpmCtl]::ProgressShotPath)
        } catch {
          [WpmCtl]::ProgressShotBright = -1
          [WpmCtl]::ProgressReason = $_.Exception.Message
        }
        [WpmCtl]::ProgressShotDone = [WpmCtl]::ProgressShotReq
      }
      # READ BACK, and publish the readback: the arm that asserts "click-through" must read the OS's
      # answer, not the flag we set.
      $ex = [int][WpmWin]::GetWindowLong([IntPtr][WpmCtl]::ProgressHwnd, [WpmWin]::GWL_EXSTYLE)
      [WpmCtl]::ProgressExStyle = $ex
      [WpmCtl]::ProgressPassThrough = [bool]($ex -band [WpmWin]::WS_EX_TRANSPARENT)
      [WpmCtl]::ProgressTicks = [int][WpmCtl]::ProgressTicks + 1
    } catch {
      [WpmCtl]::ProgressReason = $_.Exception.Message
    }
  })
  $pump.Start()

  [WpmCtl]::ProgressDispatcher = [System.Windows.Threading.Dispatcher]::CurrentDispatcher
  [WpmCtl]::Window = $win
  [WpmCtl]::Timer = $pump
  [WpmCtl]::ProgressOn = $true
  [System.Windows.Threading.Dispatcher]::Run()
} catch {
  [WpmCtl]::ProgressReason = $_.Exception.Message
} finally {
  [WpmCtl]::ProgressOn = $false
  [WpmCtl]::Window = $null
  [WpmCtl]::Timer = $null
  [WpmCtl]::ProgressDispatcher = $null
  [WpmCtl]::ProgressHwnd = 0
}
'@
function Get-WpmProgressPresetNames {
  # SIX PRESETS, fixed and named, because a free-floating card the owner cannot describe is a card they
  # cannot ask for again. `custom` is the seventh answer: the last position the owner dragged it to.
  return @('bottom-right', 'bottom-left', 'top-right', 'top-left', 'center', 'custom')
}

function Get-WpmProgressRect {
  <#
    WHERE THE CARD GOES, as arithmetic (0.30.0-rc.5). A PURE function: no window, no screen read -- the
    caller passes the screen box, which is what lets the suite assert all six presets plus the clamps
    without moving a real window six times.

    -CustomX/-CustomY are only consulted for 'custom', and they are CLAMPED so the card can never be
    placed off the desktop: a position the owner dragged past the edge has to come back, not disappear.
  #>
  param(
    [string]$Preset = 'bottom-right',
    [int]$ScreenLeft = 0,
    [int]$ScreenTop = 0,
    [int]$ScreenWidth = 1920,
    [int]$ScreenHeight = 1080,
    [int]$Width = 360,
    [int]$Height = 240,
    [int]$CustomX = 0,
    [int]$CustomY = 0,
    [int]$Margin = 24
  )
  $maxLeft = $ScreenLeft + [Math]::Max(0, $ScreenWidth - $Width)
  $maxTop = $ScreenTop + [Math]::Max(0, $ScreenHeight - $Height)
  $minLeft = $ScreenLeft
  $minTop = $ScreenTop
  $left = 0; $top = 0
  switch ($Preset) {
    'bottom-left'  { $left = $minLeft + $Margin;  $top = $maxTop - $Margin }
    'top-right'    { $left = $maxLeft - $Margin;  $top = $minTop + $Margin }
    'top-left'     { $left = $minLeft + $Margin;  $top = $minTop + $Margin }
    'center'       { $left = [int]($ScreenLeft + ($ScreenWidth - $Width) / 2); $top = [int]($ScreenTop + ($ScreenHeight - $Height) / 2) }
    'custom'       { $left = $CustomX; $top = $CustomY }
    default        { $left = $maxLeft - $Margin; $top = $maxTop - $Margin }
  }
  # A preset that computes off the desktop is a preset that hides the card; clamp, and report the clamp.
  $clamped = $false
  if ($left -lt $minLeft) { $left = $minLeft; $clamped = $true }
  if ($top -lt $minTop) { $top = $minTop; $clamped = $true }
  if ($left -gt $maxLeft) { $left = $maxLeft; $clamped = $true }
  if ($top -gt $maxTop) { $top = $maxTop; $clamped = $true }
  $known = (Get-WpmProgressPresetNames) -contains $Preset
  return @{
    preset = $Preset
    known = [bool]$known
    left = [int]$left
    top = [int]$top
    width = [int]$Width
    height = [int]$Height
    clamped = [bool]$clamped
  }
}

function Get-WpmProgressLingerRemaining {
  <#
    HOW LONG THE CARD HAS LEFT, in ms, from two absolute stamps (0.30.0-rc.5). Pure, so the linger can be
    asserted at any instant instead of by sleeping 20 seconds in a suite: -LingerAtMs 0 means no linger is
    scheduled, and the answer is -1 rather than 0 so 'no timer' and 'expired' stay different facts.
  #>
  param([long]$NowMs, [long]$LingerAtMs)
  if ($LingerAtMs -le 0) { return -1 }
  $left = $LingerAtMs - $NowMs
  if ($left -lt 0) { return 0 }
  return [int]$left
}

function Start-WpmProgress {
  <#
    Create the progress surface. OFF unless called: this is the only entry point, and nothing else in the
    engine calls it yet (0.30.0-rc.5 adds the setting that does).

    -Width/-Height are CLAMPED, not rejected: 240..1600 is the range the plan allows a caller to pick
    from, and the number actually used is reported back rather than assumed.
  #>
  param([int]$Width = 360, [int]$Height = 240, [int]$WaitMs = 2500, [string]$Lang = '', [string]$Preset = 'bottom-right', [int]$CustomX = 0, [int]$CustomY = 0)
  $w = [Math]::Max(240, [Math]::Min(1600, $Width))
  $h = [Math]::Max(240, [Math]::Min(1600, $Height))
  if ($script:WpmProgressRunspace -and $script:WpmProgressRunspace.RunspaceStateInfo.State -eq 'Opened') {
    return @{ started = $false; reused = $true; width = $w; height = $h; reason = 'already running' }
  }
  [WpmCtl]::ProgressReason = ''
  [WpmCtl]::ProgressAffinity = -1
  [WpmCtl]::ProgressTicks = 0
  [WpmCtl]::ProgressRendered = $false
  # THE LANGUAGE IS RESOLVED HERE, ONCE, EXACTLY AS THE HUD DOES IT: the pump's runspace cannot call
  # Get-WpmHudWord, so the resolved tag and the ONE matching table are copied in as data. A card that
  # looked the words up per tick would also be free to change language mid-life, which is a new bug.
  $resolvedLang = Resolve-WpmHudLang -Lang $Lang
  $words = @{}
  $table = $script:WpmHudStrings[$resolvedLang]
  if ($table) { foreach ($k in $script:WpmHudKeys) { $words[$k] = [string]$table[$k] } }
  [WpmCtl]::ProgressLang = [string]$resolvedLang
  [WpmCtl]::ProgressWords = $words
  $initial = Get-WpmProgressLines -Words $words -Action '' -Step 1 -ElapsedMs 0 -InjectedChars 0
  [WpmCtl]::ProgressTitle = [string]$initial.title
  [WpmCtl]::ProgressSubtitle = [string]$initial.subtitle
  [WpmCtl]::ProgressBody = [string]$initial.body
  $iss = [System.Management.Automation.Runspaces.InitialSessionState]::CreateDefault2()
  $rs = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace($iss)
  $rs.ApartmentState = [System.Threading.ApartmentState]::STA
  $rs.ThreadOptions = [System.Management.Automation.Runspaces.PSThreadOptions]::Default
  $rs.Open()
  if ($rs.RunspaceStateInfo.State -ne 'Opened') {
    return @{ started = $false; reused = $false; width = $w; height = $h; reason = "runspace failed to open: $($rs.RunspaceStateInfo)" }
  }
  $ps = [PowerShell]::Create()
  $ps.Runspace = $rs
  # The placement is computed HERE, on the caller's thread, and travels as four numbers: the window's own
  # runspace has no business reading the screen layout, and a rect that arrives as data is one a suite can
  # predict without owning a desktop.
  $vs = [WpmWin]::VirtualScreen()
  $rect = Get-WpmProgressRect -Preset $Preset -ScreenLeft ([int]$vs[0]) -ScreenTop ([int]$vs[1]) -ScreenWidth ([int]$vs[2]) -ScreenHeight ([int]$vs[3]) -Width $w -Height $h -CustomX $CustomX -CustomY $CustomY
  [WpmCtl]::ProgressPreset = [string]$rect.preset
  [void]$ps.AddScript($script:WpmProgressBody).AddArgument($w).AddArgument($h).AddArgument([int]$rect.left).AddArgument([int]$rect.top)
  $script:WpmProgressHandle = $ps.BeginInvoke()
  $script:WpmProgressRunspace = $rs
  $script:WpmProgressPowerShell = $ps
  $st = Get-WpmProgressState -WaitMs $WaitMs
  return @{ started = [bool]$st.running; reused = $false; width = $w; height = $h; reason = [string]$st.reason; state = $st }
}

function Get-WpmProgressState {
  param([int]$WaitMs = 2500)
  $deadline = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + $WaitMs
  while ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -lt $deadline -and -not [WpmCtl]::ProgressOn) {
    Start-Sleep -Milliseconds 50
  }
  $hwnd = [WpmCtl]::ProgressHwnd
  $ex = 0
  $rect = $null
  if ($hwnd -ne 0) {
    $ex = [WpmWin]::GetWindowLong([IntPtr]$hwnd, [WpmWin]::GWL_EXSTYLE)
    $rc = New-Object 'WpmWin+RECT'
    if ([WpmWin]::GetWindowRect([IntPtr]$hwnd, [ref]$rc)) {
      $rect = @{ left = [int]$rc.Left; top = [int]$rc.Top; right = [int]$rc.Right; bottom = [int]$rc.Bottom }
    }
  }
  return @{
    running = [bool][WpmCtl]::ProgressOn
    starting = (-not [WpmCtl]::ProgressOn) -and ($script:WpmProgressHandle -ne $null) -and
               (-not $script:WpmProgressHandle.AsyncWaitHandle.WaitOne(0))
    hwnd = [string]$hwnd
    rect = $rect
    affinity = [int][WpmCtl]::ProgressAffinity
    excluded = [bool]([WpmCtl]::ProgressAffinity -eq 17)
    ticks = [int][WpmCtl]::ProgressTicks
    rendered = [bool][WpmCtl]::ProgressRendered
    reason = [string][WpmCtl]::ProgressReason
    exStyle = '0x{0:X8}' -f $ex
    topmost = [bool]($ex -band [WpmWin]::WS_EX_TOPMOST)
    noActivate = [bool]($ex -band [WpmWin]::WS_EX_NOACTIVATE)
    transparent = [bool]($ex -band [WpmWin]::WS_EX_TRANSPARENT)
  }
}

function Step-WpmProgressLock {
  <#
    One tick of the lock, read from the REAL cursor. Kept separate from Update-WpmProgressLock so the
    decision function stays pure (a suite can drive it with any point) while the live path has exactly
    one place where the cursor is read.

    -ProgrammaticX/-ProgrammaticY are what the ENGINE last set the cursor to; the caller passes them (the
    takeover path records them), so this file needs no knowledge of how a takeover works.
  #>
  param(
    [int]$ProgrammaticX = -99999,
    [int]$ProgrammaticY = -99999,
    [int]$Tolerance = 2,
    [int]$HoverMs = 400,
    [int]$AwayMs = 1500,
    [int]$TickMs = 100
  )
  $p = [WpmWin]::Cursor()
  $parts = ([string]$p).Split(',')
  if ($parts.Count -lt 2) { return @{ ok = $false; reason = 'could not read the cursor' } }
  $cx = [int]$parts[0]; $cy = [int]$parts[1]
  [WpmCtl]::ProgressCursorX = $cx
  [WpmCtl]::ProgressCursorY = $cy
  $prog = $false
  if ($ProgrammaticX -ne -99999 -and $ProgrammaticY -ne -99999) {
    $prog = ([Math]::Abs($cx - $ProgrammaticX) -le $Tolerance -and [Math]::Abs($cy - $ProgrammaticY) -le $Tolerance)
  }
  $r = Update-WpmProgressLock -CursorX $cx -CursorY $cy -Programmatic $prog -HoverMs $HoverMs -AwayMs $AwayMs -TickMs $TickMs
  # Every key is present on BOTH branches: the arms read these under Set-StrictMode, and a key that exists
  # only on the success path is a difference the caller has to special-case (the same rule the HUD's
  # reused flag follows).
  $r.cursorX = $cx; $r.cursorY = $cy; $r.programmatic = $prog; $r.ok = $true; $r.reason = ''
  return $r
}

function Test-WpmProgressReady {
  return [bool]([WpmCtl]::ProgressOn -and [WpmCtl]::ProgressHwnd -ne 0)
}

function Set-WpmProgressFromTurn {
  <#
    THE ONE CALLER-FACING UPDATE (0.30.0-rc.3). Everything the card shows is derived here, from the turn's
    NUMBERS and the action's NAME -- never from the arguments. A caller cannot put a string on the card:
    there is no parameter that carries one, which is a stronger guarantee than filtering one.
  #>
  param([string]$Action = '', [int]$Step = 1, [int]$ElapsedMs = 0, [int]$InjectedChars = 0, [switch]$Done)
  $lines = Get-WpmProgressLines -Words ([hashtable][WpmCtl]::ProgressWords) -Action $Action -Step $Step -ElapsedMs $ElapsedMs -InjectedChars $InjectedChars -Done:$Done
  [WpmCtl]::ProgressTitle = [string]$lines.title
  [WpmCtl]::ProgressSubtitle = [string]$lines.subtitle
  [WpmCtl]::ProgressBody = [string]$lines.body
  [WpmCtl]::ProgressDone = [bool]$Done
  return $lines
}

function Update-WpmProgressLock {
  <#
    THE LOCK'S ONE DECISION, in one place so it can be tested without a hand on the mouse (0.30.0-rc.4).

    - Hover the badge for -HoverMs (default 400) and the card unlocks: it stops being click-through, the
      close button appears, and the owner can drag/close it.
    - Leave for -AwayMs (default 1500) and it locks again. Asymmetric on purpose: opening must feel
      immediate, closing must not happen while the hand is merely passing over the badge.
    - A cursor that the ENGINE moved (SetCursorPos through the takeover path) is NOT the owner. The
      comparison is against the last programmatic point, tolerance 2px, and it resets the hover clock --
      without this, an agent that parks the pointer on the badge while it acts would unlock the card it
      is not allowed to unlock, and the plan calls that out by name.
    - The card's own phase never changes here: locking is appearance plus one ex-style bit.

    Returns what it decided, so the caller (and the suite) reads the same numbers the pump acts on.
  #>
  param(
    [int]$CursorX,
    [int]$CursorY,
    [bool]$Programmatic = $false,
    [int]$HoverMs = 400,
    [int]$AwayMs = 1500,
    [int]$TickMs = 100
  )
  $l = [int][WpmCtl]::ProgressLockLeft; $t = [int][WpmCtl]::ProgressLockTop
  $r = [int][WpmCtl]::ProgressLockRight; $b = [int][WpmCtl]::ProgressLockBottom
  $hasBox = ($r -gt $l -and $b -gt $t)
  $inside = $false
  if ($hasBox) { $inside = ($CursorX -ge $l -and $CursorX -le $r -and $CursorY -ge $t -and $CursorY -le $b) }
  if ($Programmatic) {
    # The agent's own move: it neither counts as hovering nor as leaving. The clock RESETS rather than
    # pausing, so an agent that parks on the badge forever never accumulates the 400ms.
    [WpmCtl]::ProgressHoverMs = 0
    [WpmCtl]::ProgressAwayMs = 0
  } elseif ($inside) {
    [WpmCtl]::ProgressHoverMs = [int][WpmCtl]::ProgressHoverMs + $TickMs
    [WpmCtl]::ProgressAwayMs = 0
  } else {
    [WpmCtl]::ProgressAwayMs = [int][WpmCtl]::ProgressAwayMs + $TickMs
    [WpmCtl]::ProgressHoverMs = 0
  }
  $unlocked = [bool][WpmCtl]::ProgressUnlocked
  if (-not $unlocked -and [int][WpmCtl]::ProgressHoverMs -ge $HoverMs) { $unlocked = $true }
  elseif ($unlocked -and [int][WpmCtl]::ProgressAwayMs -ge $AwayMs) { $unlocked = $false }
  [WpmCtl]::ProgressUnlocked = $unlocked
  return @{
    inside = $inside
    hasBox = $hasBox
    hoverMs = [int][WpmCtl]::ProgressHoverMs
    awayMs = [int][WpmCtl]::ProgressAwayMs
    unlocked = $unlocked
    passThrough = [bool](-not $unlocked)
  }
}

function Set-WpmProgressText {
  <# A REQUEST, not an action: three field writes applied by the window's own pump. #>
  param([string]$Title = '', [string]$Subtitle = '', [string]$Body = '')
  if ($Title) { [WpmCtl]::ProgressTitle = $Title }
  [WpmCtl]::ProgressSubtitle = $Subtitle
  [WpmCtl]::ProgressBody = $Body
  return @{ title = [string][WpmCtl]::ProgressTitle; subtitle = $Subtitle; body = $Body }
}

function Set-WpmProgressLinger {
  <#
    Schedule the card's own departure (0.30.0-rc.5): -AfterMs from NOW, or -Cancel to hold it open.
    The stamp is absolute so repeated ticks cannot extend it -- the plan's 20s is 20s, not '20s since the
    last thing that happened', which is how a card stays on screen for the rest of the session.
  #>
  param([int]$AfterMs = 20000, [switch]$Cancel)
  if ($Cancel) {
    [WpmCtl]::ProgressLingerAtMs = [long]0
    return @{ ok = $true; lingerAtMs = [long]0; remainingMs = -1 }
  }
  $at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + [Math]::Max(0, $AfterMs)
  [WpmCtl]::ProgressLingerAtMs = [long]$at
  return @{ ok = $true; lingerAtMs = [long]$at; remainingMs = [int]$AfterMs }
}

function Test-WpmProgressExpired {
  <#
    Has the linger run out? A pure read of two numbers, so the caller can ask without stopping anything
    and the suite can assert the boundary (0 ms left is EXPIRED; -1 is 'nothing scheduled', not expired).
  #>
  param([long]$NowMs)
  $at = [long][WpmCtl]::ProgressLingerAtMs
  $left = Get-WpmProgressLingerRemaining -NowMs $NowMs -LingerAtMs $at
  return @{ scheduled = [bool]($at -gt 0); remainingMs = [int]$left; expired = [bool]($at -gt 0 -and $left -eq 0) }
}

function Update-WpmProgressTurn {
  <#
    Bind the card to a TURN, and report whether the caller is taking over a leftover (0.30.0-rc.5).

    A card left from the previous turn is NOT reused as-is: the new turn owns the surface, so its key and
    step replace the old ones and `replaces` counts the takeover. That counter is the honest answer to
    'did the leftover get taken over, or did two cards stack up', which is the failure a linger invites.
  #>
  param([string]$TurnKey = '', [int]$TurnStep = 1)
  $prevKey = [string][WpmCtl]::ProgressTurnKey
  $replaced = 0
  if ($TurnKey -and $prevKey -and $prevKey -ne $TurnKey) {
    $replaced = 1
    [WpmCtl]::ProgressReplaces = [int][WpmCtl]::ProgressReplaces + 1
  }
  if ($TurnKey) { [WpmCtl]::ProgressTurnKey = $TurnKey }
  [WpmCtl]::ProgressTurnStep = [int]$TurnStep
  return @{ turnKey = [string][WpmCtl]::ProgressTurnKey; turnStep = [int][WpmCtl]::ProgressTurnStep; replaced = $replaced; replaces = [int][WpmCtl]::ProgressReplaces }
}

function Stop-WpmProgress {
  param([int]$WaitMs = 2500)
  $hwnd = [WpmCtl]::ProgressHwnd
  $posted = $false
  if ($hwnd -ne 0) {
    try { $posted = [bool][WpmWin]::PostMessageW([IntPtr]$hwnd, [uint32][WpmWin]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero) } catch { $posted = $false }
  }
  $completed = $false
  if ($script:WpmProgressHandle) {
    $spin = 0
    while (-not $script:WpmProgressHandle.IsCompleted -and $spin -lt 6) { Start-Sleep -Milliseconds 50; $spin++ }
    $completed = [bool]$script:WpmProgressHandle.IsCompleted
  }
  # THE DISPATCHER IS ONLY OURS WHEN WE STARTED SOMETHING. [WpmCtl]::Dispatcher is a SINGLE field shared by
  # every layer (rail, card, flash, HUD), so reaching for it here after a no-op stop shuts down whichever
  # layer happens to be running -- measured: a bare Stop-WpmProgress while the rail was up killed the rail
  # thread and took the whole process down with no error line. That is the hazard this whole line of work
  # is about, and the guard is the handle: no handle, nothing of ours to end.
  if (-not $completed -and $script:WpmProgressHandle) {
    $d = [WpmCtl]::ProgressDispatcher
    if ($d) { try { [void]$d.InvokeShutdown() } catch { } }
    $spin = 0
    while ($script:WpmProgressHandle -and -not $script:WpmProgressHandle.IsCompleted -and $spin -lt 20) { Start-Sleep -Milliseconds 25; $spin++ }
    $completed = [bool]($script:WpmProgressHandle -and $script:WpmProgressHandle.IsCompleted)
  }
  if ($script:WpmProgressHandle) { try { $script:WpmProgressPowerShell.EndInvoke($script:WpmProgressHandle) | Out-Null } catch { } }
  if ($script:WpmProgressPowerShell) { try { $script:WpmProgressPowerShell.Dispose() } catch { }; $script:WpmProgressPowerShell = $null }
  if ($script:WpmProgressRunspace) { try { $script:WpmProgressRunspace.Dispose() } catch { }; $script:WpmProgressRunspace = $null }
  $script:WpmProgressHandle = $null
  $st = Get-WpmProgressState -WaitMs 150
  if (-not $st.running) {
    [WpmCtl]::ProgressHwnd = [int64]0
    [WpmCtl]::Window = $null
    [WpmCtl]::Timer = $null
    [WpmCtl]::ProgressDispatcher = $null
  }
  return @{ stopped = $true; completed = $completed; posted = $posted; state = $st }
}
