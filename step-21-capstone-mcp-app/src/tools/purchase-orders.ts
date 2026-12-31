import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import {
  CONFIRMATION_WORD_TOOL_NOTE,
  confirmableOutput,
  confirmationTokenSchema,
  confirmationWordSchema,
  type ConfirmationService,
} from "../confirmation";
import { requestContext } from "../context";
import type { TenantContext } from "../db/tenant";
import {
  approvePurchaseOrder,
  cancelPurchaseOrder,
  createPurchaseOrder,
  getPurchaseOrder,
  listPurchaseOrders,
  previewNewPurchaseOrder,
  receiptProblem,
  receivePurchaseOrder,
  submitPurchaseOrder,
  type NewPurchaseOrderInput,
} from "../inventory/purchase-orders";
import {
  PurchaseOrderDetailSchema,
  PurchaseOrderStatusSchema,
  PurchaseOrderSummarySchema,
  calendarDateSchema,
  cursorSchema,
  idSchema,
  moneySchema,
  type PurchaseOrderDetail,
} from "../inventory/schemas";
import { tenantEnvelope, type Identity } from "../tenant";
import { widgetUri } from "../ui/widgets";
import { UNTRUSTED_INLINE_NOTICE, untrustedInline } from "../untrusted";
import {
  PO_APPROVAL_EVENT,
  PO_DELIVERY_EVENT,
  purchaseOrderWorkflowId,
  type PurchaseOrderWorkflowParams,
} from "../workflows/params";
import type { AppToolConfig } from "./app-tool-config";
import { safeErrorMessage, toolError } from "./errors";
import { inventoryFailure, managerOnly } from "./inventory-helpers";
import { enforceWriteLimit } from "./write-limit";

type PurchaseOrderWorkflow = Workflow<PurchaseOrderWorkflowParams>;

const FINISHED_WORKFLOW_STATUSES = new Set(["complete", "errored", "terminated"]);

function workflowParams(
  identity: Identity,
  poId: string,
  starterId: string = identity.userId,
): PurchaseOrderWorkflowParams {
  // The envelope comes from the verified token and this request's id, never from tool input.
  // The user in the envelope is the person who submitted the order, which matters when an
  // approval has to recreate a run whose original instance has expired.
  return {
    tenant: { ...tenantEnvelope(identity, requestContext().requestId), userId: starterId },
    poId,
  };
}

async function findWorkflowInstance(
  workflow: PurchaseOrderWorkflow,
  instanceId: string,
): Promise<{ instance: WorkflowInstance; status: string } | null> {
  try {
    const instance = await workflow.get(instanceId);
    const status = await instance.status();
    return { instance, status: status.status };
  } catch {
    // A missing or expired instance is an ordinary case the caller handles explicitly.
    return null;
  }
}

// Starts the run for a submitted order, or reuses the deterministic run on an idempotent
// retry. A finished run (for example one whose approval window expired) is restarted so a
// fresh submission can be approved again.
async function startWorkflowInstance(
  workflow: PurchaseOrderWorkflow,
  instanceId: string,
  params: PurchaseOrderWorkflowParams,
): Promise<void> {
  try {
    await workflow.create({ id: instanceId, params });
    return;
  } catch (error) {
    const existing = await findWorkflowInstance(workflow, instanceId);
    if (!existing) throw error;
    if (FINISHED_WORKFLOW_STATUSES.has(existing.status)) {
      await existing.instance.restart();
    }
  }
}

async function sendApprovalEvent(
  workflow: PurchaseOrderWorkflow,
  identity: Identity,
  poId: string,
  requestedBy: string,
  recordedInstanceId: string | null,
): Promise<void> {
  const instanceId = recordedInstanceId ?? (await purchaseOrderWorkflowId(identity.orgId, poId));
  const params = workflowParams(identity, poId, requestedBy);
  let instance: WorkflowInstance;
  const existing = await findWorkflowInstance(workflow, instanceId);
  if (existing) {
    instance = existing.instance;
    if (FINISHED_WORKFLOW_STATUSES.has(existing.status)) {
      await instance.restart();
    }
  } else {
    try {
      instance = await workflow.create({ id: instanceId, params });
    } catch (error) {
      const raced = await findWorkflowInstance(workflow, instanceId);
      if (!raced) throw error;
      instance = raced.instance;
      if (FINISHED_WORKFLOW_STATUSES.has(raced.status)) {
        await instance.restart();
      }
    }
  }
  await instance.sendEvent({
    type: PO_APPROVAL_EVENT,
    payload: { approverId: identity.userId },
  });
}

