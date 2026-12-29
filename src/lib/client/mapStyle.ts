import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";

const width = (z10: number, z14: number, z18: number): ExpressionSpecification => [
  "interpolate",
  ["exponential", 1.6],
  ["zoom"],
  10,
  z10,
  14,
  z14,
  18,
  z18,
];

const cls = (...names: string[]): ExpressionSpecification => ["in", ["get", "class"], ["literal", names]];
const isTunnel: ExpressionSpecification = ["==", ["get", "brunnel"], "tunnel"];
const surface: ExpressionSpecification = ["!=", ["get", "brunnel"], "tunnel"];
const name: ExpressionSpecification = ["coalesce", ["get", "name:pt"], ["get", "name"]];

const ROADS: { id: string; classes: string[]; color: string; w: [number, number, number]; min: number }[] = [
  { id: "service", classes: ["service", "track", "busway"], color: "#e8eef2", w: [0.35, 1.4, 9], min: 12 },
  { id: "minor", classes: ["minor", "street", "residential", "unclassified"], color: "#ffffff", w: [0.35, 2.8, 18], min: 10 },
  { id: "tertiary", classes: ["tertiary"], color: "#fff7d6", w: [0.6, 4, 24], min: 10 },
  { id: "secondary", classes: ["secondary"], color: "#ffe9a8", w: [1, 5, 28], min: 9 },
  { id: "primary", classes: ["primary"], color: "#ffd166", w: [1.6, 6, 32], min: 7 },
  { id: "trunk", classes: ["trunk", "motorway"], color: "#fb923c", w: [2.4, 7, 36], min: 5 },
];

