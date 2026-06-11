"""WebSocket protocol handler for the AG-UI bridge (design §4.1/§4.4).

One bidirectional WebSocket per client at ``/invocations_ws`` (single-player v1). The host wrapper
has already ``accept()``-ed the socket before this handler runs. A single drain task is the only
writer to the socket — every AG-UI event flows through the connection's outbound queue, keeping a
strict, ordered stream (narration, state deltas, tool calls all interleave correctly).

Inbound control frames: ``hello`` (open/resume a world), ``input`` (a user turn), ``tool_result``
(resolve an awaited frontend/HITL tool), ``resume`` (terminal-interrupt resolution — Phase 5).
"""

from __future__ import annotations

import asyncio
import json
import logging

from starlette.websockets import WebSocket, WebSocketDisconnect

from . import events
from .translate import Translator
from ..assets import maybe_render_sigils
from ..commit import commit_world_patch
from ..digest import wrap_turn_input
from .. import persona
from .. import branch
from ..runtime import Connection, runtime, trace
from ..session import ensure_session
from ..world_store import WorldStore

try:
    from copilot.generated.session_events import SessionEventType
except Exception:  # pragma: no cover - import guard for non-SDK environments
    SessionEventType = None  # type: ignore

logger = logging.getLogger("atlas.protocol")

# Safety net: max wall-clock a single turn may run before we force-release it.
_TURN_TIMEOUT_S = 240.0


async def handle_ws(websocket: WebSocket) -> None:
    conn = Connection()
    runtime.conn = conn
    drain = asyncio.create_task(_drain(websocket, conn))
    try:
        async for raw in websocket.iter_text():
            try:
                frame = json.loads(raw)
            except json.JSONDecodeError:
                continue
            await _dispatch(frame, conn)
    except WebSocketDisconnect:
        pass
    finally:
        drain.cancel()
        conn.pending.cancel_all()
        # Cancel any in-flight turn for this connection so an orphaned turn can't keep
        # holding the shared Copilot session after the client goes away.
        for task in conn.turn_tasks:
            if not task.done():
                task.cancel()
        if runtime.conn is conn:
            runtime.conn = None


async def _drain(websocket: WebSocket, conn: Connection) -> None:
    while True:
        event = await conn.outbound.get()
        await websocket.send_text(json.dumps(event))


async def _dispatch(frame: dict, conn: Connection) -> None:
    kind = frame.get("type")
    if kind == "hello":
        await _on_hello(frame, conn)
    elif kind == "input":
        # Run the turn as a background task so the receive loop stays free to read inbound
        # frames (e.g. a HITL tool_result) while the turn is in flight. Serialize via a lock so
        # only one turn runs at a time (single-player).
        conn.turn_tasks.append(asyncio.create_task(_run_turn(frame.get("text", ""), conn)))
    elif kind == "tool_result":
        conn.pending.resolve(frame.get("toolCallId", ""), frame.get("result"))
    elif kind == "begin_npc_dialogue":
        npc = persona.begin(frame.get("npcId", ""))
        conn.emit(events.custom("npc_dialogue", {
            "active": npc is not None,
            "npcId": npc.get("id") if npc else frame.get("npcId"),
            "npcName": npc.get("name") if npc else None,
        }))
    elif kind == "end_npc_dialogue":
        persona.end()
        conn.emit(events.custom("npc_dialogue", {"active": False}))
    elif kind == "branch_timeline":
        # Instant fork (no model turn): create a what-if branch and make it live.
        result = await branch.create_branch(frame.get("label", ""), frame.get("fromEventId") or None)
        if result.get("ok"):
            conn.emit(events.custom("branch_changed", {
                "activeBranchId": result.get("branchId"), "created": True, "label": result.get("label"),
            }))
    elif kind == "switch_branch":
        # Instant branch switch (no model turn) — pure view/state change.
        result = await branch.switch_branch(frame.get("branchId", ""))
        if result.get("ok"):
            conn.emit(events.custom("branch_changed", {"activeBranchId": frame.get("branchId")}))
    elif kind == "resume":
        logger.info("resume frame received (Phase 5 not yet implemented)")
    else:
        logger.warning("unknown frame type: %s", kind)


async def _on_hello(frame: dict, conn: Connection) -> None:
    requested_id = frame.get("worldId") or "world_default"
    store = WorldStore(requested_id)
    store.load()
    # The world id is server-authoritative: load() reconciles it to the on-disk world if any.
    canonical_id = store.world_id
    runtime.store = store
    await ensure_session(canonical_id)

    resume_from = frame.get("resumeFromSeq")
    async with store.store_lock:
        snapshot = store.snapshot()
        buffered = store.deltas_since(resume_from) if resume_from is not None else None

    # Tell the client which world id it actually joined (may differ from its requested id).
    conn.emit(events.custom("world_joined", {"worldId": canonical_id}))
    if buffered is not None:
        for s, ops in buffered:
            conn.emit(events.state_delta(ops, seq=s))
    else:
        conn.emit(events.state_snapshot(snapshot))
    conn.emit(events.messages_snapshot([]))


