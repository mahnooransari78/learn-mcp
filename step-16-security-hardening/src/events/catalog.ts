import * as z from "zod/v4";
import { isSafeId } from "../tenant";

// The two events this server publishes.
//
// An event is a fact about the business ("an order was saved", "this month passed its
// target"), not a tool result and not a command. The server decides when a fact happened,
// mints a stable eventId for it, and a client that subscribed to that event name receives
// it later: by polling, on an open stream, or by webhook.
//
// This file is the single place where an event's shape is decided. `events/list` serves
// these descriptors to clients, the emitters build payloads that must parse against
// `payload`, and `list_recent_events` returns the same payloads to clients that have no
// Events support. If a field changes here, all three change with it.
//
// Two rules shape every field below.
//
//   * Payloads stay small: ids, totals and a name, never a full record. By the time a
//     model reads a payload it has left Neon for a Queue, possibly a webhook endpoint and
//     a client's own logs, and the spec treats it as untrusted input (book lesson 17.7).
//     A model that needs the full order calls list_orders with the orderId.
//
//   * Every field is actionable. It either names the thing that changed or says what to
//     fetch next. A payload field the model cannot use is a field that only widens the
//     injection surface.
//
// Field names are camelCase, unlike the snake_case of this server's tool arguments and
// results, because a payload is nested inside the protocol's EventOccurrence
// (`eventId`, `name`, `timestamp`, `data`), which is camelCase. Within one JSON object
// the model should not have to switch naming styles.

// The extension identifier advertised in server/discover. The prefix is reserved by the
// Events extension; clients that understand it send events/* requests only to a server
// that declared this.
export const EVENTS_EXTENSION = "io.modelcontextprotocol/events";

export const ORDER_CREATED = "order.created" as const;
export const SALES_THRESHOLD_REACHED = "sales.threshold_reached" as const;

export type EventName = typeof ORDER_CREATED | typeof SALES_THRESHOLD_REACHED;

// One delivered occurrence, exactly as the protocol defines it: the id of the upstream fact,
// the event name, when the server noticed it, and the payload. `cursor` and delivery
// metadata are added by whichever delivery mode is used, not stored in the queue.
export interface EventOccurrence {
  eventId: string;
  name: EventName;
  timestamp: string;
  data: Record<string, unknown>;
}

// The three ways a client can receive an event. An event type lists the modes it
// supports, and events/list publishes that list verbatim, so an array must never name a
// mode the server cannot serve. Push stays out until events/stream exists. Poll is the
// cheapest and the one that needs no server state; webhook is what ChatGPT supports today;
// list_recent_events is the fallback where a client supports neither.
export type DeliveryMode = "poll" | "push" | "webhook";

// Money travels as a decimal string for the same reason it does in every other response
// this server sends: Neon's NUMERIC is exact, and a JSON number would quietly round cents.
const amount = z
  .string()
  .regex(/^\d+\.\d{2}$/)
  .describe('Exact amount in the company currency, as a decimal string such as "1250.00".');

const currency = z
  .string()
  .regex(/^[A-Z]{3}$/)
  .describe("ISO 4217 currency code, such as USD.");

const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe("Calendar date, YYYY-MM-DD.");

const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .describe("Month, YYYY-MM.");

// ---------------------------------------------------------------------------
// order.created
// ---------------------------------------------------------------------------

// Fires once per saved order, immediately after create_order or submit_draft commits.
// The order and the event share one transaction, so a failed order never announces
// itself and a saved order never loses its event.
//
// The payload answers "what was sold, to whom, for how much" without another call, and
// carries the orderId for anything more (lines, prices, products). It deliberately holds
// no email, phone, street address or line detail: those are neither needed to triage the
// event nor safe to copy into a queue and a webhook body.
export const orderCreatedArgumentsSchema = z.strictObject({
  customerId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "Only hear about this customer's orders. Get the id from list_orders or get_sales_summary.",
    ),
  minTotal: z
    .number()
    .min(0)
    .max(1_000_000_000)
    .optional()
    .describe("Only hear about orders whose total is at least this amount, in the company currency."),
});

export const orderCreatedPayloadSchema = z.object({
  orderId: z
    .string()
    .uuid()
    .describe("The saved order. Pass it to list_orders to see its lines and prices."),
  orderDate: calendarDate,
  customerId: z.string().uuid().describe("Customer who placed the order."),
  customerName: z
    .string()
    .min(1)
    .max(200)
    .describe("Customer name, so the model can say who ordered without a second call."),
  total: amount,
  currency,
  lineCount: z.number().int().min(1).max(100).describe("How many order lines the order has."),
});

export type OrderCreatedArguments = z.infer<typeof orderCreatedArgumentsSchema>;
export type OrderCreatedPayload = z.infer<typeof orderCreatedPayloadSchema>;

// ---------------------------------------------------------------------------
// sales.threshold_reached
// ---------------------------------------------------------------------------

