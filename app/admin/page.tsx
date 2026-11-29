import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminVerification, ApproveExport, RefreshPending } from "@/components/admin/AdminUnlock";
import { Header } from "@/components/site/Header";
import { getExportAdmin, isAdminCandidate } from "@/lib/export/admin";
import { exportDetails, PENDING, PAID } from "@/lib/export/entitlement";
import { EXPORT_PRICE } from "@/lib/export/price";
import { getCurrentUser, getServiceSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Admin · CartoMapper" };
export const dynamic = "force-dynamic";

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const user = await getCurrentUser();
  if (!isAdminCandidate(user)) notFound();
  const admin = await getExportAdmin();
  const query = await searchParams;
  const usersTab = query.tab === "users";
  const paidTab = query.tab === "approved";
  const page = typeof query.page === "string" && /^\d{1,5}$/.test(query.page) ? Math.max(1, Number(query.page)) : 1;
  const size = 20;
  const sb = getServiceSupabase()!;
  const accounts = admin && usersTab ? await sb.auth.admin.listUsers({ page, perPage: size }) : null;
  const queue = admin && !usersTab ? await sb.from("map_jobs")
    .select("id, user_id, map_spec, output_options")
    .eq("status", paidTab ? PAID : PENDING).is("deleted_at", null)
    .order(`output_options->exportPayment->>${paidTab ? "approvedAt" : "requestedAt"}`, { ascending: !paidTab })
    .range((page - 1) * size, page * size) : null;
  const entries = queue?.data ?? [];
  const tab = usersTab ? "users" : paidTab ? "approved" : "pending";
  const hasMore = usersTab ? Boolean(accounts && !accounts.error && accounts.data.nextPage) : entries.length > size;
  const time = (value?: string) => value ? new Intl.DateTimeFormat("en", {
    timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short",
  }).format(new Date(value)) : "";

  return <>
    <Header />
    <main className="mx-auto w-full max-w-5xl flex-1 space-y-6 px-5 py-12">
      <h1 className="display text-4xl font-semibold text-ink">CartoMapper admin</h1>
      {!admin ? <AdminVerification /> : <>
        {tab === "pending" && <RefreshPending />}
        <nav className="flex flex-wrap gap-4 text-sm" aria-label="Admin sections">
          {[["pending", "Pending downloads"], ["approved", "Approved downloads"], ["users", "User accounts"]].map(([id, label]) =>
            <Link key={id} href={`/admin?tab=${id}`} aria-current={id === tab ? "page" : undefined}
              className={id === tab ? "font-semibold text-ink" : "text-muted underline"}>{label}</Link>)}
        </nav>
        {accounts?.error || queue?.error ? <p role="alert">This section could not be loaded. Refresh and try again.</p> : usersTab ?
          <ul className="divide-y divide-line rounded-lg border border-line">
            {accounts?.data.users.map((account) => <li key={account.id} className="p-4">
              <p className="font-medium">{account.email}</p>
              <p className="text-sm text-muted">{time(account.created_at)} · {account.id}</p>
            </li>)}
          </ul> : <>
            {!paidTab && <p className="text-sm text-muted">
              Match the checkout email and confirm a settled Selar sale for the {EXPORT_PRICE} export before approving. <a href="https://selar.com/me" target="_blank" rel="noreferrer" className="underline">Open Selar</a>
            </p>}
            {entries.length === 0 && <p className="text-muted">{paidTab ? "No approved downloads on this page." : "No pending downloads."}</p>}
            <div className="grid gap-4">
              {entries.slice(0, size).map((map) => {
                const details = exportDetails(map);
                const title = (map.map_spec as { title?: string } | null)?.title ?? "Untitled map";
                return <article key={map.id} className="grid gap-4 rounded-lg border border-line p-4 sm:grid-cols-2">
                  <div className="min-w-0 space-y-1 break-words">
                    <h2 className="display text-xl font-semibold">{title}</h2>
                    <p className="font-medium">{details?.checkoutEmail}</p>
                    <p className="text-sm text-muted">{time(paidTab ? details?.approvedAt : details?.requestedAt)}</p>
                    <p className="text-sm text-muted">{map.id}</p>
                  </div>
                  {paidTab ? <p className="text-sm text-muted">Selar order {details?.orderReference}</p> : <ApproveExport mapId={map.id} />}
                </article>;
              })}
            </div>
          </>}
        {(page > 1 || hasMore) && <nav aria-label="More records" className="flex gap-4 text-sm">
          {page > 1 && <Link className="underline" href={`/admin?tab=${tab}&page=${page - 1}`}>Previous</Link>}
          {hasMore && <Link className="underline" href={`/admin?tab=${tab}&page=${page + 1}`}>Next</Link>}
        </nav>}
      </>}
    </main>
  </>;
}
