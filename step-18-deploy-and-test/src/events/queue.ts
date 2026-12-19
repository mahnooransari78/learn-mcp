// The events queue consumer: what happens after a tool puts an event on the queue.
//
// One message is one occurrence for one company. The handler:
//   1. treats the body as untrusted and re-validates it against the catalog;
//   2. checks that the eventId really names this company's fact, so a forged envelope
//      cannot route one company's event to another;
//   3. re-checks the sender's membership in the company right before the write;
//   4. appends the event to the company's durable log (poll and the fallback read it);
//   5. POSTs it to the company's webhook subscribers, and only those.
//
// Failure policy:
//   * A malformed body, an unknown event, a payload that does not match the catalog, or an
//     eventId from another company can never become valid: acknowledge and log.
//   * A webhook that fails is retried by the Queue. The eventId is recorded only after a
//     2xx, so the retry sends it again. Successful subscribers answer "duplicate" and are
//     skipped, so one dead endpoint does not re-notify everyone else.
//   * A database or Durable Object failure retries the whole message; the log insert is
//     idempotent and the object deduplicates.

import { tenantObjectName, isSafeId, type Directory, type TenantEnvelope } from "../tenant";
import type { TenantRoute } from "../db/router";
import type { UserState } from "../user-state/durable-object";
import { withSpan } from "../telemetry";
import {
  ORDER_CREATED,
  eventDefinition,
  orderCreatedEventId,
  salesThresholdReachedEventId,
  type EventName,
  type EventOccurrence,
} from "./catalog";
import { appendEvent } from "./log";
import {
  EVENTS_QUEUE,
  eventMessageSchema,
  eventSubscriptionPrefix,
  type EventMessage,
} from "./messages";
import { deliverWebhook } from "./webhook";
import { safeErrorMessage } from "../tools/errors";

export interface EventQueueDeps {
  // Membership and role, read from the auth database. Never taken from the message.
  directory: Pick<Directory, "roleOf">;
  // The step 7 tenant router: verified company -> that company's Neon connection.
  resolveTenant(orgId: string): Promise<TenantRoute>;
  // The per-user Durable Objects that hold subscriptions and deduplication state.
  userState: DurableObjectNamespace<UserState>;
  // The KV index of webhook subscribers. Undefined in a test or an environment without it.
  eventCache: KVNamespace | undefined;
}

export async function handleEventsQueue(
  batch: MessageBatch<unknown>,
  deps: EventQueueDeps,
): Promise<void> {
  for (const message of batch.messages) {
    const parsed = eventMessageSchema.safeParse(message.body);
    if (!parsed.success) {
      console.error("Discarding an event message with an invalid shape", {
        operation: "events.consume.invalid_message",
        messageId: message.id,
        attempts: message.attempts,
      });
      message.ack();
      continue;
    }

    const valid = validateEvent(parsed.data);
    if (!valid) {
      message.ack();
      continue;
    }

    try {
      await withSpan(
        "queue.consume events",
        async (span) => {
          span?.setAttributes({
            "messaging.system": "cloudflare_queues",
            "messaging.operation": "process",
            "messaging.destination.name": EVENTS_QUEUE,
            "messaging.message.id": message.id,
            "messaging.message.attempts": message.attempts,
            "events.name": valid.name,
          });
          await processMessage(valid, parsed.data.tenant, deps);
        },
      );
      message.ack();
    } catch (error) {
      // A transient database, Durable Object or network failure. Retrying is safe: the log
      // insert is idempotent and delivered event ids are not sent twice.
      console.error("Event delivery failed and will be retried", {
        operation: "events.consume",
        name: valid.name,
        error: safeErrorMessage(error),
      });
      message.retry();
    }
  }
}

