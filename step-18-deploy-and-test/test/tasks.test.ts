import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { McpServer, ServerContext } from '@modelcontextprotocol/server';
import { registerTasks, TASKS_EXTENSION } from '../src/tasks/register.js';
import { TASK_POLL_INTERVAL_MS, TASK_TTL_MS } from '../src/tasks/store.js';
import type { TenantContext } from '../src/db/tenant.js';
import type { Identity } from '../src/tenant.js';
import type { ReportParams } from '../src/workflows/params.js';
import { checkConfirmationRights, REPORT_CONFIRM_EVENT, STARTER_REMOVED_REASON } from '../src/workflows/approval.js';
import {
  createQueuedReport,
  getReport,
  markReportAwaitingConfirmation,
  markReportStopped,
  MAX_ORDERS,
  publishReport,
  saveProgress,
  saveReportForApproval,
  upsertReport,
} from '../src/workflows/report-store.js';
import { mergePages } from '../src/workflows/report-summary.js';
import { FakeDirectory } from './fakes.js';

// The Tasks extension, called the way the MCP runtime calls it: the handler each method
// registers, with a client that declares the Tasks capability and a fake Workflow binding
// but the real connector database.
//
// Two properties matter here and are not covered by the tool tests:
//   * a task ID is a report ID, so a guessed ID from another company must be refused by
//     every Tasks method before anything is read or terminated (tenant isolation);
//   * cancelling a task terminates the Workflow run behind it and leaves a durable record,
//     so a cancelled report cannot be resumed by a later poll (the step 14 checklist).

const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('APP_DATABASE_URL must point at the app_connector role on the step-18 branch.');
}

const ORG = `test_tasks_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
const OTHER_ORG = `test_tasks_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
const ctx: TenantContext = { connectionString: databaseUrl, orgId: ORG };
const otherCtx: TenantContext = { connectionString: databaseUrl, orgId: OTHER_ORG };

const STARTER: Identity = { userId: 'user_starter', orgId: ORG, role: 'member', tier: 'shared' };
const ADMIN: Identity = { userId: 'user_admin', orgId: ORG, role: 'admin', tier: 'shared' };
const OUTSIDER: Identity = { userId: 'user_outsider', orgId: OTHER_ORG, role: 'admin', tier: 'shared' };

type TaskHandler = (params: unknown, ctx: ServerContext) => Promise<unknown>;

// A client that declares the Tasks extension capability, which every Tasks method checks
// first: a client without Tasks must not be able to call them at all.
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

// The three Tasks methods, captured from registerTasks the way the MCP runtime captures
// them. The tenant context is built from the caller's identity, exactly as src/server.ts
// builds it from the verified token, so the outsider case really runs against another
// tenant.
function handlersFor(identity: Identity, workflow: Workflow<ReportParams>) {
  const handlers = new Map<string, TaskHandler>();
  const server = {
    server: {
      registerCapabilities() {},
      setRequestHandler(method: string, _options: unknown, handler: TaskHandler) {
        handlers.set(method, handler);
      },
    },
  } as unknown as McpServer;

  const tenantCtx: TenantContext = { connectionString: databaseUrl!, orgId: identity.orgId };
  registerTasks(server, identity, tenantCtx, workflow);
  return handlers;
}

// Every terminate() and every event the handler sends, so a test can prove which run was
// stopped, which payload reached it and that an unauthorised caller sent nothing.
function fakeWorkflow(status: InstanceStatus['status'] = 'running') {
  const terminated: string[] = [];
  const events: Array<{ id: string; type: string; payload: unknown }> = [];
  const instance = (id?: string) => ({
    id,
    status: async () => ({ status }),
    async terminate() {
      terminated.push(id ?? '');
    },
    async sendEvent(event: { type: string; payload: unknown }) {
      events.push({ id: id ?? '', type: event.type, payload: event.payload });
    },
  });
  const workflow = {
    async get(id: string) {
      return instance(id);
    },
  } as unknown as Workflow<ReportParams>;
  return { workflow, terminated, events };
}

