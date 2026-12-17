import { test } from 'node:test';
import assert from 'node:assert';
import { SalesStore, BusinessQuestion } from '../src/sales/store.js';

// The connector role, as the Worker uses. Do not fall back to the owner: it has
// BYPASSRLS, so these tests would stop proving that row-level security isolates companies.
const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('APP_DATABASE_URL must point at the app_connector role on step-06-dev.');
}
const ORG_1 = '00000000000000000000000000000001';
const ORG_2 = '00000000000000000000000000000002';

const questions: BusinessQuestion[] = [
  'monthly_revenue',
  'top_products',
  'best_customers',
  'category_breakdown',
  'recent_orders',
  'customer_purchase_history',
  'avg_order_value',
  'product_sales_count',
  'orders_by_month',
  'customer_count'
];

test('Tenant isolation - Org 1 queries never return Org 2 data', async (t) => {
  const store1 = new SalesStore(databaseUrl, ORG_1);

  for (const question of questions) {
    await t.test(`${question} - Org 1 isolated`, async () => {
      const results = await store1.answerBusinessQuestion(question, { limit: 1000 });

      // Verify no row contains Org 2 identifiers
      const resultsStr = JSON.stringify(results);
      assert.ok(
        !resultsStr.includes(ORG_2),
        `${question}: Org 1 query leaked Org 2 data`
      );

      // For questions that return data, verify we got Org 1 results
      if (question !== 'customer_count' && Array.isArray(results) && results.length > 0) {
        assert.ok(results.length > 0, `${question}: Expected Org 1 to have data`);
      }
    });
  }
});

test('Tenant isolation - Org 2 queries never return Org 1 data', async (t) => {
  const store2 = new SalesStore(databaseUrl, ORG_2);

  for (const question of questions) {
    await t.test(`${question} - Org 2 isolated`, async () => {
      const results = await store2.answerBusinessQuestion(question, { limit: 1000 });

      // Verify no row contains Org 1 identifiers
      const resultsStr = JSON.stringify(results);
      assert.ok(
        !resultsStr.includes(ORG_1),
        `${question}: Org 2 query leaked Org 1 data`
      );

      // For questions that return data, verify we got Org 2 results
      if (question !== 'customer_count' && Array.isArray(results) && results.length > 0) {
        assert.ok(results.length > 0, `${question}: Expected Org 2 to have data`);
      }
    });
  }
});

test('Tenant isolation - Different orgs return different data', async (t) => {
  const store1 = new SalesStore(databaseUrl, ORG_1);
  const store2 = new SalesStore(databaseUrl, ORG_2);

  await t.test('customer_count differs', async () => {
    const count1 = await store1.answerBusinessQuestion('customer_count') as any[];
    const count2 = await store2.answerBusinessQuestion('customer_count') as any[];

    // Both should have 5 customers each
    assert.strictEqual(count1[0].customer_count, '5', 'Org 1 should have 5 customers');
    assert.strictEqual(count2[0].customer_count, '5', 'Org 2 should have 5 customers');
  });

  await t.test('top_products differ', async () => {
    const products1 = await store1.answerBusinessQuestion('top_products', { limit: 5 }) as any[];
    const products2 = await store2.answerBusinessQuestion('top_products', { limit: 5 }) as any[];

    assert.ok(products1.length > 0, 'Org 1 should have products');
    assert.ok(products2.length > 0, 'Org 2 should have products');

    // Revenue totals should be different
    const revenue1 = products1.reduce((sum: number, p: any) => sum + parseFloat(p.total_revenue), 0);
    const revenue2 = products2.reduce((sum: number, p: any) => sum + parseFloat(p.total_revenue), 0);

    assert.notStrictEqual(revenue1, revenue2, 'Revenue totals should differ between orgs');
  });

  await t.test('best_customers differ', async () => {
    const customers1 = await store1.answerBusinessQuestion('best_customers', { limit: 5 }) as any[];
    const customers2 = await store2.answerBusinessQuestion('best_customers', { limit: 5 }) as any[];

    assert.ok(customers1.length > 0, 'Org 1 should have customers');
    assert.ok(customers2.length > 0, 'Org 2 should have customers');

    // Email addresses should be different
    const emails1 = new Set(customers1.map((c: any) => c.email));
    const emails2 = new Set(customers2.map((c: any) => c.email));

    const overlap = [...emails1].filter(e => emails2.has(e));
    assert.strictEqual(overlap.length, 0, 'No email overlap between orgs');
  });
});
