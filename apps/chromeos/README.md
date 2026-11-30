# PIXELTube for ChromeOS (PWA)

ChromeOS installs PIXELTube as a Progressive Web App — no package, no developer
mode, and no Linux container needed.

## Install

1. Open PIXELTube in Chrome.
2. Click the **install icon** in the address bar, or **⋮ → Save and share →
   Install PIXELTube**.
3. Confirm **Install**. PIXELTube appears in the launcher and can be pinned to the
   shelf.

You can also use the **Download app** button inside PIXELTube → **Install for this
device**.

## Offline

The service worker caches the app shell, styles, icons, and scripts. The installed
app opens offline after the first successful load, and **#/arcade** (and the
standalone `arcade.html`) needs no network at all. PIXEL AI and cloud video need a
connection.

## Uninstall

Right-click the PIXELTube icon in the launcher or shelf → **Uninstall**.

## ChromeOS with Linux (Crostini)

If you prefer the desktop build, enable Linux in Settings → Developers, then use the
Linux package from `../linux/` inside the container. The PWA is the smoother option.

## Files that make it work

The manifest (`manifest.webmanifest`), icons (`icons/`), and service worker
(`service-worker.js`) live at the site root because the PWA scope must cover the
whole app. They are part of the normal website deployment; there is nothing extra
to host for ChromeOS.
