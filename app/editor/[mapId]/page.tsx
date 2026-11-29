import { notFound } from "next/navigation";
import { Header } from "@/components/site/Header";
import { Footer } from "@/components/site/Footer";
import { SavedMapEditor } from "@/components/create/SavedMapEditor";
import { getOwnJob } from "@/lib/jobs";
import { parseMapSpec } from "@/lib/mapspec/schema";
import { getCurrentUser } from "@/lib/supabase/server";

export default async function EditorPage({ params, searchParams }: PageProps<"/editor/[mapId]">) {
  const [{ mapId }, query, user] = await Promise.all([params, searchParams, getCurrentUser()]);
  const map = user ? await getOwnJob(mapId, user.id) : null;
  if (!map) notFound();
  return (
    <>
      <Header />
      <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-12">
        <SavedMapEditor mapId={map.id} initialSpec={parseMapSpec(map.map_spec)} table={map.uploaded_data}
          prompt={map.vibe_prompt ?? ""} returningFromPayment={query.payment === "success"} />
      </main>
      <Footer />
    </>
  );
}
