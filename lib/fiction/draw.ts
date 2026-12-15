/**
 * The invented-map engine. The designer sketches a world coarsely on a 0 to 100
 * canvas (a few dozen points per coast); this module turns the sketch into a drawing:
 * fractal coastlines, meandering rivers, hand-drawn mountain ranges and woods, place
 * marks and labels clear of each other. It is seeded, so one spec always draws one map.
 */
import type { CanvasPoint, Fiction } from "@/lib/mapspec/schema";
import { prng } from "@/lib/cartography/art";

export type P = [number, number];
export type Rect = { x: number; y: number; w: number; h: number };

export interface CanvasFit {
  x0: number;
  y0: number;
  cw: number;
  ch: number;
}

/** Cover the frame with the canvas at its own proportions (overflow is clipped). */
export function fitCanvas(frame: Rect, aspect: number): CanvasFit {
  const a = Math.max(0.4, Math.min(2.5, aspect || 1.4));
  let cw = frame.w;
  let ch = cw / a;
  if (ch < frame.h) {
    ch = frame.h;
    cw = ch * a;
  }
  return { x0: frame.x + (frame.w - cw) / 2, y0: frame.y + (frame.h - ch) / 2, cw, ch };
}

export const toPx = (fit: CanvasFit, p: CanvasPoint): P => [fit.x0 + (p.x / 100) * fit.cw, fit.y0 + (p.y / 100) * fit.ch];

/** Chaikin corner cutting: rounds a coarse sketch before detail is added. */
export function chaikin(pts: P[], closed: boolean, iterations: number): P[] {
  let out = pts;
  for (let it = 0; it < iterations && out.length > 2; it++) {
    const next: P[] = [];
    const n = out.length;
    if (!closed) next.push(out[0]);
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = out[i];
      const b = out[(i + 1) % n];
      next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    if (!closed) next.push(out[n - 1]);
    out = next;
  }
  return out;
}

/**
 * Midpoint displacement: each edge is split and its middle pushed sideways by a
 * random share of its length, down to `minLen`. Self-similar, so coasts look natural
 * at every scale.
 */
export function displace(pts: P[], closed: boolean, rand: () => number, rough: number, minLen: number): P[] {
  const out: P[] = [pts[0]];
  const seg = (a: P, b: P, depth: number) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < minLen || depth > 11) {
      out.push(b);
      return;
    }
    const off = (rand() * 2 - 1) * len * rough;
    const m: P = [(a[0] + b[0]) / 2 - ((b[1] - a[1]) / len) * off, (a[1] + b[1]) / 2 + ((b[0] - a[0]) / len) * off];
    seg(a, m, depth + 1);
    seg(m, b, depth + 1);
  };
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) seg(pts[i], pts[(i + 1) % n], 0);
  if (closed) out.pop();
  return out;
}

