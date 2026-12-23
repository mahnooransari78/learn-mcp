import assert from "node:assert/strict";
import { test } from "node:test";
import { environments } from "../config/environments.js";
import { createEventEmitter } from "../src/events/emit.js";
import type { EventMessage } from "../src/events/messages.js";
import type { Identity } from "../src/tenant.js";
import type { CreatedOrderReport } from "../src/sales/store.js";

// Step 16, prompt 7: R15 (availability and lost events, accepted).
//
// The order is committed before the event is enqueued, so the emitter must never throw back
// into the tool: a false failure would make the model retry and create a second order. The
// price is that a Queue outage loses that event, and this test states it: the trade-off is
// asserted, not implied.
//
// A transactional outbox would close the gap. It is deliberately out of scope, and this test
// is where the choice is recorded as a passing property of the code.

const IDENTITY: Identity = {
  userId: "user_r15",
  orgId: "org_r15",
  role: "member",
  tier: "shared",
};

const EVENTS_QUEUE = environments.development.queues.events;

const REPORT: CreatedOrderReport = {
  order: {
    order_id: "8f6c8f7e-0c7a-4b2b-9c1d-1e2f3a4b5c6d",
    order_date: "2026-12-13",
    source_ref: "",
    customer_id: "0b7b3c1a-1b2c-4d5e-8f90-123456789abc",
    customer_name: "Karachi Hardware",
    note: null,
    items: [
      {
        line_number: 1,
        product_id: "5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d",
        product_name: "Cordless drill",
        quantity: 2,
        unit_price: "625.00",
        line_total: "1250.00",
      },
    ],
    total: "1250.00",
  },
  currency: "PKR",
  salesThreshold: "500000.00",
  month: "2026-12",
  monthTotalBefore: "100000.00",
  monthTotal: "101250.00",
};

function fakeQueue(send: (message: unknown) => Promise<unknown>) {
  const sent: unknown[] = [];
  return {
    sent,
    queue: {
      async send(message: unknown) {
        sent.push(message);
        return send(message);
      },
    } as unknown as Queue<EventMessage>,
  };
}

test("a healthy queue receives the order event with its tenant envelope", async () => {
  const { queue, sent } = fakeQueue(async () => ({ ok: true }));

  await createEventEmitter(queue, IDENTITY, "req_r15_ok", EVENTS_QUEUE).orderCreated(REPORT);

  assert.strictEqual(sent.length, 1);
  const message = sent[0] as { tenant: { orgId: string; userId: string; requestId: string } };
  assert.strictEqual(message.tenant.orgId, IDENTITY.orgId);
  assert.strictEqual(message.tenant.userId, IDENTITY.userId);
  assert.strictEqual(message.tenant.requestId, "req_r15_ok");
});

test("a queue failure does not throw into the tool that already saved the order", async () => {
  const { queue } = fakeQueue(async () => {
    throw new Error("queue unavailable");
  });

  // This resolves: the order exists, so reporting a failure would be a lie that causes a
  // duplicate on retry. The event is lost; R15 records that as the accepted trade-off.
  await assert.doesNotReject(() =>
    createEventEmitter(queue, IDENTITY, "req_r15_down", EVENTS_QUEUE).orderCreated(REPORT),
  );
});

test("an event whose payload does not match the catalog is dropped, not thrown", async () => {
  const { queue, sent } = fakeQueue(async () => ({ ok: true }));

  // A total that is a number instead of the decimal string the catalog publishes makes
  // order.created fail its own schema. Publishing is best-effort: the bad event is dropped
  // with a log line and the call still resolves, so the committed order is not reported as
  // a failure.
  await assert.doesNotReject(() =>
    createEventEmitter(queue, IDENTITY, "req_r15_schema", EVENTS_QUEUE).orderCreated({
      ...REPORT,
      order: { ...REPORT.order, total: 1250 as unknown as string },
      monthTotalBefore: "0.00",
      monthTotal: "0.00",
      salesThreshold: "500000.00",
    }),
  );
  assert.strictEqual(sent.length, 0);
});
