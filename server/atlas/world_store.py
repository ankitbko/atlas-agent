"""WorldStore — the in-memory authority for one world, mirrored to ``$HOME/world.json``.

Single-player, one world per VM (== one hosted-agent session). The store holds the world dict,
the monotonic ``lastPatchSeq``, and a small ring buffer of recent ``(seq, ops)`` deltas so a
reconnecting client can replay instead of re-snapshotting. All mutations go through
``apply()`` under ``store_lock`` (see ``commit.py`` for the single-writer wrapper).

**Branching (Phase 5, Level A+B — true divergent worlds.)** Each branch owns a full, independent
copy of the mutable world *content* (``CONTENT_KEYS``: world-info, map, cities, factions, npcs,
timeline, secrets, assets). ``self._world`` always holds the **active** branch's full document;
inactive branches' content is kept in ``self._stash``. Forking deep-copies the current content into
a new branch (forward divergence — both share the present, then evolve apart); switching swaps which
content is live. The branch *registry* (``branches[]``) and ``meta`` (activeBranchId / seq / hash)
are global and shared across branches, so ``lastPatchSeq`` stays monotonic. Because a fork/switch
replaces the entire visible world, those ops emit a full ``STATE_SNAPSHOT`` (not a delta) and clear
the ring buffer.
"""

from __future__ import annotations

import asyncio
import collections
import json
import os
import pathlib
from typing import Any

import jsonpatch

from .schema import compute_world_hash, empty_world, validate_patch

_RING_SIZE = 512

# The per-branch (divergent) part of the world. ``branches``/``meta``/``schemaVersion`` are global.
CONTENT_KEYS = ("world", "map", "cities", "factions", "npcs", "timeline", "secrets", "assets")
_DISK_VERSION = 2


def _default_world_path() -> pathlib.Path:
    home = os.environ.get("HOME", "/home")
    return pathlib.Path(home) / "world.json"


