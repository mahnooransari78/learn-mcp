import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { CallToolResult, McpServer, ScopeChallengeHandler, ServerContext } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { confirmableOutput, confirmationTokenSchema, type ConfirmationService } from "../confirmation";
import { planById, type PlanId } from "../billing/plans";
import { readBillingPlanId, readMonthlyUsage } from "../billing/usage-gate";
import { requestContext } from "../context";
import type { TenantContext } from "../db/tenant";
import { type Identity, tenantEnvelope } from "../tenant";
import { withSpan } from "../telemetry";
import { MAX_SCHEDULE_AHEAD_MS, type ReportParams } from "../workflows/params";
import { createQueuedReport, markReportStopped } from "../workflows/report-store";
import { logDatabaseFailure, reportStoreFailureMessage, safeErrorMessage, toolError } from "./errors";
import { enforceWriteLimit } from "./write-limit";
import { clientSupportsTasks } from "../tasks/register";
import { TASK_POLL_INTERVAL_MS, TASK_TTL_MS } from "../tasks/store";
import type { AppToolConfig } from "./app-tool-config";
import { widgetUri } from "../ui/widgets";

// A calendar year and an optional scheduled start. The date is validated with the same
// strict shape the Workflow uses: a value that only looks like a date would make the run
// sleep until an unpredictable moment.
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

const InputSchema = z.object({
  year: z
    .number()
    .int()
    .min(2000)
    .max(2100)
    .optional()
    .describe(
      "Calendar year to report, for example 2024. Omit it to use the most recent year " +
        "that has orders for this company.",
    ),
  start_at: z
    .string()
    .regex(ISO_DATE_TIME)
    .optional()
    .describe(
      "Optional ISO 8601 date and time with a zone, for example 2027-01-01T00:05:00Z. " +
        "When set, the run waits until then, up to one year ahead. Use it for a report that " +
        "should start after a year end, not to delay a report the user is waiting for.",
    ),
  confirmation_token: confirmationTokenSchema,
});

const OutputSchema = z.object({
  report_id: z
    .string()
    .describe("The run's ID. Keep it and pass it to get_report_status to follow the report."),
  status: z
    .enum(["queued", "working", "input_required", "completed", "failed", "cancelled"])
    .describe("The report/task status."),
  year: z
    .number()
    .int()
    .nullable()
    .describe("The year requested, or null when the run will choose the latest year with orders."),
  // Task fields, present only when the client supports the MCP Tasks extension.
  taskId: z.string().optional().describe("The task handle, present when the client supports Tasks."),
  resultType: z.literal("task").optional().describe("Present when the result is a task."),
  ttlMs: z.number().optional().describe("Milliseconds until the task handle expires."),
  createdAt: z.string().optional().describe("ISO 8601 timestamp when the task was created."),
  lastUpdatedAt: z.string().optional().describe("ISO 8601 timestamp when the task was last updated."),
  pollIntervalMs: z.number().optional().describe("Suggested polling interval in milliseconds."),
});

const Output = confirmableOutput(OutputSchema);

// The report confirmation usage note. Standard mode names the company plan;
// the ChatGPT listing profile gives only the monthly allowance and usage.
export function reportUsageNote(params: {
  chatgptListing: boolean;
  planName: string;
  limit: number;
  used: number;
  remaining: number;
}): string {
  const { chatgptListing, planName, limit, used, remaining } = params;
  const sharePct = limit > 0 ? Math.round((1 / limit) * 10000) / 100 : 0;
  const usedPct = limit > 0 ? Math.round((used / limit) * 1000) / 10 : 0;
  const remainingAfter = Math.max(0, remaining - 1);
  const planDetail = chatgptListing
    ? limit.toLocaleString("en-US") + " calls per month"
    : "the " + planName + " plan's " + limit.toLocaleString("en-US") + " calls per month";
  return (chatgptListing ? "Monthly usage: " : "Monthly plan usage: ") +
    "a full-year report uses 1 tool call from the monthly limit (" + sharePct +
    "% of " + planDetail + "). The company has used " + used.toLocaleString("en-US") +
    " (" + usedPct + "% of the monthly limit) and will have " +
    remainingAfter.toLocaleString("en-US") + " calls left after this report. " +
    "It also uses paid background compute.";
}

