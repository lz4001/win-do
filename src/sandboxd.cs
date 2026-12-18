// Win Do isolated-desktop helper.
// Creates/opens a private Windows desktop ("WinDoSandbox") in the current
// window station and launches processes onto it, so apps run in the background
// without appearing on (or taking focus from) the user's active desktop.
//
// Usage:
//   sandboxd.exe ensure
//   sandboxd.exe bridge <port>          start win-do bridge server.mjs on the isolated desktop
//   sandboxd.exe run <command line>     launch a process on the isolated desktop
//   sandboxd.exe destroy                kill recorded sandbox processes
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

class SandboxD
{
    const string DESKTOP_NAME = "WinDoSandbox";
    const uint GENERIC_ALL = 0x10000000;
    const uint CREATE_NO_WINDOW = 0x08000000;
    const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateDesktop(string lpszDesktop, IntPtr lpszDevice, IntPtr pDevmode, int dwFlags, uint dwDesiredAccess, IntPtr lpsa);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr OpenDesktop(string lpszDesktop, int dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool CloseDesktop(IntPtr hDesktop);
    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr hDesktop, EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr hObject);

    static string StateDir
    {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "win-do"); }
    }
    static string PidFile { get { return Path.Combine(StateDir, "sandbox-pids.txt"); } }

    static string Q(string s)
    {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '\\') b.Append("\\\\");
            else if (c == '"') b.Append("\\\"");
            else if (c == '\n') b.Append("\\n");
            else if (c == '\r') b.Append("\\r");
            else if (c == '\t') b.Append("\\t");
            else if (c < 32) b.Append(" ");
            else b.Append(c);
        }
        return b.Append('"').ToString();
    }

    static IntPtr EnsureDesktop()
    {
        IntPtr h = OpenDesktop(DESKTOP_NAME, 0, false, GENERIC_ALL);
        if (h != IntPtr.Zero) return h;
        h = CreateDesktop(DESKTOP_NAME, IntPtr.Zero, IntPtr.Zero, 0, GENERIC_ALL, IntPtr.Zero);
        return h;
    }

    static string DesktopPath { get { return "WinSta0\\" + DESKTOP_NAME; } }

    static bool LaunchOnSandbox(string cmdLine, string cwd, out int pid, out int err)
    {
        STARTUPINFO si = new STARTUPINFO();
        si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
        si.lpDesktop = DesktopPath;
        PROCESS_INFORMATION pi;
        StringBuilder cmd = new StringBuilder(cmdLine);
        bool ok = CreateProcess(null, cmd, IntPtr.Zero, IntPtr.Zero, false, CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
            IntPtr.Zero, cwd, ref si, out pi);
        err = ok ? 0 : Marshal.GetLastWin32Error();
        pid = ok ? pi.dwProcessId : 0;
        if (ok) { CloseHandle(pi.hThread); CloseHandle(pi.hProcess); }
        return ok;
    }

    static string FindNode()
    {
        string env = Environment.GetEnvironmentVariable("WIN_DO_NODE");
        if (!string.IsNullOrEmpty(env) && File.Exists(env)) return env;
        string path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string dir in path.Split(';'))
        {
            if (string.IsNullOrWhiteSpace(dir)) continue;
            try
            {
                string p = Path.Combine(dir.Trim().Trim('"'), "node.exe");
                if (File.Exists(p)) return p;
            }
            catch { }
        }
        foreach (string guess in new string[] { @"C:\Program Files\nodejs\node.exe", @"C:\Program Files (x86)\nodejs\node.exe" })
            if (File.Exists(guess)) return guess;
        return null;
    }

    static void RecordPid(int pid, string label)
    {
        try { Directory.CreateDirectory(StateDir); File.AppendAllText(PidFile, pid + "\t" + label + "\r\n", Encoding.UTF8); } catch { }
    }

    // Send one action line to a win-do bridge port and return its JSON reply (or null).
    static string SendAction(int port, string json, int timeoutMs)
    {
        try
        {
            using (System.Net.Sockets.TcpClient c = new System.Net.Sockets.TcpClient())
            {
                IAsyncResult ar = c.BeginConnect("127.0.0.1", port, null, null);
                if (!ar.AsyncWaitHandle.WaitOne(300)) return null;
                c.EndConnect(ar);
                c.NoDelay = true;
                c.SendTimeout = timeoutMs;
                c.ReceiveTimeout = timeoutMs;
                using (System.Net.Sockets.NetworkStream ns = c.GetStream())
                {
                    byte[] outb = Encoding.UTF8.GetBytes(json + "\n");
                    ns.Write(outb, 0, outb.Length);
                    using (MemoryStream ms = new MemoryStream())
                    {
                        byte[] buf = new byte[8192];
                        while (true)
                        {
                            int n = ns.Read(buf, 0, buf.Length);
                            if (n <= 0) break;
                            ms.Write(buf, 0, n);
                            byte[] arr = ms.ToArray();
                            for (int i = 0; i < arr.Length; i++)
                                if (arr[i] == (byte)'\n') return Encoding.UTF8.GetString(arr, 0, i);
                        }
                        return Encoding.UTF8.GetString(ms.ToArray());
                    }
                }
            }
        }
        catch { return null; }
    }

    static bool DesktopExists()
    {
        IntPtr h = OpenDesktop(DESKTOP_NAME, 0, false, GENERIC_ALL);
        if (h == IntPtr.Zero) return false;
        CloseDesktop(h);
        return true;
    }

    static void KillTree(int pid)
    {
        try
        {
            ProcessStartInfo psi = new ProcessStartInfo("taskkill.exe", "/PID " + pid + " /T /F");
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            using (Process p = Process.Start(psi))
            {
                p.WaitForExit(1500);
            }
        }
        catch { }
        try
        {
            Process p = Process.GetProcessById(pid);
            p.Kill();
        }
        catch { }
    }

    static void KillSandboxOnce(out int killed, out int failed)
    {
        killed = 0; failed = 0;
        System.Collections.Generic.HashSet<int> pids = new System.Collections.Generic.HashSet<int>();
        IntPtr h = OpenDesktop(DESKTOP_NAME, 0, false, GENERIC_ALL);
        if (h != IntPtr.Zero)
        {
            EnumDesktopWindows(h, delegate(IntPtr w, IntPtr l)
            {
                uint wp;
                GetWindowThreadProcessId(w, out wp);
                if (wp != 0) pids.Add((int)wp);
                return true;
            }, IntPtr.Zero);
            CloseDesktop(h);
        }
        if (File.Exists(PidFile))
        {
            foreach (string raw in File.ReadAllLines(PidFile))
            {
                if (string.IsNullOrWhiteSpace(raw)) continue;
                string[] parts = raw.Split('\t');
                int pid;
                if (int.TryParse(parts[0], out pid)) pids.Add(pid);
            }
        }
        int self = Process.GetCurrentProcess().Id;
        pids.Remove(self);
        foreach (int pid in pids)
        {
            try { Process.GetProcessById(pid); } catch { continue; } // already gone
            KillTree(pid);
            bool gone = false;
            for (int i = 0; i < 10; i++)
            {
                try { Process.GetProcessById(pid); System.Threading.Thread.Sleep(100); }
                catch { gone = true; break; }
            }
            if (gone) killed++; else failed++;
        }
        try { if (File.Exists(PidFile)) File.Delete(PidFile); } catch { }
    }

    // Kill every process belonging to the isolated desktop (window owners + recorded launch trees),
    // wait for Windows to destroy the desktop object itself (it vanishes once no process/handle remains).
    static string CleanupDesktop()
    {
        int killedTotal = 0, failedTotal = 0;
        for (int round = 0; round < 5; round++)
        {
            int k, f;
            KillSandboxOnce(out k, out f);
            killedTotal += k;
            failedTotal += f;
            System.Threading.Thread.Sleep(350);
            if (!DesktopExists()) break;
        }
        bool closed = !DesktopExists();
        return "{\"killed\":" + killedTotal + ",\"failed\":" + failedTotal + ",\"desktopClosed\":" + (closed ? "true" : "false") + "}";
    }

    static void DeleteIfExists(string p)
    {
        try { if (File.Exists(p)) File.Delete(p); } catch { }
    }

