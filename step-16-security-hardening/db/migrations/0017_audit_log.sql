-- Migration 0017: the tool-call audit log.
--
-- Why a table: a console line is not a record anyone can query after an incident, and a
-- customer may need to answer "who used this tool, when, and did it succeed?". One row is
-- one tool handler call for one company and one user.
--
-- What is deliberately NOT here:
--   * tool arguments (they can hold an email, a note or a document body),
--   * tool output (it can hold business rows or personal data),
--   * error messages (a Postgres error can quote a row or SQL),
--   * an email, a name or an IP address.
-- `user_id` is the opaque auth id from the verified token, which is enough to answer
-- "which account" without turning the audit table into a copy of the customer list.
--
-- The table is append-only for the connector: SELECT and INSERT only, no UPDATE or DELETE.
-- A future retention job must run as the owner and should be a deliberate, logged action.
CREATE TABLE IF NOT EXISTS public.audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id TEXT NOT NULL CHECK (char_length(org_id) BETWEEN 1 AND 128),
  user_id TEXT NOT NULL CHECK (char_length(user_id) BETWEEN 1 AND 128),
  -- The per-request id from the verified request context. It ties audit rows to the other
  -- log lines for the same request without recording any request content.
  request_id TEXT NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 128),
  tool TEXT NOT NULL CHECK (char_length(tool) BETWEEN 1 AND 64),
  -- The result in one word. `confirmation_required` means a destructive call was stopped at
  -- the elicitation gate and nothing changed; `rate_limited` means the call was refused
  -- before the handler ran.
  outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'error', 'confirmation_required', 'rate_limited')),
  duration_ms INTEGER NOT NULL CHECK (duration_ms BETWEEN 0 AND 600000),
  called_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The only read pattern: this company's calls, newest first. The read tool also filters on
-- org_id, but RLS is what makes a missed filter harmless.
CREATE INDEX IF NOT EXISTS audit_log_org_called_idx
  ON public.audit_log (org_id, called_at DESC, id DESC);

-- One user's recent calls, for an investigation.
CREATE INDEX IF NOT EXISTS audit_log_org_user_called_idx
  ON public.audit_log (org_id, user_id, called_at DESC);

-- Same policy as every other business table: the company comes from the transaction
-- setting, never from a tool argument.
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.audit_log;
CREATE POLICY tenant_isolation ON public.audit_log
  FOR ALL
  TO app_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- Append-only for the role the Worker uses. No UPDATE, no DELETE, no TRUNCATE.
GRANT SELECT, INSERT ON TABLE public.audit_log TO app_connector;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.audit_log FROM app_connector;
REVOKE TRUNCATE ON TABLE public.audit_log FROM CURRENT_USER;

-- Prove the migration did what it says on every branch. A fresh database should fail here
-- rather than serve an audit table that can leak another company's rows.
DO $$
DECLARE
  bad_table TEXT;
BEGIN
  SELECT string_agg(c.relname, ', ')
  INTO bad_table
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'audit_log'
    AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);

  IF bad_table IS NOT NULL THEN
    RAISE EXCEPTION 'public.audit_log is not forced under row-level security';
  END IF;
END $$;
