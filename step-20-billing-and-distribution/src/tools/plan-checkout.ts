import type { McpServer, ScopeChallengeHandler, ServerContext } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { CheckoutPermissionError, startPlanCheckout, type CheckoutGateway } from "../billing/checkout";
import { PLAN_IDS, planById } from "../billing/plans";
import { UPGRADE_REQUEST_KEY, type ConfirmationService } from "../confirmation";
import { recordCheckoutSession, type CheckoutSessionRecord } from "../billing/store";
import { BillingNotConfiguredError, PlanPriceMissingError } from "../billing/stripe-gateway";
import type { TenantContext } from "../db/tenant";
import type { Identity } from "../tenant";
import { safeErrorDetails, toolError } from "./errors";
import { enforceWriteLimit } from "./write-limit";

const InputSchema = z.object({
  plan: z
    .enum(PLAN_IDS)
    .describe("The plan to buy: starter, growth or scale. Choose the one the user asked for."),
});

const CheckoutOutputSchema = z.object({
  plan: z.enum(PLAN_IDS),
  plan_name: z.string(),
  price_usd: z.number(),
  monthly_tool_calls: z.number().int(),
  session_id: z.string().describe("The server-created Stripe Checkout session ID."),
  checkout_url: z
    .string()
    .url()
    .describe("The Stripe Checkout page to open in the user's browser. Never ask for card details in chat."),
});

const AwaitingWebhookOutputSchema = z.object({
  plan: z.enum(PLAN_IDS),
  plan_name: z.string(),
  status: z.literal("awaiting_webhook"),
  message: z.string(),
});

const OutputSchema = z.union([CheckoutOutputSchema, AwaitingWebhookOutputSchema]);

export interface PlanCheckoutOptions {
  baseUrl: string;
  // Created lazily inside the handler so a missing key does not stop the server starting.
  gateway: () => CheckoutGateway;
  // Overridable for tests; production writes the row to Neon through forTenant.
  recordSession?: (ctx: TenantContext, record: CheckoutSessionRecord) => Promise<void>;
}

function isMissingSchema(error: unknown): boolean {
  const code = safeErrorDetails(error).code;
  return code === "42P01" || code === "42703" || code === "3F000";
}

