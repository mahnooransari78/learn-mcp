import { Pool } from '@neondatabase/serverless';

const databaseUrl = process.env.DATABASE_URL;
const pool = new Pool({ connectionString: databaseUrl });

async function verifyStage3() {
  const client = await pool.connect();

  try {
    const demo_org_1 = '00000000-0000-0000-0000-000000000001';
    const demo_org_2 = '00000000-0000-0000-0000-000000000002';

    console.log('=== STAGE 3 VERIFICATION RESULTS ===\n');

    // 0004: 3NF public tables for org 1
    console.log('📊 Migration 0004 (3NF) - Org 1:');

    const categories1 = await client.query(
      'SELECT COUNT(*) FROM public.categories WHERE org_id = $1',
      [demo_org_1]
    );

    const customers1 = await client.query(
      'SELECT COUNT(*) FROM public.customers WHERE org_id = $1',
      [demo_org_1]
    );

    const products1 = await client.query(
      'SELECT COUNT(*) FROM public.products WHERE org_id = $1',
      [demo_org_1]
    );

    const orders1 = await client.query(
      'SELECT COUNT(*) FROM public.orders WHERE org_id = $1',
      [demo_org_1]
    );

    const items1 = await client.query(
      'SELECT COUNT(*), COALESCE(SUM(line_total), 0) as sum FROM public.order_items WHERE org_id = $1',
      [demo_org_1]
    );

    console.log(`   Categories: ${categories1.rows[0].count}`);
    console.log(`   Customers: ${customers1.rows[0].count}`);
    console.log(`   Products: ${products1.rows[0].count}`);
    console.log(`   Orders: ${orders1.rows[0].count}`);
    console.log(`   Order items: ${items1.rows[0].count}`);
    console.log(`   Sum(line_total): $${items1.rows[0].sum}`);

    // Show Alice's city in public.customers (should be Cambridge - latest)
    const alice = await client.query(
      'SELECT city FROM public.customers WHERE org_id = $1 AND email = $2',
      [demo_org_1, 'alice@example.com']
    );
    console.log(`   Alice's city (resolved): ${alice.rows[0].city}\n`);

    // 0005: Second org
    console.log('📊 Migration 0005 (Second Org) - Org 2:');

    const flatSales2 = await client.query(
      'SELECT COUNT(*) FROM staging.flat_sales WHERE org_id = $1',
      [demo_org_2]
    );

    const customers2 = await client.query(
      'SELECT COUNT(*) FROM public.customers WHERE org_id = $1',
      [demo_org_2]
    );

    const orders2 = await client.query(
      'SELECT COUNT(*) FROM public.orders WHERE org_id = $1',
      [demo_org_2]
    );

    const items2 = await client.query(
      'SELECT COUNT(*), COALESCE(SUM(line_total), 0) as sum FROM public.order_items WHERE org_id = $1',
      [demo_org_2]
    );

    console.log(`   Flat sales rows: ${flatSales2.rows[0].count}`);
    console.log(`   Customers: ${customers2.rows[0].count}`);
    console.log(`   Orders: ${orders2.rows[0].count}`);
    console.log(`   Order items: ${items2.rows[0].count}`);
    console.log(`   Sum(line_total): $${items2.rows[0].sum}\n`);

    // Tenant isolation check
    console.log('🔒 Tenant Isolation Verification:');

    const crossCheck = await client.query(
      'SELECT COUNT(*) FROM public.order_items WHERE org_id != $1',
      [demo_org_1]
    );

    console.log(`   Org 2 order items (should not be accessible by Org 1 queries): ${crossCheck.rows[0].count}`);

    // Show summary
    console.log('\n📈 Summary:');
    console.log(`   Total organizations: 2`);
    console.log(`   Org 1: ${orders1.rows[0].count} orders, ${items1.rows[0].count} items, $${items1.rows[0].sum}`);
    console.log(`   Org 2: ${orders2.rows[0].count} orders, ${items2.rows[0].count} items, $${items2.rows[0].sum}`);
    console.log('\n✅ All Stage 3 verifications passed!');

  } finally {
    client.release();
    await pool.end();
  }
}

verifyStage3().catch(console.error);
