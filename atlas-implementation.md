# Atlas — Implementation Plan (v1)

> How to **build** the design in `atlas-design.md` (v4). Single-player; per-world isolation via
> Foundry hosted-agent sessions (confirmed: platform supports `/invocations_ws` WebSocket and
> guarantees per-session disk durability). Infra is reused from an existing Foundry project/model
> (the `daily-standup` sample is the template); this plan focuses on **Atlas app code**.
>
> Tracking lives in SQL (`todos`/`todo_deps`); this file is the human-readable source of truth.
> Build order follows design §12 (hard parts first): **Phase 0 spike → 1 map → 2 entities →
> 3 interactivity/HITL → 4 NPCs → 5 interrupts/branching → 6 export/polish.**

---

## Repo Layout (monorepo)

```
atlas-agent/
  atlas-plan.md · atlas-design.md · atlas-implementation.md
  server/                         # the hosted agent (Python): invocations host + Copilot SDK + AG-UI bridge
    main.py                       # entry: builds AtlasHost, registers routes, app.run()
    atlas/
      host.py                     # AtlasHost(InvocationAgentServerHost); @app.ws_handler(/invocations_ws)
      session.py                  # Copilot session lifecycle: BYOK provider, session_id==worldId, resume/create
      schema.py                   # Pydantic World model + JsonPatchOp; JSON Schema for patch validation
      world_store.py              # WorldStore: in-memory + $HOME/world.json, store_lock, seq/worldHash, ring buffer
      commit.py                   # commit_world_patch() — the single writer (validate→apply→persist→emit)
      digest.py                   # per-turn world digest (ids/relationships, bounded)
      tools.py                    # define_tool registry: apply_world_patch, get_world_snapshot, UI tools, approval, npc, export
      assets.py                   # async asset worker (off-turn render via a sub-turn) + synthetic asset run
      agui/
        events.py                 # AG-UI event builders (ag-ui encoder)
        translate.py              # Copilot SessionEventType -> AG-UI event mapping (design §4.2)
        protocol.py               # WS framing: hello/input/tool_result/resume in; AG-UI out
        pending.py                # registry of awaited frontend-tool/HITL Futures (resolved by tool_result)
    skills/
      worldcraft/SKILL.md         # instructional: tone, naming, patch grammar, incremental discipline
      npc_actor/SKILL.md          # instructional: in-character persona discipline + secret write-back
    requirements.txt · Dockerfile · agent.yaml · azure.yaml · infra/ (reuse) · .env.example
    tests/                        # pytest: patch validation, translate mapping, store seq/hash
  web/                            # Next.js 15 + CopilotKit frontend
    app/(world)/page.tsx          # the single Atlas page (CopilotKit provider)
    lib/aguiWsTransport.ts        # custom @ag-ui/client WebSocket transport → /invocations_ws
    lib/worldState.ts             # WorldState type + useCoAgent binding + delta reducer
    components/
      MapCanvas.tsx               # Konva tiles + city/faction overlays; pan/zoom; animations
      FactionCard.tsx · Timeline.tsx · CityDossier.tsx · NpcChat.tsx
      ApprovalCard.tsx            # renderAndWaitForResponse approve/edit/deny
      ActivityStrip.tsx           # ACTIVITY_SNAPSHOT/DELTA progress chips
      ReasoningPanel.tsx          # optional REASONING_* stream
    package.json · next.config.js · tailwind.config.ts
```

**Reused from `daily-standup` verbatim or lightly edited:** `requirements.txt`
(`github-copilot-sdk`, `azure-ai-agentserver-invocations`, `azure-ai-agentserver-core`,
`azure-identity`, `python-dotenv`), `Dockerfile` (EXPOSE 8088, `python main.py`), `agent.yaml`
(`kind: hosted`, `protocols: invocations`, `code_configuration.entry_point: main.py`),
`azure.yaml` (`host: azure.ai.agent`), `infra/` (existing-AI-project bicep), the BYOK provider +
`ManagedIdentityCredential` wiring from `main.py`, and the resume-by-`session_id` pattern.

