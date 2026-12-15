/**
 * Step 2 of the engine: the rulebook. A written, ordered set of cartographic rules , 
 * the decisions a professional cartographer makes, in the order they make them, each
 * recording what it chose and why. Given the same brief and data it always designs
 * the same map. The AI designer, when available, proposes; these rules and the
 * checks in inspect.ts dispose.
 */
import type { ColumnRoles, ParsedTable } from "@/lib/data/parse";
import { paletteKind as kindOf } from "@/lib/cartography/palettes";
import type { Decision, GeoLevel, MapSpec, MapStyle, MapType } from "@/lib/mapspec/schema";
import { parseMapSpec } from "@/lib/mapspec/schema";
import { profileTable, type DataProfile } from "@/lib/mapspec/profile";
import { referenceTitle, type Brief } from "./brief";
import { sketchWorld } from "@/lib/fiction/sketch";
import { aspectOf, PORTRAIT_ABOVE, regionContaining } from "./shape";

export interface Facts {
  brief: Brief;
  table?: ParsedTable | null;
  roles?: ColumnRoles;
  /** Where the data resolver placed the data, authoritative about what the data names. */
  resolved?: { level: GeoLevel; region?: string };
  /** Title the user typed (always wins). */
  userTitle?: string;
}

export interface Design {
  spec: MapSpec;
  decisions: Decision[];
  /** Rows the brief itself implies (a list of countries), used when no table was given. */
  rows?: Record<string, unknown>[];
}

/** Title case for a heading: units and parentheses untouched, small words lower-case. */
const titleOf = (h: string) => {
  const clean = h.replace(/\s*\([^)]*\)\s*/g, " ").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return clean
    .split(" ")
    .map((w, i) => (i > 0 && /^(of|and|by|in|the|per|for|a|an|to|on|at|with)$/i.test(w) ? w.toLowerCase() : /^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
};
const humanize = (h: string) =>
  h.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\s+/g, " ").trim().replace(/\b\w/g, (c) => c.toUpperCase());
const GENERIC = /^(value|values|count|number|metric|amount|total|data|column \d+)$/i;
const the = (place: string) => (/^(United|Republic|Netherlands|Philippines|Gambia|Bahamas|Central African|Czech|Dominican|Maldives|Comoros|Seychelles)/.test(place) ? `the ${place}` : place);

/** The fonts an invented map starts with: classical capitals over an old-style serif. */
export const FICTION_TYPE = { title: "Cinzel", text: "EB Garamond" };

/**
 * W. An invented place: no boundaries, data or projection, a world of its own. The
 * rules sketch one from the brief (seeded, so the same words draw the same island);
 * the AI designer, when available, sketches one to the brief's own story.
 */
function designFiction(f: Facts): Design {
  const { brief } = f;
  const decisions: Decision[] = [
    { rule: "W1", topic: "Map type", choice: "Invented map", because: "You asked for an invented place, so the map draws a world of its own rather than real boundaries.", by: "brief" },
    { rule: "W2", topic: "Style", choice: "Engraved coasts, ornate border, compass rose", because: "The conventions of a hand-drawn chart: water lines along every coast, a graduated border and a rose to orient by.", by: "rules" },
  ];
  const { fiction, title } = sketchWorld(brief.text);
  const spec = parseMapSpec({
    version: 1,
    title: f.userTitle ?? title,
    mapType: "fictional",
    style: brief.style ?? "editorial",
    geography: { level: "world" },
    data: {},
    furniture: { title: true, legend: false, scalebar: false, north_arrow: true, graticule: false, caption: false, source: true, labels: true },
    page: { size: "A4", orientation: brief.orientation ?? "landscape", layout: "centered" },
    typography: FICTION_TYPE,
    fiction: { ...fiction, aspect: brief.orientation === "portrait" ? 0.72 : fiction.aspect },
    art: { finish: "engraved", frame: "ornate", compass: "rose" },
    source: "An invented map",
    decisions,
  });
  return { spec, decisions };
}

