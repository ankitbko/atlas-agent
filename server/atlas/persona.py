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
    """Wrap a user message so the agent answers in character as ``npc`` (pure dialogue).

    The persona turn is roleplay only — no bookkeeping. Recording reveals back to the world is
    handled afterwards by a separate, focused scribe pass (see ``scribe_prompt``). Keeping the two
    jobs apart makes the roleplay natural and the state write-back reliable.
    """
    ctx = _npc_context(npc)
    npc_id = npc.get("id", "")
    knows = npc.get("knows", []) or []
    knows_line = f" Secrets you hold: {', '.join(knows)}." if knows else ""
    return (
        "You are roleplaying a character in a collaborative fiction game. Speak as this character.\n"
        f"{ctx}{knows_line}\n"
        "Reply in first person, in your own voice, in a few sentences. You choose what to share — "
        "stay guarded or open up as the character would. Just speak; do not call any tools.\n"
        f"(You are {npc_id}.)\n\n"
        f"They say to you: {user_text}"
    )


def scribe_prompt(npc: dict[str, Any], user_text: str, reply: str) -> str:
    """Bookkeeping pass run after a persona reply: record any genuine reveal to the world.

    This runs OUT of character with a single job, so the model reliably calls ``apply_world_patch``
    when (and only when) the exchange established something new. Its text output is suppressed by
    the turn runner — only its state changes (timeline events, revealed secrets) reach the client.
    """
    name = npc.get("name", "the character")
    npc_id = npc.get("id", "")
    knows = npc.get("knows", []) or []
    knows_line = f"{name}'s known secret ids: {', '.join(knows)}." if knows else "(No tracked secrets for this character.)"
    return (
        "[Story bookkeeping task — NOT roleplay. Be terse and mechanical.]\n"
        f"In the unfolding story, the character {name} ({npc_id}) was asked: \"{user_text}\"\n"
        f"{name} answered: \"{reply}\"\n\n"
        "If this answer establishes something genuinely NEW and concrete in the world — a secret "
        "spoken aloud, an oath sworn, a succession or leadership decision, an alliance formed or "
        "broken, a betrayal, or a death — record it by calling apply_world_patch ONCE: append a "
        'timeline event {"op":"add","path":"/timeline/-","value":{"id":"evt_<unique>","year":<a '
        'plausible year>,"title":"<short title>","summary":"<one sentence>"}}.\n'
        f"{knows_line} If the answer reveals one of those secrets to the player, also mark it known "
        'in the same apply_world_patch call by setting that secret\'s knownToUsers to include '
        '"player" (e.g. {"op":"add","path":"/secrets/<index>/knownToUsers","value":["player"]}).\n'
        "If the answer is only mood, posturing, a refusal, or repeats what is already known, do NOT "
        'call any tool — reply exactly "no change". Never narrate or roleplay here.'
    )
