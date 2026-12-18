# input-inject.ps1 -- the ONE file allowed to call SendInput, and it can only ever construct a
# KEYBOARD event. (R3, spec.md §1)
#
# WHY KEYBOARD IS ALLOWED WHERE MOUSE IS NOT. Measured (findings §B): a terminal's text surface has
# three child HWNDs and none of them accepts WM_CHAR/WM_SETTEXT, so no message door exists; UIA exposes
# no pattern either. Its text can only be typed. A mouse event has an alternative that already exists
# (SetCursorPos shows the point, the message/UIA tier clicks), so mouse injection buys nothing and stays
# banned -- the gate forbids MOUSEEVENTF_* repo-wide, and this file never names it.
#
# THE THREE CONSTRAINTS THAT MATTER MORE THAN THE CAPABILITY (spec.md §1):
#   S1 FOREGROUND IS THE TARGET. SendInput delivers to the current foreground window, not to "the
#      window you meant". Measured with this host's own probe (scripts/probe-sendinput-unicode.ps1):
#      text sent while window B was foreground landed in B and NOT in A, even though A was the target
#      the caller had in mind. So the assertion below is not ceremony -- it is the difference between
#      typing into the terminal and typing into whatever the owner was writing.
#   S2 INTERRUPTIBLE PER CHARACTER. A 500-character payload must not be an uninterruptible burst: the
#      loop checks the caller's abort probe every 8 characters or 50ms and reports how many characters
#      actually went out.
#   S3 NO MOUSE. Only INPUT_KEYBOARD is constructed; there is no code path here that can move a pointer
#      or click (the gate enforces the constants' absence, not the intent).
#
# WHY KEYEVENTF_UNICODE AND NOT SCAN CODES. Unicode mode does not consult the keyboard layout, so it
# works on a DE layout and with Chinese/emoji payloads; scan-code mapping (VkKeyScan) mis-types on
# non-US layouts and dead keys. The price is documented rather than hidden: a Unicode-injected character
# carries no hardware scancode, and the rare target that only reads scancodes (some games, remote KVM)
# will ignore it.

Set-StrictMode -Version 2.0

if (-not ('WpmCtl' -as [type])) {
  . (Join-Path $PSScriptRoot 'win.ps1')
}

if (-not ('WpmInject' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class WpmInject
{
    [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT
    {
        public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
    }
    [StructLayout(LayoutKind.Sequential)] public struct INPUT
    {
        public uint type; public KEYBDINPUT ki; public int pad0; public int pad1;
    }

    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int cbSize);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);

    public const uint INPUT_KEYBOARD = 1;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint KEYEVENTF_UNICODE = 0x0004;

    static INPUT Make(ushort scan, uint flags) {
        INPUT i = new INPUT();
        i.type = INPUT_KEYBOARD;
        i.ki.wVk = 0;
        i.ki.wScan = scan;
        i.ki.dwFlags = flags;
        i.ki.time = 0;
        i.ki.dwExtraInfo = IntPtr.Zero;
        return i;
    }

    // One character = one down + one up, as a single SendInput call so the pair cannot be separated by
    // another process's input. Returns the number of events the OS accepted (0..2).
    public static uint SendChar(char c) {
        INPUT[] pair = new INPUT[2];
        pair[0] = Make((ushort)c, KEYEVENTF_UNICODE);
        pair[1] = Make((ushort)c, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP);
        return SendInput(2, pair, Marshal.SizeOf(typeof(INPUT)));
    }

    // 0.13.0 G6 (P0): one Unicode CODE POINT, sent atomically. A supplementary-plane character
    // (emoji: U+1F600 = D83D DE00) is a surrogate PAIR, and Windows only assembles it when the two
    // units arrive adjacent in the SAME SendInput batch -- two separate SendChar calls emit two
    // orphaned surrogates, which a lenient EDIT control stitches back (measured, findings P0-d) but
    // a strict DirectWrite/Chromium receiver is documented to drop. Four events, one batch:
    // highDown, lowDown, lowUp, highUp -- the pair lands correctly AND the receiver's own down/up
    // pairing per code unit stays intact. BMP code points keep the exact two-event path above.
    // Returns the number of events the OS accepted (0..2 BMP, 0..4 supplementary).
    public static uint SendCodePoint(int cp) {
        if (cp <= 0xFFFF) return SendChar((char)cp);
        INPUT[] quad = new INPUT[4];
        ushort hi = (ushort)(0xD800 + ((cp - 0x10000) >> 10));
        ushort lo = (ushort)(0xDC00 + ((cp - 0x10000) & 0x3FF));
        quad[0] = Make(hi, KEYEVENTF_UNICODE);
        quad[1] = Make(lo, KEYEVENTF_UNICODE);
        quad[2] = Make(lo, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP);
        quad[3] = Make(hi, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP);
        return SendInput(4, quad, Marshal.SizeOf(typeof(INPUT)));
    }

    // A named key with optional modifiers -- used where a target needs RETURN/TAB rather than text.
    // The modifiers are held for the duration of the press and released in reverse order.
    public static uint SendCombo(ushort vk, ushort[] mods) {
        int n = 2 * (mods.Length + 1);
        INPUT[] seq = new INPUT[n];
        int k = 0;
        foreach (ushort m in mods) { INPUT i = Make(m, 0); seq[k++] = i; }
        { INPUT d = Make(vk, 0); seq[k++] = d; }
        { INPUT u = Make(vk, KEYEVENTF_KEYUP); seq[k++] = u; }
        for (int j = mods.Length - 1; j >= 0; j--) { INPUT r = Make(mods[j], KEYEVENTF_KEYUP); seq[k++] = r; }
        return SendInput((uint)n, seq, Marshal.SizeOf(typeof(INPUT)));
    }

    // 0.25.0: ONE key event, for the `down`/`up` halves of a hold. SendCombo always sends a matched
    // pair, which is right for a press and wrong for a hold -- a `down` that also released would make a
    // drag impossible. Flags carry KEYEVENTF_KEYUP for the release half.
    public static uint SendOne(ushort vk, uint flags) {
        INPUT[] one = new INPUT[1];
        one[0] = Make(vk, flags);
        return SendInput(1, one, Marshal.SizeOf(typeof(INPUT)));
    }

    public static string ForegroundClass() {
        IntPtr fg = GetForegroundWindow();
        return fg.ToInt64().ToString();
    }
    public static string RootOf(string hwnd) {
        IntPtr h = new IntPtr(long.Parse(hwnd));
        IntPtr root = GetAncestor(h, 2);
        return root.ToInt64().ToString();
    }
}
'@
}

