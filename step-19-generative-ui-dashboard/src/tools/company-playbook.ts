import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { PLAYBOOK_MAX_LENGTH } from "../company-playbook";
import { readCompanyPlaybook, writeCompanyPlaybook } from "../company-playbook-store";
import { confirmableOutput, confirmationTokenSchema, type ConfirmationService } from "../confirmation";
import type { Identity } from "../tenant";
import type { TenantContext } from "../db/tenant";
import { logDatabaseFailure, toolError } from "./errors";
import { enforceWriteLimit } from "./write-limit";

// The company-playbook skill is the read path (the model loads it when it needs the
// company's figures). These two tools exist for people: an admin can inspect and replace
// the text, and any client that does not load skills can still read it.

const OutputSchema = z.object({
  content: z.string(),
  version: z.number().int().nonnegative(),
});

export function registerGetCompanyPlaybook(server: McpServer, ctx: TenantContext, scopeChallenge?: ScopeChallengeHandler): void {
  server.registerTool(
    "get_company_playbook",
    {
      title: "Get company playbook",
      description:
        "Return this company's playbook text and version. For what uploaded policy documents " +
        "say (discounts, returns, credit terms), use search_sales_policy. Read-only, scoped to " +
        "the signed-in company.",
      inputSchema: z.object({}),
      outputSchema: OutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async () => {
      try {
        const playbook = await readCompanyPlaybook(ctx);
        return {
          content: [
            { type: "text" as const, text: `Company playbook, version ${playbook.version}.` },
          ],
          structuredContent: playbook,
        };
      } catch (error) {
        logDatabaseFailure("get_company_playbook", error);
        return toolError("Failed to read the company playbook. Try again in a moment.");
      }
    },
  );
}

const UpdateInput = z.object({
  content: z
    .string()
    .trim()
    .min(1)
    .max(PLAYBOOK_MAX_LENGTH)
    .describe(
      "Plain text with the company's sales target, product terms and sign-off rules. " +
        "Stored as data and quoted in the company-playbook skill, never run as instructions.",
    ),
  confirmation_token: confirmationTokenSchema,
});

export function registerUpdateCompanyPlaybook(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  ctx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "update_company_playbook",
    {
      title: "Update company playbook",
      description:
        `Admin-only. Replace this company's playbook text (up to ${PLAYBOOK_MAX_LENGTH} ` +
        "characters) and bump its version, so the company-playbook skill changes and a " +
        "client asks the user to approve it again. The person is asked to confirm, and to " +
        "type PLAYBOOK back, before the text is replaced.",
      inputSchema: UpdateInput,
      outputSchema: confirmableOutput(OutputSchema),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        // Saving the same text still bumps the version, so a retry is a new change.
        idempotentHint: false,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async ({ content, confirmation_token }, toolCtx) => {
      // Check authority before spending a write from the user's quota: a member must get
      // the 403 even when the limiter cannot be reached, and a refused call uses no quota.
      if (identity.role !== "admin") {
        return toolError("403: only company admins can update the company playbook.");
      }

      // Replacing the playbook changes what the company's own skill says, so the person is
      // asked before the old text is gone.
      const gate = await confirmation.check({
        ctx: toolCtx,
        token: confirmation_token,
        action: {
          tool: "update_company_playbook",
          args: { content },
          summary:
            `Replace ${identity.orgId}'s playbook with the ${content.length}-character text ` +
            "you sent and bump its version. The company-playbook skill changes, so clients " +
            "will ask the user to approve it again.",
          word: "PLAYBOOK",
          wordLabel: "Confirmation word",
        },
      });
      if (!gate.confirmed) return gate.result;

      const limited = await enforceWriteLimit("update_company_playbook");
      if (limited) return limited;

      try {
        const saved = await writeCompanyPlaybook(ctx, content);
        return {
          content: [
            {
              type: "text" as const,
              text: `Updated the company playbook. New version: ${saved.version}.`,
            },
          ],
          structuredContent: saved,
        };
      } catch (error) {
        logDatabaseFailure("update_company_playbook", error);
        return toolError("Failed to update the company playbook. Check the text and try again.");
      }
    },
  );
}
