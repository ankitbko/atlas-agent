"""The single world-state writer.

Every structured mutation — from the model's ``apply_world_patch`` tool and from off-turn
workers (asset rendering, Phase 2) — goes through ``commit_world_patch``. It is the only place
that mutates the store, bumps the sequence, persists, and emits a ``STATE_DELTA``. The critical
section under ``store_lock`` is short; the emit happens *after* the lock is released (design §4.4).

Validation errors are returned as a structured failure (not raised) so the model can read the
reason and correct its next ``apply_world_patch`` call.
"""

from __future__ import annotations

from typing import Any, Callable

from .agui import events
from .schema import PatchError
from .world_store import WorldStore


async def commit_world_patch(
    store: WorldStore,
    ops: list[dict],
    emit: Callable[[dict], None],
) -> dict[str, Any]:
    """Validate+apply ``ops``, persist, and emit a STATE_DELTA. Returns the commit receipt.

    On invalid ops, returns ``{"ok": False, "error": ...}`` without mutating state — the caller
    (the tool handler) forwards this to the model so it can fix and retry.
    """
    try:
        async with store.store_lock:
            seq, effective = store.apply(ops)
            world_hash = store.world_hash
    except PatchError as exc:
        return {"ok": False, "error": str(exc)}

    emit(events.state_delta(effective, seq=seq))
    return {"ok": True, "seq": seq, "worldHash": world_hash, "appliedOps": ops}
