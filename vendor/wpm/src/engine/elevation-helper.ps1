# elevation-helper.ps1 -- the High-IL hand this engine borrows, and nothing else.
#
# WHY THIS FILE EXISTS. UIPI is a kernel rule, not a setting: a Medium-IL process cannot send input
# messages to a window owned by a higher-IL process, so an elevated target (Task Manager, an installer,
# an elevated console) was write-blind -- 0.20.0 unlocked only its READ side. The single way to write is
# to run the writer at the target's integrity level. That is this process: launched through one UAC
# consent, living beside the worker, sending the messages the worker is not permitted to send.
#
# WHY POWERSHELL AND NOT A COMPILED EXE. The plan sketch said "helper exe (C#)". Two measured facts
# overturned it, and both are the reason this repository stays dependency-free:
#   1. This host has the .NET RUNTIME but no SDK (`dotnet --list-sdks` prints nothing), so a C# project
#      could not be built, reviewed, or reproduced here -- an exe in a tarball that nobody can rebuild is
#      a binary blob, not code.
#   2. The worker is powershell.exe 5.1, i.e. .NET FRAMEWORK. Its `Add-Type -TypeDefinition` compiles
#      against Framework, so the P/Invoke block below is the SAME shape as the one in win.ps1, while a
#      net8/net10 exe would need the runtime installed on every user's machine. spec.md's own constraint
#      was "no .NET runtime hard dependency"; a self-contained exe satisfies that at ~60 MB, in a package
#      whose gate refuses anything over 5 MB (scripts/check-pack.mjs).
# A .ps1 run by an ELEVATED powershell.exe is a High-IL process: the integrity level comes from the token
# UAC issued, not from the file extension. The Authenticode/SmartScreen worry in the plan was about
# shipping an unsigned exe; here there is no exe to sign.
#
# WHAT IT REFUSES TO BE. It is not a shell. There is no code path that starts a process, reads a file,
# opens a socket, or executes a string it was sent: the action vocabulary is FOUR verbs over a window
# handle, hard-coded in the switch below. Anything else answers `unknown_action`. The fourth verb arrived
# in 0.23.0 because `window` was the one write surface that never consulted the door table -- cross-IL
# ShowWindow/SetWindowPos were silently dropped and only the read-back caught the lie. Its vocabulary is
# five named ops, and a sixth answer is `unknown_window_op`, never a guess.
#
# THREE LOCKS ON THE PIPE, because a High-IL process that takes commands over a global object is exactly
# the primitive a local attacker wants:
#   1. an unguessable name (`wpm-elev-<guid>`, generated per worker session);
#   2. a DACL that grants the current user only (built from resolved SIDs, not a world-open SDDL string);
#   3. per-connection caller proof -- the client PID must be alive, in the same terminal session, and
#      owned by the same user SID as this process -- plus an HMAC over the canonical payload keyed by a
#      session token. The HMAC is an INTEGRITY check (it proves the frame came from a peer holding the
#      token, and pins field order so a reordered replay does not verify). It is NOT a privilege boundary:
#      a process already running as this user can do anything this helper can, which is why the token
#      travels on the elevated command line and is never written to a log in full.
#
# LIFETIME. `--parent-pid` is the worker. When that PID disappears, or after idleMs with no command, the
# helper exits by itself -- a privileged process with no owner is a liability, so BOTH conditions kill it
# and neither one has to be reliable on its own.
#
# PROTOCOL (one JSON line each way, UTF-8 without BOM):
#   -> {"v":1,"hmac":"hex","action":"click|type|focus|window","hwnd":N,"child":N,"x":N,"y":N,
#       "text":"...","replace":false,"caret":"idle","op":"minimize|restore|move|resize|topmost",
#       "width":N,"height":N}
#   <- {"ok":true,"action":"click","detail":"...","verified":true,"error":""}
#   <- {"ok":false,"action":"click","detail":"","verified":false,"error":"bad_hmac"}
# `child` is resolved by the WORKER (EnumChildWindows / WindowFromPoint are not blocked by UIPI -- only
# the input queue is), because the helper must not go looking for targets on its own initiative. For
# `window` there is no child: the helper checks that the hwnd it was handed is its own root, so it can
# reshape a whole top-level window and cannot reach into a window the caller did not name.
# The peer implementation is src/engine/elevation.ps1; the canonical string both sides sign is defined
# once in each file and pinned by test/elevation-helper-test.ps1.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$PipeGuid,
  [Parameter(Mandatory = $true)][string]$SessionToken,
  [long]$ParentPid = 0,
  [int]$IdleMs = 120000
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
$ProgressPreference = 'SilentlyContinue'
try { [Console]::Title = 'wpm-elevation-helper' } catch { }

