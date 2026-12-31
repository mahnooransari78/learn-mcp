// The consumer's database work: apply one queue message to Neon.
//
// Everything for one message happens in ONE tenant transaction, so a message either leaves
// the import, its row ledger and the business rows consistent or changes nothing. The
// imports row is locked for the transaction, so messages for the same import run one at a
// time. Each processed row is recorded in import_rows keyed by
// (org_id, import_id, row_number); a redelivered message finds those rows and skips them,
// and every side effect is committed together with its import_rows row.
//
// Per-row problems (unknown SKU, invalid cost or count) are recorded as failed rows and do
// NOT fail the message. A database transport error is thrown instead so the queue retries.

import { forTenant, type TenantContext } from "../db/tenant";
import type { ImportKind, ParsedImportRow } from "./csv";
import type { StockImportBatchMessage } from "./messages";
import type { ImportStatus } from "./types";

export interface ApplyOutcome {
  // "missing" and "mismatch" are permanent: the message names an import that is not this
  // company's, not this user's, or does not match the kind it claims.
  importStatus: ImportStatus | "missing" | "mismatch";
  applied: number;
  failed: number;
  skipped: number;
}

interface ImportHeader {
  kind: ImportKind;
  status: ImportStatus;
  created_by: string;
}

interface RowFailure {
  row_number: number;
  error: string;
  raw_row: string;
}

interface AppliedRow {
  row_number: number;
  raw_row: string;
}

interface Candidate {
  row: ParsedImportRow;
  sku: string;
  unitCost: string | null;
  countedQuantity: number | null;
}

const encoder = new TextEncoder();
const MAX_REASON_LENGTH = 500;
const SKU_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const MAX_UNIT_COST = 100_000;
const MAX_COUNTED_QUANTITY = 1_000_000;

function safeReason(message: string): string {
  return message.length > MAX_REASON_LENGTH
    ? `${message.slice(0, MAX_REASON_LENGTH - 3)}...`
    : message;
}

function parseUnitCost(value: string): string | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > MAX_UNIT_COST) return null;
  return value;
}

function parseCountedQuantity(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > MAX_COUNTED_QUANTITY) {
    return null;
  }
  return number;
}

// A deterministic movement id for a stock-count import row. Combined with the import_rows
// key and the single transaction, a retried delivery can never create a second movement.
async function movementIdFor(orgId: string, importId: string, rowNumber: number): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      encoder.encode(`stock-count:${orgId}:${importId}:${rowNumber}`),
    ),
  );
  const hex = Array.from(digest.slice(0, 16), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `mv_imp_${hex}`;
}

async function refreshImport(
  client: Parameters<Parameters<typeof forTenant>[1]>[0],
  orgId: string,
  importId: string,
): Promise<ImportStatus | null> {
  const result = await client.query<{ status: ImportStatus }>(
    `WITH counts AS (
       SELECT COUNT(*) FILTER (WHERE status = 'applied')::int AS processed,
              COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
       FROM public.import_rows
       WHERE org_id = $1 AND import_id = $2
     )
     UPDATE public.imports AS i
     SET processed_rows = counts.processed,
         failed_rows = counts.failed,
         status = CASE
           WHEN counts.processed + counts.failed >= i.total_rows THEN 'complete'
           WHEN i.status = 'queue_failed' THEN 'queue_failed'
           ELSE 'running'
         END,
         updated_at = NOW()
     FROM counts
     WHERE i.org_id = $1 AND i.id = $2
     RETURNING i.status`,
    [orgId, importId],
  );
  return result.rows[0]?.status ?? null;
}

function insertRows(
  client: Parameters<Parameters<typeof forTenant>[1]>[0],
  orgId: string,
  importId: string,
  rows: Array<{
    row_number: number;
    status: "applied" | "failed";
    error: string | null;
    raw_row: string;
  }>,
) {
  if (rows.length === 0) return Promise.resolve();
  return client.query(
    `INSERT INTO public.import_rows
       (org_id, import_id, row_number, status, error, raw_row, applied_at)
     SELECT $1, $2, x.row_number, x.status, x.error, x.raw_row,
            CASE WHEN x.status = 'applied' THEN NOW() ELSE NULL END
     FROM jsonb_to_recordset($3::jsonb)
       AS x(row_number int, status text, error text, raw_row text)
     ON CONFLICT (org_id, import_id, row_number) DO NOTHING`,
    [orgId, importId, JSON.stringify(rows)],
  );
}

function markApplied(rows: AppliedRow[], row: ParsedImportRow): void {
  rows.push({ row_number: row.rowNumber, raw_row: row.rawRow });
}

function failRow(failures: RowFailure[], row: ParsedImportRow, error: string): void {
  failures.push({
    row_number: row.rowNumber,
    error: safeReason(error),
    raw_row: row.rawRow,
  });
}

