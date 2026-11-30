# PIXELTube for macOS

**Requires:** macOS 11 or newer and Python 3 (already present on most Macs, or a
free ~40 MB install from python.org).

## Install

1. Download `PIXELTube-macOS.zip` and double-click it to unpack.
2. Double-click **PIXELTube.command**.
3. If macOS blocks it, open **System Settings → Privacy & Security** and click
   **Open Anyway** (or right-click the file → **Open**).

The launcher opens <https://www.pixeltube.pixlect-studios.com> in Chrome, Edge,
Brave, or your default browser. The bundled `www` folder is only used if you run
`pixeltube_app.py --root www` yourself.

### Build a real .app

Want an icon in the Dock and Applications folder? Run once:

```bash
cd PIXELTube-macOS
./make-app.sh
```

That creates `PIXELTube.app`. Drag it into **Applications**.

## If python3 is missing

Install the Xcode Command Line Tools (`xcode-select --install`) or the python.org
installer, then run the launcher again.

## Uninstall

Delete the extracted folder, and `PIXELTube.app` if you built it.
