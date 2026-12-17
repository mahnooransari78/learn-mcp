// Read side of a bulk import, for get_import_status.
//
// The tool answers from the import ledger the consumer updates. It only ever looks at the
// caller's own imports: the query filters on the verified company AND the verified user,
// so another admin in the same company cannot see an import they did not start.
//
// The response is capped: at most MAX_FAILURES failed orders are returned, with a count of
// the rest. A 1,000-row import with every row wrong must not put 1,000 error strings into
// the model's context.

import { forTenant, type TenantContext } from "../db/tenant";
import type { ImportStatus } from "./apply";

export const MAX_FAILURES_SHOWN = 10;

export interface ImportFailure {
  row_number: number;
  source_ref: string;
  reason: string;
}

export interface ImportStatusReport {
  import_id: string;
  status: ImportStatus;
  finished: boolean;
  total_rows: number;
  rows_done: number;
  rows_failed: number;
  rows_pending: number;
  total_orders: number;
  failures: ImportFailure[];
  more_failures: number;
  reason: string | null;
}

interface HeaderRow {
  import_id: string;
  status: ImportStatus;
  total_rows: number;
  total_orders: number;
  reason: string | null;
}

interface CountRow {
  rows_done: number;
  rows_failed: number;
  rows_pending: number;
  orders_failed: number;
}

// Returns null when the import does not exist for this company and user. The tool turns
// that into the same message whether the id is unknown, another company's, or another
// user's, so it never confirms that someone else's import exists (book lesson 19.10).
export async function getImportStatus(
  ctx: TenantContext,
  userId: string,
  importId: string,
): Promise<ImportStatusReport | null> {
  return forTenant(ctx, async (client) => {
    const header = (
      await client.query(
        `SELECT import_id::text AS import_id, status, total_rows, total_orders, reason
         FROM public.imports
         WHERE org_id = $1 AND user_id = $2 AND import_id = $3::uuid`,
        [ctx.orgId, userId, importId],
      )
    ).rows[0] as HeaderRow | undefined;
    if (!header) return null;

    // row_count is the number of CSV rows an order occupies, so these sums answer
    // "how many CSV rows are done/failed/waiting", matching the tool that queued them.
    const counts = (
      await client.query(
        `SELECT
           COALESCE(SUM(row_count) FILTER (WHERE status = 'done'), 0)::int AS rows_done,
           COALESCE(SUM(row_count) FILTER (WHERE status = 'failed'), 0)::int AS rows_failed,
           COALESCE(SUM(row_count) FILTER (WHERE status = 'pending'), 0)::int AS rows_pending,
           COUNT(*) FILTER (WHERE status = 'failed')::int AS orders_failed
         FROM public.import_rows
         WHERE org_id = $1 AND import_id = $2::uuid`,
        [ctx.orgId, importId],
      )
    ).rows[0] as CountRow;

    const failures = (
      await client.query(
        `SELECT row_number, source_ref, COALESCE(error, 'No reason was recorded.') AS reason
         FROM public.import_rows
         WHERE org_id = $1 AND import_id = $2::uuid AND status = 'failed'
         ORDER BY row_number
         LIMIT $3::int`,
        [ctx.orgId, importId, MAX_FAILURES_SHOWN],
      )
    ).rows as ImportFailure[];

    // A refused import is finished even though it saved nothing; so is one with no pending
    // rows left, which covers a queue_failed import whose queued batches all ran.
    const finished =
      header.status === "complete" || header.status === "refused" || counts.rows_pending === 0;

    return {
      import_id: header.import_id,
      status: header.status,
      finished,
      total_rows: header.total_rows,
      rows_done: counts.rows_done,
      rows_failed: counts.rows_failed,
      rows_pending: counts.rows_pending,
      total_orders: header.total_orders,
      failures,
      more_failures: Math.max(0, counts.orders_failed - failures.length),
      reason: header.reason,
    };
  });
}
