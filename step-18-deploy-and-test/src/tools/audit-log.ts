import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { listAuditRows, type AuditOutcome } from "../audit";
import type { TenantContext } from "../db/tenant";
import type { Identity } from "../tenant";
import { logDatabaseFailure, toolError } from "./errors";

const OutcomeSchema = z.enum(["ok", "error", "confirmation_required", "rate_limited"]);

const InputSchema = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .default(50)
    .describe("How many of the most recent calls to return (1 to 200, default 50)."),
});

const OutputSchema = z.object({
  entries: z.array(
    z.object({
      at: z.string().describe("When the call finished, in ISO 8601 form."),
      user_id: z.string().describe("The opaque user id from the verified token."),
      tool: z.string().describe("The tool that was called."),
      outcome: OutcomeSchema,
      duration_ms: z.number().int().describe("How long the handler took."),
    }),
  ),
  count: z.number().int().describe("How many entries this answer holds."),
});

const OUTCOME_TEXT: Record<AuditOutcome, string> = {
  ok: "ok",
  error: "error",
  confirmation_required: "waiting for confirmation",
  rate_limited: "rate limited",
};

// Admin-only. It takes no company id: the company comes from the verified token, and
// row-level security enforces it again in the query. The columns are deliberately narrow:
// an audit answer must never become a second copy of the business data. Arguments, tool
// output, error messages and email addresses are not in the table at all.
export function registerListAuditLog(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "list_audit_log",
    {
      title: "List the tool-call audit log",
      description:
        "Admin-only. Tool calls, not business events: for orders and targets use " +
        "list_recent_events. Lists this company's most recent tool calls with the time, the " +
        "opaque user id, the tool, the outcome and the duration. It never returns arguments, " +
        "tool output, error messages, names or email addresses. Members get a 403 error.",
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async ({ limit }) => {
      // Authority first: a member gets the 403 even if the database is unavailable.
      if (identity.role !== "admin") {
        return toolError(
          "403: only company admins can read the audit log. Ask an admin of this company.",
        );
      }

      try {
        const entries = await listAuditRows(tenantCtx, limit);
        const text =
          entries.length === 0
            ? "No tool calls have been recorded for this company yet."
            : `${entries.length} most recent tool calls (time | user | tool | outcome | ms).\n` +
              entries
                .map(
                  (entry) =>
                    `${entry.at} | ${entry.user_id} | ${entry.tool} | ` +
                    `${OUTCOME_TEXT[entry.outcome]} | ${entry.duration_ms}`,
                )
                .join("\n");
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: { entries, count: entries.length },
        };
      } catch (error) {
        logDatabaseFailure("list_audit_log", error);
        return toolError("The audit log is temporarily unavailable. Try again in a moment.");
      }
    },
  );
}