---

## Stack & key dependencies

- **Server:** Python 3.12/3.13, `github-copilot-sdk`, `azure-ai-agentserver-invocations`/`-core`,
  `azure-identity`, `jsonpatch` (RFC-6902 apply), `jsonschema` (op validation), `pydantic`.
- **Frontend:** Next.js 15, React 19, `@copilotkit/react-core` + `@copilotkit/react-ui`,
  `@ag-ui/client` (custom WS transport), `konva`/`react-konva`, `tailwindcss`, `framer-motion`,
  `fast-json-patch` (apply deltas client-side).
- **Deploy:** `azd up` against the existing Foundry project (minimal infra changes).

---

## Phase 0 — Spike / skeleton  *(de-risk R7, R8; prove the loop)*

Goal: **type a prompt → one `apply_world_patch` → one `STATE_DELTA` → state JSON updates on
screen.** Everything thin; correctness of the pipe over features.

- **0.1 Scaffold server** — copy the `daily-standup` Python scaffold into `server/`; strip the
  toolbox/MCP specifics; keep BYOK provider, credential, `requirements.txt`, `Dockerfile`,
  `agent.yaml`, `azure.yaml`, `infra/`. Add `jsonpatch`, `jsonschema`, `pydantic` to requirements.
- **0.2 `host.py` + `main.py`** — `AtlasHost(InvocationAgentServerHost)`; register
  `@app.ws_handler` at `/invocations_ws` (auto-accept; enable `ws_ping_interval`). Keep the
  `@app.invoke_handler` as a health/no-op. On WS connect, read a `hello{worldId}` frame and reply
  `STATE_SNAPSHOT` (empty) + `MESSAGES_SNAPSHOT`.
- **0.3 `session.py`** — bring up a Copilot session with `session_id == worldId`, BYOK provider
  (`ProviderConfig` openai/responses + Foundry endpoint + MI token), `resume_session` else
  `create_session`. One session per process (one VM per world).
- **0.4 `tools.py` (skeleton)** — `define_tool apply_world_patch(ops)` that calls
  `commit_world_patch`; register via `tools=[...]` at session creation. Add `available_tools`
  including every Atlas tool name (or omit it).
- **0.5 `world_store.py` + `commit.py` (minimal)** — in-memory dict persisted to
  `$HOME/world.json`; `commit_world_patch` applies ops, bumps `meta.lastPatchSeq`, appends to a
  ring buffer, returns `{seq, worldHash, appliedOps}`, and emits `STATE_DELTA` over the live WS
  (outside `store_lock`).
- **0.6 `web/` bootstrap** — `create-next-app`; add CopilotKit; implement
  `lib/aguiWsTransport.ts` (a minimal `@ag-ui/client` transport over WebSocket to
  `/invocations_ws`); render the raw `useCoAgent` state as JSON; a text box that sends `input`.
- **0.7 Measure HITL ceiling (R7)** — empirically find the max time a `define_tool` call can stay
  pending before the SDK/runtime times out the turn; record it (drives `expiresAt` defaults).
- **0.8 `.env.example` + README (server/web run instructions).**

**Exit:** prompt → `apply_world_patch` → `STATE_DELTA` visible in the browser JSON; `azd up`
deploys; resume a world and confirm `world.json` persists.

---

## Phase 1 — Map paints itself

Goal: **a sentence → a map paints in, tile by tile.**

- **1.1 `schema.py`** — Pydantic `World` (world/map/tiles/cities) + `JsonPatchOp`; generate the
  JSON Schema used to validate patch *paths/values*.
- **1.2 `commit.py` (full)** — RFC-6902 validate (`jsonschema`) + apply (`jsonpatch`); compute
  `worldHash`; reject malformed ops with a tool error the model can correct (design R4).
