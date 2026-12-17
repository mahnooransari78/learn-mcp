-- Per-company settings (one row per company). Read/written by the app_connector role
-- inside a tenant transaction (app.tenant_id set). RLS keeps companies apart.
CREATE TABLE IF NOT EXISTS public.company_settings (
  org_id TEXT PRIMARY KEY,
  currency TEXT NOT NULL DEFAULT 'USD',
  fiscal_year_start_month INTEGER NOT NULL DEFAULT 1 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  sales_threshold NUMERIC(12,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.company_settings;
CREATE POLICY tenant_isolation ON public.company_settings
  FOR ALL
  TO app_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.company_settings TO app_connector;
REVOKE TRUNCATE ON TABLE public.company_settings FROM app_connector, CURRENT_USER;

-- Seed default settings for demo organizations
INSERT INTO public.company_settings (org_id, currency, fiscal_year_start_month, sales_threshold)
VALUES
  ('00000000000000000000000000000001', 'USD', 1, 1000.00),
  ('00000000000000000000000000000002', 'USD', 1, 500.00)
ON CONFLICT (org_id) DO NOTHING;
