import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { TenantContext } from "../db/tenant";
import { withSpan } from "../telemetry";
import type { Identity } from "../tenant";
import { APPROVAL_WINDOW, CONFIRM_WINDOW } from "../workflows/approval";
import type { ReportParams } from "../workflows/params";
import type { ReportSummary } from "../workflows/report-summary";
import {
  getReport,
  MAX_ORDERS,
  type ReportRow,
  type ReportStatus,
} from "../workflows/report-store";
import { logDatabaseFailure, toolError } from "./errors";
import type { AppToolConfig } from "./app-tool-config";
import { widgetUri } from "../ui/widgets";

const InputSchema = z.object({
  report_id: z
    .string()
    .uuid()
    .describe("The report ID returned by start_sales_report."),
});

// Mirrors ReportSummary in src/workflows/report-summary.ts: the finished report as it is
// stored in reports.summary. It stays small (twelve months, top 25 in each list).
const SummarySchema = z.object({
  year: z.number().int(),
  pages: z.number().int(),
  orders: z.number().int(),
  revenue: z.string(),
  months: z.array(
    z.object({
      month: z.string(),
      orders: z.number().int(),
      revenue: z.string(),
    }),
  ),
  top_products: z.array(
    z.object({
      product_id: z.string(),
      name: z.string(),
      orders: z.number().int(),
      quantity: z.number().int(),
      revenue: z.string(),
    }),
  ),
  top_customers: z.array(
    z.object({
      customer_id: z.string(),
      name: z.string(),
      email: z.string(),
      orders: z.number().int(),
      revenue: z.string(),
    }),
  ),
  product_count: z.number().int(),
  customer_count: z.number().int(),
});

const STATUSES = [
  "queued",
  "building",
  "awaiting_confirmation",
  "complete",
  "awaiting_approval",
  "published",
  "refused",
  "expired",
  "failed",
  "no_data",
] as const;

const OutputSchema = z.object({
  report_id: z.string(),
  status: z.enum(STATUSES).describe("The report's own status, which outlives the Workflow instance."),
  instance_status: z
    .enum([
      "queued",
      "running",
      "paused",
      "errored",
      "terminated",
      "complete",
      "waiting",
      "waitingForPause",
      "rollingBack",
      "unknown",
    ])
    .nullable()
    .describe("The Workflow instance's status, or null when the instance is no longer available."),
  current_step: z.string().describe("What the run is doing, in words."),
  year: z.number().int().nullable(),
  orders_done: z.number().int(),
  orders_total: z.number().int(),
  error: z.string().nullable().describe("A user-safe reason when the run stopped or cannot be found."),
  finished: z.boolean().describe("True when no further work will happen without a new run."),
  created_at: z.string(),
  updated_at: z.string(),
  finished_at: z.string().nullable(),
  approved_by: z.string().nullable().describe("The admin whose approval published the report."),
  summary: SummarySchema.nullable().describe("The finished report, or null until it is ready."),
});

// A report is finished when nothing else will run by itself. "awaiting_approval" is not
// finished: the run is paused until an admin decides.
const FINISHED_STATUSES = new Set<ReportStatus>([
  "complete",
  "published",
  "refused",
  "expired",
  "failed",
  "no_data",
]);

function isoOrNull(value: Date | null): string | null {
  return value ? new Date(value).toISOString() : null;
}

function isoRequired(value: Date): string {
  return new Date(value).toISOString();
}

function topNames<T>(rows: T[], describe: (row: T) => string): string {
  return rows.slice(0, 3).map(describe).join(", ");
}

