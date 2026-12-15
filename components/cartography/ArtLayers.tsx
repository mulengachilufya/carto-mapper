import type { ReactNode } from "react";
import { grainSpecks } from "@/lib/cartography/art";
import type { Callout, Rect } from "@/lib/cartography/callouts";
import { mixLab } from "@/lib/cartography/color";

/**
 * Drawing pieces for the art direction, shared by real and invented maps. No SVG
 * filters, masks or text-on-path, so the same markup survives resvg (previews) and
 * svg-to-pdfkit (paid PDFs).
 */

export type FrameKind = "none" | "rule" | "double" | "ornate";

/** Neatline around the map: a rule, a double rule, or an old-atlas graduated border. */
export function FrameMarks({ frame, kind, k, ink, paper }: { frame: Rect; kind: FrameKind; k: number; ink: string; paper: string }) {
  if (kind === "none") return null;
  const { x, y, w, h } = frame;
  const outer = kind === "ornate" ? 7 * k : 3 * k;
  const band = 3.2 * k;
  const segments = (length: number) => Math.max(6, Math.round(length / (26 * k)));
  const ticks: ReactNode[] = [];
  if (kind === "ornate") {
    // Alternating dark and light bars between the two rules, like a graduated plate border.
    const sides: { x0: number; y0: number; dx: number; dy: number; len: number; horizontal: boolean }[] = [
      { x0: x, y0: y - outer, dx: 1, dy: 0, len: w, horizontal: true },
      { x0: x, y0: y + h + outer - band, dx: 1, dy: 0, len: w, horizontal: true },
      { x0: x - outer, y0: y, dx: 0, dy: 1, len: h, horizontal: false },
      { x0: x + w + outer - band, y0: y, dx: 0, dy: 1, len: h, horizontal: false },
    ];
    sides.forEach((s, si) => {
      const n = segments(s.len);
      const step = s.len / n;
      for (let i = 0; i < n; i += 2) {
        ticks.push(
          <rect
            key={`t${si}-${i}`}
            x={s.horizontal ? s.x0 + i * step : s.x0}
            y={s.horizontal ? s.y0 : s.y0 + i * step}
            width={s.horizontal ? step : band}
            height={s.horizontal ? band : step}
            fill={ink}
          />,
        );
      }
    });
  }
  return (
    <g fill="none" stroke={ink}>
      <rect x={x} y={y} width={w} height={h} strokeWidth={0.9 * k} />
      {kind !== "rule" && (
        <rect x={x - outer} y={y - outer} width={w + 2 * outer} height={h + 2 * outer} strokeWidth={(kind === "ornate" ? 1.1 : 0.4) * k} />
      )}
      {kind === "ornate" && (
        <>
          <rect x={x - outer + band} y={y - outer + band} width={w + 2 * (outer - band)} height={h + 2 * (outer - band)} strokeWidth={0.35 * k} />
          <g stroke="none">{ticks}</g>
          {[[x - outer, y - outer], [x + w, y - outer], [x - outer, y + h], [x + w, y + h]].map(([cx, cy], i) => (
            <rect key={`c${i}`} x={cx} y={cy} width={outer} height={outer} fill={paper} stroke={ink} strokeWidth={0.9 * k} />
          ))}
        </>
      )}
    </g>
  );
}

