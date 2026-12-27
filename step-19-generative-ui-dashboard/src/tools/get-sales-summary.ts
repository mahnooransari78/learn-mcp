import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import type { ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { SalesStore, SalesSummary } from "../sales/store";
import { widgetUri } from "../ui/widgets";
import type { AppToolConfig } from "./app-tool-config";
import { calendarDate, isOrderedDateRange } from "./date-range";
import { logDatabaseFailure, toolError } from "./errors";
import { UNTRUSTED_INLINE_NOTICE, untrustedInline } from "../untrusted";

const InputSchema = z
  .object({
    by: z
      .enum(["month", "product", "customer"])
      .describe("How to group totals: month, product, or customer."),
    start_date: calendarDate.optional().describe("Only include orders on or after this date (YYYY-MM-DD)."),
    end_date: calendarDate.optional().describe("Only include orders on or before this date (YYYY-MM-DD)."),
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
          `- ${untrustedInline(row.name)} (product_id ${row.product_id}) | orders ${row.order_count} | ` +
          `quantity ${row.total_quantity} | revenue ${row.total_revenue}`,
      );
      return [header, UNTRUSTED_INLINE_NOTICE, ...lines].join("\n");
    }
    case "customer": {
      const lines = summary.rows.map(
        (row) =>
          `- ${untrustedInline(row.name)} <${untrustedInline(row.email)}> (customer_id ${row.customer_id}) | ` +
          `orders ${row.order_count} | spent ${row.total_spent}`,
      );
      return [header, UNTRUSTED_INLINE_NOTICE, ...lines].join("\n");
    }
  }
}

export function registerGetSalesSummary(server: McpServer, store: SalesStore, scopeChallenge?: ScopeChallengeHandler) {
  const config: AppToolConfig<typeof InputSchema, typeof OutputSchema> = {
    title: "Get sales summary",
    description:
      "Use when the user asks for a chart of sales totals. Shows sales totals as a bar chart " +
      "(MCP Apps widget), one row per month, product " +
      "or customer. Each row carries that group's order and quantity counts and its money " +
      "totals, plus the customer_id or product_id other tools take as a filter. It never " +
      "returns individual orders. start_date and end_date choose which orders are counted; " +
      "limit sets how many rows the chart shows. Read-only.",
    inputSchema: InputSchema,
    outputSchema: OutputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { resourceUri: widgetUri("sales-chart") } },
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "get_sales_summary",
    config,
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
