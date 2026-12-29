"""Build the onedir backend with the published plugin import contract."""

import os
import subprocess
from pathlib import Path


root = Path(__file__).resolve().parents[1]
repo_root = root.parents[1]
manifest_schema = repo_root / "packages" / "plugin-sdk" / "manifest.schema.json"
allowlist = [
    line.strip()
    for line in (root / "plugin-import-allowlist.txt").read_text(encoding="utf-8").splitlines()
    if line.strip() and not line.lstrip().startswith("#")
]
packages = {"cantools", "numpy", "fastapi", "pydantic"}
arguments = [
    "pyinstaller", "--name", "wolftrack-visualizer", "--onedir", "--noconfirm",
    "--clean", "--paths", "src", "--add-data",
    f"{manifest_schema}{os.pathsep}.",
]
for package in sorted(packages):
    arguments.extend(["--collect-submodules", package])
for module in allowlist:
    # PyInstaller stores collections.abc in base_library.zip and cannot collect it
    # as a separate hidden import; the frozen import check still verifies it.
    if module not in packages and module != "collections.abc":
        arguments.extend(["--hidden-import", module])
arguments.append("src/app.py")
subprocess.run(["uv", "run", *arguments], cwd=root, check=True)
