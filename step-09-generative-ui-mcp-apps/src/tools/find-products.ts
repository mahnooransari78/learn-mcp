import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantContext } from "../db/tenant.js";
import { forTenant } from "../db/tenant.js";
import { findProductsByMeaning } from "../search.js";
import { env } from "cloudflare:workers";

const inputSchema = z.object({
  query: z
    .string()
    .min(1)
    .describe(
      'What to search for in product descriptions, by meaning. For example: "something for cold storage" or "tools for cutting wire"',
    ),
  limit: z
    .number()
    .int()
    .positive()
    .max(50)
    .optional()
    .describe("Maximum number of products to return (default 10)"),
});

/**
 * find_products: Search products by meaning (from their descriptions).
 *
 * Book lesson 19.13 (semantic search). Embeds the query and finds products whose
 * description embeddings are closest. Returns products above the similarity threshold,
 * scoped to the signed-in company only.
 *
 * This is search by meaning, not search by name. "something for cold storage" matches
 * "refrigerated warehouse unit" even though they share no words.
 */
export function registerFindProducts(
  server: McpServer,
  tenantCtx: TenantContext,
) {
  server.registerTool(
    "find_products",
    {
      description:
        "Find products by searching their descriptions by meaning (not by exact name match). " +
        'For example, "something for cold storage" finds refrigeration products even if the description ' +
        'doesn\'t use those exact words. Returns products with their name, category, price and similarity score. ' +
        "Only searches the signed-in company's product catalog. " +
        "Returns empty if no products are similar enough to the query.",
      inputSchema: inputSchema,
      annotations: {
        title: "Find Products by Meaning",
        readOnlyHint: true,
      },
    },
    async ({ query, limit }) => {
      const products = await forTenant(tenantCtx, async (client) => {
        return await findProductsByMeaning(client, env.AI, query, limit ?? 10);
      });

      if (products.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: "No products found matching that description. The catalog may not have products embedded yet, or nothing is similar enough to the query.",
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text:
              `Found ${products.length} products:\n\n` +
              products
                .map(
                  (p, i) =>
                    `${i + 1}. ${p.name} (${p.categoryName})\n` +
                    `   Price: $${p.currentPrice.toFixed(2)}\n` +
                    `   Similarity: ${(p.similarity * 100).toFixed(1)}%\n` +
                    `   Product ID: ${p.productId}`,
                )
                .join("\n\n"),
          },
        ],
      };
    },
  );
}