static string LivePidFile { get { return Path.Combine(StateDir, "sandbox_live_pid.txt"); } }
    static string StaticPidFile { get { return Path.Combine(StateDir, "sandbox_static_pid.txt"); } }
    static string LiveStopFile { get { return Path.Combine(StateDir, "sandbox_preview_stop.txt"); } }
    static string StaticStopFile { get { return Path.Combine(StateDir, "sandbox_static_stop.txt"); } }

    static void CleanupLiveFiles()
    {
        // sandbox_preview_state.txt is a UI preference (window position/mode/size)
        // like the foreground preview_state.txt; keep it across sessions.
        DeleteIfExists(Path.Combine(StateDir, "sandbox_live.png"));
        DeleteIfExists(LivePidFile);
        DeleteIfExists(StaticPidFile);
        DeleteIfExists(LiveStopFile);
        DeleteIfExists(StaticStopFile);
        try
        {
            foreach (string f in Directory.GetFiles(StateDir, "sandbox_live_*_tmp.png")) DeleteIfExists(f);
        }
        catch { }
    }

    static bool ProcessAlive(int pid)
    {
        try { Process p = Process.GetProcessById(pid); p.Refresh(); return !p.HasExited; }
        catch { return false; }
    }

    static void StopPreviewWindow(string pidFile, string stopFile, string exeName, string titlePart, bool wait)
    {
        try { Directory.CreateDirectory(StateDir); File.WriteAllText(stopFile, "1"); } catch { }
        int pid = 0;
        try { if (File.Exists(pidFile)) int.TryParse(File.ReadAllText(pidFile).Trim(), out pid); } catch { }
        if (wait && pid > 0)
        {
            // Give the preview a moment to observe the stop flag and close itself.
            for (int i = 0; i < 8; i++)
            {
                if (!ProcessAlive(pid)) { pid = 0; break; }
                System.Threading.Thread.Sleep(100);
            }
        }
        if (pid > 0)
        {
            try
            {
                Process p = Process.GetProcessById(pid);
                p.Refresh();
                bool nameOk = string.Equals(p.ProcessName, exeName, StringComparison.OrdinalIgnoreCase);
                string title = "";
                try { title = p.MainWindowTitle ?? ""; } catch { }
                bool titleOk = string.IsNullOrEmpty(titlePart) || title.IndexOf(titlePart, StringComparison.Ordinal) >= 0;
                if (nameOk && titleOk)
                {
                    try { p.CloseMainWindow(); } catch { }
                    System.Threading.Thread.Sleep(250);
                    try { Process p2 = Process.GetProcessById(pid); p2.Kill(); } catch { }
                }
            }
            catch { }
        }
        DeleteIfExists(pidFile);
        DeleteIfExists(stopFile);
    }

    static void StopLivePreview()
    {
        StopPreviewWindow(LivePidFile, LiveStopFile, "preview-host", "Win Do 隔离桌面", true);
    }

    static void StopStaticPreview()
    {
        StopPreviewWindow(StaticPidFile, StaticStopFile, "powershell", "隔离桌面", false);
    }

    static void StopAllPreviews()
    {
        StopLivePreview();
        StopStaticPreview();
    }

    static void CleanupProfile()
    {
        try
        {
            string profile = Path.Combine(StateDir, "sandbox-edge-profile");
            for (int i = 0; i < 3 && Directory.Exists(profile); i++)
            {
                try { Directory.Delete(profile, true); } catch { System.Threading.Thread.Sleep(300); }
            }
        }
        catch { }
    }

    static void CleanupSessionFiles(bool deleteShots)
    {
        try
        {
            string shotsFile = Path.Combine(StateDir, "sandbox_shots.txt");
            if (deleteShots && File.Exists(shotsFile))
            {
                foreach (string line in File.ReadAllLines(shotsFile))
                {
                    string s = line.Trim();
                    if (s.Length > 0) DeleteIfExists(s);
                }
            }
            if (deleteShots) DeleteIfExists(shotsFile);
            DeleteIfExists(Path.Combine(StateDir, "sandbox_last.json"));
            DeleteIfExists(PidFile);
        }
        catch { }
        CleanupLiveFiles();
        CleanupProfile();
    }

    static bool BridgeAlive(int port)
    {
        string r = SendAction(port, "{\"_ping\":true}", 500);
        return r != null && r.Contains("pong");
    }

    static bool WaitBridgeReady(int port, int timeoutMs)
    {
        int waited = 0;
        while (waited < timeoutMs)
        {
            if (BridgeAlive(port)) return true;
            System.Threading.Thread.Sleep(150);
            waited += 150;
        }
        return BridgeAlive(port);
    }

    static bool StartLivePreview(int port, out int livePid)
    {
        livePid = 0;
        string exe = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "preview-host.exe"));
        if (!File.Exists(exe)) return false;
        try
        {
            DeleteIfExists(LiveStopFile);
            ProcessStartInfo psi = new ProcessStartInfo(exe, "--mode sandbox --port " + port);
            psi.UseShellExecute = true;
            psi.WindowStyle = ProcessWindowStyle.Normal;
            Process lp = Process.Start(psi);
            if (lp == null) return false;
            livePid = lp.Id;
            try { File.WriteAllText(LivePidFile, lp.Id.ToString()); } catch { }
            System.Threading.Thread.Sleep(300);
            try { lp.Refresh(); return !lp.HasExited; } catch { return true; }
        }
        catch { return false; }
    }

    static bool EnsureLivePreview(int port, out int livePid)
    {
        livePid = 0;
        try
        {
            if (File.Exists(LivePidFile))
            {
                int pid = 0;
                int.TryParse(File.ReadAllText(LivePidFile).Trim(), out pid);
                if (pid > 0)
                {
                    try
                    {
                        Process p = Process.GetProcessById(pid);
                        p.Refresh();
                        if (!p.HasExited && string.Equals(p.ProcessName, "preview-host", StringComparison.OrdinalIgnoreCase)
                            && (p.MainWindowTitle ?? "").IndexOf("Win Do 隔离桌面", StringComparison.Ordinal) >= 0)
                        {
                            livePid = pid;
                            return true;
                        }
                    }
                    catch { }
                }
            }
        }
        catch { }
        return StartLivePreview(port, out livePid);
    }

    static bool StartStaticPreview()
    {
        string ps1 = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "sandbox-preview.ps1"));
        if (!File.Exists(ps1)) return false;
        try
        {
            DeleteIfExists(StaticStopFile);
            ProcessStartInfo psi = new ProcessStartInfo("powershell.exe",
                "-NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File \"" + ps1 + "\"");
            psi.UseShellExecute = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            Process p = Process.Start(psi);
            if (p == null) return false;
            try { File.WriteAllText(StaticPidFile, p.Id.ToString()); } catch { }
            System.Threading.Thread.Sleep(250);
            try { p.Refresh(); return !p.HasExited; } catch { return true; }
        }
        catch { return false; }
    }

    static int Main(string[] args)
    {
        try { Console.OutputEncoding = new UTF8Encoding(false); } catch { }
        if (args.Length == 0) { Console.WriteLine("{\"ok\":false,\"error\":\"usage: sandboxd.exe ensure|bridge <port>|preview <port>|run <cmdline>|finish ok|incomplete [port]|destroy|status\"}"); return 0; }
        string cmd = args[0].ToLowerInvariant();
        if (cmd == "ensure")
        {
            IntPtr h = EnsureDesktop();
            if (h == IntPtr.Zero) { Console.WriteLine("{\"ok\":false,\"error\":\"CreateDesktop/OpenDesktop failed\",\"win32\":" + Marshal.GetLastWin32Error() + "}"); return 0; }
            CloseDesktop(h);
            Console.WriteLine("{\"ok\":true,\"desktop\":" + Q(DesktopPath) + "}");
            return 0;
        }
        if (cmd == "bridge")
        {
            int port = args.Length > 1 ? int.Parse(args[1]) : 47824;
            // Reuse a live bridge: only make sure the preview window exists; never wipe the desktop.
            if (BridgeAlive(port))
            {
                int existingPid = 0;
                bool lpExisting = EnsureLivePreview(port, out existingPid);
                Console.WriteLine("{\"ok\":true,\"reused\":true,\"port\":" + port + ",\"desktop\":" + Q(DesktopPath)
                    + ",\"livePreview\":" + (lpExisting ? "true" : "false") + "}");
                return 0;
            }
            // Fresh session: clear any leftovers from an earlier isolated-desktop run.
            StopAllPreviews();
            SendAction(port, "{\"action\":\"stop\"}", 800);
            CleanupDesktop();
            CleanupSessionFiles(true);
            // Entering isolated desktop mode: close any preview window lingering on the user's desktop.
            SendAction(47823, "{\"action\":\"preview\",\"off\":true}", 600);
            string serverJs = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "server.mjs"));
            if (!File.Exists(serverJs)) { Console.WriteLine("{\"ok\":false,\"error\":\"server.mjs not found\"}"); return 0; }
            string node = FindNode();
            if (node == null) { Console.WriteLine("{\"ok\":false,\"error\":\"node.exe not found\"}"); return 0; }
            IntPtr h = EnsureDesktop();
            if (h == IntPtr.Zero) { Console.WriteLine("{\"ok\":false,\"error\":\"desktop create failed\",\"win32\":" + Marshal.GetLastWin32Error() + "}"); return 0; }
            Environment.SetEnvironmentVariable("WIN_DO_PORT", port.ToString());
            Environment.SetEnvironmentVariable("WIN_DO_SANDBOX", "1");
            int pid, err;
            string cmdLine = "\"" + node + "\" \"" + serverJs + "\" --daemon";
            bool ok = LaunchOnSandbox(cmdLine, Path.GetDirectoryName(serverJs), out pid, out err);
            CloseDesktop(h);
            if (!ok) { Console.WriteLine("{\"ok\":false,\"error\":\"CreateProcess failed\",\"win32\":" + err + "}"); return 0; }
            RecordPid(pid, "bridge:" + port);
            bool ready = WaitBridgeReady(port, 5000);
            // Open the live preview window on the user's desktop so the hidden desktop is visible.
            int livePid;
            bool livePreview = StartLivePreview(port, out livePid);
            Console.WriteLine("{\"ok\":true,\"pid\":" + pid + ",\"port\":" + port + ",\"desktop\":" + Q(DesktopPath)
                + ",\"ready\":" + (ready ? "true" : "false") + ",\"livePreview\":" + (livePreview ? "true" : "false") + "}");
            return 0;
        }
        if (cmd == "preview")
        {
            int port = args.Length > 1 ? int.Parse(args[1]) : 47824;
            int livePid;
            bool livePreview = EnsureLivePreview(port, out livePid);
            Console.WriteLine("{\"ok\":true,\"port\":" + port + ",\"livePreview\":" + (livePreview ? "true" : "false") + "}");
            return 0;
        }
        if (cmd == "run")
        {
            if (args.Length < 2) { Console.WriteLine("{\"ok\":false,\"error\":\"missing command line\"}"); return 0; }
            string cmdLine = string.Join(" ", args, 1, args.Length - 1);
            IntPtr h = EnsureDesktop();
            if (h == IntPtr.Zero) { Console.WriteLine("{\"ok\":false,\"error\":\"desktop create failed\",\"win32\":" + Marshal.GetLastWin32Error() + "}"); return 0; }
            int pid, err;
            bool ok = LaunchOnSandbox(cmdLine, null, out pid, out err);
            CloseDesktop(h);
            if (!ok) { Console.WriteLine("{\"ok\":false,\"error\":\"CreateProcess failed\",\"win32\":" + err + ",\"cmd\":" + Q(cmdLine) + "}"); return 0; }
            RecordPid(pid, "app");
            Console.WriteLine("{\"ok\":true,\"pid\":" + pid + ",\"desktop\":" + Q(DesktopPath) + "}");
            return 0;
        }
        if (cmd == "status")
        {
            bool exists = DesktopExists();
            int wins = 0;
            if (exists)
            {
                IntPtr sh = OpenDesktop(DESKTOP_NAME, 0, false, GENERIC_ALL);
                if (sh != IntPtr.Zero)
                {
                    EnumDesktopWindows(sh, delegate(IntPtr w, IntPtr l) { wins++; return true; }, IntPtr.Zero);
                    CloseDesktop(sh);
                }
            }
            Console.WriteLine("{\"ok\":true,\"desktopExists\":" + (exists ? "true" : "false") + ",\"windows\":" + wins + "}");
            return 0;
        }
        if (cmd == "destroy")
        {
            StopAllPreviews();
            string dres = CleanupDesktop();
            CleanupSessionFiles(true);
            Console.WriteLine("{\"ok\":true," + dres.TrimStart('{').TrimEnd('}') + "}");
            return 0;
        }
        if (cmd == "finish")
        {
            string status = args.Length > 1 ? args[1].ToLowerInvariant() : "ok";
            int port = args.Length > 2 ? int.Parse(args[2]) : 47824;
            StopAllPreviews();
            string stopRes = SendAction(port, "{\"action\":\"stop\"}", 1500);
            System.Threading.Thread.Sleep(700);
            string destroyRes = CleanupDesktop();
            bool incomplete = (status == "incomplete" || status == "fail" || status == "failed" || status == "pending" || status == "notdone");
            bool previewOpened = false;
            if (incomplete)
            {
                // Keep the last screenshot + state for the snapshot preview; the preview
                // window deletes those files itself once the user closes it.
                CleanupLiveFiles();
                CleanupProfile();
                DeleteIfExists(PidFile);
                previewOpened = StartStaticPreview();
                if (!previewOpened) CleanupSessionFiles(true);
            }
            else
            {
                // Task completed: remove every remaining trace (shots, state, temp Edge profile).
                CleanupSessionFiles(true);
            }
            Console.WriteLine("{\"ok\":true,\"status\":" + Q(status) + ",\"incomplete\":" + (incomplete ? "true" : "false")
                + ",\"previewOpened\":" + (previewOpened ? "true" : "false")
                + ",\"bridgeStopped\":" + (stopRes != null ? "true" : "false")
                + ",\"cleanup\":" + destroyRes + "}");
            return 0;
        }
        Console.WriteLine("{\"ok\":false,\"error\":\"unknown command\"}");
        return 0;
    }
}