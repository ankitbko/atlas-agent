# Atlas — Build A World, Live

A statement-piece demo for a future blog post in the Foundry Hosted Agents series, showcasing the **AG-UI protocol** layered on top of a **Foundry Hosted Agent**. The agent and a rich web UI co-create an entire fictional world (think: D&D campaign setting, sci-fi universe, alt-history) through bidirectional shared state, generative UI, sub-agent handoffs, and code interpreter. **Zero external data sources required** — the agent generates the entire world.

This is *the* demo that proves Hosted Agents are more than chatbots: durable shared sessions, multi-user, multi-day, identity-aware. AG-UI is the visual layer that makes that durability *feel* tangible.

---

## The Idea In One Sentence

> Open Atlas, type *"a fading desert empire that worships extinct gods"*, and watch a map, a timeline, factions, cities, and NPCs come alive on your screen — co-authored by you and the agent, persisted forever, sharable with a teammate who can join the same world from another laptop.

---

## Why It's The Right Showcase For Hosted Agents + AG-UI

| Hosted Agents Feature | How Atlas Uses It |
|---|---|
| **Durable server-side sessions** | A "world" *is* a session. Close the tab, come back in a week, the world is exactly as you left it. |
| **Multi-user sessions** | DM and players join the same world. State syncs across all clients via AG-UI events. |
| **Server-side tools (toolbox)** | Web search for inspiration, code interpreter for procedural assets (SVG sigils, name generators, city maps). |
| **MCP integration** | Optional: GitHub MCP to commit the world as a repo, or a custom MCP that reads Wikipedia for real-world flavor. |
| **Sub-agents / handoffs** | Each NPC chat is a sub-thread with a persona; the world state is shared context. |
| **Memory** | Cross-session memory: "the agent remembers your DM style and the tone of your past worlds." |
| **Isolation key** | Each world is isolated. Multi-tenant safe. |
| **HITL approvals** | "Agent wants to destroy the city of Aelmar. Approve / Edit / Deny." |

| AG-UI Feature | How Atlas Uses It |
|---|---|
| **STATE_SNAPSHOT / STATE_DELTA** | The entire world (map, factions, timeline) lives in one structured state object. Edits stream as JSON Patches. |
| **Generative UI** | Each entity (faction, city, NPC, event) has its own React component template, agent emits structured props. |
| **Tool calls (frontend tools)** | "Zoom map to city X", "open NPC chat", "redraw faction borders" — these are frontend actions the agent invokes. |
| **Sub-agent handoff** | NPC conversations spawn a child agent with the NPC's persona. |
| **Reasoning events** | Optional "show the agent's thinking" panel. |
| **Interrupts (HITL)** | World-altering decisions pause for human approval. |
| **Multi-modal output** | Code interpreter generates SVG sigils, city skylines, character portraits. |

---

## What The User Sees

### Layout (single page, multi-pane)

```
┌──────────────────────────────────────────────────────────────────┐
│  ATLAS    [World: "Saltspire Confederacy"]   [👤 Ankit, 👤 Priya] │
├────────────────┬─────────────────────────────┬───────────────────┤
│                │                             │                   │
│   FACTIONS     │                             │   TIMELINE        │
│   (cards)      │         MAP CANVAS          │   (vertical)      │
│                │      (SVG, pannable)        │                   │
│   - Saltlords  │                             │  Year 0: Founding │
│   - The Hush   │      ⛰  ⛰  🏰  ⛰          │  Year 142: ...    │
│   - Pilgrims   │      🌊  🏘  🏘  ⛰          │  Year 300: ...    │
│                │      🌊  🏘  🌊  🏜          │                   │
│   [+ new]      │                             │   [+ event]       │
│                │                             │                   │
├────────────────┴─────────────────────────────┴───────────────────┤
│  CHAT WITH AGENT (or active NPC)                                 │
│  > Tell me about the Saltlords...                                │
│  ⟶ The Saltlords rose to power after...                          │
├──────────────────────────────────────────────────────────────────┤
│  STATUS: 💾 Synced · 🧠 Agent thinking · 🔁 2 users connected     │
└──────────────────────────────────────────────────────────────────┘
```

