import "server-only";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { feature } from "topojson-client";
import type { FeatureCollection } from "geojson";
import sharp from "sharp";
import { Resvg } from "@resvg/resvg-js";
import { MapArtwork, buildMap } from "@/components/cartography/MapArtwork";
import { FictionArtwork, buildFiction } from "@/components/cartography/FictionArtwork";
import { countriesFromTopology, findCountry, fixWinding, unitsFromTopology } from "@/lib/cartography/geo";
import type { AtlasLayers } from "@/lib/cartography/atlas";
import { renderRelief, TILE_URL } from "@/lib/cartography/relief";
import type { Row } from "@/lib/data/parse";
import type { MapSpec } from "@/lib/mapspec/schema";
import { artworkFonts, type ArtworkFont } from "./fonts";

// Next's route compiler uses React Server Component exports. The standalone
// renderer needs React DOM's regular Node build when converting artwork to bytes.
const requireNode = createRequire(join(process.cwd(), "package.json"));
const { renderToStaticMarkup } = requireNode("react-dom/server") as typeof import("react-dom/server");

async function geoJson(name: string) {
  return JSON.parse(await readFile(join(process.cwd(), "public", "geodata", name), "utf8"));
}

let countries: Promise<FeatureCollection> | undefined;
let atlasLayers: Promise<AtlasLayers> | undefined;
function atlas() {
  return atlasLayers ??= (async () => {
    const [rivers, lakes, places, marine, peaks, regions] = await Promise.all(
      ["rivers", "lakes", "places", "marine", "peaks", "regions"].map((name) => geoJson(`atlas/${name}.json`)),
    );
    return {
      rivers: feature(rivers, rivers.objects.rivers) as unknown as FeatureCollection,
      lakes: fixWinding(feature(lakes, lakes.objects.lakes) as unknown as FeatureCollection),
      places, marine, peaks, regions,
    };
  })();
}

async function areas(spec: MapSpec, geo: FeatureCollection) {
  if (!spec.geography.region || !["country", "admin1", "admin2", "city"].includes(spec.geography.level)) return;
  const country = findCountry(geo, spec.geography.region);
  if (!country) return;
  const index = await geoJson("subdivisions/index.json");
  const entry = index[country.properties.name] as { iso: string; levels: number[] } | undefined;
  if (!entry) return;
  const read = async (level: number) => {
    if (!entry.levels.includes(level)) return;
    const topology = await geoJson(`subdivisions/${entry.iso}-${level}.json`);
    return unitsFromTopology(topology);
  };
  const [adm1, adm2] = await Promise.all([read(1), spec.geography.level === "admin2" ? read(2) : undefined]);
  return { adm1, adm2 };
}

export function pagePoints(page: MapSpec["page"]) {
  if (page.destination === "briefing") return { width: 960, height: 540 };
  if (page.destination === "social") return { width: 648, height: 810 };
  if (page.destination === "report") page = { ...page, size: "A4" };
  const [short, long] = page.size === "Letter" ? [612, 792] : [595.28, 841.89];
  return page.orientation === "landscape" ? { width: long, height: short } : { width: short, height: long };
}

async function fetchTile(z: number, x: number, y: number) {
  try {
    const response = await fetch(TILE_URL(z, x, y), { signal: AbortSignal.timeout(3000) });
    if (!response.ok) return null;
    const raw = await sharp(Buffer.from(await response.arrayBuffer())).removeAlpha().raw().toBuffer();
    if (raw.length !== 256 * 256 * 3) return null;
    const tile = new Float32Array(256 * 256);
    for (let i = 0; i < tile.length; i++) tile[i] = raw[i * 3] * 256 + raw[i * 3 + 1] + raw[i * 3 + 2] / 256 - 32768;
    return tile;
  } catch {
    return null;
  }
}

export function artwork(spec: MapSpec, data: Row[], preview: true): Promise<Buffer>;
export function artwork(spec: MapSpec, data: Row[], preview: false): Promise<{ svg: string; width: number; height: number; fonts: ArtworkFont[] }>;
export async function artwork(spec: MapSpec, data: Row[], preview: boolean): Promise<Buffer | { svg: string; width: number; height: number; fonts: ArtworkFont[] }> {
  const { svg, width, height, fonts } = await drawArtwork(spec, data, preview ? 1 : 2.4);
  if (!preview) return { svg, width, height, fonts };
  const mark = `<text x="${width / 2}" y="${height / 2}" transform="rotate(-28 ${width / 2} ${height / 2})" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="${Math.round(width / 13)}" fill="#182d27" stroke="#ffffff" stroke-width="0.6" opacity="0.26">CartoMapper Preview</text>`;
  return rasterize(svg.replace(/<\/svg>$/, `${mark}</svg>`), Math.round(width * 1.4), fonts, spec.typography.text);
}

