// Deterministic AG-UI round-trip test against the running Atlas agent.
// Connects to /invocations_ws, sends hello, then a small scoped turn, and reports:
//  - that STATE_SNAPSHOT arrives on join
//  - that narration streams (TEXT_MESSAGE_CHUNK)
//  - that STATE_DELTAs are self-describing (carry /meta/lastPatchSeq) [Phase 1 fix]
//  - tile/city/timeline counts before vs after [proves the live patch loop]

const URL = process.env.ATLAS_WS || "ws://localhost:8088/invocations_ws";
const WORLD_ID = process.env.WORLD_ID || ("world_test_" + Math.random().toString(36).slice(2, 8));
const PROMPT =
  process.env.PROMPT ||
  "Append exactly two new tiles to the east edge of the map (a grassland and an oasis) and add one timeline event titled 'The Green Verge' for their discovery. Keep all other state unchanged.";

const counts = (w) => ({
  tiles: w?.map?.tiles?.length ?? 0,
  cities: w?.cities?.length ?? 0,
  timeline: w?.timeline?.length ?? 0,
  seq: w?.meta?.lastPatchSeq ?? 0,
});

const ws = new WebSocket(URL);
let world = null;
let narration = "";
let deltaCount = 0;
let selfDescribingDeltas = 0;
let runFinished = false;
let before = null;

function applyOps(doc, ops) {
  // tiny RFC-6902 applier for the ops we expect (add/replace on arrays/objects)
  for (const op of ops) {
    const parts = op.path.split("/").slice(1).map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
    let obj = doc;
    for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
    const last = parts[parts.length - 1];
    if (op.op === "add") {
      if (last === "-" && Array.isArray(obj)) obj.push(op.value);
      else if (Array.isArray(obj)) obj.splice(Number(last), 0, op.value);
      else obj[last] = op.value;
    } else if (op.op === "replace") {
      obj[last] = op.value;
    } else if (op.op === "remove") {
      if (Array.isArray(obj)) obj.splice(Number(last), 1);
      else delete obj[last];
    }
  }
  return doc;
}

ws.onopen = () => ws.send(JSON.stringify({ type: "hello", worldId: WORLD_ID }));

ws.onmessage = (ev) => {
  const e = JSON.parse(ev.data);
  switch (e.type) {
    case "STATE_SNAPSHOT":
      world = e.snapshot;
      before = counts(world);
      console.log("← STATE_SNAPSHOT  join:", JSON.stringify(before));
      // fire the turn once we have the baseline
      ws.send(JSON.stringify({ type: "input", text: PROMPT }));
      console.log("→ input:", PROMPT);
      break;
    case "STATE_DELTA":
      deltaCount++;
      if (e.delta.some((o) => o.path === "/meta/lastPatchSeq")) selfDescribingDeltas++;
      if (world) world = applyOps(world, e.delta);
      break;
    case "TEXT_MESSAGE_CHUNK":
      narration += e.delta ?? "";
      break;
    case "RUN_FINISHED":
      runFinished = true;
      finish();
      break;
    case "RUN_ERROR":
      console.log("← RUN_ERROR:", e.message);
      runFinished = true;
      finish();
      break;
  }
};

ws.onerror = (e) => {
  console.error("WS error:", e.message || e);
  process.exit(1);
};

function finish() {
  const after = counts(world);
  console.log("← RUN_FINISHED");
  console.log("\n── RESULTS ───────────────────────────────");
  console.log("STATE_DELTAs received        :", deltaCount);
  console.log("…self-describing (meta seq)  :", selfDescribingDeltas, selfDescribingDeltas === deltaCount && deltaCount > 0 ? "✓ all" : "");
  console.log("narration chars streamed     :", narration.length);
  console.log("narration (first 160)        :", JSON.stringify(narration.slice(0, 160)));
  console.log("counts before                :", JSON.stringify(before));
  console.log("counts after                 :", JSON.stringify(after));
  console.log("Δ tiles                      :", after.tiles - before.tiles);
  console.log("Δ timeline                   :", after.timeline - before.timeline);
  console.log("seq advanced                 :", before.seq, "→", after.seq);
  ws.close();
  const ok =
    deltaCount > 0 &&
    selfDescribingDeltas === deltaCount &&
    narration.length > 0 &&
    after.seq > before.seq;
  console.log("\nRESULT:", ok ? "PASS ✓" : "INCONCLUSIVE (check above)");
  process.exit(ok ? 0 : 2);
}

setTimeout(() => {
  if (!runFinished) {
    console.log("\n[timeout] no RUN_FINISHED within 120s");
    finish();
  }
}, 120000);
