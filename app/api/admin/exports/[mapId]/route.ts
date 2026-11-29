import { getExportAdmin, sameOrigin } from "@/lib/export/admin";
import { approveDownload, PENDING, PAID, privateResponse } from "@/lib/export/entitlement";
import { getServiceSupabase } from "@/lib/supabase/server";

export const runtime = "nodejs";

function response(content: object, status = 200) {
  return Response.json(content, { status, headers: privateResponse });
}

export async function POST(req: Request, { params }: RouteContext<"/api/admin/exports/[mapId]">) {
  if (!sameOrigin(req)) return response({ error: "Forbidden" }, 403);
  const [{ mapId }, admin] = await Promise.all([params, getExportAdmin()]);
  if (!admin) return response({ error: "Admin verification is required." }, 403);
  if (!/^[0-9a-f-]{36}$/i.test(mapId)) return response({ error: "Map not found." }, 404);
  const body = await req.json().catch(() => null) as { orderReference?: unknown } | null;
  const order = typeof body?.orderReference === "string" ? body.orderReference.trim() : "";
  if (!order || order.length > 200) return response({ error: "Enter the Selar order or transaction ID." }, 400);
  const { data: map, error } = await getServiceSupabase()!.from("map_jobs").select("id, status, output_options")
    .eq("id", mapId).in("status", [PENDING, PAID]).is("deleted_at", null).maybeSingle();
  if (error) return response({ error: "Could not load this request." }, 503);
  if (!map) return response({ error: "Pending request not found." }, 404);
  try {
    const result = await approveDownload(map, order, admin.id);
    if (result === "used") return response({ error: "This Selar order already unlocked another map." }, 409);
    if (result === "missing") return response({ error: "Pending request not found." }, 404);
    return response({ isPaid: true });
  } catch {
    return response({ error: "The approval could not be saved. Try again." }, 503);
  }
}
