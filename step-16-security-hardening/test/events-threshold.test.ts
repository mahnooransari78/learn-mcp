import assert from "node:assert";
import { test } from "node:test";
import { crossedThreshold, monthOf, toCents } from "../src/events/threshold.js";

// The comparison has to be exact. A target reached at exactly 500000.00 is reached; a
// comparison in floating point would sometimes miss it, so every case below goes through
// the same decimal strings Postgres returns.

test("amounts become integer cents", () => {
  assert.strictEqual(toCents("0"), 0n);
  assert.strictEqual(toCents("0.00"), 0n);
  assert.strictEqual(toCents("1.05"), 105n);
  assert.strictEqual(toCents("500000.00"), 50_000_000n);
  assert.strictEqual(toCents("999999999999999999.99"), 99_999_999_999_999_999_999n);

  // Anything that is not a NUMERIC(...,2) string is a bug in the caller, not input to
  // sanitise, so it throws rather than silently comparing zero.
  assert.throws(() => toCents("12.5"));
  assert.throws(() => toCents("1,250.00"));
  assert.throws(() => toCents("-1.00"));
  assert.throws(() => toCents(""));
});

test("a threshold fires only on the order that crosses it", () => {
  // The crossing: before is below the line, after is on or above it.
  assert.strictEqual(crossedThreshold("499999.99", "500000.00", "500000.00"), true);

  // Not yet, exactly at it, and already past it before this order.
  assert.strictEqual(crossedThreshold("400000.00", "499999.99", "500000.00"), false);
  assert.strictEqual(crossedThreshold("500000.00", "510000.00", "500000.00"), false);
  assert.strictEqual(crossedThreshold("600000.00", "700000.00", "500000.00"), false);

  // A single large order can jump over the line and still be the crossing.
  assert.strictEqual(crossedThreshold("100.00", "900000.00", "500000.00"), true);

  // Zero means "no target set", the schema default, so a new company stays quiet even
  // when it has sales.
  assert.strictEqual(crossedThreshold("0.00", "100.00", "0.00"), false);
  assert.strictEqual(crossedThreshold("0.00", "100.00", "0"), false);
});

test("the period is the order's month, not today", () => {
  assert.strictEqual(monthOf("2026-12-12"), "2026-12");
  assert.strictEqual(monthOf("2026-01-01"), "2026-01");
  // A backdated order belongs to the month it was booked in, so its event names that month.
  assert.strictEqual(monthOf("2025-05-31"), "2025-05");
  assert.throws(() => monthOf("2026-12"));
  assert.throws(() => monthOf("12/12/2026"));
});
