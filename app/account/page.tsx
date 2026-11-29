import Link from "next/link";
import { redirect } from "next/navigation";
import { Header } from "@/components/site/Header";
import { Footer } from "@/components/site/Footer";
import { MapList } from "@/components/account/MapList";
import { DeleteAccount } from "@/components/account/DeleteAccount";
import { accountsEnabled, getCurrentUser } from "@/lib/supabase/server";
import { isAdminCandidate } from "@/lib/export/admin";
import { listOwnJobs } from "@/lib/jobs";

export const metadata = { title: "My maps · CartoMapper" };
export const dynamic = "force-dynamic";

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  if (!accountsEnabled()) redirect("/create");
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/account");

  const query = await searchParams;
  const page = typeof query.page === "string" && /^\d{1,5}$/.test(query.page) ? Math.max(1, Number(query.page)) : 1;
  const size = 60;
  const maps = await listOwnJobs(user.id, (page - 1) * size, size + 1);
  const firstName = (user.user_metadata?.first_name as string | undefined) ?? null;

  return (
    <>
      <Header />
      <main className="atlas-grain flex-1 bg-atlas-paper">
        <div className="mx-auto w-full max-w-6xl px-5 py-12 lg:px-8 lg:py-16">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div>
              <p className="eyebrow text-atlas-leather">Your atlas</p>
              <h1 className="display mt-2 text-4xl font-semibold text-atlas-ink sm:text-5xl">
                {firstName ? `${firstName}'s maps` : "My maps"}
              </h1>
              <p className="mt-2 text-atlas-ink-2">{user.email}</p>
            </div>

          </div>

          <div className="mt-10 flex flex-wrap items-center gap-3">
            <Link
              href="/create"
              className="inline-flex h-11 items-center rounded-full bg-atlas-forest px-6 text-sm font-medium text-atlas-paper transition-colors hover:bg-atlas-moss"
            >
              + Make a new map
            </Link>
            {isAdminCandidate(user) && <Link href="/admin" className="underline">Admin</Link>}
            <form action="/auth/signout" method="post">
              <button className="inline-flex h-11 items-center rounded-full px-5 text-sm text-atlas-ink-2 hover:bg-atlas-card hover:text-atlas-ink">
                Sign out
              </button>
            </form>
          </div>

          <MapList maps={maps.slice(0, size)} />
          {(page > 1 || maps.length > size) && (
            <nav aria-label="Saved map pages" className="mt-4 flex gap-4 text-sm">
              {page > 1 && <Link className="underline" href={`/account?page=${page - 1}`}>Newer maps</Link>}
              {maps.length > size && <Link className="underline" href={`/account?page=${page + 1}`}>Older maps</Link>}
            </nav>
          )}
          <DeleteAccount />
        </div>
      </main>
      <Footer />
    </>
  );
}
