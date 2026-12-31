import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { McpServer } from "@modelcontextprotocol/server";
import type { AuthLike } from "../src/auth/types.js";
import {
  createConfirmationService,
  type ConfirmationService,
} from "../src/confirmation.js";
import { runWithRequestContext } from "../src/context.js";
import type { TenantContext } from "../src/db/tenant.js";
import {
  approvePurchaseOrder,
  getPurchaseOrder,
} from "../src/inventory/purchase-orders.js";
import type { Identity } from "../src/tenant.js";
import {
  registerApprovePurchaseOrder,
  registerCancelPurchaseOrder,
  registerReceivePurchaseOrder,
  registerSubmitPurchaseOrder,
} from "../src/tools/purchase-orders.js";
import {
  PO_APPROVAL_EVENT,
  PO_DELIVERY_EVENT,
  purchaseOrderWorkflowId,
  purchaseOrderWorkflowParamsSchema,
  type PurchaseOrderWorkflowParams,
} from "../src/workflows/params.js";
import { markPurchaseOrderSent } from "../src/workflows/po-store.js";
import { FakeDirectory, allowLimits } from "./fakes.js";
import { onHand, seedDraftPurchaseOrder, TEST_PRODUCT_ID } from "./po-workflow-fixture.js";

// The purchase-order tools called the way the MCP runtime calls them: the registered handler,
// inside a request context, with a fake Workflow binding and the real connector database.
// This proves the wiring the store tests cannot: submit starts the deterministic run with
// the verified envelope, approve sends the approval event (and staff cannot), receive wakes
// the delivery wait only on a full receipt, and cancel terminates the run.

type ToolResult = {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
  structuredContent?: unknown;
};

type Handler = (input: unknown, toolCtx?: unknown) => Promise<ToolResult>;

const alwaysConfirm: ConfirmationService = {
  async check() {
    return { confirmed: true };
  },
  async verify() {
    return undefined;
  },
};

type FakeInstanceStatus = "queued" | "waiting" | "complete" | "errored" | "terminated";

interface FakeInstance {
  id: string;
  params: PurchaseOrderWorkflowParams | undefined;
  status: FakeInstanceStatus;
  restarted: number;
  terminated: number;
}

function fakeWorkflow(options: { failCreate?: boolean; failSendEvent?: boolean; failTerminate?: boolean } = {}) {
  const settings = { ...options };
  const instances = new Map<string, FakeInstance>();
  const created: Array<{ id?: string; params?: PurchaseOrderWorkflowParams }> = [];
  const events: Array<{ id: string; type: string; payload: unknown }> = [];
  let getCalls = 0;

  const instanceHandle = (record: FakeInstance) => ({
    id: record.id,
    async status() {
      return { status: record.status };
    },
    async sendEvent(event: { type: string; payload: unknown }) {
      if (settings.failSendEvent) throw new Error("event delivery failed");
      events.push({ id: record.id, type: event.type, payload: event.payload });
    },
    async terminate() {
      if (settings.failTerminate) throw new Error("instance already ended");
      record.terminated += 1;
      record.status = "terminated";
    },
    async restart() {
      record.restarted += 1;
      record.status = "queued";
    },
  });

  const workflow = {
    async create(request: { id?: string; params?: PurchaseOrderWorkflowParams }) {
      if (settings.failCreate) throw new Error("workflow service unavailable");
      if (request.id && instances.has(request.id)) {
        throw new Error("instance with this id already exists");
      }
      const id = request.id ?? randomUUID();
      if (!request.id) throw new Error("test expects a deterministic instance id");
      const record: FakeInstance = {
        id,
        params: request.params,
        status: "queued",
        restarted: 0,
        terminated: 0,
      };
      instances.set(id, record);
      created.push(request);
      return instanceHandle(record);
    },
    async get(id: string) {
      getCalls += 1;
      const record = instances.get(id);
      if (!record) throw new Error("instance not found");
      return instanceHandle(record);
    },
  };

  return {
    workflow: workflow as unknown as Workflow<PurchaseOrderWorkflowParams>,
    instances,
    created,
    events,
    settings,
    getCalls: () => getCalls,
  };
}