async function sendDeliveryEvent(
  workflow: PurchaseOrderWorkflow,
  identity: Identity,
  poId: string,
  recordedInstanceId: string | null,
): Promise<void> {
  const instanceId = recordedInstanceId ?? (await purchaseOrderWorkflowId(identity.orgId, poId));
  const instance = await workflow.get(instanceId);
  await instance.sendEvent({
    type: PO_DELIVERY_EVENT,
    payload: { receivedBy: identity.userId },
  });
}

async function stopWorkflowInstance(
  workflow: PurchaseOrderWorkflow,
  identity: Identity,
  poId: string,
  recordedInstanceId: string | null,
): Promise<void> {
  const instanceId = recordedInstanceId ?? (await purchaseOrderWorkflowId(identity.orgId, poId));
  const instance = await workflow.get(instanceId);
  await instance.terminate();
}

async function stopWorkflowIfPossible(
  workflow: PurchaseOrderWorkflow,
  identity: Identity,
  poId: string,
  recordedInstanceId: string | null,
): Promise<void> {
  try {
    await stopWorkflowInstance(workflow, identity, poId, recordedInstanceId);
  } catch (error) {
    // The cancellation is already recorded in Neon. A run that already ended (or whose
    // instance aged out) needs no stopping, so this is only worth a log line.
    console.warn("Could not stop the purchase-order workflow run", {
      operation: "cancel_purchase_order.workflow",
      poId,
      message: safeErrorMessage(error),
    });
  }
}

export function purchaseOrderText(detail: PurchaseOrderDetail): string {
  const lines = detail.items.map(
    (item) =>
      `  ${item.line_no}. ${item.sku} (${item.product_id}) | ${untrustedInline(item.product_name)} | ` +
      `qty ${item.quantity} | received ${item.received_quantity} | ` +
      `$${item.unit_cost.toFixed(2)} each | $${item.line_total.toFixed(2)}`,
  );
  const events = detail.events.map(
    (event) =>
      `  #${event.seq} ${event.type} | ${event.created_at}` +
      `${event.detail ? ` | ${untrustedInline(event.detail)}` : ""}`,
  );
  return [
    UNTRUSTED_INLINE_NOTICE,
    `Purchase order ${untrustedInline(detail.po_number)} (${detail.id}) | ${detail.status}`,
    `Supplier: ${untrustedInline(detail.supplier.name)} (${detail.supplier.id}) | ` +
      `lead time ${detail.supplier.lead_time_days} days | terms ` +
      `${detail.supplier.payment_terms ? untrustedInline(detail.supplier.payment_terms) : "not set"}`,
    `Requested by ${detail.requested_by}` +
      `${detail.approved_by ? ` | approved by ${detail.approved_by} at ${detail.approved_at}` : ""}` +
      `${detail.sent_at ? ` | sent at ${detail.sent_at}` : ""}`,
    `Expected delivery: ${detail.expected_delivery_date ?? "not set"} | ` +
      `total qty ${detail.total_quantity} | received ${detail.total_received_quantity} | ` +
      `total $${detail.total.toFixed(2)}`,
    detail.notes ? `Notes: ${untrustedInline(detail.notes)}` : "Notes: none",
    detail.items.length === 0
      ? "No line items."
      : `Line items (${detail.items.length}):\n${lines.join("\n")}`,
    detail.events.length === 0
      ? "No timeline events yet."
      : `Timeline (${detail.events.length}):\n${events.join("\n")}`,
  ].join("\n");
}

const ListPurchaseOrdersInput = z.object({
  status: PurchaseOrderStatusSchema.optional().describe("Only purchase orders in this status."),
  supplier_id: idSchema.optional().describe("Only purchase orders for this supplier."),
  cursor: cursorSchema,
  limit: z
    .number()
    .int()
    .min(1)
    .max(25)
    .default(20)
    .describe("Page size from 1 to 25 (default 20)."),
});

