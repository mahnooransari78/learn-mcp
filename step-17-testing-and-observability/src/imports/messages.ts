// The message the producer puts on `order-imports-step-17`, and the packing/sending rules.
//
// A message carries a whole number of complete orders, never part of an order. The
// tenant envelope is copied into every message: the consumer uses it to find the
// import and then re-checks the user's membership before it writes anything.
//
// Packing is bounded by three things:
//   * 50 CSV rows per message (the step's batch size);
//   * 50 orders per message, so one batch cannot grow without limit;
//   * ~96 KB of JSON, below the 128 KB message limit.
// An order larger than one of those limits still travels alone, because splitting an
// order across messages would break the "one order, one write" rule.

import type { TenantEnvelope } from "../tenant";
import { withSpan } from "../telemetry";
import type { ParsedOrder } from "./csv";
import * as z from "zod/v4";

export const ORDER_IMPORTS_QUEUE = "order-imports-step-17";
export const ORDER_IMPORT_BATCH_KIND = "order-import.batch";
export const MAX_ORDERS_PER_MESSAGE = 50;
export const MAX_ROWS_PER_MESSAGE = 50;
export const MESSAGE_BUDGET_BYTES = 96 * 1024;
export const MAX_MESSAGES_PER_SEND = 10;
export const MAX_SEND_BYTES = 200_000;

export interface OrderImportBatchMessage {
  kind: typeof ORDER_IMPORT_BATCH_KIND;
  v: 1;
  tenant: TenantEnvelope;
  importId: string;
  batch: {
    ordinal: number;
    rowFrom: number;
    rowTo: number;
    orders: ParsedOrder[];
  };
}

// Queue messages are untrusted input: the producer is our own code, but a consumer must
// never assume the body still has the shape it was sent with. The schema mirrors the
// producer's limits; referential checks (customer, product, real date) happen in SQL and
// mark the individual row failed without retrying the whole message.
export const orderImportBatchMessageSchema = z.object({
  kind: z.literal(ORDER_IMPORT_BATCH_KIND),
  v: z.literal(1),
  tenant: z.object({
    orgId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    userId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    requestId: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
  }),
  importId: z.string().uuid(),
  batch: z.object({
    ordinal: z.number().int().min(0),
    rowFrom: z.number().int().min(2),
    rowTo: z.number().int().min(2),
    orders: z
      .array(
        z.object({
          rowNumber: z.number().int().min(2),
          lastRowNumber: z.number().int().min(2),
          rowCount: z.number().int().min(1),
          sourceRef: z.string().min(1).max(100),
          customerEmail: z.string().min(1).max(254),
          orderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          lines: z
            .array(
              z.object({
                productName: z.string().min(1).max(200),
                quantity: z.number().int().min(1).max(100_000),
              }),
            )
            .min(1)
            .max(100),
        }),
      )
      .min(1)
      .max(MAX_ORDERS_PER_MESSAGE),
  }),
});

const encoder = new TextEncoder();

function jsonBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).byteLength;
}

export function packOrderImportBatches(
  orders: ParsedOrder[],
  tenant: TenantEnvelope,
  importId: string,
): OrderImportBatchMessage[] {
  if (orders.length === 0) return [];

  // Measure the envelope and the fixed fields once; the remaining budget is for orders.
  const emptyMessage: OrderImportBatchMessage = {
    kind: ORDER_IMPORT_BATCH_KIND,
    v: 1,
    tenant,
    importId,
    batch: { ordinal: 0, rowFrom: 0, rowTo: 0, orders: [] },
  };
  const orderBudget = Math.max(0, MESSAGE_BUDGET_BYTES - jsonBytes(emptyMessage));

  const messages: OrderImportBatchMessage[] = [];
  let current: ParsedOrder[] = [];
  let currentRows = 0;
  let currentBytes = 0;

  const flush = () => {
    if (current.length === 0) return;
    const first = current[0];
    const last = current[current.length - 1];
    messages.push({
      kind: ORDER_IMPORT_BATCH_KIND,
      v: 1,
      tenant,
      importId,
      batch: {
        ordinal: messages.length,
        rowFrom: first.rowNumber,
        rowTo: last.lastRowNumber,
        orders: current,
      },
    });
    current = [];
    currentRows = 0;
    currentBytes = 0;
  };

  for (const order of orders) {
    const orderBytes = jsonBytes(order) + 1;
    const wouldOverflow =
      current.length > 0 &&
      (currentRows + order.rowCount > MAX_ROWS_PER_MESSAGE ||
        current.length >= MAX_ORDERS_PER_MESSAGE ||
        currentBytes + orderBytes > orderBudget);

    if (wouldOverflow) flush();

    current.push(order);
    currentRows += order.rowCount;
    currentBytes += orderBytes;
  }

  flush();
  return messages;
}

// Send in small groups: Queues allows 100 messages and 256 KB per sendBatch call, and
// our messages can each be close to 96 KB. Keeping the group under 200 KB leaves room
// for the serialized envelope and avoids a surprising "batch too large" error.
export async function sendOrderImportBatches(
  queue: Queue,
  messages: OrderImportBatchMessage[],
): Promise<void> {
  let index = 0;

  while (index < messages.length) {
    const chunk: MessageSendRequest<OrderImportBatchMessage>[] = [];
    let chunkBytes = 0;

    while (index < messages.length && chunk.length < MAX_MESSAGES_PER_SEND) {
      const message = messages[index];
      const size = jsonBytes(message);
      if (chunk.length > 0 && chunkBytes + size > MAX_SEND_BYTES) break;
      chunk.push({ body: message, contentType: "json" });
      chunkBytes += size;
      index += 1;
    }

    if (chunk.length === 0) break;
    await withSpan(
      "queue.send order-imports",
      () => queue.sendBatch(chunk),
      {
        "messaging.system": "cloudflare_queues",
        "messaging.operation": "send",
        "messaging.destination.name": ORDER_IMPORTS_QUEUE,
        "messaging.batch.message_count": chunk.length,
      },
    );
  }
}
