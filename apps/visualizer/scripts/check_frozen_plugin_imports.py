"""Verify the published plugin import allowlist inside the PyInstaller binary."""

import subprocess
import sys
from pathlib import Path


root = Path(__file__).resolve().parents[1]
modules = [
    line.strip()
    for line in (root / "plugin-import-allowlist.txt").read_text(encoding="utf-8").splitlines()
    if line.strip() and not line.lstrip().startswith("#")
]
if len(sys.argv) != 2:
    raise SystemExit("Usage: check_frozen_plugin_imports.py <backend executable>")
subprocess.run([sys.argv[1], "--check-plugin-imports", *modules], check=True)
