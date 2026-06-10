"""Per-turn world digest (design §3.3).

Before each ``session.send``, the server prepends a compact, bounded summary of the world — ids,
names, and relationships only, never full prose — so the agent stays internally consistent
without us stuffing the entire (potentially large) document into context. The agent reads full
detail on demand via ``get_world_snapshot`` or ``detailRef`` files.
"""

from __future__ import annotations

from typing import Any

_MAX_TILES_NOTE = 8


def build_digest(world: dict[str, Any]) -> str:
    """Return a short text digest of the current world for the system/turn context."""
    w = world.get("world", {})
    meta = world.get("meta", {})
    cities = world.get("cities", [])
    factions = world.get("factions", [])
    npcs = world.get("npcs", [])
    timeline = world.get("timeline", [])
    tiles = world.get("map", {}).get("tiles", [])

    lines: list[str] = []
    lines.append(
        f"WORLD DIGEST (seq={meta.get('lastPatchSeq', 0)}, branch={meta.get('activeBranchId','main')})"
    )
    name = w.get("name") or "(unnamed)"
    lines.append(f"- World: {name} — genStatus={w.get('genStatus','seeding')}; "
                 f"tone={', '.join(w.get('tone', []) or []) or 'n/a'}")
    if w.get("premise"):
        lines.append(f"  premise: {w['premise']}")

    mp = world.get("map", {})
    lines.append(f"- Map: {mp.get('width',0)}x{mp.get('height',0)} grid, {len(tiles)} tiles painted")

    if cities:
        lines.append("- Cities:")
        for c in cities:
            tile = c.get("tile") or {"x": c.get("x"), "y": c.get("y")}
            lines.append(
                f"  · {c.get('id')} \"{c.get('name','?')}\" @({tile.get('x')},{tile.get('y')}) "
                f"status={c.get('status','?')} faction={c.get('factionId','-')}"
            )
    if factions:
        lines.append("- Factions:")
        for f in factions:
            lines.append(
                f"  · {f.get('id')} \"{f.get('name','?')}\" seat={f.get('seatCityId','-')} "
                f"influence={f.get('influence','-')}"
            )
    if npcs:
        lines.append("- NPCs:")
        for n in npcs:
            lines.append(
                f"  · {n.get('id')} \"{n.get('name','?')}\" "
                f"role={n.get('role','-')} city={n.get('cityId','-')} faction={n.get('factionId','-')}"
            )
    if timeline:
        lines.append("- Timeline:")
        for e in timeline:
            lines.append(f"  · {e.get('id')} y{e.get('year','?')} \"{e.get('title','?')}\"")

    lines.append(
        "Use apply_world_patch for any change. Reference entities by their existing ids. "
        "Call get_world_snapshot if you need full detail."
    )
    return "\n".join(lines)


def wrap_turn_input(world: dict[str, Any], user_text: str) -> str:
    """Prepend the digest to the user's message for a single turn."""
    digest = build_digest(world)
    return f"<world_context>\n{digest}\n</world_context>\n\n{user_text}"
