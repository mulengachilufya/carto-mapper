import { geoPath, geoGraticule10, geoContains, geoCentroid, type GeoPermissibleObjects, type GeoProjection } from "d3-geo";
import { scaleSqrt } from "d3-scale";
import type { Feature, FeatureCollection } from "geojson";
import { DEFAULT_MAP_FONT, type Art, type MapSpec, type MapStyle } from "@/lib/mapspec/schema";
import { chooseProjection } from "@/lib/cartography/projection";
import { classify, classIndex } from "@/lib/cartography/classify";
import { getPaletteColors } from "@/lib/cartography/palettes";
import { computeScaleBar, type ScaleBar } from "@/lib/cartography/scalebar";
import { formatNumber } from "@/lib/cartography/format";
import {
  centroidOf,
  findCountry,
  continentBBoxPolygon,
  pointsBBoxPolygon,
  localPointFrame,
  normalizeName,
  mainParts,
  type CountryFeature,
} from "@/lib/cartography/geo";
import { auditCoordinates, auditPlaces, chooseJoin, isMeasured, SYMBOL_TYPES, usesNamedAreas, type Subdivisions } from "@/lib/cartography/join";
import { type AtlasLayers } from "@/lib/cartography/atlas";
import { placeAtlasLabels, type MapLabel } from "@/lib/cartography/labels";
import { TERRAIN_ATTRIBUTION, type ReliefImages, type ReliefMode } from "@/lib/cartography/relief";
import type { Row } from "@/lib/data/parse";
import { handWarp, placeKey, warpPath } from "@/lib/cartography/art";
import { placeCallouts, type Callout } from "@/lib/cartography/callouts";
import { isDark, mixLab, rampFrom } from "@/lib/cartography/color";
import { CalloutMarks, CompassRose, FrameMarks, GrainPattern, WaterLines, type FrameKind } from "./ArtLayers";

// Restrained, paper-and-ink palette, the quiet base a cartographer builds on.
const THEME = {
  paper: "#ffffff",
  water: "#dbe6ec", // sea on regional maps
  sphere: "#e5edf1", // sea on world maps
  land: "#e4e8e6", // context land (neighbours)
  focusLand: "#ffffff", // the country the map is about
  noData: "#d9dedb",
  graticule: "#aab8c0",
  unitStroke: "#ffffff",
  contextStroke: "#c9d0cc",
  focusStroke: "#6f7a75",
  ink: "#161b19",
  muted: "#5c6661",
  neat: "#2f3633",
  panel: "#ffffff",
  panelBorder: "#d5dcd8",
  symbolStroke: "#ffffff",
};

/** Base-map colours per style. Data colours always come from the spec's palette. */
const STYLE: Record<
  MapStyle,
  {
    paper: string;
    water: string;
    sphere: string;
    land: string;
    focusLand: string;
    border: string;
    focusStroke: string;
    noData: string;
    graticule: string;
    river?: string;
    lake?: string;
    pastels?: string[];
    /** Neighbours over relief get a pale wash so the focus country reads first. */
    reliefWash?: string;
    /** Ink for title, legend, labels and furniture (dark styles flip these). */
    ink?: string;
    muted?: string;
    panel?: string;
    panelBorder?: string;
    /** Neatline colour; "none" for full-bleed styles. */
    neat?: string;
    unitStroke?: string;
    symbolStroke?: string;
    /** Atlas reference labels (seas, peaks, towns). Off for the graphic styles. */
    refLabels?: boolean;
    /** Data glows (night). */
    glow?: boolean;
    /** Land and data drawn as a dot matrix. */
    dots?: boolean;
  }
> = {
  editorial: {
    paper: "#ffffff",
    water: "#e8f0f4",
    sphere: "#e8f0f4",
    land: "#e3e7e5",
    focusLand: "#ebefed",
    border: "#ffffff",
    focusStroke: "#8d877b",
    noData: "#d8dedb",
    graticule: "#d9e3e8",
    neat: "none",
    refLabels: false,
  },
  night: {
    paper: "#0b1412",
    water: "#0c1a24",
    sphere: "#0c1a24",
    land: "#17221f",
    focusLand: "#1d2b27",
    border: "#0b1412",
    focusStroke: "#3f5d54",
    noData: "#26312d",
    graticule: "#18293a",
    ink: "#f1efe8",
    muted: "#9fb0aa",
    panel: "#101c19",
    panelBorder: "#2a3a35",
    neat: "none",
    unitStroke: "#0b1412",
    symbolStroke: "#0b1412",
    refLabels: false,
    glow: true,
  },
  dots: {
    paper: "#ffffff",
    water: "#eaf0f1",
    sphere: "#eaf0f1",
    land: "#c6cfcb",
    focusLand: "#b2bdb8",
    border: "none",
    focusStroke: "none",
    noData: "#dce2df",
    graticule: "#dfe6e7",
    neat: "none",
    unitStroke: "none",
    refLabels: false,
    dots: true,
  },
  minimal: {
    paper: THEME.paper,
    water: THEME.water,
    sphere: THEME.sphere,
    land: THEME.land,
    focusLand: THEME.focusLand,
    border: THEME.contextStroke,
    focusStroke: THEME.focusStroke,
    noData: THEME.noData,
    graticule: THEME.graticule,
  },
  atlas: {
    paper: "#ffffff",
    water: "#b9dbee",
    sphere: "#b9dbee",
    land: "#e3e9e1",
    focusLand: "#eef3e6",
    border: "#7d8a84",
    focusStroke: "#3f4c47",
    noData: "#e3e8e5",
    graticule: "#5f86a3",
    river: "#3576b8",
    lake: "#a8d2ec",
    reliefWash: "rgba(255,255,255,0.5)",
  },
  classic: {
    paper: "#ffffff",
    water: "#cde6f4",
    sphere: "#cde6f4",
    land: "#eef0ec",
    focusLand: "#f3e3b0",
    border: "#84918b",
    focusStroke: "#45524d",
    noData: "#e3e8e5",
    graticule: "#7fa8c6",
    river: "#4a8ccc",
    lake: "#cde6f4",
    // Political-atlas pastels: sand, sage, rose, lavender, butter.
    pastels: ["#f3d9a4", "#cfe2b0", "#f2c7c0", "#d8cfe8", "#f5eaa6"],
  },
};

type StyleTheme = (typeof STYLE)[MapStyle];

/**
 * The style preset with the designer's own colours laid over it. Without `art` the
 * preset comes back untouched, so existing maps draw exactly as before.
 */
function withArt(base: StyleTheme, art: Art | undefined): StyleTheme {
  if (!art) return base;
  const T: StyleTheme = { ...base };
  const paper = art.paper ?? base.paper;
  const darkPaper = isDark(paper);
  const sameGround = darkPaper === isDark(base.paper);
  const ink = art.ink ?? (sameGround ? base.ink ?? THEME.ink : darkPaper ? "#eef1ee" : THEME.ink);
  T.paper = paper;
  if (!sameGround) {
    // Light preset on a dark page (or the reverse): rebuild the base from paper and ink.
    T.land = mixLab(paper, ink, 0.1);
    T.focusLand = mixLab(paper, ink, 0.15);
    T.water = mixLab(paper, "#2a6f97", darkPaper ? 0.3 : 0.16);
    T.sphere = T.water;
    T.noData = mixLab(paper, ink, 0.2);
    T.graticule = mixLab(paper, ink, 0.14);
    T.border = paper;
    T.unitStroke = paper;
    T.focusStroke = mixLab(paper, ink, 0.4);
    T.pastels = undefined;
    T.glow = darkPaper ? base.glow : false;
  }
  T.ink = ink;
  T.muted = mixLab(ink, paper, 0.4);
  T.panel = paper;
  T.panelBorder = mixLab(paper, ink, 0.18);
  T.symbolStroke = paper;
  if (art.land) {
    T.land = art.land;
    T.focusLand = mixLab(art.land, paper, 0.4);
    T.noData = mixLab(art.land, ink, 0.12);
    T.pastels = undefined;
  }
  if (art.water) {
    T.water = art.water;
    T.sphere = art.water;
    if (T.lake) T.lake = art.water;
  }
  if (art.border) {
    T.border = art.border;
    T.unitStroke = art.border;
    T.focusStroke = mixLab(art.border, ink, 0.55);
  }
  return T;
}

export interface Props {
  spec: MapSpec;
  data?: Row[];
  geo: FeatureCollection;
  /** Provinces/districts of the focus country (see useSubdivisions). */
  subdivisions?: Subdivisions;
  /** Atlas reference layers; loaded automatically when omitted (pass null to skip). */
  atlas?: AtlasLayers | null;
  /** Relief pixels per SVG unit; defaults to 1.6 on screen, 2.4 for PDF. */
  reliefResolution?: number;
  width: number;
  height: number;
  className?: string;
}

type Rect = { x: number; y: number; w: number; h: number };
type Corner = "tl" | "tr" | "bl" | "br";
type Extent = [[number, number], [number, number]];
type SymbolMark = "filled" | "negative" | "zero";
type Sym = { cx: number; cy: number; r: number; fill: string; name: string | undefined; tooltip?: string; mark: SymbolMark; emph?: boolean };

type LegendModel = { title: string[]; w: number; h: number } & (
  | { kind: "classes"; rowColumns?: number; columnWidth?: number; rows: { color: string; label: string; muted?: boolean }[] }
  | { kind: "sizes"; color: string; maxR: number; sizes: { r: number; label: string }[]; signs: { mark: SymbolMark; label: string }[] }
  | { kind: "symbols"; rowH: number; rows: { color: string; r: number; label: string }[] }
);

/** Rough text width, good enough to size boxes without a DOM (works server-side and in PDF). */
const textW = (s: string, size: number, bold = false) => s.length * size * (bold ? 0.58 : 0.54);

const isTop = (c: Corner) => c[0] === "t";
const isLeft = (c: Corner) => c[1] === "l";

function cornerRect(frame: Rect, c: Corner, w: number, h: number, pad: number): Rect {
  return {
    x: isLeft(c) ? frame.x + pad : frame.x + frame.w - pad - w,
    y: isTop(c) ? frame.y + pad : frame.y + frame.h - pad - h,
    w,
    h,
  };
}

