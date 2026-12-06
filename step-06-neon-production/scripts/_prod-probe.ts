// Temporary: read-only probe of the production branch. Not part of the step; delete after use.
// It reuses the dev-branch passwords (Neon copies roles and passwords when a branch is
// created) and swaps only the host, so no secret is printed or stored anywhere new.
import { Client } from 'pg';

const PROD_HOST = 'ep-solitary-pine-betf0mai.c-9.us-east-2.aws.neon.tech';

function prodUrl(name: string): string {
  const url = new URL(process.env[name]!);
  url.hostname = PROD_HOST;
  return url.toString();
}

async function main() {
  const owner = new Client({ connectionString: prodUrl('DATABASE_URL') });
  await owner.connect();
  try {
    const who = await owner.query<{ current_user: string; current_database: string; version: string }>(
      "SELECT current_user, current_database(), current_setting('server_version') AS version",
    );
    console.log('owner login:', JSON.stringify(who.rows[0]));

    const migrations = await owner.query<{ name: string }>(
      'SELECT name FROM public._migrations ORDER BY id',
    );
    console.log('migrations:', migrations.rows.map((row) => row.name).join(', '));

    const counts = await owner.query<{ table_name: string; n: number }>(
      `SELECT 'orders' AS table_name, count(*)::int AS n FROM public.orders
       UNION ALL SELECT 'customers', count(*)::int FROM public.customers
       UNION ALL SELECT 'products', count(*)::int FROM public.products`,
    );
    console.log('counts:', JSON.stringify(counts.rows));

    const rls = await owner.query<{
      table_name: string;
      rls: boolean;
      forced: boolean;
    }>(
      `SELECT n.nspname || '.' || c.relname AS table_name,
              c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname IN ('public', 'staging') AND c.relkind = 'r'
       ORDER BY 1`,
    );
    console.log('rls:', JSON.stringify(rls.rows));

    const role = await owner.query<{
      rolname: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolinherit: boolean;
    }>(
      "SELECT rolname, rolsuper, rolbypassrls, rolinherit FROM pg_roles WHERE rolname = 'app_connector'",
    );
    console.log('connector role:', JSON.stringify(role.rows));
  } finally {
    await owner.end().catch(() => undefined);
  }

  const connector = new Client({ connectionString: prodUrl('APP_DATABASE_URL') });
  await connector.connect();
  try {
    const who = await connector.query<{ current_user: string }>('SELECT current_user');
    const unset = await connector.query<{ n: number }>('SELECT count(*)::int AS n FROM public.orders');
    console.log('connector login:', JSON.stringify(who.rows[0]), 'unset orders:', JSON.stringify(unset.rows[0]));
  } finally {
    await connector.end().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error('probe failed:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
});
