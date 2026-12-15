import type { ReactNode } from "react";
import { DEFAULT_MAP_FONT, type MapSpec, type MapStyle } from "@/lib/mapspec/schema";
import { placeCallouts, wrapLines, type Callout } from "@/lib/cartography/callouts";
import { handWarp, placeKey, warpPath } from "@/lib/cartography/art";
import { isDark, mixLab } from "@/lib/cartography/color";
import { drawFiction, onLand, toPx, type FictionGeometry, type P, type Rect } from "@/lib/fiction/draw";
import { CalloutMarks, CompassRose, FrameMarks, GrainPattern, WaterLines, type FrameKind } from "./ArtLayers";

/** Base colours for invented maps, per look. White grounds, blue water, no parchment. */
const LOOKS: Record<MapStyle, { paper: string; water: string; land: string; ink: string }> = {
  editorial: { paper: "#ffffff", water: "#e1edf4", land: "#f6f8f5", ink: "#1f2a27" },
  minimal: { paper: "#ffffff", water: "#edf3f6", land: "#ffffff", ink: "#2a3330" },
  atlas: { paper: "#ffffff", water: "#bcdcee", land: "#eef4e8", ink: "#22312c" },
  classic: { paper: "#ffffff", water: "#cfe5f2", land: "#f3f6f1", ink: "#26302c" },
  night: { paper: "#0b1412", water: "#0d1c27", land: "#1a2824", ink: "#e9efe9" },
  dots: { paper: "#ffffff", water: "#e8eff1", land: "#e2e8e5", ink: "#26302c" },
};

export const FICTION_FONTS = { title: "Cinzel", text: "EB Garamond" };

type Label = { x: number; y: number; lines: string[]; size: number; anchor: "start" | "middle" | "end"; fill: string; serif: boolean; italic?: boolean; weight?: number; spacing?: number; caps?: boolean };

const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const glyphW = (text: string, size: number, spacing = 0, caps = false) => text.length * size * ((caps ? 0.64 : 0.52) + spacing);

function labelBox(l: Label): Rect {
  const w = Math.max(...l.lines.map((t) => glyphW(t, l.size, l.spacing, l.caps)));
  const x = l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - w : l.x - w / 2;
  return { x, y: l.y - l.size * 0.85, w, h: l.lines.length * l.size * 1.15 };
}

function wrap(text: string, max: number, lines = 2): string[] {
  return text.length <= max ? [text] : wrapLines(text, max, lines);
}

