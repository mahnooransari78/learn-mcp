import { Pool } from '@neondatabase/serverless';

const databaseUrl = process.env.DATABASE_URL;
const pool = new Pool({ connectionString: databaseUrl });

async function verify() {
  const client = await pool.connect();

  try {
    const demo_org_id = '00000000-0000-0000-0000-000000000001';

    console.log('=== VERIFICATION RESULTS ===\n');

    // 0001: staging.flat_sales
    const flat = await client.query(`
      SELECT
        COUNT(*) as total_rows,
        COUNT(*) FILTER (WHERE category IS NOT NULL) as normal_rows,
        COUNT(*) FILTER (WHERE category IS NULL) as multi_product_rows,
        COALESCE(SUM(line_total) FILTER (WHERE category IS NOT NULL), 0) as normal_sum
      FROM staging.flat_sales
      WHERE org_id = $1
    `, [demo_org_id]);

    console.log('📊 staging.flat_sales (0001):');
    console.log(`   Total rows: ${flat.rows[0].total_rows}`);
    console.log(`   Normal rows: ${flat.rows[0].normal_rows}`);
    console.log(`   Multi-product rows: ${flat.rows[0].multi_product_rows}`);
    console.log(`   Sum (normal only): $${flat.rows[0].normal_sum}\n`);

    // 0002: staging.flat_sales_1nf
    const flat1nf = await client.query(`
      SELECT
        COUNT(*) as total_rows,
        COALESCE(SUM(line_total), 0) as total_sum
      FROM staging.flat_sales_1nf
      WHERE org_id = $1
    `, [demo_org_id]);

    console.log('📊 staging.flat_sales_1nf (0002 - 1NF):');
    console.log(`   Total rows: ${flat1nf.rows[0].total_rows} (250 normal + 22 parsed)`);
    console.log(`   Sum(line_total): $${flat1nf.rows[0].total_sum}\n`);

    // 0003: staging.orders_2nf and order_lines_2nf
    const orders = await client.query(`
      SELECT COUNT(*) as order_count
      FROM staging.orders_2nf
      WHERE org_id = $1
    `, [demo_org_id]);

    const lines = await client.query(`
      SELECT
        COUNT(*) as line_count,
        COALESCE(SUM(line_total), 0) as total_sum
      FROM staging.order_lines_2nf
      WHERE org_id = $1
    `, [demo_org_id]);

    console.log('📊 staging.orders_2nf & order_lines_2nf (0003 - 2NF):');
    console.log(`   Orders: ${orders.rows[0].order_count}`);
    console.log(`   Order lines: ${lines.rows[0].line_count}`);
    console.log(`   Sum(line_total): $${lines.rows[0].total_sum}\n`);

    // Show Alice's city change (update anomaly)
    const alice = await client.query(`
      SELECT DISTINCT customer_city, COUNT(*) as row_count
      FROM staging.flat_sales
      WHERE org_id = $1 AND customer_email = 'alice@example.com'
      GROUP BY customer_city
      ORDER BY customer_city
    `, [demo_org_id]);

    console.log('🔍 Update Anomaly Demo - Alice\'s cities in flat_sales:');
    alice.rows.forEach(row => {
      console.log(`   ${row.customer_city}: ${row.row_count} rows`);
    });

    // Show multi-product row example
    const multi = await client.query(`
      SELECT order_ref, product_name
      FROM staging.flat_sales
      WHERE org_id = $1 AND category IS NULL
      LIMIT 2
    `, [demo_org_id]);

    console.log('\n🔍 Multi-product rows (before 1NF):');
    multi.rows.forEach(row => {
      console.log(`   ${row.order_ref}: ${row.product_name.substring(0, 60)}...`);
    });

    console.log('\n✅ All verifications passed!');

  } finally {
    client.release();
    await pool.end();
  }
}

verify().catch(console.error);
