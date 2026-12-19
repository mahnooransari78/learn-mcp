import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { SalesStore, DesignComparison } from "../sales/store";
import { logDatabaseFailure, toolError } from "./errors";

const InputSchema = z.object({
  comparison: z.enum([
    'customer_city_consistency',
    'product_category_consistency',
    'price_consistency',
  ]).describe("The normalization comparison to show"),
});

export function registerCompareDesigns(server: McpServer, store: SalesStore, scopeChallenge?: ScopeChallengeHandler) {
  server.registerTool(
    "compare_designs",
    {
      title: "Compare database designs",
      description:
        "Compare the flat staging schema with the normalized public schema on one point — " +
        "customer city, product category or price — and return the rows where the two " +
        "disagree. Read-only.",
      inputSchema: InputSchema,
      outputSchema: z.object({
        comparison: z.record(z.string(), z.unknown()),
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
        const result = await store.compareDesigns(input.comparison as DesignComparison);
        const text = JSON.stringify(result, null, 2);
        return { content: [{ type: "text" as const, text }], structuredContent: { comparison: result } };
      } catch (error) {
        logDatabaseFailure("compare_designs", error);
        return toolError("Failed to compare designs. Try again in a moment.");
      }
    },
  );
}
