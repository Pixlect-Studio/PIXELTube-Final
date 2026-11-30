# PIXELTube apps

Installable and downloadable builds of PIXELTube. The website is the source of truth: every desktop package serves a snapshot of the same static frontend from its `www/` folder on `127.0.0.1` (loopback only) and opens it in a chrome-less browser window. No backend code, API keys, tests, or `data.env` are packaged.

## Packages

| Platform | Download | Runtime | Notes |
| --- | --- | --- | --- |
| ChromeOS / Chrome / Edge | Install from the browser (PWA) | Browser | Installs from the "Download app" dialog. Offline-capable after first load. |
| Windows 10/11 | `PIXELTube-Windows.zip` | Embedded Python 3.12 | One-time ~11 MB runtime download, no admin rights, no Python install. |
| macOS 11+ | `PIXELTube-macOS.zip` | System `python3` | Double-click launcher plus `make-app.sh` for a real `.app` bundle. |
| Linux | `PIXELTube-Linux.zip` | System `python3` | `install.sh` adds a menu entry, icon, and `~/.local/bin/pixeltube`. |
| Android / iOS / Fire TV / smart TV | PWA | Browser | "Add to Home screen" / install from the browser menu. |

The `.zip` files in `dist/` are generated; the Download app dialog links straight to them.

## Layout

```
apps/
  build.py                  builds dist/*.zip and dist/index.json
  core/pixeltube_app.py     shared stdlib-only launcher (serves www, opens app window)
  windows/
    PIXELTube.bat           bootstraps the embedded Python runtime, then launches
  macos/
    PIXELTube.command       double-click launcher
    make-app.sh             builds PIXELTube.app
  linux/
    PIXELTube.sh            launcher
    install.sh              installs to ~/.local/share/pixeltube
    pixeltube.desktop       menu entry template
  chromeos/README.md        PWA install + offline notes
  more/README.md            Android, iPhone, Fire TV, smart TVs
  dist/                     built packages (served by the website)
```

## Build

From the repository root:

```bash
python apps/build.py
```

That copies `index.html`, `arcade.html`, `creator.html`, `admin.html`, `js/`, `styles/`, `icons/`, `logo.png`, the web manifest, and the service worker into each package, then zips it. Re-run it after changing the frontend so downloads stay current, and commit `apps/dist/` — the site's download button links straight to those files.

To stage the snapshot without zipping:

```bash
python apps/build.py --stage ./tmp-www
python apps/core/pixeltube_app.py --root ./tmp-www
```

## How the launcher works

`pixeltube_app.py` is standard library only:

1. picks a free port and serves the bundled `www/` on `127.0.0.1`;
2. opens `http://127.0.0.1:<port>/` with `--app=` in Chrome, Edge, Brave, or Chromium (falling back to the default browser);
3. keeps running until the console window is closed or Ctrl+C is pressed.

Because the server is loopback-only, the app is not reachable from other devices on your network.

## Notes

- The launcher serves a snapshot; it does not update itself. Rebuild or reinstall to update.
- PIXEL AI and the cloud library need a connection. The Arcade and downloaded videos do not — `arcade.html` is a standalone page with no backend imports.
- These builds are unsigned. Windows may warn when PowerShell downloads Python; macOS may ask you to allow the `.command` file in System Settings → Privacy & Security.
- Source and issues: the PIXELTube repository.