/** Split segments longer than `maxLen`, so displacement adds detail without moving the shape. */
export function densify(pts: P[], closed: boolean, maxLen: number): P[] {
  const out: P[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    out.push(a);
    if (!closed && i === n - 1) break;
    const b = pts[(i + 1) % n];
    const parts = Math.min(64, Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxLen));
    for (let j = 1; j <= parts; j++) {
      const t = j / (parts + 1);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

export const fmt = (v: number) => (Math.round(v * 100) / 100).toString();
export function pathD(pts: P[], closed: boolean): string {
  if (!pts.length) return "";
  return `M${pts.map((p) => `${fmt(p[0])},${fmt(p[1])}`).join("L")}${closed ? "Z" : ""}`;
}

export function inside(p: P, poly: P[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

function polyArea(poly: P[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
  return Math.abs(a / 2);
}

/** Even points along a polyline, every `step` pixels (at least one). */
function resample(pts: P[], step: number): P[] {
  if (pts.length < 2) return pts.slice();
  const out: P[] = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const len = Math.hypot(bx - ax, by - ay);
    let t = step - carry;
    while (t <= len) {
      out.push([ax + ((bx - ax) * t) / len, ay + ((by - ay) * t) / len]);
      t += step;
    }
    carry = len - (t - step);
  }
  return out;
}

export interface Peak {
  x: number;
  y: number;
  w: number;
  h: number;
  lean: number;
}
export interface Tree {
  x: number;
  y: number;
  r: number;
  conifer: boolean;
}

export interface FictionGeometry {
  fit: CanvasFit;
  lands: { d: string; poly: P[]; name?: string }[];
  coast: string;
  lakes: { d: string; poly: P[]; name?: string }[];
  rivers: { pieces: { d: string; width: number }[]; mid: P; dir: P; name?: string }[];
  peaks: Peak[];
  ranges: { name?: string; at: P }[];
  forests: { d: string; trees: Tree[]; name?: string; at: P }[];
  borders: string[];
  routes: { d: string; kind: "trail" | "road" | "sea"; name?: string; end: P }[];
  areas: { name: string; at: P; kind: Fiction["areas"][number]["kind"] }[];
  places: { name: string; at: P; kind: Fiction["places"][number]["kind"] }[];
}

/** Turn the sketch into drawable geometry, in page units. */
export function drawFiction(fiction: Fiction, frame: Rect, k: number): FictionGeometry {
  const fit = fitCanvas(frame, fiction.aspect);
  const seed = fiction.seed ?? 1;
  const px = (p: CanvasPoint) => toPx(fit, p);
  const minLen = 1.4 * k;

  const lands = fiction.lands.map((land, i) => {
    const rand = prng(seed * 7919 + i * 104729 + 1);
    const base = densify(chaikin(land.outline.map(px), true, 2), true, 34 * k);
    const rough = 0.08 + 0.24 * (land.roughness ?? 0.5);
    const poly = displace(base, true, rand, rough, minLen);
    return { d: pathD(poly, true), poly, name: land.name };
  });

  const lakes = (fiction.lakes ?? []).map((lake, i) => {
    const rand = prng(seed * 31 + i * 7307 + 3);
    const poly = displace(densify(chaikin(lake.outline.map(px), true, 2), true, 24 * k), true, rand, 0.12, minLen);
    return { d: pathD(poly, true), poly, name: lake.name };
  });

  // Rivers run from source (first point) to mouth (last), widening as they go.
  const rivers = (fiction.rivers ?? []).map((river, i) => {
    const rand = prng(seed * 131 + i * 6151 + 5);
    const line = displace(densify(chaikin(river.path.map(px), false, 2), false, 30 * k), false, rand, 0.18, minLen * 1.2);
    const parts = Math.min(5, Math.max(1, Math.floor(line.length / 6)));
    const pieces = Array.from({ length: parts }, (_, j) => {
      const a = Math.floor((j * (line.length - 1)) / parts);
      const b = Math.floor(((j + 1) * (line.length - 1)) / parts);
      return { d: pathD(line.slice(a, b + 1), false), width: (0.45 + (1.35 * (j + 1)) / parts) * k };
    });
    const at = Math.floor(line.length * 0.55);
    const a = line[Math.max(0, at - 3)];
    const b = line[Math.min(line.length - 1, at + 3)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { pieces, mid: line[at] ?? line[0], dir: [(b[0] - a[0]) / len, (b[1] - a[1]) / len] as P, name: river.name };
  });

  // Mountains: peaks staggered along each range, drawn back to front.
  const peaks: Peak[] = [];
  const ranges: { name?: string; at: P }[] = [];
  (fiction.mountains ?? []).forEach((range, i) => {
    const rand = prng(seed * 977 + i * 3571 + 7);
    const height = range.height ?? 0.6;
    const size = (8 + 11 * height) * k;
    const pts = range.path.map(px);
    const along = pts.length === 1
      ? Array.from({ length: 3 + Math.round(height * 3) }, (_, j) => {
          const a = (j / (3 + height * 3)) * Math.PI * 2 + rand();
          const r = j === 0 ? 0 : size * (0.6 + rand() * 0.5);
          return [pts[0][0] + Math.cos(a) * r, pts[0][1] + Math.sin(a) * r * 0.55] as P;
        })
      : resample(chaikin(pts, false, 1), size * 0.5);
    along.forEach(([x, y], j) => {
      // Ranges running up the page are staggered sideways, so the peaks zigzag instead of stacking.
      const a = along[Math.max(0, j - 1)];
      const b = along[Math.min(along.length - 1, j + 1)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const steep = Math.abs(b[1] - a[1]) / len;
      if (steep > 0.6 && j % 2 && pts.length > 1) return;
      const scale = 0.72 + rand() * 0.5;
      const side = (j % 4 < 2 ? 1 : -1) * size * (0.12 + 0.3 * steep) * (0.6 + 0.4 * rand());
      const nx = -(b[1] - a[1]) / len;
      const ny = (b[0] - a[0]) / len;
      peaks.push({ x: x + nx * side, y: y + ny * side * 0.5, w: size * scale, h: size * scale * (0.72 + 0.45 * height), lean: (rand() - 0.5) * 0.3 });
    });
    if (range.name) {
      const mid = along[Math.floor(along.length / 2)] ?? pts[0];
      ranges.push({ name: range.name, at: [mid[0], mid[1] + size * 0.9] });
    }
  });
  peaks.sort((a, b) => a.y - b.y);

  // Woods: a jittered grid of small trees inside each outline.
  const forests = (fiction.forests ?? []).map((forest, i) => {
    const rand = prng(seed * 613 + i * 9241 + 11);
    const poly = displace(densify(chaikin(forest.outline.map(px), true, 2), true, 30 * k), true, rand, 0.1, minLen * 2);
    const area = polyArea(poly);
    const step = Math.max(6.2 * k, Math.sqrt(area / 380));
    const xs = poly.map((p) => p[0]);
    const ys = poly.map((p) => p[1]);
    const trees: Tree[] = [];
    for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step * 0.78) {
      for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) {
        const p: P = [x + (rand() - 0.5) * step * 0.7, y + (rand() - 0.5) * step * 0.5];
        if (!inside(p, poly)) continue;
        trees.push({ x: p[0], y: p[1], r: step * (0.34 + rand() * 0.12), conifer: rand() < 0.35 });
      }
    }
    trees.sort((a, b) => a.y - b.y);
    const c = poly.reduce((acc, p) => [acc[0] + p[0] / poly.length, acc[1] + p[1] / poly.length], [0, 0] as P);
    return { d: pathD(poly, true), trees, name: forest.name, at: c };
  });

  const borders = (fiction.borders ?? []).map((border, i) =>
    pathD(displace(chaikin(border.path.map(px), false, 2), false, prng(seed * 37 + i * 4111 + 13), 0.06, minLen * 2), false),
  );
  const routes = (fiction.routes ?? []).map((route, i) => {
    const line = displace(chaikin(route.path.map(px), false, 2), false, prng(seed * 53 + i * 2903 + 17), 0.05, minLen * 2);
    return { d: pathD(line, false), kind: route.kind ?? "trail", name: route.name, end: line[line.length - 1] };
  });

  return {
    fit,
    lands,
    coast: lands.map((l) => l.d).join(""),
    lakes,
    rivers,
    peaks,
    ranges,
    forests,
    borders,
    routes,
    areas: (fiction.areas ?? []).map((a) => ({ name: a.name, at: px(a.at), kind: a.kind ?? "region" })),
    places: (fiction.places ?? []).map((p) => ({ name: p.name ?? "", at: px(p.at), kind: p.kind ?? "town" })),
  };
}

/** Is the point over any land (outside lakes)? */
export function onLand(g: FictionGeometry, p: P): boolean {
  return g.lands.some((l) => inside(p, l.poly)) && !g.lakes.some((l) => inside(p, l.poly));
}
