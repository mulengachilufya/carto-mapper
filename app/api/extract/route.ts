import { NextResponse } from "next/server";
import { extractMapData, type ContextFile } from "@/lib/mapspec/extract";
import { accountsEnabled, getCurrentUser } from "@/lib/supabase/server";
import { allowAi } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  // Reading reports is AI work: signed-in users, within their AI limit.
  if (accountsEnabled()) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "signin" }, { status: 401 });
    if (!(await allowAi(user.id, "read"))) {
      return NextResponse.json({ error: "limit", message: "You've read a lot of files in a short time. Please try again later, or paste a table." }, { status: 429 });
    }
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const prompt = typeof body.prompt === "string" ? body.prompt : "";
  const files = Array.isArray(body.files)
    ? (body.files as ContextFile[]).filter((f) => f && typeof f.name === "string" && typeof f.mediaType === "string" && typeof f.dataBase64 === "string").slice(0, 6)
    : [];

  try {
    const result = await extractMapData(prompt, files);
    return NextResponse.json(result ?? { places: [], checks: [], meta: {} });
  } catch (err) {
    console.error("extract error:", err);
    // Degrade gracefully, the flow continues with whatever the user provided.
    return NextResponse.json({ places: [], checks: [], meta: {} });
  }
}
