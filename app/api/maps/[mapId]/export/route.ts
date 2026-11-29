import sharp from "sharp";
import { artwork, rasterize } from "@/lib/export/artwork";
import { PAID, privateResponse } from "@/lib/export/entitlement";
import { makeArchive, makePdf, standaloneSvg } from "@/lib/export/vector";
import { getOwnJob } from "@/lib/jobs";
import { parseMapSpec } from "@/lib/mapspec/schema";
import { getCurrentUser } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: RouteContext<"/api/maps/[mapId]/export">) {
  const [{ mapId }, user] = await Promise.all([params, getCurrentUser()]);
  const map = user ? await getOwnJob(mapId, user.id) : null;
  if (!map) return Response.json({ error: "Map not found" }, { status: 404, headers: privateResponse });
  if (map.status !== PAID) return Response.json({ error: "This map has not been unlocked." }, { status: 402, headers: privateResponse });

  const spec = parseMapSpec(map.map_spec);
  const { svg, width, height, fonts } = await artwork(spec, map.uploaded_data?.rows ?? [], false);
  const format = new URL(request.url).searchParams.get("format");
  const filename = spec.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100) || "cartomapper-map";
  const file = (data: ArrayBuffer, type: string, extension: string) => new Response(data, {
    headers: { ...privateResponse, "Content-Type": type, "Content-Disposition": `attachment; filename="${filename}.${extension}"` },
  });
  if (format === "png" || format === "jpeg") {
    const dpi = new URL(request.url).searchParams.get("dpi") === "150" ? 150 : 300;
    const pixels = [width, height].map((points) => Math.round(points * dpi / 72));
    const raster = await rasterize(svg, pixels[0], fonts, spec.typography.text);
    const image = sharp(raster).resize(pixels[0], pixels[1], { fit: "fill" }).withMetadata({ density: dpi });
    const bytes = format === "jpeg"
      ? await image.jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer()
      : await image.png().toBuffer();
    return file(new Uint8Array(bytes).buffer, `image/${format}`, format === "jpeg" ? "jpg" : "png");
  }
  if (format === "svg") return file(new TextEncoder().encode(standaloneSvg(svg, fonts)).buffer, "image/svg+xml", "svg");
  const pdf = await makePdf(svg, width, height, fonts);
  if (format === "pdf") return file(new Uint8Array(pdf).buffer, "application/pdf", "pdf");
  return file(new Uint8Array(makeArchive(filename, standaloneSvg(svg, fonts), pdf)).buffer, "application/zip", "zip");
}
