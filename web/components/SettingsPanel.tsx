"use client";

// SettingsPanel — configure how the web app connects: the local agent (dev) or a Foundry-hosted
// agent (via the server-side gateway). Only non-secret config is entered here; auth happens
// server-side with the container's managed identity.

import { useState } from "react";
import type { AtlasConfig, ConnMode } from "@/lib/config";

export default function SettingsPanel({
  config,
  onSave,
  onClose,
}: {
  config: AtlasConfig;
  onSave: (c: AtlasConfig) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<AtlasConfig>({ ...config });
  const set = (patch: Partial<AtlasConfig>) => setDraft((d) => ({ ...d, ...patch }));
  const isFoundry = draft.mode === "foundry";

  return (
    <div style={overlay} onClick={onClose}>
      <div style={panel} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", marginBottom: 12 }}>
          <h2 style={{ fontSize: 16, margin: 0 }}>Connection settings</h2>
          <button onClick={onClose} style={{ marginLeft: "auto", ...iconBtn }} title="Close">✕</button>
        </div>

        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          {(["local", "foundry"] as ConnMode[]).map((m) => (
            <button
              key={m}
              onClick={() => set({ mode: m })}
              style={{
                ...modeBtn,
                background: draft.mode === m ? "#0f172a" : "#fff",
                color: draft.mode === m ? "#fff" : "#0f172a",
              }}
            >
              {m === "local" ? "🖥 Local agent" : "☁ Foundry hosted agent"}
            </button>
          ))}
        </div>

        {isFoundry ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <Field label="Project endpoint" hint="https://{acct}.services.ai.azure.com/api/projects/{project}"
              value={draft.endpoint} onChange={(v) => set({ endpoint: v })} />
            <Field label="Agent name" value={draft.agent} onChange={(v) => set({ agent: v })} />
            <Field label="API version" hint="e.g. 2025-05-15-preview" value={draft.apiVersion} onChange={(v) => set({ apiVersion: v })} />
            <Field label="User isolation key (optional)" hint="x-ms-user-isolation-key — scopes sessions per end user"
              value={draft.isolationKey ?? ""} onChange={(v) => set({ isolationKey: v })} />
            <p style={{ fontSize: 11, color: "#94a3b8", margin: "2px 0 0" }}>
              Auth uses the server's managed identity (DefaultAzureCredential). No credentials are entered here.
            </p>
          </div>
        ) : (
          <p style={{ fontSize: 13, color: "#475569" }}>
            Connects to the local Atlas agent at <code>ws://localhost:8088</code> (or
            <code> NEXT_PUBLIC_ATLAS_WS</code>). Use this for local development.
          </p>
        )}

        <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
          <button
            onClick={() => { onSave({ ...draft, sessionId: draft.mode === config.mode ? config.sessionId : "" }); onClose(); }}
            style={{ ...primaryBtn }}
          >
            Save & connect
          </button>
          <button onClick={onClose} style={{ ...iconBtn, padding: "8px 14px" }}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, hint, value, onChange }: { label: string; hint?: string; value: string; onChange: (v: string) => void }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 12, color: "#334155" }}>
      <span style={{ fontWeight: 600 }}>{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} style={input} />
      {hint && <span style={{ fontSize: 11, color: "#94a3b8" }}>{hint}</span>}
    </label>
  );
}

const overlay: React.CSSProperties = {
  position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", display: "flex",
  alignItems: "center", justifyContent: "center", zIndex: 1000,
};
const panel: React.CSSProperties = {
  background: "#fff", borderRadius: 12, padding: 22, width: 480, maxWidth: "92vw",
  boxShadow: "0 20px 60px rgba(0,0,0,0.3)",
};
const input: React.CSSProperties = {
  fontSize: 13, padding: "7px 9px", borderRadius: 7, border: "1px solid #cbd5e1", width: "100%", boxSizing: "border-box",
};
const modeBtn: React.CSSProperties = {
  flex: 1, fontSize: 13, fontWeight: 600, padding: "8px 10px", borderRadius: 8, border: "1px solid #e2e8f0", cursor: "pointer",
};
const primaryBtn: React.CSSProperties = {
  fontSize: 13, fontWeight: 700, padding: "8px 16px", borderRadius: 8, border: "none", background: "#0f172a", color: "#fff", cursor: "pointer",
};
const iconBtn: React.CSSProperties = {
  fontSize: 13, padding: "6px 10px", borderRadius: 8, border: "1px solid #e2e8f0", background: "#fff", color: "#475569", cursor: "pointer",
};
