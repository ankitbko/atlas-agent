# Atlas — Detailed Design (v4)

> Companion to `atlas-plan.md`. The plan says *what* Atlas is and *why*. This says *how*:
> topology, the agent loop, the in-process AG-UI bridge, the tool tiers, state ownership,
> and the interaction flows. Grounded in the **actual** GitHub Copilot SDK and Azure AI Agent
> Server APIs (verified against the installed packages in the daily-standup sample), and
> hardened across multiple design-review passes.
>
> **v4 changelog (scope simplification + platform confirmations):** v1 is **single-player** —
> multi-user broadcast, presence, the input queue, and the broadcast channel are deferred to a
> later "multicast" post (§1 D7). **Per-world isolation is the Foundry hosted-agent session** (a
> fresh VM + disk per session): `worldId == sessionId`, the Atlas server runs inside that VM and
> owns one session, so the `WorldManager`/multi-world-container model is gone (§1 D8). With one
> client, turns are serial, so there is **no `turn_lock`** — only a short `store_lock` (§1 D9).
> **Confirmed platform guarantees:** the Foundry platform supports the `/invocations_ws`
> WebSocket end-to-end (R1 resolved) and guarantees per-session disk durability (R2 resolved) —
> so the hosted path needs no external state store and no WS fallback.
>
> **Earlier review fixes (carried forward):** HITL is a model-callable custom tool, not
> host-initiated elicitation (§1 D5); all state writes go through one `commit_world_patch()` path
> (§3 D2, §8); `world.json` is an **output** of the store, never reconciled back into state
> (§4.3); browser actions are local-only, never re-registered as model tools (§5); every AG-UI
> capability is explicitly mapped (§4.5) with Activity messages for progress and current
> `REASONING_*` events.

---

## 0. The Correction That Defines This Design

A first instinct is to build an **external** Bridge that sits in front of a Foundry Hosted
Agent and translates AG-UI ⇄ Invocations over HTTP. **That topology cannot work** for the
interesting parts of Atlas, and the SDK tells us exactly why:

- The hosted-agent boundary is a **one-shot invocation** that streams Copilot SDK SSE and
  ends at `SESSION_IDLE`. An external translator can't reach *into* a running turn to (a)
  register tools the model can call, (b) **block** a tool call awaiting a browser decision,
  or (c) deterministically read/write the world file.
- But the SDK gives us everything we need **in-process**: `define_tool` (real custom function
  tools with async handlers + Pydantic schemas), `tools=[...]` at session creation,
  `on_user_input_request` (built-in `ask_user`) for human input, and an invocations host that
  exposes a **first-class WebSocket transport** (`@app.ws_handler` → `/invocations_ws`, with
  built-in keep-alive) alongside the request/response invoke route.

