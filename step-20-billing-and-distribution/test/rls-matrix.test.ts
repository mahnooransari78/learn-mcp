import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';
import { OrderValidationError, SalesStore } from '../src/sales/store.js';
import type { BusinessQuestion } from '../src/sales/store.js';

// The data matrix from book lesson 19.12. It acts as the app_connector role (the role the
// Worker really uses) and tries to reach the other company's rows through every table and
// every store-backed tool.
//
// It must use the connector, never the owner: the owner has BYPASSRLS, so running these
// checks as the owner would prove nothing.
const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    'APP_DATABASE_URL must point at app_connector on the development branch. ' +
      'The owner role has BYPASSRLS and cannot prove tenant isolation.',
  );
}

const ORG_1 = '00000000000000000000000000000001';
const ORG_2 = '00000000000000000000000000000002';

// Every business table. _migrations is deliberately absent: it belongs to the owner only.
// public.reports (step 13) and public.event_log (step 15) are included: both have forced RLS
// and a tenant policy just like every other business table. Neither is seeded for the demo
// orgs, so both are excluded from SEEDED_TABLES below. public.audit_log (step 16) is included
// for the same reason: one company's calls are its own record, the connector can only append,
// and the table is never seeded. The three billing tables from step 20 (company_plans,
// checkout_sessions, stripe_events) are included with forced RLS too; they hold only rows
// created by real tool calls and webhooks, so they are excluded from the seeded matrices.
const BUSINESS_TABLES = [
  'public.audit_log',
  'public.categories',
  'public.checkout_sessions',
  'public.company_plans',
  'public.company_playbook',
  'public.company_settings',
  'public.customers',
  'public.event_log',
  'public.imports',
  'public.import_rows',
  'public.products',
  'public.orders',
  'public.order_items',
  'public.policy_documents',
  'public.policy_passages',
  'public.reports',
  'public.stripe_events',
  'staging.flat_sales',
  'staging.flat_sales_1nf',
  'staging.orders_2nf',
  'staging.order_lines_2nf',
] as const;

// Neon's SQL editor sample table is not part of this bootcamp: no migration creates it,
// and app_connector has no privileges on it. Ignore it by name so the check stays strict
// for every real table; the privilege check below proves the exclusion is safe.
const NON_BUSINESS_TABLES = new Set(['public.playing_with_neon']);

// The policy tables hold each real customer's own documents, and the playbook table holds
// each real company's own text. They are seeded under the real company IDs (for example
// org_brightline_001 and org_cedarridge_001), not the two demo IDs this matrix uses. The
// import tables (step 12) only get rows when a learner runs a bulk import, so they are not
// seeded either. All of them take part in the structural checks (forced RLS, a policy for
// the connector, nothing visible with no company set) but not in the row-copying matrices,
// which need a row from each demo company. test/search-isolation.test.ts proves the policy
// tables' row-level isolation by searching as each real company; tests/tenancy/invariants.test.ts
// does the same for the playbook, and test/import-*.test.ts for the import tables.
const SEEDED_TABLES = BUSINESS_TABLES.filter(
  (table) =>
    !table.startsWith('public.policy_') &&
    table !== 'public.company_playbook' &&
    table !== 'public.imports' &&
    table !== 'public.import_rows' &&
    // Reports are created per run and event_log rows appear only when an event is emitted,
    // so neither is seeded for the demo orgs. Both take part in the structural checks
    // (forced RLS, a policy for the connector) but not the row matrices.
    table !== 'public.reports' &&
    table !== 'public.event_log' &&
    // Audit rows are written by real tool calls, never seeded, and they are append-only for
    // the connector: the structural checks apply, the copy matrices do not.
    table !== 'public.audit_log' &&
    // Billing rows come from real Checkout sessions and Stripe webhooks, never the demo
    // seed. They still take part in every structural check (forced RLS, tenant policy,
    // no TRUNCATE).
    table !== 'public.company_plans' &&
    table !== 'public.checkout_sessions' &&
    table !== 'public.stripe_events',
);

const QUESTIONS: BusinessQuestion[] = [
  'category_breakdown',
  'customer_purchase_history',
  'avg_order_value',
  'customer_count',
];

const COMPARISONS = [
  'customer_city_consistency',
  'product_category_consistency',
  'price_consistency',
] as const;

