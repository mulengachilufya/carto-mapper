"use client";

import { useMemo, useState } from "react";
import type { FeatureCollection } from "geojson";
import { geoContains } from "d3-geo";
import { auditCoordinates, auditPlaces, chooseJoin, joinScope, SYMBOL_TYPES, usesNamedAreas, type RegionJoin } from "@/lib/cartography/join";
import { centroidOf, findCountry, normalizeName, type CountryFeature } from "@/lib/cartography/geo";
import { asCoordinate, type Row } from "@/lib/data/parse";
import type { MapSpec } from "@/lib/mapspec/schema";
import { useSubdivisions } from "@/components/cartography/useSubdivisions";

const STATUS = {
  matched: "Matched",
  ambiguous: "Ambiguous",
  unmapped: "Unmapped",
  missing: "Missing value",
  conflict: "Conflicting values",
} as const;
const PAGE_SIZE = 20;

type ReviewRow = {
  index: number;
  input: string;
  status: keyof typeof STATUS;
  corrected: boolean;
  value: number | null;
  detail?: string;
  candidates?: CountryFeature[];
};

const inputClass = "w-full rounded-md border border-line bg-paper px-2.5 py-2 text-sm text-ink";

export function MatchReview({ geo, spec, rows, setSpec }: {
  geo: FeatureCollection | null;
  spec: MapSpec;
  rows: Row[];
  setSpec: (spec: MapSpec) => void;
}) {
  const subdivisions = useSubdivisions(spec, geo);
  const [filter, setFilter] = useState<"all" | "issues">("issues");
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);
  const { region, level } = spec.geography;
  const local = Boolean(geo && region && ["country", "admin1", "admin2", "city"].includes(level) && findCountry(geo, region));
  const named = usesNamedAreas(spec);
  const coordinates = !named && SYMBOL_TYPES.has(spec.mapType) && spec.data.latField && spec.data.lonField;

  const review = useMemo((): { rows: ReviewRow[]; join?: RegionJoin } | null => {
    if (named && geo && (!local || subdivisions)) {
      const join = chooseJoin(rows.map((row) => String(row[spec.data.nameField!] ?? "")), geo, subdivisions, level);
      return {
        join,
        rows: auditPlaces(rows, join, spec).entries.map((entry) => ({
          ...entry, detail: entry.feature?.properties.name, candidates: entry.options,
        })),
      };
    }
    if (coordinates) return {
      rows: auditCoordinates(rows, spec).map((entry) => ({
        ...entry,
        detail: entry.lat === null || entry.lon === null ? undefined : `${entry.lat}, ${entry.lon}`,
      })),
    };
    return null;
  }, [coordinates, geo, level, local, named, rows, spec, subdivisions]);

  if ((!named && !coordinates) || !rows.length) return null;
  if (!review) return <p className="mt-4 text-sm text-muted" role="status">Loading boundaries for match review…</p>;

  const counts = { matched: 0, ambiguous: 0, unmapped: 0, missing: 0, conflict: 0 };
  for (const row of review.rows) counts[row.status]++;
  const issues = review.rows.length - counts.matched;
  const filtered = filter === "issues" && issues ? review.rows.filter((row) => row.status !== "matched") : review.rows;
  const pageCount = Math.ceil(filtered.length / PAGE_SIZE);
  const activePage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE);
  const join = review.join;
  const boundaryLabel = join?.level === "adm2" ? "Districts" : join?.level === "adm1" ? "Provinces or states" : "Countries";

  function savePlace(row: ReviewRow, boundary: string) {
    if (!join) return;
    const next = { ...spec.placeCorrections };
    if (boundary) next[row.index] = { input: row.input, scope: joinScope(spec, join), boundary };
    else delete next[row.index];
    setSpec({ ...spec, placeCorrections: next });
    setEditing(null);
  }

  function saveCoords(row: ReviewRow, value?: { lat: number; lon: number }) {
    const next = { ...spec.coordinateCorrections };
    if (value) next[row.index] = { input: row.input, ...value };
    else delete next[row.index];
    setSpec({ ...spec, coordinateCorrections: next });
    setEditing(null);
  }

  return (
    <details className="mt-4 rounded-xl border border-line bg-paper p-4 text-sm" open={issues > 0}>
      <summary className="cursor-pointer font-semibold text-ink">Geography matches · {counts.matched} of {rows.length} rows ready</summary>
      <p className="mt-2 text-muted">
        {counts.ambiguous} ambiguous · {counts.unmapped} unmapped · {counts.missing} missing values · {counts.conflict} conflicts
      </p>
      {join && <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-muted">Matching against {boundaryLabel.toLowerCase()}.</span>
        {local && <select aria-label="Boundary level" value={level} className="rounded-md border border-line bg-paper px-2 py-1"
          onChange={(event) => setSpec({ ...spec, geography: { ...spec.geography, level: event.target.value as MapSpec["geography"]["level"] } })}>
          {level === "city" && <option value="city">City context</option>}
          <option value="country">Automatic</option>
          <option value="admin1">Provinces or states</option>
          <option value="admin2">Districts</option>
        </select>}
      </div>}
      {join?.features.length === 0 && <p className="mt-2 text-muted">No boundaries are available at this level for this map.</p>}
      <label className="mt-3 block text-muted">
        Show rows
        <select value={filter === "issues" && issues ? "issues" : "all"} className="ml-2 rounded-md border border-line bg-paper px-2 py-1"
          onChange={(event) => { setFilter(event.target.value === "issues" ? "issues" : "all"); setPage(0); }}>
          <option value="all">All rows</option>
          {!!issues && <option value="issues">Rows to review</option>}
        </select>
      </label>
      {!!counts.conflict && <p className="mt-2 text-muted">Different values for the same boundary are left off the map. Change a row’s boundary if it refers to a different place.</p>}
      <ol className="mt-3 divide-y divide-line">
        {visible.map((row) => {
          const coords = spec.data.latField && spec.data.lonField
            ? [rows[row.index][spec.data.latField], rows[row.index][spec.data.lonField]].map((value) => value ?? "").join(", ")
            : "";
          const original = join ? row.input || "Blank place name" : coords;
          return <li key={row.index} className="py-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 break-words">
                <p className="font-medium text-ink">Row {row.index + 1} · {original}</p>
                <p className="text-muted">{STATUS[row.status]}{row.detail ? ` · ${row.detail}` : ""}{row.corrected ? " · Manually set" : ""}
                  {row.value !== null && (join || spec.data.valueField) ? ` · Value ${row.value}` : ""}</p>
              </div>
              <button type="button" className="text-accent underline" onClick={() => setEditing(editing === row.index ? null : row.index)}>
                {editing === row.index ? "Cancel" : join ? "Change boundary" : "Change coordinates"}
              </button>
            </div>
            {editing === row.index && (join
              ? <BoundaryPicker join={join} row={row} provinces={subdivisions?.adm1} onPick={(key) => savePlace(row, key)} />
              : <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => {
                  event.preventDefault();
                  const fields = new FormData(event.currentTarget);
                  const lat = asCoordinate(String(fields.get("latitude") ?? ""));
                  const lon = asCoordinate(String(fields.get("longitude") ?? ""));
                  if (lat !== null && lon !== null) saveCoords(row, { lat, lon });
                }}>
                  <label className="max-w-28">Latitude<input name="latitude" type="number" step="any" min="-90" max="90" required className={inputClass} defaultValue={row.detail?.split(", ")[0]} /></label>
                  <label className="max-w-28">Longitude<input name="longitude" type="number" step="any" min="-180" max="180" required className={inputClass} defaultValue={row.detail?.split(", ")[1]} /></label>
                  <button className="rounded-md bg-accent px-3 py-2 text-white" type="submit">Save coordinates</button>
                </form>)}
            {editing === row.index && row.corrected && <button type="button" className="mt-2 text-accent underline"
              onClick={() => join ? savePlace(row, "") : saveCoords(row)}>Use original row</button>}
          </li>;
        })}
      </ol>
      {pageCount > 1 && <div className="mt-3 flex items-center justify-between gap-2 text-muted">
        <button type="button" className="text-accent disabled:opacity-40" disabled={activePage === 0} onClick={() => setPage(activePage - 1)}>Previous rows</button>
        <span>Page {activePage + 1} of {pageCount}</span>
        <button type="button" className="text-accent disabled:opacity-40" disabled={activePage === pageCount - 1} onClick={() => setPage(activePage + 1)}>Next rows</button>
      </div>}
    </details>
  );
}

