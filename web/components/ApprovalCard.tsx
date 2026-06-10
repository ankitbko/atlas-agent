"use client";

// ApprovalCard — model-driven HITL (design §7). Rendered when the agent calls
// request_world_approval. The user can approve, edit the payload, or deny; the decision is
// returned as the tool result, and the agent's awaiting tool call resumes.

import { useState } from "react";
import type { PendingApproval } from "@/lib/useAtlasWorld";

export default function ApprovalCard({
  approval,
  onResolve,
}: {
  approval: PendingApproval;
  onResolve: (toolCallId: string, result: { approved: boolean; editedArgs?: Record<string, any> }) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => JSON.stringify(approval.payload ?? {}, null, 2));
  const [error, setError] = useState<string | null>(null);

  const approve = (withEdits: boolean) => {
    if (withEdits) {
      try {
        const editedArgs = JSON.parse(draft);
        onResolve(approval.toolCallId, { approved: true, editedArgs });
      } catch {
        setError("Edited payload is not valid JSON.");
        return;
      }
    } else {
      onResolve(approval.toolCallId, { approved: true });
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15,23,42,0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 100,
      }}
    >
      <div
        style={{
          width: 460,
          maxWidth: "92vw",
          background: "#fff",
          borderRadius: 14,
          padding: 22,
          boxShadow: "0 20px 60px rgba(0,0,0,0.3)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 20 }}>⚠️</span>
          <h3 style={{ margin: 0, fontSize: 17 }}>Approval needed</h3>
          <code style={{ marginLeft: "auto", fontSize: 11, color: "#94a3b8" }}>{approval.action}</code>
        </div>
        <p style={{ fontSize: 14, color: "#334155", lineHeight: 1.5, marginTop: 12 }}>{approval.summary}</p>

        {approval.editable && editing ? (
          <textarea
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            spellCheck={false}
            style={{
              width: "100%",
              minHeight: 160,
              fontFamily: "ui-monospace, monospace",
              fontSize: 12,
              padding: 10,
              borderRadius: 8,
              border: "1px solid #cbd5e1",
              background: "#f8fafc",
            }}
          />
        ) : (
          <pre
            style={{
              maxHeight: 180,
              overflow: "auto",
              padding: 10,
              borderRadius: 8,
              background: "#f1f5f9",
              fontSize: 12,
              margin: "0 0 4px",
            }}
          >
            {JSON.stringify(approval.payload ?? {}, null, 2)}
          </pre>
        )}
        {error && <div style={{ color: "#b91c1c", fontSize: 12, marginTop: 4 }}>{error}</div>}

        <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button onClick={() => onResolve(approval.toolCallId, { approved: false })} style={btn("#fee2e2", "#b91c1c")}>
            Deny
          </button>
          {approval.editable && (
            <button onClick={() => setEditing((e) => !e)} style={btn("#f1f5f9", "#334155")}>
              {editing ? "Cancel edit" : "Edit"}
            </button>
          )}
          <button onClick={() => approve(editing)} style={btn("#dcfce7", "#15803d")}>
            {editing ? "Approve with edits" : "Approve"}
          </button>
        </div>
      </div>
    </div>
  );
}

function btn(bg: string, color: string): React.CSSProperties {
  return {
    padding: "8px 16px",
    borderRadius: 8,
    border: "none",
    background: bg,
    color,
    fontSize: 14,
    fontWeight: 600,
    cursor: "pointer",
  };
}
