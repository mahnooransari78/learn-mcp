import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { PLAN_IDS, planById, type PlanId } from "../billing/plans";
import {
  readBillingPlanId,
  readMonthlyUsage,
  type MonthlyUsageSnapshot,
} from "../billing/usage-gate";
import type { TenantContext } from "../db/tenant";
import { widgetUri } from "../ui/widgets";
import type { AppToolConfig } from "./app-tool-config";
import { logDatabaseFailure, logDurableObjectFailure, toolError } from "./errors";

const InputSchema = z.object({});

const NextPlanSchema = z.object({
  plan: z.enum(PLAN_IDS),
  plan_name: z.string(),
  price_usd: z.number(),
  monthly_tool_calls: z.number().int(),
  upgrade_url: z.string().min(1),
});

// Standard profile: plan, price, usage and the next plan with its upgrade URL.
const OutputSchema = z.object({
  plan: z.enum(PLAN_IDS),
  plan_name: z.string(),
  price_usd: z.number(),
  monthly_tool_calls: z.number().int(),
  plan_summary: z.string(),
  used: z.number().int(),
  remaining: z.number().int(),
  percent_used: z.number(),
  period: z.string(),
  resets_at: z.string(),
  next_plan: NextPlanSchema.nullable(),
});

// ChatGPT listing profile (OpenAI Plugin Guidelines 5.1): usage and reset time only.
// The schema itself has no plan, price, next-plan or upgrade fields, so they cannot leak
// through structured content, tools/list or a model that reads the schema.
const UsageOutputSchema = z.object({
  monthly_tool_calls: z.number().int(),
  used: z.number().int(),
  remaining: z.number().int(),
  percent_used: z.number(),
  period: z.string(),
  resets_at: z.string(),
});

type PlanOutput = z.infer<typeof OutputSchema>;
type UsageOutput = z.infer<typeof UsageOutputSchema>;

function percentUsed(usage: MonthlyUsageSnapshot): number {
  return usage.limit > 0
    ? Math.min(100, Math.round((usage.used / usage.limit) * 1000) / 10)
    : 0;
}

function renderPlan(data: PlanOutput): string {
  const lines = [
    "Company plan: " + data.plan_name + " ($" + data.price_usd + "/month, " +
      data.monthly_tool_calls.toLocaleString("en-US") + " tool calls per month).",
    "This month (" + data.period + "): " + data.used.toLocaleString("en-US") + " of " +
      data.monthly_tool_calls.toLocaleString("en-US") + " tool calls used (" +
      data.percent_used + "%), " + data.remaining.toLocaleString("en-US") + " remaining. " +
      "Resets " + data.resets_at + ".",
    data.plan_summary,
  ];
  if (data.next_plan) {
    lines.push(
      "Next plan: " + data.next_plan.plan_name + " ($" + data.next_plan.price_usd +
        "/month, " + data.next_plan.monthly_tool_calls.toLocaleString("en-US") +
        " calls). Ask the assistant to upgrade or open " + data.next_plan.upgrade_url +
        ". The plan changes only after Stripe confirms payment by webhook.",
    );
  } else {
    lines.push("This is the highest self-serve plan; contact Stockroom to raise the limit.");
  }
  return lines.join("\n");
}

function renderUsage(data: UsageOutput): string {
  return (
    "Monthly usage (" + data.period + "): " + data.used.toLocaleString("en-US") + " of " +
    data.monthly_tool_calls.toLocaleString("en-US") + " tool calls used (" +
    data.percent_used + "%), " + data.remaining.toLocaleString("en-US") +
    " remaining. Resets " + data.resets_at + "."
  );
}

