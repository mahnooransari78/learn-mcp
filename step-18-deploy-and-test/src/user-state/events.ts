import {
  ORDER_CREATED,
  SALES_THRESHOLD_REACHED,
  eventDefinition,
  type EventName,
  type EventOccurrence,
} from "../events/catalog";
import { untrustedInline } from "../untrusted";

// The per-user event state kept in the UserState Durable Object.
//
// What lives here and why:
//   * subscriptions: what this user asked to hear about by webhook, with their filters.
//     Poll subscriptions are deliberately not recorded: the event log plus the client's
//     cursor is the whole poll state, and a poll written under the same per-event key
//     would silently replace the user's webhook endpoint.
//   * delivered: event ids already POSTed to this user's webhook. The queue is
//     at-least-once, so the same occurrence can arrive twice; this makes the second a
//     no-op.
//   * thresholds: the month of the last sales.threshold_reached event this user was sent.
//     A month's crossing is one fact, so a user is told once even if the event is emitted
//     again under a different delivery.
//
// The rules are pure and live here, not in the Durable Object class, for the same reason
// the draft rules live in draft.ts: they can be tested in Node without starting workerd.
//
// Polling does not need `delivered`: poll reads the durable event log from its cursor, and
// the cursor is what deduplicates a replay. This state is the webhook side of delivery.

export type SubscriptionMode = "poll" | "webhook";

export interface EventSubscription {
  arguments: Record<string, unknown>;
  subscribedAt: string;
  mode: SubscriptionMode;
  // Webhook subscriptions only. The secret never leaves the object except to sign a
  // delivery, and subscriptionList() never includes it.
  url?: string;
  secret?: string;
  id?: string;
  expiresAt?: string;
  lastDeliveryAt?: string;
}

export type EventSubscriptions = Partial<Record<EventName, EventSubscription>>;

export interface WebhookTarget {
  id: string;
  url: string;
  secret: string;
}

export type DeliveredEvent = EventOccurrence;

// What happened when one occurrence reached one user's object. The consumer uses these to
// decide whether to keep going and whether to repair the subscriber index.
export type DeliveryOutcome =
  | "delivered"
  | "duplicate" // this user already has this eventId
  | "not_subscribed" // subscription is gone or expired; the caller may prune its index entry
  | "filtered" // subscribed, but the event does not match the filters
  | "already_sent" // a threshold event for that month was already delivered
  | "invalid"; // payload or subscription does not match the catalog; never retried

export interface EventState {
  subscriptions: EventSubscriptions;
  // Event ids already delivered to this user, oldest first. Bounded: a duplicate only
  // matters while a redelivery is plausible, which is minutes, not months.
  delivered: string[];
  // period (YYYY-MM) -> eventId of the threshold occurrence delivered for it.
  thresholds: Record<string, string>;
}

export const DELIVERED_LIMIT = 100;
const THRESHOLD_LIMIT = 24;

export function emptyEventState(): EventState {
  return { subscriptions: {}, delivered: [], thresholds: {} };
}

function isExpired(subscription: EventSubscription, now: Date): boolean {
  return Boolean(subscription.expiresAt && Date.parse(subscription.expiresAt) <= now.getTime());
}

export interface SubscriptionDetail {
  mode: SubscriptionMode;
  url?: string;
  secret?: string;
  id?: string;
  expiresAt?: string;
}

export interface SubscriptionResult {
  ok: boolean;
  message?: string;
  state: EventState;
}

