import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aggregatePage,
  formatCents,
  mergePages,
  TOP_N,
  type PageTotals,
} from "../src/workflows/report-summary.js";

// The two functions a Workflow step relies on. They are pure, so these tests pin the
// arithmetic without a database or the Workers runtime: a page totals its orders, the
// merge adds pages together, and money never drifts because it is summed as whole cents.

const order = (
  order_id: string,
  order_date: string,
  customer_id: string,
  customer_name = customer_id,
) => ({
  order_id,
  order_date,
  customer_id,
  customer_name,
  customer_email: `${customer_id}@example.com`,
});

const line = (order_id: string, product_id: string, quantity: number, line_total_cents: number) => ({
  order_id,
  product_id,
  product_name: product_id,
  quantity,
  line_total_cents,
});

test("a page totals by month, product and customer", () => {
  const totals = aggregatePage(
    [
      order("o1", "2024-01-10", "c1"),
      order("o2", "2024-01-11", "c1"),
      order("o3", "2024-02-02", "c2"),
    ],
    [
      line("o1", "p1", 1, 1099_99),
      line("o1", "p2", 2, 50_00),
      line("o2", "p1", 1, 1099_99),
      line("o3", "p2", 1, 25_00),
    ],
  );

  assert.equal(totals.orders_done, 3);
  assert.deepEqual(totals.months, [
    { month: "2024-01", orders: 2, revenue_cents: 1099_99 + 50_00 + 1099_99 },
    { month: "2024-02", orders: 1, revenue_cents: 25_00 },
  ]);

  // p1 is one product sold in two separate orders; "orders" counts distinct orders.
  assert.deepEqual(
    totals.products.map((product) => [product.product_id, product.orders, product.quantity]),
    [
      ["p1", 2, 2],
      ["p2", 2, 3],
    ],
  );

  assert.deepEqual(
    totals.customers.map((customer) => [customer.customer_id, customer.orders, customer.revenue_cents]),
    [
      ["c1", 2, 1099_99 + 50_00 + 1099_99],
      ["c2", 1, 25_00],
    ],
  );
});

test("an order with no lines still counts for its customer and its month", () => {
  const totals = aggregatePage([order("o1", "2024-03-01", "c1")], []);
  assert.equal(totals.orders_done, 1);
  assert.deepEqual(totals.months, [{ month: "2024-03", orders: 1, revenue_cents: 0 }]);
  assert.deepEqual(totals.customers, [
    { customer_id: "c1", name: "c1", email: "c1@example.com", orders: 1, revenue_cents: 0 },
  ]);
});

test("pennies survive: cents are added as integers, not floats", () => {
  const totals = aggregatePage(
    [order("o1", "2024-01-01", "c1")],
    [line("o1", "p1", 1, 10), line("o1", "p2", 1, 20)],
  );
  assert.equal(totals.months[0]?.revenue_cents, 30);
  assert.equal(formatCents(30), "0.30");
});

test("merging pages adds totals and seeds all twelve months", () => {
  const pageOne = aggregatePage(
    [order("o1", "2024-01-10", "c1")],
    [line("o1", "p1", 2, 100_00)],
  );
  const pageTwo = aggregatePage(
    [order("o2", "2024-02-10", "c2"), order("o3", "2024-02-11", "c2")],
    [line("o2", "p1", 1, 200_00), line("o3", "p2", 1, 50_00)],
  );

  const summary = mergePages([pageOne, pageTwo], 2024);

  assert.equal(summary.pages, 2);
  assert.equal(summary.orders, 3);
  assert.equal(summary.months.length, 12);
  assert.equal(summary.revenue, "350.00");
  assert.deepEqual(
    summary.months.filter((month) => month.orders > 0),
    [
      { month: "2024-01", orders: 1, revenue: "100.00" },
      { month: "2024-02", orders: 2, revenue: "250.00" },
    ],
  );
  assert.equal(summary.product_count, 2);
  assert.equal(summary.customer_count, 2);
  assert.equal(summary.top_products[0]?.product_id, "p1");
  assert.equal(summary.top_products[0]?.revenue, "300.00");
});

test("the merge keeps a stable order for equal revenue and caps the top lists", () => {
  const products = Array.from({ length: TOP_N + 5 }, (_, index) => ({
    product_id: `p${String(index).padStart(2, "0")}`,
    name: `Product ${String(index).padStart(2, "0")}`,
    orders: 1,
    quantity: 1,
    revenue_cents: 100,
  }));
  const page: PageTotals = {
    orders_done: 0,
    months: [],
    products,
    customers: [],
  };

  const summary = mergePages([page], 2024);
  assert.equal(summary.top_products.length, TOP_N);
  assert.equal(summary.product_count, TOP_N + 5);
  assert.deepEqual(
    summary.top_products.map((product) => product.product_id),
    products.slice(0, TOP_N).map((product) => product.product_id),
  );
});

test("a page month outside the requested year is ignored", () => {
  const stray: PageTotals = {
    orders_done: 1,
    months: [{ month: "2023-12", orders: 1, revenue_cents: 999 }],
    products: [],
    customers: [],
  };

  const summary = mergePages([stray], 2024);
  assert.equal(summary.revenue, "0.00");
  assert.equal(summary.months.length, 12);
  assert.ok(summary.months.every((month) => month.revenue === "0.00"));
});