const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function wrapText(text: string, maxChars: number, maxLines = 2): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [""];
  for (const w of words) {
    const i = lines.length - 1;
    if (!lines[i]) lines[i] = w;
    else if ((lines[i] + " " + w).length <= maxChars) lines[i] += " " + w;
    else if (lines.length < maxLines) lines.push(w);
    else {
      lines[i] += "…";
      break;
    }
  }
  return lines.filter(Boolean);
}

/** Largest 1·2·5 × 10ⁿ value not above x, for legend reference sizes. */
function niceFloor(x: number): number {
  if (!(x > 0)) return 0;
  const pow = Math.pow(10, Math.floor(Math.log10(x)));
  const f = x / pow;
  return (f >= 5 ? 5 : f >= 2 ? 2 : 1) * pow;
}

function humanize(s: string): string {
  return s
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

export function buildMap(
  spec: MapSpec,
  data: Row[],
  geo: FeatureCollection,
  W: number,
  H: number,
  subdivisions: Subdivisions | undefined,
  atlas: AtlasLayers | null,
) {
  // Everything is sized relative to the page so thumbnails, previews and PDFs share one layout.
  const k = Math.max(0.4, Math.min(2, Math.min(W, H) / 600));
  const f = spec.furniture;
  const b = spec.branding;
  const style = spec.style;
  const A = spec.art;
  const T = withArt(STYLE[style], A);
  const level = spec.geography.level;
  const region = spec.geography.region ?? "";
  const isWorld = level === "world";
  const isSymbolMap = SYMBOL_TYPES.has(spec.mapType);
  const isFootprint = spec.mapType === "footprint";
  const isReference = spec.mapType === "reference";
  const destination = spec.page.destination;
  const social = destination === "social";
  const briefing = destination === "briefing";
  const headerLayout = destination === "report" ? "report" : destination ? "feature" : spec.page.layout;
  const margin = (social ? 35 : destination ? 29 : headerLayout === "report" ? 27 : 21) * k;
  const large = spec.typography?.scale === "large";
  const textScale = (large ? 1.2 : 1) * (social ? 1.45 : briefing ? 1.28 : destination ? 1.08 : 1);
  const pointLabelSize = (destination ? 12 : 11) * k * textScale;
  const legendTextScale = k * textScale;

  // Data join
  const focusFeature: CountryFeature | undefined =
    (level === "country" || level === "admin1" || level === "admin2" || level === "city") && region
      ? findCountry(geo, region)
      : undefined;

  // Antarctica carries no data and dominates a world page.
  const drawn = (geo.features as CountryFeature[]).filter(
    (ft) => !isWorld || normalizeName(ft.properties.name) !== "antarctica",
  );

  // Region maps join place names to whichever boundaries they name: countries, or the
  // focus country's provinces/districts (a province table must not render as "No data").
  const isChoropleth = spec.mapType === "choropleth" && Boolean(spec.data.valueField && spec.data.nameField);
  const isRegionMap = (isChoropleth || isFootprint) && Boolean(spec.data.nameField);
  const subs = focusFeature ? subdivisions : undefined;
  const join = usesNamedAreas(spec)
    ? chooseJoin(data.map((row) => String(row[spec.data.nameField!] ?? "")), geo, subs, level)
    : null;
  const audit = join ? auditPlaces(data, join, spec) : null;
  const rawPoints = isSymbolMap ? extractPoints(spec, data, audit) : [];
  // A reference plate draws the units themselves: the provinces (or districts) of its country.
  const referenceUnits: CountryFeature[] =
    isReference && subs ? (((level === "admin2" ? subs.adm2 : subs.adm1)?.features ?? []) as CountryFeature[]) : [];
  const regionUnits: CountryFeature[] = isRegionMap && join && join.level !== "country" ? join.features : referenceUnits;
  const joinable: CountryFeature[] = join?.level === "country" ? drawn : regionUnits;
  const keyOf = (ft: CountryFeature) => join?.keyOf(ft) ?? "";

  const footprintMatched = new Set<string>();
  const footprintFeatures: CountryFeature[] = [];
  const valueByKey = isChoropleth && audit ? audit.values : new Map<string, number>();
  if (isFootprint && audit) {
    for (const { feature, key } of audit.entries) {
      if (!feature || !key || footprintMatched.has(key)) continue;
      footprintMatched.add(key);
      footprintFeatures.push(feature);
    }
  }
  const usesSubdivisions = Boolean(regionUnits.length || subs?.adm1);

  // ── What the projection is fitted to ──
  let fitObject: GeoPermissibleObjects;
  if (isWorld) fitObject = { type: "Sphere" };
  else if (level === "continent" && continentBBoxPolygon(region)) fitObject = continentBBoxPolygon(region)!;
  else if (focusFeature) {
    // Frame the mainland, but never crop away the user's own points.
    const pts = pointsBBoxPolygon(rawPoints, 0.02);
    fitObject = {
      type: "FeatureCollection",
      features: pts ? [mainParts(focusFeature), pts] : [mainParts(focusFeature)],
    } as unknown as GeoPermissibleObjects;
  }
  else if (isFootprint && footprintFeatures.length)
    fitObject = { type: "FeatureCollection", features: footprintFeatures } as unknown as GeoPermissibleObjects;
  else if (rawPoints.length) fitObject = (level === "city" ? localPointFrame(rawPoints) : null) ?? pointsBBoxPolygon(rawPoints) ?? { type: "Sphere" };
  else if (isChoropleth && valueByKey.size)
    fitObject = {
      type: "FeatureCollection",
      features: joinable.filter((ft) => valueByKey.has(keyOf(ft))),
    } as unknown as GeoPermissibleObjects;
  else fitObject = { type: "Sphere" };

  // ── Classification / symbol scale (independent of the projection) ──
  let classes: { breaks: number[]; colors: string[] } | null = null;
  const nonzeroValues = [...valueByKey.values()].filter((value) => value !== 0);
  const hasZero = nonzeroValues.length !== valueByKey.size;
  if (isChoropleth && nonzeroValues.length) {
    const br = classify(nonzeroValues, spec.symbology.classification, spec.symbology.classes);
    let colors = A?.ramp ? rampFrom(A.ramp, br.classes) : getPaletteColors(spec.symbology.palette, br.classes, spec.symbology.reverse).slice(0, br.classes);
    // Dots on paper: the palest shades disappear, so start the ramp two steps in.
    if (!A?.ramp && T.dots && spec.symbology.paletteKind !== "diverging" && !spec.symbology.reverse)
      colors = getPaletteColors(spec.symbology.palette, br.classes + 2, false).slice(2, br.classes + 2);
    if (!A?.ramp && T.glow && spec.symbology.paletteKind !== "diverging" && colors.length > 1) {
      // On a dark ground light-to-dark ramps read backwards; run dim → vivid → glowing instead.
      const vivid = getPaletteColors(spec.symbology.palette, 7, spec.symbology.reverse)[4];
      const n = colors.length;
      colors = colors.map((_, i) => {
        const t = (i + 1) / n;
        return t < 0.85 ? mixHex(T.land, vivid, 0.3 + 0.75 * t) : mixHex(vivid, "#fff6e0", 0.45);
      });
    }
    classes = { breaks: br.breaks, colors };
  }
  const colorFor = (v: number | undefined) =>
    v === undefined ? "missing-data" : v === 0 ? "zero-data" : !classes ? T.noData : classes.colors[classIndex(v, classes.breaks)] ?? T.noData;
  const hasNoData = isChoropleth && joinable.some((ft) => !valueByKey.has(keyOf(ft)));

  const proportional = spec.mapType === "proportional_symbol" || spec.mapType === "graduated_symbol";
  const categorical = spec.mapType === "categorical_point";
  const maxV = rawPoints.reduce((max, p) => Math.max(max, Math.abs(p.value)), 0);
  const maxR = spec.symbology.maxRadius * k;
  // Circle area encodes the absolute value. A hollow ring explicitly marks zero.
  const zeroRadius = 3 * k;
  const rScale = scaleSqrt().domain([0, maxV || 1]).range([0, maxR]);
  const cats = categorical ? Array.from(new Set(rawPoints.map((p) => p.category || "Other"))) : [];
  const paletteCats = getPaletteColors(
    spec.symbology.paletteKind === "qualitative" ? spec.symbology.palette : "Dark2",
    Math.max(3, cats.length),
    false,
  );
  // The designer's ramp doubles as category colours; the palette fills any shortfall.
  const catColors = categorical && A?.ramp ? [...A.ramp, ...paletteCats.filter((c) => !A.ramp!.includes(c))] : paletteCats;
  const colorForCat = (c?: string) => catColors[Math.max(0, cats.indexOf(c || "Other")) % catColors.length];
  const seq = A?.ramp ? rampFrom(A.ramp, 7) : getPaletteColors(spec.symbology.palette, 7, spec.symbology.reverse);
  const symbolFill = A?.accent ?? (spec.symbology.paletteKind === "qualitative" ? seq[0] : T.glow ? seq[3] : seq[5]);
  const accentColor = A?.accent ?? getPaletteColors(spec.symbology.palette, 5, false)[3];
  // The user's own sites must out-rank the reference towns on atlas styles.
  const pointR = spec.mapType === "dot" ? 2.6 * k : (spec.style === "minimal" ? 4.2 : 5.4) * k;
  const radiusOf = (v: number) => proportional ? (v === 0 ? zeroRadius : rScale(Math.abs(v))) : pointR;
  const markFor = (value: number): SymbolMark =>
    proportional && value < 0 ? "negative" : proportional && value === 0 ? "zero" : "filled";

  // ── Legend content ──
  const legend = f.legend ? buildLegend() : null;

  function buildLegend(): LegendModel | null {
    const k = legendTextScale;
    const pad = 9 * k;
    const titleSize = 13 * k;
    const labelSize = 12 * k;
    const titleText = (fallback: string) => wrapText(spec.data.valueLabel || fallback, 30, 2);
    const box = (title: string[], contentW: number, contentH: number) => ({
      w: pad * 2 + Math.max(contentW, ...title.map((t) => textW(t, titleSize, true))),
      h: pad * 2 + title.length * titleSize * 1.2 + 5 * k + contentH,
    });

    if (isChoropleth) {
      const rows = (classes?.colors ?? []).map((color, i) => ({
        color,
        label:
          classes!.breaks[i] === classes!.breaks[i + 1]
            ? formatNumber(classes!.breaks[i], spec.data.valueFormat)
            : `${formatNumber(classes!.breaks[i], spec.data.valueFormat)} to ${i < classes!.colors.length - 1 ? "under " : ""}${formatNumber(classes!.breaks[i + 1], spec.data.valueFormat)}${hasZero && classes!.breaks[i] < 0 && classes!.breaks[i + 1] > 0 ? " (except 0)" : ""}`,
      }));
      if (hasZero) rows.push({ color: "zero-data", label: "0 (measured)" });
      if (hasNoData || !rows.length) rows.push({ color: "missing-data", label: "No data" });
      const title = titleText("Value");
      const labelW = Math.max(...rows.map((r) => textW(r.label, labelSize)));
      const columnWidth = 21 * k + labelW + 12 * k;
      const rowColumns = social ? Math.max(1, Math.min(rows.length, 3, Math.floor((W - 2 * margin - 2 * pad) / columnWidth))) : 1;
      return { kind: "classes", title, rows, rowColumns, columnWidth,
        ...box(title, columnWidth * rowColumns - 12 * k, Math.ceil(rows.length / rowColumns) * 17 * k - 3 * k) };
    }

    if (isFootprint) {
      const title = titleText("Legend");
      const label = "Included places";
      const rows = [{ color: accentColor, label }];
      return {
        kind: "classes",
        title: spec.data.valueLabel ? title : [],
        rows,
        ...box(spec.data.valueLabel ? title : [], 21 * k + textW(label, labelSize), 12 * k),
      };
    }

    if (!rawPoints.length) return null;

    if (proportional) {
      // Reference circles at round values, dropped when their labels would collide.
      const vals = [niceFloor(maxV), niceFloor(maxV / 4), niceFloor(maxV / 16)].filter((v, i, a) => v > 0 && a.indexOf(v) === i);
      const sizes: { r: number; label: string }[] = [];
      for (const v of vals) {
        const r = radiusOf(v);
        const prev = sizes[sizes.length - 1];
        if (!prev || 2 * (prev.r - r) >= labelSize * 1.15) sizes.push({ r, label: formatNumber(v, spec.data.valueFormat) });
      }
      const top = sizes[0]?.r ?? 0;
      const title = titleText("Value");
      const hasNegative = rawPoints.some((p) => p.value < 0);
      const signs: { mark: SymbolMark; label: string }[] = [];
      if (hasNegative && rawPoints.some((p) => p.value > 0)) signs.push({ mark: "filled", label: "Positive" });
      if (hasNegative) signs.push({ mark: "negative", label: "Negative" });
      if (rawPoints.some((p) => p.value === 0)) signs.push({ mark: "zero", label: "Zero" });
      const labelW = Math.max(0, ...sizes.map((s) => textW(s.label, labelSize)));
      const signW = Math.max(0, ...signs.map((sign) => 17 * k + textW(sign.label, labelSize)));
      const h = sizes.length ? 2 * top + (signs.length ? 7 * k : 0) : 0;
      return { kind: "sizes", title, color: symbolFill, maxR: top, sizes, signs,
        ...box(title, Math.max(signW, 2 * top + 10 * k + labelW), h + signs.length * 16 * k) };
    }

    const r = Math.max(pointR, 3.5 * k);
    const rowH = Math.max(17 * k, 2 * r + 5 * k);
    if (categorical && cats.length === 1 && /^(other|category|type|)$/i.test(cats[0].trim())) return null;
    if (categorical) {
      const title = wrapText(spec.data.valueLabel || categoryTitle(spec.data.categoryField), 30, 2);
      const rows = cats.map((c) => ({ color: colorForCat(c), r, label: c }));
      const labelW = Math.max(...rows.map((row) => textW(row.label, labelSize)));
      return { kind: "symbols", rowH, title, rows, ...box(title, 2 * r + 7 * k + labelW, rows.length * rowH - 4 * k) };
    }
    if (spec.mapType !== "dot" && (!spec.data.valueLabel || /^(category|type|location|locations|value|name|site|sites|place|places|point|points)$/i.test(spec.data.valueLabel.trim())))
      return null;
    const label = spec.mapType === "dot" ? "1 dot = 1 record" : spec.data.valueLabel!;
    const rows = [{ color: symbolFill, r, label }];
    return { kind: "symbols", rowH, title: [], rows, ...box([], 2 * r + 7 * k + textW(label, labelSize), rowH - 4 * k) };
  }

  // ── Header (title block + logo) ──
  let titleSize = (social ? 40 : briefing ? 34 : headerLayout === "feature" ? 36 : headerLayout === "report" ? 28 : 30) * k * textScale;
  const subtitleSize = 13 * k * textScale;
  const orgSize = 11 * k * textScale;
  const logoSize = b.logoDataUrl ? 46 * k : 0;
  const headerX = headerLayout === "centered" ? W / 2 : margin;
  const titleMaxW = W - 2 * margin - (logoSize ? (headerLayout === "centered" ? 2 : 1) * (logoSize + 14 * k) : 0);
  const charsAt = (size: number) => Math.max(12, Math.floor(titleMaxW / (size * 0.56)));
  const maxTitleLines = 2;
  let titleLines = f.title ? wrapText(spec.title, charsAt(titleSize), maxTitleLines) : [];
  const minimumTitleSize = (social ? 28 : briefing ? 24 : 23) * k * textScale;
  while (destination && titleLines.at(-1)?.endsWith("…") && titleSize > minimumTitleSize) {
    titleSize = Math.max(minimumTitleSize, titleSize - 2 * k);
    titleLines = wrapText(spec.title, charsAt(titleSize), maxTitleLines);
  }
  if (social && titleLines.at(-1)?.endsWith("…")) titleLines = wrapText(spec.title, charsAt(titleSize), 3);
  const header: { text: string; y: number; size: number; kind: "title" | "subtitle" | "org" }[] = [];
  let cursor = headerLayout === "feature" && titleLines.length ? 9 * k : 0;
  titleLines.forEach((t, i) => {
    cursor += i === 0 ? titleSize * 0.82 : titleSize * 1.12;
    header.push({ text: t, y: cursor, size: titleSize, kind: "title" });
  });
  if (f.title && spec.subtitle) {
    for (const line of wrapText(spec.subtitle, charsAt(subtitleSize), 2)) {
      cursor += subtitleSize * 1.35;
      header.push({ text: line, y: cursor, size: subtitleSize, kind: "subtitle" });
    }
  }
  if (f.title && b.organisation) {
    cursor += orgSize * 1.4;
    for (const line of wrapText(b.organisation, charsAt(orgSize), 1)) {
      header.push({ text: line, y: cursor, size: orgSize, kind: "org" });
    }
  }
  const headerH = Math.max(cursor ? cursor + 12 * k : 0, logoSize ? logoSize + 10 * k : 0);

  // ── Footer (caption, notes, source) ──
  const footSize = 12 * k * textScale;
  const footMaxChars = Math.floor((W - 2 * margin) / (footSize * 0.54));
  const footer: { text: string; muted?: boolean }[] = [];
  if (f.caption && spec.caption) wrapText(spec.caption, footMaxChars, 2).forEach((t) => footer.push({ text: t }));
  if (b.notes) wrapText(b.notes, footMaxChars, 3).forEach((t) => footer.push({ text: t }));
  const mapDetails = [spec.data.units?.trim(), spec.dataDate?.trim()].filter(Boolean).join(" · ");
  if (mapDetails) wrapText(mapDetails, footMaxChars, 2).forEach((text) => footer.push({ text }));
  if (f.source) {
    if (spec.dataSource?.trim()) wrapText(`Data: ${spec.dataSource.trim()}`, footMaxChars, 3).forEach((text) => footer.push({ text, muted: true }));
    let source = spec.source || "Boundaries: Natural Earth · Made with CartoMapper";
    if (usesSubdivisions && !/geoboundaries/i.test(source)) source += " · Subdivisions: geoBoundaries (CC BY 4.0)";
    if (style === "atlas" && !/terrain/i.test(source)) source += ` · ${TERRAIN_ATTRIBUTION}`;
    wrapText(source, footMaxChars, 3).forEach((text) => footer.push({ text, muted: true }));
  }
  if (spec.data.illustrative) footer.unshift({ text: "Illustrative data" });
  const footLine = footSize * 1.35;
  const footerH = footer.length ? 8 * k + footer.length * footLine : 0;

  // ── Map frame + projection ──
  let frame: Rect = { x: margin, y: margin + headerH, w: W - 2 * margin, h: H - 2 * margin - headerH - footerH };
  // A double or ornate border is drawn outside the frame, so make room for it.
  const frameOutset = A?.frame === "ornate" ? 9 * k : A?.frame === "double" ? 4 * k : 0;
  if (frameOutset) frame = { x: frame.x + frameOutset, y: frame.y + frameOutset, w: frame.w - 2 * frameOutset, h: frame.h - 2 * frameOutset };
  // A report has room for a separate legend column on wide pages.
  const legendGutter = 14 * k;
  const legendAside = legend && (briefing || (headerLayout === "report" && W >= H)) &&
    legend.w + legendGutter < frame.w * 0.48 && legend.h <= frame.h;
  const dedicatedBelow = Boolean(destination && legend && !legendAside &&
    legend.w <= frame.w && legend.h + legendGutter <= frame.h * 0.57);
  if (dedicatedBelow && legend) frame = { ...frame, h: frame.h - legend.h - legendGutter };
  if (legendAside && legend) frame = { ...frame, w: frame.w - legend.w - legendGutter };
  const insetOf = (fr: Rect) => (isWorld ? 5 * k : Math.max(10 * k, 0.05 * Math.min(fr.w, fr.h)));
  const extentOf = (fr: Rect): Extent => [
    [fr.x + insetOf(fr), fr.y + insetOf(fr)],
    [fr.x + fr.w - insetOf(fr), fr.y + fr.h - insetOf(fr)],
  ];
  const fit = (ext: Extent) => chooseProjection(level, fitObject, ext, spec.geography.projectionHint);

  let projection = fit(extentOf(frame));
  let legendBelow = dedicatedBelow;

  // World maps sit on bare paper, so trim the frame to the globe; the legend can then sit below it.
  if (isWorld) {
    const [[, y0], [, y1]] = geoPath(projection).bounds({ type: "Sphere" });
    const tight = y1 - y0 + 2 * insetOf(frame);
    const excess = frame.h - tight;
    // Only worth it on tall pages; on landscape the globe simply sits centred in its frame.
    if (excess > 0.25 * frame.h) {
      legendBelow ||= Boolean(legend && !legendAside && excess >= legend.h + 12 * k);
      frame = { ...frame, h: tight };
      projection = fit(extentOf(frame));
    }
  }

  const projectSymbols = (proj: GeoProjection): Sym[] =>
    rawPoints
      .map((p): Sym | null => {
        const xy = proj([p.lon, p.lat]);
        if (!xy) return null;
        return {
          cx: xy[0],
          cy: xy[1],
          r: radiusOf(p.value),
          fill: categorical ? colorForCat(p.category) : symbolFill,
          name: p.name,
          mark: markFor(p.value),
          tooltip: proportional ? [p.name, formatNumber(p.value, spec.data.valueFormat)].filter(Boolean).join(" · ") : p.name,
        };
      })
      .filter((s): s is Sym => s !== null)
      .sort((a, c) => c.r - a.r); // big first, so small symbols stay visible on top

  // ── Legend placement: emptiest corner, else refit the map to make room ──
  const cornerPad = 8 * k;
  let legendRect: Rect | null = null;
  let legendCorner: Corner | null = null;
  if (legend && legendAside) {
    legendRect = { x: frame.x + frame.w + legendGutter, y: frame.y, w: legend.w, h: legend.h };
  } else if (legend && legendBelow) {
    legendRect = { x: social ? (W - legend.w) / 2 : frame.x, y: frame.y + frame.h + 12 * k, w: legend.w, h: legend.h };
  } else if (legend) {
    const weighted: { f: GeoPermissibleObjects; w: number }[] = [];
    const isData = (ft: CountryFeature) =>
      join ? valueByKey.has(keyOf(ft)) || footprintMatched.has(keyOf(ft)) : false;
    for (const ft of [...drawn, ...regionUnits]) {
      const important = isData(ft) || ft === focusFeature;
      weighted.push({ f: ft as unknown as GeoPermissibleObjects, w: important ? 3 : isChoropleth ? 0.8 : 0.4 });
    }
    weighted.sort((a, c) => c.w - a.w);

    const score = (proj: GeoProjection, rect: Rect) => {
      const path = geoPath(proj);
      const syms = projectSymbols(proj);
      const items = weighted.map((it) => ({ ...it, b: path.bounds(it.f) }));
      const nx = 9;
      const ny = 6;
      let total = 0;
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
          const x = rect.x + ((i + 0.5) * rect.w) / nx;
          const y = rect.y + ((j + 0.5) * rect.h) / ny;
          let best = syms.some((s) => (x - s.cx) ** 2 + (y - s.cy) ** 2 <= (s.r + 2 * k) ** 2) ? 3 : 0;
          let ll: [number, number] | null | undefined;
          for (const it of items) {
            if (it.w <= best) break;
            const [[x0, y0], [x1, y1]] = it.b;
            if (x < x0 || x > x1 || y < y0 || y > y1) continue;
            if (ll === undefined) ll = invertChecked(proj, x, y);
            if (!ll) break;
            if (geoContains(it.f, ll)) best = it.w;
          }
          total += best;
        }
      }
      return total / (nx * ny);
    };

    const bias: Record<Corner, number> = { bl: 0, br: 0.02, tl: 0.04, tr: 0.05 };
    let best: { c: Corner; s: number } | null = null;
    for (const c of ["bl", "br", "tl", "tr"] as Corner[]) {
      const s = score(projection, cornerRect(frame, c, legend.w, legend.h, cornerPad)) + bias[c];
      if (!best || s < best.s) best = { c, s };
    }
    legendCorner = best!.c;

    // Still covering the data? Shrink the map's extent away from the legend.
    if (best!.s - bias[legendCorner] > 0.12) {
      const gap = cornerPad + 6 * k + (isSymbolMap ? maxR * 0.5 : 0);
      const [[x0, y0], [x1, y1]] = extentOf(frame);
      const side: Extent = isLeft(legendCorner)
        ? [[Math.max(x0, frame.x + cornerPad + legend.w + gap), y0], [x1, y1]]
        : [[x0, y0], [Math.min(x1, frame.x + frame.w - cornerPad - legend.w - gap), y1]];
      const updown: Extent = isTop(legendCorner)
        ? [[x0, Math.max(y0, frame.y + cornerPad + legend.h + gap)], [x1, y1]]
        : [[x0, y0], [x1, Math.min(y1, frame.y + frame.h - cornerPad - legend.h - gap)]];
      const candidates = [side, updown]
        .filter(([[a, c], [d, e]]) => d - a > 40 * k && e - c > 40 * k)
        .map((ext) => fit(ext));
      if (candidates.length) projection = candidates.reduce((p, q) => (q.scale() > p.scale() ? q : p));
    }
    legendRect = cornerRect(frame, legendCorner, legend.w, legend.h, cornerPad);
  }

  // ── Geometry under the final projection ──
  const path = geoPath(projection);
  // The hand finish lets every line wobble like ink; position-based, so shared borders stay shared.
  const wobble = A?.finish === "hand" ? handWarp(k) : null;
  const pathOf = (g: GeoPermissibleObjects) => {
    const d = path(g) ?? "";
    return wobble ? warpPath(d, wobble, 3.5 * k) : d;
  };

  const regionFill = (ft: CountryFeature) =>
    isChoropleth ? colorFor(valueByKey.get(keyOf(ft))) : footprintMatched.has(keyOf(ft)) ? accentColor : T.focusLand;
  const countryLevelJoin = join?.level === "country";
  const isDataUnit = (ft: CountryFeature) =>
    Boolean(join) && (valueByKey.has(keyOf(ft)) || footprintMatched.has(keyOf(ft)));

  const tooltip = (ft: CountryFeature) => {
    const name = ft.properties.name;
    if (!isChoropleth) return name;
    const value = valueByKey.get(keyOf(ft));
    return `${name} · ${value === undefined ? "No data" : formatNumber(value, spec.data.valueFormat)}`;
  };

  // Each unit carries two fills: a vector one, and the one used once relief has loaded
  // (transparent, so the terrain shows; neighbours washed back behind the focus).
  const units = drawn.map((ft) => {
    let fill = T.land;
    let reliefFill: string | undefined = T.reliefWash ?? "none";
    let stroke = T.border;
    const isFocus = ft === focusFeature;
    if (isReference && !focusFeature) {
      const pastel = REF_PASTELS[(ft.properties.mapcolor ?? 0) % REF_PASTELS.length];
      fill = style === "minimal" ? T.land : pastel;
      reliefFill = style === "atlas" ? withAlpha(pastel, 0.42) : "none";
    } else if (countryLevelJoin && (isChoropleth || isDataUnit(ft))) {
      fill = regionFill(ft);
      // Highlighted countries let the terrain breathe through; choropleth colours stay exact.
      reliefFill = isChoropleth ? fill : isDataUnit(ft) ? withAlpha(fill, 0.78) : T.reliefWash ?? T.noData;
      stroke = style === "minimal" ? THEME.unitStroke : T.border;
    } else if (T.pastels && (!focusFeature || isFocus)) {
      fill = T.pastels[(ft.properties.mapcolor ?? 0) % T.pastels.length];
    } else if (isFocus || (!focusFeature && !isWorld)) {
      fill = T.focusLand;
      reliefFill = "none";
    }
    if (!focusFeature && !countryLevelJoin && !isReference) reliefFill = "none";
    if (isFocus && !countryLevelJoin) reliefFill = "none";
    if (countryLevelJoin && isFootprint && !isDataUnit(ft)) {
      fill = T.pastels ? T.pastels[(ft.properties.mapcolor ?? 0) % T.pastels.length] : T.land;
      reliefFill = "none";
    }
    return { d: pathOf(ft as unknown as GeoPermissibleObjects), fill, reliefFill, stroke, name: countryLevelJoin ? tooltip(ft) : ft.properties.name, data: isDataUnit(ft) };
  });
  // Provinces/districts the data is joined to, drawn over their country.
  const regions = regionUnits.map((ft) => {
    if (isReference) {
      const pastel = REF_PASTELS[(ft.properties.mapcolor ?? 0) % REF_PASTELS.length];
      const fill = style === "minimal" ? (ft.properties.mapcolor ?? 0) % 2 ? "#f1ece0" : "#faf7ef" : pastel;
      return { d: pathOf(ft as unknown as GeoPermissibleObjects), fill, reliefFill: withAlpha(pastel, 0.42), name: ft.properties.name };
    }
    return {
      d: pathOf(ft as unknown as GeoPermissibleObjects),
      fill: regionFill(ft),
      reliefFill: isChoropleth || isDataUnit(ft) ? regionFill(ft) : "none",
      name: tooltip(ft),
    };
  });
  // Province lines for context: on locator/symbol maps, and over district shading.
  const provinceLines =
    subs?.adm1 && join?.level !== "adm1" && !(isReference && level === "admin1") ? pathOf(subs.adm1 as unknown as GeoPermissibleObjects) : "";
  const provinceLineStyle = (join?.level === "adm2" && isChoropleth) || (isReference && level === "admin2") ? "over-districts" : "context";
  const focusPath =
    focusFeature && !countryLevelJoin ? pathOf(focusFeature as unknown as GeoPermissibleObjects) : "";

  // Water-lined coasts (classic atlas engraving): strokes of the land outline under it.
  const engraved = A?.finish === "engraved";
  const coastPath = style === "classic" || engraved ? pathOf({ type: "FeatureCollection", features: drawn } as unknown as GeoPermissibleObjects) : "";

  // Rivers and lakes, thinned by importance for the map's scale.
  const riverMaxRank = isWorld ? 3 : level === "continent" ? 6 : 10;
  const rivers: { d: string; width: number }[] = [];
  let lakesPath = "";
  if (atlas && T.river) {
    const byRank = new Map<number, GeoPermissibleObjects[]>();
    for (const r of atlas.rivers.features) {
      const rank = (r.properties as { rank: number }).rank;
      if (rank > riverMaxRank) continue;
      const band = Math.min(4, Math.floor(rank / 2.5));
      if (!byRank.has(band)) byRank.set(band, []);
      byRank.get(band)!.push(r as unknown as GeoPermissibleObjects);
    }
    for (const [band, list] of [...byRank.entries()].sort((a, c) => c[0] - a[0])) {
      rivers.push({
        d: pathOf({ type: "FeatureCollection", features: list } as unknown as GeoPermissibleObjects),
        width: k * (isWorld ? 0.55 : 1.25) * Math.max(0.35, 1 - band * 0.2),
      });
    }
    lakesPath = pathOf({
      type: "FeatureCollection",
      features: atlas.lakes.features.filter((l) => (l.properties as { rank: number }).rank <= riverMaxRank + 1),
    } as unknown as GeoPermissibleObjects);
  }

  // Terrain request (rendered asynchronously in the browser).
  const hasDataFills = isChoropleth || isFootprint;
  const reliefModes: ReliefMode[] =
    style === "atlas" ? (hasDataFills ? ["atlas", "shade"] : ["atlas"]) : style === "classic" ? ["shade"] : [];

  const emphasisKeys = new Set((A?.emphasis ?? []).map(placeKey).filter(Boolean));
  const symbols = projectSymbols(projection).map((sy) => (emphasisKeys.has(placeKey(sy.name)) ? { ...sy, emph: true } : sy));
  const graticulePath = f.graticule ? pathOf(geoGraticule10()) : "";
  const spherePath = isWorld ? pathOf({ type: "Sphere" }) : "";

  // ── North arrow + scale bar go in corners the legend doesn't use ──
  const northCorner: Corner = legendCorner === "tr" ? "tl" : "tr";
  const scaleCorner: Corner = legendCorner === "br" ? "bl" : "br";
  const compass = A?.compass ?? (f.north_arrow ? "arrow" : "none");
  const northRect = compass === "rose" ? cornerRect(frame, northCorner, 46 * k, 58 * k, 10 * k)
    : compass === "arrow" ? cornerRect(frame, northCorner, 18 * k, 30 * k, 10 * k) : null;
  const scalebar: ScaleBar | null =
    f.scalebar && !isWorld
      ? computeScaleBar(projection, [frame.x + frame.w / 2, frame.y + frame.h / 2], 100 * k)
      : null;
  const scaleRect = scalebar
    ? cornerRect(frame, scaleCorner, scalebar.widthPx + 12 * k + textW(scalebar.label, 8 * k) / 2, 28 * k, 6 * k)
    : null;

  // ── Point labels (locator maps) ──
  const labels =
    spec.mapType !== "dot" && symbols.length <= (spec.mapType === "point" ? 40 : 16)
      ? placeLabels(symbols, pointLabelSize, frame, [legendRect, northRect, scaleRect].filter((r): r is Rect => r !== null), k, Boolean(spec.research))
      : [];

  // Reference plates name every unit, largest first, in spaced capitals (districts in
  // small upright type); a name that doesn't fit inside its unit is left off, not squeezed.
  const unitLabels: MapLabel[] = [];
  const nameUnits = isReference || (isChoropleth && join?.level === "adm1" && regionUnits.length <= 24);
  if (nameUnits && f.labels && regionUnits.length) {
    const blocked: Rect[] = [legendRect, northRect, scaleRect].filter((r): r is Rect => r !== null);
    const adm2 = level === "admin2";
    const base = (adm2 ? 10 : 12) * k * textScale;
    const spacing = 0.015;
    const inner: Rect = { x: frame.x + 4 * k, y: frame.y + 4 * k, w: frame.w - 8 * k, h: frame.h - 8 * k };
    const within = (r: Rect) => r.x >= inner.x && r.y >= inner.y && r.x + r.w <= inner.x + inner.w && r.y + r.h <= inner.y + inner.h;
    const sorted = regionUnits
      .map((ft) => ({ ft, main: mainParts(ft) }))
      .map((u) => ({ ...u, area: path.area(u.main as unknown as GeoPermissibleObjects) }))
      .sort((a, c) => c.area - a.area);
    for (const { ft, main } of sorted) {
      const name = unitName(ft.properties.name);
      if (!name) continue;
      const at = interiorPoint(ft, main);
      const xy = at && projection(at);
      if (!xy) continue;
      const [[bx0, by0], [bx1, by1]] = path.bounds(main as unknown as GeoPermissibleObjects);
      const text = name;
      for (const size of [base, Math.max(9.5 * k * textScale, base * 0.9)]) {
        const lines = text.length > 11 && text.includes(" ") ? splitTwo(text) : [text];
        const w = Math.max(...lines.map((l) => l.length * size * (0.6 + spacing)));
        const h = lines.length * size * 1.12;
        if (w > (bx1 - bx0) * 1.08 || h > (by1 - by0) * 0.95) continue;
        const box: Rect = { x: xy[0] - w / 2, y: xy[1] - h / 2, w, h };
        if (!within(box) || blocked.some((b2) => intersects(b2, box))) continue;
        blocked.push(box);
        unitLabels.push({
          x: xy[0],
          y: xy[1] - h / 2 + size * 0.85,
          text: lines.join("\n"),
          size,
          role: "unit",
          anchor: "middle",
          letterSpacing: spacing,
        });
        break;
      }
    }
  }
  const unitLabelBoxes: Rect[] = unitLabels.map((l) => {
    const lines = l.text.split("\n");
    const w = Math.max(...lines.map((t) => t.length * l.size * (0.6 + (l.letterSpacing ?? 0))));
    return { x: l.x - w / 2, y: l.y - l.size * 0.85, w, h: lines.length * l.size * 1.12 };
  });

  // Atlas reference labels: countries, cities, seas, lakes, peaks, regions.
  const pointLabelBoxes: Rect[] = labels.map((l) => {
    const w = textW(l.text, pointLabelSize);
    const x = l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - w : l.x - w / 2;
    return { x, y: l.y - pointLabelSize * 0.9, w, h: pointLabelSize * 1.2 };
  });

  // ── Art direction: emphasised places and annotations ──
  const artMisses: string[] = [];
  const named = [...regionUnits, ...drawn];
  const unitFor = (name: string): CountryFeature | undefined => {
    const key = placeKey(name);
    if (!key) return undefined;
    return named.find((ft) => placeKey(ft.properties.name) === key || placeKey(unitName(ft.properties.name)) === key) ??
      (findCountry(geo, name) as CountryFeature | undefined);
  };
  const emphasisPaths: string[] = [];
  for (const name of A?.emphasis ?? []) {
    if (symbols.some((sy) => sy.emph && placeKey(sy.name) === placeKey(name))) continue;
    const ft = unitFor(name);
    if (ft) emphasisPaths.push(pathOf(ft as unknown as GeoPermissibleObjects));
    else artMisses.push(`Emphasis "${name}" is not a place on this map.`);
  }
  let callouts: Callout[] = [];
  if (A?.annotations?.length) {
    const items: { anchor: [number, number]; anchorR?: number; text: string }[] = [];
    for (const note of A.annotations) {
      const sym = note.place ? symbols.find((sy) => placeKey(sy.name) === placeKey(note.place)) : undefined;
      if (sym) {
        items.push({ anchor: [sym.cx, sym.cy], anchorR: sym.r, text: note.text });
        continue;
      }
      const ft = note.place ? unitFor(note.place) : undefined;
      const at = ft ? interiorPoint(ft, mainParts(ft)) : null;
      const xy = at ? projection(at) : null;
      if (xy && xy[0] >= frame.x && xy[0] <= frame.x + frame.w && xy[1] >= frame.y && xy[1] <= frame.y + frame.h) {
        items.push({ anchor: [xy[0], xy[1]], text: note.text });
      } else if (note.x !== undefined && note.y !== undefined) {
        items.push({ anchor: [frame.x + (note.x / 100) * frame.w, frame.y + (note.y / 100) * frame.h], text: note.text });
      } else {
        artMisses.push(`Annotation "${note.text}" points at ${note.place ? `"${note.place}", which is not on this map` : "no place"}.`);
      }
    }
    const placedNotes = placeCallouts(items, {
      frame,
      obstacles: [legendRect, northRect, scaleRect, ...pointLabelBoxes, ...unitLabelBoxes].filter((r): r is Rect => r !== null),
      circles: symbols.map((sy) => ({ cx: sy.cx, cy: sy.cy, r: sy.r + 1.5 * k })),
      size: 10.5 * k * textScale,
      k,
    });
    callouts = placedNotes.placed;
    for (const text of placedNotes.dropped) artMisses.push(`Annotation "${text}" found no free space; shorten it or drop another note.`);
  }

  // Reference labels: on by preset, or as the designer sets the density. Data styles
  // with "rich" labels name countries, cities and seas, never terrain.
  const density = A?.labelDensity;
  const referenceLabels = f.labels && (density === "rich" || (density !== "sparse" && style !== "minimal" && T.refLabels !== false));
  const labelLayers = atlas && density === "rich" && T.refLabels === false
    ? { ...atlas, peaks: [], regions: [], lakes: { ...atlas.lakes, features: [] } }
    : atlas;
  const atlasLabels: MapLabel[] =
    referenceLabels
      ? placeAtlasLabels({
          projection,
          frame,
          k: k * textScale,
          level,
          countries: drawn,
          focus: focusFeature,
          layers: labelLayers,
          obstacles: [legendRect, northRect, scaleRect, ...pointLabelBoxes, ...unitLabelBoxes, ...callouts.map((cl) => cl.box)].filter((r): r is Rect => r !== null),
          circles: symbols.map((sy) => ({ cx: sy.cx, cy: sy.cy, r: sy.r + 1.5 * k })),
          quiet: density === "rich" ? false : isSymbolMap,
          countryLabels: !(isChoropleth && regionUnits.length),
        })
      : [];

  const footerTop = legendBelow && legendRect ? legendRect.y + legendRect.h : frame.y + frame.h + frameOutset;

  return {
    k,
    margin,
    headerX,
    headerLayout,
    pointLabelSize,
    legendTextScale,
    header: header.map((h) => ({ ...h, y: h.y + margin })),
    logo: logoSize ? { x: W - margin - logoSize, y: margin, size: logoSize } : null,
    footer: footer.map((l, i) => ({ ...l, y: footerTop + 8 * k + (i + 0.8) * footLine })),
    footSize,
    frame,
    isWorld,
    style,
    theme: T,
    dark: A ? isDark(T.paper) : Boolean(T.ink),
    accent: accentColor,
    frameKind: (A?.frame ?? null) as FrameKind | null,
    compass,
    finish: A?.finish ?? "clean",
    engraved,
    emphasisPaths,
    callouts,
    artMisses,
    projection,
    reliefModes,
    coastPath,
    rivers,
    lakesPath,
    atlasLabels: [...unitLabels, ...atlasLabels],
    units,
    regions,
    provinceLines,
    provinceLineStyle,
    focusPath,
    symbols,
    labels,
    graticulePath,
    spherePath,
    legend,
    legendRect,
    northRect,
    scalebar,
    scaleRect,
  };
}

