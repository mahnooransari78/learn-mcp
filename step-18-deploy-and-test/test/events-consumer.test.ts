import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { Client } from "pg";
import type { TenantContext } from "../src/db/tenant.js";
import type { TenantRoute } from "../src/db/router.js";
import {
  ORDER_CREATED,
  orderCreatedEventId,
  type EventOccurrence,
} from "../src/events/catalog.js";
import { readEventsAfter } from "../src/events/log.js";
import {
  EVENT_OCCURRENCE_KIND,
  eventSubscriptionKey,
  type EventMessage,
} from "../src/events/messages.js";
import { handleEventsQueue, type EventQueueDeps } from "../src/events/queue.js";
import type { UserState } from "../src/user-state/durable-object.js";
import {
  addSubscription,
  confirmDelivery,
  emptyEventState,
  planDelivery,
  type EventState,
} from "../src/user-state/events.js";
import { FakeDirectory } from "./fakes.js";

// The consumer writes the event log as app_connector, the role the Worker really uses. The
// owner role has BYPASSRLS, so it could not prove that one company's event never lands in
// another company's stream.
function requireDatabaseUrl(): string {
  const url = process.env.APP_DATABASE_URL;
  if (!url) {
    throw new Error(
      "APP_DATABASE_URL must point at app_connector on the step-18 branch. " +
        "The owner role has BYPASSRLS and cannot prove tenant isolation.",
    );
  }
  return url;
}

const databaseUrl = requireDatabaseUrl();

const db = new Client({ connectionString: databaseUrl });
await db.connect();
after(async () => {
  await db.end().catch(() => undefined);
});

const RUN = randomUUID().replace(/-/g, "").slice(0, 10);
let fixtureCount = 0;

const SECRET = `whsec_${Buffer.alloc(32, 5).toString("base64")}`;

