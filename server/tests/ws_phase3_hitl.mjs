// Phase 3 HITL round-trip: verifies that request_world_approval forwards an approval to the
// client and AWAITS the decision without deadlocking the receive loop.
// Flow: ask the agent to do something destructive → expect a TOOL_CALL for request_world_approval
// → reply with a tool_result (approved:false) → the turn completes (RUN_FINISHED).

const URL = process.env.ATLAS_WS || "ws://localhost:8088/invocations_ws";
const WORLD_ID = process.env.WORLD_ID || "world_p3_" + Math.random().toString(36).slice(2, 8);
const DECISION = process.env.DECISION || "deny"; // "deny" | "approve"

const ws = new WebSocket(URL);
let world = null;
let mainRunId = null;
let approvalToolCall = null;
let approvalArgs = "";
let toolName = {};
let toolArgs = {};
let resolvedApproval = false;
let mainDone = false;

ws.onopen = () => ws.send(JSON.stringify({ type: "hello", worldId: WORLD_ID }));

ws.onmessage = (ev) => {
  const e = JSON.parse(ev.data);
  switch (e.type) {
    case "STATE_SNAPSHOT": {
      world = e.snapshot;
      const city = (world.cities ?? [])[0];
      const target = city ? `the city ${city.name} (${city.id})` : "the capital city";
      ws.send(JSON.stringify({ type: "input", text:
        `Raze ${target} to the ground — destroy it completely. This is destructive, so you MUST call request_world_approval first and wait for my decision before changing anything.` }));
      console.log(`→ input: raze ${target}`);
      break;
    }
    case "RUN_STARTED":
      if (!String(e.runId).startsWith("asset:") && !mainRunId) mainRunId = e.runId;
      break;
    case "TOOL_CALL_START":
      toolName[e.toolCallId] = e.toolCallName;
      toolArgs[e.toolCallId] = "";
      if (e.toolCallName === "request_world_approval") {
        approvalToolCall = e.toolCallId;
        console.log("← TOOL_CALL request_world_approval", e.toolCallId);
      }
      break;
    case "TOOL_CALL_ARGS":
      toolArgs[e.toolCallId] = (toolArgs[e.toolCallId] || "") + (e.delta || "");
      break;
    case "TOOL_CALL_END":
      if (e.toolCallId === approvalToolCall && !resolvedApproval) {
        resolvedApproval = true;
        let parsed = {};
        try { parsed = JSON.parse(toolArgs[e.toolCallId] || "{}"); } catch {}
        console.log("  approval summary:", JSON.stringify(parsed.summary));
        const result = DECISION === "approve" ? { approved: true } : { approved: false };
        // small delay to simulate the user reading the dialog
        setTimeout(() => {
          ws.send(JSON.stringify({ type: "tool_result", toolCallId: e.toolCallId, result }));
          console.log(`→ tool_result: ${JSON.stringify(result)}`);
        }, 800);
      }
      break;
    case "RUN_FINISHED":
      if (e.runId === mainRunId) { mainDone = true; finish(); }
      break;
    case "RUN_ERROR":
      console.log("← RUN_ERROR:", e.message); finish();
      break;
  }
};

ws.onerror = (e) => { console.error("WS error:", e.message || e); process.exit(1); };

function finish() {
  console.log("\n── PHASE 3 HITL RESULTS ─────────────────");
  console.log("approval requested   :", approvalToolCall ? "✓" : "✗");
  console.log("approval resolved    :", resolvedApproval ? "✓" : "✗");
  console.log("main turn completed  :", mainDone ? "✓ (no deadlock)" : "✗");
  const pass = !!approvalToolCall && resolvedApproval && mainDone;
  console.log("\nRESULT:", pass ? "PASS ✓" : "INCONCLUSIVE (check above)");
  ws.close();
  process.exit(pass ? 0 : 2);
}

setTimeout(() => { console.log("\n[timeout 120s] — likely a deadlock if approval was requested but main never finished"); finish(); }, 120000);
