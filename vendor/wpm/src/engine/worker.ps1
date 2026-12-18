# worker.ps1 -- the sidecar's line protocol: one JSON request in, one JSON response out.
#
# WHY A WORKER AND NOT A DIRECT CALL. Two constraints collide in this process model:
#   * UIA COM wants a single-threaded apartment (powershell.exe -STA), and
#   * the caller is a Node event loop that cannot block on a synchronous P/Invoke round trip
#     without stalling the host's own tool loop.
# A long-lived STA process speaking one-line-request/one-line-response satisfies both. The same
# shape was measured to work in the sibling competitor (Node registers tools, PS sidecar speaks JSON
# lines) and TS-1 in findings.md chose it for that reason -- not for elegance.
#
# THE PROTOCOL IS THE PRODUCT'S UNDERPINNING, so it is deliberately boring and total:
#   request   {"id":"<string>","action":"windows|click|type|focus|status|handoff", ...args}
#   response  {"id":"<string>","ok":true,"result":{...}}
#             {"id":"<string>","ok":false,"error":"<message>","code":"<refusal-or-empty>"}
#
# THREE RULES THAT COST A RUN EACH IF BROKEN:
#   1. NOTHING ELSE MAY TOUCH STDOUT. Add-Type, assembly loads and any stray Write-Output would
#      interleave with the protocol lines and the reader would parse rubbish. Every call whose
#      output is not the response is assigned to $null, and the response is written through
#      [Console]::Out directly so a redirected pipeline cannot swallow or pad it.
#   2. A BAD REQUEST MUST STILL GET AN ANSWER. A null id is a bug on the caller's side; answering
#      with an error keeps the caller's request map from leaking a permanently-pending entry.
#   3. STDOUT/STDIN ARE UTF-8. This host's ANSI codepage is GBK, and window titles plus typed text
#      are routinely non-ASCII: without this, Chinese text arrives as mojibake and every title match
#      silently fails -- the same class as the BOM-less .ps1 incident recorded in check-ps-bom.mjs.
#
# Exit is driven by stdin closing: the parent owns the lifetime, so the worker never decides to stop
# on its own (an idle-exit would race the next request).
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try { [Console]::InputEncoding = [System.Text.Encoding]::UTF8 } catch { }
$ProgressPreference = 'SilentlyContinue'

$EngineRoot = $PSScriptRoot
. (Join-Path $EngineRoot 'engine.ps1')
. (Join-Path $EngineRoot 'handoff.ps1')

function Write-Response([string]$Id, $Payload) {
  # Two-step because ConvertTo-Json is the only reliable serializer here, and because a response
  # that fails to serialize must still produce a protocol line rather than a silent stall.
  try {
    $line = $Payload | ConvertTo-Json -Depth 8 -Compress
  } catch {
    $line = '{"id":' + (ConvertTo-Json $Id -Compress) + ',"ok":false,"error":"response serialization failed: ' + ($_.Exception.Message -replace '"', "'") + '","code":""}'
  }
  [Console]::Out.WriteLine($line)
  [Console]::Out.Flush()
}

function Get-Arg($Bag, [string]$Name, $Default = $null) {
  if ($null -eq $Bag) { return $Default }
  if (-not ($Bag.PSObject.Properties.Name -contains $Name)) { return $Default }
  $v = $Bag.$Name
  if ($null -eq $v) { return $Default }
  return $v
}

# Announced once, on stderr, so the Node half can tell "the engine loaded" from "the process is up
# but the engine is not". It is a diagnostic only: no protocol line is written before a request.
[Console]::Error.WriteLine('wpm-worker ready engine=' + $EngineRoot)

