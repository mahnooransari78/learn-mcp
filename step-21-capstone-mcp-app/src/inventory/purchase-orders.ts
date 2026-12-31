import type { Client } from "pg";
import { forTenant, type TenantContext } from "../db/tenant";
import { decodeCursor, encodeCursor } from "./cursor";
import type {
  PurchaseOrderDetail,
  PurchaseOrderEvent,
  PurchaseOrderEventType,
  PurchaseOrderItem,
  PurchaseOrderStatus,
  PurchaseOrderSummary,
  SupplierRef,
} from "./schemas";
import {
  InventoryError,
  newId,
  roundMoney,
  toIso,
  toNumber,
} from "./util";

// Purchase orders and their lines/timeline. A purchase order belongs to one company and one
// supplier in that company; its lines only reference products from that supplier in the
// same company (the composite foreign keys make a cross-company reference impossible).

type PurchaseOrderHeaderRow = {
  id: string;
  po_number: string;
  status: PurchaseOrderStatus;
  requested_by: string;
  approved_by: string | null;
  approved_at: Date | string | null;
  sent_at: Date | string | null;
  workflow_instance_id: string | null;
  expected_delivery_date: string | null;
  notes: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  supplier_id: string;
  supplier_name: string;
  contact_email: string | null;
  contact_phone: string | null;
  lead_time_days: number;
  payment_terms: string | null;
};

type PurchaseOrderItemRow = {
  line_no: number;
  product_id: string;
  sku: string;
  product_name: string;
  quantity: number;
  unit_cost: string;
  received_quantity: number;
  line_total: string;
};

type PurchaseOrderEventRow = {
  seq: number;
  type: PurchaseOrderEventType;
  detail: string | null;
  created_at: Date | string;
};

async function readPurchaseOrder(
  client: Client,
  orgId: string,
  poId: string,
): Promise<PurchaseOrderDetail | null> {
  const headerResult = await client.query<PurchaseOrderHeaderRow>(
    `SELECT po.id, po.po_number, po.status, po.requested_by, po.approved_by,
            po.approved_at, po.sent_at, po.workflow_instance_id,
            po.expected_delivery_date::text AS expected_delivery_date,
            po.notes, po.created_at, po.updated_at,
            s.id AS supplier_id, s.name AS supplier_name, s.contact_email,
            s.contact_phone, s.lead_time_days, s.payment_terms
     FROM public.purchase_orders po
     JOIN public.suppliers s ON s.org_id = po.org_id AND s.id = po.supplier_id
     WHERE po.org_id = $1 AND po.id = $2`,
    [orgId, poId],
  );
  const header = headerResult.rows[0];
  if (!header) return null;

  const itemsResult = await client.query<PurchaseOrderItemRow>(
    `SELECT i.line_no, i.product_id, p.sku, p.name AS product_name,
            i.quantity, i.unit_cost::text AS unit_cost, i.received_quantity,
            ROUND(i.quantity * i.unit_cost, 2)::text AS line_total
     FROM public.purchase_order_items i
     JOIN public.products p ON p.org_id = i.org_id AND p.id = i.product_id
     WHERE i.org_id = $1 AND i.po_id = $2
     ORDER BY i.line_no`,
    [orgId, poId],
  );
  const eventsResult = await client.query<PurchaseOrderEventRow>(
    `SELECT seq, type, detail, created_at
     FROM public.purchase_order_events
     WHERE org_id = $1 AND po_id = $2
     ORDER BY seq`,
    [orgId, poId],
  );

  const items: PurchaseOrderItem[] = itemsResult.rows.map((row) => ({
    line_no: Number(row.line_no),
    product_id: row.product_id,
    sku: row.sku,
    product_name: row.product_name,
    quantity: Number(row.quantity),
    unit_cost: toNumber(row.unit_cost),
    received_quantity: Number(row.received_quantity),
    line_total: toNumber(row.line_total),
  }));
  const events: PurchaseOrderEvent[] = eventsResult.rows.map((row) => ({
    seq: Number(row.seq),
    type: row.type,
    detail: row.detail,
    created_at: toIso(row.created_at),
  }));
  const supplier: SupplierRef = {
    id: header.supplier_id,
    name: header.supplier_name,
    contact_email: header.contact_email,
    contact_phone: header.contact_phone,
    lead_time_days: Number(header.lead_time_days),
    payment_terms: header.payment_terms,
  };

  return {
    id: header.id,
    po_number: header.po_number,
    status: header.status,
    supplier,
    requested_by: header.requested_by,
    approved_by: header.approved_by,
    approved_at: header.approved_at ? toIso(header.approved_at) : null,
    sent_at: header.sent_at ? toIso(header.sent_at) : null,
    workflow_instance_id: header.workflow_instance_id,
    expected_delivery_date: header.expected_delivery_date,
    notes: header.notes,
    created_at: toIso(header.created_at),
    updated_at: toIso(header.updated_at),
    items,
    total_quantity: items.reduce((sum, item) => sum + item.quantity, 0),
    total_received_quantity: items.reduce((sum, item) => sum + item.received_quantity, 0),
    total: roundMoney(items.reduce((sum, item) => sum + item.line_total, 0)),
    events,
  };
}

