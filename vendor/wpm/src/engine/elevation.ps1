# elevation.ps1 -- the worker's side of the privileged helper: identity, liveness, forwarding, launch.
#
# DOT-SOURCED BY worker.ps1, never run on its own. It is the client half; src/engine/elevation-helper.ps1
# is the server half. The two files share exactly one contract -- the canonical string that the HMAC signs
# -- and test/elevation-helper-test.ps1 pins that string byte for byte from BOTH implementations, because
# a signature scheme whose two sides disagree fails as `bad_hmac` on every call, which reads like an
# attacker and is actually a typo.
#
# WHY THE LAUNCH IS HERE AND NOT IN THE NODE HALF. spec.md/task_9 put it in lib/index.js as
# `ShellExecuteEx(verb='runas')`. That is the right shape for a Node host that owns its own process
# creation, but this worker IS a PowerShell process, and PowerShell has a first-party verb for
# "start this elevated": `Start-Process -Verb RunAs`. Reaching for shell32 from Node would mean a native
# addon or a second spawned PowerShell just to raise a third one -- more moving parts for the same UAC
# prompt. So the worker launches and re-checks the helper, and the Node half keeps the decision it is
# entitled to make (the OWNER's setting gate) and passes one boolean down. The permission still lives in
# exactly one place; only the syscall moved.
#
# WHY NOTHING IN THIS FILE MAY WRITE TO STDOUT. worker.ps1 rule 1: stdout is the JSON line protocol.
# Start-Process is captured, Add-Type is assigned to $null, and every status the caller needs travels in
# the returned hashtable.
$ErrorActionPreference = 'Stop'

# The elevation identity is per WORKER session, generated on first use and then reused. Regenerating it
# per call would mean re-launching the helper per click (one UAC prompt per action), and reusing one
# generated at module load would tie the token's lifetime to the file rather than to the session.
#
# THE GUARD IS NOT CEREMONY. An unconditional `$script:WpmElevState = $null` here CLOBBERS an identity that
# already exists, and this file gets dot-sourced more than once in a session: engine.ps1 loads it, and a
# test that dot-sources engine.ps1 after having already opened a pipe to a live helper would silently hand
# that helper a name and a key it never issued. Measured exactly that way -- every frame after the
# re-source came back `helper_absent`, which is indistinguishable from "the helper died", the one report
# this protocol must not produce by accident. Set-StrictMode is why the variable is declared at all (an
# uninitialized read throws), so it is declared conditionally rather than removed.
if (-not (Test-Path variable:script:WpmElevState)) { $script:WpmElevState = $null }

function Get-WpmElevationState {
  <#
    {guid, token, pipeName, helperPid, launchedMs, attempts, lastError, fromEnv}.

    The identity normally comes from the WORKER'S ENVIRONMENT, set by lib/engine.js when it spawns the
    sidecar: three parties address the same pipe (worker, helper, host), and a secret they all need must be
    generated once, by the party that also decides whether to ask for consent. Generated here as a fallback
    so a worker started by hand (worker.ps1 direct, or a test that dot-sources this file) still gets a
    private name instead of a shared default -- the failure mode of a fallback identity is two sessions on
    one machine driving each other's helper, and that is exactly what a per-session random name prevents.
    [guid]::NewGuid() is not documented as cryptographically strong, so the fallback bytes come from
    RandomNumberGenerator, which is.
  #>
  if ($script:WpmElevState) { return $script:WpmElevState }
  $envGuid = [string]$env:WPM_ELEV_GUID
  $envToken = [string]$env:WPM_ELEV_TOKEN
  $guid = ''
  $tok = ''
  $fromEnv = $false
  if ($envGuid -match '^[0-9a-f]{32}$' -and $envToken -match '^[0-9a-f]{64}$') {
    $guid = $envGuid; $tok = $envToken; $fromEnv = $true
  } else {
    $bytes = [byte[]]::new(16)
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $guid = ([System.Guid]::new($bytes)).ToString('N')
    $tb = [byte[]]::new(32)
    $rng2 = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng2.GetBytes($tb) } finally { $rng2.Dispose() }
    $tok = (([System.BitConverter]::ToString($tb)).Replace('-', '')).ToLowerInvariant()
  }
  $script:WpmElevState = @{
    guid = $guid
    pipeName = 'wpm-elev-' + $guid
    token = $tok
    fromEnv = $fromEnv
    helperPid = 0
    launchedMs = 0
    attempts = 0
    lastError = ''
  }
  return $script:WpmElevState
}

