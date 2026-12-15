/**
 * Step 3 of the engine: the guardrails. Every map spec, the rulebook's or the AI
 * designer's, passes through these before anyone sees it. Each check either passes
 * silently or corrects the spec and says why.
 *
 * Two kinds of rule live here. Truth and house style are hard: the map is of the
 * place asked for, the map type fits the data, colours are honest, a data map has a
 * legend, grounds are never beige, water stays blue, no monospace type, no terrain on
 * data maps unless asked. Matters of taste (page orientation, a grid at country
 * scale) only steer the rulebook's own drafts: the AI designer, who sees its render
 * and revises it, is trusted with them.
 */
import type { Decision, MapSpec } from "@/lib/mapspec/schema";
import { DEFAULT_MAP_FONT, parseMapSpec } from "@/lib/mapspec/schema";
import { normalizeName } from "@/lib/cartography/geo";
import { paletteKind } from "@/lib/cartography/palettes";
import { chromaHue, contrast, hexToLab, isBeigeGround, lightness, monotonicLightness } from "@/lib/cartography/color";
import { sketchWorld } from "@/lib/fiction/sketch";
import type { DataProfile } from "@/lib/mapspec/profile";
import type { Brief } from "./brief";
import { aspectOf, countryFeature, isKnownRegion, PORTRAIT_ABOVE } from "./shape";

export interface InspectContext {
  brief: Brief;
  profile: DataProfile | null;
  /** Where the data resolver placed the data (outranks the sentence). */
  resolved?: { level: string; region?: string };
  /** What the rulebook decided, the reference the checks hold the AI to. */
  reference: MapSpec;
  /** Fields the user set explicitly this time (never "corrected"). */
  userSet?: { title?: boolean; orientation?: boolean; furniture?: boolean; style?: boolean; palette?: boolean };
  /** Who proposed the spec: taste rules only steer the rulebook's own drafts. */
  designer?: "ai" | "rules";
  /** Everything the customer asked, including a revision request. */
  asked?: string;
}

const DATA_TYPES = new Set(["choropleth", "proportional_symbol", "graduated_symbol", "dot", "point", "categorical_point", "footprint"]);
/** Monospace and typewriter families never appear on a CartoMapper map. */
const MONOSPACE =
  /\b(?:mono|monospace|monospaced|code|courier|typewriter|console|terminal)\b|^(?:special elite|vt323|press start 2p|inconsolata|anonymous pro|share tech mono|major mono display|nova mono|syne mono|xanh mono|cutive mono|fira code)$/i;
const TERRAIN_WORDS = /\b(?:physical|terrain|relief|topograph\w*|rivers?|mountains?|elevation|hillshade|landforms?|political atlas|school atlas|atlas (?:look|style|plate)|classic (?:look|style))\b/i;

/** Water reads as water only in blue (cyan through violet-blue). */
function isWaterBlue(hex: string): boolean {
  const { c, h } = chromaHue(hex);
  return c >= 3 && h >= 165 && h <= 315;
}

/** Smallest perceptual distance between any two colours (CIE76). */
function minDistance(colors: string[]): number {
  let min = Infinity;
  const labs = colors.map(hexToLab);
  for (let i = 0; i < labs.length; i++)
    for (let j = i + 1; j < labs.length; j++) min = Math.min(min, Math.hypot(labs[i][0] - labs[j][0], labs[i][1] - labs[j][1], labs[i][2] - labs[j][2]));
  return min;
}

const SEQ_FOR_DIV: Record<string, string> = { RdBu: "Blues", RdYlBu: "YlOrRd", BrBG: "YlGn", PiYG: "PuRd", PRGn: "Greens", RdYlGn: "YlGn", Spectral: "YlGnBu", PuOr: "Oranges", RdGy: "Greys" };

