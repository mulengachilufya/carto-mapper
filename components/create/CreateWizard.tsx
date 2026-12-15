"use client";

import { useMemo, useState } from "react";
import { useCountries } from "@/components/cartography/useCountries";
import { Stepper } from "./Stepper";
import { BriefStep, type ContextFile } from "./BriefStep";
import { LookStep } from "./LookStep";
import type { RawExtract } from "@/lib/mapspec/extract";
import { buildResult } from "@/lib/mapspec/extractTable";
import { BrandStep } from "./BrandStep";
import { PreviewStep } from "./PreviewStep";
import { useDesignSteps } from "./useDesignSteps";
import type { ParsedTable, ColumnRoles } from "@/lib/data/parse";
import type { MapSpec, GeoLevel } from "@/lib/mapspec/schema";
import { resolvePlaces, type Resolution } from "@/lib/data/resolve";
import { readBrief } from "@/lib/engine/brief";
import { wantsResearch } from "@/lib/engine/research-intent";
import { Button } from "@/components/ui/Button";

interface Brand {
  title: string;
  organisation: string;
  logoDataUrl: string | null;
  notes: string;
}

function recommendType(roles: ColumnRoles | null, prompt: string, resolution: Resolution | null): string {
  const p = prompt.toLowerCase();
  // Region names (countries, provinces, districts) → shade them; sites → mark them.
  const kind = resolution?.reading.kind;
  if (kind === "countries" || kind === "provinces" || kind === "districts") {
    return roles?.valueField ? "choropleth" : "footprint";
  }
  if (roles?.latField && roles?.lonField) {
    if (roles.categoryField) return "categorical_point";
    if (roles.valueField) return "proportional_symbol";
    return "point";
  }
  if (roles?.nameField && roles?.valueField) return "choropleth";
  if (roles?.nameField) return "footprint";
  // No data: follow the engine's reading of the sentence.
  const b = readBrief(prompt);
  if (b.intent === "footprint") return "footprint";
  if (b.intent === "locations") return "point";
  if (b.intent === "thematic") return b.place?.kind === "country" && !b.units ? "proportional_symbol" : "choropleth";
  if (/where we work|footprint|presence|reach|member states|countries we/.test(p)) return "footprint";
  return "reference";
}

