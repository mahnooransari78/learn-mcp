import assert from "node:assert";
import { test } from "node:test";
import {
  addItemsToDraft,
  DRAFT_MAX_LINES,
  DRAFT_MAX_QUANTITY,
  DRAFT_TTL_MS,
  draftExpiryDecision,
  draftView,
  missingDraftFields,
  type Draft,
  type NewDraftLine,
} from "../src/user-state/draft.js";

function line(product_id: string, quantity: number, unit_price = "10.00"): NewDraftLine {
  return {
    product_id,
    product_name: `Product ${product_id}`,
    unit_price,
    quantity,
  };
}

test("a draft combines repeated products and keeps the header fields", () => {
  const first = addItemsToDraft(
    null,
    [line("p1", 2), line("p2", 1)],
    { customer_id: "c1", customer_name: "Acme", order_date: "2026-12-08", source_ref: "PO-1" },
    1_000,
  );
  assert.strictEqual(first.ok, true);
  if (!first.ok) return;

  const second = addItemsToDraft(first.draft, [line("p1", 3, "12.50")], {}, 2_000);
  assert.strictEqual(second.ok, true);
  if (!second.ok) return;

  assert.strictEqual(second.draft.items.length, 2);
  const p1 = second.draft.items.find((item) => item.product_id === "p1");
  assert.strictEqual(p1?.quantity, 5);
  assert.strictEqual(p1?.unit_price, "12.50");
  assert.strictEqual(second.draft.customer_id, "c1");
  assert.strictEqual(second.draft.customer_name, "Acme");
  assert.strictEqual(second.draft.updatedAt, 2_000);
});

test("a header-only update leaves the items alone", () => {
  const first = addItemsToDraft(null, [line("p1", 2)], {}, 1_000);
  assert.strictEqual(first.ok, true);
  if (!first.ok) return;

  const updated = addItemsToDraft(first.draft, [], { source_ref: "PO-9" }, 3_000);
  assert.strictEqual(updated.ok, true);
  if (!updated.ok) return;

  assert.deepStrictEqual(updated.draft.items, first.draft.items);
  assert.strictEqual(updated.draft.source_ref, "PO-9");
  assert.strictEqual(updated.draft.updatedAt, 3_000);
});

test("a draft refuses a quantity above the line limit without changing the draft", () => {
  const first = addItemsToDraft(null, [line("p1", DRAFT_MAX_QUANTITY)], {}, 1);
  assert.strictEqual(first.ok, true);
  if (!first.ok) return;

  const second = addItemsToDraft(first.draft, [line("p1", 1)], {}, 2);
  assert.strictEqual(second.ok, false);
  if (second.ok) return;

  assert.match(second.message, /cannot exceed/i);
});

test("a draft refuses more than the maximum number of products", () => {
  const full = Array.from({ length: DRAFT_MAX_LINES }, (_, index) => line(`p${index}`, 1));
  const first = addItemsToDraft(null, full, {}, 1);
  assert.strictEqual(first.ok, true);
  if (!first.ok) return;

  const second = addItemsToDraft(first.draft, [line("one-too-many", 1)], {}, 2);
  assert.strictEqual(second.ok, false);
  if (second.ok) return;

  assert.match(second.message, /at most/i);
});

test("a draft only accepts whole positive quantities", () => {
  const result = addItemsToDraft(null, [line("p1", 0)], {}, 1);
  assert.strictEqual(result.ok, false);
});

test("missing header fields are reported in a stable order", () => {
  const result = addItemsToDraft(null, [line("p1", 1)], { customer_id: "c1" }, 1);
  assert.strictEqual(result.ok, true);
  if (!result.ok) return;

  assert.deepStrictEqual(missingDraftFields(result.draft), ["order_date", "source_ref"]);

  const complete: Draft = {
    ...result.draft,
    order_date: "2026-12-08",
    source_ref: "PO-2",
  };
  assert.deepStrictEqual(missingDraftFields(complete), []);
});

test("the view estimates line and order totals in cents", () => {
  const result = addItemsToDraft(
    null,
    [line("p1", 3, "19.99"), line("p2", 2, "5.50")],
    { customer_id: "c1", order_date: "2026-12-08", source_ref: "PO-3" },
    1_000,
  );
  assert.strictEqual(result.ok, true);
  if (!result.ok) return;

  const view = draftView(result.draft);
  assert.strictEqual(view.items[0]?.line_total, "59.97");
  assert.strictEqual(view.items[1]?.line_total, "11.00");
  assert.strictEqual(view.estimated_total, "70.97");
  assert.deepStrictEqual(view.missing, []);
  assert.strictEqual(view.updated_at, new Date(1_000).toISOString());
});

test("a draft expires 24 hours after its last change", () => {
  const result = addItemsToDraft(null, [line("p1", 1)], {}, 1_000);
  assert.strictEqual(result.ok, true);
  if (!result.ok) return;

  const deadline = 1_000 + DRAFT_TTL_MS;
  // One millisecond before the deadline the alarm has work left to do.
  assert.deepStrictEqual(draftExpiryDecision(result.draft, deadline - 1), {
    action: "reschedule",
    at: deadline,
  });
  // At the deadline the draft is removed.
  assert.deepStrictEqual(draftExpiryDecision(result.draft, deadline), { action: "delete" });
});

test("an alarm with no draft does nothing, and an early alarm waits for the new deadline", () => {
  assert.deepStrictEqual(draftExpiryDecision(null, 5_000), { action: "none" });

  const result = addItemsToDraft(null, [line("p1", 1)], {}, 10_000);
  assert.strictEqual(result.ok, true);
  if (!result.ok) return;

  // This alarm came from an older schedule (say, before the user added another product),
  // so it must not delete a draft that was just touched.
  assert.deepStrictEqual(draftExpiryDecision(result.draft, 20_000), {
    action: "reschedule",
    at: 10_000 + DRAFT_TTL_MS,
  });
});