async function call(
  identity: Identity,
  workflow: Workflow<ReportParams>,
  method: string,
  params: unknown,
): Promise<unknown> {
  const handler = handlersFor(identity, workflow).get(method);
  assert.ok(handler, `${method} must be registered`);
  return handler(params, tasksClient());
}

test('a task ID from another company is refused by tasks/get, tasks/update and tasks/cancel', async () => {
  const { workflow, terminated } = fakeWorkflow();
  const reportId = randomUUID();

  // The starter's run, plus a report waiting for input so tasks/update has something to
  // refuse too. Both rows live in the starter's company.
  await createQueuedReport(ctx, { reportId, userId: STARTER.userId, year: 2024 });
  await markReportAwaitingConfirmation(ctx, {
    reportId,
    userId: STARTER.userId,
    year: 2024,
    ordersTotal: 150,
  });

  for (const method of ['tasks/get', 'tasks/cancel', 'tasks/update']) {
    const params =
      method === 'tasks/update'
        ? { taskId: reportId, inputResponses: { confirm_report: { confirmed: true } } }
        : { taskId: reportId };

    await assert.rejects(
      () => call(OUTSIDER, workflow, method, params),
      (error: unknown) =>
        error instanceof Error && /belongs to this company/i.test(error.message),
      `${method} must refuse another company's task ID`,
    );
  }

  // Nothing was read or stopped: the refusal happens before terminate() or an event.
  assert.deepEqual(terminated, []);

  // The owner still sees the same task, so the refusal is about the tenant, not the ID.
  const owner = (await call(
    STARTER,
    workflow,
    'tasks/get',
    { taskId: reportId },
  )) as { taskId: string; status: string; inputRequests?: Record<string, unknown> };
  assert.equal(owner.taskId, reportId);
  assert.equal(owner.status, 'input_required');
  assert.ok(owner.inputRequests?.confirm_report, 'the owner still sees the input request');
});

test('cancelling a task terminates its Workflow run and records the refusal', async () => {
  const { workflow, terminated } = fakeWorkflow('running');
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: STARTER.userId, year: 2024 });

  const result = await call(STARTER, workflow, 'tasks/cancel', { taskId: reportId });
  assert.deepEqual(result, {});

  // Exactly one terminate, on the run the task ID names. Cancellation is the whole point
  // of tasks/cancel: without it the Workflow would keep building the report in the
  // background while the client believes it stopped.
  assert.deepEqual(terminated, [reportId]);

  // The refusal is durable, so a later tasks/get cannot report the run as still working.
  const row = await getReport(ctx, { reportId, userId: STARTER.userId });
  assert.equal(row?.status, 'refused');
  assert.match(row?.reason ?? '', /cancelled by the caller/i);

  const state = (await call(STARTER, workflow, 'tasks/get', { taskId: reportId })) as {
    status: string;
    error?: { code: number; message: string };
  };
  assert.equal(state.status, 'failed');
  // The spec asks for a JSON-RPC error object on a failed task, never a bare string.
  assert.equal(state.error?.code, -32603);
  assert.match(state.error?.message ?? '', /refused/i);

  // A finished report cannot be cancelled twice: the row already records the ending.
  const publishedId = randomUUID();
  await createQueuedReport(ctx, { reportId: publishedId, userId: STARTER.userId, year: 2024 });
  await saveReportForApproval(ctx, publishedId, mergePages([], 2024));
  await publishReport(ctx, { reportId: publishedId, approvedBy: ADMIN.userId });

  await assert.rejects(
    () => call(ADMIN, workflow, 'tasks/cancel', { taskId: publishedId }),
    (error: unknown) => error instanceof Error && /already completed/i.test(error.message),
    'a published report is already terminal',
  );
  assert.deepEqual(terminated, [reportId], 'a refused cancel stops no run');
});