const ListPurchaseOrdersOutput = z.object({
  purchase_orders: z.array(PurchaseOrderSummarySchema),
  count: z.number().int(),
  next_cursor: z.string().nullable(),
});

export function registerListPurchaseOrders(
  server: McpServer,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "list_purchase_orders",
    {
      title: "List purchase orders",
      description:
        "List this company's purchase orders with supplier, status, expected delivery date, " +
        "line count and total. Filter by status or supplier and paginate with a cursor. " +
        "Read-only, scoped to the signed-in company.",
      inputSchema: ListPurchaseOrdersInput,
      outputSchema: ListPurchaseOrdersOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input) => {
      try {
        const page = await listPurchaseOrders(tenantCtx, {
          status: input.status,
          supplierId: input.supplier_id,
          cursor: input.cursor,
          limit: input.limit,
        });
        const lines = page.purchaseOrders.map(
          (po) =>
            `${po.id} | ${untrustedInline(po.po_number)} | ${untrustedInline(po.supplier_name)} | ` +
            `${po.status} | expected ${po.expected_delivery_date ?? "not set"} | ` +
            `${po.item_count} lines | qty ${po.total_quantity} | $${po.total.toFixed(2)}`,
        );
        const text =
          page.purchaseOrders.length === 0
            ? "No purchase orders matched in this company."
            : [
                UNTRUSTED_INLINE_NOTICE,
                `Purchase orders (${page.purchaseOrders.length} shown; id | PO | supplier | status | total):`,
                ...lines,
                page.nextCursor
                  ? `More results are available: call again with cursor "${page.nextCursor}".`
                  : "No more results.",
              ].join("\n");
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: {
            purchase_orders: page.purchaseOrders,
            count: page.purchaseOrders.length,
            next_cursor: page.nextCursor,
          },
        };
      } catch (error) {
        return inventoryFailure(
          "list_purchase_orders",
          error,
          "Could not list purchase orders. Try again in a moment.",
        );
      }
    },
  );
}

const GetPurchaseOrderInput = z.object({
  po_id: idSchema.describe("Purchase order id from list_purchase_orders."),
});

const PurchaseOrderOutput = z.object({ purchase_order: PurchaseOrderDetailSchema });

const GetPurchaseOrderOutput = z.object({
  purchase_order: PurchaseOrderDetailSchema,
  // Lets the PO card show only the actions this person's role permits. The server still
  // enforces every role check on the actual action tools.
  viewer_role: z.enum(["staff", "manager"]),
});

export function registerGetPurchaseOrder(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  const config: AppToolConfig<typeof GetPurchaseOrderInput, typeof GetPurchaseOrderOutput> = {
    title: "Get a purchase order",
    description:
      "Use when the user asks to show a purchase order or where an order is (for example " +
      "\"show PO 1042\" or \"where is my order?\"). Opens the purchase-order-card widget: " +
      "PO number, supplier, status, line items with quantities, unit costs and total, " +
      "requester/approver, expected delivery, timeline and reminder events, and status- and " +
      "role-appropriate actions to submit, approve, receive or cancel. Read-only, scoped to " +
      "the signed-in company; a purchase order from another company is reported as not found.",
    inputSchema: GetPurchaseOrderInput,
    outputSchema: GetPurchaseOrderOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { resourceUri: widgetUri("purchase-order-card") } },
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "get_purchase_order",
    config,
    async ({ po_id }) => {
      try {
        const detail = await getPurchaseOrder(tenantCtx, po_id);
        if (!detail) return toolError("Purchase order not found in this company.");
        return {
          content: [{ type: "text" as const, text: purchaseOrderText(detail) }],
          structuredContent: { purchase_order: detail, viewer_role: identity.role },
        };
      } catch (error) {
        return inventoryFailure(
          "get_purchase_order",
          error,
          "Could not read the purchase order. Try again in a moment.",
        );
      }
    },
  );
}

const NewPurchaseOrderItemInput = z.object({
  product_id: idSchema.describe("Product id from search_products or get_stock_levels."),
  quantity: z.number().int().min(1).max(1_000_000).describe("Quantity to order."),
  unit_cost: moneySchema
    .optional()
    .describe("Optional agreed unit cost; defaults to the product's current unit cost."),
});

