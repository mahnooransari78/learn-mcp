import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { TenantContext } from "../db/tenant.js";
import { forTenant } from "../db/tenant.js";
import { searchSalesPolicies } from "../search.js";
import { env } from "cloudflare:workers";
import { UNTRUSTED_NOTICE, quoteUntrustedText, untrustedInline } from "../untrusted.js";

const inputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .describe("The question to search the sales policies for (at most 1,000 characters)"),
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
  scopeChallenge?: ScopeChallengeHandler,
) {
  server.registerTool(
    "search_sales_policy",
    {
      title: "Search Sales Policies",
      description:
        "Search the signed-in company's sales policy passages (discounts, returns, credit " +
        "terms) by meaning. For the playbook's targets and sign-off rules, use " +
        "get_company_playbook. Returns up to 3 passages, each with its document title, file and " +
        "line number. If nothing is similar enough it returns abstained=true with a message " +
        "saying the policies do not cover the question. Read-only. Limited to 30 AI-backed " +
        "searches a minute per user; when refused, say when it can be retried.",
      inputSchema: inputSchema,
      annotations: {
        title: "Search Sales Policies",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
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
              `Found ${result.passages!.length} relevant passages.\n\n${UNTRUSTED_NOTICE}\n\n` +
              result
                .passages!.map(
                  (p, i) =>
                    `${i + 1}. ${untrustedInline(p.document)} (${untrustedInline(p.file)}), line ${p.line}\n` +
                    `   Similarity: ${(p.similarity * 100).toFixed(1)}%\n` +
                    quoteUntrustedText(p.content),
                )
                .join("\n\n") +
              `\n\nCite the document and line number when you use these passages in your answer.`,
          },
        ],
      };
    },
  );
}
