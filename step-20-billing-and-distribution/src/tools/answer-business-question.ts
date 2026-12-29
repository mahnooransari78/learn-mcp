import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { SalesStore, BusinessQuestion } from "../sales/store";
import { calendarDate, isOrderedDateRange } from "./date-range";
import { logDatabaseFailure, toolError } from "./errors";
import { UNTRUSTED_INLINE_NOTICE } from "../untrusted";

const InputSchema = z
  .object({
    question: z.enum([
      'category_breakdown',
      'customer_purchase_history',
      'avg_order_value',
      'customer_count',
    ]).describe("The business question to answer"),
    start_date: calendarDate.optional().describe("Optional start date filter (YYYY-MM-DD)"),
    end_date: calendarDate.optional().describe("Optional end date filter (YYYY-MM-DD)"),
    limit: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .optional()
      .describe("Optional result limit (1 to 1000, default 10)"),
  })
  .refine(isOrderedDateRange, {
    message: "start_date must be on or before end_date.",
    path: ["end_date"],
  });

export function registerAnswerBusinessQuestion(server: McpServer, store: SalesStore, scopeChallenge?: ScopeChallengeHandler) {
  server.registerTool(
    "answer_business_question",
    {
      title: "Answer business question",
      description:
        "Run one query from a fixed catalog of pre-built sales queries and return its rows as " +
        "JSON, with no chart and no written summary. Use for category_breakdown, " +
        "customer_purchase_history and one-off row questions the chart and table tools do " +
        "not answer. For a KPI card headline snapshot (revenue, orders, average order value, " +
        "customer count) use get_sales_kpis; for totals by month, product or customer use " +
        "get_sales_summary; for individual orders use list_orders. Optional start_date, " +
        "end_date and limit (max 1000). Read-only. Opens no widget.",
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
      scopeChallenge,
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

        const text = `${UNTRUSTED_INLINE_NOTICE}\n\n${JSON.stringify(result, null, 2)}`;
        return { content: [{ type: "text" as const, text }], structuredContent: { result } };
      } catch (error) {
        logDatabaseFailure("answer_business_question", error);
        return toolError("Failed to answer business question. Try again in a moment.");
      }
    },
  );
}
