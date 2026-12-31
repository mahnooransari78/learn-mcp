-- Migration 0004: CSV stock imports processed by Cloudflare Queues.
--
-- An import is created by the start_stock_import tool in one tenant transaction: one row
-- in `imports`, after which the tool sends row chunks to the `stock-imports-step-21` queue.
-- The consumer records each processed row in `import_rows` with its final status (applied or
-- failed), keyed by (org_id, import_id, row_number), which makes retries idempotent and keeps
-- a durable report of failed rows for get_import_status.
--
-- Both tables carry org_id and get the same forced row-level security as every other
-- business table (migrations 0001 and 0002).

create table public.imports (
  org_id text not null,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  kind text not null check (kind in ('supplier_price_list', 'stock_count')),
  status text not null default 'queued'
    check (status in ('queued', 'running', 'complete', 'queue_failed')),
  file_name text not null check (char_length(file_name) between 1 and 200),
  total_rows integer not null check (total_rows > 0 and total_rows <= 1000),
  processed_rows integer not null default 0 check (processed_rows >= 0),
  failed_rows integer not null default 0 check (failed_rows >= 0),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  constraint imports_counts_check check (processed_rows + failed_rows <= total_rows)
);

create index imports_org_created_by_created_idx
  on public.imports (org_id, created_by, created_at desc, id desc);

create table public.import_rows (
  org_id text not null,
  import_id text not null,
  row_number integer not null check (row_number >= 2),
  status text not null check (status in ('applied', 'failed')),
  error text check (error is null or char_length(error) <= 500),
  raw_row text not null check (char_length(raw_row) <= 500),
  applied_at timestamptz,
  primary key (org_id, import_id, row_number),
  constraint import_rows_import_fk foreign key (org_id, import_id)
    references public.imports (org_id, id) on delete cascade,
  constraint import_rows_outcome_check check (
    (status = 'applied' and error is null and applied_at is not null)
    or (status = 'failed' and error is not null and applied_at is null)
  )
);

create index import_rows_org_import_status_idx
  on public.import_rows (org_id, import_id, status, row_number);

alter table public.imports enable row level security;
alter table public.imports force row level security;
create policy imports_tenant on public.imports
  for all
  to app_connector
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table public.import_rows enable row level security;
alter table public.import_rows force row level security;
create policy import_rows_tenant on public.import_rows
  for all
  to app_connector
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

-- The connector creates and updates imports and appends row outcomes. Neither table gets
-- DELETE; import_rows is append-only.
grant select, insert, update on table public.imports to app_connector;
grant select, insert on table public.import_rows to app_connector;
revoke truncate on table public.imports from app_connector, current_user;
revoke truncate on table public.import_rows from app_connector, current_user;

-- Prove the migration did what it says on every branch, so a fresh database fails here
-- rather than in production.
do $$
declare
  bad_table text;
begin
  select string_agg(c.relname, ', ')
  into bad_table
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname in ('imports', 'import_rows')
    and not (c.relrowsecurity and c.relforcerowsecurity);

  if bad_table is not null then
    raise exception 'These import tables do not have forced RLS: %', bad_table;
  end if;

  select string_agg(c.relname, ', ')
  into bad_table
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname in ('imports', 'import_rows')
    and (has_table_privilege('app_connector', c.oid, 'TRUNCATE')
         or has_table_privilege(current_user, c.oid, 'TRUNCATE'));

  if bad_table is not null then
    raise exception 'TRUNCATE is still allowed on: %', bad_table;
  end if;
end $$;
