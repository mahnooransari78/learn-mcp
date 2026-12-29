import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import Stripe from "stripe";
import {
  CheckoutPermissionError,
  startPlanCheckout,
  type CheckoutGateway,
  type CheckoutSessionRequest,
} from "../src/billing/checkout.js";
import {
  DEFAULT_PLAN_ID,
  PLANS,
  PLAN_IDS,
  planByLookupKey,
  planById,
  type PlanId,
} from "../src/billing/plans.js";
import type {
  CheckoutSessionRecord,
  PlanChangeOutcome,
  StripePlanChange,
  StripeSubscriptionCancellation,
} from "../src/billing/store.js";
import { createStripeCheckoutGateway, BillingNotConfiguredError } from "../src/billing/stripe-gateway.js";
import {
  processStripeWebhook,
  type StripeWebhookStore,
} from "../src/billing/webhook.js";
import { runWithRequestContext, type RequestContext } from "../src/context.js";
import type { TenantContext } from "../src/db/tenant.js";
import type { Identity } from "../src/tenant.js";
import { createConfirmationService, UPGRADE_REQUEST_KEY } from "../src/confirmation.js";
import { registerGetMyPlan } from "../src/tools/get-my-plan.js";
import { widgetUri } from "../src/ui/widgets.js";
import { registerStartPlanCheckout } from "../src/tools/plan-checkout.js";
import type { UserState } from "../src/user-state/durable-object.js";
import { FakeDirectory } from "./fakes.js";

// Step 20, prompt 3 and the billing parts of prompt 5, without Neon or Stripe's network:
//   * plans are the three configured plans and prices are found by stable lookup keys;
//   * only an owner/admin can start a Checkout session, and the server records the
//     session against the signed-in company before handing the URL back;
//   * a webhook must carry a valid Stripe signature;
//   * the company comes from the stored Checkout record, never from metadata;
//   * the same event ID is processed once and an older event cannot undo a newer plan;
//   * a failure to record the session expires the Stripe session instead of leaving it
//     unlinked.
// The real SQL and row-level security are exercised in test/billing-store.test.ts against
// the app_connector role on the step-20 branch.

const WEBHOOK_SECRET = "whsec_test_billing_unit_secret_0123456789";

const ADMIN: Identity = {
  userId: "user_admin",
  orgId: "org_stockroom",
  role: "admin",
  tier: "shared",
};
const MEMBER: Identity = {
  userId: "user_member",
  orgId: "org_stockroom",
  role: "member",
  tier: "shared",
};
const OTHER_ADMIN: Identity = {
  userId: "user_other_admin",
  orgId: "org_other",
  role: "admin",
  tier: "shared",
};
const tenantCtx: TenantContext = {
  connectionString: "postgresql://unit-test/tenant",
  orgId: ADMIN.orgId,
};

type ToolResult = {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
  structuredContent?: Record<string, unknown>;
};

type ToolHandler = (input: { plan: PlanId }, ctx?: ServerContext) => Promise<ToolResult>;

// The write limiter counts calls in the caller's Durable Object. These tests are about the
// role check and Stripe/Neon wiring, so the limiter allows every call, as in the other
// handler tests.
const allowedUserState = {
  getByName: () => ({
    consumeWrite: async () => ({ allowed: true, remaining: 19 }),
  }),
} as unknown as DurableObjectNamespace<UserState>;

function capabilityContext(options: {
  elicitation?: unknown;
  requestState?: string;
  inputResponses?: Record<string, unknown>;
}): ServerContext {
  const capabilities = options.elicitation === undefined ? {} : { elicitation: options.elicitation };
  return {
    mcpReq: {
      envelope: { "io.modelcontextprotocol/clientCapabilities": capabilities },
      requestState: () => options.requestState,
      inputResponses: options.inputResponses,
    },
  } as unknown as ServerContext;
}

