// The purchase-order approval, sending and delivery reminders, as a durable Cloudflare
// Workflow inside the MCP server.
//
// An order can wait days for a manager, then days for a supplier delivery. A Worker request
// cannot hold that work, so the run is a list of named steps whose results Workflows saves.
// While it waits the instance is `waiting`: the platform keeps its saved steps and
// hibernates it, using no CPU and no concurrency slot, and it can survive redeploys.
//
// Step by step:
//   * "check access"                validates the start payload and re-checks the submitter.
//   * "wait for manager approval"   a wait, not work; the approve tool sends the event.
//   * "re-check rights and mark sent" reads D1, then one guarded UPDATE in Neon that marks the
//                                   order sent (`sent_at` + `sent` timeline entry).
//   * "wait for delivery <cycle>"   waits for a full receipt's event for one two-day cycle.
//   * "confirm delivery after cycle N" reads the order status after a delivery event.
//   * "record delivery reminder N"  re-checks membership, then appends one idempotent
//                                   `reminder` timeline entry (the last is overdue).
//
// Every consequential step re-checks membership or role in D1, and every write is safe to
// repeat because a retry finds the deterministic timeline entry already present and the
// status guard already satisfied. A cancel in the tools terminates the instance; the steps
// also stop naturally if they observe a cancelled or received order.

import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { checkApprovalRights, checkStarterMembership } from "./approval";
import { directoryFromEnv, tenantContextFromEnv } from "./deps";
import {
  APPROVAL_WINDOW,
  PO_APPROVAL_EVENT,
  PO_DELIVERY_EVENT,
  REMINDER_CYCLES,
  REMINDER_INTERVAL,
  approvalEventSchema,
  deliveryEventSchema,
  purchaseOrderWorkflowParamsSchema,
  type PurchaseOrderWorkflowParams,
} from "./params";
import {
  getPurchaseOrderStatus,
  markPurchaseOrderSent,
  recordDeliveryReminder,
} from "./po-store";
import { safeErrorMessage } from "../tools/errors";

// Neon can be cold or briefly unavailable; five attempts, five seconds apart, is patient
// without letting one stuck step hold the run for long.
const DB_STEP = {
  retries: { limit: 5, delay: "5 seconds", backoff: "exponential" },
  timeout: "2 minutes",
} as const;

export class PurchaseOrderApprovalWorkflow extends WorkflowEntrypoint<
  Env,
  PurchaseOrderWorkflowParams
