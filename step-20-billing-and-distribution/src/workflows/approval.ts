// The approval gate between building a report and publishing it.
//
// The report is finished work, but it is not published until a company admin approves it.
// That can take minutes or days, so the run does not sit in memory: it calls
// step.waitForEvent and goes to sleep. While it waits the instance is in the `waiting`
// state, the platform keeps its saved steps, and it uses no CPU and no concurrency slot.
// An approval sent before the run reaches the wait is buffered and delivered when it does.
//
// An event is only a request. The tool that sends it checks the caller's role from the
// step 4 directory, but the role can change between approval and publish, so the Workflow
// re-checks right before publishing and refuses if either person has lost the right.

import * as z from "zod/v4";
import { readCompanyPlan } from "../billing/store";
import { isSubscriptionCancelled, SUBSCRIPTION_CANCELLED_REASON } from "../billing/subscription";
import type { TenantContext } from "../db/tenant";
import type { Directory } from "../tenant";
import { SAFE_ID } from "./params";

// Letters, digits, "-" and "_" only (the Workflows event type pattern). The same string is
// used by step.waitForEvent and by the approve_report tool's sendEvent.
export const REPORT_APPROVAL_EVENT = "report_approval";

// A week is long enough for a manager who is away to approve, and short enough that a
// forgotten report does not stay pending forever. Workflows allows 1 second to 365 days.
export const APPROVAL_WINDOW = "7 days";

// The confirmation gate for very large reports. When a year has more orders than
// MAX_ORDERS, the Workflow pauses and asks the person who started the report to confirm
// they still want it. This can take minutes or days, so the run sleeps while it waits.
export const REPORT_CONFIRM_EVENT = "report_confirm";

// A day is long enough to confirm a large report, and short enough that a forgotten
// confirmation does not hold state forever.
export const CONFIRM_WINDOW = "1 day";

// The one sentence used whenever a run stops because the person who started it is no
// longer in the company. It is shared on purpose: the report row is the only durable
// record of WHY a run stopped, so src/tasks/store.ts reads this exact sentence back to
// tell a cancellation apart from a failure. Two different wordings would mean the task
// store could not recognise the case, so every gate writes this one.
export const STARTER_REMOVED_REASON =
  "The person who started this report is no longer a member of this company, so the run was stopped.";

// Run-time subscription gate. A Stripe customer.subscription.deleted webhook can land while
// a report is queued, reading pages or waiting for approval; the stored plan row is then
// marked cancelled. The Workflow re-reads it inside the same step as each consequential
// action so the report cannot finish on a plan the company no longer has. Like the removed
// starter, this is a refusal (status 'refused') with one exact shared reason, mapped to a
// cancelled task by src/tasks/store.ts.
export async function checkActiveSubscription(ctx: TenantContext): Promise<RightsDecision> {
  const plan = await readCompanyPlan(ctx);
  if (isSubscriptionCancelled(plan)) {
    return { allowed: false, reason: SUBSCRIPTION_CANCELLED_REASON };
  }
  return { allowed: true };
}

// The tool builds this payload from the verified token, never from tool input. The Workflow
// validates it again because events can also be sent through the Wrangler CLI, and only a
// person who is a current admin at publish time may release a report.
export const approvalEventSchema = z.object({
  approverId: z.string().regex(SAFE_ID),
});

export type ApprovalEvent = z.infer<typeof approvalEventSchema>;

// The client's confirmation response for a large report, delivered via tasks/update. The
// confirmerId comes from the verified token (server-side), never from client input. The
// Workflow validates that the confirmer is the person who started the report and is still
// a member of the company.
export const confirmationEventSchema = z.object({
  confirmerId: z.string().regex(SAFE_ID),
  confirmed: z.boolean(),
});

export type ConfirmationEvent = z.infer<typeof confirmationEventSchema>;

export type RightsDecision =
  | { allowed: true }
  | { allowed: false; reason: string };

export interface StarterMembershipInput {
  orgId: string;
  // The user who started the run, from the run's own envelope.
  starterId: string;
}

// The mid-run gate. A Workflow re-checks this inside each step that reads company data or
// records progress, because the run can sleep for a day before it starts and take minutes
// per page: the role captured when the tool answered is not authority.
//
// Only membership is required. A person demoted from admin to member can still have the
// report they asked for built; what they lose is the ability to approve it, which the
// publish gate below checks separately. Removal is different: the report is company data
// they may no longer see, so the run stops with STARTER_REMOVED_REASON.
export async function checkStarterMembership(
  directory: Directory,
  input: StarterMembershipInput,
): Promise<RightsDecision> {
  const role = await directory.roleOf(input.orgId, input.starterId);
  if (role === null) {
    return { allowed: false, reason: STARTER_REMOVED_REASON };
  }
  return { allowed: true };
}

export interface ApprovalRightsInput {
  orgId: string;
  // The user who sent the approval event.
  approverId: string;
  // The user who started the report, from the run's own envelope.
  starterId: string;
}

// Re-checks both people in the company directory (D1) at publish time.
//
// Three failures are refused, with different reasons so the audit trail is useful:
//   * the approver is no longer an admin (removed, or demoted to member);
//   * the starter is no longer a member, so the report they asked for must not be shared.
//     That one uses STARTER_REMOVED_REASON, which the Tasks extension reports as a
//     cancelled task rather than a failed one.
export async function checkApprovalRights(
  directory: Directory,
  input: ApprovalRightsInput,
): Promise<RightsDecision> {
  const approverRole = await directory.roleOf(input.orgId, input.approverId);
  if (approverRole === null) {
    return {
      allowed: false,
      reason:
        "The person who approved this report is no longer a member of this company, so it " +
        "was not published.",
    };
  }
  if (approverRole !== "admin") {
    return {
      allowed: false,
      reason:
        "The person who approved this report is no longer a company admin, so it was not " +
        "published. Ask a current admin to approve it.",
    };
  }

  const starterRole = await directory.roleOf(input.orgId, input.starterId);
  if (starterRole === null) {
    return {
      allowed: false,
      reason: STARTER_REMOVED_REASON,
    };
  }

  return { allowed: true };
}

export interface ConfirmationRightsInput {
  orgId: string;
  // The user who started the report, from the run's own envelope.
  starterId: string;
  // The user who answered the confirmation, taken from the verified token in tasks/update.
  confirmerId: string;
}

// Re-checks the confirmation gate when an answer arrives, for the same reason the publish
// gate does: an event is only a request, and the run may have been waiting for days.
//
//   * only the person who started the report may confirm it (the confirmerId cannot be
//     forged, but a colleague can still answer the wrong task);
//   * and only while they are still in the company — a starter removed while the run slept
//     can never legitimately confirm, so the run is refused with STARTER_REMOVED_REASON.
//
// The refusal reason is the task store's signal: it maps that sentence to a `cancelled`
// task, because nothing failed, the answer simply can never come.
export async function checkConfirmationRights(
  directory: Directory,
  input: ConfirmationRightsInput,
): Promise<RightsDecision> {
  if (input.confirmerId !== input.starterId) {
    return {
      allowed: false,
      reason: "Only the person who started the report can confirm it.",
    };
  }

  const role = await directory.roleOf(input.orgId, input.confirmerId);
  if (role === null) {
    return { allowed: false, reason: STARTER_REMOVED_REASON };
  }

  return { allowed: true };
}
