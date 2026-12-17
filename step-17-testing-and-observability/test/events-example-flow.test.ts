import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import type { AuthLike } from "../src/auth/types.js";
import type { ConfirmationService } from "../src/confirmation.js";
import { runWithRequestContext } from "../src/context.js";
import type { TenantContext } from "../src/db/tenant.js";
import {
  ORDER_CREATED,
  SALES_THRESHOLD_REACHED,
  orderCreatedEventId,
  salesThresholdReachedEventId,
  type EventOccurrence,
} from "../src/events/catalog.js";
import { appendEvent } from "../src/events/log.js";
import type { SalesStore } from "../src/sales/store.js";
import { TASKS_EXTENSION } from "../src/tasks/register.js";
import type { Identity } from "../src/tenant.js";
import { registerGetSalesSummary } from "../src/tools/get-sales-summary.js";
import { registerListOrders } from "../src/tools/list-orders.js";
import { registerListRecentEvents } from "../src/tools/list-recent-events.js";
import { registerStartSalesReport } from "../src/tools/start-sales-report.js";
import { widgetUri } from "../src/ui/widgets.js";
import type { UserState } from "../src/user-state/durable-object.js";
import type { ReportParams } from "../src/workflows/params.js";
import { FakeDirectory } from "./fakes.js";

// Prompt 5's example flow, end to end.
//
// An event is a fact, not a command: the server never starts a report or opens a chart on
// its own. What turns the fact into something the user can see is the nextSteps list that
// list_recent_events attaches to each event. This test follows both halves of the link:
//
//   * order.created          -> list_orders (orders-table widget)
//                               get_sales_summary (sales-chart widget)
//   * sales.threshold_reached -> get_sales_summary (sales-chart widget)
//                               start_sales_report (task handle + task-status widget)
//
// It also parses every suggested argument against the real tool's input schema, so a typo
// in follow-up.ts fails here instead of becoming a broken tool call in Claude. The event log
// is the real step-17 branch, written as app_connector, so the read runs behind row-level
// security.

const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("APP_DATABASE_URL must point at the app_connector role on the step-17 branch.");
}

const ORG = `test_example_flow_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
const ctx: TenantContext = { connectionString: databaseUrl, orgId: ORG };
const MEMBER: Identity = { userId: "user_flow_member", orgId: ORG, role: "member", tier: "shared" };

interface SchemaLike {
  safeParse(value: unknown): { success: boolean; error?: unknown };
}

interface ToolConfig {
  inputSchema?: SchemaLike;
  annotations?: { readOnlyHint?: boolean };
  _meta?: { ui?: { resourceUri?: string } };
}

type ToolHandler = (input: unknown, serverCtx?: ServerContext) => Promise<unknown>;

interface NextStep {
  tool: string;
  arguments: Record<string, string | number>;
  reason: string;
}

interface RecentEventsResult {
  content: Array<{ type: string; text?: string }>;
  structuredContent: {
    count: number;
    events: Array<{
      eventId: string;
      name: string;
      timestamp: string;
      data: Record<string, unknown>;
      nextSteps: NextStep[];
    }>;
  };
}

// The fallback tool, registered the way the MCP runtime registers it. The handler is what a
// model calls after an event arrives (or on a client that has no Events support yet). The
// tenant context is a parameter so a test can call it as another company.
function listRecentEventsHandler(tenantCtx: TenantContext = ctx): ToolHandler {
  let handler: ToolHandler | undefined;
  const server = {
    registerTool(name: string, _config: unknown, tool: ToolHandler) {
      assert.equal(name, "list_recent_events");
      handler = tool;
    },
  } as unknown as McpServer;

  registerListRecentEvents(server, tenantCtx);
  assert.ok(handler, "list_recent_events must be registered");
  return handler;
}

// Capture the real tool configs without running their handlers: inputSchema is what the
// suggested arguments must fit, _meta.ui.resourceUri is the widget the tool opens, and the
// annotations say whether the model may call it without asking.
function registeredTools(workflow: Workflow<ReportParams>) {
  const configs = new Map<string, ToolConfig>();
  const handlers = new Map<string, ToolHandler>();
  const server = {
    registerTool(name: string, config: ToolConfig, handler: ToolHandler) {
      configs.set(name, config);
      handlers.set(name, handler);
    },
  } as unknown as McpServer;

  registerGetSalesSummary(server, {} as SalesStore);
  registerListOrders(server, {} as SalesStore);
  registerStartSalesReport(
    server,
    // This test checks the tool's schema and annotations, not the confirmation gate.
    { check: async () => ({ confirmed: true }) } as unknown as ConfirmationService,
    MEMBER,
    ctx,
    workflow,
  );

  return { configs, handlers };
}

function assertArgumentsFit(tool: string, args: unknown, configs: Map<string, ToolConfig>): void {
  const schema = configs.get(tool)?.inputSchema;
  assert.ok(schema, `${tool} must declare an input schema`);
  const parsed = schema.safeParse(args);
  assert.equal(
    parsed.success,
    true,
    parsed.success ? "" : `${tool} rejected the event's arguments: ${String(parsed.error)}`,
  );
}

