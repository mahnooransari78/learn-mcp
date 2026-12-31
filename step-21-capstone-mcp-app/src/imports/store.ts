// Neon writes and lookups for the producer side of stock imports.
//
// The import row and its unsent batch payloads are created in one tenant transaction before
// any queue message is sent. If this commit fails, the tool reports an error and queues
// nothing. After each queue send succeeds, the batches in that send are marked sent, so a
// later resume can re-send only the batches that were never queued. Every statement goes
// through forTenant, so row-level security sees the verified company and cannot be bypassed
// by a message body or a tool argument.

import type { TenantContext } from "../db/tenant";
import { forTenant } from "../db/tenant";
import type { ImportKind, ParsedImportRow } from "./csv";
import type { StockImportBatch } from "./messages";
import type { ImportStatus } from "./types";

export interface CreateImportInput {
  importId: string;
  kind: ImportKind;
  fileName: string;
  totalRows: number;
  userId: string;
  // The packed queue batches for this import. A test that seeds an import directly can
  // omit them; start_stock_import always supplies them.
  batches?: StockImportBatch[];
}

export async function createImport(ctx: TenantContext, input: CreateImportInput): Promise<void> {
  await forTenant(ctx, async (client) => {
    await client.query(
      `INSERT INTO public.imports
         (org_id, id, kind, status, file_name, total_rows, created_by)
       VALUES ($1, $2, $3, 'queued', $4, $5::int, $6)`,
      [
        ctx.orgId,
        input.importId,
        input.kind,
        input.fileName,
        input.totalRows,
        input.userId,
      ],
    );

    for (const batch of input.batches ?? []) {
      await client.query(
        `INSERT INTO public.import_batches
           (org_id, import_id, ordinal, row_from, row_to, rows)
         VALUES ($1, $2, $3::int, $4::int, $5::int, $6::jsonb)`,
        [
          ctx.orgId,
          input.importId,
          batch.ordinal,
          batch.rowFrom,
          batch.rowTo,
          JSON.stringify(batch.rows),
        ],
      );
    }
  });
}

// Marks the batches in one successful send. The ownership predicate and RLS keep this
// scoped to the caller's own import.
export async function markBatchesSent(
  ctx: TenantContext,
  importId: string,
  userId: string,
  ordinals: number[],
): Promise<void> {
  if (ordinals.length === 0) return;
  await forTenant(ctx, async (client) => {
    await client.query(
      `UPDATE public.import_batches AS b
       SET sent_at = NOW()
       WHERE b.org_id = $1 AND b.import_id = $2
         AND b.ordinal = ANY($3::int[])
         AND b.sent_at IS NULL
         AND EXISTS (
           SELECT 1
           FROM public.imports AS i
           WHERE i.org_id = $1 AND i.id = $2 AND i.created_by = $4
         )`,
      [ctx.orgId, importId, ordinals, userId],
    );
  });
}

// Called only when sending to the queue fails partway. The import row already exists, so the
// user can still check it. Unless every row was already applied, the status says
// queue_failed because at least one batch is still unsent.
export async function markQueueFailed(
  ctx: TenantContext,
  importId: string,
  userId: string,
): Promise<void> {
  await forTenant(ctx, async (client) => {
    await client.query(
      `UPDATE public.imports
       SET status = CASE
             WHEN processed_rows + failed_rows >= total_rows THEN 'complete'
             ELSE 'queue_failed'
           END,
           updated_at = NOW()
       WHERE org_id = $1 AND id = $2 AND created_by = $3`,
      [ctx.orgId, importId, userId],
    );
  });
}

// Clears queue_failed after resume has queued the remaining batches. Rows already applied
// leave the import running; otherwise it is queued again.
export async function markResumed(
  ctx: TenantContext,
  importId: string,
  userId: string,
): Promise<void> {
  await forTenant(ctx, async (client) => {
    await client.query(
      `UPDATE public.imports
       SET status = CASE
             WHEN processed_rows + failed_rows >= total_rows THEN 'complete'
             WHEN processed_rows + failed_rows > 0 THEN 'running'
             ELSE 'queued'
           END,
           updated_at = NOW()
       WHERE org_id = $1 AND id = $2 AND created_by = $3 AND status = 'queue_failed'`,
      [ctx.orgId, importId, userId],
    );
  });
}

export interface ImportResumeState {
  kind: ImportKind;
  status: ImportStatus;
  totalRows: number;
  processedRows: number;
  failedRows: number;
  totalBatches: number;
  sentBatches: number;
  unsent: StockImportBatch[];
}

interface ResumeHeader {
  kind: ImportKind;
  status: ImportStatus;
  total_rows: number;
  processed_rows: number;
  failed_rows: number;
}

interface UnsentBatchRow {
  ordinal: number;
  row_from: number;
  row_to: number;
  rows: string;
}

// Returns null when the import does not belong to this company and user, so resume gives
// the same answer for an unknown id, another company's import and another user's import.
export async function getImportResumeState(
  ctx: TenantContext,
  importId: string,
  userId: string,
): Promise<ImportResumeState | null> {
  return forTenant(ctx, async (client) => {
    const header = (
      await client.query<ResumeHeader>(
        `SELECT kind, status, total_rows, processed_rows, failed_rows
         FROM public.imports
         WHERE org_id = $1 AND id = $2 AND created_by = $3`,
        [ctx.orgId, importId, userId],
      )
    ).rows[0];
    if (!header) return null;

    const counts = (
      await client.query<{ total: number; sent: number }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE sent_at IS NOT NULL)::int AS sent
         FROM public.import_batches
         WHERE org_id = $1 AND import_id = $2`,
        [ctx.orgId, importId],
      )
    ).rows[0];

    const unsentRows = (
      await client.query<UnsentBatchRow>(
        `SELECT ordinal, row_from, row_to, rows::text AS rows
         FROM public.import_batches
         WHERE org_id = $1 AND import_id = $2 AND sent_at IS NULL
         ORDER BY ordinal`,
        [ctx.orgId, importId],
      )
    ).rows;

    const unsent: StockImportBatch[] = unsentRows.map((row) => {
      const parsed: unknown = JSON.parse(row.rows);
      if (!Array.isArray(parsed)) {
        throw new Error("Stored import batch rows must be an array.");
      }
      return {
        ordinal: Number(row.ordinal),
        rowFrom: Number(row.row_from),
        rowTo: Number(row.row_to),
        rows: parsed as ParsedImportRow[],
      };
    });

    return {
      kind: header.kind,
      status: header.status,
      totalRows: Number(header.total_rows),
      processedRows: Number(header.processed_rows),
      failedRows: Number(header.failed_rows),
      totalBatches: Number(counts?.total ?? 0),
      sentBatches: Number(counts?.sent ?? 0),
      unsent,
    };
  });
}
