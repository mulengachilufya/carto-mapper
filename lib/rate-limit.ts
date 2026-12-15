import { createHash } from "node:crypto";
import { getServiceSupabase } from "@/lib/supabase/server";

/**
 * Shared limits for the account endpoints (sign-up, reset codes, deletion), kept in
 * Postgres so they hold across every serverless instance. Keys are hashed, so the
 * table never stores an email or IP address in the clear.
 *
 * If the `rate_hit` function isn't installed yet (supabase/schema.sql), requests are
 * let through and the gap is logged, so a missing migration can't lock anyone out.
 */
export async function allow(key: string, max: number, windowSeconds: number): Promise<boolean> {
  const sb = getServiceSupabase();
  if (!sb) return true;
  const hashed = createHash("sha256").update(key).digest("hex");
  const { data, error } = await sb.rpc("rate_hit", { p_key: hashed, p_window_seconds: windowSeconds, p_max: max });
  if (error) {
    console.error("[rate-limit] rate_hit unavailable, allowing:", error.message);
    return true;
  }
  return data !== false;
}

/** The visitor's IP as Netlify reports it. */
export function clientIp(req: Request): string {
  const h = req.headers;
  return (
    h.get("x-nf-client-connection-ip") ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    h.get("x-real-ip") ||
    "unknown"
  );
}

export const tooMany = (what = "tries") =>
  Response.json({ error: `Too many ${what}. Please wait a few minutes and try again.` }, { status: 429 });

/**
 * AI work per person, per hour and per day: roomy for real use (a map is one brief
 * plus up to three design steps), a ceiling for scripts. Previews are free, so
 * without this one account could spend without limit.
 */
const AI_LIMITS = {
  map: [[30, 60 * 60], [100, 24 * 60 * 60]],
  step: [[90, 60 * 60], [300, 24 * 60 * 60]],
  read: [[20, 60 * 60], [60, 24 * 60 * 60]],
} as const;

export async function allowAi(userId: string, kind: keyof typeof AI_LIMITS): Promise<boolean> {
  for (const [max, windowSeconds] of AI_LIMITS[kind]) {
    if (!(await allow(`ai:${kind}:${windowSeconds}:user:${userId}`, max, windowSeconds))) return false;
  }
  return true;
}

/** Shown when someone reaches their AI limit; the rulebook still makes maps. */
export const AI_LIMIT_REASON = "you've reached the AI designer's limit for now";
