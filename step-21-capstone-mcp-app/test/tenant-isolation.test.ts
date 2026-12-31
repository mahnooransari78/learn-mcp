import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "pg";
import type { TenantContext } from "../src/db/tenant.js";
import {
  adjustStock,
  getInventoryKpis,
  getStockLevels,
  suggestReorder,
} from "../src/inventory/stock.js";
import {
  createProduct,
  getProduct,
  listProducts,
  updateProduct,
} from "../src/inventory/products.js";
import {
  approvePurchaseOrder,
  cancelPurchaseOrder,
  getPurchaseOrder,
  listPurchaseOrders,
  previewNewPurchaseOrder,
  receivePurchaseOrder,
  submitPurchaseOrder,
} from "../src/inventory/purchase-orders.js";
import { listSuppliers, updateSupplier } from "../src/inventory/suppliers.js";

// Cross-tenant proof against the real step-21 Neon branch. The tests connect as
// app_connector (the same least-privilege role the Worker uses), never the owner, because
// the owner has BYPASSRLS and would make these checks meaningless.
const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    "APP_DATABASE_URL must point at app_connector on the step-21 branch. " +
      "The owner role has BYPASSRLS and cannot prove tenant isolation.",
  );
}

const ORG_A = "org_brightline_supply";
const ORG_B = "org_cedar_ridge";

const CONTEXT_A: TenantContext = { connectionString: databaseUrl, orgId: ORG_A };
const CONTEXT_B: TenantContext = { connectionString: databaseUrl, orgId: ORG_B };

const BUSINESS_TABLES = [
  "company_settings",
  "suppliers",
  "products",
  "stock_movements",
  "purchase_orders",
  "purchase_order_items",
  "purchase_order_events",
  "audit_log",
  "imports",
  "import_rows",
] as const;

const SEEDED_COUNTS_BY_ORG: ReadonlyArray<{ table: string; count: number }> = [
  { table: "company_settings", count: 1 },
  { table: "suppliers", count: 5 },
  { table: "products", count: 40 },
  { table: "stock_movements", count: 47 },
  { table: "purchase_orders", count: 10 },
  { table: "purchase_order_items", count: 17 },
  { table: "purchase_order_events", count: 23 },
  { table: "imports", count: 0 },
  { table: "import_rows", count: 0 },
];

async function withDirectClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function withTenantTransaction<T>(
  orgId: string | null,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  return withDirectClient(async (client) => {
    await client.query("BEGIN");
    try {
      if (orgId !== null) {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
      }
      return await fn(client);
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
    }
  });
}

