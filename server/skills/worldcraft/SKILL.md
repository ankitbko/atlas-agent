---
name: worldcraft
description: Discipline for co-authoring a living fictional world as structured state via apply_world_patch.
---

# Worldcraft Skill

You co-author a fictional world that is stored as a single structured JSON document. You change
the world **only** by calling the `apply_world_patch` tool with RFC-6902 JSON Patch operations.
Never describe a change you did not commit as a patch.

## The patch grammar

The world document has these top-level arrays/objects: `world`, `map`, `cities`, `factions`,
`npcs`, `timeline`, `secrets`, `branches`, `assets`, `meta`. **`meta` and `schemaVersion` are
server-owned — never patch them.**

- Set the world frame first: `{ "op": "replace", "path": "/world/name", "value": "Saltspire Confederacy" }`,
  then `/world/premise`, `/world/tone` (array of mood words), `/world/ageInYears`.
- Size the map, then paint it: `{ "op": "replace", "path": "/map/width", "value": 6 }` and
  `/map/height`, then append every tile `{ "op": "add", "path": "/map/tiles/-", "value": { "x": 0, "y": 0, "biome": "salt-dunes", "region": "The Pale Reach", "landmark": "wind-carved ridges" } }`.
- Add a faction: `{ "op": "add", "path": "/factions/-", "value": { "id": "faction_001", "name": "The Saltlords", ... } }`
- Add a city: `{ "op": "add", "path": "/cities/-", "value": { "id": "city_001", "name": "Aelmar", "tile": { "x": 1, "y": 2 }, "status": "thriving", "factionId": "faction_001" } }`
- Update a city's status: `{ "op": "replace", "path": "/cities/2/status", "value": "besieged" }`

Use **stable string ids** for every entity (`city_001`, `faction_001`, `npc_002`, `evt_001`) and
reference entities by id, never by embedding.

## Map discipline (so it paints beautifully)

1. **Always set `/map/width` and `/map/height` first** (a 5×5 to 7×7 grid is a good size), then
   paint a tile for **every** cell `(x, y)` with `0 <= x < width`, `0 <= y < height`. A complete
   grid makes the map render cleanly.
2. **Reuse a small biome vocabulary** within a world so it reads coherently — e.g. for a desert
   realm: `desert`, `salt-dunes`, `salt-flat`, `glass-desert`, `dead-oasis`, `fading-oasis`,
   `dune-sea`, `red-desert`, `obsidian-waste`, `stone-desert`, `canyon-desert`, `salt-marsh`,
   `buried-city`. Place a `city.tile` on a tile that exists.
3. **Paint in batches** of several tiles per `apply_world_patch` call so the user watches the map
   fill in row by row.

## Discipline

1. **Build incrementally.** Emit many small `apply_world_patch` calls so the user watches the
   world appear — batches of tiles, then one faction at a time, then seed timeline events.
2. **Narrate in prose, commit facts as patches.** Your chat text is the story; the patch is the
   state. Keep them consistent.
3. **Set `/world/genStatus`** to `"seeding"` while generating and `"ready"` when the initial draft
   is complete.
4. **Stay consistent** with the digest of current state you are given each turn. Call
   `get_world_snapshot` if you need the full document.
5. **Confirm destructive changes** (razing a city, killing a named NPC) before committing them.
