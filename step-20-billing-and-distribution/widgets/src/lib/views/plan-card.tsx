import type { App } from "@modelcontextprotocol/ext-apps";
import { WidgetShell } from "../app";
import { displayText } from "../text";
import type { PlanCardData } from "../types";
import { WidgetHeader, widgetLocale, type WidgetProps } from "../widget";

function formatNumber(value: number, locale?: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
}

type PlanCardProps = WidgetProps<PlanCardData> & {
  app?: App;
};

/**
 * The plan-and-usage widget opened by get_my_plan. It never starts checkout.
 *
 * The standard server sends plan and price fields; the ChatGPT listing profile sends
 * usage only. Missing optional fields hide the plan name, price, next-plan block and
 * upgrade button, so the same resource serves both listings.
 */
export function PlanCardView({ data, hostContext, app }: PlanCardProps) {
  const locale = widgetLocale(hostContext);
  const percent = Number.isFinite(data.percent_used)
    ? Math.max(0, Math.min(100, data.percent_used))
    : 0;
  const resetDate = new Date(data.resets_at);
  const resetsLabel = Number.isNaN(resetDate.getTime())
    ? displayText(data.resets_at)
    : resetDate.toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" });
  const nextPlan = data.next_plan;
  const showPlan = typeof data.price_usd === "number";
  const heading = data.plan_name ? displayText(data.plan_name) + " plan" : "Monthly usage";

  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader
        title={heading}
        subtitle={data.plan_summary ? displayText(data.plan_summary) : undefined}
      />
      <div
        className="plan-progress"
        role="progressbar"
        aria-label="Monthly tool-call usage"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <span className="chart-track">
          <span className="chart-bar" style={{ width: percent + "%" }} />
        </span>
        <span className="plan-progress-label">
          {formatNumber(data.used, locale)} of {formatNumber(data.monthly_tool_calls, locale)} tool calls used ({data.percent_used}%) in {displayText(data.period)}
        </span>
      </div>
      <ul className="kpi-grid">
        <li className="kpi-card">
          <span className="kpi-label">Remaining</span>
          <strong className="kpi-value">{formatNumber(data.remaining, locale)}</strong>
          <span className="kpi-detail">Resets {resetsLabel}</span>
        </li>
        {showPlan ? (
          <li className="kpi-card">
            <span className="kpi-label">Price</span>
            <strong className="kpi-value">${data.price_usd}/mo</strong>
            <span className="kpi-detail">Billed monthly</span>
          </li>
        ) : null}
        <li className="kpi-card">
          <span className="kpi-label">Monthly limit</span>
          <strong className="kpi-value">{formatNumber(data.monthly_tool_calls, locale)}</strong>
          <span className="kpi-detail">Tool calls per month</span>
        </li>
      </ul>
      {nextPlan ? (
        <div className="plan-upgrade">
          <span className="kpi-label">Next plan</span>
          <p>
            {displayText(nextPlan.plan_name)} — ${nextPlan.price_usd}/month, {formatNumber(nextPlan.monthly_tool_calls, locale)} tool calls per month.
          </p>
          <p className="widget-muted">
            Checkout opens outside this card in your browser, and the plan changes only after Stripe confirms payment.
          </p>
          <button
            type="button"
            className="primary"
            disabled={!app}
            onClick={() => {
              if (app) void app.openLink({ url: nextPlan.upgrade_url });
            }}
          >
            Open upgrade page
          </button>
        </div>
      ) : null}
      {showPlan && !nextPlan ? (
        <p className="widget-muted">This is the highest self-serve plan. Contact Stockroom to raise the limit.</p>
      ) : null}
      <p className="form-hint">Viewing this card does not spend a tool call.</p>
    </WidgetShell>
  );
}