- **1.3 System instruction + `skills/worldcraft/SKILL.md`** — the patch grammar, "change state
  only via `apply_world_patch`," incremental discipline (tile batches via `/map/tiles/-`, one
  faction at a time), tone rules.
- **1.4 `MapCanvas.tsx`** — Konva render of `map.tiles[]` (biome colors) + `cities[]` markers;
  pan/zoom; apply `STATE_DELTA` (`fast-json-patch`) → incremental repaint.
- **1.5 `digest.py`** — build the per-turn digest from the store (under `store_lock`) and prepend
  it to `session.send`; on-demand `detailRef` reads for depth.
- **1.6 `agui/translate.py` (text + state)** — map `ASSISTANT_MESSAGE_*` → `TEXT_MESSAGE_*`,
  `SESSION_IDLE` → `RUN_FINISHED`, `SESSION_ERROR/ABORT` → `RUN_ERROR`; `RUN_STARTED` on send;
  optional `STEP_*` per gen phase.

**Exit:** seed prompt streams narration + paints a map and city markers progressively.

---

## Phase 2 — Entities + generative UI + async assets

Goal: **factions, timeline, city dossiers render; sigils fill in asynchronously.**

- **2.1 `schema.py` (extend)** — `factions`, `npcs`, `timeline`, `secrets`, `branches`, `assets`.
- **2.2 Components** — `FactionCard.tsx`, `Timeline.tsx`, `CityDossier.tsx` (open on
  `ui.selectedEntity`); all pure functions of `WorldState`.
- **2.3 `assets.py`** — two-phase assets: `commit_world_patch` writes `{status:"pending", jobId}`;
  an `asyncio` worker drives a short **separate** Copilot sub-turn that writes/runs local code to
  render an SVG under `$HOME/assets/`, then commits `{status:"ready", ref}` via the single writer,
  bracketed in a synthetic `RUN_STARTED{runId:"asset:<jobId>"} → STATE_DELTA → RUN_FINISHED`.
- **2.4 `agui/events.py` Activity** — `ACTIVITY_SNAPSHOT/DELTA` (role `"activity"`) for gen
  progress + asset status; `ActivityStrip.tsx` renders chips; asset placeholder→fill animation.
- **2.5 Reasoning (optional)** — `ASSISTANT_REASONING*` → `REASONING_MESSAGE_*`;
  `ReasoningPanel.tsx`.

**Exit:** entity panes populate; an `ACTIVITY` "rendering sigil" chip resolves into a filled card.

---

## Phase 3 — Interactivity + frontend tools + HITL

Goal: **drag two factions → war → approve/edit/deny → state + animation.**

- **3.1 `tools.py` UI tools** — `focus_entity`, `zoom_to_city`, `play_event_animation` as
  `define_tool`s whose handlers emit AG-UI `TOOL_CALL_*` to the client and return immediately.
- **3.2 `agui/pending.py` + `request_world_approval`** — a Futures registry keyed by
  `toolCallId`; `request_world_approval(action, summary, payload, responseSchema)` emits the HITL
  tool call and `await`s the Future (no lock held); inbound `tool_result` resolves it; `expiresAt`
  timeout → `cancelled`.
- **3.3 Frontend tools (local-only)** — `useCopilotAction` executors for focus/zoom/animate (never
  re-registered as model tools); `ApprovalCard.tsx` via `renderAndWaitForResponse`
  (approve / edit `editedArgs` / deny).
- **3.4 Interactions** — drag faction→faction → `input "X attacks Y"`; click city → `focus_entity`;
  border-redraw / status-change animations (`framer-motion`/Konva).
- **3.5 Middleware** — `FilterToolCallsMiddleware` to hide internal UI/state tool calls from the
  transcript; `runNextWithState` for chunk normalization.

**Exit:** the war flow (design §6.3) works end to end, including approve-with-edits.

---

