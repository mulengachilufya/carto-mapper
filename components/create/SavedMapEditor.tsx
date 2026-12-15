"use client";

import { useState } from "react";
import { useCountries } from "@/components/cartography/useCountries";
import type { JobRow } from "@/lib/jobs";
import type { MapSpec } from "@/lib/mapspec/schema";
import { PreviewStep } from "./PreviewStep";
import { useDesignSteps } from "./useDesignSteps";
import type { Row } from "@/lib/data/parse";

const noRows: Row[] = [];

export function SavedMapEditor({ mapId, initialSpec, table, prompt, returningFromPayment }: {
  mapId: string;
  initialSpec: MapSpec;
  table: JobRow["uploaded_data"];
  prompt: string;
  returningFromPayment: boolean;
}) {
  // A revision gets the AI designer's remaining steps here too, as it does while creating.
  const steps = useDesignSteps(initialSpec);
  const spec = steps.spec;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { geo } = useCountries();

  async function revise(text: string) {
    const gen = steps.begin();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/generate-spec", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mapId, vibe: prompt, previousSpec: spec, revisionRequest: text, geography: spec.geography,
          table: table && { ...table, rowCount: table.rows.length }, roles: table?.roles ?? spec.data,
          branding: spec.branding,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 429) {
        setError(String(result.message ?? "You've reached the limit for now. Please try again later."));
        return;
      }
      if (!response.ok) throw new Error("Could not save change");
      if (!steps.isCurrent(gen)) return;
      steps.received(gen, result.spec as MapSpec, mapId, { vibe: prompt, rows: [] }, Number(result.pending) || 0);
    } catch {
      setError("The change could not be saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    {error && <p role="alert" className="mb-4 text-sm text-red-700">{error}</p>}
    <PreviewStep geo={geo} spec={spec} data={table?.rows ?? noRows} setSpec={steps.setSpec} onRevise={revise}
      onBack={() => window.location.assign("/account")} mapId={mapId} returningFromPayment={returningFromPayment} busy={busy}
      refining={steps.refining} serverSpec={steps.serverSpec} />
  </>;
}