// Adds or updates one subscription. Re-subscribing with new arguments replaces the filter
// but keeps the original `subscribedAt`: the user subscribed once, then narrowed it.
export function addSubscription(
  state: EventState,
  name: EventName,
  args: Record<string, unknown>,
  detail: SubscriptionDetail,
  now: Date,
): SubscriptionResult {
  const definition = eventDefinition(name);
  if (!definition) {
    return { ok: false, message: `There is no event called ${name}.`, state };
  }

  if (!definition.delivery.includes(detail.mode)) {
    return { ok: false, message: `${name} cannot be delivered by ${detail.mode}.`, state };
  }

  const parsed = definition.arguments.safeParse(args);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const where = first ? `${first.path.join(".") || "arguments"}: ${first.message}` : "invalid arguments";
    return { ok: false, message: `Those filters do not fit ${name} (${where}).`, state };
  }

  const existing = state.subscriptions[name];
  const subscription: EventSubscription = {
    arguments: parsed.data as Record<string, unknown>,
    subscribedAt: existing?.subscribedAt ?? now.toISOString(),
    mode: detail.mode,
    ...(detail.url !== undefined ? { url: detail.url } : {}),
    ...(detail.secret !== undefined ? { secret: detail.secret } : {}),
    ...(detail.id !== undefined ? { id: detail.id } : {}),
    ...(detail.expiresAt !== undefined ? { expiresAt: detail.expiresAt } : {}),
  };

  return {
    ok: true,
    state: { ...state, subscriptions: { ...state.subscriptions, [name]: subscription } },
  };
}

// Removes one subscription. A webhook unsubscribe names its URL so that a stale client
// cannot remove a newer subscription to the same event from another endpoint.
export function removeSubscription(
  state: EventState,
  name: EventName,
  url?: string,
): { state: EventState; removed: boolean } {
  const existing = state.subscriptions[name];
  if (!existing) return { state, removed: false };
  if (url !== undefined && existing.url !== url) return { state, removed: false };

  const subscriptions = { ...state.subscriptions };
  delete subscriptions[name];
  return { state: { ...state, subscriptions }, removed: true };
}

// The filters a subscription may carry are all strings, numbers or booleans. Typing them
// this narrowly keeps a summary cloneable over Workers RPC: a `Record<string, unknown>`
// return type is not structured-cloneable, so a Durable Object stub would resolve the whole
// method to `never` rather than to this shape.
export type SubscriptionArguments = Record<string, string | number | boolean>;

// Never returns the signing secret. This is what a status tool or a future client-facing
// list would show.
export interface SubscriptionSummary {
  name: EventName;
  arguments: SubscriptionArguments;
  subscribedAt: string;
  mode: SubscriptionMode;
  url?: string;
  expiresAt?: string;
  lastDeliveryAt?: string;
}

export function subscriptionList(
  state: EventState,
  now = new Date(),
): SubscriptionSummary[] {
  return (Object.entries(state.subscriptions) as Array<[EventName, EventSubscription]>)
    .filter(([, subscription]) => !isExpired(subscription, now))
    .map(([name, subscription]) => ({
      name,
      // Safe by construction: addSubscription() only stores arguments that passed the
      // catalog's schema, and every catalog filter is a string or a number.
      arguments: subscription.arguments as SubscriptionArguments,
      subscribedAt: subscription.subscribedAt,
      mode: subscription.mode,
      ...(subscription.url !== undefined ? { url: subscription.url } : {}),
      ...(subscription.expiresAt !== undefined ? { expiresAt: subscription.expiresAt } : {}),
      ...(subscription.lastDeliveryAt !== undefined
        ? { lastDeliveryAt: subscription.lastDeliveryAt }
        : {}),
    }));
}

// Does an occurrence match the subscriber's filters?
//
// Only order.created has filters today. A filter the server does not recognise is ignored
// rather than treated as a match-all, but the argument schema rejects unknown fields
// already, so this is defence in depth rather than the normal path.
export function matchesFilters(
  name: EventName,
  args: Record<string, unknown>,
  data: Record<string, unknown>,
): boolean {
  if (name !== ORDER_CREATED) return true;

  const customerId = args.customerId;
  if (typeof customerId === "string" && customerId !== data.customerId) return false;

  const minTotal = args.minTotal;
  if (typeof minTotal === "number") {
    const total = typeof data.total === "string" ? Number(data.total) : Number.NaN;
    if (!Number.isFinite(total) || total < minTotal) return false;
  }

  return true;
}

export interface PlannedDelivery {
  outcome: DeliveryOutcome;
  // Present only for a webhook delivery that should be attempted now. The caller POSTs it
  // and then calls confirmDelivery(); the id is recorded only after the endpoint accepts.
  webhook?: WebhookTarget;
}

