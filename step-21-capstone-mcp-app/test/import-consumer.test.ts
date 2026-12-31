import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { TenantRoute } from "../src/db/router.js";
import { forTenant } from "../src/db/tenant.js";
import { applyStockImportBatch, failStockImportBatch } from "../src/imports/apply.js";
import { handleStockImportsQueue, type StockImportQueueDeps } from "../src/imports/queue.js";
import { createImport } from "../src/imports/store.js";
import { FakeDirectory } from "./fakes.js";
import {
  IMP_PRODUCT_1,
  IMP_PRODUCT_2,
  IMP_SKU_1,
  IMP_SKU_2,
  countCountMovements,
  ctxFor,
  databaseUrl,
  fakeQueueBatch,
  messageFor,
  productCost,
  readImportState,
  rowAt,
  seedImportOrg,
  stockOnHand,
} from "./import-fixture.js";

// The stock-import consumer against the real step-21 Neon branch through app_connector:
// row-level security, idempotent replay, per-row failures, role re-checks and queue retry
// rules. The owner role has BYPASSRLS, so using it would stop proving tenant isolation.

test("a supplier price list updates known SKUs once, records bad rows, and replays safely", async () => {
  const { ctx, orgId } = await seedImportOrg("price");
  const importId = randomUUID();
  const userId = "user_imp_manager";
  await createImport(ctx, {
    importId,
    kind: "supplier_price_list",
    fileName: "supplier-prices.csv",
    totalRows: 4,
    userId,
  });

  const message = messageFor(
    orgId,
    importId,
    "supplier_price_list",
    [
      rowAt(2, IMP_SKU_1, "15.00"),
      rowAt(3, "UNKNOWN-SKU", "9.99"),
      rowAt(4, IMP_SKU_2, "abc"),
      rowAt(5, IMP_SKU_2, "4.25"),
    ],
    userId,
  );

  const first = await applyStockImportBatch(ctx, message);
  assert.deepEqual(first, { importStatus: "complete", applied: 2, failed: 2, skipped: 0 });
  assert.equal(await productCost(ctx, IMP_SKU_1), "15.00");
  assert.equal(await productCost(ctx, IMP_SKU_2), "4.25");

  const afterFirst = await readImportState(ctx, importId);
  assert.equal(afterFirst.status, "complete");
  assert.equal(afterFirst.processed_rows, 2);
  assert.equal(afterFirst.failed_rows, 2);
  assert.deepEqual(
    afterFirst.rows.map((row) => [row.row_number, row.status, row.error]),
    [
      [2, "applied", null],
      [3, "failed", 'No product with SKU "UNKNOWN-SKU" in this company.'],
      [
        4,
        "failed",
        "unit_cost must be a non-negative amount with at most 2 decimal places (for example 12.50).",
      ],
      [5, "applied", null],
    ],
  );
  assert.ok(afterFirst.rows[0]?.applied_at);
  assert.equal(afterFirst.rows[1]?.applied_at, null);
  assert.equal(afterFirst.rows[2]?.applied_at, null);

  // At-least-once delivery: the same message arrives again and changes nothing.
  const replay = await applyStockImportBatch(ctx, message);
  assert.deepEqual(replay, { importStatus: "complete", applied: 0, failed: 0, skipped: 4 });
  const afterReplay = await readImportState(ctx, importId);
  assert.equal(afterReplay.rows.length, 4);
  assert.equal(await productCost(ctx, IMP_SKU_1), "15.00");
  assert.equal(await productCost(ctx, IMP_SKU_2), "4.25");
});

