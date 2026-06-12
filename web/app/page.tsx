"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useAtlasWorld } from "@/lib/useAtlasWorld";
import { useAtlasConfig } from "@/lib/useAtlasConfig";
import ActivityStrip from "@/components/ActivityStrip";
import FactionCard from "@/components/FactionCard";
import Timeline from "@/components/Timeline";
import BranchBar from "@/components/BranchBar";
import CityDossier from "@/components/CityDossier";
import ApprovalCard from "@/components/ApprovalCard";
import NpcChat from "@/components/NpcChat";
import Markdown from "@/components/Markdown";
import SettingsPanel from "@/components/SettingsPanel";
import SessionBar from "@/components/SessionBar";
import { assetForOwner, cityById, toText, visibleTimeline, activeBranchId as activeBranchOf, type City } from "@/lib/worldTypes";
import { factionColor, citiesOfFaction } from "@/lib/factionColors";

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

const exportBtn: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 600,
  padding: "4px 10px",
  borderRadius: 999,
  border: "1px solid #e2e8f0",
  background: "#fff",
  color: "#0f172a",
  cursor: "pointer",
};

function Spinner({ dark = false }: { dark?: boolean }) {
  return (
    <span
      style={{
        width: 13,
        height: 13,
        borderRadius: "50%",
        border: `2px solid ${dark ? "rgba(15,23,42,0.25)" : "rgba(255,255,255,0.4)"}`,
        borderTopColor: dark ? "#0f172a" : "#fff",
        display: "inline-block",
        animation: "atlasSpin 0.7s linear infinite",
      }}
    />
  );
}

