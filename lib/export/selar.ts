import "server-only";
import { z } from "zod";
import type { JobRow } from "@/lib/jobs";
import { approveDownload, exportDetails } from "./entitlement";
import { EXPORT_PRICE_CENTS } from "./price";

const productUrl = "https://selar.com/90w51y7970";

function verifierConfig() {
  const { SELAR_PRODUCT_ID, SELAR_VERIFIER_URL, SELAR_VERIFIER_TOKEN, SELAR_RECEIPT_INBOX } = process.env;
  if (!SELAR_VERIFIER_URL || !SELAR_VERIFIER_TOKEN || !URL.canParse(SELAR_VERIFIER_URL)) return null;
  const url = new URL(SELAR_VERIFIER_URL);
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const inbox = SELAR_RECEIPT_INBOX?.trim().toLowerCase();
  if (inbox && !/^[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(inbox)) return null;
  return { url, token: SELAR_VERIFIER_TOKEN, inbox, productId: SELAR_PRODUCT_ID || "90w51y7970" };
}

export function checkoutEmail(reference: string, accountEmail: string) {
  const inbox = verifierConfig()?.inbox;
  if (!inbox) return accountEmail;
  const at = inbox.indexOf("@");
  return `${inbox.slice(0, at)}+cmo-${reference.replace(/-/g, "")}${inbox.slice(at)}`;
}

export function checkoutUrl(mapId: string, userId: string, email: string) {
  const url = new URL(productUrl);
  url.searchParams.set("add_to_cart", "1");
  url.searchParams.set("email", email);
  url.searchParams.set("mapId", mapId);
  url.searchParams.set("userId", userId);
  url.searchParams.set("cmo_reference", mapId);
  url.searchParams.set("return_url", `https://cartomapper.online/editor/${mapId}?payment=success`);
  return url.href;
}

export function automaticMode() {
  const config = verifierConfig();
  return { enabled: Boolean(config), receiptMode: Boolean(config?.inbox) };
}

const verifiedOrder = z.object({
  status: z.literal("paid"),
  reference: z.uuid(),
  productId: z.string(),
  orderReference: z.string().trim().min(1).max(200),
  amountMinor: z.literal(EXPORT_PRICE_CENTS),
  currency: z.literal("USD"),
});

export async function verifySelar(map: JobRow) {
  const config = verifierConfig();
  const details = exportDetails(map);
  if (!config || !details) return false;
  try {
    const response = await fetch(config.url, {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(3500),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.token}` },
      body: JSON.stringify({
        reference: details.reference, productId: config.productId, since: details.openedAt,
        receiptEmail: details.checkoutEmail,
      }),
    });
    if (!response.ok || response.status === 202) return false;
    const result = verifiedOrder.safeParse(await response.json());
    if (!result.success || result.data.reference !== details.reference || result.data.productId !== config.productId) return false;
    return await approveDownload(map, result.data.orderReference, "selar-automation") === "approved";
  } catch {
    // The admin fallback stays available if the verifier is delayed or unavailable.
    return false;
  }
}