export function buildFiction(spec: MapSpec, W: number, H: number) {
  const k = Math.max(0.4, Math.min(2, Math.min(W, H) / 600));
  const fiction = spec.fiction!;
  const A = spec.art ?? {};
  const look = LOOKS[spec.style] ?? LOOKS.editorial;
  const paper = A.paper ?? look.paper;
  const ink = A.ink ?? (isDark(paper) === isDark(look.paper) ? look.ink : isDark(paper) ? "#eef1ee" : "#1f2a27");
  const dark = isDark(paper);
  const water = A.water ?? (isDark(paper) === isDark(look.paper) ? look.water : mixLab(paper, "#2a6f97", dark ? 0.3 : 0.16));
  const land = A.land ?? (isDark(paper) === isDark(look.paper) ? look.land : mixLab(paper, ink, 0.08));
  const accent = A.accent ?? (dark ? "#d9a05b" : "#8b2e26");
  const colors = {
    paper, ink, water, land, accent, dark,
    muted: mixLab(ink, paper, 0.38),
    forest: mixLab(land, dark ? "#5e9c7d" : "#2f6b4f", dark ? 0.22 : 0.13),
    tree: mixLab(ink, dark ? "#7fbf9f" : "#2f6b4f", 0.35),
    river: mixLab(water, dark ? "#6fb3dc" : "#1f5f8b", dark ? 0.6 : 0.5),
    waterText: mixLab(water, dark ? "#9fd0ee" : "#1d4f73", 0.8),
  };

  // ── Page layout: title above, credit below, the world in between ──
  const destination = spec.page.destination;
  const social = destination === "social";
  const margin = (social ? 35 : destination ? 29 : 24) * k;
  const textScale = (spec.typography?.scale === "large" ? 1.2 : 1) * (social ? 1.4 : 1);
  const f = spec.furniture;
  const b = spec.branding;
  const titleSize = (social ? 40 : 30) * k * textScale;
  const subtitleSize = 13 * k * textScale;
  const logoSize = b.logoDataUrl ? 46 * k : 0;
  const titleMax = Math.max(12, Math.floor((W - 2 * margin - (logoSize ? 2 * (logoSize + 14 * k) : 0)) / (titleSize * 0.6)));
  const header: { text: string; y: number; size: number; kind: "title" | "subtitle" | "org" }[] = [];
  let cursor = 0;
  if (f.title && spec.title) {
    wrap(spec.title, titleMax).forEach((t, i) => {
      cursor += i === 0 ? titleSize * 0.82 : titleSize * 1.1;
      header.push({ text: t, y: cursor, size: titleSize, kind: "title" });
    });
  }
  if (f.title && spec.subtitle) {
    for (const line of wrap(spec.subtitle, Math.floor((W - 2 * margin) / (subtitleSize * 0.52)))) {
      cursor += subtitleSize * 1.4;
      header.push({ text: line, y: cursor, size: subtitleSize, kind: "subtitle" });
    }
  }
  if (f.title && b.organisation) {
    cursor += 11 * k * textScale * 1.45;
    header.push({ text: b.organisation, y: cursor, size: 11 * k * textScale, kind: "org" });
  }
  const headerH = Math.max(cursor ? cursor + 14 * k : 0, logoSize ? logoSize + 10 * k : 0);

  const footSize = 11.5 * k * textScale;
  const footChars = Math.floor((W - 2 * margin) / (footSize * 0.52));
  const footer: { text: string; muted?: boolean }[] = [];
  if (f.caption && spec.caption) wrapLines(spec.caption, footChars, 2).forEach((text) => footer.push({ text }));
  if (b.notes) wrapLines(b.notes, footChars, 3).forEach((text) => footer.push({ text }));
  if (f.source) footer.push({ text: "An invented map · Made with CartoMapper", muted: true });
  const footLine = footSize * 1.35;
  const footerH = footer.length ? 10 * k + footer.length * footLine : 0;

  const frameKind: FrameKind = (A.frame ?? "ornate") as FrameKind;
  const outset = frameKind === "ornate" ? 9 * k : frameKind === "double" ? 4 * k : 0;
  const frame: Rect = {
    x: margin + outset,
    y: margin + headerH + outset,
    w: W - 2 * margin - 2 * outset,
    h: H - 2 * margin - headerH - footerH - 2 * outset,
  };

  const g = drawFiction(fiction, frame, k);
  const finish = A.finish ?? "engraved";
  const wobble = finish === "hand" ? handWarp(k, fiction.seed) : null;
  const wob = (d: string) => (wobble ? warpPath(d, wobble, 3 * k) : d);

  // ── Furniture: compass and scale in the corners with the most open sea ──
  const placed: Rect[] = [];
  const openness = (r: Rect) => {
    let sea = 0;
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) sea += onLand(g, [r.x + ((i + 0.5) * r.w) / 5, r.y + ((j + 0.5) * r.h) / 5]) ? 0 : 1;
    return sea;
  };
  const corner = (w: number, h: number, c: string, pad = 10 * k): Rect => ({
    x: c[1] === "l" ? frame.x + pad : frame.x + frame.w - pad - w,
    y: c[0] === "t" ? frame.y + pad : frame.y + frame.h - pad - h,
    w,
    h,
  });
  const compassKind = A.compass ?? "rose";
  let compassRect: Rect | null = null;
  let compassCorner = "";
  if (compassKind !== "none" && f.north_arrow !== false) {
    const [w, h] = compassKind === "rose" ? [50 * k, 62 * k] : [18 * k, 30 * k];
    const best = ["tr", "tl", "br", "bl"].map((c) => ({ c, r: corner(w, h, c), s: openness(corner(w, h, c)) })).sort((a, c) => c.s - a.s)[0];
    compassRect = best.r;
    compassCorner = best.c;
    placed.push(compassRect);
  }
  let scale: { x: number; y: number; w: number; label: string } | null = null;
  if (fiction.scaleLabel?.trim()) {
    const w = Math.min(120 * k, frame.w * 0.18);
    const label = fiction.scaleLabel.trim();
    const box = { w: w + glyphW(label, 9 * k) / 2 + 16 * k, h: 26 * k };
    const best = ["br", "bl", "tr", "tl"].filter((c) => c !== compassCorner)
      .map((c) => ({ r: corner(box.w, box.h, c, 8 * k), s: openness(corner(box.w, box.h, c, 8 * k)) }))
      .sort((a, c) => c.s - a.s)[0];
    scale = { x: best.r.x + 8 * k, y: best.r.y + 16 * k, w, label };
    placed.push(best.r);
  }

  // ── Labels: regions and seas first, then places, then features ──
  const labels: Label[] = [];
  const innerFrame: Rect = { x: frame.x + 4 * k, y: frame.y + 4 * k, w: frame.w - 8 * k, h: frame.h - 8 * k };
  const fits = (r: Rect) =>
    r.x >= innerFrame.x && r.y >= innerFrame.y && r.x + r.w <= innerFrame.x + innerFrame.w && r.y + r.h <= innerFrame.y + innerFrame.h && !placed.some((p) => hit(p, r));
  const tryPlace = (l: Label): boolean => {
    const box = labelBox(l);
    if (!fits(box)) return false;
    placed.push(box);
    labels.push(l);
    return true;
  };
  const S = k * textScale;
  const areaStyle: Record<string, Omit<Label, "x" | "y" | "lines" | "anchor">> = {
    realm: { size: 17 * S, fill: ink, serif: true, weight: 700, spacing: 0.16, caps: true },
    region: { size: 11.5 * S, fill: colors.muted, serif: true, weight: 600, spacing: 0.14, caps: true },
    ocean: { size: 16 * S, fill: colors.waterText, serif: true, italic: true, spacing: 0.18 },
    sea: { size: 12.5 * S, fill: colors.waterText, serif: true, italic: true, spacing: 0.12 },
    bay: { size: 10.5 * S, fill: colors.waterText, serif: true, italic: true, spacing: 0.06 },
    strait: { size: 10 * S, fill: colors.waterText, serif: true, italic: true, spacing: 0.06 },
    desert: { size: 11 * S, fill: colors.muted, serif: true, italic: true, spacing: 0.12 },
    marsh: { size: 10.5 * S, fill: colors.muted, serif: true, italic: true, spacing: 0.1 },
    plain: { size: 10.5 * S, fill: colors.muted, serif: true, italic: true, spacing: 0.1 },
    isle: { size: 10 * S, fill: ink, serif: true, weight: 600, spacing: 0.1, caps: true },
  };
  const areaOrder = ["realm", "ocean", "sea", "region", "isle", "desert", "marsh", "plain", "bay", "strait"];
  const misses: string[] = [];
  for (const a of [...g.areas].sort((x, y) => areaOrder.indexOf(x.kind) - areaOrder.indexOf(y.kind))) {
    const st = areaStyle[a.kind] ?? areaStyle.region;
    const text = st.caps ? a.name.toUpperCase() : a.name;
    const lines = wrap(text, a.kind === "realm" || a.kind === "ocean" ? 16 : 20);
    let ok = false;
    for (const dy of [0, 1, -1, 2, -2]) {
      const y = a.at[1] - ((lines.length - 1) * st.size * 1.15) / 2 + st.size * 0.35 + dy * st.size * 0.9;
      if (tryPlace({ ...st, x: a.at[0], y, lines, anchor: "middle" })) {
        ok = true;
        break;
      }
    }
    if (!ok) misses.push(`The name "${a.name}" found no room; move it or shorten it.`);
  }

  const marks: Rect[] = g.places.map((p) => ({ x: p.at[0] - 4.5 * k, y: p.at[1] - 5 * k, w: 9 * k, h: 9 * k }));
  placed.push(...marks);
  const placeStyle = (kind: string): Omit<Label, "x" | "y" | "lines" | "anchor"> =>
    kind === "city" ? { size: 12.5 * S, fill: ink, serif: false, weight: 700 }
      : kind === "town" ? { size: 11 * S, fill: ink, serif: false, weight: 600 }
        : kind === "village" ? { size: 10 * S, fill: ink, serif: false }
          : kind === "treasure" ? { size: 11 * S, fill: accent, serif: false, italic: true, weight: 700 }
            : kind === "shipwreck" ? { size: 10 * S, fill: colors.waterText, serif: false, italic: true }
              : { size: 10 * S, fill: ink, serif: false, italic: true, weight: 600 };
  const rank = ["city", "treasure", "castle", "town", "port", "temple", "tower", "lighthouse", "ruin", "village"];
  const byRank = [...g.places].sort((a, c) => (rank.indexOf(a.kind) + 1 || 99) - (rank.indexOf(c.kind) + 1 || 99));
  for (const p of byRank) {
    if (!p.name.trim()) continue;
    const st = placeStyle(p.kind);
    const gap = 6.5 * k;
    const [x, y] = p.at;
    const options: Label[] = [
      { ...st, x: x + gap, y: y + st.size * 0.35, lines: [p.name], anchor: "start" },
      { ...st, x: x - gap, y: y + st.size * 0.35, lines: [p.name], anchor: "end" },
      { ...st, x, y: y - gap - 1 * k, lines: [p.name], anchor: "middle" },
      { ...st, x, y: y + gap + st.size * 0.8, lines: [p.name], anchor: "middle" },
    ];
    if (!options.some(tryPlace)) misses.push(`The label "${p.name}" found no room near its mark.`);
  }

  const feature = (name: string | undefined, at: P, st: Omit<Label, "x" | "y" | "lines" | "anchor">) => {
    if (!name?.trim()) return;
    const lines = wrap(st.caps ? name.toUpperCase() : name, 18);
    for (const [dx, dy] of [[0, 0], [0, 1.2], [0, -1.2], [1.5, 0], [-1.5, 0]]) {
      if (tryPlace({ ...st, x: at[0] + dx * st.size * 2, y: at[1] + dy * st.size, lines, anchor: "middle" })) return;
    }
    misses.push(`The name "${name}" found no room.`);
  };
  for (const r of g.ranges) feature(r.name, r.at, { size: 10 * S, fill: colors.muted, serif: false, italic: true, spacing: 0.08 });
  for (const fo of g.forests) feature(fo.name, fo.at, { size: 10 * S, fill: colors.tree, serif: false, italic: true, weight: 600, spacing: 0.04 });
  for (const l of g.lakes) {
    const c = l.poly.reduce((acc, p) => [acc[0] + p[0] / l.poly.length, acc[1] + p[1] / l.poly.length], [0, 0] as P);
    feature(l.name, c, { size: 9.5 * S, fill: colors.waterText, serif: false, italic: true });
  }
  // River names sit beside the water, on whichever side has room.
  for (const r of g.rivers) {
    if (!r.name?.trim()) continue;
    const st = { size: 9.5 * S, fill: colors.waterText, serif: false, italic: true };
    const [nx, ny] = [-r.dir[1], r.dir[0]];
    const done = [1, -1].some((side) => {
      const x = r.mid[0] + nx * side * 7 * k;
      const y = r.mid[1] + ny * side * 7 * k + st.size * 0.35;
      return tryPlace({ ...st, x, y, lines: [r.name!], anchor: nx * side >= 0 ? "start" : "end" });
    });
    if (!done) misses.push(`The river name "${r.name}" found no room.`);
  }
  for (const r of g.routes) feature(r.name, r.end, { size: 9.5 * S, fill: r.kind === "road" ? ink : accent, serif: false, italic: true });
  // Named lands without an area label of their own get one at their middle.
  const areaNames = g.areas.map((a) => placeKey(a.name));
  for (const l of g.lands) {
    const key = placeKey(l.name);
    if (!key || areaNames.some((a) => a.includes(key) || key.includes(a))) continue;
    const xs = l.poly.map((p) => p[0]);
    const ys = l.poly.map((p) => p[1]);
    const small = Math.max(...xs) - Math.min(...xs) < 90 * k;
    const c: P = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    feature(l.name, small ? [c[0], Math.max(...ys) + 9 * k] : c, small ? areaStyle.isle : areaStyle.region);
  }

  // Notes pinned to a named place, or to a point on the canvas.
  let callouts: Callout[] = [];
  if (A.annotations?.length) {
    const items: { anchor: [number, number]; text: string; anchorR?: number }[] = [];
    for (const note of A.annotations) {
      const target = note.place ? placeKey(note.place) : "";
      const named = target
        ? g.places.find((p) => placeKey(p.name) === target)?.at ?? g.areas.find((a) => placeKey(a.name) === target)?.at
        : undefined;
      const at = named ?? (note.x !== undefined && note.y !== undefined ? toPx(g.fit, { x: note.x, y: note.y }) : undefined);
      if (at) items.push({ anchor: [at[0], at[1]], text: note.text, anchorR: 4 * k });
      else misses.push(`Annotation "${note.text}" has no place or point on the map.`);
    }
    const res = placeCallouts(items, { frame, obstacles: placed, circles: [], size: 10 * S, k, maxChars: 24 });
    callouts = res.placed;
    res.dropped.forEach((t) => misses.push(`Annotation "${t}" found no free space.`));
  }

  // Clear the woods and peaks under every label, so names never sit on drawings.
  const clear = labels.map(labelBox).map((r) => ({ x: r.x - 2 * k, y: r.y - 2 * k, w: r.w + 4 * k, h: r.h + 4 * k }));
  const free = (r: Rect) => !clear.some((c2) => hit(c2, r));
  g.forests = g.forests.map((fo) => ({ ...fo, trees: fo.trees.filter((t) => free({ x: t.x - t.r, y: t.y - 1.8 * t.r, w: 2 * t.r, h: 1.9 * t.r })) }));
  g.peaks = g.peaks.filter((p) => free({ x: p.x - p.w / 2, y: p.y - p.h, w: p.w, h: p.h }));

  return {
    k, W, H, margin, frame, frameKind, finish, colors, header, footer, footSize, footLine, logoSize,
    headerTop: margin, footerTop: frame.y + frame.h + outset,
    geometry: { ...g, coast: wob(g.coast), lands: g.lands.map((l) => ({ ...l, d: wob(l.d) })), borders: g.borders.map(wob), routes: g.routes.map((r) => ({ ...r, d: wob(r.d) })) } as FictionGeometry,
    labels, callouts, compassRect, compassKind, scale, misses,
  };
}