## Phase 4 — NPC personas

Goal: **talk to an NPC who knows the world; reveals appear on the DM's timeline.**

- **4.1 `tools.py`** — `begin_npc_dialogue(npcId)` / `end_npc_dialogue()`; persona mode stored on
  the session/world; routes subsequent turns "in character as X, who knows `knows[]`."
- **4.2 `skills/npc_actor/SKILL.md`** — persona discipline; reveal → `apply_world_patch` write-back
  (secret → timeline entry visible to the DM).
- **4.3 `NpcChat.tsx`** — side chat tab; opens from a city dossier/NPC reference; sends turns while
  persona mode is active; closing calls `end_npc_dialogue`.

**Exit:** an in-character conversation that mutates shared world state on reveal.

---

## Phase 5 — Interrupts + branching

Goal: **branch a timeline; resolve an approval across a reconnect.**

- **5.1 Terminal-interrupt HITL path** — alternate to the awaited tool: emit
  `STATE_SNAPSHOT`+`MESSAGES_SNAPSHOT` then `RUN_FINISHED{outcome:interrupt}`; handle inbound
  `resume[]` and re-invoke, emitting `TOOL_CALL_RESULT` for tool-bound interrupts (design §7).
- **5.2 Branching** — `branches[]` + `meta.activeBranchId`; `branch_timeline(eventId)` /
  `switch_branch(branchId)` tools; timeline entries carry `branchId`.
- **5.3 Frontend** — branch toggle UI (canon vs what-if); reconnect (`resumeFromSeq`) replays ring
  buffer or full snapshot; resume a pending interrupt after reload.

**Exit:** create a what-if branch and toggle; an approval issued, disconnect, reconnect, resolve.

---

## Phase 6 — Persistence polish + export + deploy

Goal: **export a campaign book; resume a world later; ship it.**

- **6.1 `export_world(format)`** — flatten the store to a Markdown campaign book / JSON artifact;
  `web/` export button + download.
- **6.2 Cross-world memory** — lean on Copilot SDK session continuity / memory so the agent
  recalls DM style across worlds (design §D-memory); document the boundary.
- **6.3 Reconnect/resume polish** — `resumeFromSeq` correctness, gap → snapshot, `worldHash` check;
  graceful WS reconnect in `aguiWsTransport.ts`.
- **6.4 Deploy + docs** — `azd up`; hosted smoke test (seed → map → war → export); top-level
  `README.md` with run/deploy and a short demo script.

**Exit:** v1 is shippable — the full "co-author a living world" story, hosted on Foundry.

---

## Cross-cutting tasks (do alongside, not at the end)

- **Tests (`server/tests/`)** — unit: `commit.py` (valid/invalid ops, seq/hash, ring buffer),
  `translate.py` (event mapping table), `schema.py` (round-trip). Light integration: a scripted
  session that emits N patches → assert N `STATE_DELTA`s.
- **Observability** — keep the AppInsights wiring from the sample; structured logs around
  `commit_world_patch`, pending-tool resolution, asset jobs.
- **`.env.example`** — `FOUNDRY_PROJECT_ENDPOINT`, `AZURE_AI_MODEL_DEPLOYMENT_NAME`, `AZURE_CLIENT_ID`.
- **Error UX** — `RUN_ERROR` surfaced in the UI; patch-rejection retry loop is invisible to the user.

---

## Sequencing & dependencies

`Phase 0` gates everything. `1 → 2 → 3` are linear (interactions need entities). `4` and `5`
both depend on `3`; `6` depends on `4` + `5`. Within a phase, server schema/commit work precedes
the matching `web/` component. The vertical slice (0 → 1) is the first demoable artifact; ship
nothing user-facing until 0 proves the patch→`STATE_DELTA` loop.

*Plan v1 — 2026-06-09. Pair with `atlas-design.md` (the how) and `atlas-plan.md` (the why).*

---

## Progress log