function captureTool(
  identity: Identity,
  options: Parameters<typeof registerStartPlanCheckout>[3],
  confirmation?: Parameters<typeof registerStartPlanCheckout>[5],
): { handler: ToolHandler; config: unknown } {
  let registered: ToolHandler | undefined;
  let config: unknown;
  const server = {
    registerTool(name: string, toolConfig: unknown, toolHandler: ToolHandler) {
      assert.equal(name, "start_plan_checkout");
      config = toolConfig;
      registered = toolHandler;
    },
  } as unknown as McpServer;
  registerStartPlanCheckout(server, identity, tenantCtx, options, undefined, confirmation);
  assert.ok(registered, "start_plan_checkout was not registered");
  const handler: ToolHandler = (input, ctx) => {
    const context: RequestContext = {
      identity,
      directory: new FakeDirectory(),
      requestId: "billing-test-request",
      auth: {} as RequestContext["auth"],
      settingsCache: undefined,
      userState: allowedUserState,
    };
    return runWithRequestContext(context, () => registered!(input, ctx));
  };
  return { handler, config };
}

function fakeGateway() {
  const created: CheckoutSessionRequest[] = [];
  const expired: string[] = [];
  const gateway: CheckoutGateway = {
    async createCheckoutSession(request) {
      created.push(request);
      return {
        sessionId: "cs_test_created_0001",
        url: "https://checkout.stripe.com/c/pay/cs_test_created_0001",
      };
    },
    async expireCheckoutSession(sessionId) {
      expired.push(sessionId);
    },
  };
  return { gateway, created, expired };
}

test("three plans are configured with stable, unique Stripe price lookup keys", () => {
  assert.deepEqual([...PLAN_IDS].sort(), ["growth", "scale", "starter"]);
  assert.equal(DEFAULT_PLAN_ID, "starter");
  const keys = PLAN_IDS.map((id) => PLANS[id].priceLookupKey);
  assert.equal(new Set(keys).size, keys.length, "each plan needs its own Stripe price lookup key");
  for (const id of PLAN_IDS) {
    const plan = planById(id);
    assert.equal(plan.id, id);
    assert.ok(plan.priceUsd > 0);
    assert.ok(plan.monthlyToolCalls > 0);
    assert.equal(planByLookupKey(plan.priceLookupKey)?.id, id);
    assert.equal(planByLookupKey("not-a-plan-key"), undefined);
  }
});

test("the Stripe gateway refuses a missing key or a live-mode key before any network call", () => {
  assert.throws(() => createStripeCheckoutGateway(undefined), BillingNotConfiguredError);
  assert.throws(() => createStripeCheckoutGateway("   "), BillingNotConfiguredError);
  assert.throws(() => createStripeCheckoutGateway("sk_live_not_allowed"), BillingNotConfiguredError);
  assert.throws(() => createStripeCheckoutGateway("pk_test_public_key"), BillingNotConfiguredError);
});

test("an admin starts a Checkout session and the server records it against the company", async () => {
  const { gateway, created } = fakeGateway();
  const recorded: CheckoutSessionRecord[] = [];
  const { handler, config } = captureTool(ADMIN, {
    baseUrl: "https://learn-mcp-step-20.example.workers.dev/",
    gateway: () => gateway,
    recordSession: async (ctx, record) => {
      assert.equal(ctx.orgId, ADMIN.orgId, "the record uses the verified company context");
      recorded.push(record);
    },
  });

  const result = await handler({ plan: "growth" });

  assert.equal(result.isError, undefined);
  assert.deepEqual(created, [
    {
      orgId: ADMIN.orgId,
      plan: PLANS.growth,
      successUrl:
        "https://learn-mcp-step-20.example.workers.dev/billing/success?session_id={CHECKOUT_SESSION_ID}",
      cancelUrl: "https://learn-mcp-step-20.example.workers.dev/billing/cancel",
    },
  ]);
  assert.deepEqual(recorded, [
    {
      sessionId: "cs_test_created_0001",
      orgId: ADMIN.orgId,
      planId: "growth",
      createdBy: ADMIN.userId,
    },
  ]);
  assert.deepEqual(result.structuredContent, {
    plan: "growth",
    plan_name: "Growth",
    price_usd: PLANS.growth.priceUsd,
    monthly_tool_calls: PLANS.growth.monthlyToolCalls,
    session_id: "cs_test_created_0001",
    checkout_url: "https://checkout.stripe.com/c/pay/cs_test_created_0001",
  });
  assert.match(result.content[0]!.text, /Stripe Checkout/);
  assert.match(result.content[0]!.text, /plan changes only after Stripe confirms payment/i);
  assert.doesNotMatch(result.content[0]!.text, /sk_test_|whsec_/);
  assert.deepEqual((config as { annotations?: Record<string, unknown> }).annotations, {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  });
});