test('a member cancels only their own run, an admin cancels any run in the company', async () => {
  const { workflow, terminated } = fakeWorkflow('running');
  const ownId = randomUUID();
  const otherUsersId = randomUUID();
  await createQueuedReport(ctx, { reportId: ownId, userId: STARTER.userId, year: 2024 });
  await createQueuedReport(ctx, { reportId: otherUsersId, userId: 'user_colleague', year: 2024 });

  // A member's own task ID works...
  await call(STARTER, workflow, 'tasks/cancel', { taskId: ownId });
  assert.deepEqual(terminated, [ownId]);

  // ...another member's task ID is indistinguishable from one that does not exist, so the
  // member cannot stop a colleague's run.
  await assert.rejects(
    () => call(STARTER, workflow, 'tasks/cancel', { taskId: otherUsersId }),
    (error: unknown) => error instanceof Error && /belongs to this company/i.test(error.message),
  );
  assert.deepEqual(terminated, [ownId]);

  // An admin may cancel any run in the company; approval needs that reach.
  await call(ADMIN, workflow, 'tasks/cancel', { taskId: otherUsersId });
  assert.deepEqual(terminated, [ownId, otherUsersId]);
});

test('input requests are elicitation/create requests in the shape the spec defines', async () => {
  const { workflow } = fakeWorkflow('waiting');

  // The confirmation gate: a year too big for one report, so the run waits for its starter.
  const confirming = randomUUID();
  await createQueuedReport(ctx, { reportId: confirming, userId: STARTER.userId, year: 2024 });
  await markReportAwaitingConfirmation(ctx, {
    reportId: confirming,
    userId: STARTER.userId,
    year: 2024,
    ordersTotal: 150,
  });

  const confirmTask = (await call(STARTER, workflow, 'tasks/get', { taskId: confirming })) as {
    status: string;
    inputRequests?: Record<string, unknown>;
  };
  assert.equal(confirmTask.status, 'input_required');

  // The exact shape: an embedded elicitation/create request, nothing else. A client renders
  // it with its elicitation UI and answers the key with tasks/update, so a stray title or
  // description key would leave the form unrenderable.
  assert.deepEqual(confirmTask.inputRequests, {
    confirm_report: {
      method: 'elicitation/create',
      params: {
        mode: 'form',
        message:
          `Report ${confirming} covers 150 orders, which exceeds the ${MAX_ORDERS}-order ` +
          'limit for a single report. Confirm to build it anyway, or decline to cancel.',
        requestedSchema: {
          type: 'object',
          properties: {
            confirmed: {
              type: 'boolean',
              description: 'Set true to build the report despite its size, or false to cancel.',
            },
          },
          required: ['confirmed'],
        },
      },
    },
  });

  // The approval gate builds its request the same way.
  const approving = randomUUID();
  await createQueuedReport(ctx, { reportId: approving, userId: STARTER.userId, year: 2024 });
  await saveReportForApproval(ctx, approving, mergePages([], 2024));

  const approveTask = (await call(STARTER, workflow, 'tasks/get', { taskId: approving })) as {
    status: string;
    inputRequests?: Record<string, unknown>;
  };
  assert.equal(approveTask.status, 'input_required');
  assert.deepEqual(approveTask.inputRequests, {
    approve_report: {
      method: 'elicitation/create',
      params: {
        mode: 'form',
        message: `Report ${approving} is ready to publish. A company admin must approve it first.`,
        requestedSchema: {
          type: 'object',
          properties: {
            confirmed: {
              type: 'boolean',
              description: 'Set true to approve and publish the report, or false to decline.',
            },
          },
          required: ['confirmed'],
        },
      },
    },
  });
});

