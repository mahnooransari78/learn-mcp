import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CsvValidationError,
  MAX_CSV_BYTES,
  MAX_ROWS,
  parseCsvRecords,
  parseStockImportCsv,
  type ParsedImportRow,
} from "../src/imports/csv.js";
import {
  MAX_ROWS_PER_MESSAGE,
  MAX_SEND_BYTES,
  MESSAGE_BUDGET_BYTES,
  STOCK_IMPORT_BATCH_KIND,
  packStockImportBatches,
  sendStockImportBatches,
  stockImportBatchMessageSchema,
  type StockImportBatchMessage,
} from "../src/imports/messages.js";

// Pure Node tests for the CSV parser and the queue message packer. Nothing here reaches
// Neon, Workers or MCP: structural CSV errors are caught by the producer before anything
// is queued, and the packing rules keep every message below the Queues limits.

function isCsvError(pattern: RegExp) {
  return (error: unknown) => {
    assert.ok(error instanceof CsvValidationError, `expected CsvValidationError, got ${String(error)}`);
    assert.match(error.message, pattern);
    return true;
  };
}

test("parses a supplier price list with header case, CRLF and a BOM", () => {
  const parsed = parseStockImportCsv(
    "\uFEFFSKU , Unit_Cost\r\nIMP-1, 12.50\r\nIMP-2,4\r\n",
    "supplier_price_list",
  );
  assert.equal(parsed.kind, "supplier_price_list");
  assert.equal(parsed.totalRows, 2);
  assert.deepEqual(
    parsed.rows.map((row) => [row.rowNumber, row.sku, row.value, row.rawRow]),
    [
      [2, "IMP-1", "12.50", "IMP-1, 12.50"],
      [3, "IMP-2", "4", "IMP-2,4"],
    ],
  );
});

test("parses a stock count and understands quoted fields and line numbers", () => {
  const parsed = parseStockImportCsv(
    'sku,counted_quantity\n"IMP-1", 7\n"multi\nline",3\nIMP-2,0\n',
    "stock_count",
  );
  assert.equal(parsed.kind, "stock_count");
  assert.equal(parsed.totalRows, 3);
  assert.equal(parsed.rows[0]?.rowNumber, 2);
  assert.equal(parsed.rows[1]?.rowNumber, 3);
  assert.equal(parsed.rows[1]?.rawRow, "multi\nline,3");
  // The quoted field spans two physical lines, so the next record starts on line 5.
  assert.equal(parsed.rows[2]?.rowNumber, 5);
  assert.equal(parseCsvRecords('sku,value\n"a""b",1')[1]?.fields[0], 'a"b');
});

test("rejects empty files, missing rows and wrong headers", () => {
  assert.throws(() => parseStockImportCsv("", "stock_count"), isCsvError(/empty/i));
  assert.throws(
    () => parseStockImportCsv("sku,unit_cost\n", "supplier_price_list"),
    isCsvError(/no data rows/i),
  );
  assert.throws(
    () => parseStockImportCsv("sku,unit_cost\nIMP-1,1\n", "stock_count"),
    (error: unknown) => {
      assert.ok(error instanceof CsvValidationError);
      assert.match(error.message, /missing the "counted_quantity" column/);
      assert.match(error.message, /unexpected column "unit_cost"/);
      return true;
    },
  );
  assert.throws(
    () => parseStockImportCsv("sku,sku,unit_cost\nIMP-1,IMP-1,1\n", "supplier_price_list"),
    isCsvError(/duplicate column/i),
  );
  assert.throws(
    () => parseStockImportCsv("sku,unit_cost,extra\nIMP-1,1,x\n", "supplier_price_list"),
    isCsvError(/unexpected column "extra"/),
  );
});