function handlersFor(
  identity: Identity,
  tenantCtx: TenantContext,
  workflow: Workflow<PurchaseOrderWorkflowParams>,
  confirmation: ConfirmationService = alwaysConfirm,
) {
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool(name: string, _config: unknown, handler: Handler) {
      handlers.set(name, handler);
    },
  } as unknown as McpServer;

  registerSubmitPurchaseOrder(server, identity, tenantCtx, workflow);
  registerApprovePurchaseOrder(server, confirmation, identity, tenantCtx, workflow);
  registerReceivePurchaseOrder(server, confirmation, identity, tenantCtx, workflow);
  registerCancelPurchaseOrder(server, confirmation, identity, tenantCtx, workflow);
  return handlers;
}

async function call(
  identity: Identity,
  tenantCtx: TenantContext,
  workflow: Workflow<PurchaseOrderWorkflowParams>,
  name: string,
  input: unknown,
  confirmation: ConfirmationService = alwaysConfirm,
): Promise<ToolResult> {
  const handler = handlersFor(identity, tenantCtx, workflow, confirmation).get(name);
  assert.ok(handler, `${name} must be registered`);
  return runWithRequestContext(
    {
      identity,
      directory: new FakeDirectory(),
      requestId: randomUUID(),
      auth: {} as AuthLike,
      rateLimit: allowLimits,
    },
    () => handler(input),
  );
}

function identitiesFor(orgId: string) {
  return {
    manager: { userId: "user_wf_manager", orgId, role: "manager" } as const,
    staff: { userId: "user_wf_starter", orgId, role: "staff" } as const,
  };
}

test("submit_purchase_order starts one deterministic run with the verified tenant envelope", async () => {
  const fixture = await seedDraftPurchaseOrder("tool_submit");
  const { staff } = identitiesFor(fixture.orgId);
  const fake = fakeWorkflow();

  const result = await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(result.isError, undefined, result.content[0]?.text);
  const returned = result.structuredContent as {
    purchase_order: { status: string; workflow_instance_id: string | null };
  };
  assert.equal(returned.purchase_order.status, "pending_approval");

  const expectedId = await purchaseOrderWorkflowId(fixture.orgId, fixture.po.id);
  assert.equal(returned.purchase_order.workflow_instance_id, expectedId);
  assert.match(expectedId, /^po-approval-[0-9a-f]{40}$/);

  assert.equal(fake.created.length, 1);
  assert.equal(fake.created[0]?.id, expectedId);
  const params = purchaseOrderWorkflowParamsSchema.parse(fake.created[0]?.params);
  assert.equal(params.poId, fixture.po.id);
  assert.equal(params.tenant.orgId, fixture.orgId);
  assert.equal(params.tenant.userId, staff.userId, "the run belongs to the person who submitted");
  assert.match(params.tenant.requestId, /^[A-Za-z0-9_-]{8,128}$/);

  const stored = await getPurchaseOrder(fixture.ctx, fixture.po.id);
  assert.equal(stored?.workflow_instance_id, expectedId);
});

test("submitting an already pending order reuses its run instead of creating another", async () => {
  const fixture = await seedDraftPurchaseOrder("tool_submit_retry");
  const { staff } = identitiesFor(fixture.orgId);
  const fake = fakeWorkflow();

  const first = await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(first.isError, undefined);
  assert.equal(fake.instances.size, 1);

  const second = await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(second.isError, undefined, second.content[0]?.text);
  assert.equal(fake.instances.size, 1, "the idempotent retry must not create a second run");

  const instance = fake.instances.values().next().value;
  assert.ok(instance);
  assert.equal(instance.restarted, 0, "a queued run is still waiting for approval, not restarted");
});

