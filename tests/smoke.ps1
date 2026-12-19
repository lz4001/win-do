# win-do smoke test (sandbox lifecycle + preview host + cleanup)
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tests\smoke.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $root) { $root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path) }
$sdExe = Join-Path $root 'bin\sandboxd.exe'
$stateDir = Join-Path $env:LOCALAPPDATA 'win-do'
$port = 47824
$tmp = Join-Path $env:TEMP ('windo-smoke-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

function Fail([string]$msg) { Write-Host "FAIL: $msg"; exit 1 }
function Pass([string]$msg) { Write-Host "PASS: $msg" }
function RunSd([string[]]$argv, [int]$timeoutMs = 15000) {
  $out = Join-Path $tmp ('out-' + [guid]::NewGuid().ToString('N') + '.txt')
  $err = Join-Path $tmp ('err-' + [guid]::NewGuid().ToString('N') + '.txt')
  $argLine = ($argv | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' '
  $p = Start-Process -FilePath $sdExe -ArgumentList $argLine -RedirectStandardOutput $out -RedirectStandardError $err -PassThru -WindowStyle Hidden
  if (-not $p.WaitForExit($timeoutMs)) {
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    Remove-Item $out,$err -ErrorAction SilentlyContinue
    return @{ raw = 'TIMEOUT'; json = $null }
  }
  $txt = (Get-Content $out -Raw -ErrorAction SilentlyContinue)
  $etxt = (Get-Content $err -Raw -ErrorAction SilentlyContinue)
  Remove-Item $out,$err -ErrorAction SilentlyContinue
  $raw = (($txt + $etxt) + '').Trim()
  $json = $null
  try { $json = $raw | ConvertFrom-Json } catch {}
  return @{ raw = $raw; json = $json }
}
function ListenCount { return @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue).Count }
function PreviewHostCount { return @(Get-Process preview-host -ErrorAction SilentlyContinue).Count }
function StaticPreviewCount {
  return @(Get-Process powershell -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*Win Do*' }).Count
}
function Cleanup {
  try {
    $sp = Join-Path $stateDir 'sandbox_static_stop.txt'
    if (Test-Path $sp) { Set-Content -Path $sp -Value '1' -Encoding ASCII }
    Start-Sleep -Milliseconds 600
    $pidFile = Join-Path $stateDir 'sandbox_static_pid.txt'
    if (Test-Path $pidFile) {
      $pid = 0; [void][int]::TryParse((Get-Content $pidFile -Raw -ErrorAction SilentlyContinue), [ref]$pid)
      if ($pid -gt 0) { Stop-Process -Id $pid -Force -ErrorAction SilentlyContinue }
    }
    if (ListenCount -gt 0 -or (PreviewHostCount -gt 0)) { [void](RunSd @('finish','ok',"$port")) }
  } catch {}
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

if (-not (Test-Path $sdExe)) { Fail 'missing bin\sandboxd.exe' }
foreach ($f in @('SKILL.md','README.md','server.mjs','lib\pure.mjs','lib\policy.mjs','LICENSE','VERSION','src\preview-host.cs','src\sandboxd.cs','bin\preview-host.exe','bin\wscall.exe','bin\winnative.exe','bin\winenum.exe','bin\virtual-cursor.exe','recipes\index.json','references\actions.md','tests\unit.mjs')) {
  if (-not (Test-Path (Join-Path $root $f))) { Fail "missing $f" }
}
Pass 'required files present'
$helpOut = & (Join-Path $root 'bin\wscall.exe') --help 2>$null | Out-String
if ($helpOut -notmatch '--warm') { Fail 'wscall --help missing --warm' }
Pass 'wscall --help lists --warm'
$skillLen = (Get-Item (Join-Path $root 'SKILL.md')).Length
if ($skillLen -gt 20000) { Fail "SKILL.md is too large ($skillLen bytes)" }
Pass "SKILL.md lightweight ($skillLen bytes)"
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  foreach ($js in @('server.mjs','bin\browser-run.mjs','workflows\taobao-cart.mjs')) {
    $p = Join-Path $root $js
    if (-not (Test-Path $p)) { continue }
    & node --check $p 2>$null
    if ($LASTEXITCODE -ne 0) { Fail "$js syntax check failed" }
  }
  Pass 'node syntax ok (server/browser-run/workflows)'
  & node (Join-Path $root 'tests\unit.mjs') 2>$null
  if ($LASTEXITCODE -ne 0) { Fail 'tests/unit.mjs failed' }
  Pass 'unit tests ok (pure/policy)'
}

if (ListenCount -gt 0 -or (PreviewHostCount -gt 0)) { Fail 'port 47824 or preview-host is busy; finish existing sandbox session first' }
try {
  # 1) bridge creates desktop + live preview
  $r = RunSd @('bridge',"$port")
  if (-not $r.json -or -not $r.json.ok -or -not $r.json.livePreview) { Fail "bridge failed: $($r.raw)" }
  Start-Sleep -Milliseconds 500
  $lc = [int](ListenCount); $pc = [int](PreviewHostCount)
  if ($lc -lt 1 -or $pc -lt 1) { Fail "bridge did not start listener/preview-host (raw=$($r.raw) listen=$lc preview=$pc)" }
  $titles = @(Get-Process preview-host -ErrorAction SilentlyContinue | ForEach-Object MainWindowTitle)
  if (-not ($titles | Where-Object { $_ -like '*Win Do*' })) { Fail "preview window title unexpected: $($titles -join '|')" }
  Pass 'bridge started desktop, bridge port and live preview'

  # 2) bridge again reuses the live session
  $r = RunSd @('bridge',"$port")
  if (-not $r.json -or -not $r.json.ok -or -not $r.json.reused) { Fail "bridge reuse failed: $($r.raw)" }
  $ph = [int](PreviewHostCount)
  if ($ph -lt 1) { Fail "reuse lost preview-host (raw=$($r.raw) preview=$ph)" }
  Pass 'bridge reuse keeps desktop and preview'

  # 3) finish ok closes everything and opens no preview
  $r = RunSd @('finish','ok',"$port")
  if (-not $r.json -or -not $r.json.ok -or $r.json.previewOpened) { Fail "finish ok failed: $($r.raw)" }
  Start-Sleep -Milliseconds 500
  $lc = [int](ListenCount); $ph = [int](PreviewHostCount)
  if ($lc -gt 0 -or $ph -gt 0) { Fail "finish ok left listener or preview-host (listen=$lc preview=$ph)" }
  Pass 'finish ok cleaned desktop/bridge/preview'

  # 4) finish incomplete opens static preview; stop flag closes it
  $r = RunSd @('bridge',"$port")
  if (-not $r.json -or -not $r.json.ok) { Fail "second bridge failed: $($r.raw)" }
  Start-Sleep -Milliseconds 600
  $r = RunSd @('finish','incomplete',"$port")
  if (-not $r.json -or -not $r.json.ok -or -not $r.json.previewOpened) { Fail "finish incomplete failed: $($r.raw)" }
  Start-Sleep -Milliseconds 1200
  $lc = [int](ListenCount); $ph = [int](PreviewHostCount); $spc = [int](StaticPreviewCount)
  if ($lc -gt 0 -or $ph -gt 0) { Fail "finish incomplete left live listener/preview (listen=$lc preview=$ph)" }
  if ($spc -lt 1) { Fail 'finish incomplete did not open static preview' }
  Pass 'finish incomplete opened static preview'
  Set-Content -Path (Join-Path $stateDir 'sandbox_static_stop.txt') -Value '1' -Encoding ASCII
  $closed = $false
  for ($i = 0; $i -lt 20; $i++) { Start-Sleep -Milliseconds 200; if ([int](StaticPreviewCount) -eq 0) { $closed = $true; break } }
  if (-not $closed) { Fail 'static preview did not close after stop flag' }
  Pass 'static preview closed and cleaned after stop flag'

  # 5) final clean state
  $r = RunSd @('finish','ok',"$port")
  Start-Sleep -Milliseconds 300
  $lc = [int](ListenCount); $ph = [int](PreviewHostCount); $spc = [int](StaticPreviewCount)
  if ($lc -gt 0 -or $ph -gt 0 -or $spc -gt 0) { Fail "residual processes or listener after smoke test (listen=$lc preview=$ph static=$spc)" }
  Pass 'no residual listener or preview process'
  Write-Host 'SMOKE OK'
} catch {
  Fail $_.Exception.Message
} finally {
  Cleanup
}