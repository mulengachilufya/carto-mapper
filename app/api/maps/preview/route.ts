import { artwork } from "@/lib/export/artwork";
import { privateResponse } from "@/lib/export/entitlement";
import { parseMapSpec } from "@/lib/mapspec/schema";
import type { Row } from "@/lib/data/parse";
import { accountsEnabled } from "@/lib/supabase/server";

export const runtime = "nodejs";

/** Keyless development still uses the raster renderer. Published maps use the stored-project route. */
export async function POST(req: Request) {
  if (accountsEnabled() || process.env.NETLIFY === "true") return new Response(null, { status: 404 });
  const body = await req.json().catch(() => null) as { spec?: unknown; rows?: Row[] } | null;
  if (!body?.spec) return new Response(null, { status: 400 });
  const png = await artwork(parseMapSpec(body.spec), (body.rows ?? []).slice(0, 5000), true);
  return new Response(new Uint8Array(png), { headers: { ...privateResponse, "Content-Type": "image/png" } });
}
