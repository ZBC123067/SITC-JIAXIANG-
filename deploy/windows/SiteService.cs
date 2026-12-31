using System;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Text;
using System.Threading;

// Windows owns startup and recovery. A dedicated, non-administrator virtual
// service identity runs the site. The child receives a private shutdown pipe.
sealed class SiteService : ServiceBase {
    private readonly string home = AppDomain.CurrentDomain.BaseDirectory;
    private readonly ManualResetEvent ready = new ManualResetEvent(false);
    private readonly object logLock = new object();
    private volatile bool shuttingDown;
    private volatile bool started;
    private Process child;
    private string stateDir;

    private SiteService() {
        ServiceName = "SITCJiaxiang";
        CanShutdown = true;
        CanStop = true;
        AutoLog = false;
    }

    private void Log(string text) {
        try {
            lock (logLock) {
                var file = Path.Combine(stateDir, "service.log");
                if (File.Exists(file) && new FileInfo(file).Length > 512 * 1024) {
                    File.Copy(file, file + ".1", true);
                    File.WriteAllText(file, "");
                }
                File.AppendAllText(file, DateTime.Now.ToString("s") + " " + text + Environment.NewLine);
            }
        } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    private void StartSite(bool test) {
        string site = File.ReadAllText(Path.Combine(home, "site.path"), Encoding.UTF8).Trim();
        stateDir = test ? Path.Combine(home, "check") :
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "SITC-JIAXIANG", "run");
        string tmp = Path.Combine(stateDir, "tmp");
        Directory.CreateDirectory(tmp);
        var info = new ProcessStartInfo {
            FileName = Path.Combine(home, "node.exe"),
            Arguments = "\"" + Path.Combine(home, "deploy", "windows", "site-host.mjs") + "\" --preview" +
                (test ? " --test" : ""),
            WorkingDirectory = site,
            CreateNoWindow = true, UseShellExecute = false,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        info.EnvironmentVariables["TEMP"] = tmp;
        info.EnvironmentVariables["TMP"] = tmp;
        child = new Process { StartInfo = info, EnableRaisingEvents = true };
        child.OutputDataReceived += (sender, ev) => {
            if (ev.Data == "SITC_READY") { started = true; ready.Set(); }
        };
        child.ErrorDataReceived += (sender, ev) => {
            // Exclude business data, user input and stack traces from the service log.
            if (ev.Data != null && ev.Data.StartsWith("SITC_START_ERROR ")) Log(ev.Data);
        };
        child.Exited += (sender, ev) => {
            ready.Set();
            if (!shuttingDown && started) {
                Log("Unexpected site exit. Windows recovery requested.");
                Environment.Exit(1);
            }
        };
        Log("Starting site");
        child.Start();
        child.BeginOutputReadLine();
        child.BeginErrorReadLine();
        if (!ready.WaitOne(TimeSpan.FromSeconds(70)) || !started || child.HasExited) {
            Log("Site startup failed");
            StopSite();
            throw new InvalidOperationException("SITC site failed its startup checks");
        }
        Log("Ready PID " + child.Id);
    }

    private void StopSite() {
        shuttingDown = true;
        if (child == null || child.HasExited) return;
        try { child.StandardInput.Close(); } catch (IOException) { }
        if (!child.WaitForExit(30000)) {
            Log("Site did not exit within 30 seconds");
            child.Kill();
            child.WaitForExit(5000);
        }
        Log("Stopped");
    }

    protected override void OnStart(string[] args) {
        RequestAdditionalTime(85000);
        StartSite(false);
    }
    protected override void OnStop() { RequestAdditionalTime(40000); StopSite(); }
    protected override void OnShutdown() { StopSite(); }

    public static void Main(string[] args) {
        var service = new SiteService();
        if (args.Length == 1 && args[0] == "--test") {
            try {
                service.StartSite(true);
                Console.WriteLine("SITC_READY");
                Console.ReadLine();
            } catch (Exception ex) {
                Console.Error.WriteLine(ex.Message);
                Environment.ExitCode = 1;
            } finally { service.StopSite(); }
        } else ServiceBase.Run(service);
    }
}