function widgetOf(tool: string, configs: Map<string, ToolConfig>): string | undefined {
  return configs.get(tool)?._meta?.ui?.resourceUri;
}

function textOf(result: RecentEventsResult): string {
  return result.content.map((part) => part.text ?? "").join("\n");
}

function tasksClient(): ServerContext {
  return {
    mcpReq: {
      // The reserved `_meta` names are the envelope keys, exactly as the SDK lifts them.
      envelope: {
        "io.modelcontextprotocol/clientCapabilities": {
          extensions: { [TASKS_EXTENSION]: {} },
        },
      },
    },
  } as unknown as ServerContext;
}

// The write limiter asks the caller's own Durable Object. Allow every write: the limiter's
// behaviour is tested elsewhere, and this test is about the event -> tool link.
const userState = {
  getByName: () => ({ consumeWrite: async () => ({ allowed: true, remaining: 9 }) }),
} as unknown as DurableObjectNamespace<UserState>;

const directory = new FakeDirectory();
directory.add(ORG, MEMBER.userId, "member");

function fakeWorkflow() {
  const created: Array<{ id?: string; params?: ReportParams }> = [];
  const instance = (id?: string) => ({
    id,
    status: async () => ({ status: "queued" }),
  });
  const workflow = {
    async create(options: { id?: string; params?: ReportParams }) {
      created.push(options);
      return instance(options.id);
    },
    async get(id: string) {
      return instance(id);
    },
  } as unknown as Workflow<ReportParams>;
  return { workflow, created };
}

