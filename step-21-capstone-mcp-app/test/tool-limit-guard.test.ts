import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServer } from "@modelcontextprotocol/server";
import { installToolGuards } from "../src/audit.js";
import type { RequestContext } from "../src/context.js";
import { runWithRequestContext } from "../src/context.js";
import type { TenantContext } from "../src/db/tenant.js";
import type { Identity } from "../src/tenant.js";
import type { LimitKind, LimitResult } from "../src/tools/write-limit.js";
import { FakeDirectory, allowLimits } from "./fakes.js";

// installToolGuards is what puts the read limit and the audit row on tools. These tests
// drive it with a fake server and an injected consumer, so the classification (read tool
// vs write tool) and the fail-closed path are checked without the Workers runtime.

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
    return decisions[kind] ?? allowed();
  };
  return { consume, calls };
}

const READ_LIMIT = 120;

function allowed(): LimitResult {
  return {
    allowed: true,
    limit: READ_LIMIT,
    remaining: READ_LIMIT - 1,
    retryAfterMs: 0,
    retryAt: new Date().toISOString(),
  };
}

const DENIED_READ: LimitResult = {
  allowed: false,
  limit: READ_LIMIT,
  remaining: 0,
  retryAfterMs: 30_000,
  retryAt: new Date(Date.now() + 30_000).toISOString(),
};

function register(server: McpServer, name: string, readOnly: boolean) {
  server.registerTool(name, { annotations: { readOnlyHint: readOnly } }, async () => ({
    content: [],
  }));
}

function resultOf(value: unknown) {
  return value as { isError?: boolean; content: Array<{ text: string }> };
}

test("read-only tools spend the read window and write tools do not", async () => {
  const { server, handlers } = fakeServer();
  const { consume, calls } = consumer();
  installToolGuards(server, tenantCtx, consume);

  register(server, "list_company_members", true);
  register(server, "get_company_settings", true);
  register(server, "update_company_settings", false);

  await handlers.get("list_company_members")!({});
  await handlers.get("get_company_settings")!({});
  await handlers.get("update_company_settings")!({});

  // Write tools are not read-limited: their write budget is enforced inside the handler,
  // after the role and confirmation checks.
  assert.deepEqual(calls, ["read", "read"]);
});

test("a denied read becomes a tool error and the handler never runs", async () => {
  const { server, handlers } = fakeServer();
  const { consume } = consumer({ read: DENIED_READ });
  installToolGuards(server, tenantCtx, consume);

  let ran = false;
  server.registerTool("get_company_settings", { annotations: { readOnlyHint: true } }, async () => {
    ran = true;
    return { content: [] };
  });

  const result = resultOf(await handlers.get("get_company_settings")!({}));
  assert.equal(ran, false);
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? "", /Rate limit reached: .*120 read calls per minute/);
  assert.match(result.content[0]?.text ?? "", /No data was changed/);
});

test("a counter failure blocks the tool instead of running it", async () => {
  const { server, handlers } = fakeServer();
  installToolGuards(server, tenantCtx, async () => {
    throw new Error("counter storage unavailable");
  });

  let ran = false;
  server.registerTool("list_company_members", { annotations: { readOnlyHint: true } }, async () => {
    ran = true;
    return { content: [] };
  });

  const result = resultOf(await handlers.get("list_company_members")!({}));
  assert.equal(ran, false);
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? "", /nothing was changed/);
});

test("a missing read consumer fails closed instead of leaving read tools unlimited", async () => {
  const { server, handlers } = fakeServer();
  installToolGuards(server, tenantCtx);

  let ran = false;
  server.registerTool("get_company_settings", { annotations: { readOnlyHint: true } }, async () => {
    ran = true;
    return { content: [] };
  });

  const result = resultOf(await handlers.get("get_company_settings")!({}));
  assert.equal(ran, false);
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? "", /Could not verify the rate limit/);
});

test("a guarded tool logs one structured call line and never its arguments", async () => {
  const { server, handlers } = fakeServer();
  // An empty company makes the best-effort audit insert fail before it opens a database
  // connection, so this test checks the log line without touching Postgres.
  const logOnlyCtx: TenantContext = { connectionString: "", orgId: "" };
  installToolGuards(server, logOnlyCtx, consumer().consume);

  const secretArguments = { email: "person@example.com", note: "secret-note" };
  server.registerTool("invite_member", { annotations: { readOnlyHint: false } }, async () => ({
    content: [{ type: "text", text: "invited" }],
  }));

  const identity: Identity = {
    userId: "user_guard_log",
    orgId: "org_guard_log",
    role: "staff",
  };
  const request: RequestContext = {
    identity,
    directory: new FakeDirectory(),
    requestId: "request-guard-log-1",
    auth: {} as RequestContext["auth"],
    rateLimit: allowLimits,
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
    await runWithRequestContext(request, () => handlers.get("invite_member")!(secretArguments));
  } finally {
    console.info = originalInfo;
    console.error = originalError;
  }

  assert.equal(infoLines.length, 1);
  const line = infoLines[0]?.[0] as Record<string, unknown>;
  assert.equal(line.event, "tool_call");
  assert.equal(line.tool, "invite_member");
  assert.equal(line.user_id, "user_guard_log");
  assert.equal(line.org_id, "org_guard_log");
  assert.equal(line.request_id, "request-guard-log-1");
  assert.equal(line.result, "ok");
  assert.equal(line.error_type, null);
  assert.equal(JSON.stringify(line).includes("person@example.com"), false);
  assert.equal(JSON.stringify(line).includes("secret-note"), false);
});