test("get_my_plan is a read-only widget tool that never starts checkout", () => {
  let name: string | undefined;
  let config: {
    description?: string;
    annotations?: Record<string, unknown>;
    _meta?: { ui?: { resourceUri?: string } };
    outputSchema?: { safeParse(value: unknown): { success: boolean } };
  } | undefined;
  const server = {
    registerTool(toolName: string, toolConfig: typeof config) {
      name = toolName;
      config = toolConfig;
    },
  } as unknown as McpServer;

  registerGetMyPlan(server, tenantCtx, "https://learn-mcp-step-20.example.workers.dev/");

  assert.equal(name, "get_my_plan");
  assert.equal(config?.annotations?.readOnlyHint, true);
  assert.equal(config?._meta?.ui?.resourceUri, widgetUri("plan-card"));
  assert.match(config?.description ?? "", /does not spend a tool call/i);
  assert.match(config?.description ?? "", /does not .*start checkout|start checkout/i);
  assert.equal(
    config?.outputSchema?.safeParse({
      plan: "starter",
      plan_name: "Starter",
      price_usd: 29,
      monthly_tool_calls: 2000,
      plan_summary: "For small teams.",
      used: 10,
      remaining: 1990,
      percent_used: 0.5,
      period: "2026-12",
      resets_at: "2027-01-01T00:00:00.000Z",
      next_plan: {
        plan: "growth",
        plan_name: "Growth",
        price_usd: 99,
        monthly_tool_calls: 10000,
        upgrade_url: "https://learn-mcp-step-20.example.workers.dev/billing/upgrade?plan=growth",
      },
    }).success,
    true,
  );
});

