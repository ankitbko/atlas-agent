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

from .agui import events
from .commit import commit_world_patch
from .runtime import runtime, trace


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


class FocusEntityParams(BaseModel):
    id: str = Field(description="The id of the entity to focus (city_*, faction_*, npc_*, evt_*).")
    kind: str = Field("", description="Optional hint: 'city' | 'faction' | 'npc' | 'event'.")


class ZoomToCityParams(BaseModel):
    id: str = Field(description="The city id to scroll/zoom the map to.")


class PlayEventAnimationParams(BaseModel):
    eventId: str = Field(description="The timeline event id to animate.")
    label: str = Field("", description="Optional short caption shown during the animation.")


class RequestApprovalParams(BaseModel):
    action: str = Field(description="Machine-readable action key, e.g. 'raze_city', 'kill_npc'.")
    summary: str = Field(description="Human-readable question shown to the user.")
    payload: dict = Field(default_factory=dict, description="Structured details of the proposed change.")
    editable: bool = Field(True, description="Whether the user may edit the payload before approving.")


class NpcDialogueParams(BaseModel):
    npcId: str = Field(description="The id of the NPC to speak as (npc_*).")


class BranchTimelineParams(BaseModel):
    label: str = Field("", description="Short name for the what-if branch, e.g. 'If the war never happened'.")
    fromEventId: str = Field("", description="Optional timeline event id (evt_*) this branch forks from.")


class SwitchBranchParams(BaseModel):
    branchId: str = Field(description="The branch id to make live ('main' for canon, or branch_*).")


class ExportWorldParams(BaseModel):
    format: str = Field("markdown", description="Export format: 'markdown' (campaign book) or 'json'.")


_APPROVAL_TIMEOUT_S = 600.0  # durable HITL: generous ceiling; see expiresAt + design R7.


async def _apply_world_patch(params: ApplyWorldPatchParams, inv: ToolInvocation) -> str:
    if runtime.store is None:
        return json.dumps({"ok": False, "error": "no active world"})
    try:
        paths = [getattr(o, "path", None) or (o.get("path") if isinstance(o, dict) else None) for o in (params.ops or [])]
    except Exception:
        paths = []
    trace(f"apply_world_patch called ops={len(params.ops or [])} paths={paths}")
    receipt = await commit_world_patch(runtime.store, params.ops, runtime.emit)
    trace(f"apply_world_patch receipt={receipt}")
    return json.dumps(receipt)


async def _get_world_snapshot(params: GetWorldSnapshotParams, inv: ToolInvocation) -> str:
    if runtime.store is None:
        return json.dumps({"ok": False, "error": "no active world"})
    return json.dumps(runtime.store.snapshot())


def _emit_ui_tool(inv: ToolInvocation, name: str, args: dict) -> str:
    """Fire-and-forget UI tool: forward an AG-UI tool call to the browser, return immediately."""
    conn = runtime.conn
    if conn is None:
        return json.dumps({"ok": False, "error": "no client connected"})
    tcid = inv.tool_call_id or events.new_id("tc")
    conn.emit(events.tool_call_start(tcid, name))
    conn.emit(events.tool_call_args(tcid, json.dumps(args)))
    conn.emit(events.tool_call_end(tcid))
    return json.dumps({"ok": True})


async def _focus_entity(params: FocusEntityParams, inv: ToolInvocation) -> str:
    return _emit_ui_tool(inv, "focus_entity", {"id": params.id, "kind": params.kind})


async def _zoom_to_city(params: ZoomToCityParams, inv: ToolInvocation) -> str:
    return _emit_ui_tool(inv, "zoom_to_city", {"id": params.id})


async def _play_event_animation(params: PlayEventAnimationParams, inv: ToolInvocation) -> str:
    return _emit_ui_tool(inv, "play_event_animation", {"eventId": params.eventId, "label": params.label})


async def _request_world_approval(params: RequestApprovalParams, inv: ToolInvocation) -> str:
    """Model-driven HITL: forward an approval card to the browser and AWAIT the user's decision.

    Durable across reconnect (Phase 5.1): the awaited future and the open-card descriptor live on
    the runtime, so a page reload / WS drop does not lose a pending approval — the card is re-emitted
    to the reconnecting client and resolved via either a ``tool_result`` or a ``resume`` frame.
    """
    import time as _time
    tcid = inv.tool_call_id or events.new_id("tc")
    expires_at = int((_time.time() + _APPROVAL_TIMEOUT_S) * 1000)
    card = {
        "toolCallId": tcid,
        "action": params.action,
        "summary": params.summary,
        "payload": params.payload,
        "editable": params.editable,
        "expiresAt": expires_at,
    }
    # Create the future BEFORE emitting, so a fast browser response can't be lost (no race).
    runtime.pending.create(tcid)
    runtime.pending_interrupt = card
    runtime.emit(events.tool_call_start(tcid, "request_world_approval"))
    runtime.emit(events.tool_call_args(tcid, json.dumps({
        "action": params.action,
        "summary": params.summary,
        "payload": params.payload,
        "editable": params.editable,
        "expiresAt": expires_at,
    })))
    runtime.emit(events.tool_call_end(tcid))
    try:
        result = await runtime.pending.wait(tcid, timeout=_APPROVAL_TIMEOUT_S)
    finally:
        runtime.pending_interrupt = None
    # Surface the resolution as a TOOL_CALL_RESULT so any client (incl. one that reconnected) can
    # clear the card via the standard AG-UI event, then dismiss the local card.
    runtime.emit(events.tool_call_result(tcid, json.dumps(result if isinstance(result, dict) else {})))
    runtime.emit(events.custom("approval_resolved", {"toolCallId": tcid}))
    # Normalize: a timeout/cancel resolves to not-approved.
    if not isinstance(result, dict):
        result = {"approved": False}
    result.setdefault("approved", False)
    return json.dumps(result)


