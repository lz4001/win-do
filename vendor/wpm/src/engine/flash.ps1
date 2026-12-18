# flash.ps1 -- the capture-outline flash (0.31.0-rc.4). ONE-SHOT, OPT-IN, SELF-ENDING.
#
# WHY A SEPARATE FILE FROM rail.ps1. The rail is a standing layer that lasts as long as a takeover; the
# flash is an event that lasts 400ms and then does not exist. Sharing a lifecycle would mean one of them
# is wrong: either the rail dies every 400ms or the flash stays on screen. They share the ARCHITECTURE
# (STA runspace + WPF + [WpmCtl] fields) and nothing else.
#
# THE ENVELOPE IS THREE PHASES, NOT A GRADIENT. A flash is an EVENT: a wind-up gives the eye a moment to
# notice something is about to happen, a short burst is the event itself, and a linear fade ends it. One
# ease-in-out curve would make the burst the middle of a slow swell -- which reads as the screen breathing,
# the wrong message for a one-shot.

Set-StrictMode -Version 2.0

if (-not ('WpmCtl' -as [type])) {
  . (Join-Path $PSScriptRoot 'win.ps1')
}

$script:WpmFlashBody = @'
param([int]$Left, [int]$Top, [int]$Width, [int]$Height)
try {
  Add-Type -AssemblyName PresentationFramework
  Add-Type -AssemblyName PresentationCore
  Add-Type -AssemblyName WindowsBase

  $win = [System.Windows.Window]::new()
  $win.Title = 'WpmFlash'
  $win.WindowStyle = [System.Windows.WindowStyle]::None
  $win.ResizeMode = [System.Windows.ResizeMode]::NoResize
  $win.ShowActivated = $false
  $win.ShowInTaskbar = $false
  $win.Topmost = $true
  $win.AllowsTransparency = $true
  $win.Background = [System.Windows.Media.Brushes]::Transparent
  $win.WindowStartupLocation = [System.Windows.WindowStartupLocation]::Manual
  $win.Left = [double]$Left
  $win.Top = [double]$Top
  $win.Width = [double]$Width
  $win.Height = [double]$Height

  # FOUR BARS, not a Border with a 2px outline: a Border draws INSIDE its own bounds, so the outline of
  # the captured rectangle would sit one pixel in and be a lie about what was taken. Bars sit exactly on
  # the edges.
  $canvas = [System.Windows.Controls.Canvas]::new()
  $canvas.Background = [System.Windows.Media.Brushes]::Transparent
  $col = [System.Windows.Media.Color]::FromArgb(255, 86, 134, 254)
  $thick = 2.0
  $bars = @(
    @{ w = [double]$Width; h = $thick; x = 0.0; y = 0.0 },
    @{ w = [double]$Width; h = $thick; x = 0.0; y = [double]($Height - $thick) },
    @{ w = $thick; h = [double]$Height; x = 0.0; y = 0.0 },
    @{ w = $thick; h = [double]$Height; x = [double]($Width - $thick); y = 0.0 }
  )
  foreach ($b in $bars) {
    $r = [System.Windows.Shapes.Rectangle]::new()
    $r.Width = [double]$b.w
    $r.Height = [double]$b.h
    $r.Fill = [System.Windows.Media.SolidColorBrush]::new($col)
    [System.Windows.Controls.Canvas]::SetLeft($r, [double]$b.x)
    [System.Windows.Controls.Canvas]::SetTop($r, [double]$b.y)
    [void]$canvas.Children.Add($r)
  }
  $win.Content = $canvas
  $win.Show()
  $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($win)).Handle
  [WpmCtl]::FlashHwnd = [int64]$hwnd

  $bits = [WpmWin]::WS_EX_TOPMOST -bor [WpmWin]::WS_EX_NOACTIVATE -bor [WpmWin]::WS_EX_TRANSPARENT -bor [WpmWin]::WS_EX_TOOLWINDOW
  [void][WpmWin]::AddExStyles($hwnd, $bits)

  # THE FLASH IS EXCLUDED FROM CAPTURE, like every other own surface: an outline that appeared in the
  # picture it was outlining would be a loop.
  if ([WpmWin]::CaptureAffinitySupported()) {
    [WpmCtl]::FlashAffinity = [int][WpmWin]::ApplyDisplayAffinity([IntPtr]$hwnd, [WpmWin]::WDA_EXCLUDEFROMCAPTURE)
  }

  [WpmCtl]::FlashAtMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $pump = [System.Windows.Threading.DispatcherTimer]::new()
  $pump.Interval = [TimeSpan]::FromMilliseconds(16)
  $pump.Add_Tick({
    try {
      $ms = [int]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [long][WpmCtl]::FlashAtMs)
      $env = [WpmCtl]::FlashEnvelope($ms)
      $win.Opacity = [double]$env
      [WpmCtl]::FlashAlpha = [double]$env
      if ($env -le 0.0 -and $ms -gt 120) {
        # SELF-ENDING, in the pump: the flash owns its own lifetime because nobody else can be asked to
        # close a window that lasts 400ms.
        #
        # CLOSING THE WINDOW IS NOT ENOUGH, and this cost three red arms to find: Dispatcher.Run() is a
        # message loop, not a window-lifetime scope. This window is the runspace's ONLY window and has
        # no owner, so WPF never calls Shutdown and Run() keeps pumping an empty queue forever -- the
        # timer stops, the window disappears, and the thread plus its hwnd live on until the process
        # dies. The HUD gets away with the same shape because Stop-WpmHud calls InvokeShutdown from the
        # outside; a self-ending surface has to be the one that says it is done.
        $pump.Stop()
        $win.Close()
        [WpmCtl]::FlashEndedAtMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown()
      }
    } catch {
      [WpmCtl]::FlashReason = $_.Exception.Message
    }
  })
  $pump.Start()
  [WpmCtl]::FlashDispatcher = [System.Windows.Threading.Dispatcher]::CurrentDispatcher
  [System.Windows.Threading.Dispatcher]::Run()
} catch {
  [WpmCtl]::FlashReason = $_.Exception.Message
} finally {
  [WpmCtl]::FlashOn = $false
  [WpmCtl]::FlashHwnd = [int64]0
  [WpmCtl]::FlashDispatcher = $null
}
'@

