import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createQueuedReport,
  getReport,
  markReportStopped,
  publishReport,
  saveReportForApproval,
} from '../src/workflows/report-store.js';
import { mergePages } from '../src/workflows/report-summary.js';

// The queries behind start_sales_report and get_report_status, run against the step-14
// branch through the connector role (never the owner: that one has BYPASSRLS and would stop
// proving the tenant policy).
//
// These tests cover the two boundaries the tools rely on:
//   * a report is visible to the company that owns it, and to nobody else;
//   * inside a company, a member sees only their own runs unless the tool asks for the
//     admin-wide view (userId: null).
const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('APP_DATABASE_URL must point at the app_connector role on the step-14 branch.');
}

const ORG = `test_report_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
const OTHER_ORG = `test_report_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
const ctx = { connectionString: databaseUrl, orgId: ORG };
const otherCtx = { connectionString: databaseUrl, orgId: OTHER_ORG };

const USER_A = 'user_report_a';
const USER_B = 'user_report_b';

test('a queued report is visible only to its user and its company', async () => {
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: USER_A, year: 2024 });

  const own = await getReport(ctx, { reportId, userId: USER_A });
  assert.ok(own, 'the user who started the report must see it');
  assert.equal(own.status, 'queued');
  assert.equal(own.progress_step, 'queued');
  assert.equal(own.orders_total, 0);
  assert.equal(own.summary, null);

  // A colleague in the same company is not told the report exists.
  assert.equal(await getReport(ctx, { reportId, userId: USER_B }), null);

  // The admin-wide view (userId: null) is the one get_report_status uses for admins.
  const companyWide = await getReport(ctx, { reportId, userId: null });
  assert.ok(companyWide, 'an admin may look after any run in the company');

  // Another company sees nothing, even with the admin-wide filter: row-level security
  // makes the row invisible rather than relying on the WHERE clause alone.
  assert.equal(await getReport(otherCtx, { reportId, userId: null }), null);
});

test('a saved report waits for approval and a repeat save changes nothing', async () => {
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: USER_A, year: 2024 });

  const summary = mergePages([], 2024);
  assert.equal(await saveReportForApproval(ctx, reportId, summary), true);

  // A retried save step finds nothing left to update and says so.
  assert.equal(await saveReportForApproval(ctx, reportId, summary), false);

  const waiting = await getReport(ctx, { reportId, userId: USER_A });
  assert.ok(waiting);
  assert.equal(waiting.status, 'awaiting_approval');
  assert.equal(waiting.summary?.year, 2024);
  assert.equal(waiting.summary?.months.length, 12);
  // Not finished yet: an admin still has to approve it.
  assert.equal(waiting.finished_at, null);

  // Publishing is the one transition out of awaiting approval, and it records who did it.
  assert.equal(await publishReport(ctx, { reportId, approvedBy: USER_B }), true);
  assert.equal(await publishReport(ctx, { reportId, approvedBy: USER_B }), false);

  const published = await getReport(ctx, { reportId, userId: USER_A });
  assert.equal(published?.status, 'published');
  assert.equal(published?.approved_by, USER_B);
  assert.ok(published?.published_at instanceof Date, 'published_at is recorded');

  // A late failure report must not turn a published report into a failed one.
  await markReportStopped(ctx, {
    reportId,
    userId: USER_A,
    year: 2024,
    status: 'failed',
    reason: 'Late failure that must not overwrite a published report.',
  });
  const stillPublished = await getReport(ctx, { reportId, userId: USER_A });
  assert.equal(stillPublished?.status, 'published');
});

test('a report waiting for approval can still be refused', async () => {
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: USER_A, year: 2024 });
  assert.equal(await saveReportForApproval(ctx, reportId, mergePages([], 2024)), true);

  await markReportStopped(ctx, {
    reportId,
    userId: USER_A,
    year: 2024,
    status: 'refused',
    reason: 'The person who approved this report is no longer a company admin.',
  });

  const refused = await getReport(ctx, { reportId, userId: USER_A });
  assert.equal(refused?.status, 'refused');
  // And it cannot be published after the refusal.
  assert.equal(await publishReport(ctx, { reportId, approvedBy: USER_B }), false);
});

test('a report that never started can be marked failed with a safe reason', async () => {
  const reportId = randomUUID();
  await createQueuedReport(ctx, { reportId, userId: USER_A, year: 2024 });

  await markReportStopped(ctx, {
    reportId,
    userId: USER_A,
    year: 2024,
    status: 'failed',
    reason: 'The background run could not be started.',
  });

  const failed = await getReport(ctx, { reportId, userId: USER_A });
  assert.ok(failed);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.reason, 'The background run could not be started.');
});