function Test-WpmTargetForeground {
  # S1's assertion. A child of the target counts (the foreground is often the child control), which is
  # why this compares ROOTS rather than exact handles.
  param([string]$Hwnd)
  if (-not $Hwnd) { return @{ ok = $false; foreground = ''; reason = 'no target hwnd' } }
  $fg = [WpmInject]::ForegroundClass()
  if (-not $fg -or $fg -eq '0') { return @{ ok = $false; foreground = ''; reason = 'no foreground window' } }
  $fgRoot = [WpmInject]::RootOf($fg)
  $targetRoot = [WpmInject]::RootOf($Hwnd)
  $match = ($fg -eq $Hwnd) -or ($fgRoot -eq $targetRoot)
  return @{ ok = [bool]$match; foreground = $fg; foregroundRoot = $fgRoot; targetRoot = $targetRoot
    reason = if ($match) { '' } else { 'the foreground window is not the target; sending input would write into the wrong application' } }
}

function Send-WpmKeyText {
  # PER-CHARACTER LOOP, by design (S2). The abort probe is a caller-supplied scriptblock so this file
  # does not need to know where the interruption comes from (HUD button, global chord, host latch).
  param(
    [string]$Text = '',
    [scriptblock]$ShouldAbort = $null,
    [int]$CheckEveryChars = 8,
    [int]$CheckEveryMs = 50
  )
  if (-not $Text) { return @{ ok = $false; sent = 0; chars = 0; aborted = $false; reason = 'empty payload' } }
  # Total code points in the payload (for the abort reason); one pass, cheap.
  $totalCp = 0
  for ($k = 0; $k -lt $Text.Length; ) {
    $u = [int][char]$Text[$k]
    if ($u -ge 0xD800 -and $u -le 0xDBFF -and ($k + 1) -lt $Text.Length) { $k += 2 } else { $k += 1 }
    $totalCp++
  }
  $chars = 0
  $events = 0
  $lastCheck = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  # 0.13.0 rc.2: iterate by CODE POINT, not UTF-16 unit. A surrogate pair (emoji, CJK ext-B)
  # is ONE code point = one SendCodePoint call = one 4-event batch; $chars counts code points
  # ("\U0001F600" -> chars=1, not 2). The loop advances $i by 2 for a high surrogate and 1
  # otherwise.
  for ($i = 0; $i -lt $Text.Length; ) {
    $unit = [int][char]$Text[$i]
    if ($unit -ge 0xD800 -and $unit -le 0xDBFF -and ($i + 1) -lt $Text.Length) {
      $cp = [char]::ConvertToUtf32([char]$Text[$i], [char]$Text[$i + 1])
      $i += 2
    } else {
      $cp = $unit
      $i += 1
    }
    if ($ShouldAbort) {
      $dueByCount = ($CheckEveryChars -gt 0) -and (($chars % $CheckEveryChars) -eq 0)
      $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
      $dueByTime = (($nowMs - $lastCheck) -ge $CheckEveryMs)
      if ($chars -gt 0 -and ($dueByCount -or $dueByTime)) {
        $lastCheck = $nowMs
        $stop = $false
        try { $stop = [bool](& $ShouldAbort) } catch { $stop = $false }
        if ($stop) {
          return @{ ok = $false; sent = $events; chars = $chars; aborted = $true
            reason = 'interrupted after ' + $chars + ' of ' + $totalCp + ' code points' }
        }
      }
    }
    $queued = [WpmInject]::SendCodePoint($cp)
    $events += [int]$queued
    $chars += 1
    # Progress is published per character so a caller watching [WpmCtl]::InjectedChars (the HUD does)
    # sees the real count even if the call is later interrupted.
    [WpmCtl]::InjectedChars = $chars
    if ($queued -eq 0) {
      return @{ ok = $false; sent = $events; chars = $chars; aborted = $false
        reason = 'SendInput accepted no events for code point ' + $chars + ' (a higher-integrity foreground refuses input)' }
    }
    # 0.13.0 rc.3: adaptive throttle. First 8 code points get zero sleep (short text costs nothing);
    # beyond that the inter-send gap scales with payload size so a 2000-char paste doesn't starve the
    # message queue, but a 10-char type is <5ms total instead of the old 20ms.
    if ($chars -gt 8) {
      if ($totalCp -le 64) { Start-Sleep -Milliseconds 1 }
      elseif ($totalCp -le 512) { Start-Sleep -Milliseconds 2 }
      else { Start-Sleep -Milliseconds 3 }
    }
  }
  # throttleMs reports what the effective gap was, so the caller can correlate wall time.
  $throttleMs = 0
  if ($chars -gt 8) {
    if ($totalCp -le 64) { $throttleMs = 1 }
    elseif ($totalCp -le 512) { $throttleMs = 2 }
    else { $throttleMs = 3 }
  }
  return @{ ok = $true; sent = $events; chars = $chars; aborted = $false; throttleMs = $throttleMs; reason = '' }
}

