"""Narrow backend API offered to built-in features and future plugins."""

import asyncio
import logging
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter

logger = logging.getLogger(__name__)


class BackendContext:
    """Read-only backend queries plus namespaced route and cleanup registration."""

    def __init__(self, dbc_provider: Callable[[], Any], log_queries: Any, namespace: str | None = None) -> None:
        self._dbc_provider = dbc_provider
        self._log_queries = log_queries
        self._router = APIRouter()
        self._cleanup_callbacks: list[Callable[[], Any]] = []
        self._tasks: set[asyncio.Task[Any]] = set()
        self._namespace = namespace

    def available_signals(self) -> list[dict[str, str]]:
        dbc = self._dbc_provider()
        if not dbc:
            return []
        return [
            {
                "id": f"{message.name}.{signal.name}",
                "name": signal.name,
                "unit": signal.unit or "",
            }
            for message in dbc.messages
            for signal in message.signals
        ]

    def dbc_signal(self, signal_id: str) -> dict[str, str] | None:
        return next((signal for signal in self.available_signals() if signal["id"] == signal_id), None)

    def log_status(self) -> dict[str, int | str | float]:
        return self._log_queries.get_status()

    def log_statistics(self, signal_ids: list[str]) -> dict[str, dict[str, float | int]]:
        return self._log_queries.statistics(signal_ids)

    def register_route(self, feature_id: str, method: str, path: str, endpoint: Callable[..., Any]) -> None:
        """Register an endpoint under the feature's fixed /api/<feature_id> namespace."""
        if not feature_id.replace("-", "").replace("_", "").isalnum():
            raise ValueError("Feature IDs may contain only letters, digits, hyphens and underscores")
        if not path.startswith("/") or ".." in path:
            raise ValueError("Feature route paths must be absolute paths without traversal")
        if method.upper() not in {"GET", "POST", "PUT", "DELETE"}:
            raise ValueError("Unsupported feature route method")
        prefix = self._namespace if self._namespace is not None else f"/api/{feature_id}"
        self._router.add_api_route(f"{prefix}{path}", endpoint, methods=[method.upper()])

    def register_plugin_route(self, method: str, path: str, endpoint: Callable[..., Any]) -> None:
        """Register an endpoint inside this plugin's private sub-application."""
        if self._namespace is None:
            raise RuntimeError("Plugin routes require a plugin-scoped context")
        if method.upper() not in {"GET", "POST"}:
            raise ValueError("Backend plugin routes must use GET or POST")
        self.register_route("plugin", method, path, endpoint)

    def on_cleanup(self, callback: Callable[[], Any]) -> None:
        self._cleanup_callbacks.append(callback)

    def create_task(self, coroutine: Any) -> asyncio.Task[Any]:
        """Start plugin background work and guarantee cancellation on cleanup."""
        task = asyncio.create_task(coroutine)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    def track_subscription(self, unsubscribe: Callable[[], Any]) -> None:
        """Register a subscription's cleanup callback with this feature."""
        self.on_cleanup(unsubscribe)

    def mount_routes(self, app: Any) -> None:
        """Mount registered routes into the host application."""
        app.include_router(self._router)

    async def cleanup(self) -> None:
        tasks = tuple(self._tasks)
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        self._tasks.clear()
        callbacks = tuple(reversed(self._cleanup_callbacks))
        self._cleanup_callbacks.clear()
        for callback in callbacks:
            try:
                result = callback()
                if hasattr(result, "__await__"):
                    await result
            except Exception:
                logger.exception("Backend context cleanup callback failed")