test('tasks/get answers with the Task shape the spec defines', async () => {
  const { workflow } = fakeWorkflow('waiting');
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: STARTER.userId, year: 2024 });
  await markReportAwaitingConfirmation(ctx, {
    reportId,
    userId: STARTER.userId,
    year: 2024,
    ordersTotal: 150,
  });

  // Read the row first, so its timestamps are the ones tasks/get will return: nothing
  // writes between this read and the poll.
  const row = await getReport(ctx, { reportId, userId: STARTER.userId });
  assert.ok(row);

  const task = (await call(STARTER, workflow, 'tasks/get', { taskId: reportId })) as Record<
    string,
    unknown
  >;

  // The Task envelope, exactly. createdAt and lastUpdatedAt are required by the spec and
  // used to be dropped, so a client could not apply the TTL backstop; ttlMs/pollIntervalMs
  // are the polling hints under their spec names.
  const { inputRequests, ...envelope } = task;
  assert.deepEqual(envelope, {
    taskId: reportId,
    status: 'input_required',
    statusMessage:
      'This report covers more orders than one report can read. Confirm to proceed, or decline to cancel.',
    createdAt: row.created_at.toISOString(),
    lastUpdatedAt: row.updated_at.toISOString(),
    ttlMs: TASK_TTL_MS,
    pollIntervalMs: TASK_POLL_INTERVAL_MS,
  });
  assert.ok(inputRequests, 'an input_required task must carry its input requests');

  // A failed task carries a JSON-RPC error object and no input requests.
  const failing = randomUUID();
  await createQueuedReport(ctx, { reportId: failing, userId: STARTER.userId, year: 2024 });
  await call(STARTER, workflow, 'tasks/cancel', { taskId: failing });

  const failedRow = await getReport(ctx, { reportId: failing, userId: STARTER.userId });
  assert.ok(failedRow);

  const failed = (await call(STARTER, workflow, 'tasks/get', { taskId: failing })) as Record<
    string,
    unknown
  >;
  const { inputRequests: noRequests, ...failedEnvelope } = failed;
  assert.deepEqual(failedEnvelope, {
    taskId: failing,
    status: 'failed',
    createdAt: failedRow.created_at.toISOString(),
    lastUpdatedAt: failedRow.updated_at.toISOString(),
    ttlMs: TASK_TTL_MS,
    pollIntervalMs: TASK_POLL_INTERVAL_MS,
    error: { code: -32603, message: 'The report was refused.' },
  });
  assert.equal(noRequests, undefined, 'a failed task is not waiting for input');
});

// Authority at run time, the step 14 checklist item: the person who started the task is
// removed from the company while the task waits in input_required, so their answer can
// never legitimately arrive again. The run must stop instead of continuing, and the task
// must read cancelled rather than failed: nothing broke, the person is simply gone.
test('a starter removed while the task waits ends it as cancelled, and nothing is built', async () => {
  const { workflow, events } = fakeWorkflow('waiting');
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: STARTER.userId, year: 2024 });
  await markReportAwaitingConfirmation(ctx, {
    reportId,
    userId: STARTER.userId,
    year: 2024,
    ordersTotal: 150,
  });

  // The starter answers while their token still works. tasks/update hands the event to the
  // waiting run, carrying the user id taken from the verified token, never from tool input.
  await call(STARTER, workflow, 'tasks/update', {
    taskId: reportId,
    inputResponses: { confirm_report: { confirmed: true } },
  });
  assert.equal(events.length, 1);
  assert.deepEqual(events[0]?.payload, { confirmerId: STARTER.userId, confirmed: true });

  // The run wakes and re-checks membership BEFORE it builds anything. This is the exact
  // decision the confirmation gate makes, and the exact row write it performs; the only
  // part that cannot run here is the Workflow runtime itself (it imports cloudflare:workers,
  // which only Workers provides). The directory is what it looks like after the removal:
  // the starter is not in it any more.
  const decision = await checkConfirmationRights(new FakeDirectory(), {
    orgId: ORG,
    starterId: STARTER.userId,
    confirmerId: STARTER.userId,
  });
  assert.equal(decision.allowed, false);
  const reason = decision.allowed === false ? decision.reason : 'test';
  assert.equal(reason, STARTER_REMOVED_REASON);
  await markReportStopped(ctx, {
    reportId,
    userId: STARTER.userId,
    year: 2024,
    status: 'refused',
    reason,
  });

  // The starter's own token no longer resolves, so an admin of the company polls instead.
  const task = (await call(ADMIN, workflow, 'tasks/get', { taskId: reportId })) as Record<
    string,
    unknown
  >;
  assert.equal(task.status, 'cancelled');
  assert.equal(task.statusMessage, STARTER_REMOVED_REASON, 'the clear reason travels with it');
  assert.equal('error' in task, false, 'a cancellation is not a failure, so no error object');
  assert.equal(task.inputRequests, undefined, 'nobody can answer it any more');

  // The report was not built: refused, no summary, no page ever read.
  const row = await getReport(ctx, { reportId, userId: STARTER.userId });
  assert.equal(row?.status, 'refused');
  assert.equal(row?.summary ?? null, null);
  assert.equal(row?.orders_done, 0);

  // The wiring, checked in the source because the Workflow cannot be imported here: the
  // confirmation gate calls that shared decision, and it never writes its own sentence.
  // Without this, the mapping above could silently stop matching production behaviour.
  // (npm test runs from the step folder, which is where this file lives.)
  const source = readFileSync(
    join(process.cwd(), 'src/workflows/generate-sales-report.ts'),
    'utf8',
  );
  assert.match(source, /checkConfirmationRights\(/);
  assert.doesNotMatch(source, /no longer a member/);
});

