import json
from pathlib import Path
import sys

import pytest

sys.path.append(str(Path(__file__).resolve().parents[1] / "src"))

from plugin_loader import validate_plugin_manifest


REPO_ROOT = Path(__file__).resolve().parents[3]
FIXTURE_PATH = REPO_ROOT / "packages" / "plugin-sdk" / "test-fixtures" / "api-compatibility.json"


def test_backend_manifest_validation_uses_shared_contract():
    valid = {
        "id": "sample-plugin",
        "name": "Sample Plugin",
        "version": "1.0.0",
        "engines": {"dashboardApi": "^1.0.0", "visualizerApi": "^1.0.0"},
        "ui": {"entry": "ui/index.mjs"},
        "permissions": ["storage"],
    }

    assert validate_plugin_manifest(valid) == valid
    with pytest.raises(ValueError, match="backend.*permission|permissions"):
        validate_plugin_manifest({**valid, "backend": "backend/__init__.py"})
    with pytest.raises(ValueError, match="Invalid plugin manifest"):
        validate_plugin_manifest({**valid, "ui": {"entry": "C:/plugin.mjs"}})
    assert validate_plugin_manifest({
        **valid,
        "backend": "backend/__init__.py",
        "permissions": ["backend"],
    })["backend"] == "backend/__init__.py"


def test_python_schema_accepts_api_compatibility_fixture_ranges():
    cases = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))["cases"]
    base = {
        "id": "sample-plugin",
        "name": "Sample Plugin",
        "version": "1.0.0",
        "engines": {"dashboardApi": "*", "visualizerApi": "*"},
        "ui": {"entry": "ui/index.mjs"},
    }

    for case in cases:
        manifest = {
            **base,
            "engines": {"dashboardApi": case["range"], "visualizerApi": case["range"]},
        }
        if case["range"] == "^1.2":
            with pytest.raises(ValueError, match="Invalid plugin manifest"):
                validate_plugin_manifest(manifest)
        else:
            validate_plugin_manifest(manifest)
