import { requestContext } from "../context";
import type { TenantContext } from "../db/tenant";
import { tenantObjectName } from "../tenant";
import { logDatabaseFailure, logDurableObjectFailure, toolError } from "../tools/errors";
import { RATE_LIMIT_PREFIX } from "../tools/write-limit";
import { PLAN_IDS, planById, type PlanId } from "./plans";
import { readCompanyPlan } from "./store";

export interface MonthlyUsageSnapshot {
  used: number;
  remaining: number;
  limit: number;
  period: string;
  resetAt: number;
}

// Reads the company's plan, or uses the test-only plan override supplied by the Worker
// test harness (vitest.config.ts). Production never sets that binding, so a database error
// still fails closed in enforceMonthlyToolLimit.
export async function readBillingPlanId(
  ctx: TenantContext,
  planIdOverride?: PlanId,
): Promise<PlanId> {
  if (planIdOverride) return planIdOverride;
  return (await readCompanyPlan(ctx)).planId;
}

// Reads the company's monthly counter without spending a call. get_my_plan and the
// high-usage confirmation need the live number but must not change it.
export async function readMonthlyUsage(limit: number): Promise<MonthlyUsageSnapshot> {
  const call = requestContext();
  const companyState = call.userState.getByName(tenantObjectName(call.identity, "org"));
  return companyState.getMonthlyToolUsage(limit);
}

interface MonthlyUsage {
  allowed: boolean;
  used: number;
  remaining: number;
  limit: number;
  period: string;
  resetAt: number;
}

// The company-wide monthly allowance check that runs before every tool handler.
// The plan comes from Neon using the verified tenant context; the counter lives in a
// Durable Object named org:<orgId>, so one company's calls can never spend another's.
// Fail closed on either lookup: a database or Durable Object outage must not make the
// paid limit disappear.
export async function enforceMonthlyToolLimit(
  ctx: TenantContext,
  tool: string,
  baseUrl: string,
  planIdOverride?: PlanId,
  chatgptListing = false,
): Promise<ReturnType<typeof toolError> | null> {
  let plan;
  try {
    plan = planById(await readBillingPlanId(ctx, planIdOverride));
  } catch (error) {
    logDatabaseFailure("billing.usage.plan", error);
    return toolError(
      "Could not verify the company's plan and monthly usage, so nothing was changed. Try again in a moment.",
    );
  }

  let usage: MonthlyUsage;
  try {
    const call = requestContext();
    const companyState = call.userState.getByName(tenantObjectName(call.identity, "org"));
    usage = await companyState.consumeMonthlyToolCall(plan.monthlyToolCalls);
  } catch (error) {
    logDurableObjectFailure("billing.usage.counter", error);
    return toolError(
      "Could not verify the company's plan and monthly usage, so nothing was changed. Try again in a moment.",
    );
  }

  if (usage.allowed) return null;

  const resetAt = new Date(usage.resetAt).toISOString();
  if (chatgptListing) {
    return toolError(
      `${RATE_LIMIT_PREFIX} the monthly tool-call limit for ${tool} is reached for this company ` +
        `(${usage.period}): ${usage.used.toLocaleString("en-US")} of ` +
        `${usage.limit.toLocaleString("en-US")} calls used. No data was changed. ` +
        `The allowance resets at ${resetAt}. This feature is unavailable with the company's ` +
        "current plan or entitlement.",
    );
  }

  const index = PLAN_IDS.indexOf(plan.id);
  const nextPlanId = PLAN_IDS[Math.min(index + 1, PLAN_IDS.length - 1)] ?? plan.id;
  const nextPlan = planById(nextPlanId);
  const origin = baseUrl.replace(/\/+$/, "");
  const upgradeUrl = `${origin}/billing/upgrade?plan=${nextPlan.id}`;
  const upgradeMessage =
    nextPlan.id === plan.id
      ? `This is the highest self-serve plan; contact Stockroom to raise the limit: ${upgradeUrl}`
      : `Upgrade to ${nextPlan.name} (${nextPlan.monthlyToolCalls.toLocaleString("en-US")} calls per month) here: ${upgradeUrl}`;

  return toolError(
    `${RATE_LIMIT_PREFIX} the monthly tool-call limit for ${tool} is reached for this company ` +
      `on the ${plan.name} plan (${usage.period}): ${usage.used.toLocaleString("en-US")} of ` +
      `${usage.limit.toLocaleString("en-US")} calls used. No data was changed. ` +
      `The allowance resets at ${resetAt}. ${upgradeMessage} ` +
      "The link opens in a browser outside the chat; the plan changes only after Stripe confirms payment.",
  );
}