// Records failed rows for a batch whose starter is no longer a member (or no longer has the
// role the import kind needs). The rows are reported through get_import_status instead of
// being retried forever, and the message is acknowledged.
export async function failStockImportBatch(
  ctx: TenantContext,
  message: StockImportBatchMessage,
  reason: string,
): Promise<ApplyOutcome> {
  if (message.tenant.orgId !== ctx.orgId) {
    throw new Error("Stock import message tenant does not match the resolved tenant.");
  }
  const failureReason = safeReason(reason);
  return forTenant(ctx, async (client) => {
    const header = (
      await client.query<ImportHeader>(
        `SELECT kind, status, created_by
         FROM public.imports
         WHERE org_id = $1 AND id = $2
         FOR UPDATE`,
        [ctx.orgId, message.importId],
      )
    ).rows[0];
    const skippedAll = { applied: 0, failed: 0, skipped: message.batch.rows.length };
    if (!header) return { importStatus: "missing", ...skippedAll };
    if (header.created_by !== message.tenant.userId || header.kind !== message.importKind) {
      return { importStatus: "mismatch", ...skippedAll };
    }

    const rowNumbers = message.batch.rows.map((row) => row.rowNumber);
    const existingRows = (
      await client.query<{ row_number: number }>(
        `SELECT row_number
         FROM public.import_rows
         WHERE org_id = $1 AND import_id = $2 AND row_number = ANY($3::int[])`,
        [ctx.orgId, message.importId, rowNumbers],
      )
    ).rows;
    const existing = new Set(existingRows.map((row) => row.row_number));
    const seen = new Set<number>();
    const rows: Array<{
      row_number: number;
      status: "failed";
      error: string;
      raw_row: string;
    }> = [];
    for (const row of message.batch.rows) {
      if (existing.has(row.rowNumber) || seen.has(row.rowNumber)) continue;
      seen.add(row.rowNumber);
      rows.push({
        row_number: row.rowNumber,
        status: "failed",
        error: failureReason,
        raw_row: row.rawRow,
      });
    }

    await insertRows(client, ctx.orgId, message.importId, rows);
    const status = await refreshImport(client, ctx.orgId, message.importId);
    return {
      importStatus: status ?? header.status,
      applied: 0,
      failed: rows.length,
      skipped: message.batch.rows.length - rows.length,
    };
  });
}