test("rejects malformed rows and broken quoting", () => {
  assert.throws(
    () => parseStockImportCsv("sku,unit_cost\nIMP-1,1,extra\n", "supplier_price_list"),
    isCsvError(/Expected 2 columns but found 3/),
  );
  assert.throws(
    () => parseStockImportCsv('sku,unit_cost\nIMP-1,"1.00\n', "supplier_price_list"),
    isCsvError(/not closed/i),
  );
  assert.throws(
    () => parseStockImportCsv('sku,unit_cost\nIM"P-1,1\n', "supplier_price_list"),
    isCsvError(/quote appeared/i),
  );
  assert.throws(
    () => parseStockImportCsv('sku,unit_cost\nIMP-1,"1.00"x\n', "supplier_price_list"),
    isCsvError(/after a closing quote/i),
  );
});

test("rejects files above the row and byte limits", () => {
  const tooMany = [
    "sku,unit_cost",
    ...Array.from({ length: MAX_ROWS + 1 }, (_, index) => `SKU-${index},1.00`),
  ].join("\n");
  assert.throws(() => parseStockImportCsv(tooMany, "supplier_price_list"), isCsvError(/limit is 1,000/i));

  const tooBig = "sku,unit_cost\n" + "a".repeat(MAX_CSV_BYTES);
  assert.throws(
    () => parseStockImportCsv(tooBig, "supplier_price_list"),
    isCsvError(new RegExp(`limit is ${MAX_CSV_BYTES.toLocaleString()} bytes`)),
  );
});

test("caps very long SKU and value fields in the parsed row record", () => {
  const longSku = "S".repeat(250);
  const longValue = "9".repeat(150);
  const parsed = parseStockImportCsv(`sku,unit_cost\n${longSku},${longValue}\n`, "supplier_price_list");
  assert.ok((parsed.rows[0]?.sku.length ?? 0) <= 200);
  assert.ok((parsed.rows[0]?.value.length ?? 0) <= 100);
  assert.ok((parsed.rows[0]?.rawRow.length ?? 0) <= 500);
});

function rowAt(rowNumber: number, sku = `SKU-${rowNumber}`, value = "1.00"): ParsedImportRow {
  return { rowNumber, sku, value, rawRow: `${sku},${value}` };
}

const TENANT = {
  orgId: "test_import_pack",
  userId: "user_pack",
  requestId: "request_pack_1234",
};

test("packs rows into messages of at most 50 rows with increasing ordinals", () => {
  const rows = Array.from({ length: 120 }, (_, index) => rowAt(index + 2));
  const messages = packStockImportBatches(rows, TENANT, "import_1", "stock_count");

  assert.equal(messages.length, 3);
  assert.deepEqual(
    messages.map((message) => message.batch.rows.length),
    [50, 50, 20],
  );
  assert.deepEqual(
    messages.map((message) => message.batch.ordinal),
    [0, 1, 2],
  );
  assert.deepEqual(
    messages.map((message) => [message.batch.rowFrom, message.batch.rowTo]),
    [
      [2, 51],
      [52, 101],
      [102, 121],
    ],
  );
  for (const message of messages) {
    assert.equal(message.kind, STOCK_IMPORT_BATCH_KIND);
    assert.equal(message.importKind, "stock_count");
    assert.deepEqual(message.tenant, TENANT);
    assert.ok(stockImportBatchMessageSchema.safeParse(message).success);
    assert.ok(JSON.stringify(message).length <= MESSAGE_BUDGET_BYTES);
  }
  assert.equal(
    messages.reduce((total, message) => total + message.batch.rows.length, 0),
    120,
  );
});

test("packs by byte budget as well as row count and keeps a row whole", () => {
  const rows = Array.from({ length: 450 }, (_, index) =>
    rowAt(index + 2, "S".repeat(200), "v".repeat(100)),
  );
  const messages = packStockImportBatches(rows, TENANT, "import_big", "supplier_price_list");

  assert.ok(messages.length > 1, "the byte budget must split this payload");
  assert.equal(
    messages.reduce((total, message) => total + message.batch.rows.length, 0),
    rows.length,
  );
  for (const message of messages) {
    // Every row is whole and every message stays under the budget.
    assert.ok(message.batch.rows.length <= MAX_ROWS_PER_MESSAGE);
    assert.ok(new TextEncoder().encode(JSON.stringify(message)).byteLength <= MESSAGE_BUDGET_BYTES);
    assert.ok(stockImportBatchMessageSchema.safeParse(message).success);
  }
});

