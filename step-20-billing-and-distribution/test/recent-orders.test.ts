import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SalesStore } from '../src/sales/store.js';

// The store keeps the legacy recent_orders question for internal callers. It used to
// ignore start_date and end_date, so a date range returned orders from every month. The
// demo seed in migration 0001 covers January to October 2024, so use a seeded month. Keep
// this test on the store query even though the MCP tool no longer exposes the question.
const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('APP_DATABASE_URL must point at the app_connector role on step-20.');
}
const ORG_1 = '00000000000000000000000000000001';

test('recent_orders applies start_date and end_date', async () => {
  const store = new SalesStore(databaseUrl, ORG_1);
  const start_date = '2024-03-01';
  const end_date = '2024-03-31';

  const rows = (await store.answerBusinessQuestion('recent_orders', {
    start_date,
    end_date,
    limit: 1000,
  })) as Array<{ order_date: string; source_ref: string }>;

  assert.ok(rows.length > 0, 'expected at least one seeded order in March 2024');
  for (const row of rows) {
    assert.ok(
      row.order_date >= start_date && row.order_date <= end_date,
      `order ${row.source_ref} dated ${row.order_date} is outside ${start_date}..${end_date}`,
    );
  }

  // The same range through list_orders must see the same orders, so the two queries
  // cannot drift apart again.
  const page = await store.listOrders({ start_date, end_date, limit: 100 });
  assert.deepEqual(
    rows.map((row) => row.source_ref).sort(),
    page.orders.map((order) => order.source_ref).sort(),
  );
});

test('recent_orders returns nothing for a range with no orders', async () => {
  const store = new SalesStore(databaseUrl, ORG_1);
  const rows = await store.answerBusinessQuestion('recent_orders', {
    start_date: '1999-01-01',
    end_date: '1999-12-31',
    limit: 1000,
  });
  assert.deepEqual(rows, []);
});
