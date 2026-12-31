// Neon writes for the purchase-order approval Workflow.
//
// Every statement goes through forTenant, so row-level security sees the company from the
// Workflow's verified tenant envelope and cannot be bypassed by a payload. No function here
// returns a connection string: step results are stored by Workflows, so a secret must never
// be one of them.
//
// The writes are shaped for retries. A step can run twice after a crash or a retry, so:
//   * status changes are guarded UPDATEs that only match an order still in the expected state;
//   * timeline entries use deterministic ids (one per event, and one per reminder cycle) so a
//     replay finds the entry already there and inserts nothing;
//   * the PO row is locked FOR UPDATE before the timeline is read, so seq numbers stay in
//     order when two operations touch the same order.

import type { Client } from "pg";
import { forTenant, type TenantContext } from "../db/tenant";
import type { PurchaseOrderStatus } from "../inventory/schemas";
import {
  DELIVERY_WINDOW_DAYS,
  REMINDER_CYCLES,
  REMINDER_INTERVAL_DAYS,
} from "./params";

function sentEventId(poId: string): string {
  return `evt_sent_${poId}`;
}

function reminderEventId(poId: string, cycle: number): string {
  return `evt_reminder_${poId}_${cycle}`;
}

// Inserts a timeline entry once. The caller holds a row lock on the purchase order, so the
// seq read and insert cannot interleave with another write for the same order.
async function addEventOnce(
  client: Client,
  orgId: string,
  poId: string,
  eventId: string,
  type: "submitted" | "approved" | "sent" | "reminder" | "delivery_received" | "cancelled",
  detail: string | null,
): Promise<boolean> {
  const existing = await client.query(
    `SELECT 1
     FROM public.purchase_order_events
     WHERE org_id = $1 AND id = $2`,
    [orgId, eventId],
  );
  if ((existing.rowCount ?? 0) > 0) return false;

  const seqResult = await client.query<{ seq: number }>(
    `SELECT COALESCE(MAX(seq), 0)::int + 1 AS seq
     FROM public.purchase_order_events
     WHERE org_id = $1 AND po_id = $2`,
    [orgId, poId],
  );
  await client.query(
    `INSERT INTO public.purchase_order_events (org_id, id, po_id, seq, type, detail)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (org_id, id) DO NOTHING`,
    [orgId, eventId, poId, Number(seqResult.rows[0]?.seq ?? 1), type, detail],
  );
  return true;
}

export type MarkSentOutcome =
  | { outcome: "sent" }
  | { outcome: "already_sent" }
  | { outcome: "cancelled" }
  | { outcome: "not_found" }
  | { outcome: "invalid_state"; status: PurchaseOrderStatus };

// Marks an approved purchase order as sent: records sent_at and appends the `sent` timeline
// entry, then lets the delivery reminders begin. Safe to run twice: the second run sees the
// order already sent and only ensures the timeline entry exists.
export async function markPurchaseOrderSent(
  ctx: TenantContext,
  input: { poId: string; approverId: string },
): Promise<MarkSentOutcome> {
  return forTenant(ctx, async (client) => {
    const result = await client.query<{
      status: PurchaseOrderStatus;
      approved_by: string | null;
      approved_at: Date | string | null;
    }>(
      `SELECT status, approved_by, approved_at
       FROM public.purchase_orders
       WHERE org_id = $1 AND id = $2
       FOR UPDATE`,
      [ctx.orgId, input.poId],
    );
    const row = result.rows[0];
    if (!row) return { outcome: "not_found" };
    if (row.status === "cancelled") return { outcome: "cancelled" };

    if (
      row.status === "sent" ||
      row.status === "partially_received" ||
      row.status === "received"
    ) {
      await addEventOnce(
        client,
        ctx.orgId,
        input.poId,
        sentEventId(input.poId),
        "sent",
        "Sent to supplier.",
      );
      return { outcome: "already_sent" };
    }

    // Only an order already approved by the approve tool (which recorded approved_by and
    // approved_at) can be marked sent. An order still pending approval must be approved
    // through the confirmed manager tool first; this Workflow step never approves it.
    if (row.status !== "approved") {
      return { outcome: "invalid_state", status: row.status };
    }

    await client.query(
      `UPDATE public.purchase_orders
       SET status = 'sent', sent_at = COALESCE(sent_at, now()), updated_at = now()
       WHERE org_id = $1 AND id = $2`,
      [ctx.orgId, input.poId],
    );
    await addEventOnce(
      client,
      ctx.orgId,
      input.poId,
      sentEventId(input.poId),
      "sent",
      "Sent to supplier.",
    );
    return { outcome: "sent" };
  });
}

export async function getPurchaseOrderStatus(
  ctx: TenantContext,
  poId: string,
): Promise<PurchaseOrderStatus | null> {
  return forTenant(ctx, async (client) => {
    const result = await client.query<{ status: PurchaseOrderStatus }>(
      `SELECT status
       FROM public.purchase_orders
       WHERE org_id = $1 AND id = $2`,
      [ctx.orgId, poId],
    );
    return result.rows[0]?.status ?? null;
  });
}

export type ReminderOutcome =
  | { outcome: "recorded" }
  | { outcome: "delivered" }
  | { outcome: "cancelled" }
  | { outcome: "not_found" }
  | { outcome: "not_sent"; status: PurchaseOrderStatus };

// Records one reminder cycle's timeline entry. The last cycle is worded as overdue. Safe to
// run twice: the deterministic event id means a replay finds the entry and adds nothing.
export async function recordDeliveryReminder(
  ctx: TenantContext,
  input: { poId: string; cycle: number },
): Promise<ReminderOutcome> {
  return forTenant(ctx, async (client) => {
    const result = await client.query<{ status: PurchaseOrderStatus }>(
      `SELECT status
       FROM public.purchase_orders
       WHERE org_id = $1 AND id = $2
       FOR UPDATE`,
      [ctx.orgId, input.poId],
    );
    const row = result.rows[0];
    if (!row) return { outcome: "not_found" };
    if (row.status === "cancelled") return { outcome: "cancelled" };
    if (row.status === "received") return { outcome: "delivered" };
    if (row.status !== "sent" && row.status !== "partially_received") {
      return { outcome: "not_sent", status: row.status };
    }

    const cycle = Math.min(Math.max(Math.trunc(input.cycle), 1), REMINDER_CYCLES);
    const detail =
      cycle >= REMINDER_CYCLES
        ? `Overdue: delivery has not been received within the ${DELIVERY_WINDOW_DAYS}-day window.`
        : `Delivery reminder: still waiting for delivery (day ${cycle * REMINDER_INTERVAL_DAYS} of ${DELIVERY_WINDOW_DAYS}).`;
    await addEventOnce(
      client,
      ctx.orgId,
      input.poId,
      reminderEventId(input.poId, cycle),
      "reminder",
      detail,
    );
    return { outcome: "recorded" };
  });
}
