"use client";

// CityDossier — a slide-in panel with a city's details. Opens when a city is selected
// (state.ui.selectedEntity, or a click in the cities list). Lists ruler + resident NPCs.

import type { City, Faction, Npc, World } from "@/lib/worldTypes";
import { npcById, toText } from "@/lib/worldTypes";

// Fields rendered explicitly elsewhere — excluded from the generic "more" list.
const HANDLED = new Set([
  "id", "name", "tile", "x", "y", "kind", "status", "population", "summary",
  "factionId", "rulerId", "exports", "rumors", "detailRef",
]);

function factionById(world: World | null, id?: string): Faction | undefined {
  if (!world || !id) return undefined;
  return (world.factions ?? []).find((f) => f.id === id);
}

export default function CityDossier({
  city,
  world,
  onClose,
  onExpand,
  onTalkToNpc,
  busy = false,
}: {
  city: City | null;
  world: World | null;
  onClose: () => void;
  onExpand?: (city: City) => void;
  onTalkToNpc?: (npc: Npc) => void;
  busy?: boolean;
}) {
  if (!city) return null;
  const tile = city.tile ?? (typeof city.x === "number" ? { x: city.x, y: city.y } : undefined);
  const ruler = npcById(world, city.rulerId as string | undefined);
  const faction = factionById(world, city.factionId as string | undefined);
  const residents: Npc[] = (world?.npcs ?? []).filter((n) => n.cityId === city.id);
  const exports = ((city.exports as unknown[] | undefined) ?? []).map(toText).filter(Boolean);
  const rumors = ((city.rumors as unknown[] | undefined) ?? []).map(toText).filter(Boolean);
  const extra = Object.entries(city).filter(
    ([k, v]) => !HANDLED.has(k) && v != null && typeof v !== "object"
  );

  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        right: 0,
        width: 360,
        height: "100%",
        background: "#fff",
        borderLeft: "1px solid #e2e8f0",
        boxShadow: "-8px 0 24px rgba(0,0,0,0.08)",
        padding: 20,
        overflowY: "auto",
        zIndex: 50,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ margin: 0, fontSize: 18 }}>{toText(city.name) || city.id}</h3>
        <button
          onClick={onClose}
          style={{ border: "none", background: "transparent", fontSize: 20, cursor: "pointer", color: "#64748b" }}
        >
          ×
        </button>
      </div>
      <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
        {toText(city.kind) || "settlement"}
        {tile ? ` · (${tile.x},${tile.y})` : ""}
        {city.status ? ` · ${city.status}` : ""}
        {typeof city.population === "number" ? ` · pop ${city.population.toLocaleString()}` : ""}
      </div>
      {faction && (
        <div style={{ fontSize: 12, color: "#475569", marginTop: 4 }}>
          Aligned with <strong>{toText(faction.name) || faction.id}</strong>
        </div>
      )}
      {city.summary && (
        <p style={{ fontSize: 13, color: "#334155", lineHeight: 1.5, marginTop: 12 }}>{toText(city.summary)}</p>
      )}

      {!!exports.length && (
        <Section label="Exports">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {exports.map((e, i) => (
              <span key={i} style={chip}>
                {e}
              </span>
            ))}
          </div>
        </Section>
      )}

      {ruler && (
        <Section label="Ruler">
          <NpcRow npc={ruler} onTalk={onTalkToNpc} busy={busy} />
        </Section>
      )}

      {!!residents.length && (
        <Section label="Notable NPCs">
          {residents.map((n) => (
            <NpcRow key={n.id} npc={n} onTalk={onTalkToNpc} busy={busy} />
          ))}
        </Section>
      )}

      {!!rumors.length && (
        <Section label="Rumors">
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: "#475569", lineHeight: 1.5 }}>
            {rumors.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </Section>
      )}

      {!!extra.length && (
        <Section label="More">
          {extra.map(([k, v]) => (
            <div key={k} style={{ fontSize: 12, color: "#475569", marginTop: 2 }}>
              <span style={{ color: "#94a3b8" }}>{k}: </span>
              {toText(v)}
            </div>
          ))}
        </Section>
      )}

      <div style={{ marginTop: 18 }}>
        {onExpand && (
          <button
            onClick={() => !busy && onExpand(city)}
            disabled={busy}
            style={{
              width: "100%",
              padding: "9px 14px",
              borderRadius: 8,
              border: "none",
              background: busy ? "#94a3b8" : "#0f172a",
              color: "#fff",
              fontSize: 13,
              fontWeight: 600,
              cursor: busy ? "not-allowed" : "pointer",
            }}
          >
            {busy ? "Agent is working…" : "✦ Expand this city"}
          </button>
        )}
        <div style={{ marginTop: 10, fontSize: 11, color: "#94a3b8", lineHeight: 1.4 }}>
          Asks the agent to flesh out {toText(city.name) || "this city"} — ruler, NPCs, exports and rumors.
        </div>
      </div>
    </div>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ fontSize: 11, textTransform: "uppercase", color: "#64748b", marginBottom: 4 }}>{label}</div>
      {children}
    </div>
  );
}

function NpcRow({ npc, onTalk, busy }: { npc: Npc; onTalk?: (n: Npc) => void; busy: boolean }) {
  return (
    <div style={{ marginTop: 6, display: "flex", alignItems: "flex-start", gap: 8 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600 }}>{toText(npc.name)}</div>
        {npc.role && <div style={{ fontSize: 12, color: "#64748b" }}>{toText(npc.role)}</div>}
        {(npc.goal || npc.personality) && (
          <div style={{ fontSize: 12, color: "#475569", marginTop: 2 }}>{toText(npc.goal ?? npc.personality)}</div>
        )}
      </div>
      {onTalk && (
        <button
          onClick={() => !busy && onTalk(npc)}
          disabled={busy}
          title={busy ? "Agent is working…" : `Talk to ${toText(npc.name)}`}
          style={{
            flexShrink: 0,
            fontSize: 12,
            padding: "4px 10px",
            borderRadius: 999,
            border: "1px solid #cbd5e1",
            background: busy ? "#f1f5f9" : "#fff",
            color: busy ? "#94a3b8" : "#0f172a",
            cursor: busy ? "not-allowed" : "pointer",
          }}
        >
          🎭 Talk
        </button>
      )}
    </div>
  );
}

const chip: React.CSSProperties = {
  fontSize: 12,
  padding: "2px 8px",
  borderRadius: 999,
  background: "#f1f5f9",
  border: "1px solid #e2e8f0",
  color: "#334155",
};
