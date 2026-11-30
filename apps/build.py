#!/usr/bin/env python3
"""Build the PIXELTube desktop packages and the download index.

    python apps/build.py                 # builds apps/dist/*.zip + index.json
    python apps/build.py --stage DIR     # stage the web snapshot in DIR only

The packages contain a snapshot of the static frontend (never the API,
backend/, tests, or data.env) plus the stdlib-only launcher and the
platform wrapper. Re-run this after changing the frontend.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import stat
import tempfile
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path

APPS = Path(__file__).resolve().parent
ROOT = APPS.parent
DIST = APPS / "dist"
VERSION = "1.2.0"

WEB_FILES = [
    "index.html",
    "arcade.html",
    "creator.html",
    "admin.html",
    "manifest.webmanifest",
    "logo.png",
    "service-worker.js",
    "robots.txt",
    "sitemap.xml",
]
WEB_DIRS = ["js", "styles", "icons"]

PACKAGES = {
    "windows": {
        "label": "Windows",
        "zip": "PIXELTube-Windows.zip",
        "folder": "PIXELTube-Windows",
        "files": ["windows/PIXELTube.bat"],
        "readme": "windows/README.md",
        "executables": {".bat"},
    },
    "macos": {
        "label": "macOS",
        "zip": "PIXELTube-macOS.zip",
        "folder": "PIXELTube-macOS",
        "files": ["macos/PIXELTube.command", "macos/make-app.sh"],
        "readme": "macos/README.md",
        "executables": {".command", ".sh"},
    },
    "linux": {
        "label": "Linux",
        "zip": "PIXELTube-Linux.zip",
        "folder": "PIXELTube-Linux",
        "files": ["linux/PIXELTube.sh", "linux/install.sh", "linux/pixeltube.desktop"],
        "readme": "linux/README.md",
        "executables": {".sh"},
    },
}


def copy_web(dest: Path) -> list[str]:
    dest.mkdir(parents=True, exist_ok=True)
    missing = []
    for name in WEB_FILES:
        src = ROOT / name
        if src.is_file():
            shutil.copy2(src, dest / name)
        else:
            missing.append(name)
    for name in WEB_DIRS:
        src = ROOT / name
        if not src.is_dir():
            missing.append(name + "/")
            continue
        ignore = ["*.map", "node_modules", ".DS_Store"]
        if name == "js":
            ignore += ["*.html", "*.png", "CNAME", "robots.txt", "sitemap.xml"]
        shutil.copytree(src, dest / name, ignore=shutil.ignore_patterns(*ignore))
    return missing


def build_zip(key: str, spec: dict) -> Path:
    with tempfile.TemporaryDirectory(prefix="pixeltube-build-") as tmp:
        pkg = Path(tmp) / spec["folder"]
        copy_web(pkg / "www")
        shutil.copy2(APPS / "core" / "pixeltube_app.py", pkg / "pixeltube_app.py")
        for rel in spec["files"]:
            src = APPS / rel
            shutil.copy2(src, pkg / src.name)
        shutil.copy2(APPS / spec["readme"], pkg / "README.md")

        target = DIST / spec["zip"]
        if target.exists():
            target.unlink()
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for path in sorted(pkg.rglob("*")):
                if not path.is_file():
                    continue
                arcname = (Path(spec["folder"]) / path.relative_to(pkg)).as_posix()
                info = zipfile.ZipInfo(arcname, date_time=time.localtime(path.stat().st_mtime)[:6])
                info.compress_type = zipfile.ZIP_DEFLATED
                executable = path.suffix.lower() in spec["executables"] or path.name == "pixeltube_app.py"
                info.external_attr = (stat.S_IFREG | (0o755 if executable else 0o644)) << 16
                archive.writestr(info, path.read_bytes())
        return target


INDEX_PLATFORMS = {
    "windows": ("Windows installer", "PIXELTube-Setup.exe", "installer"),
    "windowsZip": ("Windows portable", "PIXELTube-Windows.zip", "zip"),
    "android": ("Android", "PIXELTube.apk", "apk"),
    "macos": ("macOS", "PIXELTube-macOS.zip", "zip"),
    "linux": ("Linux", "PIXELTube-Linux.zip", "zip"),
}


def write_index() -> dict:
    platforms = {}
    for key, (label, filename, kind) in INDEX_PLATFORMS.items():
        target = DIST / filename
        if not target.is_file():
            continue
        data = target.read_bytes()
        platforms[key] = {
            "label": label,
            "file": filename,
            "kind": kind,
            "size": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
        }
    payload = {
        "version": VERSION,
        "built": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": platforms,
    }
    (DIST / "index.json").write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Build the PIXELTube download packages.")
    parser.add_argument("--stage", metavar="DIR", help="copy the web snapshot to DIR and exit")
    args = parser.parse_args()

    if args.stage:
        dest = Path(args.stage).expanduser().resolve()
        missing = copy_web(dest)
        print("Staged web snapshot in:", dest)
        if missing:
            print("Skipped missing files:", ", ".join(missing))
        print()
        print("Try it with:")
        print("  python apps/core/pixeltube_app.py --root", dest)
        return 0

    DIST.mkdir(parents=True, exist_ok=True)
    print("Building PIXELTube %s packages" % VERSION)
    for key, spec in PACKAGES.items():
        target = build_zip(key, spec)
        print("  %-8s %-26s %7.1f MB" % (key, target.name, target.stat().st_size / 1048576))
    for extra in ("PIXELTube-Setup.exe", "PIXELTube.apk"):
        target = DIST / extra
        if target.is_file():
            print("  %-8s %-26s %7.1f MB" % ("binary", target.name, target.stat().st_size / 1048576))
        else:
            print("  skipped  %-26s (not built)" % extra)
    payload = write_index()
    print("  index.json written (%d platforms)" % len(payload["platforms"]))
    print()
    print("Download links: /apps/dist/<file>")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