async function addEvent(
  client: Client,
  orgId: string,
  poId: string,
  type: PurchaseOrderEventType,
  detail: string | null,
): Promise<void> {
  const seqResult = await client.query<{ seq: number }>(
    `SELECT COALESCE(MAX(seq), 0)::int + 1 AS seq
     FROM public.purchase_order_events
     WHERE org_id = $1 AND po_id = $2`,
    [orgId, poId],
  );
  await client.query(
    `INSERT INTO public.purchase_order_events (org_id, id, po_id, seq, type, detail)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [orgId, newId("evt"), poId, Number(seqResult.rows[0]?.seq ?? 1), type, detail],
  );
}

const NOT_FOUND = "Purchase order not found in this company.";

export async function getPurchaseOrder(
  ctx: TenantContext,
  poId: string,
): Promise<PurchaseOrderDetail | null> {
  return forTenant(ctx, (client) => readPurchaseOrder(client, ctx.orgId, poId));
}

type PurchaseOrderSummaryRow = {
  id: string;
  po_number: string;
  status: PurchaseOrderStatus;
  supplier_id: string;
  supplier_name: string;
  requested_by: string;
  expected_delivery_date: string | null;
  created_at: Date | string;
  created_at_cursor: string;
  updated_at: Date | string;
  item_count: number;
  total_quantity: number;
  total: string;
};

export interface PurchaseOrderPage {
  purchaseOrders: PurchaseOrderSummary[];
  nextCursor: string | null;
}

export async function listPurchaseOrders(
  ctx: TenantContext,
  options: {
    status?: PurchaseOrderStatus;
    supplierId?: string;
    cursor?: string;
    limit: number;
  },
): Promise<PurchaseOrderPage> {
  const cursor = decodeCursor(options.cursor, ["created_at", "id"]);
  return forTenant(ctx, async (client) => {
    const result = await client.query<PurchaseOrderSummaryRow>(
      `SELECT po.id, po.po_number, po.status, po.supplier_id,
              s.name AS supplier_name, po.requested_by,
              po.expected_delivery_date::text AS expected_delivery_date,
              po.created_at, po.created_at::text AS created_at_cursor, po.updated_at,
              COALESCE(i.item_count, 0)::int AS item_count,
              COALESCE(i.total_quantity, 0)::int AS total_quantity,
              COALESCE(i.total, 0)::text AS total
       FROM public.purchase_orders po
       JOIN public.suppliers s ON s.org_id = po.org_id AND s.id = po.supplier_id
       LEFT JOIN (
         SELECT po_id, COUNT(*)::int AS item_count,
                SUM(quantity)::int AS total_quantity,
                ROUND(SUM(quantity * unit_cost), 2) AS total
         FROM public.purchase_order_items
         WHERE org_id = $1
         GROUP BY po_id
       ) i ON i.po_id = po.id
       WHERE po.org_id = $1
         AND ($2::text IS NULL OR po.status = $2)
         AND ($3::text IS NULL OR po.supplier_id = $3)
         AND ($4::text IS NULL OR (po.created_at, po.id) < ($4::timestamptz, $5::text))
       ORDER BY po.created_at DESC, po.id DESC
       LIMIT $6`,
      [
        ctx.orgId,
        options.status ?? null,
        options.supplierId ?? null,
        cursor?.created_at ?? null,
        cursor?.id ?? null,
        options.limit + 1,
      ],
    );
    const hasMore = result.rows.length > options.limit;
    const rows = hasMore ? result.rows.slice(0, options.limit) : result.rows;
    const last = rows[rows.length - 1];
    return {
      purchaseOrders: rows.map((row) => ({
        id: row.id,
        po_number: row.po_number,
        status: row.status,
        supplier_id: row.supplier_id,
        supplier_name: row.supplier_name,
        requested_by: row.requested_by,
        expected_delivery_date: row.expected_delivery_date,
        created_at: toIso(row.created_at),
        updated_at: toIso(row.updated_at),
        item_count: Number(row.item_count),
        total_quantity: Number(row.total_quantity),
        total: toNumber(row.total),
      })),
      nextCursor:
        hasMore && last
          ? encodeCursor({ created_at: last.created_at_cursor, id: last.id })
          : null,
    };
  });
}

export interface NewPurchaseOrderItem {
  productId: string;
  quantity: number;
  unitCost?: number;
}

export interface NewPurchaseOrderInput {
  supplierId: string;
  items: NewPurchaseOrderItem[];
  expectedDeliveryDate?: string;
  notes?: string | null;
}

export interface ResolvedPurchaseOrderLine {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitCost: number;
}

export interface ResolvedPurchaseOrder {
  supplier: { id: string; name: string; leadTimeDays: number };
  lines: ResolvedPurchaseOrderLine[];
  total: number;
}

async function resolveNewPurchaseOrder(
  client: Client,
  orgId: string,
  input: NewPurchaseOrderInput,
): Promise<ResolvedPurchaseOrder> {
  const supplierResult = await client.query<{
    id: string;
    name: string;
    lead_time_days: number;
  }>(
    `SELECT id, name, lead_time_days
     FROM public.suppliers
     WHERE org_id = $1 AND id = $2`,
    [orgId, input.supplierId],
  );
  const supplier = supplierResult.rows[0];
  if (!supplier) {
    throw new InventoryError("supplier_not_found", "Supplier not found in this company.");
  }
  if (input.items.length === 0) {
    throw new InventoryError("invalid_po_items", "A purchase order needs at least one line.");
  }
  const uniqueIds = [...new Set(input.items.map((item) => item.productId))];
  if (uniqueIds.length !== input.items.length) {
    throw new InventoryError("invalid_po_items", "Each product can appear only once on a purchase order.");
  }

  const productsResult = await client.query<{
    id: string;
    sku: string;
    name: string;
    unit_cost: string;
    supplier_id: string;
    active: boolean;
  }>(
    `SELECT id, sku, name, unit_cost::text AS unit_cost, supplier_id, active
     FROM public.products
     WHERE org_id = $1 AND id = ANY($2::text[])`,
    [orgId, uniqueIds],
  );
  const byId = new Map(productsResult.rows.map((row) => [row.id, row]));
  if (byId.size !== uniqueIds.length) {
    throw new InventoryError(
      "invalid_po_items",
      "One or more items are not products in this company.",
    );
  }

  const lines: ResolvedPurchaseOrderLine[] = input.items.map((item) => {
    const product = byId.get(item.productId)!;
    if (!product.active || product.supplier_id !== input.supplierId) {
      throw new InventoryError(
        "invalid_po_items",
        "One or more items are not active products from that supplier.",
      );
    }
    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      quantity: item.quantity,
      unitCost: item.unitCost !== undefined ? item.unitCost : toNumber(product.unit_cost),
    };
  });

  return {
    supplier: {
      id: supplier.id,
      name: supplier.name,
      leadTimeDays: Number(supplier.lead_time_days),
    },
    lines,
    total: roundMoney(lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0)),
  };
}

export async function previewNewPurchaseOrder(
  ctx: TenantContext,
  input: NewPurchaseOrderInput,
): Promise<ResolvedPurchaseOrder> {
  return forTenant(ctx, (client) => resolveNewPurchaseOrder(client, ctx.orgId, input));
}

export async function createPurchaseOrder(
  ctx: TenantContext,
  input: NewPurchaseOrderInput,
  userId: string,
): Promise<PurchaseOrderDetail> {
  return forTenant(ctx, async (client) => {
    const resolved = await resolveNewPurchaseOrder(client, ctx.orgId, input);

    // Serialise PO number assignment per company inside this transaction so two people
    // creating a purchase order at the same time do not pick the same next number.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [ctx.orgId]);
    const numberResult = await client.query<{ next: number }>(
      `SELECT COALESCE(MAX(SUBSTRING(po_number FROM '^PO-([0-9]+)$')::int), 0) + 1 AS next
       FROM public.purchase_orders
       WHERE org_id = $1 AND po_number ~ '^PO-[0-9]+$'`,
      [ctx.orgId],
    );
    const nextNumber = Number(numberResult.rows[0]?.next ?? 1);
    const poNumber = `PO-${String(nextNumber).padStart(4, "0")}`;
    const poId = newId("po");

    await client.query(
      `INSERT INTO public.purchase_orders
         (org_id, id, po_number, supplier_id, status, requested_by,
          expected_delivery_date, notes)
       VALUES ($1, $2, $3, $4, 'draft', $5,
               COALESCE($6::date, CURRENT_DATE + $7::int), $8)`,
      [
        ctx.orgId,
        poId,
        poNumber,
        input.supplierId,
        userId,
        input.expectedDeliveryDate ?? null,
        resolved.supplier.leadTimeDays,
        input.notes ?? null,
      ],
    );

    for (const [index, line] of resolved.lines.entries()) {
      await client.query(
        `INSERT INTO public.purchase_order_items
           (org_id, po_id, line_no, product_id, quantity, unit_cost)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [ctx.orgId, poId, index + 1, line.productId, line.quantity, line.unitCost],
      );
    }

    const detail = await readPurchaseOrder(client, ctx.orgId, poId);
    if (!detail) throw new Error("Created purchase order could not be read back");
    return detail;
  });
}

