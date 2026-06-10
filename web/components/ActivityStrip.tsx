"use client";

// ActivityStrip — renders frontend-only activity messages (ACTIVITY_SNAPSHOT/DELTA) as chips:
// world-gen progress, asset rendering, etc. Never echoed back to the model.

export interface Activity {
  messageId: string;
  activityType: string;
  content: Record<string, any>;
}

const typeIcon: Record<string, string> = {
  GEN: "🧭",
  ASSET: "🎨",
  MAP: "🗺️",
  SEARCH: "🔎",
};

export default function ActivityStrip({ activities }: { activities: Activity[] }) {
  if (!activities.length) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
      {activities.map((a) => {
        const status = a.content?.status ?? "";
        const label = a.content?.label ?? a.content?.message ?? a.activityType;
        const done = status === "done" || status === "ready";
        return (
          <span
            key={a.messageId}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              padding: "4px 10px",
              borderRadius: 999,
              background: done ? "#dcfce7" : "#f1f5f9",
              border: `1px solid ${done ? "#86efac" : "#e2e8f0"}`,
              color: "#334155",
            }}
          >
            <span>{typeIcon[a.activityType] ?? "•"}</span>
            <span>{label}</span>
            {!done && status === "rendering" && (
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 999,
                  background: "#d97706",
                  animation: "atlasPulse 1s ease-in-out infinite",
                }}
              />
            )}
          </span>
        );
      })}
    </div>
  );
}