test('an answer from another user or another company is refused, and nothing is built', async () => {
  const { workflow, events } = fakeWorkflow('waiting');
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: STARTER.userId, year: 2024 });
  await markReportAwaitingConfirmation(ctx, {
    reportId,
    userId: STARTER.userId,
    year: 2024,
    ordersTotal: 150,
  });

  // Another company: the task ID is refused by the tenant check before anything is sent,
  // and the report is left waiting exactly as it was.
  await assert.rejects(
    () =>
      call(OUTSIDER, workflow, 'tasks/update', {
        taskId: reportId,
        inputResponses: { confirm_report: { confirmed: true } },
      }),
    (error: unknown) => error instanceof Error && /belongs to this company/i.test(error.message),
  );
  assert.equal(events.length, 0, 'a foreign caller sends no event at all');
  assert.equal(
    (await getReport(ctx, { reportId, userId: STARTER.userId }))?.status,
    'awaiting_confirmation',
  );

  // Another user in the same company: the event is delivered with THEIR id, so the run
  // sees an answer from someone who did not start the report and refuses it.
  await call(ADMIN, workflow, 'tasks/update', {
    taskId: reportId,
    inputResponses: { confirm_report: { confirmed: true } },
  });
  assert.equal(events.length, 1);
  assert.deepEqual(events[0]?.payload, { confirmerId: ADMIN.userId, confirmed: true });

  const directory = new FakeDirectory();
  directory.add(ORG, ADMIN.userId, 'admin');
  directory.add(ORG, STARTER.userId, 'member');
  const decision = await checkConfirmationRights(directory, {
    orgId: ORG,
    starterId: STARTER.userId,
    confirmerId: ADMIN.userId,
  });
  assert.equal(decision.allowed, false);
  const reason = decision.allowed === false ? decision.reason : 'test';
  assert.match(reason, /only the person who started/i);
  await markReportStopped(ctx, {
    reportId,
    userId: STARTER.userId,
    year: 2024,
    status: 'refused',
    reason,
  });

  // A refusal that is not "the starter is gone" is a failed task, never a cancelled one:
  // cancellation is reserved for a run whose answer can never come.
  const task = (await call(ADMIN, workflow, 'tasks/get', { taskId: reportId })) as Record<
    string,
    unknown
  >;
  assert.equal(task.status, 'failed');
  assert.notEqual(task.status, 'cancelled');

  const row = await getReport(ctx, { reportId, userId: STARTER.userId });
  assert.equal(row?.status, 'refused');
  assert.equal(row?.summary ?? null, null, 'the report was not built');
});

// The happy path for tasks/update, end to end at the Tasks layer: the answer reaches the
// waiting run as one event, and that event names the caller from the verified token rather
// than any tool argument, so the Workflow can trust it.
test('a confirmed input request is delivered with the verified id, and the run resumes', async () => {
  const { workflow, events } = fakeWorkflow('running');
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: STARTER.userId, year: 2024 });
  await markReportAwaitingConfirmation(ctx, {
    reportId,
    userId: STARTER.userId,
    year: 2024,
    ordersTotal: 150,
  });

  const before = (await call(STARTER, workflow, 'tasks/get', { taskId: reportId })) as {
    status: string;
  };
  assert.equal(before.status, 'input_required');

  const updated = await call(STARTER, workflow, 'tasks/update', {
    taskId: reportId,
    inputResponses: { confirm_report: { confirmed: true } },
  });
  assert.deepEqual(updated, {}, 'tasks/update answers with an empty result');

  // Exactly one event, sent to this run, with the confirmation type and the verified user.
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], {
    id: reportId,
    type: REPORT_CONFIRM_EVENT,
    payload: { confirmerId: STARTER.userId, confirmed: true },
  });

  // The run resumes: the gate's next write records it as building again (the Workflow calls
  // upsertReport right after a confirmed answer), and the task stops asking for input.
  await upsertReport(ctx, { reportId, userId: STARTER.userId, year: 2024, ordersTotal: 150 });
  const after = (await call(STARTER, workflow, 'tasks/get', { taskId: reportId })) as Record<
    string,
    unknown
  >;
  assert.equal(after.status, 'working');
  assert.equal(after.inputRequests, undefined, 'nothing is outstanding any more');
});

