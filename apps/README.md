# PIXELTube apps

Installable and downloadable builds of PIXELTube. The website is the source of
truth: the Windows installer, Android APK, and desktop launchers all open
<https://www.pixeltube.pixlect-studios.com> in an app-style window or WebView,
so every build runs the current deployment. No backend code, API keys, tests,
or `data.env` are packaged.

## Packages

| Platform | Download | Runtime | Notes |
| --- | --- | --- | --- |
| ChromeOS / Chrome / Edge | Install from the browser (PWA) | Browser | Installs from the "Download app" dialog. Offline-capable after first load. |
| Windows 10/11 | `PIXELTube-Setup.exe` | Native installer + launcher | Per-user install, no admin rights. Adds Start menu / desktop shortcuts and an entry in Apps & features. |
| Windows portable | `PIXELTube-Windows.zip` | Embedded Python 3.12 | One-time ~11 MB runtime download; extract and run `PIXELTube.bat`. |
| Android 7+ | `PIXELTube.apk` | Android WebView | Sideload the APK; it wraps the live site and supports uploads via the system file picker. |
| macOS 11+ | `PIXELTube-macOS.zip` | System `python3` | Double-click launcher plus `make-app.sh` for a real `.app` bundle. |
| Linux | `PIXELTube-Linux.zip` | System `python3` | `install.sh` adds a menu entry, icon, and `~/.local/bin/pixeltube`. |
| iPhone / iPad / Fire TV / smart TV | PWA | Browser | "Add to Home screen" / install from the browser menu. |

The `.zip`, `.exe`, and `.apk` files in `dist/` are generated. The Download app
dialog links straight to them on the production domain.

## Layout

```
apps/
  build.py                  builds dist/*.zip, dist/index.json and indexes binaries
  core/pixeltube_app.py     shared stdlib-only launcher (--live or --root www)
  windows/
    PIXELTube.bat           portable launcher (embedded Python runtime)
    exe_main.py             PyInstaller entry point for PIXELTube.exe
    installer/Setup.cs      per-user installer (shortcuts + uninstall entry)
    installer/build-installer.ps1
  android/
    MainActivity.java       full-screen WebView around the live site
    build-apk.ps1           aapt2 + javac + d8 + apksigner build (no Gradle)
  macos/
    PIXELTube.command       double-click launcher
    make-app.sh             builds PIXELTube.app
  linux/
    PIXELTube.sh            launcher
    install.sh              installs to ~/.local/share/pixeltube
    pixeltube.desktop       menu entry template
  chromeos/README.md        PWA install + offline notes
  more/README.md            iPhone, Fire TV, smart TVs
  dist/                     built packages (served by the website)
```

## Build

From the repository root:

```bash
python apps/build.py
```

That copies the static frontend into the portable packages, zips them, and
rewrites `dist/index.json` with sizes and SHA-256 hashes. It also indexes
`PIXELTube-Setup.exe` and `PIXELTube.apk` when those files are present. Commit
`apps/dist/` — the download dialog reads it directly.

Windows installer (needs Python + PyInstaller; the C# compiler ships with Windows):

```powershell
python -m PyInstaller --noconfirm --clean --onefile --noconsole --name PIXELTube `
  --icon apps/windows/pixeltube.ico --paths apps/core `
  --distpath apps/windows/build/dist --workpath apps/windows/build/work `
  --specpath apps/windows/build apps/windows/exe_main.py
powershell -File apps/windows/installer/build-installer.ps1
```

Android APK (JDK 17 + Android SDK platform 34 / build-tools 34.0.0):

```powershell
powershell -File apps/android/build-apk.ps1
```

To stage the web snapshot without zipping:

```bash
python apps/build.py --stage ./tmp-www
python apps/core/pixeltube_app.py --root ./tmp-www
```

## How the launcher works

`pixeltube_app.py` is standard library only. With `--live` it opens
<https://www.pixeltube.pixlect-studios.com> in Chrome, Edge, Brave, or Chromium
using `--app=`, falling back to the default browser. With `--root DIR` it serves
that folder on `127.0.0.1` instead (loopback only).

## Notes

- These builds are unsigned. Windows SmartScreen may ask you to choose **More info → Run anyway**; Android asks you to allow installing from your browser or file manager.
- PIXEL AI, uploads, and the cloud library need a connection. The offline Arcade and downloaded videos do not.
- The APK is signed with the development key in `apps/android/signing/pixeltube.keystore` (password `pixeltube`). Keep that key to ship updates that install over the old app.
- Source and issues: the PIXELTube repository.
