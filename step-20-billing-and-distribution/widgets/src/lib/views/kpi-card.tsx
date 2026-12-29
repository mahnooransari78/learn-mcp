import { WidgetShell } from "../app";
import { formatMetricValue } from "../format";
import { displayText } from "../text";
import type { KpiCardData } from "../types";
import { WidgetHeader, widgetLocale, type WidgetProps } from "../widget";

/**
 * The KPI card widget, opened by a metrics tool (for example get_sales_kpis).
 *
 * It shows one headline number or a small grid of metrics for a period. Unlike
 * the chart it never plots a trend, and unlike the table it never lists rows.
 */
export function KpiCardView({ data, hostContext }: WidgetProps<KpiCardData>) {
  const locale = widgetLocale(hostContext);
  const metrics = data.metrics ?? [];

  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader
        title={data.title || "Key metrics"}
        subtitle={data.subtitle ?? undefined}
      />

      {metrics.length === 0 ? (
        <p className="widget-muted">No metrics matched those filters.</p>
      ) : (
        <ul className="kpi-grid">
          {metrics.map((metric) => (
            <li className="kpi-card" key={metric.key}>
              <span className="kpi-label">{displayText(metric.label)}</span>
              <strong className="kpi-value">
                {formatMetricValue(metric.value, metric.format, locale)}
              </strong>
              {metric.detail ? (
                <span className="kpi-detail">{displayText(metric.detail)}</span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </WidgetShell>
  );
}
