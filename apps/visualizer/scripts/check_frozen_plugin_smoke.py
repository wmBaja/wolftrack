"""Run a sample backend package through the frozen executable on the CI host."""

import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import Request, urlopen


if len(sys.argv) != 2:
    raise SystemExit("Usage: check_frozen_plugin_smoke.py <backend executable>")

with tempfile.TemporaryDirectory(prefix="wolftrack-plugin-smoke-") as temporary:
    root = Path(temporary)
    plugin = root / "plugins" / "sample-plugin"
    backend_package = plugin / "backend"
    backend_package.mkdir(parents=True)
    (plugin / "manifest.json").write_text(json.dumps({
        "id": "sample-plugin",
        "name": "Sample Plugin",
        "version": "1.0.0",
        "engines": {"dashboardApi": "^1.0.0", "visualizerApi": "^1.0.0"},
        "ui": {"entry": "ui/index.mjs"},
        "backend": "backend/__init__.py",
        "permissions": ["backend"],
    }), encoding="utf-8")
    (backend_package / "__init__.py").write_text(
        "async def health():\n"
        "    return {'plugin': 'sample-plugin', 'status': 'ok'}\n\n"
        "def activate(context):\n"
        "    context.register_plugin_route('GET', '/health', health)\n",
        encoding="utf-8",
    )
    state_path = root / "plugins" / "state.json"
    state_path.write_text(json.dumps({"plugins": [{
        "id": "sample-plugin", "version": "1.0.0", "path": str(plugin), "enabled": True,
    }]}), encoding="utf-8")
    token = "frozen-plugin-smoke-token"
    environment = {
        **os.environ,
        "WOLFTRACK_AUTH_TOKEN": token,
        "WOLFTRACK_USER_DATA": str(root / "user-data"),
        "WOLFTRACK_PLUGIN_STATE": str(state_path),
        "FASTAPI_HOST": "127.0.0.1",
        "FASTAPI_PORT": "0",
        "APP_LOG_TO_CONSOLE": "false",
        "APP_LOG_TO_FILE": "false",
        "APP_LOG_DIR": str(root / "logs"),
    }
    process = subprocess.Popen(
        [sys.argv[1]], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, env=environment,
    )
    try:
        marker = None
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            line = process.stdout.readline()
            if not line:
                process.wait(timeout=5)
                details = process.stderr.read()
                raise RuntimeError(
                    f"Backend exited before startup (code {process.returncode}): {details.strip()}"
                )
            if line.startswith("WOLFTRACK_WS_PORT="):
                marker = line.strip()
                break
        if marker is None:
            raise TimeoutError("Frozen backend did not announce its port")
        port = marker.split("=", 1)[1]
        request = Request(
            f"http://127.0.0.1:{port}/api/plugins/sample-plugin/health",
            headers={"Authorization": f"Bearer {token}"},
        )
        deadline = time.monotonic() + 20
        while True:
            try:
                with urlopen(request, timeout=2) as response:
                    result = json.loads(response.read())
                if result != {"plugin": "sample-plugin", "status": "ok"}:
                    raise AssertionError(f"Unexpected sample plugin response: {result}")
                break
            except URLError:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.2)
    finally:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=10)
