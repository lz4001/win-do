# win-do HUD v2 (overlay for wpm engine)
#  · 目标窗口「同层」绿色发光边框：插在目标窗口 z 序正上方，贴合可见边框(DWM 扩展边框)
#  · 目标窗口右下角「同层」状态小窗
#  · 屏幕置顶虚拟鼠标：从上一位置沿轨迹移到动作点，落点波纹提示，全程穿透不抢焦点
# 读 %TEMP%\windo_hud.json（由 call.py 写入），空闲 30s 自动退出。
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

if (-not ('HudApi' -as [type])) {
$cs = @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public class HudApi {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out RECT r, int size);
  public struct RECT { public int L; public int T; public int R; public int B; }
}
public class OverlayForm : Form {
  public OverlayForm() {
    this.SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint, true);
    this.ShowInTaskbar = false; this.FormBorderStyle = FormBorderStyle.None; this.StartPosition = FormStartPosition.Manual;
  }
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get { var cp = base.CreateParams; cp.ExStyle |= 0x08000000 | 0x00000020 | 0x00000080; return cp; }
  }
}
'@
Add-Type -TypeDefinition $cs -ReferencedAssemblies 'System.Windows.Forms','System.Drawing'
}

$stateFile = Join-Path $env:TEMP 'windo_hud.json'
$pidFile = Join-Path $env:TEMP 'windo_hud.pid'
if (Test-Path -LiteralPath $pidFile) {
  $old = (Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
  if ($old -and $old -ne $PID -and (Get-Process -Id $old -ErrorAction SilentlyContinue)) { exit }
}
Set-Content -LiteralPath $pidFile -Value $PID -Encoding ASCII

$SCREEN = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds

# ---------- 同层边框 + 同层状态窗（非 TopMost） ----------
$border = New-Object OverlayForm
$border.BackColor = [System.Drawing.Color]::FromArgb(60, 235, 150)
$border.Opacity = 0.70
$border.Size = New-Object System.Drawing.Size(8, 8)
$border.Location = New-Object System.Drawing.Point(-6000, -6000)
$border.Show()

$hud = New-Object OverlayForm
$hud.BackColor = [System.Drawing.Color]::FromArgb(18, 22, 26)
$hud.Opacity = 0.92
$hud.Size = New-Object System.Drawing.Size(360, 34)
$hud.Location = New-Object System.Drawing.Point(-6000, -6000)
$lbl = New-Object System.Windows.Forms.Label
$lbl.Dock = 'Fill'
$lbl.ForeColor = [System.Drawing.Color]::White
$lbl.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9)
$lbl.TextAlign = 'MiddleLeft'
$lbl.Padding = New-Object System.Windows.Forms.Padding(8, 0, 8, 0)
$lbl.BackColor = [System.Drawing.Color]::Transparent
$hud.Controls.Add($lbl)
$hud.Show()

# ---------- 置顶虚拟鼠标（点击穿透 / 不激活） ----------
$cursor = New-Object OverlayForm
$cursor.Location = New-Object System.Drawing.Point($SCREEN.X, $SCREEN.Y)
$cursor.Size = New-Object System.Drawing.Size($SCREEN.Width, $SCREEN.Height)
$cursor.BackColor = [System.Drawing.Color]::Fuchsia
$cursor.TransparencyKey = [System.Drawing.Color]::Fuchsia
$cursor.TopMost = $true

$script:curX = $SCREEN.X + [int]($SCREEN.Width / 2)
$script:curY = $SCREEN.Y + [int]($SCREEN.Height / 2)
$script:fromX = 0; $script:fromY = 0; $script:toX = 0; $script:toY = 0
$script:animStart = [long]0; $script:animDur = 420
$script:moving = $false
$script:rippleStart = [long]0
$script:trail = New-Object System.Collections.ArrayList
$script:lastSeq = [long]0
$script:cursorActive = $false
$script:lastFresh = [DateTime]::Now