/** An eight-point compass rose with a north label, centred in `rect`. */
export function CompassRose({ rect, k, ink, paper, accent, serif }: { rect: Rect; k: number; ink: string; paper: string; accent?: string; serif: string }) {
  const R = Math.min(rect.w, rect.h - 10 * k) / 2;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h - R;
  const point = (angle: number, len: number, half: number, side: 1 | -1) => {
    const a = (angle * Math.PI) / 180;
    const tip: [number, number] = [cx + Math.sin(a) * len, cy - Math.cos(a) * len];
    const b = a + (side * Math.PI) / 4;
    const base: [number, number] = [cx + Math.sin(b) * half, cy - Math.cos(b) * half];
    return `${cx},${cy} ${tip[0]},${tip[1]} ${base[0]},${base[1]}`;
  };
  const dark = accent ?? ink;
  return (
    <g strokeLinejoin="round">
      <circle cx={cx} cy={cy} r={R * 0.74} fill="none" stroke={ink} strokeWidth={0.5 * k} />
      <circle cx={cx} cy={cy} r={R * 0.68} fill="none" stroke={ink} strokeWidth={0.3 * k} />
      {[45, 135, 225, 315].map((a) =>
        ([1, -1] as const).map((side) => (
          <polygon key={`d${a}${side}`} points={point(a, R * 0.62, R * 0.16, side)} fill={side === 1 ? ink : paper} stroke={ink} strokeWidth={0.45 * k} />
        )),
      )}
      {[0, 90, 180, 270].map((a) =>
        ([1, -1] as const).map((side) => (
          <polygon key={`m${a}${side}`} points={point(a, R, R * 0.2, side)} fill={side === 1 ? (a === 0 ? dark : ink) : paper} stroke={ink} strokeWidth={0.5 * k} />
        )),
      )}
      <circle cx={cx} cy={cy} r={1.4 * k} fill={paper} stroke={ink} strokeWidth={0.5 * k} />
      <text x={cx} y={cy - R - 3 * k} textAnchor="middle" fontSize={10 * k} fontWeight={700} fill={ink} style={{ fontFamily: serif }}>
        N
      </text>
    </g>
  );
}

/** Notes with leader lines, set on a paper halo so they read over any fill. */
export function CalloutMarks({ callouts, k, ink, muted, paper, sans }: { callouts: Callout[]; k: number; ink: string; muted: string; paper: string; sans: string }) {
  return (
    <g style={{ fontFamily: sans }}>
      {callouts.map((c, i) => (
        <g key={i}>
          {c.leader && (
            <line x1={c.leader[0]} y1={c.leader[1]} x2={c.leader[2]} y2={c.leader[3]} stroke={muted} strokeWidth={0.8 * k} strokeLinecap="round" />
          )}
          <circle cx={c.dot[0]} cy={c.dot[1]} r={1.7 * k} fill={ink} stroke={paper} strokeWidth={0.6 * k} />
          {c.lines.map((line, j) => (
            <g key={j} fontSize={c.size} fontWeight={600}>
              <text x={c.x} y={c.y + j * c.size * 1.22} textAnchor={c.anchor} fill="none" stroke={paper} strokeWidth={2.8 * k} strokeLinejoin="round" strokeOpacity={0.92}>
                {line}
              </text>
              <text x={c.x} y={c.y + j * c.size * 1.22} textAnchor={c.anchor} fill={ink}>
                {line}
              </text>
            </g>
          ))}
        </g>
      ))}
    </g>
  );
}

/** A tile of faint specks; fill a rect with `url(#id)` to lay paper grain over the map. */
export function GrainPattern({ id, k, ink, seed = 11 }: { id: string; k: number; ink: string; seed?: number }) {
  const size = 31 * k;
  return (
    <pattern id={id} width={size} height={size} patternUnits="userSpaceOnUse">
      {grainSpecks(seed).map(([x, y, r], i) => (
        <circle key={i} cx={x * size} cy={y * size} r={r * k} fill={ink} fillOpacity={0.09} />
      ))}
    </pattern>
  );
}

/**
 * Engraved water-lining: concentric lines following the coast, fading out to sea.
 * The coast is stroked wide in line colour, then slightly narrower in water colour,
 * ring by ring; land drawn afterwards covers the inland half.
 */
export function WaterLines({ href, k, water, ink, rings = 5 }: { href: string; k: number; water: string; ink: string; rings?: number }) {
  const gap = 2.6 * k;
  const line = 0.55 * k;
  const out: ReactNode[] = [];
  for (let i = rings; i >= 1; i--) {
    const colour = mixLab(water, ink, 0.42 - (i - 1) * 0.07);
    out.push(<use key={`a${i}`} href={href} fill="none" stroke={colour} strokeWidth={2 * i * gap} strokeLinejoin="round" />);
    out.push(<use key={`b${i}`} href={href} fill="none" stroke={water} strokeWidth={2 * i * gap - 2 * line} strokeLinejoin="round" />);
  }
  return <g>{out}</g>;
}
