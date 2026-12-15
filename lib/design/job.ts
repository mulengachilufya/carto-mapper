/**
 * What a design step needs, built the same way by the brief endpoint and by the
 * step endpoint that continues the work: the engine run, the evidence the AI's words
 * are checked against, and the customer's fixed choices.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DesignLock, MapSpec } from "@/lib/mapspec/schema";
import { DEFAULT_MAP_FONT } from "@/lib/mapspec/schema";
import type { ColumnRoles, ParsedTable, Row } from "@/lib/data/parse";
import { plan, type Facts } from "@/lib/engine";
import { countryFeature } from "@/lib/engine/shape";
import type { Evidence } from "@/lib/engine/grounding";
import type { DesignJob } from "./loop";

export interface JobInput {
  vibe: string;
  answers?: Record<string, string>;
  table: ParsedTable | null;
  roles?: ColumnRoles;
  resolved?: Facts["resolved"];
  userTitle?: string;
  /** The change the customer asked for, and the map it applies to. */
  revision?: { request: string; previous: MapSpec };
  /** The checked spec the designer starts from (its words count as evidence). */
  base: MapSpec;
  /** Rows the renderer draws when there is no table (places named in the brief). */
  impliedRows?: Record<string, unknown>[] | null;
}

/**
 * What the boundaries themselves say ("47 units"): a reference map can state how many
 * prefectures or states it draws without a table to back it.
 */
function boundaryFacts(spec: MapSpec): string {
  const level = spec.geography.level === "admin2" ? 2 : ["admin1", "country"].includes(spec.geography.level) ? 1 : 0;
  const name = level && spec.geography.region ? countryFeature(spec.geography.region)?.properties.name : undefined;
  if (!name) return "";
  try {
    const dir = join(process.cwd(), "public", "geodata", "subdivisions");
    const entry = (JSON.parse(readFileSync(join(dir, "index.json"), "utf8")) as Record<string, { iso: string; levels: number[] }>)[name];
    if (!entry?.levels.includes(level)) return "";
    const topology = JSON.parse(readFileSync(join(dir, `${entry.iso}-${level}.json`), "utf8")) as { objects: Record<string, { geometries: { properties?: { name?: string } }[] }> };
    const units = new Set(Object.values(topology.objects)[0].geometries.map((g) => g.properties?.name).filter(Boolean));
    return units.size ? `The boundaries draw ${units.size} units in ${spec.geography.region}.` : "";
  } catch {
    return "";
  }
}

export function evidenceFor(i: JobInput): Evidence {
  const s = i.base;
  const rows = i.table?.rows.length ? i.table.rows : i.impliedRows ?? [];
  return {
    asked: [i.vibe, ...Object.values(i.answers ?? {}), i.revision?.request, i.userTitle].filter(Boolean).join("\n"),
    rows,
    nameField: i.roles?.nameField,
    valueField: i.roles?.valueField,
    text: [
      i.table?.columns.join(", ") ?? "",
      s.title, s.subtitle ?? "", s.caption ?? "", s.data.valueLabel ?? "", s.data.units ?? "",
      s.source ?? "", s.dataSource ?? "", s.dataDate ?? "",
      s.research ? `${s.research.method} ${s.research.sources.map((x) => x.title).join(" ")}` : "",
      i.revision ? [i.revision.previous.title, i.revision.previous.subtitle ?? "", i.revision.previous.caption ?? ""].join(" ") : "",
      s.mapType === "reference" || s.mapType === "footprint" ? boundaryFacts(s) : "",
    ].filter(Boolean),
  };
}

export function buildJob(i: JobInput): DesignJob {
  const facts = { table: i.table, roles: i.roles, resolved: i.resolved, userTitle: i.userTitle };
  return {
    run: plan({ ...facts, prompt: i.vibe }),
    facts,
    vibe: i.vibe,
    answers: i.answers,
    revision: i.revision,
    evidence: evidenceFor(i),
    rows: i.table?.rows.length ? i.table.rows : ((i.impliedRows ?? []) as Row[]),
  };
}

/** The customer's choices the designer must keep, from what they sent and asked. */
export function locksFor(o: {
  userTitle?: boolean;
  researched?: boolean;
  look?: boolean;
  palette?: boolean;
  fonts?: { title: string; text: string } | null;
  lockedType?: boolean;
  outputOptions?: boolean;
  revisionRequest?: string;
}): DesignLock[] {
  const locks = new Set<DesignLock>();
  const r = o.revisionRequest ?? "";
  if (o.userTitle && !/title|call it|name it|heading/i.test(r)) locks.add("title");
  if (o.researched) ["words", "mapType", "geography"].forEach((l) => locks.add(l as DesignLock));
  if (o.look) locks.add("style");
  if (o.palette) locks.add("palette");
  if (o.fonts && !(o.fonts.title === DEFAULT_MAP_FONT && o.fonts.text === DEFAULT_MAP_FONT)) locks.add("fonts");
  if (o.lockedType) locks.add("mapType");
  if (o.outputOptions) locks.add("furniture");
  if (o.revisionRequest !== undefined) {
    // A change request keeps the fonts and page layout unless it asks about them.
    if (!/\b(font|typeface|type ?face|lettering|serif|sans)\b/i.test(r)) locks.add("fonts");
    if (!/\b(layout|composition|page design|atlas plate)\b/i.test(r)) locks.add("layout");
  }
  return [...locks];
}