/**
 * The picture the AI designer reviews: no watermark, plus the layout problems the
 * renderer met (notes that found no room, names that are not on the map).
 */
export async function artworkForReview(spec: MapSpec, data: Row[], pixelWidth = 1400) {
  const { svg, fonts, notes } = await drawArtwork(spec, data, 1);
  const png = await rasterize(svg, Math.min(2400, Math.max(600, pixelWidth)), fonts, spec.typography.text);
  return { png, notes };
}

async function drawArtwork(spec: MapSpec, data: Row[], reliefRatio: number) {
  const loadingFonts = artworkFonts([spec.typography.title, spec.typography.text]);
  const { width, height } = pagePoints(spec.page);
  const safeSpec = await withSafeLogo(spec);
  if (spec.mapType === "fictional" && spec.fiction) {
    const fonts = await loadingFonts;
    const model = buildFiction(safeSpec, width, height);
    const svg = renderToStaticMarkup(<FictionArtwork spec={safeSpec} model={model} width={width} height={height} />);
    return { svg, width, height, fonts, notes: model.misses };
  }
  const geo = await (countries ??= geoJson("countries-50m.json").then(countriesFromTopology));
  const [subdivisions, reference, fonts] = await Promise.all([areas(spec, geo), atlas(), loadingFonts]);
  const model = buildMap(safeSpec, data, geo, width, height, subdivisions, reference);
  const images = model.reliefModes.length ? await renderRelief({
    projection: model.projection, frame: model.frame, modes: model.reliefModes,
    pixelRatio: reliefRatio,
    paper: model.theme.paper.match(/\w\w/g)!.map((part) => parseInt(part, 16)) as [number, number, number],
  }, fetchTile, async (pixels, w, h, type) => {
    const image = sharp(Buffer.from(pixels), { raw: { width: w, height: h, channels: 4 } });
    const bytes = await (type === "image/jpeg" ? image.jpeg() : image.png()).toBuffer();
    return `data:${type};base64,${bytes.toString("base64")}`;
  }) : null;
  const svg = renderToStaticMarkup(<MapArtwork spec={safeSpec} model={model} images={images} width={width} height={height} />);
  return { svg, width, height, fonts, notes: model.artMisses };
}

async function withSafeLogo(spec: MapSpec): Promise<MapSpec> {
  const logo = spec.branding.logoDataUrl;
  // SVG resource resolvers must never see arbitrary user-controlled URLs or SVG images.
  const safeSpec = { ...spec, branding: { ...spec.branding, logoDataUrl: undefined as string | undefined } };
  if (logo && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo) && logo.length <= 2_000_000) {
    try {
      const buffer = await sharp(Buffer.from(logo.split(",")[1], "base64"), { limitInputPixels: 12_000_000 }).resize(400, 400, { fit: "inside" }).png().toBuffer();
      safeSpec.branding.logoDataUrl = `data:image/png;base64,${buffer.toString("base64")}`;
    } catch {
      // Invalid logo bytes must not prevent the map from rendering.
    }
  }
  return safeSpec;
}

export async function rasterize(svg: string, pixelWidth: number, fonts: ArtworkFont[], defaultFontFamily: string) {
  const fontDir = fonts.length ? await mkdtemp(join(tmpdir(), "cartomapper-fonts-")) : null;
  try {
    const fontFiles = fontDir ? await Promise.all(fonts.map(async ({ bytes }, i) => {
      const file = join(fontDir, `${i}.ttf`);
      await writeFile(file, bytes);
      return file;
    })) : [];
    return new Resvg(svg, {
      fitTo: { mode: "width", value: pixelWidth },
      font: { fontFiles, defaultFontFamily },
    }).render().asPng();
  } finally {
    if (fontDir) await rm(fontDir, { recursive: true, force: true });
  }
}
