// Ultra-light CLI for the win-do bridge. ~25-40ms startup vs ~130ms for Python.
// Usage: wscall.exe '{"action":"windows"}' | wscall.exe --stop
using System;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

class WSCall
{
    const string Host = "127.0.0.1";
    static int Port = 47823;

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
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr hObject);

    static int Main(string[] args)
    {
        try { Console.OutputEncoding = new UTF8Encoding(false); } catch { }
        string envPort = Environment.GetEnvironmentVariable("WIN_DO_PORT");
        int envPortNum;
        if (!string.IsNullOrEmpty(envPort) && int.TryParse(envPort, out envPortNum) && envPortNum > 0) Port = envPortNum;
        if (args.Length >= 3 && args[0] == "--port")
        {
            int p;
            if (int.TryParse(args[1], out p) && p > 0) Port = p;
            string[] rest = new string[args.Length - 2];
            Array.Copy(args, 2, rest, 0, rest.Length);
            args = rest;
        }
        if (args.Length == 0) { Console.WriteLine("{\"ok\":false,\"error\":\"usage: wscall.exe [--port N] <json> | --stop\"}"); return 0; }
        string payload;
        bool stopping = args[0] == "--stop" || args[0] == "-s";
        if (stopping) payload = "{\"action\":\"stop\"}";
        else if (args[0] == "--help" || args[0] == "-h")
        {
            Console.WriteLine("wscall.exe '<json>'   send one action to the win-do bridge\nwscall.exe --stop     stop bridge/helper/animator/preview\nwscall.exe --warm     pre-start the bridge without sending an action");
            return 0;
        }
        else payload = args[0];

        string serverJs = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "server.mjs"));
        if (args[0] == "--warm" || args[0] == "-w")
        {
            // Pre-warm only: start the bridge if needed and confirm it answers a ping.
            // Safe to run in parallel with reading SKILL.md; costs nothing when already warm.
            TcpClient w = Connect();
            bool already = w != null;
            if (w == null && Port == 47823)
            {
                StartDaemon(serverJs);
                DateTime wdl = DateTime.UtcNow.AddSeconds(10);
                while (w == null && DateTime.UtcNow < wdl) { Thread.Sleep(80); w = Connect(); }
            }
            if (w == null)
            {
                Console.WriteLine("{\"ok\":false,\"warm\":false,\"error\":\"win-do bridge not reachable on 127.0.0.1:" + Port + "\"}");
                return 0;
            }
            bool pong = false;
            try
            {
                using (w)
                using (NetworkStream ns = w.GetStream())
                {
                    byte[] ping = Encoding.UTF8.GetBytes("{\"_ping\":true}\n");
                    ns.Write(ping, 0, ping.Length);
                    ns.ReadTimeout = 3000;
                    w.ReceiveTimeout = 3000;
                    byte[] buf = new byte[256];
                    string got = "";
                    while (got.IndexOf('\n') < 0)
                    {
                        int n = ns.Read(buf, 0, buf.Length);
                        if (n <= 0) break;
                        got += Encoding.UTF8.GetString(buf, 0, n);
                    }
                    pong = got.IndexOf("pong", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch { }
            Console.WriteLine(pong
                ? "{\"ok\":true,\"warm\":true,\"already\":" + (already ? "true" : "false") + "}"
                : "{\"ok\":false,\"warm\":false,\"error\":\"bridge reachable but ping failed\"}");
            return 0;
        }

        TcpClient client = Connect();
        if (client == null && !stopping && Port == 47823)
        {
            StartDaemon(serverJs);
            DateTime deadline = DateTime.UtcNow.AddSeconds(10);
            while (client == null && DateTime.UtcNow < deadline)
            {
                Thread.Sleep(100);
                client = Connect();
            }
        }
        if (client == null)
        {
            Console.WriteLine(stopping ? "{\"ok\":true,\"stopped\":true,\"already\":true}" : "{\"ok\":false,\"error\":\"win-do bridge not reachable on 127.0.0.1:" + Port + "\"}");
            return 0;
        }
        try
        {
            using (client)
            using (NetworkStream ns = client.GetStream())
            {
                byte[] outBytes = Encoding.UTF8.GetBytes(payload.Trim() + "\n");
                ns.Write(outBytes, 0, outBytes.Length);
                ns.ReadTimeout = 180000;
                client.ReceiveTimeout = 180000;
                using (MemoryStream ms = new MemoryStream())
                {
                    byte[] buf = new byte[8192];
                    int nl = -1;
                    while (true)
                    {
                        int n = ns.Read(buf, 0, buf.Length);
                        if (n <= 0) break;
                        ms.Write(buf, 0, n);
                        byte[] arr = ms.ToArray();
                        for (int i = 0; i < arr.Length; i++) if (arr[i] == (byte)'\n') { nl = i; break; }
                        if (nl >= 0) break;
                    }
                    byte[] rawOut = ms.ToArray();
                    string txt = nl >= 0 ? Encoding.UTF8.GetString(rawOut, 0, nl) : Encoding.UTF8.GetString(rawOut);
                    if (txt.Length == 0) Console.WriteLine("{\"ok\":false,\"error\":\"empty response from bridge\"}");
                    else Console.WriteLine(txt.Trim());
                }
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine("{\"ok\":false,\"error\":\"" + ex.Message.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"}");
        }
        return 0;
    }

    static TcpClient Connect()
    {
        try
        {
            TcpClient c = new TcpClient();
            IAsyncResult ar = c.BeginConnect(Host, Port, null, null);
            if (!ar.AsyncWaitHandle.WaitOne(250)) { c.Close(); return null; }
            c.EndConnect(ar);
            c.NoDelay = true;
            return c;
        }
        catch { return null; }
    }

    static void StartDaemon(string serverJs)
    {
        if (!File.Exists(serverJs)) return;
        string node = FindNode();
        if (node == null) return;
        try
        {
            // Detached daemon with NO inherited stdio: otherwise the bridge keeps the caller's
            // stdout pipe open and any captured invocation (e.g. $r = & wscall.exe ...) hangs
            // until the bridge stops.
            STARTUPINFO si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            PROCESS_INFORMATION pi;
            StringBuilder cmd = new StringBuilder("\"" + node + "\" \"" + serverJs + "\" --daemon");
            const uint CREATE_NO_WINDOW = 0x08000000;
            if (CreateProcess(null, cmd, IntPtr.Zero, IntPtr.Zero, false, CREATE_NO_WINDOW, IntPtr.Zero, Path.GetDirectoryName(serverJs), ref si, out pi))
            {
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
            }
        }
        catch { }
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
}