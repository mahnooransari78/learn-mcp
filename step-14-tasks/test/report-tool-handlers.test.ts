import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/server';
import { runWithRequestContext } from '../src/context.js';
import type { AuthLike } from '../src/auth/types.js';
import type { TenantContext } from '../src/db/tenant.js';
import type { Identity } from '../src/tenant.js';
import { registerGetReportStatus } from '../src/tools/get-report-status.js';
import { registerStartSalesReport } from '../src/tools/start-sales-report.js';
import { registerApproveReport } from '../src/tools/approve-report.js';
import type { UserState } from '../src/user-state/durable-object.js';
import type { ReportParams } from '../src/workflows/params.js';
import { reportParamsSchema } from '../src/workflows/params.js';
import { REPORT_APPROVAL_EVENT } from '../src/workflows/approval.js';
import { getReport, publishReport, saveReportForApproval } from '../src/workflows/report-store.js';
import { mergePages } from '../src/workflows/report-summary.js';
import { FakeDirectory } from './fakes.js';

// The three tools, called the way the MCP runtime calls them: the handler each tool
// registers, inside a request context, with a fake Workflow binding but the real connector
// database.
//
// This is the layer the unit tests of the store cannot reach: it proves that
// start_sales_report creates the instance with the report id it returned and the verified
// tenant envelope, that get_report_status will not answer for another user's run, and that
// only an admin can send the approval event.

const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('APP_DATABASE_URL must point at the app_connector role on the step-14 branch.');
}

const ORG = `test_report_tool_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
const OTHER_ORG = `test_report_tool_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
const tenantCtx: TenantContext = { connectionString: databaseUrl, orgId: ORG };

const ALICE: Identity = { userId: 'user_alice', orgId: ORG, role: 'member', tier: 'shared' };
const BOB: Identity = { userId: 'user_bob', orgId: ORG, role: 'member', tier: 'shared' };
const ADMIN: Identity = { userId: 'user_admin', orgId: ORG, role: 'admin', tier: 'shared' };
const OUTSIDER: Identity = { userId: 'user_outsider', orgId: OTHER_ORG, role: 'admin', tier: 'shared' };

type ToolResult = {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
  structuredContent?: unknown;
};

// The tool modules import no Workers-only code, so a tiny object is enough for registerTool.
// The database context is built from the identity's company, exactly as src/server.ts builds
// it from the verified token, so the outsider case really runs against another tenant.
function handlersFor(identity: Identity, workflow: Workflow<ReportParams>) {
  const handlers = new Map<string, (input: unknown) => Promise<ToolResult>>();
  const server = {
    registerTool(name: string, _config: unknown, handler: (input: unknown) => Promise<ToolResult>) {
      handlers.set(name, handler);
    },
  } as unknown as McpServer;

  const ctx: TenantContext = { connectionString: databaseUrl!, orgId: identity.orgId };
  registerStartSalesReport(server, identity, ctx, workflow);
  registerGetReportStatus(server, identity, ctx, workflow);
  registerApproveReport(server, identity, ctx, workflow);
  return handlers;
}

// The write limiter asks the caller's Durable Object. Allow every write here; the limiter's
// own behaviour is covered by the Worker tests.
const userState = {
  getByName: () => ({ consumeWrite: async () => ({ allowed: true, remaining: 9 }) }),
} as unknown as DurableObjectNamespace<UserState>;

async function call(
  identity: Identity,
  workflow: Workflow<ReportParams>,
  name: string,
  input: unknown,
): Promise<ToolResult> {
  const handler = handlersFor(identity, workflow).get(name);
  assert.ok(handler, `${name} must be registered`);
  return runWithRequestContext(
    {
      identity,
      directory: new FakeDirectory(),
      requestId: randomUUID(),
      auth: {} as AuthLike,
      settingsCache: undefined,
      userState,
    },
    () => handler(input),
  );
}

