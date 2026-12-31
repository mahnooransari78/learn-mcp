import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { TenantContext } from "../db/tenant";
import {
  createProduct,
  getProduct,
  listProducts,
  updateProduct,
  updateReorderRules,
  type UpdateProductPatch,
} from "../inventory/products";
import {
  ProductSummarySchema,
  StockMovementSchema,
  cursorSchema,
  idSchema,
  moneySchema,
  skuSchema,
  type ProductSummary,
  type StockMovement,
} from "../inventory/schemas";
import type { Identity } from "../tenant";
import { UNTRUSTED_INLINE_NOTICE, untrustedInline } from "../untrusted";
import { enforceWriteLimit } from "./write-limit";
import { inventoryFailure, managerOnly } from "./inventory-helpers";

const SearchProductsInput = z.object({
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

const SearchProductsOutput = z.object({
  products: z.array(ProductSummarySchema),
  count: z.number().int(),
  next_cursor: z.string().nullable(),
});

export function formatSearchProductsText(
  products: ProductSummary[],
  nextCursor: string | null,
): string {
  const lines = products.map(
    (product) =>
      `${product.id} | ${product.sku} | ${untrustedInline(product.name)} | ` +
      `${untrustedInline(product.supplier_name)} (${product.supplier_id}) | ` +
      `on hand ${product.on_hand} | reorder at ${product.reorder_point} | ` +
      `${product.low_stock ? "LOW STOCK" : "ok"}${product.active ? "" : " | inactive"}`,
  );
  return products.length === 0
    ? "No products matched in this company."
    : [
        UNTRUSTED_INLINE_NOTICE,
        `Products (${products.length} shown; id | SKU | name | supplier | stock):`,
        ...lines,
        nextCursor
          ? `More results are available: call again with cursor "${nextCursor}".`
          : "No more results.",
      ].join("\n");
}

export function formatProductDetailText(
  product: ProductSummary,
  movements: StockMovement[],
): string {
  const movementLines = movements.map(
    (movement) =>
      `${movement.created_at} | ${movement.quantity_delta >= 0 ? "+" : ""}${movement.quantity_delta} | ` +
      `${movement.reason}${movement.po_number ? ` ${untrustedInline(movement.po_number)}` : ""}` +
      `${movement.note ? ` | ${untrustedInline(movement.note)}` : ""}`,
  );
  return [
    UNTRUSTED_INLINE_NOTICE,
    `Product ${product.sku} (${product.id}) | ${untrustedInline(product.name)}`,
    `Supplier: ${untrustedInline(product.supplier_name)} (${product.supplier_id})`,
    `Unit: ${untrustedInline(product.unit)} | Unit cost: $${product.unit_cost.toFixed(2)}`,
    `On hand: ${product.on_hand} (reorder at ${product.reorder_point}, order ${product.reorder_quantity}) ` +
      `| ${product.low_stock ? "LOW STOCK" : "ok"} | ${product.active ? "active" : "inactive"}`,
    product.description ? `Description: ${untrustedInline(product.description)}` : "Description: none",
    movements.length === 0
      ? "No stock movements recorded."
      : `Recent stock movements (${movements.length} shown):\n${movementLines.join("\n")}`,
  ].join("\n");
}

export function formatCreatedProductText(product: ProductSummary): string {
  return (
    `Created product ${product.id} (${product.sku}, ${untrustedInline(product.name)}) for supplier ` +
    `${untrustedInline(product.supplier_name)} (${product.supplier_id}): unit cost ` +
    `$${product.unit_cost.toFixed(2)}, reorder at ${product.reorder_point}, order ` +
    `${product.reorder_quantity}. On hand is ${product.on_hand}.`
  );
}

export function formatUpdatedProductText(product: ProductSummary): string {
  return (
    `Updated product ${product.id} (${product.sku}, ${untrustedInline(product.name)}): ` +
    `unit cost $${product.unit_cost.toFixed(2)}, supplier ` +
    `${untrustedInline(product.supplier_name)} (${product.supplier_id}), ` +
    `${product.active ? "active" : "inactive"}, on hand ${product.on_hand}.`
  );
}

export function formatUpdatedReorderRulesText(product: ProductSummary): string {
  return (
    `Updated reorder rules for ${product.id} (${product.sku}, ${untrustedInline(product.name)}): ` +
    `reorder at ${product.reorder_point}, order ${product.reorder_quantity}. ` +
    `On hand is ${product.on_hand}${product.low_stock ? " (LOW STOCK)" : ""}.`
  );
}

export function registerSearchProducts(
  server: McpServer,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "search_products",
    {
      title: "Search products",
      description:
        "Search this company's products by name, SKU or description, with optional supplier " +
        "and low-stock filters. Returns each product's supplier, unit cost, on-hand quantity, " +
        "reorder point and low-stock flag. Paginated with a cursor. Read-only, scoped to the " +
        "signed-in company.",
      inputSchema: SearchProductsInput,
      outputSchema: SearchProductsOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input) => {
      try {
        const page = await listProducts(tenantCtx, {
          query: input.query,
          supplierId: input.supplier_id,
          lowStockOnly: input.low_stock,
          includeInactive: input.include_inactive,
          cursor: input.cursor,
          limit: input.limit,
        });
        const text = formatSearchProductsText(page.products, page.nextCursor);
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: {
            products: page.products,
            count: page.products.length,
            next_cursor: page.nextCursor,
          },
        };
      } catch (error) {
        return inventoryFailure(
          "search_products",
          error,
          "Could not search products. Try again in a moment.",
        );
      }
    },
  );
}