function Get-WpmElevPipeName { (Get-WpmElevationState).pipeName }

# ---- the shared canonical string -------------------------------------------------------------------
function Get-WpmElevCanonical {
  <#
    MUST equal Get-WpmCanonical in src/engine/elevation-helper.ps1:
      v1|<action>|<hwnd>|<child>|<x>|<y>|<textLength>|<replace:lower>|<caret>|<op>|<width>|<height>
    Invariant culture on every number: a locale that groups digits or uses a comma would make the two
    sides hash different strings on one machine and not another, which is the worst possible failure for an
    auth check (it works in CI and fails in the field, and it fails as a SECURITY refusal).
    The last three fields arrived with the `window` verb (0.23.0) and ride as empty/0 on every other verb,
    which is why the sentinel is still v1: an added tail field changes the signature on BOTH sides at once,
    and a mismatched pair is a fail-closed refusal rather than a silently weaker check.
  #>
  param([string]$Action, [long]$Hwnd, [long]$Child, [long]$X, [long]$Y,
        [string]$Text, [bool]$Replace, [string]$Caret,
        [string]$Op = '', [long]$Width = 0, [long]$Height = 0)
  $inv = [System.Globalization.CultureInfo]::InvariantCulture
  @(
    'v1', $Action,
    $Hwnd.ToString($inv), $Child.ToString($inv),
    $X.ToString($inv), $Y.ToString($inv),
    ([string]$Text).Length.ToString($inv),
    ([bool]$Replace).ToString().ToLowerInvariant(),
    $(if ($Caret) { $Caret } else { 'idle' }),
    $(if ($Op) { $Op } else { '' }),
    $Width.ToString($inv), $Height.ToString($inv)
  ) -join '|'
}

function Get-WpmElevHmacHex {
  param([string]$Canonical)
  $state = Get-WpmElevationState
  $key = [byte[]]::new($state.token.Length / 2)
  for ($i = 0; $i -lt $key.Length; $i++) { $key[$i] = [Convert]::ToByte($state.token.Substring($i * 2, 2), 16) }
  $hmac = [System.Security.Cryptography.HMACSHA256]::new($key)
  try { (([System.BitConverter]::ToString($hmac.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($Canonical)))).Replace('-', '')).ToLowerInvariant() }
  finally { $hmac.Dispose(); [Array]::Clear($key, 0, $key.Length) }
}