// The text stays short: a status line, then at most a best month and three names from each
// list. The whole stored summary travels in structuredContent for the client to render.
function renderReportStatus(
  report: {
    report_id: string;
    status: ReportStatus;
    current_step: string;
    year: number | null;
    orders_done: number;
    orders_total: number;
    error: string | null;
    finished: boolean;
    summary: ReportSummary | null;
    approved_by: string | null;
    published_at: string | null;
    instance_status: string | null;
  },
): string {
  const progress =
    report.orders_total > 0
      ? ` (${report.orders_done} of ${report.orders_total} orders read)`
      : "";

  if (report.status === "no_data") {
    return (
      `No report was built: ${report.error ?? "that year has no orders"}. ` +
      "Ask for a different year if you expected data."
    );
  }

  if (report.status === "failed" || report.status === "refused" || report.status === "expired") {
    return (
      `Report ${report.report_id} stopped: ${report.error ?? "no reason was recorded"}.` +
      `${progress} Nothing was published.`
    );
  }

  if (report.status === "complete" || report.status === "published") {
    const summary = report.summary;
    if (!summary) {
      // The row says finished but the summary is missing: say so plainly rather than
      // pretending the empty report is the answer.
      return `Report ${report.report_id} is ${report.status}, but its summary was not stored.`;
    }

    const parts = [
      `Report ${report.report_id} is ready (${summary.year}): ${summary.orders} ` +
        `order${summary.orders === 1 ? "" : "s"}, revenue ${summary.revenue}, ` +
        `${summary.product_count} product${summary.product_count === 1 ? "" : "s"} and ` +
        `${summary.customer_count} customer${summary.customer_count === 1 ? "" : "s"}.`,
    ];

    const best = summary.months.reduce<{ month: string; revenue: number }>(
      (bestSoFar, month) => {
        const revenue = Number(month.revenue);
        return revenue > bestSoFar.revenue ? { month: month.month, revenue } : bestSoFar;
      },
      { month: "", revenue: 0 },
    );
    if (best.revenue > 0) {
      parts.push(`Best month: ${best.month} (revenue ${best.revenue.toFixed(2)}).`);
    }
    if (summary.top_products.length > 0) {
      parts.push(
        `Top products: ${topNames(
          summary.top_products,
          (product) => `${product.name} (${product.revenue})`,
        )}.`,
      );
    }
    if (summary.top_customers.length > 0) {
      parts.push(
        `Top customers: ${topNames(
          summary.top_customers,
          (customer) => `${customer.name} (${customer.revenue})`,
        )}.`,
      );
    }

    if (report.status === "published") {
      parts.push(
        `Published${report.published_at ? ` at ${report.published_at}` : ""}` +
          `${report.approved_by ? ", after a company admin approved it" : ""}.`,
      );
    } else {
      parts.push("The full totals by month and the complete top-25 lists are in the structured result.");
    }
    return parts.join(" ");
  }

  // The run stopped before reading anything: the year holds more orders than one report
  // can read, so the Workflow parked at the confirmation gate. Say the size plainly, so the
  // reader can decide, and say how to answer, because nothing is built until someone does.
  if (report.status === "awaiting_confirmation") {
    return (
      `Report ${report.report_id} is waiting for your confirmation: it covers ` +
      `${report.orders_total} orders, more than the ${MAX_ORDERS}-order limit one report ` +
      `can read, so nothing has been built yet. Confirm to build it anyway, or decline to ` +
      `stop it. Answer the confirmation the client shows for this task (tasks/update, key ` +
      `confirm_report); if nobody answers within ${CONFIRM_WINDOW} the run expires and ` +
      `nothing is published.`
    );
  }

  if (report.status === "awaiting_approval") {
    return (
      `Report ${report.report_id} is waiting for a company admin to approve it${progress}. ` +
      `A company admin can publish it with approve_report; if nobody does within ` +
      `${APPROVAL_WINDOW}, it expires and is not published.`
    );
  }

  // queued or building. The instance may still be starting, or (rarely) it was never
  // created; say which so the model does not wait for a run that does not exist.
  const missing = report.error ? ` ${report.error}` : "";
  if (report.instance_status === "waiting" && report.status === "queued") {
    return (
      `Report ${report.report_id} is waiting for its scheduled start. Nothing runs until ` +
      "then; call get_report_status again after that time."
    );
  }
  return (
    `Report ${report.report_id} is ${report.status}: ${report.current_step}${progress}.` +
    `${missing} Call get_report_status again in a moment.`
  );
}

