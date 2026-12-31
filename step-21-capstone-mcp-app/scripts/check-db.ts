import { Pool } from "@neondatabase/serverless";

// Lists the tables in the step-21 Neon branch and their row counts, using the
// least-privilege app_connector role. Row counts are only a quick health check.
async function main() {
  console.log("Checking database contents...\n");
  // Host only, never the connection string: the URL prefix carries the role and password.
  console.log(
    "APP_DATABASE_URL host:",
    process.env.APP_DATABASE_URL ? new URL(process.env.APP_DATABASE_URL).hostname : "unset",
  );

  const pool = new Pool({ connectionString: process.env.APP_DATABASE_URL });
  const client = await pool.connect();

  try {
    const tables = await client.query<{ table_name: string }>(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);
    console.log("\nTables found:", tables.rows.map((row) => row.table_name));

    for (const { table_name: table } of tables.rows) {
      if (!/^[a-z_][a-z0-9_]*$/.test(table)) continue;
      const count = await client.query<{ count: string }>(`SELECT COUNT(*) FROM public.${table}`);
      console.log(`  ${table}: ${count.rows[0]?.count ?? "0"} rows`);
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
