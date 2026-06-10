"""Registry of awaited frontend-tool / HITL futures.

A frontend or HITL tool handler (``request_world_approval``, ``preview_entity``) emits an AG-UI
tool call to the browser and then awaits the user's response. The inbound ``tool_result`` WS
frame resolves the matching future by ``toolCallId``. Used in Phase 3; created here because the
runtime and tool layer import it.
"""

from __future__ import annotations

import asyncio
from typing import Any


class PendingRegistry:
    def __init__(self) -> None:
        self._futures: dict[str, asyncio.Future] = {}

    def create(self, tool_call_id: str) -> asyncio.Future:
        loop = asyncio.get_event_loop()
        fut: asyncio.Future = loop.create_future()
        self._futures[tool_call_id] = fut
        return fut

    def resolve(self, tool_call_id: str, result: Any) -> bool:
        fut = self._futures.pop(tool_call_id, None)
        if fut is not None and not fut.done():
            fut.set_result(result)
            return True
        return False

    async def wait(self, tool_call_id: str, timeout: float | None = None) -> Any:
        fut = self._futures.get(tool_call_id) or self.create(tool_call_id)
        try:
            return await asyncio.wait_for(fut, timeout=timeout)
        except asyncio.TimeoutError:
            self._futures.pop(tool_call_id, None)
            return {"status": "cancelled", "reason": "timeout"}

    def cancel_all(self) -> None:
        for fut in self._futures.values():
            if not fut.done():
                fut.cancel()
        self._futures.clear()
