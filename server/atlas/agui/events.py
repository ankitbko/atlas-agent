"""AG-UI event builders.

Plain-dict builders for the AG-UI events Atlas emits (design §4.2/§4.5). They are serialized to
JSON and pushed over the ``/invocations_ws`` WebSocket; the browser's custom ``@ag-ui/client``
transport interprets them. Field names follow the AG-UI spec; swapping in the official
``ag-ui`` Python encoder later is a drop-in change behind these helpers.
"""

from __future__ import annotations

import time
import uuid
from typing import Any


def _id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def _evt(type_: str, **fields: Any) -> dict[str, Any]:
    evt: dict[str, Any] = {"type": type_, "timestamp": int(time.time() * 1000)}
    evt.update({k: v for k, v in fields.items() if v is not None})
    return evt


# ── lifecycle ────────────────────────────────────────────────────────────────
def run_started(thread_id: str, run_id: str) -> dict:
    return _evt("RUN_STARTED", threadId=thread_id, runId=run_id)


def run_finished(thread_id: str, run_id: str, outcome: dict | None = None) -> dict:
    return _evt("RUN_FINISHED", threadId=thread_id, runId=run_id,
                outcome=outcome or {"type": "success"})


def run_error(message: str, code: str | None = None) -> dict:
    return _evt("RUN_ERROR", message=message, code=code)


def step_started(name: str) -> dict:
    return _evt("STEP_STARTED", stepName=name)


def step_finished(name: str) -> dict:
    return _evt("STEP_FINISHED", stepName=name)


# ── text + reasoning ───────────────────────────────────────────────────────--
def text_chunk(message_id: str, delta: str, role: str = "assistant") -> dict:
    return _evt("TEXT_MESSAGE_CHUNK", messageId=message_id, role=role, delta=delta)


def reasoning_chunk(message_id: str, delta: str) -> dict:
    return _evt("REASONING_MESSAGE_CHUNK", messageId=message_id, role="reasoning", delta=delta)


# ── state ──────────────────────────────────────────────────────────────────--
def state_snapshot(snapshot: dict) -> dict:
    return _evt("STATE_SNAPSHOT", snapshot=snapshot)


def state_delta(ops: list[dict], seq: int | None = None) -> dict:
    return _evt("STATE_DELTA", delta=ops, seq=seq)


def messages_snapshot(messages: list[dict]) -> dict:
    return _evt("MESSAGES_SNAPSHOT", messages=messages)


# ── activity (frontend-only, never sent to the model) ─────────────────────────
def activity_delta(message_id: str, activity_type: str, patch: list[dict]) -> dict:
    return _evt("ACTIVITY_DELTA", messageId=message_id, activityType=activity_type, patch=patch)


def activity_snapshot(message_id: str, activity_type: str, content: dict) -> dict:
    return _evt("ACTIVITY_SNAPSHOT", messageId=message_id, activityType=activity_type,
                content=content)


# ── tool calls (frontend/UI tools + HITL) ─────────────────────────────────────
def tool_call_start(tool_call_id: str, name: str, parent_message_id: str | None = None) -> dict:
    return _evt("TOOL_CALL_START", toolCallId=tool_call_id, toolCallName=name,
                parentMessageId=parent_message_id)


def tool_call_args(tool_call_id: str, delta: str) -> dict:
    return _evt("TOOL_CALL_ARGS", toolCallId=tool_call_id, delta=delta)


def tool_call_end(tool_call_id: str) -> dict:
    return _evt("TOOL_CALL_END", toolCallId=tool_call_id)


def tool_call_result(tool_call_id: str, content: str, message_id: str | None = None) -> dict:
    return _evt("TOOL_CALL_RESULT", toolCallId=tool_call_id,
                messageId=message_id or _id("msg"), content=content, role="tool")


# ── special ───────────────────────────────────────────────────────────────────
def custom(name: str, value: Any) -> dict:
    return _evt("CUSTOM", name=name, value=value)


new_id = _id
