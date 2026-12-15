/**
 * Grounding: the AI designer writes freely, but every fact on the page must come from
 * somewhere a reader could check. Numbers, years, rankings ("highest", "top 3") and
 * named sources in the title, subtitle, caption, legend and notes are traced to the
 * customer's data, their own words, or cited research. What can't be traced goes back
 * to the designer once, and is removed if it is still unsupported.
 *
 * Deterministic and conservative: a claim passes only when the evidence holds it.
 */
import type { Decision, MapSpec } from "@/lib/mapspec/schema";
import { parseMapSpec } from "@/lib/mapspec/schema";
import { asNumber } from "@/lib/data/parse";

export interface Evidence {
  /** The customer's own words: brief, wizard answers, revision request, their title. */
  asked: string;
  rows: Record<string, unknown>[];
  nameField?: string;
  valueField?: string;
  /** Other trustworthy text: column headers, the rulebook's own wording, research method and sources. */
  text: string[];
}

export type ClaimField = "title" | "subtitle" | "caption" | "valueLabel" | `annotation:${number}`;

export interface Claim {
  field: ClaimField;
  /** The sentence or note the claim sits in. */
  sentence: string;
  /** The part that can't be traced. */
  claim: string;
  reason: string;
}

const HEDGE = /\b(?:about|around|roughly|nearly|almost|approximately|approx\.?|some|over|more than|under|less than|fewer than|close to|up to|at least|at most|just over|just under|below|above)\s*$|~\s*$/i;
const NUMBER =
  /(?<![\w.]|[A-Za-z0-9]-)([$€£¥₹]\s?)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?!\.\d)\s*(%|percent\b|per ?cent\b|k\b|thousand\b|m\b|mn\b|million\b|bn\b|b\b|billion\b|trillion\b|tn\b)?(?![\w-]*\d)/gi;
const ORDINAL_AFTER = /^(?:st|nd|rd|th)\b/i;
/** "Top 5", "bottom 10": a framing, checked as a ranking rather than as a value. */
const RANK_BEFORE = /\b(?:top|bottom|first|last|leading)\s*$/i;
const HIGH = /\b(?:highest|largest|biggest|most|greatest|top|leading|richest|densest|fastest|longest|tallest|record high|maximum)\b/i;
const LOW = /\b(?:lowest|smallest|least|fewest|bottom|poorest|slowest|shortest|minimum|record low)\b/i;
/** A citation: "Source: X", "Data from X", "according to X". Not "renewable sources". */
const SOURCE_PHRASE = /(?:\bsources?\s*:|\b(?:data (?:from|by)|according to|courtesy of|compiled by|published by|sourced from|reported by)\b)\s*([^.;·]+)/i;
const ORGS =
  /\b(?:World Bank|United Nations|UN(?:ICEF|HCR|DP|ESCO|EP|FPA|-Habitat)?|WHO|IMF|OECD|FAO|WFP|USAID|NASA|NOAA|ESA|IEA|IRENA|ILO|UNCTAD|WTO|Eurostat|Census Bureau|US Census|ONS|INSEE|IBGE|INEGI|Destatis|ISTAT|Statistics [A-Z][a-z]+|Our World in Data|Gapminder|Pew Research|Gallup|Reuters|Bloomberg|Statista|CIA World Factbook|Natural Earth|OpenStreetMap|geoBoundaries)\b/g;

const MULTIPLIER: Record<string, number> = {
  k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, trillion: 1e12, tn: 1e12,
};

/** Numbers are read the way the data profile reads them ("1.2k", "$40", "(5)", "12%"). */
const toNumber = (v: unknown) => asNumber(typeof v === "string" || typeof v === "number" ? v : null);

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const hasWords = (haystack: string, needle: string) => Boolean(needle) && ` ${haystack} `.includes(` ${needle} `);

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\s+·\s+/).map((t) => t.trim()).filter(Boolean);
}