export async function submitPurchaseOrder(
  ctx: TenantContext,
  poId: string,
  options?: { workflowInstanceId?: string },
): Promise<PurchaseOrderDetail> {
  return forTenant(ctx, async (client) => {
    const result = await client.query<{
      status: PurchaseOrderStatus;
      workflow_instance_id: string | null;
    }>(
      `SELECT status, workflow_instance_id
       FROM public.purchase_orders
       WHERE org_id = $1 AND id = $2
       FOR UPDATE`,
      [ctx.orgId, poId],
    );
    const row = result.rows[0];
    if (!row) throw new InventoryError("not_found", NOT_FOUND);
    if (row.status === "pending_approval") {
      // A retry may be repairing a missed workflow start: remember the deterministic run
      // id the first attempt chose, without touching any other state.
      if (options?.workflowInstanceId && row.workflow_instance_id === null) {
        await client.query(
          `UPDATE public.purchase_orders
           SET workflow_instance_id = $3, updated_at = now()
           WHERE org_id = $1 AND id = $2`,
          [ctx.orgId, poId, options.workflowInstanceId],
        );
      }
      const detail = await readPurchaseOrder(client, ctx.orgId, poId);
      if (!detail) throw new InventoryError("not_found", NOT_FOUND);
      return detail;
    }
    if (row.status !== "draft") {
      throw new InventoryError(
        "invalid_state",
        `Only draft purchase orders can be submitted (this purchase order is ${row.status}).`,
      );
    }

    await client.query(
      `UPDATE public.purchase_orders
       SET status = 'pending_approval',
           workflow_instance_id = COALESCE(workflow_instance_id, $3),
           updated_at = now()
       WHERE org_id = $1 AND id = $2`,
      [ctx.orgId, poId, options?.workflowInstanceId ?? null],
    );
    await addEvent(client, ctx.orgId, poId, "submitted", "Submitted for approval.");
    // The approval Workflow is started by the tool right after this transaction commits.
    const detail = await readPurchaseOrder(client, ctx.orgId, poId);
    if (!detail) throw new InventoryError("not_found", NOT_FOUND);
    return detail;
  });
}

