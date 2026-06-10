# Atlas — Build a World, Live

A statement-piece demo that layers the **AG-UI protocol** on a **Foundry Hosted Agent**. You
type a premise — *"a fading desert empire that worships extinct gods"* — and a map, factions,
a timeline, and NPCs come alive on screen, co-authored by you and the agent. World state is
durable per session; the agent generates the entire world (no external data to seed).

- **`atlas-plan.md`** — the vision (what & why)
- **`atlas-design.md`** — the architecture (how), grounded in the real Copilot SDK + Agent Server
- **`atlas-implementation.md`** — the build plan (phased tasks)

## Architecture (one line)

Browser (AG-UI over WebSocket) ⇄ **Atlas server** (in-process AG-UI bridge + GitHub Copilot SDK
session + world store), running **inside the per-session Foundry VM**. The agent changes the
world only via the `apply_world_patch` tool; each patch becomes an AG-UI `STATE_DELTA` the UI
renders live. Single-player in v1; isolation/durability are platform guarantees (a fresh VM +
disk per session). See `atlas-design.md`.

## Layout

```
server/   # Python invocations host + Copilot SDK + AG-UI bridge (the hosted agent)
web/      # Next.js + AG-UI WebSocket client (the browser)
```

## Run locally

### Server
```bash
cd server
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # fill FOUNDRY_PROJECT_ENDPOINT + AZURE_AI_MODEL_DEPLOYMENT_NAME
python main.py         # serves /invocations and /invocations_ws on :8088
```
Auth: uses `DefaultAzureCredential` locally (run `az login`); the hosted deployment uses its
Managed Identity (`AZURE_CLIENT_ID`).

### Web
```bash
cd web
npm install
# point the client at the server's WebSocket (default: ws://localhost:8088/invocations_ws)
export NEXT_PUBLIC_ATLAS_WS=ws://localhost:8088/invocations_ws
npm run dev            # http://localhost:3000
```

Type a premise and watch the live world JSON update as the agent commits patches.

## Test
```bash
cd server && pip install pytest && PYTHONPATH=. pytest tests/ -q
```

## Deploy (hosted on Foundry)
```bash
cd server && azd up    # reuses an existing Foundry project/model (see azure.yaml)
```

## Status

Phase 0 (spike) is implemented end to end: prompt → `apply_world_patch` → `STATE_DELTA` →
live state in the browser. Subsequent phases (map canvas, entities, HITL, NPCs, branching,
export) are tracked in `atlas-implementation.md`.

### Phase-0 spike note — HITL pending-tool ceiling (R7)
The terminal-interrupt-free HITL path (`request_world_approval`, Phase 3) holds a tool call open
while it awaits the browser. Before relying on long approvals, measure the **max time a custom
tool call can stay pending** before the hosted runtime times out the turn (deploy, register a
tool that sleeps N seconds, increase N until the turn errors). Cap `expiresAt` below that bound,
and route longer approvals to the AG-UI terminal-interrupt path (design §7).
