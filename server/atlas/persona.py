"""NPC persona mode (Phase 4, design D6).

For v1 we persona-switch *within the single world session* rather than spawning a child agent.
When a persona is active, the turn input is wrapped so the agent speaks IN CHARACTER as that NPC
— grounded by the world state it already knows — and is instructed to commit any reveal (a
secret spoken aloud, a new fact) back to the world via ``apply_world_patch`` so the DM sees it.
"""

from __future__ import annotations

from typing import Any

from .runtime import runtime


def find_npc(npc_id: str) -> dict[str, Any] | None:
    if runtime.store is None:
        return None
    for n in runtime.store.snapshot().get("npcs", []):
        if n.get("id") == npc_id:
            return n
    return None


def begin(npc_id: str) -> dict[str, Any] | None:
    """Enter persona mode for ``npc_id``. Returns the NPC dict, or None if not found."""
    npc = find_npc(npc_id)
    if npc is not None:
        runtime.persona = npc
    return npc


def end() -> None:
    runtime.persona = None


def is_active() -> bool:
    return runtime.persona is not None


def _npc_context(npc: dict[str, Any]) -> str:
    name = npc.get("name", "this character")
    role = npc.get("role", "")
    faction = npc.get("factionId", "")
    city = npc.get("cityId", "")
    personality = npc.get("personality") or ", ".join(npc.get("traits", []) or []) or "complex"
    goal = npc.get("goal", "")
    knows = npc.get("knows", []) or []
    bits = [f"You ARE {name}."]
    if role:
        bits.append(f"Role: {role}.")
    if city:
        bits.append(f"You live in {city}.")
    if faction:
        bits.append(f"You belong to {faction}.")
    bits.append(f"Personality: {personality}.")
    if goal:
        bits.append(f"Your goal: {goal}.")
    if knows:
        bits.append(f"You privately know: {', '.join(knows)}.")
    return " ".join(bits)


def wrap_persona_input(npc: dict[str, Any], user_text: str) -> str:
    """Wrap a user message so the agent answers in character as ``npc``."""
    ctx = _npc_context(npc)
    npc_id = npc.get("id", "")
    # Known secret ids the agent can mark as revealed.
    knows = npc.get("knows", []) or []
    knows_line = (
        f"Secrets you hold (ids): {', '.join(knows)}. "
        if knows
        else "You hold no catalogued secrets, but may still reveal new facts. "
    )
    return (
        "<persona>\n"
        f"{ctx}\n"
        "Stay fully in character. Reply in first person, in your own voice — do NOT narrate as a "
        "game master, do NOT describe state changes in prose. Keep replies to a few sentences.\n"
        "REVEAL RULE (important): you decide what to reveal — guard your secrets unless the moment "
        "earns it. But IF your reply does reveal a secret, swear an oath, make a decision, form an "
        "alliance, or state a new fact about the world, then you MUST call apply_world_patch IN THE "
        "SAME TURN to record it. Never reveal something in your words without also recording it.\n"
        f"{knows_line}"
        "To record a reveal: add a timeline event "
        '{ "op": "add", "path": "/timeline/-", "value": { "id": "evt_<unique>", "year": <plausible year>, '
        '"title": "<short>", "summary": "<what was revealed/decided>" } }, and if it corresponds to a '
        "known secret id, ALSO mark it revealed e.g. "
        '{ "op": "add", "path": "/secrets/<index>/knownToUsers/-", "value": "player" }.\n'
        f"You are {npc_id}.\n"
        "</persona>\n\n"
        f"The visitor says: {user_text}"
    )
