import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { applyStockImportBatch } from "../src/imports/apply.js";
import { getImportStatus } from "../src/imports/status.js";
import { createImport } from "../src/imports/store.js";
import { InvalidCursorError, encodeCursor } from "../src/inventory/cursor.js";
import {
  ctxFor,
  freshOrg,
  messageFor,
  rowAt,
  seedImportOrg,
} from "./import-fixture.js";

// getImportStatus is answered only from the caller's own import and its row ledger. These
// tests prove the own-import filter (same company, different user is refused), the progress
// counts of an import still waiting in the queue, and the keyset pagination of failed rows.

test("status reports a queued import before any consumer runs", async () => {
  const { ctx, orgId } = await seedImportOrg("status_queued");
  const importId = randomUUID();
  const userId = "user_imp_manager";
  await createImport(ctx, {
    importId,
    kind: "stock_count",
    fileName: "waiting.csv",
    totalRows: 3,
    userId,
  });

  const report = await getImportStatus(ctx, userId, importId, { limit: 20 });
  assert.deepEqual(report, {
    import_id: importId,
    kind: "stock_count",
    status: "queued",
    finished: false,
    file_name: "waiting.csv",
    total_rows: 3,
    total_batches: 0,
    batches_queued: 0,
    batches_unsent: 0,
    processed_rows: 0,
    failed_rows: 0,
    pending_rows: 3,
    failures: [],
    next_cursor: null,
  });
});

test("status shows only the caller's own import and pages failed rows in row order", async () => {
  const { ctx, orgId } = await seedImportOrg("status_failures");
  const otherOrg = ctxFor(freshOrg("status_foreign"));
  const importId = randomUUID();
  const userId = "user_imp_manager";
  await createImport(ctx, {
    importId,
    kind: "stock_count",
    fileName: "bad-count.csv",
    totalRows: 5,
    userId,
  });
  const rows = [2, 3, 4, 5, 6].map((rowNumber) =>
    rowAt(rowNumber, `UNKNOWN-${rowNumber}`, "1"),
  );
  const outcome = await applyStockImportBatch(
    ctx,
    messageFor(orgId, importId, "stock_count", rows, userId),
  );
  assert.equal(outcome.failed, 5);

  // Page 1: two failures and a cursor for the rest.
  const page1 = await getImportStatus(ctx, userId, importId, { limit: 2 });
  assert.ok(page1);
  assert.equal(page1.status, "complete");
  assert.equal(page1.finished, true);
  assert.equal(page1.total_rows, 5);
  assert.equal(page1.processed_rows, 0);
  assert.equal(page1.failed_rows, 5);
  assert.equal(page1.pending_rows, 0);
  assert.deepEqual(
    page1.failures.map((failure) => [failure.row_number, failure.raw_row]),
    [
      [2, "UNKNOWN-2,1"],
      [3, "UNKNOWN-3,1"],
    ],
  );
  assert.match(page1.failures[0]?.reason ?? "", /No product with SKU "UNKNOWN-2"/);
  assert.ok(page1.next_cursor);

  // Page 2 continues strictly after the last row of page 1.
  const page2 = await getImportStatus(ctx, userId, importId, {
    limit: 2,
    cursor: page1.next_cursor ?? undefined,
  });
  assert.ok(page2);
  assert.deepEqual(
    page2.failures.map((failure) => failure.row_number),
    [4, 5],
  );
  assert.ok(page2.next_cursor);

  // Page 3 has the last failure and no more cursor.
  const page3 = await getImportStatus(ctx, userId, importId, {
    limit: 2,
    cursor: page2.next_cursor ?? undefined,
  });
  assert.ok(page3);
  assert.deepEqual(
    page3.failures.map((failure) => failure.row_number),
    [6],
  );
  assert.equal(page3.next_cursor, null);

  // A cursor past the last failure returns an empty page, not the first page again.
  const afterEnd = await getImportStatus(ctx, userId, importId, {
    limit: 2,
    cursor: encodeCursor({ row_number: "6" }),
  });
  assert.deepEqual(afterEnd?.failures, []);
  assert.equal(afterEnd?.next_cursor, null);
  assert.equal(afterEnd?.failed_rows, 5);

  // Another user in the same company cannot see the import.
  assert.equal(await getImportStatus(ctx, "user_imp_other", importId, { limit: 20 }), null);
  // Nor can the same user id in another company.
  assert.equal(await getImportStatus(otherOrg, userId, importId, { limit: 20 }), null);

  await assert.rejects(
    () =>
      getImportStatus(ctx, userId, importId, {
        limit: 20,
        cursor: encodeCursor({ row_number: "1" }),
      }),
    InvalidCursorError,
  );
  await assert.rejects(
    () =>
      getImportStatus(ctx, userId, importId, {
        limit: 20,
        cursor: "not-a-valid-cursor",
      }),
    InvalidCursorError,
  );
});
