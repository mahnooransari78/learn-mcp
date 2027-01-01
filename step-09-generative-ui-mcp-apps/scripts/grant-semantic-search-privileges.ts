import { Pool } from '@neondatabase/serverless';

async function grantPrivileges(name: string, url: string) {
  const pool = new Pool({ connectionString: url });
  await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON public.policy_documents TO app_connector');
  await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON public.policy_passages TO app_connector');
  console.log(`✅ Granted privileges on ${name}`);
  await pool.end();
}

async function main() {
  await grantPrivileges('shared', process.env.DATABASE_URL!);
  await grantPrivileges('enterprise', process.env.ENTERPRISE_DATABASE_URL!);
}

main().catch(console.error);
