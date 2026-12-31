// Parameters and event contracts for the purchase-order approval Workflow.
//
// The submit tool builds these from the verified token, but the Workflow treats them as
// untrusted input: an instance can also be started from the CLI, and a typo in a manual
// trigger must end with a clear message rather than acting on the wrong order. The company
// and user ids are patterns rather than free text because they also reach database keys and
// log fields.

import * as z from "zod/v4";

// Letters, digits, "-" and "_" only (the Workflows event type and id patterns).
export const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{8,128}$/;

// Event types used by step.waitForEvent and the tools' sendEvent. Kept here so the run and
// the tools can never drift apart.
export const PO_APPROVAL_EVENT = "po_approval";
export const PO_DELIVERY_EVENT = "po_delivery";

// A month is long enough for a manager who is away to approve, and short enough that a
// forgotten order does not hold state forever. Workflows allows 1 second to 365 days.
export const APPROVAL_WINDOW = "30 days";

// Delivery takes 3-14 days, so the run waits in two-day cycles and records a reminder on
// each cycle where the order has still not arrived. After seven cycles (14 days) the last
// reminder is marked overdue and the run ends.
export const REMINDER_INTERVAL = "2 days";
export const REMINDER_INTERVAL_DAYS = 2;
export const DELIVERY_WINDOW_DAYS = 14;
export const REMINDER_CYCLES = DELIVERY_WINDOW_DAYS / REMINDER_INTERVAL_DAYS;

export const purchaseOrderWorkflowParamsSchema = z.object({
  // The tenant envelope: every step knows which company it acts for without ever asking a
  // tool argument for an org or user id.
  tenant: z.object({
    orgId: z.string().regex(SAFE_ID),
    userId: z.string().regex(SAFE_ID),
    requestId: z.string().regex(REQUEST_ID),
  }),
  // The purchase order whose approval and delivery this run follows.
  poId: z.string().regex(SAFE_ID),
});

export type PurchaseOrderWorkflowParams = z.infer<typeof purchaseOrderWorkflowParamsSchema>;

// Built by the approve tool from the verified token, never from tool input. The Workflow
// validates it again because events can also be sent through the Wrangler CLI.
export const approvalEventSchema = z.object({
  approverId: z.string().regex(SAFE_ID),
});

export type ApprovalEvent = z.infer<typeof approvalEventSchema>;

// Built by the receive tool from the verified token. The Workflow still checks the order in
// Neon before ending the delivery wait, so a forged event cannot mark an undelivered order.
export const deliveryEventSchema = z.object({
  receivedBy: z.string().regex(SAFE_ID),
});

export type DeliveryEvent = z.infer<typeof deliveryEventSchema>;

// Workflows instance ids are limited to 100 characters and letters, digits, "-" and "_".
// Hashing the company and PO into a fixed prefix keeps the id deterministic (the same
// order always addresses the same run) and safe for any valid id characters.
const WORKFLOW_ID_HASH_BYTES = 20; // 40 hex characters

export async function purchaseOrderWorkflowId(orgId: string, poId: string): Promise<string> {
  const input = new TextEncoder().encode(`org:${orgId}:po:${poId}`);
  const digest = await crypto.subtle.digest("SHA-256", input);
  const hex = Array.from(new Uint8Array(digest).slice(0, WORKFLOW_ID_HASH_BYTES), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `po-approval-${hex}`;
}