async def _begin_npc_dialogue(params: NpcDialogueParams, inv: ToolInvocation) -> str:
    from . import persona
    npc = persona.begin(params.npcId)
    if npc is None:
        return json.dumps({"ok": False, "error": f"no npc with id {params.npcId}"})
    runtime.emit(events.custom("npc_dialogue", {
        "active": True, "npcId": npc.get("id"), "npcName": npc.get("name"),
    }))
    return json.dumps({"ok": True, "speakingAs": npc.get("name")})


async def _end_npc_dialogue(params: GetWorldSnapshotParams, inv: ToolInvocation) -> str:
    from . import persona
    persona.end()
    runtime.emit(events.custom("npc_dialogue", {"active": False}))
    return json.dumps({"ok": True})


async def _branch_timeline(params: BranchTimelineParams, inv: ToolInvocation) -> str:
    from . import branch
    result = await branch.create_branch(params.label, params.fromEventId or None)
    if result.get("ok"):
        runtime.emit(events.custom("branch_changed", {
            "activeBranchId": result.get("branchId"), "created": True, "label": result.get("label"),
        }))
    return json.dumps(result)


async def _switch_branch(params: SwitchBranchParams, inv: ToolInvocation) -> str:
    from . import branch
    result = await branch.switch_branch(params.branchId)
    if result.get("ok"):
        runtime.emit(events.custom("branch_changed", {"activeBranchId": params.branchId}))
    return json.dumps(result)


async def _export_world(params: ExportWorldParams, inv: ToolInvocation) -> str:
    from . import export as export_mod
    result = export_mod.export_world(params.format or "markdown")
    if result.get("ok"):
        runtime.emit(events.custom("export_ready", {
            "format": result["format"], "filename": result["filename"], "content": result["content"],
        }))
        # Don't echo the (potentially large) content back to the model — just confirm.
        return json.dumps({"ok": True, "format": result["format"], "filename": result["filename"],
                           "bytes": len(result["content"])})
    return json.dumps(result)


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
        define_tool(
            "focus_entity",
            description=(
                "Direct the user's attention to an entity in the UI (opens a city dossier / "
                "highlights a faction). Use after creating or significantly changing an entity."
            ),
            handler=_focus_entity,
            params_type=FocusEntityParams,
            skip_permission=True,
        ),
        define_tool(
            "zoom_to_city",
            description="Scroll/zoom the map to a city so the user can see it.",
            handler=_zoom_to_city,
            params_type=ZoomToCityParams,
            skip_permission=True,
        ),
        define_tool(
            "play_event_animation",
            description="Play a brief animation for a timeline event (e.g. a war or founding).",
            handler=_play_event_animation,
            params_type=PlayEventAnimationParams,
            skip_permission=True,
        ),
        define_tool(
            "request_world_approval",
            description=(
                "Ask the user to approve a DESTRUCTIVE or world-altering change BEFORE you commit "
                "it (razing a city, killing a named NPC, ending a faction). Returns "
                "{approved: bool, editedArgs?: object}. Only apply the change if approved; if the "
                "user provided editedArgs, apply those instead of your original proposal."
            ),
            handler=_request_world_approval,
            params_type=RequestApprovalParams,
            skip_permission=True,
        ),
        define_tool(
            "begin_npc_dialogue",
            description=(
                "Start speaking IN CHARACTER as an NPC. After calling this, your replies are that "
                "character's own words until end_npc_dialogue. Use when the user wants to talk to a "
                "specific character."
            ),
            handler=_begin_npc_dialogue,
            params_type=NpcDialogueParams,
            skip_permission=True,
        ),
        define_tool(
            "end_npc_dialogue",
            description="Stop speaking as an NPC and return to narrating as the game master.",
            handler=_end_npc_dialogue,
            params_type=GetWorldSnapshotParams,
            skip_permission=True,
        ),
        define_tool(
            "branch_timeline",
            description=(
                "Fork a NEW what-if branch of history from the current point and make it live. Use "
                "when the user explores an alternate path ('what if the siege had failed?'). "
                "Timeline events you add afterwards belong to this branch until you switch_branch "
                "back. Returns the new branchId."
            ),
            handler=_branch_timeline,
            params_type=BranchTimelineParams,
            skip_permission=True,
        ),
        define_tool(
            "switch_branch",
            description=(
                "Make an existing branch live — 'main' for canon, or a branch_* id for a what-if. "
                "New timeline events then belong to that branch. Use to jump between canon and an "
                "alternate history."
            ),
            handler=_switch_branch,
            params_type=SwitchBranchParams,
            skip_permission=True,
        ),
        define_tool(
            "export_world",
            description=(
                "Export the current world (active branch) as a shareable artifact — a Markdown "
                "campaign book ('markdown', default) or the raw 'json' snapshot. The file is "
                "delivered to the user's browser for download. Use when the user asks to export, "
                "save, or download their world / campaign."
            ),
            handler=_export_world,
            params_type=ExportWorldParams,
            skip_permission=True,
        ),
    ]