function withAlpha(hex: string, a: number): string {
  const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  return m ? `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})` : hex;
}

function categoryTitle(field?: string): string {
  if (!field || /^(category|categories|type|class|kind)$/i.test(field.trim())) return "Type";
  return humanize(field);
}

function invertChecked(proj: GeoProjection, x: number, y: number): [number, number] | null {
  const ll = proj.invert?.([x, y]);
  if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) return null;
  const back = proj(ll);
  if (!back || Math.hypot(back[0] - x, back[1] - y) > 1) return null;
  return ll as [number, number];
}

function placeLabels(symbols: Sym[], size: number, frame: Rect, obstacles: Rect[], k: number, allowLeaders: boolean) {
  type Placement = { x: number; y: number; anchor: "start" | "middle" | "end"; box: Rect; leader?: [number, number, number, number] };
  const placed: Rect[] = [];
  const dots: Rect[] = symbols.map((s) => ({ x: s.cx - s.r, y: s.cy - s.r, w: 2 * s.r, h: 2 * s.r }));
  const out: (Placement & { text: string })[] = [];
  for (const s of symbols) {
    if (!s.name) continue;
    const w = textW(s.name, size);
    const gap = s.r + 3 * k;
    const options: Placement[] = [
      { x: s.cx + gap, y: s.cy + size * 0.35, anchor: "start" as const, box: { x: s.cx + gap, y: s.cy - size * 0.6, w, h: size * 1.2 } },
      { x: s.cx - gap, y: s.cy + size * 0.35, anchor: "end" as const, box: { x: s.cx - gap - w, y: s.cy - size * 0.6, w, h: size * 1.2 } },
      { x: s.cx, y: s.cy - gap, anchor: "middle" as const, box: { x: s.cx - w / 2, y: s.cy - gap - size, w, h: size * 1.2 } },
      { x: s.cx, y: s.cy + gap + size * 0.8, anchor: "middle" as const, box: { x: s.cx - w / 2, y: s.cy + gap - size * 0.1, w, h: size * 1.2 } },
    ];
    const fits = (o: Placement) =>
        o.box.x > frame.x + 4 * k &&
        o.box.x + o.box.w < frame.x + frame.w - 4 * k &&
        o.box.y > frame.y + 4 * k &&
        o.box.y + o.box.h < frame.y + frame.h - 4 * k &&
        !placed.some((p) => intersects(p, o.box)) &&
        !obstacles.some((p) => intersects(p, o.box)) &&
        !dots.some((d) => intersects(d, o.box));
    let ok = options.find(fits);
    if (!ok && allowLeaders) {
      // Move crowded labels out of the cluster, keeping their markers at the true coordinates.
      for (const distance of [12, 24, 40, 60]) {
        const offsets = [[0, -1], [1, -0.7], [-1, -0.7], [1, 0.7], [-1, 0.7], [0, 1]];
        for (const [dx, dy] of offsets) {
          const x = s.cx + dx * (gap + distance * k);
          const midY = s.cy + dy * (gap + distance * k);
          const anchor = dx === 0 ? "middle" : dx > 0 ? "start" : "end";
          const box = { x: x - (anchor === "middle" ? w / 2 : anchor === "end" ? w : 0),
            y: midY - size * 0.6, w, h: size * 1.2 };
          const length = Math.hypot(dx, dy);
          const leader: Placement["leader"] = [
            s.cx + dx / length * (s.r + 1.5 * k), s.cy + dy / length * (s.r + 1.5 * k),
            dx ? x - dx * 2 * k : x, dx ? midY : midY - Math.sign(dy) * size * 0.72,
          ];
          const candidate: Placement = { x, y: midY + size * 0.35, anchor, box, leader };
          if (fits(candidate)) { ok = candidate; break; }
        }
        if (ok) break;
      }
    }
    if (ok) {
      placed.push(ok.box);
      out.push({ ...ok, text: s.name });
    }
  }
  return out;
}

