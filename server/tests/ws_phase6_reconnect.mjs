// Phase 6.3 — reconnect/resume polish. Verifies the hello/resync handshake:
//  A) first connect (no resumeFromSeq) -> full snapshot + resync{mode:snapshot}
//  B) reconnect at current seq        -> replay with 0 deltas (already in sync)
//  C) reconnect ahead of server       -> guarded back to a full snapshot
const WORLD = "world_reconnect";

function run(helloFrame) {
  return new Promise((resolve) => {
    const ws = new WebSocket("ws://localhost:8088/invocations_ws");
    let snapshots = 0, deltas = 0, resync = null;
    ws.onopen = () => ws.send(JSON.stringify(helloFrame));
    ws.onmessage = (ev) => {
      const e = JSON.parse(ev.data);
      if (e.type === "STATE_SNAPSHOT") snapshots++;
      else if (e.type === "STATE_DELTA") deltas++;
      else if (e.type === "CUSTOM" && e.name === "resync") {
        resync = e.value;
        setTimeout(() => { ws.close(); resolve({ snapshots, deltas, resync }); }, 120);
      }
    };
    setTimeout(() => { ws.close(); resolve({ snapshots, deltas, resync, timeout: true }); }, 8000);
  });
}

(async () => {
  const a = await run({ type: "hello", worldId: WORLD });
  const S = a.resync?.seq;
  console.log("A first connect   :", JSON.stringify(a));
  const b = await run({ type: "hello", worldId: WORLD, resumeFromSeq: S });
  console.log("B resume @seq     :", JSON.stringify(b));
  const c = await run({ type: "hello", worldId: WORLD, resumeFromSeq: S + 100 });
  console.log("C resume ahead    :", JSON.stringify(c));

  const passA = a.resync?.mode === "snapshot" && a.snapshots === 1 && typeof S === "number" && !!a.resync?.worldHash;
  const passB = b.resync?.mode === "replay" && b.deltas === 0 && b.resync?.seq === S;
  const passC = c.resync?.mode === "snapshot" && c.snapshots === 1;
  console.log("\n── PHASE 6.3 RECONNECT ──");
  console.log("A snapshot+resync+hash :", passA ? "✓" : "✗");
  console.log("B in-sync replay (0\u0394) :", passB ? "✓" : "✗");
  console.log("C client-ahead\u2192snapshot:", passC ? "✓" : "✗");
  const pass = passA && passB && passC;
  console.log("\nRESULT:", pass ? "PASS ✓" : "FAIL ✗");
  process.exit(pass ? 0 : 2);
})();