> {
  async run(event: WorkflowEvent<PurchaseOrderWorkflowParams>, step: WorkflowStep) {
    // Step 1 validates the payload and re-checks the submitter. Idempotent because it only
    // reads D1 and stores the result as the run's saved decision.
    const access = await step.do("check access", DB_STEP, async () => {
      const parsed = purchaseOrderWorkflowParamsSchema.safeParse(event.payload);
      if (!parsed.success) {
        // Nothing safe to act on: a payload without valid company/order ids must never
        // reach a database. The instance ends errored, visible in the dashboard.
        throw new NonRetryableError(
          "The purchase order approval run was started with invalid parameters. " +
            "Submit the purchase order again from the inventory tools.",
        );
      }

      const { tenant, poId } = parsed.data;
      const directory = directoryFromEnv(this.env);
      const role = await directory.roleOf(tenant.orgId, tenant.userId);
      if (role === null) {
        // The submitter may have been removed between the tool call and the run starting.
        throw new NonRetryableError(
          "The person who submitted this purchase order is no longer a member of this company.",
        );
      }

      return { orgId: tenant.orgId, userId: tenant.userId, poId };
    });

    try {
      // Step 2 waits for a manager's approval. An event sent before the run reaches this
      // wait is buffered and delivered now; one sent while it waits wakes the instance. If
      // nobody approves within the window, the order stays pending approval and the run ends.
      let approvalEvent: { payload: unknown } | null = null;
      try {
        approvalEvent = await step.waitForEvent("wait for manager approval", {
          type: PO_APPROVAL_EVENT,
          timeout: APPROVAL_WINDOW,
        });
      } catch (error) {
        // The catch treats every failure here as "no approval". That is the safe direction:
        // the only effect is that the order is not marked sent.
        console.warn("No approval arrived before the window closed", {
          operation: "purchase_order.workflow.approval_wait",
          poId: access.poId,
          message: safeErrorMessage(error),
        });
      }

      if (approvalEvent === null) {
        return { po_id: access.poId, status: "approval_timeout" };
      }

      // Events can also be sent through the Wrangler CLI, so validate the payload instead
      // of trusting it.
      const parsedApproval = approvalEventSchema.safeParse(approvalEvent.payload);
      if (!parsedApproval.success) {
        console.warn("Purchase order approval event was invalid", {
          operation: "purchase_order.workflow.invalid_approval",
          poId: access.poId,
        });
        return { po_id: access.poId, status: "invalid_approval" };
      }
      const approval = parsedApproval.data;

      // Step 3 re-checks both people in D1 and marks the order sent, in ONE step. The check
      // and the write share a step so there is no gap between "is the approver still a
      // manager" and "sent"; the status guard and deterministic timeline entry make a retry
      // harmless.
      const sent = await step.do("re-check rights and mark sent", DB_STEP, async () => {
        const directory = directoryFromEnv(this.env);
        const rights = await checkApprovalRights(directory, {
          orgId: access.orgId,
          approverId: approval.approverId,
          starterId: access.userId,
        });
        if (!rights.allowed) {
          console.warn("Purchase order approval refused", {
            operation: "purchase_order.workflow.approval_refused",
            poId: access.poId,
            reason: rights.reason,
          });
          return { outcome: "refused" as const, reason: rights.reason };
        }

        const ctx = await tenantContextFromEnv(this.env, access.orgId);
        return markPurchaseOrderSent(ctx, {
          poId: access.poId,
          approverId: approval.approverId,
        });
      });

      if (sent.outcome !== "sent" && sent.outcome !== "already_sent") {
        return { po_id: access.poId, status: sent.outcome };
      }

      // Steps 4-6 repeat for each two-day delivery cycle. The full receipt sends the
      // delivery event, which wakes the wait early; otherwise the wait times out and the
      // cycle records a reminder.
      for (let cycle = 1; cycle <= REMINDER_CYCLES; cycle += 1) {
        let deliveryEvent: { payload: unknown } | null = null;
        try {
          deliveryEvent = await step.waitForEvent(`wait for delivery ${cycle}`, {
            type: PO_DELIVERY_EVENT,
            timeout: REMINDER_INTERVAL,
          });
        } catch (error) {
          // Timeout means no delivery in this two-day cycle; the reminder step below runs.
          console.info("No delivery event in this reminder cycle", {
            operation: "purchase_order.workflow.delivery_wait",
            poId: access.poId,
            cycle,
          });
        }

        if (deliveryEvent !== null) {
          const parsedDelivery = deliveryEventSchema.safeParse(deliveryEvent.payload);
          if (!parsedDelivery.success) {
            console.warn("Purchase order delivery event was invalid", {
              operation: "purchase_order.workflow.invalid_delivery",
              poId: access.poId,
              cycle,
            });
          }
          // Trust Neon, not the event alone: only a fully received order ends the wait.
          const status = await step.do(`confirm delivery after cycle ${cycle}`, DB_STEP, async () => {
            const ctx = await tenantContextFromEnv(this.env, access.orgId);
            return getPurchaseOrderStatus(ctx, access.poId);
          });
          if (status === "received") {
            return { po_id: access.poId, status: "received" };
          }
          if (status === "cancelled" || status === null) {
            return {
              po_id: access.poId,
              status: status === "cancelled" ? "cancelled" : "not_found",
            };
          }
          // A partial receipt is recorded on the order, but the wait for the final delivery
          // continues into the reminder cycle.
        }

        const reminder = await step.do(`record delivery reminder ${cycle}`, DB_STEP, async () => {
          const directory = directoryFromEnv(this.env);
          const decision = await checkStarterMembership(directory, {
            orgId: access.orgId,
            userId: access.userId,
          });
          if (!decision.allowed) {
            console.warn("Purchase order reminders stopped", {
              operation: "purchase_order.workflow.reminder_refused",
              poId: access.poId,
              reason: decision.reason,
            });
            return { outcome: "stopped" as const, reason: decision.reason };
          }

          const ctx = await tenantContextFromEnv(this.env, access.orgId);
          return recordDeliveryReminder(ctx, { poId: access.poId, cycle });
        });

        if (reminder.outcome === "recorded") continue;
        if (reminder.outcome === "delivered") {
          return { po_id: access.poId, status: "received" };
        }
        return { po_id: access.poId, status: reminder.outcome };
      }

      // All reminder cycles ran without a full receipt; the last timeline entry was the
      // overdue reminder.
      return { po_id: access.poId, status: "overdue" };
    } catch (error) {
      // The real error goes to the Worker's logs and the instance's own error field.
      console.error("Purchase order approval run stopped", {
        operation: "purchase_order.workflow",
        poId: access.poId,
        message: safeErrorMessage(error),
      });
      throw error;
    }
  }
}
