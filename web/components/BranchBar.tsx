"use client";

// BranchBar — canon vs. what-if timeline switcher (Phase 5).
//
// Shows one chip per branch (Canon = "main", plus any what-if branches). The active branch is
// highlighted; clicking a chip switches the live branch (instant control frame — no model turn).
// "＋ Fork" creates a new what-if branch from the current point. Pure function of world state.

import { useState } from "react";
import type { Branch } from "@/lib/worldTypes";

export default function BranchBar({
  branches,
  activeId,
  onSwitch,
  onFork,
}: {
  branches: Branch[];
  activeId: string;
  onSwitch: (id: string) => void;
  onFork: (label: string) => void;
}) {
  const [forking, setForking] = useState(false);
  const [label, setLabel] = useState("");
  const list = branches?.length ? branches : [{ id: "main", label: "Canon", parentBranchId: null }];

  // Only worth showing the switcher once there's at least one what-if branch — but always show the
  // Fork affordance so the user can create one.
  const submitFork = () => {
    const l = label.trim();
    onFork(l || "What-if");
    setLabel("");
    setForking(false);
  };

  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginBottom: 8 }}>
      <span style={{ fontSize: 11, color: "#94a3b8", marginRight: 2 }}>Branch:</span>
      {list.map((b) => {
        const active = b.id === activeId;
        const isCanon = b.id === "main";
        return (
          <button
            key={b.id}
            onClick={() => !active && onSwitch(b.id)}
            title={b.parentBranchId ? `forked from ${b.parentBranchId}` : "the canonical timeline"}
            style={{
              fontSize: 11,
              fontWeight: active ? 700 : 500,
              padding: "3px 9px",
              borderRadius: 999,
              cursor: active ? "default" : "pointer",
              border: active ? "1px solid transparent" : "1px solid #e2e8f0",
              background: active ? (isCanon ? "#0f172a" : "#b45309") : "#fff",
              color: active ? "#fff" : isCanon ? "#0f172a" : "#b45309",
              whiteSpace: "nowrap",
            }}
          >
            {isCanon ? "📖 " : "⑂ "}
            {b.label || b.id}
          </button>
        );
      })}
      {forking ? (
        <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
          <input
            autoFocus
            value={label}
            placeholder="what-if name…"
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitFork();
              if (e.key === "Escape") setForking(false);
            }}
            style={{ fontSize: 11, padding: "3px 6px", borderRadius: 6, border: "1px solid #cbd5e1", width: 120 }}
          />
          <button onClick={submitFork} style={forkBtn}>✓</button>
          <button onClick={() => setForking(false)} style={{ ...forkBtn, color: "#94a3b8" }}>✕</button>
        </span>
      ) : (
        <button onClick={() => setForking(true)} style={forkBtn} title="Create a what-if branch from here">
          ＋ Fork
        </button>
      )}
    </div>
  );
}

const forkBtn: React.CSSProperties = {
  fontSize: 11,
  padding: "3px 8px",
  borderRadius: 999,
  border: "1px dashed #cbd5e1",
  background: "#f8fafc",
  color: "#475569",
  cursor: "pointer",
};
