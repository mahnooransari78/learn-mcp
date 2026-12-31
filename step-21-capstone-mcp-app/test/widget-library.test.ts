import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatAmount,
  formatMetricValue,
  formatShortDate,
} from "../widgets/src/lib/format.js";

// KPI card values arrive as strings or numbers with an explicit format. The
// formatter must not lose money precision or let stored text become markup.
test("KPI formatting respects currency, number and text formats", () => {
  assert.equal(formatMetricValue("1234.5", "currency", "en-US"), "1,234.50");
  assert.equal(formatMetricValue("1234.5", "number", "en-US"), "1,234.5");
  assert.equal(formatMetricValue(42, "number", "en-US"), "42");
  assert.equal(formatMetricValue("<b>Acme</b>", "text", "en-US"), "<b>Acme</b>");
});

test("KPI text values strip control and bidi characters", () => {
  assert.equal(formatMetricValue("Acme\u202E\nCorp", "text", "en-US"), "Acme\nCorp");
});

test("inventory money and week labels format for the host locale", () => {
  assert.equal(formatAmount("1234.5", "en-US"), "1,234.50");
  assert.equal(formatAmount("0", "en-US"), "0.00");
  assert.equal(formatShortDate("2026-03-02", "en-US"), "Mar 2");
});
