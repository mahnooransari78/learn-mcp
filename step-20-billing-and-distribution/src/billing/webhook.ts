import Stripe from "stripe";
import type {
  PlanChangeOutcome,
  StripePlanChange,
  StripeSubscriptionCancellation,
} from "./store";

// The Stripe webhook logic, apart from the Worker's database and request wiring so the
// signature check, dedupe and ordering decisions can be tested in Node without Neon.
//
// Trust boundary:
//   1. The raw request body and the Stripe-Signature header are verified with Stripe's
//      signing secret before any field is read. A tampered body or wrong secret is a 400.
//   2. The company comes ONLY from a stored record the server wrote: the checkout_sessions
//      row for a session ID, or the company_plans.stripe_subscription_id stored after a
//      completed Checkout for a subscription ID. Stripe event metadata, client_reference_id
//      and anything else in the event are ignored, so a metadata value naming another
//      company cannot move that company's plan.
//   3. The event is stored by ID and applied only if it is not older than the plan change
//      already applied, all through the injected store in the company's tenant context.
export const STRIPE_SIGNATURE_HEADER = "stripe-signature";
export const WEBHOOK_TOLERANCE_SECONDS = 300;

const CHECKOUT_COMPLETED_EVENTS = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
]);
const SUBSCRIPTION_DELETED_EVENT = "customer.subscription.deleted";

export interface StripeWebhookStore {
  // The narrow lookups: return only the company ID for the exact session/subscription, or null.
  findOrgForCheckoutSession(sessionId: string): Promise<string | null>;
  findOrgForSubscription(subscriptionId: string): Promise<string | null>;
  // Read the stored Checkout record inside the company's tenant transaction, record the
  // event ID once, check ordering and update the plan. `orgId` is the one the narrow
  // lookup returned.
  applyCheckoutCompleted(orgId: string, change: StripePlanChange): Promise<PlanChangeOutcome>;
  // Record a verified subscription cancellation for the company that owns the stored
  // subscription ID: dedupe, ordering, return to Starter and mark it cancelled.
  applySubscriptionCancelled(
    orgId: string,
    change: StripeSubscriptionCancellation,
  ): Promise<PlanChangeOutcome>;
}

export interface StripeWebhookResult {
  status: 200 | 400;
  body: Record<string, unknown>;
}

function invalidSignature(message: string): StripeWebhookResult {
  return { status: 400, body: { error: "invalid_signature", message } };
}

export async function processStripeWebhook(
  rawBody: string,
  signature: string | null,
  webhookSecret: string,
  store: StripeWebhookStore,
): Promise<StripeWebhookResult> {
  if (!signature) {
    return invalidSignature("The Stripe-Signature header is missing.");
  }

  let event: Stripe.Event;
  try {
    event = await Stripe.webhooks.constructEventAsync(
      rawBody,
      signature,
      webhookSecret,
      WEBHOOK_TOLERANCE_SECONDS,
    );
  } catch {
    return invalidSignature("The webhook signature could not be verified.");
  }

  if (event.type === SUBSCRIPTION_DELETED_EVENT) {
    const subscription = event.data.object as Stripe.Subscription;
    const subscriptionId = typeof subscription.id === "string" ? subscription.id : "";
    if (!subscriptionId) {
      return { status: 200, body: { received: true, ignored: "missing_subscription" } };
    }

    // Never read metadata here either. The stored subscription ID is the only link
    // between this Stripe subscription and a company.
    const orgId = await store.findOrgForSubscription(subscriptionId);
    if (!orgId) {
      return { status: 200, body: { received: true, ignored: "unknown_subscription" } };
    }

    const outcome = await store.applySubscriptionCancelled(orgId, {
      eventId: event.id,
      eventType: event.type,
      eventCreated: event.created,
      stripeSubscriptionId: subscriptionId,
    });

    switch (outcome.status) {
      case "applied":
        return {
          status: 200,
          body: { received: true, applied: true, plan: outcome.planId, subscription: "cancelled" },
        };
      case "duplicate":
        return { status: 200, body: { received: true, duplicate: true } };
      case "stale":
        return { status: 200, body: { received: true, stale: true } };
      case "unknown_subscription":
      case "unknown_session":
        return { status: 200, body: { received: true, ignored: "unknown_subscription" } };
    }
  }

  if (!CHECKOUT_COMPLETED_EVENTS.has(event.type)) {
    return { status: 200, body: { received: true, ignored: "unsupported_event" } };
  }

  const session = event.data.object as Stripe.Checkout.Session;
  const sessionId = typeof session.id === "string" ? session.id : "";
  if (!sessionId) {
    return { status: 200, body: { received: true, ignored: "missing_session" } };
  }

  // Never read session.metadata or client_reference_id here. The stored record is the
  // only link between this Stripe session and a company.
  const orgId = await store.findOrgForCheckoutSession(sessionId);
  if (!orgId) {
    return { status: 200, body: { received: true, ignored: "unknown_session" } };
  }

  const outcome = await store.applyCheckoutCompleted(orgId, {
    eventId: event.id,
    eventType: event.type,
    eventCreated: event.created,
    checkoutSessionId: sessionId,
    stripeCustomerId: typeof session.customer === "string" ? session.customer : null,
    stripeSubscriptionId: typeof session.subscription === "string" ? session.subscription : null,
  });

  switch (outcome.status) {
    case "applied":
      return { status: 200, body: { received: true, applied: true, plan: outcome.planId } };
    case "duplicate":
      return { status: 200, body: { received: true, duplicate: true } };
    case "stale":
      return { status: 200, body: { received: true, stale: true } };
    case "unknown_session":
      return { status: 200, body: { received: true, ignored: "unknown_session" } };
    case "unknown_subscription":
      return { status: 200, body: { received: true, ignored: "unknown_subscription" } };
  }
}
