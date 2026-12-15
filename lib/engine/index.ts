/**
 * The CartoMapper engine, the backbone every map goes through:
 *
 *   1. readBrief: what was asked, real place or invented one (brief.ts)
 *   2. design: the rulebook's draft, every decision with its reason (rulebook.ts)
 *   3. the AI designer drafts its own map from 1 and 2, looks at the render and
 *      revises it (lib/design)
 *   4. inspect: guardrails for truth and house style, each correction logged (inspect.ts)
 *   5. grounding: every number, year, ranking and source the AI wrote must trace to
 *      the data, the customer's words or cited research (grounding.ts)
 *
 * Without an AI key, steps 1, 2 and 4 alone produce the map.
 */
import type { MapSpec, Decision } from "@/lib/mapspec/schema";
import { parseMapSpec } from "@/lib/mapspec/schema";
import { profileTable } from "@/lib/mapspec/profile";
import { readBrief, type Brief } from "./brief";
import { design, type Facts } from "./rulebook";
import { inspect } from "./inspect";
import { checkClaims, stripClaims, type Evidence } from "./grounding";

export { readBrief, design, inspect };
export type { Brief, Facts };

export interface EngineRun {
  brief: Brief;
  plan: ReturnType<typeof design>;
}

export function plan(facts: Omit<Facts, "brief"> & { prompt: string }): EngineRun {
  const brief = readBrief(facts.prompt, { hasData: Boolean(facts.table?.rows.length) });
  return { brief, plan: design({ ...facts, brief }) };
}

/**
 * Hold a proposed spec (the rulebook's, the AI designer's, or a revision) to the
 * engine's checks. The decision log keeps the rulebook's reasoning, the AI's where it
 * differs, and every correction.
 */
export function finalize(
  proposed: MapSpec,
  run: EngineRun,
  facts: Omit<Facts, "brief">,
  opts: {
    aiDecisions?: Decision[];
    revision?: string;
    /** Who proposed the spec: the AI's words are fact-checked, and taste rules relax. */
    designer?: "ai" | "rules";
    /** What the AI's words are checked against. */
    evidence?: Evidence;
    /** Where an unsupported title, subtitle or legend title falls back to. */
    fallback?: { title: string; subtitle?: string; valueLabel?: string };
  } = {},
): MapSpec {
  const profile = facts.table?.rows.length && facts.roles ? profileTable(facts.table, facts.roles) : null;
  const r = (opts.revision ?? "").toLowerCase();
  const { spec, fixes } = inspect(proposed, {
    brief: run.brief,
    profile,
    resolved: facts.resolved,
    designer: opts.designer,
    asked: [run.brief.text, opts.revision].filter(Boolean).join("\n"),
    // A revision may move the map on purpose ("show the whole of South America"); hold
    // it to its own geography rather than the original brief's.
    reference: opts.revision ? parseMapSpec({ ...run.plan.spec, geography: proposed.geography, title: proposed.title }) : run.plan.spec,
    userSet: {
      title: Boolean(facts.userTitle) || /title|call it|name it/.test(r),
      orientation: /portrait|landscape/.test(r),
      furniture: /legend|scale|north|grid|graticule|arrow|label|place name|compass/.test(r),
      style: /atlas|classic|minimal|physical|political|editorial|night|dark|neon|dots|dotted|halftone|magazine/.test(r),
      palette: /colou?r|green|blue|red|purple|orange|grey|gray|brown|pink|teal/.test(r),
    },
  });
  let checked = spec;
  let removed: Decision[] = [];
  if (opts.designer === "ai" && opts.evidence) {
    const fallback = opts.fallback ?? { title: run.plan.spec.title, subtitle: run.plan.spec.subtitle, valueLabel: run.plan.spec.data.valueLabel };
    ({ spec: checked, removed } = stripClaims(spec, checkClaims(spec, opts.evidence), fallback));
  }
  const decisions = (opts.aiDecisions?.length ? [...opts.aiDecisions, ...fixes, ...removed] : [...run.plan.decisions, ...fixes, ...removed]).map((d) => ({
    ...d,
    choice: noDash(d.choice),
    because: noDash(d.because),
  }));
  return parseMapSpec({ ...withoutDashes(checked), decisions });
}

/** House style: no em or en dashes in anything a reader sees. Ranges read "1990 to 2000". */
export function noDash(text: string): string {
  return text
    .replace(/(\d)\s*[\u2014\u2013]\s*(?=\d)/g, "$1 to ")
    .replace(/\s*[\u2014\u2013]\s*/g, ", ")
    .replace(/,\s*,/g, ",");
}

/** Every piece of text on the page, dash-free: titles, notes, legend, invented names. */
export function withoutDashes(spec: MapSpec): MapSpec {
  const d = (t: string | undefined) => (t === undefined ? t : noDash(t));
  const named = <T extends { name?: string }>(list: T[]) => list.map((x) => ({ ...x, name: d(x.name) }));
  return {
    ...spec,
    title: noDash(spec.title),
    subtitle: d(spec.subtitle),
    caption: d(spec.caption),
    source: d(spec.source),
    notes: d(spec.notes),
    data: { ...spec.data, valueLabel: d(spec.data.valueLabel) },
    art: spec.art && { ...spec.art, annotations: spec.art.annotations?.map((a) => ({ ...a, text: noDash(a.text) })) },
    fiction: spec.fiction && {
      ...spec.fiction,
      scaleLabel: d(spec.fiction.scaleLabel),
      lands: named(spec.fiction.lands),
      lakes: named(spec.fiction.lakes),
      rivers: named(spec.fiction.rivers),
      mountains: named(spec.fiction.mountains),
      forests: named(spec.fiction.forests),
      areas: spec.fiction.areas.map((a) => ({ ...a, name: noDash(a.name) })),
      places: spec.fiction.places.map((p) => ({ ...p, name: noDash(p.name) })),
      routes: named(spec.fiction.routes),
    },
  } as MapSpec;
}
