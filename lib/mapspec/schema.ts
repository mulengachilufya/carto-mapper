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
  "reference", // an atlas plate: the units themselves, tinted and named (e.g. "Provinces of Zambia")
] as const;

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
      region: z.string().optional(), // e.g. "Zambia", "East Africa"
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
  if (Array.isArray(cur) && typeof last === "number") cur.splice(last, 1);
  else delete cur[last];
}
