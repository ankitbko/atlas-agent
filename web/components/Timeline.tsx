"use client";

// Timeline — a vertical scroller of world events, ordered by year. Pure function of state.
// Events carry a branchId (Phase 5); non-canon events are marked amber, and each event offers a
// "fork from here" affordance to spin off a what-if branch.

import type { TimelineEvent } from "@/lib/worldTypes";
import { toText } from "@/lib/worldTypes";

export default function Timeline({
  events,
  activeBranchId = "main",
  onFork,
}: {
  events: TimelineEvent[];
  activeBranchId?: string;
  onFork?: (eventId: string) => void;
}) {
  if (!events.length) {
    return <div style={{ color: "#94a3b8", fontSize: 13, padding: 8 }}>No history yet.</div>;
  }
  const sorted = [...events].sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
  const onWhatIf = activeBranchId !== "main";
  return (
    <div style={{ position: "relative", paddingLeft: 16 }}>
      <div
        style={{
          position: "absolute",
          left: 5,
          top: 4,
          bottom: 4,
          width: 2,
          background: onWhatIf ? "#fcd34d" : "#e2e8f0",
        }}
      />
      {sorted.map((e) => {
        const eventOnWhatIf = !!e.branchId && e.branchId !== "main";
        const dot = eventOnWhatIf ? "#b45309" : "#0f172a";
        return (
          <div key={e.id} style={{ position: "relative", marginBottom: 12 }} className="atlas-tl-row">
            <span
              style={{
                position: "absolute",
                left: -14,
                top: 4,
                width: 8,
                height: 8,
                borderRadius: 999,
                background: dot,
              }}
            />
            <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#0f172a", flex: 1 }}>
                {e.year != null ? `Year ${e.year}` : ""} — {toText(e.title) || "(untitled)"}
                {eventOnWhatIf && (
                  <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, color: "#b45309" }}>⑂ what-if</span>
                )}
              </div>
              {onFork && (
                <button
                  onClick={() => onFork(e.id)}
                  title="Fork a what-if branch from this event"
                  className="atlas-tl-fork"
                  style={{
                    fontSize: 10,
                    color: "#94a3b8",
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  ⑂ fork
                </button>
              )}
            </div>
            {e.summary && (
              <div style={{ fontSize: 12, color: "#475569", marginTop: 2, lineHeight: 1.4 }}>{toText(e.summary)}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
