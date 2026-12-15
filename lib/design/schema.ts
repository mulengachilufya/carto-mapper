/**
 * What the AI designer hands back. Plain fields only: the API's structured outputs
 * don't enforce ranges or lengths, so "" and -1 mean "not set" and apply.ts clamps
 * every number and list to what the renderer accepts.
 */
import { z } from "zod";
import {
  MAP_TYPES,
  MAP_STYLES,
  GEO_LEVELS,
  CLASSIFICATIONS,
  ORIENTATIONS,
  MAP_LAYOUTS,
  FINISHES,
  FRAMES,
  COMPASSES,
  LABEL_DENSITIES,
  FICTION_PLACE_KINDS,
  FICTION_AREA_KINDS,
  FICTION_ROUTE_KINDS,
} from "@/lib/mapspec/schema";
import { PALETTES_BY_KIND } from "@/lib/cartography/palettes";

/** Google Fonts the designer may set when the customer hasn't picked any. No monospace. */
export const DESIGN_FONTS = [
  "Carlito", "Arimo", "Tinos", "Lato", "Open Sans", "Roboto", "Montserrat", "Source Sans 3", "Poppins", "Oswald",
  "Merriweather", "Playfair Display", "Libre Baskerville", "EB Garamond", "Cormorant Garamond", "Cinzel", "IM Fell English",
  "Libre Franklin", "Barlow", "Barlow Condensed", "DM Serif Display", "Fraunces",
] as const;

const ALL_PALETTES = Object.values(PALETTES_BY_KIND).flat() as [string, ...string[]];

const Point = z.object({ x: z.number(), y: z.number() });

const Note = z.object({
  text: z.string().describe("One or two short sentences. Every number, year, ranking or source in it must come from the data, the brief or the cited research."),
  place: z.string().describe('Name of the place the note points at, exactly as on the map or in the data; "" to position it by x and y.'),
  x: z.number().describe("With no place: horizontal position on the page, 0 (left) to 100 (right); otherwise -1."),
  y: z.number().describe("With no place: vertical position on the page, 0 (top) to 100 (bottom); otherwise -1."),
});

const Art = z.object({
  ramp: z.array(z.string()).describe("Custom colours for the data as #rrggbb, 3 to 7 stops, ordered as the legend reads (light to dark for amounts; dark, light, dark for diverging; distinct hues for categories). [] to use the named palette."),
  accent: z.string().describe('#rrggbb for symbols, the header rule and highlights; "" for the style\'s own.'),
  paper: z.string().describe('#rrggbb page ground: white or a cool, pale grey or a deep night colour; never beige or cream. "" for the style\'s own.'),
  land: z.string().describe('#rrggbb land with no data; "" for the style\'s own.'),
  water: z.string().describe('#rrggbb sea and lakes, always a blue; "" for the style\'s own.'),
  border: z.string().describe('#rrggbb boundary lines; "" for the style\'s own.'),
  ink: z.string().describe('#rrggbb text; must read clearly on the paper. "" for the style\'s own.'),
  emphasis: z.array(z.string()).describe("Names of up to 6 places the story is about, outlined in ink. [] for none."),
  notes: z.array(Note).describe("Up to 4 callouts on the map. Use them for what the data shows, never for outside facts. [] for none."),
  finish: z.enum(FINISHES).describe("clean: crisp digital lines. hand: a slight hand-drawn waver in every line. engraved: ripple lines along the coasts, like an old engraving. grain: a fine paper grain."),
  frame: z.enum(FRAMES).describe("none, rule (a thin neatline), double (two lines), ornate (a graduated border with corner blocks)."),
  compass: z.enum(COMPASSES).describe("arrow (discreet), rose (an eight-point compass rose), none."),
  labelDensity: z.enum(LABEL_DENSITIES).describe("sparse: only the essential names. normal. rich: add seas, regions, lakes and peaks for context."),
  missing: z.enum(["hatch", "plain"]).describe("How places without data look: hatched, or plain land."),
});