test("a stock count inserts one count movement per difference and replays safely", async () => {
  const { ctx, orgId } = await seedImportOrg("count");
  assert.equal(await stockOnHand(ctx, IMP_PRODUCT_1), 5);
  assert.equal(await stockOnHand(ctx, IMP_PRODUCT_2), 0);

  const importId = randomUUID();
  const userId = "user_imp_staff";
  await createImport(ctx, {
    importId,
    kind: "stock_count",
    fileName: "stock-count.csv",
    totalRows: 6,
    userId,
  });

  const message = messageFor(
    orgId,
    importId,
    "stock_count",
    [
      rowAt(2, IMP_SKU_1, "8"), // 5 -> 8, +3
      rowAt(3, IMP_SKU_2, "4"), // 0 -> 4, +4
      rowAt(4, IMP_SKU_1, "6"), // 8 -> 6, -2
      rowAt(5, "UNKNOWN-SKU", "1"),
      rowAt(6, IMP_SKU_1, "-1"),
      rowAt(7, IMP_SKU_2, "1.5"),
    ],
    userId,
  );

  const first = await applyStockImportBatch(ctx, message);
  assert.deepEqual(first, { importStatus: "complete", applied: 3, failed: 3, skipped: 0 });
  assert.equal(await stockOnHand(ctx, IMP_PRODUCT_1), 6);
  assert.equal(await stockOnHand(ctx, IMP_PRODUCT_2), 4);
  assert.equal(await countCountMovements(ctx, IMP_PRODUCT_1), 2);
  assert.equal(await countCountMovements(ctx, IMP_PRODUCT_2), 1);

  const state = await readImportState(ctx, importId);
  assert.equal(state.status, "complete");
  assert.equal(state.processed_rows, 3);
  assert.equal(state.failed_rows, 3);
  assert.deepEqual(
    state.rows.map((row) => [row.row_number, row.status]),
    [
      [2, "applied"],
      [3, "applied"],
      [4, "applied"],
      [5, "failed"],
      [6, "failed"],
      [7, "failed"],
    ],
  );
  assert.match(state.rows[3]?.error ?? "", /No product with SKU "UNKNOWN-SKU"/);
  assert.match(state.rows[4]?.error ?? "", /whole number/);
  assert.match(state.rows[5]?.error ?? "", /whole number/);

  const movements = await forTenant(ctx, async (client) => {
    const result = await client.query<{
      product_id: string;
      quantity_delta: number;
      reason: string;
      note: string | null;
      created_by: string;
    }>(
      `SELECT product_id, quantity_delta, reason, note, created_by
       FROM public.stock_movements
       WHERE org_id = $1 AND reason = 'count'
       ORDER BY product_id, quantity_delta`,
      [orgId],
    );
    return result.rows;
  });
  assert.deepEqual(
    movements.map((movement) => [movement.product_id, movement.quantity_delta, movement.created_by]),
    [
      [IMP_PRODUCT_1, -2, userId],
      [IMP_PRODUCT_1, 3, userId],
      [IMP_PRODUCT_2, 4, userId],
    ],
  );
  assert.ok(movements.every((movement) => movement.note?.includes(importId)));

  // At-least-once delivery: no second movement and no change to the counted stock.
  const replay = await applyStockImportBatch(ctx, message);
  assert.deepEqual(replay, { importStatus: "complete", applied: 0, failed: 0, skipped: 6 });
  assert.equal(await stockOnHand(ctx, IMP_PRODUCT_1), 6);
  assert.equal(await stockOnHand(ctx, IMP_PRODUCT_2), 4);
  assert.equal(await countCountMovements(ctx, IMP_PRODUCT_1), 2);
  assert.equal(await countCountMovements(ctx, IMP_PRODUCT_2), 1);
});

