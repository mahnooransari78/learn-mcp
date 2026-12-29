import type { Identity } from "../tenant";
import { planById, type PlanDefinition, type PlanId } from "./plans";
import type { CheckoutSessionRecord } from "./store";

// Server-side Stripe Checkout session creation.
//
// The client never sees the Stripe secret key and never chooses a price ID: it names a
// plan, and the server resolves the Stripe Price by the plan's lookup key, creates a
// subscription Checkout session, and records the returned session ID against the
// signed-in company before returning the URL. The webhook later finds the company from
// that stored record, never from session metadata or anything the client sent.

export interface CheckoutSessionRequest {
  orgId: string;
  plan: PlanDefinition;
  successUrl: string;
  cancelUrl: string;
}

export interface CreatedCheckoutSession {
  sessionId: string;
  url: string;
}

export interface CheckoutGateway {
  createCheckoutSession(request: CheckoutSessionRequest): Promise<CreatedCheckoutSession>;
  expireCheckoutSession(sessionId: string): Promise<void>;
}

export class CheckoutPermissionError extends Error {
  constructor() {
    super("Only a company owner or admin can start a plan checkout.");
    this.name = "CheckoutPermissionError";
  }
}

export interface StartPlanCheckoutParams {
  identity: Identity;
  planId: PlanId;
  gateway: CheckoutGateway;
  recordSession: (record: CheckoutSessionRecord) => Promise<void>;
  baseUrl: string;
}

export interface StartedPlanCheckout {
  sessionId: string;
  checkoutUrl: string;
  plan: PlanDefinition;
}

export async function startPlanCheckout(
  params: StartPlanCheckoutParams,
): Promise<StartedPlanCheckout> {
  const { identity, planId, gateway, recordSession, baseUrl } = params;
  // The role comes from the company directory check on this request, never from the token
  // or from tool input. The tool handler refuses with a readable 403 first; this is the
  // second guard, so any future caller of this module gets the same rule.
  if (identity.role !== "admin") {
    throw new CheckoutPermissionError();
  }

  const plan = planById(planId);
  const origin = baseUrl.replace(/\/+$/, "");
  const created = await gateway.createCheckoutSession({
    orgId: identity.orgId,
    plan,
    // Stripe substitutes the real session ID for this literal placeholder.
    successUrl: `${origin}/billing/success?session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${origin}/billing/cancel`,
  });

  try {
    await recordSession({
      sessionId: created.sessionId,
      orgId: identity.orgId,
      planId: plan.id,
      createdBy: identity.userId,
    });
  } catch (error) {
    // Without the stored record the webhook could never find this company, so the
    // unusable Checkout session is expired and the error is reported to the caller.
    await gateway.expireCheckoutSession(created.sessionId).catch(() => undefined);
    throw error;
  }

  return { sessionId: created.sessionId, checkoutUrl: created.url, plan };
}