const CreatePurchaseOrderInput = z.object({
  supplier_id: idSchema.describe("Supplier id from list_suppliers."),
  items: z
    .array(NewPurchaseOrderItemInput)
    .min(1)
    .max(50)
    .describe("One or more lines for active products from that supplier (at most 50)."),
  expected_delivery_date: calendarDateSchema
    .optional()
    .describe("Optional expected delivery date (YYYY-MM-DD); defaults to today plus lead time."),
  notes: z.string().trim().max(1000).nullable().optional().describe("Optional order notes."),
  confirmation_token: confirmationTokenSchema,
  confirmation_word: confirmationWordSchema,
});

function inputFromArgs(values: z.infer<typeof CreatePurchaseOrderInput>): NewPurchaseOrderInput {
  return {
    supplierId: values.supplier_id,
    items: values.items.map((item) => ({
      productId: item.product_id,
      quantity: item.quantity,
      ...(item.unit_cost !== undefined ? { unitCost: item.unit_cost } : {}),
    })),
    expectedDeliveryDate: values.expected_delivery_date,
    notes: values.notes ?? null,
  };
}

export function registerCreatePurchaseOrder(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "create_purchase_order",
    {
      title: "Create a purchase order",
      description:
        "Create a draft purchase order for one supplier with one or more active products from " +
        "that supplier. The person must confirm the supplier, lines and estimated total before " +
        "anything is created. Staff and managers may use it. " +
        CONFIRMATION_WORD_TOOL_NOTE,
      inputSchema: CreatePurchaseOrderInput,
      outputSchema: confirmableOutput(PurchaseOrderOutput),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input, toolCtx) => {
      const { confirmation_token, confirmation_word, ...values } = input;
      try {
        const preview = await previewNewPurchaseOrder(tenantCtx, inputFromArgs(values));
        const lineSummary = preview.lines
          .map(
            (line) =>
              `${line.sku} (${untrustedInline(line.name)}) x ${line.quantity} at ` +
              `$${line.unitCost.toFixed(2)}`,
          )
          .join("; ");
        const gate = await confirmation.check({
          ctx: toolCtx,
          token: confirmation_token,
          confirmationWord: confirmation_word,
          action: {
            tool: "create_purchase_order",
            args: values,
            summary:
              `Create a draft purchase order for ${untrustedInline(preview.supplier.name)} ` +
              `with ${preview.lines.length} line${preview.lines.length === 1 ? "" : "s"} ` +
              `totaling $${preview.total.toFixed(2)}: ${lineSummary}. ` +
              "This commits the company to that spend once submitted and approved.",
            word: "CREATE",
            wordLabel: "Confirmation word",
          },
        });
        if (!gate.confirmed) return gate.result;

        const limited = await enforceWriteLimit("create_purchase_order");
        if (limited) return limited;

        const detail = await createPurchaseOrder(tenantCtx, inputFromArgs(values), identity.userId);
        return {
          content: [
            {
              type: "text" as const,
              text: `Created draft purchase order.\n${purchaseOrderText(detail)}`,
            },
          ],
          structuredContent: { purchase_order: detail },
        };
      } catch (error) {
        return inventoryFailure(
          "create_purchase_order",
          error,
          "Could not create the purchase order. Check the values and try again.",
        );
      }
    },
  );
}

const PurchaseOrderIdInput = z.object({
  po_id: idSchema.describe("Purchase order id from list_purchase_orders."),
});