export function CreateWizard() {
  const { geo } = useCountries("50m");
  const [step, setStep] = useState(0);

  const [prompt, setPrompt] = useState("");
  const [table, setTable] = useState<ParsedTable | null>(null);
  const [roles, setRoles] = useState<ColumnRoles | null>(null);
  // The engine picks the map type from the data; people pick the look and colours.
  const [researchRequested, setResearchRequested] = useState(false);
  const [mapType, setMapType] = useState<string | null>(null);
  const [look, setLook] = useState<MapSpec["style"] | null>(null);
  const [palette, setPalette] = useState<string | null>(null);
  const [fonts, setFonts] = useState({ title: "Carlito", text: "Carlito" });
  // Sample values the engine asked for when the brief described data it didn't include.
  const [sample, setSample] = useState<{ table: ParsedTable; roles: ColumnRoles } | null>(null);
  const [brand, setBrand] = useState<Brand>({ title: "", organisation: "", logoDataUrl: null, notes: "" });
  const [files, setFiles] = useState<ContextFile[]>([]);
  // Where the data says the map is (e.g. "the states of Mexico"), found by the resolver.
  const [resolution, setResolution] = useState<Resolution | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [extractionDraft, setExtractionDraft] = useState<RawExtract | null>(null);

  // The map on screen, and the AI designer's remaining steps on it.
  const steps = useDesignSteps<MapSpec | null>(null);
  const spec = steps.spec;
  const [jobId, setJobId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recommended = recommendType(roles, prompt, resolution);
  const rows = useMemo(() => table?.rows ?? sample?.table.rows ?? [], [table, sample]);
  const geography: { level: GeoLevel; region?: string } | undefined = resolution
    ? { level: resolution.level, region: resolution.region }
    : undefined;

  async function generate(opts?: { previousSpec?: MapSpec; revisionRequest?: string }) {
    const gen = steps.begin();
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch("/api/generate-spec", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          industry: "custom",
          vibe: prompt,
          table: table ?? (opts?.previousSpec ? sample?.table : undefined),
          roles: roles ?? (opts?.previousSpec ? sample?.roles : undefined),
          mapType,
          mapTypeLocked: false,
          researchRequested,
          look: opts?.previousSpec ? undefined : look ?? undefined,
          palette: opts?.previousSpec ? undefined : palette ?? undefined,
          fonts: opts?.previousSpec ? undefined : fonts,
          geography: opts?.previousSpec?.geography ?? geography,
          title: brand.title || undefined,
          branding: {
            organisation: brand.organisation || undefined,
            logoDataUrl: brand.logoDataUrl || undefined,
            notes: brand.notes || undefined,
          },
          mapId: jobId,
          previousSpec: opts?.previousSpec,
          revisionRequest: opts?.revisionRequest,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401) {
        window.location.assign(`/signup?next=${encodeURIComponent("/create")}`);
        return;
      }
      if (res.status === 422) {
        setError(String(json.message));
        setStep(0);
        return;
      }
      if (res.status === 429) {
        setError(String(json.message ?? "You've reached the limit for now. Please try again later."));
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!steps.isCurrent(gen)) return;
      const next = json.spec as MapSpec;
      if (!opts?.previousSpec) {
        // Country names supplied explicitly in a footprint brief.
        let s2: { table: ParsedTable; roles: ColumnRoles } | null = null;
        if (json.researchedTable && json.researchedRoles) {
          s2 = { table: json.researchedTable, roles: json.researchedRoles };
        } else if (!table && Array.isArray(json.rows) && json.rows.length) {
          s2 = { table: { columns: Object.keys(json.rows[0]), rows: json.rows, rowCount: json.rows.length }, roles: { nameField: next.data.nameField } };
        }
        setSample(s2);
      }
      setJobId(json.mapId ?? null);
      setStep(3);
      const sentTable = table ?? (opts?.previousSpec ? sample?.table : undefined);
      const sentRoles = roles ?? (opts?.previousSpec ? sample?.roles : undefined);
      steps.received(gen, next, json.mapId ?? null, {
        vibe: prompt,
        table: sentTable ?? json.researchedTable ?? undefined,
        roles: sentRoles ?? json.researchedRoles ?? undefined,
        rows: Array.isArray(json.rows) ? json.rows : [],
      }, Number(json.pending) || 0);
    } catch {
      setError("Something went wrong designing the map. Please try again.");
    } finally {
      setGenerating(false);
    }
  }

  async function startMapType(requestResearch: boolean) {
    setError(null);
    setResearchRequested(requestResearch);
    if (!table && files.length) {
      setExtracting(true);
      try {
        const res = await fetch("/api/extract", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt, files }),
        });
        if (res.status === 429) {
          setError(String((await res.json().catch(() => ({}))).message ?? "Please try again later, or paste a table."));
          return;
        }
        if (!res.ok) throw new Error("Extraction failed");
        const draft = (await res.json()) as RawExtract;
        if (!draft.places?.length) {
          setError("I couldn't read any usable records from the files. Paste a list or upload a table.");
          return;
        }
        setExtractionDraft(draft);
      } catch {
        setError("I couldn't read the attachments. Try again or upload a table.");
      } finally {
        setExtracting(false);
      }
      return;
    }
    setMapType((t) => t ?? recommended);
    setStep(1);
  }

  async function acceptExtraction(draft: RawExtract) {
    const result = buildResult({ ...draft.meta, places: draft.places });
    if (!result.table || !result.roles) return;
    setExtracting(true);
    try {
      const resolved = geo
        ? await resolvePlaces(result.table, result.roles, { geo, prompt }).catch(() => null)
        : null;
      setTable(resolved?.table ?? result.table);
      setRoles(resolved?.roles ?? result.roles);
      setResolution(resolved);
      setMapType(result.mapType ?? null);
      setExtractionDraft(null);
      setStep(1);
    } finally {
      setExtracting(false);
    }
  }

  return (
    <div>
      <Stepper step={step} />

      {error && (
        <p className="mx-auto mt-5 max-w-2xl rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="mt-8">
        {step === 0 && extractionDraft && (
          <section className="mx-auto max-w-3xl">
            <h2 className="display text-3xl font-semibold text-ink">Review extracted records</h2>
            <p className="mt-2 text-muted">Compare the places and values with your files before using them on a map.</p>
            {extractionDraft.checks?.map((check) => <p key={check} className="mt-2 text-sm text-muted">{check}</p>)}
            <ul className="mt-4 max-h-96 divide-y divide-line overflow-auto rounded-lg border border-line">
              {extractionDraft.places.map((place, index) => (
                <li key={index} className="px-4 py-3">
                  <p className="font-medium text-ink">
                    {[place.name, place.value, place.category, place.lat != null && place.lon != null ? `${place.lat}, ${place.lon}` : null]
                      .filter((value) => value != null).join(" · ")}
                  </p>
                  <p className="mt-1 text-sm text-muted">{place.file} · {place.evidence}</p>
                </li>
              ))}
            </ul>
            <div className="mt-5 flex justify-between gap-3">
              <Button variant="ghost" disabled={extracting} onClick={() => setExtractionDraft(null)}>Back to files</Button>
              <Button disabled={extracting} onClick={() => acceptExtraction(extractionDraft)}>Use these records</Button>
            </div>
          </section>
        )}
        {step === 0 && !extractionDraft && (
          <BriefStep
            geo={geo}
            prompt={prompt}
            table={table}
            roles={roles}
            files={files}
            onPromptChange={setPrompt}
            onData={(t, r, res) => {
              setTable(t);
              setRoles(r);
              setResolution(res);
            }}
            onFilesChange={setFiles}
            onNext={startMapType}
            extracting={extracting}
          />
        )}

        {step === 1 && (
          <LookStep
            look={look}
            palette={palette}
            onLook={setLook}
            onPalette={setPalette}
            fonts={fonts}
            onFonts={setFonts}
            onBack={() => setStep(0)}
            onNext={() => setStep(2)}
          />
        )}

        {step === 2 && (
          <BrandStep
            title={brand.title}
            organisation={brand.organisation}
            logoDataUrl={brand.logoDataUrl}
            notes={brand.notes}
            onChange={(patch) => setBrand((b) => ({ ...b, ...patch }))}
            onBack={() => setStep(1)}
            onGenerate={() => generate()}
            generating={generating}
            researching={!table && wantsResearch(readBrief(prompt), researchRequested)}
          />
        )}

        {step === 3 && spec && (
          <PreviewStep
            geo={geo}
            spec={spec}
            data={rows}
            setSpec={steps.setSpec}
            onRevise={(text) => generate({ previousSpec: spec, revisionRequest: text })}
            onBack={() => setStep(2)}
            busy={generating}
            refining={steps.refining}
            serverSpec={steps.serverSpec}
            mapId={jobId}
          />
        )}
      </div>
    </div>
  );
}
