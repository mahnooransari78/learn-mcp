// The consumer's database work: apply one queue message to Neon.
//
// Everything for one message happens in ONE tenant transaction, so a message either
// leaves the import and its row ledger consistent or changes nothing. The order id is
// derived from the company, the import id and the CSV row number, which together are the
// import ledger's key. A retried message therefore computes the same order id, and the
// inserts use ON CONFLICT DO NOTHING, so at-least-once delivery cannot create a second
// order or a second set of lines.
//
// Per-row problems (an unknown customer or product, a source_ref already used by a
// hand-made order) are recorded on that row and do NOT fail the message: the rest of the
// batch still imports. A database transport error is thrown instead, so the queue
// retries the message.

import { forTenant, type TenantContext } from "../db/tenant";
import { isCalendarDate } from "../tools/date-range";
import type { OrderImportBatchMessage } from "./messages";

export type ImportStatus = "queued" | "running" | "complete" | "refused" | "queue_failed";

export interface ApplyOutcome {
  // "missing" and "mismatch" are permanent: the message names an import that is not this
  // company's, or not this user's. "refused" means an earlier message already stopped it.
  importStatus: ImportStatus | "missing" | "mismatch";
  done: number;
  failed: number;
  skipped: number;
}

interface LedgerRow {
  row_number: number;
  source_ref: string;
  status: "pending" | "done" | "failed";
}

interface Candidate {
  order: OrderImportBatchMessage["batch"]["orders"][number];
  orderId: string;
  customerId: string;
}

interface RowFailure {
  row_number: number;
  error: string;
}

const encoder = new TextEncoder();
const MAX_REASON_LENGTH = 500;

function safeReason(message: string): string {
  return message.length > MAX_REASON_LENGTH
    ? `${message.slice(0, MAX_REASON_LENGTH - 3)}...`
    : message;
}