// The spec's Task has no progress field, and statusMessage is where it says a working task
// describes its progress. The old code built a `progress` object that taskResponse never
// sent, so a polling client only ever saw "Report is building."
test('a working task reports its progress in statusMessage, and sends no non-spec field', async () => {
  const { workflow } = fakeWorkflow('running');
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: STARTER.userId, year: 2024 });
  await upsertReport(ctx, { reportId, userId: STARTER.userId, year: 2024, ordersTotal: 300 });
  // Absolute counts, exactly the values the Workflow writes after each page.
  await saveProgress(ctx, reportId, {
    ordersDone: 120,
    pagesDone: 3,
    step: 'read 120 of 300 orders',
  });

  const task = (await call(STARTER, workflow, 'tasks/get', { taskId: reportId })) as Record<
    string,
    unknown
  >;
  assert.equal(task.status, 'working');
  assert.equal(task.statusMessage, 'Report is building: read 120 of 300 orders (3 pages read).');
  assert.equal('progress' in task, false, 'the spec has no progress field, so none is sent');

  // The envelope is still exactly the spec's Task: nothing extra slipped in.
  assert.deepEqual(Object.keys(task).sort(), [
    'createdAt',
    'lastUpdatedAt',
    'pollIntervalMs',
    'status',
    'statusMessage',
    'taskId',
    'ttlMs',
  ]);
});

// The spec's rule for tasks/update: responses for keys that are not currently outstanding
// (never issued, already answered, superseded) are ignored, not an error, and a partial
// answer leaves the task waiting.
test('responses for keys that are not outstanding are ignored, and several keys are safe', async () => {
  const { workflow, events } = fakeWorkflow('running');
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: STARTER.userId, year: 2024 });
  await markReportAwaitingConfirmation(ctx, {
    reportId,
    userId: STARTER.userId,
    year: 2024,
    ordersTotal: 150,
  });

  // Only confirm_report is outstanding. A key that was never issued, and the other gate's
  // key, sit in the same map: they must be skipped instead of failing the call or reaching
  // the run, and the real answer must still be delivered exactly once.
  const mixed = await call(STARTER, workflow, 'tasks/update', {
    taskId: reportId,
    inputResponses: {
      nonsense: 'ignored',
      approve_report: { confirmed: true },
      confirm_report: { confirmed: true },
    },
  });
  assert.deepEqual(mixed, {});
  assert.equal(events.length, 1, 'exactly one event: only the outstanding request');
  assert.deepEqual(events[0]?.payload, { confirmerId: STARTER.userId, confirmed: true });

  // A call that answers nothing outstanding still succeeds, and changes nothing.
  const other = randomUUID();
  await createQueuedReport(ctx, { reportId: other, userId: STARTER.userId, year: 2024 });
  await markReportAwaitingConfirmation(ctx, {
    reportId: other,
    userId: STARTER.userId,
    year: 2024,
    ordersTotal: 150,
  });

  const nothing = await call(STARTER, workflow, 'tasks/update', {
    taskId: other,
    inputResponses: { approve_report: { confirmed: true } },
  });
  assert.deepEqual(nothing, {});
  assert.equal(events.length, 1, 'no event for a key that is not outstanding');
  assert.equal(
    (await getReport(ctx, { reportId: other, userId: STARTER.userId }))?.status,
    'awaiting_confirmation',
    'the task still waits for its real answer',
  );
});