function extractPoints(spec: MapSpec, data: Row[], audit: ReturnType<typeof auditPlaces> | null) {
  const { valueField, categoryField, nameField } = spec.data;
  const details = (index: number, name?: string) => ({
    name: name ?? (nameField ? String(data[index][nameField] ?? "") : undefined),
    category: categoryField ? String(data[index][categoryField] ?? "") : undefined,
  });
  if (!audit) return auditCoordinates(data, spec).flatMap(({ index, lat, lon, value, status }) =>
    status === "matched" && lat !== null && lon !== null && value !== null ? [{ lat, lon, value, ...details(index) }] : [],
  );
  const measured = isMeasured(spec) && valueField;
  const plotted = new Set<string>();
  return audit.entries.flatMap(({ index, feature, key, value, status }) => {
    if (status !== "matched" || !feature || !key || (measured && plotted.has(key))) return [];
    plotted.add(key);
    const [lon, lat] = centroidOf(feature);
    return [{ lat, lon, value: measured ? value! : 1, ...details(index, feature.properties.name) }];
  });
}

// Label typography by role, the conventions of a printed atlas: water in blue italic
// serif, countries in spaced capitals, towns in a plain sans.
const LABEL_STYLE: Record<MapLabel["role"], { fill: string; serif: boolean; italic?: boolean; weight?: number }> = {
  country: { fill: "#55615c", serif: true, weight: 600 },
  "focus-city": { fill: "#1f1d1a", serif: false, weight: 600 },
  city: { fill: "#56605c", serif: false },
  ocean: { fill: "#2c5f8f", serif: true, italic: true },
  sea: { fill: "#2f6a9e", serif: true, italic: true },
  lake: { fill: "#2f6a9e", serif: true, italic: true },
  peak: { fill: "#3f4a46", serif: false },
  region: { fill: "#5d6b66", serif: true, italic: true },
  unit: { fill: "#3f4a46", serif: true, weight: 600 },
};