test("a failed workflow start returns a retryable error and the next submit starts the run", async () => {
  const fixture = await seedDraftPurchaseOrder("tool_submit_fail");
  const { staff } = identitiesFor(fixture.orgId);
  const fake = fakeWorkflow({ failCreate: true });

  const failed = await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(failed.isError, true);
  assert.match(failed.content[0]?.text ?? "", /pending approval/i);
  assert.match(failed.content[0]?.text ?? "", /submit_purchase_order again|retry/i);
  assert.equal(fake.instances.size, 0);

  // The order is safely pending with its deterministic run id recorded, so the retry can
  // start the instance without submitting anything twice.
  const afterFailure = await getPurchaseOrder(fixture.ctx, fixture.po.id);
  assert.equal(afterFailure?.status, "pending_approval");
  assert.equal(
    afterFailure?.workflow_instance_id,
    await purchaseOrderWorkflowId(fixture.orgId, fixture.po.id),
  );

  fake.settings.failCreate = false;
  const retried = await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(retried.isError, undefined, retried.content[0]?.text);
  assert.equal(fake.instances.size, 1);
  const params = purchaseOrderWorkflowParamsSchema.parse(
    fake.instances.values().next().value?.params,
  );
  assert.equal(params.tenant.userId, staff.userId);
});

