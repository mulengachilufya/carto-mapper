import { NextResponse } from "next/server";
import { applyRevisionHeuristic, type GenerateInput } from "@/lib/mapspec/generate";
import { plan, finalize, noDash, readBrief } from "@/lib/engine";
import { researchMap } from "@/lib/engine/research";
import { isResearchInstruction, wantsResearch } from "@/lib/engine/research-intent";
import { missingMapInput } from "@/lib/engine/evidence";
import { generateMapSpecWithClaude, hasAnthropic } from "@/lib/mapspec/claude";
import { parseMapSpec, MAP_TYPES, MAP_STYLES, GEO_LEVELS, type Decision, type MapSpec } from "@/lib/mapspec/schema";
import { paletteKind, PALETTES_BY_KIND } from "@/lib/cartography/palettes";
import { accountsEnabled, getCurrentUser, getServiceSupabase } from "@/lib/supabase/server";
import { getOwnJob, type JobRow } from "@/lib/jobs";
import { asCoordinate } from "@/lib/data/parse";
import { localPointBounds } from "@/lib/cartography/geo";

export const runtime = "nodejs";
// The AI designer answers within ~22 s (then falls back to the rules engine).
export const maxDuration = 30;

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const accounts = accountsEnabled();
  const user = accounts ? await getCurrentUser() : null;
  if (accounts && !user) {
    return NextResponse.json({ error: "signin", message: "Sign in to make maps." }, { status: 401 });
  }
  const mapId = typeof body.mapId === "string" ? body.mapId : typeof body.jobId === "string" ? body.jobId : null;
  const existing: JobRow | null = user && mapId ? await getOwnJob(mapId, user.id) : null;
  if (user && mapId && !existing) return NextResponse.json({ error: "Map not found" }, { status: 404 });

  const input: GenerateInput = {
    industry: String(body.industry ?? "custom"),
    customIndustry: body.customIndustry ? String(body.customIndustry) : undefined,
    answers: (body.answers as Record<string, string>) ?? {},
    vibe: body.vibe ? String(body.vibe) : "",
    table: (body.table as GenerateInput["table"]) ?? null,
    roles: (body.roles as GenerateInput["roles"]) ?? {},
    outputOptions: body.outputOptions as Partial<MapSpec["furniture"]> | undefined,
    geography:
      body.geography && (GEO_LEVELS as readonly string[]).includes(String((body.geography as { level?: string }).level))
        ? (body.geography as GenerateInput["geography"])
        : undefined,
  };

  const revision = body.previousSpec
    ? {
        previousSpec: parseMapSpec(body.previousSpec),
        revisionRequest: body.revisionRequest ? String(body.revisionRequest) : undefined,
      }
    : undefined;

  let explicitResearch = body.researchRequested === true;
  if (revision && existing) {
    input.table = existing.uploaded_data ? { ...existing.uploaded_data, rowCount: existing.uploaded_data.rows.length } : null;
    input.roles = existing.uploaded_data?.roles ?? revision.previousSpec.data;
  } else if (input.table?.rows.length === 1 && input.roles?.nameField &&
      !input.roles.valueField && !input.roles.latField && !input.roles.lonField &&
      isResearchInstruction(String(input.table.rows[0][input.roles.nameField] ?? ""))) {
    explicitResearch = true;
    input.table = null;
    input.roles = {};
    input.geography = undefined;
  }

  const userTitle = body.title ? String(body.title).trim() || undefined : undefined;
  const brief = readBrief(input.vibe ?? "", { hasData: Boolean(input.table?.rows.length) });
  const needsResearch = !revision && !input.table?.rows.length && wantsResearch(brief, explicitResearch) &&
    !(brief.intent === "footprint" && brief.countries.length > 1 && !brief.units);
  const research = needsResearch ? await researchMap(brief, req.signal) : null;
  if (research) {
    input.table = research.table;
    input.roles = research.roles;
    input.geography = research.geography;
  }

  if (!revision && !research && input.roles?.latField && input.roles.lonField &&
      (!input.geography || input.geography.level === "country" || input.geography.level === "city")) {
    const { latField, lonField } = input.roles;
    const points = input.table?.rows.slice(0, 5000).flatMap((row) => {
      const lat = asCoordinate(row[latField]);
      const lon = asCoordinate(row[lonField]);
      return lat !== null && lon !== null && Math.abs(lat) < 89.9 && Math.abs(lon) <= 180 ? [{ lat, lon }] : [];
    }) ?? [];
    if (localPointBounds(points)) input.geography = { level: "city" };
  }

  // The engine designs from verified rows and the brief.
  const facts = { table: input.table, roles: input.roles, resolved: input.geography, userTitle };
  const run = plan({ ...facts, prompt: input.vibe ?? "" });
  const lockedType =
    !research && !revision && body.mapTypeLocked && typeof body.mapType === "string" && (MAP_TYPES as readonly string[]).includes(body.mapType)
      ? (body.mapType as MapSpec["mapType"])
      : undefined;
  const previousResearch = revision?.previousSpec.research;
  const missing = research || (previousResearch && input.table?.rows.length) ? null : missingMapInput(run.brief, input.table, input.roles);
  if (missing || (needsResearch && !research)) return NextResponse.json({
    error: "needsData",
    message: needsResearch
      ? `We couldn't verify enough public data for this brief. Try naming a metric, date or source. ${missing ?? "You can also add data directly."}`
      : missing,
  }, { status: 422 });
  const baseline = lockedType && (input.table?.rows.length || lockedType === "reference") ? parseMapSpec({ ...run.plan.spec, mapType: lockedType }) : run.plan.spec;

  let spec: MapSpec;
  let engine: "claude" | "rules" = "rules";
  let rationale: unknown = null;
  let aiDecisions: Decision[] | undefined;
  try {
    const localLocator = input.geography?.level === "city" && Boolean(input.roles?.latField && input.roles.lonField) && !input.roles?.valueField;
    if (hasAnthropic() && !research && !previousResearch && !localLocator) {
      const d = await generateMapSpecWithClaude(input, revision, { brief: run.brief, spec: baseline });
      spec = d.spec;
      rationale = d.rationale;
      aiDecisions = d.decisions;
      engine = "claude";
    } else if (revision?.revisionRequest && revision.previousSpec) {
      spec = applyRevisionHeuristic(revision.previousSpec, revision.revisionRequest);
    } else {
      spec = baseline;
    }
  } catch (err) {
    console.error("generate-spec: AI designer unavailable, using the rulebook:", err);
    spec = revision?.revisionRequest && revision.previousSpec ? applyRevisionHeuristic(revision.previousSpec, revision.revisionRequest) : baseline;
    engine = "rules";
  }

  // Branding and the user's own furniture toggles always win.
  if (body.branding && typeof body.branding === "object") spec = parseMapSpec({ ...spec, branding: body.branding });
  if (body.outputOptions) spec = parseMapSpec({ ...spec, furniture: { ...spec.furniture, ...(body.outputOptions as object) } });
  if (lockedType && (input.table?.rows.length || lockedType === "reference")) spec = parseMapSpec({ ...spec, mapType: lockedType });
  if (!input.table?.rows.length) {
    spec = parseMapSpec({ ...spec, mapType: baseline.mapType, data: baseline.data });
  }
  // The AI may not drag a first draft back to terrain-and-rivers looks the customer never asked for.
  const OLD_LOOKS = ["atlas", "classic", "minimal"];
  if (!revision && !run.brief.style && OLD_LOOKS.includes(spec.style) && !OLD_LOOKS.includes(baseline.style))
    spec = parseMapSpec({ ...spec, style: baseline.style });

  // Every spec, rulebook's, AI's or revised, passes the engine's checks.
  spec = finalize(spec, run, facts, { aiDecisions, revision: revision?.revisionRequest });
  // Titles: the customer's own title, word for word. Otherwise a plain third-person title
  // ("Public Universities in Zambia, 2026"); anything that reads like a question or a pitch
  // falls back to the rulebook's.
  const titleAsked = Boolean(revision?.revisionRequest && /title|call it|name it|heading/i.test(revision.revisionRequest));
  if (userTitle && !titleAsked) spec = parseMapSpec({ ...spec, title: noDash(userTitle) });
  else if (!titleAsked && !isPlainTitle(spec.title)) spec = parseMapSpec({ ...spec, title: (revision?.previousSpec.title && isPlainTitle(revision.previousSpec.title) ? revision.previousSpec.title : run.plan.spec.title) });

  if (revision && !/\b(layout|composition|page design|atlas plate)\b/i.test(revision.revisionRequest ?? "")) {
    spec = parseMapSpec({ ...spec, page: { ...spec.page, layout: revision.previousSpec.page.layout } });
  }

  // Fonts: what the customer picked, kept through every change.
  const FONT = /^[A-Za-z0-9][A-Za-z0-9 ]{1,40}$/;
  const f = body.fonts as { title?: unknown; text?: unknown } | undefined;
  if (revision) {
    const previous = revision.previousSpec;
    spec = parseMapSpec({
      ...spec, typography: previous.typography,
      page: { ...spec.page, destination: previous.page.destination },
      data: { ...spec.data, units: previous.data.units },
      dataSource: previous.dataSource, dataDate: previous.dataDate,
      placeCorrections: previous.placeCorrections, coordinateCorrections: previous.coordinateCorrections,
    });
  }
  else if (f && typeof f.title === "string" && typeof f.text === "string" && FONT.test(f.title) && FONT.test(f.text))
    spec = parseMapSpec({ ...spec, typography: { title: f.title, text: f.text } });

  if (research) {
    spec = parseMapSpec({
      ...spec,
      mapType: baseline.mapType, geography: research.geography,
      title: userTitle ? noDash(userTitle) : research.title, subtitle: research.subtitle,
      dataDate: research.date, dataSource: research.research.sources.map((source) => source.title).join(" · ").slice(0, 240),
      research: research.research, caption: research.research.method,
      source: ["Boundaries: Natural Earth", research.locationAttribution].filter(Boolean).join(" · "),
      furniture: { ...spec.furniture, caption: true, source: true, labels: true },
      data: { ...spec.data, valueLabel: research.label, valueFormat: research.valueFormat ?? ",~g" },
      decisions: [...(spec.decisions ?? []).filter(({ topic }) => topic !== "Title" && topic !== "Geography"),
        { rule: "D1", topic: "Research", choice: research.label, because: research.research.method, by: "data" }],
    });
  } else if (revision && previousResearch) {
    const previous = revision.previousSpec;
    spec = parseMapSpec({
      ...spec, research: previousResearch, data: previous.data, mapType: previous.mapType,
      dataDate: previous.dataDate, dataSource: previous.dataSource, source: previous.source,
      caption: previous.caption, subtitle: previous.subtitle, title: titleAsked ? spec.title : previous.title,
      decisions: [...(spec.decisions ?? []).filter(({ topic }) => topic !== "Title"),
        { rule: "D1", topic: "Research", choice: previous.data.valueLabel ?? "Public sources", because: previousResearch.method, by: "data" }],
    });
  }

  // The look and colours picked in the wizard always win.
  const look = typeof body.look === "string" && (MAP_STYLES as readonly string[]).includes(body.look) ? (body.look as MapSpec["style"]) : undefined;
  const pal =
    typeof body.palette === "string" && (/^#[0-9a-f]{6}$/i.test(body.palette) || PALETTES_BY_KIND.sequential.includes(body.palette)) ? body.palette : undefined;
  if (!revision && (look || pal)) {
    const picked: Decision[] = [];
    if (look) picked.push({ rule: "U1", topic: "Style", choice: look, because: "You picked this look.", by: "brief" });
    const recolour = pal && spec.mapType !== "categorical_point" && paletteKind(spec.symbology.palette) !== "diverging";
    if (recolour) picked.push({ rule: "U2", topic: "Colour", choice: pal!, because: "You picked these colours.", by: "brief" });
    spec = parseMapSpec({
      ...spec,
      style: look ?? spec.style,
      symbology: recolour ? { ...spec.symbology, palette: pal!, paletteKind: "sequential", reverse: false } : spec.symbology,
      decisions: [...(spec.decisions ?? []).filter((d) => !(look && d.topic === "Style") && !(recolour && d.topic === "Colour")), ...picked],
    });
  }
  // Rows implied by the brief itself ("where we work: Kenya, Uganda, Tanzania").
  const impliedRows = !input.table?.rows.length ? run.plan.rows ?? null : null;

  // Both first drafts and revisions persist before the response. Payment belongs to the UUID.
  let savedId = existing?.id ?? null;
  const sb = getServiceSupabase();
  if (user && sb) {
    const fields = {
      industry: input.industry,
      custom_industry: input.customIndustry ?? null,
      vibe_prompt: input.vibe || null,
      answers: input.answers ?? {},
      uploaded_data: input.table
        ? { ...input.table, rowCount: Math.min(input.table.rows.length, 5000), rows: input.table.rows.slice(0, 5000), roles: input.roles }
        : impliedRows
          ? { columns: ["Country"], rows: impliedRows, rowCount: impliedRows.length, roles: { nameField: "Country" } }
          : null,
      map_spec: spec,
    };
    const result = existing
      ? await sb.from("map_jobs").update(fields).eq("id", existing.id).eq("user_id", user.id).is("deleted_at", null).select("id").single()
      : await sb.from("map_jobs").insert({ ...fields, user_id: user.id, status: "preview", output_options: spec.furniture }).select("id").single();
    if (result.error || !result.data?.id) {
      console.error("map_jobs persistence failed:", result.error?.code);
      return NextResponse.json({ error: "Map could not be saved" }, { status: 503 });
    }
    savedId = result.data.id;
  }

  return NextResponse.json({ spec, mapId: savedId, jobId: savedId, engine, rationale, rows: research?.table.rows ?? impliedRows, researchedTable: research?.table, researchedRoles: research?.roles });
}

/** A title states what and where, in the third person. No questions, no pitch, no "map of". */
function isPlainTitle(t: string): boolean {
  const x = t.trim();
  if (!x || /[?!]/.test(x)) return false;
  if (/^(where|how|why|what|which|who|when|here|this|these|see|explore|discover|meet|map\b|a map|the map|mapping|showing|visuali[sz]ing|tracking|inside|behind)/i.test(x)) return false;
  if (/\b(you|your|our|we|us)\b/i.test(x)) return false;
  if (/\b(are|is)\s*$/i.test(x)) return false;
  return true;
}