/** Everything the evidence can vouch for, worked out once. */
function supportOf(ev: Evidence) {
  const values: number[] = [];
  const years = new Set<string>();
  const valueByName = new Map<string, number>();
  const cells: string[] = [];
  for (const row of ev.rows.slice(0, 5000)) {
    for (const [key, cell] of Object.entries(row)) {
      const n = toNumber(cell);
      if (n !== null) {
        values.push(n);
        if (Number.isInteger(n) && n >= 1800 && n <= 2100) years.add(String(n));
      }
      if (typeof cell === "string" && cell.length <= 200) cells.push(cell);
      if (key === ev.valueField && n !== null && ev.nameField && row[ev.nameField] !== undefined && row[ev.nameField] !== null)
        valueByName.set(norm(String(row[ev.nameField])), n);
    }
  }
  const measured = [...valueByName.values()];
  if (measured.length) {
    const sorted = [...measured].sort((a, b) => a - b);
    const sum = measured.reduce((a, b) => a + b, 0);
    const half = Math.floor(sorted.length / 2);
    values.push(sorted[0], sorted[sorted.length - 1], sum, sum / measured.length, sorted[half], sorted[sorted.length - 1] - sorted[0]);
    if (sorted.length % 2 === 0) values.push((sorted[half - 1] + sorted[half]) / 2);
  }
  values.push(ev.rows.length, valueByName.size);
  const rawText = [ev.asked, ...ev.text, ...cells].join(" \n ");
  for (const m of rawText.matchAll(NUMBER)) {
    const base = Number(m[2].replace(/,/g, "") + (m[3] ? `.${m[3]}` : ""));
    if (Number.isFinite(base)) values.push(base, base * (MULTIPLIER[(m[4] ?? "").toLowerCase()] ?? 1));
  }
  for (const y of rawText.match(/\b(?:18|19|20)\d\d\b/g) ?? []) years.add(y);
  return { values, years, valueByName, words: norm(rawText), asked: norm(ev.asked) };
}

type Support = ReturnType<typeof supportOf>;

/** Does the written number match a supported value at the precision it is written to? */
function numberSupported(written: number, decimals: number, scale: number, percent: boolean, hedged: boolean, values: number[]): boolean {
  const candidates = scale === 1 ? [written] : [written, written * scale];
  const step = 10 ** -decimals;
  const round = (v: number) => Math.round(v / step) * step;
  for (const v of values) {
    const forms = [v, v / 1e3, v / 1e6, v / 1e9, v / 1e12];
    if (percent || Math.abs(v) <= 1) forms.push(v * 100);
    for (const f of forms) {
      for (const c of candidates) {
        if (hedged ? Math.abs(f - c) <= Math.max(0.06 * Math.abs(c), step / 2) : Math.abs(round(f) - c) < step / 1000) return true;
      }
    }
  }
  return false;
}