export type FictionModel = ReturnType<typeof buildFiction>;

function Peaks({ g, k, ink, land }: { g: FictionGeometry; k: number; ink: string; land: string }) {
  return (
    <g strokeLinejoin="round" strokeLinecap="round">
      {g.peaks.map((p, i) => {
        const apex: P = [p.x + p.lean * p.w, p.y - p.h];
        const left: P = [p.x - p.w / 2, p.y];
        const right: P = [p.x + p.w / 2, p.y];
        const hatch: ReactNode[] = [];
        for (let j = 1; j <= 3; j++) {
          const t = j / 4.2;
          const sx = apex[0] + (right[0] - apex[0]) * t;
          const sy = apex[1] + (right[1] - apex[1]) * t;
          hatch.push(<line key={j} x1={sx} y1={sy} x2={sx - p.w * 0.16} y2={sy + p.h * 0.34} stroke={ink} strokeWidth={0.45 * k} />);
        }
        return (
          <g key={i}>
            <path d={`M${left[0]},${left[1]}L${apex[0]},${apex[1]}L${right[0]},${right[1]}Z`} fill={land} stroke="none" />
            <path d={`M${left[0]},${left[1]}L${apex[0]},${apex[1]}L${right[0]},${right[1]}`} fill="none" stroke={ink} strokeWidth={0.9 * k} />
            {hatch}
          </g>
        );
      })}
    </g>
  );
}

