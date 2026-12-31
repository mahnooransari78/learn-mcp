import { forTenant, type TenantContext } from "../db/tenant";
import { decodeCursor, encodeCursor } from "./cursor";
import type { AdjustReason, StockRow } from "./schemas";
import { InventoryError, likePattern, newId, roundMoney, toIso, toNumber } from "./util";

// Stock levels, reorder suggestions, inventory KPIs and manual stock adjustments.
// On-hand is always derived from the stock_movements ledger (see products.ts).

type StockRowRecord = {
  product_id: string;
  sku: string;
  name: string;
  supplier_id: string;
  supplier_name: string;
  unit: string;
  on_hand: number;
  reorder_point: number;
  reorder_quantity: number;
  active: boolean;
};

function toStockRow(row: StockRowRecord): StockRow {
  const onHand = Number(row.on_hand);
  const reorderPoint = Number(row.reorder_point);
  const lowStock = onHand <= reorderPoint;
  return {
    product_id: row.product_id,
    sku: row.sku,
    name: row.name,
    supplier_id: row.supplier_id,
    supplier_name: row.supplier_name,
    unit: row.unit,
    on_hand: onHand,
    reorder_point: reorderPoint,
    reorder_quantity: Number(row.reorder_quantity),
    low_stock: lowStock,
    stock_status: onHand <= 0 ? "out" : lowStock ? "low" : "ok",
    active: row.active,
  };
}

export interface StockLevelsFilters {
  query?: string;
  supplierId?: string;
  lowStockOnly?: boolean;
  includeInactive?: boolean;
  cursor?: string;
  limit: number;
}

export interface StockLevelsPage {
  rows: StockRow[];
  nextCursor: string | null;
}

