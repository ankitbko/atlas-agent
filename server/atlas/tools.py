"""Atlas custom tools (registered on the Copilot session via ``tools=[...]``).

Phase 0 ships the two world-state tools. Frontend/UI tools (``focus_entity``, ``zoom_to_city``,
``play_event_animation``), HITL (``request_world_approval``), persona, and export tools arrive in
later phases. All mutations funnel through ``commit_world_patch`` (the single writer).
"""

from __future__ import annotations

import json

from pydantic import BaseModel, Field

from copilot import define_tool
from copilot.tools import ToolInvocation, Tool

from .commit import commit_world_patch
from .runtime import runtime


class ApplyWorldPatchParams(BaseModel):
    ops: list[dict] = Field(
        description=(
            "RFC-6902 JSON Patch operations to apply to the world state. Use '/map/tiles/-' to "
            "append tiles, '/factions/-' to add a faction, etc. Apply small batches incrementally "
            "so the user watches the world appear."
        )
    )


class GetWorldSnapshotParams(BaseModel):
    pass


async def _apply_world_patch(params: ApplyWorldPatchParams, inv: ToolInvocation) -> str:
    if runtime.store is None:
        return json.dumps({"ok": False, "error": "no active world"})
    receipt = await commit_world_patch(runtime.store, params.ops, runtime.emit)
    return json.dumps(receipt)


async def _get_world_snapshot(params: GetWorldSnapshotParams, inv: ToolInvocation) -> str:
    if runtime.store is None:
        return json.dumps({"error": "no active world"})
    return json.dumps(runtime.store.snapshot())


def build_tools() -> list[Tool]:
    """The Atlas tool catalog registered at session creation."""
    return [
        define_tool(
            "apply_world_patch",
            description=(
                "The ONLY way to change the world. Apply RFC-6902 JSON Patch operations to the "
                "structured world state. Returns the committed sequence number and world hash."
            ),
            handler=_apply_world_patch,
            params_type=ApplyWorldPatchParams,
            skip_permission=True,
        ),
        define_tool(
            "get_world_snapshot",
            description="Return the current full world state as JSON.",
            handler=_get_world_snapshot,
            params_type=GetWorldSnapshotParams,
            skip_permission=True,
        ),
    ]
