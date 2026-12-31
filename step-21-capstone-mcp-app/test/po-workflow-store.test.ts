import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approvePurchaseOrder,
  cancelPurchaseOrder,
  getPurchaseOrder,
  receivePurchaseOrder,
  submitPurchaseOrder,
} from "../src/inventory/purchase-orders.js";
import {
  getPurchaseOrderStatus,
  markPurchaseOrderSent,
  recordDeliveryReminder,
} from "../src/workflows/po-store.js";
import { ctxFor, freshOrg, seedDraftPurchaseOrder } from "./po-workflow-fixture.js";

// The Neon writes behind the purchase-order approval Workflow, run against the step-21
// branch through the connector role. The Workflow steps can retry, so every transition is
// checked for idempotency, and every query is checked against another company.

test("submitting records the deterministic run id and marks an approved order sent once", async () => {
  const { ctx, po, orgId } = await seedDraftPurchaseOrder("sent");
  assert.equal(po.status, "draft");
  assert.equal(po.workflow_instance_id, null);

  const submitted = await submitPurchaseOrder(ctx, po.id, {
    workflowInstanceId: "po-approval-run-1",
  });
  assert.equal(submitted.status, "pending_approval");
  assert.equal(submitted.workflow_instance_id, "po-approval-run-1");

  // A retry of submit is idempotent and never changes a run id that was already recorded.
  const again = await submitPurchaseOrder(ctx, po.id, {
    workflowInstanceId: "po-approval-run-2",
  });
  assert.equal(again.status, "pending_approval");
  assert.equal(again.workflow_instance_id, "po-approval-run-1");

  // The Workflow step never approves an order on its own: an order still pending approval
  // must go through the confirmed manager approve tool first.
  assert.deepEqual(
    await markPurchaseOrderSent(ctx, { poId: po.id, approverId: "user_wf_manager" }),
    { outcome: "invalid_state", status: "pending_approval" },
  );
  const stillPending = await getPurchaseOrder(ctx, po.id);
  assert.equal(stillPending?.status, "pending_approval");
  assert.equal(stillPending?.approved_by, null);
  assert.equal(stillPending?.sent_at, null);

  const approved = await approvePurchaseOrder(ctx, po.id, "user_wf_manager");
  assert.equal(approved.status, "approved");
  const sent = await markPurchaseOrderSent(ctx, { poId: po.id, approverId: "user_wf_manager" });
  assert.deepEqual(sent, { outcome: "sent" });

  const afterSend = await getPurchaseOrder(ctx, po.id);
  assert.ok(afterSend);
  assert.equal(afterSend.status, "sent");
  assert.equal(afterSend.approved_by, "user_wf_manager");
  assert.ok(afterSend.approved_at, "approved_at is recorded");
  assert.ok(afterSend.sent_at, "sent_at is recorded");
  assert.equal(afterSend.workflow_instance_id, "po-approval-run-1");
  assert.deepEqual(
    afterSend.events.map((event) => event.type),
    ["submitted", "approved", "sent"],
  );

  // Replaying the step finds the order already sent and adds no duplicate timeline entry.
  const replay = await markPurchaseOrderSent(ctx, { poId: po.id, approverId: "user_wf_manager" });
  assert.deepEqual(replay, { outcome: "already_sent" });
  const replayed = await getPurchaseOrder(ctx, po.id);
  assert.equal(replayed?.events.length, 3);
  assert.equal(await getPurchaseOrderStatus(ctx, po.id), "sent");
});

test("an order approved by the tool is marked sent without duplicating its approval event", async () => {
  const { ctx, po } = await seedDraftPurchaseOrder("approved");
  await submitPurchaseOrder(ctx, po.id, { workflowInstanceId: "po-approval-run-1" });
  const approved = await approvePurchaseOrder(ctx, po.id, "user_wf_manager");
  assert.equal(approved.status, "approved");
  assert.equal(approved.approved_by, "user_wf_manager");
  assert.ok(approved.approved_at);

  const sent = await markPurchaseOrderSent(ctx, { poId: po.id, approverId: "user_wf_manager" });
  assert.deepEqual(sent, { outcome: "sent" });

  const detail = await getPurchaseOrder(ctx, po.id);
  assert.equal(detail?.status, "sent");
  assert.ok(detail?.sent_at);
  // Exactly the events the store already wrote: one approved, one sent.
  assert.deepEqual(
    detail?.events.map((event) => event.type),
    ["submitted", "approved", "sent"],
  );
});

