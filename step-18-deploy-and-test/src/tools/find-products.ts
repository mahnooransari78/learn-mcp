import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { TenantContext } from "../db/tenant.js";
import { forTenant } from "../db/tenant.js";
import { findProductsByMeaning } from "../search.js";
import { env } from "cloudflare:workers";
import { UNTRUSTED_INLINE_NOTICE, untrustedInline } from "../untrusted.js";

const inputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe(
      'What to search for in product descriptions, by meaning (at most 500 characters). For example: "something for cold storage" or "tools for cutting wire"',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(10)
    .describe("Maximum number of products to return (default 10, max 50)"),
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
  scopeChallenge?: ScopeChallengeHandler,
) {
  server.registerTool(
    "find_products",
    {
      title: "Find Products by Meaning",
      description:
        "Find products by searching their descriptions by meaning (not by exact name match). " +
        'For example, "something for cold storage" finds refrigeration products even if the description ' +
        "doesn't use those exact words. Returns products with their name, category, price and similarity score. " +
        "Only searches the signed-in company's product catalog. " +
        "Returns empty if no products are similar enough to the query. " +
        "Limited to 30 AI-backed searches a minute per user; when refused, say when it can be retried.",
      inputSchema: inputSchema,
      annotations: {
        title: "Find Products by Meaning",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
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
              `Found ${products.length} products.\n\n${UNTRUSTED_INLINE_NOTICE}\n\n` +
              products
                .map(
                  (p, i) =>
                    `${i + 1}. ${untrustedInline(p.name)} (${untrustedInline(p.categoryName)})\n` +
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
