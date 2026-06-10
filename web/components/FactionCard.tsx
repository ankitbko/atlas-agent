"use client";

// FactionCard — a generative-UI card for one faction. Pure function of faction state.
// Shows the sigil (SVG ref when ready, animated placeholder while pending/rendering),
// influence, goals, and war/alliance relationships.

import type { Asset, Faction } from "@/lib/worldTypes";
import { toText, toTextList } from "@/lib/worldTypes";

const influenceColor: Record<string, string> = {
  high: "#16a34a",
  rising: "#d97706",
  medium: "#0891b2",
  low: "#64748b",
};

function Sigil({ asset, seed }: { asset?: Asset; seed: string }) {
  const ref = (asset?.ref || asset?.svgRef) as string | undefined | null;
  if (ref && typeof ref === "string") {
    // Normalize any sigil (inline SVG markup or a URL) to a fixed 40×40 image so it never
    // overflows into the faction name.
    const src = ref.trim().startsWith("<svg")
      ? "data:image/svg+xml;utf8," + encodeURIComponent(ref)
      : ref;
    return (
      <img
        src={src}
        alt="sigil"
        width={40}
        height={40}
        style={{ width: 40, height: 40, borderRadius: 6, display: "block", objectFit: "contain" }}
      />
    );
  }
  const pending = asset?.status === "pending" || asset?.status === "rendering";
  // deterministic placeholder color from the faction id
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  const hue = Math.abs(h) % 360;
  return (
    <span
      title={pending ? "rendering sigil…" : "no sigil"}
      style={{
        width: 40,
        height: 40,
        borderRadius: 6,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        background: `hsl(${hue} 45% 55%)`,
        color: "#fff",
        fontWeight: 700,
        fontSize: 16,
        opacity: pending ? 0.55 : 1,
        animation: pending ? "atlasPulse 1.2s ease-in-out infinite" : undefined,
      }}
    >
      {pending ? "…" : (seed.replace(/[^a-zA-Z]/g, "")[0]?.toUpperCase() ?? "?")}
    </span>
  );
}

export default function FactionCard({
  faction,
  asset,
  color = "#94a3b8",
  cities = [],
  onCityClick,
}: {
  faction: Faction;
  asset?: Asset;
  color?: string;
  cities?: { id: string; name?: string }[];
  onCityClick?: (id: string) => void;
}) {
  const inf = (faction.influence ?? "").toLowerCase();
  return (
    <div
      style={{
        border: "1px solid #e2e8f0",
        borderLeft: `4px solid ${color}`,
        borderRadius: 10,
        padding: 12,
        background: "#fff",
        display: "flex",
        gap: 10,
        alignItems: "flex-start",
        minWidth: 0,
        overflowWrap: "anywhere",
      }}
    >
      <div style={{ flexShrink: 0 }}>
        <Sigil asset={asset} seed={faction.name ?? faction.id} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <strong style={{ fontSize: 14 }}>{toText(faction.name) || faction.id}</strong>
          {faction.influence && (
            <span
              style={{
                fontSize: 11,
                color: "#fff",
                background: influenceColor[inf] ?? "#64748b",
                borderRadius: 999,
                padding: "1px 7px",
                whiteSpace: "nowrap",
              }}
            >
              {faction.influence}
            </span>
          )}
        </div>
        {faction.type && <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>{toText(faction.type)}</div>}
        {faction.summary && (
          <div style={{ fontSize: 12, color: "#334155", marginTop: 6, lineHeight: 1.45 }}>{toText(faction.summary)}</div>
        )}
        {!!toTextList(faction.goals).length && (
          <div style={{ fontSize: 11, color: "#475569", marginTop: 8, lineHeight: 1.4 }}>
            <span style={{ fontWeight: 600 }}>Goals: </span>
            {toTextList(faction.goals).slice(0, 3).join(" · ")}
          </div>
        )}
        {!!cities.length && (
          <div style={{ fontSize: 11, color: "#475569", marginTop: 8, lineHeight: 1.5 }}>
            <span style={{ fontWeight: 600 }}>🏙 Holds: </span>
            {cities.map((c, i) => (
              <span key={c.id}>
                {i > 0 && ", "}
                <button
                  onClick={() => onCityClick?.(c.id)}
                  style={{
                    border: "none",
                    background: "transparent",
                    padding: 0,
                    color: "#2563eb",
                    cursor: "pointer",
                    fontSize: 11,
                    textDecoration: "underline",
                  }}
                >
                  {c.name ?? c.id}
                </button>
              </span>
            ))}
          </div>
        )}
        {!!toTextList(faction.atWarWith).length && (
          <div style={{ fontSize: 11, color: "#b91c1c", marginTop: 6 }}>⚔ at war: {toTextList(faction.atWarWith).join(", ")}</div>
        )}
        {!!toTextList(faction.alliesWith).length && (
          <div style={{ fontSize: 11, color: "#15803d", marginTop: 2 }}>🤝 allied: {toTextList(faction.alliesWith).join(", ")}</div>
        )}
      </div>
    </div>
  );
}
