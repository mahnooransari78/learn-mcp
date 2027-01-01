import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { SalesStore, BusinessQuestion } from "../sales/store";
import { logDatabaseFailure, toolError } from "./errors";

const InputSchema = z.object({
  question: z.enum([
    'monthly_revenue',
    'top_products',
    'best_customers',
    'category_breakdown',
    'recent_orders',
    'customer_purchase_history',
    'avg_order_value',
    'product_sales_count',
    'orders_by_month',
    'customer_count',
  ]).describe("The business question to answer"),
  start_date: z.string().optional().describe("Optional start date filter (YYYY-MM-DD)"),
  end_date: z.string().optional().describe("Optional end date filter (YYYY-MM-DD)"),
  limit: z.number().optional().describe("Optional result limit (max 1000)"),
});

export function registerAnswerBusinessQuestion(server: McpServer, store: SalesStore) {
  server.registerTool(
    "answer_business_question",
    {
      title: "Answer business question",
      description:
        "Run one of a fixed catalog of pre-built sales queries and return raw JSON rows. " +
        "Use it only for catalog questions the widget tools do not cover: category_breakdown, " +
        "avg_order_value, customer_count, orders_by_month, product_sales_count and " +
        "customer_purchase_history. It draws no chart. For revenue by month, top products or " +
        "best customers call get_sales_summary (a bar chart), and for individual orders call " +
        "list_orders (a table).",
      inputSchema: InputSchema,
      outputSchema: z.object({
        result: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        // Hard cap at 1000
        const limit = input.limit ? Math.min(input.limit, 1000) : undefined;

        const result = await store.answerBusinessQuestion(input.question as BusinessQuestion, {
          start_date: input.start_date,
          end_date: input.end_date,
          limit,
        });

        const text = JSON.stringify(result, null, 2);
        return { content: [{ type: "text" as const, text }], structuredContent: { result } };
      } catch (error) {
        logDatabaseFailure("answer_business_question", error);
        return toolError("Failed to answer business question. Try again in a moment.");
      }
    },
  );
}