# ---- the primitives --------------------------------------------------------------------------------
# These signatures are the ones already measured in src/engine/win.ps1 (same SendMessage bindings, the
# same child-relative lParam packing, and the explicit EntryPoint = "SendMessageW" pin that the WM_SETTEXT
# incident at win.ps1:357 documents -- user32 does not export a "SendMessageStrW", and a marshaller
# resolves whatever name it is handed). They are DUPLICATED rather than dot-sourced on purpose: win.ps1
# loads the UIAutomation assemblies and owns a WPF thread, neither of which this process has a reason to
# carry, and a helper that drags in the whole engine is a helper whose surface is the whole engine.
# The duplication is bounded and it is checked: test/elevation-helper-test.ps1 asserts every message
# constant here equals the one in win.ps1, so a copy cannot drift into a different meaning.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class WpmElev {
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }

    [DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageW")]
    public static extern IntPtr SendMessageString(IntPtr h, uint m, IntPtr w, string l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")]
    public static extern IntPtr SendMessageTimeoutBuffer(IntPtr h, uint m, IntPtr w, [Out()] StringBuilder l,
        uint flags, uint ms, out IntPtr res);
    [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
    // NO SetForegroundWindow, and no SetFocus either: both are declared nowhere in this file because the
    // helper does not call them. A privileged process should carry the minimum set of capabilities it can
    // be asked to use -- every declaration is a door a future change can walk through without anyone
    // deciding to add a permission. Focus is achieved by the press itself (see FocusChild below), which is
    // the same primitive the click path already has.
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentProcessId();
    [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("advapi32.dll")] public static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr tok);
    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool GetTokenInformation(IntPtr tok, int cls, IntPtr info, uint len, out uint need);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);

    // GetNamedPipeClientProcessId WITHOUT ImpersonateNamedPipeClient, and that omission is deliberate.
    // The question this helper asks is "which process is on the other end"; impersonating the client
    // first would make GetProcessById / GetOwner answer as the CLIENT, which turns the same-user test
    // into a tautology that always passes. A privileged process does not put on the caller's identity in
    // order to decide whether it trusts the caller.
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool GetNamedPipeClientProcessId(IntPtr pipe, out uint pid);

    // GetNamedPipeHandleState is the obvious way to ask "is a client on this instance" and it is NOT
    // available here: on a SERVER-side handle it fails for every state, including the connected one that
    // started this comment (measured 2026-12-04 as `begin_failed_1_state_-1` on a pipe that had a client
    // attached since before the wait was posted). It is left undeclared on purpose rather than carried as a
    // working-looking query that always answers "unreadable"; the readiness test that works is
    // GetNamedPipeClientProcessId in Start-WpmAccept, and scripts/check-elevation.mjs keeps it that way.

    public const uint WM_LBUTTONDOWN = 0x0201, WM_LBUTTONUP = 0x0202;
    public const uint WM_CHAR = 0x0102, WM_SETTEXT = 0x000C, WM_GETTEXT = 0x000D;
    public const uint WM_GETTEXTLENGTH = 0x000E, EM_SETSEL = 0x00B1, EM_GETSEL = 0x00B0;
    public const uint SMTO_ABORTIFHUNG = 0x0002;
    public const uint GA_ROOT = 2;

    /// <summary>Message-door click, byte-for-byte the shape of [WpmWin]::MessageClick (win.ps1:327):
    /// child-relative lParam, press, 30ms, release. Returns "ok|x,y" or "convert-failed".</summary>
    public static string MessageClick(IntPtr child, int screenX, int screenY) {
        POINT p = new POINT(); p.X = screenX; p.Y = screenY;
        if (!ScreenToClient(child, ref p)) return "convert-failed";
        IntPtr lp = (IntPtr)((p.Y * 0x10000) + (p.X & 0xFFFF));
        SendMessageW(child, WM_LBUTTONDOWN, (IntPtr)1, lp);
        Thread.Sleep(30);
        SendMessageW(child, WM_LBUTTONUP, IntPtr.Zero, lp);
        return "ok|" + p.X + "," + p.Y;
    }

    /// <summary>Message-door write, the equivalent of win.ps1:425 MessageTextAt including the
    /// caret rule measured on WinForms EDIT: EM_SETSEL(-1,-1) leaves the selection at 0,0 and the text
    /// lands at the FRONT, so "end" is set from the length the CONTROL reports rather than from -1.</summary>
    public static string MessageTextAt(IntPtr child, string text, bool replace, string caret,
                                       out int sent, out int selStart, out int selEnd) {
        sent = 0; selStart = -1; selEnd = -1;
        if (replace) {
            SendMessageString(child, WM_SETTEXT, IntPtr.Zero, text);
            if (caret == "start") SetSel(child, 0, 0);
            else if (caret == "end") { int l = TextLength(child); SetSel(child, l, l); }
            int[] rs = GetSel(child); selStart = rs[0]; selEnd = rs[1];
            sent = text.Length;
            return "settext";
        }
        if (caret == "start") { SetSel(child, 0, 0); }
        else if (caret == "end") { int l = TextLength(child); SetSel(child, l, l); }
        int[] sel = GetSel(child); selStart = sel[0]; selEnd = sel[1];
        for (int i = 0; i < text.Length; i++) SendMessageW(child, WM_CHAR, (IntPtr)text[i], IntPtr.Zero);
        sent = text.Length;
        return "char";
    }

    public static int TextLength(IntPtr h) {
        return (int)(long)SendMessageW(h, WM_GETTEXTLENGTH, IntPtr.Zero, IntPtr.Zero);
    }

    public static int[] GetSel(IntPtr h) {
        long r = (long)SendMessageW(h, EM_GETSEL, IntPtr.Zero, IntPtr.Zero);
        return new int[] { (int)(r & 0xFFFF), (int)((r >> 16) & 0xFFFF) };
    }

    public static void SetSel(IntPtr h, int a, int b) { SendMessageW(h, EM_SETSEL, (IntPtr)a, (IntPtr)b); }

    /// <summary>Hang-proof read, used ONLY as an effect check after a write (the worker can read
    /// cross-IL itself and does every product read from its own side). null means the read was refused or
    /// the target thread is hung -- SMTO_ABORTIFHUNG is the whole reason this binding exists.</summary>
    public static string ReadText(IntPtr h, uint ms) {
        int len = TextLength(h);
        if (len < 0) len = 0;
        if (len > 4096) len = 4096;
        StringBuilder sb = new StringBuilder(len + 2);
        IntPtr res;
        IntPtr r = SendMessageTimeoutBuffer(h, WM_GETTEXT, (IntPtr)(len + 1), sb, SMTO_ABORTIFHUNG, ms, out res);
        if (r == IntPtr.Zero) return null;
        int n = (int)(long)res;
        string s = sb.ToString();
        if (n >= 0 && n <= s.Length) s = s.Substring(0, n);
        return s;
    }

    /// <summary>Root a window handle to its top-level owner.</summary>
    public static long RootOf(IntPtr h) { return GetAncestor(h, GA_ROOT).ToInt64(); }

    // ---- the `window` verb (0.23.0) ---------------------------------------------------------------
    // Same signatures and same numbers as win.ps1's declarations; scripts/check-elevation.mjs compares
    // them, because a duplicated constant that silently means something else is the one way a copy turns
    // into a bug. NO SetWindowLong here: win.ps1's topmost path does not need it (HWND_TOPMOST as the
    // insert-after window is the primitive, not an ex-style edit), and declaring a setter the helper never
    // calls would hand a High-IL process a door the protocol never asks it to open.
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
    public const int SW_MINIMIZE = 6, SW_RESTORE = 9;
    public const int GWL_EXSTYLE = -20;
    public const int WS_EX_TOPMOST = 0x00000008;

    /// <summary>Rect as [left,top,right,bottom], or null when the read failed. An array rather than an
    /// out-ref struct because the caller is PowerShell under Set-StrictMode, where holding a marshalled
    /// RECT in a variable is a class of bug this file does not need.</summary>
    public static long[] RectOf(IntPtr h) {
        RECT r;
        if (!GetWindowRect(h, out r)) return null;
        return new long[] { r.Left, r.Top, r.Right, r.Bottom };
    }

    /// <summary>HWND_TOPMOST with NOMOVE|NOSIZE|NOACTIVATE, equal to [WpmWin]::MakeTopmostNoActivate
    /// (win.ps1:232). Not activating is the property that makes it acceptable from a privileged process.</summary>
    public static bool TopmostNoActivate(IntPtr h) {
        return SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x2u | 0x1u | 0x10u);
    }

    /// <summary>
    /// The USER sid of a pid, as raw SID bytes, or null. This is what the same-user check compares, and it
    /// is read through the token rather than through Process.GetOwner(): the framework helper resolves the
    /// name via LookupAccountSid, which needs a per-user mapping round trip and throws when the client has
    /// already exited or is in another session -- measured here as `owner_unreadable` on every connect,
    /// which denied the helper its own worker. Comparing the binary SID answers exactly the question the
    /// check asks (is this the same account) and never needs to know what the account is called.
    /// </summary>
    public static byte[] TokenUserSid(uint pid) {
        IntPtr p = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
        if (p == IntPtr.Zero) return null;
        try {
            IntPtr tok;
            if (!OpenProcessToken(p, 0x0008 /* TOKEN_QUERY */, out tok)) return null;
            try {
                uint need;
                GetTokenInformation(tok, 1 /* TokenUser */, IntPtr.Zero, 0, out need);
                if (need == 0) return null;
                IntPtr buf = Marshal.AllocHGlobal((int)need);
                try {
                    if (!GetTokenInformation(tok, 1, buf, need, out need)) return null;
                    IntPtr sid = Marshal.ReadIntPtr(buf);   // TOKEN_USER { SID_AND_ATTRIBUTES User }
                    if (sid == IntPtr.Zero) return null;
                    int rev = Marshal.ReadByte(sid, 0);
                    int count = Marshal.ReadByte(sid, 1);
                    if (rev != 1 || count < 1 || count > 15) return null;
                    int len = 8 + 4 * count;
                    byte[] raw = new byte[len];
                    for (int i = 0; i < len; i++) raw[i] = Marshal.ReadByte(sid, i);
                    return raw;
                } finally { Marshal.FreeHGlobal(buf); }
            } finally { CloseHandle(tok); }
        } finally { CloseHandle(p); }
    }

    /// <summary>
    /// OWN integrity level RID: 0x1000 low, 0x2000 medium, 0x3000 high, 0x4000 system, -1 unknown. The same
    /// two-pass read win.ps1:98 uses, and it is here because of a claim this process makes: the whole value
    /// of the helper is that it runs ABOVE the worker, and the only evidence of that is this number. A
    /// banner that said "il=high" unconditionally would let a helper that silently failed to elevate (a
    /// declined consent, a non-admin account, a policy-blocked RunAs) report itself as the thing it is not
    /// -- and the worker would then forward writes to a Medium-IL process and every one of them would be
    /// refused by UIPI with no field explaining why.
    /// </summary>
    public static long IntegrityRid() {
        IntPtr tok;
        if (!OpenProcessToken(GetCurrentProcess(), 0x0008 /* TOKEN_QUERY */, out tok)) return -1;
        try {
            uint need;
            GetTokenInformation(tok, 25 /* TokenIntegrityLevel */, IntPtr.Zero, 0, out need);
            if (need == 0) return -1;
            IntPtr buf = Marshal.AllocHGlobal((int)need);
            try {
                if (!GetTokenInformation(tok, 25, buf, need, out need)) return -1;
                IntPtr sid = Marshal.ReadIntPtr(buf);
                if (sid == IntPtr.Zero) return -1;
                int rev = Marshal.ReadByte(sid, 0);
                int count = Marshal.ReadByte(sid, 1);
                if (rev != 1 || count < 1 || count > 15) return -1;
                return (long)BitConverter.ToUInt32(new byte[] {
                    Marshal.ReadByte(sid, 8 + 4 * (count - 1)),
                    Marshal.ReadByte(sid, 9 + 4 * (count - 1)),
                    Marshal.ReadByte(sid, 10 + 4 * (count - 1)),
                    Marshal.ReadByte(sid, 11 + 4 * (count - 1)) }, 0);
            } finally { Marshal.FreeHGlobal(buf); }
        } finally { CloseHandle(tok); }
    }

    /// <summary>
    /// Move keyboard focus to a control in ANOTHER process. SetFocus (user32) is documented to affect
    /// only the calling thread's own windows, so it is NOT used here -- cross-thread focus belongs to the
    /// foreground handshake. The primitive that actually works, and the one UIPI was blocking for a
    /// Medium-IL caller, is the activation message sequence on the control: WM_LBUTTONDOWN makes the
    /// receiving thread set focus to the window under the point as part of its own click handling.
    /// A real click therefore focuses; this is the click minus the release, which is what an agent that
    /// only wants focus asked for.
    /// </summary>
    public static string FocusChild(IntPtr child) {
        POINT p = new POINT(); p.X = 0; p.Y = 0;
        if (!ScreenToClient(child, ref p)) return "convert-failed";
        IntPtr lp = (IntPtr)((p.Y * 0x10000) + (p.X & 0xFFFF));
        SendMessageW(child, WM_LBUTTONDOWN, (IntPtr)1, lp);
        Thread.Sleep(20);
        SendMessageW(child, WM_LBUTTONUP, IntPtr.Zero, lp);
        return "ok";
    }
}
'@

