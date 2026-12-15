/**
 * Turn the AI designer's answer into a map spec. Every value is clamped to what the
 * renderer accepts, anything the customer fixed (their title, look, fonts, research
 * wording) is kept from the base, and the data columns, sources and dates are never
 * the designer's to change.
 */
import { parseMapSpec, type CanvasPoint, type DesignLock, type Fiction, type MapSpec, type Decision } from "@/lib/mapspec/schema";
import { paletteKind } from "@/lib/cartography/palettes";
import { isHex } from "@/lib/cartography/color";
import type { Design } from "./schema";

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
const text = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);
const opt = (s: string, max = 200) => text(s, max) || undefined;
const hex = (s: string) => (isHex(s.trim()) ? s.trim().toLowerCase() : undefined);

function pts(list: { x: number; y: number }[], min: number, max: number): CanvasPoint[] | null {
  const out = list.slice(0, max).map((p) => ({ x: clamp(p.x, -5, 105), y: clamp(p.y, -5, 105) }));
  return out.length >= min ? out : null;
}

function fiction(f: NonNullable<Design["fiction"]>): Fiction | undefined {
  const name = (s: string) => opt(s, 60);
  const lands = f.lands.slice(0, 14).flatMap((l) => {
    const outline = pts(l.outline, 3, 60);
    return outline ? [{ name: name(l.name), outline, roughness: clamp(l.roughness, 0, 1) }] : [];
  });
  if (!lands.length) return undefined;
  const at = (p: { x: number; y: number }) => ({ x: clamp(p.x, -5, 105), y: clamp(p.y, -5, 105) });
  return {
    seed: Math.round(clamp(f.seed, 0, 2 ** 31)),
    aspect: clamp(f.aspect, 0.4, 2.5),
    scaleLabel: opt(f.scaleLabel, 40),
    lands,
    lakes: f.lakes.slice(0, 10).flatMap((l) => { const o = pts(l.outline, 3, 30); return o ? [{ name: name(l.name), outline: o }] : []; }),
    rivers: f.rivers.slice(0, 12).flatMap((r) => { const p = pts(r.path, 2, 30); return p ? [{ name: name(r.name), path: p }] : []; }),
    mountains: f.mountains.slice(0, 12).flatMap((m) => { const p = pts(m.path, 1, 20); return p ? [{ name: name(m.name), path: p, height: clamp(m.height, 0, 1) }] : []; }),
    forests: f.forests.slice(0, 12).flatMap((w) => { const o = pts(w.outline, 3, 24); return o ? [{ name: name(w.name), outline: o }] : []; }),
    borders: f.borders.slice(0, 10).flatMap((b) => { const p = pts(b.path, 2, 30); return p ? [{ path: p }] : []; }),
    areas: f.areas.slice(0, 16).flatMap((a) => (text(a.name, 60) ? [{ name: text(a.name, 60), at: at(a.at), kind: a.kind }] : [])),
    places: f.places.slice(0, 40).map((p) => ({ name: text(p.name, 60), at: at(p.at), kind: p.kind })),
    routes: f.routes.slice(0, 10).flatMap((r) => { const p = pts(r.path, 2, 30); return p ? [{ name: name(r.name), path: p, kind: r.kind }] : []; }),
  };
}

function art(a: Design["art"]): MapSpec["art"] {
  const ramp = a.ramp.map(hex).filter((c): c is string => Boolean(c)).slice(0, 9);
  const notes = a.notes.slice(0, 6).flatMap((n) => {
    const t = text(n.text, 160);
    if (!t) return [];
    const place = opt(n.place, 100);
    return [place ? { text: t, place } : { text: t, x: clamp(n.x < 0 ? 50 : n.x, 0, 100), y: clamp(n.y < 0 ? 50 : n.y, 0, 100) }];
  });
  return {
    ramp: ramp.length >= 2 ? ramp : undefined,
    accent: hex(a.accent),
    paper: hex(a.paper),
    land: hex(a.land),
    water: hex(a.water),
    border: hex(a.border),
    ink: hex(a.ink),
    emphasis: a.emphasis.map((e) => text(e, 100)).filter(Boolean).slice(0, 12),
    annotations: notes,
    finish: a.finish,
    frame: a.frame,
    compass: a.compass,
    labelDensity: a.labelDensity,
    missing: a.missing,
  };
}

