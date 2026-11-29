import "server-only";

const familyPattern = /^[A-Za-z0-9][A-Za-z0-9 ]{1,40}$/;
const cache = new Map<string, Promise<Buffer | null>>();

export function loadExportFont(family: string, weight: "400" | "700"): Promise<Buffer | null> {
  if (!familyPattern.test(family)) return Promise.resolve(null);
  const key = `${family}:${weight}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const request = (async () => {
    try {
      const cssUrl = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@${weight}`;
      const css = await fetch(cssUrl, { headers: { "User-Agent": "curl/8.0" }, signal: AbortSignal.timeout(2200) });
      const src = css.ok ? (await css.text()).match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.ttf)\)/)?.[1] : undefined;
      if (!src) return null;
      const ttf = await fetch(src, { signal: AbortSignal.timeout(2200) });
      if (!ttf.ok) return null;
      const font = Buffer.from(await ttf.arrayBuffer());
      return font.length <= 2_000_000 ? font : null;
    } catch {
      return null;
    }
  })();
  if (cache.size >= 64) cache.delete(cache.keys().next().value!);
  cache.set(key, request);
  return request;
}

export async function artworkFonts(families: string[]) {
  const requests = [...new Set(families)].flatMap((family) => (["400", "700"] as const).map(async (weight) => ({
    family, weight, bytes: await loadExportFont(family, weight),
  })));
  return (await Promise.all(requests)).flatMap(({ family, weight, bytes }) => bytes ? [{ family, weight, bytes }] : []);
}

export type ArtworkFont = Awaited<ReturnType<typeof artworkFonts>>[number];
