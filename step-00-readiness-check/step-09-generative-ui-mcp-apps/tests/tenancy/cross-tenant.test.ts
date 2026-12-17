import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { SalesStore } from '../../src/sales/store.js';
import { parseRole, resolveIdentity, tenantKey, tenantObjectName } from '../../src/tenant.js';
import type { Directory, Identity } from '../../src/tenant.js';

// -----------------------------------------------------------------------------
// Step 07 cross-tenant isolation suite (runs with `npm test`).
//
// Two companies:
// - SHARED_ORG_A / SHARED_ORG_B: shared-tier companies on the shared Neon DB/branch (RLS).
// - DEDICATED_ORG: enterprise-tier company on its own dedicated Neon DB/branch (separate DB).
//
// All DB access uses APP_DATABASE_URL / ENTERPRISE_APP_DATABASE_URL (app_connector role,
// NO BYPASSRLS). Never the owner role.
// -----------------------------------------------------------------------------

const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('APP_DATABASE_URL must point at the app_connector role (step-07 shared branch). Never use the owner role.');
}
const enterpriseDatabaseUrl = process.env.ENTERPRISE_APP_DATABASE_URL;
if (!enterpriseDatabaseUrl) {
  throw new Error('ENTERPRISE_APP_DATABASE_URL must point at the app_connector role (step-07-enterprise dedicated branch).');
}

const SHARED_ORG_A = '00000000000000000000000000000001'; // seeded shared tier
const SHARED_ORG_B = '00000000000000000000000000000002'; // seeded shared tier
const DEDICATED_ORG = randomUUID().replace(/-/g, '').slice(0, 32); // dedicated/enterprise tier

const dbShared = new Client({ connectionString: databaseUrl });
const dbDedicated = new Client({ connectionString: enterpriseDatabaseUrl });
await dbShared.connect();
await dbDedicated.connect();

async function withTenant<T>(client: Client, orgId: string, fn: () => Promise<T>): Promise<T> {
  await client.query('BEGIN');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  try {
    const result = await fn();
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  }
}

let dedicated: { customerId: string; productId: string; orderId: string; sourceRef: string };

test('setup: dedicated (enterprise) tenant exists on its own DB', async () => {
  dedicated = await withTenant(dbDedicated, DEDICATED_ORG, async () => {
    const cat = (await dbDedicated.query(`INSERT INTO public.categories (org_id,name) VALUES ($1,'EnterpriseCat') RETURNING category_id::text AS id`, [DEDICATED_ORG])).rows[0] as { id: string };
    const cust = (await dbDedicated.query(`INSERT INTO public.customers (org_id,name,email,city) VALUES ($1,'Ent Buyer','ent@example.com','Riyadh') RETURNING customer_id::text AS id`, [DEDICATED_ORG])).rows[0] as { id: string };
    const prod = (await dbDedicated.query(`INSERT INTO public.products (org_id,name,category_id,current_price,description) VALUES ($1,'Ent Widget',$2,99.99,'Ent Widget - EnterpriseCat product') RETURNING product_id::text AS id`, [DEDICATED_ORG, cat.id])).rows[0] as { id: string };
    const sourceRef = `ent-${randomUUID().slice(0, 8)}`;
    const order = (await dbDedicated.query(`INSERT INTO public.orders (org_id,customer_id,order_date,source_ref) VALUES ($1,$2,'2026-12-06',$3) RETURNING order_id::text AS id`, [DEDICATED_ORG, cust.id, sourceRef])).rows[0] as { id: string };
    await dbDedicated.query(`INSERT INTO public.order_items (org_id,order_id,product_id,quantity,unit_price,line_number) VALUES ($1,$2,$3,2,99.99,1)`, [DEDICATED_ORG, order.id, prod.id]);
    await dbDedicated.query(`INSERT INTO public.company_settings (org_id,currency,fiscal_year_start_month,sales_threshold) VALUES ($1,'SAR',1,500) ON CONFLICT (org_id) DO NOTHING`, [DEDICATED_ORG]);
    return { customerId: cust.id, productId: prod.id, orderId: order.id, sourceRef };
  });
  assert.ok(dedicated.orderId);
  const aOnShared = await new SalesStore(databaseUrl, SHARED_ORG_A).listOrders({ limit: 5 });
  assert.equal(aOnShared.orders.some((o) => o.order_id === dedicated.orderId), false);
});

