import assert from "node:assert";
import { test } from "node:test";
import {
  ORDER_CREATED,
  SALES_THRESHOLD_REACHED,
  eventDefinition,
  eventDescriptors,
  orderCreatedEventId,
  orderCreatedPayloadSchema,
  salesThresholdReachedEventId,
  salesThresholdReachedPayloadSchema,
} from "../src/events/catalog.js";

// A payload the server could really send: an order saved for a customer.
const ORDER_SAMPLE = {
  orderId: "3f5c1a62-1f2b-4a8e-9a55-0f4c6a9b7e21",
  orderDate: "2026-12-12",
  customerId: "9a1d0e4c-7b2f-4c3a-8d61-2e5b7f0a4c93",
  customerName: "Karachi Hardware",
  total: "1250.00",
  currency: "PKR",
  lineCount: 3,
};

const THRESHOLD_SAMPLE = {
  period: "2026-12",
  total: "500000.00",
  threshold: "500000.00",
  currency: "PKR",
  crossedAt: "2026-12-12T09:30:00Z",
};

test("the catalog lists the two events this step publishes", () => {
  assert.deepStrictEqual(
    eventDescriptors.map((event) => event.name),
    [ORDER_CREATED, SALES_THRESHOLD_REACHED],
  );

  for (const event of eventDescriptors) {
    assert.ok(event.title.length > 0);
    assert.ok(event.description.length > 0);
    // events/list publishes this array as-is, so it must not name a mode the server
    // cannot serve. Push is added when events/stream lands.
    assert.ok(event.delivery.length > 0);
    assert.ok(event.delivery.every((mode) => mode === "poll" || mode === "webhook"));
    assert.strictEqual((event.inputSchema as { type?: string }).type, "object");
    assert.strictEqual((event.payloadSchema as { type?: string }).type, "object");
    // The descriptor is already JSON Schema; repeating the dialect inside it is noise.
    assert.strictEqual("$schema" in event.inputSchema, false);
    assert.strictEqual("$schema" in event.payloadSchema, false);
  }

  assert.strictEqual(eventDefinition(ORDER_CREATED)?.name, ORDER_CREATED);
  assert.strictEqual(eventDefinition(SALES_THRESHOLD_REACHED)?.name, SALES_THRESHOLD_REACHED);
  assert.strictEqual(eventDefinition("order.deleted"), undefined);
});

test("order.created accepts the documented payload and nothing wider", () => {
  const parsed = orderCreatedPayloadSchema.parse(ORDER_SAMPLE);
  assert.deepStrictEqual(parsed, ORDER_SAMPLE);

  // The payload set is a promise about what leaves the server: no email, address, phone
  // or line detail. Widening it should be a deliberate change to this list.
  assert.deepStrictEqual(Object.keys(orderCreatedPayloadSchema.shape).sort(), [
    "currency",
    "customerId",
    "customerName",
    "lineCount",
    "orderDate",
    "orderId",
    "total",
  ]);

  // Unknown fields are dropped rather than forwarded, so a careless emitter cannot leak
  // a record it was handed into a queue or a webhook body.
  const withExtra = orderCreatedPayloadSchema.parse({
    ...ORDER_SAMPLE,
    customerEmail: "buyer@example.com",
  });
  assert.deepStrictEqual(withExtra, ORDER_SAMPLE);
});

test("order.created rejects payloads a model could misread", () => {
  assert.strictEqual(orderCreatedPayloadSchema.safeParse({ ...ORDER_SAMPLE, orderId: "o-1" }).success, false);
  assert.strictEqual(orderCreatedPayloadSchema.safeParse({ ...ORDER_SAMPLE, total: "1250" }).success, false);
  assert.strictEqual(orderCreatedPayloadSchema.safeParse({ ...ORDER_SAMPLE, currency: "pkr" }).success, false);
  assert.strictEqual(orderCreatedPayloadSchema.safeParse({ ...ORDER_SAMPLE, lineCount: 0 }).success, false);
  const { orderId: _omitted, ...withoutOrder } = ORDER_SAMPLE;
  assert.strictEqual(orderCreatedPayloadSchema.safeParse(withoutOrder).success, false);
});

test("sales.threshold_reached carries the month, the total and the target", () => {
  assert.deepStrictEqual(salesThresholdReachedPayloadSchema.parse(THRESHOLD_SAMPLE), THRESHOLD_SAMPLE);

  assert.deepStrictEqual(Object.keys(salesThresholdReachedPayloadSchema.shape).sort(), [
    "crossedAt",
    "currency",
    "period",
    "threshold",
    "total",
  ]);

  // The period is a month, not a date: the event fires once per month, and a date would
  // read as if it were about a single day.
  assert.strictEqual(
    salesThresholdReachedPayloadSchema.safeParse({ ...THRESHOLD_SAMPLE, period: "2026-12-12" }).success,
    false,
  );
  assert.strictEqual(
    salesThresholdReachedPayloadSchema.safeParse({ ...THRESHOLD_SAMPLE, period: "2026-13" }).success,
    false,
  );
});

test("event ids are stable, tenant-scoped and validated", () => {
  const orderId = ORDER_SAMPLE.orderId;

  // Stable: a retried queue message or a webhook retry carries the same id, so the
  // receiver can discard the copy.
  assert.strictEqual(orderCreatedEventId("org_alpha", orderId), orderCreatedEventId("org_alpha", orderId));

  // Scoped: the same order id in another company is another fact and another id.
  assert.notStrictEqual(orderCreatedEventId("org_alpha", orderId), orderCreatedEventId("org_beta", orderId));

  // One crossing per month, so two orders in December map to the same threshold id.
  assert.strictEqual(
    salesThresholdReachedEventId("org_alpha", "2026-12"),
    salesThresholdReachedEventId("org_alpha", "2026-12"),
  );
  assert.notStrictEqual(
    salesThresholdReachedEventId("org_alpha", "2026-11"),
    salesThresholdReachedEventId("org_alpha", "2026-12"),
  );

  // An id that could address another tenant's object is a bug, not a key to build.
  assert.throws(() => orderCreatedEventId("org:alpha", orderId));
  assert.throws(() => salesThresholdReachedEventId("org_alpha", "2026-13"));
});
