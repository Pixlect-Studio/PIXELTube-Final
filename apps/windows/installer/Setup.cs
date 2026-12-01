using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

/// <summary>
/// PIXELTube per-user installer. Embeds PIXELTube.exe, creates shortcuts,
/// registers an uninstaller in Add/Remove Programs, and can remove itself.
/// </summary>
internal static class Program
{
    private const string AppName = "PIXELTube";
    private const string AppVersion = "1.2.0";
    private const string HomeUrl = "https://www.pixeltube.pixlect-studios.com";
    private const string PayloadName = "PIXELTube.payload";

    internal static string DestDir
    {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), AppName); }
    }

    internal static string DestExe
    {
        get { return Path.Combine(DestDir, "PIXELTube.exe"); }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        bool silent = HasFlag(args, "--silent") || HasFlag(args, "/S");
        bool noLaunch = HasFlag(args, "--no-launch");
        Log("Setup started (silent=" + silent + ", noLaunch=" + noLaunch + ").");
        AppDomain.CurrentDomain.UnhandledException += delegate(object sender, UnhandledExceptionEventArgs e)
        {
            Log("Unhandled exception.", e.ExceptionObject as Exception);
        };
        if (HasFlag(args, "--uninstall"))
        {
            try
            {
                return Uninstall(silent);
            }
            catch (Exception ex)
            {
                Log("Uninstall failed.", ex);
                return 1;
            }
        }
        if (silent)
        {
            try
            {
                Install(true, null);
                Log("Silent install finished.");
                return 0;
            }
            catch (Exception ex)
            {
                Log("Silent install failed.", ex);
                return 1;
            }
        }

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += delegate(object sender, ThreadExceptionEventArgs e)
        {
            Log("UI thread exception.", e.Exception);
            MessageBox.Show("PIXELTube Setup hit an error.\n\n" + e.Exception.Message +
                "\n\nDetails were written to:\n" + LogPath,
                "PIXELTube Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
        };
        try
        {
            Application.Run(new SetupForm(noLaunch));
            return 0;
        }
        catch (Exception ex)
        {
            Log("Setup window crashed.", ex);
            MessageBox.Show("PIXELTube Setup hit an error.\n\n" + ex.Message +
                "\n\nDetails were written to:\n" + LogPath,
                "PIXELTube Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    internal static string LogPath
    {
        get
        {
            try
            {
                Directory.CreateDirectory(DestDir);
                return Path.Combine(DestDir, "setup.log");
            }
            catch (Exception)
            {
                return Path.Combine(Path.GetTempPath(), "PIXELTube-setup.log");
            }
        }
    }

    internal static void Log(string message, Exception error = null)
    {
        try
        {
            string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + message;
            if (error != null) line += "\r\n" + error;
            File.AppendAllText(LogPath, line + Environment.NewLine);
        }
        catch (Exception)
        {
            // Logging must never be the reason setup fails.
        }
    }

    private static void Retry(Action action, int attempts, int delayMs)
    {
        Exception last = null;
        for (int i = 0; i < attempts; i++)
        {
            try
            {
                action();
                return;
            }
            catch (Exception ex)
            {
                last = ex;
                Log("Retry " + (i + 1) + "/" + attempts + " failed: " + ex.Message);
                if (i + 1 < attempts) Thread.Sleep(delayMs);
            }
        }
        if (last != null) throw last;
    }

    /// <summary>
    /// Move a fully-written file into place. A running PIXELTube.exe cannot be
    /// deleted on Windows, but it can be renamed; the old image is moved aside
    /// so the new version can take its path without failing setup.
    /// </summary>
    private static void ReplaceFile(string staged, string target)
    {
        string backup = null;
        if (File.Exists(target))
        {
            backup = target + ".old-" + DateTime.Now.Ticks;
            try
            {
                File.Move(target, backup);
                Log("Moved old " + Path.GetFileName(target) + " aside.");
            }
            catch (Exception ex)
            {
                Log("Could not move old " + Path.GetFileName(target) + " aside; retrying delete.", ex);
                Retry(delegate { File.Delete(target); }, 10, 500);
            }
        }

        try
        {
            Retry(delegate { File.Move(staged, target); }, 10, 400);
        }
        catch (Exception)
        {
            // Put the previous version back rather than leaving no app installed.
            if (backup != null && !File.Exists(target) && File.Exists(backup))
            {
                try { File.Move(backup, target); } catch (Exception) { }
            }
            throw;
        }

        if (backup != null) TryDelete(backup);
    }

    private static bool HasFlag(string[] args, string flag)
    {
        foreach (string arg in args)
        {
            if (string.Equals(arg, flag, StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }

    internal static void Install(bool noLaunch, Action<int, string> progress)
    {
        Log("Install: stopping running app.");
        KillRunningApp();
        Log("Install: ensuring install folder.");
        Directory.CreateDirectory(DestDir);
        CleanupStaleFiles();

        Report(progress, 8, "Copying PIXELTube...");
        Log("Install: extracting payload.");
        string stagedExe = DestExe + ".new";
        string installedExe = DestExe;
        try
        {
            using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream(PayloadName))
            {
                if (payload == null) throw new InvalidOperationException("Installer payload is missing.");
                using (FileStream output = new FileStream(stagedExe, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    payload.CopyTo(output);
                    output.Flush(true);
                }
            }
            FileInfo staged = new FileInfo(stagedExe);
            if (!staged.Exists || staged.Length < 1024 * 1024)
            {
                throw new IOException("The installer payload did not extract correctly.");
            }

            // Replace the old executable only after the new one is fully on disk.
            // If an antivirus scanner still has PIXELTube.exe locked, install a
            // uniquely named copy and point the shortcuts at it instead of failing.
            try
            {
                ReplaceFile(stagedExe, DestExe);
                Log("Install: payload copied (" + new FileInfo(DestExe).Length + " bytes).");
            }
            catch (Exception ex)
            {
                installedExe = Path.Combine(DestDir, "PIXELTube-" + DateTime.Now.ToString("yyyyMMdd-HHmmss-fff") + ".exe");
                Log("Install: PIXELTube.exe is locked; using " + Path.GetFileName(installedExe) + ".", ex);
                Retry(delegate { File.Move(stagedExe, installedExe); }, 10, 400);
                Log("Install: fallback payload copied (" + new FileInfo(installedExe).Length + " bytes).");
            }
            CleanupOldVersions(installedExe);
        }
        catch (Exception ex)
        {
            TryDelete(stagedExe);
            Log("Install: payload extraction failed.", ex);
            throw;
        }

        Report(progress, 48, "Creating shortcuts...");
        string uninstaller = Path.Combine(DestDir, "Uninstall.exe");
        if (!string.Equals(Application.ExecutablePath, uninstaller, StringComparison.OrdinalIgnoreCase))
        {
            string stagedUninstaller = uninstaller + ".new";
            try
            {
                File.Copy(Application.ExecutablePath, stagedUninstaller, true);
                ReplaceFile(stagedUninstaller, uninstaller);
                Log("Install: uninstaller copied.");
            }
            catch (Exception ex)
            {
                TryDelete(stagedUninstaller);
                Log("Install: uninstaller copy failed (continuing).", ex);
            }
        }
        CreateShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppName + ".lnk"), installedExe);
        CreateShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppName + ".lnk"), installedExe);

        Report(progress, 78, "Registering with Windows...");
        Log("Install: writing uninstall registry entry.");
        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\PIXELTube"))
        {
            if (key != null)
            {
                key.SetValue("DisplayName", AppName);
                key.SetValue("DisplayVersion", AppVersion);
                key.SetValue("Publisher", "PIXLECT Studios");
                key.SetValue("DisplayIcon", installedExe + ",0");
                key.SetValue("InstallLocation", DestDir);
                key.SetValue("UninstallString", "\"" + uninstaller + "\" --uninstall");
                key.SetValue("QuietUninstallString", "\"" + uninstaller + "\" --uninstall --silent");
                key.SetValue("URLInfoAbout", HomeUrl);
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }

        Report(progress, 100, "Installed");
        Log("Install: complete.");
        if (!noLaunch)
        {
            try
            {
                Log("Install: launching app.");
                Process.Start(new ProcessStartInfo(installedExe)
                {
                    WorkingDirectory = DestDir,
                    UseShellExecute = true
                });
            }
            catch (Exception ex)
            {
                Log("Install: app launch failed (install still succeeded).", ex);
            }
        }
    }

    private static int Uninstall(bool silent)
    {
        KillRunningApp();
        TryDelete(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppName + ".lnk"));
        TryDelete(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppName + ".lnk"));
        try
        {
            Registry.CurrentUser.DeleteSubKeyTree(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\PIXELTube", false);
        }
        catch (Exception)
        {
        }

        try
        {
            string script = "ping 127.0.0.1 -n 3 >nul & rmdir /s /q \"" + DestDir + "\"";
            Process.Start(new ProcessStartInfo("cmd.exe", "/c " + script)
            {
                CreateNoWindow = true,
                UseShellExecute = false,
                WindowStyle = ProcessWindowStyle.Hidden
            });
        }
        catch (Exception)
        {
        }

        if (!silent)
        {
            MessageBox.Show("PIXELTube has been removed.", "PIXELTube", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        return 0;
    }

    private static void KillRunningApp()
    {
        int current = Process.GetCurrentProcess().Id;
        foreach (Process process in Process.GetProcesses())
        {
            try
            {
                if (process.Id == current) continue;
                if (!process.ProcessName.StartsWith(AppName, StringComparison.OrdinalIgnoreCase)) continue;
                process.Kill();
                process.WaitForExit(3000);
            }
            catch (Exception ex)
            {
                Log("Could not stop PIXELTube process " + process.Id + ".", ex);
            }
        }
        // Windows can hold the image lock for a moment after the process exits.
        for (int i = 0; i < 12; i++)
        {
            bool found = false;
            foreach (Process process in Process.GetProcesses())
            {
                try
                {
                    if (process.Id != current && process.ProcessName.StartsWith(AppName, StringComparison.OrdinalIgnoreCase))
                    {
                        found = true;
                        break;
                    }
                }
                catch (Exception) { }
            }
            if (!found) break;
            Thread.Sleep(250);
        }
        Thread.Sleep(200);
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch (Exception)
        {
        }
    }

    private static void CleanupStaleFiles()
    {
        try
        {
            foreach (string file in Directory.GetFiles(DestDir, "*.old-*")) TryDelete(file);
            foreach (string file in Directory.GetFiles(DestDir, "*.new")) TryDelete(file);
        }
        catch (Exception ex)
        {
            Log("Could not clean old install files.", ex);
        }
    }

    private static void CleanupOldVersions(string activeExe)
    {
        try
        {
            foreach (string file in Directory.GetFiles(DestDir, "PIXELTube-*.exe"))
            {
                if (!string.Equals(file, activeExe, StringComparison.OrdinalIgnoreCase)) TryDelete(file);
            }
        }
        catch (Exception ex)
        {
            Log("Could not clean old versions.", ex);
        }
    }

    private static void Report(Action<int, string> progress, int percent, string message)
    {
        if (progress != null) progress(percent, message);
    }

    private static void CreateShortcut(string linkPath, string targetExe)
    {
        object shell = null;
        object shortcut = null;
        try
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            shell = Activator.CreateInstance(shellType);
            shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { linkPath });
            Type shortcutType = shortcut.GetType();
            shortcutType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetExe });
            shortcutType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { DestDir });
            shortcutType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { targetExe + ",0" });
            shortcutType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "PIXELTube - the live site in its own window" });
            shortcutType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
        }
        catch (Exception)
        {
        }
        finally
        {
            if (shortcut != null) Marshal.ReleaseComObject(shortcut);
            if (shell != null) Marshal.ReleaseComObject(shell);
        }
    }
}

