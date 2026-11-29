"use client";

import { useState } from "react";
import { useCountries } from "@/components/cartography/useCountries";
import type { JobRow } from "@/lib/jobs";
import type { MapSpec } from "@/lib/mapspec/schema";
import { PreviewStep } from "./PreviewStep";
import type { Row } from "@/lib/data/parse";

const noRows: Row[] = [];

export function SavedMapEditor({ mapId, initialSpec, table, prompt, returningFromPayment }: {
  mapId: string;
  initialSpec: MapSpec;
  table: JobRow["uploaded_data"];
  prompt: string;
  returningFromPayment: boolean;
}) {
  const [spec, setSpec] = useState(initialSpec);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const { geo } = useCountries();

  async function revise(text: string) {
    setBusy(true);
    setError(false);
    try {
      const response = await fetch("/api/generate-spec", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mapId, vibe: prompt, previousSpec: spec, revisionRequest: text, geography: spec.geography,
          table: table && { ...table, rowCount: table.rows.length }, roles: table?.roles ?? spec.data,
          branding: spec.branding,
        }),
      });
      if (!response.ok) throw new Error("Could not save change");
      const result = await response.json();
      setSpec(result.spec);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return <>
    {error && <p role="alert" className="mb-4 text-sm text-red-700">The change could not be saved. Try again.</p>}
    <PreviewStep geo={geo} spec={spec} data={table?.rows ?? noRows} setSpec={setSpec} onRevise={revise}
      onBack={() => window.location.assign("/account")} mapId={mapId} returningFromPayment={returningFromPayment} busy={busy} />
  </>;
}