export async function applyStockImportBatch(
  ctx: TenantContext,
  message: StockImportBatchMessage,
): Promise<ApplyOutcome> {
  if (message.tenant.orgId !== ctx.orgId) {
    // The queue handler builds ctx from the same envelope, so this is a programming error.
    // Refuse rather than write into a company the caller did not route to.
    throw new Error("Stock import message tenant does not match the resolved tenant.");
  }

  const { tenant, importId, importKind, batch } = message;

  return forTenant(ctx, async (client) => {
    // Lock the import for the length of this transaction. Messages for the same import then
    // run one at a time, and the counters are never computed from a half-finished batch.
    const header = (
      await client.query<ImportHeader>(
        `SELECT kind, status, created_by
         FROM public.imports
         WHERE org_id = $1 AND id = $2
         FOR UPDATE`,
        [ctx.orgId, importId],
      )
    ).rows[0];

    const skippedAll = { applied: 0, failed: 0, skipped: batch.rows.length };
    if (!header) return { importStatus: "missing", ...skippedAll };
    if (header.created_by !== tenant.userId || header.kind !== importKind) {
      // The envelope names a different user, or the message claims a different kind from
      // the import. Do not touch the ledger; this message is not trustworthy.
      return { importStatus: "mismatch", ...skippedAll };
    }

    const rowNumbers = batch.rows.map((row) => row.rowNumber);
    const existingRows = (
      await client.query<{ row_number: number }>(
        `SELECT row_number
         FROM public.import_rows
         WHERE org_id = $1 AND import_id = $2 AND row_number = ANY($3::int[])`,
        [ctx.orgId, importId, rowNumbers],
      )
    ).rows;
    const existing = new Set(existingRows.map((row) => row.row_number));

    const seen = new Set<number>();
    const pendingRows: ParsedImportRow[] = [];
    for (const row of batch.rows) {
      if (existing.has(row.rowNumber) || seen.has(row.rowNumber)) continue;
      seen.add(row.rowNumber);
      pendingRows.push(row);
    }
    const skipped = batch.rows.length - pendingRows.length;
    if (pendingRows.length === 0) {
      return { importStatus: header.status, applied: 0, failed: 0, skipped };
    }

    const failures: RowFailure[] = [];
    const candidates: Candidate[] = [];
    for (const row of pendingRows) {
      if (!SKU_PATTERN.test(row.sku)) {
        failRow(
          failures,
          row,
          "sku must be 1 to 64 letters, digits, '.', '_' or '-'.",
        );
        continue;
      }
      if (header.kind === "supplier_price_list") {
        const unitCost = parseUnitCost(row.value);
        if (unitCost === null) {
          failRow(
            failures,
            row,
            "unit_cost must be a non-negative amount with at most 2 decimal places (for example 12.50).",
          );
          continue;
        }
        candidates.push({ row, sku: row.sku, unitCost, countedQuantity: null });
      } else {
        const countedQuantity = parseCountedQuantity(row.value);
        if (countedQuantity === null) {
          failRow(
            failures,
            row,
            "counted_quantity must be a whole number from 0 to 1,000,000.",
          );
          continue;
        }
        candidates.push({ row, sku: row.sku, unitCost: null, countedQuantity });
      }
    }

    const skus = [...new Set(candidates.map((candidate) => candidate.sku))];
    const products = new Map<string, string>();
    if (skus.length > 0) {
      // Locking the product rows keeps two concurrent stock counts on the same product from
      // both computing their delta from the same stale on-hand value.
      const productRows = (
        await client.query<{ id: string; sku: string }>(
          `SELECT id, sku
           FROM public.products
           WHERE org_id = $1 AND sku = ANY($2::text[])
           ORDER BY id
           FOR UPDATE`,
          [ctx.orgId, skus],
        )
      ).rows;
      for (const product of productRows) products.set(product.sku, product.id);
    }

    const appliedRows: AppliedRow[] = [];
    const known: Array<Candidate & { productId: string }> = [];
    for (const candidate of candidates) {
      const productId = products.get(candidate.sku);
      if (!productId) {
        failRow(
          failures,
          candidate.row,
          `No product with SKU "${candidate.sku}" in this company.`,
        );
        continue;
      }
      known.push({ ...candidate, productId });
    }

    if (header.kind === "supplier_price_list" && known.length > 0) {
      // Apply the last row for a repeated SKU in this batch; every candidate is recorded as
      // applied because the batch has applied cleanly.
      const latest = new Map<string, string>();
      for (const candidate of known) {
        if (candidate.unitCost !== null) latest.set(candidate.sku, candidate.unitCost);
      }
      await client.query(
        `UPDATE public.products AS p
         SET unit_cost = x.unit_cost::numeric,
             updated_at = NOW()
         FROM jsonb_to_recordset($2::jsonb) AS x(sku text, unit_cost text)
         WHERE p.org_id = $1 AND p.sku = x.sku`,
        [
          ctx.orgId,
          JSON.stringify(
            [...latest.entries()].map(([sku, unit_cost]) => ({ sku, unit_cost })),
          ),
        ],
      );
      for (const candidate of known) markApplied(appliedRows, candidate.row);
    }

    if (header.kind === "stock_count" && known.length > 0) {
      const productIds = [...new Set(known.map((candidate) => candidate.productId))];
      const currentRows = (
        await client.query<{ product_id: string; on_hand: number }>(
          `SELECT product_id, SUM(quantity_delta)::int AS on_hand
           FROM public.stock_movements
           WHERE org_id = $1 AND product_id = ANY($2::text[])
           GROUP BY product_id`,
          [ctx.orgId, productIds],
        )
      ).rows;
      const onHand = new Map<string, number>();
      for (const current of currentRows) {
        onHand.set(current.product_id, Number(current.on_hand));
      }

      const movements: Array<{
        id: string;
        product_id: string;
        quantity_delta: number;
        note: string;
      }> = [];
      for (const candidate of known) {
        const before = onHand.get(candidate.productId) ?? 0;
        const target = candidate.countedQuantity ?? 0;
        const delta = target - before;
        onHand.set(candidate.productId, target);
        if (delta !== 0) {
          movements.push({
            id: await movementIdFor(ctx.orgId, importId, candidate.row.rowNumber),
            product_id: candidate.productId,
            quantity_delta: delta,
            note: `Stock count import ${importId} row ${candidate.row.rowNumber}.`,
          });
        }
        markApplied(appliedRows, candidate.row);
      }

      if (movements.length > 0) {
        await client.query(
          `INSERT INTO public.stock_movements
             (org_id, id, product_id, quantity_delta, reason, note, created_by)
           SELECT $1, x.id, x.product_id, x.quantity_delta, 'count', x.note, $2
           FROM jsonb_to_recordset($3::jsonb)
             AS x(id text, product_id text, quantity_delta int, note text)
           ON CONFLICT (org_id, id) DO NOTHING`,
          [ctx.orgId, tenant.userId, JSON.stringify(movements)],
        );
      }
    }

    const rowRecords: Array<{
      row_number: number;
      status: "applied" | "failed";
      error: string | null;
      raw_row: string;
    }> = [
      ...appliedRows.map((row) => ({
        row_number: row.row_number,
        status: "applied" as const,
        error: null,
        raw_row: row.raw_row,
      })),
      ...failures.map((failure) => ({
        row_number: failure.row_number,
        status: "failed" as const,
        error: failure.error,
        raw_row: failure.raw_row,
      })),
    ];
    await insertRows(client, ctx.orgId, importId, rowRecords);
    const status = await refreshImport(client, ctx.orgId, importId);

    return {
      importStatus: status ?? header.status,
      applied: appliedRows.length,
      failed: failures.length,
      skipped,
    };
  });
}