export function design(f: Facts): Design {
  const { brief } = f;
  if (brief.fictional && !f.table?.rows.length) return designFiction(f);
  const decisions: Decision[] = [];
  const log = (rule: string, topic: string, choice: string, because: string, by: Decision["by"]) =>
    decisions.push({ rule, topic, choice, because, by });

  const roles = f.roles ?? {};
  const hasTable = Boolean(f.table?.rows.length);
  const hasCoords = Boolean(roles.latField && roles.lonField);
  const hasValue = Boolean(roles.valueField);
  const hasName = Boolean(roles.nameField);
  const hasCategory = Boolean(roles.categoryField);
  const profile: DataProfile | null = hasTable && f.table ? profileTable(f.table, roles) : null;
  let rows: Record<string, unknown>[] | undefined;

  // ── G. Geography: what the data names beats what the sentence names beats the whole world ──
  let level: GeoLevel = "world";
  let region: string | undefined = "World";
  if (f.resolved) {
    level = f.resolved.level;
    region = f.resolved.region ?? (level === "world" ? "World" : undefined);
    log("G1", "Geography", describeGeo(level, region), "Read from your data: the place names in it are matched to these boundaries.", "data");
  } else if (brief.place?.kind === "country") {
    const u = brief.units?.level;
    level = u === "admin1" ? "admin1" : u === "admin2" ? "admin2" : "country";
    region = brief.place.name;
    log(
      "G2",
      "Geography",
      describeGeo(level, region),
      brief.units && (u === "admin1" || u === "admin2")
        ? `You asked for the ${brief.units.plural.toLowerCase()} of ${region}.`
        : `You named ${region}.`,
      "brief",
    );
  } else if (brief.place?.kind === "region") {
    level = "continent";
    region = brief.place.name;
    log("G2", "Geography", region, `You named ${region}; it is framed on its own, neighbours kept for context.`, "brief");
  } else if (brief.countries.length > 1) {
    const around = regionContaining(brief.countries);
    level = around ? "continent" : "world";
    region = around ?? "World";
    log("G3", "Geography", around ?? "The world", `You named ${list(brief.countries)}; the map frames ${around ? `them within ${around}` : "the world, since they span more than one region"}.`, "brief");
  } else {
    log("G4", "Geography", "The world", "No place was named, so the map shows the whole world.", "rules");
  }

  // ── T. Map type: the shape of the data, then the intent of the sentence ──
  let mapType: MapType;
  const illustrative = f.table?.illustrative === true;
  if (hasTable && hasCoords) {
    mapType = hasCategory ? "categorical_point" : hasValue ? "proportional_symbol" : "point";
    log("T1", "Map type", label(mapType), hasCategory ? "Your sites carry a category, so each is coloured by it." : hasValue ? "Your sites carry a quantity; circle area is drawn proportional to it, so a site with twice the value looks twice as big." : "Your data are locations, so each is marked and named.", "data");
  } else if (hasTable && hasName && hasValue) {
    const counts = profile?.value && !profile.value.looksLikeShare && brief.theme?.count;
    if (counts) {
      mapType = "proportional_symbol";
      log("T2", "Map type", label(mapType), "Your values are totals. Symbol area encodes raw totals without implying that larger regions have higher rates.", "rules");
    } else {
      mapType = "choropleth";
      log("T2", "Map type", label(mapType), "Each area is shaded by its supplied value.", "data");
    }
  } else if (hasTable && hasName) {
    mapType = "footprint";
    log("T3", "Map type", label(mapType), "Your data list places without values, so those places are highlighted.", "data");
  } else if (brief.intent === "footprint" && brief.countries.length) {
    mapType = "footprint";
    rows = brief.countries.map((c) => ({ Country: c }));
    log("T3", "Map type", label(mapType), `The countries you named are highlighted: ${list(brief.countries)}.`, "brief");
  } else {
    mapType = "reference";
    if (level === "country" && brief.place?.kind === "country") level = "admin1";
    log("T6", "Map type", label(mapType), "No data to show, so this is a reference map: every unit tinted apart from its neighbours and named, the way an atlas plate is.", "rules");
  }

  // ── S. Style: what you asked for, then what the subject and map suit ──
  let style: MapStyle;
  const LOOK: Record<MapStyle, string> = {
    editorial: "an editorial, newsroom-graphic look",
    night: "a dark, glowing look",
    dots: "a dot-matrix look",
    atlas: "a physical atlas look",
    classic: "a political atlas look",
    minimal: "a minimal paper-and-ink look",
  };
  if (brief.style) {
    style = brief.style;
    log("S1", "Style", cap(style), `You asked for ${LOOK[style]}.`, "brief");
  } else if (mapType === "reference") {
    style = "editorial";
    log("S2", "Style", "Editorial", "A clean plate: every unit softly tinted and named, no terrain or rivers competing with the names.", "rules");
  } else {
    style = "editorial";
    log("S3", "Style", "Editorial", "Flat land and crisp borders keep the data the only thing on the page: no terrain, no rivers.", "rules");
  }

  // ── C. Classification: from the numbers themselves ──
  let classification: MapSpec["symbology"]["classification"] = "quantile";
  let classes = 5;
  const v = profile?.value;
  if (mapType === "choropleth" && v) {
    classes = Math.max(2, Math.min(5, v.distinct, v.count >= 12 ? 5 : Math.max(3, Math.floor(v.count / 2))));
    if (Math.abs(v.skewness) > 1 || v.outliers > 0) {
      classification = "jenks";
      log("C1", "Classes", `${classes} natural breaks`, `Your values are skewed (skewness ${v.skewness}${v.outliers ? `, ${v.outliers} outlier${v.outliers > 1 ? "s" : ""}` : ""}); natural breaks keep the few high values from flattening everything else.`, "data");
    } else if (v.looksLikeShare) {
      classification = "equal_interval";
      log("C2", "Classes", `${classes} equal intervals`, "Your values are shares; equal steps read directly as percentage bands.", "data");
    } else {
      log("C3", "Classes", `${classes} quantiles`, `Your ${v.count} values are evenly spread; quantiles give each colour a similar number of places.`, "data");
    }

  }

  // ── K. Colour: your words, then the subject's convention, then the data's sign ──
  let palette = brief.theme?.palette ?? "Blues";
  let why = brief.theme ? `${brief.theme.label} is conventionally mapped in this ramp.` : "A calm sequential blue: light for low, dark for high.";
  let by: Decision["by"] = brief.theme ? "rules" : "rules";
  const crossesZero = Boolean(v && v.negatives > 0 && v.positives > 0);
  if (mapType === "footprint") {
    palette = "Oranges";
    why = "A warm tint: highlighted land reads at once against blue water and pale neighbours.";
  } else if (mapType === "categorical_point") {
    palette = "Set2";
    why = "Categories need distinct hues of equal weight, not a light-to-dark ramp.";
  } else if (crossesZero || (brief.theme?.id === "change" && !v)) {
    palette = brief.theme?.diverging ?? "RdBu";
    why = crossesZero ? "Your values run both below and above zero; a diverging ramp shows direction as well as size." : "A change is shown on a diverging ramp: one hue for decrease, one for increase.";
    by = crossesZero ? "data" : "rules";
  }
  if (brief.palette && mapType !== "categorical_point" && !crossesZero) {
    palette = brief.palette;
    why = "The colour you asked for, as a light-to-dark ramp.";
    by = "brief";
  }
  // ColorBrewer's red-blue ramps run red→blue; temperature reads warm-is-red, so flip them.
  const reverse = brief.theme?.id === "temperature" && (palette === "RdYlBu" || palette === "RdBu");
  if (mapType === "choropleth" || mapType === "footprint" || mapType === "proportional_symbol" || mapType === "categorical_point")
    log("K1", "Colour", palette, why, by);

  // ── P. Page: tall places on portrait pages, wide ones on landscape ──
  let orientation: MapSpec["page"]["orientation"] = "landscape";
  if (brief.orientation) {
    orientation = brief.orientation;
    log("P1", "Page", `A4 ${orientation}`, `You asked for ${orientation}.`, "brief");
  } else {
    const a = aspectOf(level, region);
    orientation = a !== null && a > PORTRAIT_ABOVE ? "portrait" : "landscape";
    log("P2", "Page", `A4 ${orientation}`, a === null ? "Landscape suits a spread of places." : `${region === "World" ? "The world" : region} is ${a > PORTRAIT_ABOVE ? "about as tall as it is wide or taller" : "wider than it is tall"}, so the ${orientation} page lets the map fill it.`, "rules");
  }

  // ── F. Furniture: the conventions of scale ──
  const small = level === "world" || level === "continent";
  const featureBrief = /\b(story|editorial feature|magazine|poster|social|slide|presentation|deck)\b/i.test(brief.text);
  const reportBrief = /\b(report|audit|paper|appendix|technical|publication)\b/i.test(brief.text);
  const layout = featureBrief ? "feature" : reportBrief ? "report" : "centered";
  const furniture: MapSpec["furniture"] = {
    title: true,
    legend: mapType !== "reference",
    scalebar: !small,
    north_arrow: level !== "world",
    graticule: small,
    caption: false,
    source: true,
    labels: true,
  };
  log("F1", "Map elements", small ? "Graticule, no scale bar" : "Scale bar and north arrow", small ? "At world and continent scale the scale changes across the map, so a single scale bar would lie; the graticule shows the geometry instead." : "At country scale distance is meaningful, so a scale bar is shown; the grid would only clutter.", "rules");

  // ── N. Words: an atlas title, a subtitle that carries the units and date ──
  // The place for the title: the resolved region, or a city/area named in the brief ("in Seoul").
  const place = region && region !== "World" ? region : placePhrase(brief.text);
  const unitSingular = brief.units && brief.units.level !== "points" ? brief.units.singular : level === "admin2" ? "District" : level === "admin1" ? "Province" : "Country";
  const locator = mapType === "point" || mapType === "categorical_point";
  const metric = roles.valueField && !GENERIC.test(roles.valueField) ? titleOf(roles.valueField)
    : locator ? undefined : brief.theme?.label;
  // "Cases per 1,000" says nothing on its own; the brief says which disease.
  const disease = brief.text.match(/\b(malaria|cholera|measles|dengue|mpox|ebola|tuberculosis|tb|hiv|covid(?:-19)?|typhoid|polio)\b/i)?.[1];
  const metricT = metric && disease && !new RegExp(disease, "i").test(metric) ? `${disease.length <= 3 ? disease.toUpperCase() : cap(disease.toLowerCase())} ${metric}` : metric;
  const subject = subjectOf(brief);
  let title: string;
  if (f.userTitle) title = f.userTitle;
  else if (mapType === "reference") title = referenceTitle(brief) ?? (place ? place : "The World: Political");
  else if (mapType === "footprint") title = place && level !== "world" ? `Where We Work in ${the(place)}` : "Where We Work";
  else if (mapType === "choropleth") title = `${metricT ?? "Indicator"} by ${unitSingular}${place ? `, ${place}` : ""}`;
  else if (mapType === "categorical_point")
    title = `${subject ?? "Sites"}${place ? ` in ${the(place)}` : ""}${roles.categoryField ? ` by ${titleOf(roles.categoryField)}` : ""}`;
  else if (mapType === "point") title = `${subject ?? metricT ?? "Sites"}${place ? ` in ${the(place)}` : ""}`;
  else if (subject && metric) title = `${subject} by ${metric}${place ? `, ${place}` : ""}`;
  else title = `${metricT ?? subject ?? "Sites"}${place ? ` in ${the(place)}` : ""}`;
  // A plain year belongs in the title ("Public Universities in Chile, 2026"); "Since 1990" stays a subtitle.
  const yearInTitle = !f.userTitle && brief.year && /^\d{4}$/.test(brief.year);
  if (yearInTitle) title = `${title}, ${brief.year}`;
  const subtitleParts = [
    rows && mapType === "footprint" ? list(brief.countries) : null,
    brief.theme?.unit && !locator && mapType !== "reference" && !roles.valueField ? brief.theme.unit : null,
    yearInTitle ? null : brief.year,
    illustrative ? "Illustrative data. Replace with your own" : null,
  ].filter(Boolean);
  log("N1", "Title", title, f.userTitle ? "Your title." : "What, by what unit and where: the way an atlas titles a plate.", f.userTitle ? "brief" : "rules");

  const metricLabel = roles.valueField && v?.looksLikeShare === "percent"
    ? `${metric ?? titleOf(roles.valueField)} (%)`
    : metric;
  const valueLabel =
    mapType === "categorical_point"
      ? roles.categoryField ? humanize(roles.categoryField) : "Type"
      : metricLabel
        ? `${metricLabel}${brief.theme?.unit && !roles.valueField ? ` (${brief.theme.unit})` : ""}`
        : undefined;

  const spec = parseMapSpec({
    version: 1,
    title,
    subtitle: subtitleParts.join(" · ") || undefined,
    source: [
      illustrative ? "Illustrative data" : hasTable ? "Data: your data" : null,
      "Boundaries: Natural Earth",
      f.table?.locationSource === "natural-earth-places" ? "Town locations: Natural Earth" : null,
    ].filter(Boolean).join(" · "),
    mapType,
    style,
    geography: { level, region },
    data: {
      nameField: roles.nameField ?? (rows ? "Country" : undefined),
      valueField: roles.valueField,
      categoryField: roles.categoryField,
      latField: roles.latField,
      lonField: roles.lonField,
      valueLabel,
      valueFormat: v?.looksLikeShare === "fraction" ? ".1%" : ",~g",
      illustrative: illustrative || undefined,
    },
    symbology: { palette, paletteKind: kindOf(palette), classes, classification, reverse, minRadius: 2, maxRadius: 26 },
    furniture,
    page: { size: "A4", orientation, layout },
    decisions,
  });
  return { spec, decisions, rows };
}

