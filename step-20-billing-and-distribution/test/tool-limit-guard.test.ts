import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServer } from "@modelcontextprotocol/server";
import { installToolGuards } from "../src/audit.js";
import type { RequestContext } from "../src/context.js";
import { runWithRequestContext } from "../src/context.js";
import type { TenantContext } from "../src/db/tenant.js";
import type { Identity } from "../src/tenant.js";
import type { LimitKind } from "../src/tools/write-limit.js";
import type { UserState } from "../src/user-state/durable-object.js";
import type { LimitResult } from "../src/user-state/durable-object.js";
import { AI_LIMIT, READ_LIMIT } from "../src/user-state/rate-limit.js";
import { FakeDirectory } from "./fakes.js";

// installToolGuards is what puts the read and AI limits on tools. These tests drive it with
// a fake server and an injected counter, so the classification (read tool vs AI tool vs
// write tool) and the fail-closed path are checked without the Workers runtime.

type Handler = (...args: unknown[]) => unknown;
type ToolConfigLike = { annotations?: { readOnlyHint?: boolean } };

function fakeServer() {
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool(name: string, _config: ToolConfigLike, handler: Handler) {
      handlers.set(name, handler);
    },
  } as unknown as McpServer;
  return { server, handlers };
}

const tenantCtx: TenantContext = {
  connectionString: "postgresql://test/test",
  orgId: "org_limit_test",
};

function consumer(decisions: Partial<Record<LimitKind, LimitResult>> = {}) {
  const calls: LimitKind[] = [];
  const consume = async (kind: LimitKind): Promise<LimitResult> => {
    calls.push(kind);
    return decisions[kind] ?? { allowed: true, remaining: 1 };
  };
  return { consume, calls };
}

const DENIED_READ: LimitResult = {
  allowed: false,
  retryAfterMs: 30_000,
  retryAt: Date.now() + 30_000,
  limit: READ_LIMIT,
};

const DENIED_AI: LimitResult = {
  allowed: false,
  retryAfterMs: 30_000,
  retryAt: Date.now() + 30_000,
  limit: AI_LIMIT,
};

function register(server: McpServer, name: string, readOnly: boolean) {
  server.registerTool(name, { annotations: { readOnlyHint: readOnly } }, async () => ({
    content: [],
  }));
}

function monthlyNamespace(onConsume: (name: string) => void) {
  return {
    getByName: (name: string) => ({
      consumeMonthlyToolCall: async (limit: number) => {
        onConsume(name);
        return {
          allowed: true,
          used: 1,
          remaining: limit - 1,
          limit,
          period: "2026-12",
          resetAt: Date.parse("2027-01-01T00:00:00.000Z"),
        };
      },
    }),
  } as unknown as DurableObjectNamespace<UserState>;
}

function requestContextFor(monthly: DurableObjectNamespace<UserState>) {
  const pending: Promise<unknown>[] = [];
  const context: RequestContext = {
    identity: {
      userId: "user_limit_guard",
      orgId: tenantCtx.orgId,
      role: "member",
      tier: "shared",
    },
    directory: new FakeDirectory(),
    requestId: "request-limit-guard",
    auth: {} as RequestContext["auth"],
    settingsCache: undefined,
    userState: monthly,
    waitUntil: (promise) => {
      pending.push(promise);
    },
  };
  return { context, pending };
}

function resultOf(value: unknown) {
  return value as { isError?: boolean; content: Array<{ text: string }> };
}

test("read-only tools spend the read window and the AI tools the AI window", async () => {
  const { server, handlers } = fakeServer();
  const { consume, calls } = consumer();
  installToolGuards(server, tenantCtx, consume);

  register(server, "list_orders", true);
  register(server, "find_products", true);
  register(server, "create_order", false);

  await handlers.get("list_orders")!({});
  await handlers.get("find_products")!({});
  await handlers.get("create_order")!({});

  // create_order is not read-limited: its write budget is enforced inside the handler,
  // after the role and confirmation checks.
  assert.deepEqual(calls, ["read", "ai"]);
});

test("a denied read becomes a tool error and the handler never runs", async () => {
  const { server, handlers } = fakeServer();
  const { consume } = consumer({ read: DENIED_READ });
  installToolGuards(server, tenantCtx, consume);

  let ran = false;
  server.registerTool("get_sales_summary", { annotations: { readOnlyHint: true } }, async () => {
    ran = true;
    return { content: [] };
  });

  const result = resultOf(await handlers.get("get_sales_summary")!({}));
  assert.equal(ran, false);
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? "", /Rate limit reached: .*120 read calls per minute/);
});

test("a denied AI search names the tighter AI window", async () => {
  const { server, handlers } = fakeServer();
  const { consume } = consumer({ ai: DENIED_AI });
  installToolGuards(server, tenantCtx, consume);

  register(server, "search_sales_policy", true);

  const result = resultOf(await handlers.get("search_sales_policy")!({}));
  assert.equal(result.isError, true);
  assert.match(
    result.content[0]?.text ?? "",
    /Rate limit reached: .*30 AI-backed searches per minute/,
  );
});

