-- Migration 0012: bulk order imports.
--
-- An import is created by the bulk_import_orders tool in one tenant transaction:
-- one row in `imports`, then one row per order in `import_rows`. Only after that
-- commit does the tool send the batches to the `order-imports` queue. The consumer
-- moves each `import_rows` row from pending to done or failed, which makes the
-- background work observable and safe to retry.
--
-- Both tables carry org_id and get the same forced row-level security as the other
-- business tables (migration 0006 and 0011).

CREATE TABLE IF NOT EXISTS public.imports (
  org_id TEXT NOT NULL,
  import_id UUID NOT NULL DEFAULT gen_random_uuid(),
  -- The user who started the import. The consumer re-checks that this user is still
  -- a member with permission before it writes anything.
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'complete', 'refused', 'queue_failed')),
  -- CSV data rows and the number of orders they group into (one source_ref = one order).
  total_rows INTEGER NOT NULL CHECK (total_rows > 0),
  total_orders INTEGER NOT NULL CHECK (total_orders > 0),
  -- A short, user-safe explanation for a refusal or a queue failure. Never SQL detail.
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  PRIMARY KEY (org_id, import_id),
  CONSTRAINT imports_reason_length CHECK (reason IS NULL OR char_length(reason) <= 500)
);

CREATE INDEX IF NOT EXISTS imports_org_user_created_idx
  ON public.imports (org_id, user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.import_rows (
  org_id TEXT NOT NULL,
  import_id UUID NOT NULL,
  -- The physical CSV line where this order starts (the header is line 1).
  row_number INTEGER NOT NULL CHECK (row_number >= 2),
  -- How many CSV rows this order occupies (a multi-line order has more than one).
  row_count INTEGER NOT NULL CHECK (row_count > 0),
  source_ref TEXT NOT NULL CHECK (char_length(source_ref) BETWEEN 1 AND 100),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'done', 'failed')),
  -- A short reason for a failed row, safe to show to the user.
  error TEXT,
  order_id UUID,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, import_id, row_number),
  -- One order per source_ref inside an import. The producer groups lines before it
  -- queues anything, so this also catches a bug in that grouping.
  UNIQUE (org_id, import_id, source_ref),
  FOREIGN KEY (org_id, import_id)
    REFERENCES public.imports (org_id, import_id)
    ON DELETE CASCADE,
  CONSTRAINT import_rows_error_length CHECK (error IS NULL OR char_length(error) <= 500)
);

CREATE INDEX IF NOT EXISTS import_rows_org_import_status_idx
  ON public.import_rows (org_id, import_id, status);

-- Same policy as every other business table: the company comes from the transaction
-- setting, never from a query parameter or a message body.
ALTER TABLE public.imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.imports;
CREATE POLICY tenant_isolation ON public.imports
  FOR ALL
  TO app_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE public.import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_rows FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.import_rows;
CREATE POLICY tenant_isolation ON public.import_rows
  FOR ALL
  TO app_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.imports TO app_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.import_rows TO app_connector;
REVOKE TRUNCATE ON TABLE public.imports FROM app_connector, CURRENT_USER;
REVOKE TRUNCATE ON TABLE public.import_rows FROM app_connector, CURRENT_USER;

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
    AND c.relname IN ('imports', 'import_rows')
    AND NOT (c.relrowsecurity AND c.relforcerowsecurity);

  IF bad_table IS NOT NULL THEN
    RAISE EXCEPTION 'These import tables do not have forced RLS: %', bad_table;
  END IF;

  SELECT string_agg(c.relname, ', ')
  INTO bad_table
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN ('imports', 'import_rows')
    AND (
      has_table_privilege('app_connector', c.oid, 'TRUNCATE')
      OR has_table_privilege(current_user, c.oid, 'TRUNCATE')
    );

  IF bad_table IS NOT NULL THEN
    RAISE EXCEPTION 'TRUNCATE is still allowed on: %', bad_table;
  END IF;
END $$;