const GetProductInput = z.object({
  product_id: idSchema.describe("Product id from search_products or get_stock_levels."),
});

const GetProductOutput = z.object({
  product: ProductSummarySchema,
  movements: z.array(StockMovementSchema),
});

export function registerGetProduct(
  server: McpServer,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "get_product",
    {
      title: "Get a product",
      description:
        "Return one product's details, supplier, on-hand quantity, reorder rules and its 20 " +
        "most recent stock movements. Read-only, scoped to the signed-in company; a product " +
        "from another company is reported as not found.",
      inputSchema: GetProductInput,
      outputSchema: GetProductOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async ({ product_id }) => {
      try {
        const detail = await getProduct(tenantCtx, product_id);
        if (!detail) return { isError: true as const, content: [{ type: "text" as const, text: "Product not found in this company." }] };
        const { product, movements } = detail;
        const text = formatProductDetailText(product, movements);
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: { product, movements },
        };
      } catch (error) {
        return inventoryFailure(
          "get_product",
          error,
          "Could not read the product. Try again in a moment.",
        );
      }
    },
  );
}

const CreateProductInput = z.object({
  sku: skuSchema,
  name: z.string().trim().min(1).max(200).describe("Product name."),
  description: z
    .string()
    .trim()
    .max(1000)
    .nullable()
    .optional()
    .describe("Optional description (omit or null for none)."),
  unit: z.string().trim().min(1).max(32).default("each").describe("Selling unit (default each)."),
  unit_cost: moneySchema.describe("Unit cost in company currency (at most 2 decimal places)."),
  reorder_point: z
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .default(0)
    .describe("Stock level at or below which the product is low (default 0)."),
  reorder_quantity: z
    .number()
    .int()
    .min(1)
    .max(1_000_000)
    .default(1)
    .describe("Default quantity to order when reordering (default 1)."),
  supplier_id: idSchema.describe("Primary supplier id from list_suppliers."),
  active: z.boolean().default(true).describe("Whether the product is active (default true)."),
});

const ProductOutput = z.object({ product: ProductSummarySchema });

export function registerCreateProduct(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "create_product",
    {
      title: "Create a product",
      description:
        "Manager-only. Creates a product in this company with a unique SKU, primary supplier, " +
        "unit cost and reorder rules. Staff get a 403 error. Starts with zero stock on hand.",
      inputSchema: CreateProductInput,
      outputSchema: ProductOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input) => {
      const denied = managerOnly(identity, "create products");
      if (denied) return denied;
      const limited = await enforceWriteLimit("create_product");
      if (limited) return limited;
      try {
        const product = await createProduct(tenantCtx, {
          sku: input.sku,
          name: input.name,
          description: input.description ? input.description : null,
          unit: input.unit,
          unitCost: input.unit_cost,
          reorderPoint: input.reorder_point,
          reorderQuantity: input.reorder_quantity,
          supplierId: input.supplier_id,
          active: input.active,
        });
        const text = formatCreatedProductText(product);
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: { product },
        };
      } catch (error) {
        return inventoryFailure(
          "create_product",
          error,
          "Could not create the product. Check the values and try again.",
        );
      }
    },
  );
}

