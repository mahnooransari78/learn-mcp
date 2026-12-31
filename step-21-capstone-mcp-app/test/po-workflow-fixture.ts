import { randomUUID } from "node:crypto";
import { forTenant, type TenantContext } from "../src/db/tenant.js";
import { createPurchaseOrder } from "../src/inventory/purchase-orders.js";
import type { PurchaseOrderDetail } from "../src/inventory/schemas.js";

// Shared fixture for the purchase-order Workflow tests.
//
// Every test gets a fresh random company id, the same approach the audit-log tests use:
// app_connector has no DELETE on inventory tables, and the connector role is what must prove
// row-level security, so the tests insert their own supplier, product and draft purchase
// order and never touch the seeded sample companies.

export const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("APP_DATABASE_URL must point at app_connector on the step-21 branch.");
}

export const TEST_SUPPLIER_ID = "sup_wf_test";
export const TEST_PRODUCT_ID = "prod_wf_test";

export function freshOrg(label: string): string {
  return `test_wf_${label}_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
}

export function ctxFor(orgId: string): TenantContext {
  return { connectionString: databaseUrl!, orgId };
}

export async function onHand(ctx: TenantContext, productId: string): Promise<number> {
  return forTenant(ctx, async (client) => {
    const row = (
      await client.query<{ total: number }>(
        `SELECT COALESCE(SUM(quantity_delta), 0)::int AS total
         FROM public.stock_movements
         WHERE org_id = $1 AND product_id = $2`,
        [ctx.orgId, productId],
      )
    ).rows[0];
    return Number(row?.total ?? 0);
  });
}

export interface WorkflowPoFixture {
  orgId: string;
  ctx: TenantContext;
  po: PurchaseOrderDetail;
  starterId: string;
}

export async function seedDraftPurchaseOrder(
  label: string,
  options: { starterId?: string; quantity?: number } = {},
): Promise<WorkflowPoFixture> {
  const orgId = freshOrg(label);
  const ctx = ctxFor(orgId);
  const starterId = options.starterId ?? "user_wf_starter";

  await forTenant(ctx, async (client) => {
    await client.query(
      `INSERT INTO public.suppliers (org_id, id, name, lead_time_days)
       VALUES ($1, $2, 'Workflow Test Supplier', 5)`,
      [orgId, TEST_SUPPLIER_ID],
    );
    await client.query(
      `INSERT INTO public.products
         (org_id, id, sku, name, unit_cost, reorder_point, reorder_quantity, supplier_id)
       VALUES ($1, $2, 'WF-SKU-1', 'Workflow Test Product', 12.50, 0, 1, $3)`,
      [orgId, TEST_PRODUCT_ID, TEST_SUPPLIER_ID],
    );
  });

  const po = await createPurchaseOrder(
    ctx,
    {
      supplierId: TEST_SUPPLIER_ID,
      items: [{ productId: TEST_PRODUCT_ID, quantity: options.quantity ?? 5 }],
    },
    starterId,
  );
  return { orgId, ctx, po, starterId };
}
