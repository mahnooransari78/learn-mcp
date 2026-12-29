-- Migration 0018: billing plans, Checkout session records and Stripe event dedupe.
--
-- Three tables carry the billing state for a company:
--   * company_plans: the plan the company is on, and the created time of the newest
--     Stripe event applied. Older events are ignored by comparing against it.
--   * checkout_sessions: every server-created Stripe Checkout session, recorded against
--     the company and plan it was created for. The webhook finds the company from this
--     record (never from event metadata or anything the client sent).
--   * stripe_events: the Stripe event IDs already processed, so a redelivery is a no-op.
--
-- All three are tenant tables: org_id plus forced row-level security and the same
-- tenant_isolation policy as every other business table.
--
-- The webhook arrives with no signed-in user, so row-level security hides
-- checkout_sessions from the connector. One narrow SECURITY DEFINER function returns
-- only the org_id for an exact session ID; the webhook then sets the tenant with the
-- step 6 helper (forTenant) before it reads the plan or changes anything.
CREATE TABLE IF NOT EXISTS public.company_plans (
  org_id TEXT PRIMARY KEY CHECK (char_length(org_id) BETWEEN 1 AND 128),
  plan_id TEXT NOT NULL DEFAULT 'starter'
    CHECK (plan_id IN ('starter', 'growth', 'scale')),
  -- The Stripe event.created time (converted to timestamptz) of the newest plan change
  -- applied. NULL means no Stripe plan change has been applied yet.
  plan_applied_at TIMESTAMPTZ,
  last_event_id TEXT,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.checkout_sessions (
  session_id TEXT PRIMARY KEY CHECK (char_length(session_id) BETWEEN 1 AND 255),
  org_id TEXT NOT NULL CHECK (char_length(org_id) BETWEEN 1 AND 128),
  plan_id TEXT NOT NULL CHECK (plan_id IN ('starter', 'growth', 'scale')),
  created_by TEXT NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 128),
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS checkout_sessions_org_created_idx
  ON public.checkout_sessions (org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.stripe_events (
  event_id TEXT PRIMARY KEY CHECK (char_length(event_id) BETWEEN 1 AND 128),
  org_id TEXT NOT NULL CHECK (char_length(org_id) BETWEEN 1 AND 128),
  event_type TEXT NOT NULL CHECK (char_length(event_type) BETWEEN 1 AND 128),
  event_created BIGINT NOT NULL CHECK (event_created > 0),
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS stripe_events_org_processed_idx
  ON public.stripe_events (org_id, processed_at DESC);

-- Same policy as every other business table: the company comes from the transaction
-- setting, never from a tool argument or a webhook payload.
ALTER TABLE public.company_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_plans FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.company_plans;
CREATE POLICY tenant_isolation ON public.company_plans
  FOR ALL
  TO app_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE public.checkout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkout_sessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.checkout_sessions;
CREATE POLICY tenant_isolation ON public.checkout_sessions
  FOR ALL
  TO app_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE public.stripe_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.stripe_events;
CREATE POLICY tenant_isolation ON public.stripe_events
  FOR ALL
  TO app_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- The connector reads and writes plans and Checkout records, but never deletes them.
GRANT SELECT, INSERT, UPDATE ON TABLE public.company_plans TO app_connector;
REVOKE DELETE, TRUNCATE ON TABLE public.company_plans FROM app_connector;
REVOKE TRUNCATE ON TABLE public.company_plans FROM CURRENT_USER;

GRANT SELECT, INSERT, UPDATE ON TABLE public.checkout_sessions TO app_connector;
REVOKE DELETE, TRUNCATE ON TABLE public.checkout_sessions FROM app_connector;
REVOKE TRUNCATE ON TABLE public.checkout_sessions FROM CURRENT_USER;

-- Processed events are an append-only ledger: SELECT and INSERT only.
GRANT SELECT, INSERT ON TABLE public.stripe_events TO app_connector;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.stripe_events FROM app_connector;
REVOKE TRUNCATE ON TABLE public.stripe_events FROM CURRENT_USER;

-- The one narrow lookup the webhook can call without a tenant set. It returns only the
-- company ID for an exact session ID, takes the caller's input as a bound argument, fixes
-- search_path so a hostile schema cannot hijack it, and is executable only by the
-- connector role. It deliberately returns no billing row, plan, email or metadata.
CREATE OR REPLACE FUNCTION public.billing_org_for_checkout_session(p_session_id TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT org_id
  FROM public.checkout_sessions
  WHERE session_id = p_session_id
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.billing_org_for_checkout_session(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.billing_org_for_checkout_session(TEXT) TO app_connector;

-- Prove the migration did what it says on every branch. A fresh database should fail here
-- rather than serve a billing table that can leak another company's rows or a lookup
-- function that returns more than the company ID.
DO $$
DECLARE
  bad_table TEXT;
  bad_function TEXT;
  lookup_ok BOOLEAN;
BEGIN
  SELECT string_agg(c.relname, ', ')
  INTO bad_table
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN ('company_plans', 'checkout_sessions', 'stripe_events')
    AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);

  IF bad_table IS NOT NULL THEN
    RAISE EXCEPTION 'These billing tables are not forced under row-level security: %', bad_table;
  END IF;

  SELECT string_agg(format('%I.%I', n.nspname, p.proname), ', ')
  INTO bad_function
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'staging')
    AND p.prosecdef
    AND has_function_privilege('app_connector', p.oid, 'EXECUTE')
    AND NOT (
      n.nspname = 'public'
      AND p.proname = 'billing_org_for_checkout_session'
      AND pg_catalog.pg_get_function_identity_arguments(p.oid) = 'p_session_id text'
      AND pg_catalog.format_type(p.prorettype, NULL) = 'text'
    );

  IF bad_function IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected SECURITY DEFINER functions are reachable: %', bad_function;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'billing_org_for_checkout_session'
      AND pg_catalog.pg_get_function_identity_arguments(p.oid) = 'p_session_id text'
      AND pg_catalog.format_type(p.prorettype, NULL) = 'text'
      AND p.prosecdef
      AND p.proconfig IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM unnest(p.proconfig) AS setting
        WHERE setting LIKE 'search_path=%'
      )
      AND has_function_privilege('app_connector', p.oid, 'EXECUTE')
  ) INTO lookup_ok;

  IF NOT lookup_ok THEN
    RAISE EXCEPTION 'public.billing_org_for_checkout_session is missing or not locked down';
  END IF;

  IF has_table_privilege('app_connector', 'public.stripe_events', 'UPDATE')
     OR has_table_privilege('app_connector', 'public.stripe_events', 'DELETE')
     OR has_table_privilege('app_connector', 'public.stripe_events', 'TRUNCATE') THEN
    RAISE EXCEPTION 'public.stripe_events must be append-only for app_connector';
  END IF;
END $$;