const UpdateProductInput = z.object({
  product_id: idSchema.describe("Product id to update."),
  name: z.string().trim().min(1).max(200).optional().describe("New product name."),
  description: z
    .string()
    .trim()
    .max(1000)
    .nullable()
    .optional()
    .describe("New description, or null to clear it."),
  unit: z.string().trim().min(1).max(32).optional().describe("New unit."),
  unit_cost: moneySchema.optional().describe("New unit cost (at most 2 decimal places)."),
  supplier_id: idSchema.optional().describe("New primary supplier id."),
  active: z.boolean().optional().describe("Set false to mark the product inactive."),
});

export function registerUpdateProduct(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "update_product",
    {
      title: "Update a product",
      description:
        "Manager-only. Updates a product's name, description, unit, unit cost, primary " +
        "supplier or active flag. SKU is not changed here. Staff get a 403 error. Returns the " +
        "updated product.",
      inputSchema: UpdateProductInput,
      outputSchema: ProductOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input) => {
      const denied = managerOnly(identity, "update products");
      if (denied) return denied;

      const patch: UpdateProductPatch = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.description !== undefined) {
        patch.description = input.description ? input.description : null;
      }
      if (input.unit !== undefined) patch.unit = input.unit;
      if (input.unit_cost !== undefined) patch.unitCost = input.unit_cost;
      if (input.supplier_id !== undefined) patch.supplierId = input.supplier_id;
      if (input.active !== undefined) patch.active = input.active;
      if (Object.keys(patch).length === 0) {
        return {
          isError: true as const,
          content: [{ type: "text" as const, text: "Provide at least one field to update." }],
        };
      }

      const limited = await enforceWriteLimit("update_product");
      if (limited) return limited;
      try {
        const product = await updateProduct(tenantCtx, input.product_id, patch);
        if (!product) {
          return {
            isError: true as const,
            content: [{ type: "text" as const, text: "Product not found in this company." }],
          };
        }
        const text = formatUpdatedProductText(product);
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: { product },
        };
      } catch (error) {
        return inventoryFailure(
          "update_product",
          error,
          "Could not update the product. Check the values and try again.",
        );
      }
    },
  );
}

const UpdateReorderRulesInput = z.object({
  product_id: idSchema.describe("Product id whose reorder rules should change."),
  reorder_point: z
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .describe("Stock level at or below which the product is low."),
  reorder_quantity: z
    .number()
    .int()
    .min(1)
    .max(1_000_000)
    .describe("Default quantity to order when reordering."),
});

export function registerUpdateReorderRules(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "update_reorder_rules",
    {
      title: "Update reorder rules",
      description:
        "Manager-only. Updates a product's reorder point and reorder quantity. Staff get a " +
        "403 error. Returns the updated product with its current on-hand quantity and " +
        "low-stock flag.",
      inputSchema: UpdateReorderRulesInput,
      outputSchema: ProductOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input) => {
      const denied = managerOnly(identity, "update reorder rules");
      if (denied) return denied;
      const limited = await enforceWriteLimit("update_reorder_rules");
      if (limited) return limited;
      try {
        const product = await updateReorderRules(tenantCtx, input.product_id, {
          reorderPoint: input.reorder_point,
          reorderQuantity: input.reorder_quantity,
        });
        if (!product) {
          return {
            isError: true as const,
            content: [{ type: "text" as const, text: "Product not found in this company." }],
          };
        }
        const text = formatUpdatedReorderRulesText(product);
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: { product },
        };
      } catch (error) {
        return inventoryFailure(
          "update_reorder_rules",
          error,
          "Could not update the reorder rules. Try again in a moment.",
        );
      }
    },
  );
}
