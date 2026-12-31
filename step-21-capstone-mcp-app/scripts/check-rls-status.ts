import { Pool } from "@neondatabase/serverless";

// Confirms which role the Worker connects as and that its row-level security setup is
// present. The app_connector role must not have BYPASSRLS.
async function main() {
  const pool = new Pool({ connectionString: process.env.APP_DATABASE_URL });
  const client = await pool.connect();

  try {
    const identity = await client.query<{
      current_user: string;
      rolbypassrls: boolean;
      rolsuper: boolean;
    }>(`
      SELECT current_user, r.rolbypassrls, r.rolsuper
      FROM pg_roles r
      WHERE r.rolname = current_user
    `);
    const row = identity.rows[0];
    console.log("Current role:", row?.current_user ?? "unknown");
    console.log("BYPASSRLS:", row?.rolbypassrls ? "YES (unsafe)" : "no");
    console.log("Superuser:", row?.rolsuper ? "YES (unsafe)" : "no");

    const enabled = await client.query<{ tablename: string; rowsecurity: boolean }>(`
      SELECT tablename, rowsecurity
      FROM pg_tables
      WHERE schemaname = 'public'
      ORDER BY tablename
    `);
    console.log(`\nPublic tables: ${enabled.rows.length}`);
    for (const table of enabled.rows) {
      console.log(`  ${table.tablename}: RLS ${table.rowsecurity ? "ENABLED" : "DISABLED"}`);
    }
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
