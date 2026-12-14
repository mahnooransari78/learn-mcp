import { Pool } from '@neondatabase/serverless';
import { readdir, readFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { safeErrorMessage } from '../tools/errors';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function migrateOne(name: string, databaseUrl: string) {
  console.log(`\n🔄 Migrating ${name}...`);
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await client.query('SELECT pg_advisory_lock(123456)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS public._migrations (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const appliedResult = await client.query('SELECT name FROM public._migrations ORDER BY id');
    const appliedMigrations = new Set(appliedResult.rows.map((r: { name: string }) => r.name));
    console.log(`  📋 ${appliedMigrations.size} migrations already applied`);

    const migrationsDir = join(__dirname, '../../db/migrations');
    const files = await readdir(migrationsDir);
    const migrationFiles = files.filter((f) => f.endsWith('.sql')).sort();
    console.log(`  📂 Found ${migrationFiles.length} migration files`);

    for (const filename of migrationFiles) {
      if (appliedMigrations.has(filename)) {
        console.log(`  ⏭️  Skipping ${filename} (already applied)`);
        continue;
      }
      console.log(`  🚀 Applying ${filename}...`);
      const sql = await readFile(join(migrationsDir, filename), 'utf-8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO public._migrations (name) VALUES ($1)', [filename]);
        await client.query('COMMIT');
        console.log(`  ✅ Applied ${filename}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
    console.log(`  ✅ ${name} up to date`);
  } finally {
    await client.query('SELECT pg_advisory_unlock(123456)').catch(() => undefined);
    client.release();
    await pool.end();
  }
}

function targetsFromEnv(): Array<{ name: string; url: string }> {
  // TENANT_DATABASE_URLS format: name=url,name2=url2  (or JSON array)
  const raw = process.env.TENANT_DATABASE_URLS;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Array<{ name: string; url: string }>;
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return raw.split(',').map((entry) => {
        const idx = entry.indexOf('=');
        if (idx < 1) throw new Error(`Invalid TENANT_DATABASE_URLS entry: ${entry}`);
        return { name: entry.slice(0, idx).trim(), url: entry.slice(idx + 1).trim() };
      }).filter((t) => t.name && t.url);
    }
  }

  const targets: Array<{ name: string; url: string }> = [];
  if (process.env.DATABASE_URL) targets.push({ name: 'shared', url: process.env.DATABASE_URL });
  if (process.env.ENTERPRISE_DATABASE_URL) targets.push({ name: 'enterprise', url: process.env.ENTERPRISE_DATABASE_URL });
  return targets;
}

async function migrate() {
  const targets = targetsFromEnv();
  if (targets.length === 0) {
    console.error('❌ No database targets. Set DATABASE_URL (and optionally ENTERPRISE_DATABASE_URL) or TENANT_DATABASE_URLS.');
    process.exit(1);
  }

  console.log(`🔄 Starting migrations for ${targets.length} tenant database(s)...`);
  for (const target of targets) {
    await migrateOne(target.name, target.url);
  }
  console.log('\n✅ All tenant databases migrated successfully');
}

migrate().catch((error) => {
  // A driver error can quote the connection string. Print the redacted, bounded message,
  // never the error object with its stack and parameters.
  console.error('❌ Migration failed:', safeErrorMessage(error));
  process.exit(1);
});
