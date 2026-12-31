-- Stockroom Inventory core tables.
--
-- Every business table carries org_id NOT NULL and has row-level security enabled
-- and forced. The Worker sets app.tenant_id per transaction with set_config()
-- (see src/db/tenant.ts), and the connector role has no BYPASSRLS.

create table public.company_settings (
  org_id text primary key,
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  default_lead_time_days integer not null default 5
    check (default_lead_time_days between 0 and 365),
  low_stock_email text,
  updated_at timestamptz not null default now()
);

alter table public.company_settings enable row level security;
alter table public.company_settings force row level security;

create policy company_settings_tenant on public.company_settings
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

-- Append-only tool-call audit log. The connector role is granted SELECT and INSERT
-- only by scripts/setup-connector-role.ts, so rows can never be edited or deleted.
create table public.audit_log (
  id bigint generated always as identity,
  org_id text not null,
  user_id text not null,
  tool_name text not null check (char_length(tool_name) <= 64),
  outcome text not null
    check (outcome in ('ok', 'error', 'confirmation_required', 'rate_limited')),
  duration_ms integer not null check (duration_ms between 0 and 600000),
  created_at timestamptz not null default now(),
  primary key (org_id, id)
);

create index audit_log_org_created_idx
  on public.audit_log (org_id, created_at desc, id desc);

alter table public.audit_log enable row level security;
alter table public.audit_log force row level security;

create policy audit_log_tenant on public.audit_log
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));