export function inspect(input: MapSpec, ctx: InspectContext): { spec: MapSpec; fixes: Decision[] } {
  const s = parseMapSpec(input);
  const ref = ctx.reference;
  const fixes: Decision[] = [];
  const fix = (rule: string, topic: string, choice: string, because: string) => fixes.push({ rule, topic, choice, because, by: "check" });
  const same = (a?: string, b?: string) => normalizeName(a ?? "") === normalizeName(b ?? "");
  const ai = ctx.designer === "ai";
  const asked = ctx.asked ?? ctx.brief.text;

  // W, Invented places. Real data or a named real place keep the map real; an
  // invented brief keeps it invented; an invented map always has a world to draw.
  const realEvidence = Boolean(ctx.resolved || ctx.brief.place || ctx.brief.countries.length || ctx.profile);
  if (s.mapType === "fictional" && realEvidence && ref.mapType !== "fictional") {
    s.mapType = ref.mapType;
    s.fiction = undefined;
    fix("W3", "Map type", ref.mapType, "Your brief and data are about real places, so the map draws real boundaries.");
  } else if (s.mapType !== "fictional" && ref.mapType === "fictional" && !realEvidence) {
    s.mapType = "fictional";
    s.fiction = s.fiction ?? ref.fiction;
    fix("W3", "Map type", "Invented map", "You asked for an invented place, not a real one.");
  }
  if (s.mapType === "fictional") {
    if (!s.fiction?.lands.length) {
      s.fiction = ref.fiction ?? sketchWorld(ctx.brief.text).fiction;
      fix("W4", "World", "Sketched from your brief", "The invented map had no land to draw.");
    }
    return { spec: parseMapSpec(finishArt(s, ctx, fix)), fixes };
  }
  s.fiction = undefined;

  // Q1, The map is of the place that was asked for (the data's place, else the sentence's).
  const wantLevel = ref.geography.level;
  const wantRegion = ref.geography.region;
  const explicit = Boolean(ctx.resolved || ctx.brief.place || ctx.brief.countries.length > 1);
  if (explicit && (!same(s.geography.region, wantRegion) || s.geography.level !== wantLevel)) {
    const was = `${s.geography.level}${s.geography.region ? ` / ${s.geography.region}` : ""}`;
    s.geography = { ...s.geography, level: wantLevel, region: wantRegion };
    fix("Q1", "Geography", `${wantRegion ?? "World"} (${wantLevel})`, `The design framed ${was}, but ${ctx.resolved ? "your data is about" : "you asked for"} ${wantRegion ?? "the world"}${wantLevel === "admin1" ? " at first-level units" : wantLevel === "admin2" ? " at district level" : ""}.`);
  }

  // Q2, The place exists in the boundary data (a typo must not produce an empty page).
  if ((s.geography.level === "country" || s.geography.level === "admin1" || s.geography.level === "admin2") && s.geography.region && !countryFeature(s.geography.region)) {
    const was = s.geography.region;
    s.geography = { level: "world", region: "World" };
    fix("Q2", "Geography", "The world", `"${was}" isn't a country in the boundary data, so the map falls back to the world rather than an empty frame.`);
  } else if (s.geography.level === "continent" && s.geography.region && !isKnownRegion(s.geography.region)) {
    s.geography = { ...s.geography, level: "world", region: "World" };
    fix("Q2", "Geography", "The world", `"${input.geography.region}" isn't a region the atlas can frame.`);
  }

  // Q3, The map type fits the data actually present.
  const d = s.data;
  const hasPts = Boolean(d.latField && d.lonField);
  const needsValue = s.mapType === "choropleth" || s.mapType === "proportional_symbol" || s.mapType === "graduated_symbol";
  if (!d.illustrative && needsValue && !d.valueField && !(ref.data.illustrative)) {
    s.mapType = ref.mapType;
    fix("Q3", "Map type", s.mapType, "The chosen map type needs a number for every place, and the data has none.");
  }
  if ((s.mapType === "point" || s.mapType === "categorical_point" || s.mapType === "dot") && !hasPts && !d.nameField && !d.illustrative) {
    s.mapType = ref.mapType;
    fix("Q3", "Map type", s.mapType, "Site maps need coordinates or place names, and the data has neither.");
  }
  if (s.mapType === "categorical_point" && !d.categoryField) {
    s.mapType = d.valueField ? "proportional_symbol" : "point";
    fix("Q3", "Map type", s.mapType, "No category column to colour sites by.");
  }

  // Q4, No more classes than the data has distinct values; at most seven (the eye can't tell more apart).
  const v = ctx.profile?.value;
  if (s.mapType === "choropleth") {
    const max = Math.min(7, v ? Math.max(2, v.distinct) : 7);
    if (s.symbology.classes > max || s.symbology.classes < 2) {
      const was = s.symbology.classes;
      s.symbology = { ...s.symbology, classes: Math.max(2, Math.min(max, s.symbology.classes)) };
      fix("Q4", "Classes", String(s.symbology.classes), v && v.distinct < was ? `Your data has only ${v.distinct} distinct values, so ${was} classes would leave some empty.` : "Seven classes is the most the eye can reliably tell apart.");
    }
  }

  // Q5, Diverging colours only when the data crosses a meaningful midpoint.
  if (v && paletteKind(s.symbology.palette) === "diverging" && !(v.negatives > 0 && v.positives > 0) && ctx.brief.theme?.id !== "change") {
    const was = s.symbology.palette;
    const seq = SEQ_FOR_DIV[was] ?? "Blues";
    s.symbology = { ...s.symbology, palette: seq, paletteKind: "sequential" };
    fix("Q5", "Colour", seq, `A diverging ramp (${was}) implies values on both sides of a midpoint; yours are all ${v.negatives ? "negative" : "positive"}, so a sequential ramp is honest.`);
  }
  if (s.mapType === "categorical_point" && paletteKind(s.symbology.palette) !== "qualitative") {
    s.symbology = { ...s.symbology, palette: "Set2", paletteKind: "qualitative" };
    fix("Q5", "Colour", "Set2", "Categories need distinct hues, not a light-to-dark ramp that implies an order.");
  }
  s.symbology = { ...s.symbology, paletteKind: paletteKind(s.symbology.palette) };

  // Q6, Furniture follows scale.
  const small = s.geography.level === "world" || s.geography.level === "continent";
  if (!ctx.userSet?.furniture) {
    if (small && s.furniture.scalebar) {
      s.furniture = { ...s.furniture, scalebar: false };
      fix("Q6", "Map elements", "No scale bar", "At world and continent scale the scale varies across the map, so one scale bar would be wrong somewhere.");
    }
    if (!small && s.furniture.graticule && !ai) {
      s.furniture = { ...s.furniture, graticule: false };
      fix("Q6", "Map elements", "No graticule", "At country scale a latitude/longitude grid adds clutter without helping the reader.");
    }
    if (s.mapType === "reference" && s.furniture.legend) s.furniture = { ...s.furniture, legend: false };
    if (s.mapType !== "reference" && !s.furniture.legend) {
      s.furniture = { ...s.furniture, legend: true };
      fix("Q6", "Map elements", "Legend on", "A map that encodes data needs a legend to be read.");
    }
  }

  // Q7, Page follows the place's shape (unless you chose).
  if (!ai && !ctx.userSet?.orientation && !ctx.brief.orientation) {
    const a = aspectOf(s.geography.level, s.geography.region);
    const want = a !== null && a > PORTRAIT_ABOVE ? "portrait" : a !== null ? "landscape" : null;
    if (want && want !== s.page.orientation) {
      s.page = { ...s.page, orientation: want };
      fix("Q7", "Page", `A4 ${want}`, `${s.geography.region ?? "The map"} is ${want === "portrait" ? "taller than wide" : "wider than tall"}; the other orientation would leave much of the page empty.`);
    }
  }

  // Q8, The title names the place of a single-place map.
  const region = s.geography.region;
  if (!ctx.userSet?.title && region && region !== "World" && s.geography.level !== "world") {
    const words = normalizeName(region).split(" ").filter((w) => w.length > 2);
    // A headline may leave the place to its subtitle; one of the two must say where.
    if (!words.some((w) => normalizeName(`${s.title} ${s.subtitle ?? ""}`).includes(w))) {
      const was = s.title;
      s.title = ref.title && normalizeName(ref.title).includes(words[0] ?? "") ? ref.title : `${s.title}, ${region}`;
      fix("Q8", "Title", s.title, `"${was}" didn't say where the map is.`);
    }
  }
  if (!s.title.trim() || /^untitled|^map of data$|^indicator/i.test(s.title.trim())) {
    s.title = ref.title;
    fix("Q8", "Title", s.title, "A generic title tells the reader nothing.");
  } else if (ai && !ctx.userSet?.title && !isPlainTitle(s.title)) {
    const was = s.title;
    s.title = ref.title;
    fix("Q8", "Title", s.title, `"${was}" reads like a question or a pitch; a map's title states what and where.`);
  }

  // Q9, A data map's legend says what the numbers are.
  if (s.mapType !== "reference" && s.mapType !== "footprint" && s.mapType !== "point" && !s.data.valueLabel?.trim() && ref.data.valueLabel) {
    s.data = { ...s.data, valueLabel: ref.data.valueLabel };
    fix("Q9", "Legend", ref.data.valueLabel, "The legend needs to name the measure and its unit.");
  }

  // Q10, Illustrative maps say so on the page.
  if (s.data.illustrative && !/illustrative/i.test(`${s.subtitle ?? ""} ${s.source ?? ""}`)) {
    s.subtitle = [s.subtitle, "Illustrative data. Replace with your own"].filter(Boolean).join(" · ");
    fix("Q10", "Honesty", "Marked illustrative", "Sample values must never be mistaken for real data.");
  }

  // Q12, Data maps never carry terrain or rivers unless someone asked for them.
  if (DATA_TYPES.has(s.mapType) && (s.style === "atlas" || s.style === "classic") &&
      ctx.brief.style !== s.style && !ctx.userSet?.style && !TERRAIN_WORDS.test(asked)) {
    const was = s.style;
    s.style = ref.style === "atlas" || ref.style === "classic" ? "editorial" : ref.style;
    fix("Q12", "Style", s.style, `The ${was} look draws terrain and rivers, which compete with the data; nobody asked for them.`);
  }

  // Q11, colour honesty for a custom ramp: light to dark for amounts, light in the
  // middle for values either side of a midpoint, clearly distinct hues for categories.
  if (s.art?.ramp?.length) {
    const ramp = s.art.ramp;
    const crosses = Boolean(v && v.negatives > 0 && v.positives > 0) || (!v && ctx.brief.theme?.id === "change");
    let problem = "";
    if (s.mapType === "categorical_point") {
      if (minDistance(ramp) < 12) problem = "two of its colours are too alike to tell categories apart";
    } else if (crosses) {
      const ls = ramp.map(lightness);
      const mid = Math.max(...ls.slice(1, -1), -Infinity);
      if (ramp.length < 3 || !(mid > ls[0] + 8 && mid > ls[ls.length - 1] + 8)) problem = "values run either side of a midpoint, so the ramp needs a light middle and two dark ends";
    } else if (!monotonicLightness(ramp)) {
      problem = "its lightness doesn't change steadily, so it can't show more and less";
    }
    if (problem) {
      s.art = { ...s.art, ramp: undefined };
      fix("Q11", "Colour", s.symbology.palette, `The custom colour ramp was dropped: ${problem}.`);
    }
  }

  return { spec: parseMapSpec(finishArt(s, ctx, fix)), fixes };
}

