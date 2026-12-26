import { describe, expect, it } from "vitest";
import { SCOPES } from "../src/auth/config";
import { EVENTS_EXTENSION } from "../src/events/catalog";
import { TASKS_EXTENSION } from "../src/tasks/register";
import { BOB, rpc } from "./helpers";

// The protocol faces that are not tools (events/*, tasks/*, resources/* and skills/*) get
// the same per-method scope check as tools. These tests go through the real Worker and the
// real MCP transport, so they prove the 403 insufficient_scope challenge reaches the client
// before the handler runs, and that a token with the right scope is allowed through.

const TIMEOUT = 30_000;
const EVENTS = { extensions: { [EVENTS_EXTENSION]: {} } };
const TASKS = { extensions: { [TASKS_EXTENSION]: {} } };

function expectScopeRefusal(
  response: Awaited<ReturnType<typeof rpc>>,
  scope: string,
  method: string,
) {
  expect(response.status, `${method}: ${response.raw}`).toBe(403);
  const challenge = response.response.headers.get("www-authenticate") ?? "";
  expect(challenge, method).toContain('error="insufficient_scope"');
  expect(challenge, method).toContain(`scope="${scope}"`);
  expect(challenge, method).toContain("resource_metadata=");
  expect(response.body?.result, `${method} must not return a result`).toBeUndefined();
}

const TASK_ID = "00000000-0000-4000-8000-000000000000";
const SKILL_URI = "skill://monthly-sales-review/SKILL.md";
const WIDGET_URI = "ui://stockroom/sales-chart.html";
const WEBHOOK_URL = "https://example.com/webhook";
const WEBHOOK_SECRET = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;

describe("a write-only token cannot call read protocol methods", () => {
  const writeOnly = { ...BOB, scopes: [SCOPES.SALES_WRITE] };

  it("is refused events/list and events/poll", async () => {
    expectScopeRefusal(
      await rpc(1, "events/list", {}, undefined, writeOnly, { clientCapabilities: EVENTS }),
      SCOPES.SALES_READ,
      "events/list",
    );
    expectScopeRefusal(
      await rpc(2, "events/poll", { name: "order.created", arguments: {} }, undefined, writeOnly, {
        clientCapabilities: EVENTS,
      }),
      SCOPES.SALES_READ,
      "events/poll",
    );
  }, TIMEOUT);

  it("is refused tasks/get", async () => {
    expectScopeRefusal(
      await rpc(3, "tasks/get", { taskId: TASK_ID }, undefined, writeOnly, {
        clientCapabilities: TASKS,
      }),
      SCOPES.SALES_READ,
      "tasks/get",
    );
  }, TIMEOUT);

  it("is refused resources/* methods", async () => {
    for (const [id, method, params] of [
      [4, "resources/list", {}],
      [5, "resources/templates/list", {}],
      [6, "resources/read", { uri: WIDGET_URI }],
      [7, "resources/directory/read", { uri: SKILL_URI }],
    ] as const) {
      expectScopeRefusal(
        await rpc(id, method, params, undefined, writeOnly),
        SCOPES.SALES_READ,
        method,
      );
    }
  }, TIMEOUT);

  it("is refused skills/list and skills/get", async () => {
    expectScopeRefusal(
      await rpc(8, "skills/list", {}, undefined, writeOnly),
      SCOPES.SALES_READ,
      "skills/list",
    );
    expectScopeRefusal(
      await rpc(9, "skills/get", { uri: SKILL_URI }, undefined, writeOnly),
      SCOPES.SALES_READ,
      "skills/get",
    );
  }, TIMEOUT);
});