function BoundaryPicker({ join, row, provinces, onPick }: {
  join: RegionJoin;
  row: ReviewRow;
  provinces?: FeatureCollection;
  onPick: (key: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const choice = normalizeName(query);
  const choices = choice ? join.features.filter((entry) => normalizeName(entry.properties.name).includes(choice))
    : row.candidates?.length ? row.candidates : join.features;
  return (
    <form className="mt-2 grid gap-2" onSubmit={(event) => { event.preventDefault(); if (selected) onPick(selected); }}>
      <input aria-label="Search boundaries" placeholder="Search boundaries" value={query}
        onChange={(event) => { setQuery(event.target.value); setSelected(""); }} className={inputClass} />
      <select aria-label="Choose boundary" value={selected} onChange={(event) => setSelected(event.target.value)} className={inputClass}>
        <option value="">Choose a boundary</option>
        {choices.slice(0, 40).map((feature) => {
          const name = feature.properties.name;
          const [lon, lat] = centroidOf(feature);
          const parent = join.level === "adm2" && provinces?.features.find((unit) => geoContains(unit, [lon, lat]))?.properties?.name;
          const context = join.level === "adm2" ? ` (${lat.toFixed(2)}, ${lon.toFixed(2)})` : "";
          return <option key={join.keyOf(feature)} value={join.keyOf(feature)}>{name}{parent ? `, ${parent}` : ""}{context}</option>;
        })}
      </select>
      {choices.length > 40 && <p className="text-muted">Showing the first 40 results. Search to narrow the list.</p>}
      {choices.length === 0 && <p className="text-muted">No boundaries found at this level.</p>}
      <button type="submit" className="justify-self-start rounded-md bg-accent px-3 py-2 text-white disabled:opacity-40" disabled={!selected}>Save match</button>
    </form>
  );
}
