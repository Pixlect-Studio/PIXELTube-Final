#!/usr/bin/env bash
# Build a real PIXELTube.app bundle around the launcher.
set -euo pipefail
cd "$(dirname "$0")" || exit 1

APP="PIXELTube.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/www"

cp -R www/. "$APP/Contents/Resources/www/"
cp pixeltube_app.py "$APP/Contents/Resources/pixeltube_app.py"

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>PIXELTube</string>
  <key>CFBundleDisplayName</key><string>PIXELTube</string>
  <key>CFBundleIdentifier</key><string>studio.pixlect.pixeltube</string>
  <key>CFBundleVersion</key><string>1.1.0</string>
  <key>CFBundleShortVersionString</key><string>1.1.0</string>
  <key>CFBundleExecutable</key><string>PIXELTube</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

cat > "$APP/Contents/MacOS/PIXELTube" <<'LAUNCH'
#!/bin/bash
HERE="$(cd "$(dirname "$0")/../Resources" && pwd)"
exec /usr/bin/env python3 "$HERE/pixeltube_app.py" --root "$HERE/www"
LAUNCH
chmod +x "$APP/Contents/MacOS/PIXELTube"

echo "Built $APP"
echo "Drag it into /Applications, then launch it like any other app."
open .
