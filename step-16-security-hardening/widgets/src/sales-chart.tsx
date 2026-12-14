import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionError, Connecting, Waiting, WidgetShell, useWidget } from "./lib/app";
import { formatAmount, formatMonth } from "./lib/format";
import { displayText } from "./lib/text";
import type { SalesSummary } from "./lib/types";

type ChartRow = {
  key: string;
  label: string;
  value: number;
  detail: string;
};

/** Flattens a summary into rows the chart can draw, whichever way it is grouped. */
function toChartRows(summary: SalesSummary, locale?: string): ChartRow[] {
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
 * The bars are plain HTML and CSS: no chart library, no canvas, no external
 * requests. That keeps the bundle small and the iframe CSP satisfied, and the
 * numbers stay selectable and readable by a screen reader.
 */
function SalesChart() {
  const { app, data, hostContext, error } = useWidget<SalesSummary>("Sales chart");

  if (error) return <ConnectionError error={error} />;
  if (!app) return <Connecting />;
  if (!data) return <Waiting />;

  const locale = hostContext?.locale;
  const rows = toChartRows(data, locale);
  const total = rows.reduce((sum, row) => sum + (Number.isFinite(row.value) ? row.value : 0), 0);
  const largest = rows.reduce((max, row) => Math.max(max, row.value), 0);
  const unit = UNITS[data.by];

  return (
    <WidgetShell hostContext={hostContext}>
      <div>
        <h2>{TITLES[data.by]}</h2>
        <p className="widget-muted">
          {rows.length} {rows.length === 1 ? unit.one : unit.many} ·{" "}
          {formatAmount(total.toFixed(2), locale)} total
        </p>
      </div>

      {rows.length === 0 ? (
        <p className="widget-muted">No sales data matched those filters.</p>
      ) : (
        <>
          <ul className="chart">
            {rows.map((row) => (
              <li className="chart-row" key={row.key}>
                <span className="chart-label" title={row.label}>
                  {row.label}
                </span>
                <span className="chart-track" aria-hidden="true">
                  <span
                    className="chart-bar"
                    style={{
                      width: `${largest > 0 ? Math.max((row.value / largest) * 100, 2) : 0}%`,
                    }}
                  />
                </span>
                <span className="chart-value">{formatAmount(row.value.toFixed(2), locale)}</span>
                <span className="chart-detail">{row.detail}</span>
              </li>
            ))}
          </ul>

          <div className="total-row">
            <span>Total</span>
            <span className="num">{formatAmount(total.toFixed(2), locale)}</span>
          </div>
        </>
      )}
    </WidgetShell>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SalesChart />
  </StrictMode>,
);
