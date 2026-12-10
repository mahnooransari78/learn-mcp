import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { checkApprovalRights } from '../src/workflows/approval.js';
import {
  createQueuedReport,
  getReport,
  markReportStopped,
  publishReport,
  saveReportForApproval,
} from '../src/workflows/report-store.js';
import { mergePages } from '../src/workflows/report-summary.js';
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
  throw new Error('APP_DATABASE_URL must point at the app_connector role on the step-13 branch.');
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
