// Neon writes for the producer side of bulk imports.
//
// The import and its row ledger are created in ONE tenant transaction, before any
// message is sent. If this commit fails, the tool reports an error and queues nothing.
// Every statement goes through forTenant, so row-level security sees the verified
// company and cannot be bypassed by a message body or a tool argument.

import type { TenantContext } from "../db/tenant";
import { forTenant } from "../db/tenant";
import type { ParsedOrder } from "./csv";

export interface CreateImportInput {
  importId: string;
  userId: string;
  totalRows: number;
  totalOrders: number;
  orders: ParsedOrder[];
}

export async function createImport(ctx: TenantContext, input: CreateImportInput): Promise<void> {
  const rows = input.orders.map((order) => ({
    row_number: order.rowNumber,
    row_count: order.rowCount,
    source_ref: order.sourceRef,
  }));

  await forTenant(ctx, async (client) => {
    await client.query(
      `INSERT INTO public.imports (org_id, import_id, user_id, total_rows, total_orders)
       VALUES ($1, $2::uuid, $3, $4::int, $5::int)`,
      [ctx.orgId, input.importId, input.userId, input.totalRows, input.totalOrders],
    );

    // jsonb_to_recordset inserts the whole ledger in one round trip. The producer has
    // already rejected duplicate source_refs, so the unique constraint is a safety net.
    await client.query(
      `INSERT INTO public.import_rows (org_id, import_id, row_number, row_count, source_ref)
       SELECT $1, $2::uuid, x.row_number, x.row_count, x.source_ref
       FROM jsonb_to_recordset($3::jsonb) AS x(row_number int, row_count int, source_ref text)`,
      [ctx.orgId, input.importId, JSON.stringify(rows)],
    );
  });
}

// Called only when sending to the queue fails partway. The import row already exists,
// so the user can still see what happened. Pending rows stay pending: batches that
// were already sent may still import them.
export async function markQueueFailed(
  ctx: TenantContext,
  importId: string,
  userId: string,
  reason: string,
): Promise<void> {
  const safeReason = reason.slice(0, 500);

  await forTenant(ctx, async (client) => {
    await client.query(
      `UPDATE public.imports
       SET reason = $4,
           status = CASE WHEN status = 'queued' THEN 'queue_failed' ELSE status END,
           updated_at = NOW()
       WHERE org_id = $1 AND import_id = $2::uuid AND user_id = $3`,
      [ctx.orgId, importId, userId, safeReason],
    );
  });
}
