// Phase 4 NPC persona round-trip: begin dialogue with an NPC, send a message, expect the agent
// to reply (as the NPC) routed under a run_kind=npc context. Optionally a reveal writes back.

const URL = process.env.ATLAS_WS || "ws://localhost:8088/invocations_ws";
const WORLD_ID = process.env.WORLD_ID || "world_npc_" + Math.random().toString(36).slice(2, 8);

const ws = new WebSocket(URL);
let world = null;
let npcId = null, npcName = null;
let dialogueActive = false;
let npcRun = null;
let reply = "";
let mainDone = false;

ws.onopen = () => ws.send(JSON.stringify({ type: "hello", worldId: WORLD_ID }));

ws.onmessage = (ev) => {
  const e = JSON.parse(ev.data);
  switch (e.type) {
    case "STATE_SNAPSHOT": {
      world = e.snapshot;
      const npc = (world.npcs ?? [])[0];
      if (!npc) { console.log("No NPCs in world — seed one first."); process.exit(0); }
      npcId = npc.id; npcName = npc.name;
      console.log("Talking to:", npcId, npcName, "| role:", npc.role);
      ws.send(JSON.stringify({ type: "begin_npc_dialogue", npcId }));
      break;
    }
    case "CUSTOM":
      if (e.name === "npc_dialogue" && e.value?.active) {
        dialogueActive = true;
        console.log("← npc_dialogue active:", e.value.npcName);
        ws.send(JSON.stringify({ type: "input", text: "Stranger, who are you and what do you want in this land? Speak plainly." }));
        console.log("→ asked the NPC a question");
      } else if (e.name === "run_kind" && e.value?.kind === "npc") {
        npcRun = e.value.runId;
        console.log("← run_kind=npc for", e.value.npcName);
      }
      break;
    case "TEXT_MESSAGE_CHUNK":
      if (npcRun) reply += e.delta ?? "";
      break;
    case "RUN_STARTED":
      if (!String(e.runId).startsWith("asset:") && !npcRun) {/* main run id captured via run_kind */}
      break;
    case "RUN_FINISHED":
      if (e.runId === npcRun) { mainDone = true; finish(); }
      break;
    case "RUN_ERROR":
      console.log("← RUN_ERROR:", e.message); finish();
      break;
  }
};

ws.onerror = (e) => { console.error("WS error:", e.message || e); process.exit(1); };

function finish() {
  console.log("\n── PHASE 4 NPC RESULTS ──────────────────");
  console.log("dialogue activated :", dialogueActive ? "✓" : "✗");
  console.log("npc run tagged     :", npcRun ? "✓" : "✗");
  console.log("in-character reply :", reply.trim() ? "✓" : "✗");
  console.log("\nNPC said:\n ", reply.trim().slice(0, 400));
  const pass = dialogueActive && !!npcRun && !!reply.trim();
  console.log("\nRESULT:", pass ? "PASS ✓" : "INCONCLUSIVE");
  // end the dialogue cleanly
  ws.send(JSON.stringify({ type: "end_npc_dialogue" }));
  setTimeout(() => { ws.close(); process.exit(pass ? 0 : 2); }, 300);
}

setTimeout(() => { console.log("\n[timeout]"); finish(); }, 120000);
