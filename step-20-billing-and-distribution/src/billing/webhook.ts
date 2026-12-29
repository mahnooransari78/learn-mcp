import Stripe from "stripe";
import type { PlanChangeOutcome, StripePlanChange } from "./store";

// The Stripe webhook logic, apart from the Worker's database and request wiring so the
// signature check, dedupe and ordering decisions can be tested in Node without Neon.
//
// Trust boundary:
//   1. The raw request body and the Stripe-Signature header are verified with Stripe's
//      signing secret before any field is read. A tampered body or wrong secret is a 400.
//   2. The company comes ONLY from the checkout_sessions record the server wrote when it
//      created the session. Stripe event metadata, client_reference_id and anything else
//      in the event are ignored, so a metadata value naming another company cannot move
//      that company's plan.
//   3. The event is stored by ID and applied only if it is not older than the plan change
//      already applied, all through the injected store in the company's tenant context.
export const STRIPE_SIGNATURE_HEADER = "stripe-signature";
export const WEBHOOK_TOLERANCE_SECONDS = 300;

const CHECKOUT_COMPLETED_EVENTS = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
]);

export interface StripeWebhookStore {
  // The narrow lookup: returns only the company ID for the session, or null.
  findOrgForCheckoutSession(sessionId: string): Promise<string | null>;
  // Read the stored Checkout record inside the company's tenant transaction, record the
  // event ID once, check ordering and update the plan. `orgId` is the one the narrow
  // lookup returned.
  applyCheckoutCompleted(orgId: string, change: StripePlanChange): Promise<PlanChangeOutcome>;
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
  }
}
