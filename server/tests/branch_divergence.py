"""Phase 5 Level A+B — per-branch world divergence (offline, no agent needed).

Run with the project venv:  ``.venv/bin/python tests/branch_divergence.py``

Proves copy-on-write divergence: mutations on a what-if branch (raze a city, add an event) do NOT
bleed into canon, switching restores each branch's own content, and the per-branch stash survives a
persistence round-trip.
"""

import asyncio
import json
import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

from atlas.world_store import WorldStore  # noqa: E402
from atlas.runtime import runtime  # noqa: E402
from atlas import branch, commit  # noqa: E402


async def main() -> int:
    tmp = pathlib.Path(tempfile.mkdtemp()) / "world.json"
    store = WorldStore("world_div", path=tmp)
    runtime.store = store
    runtime.emit = lambda e: None  # discard emitted AG-UI events for this offline test

    # Canon: a thriving city + a founding event.
    await commit.commit_world_patch(store, [
        {"op": "add", "path": "/cities/-", "value": {"id": "city_1", "name": "Holdfast", "status": "thriving"}},
        {"op": "add", "path": "/timeline/-", "value": {"id": "evt_canon", "year": 1, "title": "Founding"}},
    ], runtime.emit)

    # Fork a what-if and diverge it.
    forked = await branch.create_branch("If Holdfast fell")
    bid = forked["branchId"]
    await commit.commit_world_patch(store, [
        {"op": "replace", "path": "/cities/0/status", "value": "razed"},
        {"op": "add", "path": "/timeline/-", "value": {"id": "evt_alt", "year": 2, "title": "The Fall"}},
    ], runtime.emit)

    def status_of(snap):
        return snap["cities"][0]["status"]

    def tl_ids(snap):
        return [e["id"] for e in snap["timeline"]]

    checks: list[tuple[str, bool]] = []

    # Canon must be untouched by the what-if mutations.
    await branch.switch_branch("main")
    canon = store.snapshot()
    checks.append(("canon city unchanged (thriving)", status_of(canon) == "thriving"))
    checks.append(("alt event absent on canon", "evt_alt" not in tl_ids(canon)))

    # The what-if retains its own divergent content.
    await branch.switch_branch(bid)
    whatif = store.snapshot()
    checks.append(("what-if city razed", status_of(whatif) == "razed"))
    checks.append(("alt event present on what-if", "evt_alt" in tl_ids(whatif)))

    # Persistence round-trip preserves the per-branch stash.
    store2 = WorldStore("world_div", path=tmp)
    store2.load()
    checks.append(("active branch survives reload", store2.active_branch_id == bid))
    checks.append(("both branches survive reload", store2.branch_ids() == {"main", bid}))

    # ── Fork-from-event truncation (chronological + insertion-index tiebreak) ──
    store3 = WorldStore("world_trunc", path=pathlib.Path(tempfile.mkdtemp()) / "w.json")
    runtime.store = store3
    # Two events share year 5; insertion order is the tiebreaker. e1(y1) e2(y5,#1) e3(y5,#2) e4(y9)
    await commit.commit_world_patch(store3, [
        {"op": "add", "path": "/timeline/-", "value": {"id": "e1", "year": 1, "title": "A"}},
        {"op": "add", "path": "/timeline/-", "value": {"id": "e2", "year": 5, "title": "B"}},
        {"op": "add", "path": "/timeline/-", "value": {"id": "e3", "year": 5, "title": "C"}},
        {"op": "add", "path": "/timeline/-", "value": {"id": "e4", "year": 9, "title": "D"}},
    ], runtime.emit)
    # Fork from e2 (the FIRST year-5 event): branch should keep e1,e2 and drop e3,e4.
    await branch.create_branch("from e2", from_event_id="e2")
    fork_ids = [e["id"] for e in store3.snapshot()["timeline"]]
    checks.append(("fork@e2 keeps e1,e2", fork_ids == ["e1", "e2"]))
    checks.append(("fork@e2 drops same-year e3 + later e4", "e3" not in fork_ids and "e4" not in fork_ids))
    # Canon still has all four (full timeline preserved).
    await branch.switch_branch("main")
    checks.append(("canon keeps all 4 events", [e["id"] for e in store3.snapshot()["timeline"]] == ["e1", "e2", "e3", "e4"]))

    print("── BRANCH DIVERGENCE (Level A+B) ──")
    for name, ok in checks:
        print(f"  {'✓' if ok else '✗'} {name}")
    passed = all(ok for _, ok in checks)
    print("\nRESULT:", "PASS ✓" if passed else "FAIL ✗")
    return 0 if passed else 2


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
