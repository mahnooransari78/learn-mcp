import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { InvalidCursorError } from "../sales/cursor";
import type { OrderPage, SalesStore } from "../sales/store";
import { dateOnly, isOrderedDateRange } from "./date-range";
import { logDatabaseFailure, toolError } from "./errors";

const InputSchema = z
  .object({
    start_date: dateOnly.optional().describe("Only orders on or after this date (YYYY-MM-DD)."),
    end_date: dateOnly.optional().describe("Only orders on or before this date (YYYY-MM-DD)."),
    customer_id: z
      .string()
      .uuid()
      .optional()
      .describe("Only orders for this customer. Get ids from get_sales_summary."),
    product_id: z
      .string()
      .uuid()
      .optional()
      .describe(
        "Only orders containing this product. Get ids from get_sales_summary. " +
          "Order totals still cover every line, not just this product.",
      ),
    cursor: z
      .string()
      .max(200)
      .optional()
      .describe("next_cursor from a previous list_orders call. Pass it back unchanged."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(20)
      .describe("How many orders to return (default 20, max 100)."),
  })
  .refine(isOrderedDateRange, {
    message: "start_date must be on or before end_date.",
    path: ["end_date"],
  });

const OutputSchema = z.object({
  orders: z.array(
    z.object({
      order_id: z.string(),
      order_date: z.string(),
      source_ref: z.string(),
      customer_id: z.string(),
      customer_name: z.string(),
      line_count: z.number(),
      total: z.string(),
    }),
  ),
  next_cursor: z.string().nullable(),
  has_more: z.boolean(),
});

// A short text summary: one line per order, with only the fields needed to decide
// what to do next. The full rows are in structuredContent.
function renderOrders(page: OrderPage): string {
  if (page.orders.length === 0) {
    return "No orders matched those filters.";
  }

  const header =
    `${page.orders.length} order${page.orders.length === 1 ? "" : "s"} ` +
    `(newest first${page.has_more ? ", more available" : ""}):`;
  const lines = page.orders.map((order) => {
    const linesLabel = `${order.line_count} line${order.line_count === 1 ? "" : "s"}`;
    return (
      `- ${order.order_date} | ${order.source_ref} | ${order.customer_name} ` +
      `(customer_id ${order.customer_id}) | ${linesLabel} | total ${order.total} | ` +
      `order_id ${order.order_id}`
    );
  });

  const parts = [header, ...lines];
  if (page.next_cursor) {
    parts.push(`next_cursor: ${page.next_cursor}`);
  }
  return parts.join("\n");
}

export function registerListOrders(server: McpServer, store: SalesStore) {
  server.registerTool(
    "list_orders",
    {
      title: "List orders",
      description:
        "List orders for the signed-in company, newest first, with optional date range, " +
        "customer and product filters. Returns one summary row per order (not its line " +
        "items) plus a next_cursor. Pass the cursor back unchanged to get the next page. " +
        "Call get_sales_summary first when you need a customer_id or product_id.",
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        const page = await store.listOrders(input);
        return {
          content: [{ type: "text" as const, text: renderOrders(page) }],
          structuredContent: page,
        };
      } catch (error) {
        if (error instanceof InvalidCursorError) {
          return toolError(
            "That cursor is not valid. Call list_orders again without a cursor to start from the newest order.",
          );
        }
        logDatabaseFailure("list_orders", error);
        return toolError("Failed to list orders. Try again in a moment.");
      }
    },
  );
}
