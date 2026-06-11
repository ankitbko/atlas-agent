// Shared world-state types for the frontend. These mirror the shapes the Atlas agent converges
// on (see server worldcraft skill); all are intentionally loose (extra fields allowed) since the
// agent enriches entities with flavour fields.

export interface Tile {
  x: number;
  y: number;
  biome?: string;
  region?: string;
  landmark?: string;
}

export interface City {
  id: string;
  name?: string;
  tile?: { x: number; y: number };
  x?: number;
  y?: number;
  kind?: string;
  status?: string;
  population?: number;
  summary?: string;
  factionId?: string;
  rulerId?: string;
  [k: string]: unknown;
}

export interface Faction {
  id: string;
  name?: string;
  type?: string;
  seatCityId?: string;
  leaderId?: string;
  influence?: string;
  summary?: string;
  goals?: string[];
  values?: string[];
  alliesWith?: string[];
  atWarWith?: string[];
  sigil?: { status?: string; svgRef?: string | null; ref?: string | null };
  [k: string]: unknown;
}

export interface Npc {
  id: string;
  name?: string;
  role?: string;
  cityId?: string;
  factionId?: string;
  traits?: string[];
  personality?: string;
  goal?: string;
  knows?: string[];
  [k: string]: unknown;
}

export interface TimelineEvent {
  id: string;
  year?: number;
  title?: string;
  summary?: string;
  factionIds?: string[];
  branchId?: string;
  [k: string]: unknown;
}

export interface Secret {
  id: string;
  title?: string;
  summary?: string;
  relatedIds?: string[];
  [k: string]: unknown;
}

export interface Asset {
  id: string;
  kind?: string;
  ownerId?: string;
  status?: "pending" | "rendering" | "ready" | "failed";
  ref?: string | null;
  svgRef?: string | null;
  jobId?: string;
  [k: string]: unknown;
}

export interface Branch {
  id: string;
  label?: string;
  parentBranchId?: string | null;
  forkedFromEventId?: string;
  [k: string]: unknown;
}

export interface World {
  schemaVersion?: number;
  world?: {
    id?: string;
    name?: string;
    premise?: string;
    ageInYears?: number;
    tone?: string[];
    genStatus?: string;
  };
  map?: { width?: number; height?: number; tiles?: Tile[] };
  cities?: City[];
  factions?: Faction[];
  npcs?: Npc[];
  timeline?: TimelineEvent[];
  secrets?: Secret[];
  branches?: Branch[];
  assets?: Asset[];
  meta?: { activeBranchId?: string; lastPatchSeq?: number; worldHash?: string };
  [k: string]: unknown;
}

export function cityById(world: World | null, id?: string): City | undefined {
  if (!world || !id) return undefined;
  return (world.cities ?? []).find((c) => c.id === id);
}

export function npcById(world: World | null, id?: string): Npc | undefined {
  if (!world || !id) return undefined;
  return (world.npcs ?? []).find((n) => n.id === id);
}

export function assetForOwner(world: World | null, ownerId?: string, kind = "sigil"): Asset | undefined {
  if (!world || !ownerId) return undefined;
  return (world.assets ?? []).find((a) => a.ownerId === ownerId && a.kind === kind);
}

// The agent sometimes emits list items / fields as objects (e.g. a rumor as
// {id, text, credibility}, a goal as {text}) instead of plain strings. Render any shape safely
// as a short label so React never receives a raw object as a child.
export function toText(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    const pick = o.text ?? o.label ?? o.name ?? o.title ?? o.summary ?? o.value;
    if (typeof pick === "string") return pick;
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  }
  return String(v);
}

// Coerce an unknown value to an array of label strings (drops empties).
export function toTextList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map(toText).filter(Boolean);
}

// ── Branching (Phase 5) ──────────────────────────────────────────────────────
// The set of branch ids visible from `activeId`: the active branch plus all of its ancestors up to
// the root ("main"). An event is visible if it has no branchId (legacy/canon) or its branchId is in
// this lineage — so a what-if view shows canon-up-to-the-fork plus the what-if's own events, while
// hiding sibling branches.
export function branchLineage(branches: Branch[], activeId?: string): Set<string> {
  const byId = new Map((branches ?? []).map((b) => [b.id, b]));
  const set = new Set<string>();
  let cur: string | null | undefined = activeId ?? "main";
  while (cur && !set.has(cur)) {
    set.add(cur);
    cur = byId.get(cur)?.parentBranchId ?? null;
  }
  return set;
}

export function activeBranchId(world: World | null): string {
  return world?.meta?.activeBranchId ?? "main";
}

export function visibleTimeline(world: World | null): TimelineEvent[] {
  if (!world) return [];
  const events = world.timeline ?? [];
  const lineage = branchLineage(world.branches ?? [], activeBranchId(world));
  return events.filter((e) => !e.branchId || lineage.has(e.branchId));
}