function Send-WpmKeyPress {
  # Single key + modifiers. Kept because "type" is not the only thing an agent needs: confirming a
  # dialog or submitting a form is a RETURN press, and faking it with a text write would be a lie.
  param([string]$Key = 'enter')
  $map = @{
    'enter' = 0x0D; 'return' = 0x0D; 'tab' = 0x09; 'escape' = 0x1B; 'esc' = 0x1B
    'space' = 0x20; 'backspace' = 0x08; 'delete' = 0x2E; 'up' = 0x26; 'down' = 0x28
    'left' = 0x25; 'right' = 0x27; 'home' = 0x24; 'end' = 0x23
  }
  $k = $Key.ToLowerInvariant()
  if (-not $map.ContainsKey($k)) {
    return @{ ok = $false; sent = 0; reason = "unknown key '" + $Key + "'; named keys: " + (($map.Keys | Sort-Object) -join ', ') }
  }
  $queued = [WpmInject]::SendCombo([uint16]$map[$k], [uint16[]]@())
  return @{ ok = [bool]($queued -gt 0); sent = [int]$queued; reason = if ($queued -gt 0) { '' } else { 'SendInput accepted no events' } }
}

# ---- 0.25.0 the VK channel, behind the `key` action -------------------------------------------
# WHY A TABLE AND NOT VkKeyScan. VkKeyScan resolves a CHARACTER through the CURRENT layout, so 'z' is
# 0x5A on a US board and 0x59 on a German one -- an agent that types Ctrl+Z on a de-DE desktop would
# redo instead of undo. Virtual-key codes for NAMED keys and for ASCII letters/digits are
# layout-independent, which is exactly what a "press this key combination" contract needs. The price is
# stated rather than hidden: symbols and accented characters are NOT addressable here (use `type`),
# because their VK depends on the layout.
$script:WpmVkMap = @{
  'enter' = 0x0D; 'return' = 0x0D; 'tab' = 0x09; 'escape' = 0x1B; 'esc' = 0x1B; 'space' = 0x20
  'backspace' = 0x08; 'back' = 0x08; 'delete' = 0x2E; 'del' = 0x2E; 'insert' = 0x2D; 'ins' = 0x2D
  'up' = 0x26; 'down' = 0x28; 'left' = 0x25; 'right' = 0x27
  'home' = 0x24; 'end' = 0x23; 'pageup' = 0x21; 'pagedown' = 0x22; 'prior' = 0x21; 'next' = 0x22
  'capslock' = 0x14; 'numlock' = 0x90; 'scrolllock' = 0x91; 'printscreen' = 0x2C; 'pause' = 0x13
  'apps' = 0x5D; 'menu' = 0x5D; 'numpad0' = 0x60; 'numpad1' = 0x61; 'numpad2' = 0x62
  'numpad3' = 0x63; 'numpad4' = 0x64; 'numpad5' = 0x65; 'numpad6' = 0x66; 'numpad7' = 0x67
  'numpad8' = 0x68; 'numpad9' = 0x69; 'multiply' = 0x6A; 'add' = 0x6B; 'subtract' = 0x6D
  'decimal' = 0x6E; 'divide' = 0x6F
  'shift' = 0x10; 'ctrl' = 0x11; 'control' = 0x11; 'alt' = 0x12; 'win' = 0x5B; 'lwin' = 0x5B
  'rwin' = 0x5C; 'lctrl' = 0xA2; 'rctrl' = 0xA3; 'lshift' = 0xA0; 'rshift' = 0xA1
  'lalt' = 0xA4; 'ralt' = 0xA5
}
for ($i = 0; $i -lt 26; $i++) { $script:WpmVkMap[[string][char](0x41 + $i)] = 0x41 + $i }   # A-Z
for ($i = 0; $i -lt 10; $i++) { $script:WpmVkMap[[string][char](0x30 + $i)] = 0x30 + $i }  # 0-9
for ($i = 1; $i -le 24; $i++) { $script:WpmVkMap["f$i"] = 0x6F + $i }                          # F1-F24 (VK_F1 = 0x70)

