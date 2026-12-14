import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServer } from "@modelcontextprotocol/server";
import { installToolGuards } from "../src/audit.js";
import type { TenantContext } from "../src/db/tenant.js";
import type { LimitKind } from "../src/tools/write-limit.js";
import type { LimitResult } from "../src/user-state/durable-object.js";
import { AI_LIMIT, READ_LIMIT } from "../src/user-state/rate-limit.js";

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
