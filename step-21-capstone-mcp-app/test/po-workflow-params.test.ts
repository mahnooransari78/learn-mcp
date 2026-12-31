import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { tenantEnvelope } from "../src/tenant.js";
import {
  PO_APPROVAL_EVENT,
  PO_DELIVERY_EVENT,
  REMINDER_CYCLES,
  REMINDER_INTERVAL_DAYS,
  DELIVERY_WINDOW_DAYS,
  approvalEventSchema,
  deliveryEventSchema,
  purchaseOrderWorkflowId,
  purchaseOrderWorkflowParamsSchema,
} from "../src/workflows/params.js";

// The contract between the purchase-order tools and the approval Workflow instance they
// start. The tool builds the deterministic instance id and the tenant envelope; the
// Workflow validates both again because an instance can also be started from the CLI.

const tenant = tenantEnvelope(
  { orgId: "org_brightline_supply", userId: "user_bob" },
  randomUUID(),
);

test("a tool-built payload and deterministic instance id are valid Workflow inputs", async () => {
  const poId = "po_wf_01";
  const parsed = purchaseOrderWorkflowParamsSchema.parse({ tenant, poId });
  assert.deepEqual(parsed.tenant, tenant);
  assert.equal(parsed.poId, poId);

  const first = await purchaseOrderWorkflowId(tenant.orgId, poId);
  const second = await purchaseOrderWorkflowId(tenant.orgId, poId);
  assert.equal(first, second, "the same order must always address the same run");
  assert.match(first, /^[A-Za-z0-9_-]{1,100}$/, "Workflows instance ids allow only safe characters");
  assert.ok(first.length <= 100);

  // A different company or order gets its own run.
  const otherOrg = await purchaseOrderWorkflowId("org_cedar_ridge", poId);
  const otherPo = await purchaseOrderWorkflowId(tenant.orgId, "po_wf_02");
  assert.notEqual(first, otherOrg);
  assert.notEqual(first, otherPo);
});

test("unsafe ids and malformed payloads are rejected before they reach a log or database", () => {
  const base = { tenant, poId: "po_wf_01" };
  assert.equal(
    purchaseOrderWorkflowParamsSchema.safeParse({
      ...base,
      tenant: { ...tenant, orgId: "org:other" },
    }).success,
    false,
  );
  assert.equal(
    purchaseOrderWorkflowParamsSchema.safeParse({
      ...base,
      tenant: { ...tenant, userId: "u".repeat(65) },
    }).success,
    false,
  );
  assert.equal(
    purchaseOrderWorkflowParamsSchema.safeParse({
      ...base,
      tenant: { ...tenant, requestId: "short" },
    }).success,
    false,
  );
  assert.equal(
    purchaseOrderWorkflowParamsSchema.safeParse({ ...base, poId: "po/../../other" }).success,
    false,
  );
  assert.equal(purchaseOrderWorkflowParamsSchema.safeParse({ tenant }).success, false);
});

test("approval and delivery events carry one safe user id and nothing else", () => {
  assert.deepEqual(approvalEventSchema.parse({ approverId: "user_alice" }), {
    approverId: "user_alice",
  });
  assert.deepEqual(deliveryEventSchema.parse({ receivedBy: "user_bob" }), {
    receivedBy: "user_bob",
  });

  for (const schema of [approvalEventSchema, deliveryEventSchema]) {
    assert.equal(schema.safeParse({}).success, false);
    assert.equal(schema.safeParse({ approverId: "a:b" }).success, false);
    assert.equal(schema.safeParse({ receivedBy: "u".repeat(65) }).success, false);
  }
});

test("the reminder schedule covers exactly 14 days in two-day cycles", () => {
  assert.equal(REMINDER_INTERVAL_DAYS, 2);
  assert.equal(DELIVERY_WINDOW_DAYS, 14);
  assert.equal(REMINDER_CYCLES, 7);
  assert.notEqual(PO_APPROVAL_EVENT, PO_DELIVERY_EVENT);
  assert.match(PO_APPROVAL_EVENT, /^[A-Za-z0-9_-]+$/);
  assert.match(PO_DELIVERY_EVENT, /^[A-Za-z0-9_-]+$/);
});
