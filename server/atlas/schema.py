"""World schema and patch validation (Phase 1).

The canonical world document lives at ``$HOME/world.json`` and is mirrored in memory by
``WorldStore``. This module defines:

- the Pydantic ``World`` model (the *shape* the agent should converge on),
- ``empty_world`` / ``compute_world_hash`` (used by the store), and
- ``validate_patch`` — a permissive structural guard for incoming RFC-6902 ops that rejects
  obviously-bad operations (unknown op, missing path, writes to ``/meta`` or ``/schemaVersion``)
  while staying tolerant of the model enriching entities with new descriptive fields.

The model is intentionally lenient (``extra="allow"``) so the agent can add flavour fields
(``region``, ``landmark``, ``goals`` …) without us chasing the schema every turn. The hard
invariants we enforce are: stable top-level structure, server-owned ``meta``, and well-formed
patch ops.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

SCHEMA_VERSION = 1

# Top-level containers the agent may patch. ``meta`` and ``schemaVersion`` are server-owned.
_MUTABLE_ROOTS = {
    "world",
    "map",
    "cities",
    "factions",
    "npcs",
    "timeline",
    "secrets",
    "branches",
    "assets",
}
_PROTECTED_ROOTS = {"meta", "schemaVersion"}
_VALID_OPS = {"add", "remove", "replace", "move", "copy", "test"}


# ── Pydantic model (lenient; describes the intended shape) ────────────────────
class _Base(BaseModel):
    model_config = ConfigDict(extra="allow")


class Tile(_Base):
    x: int
    y: int
    biome: str = ""


class WorldMeta(_Base):
    activeBranchId: str = "main"
    lastPatchSeq: int = 0
    worldHash: str = ""


class WorldInfo(_Base):
    id: str
    name: str = ""
    premise: str = ""
    ageInYears: int = 0
    tone: list[str] = Field(default_factory=list)
    genStatus: Literal["seeding", "ready", "simulating"] = "seeding"


class MapData(_Base):
    width: int = 0
    height: int = 0
    tiles: list[Tile] = Field(default_factory=list)


class Branch(_Base):
    id: str
    label: str = ""
    parentBranchId: str | None = None


class World(_Base):
    schemaVersion: int = SCHEMA_VERSION
    world: WorldInfo
    map: MapData = Field(default_factory=MapData)
    cities: list[dict[str, Any]] = Field(default_factory=list)
    factions: list[dict[str, Any]] = Field(default_factory=list)
    npcs: list[dict[str, Any]] = Field(default_factory=list)
    timeline: list[dict[str, Any]] = Field(default_factory=list)
    secrets: list[dict[str, Any]] = Field(default_factory=list)
    branches: list[Branch] = Field(default_factory=list)
    assets: list[dict[str, Any]] = Field(default_factory=list)
    meta: WorldMeta = Field(default_factory=WorldMeta)


# ── factory + hash ────────────────────────────────────────────────────────────
def empty_world(world_id: str, premise: str = "") -> dict[str, Any]:
    """Return a fresh, empty world document keyed by ``world_id`` (== session id)."""
    world = {
        "schemaVersion": SCHEMA_VERSION,
        "world": {
            "id": world_id,
            "name": "",
            "premise": premise,
            "ageInYears": 0,
            "tone": [],
            "genStatus": "seeding",
        },
        "map": {"width": 0, "height": 0, "tiles": []},
        "cities": [],
        "factions": [],
        "npcs": [],
        "timeline": [],
        "secrets": [],
        "branches": [{"id": "main", "label": "Canon", "parentBranchId": None}],
        "assets": [],
        "meta": {"activeBranchId": "main", "lastPatchSeq": 0, "worldHash": ""},
    }
    world["meta"]["worldHash"] = compute_world_hash(world)
    return world


def compute_world_hash(world: dict[str, Any]) -> str:
    """Deterministic content hash of the world, excluding the hash field itself."""
    clone = json.loads(json.dumps(world, sort_keys=True))
    clone.get("meta", {}).pop("worldHash", None)
    digest = hashlib.sha256(json.dumps(clone, sort_keys=True).encode("utf-8")).hexdigest()
    return f"sha256:{digest}"


# ── patch validation ──────────────────────────────────────────────────────────
class PatchError(ValueError):
    """Raised when an incoming patch op is structurally invalid."""


def _root_of(path: str) -> str:
    # "/cities/2/status" -> "cities"; "/map/tiles/-" -> "map"
    return path.lstrip("/").split("/", 1)[0] if path and path != "/" else ""


def validate_patch(ops: Any, allow_meta: bool = False) -> list[dict]:
    """Validate a list of RFC-6902 ops. Returns the ops unchanged or raises ``PatchError``.

    ``meta`` and ``schemaVersion`` are server-owned and rejected for model-driven patches. Set
    ``allow_meta=True`` for trusted server-side commits (e.g. branch switching writes
    ``/meta/activeBranchId``) — ``schemaVersion`` stays read-only either way.
    """
    if not isinstance(ops, list) or not ops:
        raise PatchError("patch must be a non-empty list of operations")

    protected = _PROTECTED_ROOTS if not allow_meta else {"schemaVersion"}
    mutable = _MUTABLE_ROOTS | ({"meta"} if allow_meta else set())

    for i, op in enumerate(ops):
        if not isinstance(op, dict):
            raise PatchError(f"op[{i}] must be an object")
        kind = op.get("op")
        if kind not in _VALID_OPS:
            raise PatchError(f"op[{i}].op '{kind}' is not a valid RFC-6902 operation")
        path = op.get("path")
        if not isinstance(path, str) or not path.startswith("/"):
            raise PatchError(f"op[{i}].path must be a JSON Pointer string")
        root = _root_of(path)
        if root in protected:
            raise PatchError(f"op[{i}] targets server-owned '/{root}' which is read-only")
        if root not in mutable:
            raise PatchError(f"op[{i}] targets unknown root '/{root}'")
        if kind in ("add", "replace", "test") and "value" not in op:
            raise PatchError(f"op[{i}].{kind} requires a 'value'")
        if kind in ("move", "copy"):
            frm = op.get("from")
            if not isinstance(frm, str) or not frm.startswith("/"):
                raise PatchError(f"op[{i}].{kind} requires a 'from' JSON Pointer")
            if _root_of(frm) in protected:
                raise PatchError(f"op[{i}].{kind} 'from' targets server-owned root")
    return ops
