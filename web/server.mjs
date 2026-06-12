// Custom Next.js server + Foundry gateway (runs in the same ACA container).
//
// The browser cannot use DefaultAzureCredential or set an Authorization header on a WebSocket, so
// this server-side gateway brokers the connection to a Foundry-hosted agent:
//   • mints a bearer token via DefaultAzureCredential (the ACA managed identity / local az login),
//   • GET  /gateway/sessions  → proxies Foundry "list sessions",
//   • WS   /gateway/ws        → proxies the browser↔Foundry invocations_ws relay, injecting the
//     Authorization + Foundry-Features headers and surfacing the resolved x-agent-session-id.
// Non-secret config (endpoint / project / agent / api-version / session) is supplied by the browser
// as query params; credentials never leave the server.

import { createServer } from "node:http";
import { parse } from "node:url";
import { randomUUID } from "node:crypto";
import next from "next";
import { WebSocketServer, WebSocket } from "ws";
import { DefaultAzureCredential } from "@azure/identity";

const dev = process.env.NODE_ENV !== "production";
const port = parseInt(process.env.PORT || "3000", 10);
const hostname = process.env.HOSTNAME || "0.0.0.0";

const TOKEN_SCOPE = process.env.FOUNDRY_TOKEN_SCOPE || "https://ai.azure.com/.default";
const FOUNDRY_FEATURES = "HostedAgents=V1Preview";

const credential = new DefaultAzureCredential();
let tokenCache = { token: null, exp: 0 };
async function getToken() {
  const now = Date.now();
  if (tokenCache.token && tokenCache.exp - now > 60_000) return tokenCache.token;
  const t = await credential.getToken(TOKEN_SCOPE);
  if (!t?.token) throw new Error("failed to acquire Azure token");
  tokenCache = { token: t.token, exp: t.expiresOnTimestamp ?? now + 5 * 60_000 };
  return t.token;
}

// Normalize the project endpoint (e.g. https://acct.services.ai.azure.com/api/projects/proj).
function cleanEndpoint(ep) {
  return String(ep || "").replace(/\/+$/, "");
}

function authHeaders(token, isolationKey) {
  const h = { Authorization: `Bearer ${token}`, "Foundry-Features": FOUNDRY_FEATURES };
  if (isolationKey) h["x-ms-user-isolation-key"] = isolationKey;
  return h;
}

// ── REST: list sessions ───────────────────────────────────────────────────────
async function listSessions(q) {
  const endpoint = cleanEndpoint(q.endpoint);
  const agent = q.agent;
  const apiVersion = q.apiVersion;
  if (!endpoint || !agent || !apiVersion) {
    return { status: 400, body: { error: "endpoint, agent, and apiVersion are required" } };
  }
  const token = await getToken();
  const params = new URLSearchParams({ "api-version": apiVersion, order: "desc" });
  if (q.limit) params.set("limit", q.limit);
  const url = `${endpoint}/agents/${encodeURIComponent(agent)}/endpoint/sessions?${params}`;
  const res = await fetch(url, { headers: authHeaders(token, q.isolationKey) });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  return { status: res.status, body };
}

// ── WS: proxy browser ↔ Foundry relay ─────────────────────────────────────────
// Build the upstream Foundry WS URL. Mirrors the official sample proxy.py exactly: take only the
// HOST from the project endpoint, put the project name in the `project_name` QUERY param (NOT the
// path), and use the fixed path `/api/projects/agents/endpoint/protocols/invocations_ws`. The
// `Foundry-Features` value is sent as a header only (no query param).
function buildUpstreamWsUrl(q) {
  const endpoint = cleanEndpoint(q.endpoint);
  let host = endpoint;
  let project = "";
  try {
    const u = new URL(endpoint);
    host = u.host;
    // Project is the last path segment of /api/projects/{project}.
    const segs = u.pathname.replace(/\/+$/, "").split("/");
    project = segs[segs.length - 1] || "";
  } catch {
    /* fall through with raw endpoint as host */
  }
  const params = new URLSearchParams({
    project_name: project || "",
    agent_name: q.agent || "",
    "api-version": q.apiVersion || "2025-11-15-preview",
  });
  // The WS endpoint REQUIRES agent_session_id — without it the relay 400s ("Invalid websocket
  // upgrade request"). The caller resolves/generates one before dialing (see proxyWs).
  if (q.sessionId) params.set("agent_session_id", q.sessionId);
  return `wss://${host}/api/projects/agents/endpoint/protocols/invocations_ws?${params}`;
}