const label = (
  id: string,
  sourceLayer: string,
  filter: ExpressionSpecification,
  size: number | ExpressionSpecification,
  minzoom: number,
  color = "#35495a",
): LayerSpecification => ({
  id,
  type: "symbol",
  source: "osm",
  "source-layer": sourceLayer,
  minzoom,
  filter,
  layout: {
    "text-field": name,
    "text-font": ["Noto Sans Bold"],
    "text-size": size,
    "text-max-width": 8,
  },
  paint: { "text-color": color, "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
});

/** Estilo próprio sobre dados OpenStreetMap servidos pelo OpenFreeMap. */
export const mapStyle: StyleSpecification = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    osm: {
      type: "vector",
      url: "https://tiles.openfreemap.org/planet",
      minzoom: 0,
      maxzoom: 14,
      attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    },
    // Base raster pública do OpenStreetMap: permanece visível mesmo se os tiles vetoriais falharem.
    "online-fallback": {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      minzoom: 0,
      maxzoom: 20,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> © <a href="https://carto.com/attributions">CARTO</a>',
    },
    dem: {
      type: "raster-dem",
      tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
      encoding: "terrarium",
      tileSize: 256,
      maxzoom: 13,
      attribution: "Relevo: Terrain Tiles (AWS Open Data)",
    },
  },
  sky: {
    "sky-color": "#38bdf8",
    "horizon-color": "#bae6fd",
    "fog-color": "#dbeafe",
    "sky-horizon-blend": 0.8,
    "horizon-fog-blend": 0.7,
    "fog-ground-blend": 0.82,
  },
  light: { anchor: "map", color: "#ffffff", intensity: 0.48, position: [1.2, 315, 40] },
  layers: [
    { id: "bg", type: "background", paint: { "background-color": "#e7f0dc" } },
    {
      id: "online-fallback",
      type: "raster",
      source: "online-fallback",
      layout: { visibility: "none" },
      paint: { "raster-opacity": 1, "raster-fade-duration": 0 },
    },
    {
      id: "wood",
      type: "fill",
      source: "osm",
      "source-layer": "landcover",
      filter: cls("wood", "grass", "wetland", "farmland"),
      paint: { "fill-color": ["match", ["get", "class"], "wood", "#4d9f5f", "wetland", "#7fc8a9", "farmland", "#f2e6a2", "#a8dd8a"], "fill-opacity": 0.9 },
    },
    {
      id: "park",
      type: "fill",
      source: "osm",
      "source-layer": "park",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": "#7ed37e", "fill-opacity": 0.9 },
    },
    {
      id: "hills",
      type: "hillshade",
      source: "dem",
      layout: { visibility: "none" },
      paint: { "hillshade-shadow-color": "#3f6212", "hillshade-highlight-color": "#fef9c3", "hillshade-accent-color": "#84cc16", "hillshade-exaggeration": 0.38 },
    },
    { id: "water", type: "fill", source: "osm", "source-layer": "water", paint: { "fill-color": "#38bdf8" } },
    {
      id: "waterway",
      type: "line",
      source: "osm",
      "source-layer": "waterway",
      minzoom: 12,
      paint: { "line-color": "#0284c7", "line-width": width(0.6, 1.8, 6) },
    },
    {
      id: "tunnels",
      type: "line",
      source: "osm",
      "source-layer": "transportation",
      minzoom: 12,
      filter: ["all", isTunnel, cls("motorway", "trunk", "primary", "secondary", "tertiary", "minor")],
      paint: { "line-color": "#5d6678", "line-width": width(1, 4, 24), "line-opacity": 0.35, "line-dasharray": [1.5, 1] },
    },
    ...ROADS.map(
      (r): LayerSpecification => ({
        id: `case-${r.id}`,
        type: "line",
        source: "osm",
        "source-layer": "transportation",
        minzoom: Math.max(r.min, 13),
        filter: ["all", surface, cls(...r.classes)],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#94a3b8", "line-width": width(r.w[0] + 1, r.w[1] + 1.6, r.w[2] + 5) },
      }),
    ),
    ...ROADS.map(
      (r): LayerSpecification => ({
        id: `road-${r.id}`,
        type: "line",
        source: "osm",
        "source-layer": "transportation",
        minzoom: r.min,
        filter: ["all", surface, cls(...r.classes)],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": r.color, "line-width": width(...r.w) },
      }),
    ),
    {
      id: "footprints",
      type: "fill",
      source: "osm",
      "source-layer": "building",
      minzoom: 14,
      paint: { "fill-color": "#fde68a", "fill-outline-color": "#d97706" },
    },
    {
      id: "buildings",
      type: "fill-extrusion",
      source: "osm",
      "source-layer": "building",
      minzoom: 15,
      layout: { visibility: "none" },
      filter: ["!=", ["get", "hide_3d"], true],
      paint: {
        "fill-extrusion-color": [
          "interpolate",
          ["linear"],
          ["max", 3, ["to-number", ["coalesce", ["get", "render_height"], ["get", "height"], 4]]],
          3,
          "#fde68a",
          18,
          "#fca5a5",
          45,
          "#93c5fd",
          90,
          "#818cf8",
        ],
        "fill-extrusion-height": [
          "max",
          3,
          ["to-number", ["coalesce", ["get", "render_height"], ["get", "height"], 4]],
        ],
        "fill-extrusion-base": [
          "max",
          0,
          ["to-number", ["coalesce", ["get", "render_min_height"], ["get", "min_height"], 0]],
        ],
        "fill-extrusion-opacity": 0.9,
        "fill-extrusion-vertical-gradient": true,
      },
    },
    {
      id: "road-names",
      type: "symbol",
      source: "osm",
      "source-layer": "transportation_name",
      minzoom: 11,
      filter: ["!", cls("path", "track")],
      layout: {
        "symbol-placement": "line",
        "text-field": name,
        "text-font": ["Noto Sans Regular"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 13, 11, 18, 15],
        "text-rotation-alignment": "map",
      },
      paint: { "text-color": "#35495a", "text-halo-color": "#ffffff", "text-halo-width": 2 },
    },
    label("suburb", "place", cls("suburb", "neighbourhood", "quarter"), 12, 13, "#475569"),
    label("town", "place", cls("town", "village"), ["interpolate", ["linear"], ["zoom"], 8, 11, 14, 16], 8),
    label("city", "place", cls("city"), ["interpolate", ["linear"], ["zoom"], 5, 13, 12, 21], 4),
    label("state", "place", cls("state"), 13, 4, "#64748b"),
    label("country", "place", cls("country"), 15, 1),
  ],
};

/**
 * Estilo sem nenhuma dependência remota: tiles do PMTiles local e fontes
 * servidas pelo próprio app (em cache no service worker). Sem raster e sem relevo.
 */
export function localMapStyle(tilesUrl: string, appOrigin: string): StyleSpecification {
  return {
    ...mapStyle,
    glyphs: `${appOrigin}/fonts/{fontstack}/{range}.pbf`,
    sources: {
      osm: { type: "vector", url: tilesUrl, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>' },
    },
    layers: mapStyle.layers.filter((layer) => !("source" in layer) || layer.source === "osm"),
  };
}
