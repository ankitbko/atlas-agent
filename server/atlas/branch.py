"""Timeline branching (Phase 5, design §1/§6 — canon vs. what-if).

A *branch* is a named line of history. The world always has a ``main`` branch ("Canon"); a
``branch_timeline`` forks a new line from the current point (its ``parentBranchId`` is the branch
that was active when it was created), and ``switch_branch`` changes which line is "live". New
timeline events are stamped with the active branch id by the single writer (see
``commit._stamp_branch``), so the model never touches branch bookkeeping — it just narrates.

Both a model tool (``tools.py``) and an instant control frame (``protocol._dispatch``) drive these
helpers, mirroring the NPC-dialogue dual path. The actual state write goes through
``commit_world_patch(..., allow_meta=True)`` because the active branch lives under server-owned
``/meta``.
"""

from __future__ import annotations

import uuid
from typing import Any

from .commit import commit_world_patch
from .runtime import runtime, trace


async def create_branch(label: str = "", from_event_id: str | None = None) -> dict[str, Any]:
    """Fork a new branch from the current active branch and make it live."""
    if runtime.store is None:
        return {"ok": False, "error": "no active world"}
    parent = runtime.store.active_branch_id
    branch_id = f"branch_{uuid.uuid4().hex[:8]}"
    branch = {
        "id": branch_id,
        "label": (label or "What-if").strip()[:60],
        "parentBranchId": parent,
    }
    if from_event_id:
        branch["forkedFromEventId"] = from_event_id
    ops = [
        {"op": "add", "path": "/branches/-", "value": branch},
        {"op": "replace", "path": "/meta/activeBranchId", "value": branch_id},
    ]
    receipt = await commit_world_patch(runtime.store, ops, runtime.emit, allow_meta=True)
    trace(f"create_branch id={branch_id} parent={parent} from={from_event_id} receipt_ok={receipt.get('ok')}")
    if not receipt.get("ok"):
        return receipt
    return {"ok": True, "branchId": branch_id, "label": branch["label"], "parentBranchId": parent}


async def switch_branch(branch_id: str) -> dict[str, Any]:
    """Make an existing branch the live one (canon or a previously-created what-if)."""
    if runtime.store is None:
        return {"ok": False, "error": "no active world"}
    if branch_id not in runtime.store.branch_ids():
        return {"ok": False, "error": f"no branch with id {branch_id}"}
    if branch_id == runtime.store.active_branch_id:
        return {"ok": True, "branchId": branch_id, "noop": True}
    ops = [{"op": "replace", "path": "/meta/activeBranchId", "value": branch_id}]
    receipt = await commit_world_patch(runtime.store, ops, runtime.emit, allow_meta=True)
    trace(f"switch_branch to={branch_id} receipt_ok={receipt.get('ok')}")
    if not receipt.get("ok"):
        return receipt
    return {"ok": True, "branchId": branch_id}
