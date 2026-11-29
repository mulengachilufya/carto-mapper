import { NextResponse } from "next/server";
import { accountsEnabled, getCurrentUser } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Who is signed in and which account features are enabled. */
export async function GET() {
  const accounts = accountsEnabled();
  const user = accounts ? await getCurrentUser() : null;
  return NextResponse.json({
    accounts,
    ai: Boolean(process.env.ANTHROPIC_API_KEY),
    user: user
      ? { email: user.email, firstName: (user.user_metadata?.first_name as string | undefined) ?? null }
      : null,
  });
}
