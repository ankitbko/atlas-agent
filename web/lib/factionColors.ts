// Stable per-faction colors, so a faction's color is consistent across the map, its card, and
// the legend. Colors are assigned by the faction's position in the factions list (deterministic
// for a given world), with a hashed fallback.

import type { Faction, World } from "./worldTypes";

const PALETTE = [
  "#2563eb", // blue
  "#dc2626", // red
  "#16a34a", // green
  "#9333ea", // purple
  "#ea580c", // orange
  "#0891b2", // cyan
  "#ca8a04", // amber
  "#db2777", // pink
  "#4b5563", // slate
  "#65a30d", // lime
];

function hashIndex(s: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % mod;
}

/** Build a faction-id → color map for the current world. */
export function factionColors(world: World | null): Record<string, string> {
  const out: Record<string, string> = {};
  const factions = world?.factions ?? [];
  factions.forEach((f, i) => {
    out[f.id] = PALETTE[i % PALETTE.length] ?? PALETTE[hashIndex(f.id, PALETTE.length)];
  });
  return out;
}

export function factionColor(world: World | null, factionId?: string): string {
  if (!factionId) return "#94a3b8";
  return factionColors(world)[factionId] ?? PALETTE[hashIndex(factionId, PALETTE.length)];
}

/** Cities controlled by a faction: those whose factionId matches, plus its seat city. */
export function citiesOfFaction(world: World | null, faction: Faction): { id: string; name?: string }[] {
  const cities = world?.cities ?? [];
  const owned = cities.filter(
    (c) => c.factionId === faction.id || c.id === (faction.seatCityId as string | undefined)
  );
  // de-dupe by id
  const seen = new Set<string>();
  const out: { id: string; name?: string }[] = [];
  for (const c of owned) {
    if (!seen.has(c.id)) {
      seen.add(c.id);
      out.push({ id: c.id, name: typeof c.name === "string" ? c.name : c.id });
    }
  }
  return out;
}
