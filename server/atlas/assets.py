"""Async asset worker — procedural sigil generation (design §8).

When the agent creates a faction, the server auto-renders a heraldic **sigil** for it as a
two-phase async asset:

  1. a ``pending`` asset is committed (the faction card shows a pulsing placeholder),
  2. a background ``asyncio`` task renders an SVG (deterministically, from the faction's
     identity — no model call, so it never contends with the live turn), streaming
     ``ACTIVITY`` status, then
  3. commits the ``ready`` asset through the single writer, wrapped in its own synthetic
     AG-UI run so the late ``STATE_DELTA`` has a well-defined lifecycle.

Rendering procedurally keeps v1 simple and conflict-free; swapping in a model/image endpoint
later only changes ``_render_svg``.
"""

from __future__ import annotations

import asyncio
import hashlib
from typing import Any, Callable

from .agui import events
from .commit import commit_world_patch
from .world_store import WorldStore

_RENDER_DELAY_S = 1.4  # make the pending→ready transition visible


def _palette(seed: str) -> tuple[str, str, str]:
    h = hashlib.sha256(seed.encode("utf-8")).hexdigest()
    hue = int(h[:2], 16) * 360 // 255
    hue2 = (hue + 150) % 360
    return (f"hsl({hue} 55% 42%)", f"hsl({hue2} 60% 55%)", "#f8fafc")


def _render_svg(name: str) -> str:
    """A small, deterministic heraldic sigil for a faction name."""
    primary, accent, ink = _palette(name)
    initial = next((c for c in name if c.isalpha()), "?").upper()
    h = hashlib.sha256(name.encode("utf-8")).hexdigest()
    motif = int(h[2:4], 16) % 3  # 0 star, 1 chevron, 2 ring
    if motif == 0:
        sym = '<polygon points="32,12 38,26 53,26 41,35 45,50 32,41 19,50 23,35 11,26 26,26" fill="{accent}"/>'
    elif motif == 1:
        sym = '<path d="M14 44 L32 20 L50 44 L42 44 L32 30 L22 44 Z" fill="{accent}"/>'
    else:
        sym = '<circle cx="32" cy="32" r="13" fill="none" stroke="{accent}" stroke-width="5"/>'
    sym = sym.format(accent=accent)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">'
        f'<path d="M8 8 H56 V40 Q56 56 32 60 Q8 56 8 40 Z" fill="{primary}" stroke="{ink}" stroke-width="2"/>'
        f"{sym}"
        f'<text x="32" y="30" font-family="Georgia, serif" font-size="16" font-weight="700" '
        f'fill="{ink}" text-anchor="middle" dominant-baseline="middle">{initial}</text>'
        f"</svg>"
    )


def _factions_needing_sigils(world: dict[str, Any]) -> list[dict]:
    have = {
        a.get("ownerId")
        for a in world.get("assets", [])
        if a.get("kind") == "sigil"
    }
    return [f for f in world.get("factions", []) if f.get("id") and f["id"] not in have]


async def maybe_render_sigils(store: WorldStore, emit: Callable[[dict], None]) -> None:
    """Scan for factions lacking a sigil and kick off a render job for each."""
    snapshot = store.snapshot()
    pending = _factions_needing_sigils(snapshot)
    for faction in pending:
        fid = faction["id"]
        job_id = events.new_id("job")
        asset_id = f"asset_sigil_{fid}"
        # 1. commit the pending asset so the card shows a placeholder immediately
        await commit_world_patch(
            store,
            [{"op": "add", "path": "/assets/-", "value": {
                "id": asset_id, "kind": "sigil", "ownerId": fid,
                "status": "pending", "ref": None, "jobId": job_id,
            }}],
            emit,
        )
        asyncio.create_task(_render_job(store, emit, faction.get("name") or fid, asset_id, job_id))


async def _asset_index(store: WorldStore, asset_id: str) -> int | None:
    assets = store.snapshot().get("assets", [])
    for i, a in enumerate(assets):
        if a.get("id") == asset_id:
            return i
    return None


async def _render_job(
    store: WorldStore, emit: Callable[[dict], None], name: str, asset_id: str, job_id: str
) -> None:
    """Background render of one sigil, wrapped in a synthetic AG-UI run."""
    run_id = f"asset:{job_id}"
    activity_id = events.new_id("act")
    emit(events.run_started("asset", run_id))
    emit(events.activity_snapshot(activity_id, "ASSET",
                                  {"status": "rendering", "label": f"rendering {name} sigil"}))
    try:
        await asyncio.sleep(_RENDER_DELAY_S)
        svg = _render_svg(name)
        idx = await _asset_index(store, asset_id)
        if idx is None:
            emit(events.run_finished("asset", run_id))
            return
        await commit_world_patch(
            store,
            [
                {"op": "replace", "path": f"/assets/{idx}/status", "value": "ready"},
                {"op": "replace", "path": f"/assets/{idx}/ref", "value": svg},
            ],
            emit,
        )
        emit(events.activity_delta(activity_id, "ASSET",
                                   [{"op": "replace", "path": "/status", "value": "done"},
                                    {"op": "replace", "path": "/label", "value": f"{name} sigil"}]))
    except Exception as exc:  # pragma: no cover
        idx = await _asset_index(store, asset_id)
        if idx is not None:
            await commit_world_patch(
                store, [{"op": "replace", "path": f"/assets/{idx}/status", "value": "failed"}], emit
            )
        emit(events.activity_delta(activity_id, "ASSET",
                                   [{"op": "replace", "path": "/status", "value": "done"},
                                    {"op": "replace", "path": "/label", "value": f"{name} sigil failed"}]))
        _ = exc
    finally:
        emit(events.run_finished("asset", run_id))
