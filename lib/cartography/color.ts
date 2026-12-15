/**
 * Small colour toolkit for the art direction: perceptual (CIELAB) interpolation for
 * custom ramps, and the measurements the guardrails need (lightness order, contrast,
 * the house rule against beige and cream grounds). No dependencies, runs anywhere.
 */

export type RGB = [number, number, number];
export type Lab = [number, number, number];

const HEX = /^#?([0-9a-f]{6})$/i;

export function isHex(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value) && value.startsWith("#");
}

export function hexToRgb(hex: string): RGB {
  const m = hex.match(HEX);
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: RGB): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

const toLinear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

// D65 white point.
const XN = 0.95047, YN = 1, ZN = 1.08883;
const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
const fInv = (t: number) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));

export function hexToLab(hex: string): Lab {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / XN;
  const y = (0.2126729 * r + 0.7151522 * g + 0.072175 * b) / YN;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / ZN;
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labToHex([l, a, b]: Lab): string {
  const fy = (l + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const x = fInv(fx) * XN, y = fInv(fy) * YN, z = fInv(fz) * ZN;
  const r = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const g = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const bl = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return rgbToHex([fromLinear(r), fromLinear(g), fromLinear(bl)]);
}

/** Perceptual lightness, 0 (black) to 100 (white). */
export function lightness(hex: string): number {
  return hexToLab(hex)[0];
}

/** Chroma and hue angle (degrees) in CIELCh. */
export function chromaHue(hex: string): { c: number; h: number } {
  const [, a, b] = hexToLab(hex);
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return { c: Math.hypot(a, b), h: h < 0 ? h + 360 : h };
}

/** Mix two colours in CIELAB (t = 0 gives a, 1 gives b). */
export function mixLab(a: string, b: string, t: number): string {
  const la = hexToLab(a), lb = hexToLab(b);
  const u = Math.max(0, Math.min(1, t));
  return labToHex([la[0] + (lb[0] - la[0]) * u, la[1] + (lb[1] - la[1]) * u, la[2] + (lb[2] - la[2]) * u]);
}

/** `n` colours spread evenly along a ramp through `stops`, interpolated in CIELAB. */
export function rampFrom(stops: string[], n: number): string[] {
  const valid = stops.filter(isHex);
  if (!valid.length) return [];
  if (valid.length === 1 || n <= 1) return Array.from({ length: Math.max(1, n) }, () => valid[0]);
  return Array.from({ length: n }, (_, i) => {
    const t = (i / (n - 1)) * (valid.length - 1);
    const lo = Math.min(valid.length - 2, Math.floor(t));
    return mixLab(valid[lo], valid[lo + 1], t - lo);
  });
}

/** WCAG relative luminance contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = hexToRgb(hex).map(toLinear);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

export const isDark = (hex: string) => lightness(hex) < 45;

/**
 * The house rule: no beige, cream, parchment or brownish-grey grounds. A colour is
 * caught when it is light-to-mid and tinted towards yellow-orange (CIELCh hue 40 to
 * 110 degrees) with visible chroma. Neutral greys, whites and cool tints pass.
 */
export function isBeigeGround(hex: string): boolean {
  const l = lightness(hex);
  const { c, h } = chromaHue(hex);
  return l >= 35 && c >= 3.5 && c <= 45 && h >= 40 && h <= 110;
}

/** Is lightness strictly monotonic along the ramp (either direction)? */
export function monotonicLightness(colors: string[]): boolean {
  if (colors.length < 2) return true;
  const ls = colors.map(lightness);
  const up = ls.every((l, i) => i === 0 || l > ls[i - 1] + 1.5);
  const down = ls.every((l, i) => i === 0 || l < ls[i - 1] - 1.5);
  return up || down;
}