test("packing no rows returns no messages", () => {
  assert.deepEqual(packStockImportBatches([], TENANT, "import_empty", "stock_count"), []);
});

test("the queue message schema rejects untrusted or out-of-range bodies", () => {
  const good = packStockImportBatches([rowAt(2)], TENANT, "import_1", "stock_count")[0]!;
  assert.ok(stockImportBatchMessageSchema.safeParse(good).success);

  const send = (mutate: (value: Record<string, unknown>) => void) => {
    const copy = structuredClone(good) as unknown as Record<string, unknown>;
    mutate(copy);
    return stockImportBatchMessageSchema.safeParse(copy).success;
  };

  assert.equal(
    send((message) => {
      message.kind = "order.batch";
    }),
    false,
  );
  assert.equal(
    send((message) => {
      (message.tenant as { orgId: string }).orgId = "bad org!";
    }),
    false,
  );
  assert.equal(
    send((message) => {
      (message.batch as { rowFrom: number }).rowFrom = 1;
    }),
    false,
  );
  assert.equal(
    send((message) => {
      (message.batch as { rows: unknown[] }).rows = [];
    }),
    false,
  );
  assert.equal(
    send((message) => {
      (message.batch as { rows: unknown[] }).rows = Array.from({ length: 51 }, (_, index) =>
        rowAt(index + 2),
      );
    }),
    false,
  );
});

function fakeQueue(options: { failOnCall?: number } = {}) {
  const calls: Array<Array<{ body: StockImportBatchMessage; contentType?: string }>> = [];
  const queue = {
    async sendBatch(messages: Array<{ body: StockImportBatchMessage; contentType?: string }>) {
      if (options.failOnCall !== undefined && calls.length === options.failOnCall) {
        throw new Error("queue send failed");
      }
      calls.push(messages);
    },
  } as unknown as Queue<StockImportBatchMessage>;
  return { queue, calls };
}

test("sendStockImportBatches groups sends below the message and byte limits", async () => {
  const small = Array.from({ length: 12 }, (_, index) =>
    packStockImportBatches([rowAt(index + 2)], TENANT, `import_${index}`, "stock_count")[0]!,
  );
  const smallQueue = fakeQueue();
  await sendStockImportBatches(smallQueue.queue, small);
  assert.deepEqual(
    smallQueue.calls.map((call) => call.length),
    [10, 2],
  );
  assert.ok(smallQueue.calls.flat().every((entry) => entry.contentType === "json"));

  const big = Array.from({ length: 6 }, (_, index) =>
    packStockImportBatches(
      Array.from({ length: 50 }, (_, row) => ({
        rowNumber: row + 2,
        sku: `${index}-${row}-${"S".repeat(150)}`,
        value: "9".repeat(100),
        rawRow: "R".repeat(500),
      })),
      TENANT,
      `import_big_${index}`,
      "supplier_price_list",
    )[0]!,
  );
  const bigQueue = fakeQueue();
  await sendStockImportBatches(bigQueue.queue, big);
  assert.equal(bigQueue.calls.flat().length, 6);
  assert.ok(bigQueue.calls.length >= 2, "the byte budget must split the sendBatch calls");
  for (const call of bigQueue.calls) {
    assert.ok(call.length <= 10);
    const bytes = call.reduce(
      (total, entry) => total + new TextEncoder().encode(JSON.stringify(entry.body)).byteLength,
      0,
    );
    assert.ok(bytes <= MAX_SEND_BYTES, `send batch was ${bytes} bytes`);
  }
});

test("sendStockImportBatches passes a queue failure to the caller", async () => {
  const message = packStockImportBatches([rowAt(2)], TENANT, "import_1", "stock_count")[0]!;
  const { queue } = fakeQueue({ failOnCall: 0 });
  await assert.rejects(() => sendStockImportBatches(queue, [message]), /queue send failed/);
});
