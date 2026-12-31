// The message the producer puts on `stock-imports-step-21`, and the packing/sending rules.
//
// A message carries a chunk of CSV rows for one import, up to 50 rows. The tenant envelope
// is copied into every message: the consumer uses it to find the import and then re-checks
// the user's membership and role before it writes anything.
//
// Packing is bounded by rows per message and by a JSON byte budget below the 128 KB message
// limit. An individual row over the byte budget still travels alone so a bad row is reported
// rather than dropped.

import * as z from "zod/v4";
import type { TenantEnvelope } from "../tenant";
import type { ImportKind, ParsedImportRow } from "./csv";

export const STOCK_IMPORTS_QUEUE = "stock-imports-step-21";
export const STOCK_IMPORTS_DLQ = "stock-imports-step-21-dlq";
export const STOCK_IMPORT_BATCH_KIND = "stock-import.batch";
export const MAX_ROWS_PER_MESSAGE = 50;
export const MESSAGE_BUDGET_BYTES = 96 * 1024;
export const MAX_MESSAGES_PER_SEND = 10;
export const MAX_SEND_BYTES = 200_000;

export interface StockImportBatch {
  ordinal: number;
  rowFrom: number;
  rowTo: number;
  rows: ParsedImportRow[];
}

export interface StockImportBatchMessage {
  kind: typeof STOCK_IMPORT_BATCH_KIND;
  v: 1;
  tenant: TenantEnvelope;
  importId: string;
  importKind: ImportKind;
  batch: StockImportBatch;
}

// Builds the same message shape for the first send and for a later resume, so a stored
// batch can be re-sent with the caller's current verified tenant envelope.
export function stockImportBatchMessage(
  batch: StockImportBatch,
  tenant: TenantEnvelope,
  importId: string,
  importKind: ImportKind,
): StockImportBatchMessage {
  return {
    kind: STOCK_IMPORT_BATCH_KIND,
    v: 1,
    tenant,
    importId,
    importKind,
    batch,
  };
}

// Queue messages are untrusted input: the producer is our own code, but a consumer must
// never assume the body still has the shape it was sent with. The schema mirrors the
// producer's limits; row-level checks (SKU exists, valid cost or count) happen in the
// consumer and are recorded as failed rows without retrying the whole message.
export const stockImportBatchMessageSchema = z.object({
  kind: z.literal(STOCK_IMPORT_BATCH_KIND),
  v: z.literal(1),
  tenant: z.object({
    orgId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    userId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    requestId: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
  }),
  importId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  importKind: z.enum(["supplier_price_list", "stock_count"]),
  batch: z.object({
    ordinal: z.number().int().min(0),
    rowFrom: z.number().int().min(2),
    rowTo: z.number().int().min(2),
    rows: z
      .array(
        z.object({
          rowNumber: z.number().int().min(2),
          sku: z.string().max(200),
          value: z.string().max(100),
          rawRow: z.string().max(500),
        }),
      )
      .min(1)
      .max(MAX_ROWS_PER_MESSAGE),
  }),
});

const encoder = new TextEncoder();

function jsonBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).byteLength;
}

export function packStockImportBatches(
  rows: ParsedImportRow[],
  tenant: TenantEnvelope,
  importId: string,
  importKind: ImportKind,
): StockImportBatchMessage[] {
  if (rows.length === 0) return [];

  // Measure the envelope and the fixed fields once; the remaining budget is for rows.
  const emptyMessage: StockImportBatchMessage = {
    kind: STOCK_IMPORT_BATCH_KIND,
    v: 1,
    tenant,
    importId,
    importKind,
    batch: { ordinal: 0, rowFrom: 0, rowTo: 0, rows: [] },
  };
  const rowBudget = Math.max(0, MESSAGE_BUDGET_BYTES - jsonBytes(emptyMessage));

  const messages: StockImportBatchMessage[] = [];
  let current: ParsedImportRow[] = [];
  let currentBytes = 0;

  const flush = () => {
    if (current.length === 0) return;
    const first = current[0];
    const last = current[current.length - 1];
    messages.push(
      stockImportBatchMessage(
        {
          ordinal: messages.length,
          rowFrom: first!.rowNumber,
          rowTo: last!.rowNumber,
          rows: current,
        },
        tenant,
        importId,
        importKind,
      ),
    );
    current = [];
    currentBytes = 0;
  };

  for (const row of rows) {
    const rowBytes = jsonBytes(row) + 1;
    const wouldOverflow =
      current.length > 0 &&
      (current.length >= MAX_ROWS_PER_MESSAGE ||
        currentBytes + rowBytes > rowBudget);

    if (wouldOverflow) flush();

    current.push(row);
    currentBytes += rowBytes;
  }

  flush();
  return messages;
}

// Send in small groups: Queues allows 100 messages and 256 KB per sendBatch call, and
// our messages can each be close to 96 KB. Keeping the group under 200 KB leaves room
// for the serialized envelope and avoids a surprising "batch too large" error.
export async function sendStockImportBatches(
  queue: Queue,
  messages: StockImportBatchMessage[],
  onChunkSent?: (sent: StockImportBatchMessage[]) => Promise<void>,
): Promise<void> {
  let index = 0;

  while (index < messages.length) {
    const chunk: MessageSendRequest<StockImportBatchMessage>[] = [];
    let chunkBytes = 0;

    while (index < messages.length && chunk.length < MAX_MESSAGES_PER_SEND) {
      const message = messages[index]!;
      const size = jsonBytes(message);
      if (chunk.length > 0 && chunkBytes + size > MAX_SEND_BYTES) break;
      chunk.push({ body: message, contentType: "json" });
      chunkBytes += size;
      index += 1;
    }

    if (chunk.length === 0) break;
    await queue.sendBatch(chunk);
    if (onChunkSent) await onChunkSent(chunk.map((entry) => entry.body));
  }
}