test("a submit retry fills in a missing run id but never overwrites one", async () => {
  const first = await seedDraftPurchaseOrder("run_id_null");
  // A submission that happened without a Workflow (before the extra was added) has no id yet.
  const submitted = await submitPurchaseOrder(first.ctx, first.po.id);
  assert.equal(submitted.status, "pending_approval");
  assert.equal(submitted.workflow_instance_id, null);

  const repaired = await submitPurchaseOrder(first.ctx, first.po.id, {
    workflowInstanceId: "po-approval-repaired",
  });
  assert.equal(repaired.status, "pending_approval");
  assert.equal(repaired.workflow_instance_id, "po-approval-repaired");
});

test("sending refuses a cancelled order and never touches another company's order", async () => {
  const { ctx, po } = await seedDraftPurchaseOrder("cancel");
  await submitPurchaseOrder(ctx, po.id, { workflowInstanceId: "po-approval-run-1" });
  const cancelled = await cancelPurchaseOrder(ctx, po.id);
  assert.equal(cancelled.status, "cancelled");

  const result = await markPurchaseOrderSent(ctx, { poId: po.id, approverId: "user_wf_manager" });
  assert.deepEqual(result, { outcome: "cancelled" });
  const stillCancelled = await getPurchaseOrder(ctx, po.id);
  assert.equal(stillCancelled?.status, "cancelled");
  assert.equal(stillCancelled?.sent_at, null);

  const otherCtx = ctxFor(freshOrg("foreign"));
  assert.deepEqual(
    await markPurchaseOrderSent(otherCtx, { poId: po.id, approverId: "user_wf_manager" }),
    { outcome: "not_found" },
  );
  assert.equal(await getPurchaseOrderStatus(otherCtx, po.id), null);
  assert.equal(
    (await getPurchaseOrder(ctx, po.id))?.status,
    "cancelled",
    "the foreign attempt changed nothing",
  );
});

test("delivery reminders are idempotent, stop on full receipt, and end overdue after 14 days", async () => {
  const { ctx, po, starterId } = await seedDraftPurchaseOrder("reminders");
  await submitPurchaseOrder(ctx, po.id, { workflowInstanceId: "po-approval-run-1" });
  await approvePurchaseOrder(ctx, po.id, "user_wf_manager");
  await markPurchaseOrderSent(ctx, { poId: po.id, approverId: "user_wf_manager" });

  // Cycle 1 is recorded once even if the step replays.
  assert.deepEqual(await recordDeliveryReminder(ctx, { poId: po.id, cycle: 1 }), {
    outcome: "recorded",
  });
  assert.deepEqual(await recordDeliveryReminder(ctx, { poId: po.id, cycle: 1 }), {
    outcome: "recorded",
  });

  // A partial delivery does not end the reminders: the order is still waiting for the rest.
  const partial = await receivePurchaseOrder(ctx, po.id, [{ lineNo: 1, quantity: 2 }], starterId);
  assert.equal(partial.status, "partially_received");
  assert.deepEqual(await recordDeliveryReminder(ctx, { poId: po.id, cycle: 2 }), {
    outcome: "recorded",
  });

  // The final cycle is marked overdue in the timeline.
  assert.deepEqual(await recordDeliveryReminder(ctx, { poId: po.id, cycle: 7 }), {
    outcome: "recorded",
  });
  const beforeReceipt = await getPurchaseOrder(ctx, po.id);
  const reminders = beforeReceipt?.events.filter((event) => event.type === "reminder") ?? [];
  assert.equal(reminders.length, 3);
  assert.match(reminders[0]?.detail ?? "", /day 2 of 14/);
  assert.match(reminders[1]?.detail ?? "", /day 4 of 14/);
  assert.match(reminders[2]?.detail ?? "", /overdue/i);

  // A full receipt ends the reminder cycle: the next attempt reports delivered, not recorded.
  const full = await receivePurchaseOrder(ctx, po.id, [{ lineNo: 1, quantity: 3 }], starterId);
  assert.equal(full.status, "received");
  assert.deepEqual(await recordDeliveryReminder(ctx, { poId: po.id, cycle: 3 }), {
    outcome: "delivered",
  });
  const afterReceipt = await getPurchaseOrder(ctx, po.id);
  const reminderCount = afterReceipt?.events.filter((event) => event.type === "reminder").length;
  assert.equal(reminderCount, 3, "no new reminder is added after the order is received");
});