test("an import is invisible to another company, another user and a wrong kind", async () => {
  const first = await seedImportOrg("cross_a");
  const second = await seedImportOrg("cross_b");
  const importId = randomUUID();
  const userId = "user_imp_manager";
  await createImport(first.ctx, {
    importId,
    kind: "stock_count",
    fileName: "count.csv",
    totalRows: 1,
    userId,
  });
  const rows = [rowAt(2, IMP_SKU_1, "9")];

  // Another company, even with a body that names its own company and the same import id,
  // cannot see or write to the first company's import.
  const foreign = await applyStockImportBatch(
    second.ctx,
    messageFor(second.orgId, importId, "stock_count", rows, userId),
  );
  assert.deepEqual(foreign, { importStatus: "missing", applied: 0, failed: 0, skipped: 1 });
  assert.equal(await stockOnHand(first.ctx, IMP_PRODUCT_1), 5);
  assert.equal((await readImportState(first.ctx, importId)).status, "queued");

  // A message naming a different starter than the import's created_by is not trusted.
  const wrongUser = await applyStockImportBatch(
    first.ctx,
    messageFor(first.orgId, importId, "stock_count", rows, "user_imp_other"),
  );
  assert.deepEqual(wrongUser, { importStatus: "mismatch", applied: 0, failed: 0, skipped: 1 });

  // A message claiming another kind for the import is not trusted either.
  const wrongKind = await applyStockImportBatch(
    first.ctx,
    messageFor(first.orgId, importId, "supplier_price_list", rows, userId),
  );
  assert.deepEqual(wrongKind, { importStatus: "mismatch", applied: 0, failed: 0, skipped: 1 });
  assert.equal((await readImportState(first.ctx, importId)).rows.length, 0);
});

test("refusing a batch records failed rows once and still completes the import", async () => {
  const { ctx, orgId } = await seedImportOrg("refuse");
  const importId = randomUUID();
  const userId = "user_imp_manager";
  await createImport(ctx, {
    importId,
    kind: "supplier_price_list",
    fileName: "prices.csv",
    totalRows: 2,
    userId,
  });
  const message = messageFor(
    orgId,
    importId,
    "supplier_price_list",
    [rowAt(2, IMP_SKU_1, "20.00"), rowAt(3, IMP_SKU_2, "8.00")],
    userId,
  );

  const first = await failStockImportBatch(ctx, message, "The user is no longer a company manager.");
  assert.equal(first.importStatus, "complete");
  assert.equal(first.applied, 0);
  assert.equal(first.failed, 2);
  assert.equal(first.skipped, 0);

  const state = await readImportState(ctx, importId);
  assert.equal(state.status, "complete");
  assert.equal(state.processed_rows, 0);
  assert.equal(state.failed_rows, 2);
  assert.deepEqual(
    state.rows.map((row) => row.error),
    ["The user is no longer a company manager.", "The user is no longer a company manager."],
  );

  const replay = await failStockImportBatch(ctx, message, "The user is no longer a company manager.");
  assert.equal(replay.importStatus, "complete");
  assert.equal(replay.failed, 0);
  assert.equal(replay.skipped, 2);
  assert.equal((await readImportState(ctx, importId)).rows.length, 2);
  assert.equal(await productCost(ctx, IMP_SKU_1), "10.00");
});

test("the queue handler acknowledges malformed bodies and retries transient failures", async () => {
  const valid = messageFor(
    "test_imp_retry",
    "imp_retry",
    "stock_count",
    [rowAt(2, IMP_SKU_1, "1")],
    "user_imp_staff",
  );
  const down = messageFor(
    "test_imp_retry_down",
    "imp_retry_down",
    "stock_count",
    [rowAt(2, IMP_SKU_1, "1")],
    "user_imp_staff",
  );
  const directoryDown = messageFor(
    "test_imp_retry_dir",
    "imp_retry_dir",
    "stock_count",
    [rowAt(2, IMP_SKU_1, "1")],
    "user_dir_down",
  );

  const deps: StockImportQueueDeps = {
    directory: {
      async roleOf(_orgId, userId) {
        if (userId === "user_dir_down") throw new Error("auth database unavailable");
        return "staff";
      },
    },
    async resolveTenant(orgId): Promise<TenantRoute> {
      if (orgId === "test_imp_retry_down") throw new Error("database asleep");
      return { orgId, connectionString: databaseUrl! };
    },
  };

  const { batch, captured } = fakeQueueBatch([
    { kind: "not-ours", v: 1 },
    down,
    directoryDown,
    valid,
  ]);
  // The valid message has an import that does not exist; the handler must still ack it so
  // it does not burn retries forever.
  await handleStockImportsQueue(batch, {
    ...deps,
    directory: {
      async roleOf(orgId, userId) {
        if (orgId === "test_imp_retry") return "staff";
        return deps.directory.roleOf(orgId, userId);
      },
    },
  });

  assert.deepEqual(captured, [
    { ack: 1, retry: 0 },
    { ack: 0, retry: 1 },
    { ack: 0, retry: 1 },
    { ack: 1, retry: 0 },
  ]);
});