test("a URL-capable client gets a URL-mode elicitation to Stripe, never a form", async () => {
  const { gateway, created } = fakeGateway();
  const recorded: CheckoutSessionRecord[] = [];
  const confirmation = createConfirmationService(
    "billing-ux-test-confirmation-secret-0123456789",
    ADMIN,
  );
  const { handler } = captureTool(
    ADMIN,
    {
      baseUrl: "https://learn-mcp-step-20.example.workers.dev/",
      gateway: () => gateway,
      recordSession: async (_ctx, record) => {
        recorded.push(record);
      },
    },
    confirmation,
  );

  const asked = (await handler(
    { plan: "growth" },
    capabilityContext({ elicitation: { url: {} } }),
  )) as unknown as {
    isError?: boolean;
    resultType?: string;
    structuredContent?: unknown;
    requestState?: string;
    inputRequests?: Record<string, { params?: { mode?: string; message?: string; url?: string } }>;
  };

  assert.equal(asked.isError, undefined);
  assert.equal(asked.resultType, "input_required");
  assert.equal(asked.structuredContent, undefined);
  assert.equal(asked.inputRequests?.[UPGRADE_REQUEST_KEY]?.params?.mode, "url");
  assert.equal(
    asked.inputRequests?.[UPGRADE_REQUEST_KEY]?.params?.url,
    "https://checkout.stripe.com/c/pay/cs_test_created_0001",
  );
  assert.match(asked.inputRequests?.[UPGRADE_REQUEST_KEY]?.params?.message ?? "", /Stripe Checkout/);
  assert.equal(created.length, 1);
  assert.equal(recorded.length, 1);

  // Retrying after the URL elicitation must not create a second Checkout session or change
  // the plan; only Stripe's verified webhook changes the plan.
  const state = asked.requestState as string;
  const retry = await handler(
    { plan: "growth" },
    capabilityContext({
      elicitation: { url: {} },
      requestState: state,
      inputResponses: { [UPGRADE_REQUEST_KEY]: { action: "accept" } },
    }),
  );
  assert.equal(retry.isError, undefined);
  assert.equal((retry.structuredContent as { status: string }).status, "awaiting_webhook");
  assert.match(retry.content[0]!.text, /plan changes only after Stripe confirms payment/i);
  assert.equal(created.length, 1, "a retry must not create a second Stripe Checkout session");
  assert.equal(recorded.length, 1);

  const changedPlan = await handler(
    { plan: "scale" },
    capabilityContext({ elicitation: { url: {} }, requestState: state }),
  );
  assert.equal(changedPlan.isError, true);
  assert.match(changedPlan.content[0]!.text, /not the ones|upgrade arguments/i);

  const tampered = state.slice(0, 20) + (state[20] === "A" ? "B" : "A") + state.slice(21);
  const forged = await handler(
    { plan: "growth" },
    capabilityContext({ elicitation: { url: {} }, requestState: tampered }),
  );
  assert.equal(forged.isError, true);
  assert.match(forged.content[0]!.text, /not one this server issued|invalid/i);

  const declined = await handler(
    { plan: "growth" },
    capabilityContext({
      elicitation: { url: {} },
      requestState: state,
      inputResponses: { [UPGRADE_REQUEST_KEY]: { action: "decline" } },
    }),
  );
  assert.equal(declined.isError, true);
  assert.match(declined.content[0]!.text, /not completed|no plan changed/i);
  assert.equal(created.length, 1);
});

test("a client without URL elicitation gets the plain Checkout link fallback", async () => {
  const confirmation = createConfirmationService(
    "billing-ux-test-confirmation-secret-0123456789",
    ADMIN,
  );

  for (const elicitation of [undefined, {}, { form: {} }]) {
    const { gateway, created } = fakeGateway();
    const { handler } = captureTool(
      ADMIN,
      {
        baseUrl: "https://learn-mcp-step-20.example.workers.dev",
        gateway: () => gateway,
        recordSession: async () => undefined,
      },
      confirmation,
    );
    const ctx = elicitation === undefined ? undefined : capabilityContext({ elicitation });
    const result = (await handler({ plan: "growth" }, ctx)) as unknown as {
      isError?: boolean;
      resultType?: string;
      inputRequests?: unknown;
      structuredContent?: { checkout_url?: string };
    };

    assert.equal(result.isError, undefined);
    assert.equal(result.resultType, undefined);
    assert.equal(result.inputRequests, undefined, "payment details must never be requested in a form");
    assert.equal(
      result.structuredContent?.checkout_url,
      "https://checkout.stripe.com/c/pay/cs_test_created_0001",
    );
    assert.equal(created.length, 1);
  }
});

test("a member who is not an owner or admin is refused before Stripe or the database", async () => {
  const { gateway, created, expired } = fakeGateway();
  const recorded: CheckoutSessionRecord[] = [];
  const { handler } = captureTool(MEMBER, {
    baseUrl: "https://learn-mcp-step-20.example.workers.dev",
    gateway: () => gateway,
    recordSession: async (_ctx, record) => {
      recorded.push(record);
    },
  });

  const result = await handler({ plan: "scale" });

  assert.equal(result.isError, true);
  assert.match(result.content[0]!.text, /403/i);
  assert.match(result.content[0]!.text, /owner or admin/i);
  assert.equal(created.length, 0, "a refused call must not create a Stripe Checkout session");
  assert.equal(recorded.length, 0, "a refused call must not write a checkout_sessions row");
  assert.equal(expired.length, 0);
});

