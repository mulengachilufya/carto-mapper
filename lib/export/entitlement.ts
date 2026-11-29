import "server-only";
import { createHash } from "node:crypto";
import { getOwnJob, type JobRow } from "@/lib/jobs";
import { getServiceSupabase } from "@/lib/supabase/server";
import { EXPORT_PRICE_CENTS } from "./price";

export const CHECKOUT = "export_checkout";
export const PENDING = "export_pending";
export const PAID = "export_paid";
const ORDER_CLAIM = "export_order_claim";
export const privateResponse = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export interface ExportDetails {
  reference: string;
  checkoutEmail: string;
  openedAt: string;
  requestedAt?: string;
  orderReference?: string;
  approvedAt?: string;
  approvedBy?: string;
}

export function exportDetails(map: Pick<JobRow, "output_options">): ExportDetails | null {
  return map.output_options?.exportPayment ?? null;
}

function store() {
  const sb = getServiceSupabase();
  if (!sb) throw new Error("Map storage is unavailable");
  return sb;
}

export async function startCheckout(map: JobRow, userId: string, checkoutEmail: string) {
  const previous = exportDetails(map);
  if (previous) return previous;
  const details: ExportDetails = { reference: map.id, checkoutEmail, openedAt: new Date().toISOString() };
  let update = store().from("map_jobs").update({
    status: CHECKOUT, output_options: { ...map.output_options, exportPayment: details },
  }).eq("id", map.id).eq("user_id", userId).is("deleted_at", null);
  update = map.status == null ? update.is("status", null) : update.eq("status", map.status);
  const { data, error } = await update.select("id").maybeSingle();
  if (error) throw new Error("Checkout storage is unavailable");
  if (data) return details;
  const current = await getOwnJob(map.id, userId);
  if (!current || !exportDetails(current)) throw new Error("Could not save checkout");
  return exportDetails(current)!;
}

export async function requestApproval(map: JobRow, userId: string) {
  if (map.status === PAID || map.status === PENDING) return;
  const details = exportDetails(map);
  if (map.status !== CHECKOUT || !details) throw new Error("Start Selar checkout first");
  const { error } = await store().from("map_jobs").update({
    status: PENDING, output_options: { ...map.output_options, exportPayment: { ...details, requestedAt: new Date().toISOString() } },
  }).eq("id", map.id).eq("user_id", userId).eq("status", CHECKOUT).is("deleted_at", null);
  if (error) throw new Error("Could not send the approval request");
}

/** A namespaced UUID lets the existing Postgres primary key reserve each Selar order atomically. */
function claimId(order: string) {
  const digest = createHash("sha256").update(`cartomapper:selar-export-order:v1:${order}`).digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

export async function approveDownload(
  map: Pick<JobRow, "id" | "status" | "output_options">,
  orderReference: string,
  approvedBy: string,
): Promise<"approved" | "used" | "missing"> {
  if (map.status === PAID) return "approved";
  const details = exportDetails(map);
  if (!details || ![CHECKOUT, PENDING].includes(map.status ?? "")) return "missing";

  const order = orderReference.trim().toLowerCase();
  if (!order || order.length > 200) return "missing";
  const sb = store();
  const id = claimId(order);
  const { error } = await sb.from("map_jobs").upsert({
    id, industry: "internal_selar_order", status: ORDER_CLAIM,
    output_options: { mapId: map.id, orderReference: order, amountMinor: EXPORT_PRICE_CENTS, currency: "USD" },
  }, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw new Error("Could not reserve the Selar order");
  const { data: claim, error: lookupError } = await sb.from("map_jobs").select("output_options")
    .eq("id", id).eq("status", ORDER_CLAIM).maybeSingle();
  if (lookupError) throw new Error("Could not verify the order reservation");
  if (claim?.output_options?.mapId !== map.id) return "used";

  const { data, error: saveError } = await sb.from("map_jobs").update({
    status: PAID,
    output_options: { ...map.output_options, exportPayment: {
      ...details, orderReference: order, approvedBy, approvedAt: new Date().toISOString(),
    } },
  }).eq("id", map.id).in("status", [CHECKOUT, PENDING]).is("deleted_at", null).select("id").maybeSingle();
  if (saveError) throw new Error("Could not unlock the map");
  if (data) return "approved";
  const { data: current, error: currentError } = await sb.from("map_jobs").select("status").eq("id", map.id).is("deleted_at", null).maybeSingle();
  if (currentError) throw new Error("Could not confirm the unlock");
  return current?.status === PAID ? "approved" : "missing";
}
