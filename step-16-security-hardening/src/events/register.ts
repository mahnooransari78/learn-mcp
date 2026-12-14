// The Events extension on the wire: events/list, events/poll, events/subscribe and
// events/unsubscribe.
//
// The MCP SDK at this version has no Events helpers, so the methods are registered on the
// low-level server the same way Tasks are in step 14. The extension is advertised in
// server/discover capabilities; clients that do not declare it are refused here, mirroring
// the Tasks handlers.
//
// What this server supports today:
//   * poll: stateless request/response against the company's event log, with a cursor.
//   * webhook: the client registers an https callback and the Queue POSTs signed events.
//   * push (events/stream) is not implemented yet, so it is not advertised in delivery.
//
// Webhook hardening: the callback address passes `assertSafeFetchUrl` (https, a public
// hostname, no credentials, the standard port) when it is subscribed and again when it is
// delivered, and delivery never follows a redirect. This handler also enforces the parts a
// subscription needs to be safe and honest: a Standard Webhooks secret and a finite refresh
// deadline. This server keeps one webhook subscription per (user, event): a second
// endpoint for the same event replaces the first. Supporting several endpoints per user
// would mean storing a list, keyed by the subscription id.

import { CLIENT_CAPABILITIES_META_KEY, type McpServer, type ServerCapabilities, type ServerContext } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { TenantContext } from "../db/tenant";
import { assertSafeFetchUrl } from "../safe-fetch-url";
import { isSafeId, type Identity } from "../tenant";
import { userStateStub } from "../user-state/stub";
import type { UserState } from "../user-state/durable-object";
import {
  EVENTS_EXTENSION,
  eventDefinition,
  eventDescriptors,
  type EventName,
} from "./catalog";
import { InvalidCursorError, readEventsAfter } from "./log";
import { eventSubscriptionKey } from "./messages";

// The server's default and bounds for a webhook subscription. The client suggests a TTL,
// but the server grants it: these values decide how much state the server promises to keep.
const DEFAULT_TTL_MS = 60 * 60 * 1000;
const MIN_TTL_MS = 60 * 1000;
const MAX_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 15_000;
// The subscriber index entry is a hint, not the subscription. It outlives the longest
// granted TTL so a refresh never loses it, and expires on its own if the client disappears
// and the consumer never gets another event to prune it.
const SUBSCRIPTION_INDEX_TTL_SECONDS = 2 * 24 * 60 * 60;

const ListParams = z.object({
  cursor: z.string().nullable().optional(),
});

const PollParams = z.object({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).default({}),
  cursor: z.string().nullable().default(null),
  maxAgeMs: z.number().int().positive().optional(),
  maxEvents: z.number().int().min(1).max(50).optional(),
});

const WebhookDelivery = z.object({
  mode: z.literal("webhook"),
  url: z.string().url(),
  secret: z.string(),
});

const SubscribeParams = z.object({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).default({}),
  delivery: WebhookDelivery,
  cursor: z.string().nullable().optional(),
  maxAgeMs: z.number().int().positive().optional(),
  ttlMs: z.number().int().positive().nullable().optional(),
});

const UnsubscribeParams = z.object({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).optional(),
  delivery: z.object({ url: z.string().url(), mode: z.literal("webhook").optional() }),
});

// Whether the client declared the extension in its per-request capabilities. Node tests
// call tools without `ctx.mcpReq`, in which case the client cannot support Events.
export function clientSupportsEvents(ctx: ServerContext): boolean {
  // The envelope is keyed by the reserved `_meta` names themselves, so the client's
  // capabilities live under the full io.modelcontextprotocol/clientCapabilities key.
  const envelope = ctx.mcpReq?.envelope as Record<string, unknown> | undefined;
  const capabilities = envelope?.[CLIENT_CAPABILITIES_META_KEY] as
    | { extensions?: Record<string, unknown> }
    | undefined;
  return Boolean(capabilities?.extensions?.[EVENTS_EXTENSION]);
}

