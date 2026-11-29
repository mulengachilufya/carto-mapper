-- One settled purchase can unlock exactly one owned map.
create table if not exists public.map_export_entitlements (
  map_id uuid primary key references public.map_jobs(id) on delete cascade,
  provider text not null check (provider = 'selar'),
  order_reference text not null unique check (length(order_reference) between 1 and 200),
  amount_minor integer not null check (amount_minor = 200),
  currency text not null check (currency = 'USD'),
  verified_at timestamptz not null default now()
);

alter table public.map_export_entitlements enable row level security;
revoke all on public.map_export_entitlements from public, anon, authenticated;
grant select, insert on public.map_export_entitlements to service_role;

-- A stable reference survives tabs, returns, and retried checkout requests.
create table if not exists public.map_export_checkouts (
  map_id uuid primary key references public.map_jobs(id) on delete cascade,
  reference uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);

alter table public.map_export_checkouts enable row level security;
revoke all on public.map_export_checkouts from public, anon, authenticated;
grant select, insert on public.map_export_checkouts to service_role;
