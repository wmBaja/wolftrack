import asyncio
import json
import sys
from pathlib import Path

import pytest

sys.path.append(str(Path(__file__).resolve().parents[1] / "src"))

from plugin_loader import BackendPluginLoader


class StubLogQueries:
    pass


def test_enabled_ui_only_plugin_is_ignored_by_backend_loader(tmp_path, monkeypatch):
    plugin_root = tmp_path / "sample-plugin"
    plugin_root.mkdir()
    (plugin_root / "manifest.json").write_text(json.dumps({
        "id": "sample-plugin",
        "name": "Sample Plugin",
        "version": "1.0.0",
        "engines": {"dashboardApi": "^1.0.0", "visualizerApi": "^1.0.0"},
        "ui": {"entry": "ui/index.mjs"},
        "permissions": ["storage"],
    }), encoding="utf-8")
    state_path = tmp_path / "state.json"
    state_path.write_text(json.dumps({"plugins": [{
        "id": "sample-plugin",
        "path": str(plugin_root),
        "enabled": True,
    }]}), encoding="utf-8")
    monkeypatch.setenv("WOLFTRACK_PLUGIN_STATE", str(state_path))
    loader = BackendPluginLoader(lambda: None, StubLogQueries())

    asyncio.run(loader.load_enabled())

    assert loader._plugins == {}
    assert asyncio.run(loader.load_from_state("sample-plugin")) is False


def test_backend_plugin_without_backend_permission_is_rejected_before_import(tmp_path):
    plugin_root = tmp_path / "backend-plugin"
    (plugin_root / "backend").mkdir(parents=True)
    (plugin_root / "manifest.json").write_text(json.dumps({
        "id": "backend-plugin",
        "name": "Backend Plugin",
        "version": "1.0.0",
        "engines": {"dashboardApi": "^1.0.0", "visualizerApi": "^1.0.0"},
        "ui": {"entry": "ui/index.mjs"},
        "backend": "backend/__init__.py",
        "permissions": ["storage"],
    }), encoding="utf-8")
    (plugin_root / "backend" / "__init__.py").write_text(
        "raise RuntimeError('backend module must not be imported')", encoding="utf-8"
    )
    loader = BackendPluginLoader(lambda: None, StubLogQueries())

    with pytest.raises(ValueError, match="permissions"):
        asyncio.run(loader.load("backend-plugin", str(plugin_root)))
