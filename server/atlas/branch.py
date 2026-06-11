"""Timeline branching (Phase 5, design §1/§6 — canon vs. what-if, true divergent worlds).

A *branch* is a named, independent line of history. The world always has a ``main`` branch
("Canon"); ``create_branch`` forks a new line from the current point and ``switch_branch`` changes
which line is live. Each branch owns a full, copy-on-write copy of the world content
(``WorldStore.CONTENT_KEYS``), so mutations on a what-if never bleed into canon and the agent's
per-turn digest reflects the diverged world (Level A+B). New timeline events are stamped with the
active branch id by the single writer (see ``commit._stamp_branch``).

Because a fork/switch replaces the entire visible world, these helpers emit a full
``STATE_SNAPSHOT`` rather than a delta. Both a model tool (``tools.py``) and an instant control
frame (``protocol._dispatch``) drive them, mirroring the NPC-dialogue dual path.
"""

from __future__ import annotations

import uuid
from typing import Any

from .agui import events
from .runtime import runtime, trace


async def create_branch(label: str = "", from_event_id: str | None = None) -> dict[str, Any]:
    """Fork a new branch from the current active branch (copy-on-write) and make it live."""
    store = runtime.store
    if store is None:
        return {"ok": False, "error": "no active world"}
    parent = store.active_branch_id
    branch_id = f"branch_{uuid.uuid4().hex[:8]}"
    clean_label = (label or "What-if").strip()[:60]
    async with store.store_lock:
        seq = store.create_branch(branch_id, clean_label, from_event_id)
        snapshot = store.snapshot()
    runtime.emit(events.state_snapshot(snapshot))
    trace(f"create_branch id={branch_id} parent={parent} from={from_event_id} seq={seq}")
    return {"ok": True, "branchId": branch_id, "label": clean_label, "parentBranchId": parent}


async def switch_branch(branch_id: str) -> dict[str, Any]:
    """Make an existing branch the live one (canon or a previously-created what-if)."""
    store = runtime.store
    if store is None:
        return {"ok": False, "error": "no active world"}
    if branch_id not in store.branch_ids():
        return {"ok": False, "error": f"no branch with id {branch_id}"}
    if branch_id == store.active_branch_id:
        return {"ok": True, "branchId": branch_id, "noop": True}
    async with store.store_lock:
        seq = store.set_active_branch(branch_id)
        snapshot = store.snapshot()
    runtime.emit(events.state_snapshot(snapshot))
    trace(f"switch_branch to={branch_id} seq={seq}")
    return {"ok": True, "branchId": branch_id}