export async function getStockLevels(
  ctx: TenantContext,
  filters: StockLevelsFilters,
): Promise<StockLevelsPage> {
  const cursor = decodeCursor(filters.cursor, ["sku", "id"]);
  return forTenant(ctx, async (client) => {
    const pattern = filters.query ? likePattern(filters.query) : null;
    const result = await client.query<StockRowRecord>(
      `SELECT p.id AS product_id, p.sku, p.name, p.supplier_id,
              s.name AS supplier_name, p.unit,
              COALESCE(st.on_hand, 0) AS on_hand,
              p.reorder_point, p.reorder_quantity, p.active
       FROM public.products p
       JOIN public.suppliers s ON s.org_id = p.org_id AND s.id = p.supplier_id
       LEFT JOIN (
         SELECT product_id, SUM(quantity_delta)::int AS on_hand
         FROM public.stock_movements
         WHERE org_id = $1
         GROUP BY product_id
       ) st ON st.product_id = p.id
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
    const rows = hasMore ? result.rows.slice(0, filters.limit) : result.rows;
    const last = rows[rows.length - 1];
    return {
      rows: rows.map(toStockRow),
      nextCursor: hasMore && last ? encodeCursor({ sku: last.sku, id: last.product_id }) : null,
    };
  });
}

type ReorderRowRecord = {
  supplier_id: string;
  supplier_name: string;
  supplier_lead_time_days: number;
  supplier_payment_terms: string | null;
  product_id: string;
  sku: string;
  name: string;
  unit: string;
  unit_cost: string;
  on_hand: number;
  reorder_point: number;
  reorder_quantity: number;
};

export interface ReorderRow {
  supplier_id: string;
  supplier_name: string;
  supplier_lead_time_days: number;
  supplier_payment_terms: string | null;
  product_id: string;
  sku: string;
  name: string;
  unit: string;
  unit_cost: number;
  on_hand: number;
  reorder_point: number;
  reorder_quantity: number;
  suggested_quantity: number;
  estimated_cost: number;
}

export interface ReorderPage {
  items: ReorderRow[];
  nextCursor: string | null;
}

// Low-stock active products (on-hand at or below the reorder point), ordered by supplier so
// the caller can group them into one purchase order per supplier.
export async function suggestReorder(
  ctx: TenantContext,
  options: { supplierId?: string; cursor?: string; limit: number },
): Promise<ReorderPage> {
  const cursor = decodeCursor(options.cursor, ["supplier_name", "sku", "id"]);
  return forTenant(ctx, async (client) => {
    const result = await client.query<ReorderRowRecord>(
      `SELECT s.id AS supplier_id, s.name AS supplier_name,
              s.lead_time_days AS supplier_lead_time_days,
              s.payment_terms AS supplier_payment_terms,
              p.id AS product_id, p.sku, p.name, p.unit,
              p.unit_cost::text AS unit_cost,
              COALESCE(st.on_hand, 0) AS on_hand,
              p.reorder_point, p.reorder_quantity
       FROM public.products p
       JOIN public.suppliers s ON s.org_id = p.org_id AND s.id = p.supplier_id
       LEFT JOIN (
         SELECT product_id, SUM(quantity_delta)::int AS on_hand
         FROM public.stock_movements
         WHERE org_id = $1
         GROUP BY product_id
       ) st ON st.product_id = p.id
       WHERE p.org_id = $1
         AND p.active = true
         AND COALESCE(st.on_hand, 0) <= p.reorder_point
         AND ($2::text IS NULL OR p.supplier_id = $2)
         AND ($3::text IS NULL OR (s.name, p.sku, p.id) > ($3::text, $4::text, $5::text))
       ORDER BY s.name, p.sku, p.id
       LIMIT $6`,
      [
        ctx.orgId,
        options.supplierId ?? null,
        cursor?.supplier_name ?? null,
        cursor?.sku ?? null,
        cursor?.id ?? null,
        options.limit + 1,
      ],
    );
    const hasMore = result.rows.length > options.limit;
    const rows = hasMore ? result.rows.slice(0, options.limit) : result.rows;
    const last = rows[rows.length - 1];
    const items: ReorderRow[] = rows.map((row) => {
      const onHand = Number(row.on_hand);
      const reorderPoint = Number(row.reorder_point);
      const reorderQuantity = Number(row.reorder_quantity);
      const unitCost = toNumber(row.unit_cost);
      // Order at least the product's reorder quantity, and enough to get back above the
      // reorder point if the product is further below it than that.
      const suggestedQuantity = Math.max(reorderQuantity, reorderPoint - onHand);
      return {
        supplier_id: row.supplier_id,
        supplier_name: row.supplier_name,
        supplier_lead_time_days: Number(row.supplier_lead_time_days),
        supplier_payment_terms: row.supplier_payment_terms,
        product_id: row.product_id,
        sku: row.sku,
        name: row.name,
        unit: row.unit,
        unit_cost: unitCost,
        on_hand: onHand,
        reorder_point: reorderPoint,
        reorder_quantity: reorderQuantity,
        suggested_quantity: suggestedQuantity,
        estimated_cost: roundMoney(suggestedQuantity * unitCost),
      };
    });
    return {
      items,
      nextCursor:
        hasMore && last
          ? encodeCursor({ supplier_name: last.supplier_name, sku: last.sku, id: last.product_id })
          : null,
    };
  });
}

export interface InventoryTrendPoint {
  week_start: string;
  inventory_value: number;
  low_stock_count: number;
  purchase_orders_created: number;
  deliveries_received: number;
}

export interface InventoryKpis {
  inventory_value: number;
  low_stock_count: number;
  pending_approvals: number;
  open_purchase_orders: number;
  overdue_deliveries: number;
  active_products: number;
  suppliers: number;
  trends: InventoryTrendPoint[];
}

export async function getInventoryKpis(ctx: TenantContext): Promise<InventoryKpis> {
  return forTenant(ctx, async (client) => {
    const result = await client.query<{
      inventory_value: string;
      low_stock_count: number;
      pending_approvals: number;
      open_purchase_orders: number;
      overdue_deliveries: number;
      active_products: number;
      suppliers: number;
    }>(
      `WITH stock AS (
         SELECT p.id, p.unit_cost, p.reorder_point, p.active,
                COALESCE(st.on_hand, 0) AS on_hand
         FROM public.products p
         LEFT JOIN (
           SELECT product_id, SUM(quantity_delta)::int AS on_hand
           FROM public.stock_movements
           WHERE org_id = $1
           GROUP BY product_id
         ) st ON st.product_id = p.id
         WHERE p.org_id = $1
       )
       SELECT
         COALESCE((SELECT ROUND(SUM(GREATEST(on_hand, 0) * unit_cost), 2)
                   FROM stock WHERE active), 0)::text AS inventory_value,
         (SELECT COUNT(*)::int FROM stock WHERE active AND on_hand <= reorder_point)
           AS low_stock_count,
         (SELECT COUNT(*)::int FROM stock WHERE active) AS active_products,
         (SELECT COUNT(*)::int FROM public.suppliers WHERE org_id = $1) AS suppliers,
         (SELECT COUNT(*)::int FROM public.purchase_orders
          WHERE org_id = $1 AND status = 'pending_approval') AS pending_approvals,
         (SELECT COUNT(*)::int FROM public.purchase_orders
          WHERE org_id = $1 AND status IN
            ('draft', 'pending_approval', 'approved', 'sent', 'partially_received'))
           AS open_purchase_orders,
         (SELECT COUNT(*)::int FROM public.purchase_orders
          WHERE org_id = $1 AND status IN ('sent', 'partially_received')
            AND expected_delivery_date < CURRENT_DATE) AS overdue_deliveries`,
      [ctx.orgId],
    );
    const row = result.rows[0];

    // Weekly snapshots for the last 8 weeks (oldest first). Stock history is replayed
    // from the movement ledger as of each week's end, so the last point matches the
    // current KPIs above. Purchase-order activity comes from the order and timeline rows.
    const trendsResult = await client.query<{
      week_start: string;
      inventory_value: string;
      low_stock_count: number;
      purchase_orders_created: number;
      deliveries_received: number;
    }>(
      `WITH weeks AS (
         SELECT gs::date AS week_start
         FROM generate_series(
           date_trunc('week', CURRENT_DATE)::date - interval '7 weeks',
           date_trunc('week', CURRENT_DATE)::date,
           interval '1 week'
         ) AS gs
       ),
       active_products AS (
         SELECT p.id, p.unit_cost, p.reorder_point
         FROM public.products p
         WHERE p.org_id = $1 AND p.active
       ),
       snapshots AS (
         SELECT w.week_start,
                ap.id,
                ap.unit_cost,
                ap.reorder_point,
                COALESCE((
                  SELECT SUM(m.quantity_delta)::int
                  FROM public.stock_movements m
                  WHERE m.org_id = $1
                    AND m.product_id = ap.id
                    AND m.created_at < (w.week_start + 7)::timestamptz
                ), 0) AS on_hand
         FROM weeks w
         CROSS JOIN active_products ap
       ),
       weekly_stock AS (
         SELECT week_start,
                COALESCE(ROUND(SUM(GREATEST(on_hand, 0) * unit_cost), 2), 0)::text AS inventory_value,
                COUNT(*) FILTER (WHERE on_hand <= reorder_point)::int AS low_stock_count
         FROM snapshots
         GROUP BY week_start
       )
       SELECT w.week_start::text AS week_start,
              COALESCE(ws.inventory_value, '0') AS inventory_value,
              COALESCE(ws.low_stock_count, 0)::int AS low_stock_count,
              COALESCE(po.created_count, 0)::int AS purchase_orders_created,
              COALESCE(dr.received_count, 0)::int AS deliveries_received
       FROM weeks w
       LEFT JOIN weekly_stock ws ON ws.week_start = w.week_start
       LEFT JOIN (
         SELECT date_trunc('week', created_at)::date AS week_start,
                COUNT(*)::int AS created_count
         FROM public.purchase_orders
         WHERE org_id = $1
         GROUP BY 1
       ) po ON po.week_start = w.week_start
       LEFT JOIN (
         SELECT date_trunc('week', created_at)::date AS week_start,
                COUNT(*)::int AS received_count
         FROM public.purchase_order_events
         WHERE org_id = $1 AND type = 'delivery_received'
         GROUP BY 1
       ) dr ON dr.week_start = w.week_start
       ORDER BY w.week_start`,
      [ctx.orgId],
    );

    return {
      inventory_value: toNumber(row?.inventory_value),
      low_stock_count: Number(row?.low_stock_count ?? 0),
      pending_approvals: Number(row?.pending_approvals ?? 0),
      open_purchase_orders: Number(row?.open_purchase_orders ?? 0),
      overdue_deliveries: Number(row?.overdue_deliveries ?? 0),
      active_products: Number(row?.active_products ?? 0),
      suppliers: Number(row?.suppliers ?? 0),
      trends: trendsResult.rows.map((trend) => ({
        week_start: trend.week_start,
        inventory_value: toNumber(trend.inventory_value),
        low_stock_count: Number(trend.low_stock_count ?? 0),
        purchase_orders_created: Number(trend.purchase_orders_created ?? 0),
        deliveries_received: Number(trend.deliveries_received ?? 0),
      })),
    };
  });
}

export interface StockPosition {
  productId: string;
  sku: string;
  name: string;
  reorderPoint: number;
  onHand: number;
}

// Used before asking for confirmation, so the summary can show the resulting on-hand and
// refuse an adjustment that would go negative before the person is asked to confirm.
export async function getStockPosition(
  ctx: TenantContext,
  productId: string,
): Promise<StockPosition | null> {
  return forTenant(ctx, async (client) => {
    const result = await client.query<{
      id: string;
      sku: string;
      name: string;
      reorder_point: number;
      on_hand: number;
    }>(
      `SELECT p.id, p.sku, p.name, p.reorder_point,
              COALESCE((
                SELECT SUM(m.quantity_delta)::int
                FROM public.stock_movements m
                WHERE m.org_id = p.org_id AND m.product_id = p.id
              ), 0) AS on_hand
       FROM public.products p
       WHERE p.org_id = $1 AND p.id = $2`,
      [ctx.orgId, productId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      productId: row.id,
      sku: row.sku,
      name: row.name,
      reorderPoint: Number(row.reorder_point),
      onHand: Number(row.on_hand),
    };
  });
}

export interface AdjustmentMovement {
  id: string;
  product_id: string;
  sku: string;
  product_name: string;
  quantity_delta: number;
  reason: AdjustReason;
  note: string | null;
  created_at: string;
}

export interface AdjustmentResult {
  movement: AdjustmentMovement;
  previous_on_hand: number;
  on_hand: number;
  low_stock: boolean;
}

export async function adjustStock(
  ctx: TenantContext,
  input: {
    productId: string;
    quantityDelta: number;
    reason: AdjustReason;
    note: string | null;
    userId: string;
  },
): Promise<AdjustmentResult> {
  return forTenant(ctx, async (client) => {
    // Lock the product row so two adjustments on the same product cannot both pass the
    // non-negative check against the same on-hand value.
    const current = await client.query<{
      id: string;
      sku: string;
      name: string;
      reorder_point: number;
      on_hand: number;
    }>(
      `SELECT p.id, p.sku, p.name, p.reorder_point,
              COALESCE((
                SELECT SUM(m.quantity_delta)::int
                FROM public.stock_movements m
                WHERE m.org_id = p.org_id AND m.product_id = p.id
              ), 0) AS on_hand
       FROM public.products p
       WHERE p.org_id = $1 AND p.id = $2
       FOR UPDATE`,
      [ctx.orgId, input.productId],
    );
    const row = current.rows[0];
    if (!row) {
      throw new InventoryError("not_found", "Product not found in this company.");
    }

    const previousOnHand = Number(row.on_hand);
    const onHand = previousOnHand + input.quantityDelta;
    if (onHand < 0) {
      throw new InventoryError(
        "negative_stock",
        `Stock adjustment refused: on-hand is ${previousOnHand}, so a change of ` +
          `${input.quantityDelta} would make it negative.`,
      );
    }

    const movementId = newId("mv");
    const inserted = await client.query<{ created_at: Date | string }>(
      `INSERT INTO public.stock_movements
         (org_id, id, product_id, quantity_delta, reason, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING created_at`,
      [
        ctx.orgId,
        movementId,
        input.productId,
        input.quantityDelta,
        input.reason,
        input.note,
        input.userId,
      ],
    );

    return {
      movement: {
        id: movementId,
        product_id: input.productId,
        sku: row.sku,
        product_name: row.name,
        quantity_delta: input.quantityDelta,
        reason: input.reason,
        note: input.note,
        created_at: toIso(inserted.rows[0]?.created_at),
      },
      previous_on_hand: previousOnHand,
      on_hand: onHand,
      low_stock: onHand <= Number(row.reorder_point),
    };
  });
}