function Resolve-WpmVk {
  # One name (or one ASCII letter/digit) to a virtual-key code. Returns 0 for anything the table does
  # not cover -- never a guessed code, because a wrong VK is a real keystroke in the wrong place.
  param([string]$Name)
  if (-not $Name) { return 0 }
  $k = $Name.Trim().ToLowerInvariant()
  if ($script:WpmVkMap.ContainsKey($k)) { return [int]$script:WpmVkMap[$k] }
  # A single printable ASCII character that is a letter or a digit is addressable; anything else
  # (punctuation, an accented letter) resolves through the layout and is therefore refused by design.
  if ($k.Length -eq 1 -and ([char]$k -match '[a-z0-9]')) { return [int][char]([char]::ToUpperInvariant([char]$k)) }
  return 0
}

function Send-WpmVkPress {
  <#
    0.25.0: the `key` action. Three shapes, and the difference is not cosmetic:
      press  down+up in ONE SendInput batch, so another process's input cannot land between them
      down   the key is HELD -- the other half of a drag or a modal accelerator
      up     releases a hold, and must be sendable on its own or a failed sequence leaves a key stuck
    Modifiers are resolved to VKs and applied by SendCombo (held across the key, released in reverse).
    The `down`/`up` shapes deliberately do NOT use SendCombo: a hold is one event, and sending the
    pair would make `down` indistinguishable from `press` in a drag sequence.
  #>
  param([string]$Name, [string[]]$Modifiers = @(), [string]$Direction = 'press')
  $vk = Resolve-WpmVk $Name
  if ($vk -eq 0) {
    return @{ ok = $false; sent = 0; vk = 0
      reason = "unknown key '$Name': this channel addresses named keys (enter, tab, f1-f12, arrows, modifiers, numpad) and ASCII letters/digits. Symbols and accented characters depend on the keyboard layout, so they are refused rather than pressed into the wrong key -- use `type` for text" }
  }
  $mods = @()
  foreach ($m in @($Modifiers)) {
    if (-not $m) { continue }
    $mv = Resolve-WpmVk ([string]$m)
    if ($mv -eq 0) { return @{ ok = $false; sent = 0; vk = $vk; reason = "unknown modifier '$m'; named modifiers: ctrl, alt, shift, win" } }
    $mods += [uint16]$mv
  }
  if ($Direction -eq 'down' -or $Direction -eq 'up') {
    # A partial press: the modifiers go down first for 'down' and come up last for 'up', so the hold
    # is bracketed by its modifiers exactly as SendCombo brackets a full press.
    $seq = @()
    if ($Direction -eq 'down') { foreach ($m in $mods) { $seq += $m } }
    $seq += [uint16]$vk
    if ($Direction -eq 'up') { [array]::Reverse($mods); foreach ($m in $mods) { $seq += $m } }
    $sent = 0
    foreach ($code in $seq) {
      $flags = if ($Direction -eq 'up') { 0x0002 } else { 0 }
      $sent += [int][WpmInject]::SendOne([uint16]$code, [uint32]$flags)
    }
    return @{ ok = [bool]($sent -gt 0); sent = [int]$sent; vk = $vk; direction = $Direction
      reason = if ($sent -gt 0) { '' } else { 'SendInput accepted no events' } }
  }
  $queued = [WpmInject]::SendCombo([uint16]$vk, [uint16[]]$mods)
  return @{ ok = [bool]($queued -gt 0); sent = [int]$queued; vk = $vk; direction = 'press'
    reason = if ($queued -gt 0) { '' } else { 'SendInput accepted no events' } }
}
