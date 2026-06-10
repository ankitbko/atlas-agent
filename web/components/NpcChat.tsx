"use client";

// NpcChat — a side panel for talking to a world NPC in character (Phase 4). Sends messages via
// the persona-aware turn path; the agent replies as the character, and reveals are written back
// to the world (visible in the timeline). Closing ends the persona.

import { useEffect, useRef, useState } from "react";
import type { NpcDialogue, NpcMessage } from "@/lib/useAtlasWorld";
import Markdown from "./Markdown";

export default function NpcChat({
  dialogue,
  messages,
  streaming,
  busy,
  onSend,
  onClose,
}: {
  dialogue: NpcDialogue;
  messages: NpcMessage[];
  streaming: string;
  busy: boolean;
  onSend: (text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, streaming]);

  const send = () => {
    const t = text.trim();
    if (!t || busy) return;
    onSend(t);
    setText("");
  };

  return (
    <div
      style={{
        position: "fixed",
        bottom: 20,
        right: 20,
        width: 380,
        maxWidth: "92vw",
        height: 520,
        maxHeight: "80vh",
        background: "#fff",
        borderRadius: 14,
        border: "1px solid #e2e8f0",
        boxShadow: "0 20px 60px rgba(0,0,0,0.25)",
        display: "flex",
        flexDirection: "column",
        zIndex: 90,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "12px 14px",
          borderBottom: "1px solid #e2e8f0",
          background: "#0f172a",
          color: "#fff",
          borderRadius: "14px 14px 0 0",
        }}
      >
        <span style={{ fontSize: 18 }}>🎭</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 700 }}>{dialogue.npcName}</div>
          <div style={{ fontSize: 11, color: "#94a3b8" }}>in character · speaking with you</div>
        </div>
        <button
          onClick={onClose}
          style={{ border: "none", background: "transparent", color: "#cbd5e1", fontSize: 20, cursor: "pointer" }}
        >
          ×
        </button>
      </div>

      <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
        {messages.length === 0 && !streaming && (
          <div style={{ color: "#94a3b8", fontSize: 13 }}>
            Say something to {dialogue.npcName}…
          </div>
        )}
        {messages.map((m, i) => (
          <Bubble key={i} role={m.role} text={m.text} />
        ))}
        {streaming && <Bubble role="npc" text={streaming} />}
        {busy && !streaming && (
          <div style={{ fontSize: 12, color: "#94a3b8" }}>{dialogue.npcName} is considering…</div>
        )}
      </div>

      <div style={{ display: "flex", gap: 8, padding: 12, borderTop: "1px solid #e2e8f0" }}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          disabled={busy}
          placeholder={busy ? "…" : `Speak to ${dialogue.npcName}`}
          style={{
            flex: 1,
            padding: "9px 11px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            fontSize: 13,
            background: busy ? "#f1f5f9" : "#fff",
          }}
        />
        <button
          onClick={send}
          disabled={busy || !text.trim()}
          style={{
            padding: "9px 14px",
            borderRadius: 8,
            border: "none",
            background: busy || !text.trim() ? "#94a3b8" : "#0f172a",
            color: "#fff",
            fontSize: 13,
            cursor: busy || !text.trim() ? "not-allowed" : "pointer",
          }}
        >
          Say
        </button>
      </div>
    </div>
  );
}

function Bubble({ role, text }: { role: "user" | "npc"; text: string }) {
  const isUser = role === "user";
  return (
    <div style={{ display: "flex", justifyContent: isUser ? "flex-end" : "flex-start" }}>
      <div
        style={{
          maxWidth: "82%",
          padding: "8px 12px",
          borderRadius: 12,
          background: isUser ? "#0f172a" : "#f1f5f9",
          color: isUser ? "#fff" : "#0f172a",
          fontSize: 13,
          lineHeight: 1.5,
        }}
      >
        {isUser ? text : <Markdown>{text}</Markdown>}
      </div>
    </div>
  );
}