// Fires once per company per month, when that month's sales total first reaches
// company_settings.sales_threshold. The threshold is a per-company setting, so the event
// has no useful per-subscriber filter: either the company passed its target or it did
// not. The arguments schema is therefore empty, and the model chooses the event, not a
// filter, to opt in.
//
// The month is part of the eventId, so the same crossing cannot be announced twice: a
// second emit for that month is the same upstream fact, and subscribers discard the copy.
//
// Filters are a strict object: a misspelled key must be an error, not silently stripped
// into "no filter", which would quietly widen what the subscriber hears.
export const salesThresholdReachedArgumentsSchema = z.strictObject({});

export const salesThresholdReachedPayloadSchema = z.object({
  period: month.describe("The month that crossed its target, YYYY-MM."),
  total: amount.describe("Sales total for the month when the crossing was detected."),
  threshold: amount.describe("The company's target for the month, from its settings."),
  currency,
  crossedAt: z
    .string()
    .datetime()
    .describe("When the server noticed the crossing, so the model can say how recent it is."),
});

export type SalesThresholdReachedArguments = z.infer<typeof salesThresholdReachedArgumentsSchema>;
export type SalesThresholdReachedPayload = z.infer<typeof salesThresholdReachedPayloadSchema>;

// ---------------------------------------------------------------------------
// Event ids
// ---------------------------------------------------------------------------

// eventId identifies the upstream fact, not the delivery. A retried queue message, a
// webhook retry and a poll backfill all carry the same value, which is what lets a
// subscriber discard the copy. The extension scopes deduplication to a subscription.
//
// The company is part of every id on purpose. These ids are stored in Durable Object
// state and in the event log, and this repository's rule is that every key starts with
// the tenant, so two companies can never collide even if a filter is wrong one day.
export function orderCreatedEventId(orgId: string, orderId: string): string {
  if (!isSafeId(orgId)) {
    throw new Error("orderCreatedEventId() needs a safe orgId from the verified identity.");
  }
  return `order:${orgId}:${orderId}:created`;
}

export function salesThresholdReachedEventId(orgId: string, period: string): string {
  if (!isSafeId(orgId)) {
    throw new Error("salesThresholdReachedEventId() needs a safe orgId from the verified identity.");
  }
  if (!month.safeParse(period).success) {
    throw new Error(`salesThresholdReachedEventId() needs a YYYY-MM period, got: ${period}`);
  }
  return `threshold:${orgId}:${period}`;
}

// ---------------------------------------------------------------------------
// Descriptors for events/list
// ---------------------------------------------------------------------------

// One event type as the protocol describes it. `inputSchema` is what a subscriber may
// pass as `arguments`; `payloadSchema` is the `data` it will receive. Both are JSON
// Schema, generated from the Zod schemas above so the published contract and the runtime
// validation cannot drift apart.
export interface EventDefinition {
  readonly name: EventName;
  readonly title: string;
  readonly description: string;
  readonly delivery: readonly DeliveryMode[];
  readonly arguments: z.ZodObject<z.ZodRawShape>;
  readonly payload: z.ZodObject<z.ZodRawShape>;
}

export const eventDefinitions: readonly EventDefinition[] = [
  {
    name: ORDER_CREATED,
    title: "Order created",
    description:
      "Fires when a sales order is saved for the company. The payload names the order, " +
      "the customer and the total; it does not contain personal contact details or order " +
      "lines, which the model can read with list_orders when it needs them.",
    delivery: ["poll", "webhook"],
    arguments: orderCreatedArgumentsSchema,
    payload: orderCreatedPayloadSchema,
  },
  {
    name: SALES_THRESHOLD_REACHED,
    title: "Sales threshold reached",
    description:
      "Fires once a month, when the company's sales for that month first reach the target " +
      "in its settings. Useful for a manager who wants to be told the target was met " +
      "instead of asking for the total every day.",
    delivery: ["poll", "webhook"],
    arguments: salesThresholdReachedArgumentsSchema,
    payload: salesThresholdReachedPayloadSchema,
  },
];

export interface EventDescriptor {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly delivery: readonly DeliveryMode[];
  readonly inputSchema: Record<string, unknown>;
  readonly payloadSchema: Record<string, unknown>;
}

// The exact entries events/list returns, computed once: the schema conversion is pure and
// the catalog is static, so no request should pay for it twice.
//
// `$schema` is dropped: the descriptor is already inside a field that the protocol
// defines as JSON Schema, and repeating the dialect adds noise to what the model reads.
function publishedSchema(schema: z.ZodObject<z.ZodRawShape>, io: "input" | "output") {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, { io }) as Record<string, unknown>;
  return rest;
}

export const eventDescriptors: readonly EventDescriptor[] = eventDefinitions.map((event) => ({
  name: event.name,
  title: event.title,
  description: event.description,
  delivery: event.delivery,
  // Arguments are an input contract, payloads an output one. The option only matters for
  // schemas with defaults or transforms, which these deliberately avoid: a payload the
  // server sends must be a payload a subscriber could have seen described beforehand.
  inputSchema: publishedSchema(event.arguments, "input"),
  payloadSchema: publishedSchema(event.payload, "output"),
}));

export function eventDefinition(name: string): EventDefinition | undefined {
  return eventDefinitions.find((event) => event.name === name);
}