after(async () => {
  try {
    await withTenant(dbDedicated, DEDICATED_ORG, async () => {
      await dbDedicated.query('DELETE FROM public.order_items WHERE org_id=$1', [DEDICATED_ORG]);
      await dbDedicated.query('DELETE FROM public.orders WHERE org_id=$1', [DEDICATED_ORG]);
      await dbDedicated.query('DELETE FROM public.products WHERE org_id=$1', [DEDICATED_ORG]);
      await dbDedicated.query('DELETE FROM public.categories WHERE org_id=$1', [DEDICATED_ORG]);
      await dbDedicated.query('DELETE FROM public.customers WHERE org_id=$1', [DEDICATED_ORG]);
      await dbDedicated.query('DELETE FROM public.company_settings WHERE org_id=$1', [DEDICATED_ORG]);
    });
  } catch { /* best-effort cleanup */ }
  await dbShared.end().catch(() => undefined);
  await dbDedicated.end().catch(() => undefined);
});

function assertNoLeak(value: unknown, forbidden: string[], label: string) {
  const text = JSON.stringify(value);
  for (const needle of forbidden) {
    if (!needle || needle.length < 6) continue;
    assert.equal(text.includes(needle), false, `${label} leaked ${needle}`);
  }
}

// ---------- EVERY TOOL (data tools) is exercised as company A against company B ----------
const READ_TOOLS: Array<{ name: string; run: (store: SalesStore) => Promise<unknown> }> = [
  { name: 'describe_schema', run: (s) => s.describeSchema() },
  { name: 'answer_business_question (monthly_revenue)', run: (s) => s.answerBusinessQuestion('monthly_revenue') },
  { name: 'answer_business_question (top_products)', run: (s) => s.answerBusinessQuestion('top_products', { limit: 10 }) },
  { name: 'answer_business_question (best_customers)', run: (s) => s.answerBusinessQuestion('best_customers', { limit: 10 }) },
  { name: 'answer_business_question (category_breakdown)', run: (s) => s.answerBusinessQuestion('category_breakdown') },
  { name: 'answer_business_question (recent_orders)', run: (s) => s.answerBusinessQuestion('recent_orders', { limit: 10 }) },
  { name: 'answer_business_question (customer_purchase_history)', run: (s) => s.answerBusinessQuestion('customer_purchase_history', { limit: 10 }) },
  { name: 'answer_business_question (avg_order_value)', run: (s) => s.answerBusinessQuestion('avg_order_value') },
  { name: 'answer_business_question (product_sales_count)', run: (s) => s.answerBusinessQuestion('product_sales_count', { limit: 10 }) },
  { name: 'answer_business_question (orders_by_month)', run: (s) => s.answerBusinessQuestion('orders_by_month') },
  { name: 'answer_business_question (customer_count)', run: (s) => s.answerBusinessQuestion('customer_count') },
  { name: 'get_sales_summary (month)', run: (s) => s.getSalesSummary('month', { limit: 12 }) },
  { name: 'get_sales_summary (product)', run: (s) => s.getSalesSummary('product', { limit: 20 }) },
  { name: 'get_sales_summary (customer)', run: (s) => s.getSalesSummary('customer', { limit: 20 }) },
  { name: 'list_orders', run: (s) => s.listOrders({ limit: 100 }) },
  // The new-order form widget's data path: it returns customers and products, so it
  // must be as tenant-scoped as the tools it feeds.
  { name: 'show_order_form (form options)', run: (s) => s.getOrderFormOptions() },
];

test('company A cannot reach company B data through every read tool (shared tier)', async () => {
  const storeA = new SalesStore(databaseUrl, SHARED_ORG_A);
  const storeB = new SalesStore(databaseUrl, SHARED_ORG_B);
  const bOrders = await storeB.listOrders({ limit: 100 });
  const bCustomers = await storeB.answerBusinessQuestion('best_customers', { limit: 100 }) as Array<Record<string, unknown>>;
  const bProducts = await storeB.answerBusinessQuestion('product_sales_count', { limit: 100 }) as Array<Record<string, unknown>>;
  const forbidden = [
    SHARED_ORG_B,
    ...bOrders.orders.map((o) => o.order_id),
    ...bOrders.orders.map((o) => o.customer_id),
    ...bOrders.orders.map((o) => o.source_ref),
    ...bCustomers.map((c) => String(c.customer_id ?? '')),
    ...bCustomers.map((c) => String(c.email ?? '')),
    ...bProducts.map((p) => String(p.product_id ?? '')),
  ];
  for (const tcase of READ_TOOLS) {
    const result = await tcase.run(storeA);
    assertNoLeak(result, forbidden, `tool ${tcase.name} as company A`);
  }
});