/** What the sites are, in the brief's own words ("Refugee Settlements", "Coffee Cooperatives"). */
function subjectOf(b: Brief): string | null {
  const nouns =
    "health facilities|facilities|clinics|hospitals|health posts|schools|universities|offices|branches|stores|shops|outlets|depots|warehouses|boreholes|wells|water points|mines|mining operations|operations|projects|stations|camps|settlements|cooperatives|farm sites|farm assets|farms?|campgrounds?|campsites?|trailheads?|ranches?|barns?|gates?|plants|sites|locations|hubs|agents|churches|congregations|hotels|lodges|parks|venues|clubs|towers|universit\\w*|colleges|campuses|airports|ports|restaurants|cafes|coffee shops|bars|gyms|studios|banks|atms|pharmacies|factories|museums|stadiums|mosques|temples|markets|malls|showrooms|dealerships|embassies|chargers|charging points|resorts";
  const m = b.text.match(new RegExp(`\\b((?:[a-z][a-z-]+\\s){0,2}?)(${nouns})\\b`, "i"));
  if (!m) return null;
  // Keep a describing word or two ("refugee settlements", "coffee cooperatives"), never filler.
  const lead = m[1].trim().split(/\s+/).filter((w) => w && !/^(our|the|all|my|new|proposed|of|in|by|and|a|an|show|map|plot|mark|display|highlight)$/i.test(w));
  // Spell the noun properly even when the brief didn't ("universites" → "Universities").
  const noun = /^universit/i.test(m[2]) ? "universities" : m[2];
  return titleOf([...lead, noun].join(" "));
}