# ---- field access under StrictMode -----------------------------------------------------------------
# Set-StrictMode 2.0 throws on a MISSING property, and a frame from a different protocol version is
# exactly the input that arrives with fields absent. A throw there answers `helper_exception` and hides
# the real diagnosis (a malformed frame), so every read of an untrusted frame goes through this.
function Get-Field {
  param($Obj, [string]$Name, $Default = '')
  if ($null -eq $Obj) { return $Default }
  if (-not ($Obj.PSObject.Properties.Name -contains $Name)) { return $Default }
  $v = $Obj.$Name
  if ($null -eq $v) { return $Default }
  return $v
}

# ---- pipe identity -------------------------------------------------------------------------------
# SAME coordinate space as the worker, or every click lands at the wrong point on a scaled display. This
# is not decoration: win.ps1:186 measured an unaware process rendering a (470,410) target at (303,263) --
# exactly /1.5 on a 150% display -- and ScreenToClient here converts a SCREEN point the worker produced in
# physical pixels. If the helper is DPI unaware, Windows virtualises the conversion and the press goes to
# a different control than the one that was inspected, while every auth check still passes.
try { [void][WpmElev]::SetThreadDpiAwarenessContext([IntPtr](-4)) } catch { }   # PER_MONITOR_AWARE_V2
try { [void][WpmElev]::SetProcessDPIAware() } catch { }

if ($PipeGuid -notmatch '^[0-9a-zA-Z-]{8,64}$') { Write-Error 'pipe guid is not guid-shaped'; exit 2 }
if ($SessionToken -notmatch '^[0-9a-fA-F]{16,128}$') { Write-Error 'session token must be 16-128 hex chars'; exit 2 }
$tokenBytes = [byte[]]::new($SessionToken.Length / 2)
for ($i = 0; $i -lt $tokenBytes.Length; $i++) {
  $tokenBytes[$i] = [Convert]::ToByte($SessionToken.Substring($i * 2, 2), 16)
}
$PipeName = 'wpm-elev-' + $PipeGuid

$ownIdentity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$ownSid = $ownIdentity.User.Value
$ownPid = [int][System.Diagnostics.Process]::GetCurrentProcess().Id
$ownSession = [System.Diagnostics.Process]::GetProcessById($ownPid).SessionId
# The comparison value is built ONCE, from the same reader the client check uses, so a difference between
# how the framework prints a SID and how the kernel stores one cannot make the two sides disagree.
$ownSidBytes = [WpmElev]::TokenUserSid([uint32]$ownPid)
if (-not $ownSidBytes) {
  Write-Error 'cannot read this process token user sid; refusing to start (the same-user check would have no reference value)'
  exit 4
}
$ownSidObj = [System.Security.Principal.SecurityIdentifier]::new($ownSidBytes, 0)

function New-WpmPipeSecurity {
  # The DACL is built from resolved SIDs. A hand-written SDDL that grants AU (Authenticated Users) is the
  # shape that leaves a privileged pipe open to the whole machine, and it is easy to write because it
  # looks restrictive -- "authenticated" sounds like a gate. It is not a gate on a single-user desktop:
  # every scheduled task and every other logon on the box is authenticated.
  #
  # THREE ARGUMENTS, NOT FOUR. PipeAccessRule has no inheritance form on .NET FRAMEWORK
  # (IdentityReference, PipeAccessRights, AccessControlType): the four-argument shape throws
  # "no overload for 'new' takes 4 arguments", which under a try/catch that kept going produced `D:` --
  # an EMPTY DACL, which the kernel reads as DENY EVERYONE. The helper then came online, announced itself,
  # and refused every connect as an access error. A lock whose installation failed silently is not locked,
  # it is bricked -- so the count below is checked rather than trusted.
  $sec = [System.IO.Pipes.PipeSecurity]::new()
  foreach ($sidText in @($ownSid, $ownIdentity.Owner)) {
    if (-not $sidText) { continue }
    try {
      $sid = [System.Security.Principal.SecurityIdentifier]::new($sidText)
      $sec.AddAccessRule([System.IO.Pipes.PipeAccessRule]::new($sid, 'ReadWrite', 'Allow')) | Out-Null
    } catch { }
  }
  return $sec
}

