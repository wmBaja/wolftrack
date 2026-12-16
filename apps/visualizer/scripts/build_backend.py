"""Build the onedir backend with the published plugin import contract."""

import subprocess
from pathlib import Path


root = Path(__file__).resolve().parents[1]
allowlist = [
    line.strip()
    for line in (root / "plugin-import-allowlist.txt").read_text(encoding="utf-8").splitlines()
    if line.strip() and not line.lstrip().startswith("#")
]
packages = {"cantools", "numpy", "fastapi", "pydantic"}
arguments = [
    "pyinstaller", "--name", "wolftrack-visualizer", "--onedir", "--noconfirm",
    "--clean", "--paths", "src",
]
for package in sorted(packages):
    arguments.extend(["--collect-submodules", package])
for module in allowlist:
    if module not in packages:
        arguments.extend(["--hidden-import", module])
arguments.append("src/app.py")
subprocess.run(["uv", "run", *arguments], cwd=root, check=True)
