import asyncio
import json
from pathlib import Path
import sys

from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.append(str(Path(__file__).resolve().parents[1] / "src"))

from plugin_loader import BackendPluginLoader


class StubSignal:
    name = "speed"
    unit = "mph"


class StubMessage:
    name = "VehicleState"
    signals = [StubSignal()]


class StubDbc:
    messages = [StubMessage()]


class StubLogQueries:
    def get_status(self):
        return {"status": "ready"}

    def statistics(self, signal_ids):
        return {
            signal_id: {"min": 1.0, "max": 5.0, "mean": 3.0, "count": 4}
            for signal_id in signal_ids
        }


def test_signal_statistics_external_backend_route():
    plugin_root = Path(__file__).resolve().parents[2] / "dashboard" / "plugins" / "signal-statistics"
    loader = BackendPluginLoader(lambda: StubDbc(), StubLogQueries())
    app = FastAPI()
    app.mount("/api/plugins", loader.dispatcher)

    try:
        assert asyncio.run(loader.load("signal-statistics", str(plugin_root)))
        with TestClient(app) as client:
            response = client.post(
                "/api/plugins/signal-statistics/summary",
                json={"signals": ["VehicleState.speed", "unknown.signal"]},
            )
            assert response.status_code == 200
            assert response.json() == {
                "status": {"status": "ready"},
                "statistics": {
                    "VehicleState.speed": {"min": 1.0, "max": 5.0, "mean": 3.0, "count": 4}
                },
            }
            assert client.post("/api/plugins/signal-statistics/summary", json={"signals": []}).status_code == 200
            assert client.post("/api/signal-statistics/summary", json={"signals": []}).status_code == 404
    finally:
        asyncio.run(loader.cleanup())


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


def test_visualizer_app_lifespan_shuts_down_without_builtin_backend_context():
    from app import app

    with TestClient(app):
        pass