# ---- caller proof --------------------------------------------------------------------------------
function Test-WpmClientAllowed {
  <#
    Returns '' when the process behind this connection is ours to serve, otherwise a short code. The codes
    are separate because they fail for different reasons and the audit has to say which one fired:
      dead_pid          the connecting process already exited (a scanner probing pipe names)
      cross_session     it lives in another terminal session (RDP, fast user switching)
      cross_user        it is not owned by the account this helper was consented for
      *_unreadable      the question could not be asked
    Every unreadable case is a REFUSAL. The helper's default is silence, not benefit of the doubt: a
    default that opens on "could not tell" is a lock that unlocks when you cannot read the label.
  #>
  param([int]$ClientPid)
  if ($ClientPid -le 0) { return 'no_client_pid' }
  $proc = $null
  try { $proc = [System.Diagnostics.Process]::GetProcessById($ClientPid) } catch { return 'dead_pid' }
  try {
    if ($proc.SessionId -ne $ownSession) { return 'cross_session' }
  } catch { return 'session_unreadable' }
  try {
    $clientSidBytes = [WpmElev]::TokenUserSid([uint32]$ClientPid)
    if (-not $clientSidBytes) { return 'owner_unreadable' }
    $clientSid = [System.Security.Principal.SecurityIdentifier]::new($clientSidBytes, 0)
    if (-not $clientSid.Equals($ownSidObj)) { return 'cross_user' }
  } catch { return 'owner_unreadable' }
  return ''
}