test("the queue handler re-checks membership and role before writing", async () => {
  const { ctx, orgId } = await seedImportOrg("requeue");
  const managerId = "user_imp_manager";
  const removedStaffId = "user_imp_removed";
  const activeStaffId = "user_imp_active";

  const priceImport = randomUUID();
  const removedImport = randomUUID();
  const activeImport = randomUUID();
  await createImport(ctx, {
    importId: priceImport,
    kind: "supplier_price_list",
    fileName: "prices.csv",
    totalRows: 1,
    userId: managerId,
  });
  await createImport(ctx, {
    importId: removedImport,
    kind: "stock_count",
    fileName: "removed.csv",
    totalRows: 1,
    userId: removedStaffId,
  });
  await createImport(ctx, {
    importId: activeImport,
    kind: "stock_count",
    fileName: "active.csv",
    totalRows: 1,
    userId: activeStaffId,
  });

  // The roles changed after the tool answered and before the queue consumer ran.
  const directory = new FakeDirectory();
  directory.add(orgId, managerId, "staff");
  directory.add(orgId, activeStaffId, "staff");

  const deps: StockImportQueueDeps = {
    directory,
    async resolveTenant(targetOrgId) {
      return { orgId: targetOrgId, connectionString: databaseUrl! };
    },
  };

  const { batch, captured } = fakeQueueBatch([
    messageFor(orgId, priceImport, "supplier_price_list", [rowAt(2, IMP_SKU_1, "20.00")], managerId),
    messageFor(orgId, removedImport, "stock_count", [rowAt(2, IMP_SKU_1, "7")], removedStaffId),
    messageFor(orgId, activeImport, "stock_count", [rowAt(2, IMP_SKU_1, "8")], activeStaffId),
    messageFor(orgId, `imp_missing_${randomUUID()}`, "stock_count", [rowAt(2, IMP_SKU_1, "9")], activeStaffId),
  ]);

  await handleStockImportsQueue(batch, deps);
  assert.deepEqual(captured, [
    { ack: 1, retry: 0 },
    { ack: 1, retry: 0 },
    { ack: 1, retry: 0 },
    { ack: 1, retry: 0 },
  ]);

  // The demoted manager's price list is refused and recorded as a failed row.
  const priceState = await readImportState(ctx, priceImport);
  assert.equal(priceState.status, "complete");
  assert.equal(priceState.processed_rows, 0);
  assert.equal(priceState.failed_rows, 1);
  assert.match(priceState.rows[0]?.error ?? "", /no longer a company manager/i);
  assert.equal(await productCost(ctx, IMP_SKU_1), "10.00");

  // The removed member's stock count is refused too; no movement was inserted.
  const removedState = await readImportState(ctx, removedImport);
  assert.equal(removedState.status, "complete");
  assert.equal(removedState.failed_rows, 1);
  assert.match(removedState.rows[0]?.error ?? "", /no longer a member/i);

  // The active staff member's stock count still applies.
  const activeState = await readImportState(ctx, activeImport);
  assert.equal(activeState.status, "complete");
  assert.equal(activeState.processed_rows, 1);
  assert.equal(activeState.failed_rows, 0);
  assert.equal(await stockOnHand(ctx, IMP_PRODUCT_1), 8);
  assert.equal(await countCountMovements(ctx, IMP_PRODUCT_1), 1);
});
