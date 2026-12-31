import type { Client } from "pg";
import { forTenant, type TenantContext } from "../db/tenant";
import { decodeCursor, encodeCursor } from "./cursor";
import type { MovementReason, ProductSummary, StockMovement } from "./schemas";
import {
  InventoryError,
  likePattern,
  newId,
  pgConstraint,
  pgErrorCode,
  toIso,
  toNumber,
} from "./util";

// Products and the stock summary shown beside them. Stock on hand is never stored on the
// product row: it is always SUM(stock_movements.quantity_delta) for that product. Every
// query runs inside forTenant(), and every statement also names org_id = $1 so the company
// filter is explicit even though row-level security enforces it again.

const PRODUCT_SELECT = `
  SELECT p.id, p.sku, p.name, p.description, p.unit,
         p.unit_cost::text AS unit_cost, p.reorder_point, p.reorder_quantity,
         p.supplier_id, s.name AS supplier_name, p.active,
         COALESCE(st.on_hand, 0) AS on_hand
  FROM public.products p
  JOIN public.suppliers s ON s.org_id = p.org_id AND s.id = p.supplier_id
  LEFT JOIN (
    SELECT product_id, SUM(quantity_delta)::int AS on_hand
    FROM public.stock_movements
    WHERE org_id = $1
    GROUP BY product_id
  ) st ON st.product_id = p.id
`;

type ProductRow = {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  unit: string;
  unit_cost: string;
  reorder_point: number;
  reorder_quantity: number;
  supplier_id: string;
  supplier_name: string;
  active: boolean;
  on_hand: number;
};

export function productRowToSummary(row: ProductRow): ProductSummary {
  const reorderPoint = Number(row.reorder_point);
  const onHand = Number(row.on_hand);
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    description: row.description,
    unit: row.unit,
    unit_cost: toNumber(row.unit_cost),
    reorder_point: reorderPoint,
    reorder_quantity: Number(row.reorder_quantity),
    supplier_id: row.supplier_id,
    supplier_name: row.supplier_name,
    active: row.active,
    on_hand: onHand,
    low_stock: onHand <= reorderPoint,
  };
}

export async function selectProductSummary(
  client: Client,
  orgId: string,
  productId: string,
): Promise<ProductSummary | null> {
  const result = await client.query<ProductRow>(
    `${PRODUCT_SELECT}
     WHERE p.org_id = $1 AND p.id = $2
     LIMIT 1`,
    [orgId, productId],
  );
  const row = result.rows[0];
  return row ? productRowToSummary(row) : null;
}

export interface ListProductsFilters {
  query?: string;
  supplierId?: string;
  lowStockOnly?: boolean;
  includeInactive?: boolean;
  cursor?: string;
  limit: number;
}

export interface ProductPage {
  products: ProductSummary[];
  nextCursor: string | null;
}

export async function listProducts(
  ctx: TenantContext,
  filters: ListProductsFilters,
): Promise<ProductPage> {
  const cursor = decodeCursor(filters.cursor, ["sku", "id"]);
  return forTenant(ctx, async (client) => {
    const pattern = filters.query ? likePattern(filters.query) : null;
    const result = await client.query<ProductRow>(
      `${PRODUCT_SELECT}
       WHERE p.org_id = $1
         AND ($2::text IS NULL OR (
           p.name ILIKE $2 ESCAPE '\\'
           OR p.sku ILIKE $2 ESCAPE '\\'
           OR COALESCE(p.description, '') ILIKE $2 ESCAPE '\\'
         ))
         AND ($3::text IS NULL OR p.supplier_id = $3)
         AND ($4::boolean = false OR COALESCE(st.on_hand, 0) <= p.reorder_point)
         AND ($5::boolean = true OR p.active = true)
         AND ($6::text IS NULL OR (p.sku, p.id) > ($6::text, $7::text))
       ORDER BY p.sku, p.id
       LIMIT $8`,
      [
        ctx.orgId,
        pattern,
        filters.supplierId ?? null,
        filters.lowStockOnly ?? false,
        filters.includeInactive ?? false,
        cursor?.sku ?? null,
        cursor?.id ?? null,
        filters.limit + 1,
      ],
    );
    const hasMore = result.rows.length > filters.limit;
    const page = hasMore ? result.rows.slice(0, filters.limit) : result.rows;
    const last = page[page.length - 1];
    return {
      products: page.map(productRowToSummary),
      nextCursor:
        hasMore && last ? encodeCursor({ sku: last.sku, id: last.id }) : null,
    };
  });
}

type MovementRow = {
  id: string;
  created_at: Date | string;
  quantity_delta: number;
  reason: MovementReason;
  purchase_order_id: string | null;
  po_number: string | null;
  note: string | null;
  created_by: string;
};

export interface ProductDetail {
  product: ProductSummary;
  movements: StockMovement[];
}

