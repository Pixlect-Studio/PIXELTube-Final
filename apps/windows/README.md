# PIXELTube for Windows

**Requires:** Windows 10 or 11 (64-bit). No administrator rights, no separate Python install.

## Install

1. Download `PIXELTube-Windows.zip` and extract it (right-click → **Extract All**).
2. Open the folder and double-click **PIXELTube.bat**.
3. The first launch downloads a private Python runtime (~11 MB) to
   `%LOCALAPPDATA%\PIXELTube\runtime` and opens PIXELTube in an app window.
   Later launches skip that step and work without a connection.

Keep `PIXELTube.bat`, `pixeltube_app.py`, and the `www` folder together — the
launcher needs all three.

## First-run notes

- The runtime download uses PowerShell's `Invoke-WebRequest`. If your network
  blocks python.org, install Python 3 from the Microsoft Store or python.org and run
  `python pixeltube_app.py` instead.
- SmartScreen may ask about running `PIXELTube.bat`. The file is plain text; you can
  open it in Notepad to read every command first.
- If Chrome or Edge is installed, PIXELTube opens in a borderless app window.
  Otherwise it opens in your default browser.

## Uninstall

Delete the extracted folder, then remove the runtime if you want the space back:

```powershell
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\PIXELTube"
```

Your PIXELTube account, watch history, and Arcade best score live in the app's
browser profile (and the cloud for signed-in accounts), not in this folder.