/** The claims in one piece of text that the evidence does not support. */
function claimsIn(field: ClaimField, text: string, ev: Support, place?: string): Claim[] {
  const out: Claim[] = [];
  for (const sentence of sentences(text)) {
    // Numbers and years.
    for (const m of sentence.matchAll(NUMBER)) {
      const at = m.index ?? 0;
      const before = sentence.slice(0, at);
      if (ORDINAL_AFTER.test(sentence.slice(at + m[0].length)) || RANK_BEFORE.test(before)) continue;
      const digits = m[2].replace(/,/g, "");
      const decimals = m[3]?.length ?? 0;
      const written = Number(digits + (m[3] ? `.${m[3]}` : ""));
      const unit = (m[4] ?? "").toLowerCase();
      if (!decimals && !unit && !m[1] && /^\d{4}$/.test(digits) && written >= 1800 && written <= 2100) {
        if (!ev.years.has(digits)) out.push({ field, sentence, claim: digits, reason: `the year ${digits} isn't in your data, brief or sources` });
        continue;
      }
      const percent = unit === "%" || unit.startsWith("per");
      if (!numberSupported(written, decimals, MULTIPLIER[unit] ?? 1, percent, HEDGE.test(before), ev.values))
        out.push({ field, sentence, claim: m[0].trim(), reason: `${m[0].trim()} doesn't match any value in your data, brief or sources` });
    }

    // Rankings: "the highest rate is in X" must be true of X in the data.
    const high = sentence.match(HIGH)?.[0];
    const low = sentence.match(LOW)?.[0];
    if (high || low) {
      if (!ev.valueByName.size) {
        // With no values to rank, a ranking stands only if the customer said it.
        for (const word of [high, low]) if (word && !hasWords(ev.asked, norm(word)))
          out.push({ field, sentence, claim: word, reason: `"${word}" is a ranking, and this map has no values to back it` });
      } else {
        const words = norm(`${sentence} ${place ?? ""}`);
        const named = [...ev.valueByName.keys()].filter((n) => hasWords(words, n));
        const topN = Math.max(1, Number(sentence.match(/\b(?:top|bottom)\s+(\d{1,2})\b/i)?.[1] ?? 1));
        const ranked = [...ev.valueByName.entries()].sort((a, b) => b[1] - a[1]);
        const at = (i: number) => ranked[Math.min(ranked.length - 1, Math.max(0, i))][1];
        for (const n of named) {
          const v = ev.valueByName.get(n)!;
          const ok = (high && v >= at(topN - 1)) || (low && v <= at(ranked.length - topN));
          if (!ok) out.push({ field, sentence, claim: n, reason: `${n} is not the ${high ? "highest" : "lowest"}${topN > 1 ? ` ${topN}` : ""} in your data` });
        }
      }
    }

    // Named sources must be the map's real sources.
    const sourced = sentence.match(SOURCE_PHRASE)?.[1]?.trim().replace(/^(?:the|a|an)\s+/i, "");
    const orgs = [...sentence.matchAll(ORGS)].map((m) => m[0]);
    // "Data from your table" points at the customer's own data, which is always a source.
    const ownData = sourced && /^(?:your|their|the customer'?s?|this|these)?\s*(?:own\s+)?(?:data|table|spreadsheet|file|upload|records|figures|survey)\b/i.test(sourced);
    for (const org of orgs.length ? orgs : sourced && !ownData && /\p{L}{2}/u.test(sourced) ? [sourced] : []) {
      if (!hasWords(ev.words, norm(org))) out.push({ field, sentence, claim: org, reason: `${org} isn't one of this map's sources` });
    }
  }
  return out;
}

export function checkClaims(spec: MapSpec, ev: Evidence): Claim[] {
  if (spec.mapType === "fictional") return [];
  const support = supportOf({ ...ev, text: [...ev.text, spec.source ?? "", spec.dataSource ?? "", spec.dataDate ?? ""] });
  const claims: Claim[] = [...claimsIn("title", spec.title, support)];
  if (spec.subtitle) claims.push(...claimsIn("subtitle", spec.subtitle, support));
  if (spec.caption) claims.push(...claimsIn("caption", spec.caption, support));
  // A legend title names a measure; only its numbers are facts ("per 1,000 people").
  if (spec.data.valueLabel) claims.push(...claimsIn("valueLabel", spec.data.valueLabel, support).filter((c) => !/ranking|highest|lowest/.test(c.reason)));
  (spec.art?.annotations ?? []).forEach((a, i) => claims.push(...claimsIn(`annotation:${i}`, a.text, support, a.place)));
  return claims;
}

/**
 * Remove what can't be traced: the sentence from a subtitle or caption, the whole
 * note, or the title (back to a plain one). Each removal is logged in the decisions.
 */
export function stripClaims(
  spec: MapSpec,
  claims: Claim[],
  fallback: { title: string; subtitle?: string; valueLabel?: string },
): { spec: MapSpec; removed: Decision[] } {
  if (!claims.length) return { spec, removed: [] };
  const s = structuredClone(spec);
  const removed: Decision[] = [];
  const log = (c: Claim, choice: string) => removed.push({ rule: "V1", topic: "Facts", choice, because: `Unsupported: ${c.reason}.`, by: "check" });
  const bad = (field: ClaimField) => claims.filter((c) => c.field === field);
  const keep = (text: string, list: Claim[]) => {
    const drop = new Set(list.map((c) => c.sentence));
    return text.split(/\s+·\s+/).map((part) => sentences(part).filter((t) => !drop.has(t)).join(" ")).filter(Boolean).join(" · ").trim();
  };

  if (bad("title").length) {
    log(bad("title")[0], `Title restored to "${fallback.title}"`);
    s.title = fallback.title;
  }
  if (s.subtitle && bad("subtitle").length) {
    const kept = keep(s.subtitle, bad("subtitle"));
    log(bad("subtitle")[0], kept ? "Subtitle shortened" : "Subtitle restored");
    s.subtitle = kept || fallback.subtitle;
  }
  if (s.caption && bad("caption").length) {
    log(bad("caption")[0], "Caption sentence removed");
    s.caption = keep(s.caption, bad("caption")) || undefined;
  }
  if (bad("valueLabel").length) {
    log(bad("valueLabel")[0], "Legend title restored");
    s.data = { ...s.data, valueLabel: fallback.valueLabel };
  }
  if (s.art?.annotations?.length) {
    const drop = new Set(claims.filter((c) => c.field.startsWith("annotation:")).map((c) => Number(c.field.split(":")[1])));
    for (const i of drop) if (s.art.annotations[i]) log(claims.find((c) => c.field === `annotation:${i}`)!, `Note removed: "${s.art.annotations[i].text}"`);
    s.art = { ...s.art, annotations: s.art.annotations.filter((_, i) => !drop.has(i)) };
  }
  return { spec: parseMapSpec(s), removed };
}

/** The claims as a short list the designer can act on. */
export function describeClaims(claims: Claim[]): string {
  return claims.map((c) => `- ${c.field}: "${c.sentence}" (${c.reason})`).join("\n");
}
