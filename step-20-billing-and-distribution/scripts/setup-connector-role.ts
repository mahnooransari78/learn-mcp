// Creates (or updates) the least-privilege role the Worker uses to reach Neon.
//
// Run this as the Neon owner role, once per branch:
//
//   OWNER_DATABASE_URL=... CONNECTOR_PASSWORD=... npx tsx scripts/setup-connector-role.ts
//
// Or run `npm run db:connector`, which reads .dev.vars: DATABASE_URL is the owner,
// and the connector password comes from CONNECTOR_PASSWORD or from APP_DATABASE_URL.
//
// The owner role runs migrations. The connector role may read and write business rows,
// but it cannot create, alter or drop schema objects, and it has no BYPASSRLS. Neon's
// Console, API and CLI role creation grants `neon_superuser` (which includes BYPASSRLS),
// so this script creates the role with SQL instead and then checks the result.
//
// Never commit the password. Locally it lives in .dev.vars; for production it is passed
// straight to Hyperdrive and is not stored in the repo.
import { Client } from 'pg';

function passwordFromAppUrl(): string | undefined {
  const appUrl = process.env.APP_DATABASE_URL;
  if (!appUrl) return undefined;
  try {
    return decodeURIComponent(new URL(appUrl).password);
  } catch {
    return undefined;
  }
}

const ownerUrl = process.env.OWNER_DATABASE_URL ?? process.env.DATABASE_URL;
const password = process.env.CONNECTOR_PASSWORD ?? passwordFromAppUrl();
const role = process.env.CONNECTOR_NAME ?? 'app_connector';

if (!ownerUrl) {
  console.error('❌ Set OWNER_DATABASE_URL (the owner connection string) before running this script.');
  process.exit(1);
}
if (!password) {
  console.error('❌ Set CONNECTOR_PASSWORD, or put the connector URL in APP_DATABASE_URL, before running this script.');
  process.exit(1);
}
// The role name is used as an identifier in the grant statements below. Keep it to a
// plain Postgres identifier so it can never carry SQL.
if (!/^[a-z_][a-z0-9_]*$/.test(role)) {
  console.error('❌ CONNECTOR_NAME must be a plain lowercase Postgres identifier.');
  process.exit(1);
}

const client = new Client({ connectionString: ownerUrl });

// Log in as the connector role too, so the checks cover what the Worker will actually
// experience: reads and writes work, schema changes and migration bookkeeping do not.
// The write checks run inside a transaction that is always rolled back.
async function verifyConnectorLogin(
  failures: string[],
  demoOrgId: string | undefined,
  otherOrg: { orgId: string; customerId: string } | undefined,
): Promise<void> {
  const connectorUrl = new URL(ownerUrl!);
  connectorUrl.username = role;
  connectorUrl.password = password!;
  const connector = new Client({ connectionString: connectorUrl.toString() });

  const expectDenied = async (label: string, sql: string): Promise<boolean> => {
    try {
      await connector.query(sql);
      return false;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== '42501') {
        failures.push(`${label} failed with ${code ?? 'an unknown error'} instead of permission denied`);
      }
      return true;
    }
  };

  await connector.connect();
  try {
    const who = await connector.query<{ current_user: string; is_superuser: string }>(
      "SELECT current_user, current_setting('is_superuser') AS is_superuser",
    );
    if (who.rows[0]?.current_user !== role) {
      failures.push(`connected as ${who.rows[0]?.current_user ?? 'unknown'}, expected ${role}`);
    }
    if (who.rows[0]?.is_superuser !== 'off') {
      failures.push('connector session reports is_superuser=on');
    }

    // RLS fails closed: with no company set, the connector sees nothing.
    const unset = await connector.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM public.orders',
    );
    if ((unset.rows[0]?.n ?? 0) !== 0) {
      failures.push('connector saw rows with no company set');
    }

    if (demoOrgId) {
      await connector.query('BEGIN');
      try {
        await connector.query("SELECT set_config('app.tenant_id', $1, true)", [demoOrgId]);
        const own = await connector.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM public.orders',
        );
        if ((own.rows[0]?.n ?? 0) === 0) {
          failures.push('connector saw no rows for the seeded company');
        }
        await connector.query('SELECT count(*) FROM staging.flat_sales');

        await connector.query(
          `INSERT INTO public.orders (org_id, customer_id, order_date, source_ref)
           SELECT org_id, customer_id, CURRENT_DATE, 'connector-smoke-' || gen_random_uuid()
           FROM public.orders LIMIT 1`,
        );
        await connector.query('UPDATE public.orders SET order_date = order_date WHERE false');
        await connector.query('DELETE FROM public.orders WHERE false');
      } finally {
        await connector.query('ROLLBACK');
      }

      if (otherOrg) {
        await connector.query('BEGIN');
        try {
          await connector.query("SELECT set_config('app.tenant_id', $1, true)", [demoOrgId]);
          let crossCompanyAllowed = false;
          try {
            await connector.query(
              `INSERT INTO public.orders (org_id, customer_id, order_date, source_ref)
               VALUES ($1, $2::uuid, CURRENT_DATE, 'connector-smoke-cross-' || gen_random_uuid())`,
              [otherOrg.orgId, otherOrg.customerId],
            );
            crossCompanyAllowed = true;
          } catch (error) {
            const code = (error as { code?: string }).code;
            if (code !== '42501') {
              failures.push(
                `cross-company insert failed with ${code ?? 'an unknown error'} instead of a policy refusal`,
              );
            }
          }
          if (crossCompanyAllowed) {
            failures.push('connector could insert a row for another company');
          }
        } finally {
          await connector.query('ROLLBACK');
        }
      }
    }

    let schemaChangeAllowed = false;

    try {
      await connector.query('CREATE TABLE public.connector_smoke_test (id int)');
      schemaChangeAllowed = true;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== '42501') {
        failures.push(`CREATE TABLE failed with ${code ?? 'an unknown error'} instead of permission denied`);
      }
    }
    if (schemaChangeAllowed) {
      failures.push('connector could create a table');
      await client.query('DROP TABLE IF EXISTS public.connector_smoke_test');
    }

    const migrationsDenied = await expectDenied(
      'reading public._migrations',
      'SELECT 1 FROM public._migrations LIMIT 1',
    );
    if (!migrationsDenied) failures.push('connector could read public._migrations');
  } finally {
    await connector.end().catch(() => undefined);
  }
}

