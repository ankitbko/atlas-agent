// Connection config + session model for talking to a Foundry-hosted agent (or the local agent).
//
// "local"  → connect straight to the local Atlas agent (ws://localhost:8088/invocations_ws).
// "foundry"→ connect through the same-origin gateway (/gateway/ws), which brokers auth + the
//            Foundry invocations_ws relay. Only non-secret config lives here / in the browser.

export type ConnMode = "local" | "foundry";

export interface AtlasConfig {
  mode: ConnMode;
  endpoint: string; // https://{acct}.services.ai.azure.com/api/projects/{project} — project is the last segment
  agent: string; // agent_name
  apiVersion: string;
  isolationKey?: string; // optional x-ms-user-isolation-key
  sessionId?: string; // active agent_session_id (empty = let the service create one)
}

const KEY = "atlas:config";

export const defaultConfig: AtlasConfig = {
  mode: "local",
  endpoint: "",
  agent: "",
  apiVersion: "2025-11-15-preview",
  isolationKey: "",
  sessionId: "",
};

/** Parse the project name (last path segment) from a Foundry project endpoint. */
export function projectFromEndpoint(endpoint: string): string {
  try {
    const u = new URL(endpoint);
    const segs = u.pathname.replace(/\/+$/, "").split("/");
    return segs[segs.length - 1] || "";
  } catch {
    return "";
  }
}

export function loadConfig(): AtlasConfig {
  if (typeof window === "undefined") return defaultConfig;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) return { ...defaultConfig, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return defaultConfig;
}

export function saveConfig(c: AtlasConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    /* ignore */
  }
}

function wsProto(): string {
  if (typeof window !== "undefined" && window.location.protocol === "https:") return "wss";
  return "ws";
}

/** True when the Foundry config has the fields required to attempt a connection. */
export function foundryReady(c: AtlasConfig): boolean {
  return !!(c.endpoint && projectFromEndpoint(c.endpoint) && c.agent && c.apiVersion);
}

/** The WebSocket URL the browser should connect to for this config. */
export function wsUrlFor(c: AtlasConfig): string {
  if (c.mode === "local") {
    if (process.env.NEXT_PUBLIC_ATLAS_WS) return process.env.NEXT_PUBLIC_ATLAS_WS;
    return `${wsProto()}://localhost:8088/invocations_ws`;
  }
  // foundry → same-origin gateway (project is derived from the endpoint server-side)
  const host = typeof window !== "undefined" ? window.location.host : "localhost:3000";
  const u = new URL(`${wsProto()}://${host}/gateway/ws`);
  u.searchParams.set("endpoint", c.endpoint);
  u.searchParams.set("agent", c.agent);
  u.searchParams.set("apiVersion", c.apiVersion);
  if (c.isolationKey) u.searchParams.set("isolationKey", c.isolationKey);
  if (c.sessionId) u.searchParams.set("sessionId", c.sessionId);
  return u.toString();
}

/** REST URL (same-origin gateway) for listing sessions. */
export function sessionsUrlFor(c: AtlasConfig): string {
  const u = new URL("/gateway/sessions", typeof window !== "undefined" ? window.location.origin : "http://localhost:3000");
  u.searchParams.set("endpoint", c.endpoint);
  u.searchParams.set("agent", c.agent);
  u.searchParams.set("apiVersion", c.apiVersion);
  if (c.isolationKey) u.searchParams.set("isolationKey", c.isolationKey);
  u.searchParams.set("limit", "50");
  return u.toString();
}

export interface FoundrySession {
  agent_session_id: string;
  status?: string;
  created_at?: number;
  last_accessed_at?: number;
  expires_at?: number;
}

export async function fetchSessions(c: AtlasConfig): Promise<FoundrySession[]> {
  if (!foundryReady(c)) return [];
  const res = await fetch(sessionsUrlFor(c));
  if (!res.ok) throw new Error(`list sessions failed (${res.status})`);
  const body = await res.json();
  return (body?.data ?? []) as FoundrySession[];
}