/** Political-atlas tints for reference plates: sand, sage, rose, lavender, butter. */
const REF_PASTELS = ["#f3d9a4", "#cfe2b0", "#f2c7c0", "#d8cfe8", "#f5eaa6"];

/** "Copperbelt Province" → "Copperbelt": the plate's title already says what the units are. */
function unitName(name: string | undefined): string {
  return String(name ?? "")
    .replace(/\s+(province|region|district|state|county|governorate|prefecture|department|oblast|municipality)$/i, "")
    // "Département de l'Ouest" → "Ouest", "Provincia de Buenos Aires" → "Buenos Aires".
    .replace(/^(?:département|departamento|provincia|province|région|región)\s+(?:de la |de l'|du |des |de |d')?/i, "")
    .trim();
}

function splitTwo(text: string): string[] {
  const words = text.split(" ");
  let best = [text];
  let bestW = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ");
    const b = words.slice(i).join(" ");
    const w = Math.max(a.length, b.length);
    if (w < bestW) {
      bestW = w;
      best = [a, b];
    }
  }
  return best;
}

/** A point inside the unit for its label: the centroid if it falls inside, else the middle of its widest row. */
function interiorPoint(ft: CountryFeature, main: Feature): [number, number] | null {
  const c = geoCentroid(main as never) as [number, number];
  if (geoContains(ft as never, c)) return c;
  const g = main.geometry;
  const ring = g.type === "Polygon" ? g.coordinates[0] : g.type === "MultiPolygon" ? g.coordinates[0][0] : null;
  if (!ring) return null;
  const lats = ring.map((p) => p[1]);
  const lat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const xs: number[] = [];
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    if ((y1 - lat) * (y2 - lat) < 0) xs.push(x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1));
  }
  xs.sort((a, b) => a - b);
  let best: [number, number] | null = null;
  let span = 0;
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (xs[i + 1] - xs[i] > span) {
      span = xs[i + 1] - xs[i];
      best = [(xs[i] + xs[i + 1]) / 2, lat];
    }
  }
  return best;
}

