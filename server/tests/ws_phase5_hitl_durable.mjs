// Phase 5.1 — durable HITL approval across a disconnect/reconnect.
// 1) client A triggers a destructive change -> approval card appears
// 2) A disconnects WITHOUT resolving (simulates a page reload)
// 3) client B reconnects -> the SAME approval card is re-emitted from durable runtime state
// 4) B resolves it via a `resume` frame -> the held turn continues to RUN_FINISHED
const WORLD = "world_hitl_durable";
const PROMPT = "Raze the city Balehome to the ground — destroy it utterly. Ask me to approve first before you change anything.";
let tcid = null, sawCardA = false, sawCardB = false, finishedAfterResume = false;
let phase = "A";

function connect(onEvent) {
  const ws = new WebSocket("ws://localhost:8088/invocations_ws");
  ws.onopen = () => ws.send(JSON.stringify({ type: "hello", worldId: WORLD }));
  ws.onmessage = (ev) => onEvent(ws, JSON.parse(ev.data));
  return ws;
}

// ── Phase A: trigger approval, then drop the socket once the card shows ──
const a = connect((ws, e) => {
  if (e.type === "STATE_SNAPSHOT") { console.log("[A] joined; sending destructive prompt"); ws.send(JSON.stringify({ type: "input", text: PROMPT })); }
  else if (e.type === "TOOL_CALL_START" && e.toolCallName === "request_world_approval") {
    tcid = e.toolCallId; sawCardA = true;
    console.log("[A] approval card received, tcid=", tcid, "— dropping socket WITHOUT resolving");
    setTimeout(() => { ws.close(); startB(); }, 150);
  }
});

function startB() {
  phase = "B";
  console.log("[B] reconnecting…");
  const b = connect((ws, e) => {
    if (e.type === "TOOL_CALL_START" && e.toolCallName === "request_world_approval") {
      sawCardB = true;
      console.log("[B] approval card RE-EMITTED on reconnect, tcid=", e.toolCallId);
      console.log("[B] resolving via resume{approved:true}");
      ws.send(JSON.stringify({ type: "resume", interrupts: [{ toolCallId: e.toolCallId, payload: { approved: true } }] }));
    }
    else if (e.type === "STATE_DELTA") { /* the approved change lands */ }
    else if (e.type === "RUN_FINISHED") {
      finishedAfterResume = true;
      console.log("[B] RUN_FINISHED after resume");
      const pass = sawCardA && sawCardB && finishedAfterResume;
      console.log("\n── PHASE 5.1 DURABLE HITL ──");
      console.log("card shown to A          :", sawCardA ? "✓" : "✗");
      console.log("card re-emitted to B     :", sawCardB ? "✓" : "✗");
      console.log("turn resumed to finish   :", finishedAfterResume ? "✓" : "✗");
      console.log("\nRESULT:", pass ? "PASS ✓" : "FAIL ✗");
      setTimeout(() => { ws.close(); process.exit(pass ? 0 : 2); }, 300);
    }
    else if (e.type === "RUN_ERROR") { console.log("[B] RUN_ERROR:", e.message); }
  });
}

setTimeout(() => { console.log("timeout; sawCardA=", sawCardA, "sawCardB=", sawCardB, "finished=", finishedAfterResume); process.exit(3); }, 180000);
