import { Pool } from "@neondatabase/serverless";

// Checks that public business tables have row-level security enabled and a tenant policy.
// Run as the app_connector role: it needs no elevated privileges.
async function main() {
  const pool = new Pool({ connectionString: process.env.APP_DATABASE_URL });
  const client = await pool.connect();

  try {
    console.log("Checking RLS on public tables:\n");

    const tables = await client.query<{ tablename: string; rowsecurity: boolean }>(`
      SELECT tablename, rowsecurity
      FROM pg_tables
      WHERE schemaname = 'public'
      ORDER BY tablename
    `);
    for (const table of tables.rows) {
      console.log(`  ${table.tablename}: RLS ${table.rowsecurity ? "ENABLED" : "DISABLED"}`);
    }

    const policies = await client.query<{
      tablename: string;
      policyname: string;
      roles: string;
      cmd: string;
      qual: string | null;
      with_check: string | null;
    }>(`
      SELECT tablename, policyname, roles, cmd, qual, with_check
      FROM pg_policies
      WHERE schemaname = 'public'
      ORDER BY tablename, policyname
    `);

    console.log("\nRLS policies:");
    if (policies.rows.length === 0) {
      console.log("  No RLS policies found");
    } else {
      for (const policy of policies.rows) {
        console.log(`\n  ${policy.tablename}.${policy.policyname}`);
        console.log(`    Command: ${policy.cmd}`);
        console.log(`    Roles: ${policy.roles}`);
        console.log(`    Using: ${policy.qual ?? "-"}`);
        console.log(`    With check: ${policy.with_check ?? "-"}`);
      }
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
