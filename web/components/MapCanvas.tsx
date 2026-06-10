"use client";

// MapCanvas — renders the world's tile grid + city markers with Konva (design Phase 1).
//
// Pure function of world state: reads map.tiles[] (each {x,y,biome,...}) and cities[]. As
// STATE_DELTA patches add tiles, the parent re-renders and tiles paint in incrementally — the
// "watch a map draw itself" moment. Hovering a tile or city surfaces a tooltip.

import { useMemo, useState } from "react";
import { Stage, Layer, Rect, Circle, Text, Group } from "react-konva";
import { biomeColor } from "@/lib/biomes";

type Tile = { x: number; y: number; biome?: string; region?: string; landmark?: string };
type City = {
  id?: string;
  name?: string;
  tile?: { x: number; y: number };
  x?: number;
  y?: number;
  status?: string;
};

export interface MapCanvasProps {
  width: number;
  height: number;
  tiles: Tile[];
  cities: City[];
  pixelSize?: number;
}

function cityXY(c: City): { x: number; y: number } | null {
  if (c.tile && typeof c.tile.x === "number") return { x: c.tile.x, y: c.tile.y };
  if (typeof c.x === "number" && typeof c.y === "number") return { x: c.x, y: c.y };
  return null;
}

export default function MapCanvas({ width, height, tiles, cities, pixelSize = 46 }: MapCanvasProps) {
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
    () => cities.map((c) => `${c.id ?? ""}:${c.name ?? ""}:${c.status ?? ""}`).join("|"),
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
        return (
          <Group
            key={`c-${c.id ?? i}`}
            onMouseEnter={() => setHover(`${c.name ?? "city"}${c.status ? " — " + c.status : ""}`)}
            onMouseLeave={() => setHover(null)}
          >
            <Circle x={cx} y={cy} radius={pixelSize * 0.22} fill="#fff" stroke="#0f172a" strokeWidth={2} perfectDrawEnabled={false} />
            <Circle x={cx} y={cy} radius={pixelSize * 0.1} fill="#0f172a" perfectDrawEnabled={false} />
            <Text
              x={cx - pixelSize}
              y={cy + pixelSize * 0.28}
              width={pixelSize * 2}
              align="center"
              text={c.name ?? ""}
              fontSize={11}
              fontStyle="bold"
              fill="#0f172a"
            />
          </Group>
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [citiesSig, pixelSize]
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
