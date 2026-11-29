import { isPaid, privateResponse } from "@/lib/export/entitlement";
import { selarConfig, startSelar, verifySelar } from "@/lib/export/selar";
import { getOwnJob } from "@/lib/jobs";
import { getCurrentUser } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: RouteContext<"/api/maps/[mapId]/payment">) {
  const [{ mapId }, user] = await Promise.all([params, getCurrentUser()]);
  const map = user ? await getOwnJob(mapId, user.id) : null;
  if (!map) return Response.json({ error: "Map not found" }, { status: 404, headers: privateResponse });
  try {
    const config = selarConfig();
    const paid = await isPaid(mapId) ||
      (Boolean(config && new URL(request.url).searchParams.get("verify") === "1") && await verifySelar(mapId, config!));
    return Response.json({ mapId, isPaid: paid, checkoutAvailable: Boolean(config), receiptMode: Boolean(config?.inbox) }, { headers: privateResponse });
  } catch {
    return Response.json({ error: "Payment verification is temporarily unavailable." }, { status: 503, headers: privateResponse });
  }
}

export async function POST(_request: Request, { params }: RouteContext<"/api/maps/[mapId]/payment">) {
  const [{ mapId }, user] = await Promise.all([params, getCurrentUser()]);
  const map = user ? await getOwnJob(mapId, user.id) : null;
  if (!user || !map) return Response.json({ error: "Map not found" }, { status: 404, headers: privateResponse });
  try {
    if (await isPaid(mapId)) return Response.json({ isPaid: true }, { headers: privateResponse });
    const config = selarConfig();
    if (config) {
      if (await verifySelar(mapId, config)) return Response.json({ isPaid: true }, { headers: privateResponse });
      return Response.json(await startSelar(mapId, user, config), { headers: privateResponse });
    }
  } catch {
    // Avoid returning a checkout URL when storage or verification is unavailable.
  }
  return Response.json({ error: "Checkout is temporarily unavailable." }, { status: 503, headers: privateResponse });
}