> **Topology: the AG-UI bridge lives *inside* the hosted-agent process — one session per VM.**
> Each world is its own Foundry hosted-agent session, which the platform places on a **fresh VM
> with its own disk**. The Atlas server runs inside that VM and owns exactly **one** session: it
> (1) terminates the `/invocations_ws` WebSocket to the browser, (2) registers Atlas's custom
> tools, (3) owns the world store (`$HOME/world.json` on the VM's disk), and (4) translates
> events. Tool handlers run in-process, so they can mutate state deterministically **and** await
> the browser. **Isolation and durability are platform guarantees** (separate VM + persistent
> disk per session, confirmed); v1 is single-player. This dissolves most of the hard problems
> below.

```
┌──────────────────────────────────────────────────────────────────────────┐
│  BROWSER — Next.js + CopilotKit (@ag-ui/client over WebSocket)             │
│  Map canvas (Konva) · Faction/City/NPC components · useCoAgent(worldState) │
│  · useCopilotAction(frontend tools + renderAndWaitForResponse for HITL)     │
└──────────────────────────────────────────────────────────────────────────┘
        │  AG-UI events over one bidirectional WebSocket (single-player v1)
        ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  ATLAS SERVER  — runs INSIDE the per-session Foundry VM (one world)        │
│  (invocations host; @app.ws_handler → /invocations_ws)                     │
│                                                                            │
│  WS endpoint  ─ AG-UI Translator  ─ store(world.json) + short store_lock   │
│  ONE CopilotSession  (session_id == worldId)                               │
│  Custom tools (define_tool), handlers run HERE:                            │
│     apply_world_patch · get_world_snapshot · focus_entity ·                │
│     play_event_animation · preview_entity · request_world_approval (HITL)  │
│  Copilot SDK loop  ──▶ model + toolbox via Foundry (BYOK)                  │
│  (+ built-in local code execution: writes & runs code in the workdir)      │
└──────────────────────────────────────────────────────────────────────────┘
        │  OpenAI-wire (BYOK) + Toolbox MCP            │ this VM's own disk
        ▼                                              ▼
   Foundry: model deployment + Toolbox             $HOME/world.json
   (web_search, MCP — optional)                    (+ entity markdown, asset files)

   Isolation = the platform: each world is its own hosted-agent SESSION,
   i.e. a fresh VM + disk. No multi-world container, no WorldManager.
```

### Deployment: hosted on Foundry (confirmed)

The Atlas server is "just an invocations host that embeds a Copilot session," and it runs
**hosted on Foundry** — the platform **supports the `/invocations_ws` WebSocket** (long-lived,
held end-to-end to the session VM) and **guarantees per-session disk durability**. So:

- The Atlas server runs inside the per-session VM via the invocations host's built-in
  `@app.ws_handler` (`/invocations_ws`) transport; enable `ws_ping_interval` keep-alive for proxy
  idle timeouts.
- Each world is its own session/VM → isolation and durability are the platform's, for free.

*(A **Mode B** self-host on Azure Container Apps — using Foundry only as model + Toolbox provider
(BYOK) — remains possible if you want full control of the runtime, but it must then provide its
own per-world isolation and disk durability. It is an optional variant, not a fallback for a
blocker, since the hosted path is confirmed.)*

---

## 1. Load-Bearing Design Decisions

### D1. The AG-UI bridge is **co-located** with the Copilot session (one process). [Topology]
Rationale and the rejected external-bridge alternative are in §0. Everything else assumes
co-location.

### D2. World state has a **single internal commit path**: `commit_world_patch(ops)`, in-process.
- The model changes state by calling the `apply_world_patch` **`define_tool`** (skills in this
  SDK are instructional `SKILL.md` content, confirmed by the sample's `skills/standup/SKILL.md`,
  not executable tools). Its handler simply forwards to `commit_world_patch`.
- `commit_world_patch(ops)` is the **one writer** for everything: validate ops against the
  schema → apply to the in-memory `World.store` (under `store_lock`) → persist `world.json` →
  bump `meta.lastPatchSeq`/`worldHash` → **emit `STATE_DELTA`** to the client → return
  `{seq, worldHash, appliedOps}`.
- Both model-invoked tools **and** server-side background workers (e.g., async art jobs, §8)
  write **only** through `commit_world_patch`. The invariant is "one commit function," not
  "one model tool," so off-turn writes are still single-writer and consistent.
- Because the function writes the file itself, we never depend on the model emitting a
  *perfect* file — only well-formed *ops*, which it validates and can reject with a tool error
  the model then corrects.

### D3. Prose vs. structured state travel on different channels.
- Narrative text → `ASSISTANT_MESSAGE_DELTA` → AG-UI `TEXT_MESSAGE_CHUNK`.
- State change → `apply_world_patch` handler → AG-UI `STATE_DELTA`.
- No fragile "parse fenced blocks out of chat" anywhere. Progressive paint = the model calls
  `apply_world_patch` many times (tile batches, one faction at a time); each call is a delta.

### D4. Three tool tiers, routed by the in-process server.

| Tier | Defined via | Handler runs | Examples | Awaits browser? |
|---|---|---|---|---|
| **World-mutation tools** | `define_tool` | In Atlas server | `apply_world_patch`, `get_world_snapshot`, `export_world` | No |
| **Frontend (UI) tools** | `define_tool` | In Atlas server, **emits AG-UI tool call over WS** | `focus_entity`, `zoom_to_city`, `play_event_animation` (fire-and-forget); `preview_entity` (awaits) | Some |
| **Foundry toolbox tools** | Toolbox/MCP (manifest) | Foundry-side | `web_search`, MCP servers (optional) | No |
| **Built-in local code** | Native Copilot SDK capability | In the agent's workdir | Write & run code to render SVG sigils / maps / dice math | No |

The agent generates visual/computational assets with its **built-in local code execution**
(it's a coding agent with a working directory and shell) — no `code_interpreter` toolbox tool is
needed. The Foundry toolbox is reserved for things the agent *can't* do locally (e.g.,
`web_search` for real-world inspiration, MCP servers); it is optional for v1.

Frontend-tool handlers send an AG-UI `TOOL_CALL_*` frame to the relevant client(s); for
fire-and-forget UI they return immediately, for confirm-style they `await` a `Future` the
inbound WS `tool_result` frame resolves (with timeout).

### D5. Human-in-the-loop is a **model-callable custom tool** whose handler awaits the browser.
- The model calls `request_world_approval(action, summary, payload, responseSchema)` — a real
  `define_tool`. Its handler runs **in-process**, emits an AG-UI tool call to the browser,
  `await`s the user's decision (approve / edit / deny via `renderAndWaitForResponse`), and
  returns it as the tool result. The turn continues — no re-invocation.
- **Why not native elicitation.** `session.ui.elicitation()`/`confirm()` are **host-initiated**
  methods *our server* calls to show a dialog (verified in `copilot/session.py`); the **model**
  cannot spontaneously trigger them. They're useful for *server*-driven prompts (e.g., a UI
  affordance), but model-driven "should I raze this city?" approvals must originate from a tool
  the model can call. The SDK's built-in `ask_user` (via `on_user_input_request`) is the
  lightweight text-only variant; we use it for simple free-text prompts and the custom tool for
  schema-based approve/edit/deny.
- The terminal-interrupt AG-UI path (`RUN_FINISHED{outcome: interrupt}` → `resume[]`) is the
  **cross-process-durable alternative**, documented in §7, for decisions that must survive a
  full disconnect. Same `responseSchema` either way, so the approval card is reused.

### D6. NPC dialogue = persona-switch within the world's session for v1.
`begin_npc_dialogue(npcId)` / `end_npc_dialogue()` flip an in-session "in character as X,
who knows `knows[]`, wants Y" mode grounded by world state; reveals are written back via
`apply_world_patch`. **Later enhancement:** a true Foundry hosted **sub-agent** per NPC
(`SUBAGENT_*` events exist in the SDK) coordinated via A2A — deferred to avoid per-NPC infra
and cross-session state sharing in v1.

### D7. v1 is **single-player**. One client, one world, one session.
A world is opened by exactly one client at a time. There is **no** broadcast hub, subscriber
fan-out, presence, or multi-user input queue in v1. This collapses the bridge to a simple
1:1:1 pipe (client ⇄ session ⇄ world) and removes the hardest concurrency surface. **Deferred
to a later "multicast" post:** multiple clients sharing one world, the broadcast channel,
"watch your teammate's turn," and live cursors. The AG-UI emissions are designed so that adding
fan-out later is additive (the same `STATE_*`/`RUN_*` stream is simply replicated to N
subscribers) — nothing in v1 needs to be undone.