function Invoke-WpmWorkerAction($req, [string]$action) {
  # ONE DISPATCH TABLE FOR EVERY ACTION, extracted from the request loop so a sequence batch can run
  # the SAME cases instead of a second, drifting copy. The loop owns the protocol (id, JSON framing,
  # and the catch that turns a throw into an error response); this function owns the action and
  # returns the payload, or $null when nothing was produced.
  switch ($action) {
      'handoff' {
        # WHO IS DRIVING (task_38). Three verbs over one file-backed lease: hold | release | status.
        # The ttl is clamped in handoff.ps1, and expiry is enforced on read there -- this branch only
        # forwards the request, so the rules live in one place.
        # The protocol envelope is { ok, result } for EVERY action; the lease rides inside `result`
        # (and the loop additionally stamps the effective lease on the envelope for the host's
        # ownership face). Returning the payload bare here made format() see no result at all.
        $r = Invoke-WpmHandoff -Op ([string](Get-Arg $req 'op' 'status')) -TtlMs (Get-Arg $req 'ttlMs' $null)
        return @{ ok = [bool]$r.ok; result = $r }
      }
      'windows' {
        $list = @(Get-WpmWindowList)
        return @{ ok = $true; result = @{ windows = $list; count = $list.Count } }
      }
      'monitors' {
        # Read-only, no target, no argument: the same enumeration the rail layout is sized from.
        return @{ ok = $true; result = (Get-WpmMonitorList) }
      }
      'status' {
        $st = Get-WpmStatus
        # task_51: the input desktop travels with status, because "the machine needs a person" is the
        # fact a caller cannot get from anywhere else and the one that explains every failed action.
        $st.desktop = Get-WpmInputDesktopInfo
        return @{ ok = $true; result = $st }
      }
      'overlay' {
        # Product surface (task_54): the marker + Ctrl+Alt+Q. `on` starts/stops the overlay thread;
        # `x`/`y` move the marker to the point the engine just acted on (the Node half calls this
        # after a successful action; the marker auto-hides).
        . (Join-Path $EngineRoot 'overlay.ps1')
        $on = [bool](Get-Arg $req 'on' $true)
        if ($on) {
          $r = Start-WpmOverlay
          # The handshake now waits for the SAME flag the verdict reports (OverlayOn, not the hwnd)
          # and says 'starting' when the budget merely expired -- so it can stay short and honest.
          # Patience above a genuinely slow start lives in the Node half's placement retry loop,
          # where a stop condition exists; a worker-side sleep cannot name one.
          $st = Get-WpmOverlayState -WaitMs 2500
        } else {
          $r = Stop-WpmOverlay
          $st = $r.state
        }
        $mx = [int](Get-Arg $req 'x' -1)
        $my = [int](Get-Arg $req 'y' -1)
        if ($on -and $mx -ge 0 -and $my -ge 0) { [void](Set-WpmOverlayMarker -X $mx -Y $my) }
        return @{ ok = $true; result = @{ start = $r; state = $st } }
      }
      'marker' {
        . (Join-Path $EngineRoot 'overlay.ps1')
        $mx = [int](Get-Arg $req 'x' -1)
        $my = [int](Get-Arg $req 'y' -1)
        $hide = [bool](Get-Arg $req 'hide' $false)
        $r = Set-WpmOverlayMarker -X $mx -Y $my -Hide:$hide
        return @{ ok = $true; result = $r }
      }
      'progress' {
        # 0.30.0-rc.2: the task-level card, OFF unless a caller asks. This branch exists BEFORE the setting
        # that will drive it (rc.5) because the "cost when off is zero" claim has to be measurable: with no
        # request there is no runspace, no window and no thread, and status carries no progress field.
        . (Join-Path $EngineRoot 'progress.ps1')
        $on = [bool](Get-Arg $req 'on' $false)
        if ($on) {
          # 0.30.0-rc.5: WHERE it goes travels as a PRESET NAME plus the custom point. The engine resolves
          # the name against the six it implements and reports the one it used, so a typo in the setting is
          # visible in `state.preset` instead of silently meaning bottom-right.
          $r = Start-WpmProgress -Width ([int](Get-Arg $req 'width' 360)) -Height ([int](Get-Arg $req 'height' 240)) -Lang ([string](Get-Arg $req 'lang' '')) `
            -Preset ([string](Get-Arg $req 'preset' 'bottom-right')) `
            -CustomX ([int](Get-Arg $req 'customX' 0)) -CustomY ([int](Get-Arg $req 'customY' 0))
          # 0.30.0-rc.3: the content is composed from the turn's NUMBERS and the action's NAME. There is no
          # field here that carries a caller's string, so a request cannot put one on the card.
          if ($r.started) {
            [void](Set-WpmProgressFromTurn -Action ([string](Get-Arg $req 'turnAction' '')) `
              -Step ([int](Get-Arg $req 'turnStep' 1)) `
              -ElapsedMs ([int](Get-Arg $req 'turnElapsedMs' 0)) `
              -InjectedChars ([int](Get-Arg $req 'injectedChars' 0)) `
              -Done:([bool](Get-Arg $req 'done' $false)))
            # 0.30.0-rc.5: the card belongs to a TURN. The key is written whether or not this call created
            # the window, so a leftover from the previous turn is taken over (and counted) rather than
            # inherited silently.
            [void](Update-WpmProgressTurn -TurnKey ([string](Get-Arg $req 'turnKey' '')) -TurnStep ([int](Get-Arg $req 'turnStep' 1)))
            # The linger is scheduled from the REQUEST's own answer, not from a timer that runs here: the
            # worker is a request/response process, so a sleep would block the next call. 0 = no linger.
            $lingerMs = [int](Get-Arg $req 'lingerMs' 20000)
            if ($lingerMs -gt 0) { [void](Set-WpmProgressLinger -AfterMs $lingerMs) } else { [void](Set-WpmProgressLinger -Cancel) }
          }
          $st = Get-WpmProgressState -WaitMs 2500
        } else {
          $r = Stop-WpmProgress
          $st = $r.state
        }
        return @{ ok = $true; result = @{ start = $r; state = $st } }
      }
      'pause' {
        # Owner control. Kept in the worker rather than in Node so the pause flag lives in exactly
        # one process: two copies would let a model bypass the pause by reaching whichever copy
        # forgot it.
        $on = [bool](Get-Arg $req 'on' $true)
        Set-WpmPaused $on 'owner'
        return @{ ok = $true; result = @{ paused = $on } }
      }
      'click' {
        # R3: takeover/keyInput travel as explicit request fields. The HOST half is what enforces the
        # settings gates (lib/index.js) and strips these fields when a gate is off, so a request that
        # arrives here with takeover=true was already authorised; the engine still re-checks the HUD.
        $r = Invoke-WpmAction -Hwnd ([string](Get-Arg $req 'hwnd' '')) -Action click `
          -X ([int](Get-Arg $req 'x' -1)) -Y ([int](Get-Arg $req 'y' -1)) `
          -SettleMs ([int](Get-Arg $req 'settleMs' 350)) `
          -Policy ([string](Get-Arg $req 'policy' 'balanced')) `
          -RequiredLevel ([int](Get-Arg $req 'requiredLevel' 0)) `
          -PolicyIdleMs ([int](Get-Arg $req 'policyIdleMs' 3000)) `
          -ForceUserActive:([bool](Get-Arg $req 'forceUserActive' $false)) `
          -Space ([string](Get-Arg $req 'space' 'screen')) `
          -ShotId ([string](Get-Arg $req 'shotId' '')) `
          -Label ([int](Get-Arg $req 'label' 0)) `
          -SnapId ([string](Get-Arg $req 'snapId' '')) `
          -Takeover:([bool](Get-Arg $req 'takeover' $false)) `
          -TakeoverMaxMs ([int](Get-Arg $req 'takeoverMaxMs' 10000)) `
          -KeyInject:([bool](([string](Get-Arg $req 'keyInput' 'none')) -eq 'inject')) `
          -TakeoverArmMs ([int](Get-Arg $req 'takeoverArmMs' 800)) `
          -TurnKey ([string](Get-Arg $req 'turnKey' '')) `
          -TurnStep ([int](Get-Arg $req 'turnStep' 0)) `
          -HudLanguage ([string](Get-Arg $req 'hudLanguage' '')) `
          -HudDoneMs ([int](Get-Arg $req 'hudDoneMs' 1500)) `
          -HelperAllowed:([bool](Get-Arg $req 'helperAllowed' $false))
        return @{ ok = $true; result = $r }
      }
      'type' {
        # caretPosition is forwarded as given: the engine's ValidateSet is the single place that decides
        # what values exist, and coercing an unknown value to 'idle' here would launder a caller bug into
        # a silent behaviour change -- the write would go through at the wrong caret and look like a
        # successful default. A bad value must fail loudly, at the one layer that owns the vocabulary.
        $r = Invoke-WpmAction -Hwnd ([string](Get-Arg $req 'hwnd' '')) -Action type `
          -Text ([string](Get-Arg $req 'text' '')) -ElementName ([string](Get-Arg $req 'elementName' '')) `
          -Label ([int](Get-Arg $req 'label' 0)) `
          -SnapId ([string](Get-Arg $req 'snapId' '')) `
          -CaretPosition ([string](Get-Arg $req 'caretPosition' 'idle')) `
          -Policy ([string](Get-Arg $req 'policy' 'balanced')) `
          -RequiredLevel ([int](Get-Arg $req 'requiredLevel' 0)) `
          -PolicyIdleMs ([int](Get-Arg $req 'policyIdleMs' 3000)) `
          -ForceUserActive:([bool](Get-Arg $req 'forceUserActive' $false)) `
          -Replace:([bool](Get-Arg $req 'replace' $false)) -SettleMs ([int](Get-Arg $req 'settleMs' 350)) `
          -Takeover:([bool](Get-Arg $req 'takeover' $false)) `
          -TakeoverMaxMs ([int](Get-Arg $req 'takeoverMaxMs' 10000)) `
          -KeyInject:([bool](([string](Get-Arg $req 'keyInput' 'none')) -eq 'inject')) `
          -TakeoverArmMs ([int](Get-Arg $req 'takeoverArmMs' 800)) `
          -TurnKey ([string](Get-Arg $req 'turnKey' '')) `
          -TurnStep ([int](Get-Arg $req 'turnStep' 0)) `
          -HudLanguage ([string](Get-Arg $req 'hudLanguage' '')) `
          -HudDoneMs ([int](Get-Arg $req 'hudDoneMs' 1500)) `
          -HelperAllowed:([bool](Get-Arg $req 'helperAllowed' $false))
        return @{ ok = $true; result = $r }
      }
      'scroll' {
        # 0.25.0: L4 when a message door serves the wheel, L2 when it has to be the UIA Scroll pattern.
        # The engine chooses; this case only forwards the geometry and the level the host computed.
        $r = Invoke-WpmAction -Hwnd ([string](Get-Arg $req 'hwnd' '')) -Action scroll `
          -X ([int](Get-Arg $req 'x' -1)) -Y ([int](Get-Arg $req 'y' -1)) `
          -DeltaX ([int](Get-Arg $req 'deltaX' 0)) -DeltaY ([int](Get-Arg $req 'deltaY' 0)) `
          -Policy ([string](Get-Arg $req 'policy' 'balanced')) `
          -RequiredLevel ([int](Get-Arg $req 'requiredLevel' 0)) `
          -PolicyIdleMs ([int](Get-Arg $req 'policyIdleMs' 3000)) `
          -ForceUserActive:([bool](Get-Arg $req 'forceUserActive' $false))
        return @{ ok = $true; result = $r }
      }
      'key' {
        # 0.25.0: L1 only. The host gate (keyInjectAllowed + takeover + the one-time approval) already
        # ran; the engine re-checks the foreground, because SendInput writes to whatever is in front.
        $r = Invoke-WpmAction -Hwnd ([string](Get-Arg $req 'hwnd' '')) -Action key `
          -KeyName ([string](Get-Arg $req 'key' '')) `
          -Modifiers ([string[]]@(Get-Arg $req 'modifiers' @())) `
          -Direction ([string](Get-Arg $req 'direction' 'press')) `
          -Policy ([string](Get-Arg $req 'policy' 'balanced')) `
          -RequiredLevel ([int](Get-Arg $req 'requiredLevel' 0)) `
          -PolicyIdleMs ([int](Get-Arg $req 'policyIdleMs' 3000)) `
          -ForceUserActive:([bool](Get-Arg $req 'forceUserActive' $false)) `
          -Takeover:([bool](Get-Arg $req 'takeover' $false)) `
          -TakeoverMaxMs ([int](Get-Arg $req 'takeoverMaxMs' 10000)) `
          -KeyInject:([bool]$true) `
          -TakeoverArmMs ([int](Get-Arg $req 'takeoverArmMs' 800)) `
          -TurnKey ([string](Get-Arg $req 'turnKey' '')) `
          -TurnStep ([int](Get-Arg $req 'turnStep' 0)) `
          -HudLanguage ([string](Get-Arg $req 'hudLanguage' '')) `
          -HudDoneMs ([int](Get-Arg $req 'hudDoneMs' 1500)) `
          -HelperAllowed:([bool](Get-Arg $req 'helperAllowed' $false))
        return @{ ok = $true; result = $r }
      }
      'drag' {
        # 0.25.0: the message door first (L4). The engine falls back to a refusal naming takeover rather
        # than half-dragging, so this case forwards the takeover fields too -- when a doorless target is
        # asked to drag with takeover:true the L1 path is the one that runs.
        $r = Invoke-WpmAction -Hwnd ([string](Get-Arg $req 'hwnd' '')) -Action drag `
          -X ([int](Get-Arg $req 'x' -1)) -Y ([int](Get-Arg $req 'y' -1)) `
          -DeltaX ([int](Get-Arg $req 'deltaX' 0)) -DeltaY ([int](Get-Arg $req 'deltaY' 0)) `
          -MouseButton ([string](Get-Arg $req 'mouseButton' 'left')) `
          -Policy ([string](Get-Arg $req 'policy' 'balanced')) `
          -RequiredLevel ([int](Get-Arg $req 'requiredLevel' 0)) `
          -PolicyIdleMs ([int](Get-Arg $req 'policyIdleMs' 3000)) `
          -ForceUserActive:([bool](Get-Arg $req 'forceUserActive' $false)) `
          -Takeover:([bool](Get-Arg $req 'takeover' $false)) `
          -TakeoverMaxMs ([int](Get-Arg $req 'takeoverMaxMs' 10000)) `
          -TakeoverArmMs ([int](Get-Arg $req 'takeoverArmMs' 800)) `
          -TurnKey ([string](Get-Arg $req 'turnKey' '')) `
          -TurnStep ([int](Get-Arg $req 'turnStep' 0)) `
          -HudLanguage ([string](Get-Arg $req 'hudLanguage' '')) `
          -HudDoneMs ([int](Get-Arg $req 'hudDoneMs' 1500)) `
          -HelperAllowed:([bool](Get-Arg $req 'helperAllowed' $false))
        return @{ ok = $true; result = $r }
      }
      'mouse' {
        # 0.25.0: L1 only, and the ONLY action that reaches src/engine/mouse-inject.ps1. Three host
        # gates already ran before this request existed (mouseInjectAllowed, policy 'full', takeover).
        $r = Invoke-WpmAction -Hwnd ([string](Get-Arg $req 'hwnd' '')) -Action mouse `
          -MouseButton ([string](Get-Arg $req 'mouseButton' 'left')) `
          -Direction ([string](Get-Arg $req 'direction' 'down')) `
          -Policy ([string](Get-Arg $req 'policy' 'balanced')) `
          -RequiredLevel ([int](Get-Arg $req 'requiredLevel' 0)) `
          -PolicyIdleMs ([int](Get-Arg $req 'policyIdleMs' 3000)) `
          -ForceUserActive:([bool](Get-Arg $req 'forceUserActive' $false)) `
          -Takeover:([bool](Get-Arg $req 'takeover' $false)) `
          -TakeoverMaxMs ([int](Get-Arg $req 'takeoverMaxMs' 10000)) `
          -TakeoverArmMs ([int](Get-Arg $req 'takeoverArmMs' 800)) `
          -TurnKey ([string](Get-Arg $req 'turnKey' '')) `
          -TurnStep ([int](Get-Arg $req 'turnStep' 0)) `
          -HudLanguage ([string](Get-Arg $req 'hudLanguage' '')) `
          -HudDoneMs ([int](Get-Arg $req 'hudDoneMs' 1500)) `
          -HelperAllowed:([bool](Get-Arg $req 'helperAllowed' $false))
        return @{ ok = $true; result = $r }
      }
      'sequence' {
        # 0.25.0: a batch runs INSIDE the worker. Two reasons, both measured-cost arguments: N steps
        # would otherwise be N process round trips through the request FIFO, and stopping on the first
        # refusal is only possible where the loop runs. The host has already judged the batch by its
        # loudest step and refused it WHOLE if the ceiling excluded that step, so reaching here means
        # every step was authorised.
        #
        # NOT A TRANSACTION, and the result says so: `completed` lists what ran, `refusedAt` names the
        # step that stopped it, and nothing is rolled back. A caller that needs atomicity must not use
        # a batch -- undoing a UI action is not something this product can promise.
        $steps = @(Get-Arg $req 'steps' @())
        if ($steps.Count -eq 0) {
          # The host refuses an empty batch before it ever builds a request (lib/index.js normalizeSteps),
          # but a DIRECT worker caller can still send one -- and answering '0/0 steps ran, ok:true' would
          # report a success for a batch that could not have done anything. Measured on 2025-12-07 by
          # test/primitives-test.mjs, which is the arm that now holds this.
          return @{ ok = $false; code = 'invalid_argument'; error = 'sequence needs a non-empty steps array; nothing ran' }
        }
        $completed = @()
        $refusedAt = $null
        $idx = 0
        foreach ($step in $steps) {
          $sat = [string](Get-Arg $step 'action' '')
          $sub = Invoke-WpmWorkerAction $step $sat
          $subResult = if ($null -ne $sub -and $sub.ContainsKey('result')) { $sub.result } else { @{} }
          $subCode = if ($subResult -is [hashtable] -and $subResult.ContainsKey('refusal')) { [string]$subResult.refusal } else { '' }
          $stepOk = ($null -ne $sub) -and ([bool]$sub.ok) -and ($subCode -eq '')
          $completed += @{ index = $idx; action = $sat; ok = [bool]$stepOk; code = $subCode; result = $subResult }
          if (-not $stepOk) {
            $refusedAt = @{ index = $idx; action = $sat; code = $subCode }
            break
          }
          $idx++
        }
        $batchOk = ($null -eq $refusedAt)
        return @{ ok = $true; result = @{ ok = [bool]$batchOk; completed = @($completed);
          refusedAt = $refusedAt; ranCount = @($completed).Count; requested = @($steps).Count;
          detail = $(if ($batchOk) { "sequence: $($completed.Count)/$(@($steps).Count) step(s) ran" } else { "sequence stopped at step $($refusedAt.index) ($($refusedAt.action)) with code '$($refusedAt.code)'; $($completed.Count) step(s) ran and none were undone" }) } }
      }
      'target' {
        # 0.25.0: the per-application consent probe. The HOST cannot map a hwnd to an executable -- that
        # is a process-table read, which only this half can do -- so allowlist mode asks here once per
        # target before the write. Read-only and side-effect free: it opens no window, presses nothing.
        # An unreadable owner answers ok=false with the reason, which the host turns into
        # app_consent_denied -- 'could not check' must never read as 'allowed'.
        $h = [IntPtr][int64]([string](Get-Arg $req 'hwnd' ''))
        Write-Response $id @{ id = $id; ok = $true; result = (Get-WpmWindowOwner -Hwnd $h) }
      }
      'hover' {
        # 0.25.0: L4 by construction -- no cursor, no button, no focus. The engine chooses between the
        # message door and the UIA element at the point, and refuses with hover_unavailable when neither
        # can answer, because an empty success would be indistinguishable from 'nothing is there'.
        $r = Invoke-WpmAction -Hwnd ([string](Get-Arg $req 'hwnd' '')) -Action hover `
          -X ([int](Get-Arg $req 'x' -1)) -Y ([int](Get-Arg $req 'y' -1)) `
          -SettleMs ([int](Get-Arg $req 'settleMs' 350)) `
          -Policy ([string](Get-Arg $req 'policy' 'balanced')) `
          -RequiredLevel ([int](Get-Arg $req 'requiredLevel' 0)) `
          -PolicyIdleMs ([int](Get-Arg $req 'policyIdleMs' 3000)) `
          -ForceUserActive:([bool](Get-Arg $req 'forceUserActive' $false))
        return @{ ok = $true; result = $r }
      }
      'focus' {
        $r = Invoke-WpmAction -Hwnd ([string](Get-Arg $req 'hwnd' '')) -Action focus `
          -ElementName ([string](Get-Arg $req 'elementName' '')) `
          -Label ([int](Get-Arg $req 'label' 0)) `
          -SnapId ([string](Get-Arg $req 'snapId' '')) `
          -SettleMs ([int](Get-Arg $req 'settleMs' 350)) `
          -Policy ([string](Get-Arg $req 'policy' 'balanced')) `
          -RequiredLevel ([int](Get-Arg $req 'requiredLevel' 0)) `
          -PolicyIdleMs ([int](Get-Arg $req 'policyIdleMs' 3000)) `
          -ForceUserActive:([bool](Get-Arg $req 'forceUserActive' $false)) `
          -Takeover:([bool](Get-Arg $req 'takeover' $false)) `
          -TakeoverMaxMs ([int](Get-Arg $req 'takeoverMaxMs' 10000)) `
          -HelperAllowed:([bool](Get-Arg $req 'helperAllowed' $false))
        return @{ ok = $true; result = $r }
      }
      # ---- 0.22.0 the privileged helper, read-only surface ---------------------------------------
      # STATUS ONLY. There is deliberately no `start` verb here: launching the helper blocks on a human
      # answering a UAC dialog, and a worker request is bounded by the host's requestTimeoutMs -- a worker
      # that sits waiting for consent gets killed by the timeout, its helper's parent vanishes with it, and
      # the owner is left with a prompt nobody answered. So the NODE half owns the launch (it can await the
      # child with its own budget and a real cancellation path) and the worker only reports what it can see:
      # whether a helper is answering the pipe this worker generated the name for.
      'elevation' {
        $st = Get-WpmElevStatus
        return @{ ok = $true; result = $st }
      }
      'snapshot' {
        # Read path (0.5.0). The cap comes from the host settings (snapshotMaxElements), which sends it
        # as maxElements; interactableOnly defaults ON because the whole point of the frame is to be
        # small enough for a decision, not to be an exhaustive dump.
        $r = Invoke-WpmAction -Hwnd ([string](Get-Arg $req 'hwnd' '')) -Action snapshot `
          -MaxElements ([int](Get-Arg $req 'maxElements' 300)) `
          -InteractableOnly ([bool](Get-Arg $req 'interactableOnly' $true)) `
          -SinceSnapId ([string](Get-Arg $req 'sinceSnapId' '')) `
          -RootLabel ([int](Get-Arg $req 'root' 0)) `
          -Depth ([int](Get-Arg $req 'depth' 0)) `
          -Intent ([string](Get-Arg $req 'intent' ''))
        return @{ ok = $true; result = $r }
      }
      'screenshot' {
        $r = Invoke-WpmAction -Hwnd ([string](Get-Arg $req 'hwnd' '')) -Action screenshot `
          -MarkRegion ([bool](Get-Arg $req 'markRegion' $false)) `
          -FullScreen ([bool](Get-Arg $req 'fullScreen' $false)) `
          -MaxWidth ([int](Get-Arg $req 'maxWidth' 0)) `
          -Region ([double[]](Get-Arg $req 'region' @())) `
          -MaxEdge ([int](Get-Arg $req 'maxEdge' 0)) `
          -ShotsKeep ([int](Get-Arg $req 'shotsKeep' 10))
        return @{ ok = $true; result = $r }
      }
      'wait' {
        # Read-only: it polls, it never acts. A timeout comes back as ok:false + detail=timeout rather
        # than a refusal code, because "it has not happened yet" is an answer.
        $r = Wait-WpmCondition -Hwnd ([IntPtr][long](Get-Arg $req 'hwnd' '0')) `
          -Condition ([string](Get-Arg $req 'condition' 'element')) `
          -ElementName ([string](Get-Arg $req 'elementName' '')) `
          -State ([string](Get-Arg $req 'state' 'exists')) `
          -TitleContains ([string](Get-Arg $req 'titleContains' '')) `
          -IdleMs ([int](Get-Arg $req 'idleMs' 0)) `
          -TimeoutMs ([int](Get-Arg $req 'timeoutMs' 3000))
        return @{ ok = $true; result = $r }
      }
      'get' {
        # A READ with no side effect: it touches no door, sends no input, and starts nothing. It is
        # dispatched here rather than through Invoke-WpmAction because that path measures doors and
        # builds a capability verdict, and a property read has no capability question to answer.
        $r = Get-WpmElementProperty -Hwnd ([IntPtr][long](Get-Arg $req 'hwnd' '0')) `
          -Label ([int](Get-Arg $req 'label' 0)) -ElementName ([string](Get-Arg $req 'elementName' '')) `
          -SnapId ([string](Get-Arg $req 'snapId' '')) -Property ([string](Get-Arg $req 'property' 'value'))
        return @{ ok = $true; result = $r }
      }
      'preview' {
        # Silent by construction: the marker is a click-through request and nothing is serialised into
        # any input queue. No proof window is produced -- there is no action to prove.
        $r = Invoke-WpmAction -Hwnd ([string](Get-Arg $req 'hwnd' '')) -Action preview `
          -X ([int](Get-Arg $req 'x' -1)) -Y ([int](Get-Arg $req 'y' -1))
        return @{ ok = $true; result = $r }
      }
      # ---- 0.7.0 desktop actions ---------------------------------------------------------------
      # These three are dispatched to Invoke-WpmDesktopAction rather than Invoke-WpmAction: they choose
      # no channel and cost no tier, so the door table has nothing to say about them. The SETTINGS gates
      # (appLaunchAllowed and its whitelist, the policy tier, the idle check) live in the host half and
      # have already been applied -- a request that reached here was authorised, exactly as with
      # takeover:true above, and the engine still re-checks what only it can see (a live hwnd, the real
      # window state after the call).
      'launch' {
        $argv = Get-Arg $req 'args' @()
        if ($null -eq $argv) { $argv = @() }
        $allow = Get-Arg $req 'allowList' @()
        if ($null -eq $allow) { $allow = @() }
        $r = Invoke-WpmDesktopAction -Action launch `
          -Target ([string](Get-Arg $req 'target' '')) `
          -Arguments $argv `
          -WaitMs ([int](Get-Arg $req 'waitMs' 3000)) `
          -Policy ([string](Get-Arg $req 'policy' 'balanced')) `
          -PolicyIdleMs ([int](Get-Arg $req 'policyIdleMs' 3000)) `
          -ForceUserActive:([bool](Get-Arg $req 'forceUserActive' $false)) `
          -AppLaunchAllowed:([bool](Get-Arg $req 'launchAllowed' $false)) `
          -AppLaunchAllow ([string[]]@($allow))
        return @{ ok = $true; result = $r }
      }
      'clipboard' {
        $r = Invoke-WpmDesktopAction -Action clipboard `
          -Op ([string](Get-Arg $req 'op' 'read')) `
          -Format ([string](Get-Arg $req 'format' 'text')) `
          -Text ([string](Get-Arg $req 'text' '')) `
          -ShotId ([string](Get-Arg $req 'shotId' '')) `
          -MaxChars ([int](Get-Arg $req 'maxChars' 65536))
        return @{ ok = $true; result = $r }
      }
      'window' {
        # 0.23.0: the third desktop action that can face an elevated target. `launch` and `clipboard` stay
        # un-forwarded on purpose -- an elevated helper holds no process-start and no clipboard write, so
        # for those two there is nothing to route TO.
        $r = Invoke-WpmDesktopAction -Action window `
          -Hwnd ([string](Get-Arg $req 'hwnd' '')) `
          -Op ([string](Get-Arg $req 'op' '')) `
          -X ([int](Get-Arg $req 'x' 0)) -Y ([int](Get-Arg $req 'y' 0)) `
          -Width ([int](Get-Arg $req 'width' 0)) -Height ([int](Get-Arg $req 'height' 0)) `
          -HelperAllowed:([bool](Get-Arg $req 'helperAllowed' $false))
        return @{ ok = $true; result = $r }
      }
      'hud' {
        # Product surface for tests and for the owner: start/stop the HUD on its own, so its window
        # properties can be measured without an action in flight (test/hud-test.ps1).
        . (Join-Path $EngineRoot 'hud.ps1')
        $on = [bool](Get-Arg $req 'on' $true)
        if ($on) {
          $r = Start-WpmHud -Action ([string](Get-Arg $req 'action' 'hud')) -MaxMs ([int](Get-Arg $req 'maxMs' 10000)) -ArmMs ([int](Get-Arg $req 'armMs' 0))
          $st = if ($r.state) { $r.state } else { Get-WpmHudState -WaitMs 100 }
        } else {
          $r = Stop-WpmHud
          $st = $r.state
        }
        return @{ ok = $true; result = @{ hud = $st } }
      }
      'takeover' {
        # Alias of 'hud' on purpose: the HUD IS the takeover precondition, so "takeover on" and "hud on"
        # are the same operation. Reported separately from the settings gate, which lives in the host.
        . (Join-Path $EngineRoot 'hud.ps1')
        $on = [bool](Get-Arg $req 'on' $true)
        if ($on) {
          $r = Start-WpmHud -Action 'takeover' -MaxMs ([int](Get-Arg $req 'maxMs' 10000)) -ArmMs 0
          $st = if ($r.state) { $r.state } else { Get-WpmHudState -WaitMs 100 }
        } else {
          $r = Stop-WpmHud
          $st = $r.state
        }
        return @{ ok = $true; result = @{ hud = $st; stance = 'takeover requires the host setting takeoverAllowed; the HUD is the hard precondition' } }
      }
      'abort' {
        # IMMEDIATE ANSWER, and it must not wait for anything. This is the host's signal -> worker path;
        # the FILE latch is the path the engine actually polls, so both are written here and the answer
        # goes out before any cleanup work could delay it.
        . (Join-Path $EngineRoot 'takeover.ps1')
        [WpmCtl]::TakeoverAbort = $true
        $latch = Get-WpmTakeoverLatchPath
        $written = $false
        try {
          $dir = Split-Path -Parent $latch
          if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
          Set-Content -LiteralPath $latch -Value 'abort' -Encoding ASCII -ErrorAction Stop
          $written = $true
        } catch { }
        return @{ ok = $true; result = @{ aborted = $true; latch = $latch; latchWritten = $written; flagSet = [bool][WpmCtl]::TakeoverAbort } }
      }
      'ping' {
        # `text` is echoed back verbatim. That is not decoration: the protocol's encoding is a real
        # failure surface on this host (ANSI codepage GBK), and an echo is the only way to prove a
        # non-ASCII string survives Node -> stdin -> PowerShell -> stdout -> Node unchanged. The tool
        # surface deliberately does not expose this action.
        $echo = [string](Get-Arg $req 'text' '')
        return @{ ok = $true; result = @{ pong = $true; pid = $PID; text = $echo; len = $echo.Length } }
      }
      default {
        return @{ ok = $false; error = "unknown action '$action'"; code = '' }
      }
  }
  return $null
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }            # parent closed stdin: orderly shutdown
  if ($line.Trim() -eq '') { continue }

  $req = $null
  try { $req = $line | ConvertFrom-Json } catch {
    Write-Response '' @{ id = ''; ok = $false; error = 'request is not valid JSON: ' + $_.Exception.Message; code = '' }
    continue
  }

  $id = [string](Get-Arg $req 'id' '')
  $action = [string](Get-Arg $req 'action' '')

  try {
    $payload = Invoke-WpmWorkerAction $req $action
    if ($null -ne $payload) {
      # The `id` belongs to the protocol, not to the action, so the dispatch function does not carry it.
      # Put it back HERE rather than inside every case: one place to get the correlation right.
      $payload['id'] = $id
      # The ownership face (task_40) rides on EVERY response, so a caller of any action can see who
      # held the desktop when it ran. One state-file read, and a broken file must never fail an action
      # that already succeeded -- the envelope is a report, not a prerequisite.
      # The handoff action already answered with the lease it acted on -- overwriting it with a second
      # read would erase the `autoReleased` flag that read is supposed to report.
      try {
        if (-not $payload.ContainsKey('lease')) { $payload['lease'] = Get-WpmHandoffSummary (Read-WpmHandoffEffective) }
      } catch { }
      Write-Response $id $payload
    }
  } catch {
    # The action threw. The engine's own refusals are returned as ok=$true results carrying
    # `refusal`; reaching here means something outside the decision table broke, so it is reported
    # as an error with the exception text rather than folded into a refusal code it does not own.
    Write-Response $id @{ id = $id; ok = $false; error = $_.Exception.Message; code = '' }
  }
}