# ---- the round trip --------------------------------------------------------------------------------
function Send-WpmElevFrame {
  <#
    One connect, optionally one line out and one line back, one close. An EMPTY frame means "connect and
    leave", which is the liveness probe; a real frame is the round trip.
    THREE budgets, because the failure this guards is the helper being WEDGED rather than absent:
      OpenMs  how long to wait for a listener to exist (a helper that is starting)
      ReadMs  how long the pipe may take to answer
    Connect(timeout) cannot hang, and ReadLine() CAN -- an elevated helper sitting inside SendMessage to a
    hung target thread would never answer. So the read goes through ReadLineAsync().Wait(ms): this worker
    owns the host's tool loop, and a sidecar that refuses to answer must not be able to stop it. The
    checklist names this case: helper crash -> fall back to the refusal, never hang.
  #>
  param([string]$Frame, [int]$OpenMs = 400, [int]$RoundMs = 1800)
  $state = Get-WpmElevationState
  $out = @{ ok = $false; error = ''; raw = $null; latencyMs = 0 }
  $started = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $pipe = $null
  try {
    # Two overloads were tried and rejected on this CLR before the right shape was found, and the mistake
    # is worth recording because it produced a RUNTIME error in a dot-sourced file (no parse-gate signal):
    # .NET FRAMEWORK's NamedPipeClientStream has no bufferSize-taking ctor with an impersonation level
    # -- (server, pipe, direction, options, impersonation) is the widest form -- and PipeOptions has no
    # `Async` member, it is `Asynchronous`. A wrong enum name evaluates to $null, which fails overload
    # resolution as "no overload for 'new' takes 5 arguments": an error message about arity for a bug in
    # a name.
    $pipe = [System.IO.Pipes.NamedPipeClientStream]::new('.', $state.pipeName,
      [System.IO.Pipes.PipeDirection]::InOut, [System.IO.Pipes.PipeOptions]::Asynchronous,
      [System.Security.Principal.TokenImpersonationLevel]::Impersonation)
    $pipe.Connect($OpenMs)
    if ([string]::IsNullOrEmpty($Frame)) {
      # The probe: nothing was sent, so nothing is awaited. The helper reads EOF, answers nothing, and
      # returns to its accept loop.
      $out.ok = $true
    } else {
      $writer = [System.IO.StreamWriter]::new($pipe, [System.Text.UTF8Encoding]::new($false), 4096, $true)
      $writer.AutoFlush = $true
      $writer.Write($Frame + "`n")
      $writer.Flush()
      $reader = [System.IO.StreamReader]::new($pipe, [System.Text.Encoding]::UTF8, $false, 4096, $true)
      $task = $reader.ReadLineAsync()
      if (-not $task.Wait($RoundMs)) {
        $out.error = 'helper_timeout'
      } elseif ($null -eq $task.Result) {
        # null means the listener closed without answering: the helper is there but bailed (its own
        # watchdog fired between our connect and our frame). Distinct from a timeout, because the next step
        # the caller suggests differs.
        $out.error = 'helper_closed'
      } else {
        $out.raw = $task.Result
        $out.ok = $true
      }
    }
  } catch [System.TimeoutException] {
    $out.error = 'helper_absent'
  } catch {
    $out.error = 'pipe_error'
    $state.lastError = $_.Exception.Message
  } finally {
    try { if ($pipe) { $pipe.Dispose() } } catch { }
  }
  $out.latencyMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $started
  return $out
}

function Test-WpmElevHelperOnline {
  <#
    Liveness WITHOUT a command. Connect and close: the helper reads EOF, sends nothing, and goes back to
    its accept loop. This is deliberately not a `ping` ACTION -- the helper's action vocabulary is a fixed
    set of verbs over a window handle and nothing else, and adding a fifth "are you there" verb would put a
    privileged-process question in the same parser that answers "click this". A bare connect proves the one
    thing the caller needs (someone is listening on OUR name behind OUR DACL) and cannot be made to do
    anything else.
  #>
  $r = Send-WpmElevFrame -Frame '' -OpenMs 150
  return $(if ($r.ok) { $true } else { $false })
}