export function MapArtwork({
  spec, width, height, className, model: m, images, pendingRelief,
}: Pick<Props, "spec" | "width" | "height" | "className"> & {
  model: ReturnType<typeof buildMap>;
  images?: ReliefImages | null;
  pendingRelief?: boolean;
}) {
  const { k, frame } = m;
  const T = m.theme;
  const hasRelief = Boolean(images?.atlas);
  const reliefState = pendingRelief ? "pending" : images ? "ready" : "none";

  // jsPDF embeds standard PDF fonts; map our serif/sans to Times/Helvetica for export.
  // The map's own fonts (Carlito, a Calibri twin, by default), never the website's.
  const fonts = spec.typography ?? { title: DEFAULT_MAP_FONT, text: DEFAULT_MAP_FONT };
  const serif = `'${fonts.title}', Carlito, Calibri, Arial, sans-serif`;
  const sans = `'${fonts.text}', Carlito, Calibri, Arial, sans-serif`;
  const id = [frame.x, frame.y, frame.w, frame.h].map((v) => Math.round(v)).join("-");
  const clipId = `cm-clip-${id}`;
  const dataClipId = `cm-data-${id}-${m.units.filter((u) => u.data).length}-${m.regions.length}`;
  const dataUnits = [...m.units.filter((u) => u.data), ...m.regions];
  const c: Ink = { ink: T.ink ?? THEME.ink, muted: T.muted ?? THEME.muted, panel: T.panel ?? THEME.panel, panelBorder: T.panelBorder ?? THEME.panelBorder, paper: T.paper };
  const dark = m.dark;
  // Dot-matrix style: every fill becomes a grid of dots in that colour.
  const dotColors = T.dots ? Array.from(new Set([...m.units.map((u) => u.fill), ...m.regions.map((u) => u.fill), ...(spec.art?.missing === "plain" ? [T.noData] : [])].filter((f) => f && f !== "none" && f !== "missing-data" && f !== "zero-data"))) : [];
  const paint = (fill: string | undefined, dots = false) => {
    if (fill === "missing-data" && spec.art?.missing === "plain") return dots ? dotted(T.noData) : T.noData;
    if (fill === "missing-data" || fill === "zero-data") return `url(#cm-${fill}-${id})`;
    return dots ? dotted(fill) : fill;
  };
  const dotted = (fill: string | undefined) => (T.dots && fill && fill !== "none" ? `url(#cm-dot-${id}-${dotColors.indexOf(fill)})` : fill);
  const dotStep = 5.6 * k;
  const img = (href: string) => (
    <image
      href={href}
      x={frame.x}
      y={frame.y}
      width={frame.w}
      height={frame.h}
      preserveAspectRatio="none"
      clipPath={m.isWorld ? `url(#${clipId}-sphere)` : undefined}
    />
  );

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      data-cartomap-ready="true"
      data-destination={spec.page.destination}
      data-legend-placement={m.legendRect ? (m.legendRect.x >= frame.x + frame.w ? "beside"
        : m.legendRect.y >= frame.y + frame.h ? "below" : "overlay") : undefined}
      data-relief={reliefState}
      className={className}
      style={{ fontFamily: sans, display: "block", background: T.paper }}
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width={width} height={height} fill={T.paper} />
      <defs>
        <pattern id={`cm-missing-data-${id}`} width={8 * k} height={8 * k} patternUnits="userSpaceOnUse">
          <rect width={8 * k} height={8 * k} fill={T.noData} />
          <path d={`M0,${8 * k} L${8 * k},0`} stroke={c.muted} strokeOpacity={0.35} strokeWidth={0.75 * k} />
        </pattern>
        <pattern id={`cm-zero-data-${id}`} width={5 * k} height={5 * k} patternUnits="userSpaceOnUse">
          <rect width={5 * k} height={5 * k} fill={T.paper} />
          <circle cx={2.5 * k} cy={2.5 * k} r={0.9 * k} fill={c.ink} />
        </pattern>
      </defs>
      <defs>
        <clipPath id={clipId}>
          <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} />
        </clipPath>
        {m.isWorld && (
          <clipPath id={`${clipId}-sphere`}>
            <path d={m.spherePath} />
          </clipPath>
        )}
        {T.glow && (
          <filter id={`cm-glow-${id}`} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation={2.6 * k} result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        )}
        {dotColors.map((col, i) => (
          <pattern key={col} id={`cm-dot-${id}-${i}`} width={dotStep} height={dotStep} patternUnits="userSpaceOnUse">
            <circle cx={dotStep / 2} cy={dotStep / 2} r={dotStep * 0.36} fill={col} />
          </pattern>
        ))}
        {m.finish === "grain" && <GrainPattern id={`cm-grain-${id}`} k={k} ink={c.ink} />}
        {m.engraved && m.coastPath && <path id={`cm-coast-${id}`} d={m.coastPath} />}
        {images?.shade && m.style === "atlas" && dataUnits.length > 0 && (
          <clipPath id={dataClipId}>
            {dataUnits.map((u, i) => (
              <path key={i} d={u.d} />
            ))}
          </clipPath>
        )}
      </defs>
      <rect x={0} y={0} width={width} height={height} fill={T.paper} />

      {/* ── Map body, clipped to the frame ── */}
      <g clipPath={`url(#${clipId})`}>
        <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} fill={m.isWorld ? T.paper : T.water} />
        {m.isWorld && <path d={m.spherePath} fill={T.sphere} />}
        {images?.atlas && img(images.atlas)}
        {m.graticulePath && (
          <path d={m.graticulePath} fill="none" stroke={T.graticule} strokeWidth={0.35 * k} strokeOpacity={hasRelief ? 0.45 : 0.6} />
        )}
        {m.engraved && m.coastPath ? (
          <g clipPath={m.isWorld ? `url(#${clipId}-sphere)` : undefined}>
            <WaterLines href={`#cm-coast-${id}`} k={k} water={m.isWorld ? T.sphere : T.water} ink={c.ink} />
          </g>
        ) : m.coastPath &&
          [14, 9, 5.5, 2.6].map((w, i) => (
            <path key={`wl${i}`} d={m.coastPath} fill="none" stroke="#5f9bc7" strokeOpacity={0.07 + i * 0.05} strokeWidth={w * k} strokeLinejoin="round" />
          ))}
        {m.units.map((u, i) => (
          <path
            key={`u${i}`}
            d={u.d}
            fill={hasRelief ? paint(u.reliefFill) : paint(u.fill, true)}
            stroke={T.dots ? "none" : u.stroke}
            strokeWidth={(m.style === "minimal" ? 0.45 : m.style === "editorial" ? 0.9 : 0.6) * k}
            strokeLinejoin="round"
          >
            <title>{u.name}</title>
          </path>
        ))}
        {m.regions.map((u, i) => (
          <path key={`r${i}`} d={u.d} fill={hasRelief ? paint(u.reliefFill) : paint(u.fill, true)} stroke={T.unitStroke ?? THEME.unitStroke} strokeWidth={(m.style === "editorial" ? 0.8 : 0.4) * k} strokeLinejoin="round">
            <title>{u.name}</title>
          </path>
        ))}
        {/* Terrain texture over data colours (atlas: only on the data; classic: all land). */}
        {images?.shade &&
          (m.style === "atlas" ? (
            dataUnits.length > 0 && (
              <g clipPath={`url(#${dataClipId})`} opacity={0.75}>
                {img(images.shade)}
              </g>
            )
          ) : (
            <g opacity={0.55}>{img(images.shade)}</g>
          ))}
        {m.lakesPath && <path d={m.lakesPath} fill={T.lake} stroke={T.river} strokeWidth={0.35 * k} />}
        {m.rivers.map((r, i) => (
          <path key={`rv${i}`} d={r.d} fill="none" stroke={T.river} strokeWidth={r.width} strokeLinecap="round" strokeLinejoin="round" />
        ))}
        {m.provinceLines && (
          <path
            d={m.provinceLines}
            fill="none"
            stroke={m.provinceLineStyle === "over-districts" ? T.unitStroke ?? THEME.unitStroke : m.style === "minimal" ? THEME.contextStroke : dark ? T.focusStroke : T.dots ? "#a99d86" : T.border}
            strokeWidth={(m.provinceLineStyle === "over-districts" ? 1.3 : 0.6) * k}
            strokeDasharray={m.style !== "minimal" && m.provinceLineStyle === "context" ? `${2.2 * k} ${1.6 * k}` : undefined}
            strokeOpacity={m.style === "minimal" ? 1 : 0.8}
            strokeLinejoin="round"
          />
        )}
        {m.focusPath && (
          T.focusStroke !== "none" && <path d={m.focusPath} fill="none" stroke={T.focusStroke} strokeWidth={(m.style === "minimal" ? 1.1 : 1.4) * k} strokeLinejoin="round" />
        )}
        {m.isWorld && !T.dots && <path d={m.spherePath} fill="none" stroke={dark ? T.graticule : THEME.muted} strokeWidth={0.6 * k} />}
        {m.emphasisPaths.map((d, i) => (
          <path key={`e${i}`} d={d} fill="none" stroke={c.ink} strokeWidth={1.8 * k} strokeLinejoin="round" />
        ))}
        <g filter={T.glow ? `url(#cm-glow-${id})` : undefined}>
        {m.symbols.map((s, i) => (
          <circle
            key={`s${i}`}
            cx={s.cx}
            cy={s.cy}
            r={s.r}
            fill={s.mark === "filled" ? s.fill : "none"}
            fillOpacity={s.r > 6 * k ? 0.78 : 0.95}
            stroke={s.mark === "filled" ? T.symbolStroke ?? THEME.symbolStroke : c.ink}
            strokeDasharray={s.mark === "negative" ? `${2.5 * k} ${1.5 * k}` : undefined}
            strokeWidth={(m.style === "minimal" ? 0.7 : T.glow ? 0.6 : 1.4) * k}
          >
            {s.tooltip && <title>{s.tooltip}</title>}
          </circle>
        ))}
        {m.symbols.filter((s) => s.emph).map((s, i) => (
          <circle key={`se${i}`} cx={s.cx} cy={s.cy} r={s.r + 2.6 * k} fill="none" stroke={c.ink} strokeWidth={1.2 * k} />
        ))}
        </g>
        {m.finish === "grain" && <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} fill={`url(#cm-grain-${id})`} />}
        {m.atlasLabels.map((l, i) => (
          <AtlasLabel key={`a${i}`} label={l} k={k} serif={serif} sans={sans} dark={dark} />
        ))}
        {m.labels.map((l, i) => (
          <g key={`l${i}`} fontSize={m.pointLabelSize} style={{ fontFamily: sans }} fontWeight={600}>
            {l.leader && <line x1={l.leader[0]} y1={l.leader[1]} x2={l.leader[2]} y2={l.leader[3]}
              stroke={c.muted} strokeWidth={0.75 * k} strokeOpacity={0.88} />}
            <text x={l.x} y={l.y} textAnchor={l.anchor} fill="none" stroke={T.paper} strokeWidth={2.6 * k} strokeLinejoin="round" strokeOpacity={0.9}>
              {l.text}
            </text>
            <text x={l.x} y={l.y} textAnchor={l.anchor} fill={c.ink}>
              {l.text}
            </text>
          </g>
        ))}
        {m.callouts.length > 0 && <CalloutMarks callouts={m.callouts} k={k} ink={c.ink} muted={c.muted} paper={T.paper} sans={sans} />}
      </g>

      {/* Neatline, a double rule on atlas styles, like a printed plate */}
      {m.frameKind && <FrameMarks frame={frame} kind={m.frameKind} k={k} ink={c.ink} paper={T.paper} />}
      {!m.frameKind && T.neat !== "none" && <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} fill="none" stroke={THEME.neat} strokeWidth={0.9 * k} />}
      {!m.frameKind && (m.style === "atlas" || m.style === "classic") && (
        <rect
          x={frame.x - 3 * k}
          y={frame.y - 3 * k}
          width={frame.w + 6 * k}
          height={frame.h + 6 * k}
          fill="none"
          stroke={THEME.neat}
          strokeWidth={0.4 * k}
        />
      )}

      {/* ── Title block ── */}
      {m.header.length > 0 && m.headerLayout === "feature" &&
        <rect x={m.margin} y={m.margin} width={50 * k} height={3.5 * k} fill={m.accent} />}
      {m.header.length > 0 && m.headerLayout === "report" &&
        <line x1={m.margin} x2={width - m.margin} y1={frame.y - 4 * k} y2={frame.y - 4 * k} stroke={c.panelBorder} />}
      {m.header.map((h, i) => (
        <text
          key={`h${i}`}
          x={m.headerX}
          y={h.y}
          textAnchor={m.headerLayout === "centered" ? "middle" : "start"}
          style={{ fontFamily: h.kind === "title" ? serif : sans }}
          fontSize={h.size}
          fontWeight={h.kind === "subtitle" ? 400 : 700}
          fill={h.kind === "title" ? c.ink : c.muted}
        >
          {h.text}
        </text>
      ))}
      {m.logo && spec.branding.logoDataUrl && (
        <image
          href={spec.branding.logoDataUrl}
          x={m.logo.x}
          y={m.logo.y}
          width={m.logo.size}
          height={m.logo.size}
          preserveAspectRatio="xMaxYMin meet"
        />
      )}

      {m.northRect && (m.compass === "rose"
        ? <CompassRose rect={m.northRect} k={k} ink={c.ink} paper={T.paper} accent={spec.art?.accent} serif={serif} />
        : <NorthArrow rect={m.northRect} k={k} c={c} />)}
      {m.scalebar && m.scaleRect && <ScaleBarMark rect={m.scaleRect} bar={m.scalebar} k={k} sans={sans} c={c} />}
      {spec.page.destination === "briefing" && m.legendRect && m.legendRect.x >= frame.x + frame.w &&
        <line x1={m.legendRect.x - 7 * k} x2={m.legendRect.x - 7 * k} y1={frame.y} y2={frame.y + frame.h} stroke={c.panelBorder} />}
      {m.legend && m.legendRect && (
        <Legend model={m.legend} rect={m.legendRect} k={m.legendTextScale} serif={serif} sans={sans} c={c} paint={paint} boxed={!m.isWorld || m.legendRect.y < frame.y + frame.h} />
      )}

      {/* ── Footer ── */}
      {m.footer.map((l, i) => (
        <text key={`f${i}`} x={m.margin} y={l.y} style={{ fontFamily: sans }} fontSize={m.footSize} fill={l.muted ? c.muted : c.ink}>
          {l.text}
        </text>
      ))}
    </svg>
  );
}