test("approve_purchase_order refuses staff, then sends the manager approval event", async () => {
  const fixture = await seedDraftPurchaseOrder("tool_approve");
  const { manager, staff } = identitiesFor(fixture.orgId);
  const fake = fakeWorkflow();

  const submitted = await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(submitted.isError, undefined);
  const instanceId = await purchaseOrderWorkflowId(fixture.orgId, fixture.po.id);

  // Staff are refused before confirmation, database work or any Workflow call.
  const denied = await call(staff, fixture.ctx, fake.workflow, "approve_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0]?.text ?? "", /403/);
  assert.equal(fake.events.length, 0);
  assert.equal((await getPurchaseOrder(fixture.ctx, fixture.po.id))?.status, "pending_approval");

  const approved = await call(manager, fixture.ctx, fake.workflow, "approve_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(approved.isError, undefined, approved.content[0]?.text);
  const detail = approved.structuredContent as { purchase_order: { status: string } };
  assert.equal(detail.purchase_order.status, "approved");
  assert.deepEqual(fake.events, [
    { id: instanceId, type: PO_APPROVAL_EVENT, payload: { approverId: manager.userId } },
  ]);

  // Repeating the call is idempotent for the order and resends the event so a retry after a
  // delivery failure can recover.
  const repeated = await call(manager, fixture.ctx, fake.workflow, "approve_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(repeated.isError, undefined, repeated.content[0]?.text);
  assert.equal(fake.events.length, 2);
});

test("an approval event that cannot be sent leaves the order approved and reports a retryable error", async () => {
  const fixture = await seedDraftPurchaseOrder("tool_approve_fail");
  const { manager, staff } = identitiesFor(fixture.orgId);
  const fake = fakeWorkflow();

  await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });
  fake.settings.failSendEvent = true;

  const failed = await call(manager, fixture.ctx, fake.workflow, "approve_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(failed.isError, true);
  assert.match(failed.content[0]?.text ?? "", /approved/i);
  assert.match(failed.content[0]?.text ?? "", /retry/i);
  // The approval itself is durable; only the event has to be resent.
  assert.equal((await getPurchaseOrder(fixture.ctx, fixture.po.id))?.status, "approved");

  fake.settings.failSendEvent = false;
  const retried = await call(manager, fixture.ctx, fake.workflow, "approve_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(retried.isError, undefined, retried.content[0]?.text);
  assert.equal(
    fake.events.at(-1)?.type,
    PO_APPROVAL_EVENT,
    "the retry on an already approved order sends the pending event",
  );
});

test("resending approval for an already approved order requires a fresh confirmation", async () => {
  const fixture = await seedDraftPurchaseOrder("tool_approve_retry_confirm");
  const { manager, staff } = identitiesFor(fixture.orgId);
  const fake = fakeWorkflow();

  let checks = 0;
  const summaries: string[] = [];
  const confirmOnce: ConfirmationService = {
    async check(input) {
      checks += 1;
      summaries.push(input.action.summary);
      if (checks === 1) return { confirmed: true };
      return {
        confirmed: false,
        result: {
          isError: true,
          content: [{ type: "text", text: "Fresh confirmation is required to resend." }],
        },
      };
    },
    async verify() {
      return undefined;
    },
  };

  await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });
  const first = await call(
    manager,
    fixture.ctx,
    fake.workflow,
    "approve_purchase_order",
    { po_id: fixture.po.id },
    confirmOnce,
  );
  assert.equal(first.isError, undefined, first.content[0]?.text);
  assert.equal(fake.events.length, 1);
  assert.equal(checks, 1);

  // The retry on the already approved order must ask for confirmation again; without it no
  // second event is sent.
  const retry = await call(
    manager,
    fixture.ctx,
    fake.workflow,
    "approve_purchase_order",
    { po_id: fixture.po.id },
    confirmOnce,
  );
  assert.equal(retry.isError, true);
  assert.match(retry.content[0]?.text ?? "", /Fresh confirmation/);
  assert.equal(checks, 2);
  assert.equal(fake.events.length, 1, "no event is resent without the fresh confirmation");
  assert.match(summaries[1] ?? "", /already approved/i);
  assert.match(summaries[1] ?? "", /resend/i);
});

test("an approval token cannot be replayed to resend the approval event", async () => {
  const fixture = await seedDraftPurchaseOrder("tool_approve_resend_token");
  const { manager, staff } = identitiesFor(fixture.orgId);
  const fake = fakeWorkflow();
  const secret = "confirmation-test-secret-0123456789abcdefghij";
  const confirmation = createConfirmationService(secret, manager);

  await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });

  const approvalAsk = await call(
    manager,
    fixture.ctx,
    fake.workflow,
    "approve_purchase_order",
    { po_id: fixture.po.id },
    confirmation,
  );
  assert.equal(approvalAsk.isError, undefined, approvalAsk.content[0]?.text);
  const approvalToken = (
    approvalAsk.structuredContent as { confirmation_token: string }
  ).confirmation_token;

  const approved = await call(
    manager,
    fixture.ctx,
    fake.workflow,
    "approve_purchase_order",
    { po_id: fixture.po.id, confirmation_token: approvalToken, confirmation_word: "APPROVE" },
    confirmation,
  );
  assert.equal(approved.isError, undefined, approved.content[0]?.text);
  assert.equal(fake.events.length, 1);

  // Replaying the token minted for the original approval is refused for a resend.
  const replayed = await call(
    manager,
    fixture.ctx,
    fake.workflow,
    "approve_purchase_order",
    { po_id: fixture.po.id, confirmation_token: approvalToken, confirmation_word: "APPROVE" },
    confirmation,
  );
  assert.equal(replayed.isError, true);
  assert.match(replayed.content[0]?.text ?? "", /arguments are not the ones that were confirmed/);
  assert.equal(fake.events.length, 1);

  // A resend asks for a new confirmation and only sends the event after its token returns.
  const resendAsk = await call(
    manager,
    fixture.ctx,
    fake.workflow,
    "approve_purchase_order",
    { po_id: fixture.po.id },
    confirmation,
  );
  assert.equal(resendAsk.isError, undefined, resendAsk.content[0]?.text);
  const pending = resendAsk.structuredContent as {
    confirmation_required: boolean;
    confirmation_token: string;
    summary: string;
  };
  assert.equal(pending.confirmation_required, true);
  assert.match(pending.summary, /already approved/i);
  assert.notEqual(pending.confirmation_token, approvalToken);
  assert.equal(fake.events.length, 1);

  const resent = await call(
    manager,
    fixture.ctx,
    fake.workflow,
    "approve_purchase_order",
    { po_id: fixture.po.id, confirmation_token: pending.confirmation_token, confirmation_word: "APPROVE" },
    confirmation,
  );
  assert.equal(resent.isError, undefined, resent.content[0]?.text);
  assert.equal(fake.events.length, 2);
});