async function proxyWs(client, q) {
  const send = (obj) => { try { client.send(JSON.stringify(obj)); } catch {} };

  // Buffer client→upstream frames from the VERY start. The browser sends `hello` immediately on
  // open, which can arrive while we're still awaiting the token / upstream connect; if we attached
  // this listener later we'd DROP that hello and the agent would never send a snapshot.
  const pendingFromClient = [];
  let upstream = null;
  client.on("message", (data, isBinary) => {
    if (upstream && upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary });
    else pendingFromClient.push({ data, isBinary });
  });
  client.on("close", () => { try { upstream?.close(); } catch {} });
  client.on("error", () => { try { upstream?.close(); } catch {} });

  let token;
  try {
    token = await getToken();
  } catch (e) {
    send({ type: "GATEWAY_ERROR", message: `auth failed: ${e.message}` });
    client.close();
    return;
  }
  // Ensure a session id: the WS endpoint mandates agent_session_id. If the browser didn't supply one
  // (a "new session"), generate a client-side UUID — Foundry adopts it as the session id (matches
  // the official proxy.py behavior). Report it so the UI can track / list / reattach.
  const sessionId = q.sessionId && String(q.sessionId).trim() ? String(q.sessionId).trim() : randomUUID();
  send({ type: "GATEWAY_SESSION", agentSessionId: sessionId });
  const url = buildUpstreamWsUrl({ ...q, sessionId });
  console.log("[gateway] dialing upstream:", url);
  const headers = authHeaders(token, q.isolationKey);
  upstream = new WebSocket(url, { headers });

  // Also honor a server-issued session id if the relay returns one on the upgrade response.
  upstream.on("upgrade", (res) => {
    const sid = res.headers["x-agent-session-id"] || res.headers["x-ms-agent-session-id"];
    console.log("[gateway] upstream upgrade", res.statusCode, "x-agent-session-id=", sid || "(none)");
    if (sid && String(sid) !== sessionId) send({ type: "GATEWAY_SESSION", agentSessionId: String(sid) });
  });
  upstream.on("open", () => {
    send({ type: "GATEWAY_OPEN" });
    for (const m of pendingFromClient.splice(0)) upstream.send(m.data, { binary: m.isBinary });
  });
  upstream.on("message", (data, isBinary) => {
    if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary });
  });
  upstream.on("close", (code, reason) => {
    if (client.readyState === WebSocket.OPEN) client.close(code >= 1000 && code <= 4999 ? code : 1011, reason?.toString().slice(0, 120));
  });
  upstream.on("unexpected-response", (_req, res) => {
    let body = "";
    res.on("data", (c) => (body += c));
    res.on("end", () => {
      console.error(`[gateway] upstream ${res.statusCode} ${res.statusMessage}`, "body=", body.slice(0, 500));
      send({ type: "GATEWAY_ERROR", message: `upstream ${res.statusCode}: ${body.slice(0, 300)}` });
      client.close();
    });
  });
  upstream.on("error", (e) => {
    send({ type: "GATEWAY_ERROR", message: `upstream error: ${e.message}` });
    try { client.close(); } catch {}
  });
}

// ── boot ───────────────────────────────────────────────────────────────────────
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

await app.prepare();
// getUpgradeHandler() accesses the prepared server, so resolve it after prepare().
const upgradeHandler = app.getUpgradeHandler ? app.getUpgradeHandler() : null;

const server = createServer(async (req, res) => {
  const parsed = parse(req.url, true);
  if (parsed.pathname === "/gateway/sessions" && req.method === "GET") {
    try {
      const { status, body } = await listSessions(parsed.query);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    } catch (e) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: String(e?.message || e) }));
    }
    return;
  }
  if (parsed.pathname === "/gateway/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  return handle(req, res, parsed);
});

const wss = new WebSocketServer({ noServer: true });
wss.on("connection", (client, req) => {
  const { query } = parse(req.url, true);
  proxyWs(client, query);
});

server.on("upgrade", (req, socket, head) => {
  const { pathname } = parse(req.url, true);
  if (pathname === "/gateway/ws") {
    wss.handleUpgrade(req, socket, head, (client) => wss.emit("connection", client, req));
  } else if (upgradeHandler) {
    upgradeHandler(req, socket, head); // Next.js dev HMR
  } else {
    socket.destroy();
  }
});

server.listen(port, hostname, () => {
  console.log(`> Atlas web + Foundry gateway ready on http://${hostname}:${port} (dev=${dev})`);
});