// Direct database checks open a short-lived connection per operation, like the Worker's
// forTenant does. Keeping one connection open across the whole file left it idle for a
// minute or more during the parallel store tests, and Neon closes idle pooler sessions;
// the next use then failed with "Connection terminated unexpectedly". The explicit
// connection reuse test (Data matrix 3) still uses one local session for its checks.
function directClient(): Client {
  return new Client({
    connectionString: databaseUrl,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
}

async function withDirectClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  return withTransientRetry(async () => {
    const client = directClient();
    await client.connect();
    try {
      return await fn(client);
    } finally {
      await client.end().catch(() => undefined);
    }
  });
}

async function withDirectTenant<T>(
  orgId: string,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  return withDirectClient((client) => withTenant(client, orgId, () => fn(client)));
}

const store1 = new SalesStore(databaseUrl, ORG_1);
const store2 = new SalesStore(databaseUrl, ORG_2);

// Neon is remote, and the development network occasionally resets a TLS connection mid-run
// (ECONNRESET / "Connection terminated unexpectedly"). These tests are read-only or roll
// back their writes, and Data matrix 5 cleans up its one committed test order, so retrying
// the whole test on a transport failure is safe. SQL errors and failed assertions are never
// retried; only connection-level errors are.
const TRANSIENT_ERROR_CODES = new Set([
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'ETIMEDOUT',
  'EAI_AGAIN',
]);

function isTransientConnectionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; message?: unknown; errors?: unknown };
  if (typeof candidate.code === 'string' && TRANSIENT_ERROR_CODES.has(candidate.code)) {
    return true;
  }
  if (Array.isArray(candidate.errors) && candidate.errors.some(isTransientConnectionError)) {
    return true;
  }
  const message = typeof candidate.message === 'string' ? candidate.message : '';
  return /Connection terminated|connection error|read ECONNRESET|socket hang up|timeout expired/i.test(
    message,
  );
}

async function withTransientRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (!isTransientConnectionError(error) || attempt === attempts) {
        throw error;
      }
      console.warn(`[rls-matrix] transient connection error on attempt ${attempt}/${attempts}; retrying`);
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw lastError;
}

function test(name: string, fn: () => Promise<unknown>): void {
  nodeTest(name, async () => {
    await withTransientRetry(fn);
  });
}

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string }).code;
}

// Runs one statement and returns the Postgres error code, or undefined when it succeeded.
// That keeps an expected refusal separate from a failed assertion.
async function attempt(fn: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await fn();
    return undefined;
  } catch (error) {
    return errorCode(error) ?? 'unknown-error';
  }
}

