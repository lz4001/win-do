# elevate.ps1 -- the one thing in this product that asks for UAC, kept in its own process on purpose.
#
# WHY A SEPARATE SCRIPT. The elevation prompt is answered by a HUMAN, and the time a human takes is not
# bounded by anything this plugin controls. Two consequences decide the shape:
#   * it must not run inside the worker. The worker answers the host's JSON-lines protocol under
#     requestTimeoutMs (default 20s); a worker parked on a consent dialog gets killed by that timeout, its
#     pid vanishes, and the helper -- if it ever started -- sees its parent gone and self-destructs. The
#     owner would be left holding a dialog that accomplished nothing.
#   * it must not run inside Node either. `ShellExecuteEx(verb='runas')` is the API that prompts, Node has
#     no FFI here (this plugin ships zero native dependencies), and reimplementing it through a spawned
#     powershell is exactly this file.
# So the host spawns THIS script, awaits it with its own budget, and reads one JSON line back. The plugin
# never blocks on a human anywhere else.
#
# WHY Start-Process AND NOT ShellExecuteEx P/Invoke. Same outcome (the consent dialog), one line instead
# of a struct marshalling block, and it inherits the PowerShell-5.1-only constraint the rest of the engine
# already lives with. There is no measured behaviour difference for a .ps1 target, and the simpler call is
# the one a reviewer can check.
#
# EXIT CODES: 0 with a JSON answer in all cases, including failure. A non-zero exit means this script
# itself broke, which the host reports as `action_failed` rather than as a refusal -- the distinction
# matters because every refusal in this product means "the engine decided", and a launcher that crashed is
# not an engine decision.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$PipeGuid,
  [Parameter(Mandatory = $true)][string]$SessionToken,
  [Parameter(Mandatory = $true)][long]$ParentPid,
  [string]$HelperPath = '',
  [int]$OpenBudgetMs = 20000,
  [int]$IdleMs = 120000
)
$ErrorActionPreference = 'Stop'

function Write-Answer($Bag) {
  [Console]::Out.WriteLine(($Bag | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}

$started = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$out = @{ ok = $false; reason = ''; helperPid = 0; waitedMs = 0; elevated = $false; il = '' }
try {
  if (-not $HelperPath) {
    $HelperPath = Join-Path $PSScriptRoot 'elevation-helper.ps1'
  }
  if (-not (Test-Path -LiteralPath $HelperPath)) {
    $out.reason = 'helper-script-missing'
    $out.detail = $HelperPath
    Write-Answer $out; exit 0
  }
  $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $argLine = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $HelperPath + '"' +
             ' -PipeGuid ' + $PipeGuid + ' -SessionToken ' + $SessionToken +
             ' -ParentPid ' + $ParentPid + ' -IdleMs ' + $IdleMs
  # -Verb RunAs is the prompt. -WindowStyle Hidden keeps a console on the owner's desktop for the life of
  # the session; the UAC dialog is the visible part, and it is unavoidable by design (an elevation the
  # owner cannot see is not on-demand elevation, it is a service).
  #
  # THIS LINE BLOCKS until the dialog is answered. That is the documented behaviour of the runas verb, and
  # it is why the caller (lib/elevation.js) runs us as a CHILD PROCESS with its own kill switch rather
  # than in-process: cancelling from the host means killing this pid, which leaves no helper behind.
  $p = Start-Process -FilePath $ps -ArgumentList $argLine -Verb RunAs -WindowStyle Hidden -PassThru
  $out.helperPid = [int]$p.Id
} catch {
  # A declined or cancelled consent arrives here ("操作已被用户取消" / "The operation was canceled by the
  # user"). It is a NORMAL outcome and is reported as one: the owner said no, and the engine goes back to
  # refusing writes to that window. Nothing retries this call -- prompting twice for one "no" is harassment.
  $out.reason = $(if ($_.Exception.Message -match 'cancel|取消') { 'consent_declined' } else { 'launch_failed' })
  $out.detail = [string]$_.Exception.Message
  $out.waitedMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $started
  Write-Answer $out; exit 0
}

# WAIT FOR THE LISTENER. Consent and startup are two different events: the dialog can be answered and the
# helper can still fail (Add-Type throws, the DACL comes out empty, the token is malformed) -- each of
# those exits the process, which the loop below notices rather than reporting a helper that only ever
# existed for a moment.
$online = $false
$deadline = $started + [Math]::Max(2000, $OpenBudgetMs)
while (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -lt $deadline) {
  $pipe = $null
  try {
    $pipe = [System.IO.Pipes.NamedPipeClientStream]::new('.', ('wpm-elev-' + $PipeGuid),
      [System.IO.Pipes.PipeDirection]::InOut, [System.IO.Pipes.PipeOptions]::Asynchronous,
      [System.Security.Principal.TokenImpersonationLevel]::Impersonation)
    $pipe.Connect(700)
    $online = [bool]$pipe.IsConnected
  } catch {
    # Every failure here is a wait-and-retry: absent (not up yet), access-denied (its DACL is not ours to
    # read), busy (a second waiter). Naming them separately would leak helper state into a reason string the
    # model reads, and none of them changes what the caller does next.
    $online = $false
  } finally {
    try { if ($pipe) { $pipe.Dispose() } } catch { }
  }
  if ($online) { break }
  $alive = $true
  try { [void][System.Diagnostics.Process]::GetProcessById([int]$out.helperPid) } catch { $alive = $false }
  if (-not $alive) { $out.reason = 'helper_exited'; break }
  Start-Sleep -Milliseconds 250
}
$out.waitedMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $started
if (-not $online) {
  if (-not $out.reason) { $out.reason = 'pipe_not_opened' }
  Write-Answer $out; exit 0
}
$out.ok = $true
$out.reason = 'online'
Write-Answer $out
exit 0
