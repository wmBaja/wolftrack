"""Runtime loading and routing for trusted Python plugin packages."""

import importlib.util
import inspect
import json
import logging
import os
import re
import sys
from functools import lru_cache
from pathlib import Path
from types import ModuleType
from typing import Any

from fastapi import FastAPI
from jsonschema import Draft202012Validator
from starlette.types import ASGIApp, Receive, Scope, Send

from core.backend_context import BackendContext

logger = logging.getLogger(__name__)
PLUGIN_ID = re.compile(r"^[a-z0-9][a-z0-9-]{1,62}$")


def _manifest_schema_path() -> Path:
    if getattr(sys, "frozen", False):
        return Path(getattr(sys, "_MEIPASS")) / "manifest.schema.json"
    return Path(__file__).resolve().parents[3] / "packages" / "plugin-sdk" / "manifest.schema.json"


@lru_cache(maxsize=1)
def _manifest_validator() -> Draft202012Validator:
    schema = json.loads(_manifest_schema_path().read_text(encoding="utf-8"))
    return Draft202012Validator(schema)


def validate_plugin_manifest(manifest: Any) -> dict[str, Any]:
    errors = sorted(_manifest_validator().iter_errors(manifest), key=lambda error: list(error.absolute_path))
    if errors:
        details = "; ".join(
            f"/{'/'.join(str(part) for part in error.absolute_path)}: {error.message}"
            for error in errors
        )
        raise ValueError(f"Invalid plugin manifest: {details}")
    return manifest


class PluginErrorBoundary:
    """Turn plugin exceptions into an isolated JSON 500 response."""

    def __init__(self, app: ASGIApp, plugin_id: str) -> None:
        self.app = app
        self.plugin_id = plugin_id

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        response_started = False

        async def guarded_send(message: dict[str, Any]) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, receive, guarded_send)
        except Exception:
            logger.exception("Unhandled error in backend plugin %s", self.plugin_id)
            if not response_started and scope["type"] == "http":
                body = b'{"detail":"Plugin request failed"}'
                await send({
                    "type": "http.response.start",
                    "status": 500,
                    "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
                })
                await send({"type": "http.response.body", "body": body})


class PluginDispatcher:
    """Pure ASGI path dispatcher for /api/plugins/{plugin_id}/... ."""

    def __init__(self) -> None:
        self.apps: dict[str, ASGIApp] = {}

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = scope.get("path", "")
        if path.startswith("/api/plugins/"):
            path = path.removeprefix("/api/plugins/")
        elif path == "/api/plugins":
            path = ""
        parts = path.lstrip("/").split("/", 1)
        plugin_id = parts[0]
        app = self.apps.get(plugin_id)
        if not PLUGIN_ID.fullmatch(plugin_id) or app is None:
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 4404, "reason": "Plugin route not found"})
                return
            body = b'{"detail":"Plugin route not found"}'
            await send({
                "type": "http.response.start",
                "status": 404,
                "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
            })
            await send({"type": "http.response.body", "body": body})
            return

        suffix = parts[1] if len(parts) == 2 else ""
        child_scope = dict(scope)
        child_path = f"/{suffix}" if suffix else "/"
        child_scope["path"] = child_path
        child_scope["raw_path"] = child_path.encode("utf-8")
        await app(child_scope, receive, send)


