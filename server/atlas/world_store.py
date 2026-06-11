"""WorldStore — the in-memory authority for one world, mirrored to ``$HOME/world.json``.

Single-player, one world per VM (== one hosted-agent session). The store holds the world dict,
the monotonic ``lastPatchSeq``, and a small ring buffer of recent ``(seq, ops)`` deltas so a
reconnecting client can replay instead of re-snapshotting. All mutations go through
``apply()`` under ``store_lock`` (see ``commit.py`` for the single-writer wrapper).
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


def _default_world_path() -> pathlib.Path:
    home = os.environ.get("HOME", "/home")
    return pathlib.Path(home) / "world.json"


class WorldStore:
    def __init__(self, world_id: str, path: pathlib.Path | None = None) -> None:
        self.world_id = world_id
        self.path = path or _default_world_path()
        self.store_lock = asyncio.Lock()
        self._world: dict[str, Any] = empty_world(world_id)
        self._ring: collections.deque[tuple[int, list[dict]]] = collections.deque(maxlen=_RING_SIZE)

    # ── persistence ──────────────────────────────────────────────────────────
    def load(self) -> None:
        """Load ``world.json`` from the session disk if present (durable per session).

        The world id is server/VM-authoritative: if a world already exists on disk, its embedded
        id wins and ``self.world_id`` is reconciled to it (so the client adopts the canonical id
        rather than its own local guess).
        """
        if self.path.exists():
            try:
                self._world = json.loads(self.path.read_text(encoding="utf-8"))
                loaded_id = self._world.get("world", {}).get("id")
                if loaded_id:
                    self.world_id = loaded_id
            except (json.JSONDecodeError, OSError):
                self._world = empty_world(self.world_id)

    def _persist(self) -> None:
        tmp = self.path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self._world, ensure_ascii=False), encoding="utf-8")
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
        """Return buffered deltas with ``s > seq`` in order, or None if ``seq`` is too old."""
        if not self._ring or self._ring[0][0] > seq + 1:
            return None
        return [(s, ops) for (s, ops) in self._ring if s > seq]

    # ── mutation (single entry point; callers hold logic in commit.py) ────────
    def apply(self, ops: list[dict], allow_meta: bool = False) -> tuple[int, list[dict]]:
        """Validate + apply RFC-6902 ops, bump seq/hash, persist, buffer.

        Returns ``(seq, effective_ops)`` where ``effective_ops`` is the caller's ops plus the
        server-owned ``meta`` updates, so the emitted delta is self-describing and the client's
        ``meta.lastPatchSeq`` / ``worldHash`` stay in sync. Caller holds ``store_lock``.

        ``allow_meta`` permits trusted server commits to write ``/meta`` (branch switching).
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