/** An invented world is drawn to cover the frame: keep its shape close to the page's. */
function fitAspect(f: Fiction | undefined, orientation: MapSpec["page"]["orientation"]): Fiction | undefined {
  if (!f) return f;
  const page = orientation === "portrait" ? 0.75 : 1.4;
  return Math.abs(Math.log(f.aspect / page)) > 0.3 ? { ...f, aspect: page } : f;
}

/** The designer's reasons, as decision-log entries. */
export function reasonsOf(d: Design): Decision[] {
  return d.reasons.slice(0, 8).flatMap((r) => (r.because.trim() ? [{
    rule: "AI", topic: text(r.topic, 40) || "Design", choice: text(r.choice, 120), because: text(r.because, 400), by: "ai" as const,
  }] : []));
}

/** The designer's map, layered onto a complete spec, with the customer's choices kept. */
export function applyDesign(base: MapSpec, d: Design, locks: DesignLock[]): MapSpec {
  const locked = new Set(locks);
  const words = !locked.has("words");
  const fictional = d.mapType === "fictional";
  const next: MapSpec = {
    ...base,
    title: !locked.has("title") && words ? text(d.title, 160) || base.title : base.title,
    subtitle: words ? opt(d.subtitle, 240) : base.subtitle,
    caption: words ? opt(d.caption, 600) : base.caption,
    mapType: locked.has("mapType") ? base.mapType : d.mapType,
    style: locked.has("style") ? base.style : d.style,
    geography: locked.has("geography") || fictional
      ? base.geography
      : { ...base.geography, level: d.level, region: text(d.region, 80) || base.geography.region },
    data: {
      ...base.data,
      // A value column's legend title comes from the data, never from the designer.
      valueLabel: base.data.valueField || !words ? base.data.valueLabel : opt(d.valueLabel, 120) ?? base.data.valueLabel,
    },
    symbology: locked.has("palette") ? base.symbology : {
      ...base.symbology,
      palette: d.palette,
      paletteKind: paletteKind(d.palette),
      reverse: d.reversePalette,
      classes: Math.round(clamp(d.classes, 2, 7)),
      classification: d.classification,
    },
    furniture: locked.has("furniture") ? base.furniture : { ...base.furniture, ...d.furniture },
    page: {
      ...base.page,
      orientation: d.orientation,
      layout: locked.has("layout") ? base.page.layout : d.layout,
    },
    typography: locked.has("fonts") ? base.typography : { ...base.typography, title: d.titleFont, text: d.textFont },
    art: art(d.art),
    fiction: fictional ? fitAspect(d.fiction ? fiction(d.fiction) ?? base.fiction : base.fiction, d.orientation) : undefined,
    notes: [d.story, ...d.reasons.map((r) => r.because)].map((t) => t.trim()).filter(Boolean).join(" ").slice(0, 1200) || base.notes,
  };
  if (locked.has("palette")) next.art = { ...next.art, ramp: base.art?.ramp, accent: base.art?.accent ?? next.art?.accent };
  if (next.caption) next.furniture = { ...next.furniture, caption: true };
  const parsed = parseMapSpec(next);
  // parseMapSpec falls back to defaults on input it can't read; keep the base then.
  return parsed.title === "Untitled Map" && base.title !== "Untitled Map" ? base : parsed;
}

/**
 * After the checks: the customer's choices, the data and the sources come back from
 * the base exactly, whatever the designer or the checks did to them.
 */