- **Phase 0 — DONE** (verified live in browser): invocations host + `/invocations_ws`, Copilot
  session (`session_id==worldId`), `apply_world_patch`/`get_world_snapshot` tools, WorldStore +
  single-writer commit, custom AG-UI WS client, live page. Round-trip proven: prompt →
  `apply_world_patch` → `STATE_DELTA` → live UI; durable resume confirmed.
- **Phase 1 — DONE** (compiles + 7/7 unit tests + web build): Pydantic `World` schema +
  `validate_patch`; full RFC-6902 commit with self-describing deltas (carry `meta.lastPatchSeq`/
  `worldHash`) and validation-error-as-tool-failure; per-turn world digest; Konva `MapCanvas`
  with biome palette; worldcraft skill hardened for map quality. Two Phase-0 cosmetic issues
  fixed: client `meta.lastPatchSeq` sync, and server-authoritative worldId reconciliation
  (`world_joined` custom event).
- **Next:** Phase 2 (entities + generative UI + async assets).
- **Phase 2 — DONE** (server imports + web build clean): entity TS types; **FactionCard**
  (with sigil placeholder→fill), **Timeline**, **CityDossier** (slide-in, ruler + residents);
  **ActivityStrip** (ACTIVITY_SNAPSHOT/DELTA chips); reasoning passthrough (REASONING_* →
  collapsible panel); **async asset worker** (`assets.py`) that auto-renders a procedural SVG
  sigil per faction as a two-phase asset (pending→rendering→ready) inside its own synthetic
  asset run, triggered after each turn. Page now a 3-column entity layout (factions · map ·
  timeline) + narration/state. Render efficiency hardened (no double-clone, signature-memoized
  Konva elements). New tests: `tests/ws_roundtrip.mjs`, `tests/ws_phase2_assets.mjs`.
- **Phase 2 verified live** (PASS): faction add → synthetic asset run + ASSET activity + sigil pending→ready (452-byte SVG) against the running agent.
- **Next:** Phase 3 (interactivity + frontend tools + HITL).
- **Phase 3 — DONE** (server imports + web build clean): UI frontend tools (`focus_entity`,
  `zoom_to_city`, `play_event_animation`) emit AG-UI tool calls the browser executes;
  **`request_world_approval`** model-driven HITL that forwards an approval card and AWAITS the
  decision via the pending-Futures registry. **Critical concurrency fix:** turns now run as
  background tasks (`turn_lock`-serialized) so the WS receive loop stays free to read the inbound
  HITL `tool_result` (otherwise: deadlock). Frontend: tool-call accumulation in the hook,
  `ApprovalCard` (approve / edit `editedArgs` / deny), drag-faction-onto-faction → war,
  "Expand this city" button, animation toast. Middleware requirement satisfied by design (UI/state
  tool calls never enter narration, which only accumulates TEXT_MESSAGE_CHUNK). Skill updated to
  drive HITL + UI tools. New test: `tests/ws_phase3_hitl.mjs` (verifies no deadlock).
- **Next:** Phase 4 (NPC personas) / Phase 5 (interrupts + branching).
- **Phase 4 — DONE** (server imports + web build clean): NPC persona mode (design D6). Server:
  `persona.py` (enter/exit persona, persona-aware turn wrapping with reveal-write-back
  instructions), `begin_npc_dialogue`/`end_npc_dialogue` as both control frames AND model tools,
  turn runner switches between worldbuilder digest and persona wrap, emits `run_kind=npc` so the
  client routes the reply; `skills/npc_actor/SKILL.md`. Frontend: `NpcChat` side panel (chat
  bubbles, markdown, streaming), "🎭 Talk" buttons on ruler + NPCs in the dossier, hook tracks
  `npcDialogue`/`npcMessages`/`npcStreaming` and routes NPC-run text into the transcript. New
  test: `tests/ws_phase4_npc.mjs`. Also added markdown rendering for narration (react-markdown).
