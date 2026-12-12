-- Migration 0011: the per-company playbook that backs the company-playbook skill.
--
-- One row per company. The server reads the caller's row (through the tenant
-- transaction) and renders it into the skill as quoted data. The admin-only
-- update_company_playbook tool writes this table and bumps `version`, so the skill's
-- digest changes and a client asks for approval again.
--
-- Same shape as company_settings (0007): the connector role may read and write its own
-- company's row, RLS forces every statement to match app.tenant_id, and TRUNCATE is
-- removed because RLS does not apply to it.

CREATE TABLE IF NOT EXISTS public.company_playbook (
  org_id TEXT PRIMARY KEY,
  content TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Mirrors PLAYBOOK_MAX_LENGTH in src/company-playbook.ts. Keep the two in step.
  CONSTRAINT company_playbook_content_length CHECK (char_length(content) <= 2000)
);

ALTER TABLE public.company_playbook ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_playbook FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.company_playbook;
CREATE POLICY tenant_isolation ON public.company_playbook
  FOR ALL
  TO app_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.company_playbook TO app_connector;
REVOKE TRUNCATE ON TABLE public.company_playbook FROM app_connector, CURRENT_USER;

-- Prove the migration did what it says, so a fresh branch fails here, not in production.
DO $$
DECLARE
  forced boolean;
  can_truncate boolean;
BEGIN
  SELECT c.relrowsecurity AND c.relforcerowsecurity
  INTO forced
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'company_playbook';

  IF forced IS NOT TRUE THEN
    RAISE EXCEPTION 'public.company_playbook must have forced row-level security';
  END IF;

  SELECT has_table_privilege('app_connector', 'public.company_playbook', 'TRUNCATE')
  INTO can_truncate;

  IF can_truncate IS TRUE THEN
    RAISE EXCEPTION 'app_connector must not be able to TRUNCATE public.company_playbook';
  END IF;
END $$;
