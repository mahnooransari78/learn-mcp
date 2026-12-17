import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { CLIENT_CAPABILITIES_META_KEY, type McpServer, type ServerContext } from "@modelcontextprotocol/server";
import type { TenantContext } from "../src/db/tenant.js";
import type { Identity } from "../src/tenant.js";
import {
  EVENTS_EXTENSION,
  ORDER_CREATED,
  orderCreatedEventId,
  type EventOccurrence,
} from "../src/events/catalog.js";
import { appendEvent } from "../src/events/log.js";
import { registerEvents, webhookSubscriptionId } from "../src/events/register.js";
import type { UserState } from "../src/user-state/durable-object.js";
import {
  addSubscription,
  emptyEventState,
  removeSubscription,
  type EventName,
  type SubscriptionDetail,
  type EventState,
} from "../src/user-state/events.js";

// The Events handlers, called the way the MCP runtime calls them, with a client that
// declares the extension and a fake Durable Object namespace. The event log is the real
// one on the step-17 branch, written as app_connector, so the poll case runs behind
// row-level security.

const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("APP_DATABASE_URL must point at the app_connector role on the step-17 branch.");
}

const ORG = `test_events_register_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
const SECRET = `whsec_${Buffer.alloc(32, 11).toString("base64")}`;

const MEMBER: Identity = { userId: "user_events_member", orgId: ORG, role: "member", tier: "shared" };

type Handler = (params: unknown, ctx: ServerContext) => Promise<unknown>;

function eventsClient(): ServerContext {
  return {
    mcpReq: { envelope: { [CLIENT_CAPABILITIES_META_KEY]: { extensions: { [EVENTS_EXTENSION]: {} } } } },
  } as unknown as ServerContext;
}

function plainClient(): ServerContext {
  return { mcpReq: { envelope: { [CLIENT_CAPABILITIES_META_KEY]: {} } } } as unknown as ServerContext;
}

class FakeObject {
  state: EventState = emptyEventState();

  async listEventSubscriptions() {
    return [];
  }

  async subscribeToEvent(name: EventName, args: Record<string, unknown>, detail: SubscriptionDetail) {
    const result = addSubscription(this.state, name, args, detail, new Date());
    if (result.ok) this.state = result.state;
    return { ok: result.ok, ...(result.message ? { message: result.message } : {}) };
  }

  async unsubscribeFromEvent(name: EventName, url?: string) {
    const result = removeSubscription(this.state, name, url);
    this.state = result.state;
    return result.removed;
  }
}

class FakeKV {
  readonly entries = new Map<string, string>();

  async put(key: string, value: string): Promise<void> {
    this.entries.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }
}

function handlersFor(identity: Identity) {
  const handlers = new Map<string, Handler>();
  const objects = new Map<string, FakeObject>();
  const kv = new FakeKV();

  const server = {
    server: {
      registerCapabilities() {},
      setRequestHandler(method: string, _options: unknown, handler: Handler) {
        handlers.set(method, handler);
      },
    },
  } as unknown as McpServer;

  const namespace = {
    getByName(name: string) {
      let object = objects.get(name);
      if (!object) {
        object = new FakeObject();
        objects.set(name, object);
      }
      return object;
    },
  } as unknown as DurableObjectNamespace<UserState>;

  const tenantCtx: TenantContext = { connectionString: databaseUrl!, orgId: identity.orgId };
  registerEvents(server, identity, tenantCtx, namespace, kv as unknown as KVNamespace);

  return { handlers, objects, kv };
}

async function call(
  world: ReturnType<typeof handlersFor>,
  method: string,
  params: unknown,
  ctx: ServerContext = eventsClient(),
): Promise<unknown> {
  const handler = world.handlers.get(method);
  assert.ok(handler, `${method} must be registered`);
  return handler(params, ctx);
}

function makeEvent(orderId = randomUUID()): EventOccurrence {
  return {
    eventId: orderCreatedEventId(ORG, orderId),
    name: ORDER_CREATED,
    timestamp: new Date().toISOString(),
    data: {
      orderId,
      orderDate: "2026-12-12",
      customerId: randomUUID(),
      customerName: "Karachi Hardware",
      total: "1250.00",
      currency: "PKR",
      lineCount: 2,
    },
  };
}

test("events/list publishes the catalog to a client that declares the extension", async () => {
  const world = handlersFor(MEMBER);
  const result = (await call(world, "events/list", {})) as {
    resultType: string;
    events: Array<{ name: string }>;
  };

  assert.strictEqual(result.resultType, "complete");
  assert.deepStrictEqual(
    result.events.map((event) => event.name),
    ["order.created", "sales.threshold_reached"],
  );
});

test("a client without the Events extension is refused", async () => {
  const world = handlersFor(MEMBER);
  await assert.rejects(() => call(world, "events/list", {}, plainClient()), /not supported/i);
});

test("events/subscribe records a webhook in the user's object and the company index", async () => {
  const world = handlersFor(MEMBER);
  const url = "https://hooks.example.com/stockroom";

  const result = (await call(world, "events/subscribe", {
    name: ORDER_CREATED,
    arguments: { minTotal: 1000 },
    delivery: { mode: "webhook", url, secret: SECRET },
    ttlMs: 60_000,
  })) as { id: string; refreshBefore: string; resultType: string; cursor: null; truncated: boolean };

  assert.strictEqual(result.resultType, "complete");
  assert.match(result.id, /^sub_[0-9a-f]{24}$/);
  assert.ok(Date.parse(result.refreshBefore) > Date.now());
  // No cursor was supplied, so there is no gap to report: webhooks start from now.
  assert.strictEqual(result.cursor, null);
  assert.strictEqual(result.truncated, false);

  // A client that asks to resume webhooks from a cursor is told the gap is real: this
  // server does not replay webhook deliveries, and poll is the resumable mode.
  const resumed = (await call(world, "events/subscribe", {
    name: ORDER_CREATED,
    arguments: { minTotal: 1000 },
    delivery: { mode: "webhook", url, secret: SECRET },
    cursor: "42",
  })) as { cursor: null; truncated: boolean };
  assert.strictEqual(resumed.cursor, null);
  assert.strictEqual(resumed.truncated, true);

  // The deterministic id is derived from (principal, url, name, arguments).
  assert.strictEqual(
    result.id,
    await webhookSubscriptionId(MEMBER, url, ORDER_CREATED, { minTotal: 1000 }),
  );

  const object = world.objects.get(`org:${ORG}:user:${MEMBER.userId}`);
  assert.ok(object, "the subscription belongs in the user's object");
  assert.deepStrictEqual(object.state.subscriptions[ORDER_CREATED]?.arguments, { minTotal: 1000 });

  // The index is what the queue walks. It holds no secret.
  assert.deepStrictEqual([...world.kv.entries.keys()], [
    `org:${ORG}:events:sub:${ORDER_CREATED}:${MEMBER.userId}`,
  ]);
  assert.ok(![...world.kv.entries.values()].some((value) => value.includes("whsec_")));
});

test("events/subscribe refuses a callback inside the server's own network", async () => {
  const world = handlersFor(MEMBER);

  for (const url of [
    "https://127.0.0.1/hook",
    "https://10.0.0.7/hook",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/hook",
    "https://billing.internal/hook",
  ]) {
    await assert.rejects(
      () =>
        call(world, "events/subscribe", {
          name: ORDER_CREATED,
          delivery: { mode: "webhook", url, secret: SECRET },
        }),
      /IP address|public hostname|internal/,
      url,
    );
  }

  // A refused address stores nothing: no subscription and no index entry.
  assert.strictEqual(world.kv.entries.size, 0);
  for (const object of world.objects.values()) {
    assert.deepStrictEqual(object.state.subscriptions, {});
  }
});

test("events/subscribe refuses an insecure URL and a weak secret", async () => {
  const world = handlersFor(MEMBER);

  await assert.rejects(
    () =>
      call(world, "events/subscribe", {
        name: ORDER_CREATED,
        delivery: { mode: "webhook", url: "http://hooks.example.com/stockroom", secret: SECRET },
      }),
    /https/,
  );

  await assert.rejects(
    () =>
      call(world, "events/subscribe", {
        name: ORDER_CREATED,
        delivery: {
          mode: "webhook",
          url: "https://hooks.example.com/stockroom",
          secret: "whsec_too-short",
        },
      }),
    /whsec_/,
  );
});

test("events/unsubscribe removes the endpoint's subscription", async () => {
  const world = handlersFor(MEMBER);
  const url = "https://hooks.example.com/stockroom";

  await call(world, "events/subscribe", {
    name: ORDER_CREATED,
    delivery: { mode: "webhook", url, secret: SECRET },
  });
  const result = (await call(world, "events/unsubscribe", {
    name: ORDER_CREATED,
    delivery: { url },
  })) as { resultType: string };

  assert.strictEqual(result.resultType, "complete");
  assert.deepStrictEqual(world.objects.get(`org:${ORG}:user:${MEMBER.userId}`)?.state.subscriptions, {});
  assert.deepStrictEqual([...world.kv.entries.keys()], []);
});

test("events/poll serves this company's log from a cursor", async () => {
  const world = handlersFor(MEMBER);

  const first = (await call(world, "events/poll", { name: ORDER_CREATED })) as {
    events: unknown[];
    cursor: string | null;
    nextPollMs: number;
  };
  assert.deepStrictEqual(first.events, []);
  assert.ok(first.cursor);
  assert.ok(first.nextPollMs > 0);

  const event = makeEvent();
  await appendEvent({ connectionString: databaseUrl!, orgId: ORG }, event);

  const second = (await call(world, "events/poll", {
    name: ORDER_CREATED,
    cursor: first.cursor,
  })) as { events: Array<{ eventId: string; name: string }>; cursor: string };

  assert.strictEqual(second.events.length, 1);
  assert.strictEqual(second.events[0]?.eventId, event.eventId);
  assert.strictEqual(second.events[0]?.name, ORDER_CREATED);
  assert.notStrictEqual(second.cursor, first.cursor);
});

test("events/poll rejects an unknown event name", async () => {
  const world = handlersFor(MEMBER);
  await assert.rejects(
    () => call(world, "events/poll", { name: "order.deleted" }),
    /There is no event called/,
  );
});
