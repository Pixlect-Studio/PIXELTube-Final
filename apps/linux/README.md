# PIXELTube for Linux

**Requires:** Python 3 (usually preinstalled) and a Chromium-based browser for the
app window; otherwise the default browser is used.

## Run without installing

```bash
unzip PIXELTube-Linux.zip
cd PIXELTube-Linux
./PIXELTube.sh
```

## Install (menu entry + icon)

```bash
cd PIXELTube-Linux
./install.sh
```

This copies the app to `~/.local/share/pixeltube`, adds
`~/.local/share/applications/pixeltube.desktop`, and creates
`~/.local/bin/pixeltube`. Make sure `~/.local/bin` is on your `PATH`.

## Uninstall

```bash
rm -rf ~/.local/share/pixeltube
rm -f ~/.local/bin/pixeltube ~/.local/share/applications/pixeltube.desktop
```

## Troubleshooting

- **"python3: command not found"** — install Python 3 with your package manager
  (`sudo apt install python3`, `sudo dnf install python3`, `sudo pacman -S python`).
- **No app window** — install Chrome/Chromium/Edge, or pass
  `--browser /usr/bin/chromium` to the launcher.
- **Wayland** — the launcher opens the browser normally; if Chrome fails to start,
  try `--browser google-chrome-stable`.
