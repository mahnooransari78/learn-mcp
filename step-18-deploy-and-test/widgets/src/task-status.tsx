import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionError, Connecting, Waiting, WidgetShell, useWidget } from "./lib/app";
import { formatAmount } from "./lib/format";
import { taskStatusView, type TaskStatusValue } from "./lib/task-status";

/**
 * The shape of task status data as returned by start_sales_report (task result)
 * or get_report_status (structured content). Fields are optional because the two
 * tools return different shapes, and the widget renders whatever is available.
 */
type TaskStatusData = {
  report_id?: string;
  status?: TaskStatusValue;
  year?: number | null;
  taskId?: string;
  resultType?: "task";
  progress?: {
    ordersDone: number;
    ordersTotal: number;
    pagesDone: number;
    step: string;
  };
  orders_done?: number;
  orders_total?: number;
  summary?: unknown;
  error?: string | null;
  finished?: boolean;
  current_step?: string;
  instance_status?: string | null;
  approved_by?: string | null;
  published_at?: string | null;
};

function readTaskStatus(result: { structuredContent?: unknown } | null): TaskStatusData {
  if (!result) return {};
  const sc = result.structuredContent;
  if (sc && typeof sc === "object") return sc as TaskStatusData;
  return {};
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** Renders a finished report summary. */
function ReportSummary(data: TaskStatusData) {
  const summary = data.summary as
    | {
        year: number;
        orders: number;
        revenue: string;
        months: Array<{ month: string; orders: number; revenue: string }>;
        top_products: Array<{ name: string; revenue: string }>;
        top_customers: Array<{ name: string; revenue: string }>;
        product_count: number;
        customer_count: number;
      }
    | undefined;

  if (!summary) {
    return (
      <div className="task-status">
        <h2>Report {data.report_id}</h2>
        <p className="widget-muted">The report summary is not available yet.</p>
      </div>
    );
  }

  let bestMonth = "";
  let bestRevenue = 0;
  for (const month of summary.months) {
    const revenue = Number(month.revenue);
    if (revenue > bestRevenue) {
      bestRevenue = revenue;
      bestMonth = month.month;
    }
  }

  return (
    <div className="task-status task-status-complete">
      <h2>Report {data.report_id} &mdash; {summary.year}</h2>
      <p>
        {summary.orders} order{plural(summary.orders, "", "s")} &middot; revenue{" "}
        {formatAmount(summary.revenue)}
      </p>
      {bestRevenue > 0 && (
        <p className="widget-muted">
          Best month: {bestMonth} (revenue {formatAmount(bestRevenue.toFixed(2))}).
        </p>
      )}
      {summary.top_products.length > 0 && (
        <div>
          <p className="widget-muted" style={{ marginTop: 8 }}>
            Top products:{" "}
            {summary.top_products
              .map((p) => `${p.name} (${formatAmount(p.revenue)})`)
              .join(", ")}
          </p>
        </div>
      )}
      {summary.top_customers.length > 0 && (
        <div>
          <p className="widget-muted" style={{ marginTop: 8 }}>
            Top customers:{" "}
            {summary.top_customers
              .map((c) => `${c.name} (${formatAmount(c.revenue)})`)
              .join(", ")}
          </p>
        </div>
      )}
      {data.approved_by && (
        <div>
          <p className="widget-muted" style={{ marginTop: 8 }}>
            Published after approval by {data.approved_by}.
          </p>
        </div>
      )}
    </div>
  );
}

/** Renders progress while the report is being built. */
function TaskProgress(data: TaskStatusData) {
  const progress = data.progress;
  const ordersDone = progress?.ordersDone ?? data.orders_done ?? 0;
  const ordersTotal = progress?.ordersTotal ?? data.orders_total ?? 0;
  const pagesDone = progress?.pagesDone ?? 0;
  const step = progress?.step ?? data.current_step ?? "Working";

  const pct = ordersTotal > 0 ? Math.round((ordersDone / ordersTotal) * 100) : 0;

  return (
    <div className="task-status task-status-working">
      <h2>Report {data.report_id}</h2>
      <p>{step}</p>
      {ordersTotal > 0 ? (
        <div>
          <p className="widget-muted">
            {ordersDone} of {ordersTotal} orders read ({pagesDone} page{plural(pagesDone, "", "s")})
          </p>
          <div className="chart-track">
            <span
              className="chart-bar"
              style={{ width: `${Math.max(pct, 2)}%` }}
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
              role="progressbar"
            />
          </div>
          <p className="widget-muted">{pct}% complete</p>
        </div>
      ) : (
        <p className="widget-muted">{step}</p>
      )}
    </div>
  );
}

/** Renders an input-required state (confirmation or approval). */
function TaskInputRequired(data: TaskStatusData) {
  const awaitingApproval = data.status === "awaiting_approval";
  const awaitingConfirmation = data.status === "awaiting_confirmation";

  return (
    <div className="task-status task-status-input">
      <h2>Report {data.report_id}</h2>
      <p>
        {awaitingApproval
          ? "This report is waiting for a company admin to approve it before it can be published."
          : awaitingConfirmation
            ? "This report is waiting for your confirmation before it can be built."
            : "This report is waiting for your input before it can proceed."}{" "}
        {data.year != null ? `Year: ${data.year}` : null}
      </p>
      <p className="widget-muted">
        {awaitingApproval
          ? "A company admin can publish it with approve_report."
          : awaitingConfirmation
            ? "Answer the confirmation the client shows for this task, then check the status again."
            : "Check your client for the confirmation or approval form, then submit it to continue."}
      </p>
    </div>
  );
}

function stoppedMessage(status: TaskStatusValue | undefined): string {
  switch (status) {
    case "no_data":
      return "No report was built: that year has no orders.";
    case "refused":
      return "The report was refused.";
    case "expired":
      return "The report expired before it was approved.";
    case "cancelled":
      return "The report was cancelled.";
    default:
      return "The report could not be completed.";
  }
}

/** Renders a failed or cancelled state. */
function TaskFailed(data: TaskStatusData) {
  return (
    <div className="task-status task-status-failed">
      <h2>Report {data.report_id}</h2>
      <p className="widget-error">
        {data.error ?? stoppedMessage(data.status)}
      </p>
    </div>
  );
}

function TaskStatus() {
  const { data, error } = useWidget<TaskStatusData>("Task status");

  if (error) return <ConnectionError error={error} />;
  const result = data ?? {};

  if (!result.status && !result.report_id) return <Waiting />;

  switch (taskStatusView(result.status)) {
    case "summary":
      return ReportSummary(result);
    case "stopped":
      return TaskFailed(result);
    case "input":
      return TaskInputRequired(result);
    case "progress":
    default:
      return TaskProgress(result);
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TaskStatus />
  </StrictMode>,
);
