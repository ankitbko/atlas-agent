"""Single-player runtime state.

One world per process (== one hosted-agent session == one VM). The module-level ``runtime``
singleton holds the Copilot client/session, the world store, and the *current* WebSocket
connection (its outbound queue + pending-tool registry). Tool handlers — registered once on the
session — reach the live connection through ``runtime`` to read state and emit AG-UI events.
"""

from __future__ import annotations

import asyncio
from typing import Any

from .agui.pending import PendingRegistry
from .world_store import WorldStore


class Connection:
    """A live browser WebSocket connection. Single ordered outbound queue (one writer)."""

    def __init__(self) -> None:
        self.outbound: asyncio.Queue[dict] = asyncio.Queue()
        self.pending = PendingRegistry()
        self.turn_lock = asyncio.Lock()
        self.turn_tasks: list[asyncio.Task] = []

    def emit(self, event: dict) -> None:
        self.outbound.put_nowait(event)


class AtlasRuntime:
    def __init__(self) -> None:
        self.client: Any = None
        self.session: Any = None
        self.world_id: str | None = None
        self.store: WorldStore | None = None
        self.conn: Connection | None = None
        # Active NPC persona (dict from world_store) or None when speaking as the narrator.
        self.persona: dict[str, Any] | None = None

    def emit(self, event: dict) -> None:
        """Enqueue an AG-UI event on the current connection (no-op if none)."""
        if self.conn is not None:
            self.conn.emit(event)


runtime = AtlasRuntime()