export async function approvePurchaseOrder(
  ctx: TenantContext,
  poId: string,
  userId: string,
): Promise<PurchaseOrderDetail> {
  return forTenant(ctx, async (client) => {
    const result = await client.query<{ status: PurchaseOrderStatus }>(
      "SELECT status FROM public.purchase_orders WHERE org_id = $1 AND id = $2 FOR UPDATE",
      [ctx.orgId, poId],
    );
    const row = result.rows[0];
    if (!row) throw new InventoryError("not_found", NOT_FOUND);
    if (row.status === "approved") {
      const detail = await readPurchaseOrder(client, ctx.orgId, poId);
      if (!detail) throw new InventoryError("not_found", NOT_FOUND);
      return detail;
    }
    if (row.status !== "pending_approval") {
      throw new InventoryError(
        "invalid_state",
        `Only purchase orders pending approval can be approved (this purchase order is ${row.status}).`,
      );
    }

    await client.query(
      `UPDATE public.purchase_orders
       SET status = 'approved', approved_by = $3, approved_at = now(), updated_at = now()
       WHERE org_id = $1 AND id = $2`,
      [ctx.orgId, poId, userId],
    );
    await addEvent(client, ctx.orgId, poId, "approved", "Approved by a manager.");
    // The approval event is sent to the PO approval Workflow when the Workflows step is added.
    const detail = await readPurchaseOrder(client, ctx.orgId, poId);
    if (!detail) throw new InventoryError("not_found", NOT_FOUND);
    return detail;
  });
}

