// useAtlasWorld — binds the AG-UI event stream to a live world state object (design §4.5).
//
// Applies STATE_SNAPSHOT (replace) and STATE_DELTA (RFC-6902 JSON Patch via fast-json-patch),
// accumulates streamed narration (TEXT_MESSAGE_CHUNK), and tracks run + connection status.
// This is the Phase 0 stand-in for CopilotKit's useCoAgent shared-state binding.

"use client";

import { applyPatch, type Operation } from "fast-json-patch";
import { useCallback, useEffect, useRef, useState } from "react";
import { AtlasClient, ConnectionStatus } from "./aguiWsClient";
import { AtlasConfig, foundryReady, saveConfig, wsUrlFor } from "./config";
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

export function useAtlasWorld(config: AtlasConfig) {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [running, setRunning] = useState(false);
  const [pending, setPending] = useState(false); // set on send, cleared when the run ends
  const [world, setWorld] = useState<World | null>(null);
  const [narration, setNarration] = useState("");
  const [reasoning, setReasoning] = useState("");
  const [activities, setActivities] = useState<Activity[]>([]);
  const [joinedWorldId, setJoinedWorldId] = useState("");
  const [uiCommands, setUiCommands] = useState<UiCommand[]>([]);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const [npcDialogue, setNpcDialogue] = useState<NpcDialogue | null>(null);
  const [npcMessages, setNpcMessages] = useState<NpcMessage[]>([]);
  const [npcStreaming, setNpcStreaming] = useState(""); // current in-flight NPC reply (for display)
  // Foundry session state: the resolved agent_session_id + any gateway error.
  const [agentSessionId, setAgentSessionId] = useState<string>(config.sessionId || "");
  const [gatewayError, setGatewayError] = useState<string | null>(null);
  // Session targeting: which session to connect to ("" = let the service create one) + a nonce so
  // an explicit "New Session" reconnects even when the requested id is unchanged.
  const [sessionId, setSessionId] = useState<string>(config.sessionId || "");
  const [nonce, setNonce] = useState(0);
  const clientRef = useRef<AtlasClient | null>(null);
  // accumulate streaming tool-call args by toolCallId until TOOL_CALL_END
  const toolCallsRef = useRef<Record<string, { name: string; args: string }>>({});
  // whether the in-flight run is an NPC reply (set by the run_kind custom event)
  const npcRunRef = useRef<string | null>(null);
  // mirror of the streaming buffer so we can commit it exactly once on RUN_FINISHED
  // (avoids appending inside a setState updater, which StrictMode double-invokes).
  const npcStreamRef = useRef("");

  // A stable local worldId for the local-agent mode (foundry mode uses the agent_session_id).
  // Resolve it AFTER mount (in an effect) — reading localStorage during render would make the
  // client's first paint differ from the server's (hydration mismatch).
  const [localWorldId, setLocalWorldId] = useState("");
  useEffect(() => {
    setLocalWorldId(getOrCreateWorldId());
  }, []);

  // Identity of the connection target, excluding the session — when this changes (e.g. the user
  // edits Settings or flips mode) we reset session targeting.
  const baseKey =
    config.mode === "foundry"
      ? `foundry|${config.endpoint}|${config.agent}|${config.apiVersion}|${config.isolationKey || ""}`
      : "local";
  const prevBaseKey = useRef(baseKey);
  useEffect(() => {
    if (prevBaseKey.current !== baseKey) {
      prevBaseKey.current = baseKey;
      setSessionId(config.sessionId || "");
      setAgentSessionId(config.sessionId || "");
      setNonce(0);
    }
  }, [baseKey, config.sessionId]);

  // Local mode also keys on localWorldId so we (re)connect once it resolves post-mount.
  const connKey = `${baseKey}|s=${sessionId}|n=${nonce}|w=${config.mode === "foundry" ? "" : localWorldId}`;

  useEffect(() => {
    const isFoundry = config.mode === "foundry";
    // In foundry mode, don't try to connect until the config is complete.
    if (isFoundry && !foundryReady(config)) {
      setStatus("closed");
      return;
    }
    // In local mode, wait for the client-resolved worldId.
    if (!isFoundry && !localWorldId) {
      return;
    }
    const url = wsUrlFor({ ...config, sessionId });
    const worldId = isFoundry ? sessionId || "atlas-world" : localWorldId || "atlas-world";
    const client = new AtlasClient(url, worldId);
    clientRef.current = client;
    setGatewayError(null);
    const offStatus = client.onStatus(setStatus);
    const offEvent = client.onEvent((ev) => {
      switch (ev.type) {
        case "GATEWAY_SESSION": {
          // The gateway resolved the Foundry session id (esp. for a freshly-created session).
          const id = ev.agentSessionId;
          if (id) {
            setAgentSessionId(id);
            saveConfig({ ...config, sessionId: id }); // persist so a reload reattaches
          }
          break;
        }
        case "GATEWAY_OPEN":
          break;
        case "GATEWAY_ERROR":
          setGatewayError(ev.message || "gateway error");
          break;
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
          } else if (ev.name === "approval_resolved") {
            // The pending approval was resolved (possibly from another tab/channel) — clear the card.
            const tcid = ev.value?.toolCallId;
            setPendingApproval((cur) => (cur && (!tcid || cur.toolCallId === tcid) ? null : cur));
          } else if (ev.name === "resync") {
            // After a reconnect replay, verify we converged to the server's authoritative hash.
            // On mismatch, force a full snapshot (self-healing, Phase 6.3).
            const serverHash = ev.value?.worldHash;
            setWorld((prev) => {
              const localHash = prev?.meta?.worldHash;
              if (ev.value?.mode === "replay" && serverHash && localHash && serverHash !== localHash) {
                clientRef.current?.requestFullResync();
              }
              return prev;
            });
          } else if (ev.name === "export_ready" && ev.value?.content != null) {
            // Trigger a browser download of the exported campaign book / JSON.
            try {
              const mime = ev.value.format === "json" ? "application/json" : "text/markdown";
              const blob = new Blob([ev.value.content], { type: `${mime};charset=utf-8` });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = ev.value.filename || (ev.value.format === "json" ? "atlas-world.json" : "atlas-campaign.md");
              document.body.appendChild(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            } catch {
              /* ignore download failures */
            }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connKey]);

  // ── Foundry session management ──────────────────────────────────────────────
  const switchSession = useCallback((id: string) => {
    setAgentSessionId(id);
    setSessionId(id);
    setNonce((n) => n + 1); // force reconnect even if id is unchanged
  }, []);

  const newSession = useCallback(() => {
    setAgentSessionId("");
    setSessionId(""); // empty → the service auto-creates a fresh session
    setNonce((n) => n + 1);
    saveConfig({ ...config, sessionId: "" });
  }, [config]);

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

  const exportWorld = useCallback((format: "markdown" | "json") => {
    clientRef.current?.exportWorld(format);
  }, []);

  return {
    worldId: joinedWorldId || (config.mode === "foundry" ? agentSessionId : localWorldId),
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
    exportWorld,
    sendInput,
    // Foundry connection/session
    agentSessionId,
    gatewayError,
    switchSession,
    newSession,
  };
}
