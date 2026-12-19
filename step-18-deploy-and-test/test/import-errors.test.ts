import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importStoreFailureMessage } from '../src/tools/errors.js';

// Regression tests for the producer's error message. When the Worker was pointed at a
// database without migration 0012, Postgres returned 42P01 and the tool told the user to
// "try again in a moment", which hid a configuration problem. A missing table or column
// must now point at the migrations instead.

test('an undefined table points at the migrations', () => {
  const message = importStoreFailureMessage({ code: '42P01' });
  assert.match(message, /migration/i);
  assert.doesNotMatch(message, /relation|public\./i);
});

test('an undefined column also points at the migrations', () => {
  assert.match(importStoreFailureMessage({ code: '42703' }), /migration/i);
});

test('a missing schema also points at the migrations', () => {
  assert.match(importStoreFailureMessage({ code: '3F000' }), /migration/i);
});

test('other failures keep the retry guidance', () => {
  const message = importStoreFailureMessage(new Error('connection reset'));
  assert.match(message, /could not be recorded/);
  assert.match(message, /Try again in a moment/);
  assert.doesNotMatch(message, /connection reset/);
});

test('a non-error value still returns a safe message', () => {
  assert.match(importStoreFailureMessage(undefined), /could not be recorded/);
});
