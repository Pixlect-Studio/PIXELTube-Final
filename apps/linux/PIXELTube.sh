#!/usr/bin/env bash
# PIXELTube for Linux — run this file, or use install.sh for a menu entry.
set -u
cd "$(dirname "$0")" || exit 1

PYTHON="$(command -v python3 || true)"
if [ -z "$PYTHON" ]; then
  echo "PIXELTube needs Python 3."
  echo "Install it with your package manager, for example:"
  echo "  sudo apt install python3        # Debian / Ubuntu"
  echo "  sudo dnf install python3        # Fedora"
  echo "  sudo pacman -S python           # Arch"
  echo
  read -r -p "Press Enter to close..." _ || true
  exit 1
fi

exec "$PYTHON" ./pixeltube_app.py --root ./www
