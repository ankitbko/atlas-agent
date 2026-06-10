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
from ..digest import wrap_turn_input
from .. import persona
from ..runtime import Connection, runtime
from ..session import ensure_session
from ..world_store import WorldStore

try:
    from copilot.generated.session_events import SessionEventType
except Exception:  # pragma: no cover - import guard for non-SDK environments
    SessionEventType = None  # type: ignore

logger = logging.getLogger("atlas.protocol")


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

        def on_event(event) -> None:
            t = getattr(event, "type", None)
            if SessionEventType is not None and t == SessionEventType.SESSION_IDLE:
                idle.set()
            elif SessionEventType is not None and t == SessionEventType.SESSION_ERROR:
                message = getattr(getattr(event, "data", None), "message", "session error")
                conn.emit(events.run_error(str(message)))
                idle.set()
            else:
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
            await idle.wait()
        finally:
            unsubscribe()

        conn.emit(events.run_finished(thread_id, run_id))

    # After the turn (lock released), auto-render sigils for any new factions.
    if runtime.store is not None:
        await maybe_render_sigils(runtime.store, conn.emit)