- **Next:** Phase 5 (interrupts + branching) / Phase 6 (export + deploy).
- **Phase 4 reveal write-back — FIXED & verified live** (PASS): NPC secret reveals now land in
  the world reliably. Root problem: a single persona turn asked the model to BOTH roleplay AND
  call `apply_world_patch` — it either refused (adversarial wrap) or skipped the tool ("no change").
  Final design = **two-phase NPC turn**: (1) persona turn is *pure dialogue* (no tool pressure);
  (2) a separate **scribe pass** runs after it, out of character. The scribe model returns only a
  small JSON verdict (`{"revealed_secret_ids":[...],"timeline":{...}|null}`) over the secrets the
  NPC *holds* (looked up via `secret.holders`/`npc.knows`), and the **write is applied
  deterministically in code** via `commit_world_patch` — never relying on the model to emit a tool
  call. `build_reveal_ops` flips `secrets/<i>/knownToUsers` to include `"player"` and always
  appends a timeline event (synthesized if the model omitted one). Verified: Yseld → secret_001
  `knownToUsers null→["player"]` + timeline entry "Yseld Reveals the Empty Sound", persisted to
  world.json (seq 30). File trace at `/tmp/atlas_scribe.log` (gated by `ATLAS_TRACE`).
- **Next:** Phase 5 (interrupts + branching) / Phase 6 (export + deploy).
- **Phase 5.2 Branching — DONE & verified live (PASS):** canon vs.
  what-if timelines. Server: `branch.py` (`create_branch`/`switch_branch`) + `branch_timeline`/
  `switch_branch` as BOTH model tools AND instant control frames (dual path like npc_dialogue);
  `validate_patch(allow_meta=)` + `WorldStore.apply(allow_meta=)` let trusted server commits write
  `/meta/activeBranchId`; `commit._stamp_branch` server-stamps the active branchId onto every new
  timeline event (model stays out of branch bookkeeping). Schema scaffolding (`branches[]`,
  `meta.activeBranchId`) already existed. Frontend: `BranchBar` (Canon/what-if chips, active
  highlighted, ＋Fork), `Timeline` marks what-if events amber + per-event "⑂ fork", hook exposes
  `forkTimeline`/`switchBranch`, `visibleTimeline()` filters by branch lineage (active + ancestors).
  Offline unit test PASS (stamping, fork, switch, unknown-branch reject). New test:
  `tests/ws_phase5_branch.mjs`. Deferred: 5.1 terminal-interrupt durable-approval path.
- **Next:** Phase 5.2 live verification, then 5.1 (terminal interrupts) or Phase 6.
- **Phase 5.2 Branching upgraded to TRUE divergence (Level A+B) — server verified offline:**
  branches are now genuinely divergent worlds, not just timeline tags. `WorldStore` keeps the active
  branch's full doc in `_world` and inactive branches' content (CONTENT_KEYS = world/map/cities/
  factions/npcs/timeline/secrets/assets) in `_stash`; `create_branch` deep-copies current content
  (forward divergence — fork captures the present, not a historical rewind), `set_active_branch`
  swaps live content; `branches[]`/`meta` stay global so seq is monotonic. Fork/switch replace the
  whole world → emit full `STATE_SNAPSHOT` + clear the ring (post-switch reconnect → full snapshot).
  On-disk format bumped to v2 `{_atlas_version, active, stash}` with legacy fallback (existing
  world.json upgrades on next write). Level B: `digest.build_digest` injects a WHAT-IF banner when
  off-canon so the agent narrates the right branch (cheap alternative to forking the session/Level
  C, which we intentionally skipped — its only gain is prose-bleed prevention at high cost). Mutations
  on a what-if no longer bleed into canon. Tests: `tests/branch_divergence.py` (offline, 6 asserts
  PASS), `tests/ws_phase5_branch.mjs` updated for snapshot-on-switch. Frontend unchanged (hook already
  replaces world on STATE_SNAPSHOT). Deferred: 5.1 terminal interrupts; Level C (session-per-branch).
