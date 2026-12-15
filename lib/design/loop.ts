/**
 * The AI designer's loop: draft a design, render it, look at the render, revise, and
 * repeat until it ships or the time runs out. Each step leaves a complete, checked
 * map, so a step can run in the same request as the brief (a long-running host) or
 * one per request (a host with a short time limit), and a failed step never leaves
 * the customer worse off than the step before.
 */
import "server-only";
import type { DesignLock, MapSpec } from "@/lib/mapspec/schema";
import { parseMapSpec } from "@/lib/mapspec/schema";
import { profileTable } from "@/lib/mapspec/profile";
import type { Row } from "@/lib/data/parse";
import { finalize, type EngineRun, type Facts } from "@/lib/engine";
import type { Evidence } from "@/lib/engine/grounding";
import { askDesigner, designEffort, DesignerError, type Effort } from "./ai";
import { applyDesign, designOf, pinLocked, reasonsOf } from "./apply";
import { draftMessage, factsFor, reviewMessage, type DraftContext } from "./prompt";
import { DesignSchema, ReviewSchema } from "./schema";

export interface DesignJob {
  run: EngineRun;
  facts: Omit<Facts, "brief">;
  vibe: string;
  answers?: Record<string, string>;
  /** A change the customer asked for, and the map it applies to. */
  revision?: { request: string; previous: MapSpec };
  evidence: Evidence;
  /** The rows the renderer draws. */
  rows: Row[];
}

/** How long this request may spend designing, from when it started. */
export class Budget {
  constructor(readonly totalMs: number, readonly start = Date.now()) {}
  get left() {
    return this.totalMs - (Date.now() - this.start);
  }
}

/**
 * Long-running hosts (Vercel) get minutes; short ones (Netlify's synchronous
 * functions) about 48 seconds. CARTOMAPPER_DESIGN_BUDGET_SECONDS overrides both.
 */
export function designBudget(start = Date.now()): Budget {
  const env = Number(process.env.CARTOMAPPER_DESIGN_BUDGET_SECONDS);
  return new Budget(Number.isFinite(env) && env >= 10 ? env * 1000 : process.env.VERCEL ? 250_000 : 48_000, start);
}

/** Looks at the render after the draft (CARTOMAPPER_DESIGN_REVIEWS, 0 to 4, default 2). */
export function maxReviews(): number {
  const n = Number(process.env.CARTOMAPPER_DESIGN_REVIEWS ?? 2);
  return Number.isFinite(n) ? Math.max(0, Math.min(4, Math.round(n))) : 2;
}

// Below these, a call is unlikely to finish: leave the step for the next request.
const NEEDED = { draft: 26_000, review: 24_000 };
// Kept back for rendering, checks and saving after the call.
const RESERVE = 5_000;
const CAP = { draft: 170_000, review: 120_000 };
// The least time worth asking for once a render is done.
const MIN_CALL = 15_000;
// Below this the designer is asked to keep its answer compact (Netlify's ~40 seconds).
const HURRY = 60_000;

export function canRun(step: "draft" | "review", budget: Budget): boolean {
  return budget.left >= NEEDED[step] + RESERVE;
}

function effortFor(timeoutMs: number): Effort {
  // A short window can't fit deep thinking: answer quickly rather than not at all.
  return timeoutMs < 45_000 ? "low" : designEffort();
}

function context(job: DesignJob, base: MapSpec, locks: DesignLock[]): DraftContext {
  const { table, roles } = job.facts;
  const profile = table?.rows.length && roles ? profileTable(table, roles) : null;
  return {
    brief: job.run.brief,
    vibe: job.vibe,
    answers: job.answers,
    base,
    locks,
    profile,
    sampleRows: (table?.rows ?? []).slice(0, 12),
    facts: factsFor(job.evidence, profile, base),
    revision: job.revision ? { request: job.revision.request, previous: designOf(job.revision.previous) } : undefined,
  };
}

/** Hold the designer's spec to the engine's checks, then restore the customer's choices. */
function check(job: DesignJob, proposed: MapSpec, base: MapSpec, locks: DesignLock[], aiDecisions: MapSpec["decisions"]): MapSpec {
  const checked = finalize(proposed, job.run, job.facts, {
    designer: "ai",
    evidence: job.evidence,
    aiDecisions,
    revision: job.revision?.request,
    fallback: { title: base.title, subtitle: base.subtitle, valueLabel: base.data.valueLabel },
  });
  return pinLocked(checked, base, locks);
}

