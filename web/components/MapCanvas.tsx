"use client";

// MapCanvas — renders the world's tile grid + city markers with Konva (design Phase 1).
//
// Pure function of world state: reads map.tiles[] (each {x,y,biome,...}) and cities[]. As
// STATE_DELTA patches add tiles, the parent re-renders and tiles paint in incrementally — the
// "watch a map draw itself" moment. Hovering a tile or city surfaces a tooltip.

import { useMemo, useState } from "react";
import { Stage, Layer, Rect, Circle, Text, Group } from "react-konva";
import { biomeColor } from "@/lib/biomes";
import { toText } from "@/lib/worldTypes";

// Map a city's status to a small badge color + whether it's a "distress" state worth a glow.
function statusStyle(status?: string): { color: string; distress: boolean; label: string } {
  const s = (status ?? "").toLowerCase();
  if (!s) return { color: "#94a3b8", distress: false, label: "" };
  if (/(ruin|razed|destroyed|fallen|sacked|burning|lost)/.test(s)) return { color: "#7f1d1d", distress: true, label: s };
  if (/(siege|besieged|blockad|war|raid|attack|under)/.test(s)) return { color: "#dc2626", distress: true, label: s };
  if (/(defiant|militant|tense|watchful|strained|unrest|rebel)/.test(s)) return { color: "#d97706", distress: false, label: s };
  if (/(thriv|prosper|peace|flourish|safe|secure)/.test(s)) return { color: "#16a34a", distress: false, label: s };
  return { color: "#0891b2", distress: false, label: s };
}

type Tile = { x: number; y: number; biome?: string; region?: string; landmark?: string };
type City = {
  id?: string;
  name?: string;
  tile?: { x: number; y: number };
  x?: number;
  y?: number;
  status?: string;
  factionId?: string;
};

export interface MapCanvasProps {
  width: number;
  height: number;
  tiles: Tile[];
  cities: City[];
  pixelSize?: number;
  cityColor?: (c: City) => string; // ring color by controlling faction
  onCityClick?: (id: string) => void;
}

function cityXY(c: City): { x: number; y: number } | null {
  if (c.tile && typeof c.tile.x === "number") return { x: c.tile.x, y: c.tile.y };
  if (typeof c.x === "number" && typeof c.y === "number") return { x: c.x, y: c.y };
  return null;
}