async def _scribe_pass(npc: dict, user_text: str, reply: str, conn: Connection) -> None:
    """Out-of-character bookkeeping pass after an NPC reply (Phase 4 reveal write-back).

    Runs in the same session, inside the turn lock, before ``run_finished``. The scribe model only
    returns a small JSON verdict (which held secrets the reply revealed + an optional timeline
    entry); the WRITE is then applied deterministically in code via ``commit_world_patch``. We do
    not rely on the model to call ``apply_world_patch`` — that proved unreliable (it kept choosing
    "no change"). Its assistant text is captured for parsing but never forwarded to the client.
    """
    if runtime.session is None or runtime.store is None:
        return
    prompt = persona.scribe_prompt(npc, user_text, reply)
    trace(f"scribe_pass START npc={npc.get('id')} reply_len={len(reply)}")
    done = asyncio.Event()
    parts: list[str] = []

    def on_event(event) -> None:
        t = getattr(event, "type", None)
        if SessionEventType is not None and t in (
            SessionEventType.SESSION_IDLE,
            SessionEventType.SESSION_ERROR,
        ):
            done.set()
        elif SessionEventType is not None and t == SessionEventType.ASSISTANT_MESSAGE_DELTA:
            delta = getattr(getattr(event, "data", None), "delta_content", "") or ""
            if delta:
                parts.append(delta)
        # Reasoning/other events are ignored — the scribe communicates only via its JSON verdict.

    unsubscribe = runtime.session.on(on_event)
    try:
        await runtime.session.send(prompt)
        try:
            await asyncio.wait_for(done.wait(), timeout=_TURN_TIMEOUT_S)
        except asyncio.TimeoutError:
            logger.warning("scribe pass timed out for npc %s", npc.get("id"))
            trace(f"scribe_pass TIMEOUT npc={npc.get('id')}")
            return
    finally:
        unsubscribe()

    raw = "".join(parts).strip()
    trace(f"scribe_pass verdict npc={npc.get('id')} raw={raw[:240]!r}")
    parsed = persona.parse_scribe_json(raw)
    if not parsed:
        trace("scribe_pass parse FAILED — no ops")
        return
    ops = persona.build_reveal_ops(npc, parsed)
    if ops:
        trace(f"scribe_pass applying ops={ops}")
        receipt = await commit_world_patch(runtime.store, ops, conn.emit)
        trace(f"scribe_pass commit receipt={receipt}")
    else:
        trace("scribe_pass no-op (nothing to record)")


async def _run_turn(text: str, conn: Connection) -> None:
    if runtime.session is None or not text.strip():
        return

    # Serialize turns (single-player): one turn at a time, even if inputs arrive back-to-back.
    async with conn.turn_lock:
        run_id = events.new_id("run")
        thread_id = runtime.world_id or "world"
        active_persona = runtime.persona
        # Tell the client whether this run is the NPC speaking, so it can route the response.
        conn.emit(events.run_started(thread_id, run_id))
        if active_persona is not None:
            conn.emit(events.custom("run_kind", {
                "runId": run_id, "kind": "npc",
                "npcId": active_persona.get("id"), "npcName": active_persona.get("name"),
            }))

        translator = Translator(conn.emit)
        idle = asyncio.Event()
        reply_parts: list[str] = []

        def on_event(event) -> None:
            t = getattr(event, "type", None)
            if SessionEventType is not None and t == SessionEventType.SESSION_IDLE:
                idle.set()
            elif SessionEventType is not None and t == SessionEventType.SESSION_ERROR:
                message = getattr(getattr(event, "data", None), "message", "session error")
                conn.emit(events.run_error(str(message)))
                idle.set()
            else:
                # Capture the in-character reply so the scribe pass can reason over it.
                if (
                    active_persona is not None
                    and SessionEventType is not None
                    and t == SessionEventType.ASSISTANT_MESSAGE_DELTA
                ):
                    delta = getattr(getattr(event, "data", None), "delta_content", "") or ""
                    if delta:
                        reply_parts.append(delta)
                translator.handle(event)

        unsubscribe = runtime.session.on(on_event)
        try:
            snapshot = runtime.store.snapshot() if runtime.store is not None else {}
            if active_persona is not None:
                # In character: persona wrapper instead of the worldbuilder digest.
                wrapped = persona.wrap_persona_input(active_persona, text)
            else:
                # Prepend a compact world digest so the agent stays consistent.
                wrapped = wrap_turn_input(snapshot, text)
            await runtime.session.send(wrapped)
            # Safety net: if the model never goes idle (stuck/looping), release the turn after a
            # generous timeout rather than wedging the session forever.
            try:
                await asyncio.wait_for(idle.wait(), timeout=_TURN_TIMEOUT_S)
            except asyncio.TimeoutError:
                conn.emit(events.run_error("The agent took too long and the turn was cancelled."))
        finally:
            unsubscribe()

        # Two-phase NPC turn: the persona reply above is pure dialogue. Now run a separate, focused
        # scribe pass that records any genuine reveal (timeline event / revealed secret) back to the
        # world. Keeping bookkeeping out of the roleplay turn makes the write-back reliable. The
        # scribe's text is suppressed — only its state deltas (emitted by the tool handlers) reach
        # the client, landing before run_finished so the UI updates within this run.
        if active_persona is not None:
            reply_text = "".join(reply_parts).strip()
            trace(f"run_turn persona done npc={active_persona.get('id')} reply_len={len(reply_text)}; scribe={'yes' if reply_text else 'skip-empty'}")
            if reply_text:
                await _scribe_pass(active_persona, text, reply_text, conn)

        conn.emit(events.run_finished(thread_id, run_id))

    # After the turn (lock released), auto-render sigils for any new factions.
    if runtime.store is not None:
        await maybe_render_sigils(runtime.store, conn.emit)
