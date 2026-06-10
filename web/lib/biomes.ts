// Biome → color palette for the map canvas.
//
// The agent invents descriptive biome strings (e.g. "salt-dunes", "glass-desert", "dead-oasis").
// We map a curated set to hand-picked colors, and fall back to a deterministic hash-derived hue
// for anything unseen — so the map always renders, even as the agent invents new terrain.

const KNOWN: Record<string, string> = {
  ocean: "#1e4e6b",
  sea: "#1e4e6b",
  "salt-marsh": "#5b7a6a",
  "salt-flat": "#d9d2c0",
  "salt-dunes": "#e6dcc3",
  "salt-flats": "#d9d2c0",
  desert: "#d9a441",
  "red-desert": "#b5562f",
  "ash-dunes": "#8a8076",
  "black-dunes": "#3b3a3c",
  "dune-sea": "#e0b052",
  "dust-basin": "#c2a878",
  "glass-desert": "#9bb7c4",
  "obsidian-waste": "#2f2b33",
  "stone-desert": "#9c9182",
  "canyon-desert": "#a85f3c",
  "cliff-desert": "#b07a4e",
  "dead-oasis": "#7a8a5a",
  "fading-oasis": "#6f9a5e",
  oasis: "#3f8f5a",
  "ruined-cisterns": "#6b6f73",
  "ancient-reservoir": "#3a6e7a",
  "buried-city": "#7d6b54",
  forest: "#2f6f3e",
  grassland: "#6fae54",
  mountain: "#6b6256",
  tundra: "#cdd6d8",
  swamp: "#4a5a44",
};

function hashHue(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % 360;
}

export function biomeColor(biome: string | undefined): string {
  if (!biome) return "#cbd5e1";
  const key = biome.toLowerCase().trim();
  if (KNOWN[key]) return KNOWN[key];
  // deterministic muted fallback so unseen biomes still get a stable, earthy color
  const hue = hashHue(key);
  return `hsl(${hue} 35% 55%)`;
}

// A short legend of the biomes currently present, for the UI.
export function biomeLegend(biomes: string[]): { biome: string; color: string }[] {
  return Array.from(new Set(biomes.filter(Boolean)))
    .sort()
    .map((b) => ({ biome: b, color: biomeColor(b) }));
}
