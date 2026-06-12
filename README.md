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
npm run dev            # custom Next server + Foundry gateway → http://localhost:3000
```

Type a premise and watch the live world JSON update as the agent commits patches.

## Connecting to a Foundry-hosted agent

By default the web app talks to the **local** agent (`ws://localhost:8088`). To connect to an
agent **deployed on Foundry**, open **⚙ Settings** in the UI and switch to *Foundry hosted agent*:

- **Project endpoint** — `https://{acct}.services.ai.azure.com/api/projects/{project}`
- **Project name**, **Agent name**, **API version** (e.g. `2025-05-15-preview`)
- optional **user isolation key** (`x-ms-user-isolation-key`) to scope sessions per end user

The browser never holds credentials. The Next.js **custom server (`server.mjs`) embeds a gateway**
that authenticates with `DefaultAzureCredential` and brokers the connection:

- `GET /gateway/sessions` → proxies Foundry *list sessions*
- `WS /gateway/ws` → proxies the browser ↔ Foundry `invocations_ws` relay, injecting the
  `Authorization` + `Foundry-Features` headers and surfacing the resolved `x-agent-session-id`

**Sessions:** the **Session** bar lists the agent's sessions; pick one to reattach (via
`agent_session_id`), or **＋ New** to start a fresh one (the service auto-creates it and returns the
new id). Each session is an isolated world — **state never crosses sessions** (world isolation by
design).

**Deploy the web app (ACA):** build the container (`web/Dockerfile`) and run it on Azure Container
Apps with a **managed identity** that has RBAC to call the Foundry project; `DefaultAzureCredential`
picks it up automatically. Locally, `az login` provides the token.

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
