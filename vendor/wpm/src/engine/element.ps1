function Get-WpmElementProperty {
  <#
    ONE ELEMENT, ONE PROPERTY, ONE LINE. The alternative in the contract is a snapshot: a 71-element
    frame is ~3.2k characters to answer "is the Save button enabled", and the answer is a word. This
    action exists so a caller that already has a label (or a name) does not pay for a table it will
    not read.

    WHY IT IS A SEPARATE ACTION AND NOT A SNAPSHOT PARAMETER. A property read has a different failure
    surface from a walk: the label can be stale, the element can be gone, and the property can be
    unavailable for this control type. Folding it into snapshot would mean a snapshot call that
    sometimes returns a word and sometimes a table -- two shapes behind one action is the ambiguity
    this contract avoids everywhere else.

    THE PROPERTY SET IS CLOSED on purpose. Each name maps to one measured read, and an unknown name is
    invalid_argument rather than a guess: a caller asking for 'visible' must learn that this product
    spells it 'offscreen', not receive a plausible substitute.
  #>
  param(
    [IntPtr]$Hwnd,
    [int]$Label = 0,
    [string]$ElementName = '',
    [string]$SnapId = '',
    [string]$Property = 'value'
  )

  $want = ([string]$Property).ToLowerInvariant()
  $allowed = @('value', 'bounds', 'name', 'enabled', 'patterns', 'automationid', 'offscreen', 'controltype')
  if (-not ($allowed -contains $want)) {
    return @{ ok = $false; code = 'invalid_argument'
      reason = "unknown property '$Property'; the closed set is " + ($allowed -join '|') }
  }

  $el = $null
  $row = $null
  $resolvedBy = ''
  if ($Label -gt 0) {
    # A label is the cheap path and it keeps the frame's own meaning: it resolves to the element the
    # caller was looking at, not to whatever answers the name today.
    $res = Resolve-WpmSnapshotLabel -Hwnd $Hwnd -Label $Label -SnapId $SnapId
    if (-not $res.ok) {
      return @{ ok = $false; code = 'stale_snapshot'; reason = [string]$res.reason }
    }
    $el = $res.element
    $row = $res.row
    $resolvedBy = 'label=' + $Label
  } elseif ($ElementName) {
    # Naming an element is the SAME contract the acting actions use, including the ambiguity rule:
    # two elements answering to one name is ambiguous_target, never a first-match pick.
    $probe = Get-WpmFacts -Hwnd $Hwnd -Action 'get' -ElementName $ElementName -X -1 -Y -1
    if ($probe.ambiguousTarget) {
      return @{ ok = $false; code = 'ambiguous_target'
        reason = "more than one element answers to '$ElementName'; use its automationId or a label" }
    }
    # (ambiguousTarget is measured by the same two-pass scan the acting actions use, so a read and a
    # write can never disagree about which control a name means.)
    $el = $probe.uiaElement
    $resolvedBy = 'name=' + $ElementName
    if (-not $el) {
      return @{ ok = $false; code = 'unreachable'
        reason = "no element named '$ElementName' exposes a usable UIA pattern" }
    }
  } else {
    return @{ ok = $false; code = 'invalid_argument'
      reason = 'get needs label (from a snapshot this worker printed) or elementName' }
  }

  $value = $null
  try {
    switch ($want) {
      'value' {
        # The UIA ValuePattern is the only read that returns what the control CONTAINS. A control
        # without it (a Button, a Pane) has no value, and saying so is the answer -- not an empty
        # string, which would read as "the field is empty".
        $pats = Get-WpmUiaCached
        $obj = $null
        if ($pats.ContainsKey('value') -and $el.TryGetCurrentPattern($pats['value'], [ref]$obj) -and $obj) {
          $value = [string]$obj.Current.Value
        } else {
          # NOT A REFUSAL. The read succeeded; the answer is "this control has no value". Returning a
          # code here would say the CALL was wrong, and a Button that simply has no ValuePattern is a
          # fact about the control, not a mistake by the caller. null is the honest value, and the
          # note names the next step.
          return @{ ok = $true; property = 'value'; value = $null
            note = 'this control exposes no ValuePattern, so it has no value to read; try property=name, enabled, patterns or bounds'
            resolvedBy = $resolvedBy }
        }
      }
      'bounds' {
        $b = $el.Current.BoundingRectangle
        $value = @{
          left = [int][Math]::Round($b.Left); top = [int][Math]::Round($b.Top)
          right = [int][Math]::Round($b.Right); bottom = [int][Math]::Round($b.Bottom)
        }
      }
      'name' { $value = [string]$el.Current.Name }
      'enabled' { $value = [bool]$el.Current.IsEnabled }
      'offscreen' { $value = [bool]$el.Current.IsOffscreen }
      'automationid' { $value = [string]$el.Current.AutomationId }
      'controltype' { $value = ([string]$el.Current.ControlType.ProgrammaticName) -replace '^ControlType\.', '' }
      'patterns' {
        # Which of the five drivable patterns this element actually exposes. This is the fact a caller
        # needs before choosing an action, and it is measured rather than inferred from ControlType.
        $pats = Get-WpmUiaCached
        $kinds = @()
        foreach ($k in @('invoke', 'value', 'toggle', 'select', 'legacy')) {
          if (-not $pats.ContainsKey($k)) { continue }
          $obj = $null
          try { if ($el.TryGetCurrentPattern($pats[$k], [ref]$obj)) { } } catch { continue }
          if ($obj) { $kinds += $k }
        }
        $value = @($kinds)
      }
    }
  } catch {
    return @{ ok = $false; code = 'uia_probe_failed'
      reason = "reading $want threw: " + $_.Exception.Message }
  }

  return @{
    ok = $true
    property = $want
    value = $value
    resolvedBy = $resolvedBy
    # The row the frame printed, when the caller used a label: it lets a caller confirm it read the
    # element it meant (name/controlType) without a second call.
    element = if ($row) { @{ label = $row.label; name = $row.name; controlType = $row.controlType; automationId = $row.automationId } } else { $null }
  }
}