test("the checkout core refuses a non-admin identity as a second guard", async () => {
  const { gateway } = fakeGateway();
  await assert.rejects(
    () =>
      startPlanCheckout({
        identity: MEMBER,
        planId: "growth",
        gateway,
        recordSession: async () => undefined,
        baseUrl: "https://example.test",
      }),
    CheckoutPermissionError,
  );
});

test("if the session cannot be recorded, the Stripe session is expired and nothing is returned", async () => {
  const { gateway, created, expired } = fakeGateway();
  const { handler } = captureTool(ADMIN, {
    baseUrl: "https://example.test",
    gateway: () => gateway,
    recordSession: async () => {
      throw Object.assign(new Error("relation checkout_sessions does not exist"), { code: "42P01" });
    },
  });

  const result = await handler({ plan: "starter" });

  assert.equal(result.isError, true);
  assert.match(result.content[0]!.text, /npm run migrate/);
  assert.match(result.content[0]!.text, /Nothing was charged/i);
  assert.equal(created.length, 1);
  assert.deepEqual(expired, ["cs_test_created_0001"]);
});

test("a missing Stripe key gives a clear recoverable error, not a secret leak", async () => {
  const { handler } = captureTool(ADMIN, {
    baseUrl: "https://example.test",
    gateway: () => createStripeCheckoutGateway(undefined),
    recordSession: async () => undefined,
  });

  const result = await handler({ plan: "growth" });
  assert.equal(result.isError, true);
  assert.match(result.content[0]!.text, /STRIPE_SECRET_KEY/);
  assert.match(result.content[0]!.text, /sk_test_/);
  assert.doesNotMatch(result.content[0]!.text, /whsec_/);
});

// ---------------------------------------------------------------------------------------
// Webhook signature, tenant lookup, dedupe and ordering
// ---------------------------------------------------------------------------------------

type StoredSession = { orgId: string; planId: PlanId; createdBy: string };

class MemoryWebhookStore implements StripeWebhookStore {
  readonly sessions = new Map<string, StoredSession>();
  readonly subscriptions = new Map<string, string>();
  readonly events = new Set<string>();
  readonly plans = new Map<string, { planId: PlanId; appliedCreated: number }>();
  readonly findCalls: string[] = [];
  readonly subscriptionFindCalls: string[] = [];
  readonly applyCalls: Array<{ orgId: string; change: StripePlanChange }> = [];
  readonly cancelCalls: Array<{ orgId: string; change: StripeSubscriptionCancellation }> = [];

  async findOrgForCheckoutSession(sessionId: string): Promise<string | null> {
    this.findCalls.push(sessionId);
    return this.sessions.get(sessionId)?.orgId ?? null;
  }

  async findOrgForSubscription(subscriptionId: string): Promise<string | null> {
    this.subscriptionFindCalls.push(subscriptionId);
    return this.subscriptions.get(subscriptionId) ?? null;
  }

  async applyCheckoutCompleted(orgId: string, change: StripePlanChange): Promise<PlanChangeOutcome> {
    this.applyCalls.push({ orgId, change });
    const session = this.sessions.get(change.checkoutSessionId);
    if (!session || session.orgId !== orgId) return { status: "unknown_session" };
    if (this.events.has(change.eventId)) return { status: "duplicate" };
    this.events.add(change.eventId);
    const current = this.plans.get(orgId);
    if (current && change.eventCreated < current.appliedCreated) return { status: "stale" };
    if (change.stripeSubscriptionId) {
      this.subscriptions.set(change.stripeSubscriptionId, orgId);
    }
    this.plans.set(orgId, { planId: session.planId, appliedCreated: change.eventCreated });
    return { status: "applied", planId: session.planId };
  }

  async applySubscriptionCancelled(
    orgId: string,
    change: StripeSubscriptionCancellation,
  ): Promise<PlanChangeOutcome> {
    this.cancelCalls.push({ orgId, change });
    if (this.subscriptions.get(change.stripeSubscriptionId) !== orgId) {
      return { status: "unknown_subscription" };
    }
    if (this.events.has(change.eventId)) return { status: "duplicate" };
    this.events.add(change.eventId);
    const current = this.plans.get(orgId);
    if (current && change.eventCreated < current.appliedCreated) return { status: "stale" };
    this.plans.set(orgId, { planId: "starter", appliedCreated: change.eventCreated });
    return { status: "applied", planId: "starter" };
  }
}

