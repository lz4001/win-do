# handoff.ps1 -- WHO IS DRIVING THE DESKTOP RIGHT NOW, on the engine side.
#
# WHY THIS IS A FILE AND NOT WORKER MEMORY. The worker is spawned per call: every request is a new
# powershell process, so a lease held in a variable would be forgotten between the call that takes
# over and the call that releases. The state lives in %LOCALAPPDATA%\wpm\handoff.json next to the
# takeover latch and the audit log, which is also the one directory a human can open by hand when the
# desktop says something the tool does not.
#
# WHAT IT DOES NOT DO. It does not grab the mouse, mute input, or stop the agent's process. It answers
# one question -- "is a person at the keyboard/desktop right now?" -- and records when that stopped
# being true. The refusal decision that uses it lives on the Node side (lib/decide or the worker branch
# that reads this), so the two never disagree about who made the call.
#
# TTL IS ENFORCED ON READ, NOT BY A TIMER. There is no resident process to fire a timer, and a timer
# that silently misses is worse than none: any read that finds an expired human lease expires it, adds
# `autoReleased`, and audits the transition. `owner:"none"` is what the plan's verification reads.

function Get-WpmHandoffPath {
  $dir = Get-WpmDataDir
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  return (Join-Path $dir 'handoff.json')
}

function Get-WpmNowMs {
  return [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
}

function Read-WpmHandoffLease {
  # A corrupt or half-written file must not take the whole tool surface down: an unreadable lease is
  # reported as `none` (nobody holds the desktop), which is the safe direction for a permission gate
  # that only ever BLOCKS the agent when it positively knows a person is driving.
  $default = @{
    owner = 'none'
    since = 0
    expiresAt = 0
    lastHumanAt = 0
    lastAgentAt = 0
    autoReleased = $false
  }
  $path = Get-WpmHandoffPath
  if (-not (Test-Path -LiteralPath $path)) { return $default }
  try {
    $raw = Get-Content -LiteralPath $path -Raw -ErrorAction Stop
    if ([string]::IsNullOrWhiteSpace($raw)) { return $default }
    $obj = $raw | ConvertFrom-Json -ErrorAction Stop
  } catch {
    return $default
  }
  $owner = [string]$obj.owner
  if ($owner -notin @('none', 'agent', 'human')) { $owner = 'none' }
  return @{
    owner = $owner
    since = [long]($obj.since | ForEach-Object { $_ })
    expiresAt = [long]($obj.expiresAt | ForEach-Object { $_ })
    lastHumanAt = [long]($obj.lastHumanAt | ForEach-Object { $_ })
    lastAgentAt = [long]($obj.lastAgentAt | ForEach-Object { $_ })
    autoReleased = $false
  }
}

function Write-WpmHandoffLease($lease) {
  $path = Get-WpmHandoffPath
  $obj = [ordered]@{
    owner = [string]$lease.owner
    since = [long]$lease.since
    expiresAt = [long]$lease.expiresAt
    lastHumanAt = [long]$lease.lastHumanAt
    lastAgentAt = [long]$lease.lastAgentAt
  }
  # Temp-then-rename: a reader (the HUD, a second tool call) must never see a half-written lease and
  # conclude the desktop is free when it is not.
  $tmp = $path + '.tmp'
  ($obj | ConvertTo-Json -Compress) | Set-Content -LiteralPath $tmp -Encoding UTF8 -NoNewline
  Move-Item -LiteralPath $tmp -Destination $path -Force
  return $lease
}

function Get-WpmHandoffTtlClamp([object]$ttlMs) {
  $ttl = 600000
  if ($null -ne $ttlMs) {
    $n = 0.0
    if ([double]::TryParse([string]$ttlMs, [ref]$n)) { $ttl = [long]$n }
  }
  if ($ttl -lt 1000) { $ttl = 1000 }
  if ($ttl -gt 3600000) { $ttl = 3600000 }
  return $ttl
}

function Get-WpmHandoffSummary($lease) {
  # The shape both halves read. `handoffActive` is computed HERE rather than left to callers, because
  # two callers deriving it from three fields is how they start disagreeing.
  $now = Get-WpmNowMs
  $remaining = 0
  if ($lease.owner -eq 'human' -and $lease.expiresAt -gt 0) { $remaining = [Math]::Max(0, [long]$lease.expiresAt - $now) }
  $active = ($lease.owner -eq 'human' -and $remaining -gt 0)
  return [ordered]@{
    owner = $lease.owner
    since = $lease.since
    expiresAt = $lease.expiresAt
    remainingMs = $remaining
    lastHumanAt = $lease.lastHumanAt
    lastAgentAt = $lease.lastAgentAt
    handoffActive = $active
    autoReleased = [bool]$lease.autoReleased
  }
}

function Read-WpmHandoffEffective {
  <#
    The lease as it stands RIGHT NOW, with TTL enforced. Every caller uses this one: status, hold,
    release, and the per-response stamp. Expiry is idempotent (the second read finds owner=agent).
  #>
  $lease = Read-WpmHandoffLease
  if ($lease.owner -eq 'human' -and $lease.expiresAt -gt 0 -and $lease.expiresAt -le (Get-WpmNowMs)) {
    # The person's window ran out. The lease does not disappear -- it goes back to the agent, and the
    # transition is flagged so the host can put it in the audit log instead of it happening silently.
    $lease.owner = 'agent'
    $lease.since = Get-WpmNowMs
    $lease.expiresAt = 0
    $lease.lastAgentAt = Get-WpmNowMs
    $lease.autoReleased = $true
    [void](Write-WpmHandoffLease $lease)
  }
  return $lease
}

function Invoke-WpmHandoff {
  <#
    The three verbs, one implementation. `hold` is what a person (or the HUD's abort chord) asks for;
    `release` hands back; `status` reads. An unknown verb is a refusal in the closed set, never a
    guess -- silently treating "takeover" as "hold" would be a typo that changes ownership.
  #>
  param([string]$Op = 'status', [object]$TtlMs = $null)
  $verb = $Op.Trim().ToLowerInvariant()
  if ($verb -eq 'hold' -or $verb -eq 'takeover') {
    $ttl = Get-WpmHandoffTtlClamp $TtlMs
    $now = Get-WpmNowMs
    $lease = Read-WpmHandoffEffective
    $changed = ($lease.owner -ne 'human')
    $lease.owner = 'human'
    $lease.since = $now
    $lease.expiresAt = $now + $ttl
    $lease.lastHumanAt = $now
    $lease.autoReleased = $false
    [void](Write-WpmHandoffLease $lease)
    return @{ ok = $true; op = 'hold'; changed = $changed; lease = (Get-WpmHandoffSummary $lease) }
  }
  if ($verb -eq 'release') {
    $now = Get-WpmNowMs
    $lease = Read-WpmHandoffEffective
    $changed = ($lease.owner -eq 'human')
    $lease.owner = 'agent'
    $lease.since = $now
    $lease.expiresAt = 0
    $lease.lastAgentAt = $now
    $lease.autoReleased = $false
    [void](Write-WpmHandoffLease $lease)
    return @{ ok = $true; op = 'release'; changed = $changed; lease = (Get-WpmHandoffSummary $lease) }
  }
  if ($verb -eq 'status' -or $verb -eq '') {
    $lease = Read-WpmHandoffEffective
    return @{ ok = $true; op = 'status'; changed = $false; lease = (Get-WpmHandoffSummary $lease) }
  }
  return @{ ok = $false; op = $verb; refusal = 'invalid_argument'; error = 'op must be hold | release | status' }
}