async function withTenant<T>(client: Client, orgId: string, fn: () => Promise<T>): Promise<T> {
  await client.query('BEGIN');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  try {
    const result = await fn();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

function assertNoForbidden(value: unknown, forbidden: string[], label: string): void {
  const text = JSON.stringify(value);
  for (const needle of forbidden) {
    if (!needle || needle.length < 4) continue;
    assert.ok(
      !text.includes(needle),
      `${label} leaked the other company's value ${JSON.stringify(needle)}`,
    );
  }
}

// One query that counts, and checks the company of, every business table for the company
// set on this session. Batching the tables keeps the suite fast: Neon charges a network
// round trip for every statement, and the suite should stay a minute or two, not ten.
function tableAggregateSql(tables: readonly string[] = BUSINESS_TABLES): string {
  return tables.map(
    (table) =>
      `SELECT '${table}' AS table_name, count(*)::int AS n,
              min(org_id)::text AS low, max(org_id)::text AS high
       FROM ${table}`,
  ).join(' UNION ALL ');
}

// ---------------------------------------------------------------------------
// Group 1: the roles themselves and every table's policy.
// ---------------------------------------------------------------------------
test('Data matrix 1: the connector cannot skip RLS and every table is forced', () =>
  withDirectClient(async (client) => {
  const who = await client.query<{
    current_user: string;
    rolsuper: boolean;
    rolbypassrls: boolean;
    rolinherit: boolean;
  }>(
    `SELECT current_user, rolsuper, rolbypassrls, rolinherit
     FROM pg_roles WHERE rolname = current_user`,
  );
  assert.equal(who.rows[0]?.current_user, 'app_connector');
  assert.equal(who.rows[0]?.rolsuper, false, 'the connector must not be a superuser');
  assert.equal(who.rows[0]?.rolbypassrls, false, 'the connector must not BYPASSRLS');
  assert.equal(who.rows[0]?.rolinherit, false, 'the connector must not inherit another role');

  const tables = await client.query<{
    schema: string;
    name: string;
    rls: boolean;
    forced: boolean;
  }>(
    `SELECT n.nspname AS schema, c.relname AS name,
            c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'staging')
       AND c.relkind IN ('r', 'p')
       AND c.relname <> '_migrations'
     ORDER BY 1, 2`,
  );
  const businessTables = tables.rows.filter(
    (row) => !NON_BUSINESS_TABLES.has(`${row.schema}.${row.name}`),
  );
  assert.deepEqual(
    businessTables.map((row) => `${row.schema}.${row.name}`).sort(),
    [...BUSINESS_TABLES].sort(),
    'the matrix must list every business table',
  );
  for (const table of businessTables) {
    assert.equal(table.rls, true, `${table.schema}.${table.name} does not enable RLS`);
    assert.equal(table.forced, true, `${table.schema}.${table.name} does not force RLS`);
  }

  const policies = await client.query<{
    schemaname: string;
    tablename: string;
    qual: string | null;
    with_check: string | null;
  }>(
    `SELECT schemaname, tablename, qual, with_check
     FROM pg_policies
     WHERE schemaname IN ('public', 'staging')
       AND roles::text[] @> ARRAY['app_connector']`,
  );
  for (const table of businessTables) {
    const forTable = policies.rows.filter(
      (policy) => policy.schemaname === table.schema && policy.tablename === table.name,
    );
    assert.ok(forTable.length > 0, `${table.schema}.${table.name} has no policy for app_connector`);
    for (const policy of forTable) {
      assert.ok(policy.qual?.includes('app.tenant_id'), `${table.name} policy has no tenant USING`);
      assert.ok(
        policy.with_check?.includes('app.tenant_id'),
        `${table.name} policy has no tenant WITH CHECK`,
      );
    }
  }

  const privileges = await client.query<{
    schema: string;
    name: string;
    connector_truncate: boolean;
    owner_truncate: boolean;
    connector_select: boolean;
  }>(
    `SELECT n.nspname AS schema, c.relname AS name,
            has_table_privilege('app_connector', c.oid, 'TRUNCATE') AS connector_truncate,
            has_table_privilege(pg_get_userbyid(c.relowner), c.oid, 'TRUNCATE') AS owner_truncate,
            has_table_privilege('app_connector', c.oid, 'SELECT') AS connector_select
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'staging') AND c.relkind IN ('r', 'p')`,
  );
  for (const table of privileges.rows) {
    if (NON_BUSINESS_TABLES.has(`${table.schema}.${table.name}`)) {
      // Not ours to harden: the only thing that matters is that the connector cannot reach it.
      assert.equal(
        table.connector_select,
        false,
        `${table.schema}.${table.name} is excluded from the matrix but the connector can read it`,
      );
      continue;
    }
    assert.equal(table.connector_truncate, false, `app_connector may TRUNCATE ${table.name}`);
    assert.equal(table.owner_truncate, false, `the owner role may TRUNCATE ${table.name}`);
  }

  // The two deliberate exceptions to "no SECURITY DEFINER function for the connector":
  // migration 0018's Checkout session lookup and migration 0019's subscription lookup.
  // Prove they are the ONLY ones, that their signatures are the expected ones (each takes
  // one bound Stripe ID and returns only TEXT org_id) and that their search paths are fixed.
  const functions = await client.query<{
    schema: string;
    name: string;
    args: string;
    rettype: string;
    search_path_fixed: boolean;
  }>(
    `SELECT n.nspname AS schema,
            p.proname AS name,
            pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,
            pg_catalog.format_type(p.prorettype, NULL) AS rettype,
            coalesce(
              EXISTS (
                SELECT 1 FROM unnest(p.proconfig) AS setting
                WHERE setting LIKE 'search_path=%'
              ),
              false
            ) AS search_path_fixed
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('public', 'staging')
       AND p.prosecdef
       AND has_function_privilege('app_connector', p.oid, 'EXECUTE')
     ORDER BY 1, 2`,
  );
  assert.deepEqual(
    functions.rows,
    [
      {
        schema: 'public',
        name: 'billing_org_for_checkout_session',
        args: 'p_session_id text',
        rettype: 'text',
        search_path_fixed: true,
      },
      {
        schema: 'public',
        name: 'billing_org_for_subscription',
        args: 'p_subscription_id text',
        rettype: 'text',
        search_path_fixed: true,
      },
    ],
    'the connector may execute only the two narrow billing lookup SECURITY DEFINER functions',
  );

  // The narrow lookups work with no tenant set, and an unknown session or subscription
  // returns nothing rather than rows or an error.
  const lookup = await client.query<{ org_id: string | null }>(
    `SELECT public.billing_org_for_checkout_session($1) AS org_id`,
    [`cs_test_missing_${crypto.randomUUID()}`],
  );
  assert.equal(lookup.rows[0]?.org_id, null, 'the narrow lookup must return only an org id');

  const subscriptionLookup = await client.query<{ org_id: string | null }>(
    `SELECT public.billing_org_for_subscription($1) AS org_id`,
    [`sub_test_missing_${crypto.randomUUID()}`],
  );
  assert.equal(
    subscriptionLookup.rows[0]?.org_id,
    null,
    'the narrow subscription lookup must return only an org id',
  );

  const views = await client.query<{ bad: number }>(
    `SELECT count(*)::int AS bad
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'staging')
       AND c.relkind IN ('v', 'm')
       AND has_table_privilege('app_connector', c.oid, 'SELECT')
       AND (
         c.relkind = 'm'
         OR NOT coalesce(array_position(c.reloptions, 'security_invoker=true') > 0, false)
       )`,
  );
  assert.equal(views.rows[0]?.bad, 0, 'the connector can read a view or materialized view that bypasses RLS');

  const migrations = await client.query<{ can_read: boolean }>(
    `SELECT has_table_privilege('app_connector', 'public._migrations', 'SELECT') AS can_read`,
  );
  assert.equal(migrations.rows[0]?.can_read, false, 'the connector can read migration bookkeeping');
  }));

// ---------------------------------------------------------------------------
// Group 2: no company set means no rows, on a fresh connection.
// ---------------------------------------------------------------------------
test('Data matrix 2: with no company set, every table is empty', async () => {
  const fresh = new Client({ connectionString: databaseUrl });
  await fresh.connect();
  try {
    const setting = await fresh.query<{ tenant: string | null }>(
      "SELECT current_setting('app.tenant_id', true) AS tenant",
    );
    assert.ok(
      setting.rows[0]?.tenant === null || setting.rows[0]?.tenant === '',
      'a fresh connection already has a company set',
    );

    const { rows } = await fresh.query<{ table_name: string; n: number }>(
      tableAggregateSql(),
    );
    assert.equal(rows.length, BUSINESS_TABLES.length);
    for (const row of rows) {
      assert.equal(row.n, 0, `${row.table_name} showed rows with no company set`);
    }
  } finally {
    await fresh.end().catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// Group 3: each company sees only its own rows; one connection can serve both.
// ---------------------------------------------------------------------------
test('Data matrix 3: each company sees only its own rows on a reused connection', async () => {
  const conn = new Client({ connectionString: databaseUrl });
  await conn.connect();
  try {
    for (const orgId of [ORG_1, ORG_2]) {
      const { rows } = await withTenant(conn, orgId, () =>
        conn.query<{ table_name: string; n: number; low: string; high: string }>(
          tableAggregateSql(SEEDED_TABLES),
        ),
      );
      assert.equal(rows.length, SEEDED_TABLES.length);
      for (const row of rows) {
        assert.ok(row.n > 0, `${row.table_name} has no rows for ${orgId}`);
        assert.equal(row.low, orgId, `${row.table_name} mixed companies for ${orgId}`);
        assert.equal(row.high, orgId, `${row.table_name} mixed companies for ${orgId}`);
      }
    }

    // The pooled-connection case: the setting is local to its transaction, so the next
    // transaction on the same session starts with no company and sees nothing. Five
    // alternations are enough to prove it cannot stick; the loop is not the point.
    for (let i = 0; i < 5; i += 1) {
      for (const orgId of [ORG_1, ORG_2]) {
        const visible = await withTenant(conn, orgId, async () => {
          const { rows } = await conn.query<{ n: number }>(
            'SELECT count(*)::int AS n FROM public.orders',
          );
          return rows[0]?.n ?? 0;
        });
        assert.ok(visible > 0, `reuse ${i}: ${orgId} saw no rows inside its transaction`);

        const afterCommit = await conn.query<{ tenant: string | null; n: number }>(
          `SELECT current_setting('app.tenant_id', true) AS tenant,
                  (SELECT count(*)::int FROM public.orders) AS n`,
        );
        assert.ok(
          afterCommit.rows[0]?.tenant === null || afterCommit.rows[0]?.tenant === '',
          `reuse ${i}: the company setting survived COMMIT`,
        );
        assert.equal(afterCommit.rows[0]?.n, 0, `reuse ${i}: rows visible before the next company`);
      }
    }
  } finally {
    await conn.end().catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// Group 4: writes that must be refused.
// ---------------------------------------------------------------------------
test('Data matrix 4: another company\'s rows cannot be inserted, updated or deleted', async () => {
  const conn = new Client({ connectionString: databaseUrl });
  await conn.connect();
  try {
    // Read one of Org 2's rows from each table while Org 2 is the current company. The rows
    // are then offered to Org 1's transaction as literal JSON, so the target SELECT is not
    // itself filtered by RLS (which would hide the row and hide the bug).
    const sourceRows = await withTenant(conn, ORG_2, async () => {
      const { rows } = await conn.query<{ table_name: string; row: Record<string, unknown> }>(
        SEEDED_TABLES.map(
          (table) =>
            `(SELECT '${table}' AS table_name, row_to_json(x) AS row
              FROM ${table} x WHERE org_id = $1 LIMIT 1)`,
        ).join(' UNION ALL '),
        [ORG_2],
      );
      return new Map<string, Record<string, unknown>>(
        rows.map((row) => [row.table_name, row.row] as const),
      );
    });

    const columnRows = await conn.query<{
      table_schema: string;
      table_name: string;
      column_name: string;
    }>(
      `SELECT table_schema, table_name, column_name
       FROM information_schema.columns
       WHERE table_schema IN ('public', 'staging') AND is_generated = 'NEVER'
       ORDER BY table_schema, table_name, ordinal_position`,
    );
    const columnsFor = new Map<string, string[]>();
    for (const column of columnRows.rows) {
      const key = `${column.table_schema}.${column.table_name}`;
      const list = columnsFor.get(key) ?? [];
      list.push(`"${column.column_name}"`);
      columnsFor.set(key, list);
    }

    for (const table of SEEDED_TABLES) {
      const source = sourceRows.get(table);
      assert.ok(source, `${table} has no Org 2 row to copy`);
      const names = columnsFor.get(table)?.join(', ');
      assert.ok(names, `${table} has no insertable columns`);

      await conn.query('BEGIN');
      await conn.query("SELECT set_config('app.tenant_id', $1, true)", [ORG_1]);
      const insertCode = await attempt(() =>
        conn.query(
          `INSERT INTO ${table} (${names})
           SELECT ${names} FROM json_populate_record(NULL::${table}, $1::json)`,
          [JSON.stringify(source)],
        ),
      );
      await conn.query('ROLLBACK');
      assert.equal(insertCode, '42501', `${table}: another company's row was inserted`);

      if (table.startsWith('public.')) {
        // UPDATE and DELETE share one transaction and one round trip. Both see zero rows.
        const changed = await withTenant(conn, ORG_1, async () => {
          const { rows } = await conn.query<{ updated: number; deleted: number }>(
            `WITH u AS (UPDATE ${table} SET org_id = org_id WHERE org_id = $1 RETURNING 1),
                  d AS (DELETE FROM ${table} WHERE org_id = $1 RETURNING 1)
             SELECT (SELECT count(*)::int FROM u) AS updated,
                    (SELECT count(*)::int FROM d) AS deleted`,
            [ORG_2],
          );
          return rows[0];
        });
        assert.equal(changed?.updated, 0, `${table}: another company's row was updated`);
        assert.equal(changed?.deleted, 0, `${table}: another company's row was deleted`);
      } else {
        // Staging is read-only for the connector, so a write is refused even earlier.
        await conn.query('BEGIN');
        await conn.query("SELECT set_config('app.tenant_id', $1, true)", [ORG_1]);
        const updateCode = await attempt(() =>
          conn.query(`UPDATE ${table} SET org_id = org_id WHERE org_id = $1`, [ORG_2]),
        );
        await conn.query('ROLLBACK');
        assert.equal(updateCode, '42501', `${table}: the connector could write staging`);
      }
    }

    // RLS does not apply to TRUNCATE, so it is refused by privilege instead.
    await conn.query('BEGIN');
    const truncateCode = await attempt(() => conn.query('TRUNCATE public.orders'));
    await conn.query('ROLLBACK');
    assert.equal(truncateCode, '42501', 'the connector could TRUNCATE public.orders');
  } finally {
    await conn.end().catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// Group 5: through every store-backed tool, the other company is invisible.
// ---------------------------------------------------------------------------
test('Data matrix 5: every tool sees only its own company and not-found replies match', async () => {
  // Other-company identifiers, read directly so the tool calls below stay one company's.
  const identifiers = async (orgId: string): Promise<string[]> => {
    const rows = await withDirectTenant(orgId, async (client) => {
      const result = await client.query<{ value: string }>(
        `SELECT customer_id::text AS value FROM public.customers WHERE org_id = $1
         UNION ALL SELECT email FROM public.customers WHERE org_id = $1
         UNION ALL SELECT name FROM public.customers WHERE org_id = $1
         UNION ALL SELECT product_id::text FROM public.products WHERE org_id = $1
         UNION ALL SELECT order_id::text FROM public.orders WHERE org_id = $1
         UNION ALL SELECT source_ref FROM public.orders WHERE org_id = $1`,
        [orgId],
      );
      return result.rows;
    });
    return [orgId, ...rows.map((row) => row.value)];
  };

  // Sequential: both reads share one session, so overlapping transactions would mix the
  // company setting (the exact bug the suite exists to catch).
  const forbiddenOrg2 = await identifiers(ORG_2);
  const forbiddenOrg1 = await identifiers(ORG_1);

  // One company drives every tool, in parallel where the calls are independent. Each call
  // opens its own transaction, so 20 at once is exactly the pooled case we want to exercise.
  const [answers, summaries, orderPage, comparisons, schema, customers, products] =
    await Promise.all([
      Promise.all(QUESTIONS.map((question) => store1.answerBusinessQuestion(question, { limit: 100 }))),
      Promise.all((['month', 'product', 'customer'] as const).map((by) => store1.getSalesSummary(by))),
      store1.listOrders({ limit: 20 }),
      Promise.all(COMPARISONS.map((comparison) => store1.compareDesigns(comparison))),
      store1.describeSchema(),
      store1.getSalesSummary('customer', { limit: 100 }).then((summary) => summary.rows),
      store1.getSalesSummary('product', { limit: 100 }).then((summary) => summary.rows),
    ]);

  assert.ok(schema.length > 0, 'describe_schema returned nothing');
  assert.ok(orderPage.orders.length > 0, 'list_orders returned nothing');
  for (const answer of answers) {
    assert.ok(Array.isArray(answer) && answer.length > 0, 'a business question returned nothing');
    assertNoForbidden(answer, forbiddenOrg2, 'answer_business_question (Org 1)');
  }
  for (const summary of summaries) {
    assert.ok(summary.rows.length > 0, `summary by ${summary.by} returned nothing`);
    assertNoForbidden(summary, forbiddenOrg2, `get_sales_summary ${summary.by} (Org 1)`);
  }
  assertNoForbidden(orderPage, forbiddenOrg2, 'list_orders (Org 1)');
  for (const comparison of comparisons) {
    assertNoForbidden(comparison, forbiddenOrg2, 'compare_designs (Org 1)');
  }
  assertNoForbidden(schema, forbiddenOrg2, 'describe_schema');

  const org1Customers = customers as { customer_id: string }[];
  const org1Products = products as { product_id: string }[];
  assert.ok(org1Customers.length > 0 && org1Products.length > 0, 'Org 1 needs customers and products');

  // create_order writes as Org 1 and is immediately visible only to Org 1.
  const sourceRef = `rls-matrix-${crypto.randomUUID()}`;
  const created = await store1.createOrder({
    customer_id: org1Customers[0].customer_id,
    order_date: '2026-12-05',
    source_ref: sourceRef,
    items: [{ product_id: org1Products[0].product_id, quantity: 1 }],
  });
  try {
    // Verify the created order is visible to Org 1 by querying directly
    const foundInOrg1 = await withDirectTenant(ORG_1, (client) =>
      client.query<{ source_ref: string }>('SELECT source_ref FROM public.orders WHERE order_id = $1', [
        created.order_id,
      ]),
    );
    assert.equal(foundInOrg1.rows[0]?.source_ref, sourceRef, 'the new order is not visible to Org 1');
    const leaked = await withDirectTenant(ORG_2, (client) =>
      client.query<{ n: number }>('SELECT count(*)::int AS n FROM public.orders WHERE order_id = $1', [
        created.order_id,
      ]),
    );
    assert.equal(leaked.rows[0]?.n, 0, 'Org 2 can see the new order');
  } finally {
    await withDirectTenant(ORG_1, async (client) => {
      await client.query('DELETE FROM public.order_items WHERE org_id = $1 AND order_id = $2', [
        ORG_1,
        created.order_id,
      ]);
      await client.query('DELETE FROM public.orders WHERE org_id = $1 AND order_id = $2', [
        ORG_1,
        created.order_id,
      ]);
    });
  }

  // Identical replies: an id that exists nowhere and an id that belongs to Org 2 must be
  // indistinguishable to an Org 1 caller (book lesson 19.10).
  const missingCustomer = '00000000-0000-4000-8000-000000000000';
  const missingProduct = '00000000-0000-4000-8000-000000000001';
  const foreignIds = await withDirectTenant(ORG_2, (client) =>
    client.query<{ customer_id: string; product_id: string }>(
      `SELECT c.customer_id::text AS customer_id, p.product_id::text AS product_id
       FROM public.customers c
       CROSS JOIN (SELECT product_id FROM public.products WHERE org_id = $1 LIMIT 1) p
       WHERE c.org_id = $1
       LIMIT 1`,
      [ORG_2],
    ),
  );
  const foreign = foreignIds.rows[0];
  assert.ok(foreign, 'Org 2 needs a customer and a product');
  const org2CustomerId = foreign.customer_id;
  const org2ProductId = foreign.product_id;

  const rejectCustomer = async (customerId: string): Promise<string> => {
    try {
      await store1.createOrder({
        customer_id: customerId,
        order_date: '2026-12-05',
        source_ref: `${sourceRef}-customer-${customerId.slice(0, 8)}`,
        items: [{ product_id: org1Products[0].product_id, quantity: 1 }],
      });
    } catch (error) {
      assert.ok(error instanceof OrderValidationError, 'expected a validation error');
      return error.message;
    }
    assert.fail('create_order accepted a customer it cannot see');
  };

  const rejectProduct = async (productId: string): Promise<string> => {
    try {
      await store1.createOrder({
        customer_id: org1Customers[0].customer_id,
        order_date: '2026-12-05',
        source_ref: `${sourceRef}-product-${productId.slice(0, 8)}`,
        items: [{ product_id: productId, quantity: 1 }],
      });
    } catch (error) {
      assert.ok(error instanceof OrderValidationError, 'expected a validation error');
      return error.message;
    }
    assert.fail('create_order accepted a product it cannot see');
  };

  const [missingCustomerMessage, foreignCustomerMessage, missingProductMessage, foreignProductMessage] =
    await Promise.all([
      rejectCustomer(missingCustomer),
      rejectCustomer(org2CustomerId),
      rejectProduct(missingProduct),
      rejectProduct(org2ProductId),
    ]);
  assert.equal(missingCustomerMessage, foreignCustomerMessage, 'customer not-found replies differ');
  assert.equal(missingProductMessage, foreignProductMessage, 'product not-found replies differ');

  // The same is true for filters: another company's id looks like no id at all.
  const [foreignFilter, missingFilter] = await Promise.all([
    store1.listOrders({ customer_id: org2CustomerId, limit: 5 }),
    store1.listOrders({ customer_id: missingCustomer, limit: 5 }),
  ]);
  assert.equal(foreignFilter.orders.length, 0, 'list_orders showed Org 2 rows through a filter');
  assert.equal(missingFilter.orders.length, 0, 'list_orders showed rows for an id that exists nowhere');

  // Five pairs of simultaneous calls: each answer belongs to its own company.
  const pairs = await Promise.all(
    Array.from({ length: 5 }, () =>
      Promise.all([
        store1.getSalesSummary('customer', { limit: 5 }),
        store2.getSalesSummary('customer', { limit: 5 }),
      ]),
    ),
  );
  for (const [org1Answer, org2Answer] of pairs) {
    assertNoForbidden(org1Answer, forbiddenOrg2, 'simultaneous Org 1 answer');
    assertNoForbidden(org2Answer, forbiddenOrg1, 'simultaneous Org 2 answer');
  }
});

// ---------------------------------------------------------------------------
// The query check: RLS keeps rows apart even when a query forgets its company, but a
// missing company parameter is still a mistake. This audit fails on it, and on any query
// that runs outside forTenant or with the company set for the whole connection.
// ---------------------------------------------------------------------------
test('Data matrix: every business query runs inside forTenant with $1 = org_id', async () => {
  const BUSINESS_TABLE =
    /\b(?:public|staging)\.(?:categories|customers|products|orders|order_items|flat_sales|flat_sales_1nf|orders_2nf|order_lines_2nf)\b/i;

  interface QueryState {
    inTransaction: boolean;
    tenant: string | null;
  }
  const states = new WeakMap<object, QueryState>();
  let audit: { orgId: string; problems: string[] } | null = null;

  function hasCompanyParameter(text: string): boolean {
    // Inserts name org_id in their column list; reads, updates and deletes must compare it
    // with the bound company parameter. (The company is always $1 in this store.)
    if (/\binsert\s+into\b/i.test(text)) return /\borg_id\b/i.test(text);
    return /\borg_id\s*=\s*\$1\b/i.test(text);
  }

  const originalQuery = Client.prototype.query;
  // Test-only patch of the overloaded pg method. The store always passes SQL text and an
  // optional values array; other overloads are not used here.
  const patchedQuery = async function (this: Client, ...args: unknown[]): Promise<unknown> {
    const first = args[0];
    const text =
      typeof first === 'string' ? first : ((first as { text?: string } | undefined)?.text ?? '');
    const values = Array.isArray(args[1]) ? (args[1] as unknown[]) : [];
    const state = states.get(this) ?? { inTransaction: false, tenant: null };
    states.set(this, state);

    const keyword = text.trim().toUpperCase();
    if (keyword === 'BEGIN') {
      state.inTransaction = true;
      state.tenant = null;
    }
    if (keyword.startsWith('SELECT SET_CONFIG')) {
      // is_local must be true: a company set for the whole connection would outlive the
      // request on a pooled connection (book lesson 19.9).
      if (!/,\s*true\s*\)\s*$/.test(text)) {
        audit?.problems.push(`company set for the whole connection: ${text}`);
      }
      state.tenant = String(values[0] ?? '');
    }
    if (audit && BUSINESS_TABLE.test(text)) {
      if (!state.inTransaction) {
        audit.problems.push(`query outside forTenant: ${text}`);
      } else if (state.tenant !== audit.orgId) {
        audit.problems.push(`query with the wrong company setting: ${text}`);
      }
      if (!hasCompanyParameter(text)) {
        audit.problems.push(`query without the company parameter: ${text}`);
      }
    }

    const result = await (originalQuery as (...queryArgs: unknown[]) => Promise<unknown>).apply(
      this,
      args,
    );
    if (keyword === 'COMMIT' || keyword === 'ROLLBACK') {
      state.inTransaction = false;
      state.tenant = null;
    }
    return result;
  };
  (Client.prototype as unknown as { query: typeof patchedQuery }).query = patchedQuery;

  try {
    // One company is enough for a query-shape audit: the store's SQL does not change with
    // the company, and each call opens its own transaction.
    const [customerLookup, productLookup] = await Promise.all([
      store1.getSalesSummary('customer', { limit: 1 }),
      store1.getSalesSummary('product', { limit: 1 }),
    ]);
    const customerId = (customerLookup.rows[0] as { customer_id: string }).customer_id;
    const productId = (productLookup.rows[0] as { product_id: string }).product_id;

    const currentAudit = { orgId: ORG_1, problems: [] as string[] };
    audit = currentAudit;

    await Promise.all([
      ...QUESTIONS.map((question) => store1.answerBusinessQuestion(question, { limit: 5 })),
      ...(['month', 'product', 'customer'] as const).map((by) => store1.getSalesSummary(by)),
      store1.listOrders({ limit: 5 }),
      ...COMPARISONS.map((comparison) => store1.compareDesigns(comparison)),
      store1.describeSchema(),
    ]);

    const created = await store1.createOrder({
      customer_id: customerId,
      order_date: '2026-12-05',
      source_ref: `rls-audit-${crypto.randomUUID()}`,
      items: [{ product_id: productId, quantity: 1 }],
    });
    await withDirectTenant(ORG_1, async (client) => {
      await client.query('DELETE FROM public.order_items WHERE org_id = $1 AND order_id = $2', [
        ORG_1,
        created.order_id,
      ]);
      await client.query('DELETE FROM public.orders WHERE org_id = $1 AND order_id = $2', [
        ORG_1,
        created.order_id,
      ]);
    });

    assert.deepEqual(currentAudit.problems, [], 'query audit failed');
  } finally {
    audit = null;
    (Client.prototype as unknown as { query: typeof originalQuery }).query = originalQuery;
  }
});
