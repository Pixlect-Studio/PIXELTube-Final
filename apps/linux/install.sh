#!/usr/bin/env bash
# Install PIXELTube into ~/.local (no root required).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
DEST="$DATA_HOME/pixeltube"
BIN="$HOME/.local/bin"
APPS="$DATA_HOME/applications"

mkdir -p "$DEST" "$BIN" "$APPS"
rm -rf "$DEST/www"
cp -R "$HERE/." "$DEST/"
cp "$HERE/www/icons/icon-512.png" "$DEST/icon.png"
chmod +x "$DEST/PIXELTube.sh" "$DEST/install.sh" 2>/dev/null || true

cat > "$BIN/pixeltube" <<EOF
#!/usr/bin/env bash
exec "$DEST/PIXELTube.sh" "\$@"
EOF
chmod +x "$BIN/pixeltube"

sed "s|@DEST@|$DEST|g" "$HERE/pixeltube.desktop" > "$APPS/pixeltube.desktop"
chmod +x "$APPS/pixeltube.desktop"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS" >/dev/null 2>&1 || true
fi

echo "PIXELTube installed."
echo "  App menu: PIXELTube"
echo "  Terminal: pixeltube   (make sure ~/.local/bin is on your PATH)"