if (-not (Get-Variable -Name WpmFlashRunspace -Scope Script -ErrorAction SilentlyContinue)) {
  $script:WpmFlashRunspace = $null
  $script:WpmFlashPowerShell = $null
  $script:WpmFlashHandle = $null
}
function Get-WpmFlashRect {
  <# The region the flash will outline, through the pure rule (clamp, then fall back to the capture). #>
  param([int]$Left, [int]$Top, [int]$Right, [int]$Bottom, [int]$CapLeft, [int]$CapTop, [int]$CapRight, [int]$CapBottom)
  $r = [WpmCtl]::FlashRegion($Left, $Top, $Right, $Bottom, $CapLeft, $CapTop, $CapRight, $CapBottom)
  return @{ left = [int]$r[0]; top = [int]$r[1]; right = [int]$r[2]; bottom = [int]$r[3]
    width = [int]($r[2] - $r[0]); height = [int]($r[3] - $r[1])
    fellBack = [bool](($r[2] - $r[0]) -eq ($CapRight - $CapLeft) -and ($r[3] - $r[1]) -eq ($CapBottom - $CapTop)) }
}
function Start-WpmFlash {
  <#
    OUTLINE WHAT WAS JUST CAPTURED (0.31.0-rc.4, D's second borrowed item). A screenshot has a rectangle,
    and the caller has no way to see which part of the screen was taken; drawing it for a moment is the
    cheapest honest answer. Opt-in (markRegion) because a flash on every capture would be a disturbance
    the owner never asked for.

    -Left/-Top/-Right/-Bottom are the CAPTURE rectangle in screen pixels, so the outline and the image
    cannot disagree.
  #>
  param([int]$Left, [int]$Top, [int]$Right, [int]$Bottom, [int]$WaitMs = 1500)
  $w = [Math]::Max(1, $Right - $Left)
  $h = [Math]::Max(1, $Bottom - $Top)
  [WpmCtl]::FlashOn = $true
  [WpmCtl]::FlashLeft = $Left
  [WpmCtl]::FlashTop = $Top
  [WpmCtl]::FlashRight = $Right
  [WpmCtl]::FlashBottom = $Bottom
  [WpmCtl]::FlashAffinity = -1
  [WpmCtl]::FlashAlpha = 0.0
  $iss = [System.Management.Automation.Runspaces.InitialSessionState]::CreateDefault2()
  $rs = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace($iss)
  $rs.ApartmentState = [System.Threading.ApartmentState]::STA
  $rs.ThreadOptions = [System.Management.Automation.Runspaces.PSThreadOptions]::Default
  $rs.Open()
  if ($rs.RunspaceStateInfo.State -ne 'Opened') {
    [WpmCtl]::FlashOn = $false
    return @{ started = $false; hwnd = '0'; reason = "runspace failed to open: $($rs.RunspaceStateInfo)" }
  }
  $ps = [PowerShell]::Create()
  $ps.Runspace = $rs
  [void]$ps.AddScript($script:WpmFlashBody).AddArgument($Left).AddArgument($Top).AddArgument($w).AddArgument($h)
  $script:WpmFlashHandle = $ps.BeginInvoke()
  $script:WpmFlashRunspace = $rs
  $script:WpmFlashPowerShell = $ps
  # The flash is SELF-ENDING: windup+burst+fade is 400ms and the window closes itself. Waiting for it
  # here would block the caller's screenshot result on a decoration.
  $deadline = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + $WaitMs
  while ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -lt $deadline -and [WpmCtl]::FlashHwnd -eq 0 -and -not $script:WpmFlashHandle.IsCompleted) {
    Start-Sleep -Milliseconds 20
  }
  $hwnd = [WpmCtl]::FlashHwnd
  return @{ started = [bool]($hwnd -ne 0); hwnd = [string]$hwnd
    rect = @{ left = $Left; top = $Top; right = $Right; bottom = $Bottom; width = $w; height = $h }
    affinity = [int][WpmCtl]::FlashAffinity; reason = [string][WpmCtl]::FlashReason }
}