internal sealed class SetupForm : Form
{
    private readonly ProgressBar _bar;
    private readonly Label _status;
    private readonly Button _install;
    private readonly Button _close;
    private readonly CheckBox _launch;
    private readonly bool _noLaunch;

    internal SetupForm(bool noLaunch)
    {
        _noLaunch = noLaunch;
        Text = "PIXELTube Setup";
        ClientSize = new Size(486, 306);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(11, 13, 18);
        ForeColor = Color.FromArgb(232, 234, 240);
        Font = new Font("Segoe UI", 9.5f);
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }

        Label title = new Label();
        title.Text = "PIXELTube";
        title.Font = new Font("Segoe UI Semibold", 21f);
        title.ForeColor = Color.White;
        title.AutoSize = true;
        title.Location = new Point(24, 18);
        Controls.Add(title);

        Label subtitle = new Label();
        subtitle.Text = "Install for this user - no admin rights needed.";
        subtitle.ForeColor = Color.FromArgb(154, 163, 178);
        subtitle.AutoSize = true;
        subtitle.Location = new Point(27, 62);
        Controls.Add(subtitle);

        Label version = new Label();
        version.Text = "Version " + "1.2.0" + "  |  www.pixeltube.pixlect-studios.com";
        version.ForeColor = Color.FromArgb(120, 128, 145);
        version.AutoSize = true;
        version.Location = new Point(27, 84);
        Controls.Add(version);