export function registerSubmitPurchaseOrder(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  workflow: PurchaseOrderWorkflow,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "submit_purchase_order",
    {
      title: "Submit a purchase order",
      description:
        "Submit a draft purchase order for manager approval (draft -> pending_approval). " +
        "Staff and managers may use it. Submitting an already pending order is idempotent. " +
        "Scoped to the signed-in company.",
      inputSchema: PurchaseOrderIdInput,
      outputSchema: PurchaseOrderOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async ({ po_id }) => {
      const limited = await enforceWriteLimit("submit_purchase_order");
      if (limited) return limited;
      try {
        const instanceId = await purchaseOrderWorkflowId(identity.orgId, po_id);
        const detail = await submitPurchaseOrder(tenantCtx, po_id, {
          workflowInstanceId: instanceId,
        });
        try {
          await startWorkflowInstance(workflow, instanceId, workflowParams(identity, detail.id));
        } catch (error) {
          console.error("Failed to start the purchase-order approval workflow", {
            operation: "submit_purchase_order.workflow",
            poId: po_id,
            message: safeErrorMessage(error),
          });
          return toolError(
            "The purchase order is pending approval, but its approval workflow could not be " +
              "started. Call submit_purchase_order again to retry; it is safe to repeat.",
          );
        }
        return {
          content: [
            {
              type: "text" as const,
              text: `Submitted purchase order for approval.\n${purchaseOrderText(detail)}`,
            },
          ],
          structuredContent: { purchase_order: detail },
        };
      } catch (error) {
        return inventoryFailure(
          "submit_purchase_order",
          error,
          "Could not submit the purchase order. Try again in a moment.",
        );
      }
    },
  );
}

const ConfirmablePurchaseOrderIdInput = z.object({
  po_id: idSchema.describe("Purchase order id from list_purchase_orders."),
  confirmation_token: confirmationTokenSchema,
  confirmation_word: confirmationWordSchema,
});

export function registerApprovePurchaseOrder(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  tenantCtx: TenantContext,
  workflow: PurchaseOrderWorkflow,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "approve_purchase_order",
    {
      title: "Approve a purchase order",
      description:
        "Manager-only. Approve a purchase order pending approval, committing the company to " +
        "its spend. The person must confirm first. Approving an already approved order is " +
        "idempotent for the order, but resending its approval notice requires a fresh " +
        "confirmation. Staff get a 403 error. " +
        CONFIRMATION_WORD_TOOL_NOTE,
      inputSchema: ConfirmablePurchaseOrderIdInput,
      outputSchema: confirmableOutput(PurchaseOrderOutput),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input, toolCtx) => {
      const denied = managerOnly(identity, "approve purchase orders");
      if (denied) return denied;

      const { confirmation_token, confirmation_word, ...values } = input;
      try {
        const existing = await getPurchaseOrder(tenantCtx, input.po_id);
        if (!existing) return toolError("Purchase order not found in this company.");
        if (existing.status === "approved") {
          // Resending is still a consequential action: ask a manager to confirm again
          // rather than silently replaying the event on a plain retry.
          const gate = await confirmation.check({
            ctx: toolCtx,
            token: confirmation_token,
            confirmationWord: confirmation_word,
            action: {
              tool: "approve_purchase_order",
              // Bind the resend confirmation differently from the original approval, so a
              // token minted for that approval cannot be replayed to resend the event.
              args: { ...values, resend: true },
              summary:
                `Purchase order ${untrustedInline(existing.po_number)} for ` +
                `${untrustedInline(existing.supplier.name)} is already approved. Confirm to ` +
                "resend the approval notice to its workflow run so the order can be marked sent.",
              word: "APPROVE",
              wordLabel: "Confirmation word",
            },
          });
          if (!gate.confirmed) return gate.result;

          const limited = await enforceWriteLimit("approve_purchase_order");
          if (limited) return limited;

          try {
            await sendApprovalEvent(
              workflow,
              identity,
              existing.id,
              existing.requested_by,
              existing.workflow_instance_id,
            );
          } catch (error) {
            console.error("Failed to send a purchase-order approval", {
              operation: "approve_purchase_order.workflow",
              poId: existing.id,
              message: safeErrorMessage(error),
            });
            return toolError(
              "The purchase order is approved, but the approval could not be sent to its " +
                "workflow run. Call approve_purchase_order again to retry; the order stays approved.",
            );
          }
          return {
            content: [
              {
                type: "text" as const,
                text: `Purchase order is already approved.\n${purchaseOrderText(existing)}`,
              },
            ],
            structuredContent: { purchase_order: existing },
          };
        }
        if (existing.status !== "pending_approval") {
          return toolError(
            `Only purchase orders pending approval can be approved (this purchase order is ${existing.status}).`,
          );
        }

        const gate = await confirmation.check({
          ctx: toolCtx,
          token: confirmation_token,
          confirmationWord: confirmation_word,
          action: {
            tool: "approve_purchase_order",
            args: values,
            summary:
              `Approve purchase order ${untrustedInline(existing.po_number)} for ` +
              `${untrustedInline(existing.supplier.name)}, total $${existing.total.toFixed(2)} ` +
              `(${existing.items.length} line${existing.items.length === 1 ? "" : "s"}). ` +
              "Approval commits the company to this spend.",
            word: "APPROVE",
            wordLabel: "Confirmation word",
          },
        });
        if (!gate.confirmed) return gate.result;

        const limited = await enforceWriteLimit("approve_purchase_order");
        if (limited) return limited;

        const detail = await approvePurchaseOrder(tenantCtx, input.po_id, identity.userId);
        try {
          await sendApprovalEvent(
            workflow,
            identity,
            detail.id,
            detail.requested_by,
            detail.workflow_instance_id,
          );
        } catch (error) {
          console.error("Failed to send a purchase-order approval", {
            operation: "approve_purchase_order.workflow",
            poId: detail.id,
            message: safeErrorMessage(error),
          });
          return toolError(
            "The purchase order is approved, but the approval could not be sent to its " +
              "workflow run. Call approve_purchase_order again to retry; the order stays approved.",
          );
        }
        return {
          content: [
            {
              type: "text" as const,
              text: `Approved purchase order.\n${purchaseOrderText(detail)}`,
            },
          ],
          structuredContent: { purchase_order: detail },
        };
      } catch (error) {
        return inventoryFailure(
          "approve_purchase_order",
          error,
          "Could not approve the purchase order. Try again in a moment.",
        );
      }
    },
  );
}

