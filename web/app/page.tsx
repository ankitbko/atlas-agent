"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useAtlasWorld } from "@/lib/useAtlasWorld";

const MapCanvas = dynamic(() => import("@/components/MapCanvas"), { ssr: false });

const statusColor: Record<string, string> = {
  open: "#16a34a",
  connecting: "#d97706",
  closed: "#dc2626",
};

export default function Page() {
  const { worldId, status, running, world, narration, sendInput } = useAtlasWorld();
  const [text, setText] = useState("");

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
        maxWidth: 1100,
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

      <section style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: 13, textTransform: "uppercase", color: "#64748b" }}>Map</h2>
        <MapCanvas
          width={world?.map?.width ?? 0}
          height={world?.map?.height ?? 0}
          tiles={world?.map?.tiles ?? []}
          cities={world?.cities ?? []}
        />
      </section>

      <section style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <div>
          <h2 style={{ fontSize: 13, textTransform: "uppercase", color: "#64748b" }}>Narration</h2>
          <div
            style={{
              minHeight: 160,
              whiteSpace: "pre-wrap",
              padding: 12,
              borderRadius: 8,
              background: "#f8fafc",
              border: "1px solid #e2e8f0",
              fontSize: 14,
              lineHeight: 1.5,
            }}
          >
            {narration || <span style={{ color: "#94a3b8" }}>The agent's story will stream here…</span>}
          </div>
        </div>
        <div>
          <h2 style={{ fontSize: 13, textTransform: "uppercase", color: "#64748b" }}>
            World state (live)
          </h2>
          <pre
            style={{
              minHeight: 160,
              maxHeight: 420,
              overflow: "auto",
              padding: 12,
              borderRadius: 8,
              background: "#0f172a",
              color: "#e2e8f0",
              fontSize: 12,
              margin: 0,
            }}
          >
            {world ? JSON.stringify(world, null, 2) : "// waiting for STATE_SNAPSHOT…"}
          </pre>
        </div>
      </section>
    </main>
  );
}
