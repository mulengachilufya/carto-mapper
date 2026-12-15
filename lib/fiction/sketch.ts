/**
 * A world sketched without the AI: the rules engine's invented map, used when the AI
 * designer is unavailable. Seeded from the brief, so the same words give the same
 * island; the drawing itself (coasts, rivers, woods) comes from draw.ts.
 */
import type { CanvasPoint, Fiction } from "@/lib/mapspec/schema";
import { prng } from "@/lib/cartography/art";

const FIRST = ["Ash", "Bright", "Cold", "Dun", "Eld", "Fair", "Gold", "Grey", "Hollow", "High", "Iron", "Long", "Mist", "North",
  "Oak", "Raven", "Salt", "Silver", "Stone", "Storm", "Thorn", "West", "Wolf", "Wyn", "Black", "Red", "Elder", "Frost", "Glen", "Hazel"];
const LAST = ["ford", "haven", "mere", "moor", "hold", "wick", "fall", "reach", "gate", "crest", "port", "stead", "watch", "barrow",
  "vale", "hollow", "bridge", "bury", "march", "shore"];
const SEA_ADJ = ["Grey", "Silent", "Glass", "Sapphire", "Shivering", "Sunken", "Whispering", "Restless", "Lantern", "Moonlit"];
const SEA_NOUN = ["Sea", "Deep", "Waters", "Sound"];
const RANGES = ["Teeth", "Spine", "Crowns", "Anvils", "Sentinels", "Shards"];
const WOODS = ["Whispering", "Old", "Deep", "Tangled", "Silver", "Hollow"];

/** A stable seed from text (FNV-1a). */
export function seedFrom(text: string): number {
  let h = 2166136261;
  for (const ch of text.toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) % 2147483647 || 1;
}

