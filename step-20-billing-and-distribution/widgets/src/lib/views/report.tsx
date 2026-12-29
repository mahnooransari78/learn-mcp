import { Waiting, WidgetShell } from "../app";
import { formatAmount } from "../format";
import { DataTable, type TableColumn } from "../table";
import { taskStatusView, type TaskStatusValue } from "../task-status";
import { displayText } from "../text";
import { WidgetHeader, widgetLocale, type WidgetProps } from "../widget";

export type ImportFailureView = {
  row_number: number;
  source_ref: string;
  reason: string;
};

/**
 * The shape of task-status data as returned by the report tools (start_sales_report
 * as a task result, get_report_status as structured content) or the import tools
 * (bulk_import_orders, get_import_status). Fields are optional because the tools
 * return different shapes, and the widget renders whichever mode the data names.
 */
export type TaskStatusData = {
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

  // Import progress and failures (bulk_import_orders, get_import_status).
  import_id?: string;
  total_rows?: number;
  rows_done?: number;
  rows_failed?: number;
  rows_pending?: number;
  total_orders?: number;
  batches_queued?: number;
  failures?: ImportFailureView[];
  more_failures?: number;
  reason?: string | null;
};

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** Renders a finished report summary. */
function ReportSummary({
  data,
  hostContext,
}: {
  data: TaskStatusData;
  hostContext?: WidgetProps<TaskStatusData>["hostContext"];
}) {
  const locale = widgetLocale(hostContext);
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

  const title = `Report ${displayText(data.report_id ?? "")}`;

  if (!summary) {
    return (
      <>
        <WidgetHeader title={title} />
        <p className="widget-muted">The report summary is not available yet.</p>
      </>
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
    <>
      <WidgetHeader title={title} subtitle={`Year ${summary.year}`} />
      <p>
        {summary.orders} order{plural(summary.orders, "", "s")} &middot; revenue{" "}
        {formatAmount(summary.revenue, locale)}
      </p>
      {bestRevenue > 0 && (
        <p className="widget-muted">
          Best month: {displayText(bestMonth)} (revenue {formatAmount(bestRevenue.toFixed(2), locale)}).
        </p>
      )}
      {summary.top_products.length > 0 && (
        <p className="widget-muted report-section">
          Top products:{" "}
          {summary.top_products
            .map((product) => `${displayText(product.name)} (${formatAmount(product.revenue, locale)})`)
            .join(", ")}
        </p>
      )}
      {summary.top_customers.length > 0 && (
        <p className="widget-muted report-section">
          Top customers:{" "}
          {summary.top_customers
            .map((customer) => `${displayText(customer.name)} (${formatAmount(customer.revenue, locale)})`)
            .join(", ")}
        </p>
      )}
      {data.approved_by && (
        <p className="widget-muted report-section">
          Published after approval by {displayText(data.approved_by)}.
        </p>
      )}
    </>
  );
}

/** Renders progress while the report is being built. */
function TaskProgress({ data }: { data: TaskStatusData }) {
  const progress = data.progress;
  const ordersDone = progress?.ordersDone ?? data.orders_done ?? 0;
  const ordersTotal = progress?.ordersTotal ?? data.orders_total ?? 0;
  const pagesDone = progress?.pagesDone ?? 0;
  const step = progress?.step ?? data.current_step ?? "Working";
  const pct = ordersTotal > 0 ? Math.round((ordersDone / ordersTotal) * 100) : 0;

  return (
    <>
      <WidgetHeader title={`Report ${displayText(data.report_id ?? "")}`} subtitle={step} />
      {ordersTotal > 0 ? (
        <>
          <p className="widget-muted">
            {ordersDone} of {ordersTotal} orders read ({pagesDone} page
            {plural(pagesDone, "", "s")})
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
        </>
      ) : null}
    </>
  );
}

/** Renders an input-required state (confirmation or approval). */
function TaskInputRequired({ data }: { data: TaskStatusData }) {
  const awaitingApproval = data.status === "awaiting_approval";
  const awaitingConfirmation = data.status === "awaiting_confirmation";

  return (
    <>
      <WidgetHeader title={`Report ${displayText(data.report_id ?? "")}`} />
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
    </>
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
function TaskFailed({ data }: { data: TaskStatusData }) {
  return (
    <>
      <WidgetHeader title={`Report ${displayText(data.report_id ?? "")}`} />
      <p className="widget-error" role="alert">
        {displayText(data.error ?? stoppedMessage(data.status))}
      </p>
    </>
  );
}

function importCounts(data: TaskStatusData) {
  const total = Math.max(data.total_rows ?? 0, 0);
  const done = Math.max(data.rows_done ?? 0, 0);
  const failed = Math.max(data.rows_failed ?? 0, 0);
  const pending = Math.max(data.rows_pending ?? Math.max(total - done, 0), 0);
  return { total, done, failed, pending };
}

function importCountsLine(data: TaskStatusData): string {
  const { total, done, failed, pending } = importCounts(data);
  const parts = [
    `${done} of ${total} row${total === 1 ? "" : "s"} done`,
    `${failed} failed`,
  ];
  if (pending > 0) parts.push(`${pending} still waiting`);
  if (data.total_orders !== undefined) {
    parts.push(
      `across ${data.total_orders} order${data.total_orders === 1 ? "" : "s"}`,
    );
  }
  return parts.join(", ");
}

function ImportFailures({ data }: { data: TaskStatusData }) {
  const failures = data.failures ?? [];
  if (failures.length === 0) {
    if (data.more_failures && data.more_failures > 0) {
      return (
        <p className="widget-muted">
          {data.more_failures} more failed order
          {data.more_failures === 1 ? "" : "s"} not shown.
        </p>
      );
    }
    return null;
  }

  const columns: Array<TableColumn<ImportFailureView>> = [
    {
      key: "row",
      label: "Row",
      align: "right",
      render: (failure) => failure.row_number,
    },
    {
      key: "reference",
      label: "Reference",
      render: (failure) => <span className="ref">{displayText(failure.source_ref)}</span>,
    },
    {
      key: "reason",
      label: "Reason",
      render: (failure) => displayText(failure.reason),
    },
  ];

  return (
    <>
      <p className="widget-muted">Failed rows:</p>
      <DataTable
        columns={columns}
        rows={failures}
        rowKey={(failure) => String(failure.row_number)}
        emptyText="No failed rows."
      />
      {data.more_failures && data.more_failures > 0 ? (
        <p className="widget-muted">
          {data.more_failures} more failed order
          {data.more_failures === 1 ? "" : "s"} not shown. Fix the CSV and import it again.
        </p>
      ) : null}
    </>
  );
}

/** Progress while the queue imports rows. */
function ImportProgress({ data }: { data: TaskStatusData }) {
  const { total, done } = importCounts(data);
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const running = data.status === "running";
  const statusLabel = running ? "Running" : "Queued";

  return (
    <>
      <WidgetHeader title={`Import ${displayText(data.import_id ?? "")}`} subtitle={statusLabel} />
      {data.batches_queued !== undefined && data.rows_done === undefined ? (
        <p>
          {data.total_orders ?? 0} order
          {(data.total_orders ?? 0) === 1 ? "" : "s"} from {data.total_rows ?? 0} CSV row
          {(data.total_rows ?? 0) === 1 ? "" : "s"} queued in {data.batches_queued} batch
          {data.batches_queued === 1 ? "" : "es"}.
        </p>
      ) : (
        <p className="widget-muted">{importCountsLine(data)}</p>
      )}
      {total > 0 ? (
        <>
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
          <p className="widget-muted">{pct}% of rows done</p>
        </>
      ) : null}
      <p className="widget-muted">
        Call get_import_status with this import ID to check progress and failed rows.
      </p>
    </>
  );
}

/** Finished import with bounded row-level failures. */
function ImportSummary({ data }: { data: TaskStatusData }) {
  return (
    <>
      <WidgetHeader
        title={`Import ${displayText(data.import_id ?? "")}`}
        subtitle="Complete"
      />
      <p className="widget-muted">{importCountsLine(data)}</p>
      <ImportFailures data={data} />
      {(!data.failures || data.failures.length === 0) && !data.more_failures ? (
        <p className="widget-muted">No failed rows.</p>
      ) : null}
    </>
  );
}

/** Refused import or batches that could not be queued. */
function ImportStopped({ data }: { data: TaskStatusData }) {
  const message =
    data.status === "queue_failed"
      ? `Some import batches could not be queued. ${data.reason ?? "No reason was recorded."} ` +
        "Any batches that were queued may still run."
      : `The import was refused. ${data.reason ?? "No reason was recorded."} ` +
        "Rows that were already imported stay saved.";

  return (
    <>
      <WidgetHeader
        title={`Import ${displayText(data.import_id ?? "")}`}
        subtitle={data.status === "queue_failed" ? "Queue failed" : "Refused"}
      />
      <p className="widget-error" role="alert">
        {displayText(message)}
      </p>
      {data.total_rows !== undefined ? (
        <p className="widget-muted">{importCountsLine(data)}</p>
      ) : null}
      {data.status === "queue_failed" ? <ImportFailures data={data} /> : null}
    </>
  );
}

/** Progress, result, approval and failure states for a background report task. */
export function ReportView({ data, hostContext }: WidgetProps<TaskStatusData>) {
  if (typeof data.import_id === "string") {
    let body;
    switch (taskStatusView(data.status ?? "queued")) {
      case "summary":
        body = <ImportSummary data={data} />;
        break;
      case "stopped":
        body = <ImportStopped data={data} />;
        break;
      case "progress":
      default:
        body = <ImportProgress data={data} />;
        break;
    }
    return <WidgetShell hostContext={hostContext}>{body}</WidgetShell>;
  }

  if (!data.status && !data.report_id) {
    return (
      <WidgetShell hostContext={hostContext}>
        <Waiting />
      </WidgetShell>
    );
  }

  let body;
  switch (taskStatusView(data.status)) {
    case "summary":
      body = <ReportSummary data={data} hostContext={hostContext} />;
      break;
    case "stopped":
      body = <TaskFailed data={data} />;
      break;
    case "input":
      body = <TaskInputRequired data={data} />;
      break;
    case "progress":
    default:
      body = <TaskProgress data={data} />;
      break;
  }

  return <WidgetShell hostContext={hostContext}>{body}</WidgetShell>;
}
