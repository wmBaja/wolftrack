"""Reference feature proving the narrow backend feature context."""

from pydantic import BaseModel, Field

class StatisticsRequest(BaseModel):
    signals: list[str] = Field(max_length=256)


def activate(context) -> None:
    async def summarize(payload: StatisticsRequest):
        known_signals = {signal["id"] for signal in context.available_signals()}
        requested = list(dict.fromkeys(signal for signal in payload.signals if signal in known_signals))
        return {
            "status": context.log_status(),
            "statistics": context.log_statistics(requested),
        }

    context.register_plugin_route("POST", "/summary", summarize)