function Trees({ g, k, ink, land }: { g: FictionGeometry; k: number; ink: string; land: string }) {
  return (
    <g strokeLinejoin="round">
      {g.forests.flatMap((f, fi) =>
        f.trees.map((t, i) =>
          t.conifer ? (
            <path key={`${fi}-${i}`} d={`M${t.x},${t.y - t.r * 1.7}L${t.x + t.r * 0.8},${t.y}L${t.x - t.r * 0.8},${t.y}Z`} fill={land} stroke={ink} strokeWidth={0.6 * k} />
          ) : (
            <g key={`${fi}-${i}`}>
              <line x1={t.x} y1={t.y} x2={t.x} y2={t.y - t.r * 0.6} stroke={ink} strokeWidth={0.6 * k} />
              <circle cx={t.x} cy={t.y - t.r * 1.15} r={t.r * 0.72} fill={land} stroke={ink} strokeWidth={0.6 * k} />
            </g>
          ),
        ),
      )}
    </g>
  );
}

/** A small drawn mark for each kind of place. */
function PlaceMark({ kind, x, y, k, ink, paper, accent }: { kind: string; x: number; y: number; k: number; ink: string; paper: string; accent: string }) {
  const s = k;
  const line = { stroke: ink, strokeWidth: 0.9 * s, fill: "none", strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (kind) {
    case "city":
      return <g><circle cx={x} cy={y} r={3.4 * s} fill={paper} stroke={ink} strokeWidth={1 * s} /><circle cx={x} cy={y} r={1.6 * s} fill={ink} /></g>;
    case "town":
      return <circle cx={x} cy={y} r={2.5 * s} fill={ink} stroke={paper} strokeWidth={0.7 * s} />;
    case "village":
      return <circle cx={x} cy={y} r={1.7 * s} fill={paper} stroke={ink} strokeWidth={0.8 * s} />;
    case "castle":
      return (
        <g>
          <rect x={x - 3.6 * s} y={y - 2.6 * s} width={7.2 * s} height={5 * s} fill={paper} stroke={ink} strokeWidth={0.8 * s} />
          {[-3.6, -0.7, 2.2].map((dx) => <rect key={dx} x={x + dx * s} y={y - 4 * s} width={1.4 * s} height={1.5 * s} fill={ink} />)}
          <path d={`M${x - 0.9 * s},${y + 2.4 * s}L${x - 0.9 * s},${y + 0.4 * s}Q${x},${y - 0.6 * s} ${x + 0.9 * s},${y + 0.4 * s}L${x + 0.9 * s},${y + 2.4 * s}`} fill={ink} />
        </g>
      );
    case "tower":
      return <g><rect x={x - 1.5 * s} y={y - 4 * s} width={3 * s} height={6.5 * s} fill={paper} stroke={ink} strokeWidth={0.8 * s} /><path d={`M${x - 2.2 * s},${y - 4 * s}L${x},${y - 7 * s}L${x + 2.2 * s},${y - 4 * s}Z`} fill={ink} /></g>;
    case "ruin":
      return <g><rect x={x - 3 * s} y={y - 3.5 * s} width={1.3 * s} height={5.5 * s} fill={paper} stroke={ink} strokeWidth={0.7 * s} /><rect x={x + 1.6 * s} y={y - 1.5 * s} width={1.3 * s} height={3.5 * s} fill={paper} stroke={ink} strokeWidth={0.7 * s} /><path d={`M${x - 4 * s},${y + 2 * s}L${x + 4 * s},${y + 2 * s}`} {...line} /></g>;
    case "temple":
      return <g><path d={`M${x - 4 * s},${y - 1.6 * s}L${x},${y - 4.6 * s}L${x + 4 * s},${y - 1.6 * s}Z`} fill={ink} /><rect x={x - 3.2 * s} y={y - 1.6 * s} width={6.4 * s} height={3.8 * s} fill={paper} stroke={ink} strokeWidth={0.7 * s} />{[-1.6, 0, 1.6].map((dx) => <line key={dx} x1={x + dx * s} y1={y - 1.2 * s} x2={x + dx * s} y2={y + 1.8 * s} stroke={ink} strokeWidth={0.6 * s} />)}</g>;
    case "port":
      return <g {...line}><circle cx={x} cy={y - 3.4 * s} r={1 * s} /><path d={`M${x},${y - 2.4 * s}L${x},${y + 2.6 * s}M${x - 2 * s},${y - 1.2 * s}L${x + 2 * s},${y - 1.2 * s}M${x - 3.2 * s},${y + 0.6 * s}Q${x},${y + 4.4 * s} ${x + 3.2 * s},${y + 0.6 * s}`} /></g>;
    case "cave":
      return <path d={`M${x - 3.6 * s},${y + 2 * s}Q${x - 3.6 * s},${y - 3 * s} ${x},${y - 3 * s}Q${x + 3.6 * s},${y - 3 * s} ${x + 3.6 * s},${y + 2 * s}Z`} fill={ink} />;
    case "camp":
      return <g><path d={`M${x - 3.6 * s},${y + 2.2 * s}L${x},${y - 3.6 * s}L${x + 3.6 * s},${y + 2.2 * s}Z`} fill={paper} stroke={ink} strokeWidth={0.8 * s} strokeLinejoin="round" /><path d={`M${x},${y - 0.6 * s}L${x},${y + 2.2 * s}`} {...line} /></g>;
    case "landmark": {
      const pts = Array.from({ length: 10 }, (_, i) => {
        const r = (i % 2 ? 1.6 : 4) * s;
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        return `${x + Math.cos(a) * r},${y + Math.sin(a) * r}`;
      }).join(" ");
      return <polygon points={pts} fill={ink} />;
    }
    case "shipwreck":
      return <g {...line}><path d={`M${x - 4 * s},${y}Q${x},${y + 3.4 * s} ${x + 4 * s},${y}Z`} fill={ink} /><path d={`M${x - 0.6 * s},${y + 0.6 * s}L${x + 1.8 * s},${y - 4.4 * s}M${x + 1.2 * s},${y - 3 * s}L${x - 1.6 * s},${y - 3.6 * s}`} /></g>;
    case "treasure":
      return <path d={`M${x - 3.6 * s},${y - 3.6 * s}L${x + 3.6 * s},${y + 3.6 * s}M${x + 3.6 * s},${y - 3.6 * s}L${x - 3.6 * s},${y + 3.6 * s}`} stroke={accent} strokeWidth={2.2 * s} strokeLinecap="round" fill="none" />;
    case "lighthouse":
      return <g><path d={`M${x - 1.8 * s},${y + 2.4 * s}L${x - 1 * s},${y - 3.4 * s}L${x + 1 * s},${y - 3.4 * s}L${x + 1.8 * s},${y + 2.4 * s}Z`} fill={paper} stroke={ink} strokeWidth={0.7 * s} /><path d={`M${x - 2.4 * s},${y - 4.6 * s}L${x - 4.4 * s},${y - 5.4 * s}M${x + 2.4 * s},${y - 4.6 * s}L${x + 4.4 * s},${y - 5.4 * s}M${x},${y - 5.2 * s}L${x},${y - 7 * s}`} {...line} strokeWidth={0.6 * s} /></g>;
    case "mine":
      return <path d={`M${x - 3 * s},${y - 3 * s}L${x + 3 * s},${y + 3 * s}M${x + 3 * s},${y - 3 * s}L${x - 3 * s},${y + 3 * s}M${x - 4 * s},${y - 1.6 * s}L${x - 1.6 * s},${y - 4 * s}M${x + 4 * s},${y - 1.6 * s}L${x + 1.6 * s},${y - 4 * s}`} {...line} />;
    case "bridge":
      return <path d={`M${x - 4 * s},${y + 1.6 * s}Q${x},${y - 2.6 * s} ${x + 4 * s},${y + 1.6 * s}M${x - 3 * s},${y + 0.4 * s}L${x - 3 * s},${y + 2.4 * s}M${x + 3 * s},${y + 0.4 * s}L${x + 3 * s},${y + 2.4 * s}`} {...line} />;
    default:
      return <circle cx={x} cy={y} r={2.2 * s} fill={ink} />;
  }
}

export function FictionArtwork({ spec, width, height, model: m, className }: { spec: MapSpec; width: number; height: number; model: FictionModel; className?: string }) {
  const { k, frame, colors: c } = m;
  const g = m.geometry;
  const fonts = spec.typography ?? { title: DEFAULT_MAP_FONT, text: DEFAULT_MAP_FONT };
  const serif = `'${fonts.title}', Georgia, serif`;
  const sans = `'${fonts.text}', Georgia, serif`;
  const id = `fx-${Math.round(frame.x)}-${Math.round(frame.y)}-${Math.round(frame.w)}`;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      data-cartomap-ready="true"
      data-fiction="true"
      className={className}
      style={{ fontFamily: sans, display: "block", background: c.paper }}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <clipPath id={`${id}-frame`}>
          <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} />
        </clipPath>
        <clipPath id={`${id}-land`}>
          {g.lands.map((l, i) => <path key={i} d={l.d} />)}
        </clipPath>
        {m.finish === "engraved" && <path id={`${id}-coast`} d={g.coast} />}
        {m.finish === "grain" && <GrainPattern id={`${id}-grain`} k={k} ink={c.ink} seed={spec.fiction?.seed ?? 11} />}
      </defs>
      <rect width={width} height={height} fill={c.paper} />

      <g clipPath={`url(#${id}-frame)`}>
        <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} fill={c.water} />
        {m.finish === "engraved" && <WaterLines href={`#${id}-coast`} k={k} water={c.water} ink={c.ink} rings={6} />}
        {g.lands.map((l, i) => <path key={`l${i}`} d={l.d} fill={c.land} />)}
        {g.forests.map((f, i) => <path key={`f${i}`} d={f.d} fill={c.forest} />)}
        {g.lakes.map((l, i) => <path key={`k${i}`} d={l.d} fill={c.water} stroke={c.river} strokeWidth={0.6 * k} />)}
        <g clipPath={`url(#${id}-land)`}>
          {g.rivers.flatMap((r, i) => r.pieces.map((p, j) => (
            <path key={`r${i}-${j}`} d={p.d} fill="none" stroke={c.river} strokeWidth={p.width} strokeLinecap="round" strokeLinejoin="round" />
          )))}
        </g>
        {g.borders.map((d, i) => (
          <path key={`b${i}`} d={d} fill="none" stroke={c.ink} strokeOpacity={0.6} strokeWidth={0.8 * k} strokeDasharray={`${4 * k} ${2 * k} ${1 * k} ${2 * k}`} />
        ))}
        <path d={g.coast} fill="none" stroke={c.ink} strokeWidth={0.95 * k} strokeLinejoin="round" />
        <Trees g={g} k={k} ink={c.tree} land={c.forest} />
        <Peaks g={g} k={k} ink={c.ink} land={c.land} />
        {g.routes.map((r, i) => (
          <path
            key={`t${i}`}
            d={r.d}
            fill="none"
            stroke={r.kind === "road" ? c.ink : c.accent}
            strokeWidth={(r.kind === "road" ? 1.1 : 1.3) * k}
            strokeDasharray={r.kind === "road" ? undefined : r.kind === "sea" ? `${0.1 * k} ${3.2 * k}` : `${4.2 * k} ${2.6 * k}`}
            strokeLinecap="round"
          />
        ))}
        {g.places.map((p, i) => <PlaceMark key={`p${i}`} kind={p.kind} x={p.at[0]} y={p.at[1]} k={k} ink={c.ink} paper={c.paper} accent={c.accent} />)}
        {m.finish === "grain" && <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} fill={`url(#${id}-grain)`} />}
        {m.labels.map((l, i) => (
          <g key={`n${i}`} fontSize={l.size} fontWeight={l.weight} fontStyle={l.italic ? "italic" : undefined} style={{ fontFamily: l.serif ? serif : sans, letterSpacing: l.spacing ? `${l.spacing}em` : undefined }}>
            {l.lines.map((line, j) => (
              <g key={j}>
                <text x={l.x} y={l.y + j * l.size * 1.15} textAnchor={l.anchor} fill="none" stroke={c.dark ? c.paper : c.land} strokeOpacity={0.85} strokeWidth={2.4 * k} strokeLinejoin="round">{line}</text>
                <text x={l.x} y={l.y + j * l.size * 1.15} textAnchor={l.anchor} fill={l.fill}>{line}</text>
              </g>
            ))}
          </g>
        ))}
        {m.callouts.length > 0 && <CalloutMarks callouts={m.callouts} k={k} ink={c.ink} muted={c.muted} paper={c.paper} sans={sans} />}
      </g>

      <FrameMarks frame={frame} kind={m.frameKind} k={k} ink={c.ink} paper={c.paper} />
      {m.compassRect && m.compassKind === "rose" && <CompassRose rect={m.compassRect} k={k} ink={c.ink} paper={c.paper} accent={c.accent} serif={serif} />}
      {m.compassRect && m.compassKind === "arrow" && (
        <g>
          <path d={`M${m.compassRect.x + m.compassRect.w / 2},${m.compassRect.y + 11 * k}l${5 * k},${16 * k}l${-5 * k},${-4 * k}Z`} fill={c.ink} />
          <path d={`M${m.compassRect.x + m.compassRect.w / 2},${m.compassRect.y + 11 * k}l${-5 * k},${16 * k}l${5 * k},${-4 * k}Z`} fill={c.paper} stroke={c.ink} strokeWidth={0.6 * k} />
          <text x={m.compassRect.x + m.compassRect.w / 2} y={m.compassRect.y + 8 * k} textAnchor="middle" fontSize={9.5 * k} fontWeight={700} fill={c.ink}>N</text>
        </g>
      )}
      {m.scale && (
        <g style={{ fontFamily: serif }}>
          {[0, 1, 2, 3].map((i) => (
            <rect key={i} x={m.scale!.x + (i * m.scale!.w) / 4} y={m.scale!.y} width={m.scale!.w / 4} height={3.6 * k} fill={i % 2 ? c.paper : c.ink} stroke={c.ink} strokeWidth={0.6 * k} />
          ))}
          <text x={m.scale.x} y={m.scale.y - 3.5 * k} textAnchor="middle" fontSize={8.5 * k} fill={c.ink}>0</text>
          <text x={m.scale.x + m.scale.w} y={m.scale.y - 3.5 * k} textAnchor="middle" fontSize={8.5 * k} fill={c.ink}>{m.scale.label}</text>
        </g>
      )}

      {m.header.map((h, i) => (
        <text
          key={`h${i}`}
          x={width / 2}
          y={m.headerTop + h.y}
          textAnchor="middle"
          style={{ fontFamily: h.kind === "title" ? serif : sans, letterSpacing: h.kind === "title" ? "0.04em" : undefined }}
          fontSize={h.size}
          fontWeight={h.kind === "subtitle" ? 400 : 700}
          fontStyle={h.kind === "subtitle" ? "italic" : undefined}
          fill={h.kind === "title" ? c.ink : c.muted}
        >
          {h.text}
        </text>
      ))}
      {m.logoSize > 0 && spec.branding.logoDataUrl && (
        <image href={spec.branding.logoDataUrl} x={width - m.margin - m.logoSize} y={m.margin} width={m.logoSize} height={m.logoSize} preserveAspectRatio="xMaxYMin meet" />
      )}
      {m.footer.map((l, i) => (
        <text key={`f${i}`} x={width / 2} y={m.footerTop + 10 * k + (i + 0.8) * m.footLine} textAnchor="middle" style={{ fontFamily: sans }} fontSize={m.footSize} fill={l.muted ? c.muted : c.ink}>
          {l.text}
        </text>
      ))}
    </svg>
  );
}
