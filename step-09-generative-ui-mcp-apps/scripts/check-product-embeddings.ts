/**
 * Check product embedding status per organization.
 * Uses DATABASE_URL (owner role) to bypass RLS and see all products.
 */

import { Pool } from '@neondatabase/serverless';

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('❌ DATABASE_URL not set in .dev.vars');
    process.exit(1);
  }

  console.log('Checking product embeddings (using DATABASE_URL to bypass RLS)...\n');

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  try {
    // Check if products table exists
    const tableCheck = await pool.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables
        WHERE table_schema = 'public'
        AND table_name = 'products'
      ) as exists
    `);

    if (!tableCheck.rows[0].exists) {
      console.log('❌ Products table does not exist');
      return;
    }

    // Check if description_embedding column exists
    const columnCheck = await pool.query(`
      SELECT EXISTS (
        SELECT FROM information_schema.columns
        WHERE table_schema = 'public'
        AND table_name = 'products'
        AND column_name = 'description_embedding'
      ) as exists
    `);

    if (!columnCheck.rows[0].exists) {
      console.log('❌ description_embedding column does not exist on products table');
      console.log('   Run migration 0008 to add this column');
      return;
    }

    // Get embedding status per organization
    const result = await pool.query(`
      SELECT
        org_id,
        COUNT(*) as total,
        COUNT(description_embedding) as embedded,
        COUNT(*) FILTER (WHERE description_embedding IS NULL) as missing
      FROM products
      GROUP BY org_id
      ORDER BY org_id
    `);

    console.log('Product embeddings by organization:');
    console.log('');

    if (result.rows.length === 0) {
      console.log('  (no products found)');
    } else {
      result.rows.forEach(r => {
        const percent = r.total > 0 ? Math.round((r.embedded / r.total) * 100) : 0;
        console.log(`  ${r.org_id}: ${r.embedded}/${r.total} embedded (${r.missing} missing, ${percent}%)`);
      });
    }

    // Overall stats
    const total = await pool.query(`
      SELECT
        COUNT(*) as total,
        COUNT(description_embedding) as embedded,
        COUNT(*) FILTER (WHERE description_embedding IS NULL) as missing
      FROM products
    `);

    const totalPercent = total.rows[0].total > 0
      ? Math.round((total.rows[0].embedded / total.rows[0].total) * 100)
      : 0;

    console.log(`\nOverall: ${total.rows[0].embedded}/${total.rows[0].total} products embedded (${total.rows[0].missing} missing, ${totalPercent}%)`);

    // Sample of products missing embeddings
    if (parseInt(total.rows[0].missing) > 0) {
      const missing = await pool.query(`
        SELECT org_id, product_id, name, LEFT(description, 60) as description_preview
        FROM products
        WHERE description_embedding IS NULL
        ORDER BY org_id, product_id
        LIMIT 10
      `);

      console.log('\nSample products missing embeddings:');
      missing.rows.forEach(r => {
        console.log(`  ${r.org_id}: ${r.product_id} - ${r.name}`);
        console.log(`    Description: ${r.description_preview}...`);
      });

      if (parseInt(total.rows[0].missing) > 10) {
        console.log(`  ... and ${parseInt(total.rows[0].missing) - 10} more`);
      }
    }

  } finally {
    await pool.end();
  }
}

main().catch(console.error);
