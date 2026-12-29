import asyncio
from pathlib import Path
import sys

from fastapi import FastAPI
from fastapi.testclient import TestClient

VISUALIZER_SRC = Path(__file__).resolve().parents[3] / "apps" / "visualizer" / "src"
sys.path.insert(0, str(VISUALIZER_SRC))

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


def test_signal_statistics_backend_route():
    plugin_root = Path(__file__).resolve().parents[1]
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
            assert client.post(
                "/api/plugins/signal-statistics/summary", json={"signals": []}
            ).status_code == 200
            assert client.post(
                "/api/signal-statistics/summary", json={"signals": []}
            ).status_code == 404
    finally:
        asyncio.run(loader.cleanup())
