import asyncio
import json
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "src"))

from plugin_loader import BackendPluginLoader


class StubLogQueries:
    pass


def test_enabled_ui_only_plugin_is_ignored_by_backend_loader(tmp_path, monkeypatch):
    plugin_root = tmp_path / "sample-plugin"
    plugin_root.mkdir()
    (plugin_root / "manifest.json").write_text(json.dumps({
        "id": "sample-plugin",
        "version": "1.0.0",
        "ui": {"entry": "ui/index.mjs"},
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
