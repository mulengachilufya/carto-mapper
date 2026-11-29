import "server-only";
import { z } from "zod";
import { getServiceSupabase } from "@/lib/supabase/server";
import { isPaid } from "./entitlement";

export function selarConfig() {
  const { SELAR_CHECKOUT_URL, SELAR_PRODUCT_ID, SELAR_VERIFIER_URL, SELAR_VERIFIER_TOKEN, SELAR_RECEIPT_INBOX, URL: netlifyUrl } = process.env;
  if (!SELAR_CHECKOUT_URL || !SELAR_PRODUCT_ID || !SELAR_VERIFIER_URL || !SELAR_VERIFIER_TOKEN) return null;
  const checkout = URL.canParse(SELAR_CHECKOUT_URL) ? new URL(SELAR_CHECKOUT_URL) : null;
  const verifier = URL.canParse(SELAR_VERIFIER_URL) ? new URL(SELAR_VERIFIER_URL) : null;
  if (!checkout || !verifier || checkout.protocol !== "https:" || verifier.protocol !== "https:" ||
      !["selar.com", "selar.co", "www.selar.com", "www.selar.co"].includes(checkout.hostname) ||
      checkout.username || checkout.password || verifier.username || verifier.password) return null;
  const inbox = SELAR_RECEIPT_INBOX?.trim().toLowerCase();
  if (inbox && !/^[a-z0-9.!#$%&'*=/^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(inbox)) return null;
  return { checkout, verifier, token: SELAR_VERIFIER_TOKEN, productId: SELAR_PRODUCT_ID,
    site: netlifyUrl || "https://cartomapper.online", inbox };
}

function receiptAlias(inbox: string | undefined, reference: string): string | undefined {
  if (!inbox) return;
  const at = inbox.indexOf("@");
  return `${inbox.slice(0, at)}+cmo-${reference.replace(/-/g, "")}${inbox.slice(at)}`;
}

export async function startSelar(mapId: string, user: { id: string; email?: string }, config: NonNullable<ReturnType<typeof selarConfig>>) {
  const sb = getServiceSupabase()!;
  const { error } = await sb.from("map_export_checkouts").upsert({ map_id: mapId }, { onConflict: "map_id", ignoreDuplicates: true });
  if (error) throw new Error("Checkout storage is unavailable");
  const { data, error: lookupError } = await sb.from("map_export_checkouts").select("reference").eq("map_id", mapId).single();
  if (lookupError || !data?.reference) throw new Error("Checkout reference is unavailable");

  const url = new URL(config.checkout);
  url.searchParams.set("add_to_cart", "1");
  const receiptEmail = receiptAlias(config.inbox, data.reference);
  if (receiptEmail || user.email) url.searchParams.set("email", receiptEmail ?? user.email!);
  url.searchParams.set("mapId", mapId);
  url.searchParams.set("userId", user.id);
  url.searchParams.set("cmo_reference", data.reference);
  url.searchParams.set("return_url", new URL(`/editor/${mapId}?payment=success`, config.site).href);
  return { url: url.href, reference: data.reference as string, receiptEmail };
}

const verifiedOrder = z.object({
  status: z.literal("paid"),
  reference: z.uuid(),
  productId: z.string(),
  orderReference: z.string().trim().min(1).max(200),
  amountMinor: z.literal(200),
  currency: z.literal("USD"),
});

export async function verifySelar(mapId: string, config: NonNullable<ReturnType<typeof selarConfig>>) {
  const sb = getServiceSupabase()!;
  const { data, error } = await sb.from("map_export_checkouts").select("reference, created_at").eq("map_id", mapId).maybeSingle();
  if (error) throw new Error("Checkout storage is unavailable");
  if (!data) return false;

  // The verifier is controlled by the merchant and operates on independently obtained Selar sale records.
  const response = await fetch(config.verifier, {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(4500),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.token}` },
    body: JSON.stringify({
      reference: data.reference, productId: config.productId, since: data.created_at,
      receiptEmail: receiptAlias(config.inbox, data.reference),
    }),
  });
  if (response.status === 404 || response.status === 202) return false;
  if (!response.ok) throw new Error("The payment verifier is unavailable");
  const result = verifiedOrder.safeParse(await response.json());
  if (!result.success || result.data.reference !== data.reference || result.data.productId !== config.productId) return false;

  const { data: inserted, error: saveError } = await sb.from("map_export_entitlements").upsert({
    map_id: mapId, provider: "selar", order_reference: result.data.orderReference, amount_minor: 200, currency: "USD",
  }, { onConflict: "map_id", ignoreDuplicates: true }).select("map_id").maybeSingle();
  if (saveError?.code === "23505") return false; // This order has already been used by a different map.
  if (saveError) throw new Error("Could not save the payment");
  return Boolean(inserted) || await isPaid(mapId);
}