class WorldStore:
    def __init__(self, world_id: str, path: pathlib.Path | None = None) -> None:
        self.world_id = world_id
        self.path = path or _default_world_path()
        self.store_lock = asyncio.Lock()
        self._world: dict[str, Any] = empty_world(world_id)
        # Content snapshots for every branch EXCEPT the currently-active one (which lives in
        # ``_world``). Invariant: set(_stash) ∪ {activeBranchId} == set(branch ids).
        self._stash: dict[str, dict[str, Any]] = {}
        self._ring: collections.deque[tuple[int, list[dict]]] = collections.deque(maxlen=_RING_SIZE)

    # ── persistence ──────────────────────────────────────────────────────────
    def load(self) -> None:
        """Load ``world.json`` from the session disk if present (durable per session).

        Supports the v2 on-disk shape ``{_atlas_version, active, stash}`` (per-branch worlds) and
        the legacy shape (a bare world doc). The world id is server/VM-authoritative: a world on
        disk wins and ``self.world_id`` is reconciled to it.
        """
        if not self.path.exists():
            return
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            self._world = empty_world(self.world_id)
            return
        if isinstance(data, dict) and data.get("_atlas_version") == _DISK_VERSION and "active" in data:
            self._world = data["active"]
            self._stash = data.get("stash", {}) or {}
        else:
            # Legacy: the whole file is the (single-branch) world doc.
            self._world = data
            self._stash = {}
        loaded_id = self._world.get("world", {}).get("id")
        if loaded_id:
            self.world_id = loaded_id

    def _persist(self) -> None:
        payload = {"_atlas_version": _DISK_VERSION, "active": self._world, "stash": self._stash}
        tmp = self.path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self.path)

    # ── reads ────────────────────────────────────────────────────────────────
    def snapshot(self) -> dict[str, Any]:
        return json.loads(json.dumps(self._world))

    @property
    def seq(self) -> int:
        return int(self._world["meta"]["lastPatchSeq"])

    @property
    def world_hash(self) -> str:
        return str(self._world["meta"]["worldHash"])

    @property
    def active_branch_id(self) -> str:
        return str(self._world.get("meta", {}).get("activeBranchId", "main"))

    def branch_ids(self) -> set[str]:
        return {b.get("id") for b in self._world.get("branches", []) or [] if b.get("id")}

    def deltas_since(self, seq: int) -> list[tuple[int, list[dict]]] | None:
        """Buffered deltas with ``s > seq`` in order, or None if a full snapshot is needed.

        - ``seq == cur``: client already in sync → ``[]`` (no replay needed), even with an empty ring.
        - ``seq > cur``: client is somehow ahead → None (caller sends a snapshot to re-baseline).
        - ``seq < cur``: replay from the ring, or None if the gap predates the ring (gap → snapshot).
        """
        cur = self.seq
        if seq == cur:
            return []
        if seq > cur:
            return None
        if not self._ring or self._ring[0][0] > seq + 1:
            return None
        return [(s, ops) for (s, ops) in self._ring if s > seq]

    # ── branch content helpers ────────────────────────────────────────────────
    def _extract_content(self) -> dict[str, Any]:
        """Deep-copy the active branch's divergent content (for stashing)."""
        return {k: json.loads(json.dumps(self._world.get(k))) for k in CONTENT_KEYS}

    def _load_content(self, content: dict[str, Any]) -> None:
        for k in CONTENT_KEYS:
            if k in content:
                self._world[k] = json.loads(json.dumps(content[k]))

    def _bump(self) -> int:
        """Bump seq + recompute hash + persist + clear ring (used by branch swaps)."""
        seq = self.seq + 1
        self._world["meta"]["lastPatchSeq"] = seq
        self._world["meta"]["worldHash"] = compute_world_hash(self._world)
        self._persist()
        # A branch swap replaces the whole visible world; buffered deltas no longer apply, so any
        # post-swap reconnect must fall back to a full STATE_SNAPSHOT.
        self._ring.clear()
        return seq

    def _truncate_timeline_at(self, event_id: str) -> None:
        """Keep only timeline events up to and including ``event_id`` (active branch).

        Ordering is chronological by ``year`` with the array insertion index as a deterministic
        tiebreaker — so multiple events in the same year are handled unambiguously (year alone is
        NOT a valid key). No-op if ``event_id`` is unknown.
        """
        tl = self._world.get("timeline", []) or []
        target_idx = next((i for i, e in enumerate(tl) if e.get("id") == event_id), None)
        if target_idx is None:
            return

        def key(i: int) -> tuple[int, int]:
            y = tl[i].get("year")
            return (y if isinstance(y, int) else 0, i)

        cutoff = key(target_idx)
        self._world["timeline"] = [e for i, e in enumerate(tl) if key(i) <= cutoff]

    def create_branch(self, branch_id: str, label: str, from_event_id: str | None = None) -> int:
        """Fork a new branch from the active branch (copy-on-write) and make it live.

        The new branch starts as a deep copy of the current content. If ``from_event_id`` is given,
        the new branch's *timeline* is truncated to events at or before that event (a "what-if from
        this moment"), while canon retains its full timeline. Non-timeline state (cities/factions/
        npcs) reflects the present — a full historical rewind would require event-sourcing.
        Caller holds ``store_lock``.
        """
        parent = self.active_branch_id
        self._world.setdefault("branches", []).append({
            "id": branch_id, "label": label or "What-if", "parentBranchId": parent,
            **({"forkedFromEventId": from_event_id} if from_event_id else {}),
        })
        # Preserve the parent's FULL content under its id; the live content becomes the new branch's.
        self._stash[parent] = self._extract_content()
        self._world["meta"]["activeBranchId"] = branch_id
        if from_event_id:
            self._truncate_timeline_at(from_event_id)
        return self._bump()

    def set_active_branch(self, branch_id: str) -> int:
        """Swap which branch's content is live. Caller holds ``store_lock``."""
        active = self.active_branch_id
        if branch_id == active:
            return self.seq
        self._stash[active] = self._extract_content()
        if branch_id in self._stash:
            self._load_content(self._stash.pop(branch_id))
        self._world["meta"]["activeBranchId"] = branch_id
        return self._bump()

    # ── mutation (single entry point; callers hold logic in commit.py) ────────
    def apply(self, ops: list[dict], allow_meta: bool = False) -> tuple[int, list[dict]]:
        """Validate + apply RFC-6902 ops, bump seq/hash, persist, buffer.

        Returns ``(seq, effective_ops)`` where ``effective_ops`` is the caller's ops plus the
        server-owned ``meta`` updates, so the emitted delta is self-describing and the client's
        ``meta.lastPatchSeq`` / ``worldHash`` stay in sync. Caller holds ``store_lock``.

        Ops target the **active branch's** content (``self._world``), so writes never bleed across
        branches. ``allow_meta`` permits trusted server commits to write ``/meta``.
        """
        validate_patch(ops, allow_meta=allow_meta)
        self._world = jsonpatch.JsonPatch(ops).apply(self._world, in_place=False)
        seq = self.seq + 1
        self._world["meta"]["lastPatchSeq"] = seq
        self._world["meta"]["worldHash"] = compute_world_hash(self._world)
        self._persist()
        effective = list(ops) + [
            {"op": "replace", "path": "/meta/lastPatchSeq", "value": seq},
            {"op": "replace", "path": "/meta/worldHash", "value": self.world_hash},
        ]
        self._ring.append((seq, effective))
        return seq, effective