test("receive_purchase_order wakes the delivery wait only on a full receipt", async () => {
  const fixture = await seedDraftPurchaseOrder("tool_receive", { quantity: 5 });
  const { manager, staff } = identitiesFor(fixture.orgId);
  const fake = fakeWorkflow();

  await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });
  await approvePurchaseOrder(fixture.ctx, fixture.po.id, manager.userId);
  await markPurchaseOrderSent(fixture.ctx, {
    poId: fixture.po.id,
    approverId: manager.userId,
  });
  const instanceId = await purchaseOrderWorkflowId(fixture.orgId, fixture.po.id);

  const partial = await call(staff, fixture.ctx, fake.workflow, "receive_purchase_order", {
    po_id: fixture.po.id,
    receipts: [{ line_no: 1, quantity: 2 }],
  });
  assert.equal(partial.isError, undefined, partial.content[0]?.text);
  const partialDetail = partial.structuredContent as { purchase_order: { status: string } };
  assert.equal(partialDetail.purchase_order.status, "partially_received");
  assert.equal(fake.events.length, 0, "a partial receipt does not end the delivery wait");

  const full = await call(staff, fixture.ctx, fake.workflow, "receive_purchase_order", {
    po_id: fixture.po.id,
    receipts: [{ line_no: 1, quantity: 3 }],
  });
  assert.equal(full.isError, undefined, full.content[0]?.text);
  const fullDetail = full.structuredContent as { purchase_order: { status: string } };
  assert.equal(fullDetail.purchase_order.status, "received");
  assert.deepEqual(fake.events, [
    { id: instanceId, type: PO_DELIVERY_EVENT, payload: { receivedBy: staff.userId } },
  ]);
});

test("receive_purchase_order still records the delivery when the workflow run has ended", async () => {
  const fixture = await seedDraftPurchaseOrder("tool_receive_ended", { quantity: 5 });
  const { manager, staff } = identitiesFor(fixture.orgId);
  const fake = fakeWorkflow();

  await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });
  await approvePurchaseOrder(fixture.ctx, fixture.po.id, manager.userId);
  await markPurchaseOrderSent(fixture.ctx, {
    poId: fixture.po.id,
    approverId: manager.userId,
  });
  // Simulate a run whose instance has aged out: get throws, the send is only a warning.
  fake.instances.clear();

  const full = await call(staff, fixture.ctx, fake.workflow, "receive_purchase_order", {
    po_id: fixture.po.id,
    receipts: [{ line_no: 1, quantity: 5 }],
  });
  assert.equal(full.isError, undefined, full.content[0]?.text);
  const detail = full.structuredContent as { purchase_order: { status: string } };
  assert.equal(detail.purchase_order.status, "received");
  assert.equal(fake.events.length, 0);
});

