/**
 * Step 1 of the engine: read the brief. Turns a sentence like "Prefectures of Japan"
 * or "rainfall by state in Brazil for a donor report" into facts the rulebook can
 * act on: where, at what level, about what, and what kind of map. Deterministic:
 * the same words always give the same reading.
 */
import { COUNTRIES } from "@/lib/profile-options";
import { normalizeName } from "@/lib/cartography/geo";
import type { MapStyle } from "@/lib/mapspec/schema";
import {
  ADM1_NAME,
  COLOUR_WORDS,
  REGIONS,
  STYLE_WORDS,
  THEMES,
  UNIT_WORDS,
  WORD_IS_ADM1,
  WORLD_WORDS,
  type Theme,
  type UnitLevel,
} from "./vocabulary";

export type Intent = "reference" | "thematic" | "locations" | "footprint";

export interface Brief {
  text: string;
  place: { name: string; kind: "world" | "region" | "country" } | null;
  /** Every country named in the brief, in order ("Peru, Chile and Bolivia"). */
  countries: string[];
  /** The units the map is about ("provinces", "districts", "countries", sites). */
  units: { level: UnitLevel; singular: string; plural: string } | null;
  theme: Theme | null;
  intent: Intent;
  style: MapStyle | null;
  palette: string | null;
  year: string | null;
  orientation: "portrait" | "landscape" | null;
  /** The user asked for a map with no data behind it ("illustrative", "sample"). */
  illustrative: boolean;
  /** An invented place (a treasure map, a fantasy realm), not real geography. */
  fictional: boolean;
}

// Common ways of naming countries that aren't the list's own spelling.
const COUNTRY_ALIASES: Record<string, string> = {
  usa: "United States", "u s": "United States", "u s a": "United States", america: "United States",
  "united states of america": "United States", us: "United States", uk: "United Kingdom", britain: "United Kingdom",
  "great britain": "United Kingdom", england: "United Kingdom", drc: "Congo (Kinshasa)", "dr congo": "Congo (Kinshasa)",
  "democratic republic of the congo": "Congo (Kinshasa)", "congo brazzaville": "Congo (Brazzaville)",
  "republic of the congo": "Congo (Brazzaville)", "ivory coast": "Côte d'Ivoire", "cote d ivoire": "Côte d'Ivoire",
  burma: "Myanmar", swaziland: "Eswatini", "czech republic": "Czechia", holland: "Netherlands", uae: "United Arab Emirates",
  "south korea": "South Korea", korea: "South Korea", "north korea": "North Korea", russia: "Russia", "cape verde": "Cabo Verde",
};

// Adjectives of nationality, worldwide ("Brazilian states", "Korean provinces").
const DEMONYMS: Record<string, string> = {
  canadian: "Canada", mexican: "Mexico", brazilian: "Brazil", argentine: "Argentina",
  argentinian: "Argentina", chilean: "Chile", colombian: "Colombia", peruvian: "Peru", venezuelan: "Venezuela",
  ecuadorian: "Ecuador", bolivian: "Bolivia", uruguayan: "Uruguay", paraguayan: "Paraguay", cuban: "Cuba",
  jamaican: "Jamaica", guatemalan: "Guatemala", "costa rican": "Costa Rica", panamanian: "Panama",
  british: "United Kingdom", irish: "Ireland", french: "France", german: "Germany", italian: "Italy",
  spanish: "Spain", portuguese: "Portugal", dutch: "Netherlands", belgian: "Belgium", swiss: "Switzerland",
  austrian: "Austria", swedish: "Sweden", norwegian: "Norway", danish: "Denmark", finnish: "Finland",
  icelandic: "Iceland", polish: "Poland", czech: "Czechia", hungarian: "Hungary", romanian: "Romania",
  greek: "Greece", turkish: "Turkey", ukrainian: "Ukraine", russian: "Russia",
  egyptian: "Egypt", moroccan: "Morocco", algerian: "Algeria", tunisian: "Tunisia", nigerian: "Nigeria",
  ghanaian: "Ghana", senegalese: "Senegal", ethiopian: "Ethiopia", kenyan: "Kenya", ugandan: "Uganda",
  tanzanian: "Tanzania", rwandan: "Rwanda", zambian: "Zambia", malawian: "Malawi", zimbabwean: "Zimbabwe",
  mozambican: "Mozambique", angolan: "Angola", namibian: "Namibia", "south african": "South Africa",
  saudi: "Saudi Arabia", iranian: "Iran", iraqi: "Iraq", israeli: "Israel", jordanian: "Jordan",
  pakistani: "Pakistan", indian: "India", bangladeshi: "Bangladesh", "sri lankan": "Sri Lanka", nepali: "Nepal",
  chinese: "China", japanese: "Japan", korean: "South Korea", "south korean": "South Korea", "north korean": "North Korea", taiwanese: "Taiwan",
  mongolian: "Mongolia", thai: "Thailand", vietnamese: "Vietnam", malaysian: "Malaysia", singaporean: "Singapore",
  indonesian: "Indonesia", filipino: "Philippines", australian: "Australia", kazakh: "Kazakhstan", uzbek: "Uzbekistan",
};