# ---- audit ---------------------------------------------------------------------------------------
$AuditDir = Join-Path $env:LOCALAPPDATA 'wpm'
$AuditPath = Join-Path $AuditDir 'elevation-audit.log'
function Write-WpmAudit {
  param([string]$Action, [string]$Hwnd, [int]$ClientPid, [string]$Outcome, [string]$Note = '')
  try {
    if (-not (Test-Path -LiteralPath $AuditDir)) { New-Item -ItemType Directory -Force -Path $AuditDir | Out-Null }
    # Length and outcome, never payload: the typed text is precisely what must not land in a log file, the
    # same rule the clipboard path follows (engine.ps1 refuses to echo content into `detail`). The note is
    # a code or a measurement, never caller text, because caller text is the untrusted string.
    $line = '{0} pid={1} action={2} hwnd={3} outcome={4} note={5}' -f (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'), $ClientPid, $Action, $Hwnd, $Outcome, $Note
    Add-Content -LiteralPath $AuditPath -Value $line -Encoding UTF8
  } catch { }
}

# ---- the accept post -------------------------------------------------------------------------------
function Open-WpmElevInstance {
  <#
    A fresh server instance under the same name and the same DACL, or $null. exists because a named-pipe
    INSTANCE is single-use once its client hangs up first: DisconnectNamedPipe answers 233 when the client's
    last handle is already closed, which is exactly what a liveness probe does, and after that the handle
    cannot be put back into a listening state by trying again. The recovery the API expects is a new
    instance, and the DACL object is reusable, so the rebuild carries no new permission decision.

    Measured 2026-12-04: with the accept posted first, the surviving failure shape became
    `early_connect -> disconnect_failed_1 -> ... -> disconnect_failed_3 -> stop offline` -- the helper served
    three probes and then left because every Disconnect after an EOF probe threw. Same second, same cause as
    the original 233; the wait was never the only place this bites.
  #>
  param([string]$Name, [System.IO.Pipes.PipeSecurity]$Security, $OldServer)
  if ($OldServer) { try { $OldServer.Dispose() } catch { } }
  try {
    return [System.IO.Pipes.NamedPipeServerStream]::new(
      $Name, [System.IO.Pipes.PipeDirection]::InOut, 1,
      [System.IO.Pipes.PipeTransmissionMode]::Byte,
      [System.IO.Pipes.PipeOptions]::Asynchronous, 8192, 8192, $Security)
  } catch { return $null }
}

function Start-WpmAccept {
  <#
    Post one async wait for the next client, and never throw. Returns @{ ar; ready; failed; clientPid }:
      ar        the IAsyncResult to tick, when a wait is genuinely outstanding
      ready     no wait was posted because a client is ALREADY attached -> skip the wait and serve it
      failed    neither; the instance is in a state that cannot serve -> the caller counts and retries
      clientPid the pid behind that already-attached client, when `ready` (recorded for the audit)

    WHY THIS EXISTS. Measured on 2026-12-04: the elevated helper died within a second of coming online and
    the audit showed `stop offline` with no exit reason. The crash dump named line 688 --
    `BeginWaitForConnection` -- and the Win32 text was "The pipe is being closed." (ERROR_PIPE_NOT_CONNECTED,
    233). The sequence is: CreateNamedPipe makes the instance listenable, then this file does slow work (a
    token read for the IL, a SHA-256 of itself, an audit append, two console writes), and a client that
    attaches during that work leaves the instance CONNECTED. ConnectNamedPipe cannot wait for a connection
    that already happened, so it fails, and an uncaught failure there kills a High-IL process that the owner
    consented to. The elevated arm hits it almost every time because Start-WpmElevHelper sits in a pending
    Connect across the whole start-up; the medium-IL arms hit it whenever a liveness probe lands in the same
    window (the race arm of the test suite reproduces it there without a UAC prompt, which is how both the
    failure and this fix were measured). Two changes follow, and both are needed: post the accept BEFORE the
    slow work, and treat a failed post as "there may already be someone to serve" rather than an exception.

    THE READINESS TEST IS GetNamedPipeClientProcessId, not a state query and not $Server.IsConnected. The
    state call is not available on a server handle (see the note at its declaration site in the C# block);
    IsConnected reports the calls this .NET object made, and the whole question is what happened to the
    handle while .NET was not looking. The client-pid call succeeds exactly when a client is attached, which
    is the fact wanted, and it is the same call the serve path is about to make -- so readiness here cannot
    disagree with the code that acts on it.
  #>
  param([System.IO.Pipes.NamedPipeServerStream]$Server)
  $r = @{ ar = $null; ready = $false; failed = $false; clientPid = 0 }
  try {
    $r.ar = $Server.BeginWaitForConnection($null, $null)
    return $r
  } catch { }
  $pidOut = [uint32]0
  try {
    if ([WpmElev]::GetNamedPipeClientProcessId($Server.SafePipeHandle.DangerousGetHandle(), [ref]$pidOut)) {
      $r.ready = $true
      $r.clientPid = [int]$pidOut
      return $r
    }
  } catch { }
  $r.failed = $true
  return $r
}

# ---- signature -----------------------------------------------------------------------------------
function Get-WpmHmacHex {
  param([string]$Canonical)
  $hmac = [System.Security.Cryptography.HMACSHA256]::new($tokenBytes)
  try {
    (([System.BitConverter]::ToString($hmac.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($Canonical)))).Replace('-', '')).ToLowerInvariant()
  } finally { $hmac.Dispose() }
}

function Test-WpmHmacEqual {
  param([string]$Expected, [string]$Actual)
  if (-not $Expected -or -not $Actual) { return $false }
  if ($Expected.Length -ne $Actual.Length) { return $false }
  $diff = 0
  for ($i = 0; $i -lt $Expected.Length; $i++) {
    $diff = $diff -bor (([int][char]$Expected[$i]) -bxor ([int][char]$Actual[$i]))
  }
  return $diff -eq 0
}

# THE CANONICAL STRING. Field order IS the contract -- src/engine/elevation.ps1 builds the identical
# string, and a reordered frame must fail rather than verify, because that is what makes the signature a
# statement about THIS command rather than about its parts. `text` contributes its LENGTH only: no typed
# character enters a string kept in a managed buffer for the life of the check, and length is enough to
# pin a frame (a substitution that changed the text changes the length or is the same text).
# TWELVE fields from 0.23.0: `op`, `width` and `height` joined the tail for the `window` verb. A frame
# carrying them signed over the old nine is refused as bad_hmac and an old helper asked for `window` answers
# unknown_action -- both sides fail closed, which is why `v` stays 1 across this change.
function Get-WpmCanonical {
  param($Req)
  $inv = [System.Globalization.CultureInfo]::InvariantCulture
  @(
    'v1',
    [string](Get-Field $Req 'action'),
    [string](Get-Field $Req 'hwnd' '0'),
    [string](Get-Field $Req 'child' '0'),
    ([long](Get-Field $Req 'x' '0')).ToString($inv),
    ([long](Get-Field $Req 'y' '0')).ToString($inv),
    ([string](Get-Field $Req 'text')).Length.ToString($inv),
    ([bool](Get-Field $Req 'replace' $false)).ToString().ToLowerInvariant(),
    [string](Get-Field $Req 'caret' 'idle'),
    [string](Get-Field $Req 'op' ''),
    ([long](Get-Field $Req 'width' '0')).ToString($inv),
    ([long](Get-Field $Req 'height' '0')).ToString($inv)
  ) -join '|'
}

# ---- the action executor -------------------------------------------------------------------------
function Invoke-WpmElevatedAction {
  param($Req, [int]$ClientPid)
  $action = [string](Get-Field $Req 'action')
  $out = @{ ok = $false; action = $action; detail = ''; verified = $false; error = '' }
  $hwnd = [IntPtr][long](Get-Field $Req 'hwnd' '0')
  $child = [IntPtr][long](Get-Field $Req 'child' '0')
  if (-not $hwnd -or -not [WpmElev]::IsWindow($hwnd)) { $out.error = 'no_target_window'; return $out }

  if ($action -ne 'window') {
    # THE BINDING CHECK. The child must be rooted in the window the caller NAMED. Without this the helper is
    # a general "press whatever handle I send you" service -- the target hwnd would be decoration, and a
    # frame could address any window on the desktop, including one the worker never inspected. This is the
    # check that keeps the helper a DELEGATE for one target rather than a privilege broker.
    if (-not $child -or -not [WpmElev]::IsWindow($child)) { $out.error = 'no_child_window'; return $out }
    $rootNow = [WpmElev]::RootOf($child)
    if ($rootNow -ne $hwnd.ToInt64()) {
      $out.error = "child_not_under_target(expected=$($hwnd.ToInt64()) root=$rootNow)"
      return $out
    }
    if (-not [WpmElev]::IsWindowEnabled($child)) { $out.detail = 'disabled=true' }
  } else {
    # The same idea pointed at the other end: `window` reshapes a TOP-LEVEL window, so the handle it is
    # given must be its own root. Without this a frame could name a Pane inside someone else's window and
    # have a High-IL process move that window -- an action on a window the caller never listed.
    $selfRoot = [WpmElev]::RootOf($hwnd)
    if ($selfRoot -ne $hwnd.ToInt64()) {
      $out.error = "not_top_level(expected=$($hwnd.ToInt64()) root=$selfRoot)"
      return $out
    }
  }
  $shell = [WpmElev]::GetShellWindow().ToInt64()

  switch ($action) {
    'click' {
      $x = [int](Get-Field $Req 'x' '-1'); $y = [int](Get-Field $Req 'y' '-1')
      if ($x -lt 0 -or $y -lt 0) { $out.error = 'needs_point'; return $out }
      $r = [WpmElev]::MessageClick($child, $x, $y)
      $out.detail = "msg=$r"
      if ($r -like 'ok|*') { $out.ok = $true; $out.verified = $true } else { $out.error = 'convert_failed' }
    }
    'type' {
      $text = [string](Get-Field $Req 'text')
      if ($text.Length -eq 0) { $out.error = 'empty_text'; return $out }
      if ($text.Length -gt 4096) { $out.error = 'text_too_long'; return $out }
      $caret = [string](Get-Field $Req 'caret' 'idle')
      if ($caret -notin @('idle', 'start', 'end')) { $out.error = 'bad_caret'; return $out }
      $replace = [bool](Get-Field $Req 'replace' $false)
      $lenBefore = [WpmElev]::TextLength($child)
      $sent = 0; $ss = -1; $se = -1
      $mode = [WpmElev]::MessageTextAt($child, $text, $replace, $caret, [ref]$sent, [ref]$ss, [ref]$se)
      # THE EFFECT CHECK, and it is honest about what it can see. WM_CHAR to an EDIT grows the control's
      # own WM_GETTEXTLENGTH, so the before/after pair says whether the buffer changed -- which is exactly
      # the claim the message door could never make from its own return value (win.ps1:349 documents an
      # unfocused EDIT that accepts every WM_CHAR and changes nothing). A custom control that keeps its
      # text somewhere other than its window buffer answers 0 either way, so this reports verified=false
      # with the numbers rather than upgrading a delivery report into a success.
      $lenAfter = [WpmElev]::TextLength($child)
      $grew = $lenAfter -gt $lenBefore
      $same = ($replace -and $lenAfter -eq $text.Length)
      $out.detail = "msg=$mode sent=$sent sel=$ss,$se lenBefore=$lenBefore lenAfter=$lenAfter"
      $out.ok = $true
      $out.verified = ($grew -or $same)
    }
    'focus' {
      $r = [WpmElev]::FocusChild($child)
      $fgNow = [WpmElev]::GetForegroundWindow().ToInt64()
      $out.detail = "press=$r fg=$fgNow target=$($hwnd.ToInt64()) shell=$shell"
      $out.ok = ($r -eq 'ok')
      # Verified only when the target actually came forward. A press into a control that kept the
      # foreground elsewhere did not focus anything the caller can type into.
      $out.verified = ($out.ok -and ($fgNow -eq $hwnd.ToInt64() -or [WpmElev]::RootOf([IntPtr]$fgNow) -eq $hwnd.ToInt64()))
    }
    'window' {
      # THE FIFTH SURFACE, and the reason it exists: win.ps1's Invoke-WpmWindowOp (win.ps1:1244) never
      # consulted the door table, so a cross-IL minimize/move used to "succeed" with verified=false. The
      # READ-BACK CRITERIA below are that function's, field for field -- a window's own state is the only
      # evidence that counts, because ShowWindow and SetWindowPos return booleans about the CALL. An op the
      # schema does not list is refused by name; it never falls through to a plausible default.
      $op = [string](Get-Field $Req 'op' '')
      $wx = [int](Get-Field $Req 'x' '0'); $wy = [int](Get-Field $Req 'y' '0')
      $ww = [int](Get-Field $Req 'width' '0'); $wh = [int](Get-Field $Req 'height' '0')
      $before = [WpmElev]::RectOf($hwnd)
      switch ($op) {
        'minimize' {
          [void][WpmElev]::ShowWindow($hwnd, [WpmElev]::SW_MINIMIZE)
          $iconic = [WpmElev]::IsIconic($hwnd)
          $out.ok = $iconic; $out.verified = $iconic
          $out.detail = 'op=minimize iconic=' + $iconic.ToString().ToLowerInvariant()
          if (-not $iconic) { $out.error = 'not_iconic' }
        }
        'restore' {
          [void][WpmElev]::ShowWindow($hwnd, [WpmElev]::SW_RESTORE)
          $iconic = [WpmElev]::IsIconic($hwnd)
          $out.ok = (-not $iconic); $out.verified = $out.ok
          $out.detail = 'op=restore iconic=' + $iconic.ToString().ToLowerInvariant()
          if ($iconic) { $out.error = 'still_iconic' }
        }
        'move' {
          # SWP_NOSIZE(1) | SWP_NOZORDER(4) | SWP_NOACTIVATE(16), the same triple win.ps1 passes: a move
          # that stole the foreground would be the disturbance this product refuses to cause, and a High-IL
          # process is the last place it should be tolerated.
          $called = [WpmElev]::SetWindowPos($hwnd, [IntPtr]::Zero, $wx, $wy, 0, 0, ([uint32]1 -bor [uint32]4 -bor [uint32]16))
          $r = [WpmElev]::RectOf($hwnd)
          $landed = ($r -and ([int]$r[0] -eq $wx) -and ([int]$r[1] -eq $wy))
          $out.ok = ($called -and $landed); $out.verified = $out.ok
          $out.detail = "op=move called=$wx,$wy rect=$($r -join ',') before=$($before -join ',')"
          if (-not $called) { $out.error = 'setwindowpos_refused' } elseif (-not $landed) { $out.error = 'not_moved' }
        }
        'resize' {
          $rw = [Math]::Max(1, $ww); $rh = [Math]::Max(1, $wh)
          $called = [WpmElev]::SetWindowPos($hwnd, [IntPtr]::Zero, 0, 0, $rw, $rh, ([uint32]2 -bor [uint32]4 -bor [uint32]16))
          $r = [WpmElev]::RectOf($hwnd)
          $cw = 0; $ch = 0
          if ($r) { $cw = [int]$r[2] - [int]$r[0]; $ch = [int]$r[3] - [int]$r[1] }
          # +-2px, for the same reason win.ps1 allows it: a window may clamp a size to its own minimum, and
          # a 1px frame difference between what the app asked for and what the rect reports is normal.
          $fits = ($r -and ([Math]::Abs($cw - $rw) -le 2) -and ([Math]::Abs($ch - $rh) -le 2))
          $out.ok = ($called -and $fits); $out.verified = $out.ok
          $out.detail = "op=resize asked=${rw}x${rh} size=${cw}x${ch} rect=$($r -join ',')"
          if (-not $called) { $out.error = 'setwindowpos_refused' } elseif (-not $fits) { $out.error = 'size_clamped' }
        }
        'topmost' {
          $called = [WpmElev]::TopmostNoActivate($hwnd)
          $ex = [WpmElev]::GetWindowLong($hwnd, [WpmElev]::GWL_EXSTYLE)
          $isTop = ($ex -band [WpmElev]::WS_EX_TOPMOST) -ne 0
          $out.ok = ($called -and $isTop); $out.verified = $out.ok
          $out.detail = "op=topmost topmost=$($isTop.ToString().ToLowerInvariant()) exStyle=0x$($ex.ToString('X')) activated=no"
          if (-not $isTop) { $out.error = 'not_topmost' }
        }
        default {
          $out.error = "unknown_window_op($op)"
        }
      }
    }
    default { $out.error = 'unknown_action' }
  }
  return $out
}

# ---- main loop -----------------------------------------------------------------------------------
$server = $null
try {
  $pipeSec = New-WpmPipeSecurity
  $aceCount = @($pipeSec.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])).Count
  if ($aceCount -lt 1) {
    # FAIL CLOSED, LOUDLY. An empty DACL would leave a High-IL process running that no one can talk to --
    # the worker would report "helper not listening" forever, and the owner would have approved a UAC
    # prompt for a process doing nothing. Exiting is the only honest response to "I cannot serve".
    throw 'the pipe DACL has no access entries; refusing to start an unreachable privileged process'
  }
  $server = Open-WpmElevInstance -Name $PipeName -Security $pipeSec
  if (-not $server) { throw 'cannot open the elevation pipe (the instance was refused)' }
} catch {
  Write-Error ('cannot open the elevation pipe: ' + $_.Exception.Message)
  exit 3
}

