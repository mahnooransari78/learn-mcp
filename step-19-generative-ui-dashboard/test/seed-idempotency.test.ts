import { test } from 'node:test';
import assert from 'node:assert';
import { Pool } from '@neondatabase/serverless';

const databaseUrl = process.env.DATABASE_URL!;
const THROWAWAY_ORG = '99999999999999999999999999999999';

test('Seed script idempotency - running twice produces no duplicates', async () => {
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    // Clean up throwaway org first
    await client.query('BEGIN');
    await client.query('DELETE FROM public.order_items WHERE org_id = $1', [THROWAWAY_ORG]);
    await client.query('DELETE FROM public.orders WHERE org_id = $1', [THROWAWAY_ORG]);
    await client.query('DELETE FROM public.products WHERE org_id = $1', [THROWAWAY_ORG]);
    await client.query('DELETE FROM public.customers WHERE org_id = $1', [THROWAWAY_ORG]);
    await client.query('DELETE FROM public.categories WHERE org_id = $1', [THROWAWAY_ORG]);
    await client.query('DELETE FROM staging.order_lines_2nf WHERE org_id = $1', [THROWAWAY_ORG]);
    await client.query('DELETE FROM staging.orders_2nf WHERE org_id = $1', [THROWAWAY_ORG]);
    await client.query('DELETE FROM staging.flat_sales_1nf WHERE org_id = $1', [THROWAWAY_ORG]);
    await client.query('DELETE FROM staging.flat_sales WHERE org_id = $1', [THROWAWAY_ORG]);
    await client.query('COMMIT');

    // Import the seed function and run it
    const { execSync } = await import('child_process');

    // First seed
    execSync(`npx tsx --env-file=.dev.vars scripts/seed-user-company.ts ${THROWAWAY_ORG}`, {
      cwd: process.cwd(),
      stdio: 'inherit'
    });

    // Check counts after first seed
    const counts1 = await client.query(`
      SELECT
        (SELECT COUNT(*) FROM staging.flat_sales WHERE org_id = $1) as flat_sales,
        (SELECT COUNT(*) FROM staging.flat_sales_1nf WHERE org_id = $1) as flat_sales_1nf,
        (SELECT COUNT(*) FROM staging.orders_2nf WHERE org_id = $1) as orders_2nf,
        (SELECT COUNT(*) FROM staging.order_lines_2nf WHERE org_id = $1) as order_lines_2nf,
        (SELECT COUNT(*) FROM public.orders WHERE org_id = $1) as orders,
        (SELECT COUNT(*) FROM public.order_items WHERE org_id = $1) as items
    `, [THROWAWAY_ORG]);

    const flatSales1 = parseInt(counts1.rows[0].flat_sales);
    const flatSales1nf1 = parseInt(counts1.rows[0].flat_sales_1nf);
    const orders2nf1 = parseInt(counts1.rows[0].orders_2nf);
    const orderLines2nf1 = parseInt(counts1.rows[0].order_lines_2nf);
    const orders1 = parseInt(counts1.rows[0].orders);
    const items1 = parseInt(counts1.rows[0].items);

    // The seed must produce rows. We do not hard-code the totals: the source demo org
    // is shared and tests can add rows to it, so the exact counts are not fixed. The
    // idempotency guarantee is that a second run does not change the first run's counts.
    assert.ok(flatSales1 > 0, 'First seed: staging.flat_sales should have rows');
    assert.ok(flatSales1nf1 > 0, 'First seed: staging.flat_sales_1nf should have rows');
    assert.ok(orders2nf1 > 0, 'First seed: staging.orders_2nf should have rows');
    assert.ok(orderLines2nf1 > 0, 'First seed: staging.order_lines_2nf should have rows');
    assert.ok(orders1 > 0, 'First seed: public.orders should have rows');
    assert.ok(items1 > 0, 'First seed: public.order_items should have rows');

    // Second seed (idempotency test)
    execSync(`npx tsx --env-file=.dev.vars scripts/seed-user-company.ts ${THROWAWAY_ORG}`, {
      cwd: process.cwd(),
      stdio: 'inherit'
    });

    // Check counts after second seed
    const counts2 = await client.query(`
      SELECT
        (SELECT COUNT(*) FROM staging.flat_sales WHERE org_id = $1) as flat_sales,
        (SELECT COUNT(*) FROM staging.flat_sales_1nf WHERE org_id = $1) as flat_sales_1nf,
        (SELECT COUNT(*) FROM staging.orders_2nf WHERE org_id = $1) as orders_2nf,
        (SELECT COUNT(*) FROM staging.order_lines_2nf WHERE org_id = $1) as order_lines_2nf,
        (SELECT COUNT(*) FROM public.orders WHERE org_id = $1) as orders,
        (SELECT COUNT(*) FROM public.order_items WHERE org_id = $1) as items
    `, [THROWAWAY_ORG]);

    const flatSales2 = parseInt(counts2.rows[0].flat_sales);
    const flatSales1nf2 = parseInt(counts2.rows[0].flat_sales_1nf);
    const orders2nf2 = parseInt(counts2.rows[0].orders_2nf);
    const orderLines2nf2 = parseInt(counts2.rows[0].order_lines_2nf);
    const orders2 = parseInt(counts2.rows[0].orders);
    const items2 = parseInt(counts2.rows[0].items);

    assert.strictEqual(flatSales2, flatSales1, 'Second seed: staging.flat_sales must not gain rows');
    assert.strictEqual(flatSales1nf2, flatSales1nf1, 'Second seed: staging.flat_sales_1nf must not gain rows');
    assert.strictEqual(orders2nf2, orders2nf1, 'Second seed: staging.orders_2nf must not gain rows');
    assert.strictEqual(orderLines2nf2, orderLines2nf1, 'Second seed: staging.order_lines_2nf must not gain rows');
    assert.strictEqual(orders2, orders1, 'Second seed: public.orders must not gain rows');
    assert.strictEqual(items2, items1, 'Second seed: public.order_items must not gain rows');

    console.log('✅ Idempotency verified: all staging and public tables have correct counts after second seed');

  } finally {
    client.release();
    await pool.end();
  }
});
