import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import type { ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { TenantContext } from "../db/tenant";
import { getImportStatus, MAX_FAILURES_SHOWN, type ImportStatusReport } from "../imports/status";
import type { Identity } from "../tenant";
import { widgetUri } from "../ui/widgets";
import { UNTRUSTED_INLINE_NOTICE, untrustedInline } from "../untrusted";
import type { AppToolConfig } from "./app-tool-config";
import { logDatabaseFailure, toolError } from "./errors";

const InputSchema = z.object({
  import_id: z
    .string()
    .uuid()
    .describe("The import ID returned by bulk_import_orders."),
});

const FailureSchema = z.object({
  row_number: z.number().int().describe("CSV row where the failed order starts."),
  source_ref: z.string().describe("The order's source_ref, so the row can be found again."),
  reason: z.string().describe("Why that order was not imported."),
});

const OutputSchema = z.object({
  import_id: z.string(),
  status: z.enum(["queued", "running", "complete", "refused", "queue_failed"]),
  finished: z.boolean(),
  total_rows: z.number().int(),
  rows_done: z.number().int(),
  rows_failed: z.number().int(),
  rows_pending: z.number().int(),
  total_orders: z.number().int(),
  failures: z.array(FailureSchema),
  more_failures: z.number().int().describe("Failed orders beyond the ones listed in failures."),
  reason: z.string().nullable().describe("Import-level reason for a refusal or queue failure."),
});
const IMPORT_WIDGET = { ui: { resourceUri: widgetUri("task-status") } } as const;

// The text stays short: a header with the counts and at most MAX_FAILURES_SHOWN reasons.
// The same data, with the same cap, is in structuredContent for the client.
function renderImportStatus(report: ImportStatusReport): string {
  const rows = `${report.rows_done} of ${report.total_rows} row${report.total_rows === 1 ? "" : "s"} done`;
  const failed = report.rows_failed > 0 ? `, ${report.rows_failed} failed` : "";
  const pending = report.rows_pending > 0 ? `, ${report.rows_pending} still waiting` : "";

  let header: string;
  if (report.status === "refused") {
    header =
      `Import ${report.import_id} was stopped: ${report.reason ?? "no reason was recorded"}. ` +
      `${rows}${failed}${pending}. Rows that were already imported stay saved.`;
  } else if (report.status === "queue_failed") {
    header =
      `Import ${report.import_id} was recorded, but some batches could not be queued: ` +
      `${report.reason ?? "no reason was recorded"}. ${rows}${failed}${pending}.`;
  } else if (report.finished) {
    header =
      `Import ${report.import_id} is finished: ${rows}${failed}${pending} ` +
      `across ${report.total_orders} order${report.total_orders === 1 ? "" : "s"}.`;
  } else {
    header = `Import ${report.import_id} is ${report.status}: ${rows}${failed}${pending}.`;
  }

  const parts = [header];
  if (report.status !== "refused" && report.failures.length > 0) {
    parts.push(UNTRUSTED_INLINE_NOTICE);
    parts.push("Failed rows:");
    for (const failure of report.failures) {
      parts.push(
        `- Row ${failure.row_number} (${untrustedInline(failure.source_ref)}): ${failure.reason}`,
      );
    }
    if (report.more_failures > 0) {
      parts.push(
        `...and ${report.more_failures} more failed order${report.more_failures === 1 ? "" : "s"}. ` +
          "Fix the CSV and import it again.",
      );
    }
  }
  return parts.join("\n");
}

export function registerGetImportStatus(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
) {
  const config: AppToolConfig<typeof InputSchema, typeof OutputSchema> = {
    title: "Get import status",
    description:
      "Report progress for one CSV import started by bulk_import_orders in the task-status " +
      "widget (MCP Apps): rows done, rows failed with a reason for each, and whether the " +
      "import is finished. Only the signed-in user's own imports are visible, and the call " +
      "needs the import ID the tool returned. At most " +
      MAX_FAILURES_SHOWN +
      " failed orders are listed; more_failures counts the rest. Read-only.",
    inputSchema: InputSchema,
    outputSchema: OutputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: IMPORT_WIDGET,
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "get_import_status",
    config,
    async (input) => {
      try {
        const report = await getImportStatus(tenantCtx, identity.userId, input.import_id);
        if (!report) {
          // The same reply for an unknown id, another company's import and another user's
          // import: the tool never confirms that someone else's import exists.
          return toolError(
            "No import with that ID belongs to you. Check the import ID that " +
              "bulk_import_orders returned.",
          );
        }
        return {
          content: [{ type: "text" as const, text: renderImportStatus(report) }],
          structuredContent: report,
          _meta: IMPORT_WIDGET,
        };
      } catch (error) {
        logDatabaseFailure("get_import_status", error);
        return toolError("Failed to read the import status. Try again in a moment.");
      }
    },
  );
}
