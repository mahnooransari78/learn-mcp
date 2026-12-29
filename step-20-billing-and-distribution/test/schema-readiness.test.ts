import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

// Regression guard for the failure where bulk_import_orders validated a CSV and then could
// not record the import because the database it used had never run migration 0012.
//
// Two checks that fail loudly instead of waiting for a user to find the friendly error:
//   1. the migration URL (owner) and the Worker's connector URL are the same Neon branch;
//   2. every migration in db/migrations is applied and the import tables are ready for
//      app_connector, with forced row-level security.
//
// The deployed Worker reaches Neon through Hyperdrive, whose origin cannot be read from
// here. `npm run check:deploy-target` compares that origin with DATABASE_URL instead.

const ownerUrl = process.env.DATABASE_URL;
const connectorUrl = process.env.APP_DATABASE_URL;
if (!ownerUrl || !connectorUrl) {
  throw new Error('DATABASE_URL and APP_DATABASE_URL must both be set (see .dev.vars).');
}

const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url).href);

function hostOf(connectionString: string): string {
  return new URL(connectionString).hostname.toLowerCase();
}

test('the connector and the migration URL use the same Neon branch', () => {
  assert.equal(
    hostOf(connectorUrl),
    hostOf(ownerUrl),
    'APP_DATABASE_URL and DATABASE_URL must point at the same branch; a split makes the Worker write somewhere the migrations never ran',
  );
});