/**
 * House style for every map, real or invented: white or cool grounds (never beige,
 * cream or parchment), blue water, readable ink, no monospace type.
 */
function finishArt(s: MapSpec, ctx: InspectContext, fix: (rule: string, topic: string, choice: string, because: string) => void): MapSpec {
  for (const key of ["title", "text"] as const) {
    if (MONOSPACE.test(s.typography[key])) {
      const was = s.typography[key];
      const fallback = MONOSPACE.test(ctx.reference.typography[key]) ? DEFAULT_MAP_FONT : ctx.reference.typography[key];
      s.typography = { ...s.typography, [key]: fallback };
      fix("Q13", "Type", fallback, `${was} is a monospaced face; CartoMapper maps never use one.`);
    }
  }
  if (!s.art) return s;
  const art = { ...s.art };
  for (const key of ["paper", "land"] as const) {
    if (art[key] && isBeigeGround(art[key]!)) {
      fix("Q11", "Colour", "White ground", `The ${key === "paper" ? "page" : "land"} colour ${art[key]} reads as beige or cream; grounds stay white or cool grey.`);
      delete art[key];
    }
  }
  if (art.water && !isWaterBlue(art.water)) {
    fix("Q11", "Colour", "Blue water", `Water was set to ${art.water}; water on a map stays blue.`);
    delete art.water;
  }
  const paper = art.paper ?? "#ffffff";
  if (art.ink && contrast(art.ink, paper) < 4.5) {
    fix("Q11", "Colour", "Readable text", `The text colour ${art.ink} is too faint on the page to read.`);
    delete art.ink;
  }
  if (art.accent && contrast(art.accent, paper) < 1.6) delete art.accent;
  s.art = art;
  return s;
}

/**
 * A title states what and where: a plain statement or a short headline, never a
 * question, a pitch, "Map of" or "you" and "our".
 */
export function isPlainTitle(t: string): boolean {
  const x = t.trim();
  if (!x || /[?!]/.test(x)) return false;
  if (/^(where|how|why|what|which|who|when|here|this|these|see|explore|discover|meet|map\b|a map|the map|mapping|showing|visuali[sz]ing|tracking|inside|behind)/i.test(x)) return false;
  if (/\b(you|your|our|we|us)\b/i.test(x)) return false;
  if (/\b(are|is)\s*$/i.test(x)) return false;
  return true;
}