export function registerStartPlanCheckout(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  options: PlanCheckoutOptions,
  scopeChallenge?: ScopeChallengeHandler,
  confirmation?: ConfirmationService,
): void {
  const recordSession = options.recordSession ?? recordCheckoutSession;

  server.registerTool(
    "start_plan_checkout",
    {
      title: "Start a plan checkout",
      description:
        "Company owners and admins only. To upgrade this company to a paid plan (starter, " +
        "growth or scale), start a Stripe Checkout session. For clients that support URL " +
        "elicitation, return input_required with a URL-mode elicitation that opens Stripe " +
        "Checkout; never ask for card details in chat and never use a form for payment " +
        "details. Clients without URL elicitation get the plain Checkout URL as a fallback. " +
        "The company's plan changes only after Stripe confirms payment and its signed webhook " +
        "updates the stored plan, never when this call returns. Members get a 403 error and " +
        "should ask an owner or admin.",
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        // Each call creates a new Checkout session, so it is not idempotent.
        idempotentHint: false,
        openWorldHint: true,
      },
      scopeChallenge,
    },
    async ({ plan }, ctx?: ServerContext) => {
      // Authority first: a member gets the 403 before any write limit, Stripe call or
      // database access.
      if (identity.role !== "admin") {
        return toolError(
          "403: only a company owner or admin can change the company's plan. " +
            "Ask an owner or admin of this company to start the upgrade.",
        );
      }

      // A retry after URL-mode elicitation carries sealed state already checked by the
      // server's verify hook. Never create a second Checkout session on a retry, and never
      // change the plan here: Stripe's signed webhook is the only path.
      const echoed = ctx?.mcpReq?.requestState?.<unknown>();
      if (echoed !== undefined) {
        if (!confirmation) {
          return toolError("This server cannot verify the upgrade request because confirmation is not configured, so nothing was changed.");
        }
        const verified = await confirmation.verifyRequest({ ctx, tool: "start_plan_checkout", args: { plan } });
        if (!verified.valid) return verified.result;
        const responses = ctx?.mcpReq?.inputResponses;
        const answer = responses && typeof responses === "object"
          ? (responses as unknown as Record<string, { action?: unknown } | undefined>)[UPGRADE_REQUEST_KEY]
          : undefined;
        if (answer && answer.action !== "accept") {
          return toolError("Stripe Checkout was not completed, so no plan changed. Ask to upgrade again whenever you are ready.");
        }
        const planDef = planById(plan);
        const message =
          "Stripe Checkout was opened for the " + planDef.name + " plan ($" + planDef.priceUsd +
          "/month, " + planDef.monthlyToolCalls.toLocaleString("en-US") + " tool calls per month). " +
          "The company's plan changes only after Stripe confirms payment by webhook. " +
          "Call get_my_plan to check the current plan and usage.";
        return {
          content: [{ type: "text" as const, text: message }],
          structuredContent: { plan: planDef.id, plan_name: planDef.name, status: "awaiting_webhook" as const, message },
        };
      }

      const limited = await enforceWriteLimit("start_plan_checkout");
      if (limited) return limited;

      try {
        const result = await startPlanCheckout({
          identity,
          planId: plan,
          gateway: options.gateway(),
          recordSession: (record) => recordSession(tenantCtx, record),
          baseUrl: options.baseUrl,
        });
        const text =
          `Started a Stripe Checkout session for the ${result.plan.name} plan ` +
          `($${result.plan.priceUsd}/month, ${result.plan.monthlyToolCalls.toLocaleString("en-US")} ` +
          `tool calls per month). Open this link in a browser to pay: ${result.checkoutUrl}. ` +
          "The plan changes only after Stripe confirms payment by webhook. Never ask for " +
          "card details in chat.";
        if (confirmation) {
          const prompted = await confirmation.promptUrl({
            ctx,
            tool: "start_plan_checkout",
            args: { plan },
            message:
              "Open Stripe Checkout to upgrade the company to the " + result.plan.name +
              " plan ($" + result.plan.priceUsd + "/month, " +
              result.plan.monthlyToolCalls.toLocaleString("en-US") + " tool calls per month). " +
              "Card details are entered only on Stripe's secure page, never in chat. The plan " +
              "changes only after Stripe confirms payment by webhook.",
            url: result.checkoutUrl,
          });
          if (prompted) return prompted;
        }
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: {
            plan: result.plan.id,
            plan_name: result.plan.name,
            price_usd: result.plan.priceUsd,
            monthly_tool_calls: result.plan.monthlyToolCalls,
            session_id: result.sessionId,
            checkout_url: result.checkoutUrl,
          },
        };
      } catch (error) {
        if (error instanceof CheckoutPermissionError) {
          return toolError("403: only a company owner or admin can change the company's plan.");
        }
        if (error instanceof BillingNotConfiguredError || error instanceof PlanPriceMissingError) {
          console.error("Plan checkout is not ready", {
            operation: "start_plan_checkout",
            ...safeErrorDetails(error),
          });
          return toolError(error.message);
        }
        if (isMissingSchema(error)) {
          console.error("Plan checkout failed: missing schema", {
            operation: "start_plan_checkout",
            ...safeErrorDetails(error),
          });
          return toolError(
            "The billing database is missing part of the step 20 schema. Nothing was charged " +
              "and no plan changed. Run `npm run migrate` and try again.",
          );
        }
        // Keep Stripe and Postgres messages out of the log line and the answer: they can
        // quote request URLs or SQL. Only the safe error details are logged.
        console.error("Plan checkout failed", {
          operation: "start_plan_checkout",
          ...safeErrorDetails(error),
        });
        return toolError(
          "Could not start Stripe Checkout. Nothing was charged and no plan changed. " +
            "Try again in a moment.",
        );
      }
    },
  );
}