/**
 * A nationality adjective names a country only before a word for its geography
 * ("Brazilian states", "Zambian mining towns"), never before people or products
 * ("Chinese restaurants in London" is a map of London).
 */
const PLACE_NOUN =
  "(?:towns?|cit(?:y|ies)|provinces?|states?|regions?|districts?|count(?:y|ies)|municipalit(?:y|ies)|villages?|ports?|islands?|coast(?:line)?|borders?|capital|territor(?:y|ies)|prefectures?|departments?|cantons?|oblasts?|governorates?|parishes|communes?|wards?|constituenc(?:y|ies)|landscape|geography)";
const DEMONYM_RES = Object.entries(DEMONYMS)
  .sort((a, b) => b[0].length - a[0].length)
  .map(([word, country]) => ({ word, country, re: new RegExp(` ${word} (?:[a-z]+ )?${PLACE_NOUN} `) }));

/**
 * Words that mean an invented place. Real geography always wins: "a treasure-hunt map
 * of Lisbon" is still Lisbon, drawn by the AI in a treasure-map spirit.
 */
const FICTION_WORDS =
  /\b(?:treasure[- ]?(?:map|hunt|island)|pirate(?:s|'s)? (?:map|island|cove)|fantasy|fictional|fictitious|imaginary|invented|made[- ]up|make[- ]believe|dungeons? (?:&|and) dragons|d&d|dnd|ttrpg|rpg|tabletop|world[- ]?building|campaign map|my (?:novel|book|story|game|campaign|world)|enchanted|mythical|dragons?|elves|elven|dwarven|orcs?|wizards?|kingdoms? of [a-z]+ (?:and|or) [a-z]+)\b/;
const STRONG_FICTION = /\b(?:fictional|fictitious|imaginary|invented|made[- ]up|make[- ]believe|fantasy (?:world|realm|kingdom|continent|map)|treasure map)\b/;

const NAMES: { norm: string; name: string }[] = [
  ...COUNTRIES.map((c) => ({ norm: normalizeName(c), name: c })),
  ...Object.entries(COUNTRY_ALIASES).map(([a, c]) => ({ norm: a, name: c })),
  // Longest first, so "south sudan" wins over "sudan" and "niger" can't match inside "nigeria".
].sort((a, b) => b.norm.length - a.norm.length);

/** How a country reads in a title (the list's spellings are for pickers). */
const DISPLAY: Record<string, string> = {
  "Congo (Kinshasa)": "DR Congo",
  "Congo (Brazzaville)": "Republic of the Congo",
};
export const displayCountry = (c: string) => DISPLAY[c] ?? c;

/** Every country named in the text, in reading order. */
function countriesIn(text: string, norm: string): string[] {
  // Continents first, so "South America" can never be read as "America".
  let padded = ` ${norm} `.replace(/ (south|north|central|latin) america /g, (m) => " ".repeat(m.length));
  const found: { name: string; at: number }[] = [];
  for (const d of DEMONYM_RES) {
    const m = padded.match(d.re);
    if (!m || m.index === undefined) continue;
    if (!found.some((f) => f.name === d.country)) found.push({ name: d.country, at: m.index });
    padded = padded.slice(0, m.index) + " " + "#".repeat(d.word.length) + padded.slice(m.index + d.word.length + 1);
  }
  for (const n of NAMES) {
    // "us" is a pronoun in prose, only the capitalised abbreviation counts.
    if (n.norm === "us") continue;
    const at = padded.indexOf(` ${n.norm} `);
    if (at < 0) continue;
    if (!found.some((f) => f.name === n.name)) found.push({ name: n.name, at });
    // Blank it out so "niger" can't be found again inside what "nigeria" already took.
    padded = padded.replace(` ${n.norm} `, ` ${"#".repeat(n.norm.length)} `);
  }
  if (/\bU\.?S\.?\b/.test(text) && !found.some((f) => f.name === "United States")) found.push({ name: "United States", at: text.search(/\bU\.?S\.?\b/) });
  return found.sort((a, b) => a.at - b.at).map((f) => f.name);
}

export function readBrief(text: string, opts: { hasData?: boolean } = {}): Brief {
  const t = text.toLowerCase();
  const norm = normalizeName(text);

  // Where
  const countries = countriesIn(text, norm);
  const country = countries.length === 1 ? countries[0] : null;
  let place: Brief["place"] = null;
  if (country) place = { name: displayCountry(country), kind: "country" };
  else {
    const region = REGIONS.find((r) => r.re.test(t));
    if (region) place = { name: region.name, kind: "region" };
    else if (WORLD_WORDS.test(t) || countries.length > 1) place = { name: "World", kind: "world" };
  }

  // Which units. "Prefectures of Japan" → Japan's first level, named the way Japan names it.
  let units: Brief["units"] = null;
  const word = UNIT_WORDS.find((u) => u.re.test(t));
  if (word) {
    let level = word.level;
    const cn = country ? normalizeName(country) : "";
    // A country's first-level units can carry the word a user says (Kenya's counties, Botswana's districts).
    if (level === "admin2" && cn && WORD_IS_ADM1[cn]?.[0] === word.singular) level = "admin1";
    // "County"/"district" in a country with no second level named so → still second level.
    units = { level, singular: word.singular, plural: word.plural };
    if (level === "admin1" && cn && ADM1_NAME[cn]) units = { level, singular: ADM1_NAME[cn][0], plural: ADM1_NAME[cn][1] };
    // "national" / "country" inside one named country means the country itself, not "countries".
    if (level === "countries" && place?.kind === "country") units = null;
  }

  const theme = THEMES.find((th) => th.re.test(t))?.theme ?? null;
  const style = STYLE_WORDS.find((s) => s.re.test(t))?.style ?? theme?.style ?? null;
  const palette = COLOUR_WORDS.find((c) => c.re.test(t))?.palette ?? null;
  const ym = t.match(/\b(since )?(19[5-9]\d|20[0-4]\d)\b/);
  // "since 1990" is a baseline, not the date of the data.
  const year = ym ? (ym[1] ? `Since ${ym[2]}` : ym[2]) : null;
  const orientation = /\bportrait\b|\btall\b|\bvertical\b/.test(t) ? "portrait" : /\blandscape\b|\bwide\b|\bslide\b|\bpresentation\b|\bdeck\b/.test(t) ? "landscape" : null;
  const illustrative = /\billustrative\b|\bsample data\b|\bexample data\b|\bdummy\b|\bfake data\b/.test(t);
  // An invented place, unless the brief names real geography (strong words win anyway).
  const namedPlace = /\b(?:in|of|across|around|near)\s+(?:the\s+)?[A-Z][a-z]+/.test(text);
  const fictional = !opts.hasData && (STRONG_FICTION.test(t) || (FICTION_WORDS.test(t) && !place && countries.length === 0 && !namedPlace));

  // What kind of map
  const locator = /\b(?:sites?|locations?|waypoints?|amenities|facilities|campgrounds?|campsites?|farms?|barns?|gates?)\b/.test(t) &&
    !/\b(?:rates?|counts?|totals?|share|percent(?:age)?|average|median|density|yield|output|sales|population|capacity|production|by value|by size)\b/.test(t);
  let intent: Intent;
  if (/where we work|our presence|countries we|operate in|our footprint|member states|highlight/.test(t)) intent = "footprint";
  else if (units?.level === "points" && (!theme || locator)) intent = "locations";
  else if (theme && theme.id !== "physical") intent = "thematic";
  else if (opts.hasData) intent = "thematic";
  else intent = "reference";

  // Several countries named: that list is the data ("where we work: Peru, Chile, Bolivia").
  if (countries.length > 1 && intent === "reference") intent = "footprint";

  if (fictional) return { text, place: null, countries: [], units: null, theme: null, intent: "reference", style, palette, year, orientation, illustrative: false, fictional };
  return { text, place, countries: countries.map(displayCountry), units, theme, intent, style, palette, year, orientation, illustrative, fictional };
}

/** "Prefectures of Japan", how an atlas names a reference plate. */
export function referenceTitle(b: Brief): string | null {
  if (!b.place) return null;
  if (b.units && b.units.level !== "points" && b.units.level !== "countries" && b.place.kind === "country")
    return `${b.units.plural} of ${b.place.name}`;
  if (b.place.kind === "region" || b.place.kind === "world") {
    const physical = b.style === "atlas" && /physical|relief|terrain/.test(b.text.toLowerCase());
    return `${b.place.name === "World" ? "The World" : b.place.name}${physical ? ": Physical" : ": Political"}`;
  }
  if (b.style === "atlas" && /physical|relief|terrain/.test(b.text.toLowerCase())) return `${b.place.name}: Physical`;
  return b.place.name;
}