export default function MapCanvas({
  width,
  height,
  tiles,
  cities,
  pixelSize = 46,
  cityColor,
  onCityClick,
}: MapCanvasProps) {
  const [hover, setHover] = useState<string | null>(null);

  const gridW = Math.max(width, ...tiles.map((t) => t.x + 1), 1);
  const gridH = Math.max(height, ...tiles.map((t) => t.y + 1), 1);
  const stageW = gridW * pixelSize;
  const stageH = gridH * pixelSize;

  // Cheap content signatures so the heavy element arrays only rebuild when the map/cities
  // actually change — not on every narration chunk (which also re-renders this component).
  const tilesSig = useMemo(
    () => tiles.map((t) => `${t.x},${t.y},${t.biome ?? ""}`).join("|"),
    [tiles]
  );
  const citiesSig = useMemo(
    () => cities.map((c) => `${c.id ?? ""}:${c.name ?? ""}:${c.status ?? ""}:${c.factionId ?? ""}`).join("|"),
    [cities]
  );

  const tileEls = useMemo(
    () =>
      tiles.map((t, i) => (
        <Rect
          key={`t-${t.x}-${t.y}-${i}`}
          x={t.x * pixelSize}
          y={t.y * pixelSize}
          width={pixelSize}
          height={pixelSize}
          fill={biomeColor(t.biome)}
          stroke="rgba(0,0,0,0.08)"
          strokeWidth={1}
          perfectDrawEnabled={false}
          onMouseEnter={() =>
            setHover(
              `${t.biome ?? "?"}${t.region ? " · " + t.region : ""}${t.landmark ? " · " + t.landmark : ""} (${t.x},${t.y})`
            )
          }
          onMouseLeave={() => setHover(null)}
        />
      )),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tilesSig, pixelSize]
  );

  const cityEls = useMemo(
    () =>
      cities.map((c, i) => {
        const xy = cityXY(c);
        if (!xy) return null;
        const cx = xy.x * pixelSize + pixelSize / 2;
        const cy = xy.y * pixelSize + pixelSize / 2;
        const ring = cityColor ? cityColor(c) : "#0f172a";
        const faction = c.factionId ? ` · ${c.factionId}` : "";
        const st = statusStyle(c.status);
        return (
          <Group
            key={`c-${c.id ?? i}`}
            onClick={() => c.id && onCityClick?.(c.id)}
            onTap={() => c.id && onCityClick?.(c.id)}
            onMouseEnter={() =>
              setHover(`${toText(c.name) || "city"}${c.status ? " — " + toText(c.status) : ""}${faction}`)
            }
            onMouseLeave={() => setHover(null)}
          >
            {/* distress indicator (war / siege / ruin): bold red dashed halo + war icon, on a
                white backing ring so it reads clearly on any biome. */}
            {st.distress && (
              <>
                <Circle x={cx} y={cy} radius={pixelSize * 0.33} stroke="#fff" strokeWidth={7} perfectDrawEnabled={false} />
                <Circle
                  x={cx}
                  y={cy}
                  radius={pixelSize * 0.33}
                  stroke={st.color}
                  strokeWidth={4}
                  dash={[6, 4]}
                  perfectDrawEnabled={false}
                />
                <Text
                  x={cx - pixelSize * 0.5}
                  y={cy - pixelSize * 0.66}
                  width={pixelSize}
                  align="center"
                  text="⚔"
                  fontSize={pixelSize * 0.36}
                  perfectDrawEnabled={false}
                />
              </>
            )}
            {/* white halo so the colored ring reads on any biome */}
            <Circle x={cx} y={cy} radius={pixelSize * 0.26} fill="#fff" perfectDrawEnabled={false} />
            {/* faction-colored ring */}
            <Circle x={cx} y={cy} radius={pixelSize * 0.22} fill="#fff" stroke={ring} strokeWidth={3} perfectDrawEnabled={false} />
            <Circle x={cx} y={cy} radius={pixelSize * 0.1} fill={ring} perfectDrawEnabled={false} />
            {/* status badge dot (top-right of marker) */}
            {c.status && (
              <Circle
                x={cx + pixelSize * 0.18}
                y={cy - pixelSize * 0.18}
                radius={pixelSize * 0.08}
                fill={st.color}
                stroke="#fff"
                strokeWidth={1.5}
                perfectDrawEnabled={false}
              />
            )}
            <Text
              x={cx - pixelSize}
              y={cy + pixelSize * 0.3}
              width={pixelSize * 2}
              align="center"
              text={toText(c.name)}
              fontSize={11}
              fontStyle="bold"
              fill="#0f172a"
            />
          </Group>
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [citiesSig, pixelSize, cityColor, onCityClick]
  );

  if (!tiles.length) {
    return (
      <div style={{ color: "#94a3b8", fontSize: 14, padding: 24 }}>
        The map will paint itself here as the agent seeds the world…
      </div>
    );
  }

  return (
    <div>
      <div style={{ overflow: "auto", border: "1px solid #e2e8f0", borderRadius: 8, background: "#f1f5f9" }}>
        <Stage width={stageW} height={stageH}>
          <Layer>{tileEls}</Layer>
          <Layer>{cityEls}</Layer>
        </Stage>
      </div>
      <div style={{ height: 20, marginTop: 6, fontSize: 12, color: "#475569" }}>
        {hover ?? `${tiles.length} tiles · ${cities.length} cities`}
      </div>
    </div>
  );
}
