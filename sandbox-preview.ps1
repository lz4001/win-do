param(
  [string]$StateFile = ""
)
# Win Do isolated-desktop snapshot preview.
# Shown on the user's local desktop ONLY when an isolated-desktop task ends
# incomplete. Displays the last screenshot captured inside the isolated
# desktop (DWM live thumbnail cannot cross desktop boundaries).
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

if (-not $StateFile) { $StateFile = Join-Path $env:LOCALAPPDATA "win-do\sandbox_last.json" }
$shotPath = ""
$subTitle = "隔离桌面任务未完成"
if (Test-Path -LiteralPath $StateFile) {
  try {
    $st = Get-Content -LiteralPath $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($st.shotPath) { $shotPath = [string]$st.shotPath }
    if ($st.title) { $subTitle = [string]$st.title }
  } catch {}
}
$img = $null
if ($shotPath -and (Test-Path -LiteralPath $shotPath)) {
  try {
    $bytes = [IO.File]::ReadAllBytes($shotPath)
    $ms = New-Object IO.MemoryStream(,$bytes)
    $img = [System.Drawing.Image]::FromStream($ms)
  } catch { $img = $null }
}

$form = New-Object System.Windows.Forms.Form
$form.Text = "Win Do 隔离桌面预览"
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.TopMost = $true
$form.ShowInTaskbar = $true
$form.BackColor = [System.Drawing.Color]::White
$form.Width = 430
$form.Height = 340
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$form.Location = New-Object System.Drawing.Point(($wa.Right - $form.Width - 18), ($wa.Top + 18))
try {
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $r = 12
  $path.AddArc(0, 0, $r, $r, 180, 90)
  $path.AddArc($form.Width - $r, 0, $r, $r, 270, 90)
  $path.AddArc($form.Width - $r, $form.Height - $r, $r, $r, 0, 90)
  $path.AddArc(0, $form.Height - $r, $r, $r, 90, 90)
  $path.CloseFigure()
  $form.Region = New-Object System.Drawing.Region($path)
} catch {}

$closeRect = New-Object System.Drawing.Rectangle(($form.Width - 44), 8, 32, 30)
$state = @{ drag = $false; ox = 0; oy = 0 }

$form.Add_MouseDown({
  param($s, $e)
  if ($closeRect.Contains($e.Location)) { $form.Close(); return }
  $state.drag = $true
  $state.ox = $e.X
  $state.oy = $e.Y
})
$form.Add_MouseMove({
  param($s, $e)
  if ($state.drag) {
    $form.Left = $form.Left + ($e.X - $state.ox)
    $form.Top = $form.Top + ($e.Y - $state.oy)
  }
})
$form.Add_MouseUp({ param($s, $e) $state.drag = $false })

$form.Add_Paint({
  param($s, $e)
  $g = $e.Graphics
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
  $g.Clear([System.Drawing.Color]::White)
  $g.DrawRectangle((New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(210, 220, 232), 1)), 0, 0, $form.Width - 1, $form.Height - 1)
  # header
  $head = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(24, 34, 48))
  $sub = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(120, 132, 148))
  $f1 = New-Object System.Drawing.Font("Microsoft YaHei UI", 10.5, [System.Drawing.FontStyle]::Bold)
  $f2 = New-Object System.Drawing.Font("Microsoft YaHei UI", 8.5)
  $g.DrawString("Win Do 隔离桌面 · 未完成", $f1, $head, 14, 12)
  $titleTxt = $subTitle
  if ($titleTxt.Length -gt 26) { $titleTxt = $titleTxt.Substring(0, 26) + "…" }
  $g.DrawString($titleTxt, $f2, $sub, 15, 34)
  # close button
  $g.DrawString("✕", $f1, $sub, $closeRect.X + 10, $closeRect.Y + 6)
  # image area
  $imgRect = New-Object System.Drawing.Rectangle(12, 60, ($form.Width - 24), ($form.Height - 96))
  $bg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(244, 246, 249))
  $g.FillRectangle($bg, $imgRect)
  if ($img -ne $null) {
    $iw = $img.Width; $ih = $img.Height
    if ($iw -gt 0 -and $ih -gt 0) {
      $scale = [Math]::Min($imgRect.Width / $iw, $imgRect.Height / $ih)
      $dw = [int]($iw * $scale); $dh = [int]($ih * $scale)
      $dx = $imgRect.X + [int](($imgRect.Width - $dw) / 2)
      $dy = $imgRect.Y + [int](($imgRect.Height - $dh) / 2)
      $g.DrawImage($img, $dx, $dy, $dw, $dh)
    }
  } else {
    $g.DrawString("任务未完成，但隔离桌面还没有截图。`n可继续对话让 Win Do 继续处理。", $f2, $sub, $imgRect.X + 14, $imgRect.Y + 14)
  }
  # footer hint
  $g.DrawString("拖动移动 · 点右上角 ✕ 或按 Esc 关闭", $f2, $sub, 14, ($form.Height - 26))
})

$form.KeyPreview = $true
$form.Add_KeyDown({ param($s, $e) if ($e.KeyCode -eq [System.Windows.Forms.Keys]::Escape) { $form.Close() } })
$form.Add_Shown({ $form.Activate(); $form.Focus() })
# Allow sandboxd to close this static preview when a new session starts or finish ok runs.
$stopFlag = Join-Path $env:LOCALAPPDATA "win-do\sandbox_static_stop.txt"
$stopTimer = New-Object System.Windows.Forms.Timer
$stopTimer.Interval = 300
$stopTimer.Add_Tick({
  try {
    if (Test-Path -LiteralPath $stopFlag) {
      $stopTimer.Stop()
      $form.Close()
    }
  } catch {}
})
$stopTimer.Start()
[void]$form.ShowDialog()
$stopTimer.Stop()
if ($img -ne $null) { try { $img.Dispose() } catch {} }
# Cleanup after the user closes this preview: delete isolated-session screenshots + state.
try {
  $shotsFile = Join-Path $env:LOCALAPPDATA "win-do\sandbox_shots.txt"
  if (Test-Path -LiteralPath $shotsFile) {
    foreach ($line in (Get-Content -LiteralPath $shotsFile -Encoding UTF8)) {
      $p = $line.Trim()
      if ($p -and (Test-Path -LiteralPath $p)) { Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue }
    }
    Remove-Item -LiteralPath $shotsFile -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $StateFile) { Remove-Item -LiteralPath $StateFile -Force -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $stopFlag -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $env:LOCALAPPDATA "win-do\sandbox_static_pid.txt") -Force -ErrorAction SilentlyContinue
} catch {}