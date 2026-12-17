-- Migration 0006: Row-level security for every business table.
--
-- Book lessons 19.8 (a query that forgets its company filter is still safe) and 19.9
-- (the company is set for one transaction only). The app reaches Postgres as app_connector,
-- which has no BYPASSRLS. The owner role runs migrations only.

-- The policies name the connector role, so fail with a clear message instead of a
-- confusing "role does not exist" halfway through the migration.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_connector') THEN
    RAISE EXCEPTION 'Role app_connector is missing. Run "npm run db:connector" first.';
  END IF;
END $$;

-- One policy per business table:
--   USING      hides other companies' rows from SELECT, UPDATE and DELETE.
--   WITH CHECK refuses an INSERT or UPDATE that would write another company's row.
-- current_setting('app.tenant_id', true) is NULL when no company is set, and NULL never
-- matches, so the table fails closed instead of showing everything.
DO $$
DECLARE
  target_table TEXT;
BEGIN
  FOREACH target_table IN ARRAY ARRAY[
    'public.categories',
    'public.customers',
    'public.products',
    'public.orders',
    'public.order_items',
    'staging.flat_sales',
    'staging.flat_sales_1nf',
    'staging.orders_2nf',
    'staging.order_lines_2nf'
  ]::text[]
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target_table);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', target_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %s
         FOR ALL
         TO app_connector
         USING (org_id = current_setting(''app.tenant_id'', true))
         WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
      target_table
    );
  END LOOP;
END $$;

-- Row-level security does not apply to TRUNCATE, so remove that right from both roles.
-- CURRENT_USER is the owner role that runs this migration (neondb_owner by default).
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM app_connector, CURRENT_USER;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA staging FROM app_connector, CURRENT_USER;

-- A SECURITY DEFINER function runs with the owner's rights and can bypass the caller's
-- policies. The connector has no business calling functions in these schemas, so take
-- EXECUTE away from it and from PUBLIC (which would otherwise hand it to every role).
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, app_connector;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA staging FROM PUBLIC, app_connector;

-- Views need security_invoker = true to run with the caller's rights. A materialized view
-- is a copied snapshot with no policies of its own. The connector must not read either.
DO $$
DECLARE
  target_object TEXT;
BEGIN
  FOR target_object IN
    SELECT format('%I.%I', n.nspname, c.relname)
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'staging') AND c.relkind IN ('v', 'm')
  LOOP
    EXECUTE format('REVOKE ALL ON %s FROM app_connector', target_object);
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', target_object);
  END LOOP;
END $$;

-- Prove the migration did what it says. A fresh branch must fail here, not in production.
DO $$
DECLARE
  bad_table TEXT;
  bad_truncate TEXT;
  bad_function TEXT;
  bad_view TEXT;
BEGIN
  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ')
  INTO bad_table
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('public', 'staging')
    AND c.relkind IN ('r', 'p')
    AND c.relname <> '_migrations'
    AND NOT (c.relrowsecurity AND c.relforcerowsecurity);

  IF bad_table IS NOT NULL THEN
    RAISE EXCEPTION 'These tables are not forced RLS: %', bad_table;
  END IF;

  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ')
  INTO bad_truncate
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('public', 'staging')
    AND c.relkind IN ('r', 'p')
    AND (
      has_table_privilege('app_connector', c.oid, 'TRUNCATE')
      OR has_table_privilege(current_user, c.oid, 'TRUNCATE')
    );

  IF bad_truncate IS NOT NULL THEN
    RAISE EXCEPTION 'TRUNCATE is still allowed on: %', bad_truncate;
  END IF;

  SELECT string_agg(format('%I.%I', n.nspname, p.proname), ', ')
  INTO bad_function
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'staging')
    AND p.prosecdef
    AND has_function_privilege('app_connector', p.oid, 'EXECUTE');

  IF bad_function IS NOT NULL THEN
    RAISE EXCEPTION 'SECURITY DEFINER functions are reachable: %', bad_function;
  END IF;

  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ')
  INTO bad_view
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('public', 'staging')
    AND c.relkind IN ('v', 'm')
    AND has_table_privilege('app_connector', c.oid, 'SELECT');

  IF bad_view IS NOT NULL THEN
    RAISE EXCEPTION 'The connector can still read views or materialized views: %', bad_view;
  END IF;
END $$;
