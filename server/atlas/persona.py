"""NPC persona mode (Phase 4, design D6).

For v1 we persona-switch *within the single world session* rather than spawning a child agent.
When a persona is active, the turn input is wrapped so the agent speaks IN CHARACTER as that NPC
— grounded by the world state it already knows — and is instructed to commit any reveal (a
secret spoken aloud, a new fact) back to the world via ``apply_world_patch`` so the DM sees it.
"""

from __future__ import annotations

import json
import re
import uuid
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


def held_secrets(npc: dict[str, Any]) -> list[dict[str, Any]]:
    """Secrets this NPC could reveal: those listing them in ``holders`` or in the NPC's ``knows``."""
    if runtime.store is None:
        return []
    npc_id = npc.get("id", "")
    knows = set(npc.get("knows", []) or [])
    out: list[dict[str, Any]] = []
    for s in runtime.store.snapshot().get("secrets", []) or []:
        holders = s.get("holders", []) or []
        if npc_id in holders or s.get("id") in knows:
            out.append(s)
    return out


def scribe_prompt(npc: dict[str, Any], user_text: str, reply: str) -> str:
    """Classification prompt for the bookkeeping pass — the model returns JSON, not a tool call.

    We deliberately do NOT ask the model to call ``apply_world_patch`` here: in practice it too
    often takes the easy "no change" path or emits malformed ops. Instead it makes a small, reliable
    JSON judgment (which held secrets the reply revealed, plus an optional timeline entry) and the
    turn runner applies the patch deterministically via ``commit_world_patch`` (see
    ``build_reveal_ops``). This is what makes secret reveals land in the timeline every time.
    """
    name = npc.get("name", "the character")
    secrets = held_secrets(npc)
    hidden = [s for s in secrets if "player" not in (s.get("knownToUsers") or [])]
    if hidden:
        cand = "\n".join(
            f"  - id={s.get('id')} | \"{s.get('name','')}\" | {s.get('summary','')}" for s in hidden
        )
        cand_block = f"Candidate hidden secrets {name} could reveal:\n{cand}\n"
    else:
        cand_block = f"{name} holds no still-hidden secrets.\n"
    return (
        "[Analysis task. Output JSON only — no prose, no markdown, no code fences.]\n"
        "A character in a collaborative story was asked a question and answered it:\n"
        f"ASKED: \"{user_text}\"\n"
        f"ANSWERED: \"{reply}\"\n\n"
        f"{cand_block}\n"
        "Decide two things:\n"
        "1. Which of the candidate secrets (if any) did the ANSWER reveal the gist of to the "
        "listener — even if spoken poetically, partially, or in metaphor? List their ids.\n"
        "2. Did the ANSWER establish any concrete story development worth logging (the reveal "
        "above, an oath sworn, a succession or leadership decision, an alliance formed or broken, a "
        "betrayal, or a death)? If so, give a short timeline title and a one-sentence summary.\n\n"
        "Respond with EXACTLY this JSON object and nothing else:\n"
        '{"revealed_secret_ids": ["secret_xxx", ...], '
        '"timeline": {"title": "<short>", "summary": "<one sentence>", "year": <int or null>}}\n'
        "Use an empty list and null timeline if nothing was revealed and nothing new happened: "
        '{"revealed_secret_ids": [], "timeline": null}'
    )


def parse_scribe_json(raw: str) -> dict[str, Any] | None:
    """Best-effort parse of the scribe's JSON verdict (tolerates code fences / stray prose)."""
    if not raw:
        return None
    text = raw.strip()
    # Strip ```json ... ``` fences if present.
    text = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.MULTILINE).strip()
    try:
        return json.loads(text)
    except Exception:
        pass
    # Fall back to the first {...} block.
    m = re.search(r"\{.*\}", text, flags=re.DOTALL)
    if m:
        try:
            return json.loads(m.group(0))
        except Exception:
            return None
    return None


def _next_year() -> int:
    snap = runtime.store.snapshot() if runtime.store is not None else {}
    years = [t.get("year") for t in snap.get("timeline", []) or [] if isinstance(t.get("year"), int)]
    return (max(years) + 1) if years else 1


def build_reveal_ops(npc: dict[str, Any], parsed: dict[str, Any]) -> list[dict]:
    """Turn the scribe's JSON verdict into RFC-6902 ops (reveal secrets + append a timeline event).

    Guarantees a timeline entry whenever a secret is actually revealed, so reveals always surface in
    the UI even if the model omitted an explicit timeline suggestion.
    """
    if runtime.store is None or not isinstance(parsed, dict):
        return []
    snap = runtime.store.snapshot()
    secrets = snap.get("secrets", []) or []
    index_of = {s.get("id"): i for i, s in enumerate(secrets)}
    holdable = {s.get("id") for s in held_secrets(npc)}

    ops: list[dict] = []
    revealed: list[dict[str, Any]] = []
    for sid in parsed.get("revealed_secret_ids", []) or []:
        if sid not in index_of or sid not in holdable:
            continue
        idx = index_of[sid]
        known = list(secrets[idx].get("knownToUsers") or [])
        if "player" in known:
            continue  # already revealed — skip
        known.append("player")
        ops.append({"op": "add", "path": f"/secrets/{idx}/knownToUsers", "value": known})
        revealed.append(secrets[idx])

    name = npc.get("name", "Someone")
    tl = parsed.get("timeline")
    if isinstance(tl, dict) and tl.get("title"):
        year = tl.get("year")
        if not isinstance(year, int):
            year = _next_year()
        ops.append({"op": "add", "path": "/timeline/-", "value": {
            "id": f"evt_{uuid.uuid4().hex[:8]}",
            "year": year,
            "title": str(tl.get("title"))[:80],
            "summary": str(tl.get("summary") or "")[:240],
        }})
    elif revealed:
        # A secret was revealed but the model gave no timeline entry — synthesize one so it shows.
        s = revealed[0]
        ops.append({"op": "add", "path": "/timeline/-", "value": {
            "id": f"evt_{uuid.uuid4().hex[:8]}",
            "year": _next_year(),
            "title": f"{name} reveals: {s.get('name', 'a hidden truth')}"[:80],
            "summary": str(s.get("summary") or "")[:240],
        }})
    return ops