export function registerGetMyPlan(
  server: McpServer,
  tenantCtx: TenantContext,
  baseUrl: string,
  scopeChallenge?: ScopeChallengeHandler,
  planIdOverride?: PlanId,
  chatgptListing = false,
): void {
  const loadPlanAndUsage = async (): Promise<
    | { ok: true; plan: ReturnType<typeof planById>; usage: MonthlyUsageSnapshot }
    | { ok: false; error: ReturnType<typeof toolError> }
  > => {
    let planId: PlanId;
    try {
      planId = await readBillingPlanId(tenantCtx, planIdOverride);
    } catch (error) {
      logDatabaseFailure("get_my_plan.plan", error);
      return {
        ok: false,
        error: toolError(
          "Could not read the company's " + (chatgptListing ? "monthly allowance" : "plan") +
            ". Try again in a moment.",
        ),
      };
    }
    const plan = planById(planId);
    let usage: MonthlyUsageSnapshot;
    try {
      usage = await readMonthlyUsage(plan.monthlyToolCalls);
    } catch (error) {
      logDurableObjectFailure("get_my_plan.usage", error);
      return {
        ok: false,
        error: toolError("Could not read the company's monthly usage. Try again in a moment."),
      };
    }
    return { ok: true, plan, usage };
  };

  if (chatgptListing) {
    const config: AppToolConfig<typeof InputSchema, typeof UsageOutputSchema> = {
      title: "Get my usage",
      description:
        "Use when the user asks how many tool calls remain this month or when the " +
        "allowance resets. Opens the monthly usage widget (MCP Apps). Reports monthly " +
        "usage only. Read-only and does not spend a tool call.",
      inputSchema: InputSchema,
      outputSchema: UsageOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: widgetUri("plan-card") } },
      ...(scopeChallenge ? { scopeChallenge } : {}),
    };
    registerAppTool(server, "get_my_plan", config, async () => {
      const loaded = await loadPlanAndUsage();
      if (!loaded.ok) return loaded.error;
      const { plan, usage } = loaded;
      const data: UsageOutput = {
        monthly_tool_calls: plan.monthlyToolCalls,
        used: usage.used,
        remaining: usage.remaining,
        percent_used: percentUsed(usage),
        period: usage.period,
        resets_at: new Date(usage.resetAt).toISOString(),
      };
      return {
        content: [{ type: "text" as const, text: renderUsage(data) }],
        structuredContent: data,
        _meta: { ui: { resourceUri: widgetUri("plan-card") } },
      };
    });
    return;
  }

  const config: AppToolConfig<typeof InputSchema, typeof OutputSchema> = {
    title: "Get my plan and usage",
    description:
      "Use when the user asks what plan the company is on, how many monthly tool calls " +
      "remain, when the allowance resets, or how to upgrade. Opens the plan-and-usage " +
      "widget (MCP Apps). Read-only and does not spend a tool call or start checkout. " +
      "To upgrade, use start_plan_checkout; the plan changes only after Stripe's verified " +
      "webhook updates it.",
    inputSchema: InputSchema,
    outputSchema: OutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: widgetUri("plan-card") } },
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(server, "get_my_plan", config, async () => {
    const loaded = await loadPlanAndUsage();
    if (!loaded.ok) return loaded.error;
    const { plan, usage } = loaded;
    const index = PLAN_IDS.indexOf(plan.id);
    const nextId = PLAN_IDS[index + 1];
    const origin = baseUrl.replace(/\/+$/, "");
    const next_plan = nextId
      ? (() => {
          const next = planById(nextId);
          return {
            plan: next.id,
            plan_name: next.name,
            price_usd: next.priceUsd,
            monthly_tool_calls: next.monthlyToolCalls,
            upgrade_url: (origin || "") + "/billing/upgrade?plan=" + next.id,
          };
        })()
      : null;
    const data: PlanOutput = {
      plan: plan.id,
      plan_name: plan.name,
      price_usd: plan.priceUsd,
      monthly_tool_calls: plan.monthlyToolCalls,
      plan_summary: plan.summary,
      used: usage.used,
      remaining: usage.remaining,
      percent_used: percentUsed(usage),
      period: usage.period,
      resets_at: new Date(usage.resetAt).toISOString(),
      next_plan,
    };
    return {
      content: [{ type: "text" as const, text: renderPlan(data) }],
      structuredContent: data,
      _meta: { ui: { resourceUri: widgetUri("plan-card") } },
    };
  });
}
