import { z } from "zod";

/**
 * The MapSpec is the single source of truth for a map. It is produced by the
 * map-intelligence step (Claude API, with a deterministic fallback) and consumed
 * by the D3 renderer. Validated with Zod so untrusted model output can never
 * crash the renderer, anything missing or malformed falls back to a sane default.
 */

export const MAP_TYPES = [
  "choropleth", // filled regions coloured by a value
  "footprint", // highlight selected regions/countries on a clean canvas
  "proportional_symbol", // circles sized by a value, at points/centroids
  "graduated_symbol", // circles sized + coloured by class
  "dot", // one dot per record (density)
  "point", // simple located points
  "categorical_point", // points coloured by category
  "reference", // an atlas plate: the units themselves, tinted and named (e.g. "Prefectures of Japan")
  "fictional", // an invented place (a treasure island, a fantasy realm), drawn from spec.fiction
] as const;

/** Map types drawn on real geography (everything except an invented world). */
export const REAL_MAP_TYPES = MAP_TYPES.filter((t) => t !== "fictional") as Exclude<(typeof MAP_TYPES)[number], "fictional">[];

export const GEO_LEVELS = [
  "world",
  "continent",
  "country",
  "admin1", // province / state
  "admin2", // district / county
  "city",
] as const;

/**
 * The look of the base map:
 *  - atlas   , a physical school-atlas page: hypsometric relief, sea depths, rivers, lakes
 *  - classic , a political atlas page: pastel countries, water-lined coasts, rivers
 *  - minimal , quiet paper-and-ink, for reports where the data must be the only colour
 *  - editorial, flat, bold, newsroom-graphic: grey land, crisp white borders, no terrain or rivers
 *  - night   , a dark ground where the data glows, for launches, decks and social posts
 *  - dots    , dot-matrix: land and data drawn as a grid of dots, poster-like
 */
export const MAP_STYLES = ["editorial", "night", "dots", "atlas", "classic", "minimal"] as const;

export const PALETTE_KINDS = ["sequential", "diverging", "qualitative"] as const;
export const CLASSIFICATIONS = ["quantile", "equal_interval", "jenks"] as const;
export const PAGE_SIZES = ["A4", "Letter"] as const;
export const ORIENTATIONS = ["portrait", "landscape"] as const;
export const DESTINATIONS = ["report", "briefing", "social"] as const;
export const MAP_LAYOUTS = ["centered", "feature", "report"] as const;

export const FurnitureSchema = z.object({
  title: z.boolean().default(true),
  legend: z.boolean().default(true),
  scalebar: z.boolean().default(true),
  north_arrow: z.boolean().default(true),
  caption: z.boolean().default(false),
  source: z.boolean().default(true),
  graticule: z.boolean().default(true),
  labels: z.boolean().default(true), // place names: countries, cities, seas, peaks
});
export type Furniture = z.infer<typeof FurnitureSchema>;

export const DecisionSchema = z.object({
  rule: z.string(), // e.g. "G1", "Q3"
  topic: z.string(), // "Geography", "Map type", "Classes", …
  choice: z.string(),
  because: z.string(),
  by: z.enum(["brief", "data", "rules", "ai", "check"]),
});
export type Decision = z.infer<typeof DecisionSchema>;

export const ResearchSourcesSchema = z.object({
  method: z.string().min(1).max(440),
  sources: z.array(z.object({
    title: z.string().min(1).max(150),
    url: z.url({ protocol: /^https?$/ }).max(2048),
  })).min(1).max(12),
});

