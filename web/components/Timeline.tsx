"use client";

// Timeline — a vertical scroller of world events, ordered by year. Pure function of state.

import type { TimelineEvent } from "@/lib/worldTypes";
import { toText } from "@/lib/worldTypes";

export default function Timeline({ events }: { events: TimelineEvent[] }) {
  if (!events.length) {
    return <div style={{ color: "#94a3b8", fontSize: 13, padding: 8 }}>No history yet.</div>;
  }
  const sorted = [...events].sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
  return (
    <div style={{ position: "relative", paddingLeft: 16 }}>
      <div
        style={{
          position: "absolute",
          left: 5,
          top: 4,
          bottom: 4,
          width: 2,
          background: "#e2e8f0",
        }}
      />
      {sorted.map((e) => (
        <div key={e.id} style={{ position: "relative", marginBottom: 12 }}>
          <span
            style={{
              position: "absolute",
              left: -14,
              top: 4,
              width: 8,
              height: 8,
              borderRadius: 999,
              background: "#0f172a",
            }}
          />
          <div style={{ fontSize: 12, fontWeight: 700, color: "#0f172a" }}>
            {e.year != null ? `Year ${e.year}` : ""} — {toText(e.title) || "(untitled)"}
          </div>
          {e.summary && (
            <div style={{ fontSize: 12, color: "#475569", marginTop: 2, lineHeight: 1.4 }}>{toText(e.summary)}</div>
          )}
        </div>
      ))}
    </div>
  );
}
