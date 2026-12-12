import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { TenantContext } from "../db/tenant";
import type { Identity } from "../tenant";
import { REPORT_APPROVAL_EVENT } from "../workflows/approval";
import type { ReportParams } from "../workflows/params";
import { getReport } from "../workflows/report-store";
import { logDatabaseFailure, toolError } from "./errors";
import { enforceWriteLimit } from "./write-limit";

const InputSchema = z.object({
  report_id: z
    .string()
    .uuid()
    .describe("The report ID returned by start_sales_report, currently awaiting approval."),
});

const OutputSchema = z.object({
  report_id: z.string(),
  status: z
    .literal("approval_sent")
    .describe("The approval event was delivered; the run will publish after its final check."),
});

// A report is approved by a person with authority, so the role is checked twice: here, and
// again inside the run right before publishing. Checks here make the tool unusable to a
// member; the check in the run survives a demotion that happens while the run waits.
export function registerApproveReport(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  workflow: Workflow<ReportParams>,
) {
  server.registerTool(
    "approve_report",
    {
      title: "Approve a sales report",
      description:
        "Approve one finished sales report so it can be published to the company. Company " +
        "admins only. The report must be waiting for approval: call get_report_status first " +
        "and approve only when its status is awaiting_approval. The tool sends the approval " +
        "event the run is waiting for; the run then re-checks in the company directory that " +
        "you are still an admin and that the person who started the report is still a " +
        "member, and publishes only if both still hold. Approving a report publishes its " +
        "totals, so do it only when the user asks.",
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        // Approving twice cannot publish twice: the run consumes one event and the publish
        // step only matches a report still awaiting approval.
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      // The role came from step 4's directory for this request. The run checks it again,
      // from D1, at the moment of publishing.
      if (identity.role !== "admin") {
        return toolError(
          "Only a company admin can approve a sales report. Ask an admin of this company " +
            "to approve it.",
        );
      }

      let row;      try {
        // userId: null is the admin-wide view. It still only reaches this company, because
        // the query runs inside the tenant transaction and RLS applies to every row.
        row = await getReport(tenantCtx, { reportId: input.report_id, userId: null });
      } catch (error) {
        logDatabaseFailure("approve_report", error);
        return toolError("Failed to read the report. Try again in a moment.");
      }

      if (!row) {
        return toolError(
          "No report with that ID belongs to this company. Check the report ID that " +
            "start_sales_report returned.",
        );
      }

      // Only a report waiting at the gate can be approved. Each other status has a different
      // answer, so the model can act on it instead of retrying blindly.
      switch (row.status) {
        case "awaiting_approval":
          break;
        case "published":
          return toolError(
            `Report ${row.report_id} is already published` +
              (row.published_at ? ` (${row.published_at.toISOString()})` : "") +
              ". Nothing to approve.",
          );
        case "refused":
        case "expired":
        case "failed":
        case "no_data":
          return toolError(
            `Report ${row.report_id} can no longer be approved: ${row.reason ?? `it is ${row.status}`}.`,
          );
        case "queued":
        case "building":
        case "complete":
          return toolError(
            `Report ${row.report_id} is not ready for approval yet (status: ${row.status}). ` +
              "Call get_report_status and approve once it is awaiting_approval.",
          );
      }

      // Count the write only now, once the report is known to be waiting: a bad ID or a
      // report that is already published must not use up the caller's write budget.
      const limited = await enforceWriteLimit("approve_report");
      if (limited) return limited;

      // The event payload carries only the approver's id, taken from the verified token. The
      // run validates the payload and requires that person to still be an admin, so an event
      // naming a member, or someone who has been removed, cannot publish anything.
      try {
        const instance = await workflow.get(input.report_id);
        await instance.sendEvent({
          type: REPORT_APPROVAL_EVENT,
          payload: { approverId: identity.userId },
        });
      } catch (error) {
        // Common causes: the instance has aged out of storage, or it is no longer waiting.
        console.error("Failed to send a report approval", {
          operation: "approve_report.send_event",
          reportId: input.report_id,
          message: error instanceof Error ? error.message : "unknown error",
        });
        return toolError(
          "The approval could not be delivered to the report run. It may have expired. " +
            "Call get_report_status to check before trying again.",
        );
      }

      return {
        content: [
          {
            type: "text" as const,
            text:
              `Approval sent for report ${row.report_id}. The run re-checks that you are ` +
              "still an admin and that the person who started the report is still a member, " +
              "then publishes it. Call get_report_status to confirm the published totals.",
          },
        ],
        structuredContent: {
          report_id: row.report_id,
          status: "approval_sent" as const,
        },
      };
    },
  );
}