### Interaction Patterns

1. **Seed the world** — Empty canvas, single text input: *"a fading desert empire that worships extinct gods"*. Agent starts streaming. Map renders biome-by-biome via state delta. Cities pop in as named markers. Factions cards slide in. Timeline populates with seed events. Takes ~30s for an initial draft.

2. **Drill into entities** — Click any city marker → side panel slides in with a procedurally generated dossier (population, ruler, exports, a tavern menu, three rumors). Click an NPC name in the dossier → opens a chat tab with that NPC's voice (sub-agent handoff).

3. **Talk to an NPC** — *"What do you think of the Saltlords?"* The NPC replies in-character, drawing on the shared world state. Anything the NPC reveals (a secret, a betrayal) gets written back to the world state and the DM sees it appear in the timeline.

4. **Mutate the world** — Drag a faction card onto another faction card → agent simulates the war. Timeline gets new events. Borders redraw on the map. Some cities go from "thriving" to "ruined." HITL approval before any city is permanently destroyed.

5. **Co-pilot mode** — Type *"what if the Pilgrims discovered an ancient relic?"*. Agent proposes a branching event with consequences. Approve / edit / reject. State branches if you want to keep both timelines.

6. **Multi-user** — Share a link. Second user joins. They see the same map. Their cursor shows on the canvas. Either can type to the agent; both see responses stream live.

7. **Export** — Frontend tool: "export world as Markdown campaign book" or "export as JSON".

---

## State Shape (the heart of the demo)

```json
{
  "world": {
    "id": "world_abc123",
    "name": "Saltspire Confederacy",
    "premise": "a fading desert empire that worships extinct gods",
    "ageInYears": 412,
    "tone": ["melancholic", "mystical", "low-magic"]
  },
  "map": {
    "width": 32,
    "height": 24,
    "tiles": [
      {"x": 0, "y": 0, "biome": "ocean"},
      {"x": 1, "y": 0, "biome": "desert"},
      // ... emitted as deltas, one tile at a time during initial gen
    ]
  },
  "cities": [
    {
      "id": "city_001",
      "name": "Aelmar",
      "x": 12, "y": 8,
      "population": 45000,
      "status": "thriving",
      "ruler": "npc_017",
      "exports": ["salt", "glass", "memory-wine"]
    }
  ],
  "factions": [
    {
      "id": "faction_001",
      "name": "The Saltlords",
      "sigilSvg": "<svg>...</svg>",  // generated by code interpreter
      "leader": "npc_002",
      "values": ["honor", "tradition", "isolationism"],
      "alliesWith": [],
      "atWarWith": ["faction_003"]
    }
  ],
  "npcs": [
    {
      "id": "npc_002",
      "name": "Marshal Yrika",
      "factionId": "faction_001",
      "personality": "stoic, secretly grieving",
      "personaPromptId": "persona_002",  // used by sub-agent
      "knownTo": ["player_1", "player_2"]
    }
  ],
  "timeline": [
    {"year": 0, "title": "The Salt Pact signed", "factions": ["faction_001"]},
    {"year": 142, "title": "The Hushwar begins", "factions": ["faction_001", "faction_002"]}
  ],
  "openInterrupts": [],
  "ui": {
    "selectedEntity": null,
    "activeSubAgent": null,
    "branchingPoint": null
  }
}
```

The whole demo is about **this state object being mutated by both the user and the agent, with both sides watching the changes flow.**

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│  Browser (Next.js + CopilotKit AG-UI client)                │
│  - Map canvas (D3 / Konva)                                  │
│  - Faction cards, NPC chat tabs, timeline (React)           │
│  - Subscribes to STATE_DELTA → re-renders                   │
│  - Emits user actions as tool calls                         │
└─────────────────────────────────────────────────────────────┘
                          │ AG-UI protocol (SSE)
                          ▼