export async function cancelPurchaseOrder(
  ctx: TenantContext,
  poId: string,
): Promise<PurchaseOrderDetail> {
  return forTenant(ctx, async (client) => {
    const result = await client.query<{ status: PurchaseOrderStatus }>(
      "SELECT status FROM public.purchase_orders WHERE org_id = $1 AND id = $2 FOR UPDATE",
      [ctx.orgId, poId],
    );
    const row = result.rows[0];
    if (!row) throw new InventoryError("not_found", NOT_FOUND);
    if (row.status === "cancelled") {
      const detail = await readPurchaseOrder(client, ctx.orgId, poId);
      if (!detail) throw new InventoryError("not_found", NOT_FOUND);
      return detail;
    }
    if (row.status === "received") {
      throw new InventoryError("invalid_state", "Received purchase orders cannot be cancelled.");
    }

    await client.query(
      `UPDATE public.purchase_orders
       SET status = 'cancelled', updated_at = now()
       WHERE org_id = $1 AND id = $2`,
      [ctx.orgId, poId],
    );
    await addEvent(client, ctx.orgId, poId, "cancelled", "Cancelled.");
    // The PO approval Workflow is stopped from here when the Workflows step is added.
    const detail = await readPurchaseOrder(client, ctx.orgId, poId);
    if (!detail) throw new InventoryError("not_found", NOT_FOUND);
    return detail;
  });
}

export interface ReceiptLineInput {
  lineNo: number;
  quantity: number;
}

export interface ReceiptItem {
  line_no: number;
  product_id: string;
  quantity: number;
  received_quantity: number;
}

export type ReceiptCheck =
  | { ok: true; lines: Array<{ line_no: number; product_id: string; quantity: number }> }
  | { ok: false; message: string };

export function checkReceipts(items: ReceiptItem[], receipts: ReceiptLineInput[]): ReceiptCheck {
  if (receipts.length === 0) {
    return { ok: false, message: "At least one received line is required." };
  }
  const byLine = new Map(items.map((item) => [Number(item.line_no), item]));
  const seen = new Set<number>();
  const lines: Array<{ line_no: number; product_id: string; quantity: number }> = [];
  for (const receipt of receipts) {
    if (seen.has(receipt.lineNo)) {
      return {
        ok: false,
        message: `Line ${receipt.lineNo} appears more than once in the receipt.`,
      };
    }
    seen.add(receipt.lineNo);
    const item = byLine.get(receipt.lineNo);
    if (!item) {
      return {
        ok: false,
        message: `Line ${receipt.lineNo} is not on this purchase order.`,
      };
    }
    if (!Number.isInteger(receipt.quantity) || receipt.quantity <= 0) {
      return { ok: false, message: "Each received quantity must be a positive whole number." };
    }
    const remaining = Number(item.quantity) - Number(item.received_quantity);
    if (receipt.quantity > remaining) {
      return {
        ok: false,
        message:
          `Line ${receipt.lineNo} has only ${remaining} unit${remaining === 1 ? "" : "s"} ` +
          "left to receive.",
      };
    }
    lines.push({
      line_no: Number(item.line_no),
      product_id: item.product_id,
      quantity: receipt.quantity,
    });
  }
  return { ok: true, lines };
}