/** The first AI design, over the rulebook's (or the previous map's) checked spec. */
export async function draftStep(job: DesignJob, base: MapSpec, budget: Budget, signal?: AbortSignal): Promise<MapSpec> {
  const locks = base.design?.locks ?? [];
  const started = Date.now();
  const timeoutMs = Math.min(CAP.draft, budget.left - RESERVE);
  const { value, model } = await askDesigner(DesignSchema, draftMessage({ ...context(job, base, locks), hurry: timeoutMs < HURRY }), {
    timeoutMs, effort: effortFor(timeoutMs), signal,
  });
  const spec = check(job, applyDesign(base, value, locks), base, locks, reasonsOf(value));
  const reviews = maxReviews();
  return parseMapSpec({
    ...spec,
    design: { engine: "ai", model, reviews: 0, pending: reviews, locks, request: job.revision?.request.slice(0, 400), ms: Date.now() - started },
  });
}

/** Render the current map, show it to the designer, and apply its revision if it has one. */
export async function reviewStep(job: DesignJob, current: MapSpec, budget: Budget, signal?: AbortSignal): Promise<MapSpec> {
  const meta = current.design ?? { engine: "ai" as const, reviews: 0, pending: 1, locks: [] };
  const locks = meta.locks ?? [];
  const started = Date.now();
  // Loaded here, not at the top: the brief endpoint only drafts and never renders.
  const [{ artworkForReview }, { default: sharp }] = await Promise.all([import("@/lib/export/artwork"), import("sharp")]);
  const { png, notes } = await artworkForReview(current, job.rows, current.page.orientation === "portrait" ? 1060 : 1500);
  const image = await sharp(png).flatten({ background: "#ffffff" }).jpeg({ quality: 82 }).toBuffer();
  const corrections = (current.decisions ?? []).filter((d) => d.by === "check").map((d) => `${d.topic}: ${d.choice}. ${d.because}`);
  const round = meta.reviews + 1;
  const timeoutMs = Math.min(CAP.review, budget.left - RESERVE);
  // A slow render can use up the window: stop rather than ask for an answer there's no time for.
  if (timeoutMs < MIN_CALL) throw new DesignerError("the designer ran out of time", "timeout");
  const { value } = await askDesigner(ReviewSchema, reviewMessage({
    ...context(job, current, locks),
    hurry: timeoutMs < HURRY,
    current: designOf(current),
    notes,
    corrections,
    round,
    rounds: meta.reviews + meta.pending,
  }), { timeoutMs, effort: effortFor(timeoutMs), image: { data: image, mediaType: "image/jpeg" }, signal });

  const critique = value.critique.map((c) => c.trim().slice(0, 300)).filter(Boolean).slice(0, 8);
  const ms = (meta.ms ?? 0) + (Date.now() - started);
  if (value.verdict === "ship" || !value.design) {
    return parseMapSpec({ ...current, design: { ...meta, pending: 0, critique, ms } });
  }
  const previousReasons = (current.decisions ?? []).filter((d) => d.by === "ai");
  const reasons = reasonsOf(value.design);
  const spec = check(job, applyDesign(current, value.design, locks), current, locks, reasons.length ? reasons : previousReasons);
  return parseMapSpec({ ...spec, design: { ...meta, reviews: round, pending: Math.max(0, meta.pending - 1), critique, ms } });
}

/**
 * Run as many design steps as this request's budget allows. Whatever is left is
 * recorded in design.pending for the next request to pick up.
 */
export async function runDesign(job: DesignJob, spec: MapSpec, budget: Budget, signal?: AbortSignal, maxSteps = Infinity): Promise<MapSpec> {
  let current = spec;
  for (let steps = 0; steps < maxSteps; steps++) {
    const meta = current.design;
    if (!meta || meta.pending <= 0) return current;
    const step = meta.engine === "rules" ? "draft" : "review";
    if (!canRun(step, budget)) return current;
    try {
      current = step === "draft" ? await draftStep(job, current, budget, signal) : await reviewStep(job, current, budget, signal);
    } catch (err) {
      const reason = err instanceof DesignerError ? err.message : "the designer failed";
      console.error(`design ${step} failed:`, err instanceof Error ? err.message : err);
      // A failed draft leaves the rulebook's map; a failed review keeps the last good design.
      return parseMapSpec({ ...current, design: { ...meta, pending: 0, fallbackReason: step === "draft" ? reason : meta.fallbackReason } });
    }
  }
  return current;
}