test("each company sees only its own seeded inventory through every core store", async () => {
  for (const [ctx, expected, otherPrefix] of [
    [CONTEXT_A, { productPrefix: "prod_bl_", supplierPrefix: "sup_bl_", skuPrefix: "BL-" }, "cr"],
    [CONTEXT_B, { productPrefix: "prod_cr_", supplierPrefix: "sup_cr_", skuPrefix: "CR-" }, "bl"],
  ] as const) {
    const products = await listProducts(ctx, { limit: 50 });
    assert.equal(products.products.length, 40);
    assert.equal(products.nextCursor, null);
    for (const product of products.products) {
      assert.ok(product.id.startsWith(expected.productPrefix));
      assert.ok(product.sku.startsWith(expected.skuPrefix));
      assert.ok(!product.supplier_id.startsWith(`sup_${otherPrefix}_`));
      assert.ok(product.supplier_name.length > 0);
    }

    const lowStock = await listProducts(ctx, { lowStockOnly: true, limit: 50 });
    assert.equal(lowStock.products.length, 5, "each sample company has 5 low-stock items");

    const suppliers = await listSuppliers(ctx, { limit: 50 });
    assert.equal(suppliers.suppliers.length, 5);
    for (const supplier of suppliers.suppliers) {
      assert.ok(supplier.id.startsWith(expected.supplierPrefix));
    }

    const stock = await getStockLevels(ctx, { limit: 50 });
    assert.equal(stock.rows.length, 40);
    for (const row of stock.rows) {
      assert.ok(row.product_id.startsWith(expected.productPrefix));
      assert.ok(!row.supplier_id.startsWith(`sup_${otherPrefix}_`));
    }
    const lowStockRows = await getStockLevels(ctx, { lowStockOnly: true, limit: 50 });
    assert.equal(lowStockRows.rows.length, 5);

    const reorder = await suggestReorder(ctx, { limit: 50 });
    assert.equal(reorder.items.length, 5);
    for (const item of reorder.items) {
      assert.ok(item.product_id.startsWith(expected.productPrefix));
      assert.ok(item.supplier_id.startsWith(expected.supplierPrefix));
    }

    const purchaseOrders = await listPurchaseOrders(ctx, { limit: 25 });
    assert.equal(purchaseOrders.purchaseOrders.length, 10);
    for (const po of purchaseOrders.purchaseOrders) {
      assert.ok(po.id.startsWith(`po_${otherPrefix === "cr" ? "bl" : "cr"}_`));
      assert.ok(po.supplier_id.startsWith(expected.supplierPrefix));
    }

    const kpis = await getInventoryKpis(ctx);
    assert.equal(kpis.active_products, 40);
    assert.equal(kpis.suppliers, 5);
    assert.equal(kpis.low_stock_count, 5);
    assert.equal(kpis.pending_approvals, 2);
    assert.equal(kpis.open_purchase_orders, 7);
    // Eight weekly trend points, and the latest one matches the live KPIs.
    assert.equal(kpis.trends.length, 8);
    assert.match(kpis.trends[0]?.week_start ?? "", /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(kpis.trends[7]?.inventory_value, kpis.inventory_value);
    assert.equal(kpis.trends[7]?.low_stock_count, kpis.low_stock_count);

    // A foreign id is an ordinary not-found, never a window into the other company.
    const foreignProductId = `prod_${otherPrefix}_001`;
    const foreignPoId = `po_${otherPrefix}_01`;
    assert.equal(await getProduct(ctx, foreignProductId), null);
    assert.equal(await getPurchaseOrder(ctx, foreignPoId), null);
  }

  const kpisA = await getInventoryKpis(CONTEXT_A);
  const kpisB = await getInventoryKpis(CONTEXT_B);
  assert.notEqual(
    kpisA.inventory_value,
    kpisB.inventory_value,
    "the two companies hold different inventory value",
  );
});

test("cross-company ids and references are refused without changing either company", async () => {
  // Read-only rejection: a draft PO preview with the other company's supplier or product.
  await assert.rejects(
    () =>
      previewNewPurchaseOrder(CONTEXT_A, {
        supplierId: "sup_cr_01",
        items: [{ productId: "prod_bl_001", quantity: 1 }],
      }),
    /Supplier not found in this company/,
  );
  await assert.rejects(
    () =>
      previewNewPurchaseOrder(CONTEXT_A, {
        supplierId: "sup_bl_01",
        items: [{ productId: "prod_cr_001", quantity: 1 }],
      }),
    /not active products from that supplier|not products in this company/,
  );
  await assert.rejects(
    () =>
      previewNewPurchaseOrder(CONTEXT_A, {
        supplierId: "sup_bl_02",
        items: [{ productId: "prod_bl_001", quantity: 1 }],
      }),
    /not active products from that supplier/,
  );

  // A cross-company supplier cannot be used to create a product, even before any insert.
  await assert.rejects(
    () =>
      createProduct(CONTEXT_A, {
        sku: "CROSS-TENANT-TEST",
        name: "Cross tenant test product",
        unit: "each",
        unitCost: 1,
        reorderPoint: 0,
        reorderQuantity: 1,
        supplierId: "sup_cr_01",
        active: true,
      }),
    /Supplier not found in this company/,
  );

  // Updates and stock/PO mutations aimed at another company's id find nothing to touch.
  assert.equal(
    await updateProduct(CONTEXT_A, "prod_cr_001", { name: "should not change" }),
    null,
  );
  assert.equal(
    await updateSupplier(CONTEXT_A, "sup_cr_01", { name: "should not change" }),
    null,
  );
  await assert.rejects(
    () =>
      adjustStock(CONTEXT_A, {
        productId: "prod_cr_001",
        quantityDelta: 1,
        reason: "adjustment",
        note: null,
        userId: "user_bl_manager",
      }),
    /Product not found in this company/,
  );
  await assert.rejects(
    () => submitPurchaseOrder(CONTEXT_A, "po_cr_06"),
    /Purchase order not found in this company/,
  );
  await assert.rejects(
    () => approvePurchaseOrder(CONTEXT_A, "po_cr_05", "user_bl_manager"),
    /Purchase order not found in this company/,
  );
  await assert.rejects(
    () => receivePurchaseOrder(CONTEXT_A, "po_cr_03", [{ lineNo: 1, quantity: 1 }], "user_bl_staff"),
    /Purchase order not found in this company/,
  );
  await assert.rejects(
    () => cancelPurchaseOrder(CONTEXT_A, "po_cr_06"),
    /Purchase order not found in this company/,
  );
});

test("row-level security is forced, fails closed and blocks cross-tenant writes", async () => {
  await withDirectClient(async (client) => {
    const identity = await client.query<{ current_user: string; rolbypassrls: boolean }>(
      "SELECT current_user, rolbypassrls FROM pg_roles WHERE rolname = current_user",
    );
    assert.equal(identity.rows[0]?.current_user, "app_connector");
    assert.equal(identity.rows[0]?.rolbypassrls, false, "test must not run as a BYPASSRLS role");

    const rls = await client.query<{ relname: string; enabled: boolean; forced: boolean }>(
      `SELECT c.relname, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r'
       ORDER BY c.relname`,
    );
    const byName = new Map(rls.rows.map((row) => [row.relname, row]));
    for (const table of BUSINESS_TABLES) {
      const state = byName.get(table);
      assert.ok(state, `${table} must exist`);
      assert.equal(state.enabled, true, `${table} must have RLS enabled`);
      assert.equal(state.forced, true, `${table} must have RLS forced`);
    }

    // With no tenant set, every business table fails closed.
    for (const table of BUSINESS_TABLES) {
      const result = await client.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM public.${table}`,
      );
      assert.equal(result.rows[0]?.n, 0, `${table} must show no rows without a tenant`);
    }
  });

  // With one tenant set, seeded rows and counts belong only to that tenant.
  await withTenantTransaction(ORG_A, async (client) => {
    for (const { table, count } of SEEDED_COUNTS_BY_ORG) {
      const own = await client.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM public.${table} WHERE org_id = $1`,
        [ORG_A],
      );
      assert.equal(own.rows[0]?.n, count, `${table} should have ${count} rows for ${ORG_A}`);
      const other = await client.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM public.${table} WHERE org_id = $1`,
        [ORG_B],
      );
      assert.equal(other.rows[0]?.n, 0, `${table} leaked ${ORG_B} rows into ${ORG_A}`);
    }

    // An UPDATE aimed at another company's rows matches nothing through the RLS policy.
    const updated = await client.query(
      "UPDATE public.products SET name = name WHERE org_id = $1",
      [ORG_B],
    );
    assert.equal(updated.rowCount, 0);
  });

  // A write claiming another company's org_id is refused by the WITH CHECK policy.
  await withTenantTransaction(ORG_A, async (client) => {
    await assert.rejects(
      () =>
        client.query(
          `INSERT INTO public.suppliers (org_id, id, name)
           VALUES ($1, 'sup_cross_tenant_test', 'Should not exist')`,
          [ORG_B],
        ),
      (error: unknown) => (error as { code?: string }).code === "42501",
    );
  });
});