$cursor.Add_Paint({
  param($s, $e)
  try {
    $g = $e.Graphics
    $g.Clear([System.Drawing.Color]::Fuchsia)
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    foreach ($tp in @($script:trail)) {
      $age = $now - [long]$tp.t
      if ($age -gt 650 -or $age -lt 0) { [void]$script:trail.Remove($tp); continue }
      $k = 1.0 - ($age / 650.0)
      $rad = [float](1.5 + 4.5 * $k)
      $c = [System.Drawing.Color]::FromArgb([int](40 + 70 * $k), [int](150 + 70 * $k), [int](100 + 35 * $k))
      $b = New-Object System.Drawing.SolidBrush($c)
      $g.FillEllipse($b, [float]($tp.x - $rad), [float]($tp.y - $rad), [float](2 * $rad), [float](2 * $rad))
      $b.Dispose()
    }
    $ra = $now - $script:rippleStart
    if ($ra -ge 0 -and $ra -lt 500) {
      $p = $ra / 500.0
      $rad = [float](6 + 30 * $p)
      $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(60, 235, 150), [float](3 - 2 * $p))
      $g.DrawEllipse($pen, [float]($script:toX - $rad), [float]($script:toY - $rad), [float](2 * $rad), [float](2 * $rad))
      $pen.Dispose()
    }
    if ($script:cursorActive) {
      $x = [float]$script:curX; $y = [float]$script:curY
      $pts = @(
        (New-Object System.Drawing.PointF($x, $y)),
        (New-Object System.Drawing.PointF($x, ($y + 19))),
        (New-Object System.Drawing.PointF(($x + 4.6), ($y + 14.6))),
        (New-Object System.Drawing.PointF(($x + 8.2), ($y + 22.6))),
        (New-Object System.Drawing.PointF(($x + 11.6), ($y + 21.0))),
        (New-Object System.Drawing.PointF(($x + 8.0), ($y + 13.2))),
        (New-Object System.Drawing.PointF(($x + 14.2), ($y + 13.2)))
      )
      $brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::Black)
      $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, 1.6)
      $g.FillPolygon($brush, [System.Drawing.PointF[]]$pts)
      $g.DrawPolygon($pen, [System.Drawing.PointF[]]$pts)
      $brush.Dispose(); $pen.Dispose()
    }
  } catch {}
})

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 50
$timer.Add_Tick({
  try {
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $st = $null
    if (Test-Path -LiteralPath $stateFile) {
      try { $st = Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json } catch {}
    }
    $fresh = $false
    if ($st) { $age = $now - [long]$st.ts; $fresh = ($age -ge -60000 -and $age -le 2500) }

    if (-not $fresh) {
      if ($border.Visible) { $border.Visible = $false }
      if ($hud.Visible) { $hud.Visible = $false }
    } else {
      $h = [IntPtr][long]$st.hwnd
      $okw = $false
      try { $okw = [HudApi]::IsWindowVisible($h) -and -not [HudApi]::IsIconic($h) } catch {}
      if (-not $okw) {
        if ($border.Visible) { $border.Visible = $false }
        if ($hud.Visible) { $hud.Visible = $false }
      } else {
        $r = New-Object HudApi+RECT
        $hr = 1
        try { $hr = [HudApi]::DwmGetWindowAttribute($h, 9, [ref]$r, 16) } catch {}
        if ($hr -ne 0) { [void][HudApi]::GetWindowRect($h, [ref]$r) }
        $w = $r.R - $r.L; $ht = $r.B - $r.T
        if ($w -gt 80 -and $ht -gt 80) {
          $t = 5
          $reg = New-Object System.Drawing.Region((New-Object System.Drawing.Rectangle(0, 0, $w, $ht)))
          $reg.Exclude((New-Object System.Drawing.Rectangle($t, $t, ($w - 2 * $t), ($ht - 2 * $t))))
          $border.Region = $reg
          if (-not $border.Visible) { $border.Visible = $true }
          [void][HudApi]::SetWindowPos($border.Handle, $h, $r.L, $r.T, $w, $ht, 0x10)
          $txt = [string]$st.text
          if ($lbl.Text -ne $txt) { $lbl.Text = $txt }
          $hx = $r.R - 360 - 12; $hy = $r.B - 34 - 12
          if ($hx -lt 0) { $hx = 12 }
          if ($hy -lt 0) { $hy = 12 }
          if (-not $hud.Visible) { $hud.Visible = $true }
          [void][HudApi]::SetWindowPos($hud.Handle, $h, $hx, $hy, 360, 34, 0x10)
          $script:lastFresh = [DateTime]::Now
        } else {
          if ($border.Visible) { $border.Visible = $false }
          if ($hud.Visible) { $hud.Visible = $false }
        }
      }
    }

    if ($st -and $st.click) {
      $seq = [long]$st.click.seq
      if ($seq -ne $script:lastSeq) {
        $script:lastSeq = $seq
        $script:fromX = $script:curX; $script:fromY = $script:curY
        $script:toX = [int]$st.click.x; $script:toY = [int]$st.click.y
        $script:animStart = $now
        $script:moving = $true
        $script:rippleStart = 0
        if (-not $script:cursorActive) { $script:cursorActive = $true; $cursor.Visible = $true }
        $script:trail.Clear()
      }
    }

    if ($script:moving) {
      $p = ($now - $script:animStart) / [double]$script:animDur
      if ($p -ge 1.0) {
        $script:curX = $script:toX; $script:curY = $script:toY
        $script:moving = $false
        $script:rippleStart = $now
      } else {
        $ease = 1.0 - [Math]::Pow(1.0 - $p, 3)
        $script:curX = [int]($script:fromX + ($script:toX - $script:fromX) * $ease)
        $script:curY = [int]($script:fromY + ($script:toY - $script:fromY) * $ease)
        [void]$script:trail.Add(@{ x = $script:curX; y = $script:curY; t = $now })
      }
    }

    if ($script:cursorActive) {
      if ((-not $script:moving) -and $script:rippleStart -gt 0 -and ($now - $script:rippleStart) -gt 1500) {
        $script:cursorActive = $false
        $cursor.Visible = $false
        $script:trail.Clear()
      } else {
        $cursor.Invalidate()
      }
    }
  } catch {}
})
$timer.Start()

$gc = New-Object System.Windows.Forms.Timer
$gc.Interval = 5000
$gc.Add_Tick({
  if ((([DateTime]::Now) - $script:lastFresh).TotalSeconds -gt 30) {
    $timer.Stop()
    $gc.Stop()
    $border.Close()
    $hud.Close()
    $cursor.Close()
    [System.Windows.Forms.Application]::Exit()
  }
})
$gc.Start()

[System.Windows.Forms.Application]::Run($hud)