function subscriptionDeletedEvent(options: {
  eventId: string;
  subscriptionId: string;
  created: number;
  metadataOrg?: string;
}): { payload: string; signature: string } {
  const payload = JSON.stringify({
    id: options.eventId,
    object: "event",
    api_version: "2025-01-01",
    created: options.created,
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type: "customer.subscription.deleted",
    data: {
      object: {
        id: options.subscriptionId,
        object: "subscription",
        status: "canceled",
        customer: "cus_test_a",
        metadata: options.metadataOrg
          ? { org_id: options.metadataOrg, orgId: options.metadataOrg }
          : {},
      },
    },
  });
  const signature = Stripe.webhooks.generateTestHeaderString({
    payload,
    secret: WEBHOOK_SECRET,
  });
  return { payload, signature };
}

function checkoutEvent(options: {
  eventId: string;
  sessionId: string;
  created: number;
  metadataOrg?: string;
  clientReferenceId?: string;
}): { payload: string; signature: string } {
  const payload = JSON.stringify({
    id: options.eventId,
    object: "event",
    api_version: "2025-01-01",
    created: options.created,
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type: "checkout.session.completed",
    data: {
      object: {
        id: options.sessionId,
        object: "checkout.session",
        metadata: options.metadataOrg ? { org_id: options.metadataOrg, orgId: options.metadataOrg } : {},
        client_reference_id: options.clientReferenceId ?? null,
        customer: "cus_test_a",
        subscription: "sub_test_a",
      },
    },
  });
  const signature = Stripe.webhooks.generateTestHeaderString({
    payload,
    secret: WEBHOOK_SECRET,
  });
  return { payload, signature };
}

test("a missing, tampered or wrongly-signed webhook is refused before any lookup", async () => {
  const store = new MemoryWebhookStore();
  const { payload, signature } = checkoutEvent({
    eventId: "evt_test_missing",
    sessionId: "cs_test_known",
    created: 1_700_000_000,
  });

  const missing = await processStripeWebhook(payload, null, WEBHOOK_SECRET, store);
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, "invalid_signature");

  const tampered = await processStripeWebhook(`${payload} `, signature, WEBHOOK_SECRET, store);
  assert.equal(tampered.status, 400);

  const wrongSecret = await processStripeWebhook(
    payload,
    signature,
    "whsec_test_a_different_secret",
    store,
  );
  assert.equal(wrongSecret.status, 400);
  assert.equal(store.findCalls.length, 0, "an unverified event must not reach the database");
  assert.equal(store.applyCalls.length, 0);
});

test("the webhook takes the company from the stored session record, never from metadata", async () => {
  const store = new MemoryWebhookStore();
  store.sessions.set("cs_test_session_a", {
    orgId: OTHER_ADMIN.orgId,
    planId: "growth",
    createdBy: OTHER_ADMIN.userId,
  });
  // Metadata and client_reference_id name a different company; neither is used.
  const { payload, signature } = checkoutEvent({
    eventId: "evt_test_metadata_attack",
    sessionId: "cs_test_session_a",
    created: 1_700_000_000,
    metadataOrg: "org_victim",
    clientReferenceId: "org_victim",
  });

  const result = await processStripeWebhook(payload, signature, WEBHOOK_SECRET, store);

  assert.equal(result.status, 200);
  assert.equal(result.body.applied, true);
  assert.deepEqual(store.findCalls, ["cs_test_session_a"]);
  assert.equal(store.applyCalls.length, 1);
  assert.equal(store.applyCalls[0]!.orgId, OTHER_ADMIN.orgId);
  assert.equal(store.applyCalls[0]!.orgId === "org_victim", false);
  assert.equal(store.plans.get(OTHER_ADMIN.orgId)?.planId, "growth");
  assert.equal(store.plans.get("org_victim"), undefined, "the metadata company's plan must not change");
});