const ReceiptLineInputSchema = z.object({
  line_no: z.number().int().min(1).describe("Line number from the purchase order."),
  quantity: z.number().int().min(1).max(1_000_000).describe("Quantity received on this delivery."),
});

const ReceivePurchaseOrderInput = z.object({
  po_id: idSchema.describe("Purchase order id from list_purchase_orders."),
  receipts: z
    .array(ReceiptLineInputSchema)
    .min(1)
    .max(100)
    .describe("Lines and quantities received in this delivery."),
  confirmation_token: confirmationTokenSchema,
  confirmation_word: confirmationWordSchema,
});

export function registerReceivePurchaseOrder(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  tenantCtx: TenantContext,
  workflow: PurchaseOrderWorkflow,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "receive_purchase_order",
    {
      title: "Receive a purchase order",
      description:
        "Record a full or partial delivery for a sent or partially received purchase order. " +
        "Adds stock movements for the received quantities. The person must confirm the lines " +
        "and quantities first. Staff and managers may use it. " +
        CONFIRMATION_WORD_TOOL_NOTE,
      inputSchema: ReceivePurchaseOrderInput,
      outputSchema: confirmableOutput(PurchaseOrderOutput),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input, toolCtx) => {
      const { confirmation_token, confirmation_word, ...values } = input;
      try {
        const existing = await getPurchaseOrder(tenantCtx, input.po_id);
        if (!existing) return toolError("Purchase order not found in this company.");
        const problem = receiptProblem(
          existing.status,
          existing.items,
          input.receipts.map((receipt) => ({
            lineNo: receipt.line_no,
            quantity: receipt.quantity,
          })),
        );
        if (problem) return toolError(problem.message);

        const receiptSummary = input.receipts
          .map((receipt) => {
            const item = existing.items.find((line) => line.line_no === receipt.line_no);
            return `line ${receipt.line_no}${item ? ` (${item.sku})` : ""} x ${receipt.quantity}`;
          })
          .join("; ");
        const gate = await confirmation.check({
          ctx: toolCtx,
          token: confirmation_token,
          confirmationWord: confirmation_word,
          action: {
            tool: "receive_purchase_order",
            args: values,
            summary:
              `Receive delivery for purchase order ${untrustedInline(existing.po_number)} from ` +
              `${untrustedInline(existing.supplier.name)}: ${receiptSummary}. ` +
              "This adds stock movements for the received quantities.",
            word: "RECEIVE",
            wordLabel: "Confirmation word",
          },
        });
        if (!gate.confirmed) return gate.result;

        const limited = await enforceWriteLimit("receive_purchase_order");
        if (limited) return limited;

        const detail = await receivePurchaseOrder(
          tenantCtx,
          input.po_id,
          input.receipts.map((receipt) => ({
            lineNo: receipt.line_no,
            quantity: receipt.quantity,
          })),
          identity.userId,
        );
        if (detail.status === "received") {
          try {
            await sendDeliveryEvent(workflow, identity, detail.id, detail.workflow_instance_id);
          } catch (error) {
            // The stock movements and receipt are already saved. A run that already ended
            // (for example after the reminder window) simply has nothing left to wake.
            console.warn("Could not send the delivery event to the purchase-order workflow", {
              operation: "receive_purchase_order.workflow",
              poId: detail.id,
              message: safeErrorMessage(error),
            });
          }
        }
        return {
          content: [
            {
              type: "text" as const,
              text: `Recorded delivery.\n${purchaseOrderText(detail)}`,
            },
          ],
          structuredContent: { purchase_order: detail },
        };
      } catch (error) {
        return inventoryFailure(
          "receive_purchase_order",
          error,
          "Could not receive the purchase order. Check the lines and quantities and try again.",
        );
      }
    },
  );
}