// Re-checks the event against the catalog and against its own tenant envelope. Returns the
// typed occurrence, or null when the message can never become valid.
function validateEvent(message: EventMessage): EventOccurrence | null {
  const definition = eventDefinition(message.event.name);
  if (!definition) {
    console.error("Discarding an event this server does not publish", {
      operation: "events.consume.unknown_event",
      name: message.event.name,
    });
    return null;
  }

  const payload = definition.payload.safeParse(message.event.data);
  if (!payload.success) {
    console.error("Discarding an event whose payload does not match its schema", {
      operation: "events.consume.invalid_payload",
      name: message.event.name,
    });
    return null;
  }

  const event: EventOccurrence = {
    eventId: message.event.eventId,
    name: definition.name,
    timestamp: message.event.timestamp,
    data: payload.data as Record<string, unknown>,
  };

  // The eventId is built from the company and the upstream fact. Rebuilding it here means
  // a message whose envelope says company A but whose id was minted for company B is
  // dropped instead of being written into A's log or delivered to A's subscribers.
  if (!eventIdBelongsTo(event, message.tenant.orgId)) {
    console.error("Discarding an event whose id does not belong to its company", {
      operation: "events.consume.tenant_mismatch",
      name: event.name,
    });
    return null;
  }

  return event;
}

function eventIdBelongsTo(event: EventOccurrence, orgId: string): boolean {
  if (event.name === ORDER_CREATED) {
    const orderId = event.data.orderId;
    return typeof orderId === "string" && orderCreatedEventId(orgId, orderId) === event.eventId;
  }
  const period = event.data.period;
  return (
    typeof period === "string" && salesThresholdReachedEventId(orgId, period) === event.eventId
  );
}

async function processMessage(
  event: EventOccurrence,
  tenant: TenantEnvelope,
  deps: EventQueueDeps,
): Promise<void> {
  // Authority at run time: the user may have been removed after the order was saved. The
  // queue can run minutes later, so the role captured by the request is not trusted here.
  const role = await deps.directory.roleOf(tenant.orgId, tenant.userId);
  if (!role) {
    console.info("Event skipped because its sender is no longer a member of the company", {
      operation: "events.consume.sender_removed",
      name: event.name,
    });
    return;
  }

  const route = await deps.resolveTenant(tenant.orgId);
  const ctx = { connectionString: route.connectionString, orgId: tenant.orgId };
  await appendEvent(ctx, event);

  const failures = await deliverToSubscribers(ctx.orgId, event, deps);
  if (failures > 0) {
    // Throw after the successful deliveries so the Queue retries. Subscribers that already
    // accepted the event answer "duplicate" next time and are not sent it again.
    throw new Error(`${failures} webhook ${failures === 1 ? "delivery" : "deliveries"} failed.`);
  }
}

// Walks the KV index for this event in this company and delivers to each webhook
// subscriber. Returns how many deliveries failed.
async function deliverToSubscribers(
  orgId: string,
  event: EventOccurrence,
  deps: EventQueueDeps,
): Promise<number> {
  const cache = deps.eventCache;
  if (!cache) return 0;

  const prefix = eventSubscriptionPrefix(orgId, event.name);
  let failures = 0;
  let cursor: string | undefined;

  do {
    const page = await cache.list({ prefix, ...(cursor ? { cursor } : {}) });

    for (const key of page.keys) {
      const userId = key.name.slice(prefix.length);
      if (!isSafeId(userId)) {
        // A key we did not mint. Remove it rather than guess whose object to call.
        await cache.delete(key.name);
        continue;
      }

      const stub = deps.userState.getByName(tenantObjectName({ orgId, userId }));
      const plan = await stub.planEventDelivery(event);

      switch (plan.outcome) {
        case "not_subscribed":
          // Expired or unsubscribed: repair the index so the next event does less work.
          await cache.delete(key.name);
          break;
        case "delivered": {
          if (!plan.webhook) break;
          try {
            await deliverWebhook(plan.webhook, event);
            await stub.confirmEventDelivery(event);
          } catch (error) {
            failures += 1;
            console.error("Webhook delivery failed", {
              operation: "events.consume.webhook",
              name: event.name,
              error: safeErrorMessage(error),
            });
          }
          break;
        }
        default:
          // duplicate, filtered, already_sent or invalid: nothing to send.
          break;
      }
    }

    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  return failures;
}

// Kept for callers that want the event name type without importing the catalog.
export type { EventName };
