import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";

export async function isPaid(mapId: string): Promise<boolean> {
  const sb = getServiceSupabase();
  if (!sb) throw new Error("Map storage is unavailable");
  const { data, error } = await sb.from("map_export_entitlements").select("map_id").eq("map_id", mapId).maybeSingle();
  if (error) throw new Error("Export payment status is unavailable");
  return data !== null;
}

export const privateResponse = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
