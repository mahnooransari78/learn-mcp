import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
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
  documentId: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-z0-9-]+$/)
    .describe(
      'Unique ID for this document (e.g. "discount-policy" or "returns-policy"). Use lowercase letters, numbers and hyphens only.',
    ),
  title: z
    .string()
    .min(1)
    .max(200)
    .describe('Human-readable title (e.g. "Discount Policy")'),
  content: z
    .string()
    .min(1)
    .max(100000)
    .describe(
      "Markdown content with numbered rules. Each rule must start with a number followed by a period (e.g. '1. Rule text...'). " +
      "The tool splits on these numbered lines to create one passage per rule.",
    ),
  confirmation_token: confirmationTokenSchema,
});

interface Passage {
  passageId: string;
  lineStart: number;
  lineEnd: number;
  content: string;
}

/**
 * Split a markdown document into one passage per numbered rule.
 * Rules must start with a number followed by a period: "1. Rule text..."
 */
function splitIntoPassages(documentId: string, content: string): Passage[] {
  const lines = content.split('\n');
  const passages: Passage[] = [];
  let currentRule: { start: number; lines: string[] } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNumber = i + 1;

    // Check if line starts a new numbered rule
    const match = line.match(/^(\d+)\.\s+(.+)/);
    if (match) {
      // Save previous rule if any
      if (currentRule) {
        passages.push({
          passageId: `${documentId}-${String(passages.length + 1).padStart(3, '0')}`,
          lineStart: currentRule.start,
          lineEnd: lineNumber - 1,
          content: currentRule.lines.join('\n').trim(),
        });
      }
      // Start new rule
      currentRule = { start: lineNumber, lines: [line] };
    } else if (currentRule && line.trim()) {
      // Continuation of current rule
      currentRule.lines.push(line);
    }
  }

  // Save last rule
  if (currentRule) {
    passages.push({
      passageId: `${documentId}-${String(passages.length + 1).padStart(3, '0')}`,
      lineStart: currentRule.start,
      lineEnd: lines.length,
      content: currentRule.lines.join('\n').trim(),
    });
  }

  return passages;
}

/**
 * add_policy_document: Admin-only tool to add or replace a sales policy document.
 *
 * Book lesson 19.15 (which documents count). Splits the document into passages (one per
 * numbered rule), embeds them through Workers AI, and stores them with citations. Replaces
 * the previous version of the document if it exists. Admin-only: members cannot add policies.
 */
export function registerAddPolicyDocument(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
) {
  server.registerTool(
    "add_policy_document",
    {
      title: "Add Policy Document",
      description:
        "Add or replace a sales policy document for the company. Admin-only. The document must " +
        "be markdown with numbered rules (1. Rule text...); each numbered rule becomes one " +
        "passage with its line number, so answers can cite it. Adding a documentId that " +
        "already exists replaces that document's passages. Returns the number of passages " +
        "created. The person is asked to confirm, and to type the document ID back, before " +
        "anything is replaced.",
      inputSchema: inputSchema,
      annotations: {
        title: "Add Policy Document",
        readOnlyHint: false,
        destructiveHint: true, // Replaces existing document
        idempotentHint: true, // Re-adding the same document leaves the same passages
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async ({ documentId, title, content, confirmation_token }, ctx) => {
      // Authority first: a member gets the denial even if the limiter is unavailable.
      if (identity.role !== "admin") {
        return {
          content: [
            {
              type: "text",
              text: "Permission denied. Only admins can add policy documents. Your role: " + identity.role,
            },
          ],
          isError: true,
        };
      }

      // Split into passages
      const passages = splitIntoPassages(documentId, content);

      if (passages.length === 0) {
        return {
          content: [
            {
              type: "text",
              text:
                "No numbered rules found in the document. " +
                "Format rules as numbered lines: '1. Rule text...', '2. Next rule...', etc.",
            },
          ],
          isError: true,
        };
      }

      if (passages.length > 100) {
        return {
          content: [
            {
              type: "text",
              text:
                `Document has ${passages.length} rules, which exceeds the limit of 100. ` +
                "Split large documents into multiple smaller policy files.",
            },
          ],
          isError: true,
        };
      }

      // Confirm last, once the document is known to be usable: the person is asked about the
      // exact text that will be stored, and replacing a document deletes its old passages.
      const gate = await confirmation.check({
        ctx,
        token: confirmation_token,
        action: {
          tool: "add_policy_document",
          args: { documentId, title, content },
          summary:
            `Add or replace the policy document "${documentId}" ("${title}") with ` +
            `${passages.length} numbered rules. Any existing passages for that document ID ` +
            "are deleted and replaced, so answers will cite the new text.",
          word: documentId,
          wordLabel: "Document ID",
        },
      });
      if (!gate.confirmed) return gate.result;

      const limited = await enforceWriteLimit("add_policy_document");
      if (limited) return limited;

      // Embed all passages in one batch
      const texts = passages.map((p) => p.content);
      let embeddings: number[][];

      try {
        embeddings = await embed(env.AI, texts);
      } catch (error) {
        // The provider error can quote the passage text or the model settings. Log safe
        // identifiers and return a message the model can act on, not the raw error.
        console.error("Failed to embed policy passages", {
          operation: "add_policy_document.embed",
          ...safeErrorDetails(error),
        });
        return {
          content: [
            {
              type: "text",
              text:
                "Failed to embed the passages, so nothing was saved. " +
                "Try again in a moment; if it keeps failing, the server's AI binding may be unavailable.",
            },
          ],
          isError: true,
        };
      }

      // Store document and passages in one transaction
      const result = await forTenant(tenantCtx, async (client) => {
        // Delete existing document and its passages (CASCADE handles passages)
        await client.query(
          'DELETE FROM policy_documents WHERE org_id = $1 AND document_id = $2',
          [identity.orgId, documentId]
        );

        // Insert document
        await client.query(
          `INSERT INTO policy_documents (org_id, document_id, title, file)
           VALUES ($1, $2, $3, $4)`,
          [identity.orgId, documentId, title, `${documentId}.md`]
        );

        // Insert passages
        for (let i = 0; i < passages.length; i++) {
          const passage = passages[i];
          const embedding = embeddings[i];

          await client.query(
            `INSERT INTO policy_passages
             (org_id, document_id, passage_id, line_start, line_end, content, embedding, embedding_model)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              identity.orgId,
              documentId,
              passage.passageId,
              passage.lineStart,
              passage.lineEnd,
              passage.content,
              formatVector(embedding),
              EMBEDDING_MODEL,
            ]
          );
        }

        return passages.length;
      });

      return {
        content: [
          {
            type: "text",
            text:
              `✅ Policy document "${title}" added successfully.\n\n` +
              `Document ID: ${documentId}\n` +
              `Passages created: ${result}\n` +
              `Model: ${EMBEDDING_MODEL}\n\n` +
              `Each passage is now searchable with search_sales_policy and will be cited by document and line number.`,
          },
        ],
      };
    }
  );
}
