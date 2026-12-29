-- Migration 0019: subscription cancellation state and a narrow subscription lookup.
--
-- A Stripe customer.subscription.deleted webhook arrives with no signed-in user and only a
-- Stripe subscription ID. The narrow SECURITY DEFINER lookup returns only the org_id stored
-- for that exact subscription ID; the webhook then opens that company's tenant transaction.
-- A cancelled subscription records subscription_status = 'cancelled' and returns the company
-- to the default Starter plan, so a queued report or import stops at its next run-time check
-- instead of finishing on a plan the company no longer has.
--
-- Both tables stay forced under row-level security and the existing tenant policy; only the
-- two narrow lookups (0018's session lookup and this subscription lookup) are executable by
-- app_connector.

ALTER TABLE public.company_plans
  ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'active'
    CHECK (subscription_status IN ('active', 'cancelled')),
  ADD COLUMN IF NOT EXISTS subscription_cancelled_at TIMESTAMPTZ;

-- Returns only the company ID for an exact Stripe subscription ID stored on the company's
-- plan row. Bound argument, fixed search_path, executable only by the connector role; it
-- deliberately returns no billing row, plan, email or customer data.
CREATE OR REPLACE FUNCTION public.billing_org_for_subscription(p_subscription_id TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT org_id
  FROM public.company_plans
  WHERE stripe_subscription_id = p_subscription_id
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.billing_org_for_subscription(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.billing_org_for_subscription(TEXT) TO app_connector;

-- Prove the migration did what it says on every branch: only the two billing lookups are
-- SECURITY DEFINER functions the connector can execute, and the new one is locked down.
DO $$
DECLARE
  bad_function TEXT;
  lookup_ok BOOLEAN;
BEGIN
  SELECT string_agg(format('%I.%I', n.nspname, p.proname), ', ')
  INTO bad_function
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'staging')
    AND p.prosecdef
    AND has_function_privilege('app_connector', p.oid, 'EXECUTE')
    AND NOT (
      n.nspname = 'public'
      AND (
        (
          p.proname = 'billing_org_for_checkout_session'
          AND pg_catalog.pg_get_function_identity_arguments(p.oid) = 'p_session_id text'
          AND pg_catalog.format_type(p.prorettype, NULL) = 'text'
        )
        OR (
          p.proname = 'billing_org_for_subscription'
          AND pg_catalog.pg_get_function_identity_arguments(p.oid) = 'p_subscription_id text'
          AND pg_catalog.format_type(p.prorettype, NULL) = 'text'
        )
      )
    );

  IF bad_function IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected SECURITY DEFINER functions are reachable: %', bad_function;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'billing_org_for_subscription'
      AND pg_catalog.pg_get_function_identity_arguments(p.oid) = 'p_subscription_id text'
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
    RAISE EXCEPTION 'public.billing_org_for_subscription is missing or not locked down';
  END IF;
END $$;