test("reminders stop when a sent order is cancelled or fully received mid-run", async () => {
  const cancelledFixture = await seedDraftPurchaseOrder("reminder_cancel_mid");
  await submitPurchaseOrder(cancelledFixture.ctx, cancelledFixture.po.id, {
    workflowInstanceId: "po-approval-run-1",
  });
  await approvePurchaseOrder(cancelledFixture.ctx, cancelledFixture.po.id, "user_wf_manager");
  await markPurchaseOrderSent(cancelledFixture.ctx, {
    poId: cancelledFixture.po.id,
    approverId: "user_wf_manager",
  });
  assert.deepEqual(
    await recordDeliveryReminder(cancelledFixture.ctx, { poId: cancelledFixture.po.id, cycle: 1 }),
    { outcome: "recorded" },
  );
  await cancelPurchaseOrder(cancelledFixture.ctx, cancelledFixture.po.id);
  assert.deepEqual(
    await recordDeliveryReminder(cancelledFixture.ctx, { poId: cancelledFixture.po.id, cycle: 2 }),
    { outcome: "cancelled" },
  );
  const cancelled = await getPurchaseOrder(cancelledFixture.ctx, cancelledFixture.po.id);
  assert.equal(
    cancelled?.events.filter((event) => event.type === "reminder").length,
    1,
    "no reminder is added after the order is cancelled",
  );

  const receivedFixture = await seedDraftPurchaseOrder("reminder_received_mid", { quantity: 5 });
  await submitPurchaseOrder(receivedFixture.ctx, receivedFixture.po.id, {
    workflowInstanceId: "po-approval-run-1",
  });
  await approvePurchaseOrder(receivedFixture.ctx, receivedFixture.po.id, "user_wf_manager");
  await markPurchaseOrderSent(receivedFixture.ctx, {
    poId: receivedFixture.po.id,
    approverId: "user_wf_manager",
  });
  assert.deepEqual(
    await recordDeliveryReminder(receivedFixture.ctx, { poId: receivedFixture.po.id, cycle: 1 }),
    { outcome: "recorded" },
  );
  const full = await receivePurchaseOrder(
    receivedFixture.ctx,
    receivedFixture.po.id,
    [{ lineNo: 1, quantity: 5 }],
    receivedFixture.starterId,
  );
  assert.equal(full.status, "received");
  assert.deepEqual(
    await recordDeliveryReminder(receivedFixture.ctx, { poId: receivedFixture.po.id, cycle: 2 }),
    { outcome: "delivered" },
  );
  const received = await getPurchaseOrder(receivedFixture.ctx, receivedFixture.po.id);
  assert.equal(
    received?.events.filter((event) => event.type === "reminder").length,
    1,
    "no reminder is added after the order is fully received",
  );
});

test("a reminder on a cancelled or foreign order changes nothing", async () => {
  const { ctx, po } = await seedDraftPurchaseOrder("reminder_cancel");
  await cancelPurchaseOrder(ctx, po.id);
  assert.deepEqual(await recordDeliveryReminder(ctx, { poId: po.id, cycle: 1 }), {
    outcome: "cancelled",
  });

  const otherCtx = ctxFor(freshOrg("reminder_foreign"));
  assert.deepEqual(await recordDeliveryReminder(otherCtx, { poId: po.id, cycle: 1 }), {
    outcome: "not_found",
  });
  const detail = await getPurchaseOrder(ctx, po.id);
  assert.ok(detail);
  assert.equal(
    detail.events.filter((event) => event.type === "reminder").length,
    0,
    "a cancelled order gets no reminder",
  );
});
