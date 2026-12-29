import { WidgetShell } from "../app";
import { BarChart, type BarChartRow } from "../chart";
import { formatAmount, formatMonth } from "../format";
import { displayText } from "../text";
import type { SalesSummary } from "../types";
import { WidgetHeader, widgetLocale, type WidgetProps } from "../widget";

/** Flattens a summary into rows the chart can draw, whichever way it is grouped. */
function toChartRows(summary: SalesSummary, locale?: string): BarChartRow[] {
  switch (summary.by) {
    case "month":
      // The tool returns months newest first. A chart reads better oldest first.
      return [...summary.rows].reverse().map((row) => ({
        key: row.month,
        label: formatMonth(row.month, locale),
        value: Number(row.revenue),
        detail: `${row.order_count} order${row.order_count === 1 ? "" : "s"}`,
      }));

    case "product":
      return summary.rows.map((row) => ({
        key: row.product_id,
        label: displayText(row.name),
        value: Number(row.total_revenue),
        detail:
          `${row.order_count} order${row.order_count === 1 ? "" : "s"} · ` +
          `${row.total_quantity} unit${row.total_quantity === 1 ? "" : "s"}`,
      }));

    case "customer":
      return summary.rows.map((row) => ({
        key: row.customer_id,
        label: displayText(row.name),
        value: Number(row.total_spent),
        detail: `${row.order_count} order${row.order_count === 1 ? "" : "s"} · ${displayText(row.email)}`,
      }));
  }
}

const TITLES: Record<SalesSummary["by"], string> = {
  month: "Revenue by month",
  product: "Revenue by product",
  customer: "Revenue by customer",
};

const UNITS: Record<SalesSummary["by"], { one: string; many: string }> = {
  month: { one: "month", many: "months" },
  product: { one: "product", many: "products" },
  customer: { one: "customer", many: "customers" },
};

/**
 * The sales chart widget, opened by get_sales_summary.
 *
 * The bars are plain HTML and CSS from the shared BarChart primitive: no chart
 * library, no canvas, no external requests. That keeps the bundle small and
 * the iframe CSP satisfied, and the numbers stay selectable and readable by a
 * screen reader.
 */
export function SalesChartView({ data, hostContext }: WidgetProps<SalesSummary>) {
  const locale = widgetLocale(hostContext);
  const rows = toChartRows(data, locale);
  const total = rows.reduce(
    (sum, row) => sum + (Number.isFinite(row.value) ? row.value : 0),
    0,
  );
  const unit = UNITS[data.by];

  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader
        title={TITLES[data.by]}
        subtitle={
          `${rows.length} ${rows.length === 1 ? unit.one : unit.many} · ` +
          `${formatAmount(total.toFixed(2), locale)} total`
        }
      />
      <BarChart
        rows={rows}
        formatValue={(value) => formatAmount(value.toFixed(2), locale)}
      />
    </WidgetShell>
  );
}
