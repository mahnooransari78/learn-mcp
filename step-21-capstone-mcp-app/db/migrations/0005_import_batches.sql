-- Migration 0005: store stock-import batch payloads and send progress.
--
-- A CSV import is split into queue messages of up to 50 rows before anything is sent.
-- Storing those batches in the same tenant transaction as the `imports` row lets the
-- producer tell which batches were actually accepted by the queue (`sent_at IS NOT NULL`)
-- and lets `resume_stock_import` re-send only the batches that were never queued. A retry
-- can still duplicate a message after a crash between the queue call and the `sent_at`
-- update, so the consumer's `import_rows` ledger remains the idempotency boundary: a row is
-- never applied twice.
--
-- The table carries org_id and gets the same forced row-level security as every other
-- business table (migrations 0001 and 0002).

create table public.import_batches (
  org_id text not null,
  import_id text not null,
  ordinal integer not null check (ordinal >= 0),
  row_from integer not null check (row_from >= 2),
  row_to integer not null check (row_to >= 2),
  rows jsonb not null check (
    case
      when jsonb_typeof(rows) <> 'array' then false
      else jsonb_array_length(rows) between 1 and 50
    end
  ),
  sent_at timestamptz,
  primary key (org_id, import_id, ordinal),
  constraint import_batches_import_fk foreign key (org_id, import_id)
    references public.imports (org_id, id) on delete cascade,
  constraint import_batches_range_check check (row_to >= row_from)
);

create index import_batches_org_import_sent_idx
  on public.import_batches (org_id, import_id, sent_at, ordinal);

alter table public.import_batches enable row level security;
alter table public.import_batches force row level security;
create policy import_batches_tenant on public.import_batches
  for all
  to app_connector
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

-- The connector stores batches when an import starts and marks them sent after each
-- successful queue send. It has no DELETE and no TRUNCATE.
grant select, insert, update on table public.import_batches to app_connector;
revoke truncate on table public.import_batches from app_connector, current_user;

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
    and c.relname = 'import_batches'
    and not (c.relrowsecurity and c.relforcerowsecurity);

  if bad_table is not null then
    raise exception 'These import batch tables do not have forced RLS: %', bad_table;
  end if;

  select string_agg(c.relname, ', ')
  into bad_table
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'import_batches'
    and (has_table_privilege('app_connector', c.oid, 'TRUNCATE')
         or has_table_privilege(current_user, c.oid, 'TRUNCATE'));

  if bad_table is not null then
    raise exception 'TRUNCATE is still allowed on: %', bad_table;
  end if;
end $$;