function AtlasLabel({ label: l, k, serif, sans, dark }: { label: MapLabel; k: number; serif: string; sans: string; dark?: boolean }) {
  const st = LABEL_STYLE[l.role];
  const lines = l.text.split("\n");
  const common = {
    x: l.x,
    textAnchor: l.anchor,
    fontSize: l.size,
    fontStyle: st.italic ? "italic" : undefined,
    fontWeight: st.weight,
    style: { fontFamily: st.serif ? serif : sans, letterSpacing: l.letterSpacing ? `${l.letterSpacing}em` : undefined },
  } as const;
  const body = (props: Record<string, unknown>) =>
    lines.map((line, i) => (
      <text key={i} {...common} {...props} y={l.y + i * l.size * 1.1}>
        {line}
      </text>
    ));
  const m = l.marker;
  return (
    <g>
      {m?.kind === "capital" && (
        <g>
          <circle cx={m.x} cy={m.y} r={2.9 * k} fill="#ffffff" stroke="#1f2624" strokeWidth={0.8 * k} />
          <circle cx={m.x} cy={m.y} r={1.3 * k} fill="#b3261e" />
        </g>
      )}
      {m?.kind === "provincial" && <circle cx={m.x} cy={m.y} r={2 * k} fill="#1f2624" stroke="#ffffff" strokeWidth={0.7 * k} />}
      {m?.kind === "town" && <circle cx={m.x} cy={m.y} r={1.6 * k} fill="#ffffff" stroke="#1f2624" strokeWidth={0.8 * k} />}
      {m?.kind === "peak" && (
        <polygon
          points={`${m.x},${m.y - 3 * k} ${m.x + 2.8 * k},${m.y + 2 * k} ${m.x - 2.8 * k},${m.y + 2 * k}`}
          fill="#2f3835"
        />
      )}
      {body({ fill: "none", stroke: dark ? "#0b1412" : "#ffffff", strokeWidth: 2.4 * k, strokeOpacity: 0.85, strokeLinejoin: "round" })}
      {body({ fill: dark ? "#e8efe9" : st.fill })}
    </g>
  );
}

