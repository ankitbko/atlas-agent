"""World export (Phase 6.1) — flatten the live world into a shareable artifact.

Two formats: a human-readable **campaign book** (Markdown) and the raw **JSON** snapshot. Export
always reflects the *active branch* (per-branch copy-on-write divergence), so exporting a what-if
yields that alternate history. Delivered to the browser via an ``export_ready`` custom event; both
a model tool and a UI control frame drive it.
"""

from __future__ import annotations

import json
import re
from typing import Any

from .runtime import runtime


def _txt(v: Any) -> str:
    """Render an agent-supplied value (which may be a dict/list) as a short string."""
    if v is None:
        return ""
    if isinstance(v, (str, int, float, bool)):
        return str(v)
    if isinstance(v, dict):
        for k in ("text", "label", "name", "title", "summary", "value"):
            if isinstance(v.get(k), str):
                return v[k]
        return json.dumps(v, ensure_ascii=False)
    if isinstance(v, list):
        return ", ".join(_txt(x) for x in v if x is not None)
    return str(v)


def _slug(s: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", (s or "").strip().lower()).strip("-")
    return s or "atlas-world"


def _name_maps(world: dict) -> tuple[dict, dict, dict]:
    cities = {c.get("id"): _txt(c.get("name")) or c.get("id") for c in world.get("cities", []) or []}
    factions = {f.get("id"): _txt(f.get("name")) or f.get("id") for f in world.get("factions", []) or []}
    npcs = {n.get("id"): _txt(n.get("name")) or n.get("id") for n in world.get("npcs", []) or []}
    return cities, factions, npcs


def build_markdown(world: dict) -> str:
    info = world.get("world", {}) or {}
    cities = world.get("cities", []) or []
    factions = world.get("factions", []) or []
    npcs = world.get("npcs", []) or []
    timeline = world.get("timeline", []) or []
    secrets = world.get("secrets", []) or []
    meta = world.get("meta", {}) or {}
    branches = world.get("branches", []) or []
    cmap, fmap, _ = _name_maps(world)

    active = meta.get("activeBranchId", "main")
    branch_label = next((b.get("label") for b in branches if b.get("id") == active), active)

    out: list[str] = []
    title = _txt(info.get("name")) or "An Unnamed World"
    out.append(f"# {title}")
    out.append("")
    if info.get("premise"):
        out.append(f"> {_txt(info.get('premise'))}")
        out.append("")
    meta_bits = []
    if info.get("tone"):
        meta_bits.append(f"**Tone:** {_txt(info.get('tone'))}")
    if info.get("ageInYears"):
        meta_bits.append(f"**Age:** {info.get('ageInYears')} years")
    if active != "main":
        meta_bits.append(f"**Timeline:** ⑂ what-if — *{_txt(branch_label)}*")
    else:
        meta_bits.append("**Timeline:** 📖 Canon")
    if meta_bits:
        out.append("  ·  ".join(meta_bits))
        out.append("")

    # Factions
    if factions:
        out.append("## Factions")
        out.append("")
        for f in factions:
            out.append(f"### {_txt(f.get('name')) or f.get('id')}")
            line = []
            if f.get("type"):
                line.append(_txt(f.get("type")))
            if f.get("seatCityId"):
                line.append(f"seat of power: {cmap.get(f.get('seatCityId'), f.get('seatCityId'))}")
            if line:
                out.append(f"*{' · '.join(line)}*")
            if f.get("summary"):
                out.append("")
                out.append(_txt(f.get("summary")))
            goals = f.get("goals") or f.get("values")
            if goals:
                out.append("")
                out.append(f"- **Drives:** {_txt(goals)}")
            if f.get("atWarWith"):
                names = ", ".join(fmap.get(x, str(x)) for x in (f.get("atWarWith") or []))
                out.append(f"- **At war with:** {names}")
            if f.get("alliesWith"):
                names = ", ".join(fmap.get(x, str(x)) for x in (f.get("alliesWith") or []))
                out.append(f"- **Allied with:** {names}")
            holds = [cmap[cid] for cid, c in ((c.get("id"), c) for c in cities)
                     if c.get("factionId") == f.get("id") and cid in cmap]
            if holds:
                out.append(f"- **Holds:** {', '.join(holds)}")
            out.append("")

    # Cities
    if cities:
        out.append("## Cities & Strongholds")
        out.append("")
        for c in cities:
            bits = []
            if c.get("status"):
                bits.append(f"*{_txt(c.get('status'))}*")
            if c.get("factionId") in fmap:
                bits.append(fmap[c["factionId"]])
            if c.get("population"):
                bits.append(f"pop. {c.get('population')}")
            suffix = f" — {' · '.join(bits)}" if bits else ""
            out.append(f"- **{_txt(c.get('name')) or c.get('id')}**{suffix}")
            if c.get("summary"):
                out.append(f"  {_txt(c.get('summary'))}")
        out.append("")

    # NPCs
    if npcs:
        out.append("## Dramatis Personae")
        out.append("")
        for n in npcs:
            bits = []
            if n.get("role"):
                bits.append(_txt(n.get("role")))
            if n.get("cityId") in cmap:
                bits.append(f"of {cmap[n['cityId']]}")
            head = f"**{_txt(n.get('name')) or n.get('id')}**"
            if bits:
                head += f" — {' · '.join(bits)}"
            out.append(f"- {head}")
            desc = n.get("personality") or n.get("traits")
            if desc:
                out.append(f"  {_txt(desc)}")
            if n.get("goal"):
                out.append(f"  *Goal:* {_txt(n.get('goal'))}")
        out.append("")

    # Chronicle
    if timeline:
        out.append("## Chronicle")
        out.append("")
        for e in sorted(timeline, key=lambda x: (x.get("year") if isinstance(x.get("year"), int) else 0)):
            year = f"Year {e.get('year')}" if e.get("year") is not None else "—"
            tag = " ⑂" if e.get("branchId") and e.get("branchId") != "main" else ""
            out.append(f"- **{year}{tag} — {_txt(e.get('title')) or 'Untitled'}**")
            if e.get("summary"):
                out.append(f"  {_txt(e.get('summary'))}")
        out.append("")

    # Secrets (DM eyes)
    if secrets:
        out.append("## Secrets (Keeper's Eyes Only)")
        out.append("")
        for s in secrets:
            revealed = "player" in (s.get("knownToUsers") or [])
            mark = "🔓 revealed" if revealed else "🔒 hidden"
            out.append(f"- **{_txt(s.get('name')) or s.get('id')}** — _{mark}_")
            if s.get("summary"):
                out.append(f"  {_txt(s.get('summary'))}")
            if s.get("threat"):
                out.append(f"  *Threat:* {_txt(s.get('threat'))}")
        out.append("")

    out.append("---")
    out.append(f"*Exported from Atlas · world `{info.get('id','?')}` · branch `{active}` · "
               f"seq {meta.get('lastPatchSeq', 0)}.*")
    return "\n".join(out).rstrip() + "\n"


def export_world(fmt: str = "markdown") -> dict[str, Any]:
    """Build an export artifact for the active branch. Returns {format, filename, content}."""
    if runtime.store is None:
        return {"ok": False, "error": "no active world"}
    world = runtime.store.snapshot()
    name = _txt(world.get("world", {}).get("name")) or world.get("world", {}).get("id") or "atlas-world"
    base = _slug(name)
    if fmt == "json":
        return {"ok": True, "format": "json", "filename": f"{base}.json",
                "content": json.dumps(world, ensure_ascii=False, indent=2)}
    return {"ok": True, "format": "markdown", "filename": f"{base}-campaign.md",
            "content": build_markdown(world)}