### D8. Per-world isolation is the **Foundry hosted-agent session**, not in-process bookkeeping.
Each world maps to its **own Foundry hosted-agent session**, and the platform gives every
session a **fresh VM with its own disk**. So:
- **`worldId == sessionId`.** Creating a world = creating a session = a brand-new isolated VM.
  There is no `WorldManager` dict, no per-world subdirectories, and no "one container hosts many
  worlds" — isolation is the platform's, by construction.
- The Atlas server process runs **inside** that per-session VM and owns exactly **one** session.
  `world.json` lives in that VM's working directory (e.g., `$HOME/world.json`) — naturally
  isolated (separate disk per VM) and durable (the session's disk persists across resume).
- This also resolves the old multi-session-container question: there is no multi-session
  container. One VM, one session, one world. (Mode B self-hosting, if chosen, would reintroduce
  a process-level session map — but that is explicitly out of scope for the v1 hosted path.)

### D9. One short `store_lock`; no `turn_lock` needed in single-player.
With a single client, turns are already serial — the one client sends, waits for the run to
finish, then sends again — so there's no concurrent-input queue and no `turn_lock`. We keep a
single short **`store_lock`** purely to serialize state mutations against snapshot reads, since
async UI/asset handlers can still interleave with `commit_world_patch`:
- `store_lock` is held **only** for the short, synchronous `validate → apply → assign
  seq/worldHash → persist → buffer delta` critical section, then released **before** the emit.
- It is **never** held across an `await` to the model or browser. An awaited HITL/UI handler
  (`request_world_approval`, `preview_entity`) may `await` a browser `Future` without holding any
  lock. This is safe because the SDK's JSON-RPC reader keeps pumping session events on a
  background thread while a handler awaits (verified in `copilot/_jsonrpc.py`), so other
  `STATE_DELTA`s still flow during a pending approval.

---

## 2. The World State Model

Canonical document at `<workdir>/world.json`; long prose in sibling markdown referenced by
`detailRef`. The in-memory `World.store` mirrors it and is the runtime authority (persisted on
every patch).

```jsonc
{
  "schemaVersion": 1,
  "world": {
    "id": "world_abc123",           // == session id == worldId
    "name": "Saltspire Confederacy",
    "premise": "a fading desert empire that worships extinct gods",
    "ageInYears": 412,
    "tone": ["melancholic", "mystical", "low-magic"],
    "genStatus": "seeding"          // seeding | ready | simulating
  },
  "map":      { "width": 32, "height": 24,
                "tiles": [ { "x": 0, "y": 0, "biome": "ocean" } ] },   // appended in batches
  "cities":   [ { "id": "city_001", "name": "Aelmar", "x": 12, "y": 8,
                  "population": 45000, "status": "thriving", "rulerId": "npc_017",
                  "exports": ["salt","glass","memory-wine"], "detailRef": "cities/city_001.md" } ],
  "factions": [ { "id": "faction_001", "name": "The Saltlords", "leaderId": "npc_002",
                  "values": ["honor","tradition","isolationism"],
                  "alliesWith": [], "atWarWith": ["faction_003"],
                  "sigil": { "status": "pending", "svgRef": null } } ],
  "npcs":     [ { "id": "npc_002", "name": "Marshal Yrika", "factionId": "faction_001",
                  "personality": "stoic, secretly grieving", "knows": ["secret_004"],
                  "detailRef": "npcs/npc_002.md" } ],
  "timeline": [ { "id": "evt_001", "year": 0, "title": "The Salt Pact signed",
                  "factionIds": ["faction_001"], "branchId": "main" } ],
  "secrets":  [ { "id": "secret_004", "summary": "Yrika poisoned the last High Priest",
                  "knownToUsers": [] } ],
  "branches": [ { "id": "main", "label": "Canon", "parentBranchId": null } ],
  "assets":   [ { "id": "asset_sig_001", "kind": "sigil", "ownerId": "faction_001",
                  "status": "pending", "ref": null, "jobId": "job_77" } ],
  "meta": { "activeBranchId": "main", "lastPatchSeq": 412, "worldHash": "sha256:…" }
}
```

Conventions that make state sync robust:
- **Stable ids; relationships by reference**, never embedded objects — JSON Patch on
  `/cities/2/status` is trivial; patching duplicated nested objects is not.
- **Append-friendly arrays** (`/map/tiles/-`, `/timeline/-`) — progressive paint = many adds.
- **`meta.lastPatchSeq`** is owned *solely* by the `apply_world_patch` handler. The server
  forwards that exact `seq` on the delta; it never invents its own. Clients apply deltas in
  `seq` order; a gap triggers a snapshot request.
- **`meta.worldHash`** lets a reconnecting/observing client verify it's in sync after applying
  deltas; mismatch → request `STATE_SNAPSHOT`.
- **Two-phase assets** (`assets[]` + `status: pending→ready`, `ref`) so world gen never blocks
  on slow art; see §8.
- **`detailRef`** keeps long prose out of the patch-hot document.

---

## 3. The Agent Loop (`atlas-dm`)

Reuses the daily-standup wiring (BYOK provider via Foundry, `session_id`-based resume, skills
dir, `AgentServerHost`), with these additions:

### 3.1 System instruction (essence)
> You are Atlas, a worldbuilding co-author and game master. The world is structured state you
> may change **only** by calling `apply_world_patch` with JSON-Patch ops — never by narrating
> a change you didn't commit. Narrate freely in prose; commit facts as patches. Build
> incrementally: paint the map in tile batches, add factions one at a time, so the user sees
> the world appear. For a visual asset, commit a **pending** asset entry via `apply_world_patch`
> (status `pending` with a short prompt); the server renders it and fills it in later — do not
> block the story on art. You are given a compact digest of current state each turn; read `detailRef` files when you need depth. When a change is destructive or
> world-altering, call `request_world_approval` before committing it.

### 3.2 Tools registered at session creation (`tools=[…]` via `define_tool`)

| Tool | Args (Pydantic) | Handler effect |
|---|---|---|
| `apply_world_patch` | `ops: list[JsonPatchOp]` | Calls `commit_world_patch` (the single writer): validate → apply → persist → bump `seq`/`worldHash` → emit `STATE_DELTA` → return `{seq, worldHash, appliedOps}`. |
| `get_world_snapshot` | — | Return current store under `store_lock` (deterministic read; also seeds server snapshots). |
| `request_world_approval` | `action, summary, payload, responseSchema` | **Model-driven HITL.** Emit AG-UI HITL card; **await** browser decision (timeout → `cancelled`); return `{approved, editedArgs?}`. |
| `focus_entity` | `id` | Emit AG-UI tool call to clients; return immediately. |
| `zoom_to_city` | `id` | Emit UI tool call; return immediately. |
| `play_event_animation` | `eventId` | Emit UI tool call; return immediately. |
| `preview_entity` | `payload` | Emit in-chat generative-UI preview; **await** accept/discard. |
| `begin_npc_dialogue` / `end_npc_dialogue` | `npcId?` | Toggle persona mode (state in `World`). |
| `export_world` | `format` | Flatten store → campaign book / JSON artifact. |

All Atlas custom tools are registered at session creation via `tools=[…]`. If `available_tools`
is set, **every** Atlas tool name must be listed (the SDK hides custom tools not in that
allow-list — verified in `client.py`); otherwise omit `available_tools`. The built-in `ask_user`
(via `on_user_input_request`) is enabled for simple free-text prompts.

`skills/` is still used for *instructional* guidance (e.g., a `worldcraft/SKILL.md` describing
naming conventions, tone discipline, the patch grammar) — exactly the role skills actually
play in this SDK.

### 3.3 Per-turn context: one source, derived under the short lock
Immediately before `session.send()`, the server builds a **digest** (ids, names, relationships,
active branch, `lastPatchSeq`, `worldHash`) from the **same** in-memory store that the handler
writes (reading it under `store_lock`). There is exactly **one** runtime source of truth (the
store); the digest and the browser's copy are both projections of it, so they can't disagree.
Full prose is fetched on demand by the agent via `detailRef`. This bounds context growth as
worlds get large.

---

## 4. The In-Process Bridge

### 4.1 Transport
A single **WebSocket per client** over the invocations protocol's **first-class WS transport**:
register a handler with `@app.ws_handler` (served at `/invocations_ws`). The SDK auto-accepts the
socket, provides protocol-level **ping/pong keep-alive** (enable via `WS_KEEPALIVE_INTERVAL` /
`AgentConfig.ws_ping_interval`) so idle connections survive proxy/load-balancer idle timeouts,
and emits clean close codes + structured per-session logs. It carries AG-UI events
server→client and control frames client→server:

| Client→server frame | Meaning |
|---|---|
| `hello {worldId, resumeFromSeq?}` | Open the world. Server captures `{snapshot, seq}` under `store_lock` and sends `STATE_SNAPSHOT` + `MESSAGES_SNAPSHOT`; on a reconnect with `resumeFromSeq`, it replays buffered deltas `seq > resumeFromSeq` instead. |
| `input {text}` | A user turn (single-player: one at a time). |
| `tool_result {toolCallId, result}` | Resolve an awaited frontend tool / HITL approval. |
| `resume {interrupts:[…]}` | Terminal-interrupt resolution (§7 alt). |

(`presence`/multi-user frames are deferred to the multicast follow-up — D7.)

WebSocket is chosen over SSE-plus-POST because awaited tools and multi-turn need a persistent
**bidirectional** channel; the invocations host exposes WS as a documented first-class transport
(`@app.ws_handler` → `/invocations_ws`) and the Foundry platform holds it end-to-end (R1
confirmed), so this is squarely on the supported path.

### 4.2 Translation table — **real** Copilot SDK events → AG-UI

| Copilot SDK `SessionEventType` | AG-UI emission | Notes |
|---|---|---|
| (server calls `session.send`) | `RUN_STARTED{threadId=worldId, runId}` | One run per turn. Optional `STEP_STARTED/STEP_FINISHED` bracket gen phases ("map", "factions", "timeline"). |
| `ASSISTANT_MESSAGE_START` / `_DELTA` / `ASSISTANT_MESSAGE` | `TEXT_MESSAGE_START` / `…_CHUNK` / `…_END` | Clean narration. |
| `ASSISTANT_REASONING` / `_DELTA` | `REASONING_MESSAGE_START` / `_CHUNK` / `_END` | Optional "thinking" panel (current `REASONING_*`, not deprecated `THINKING_*`). |
| `TOOL_EXECUTION_START` / `_COMPLETE` (built-in local code/shell/file tools, or toolbox `web_search`) | `TOOL_CALL_START`/`_ARGS`/`_END` (+ `TOOL_CALL_RESULT`) | Informational activity; result consumed inside the agent. |
| `apply_world_patch` handler (not the raw event) | **`STATE_DELTA{delta: ops}`** | Handler emits directly with its committed `seq`; `delta` is the RFC-6902 op array. |
| `focus_entity` / `zoom_to_city` / `play_event_animation` handlers | AG-UI `TOOL_CALL_*` to clients | UI effects; fire-and-forget. |
| `preview_entity` / `request_world_approval` handlers | AG-UI `TOOL_CALL_*` (HITL/preview) | Handler `await`s the browser. |
| (inbound) browser `tool_result {toolCallId, result}` | AG-UI **tool message** `{role:"tool", toolCallId, content}` | Resolves the awaited handler's `Future` for that `toolCallId`. |
| world-gen / asset progress | **`ACTIVITY_SNAPSHOT` / `ACTIVITY_DELTA`** (role `"activity"`) | Frontend-only status ("painting map 220/700", "rendering sigil"); never forwarded to the model (§4.5). |
| `SESSION_WORKSPACE_FILE_CHANGED` for a **`detailRef`** markdown | targeted `CUSTOM{name:"detail_changed", id}` | Prose-only hint; **never** reconciled into structured state (§4.3). |
| `PERMISSION_REQUESTED` | native handler (`approve_all` for safe tools) or surfaced | Distinct from semantic HITL. |
| `SESSION_IDLE` | `RUN_FINISHED{outcome: success}` | End of turn. |
| `SESSION_ERROR` / `MODEL_CALL_FAILURE` / `ABORT` | `RUN_ERROR{message, code}` | Terminal for the run. |

Note: state and UI effects are emitted **by the handlers**, not by parsing tool events — the
table's tool rows are for *observability* of the agent's built-in code/shell tools and any
Foundry-side toolbox calls.

### 4.3 State sync: `world.json` is an output, never an input
- **`world.json` is a projection of the store, not a source.** `commit_world_patch` writes it;
  nothing reads structured state back from it during a run. This preserves the single-commit
  invariant — a stray external file edit cannot silently become authoritative state.
- **Happy path:** `commit_world_patch` produces validated ops → forwarded verbatim as
  `STATE_DELTA` with the committed `seq`. No diffing.
- **Reconcile (deterministic, no model round-trip):** on client `hello` (snapshot from store),
  or on a client-reported `seq` gap (server replays buffered deltas or sends a fresh
  `STATE_SNAPSHOT`). Cold-start re-hydration loads `world.json` once into the store, after which
  the store is again the sole authority.
- **`detailRef` markdown** (non-canonical prose) may change via the agent's file edits; that
  only emits a `CUSTOM{detail_changed}` hint so the UI can lazy-refetch the prose — it does
  **not** mutate structured state. Any structured consequence must go through
  `commit_world_patch`.

### 4.4 Turn loop and state-commit ordering
Single-player, so the loop is simple: receive `input` → `RUN_STARTED` → `session.send(text)` →
stream/translate events until `SESSION_IDLE` → `RUN_FINISHED`. The one client naturally sends one
turn at a time, so there is no input queue and no `turn_lock`.

The only shared-state care is between `commit_world_patch` and snapshot capture, guarded by a
short **`store_lock`** (D9). The critical section under the lock is only `validate → apply to
store → assign seq/worldHash → persist → append delta to a small ring buffer`; the lock is then
released and the `STATE_DELTA` is **emitted outside the lock**. This keeps the section short, lets
a reconnect snapshot interleave cleanly, and lets the ring buffer answer `resumeFromSeq` replays.

> **Long-held approvals:** a `request_world_approval` await holds **no lock** (D9) — it simply
> keeps the current run open while the agent's tool call is pending. The browser stays
> interactive (it can still receive `STATE_DELTA`s the SDK pumps for other in-flight handlers).
> `expiresAt` bounds the wait; on timeout the tool resolves `cancelled` and the turn proceeds.

### 4.5 AG-UI feature coverage (grounded in the spec)

A deliberate map of every AG-UI capability to how Atlas uses (or defers) it, so the integration
is exhaustive rather than incidental.

| AG-UI feature | Spec primitive | Atlas usage |
|---|---|---|
| Run lifecycle | `RUN_STARTED` / `RUN_FINISHED` / `RUN_ERROR`; `STEP_STARTED` / `STEP_FINISHED` | One run per turn; STEP pairs bracket gen phases (map → factions → timeline) to drive phase progress UI. |
| Text streaming | `TEXT_MESSAGE_START/CONTENT/END` (+ `_CHUNK`) | Narration via `_CHUNK`. |
| Tool calls | `TOOL_CALL_START/ARGS/END/RESULT`; `ToolCall` on `AssistantMessage` | Frontend UI tools + HITL (server-emitted); the agent's built-in code/shell and toolbox calls surfaced as observability only. |
| Frontend tool results | `ToolMessage` `{role:"tool", toolCallId, content}` | Browser `tool_result` → AG-UI tool message that resolves the awaited handler `Future`. |
| State sync | `STATE_SNAPSHOT` (replace), `STATE_DELTA` (RFC-6902 JSON Patch), `MESSAGES_SNAPSHOT` | Core world sync: snapshot on open/reconnect, deltas on every commit, messages snapshot for transcript restore. |
| **Activity messages** | `ACTIVITY_SNAPSHOT` / `ACTIVITY_DELTA`, role `"activity"`, `activityType`+`content` | **Frontend-only** progress/status: world-gen progress ("painting map 220/700"), asset-render status. Never forwarded to the model → no LLM confusion. (Replaces the ad-hoc `CUSTOM` events earlier drafts used.) |
| Reasoning | `REASONING_START` / `REASONING_MESSAGE_*` / `REASONING_END`; `encryptedValue` (ZDR) | Optional "agent thinking" panel; current `REASONING_*` (not deprecated `THINKING_*`). Encrypted/ZDR available, unused in v1. |
| Human-in-the-loop | (a) CopilotKit `renderAndWaitForResponse` awaited tool; (b) terminal interrupts: `RUN_FINISHED{outcome:{type:"interrupt", interrupts:[…]}}` + `resume[]`, reason taxonomy (`tool_call`/`confirmation`/`input_required`), `responseSchema`, `expiresAt`, approve-with-edits (`editedArgs` = full replacement) | §7 documents both. `request_world_approval` uses (a) for v1; (b) for disconnect-durable approvals; one `{approved, editedArgs?}` schema serves both. |
| Multimodal input | `UserMessage.content: InputContent[]` (text / image / audio / document) | Seed a world from an uploaded **sketch / mood-board image** or a **lore document**, not just text. |
| Capabilities | `getCapabilities()` → typed snapshot | Agent advertises `state.snapshots+deltas`, `humanInTheLoop.interrupts+approveWithEdits`, `reasoning`, `tools.clientProvided=false` (tools are server-registered), `multiAgent` (for later NPC sub-agents) → lets the client render adaptive UI. |
| Middleware | `FilterToolCallsMiddleware`, `runNextWithState` | Client-side: hide Atlas's internal UI/state tool calls from the chat transcript and normalize `_CHUNK` events while accumulating `messages`/`state` — complements the server-side "only built-in code + toolbox tools are observable" rule (§5). |
| Serialization / lineage | `parentRunId`, compaction, `MESSAGES_SNAPSHOT` | Reconnect/restore from snapshots; `parentRunId` run-lineage aligns with timeline **branching** (`world.branches[]`) to support time-travel between canon and "what-if" branches. |
| Generative UI | AG-UI transports A2UI / MCP-UI / Open-JSON-UI; CopilotKit `render` | State-driven panes for the bulk; in-chat `render` for `preview_entity` proposals. |
| Special / passthrough | `CUSTOM`, `RAW` | `CUSTOM{detail_changed}` prose-refresh hint; `RAW` unused. |

**Deliberately deferred:** multi-user broadcast / presence (the multicast follow-up),
encrypted-reasoning/ZDR, the binary HTTP transport, A2A handoff (until NPC sub-agents land), and
webhook/push-notification transports — none are needed for the single-player v1 story.

---

## 5. The Frontend

Next.js 15 / React 19 / CopilotKit / Konva / Tailwind / Framer Motion.

- **State binding:** `useCoAgent<WorldState>({ name: "atlas-dm" })` hydrated from
  `STATE_SNAPSHOT`, updated by `STATE_DELTA`. Panes read slices and re-render.
- **Rendering split:**
  - *State-driven panes* (bulk): Map (Konva), Faction cards, Timeline, City dossier — pure
    functions of `WorldState`. The agent mutates state; these react.
  - *Tool-driven generative UI* (in chat): `useCopilotAction({ name, render })` for
    `preview_entity`; `renderAndWaitForResponse` for HITL approvals (mirrors the server
    approval `responseSchema`).
  - *Activity strip*: render `ACTIVITY_SNAPSHOT/DELTA` (role `"activity"`) as progress chips
    (map-gen %, asset rendering) — purely visual, never echoed to the model.
- **Multimodal seeding:** the seed input is an AG-UI `UserMessage` with `InputContent[]`, so a
  world can be started from an uploaded **sketch/mood-board image** or a **lore document**, not
  only a text premise.
- **Capabilities-driven UI:** on connect the client reads `getCapabilities()` and gates panels
  (reasoning panel iff `reasoning.supported`, approve-with-edits UI iff
  `humanInTheLoop.approveWithEdits`, etc.).
- **Client middleware:** `FilterToolCallsMiddleware` hides Atlas's internal UI/state tool calls
  from the visible transcript; `runNextWithState` normalizes `_CHUNK` events and accumulates
  `messages`/`state` for the reducers.
- **Frontend tool mirror (local-only):** the browser declares matching CopilotKit actions
  (`focus_entity`, `zoom_to_city`, `play_event_animation`, the approval card) **purely as local
  renderers/executors** — they are **never** forwarded to the model as tool definitions. The
  **only** authoritative tool registration is the server-side `define_tool` set (so the model
  always knows the tools exist, regardless of client). This prevents double-execution (a tool
  existing as both a server tool and a client-forwarded tool). Custom-tool effects reach the
  browser solely via the AG-UI frames the server handlers emit; observational `TOOL_CALL_*` is
  emitted **only** for the agent's built-in code/shell tools and Foundry toolbox tools
  (`web_search`), never for Atlas custom tools.
- **Transport:** a thin AG-UI WebSocket client (custom `@ag-ui/client` transport) instead of
  the default HTTP agent, to match §4.1.

---

## 6. Interaction Flows

### 6.1 Seed a world (headline moment)
```
hello{worldId} ─▶ session (id==worldId) ready on its VM; world.json in $HOME
                 ─▶ STATE_SNAPSHOT (empty) + MESSAGES_SNAPSHOT
input "a fading desert empire…"
RUN_STARTED
ASSISTANT_MESSAGE_DELTA "Let me imagine Saltspire…"   → TEXT_MESSAGE_CHUNK
apply_world_patch(world meta)                         → STATE_DELTA  (name/premise/tone)
apply_world_patch(map tiles ×N batches)               → STATE_DELTA ×N  (map paints in)
apply_world_patch(city_001, city_002)                 → STATE_DELTA   (markers pop)
apply_world_patch(faction_001 {sigil:pending}, asset) → STATE_DELTA   (card slides in, placeholder)
   ↳ server-side asset worker renders sigil (§8)        → later STATE_DELTA (sigil fills in)
apply_world_patch(timeline seed events)               → STATE_DELTA   (timeline grows)
SESSION_IDLE                                          → RUN_FINISHED{success}
```

### 6.2 Drill into a city
```
click marker → local UI select + input "Expand city_001"
ASSISTANT_MESSAGE_DELTA dossier prose                 → TEXT_MESSAGE_CHUNK
apply_world_patch(add NPCs, rumors, tavern menu)      → STATE_DELTA
focus_entity("city_001")                              → UI tool (panel opens)
RUN_FINISHED
```

### 6.3 Simulate a war (with model-driven HITL)
```
drag faction_001 ▶ faction_003 → input "faction_001 attacks faction_003"
ASSISTANT_MESSAGE_DELTA "The Saltlords march…"        → TEXT_MESSAGE_CHUNK
request_world_approval(action="raze_city",
   summary="Raze Aelmar?", schema={approved, editedArgs})  → AG-UI TOOL_CALL (renderAndWaitForResponse)
   ── handler awaits browser (no lock held; the run stays open) ──
browser: user edits "siege, don't raze" → approve → tool_result
apply_world_patch(city_001.status="besieged", timeline evt, borders) → STATE_DELTA
play_event_animation("evt_war_07")                    → UI tool (border redraw)
RUN_FINISHED
```

### 6.4 Talk to an NPC
```
click NPC → input(begin_npc_dialogue "npc_002")  (persona mode on)
input "What do you think of the Saltlords?"
ASSISTANT_MESSAGE_DELTA (as Yrika, in character)     → TEXT_MESSAGE_CHUNK
if a secret surfaces: apply_world_patch(reveal secret_004 → timeline) → STATE_DELTA (DM sees)
close → end_npc_dialogue()
```

### 6.5 Reconnect (single-player)
```
Client drops, reopens: hello{worldId, resumeFromSeq=S}
 ─▶ if S matches the buffer: replay STATE_DELTA (seq > S) + MESSAGES_SNAPSHOT
 ─▶ else: STATE_SNAPSHOT (full) + MESSAGES_SNAPSHOT
Because worldId == sessionId, the same VM/disk/session resumes — narrative voice and
world state are intact (durability is the platform's).
```
> *Multi-user join ("second player sees the same world") is the multicast follow-up (D7):
> the same `STATE_*`/`RUN_*` stream is replicated to N subscribers via a broadcast hub.*

---

## 7. Human-in-the-Loop: two supported shapes

**v1 (primary): model-callable approval tool, awaited in-process.** As §6.3. The model calls
`request_world_approval`; the handler (in the Atlas process) emits the AG-UI tool call, `await`s
`tool_result`, returns the decision; the run continues. Coherent, single run, no context
re-derivation. (Native `session.ui.elicitation`/`confirm` are **host-initiated** and so are used
only for *server*-driven prompts, not model-driven approvals; built-in `ask_user` covers simple
text prompts.)

**Alternative: AG-UI terminal interrupt (cross-process durable).** The server emits
`STATE_SNAPSHOT`+`MESSAGES_SNAPSHOT`, then `RUN_FINISHED{outcome:{type:"interrupt",
interrupts:[{id, reason:"confirmation"|"tool_call", responseSchema, expiresAt}]}}`. The client
later sends `resume{interrupts:[{interruptId, status:"resolved", payload:{approved,
editedArgs}}]}`; the server re-invokes and (for tool-bound) emits `TOOL_CALL_RESULT` against
the original id per the AG-UI contract. Use when the decision must survive a full disconnect.

Both share the `{approved:boolean, editedArgs?:object}` schema, so one approval card serves
both. Timeouts/`expiresAt`: on expiry the approval resolves `cancelled`, world unchanged.

---

## 8. Asynchronous Assets (explicit lifecycle)

Art (sigils, city maps) must not stall "watch it appear." Design:
- `commit_world_patch` records an `assets[]` entry `{status:"pending", jobId}` and the owning
  entity references it. The card renders a placeholder.
- The agent renders art with its **built-in local code execution** — it writes a small script
  (e.g., SVG generation) and runs it in the workdir, saving the result as a file under
  `$HOME/assets/`. No `code_interpreter` toolbox tool is involved.
- **For off-turn rendering** (so the story doesn't block on art), a **server-side asset worker**
  (a plain `asyncio` task) drives a short, **separate** Copilot sub-turn whose only job is "run
  the code to render asset X," then commits the result through the **same single writer**:
  `commit_world_patch(set asset ready, ref)`. While rendering, the worker streams an
  `ACTIVITY_DELTA` (`activityType:"ASSET", status:"rendering"`) so the placeholder shows live
  status without involving the main turn. Because the final state change lands **outside** any
  user turn, the worker brackets the `STATE_DELTA` in its **own synthetic AG-UI run** —
  `RUN_STARTED{runId:"asset:<jobId>"}` → `STATE_DELTA` → `RUN_FINISHED{success}` — so clients
  that assume state deltas only occur inside a run still apply it correctly. Clients animate the
  fill-in.
- v1 escape hatch: if the off-turn worker complicates the spike, have the agent render assets
  **inline during the turn** (write & run the script locally), then `apply_world_patch` the
  result — simpler, at the cost of blocking the turn on art. The async worker is the documented
  enhancement.

---

## 9. Component Inventory

| Component | Tech | Responsibility |
|---|---|---|
| **Atlas server** | invocations host (`@app.ws_handler`) + Copilot SDK, **inside the per-session VM** | One world: WS, tools, world store, translation, turn loop |
| `commit_world_patch` | Python | The single internal writer: validate/apply/persist/seq/emit; called by tools **and** the asset worker |
| Custom tools | `define_tool` | `apply_world_patch` → `commit_world_patch` (writer), reads, UI tools, `request_world_approval` (HITL), preview, export |
| Asset worker | `asyncio` task | Off-turn art rendering; commits via `commit_world_patch` |
| AG-UI translator | `ag-ui` encoder | SDK events ⇄ AG-UI events (table §4.2) |
| World store | in-memory + `$HOME/world.json` | Single source of truth on the session VM's disk; short `store_lock` |
| **Frontend** | Next.js, CopilotKit, Konva | Render world; frontend tools; HITL cards |
| AG-UI WS client | `@ag-ui/client` custom transport | Bidirectional channel (§4.1) |

*Deferred to multicast (D7): broadcast hub, presence, subscriber fan-out.*

---

## 10. Mapping to the Real Sample (what changes vs. daily-standup)

| daily-standup | Atlas |
|---|---|
| Module-level single `_session`/`_session_id` | One session per VM, `session_id == worldId`; `world.json` in `$HOME` (no WorldManager) |
| Plain-text invocation body, SSE response | `@app.ws_handler` (`/invocations_ws`) WS: `hello{worldId}` + framed control protocol |
| No custom tools (just toolbox MCP) | `tools=[define_tool(...)]` at session create + optional toolbox |
| `PermissionHandler.approve_all` only | + `request_world_approval` tool for semantic HITL (model-driven) |
| Emits raw `event.to_dict()` over SSE | Translates to AG-UI events per §4.2 |
| Single user, single turn | Same — single-player v1 (multicast deferred, D7) |

Everything else (BYOK provider, `ManagedIdentityCredential`, toolbox via `mcp.json`, resume by
session id) carries over directly.

---

## 11. Open Risks & Mitigations

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| R1 | ~~Mode A front-door WS support~~ — **confirmed:** the Foundry platform supports WebSocket; a long-lived `/invocations_ws` connection to the session VM is held end-to-end. | **Resolved** | Mode A is the path. Enable built-in `ws_ping_interval` keep-alive. (Mode B remains an optional self-host variant, not a fallback-for-blockers.) |
| R2 | ~~Session-disk durability across restart/resume~~ — **confirmed:** the platform guarantees per-session disk durability. | **Resolved** | `world.json` on the session VM's disk survives resume; no external Blob store needed for v1. |
| R3 | Per-world scale / cost (a VM per world) | Low | Isolation/scale is the platform's: each world is its own session VM, spun up on demand and idle-stopped by Foundry. No app-level session map or sticky routing needed in Mode A. (Mode B self-hosting would reintroduce a process-level session map.) |
| R4 | Model emits malformed/over-eager patches | Medium | Handler validates ops against schema and returns a tool error the model corrects; reconcile via store→file diff on `seq` gaps. |
| R5 | Context bloat as worlds grow | Medium | Per-turn **digest** (ids + relationships only) + on-demand `detailRef`; never stuff full prose. |
| R6 | Local code-execution latency (rendering SVG sigils/maps) stalls "watch it appear" | Medium | Two-phase assets + off-turn asset worker (§8); placeholder + `ACTIVITY_DELTA` status while rendering. |
| R7 | HITL decision lost on disconnect; **or** a long approval exceeds an SDK/runtime pending-tool-call or turn timeout | Medium | `expiresAt` → resolve `cancelled`, world unchanged. **Phase-0 spike:** measure the max duration a custom tool call can stay pending before the SDK/hosted runtime times out the turn; cap `expiresAt` below it, and route genuinely long approvals to the §7 terminal-interrupt path (which survives full disconnect). |
| R8 | Exact SDK/CopilotKit/`ag-ui` signatures drift between versions | Low | API names verified against installed packages (Copilot SDK `define_tool`, `tools=`, `SessionEventType`, `on_user_input_request`, host-initiated `session.ui.elicitation`; invocations host `@app.ws_handler`/`/invocations_ws` WS transport with `ws_ping_interval`). Pin versions; re-verify in Phase 0. |

---

## 12. Build Phases (hard parts first)

0. **Spike (de-risk R7+R8).** From the daily-standup template: register one `define_tool`
   (`apply_world_patch`) on the session, open a `/invocations_ws` WS to a bare CopilotKit page,
   and make one patch produce one `STATE_DELTA` on screen. (WS ingress and disk durability are
   already platform-guaranteed — R1/R2.) Measure the max pending-tool-call/turn duration so HITL
   `expiresAt` stays under it (R7). *Milestone: one tile from one patch, end to end.*
1. **Map paints itself.** Incremental tile patches → Konva. *A sentence → a map.*
2. **Entities + generative UI.** Faction cards, timeline, city dossier (state-driven);
   two-phase sigils via background asset jobs.
3. **Interactivity + frontend tools.** `focus_entity`, `zoom_to_city`, drag-to-war →
   **`request_world_approval`** HITL via `renderAndWaitForResponse`.
4. **NPC personas.** `begin/end_npc_dialogue`, in-character turns, secret write-back.
5. **Interrupts + branching.** Terminal-interrupt path (§7), timeline branches.
6. **Persistence polish + export.** Cross-world memory, campaign-book export.
7. **Multicast (later post).** Broadcast hub, subscriber fan-out, presence/cursors, multi-user
   input handling — replicating the v1 `STATE_*`/`RUN_*` stream to N clients of one world.

v1 ships Phases 0–4 (single-player, the whole "co-author a living world" story). 5–6 round out
v1; Phase 7 (multi-user) is the follow-up post.

---

*Design v4 — 2026-06-09. Single-player; per-world isolation via Foundry hosted-agent sessions
(VM + disk per session). Grounded in the installed Copilot SDK + Agent Server APIs across
multiple review passes. Source of truth for the Atlas build. Pair with `atlas-plan.md`.*