describe("a read-only token cannot call state-changing protocol methods", () => {
  const readOnly = { ...BOB, scopes: [SCOPES.SALES_READ] };

  it("is refused events/subscribe and events/unsubscribe", async () => {
    expectScopeRefusal(
      await rpc(
        20,
        "events/subscribe",
        {
          name: "order.created",
          arguments: {},
          delivery: { mode: "webhook", url: WEBHOOK_URL, secret: WEBHOOK_SECRET },
        },
        undefined,
        readOnly,
        { clientCapabilities: EVENTS },
      ),
      SCOPES.SALES_WRITE,
      "events/subscribe",
    );
    expectScopeRefusal(
      await rpc(
        21,
        "events/unsubscribe",
        { name: "order.created", delivery: { url: WEBHOOK_URL } },
        undefined,
        readOnly,
        { clientCapabilities: EVENTS },
      ),
      SCOPES.SALES_WRITE,
      "events/unsubscribe",
    );
  }, TIMEOUT);

  it("is refused tasks/update confirmation and tasks/cancel", async () => {
    expectScopeRefusal(
      await rpc(
        22,
        "tasks/update",
        { taskId: TASK_ID, inputResponses: { confirm_report: { confirmed: true } } },
        undefined,
        readOnly,
        { clientCapabilities: TASKS },
      ),
      SCOPES.SALES_WRITE,
      "tasks/update",
    );
    expectScopeRefusal(
      await rpc(23, "tasks/cancel", { taskId: TASK_ID }, undefined, readOnly, {
        clientCapabilities: TASKS,
      }),
      SCOPES.SALES_WRITE,
      "tasks/cancel",
    );
  }, TIMEOUT);

  it("is refused tasks/update approval that needs admin:members", async () => {
    const readWrite = { ...BOB, scopes: [SCOPES.SALES_READ, SCOPES.SALES_WRITE] };
    expectScopeRefusal(
      await rpc(
        24,
        "tasks/update",
        { taskId: TASK_ID, inputResponses: { approve_report: { confirmed: true } } },
        undefined,
        readWrite,
        { clientCapabilities: TASKS },
      ),
      SCOPES.ADMIN_MEMBERS,
      "tasks/update approve_report",
    );
  }, TIMEOUT);
});

describe("a token with the right scope reaches the handler", () => {
  it("reads resources and events with sales:read", async () => {
    const readOnly = { ...BOB, scopes: [SCOPES.SALES_READ] };

    const listed = await rpc(30, "resources/list", {}, undefined, readOnly);
    expect(listed.status, listed.raw).toBe(200);
    const uris = (listed.body?.result as { resources: { uri: string }[] }).resources.map(
      (resource) => resource.uri,
    );
    expect(uris).toContain(WIDGET_URI);

    const widget = await rpc(31, "resources/read", { uri: WIDGET_URI }, undefined, readOnly);
    expect(widget.status, widget.raw).toBe(200);
    expect(widget.body?.error, widget.raw).toBeUndefined();

    const events = await rpc(32, "events/list", {}, undefined, readOnly, {
      clientCapabilities: EVENTS,
    });
    expect(events.status, events.raw).toBe(200);
    expect(events.body?.error, events.raw).toBeUndefined();
    expect((events.body?.result as { events: unknown[] }).events.length).toBeGreaterThan(0);
  }, TIMEOUT);

  it("unsubscribes a webhook with sales:write", async () => {
    const writeOnly = { ...BOB, scopes: [SCOPES.SALES_WRITE] };
    const unsubscribed = await rpc(
      33,
      "events/unsubscribe",
      { name: "order.created", delivery: { url: WEBHOOK_URL } },
      undefined,
      writeOnly,
      { clientCapabilities: EVENTS },
    );
    expect(unsubscribed.status, unsubscribed.raw).toBe(200);
    expect(unsubscribed.body?.error, unsubscribed.raw).toBeUndefined();
    expect((unsubscribed.body?.result as { resultType?: string }).resultType).toBe("complete");
  }, TIMEOUT);

  it("passes the scope gate for a read task lookup and an admin approval request", async () => {
    const readOnly = { ...BOB, scopes: [SCOPES.SALES_READ] };
    const task = await rpc(34, "tasks/get", { taskId: TASK_ID }, undefined, readOnly, {
      clientCapabilities: TASKS,
    });
    // No such task in this test database: the handler's not-found JSON-RPC error proves
    // the scope challenge let the request through instead of answering 403.
    expect(task.status, task.raw).toBe(200);
    expect(task.body?.error?.message).toMatch(/belongs to this company/i);

    const adminScope = { ...BOB, scopes: [SCOPES.ADMIN_MEMBERS] };
    const approval = await rpc(
      35,
      "tasks/update",
      { taskId: TASK_ID, inputResponses: { approve_report: { confirmed: true } } },
      undefined,
      adminScope,
      { clientCapabilities: TASKS },
    );
    expect(approval.status, approval.raw).toBe(200);
    expect(approval.body?.error?.message).toMatch(/belongs to this company/i);
  }, TIMEOUT);
});
