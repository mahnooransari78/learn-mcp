import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  checkActiveSubscription,
  checkApprovalRights,
  checkStarterMembership,
  STARTER_REMOVED_REASON,
} from '../src/workflows/approval.js';
import { SUBSCRIPTION_CANCELLED_REASON } from '../src/billing/subscription.js';
import {
  applyStripePlanChange,
  applySubscriptionCancelled,
  readCompanyPlan,
  recordCheckoutSession,
} from '../src/billing/store.js';
import {
  createQueuedReport,
  getReport,
  markReportStopped,
  publishReport,
  saveReportForApproval,
} from '../src/workflows/report-store.js';
import { mergePages } from '../src/workflows/report-summary.js';
import { workflowToTaskStatus } from '../src/tasks/store.js';
import { FakeDirectory } from './fakes.js';

// The approval gate, which is the whole point of step 13's last prompt: a report is not
// published because someone clicked approve, but because that person is STILL an admin and
// the starter is STILL a member at the moment of publishing.
//
// The directory checks use FakeDirectory, the same fake the tenancy suite uses, so the test
// can demote a person between the approval and the publish exactly as Better Auth's tables
// would after an admin changed a role.

const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('APP_DATABASE_URL must point at the app_connector role on the step-20 branch.');
}

const ORG = `test_approval_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
const ctx = { connectionString: databaseUrl, orgId: ORG };
const ADMIN_ID = 'user_admin';
const STARTER_ID = 'user_starter';

function directoryWith(approverRole: string, starterRole: string): FakeDirectory {
  const directory = new FakeDirectory();
  directory.add(ORG, ADMIN_ID, approverRole);
  directory.add(ORG, STARTER_ID, starterRole);
  return directory;
}

test('a current admin and a current member may publish', async () => {
  const decision = await checkApprovalRights(directoryWith('admin', 'member'), {
    orgId: ORG,
    approverId: ADMIN_ID,
    starterId: STARTER_ID,
  });
  assert.deepEqual(decision, { allowed: true });
});

test('a demoted approver is refused with a clear reason', async () => {
  const decision = await checkApprovalRights(directoryWith('member', 'member'), {
    orgId: ORG,
    approverId: ADMIN_ID,
    starterId: STARTER_ID,
  });
  assert.equal(decision.allowed, false);
  assert.match(decision.allowed === false ? decision.reason : '', /no longer a company admin/i);
});

test('an approver who was removed is refused', async () => {
  const directory = new FakeDirectory();
  directory.add(ORG, STARTER_ID, 'member');
  const decision = await checkApprovalRights(directory, {
    orgId: ORG,
    approverId: ADMIN_ID,
    starterId: STARTER_ID,
  });
  assert.equal(decision.allowed, false);
  assert.match(decision.allowed === false ? decision.reason : '', /no longer a member/i);
});

test('a removed starter blocks publication even when the approver is an admin', async () => {
  const directory = new FakeDirectory();
  directory.add(ORG, ADMIN_ID, 'admin');
  const decision = await checkApprovalRights(directory, {
    orgId: ORG,
    approverId: ADMIN_ID,
    starterId: STARTER_ID,
  });
  assert.equal(decision.allowed, false);
  assert.match(decision.allowed === false ? decision.reason : '', /started this report is no longer/i);
});

test('a demotion between approval and publish leaves the report unpublished', async () => {
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: STARTER_ID, year: 2024 });
  assert.equal(await saveReportForApproval(ctx, reportId, mergePages([], 2024)), true);

  // The admin approved while they were an admin, then a colleague demoted them before the
  // run reached its publish step.
  const directory = directoryWith('member', 'member');
  const decision = await checkApprovalRights(directory, {
    orgId: ORG,
    approverId: ADMIN_ID,
    starterId: STARTER_ID,
  });
  assert.equal(decision.allowed, false);

  // The workflow records the refusal, and the publish guard refuses the report too.
  await markReportStopped(ctx, {
    reportId,
    userId: STARTER_ID,
    year: 2024,
    status: 'refused',
    reason: decision.allowed === false ? decision.reason : 'test',
  });
  assert.equal(await publishReport(ctx, { reportId, approvedBy: ADMIN_ID }), false);

  const row = await getReport(ctx, { reportId, userId: STARTER_ID });
  assert.equal(row?.status, 'refused');
  assert.match(row?.reason ?? '', /no longer a company admin/i);
});

// The checks below are the ones the Workflow now runs INSIDE its steps, not only at the
// start and at publish time: "count this year's orders", "record progress after page N" and
// "save the report for approval" each re-read the starter from D1 first. The test drives the
// same helper the steps call, so it proves both the decision and the row the task store reads.

test('a starter removed mid-run stops the report and the task reads as cancelled', async () => {
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: STARTER_ID, year: 2024 });

  // The person started the report, then left the company while it was building. The
  // directory no longer knows them, so the next guarded step must stop the run.
  const directory = new FakeDirectory();
  const decision = await checkStarterMembership(directory, {
    orgId: ORG,
    starterId: STARTER_ID,
  });

  assert.equal(decision.allowed, false);
  const reason = decision.allowed === false ? decision.reason : '';
  assert.equal(reason, STARTER_REMOVED_REASON);

  // The Workflow records the refusal (never "failed"), which is what the task store keys on.
  await markReportStopped(ctx, {
    reportId,
    userId: STARTER_ID,
    year: 2024,
    status: 'refused',
    reason,
  });

  const row = await getReport(ctx, { reportId, userId: STARTER_ID });
  assert.equal(row?.status, 'refused');
  assert.equal(row?.reason, STARTER_REMOVED_REASON);

  const task = workflowToTaskStatus(row!.status, 'errored', row!.reason);
  assert.equal(task.status, 'cancelled');
  assert.equal(task.error, undefined);

  // And the publish gate independently refuses, so a late approval cannot resurrect it.
  assert.equal(await publishReport(ctx, { reportId, approvedBy: ADMIN_ID }), false);
});

test('a cancelled subscription stops a queued report at its next run-time check', async () => {
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: STARTER_ID, year: 2024 });

  // The company upgraded and then cancelled while the report was queued. The cancellation
  // is recorded by the same store code the signed Stripe webhook calls.
  const sessionId = `cs_test_${randomUUID().replace(/-/g, '')}`;
  const subscriptionId = `sub_test_${randomUUID().replace(/-/g, '')}`;
  const nowSeconds = Math.floor(Date.now() / 1000);
  await recordCheckoutSession(ctx, { sessionId, planId: 'growth', createdBy: ADMIN_ID });
  const upgraded = await applyStripePlanChange(ctx, {
    eventId: `evt_test_${randomUUID().replace(/-/g, '')}`,
    eventType: 'checkout.session.completed',
    eventCreated: nowSeconds - 10,
    checkoutSessionId: sessionId,
    stripeCustomerId: 'cus_test_report_cancel',
    stripeSubscriptionId: subscriptionId,
  });
  assert.equal(upgraded.status, 'applied');

  const cancelled = await applySubscriptionCancelled(ctx, {
    eventId: `evt_test_${randomUUID().replace(/-/g, '')}`,
    eventType: 'customer.subscription.deleted',
    eventCreated: nowSeconds - 5,
    stripeSubscriptionId: subscriptionId,
  });
  assert.equal(cancelled.status, 'applied');
  assert.equal(cancelled.status === 'applied' ? cancelled.planId : null, 'starter');

  const plan = await readCompanyPlan(ctx);
  assert.equal(plan.planId, 'starter');
  assert.equal(plan.subscriptionStatus, 'cancelled');

  // The next run-time check inside the report steps refuses the run.
  const decision = await checkActiveSubscription(ctx);
  assert.equal(decision.allowed, false);
  const reason = decision.allowed === false ? decision.reason : '';
  assert.equal(reason, SUBSCRIPTION_CANCELLED_REASON);

  await markReportStopped(ctx, {
    reportId,
    userId: STARTER_ID,
    year: 2024,
    status: 'refused',
    reason,
  });
  const row = await getReport(ctx, { reportId, userId: STARTER_ID });
  assert.equal(row?.status, 'refused');
  assert.equal(row?.reason, SUBSCRIPTION_CANCELLED_REASON);

  const task = workflowToTaskStatus(row!.status, 'errored', row!.reason);
  assert.equal(task.status, 'cancelled');
  assert.equal(task.statusMessage, SUBSCRIPTION_CANCELLED_REASON);
  assert.equal(task.error, undefined);

  // A late approval cannot publish a report stopped by cancellation.
  assert.equal(await publishReport(ctx, { reportId, approvedBy: ADMIN_ID }), false);
});

test('a starter demoted mid-run keeps building rights but loses the right to approve', async () => {
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: STARTER_ID, year: 2024 });

  // ADMIN at the start, demoted to MEMBER while the run was reading pages. A member may
  // still have their own report built: the mid-run gate checks membership, not role.
  const directory = new FakeDirectory();
  directory.add(ORG, STARTER_ID, 'member');
  assert.deepEqual(
    await checkStarterMembership(directory, { orgId: ORG, starterId: STARTER_ID }),
    { allowed: true },
  );

  // The run finishes and parks the report for approval.
  assert.equal(await saveReportForApproval(ctx, reportId, mergePages([], 2024)), true);

  // The demoted person now tries to approve their own report. A member cannot, so nothing
  // is published and the report stays awaiting a current admin.
  const approval = await checkApprovalRights(directory, {
    orgId: ORG,
    approverId: STARTER_ID,
    starterId: STARTER_ID,
  });
  assert.equal(approval.allowed, false);
  assert.match(approval.allowed === false ? approval.reason : '', /no longer a company admin/i);

  // The row is untouched by the refused check. The Workflow records the refusal in the same
  // step as the publish, and the publish guard then has nothing to match.
  const waiting = await getReport(ctx, { reportId, userId: STARTER_ID });
  assert.equal(waiting?.status, 'awaiting_approval');

  await markReportStopped(ctx, {
    reportId,
    userId: STARTER_ID,
    year: 2024,
    status: 'refused',
    reason: approval.allowed === false ? approval.reason : 'test',
  });
  assert.equal(await publishReport(ctx, { reportId, approvedBy: STARTER_ID }), false);
  const row = await getReport(ctx, { reportId, userId: STARTER_ID });
  assert.equal(row?.status, 'refused');
});
