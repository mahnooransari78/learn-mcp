import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tenantEnvelope } from '../src/tenant.js';
import { MAX_SCHEDULE_AHEAD_MS, reportParamsSchema } from '../src/workflows/params.js';

// The contract between start_sales_report and the Workflow instance it creates. The tool
// builds the envelope and the instance id; the Workflow validates them again because a
// payload can also arrive from the CLI. If the two ever drift, every run fails in its first
// step, so pin the round trip here.

const tenant = tenantEnvelope(
  { orgId: 'org_stockroom', userId: 'user_alice' },
  randomUUID(),
);

test('the envelope and ids a tool builds are a valid Workflow payload', () => {
  const reportId = randomUUID();
  const parsed = reportParamsSchema.parse({
    tenant,
    reportId,
    year: 2024,
    startAt: '2027-01-01T00:05:00Z',
  });

  assert.deepEqual(parsed.tenant, tenant);
  assert.equal(parsed.reportId, reportId);
  assert.equal(parsed.year, 2024);
  assert.equal(parsed.startAt, '2027-01-01T00:05:00Z');
});

test('the optional year and start can be left out', () => {
  const parsed = reportParamsSchema.parse({ tenant, reportId: randomUUID() });
  assert.equal(parsed.year, undefined);
  assert.equal(parsed.startAt, undefined);
});

test('an unsafe id is rejected before it reaches a log or a key', () => {
  const base = { tenant, reportId: randomUUID() };
  assert.equal(
    reportParamsSchema.safeParse({ ...base, tenant: { ...tenant, orgId: 'org:other' } }).success,
    false,
  );
  assert.equal(
    reportParamsSchema.safeParse({ ...base, tenant: { ...tenant, userId: 'u'.repeat(65) } }).success,
    false,
  );
  assert.equal(
    reportParamsSchema.safeParse({ ...base, tenant: { ...tenant, requestId: 'short' } }).success,
    false,
  );
  assert.equal(reportParamsSchema.safeParse({ ...base, reportId: 'not-a-uuid' }).success, false);
});

test('a bad year or a date without a time zone is rejected', () => {
  const base = { tenant, reportId: randomUUID() };
  assert.equal(reportParamsSchema.safeParse({ ...base, year: 1999 }).success, false);
  assert.equal(reportParamsSchema.safeParse({ ...base, year: 2024.5 }).success, false);
  // No zone: the moment would depend on the reader's clock.
  assert.equal(reportParamsSchema.safeParse({ ...base, startAt: '2027-01-01T00:05:00' }).success, false);
  assert.equal(reportParamsSchema.safeParse({ ...base, startAt: 'tomorrow' }).success, false);
});

test('a scheduled run stays inside the 365-day Workflows sleep limit', () => {
  assert.equal(MAX_SCHEDULE_AHEAD_MS, 365 * 24 * 60 * 60 * 1000);
});
