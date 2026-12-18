# mouse-inject.ps1 -- the ONE file allowed to name MOUSEEVENTF_*, and it can only ever construct a
# BUTTON DOWN or BUTTON UP. (spec.md R2, 0.25.0)
#
# WHY THIS FILE EXISTS AT ALL, WHEN MOUSE INJECTION WAS BANNED. 0.24.0's gate forbids MOUSEEVENTF_*
# repo-wide, and the reason is written down in scripts/check-no-cursor-control.mjs: a mouse event is the
# one primitive that can click something the owner did not choose. 0.25.0 admits exactly two families of
# those constants -- LEFT/RIGHT/MIDDLE DOWN and UP -- behind three independent gates, and admits them
# HERE rather than in input-inject.ps1 for the same reason the keyboard lives there and the cursor lives
# in takeover.ps1: 'the keyboard injector cannot click' must stay a structural fact, not a promise. If
# this file were folded into input-inject.ps1, that sentence would become false.
#
# WHAT IS DELIBERATELY ABSENT, and each omission is a decision rather than an unfinished edge:
#   * MOUSEEVENTF_MOVE / ABSOLUTE -- movement is SetCursorPos, in takeover.ps1, where the restore lives.
#     A second way to move the pointer would be a second thing to remember to put back.
#   * MOUSEEVENTF_WHEEL -- the wheel has a message door (WM_MOUSEWHEEL) that costs nothing and touches
#     no cursor, so scroll never needs injection.
#   * MOUSEEVENTF_XDOWN/UP -- the side buttons have no caller and no test target.
# The gate asserts that absence by scan, so re-adding one is a red build, not a code review.
#
# THE THREE GATES ARE CHECKED WHERE THE DECISION IS MADE (lib/index.js: mouseInjectAllowed AND policy
# 'full' AND takeover:true, then the one-time system-input approval). This file re-checks only what it
# can see for itself: that the foreground is the target, because SendInput delivers to the FOREGROUND
# window -- measured with this host's own probe, the same fact that governs keyboard injection (G3).

Set-StrictMode -Version 2.0

if (-not ('WpmCtl' -as [type])) {
  . (Join-Path $PSScriptRoot 'win.ps1')
}

if (-not ('WpmMouseInject' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class WpmMouseInject
{
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT
    {
        public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time;
        public IntPtr dwExtraInfo;
    }
    // INPUT is a union: the largest member decides the size. MOUSEINPUT is larger than KEYBDINPUT on
    // both bitnesses, and the explicit padding keeps cbSize correct without a C# union. Getting this
    // wrong is the classic 'SendInput returns 0, GetLastError says 87'.
    [StructLayout(LayoutKind.Sequential)] public struct INPUT
    {
        public uint type; public MOUSEINPUT mi; public int pad0; public int pad1;
    }

    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int cbSize);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);

    public const uint INPUT_MOUSE = 0;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;

    public static uint FlagsFor(int button, bool up)
    {
        if (button == 2) return up ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_RIGHTDOWN;
        if (button == 3) return up ? MOUSEEVENTF_MIDDLEUP : MOUSEEVENTF_MIDDLEDOWN;
        return up ? MOUSEEVENTF_LEFTUP : MOUSEEVENTF_LEFTDOWN;
    }

    // dx/dy are ZERO: this call never moves the pointer (no MOVE flag is present, and a coordinate
    // without ABSOLUTE is a relative delta we do not want). The caller has already placed the cursor
    // with SetCursorPos, so the press lands where the takeover put it.
    public static uint SendButton(int button, bool up)
    {
        INPUT[] one = new INPUT[1];
        one[0].type = INPUT_MOUSE;
        one[0].mi.dx = 0; one[0].mi.dy = 0; one[0].mi.mouseData = 0;
        one[0].mi.dwFlags = FlagsFor(button, up);
        one[0].mi.time = 0;
        one[0].mi.dwExtraInfo = IntPtr.Zero;
        return SendInput(1, one, Marshal.SizeOf(typeof(INPUT)));
    }

    public static string ForegroundRoot()
    {
        IntPtr fg = GetForegroundWindow();
        IntPtr root = GetAncestor(fg, 2);
        return root.ToInt64().ToString();
    }
}
'@
}

function Send-WpmMouseButton {
  <#
    0.25.0: the 'mouse' action -- one button half, at the cursor's CURRENT position.

    The foreground assertion is not ceremony. SendInput delivers to whatever owns the foreground, so a
    press issued while another window is in front clicks THAT window. Measured on this host with the
    keyboard equivalent (scripts/probe-sendinput-unicode.ps1 arm B): text sent with window B in front
    landed in B, not in the target the caller had in mind. A click has the same physics and worse
    consequences, so the check is made immediately before the send rather than trusted from an earlier
    measurement.
  #>
  param([IntPtr]$Hwnd, [string]$Button = 'left', [string]$Direction = 'down')
  $b = 1
  if ($Button -eq 'right') { $b = 2 } elseif ($Button -eq 'middle') { $b = 3 }
  $up = ($Direction -eq 'up')
  $fgRoot = ''
  try { $fgRoot = [WpmMouseInject]::ForegroundRoot() } catch { $fgRoot = '' }
  if (-not $fgRoot -or $fgRoot -ne $Hwnd.ToInt64().ToString()) {
    return @{ ok = $false; sent = 0; button = $Button; direction = $Direction
      reason = "the target is not the foreground window right now (foreground root=$fgRoot, target=$($Hwnd.ToInt64())); SendInput would deliver this press to whatever IS in front, so nothing was sent" }
  }
  $sent = 0
  try { $sent = [int][WpmMouseInject]::SendButton($b, $up) } catch { $sent = 0 }
  return @{ ok = [bool]($sent -gt 0); sent = [int]$sent; button = $Button; direction = $Direction
    reason = if ($sent -gt 0) { '' } else { 'SendInput accepted no events (check UIPI and the integrity level of the foreground window)' } }
}
