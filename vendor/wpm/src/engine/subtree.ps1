function Get-WpmSubtreeRows {
  <#
    Walk the tree from a CHOSEN root, optionally bounded by depth, and return the same row shape
    Get-WpmSnapshotTree produces -- so a drilled snapshot is the same kind of thing as a full one and
    a label from either resolves the same way.

    WHY A SEPARATE FILE. win.ps1 is already past 3900 lines and the 1000-line rule in AGENTS.md is
    about readable modules, not a formality. This function has one job and no dependency on the
    snapshot's cache/registry machinery.

    THE ONE MEASURED FACT THAT SHAPES IT (findings F10, scripts/probe-subtree-findall.ps1):
    FindAll(Descendants) from a subtree root returns EXACTLY the set "strictly below that root" in the
    whole-tree walk -- 34/34 RuntimeId-equal on a static window, and the subtree root never returns
    itself, matching the fact that a window-level FindAll never returns the window. So re-walking from
    the chosen element is not an approximation of filtering the full tree; it is the same set, for the
    cost of the subtree instead of the tree.

    Depth is the part FindAll cannot answer: it returns a flat set with no level information. Depth is
    therefore computed by walking parents with the ControlViewWalker, memoised by RuntimeId so each
    parent is asked once. depth=0 means "no limit" and takes the fast path: no parent walking at all,
    which is also what keeps the drill-free output identical to the pre-0.26 walk.

    Truncation reports WHERE to drill next. When the cap cuts the walk, the labels of the elements that
    still had unwalked descendants are returned as `drill` -- that turns "it got cut" from a dead end
    into the one instruction that makes the next call cheaper.
  #>
  param(
    [IntPtr]$Hwnd,
    [object]$RootElement,
    [string]$RootRuntimeId = '',
    [int]$Depth = 0,
    [int]$MaxElements = 300,
    [bool]$InteractableOnly = $true,
    [hashtable]$Frame = $null,
    [string]$RootLabel = '',
    [string]$Find = ''
  )
  $cap = [Math]::Max(1, [Math]::Min(5000, $MaxElements))
  $depthApplied = [Math]::Max(0, [Math]::Min(64, $Depth))

  if (-not $RootElement) {
    return @{ ok = $false; code = 'stale_snapshot'
      reason = 'the drill root could not be resolved; take a fresh snapshot and use a label from it' }
  }

  try {
    $all = $RootElement.FindAll([System.Windows.Automation.TreeScope]::Descendants,
      [System.Windows.Automation.Condition]::TrueCondition)
  } catch {
    return @{ ok = $false; code = 'uia_probe_failed'
      reason = 'the subtree could not be walked: ' + $_.Exception.Message }
  }
  $total = $all.Count

  # ---- depth filter (only when asked for) ----------------------------------------------------
  # Memoised parent chain: rid -> depth below the subtree root, or -1 for "not under it".
  $depthOf = @{}
  if ($RootRuntimeId) { $depthOf[$RootRuntimeId] = 0 }
  $walker = $null
  if ($depthApplied -gt 0) {
    try { $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker } catch { $walker = $null }
    if (-not $walker) { $depthApplied = 0 }
  }

  function Get-Rid($el) {
    try { return (@($el.GetRuntimeId()) -join '.') } catch { return '' }
  }

  function Get-DepthUnderRoot($el) {
    # Walk up until the chain reaches the subtree root. Bounded, and every visited ancestor is cached
    # so a deep tree costs one walk per new branch, not one per element.
    $chain = @()
    $cur = $el
    $d = -1
    $guard = 0
    while ($cur -and $guard -lt 256) {
      $r = Get-Rid $cur
      if (-not $r) { break }
      if ($depthOf.ContainsKey($r)) { $d = $depthOf[$r]; break }
      $chain += $r
      try { $cur = $walker.GetParent($cur) } catch { $cur = $null }
      $guard++
    }
    if ($d -lt 0) {
      foreach ($r in $chain) { if (-not $depthOf.ContainsKey($r)) { $depthOf[$r] = -1 } }
      return -1
    }
    # chain[0] is the element's own rid, chain[1] its parent, ... so its depth is d + chain.Count
    for ($i = 0; $i -lt $chain.Count; $i++) { $depthOf[$chain[$i]] = $d + $chain.Count - $i }
    return $depthOf[(Get-Rid $el)]
  }

  $pats = Get-WpmUiaCached
  $order = @('invoke', 'value', 'toggle', 'select', 'legacy')
  $rows = @()
  $truncated = $false
  $outsideFrame = 0
  $drill = @()

  for ($i = 0; $i -lt $total; $i++) {
    $el = $all[$i]

    if ($depthApplied -gt 0) {
      $d = Get-DepthUnderRoot $el
      if ($d -lt 0 -or $d -gt $depthApplied) { continue }
    }

    $off = $false
    try { $off = [bool]$el.Current.IsOffscreen } catch { continue }
    if ($off) { continue }

    $ct = ''; $nm = ''; $aid = ''
    try { $ct = ([string]$el.Current.ControlType.ProgrammaticName) -replace '^ControlType\.', '' } catch { continue }
    try { $nm = [string]$el.Current.Name } catch { }
    try { $aid = [string]$el.Current.AutomationId } catch { }

    # FIND is a substring filter over Name, AutomationId and ControlType -- the three fields a caller
    # can actually see in a frame. It exists because the alternative costs a full table: on a 71-element
    # window, asking "is there a Save button" by reading the whole frame is ~3.2k characters, and the
    # answer is one row. Case-insensitive and substring (not exact) on purpose: a caller narrowing by
    # "save" should not have to know whether the label is "Save", "Save as..." or "SaveChanges".
    # Labels are assigned AFTER filtering, so the numbers in a find result are positions in that
    # filtered list -- a label from it still resolves, because labels address the element itself.
    if ($Find) {
      $needle = $Find.ToLowerInvariant()
      $hay = (($nm + " " + $aid + " " + $ct).ToLowerInvariant())
      if (-not $hay.Contains($needle)) { continue }
    }

    $rc = @{ left = 0; top = 0; right = 0; bottom = 0 }
    try {
      $b = $el.Current.BoundingRectangle
      $rc = @{
        left = [int][Math]::Round($b.Left); top = [int][Math]::Round($b.Top)
        right = [int][Math]::Round($b.Right); bottom = [int][Math]::Round($b.Bottom)
      }
    } catch { }

    # Same rule as the full snapshot: a label exists to be pointed at INSIDE the capture, so an element
    # with no overlap with the frame gets no number. Counted, never silently dropped.
    if ($Frame) {
      $overlaps = ($rc.right -gt $Frame.left) -and ($rc.left -lt $Frame.right) -and
                  ($rc.bottom -gt $Frame.top) -and ($rc.top -lt $Frame.bottom)
      if (-not $overlaps) { $outsideFrame++; continue }
    }

    $kinds = @()
    foreach ($k in $order) {
      if (-not $pats.ContainsKey($k)) { continue }
      $obj = $null
      try { if ($el.TryGetCurrentPattern($pats[$k], [ref]$obj)) { } } catch { continue }
      if ($obj) { $kinds += $k }
    }
    if ($InteractableOnly -and $kinds.Count -eq 0) { continue }

    if ($rows.Count -ge $cap) {
      # The cap cut the walk. The element in hand still has descendants that were never described, so
      # its label is exactly the drill target for the next call. Two is enough to be useful and few
      # enough to stay a sentence.
      $truncated = $true
      if ($drill.Count -lt 2) { $drill += ($rows.Count + 1) }
      break
    }

    $rid = ''
    try { $rid = (@($el.GetRuntimeId()) -join '.') } catch { $rid = '' }

    $rows += @{
      label = ($rows.Count + 1)
      controlType = $ct
      name = $nm
      automationId = $aid
      runtimeId = $rid
      rect = $rc
      patterns = @($kinds)
    }
  }

  return @{
    ok = $true
    rows = @($rows)
    total = $total
    outsideFrame = $outsideFrame
    truncated = $truncated
    rootLabel = $RootLabel
    depthApplied = $depthApplied
    drill = @($drill)
  }
}