export function registerStartSalesReport(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  tenantCtx: TenantContext,
  workflow: Workflow<ReportParams>,
  scopeChallenge?: ScopeChallengeHandler,
  planIdOverride?: PlanId,
  chatgptListing = false,
) {
  const config: AppToolConfig<typeof InputSchema, typeof Output> = {
    title: "Start a full-year sales report",
    description:
      "Use for a full-year report the company keeps, not for a quick chart: for totals by " +
      "month, product or customer use get_sales_summary. It starts a paid Workflow in the " +
      "background and opens the task-status widget (MCP Apps) tracking the report: every " +
      "order in the year is read in pages and the revenue is totalled by " +
      "month, product and customer. The tool returns a report ID immediately; call get_report_status " +
      "with that ID to see the current step and, when the report is ready, its totals. " +
      "Omit year to use the most recent year that has orders. Starting a report uses a " +
      "write and paid background compute, so start one when the user asks for a report, " +
      "not to test the tool. The person is asked to confirm, and to type REPORT back, " +
      "before the run starts. Only this company's orders are read, and the run re-checks " +
      "the caller's membership before it starts.",
    inputSchema: InputSchema,
    outputSchema: Output,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      // Every call starts a new run with a new ID, so repeating it is not the same as
      // calling it once.
      idempotentHint: false,
      openWorldHint: false,
    },
    _meta: { ui: { resourceUri: widgetUri("task-status") } },
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "start_sales_report",
    config,
    async (input, ctx?: ServerContext) => {
      // Check the schedule before the confirmation: a bad date must not ask the person to
      // confirm a run that cannot start.
      if (input.start_at !== undefined) {
        const startMs = Date.parse(input.start_at);
        if (startMs <= Date.now()) {
          return toolError(
            "start_at is in the past. Omit start_at to start the report now, or give a " +
              "future date and time with a zone.",
          );
        }
        if (startMs - Date.now() > MAX_SCHEDULE_AHEAD_MS) {
          return toolError(
            "A report can be scheduled at most one year ahead. Give an earlier start_at, " +
              "or omit it to start now.",
          );
        }
      }

      // A report run is paid background compute and reads a whole year of orders, so the
      // person approves this exact year and start time first. The gate is before the write
      // limit: an unconfirmed call must not spend the write budget.
      const reportScope =
        input.year !== undefined ? `the year ${input.year}` : "the most recent year with orders";
      const gate = await confirmation.check({
        ctx,
        token: input.confirmation_token,
        action: {
          tool: "start_sales_report",
          args: { year: input.year, start_at: input.start_at },
          summary:
            `Start a full-year sales report for ${identity.orgId} covering ${reportScope}. ` +
            "The run reads the year's orders in pages in the background and totals revenue " +
            "by month, product and customer" +
            (input.start_at !== undefined ? `, starting at ${input.start_at}` : " now") +
            ". It uses a write and paid background compute. The finished report waits for " +
            "a company admin to approve it before it is published.",
          usageNote: async () => {
            try {
              const plan = planById(await readBillingPlanId(tenantCtx, planIdOverride));
              const usage = await readMonthlyUsage(plan.monthlyToolCalls);
              return reportUsageNote({
                chatgptListing,
                planName: plan.name,
                limit: usage.limit,
                used: usage.used,
                remaining: usage.remaining,
              });
            } catch (error) {
              console.error("Could not read monthly usage for report confirmation", {
                operation: "start_sales_report.usage",
                error: safeErrorMessage(error),
              });
              return "Monthly plan usage: a full-year report uses 1 tool call from the company's monthly limit. The exact share could not be read right now; the report also uses paid background compute.";
            }
          },
          word: "REPORT",
          wordLabel: "Confirmation word",
        },
      });
      if (!gate.confirmed) return gate.result;

      const limited = await enforceWriteLimit("start_sales_report");
      if (limited) return limited;

      // The envelope carries the caller from the verified token, never from tool input, so
      // the Workflow's every step acts for this user and this company and nobody else.
      const envelope = tenantEnvelope(identity, requestContext().requestId);
      const reportId = crypto.randomUUID();
      const year = input.year ?? null;

      // The row goes in first. If the instance cannot be created, the tool can mark the
      // row failed and the user is never handed an ID that resolves to nothing mid-run.
      try {
        await createQueuedReport(tenantCtx, { reportId, userId: identity.userId, year });
      } catch (error) {
        logDatabaseFailure("start_sales_report.create_report", error);
        return toolError(reportStoreFailureMessage(error));
      }

      // The Workflow instance id IS the report id, so the tool, the run and the row all
      // name the same job. Params are the step 7 envelope plus the run's own id.
      const params: ReportParams = {
        tenant: envelope,
        reportId,
        ...(input.year !== undefined ? { year: input.year } : {}),
        ...(input.start_at !== undefined ? { startAt: input.start_at } : {}),
      };

      try {
        await withSpan(
          "workflow.start sales-report",
          () => workflow.create({ id: reportId, params }),
          {
            "workflow.name": "sales-report",
            // The payload is not echoed: only the identifiers the tool already validated.
            "org.id": identity.orgId.slice(0, 128),
          },
        );
      } catch (error) {
        // The row exists but no run will ever pick it up, so record the ending rather than
        // leaving it queued forever.
        console.error("Failed to start a sales report", {
          operation: "start_sales_report.create_instance",
          reportId,
          error: safeErrorMessage(error),
        });
        try {
          await markReportStopped(tenantCtx, {
            reportId,
            userId: identity.userId,
            year,
            status: "failed",
            reason: "The background run could not be started.",
          });
        } catch (markError) {
          logDatabaseFailure("start_sales_report.mark_failed", markError);
        }
        return toolError(
          "The report could not be started. Nothing was saved as a finished report. " +
            "Try again in a moment.",
        );
      }

      const scope =
        input.year !== undefined
          ? `for ${input.year}`
          : "for the most recent year that has orders";
      const when = input.start_at !== undefined ? ` It is scheduled to start at ${input.start_at}.` : "";

      const baseResult: CallToolResult = {
        content: [
          {
            type: "text" as const,
            text:
              `Sales report ${reportId} is queued ${scope}. It reads the year's orders in ` +
              `pages in the background.${when} The finished report waits for a company ` +
              "admin to approve it before it is published. Keep the report ID and call " +
              "get_report_status with it to follow the progress and read the totals.",
          },
        ],
        structuredContent: {
          report_id: reportId,
          status: "queued" as const,
          year,
        },
        _meta: { ui: { resourceUri: widgetUri("task-status") } },
      };

      // When the client supports the Tasks extension, return a task handle instead of
      // a plain result. The task ID is the Workflow instance ID (report_id), so the
      // client can poll tasks/get with it. Clients without Tasks support get the plain
      // result and use get_report_status instead.
      if (ctx && clientSupportsTasks(ctx)) {
        const now = new Date().toISOString();
        // ttlMs and pollIntervalMs are the spec's field names for a task handle (the same
        // ones tasks/get returns), so a client can read the polling hints from either call.
        const taskStructuredContent = {
          report_id: reportId,
          status: "working" as const,
          year,
          taskId: reportId,
          resultType: "task" as const,
          ttlMs: TASK_TTL_MS,
          createdAt: now,
          lastUpdatedAt: now,
          pollIntervalMs: TASK_POLL_INTERVAL_MS,
        };
        return {
          content: baseResult.content,
          structuredContent: taskStructuredContent,
          resultType: "task" as const,
          taskId: reportId,
          status: "working",
          ttlMs: TASK_TTL_MS,
          createdAt: now,
          lastUpdatedAt: now,
          pollIntervalMs: TASK_POLL_INTERVAL_MS,
          _meta: { ui: { resourceUri: widgetUri("task-status") } },
        } as CallToolResult;
      }

      return baseResult;
    },
  );
}
