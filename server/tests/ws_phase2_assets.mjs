// Phase 2 round-trip: verifies the async asset worker + activity events.
// Adds a NEW faction, then watches (after the main turn finishes) for:
//   - a NEW sigil asset (not present at join) transitioning pending → ready with an SVG ref
//   - an ASSET activity (rendering → done)
//   - a synthetic asset run (RUN_STARTED runId "asset:...")

const URL = process.env.ATLAS_WS || "ws://localhost:8088/invocations_ws";
const WORLD_ID = process.env.WORLD_ID || "world_p2_" + Math.random().toString(36).slice(2, 8);
// Unique name each run so the agent always adds a genuinely new faction (the durable world
// accumulates state across runs, so a fixed name would be a no-op duplicate).
const FACTION = "The " + ["Iron", "Amber", "Hollow", "Verdant", "Pale", "Cinder", "Tide", "Dusk"][Math.floor(Math.random() * 8)] + "-" + Math.random().toString(36).slice(2, 6) + " Order";

const ws = new WebSocket(URL);
let world = null;
let activitySeen = false;
let assetRunSeen = false;
let snapshotSeen = false;
let mainRunDone = false;
let baselineAssetIds = new Set();
let mainRunId = null;

function apply(doc, ops) {
  for (const op of ops) {
    const parts = op.path.split("/").slice(1).map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
    let obj = doc;
    for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
    const last = parts[parts.length - 1];
    if (op.op === "add") {
      if (last === "-" && Array.isArray(obj)) obj.push(op.value);
      else if (Array.isArray(obj)) obj.splice(Number(last), 0, op.value);
      else obj[last] = op.value;
    } else if (op.op === "replace") obj[last] = op.value;
    else if (op.op === "remove") Array.isArray(obj) ? obj.splice(Number(last), 1) : delete obj[last];
  }
  return doc;
}

const sigils = () => (world?.assets ?? []).filter((a) => a.kind === "sigil");
const newReadySigil = () =>
  sigils().find(
    (a) => !baselineAssetIds.has(a.id) && a.status === "ready" && typeof a.ref === "string" && a.ref.includes("<svg")
  );

ws.onopen = () => ws.send(JSON.stringify({ type: "hello", worldId: WORLD_ID }));

ws.onmessage = (ev) => {
  const e = JSON.parse(ev.data);
  if (e.type === "STATE_SNAPSHOT") {
    world = e.snapshot;
    snapshotSeen = true;
    baselineAssetIds = new Set((world.assets ?? []).map((a) => a.id));
    console.log(`← join: ${world.factions?.length ?? 0} factions, ${baselineAssetIds.size} existing assets`);
    ws.send(JSON.stringify({ type: "input", text: `Add one new faction called '${FACTION}' (a secretive order of desert glassmiths). Just the faction; keep everything else unchanged.` }));
    console.log(`→ input: add faction '${FACTION}'`);
  } else if (e.type === "STATE_DELTA") {
    if (world) world = apply(world, e.delta);
  } else if (e.type === "RUN_STARTED") {
    if (String(e.runId).startsWith("asset:")) {
      assetRunSeen = true;
      console.log("← RUN_STARTED (synthetic asset run):", e.runId);
    } else if (!mainRunId) {
      mainRunId = e.runId;
    }
  } else if (e.type === "RUN_FINISHED") {
    if (e.runId === mainRunId) {
      mainRunDone = true;
      console.log(`← main RUN_FINISHED | factions: ${world?.factions?.length ?? 0} | sigils: ${sigils().length}`);
    }
  } else if (e.type === "RUN_ERROR") {
    console.log("← RUN_ERROR:", e.message);
  } else if (e.type === "ACTIVITY_SNAPSHOT" && e.activityType === "ASSET") {
    activitySeen = true;
    console.log("← ACTIVITY ASSET:", JSON.stringify(e.content));
  } else if (e.type === "ACTIVITY_DELTA" && e.activityType === "ASSET") {
    console.log("← ACTIVITY ASSET Δ:", JSON.stringify(e.patch));
  }
};

ws.onerror = (e) => { console.error("WS error:", e.message || e); process.exit(1); };

let waited = 0;
const poll = setInterval(() => {
  waited += 1;
  if (mainRunDone && newReadySigil()) {
    const r = newReadySigil();
    console.log("← NEW sigil READY for", r.ownerId, "— svg bytes:", r.ref.length);
    finish();
  } else if (waited > 90) {
    finish();
  }
}, 1000);

function finish() {
  clearInterval(poll);
  const ready = newReadySigil();
  console.log("\n── PHASE 2 RESULTS ───────────────────────");
  console.log("snapshot on join       :", snapshotSeen ? "✓" : "✗");
  console.log("main turn finished     :", mainRunDone ? "✓" : "✗");
  console.log("ASSET activity seen    :", activitySeen ? "✓" : "✗");
  console.log("synthetic asset run    :", assetRunSeen ? "✓" : "✗");
  console.log("new sigil pending→ready:", ready ? `✓ (${ready.ownerId}, ${ready.ref.length} bytes)` : "✗");
  const pass = snapshotSeen && mainRunDone && activitySeen && assetRunSeen && !!ready;
  console.log("\nRESULT:", pass ? "PASS ✓" : "INCONCLUSIVE (check above)");
  ws.close();
  process.exit(pass ? 0 : 2);
}