        _bar = new ProgressBar();
        _bar.Location = new Point(27, 130);
        _bar.Size = new Size(430, 8);
        _bar.Style = ProgressBarStyle.Continuous;
        _bar.Value = 0;
        Controls.Add(_bar);

        _status = new Label();
        _status.Text = "Ready to install.";
        _status.ForeColor = Color.FromArgb(154, 163, 178);
        _status.AutoSize = false;
        _status.Location = new Point(27, 146);
        _status.Size = new Size(430, 24);
        Controls.Add(_status);

        _launch = new CheckBox();
        _launch.Text = "Launch PIXELTube when setup finishes";
        _launch.ForeColor = Color.FromArgb(200, 206, 218);
        _launch.AutoSize = true;
        _launch.Location = new Point(27, 184);
        _launch.Checked = !noLaunch;
        Controls.Add(_launch);

        _install = new Button();
        _install.Text = "Install";
        _install.Location = new Point(27, 224);
        _install.Size = new Size(150, 38);
        _install.FlatStyle = FlatStyle.Flat;
        _install.FlatAppearance.BorderSize = 0;
        _install.BackColor = Color.FromArgb(124, 92, 255);
        _install.ForeColor = Color.White;
        _install.Font = new Font("Segoe UI Semibold", 10f);
        _install.Click += InstallClicked;
        Controls.Add(_install);