export async function getProduct(
  ctx: TenantContext,
  productId: string,
): Promise<ProductDetail | null> {
  return forTenant(ctx, async (client) => {
    const product = await selectProductSummary(client, ctx.orgId, productId);
    if (!product) return null;

    const result = await client.query<MovementRow>(
      `SELECT m.id, m.created_at, m.quantity_delta, m.reason,
              m.purchase_order_id, po.po_number, m.note, m.created_by
       FROM public.stock_movements m
       LEFT JOIN public.purchase_orders po
         ON po.org_id = m.org_id AND po.id = m.purchase_order_id
       WHERE m.org_id = $1 AND m.product_id = $2
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT 20`,
      [ctx.orgId, productId],
    );
    return {
      product,
      movements: result.rows.map((row) => ({
        id: row.id,
        created_at: toIso(row.created_at),
        quantity_delta: Number(row.quantity_delta),
        reason: row.reason,
        purchase_order_id: row.purchase_order_id,
        po_number: row.po_number,
        note: row.note,
        created_by: row.created_by,
      })),
    };
  });
}

export interface CreateProductInput {
  sku: string;
  name: string;
  description?: string | null;
  unit: string;
  unitCost: number;
  reorderPoint: number;
  reorderQuantity: number;
  supplierId: string;
  active: boolean;
}

async function ensureSupplier(client: Client, orgId: string, supplierId: string): Promise<void> {
  const result = await client.query(
    "SELECT 1 FROM public.suppliers WHERE org_id = $1 AND id = $2",
    [orgId, supplierId],
  );
  if (result.rowCount === 0) {
    throw new InventoryError("supplier_not_found", "Supplier not found in this company.");
  }
}

export async function createProduct(
  ctx: TenantContext,
  input: CreateProductInput,
): Promise<ProductSummary> {
  return forTenant(ctx, async (client) => {
    await ensureSupplier(client, ctx.orgId, input.supplierId);
    const id = newId("prod");
    try {
      await client.query(
        `INSERT INTO public.products
           (org_id, id, sku, name, description, unit, unit_cost,
            reorder_point, reorder_quantity, supplier_id, active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          ctx.orgId,
          id,
          input.sku,
          input.name,
          input.description ?? null,
          input.unit,
          input.unitCost,
          input.reorderPoint,
          input.reorderQuantity,
          input.supplierId,
          input.active,
        ],
      );
    } catch (error) {
      if (pgErrorCode(error) === "23505" && pgConstraint(error) === "products_org_sku_key") {
        throw new InventoryError(
          "duplicate_sku",
          "A product with that SKU already exists in this company.",
        );
      }
      if (pgErrorCode(error) === "23503") {
        throw new InventoryError("supplier_not_found", "Supplier not found in this company.");
      }
      throw error;
    }
    const created = await selectProductSummary(client, ctx.orgId, id);
    if (!created) throw new Error("Created product could not be read back");
    return created;
  });
}

export interface UpdateProductPatch {
  name?: string;
  description?: string | null;
  unit?: string;
  unitCost?: number;
  supplierId?: string;
  active?: boolean;
}

export async function updateProduct(
  ctx: TenantContext,
  productId: string,
  patch: UpdateProductPatch,
): Promise<ProductSummary | null> {
  return forTenant(ctx, async (client) => {
    if (patch.supplierId !== undefined) {
      await ensureSupplier(client, ctx.orgId, patch.supplierId);
    }

    const sets: string[] = [];
    const values: unknown[] = [ctx.orgId, productId];
    const set = (column: string, value: unknown) => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    };
    if (patch.name !== undefined) set("name", patch.name);
    if (patch.description !== undefined) set("description", patch.description);
    if (patch.unit !== undefined) set("unit", patch.unit);
    if (patch.unitCost !== undefined) set("unit_cost", patch.unitCost);
    if (patch.supplierId !== undefined) set("supplier_id", patch.supplierId);
    if (patch.active !== undefined) set("active", patch.active);
    sets.push("updated_at = now()");

    try {
      const result = await client.query(
        `UPDATE public.products
         SET ${sets.join(", ")}
         WHERE org_id = $1 AND id = $2`,
        values,
      );
      if (result.rowCount === 0) return null;
    } catch (error) {
      if (pgErrorCode(error) === "23503") {
        throw new InventoryError("supplier_not_found", "Supplier not found in this company.");
      }
      throw error;
    }
    return selectProductSummary(client, ctx.orgId, productId);
  });
}

export async function updateReorderRules(
  ctx: TenantContext,
  productId: string,
  rules: { reorderPoint: number; reorderQuantity: number },
): Promise<ProductSummary | null> {
  return forTenant(ctx, async (client) => {
    const result = await client.query(
      `UPDATE public.products
       SET reorder_point = $3, reorder_quantity = $4, updated_at = now()
       WHERE org_id = $1 AND id = $2`,
      [ctx.orgId, productId, rules.reorderPoint, rules.reorderQuantity],
    );
    if (result.rowCount === 0) return null;
    return selectProductSummary(client, ctx.orgId, productId);
  });
}
