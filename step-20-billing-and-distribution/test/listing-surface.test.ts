import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServer } from "@modelcontextprotocol/server";
import { enforceMonthlyToolLimit } from "../src/billing/usage-gate.js";
import { runWithRequestContext, type RequestContext } from "../src/context.js";
import type { TenantContext } from "../src/db/tenant.js";
import {
  buildServerInstructions,
  resolveListingSurface,
} from "../src/listing-surface.js";
import type { Identity } from "../src/tenant.js";
import { reportUsageNote } from "../src/tools/start-sales-report.js";
import { registerGetMyPlan } from "../src/tools/get-my-plan.js";
import { RATE_LIMIT_PREFIX } from "../src/tools/write-limit.js";
import type { UserState } from "../src/user-state/durable-object.js";
import { FakeDirectory } from "./fakes.js";

// Step 20, prompt 6: LISTING_SURFACE=chatgpt keeps the monthly usage limits and the
// get_my_plan tool, but exposes no plans, prices, upgrade links or checkout surfaces.

const RESET_AT = Date.parse("2027-01-01T00:00:00.000Z");
const ADMIN: Identity = {
  userId: "user_admin",
  orgId: "org_stockroom",
  role: "admin",
  tier: "shared",
};
const tenantCtx: TenantContext = {
  connectionString: "postgresql://unit-test/tenant",
  orgId: ADMIN.orgId,
};
const BASE_URL = "https://learn-mcp-step-20.example.workers.dev";

type ToolResult = {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
  structuredContent?: Record<string, unknown>;
};

function fakeUserState(
  monthly: Partial<{
    allowed: boolean;
    used: number;
    remaining: number;
    limit: number;
    period: string;
    resetAt: number;
  }> = {},
) {
  const value = {
    allowed: true,
    used: 0,
    remaining: 2000,
    limit: 2000,
    period: "2026-12",
    resetAt: RESET_AT,
    ...monthly,
  };
  return {
    getByName: () => ({
      getMonthlyToolUsage: async () => value,
      consumeMonthlyToolCall: async () => value,
    }),
  } as unknown as DurableObjectNamespace<UserState>;
}

function withRequest<T>(
  userState: DurableObjectNamespace<UserState>,
  callback: () => Promise<T>,
): Promise<T> {
  const context: RequestContext = {
    identity: ADMIN,
    directory: new FakeDirectory(),
    requestId: "listing-surface-test",
    auth: {} as RequestContext["auth"],
    settingsCache: undefined,
    userState,
  };
  return runWithRequestContext(context, callback);
}

function captureGetMyPlan(chatgptListing: boolean) {
  let config:
    | {
        title?: string;
        description?: string;
        outputSchema?: { shape: Record<string, unknown> };
      }
    | undefined;
  let handler: (() => Promise<ToolResult>) | undefined;
  const server = {
    registerTool(name: string, toolConfig: typeof config, toolHandler: typeof handler) {
      assert.equal(name, "get_my_plan");
      config = toolConfig;
      handler = toolHandler;
    },
  } as unknown as McpServer;
  registerGetMyPlan(server, tenantCtx, BASE_URL, undefined, "starter", chatgptListing);
  assert.ok(config);
  assert.ok(handler);
  return { config, handler };
}

test("LISTING_SURFACE resolves to standard or fails closed to the ChatGPT profile", () => {
  assert.equal(resolveListingSurface(undefined), "standard");
  assert.equal(resolveListingSurface(""), "standard");
  assert.equal(resolveListingSurface("standard"), "standard");
  assert.equal(resolveListingSurface("chatgpt"), "chatgpt");
  assert.equal(resolveListingSurface("typo"), "chatgpt");
});

test("ChatGPT listing instructions omit every plan, price, upgrade and checkout surface", () => {
  const chatgpt = buildServerInstructions(true);
  assert.doesNotMatch(chatgpt, /upgrade|checkout|price|stripe|\/billing\/|\$/i);
  assert.match(chatgpt, /Monthly tool-call limits apply/);
  assert.match(chatgpt, /current plan or entitlement/);

  const standard = buildServerInstructions(false);
  assert.match(standard, /start_plan_checkout/);
  assert.match(standard, /Stripe Checkout/);
  assert.match(standard, /upgrade/);
});

