import assert from "node:assert";
import { test } from "node:test";
import {
  ORDER_CREATED,
  SALES_THRESHOLD_REACHED,
  type EventName,
  type EventOccurrence,
} from "../src/events/catalog.js";
import {
  DELIVERED_LIMIT,
  addSubscription,
  confirmDelivery,
  emptyEventState,
  matchesFilters,
  planDelivery,
  removeSubscription,
  subscriptionList,
  type EventState,
} from "../src/user-state/events.js";

const SECRET = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;

const ORDER: EventOccurrence = {
  eventId: "order:org_alpha:3f5c1a62-1f2b-4a8e-9a55-0f4c6a9b7e21:created",
  name: ORDER_CREATED,
  timestamp: "2026-12-12T09:30:00.000Z",
  data: {
    orderId: "3f5c1a62-1f2b-4a8e-9a55-0f4c6a9b7e21",
    orderDate: "2026-12-12",
    customerId: "9a1d0e4c-7b2f-4c3a-8d61-2e5b7f0a4c93",
    customerName: "Karachi Hardware",
    total: "1250.00",
    currency: "PKR",
    lineCount: 3,
  },
};

const THRESHOLD: EventOccurrence = {
  eventId: "threshold:org_alpha:2026-12",
  name: SALES_THRESHOLD_REACHED,
  timestamp: "2026-12-12T09:31:00.000Z",
  data: {
    period: "2026-12",
    total: "500000.00",
    threshold: "500000.00",
    currency: "PKR",
    crossedAt: "2026-12-12T09:31:00.000Z",
  },
};

const NOW = new Date("2026-12-12T10:00:00.000Z");

function subscribed(name: EventName, args: Record<string, unknown> = {}): EventState {
  const result = addSubscription(
    emptyEventState(),
    name,
    args,
    { mode: "webhook", url: "https://hooks.example.com/stockroom", secret: SECRET, id: "sub_test" },
    NOW,
  );
  assert.strictEqual(result.ok, true);
  return result.state;
}

test("a subscription is stored without ever exposing its signing secret", () => {
  const state = subscribed(ORDER_CREATED, { minTotal: 1000 });
  const list = subscriptionList(state, NOW);

  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0]?.name, ORDER_CREATED);
  assert.strictEqual(list[0]?.mode, "webhook");
  assert.deepStrictEqual(list[0]?.arguments, { minTotal: 1000 });
  assert.strictEqual(list[0]?.url, "https://hooks.example.com/stockroom");
  assert.strictEqual("secret" in (list[0] ?? {}), false);
});

test("subscriptions are validated against the catalog", () => {
  const unknown = addSubscription(emptyEventState(), "order.deleted" as never, {}, { mode: "webhook" }, NOW);
  assert.strictEqual(unknown.ok, false);

  const badFilter = addSubscription(
    emptyEventState(),
    ORDER_CREATED,
    { minTotal: -5 },
    { mode: "webhook" },
    NOW,
  );
  assert.strictEqual(badFilter.ok, false);
  assert.match(badFilter.message ?? "", /minTotal/);

  // Unknown filters are rejected, not silently ignored: a typo must not become "match all".
  const typo = addSubscription(emptyEventState(), ORDER_CREATED, { customer: "x" }, { mode: "webhook" }, NOW);
  assert.strictEqual(typo.ok, false);
});

test("re-subscribing narrows the filter but keeps the original start date", () => {
  const first = subscribed(ORDER_CREATED);
  const later = new Date("2026-12-13T10:00:00.000Z");
  const second = addSubscription(
    first,
    ORDER_CREATED,
    { customerId: "9a1d0e4c-7b2f-4c3a-8d61-2e5b7f0a4c93" },
    { mode: "webhook", url: "https://hooks.example.com/stockroom", secret: SECRET, id: "sub_test" },
    later,
  );

  assert.strictEqual(second.ok, true);
  assert.strictEqual(second.state.subscriptions[ORDER_CREATED]?.subscribedAt, NOW.toISOString());
  assert.deepStrictEqual(second.state.subscriptions[ORDER_CREATED]?.arguments, {
    customerId: "9a1d0e4c-7b2f-4c3a-8d61-2e5b7f0a4c93",
  });
});

test("an expired subscription is hidden and receives nothing", () => {
  const state = addSubscription(
    emptyEventState(),
    ORDER_CREATED,
    {},
    {
      mode: "webhook",
      url: "https://hooks.example.com/stockroom",
      secret: SECRET,
      id: "sub_test",
      expiresAt: "2026-12-12T09:00:00.000Z",
    },
    NOW,
  ).state;

  assert.deepStrictEqual(subscriptionList(state, NOW), []);
  assert.strictEqual(planDelivery(state, ORDER, NOW).outcome, "not_subscribed");
});

