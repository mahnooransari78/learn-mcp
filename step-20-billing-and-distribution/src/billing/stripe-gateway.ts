import Stripe from "stripe";
import type { CheckoutGateway, CheckoutSessionRequest, CreatedCheckoutSession } from "./checkout";

// The production Stripe gateway. It is created lazily inside the tool handler so a
// missing or wrongly-typed key affects only billing calls, never server startup or the
// other tools. The key must be a test-mode secret key: this bootcamp never accepts a live
// key, so a misconfigured deployment cannot charge real customers.

export class BillingNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BillingNotConfiguredError";
  }
}

export class PlanPriceMissingError extends Error {
  constructor(planName: string, lookupKey: string) {
    super(
      `The Stripe price for the ${planName} plan (lookup key ${lookupKey}) is missing. ` +
        "Run `npm run stripe:setup` to create the test-mode products and prices.",
    );
    this.name = "PlanPriceMissingError";
  }
}

export function createStripeCheckoutGateway(secretKey: string | undefined): CheckoutGateway {
  const key = secretKey?.trim();
  if (!key || !key.startsWith("sk_test_")) {
    throw new BillingNotConfiguredError(
      "Billing is not configured for Stripe test mode. Set STRIPE_SECRET_KEY to a test-mode " +
        "secret key (starts with sk_test_) with `cf workers secrets update STRIPE_SECRET_KEY` " +
        "or in .dev.vars locally.",
    );
  }
  const stripe = new Stripe(key);

  return {
    async createCheckoutSession(request: CheckoutSessionRequest): Promise<CreatedCheckoutSession> {
      const prices = await stripe.prices.list({
        lookup_keys: [request.plan.priceLookupKey],
        active: true,
        limit: 1,
      });
      const price = prices.data[0];
      if (!price) {
        throw new PlanPriceMissingError(request.plan.name, request.plan.priceLookupKey);
      }

      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [{ price: price.id, quantity: 1 }],
        success_url: request.successUrl,
        cancel_url: request.cancelUrl,
        // No company or plan in metadata: the stored checkout_sessions row is the only
        // mapping the webhook trusts.
      });
      if (!session.url) {
        throw new Error("Stripe did not return a Checkout URL.");
      }
      return { sessionId: session.id, url: session.url };
    },

    async expireCheckoutSession(sessionId: string): Promise<void> {
      await stripe.checkout.sessions.expire(sessionId);
    },
  };
}