export function pinLocked(spec: MapSpec, base: MapSpec, locks: DesignLock[]): MapSpec {
  const locked = new Set(locks);
  const pinned: MapSpec = {
    ...spec,
    source: base.source,
    dataSource: base.dataSource,
    dataDate: base.dataDate,
    research: base.research,
    branding: base.branding,
    placeCorrections: base.placeCorrections,
    coordinateCorrections: base.coordinateCorrections,
    data: { ...spec.data, nameField: base.data.nameField, valueField: base.data.valueField, categoryField: base.data.categoryField, latField: base.data.latField, lonField: base.data.lonField, units: base.data.units, valueFormat: base.data.valueFormat, illustrative: base.data.illustrative },
    page: { ...spec.page, size: base.page.size, destination: base.page.destination },
    typography: { ...spec.typography, scale: base.typography.scale },
  };
  if (locked.has("title")) pinned.title = base.title;
  if (locked.has("words")) Object.assign(pinned, { title: base.title, subtitle: base.subtitle, caption: base.caption, data: { ...pinned.data, valueLabel: base.data.valueLabel } });
  if (locked.has("style")) pinned.style = base.style;
  if (locked.has("palette")) pinned.symbology = base.symbology;
  if (locked.has("fonts")) pinned.typography = base.typography;
  if (locked.has("layout")) pinned.page = { ...pinned.page, layout: base.page.layout };
  if (locked.has("mapType")) pinned.mapType = base.mapType;
  if (locked.has("geography")) pinned.geography = base.geography;
  if (locked.has("furniture")) pinned.furniture = base.furniture;
  // Decisions the customer or the research made stay in the log.
  const kept = (base.decisions ?? []).filter((x) => x.rule.startsWith("U") || x.topic === "Research");
  pinned.decisions = [...(spec.decisions ?? []).filter((x) => !kept.some((k) => k.topic === x.topic && x.by !== "check")), ...kept];
  return parseMapSpec(pinned);
}

/** A spec read back as a design, so a review starts from exactly what was drawn. */
export function designOf(spec: MapSpec): Design {
  const a = spec.art ?? {};
  const f = spec.fiction;
  return {
    story: (spec.notes ?? "").split(/(?<=[.!?])\s+/)[0] ?? "",
    title: spec.title,
    subtitle: spec.subtitle ?? "",
    caption: spec.caption ?? "",
    valueLabel: spec.data.valueField ? "" : spec.data.valueLabel ?? "",
    mapType: spec.mapType,
    style: spec.style,
    level: spec.geography.level,
    region: spec.geography.region ?? "",
    palette: spec.symbology.palette,
    reversePalette: spec.symbology.reverse,
    classes: spec.symbology.classes,
    classification: spec.symbology.classification,
    orientation: spec.page.orientation,
    layout: spec.page.layout,
    titleFont: spec.typography.title as Design["titleFont"],
    textFont: spec.typography.text as Design["textFont"],
    furniture: {
      legend: spec.furniture.legend, scalebar: spec.furniture.scalebar, north_arrow: spec.furniture.north_arrow,
      graticule: spec.furniture.graticule, labels: spec.furniture.labels, caption: spec.furniture.caption,
    },
    art: {
      ramp: a.ramp ?? [], accent: a.accent ?? "", paper: a.paper ?? "", land: a.land ?? "", water: a.water ?? "", border: a.border ?? "", ink: a.ink ?? "",
      emphasis: a.emphasis ?? [],
      notes: (a.annotations ?? []).map((n) => ({ text: n.text, place: n.place ?? "", x: n.x ?? -1, y: n.y ?? -1 })),
      finish: a.finish ?? "clean", frame: a.frame ?? "none", compass: a.compass ?? "arrow", labelDensity: a.labelDensity ?? "normal", missing: a.missing ?? "hatch",
    },
    fiction: f ? {
      aspect: f.aspect, scaleLabel: f.scaleLabel ?? "", seed: f.seed,
      lands: f.lands.map((l) => ({ name: l.name ?? "", outline: l.outline, roughness: l.roughness })),
      lakes: f.lakes.map((l) => ({ name: l.name ?? "", outline: l.outline })),
      rivers: f.rivers.map((r) => ({ name: r.name ?? "", path: r.path })),
      mountains: f.mountains.map((m) => ({ name: m.name ?? "", path: m.path, height: m.height })),
      forests: f.forests.map((w) => ({ name: w.name ?? "", outline: w.outline })),
      borders: f.borders,
      areas: f.areas,
      places: f.places,
      routes: f.routes.map((r) => ({ name: r.name ?? "", path: r.path, kind: r.kind })),
    } : null,
    reasons: [],
  };
}
