"""Narrow backend API offered to built-in features and future plugins."""

from collections.abc import Callable
from typing import Any

from fastapi import APIRouter


class BackendContext:
    """Read-only backend queries plus namespaced route and cleanup registration."""

    def __init__(self, dbc_provider: Callable[[], Any], log_queries: Any) -> None:
        self._dbc_provider = dbc_provider
        self._log_queries = log_queries
        self._router = APIRouter()
        self._cleanup_callbacks: list[Callable[[], Any]] = []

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
        self._router.add_api_route(
            f"/api/{feature_id}{path}", endpoint, methods=[method.upper()]
        )

    def on_cleanup(self, callback: Callable[[], Any]) -> None:
        self._cleanup_callbacks.append(callback)

    def mount_routes(self, app: Any) -> None:
        """Mount registered routes into the host application."""
        app.include_router(self._router)

    async def cleanup(self) -> None:
        for callback in reversed(self._cleanup_callbacks):
            result = callback()
            if hasattr(result, "__await__"):
                await result
        self._cleanup_callbacks.clear()