async function main() {
  await client.connect();

  // 1. Create the login role, or reset the password/attributes if it already exists.
  //    format() quotes both values, so the password never becomes part of the SQL text.
  const exists = await client.query<{ exists: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS exists',
    [role],
  );
  // Changing SUPERUSER/BYPASSRLS attributes on an existing role needs a true superuser,
  // which Neon's owner role is not. Create the role with the right attributes; on a
  // re-run only reset the password. The checks below fail loudly if an attribute is wrong.
  const createSql = await client.query<{ sql: string }>(
    exists.rows[0].exists
      ? `SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', $1::text, $2::text) AS sql`
      : `SELECT format(
           'CREATE ROLE %I WITH LOGIN PASSWORD %L
            NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS',
           $1::text, $2::text
         ) AS sql`,
    [role, password],
  );
  await client.query(createSql.rows[0].sql);

  // 2. Make sure no Neon default membership silently gives the role BYPASSRLS.
  const membership = await client.query<{ sql: string | null }>(
    `SELECT format('REVOKE neon_superuser FROM %I', $1::text) AS sql
     WHERE EXISTS (
       SELECT 1
       FROM pg_auth_members m
       JOIN pg_roles granted ON granted.oid = m.roleid
       JOIN pg_roles member ON member.oid = m.member
       WHERE granted.rolname = 'neon_superuser' AND member.rolname = $1
     )`,
    [role],
  );
  if (membership.rows[0]?.sql) {
    await client.query(membership.rows[0].sql);
  }

  // 3. Replace whatever default access the role had with exactly what this step needs.
  //    `role` is validated above, so it is safe to use as a quoted identifier here.
  const statements = [
    // Schemas: use them, but never create objects in them.
    `REVOKE ALL ON SCHEMA public FROM ${role}`,
    `REVOKE ALL ON SCHEMA staging FROM ${role}`,
    `GRANT USAGE ON SCHEMA public TO ${role}`,
    `GRANT USAGE ON SCHEMA staging TO ${role}`,
    `REVOKE CREATE ON SCHEMA public FROM PUBLIC`,
    `REVOKE CREATE ON SCHEMA public FROM ${role}`,

    // Tables: start from nothing, then grant business access only.
    `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${role}`,
    `REVOKE ALL ON ALL TABLES IN SCHEMA staging FROM ${role}`,
    // Every table a tool or a background job writes to must be listed: the REVOKE above
    // takes away what a migration granted, so a table missing here only breaks later, when
    // the first write from the deployed Worker fails.
    `GRANT SELECT, INSERT, UPDATE, DELETE ON
       public.categories, public.customers, public.products,
       public.orders, public.order_items,
       public.company_settings,
       public.policy_documents, public.policy_passages,
       public.company_playbook,
       public.imports, public.import_rows,
       public.reports,
       public.event_log
     TO ${role}`,

    // Billing rows are kept forever: plans and Checkout records can be updated, never
    // deleted; processed Stripe event IDs are an append-only ledger. The narrow lookup
    // function's EXECUTE grant is added after the revoke below.
    `GRANT SELECT, INSERT, UPDATE ON
       public.company_plans, public.checkout_sessions
     TO ${role}`,
    `REVOKE DELETE, TRUNCATE ON public.company_plans, public.checkout_sessions FROM ${role}`,
    `GRANT SELECT, INSERT ON public.stripe_events TO ${role}`,
    `REVOKE UPDATE, DELETE, TRUNCATE ON public.stripe_events FROM ${role}`,

    // The audit log is append-only: the connector writes rows and reads its own company's
    // rows, and no code path updates or deletes one. Granting UPDATE or DELETE here would
    // quietly undo migration 0017's guarantee.
    `GRANT SELECT, INSERT ON public.audit_log TO ${role}`,

    // The teaching tables stay readable, never writable.
    `GRANT SELECT ON
       staging.flat_sales, staging.flat_sales_1nf,
       staging.orders_2nf, staging.order_lines_2nf
     TO ${role}`,

    // Migration bookkeeping is for the owner only.
    `REVOKE ALL ON public._migrations FROM ${role}`,

    // RLS does not apply to TRUNCATE, so remove that right from every role in practice.
    `REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM ${role}`,
    `REVOKE TRUNCATE ON ALL TABLES IN SCHEMA staging FROM ${role}`,

    // The only functions the connector may call are the two narrow billing lookups: 0018's
    // Checkout session lookup and 0019's subscription lookup. Each returns just the company
    // ID for an exact Stripe ID.
    `REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC`,
    `REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM ${role}`,
    `GRANT EXECUTE ON FUNCTION public.billing_org_for_checkout_session(TEXT) TO ${role}`,
    `GRANT EXECUTE ON FUNCTION public.billing_org_for_subscription(TEXT) TO ${role}`,

    // Predictable, bounded sessions.
    `ALTER ROLE ${role} SET search_path = public, pg_catalog`,
    `ALTER ROLE ${role} SET statement_timeout = '10s'`,
    `ALTER ROLE ${role} SET idle_in_transaction_session_timeout = '15s'`,
  ];

  for (const statement of statements) {
    await client.query(statement);
  }

  // 4. Verify the guarantees instead of assuming them.
  const info = await client.query<{
    rolsuper: boolean;
    rolbypassrls: boolean;
    rolcreatedb: boolean;
    rolcreaterole: boolean;
    rolinherit: boolean;
    rolcanlogin: boolean;
  }>(
    `SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolinherit, rolcanlogin
     FROM pg_roles WHERE rolname = $1`,
    [role],
  );
  const privileges = await client.query<{
    can_create_public: boolean;
    can_select_orders: boolean;
    can_insert_orders: boolean;
    can_update_orders: boolean;
    can_delete_orders: boolean;
    can_truncate_orders: boolean;
    can_read_migrations: boolean;
    can_select_settings: boolean;
    can_select_policy_passages: boolean;
    can_select_playbook: boolean;
    can_write_playbook: boolean;
    can_select_audit: boolean;
    can_insert_audit: boolean;
    can_update_audit: boolean;
    can_delete_audit: boolean;
    can_select_plans: boolean;
    can_insert_plans: boolean;
    can_update_plans: boolean;
    can_delete_plans: boolean;
    can_select_checkout: boolean;
    can_insert_checkout: boolean;
    can_update_checkout: boolean;
    can_delete_checkout: boolean;
    can_select_events: boolean;
    can_insert_events: boolean;
    can_update_events: boolean;
    can_delete_events: boolean;
    can_lookup_billing_org: boolean;
    can_lookup_billing_org_by_subscription: boolean;
  }>(
    `SELECT
       has_schema_privilege($1::text, 'public', 'CREATE') AS can_create_public,
       has_table_privilege($1::text, 'public.orders', 'SELECT') AS can_select_orders,
       has_table_privilege($1::text, 'public.orders', 'INSERT') AS can_insert_orders,
       has_table_privilege($1::text, 'public.orders', 'UPDATE') AS can_update_orders,
       has_table_privilege($1::text, 'public.orders', 'DELETE') AS can_delete_orders,
       has_table_privilege($1::text, 'public.orders', 'TRUNCATE') AS can_truncate_orders,
       has_table_privilege($1::text, 'public._migrations', 'SELECT') AS can_read_migrations,
       has_table_privilege($1::text, 'public.company_settings', 'SELECT') AS can_select_settings,
       has_table_privilege($1::text, 'public.policy_passages', 'SELECT') AS can_select_policy_passages,
       has_table_privilege($1::text, 'public.company_playbook', 'SELECT') AS can_select_playbook,
       has_table_privilege($1::text, 'public.company_playbook', 'UPDATE') AS can_write_playbook,
       has_table_privilege($1::text, 'public.audit_log', 'SELECT') AS can_select_audit,
       has_table_privilege($1::text, 'public.audit_log', 'INSERT') AS can_insert_audit,
       has_table_privilege($1::text, 'public.audit_log', 'UPDATE') AS can_update_audit,
       has_table_privilege($1::text, 'public.audit_log', 'DELETE') AS can_delete_audit,
       has_table_privilege($1::text, 'public.company_plans', 'SELECT') AS can_select_plans,
       has_table_privilege($1::text, 'public.company_plans', 'INSERT') AS can_insert_plans,
       has_table_privilege($1::text, 'public.company_plans', 'UPDATE') AS can_update_plans,
       has_table_privilege($1::text, 'public.company_plans', 'DELETE') AS can_delete_plans,
       has_table_privilege($1::text, 'public.checkout_sessions', 'SELECT') AS can_select_checkout,
       has_table_privilege($1::text, 'public.checkout_sessions', 'INSERT') AS can_insert_checkout,
       has_table_privilege($1::text, 'public.checkout_sessions', 'UPDATE') AS can_update_checkout,
       has_table_privilege($1::text, 'public.checkout_sessions', 'DELETE') AS can_delete_checkout,
       has_table_privilege($1::text, 'public.stripe_events', 'SELECT') AS can_select_events,
       has_table_privilege($1::text, 'public.stripe_events', 'INSERT') AS can_insert_events,
       has_table_privilege($1::text, 'public.stripe_events', 'UPDATE') AS can_update_events,
       has_table_privilege($1::text, 'public.stripe_events', 'DELETE') AS can_delete_events,
       has_function_privilege(
         $1::text,
         'public.billing_org_for_checkout_session(text)',
         'EXECUTE'
       ) AS can_lookup_billing_org,
       has_function_privilege(
         $1::text,
         'public.billing_org_for_subscription(text)',
         'EXECUTE'
       ) AS can_lookup_billing_org_by_subscription`,
    [role],
  );
  const superuserMember = await client.query<{ is_member: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM pg_auth_members m
       JOIN pg_roles granted ON granted.oid = m.roleid
       JOIN pg_roles member ON member.oid = m.member
       WHERE granted.rolname = 'neon_superuser' AND member.rolname = $1
     ) AS is_member`,
    [role],
  );

  const row = info.rows[0];
  const p = privileges.rows[0];
  const failures: string[] = [];
  if (!row) failures.push('role was not created');
  if (row?.rolsuper) failures.push('rolsuper must be false');
  if (row?.rolbypassrls) failures.push('rolbypassrls must be false');
  if (row?.rolcreatedb) failures.push('rolcreatedb must be false');
  if (row?.rolcreaterole) failures.push('rolcreaterole must be false');
  if (row?.rolinherit) failures.push('rolinherit must be false (so Neon memberships cannot leak in)');
  if (!row?.rolcanlogin) failures.push('rolcanlogin must be true');
  if (p.can_create_public) failures.push('CREATE on schema public must be false');
  if (!p.can_select_orders) failures.push('SELECT on public.orders must be true');
  if (!p.can_insert_orders) failures.push('INSERT on public.orders must be true');
  if (!p.can_update_orders) failures.push('UPDATE on public.orders must be true');
  if (!p.can_delete_orders) failures.push('DELETE on public.orders must be true');
  if (p.can_truncate_orders) failures.push('TRUNCATE on public.orders must be false');
  if (p.can_read_migrations) failures.push('SELECT on public._migrations must be false');
  if (!p.can_select_settings) failures.push('SELECT on public.company_settings must be true');
  if (!p.can_select_policy_passages) failures.push('SELECT on public.policy_passages must be true');
  if (!p.can_select_playbook) failures.push('SELECT on public.company_playbook must be true');
  if (!p.can_write_playbook) failures.push('UPDATE on public.company_playbook must be true');
  if (!p.can_select_audit) failures.push('SELECT on public.audit_log must be true');
  if (!p.can_insert_audit) failures.push('INSERT on public.audit_log must be true');
  // The audit log is append-only for the connector: a history that can be edited is not a record.
  if (p.can_update_audit) failures.push('UPDATE on public.audit_log must be false');
  if (p.can_delete_audit) failures.push('DELETE on public.audit_log must be false');
  // Billing: read/write plans and Checkout records, append-only event ledger, and only the
  // narrow lookup function is callable.
  if (!p.can_select_plans) failures.push('SELECT on public.company_plans must be true');
  if (!p.can_insert_plans) failures.push('INSERT on public.company_plans must be true');
  if (!p.can_update_plans) failures.push('UPDATE on public.company_plans must be true');
  if (p.can_delete_plans) failures.push('DELETE on public.company_plans must be false');
  if (!p.can_select_checkout) failures.push('SELECT on public.checkout_sessions must be true');
  if (!p.can_insert_checkout) failures.push('INSERT on public.checkout_sessions must be true');
  if (!p.can_update_checkout) failures.push('UPDATE on public.checkout_sessions must be true');
  if (p.can_delete_checkout) failures.push('DELETE on public.checkout_sessions must be false');
  if (!p.can_select_events) failures.push('SELECT on public.stripe_events must be true');
  if (!p.can_insert_events) failures.push('INSERT on public.stripe_events must be true');
  if (p.can_update_events) failures.push('UPDATE on public.stripe_events must be false');
  if (p.can_delete_events) failures.push('DELETE on public.stripe_events must be false');
  if (!p.can_lookup_billing_org) {
    failures.push('EXECUTE on public.billing_org_for_checkout_session(text) must be true');
  }
  if (!p.can_lookup_billing_org_by_subscription) {
    failures.push('EXECUTE on public.billing_org_for_subscription(text) must be true');
  }
  if (superuserMember.rows[0]?.is_member) failures.push('must not be a member of neon_superuser');

  // Pick a seeded company and a different one, so the login checks can prove that the
  // connector sees its own rows and is refused another company's. Read them as the owner,
  // because the connector itself cannot see rows before a company is set.
  const demoCompany = await client.query<{ org_id: string }>(
    `SELECT org_id FROM public.orders GROUP BY org_id ORDER BY count(*) DESC, org_id LIMIT 1`,
  );
  const demoOrgId = demoCompany.rows[0]?.org_id;
  const otherCompany = demoOrgId
    ? await client.query<{ org_id: string; customer_id: string }>(
        `SELECT c.org_id, c.customer_id
         FROM public.customers c
         WHERE c.org_id <> $1
         ORDER BY c.org_id, c.customer_id
         LIMIT 1`,
        [demoOrgId],
      )
    : undefined;
  const otherOrgRow = otherCompany?.rows[0];
  const otherOrg = otherOrgRow
    ? { orgId: otherOrgRow.org_id, customerId: otherOrgRow.customer_id }
    : undefined;

  await verifyConnectorLogin(failures, demoOrgId, otherOrg);

  if (failures.length > 0) {
    console.error(`❌ ${role} failed its privilege check:`);
    for (const failure of failures) console.error(`   - ${failure}`);
    process.exitCode = 1;
    return;
  }

  console.log(`✅ ${role} is a least-privilege connector role:`);
  console.log(
    `   login=${row.rolcanlogin} super=${row.rolsuper} bypassrls=${row.rolbypassrls} ` +
      `createdb=${row.rolcreatedb} createrole=${row.rolcreaterole} inherit=${row.rolinherit}`,
  );
  console.log(
    `   public CREATE=${p.can_create_public} | orders SELECT/INSERT/UPDATE/DELETE=` +
      `${p.can_select_orders}/${p.can_insert_orders}/${p.can_update_orders}/${p.can_delete_orders}`,
  );
  console.log(
    `   orders TRUNCATE=${p.can_truncate_orders} | _migrations SELECT=${p.can_read_migrations} | ` +
      `neon_superuser member=${superuserMember.rows[0]?.is_member ?? false}`,
  );
}

main()
  .catch((error) => {
    // Only the message: a pg error can carry the connection string in its detail field.
    console.error(`❌ Could not set up ${role}: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await client.end().catch(() => undefined);
  });