test("get_my_plan in ChatGPT mode returns usage only and exposes no plan fields", async () => {
  const { config, handler } = captureGetMyPlan(true);
  assert.equal(config.title, "Get my usage");
  assert.doesNotMatch(config.description ?? "", /upgrade|checkout|price|stripe|plan/i);
  assert.deepEqual(
    Object.keys(config.outputSchema?.shape ?? {}).sort(),
    ["monthly_tool_calls", "percent_used", "period", "remaining", "resets_at", "used"],
  );

  const result = await withRequest(
    fakeUserState({ used: 1998, remaining: 2 }),
    () => handler!(),
  );
  assert.notEqual(result.isError, true);
  assert.deepEqual(result.structuredContent, {
    monthly_tool_calls: 2000,
    used: 1998,
    remaining: 2,
    percent_used: 99.9,
    period: "2026-12",
    resets_at: "2027-01-01T00:00:00.000Z",
  });
  const text = result.content.map((block) => block.text).join("\n");
  assert.match(text, /1,998 of 2,000 tool calls used/);
  assert.match(text, /Resets 2027-01-01T00:00:00.000Z/);
  assert.doesNotMatch(JSON.stringify(result), /plan_name|price_usd|plan_summary|next_plan|upgrade|billing\/upgrade|Stripe|checkout/i);

  const standard = captureGetMyPlan(false);
  assert.equal(standard.config.title, "Get my plan and usage");
  assert.match(standard.config.description ?? "", /start_plan_checkout/);
  assert.ok("next_plan" in (standard.config.outputSchema?.shape ?? {}));
});

test("ChatGPT mode still refuses over-limit calls, without plan or checkout details", async () => {
  const atLimit = { allowed: false, used: 2000, remaining: 0 };
  const limited = await withRequest(fakeUserState(atLimit), () =>
    enforceMonthlyToolLimit(tenantCtx, "list_orders", BASE_URL, "starter", true),
  );
  assert.ok(limited);
  const text = (limited as unknown as ToolResult).content
    .map((block) => block.text)
    .join("\n");
  assert.ok(text.includes(RATE_LIMIT_PREFIX));
  assert.match(text, /No data was changed/);
  assert.match(text, /resets at 2027-01-01T00:00:00.000Z/);
  assert.match(text, /unavailable with the company's current plan or entitlement/);
  assert.doesNotMatch(text, /Starter|Growth|Scale|\$|upgrade|checkout|stripe|\/billing\/upgrade|price/i);

  const standard = await withRequest(fakeUserState(atLimit), () =>
    enforceMonthlyToolLimit(tenantCtx, "list_orders", BASE_URL, "starter", false),
  );
  assert.ok(standard);
  const standardText = (standard as unknown as ToolResult).content
    .map((block) => block.text)
    .join("\n");
  assert.match(standardText, /Upgrade to Growth/);
  assert.match(standardText, /\/billing\/upgrade\?plan=growth/);
});

test("start_sales_report confirmation usage note hides the plan name in ChatGPT mode", () => {
  const standard = reportUsageNote({
    chatgptListing: false,
    planName: "Starter",
    limit: 2000,
    used: 500,
    remaining: 1500,
  });
  assert.match(standard, /^Monthly plan usage:/);
  assert.match(standard, /the Starter plan's 2,000 calls per month/);

  const chatgpt = reportUsageNote({
    chatgptListing: true,
    planName: "Starter",
    limit: 2000,
    used: 500,
    remaining: 1500,
  });
  assert.match(chatgpt, /^Monthly usage:/);
  assert.match(chatgpt, /2,000 calls per month/);
  assert.match(chatgpt, /1,499 calls left after this report/);
  assert.doesNotMatch(chatgpt, /Starter|Growth|Scale|\$|upgrade|checkout|stripe|price/i);
});
