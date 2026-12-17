import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { InvalidCursorError } from "../sales/cursor";
import type { OrderPage, SalesStore } from "../sales/store";
import { widgetUri } from "../ui/widgets";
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
  registerAppTool(
    server,
    "list_orders",
    {
      title: "List orders",
      description:
        "Show the company's orders as an interactive table (MCP Apps widget). Use it " +
        "whenever the user wants to see, browse or look up individual orders: 'show me the " +
        "last 10 orders', 'what orders came in this week', 'list the orders from March'. Each " +
        "row is one order — date, reference, customer, line count and total — newest first, " +
        "and the widget's Load more button fetches the next page with the same filters. " +
        "Optional start_date, end_date, customer_id and product_id narrow the list; get the " +
        "ids from get_sales_summary. Pages of 20 by default (max 100). " +
        "This tool lists orders, not totals: for revenue by month, top products or best " +
        "customers call get_sales_summary. To enter a new order call show_order_form.",
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: widgetUri("orders-table") } },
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
