import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import {
  CONFIRMATION_WORD_TOOL_NOTE,
  confirmableOutput,
  confirmationTokenSchema,
  confirmationWordSchema,
  type ConfirmationService,
} from "../confirmation";
import type { TenantContext } from "../db/tenant";
import {
  adjustStock,
  getInventoryKpis,
  getStockLevels,
  getStockPosition,
  suggestReorder,
} from "../inventory/stock";
import { AdjustReasonSchema, StockRowSchema, cursorSchema, idSchema, type StockRow } from "../inventory/schemas";
import type { Identity } from "../tenant";
import { widgetUri } from "../ui/widgets";
import { UNTRUSTED_INLINE_NOTICE, untrustedInline } from "../untrusted";
import type { AppToolConfig } from "./app-tool-config";
import { toolError } from "./errors";
import { inventoryFailure, managerOnly } from "./inventory-helpers";
import { enforceWriteLimit } from "./write-limit";

const GetStockLevelsInput = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("Match product name, SKU or description (case-insensitive)."),
  supplier_id: idSchema.optional().describe("Only products from this supplier."),
  low_stock: z
    .boolean()
    .default(false)
    .describe("Only products at or below their reorder point (default false)."),
  include_inactive: z
    .boolean()
    .default(false)
    .describe("Include products marked inactive (default excludes them)."),
  cursor: cursorSchema,
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(25)
    .describe("Page size from 1 to 50 (default 25)."),
});

const GetStockLevelsOutput = z.object({
  rows: z.array(StockRowSchema),
  count: z.number().int(),
  next_cursor: z.string().nullable(),
});

export function formatStockLevelsText(rows: StockRow[], nextCursor: string | null): string {
  const lines = rows.map(
    (row) =>
      `${row.product_id} | ${row.sku} | ${untrustedInline(row.name)} | ` +
      `${untrustedInline(row.supplier_name)} (${row.supplier_id}) | ` +
      `on hand ${row.on_hand} | reorder at ${row.reorder_point} | ${row.stock_status}` +
      `${row.active ? "" : " | inactive"}`,
  );
  return rows.length === 0
    ? "No stock rows matched in this company."
    : [
        UNTRUSTED_INLINE_NOTICE,
        `Stock levels (${rows.length} shown; product_id | SKU | name | supplier | stock):`,
        ...lines,
        nextCursor
          ? `More results are available: call again with cursor "${nextCursor}".`
          : "No more results.",
      ].join("\n");
}

export function registerGetStockLevels(
  server: McpServer,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  const config: AppToolConfig<typeof GetStockLevelsInput, typeof GetStockLevelsOutput> = {
    title: "Get stock levels",
    description:
      "Use when the user asks what is low on stock, wants a stock table or asks to see a " +
      "supplier's products (for example \"what's low on stock?\" or \"show me Brightline's " +
      "products\"). Opens the stock-table widget: searchable and filterable stock rows with " +
      "supplier, on-hand quantity, reorder point and status badges, paged with Load more. " +
      "Filter by search text, supplier or low-stock only; pass next_cursor to fetch the next " +
      "page. Read-only, scoped to the signed-in company.",
    inputSchema: GetStockLevelsInput,
    outputSchema: GetStockLevelsOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { resourceUri: widgetUri("stock-table") } },
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "get_stock_levels",
    config,
    async (input) => {
      try {
        const page = await getStockLevels(tenantCtx, {
          query: input.query,
          supplierId: input.supplier_id,
          lowStockOnly: input.low_stock,
          includeInactive: input.include_inactive,
          cursor: input.cursor,
          limit: input.limit,
        });
        const text = formatStockLevelsText(page.rows, page.nextCursor);
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: {
            rows: page.rows,
            count: page.rows.length,
            next_cursor: page.nextCursor,
          },
        };
      } catch (error) {
        return inventoryFailure(
          "get_stock_levels",
          error,
          "Could not read stock levels. Try again in a moment.",
        );
      }
    },
  );
}

const ReorderItemSchema = z.object({
  supplier_id: z.string(),
  supplier_name: z.string(),
  supplier_lead_time_days: z.number().int(),
  supplier_payment_terms: z.string().nullable(),
  product_id: z.string(),
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  unit_cost: z.number(),
  on_hand: z.number().int(),
  reorder_point: z.number().int(),
  reorder_quantity: z.number().int(),
  suggested_quantity: z.number().int(),
  estimated_cost: z.number(),
});

const SuggestReorderInput = z.object({
  supplier_id: idSchema.optional().describe("Only suggest reorders for this supplier."),
  cursor: cursorSchema,
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(25)
    .describe("Page size from 1 to 50 (default 25)."),
});

const SuggestReorderOutput = z.object({
  items: z.array(ReorderItemSchema),
  count: z.number().int(),
  next_cursor: z.string().nullable(),
});

