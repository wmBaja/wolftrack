import asyncio

from core.backend_context import BackendContext


def test_cleanup_continues_after_callback_failure_and_is_idempotent(caplog):
    calls = []
    context = BackendContext(lambda: None, None)

    def first():
        calls.append("first")

    def failing():
        calls.append("failing")
        raise RuntimeError("cleanup broke")

    async def last():
        calls.append("last")

    context.on_cleanup(first)
    context.on_cleanup(failing)
    context.on_cleanup(last)

    asyncio.run(context.cleanup())
    asyncio.run(context.cleanup())

    assert calls == ["last", "failing", "first"]
    assert "Backend context cleanup callback failed" in caplog.text
