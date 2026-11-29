import "server-only";
import type { User } from "@supabase/supabase-js";
import { createServerSupabase, getCurrentUser } from "@/lib/supabase/server";

const allowedEmail = "cmulenga672@gmail.com";

export function isAdminCandidate(user: User | null): user is User {
  return user?.email?.trim().toLowerCase() === allowedEmail;
}

export async function getExportAdmin() {
  const user = await getCurrentUser();
  if (!isAdminCandidate(user)) return null;
  const adminId = process.env.CMO_ADMIN_USER_ID?.trim();
  if (adminId) return user.id === adminId ? user : null;

  // Public signup auto-confirms email addresses. Require verified inbox access via
  // a recent Supabase email login, in addition to the account's email address.
  const client = await createServerSupabase();
  const { data } = await client.auth.getClaims();
  const claims = data?.claims;
  const cutoff = Math.floor(Date.now() / 1000) - 12 * 60 * 60;
  if (claims?.sub !== user.id || !Array.isArray(claims?.amr)) return null;
  return claims.amr.some((entry) => typeof entry === "object" && entry?.method === "otp" &&
    typeof entry.timestamp === "number" && entry.timestamp >= cutoff) ? user : null;
}

/** Browsers report the request's site independently of proxy URL rewriting. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin)) return false;
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite) return fetchSite === "same-origin";
  const target = new URL(request.url);
  const source = new URL(origin);
  return source.origin === target.origin ||
    (source.host === request.headers.get("host") && source.protocol === target.protocol);
}
