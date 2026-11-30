#!/usr/bin/env bash
# PIXELTube for macOS — double-click this file.
set -u
cd "$(dirname "$0")" || exit 1

PYTHON="$(command -v python3 || true)"
if [ -z "$PYTHON" ]; then
  echo "PIXELTube needs Python 3 (free, about 40 MB)."
  echo "Install it from https://www.python.org/downloads/macos/ and run this again."
  echo
  read -r -p "Press Enter to open the download page..." _ || true
  open "https://www.python.org/downloads/macos/" 2>/dev/null || true
  exit 1
fi

exec "$PYTHON" ./pixeltube_app.py --root ./www