test('company A cannot reach company B via get_sales_summary filters (guessed B IDs)', async () => {
  const storeA = new SalesStore(databaseUrl, SHARED_ORG_A);
  const storeB = new SalesStore(databaseUrl, SHARED_ORG_B);
  const bCustomer = ((await storeB.answerBusinessQuestion('best_customers', { limit: 1 })) as any[])[0];
  const bProduct = ((await storeB.answerBusinessQuestion('product_sales_count', { limit: 1 })) as any[])[0];
  const byCustomer = await storeA.getSalesSummary('customer', { limit: 100 });
  assert.equal((byCustomer.rows as any[]).some((r) => r.customer_id === bCustomer.customer_id || r.email === bCustomer.email), false, 'A summary-by-customer must not include B customer');
  const byProduct = await storeA.getSalesSummary('product', { limit: 100 });
  assert.equal((byProduct.rows as any[]).some((r) => r.product_id === bProduct.product_id), false, 'A summary-by-product must not include B product');
});

test('company A cannot reach company B via list_orders filters (guessed B IDs) or direct order/resource id', async () => {
  const storeA = new SalesStore(databaseUrl, SHARED_ORG_A);
  const storeB = new SalesStore(databaseUrl, SHARED_ORG_B);
  const bOrder = (await storeB.listOrders({ limit: 1 })).orders[0];
  const bCustomer = ((await storeB.answerBusinessQuestion('best_customers', { limit: 1 })) as any[])[0];
  const bProduct = ((await storeB.answerBusinessQuestion('product_sales_count', { limit: 1 })) as any[])[0];

  const byCustomer = await storeA.listOrders({ customer_id: bCustomer.customer_id, limit: 10 });
  assert.equal(byCustomer.orders.length, 0, 'guessed B customer_id must return nothing to A');
  const byProduct = await storeA.listOrders({ product_id: bProduct.product_id, limit: 10 });
  for (const o of byProduct.orders) assert.notEqual(o.order_id, bOrder.order_id, 'A must not list B order');

  const direct = await withTenant(dbShared, SHARED_ORG_A, () => dbShared.query('SELECT order_id::text AS id FROM public.orders WHERE order_id = $1', [bOrder.order_id]));
  assert.equal(direct.rows.length, 0, 'guessed B order/resource id must not resolve for A');
});

test('write tool (create_order) cannot write into company B / use B customer or product', async () => {
  const storeA = new SalesStore(databaseUrl, SHARED_ORG_A);
  const storeB = new SalesStore(databaseUrl, SHARED_ORG_B);
  const bCustomer = ((await storeB.answerBusinessQuestion('best_customers', { limit: 1 })) as any[])[0];
  const bProduct = ((await storeB.answerBusinessQuestion('product_sales_count', { limit: 1 })) as any[])[0];
  await assert.rejects(
    () => storeA.createOrder({
      source_ref: `x-${randomUUID().slice(0, 8)}`,
      customer_id: bCustomer.customer_id,
      order_date: '2026-12-06',
      items: [{ product_id: bProduct.product_id, quantity: 1 }],
    }),
    (err: unknown) => err instanceof Error && (err.name === 'OrderValidationError' || err.message.includes('does not belong')),
    'A must not create an order referencing B customer/product',
  );
  const bCount = await withTenant(dbShared, SHARED_ORG_B, () => dbShared.query("SELECT count(*)::int AS n FROM public.orders"));
  const aCount = await withTenant(dbShared, SHARED_ORG_A, () => dbShared.query("SELECT count(*)::int AS n FROM public.orders"));
  assert.ok((bCount.rows[0] as any).n > 0);
  assert.ok((aCount.rows[0] as any).n > 0);
});


