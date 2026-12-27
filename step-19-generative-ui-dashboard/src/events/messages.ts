// What travels on the events queue, and how the producer sends it.
//
// A tool never delivers an event itself. It appends an order and then puts one small
// message on the environment's events queue (EVENTS_QUEUE_NAME); the queue wakes this
// same Worker, which writes the event to the company's log and POSTs it to the webhook
// subscribers. A slow, dead or retrying subscriber therefore delays the queue, never the
// tool call.
//
// The tenant envelope is copied into every message. The consumer re-checks the sender's
// membership before it writes anything, and every key and object it then uses is named
// from `tenant.orgId` / `tenant.userId`, never from the event payload. That is what stops
// an event from one company being delivered to a subscriber in another.

import * as z from "zod/v4";
import { tenantKey, type TenantEnvelope } from "../tenant";
import { withSpan } from "../telemetry";
import type { EventOccurrence } from "./catalog";
export const EVENT_OCCURRENCE_KIND = "event.occurrence";

export interface EventMessage {
  kind: typeof EVENT_OCCURRENCE_KIND;
  v: 1;
  tenant: TenantEnvelope;
  event: {
    eventId: string;
    name: string;
    timestamp: string;
    data: Record<string, unknown>;
  };
}

// Queue messages are untrusted input, exactly like the import batches in step 12. The
// producer is our own code, but the consumer re-validates the shape before it touches
// Durable Object state, Neon or a webhook. The event's own payload is validated against
// the catalog after this, so a schema change in one place cannot slip through the other.
export const eventMessageSchema = z.object({
  kind: z.literal(EVENT_OCCURRENCE_KIND),
  v: z.literal(1),
  tenant: z.object({
    orgId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    userId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    requestId: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
  }),
  event: z.object({
    eventId: z.string().min(1).max(300),
    name: z.string().min(1).max(100),
    // An invalid timestamp would reach a timestamptz column and fail forever, so the
    // consumer refuses it up front rather than retrying a message that can never work.
    timestamp: z.string().datetime(),
    data: z.record(z.string(), z.unknown()),
  }),
});

export async function sendEventMessage(
  queue: Queue<EventMessage>,
  tenant: TenantEnvelope,
  event: EventOccurrence,
  queueName: string,
): Promise<void> {
  await withSpan(
    "queue.send events",
    () => queue.send({ kind: EVENT_OCCURRENCE_KIND, v: 1, tenant, event }),
    {
      "messaging.system": "cloudflare_queues",
      "messaging.operation": "send",
      "messaging.destination.name": queueName,
      "messaging.batch.message_count": 1,
    },
  );
}

// ---- Subscription index ---------------------------------------------------------------
//
// A Durable Object namespace cannot be listed: there is no "every object in this company".
// Webhook delivery therefore needs a small index of who subscribed to what. KV is a good
// fit because it is read-mostly and can be a minute stale: a stale entry only causes one
// delivery attempt that the object answers "not subscribed", and the consumer then deletes
// the entry. The key holds no secret; the webhook URL and signing secret stay in the
// object, which can only be reached from the verified identity.
//
// One key per (company, event, user), so listing a prefix lists exactly the subscribers of
// one event in one company. The user id is the last segment, validated before use.
export function eventSubscriptionPrefix(orgId: string, name: string): string {
  return `${tenantKey({ orgId }, "events", "sub", name)}:`;
}

export function eventSubscriptionKey(orgId: string, name: string, userId: string): string {
  return tenantKey({ orgId }, "events", "sub", name, userId);
}