async function withTenant<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
  await db.query("BEGIN");
  await db.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  try {
    const result = await fn();
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

async function countEvents(orgId: string, eventId?: string): Promise<number> {
  return withTenant(orgId, async () => {
    const { rows } = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM public.event_log
       WHERE org_id = $1 ${eventId ? "AND event_id = $2" : ""}`,
      eventId ? [orgId, eventId] : [orgId],
    );
    return Number(rows[0]?.count ?? "0");
  });
}

interface Subscriber {
  userId: string;
  url: string;
}

// One company's world: members we can remove later, and a unique id per fixture so repeated
// local runs never collide.
function makeOrg(directory: FakeDirectory, subscribers: Subscriber[]): string {
  fixtureCount += 1;
  const orgId = `test_events_${RUN}_${fixtureCount}`;
  for (const subscriber of subscribers) directory.add(orgId, subscriber.userId, "member");
  return orgId;
}

class FakeKV {
  readonly entries = new Map<string, string>();

  async put(key: string, value: string): Promise<void> {
    this.entries.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }

  // The consumer pages through the index. One page of 100 is enough for these fixtures,
  // but the shape (including list_complete) is the real one.
  async list(options: { prefix: string; cursor?: string }): Promise<{
    keys: Array<{ name: string }>;
    list_complete: boolean;
    cursor?: string;
  }> {
    const names = [...this.entries.keys()]
      .filter((name) => name.startsWith(options.prefix))
      .sort();
    const start = options.cursor ? Number(options.cursor) : 0;
    const page = names.slice(start, start + 100);
    const next = start + page.length;
    return {
      keys: page.map((name) => ({ name })),
      list_complete: next >= names.length,
      ...(next < names.length ? { cursor: String(next) } : {}),
    };
  }
}

interface FakeObject {
  state: EventState;
  planEventDelivery(event: EventOccurrence): Promise<ReturnType<typeof planDelivery>>;
  confirmEventDelivery(event: EventOccurrence): Promise<void>;
}

interface World {
  deps: EventQueueDeps;
  objectFor(orgId: string, userId: string): FakeObject;
  kv: FakeKV;
  posts: Array<{ url: string; eventId: string }>;
  failUrls: Set<string>;
}

// An in-memory stand-in for the UserState namespace. Each object applies the same pure rules
// the real Durable Object uses, so this exercises fan-out, filters and deduplication without
// starting workerd.
function eventWorld(directory: FakeDirectory): World {
  const objects = new Map<string, FakeObject>();
  const kv = new FakeKV();
  const posts: Array<{ url: string; eventId: string }> = [];
  const failUrls = new Set<string>();

  const objectsByName = {
    getByName(name: string): FakeObject {
      let object = objects.get(name);
      if (!object) {
        object = {
          state: emptyEventState(),
          async planEventDelivery(event) {
            return planDelivery(this.state, event);
          },
          async confirmEventDelivery(event) {
            this.state = confirmDelivery(this.state, event);
          },
        };
        objects.set(name, object);
      }
      return object;
    },
  };
  const namespace = objectsByName as unknown as DurableObjectNamespace<UserState>;

  const route = (orgId: string): Promise<TenantRoute> =>
    Promise.resolve({
      orgId,
      tier: "shared" as const,
      databaseBinding: "HYPERDRIVE",
      connectionString: databaseUrl,
    });

  return {
    deps: {
      directory,
      resolveTenant: route,
      userState: namespace,
      eventCache: kv as unknown as KVNamespace,
    },
    objectFor(orgId, userId) {
      return objectsByName.getByName(`org:${orgId}:user:${userId}`);
    },
    kv,
    posts,
    failUrls,
  };
}

async function subscribe(
  world: World,
  orgId: string,
  subscriber: Subscriber,
  url = subscriber.url,
): Promise<void> {
  world.objectFor(orgId, subscriber.userId).state = addSubscription(
    emptyEventState(),
    ORDER_CREATED,
    {},
    { mode: "webhook", url, secret: SECRET, id: `sub_${subscriber.userId}` },
    new Date(),
  ).state;
  await world.kv.put(eventSubscriptionKey(orgId, ORDER_CREATED, subscriber.userId), "1");
}

// The consumer's outbound fetch. It records what would have been delivered and can fail a
// chosen endpoint, so the retry path is tested without a network call.
const realFetch = globalThis.fetch;
function stubFetch(world: World): void {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { eventId?: string };
    const target = String(url);
    if (world.failUrls.has(target)) return new Response("down", { status: 503 });
    world.posts.push({ url: target, eventId: body.eventId ?? "" });
    return new Response("ok", { status: 200 });
  }) as typeof fetch;
}
after(() => {
  globalThis.fetch = realFetch;
});

function makeOrderEvent(orgId: string, orderId = randomUUID()): EventOccurrence {
  return {
    eventId: orderCreatedEventId(orgId, orderId),
    name: ORDER_CREATED,
    timestamp: new Date().toISOString(),
    data: {
      orderId,
      orderDate: "2026-12-12",
      customerId: randomUUID(),
      customerName: "Karachi Hardware",
      total: "1250.00",
      currency: "PKR",
      lineCount: 1,
    },
  };
}

function messageFor(orgId: string, userId: string, event: EventOccurrence): EventMessage {
  return {
    kind: EVENT_OCCURRENCE_KIND,
    v: 1,
    tenant: { orgId, userId, requestId: "request_events_test" },
    event: {
      eventId: event.eventId,
      name: event.name,
      timestamp: event.timestamp,
      data: event.data,
    },
  };
}

function fakeQueueBatch(bodies: unknown[]): {
  batch: MessageBatch<unknown>;
  captured: Array<{ ack: number; retry: number }>;
} {
  const captured = bodies.map(() => ({ ack: 0, retry: 0 }));
  const messages = bodies.map((body, index) => ({
    id: `event-message-${index}`,
    timestamp: new Date(),
    body,
    attempts: 1,
    ack() {
      captured[index].ack += 1;
    },
    retry() {
      captured[index].retry += 1;
    },
  }));

  return {
    batch: {
      messages,
      queue: "events-step-18",
      metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
      retryAll() {},
      ackAll() {},
    } as unknown as MessageBatch<unknown>,
    captured,
  };
}

test("an event reaches only subscribers in its own company", async () => {
  const directory = new FakeDirectory();
  const alphaSubscriber = { userId: `user_alpha_${RUN}`, url: "https://hooks.example.com/alpha" };
  const betaSubscriber = { userId: `user_beta_${RUN}`, url: "https://hooks.example.com/beta" };
  const alpha = makeOrg(directory, [alphaSubscriber]);
  const beta = makeOrg(directory, [betaSubscriber]);

  const world = eventWorld(directory);
  await subscribe(world, alpha, alphaSubscriber);
  await subscribe(world, beta, betaSubscriber);
  stubFetch(world);

  const event = makeOrderEvent(alpha);
  const { batch, captured } = fakeQueueBatch([messageFor(alpha, alphaSubscriber.userId, event)]);
  await handleEventsQueue(batch, world.deps);

  assert.deepStrictEqual(captured[0], { ack: 1, retry: 0 });
  assert.deepStrictEqual(world.posts, [{ url: alphaSubscriber.url, eventId: event.eventId }]);
  assert.strictEqual(await countEvents(alpha, event.eventId), 1);
  assert.strictEqual(await countEvents(beta, event.eventId), 0);
});

test("a duplicate queue delivery is acknowledged without a second webhook", async () => {
  const directory = new FakeDirectory();
  const subscriber = { userId: `user_dup_${RUN}`, url: "https://hooks.example.com/dup" };
  const org = makeOrg(directory, [subscriber]);

  const world = eventWorld(directory);
  await subscribe(world, org, subscriber);
  stubFetch(world);

  const event = makeOrderEvent(org);
  const first = fakeQueueBatch([messageFor(org, subscriber.userId, event)]);
  await handleEventsQueue(first.batch, world.deps);
  const second = fakeQueueBatch([messageFor(org, subscriber.userId, event)]);
  await handleEventsQueue(second.batch, world.deps);

  assert.strictEqual(world.posts.length, 1, "the copy must not be delivered again");
  assert.strictEqual(await countEvents(org, event.eventId), 1, "the log must keep one row");
});

test("an event id from another company is discarded, not delivered", async () => {
  const directory = new FakeDirectory();
  const subscriber = { userId: `user_forged_${RUN}`, url: "https://hooks.example.com/forged" };
  const beta = makeOrg(directory, [subscriber]);

  const world = eventWorld(directory);
  await subscribe(world, beta, subscriber);
  stubFetch(world);

  // An envelope that names beta, but an id minted for alpha. It must never be written into
  // beta's log or reach beta's subscriber.
  const alphaEvent = makeOrderEvent(`test_events_${RUN}_other`);
  const { batch, captured } = fakeQueueBatch([messageFor(beta, subscriber.userId, alphaEvent)]);
  await handleEventsQueue(batch, world.deps);

  assert.deepStrictEqual(captured[0], { ack: 1, retry: 0 });
  assert.deepStrictEqual(world.posts, []);
  assert.strictEqual(await countEvents(beta, alphaEvent.eventId), 0);
});

test("a sender who is no longer a member is not delivered", async () => {
  const directory = new FakeDirectory();
  const subscriber = { userId: `user_removed_${RUN}`, url: "https://hooks.example.com/removed" };
  const org = makeOrg(directory, [subscriber]);

  const world = eventWorld(directory);
  await subscribe(world, org, subscriber);
  // The user was removed after the order was saved and before the queue ran.
  directory.remove(org, subscriber.userId);
  stubFetch(world);

  const event = makeOrderEvent(org);
  const { batch, captured } = fakeQueueBatch([messageFor(org, subscriber.userId, event)]);
  await handleEventsQueue(batch, world.deps);

  assert.deepStrictEqual(captured[0], { ack: 1, retry: 0 });
  assert.deepStrictEqual(world.posts, []);
  assert.strictEqual(await countEvents(org, event.eventId), 0);
});

test("a failed webhook is retried, and a retry resends only the failed delivery", async () => {
  const directory = new FakeDirectory();
  const good = { userId: `user_good_${RUN}`, url: "https://hooks.example.com/good" };
  const bad = { userId: `user_bad_${RUN}`, url: "https://hooks.example.com/bad" };
  const org = makeOrg(directory, [good, bad]);

  const world = eventWorld(directory);
  await subscribe(world, org, good);
  await subscribe(world, org, bad);
  stubFetch(world);
  world.failUrls.add(bad.url);

  const event = makeOrderEvent(org);
  const first = fakeQueueBatch([messageFor(org, good.userId, event)]);
  await handleEventsQueue(first.batch, world.deps);
  assert.deepStrictEqual(first.captured[0], { ack: 0, retry: 1 });

  // The receiver is back. The queue redelivers the message; the subscriber that already
  // accepted the event answers "duplicate" and is not notified twice.
  world.failUrls.delete(bad.url);
  const second = fakeQueueBatch([messageFor(org, good.userId, event)]);
  await handleEventsQueue(second.batch, world.deps);

  assert.deepStrictEqual(second.captured[0], { ack: 1, retry: 0 });
  assert.deepStrictEqual(
    world.posts.map((post) => post.url).sort(),
    [good.url, bad.url].sort(),
  );
  assert.strictEqual(await countEvents(org, event.eventId), 1, "the log insert stays idempotent");
});

test("poll reads the log from a cursor and advances it", async () => {
  const directory = new FakeDirectory();
  const org = makeOrg(directory, []);
  const sender = "user_poll_test";
  directory.add(org, sender, "member");

  const world = eventWorld(directory);
  stubFetch(world);

  const ctx: TenantContext = { connectionString: databaseUrl, orgId: org };
  const first = await readEventsAfter(ctx, {
    name: ORDER_CREATED,
    arguments: {},
    cursor: null,
    maxEvents: 10,
  });
  // "Start from now": no history is replayed, only a position for the next poll.
  assert.deepStrictEqual(first.events, []);
  assert.ok(first.cursor);

  const event = makeOrderEvent(org);
  const { batch } = fakeQueueBatch([messageFor(org, sender, event)]);
  await handleEventsQueue(batch, world.deps);

  const second = await readEventsAfter(ctx, {
    name: ORDER_CREATED,
    arguments: {},
    cursor: first.cursor,
    maxEvents: 10,
  });
  assert.strictEqual(second.events.length, 1);
  assert.strictEqual(second.events[0]?.eventId, event.eventId);
  assert.strictEqual(second.hasMore, false);

  const third = await readEventsAfter(ctx, {
    name: ORDER_CREATED,
    arguments: {},
    cursor: second.cursor,
    maxEvents: 10,
  });
  assert.deepStrictEqual(third.events, []);

  // Another company at the same cursor sees nothing: the rows are behind row-level security.
  const other = await readEventsAfter(
    { connectionString: databaseUrl, orgId: `test_events_${RUN}_empty` },
    { name: ORDER_CREATED, arguments: {}, cursor: first.cursor, maxEvents: 10 },
  );
  assert.deepStrictEqual(other.events, []);
});

test("poll rejects a cursor this server did not issue", async () => {
  const ctx: TenantContext = { connectionString: databaseUrl, orgId: `test_events_${RUN}_cursor` };
  await assert.rejects(
    () =>
      readEventsAfter(ctx, {
        name: ORDER_CREATED,
        arguments: {},
        cursor: "1; DROP TABLE event_log",
        maxEvents: 10,
      }),
    /cursor/,
  );
});