// Checks status and lines against a PO that was already read. The tool calls this before
// asking for confirmation; receivePurchaseOrder() calls it again inside the locked
// transaction, because another receipt may have arrived while the person was answering.
export function receiptProblem(
  status: PurchaseOrderStatus,
  items: ReceiptItem[],
  receipts: ReceiptLineInput[],
): { kind: "state" | "receipt"; message: string } | null {
  if (status === "received") {
    return { kind: "state", message: "This purchase order has already been fully received." };
  }
  if (status !== "sent" && status !== "partially_received") {
    return {
      kind: "state",
      message:
        "Only sent or partially received purchase orders can be received " +
        `(this purchase order is ${status}).`,
    };
  }
  const checked = checkReceipts(items, receipts);
  return checked.ok ? null : { kind: "receipt", message: checked.message };
}

export async function receivePurchaseOrder(
  ctx: TenantContext,
  poId: string,
  receipts: ReceiptLineInput[],
  userId: string,
): Promise<PurchaseOrderDetail> {
  return forTenant(ctx, async (client) => {
    const headerResult = await client.query<{
      po_number: string;
      status: PurchaseOrderStatus;
    }>(
      `SELECT po_number, status
       FROM public.purchase_orders
       WHERE org_id = $1 AND id = $2
       FOR UPDATE`,
      [ctx.orgId, poId],
    );
    const header = headerResult.rows[0];
    if (!header) throw new InventoryError("not_found", NOT_FOUND);

    const itemsResult = await client.query<ReceiptItem>(
      `SELECT line_no, product_id, quantity, received_quantity
       FROM public.purchase_order_items
       WHERE org_id = $1 AND po_id = $2
       ORDER BY line_no
       FOR UPDATE`,
      [ctx.orgId, poId],
    );
    const problem = receiptProblem(header.status, itemsResult.rows, receipts);
    if (problem) {
      throw new InventoryError(
        problem.kind === "state" ? "invalid_state" : "invalid_receipt",
        problem.message,
      );
    }
    const checked = checkReceipts(itemsResult.rows, receipts);
    if (!checked.ok) throw new InventoryError("invalid_receipt", checked.message);

    let receivedNow = 0;
    for (const line of checked.lines) {
      await client.query(
        `INSERT INTO public.stock_movements
           (org_id, id, product_id, quantity_delta, reason, purchase_order_id, note, created_by)
         VALUES ($1, $2, $3, $4, 'receipt', $5, $6, $7)`,
        [
          ctx.orgId,
          newId("mv"),
          line.product_id,
          line.quantity,
          poId,
          `Received on ${header.po_number}.`,
          userId,
        ],
      );
      await client.query(
        `UPDATE public.purchase_order_items
         SET received_quantity = received_quantity + $4
         WHERE org_id = $1 AND po_id = $2 AND line_no = $3`,
        [ctx.orgId, poId, line.line_no, line.quantity],
      );
      receivedNow += line.quantity;
    }

    const remainingResult = await client.query<{ remaining: number }>(
      `SELECT COUNT(*)::int AS remaining
       FROM public.purchase_order_items
       WHERE org_id = $1 AND po_id = $2 AND received_quantity < quantity`,
      [ctx.orgId, poId],
    );
    const fullyReceived = Number(remainingResult.rows[0]?.remaining ?? 0) === 0;
    await client.query(
      `UPDATE public.purchase_orders
       SET status = $3, updated_at = now()
       WHERE org_id = $1 AND id = $2`,
      [ctx.orgId, poId, fullyReceived ? "received" : "partially_received"],
    );
    await addEvent(
      client,
      ctx.orgId,
      poId,
      "delivery_received",
      fullyReceived
        ? "All lines received."
        : `Partial delivery received (${receivedNow} unit${receivedNow === 1 ? "" : "s"}).`,
    );
    // A full receipt ends the delivery wait in the Workflow when the Workflows step is added.

    const detail = await readPurchaseOrder(client, ctx.orgId, poId);
    if (!detail) throw new InventoryError("not_found", NOT_FOUND);
    return detail;
  });
}
