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


def _stamp_branch(ops: list[dict], branch_id: str) -> list[dict]:
    """Tag new timeline events with the active branch id (server-authoritative).

    Any ``add`` to ``/timeline/-`` or ``/timeline/<n>`` whose value is an object without an explicit
    ``branchId`` is stamped with the world's current ``activeBranchId``. This keeps the model out of
    branch bookkeeping — it just appends events; the server records which branch they belong to.
    """
    for op in ops:
        if not isinstance(op, dict) or op.get("op") != "add":
            continue
        path = op.get("path", "")
        if not isinstance(path, str) or not path.startswith("/timeline/"):
            continue
        value = op.get("value")
        if isinstance(value, dict) and "branchId" not in value:
            value["branchId"] = branch_id
    return ops


async def commit_world_patch(
    store: WorldStore,
    ops: list[dict],
    emit: Callable[[dict], None],
    allow_meta: bool = False,
) -> dict[str, Any]:
    """Validate+apply ``ops``, persist, and emit a STATE_DELTA. Returns the commit receipt.

    On invalid ops, returns ``{"ok": False, "error": ...}`` without mutating state — the caller
    (the tool handler) forwards this to the model so it can fix and retry. ``allow_meta`` is for
    trusted server commits that need to write ``/meta`` (branch switching).
    """
    try:
        async with store.store_lock:
            ops = _stamp_branch(ops, store.active_branch_id)
            seq, effective = store.apply(ops, allow_meta=allow_meta)
            world_hash = store.world_hash
    except PatchError as exc:
        return {"ok": False, "error": str(exc)}

    emit(events.state_delta(effective, seq=seq))
    return {"ok": True, "seq": seq, "worldHash": world_hash, "appliedOps": ops}
