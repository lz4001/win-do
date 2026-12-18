function Wait-WpmCondition {
  <#
    POLL A CONDITION UNTIL IT HOLDS OR THE BUDGET RUNS OUT.

    WHY THIS EXISTS. A caller that clicks a button and then immediately reads the tree is guessing at
    how long the application takes to respond, and the usual way to make a guess safe is to sleep for
    longer than the worst case -- which costs that worst case on every call that did not need it. The
    alternative a model reaches for is retrying the whole action, which is exactly the retry loop this
    product exists to stop.

    THREE CONDITIONS, all read-only and all measured the same way the actions measure:
      element     an element matching elementName exists (and, with state=enabled, is enabled)
      window      the target window's title contains this substring (the "did it open" case)
      idle        no physical input for at least idleMs (the "is the owner done" case)

    NOT A REFUSAL WHEN IT TIMES OUT. A condition that never held is an ANSWER -- ok:false with
    detail=timeout and the elapsed time -- not a code. Every refusal in this product names a next step
    the caller can take; "it did not happen in 3 seconds" is a fact about the world, and the next step
    (wait longer, look at the window) is the caller's decision.

    100ms POLL, and no backoff: the things being waited on here are UI state changes that land in tens
    of milliseconds, so a backoff would add latency to exactly the cases that are about to succeed.
    The cost is one UIA query per 100ms against ONE window, which is bounded and measured.
  #>
  param(
    [IntPtr]$Hwnd,
    [string]$Condition = 'element',
    [string]$ElementName = '',
    [string]$State = 'exists',
    [string]$TitleContains = '',
    [int]$IdleMs = 0,
    [int]$TimeoutMs = 3000
  )

  $cond = ([string]$Condition).ToLowerInvariant()
  if (-not (@('element', 'window', 'idle') -contains $cond)) {
    return @{ ok = $false; code = 'invalid_argument'
      reason = "unknown condition '$Condition'; the closed set is element|window|idle" }
  }
  $timeout = [Math]::Max(0, [Math]::Min(30000, $TimeoutMs))
  $stateWanted = ([string]$State).ToLowerInvariant()
  if (-not (@('exists', 'enabled') -contains $stateWanted)) {
    return @{ ok = $false; code = 'invalid_argument'
      reason = "unknown state '$State'; the closed set is exists|enabled" }
  }

  $started = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $deadline = $started + $timeout
  $polls = 0
  $last = ''

  while ($true) {
    $polls++
    $held = $false
    switch ($cond) {
      'element' {
        if (-not $ElementName) {
          return @{ ok = $false; code = 'invalid_argument'
            reason = 'condition=element needs elementName' }
        }
        # The SAME probe the acting actions use, so "the element I waited for" and "the element I then
        # act on" are resolved by one rule. Ambiguity is reported rather than resolved here too: two
        # controls answering to the name will not become one by waiting.
        $probe = Get-WpmFacts -Hwnd $Hwnd -Action 'get' -ElementName $ElementName -X -1 -Y -1
        if ($probe.ambiguousTarget) {
          return @{ ok = $false; code = 'ambiguous_target'
            reason = "more than one element answers to '$ElementName'; waiting cannot resolve that" }
        }
        $el = $probe.uiaElement
        $held = ($null -ne $el)
        if ($held -and $stateWanted -eq 'enabled') {
          try { $held = [bool]$el.Current.IsEnabled } catch { $held = $false }
        }
        $last = if ($held) { 'element present' } else { 'element absent' }
      }
      'window' {
        if (-not $TitleContains) {
          return @{ ok = $false; code = 'invalid_argument'
            reason = 'condition=window needs titleContains' }
        }
        $title = ''
        # Txt is the existing accessor (GetWindowTextW); a missing window returns an empty string
        # rather than throwing, which reads as "the title does not contain the needle yet".
        try { $title = [string][WpmWin]::Txt($Hwnd) } catch { $title = '' }
        $held = ($title.ToLowerInvariant().Contains($TitleContains.ToLowerInvariant()))
        $last = "title is '" + $title + "'"
      }
      'idle' {
        if ($IdleMs -le 0) {
          return @{ ok = $false; code = 'invalid_argument'
            reason = 'condition=idle needs idleMs > 0' }
        }
        $age = [long][WpmWin]::LastInputAgeMs()
        # -1 is UNKNOWN, and unknown does not satisfy "the owner is away" -- the same rule the
        # user_active gate uses, so a wait cannot report idle where an action would refuse.
        $held = ($age -ge 0 -and $age -ge $IdleMs)
        $last = 'last input age ' + $age + 'ms'
      }
    }

    if ($held) {
      return @{ ok = $true; condition = $cond; elapsedMs = ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $started)
        polls = $polls; observed = $last }
    }
    if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $deadline) {
      # detail=timeout, NOT a refusal code: the wait ran correctly and the answer is "not yet".
      return @{ ok = $false; detail = 'timeout'; condition = $cond
        elapsedMs = ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $started)
        polls = $polls; observed = $last
        note = 'the condition did not hold inside timeoutMs; this is an answer, not a failure -- wait longer or inspect the window' }
    }
    Start-Sleep -Milliseconds 100
  }
}
