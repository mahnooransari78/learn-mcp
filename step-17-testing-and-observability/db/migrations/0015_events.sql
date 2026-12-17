-- Migration 0015: the company-scoped event log.
--
-- Why a table as well as a Queue: a Queue wakes the server for work that has not been done
-- yet, but it is not a place a client can read history from. Poll-based delivery needs a
-- durable, ordered stream with a cursor, and the list_recent_events fallback needs the same
-- stream for clients with no Events support. Both read this table.
--
-- One row is one upstream fact. (org_id, event_id) is unique, so an at-least-once queue
-- delivery can insert again without creating a duplicate: the second insert is a no-op.
-- `seq` is the cursor. It is global and monotonic, which is fine because it is opaque to
-- clients and every query is already limited to one company by row-level security.
CREATE TABLE IF NOT EXISTS public.event_log (
  seq BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  name TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, event_id)
);

-- The only read pattern: this company's events after a cursor, in order. The unique
-- constraint already indexes (org_id, event_id); this one serves the poll query.
CREATE INDEX IF NOT EXISTS event_log_org_seq_idx ON public.event_log (org_id, seq);

ALTER TABLE public.event_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.event_log;
CREATE POLICY tenant_isolation ON public.event_log
  FOR ALL
  TO app_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, DELETE ON TABLE public.event_log TO app_connector;
REVOKE TRUNCATE ON TABLE public.event_log FROM app_connector, CURRENT_USER;

-- Prove the table fails closed on a fresh branch. This mirrors the check in 0006 for the
-- tables that existed then; a later migration has to prove its own.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'event_log'
      AND c.relrowsecurity
      AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'public.event_log is not forced under row-level security';
  END IF;
END $$;