test("per-minute read and AI refusals do not spend the monthly allowance", async () => {
  const { server, handlers } = fakeServer();
  const { consume } = consumer({ read: DENIED_READ, ai: DENIED_AI });
  const monthlyCalls: string[] = [];
  const { context, pending } = requestContextFor(monthlyNamespace((name) => monthlyCalls.push(name)));
  const logOnlyCtx: TenantContext = { connectionString: "postgresql://127.0.0.1:1/test", orgId: tenantCtx.orgId };

  const originalError = console.error;
  console.error = () => {};
  try {
    await runWithRequestContext(context, async () => {
      installToolGuards(server, logOnlyCtx, consume, "https://learn-mcp-step-20.example", "starter");
      register(server, "list_orders", true);
      register(server, "search_sales_policy", true);

      const read = resultOf(await handlers.get("list_orders")!({}));
      assert.equal(read.isError, true);
      assert.match(read.content[0]?.text ?? "", /120 read calls per minute/);

      const ai = resultOf(await handlers.get("search_sales_policy")!({}));
      assert.equal(ai.isError, true);
      assert.match(ai.content[0]?.text ?? "", /30 AI-backed searches per minute/);
    });
    await Promise.all(pending);
  } finally {
    console.error = originalError;
  }

  assert.deepEqual(monthlyCalls, [], "a per-minute refusal must not reach the monthly counter");
});

test("a read allowed by its per-minute window spends one monthly call", async () => {
  const { server, handlers } = fakeServer();
  const { consume } = consumer();
  const monthlyCalls: string[] = [];
  const { context, pending } = requestContextFor(monthlyNamespace((name) => monthlyCalls.push(name)));
  const logOnlyCtx: TenantContext = { connectionString: "postgresql://127.0.0.1:1/test", orgId: tenantCtx.orgId };

  const originalError = console.error;
  console.error = () => {};
  try {
    await runWithRequestContext(context, async () => {
      installToolGuards(server, logOnlyCtx, consume, "https://learn-mcp-step-20.example", "starter");
      register(server, "list_orders", true);

      const result = resultOf(await handlers.get("list_orders")!({}));
      assert.notEqual(result.isError, true);
    });
    await Promise.all(pending);
  } finally {
    console.error = originalError;
  }

  assert.deepEqual(monthlyCalls, ["org:org_limit_test"]);
});

test("a counter failure blocks the tool instead of running it", async () => {
  const { server, handlers } = fakeServer();
  installToolGuards(server, tenantCtx, async () => {
    throw new Error("Durable Object storage unavailable");
  });

  let ran = false;
  server.registerTool("list_orders", { annotations: { readOnlyHint: true } }, async () => {
    ran = true;
    return { content: [] };
  });

  const result = resultOf(await handlers.get("list_orders")!({}));
  assert.equal(ran, false);
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? "", /nothing was changed/);
});

test("a guarded tool logs one structured call line and never its arguments", async () => {
  const { server, handlers } = fakeServer();
  // An empty company makes the best-effort audit insert fail before it opens a database
  // connection, so this test checks the log line without touching Postgres.
  const logOnlyCtx: TenantContext = { connectionString: "", orgId: "" };
  installToolGuards(server, logOnlyCtx, consumer().consume);

  const secretArguments = { email: "person@example.com", note: "secret-note" };
  server.registerTool("create_order", { annotations: { readOnlyHint: false } }, async () => ({
    content: [{ type: "text", text: "order saved" }],
  }));

  const identity: Identity = {
    userId: "user_guard_log",
    orgId: "org_guard_log",
    role: "admin",
    tier: "shared",
  };
  const request: RequestContext = {
    identity,
    directory: new FakeDirectory(),
    requestId: "request-guard-log-1",
    auth: {} as RequestContext["auth"],
    settingsCache: undefined,
    userState: {} as DurableObjectNamespace<UserState>,
  };

  const infoLines: unknown[][] = [];
  const originalInfo = console.info;
  const originalError = console.error;
  console.info = (...args: unknown[]) => {
    infoLines.push(args);
  };
  // The audit insert is expected to fail on the deliberately empty company; keep the test
  // output clean. The structured call log is what this test asserts.
  console.error = () => {};
  try {
    await runWithRequestContext(request, () => handlers.get("create_order")!(secretArguments));
  } finally {
    console.info = originalInfo;
    console.error = originalError;
  }

  assert.equal(infoLines.length, 1);
  const line = infoLines[0]?.[0] as Record<string, unknown>;
  assert.equal(line.event, "tool_call");
  assert.equal(line.tool, "create_order");
  assert.equal(line.user_id, "user_guard_log");
  assert.equal(line.org_id, "org_guard_log");
  assert.equal(line.request_id, "request-guard-log-1");
  assert.equal(line.result, "ok");
  assert.equal(line.error_type, null);
  assert.equal(JSON.stringify(line).includes("person@example.com"), false);
  assert.equal(JSON.stringify(line).includes("secret-note"), false);
});