test("filters decide which occurrences reach a subscriber", () => {
  const customer = ORDER.data.customerId as string;

  assert.strictEqual(matchesFilters(ORDER_CREATED, {}, ORDER.data), true);
  assert.strictEqual(matchesFilters(ORDER_CREATED, { customerId: customer }, ORDER.data), true);
  assert.strictEqual(matchesFilters(ORDER_CREATED, { customerId: "someone_else" }, ORDER.data), false);
  assert.strictEqual(matchesFilters(ORDER_CREATED, { minTotal: 1000 }, ORDER.data), true);
  assert.strictEqual(matchesFilters(ORDER_CREATED, { minTotal: 2000 }, ORDER.data), false);

  // Threshold events have no filters, so they always match.
  assert.strictEqual(matchesFilters(SALES_THRESHOLD_REACHED, {}, THRESHOLD.data), true);

  const narrowed = subscribed(ORDER_CREATED, { minTotal: 2000 });
  assert.strictEqual(planDelivery(narrowed, ORDER, NOW).outcome, "filtered");
});

test("a webhook subscriber gets a target; poll delivery is not pushed", () => {
  const webhook = subscribed(ORDER_CREATED);
  const plan = planDelivery(webhook, ORDER, NOW);
  assert.strictEqual(plan.outcome, "delivered");
  assert.deepStrictEqual(plan.webhook, {
    id: "sub_test",
    url: "https://hooks.example.com/stockroom",
    secret: SECRET,
  });

  // Poll is served by the event log, so nothing is pushed for a poll subscription. This is
  // also why poll never records itself over a webhook subscription.
  assert.strictEqual(planDelivery(emptyEventState(), ORDER, NOW).outcome, "not_subscribed");
});

test("a payload that does not match the catalog is never delivered", () => {
  const state = subscribed(ORDER_CREATED);
  const broken = { ...ORDER, data: { ...ORDER.data, total: "12.5" } };
  assert.strictEqual(planDelivery(state, broken, NOW).outcome, "invalid");
});

test("a duplicate delivery is recognised and changes nothing", () => {
  const state = confirmDelivery(subscribed(ORDER_CREATED), ORDER, NOW);
  assert.strictEqual(planDelivery(state, ORDER, NOW).outcome, "duplicate");

  // Confirming again is harmless: a queue retry must not grow the deduplication list.
  const again = confirmDelivery(state, ORDER, NOW);
  assert.deepStrictEqual(again.delivered, [ORDER.eventId]);
});

test("one threshold crossing is delivered to a user once", () => {
  const state = confirmDelivery(subscribed(SALES_THRESHOLD_REACHED), THRESHOLD, NOW);
  assert.strictEqual(state.thresholds["2026-12"], THRESHOLD.eventId);

  // Another order in the same month re-emits the same eventId; it is refused even if the
  // deduplication list has already forgotten the id.
  const trimmed: EventState = { ...state, delivered: [] };
  assert.strictEqual(planDelivery(trimmed, THRESHOLD, NOW).outcome, "already_sent");

  // A new month is a new crossing.
  const nextMonth = {
    ...THRESHOLD,
    eventId: "threshold:org_alpha:2027-01",
    data: { ...THRESHOLD.data, period: "2027-01" },
  };
  assert.strictEqual(planDelivery(state, nextMonth, NOW).outcome, "delivered");
});

test("the deduplication list stays bounded", () => {
  let state = subscribed(ORDER_CREATED);
  for (let index = 0; index < DELIVERED_LIMIT + 5; index += 1) {
    state = confirmDelivery(
      state,
      { ...ORDER, eventId: `order:org_alpha:${index}:created` },
      NOW,
    );
  }

  assert.strictEqual(state.delivered.length, DELIVERED_LIMIT);
  // The newest ids are kept; the oldest are the ones a redelivery can no longer produce.
  assert.strictEqual(state.delivered.at(-1), `order:org_alpha:${DELIVERED_LIMIT + 4}:created`);
});

test("unsubscribing needs the matching endpoint", () => {
  const state = subscribed(ORDER_CREATED);

  const wrongUrl = removeSubscription(state, ORDER_CREATED, "https://hooks.example.com/other");
  assert.strictEqual(wrongUrl.removed, false);
  assert.notStrictEqual(wrongUrl.state, undefined);

  const rightUrl = removeSubscription(state, ORDER_CREATED, "https://hooks.example.com/stockroom");
  assert.strictEqual(rightUrl.removed, true);
  assert.deepStrictEqual(rightUrl.state.subscriptions, {});
  assert.strictEqual(planDelivery(rightUrl.state, ORDER, NOW).outcome, "not_subscribed");

  // Unsubscribing twice still acknowledges.
  assert.strictEqual(removeSubscription(rightUrl.state, ORDER_CREATED).removed, false);
});
