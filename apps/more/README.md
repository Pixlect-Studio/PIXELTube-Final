# PIXELTube everywhere else

## Android

1. Open PIXELTube in Chrome.
2. **⋮ → Add to Home screen → Install**.
3. The app gets its own icon and window; downloaded videos work offline.

Chrome may offer an install banner automatically once you have visited a couple of
times.

## iPhone / iPad

1. Open PIXELTube in **Safari** (Add to Home Screen is Safari-only).
2. Tap **Share → Add to Home Screen → Add**.

The app opens full screen. iOS gives web apps less background time, so offline
videos play from the Downloads tab while the app is open.

## Fire TV / Android TV

1. Open the PIXELTube address in **Silk** (Fire TV) or the TV's Chromium browser.
2. Add it to the home row / favorites.
3. A Bluetooth or TV remote works for browsing; the Game needs a tap or a
   Space/Enter key, so a remote with a select button is enough.

Casting from the phone app is the easiest way to watch on a TV.

## Smart TVs (Tizen, webOS, etc.)

Use the built-in browser to open the site and add it to the home screen if the TV
supports it. Otherwise cast from another device.

## Anything else

Any modern browser can run PIXELTube at its normal address. If you want a desktop
window, the shared Python launcher in `apps/core/pixeltube_app.py` works on any OS
with Python 3:

```bash
python apps/build.py --stage ./tmp-www
python apps/core/pixeltube_app.py --root ./tmp-www
```
