// Shared wording and check for a cancelled subscription.
//
// A signed Stripe customer.subscription.deleted webhook sets subscription_status to
// 'cancelled' on the company's plan row and returns it to Starter. Queued report steps and
// import batches re-check this at run time and stop with this exact reason, which the task
// store maps to a cancelled task rather than a failed one.
import type { CompanyPlan } from "./store";

export const SUBSCRIPTION_CANCELLED_REASON =
  "The company's subscription was cancelled, so the run was stopped.";

export function isSubscriptionCancelled(
  plan: Pick<CompanyPlan, "subscriptionStatus">,
): boolean {
  return plan.subscriptionStatus === "cancelled";
}
