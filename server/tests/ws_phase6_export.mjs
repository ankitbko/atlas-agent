// Phase 6.1 — world export over the control frame. Verifies export_ready arrives with a non-empty
// campaign book (markdown) and a JSON snapshot.
const ws = new WebSocket("ws://localhost:8088/invocations_ws");
let got = {};
ws.onopen = () => ws.send(JSON.stringify({ type: "hello", worldId: "world_export" }));
ws.onmessage = (ev) => {
  const e = JSON.parse(ev.data);
  if (e.type === "STATE_SNAPSHOT") { ws.send(JSON.stringify({ type: "export_world", format: "markdown" })); }
  else if (e.type === "CUSTOM" && e.name === "export_ready") {
    got[e.value.format] = e.value;
    console.log(`export_ready: format=${e.value.format} file=${e.value.filename} bytes=${(e.value.content||"").length}`);
    if (e.value.format === "markdown") {
      ws.send(JSON.stringify({ type: "export_world", format: "json" }));
    } else {
      const md = got.markdown, js = got.json;
      const pass = md && md.content && md.content.includes("#") && md.filename.endsWith(".md")
        && js && js.content && js.filename.endsWith(".json") && (() => { try { JSON.parse(js.content); return true; } catch { return false; } })();
      console.log("\n── PHASE 6.1 EXPORT ──");
      console.log("markdown campaign book :", md && md.content.includes("#") ? "✓" : "✗");
      console.log("json snapshot valid    :", (() => { try { JSON.parse(js.content); return "✓"; } catch { return "✗"; } })());
      console.log("\nRESULT:", pass ? "PASS ✓" : "FAIL ✗");
      setTimeout(() => { ws.close(); process.exit(pass ? 0 : 2); }, 200);
    }
  }
};
setTimeout(() => { console.log("timeout"); process.exit(3); }, 15000);