function orderEvent(): EventOccurrence {
  const orderId = randomUUID();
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

function thresholdEvent(): EventOccurrence {
  const timestamp = new Date().toISOString();
  return {
    eventId: salesThresholdReachedEventId(ORG, "2026-12"),
    name: SALES_THRESHOLD_REACHED,
    timestamp,
    data: {
      period: "2026-12",
      total: "512500.00",
      threshold: "500000.00",
      currency: "PKR",
      crossedAt: timestamp,
    },
  };
}

async function readEvent(event: EventOccurrence): Promise<RecentEventsResult> {
  await appendEvent(ctx, event);
  const result = (await listRecentEventsHandler()({
    name: event.name,
    limit: 5,
  })) as RecentEventsResult;

  // The log may already hold other events for this company; pick the one this test wrote.
  assert.ok(
    result.structuredContent.events.some((entry) => entry.eventId === event.eventId),
    `${event.name} must appear in list_recent_events`,
  );
  return result;
}

function nextStepsForEvent(result: RecentEventsResult, event: EventOccurrence): NextStep[] {
  const entry = result.structuredContent.events.find((item) => item.eventId === event.eventId);
  assert.ok(entry, `${event.name} must be in the result`);
  return entry.nextSteps;
}

test("example flow: a new order points the model at the orders table and the month's chart", async () => {
  const event = orderEvent();
  const result = await readEvent(event);
  const steps = nextStepsForEvent(result, event);

  assert.deepEqual(
    steps.map((step) => step.tool),
    ["list_orders", "get_sales_summary"],
  );

  // The text a model reads names the next tool, so it does not have to guess from the payload.
  const text = textOf(result);
  assert.match(text, /Next: list_orders\(/);
  assert.match(text, /get_sales_summary\(/);

  const { workflow } = fakeWorkflow();
  const { configs } = registeredTools(workflow);

  // The suggested calls fit the real tools, and each tool opens its normal widget.
  assertArgumentsFit("list_orders", steps[0]?.arguments, configs);
  assertArgumentsFit("get_sales_summary", steps[1]?.arguments, configs);
  assert.equal(widgetOf("list_orders", configs), widgetUri("orders-table"));
  assert.equal(widgetOf("get_sales_summary", configs), widgetUri("sales-chart"));

  // Both are read-only: reacting to a new order cannot change the business.
  assert.equal(configs.get("list_orders")?.annotations?.readOnlyHint, true);
  assert.equal(configs.get("get_sales_summary")?.annotations?.readOnlyHint, true);
});

test("example flow: a threshold crossing opens the chart or starts the report task", async () => {
  const event = thresholdEvent();
  const result = await readEvent(event);
  const steps = nextStepsForEvent(result, event);

  assert.deepEqual(
    steps.map((step) => step.tool),
    ["get_sales_summary", "start_sales_report"],
  );

  const text = textOf(result);
  assert.match(text, /Next: get_sales_summary\(/);
  assert.match(text, /start_sales_report\(/);

  const { workflow, created } = fakeWorkflow();
  const { configs, handlers } = registeredTools(workflow);

  assertArgumentsFit("get_sales_summary", steps[0]?.arguments, configs);
  assert.equal(widgetOf("get_sales_summary", configs), widgetUri("sales-chart"));

  // The report is the other branch of the flow: a Task-backed write that spends background
  // compute, so the model must ask first and the call returns a task handle, not a table.
  const reportStep = steps[1];
  assert.ok(reportStep);
  assertArgumentsFit("start_sales_report", reportStep.arguments, configs);
  assert.equal(configs.get("start_sales_report")?.annotations?.readOnlyHint, false);

  const handler = handlers.get("start_sales_report");
  assert.ok(handler, "start_sales_report must be registered");

  const started = (await runWithRequestContext(
    {
      identity: MEMBER,
      directory,
      requestId: randomUUID(),
      auth: {} as AuthLike,
      settingsCache: undefined,
      userState,
    },
    () => handler(reportStep.arguments, tasksClient()),
  )) as {
    resultType?: string;
    _meta?: { ui?: { resourceUri?: string } };
    structuredContent?: { report_id?: string; taskId?: string; year?: number };
  };

  // This is the "start a report task" half of the example: the Tasks client gets a handle
  // and the TaskStatus widget, and the run it names is the row the tool just created.
  assert.equal(started.resultType, "task");
  assert.equal(started._meta?.ui?.resourceUri, widgetUri("task-status"));
  assert.equal(started.structuredContent?.taskId, started.structuredContent?.report_id);
  assert.equal(created.length, 1);
  assert.equal(created[0]?.id, started.structuredContent?.report_id);
});

test("the fallback never shows another company's events", async () => {
  const event = orderEvent();
  await appendEvent(ctx, event);

  // A different company, reading the same table through the same tool. Row-level security
  // scopes every read to the verified company, so alpha's event is invisible here.
  const otherOrg = `test_example_flow_other_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
  const result = (await listRecentEventsHandler({
    connectionString: databaseUrl,
    orgId: otherOrg,
  })({ name: ORDER_CREATED, limit: 50 })) as RecentEventsResult;

  assert.equal(result.structuredContent.count, 0);
  assert.deepEqual(result.structuredContent.events, []);
  assert.match(textOf(result), /No events have been recorded/);
});

test("the fallback shows a duplicate delivery once", async () => {
  const event = orderEvent();

  // The queue delivers at least once, so the same occurrence can reach the log twice.
  // appendEvent() is idempotent on (org_id, event_id), and the fallback reads one row.
  await appendEvent(ctx, event);
  await appendEvent(ctx, event);

  const result = (await listRecentEventsHandler()({ name: ORDER_CREATED, limit: 50 })) as RecentEventsResult;
  const copies = result.structuredContent.events.filter((entry) => entry.eventId === event.eventId);

  assert.equal(copies.length, 1, "one upstream fact must appear once");
});
