# PIXELTube for Windows

**Requires:** Windows 10 or 11 (64-bit). No administrator rights, no separate
Python install, and no Java.

## Install (recommended)

1. Run **PIXELTube-Setup.exe**. If SmartScreen appears, choose **More info →
   Run anyway** — the build is not code-signed.
2. Setup copies the app to `%LOCALAPPDATA%\PIXELTube`, adds Desktop and Start
   menu shortcuts, and registers PIXELTube in **Settings → Apps**.
3. Launch it from the shortcut. PIXELTube opens
   <https://www.pixeltube.pixlect-studios.com> in a chrome-less Chrome/Edge
   window, so it always runs the current site.

## Portable ZIP

1. Download `PIXELTube-Windows.zip` and extract it (right-click → **Extract All**).
2. Double-click **PIXELTube.bat**.
3. The first launch downloads a private Python runtime (~11 MB) to
   `%LOCALAPPDATA%\PIXELTube\runtime`, then opens the live site.

Keep `PIXELTube.bat`, `pixeltube_app.py`, and the `www` folder together. The
launcher accepts `--root www` if you want to serve the bundled snapshot offline.

## Uninstall

Use **Settings → Apps → PIXELTube → Uninstall**, or run
`%LOCALAPPDATA%\PIXELTube\Uninstall.exe --uninstall`. The portable ZIP can
simply be deleted; remove the shared runtime with:

```powershell
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\PIXELTube"
```

Your account, watch history, and Arcade best score live in the browser profile
(and the cloud for signed-in accounts), not in the install folder.