function fakeWorkflow(status: InstanceStatus['status'] = 'queued') {
  const created: Array<{ id?: string; params?: ReportParams }> = [];
  // Every event the tools send, so a test can assert the run it was sent to and its payload.
  const events: Array<{ id: string; type: string; payload: unknown }> = [];
  const instance = (id?: string) => ({
    id,
    status: async () => ({ status }),
    async sendEvent(event: { type: string; payload: unknown }) {
      events.push({ id: id ?? "", type: event.type, payload: event.payload });
    },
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
  return { workflow, created, events };
}

test('start_sales_report creates one instance for the caller and returns its id', async () => {
  const { workflow, created } = fakeWorkflow();

  const result = await call(ALICE, workflow, 'start_sales_report', { year: 2024 });
  assert.equal(result.isError, undefined);

  const started = result.structuredContent as { report_id: string; status: string; year: number };
  assert.equal(started.status, 'queued');
  assert.equal(started.year, 2024);

  // One instance, named by the id the tool returned, with the verified envelope in its
  // params. The Workflow validates these again when it starts.
  assert.equal(created.length, 1);
  assert.equal(created[0]?.id, started.report_id);
  const params = reportParamsSchema.parse(created[0]?.params);
  assert.equal(params.reportId, started.report_id);
  assert.equal(params.tenant.userId, ALICE.userId);
  assert.equal(params.tenant.orgId, ORG);

  // The row exists before the run does, so the status tool works as soon as the call ends.
  const row = await getReport(tenantCtx, { reportId: started.report_id, userId: ALICE.userId });
  assert.equal(row?.status, 'queued');

  // The same user can read it back.
  const status = await call(ALICE, workflow, 'get_report_status', { report_id: started.report_id });
  assert.equal(status.isError, undefined);
  const view = status.structuredContent as {
    status: string;
    instance_status: string;
    current_step: string;
    error: string | null;
    finished: boolean;
  };
  assert.equal(view.status, 'queued');
  assert.equal(view.instance_status, 'queued');
  assert.equal(view.current_step, 'queued');
  assert.equal(view.error, null);
  assert.equal(view.finished, false);
});

test('another member cannot read the run, but an admin of the same company can', async () => {
  const { workflow } = fakeWorkflow();
  const started = (
    await call(ALICE, workflow, 'start_sales_report', {})
  ).structuredContent as { report_id: string };

  // Bob gets the same answer as for an unknown id: no confirmation that Alice's run exists.
  const bobsView = await call(BOB, workflow, 'get_report_status', { report_id: started.report_id });
  assert.equal(bobsView.isError, true);
  assert.match(bobsView.content[0]?.text ?? '', /belongs to you/i);
  assert.doesNotMatch(bobsView.content[0]?.text ?? '', /2024|revenue/i);

  // An admin may look after any run in their company; approval needs that.
  const adminsView = await call(ADMIN, workflow, 'get_report_status', {
    report_id: started.report_id,
  });
  assert.equal(adminsView.isError, undefined);
  assert.equal((adminsView.structuredContent as { status: string }).status, 'queued');
});

test('a company admin cannot read another company’s run', async () => {
  const { workflow } = fakeWorkflow();
  const started = (
    await call(ALICE, workflow, 'start_sales_report', {})
  ).structuredContent as { report_id: string };

  const outsidersView = await call(OUTSIDER, workflow, 'get_report_status', {
    report_id: started.report_id,
  });
  assert.equal(outsidersView.isError, true);
  assert.match(outsidersView.content[0]?.text ?? '', /belongs to (you|this company)/i);
});

test('an admin approves a waiting report, and the event names the admin from the token', async () => {
  const { workflow, events } = fakeWorkflow('waiting');
  const started = (
    await call(ALICE, workflow, 'start_sales_report', { year: 2024 })
  ).structuredContent as { report_id: string };

  // The report reached the approval gate.
  assert.equal(
    await saveReportForApproval(tenantCtx, started.report_id, mergePages([], 2024)),
    true,
  );

  const result = await call(ADMIN, workflow, 'approve_report', { report_id: started.report_id });
  assert.equal(result.isError, undefined);
  assert.equal((result.structuredContent as { status: string }).status, 'approval_sent');

  // One event, to this run, carrying the approver's VERIFIED id. The run does the final
  // role check with it, so an event naming a non-admin cannot publish anything.
  assert.equal(events.length, 1);
  assert.equal(events[0]?.id, started.report_id);
  assert.equal(events[0]?.type, REPORT_APPROVAL_EVENT);
  assert.deepEqual(events[0]?.payload, { approverId: ADMIN.userId });
});

test('a member cannot approve, and no event is sent', async () => {
  const { workflow, events } = fakeWorkflow('waiting');
  const started = (
    await call(ALICE, workflow, 'start_sales_report', { year: 2024 })
  ).structuredContent as { report_id: string };
  await saveReportForApproval(tenantCtx, started.report_id, mergePages([], 2024));

  const result = await call(ALICE, workflow, 'approve_report', { report_id: started.report_id });
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? '', /only a company admin/i);
  assert.equal(events.length, 0);
});

test('a report still building cannot be approved', async () => {
  const { workflow, events } = fakeWorkflow();
  const started = (
    await call(ALICE, workflow, 'start_sales_report', { year: 2024 })
  ).structuredContent as { report_id: string };

  const result = await call(ADMIN, workflow, 'approve_report', { report_id: started.report_id });
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? '', /not ready for approval/i);
  assert.equal(events.length, 0);
});

test('a published report cannot be approved twice', async () => {
  const { workflow, events } = fakeWorkflow('complete');
  const started = (
    await call(ALICE, workflow, 'start_sales_report', { year: 2024 })
  ).structuredContent as { report_id: string };
  await saveReportForApproval(tenantCtx, started.report_id, mergePages([], 2024));
  await publishReport(tenantCtx, { reportId: started.report_id, approvedBy: ADMIN.userId });

  const result = await call(ADMIN, workflow, 'approve_report', { report_id: started.report_id });
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? '', /already published/i);
  assert.equal(events.length, 0);
});

test('another company’s admin cannot approve this company’s report', async () => {
  const { workflow, events } = fakeWorkflow('waiting');
  const started = (
    await call(ALICE, workflow, 'start_sales_report', { year: 2024 })
  ).structuredContent as { report_id: string };
  await saveReportForApproval(tenantCtx, started.report_id, mergePages([], 2024));

  const result = await call(OUTSIDER, workflow, 'approve_report', { report_id: started.report_id });
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? '', /belongs to this company/i);
  assert.equal(events.length, 0);
});
