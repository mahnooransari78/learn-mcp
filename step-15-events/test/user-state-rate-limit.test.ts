import assert from "node:assert";
import { test } from "node:test";
import { enforceWriteLimit } from "../src/tools/write-limit.js";
import {
  decideWrite,
  WRITE_LIMIT,
  WRITE_WINDOW_MS,
} from "../src/user-state/rate-limit.js";

const START = 1_700_000_000_000;

function allowed(timestamps: number[], now: number) {
  const result = decideWrite(timestamps, now);
  assert.strictEqual(result.allowed, true);
  if (!result.allowed) throw new Error("expected the write to be allowed");
  return result;
}

test("a first write is allowed and recorded", () => {
  const result = allowed([], START);
  assert.deepStrictEqual(result.timestamps, [START]);
  assert.strictEqual(result.remaining, WRITE_LIMIT - 1);
});

test("the twentieth write in a minute is allowed", () => {
  const timestamps = Array.from({ length: WRITE_LIMIT - 1 }, (_, index) => START + index * 1_000);
  const result = allowed(timestamps, START + 30_000);
  assert.strictEqual(result.timestamps.length, WRITE_LIMIT);
  assert.strictEqual(result.remaining, 0);
});

test("the twenty-first write is denied and says when to retry", () => {
  const timestamps = Array.from({ length: WRITE_LIMIT }, (_, index) => START + index * 1_000);
  const result = decideWrite(timestamps, START + 30_000);

  assert.strictEqual(result.allowed, false);
  if (result.allowed) return;

  // The oldest allowed call is at START, so the window reopens at START + 60 s.
  assert.strictEqual(result.retryAt, START + WRITE_WINDOW_MS);
  assert.strictEqual(result.retryAfterMs, WRITE_WINDOW_MS - 30_000);
  assert.strictEqual(result.limit, WRITE_LIMIT);
});

test("a call is allowed again once the oldest call leaves the window", () => {
  const timestamps = Array.from({ length: WRITE_LIMIT }, (_, index) => START + index * 1_000);

  const denied = decideWrite(timestamps, START + 30_000);
  assert.strictEqual(denied.allowed, false);

  const reopened = allowed(timestamps, START + WRITE_WINDOW_MS);
  // The call at exactly one minute old has expired; the other 19 are joined by this one.
  assert.strictEqual(reopened.timestamps.length, WRITE_LIMIT);
  assert.strictEqual(reopened.remaining, 0);
});

test("calls older than the window are forgotten", () => {
  const result = allowed([START - WRITE_WINDOW_MS - 1, START - 1], START);
  assert.deepStrictEqual(result.timestamps, [START - 1, START]);
});

test("stale calls cannot use up the quota", () => {
  const stale = Array.from({ length: 50 }, () => START - WRITE_WINDOW_MS - 1);
  const result = allowed(stale, START);
  assert.deepStrictEqual(result.timestamps, [START]);
  assert.strictEqual(result.remaining, WRITE_LIMIT - 1);
});

test("a timestamp from the future is ignored rather than blocking the user", () => {
  const result = allowed([START + 10_000], START);
  assert.deepStrictEqual(result.timestamps, [START]);
});

test("a write is allowed when the limit check succeeds", async () => {
  const result = await enforceWriteLimit("clear_draft", async () => ({
    allowed: true,
    remaining: WRITE_LIMIT - 1,
  }));
  assert.strictEqual(result, null);
});

test("a denied write returns a recoverable error naming the retry time", async () => {
  const retryAt = START + WRITE_WINDOW_MS;
  const result = await enforceWriteLimit("clear_draft", async () => ({
    allowed: false,
    retryAfterMs: WRITE_WINDOW_MS,
    retryAt,
    limit: WRITE_LIMIT,
  }));

  assert.ok(result);
  assert.strictEqual(result.isError, true);
  assert.match(result.content[0].text, /at most 20 write calls per minute/);
  assert.match(result.content[0].text, /no draft or saved order was changed/);
});

test("a failure to verify the limit blocks the write instead of allowing it", async () => {
  const result = await enforceWriteLimit("add_to_draft", async () => {
    throw new Error("Durable Object storage unavailable");
  });

  // Fail closed: the caller must get an error, never null (which would run the write).
  assert.ok(result);
  assert.strictEqual(result.isError, true);
  assert.match(result.content[0].text, /nothing was changed/);
});