class BackendPluginLoader:
    def __init__(self, dbc_provider, log_queries) -> None:
        self._dbc_provider = dbc_provider
        self._log_queries = log_queries
        self.dispatcher = PluginDispatcher()
        self._plugins: dict[str, tuple[ModuleType, BackendContext]] = {}

    def _state_entries(self) -> list[dict[str, Any]]:
        value = os.environ.get("WOLFTRACK_PLUGIN_STATE")
        if not value:
            return []
        state_path = Path(value)
        try:
            state = json.loads(state_path.read_text(encoding="utf-8"))
            return [entry for entry in state.get("plugins", []) if isinstance(entry, dict)]
        except FileNotFoundError:
            return []
        except (OSError, ValueError, AttributeError):
            logger.exception("Could not read plugin state at %s", state_path)
            return []

    @staticmethod
    def _entry_declares_backend(plugin_id: str, plugin_path: str) -> bool:
        """Ignore enabled UI-only plugins when scanning the shared plugin state."""
        try:
            manifest = validate_plugin_manifest(
                json.loads((Path(plugin_path) / "manifest.json").read_text(encoding="utf-8"))
            )
        except (OSError, ValueError):
            # Let load() report malformed backend packages through its normal error path.
            return True
        return isinstance(manifest, dict) and manifest.get("id") == plugin_id and isinstance(manifest.get("backend"), str)

    async def load_enabled(self) -> None:
        for entry in self._state_entries():
            plugin_id = entry.get("id")
            plugin_path = entry.get("path")
            if entry.get("enabled") and plugin_id and plugin_path and self._entry_declares_backend(plugin_id, plugin_path):
                try:
                    await self.load(plugin_id, plugin_path)
                except Exception:
                    logger.exception("Could not load backend plugin %s", plugin_id)

    async def load_from_state(self, plugin_id: str) -> bool:
        for entry in self._state_entries():
            plugin_path = entry.get("path")
            if entry.get("id") == plugin_id and entry.get("enabled") and plugin_path:
                if not self._entry_declares_backend(plugin_id, plugin_path):
                    return False
                return await self.load(plugin_id, plugin_path)
        return False

    async def load(self, plugin_id: str, plugin_path: str) -> bool:
        if not PLUGIN_ID.fullmatch(plugin_id):
            raise ValueError("Invalid plugin id")
        if plugin_id in self._plugins:
            return True
        root = Path(plugin_path).resolve(strict=True)
        manifest = validate_plugin_manifest(
            json.loads((root / "manifest.json").read_text(encoding="utf-8"))
        )
        if manifest.get("id") != plugin_id or not isinstance(manifest.get("backend"), str):
            raise ValueError("Plugin manifest does not declare this backend plugin")
        relative = Path(manifest["backend"])
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError("Unsafe plugin backend path")
        entry = (root / relative).resolve(strict=True)
        if not entry.is_file() or not entry.is_relative_to(root):
            raise ValueError("Plugin backend entry is outside its package")

        module_name = f"wolftrack_plugin_{plugin_id.replace('-', '_')}"
        spec = importlib.util.spec_from_file_location(
            module_name, entry, submodule_search_locations=[str(entry.parent)]
        )
        if spec is None or spec.loader is None:
            raise ImportError(f"Could not create a package loader for {plugin_id}")
        module = importlib.util.module_from_spec(spec)
        sys.modules[module_name] = module
        context = None
        try:
            spec.loader.exec_module(module)
            activate = getattr(module, "activate", None)
            if not callable(activate):
                raise TypeError("Backend plugin must export activate(context)")
            subapp = FastAPI()
            @subapp.exception_handler(Exception)
            async def plugin_exception_handler(_request, exc):
                logger.error(
                    "Unhandled error in backend plugin %s",
                    plugin_id,
                    exc_info=(type(exc), exc, exc.__traceback__),
                )
                from fastapi.responses import JSONResponse

                return JSONResponse({"detail": "Plugin request failed"}, status_code=500)

            context = BackendContext(self._dbc_provider, self._log_queries, namespace="")
            cleanup = activate(context)
            if inspect.isawaitable(cleanup):
                cleanup = await cleanup
            if callable(cleanup):
                context.on_cleanup(cleanup)
            context.mount_routes(subapp)
            self.dispatcher.apps[plugin_id] = PluginErrorBoundary(subapp, plugin_id)
            self._plugins[plugin_id] = (module, context)
            return True
        except Exception:
            if context is not None:
                try:
                    await context.cleanup()
                except Exception:
                    logger.exception("Cleanup failed while loading backend plugin %s", plugin_id)
            for name in tuple(sys.modules):
                if name == module_name or name.startswith(f"{module_name}."):
                    sys.modules.pop(name, None)
            raise

    async def unload(self, plugin_id: str) -> bool:
        loaded = self._plugins.pop(plugin_id, None)
        self.dispatcher.apps.pop(plugin_id, None)
        if loaded is None:
            return False
        module, context = loaded
        try:
            await context.cleanup()
        finally:
            # Python cannot unload code, but removing the package lets a backend restart
            # import a clean copy. Runtime reload remains intentionally unsupported.
            for name in tuple(sys.modules):
                if name == module.__name__ or name.startswith(f"{module.__name__}."):
                    sys.modules.pop(name, None)
        return True

    async def cleanup(self) -> None:
        for plugin_id in reversed(tuple(self._plugins)):
            try:
                await self.unload(plugin_id)
            except Exception:
                logger.exception("Cleanup failed for backend plugin %s", plugin_id)
