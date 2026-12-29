import { routeTenant } from "../db/router";
import { logDatabaseFailure, safeErrorDetails } from "../tools/errors";
import {
  applyStripePlanChange,
  applySubscriptionCancelled,
  findCompanyForCheckoutSession,
  findCompanyForSubscription,
  type PlanChangeOutcome,
  type StripePlanChange,
  type StripeSubscriptionCancellation,
} from "./store";
import { processStripeWebhook, STRIPE_SIGNATURE_HEADER, type StripeWebhookStore } from "./webhook";

// The Worker-side adapter for POST /stripe/webhook.
//
// Stripe has no signed-in user, so this route sits outside the OAuth guard. Trust comes
// from the signature check inside processStripeWebhook. After the narrow lookup returns
// an org_id, every billing row is read or written through forTenant, using the same
// tenant routing as signed-in requests.

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function billingConnectionStrings(env: Env): string[] {
  const shared = env.HYPERDRIVE?.connectionString ?? env.APP_DATABASE_URL;
  const enterprise = env.ENTERPRISE_APP_DATABASE_URL;
  const urls = [shared, enterprise].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
  // The step-20 development branch uses the same connection for both tiers; look it up
  // once instead of opening two identical connections.
  return [...new Set(urls)];
}

export function stripeWebhookStore(env: Env): StripeWebhookStore {
  const connectionStrings = billingConnectionStrings(env);
  return {
    async findOrgForCheckoutSession(sessionId) {
      for (const connectionString of connectionStrings) {
        const orgId = await findCompanyForCheckoutSession(connectionString, sessionId);
        if (orgId) return orgId;
      }
      return null;
    },
    async findOrgForSubscription(subscriptionId) {
      for (const connectionString of connectionStrings) {
        const orgId = await findCompanyForSubscription(connectionString, subscriptionId);
        if (orgId) return orgId;
      }
      return null;
    },
    async applyCheckoutCompleted(orgId, change: StripePlanChange): Promise<PlanChangeOutcome> {
      const route = await routeTenant(orgId, env);
      return applyStripePlanChange({ connectionString: route.connectionString, orgId }, change);
    },
    async applySubscriptionCancelled(
      orgId,
      change: StripeSubscriptionCancellation,
    ): Promise<PlanChangeOutcome> {
      const route = await routeTenant(orgId, env);
      return applySubscriptionCancelled({ connectionString: route.connectionString, orgId }, change);
    },
  };
}

export async function handleStripeWebhook(request: Request, env: Env): Promise<Response> {
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret || !webhookSecret.startsWith("whsec_")) {
    console.error("Stripe webhook is not configured", {
      operation: "stripe.webhook",
      reason: "missing_or_invalid_webhook_secret",
    });
    return jsonResponse(500, {
      error: "server_misconfigured",
      message: "The Stripe webhook signing secret is not configured.",
    });
  }

  // Read the raw body exactly as Stripe sent it: any parsing and re-serialising would
  // invalidate the HMAC signature.
  const rawBody = await request.text();
  const signature = request.headers.get(STRIPE_SIGNATURE_HEADER);

  try {
    const result = await processStripeWebhook(rawBody, signature, webhookSecret, stripeWebhookStore(env));
    return jsonResponse(result.status, result.body);
  } catch (error) {
    // Database or routing failures return 500 so Stripe retries; the relayed error stays
    // out of the response and the logs carry only its safe code.
    const details = safeErrorDetails(error);
    console.error("Stripe webhook processing failed", {
      operation: "stripe.webhook",
      code: details.code,
      name: details.name,
    });
    return jsonResponse(500, {
      error: "webhook_processing_failed",
      message: "The webhook could not be processed. Stripe will retry.",
    });
  }
}