/** Mix two #rrggbb colours (t = 0 → a, 1 → b). */
function mixHex(a: string, b: string, t: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) return t < 0.5 ? a : b;
  const pa = a.match(/\w\w/g)!.map((x) => parseInt(x, 16));
  const pb = b.match(/\w\w/g)!.map((x) => parseInt(x, 16));
  const u = Math.max(0, Math.min(1, t));
  return "#" + pa.map((v, i) => Math.round(v + (pb[i] - v) * u).toString(16).padStart(2, "0")).join("");
}

type Ink = { ink: string; muted: string; panel: string; panelBorder: string; paper: string };

function NorthArrow({ rect, k, c }: { rect: Rect; k: number; c: Ink }) {
  const cx = rect.x + rect.w / 2;
  const top = rect.y + 11 * k;
  return (
    <g>
      <polygon
        points={`${cx},${top} ${cx + 5 * k},${top + 16 * k} ${cx},${top + 12 * k}`}
        fill={c.ink}
        stroke={c.ink}
        strokeWidth={0.6 * k}
        strokeLinejoin="round"
      />
      <polygon
        points={`${cx},${top} ${cx - 5 * k},${top + 16 * k} ${cx},${top + 12 * k}`}
        fill={c.paper}
        stroke={c.ink}
        strokeWidth={0.6 * k}
        strokeLinejoin="round"
      />
      <text x={cx} y={rect.y + 8 * k} textAnchor="middle" fontSize={9.5 * k} fontWeight={700} fill={c.ink}>
        N
      </text>
    </g>
  );
}

function ScaleBarMark({ rect, bar, k, sans, c }: { rect: Rect; bar: ScaleBar; k: number; sans: string; c: Ink }) {
  const x = rect.x + 8 * k;
  const y = rect.y + 15 * k;
  const h = 4 * k;
  const q = bar.widthPx / 4;
  return (
    <g style={{ fontFamily: sans }}>
      <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={2 * k} fill={c.panel} fillOpacity={0.85} />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={x + i * q} y={y} width={q} height={h} fill={i % 2 ? c.panel : c.ink} />
      ))}
      <rect x={x} y={y} width={bar.widthPx} height={h} fill="none" stroke={c.ink} strokeWidth={0.7 * k} />
      <text x={x} y={y - 3.5 * k} textAnchor="middle" fontSize={8 * k} fill={c.ink}>
        0
      </text>
      <text x={x + bar.widthPx} y={y - 3.5 * k} textAnchor="middle" fontSize={8 * k} fill={c.ink}>
        {bar.label}
      </text>
    </g>
  );
}

function Legend({
  model,
  rect,
  k,
  serif,
  sans,
  boxed,
  paint,
  c,
}: {
  model: LegendModel;
  rect: Rect;
  k: number;
  serif: string;
  sans: string;
  boxed: boolean;
  paint: (fill: string) => string | undefined;
  c: Ink;
}) {
  const pad = 9 * k;
  const titleSize = 13 * k;
  const labelSize = 12 * k;
  const top = pad + model.title.length * titleSize * 1.2 + (model.title.length ? 5 * k : 0);
  return (
    <g transform={`translate(${rect.x},${rect.y})`}>
      {boxed && (
        <rect width={rect.w} height={rect.h} rx={2.5 * k} fill={c.panel} fillOpacity={0.94} stroke={c.panelBorder} strokeWidth={0.8 * k} />
      )}
      {model.title.map((t, i) => (
        <text
          key={i}
          x={pad}
          y={pad + titleSize * (0.85 + i * 1.2)}
          style={{ fontFamily: serif }}
          fontSize={titleSize}
          fontWeight={700}
          fill={c.ink}
        >
          {t}
        </text>
      ))}
      <g style={{ fontFamily: sans }} fontSize={labelSize}>
        {model.kind === "classes" &&
          model.rows.map((r, i) => (
            <g key={i} transform={`translate(${pad + (i % (model.rowColumns ?? 1)) * (model.columnWidth ?? 0)},${top + Math.floor(i / (model.rowColumns ?? 1)) * 17 * k})`}>
              <rect width={14 * k} height={10 * k} fill={paint(r.color)} stroke={c.panelBorder} strokeWidth={0.5 * k} />
              <text x={21 * k} y={10 * k} fill={r.muted ? c.muted : c.ink}>
                {r.label}
              </text>
            </g>
          ))}
        {model.kind === "sizes" && (
          <g transform={`translate(${pad + model.maxR},${top})`}>
            {model.sizes.map((s, i) => {
              const cy = 2 * model.maxR - s.r;
              const ty = cy - s.r;
              return (
                <g key={i}>
                  <circle cy={cy} r={s.r} fill={model.color} fillOpacity={0.18} stroke={c.muted} strokeWidth={0.8 * k} />
                  <line x1={0} y1={ty} x2={model.maxR + 6 * k} y2={ty} stroke={c.muted} strokeWidth={0.5 * k} strokeDasharray={`${1.5 * k} ${1.5 * k}`} />
                  <text x={model.maxR + 9 * k} y={ty + labelSize * 0.35} fill={c.ink}>
                    {s.label}
                  </text>
                </g>
              );
            })}
          </g>
        )}
        {model.kind === "sizes" && model.signs.map((item, i) => {
          const y = top + (model.sizes.length ? 2 * model.maxR + 7 * k : 0) + (i * 16 + 6) * k;
          return <g key={item.mark}>
            <circle cx={pad + 5 * k} cy={y} r={(item.mark === "zero" ? 3 : 4.5) * k}
              fill={item.mark === "filled" ? model.color : "none"} stroke={c.ink}
              strokeDasharray={item.mark === "negative" ? `${2.5 * k} ${1.5 * k}` : undefined} strokeWidth={1.1 * k} />
            <text x={pad + 17 * k} y={y + 4 * k} fill={c.ink}>{item.label}</text>
          </g>;
        })}
        {model.kind === "symbols" &&
          model.rows.map((r, i) => (
            <g key={i} transform={`translate(${pad},${top + i * model.rowH})`}>
              <circle cx={r.r} cy={model.rowH / 2 - 2 * k} r={r.r} fill={r.color} stroke={c.paper} strokeWidth={0.7 * k} />
              <text x={2 * r.r + 7 * k} y={model.rowH / 2 - 2 * k + labelSize * 0.35} fill={c.ink}>
                {r.label}
              </text>
            </g>
          ))}
      </g>
    </g>
  );
}
