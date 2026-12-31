import { Pool } from "@neondatabase/serverless";

// Uses the owner role (which can bypass RLS) to count rows in every public table. This is
// a diagnostic for checking that seeding actually wrote data; the Worker never uses the
// owner connection string.
async function main() {
  console.log("Using DATABASE_URL (owner role) to check raw data:\n");

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();

  try {
    const tables = await client.query<{ table_name: string }>(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);
    console.log(`Public tables: ${tables.rows.length}`);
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
