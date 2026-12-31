// Read side of a CSV stock import, for get_import_status.
//
// The tool answers from the import and its row ledger. It only ever looks at the caller's
// own imports: the query filters on the verified company AND the verified user, so another
// manager in the same company cannot see an import they did not start.
//
// Failed rows are paginated with the same keyset cursor as the other inventory lists, so a
// large import with many bad rows never puts every error string into the model's context.

import { forTenant, type TenantContext } from "../db/tenant";
import { InvalidCursorError, decodeCursor, encodeCursor } from "../inventory/cursor";
import type { ImportKind } from "./csv";
import type { ImportStatus } from "./types";

export interface ImportFailure {
  row_number: number;
  raw_row: string;
  reason: string;
}

export interface ImportStatusReport {
  import_id: string;
  kind: ImportKind;
  status: ImportStatus;
  finished: boolean;
  file_name: string;
  total_rows: number;
  total_batches: number;
  batches_queued: number;
  batches_unsent: number;
  processed_rows: number;
  failed_rows: number;
  pending_rows: number;
  failures: ImportFailure[];
  next_cursor: string | null;
}

interface HeaderRow {
  id: string;
  kind: ImportKind;
  status: ImportStatus;
  file_name: string;
  total_rows: number;
  processed_rows: number;
  failed_rows: number;
}

interface FailureRow {
  row_number: number;
  raw_row: string;
  reason: string;
}

// Returns null when the import does not exist for this company and user. The tool turns
// that into the same message whether the id is unknown, another company's, or another
// user's, so it never confirms that someone else's import exists.
export async function getImportStatus(
  ctx: TenantContext,
  userId: string,
  importId: string,
  options: { cursor?: string; limit: number },
): Promise<ImportStatusReport | null> {
  const cursor = decodeCursor(options.cursor, ["row_number"]);
  let afterRow: number | null = null;
  if (cursor) {
    if (!/^\d+$/.test(cursor.row_number ?? "")) {
      throw new InvalidCursorError();
    }
    afterRow = Number(cursor.row_number);
    if (!Number.isSafeInteger(afterRow) || afterRow < 2) {
      throw new InvalidCursorError();
    }
  }

  return forTenant(ctx, async (client) => {
    const header = (
      await client.query<HeaderRow>(
        `SELECT id, kind, status, file_name, total_rows, processed_rows, failed_rows
         FROM public.imports
         WHERE org_id = $1 AND id = $2 AND created_by = $3`,
        [ctx.orgId, importId, userId],
      )
    ).rows[0];
    if (!header) return null;

    const batchCounts = (
      await client.query<{ total: number; sent: number }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE sent_at IS NOT NULL)::int AS sent
         FROM public.import_batches
         WHERE org_id = $1 AND import_id = $2`,
        [ctx.orgId, importId],
      )
    ).rows[0];

    const failureRows = (
      await client.query<FailureRow>(
        `SELECT row_number, raw_row, COALESCE(error, 'No reason was recorded.') AS reason
         FROM public.import_rows
         WHERE org_id = $1 AND import_id = $2 AND status = 'failed'
           AND ($3::int IS NULL OR row_number > $3)
         ORDER BY row_number
         LIMIT $4`,
        [ctx.orgId, importId, afterRow, options.limit + 1],
      )
    ).rows;
    const hasMore = failureRows.length > options.limit;
    const shown = hasMore ? failureRows.slice(0, options.limit) : failureRows;
    const last = shown[shown.length - 1];

    const totalRows = Number(header.total_rows);
    const processedRows = Number(header.processed_rows);
    const failedRows = Number(header.failed_rows);
    const pendingRows = Math.max(0, totalRows - processedRows - failedRows);
    const totalBatches = Number(batchCounts?.total ?? 0);
    const batchesQueued = Number(batchCounts?.sent ?? 0);
    const batchesUnsent = Math.max(0, totalBatches - batchesQueued);
    const finished =
      header.status === "complete" || processedRows + failedRows >= totalRows;

    // For imports created with stored batches, unsent batches mean the queue never
    // accepted everything yet, regardless of what the consumer has processed. A stale
    // queue_failed with every batch sent is read as queued/running based on progress.
    let status: ImportStatus = header.status;
    if (totalBatches > 0) {
      if (finished) {
        status = "complete";
      } else if (batchesUnsent > 0) {
        status = "queue_failed";
      } else if (header.status === "queue_failed") {
        status = processedRows + failedRows > 0 ? "running" : "queued";
      }
    }

    return {
      import_id: header.id,
      kind: header.kind,
      status,
      finished,
      file_name: header.file_name,
      total_rows: totalRows,
      total_batches: totalBatches,
      batches_queued: batchesQueued,
      batches_unsent: batchesUnsent,
      processed_rows: processedRows,
      failed_rows: failedRows,
      pending_rows: pendingRows,
      failures: shown.map((row) => ({
        row_number: Number(row.row_number),
        raw_row: row.raw_row,
        reason: row.reason,
      })),
      next_cursor:
        hasMore && last
          ? encodeCursor({ row_number: String(last.row_number) })
          : null,
    };
  });
}
