import { CHECKOUT, PAID, PENDING, privateResponse, requestApproval, startCheckout } from "@/lib/export/entitlement";
import { automaticMode, checkoutEmail, checkoutUrl, verifySelar } from "@/lib/export/selar";
import { getOwnJob } from "@/lib/jobs";
import { getCurrentUser } from "@/lib/supabase/server";

export const runtime = "nodejs";

function response(value: object, status = 200) {
  return Response.json(value, { status, headers: privateResponse });
}

export async function GET(request: Request, { params }: RouteContext<"/api/maps/[mapId]/payment">) {
  const [{ mapId }, user] = await Promise.all([params, getCurrentUser()]);
  const map = user ? await getOwnJob(mapId, user.id) : null;
  if (!map) return response({ error: "Map not found" }, 404);
  const mode = automaticMode();
  const verify = mode.enabled && new URL(request.url).searchParams.get("verify") === "1";
  const paid = map.status === PAID || (verify && await verifySelar(map));
  return response({ isPaid: paid, pending: map.status === PENDING, started: map.status === CHECKOUT, ...mode });
}

export async function POST(request: Request, { params }: RouteContext<"/api/maps/[mapId]/payment">) {
  const [{ mapId }, user] = await Promise.all([params, getCurrentUser()]);
  const map = user ? await getOwnJob(mapId, user.id) : null;
  if (!user?.email || !map) return response({ error: "Map not found" }, 404);
  if (map.status === PAID || await verifySelar(map)) return response({ isPaid: true });
  const input = await request.json().catch(() => null) as { action?: string } | null;
  try {
    if (input?.action === "request") {
      if (map.status !== CHECKOUT && map.status !== PENDING) return response({ error: "Start Selar checkout first" }, 409);
      await requestApproval(map, user.id);
      return response({ pending: true });
    }
    if (map.status === PENDING) return response({ pending: true });
    const details = await startCheckout(map, user.id, checkoutEmail(map.id, user.email));
    return response({ url: checkoutUrl(map.id, user.id, details.checkoutEmail), checkoutEmail: details.checkoutEmail });
  } catch {
    return response({ error: "Checkout is temporarily unavailable." }, 503);
  }
}