function requireEvents(ctx: ServerContext): void {
  if (!clientSupportsEvents(ctx)) {
    throw new Error(
      "The Events extension is not supported by this client. Use list_recent_events to read saved events instead.",
    );
  }
}

function definitionFor(name: string) {
  const definition = eventDefinition(name);
  if (!definition) throw new Error(`There is no event called ${name}.`);
  return definition;
}

// A webhook secret is the client's, in Standard Webhooks form: whsec_ + base64 of 24 to 64
// random bytes. The server never generates one, and refusing anything else keeps a weak
// hand-picked secret out of the delivery path.
export function isValidWebhookSecret(secret: string): boolean {
  if (!secret.startsWith("whsec_")) return false;
  const body = secret.slice("whsec_".length);
  if (!/^[A-Za-z0-9+/]{32,88}={0,2}$/.test(body)) return false;
  try {
    const decoded = atob(body);
    return decoded.length >= 24 && decoded.length <= 64;
  } catch {
    return false;
  }
}

// Canonical JSON gives the same string for the same arguments whatever order the client
// wrote the keys in, so the derived subscription id is stable across refreshes.
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

// The extension says `id` is server-derived and deterministic over the subscription key:
// (principal, url, name, arguments). It is a routing handle, not a capability.
export async function webhookSubscriptionId(
  identity: Pick<Identity, "orgId" | "userId">,
  url: string,
  name: EventName,
  args: Record<string, unknown>,
): Promise<string> {
  const key = `${identity.orgId}:${identity.userId}\n${url}\n${name}\n${canonicalJson(args)}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `sub_${hex.slice(0, 24)}`;
}

function grantTtl(requested: number | null | undefined): number {
  if (typeof requested !== "number") return DEFAULT_TTL_MS;
  return Math.max(MIN_TTL_MS, Math.min(MAX_TTL_MS, requested));
}

export function registerEvents(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  userState: DurableObjectNamespace<UserState>,
  eventCache: KVNamespace | undefined,
): void {
  const mcpServer = server.server;
  const state = userStateStub(identity, userState);

  // Advertise the extension. `listChanged` stays false: this step's event catalog is
  // static, so there is no notifications/events/list_changed to send.
  mcpServer.registerCapabilities({
    extensions: { [EVENTS_EXTENSION]: { listChanged: false } },
  } as unknown as ServerCapabilities);

  // events/list: the two event types, with their argument and payload schemas. No
  // pagination: the catalog is a handful of events.
  mcpServer.setRequestHandler("events/list", { params: ListParams }, async (_params, ctx) => {
    requireEvents(ctx);
    return {
      resultType: "complete" as const,
      events: eventDescriptors,
    };
  });

  // events/poll: read from the durable log after the cursor. The first poll (cursor null)
  // returns nothing and a cursor for later, so a client never re-reads months of history.
  //
  // Poll keeps no subscription in the Durable Object. The log plus the client's cursor is
  // the whole state, and storing a "poll subscription" under the same key as a webhook one
  // would let a poll silently replace the user's webhook endpoint.
  mcpServer.setRequestHandler("events/poll", { params: PollParams }, async (params, ctx) => {
    requireEvents(ctx);
    const definition = definitionFor(params.name);
    if (!definition.delivery.includes("poll")) {
      throw new Error(`${params.name} does not support poll delivery.`);
    }

    const args = definition.arguments.parse(params.arguments ?? {}) as Record<string, unknown>;

    try {
      const result = await readEventsAfter(tenantCtx, {
        name: params.name as EventName,
        arguments: args,
        // A transport that applies the schema default sends null; a direct call may send
        // undefined. Both mean "start from now", never "replay from zero".
        cursor: params.cursor ?? null,
        maxEvents: params.maxEvents ?? 25,
        ...(params.maxAgeMs !== undefined ? { maxAgeMs: params.maxAgeMs } : {}),
      });
      return {
        resultType: "complete" as const,
        events: result.events.map((event) => ({
          eventId: event.eventId,
          name: event.name,
          timestamp: event.timestamp,
          data: event.data,
        })),
        cursor: result.cursor,
        truncated: result.truncated,
        hasMore: result.hasMore,
        nextPollMs: DEFAULT_POLL_INTERVAL_MS,
      };
    } catch (error) {
      if (error instanceof InvalidCursorError) throw new Error(error.message);
      throw error;
    }
  });

  // events/subscribe: register a webhook. Idempotent on (principal, url, name, arguments):
  // a refresh with the same key updates the secret and TTL in place.
  mcpServer.setRequestHandler(
    "events/subscribe",
    { params: SubscribeParams },
    async (params, ctx) => {
      requireEvents(ctx);
      if (!eventCache) {
        throw new Error("Webhook subscriptions are not configured on this server.");
      }

      const definition = definitionFor(params.name);
      if (!definition.delivery.includes("webhook")) {
        throw new Error(`${params.name} does not support webhook delivery.`);
      }
      if (!isSafeId(identity.userId) || !isSafeId(identity.orgId)) {
        throw new Error("The access token does not identify a safe company and user.");
      }

      // Validate the address before it is stored: https, a public hostname, no credentials,
      // the standard port. The Queue re-checks it at delivery (src/events/webhook.ts).
      try {
        assertSafeFetchUrl(params.delivery.url, "The webhook URL");
      } catch (error) {
        throw new Error(error instanceof Error ? error.message : "The webhook URL is not allowed.");
      }
      if (!isValidWebhookSecret(params.delivery.secret)) {
        throw new Error(
          "delivery.secret must be a Standard Webhooks secret: whsec_ followed by base64 of 24 to 64 random bytes.",
        );
      }

      const args = definition.arguments.parse(params.arguments ?? {}) as Record<string, unknown>;
      const name = params.name as EventName;
      const id = await webhookSubscriptionId(identity, params.delivery.url, name, args);
      const grantedTtl = grantTtl(params.ttlMs);
      const refreshBefore = new Date(Date.now() + grantedTtl).toISOString();

      const subscribed = await state.subscribeToEvent(name, args, {
        mode: "webhook",
        url: params.delivery.url,
        secret: params.delivery.secret,
        id,
        expiresAt: refreshBefore,
      });
      if (!subscribed.ok) throw new Error(subscribed.message ?? "The event could not be subscribed.");

      // The index is what lets the queue find this subscriber without listing every
      // Durable Object in the company. It holds no secret.
      await eventCache.put(eventSubscriptionKey(identity.orgId, name, identity.userId), "1", {
        expirationTtl: SUBSCRIPTION_INDEX_TTL_SECONDS,
      });

      return {
        resultType: "complete" as const,
        id,
        refreshBefore,
        // This server does not replay webhook deliveries from a cursor; poll is the mode
        // with cursor-based resumption. Saying so here is honest, and the field is allowed
        // to be null for an event type without webhook replay. A client that asked to
        // resume from a cursor is told its history was truncated, because that gap is real.
        cursor: null,
        truncated: params.cursor != null,
      };
    },
  );

  // events/unsubscribe: remove this endpoint's subscription. Idempotent: an already gone
  // subscription still acknowledges. A URL is required so one client cannot remove another
  // endpoint's subscription to the same event.
  mcpServer.setRequestHandler(
    "events/unsubscribe",
    { params: UnsubscribeParams },
    async (params, ctx) => {
      requireEvents(ctx);
      const definition = definitionFor(params.name);
      const name = definition.name;

      const removed = await state.unsubscribeFromEvent(name, params.delivery.url);
      if (removed && eventCache) {
        await eventCache.delete(eventSubscriptionKey(identity.orgId, name, identity.userId));
      }

      return { resultType: "complete" as const };
    },
  );
}
