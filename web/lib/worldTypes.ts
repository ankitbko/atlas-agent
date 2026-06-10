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