# POST THE ACCEPT BEFORE THE SLOW WORK, NOT AFTER IT. Everything between this line and the loop -- the token
# read that measures the integrity level, the SHA-256 of this file, the audit append, the console writes --
# is milliseconds of window in which the instance exists but nothing has asked to wait on it, and a client
# that attaches in that window is the 233 that used to kill the helper. See Start-WpmAccept.
$pending = Start-WpmAccept -Server $server

$selfPid = [int][WpmElev]::GetCurrentProcessId()
# MEASURED, never asserted: see [WpmElev]::IntegrityRid for why a helper that claims High on faith is worse
# than one that says nothing. 0x3000 is the number the whole feature is aiming at.
$ownRid = [WpmElev]::IntegrityRid()
$ilName = switch ($ownRid) { 0x1000 { 'low' } 0x2000 { 'medium' } 0x3000 { 'high' } 0x4000 { 'system' } default { 'unknown' } }
if ($ownRid -ne 0x3000) {
  # Running without elevation is not this helper's job. It is left running (the caller can still use it
  # against same-IL targets, and the audit records the level) but the refusal is loud on stderr, because
  # a silent Medium-IL "privileged" helper is the failure shape that would waste a debugging session.
  [Console]::Error.WriteLine("wpm-elevation-helper NOT elevated (il=$ilName rid=0x$('{0:X4}' -f $ownRid)); writes to a High-IL target will still be refused by UIPI")
}
# WHICH BYTES THE OWNER CONSENTED TO. There is no Authenticode here (the helper is a script by measured
# decision, not by omission -- see the header), so the reviewable fact is the digest of the file that just
# started, hashed from the running process's own view of $PSCommandPath. src/engine/elevation.ps1 computes
# the same value from the worker's side and reports it in `status`; the pair in one audit log is what makes
# "the script changed between the consent and the command" an observation instead of a hope. Empty is
# recorded as `unreadable`, never as a blank field a reader would parse as agreement.
$selfHash = ''
try {
  # The same reason as Get-WpmSha256Hex in src/engine/elevation.ps1, and the reason this is inlined rather
  # than dot-sourced: `Get-FileHash` resolves or not depending on how the powershell arm was started (the
  # digest came back empty under the npm-spawned helper and populated under a direct one, same file, same
  # machine). SHA256 comes from the assembly the HMAC key already uses, so the two sides of this comparison
  # cannot disagree because of a MODULE and then be read as a swapped script.
  $fs = [System.IO.File]::Open($PSCommandPath, 'Open', 'Read', 'ReadWrite')
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { $selfHash = (([System.BitConverter]::ToString($sha.ComputeHash($fs))).Replace('-', '')).ToLowerInvariant() }
  finally {
    try { $fs.Dispose() } catch { }
    try { $sha.Dispose() } catch { }
  }
  if ($selfHash) { $selfHash = $selfHash.Substring(0, 16) }
} catch { $selfHash = '' }
if (-not $selfHash) { $selfHash = 'unreadable' }
Write-WpmAudit -Action 'start' -Hwnd '' -ClientPid $selfPid -Outcome 'online' -Note "pipe=$PipeName il=$ilName idleMs=$IdleMs parent=$ParentPid script=$selfHash"
[Console]::Out.WriteLine('wpm-elevation-helper online pid=' + $selfPid + ' il=' + $ilName + ' pipe=' + $PipeName + ' script=' + $selfHash)
[Console]::Out.Flush()

$lastCommandMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$quit = $false
# Consecutive pipe-layer failures, counted rather than fatal. See the two catches in the loop for why one
# failure of EndWaitForConnection or Disconnect is a normal event on this protocol.
$acceptMisses = 0
$reconnects = 0
$beginMisses = 0
try {
  while (-not $quit) {
    # ONE OUTSTANDING ACCEPT AT A TIME. `$pending` carries the wait posted by the previous pass (or, on the
    # first pass, the one posted before the start-up work) and is cleared the instant it is consumed, so two
    # ConnectNamedPipe requests are never in flight on the same instance.
    if ($null -eq $pending) { $pending = Start-WpmAccept -Server $server }
    if ($pending.failed) {
      # Cannot wait, and no client is attached either. The instance is spent, so it is rebuilt rather than
      # retried (a second Disconnect on the same handle is how the release above died); three in a row is a
      # pipe that will not serve even when reopened, and then the helper leaves WITH A REASON.
      $beginMisses++
      Write-WpmAudit -Action 'error' -Hwnd '' -ClientPid $selfPid -Outcome "begin_failed_${beginMisses}_nopid"
      if ($beginMisses -ge 3) {
        Write-WpmAudit -Action 'exit' -Hwnd '' -ClientPid $selfPid -Outcome 'begin_gave_up'
        $quit = $true; break
      }
      $server = Open-WpmElevInstance -Name $PipeName -Security $pipeSec -OldServer $server
      if (-not $server) {
        Write-WpmAudit -Action 'exit' -Hwnd '' -ClientPid $selfPid -Outcome 'reopen_failed'
        $quit = $true; break
      }
      $pending = $null
      Start-Sleep -Milliseconds 50
      continue
    }
    $beginMisses = 0
    $ready = [bool]$pending.ready
    $earlyPid = [int]$pending.clientPid
    $ar = $pending.ar
    $pending = $null
    if ($ready) {
      # THE CLIENT GOT THERE FIRST, AND .NET CANNOT SERVE IT. No wait was ever completed, so the wrapper
      # still believes the instance is listening, and a read on it throws (measured: `helper_exception` on
      # the very next line, for a client that had a legitimate frame to send). Rebuilding is the honest
      # answer -- the caller's round trip fails once and its next attempt lands on an instance that asked to
      # be waited on before it could be attached to. The line is recorded because a helper that silently
      # drops callers looks identical to one that never had a caller to drop.
      Write-WpmAudit -Action 'accept' -Hwnd '' -ClientPid $selfPid -Outcome "early_connect_$earlyPid"
      $server = Open-WpmElevInstance -Name $PipeName -Security $pipeSec -OldServer $server
      if (-not $server) {
        Write-WpmAudit -Action 'exit' -Hwnd '' -ClientPid $selfPid -Outcome 'reopen_failed'
        $quit = $true; break
      }
      $pending = $null
      continue
    }
    # WAIT UNDER A WATCHDOG. WaitForConnection blocks with no way to notice that the worker died, and a
    # blocked High-IL process that outlives its owner is the precise failure this file exists to avoid. So
    # the async handle is polled on a 200ms tick and both kill conditions are re-checked on every tick.
    #
    # THE TICK VARIABLES ARE CASE-DISTINCT FROM THE PARAMETERS ON PURPOSE. PowerShell compares variable
    # names case-INSENSITIVELY, so writing `$idleMs = <elapsed>` inside this loop ASSIGNS THE PARAMETER
    # `$IdleMs`, and the next line's `$idleMs -gt $IdleMs` compares a value with itself -- an exit
    # condition that can never fire, silently, while the file's own header promises it. Measured: a helper
    # started with -IdleMs 3000 was still listening 12s later. Names here are `$sinceMs`/`$parentGone`;
    # a new tick variable must not collide with a parameter name in either spelling.
    while (-not $ar.AsyncWaitHandle.WaitOne(200)) {
      if ($ParentPid -gt 0) {
        $parentGone = $true
        try { [void][System.Diagnostics.Process]::GetProcessById([int]$ParentPid); $parentGone = $false } catch { }
        if ($parentGone) {
          Write-WpmAudit -Action 'exit' -Hwnd '' -ClientPid ([int]$ParentPid) -Outcome 'parent_gone'
          $quit = $true; break
        }
      }
      $sinceMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $lastCommandMs
      if ($IdleMs -gt 0 -and $sinceMs -gt $IdleMs) {
        Write-WpmAudit -Action 'exit' -Hwnd '' -ClientPid $selfPid -Outcome "idle_${sinceMs}ms"
        $quit = $true; break
      }
    }
    if ($quit) { break }
    try {
      $server.EndWaitForConnection($ar)
      $acceptMisses = 0
    } catch {
      # ONE throw here is a client that hung up around the completion of the wait -- the liveness probe does
      # exactly that, connect and close without sending. Treating it as fatal made the helper leave through
      # `stop offline` with no exit reason, and the worker then reported `helper_absent` for the rest of the
      # session: a privileged process that dies on a benign disconnect is not safer, it is only unavailable,
      # and the owner has to answer a second consent dialog for nothing. The handle is spent once the other
      # end is gone, so the recovery is a new instance, not another wait on this one; THREE rebuilds in a
      # row is a pipe that cannot serve at all, and that one does exit.
      $acceptMisses++
      Write-WpmAudit -Action 'error' -Hwnd '' -ClientPid $selfPid -Outcome "accept_failed_$acceptMisses"
      if ($acceptMisses -ge 3) {
        Write-WpmAudit -Action 'exit' -Hwnd '' -ClientPid $selfPid -Outcome 'accept_gave_up'
        $quit = $true; break
      }
      $server = Open-WpmElevInstance -Name $PipeName -Security $pipeSec -OldServer $server
      if (-not $server) {
        Write-WpmAudit -Action 'exit' -Hwnd '' -ClientPid $selfPid -Outcome 'reopen_failed'
        $quit = $true; break
      }
      $pending = $null
      continue
    }

    $reply = ''
    $clientPid = 0
    try {
      $pidOut = [uint32]0
      $okPid = [WpmElev]::GetNamedPipeClientProcessId($server.SafePipeHandle.DangerousGetHandle(), [ref]$pidOut)
      $clientPid = [int]$pidOut
      $deny = if (-not $okPid) { 'pid_unreadable' } else { Test-WpmClientAllowed -ClientPid $clientPid }
      if ($deny) {
        Write-WpmAudit -Action 'reject' -Hwnd '' -ClientPid $clientPid -Outcome $deny
        $reply = '{"ok":false,"action":"","detail":"","verified":false,"error":"forbidden"}'
      } else {
        # leaveOpen = true: the stream must not dispose the pipe out from under Disconnect()/the write.
        $reader = [System.IO.StreamReader]::new($server, [System.Text.Encoding]::UTF8, $false, 4096, $true)
        $line = $reader.ReadLine()
        if ($null -eq $line) {
          $reply = ''
        } elseif ($line.Length -gt 65536) {
          Write-WpmAudit -Action 'reject' -Hwnd '' -ClientPid $clientPid -Outcome 'frame_too_long'
          $reply = '{"ok":false,"action":"","detail":"","verified":false,"error":"frame_too_long"}'
        } else {
          $req = $null
          try { $req = $line | ConvertFrom-Json } catch { $req = $null }
          $reqAction = [string](Get-Field $req 'action')
          if ($null -eq $req -or -not $reqAction) {
            $reply = '{"ok":false,"action":"","detail":"","verified":false,"error":"bad_frame"}'
          } elseif ([int](Get-Field $req 'v' '0') -ne 1) {
            $reply = '{"ok":false,"action":"' + $reqAction + '","detail":"","verified":false,"error":"proto_version"}'
          } else {
            $want = Get-WpmHmacHex -Canonical (Get-WpmCanonical -Req $req)
            if (-not (Test-WpmHmacEqual -Expected $want -Actual ([string](Get-Field $req 'hmac')))) {
              Write-WpmAudit -Action $reqAction -Hwnd ([string](Get-Field $req 'hwnd' '0')) -ClientPid $clientPid -Outcome 'bad_hmac'
              $reply = '{"ok":false,"action":"' + $reqAction + '","detail":"","verified":false,"error":"bad_hmac"}'
            } else {
              $res = Invoke-WpmElevatedAction -Req $req -ClientPid $clientPid
              $lastCommandMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
              Write-WpmAudit -Action $reqAction -Hwnd ([string](Get-Field $req 'hwnd' '0')) -ClientPid $clientPid `
                -Outcome $(if ($res.ok) { 'ok' } else { 'failed' }) `
                -Note $(if ($res.error) { [string]$res.error } else { [string]$res.detail })
              $reply = (@{
                ok = [bool]$res.ok; action = [string]$res.action; detail = [string]$res.detail
                verified = [bool]$res.verified; error = [string]$res.error
              } | ConvertTo-Json -Compress -Depth 4)
            }
          }
        }
      }
    } catch {
      $reply = '{"ok":false,"action":"","detail":"","verified":false,"error":"helper_exception"}'
      Write-WpmAudit -Action 'error' -Hwnd '' -ClientPid $clientPid -Outcome 'helper_exception'
    }
    if ($reply) {
      try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($reply + "`n")
        $server.Write($bytes, 0, $bytes.Length)
        $server.Flush()
        $server.WaitForPipeDrain()
      } catch { }
    }
    try { $server.Disconnect(); $reconnects = 0 } catch {
      # THE CLIENT HUNG UP FIRST, SO THE INSTANCE IS SPENT. DisconnectNamedPipe throws 233 once the other
      # end's last handle is closed -- the probe's connect-and-close does exactly that -- and retrying the
      # same handle cannot return it to listening. Rebuilding is the recovery: measured, counting three of
      # these and exiting killed the helper after three successful probes, which is the same "dies right
      # after coming online" shape as the accept race, one call later. A failure to rebuild IS terminal,
      # because at that point nothing can reach the helper again.
      $reconnects++
      Write-WpmAudit -Action 'error' -Hwnd '' -ClientPid $selfPid -Outcome "disconnect_failed_$reconnects"
      $server = Open-WpmElevInstance -Name $PipeName -Security $pipeSec -OldServer $server
      if (-not $server) {
        Write-WpmAudit -Action 'exit' -Hwnd '' -ClientPid $selfPid -Outcome 'reopen_failed'
        $quit = $true; break
      }
      $pending = $null
    }
  }
} catch {
  # A HELPER THAT DIES SILENTLY IS NOT SAFE, IT IS UNDEBUGGABLE. The elevated arm was measured doing
  # exactly this: `start ... il=high` and then `stop offline` in the same second, with no exit reason -- the
  # only two logged exits are the parent watchdog and the idle budget, so an uncaught exception had unwound
  # through the `finally` and the process was gone. Nothing else could see why, because an elevated
  # `-WindowStyle Hidden` child has no console to scroll back to, and Start-Process cannot redirect the
  # streams of a -Verb RunAs launch. So the exception type lands in the same log as the audit trail.
  #
  # Type name and not message: a message is free text that can carry '=', spaces and -- from a P/Invoke
  # failure -- a Windows error string, and this log is a key=value file a script will parse.
  #
  # THE SIDE FILE EXISTS BECAUSE THE AUDIT LINE CANNOT ANSWER "WHERE". `crashed_IOException` says a call
  # failed; it does not say which of the statements in the loop failed, and only some of them have a fix
  # worth making. An elevated `-WindowStyle Hidden` child has no console to scroll back to
  # (`Start-Process` cannot redirect the streams of a `-Verb RunAs` launch), so this side file is the only
  # place the line number and script stack trace exist at all -- it is how line 688 was found on 2026-12-04
  # without making the owner answer a second consent dialog. It carries harness text -- exception, line,
  # stack -- and never a caller payload, so it does not break the "no typed text in a log file" rule above.
  $why = $_.Exception.GetType().Name
  Write-WpmAudit -Action 'error' -Hwnd '' -ClientPid $selfPid -Outcome ("crashed_" + $why)
  try {
    $crashPath = Join-Path $AuditDir 'elevation-crash.txt'
    $stamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    $where = ''
    if ($_.InvocationInfo) { $where = ' line=' + $_.InvocationInfo.ScriptLineNumber }
    Add-Content -LiteralPath $crashPath -Encoding UTF8 -Value ($stamp + ' pid=' + $selfPid + $where + [Environment]::NewLine + ($_ | Out-String))
  } catch { }
  try { [Console]::Error.WriteLine('wpm-elevation-helper crashed: ' + $why + ' -- ' + $_.Exception.Message) } catch { }
  exit 5
} finally {
  try { $server.Dispose() } catch { }
  Write-WpmAudit -Action 'stop' -Hwnd '' -ClientPid $selfPid -Outcome 'offline'
  [Console]::Out.WriteLine('wpm-elevation-helper exit pid=' + $selfPid)
}
