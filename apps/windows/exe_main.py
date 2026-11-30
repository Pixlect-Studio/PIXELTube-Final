"""PyInstaller entry point for PIXELTube.exe.

Opens the live site (https://www.pixeltube.pixlect-studios.com) in an
app-style window. No local server and no bundled www folder are needed,
so the installed app always runs the current deployment.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, os.pardir, "core"))

from pixeltube_app import main  # noqa: E402

if __name__ == "__main__":
    argv = sys.argv[1:]
    if not any(arg in ("--live", "--url") for arg in argv):
        argv.insert(0, "--live")
    raise SystemExit(main(argv))
