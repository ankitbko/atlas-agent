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

export function useAtlasWorld() {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [running, setRunning] = useState(false);
  const [world, setWorld] = useState<World | null>(null);
  const [narration, setNarration] = useState("");
  const [reasoning, setReasoning] = useState("");
  const [activities, setActivities] = useState<Activity[]>([]);
  const [worldId, setWorldId] = useState("");
  const [joinedWorldId, setJoinedWorldId] = useState("");
  const clientRef = useRef<AtlasClient | null>(null);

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
          setNarration((prev) => prev + (ev.delta ?? ""));
          break;
        case "REASONING_MESSAGE_CHUNK":
          setReasoning((prev) => prev + (ev.delta ?? ""));
          break;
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
          setNarration("");
          setReasoning("");
          setRunning(true);
          break;
        case "RUN_FINISHED":
        case "RUN_ERROR":
          setRunning(false);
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
    clientRef.current?.sendInput(text);
  }, []);

  return {
    worldId: joinedWorldId || worldId,
    status,
    running,
    world,
    narration,
    reasoning,
    activities,
    sendInput,
  };
}