type ReorderItem = z.infer<typeof ReorderItemSchema>;

export function formatReorderSuggestionsText(
  items: ReorderItem[],
  nextCursor: string | null,
): string {
  const groups = new Map<string, ReorderItem[]>();
  for (const item of items) {
    const group = groups.get(item.supplier_id);
    if (group) group.push(item);
    else groups.set(item.supplier_id, [item]);
  }
  const sections: string[] = [];
  for (const groupItems of groups.values()) {
    const first = groupItems[0]!;
    sections.push(
      `${untrustedInline(first.supplier_name)} (${first.supplier_id}) | lead time ` +
        `${first.supplier_lead_time_days} days | terms ` +
        `${first.supplier_payment_terms ? untrustedInline(first.supplier_payment_terms) : "not set"}`,
    );
    for (const item of groupItems) {
      sections.push(
        `  ${item.product_id} | ${item.sku} | ${untrustedInline(item.name)} | on hand ` +
          `${item.on_hand} / reorder at ${item.reorder_point} | order ` +
          `${item.suggested_quantity} ${untrustedInline(item.unit)} | ` +
          `$${item.unit_cost.toFixed(2)} each | est. $${item.estimated_cost.toFixed(2)}`,
      );
    }
  }
  const estimatedTotal = items.reduce((sum, item) => sum + item.estimated_cost, 0);
  return items.length === 0
    ? "No active products are at or below their reorder point in this company."
    : [
        UNTRUSTED_INLINE_NOTICE,
        `Reorder suggestions (${items.length} items, estimated total $${estimatedTotal.toFixed(2)}):`,
        ...sections,
        nextCursor
          ? `More suggestions are available: call again with cursor "${nextCursor}".`
          : "No more suggestions.",
      ].join("\n");
}

export function registerSuggestReorder(
  server: McpServer,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  const config: AppToolConfig<typeof SuggestReorderInput, typeof SuggestReorderOutput> = {
    title: "Suggest reorders",
    description:
      "Use when the user asks what to reorder or wants help ordering more of a product (for " +
      "example \"what should I reorder?\" or \"help me order more of X\"). Opens the " +
      "reorder-form widget: low-stock active products grouped by supplier with lead time, " +
      "payment terms, suggested quantities, editable quantities, estimated totals and a " +
      "button that calls create_purchase_order with confirmation. Filter by supplier and " +
      "paginate with next_cursor. Read-only, scoped to the signed-in company.",
    inputSchema: SuggestReorderInput,
    outputSchema: SuggestReorderOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { resourceUri: widgetUri("reorder-form") } },
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "suggest_reorder",
    config,
    async (input) => {
      try {
        const page = await suggestReorder(tenantCtx, {
          supplierId: input.supplier_id,
          cursor: input.cursor,
          limit: input.limit,
        });
        const text = formatReorderSuggestionsText(page.items, page.nextCursor);
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: {
            items: page.items,
            count: page.items.length,
            next_cursor: page.nextCursor,
          },
        };
      } catch (error) {
        return inventoryFailure(
          "suggest_reorder",
          error,
          "Could not suggest reorders. Try again in a moment.",
        );
      }
    },
  );
}

const InventoryTrendPointSchema = z.object({
  week_start: z.string().describe("Monday of the week, YYYY-MM-DD."),
  inventory_value: z.number(),
  low_stock_count: z.number().int(),
  purchase_orders_created: z.number().int(),
  deliveries_received: z.number().int(),
});

const InventoryKpisSchema = z.object({
  inventory_value: z.number(),
  low_stock_count: z.number().int(),
  pending_approvals: z.number().int(),
  open_purchase_orders: z.number().int(),
  overdue_deliveries: z.number().int(),
  active_products: z.number().int(),
  suppliers: z.number().int(),
  trends: z.array(InventoryTrendPointSchema).describe("Weekly snapshots for the last 8 weeks, oldest first."),
});

const GetInventoryKpisInput = z.object({});

export function registerGetInventoryKpis(
  server: McpServer,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  const config: AppToolConfig<typeof GetInventoryKpisInput, typeof InventoryKpisSchema> = {
    title: "Get inventory KPIs",
    description:
      "Use when the user asks how inventory is doing or wants the stock overview (for " +
      "example \"how is inventory doing?\" or \"give me the stock overview\"). Opens the " +
      "kpi-dashboard widget: inventory value, low-stock count, pending approvals, open " +
      "purchase orders, overdue deliveries, active products, suppliers and recent weekly " +
      "trends. Read-only, scoped to the signed-in company.",
    inputSchema: GetInventoryKpisInput,
    outputSchema: InventoryKpisSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { resourceUri: widgetUri("kpi-dashboard") } },
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "get_inventory_kpis",
    config,
    async () => {
      try {
        const kpis = await getInventoryKpis(tenantCtx);
        const text =
          `Inventory KPIs: inventory value $${kpis.inventory_value.toFixed(2)}, ` +
          `low-stock products ${kpis.low_stock_count}, pending approvals ${kpis.pending_approvals}, ` +
          `open purchase orders ${kpis.open_purchase_orders}, overdue deliveries ` +
          `${kpis.overdue_deliveries}, active products ${kpis.active_products}, ` +
          `suppliers ${kpis.suppliers}; ${kpis.trends.length} weekly trend points included.`;
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: kpis,
        };
      } catch (error) {
        return inventoryFailure(
          "get_inventory_kpis",
          error,
          "Could not read inventory KPIs. Try again in a moment.",
        );
      }
    },
  );
}

