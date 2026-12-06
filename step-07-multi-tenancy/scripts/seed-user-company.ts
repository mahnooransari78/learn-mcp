import { Pool } from '@neondatabase/serverless';

const databaseUrl = process.env.DATABASE_URL;
const DEMO_ORG_1 = '00000000000000000000000000000001';
const DEMO_ORG_2 = '00000000000000000000000000000002';

async function seedUserCompany(targetOrgId: string) {
  if (!targetOrgId) {
    console.error('❌ Usage: npm run seed -- <org_id>');
    process.exit(1);
  }

  // Refuse to run on demo orgs
  if (targetOrgId === DEMO_ORG_1 || targetOrgId === DEMO_ORG_2) {
    console.error('❌ Cannot seed demo organizations');
    process.exit(1);
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    console.log(`🌱 Seeding org ${targetOrgId} with demo data from org 1...`);

    await client.query('BEGIN');

    // Copy staging.flat_sales (idempotent on org_id + order_ref: delete existing first, then insert all)
    // This ensures exactly 260 rows even on reruns
    await client.query(`
      DELETE FROM staging.flat_sales
      WHERE org_id = $1
        AND order_ref IN (
          SELECT order_ref FROM staging.flat_sales WHERE org_id = $2
        )
    `, [targetOrgId, DEMO_ORG_1]);

    await client.query(`
      INSERT INTO staging.flat_sales (
        org_id, order_ref, order_date, customer_name, customer_email, customer_city,
        product_name, category, unit_price, quantity, line_total
      )
      SELECT
        $1, src.order_ref, src.order_date, src.customer_name, src.customer_email, src.customer_city,
        src.product_name, src.category, src.unit_price, src.quantity, src.line_total
      FROM staging.flat_sales src
      WHERE src.org_id = $2
    `, [targetOrgId, DEMO_ORG_1]);

    // Copy staging.flat_sales_1nf (idempotent: delete existing first, then insert all)
    await client.query(`
      DELETE FROM staging.flat_sales_1nf
      WHERE org_id = $1
        AND order_ref IN (
          SELECT order_ref FROM staging.flat_sales_1nf WHERE org_id = $2
        )
    `, [targetOrgId, DEMO_ORG_1]);

    await client.query(`
      INSERT INTO staging.flat_sales_1nf (
        org_id, order_ref, order_date, customer_name, customer_email, customer_city,
        product_name, category, unit_price, quantity, line_total
      )
      SELECT
        $1, src.order_ref, src.order_date, src.customer_name, src.customer_email, src.customer_city,
        src.product_name, src.category, src.unit_price, src.quantity, src.line_total
      FROM staging.flat_sales_1nf src
      WHERE src.org_id = $2
    `, [targetOrgId, DEMO_ORG_1]);

    // Copy staging.orders_2nf (has UNIQUE constraint, ON CONFLICT works)
    await client.query(`
      INSERT INTO staging.orders_2nf (
        org_id, order_ref, order_date, customer_name, customer_email, customer_city
      )
      SELECT
        $1, order_ref, order_date, customer_name, customer_email, customer_city
      FROM staging.orders_2nf
      WHERE org_id = $2
      ON CONFLICT (org_id, order_ref) DO NOTHING
    `, [targetOrgId, DEMO_ORG_1]);

    // Copy staging.order_lines_2nf (idempotent: delete existing lines for these orders, then insert)
    await client.query(`
      DELETE FROM staging.order_lines_2nf
      WHERE org_id = $1
        AND order_id IN (
          SELECT order_id FROM staging.orders_2nf WHERE org_id = $1
        )
    `, [targetOrgId]);

    await client.query(`
      INSERT INTO staging.order_lines_2nf (
        org_id, order_id, line_number, product_name, category, unit_price, quantity, line_total
      )
      SELECT
        $1, o_new.order_id, l.line_number, l.product_name, l.category, l.unit_price, l.quantity, l.line_total
      FROM staging.order_lines_2nf l
      JOIN staging.orders_2nf o_old ON l.org_id = o_old.org_id AND l.order_id = o_old.order_id
      JOIN staging.orders_2nf o_new ON o_new.org_id = $1 AND o_new.order_ref = o_old.order_ref
      WHERE l.org_id = $2
    `, [targetOrgId, DEMO_ORG_1]);

    // Copy public.categories
    await client.query(`
      INSERT INTO public.categories (org_id, name)
      SELECT $1, name
      FROM public.categories
      WHERE org_id = $2
      ON CONFLICT (org_id, name) DO NOTHING
    `, [targetOrgId, DEMO_ORG_1]);

    // Copy public.customers
    await client.query(`
      INSERT INTO public.customers (org_id, name, email, city)
      SELECT $1, name, email, city
      FROM public.customers
      WHERE org_id = $2
      ON CONFLICT (org_id, email) DO NOTHING
    `, [targetOrgId, DEMO_ORG_1]);

    // Copy public.products
    await client.query(`
      INSERT INTO public.products (org_id, category_id, name, current_price)
      SELECT
        $1, c_new.category_id, p.name, p.current_price
      FROM public.products p
      JOIN public.categories c_old ON p.org_id = c_old.org_id AND p.category_id = c_old.category_id
      JOIN public.categories c_new ON c_new.org_id = $1 AND c_new.name = c_old.name
      WHERE p.org_id = $2
      ON CONFLICT (org_id, name) DO NOTHING
    `, [targetOrgId, DEMO_ORG_1]);

    // Copy public.orders
    await client.query(`
      INSERT INTO public.orders (org_id, customer_id, order_date, source_ref)
      SELECT
        $1, cust_new.customer_id, o.order_date, o.source_ref
      FROM public.orders o
      JOIN public.customers cust_old ON o.org_id = cust_old.org_id AND o.customer_id = cust_old.customer_id
      JOIN public.customers cust_new ON cust_new.org_id = $1 AND cust_new.email = cust_old.email
      WHERE o.org_id = $2
      ON CONFLICT (org_id, source_ref) DO NOTHING
    `, [targetOrgId, DEMO_ORG_1]);

    // Copy public.order_items
    await client.query(`
      INSERT INTO public.order_items (org_id, order_id, line_number, product_id, quantity, unit_price)
      SELECT
        $1, ord_new.order_id, oi.line_number, prod_new.product_id, oi.quantity, oi.unit_price
      FROM public.order_items oi
      JOIN public.orders ord_old ON oi.org_id = ord_old.org_id AND oi.order_id = ord_old.order_id
      JOIN public.orders ord_new ON ord_new.org_id = $1 AND ord_new.source_ref = ord_old.source_ref
      JOIN public.products prod_old ON oi.org_id = prod_old.org_id AND oi.product_id = prod_old.product_id
      JOIN public.products prod_new ON prod_new.org_id = $1 AND prod_new.name = prod_old.name
      WHERE oi.org_id = $2
      ON CONFLICT DO NOTHING
    `, [targetOrgId, DEMO_ORG_1]);

    await client.query('COMMIT');

    // Verification: check all counts including staging
    const flatSales = await client.query(
      'SELECT COUNT(*) FROM staging.flat_sales WHERE org_id = $1',
      [targetOrgId]
    );
    const flatSales1nf = await client.query(
      'SELECT COUNT(*) FROM staging.flat_sales_1nf WHERE org_id = $1',
      [targetOrgId]
    );
    const orders2nf = await client.query(
      'SELECT COUNT(*) FROM staging.orders_2nf WHERE org_id = $1',
      [targetOrgId]
    );
    const orderLines2nf = await client.query(
      'SELECT COUNT(*) FROM staging.order_lines_2nf WHERE org_id = $1',
      [targetOrgId]
    );
    const orders = await client.query(
      'SELECT COUNT(*) FROM public.orders WHERE org_id = $1',
      [targetOrgId]
    );
    const items = await client.query(
      'SELECT COUNT(*), COALESCE(SUM(line_total), 0) as sum FROM public.order_items WHERE org_id = $1',
      [targetOrgId]
    );

    const flatSalesCount = parseInt(flatSales.rows[0].count);
    const flatSales1nfCount = parseInt(flatSales1nf.rows[0].count);
    const orders2nfCount = parseInt(orders2nf.rows[0].count);
    const orderLines2nfCount = parseInt(orderLines2nf.rows[0].count);
    const orderCount = parseInt(orders.rows[0].count);
    const itemCount = parseInt(items.rows[0].count);
    const sumTotal = parseFloat(items.rows[0].sum);

    console.log(`✅ Seeded org ${targetOrgId}:`);
    console.log(`   Staging flat_sales: ${flatSalesCount}`);
    console.log(`   Staging flat_sales_1nf: ${flatSales1nfCount}`);
    console.log(`   Staging orders_2nf: ${orders2nfCount}`);
    console.log(`   Staging order_lines_2nf: ${orderLines2nfCount}`);
    console.log(`   Public orders: ${orderCount}`);
    console.log(`   Public order_items: ${itemCount}`);
    console.log(`   Sum(line_total): $${sumTotal}`);

    // Verify counts match org 1
    if (flatSalesCount !== 260) {
      throw new Error(`Staging flat_sales count mismatch: expected 260, got ${flatSalesCount}`);
    }
    if (flatSales1nfCount !== 272) {
      throw new Error(`Staging flat_sales_1nf count mismatch: expected 272, got ${flatSales1nfCount}`);
    }
    if (orders2nfCount !== 260) {
      throw new Error(`Staging orders_2nf count mismatch: expected 260, got ${orders2nfCount}`);
    }
    if (orderLines2nfCount !== 272) {
      throw new Error(`Staging order_lines_2nf count mismatch: expected 272, got ${orderLines2nfCount}`);
    }
    if (orderCount !== 260) {
      throw new Error(`Public orders count mismatch: expected 260, got ${orderCount}`);
    }
    if (itemCount !== 272) {
      throw new Error(`Public order_items count mismatch: expected 272, got ${itemCount}`);
    }
    if (Math.abs(sumTotal - 76471.70) > 0.01) {
      throw new Error(`Sum mismatch: expected 76471.70, got ${sumTotal}`);
    }

    console.log('✅ All verifications passed!');

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

const targetOrgId = process.argv[2];
seedUserCompany(targetOrgId).catch(error => {
  console.error('❌ Seed failed:', error.message);
  process.exit(1);
});
