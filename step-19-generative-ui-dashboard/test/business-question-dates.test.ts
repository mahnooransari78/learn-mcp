import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SalesStore } from '../src/sales/store.js';

// category_breakdown, customer_purchase_history and avg_order_value used to ignore
// start_date and end_date. A range in the seeded months (migration 0001 covers January to
// October 2024) must match list_orders for the same dates and drop the older orders; an
// empty range must return nothing (or a zero count).
const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('APP_DATABASE_URL must point at the app_connector role on step-19.');
}
const ORG_1 = '00000000000000000000000000000001';
const START = '2024-03-01';
const END = '2024-03-31';

async function marchOrders(store: SalesStore) {
  const page = await store.listOrders({ start_date: START, end_date: END, limit: 100 });
  assert.ok(page.orders.length > 0, 'expected at least one seeded order in March 2024');
  assert.equal(page.has_more, false, 'March fixture must fit in one page');
  const total = page.orders.reduce((sum, order) => sum + Number(order.total), 0);
  return { orders: page.orders, total };
}

test('category_breakdown applies start_date and end_date', async () => {
  const store = new SalesStore(databaseUrl, ORG_1);
  const { orders, total } = await marchOrders(store);

  const rows = (await store.answerBusinessQuestion('category_breakdown', {
    start_date: START,
    end_date: END,
    limit: 1000,
  })) as Array<{ category: string; order_count: number; revenue: string }>;

  assert.ok(rows.length > 0, 'expected categories in March 2024');
  const revenue = rows.reduce((sum, row) => sum + Number(row.revenue), 0);
  assert.ok(
    Math.abs(revenue - total) < 0.01,
    `category revenue ${revenue} should equal the ${orders.length} March order totals (${total})`,
  );

  const empty = await store.answerBusinessQuestion('category_breakdown', {
    start_date: '1999-01-01',
    end_date: '1999-12-31',
    limit: 1000,
  });
  assert.deepEqual(empty, []);
});

test('customer_purchase_history applies start_date and end_date', async () => {
  const store = new SalesStore(databaseUrl, ORG_1);
  const { orders } = await marchOrders(store);

  const rows = (await store.answerBusinessQuestion('customer_purchase_history', {
    start_date: START,
    end_date: END,
    limit: 1000,
  })) as Array<{ order_date: string; source_ref: string }>;

  assert.equal(rows.length, orders.length, 'one history row per order in the range');
  for (const row of rows) {
    assert.ok(
      row.order_date >= START && row.order_date <= END,
      `history order ${row.source_ref} dated ${row.order_date} is outside ${START}..${END}`,
    );
  }
  assert.deepEqual(
    rows.map((row) => row.source_ref).sort(),
    orders.map((order) => order.source_ref).sort(),
  );

  const empty = await store.answerBusinessQuestion('customer_purchase_history', {
    start_date: '1999-01-01',
    end_date: '1999-12-31',
    limit: 1000,
  });
  assert.deepEqual(empty, []);
});

test('avg_order_value applies start_date and end_date', async () => {
  const store = new SalesStore(databaseUrl, ORG_1);
  const { orders, total } = await marchOrders(store);

  const rows = (await store.answerBusinessQuestion('avg_order_value', {
    start_date: START,
    end_date: END,
  })) as Array<{ order_count: string | number; total_revenue: string; avg_order_value: string }>;

  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(Number(row.order_count), orders.length, 'order_count should match the date range');
  assert.ok(
    Math.abs(Number(row.total_revenue) - total) < 0.01,
    `total_revenue ${row.total_revenue} should equal the March total ${total}`,
  );
  assert.ok(
    Math.abs(Number(row.avg_order_value) - total / orders.length) < 0.01,
    'avg_order_value should be the March total divided by the March order count',
  );

  const empty = (await store.answerBusinessQuestion('avg_order_value', {
    start_date: '1999-01-01',
    end_date: '1999-12-31',
  })) as Array<{ order_count: string | number; total_revenue: string | null }>;
  assert.equal(empty.length, 1);
  assert.equal(Number(empty[0].order_count), 0);
  assert.equal(empty[0].total_revenue, null);
});
