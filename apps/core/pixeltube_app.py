#!/usr/bin/env python3
"""PIXELTube desktop launcher.

Serves the bundled 'www/' snapshot on 127.0.0.1 and opens it in a
chrome-less app window (Chrome / Edge / Brave / Chromium) or the
default browser. Standard library only: no pip install required.

Usage:
    python pixeltube_app.py [--root www] [--port 0] [--no-window]
                            [--browser /path/to/chrome]
    python pixeltube_app.py --live [--url https://www.pixeltube.pixlect-studios.com]

In --live mode no local server starts: the app window opens the live site.
The server binds to the loopback interface only, so nothing is exposed
to the local network.
"""
from __future__ import annotations

import argparse
import http.server
import os
import shutil
import socket
import subprocess
import sys
import threading
import webbrowser
from pathlib import Path

APP_NAME = "PIXELTube"
VERSION = "1.2.0"
HOME_URL = "https://www.pixeltube.pixlect-studios.com"


class Handler(http.server.SimpleHTTPRequestHandler):
    """Static file handler with SPA fallback and correct MIME types."""

    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".json": "application/json",
        ".webmanifest": "application/manifest+json",
        ".webp": "image/webp",
        ".md": "text/markdown; charset=utf-8",
        ".svg": "image/svg+xml",
    }

    def log_message(self, fmt, *args):
        # Keep the console quiet; only surface failed requests.
        status = ""
        if len(args) > 1:
            status = str(args[1])
        if status.startswith(("4", "5")):
            sys.stderr.write("[pixeltube] %s %s -> %s\n" % (self.command, self.path, status))

    def end_headers(self):
        path = self.path.split("?", 1)[0]
        if path.endswith("/") or path.endswith(".html"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        target = self.translate_path(self.path)
        if not os.path.exists(target):
            clean = self.path.split("?", 1)[0].split("#", 1)[0]
            if "." not in os.path.basename(clean.rstrip("/")):
                self.path = "/index.html"
        super().do_GET()


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _browser_candidates():
    if sys.platform == "win32":
        roots = [
            os.environ.get("PROGRAMFILES"),
            os.environ.get("PROGRAMFILES(X86)"),
            os.environ.get("LOCALAPPDATA"),
        ]
        layouts = [
            ("Google", "Chrome", "Application", "chrome.exe"),
            ("Microsoft", "Edge", "Application", "msedge.exe"),
            ("BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
            ("Chromium", "Application", "chrome.exe"),
        ]
        found = []
        for root in roots:
            if not root:
                continue
            for parts in layouts:
                found.append(Path(root).joinpath(*parts))
        return found

    if sys.platform == "darwin":
        return [
            Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
            Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
            Path("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"),
            Path("/Applications/Chromium.app/Contents/MacOS/Chromium"),
        ]

    names = (
        "google-chrome",
        "google-chrome-stable",
        "chromium",
        "chromium-browser",
        "microsoft-edge",
        "brave-browser",
    )
    return [Path(p) for p in (shutil.which(name) for name in names) if p]


def open_window(url: str, browser: str | None = None) -> bool:
    """Open an app-style window. Returns True when a Chromium browser was used."""
    exe = Path(browser) if browser else next((p for p in _browser_candidates() if p.exists()), None)
    if exe:
        try:
            subprocess.Popen(
                [str(exe), "--app=" + url, "--window-size=1280,860", "--no-first-run"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return True
        except OSError:
            pass
    webbrowser.open(url)
    return False


def make_server(root: Path, port: int) -> http.server.ThreadingHTTPServer:
    def factory(*args, **kwargs):
        return Handler(*args, directory=str(root), **kwargs)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), factory)
    server.daemon_threads = True
    return server


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Run PIXELTube as a local desktop app.")
    parser.add_argument("--root", default=None, help="folder containing index.html (default: ./www)")
    parser.add_argument("--port", type=int, default=0, help="fixed port (default: pick a free one)")
    parser.add_argument("--browser", default=None, help="path to Chrome/Edge/Chromium")
    parser.add_argument("--no-window", action="store_true", help="serve only, do not open a browser")
    parser.add_argument("--live", action="store_true", help="open the live site instead of serving bundled files")
    parser.add_argument("--url", default=HOME_URL, help="live site URL (default: %s)" % HOME_URL)
    parser.add_argument("--version", action="version", version=APP_NAME + " " + VERSION)
    args = parser.parse_args(argv)

    if args.live:
        url = args.url or HOME_URL
        if not args.no_window:
            print("  %s %s" % (APP_NAME, VERSION))
            print("  Opening: %s" % url)
            if not open_window(url, args.browser):
                print("[pixeltube] Opened in your default browser. For the app window, install Chrome or Edge.")
        return 0

    root = Path(args.root).expanduser().resolve() if args.root else Path(__file__).resolve().parent / "www"
    if not (root / "index.html").is_file():
        print("[pixeltube] Could not find index.html in:", root)
        print("[pixeltube] Keep pixeltube_app.py next to the www folder, or pass --root.")
        return 1

    port = args.port or free_port()
    server = make_server(root, port)
    url = "http://127.0.0.1:%d/" % port

    print()
    print("  %s %s" % (APP_NAME, VERSION))
    print("  Local app:  %s" % url)
    print("  Close this window (or press Ctrl+C) to quit.")
    print()

    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    if not args.no_window:
        if not open_window(url, args.browser):
            print("[pixeltube] Opened in your default browser. For the app window, install Chrome or Edge.")

    try:
        thread.join()
    except KeyboardInterrupt:
        print("\n[pixeltube] Stopping.")
    finally:
        server.shutdown()
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
