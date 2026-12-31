import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServer } from "@modelcontextprotocol/server";
import {
  installProtocolGuards,
  PROTOCOL_LIMITS,
  type ProtocolLimitConsumer,
} from "../src/protocol-limit.js";
import type { LimitResult } from "../src/tools/write-limit.js";

// The protocol guard covers the faces of the server that never pass through
// installToolGuards: resources/*. These tests drive the wrapper with a fake low-level
// server, so the decision can be exercised without the Workers runtime.

const ALLOWED_READ: LimitResult = {
  allowed: true,
  limit: 120,
  remaining: 119,
  retryAfterMs: 0,
  retryAt: new Date().toISOString(),
};
const ALLOWED_WRITE: LimitResult = { ...ALLOWED_READ, remaining: 19 };
const DENIED_READ: LimitResult = {
  allowed: false,
  limit: 120,
  remaining: 0,
  retryAfterMs: 45_000,
  retryAt: new Date(Date.now() + 45_000).toISOString(),
};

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

test("every guarded resource method spends the read budget", () => {
  for (const method of [
    "resources/list",
    "resources/templates/list",
    "resources/read",
    "resources/directory/read",
  ]) {
    assert.equal(PROTOCOL_LIMITS[method], "read", `${method} must be limited`);
  }
  // Tool calls are guarded by installToolGuards, and discovery must not be refused by an
  // exhausted read budget.
  assert.equal(PROTOCOL_LIMITS["tools/list"], undefined);
  assert.equal(PROTOCOL_LIMITS["tools/call"], undefined);
});

test("a denied read is thrown before the handler runs, in the shared refusal wording", async () => {
  const { server, handlers, register } = fakeServer();
  const { consumer, spent } = fakeConsumer(DENIED_READ);
  installProtocolGuards(server, consumer);

  let ran = false;
  register("resources/read", async () => {
    ran = true;
    return { contents: [] };
  });

  const handler = handlers.get("resources/read");
  assert.ok(handler);
  await assert.rejects(
    () => handler({ params: { uri: "ui://stockroom/widget.html" } }),
    /Rate limit reached: a user can make at most 120 read calls per minute/,
  );
  assert.equal(ran, false, "the handler must not run while the read budget is spent");
  assert.deepEqual(spent, ["read"]);
});

test("the two-argument registration form is wrapped as well", async () => {
  // resources/read can be registered as (method, handler), where the handler gets the
  // whole request. The wrapper must not assume the three-argument custom form.
  const { server, handlers, register } = fakeServer();
  const { consumer } = fakeConsumer(DENIED_READ);
  installProtocolGuards(server, consumer);

  let received: unknown;
  register("resources/templates/list", async (request: unknown) => {
    received = request;
    return { resourceTemplates: [] };
  });

  const handler = handlers.get("resources/templates/list");
  assert.ok(handler);
  await assert.rejects(() => handler({ params: {} }));
  assert.equal(received, undefined, "the resource handler must not run");
});

test("an allowed call delegates to the handler", async () => {
  const { server, handlers, register } = fakeServer();
  const { consumer, spent } = fakeConsumer(ALLOWED_READ, ALLOWED_WRITE);
  installProtocolGuards(server, consumer);

  register("resources/list", async () => ({ resources: [] }));

  const handler = handlers.get("resources/list");
  assert.ok(handler);
  assert.deepEqual(await handler({ params: {} }), { resources: [] });
  assert.deepEqual(spent, ["read"]);
});

test("methods that are not listed are not wrapped", async () => {
  const { server, handlers, register } = fakeServer();
  const { consumer, spent } = fakeConsumer();
  installProtocolGuards(server, consumer);

  register("tools/list", async () => ({ tools: [] }));
  const handler = handlers.get("tools/list");
  assert.ok(handler);

  assert.deepEqual(await handler(), { tools: [] });
  assert.deepEqual(spent, []);
});

test("a missing consumer blocks the method instead of leaving it unlimited", async () => {
  const { server, handlers, register } = fakeServer();
  installProtocolGuards(server);

  let ran = false;
  register("resources/list", async () => {
    ran = true;
    return { resources: [] };
  });

  const handler = handlers.get("resources/list");
  assert.ok(handler);
  await assert.rejects(() => handler({ params: {} }), /Could not verify the rate limit/);
  assert.equal(ran, false);
});

test("a consumer failure blocks the method instead of running it", async () => {
  const { server, handlers, register } = fakeServer();
  const failing: ProtocolLimitConsumer = {
    async consumeRead() {
      throw new Error("counter unavailable");
    },
    async consumeWrite() {
      throw new Error("counter unavailable");
    },
  };
  installProtocolGuards(server, failing);

  let ran = false;
  register("resources/read", async () => {
    ran = true;
    return {};
  });

  const handler = handlers.get("resources/read");
  assert.ok(handler);
  // Fail closed: an unavailable counter must not become an unlimited method.
  await assert.rejects(() => handler({ params: { uri: "ui://stockroom/a.html" } }), /Could not verify the rate limit/);
  assert.equal(ran, false);
});
