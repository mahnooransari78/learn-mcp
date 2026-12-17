import type { McpServer, ScopeChallengeHandler, ServerContext } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { confirmationTokenSchema, type ConfirmationService } from "../confirmation.js";
import type { TenantContext } from "../db/tenant.js";
import type { Identity } from "../tenant.js";
import { forTenant } from "../db/tenant.js";
import { embed, EMBEDDING_MODEL, formatVector } from "../embeddings.js";
import { env } from "cloudflare:workers";
import { enforceWriteLimit } from "./write-limit.js";
import { safeErrorDetails } from "./errors.js";

const inputSchema = z.object({
  batchSize: z
    .number()
    .int()
    .positive()
    .max(50)
    .optional()
    .describe("Number of products to embed per batch (default 10, max 50)"),
  maxProducts: z
    .number()
    .int()
    .positive()
    .max(1000)
    .optional()
    .describe("Maximum total products to embed in this call (default 1000, max 1000)"),
  confirmation_token: confirmationTokenSchema,
});

interface Product {
  product_id: string;
  name: string;
  description: string;
}

/**
 * embed_products: Admin tool to generate real Workers AI embeddings for products.
 *
 * This tool uses the Worker's AI binding to generate REAL bge-m3 embeddings for
 * products that don't have embeddings yet. It's resumable: only embeds products
 * where description_embedding IS NULL.
 *
 * Admin-only because embedding costs money (Workers AI usage).
 */
export function registerEmbedProducts(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
) {
  server.registerTool(
    "embed_products",
    {
      title: "Embed Products with Workers AI",
      description:
        "Generate embeddings for catalog products that do not have one yet, so find_products " +
        "can search them by meaning. Admin-only. It touches only products with no embedding, " +
        "so it is safe to rerun, and works through the catalog in batches. The person is " +
        "asked to confirm, and to type EMBED back, before any Workers AI credit is spent. " +
        "Returns the number of products embedded.",
      inputSchema: inputSchema,
      annotations: {
        title: "Embed Products with Workers AI",
        readOnlyHint: false, // Writes embeddings into the catalog
        destructiveHint: false, // Doesn't delete data, only adds embeddings
        idempotentHint: true, // Only products without an embedding are touched
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async ({ batchSize, maxProducts, confirmation_token }, ctx?: ServerContext) => {
      // Authority first: a member gets the denial even if the confirmation or the limiter
      // is unavailable.
      if (identity.role !== "admin") {
        return {
          content: [
            {
              type: "text",
              text: "Permission denied. Only admins can embed products. Your role: " + identity.role,
            },
          ],
          isError: true,
        };
      }

      // Embeddings are paid Workers AI work, so the person approves the batch first.
      const batch = batchSize ?? 10;
      const limit = maxProducts ?? 1000;
      const gate = await confirmation.check({
        ctx,
        token: confirmation_token,
        action: {
          tool: "embed_products",
          // Defaults are bound too, so a retry that spells out the default still matches.
          args: { batchSize: batch, maxProducts: limit },
          summary:
            `Generate Workers AI embeddings for up to ${limit} catalog products of ` +
            `${identity.orgId} that have none yet, in batches of ${batch}. Products that ` +
            "already have an embedding are left unchanged. This spends the company's " +
            "Workers AI allowance.",
          word: "EMBED",
          wordLabel: "Confirmation word",
        },
      });
      if (!gate.confirmed) return gate.result;

      const limited = await enforceWriteLimit("embed_products");
      if (limited) return limited;

      // Get products needing embeddings
      const products = await forTenant(tenantCtx, async (client) => {
        const result = await client.query<Product>(
          `SELECT product_id, name, description
           FROM products
           WHERE org_id = $1 AND description_embedding IS NULL
           ORDER BY product_id
           LIMIT $2`,
          [identity.orgId, limit]
        );
        return result.rows;
      });

      if (products.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: "✅ All products already have embeddings. Nothing to do.",
            },
          ],
        };
      }

      // Process in batches
      let totalEmbedded = 0;
      const batches = Math.ceil(products.length / batch);

      for (let i = 0; i < products.length; i += batch) {
        const batchProducts = products.slice(i, Math.min(i + batch, products.length));
        const batchNum = Math.floor(i / batch) + 1;

        try {
          // Embed the batch with REAL Workers AI
          const descriptions = batchProducts.map((p) => p.description);
          const embeddings = await embed(env.AI, descriptions);

          if (embeddings.length !== batchProducts.length) {
            throw new Error(
              `Expected ${batchProducts.length} embeddings but got ${embeddings.length}`
            );
          }

          // Save embeddings
          await forTenant(tenantCtx, async (client) => {
            for (let j = 0; j < batchProducts.length; j++) {
              const product = batchProducts[j];
              const embedding = embeddings[j];

              await client.query(
                `UPDATE products
                 SET description_embedding = $1, embedding_model = $2
                 WHERE org_id = $3 AND product_id = $4 AND description_embedding IS NULL`,
                [formatVector(embedding), EMBEDDING_MODEL, identity.orgId, product.product_id]
              );
            }
          });

          totalEmbedded += batchProducts.length;
        } catch (error) {
          // A provider error can quote the request (text, model or key settings), so log
          // only safe identifiers and tell the model a safe message. The counter shows the
          // person that the earlier batches were saved.
          console.error("Failed to embed a batch of products", {
            operation: "embed_products.batch",
            ...safeErrorDetails(error),
          });
          return {
            content: [
              {
                type: "text",
                text:
                  `❌ Failed at batch ${batchNum}/${batches}. No product text was changed ` +
                  `after the failure.\n\n` +
                  `Embedded ${totalEmbedded} products before the error.\n` +
                  `You can run this tool again to continue from where it stopped.`,
              },
            ],
            isError: true,
          };
        }
      }

      return {
        content: [
          {
            type: "text",
            text:
              `✅ Successfully embedded ${totalEmbedded} products with real Workers AI.\n\n` +
              `Model: ${EMBEDDING_MODEL}\n` +
              `Batches: ${batches}\n` +
              `Batch size: ${batch}\n\n` +
              `Products are now searchable with find_products.`,
          },
        ],
      };
    }
  );
}