- **Next:** live WS verification of branching after restart; then 5.1 or Phase 6.
- **Branching fix — fork-from-event now truncates the timeline (chronological + insertion-index
  tiebreak):** previously `fromEventId` was only a label; forking copied the whole timeline. Now
  `WorldStore._truncate_timeline_at` keeps events up to & including the fork event using
  `(year, arrayIndex)` ordering (year alone is NOT a valid key — same-year ties resolved by
  insertion order). Canon retains its full timeline. CAVEAT: only the timeline is rewound; non-
  timeline state (cities/factions/npcs) still reflects the present (true state-rewind would need
  event-sourcing). Test `tests/branch_divergence.py` extended (9 asserts incl. same-year case) PASS.
- **Phase 5.1 Durable HITL — DONE & verified live (PASS):** approvals now survive a WS
  disconnect/reconnect. The pending-approval future + open-card descriptor moved from the
  Connection to `runtime` (`runtime.pending` / `runtime.pending_interrupt`); the turn streams via
  `runtime.emit` so it follows the CURRENT socket after a reload; on disconnect WITH an approval
  pending the turn is preserved (not orphan-cancelled); `hello` re-emits the card to the
  reconnecting client; a new `resume{interrupts:[...]}` control frame (design §7) resolves the same
  future alongside `tool_result`, and the handler emits `TOOL_CALL_RESULT` + an `approval_resolved`
  custom so the card clears. Approval timeout 120s→600s; the turn-timeout net no longer fires while
  an approval is pending. Test `tests/ws_phase5_hitl_durable.mjs` PASS: card shown to A → A drops →
  B reconnects → card re-emitted → resume → turn resumed to RUN_FINISHED and the approved change
  (raze Balehome) committed. Note: durable within the live process (covers reload/disconnect); a
  full server-process restart mid-approval is NOT resumable (SDK turn can't be resurrected) — the
  honest boundary, acceptable for single-player v1.
- **PHASE 5 COMPLETE** (branching incl. true divergence + fork-from-event truncation; durable HITL).
  Next: Phase 6 (export campaign book + cross-world memory + azd deploy + reconnect polish).
- **Phase 6.1 Export — DONE & verified live (PASS):** `export.py` flattens the ACTIVE branch into
  a Markdown campaign book (factions w/ wars+holds, cities, dramatis personae w/ goals, chronicle,
  secrets marked revealed/hidden) or raw JSON; id→name resolution + object-safe `_txt`. Exposed as
  the `export_world` model tool AND an instant control frame, delivered via an `export_ready` custom
  event that the hook turns into a browser download (Blob). Header buttons: ⬇ Campaign Book / ⬇ JSON.
  Exports reflect whichever branch is live (a what-if exports its alternate history). Test
  `tests/ws_phase6_export.mjs` PASS (9.9KB md + 33.6KB valid json).
- **Next:** 6.3 reconnect/resume polish · 6.2 cross-world memory · 6.4 deploy + README.
- **Phase 6.3 Reconnect/resume polish — DONE & verified live (PASS):** client tracks last applied
  seq + canonical worldId and sends `resumeFromSeq` on reconnect (omits on first connect) so blips
  replay buffered deltas instead of re-snapshotting. Server `_on_hello` hardened + emits
  `resync{mode,seq,worldHash}`; `deltas_since` now: seq==cur → [] (in-sync no-op even with empty
  ring), seq>cur → None (client-ahead → snapshot), seq<cur → ring replay or None (gap → snapshot).
  Client self-heals on worldHash mismatch by re-helloing for a full snapshot. Documented server-
  restart flow: world.json + session-store.db restore state+memory from durable session disk; ring
  is empty post-restart so current clients get a 0-delta replay, stale clients a snapshot; in-flight
  turns / pending approvals (RAM) are the only casualties. Test `tests/ws_phase6_reconnect.mjs` PASS.
- **Next:** 6.2 cross-world memory · 6.4 deploy + README. (6.1 export + 6.3 reconnect done.)

## Foundry integration (connect web → deployed hosted agent)
- **Replaces 6.2 (cross-world memory was dropped — we want strict world isolation).** Lets the web
  app connect to a Foundry-DEPLOYED hosted agent (not just the local one), with a Settings page,
  session list, new-session, and session reattach via `agent_session_id`.
- **Server-side gateway in the web container** (`web/server.mjs`, a custom Next server): browser
  can't use DefaultAzureCredential or set WS auth headers, so the gateway brokers it.
  `GET /gateway/sessions` proxies Foundry list-sessions; `WS /gateway/ws` proxies the
  browser↔Foundry `invocations_ws` relay, injecting `Authorization` (DefaultAzureCredential, scope
  `https://ai.azure.com/.default`) + `Foundry-Features: HostedAgents=V1Preview`, and surfacing the
  resolved `x-agent-session-id` (read from the WS upgrade response) as a `GATEWAY_SESSION` frame.
  New session = connect with no `agent_session_id` (relay auto-creates); reattach = pass it.
- **Frontend:** `lib/config.ts` (mode local|foundry, endpoint/project/agent/apiVersion/isolationKey/
  sessionId; localStorage), `useAtlasConfig`, `SettingsPanel` (⚙), `SessionBar` (list/switch/＋new),
  and `useAtlasWorld(config)` reworked to build the URL from config, key the connection on
  base+session+nonce, handle `GATEWAY_SESSION/OPEN/ERROR`, and expose `switchSession`/`newSession`/
  `agentSessionId`/`gatewayError`. Local mode (ws://localhost:8088) preserved as the default.
- **Deploy:** `web/Dockerfile` (+ `.dockerignore`) for ACA; managed identity with RBAC to the
  Foundry project supplies the token via DefaultAzureCredential. Endpoints/shapes pulled from the
  Foundry OpenAPI (`/agents/endpoint/protocols/invocations_ws`, `/agents/{agent}/endpoint/sessions`
  → `AgentSessionResource`). Deps added: `@azure/identity`, `ws`. `npm run dev`/`start` now run
  `server.mjs`. Verified: `tsc` clean + `next build` succeeds. E2E vs a real Foundry agent is the
  user's to run (needs az login / ACA MI + a deployed agent).
- **Foundry connect — VERIFIED LIVE against deployed agent (atlas-agent @ hosted-agents-ncus).**
  Debugged the 400s end-to-end with a real token (DefaultAzureCredential, scope https://ai.azure.com):
  (1) WS path must be host-only + project in `project_name` QUERY + fixed path
  `/api/projects/agents/endpoint/protocols/invocations_ws` (project-in-path → different 400);
  (2) **api-version must be a supported value** — endpoint advertises `1.0,2025-05-15-preview,
  2025-11-15-preview` (the sample's `v1` 400s); defaulted to `2025-11-15-preview`;
  (3) **agent_session_id is REQUIRED on the WS** — omitting it → "Invalid websocket upgrade request".
  Gateway now generates a client-side UUID for "new session" (Foundry adopts it; matches proxy.py)
  and reports it via GATEWAY_SESSION; (4) **gateway must buffer client frames from t0** — the browser's
  `hello` arrives during the token await; registering client.on('message') only after the await
  dropped it → no snapshot. Fixed by attaching the client listener synchronously and flushing on
  upstream open. E2E PASS: browser→/gateway/ws→Foundry → world_joined + STATE_SNAPSHOT + resync.
  REST list-sessions path `{endpoint}/agents/{agent}/endpoint/sessions` confirmed 200. First connect
  has a sandbox cold-start (tens of seconds) — proxy.py warms it; we just wait.
