/**
 * Callout placement for annotations: a short note set clear of the data, with a leader
 * line back to the place it describes. Shared by real maps and invented ones.
 */

export type Rect = { x: number; y: number; w: number; h: number };

export interface CalloutInput {
  /** Point the note is about. */
  anchor: [number, number];
  /** Radius of the mark at the anchor (the leader starts at its edge). */
  anchorR?: number;
  text: string;
}

export interface Callout {
  lines: string[];
  /** Text x and the baseline of the first line. */
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  size: number;
  box: Rect;
  leader: [number, number, number, number] | null;
  dot: [number, number];
}

const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const textW = (s: string, size: number) => s.length * size * 0.54;

export function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  for (const w of words) {
    const last = lines.length - 1;
    if (last >= 0 && (lines[last] + " " + w).length <= maxChars) lines[last] += " " + w;
    else if (lines.length < maxLines) lines.push(w);
    else {
      lines[last] = lines[last].replace(/[.,;:]?$/, "…");
      break;
    }
  }
  return lines;
}

/** Directions tried around the anchor, in order of preference (up-right first). */
const DIRECTIONS: [number, number][] = [
  [0.72, -0.7], [-0.72, -0.7], [0.72, 0.7], [-0.72, 0.7], [1, 0], [-1, 0], [0, -1], [0, 1],
];

export function placeCallouts(
  items: CalloutInput[],
  o: { frame: Rect; obstacles: Rect[]; circles: { cx: number; cy: number; r: number }[]; size: number; k: number; maxChars?: number },
): { placed: Callout[]; dropped: string[] } {
  const { frame, size, k } = o;
  const inner: Rect = { x: frame.x + 6 * k, y: frame.y + 6 * k, w: frame.w - 12 * k, h: frame.h - 12 * k };
  const inside = (r: Rect) => r.x >= inner.x && r.y >= inner.y && r.x + r.w <= inner.x + inner.w && r.y + r.h <= inner.y + inner.h;
  const blocked: Rect[] = [...o.obstacles];
  const circleHit = (r: Rect) =>
    o.circles.some((c) => {
      const nx = Math.max(r.x, Math.min(c.cx, r.x + r.w));
      const ny = Math.max(r.y, Math.min(c.cy, r.y + r.h));
      return (nx - c.cx) ** 2 + (ny - c.cy) ** 2 < c.r * c.r;
    });
  const placed: Callout[] = [];
  const dropped: string[] = [];
  const lineH = size * 1.22;

  for (const item of items) {
    const lines = wrapLines(item.text, o.maxChars ?? 26, 3);
    if (!lines.length) continue;
    const w = Math.max(...lines.map((l) => textW(l, size))) + 4 * k;
    const h = lines.length * lineH + 2 * k;
    const [ax, ay] = item.anchor;
    const r0 = (item.anchorR ?? 0) + 2 * k;
    let best: Callout | null = null;
    search: for (const dist of [22, 36, 54, 78, 104].map((d) => d * k + r0)) {
      for (const [dx, dy] of DIRECTIONS) {
        const anchor = dx > 0.3 ? "start" : dx < -0.3 ? "end" : "middle";
        const px = ax + dx * dist;
        const py = ay + dy * dist;
        const x0 = anchor === "start" ? px : anchor === "end" ? px - w : px - w / 2;
        const y0 = dy > 0.3 ? py : dy < -0.3 ? py - h : py - h / 2;
        const box: Rect = { x: x0, y: y0, w, h };
        if (!inside(box) || blocked.some((b) => hit(b, box)) || circleHit(box)) continue;
        // Leader from the edge of the mark to the nearest point of the note.
        const nx = Math.max(box.x, Math.min(ax, box.x + box.w));
        const ny = Math.max(box.y, Math.min(ay, box.y + box.h));
        const len = Math.hypot(nx - ax, ny - ay) || 1;
        const leader: Callout["leader"] = len > r0 + 3 * k
          ? [ax + ((nx - ax) / len) * r0, ay + ((ny - ay) / len) * r0, nx - ((nx - ax) / len) * 2 * k, ny - ((ny - ay) / len) * 2 * k]
          : null;
        const tx = anchor === "start" ? box.x + 2 * k : anchor === "end" ? box.x + box.w - 2 * k : box.x + box.w / 2;
        best = { lines, x: tx, y: box.y + 1 * k + size * 0.9, anchor, size, box, leader, dot: [ax, ay] };
        break search;
      }
    }
    if (best) {
      blocked.push(best.box);
      placed.push(best);
    } else dropped.push(item.text);
  }
  return { placed, dropped };
}