function describeGeo(level: GeoLevel, region?: string): string {
  const r = region ?? "";
  switch (level) {
    case "world": return "The world";
    case "continent": return r;
    case "country": return r;
    case "admin1": return `${r}: first-level units (provinces/states)`;
    case "admin2": return `${r}: districts`;
    default: return r;
  }
}

const LABELS: Record<MapType, string> = {
  choropleth: "Shaded areas (choropleth)",
  footprint: "Highlighted places",
  proportional_symbol: "Proportional circles",
  graduated_symbol: "Graduated circles",
  dot: "Dot density",
  point: "Located sites",
  categorical_point: "Sites by category",
  reference: "Reference map (atlas plate)",
  fictional: "Invented map",
};
const label = (t: MapType) => LABELS[t];
const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** "coffee shops in seoul" → "Seoul": a place the gazetteer doesn't hold, read from the brief's own words. */
function placePhrase(text: string): string | undefined {
  const m = text.match(/\b(?:in|across|around|throughout)\s+((?:the\s+)?[a-zà-ÿ][\w'.-]*(?:\s+[a-zà-ÿ][\w'.-]*){0,2}?)(?=\s*(?:[,.;!?]|$|\s+(?:by|as of|for|from|with|sized|during|over|since|in\s+\d{4}|\d{4})))/i);
  if (!m) return undefined;
  const words = m[1].replace(/^the\s+/i, "").split(/\s+/);
  if (words.some((w) => /^\d/.test(w))) return undefined;
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}
