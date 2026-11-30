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
        if (HasFlag(args, "--uninstall"))
        {
            return Uninstall(silent);
        }
        if (silent)
        {
            try
            {
                Install(true, null);
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(ex.Message);
                return 1;
            }
        }

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new SetupForm(noLaunch));
        return 0;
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
        KillRunningApp();
        Directory.CreateDirectory(DestDir);

        Report(progress, 8, "Copying PIXELTube...");
        using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream(PayloadName))
        {
            if (payload == null) throw new InvalidOperationException("Installer payload is missing.");
            using (FileStream output = new FileStream(DestExe, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                payload.CopyTo(output);
            }
        }

        Report(progress, 48, "Creating shortcuts...");
        string uninstaller = Path.Combine(DestDir, "Uninstall.exe");
        if (!string.Equals(Application.ExecutablePath, uninstaller, StringComparison.OrdinalIgnoreCase))
        {
            File.Copy(Application.ExecutablePath, uninstaller, true);
        }
        CreateShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppName + ".lnk"));
        CreateShortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppName + ".lnk"));

        Report(progress, 78, "Registering with Windows...");
        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\PIXELTube"))
        {
            if (key != null)
            {
                key.SetValue("DisplayName", AppName);
                key.SetValue("DisplayVersion", AppVersion);
                key.SetValue("Publisher", "PIXLECT Studios");
                key.SetValue("DisplayIcon", DestExe + ",0");
                key.SetValue("InstallLocation", DestDir);
                key.SetValue("UninstallString", "\"" + uninstaller + "\" --uninstall");
                key.SetValue("QuietUninstallString", "\"" + uninstaller + "\" --uninstall --silent");
                key.SetValue("URLInfoAbout", HomeUrl);
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }

        Report(progress, 100, "Installed");
        if (!noLaunch)
        {
            try
            {
                Process.Start(new ProcessStartInfo(DestExe)
                {
                    WorkingDirectory = DestDir,
                    UseShellExecute = true
                });
            }
            catch (Exception)
            {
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
        Process[] running = Process.GetProcessesByName(AppName);
        foreach (Process process in running)
        {
            try
            {
                process.Kill();
                process.WaitForExit(2000);
            }
            catch (Exception)
            {
            }
        }
        if (running.Length > 0) Thread.Sleep(400);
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

    private static void Report(Action<int, string> progress, int percent, string message)
    {
        if (progress != null) progress(percent, message);
    }

    private static void CreateShortcut(string linkPath)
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
            shortcutType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { DestExe });
            shortcutType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { DestDir });
            shortcutType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { DestExe + ",0" });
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
            _status.Text = "Setup failed: " + ex.Message;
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