test("the same Stripe event delivered twice changes the plan once", async () => {
  const store = new MemoryWebhookStore();
  store.sessions.set("cs_test_duplicate", {
    orgId: ADMIN.orgId,
    planId: "growth",
    createdBy: ADMIN.userId,
  });
  const { payload, signature } = checkoutEvent({
    eventId: "evt_test_duplicate",
    sessionId: "cs_test_duplicate",
    created: 1_700_000_100,
  });

  const first = await processStripeWebhook(payload, signature, WEBHOOK_SECRET, store);
  const second = await processStripeWebhook(payload, signature, WEBHOOK_SECRET, store);

  assert.equal(first.body.applied, true);
  assert.equal(second.status, 200);
  assert.equal(second.body.duplicate, true);
  assert.equal(store.events.size, 1);
  assert.equal(store.plans.get(ADMIN.orgId)?.planId, "growth");
  assert.equal(store.plans.get(ADMIN.orgId)?.appliedCreated, 1_700_000_100);
});

test("an older event arriving after a newer one is ignored and cannot undo it", async () => {
  const store = new MemoryWebhookStore();
  store.sessions.set("cs_test_newer_growth", {
    orgId: ADMIN.orgId,
    planId: "growth",
    createdBy: ADMIN.userId,
  });
  store.sessions.set("cs_test_older_starter", {
    orgId: ADMIN.orgId,
    planId: "starter",
    createdBy: ADMIN.userId,
  });

  const newer = checkoutEvent({
    eventId: "evt_test_newer",
    sessionId: "cs_test_newer_growth",
    created: 1_700_000_200,
  });
  const older = checkoutEvent({
    eventId: "evt_test_older",
    sessionId: "cs_test_older_starter",
    created: 1_700_000_100,
  });

  const applied = await processStripeWebhook(newer.payload, newer.signature, WEBHOOK_SECRET, store);
  const late = await processStripeWebhook(older.payload, older.signature, WEBHOOK_SECRET, store);

  assert.equal(applied.body.applied, true);
  assert.equal(late.status, 200, "a stale event is acknowledged so Stripe stops retrying");
  assert.equal(late.body.stale, true);
  assert.equal(store.plans.get(ADMIN.orgId)?.planId, "growth");
  assert.equal(store.plans.get(ADMIN.orgId)?.appliedCreated, 1_700_000_200);
});

test("an unknown Checkout session or an unrelated event type changes nothing", async () => {
  const store = new MemoryWebhookStore();
  const unknown = checkoutEvent({
    eventId: "evt_test_unknown_session",
    sessionId: "cs_test_never_recorded",
    created: 1_700_000_300,
  });
  const unknownResult = await processStripeWebhook(
    unknown.payload,
    unknown.signature,
    WEBHOOK_SECRET,
    store,
  );
  assert.equal(unknownResult.status, 200);
  assert.equal(unknownResult.body.ignored, "unknown_session");
  assert.equal(store.applyCalls.length, 0);

  const unrelatedPayload = JSON.stringify({
    id: "evt_test_unrelated",
    object: "event",
    api_version: "2025-01-01",
    created: 1_700_000_301,
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type: "customer.created",
    data: { object: { id: "cus_test_unrelated", object: "customer" } },
  });
  const unrelatedSignature = Stripe.webhooks.generateTestHeaderString({
    payload: unrelatedPayload,
    secret: WEBHOOK_SECRET,
  });
  const unrelatedResult = await processStripeWebhook(
    unrelatedPayload,
    unrelatedSignature,
    WEBHOOK_SECRET,
    store,
  );
  assert.equal(unrelatedResult.status, 200);
  assert.equal(unrelatedResult.body.ignored, "unsupported_event");
  assert.equal(store.findCalls.length, 1, "only the checkout event did a lookup");
});