/** A name the user gave ("an island called Saltmarrow", "the kingdom of Eldra"). */
function givenName(text: string): string | undefined {
  const m = text.match(/\b(?:called|named)\s+["“']?([A-Z][\w'-]+(?:\s+[A-Z][\w'-]+){0,2})/) ??
    text.match(/\b(?:isle|island|kingdom|realm|land|empire|continent|world)\s+of\s+([A-Z][\w'-]+(?:\s+[A-Z][\w'-]+)?)/);
  return m?.[1];
}

export function sketchWorld(text: string, seed = seedFrom(text)): { fiction: Fiction; title: string } {
  const rand = prng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const used = new Set<string>();
  const name = (): string => {
    for (let i = 0; i < 30; i++) {
      const n = pick(FIRST) + pick(LAST);
      if (!used.has(n)) {
        used.add(n);
        return n;
      }
    }
    return pick(FIRST) + pick(LAST) + "e";
  };
  const t = text.toLowerCase();
  const treasure = /treasure|pirate|buried|x marks|loot|gold/.test(t);
  const realm = !treasure && /kingdom|realm|empire|continent|world|campaign|novel|nations?|houses|war/.test(t);
  const given = givenName(text);

  // An organic outline: a circle bent by a few random harmonics.
  const blob = (cx: number, cy: number, rx: number, ry: number, n: number, wobble: number): CanvasPoint[] => {
    const harmonics = [2, 3, 4, 5].map((k) => ({ k, a: wobble * (rand() * 0.5 + 0.5) / k, p: rand() * Math.PI * 2 }));
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      const r = 1 + harmonics.reduce((s, h) => s + h.a * Math.cos(h.k * a + h.p), 0);
      return { x: cx + Math.cos(a) * rx * r, y: cy + Math.sin(a) * ry * r };
    });
  };
  // A point on the way from the centre to the coast at that angle (share 1 = on the coast).
  const along = (cx: number, cy: number, outline: CanvasPoint[], angle: number, share: number): CanvasPoint => {
    const n = outline.length;
    const turn = (((angle / (Math.PI * 2)) % 1) + 1) % 1;
    const p = outline[Math.round(turn * n) % n];
    return { x: cx + (p.x - cx) * share, y: cy + (p.y - cy) * share };
  };

  const fiction: Fiction = {
    seed, aspect: 1.45, scaleLabel: realm ? "100 miles" : "1 league",
    lands: [], lakes: [], rivers: [], mountains: [], forests: [], borders: [], areas: [], places: [], routes: [],
  };

  const seaName = `The ${pick(SEA_ADJ)} ${pick(SEA_NOUN)}`;
  let title: string;
  if (!realm) {
    const islandName = given ?? name();
    const main = blob(50, 50, 30, 36, 22, 0.55);
    fiction.lands.push({ name: islandName, outline: main, roughness: 0.6 });
    for (let i = 0; i < 2 + Math.floor(rand() * 2); i++) {
      const a = rand() * Math.PI * 2;
      const cx = 50 + Math.cos(a) * 40;
      const cy = 50 + Math.sin(a) * 40;
      if (cx < 8 || cx > 92 || cy < 8 || cy > 92) continue;
      fiction.lands.push({ outline: blob(cx, cy, 3 + rand() * 3, 4 + rand() * 4, 9, 0.4), roughness: 0.7 });
    }
    const ra = -Math.PI / 2 + (rand() - 0.5);
    const peak = along(50, 50, main, ra, 0.55);
    fiction.mountains.push({ name: `The ${pick(RANGES)}`, height: 0.7, path: [
      { x: peak.x - 10, y: peak.y + 3 }, peak, { x: peak.x + 10, y: peak.y + 2 },
    ] });
    const fa = ra + Math.PI * (0.6 + rand() * 0.3);
    const fc = along(50, 50, main, fa, 0.5);
    fiction.forests.push({ name: `The ${pick(WOODS)} Wood`, outline: blob(fc.x, fc.y, 9, 11, 8, 0.3) });
    const mouth = ra + Math.PI + (rand() - 0.5) * 0.6;
    const end = along(50, 50, main, mouth, 1.08);
    fiction.rivers.push({ name: `${pick(FIRST)}water`, path: [{ x: peak.x, y: peak.y + 6 }, along(50, 50, main, mouth, 0.45), along(50, 50, main, mouth, 0.8), end] });
    const port = along(50, 50, main, mouth + 0.35, 0.9);
    fiction.places.push({ name: name(), at: port, kind: "port" });
    fiction.places.push({ name: name(), at: along(50, 50, main, fa + 1.2, 0.55), kind: "village" });
    fiction.places.push({ name: `Old ${pick(["Chapel", "Abbey", "Watchtower", "Mill"])}`, at: along(50, 50, main, fa - 0.9, 0.6), kind: "ruin" });
    fiction.places.push({ name: `${pick(["Skull", "Echo", "Smuggler's", "Bone"])} Cave`, at: along(50, 50, main, ra + 1.1, 0.7), kind: "cave" });
    fiction.places.push({ name: `${pick(FIRST)} Point`, at: along(50, 50, main, ra - 1.3, 0.97), kind: "lighthouse" });
    const wreckA = mouth + Math.PI / 2;
    fiction.places.push({ name: `The ${pick(["Merrow", "Kestrel", "Gull", "Albatross", "Corsair"])}`, at: along(50, 50, main, wreckA, 1.28), kind: "shipwreck" });
    if (treasure) {
      const x = along(50, 50, main, fa + 2.2, 0.4);
      fiction.places.push({ name: "X marks the spot", at: x, kind: "treasure" });
      fiction.routes.push({ kind: "trail", path: [port, along(50, 50, main, (mouth + fa + 2.2) / 2, 0.55), x] });
    }
    fiction.areas.push({ name: seaName, at: { x: 16, y: 88 }, kind: "ocean" });
    title = /^(isle|island)\b/i.test(islandName) ? islandName : `The Isle of ${islandName}`;
  } else {
    const realmName = given ?? name();
    const west = blob(34, 52, 32, 44, 24, 0.45).map((p) => ({ x: Math.max(-4, p.x), y: p.y }));
    fiction.lands.push({ name: realmName, outline: west, roughness: 0.5 });
    const east = blob(82, 48, 13, 26, 16, 0.5);
    fiction.lands.push({ outline: east, roughness: 0.55 });
    const second = name();
    fiction.mountains.push({ name: `The ${pick(RANGES)}`, height: 0.85, path: [{ x: 12, y: 28 }, { x: 22, y: 22 }, { x: 34, y: 20 }, { x: 44, y: 26 }] });
    fiction.mountains.push({ height: 0.5, path: [{ x: 84, y: 36 }, { x: 86, y: 52 }] });
    fiction.forests.push({ name: `${second} Wood`, outline: blob(42, 52, 8, 10, 8, 0.3) });
    fiction.rivers.push({ name: `The ${pick(FIRST)}run`, path: [{ x: 24, y: 28 }, { x: 28, y: 46 }, { x: 34, y: 66 }, { x: 44, y: 94 }] });
    fiction.borders.push({ path: [{ x: 6, y: 62 }, { x: 22, y: 60 }, { x: 40, y: 66 }, { x: 60, y: 62 }] });
    const capital = { x: 30, y: 40 };
    fiction.places.push({ name: name(), at: capital, kind: "city" });
    const town = { x: 50, y: 72 };
    fiction.places.push({ name: name(), at: town, kind: "town" });
    fiction.places.push({ name: name(), at: { x: 16, y: 74 }, kind: "village" });
    fiction.places.push({ name: name(), at: { x: 80, y: 44 }, kind: "castle" });
    fiction.places.push({ name: name(), at: { x: 58, y: 30 }, kind: "port" });
    fiction.places.push({ name: `${pick(FIRST)} Spire`, at: { x: 46, y: 34 }, kind: "tower" });
    fiction.routes.push({ name: "King's Road", kind: "road", path: [capital, { x: 40, y: 58 }, town] });
    fiction.routes.push({ kind: "sea", path: [{ x: 58, y: 30 }, { x: 66, y: 36 }, { x: 72, y: 42 }] });
    fiction.areas.push({ name: `Kingdom of ${realmName}`, at: { x: 22, y: 50 }, kind: "realm" });
    fiction.areas.push({ name: second, at: { x: 82, y: 64 }, kind: "realm" });
    fiction.areas.push({ name: seaName, at: { x: 66, y: 12 }, kind: "sea" });
    title = `The Realms of ${realmName} and ${second}`;
  }
  return { fiction, title };
}
