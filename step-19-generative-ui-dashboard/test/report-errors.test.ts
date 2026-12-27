import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportStoreFailureMessage } from '../src/tools/errors.js';

// start_sales_report writes its row into a table added by migration 0013. A Worker pointed
// at a branch without it fails with 42P01, and "try again" would hide a setup problem: the
// message must point at the migrations, and never quote SQL or a relation name.

test('a missing reports table points at the migrations', () => {
  const message = reportStoreFailureMessage({ code: '42P01' });
  assert.match(message, /migration/i);
  assert.doesNotMatch(message, /relation|public\./i);
});

test('a missing reports column also points at the migrations', () => {
  assert.match(reportStoreFailureMessage({ code: '42703' }), /migration/i);
});

test('other report failures keep the retry guidance', () => {
  const message = reportStoreFailureMessage(new Error('connection reset'));
  assert.match(message, /could not be recorded/);
  assert.match(message, /Try again/);
  assert.doesNotMatch(message, /migration/i);
});