const HEX = z.string().regex(/^#[0-9a-f]{6}$/i);

/** Finishes: how the ink sits on the page. "clean" is the default vector look. */
export const FINISHES = ["clean", "hand", "engraved", "grain"] as const;
export const FRAMES = ["none", "rule", "double", "ornate"] as const;
export const COMPASSES = ["arrow", "rose", "none"] as const;
export const LABEL_DENSITIES = ["sparse", "normal", "rich"] as const;

/**
 * A note written on the map, pinned to a place in the data or the boundaries (real
 * maps) or to a point on the canvas (invented maps, x and y from 0 to 100).
 */
export const AnnotationSchema = z.object({
  text: z.string().min(1).max(160),
  place: z.string().max(100).optional(),
  x: z.number().min(0).max(100).optional(),
  y: z.number().min(0).max(100).optional(),
});
export type Annotation = z.infer<typeof AnnotationSchema>;

/**
 * The art direction the AI designer can set beyond the style presets. Every field is
 * optional: a spec without `art` renders exactly as the style preset draws it.
 */
export const ArtSchema = z.object({
  /** Data colours, light to dark (or low, midpoint, high for diverging data). */
  ramp: z.array(HEX).min(2).max(9).optional(),
  /** One colour for highlighted places and single-colour symbols. */
  accent: HEX.optional(),
  paper: HEX.optional(),
  land: HEX.optional(),
  water: HEX.optional(),
  border: HEX.optional(),
  ink: HEX.optional(),
  /** Places drawn with extra weight (names as in the data or the boundaries). */
  emphasis: z.array(z.string().max(100)).max(12).optional(),
  annotations: z.array(AnnotationSchema).max(6).optional(),
  finish: z.enum(FINISHES).optional(),
  frame: z.enum(FRAMES).optional(),
  compass: z.enum(COMPASSES).optional(),
  labelDensity: z.enum(LABEL_DENSITIES).optional(),
  /** Places without data: hatched (default) or a plain quiet grey. */
  missing: z.enum(["hatch", "plain"]).optional(),
});
export type Art = z.infer<typeof ArtSchema>;

/** A point on an invented map's canvas: x from the left, y from the top, 0 to 100. */
const CanvasPoint = z.object({ x: z.number().min(-5).max(105), y: z.number().min(-5).max(105) });
export type CanvasPoint = z.infer<typeof CanvasPoint>;
const Named = z.string().max(60).optional();

export const FICTION_PLACE_KINDS = [
  "city", "town", "village", "castle", "tower", "ruin", "temple", "port", "cave",
  "camp", "landmark", "shipwreck", "treasure", "lighthouse", "mine", "bridge",
] as const;
export const FICTION_AREA_KINDS = ["realm", "region", "ocean", "sea", "bay", "strait", "desert", "marsh", "plain", "isle"] as const;
export const FICTION_ROUTE_KINDS = ["trail", "road", "sea"] as const;

/**
 * An invented world, sketched by the designer on a 0 to 100 canvas. The renderer
 * turns the coarse sketch into an organic drawing (fractal coastlines, meandering
 * rivers, hand-drawn mountains and trees) from `seed`, so the same spec always
 * draws the same map.
 */
export const FictionSchema = z.object({
  seed: z.number().int().min(0).max(2 ** 31).default(1),
  /** Canvas proportions; the canvas is fitted into the map frame. */
  aspect: z.number().min(0.4).max(2.5).default(1.4),
  /** Text for the scale bar, e.g. "10 leagues". Empty or missing: no scale bar. */
  scaleLabel: z.string().max(40).optional(),
  lands: z.array(z.object({ name: Named, outline: z.array(CanvasPoint).min(3).max(60), roughness: z.number().min(0).max(1).default(0.5) })).min(1).max(14),
  lakes: z.array(z.object({ name: Named, outline: z.array(CanvasPoint).min(3).max(30) })).max(10).default([]),
  rivers: z.array(z.object({ name: Named, path: z.array(CanvasPoint).min(2).max(30) })).max(12).default([]),
  mountains: z.array(z.object({ name: Named, path: z.array(CanvasPoint).min(1).max(20), height: z.number().min(0).max(1).default(0.6) })).max(12).default([]),
  forests: z.array(z.object({ name: Named, outline: z.array(CanvasPoint).min(3).max(24) })).max(12).default([]),
  borders: z.array(z.object({ path: z.array(CanvasPoint).min(2).max(30) })).max(10).default([]),
  areas: z.array(z.object({ name: z.string().min(1).max(60), at: CanvasPoint, kind: z.enum(FICTION_AREA_KINDS).default("region") })).max(16).default([]),
  places: z.array(z.object({ name: z.string().max(60).default(""), at: CanvasPoint, kind: z.enum(FICTION_PLACE_KINDS).default("town") })).max(40).default([]),
  routes: z.array(z.object({ name: Named, path: z.array(CanvasPoint).min(2).max(30), kind: z.enum(FICTION_ROUTE_KINDS).default("trail") })).max(10).default([]),
});
export type Fiction = z.infer<typeof FictionSchema>;

/** Choices the customer made, which no designer may change. */
export const DESIGN_LOCKS = ["title", "words", "style", "palette", "fonts", "layout", "mapType", "geography", "furniture"] as const;
export type DesignLock = (typeof DESIGN_LOCKS)[number];

/** How the map was designed, for the customer and for measuring how often the AI ran. */
export const DesignMetaSchema = z.object({
  engine: z.enum(["ai", "rules"]),
  model: z.string().max(60).optional(),
  /** Times the designer looked at a rendered preview and revised it. */
  reviews: z.number().int().min(0).max(10).default(0),
  /** Design steps still to run (the first is the AI's draft while engine is "rules"). */
  pending: z.number().int().min(0).max(6).default(0),
  locks: z.array(z.enum(DESIGN_LOCKS)).default([]),
  /** The customer's latest change request, which the reviews also check. */
  request: z.string().max(400).optional(),
  /** What the designer saw on its last look at the render. */
  critique: z.array(z.string().max(300)).max(8).optional(),
  /** Why the rules designed it, when the AI did not. */
  fallbackReason: z.string().max(200).optional(),
  ms: z.number().int().min(0).optional(),
});
export type DesignMeta = z.infer<typeof DesignMetaSchema>;

export const DEFAULT_MAP_FONT = "Carlito";
/** A plausible font family name: letters, digits and spaces only. */
const FONT_NAME = /^[A-Za-z0-9][A-Za-z0-9 ]{1,40}$/;

export const MapSpecSchema = z.object({
  version: z.literal(1).default(1),

  // Text
  title: z.string().default("Untitled Map"),
  subtitle: z.string().optional(),
  caption: z.string().optional(),
  source: z.string().optional(),
  dataSource: z.string().max(240).optional(),
  dataDate: z.string().max(100).optional(),
  research: ResearchSourcesSchema.optional(),

  mapType: z.enum(MAP_TYPES).default("choropleth"),
  style: z.enum(MAP_STYLES).default("editorial"),

  geography: z
    .object({
      level: z.enum(GEO_LEVELS).default("world"),
      region: z.string().optional(), // e.g. "Japan", "Western Europe"
      iso: z.string().optional(), // ISO A3 if a single country, e.g. "ZMB"
      focus: z.array(z.string()).optional(), // names to emphasise
      projectionHint: z.string().optional(), // e.g. "equalEarth" | "albers" | "mercator"
    })
    .default({ level: "world" }),

  // How tabular columns map to map roles
  data: z
    .object({
      nameField: z.string().optional(), // region / place name column
      valueField: z.string().optional(), // numeric metric column
      categoryField: z.string().optional(),
      latField: z.string().optional(),
      lonField: z.string().optional(),
      units: z.string().max(100).optional(),
      valueLabel: z.string().optional(), // legend title, e.g. "Patients / year"
      valueFormat: z.string().optional(), // d3-format string, e.g. ",", ".0%", "$,"
      illustrative: z.boolean().optional(), // no data given: the browser draws labelled sample values
    })
    .default({}),

  symbology: z
    .object({
      palette: z.string().default("Blues"), // ColorBrewer scheme name
      paletteKind: z.enum(PALETTE_KINDS).default("sequential"),
      classes: z.number().int().min(2).max(9).default(5),
      classification: z.enum(CLASSIFICATIONS).default("quantile"),
      reverse: z.boolean().default(false),
      minRadius: z.number().default(2),
      maxRadius: z.number().default(26),
    })
    .default({
      palette: "Blues",
      paletteKind: "sequential",
      classes: 5,
      classification: "quantile",
      reverse: false,
      minRadius: 2,
      maxRadius: 26,
    }),

  furniture: FurnitureSchema.default({
    title: true,
    legend: true,
    scalebar: true,
    north_arrow: true,
    caption: false,
    source: true,
    graticule: true,
    labels: true,
  }),

  page: z
    .object({
      size: z.enum(PAGE_SIZES).default("A4"),
      orientation: z.enum(ORIENTATIONS).default("landscape"),
      destination: z.enum(DESTINATIONS).optional(),
      layout: z.enum(MAP_LAYOUTS).default("centered"),
    })
    .prefault({ size: "A4", orientation: "landscape" }),

  /** Explicit corrections to uploaded rows, scoped to the original input and geography. */
  placeCorrections: z.record(z.string(), z.object({
    input: z.string(),
    scope: z.string(),
    boundary: z.string(),
  })).optional(),
  coordinateCorrections: z.record(z.string(), z.object({
    input: z.string(),
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
  })).optional(),

  // User branding, title is above; these sit on the map.
  branding: z
    .object({
      organisation: z.string().optional(),
      logoDataUrl: z.string().optional(), // data: URL of an uploaded logo
      notes: z.string().optional(), // article / caption text the user wrote or we generated
    })
    .default({}),

  /** Map fonts (Google Fonts family names). Carlito is a free, metric twin of Calibri. */
  typography: z
    .object({
      title: z.string().regex(FONT_NAME).catch(DEFAULT_MAP_FONT).default(DEFAULT_MAP_FONT),
      text: z.string().regex(FONT_NAME).catch(DEFAULT_MAP_FONT).default(DEFAULT_MAP_FONT),
      scale: z.enum(["standard", "large"]).default("standard"),
    })
    .prefault({ title: DEFAULT_MAP_FONT, text: DEFAULT_MAP_FONT }),

  notes: z.string().optional(), // human-readable rationale

  /** Art direction beyond the style preset (custom colours, notes, finishes). */
  art: ArtSchema.optional(),
  /** The invented world, for mapType "fictional". */
  fiction: FictionSchema.optional(),
  design: DesignMetaSchema.optional(),

  /** The engine's decision log: every rule applied and every correction the checks made. */
  decisions: z.array(DecisionSchema).optional(),
});

export type MapSpec = z.infer<typeof MapSpecSchema>;
export type MapType = (typeof MAP_TYPES)[number];
export type MapStyle = (typeof MAP_STYLES)[number];
export type GeoLevel = (typeof GEO_LEVELS)[number];
export type PaletteKind = (typeof PALETTE_KINDS)[number];
export type Classification = (typeof CLASSIFICATIONS)[number];

/** Parse loosely, never throws; fills defaults for anything malformed. */
export function parseMapSpec(input: unknown): MapSpec {
  // Salvage field by field: drop only the values that fail validation and let their
  // defaults fill in, so one bad field (say, 11 classes) never resets a whole map.
  const candidate: unknown = input && typeof input === "object" ? structuredClone(input) : {};
  for (let attempt = 0; attempt < 8; attempt++) {
    const result = MapSpecSchema.safeParse(candidate);
    if (result.success) return result.data;
    for (const issue of result.error.issues) dropPath(candidate, issue.path as (string | number)[]);
  }
  return MapSpecSchema.parse({});
}

function dropPath(obj: unknown, path: (string | number)[]) {
  if (!path.length || !obj || typeof obj !== "object") return;
  let cur = obj as Record<string | number, unknown>;
  for (let i = 0; i < path.length - 1; i++) {
    const next = cur[path[i]];
    if (!next || typeof next !== "object") return;
    cur = next as Record<string | number, unknown>;
  }
  const last = path[path.length - 1];
  // A required value that is missing can't be dropped; drop what holds it instead
  // (a coastline with no outline loses that coastline, not the whole map).
  if (!(last in cur)) return dropPath(obj, path.slice(0, -1));
  if (Array.isArray(cur) && typeof last === "number") cur.splice(last, 1);
  else delete cur[last];
}
