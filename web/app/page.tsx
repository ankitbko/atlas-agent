"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useAtlasWorld } from "@/lib/useAtlasWorld";
import ActivityStrip from "@/components/ActivityStrip";
import FactionCard from "@/components/FactionCard";
import Timeline from "@/components/Timeline";
import CityDossier from "@/components/CityDossier";
import { assetForOwner, cityById, type City } from "@/lib/worldTypes";

const MapCanvas = dynamic(() => import("@/components/MapCanvas"), { ssr: false });

const statusColor: Record<string, string> = {
  open: "#16a34a",
  connecting: "#d97706",
  closed: "#dc2626",
};

const sectionTitle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: 0.5,
  color: "#64748b",
  margin: "0 0 8px",
};

export default function Page() {
  const { worldId, status, running, world, narration, reasoning, activities, sendInput } =
    useAtlasWorld();
  const [text, setText] = useState("");
  const [selectedCityId, setSelectedCityId] = useState<string | null>(null);
  const selectedCity: City | null = cityById(world, selectedCityId ?? undefined) ?? null;

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    sendInput(t);
    setText("");
  };

  return (
    <main
      style={{
        fontFamily: "ui-sans-serif, system-ui, sans-serif",
        maxWidth: 1320,
        margin: "0 auto",
        padding: 24,
        color: "#0f172a",
      }}
    >
      <header style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
        <h1 style={{ fontSize: 22, margin: 0 }}>Atlas — Build a World, Live</h1>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13 }}>
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: 999,
              background: statusColor[status] ?? "#94a3b8",
              display: "inline-block",
            }}
          />
          {status}
          {running ? " · thinking…" : ""}
        </span>
        <code style={{ marginLeft: "auto", fontSize: 12, color: "#64748b" }}>{worldId}</code>
      </header>

      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          placeholder='Seed a world — e.g. "a fading desert empire that worships extinct gods"'
          style={{
            flex: 1,
            padding: "10px 12px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            fontSize: 14,
          }}
        />
        <button
          onClick={submit}
          disabled={status !== "open"}
          style={{
            padding: "10px 18px",
            borderRadius: 8,
            border: "none",
            background: status === "open" ? "#0f172a" : "#94a3b8",
            color: "white",
            fontSize: 14,
            cursor: status === "open" ? "pointer" : "not-allowed",
          }}
        >
          Send
        </button>
      </div>

      <ActivityStrip activities={activities} />

      <section
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) 360px",
          gap: 20,
          alignItems: "start",
        }}
      >
        {/* ── Left: the stage (map + factions) ───────────────────────────── */}
        <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 20 }}>
          <div>
            <h2 style={sectionTitle}>Map</h2>
            <MapCanvas
              width={world?.map?.width ?? 0}
              height={world?.map?.height ?? 0}
              tiles={world?.map?.tiles ?? []}
              cities={world?.cities ?? []}
            />
            {!!(world?.cities ?? []).length && (
              <div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(world?.cities ?? []).map((c: import("@/lib/worldTypes").City) => (
                  <button
                    key={c.id}
                    onClick={() => setSelectedCityId(c.id)}
                    style={{
                      fontSize: 12,
                      padding: "3px 10px",
                      borderRadius: 999,
                      border: "1px solid #cbd5e1",
                      background: selectedCityId === c.id ? "#0f172a" : "#fff",
                      color: selectedCityId === c.id ? "#fff" : "#334155",
                      cursor: "pointer",
                    }}
                  >
                    {c.name ?? c.id}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <h2 style={sectionTitle}>Factions</h2>
            {(world?.factions ?? []).length ? (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
                  gap: 12,
                }}
              >
                {(world?.factions ?? []).map((f: import("@/lib/worldTypes").Faction) => (
                  <FactionCard key={f.id} faction={f} asset={assetForOwner(world, f.id, "sigil")} />
                ))}
              </div>
            ) : (
              <div style={{ color: "#94a3b8", fontSize: 13 }}>Factions appear as the agent builds them…</div>
            )}
          </div>
        </div>

        {/* ── Right: narration + timeline sidebar ────────────────────────── */}
        <aside style={{ position: "sticky", top: 16, display: "flex", flexDirection: "column", gap: 20 }}>
          <div>
            <h2 style={sectionTitle}>Narration</h2>
            {reasoning && (
              <details style={{ marginBottom: 8 }}>
                <summary style={{ fontSize: 12, color: "#64748b", cursor: "pointer" }}>💭 reasoning</summary>
                <div style={{ fontSize: 12, color: "#64748b", whiteSpace: "pre-wrap", marginTop: 4 }}>{reasoning}</div>
              </details>
            )}
            <div
              style={{
                minHeight: 220,
                maxHeight: 420,
                overflowY: "auto",
                whiteSpace: "pre-wrap",
                padding: 14,
                borderRadius: 10,
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                fontSize: 14,
                lineHeight: 1.6,
              }}
            >
              {narration || <span style={{ color: "#94a3b8" }}>The agent's story will stream here…</span>}
            </div>
          </div>

          <div>
            <h2 style={sectionTitle}>Timeline</h2>
            <div
              style={{
                maxHeight: 320,
                overflowY: "auto",
                padding: "10px 12px",
                borderRadius: 10,
                background: "#fff",
                border: "1px solid #e2e8f0",
              }}
            >
              <Timeline events={world?.timeline ?? []} />
            </div>
          </div>
        </aside>
      </section>

      {/* ── Debug: raw world state (collapsed) ───────────────────────────── */}
      <details style={{ marginTop: 24 }}>
        <summary style={{ fontSize: 12, color: "#64748b", cursor: "pointer" }}>
          ⚙ raw world state {world?.meta?.lastPatchSeq != null ? `(seq ${world.meta.lastPatchSeq})` : ""}
        </summary>
        <pre
          style={{
            maxHeight: 360,
            overflow: "auto",
            padding: 12,
            borderRadius: 8,
            background: "#0f172a",
            color: "#e2e8f0",
            fontSize: 12,
            marginTop: 8,
          }}
        >
          {world ? JSON.stringify(world, null, 2) : "// waiting for STATE_SNAPSHOT…"}
        </pre>
      </details>

      <CityDossier city={selectedCity} world={world} onClose={() => setSelectedCityId(null)} />
    </main>
  );
}
