"""Translate GitHub Copilot SDK session events into AG-UI events (design §4.2).

Phase 0 covers narration + reasoning streaming. State deltas and UI/HITL tool calls are emitted
directly by the tool handlers (not parsed here); the toolbox/built-in tool observability rows and
richer mappings arrive in later phases. Lifecycle (idle/error) is handled by the turn runner in
``protocol.py``.
"""

from __future__ import annotations

from typing import Any, Callable

from copilot.generated.session_events import SessionEventType

from . import events


class Translator:
    """Per-turn stateful translator. ``emit`` enqueues an AG-UI event for the connection."""

    def __init__(self, emit: Callable[[dict], None]) -> None:
        self._emit = emit
        self._msg_id: str | None = None
        self._reasoning_id: str | None = None

    def handle(self, event: Any) -> None:
        t = getattr(event, "type", None)
        data = getattr(event, "data", None)

        if t == SessionEventType.ASSISTANT_MESSAGE_START:
            self._msg_id = events.new_id("msg")

        elif t == SessionEventType.ASSISTANT_MESSAGE_DELTA:
            if self._msg_id is None:
                self._msg_id = events.new_id("msg")
            delta = getattr(data, "delta_content", "") or ""
            if delta:
                self._emit(events.text_chunk(self._msg_id, delta))

        elif t == SessionEventType.ASSISTANT_REASONING_DELTA:
            if self._reasoning_id is None:
                self._reasoning_id = events.new_id("reason")
            delta = getattr(data, "delta_content", "") or getattr(data, "content", "") or ""
            if delta:
                self._emit(events.reasoning_chunk(self._reasoning_id, delta))