        _close = new Button();
        _close.Text = "Close";
        _close.Location = new Point(357, 224);
        _close.Size = new Size(100, 38);
        _close.FlatStyle = FlatStyle.Flat;
        _close.FlatAppearance.BorderColor = Color.FromArgb(61, 66, 80);
        _close.BackColor = Color.FromArgb(22, 25, 34);
        _close.ForeColor = Color.FromArgb(220, 224, 233);
        _close.Click += delegate { Close(); };
        Controls.Add(_close);

        Label note = new Label();
        note.Text = "Unsigned build: Windows SmartScreen may ask you to choose More info > Run anyway.";
        note.ForeColor = Color.FromArgb(110, 118, 134);
        note.AutoSize = false;
        note.Location = new Point(27, 274);
        note.Size = new Size(430, 24);
        Controls.Add(note);

        AcceptButton = _install;
    }

    private void InstallClicked(object sender, EventArgs e)
    {
        _install.Enabled = false;
        _close.Enabled = false;
        _launch.Enabled = false;
        try
        {
            bool launch = _launch.Checked && !_noLaunch;
            Program.Install(launch, UpdateProgress);
            _status.Text = "Installed. You can close this window.";
            _install.Text = "Installed";
            _close.Text = "Close";
            _close.Enabled = true;
            if (launch) Close();
        }
        catch (Exception ex)
        {
            Program.Log("Interactive install failed.", ex);
            _status.Text = "Setup failed: " + ex.Message + " (see setup.log)";
            _install.Enabled = true;
            _close.Enabled = true;
            _launch.Enabled = true;
        }
    }

    private void UpdateProgress(int percent, string message)
    {
        _bar.Value = Math.Max(0, Math.Min(100, percent));
        _status.Text = message;
        Application.DoEvents();
    }
}
