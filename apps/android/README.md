# PIXELTube for Android

A small, full-screen WebView app around
<https://www.pixeltube.pixlect-studios.com>. It is a native APK, not a PWA,
so it has a launcher icon, its own task in Recents, and the current site is
always loaded from the domain — no frontend snapshot to rebuild.

## Install

1. Download `PIXELTube.apk` from the Download app dialog (or
   `apps/dist/PIXELTube.apk`).
2. Tap the file in Downloads. Android asks you to allow installing unknown
   apps for the browser or Files app; allow it for that app only.
3. Open PIXELTube and sign in as usual. Uploads use the system file picker,
   and video playback works in the WebView.

The APK targets Android 14 (API 34) and runs on Android 7.0+ (API 24). It
requests only `INTERNET` and `ACCESS_NETWORK_STATE`.

## Build

No Gradle or Android Studio required. You need:

- JDK 17 (`JAVA_HOME`)
- Android SDK platform 34 and build-tools 34.0.0
  (`sdkmanager "platforms;android-34" "build-tools;34.0.0"`)

From the repository root:

```powershell
powershell -File apps/android/build-apk.ps1
```

The script runs `aapt2 compile/link`, `javac`, `d8`, adds `classes.dex`, then
`zipalign` + `apksigner`. Output goes to `apps/dist/PIXELTube.apk`.
Pass `-SdkRoot` / `-JdkHome` if they are not in the default locations.

## Signing

`signing/pixeltube.keystore` is the project development key:

- alias: `pixeltube`
- store/key password: `pixeltube`

Keep this file to publish updates that install over an existing copy. Android
refuses an update signed with a different key. Replace it with your own keystore
for a public release, and never reuse this dev key for anything sensitive.

## Layout

```
android/
  AndroidManifest.xml
  src/com/pixlect/pixeltube/MainActivity.java
  res/values/{colors,styles}.xml
  res/mipmap-*/ic_launcher.png
  signing/pixeltube.keystore
  build-apk.ps1
```

## Notes

- External links open in the default browser; `*.pixlect-studios.com` stays in
  the app.
- Offline shows a small retry card instead of a blank WebView.
- The app has no background services, ads, analytics, or extra permissions.
- The build is unsigned by Play Store standards (self-signed), so it is
  sideload-only unless you publish it under a Play Console account.
