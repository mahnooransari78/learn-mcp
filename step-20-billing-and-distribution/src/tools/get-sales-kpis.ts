import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { SalesKpis, SalesStore } from "../sales/store";
import { widgetUri } from "../ui/widgets";
import { UNTRUSTED_INLINE_NOTICE, untrustedInline } from "../untrusted";
import type { AppToolConfig } from "./app-tool-config";
import { calendarDate, isOrderedDateRange } from "./date-range";
import { logDatabaseFailure, toolError } from "./errors";

const InputSchema = z
  .object({
    start_date: calendarDate
      .optional()
      .describe("Only include orders on or after this date (YYYY-MM-DD)."),
    end_date: calendarDate
      .optional()
      .describe("Only include orders on or before this date (YYYY-MM-DD)."),
  })
  .refine(isOrderedDateRange, {
    message: "start_date must be on or before end_date.",
    path: ["end_date"],
  });

const MetricSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: z.union([z.string(), z.number()]),
  format: z.enum(["currency", "number", "text"]).optional(),
  detail: z.string().nullable().optional(),
});

const OutputSchema = z.object({
  title: z.string(),
  subtitle: z.string().nullable().optional(),
  metrics: z.array(MetricSchema),
});

type KpiCardData = z.infer<typeof OutputSchema>;

function periodLabel(startDate?: string, endDate?: string): string {
  if (startDate && endDate) return `${startDate} to ${endDate}`;
  if (startDate) return `From ${startDate}`;
  if (endDate) return `Through ${endDate}`;
  return "All orders";
}

function buildKpiCard(kpis: SalesKpis, period: string): KpiCardData {
  const metrics: KpiCardData["metrics"] = [
    {
      key: "revenue",
      label: "Revenue",
      value: kpis.revenue,
      format: "currency",
      detail: kpis.order_count === 0 ? "No orders in this period" : null,
    },
    {
      key: "order_count",
      label: "Orders",
      value: kpis.order_count,
      format: "number",
    },
    {
      key: "avg_order_value",
      label: "Avg order value",
      value: kpis.avg_order_value,
      format: "currency",
    },
    {
      key: "units_sold",
      label: "Units sold",
      value: kpis.units_sold,
      format: "number",
    },
    {
      key: "customer_count",
      label: "Customers",
      value: kpis.customer_count,
      format: "number",
    },
    {
      key: "product_count",
      label: "Products sold",
      value: kpis.product_count,
      format: "number",
    },
  ];

  if (kpis.top_product) {
    metrics.push({
      key: "top_product",
      label: "Top product",
      value: kpis.top_product.name,
      format: "text",
      detail:
        `${kpis.top_product.total_revenue} revenue from ` +
        `${kpis.top_product.total_quantity} unit${kpis.top_product.total_quantity === 1 ? "" : "s"}`,
    });
  }
  if (kpis.top_customer) {
    metrics.push({
      key: "top_customer",
      label: "Top customer",
      value: kpis.top_customer.name,
      format: "text",
      detail:
        `${kpis.top_customer.total_spent} across ` +
        `${kpis.top_customer.order_count} order${kpis.top_customer.order_count === 1 ? "" : "s"}`,
    });
  }

  return { title: "Sales KPIs", subtitle: period, metrics };
}

function renderKpis(data: KpiCardData): string {
  let hasTextValue = false;
  const lines = data.metrics.map((metric) => {
    // Text values can come from company records (for example a product or customer
    // name), so quote them as data the same way the chart and table tools do.
    const isText = metric.format === "text";
    if (isText) hasTextValue = true;
    const value = isText ? untrustedInline(String(metric.value)) : String(metric.value);
    const detail = metric.detail ? ` (${metric.detail})` : "";
    return `- ${metric.label}: ${value}${detail}`;
  });
  const header = `${data.title}: ${data.subtitle ?? ""}`.trimEnd();
  return [header, ...(hasTextValue ? [UNTRUSTED_INLINE_NOTICE] : []), ...lines].join("\n");
}

export function registerGetSalesKpis(
  server: McpServer,
  store: SalesStore,
  scopeChallenge?: ScopeChallengeHandler,
) {
  const config: AppToolConfig<typeof InputSchema, typeof OutputSchema> = {
    title: "Get sales KPIs",
    description:
      "Use when the user asks for a headline number, a quick sales snapshot or key " +
      "metrics for a period. Opens the KPI card widget (MCP Apps) with revenue, " +
      "order count, average order value, units sold, customer and product counts, " +
      "plus the top product and top customer. Optional start_date and end_date " +
      "choose which orders are counted. Use get_sales_summary for a bar chart of " +
      "totals grouped by month, product or customer, list_orders for individual " +
      "orders, and answer_business_question for category mix or one customer's " +
      "order history. Read-only.",
    inputSchema: InputSchema,
    outputSchema: OutputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { resourceUri: widgetUri("kpi-card") } },
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "get_sales_kpis",
    config,
    async (input) => {
      try {
        const kpis = await store.getSalesKpis({
          start_date: input.start_date,
          end_date: input.end_date,
        });
        const period = periodLabel(input.start_date, input.end_date);
        const data = buildKpiCard(kpis, period);
        return {
          content: [{ type: "text" as const, text: renderKpis(data) }],
          structuredContent: data,
          _meta: { ui: { resourceUri: widgetUri("kpi-card") } },
        };
      } catch (error) {
        logDatabaseFailure("get_sales_kpis", error);
        return toolError("Failed to get sales KPIs. Try again in a moment.");
      }
    },
  );
}
