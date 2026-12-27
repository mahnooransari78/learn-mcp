import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServer } from "@modelcontextprotocol/server";
import {
  installProtocolGuards,
  PROTOCOL_LIMITS,
  type ProtocolLimitConsumer,
} from "../src/protocol-limit.js";
import type { LimitResult } from "../src/user-state/durable-object.js";
import { AI_LIMIT, READ_LIMIT, WRITE_LIMIT } from "../src/user-state/rate-limit.js";

// The protocol guard covers the faces of the server that never pass through
// installToolGuards: events/*, tasks/*, resources/* and skills/*. These tests drive the
// wrapper with a fake low-level server, so the decision can be exercised without the
// Workers runtime. A worker test (test/protocol-limit.worker.test.ts) proves the same
// wrapper is installed on the real server.

const ALLOWED_READ: LimitResult = { allowed: true, remaining: READ_LIMIT - 1 };
const ALLOWED_WRITE: LimitResult = { allowed: true, remaining: WRITE_LIMIT - 1 };

// A registered handler always answers a promise in the SDK, so `assert.rejects` can drive it.
type Handler = (...args: unknown[]) => Promise<unknown>;

// Stands in for the low-level Server. `register` takes the arguments the SDK would, so both
// registration forms can be exercised: `(method, handler)` and `(method, schemas, handler)`.
// It calls the recorded property, not a saved reference, which is what lets the installed
// wrapper intercept it.
function fakeServer() {
  const handlers = new Map<string, Handler>();
  const lowLevel = {
    setRequestHandler(...args: unknown[]) {
      handlers.set(args[0] as string, args[args.length - 1] as Handler);
    },
  };
  return {
    server: { server: lowLevel } as unknown as McpServer,
    handlers,
    register(...args: unknown[]) {
      lowLevel.setRequestHandler(...args);
    },
  };
}

function fakeConsumer(read: LimitResult = ALLOWED_READ, write: LimitResult = ALLOWED_WRITE) {
  const spent: Array<"read" | "write"> = [];
  const consumer: ProtocolLimitConsumer = {
    async consumeRead() {
      spent.push("read");
      return read;
    },
    async consumeWrite() {
      spent.push("write");
      return write;
    },
  };
  return { consumer, spent };
}

const DENIED_READ: LimitResult = {
  allowed: false,
  retryAfterMs: 45_000,
  retryAt: Date.now() + 45_000,
  limit: READ_LIMIT,
};

test("every non-tool protocol surface that matters has a budget", () => {
  for (const method of [
    "events/list",
    "events/poll",
    "events/subscribe",
    "events/unsubscribe",
    "tasks/get",
    "tasks/update",
    "tasks/cancel",
    "resources/read",
    "skills/list",
    "skills/get",
  ]) {
    assert.ok(PROTOCOL_LIMITS[method], `${method} must have a limit`);
  }

  // The state-changing methods spend the tighter write window, not the read one.
  assert.equal(PROTOCOL_LIMITS["events/subscribe"], "write");
  assert.equal(PROTOCOL_LIMITS["events/unsubscribe"], "write");
  assert.equal(PROTOCOL_LIMITS["tasks/update"], "write");
  assert.equal(PROTOCOL_LIMITS["tasks/cancel"], "write");
});

test("a denied read is thrown before the handler runs, in the shared refusal wording", async () => {
  const { server, handlers, register } = fakeServer();
  const { consumer, spent } = fakeConsumer(DENIED_READ);
  installProtocolGuards(server, consumer);

  let ran = false;
  register("events/poll", { params: {} }, async () => {
    ran = true;
    return { events: [] };
  });

  const handler = handlers.get("events/poll");
  assert.ok(handler);
  await assert.rejects(
    () => handler({ name: "sales.order_created", arguments: {} }),
    /Rate limit reached: a user can make at most 120 read calls per minute/,
  );
  assert.equal(ran, false, "the handler must not run while the read budget is spent");
  assert.deepEqual(spent, ["read"]);
});

test("the two-argument registration form is wrapped as well", async () => {
  // resources/read is registered by the SDK as (method, handler), where the handler gets
  // the whole request. The wrapper must not assume the three-argument custom form.
  const { server, handlers, register } = fakeServer();
  const { consumer } = fakeConsumer(DENIED_READ);
  installProtocolGuards(server, consumer);

  let received: unknown;
  register("resources/read", async (request: unknown) => {
    received = request;
    return { contents: [] };
  });

  const handler = handlers.get("resources/read");
  assert.ok(handler);
  await assert.rejects(() => handler({ params: { uri: "ui://stockroom/sales-chart.html" } }));
  assert.equal(received, undefined, "the resource handler must not run");
});

test("a write method spends the write budget and an allowed call delegates", async () => {
  const { server, handlers, register } = fakeServer();
  const { consumer, spent } = fakeConsumer(ALLOWED_READ, ALLOWED_WRITE);
  installProtocolGuards(server, consumer);

  register("events/subscribe", { params: {} }, async (params: unknown) => ({ subscribed: params }));

  const handler = handlers.get("events/subscribe");
  assert.ok(handler);
  const result = await handler({ name: "sales.order_created" });
  assert.deepEqual(result, { subscribed: { name: "sales.order_created" } });
  assert.deepEqual(spent, ["write"], "subscribe must spend a write, not a read");

  // A read method on the same server spends the other counter.
  register("skills/list", { params: {} }, async () => ({ skills: [] }));
  const list = handlers.get("skills/list");
  assert.ok(list);
  await list({});
  assert.deepEqual(spent, ["write", "read"]);
});

test("methods that are not listed are not wrapped", async () => {
  const { server, handlers, register } = fakeServer();
  const { consumer, spent } = fakeConsumer();
  installProtocolGuards(server, consumer);

  register("tools/list", async () => ({ tools: [] }));
  const handler = handlers.get("tools/list");
  assert.ok(handler);

  // tools/list is a discovery method: the tool guard, not this one, is responsible for
  // tools/call, and discovery must never be refused by an exhausted read budget.
  assert.deepEqual(await handler(), { tools: [] });
  assert.deepEqual(spent, []);
});

test("a consumer failure blocks the method instead of running it", async () => {
  const { server, handlers, register } = fakeServer();
  const failing: ProtocolLimitConsumer = {
    async consumeRead() {
      throw new Error("Durable Object storage unavailable");
    },
    async consumeWrite() {
      throw new Error("Durable Object storage unavailable");
    },
  };
  installProtocolGuards(server, failing);

  let ran = false;
  register("tasks/get", { params: {} }, async () => {
    ran = true;
    return {};
  });

  const handler = handlers.get("tasks/get");
  assert.ok(handler);
  // Fail closed: an unavailable counter must not become an unlimited method.
  await assert.rejects(() => handler({ taskId: "report-1" }), /Could not verify the rate limit/);
  assert.equal(ran, false);
});

test("the AI-backed tools keep their own tighter window", async () => {
  // The protocol guard is about protocol faces; this pins the separate AI budget so a
  // later refactor cannot quietly fold it into the general read window.
  assert.ok(AI_LIMIT < READ_LIMIT);
});
