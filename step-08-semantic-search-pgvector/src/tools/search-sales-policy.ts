import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantContext } from "../db/tenant.js";
import { forTenant } from "../db/tenant.js";
import { searchSalesPolicies } from "../search.js";
import { env } from "cloudflare:workers";

const inputSchema = z.object({
  query: z.string().min(1).describe("The question to search the sales policies for"),
});

/**
 * search_sales_policy: Find relevant sales policy passages by meaning.
 *
 * Book lessons 19.13-19.16. Embeds the question, searches passages by cosine distance
 * within the signed-in company only, and returns the top 3 with citations (document, line).
 * Below the threshold, abstains and tells the model to say the policies don't cover it.
 *
 * The company comes from the verified token, never from tool input. Search is tenant-scoped
 * by row-level security and the transaction's set_config().
 */
export function registerSearchSalesPolicy(
  server: McpServer,
  tenantCtx: TenantContext,
) {
  server.registerTool(
    "search_sales_policy",
    {
      description:
        "Search sales policies (discounts, returns, credit terms) by meaning to answer a question. " +
        "Returns up to 3 relevant policy passages with their document title, file and line number so you can cite them. " +
        "If no passage is similar enough, returns abstained=true with a message telling you to say the policies don't cover it. " +
        "ALWAYS cite the document and line number when you use a passage to answer. " +
        "The search is scoped to the signed-in company's policies only.",
      inputSchema: inputSchema,
      annotations: {
        title: "Search Sales Policies",
        readOnlyHint: true,
      },
    },
    async ({ query }) => {
      const result = await forTenant(tenantCtx, async (client) => {
        return await searchSalesPolicies(client, env.AI, query);
      });

      if (result.abstained) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  abstained: true,
                  message: result.message,
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text:
              `Found ${result.passages!.length} relevant passages:\n\n` +
              result
                .passages!.map(
                  (p, i) =>
                    `${i + 1}. ${p.document} (${p.file}), line ${p.line}\n` +
                    `   Similarity: ${(p.similarity * 100).toFixed(1)}%\n` +
                    `   ${p.content}`,
                )
                .join("\n\n") +
              `\n\nCite the document and line number when you use these passages in your answer.`,
          },
        ],
      };
    },
  );
}
