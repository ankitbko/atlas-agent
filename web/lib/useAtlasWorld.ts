// useAtlasWorld — binds the AG-UI event stream to a live world state object (design §4.5).
//
// Applies STATE_SNAPSHOT (replace) and STATE_DELTA (RFC-6902 JSON Patch via fast-json-patch),
// accumulates streamed narration (TEXT_MESSAGE_CHUNK), and tracks run + connection status.
// This is the Phase 0 stand-in for CopilotKit's useCoAgent shared-state binding.

"use client";

import { applyPatch, type Operation } from "fast-json-patch";
import { useCallback, useEffect, useRef, useState } from "react";
import { AtlasClient, ConnectionStatus, defaultWsUrl } from "./aguiWsClient";
import type { Activity } from "@/components/ActivityStrip";

export type World = Record<string, any>;

function getOrCreateWorldId(): string {
  if (typeof window === "undefined") return "world_ssr";
  const key = "atlas:worldId";
  let id = window.localStorage.getItem(key);
  if (!id) {
    id = "world_" + Math.random().toString(36).slice(2, 14);
    window.localStorage.setItem(key, id);
  }
  return id;
}

export interface UiCommand {
  id: string;
  name: string;
  args: Record<string, any>;
  ts: number;
}

export interface PendingApproval {
  toolCallId: string;
  action: string;
  summary: string;
  payload: Record<string, any>;
  editable: boolean;
}

export interface NpcMessage {
  role: "user" | "npc";
  text: string;
}

export interface NpcDialogue {
  npcId: string;
  npcName: string;
}