// A UUID-shaped id derived from stable pieces of the import, never from a random source.
// The version and variant bits are set so Postgres accepts it as a normal UUID. Because
// (org_id, import_id, row_number) is the ledger's primary key, this id is stable across
// every delivery of the same row.
export async function orderIdFor(
  orgId: string,
  importId: string,
  rowNumber: number,
): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      encoder.encode(`order-import:${orgId}:${importId}:${rowNumber}`),
    ),
  );
  digest[6] = (digest[6] & 0x0f) | 0x50; // version 5 (name-based)
  digest[8] = (digest[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

// Stops an import for good. The `user_id` in the WHERE clause means a message can only
// refuse the import of the user it names, never somebody else's. Pending rows become
// failed so the status view does not show them as still waiting.
export async function refuseOrderImport(
  ctx: TenantContext,
  importId: string,
  userId: string,
  reason: string,
): Promise<boolean> {
  const safe = safeReason(reason);

  return forTenant(ctx, async (client) => {
    const updated = await client.query(
      `UPDATE public.imports
       SET status = 'refused',
           reason = $4,
           finished_at = COALESCE(finished_at, NOW()),
           updated_at = NOW()
       WHERE org_id = $1 AND import_id = $2::uuid AND user_id = $3
         AND status IN ('queued', 'running', 'queue_failed')
       RETURNING import_id`,
      [ctx.orgId, importId, userId, safe],
    );
    if (updated.rowCount === 0) return false;

    const rowError = safeReason(`Import refused: ${safe}`);
    await client.query(
      `UPDATE public.import_rows
       SET status = 'failed', error = $3, updated_at = NOW()
       WHERE org_id = $1 AND import_id = $2::uuid AND status = 'pending'`,
      [ctx.orgId, importId, rowError],
    );
    return true;
  });
}

export async function applyOrderImportBatch(
  ctx: TenantContext,
  message: OrderImportBatchMessage,
): Promise<ApplyOutcome> {
  if (message.tenant.orgId !== ctx.orgId) {
    // The queue handler builds ctx from the same envelope, so this is a programming error.
    // Refuse rather than write into a company the caller did not route to.
    throw new Error("Order import message tenant does not match the resolved tenant.");
  }

  const { tenant, importId, batch } = message;

  return forTenant(ctx, async (client) => {
    // Lock the import for the length of this transaction. Messages for the same import
    // then run one at a time, and status is never computed from a half-finished batch.
    const headerRow = (
      await client.query(
        `SELECT status, user_id
         FROM public.imports
         WHERE org_id = $1 AND import_id = $2::uuid
         FOR UPDATE`,
        [ctx.orgId, importId],
      )
    ).rows[0] as { status: ImportStatus; user_id: string } | undefined;

    const skippedAll = { done: 0, failed: 0, skipped: batch.orders.length };
    if (!headerRow) {
      return { importStatus: "missing", ...skippedAll };
    }
    if (headerRow.user_id !== tenant.userId) {
      // The envelope names a different user from the one who created the import. Do not
      // touch the ledger; this message is not trustworthy.
      return { importStatus: "mismatch", ...skippedAll };
    }
    if (headerRow.status === "refused") {
      return { importStatus: "refused", ...skippedAll };
    }

    const rowNumbers = batch.orders.map((order) => order.rowNumber);
    const ledgerRows = (
      await client.query(
        `SELECT row_number, source_ref, status
         FROM public.import_rows
         WHERE org_id = $1 AND import_id = $2::uuid AND row_number = ANY($3::int[])`,
        [ctx.orgId, importId, rowNumbers],
      )
    ).rows as LedgerRow[];
    const ledger = new Map(ledgerRows.map((row) => [row.row_number, row]));

    // Only rows this import recorded, still pending, and still matching the queued row.
    // A mismatch cannot be written to the ledger, so it is skipped and logged.
    const pending: OrderImportBatchMessage["batch"]["orders"] = [];
    let skipped = 0;
    for (const order of batch.orders) {
      const row = ledger.get(order.rowNumber);
      if (!row || row.source_ref !== order.sourceRef || row.status !== "pending") {
        skipped += 1;
        continue;
      }
      pending.push(order);
    }

    if (pending.length === 0) {
      return { importStatus: headerRow.status, done: 0, failed: 0, skipped };
    }

    // Resolve names to this company's ids in three set-based lookups, not one query per row.
    const customerEmails = [...new Set(pending.map((order) => order.customerEmail))];
    const customerRows = (
      await client.query(
        `SELECT email, customer_id::text AS customer_id
         FROM public.customers
         WHERE org_id = $1 AND email = ANY($2::text[])`,
        [ctx.orgId, customerEmails],
      )
    ).rows as Array<{ email: string; customer_id: string }>;
    const customers = new Map(customerRows.map((row) => [row.email, row.customer_id]));

    const productNames = [
      ...new Set(pending.flatMap((order) => order.lines.map((line) => line.productName))),
    ];
    const productRows = (
      await client.query(
        `SELECT name, product_id::text AS product_id, current_price::text AS unit_price
         FROM public.products
         WHERE org_id = $1 AND name = ANY($2::text[])`,
        [ctx.orgId, productNames],
      )
    ).rows as Array<{ name: string; product_id: string; unit_price: string }>;
    const products = new Map(productRows.map((row) => [row.name, row]));

    const sourceRefs = pending.map((order) => order.sourceRef);
    const existingRows = (
      await client.query(
        `SELECT source_ref, order_id::text AS order_id
         FROM public.orders
         WHERE org_id = $1 AND source_ref = ANY($2::text[])`,
        [ctx.orgId, sourceRefs],
      )
    ).rows as Array<{ source_ref: string; order_id: string }>;
    const existing = new Map(existingRows.map((row) => [row.source_ref, row.order_id]));

    const orderIds = new Map<number, string>();
    await Promise.all(
      pending.map(async (order) => {
        orderIds.set(order.rowNumber, await orderIdFor(ctx.orgId, importId, order.rowNumber));
      }),
    );

    const failures: RowFailure[] = [];
    const candidates: Candidate[] = [];

    for (const order of pending) {
      const orderId = orderIds.get(order.rowNumber);
      if (!orderId) {
        throw new Error("No deterministic order id was computed for a row.");
      }

      // The message schema checks the shape, not that the day exists: 2025-02-30 passes
      // the regex. The producer checks it too; a message can arrive from an older version
      // or be tampered with, so the consumer checks again.
      if (!isCalendarDate(order.orderDate)) {
        failures.push({ row_number: order.rowNumber, error: "order_date is not a real calendar date." });
        continue;
      }

      const customerId = customers.get(order.customerEmail);
      if (!customerId) {
        failures.push({
          row_number: order.rowNumber,
          error: safeReason(`No customer with email "${order.customerEmail}" in this company.`),
        });
        continue;
      }

      const missingProducts = order.lines
        .map((line) => line.productName)
        .filter((name) => !products.has(name));
      if (missingProducts.length > 0) {
        failures.push({
          row_number: order.rowNumber,
          error: safeReason(
            `Unknown product${missingProducts.length === 1 ? "" : "s"}: ${missingProducts.join(", ")}.`,
          ),
        });
        continue;
      }

      const already = existing.get(order.sourceRef);
      if (already && already !== orderId) {
        failures.push({
          row_number: order.rowNumber,
          error: safeReason(
            `source_ref "${order.sourceRef}" is already used by another order in this company.`,
          ),
        });
        continue;
      }

      candidates.push({ order, orderId, customerId });
    }

    if (candidates.length > 0) {
      await client.query(
        `INSERT INTO public.orders (org_id, order_id, customer_id, order_date, source_ref)
         SELECT $1, x.order_id::uuid, x.customer_id::uuid, x.order_date::date, x.source_ref
         FROM jsonb_to_recordset($2::jsonb)
           AS x(order_id text, customer_id text, order_date text, source_ref text)
         ON CONFLICT DO NOTHING`,
        [
          ctx.orgId,
          JSON.stringify(
            candidates.map((candidate) => ({
              order_id: candidate.orderId,
              customer_id: candidate.customerId,
              order_date: candidate.order.orderDate,
              source_ref: candidate.order.sourceRef,
            })),
          ),
        ],
      );
    }

    // Confirm every candidate is now in the table with the source_ref we intended. A row
    // that conflicts with a hand-made order keeps its existing order id, so it is not in
    // this map under ours. That is a permanent per-row problem, not a reason to retry.
    const candidateIds = candidates.map((candidate) => candidate.orderId);
    const presentRows =
      candidateIds.length === 0
        ? []
        : (
            await client.query(
              `SELECT order_id::text AS order_id, source_ref
               FROM public.orders
               WHERE org_id = $1 AND order_id = ANY($2::uuid[])`,
              [ctx.orgId, candidateIds],
            )
          ).rows as Array<{ order_id: string; source_ref: string }>;
    const present = new Map(presentRows.map((row) => [row.order_id, row.source_ref]));

    const imported: Candidate[] = [];
    for (const candidate of candidates) {
      const found = present.get(candidate.orderId);
      if (found === candidate.order.sourceRef) {
        imported.push(candidate);
        continue;
      }
      failures.push({
        row_number: candidate.order.rowNumber,
        error: found
          ? safeReason(
              `source_ref "${candidate.order.sourceRef}" is already used by another order in this company.`,
            )
          : "The order could not be created because its id conflicts with an existing order.",
      });
    }

    if (imported.length > 0) {
      // unit_price is copied from the catalog now, exactly like create_order, so a later
      // price change never rewrites what this customer was charged. ON CONFLICT makes a
      // replay of a committed message a no-op.
      const items = imported.flatMap((candidate) =>
        candidate.order.lines.map((line, index) => {
          const product = products.get(line.productName);
          if (!product) {
            throw new Error("A product disappeared after it was validated.");
          }
          return {
            order_id: candidate.orderId,
            line_number: index + 1,
            product_id: product.product_id,
            quantity: line.quantity,
            unit_price: product.unit_price,
          };
        }),
      );

      await client.query(
        `INSERT INTO public.order_items (org_id, order_id, line_number, product_id, quantity, unit_price)
         SELECT $1, x.order_id::uuid, x.line_number::int, x.product_id::uuid, x.quantity::int, x.unit_price::numeric
         FROM jsonb_to_recordset($2::jsonb)
           AS x(order_id text, line_number int, product_id text, quantity int, unit_price text)
         ON CONFLICT DO NOTHING`,
        [ctx.orgId, JSON.stringify(items)],
      );
    }

    if (imported.length > 0) {
      await client.query(
        `UPDATE public.import_rows AS r
         SET status = 'done',
             order_id = x.order_id::uuid,
             error = NULL,
             attempts = r.attempts + 1,
             updated_at = NOW()
         FROM jsonb_to_recordset($3::jsonb) AS x(row_number int, order_id text)
         WHERE r.org_id = $1 AND r.import_id = $2::uuid
           AND r.row_number = x.row_number AND r.status = 'pending'`,
        [
          ctx.orgId,
          importId,
          JSON.stringify(
            imported.map((candidate) => ({
              row_number: candidate.order.rowNumber,
              order_id: candidate.orderId,
            })),
          ),
        ],
      );
    }

    if (failures.length > 0) {
      await client.query(
        `UPDATE public.import_rows AS r
         SET status = 'failed',
             error = x.error,
             attempts = r.attempts + 1,
             updated_at = NOW()
         FROM jsonb_to_recordset($3::jsonb) AS x(row_number int, error text)
         WHERE r.org_id = $1 AND r.import_id = $2::uuid
           AND r.row_number = x.row_number AND r.status = 'pending'`,
        [ctx.orgId, importId, JSON.stringify(failures)],
      );
    }

    // Finished means "no pending rows left", which is true only after the last message.
    // queue_failed is kept while rows remain: it says a send failed and nobody should
    // expect those rows to arrive on their own.
    const statusRow = (
      await client.query(
        `UPDATE public.imports AS i
         SET status = CASE
               WHEN remaining.pending = 0 THEN 'complete'
               WHEN i.status = 'queue_failed' THEN 'queue_failed'
               ELSE 'running'
             END,
             finished_at = CASE
               WHEN remaining.pending = 0 THEN COALESCE(i.finished_at, NOW())
               ELSE i.finished_at
             END,
             updated_at = NOW()
         FROM (
           SELECT COUNT(*)::int AS pending
           FROM public.import_rows
           WHERE org_id = $1 AND import_id = $2::uuid AND status = 'pending'
         ) AS remaining
         WHERE i.org_id = $1 AND i.import_id = $2::uuid
           AND i.status IN ('queued', 'running', 'queue_failed')
         RETURNING i.status`,
        [ctx.orgId, importId],
      )
    ).rows[0] as { status: ImportStatus } | undefined;

    return {
      importStatus: statusRow?.status ?? headerRow.status,
      done: imported.length,
      failed: failures.length,
      skipped,
    };
  });
}