export default function Page() {
  const { config, setConfig } = useAtlasConfig();
  const {
    worldId,
    status,
    running,
    busy,
    world,
    narration,
    reasoning,
    activities,
    uiCommands,
    consumeUiCommands,
    pendingApproval,
    resolveApproval,
    npcDialogue,
    npcMessages,
    npcStreaming,
    beginNpcDialogue,
    endNpcDialogue,
    sendNpcMessage,
    forkTimeline,
    switchBranch,
    exportWorld,
    sendInput,
    agentSessionId,
    gatewayError,
    switchSession,
    newSession,
  } = useAtlasWorld(config);
  const [text, setText] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [selectedCityId, setSelectedCityId] = useState<string | null>(null);
  const [dragFactionId, setDragFactionId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const selectedCity: City | null = cityById(world, selectedCityId ?? undefined) ?? null;

  const submit = () => {
    const t = text.trim();
    if (!t || busy) return;
    sendInput(t);
    setText("");
  };

  // Fork a what-if branch from a specific timeline event, naming it after that moment.
  const forkFromEvent = (eventId: string) => {
    const ev = (world?.timeline ?? []).find((e: any) => e.id === eventId);
    const title = ev ? toText(ev.title) : "";
    forkTimeline(title ? `What if: ${title}` : "What-if", eventId);
  };
  const branches = world?.branches ?? [];
  const activeBranch = activeBranchOf(world);

  // React to agent-driven UI tools. Process the WHOLE queue each render so no command is lost
  // when several arrive in one turn (e.g. focus + zoom + play_event_animation during a war).
  useEffect(() => {
    if (!uiCommands.length) return;
    const cmds = consumeUiCommands();
    for (const { name, args } of cmds) {
      if (name === "focus_entity" || name === "zoom_to_city") {
        const id = String(args.id ?? "");
        if (id.startsWith("city_")) {
          setSelectedCityId(id);
          document.getElementById(`city-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        } else if (id.startsWith("faction_")) {
          document.getElementById(`faction-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      } else if (name === "play_event_animation") {
        setToast(`▶ ${args.label || "event"}`);
        setTimeout(() => setToast(null), 3200);
      }
    }
  }, [uiCommands, consumeUiCommands]);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2400);
  };

  // Drag one faction onto another → ask the agent to play out the conflict.
  const onFactionDrop = (targetId: string) => {
    if (!dragFactionId || dragFactionId === targetId) return;
    const aId = dragFactionId;
    setDragFactionId(null);
    if (busy) {
      flash("The agent is busy — wait for the current turn to finish.");
      return;
    }
    const a = world?.factions?.find((f: import("@/lib/worldTypes").Faction) => f.id === aId);
    const b = world?.factions?.find((f: import("@/lib/worldTypes").Faction) => f.id === targetId);
    sendInput(
      `${toText(a?.name) || aId} goes to war with ${toText(b?.name) || targetId}. Play out the conflict: ` +
        `narrate it, update factions' atWarWith and any affected cities' status, and add a timeline event. ` +
        `If any city would be destroyed or a named NPC killed, call request_world_approval first.`
    );
  };

  const expandCity = (city: City) => {
    if (busy) {
      flash("The agent is busy — wait for the current turn to finish.");
      return;
    }
    sendInput(
      `Expand ${toText(city.name) || city.id} (${city.id}): add its ruler, 2-3 notable NPCs, its main exports, ` +
        `and a few rumors. Use apply_world_patch and keep it consistent with existing state.`
    );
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
          {busy ? " · thinking…" : ""}
        </span>
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
          {world && (
            <>
              <button
                onClick={() => exportWorld("markdown")}
                title="Download a Markdown campaign book of the current world/branch"
                style={exportBtn}
              >
                ⬇ Campaign Book
              </button>
              <button
                onClick={() => exportWorld("json")}
                title="Download the raw world JSON (active branch)"
                style={{ ...exportBtn, color: "#64748b" }}
              >
                ⬇ JSON
              </button>
            </>
          )}
          <button onClick={() => setShowSettings(true)} title="Connection settings" style={{ ...exportBtn, color: "#64748b" }}>
            ⚙ Settings
          </button>
          <code style={{ fontSize: 12, color: "#64748b" }}>{worldId || (config.mode === "foundry" ? "(no session)" : "")}</code>
        </div>
      </header>

      {/* Foundry mode: session switcher + gateway error banner */}
      {config.mode === "foundry" && (
        <div style={{ marginBottom: 10 }}>
          <SessionBar config={config} activeSessionId={agentSessionId} onSwitch={switchSession} onNew={newSession} />
        </div>
      )}
      {gatewayError && (
        <div style={{ marginBottom: 10, padding: "8px 12px", borderRadius: 8, background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", fontSize: 13 }}>
          ⚠ Gateway: {gatewayError}
        </div>
      )}
      {config.mode === "foundry" && status !== "open" && !gatewayError && (
        <div style={{ marginBottom: 10, fontSize: 12, color: "#94a3b8" }}>
          Connecting to Foundry agent <code>{config.agent || "—"}</code>…
        </div>
      )}

      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          disabled={busy || status !== "open"}
          placeholder={
            busy
              ? "The agent is working… please wait"
              : 'Seed a world — e.g. "a fading desert empire that worships extinct gods"'
          }
          style={{
            flex: 1,
            padding: "10px 12px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            fontSize: 14,
            background: busy ? "#f1f5f9" : "#fff",
            color: busy ? "#94a3b8" : "#0f172a",
          }}
        />
        <button
          onClick={submit}
          disabled={status !== "open" || busy || !text.trim()}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 18px",
            borderRadius: 8,
            border: "none",
            background: status === "open" && !busy ? "#0f172a" : "#94a3b8",
            color: "white",
            fontSize: 14,
            cursor: status === "open" && !busy && text.trim() ? "pointer" : "not-allowed",
            minWidth: 96,
            justifyContent: "center",
          }}
        >
          {busy && <Spinner />}
          {busy ? "Working" : "Send"}
        </button>
      </div>

      {/* Working banner — unambiguous "something is happening" cue */}
      <div style={{ height: 22, marginBottom: 10 }}>
        {busy && (
          <div style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, color: "#0f172a" }}>
            <Spinner dark />
            <span>Atlas is shaping the world…</span>
          </div>
        )}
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
              cityColor={(c) => factionColor(world, (c as City).factionId)}
              onCityClick={(id) => setSelectedCityId(id)}
            />
            {/* Faction legend — which color is which faction, and how many cities it holds */}
            {!!(world?.factions ?? []).length && (
              <div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", gap: 12 }}>
                {(world?.factions ?? []).map((f: import("@/lib/worldTypes").Faction) => {
                  const held = citiesOfFaction(world, f).length;
                  return (
                    <span
                      key={f.id}
                      onClick={() => document.getElementById(`faction-${f.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
                      style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer", color: "#334155" }}
                    >
                      <span style={{ width: 11, height: 11, borderRadius: 3, background: factionColor(world, f.id), display: "inline-block" }} />
                      {toText(f.name) || f.id}
                      <span style={{ color: "#94a3b8" }}>· {held} {held === 1 ? "city" : "cities"}</span>
                    </span>
                  );
                })}
              </div>
            )}
            {!!(world?.cities ?? []).length && (
              <div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(world?.cities ?? []).map((c: import("@/lib/worldTypes").City) => (
                  <button
                    key={c.id}
                    id={`city-${c.id}`}
                    onClick={() => setSelectedCityId(c.id)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 12,
                      padding: "3px 10px",
                      borderRadius: 999,
                      border: "1px solid #cbd5e1",
                      background: selectedCityId === c.id ? "#0f172a" : "#fff",
                      color: selectedCityId === c.id ? "#fff" : "#334155",
                      cursor: "pointer",
                    }}
                  >
                    {c.factionId && (
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 999,
                          background: factionColor(world, c.factionId),
                          display: "inline-block",
                        }}
                      />
                    )}
                    {toText(c.name) || c.id}
                    {c.status && (
                      <span style={{ fontSize: 10, color: selectedCityId === c.id ? "#cbd5e1" : "#94a3b8" }}>
                        · {toText(c.status)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <h2 style={sectionTitle}>
              Factions
              {(world?.factions ?? []).length > 1 && (
                <span style={{ fontWeight: 400, textTransform: "none", marginLeft: 8, color: "#94a3b8" }}>
                  — drag one onto another to start a war
                </span>
              )}
            </h2>
            {(world?.factions ?? []).length ? (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
                  gap: 12,
                }}
              >
                {(world?.factions ?? []).map((f: import("@/lib/worldTypes").Faction) => (
                  <div
                    key={f.id}
                    id={`faction-${f.id}`}
                    draggable={!busy}
                    onDragStart={() => !busy && setDragFactionId(f.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => onFactionDrop(f.id)}
                    style={{
                      cursor: busy ? "default" : "grab",
                      opacity: dragFactionId === f.id ? 0.5 : 1,
                      outline: dragFactionId && dragFactionId !== f.id ? "2px dashed #cbd5e1" : "none",
                      borderRadius: 10,
                    }}
                  >
                    <FactionCard
                      faction={f}
                      asset={assetForOwner(world, f.id, "sigil")}
                      color={factionColor(world, f.id)}
                      cities={citiesOfFaction(world, f)}
                      onCityClick={(id) => setSelectedCityId(id)}
                    />
                  </div>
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
                padding: 14,
                borderRadius: 10,
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                fontSize: 14,
                color: "#334155",
              }}
            >
              {narration ? (
                <Markdown>{narration}</Markdown>
              ) : (
                <span style={{ color: "#94a3b8" }}>The agent's story will stream here…</span>
              )}
            </div>
          </div>

          <div>
            <h2 style={sectionTitle}>Timeline</h2>
            <BranchBar
              branches={branches}
              activeId={activeBranch}
              onSwitch={switchBranch}
              onFork={(label) => forkTimeline(label)}
            />
            <div
              style={{
                maxHeight: 320,
                overflowY: "auto",
                padding: "10px 12px",
                borderRadius: 10,
                background: "#fff",
                border: activeBranch !== "main" ? "1px solid #fcd34d" : "1px solid #e2e8f0",
              }}
            >
              <Timeline
                events={visibleTimeline(world)}
                activeBranchId={activeBranch}
                onFork={forkFromEvent}
              />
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

      <CityDossier
        city={selectedCity}
        world={world}
        onClose={() => setSelectedCityId(null)}
        onExpand={expandCity}
        onTalkToNpc={(npc) => beginNpcDialogue(npc.id, (typeof npc.name === "string" && npc.name) || npc.id)}
        busy={busy}
      />

      {npcDialogue && (
        <NpcChat
          dialogue={npcDialogue}
          messages={npcMessages}
          streaming={npcStreaming}
          busy={busy}
          onSend={sendNpcMessage}
          onClose={endNpcDialogue}
        />
      )}

      {pendingApproval && <ApprovalCard approval={pendingApproval} onResolve={resolveApproval} />}

      {showSettings && (
        <SettingsPanel
          config={config}
          onSave={(c) => setConfig(c)}
          onClose={() => setShowSettings(false)}
        />
      )}

      {toast && (
        <div
          style={{
            position: "fixed",
            bottom: 24,
            left: "50%",
            transform: "translateX(-50%)",
            background: "#0f172a",
            color: "#fff",
            padding: "10px 18px",
            borderRadius: 999,
            fontSize: 14,
            boxShadow: "0 8px 24px rgba(0,0,0,0.25)",
            zIndex: 80,
          }}
        >
          {toast}
        </div>
      )}
    </main>
  );
}