test('every migration is applied and the import tables are ready', async () => {
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    const applied = new Set(
      (await owner.query('SELECT name FROM public._migrations')).rows.map(
        (row: { name: string }) => row.name,
      ),
    );
    const files = (await readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort();
    const missing = files.filter((name) => !applied.has(name));
    assert.deepEqual(missing, [], `Unapplied migrations: ${missing.join(', ')}. Run npm run migrate.`);

    const tables = (
      await owner.query(
        `SELECT to_regclass('public.imports') AS imports,
                to_regclass('public.import_rows') AS import_rows`,
      )
    ).rows[0] as { imports: string | null; import_rows: string | null };
    assert.equal(tables.imports, 'imports', 'public.imports is missing; run npm run migrate');
    assert.equal(
      tables.import_rows,
      'import_rows',
      'public.import_rows is missing; run npm run migrate',
    );

    const grants = (
      await owner.query(
        `SELECT has_table_privilege('app_connector', 'public.imports', 'INSERT') AS imports_insert,
                has_table_privilege('app_connector', 'public.import_rows', 'INSERT') AS rows_insert`,
      )
    ).rows[0] as { imports_insert: boolean; rows_insert: boolean };
    assert.ok(grants.imports_insert, 'app_connector cannot INSERT into public.imports');
    assert.ok(grants.rows_insert, 'app_connector cannot INSERT into public.import_rows');

    const rls = (
      await owner.query(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname IN ('imports', 'import_rows')
         ORDER BY c.relname`,
      )
    ).rows as Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>;
    assert.deepEqual(
      rls.map((row) => ({ table: row.relname, forced: row.relrowsecurity && row.relforcerowsecurity })),
      [
        { table: 'import_rows', forced: true },
        { table: 'imports', forced: true },
      ],
      'both import tables must have forced row-level security',
    );

    const policies = (
      await owner.query(
        `SELECT tablename FROM pg_policies
         WHERE schemaname = 'public' AND tablename IN ('imports', 'import_rows')
           AND policyname = 'tenant_isolation'
         ORDER BY tablename`,
      )
    ).rows.map((row: { tablename: string }) => row.tablename);
    assert.deepEqual(policies, ['import_rows', 'imports'], 'both import tables need the tenant policy');
  } finally {
    await owner.end();
  }
});

test('the connector can read the import tables', async () => {
  const connector = new Client({ connectionString: connectorUrl });
  await connector.connect();
  try {
    // LIMIT 0 still checks the relation and the privilege without reading any row.
    await connector.query('SELECT 1 FROM public.imports LIMIT 0');
    await connector.query('SELECT 1 FROM public.import_rows LIMIT 0');
  } finally {
    await connector.end();
  }
});

// Migration 0013 adds the reports table the sales report Workflow writes to. The Workflow
// reaches it through the same connector role as every tool, so it needs the grants and the
// same forced tenant policy; a missing migration would otherwise surface only as a failed
// run, minutes after the tool said the report had started.
test('the reports table is ready for the sales report Workflow', async () => {
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    const table = (
      await owner.query(`SELECT to_regclass('public.reports') AS reports`)
    ).rows[0] as { reports: string | null };
    assert.equal(table.reports, 'reports', 'public.reports is missing; run npm run migrate');

    const ready = (
      await owner.query(
        `SELECT
           has_table_privilege('app_connector', 'public.reports', 'INSERT') AS can_insert,
           has_table_privilege('app_connector', 'public.reports', 'UPDATE') AS can_update,
           c.relrowsecurity AND c.relforcerowsecurity AS forced_rls
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = 'reports'`,
      )
    ).rows[0] as { can_insert: boolean; can_update: boolean; forced_rls: boolean } | undefined;
    assert.ok(ready, 'public.reports is missing; run npm run migrate');
    assert.ok(ready.can_insert, 'app_connector cannot INSERT into public.reports');
    assert.ok(ready.can_update, 'app_connector cannot UPDATE public.reports');
    assert.ok(ready.forced_rls, 'public.reports must have forced row-level security');

    const policy = (
      await owner.query(
        `SELECT policyname FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'reports'
           AND policyname = 'tenant_isolation'`,
      )
    ).rows[0] as { policyname: string } | undefined;
    assert.ok(policy, 'public.reports needs the tenant_isolation policy');
  } finally {
    await owner.end();
  }
});

// Migration 0018 adds the billing tables and the one narrow webhook lookup. The webhook
// arrives with no signed-in user, so a missing function or grant would surface only as
// failed Stripe deliveries; prove the schema is ready here instead.
test('the billing tables and narrow session lookup are ready for app_connector', async () => {
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    const tables = (
      await owner.query(
        `SELECT c.relname,
                c.relrowsecurity AND c.relforcerowsecurity AS forced_rls,
                has_table_privilege('app_connector', c.oid, 'SELECT') AS can_select,
                has_table_privilege('app_connector', c.oid, 'INSERT') AS can_insert,
                has_table_privilege('app_connector', c.oid, 'UPDATE') AS can_update
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public'
           AND c.relname IN ('company_plans', 'checkout_sessions', 'stripe_events')
         ORDER BY c.relname`,
      )
    ).rows as Array<{
      relname: string;
      forced_rls: boolean;
      can_select: boolean;
      can_insert: boolean;
      can_update: boolean;
    }>;
    assert.deepEqual(
      tables.map((row) => row.relname),
      ['checkout_sessions', 'company_plans', 'stripe_events'],
      'billing tables are missing; run npm run migrate',
    );
    for (const table of tables) {
      assert.equal(table.forced_rls, true, `${table.relname} must have forced row-level security`);
      assert.equal(table.can_select, true, `app_connector cannot SELECT ${table.relname}`);
      assert.equal(table.can_insert, true, `app_connector cannot INSERT ${table.relname}`);
      if (table.relname === 'stripe_events') {
        assert.equal(table.can_update, false, 'stripe_events must be append-only');
      } else {
        assert.equal(table.can_update, true, `app_connector cannot UPDATE ${table.relname}`);
      }
    }

    const lookup = (
      await owner.query(
        `SELECT
           to_regprocedure('public.billing_org_for_checkout_session(text)') IS NOT NULL AS exists,
           has_function_privilege(
             'app_connector',
             'public.billing_org_for_checkout_session(text)',
             'EXECUTE'
           ) AS can_execute,
           to_regprocedure('public.billing_org_for_subscription(text)') IS NOT NULL AS sub_exists,
           has_function_privilege(
             'app_connector',
             'public.billing_org_for_subscription(text)',
             'EXECUTE'
           ) AS sub_can_execute`,
      )
    ).rows[0] as
      | {
          exists: boolean;
          can_execute: boolean;
          sub_exists: boolean;
          sub_can_execute: boolean;
        }
      | undefined;
    assert.ok(lookup?.exists, 'the narrow billing lookup function is missing; run npm run migrate');
    assert.ok(lookup?.can_execute, 'app_connector cannot execute the narrow billing lookup');
    assert.ok(
      lookup?.sub_exists,
      'the narrow subscription lookup function is missing; run npm run migrate',
    );
    assert.ok(
      lookup?.sub_can_execute,
      'app_connector cannot execute the narrow subscription lookup',
    );
  } finally {
    await owner.end();
  }
});