export function useAtlasWorld() {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [running, setRunning] = useState(false);
  const [pending, setPending] = useState(false); // set on send, cleared when the run ends
  const [world, setWorld] = useState<World | null>(null);
  const [narration, setNarration] = useState("");
  const [reasoning, setReasoning] = useState("");
  const [activities, setActivities] = useState<Activity[]>([]);
  const [worldId, setWorldId] = useState("");
  const [joinedWorldId, setJoinedWorldId] = useState("");
  const [uiCommands, setUiCommands] = useState<UiCommand[]>([]);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const [npcDialogue, setNpcDialogue] = useState<NpcDialogue | null>(null);
  const [npcMessages, setNpcMessages] = useState<NpcMessage[]>([]);
  const [npcStreaming, setNpcStreaming] = useState(""); // current in-flight NPC reply (for display)
  const clientRef = useRef<AtlasClient | null>(null);
  // accumulate streaming tool-call args by toolCallId until TOOL_CALL_END
  const toolCallsRef = useRef<Record<string, { name: string; args: string }>>({});
  // whether the in-flight run is an NPC reply (set by the run_kind custom event)
  const npcRunRef = useRef<string | null>(null);
  // mirror of the streaming buffer so we can commit it exactly once on RUN_FINISHED
  // (avoids appending inside a setState updater, which StrictMode double-invokes).
  const npcStreamRef = useRef("");

  // Resolve the world id on the client only (localStorage/random) to avoid SSR mismatch.
  useEffect(() => {
    setWorldId(getOrCreateWorldId());
  }, []);

  useEffect(() => {
    if (!worldId) return;
    const client = new AtlasClient(defaultWsUrl(), worldId);
    clientRef.current = client;
    const offStatus = client.onStatus(setStatus);
    const offEvent = client.onEvent((ev) => {
      switch (ev.type) {
        case "STATE_SNAPSHOT":
          setWorld(ev.snapshot ?? {});
          break;
        case "CUSTOM":
          if (ev.name === "world_joined" && ev.value?.worldId) {
            setJoinedWorldId(ev.value.worldId);
          } else if (ev.name === "npc_dialogue") {
            if (ev.value?.active) {
              setNpcDialogue({ npcId: ev.value.npcId, npcName: ev.value.npcName ?? ev.value.npcId });
            } else {
              setNpcDialogue(null);
            }
          } else if (ev.name === "run_kind" && ev.value?.kind === "npc") {
            npcRunRef.current = ev.value.runId ?? "";
            npcStreamRef.current = "";
            setNpcStreaming("");
          }
          break;
        case "STATE_DELTA":
          setWorld((prev) =>
            prev
              ? // mutateDocument=false → applyPatch returns a fresh doc without touching prev,
                // so no redundant structuredClone needed.
                (applyPatch(prev, ev.delta as Operation[], false, false).newDocument as World)
              : prev
          );
          break;
        case "TEXT_MESSAGE_CHUNK":
          if (npcRunRef.current) {
            npcStreamRef.current += ev.delta ?? "";
            setNpcStreaming(npcStreamRef.current);
          } else {
            setNarration((prev) => prev + (ev.delta ?? ""));
          }
          break;
        case "REASONING_MESSAGE_CHUNK":
          setReasoning((prev) => prev + (ev.delta ?? ""));
          break;
        case "TOOL_CALL_START":
          toolCallsRef.current[ev.toolCallId] = { name: ev.toolCallName, args: "" };
          break;
        case "TOOL_CALL_ARGS":
          if (toolCallsRef.current[ev.toolCallId]) {
            toolCallsRef.current[ev.toolCallId].args += ev.delta ?? "";
          }
          break;
        case "TOOL_CALL_END": {
          const tc = toolCallsRef.current[ev.toolCallId];
          delete toolCallsRef.current[ev.toolCallId];
          if (!tc) break;
          let args: Record<string, any> = {};
          try {
            args = tc.args ? JSON.parse(tc.args) : {};
          } catch {
            args = {};
          }
          if (tc.name === "request_world_approval") {
            setPendingApproval({
              toolCallId: ev.toolCallId,
              action: args.action ?? "",
              summary: args.summary ?? "Approve this change?",
              payload: args.payload ?? {},
              editable: args.editable ?? true,
            });
          } else {
            // fire-and-forget UI tool (focus_entity / zoom_to_city / play_event_animation)
            setUiCommands((q) => [...q, { id: ev.toolCallId, name: tc.name, args, ts: Date.now() }]);
          }
          break;
        }
        case "ACTIVITY_SNAPSHOT":
          setActivities((prev) => {
            const next = prev.filter((a) => a.messageId !== ev.messageId);
            next.push({ messageId: ev.messageId, activityType: ev.activityType, content: ev.content ?? {} });
            return next;
          });
          break;
        case "ACTIVITY_DELTA":
          setActivities((prev) =>
            prev.map((a) =>
              a.messageId === ev.messageId
                ? { ...a, content: applyPatch(structuredClone(a.content), (ev.patch ?? []) as Operation[], false, false).newDocument }
                : a
            )
          );
          break;
        case "RUN_STARTED":
          // Ignore synthetic asset runs for the main "thinking" indicator + narration reset.
          if (!String(ev.runId ?? "").startsWith("asset:")) {
            setNarration("");
            setReasoning("");
            setRunning(true);
            setPending(false); // server confirmed the turn started
          }
          break;
        case "RUN_FINISHED":
        case "RUN_ERROR":
          if (!String(ev.runId ?? "").startsWith("asset:")) {
            setRunning(false);
            setPending(false);
            // If this was an NPC reply, commit the streamed text exactly once (from the ref,
            // not from inside a setState updater — StrictMode double-invokes updaters).
            if (npcRunRef.current) {
              const text = npcStreamRef.current.trim();
              npcStreamRef.current = "";
              npcRunRef.current = null;
              setNpcStreaming("");
              if (text) setNpcMessages((m) => [...m, { role: "npc", text }]);
            }
          }
          break;
        default:
          break;
      }
    });
    client.connect();
    return () => {
      offStatus();
      offEvent();
      client.disconnect();
    };
  }, [worldId]);

  const sendInput = useCallback((text: string) => {
    setPending(true); // optimistic: show busy immediately, before the server's RUN_STARTED
    clientRef.current?.sendInput(text);
  }, []);

  const resolveApproval = useCallback(
    (toolCallId: string, result: { approved: boolean; editedArgs?: Record<string, any> }) => {
      clientRef.current?.sendToolResult(toolCallId, result);
      setPendingApproval((cur) => (cur?.toolCallId === toolCallId ? null : cur));
    },
    []
  );

  const consumeUiCommands = useCallback(() => {
    let taken: UiCommand[] = [];
    setUiCommands((q) => {
      taken = q;
      return q.length ? [] : q;
    });
    return taken;
  }, []);

  const beginNpcDialogue = useCallback((npcId: string, npcName: string) => {
    setNpcMessages([]);
    setNpcStreaming("");
    setNpcDialogue({ npcId, npcName }); // optimistic; server confirms via npc_dialogue event
    clientRef.current?.beginNpcDialogue(npcId);
  }, []);

  const endNpcDialogue = useCallback(() => {
    clientRef.current?.endNpcDialogue();
    setNpcDialogue(null);
    npcRunRef.current = null;
  }, []);

  const sendNpcMessage = useCallback((text: string) => {
    const t = text.trim();
    if (!t) return;
    setNpcMessages((m) => [...m, { role: "user", text: t }]);
    setPending(true);
    clientRef.current?.sendInput(t);
  }, []);

  const forkTimeline = useCallback((label: string, fromEventId?: string) => {
    clientRef.current?.forkTimeline(label, fromEventId);
  }, []);

  const switchBranch = useCallback((branchId: string) => {
    clientRef.current?.switchBranch(branchId);
  }, []);

  return {
    worldId: joinedWorldId || worldId,
    status,
    running,
    busy: pending || running,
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
    sendInput,
  };
}