test("a subscription cancellation cancels the company stored for that subscription, never metadata", async () => {
  const store = new MemoryWebhookStore();
  store.subscriptions.set("sub_test_cancel", OTHER_ADMIN.orgId);
  store.plans.set(OTHER_ADMIN.orgId, { planId: "growth", appliedCreated: 1_700_000_000 });

  // Metadata names a different company; it must be ignored.
  const event = subscriptionDeletedEvent({
    eventId: "evt_test_cancel_metadata",
    subscriptionId: "sub_test_cancel",
    created: 1_700_000_500,
    metadataOrg: "org_victim",
  });
  const result = await processStripeWebhook(event.payload, event.signature, WEBHOOK_SECRET, store);

  assert.equal(result.status, 200);
  assert.equal(result.body.applied, true);
  assert.equal(result.body.plan, "starter");
  assert.equal(result.body.subscription, "cancelled");
  assert.deepEqual(store.subscriptionFindCalls, ["sub_test_cancel"]);
  assert.equal(store.cancelCalls.length, 1);
  assert.equal(store.cancelCalls[0]!.orgId, OTHER_ADMIN.orgId);
  assert.equal(store.plans.get(OTHER_ADMIN.orgId)?.planId, "starter");
  assert.equal(store.plans.get("org_victim"), undefined, "the metadata company must not change");
});

test("a cancellation delivered twice changes the plan once and an older one cannot undo a resubscribe", async () => {
  const store = new MemoryWebhookStore();
  store.subscriptions.set("sub_test_cancel", ADMIN.orgId);
  store.sessions.set("cs_test_resubscribe", {
    orgId: ADMIN.orgId,
    planId: "growth",
    createdBy: ADMIN.userId,
  });

  const cancelled = subscriptionDeletedEvent({
    eventId: "evt_test_cancel_duplicate",
    subscriptionId: "sub_test_cancel",
    created: 1_700_001_000,
  });
  const first = await processStripeWebhook(
    cancelled.payload,
    cancelled.signature,
    WEBHOOK_SECRET,
    store,
  );
  const second = await processStripeWebhook(
    cancelled.payload,
    cancelled.signature,
    WEBHOOK_SECRET,
    store,
  );
  assert.equal(first.body.applied, true);
  assert.equal(second.body.duplicate, true);
  assert.equal(store.events.size, 1);

  // A later Checkout (a resubscribe) moves the company back to Growth.
  const resubscribe = checkoutEvent({
    eventId: "evt_test_resubscribe",
    sessionId: "cs_test_resubscribe",
    created: 1_700_001_100,
  });
  const applied = await processStripeWebhook(
    resubscribe.payload,
    resubscribe.signature,
    WEBHOOK_SECRET,
    store,
  );
  assert.equal(applied.body.applied, true);
  assert.equal(store.plans.get(ADMIN.orgId)?.planId, "growth");

  // An older cancellation arriving late is acknowledged as stale and ignored.
  const older = subscriptionDeletedEvent({
    eventId: "evt_test_cancel_older",
    subscriptionId: "sub_test_cancel",
    created: 1_700_000_900,
  });
  const late = await processStripeWebhook(older.payload, older.signature, WEBHOOK_SECRET, store);
  assert.equal(late.status, 200);
  assert.equal(late.body.stale, true);
  assert.equal(store.plans.get(ADMIN.orgId)?.planId, "growth");
});

test("a cancellation for an unknown subscription is acknowledged and changes nothing", async () => {
  const store = new MemoryWebhookStore();
  const event = subscriptionDeletedEvent({
    eventId: "evt_test_unknown_subscription",
    subscriptionId: "sub_test_never_stored",
    created: 1_700_000_400,
  });
  const result = await processStripeWebhook(event.payload, event.signature, WEBHOOK_SECRET, store);
  assert.equal(result.status, 200);
  assert.equal(result.body.ignored, "unknown_subscription");
  assert.equal(store.cancelCalls.length, 0);
});
