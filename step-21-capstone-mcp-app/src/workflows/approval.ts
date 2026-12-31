// The role checks for the purchase-order approval Workflow.
//
// An approval event is only a request. The approve tool checks the caller's role from the
// company directory (D1), but roles can change between approval and the next Workflow step,
// so the Workflow re-checks right before marking the order sent and refuses if the approver
// or the person who submitted it has lost the right to act for the company.

import type { Directory } from "../tenant";

export type RightsDecision = { allowed: true } | { allowed: false; reason: string };

export interface ApprovalRightsInput {
  orgId: string;
  // The user who sent the approval event.
  approverId: string;
  // The user who submitted the purchase order, from the run's own envelope.
  starterId: string;
}

// Re-checks both people in the company directory at the moment of sending the order.
// A manager who was demoted to staff, removed, or a submitter who was removed, refuses the
// send with a reason that is safe to show and to log.
export async function checkApprovalRights(
  directory: Directory,
  input: ApprovalRightsInput,
): Promise<RightsDecision> {
  const approverRole = await directory.roleOf(input.orgId, input.approverId);
  if (approverRole === null) {
    return {
      allowed: false,
      reason:
        "The person who approved this purchase order is no longer a member of this " +
        "company, so it was not marked as sent.",
    };
  }
  if (approverRole !== "manager") {
    return {
      allowed: false,
      reason:
        "The person who approved this purchase order is no longer a company manager, so " +
        "it was not marked as sent. Ask a current manager to approve it.",
    };
  }

  const starterRole = await directory.roleOf(input.orgId, input.starterId);
  if (starterRole === null) {
    return {
      allowed: false,
      reason:
        "The person who submitted this purchase order is no longer a member of this " +
        "company, so it was not marked as sent.",
    };
  }

  return { allowed: true };
}

// Before each reminder cycle the run re-checks that the person who submitted the order is
// still a member. Reminders are written to the company timeline, so work done on behalf of a
// removed member must stop.
export async function checkStarterMembership(
  directory: Directory,
  input: { orgId: string; userId: string },
): Promise<RightsDecision> {
  const role = await directory.roleOf(input.orgId, input.userId);
  if (role === null) {
    return {
      allowed: false,
      reason:
        "The person who submitted this purchase order is no longer a member of this " +
        "company, so reminders were stopped.",
    };
  }
  return { allowed: true };
}