const AdjustStockInput = z.object({
  product_id: idSchema.describe("Product id whose stock should be adjusted."),
  quantity_delta: z
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((value) => value !== 0, "Use a non-zero whole number.")
    .describe("Change to on-hand quantity: positive adds stock, negative removes it."),
  reason: AdjustReasonSchema.describe("Why the stock is changing: adjustment, count or return."),
  note: z
    .string()
    .trim()
    .max(1000)
    .nullable()
    .optional()
    .describe("Optional note explaining the adjustment."),
  confirmation_token: confirmationTokenSchema,
  confirmation_word: confirmationWordSchema,
});

const AdjustmentMovementSchema = z.object({
  id: z.string(),
  product_id: z.string(),
  sku: z.string(),
  product_name: z.string(),
  quantity_delta: z.number().int(),
  reason: AdjustReasonSchema,
  note: z.string().nullable(),
  created_at: z.string(),
});

const AdjustmentResultSchema = z.object({
  movement: AdjustmentMovementSchema,
  previous_on_hand: z.number().int(),
  on_hand: z.number().int(),
  low_stock: z.boolean(),
});

export type AdjustmentResult = z.infer<typeof AdjustmentResultSchema>;

export function formatAdjustedStockText(result: AdjustmentResult): string {
  return (
    `Adjusted ${result.movement.sku} (${result.movement.product_id}, ` +
    `${untrustedInline(result.movement.product_name)}) ` +
    `by ${result.movement.quantity_delta >= 0 ? "+" : ""}${result.movement.quantity_delta} ` +
    `(${result.movement.reason}): on hand ${result.previous_on_hand} -> ${result.on_hand}` +
    `${result.low_stock ? " (LOW STOCK)" : ""}.`
  );
}

export function registerAdjustStock(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "adjust_stock",
    {
      title: "Adjust stock",
      description:
        "Manager-only. Records a stock movement (adjustment, count or return) for one product, " +
        "refusing any change that would make on-hand negative. The person must confirm before " +
        "anything is changed. Staff get a 403 error. " +
        CONFIRMATION_WORD_TOOL_NOTE,
      inputSchema: AdjustStockInput,
      outputSchema: confirmableOutput(AdjustmentResultSchema),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input, toolCtx) => {
      const denied = managerOnly(identity, "adjust stock");
      if (denied) return denied;

      const { confirmation_token, confirmation_word, ...values } = input;
      try {
        const position = await getStockPosition(tenantCtx, input.product_id);
        if (!position) {
          return toolError("Product not found in this company.");
        }
        const resultingOnHand = position.onHand + input.quantity_delta;
        if (resultingOnHand < 0) {
          return toolError(
            `Stock adjustment refused: on-hand is ${position.onHand}, so a change of ` +
              `${input.quantity_delta} would make it negative.`,
          );
        }

        const gate = await confirmation.check({
          ctx: toolCtx,
          token: confirmation_token,
          confirmationWord: confirmation_word,
          action: {
            tool: "adjust_stock",
            args: values,
            summary:
              `Adjust stock for ${position.sku} (${untrustedInline(position.name)}) in ` +
              `${identity.orgId} by ${input.quantity_delta >= 0 ? "+" : ""}${input.quantity_delta}: ` +
              `on hand ${position.onHand} -> ${resultingOnHand}, reason ${input.reason}` +
              `${input.note ? `, note ${untrustedInline(input.note)}` : ""}. ` +
              "This adds a permanent movement to the stock ledger.",
            word: "ADJUST",
            wordLabel: "Confirmation word",
          },
        });
        if (!gate.confirmed) return gate.result;

        const limited = await enforceWriteLimit("adjust_stock");
        if (limited) return limited;

        const result = await adjustStock(tenantCtx, {
          productId: input.product_id,
          quantityDelta: input.quantity_delta,
          reason: input.reason,
          note: input.note ?? null,
          userId: identity.userId,
        });
        const text = formatAdjustedStockText(result);
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: result,
        };
      } catch (error) {
        return inventoryFailure(
          "adjust_stock",
          error,
          "Could not adjust stock. Check the values and try again.",
        );
      }
    },
  );
}
