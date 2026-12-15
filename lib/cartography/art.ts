/**
 * Pure helpers behind the art direction: a seeded random source, smooth noise, and the
 * "hand" finish that lets vector paths wobble like ink. Everything is deterministic, so
 * the browser preview, the PNG the designer reviews and the paid PDF draw the same map.
 */

/** Mulberry32: a tiny seeded PRNG returning [0, 1). */
export function prng(seed: number) {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 2D value noise in [-1, 1], continuous everywhere, from a seed. */
export function makeNoise(seed: number) {
  const s = Math.imul(seed | 0, 0x27d4eb2d) | 0;
  const hash = (x: number, y: number) => {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + s) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return ((h >>> 0) / 4294967295) * 2 - 1;
  };
  const ease = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number) => {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const tx = ease(x - x0), ty = ease(y - y0);
    const a = hash(x0, y0), b = hash(x0 + 1, y0), c = hash(x0, y0 + 1), d = hash(x0 + 1, y0 + 1);
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}

/**
 * A displacement field for the hand-drawn finish. The offset depends only on where a
 * point is, so a border shared by two countries wobbles identically in both outlines
 * and never opens a gap.
 */
export function handWarp(k: number, seed = 7) {
  const nx = makeNoise(seed), ny = makeNoise(seed + 101);
  const big = 46 * k, small = 9 * k;
  const amp = 1.5 * k, fine = 0.45 * k;
  return (x: number, y: number): [number, number] => [
    x + amp * nx(x / big, y / big) + fine * nx(x / small + 17, y / small),
    y + amp * ny(x / big, y / big) + fine * ny(x / small, y / small + 23),
  ];
}

const PLAIN_PATH = /^[MLZmlz0-9eE.,\s+-]*$/;

/**
 * Apply a warp to a polyline path ("M x,y L x,y ... Z", as d3-geo writes it). Long
 * segments are split first so straight borders wobble too. Paths with curves or
 * relative commands come back unchanged.
 */
export function warpPath(d: string, warp: (x: number, y: number) => [number, number], step: number): string {
  if (!d || !PLAIN_PATH.test(d) || /[mlz]/.test(d.replace(/e[+-]?\d/gi, ""))) return d;
  const out: string[] = [];
  let px = 0, py = 0, have = false;
  const fmt = (v: number) => (Math.round(v * 100) / 100).toString();
  const push = (cmd: "M" | "L", x: number, y: number) => {
    const [wx, wy] = warp(x, y);
    out.push(`${cmd}${fmt(wx)},${fmt(wy)}`);
  };
  for (const [, cmd, args] of d.matchAll(/([MLZ])([^MLZ]*)/g)) {
    if (cmd === "Z") {
      out.push("Z");
      continue;
    }
    const nums = args.split(/[\s,]+/).filter(Boolean).map(Number);
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const x = nums[i], y = nums[i + 1];
      if (cmd === "M" && i === 0) {
        push("M", x, y);
      } else {
        if (have) {
          const n = Math.min(40, Math.floor(Math.hypot(x - px, y - py) / step));
          for (let j = 1; j < n; j++) push("L", px + ((x - px) * j) / n, py + ((y - py) * j) / n);
        }
        push("L", x, y);
      }
      px = x;
      py = y;
      have = true;
    }
  }
  return out.join("");
}

/** Deterministic grain: a tile of faint specks, as [x, y, r] in tile units 0 to 1. */
export function grainSpecks(seed: number, count = 46): [number, number, number][] {
  const rand = prng(seed);
  return Array.from({ length: count }, () => [rand(), rand(), 0.25 + rand() * 0.55] as [number, number, number]);
}

/** Normalise a place name for matching emphasis and annotation targets. */
export function placeKey(name: string | undefined): string {
  return String(name ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
