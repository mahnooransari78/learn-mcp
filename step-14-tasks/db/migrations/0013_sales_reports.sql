-- Migration 0013: sales reports built by the generate_sales_report Workflow.
--
-- One row per Workflow run, keyed by (org_id, report_id). report_id is the Workflow
-- instance id, chosen by the tool that starts the run, so the row and the durable run
-- always name the same job. The Workflow writes progress and the finished summary here,
-- which gives the model something to read while the instance sleeps, waits or has already
-- aged out of Workflow storage.
--
-- Every write from the Workflow is an upsert or a guarded update keyed by
-- (org_id, report_id). Workflows retries a failed step, so repeating a write must never
-- duplicate a row or overwrite a finished report.

CREATE TABLE IF NOT EXISTS public.reports (
  org_id TEXT NOT NULL,
  report_id UUID NOT NULL,
  -- The user who started the run, from the verified tenant envelope.
  user_id TEXT NOT NULL,
  -- The calendar year the report covers. Null only while a run that never resolved one
  -- has ended (for example, the caller was not a member).
  year INTEGER,
  -- The full life of a report: queued -> building -> awaiting_approval -> published, with
  -- refused, expired and failed as deliberate endings, and no_data for a year with no orders.
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN (
      'queued', 'building', 'complete', 'awaiting_approval', 'published',
      'refused', 'expired', 'failed', 'no_data'
    )),
  -- What the instance is doing, in words a person can read from get_report_status.
  progress_step TEXT NOT NULL DEFAULT 'queued',
  -- Counted once at the start, and the number of orders the pages actually read.
  orders_total INTEGER NOT NULL DEFAULT 0 CHECK (orders_total >= 0),
  orders_done INTEGER NOT NULL DEFAULT 0 CHECK (orders_done >= 0),
  pages_done INTEGER NOT NULL DEFAULT 0 CHECK (pages_done >= 0),
  -- The finished report. Small on purpose: totals, 12 months, top 25 products/customers.
  summary JSONB,
  -- A short, user-safe reason for a refusal, a timeout or a failure. Never SQL detail.
  reason TEXT,
  approved_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  PRIMARY KEY (org_id, report_id),
  CONSTRAINT reports_reason_length CHECK (reason IS NULL OR char_length(reason) <= 500)
);

-- A user's own runs, newest first.
CREATE INDEX IF NOT EXISTS reports_org_user_created_idx
  ON public.reports (org_id, user_id, created_at DESC);

-- The company's approval queue, without scanning every report.
CREATE INDEX IF NOT EXISTS reports_org_status_created_idx
  ON public.reports (org_id, status, created_at DESC);

-- Same policy as every other business table: the company comes from the transaction
-- setting, never from a query parameter or a Workflow payload.
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.reports;
CREATE POLICY tenant_isolation ON public.reports
  FOR ALL
  TO app_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reports TO app_connector;
REVOKE TRUNCATE ON TABLE public.reports FROM app_connector, CURRENT_USER;

-- Prove the migration did what it says on every branch, so a fresh database fails here
-- rather than in production.
DO $$
DECLARE
  bad_table TEXT;
BEGIN
  SELECT string_agg(c.relname, ', ')
  INTO bad_table
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'reports'
    AND NOT (c.relrowsecurity AND c.relforcerowsecurity);

  IF bad_table IS NOT NULL THEN
    RAISE EXCEPTION 'These report tables do not have forced RLS: %', bad_table;
  END IF;

  SELECT string_agg(c.relname, ', ')
  INTO bad_table
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'reports'
    AND (
      has_table_privilege('app_connector', c.oid, 'TRUNCATE')
      OR has_table_privilege(current_user, c.oid, 'TRUNCATE')
    );

  IF bad_table IS NOT NULL THEN
    RAISE EXCEPTION 'TRUNCATE is still allowed on: %', bad_table;
  END IF;
END $$;
