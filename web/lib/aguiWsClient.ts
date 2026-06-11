// Minimal AG-UI WebSocket client for the Atlas bridge (design §4.1).
//
// Connects to the invocations host's /invocations_ws transport, sends control frames
// (hello / input / tool_result), and surfaces inbound AG-UI events to a listener.
// A richer @ag-ui/client + CopilotKit transport replaces this from Phase 1 onward; for the
// Phase 0 spike this is enough to prove the patch → STATE_DELTA loop end to end.

export type AgUiEvent = { type: string; [k: string]: any };

type Listener = (event: AgUiEvent) => void;
type StatusListener = (status: ConnectionStatus) => void;
export type ConnectionStatus = "connecting" | "open" | "closed";

export interface HelloFrame {
  type: "hello";
  worldId: string;
  resumeFromSeq?: number;
}

export class AtlasClient {
  private ws: WebSocket | null = null;
  private url: string;
  private worldId: string;
  private listeners = new Set<Listener>();
  private statusListeners = new Set<StatusListener>();
  private closedByUser = false;
  private reconnectDelay = 1000;

  constructor(url: string, worldId: string) {
    this.url = url;
    this.worldId = worldId;
  }

  connect() {
    this.closedByUser = false;
    this.setStatus("connecting");
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.onopen = () => {
      this.setStatus("open");
      this.reconnectDelay = 1000;
      this.send({ type: "hello", worldId: this.worldId });
    };
    ws.onmessage = (ev) => {
      let parsed: AgUiEvent;
      try {
        parsed = JSON.parse(ev.data as string);
      } catch {
        return;
      }
      this.listeners.forEach((l) => l(parsed));
    };
    ws.onclose = () => {
      this.setStatus("closed");
      if (!this.closedByUser) {
        setTimeout(() => this.connect(), this.reconnectDelay);
        this.reconnectDelay = Math.min(this.reconnectDelay * 2, 15000);
      }
    };
    ws.onerror = () => ws.close();
  }

  disconnect() {
    this.closedByUser = true;
    this.ws?.close();
  }

  send(frame: object) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(frame));
    }
  }

  sendInput(text: string) {
    this.send({ type: "input", text });
  }

  sendToolResult(toolCallId: string, result: unknown) {
    this.send({ type: "tool_result", toolCallId, result });
  }

  beginNpcDialogue(npcId: string) {
    this.send({ type: "begin_npc_dialogue", npcId });
  }

  endNpcDialogue() {
    this.send({ type: "end_npc_dialogue" });
  }

  forkTimeline(label: string, fromEventId?: string) {
    this.send({ type: "branch_timeline", label, fromEventId });
  }

  switchBranch(branchId: string) {
    this.send({ type: "switch_branch", branchId });
  }

  onEvent(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  onStatus(l: StatusListener) {
    this.statusListeners.add(l);
    return () => this.statusListeners.delete(l);
  }

  private setStatus(s: ConnectionStatus) {
    this.statusListeners.forEach((l) => l(s));
  }
}

export function defaultWsUrl(): string {
  if (process.env.NEXT_PUBLIC_ATLAS_WS) return process.env.NEXT_PUBLIC_ATLAS_WS;
  if (typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    return `${proto}://localhost:8088/invocations_ws`;
  }
  return "ws://localhost:8088/invocations_ws";
}