// Decides what should happen to one occurrence for this user, without writing anything.
//
// Not writing here is what makes a failed webhook retryable: if the POST fails, the queue
// redelivers the message, planDelivery says "delivered" again, and the endpoint is tried
// again. Only a 2xx followed by confirmDelivery() records the eventId.
export function planDelivery(
  state: EventState,
  event: DeliveredEvent,
  now = new Date(),
): PlannedDelivery {
  const definition = eventDefinition(event.name);
  if (!definition) return { outcome: "invalid" };

  const payload = definition.payload.safeParse(event.data);
  if (!payload.success) return { outcome: "invalid" };

  const subscription = state.subscriptions[event.name];
  if (!subscription || isExpired(subscription, now)) {
    return { outcome: "not_subscribed" };
  }

  // The event log is the delivery path for poll; only webhook subscribers are pushed.
  if (subscription.mode !== "webhook") return { outcome: "not_subscribed" };

  const data = payload.data as Record<string, unknown>;
  if (!matchesFilters(event.name, subscription.arguments, data)) {
    return { outcome: "filtered" };
  }

  if (state.delivered.includes(event.eventId)) return { outcome: "duplicate" };

  if (event.name === SALES_THRESHOLD_REACHED) {
    const period = data.period;
    if (typeof period !== "string") return { outcome: "invalid" };
    if (state.thresholds[period]) return { outcome: "already_sent" };
  }

  if (!subscription.url || !subscription.secret || !subscription.id) {
    return { outcome: "invalid" };
  }

  return {
    outcome: "delivered",
    webhook: { id: subscription.id, url: subscription.url, secret: subscription.secret },
  };
}

// Records an accepted delivery. Called after the webhook answered 2xx. Repeating it for an
// eventId that is already recorded changes nothing, so a queue retry cannot double-count.
export function confirmDelivery(
  state: EventState,
  event: DeliveredEvent,
  now = new Date(),
): EventState {
  if (state.delivered.includes(event.eventId)) return state;

  const delivered = [...state.delivered, event.eventId].slice(-DELIVERED_LIMIT);
  let thresholds = state.thresholds;

  if (event.name === SALES_THRESHOLD_REACHED) {
    const period = event.data.period;
    if (typeof period === "string") {
      thresholds = withThreshold(thresholds, period, event.eventId);
    }
  }

  const subscriptions = { ...state.subscriptions };
  const subscription = subscriptions[event.name];
  if (subscription) {
    subscriptions[event.name] = { ...subscription, lastDeliveryAt: now.toISOString() };
  }

  return { ...state, subscriptions, delivered, thresholds };
}

// Keeps the per-month map bounded. Two years of months is plenty of history for a record
// whose only job is "did this user already hear about this month's crossing"; older keys
// could never match a fresh delivery anyway.
function withThreshold(
  thresholds: Record<string, string>,
  period: string,
  eventId: string,
): Record<string, string> {
  const next = { ...thresholds, [period]: eventId };
  const periods = Object.keys(next).sort();
  while (periods.length > THRESHOLD_LIMIT) {
    const oldest = periods.shift();
    if (oldest) delete next[oldest];
  }
  return next;
}

// A compact summary for a tool response, so the model can read an event without the full
// payload when it only needs to know what happened.
export function summariseEvent(event: { name: EventName; data: Record<string, unknown> }): string {
  const data = event.data;
  if (event.name === ORDER_CREATED) {
    return `Order ${untrustedInline(String(data.orderId))} for ${untrustedInline(String(data.customerName))}: ${String(data.total)} ${String(data.currency)} (${String(data.lineCount)} lines) on ${String(data.orderDate)}.`;
  }
  if (event.name === SALES_THRESHOLD_REACHED) {
    return `${String(data.period)} sales reached ${String(data.total)} ${String(data.currency)} against a target of ${String(data.threshold)}.`;
  }
  return event.name;
}

// Re-exported so the Durable Object and tools do not import the whole catalog just for the
// two names they switch on.
export { ORDER_CREATED, SALES_THRESHOLD_REACHED };
export type { EventName, EventOccurrence };
