import { isAdminCandidate, sameOrigin } from "@/lib/export/admin";
import { privateResponse } from "@/lib/export/entitlement";
import { createServerSupabase, getCurrentUser } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const user = await getCurrentUser();
  if (!isAdminCandidate(user) || !user.email) return new Response(null, { status: 403 });
  const supabase = await createServerSupabase();
  const destination = new URL("/auth/callback", request.headers.get("origin")!);
  destination.searchParams.set("next", "/admin");
  const { error } = await supabase.auth.signInWithOtp({
    email: user.email,
    options: { shouldCreateUser: false, emailRedirectTo: destination.href },
  });
  return Response.json(error ? { error: "The verification email could not be sent." } : { ok: true }, {
    status: error ? 503 : 200, headers: privateResponse,
  });
}