export function registerCancelPurchaseOrder(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  tenantCtx: TenantContext,
  workflow: PurchaseOrderWorkflow,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "cancel_purchase_order",
    {
      title: "Cancel a purchase order",
      description:
        "Manager-only. Cancel an open purchase order. The person must confirm first, because " +
        "cancelling cannot be undone. Cancelling an already cancelled order is idempotent. " +
        "Received orders cannot be cancelled. A partially received order can be cancelled: " +
        "stock already received stays on hand and only the unreceived remainder is cancelled. " +
        "Staff get a 403 error. " +
        CONFIRMATION_WORD_TOOL_NOTE,
      inputSchema: ConfirmablePurchaseOrderIdInput,
      outputSchema: confirmableOutput(PurchaseOrderOutput),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input, toolCtx) => {
      const denied = managerOnly(identity, "cancel purchase orders");
      if (denied) return denied;

      const { confirmation_token, confirmation_word, ...values } = input;
      try {
        const existing = await getPurchaseOrder(tenantCtx, input.po_id);
        if (!existing) return toolError("Purchase order not found in this company.");
        if (existing.status === "cancelled") {
          await stopWorkflowIfPossible(
            workflow,
            identity,
            existing.id,
            existing.workflow_instance_id,
          );
          return {
            content: [
              {
                type: "text" as const,
                text: `Purchase order is already cancelled.\n${purchaseOrderText(existing)}`,
              },
            ],
            structuredContent: { purchase_order: existing },
          };
        }
        if (existing.status === "received") {
          return toolError("Received purchase orders cannot be cancelled.");
        }

        const gate = await confirmation.check({
          ctx: toolCtx,
          token: confirmation_token,
          confirmationWord: confirmation_word,
          action: {
            tool: "cancel_purchase_order",
            args: values,
            summary:
              `Cancel purchase order ${untrustedInline(existing.po_number)} for ` +
              `${untrustedInline(existing.supplier.name)} (status ${existing.status}, ` +
              `total $${existing.total.toFixed(2)}).` +
              (existing.status === "partially_received"
                ? " Stock already received stays on hand; only the unreceived remainder is cancelled."
                : "") +
              " This cannot be undone.",
            word: "CANCEL",
            wordLabel: "Confirmation word",
          },
        });
        if (!gate.confirmed) return gate.result;

        const limited = await enforceWriteLimit("cancel_purchase_order");
        if (limited) return limited;

        const detail = await cancelPurchaseOrder(tenantCtx, input.po_id);
        await stopWorkflowIfPossible(
          workflow,
          identity,
          detail.id,
          detail.workflow_instance_id,
        );
        return {
          content: [
            {
              type: "text" as const,
              text: `Cancelled purchase order.\n${purchaseOrderText(detail)}`,
            },
          ],
          structuredContent: { purchase_order: detail },
        };
      } catch (error) {
        return inventoryFailure(
          "cancel_purchase_order",
          error,
          "Could not cancel the purchase order. Try again in a moment.",
        );
      }
    },
  );
}
