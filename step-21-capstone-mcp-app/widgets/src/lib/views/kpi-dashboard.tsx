import { WidgetShell } from "../app";
import { BarChart, type BarChartRow } from "../chart";
import { formatAmount, formatShortDate } from "../format";
import { DataTable, type TableColumn } from "../table";
import { displayText } from "../text";
import type { InventoryKpis, InventoryTrendPoint } from "../types";
import { WidgetHeader, widgetLocale, type WidgetProps } from "../widget";

function formatCount(value: number, locale?: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
}

/**
 * The KPI dashboard widget, opened by get_inventory_kpis.
 *
 * Shows the company's headline inventory numbers and recent weekly trends: inventory value
 * and low-stock product count over the last 8 weeks, plus purchase-order activity. Bars are
 * plain HTML and CSS from the shared BarChart, so the bundle stays small and accessible.
 */
export function KpiDashboardView({ data, hostContext }: WidgetProps<InventoryKpis>) {
  const locale = widgetLocale(hostContext);
  const trends = Array.isArray(data.trends) ? data.trends : [];

  const cards: Array<{
    key: string;
    label: string;
    value: string;
    detail?: string;
    alert?: boolean;
  }> = [
    {
      key: "inventory-value",
      label: "Inventory value",
      value: formatAmount(String(data.inventory_value), locale),
      detail: "Active products at current unit cost",
    },
    {
      key: "low-stock",
      label: "Low-stock products",
      value: formatCount(data.low_stock_count, locale),
      detail: "At or below reorder point",
    },
    {
      key: "pending-approvals",
      label: "Pending approvals",
      value: formatCount(data.pending_approvals, locale),
      detail: "Purchase orders waiting for a manager",
    },
    {
      key: "open-pos",
      label: "Open purchase orders",
      value: formatCount(data.open_purchase_orders, locale),
      detail: "Draft through partially received",
    },
    {
      key: "overdue",
      label: "Overdue deliveries",
      value: formatCount(data.overdue_deliveries, locale),
      detail: "Past their expected delivery date",
      alert: data.overdue_deliveries > 0,
    },
    {
      key: "active-products",
      label: "Active products",
      value: formatCount(data.active_products, locale),
    },
    {
      key: "suppliers",
      label: "Suppliers",
      value: formatCount(data.suppliers, locale),
    },
  ];

  const valueRows: BarChartRow[] = trends.map((point) => ({
    key: point.week_start,
    label: formatShortDate(point.week_start, locale),
    value: point.inventory_value,
  }));
  const lowStockRows: BarChartRow[] = trends.map((point) => ({
    key: point.week_start,
    label: formatShortDate(point.week_start, locale),
    value: point.low_stock_count,
  }));
  const trendColumns: Array<TableColumn<InventoryTrendPoint>> = [
    {
      key: "week",
      label: "Week of",
      render: (point) => formatShortDate(point.week_start, locale),
    },
    {
      key: "created",
      label: "POs created",
      align: "right",
      render: (point) => formatCount(point.purchase_orders_created, locale),
    },
    {
      key: "deliveries",
      label: "Deliveries received",
      align: "right",
      render: (point) => formatCount(point.deliveries_received, locale),
    },
  ];

  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader
        title="Inventory overview"
        subtitle="Live snapshot for the signed-in company, with the last 8 weeks of trend history."
      />

      <ul className="kpi-grid">
        {cards.map((card) => (
          <li className="kpi-card" key={card.key}>
            <span className="kpi-label">{displayText(card.label)}</span>
            <strong className={card.alert ? "kpi-value overdue-value" : "kpi-value"}>
              {card.value}
            </strong>
            {card.detail ? (
              <span className="kpi-detail">{displayText(card.detail)}</span>
            ) : null}
          </li>
        ))}
      </ul>

      {trends.length > 0 ? (
        <>
          <section className="trend-section" aria-label="Inventory value trend">
            <h3 className="section-title">Inventory value, last 8 weeks</h3>
            <BarChart
              rows={valueRows}
              showTotal={false}
              emptyText="No inventory value history yet."
              formatValue={(value) => formatAmount(value.toFixed(2), locale)}
            />
          </section>

          <section className="trend-section" aria-label="Low-stock trend">
            <h3 className="section-title">Low-stock products, last 8 weeks</h3>
            <BarChart
              rows={lowStockRows}
              showTotal={false}
              emptyText="No low-stock history yet."
              formatValue={(value) => formatCount(value, locale)}
            />
          </section>

          <section className="trend-section" aria-label="Purchase order activity">
            <h3 className="section-title">Purchase order activity</h3>
            <DataTable
              columns={trendColumns}
              rows={trends}
              rowKey={(point) => point.week_start}
              emptyText="No purchase order history yet."
            />
          </section>
        </>
      ) : (
        <p className="widget-muted">No recent trend data is available yet.</p>
      )}
    </WidgetShell>
  );
}
