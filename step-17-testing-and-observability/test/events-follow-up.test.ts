import assert from "node:assert/strict";
import { test } from "node:test";
import { ORDER_CREATED, SALES_THRESHOLD_REACHED } from "../src/events/catalog.js";
import { monthBounds, nextStepsFor } from "../src/events/follow-up.js";

// The link between an event and the tool that acts on it: a threshold crossing opens the
// sales chart and points at the report Task, and a new order opens the customer's orders and
// the month's chart. These are suggestions the model follows, so their arguments must fit the
// tools' own input schemas.

test("month bounds cover the whole month, including February", () => {
  assert.deepStrictEqual(monthBounds("2026-12"), { start_date: "2026-12-01", end_date: "2026-12-31" });
  assert.deepStrictEqual(monthBounds("2026-02"), { start_date: "2026-02-01", end_date: "2026-02-28" });
  assert.deepStrictEqual(monthBounds("2028-02"), { start_date: "2028-02-01", end_date: "2028-02-29" });
  assert.deepStrictEqual(monthBounds("2026-04"), { start_date: "2026-04-01", end_date: "2026-04-30" });

  assert.throws(() => monthBounds("2026-13"));
  assert.throws(() => monthBounds("2026-1"));
  assert.throws(() => monthBounds("December"));
});

test("a new order points at the orders table and the month's chart", () => {
  const steps = nextStepsFor({
    name: ORDER_CREATED,
    data: {
      orderId: "3f5c1a62-1f2b-4a8e-9a55-0f4c6a9b7e21",
      orderDate: "2026-12-12",
      customerId: "9a1d0e4c-7b2f-4c3a-8d61-2e5b7f0a4c93",
    },
  });

  assert.deepStrictEqual(
    steps.map((step) => step.tool),
    ["list_orders", "get_sales_summary"],
  );
  assert.deepStrictEqual(steps[0]?.arguments, {
    customer_id: "9a1d0e4c-7b2f-4c3a-8d61-2e5b7f0a4c93",
  });
  assert.deepStrictEqual(steps[1]?.arguments, {
    by: "month",
    start_date: "2026-12-01",
    end_date: "2026-12-31",
  });

  // A payload that lost its ids or date suggests nothing rather than a broken call.
  assert.deepStrictEqual(nextStepsFor({ name: ORDER_CREATED, data: {} }), []);
  assert.deepStrictEqual(
    nextStepsFor({ name: ORDER_CREATED, data: { customerId: "c", orderDate: "12/12/2026" } }),
    [],
  );
});

test("a threshold crossing points at the chart and the report task", () => {
  const steps = nextStepsFor({
    name: SALES_THRESHOLD_REACHED,
    data: { period: "2026-12", total: "500000.00", threshold: "500000.00" },
  });

  assert.deepStrictEqual(
    steps.map((step) => step.tool),
    ["get_sales_summary", "start_sales_report"],
  );
  assert.deepStrictEqual(steps[0]?.arguments, {
    by: "month",
    start_date: "2026-12-01",
    end_date: "2026-12-31",
  });
  assert.deepStrictEqual(steps[1]?.arguments, { year: 2026 });

  assert.deepStrictEqual(nextStepsFor({ name: SALES_THRESHOLD_REACHED, data: {} }), []);
  assert.deepStrictEqual(
    nextStepsFor({ name: SALES_THRESHOLD_REACHED, data: { period: "2026-13" } }),
    [],
  );
});
