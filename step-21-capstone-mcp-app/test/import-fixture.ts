import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { forTenant, type TenantContext } from "../src/db/tenant.js";
import type { ParsedImportRow, ImportKind } from "../src/imports/csv.js";
import {
  STOCK_IMPORT_BATCH_KIND,
  type StockImportBatchMessage,
} from "../src/imports/messages.js";

// Shared fixture for the stock-import Queue tests.
//
// Like the Workflow tests, every test gets a fresh random company id: app_connector has no
// DELETE on imports or import_rows, and the connector role is what must prove row-level
// security, so the tests insert their own supplier, products and starting stock and never
// touch the seeded sample companies.

export const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("APP_DATABASE_URL must point at app_connector on the step-21 branch.");
}

export const IMP_SUPPLIER_ID = "sup_imp_test";
export const IMP_PRODUCT_1 = "prod_imp_1";
export const IMP_PRODUCT_2 = "prod_imp_2";
export const IMP_SKU_1 = "IMP-1";
export const IMP_SKU_2 = "IMP-2";

export function freshOrg(label: string): string {
  return `test_imp_${label}_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
}

export function ctxFor(orgId: string): TenantContext {
  return { connectionString: databaseUrl!, orgId };
}

export interface ImportOrgFixture {
  orgId: string;
  ctx: TenantContext;
}

// Seeds two products and five units of starting stock on product 1. product 1 costs 10.00,
// product 2 costs 3.50.
export async function seedImportOrg(label: string): Promise<ImportOrgFixture> {
  const orgId = freshOrg(label);
  const ctx = ctxFor(orgId);
  await forTenant(ctx, async (client) => {
    await client.query(
      `INSERT INTO public.suppliers (org_id, id, name, lead_time_days)
       VALUES ($1, $2, 'Import Test Supplier', 5)`,
      [orgId, IMP_SUPPLIER_ID],
    );
    await client.query(
      `INSERT INTO public.products
         (org_id, id, sku, name, unit_cost, reorder_point, reorder_quantity, supplier_id)
       VALUES
         ($1, $2, $3, 'Import Test Product 1', 10.00, 0, 1, $5),
         ($1, $4, $6, 'Import Test Product 2', 3.50, 0, 1, $5)`,
      [orgId, IMP_PRODUCT_1, IMP_SKU_1, IMP_PRODUCT_2, IMP_SUPPLIER_ID, IMP_SKU_2],
    );
    await client.query(
      `INSERT INTO public.stock_movements
         (org_id, id, product_id, quantity_delta, reason, note, created_by)
       VALUES ($1, 'mv_imp_seed', $2, 5, 'adjustment', 'Starting stock', 'user_seed')`,
      [orgId, IMP_PRODUCT_1],
    );
  });
  return { orgId, ctx };
}

export function rowAt(rowNumber: number, sku: string, value: string): ParsedImportRow {
  return { rowNumber, sku, value, rawRow: `${sku},${value}` };
}

export function messageFor(
  orgId: string,
  importId: string,
  kind: ImportKind,
  rows: ParsedImportRow[],
  userId = "user_imp_manager",
): StockImportBatchMessage {
  return {
    kind: STOCK_IMPORT_BATCH_KIND,
    v: 1,
    tenant: { orgId, userId, requestId: "request_import_test" },
    importId,
    importKind: kind,
    batch: {
      ordinal: 0,
      rowFrom: rows[0]?.rowNumber ?? 2,
      rowTo: rows[rows.length - 1]?.rowNumber ?? 2,
      rows,
    },
  };
}

export interface ImportRowState {
  row_number: number;
  status: string;
  error: string | null;
  raw_row: string;
  applied_at: Date | string | null;
}

export interface ImportState {
  status: string;
  total_rows: number;
  processed_rows: number;
  failed_rows: number;
  rows: ImportRowState[];
}

export async function readImportState(ctx: TenantContext, importId: string): Promise<ImportState> {
  return forTenant(ctx, async (client) => {
    const header = (
      await client.query<{
        status: string;
        total_rows: number;
        processed_rows: number;
        failed_rows: number;
      }>(
        `SELECT status, total_rows, processed_rows, failed_rows
         FROM public.imports
         WHERE org_id = $1 AND id = $2`,
        [ctx.orgId, importId],
      )
    ).rows[0];
    assert.ok(header, "the import row must exist");
    const rows = (
      await client.query<ImportRowState>(
        `SELECT row_number, status, error, raw_row, applied_at
         FROM public.import_rows
         WHERE org_id = $1 AND import_id = $2
         ORDER BY row_number`,
        [ctx.orgId, importId],
      )
    ).rows;
    return {
      status: header.status,
      total_rows: Number(header.total_rows),
      processed_rows: Number(header.processed_rows),
      failed_rows: Number(header.failed_rows),
      rows,
    };
  });
}

export async function productCost(ctx: TenantContext, sku: string): Promise<string | null> {
  return forTenant(ctx, async (client) => {
    const row = (
      await client.query<{ unit_cost: string }>(
        `SELECT unit_cost::text AS unit_cost
         FROM public.products
         WHERE org_id = $1 AND sku = $2`,
        [ctx.orgId, sku],
      )
    ).rows[0];
    return row?.unit_cost ?? null;
  });
}

export async function stockOnHand(ctx: TenantContext, productId: string): Promise<number> {
  return forTenant(ctx, async (client) => {
    const row = (
      await client.query<{ on_hand: number }>(
        `SELECT COALESCE(SUM(quantity_delta), 0)::int AS on_hand
         FROM public.stock_movements
         WHERE org_id = $1 AND product_id = $2`,
        [ctx.orgId, productId],
      )
    ).rows[0];
    return Number(row?.on_hand ?? 0);
  });
}

export async function countCountMovements(ctx: TenantContext, productId: string): Promise<number> {
  return forTenant(ctx, async (client) => {
    const row = (
      await client.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n
         FROM public.stock_movements
         WHERE org_id = $1 AND product_id = $2 AND reason = 'count'`,
        [ctx.orgId, productId],
      )
    ).rows[0];
    return Number(row?.n ?? 0);
  });
}

export interface CapturedMessage {
  ack: number;
  retry: number;
}

export function fakeQueueBatch(bodies: unknown[]): {
  batch: MessageBatch<unknown>;
  captured: CapturedMessage[];
} {
  const captured: CapturedMessage[] = bodies.map(() => ({ ack: 0, retry: 0 }));
  const messages = bodies.map((body, index) => ({
    id: `message-${index}`,
    timestamp: new Date(),
    body,
    attempts: 1,
    ack() {
      captured[index]!.ack += 1;
    },
    retry() {
      captured[index]!.retry += 1;
    },
  }));

  return {
    batch: {
      messages,
      queue: "stock-imports-step-21",
      metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
      retryAll() {},
      ackAll() {},
    } as unknown as MessageBatch<unknown>,
    captured,
  };
}