export function registerGetReportStatus(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  workflow: Workflow<ReportParams>,
  scopeChallenge?: ScopeChallengeHandler,
) {
  const config: AppToolConfig<typeof InputSchema, typeof OutputSchema> = {
    title: "Get sales report status",
    description:
      "Report progress and result for one sales report started by start_sales_report in the " +
      "task-status widget (MCP Apps): the current step, any error, and, when the report is " +
      "ready, a short summary of the year's revenue, months, top products and top customers. " +
      "Members see their own runs; " +
      "company admins can check any run in the company. Only the signed-in company's " +
      "reports are visible, and the report ID is required. Read-only.",
    inputSchema: InputSchema,
    outputSchema: OutputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { resourceUri: widgetUri("task-status") } },
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "get_report_status",
    config,
    async (input) => {
      // Admins may look after any run in their company, because they are the ones who will
      // approve one. Everyone else sees only their own runs: an ID that belongs to a
      // colleague is answered exactly like an ID that does not exist.
      const seesWholeCompany = identity.role === "admin";

      let row: ReportRow | null;
      try {
        row = await getReport(tenantCtx, {
          reportId: input.report_id,
          userId: seesWholeCompany ? null : identity.userId,
        });
      } catch (error) {
        logDatabaseFailure("get_report_status", error);
        return toolError("Failed to read the report status. Try again in a moment.");
      }

      if (!row) {
        return toolError(
          seesWholeCompany
            ? "No report with that ID belongs to this company. Check the report ID that " +
                "start_sales_report returned."
            : "No report with that ID belongs to you. Check the report ID that " +
                "start_sales_report returned.",
        );
      }

      // The instance is a second, independent view: it knows whether the run is queued,
      // running, waiting, errored or finished even if the row write did not land. It is
      // looked up per call, so a report stays readable after the instance has aged out of
      // Workflow storage (the row is then the only copy).
      let instanceStatus: InstanceStatus["status"] | null = null;
      try {
        const instance = await withSpan(
          "workflow.get sales-report",
          () => workflow.get(input.report_id),
          {
            "workflow.name": "sales-report",
            "org.id": identity.orgId.slice(0, 128),
          },
        );
        instanceStatus = (await instance.status()).status;
      } catch {
        // Unknown or expired instance: the row below is still authoritative.
        instanceStatus = null;
      }

      // A row is only trusted for a status it reached on purpose. If the instance errored
      // before the failure step could write, report "failed" rather than a stuck "building".
      const failedInstance = instanceStatus === "errored" || instanceStatus === "terminated";
      const status: ReportStatus =
        !FINISHED_STATUSES.has(row.status) && failedInstance ? "failed" : row.status;
      const finished = FINISHED_STATUSES.has(status);

      let error: string | null = row.reason;
      if (!error && failedInstance) {
        error =
          "The background run stopped before it finished. Start a new report; if it keeps " +
          "failing, ask Stockroom support to check the run.";
      }
      if (
        !error &&
        !finished &&
        instanceStatus === null &&
        (row.status === "queued" || row.status === "building")
      ) {
        error =
          "The background run could not be found. It may not have started, or it has " +
          "already finished and been cleaned up.";
      }

      const view = {
        report_id: row.report_id,
        status,
        instance_status: instanceStatus,
        current_step: row.progress_step,
        year: row.year,
        orders_done: row.orders_done,
        orders_total: row.orders_total,
        error,
        finished,
        created_at: isoRequired(row.created_at),
        updated_at: isoRequired(row.updated_at),
        finished_at: isoOrNull(row.finished_at),
        approved_by: row.approved_by,
        summary: row.summary,
      };

      return {
        content: [
          {
            type: "text" as const,
            text: renderReportStatus({
              ...view,
              published_at: isoOrNull(row.published_at),
            }),
          },
        ],
        structuredContent: view,
        _meta: { ui: { resourceUri: widgetUri("task-status") } },
      };
    },
  );
}
