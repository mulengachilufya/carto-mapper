import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { accountsEnabled, getCurrentUser, getServiceSupabase } from "@/lib/supabase/server";
import { getOwnJob } from "@/lib/jobs";
import { parseMapSpec, type MapSpec } from "@/lib/mapspec/schema";
import type { ColumnRoles, ParsedTable, Row } from "@/lib/data/parse";
import { hasDesigner } from "@/lib/design/ai";
import { buildJob } from "@/lib/design/job";
import { designBudget, runDesign } from "@/lib/design/loop";
import { AI_LIMIT_REASON, allow, allowAi } from "@/lib/rate-limit";

export const runtime = "nodejs";
// One step (the AI's draft, or one look at the render) keeps to the design budget,
// which also fits a host with a 60-second limit.
export const maxDuration = 300;

/**
 * The AI designer's next step on a map: its draft, if the brief's request ran out of
 * time, or one more look at the render. The page calls this until nothing is pending.
 */
export async function POST(req: Request) {
  const started = Date.now();
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const accounts = accountsEnabled();
  const user = accounts ? await getCurrentUser() : null;
  if (accounts && !user) return NextResponse.json({ error: "signin", message: "Sign in to make maps." }, { status: 401 });

  let spec: MapSpec;
  let vibe: string;
  let table: ParsedTable | null = null;
  let roles: ColumnRoles | undefined;
  let impliedRows: Row[] | null = null;
  let jobId: string | null = null;
  let loaded = "";
  if (accounts) {
    const job = await getOwnJob(typeof body.mapId === "string" ? body.mapId : "", user!.id);
    if (!job) return NextResponse.json({ error: "Map not found" }, { status: 404 });
    jobId = job.id;
    loaded = JSON.stringify(job.map_spec);
    spec = parseMapSpec(job.map_spec);
    vibe = job.vibe_prompt ?? "";
    const data = job.uploaded_data;
    if (data?.implied) impliedRows = data.rows;
    else if (data?.rows.length) table = { columns: data.columns, rows: data.rows, rowCount: data.rows.length, illustrative: data.illustrative };
    roles = data?.roles;
  } else {
    // Without accounts (local development) the page sends the map and its data.
    spec = parseMapSpec(body.spec);
    vibe = typeof body.vibe === "string" ? body.vibe : "";
    const t = body.table as ParsedTable | undefined;
    if (t?.rows?.length) table = { ...t, rows: t.rows.slice(0, 5000), rowCount: Math.min(t.rows.length, 5000) };
    roles = (body.roles as ColumnRoles | undefined) ?? undefined;
    if (!table && Array.isArray(body.rows)) impliedRows = (body.rows as Row[]).slice(0, 500);
  }

  const done = () => NextResponse.json({ spec, mapId: jobId, pending: 0, engine: spec.design?.engine === "ai" ? "claude" : "rules" });
  const meta = spec.design;
  if (!meta || meta.pending <= 0 || !hasDesigner()) return done();

  if (accounts && jobId) {
    // One AI run per saved state of a map: a second call for the same step (a double
    // click, a script) is turned away before it costs anything.
    const state = createHash("sha256").update(loaded).digest("hex");
    if (!(await allow(`design-step:${jobId}:${state}`, 1, 10 * 60))) {
      return NextResponse.json({ error: "busy", message: "This map is already being designed." }, { status: 429 });
    }
  }
  // Over the person's AI limit: the map stays as it is, saying why if the AI never drew it.
  const limited = Boolean(user) && !(await allowAi(user!.id, "step"));

  const locked = new Set(meta.locks);
  const job = limited ? null : buildJob({
    vibe, table, roles,
    // The map stays where it is: the steps refine the design, not the place.
    resolved: spec.mapType === "fictional" ? undefined : { level: spec.geography.level, region: spec.geography.region },
    userTitle: locked.has("title") ? spec.title : undefined,
    revision: meta.request ? { request: meta.request, previous: spec } : undefined,
    base: spec,
    impliedRows,
  });
  const next = job ? await runDesign(job, spec, designBudget(started), req.signal, 1) : spec;
  // If nothing could run in this request (no time, or the limit), stop rather than loop.
  const result = next === spec
    ? parseMapSpec({ ...spec, design: { ...meta, pending: 0, fallbackReason: limited && meta.engine === "rules" ? AI_LIMIT_REASON : meta.fallbackReason } })
    : next;

  const sb = getServiceSupabase();
  if (accounts && sb && jobId) {
    // Save only over the map this step started from: a change made meanwhile (a
    // revision, an edit by hand) wins, and this step's work is dropped.
    const current = await getOwnJob(jobId, user!.id);
    if (!current || JSON.stringify(current.map_spec) !== loaded) {
      return NextResponse.json({ error: "stale", spec: current ? parseMapSpec(current.map_spec) : spec, mapId: jobId, pending: 0 }, { status: 409 });
    }
    const saved = await sb.from("map_jobs").update({ map_spec: result }).eq("id", jobId).eq("user_id", user!.id).is("deleted_at", null).select("id").single();
    if (saved.error || !saved.data) {
      console.error("design step persistence failed:", saved.error?.code);
      return NextResponse.json({ error: "Map could not be saved" }, { status: 503 });
    }
  }
  return NextResponse.json({
    spec: result,
    mapId: jobId,
    pending: result.design?.pending ?? 0,
    engine: result.design?.engine === "ai" ? "claude" : "rules",
  });
}
