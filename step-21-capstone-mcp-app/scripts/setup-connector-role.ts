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
import { Client } from "pg";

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
const role = process.env.CONNECTOR_NAME ?? "app_connector";

if (!ownerUrl) {
  console.error("❌ Set OWNER_DATABASE_URL (the owner connection string) before running this script.");
  process.exit(1);
}
if (!password) {
  console.error(
    "❌ Set CONNECTOR_PASSWORD, or put the connector URL in APP_DATABASE_URL, before running this script.",
  );
  process.exit(1);
}
// The role name is used as an identifier in the grant statements below. Keep it to a
// plain Postgres identifier so it can never carry SQL.
if (!/^[a-z_][a-z0-9_]*$/.test(role)) {
  console.error("❌ CONNECTOR_NAME must be a plain lowercase Postgres identifier.");
  process.exit(1);
}

const BUSINESS_TABLES = [
  "company_settings",
  "suppliers",
  "products",
  "stock_movements",
  "purchase_orders",
  "purchase_order_items",
  "purchase_order_events",
  "audit_log",
  "imports",
  "import_rows",
  "import_batches",
] as const;

const APPEND_ONLY_TABLES = [
  "audit_log",
  "stock_movements",
  "purchase_order_events",
  "import_rows",
] as const;

// Exactly what the Worker's tools need, and nothing more. There is no delete tool for
// inventory records, so DELETE is not granted on any inventory table.
const TABLE_PRIVILEGES: ReadonlyArray<{ table: string; allowed: readonly string[] }> = [
  { table: "company_settings", allowed: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { table: "suppliers", allowed: ["SELECT", "INSERT", "UPDATE"] },
  { table: "products", allowed: ["SELECT", "INSERT", "UPDATE"] },
  { table: "stock_movements", allowed: ["SELECT", "INSERT"] },
  { table: "purchase_orders", allowed: ["SELECT", "INSERT", "UPDATE"] },
  { table: "purchase_order_items", allowed: ["SELECT", "INSERT", "UPDATE"] },
  { table: "purchase_order_events", allowed: ["SELECT", "INSERT"] },
  { table: "audit_log", allowed: ["SELECT", "INSERT"] },
  { table: "imports", allowed: ["SELECT", "INSERT", "UPDATE"] },
  { table: "import_rows", allowed: ["SELECT", "INSERT"] },
  { table: "import_batches", allowed: ["SELECT", "INSERT", "UPDATE"] },
];
const CHECKED_PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"] as const;

const client = new Client({ connectionString: ownerUrl });

// Log in as the connector role too, so the checks cover what the Worker will actually
// experience: reads and writes work, schema changes and migration bookkeeping do not.
// The write checks run inside a transaction that is always rolled back.
async function verifyConnectorLogin(failures: string[]): Promise<void> {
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
      if (code !== "42501") {
        failures.push(`${label} failed with ${code ?? "an unknown error"} instead of permission denied`);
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
      failures.push(`connected as ${who.rows[0]?.current_user ?? "unknown"}, expected ${role}`);
    }
    if (who.rows[0]?.is_superuser !== "off") {
      failures.push("connector session reports is_superuser=on");
    }

    // RLS fails closed: with no company set, the connector sees nothing in any business table.
    for (const table of BUSINESS_TABLES) {
      const unset = await connector.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.${table}`,
      );
      if ((unset.rows[0]?.n ?? 0) !== 0) {
        failures.push(`connector saw public.${table} rows with no company set`);
      }
    }

    let schemaChangeAllowed = false;
    try {
      await connector.query("CREATE TABLE public.connector_smoke_test (id int)");
      schemaChangeAllowed = true;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== "42501") {
        failures.push(`CREATE TABLE failed with ${code ?? "an unknown error"} instead of permission denied`);
      }
    }
    if (schemaChangeAllowed) {
      failures.push("connector could create a table");
      await client.query("DROP TABLE IF EXISTS public.connector_smoke_test");
    }

    const migrationsDenied = await expectDenied(
      "reading public._migrations",
      "SELECT 1 FROM public._migrations LIMIT 1",
    );
    if (!migrationsDenied) failures.push("connector could read public._migrations");

    // Audit rows, stock movements and purchase-order timeline entries are append-only for the
    // connector. Each attempt gets its own transaction because a permission error aborts the
    // current one.
    for (const table of APPEND_ONLY_TABLES) {
      for (const [operation, sql] of [
        ["UPDATE", `UPDATE public.${table} SET org_id = org_id WHERE false`],
        ["DELETE", `DELETE FROM public.${table} WHERE false`],
      ] as const) {
        await connector.query("BEGIN");
        try {
          await connector.query("SELECT set_config('app.tenant_id', 'connector-check', true)");
          const denied = await expectDenied(`${operation} public.${table}`, sql);
          if (!denied) failures.push(`connector could ${operation.toLowerCase()} public.${table}`);
        } finally {
          await connector.query("ROLLBACK");
        }
      }
    }
  } finally {
    await connector.end().catch(() => undefined);
  }
}

async function main() {
  await client.connect();

  // 1. Create the login role, or reset the password/attributes if it already exists.
  //    format() quotes both values, so the password never becomes part of the SQL text.
  const exists = await client.query<{ exists: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS exists",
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
    // Schema: use it, but never create objects in it.
    `REVOKE ALL ON SCHEMA public FROM ${role}`,
    `GRANT USAGE ON SCHEMA public TO ${role}`,
    `REVOKE CREATE ON SCHEMA public FROM PUBLIC`,
    `REVOKE CREATE ON SCHEMA public FROM ${role}`,

    // Tables: start from nothing, then grant business access only.
    `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${role}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON public.company_settings TO ${role}`,
    `GRANT SELECT, INSERT, UPDATE ON public.suppliers TO ${role}`,
    `GRANT SELECT, INSERT, UPDATE ON public.products TO ${role}`,
    `GRANT SELECT, INSERT, UPDATE ON public.purchase_orders TO ${role}`,
    `GRANT SELECT, INSERT, UPDATE ON public.purchase_order_items TO ${role}`,

    // Stock movements, purchase-order timeline entries and the audit log are append-only:
    // the connector writes and reads its own company's rows, and never updates or deletes one.
    `GRANT SELECT, INSERT ON public.stock_movements TO ${role}`,
    `GRANT SELECT, INSERT ON public.purchase_order_events TO ${role}`,
    `GRANT SELECT, INSERT ON public.audit_log TO ${role}`,

    // CSV stock imports: the producer records and updates an import and its batch payloads;
    // the consumer appends each row's final outcome. None of these tables gets DELETE.
    `GRANT SELECT, INSERT, UPDATE ON public.imports TO ${role}`,
    `GRANT SELECT, INSERT ON public.import_rows TO ${role}`,
    `GRANT SELECT, INSERT, UPDATE ON public.import_batches TO ${role}`,

    // Migration bookkeeping is for the owner only.
    `REVOKE ALL ON public._migrations FROM ${role}`,

    // RLS does not apply to TRUNCATE, so remove that right from every role in practice.
    `REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM ${role}`,

    // No functions are callable by the connector.
    `REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC`,
    `REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM ${role}`,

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
    can_read_migrations: boolean;
  }>(
    `SELECT
       has_schema_privilege($1::text, 'public', 'CREATE') AS can_create_public,
       has_table_privilege($1::text, 'public._migrations', 'SELECT') AS can_read_migrations`,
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
  if (!row) failures.push("role was not created");
  if (row?.rolsuper) failures.push("rolsuper must be false");
  if (row?.rolbypassrls) failures.push("rolbypassrls must be false");
  if (row?.rolcreatedb) failures.push("rolcreatedb must be false");
  if (row?.rolcreaterole) failures.push("rolcreaterole must be false");
  if (row?.rolinherit) failures.push("rolinherit must be false (so Neon memberships cannot leak in)");
  if (!row?.rolcanlogin) failures.push("rolcanlogin must be true");
  if (p?.can_create_public) failures.push("CREATE on schema public must be false");
  if (p?.can_read_migrations) failures.push("SELECT on public._migrations must be false");
  if (superuserMember.rows[0]?.is_member) failures.push("must not be a member of neon_superuser");

  for (const rule of TABLE_PRIVILEGES) {
    const columns = CHECKED_PRIVILEGES.map(
      (_, index) => `has_table_privilege($1::text, $2::text, '${CHECKED_PRIVILEGES[index]}') AS p${index}`,
    ).join(", ");
    const result = await client.query<Record<string, boolean>>(
      `SELECT ${columns}`,
      [role, `public.${rule.table}`],
    );
    CHECKED_PRIVILEGES.forEach((privilege, index) => {
      const actual = result.rows[0]?.[`p${index}`] === true;
      const expected = rule.allowed.includes(privilege);
      if (actual !== expected) {
        failures.push(
          `${privilege} on public.${rule.table} must be ${expected ? "true" : "false"}`,
        );
      }
    });
  }

  await verifyConnectorLogin(failures);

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
    `   public CREATE=${p?.can_create_public} | _migrations SELECT=${p?.can_read_migrations}`,
  );
  console.log(
    `   table privileges checked: ${TABLE_PRIVILEGES.map(
      (rule) => `${rule.table} (${rule.allowed.join("/")})`,
    ).join(", ")}`,
  );
  console.log(`   neon_superuser member=${superuserMember.rows[0]?.is_member ?? false}`);
}

main()
  .catch((error) => {
    // Only the message: a pg error can carry the connection string in its detail field.
    console.error(`❌ Could not set up ${role}: ${error instanceof Error ? error.message : "unknown error"}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await client.end().catch(() => undefined);
  });