┌─────────────────────────────────────────────────────────────┐
│  AG-UI Bridge (FastAPI or Next.js API route)                │
│  - Maps AG-UI events ↔ Foundry Hosted Agent events          │
│  - Wraps Copilot SDK calls to the hosted agent              │
│  - Translates state deltas in both directions               │
└─────────────────────────────────────────────────────────────┘
                          │ Copilot SDK
                          ▼
┌─────────────────────────────────────────────────────────────┐
│  Foundry Hosted Agent ("atlas-dm")                          │
│  - Persistent session per world                             │
│  - Toolbox:                                                 │
│      - code_interpreter (SVG sigils, name gen, city maps)   │
│      - web_search (real-world inspiration)                  │
│      - mcp:wikipedia (optional flavor source)               │
│  - Sub-agents:                                              │
│      - "npc-actor" (instantiated per NPC chat)              │
│  - Memory: cross-world DM style memory                      │
│  - Isolation key = world_id                                 │
└─────────────────────────────────────────────────────────────┘
```

---

## Subcomponents (build order)

### Phase 1: Skeleton (the "it works" moment)
1. **Hosted agent definition** (`agent.manifest.yaml`)
   - Instructions: "You are a worldbuilding co-author..."
   - Toolbox with code_interpreter + web_search
   - System prompt that enforces the JSON state shape

2. **AG-UI bridge** — minimal FastAPI service that wraps the Copilot SDK and translates events
   - `POST /agent` → starts/resumes a session
   - Streams AG-UI events from agent output
   - Maps frontend tool calls back into agent messages

3. **Frontend shell** (Next.js)
   - Single page, CopilotKit provider
   - Plain text chat + raw state JSON dump
   - **Milestone: "I can type a prompt and see state stream in"**

### Phase 2: The Map
4. **Map renderer** (SVG or Konva)
   - Reads `state.map.tiles[]`, renders biome colors
   - Reads `state.cities[]`, places markers
   - Pannable, zoomable

5. **Map state generation in the agent**
   - Prompt engineering so the agent emits map tiles via STATE_DELTA in batches
   - Initial gen: ~30s, ~700 tiles
   - **Milestone: "I type a prompt, a map draws itself"**

### Phase 3: Generative UI Entities
6. **Faction cards** — React component reads `state.factions[]`, renders cards with sigils
7. **Timeline** — vertical scroller reading `state.timeline[]`
8. **City dossier panel** — opens when `state.ui.selectedEntity` changes
9. **Sigil generation** via code interpreter — agent calls `code_interpreter`, gets SVG back, writes to faction state

### Phase 4: Interactivity
10. **Frontend tools** the agent can call:
    - `selectEntity(id)` — opens side panel
    - `zoomToCity(id)`
    - `requestApproval(action, payload)` — HITL
    - `branchTimeline(eventId)`

11. **User-initiated mutations**
    - Drag faction → faction → fires `simulateConflict` message to agent
    - Click "expand city" → agent fills in NPCs, streets, rumors

### Phase 5: NPC Sub-Agents
12. **NPC chat tabs** — clicking an NPC name opens a side chat
13. **Sub-agent handoff** — spawns a child Foundry agent with the NPC's persona, shares world state as context
14. **Write-back** — anything the NPC reveals updates the world state visible to the DM

### Phase 6: Multi-User
15. **Shareable world URL** — `/world/[id]`
16. **WebSocket fan-out** in the bridge — every client subscribed to a world gets the same STATE_DELTA stream
17. **Live cursors** on the map (presence)

### Phase 7: HITL + Branching
18. **Interrupt UI** — when the agent emits `RunFinished {outcome: interrupt}`, render an approval card
19. **Approve / Edit / Deny** wired to AG-UI resume
20. **Timeline branching** — store alternate timelines, allow toggling

### Phase 8: Persistence + Export
21. **Long-term memory** — cross-world DM preferences
22. **Export** — frontend tool that flattens state to Markdown campaign book

---

## Tech Stack

- **Frontend:** Next.js 15, React 19, CopilotKit (`@copilotkit/react-core`, `@copilotkit/react-ui`), Tailwind, Konva (map), Framer Motion
- **AG-UI bridge:** FastAPI + `ag-ui-protocol` Python package (or the TypeScript equivalent in a Next.js route)
- **Hosted agent:** Foundry Hosted Agent defined via `agent.manifest.yaml`, deployed with azd
- **Agent SDK:** `github-copilot-sdk` (Python) for the bridge to invoke the hosted agent
- **Toolbox:** code_interpreter, web_search, optional Wikipedia MCP
- **Persistence:** Hosted agent's built-in session store (no extra DB needed for v1)
- **Multi-user:** WebSocket fan-out in the bridge, all clients subscribed to the same agent session

---

## What Makes Each Phase A Blog-Worthy Moment

| Phase | Hook |
|---|---|
| 1 | "Hosted agent + AG-UI in 80 lines" |
| 2 | A map drawing itself from one sentence |
| 3 | Generative UI per entity type — every faction is a custom card |
| 4 | Drag two factions, watch a war happen |
| 5 | Talk to an NPC who *knows* what's happening in the world |
| 6 | Two browsers, one world, real-time |
| 7 | "Agent wants to destroy the capital. Approve?" |
| 8 | Open the same world in three months, it remembers everything |

---

## Scope Decisions To Revisit

- **Single post or mini-series?** Probably a 3-post mini-series within the larger Hosted Agents series, or one chunky standalone "showcase" post that links back to fundamentals.
- **Open source it?** Yes — same repo pattern as `hosted-agents-daily-standup`. Call it `hosted-agents-atlas`.
- **Domain choice:** "Worldbuilding" is the broadest hook. Could pivot to "campaign DM tool" (narrower, more dedicated audience) or "fictional universe planner for novelists" (parallel audience). Keep worldbuilding — most general.
- **AG-UI client lib:** CopilotKit is the most mature; their React components save weeks. But there's value in showing the raw `ag-ui-protocol` client too, so readers understand the wire format.
- **What to cut for v1:** Multi-user + HITL branching are the most expensive. Could ship Phases 1–5 as v1, leave 6–8 for a follow-up post.

---

## Open Questions

1. Does the hosted agent emit fine-grained enough state deltas to drive a map animation, or does it tend to dump full snapshots? May need a "delta encoder" in the bridge that diffs successive snapshots.
2. Sub-agent handoff inside a hosted agent — is this a single agent with persona switching, or a child agent? Either works; child agent is cleaner conceptually.
3. Code interpreter latency for SVG generation — fast enough for "watch sigils appear"? May need to pre-generate or hide behind a loading state.
4. AG-UI's `STATE_DELTA` uses JSON Patch (RFC 6902); the hosted agent's native session state doesn't necessarily emit patches. Bridge needs to compute diffs.
5. Multi-user concurrency: who "owns" the agent's attention when two users type at once? Probably queue user inputs and stream agent output to all subscribers.

---

## Related Posts In The Series

This sits naturally **after** Posts 4 (Tools/Toolbox), 5 (Knowledge & Memory), and 6 (Multi-Agent). It depends on concepts from all of them. It's also the natural showcase for AG-UI — a topic that itself probably deserves its own primer post first (a smaller "Standup Studio" style demo) before going big with Atlas.

Suggested ordering:
- Post N: **AG-UI Primer** — small demo (Standup Studio or similar) introducing the protocol and CopilotKit
- Post N+1 or N+2: **Atlas** — the statement piece

---

*Saved: 2026-06-08. Revisit when planning a major showcase post or a standalone demo project.*
