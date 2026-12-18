# handoff-hud.ps1 -- THE RESIDENT HUMAN-CONTROL SURFACE (task_39).
#
# WHY THIS IS A PROCESS OF ITS OWN. The worker is spawned per call and exits with the response, so a
# HUD started inside a worker would die the moment it reported "ok". The person's lease, by contrast,
# outlives every call -- it is a file the next call reads. So the surface that is up *while a person
# drives* has to be something that also outlives a call: this script, running until the lease ends.
#
# WHAT IT IS AND IS NOT. It is a nose-and-button: it says who has the desktop, names the chord that
# hands it back, and writes the release when that chord (or the button) is pressed. It never captures
# the pointer, never takes the foreground, and never decides anything about the agent's permission --
# the refusal decision stays in the host half, which reads the same handoff.json this writes.
#
# THE THREE PHASES OF A HOLD, in order: acquire (unless -NoHold), show, wait. The wait ends on exactly
# two conditions -- the person released (chord/button), or the lease stopped being theirs (ttl expiry,
# an explicit release from another caller) -- and the reason is reported rather than inferred, because
# "the window went away" is the one thing the owner cannot check afterwards.
#
# OUTPUT is one JSON line on stdout: { hud: <state>, releasedBy, heldMs, lease }. `releasedBy` is
# `hud` when the person pressed the chord, `lease` when someone/something else ended it, `deadline`
# when -MaxMs ran out.
param(
  [int]$MaxMs = 600000,
  [string]$Lang = '',
  [int]$PollMs = 100,
  [switch]$NoHold,
  [switch]$KeepLease
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot   # this file lives in src/engine, next to the modules it loads
. (Join-Path $root 'win.ps1')
. (Join-Path $root 'hud.ps1')
. (Join-Path $root 'handoff.ps1')

$out = @{
  ok = $false
  releasedBy = ''
  heldMs = 0
  lease = $null
  hud = $null
  reason = ''
}

try {
  if (-not $NoHold) {
    $held = Invoke-WpmHandoff -Op 'hold' -TtlMs $MaxMs
    if (-not $held.ok) {
      $out.reason = 'the lease could not be taken'
      $out.lease = $held.lease
      $out | ConvertTo-Json -Depth 6 -Compress
      exit 2
    }
  }

  $start = Start-WpmHudHandoff -Action 'handoff' -MaxMs $MaxMs -Lang $Lang
  if (-not $start.ready) {
    # A hold with no surface is the exact failure this file exists to avoid: the desktop changes hands
    # with nothing on screen saying so. Hand the lease straight back and report it.
    if (-not $NoHold -and -not $KeepLease) { [void](Invoke-WpmHandoff -Op 'release') }
    $out.reason = [string]$start.reason
    $out | ConvertTo-Json -Depth 6 -Compress
    exit 3
  }
  $out.hud = $start

  $since = Get-Date
  $deadline = $since.AddMilliseconds($MaxMs)
  while ((Get-Date) -lt $deadline) {
    if ((Get-WpmHudReleaseRequest).requested) { $out.releasedBy = 'hud'; break }
    $lease = Read-WpmHandoffEffective
    if ([string]$lease.owner -ne 'human') { $out.releasedBy = 'lease'; break }
    Start-Sleep -Milliseconds $PollMs
  }
  if (-not $out.releasedBy) { $out.releasedBy = 'deadline' }

  if ($out.releasedBy -eq 'hud' -and -not $KeepLease) { [void](Invoke-WpmHandoff -Op 'release') }
  $out.lease = Get-WpmHandoffSummary (Read-WpmHandoffEffective)
  $out.heldMs = [int]((Get-Date) - $since).TotalMilliseconds
  $out.ok = $true
  [void](Stop-WpmHud)
} catch {
  $out.ok = $false
  $out.reason = $_.Exception.Message
  try { [void](Stop-WpmHud) } catch { }
} finally {
  # Written through [Console]::Out for the same reason worker.ps1 does it: a redirected pipeline must
  # not pad or swallow the one line the caller parses.
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Depth 6 -Compress))
  [Console]::Out.Flush()
}
