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
  { id: "service", classes: ["service", "track", "busway"], color: "#39404f", w: [0.35, 1.4, 9], min: 12 },
  { id: "minor", classes: ["minor", "street", "residential", "unclassified"], color: "#4a5262", w: [0.35, 2.8, 18], min: 10 },
  { id: "tertiary", classes: ["tertiary"], color: "#545d6e", w: [0.6, 4, 24], min: 10 },
  { id: "secondary", classes: ["secondary"], color: "#5d6678", w: [1, 5, 28], min: 9 },
  { id: "primary", classes: ["primary"], color: "#687286", w: [1.6, 6, 32], min: 7 },
  { id: "trunk", classes: ["trunk", "motorway"], color: "#788399", w: [2.4, 7, 36], min: 5 },
];

const label = (
  id: string,
  sourceLayer: string,
  filter: ExpressionSpecification,
  size: number | ExpressionSpecification,
  minzoom: number,
  color = "#f0f2f5",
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
  paint: { "text-color": color, "text-halo-color": "#222834", "text-halo-width": 1.6 },
});

/** Estilo próprio sobre dados OpenStreetMap servidos pelo OpenFreeMap. */
export const mapStyle: StyleSpecification = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    osm: {
      type: "vector",
      url: "https://tiles.openfreemap.org/planet/latest",
      minzoom: 0,
      maxzoom: 14,
      attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>',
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
    "sky-color": "#24364c",
    "horizon-color": "#8a7568",
    "fog-color": "#6a6e86",
    "sky-horizon-blend": 0.65,
    "horizon-fog-blend": 0.55,
    "fog-ground-blend": 0.72,
  },
  light: { anchor: "map", color: "#fff0dc", intensity: 0.32, position: [1.4, 285, 45] },
  layers: [
    { id: "bg", type: "background", paint: { "background-color": "#2c3342" } },
    {
      id: "wood",
      type: "fill",
      source: "osm",
      "source-layer": "landcover",
      filter: cls("wood", "grass", "wetland", "farmland"),
      paint: { "fill-color": ["match", ["get", "class"], "wood", "#1c4d43", "#255c4e"], "fill-opacity": 0.8 },
    },
    {
      id: "park",
      type: "fill",
      source: "osm",
      "source-layer": "park",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": "#225a4b", "fill-opacity": 0.45 },
    },
    {
      id: "hills",
      type: "hillshade",
      source: "dem",
      layout: { visibility: "none" },
      paint: { "hillshade-shadow-color": "#1a2029", "hillshade-highlight-color": "#b0b3ba", "hillshade-exaggeration": 0.35 },
    },
    { id: "water", type: "fill", source: "osm", "source-layer": "water", paint: { "fill-color": "#173f5e" } },
    {
      id: "waterway",
      type: "line",
      source: "osm",
      "source-layer": "waterway",
      minzoom: 12,
      paint: { "line-color": "#173f5e", "line-width": width(0.4, 1.4, 6) },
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
        paint: { "line-color": "#2a3058", "line-width": width(r.w[0] + 1, r.w[1] + 1.6, r.w[2] + 5) },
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
      paint: { "fill-color": "#6c7076", "fill-outline-color": "#2f3542" },
    },
    {
      id: "buildings",
      type: "fill-extrusion",
      source: "osm",
      "source-layer": "building",
      minzoom: 13.5,
      layout: { visibility: "none" },
      filter: ["!=", ["get", "hide_3d"], true],
      paint: {
        "fill-extrusion-color": [
          "interpolate",
          ["linear"],
          ["coalesce", ["get", "render_height"], 4],
          0,
          "#6c7076",
          30,
          "#8a8e94",
          90,
          "#a9adb1",
        ],
        "fill-extrusion-height": ["max", 3, ["coalesce", ["get", "render_height"], 4]],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        "fill-extrusion-opacity": 0.92,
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
      paint: { "text-color": "#f0f2f5", "text-halo-color": "#2f3542", "text-halo-width": 1.6 },
    },
    label("suburb", "place", cls("suburb", "neighbourhood", "quarter"), 12, 13, "#c8ccd2"),
    label("town", "place", cls("town", "village"), ["interpolate", ["linear"], ["zoom"], 8, 11, 14, 16], 8),
    label("city", "place", cls("city"), ["interpolate", ["linear"], ["zoom"], 5, 13, 12, 21], 4),
    label("state", "place", cls("state"), 13, 4, "#b6bcc4"),
    label("country", "place", cls("country"), 15, 1),
  ],
};
