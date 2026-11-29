import { artwork } from "@/lib/export/artwork";
import { privateResponse } from "@/lib/export/entitlement";
import { getOwnJob } from "@/lib/jobs";
import { parseMapSpec } from "@/lib/mapspec/schema";
import { getCurrentUser } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: RouteContext<"/api/maps/[mapId]/preview">) {
  const [{ mapId }, user] = await Promise.all([params, getCurrentUser()]);
  const map = user ? await getOwnJob(mapId, user.id) : null;
  if (!map) return Response.json({ error: "Map not found" }, { status: 404, headers: privateResponse });
  const png = await artwork(parseMapSpec(map.map_spec), map.uploaded_data?.rows ?? [], true);
  return new Response(new Uint8Array(png), { headers: { ...privateResponse, "Content-Type": "image/png" } });
}