function Get-WpmFlashState {
  return @{
    running = [bool][WpmCtl]::FlashOn
    hwnd = [string][WpmCtl]::FlashHwnd
    alpha = [double][WpmCtl]::FlashAlpha
    affinity = [int][WpmCtl]::FlashAffinity
    excluded = [bool]([WpmCtl]::FlashAffinity -eq 17)
    reason = [string][WpmCtl]::FlashReason
  }
}

function Stop-WpmFlash {
  if ($script:WpmFlashHandle) {
    $spin = 0
    while (-not $script:WpmFlashHandle.IsCompleted -and $spin -lt 20) { Start-Sleep -Milliseconds 20; $spin++ }
    if ($script:WpmFlashHandle.IsCompleted) { try { $script:WpmFlashPowerShell.EndInvoke($script:WpmFlashHandle) | Out-Null } catch { } }
  }
  if ($script:WpmFlashPowerShell) { try { $script:WpmFlashPowerShell.Dispose() } catch { }; $script:WpmFlashPowerShell = $null }
  if ($script:WpmFlashRunspace) { try { $script:WpmFlashRunspace.Dispose() } catch { }; $script:WpmFlashRunspace = $null }
  $script:WpmFlashHandle = $null
  [WpmCtl]::FlashOn = $false
  [WpmCtl]::FlashHwnd = [int64]0
  return @{ stopped = $true }
}
