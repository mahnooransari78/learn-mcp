import { Pool } from '@neondatabase/serverless';
import { readdir, readFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function migrate() {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    console.error('❌ DATABASE_URL is not set in environment');
    process.exit(1);
  }

  console.log('🔄 Starting database migration...');

  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    // Acquire advisory lock to prevent concurrent migrations
    console.log('🔒 Acquiring advisory lock...');
    await client.query('SELECT pg_advisory_lock(123456)');

    // Create migrations tracking table in public schema
    await client.query(`
      CREATE TABLE IF NOT EXISTS public._migrations (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    console.log('✅ Migrations tracking table ready');

    // Get list of applied migrations
    const appliedResult = await client.query(
      'SELECT name FROM public._migrations ORDER BY id'
    );
    const appliedMigrations = new Set(appliedResult.rows.map(r => r.name));
    console.log(`📋 ${appliedMigrations.size} migrations already applied`);

    // Read migration files from db/migrations/
    const migrationsDir = join(__dirname, '../../db/migrations');
    const files = await readdir(migrationsDir);
    const migrationFiles = files
      .filter(f => f.endsWith('.sql'))
      .sort();

    console.log(`📂 Found ${migrationFiles.length} migration files`);

    // Apply each migration
    for (const filename of migrationFiles) {
      if (appliedMigrations.has(filename)) {
        console.log(`⏭️  Skipping ${filename} (already applied)`);
        continue;
      }

      console.log(`🚀 Applying ${filename}...`);
      const filepath = join(migrationsDir, filename);
      const sql = await readFile(filepath, 'utf-8');

      // Run migration in a transaction
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO public._migrations (name) VALUES ($1)',
          [filename]
        );
        await client.query('COMMIT');
        console.log(`✅ Applied ${filename}`);
      } catch (error) {
        await client.query('ROLLBACK');
        console.error(`❌ Failed to apply ${filename}:`, error);
        throw error;
      }
    }

    console.log('✅ All migrations applied successfully');

  } finally {
    // Release advisory lock
    console.log('🔓 Releasing advisory lock...');
    await client.query('SELECT pg_advisory_unlock(123456)');
    client.release();
    await pool.end();
  }
}

migrate().catch(error => {
  console.error('❌ Migration failed:', error);
  process.exit(1);
});
