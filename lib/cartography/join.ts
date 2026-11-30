import type { FeatureCollection } from "geojson";
import { asCoordinate, asNumber, type Row } from "@/lib/data/parse";
import type { GeoLevel, MapSpec } from "@/lib/mapspec/schema";
import { buildNameIndex, centroidOf, matchFeature, normalizeName, type CountryFeature } from "@/lib/cartography/geo";

/** Provinces/states (ADM1) and districts (ADM2) of the country a map is about. */
export interface Subdivisions {
  adm1?: FeatureCollection;
  adm2?: FeatureCollection;
}

export type JoinLevel = "country" | "adm1" | "adm2";

export interface RegionJoin {
  level: JoinLevel;
  /** Features a place name can join to at this level. */
  features: CountryFeature[];
  /** The feature a user's place name refers to, if any. */
  match: (name: string) => CountryFeature | undefined;
  candidates: (name: string) => CountryFeature[];
  /** Stable key for a matched feature (for value lookups). */
  keyOf: (f: CountryFeature) => string;
}

// Words people add to subdivision names that the boundary data usually omits.
const GENERIC = /\b(province|provincia|region|state|district|county|city|governorate|prefecture|municipality|department|division|oblast|of)\b/g;
const strip = (n: string) => n.replace(GENERIC, " ").replace(/\s+/g, " ").trim();

/** Name matcher for a set of provinces/districts (tolerates "Province", "State", hyphens…). */
export function subdivisionMatcher(fc: FeatureCollection) {
  const candidates = subdivisionIndex(fc);
  return (name: string) => uniqueCandidate(candidates(name));
}

function uniqueCandidate<T>(candidates: T[]) {
  return candidates.length === 1 ? candidates[0] : undefined;
}

function subdivisionIndex(fc: FeatureCollection) {
  const exact = new Map<string, CountryFeature[]>();
  const loose = new Map<string, CountryFeature[]>();
  for (const f of fc.features as CountryFeature[]) {
    const name = normalizeName(f.properties?.name ?? "");
    const stripped = strip(name);
    if (name) exact.set(name, [...(exact.get(name) ?? []), f]);
    if (stripped) loose.set(stripped, [...(loose.get(stripped) ?? []), f]);
  }
  return (name: string) => {
    const normalized = normalizeName(name);
    return exact.get(normalized) ?? loose.get(strip(normalized)) ?? [];
  };
}

/**
 * Decide which boundary set a table's place names refer to, countries, provinces
 * or districts, by how many names actually match, honouring the spec's level when
 * it has matches. A province table on a "country" map therefore still shades the
 * provinces instead of rendering an all-"No data" map.
 */
export function chooseJoin(
  names: string[],
  geo: FeatureCollection,
  subdivisions: Subdivisions | undefined,
  level: GeoLevel,
): RegionJoin {
  const countryIndex = buildNameIndex(geo);
  const candidates: RegionJoin[] = [
    {
      level: "country",
      features: geo.features as CountryFeature[],
      match: (n) => matchFeature(n, countryIndex),
      candidates: (n) => {
        const match = matchFeature(n, countryIndex);
        return match ? [match] : [];
      },
      keyOf: (f) => `c:${normalizeName(f.properties.name)}`,
    },
  ];
  for (const lvl of ["adm1", "adm2"] as const) {
    const fc = subdivisions?.[lvl];
    if (!fc?.features.length) continue;
    const find = subdivisionIndex(fc);
    const features = fc.features as CountryFeature[];
    const keys = new Map(features.map((feature) => {
      const name = normalizeName(feature.properties.name);
      const duplicates = find(feature.properties.name).length > 1;
      const location = duplicates ? ":" + centroidOf(feature).map((degree) => degree.toFixed(5)).join(",") : "";
      return [feature, `${lvl}:${name}${location}`];
    }));
    candidates.push({ level: lvl, features, candidates: find, match: (name) => uniqueCandidate(find(name)), keyOf: (f) => keys.get(f) ?? "" });
  }

  const unique = Array.from(new Set(names.map((n) => n.trim()).filter(Boolean)));
  const scored = candidates.map((c) => ({ c, hits: unique.filter((n) => c.match(n)).length }));
  const preferred = level === "admin1" ? "adm1" : level === "admin2" ? "adm2" : null;
  if (preferred) {
    const selected = candidates.find((c) => c.level === preferred);
    if (selected) return selected;
    return { level: preferred, features: [], candidates: () => [], match: () => undefined, keyOf: () => "" };
  }
  // Most matches wins; ties go to the coarser level (country, then provinces).
  return scored.reduce((best, s) => (s.hits > best.hits ? s : best)).c;
}

