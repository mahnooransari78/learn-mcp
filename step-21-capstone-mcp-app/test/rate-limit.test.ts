import assert from "node:assert/strict";
import { test } from "node:test";
import type { RequestContext } from "../src/context.js";
import { runWithRequestContext } from "../src/context.js";
import {
  createRateLimitConsumer,
  RATE_LIMIT_PERIOD_MS,
  rateLimitKey,
  READ_LIMIT_PER_MINUTE,
  WRITE_LIMIT_PER_MINUTE,
  type RateLimitBindingLike,
  type RateLimitBindings,
} from "../src/rate-limit.js";
import type { Identity } from "../src/tenant.js";
import { enforceWriteLimit } from "../src/tools/write-limit.js";
import { FakeDirectory, allowLimits } from "./fakes.js";

// The Workers Rate Limiting binding adapter: the key comes from the verified identity,
// read and write use separate bindings with 120 and 20 per minute, and a missing, failing
// or malformed binding fails closed.

const ALICE: Identity = { userId: "user_rl_alice", orgId: "org_rl_a", role: "staff" };
const BOB: Identity = { userId: "user_rl_bob", orgId: "org_rl_b", role: "manager" };

function fakeBinding(success: boolean) {
  const keys: string[] = [];
  const binding: RateLimitBindingLike = {
    async limit({ key }) {
      keys.push(key);
      return { success };
    },
  };
  return { binding, keys };
}

test("the rate limit key is built from the verified company and user ids", async () => {
  const read = fakeBinding(true);
  const write = fakeBinding(true);
  const consumer = createRateLimitConsumer(
    { READ_LIMIT: read.binding, WRITE_LIMIT: write.binding },
    ALICE,
  );

  assert.equal(rateLimitKey(ALICE), "org_rl_a:user_rl_alice");
  await consumer("read");
  await consumer("write");
  assert.deepEqual(read.keys, ["org_rl_a:user_rl_alice"]);
  assert.deepEqual(write.keys, ["org_rl_a:user_rl_alice"]);

  const bob = createRateLimitConsumer({ READ_LIMIT: read.binding }, BOB);
  await bob("read");
  assert.deepEqual(read.keys, ["org_rl_a:user_rl_alice", "org_rl_b:user_rl_bob"]);
});

test("read and write calls use their own binding and per-minute limits", async () => {
  const read = fakeBinding(true);
  const write = fakeBinding(false);
  const binding = createRateLimitConsumer(
    { READ_LIMIT: read.binding, WRITE_LIMIT: write.binding },
    ALICE,
  );

  const readResult = await binding("read");
  assert.equal(readResult.allowed, true);
  assert.equal(readResult.limit, READ_LIMIT_PER_MINUTE);
  assert.equal(readResult.limit, 120);
  assert.equal(readResult.remaining, null, "the binding does not report a remaining count");

  const writeResult = await binding("write");
  assert.equal(writeResult.allowed, false);
  assert.equal(writeResult.limit, WRITE_LIMIT_PER_MINUTE);
  assert.equal(writeResult.limit, 20);
  assert.equal(writeResult.remaining, 0);
  assert.equal(writeResult.retryAfterMs, RATE_LIMIT_PERIOD_MS);
  assert.equal(writeResult.retryAfterMs, 60_000);
  assert.ok(Date.parse(writeResult.retryAt) > Date.now());
});

test("a missing or failing binding refuses the call instead of allowing it", async () => {
  const noBindings: RateLimitBindings = {};
  const missing = createRateLimitConsumer(noBindings, ALICE);
  await assert.rejects(() => missing("read"), /READ_LIMIT .* not configured/);
  await assert.rejects(() => missing("write"), /WRITE_LIMIT .* not configured/);

  const failing: RateLimitBindingLike = {
    async limit() {
      throw new Error("rate limit service unavailable");
    },
  };
  const consumer = createRateLimitConsumer({ READ_LIMIT: failing }, ALICE);
  const error = await enforceWriteLimit("create_product", async () => {
    throw new Error("rate limit service unavailable");
  });
  assert.ok(error);
  assert.match(error.content[0]?.text ?? "", /Could not verify the rate limit/);
  await assert.rejects(() => consumer("read"), /unavailable/);

  const malformed: RateLimitBindingLike = {
    async limit() {
      return {} as { success: boolean };
    },
  };
  const bad = createRateLimitConsumer({ READ_LIMIT: malformed }, ALICE);
  await assert.rejects(() => bad("read"), /unexpected result/);

  // Through the tool helper, a missing binding fails closed and never returns "allowed".
  const writeMissing = await enforceWriteLimit("create_product", () => missing("write"));
  assert.ok(writeMissing);
  assert.match(writeMissing.content[0]?.text ?? "", /Could not verify the rate limit/);
});

test("write tools read the per-request limiter from the verified request context", async () => {
  const calls: string[] = [];
  const context: RequestContext = {
    identity: ALICE,
    directory: new FakeDirectory(),
    requestId: "request-rate-limit-1",
    auth: {} as RequestContext["auth"],
    rateLimit: async (mode) => {
      calls.push(mode);
      return {
        allowed: false,
        limit: WRITE_LIMIT_PER_MINUTE,
        remaining: 0,
        retryAfterMs: 30_000,
        retryAt: new Date(Date.now() + 30_000).toISOString(),
      };
    },
  };

  const denied = await runWithRequestContext(context, () => enforceWriteLimit("create_product"));
  assert.ok(denied);
  assert.equal(denied.isError, true);
  assert.match(denied.content[0]?.text ?? "", /Rate limit reached: .*20 write calls per minute/);
  assert.deepEqual(calls, ["write"]);

  // The read/write injection point used by tests keeps working.
  const allowed = await enforceWriteLimit("create_product", async () => ({
    allowed: true,
    limit: 20,
    remaining: 19,
    retryAfterMs: 0,
    retryAt: new Date().toISOString(),
  }));
  assert.equal(allowed, null);
  assert.equal(typeof allowLimits, "function");
});
