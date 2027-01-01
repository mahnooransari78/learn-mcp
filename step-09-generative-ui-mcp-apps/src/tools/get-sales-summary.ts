import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { SalesStore, SalesSummary } from "../sales/store";
import { widgetUri } from "../ui/widgets";
import { dateOnly, isOrderedDateRange } from "./date-range";
import { logDatabaseFailure, toolError } from "./errors";

const InputSchema = z
  .object({
    by: z
      .enum(["month", "product", "customer"])
      .describe("How to group totals: month, product, or customer."),
    start_date: dateOnly.optional().describe("Only include orders on or after this date (YYYY-MM-DD)."),
    end_date: dateOnly.optional().describe("Only include orders on or before this date (YYYY-MM-DD)."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .default(12)
      .describe("How many rows to return (default 12, max 50)."),
  })
  .refine(isOrderedDateRange, {
    message: "start_date must be on or before end_date.",
    path: ["end_date"],
  });

const OutputSchema = z.object({
  by: z.enum(["month", "product", "customer"]),
  rows: z.array(z.record(z.string(), z.unknown())),
});

// Switch on summary.by before mapping, so each branch sees its own row type
// (SalesSummary is a discriminated union on `by`).
function renderSummary(summary: SalesSummary): string {
  if (summary.rows.length === 0) {
    return `No sales data matched those filters (grouped by ${summary.by}).`;
  }

  const header = `Sales summary by ${summary.by} (${summary.rows.length} row${summary.rows.length === 1 ? "" : "s"}):`;

  switch (summary.by) {
    case "month": {
      const lines = summary.rows.map(
        (row) => `- ${row.month} | orders ${row.order_count} | revenue ${row.revenue}`,
      );
      return [header, ...lines].join("\n");
    }
    case "product": {
      const lines = summary.rows.map(
        (row) =>
          `- ${row.name} (product_id ${row.product_id}) | orders ${row.order_count} | ` +
          `quantity ${row.total_quantity} | revenue ${row.total_revenue}`,
      );
      return [header, ...lines].join("\n");
    }
    case "customer": {
      const lines = summary.rows.map(
        (row) =>
          `- ${row.name} <${row.email}> (customer_id ${row.customer_id}) | ` +
          `orders ${row.order_count} | spent ${row.total_spent}`,
      );
      return [header, ...lines].join("\n");
    }
  }
}

export function registerGetSalesSummary(server: McpServer, store: SalesStore) {
  registerAppTool(
    server,
    "get_sales_summary",
    {
      title: "Get sales summary",
      description:
        "Show sales totals as a bar chart (MCP Apps widget), grouped by month, product or " +
        "customer. Use it for aggregate and trend questions: 'how much did we sell each " +
        "month', 'what are our top products', 'who are our best customers', 'revenue this " +
        "quarter'. Each row holds the counts and money totals for one month, product or " +
        "customer; it never returns individual orders. " +
        "It is also the place to get the customer_id and product_id values that list_orders, " +
        "create_order and the order form need. Optional start_date/end_date choose which " +
        "orders are counted, and limit sets how many rows the chart shows. " +
        "For a list of specific orders call list_orders; to enter a new order call " +
        "show_order_form.",
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: widgetUri("sales-chart") } },
    },
    async (input) => {
      try {
        const summary = await store.getSalesSummary(input.by, {
          start_date: input.start_date,
          end_date: input.end_date,
          limit: input.limit,
        });

        return {
          content: [{ type: "text" as const, text: renderSummary(summary) }],
          structuredContent: summary,
        };
      } catch (error) {
        logDatabaseFailure("get_sales_summary", error);
        return toolError("Failed to get sales summary. Try again in a moment.");
      }
    },
  );
}