export const SYMBOL_TYPES = new Set(["proportional_symbol", "graduated_symbol", "dot", "point", "categorical_point"]);

export function usesNamedAreas(spec: MapSpec) {
  return Boolean(spec.data.nameField) && (spec.mapType === "choropleth" || spec.mapType === "footprint" ||
    (SYMBOL_TYPES.has(spec.mapType) && !(spec.data.latField && spec.data.lonField)));
}

export function joinScope(spec: MapSpec, join: RegionJoin) {
  return JSON.stringify([spec.geography.level, spec.geography.region ?? "", spec.data.nameField, join.level]);
}

export function isMeasured(spec: MapSpec) {
  return spec.mapType === "choropleth" || spec.mapType === "proportional_symbol" || spec.mapType === "graduated_symbol";
}

/** Resolve and validate each source row once, using the same values for the audit and artwork. */
export function auditPlaces(rows: Row[], join: RegionJoin, spec: MapSpec) {
  const { nameField, valueField } = spec.data;
  const scope = joinScope(spec, join);
  const measure = isMeasured(spec) && valueField;
  const features = new Map(join.features.map((feature) => [join.keyOf(feature), feature]));
  const values = new Map<string, number>();
  const conflicts = new Set<string>();
  const entries = rows.map((row, index) => {
    const input = String(row[nameField!] ?? "").trim();
    const options = join.candidates(input);
    const correction = spec.placeCorrections?.[index];
    const picked = correction?.input === input && correction.scope === scope ? features.get(correction.boundary) : undefined;
    const feature = picked ?? uniqueCandidate(options);
    const key = feature ? join.keyOf(feature) : undefined;
    const value = measure ? asNumber(row[measure]) : null;
    if (key && value !== null && !conflicts.has(key)) {
      const prior = values.get(key);
      if (prior !== undefined && prior !== value) {
        values.delete(key);
        conflicts.add(key);
      } else {
        values.set(key, value);
      }
    }
    return { index, input, options, feature, key, value, corrected: Boolean(picked) };
  });
  return {
    values,
    entries: entries.map((entry) => ({
      ...entry,
      status: !entry.feature ? (entry.options.length > 1 ? "ambiguous" : "unmapped")
        : entry.key && conflicts.has(entry.key) ? "conflict"
        : measure && entry.value === null ? "missing" : "matched",
    } as const)),
  };
}

export function auditCoordinates(rows: Row[], spec: MapSpec) {
  const { latField, lonField, valueField } = spec.data;
  if (!latField || !lonField) return [];
  return rows.map((row, index) => {
    const input = JSON.stringify([latField, lonField, row[latField], row[lonField]]);
    const correction = spec.coordinateCorrections?.[index];
    const corrected = correction?.input === input;
    const lat = corrected ? correction.lat : asCoordinate(row[latField]);
    const lon = corrected ? correction.lon : asCoordinate(row[lonField]);
    const value = isMeasured(spec) && valueField ? asNumber(row[valueField]) : 1;
    const valid = lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
    return { index, input, lat, lon, corrected, value, status: !valid ? "unmapped" : value === null ? "missing" : "matched" } as const;
  });
}
