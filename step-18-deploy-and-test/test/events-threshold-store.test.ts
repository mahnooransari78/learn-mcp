import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { Client } from "pg";
import { SalesStore } from "../src/sales/store.js";
import { crossedThreshold } from "../src/events/threshold.js";

// createOrderWithThreshold is the half of the threshold event that must be exact: the
// month's total before and after this order, read in the same transaction as the insert.
// The rules that turn those numbers into an event are tested without a database in
// events-threshold.test.ts; here the numbers themselves are checked against Neon.
//
// Everything runs as app_connector, the role the Worker uses, so the queries also prove the
// new reads (company_settings, the month total) work under row-level security.

const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("APP_DATABASE_URL must point at the app_connector role on the step-18 branch.");
}

const db = new Client({ connectionString: databaseUrl });
await db.connect();
after(async () => {
  await db.end().catch(() => undefined);
});

const RUN = randomUUID().replace(/-/g, "").slice(0, 10);
let fixtureCount = 0;

async function withTenant<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
  await db.query("BEGIN");
  await db.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  try {
    const result = await fn();
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

interface Fixture {
  orgId: string;
  customerId: string;
  productId: string;
  store: SalesStore;
}

async function makeFixture(options: { price: string; threshold: string; currency?: string }): Promise<Fixture> {
  fixtureCount += 1;
  const orgId = `test_events_store_${RUN}_${fixtureCount}`;
  const email = `events_buyer_${RUN}_${fixtureCount}@example.com`;

  const ids = await withTenant(orgId, async () => {
    const category = await db.query<{ category_id: string }>(
      `INSERT INTO public.categories (org_id, name) VALUES ($1, $2)
       RETURNING category_id::text AS category_id`,
      [orgId, `Events Category ${RUN} ${fixtureCount}`],
    );
    const categoryId = category.rows[0]?.category_id;
    assert.ok(categoryId, "fixture category was not created");

    const customer = await db.query<{ customer_id: string }>(
      `INSERT INTO public.customers (org_id, name, email, city)
       VALUES ($1, $2, $3, $4) RETURNING customer_id::text AS customer_id`,
      [orgId, `Events Buyer ${fixtureCount}`, email, "Lahore"],
    );

    const product = await db.query<{ product_id: string }>(
      `INSERT INTO public.products (org_id, category_id, name, current_price, description)
       VALUES ($1, $2::uuid, $3, $4, $5) RETURNING product_id::text AS product_id`,
      [orgId, categoryId, `Events Widget ${RUN} ${fixtureCount}`, options.price, "fixture product"],
    );

    await db.query(
      `INSERT INTO public.company_settings (org_id, currency, sales_threshold)
       VALUES ($1, $2, $3)
       ON CONFLICT (org_id) DO UPDATE SET currency = EXCLUDED.currency,
         sales_threshold = EXCLUDED.sales_threshold`,
      [orgId, options.currency ?? "PKR", options.threshold],
    );

    const customerId = customer.rows[0]?.customer_id;
    const productId = product.rows[0]?.product_id;
    assert.ok(customerId && productId, "fixture customer or product was not created");
    return { customerId, productId };
  });

  return {
    orgId,
    customerId: ids.customerId,
    productId: ids.productId,
    store: new SalesStore(databaseUrl!, orgId),
  };
}

function orderFor(fixture: Fixture, quantity: number, orderDate = "2026-12-12") {
  return {
    customer_id: fixture.customerId,
    order_date: orderDate,
    source_ref: `EV-${RUN}-${fixture.orgId.slice(-6)}-${quantity}-${orderDate}-${fixtureCount}-${randomUUID().slice(0, 6)}`,
    items: [{ product_id: fixture.productId, quantity }],
  };
}

test("the report carries the month total before and after the order", async () => {
  // Four units at 400.00 = 1600.00; the target is crossed on the order that takes the
  // month from 400.00 to 1200.00.
  const fixture = await makeFixture({ price: "400.00", threshold: "1000.00", currency: "PKR" });

  const first = await fixture.store.createOrderWithThreshold(orderFor(fixture, 1));
  assert.strictEqual(first.order.total, "400.00");
  assert.strictEqual(first.monthTotalBefore, "0.00");
  assert.strictEqual(first.monthTotal, "400.00");
  assert.strictEqual(first.month, "2026-12");
  assert.strictEqual(first.salesThreshold, "1000.00");
  assert.strictEqual(first.currency, "PKR");
  assert.strictEqual(crossedThreshold(first.monthTotalBefore, first.monthTotal, first.salesThreshold), false);

  const second = await fixture.store.createOrderWithThreshold(orderFor(fixture, 2));
  assert.strictEqual(second.order.total, "800.00");
  assert.strictEqual(second.monthTotalBefore, "400.00");
  assert.strictEqual(second.monthTotal, "1200.00");
  assert.strictEqual(crossedThreshold(second.monthTotalBefore, second.monthTotal, second.salesThreshold), true);

  // Once the month is above its target, later orders do not announce the crossing again.
  const third = await fixture.store.createOrderWithThreshold(orderFor(fixture, 1));
  assert.strictEqual(third.monthTotalBefore, "1200.00");
  assert.strictEqual(third.monthTotal, "1600.00");
  assert.strictEqual(crossedThreshold(third.monthTotalBefore, third.monthTotal, third.salesThreshold), false);
});

test("a backdated order counts towards its own month", async () => {
  const fixture = await makeFixture({ price: "500.00", threshold: "1000.00" });

  await fixture.store.createOrderWithThreshold(orderFor(fixture, 1, "2026-12-02"));
  const backdated = await fixture.store.createOrderWithThreshold(orderFor(fixture, 1, "2026-11-20"));

  assert.strictEqual(backdated.month, "2026-11");
  assert.strictEqual(backdated.monthTotalBefore, "0.00");
  assert.strictEqual(backdated.monthTotal, "500.00");
  assert.strictEqual(crossedThreshold(backdated.monthTotalBefore, backdated.monthTotal, backdated.salesThreshold), false);
});

test("a target of zero stays quiet", async () => {
  const fixture = await makeFixture({ price: "5000.00", threshold: "0" });
  const report = await fixture.store.createOrderWithThreshold(orderFor(fixture, 1));

  assert.strictEqual(report.monthTotal, "5000.00");
  assert.strictEqual(report.salesThreshold, "0.00");
  assert.strictEqual(crossedThreshold(report.monthTotalBefore, report.monthTotal, report.salesThreshold), false);
});

test("the older createOrder callers still get the saved order", async () => {
  const fixture = await makeFixture({ price: "250.00", threshold: "1000.00" });
  const order = await fixture.store.createOrder(orderFor(fixture, 2));

  assert.strictEqual(order.total, "500.00");
  assert.strictEqual(order.items.length, 1);
  assert.strictEqual(order.customer_id, fixture.customerId);
});