const Named = z.string().describe('Its name, or "" for none.');
const Fiction = z.object({
  aspect: z.number().describe("Width over height of the drawing area, 0.6 (tall) to 2 (wide)."),
  scaleLabel: z.string().describe('Text over the scale bar, e.g. "Ten leagues"; "" for no scale bar.'),
  seed: z.number().int().describe("Any whole number; changes the hand-drawn wobble of coastlines."),
  lands: z.array(z.object({
    name: Named,
    outline: z.array(Point).describe("8 to 40 points tracing the coast clockwise, on a 0 to 100 canvas (x right, y down). Points may run a little past the edge for land that leaves the page."),
    roughness: z.number().describe("0 smooth to 1 very jagged coastline."),
  })).describe("Every landmass, largest first. At least one."),
  lakes: z.array(z.object({ name: Named, outline: z.array(Point) })),
  rivers: z.array(z.object({ name: Named, path: z.array(Point).describe("From the source to the mouth, ending at a coast or lake.") })),
  mountains: z.array(z.object({ name: Named, path: z.array(Point).describe("The ridge line of a range, or a single point for one peak."), height: z.number().describe("0 low hills to 1 great peaks.") })),
  forests: z.array(z.object({ name: Named, outline: z.array(Point) })),
  borders: z.array(z.object({ path: z.array(Point) })).describe("Dashed lines dividing realms on land."),
  areas: z.array(z.object({ name: z.string(), at: Point, kind: z.enum(FICTION_AREA_KINDS) })).describe("Names of realms, regions, seas and bays, set in spaced capitals or italics."),
  places: z.array(z.object({ name: z.string(), at: Point, kind: z.enum(FICTION_PLACE_KINDS) })).describe('Settlements and sites. "treasure" draws a red X; give it a name only if the brief names it.'),
  routes: z.array(z.object({ name: Named, path: z.array(Point), kind: z.enum(FICTION_ROUTE_KINDS) })).describe("trail: dashed path on land (a treasure trail). road: a solid road. sea: a dotted sea lane."),
});

export const DesignSchema = z.object({
  story: z.string().describe("The one thing a reader should take from the map, in a sentence."),
  title: z.string().describe("Plain, specific title: what and where. The customer's own title, word for word, if they gave one."),
  subtitle: z.string().describe('Unit, date or scope; "" if none is needed.'),
  caption: z.string().describe('A short reading of the map printed under it; "" for none. Facts only from the data, brief or research.'),
  valueLabel: z.string().describe('Legend title for maps without a value column; "" otherwise.'),
  mapType: z.enum(MAP_TYPES),
  style: z.enum(MAP_STYLES),
  level: z.enum(GEO_LEVELS),
  region: z.string().describe('Country or region name, or "World"; "" for invented maps.'),
  palette: z.enum(ALL_PALETTES).describe("Named palette, used when ramp is empty and as the fallback."),
  reversePalette: z.boolean(),
  classes: z.number().int().describe("2 to 7 colour classes."),
  classification: z.enum(CLASSIFICATIONS),
  orientation: z.enum(ORIENTATIONS),
  layout: z.enum(MAP_LAYOUTS).describe("feature: big left-aligned headline. report: restrained header and rule. centered: atlas plate."),
  titleFont: z.enum(DESIGN_FONTS),
  textFont: z.enum(DESIGN_FONTS),
  furniture: z.object({
    legend: z.boolean(),
    scalebar: z.boolean(),
    north_arrow: z.boolean(),
    graticule: z.boolean(),
    labels: z.boolean(),
    caption: z.boolean(),
  }),
  art: Art,
  fiction: Fiction.nullable().describe("The invented world, only when mapType is fictional; null otherwise."),
  reasons: z.array(z.object({
    topic: z.string().describe('What the decision is about, e.g. "Colour", "Map type", "Layout".'),
    choice: z.string(),
    because: z.string(),
  })).describe("3 to 6 decisions a customer would want explained, in plain words."),
});
export type Design = z.infer<typeof DesignSchema>;

export const ReviewSchema = z.object({
  verdict: z.enum(["ship", "revise"]).describe("ship when the map is ready for the customer; revise when a change would clearly improve it."),
  critique: z.array(z.string()).describe("What you saw: problems first, each a short sentence. Empty when nothing needs saying."),
  design: DesignSchema.nullable().describe("With revise: the complete revised design, every field. With ship: null."),
});
export type Review = z.infer<typeof ReviewSchema>;
