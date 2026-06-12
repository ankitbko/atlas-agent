"use client";

// SessionBar — Foundry session switcher: lists the agent's sessions, lets you jump between them,
// and start a new one. Only shown in Foundry mode.

import { useCallback, useEffect, useState } from "react";
import { AtlasConfig, fetchSessions, foundryReady, type FoundrySession } from "@/lib/config";

export default function SessionBar({
  config,
  activeSessionId,
  onSwitch,
  onNew,
}: {
  config: AtlasConfig;
  activeSessionId: string;
  onSwitch: (id: string) => void;
  onNew: () => void;
}) {
  const [sessions, setSessions] = useState<FoundrySession[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!foundryReady(config)) return;
    setLoading(true);
    setError(null);
    try {
      setSessions(await fetchSessions(config));
    } catch (e: any) {
      setError(e?.message || "failed to list sessions");
    } finally {
      setLoading(false);
    }
  }, [config]);

  useEffect(() => {
    refresh();
    // refresh when the active session changes (e.g. a new one was created)
  }, [refresh, activeSessionId]);

  if (config.mode !== "foundry") return null;

  return (
    <div style={bar}>
      <span style={{ fontSize: 12, color: "#64748b" }}>Session:</span>
      <select
        value={activeSessionId || ""}
        onChange={(e) => e.target.value && onSwitch(e.target.value)}
        style={select}
        title="Switch session"
      >
        {!activeSessionId && <option value="">— none —</option>}
        {activeSessionId && !sessions.some((s) => s.agent_session_id === activeSessionId) && (
          <option value={activeSessionId}>{shorten(activeSessionId)} (current)</option>
        )}
        {sessions.map((s) => (
          <option key={s.agent_session_id} value={s.agent_session_id}>
            {shorten(s.agent_session_id)}
            {s.status ? ` · ${s.status}` : ""}
            {s.last_accessed_at ? ` · ${rel(s.last_accessed_at)}` : ""}
          </option>
        ))}
      </select>
      <button onClick={onNew} style={btn} title="Start a new session">＋ New</button>
      <button onClick={refresh} style={{ ...btn, color: "#64748b" }} title="Refresh session list" disabled={loading}>
        {loading ? "…" : "⟳"}
      </button>
      {error && <span style={{ fontSize: 11, color: "#dc2626" }}>{error}</span>}
    </div>
  );
}

function shorten(id: string): string {
  return id.length > 18 ? `${id.slice(0, 8)}…${id.slice(-6)}` : id;
}

function rel(unixSeconds: number): string {
  const diff = Date.now() / 1000 - unixSeconds;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

const bar: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap",
};
const select: React.CSSProperties = {
  fontSize: 12, padding: "4px 8px", borderRadius: 7, border: "1px solid #cbd5e1", background: "#fff", maxWidth: 260,
};
const btn: React.CSSProperties = {
  fontSize: 12, fontWeight: 600, padding: "4px 10px", borderRadius: 999, border: "1px solid #e2e8f0", background: "#fff", color: "#0f172a", cursor: "pointer",
};