function Invoke-WpmElevated {
  <#
    Forward one already-authorised write to the helper and return the engine-shaped result:
      {ok, effect, verified, channel, detail, refusal, error, latencyMs, helperPid}
    `effect` follows the SAME vocabulary as the message door (engine.ps1): a delivery report is
    `reported-by-send`, and only the helper's own read-back of the control's length makes it
    `readback-verified`. The forwarding layer must not upgrade the claim on the way past -- a result that
    arrives from another process is still the same evidence about the same window.
  #>
  param(
    [Parameter(Mandatory)][ValidateSet('click', 'type', 'focus', 'window')][string]$Action,
    [long]$Hwnd = 0,
    [long]$Child = 0,
    [int]$X = -1,
    [int]$Y = -1,
    [string]$Text = '',
    [bool]$Replace = $false,
    [string]$Caret = 'idle',
    # Only `window` reads these. They still ride the canonical for every verb (as '' and 0), because a
    # signature that covered four fields on one call and seven on the next would be a signature whose
    # meaning depends on the caller rather than on the command.
    [string]$Op = '',
    [int]$Width = 0,
    [int]$Height = 0
  )
  $started = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $state = Get-WpmElevationState
  $res = @{
    ok = $false; effect = 'unverified'; verified = $false; channel = 'elevated-helper'
    detail = ''; refusal = ''; error = ''; latencyMs = 0; helperPid = [int]$state.helperPid
  }
  $canonical = Get-WpmElevCanonical -Action $Action -Hwnd $Hwnd -Child $Child -X $X -Y $Y `
    -Text $Text -Replace $Replace -Caret $Caret -Op $Op -Width $Width -Height $Height
  $frame = @{
    v = 1; hmac = (Get-WpmElevHmacHex -Canonical $canonical); action = $Action
    hwnd = $Hwnd; child = $Child; x = $X; y = $Y; text = $Text; replace = $Replace; caret = $Caret
    op = $Op; width = $Width; height = $Height
  } | ConvertTo-Json -Compress -Depth 3
  $sent = Send-WpmElevFrame -Frame $frame
  if (-not $sent.ok) {
    $res.error = [string]$sent.error
    $res.refusal = 'elevated_target'
    $res.detail = 'helper=' + $(switch ($sent.error) {
      'helper_absent' { 'not-listening' }
      'helper_timeout' { 'unresponsive' }
      'helper_closed' { 'exited-mid-call' }
      default { 'error' }
    })
    $res.latencyMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $started
    return $res
  }
  $parsed = $null
  try { $parsed = $sent.raw | ConvertFrom-Json } catch { $parsed = $null }
  if ($null -eq $parsed) {
    $res.error = 'bad_reply'; $res.refusal = 'elevated_target'
    $res.latencyMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $started
    return $res
  }
  $res.error = [string]$parsed.error
  $res.detail = [string]$parsed.detail
  $res.verified = [bool]$parsed.verified
  $res.ok = [bool]$parsed.ok
  if ($res.ok) {
    $res.effect = $(if ($res.verified) { 'readback-verified' } else { 'reported-by-send' })
  } else {
    $res.refusal = 'elevated_target'
  }
  $res.latencyMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $started
  return $res
}

# ---- launch ----------------------------------------------------------------------------------------
function Get-WpmElevHelperPath {
  # Sits beside this file in the package (scripts/check-pack.mjs lists src/engine/*.ps1 as required
  # content, and the packaged tree is flat, so $PSScriptRoot is the one honest answer).
  Join-Path $PSScriptRoot 'elevation-helper.ps1'
}

function Get-WpmSha256Hex {
  <#
    A file's SHA-256 as lowercase hex, or '' when it cannot be read.

    NOT `Get-FileHash`, and that is a measured reason rather than a style choice: `Get-FileHash` is a
    CMDLET, and cmdlet resolution depends on module autoload, which this machine's powershell arms lose
    depending on how they were spawned -- the digest came back populated from a directly spawned arm and
    empty from the one npm started, with the file sitting there readable both times. A security field that
    silently degrades with the launch environment is worse than one that does not exist, because it reads
    as agreement. SHA256 lives in mscorlib, the same assembly the P/Invoke block and the HMAC key already
    assume, so this cannot fail for a reason the rest of the file does not already depend on.

    FileShare ReadWrite: the helper may be starting while we hash, and a share-deny here would report the
    approved script as unreadable exactly when it matters.
  #>
  param([string]$Path)
  if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return '' }
  $fs = $null; $sha = $null
  try {
    $fs = [System.IO.File]::Open($Path, 'Open', 'Read', 'ReadWrite')
    $sha = [System.Security.Cryptography.SHA256]::Create()
    (([System.BitConverter]::ToString($sha.ComputeHash($fs))).Replace('-', '')).ToLowerInvariant()
  } catch { '' } finally {
    try { if ($fs) { $fs.Dispose() } } catch { }
    try { if ($sha) { $sha.Dispose() } } catch { }
  }
}

function Get-WpmElevHelperDigest {
  <#
    The helper script's own SHA-256, first 16 hex chars. THIS is the substitute for the Authenticode step the
    plan assumed: there is no exe to sign, so the reviewable fact is not a certificate chain but "which bytes
    did the owner consent to run at High IL". Two sides compute it -- the worker here, and the helper on its
    own file at start-up (see the `start` line in the audit log) -- and the two appearing in the same log
    under the same pipe name is what makes a script swapped between the consent and the command visible
    rather than invisible. Empty means unreadable, and an empty digest is REPORTED as empty: a status field
    that silently disappears looks identical to "the file is the one that was approved".
  #>
  $path = Get-WpmElevHelperPath
  $h = Get-WpmSha256Hex -Path $path
  if (-not $h) { return '' }
  return $h.Substring(0, 16).ToLowerInvariant()
}

function Start-WpmElevHelper {
  <#
    One UAC prompt, then the helper answers the pipe. Returns {ok, reason, pid, waitedMs}.

    -Verb RunAs is the ONLY thing here that raises, and it raises by ASKING -- the consent dialog is the
    product's boundary, not an obstacle to route around. That is also why no scheduled task and no service
    appears in this file: both would let the engine acquire High IL without a prompt the owner can see,
    which is the promise spec.md made when it chose on-demand elevation ("用户显式知情").

    The arguments carry the guid and the token. A command line is readable by other processes of the same
    user, and that is accepted, not overlooked: the same-user attacker already has everything this helper
    can do, so the token is an integrity check on the pipe rather than a secret from the user's own
    account. What the token DOES buy is protection against the machine-global pipe name being reached by a
    different logon session or a service context, which the DACL alone would not have covered.
  #>
  param([int]$OpenBudgetMs = 8000)
  $state = Get-WpmElevationState
  $started = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $out = @{ ok = $false; reason = ''; pid = 0; waitedMs = 0 }
  $helper = Get-WpmElevHelperPath
  if (-not (Test-Path -LiteralPath $helper)) { $out.reason = 'helper-script-missing'; return $out }
  $selfPid = [int][System.Diagnostics.Process]::GetCurrentProcess().Id
  $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $argLine = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $helper + '"' +
             ' -PipeGuid ' + $state.guid +
             ' -SessionToken ' + $state.token +
             ' -ParentPid ' + $selfPid
  $state.attempts += 1
  try {
    # -WindowStyle Hidden rather than -Verb RunAs alone: an elevated console window would sit on the
    # owner's desktop for the whole session. Hidden is not "invisible to the owner" -- the UAC dialog is
    # the visible part, and it is unavoidable by design.
    $p = Start-Process -FilePath $ps -ArgumentList $argLine -Verb RunAs -WindowStyle Hidden -PassThru
    $state.helperPid = [int]$p.Id
    $out.pid = [int]$p.Id
  } catch {
    # A declined UAC prompt arrives here as "操作已被用户取消" (or its English equivalent). That is a normal
    # outcome and it is reported as one: the owner said no, and the engine must go back to refusing writes
    # to that window -- not retry, which would re-prompt, and prompting twice for one "no" is harassment.
    $state.lastError = $_.Exception.Message
    $out.reason = 'launch_refused'
    $out.waitedMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $started
    return $out
  }
  # POLL FOR THE LISTENER rather than sleeping a fixed guess: the helper's own startup is Add-Type
  # compilation, which costs a second or two on a cold CLR and almost nothing on a warm one. The budget is
  # bounded and the answer is a bool, so the worst case is a refusal with a number attached.
  $deadline = $started + $OpenBudgetMs
  $online = $false
  while (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) -lt $deadline) {
    if (Test-WpmElevHelperOnline) { $online = $true; break }
    Start-Sleep -Milliseconds 200
  }
  $out.waitedMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $started
  if (-not $online) {
    $out.reason = 'pipe_not_opened'
    # The pid may exist while the pipe never opened (the helper threw during Add-Type and exited). Report
    # what is observable: whether the process is still there, so the two cases can be told apart.
    $alive = $true
    try { [void][System.Diagnostics.Process]::GetProcessById($out.pid) } catch { $alive = $false }
    $out.detail = "helperPid=$($out.pid) alive=$alive attempts=$($state.attempts)"
    $state.helperPid = 0
    return $out
  }
  $out.ok = $true
  $out.detail = "helperPid=$($out.pid) openedInMs=$($out.waitedMs) script=$(Get-WpmElevHelperDigest)"
  return $out
}

function Get-WpmElevStatus {
  # Reported to the host so the settings surface can say what is true instead of what was configured: the
  # switch being on is not the same as a High-IL process running, and the difference is the whole
  # on-demand design.
  $state = Get-WpmElevationState
  $online = Test-WpmElevHelperOnline
  $alive = $false
  if ($state.helperPid -gt 0) {
    $alive = $true
    try { [void][System.Diagnostics.Process]::GetProcessById([int]$state.helperPid) } catch { $alive = $false }
  }
  return @{
    online = [bool]$online
    helperPid = [int]$state.helperPid
    processAlive = [bool]$alive
    launchAttempts = [int]$state.attempts
    lastError = [string]$state.lastError
    helperSha256 = Get-WpmElevHelperDigest
  }
}