test("cancel_purchase_order on a partially received order keeps received stock and cancels only the remainder", async () => {
  const fixture = await seedDraftPurchaseOrder("tool_cancel_partial", { quantity: 5 });
  const { manager, staff } = identitiesFor(fixture.orgId);
  const fake = fakeWorkflow();

  await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });
  await approvePurchaseOrder(fixture.ctx, fixture.po.id, manager.userId);
  await markPurchaseOrderSent(fixture.ctx, {
    poId: fixture.po.id,
    approverId: manager.userId,
  });
  const partial = await call(staff, fixture.ctx, fake.workflow, "receive_purchase_order", {
    po_id: fixture.po.id,
    receipts: [{ line_no: 1, quantity: 2 }],
  });
  assert.equal(partial.isError, undefined, partial.content[0]?.text);
  assert.equal(await onHand(fixture.ctx, TEST_PRODUCT_ID), 2);

  const configs = new Map<string, Record<string, unknown>>();
  const handlers = new Map<string, Handler>();
  const summaryRef: { summary?: string } = {};
  const capturingConfirm: ConfirmationService = {
    async check(input) {
      summaryRef.summary = input.action.summary;
      return { confirmed: true };
    },
    async verify() {
      return undefined;
    },
  };
  const server = {
    registerTool(name: string, config: Record<string, unknown>, handler: Handler) {
      configs.set(name, config);
      handlers.set(name, handler);
    },
  } as unknown as McpServer;
  registerCancelPurchaseOrder(server, capturingConfirm, manager, fixture.ctx, fake.workflow);

  const description = String(configs.get("cancel_purchase_order")?.description ?? "");
  assert.match(description, /partially received order can be cancelled/i);
  assert.match(description, /stock already received stays on hand/i);
  assert.match(description, /only the unreceived remainder is cancelled/i);

  const handler = handlers.get("cancel_purchase_order");
  assert.ok(handler);
  const cancelled = await runWithRequestContext(
    {
      identity: manager,
      directory: new FakeDirectory(),
      requestId: randomUUID(),
      auth: {} as AuthLike,
      rateLimit: allowLimits,
    },
    () => handler({ po_id: fixture.po.id }),
  );
  assert.equal(cancelled.isError, undefined, cancelled.content[0]?.text);
  assert.match(summaryRef.summary ?? "", /stock already received stays on hand/i);
  assert.match(summaryRef.summary ?? "", /only the unreceived remainder is cancelled/i);
  const detail = cancelled.structuredContent as {
    purchase_order: {
      status: string;
      items: Array<{ quantity: number; received_quantity: number }>;
    };
  };
  assert.equal(detail.purchase_order.status, "cancelled");
  assert.equal(detail.purchase_order.items[0]?.quantity, 5);
  assert.equal(detail.purchase_order.items[0]?.received_quantity, 2);
  assert.equal(await onHand(fixture.ctx, TEST_PRODUCT_ID), 2, "received stock stays on hand");
});

test("cancel_purchase_order stops the run and still cancels when the run already ended", async () => {
  const fixture = await seedDraftPurchaseOrder("tool_cancel");
  const { manager, staff } = identitiesFor(fixture.orgId);
  const fake = fakeWorkflow();

  await call(staff, fixture.ctx, fake.workflow, "submit_purchase_order", {
    po_id: fixture.po.id,
  });
  const instanceId = await purchaseOrderWorkflowId(fixture.orgId, fixture.po.id);
  assert.ok(fake.instances.has(instanceId));

  // Staff cannot cancel.
  const denied = await call(staff, fixture.ctx, fake.workflow, "cancel_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0]?.text ?? "", /403/);
  assert.equal(fake.instances.get(instanceId)?.terminated, 0);

  const cancelled = await call(manager, fixture.ctx, fake.workflow, "cancel_purchase_order", {
    po_id: fixture.po.id,
  });
  assert.equal(cancelled.isError, undefined, cancelled.content[0]?.text);
  const detail = cancelled.structuredContent as { purchase_order: { status: string } };
  assert.equal(detail.purchase_order.status, "cancelled");
  assert.equal(fake.instances.get(instanceId)?.terminated, 1);

  // A second order whose instance is already gone (or finished) still cancels; stopping the
  // run is best effort because the database cancellation is the source of truth.
  const second = await seedDraftPurchaseOrder("tool_cancel_ended");
  await call(staff, second.ctx, fake.workflow, "submit_purchase_order", {
    po_id: second.po.id,
  });
  fake.settings.failTerminate = true;
  const stillCancelled = await call(manager, second.ctx, fake.workflow, "cancel_purchase_order", {
    po_id: second.po.id,
  });
  assert.equal(stillCancelled.isError, undefined, stillCancelled.content[0]?.text);
  const secondDetail = stillCancelled.structuredContent as { purchase_order: { status: string } };
  assert.equal(secondDetail.purchase_order.status, "cancelled");
});
