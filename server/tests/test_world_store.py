"""Phase 0 core tests: world store + single-writer commit (no SDK required)."""

import asyncio
import os
import tempfile

import pytest

os.environ.setdefault("HOME", tempfile.mkdtemp())

from atlas import commit  # noqa: E402
from atlas.schema import compute_world_hash, empty_world  # noqa: E402
from atlas.world_store import WorldStore  # noqa: E402


def test_empty_world_has_hash_and_seq_zero():
    w = empty_world("world_x")
    assert w["meta"]["lastPatchSeq"] == 0
    assert w["meta"]["worldHash"].startswith("sha256:")
    assert w["world"]["id"] == "world_x"


def test_hash_excludes_hash_field():
    w = empty_world("world_x")
    h1 = compute_world_hash(w)
    w["meta"]["worldHash"] = "tampered"
    assert compute_world_hash(w) == h1


def _store(tmp_path, world_id="world_t"):
    return WorldStore(world_id, path=tmp_path / "world.json")


def test_commit_applies_bumps_seq_and_emits(tmp_path):
    store = _store(tmp_path)
    emitted = []
    receipt = asyncio.run(
        commit.commit_world_patch(
            store,
            [
                {"op": "replace", "path": "/world/name", "value": "Saltspire"},
                {"op": "add", "path": "/map/tiles/-", "value": {"x": 0, "y": 0, "biome": "ocean"}},
            ],
            emitted.append,
        )
    )
    assert receipt["ok"] is True
    assert receipt["seq"] == 1
    assert store.snapshot()["world"]["name"] == "Saltspire"
    assert emitted[0]["type"] == "STATE_DELTA"
    assert emitted[0]["seq"] == 1
    # the emitted delta is self-describing: it carries the meta seq/hash bump
    paths = [op["path"] for op in emitted[0]["delta"]]
    assert "/meta/lastPatchSeq" in paths and "/meta/worldHash" in paths


def test_invalid_patch_is_rejected_without_mutating(tmp_path):
    store = _store(tmp_path)
    emitted = []
    # writing to server-owned /meta must fail and not change state
    receipt = asyncio.run(
        commit.commit_world_patch(
            store, [{"op": "replace", "path": "/meta/lastPatchSeq", "value": 99}], emitted.append
        )
    )
    assert receipt["ok"] is False
    assert "meta" in receipt["error"]
    assert store.seq == 0
    assert emitted == []


def test_unknown_root_rejected(tmp_path):
    store = _store(tmp_path)
    receipt = asyncio.run(
        commit.commit_world_patch(store, [{"op": "add", "path": "/bogus/-", "value": 1}], lambda e: None)
    )
    assert receipt["ok"] is False and store.seq == 0


def test_seq_monotonic_and_ring_replay(tmp_path):
    store = _store(tmp_path)
    emitted = []

    async def go():
        await commit.commit_world_patch(
            store, [{"op": "add", "path": "/map/tiles/-", "value": {"x": 0, "y": 0, "biome": "a"}}], emitted.append
        )
        await commit.commit_world_patch(
            store, [{"op": "add", "path": "/map/tiles/-", "value": {"x": 1, "y": 0, "biome": "b"}}], emitted.append
        )

    asyncio.run(go())
    assert store.seq == 2
    assert [s for s, _ in store.deltas_since(0)] == [1, 2]
    assert [s for s, _ in store.deltas_since(1)] == [2]


def test_persistence_roundtrip(tmp_path):
    store = _store(tmp_path)
    asyncio.run(
        commit.commit_world_patch(
            store, [{"op": "replace", "path": "/world/name", "value": "Persisted"}], lambda e: None
        )
    )
    reloaded = WorldStore("world_t", path=tmp_path / "world.json")
    reloaded.load()
    assert reloaded.snapshot()["world"]["name"] == "Persisted"
    assert reloaded.seq == 1
