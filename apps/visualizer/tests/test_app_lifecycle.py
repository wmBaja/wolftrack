import sys
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.append(str(Path(__file__).resolve().parents[1] / "src"))


def test_visualizer_app_lifespan_shuts_down_without_builtin_backend_context():
    from app import app

    with TestClient(app):
        pass
