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
import type { Directory } from "../tenant";
import { SAFE_ID } from "./params";

// Letters, digits, "-" and "_" only (the Workflows event type pattern). The same string is
// used by step.waitForEvent and by the approve_report tool's sendEvent.
export const REPORT_APPROVAL_EVENT = "report_approval";

// A week is long enough for a manager who is away to approve, and short enough that a
// forgotten report does not stay pending forever. Workflows allows 1 second to 365 days.
export const APPROVAL_WINDOW = "7 days";

// The tool builds this payload from the verified token, never from tool input. The Workflow
// validates it again because events can also be sent through the Wrangler CLI, and only a
// person who is a current admin at publish time may release a report.
export const approvalEventSchema = z.object({
  approverId: z.string().regex(SAFE_ID),
});

export type ApprovalEvent = z.infer<typeof approvalEventSchema>;

export type RightsDecision =
  | { allowed: true }
  | { allowed: false; reason: string };

export interface ApprovalRightsInput {
  orgId: string;
  // The user who sent the approval event.
  approverId: string;
  // The user who started the report, from the run's own envelope.
  starterId: string;
}

// Re-checks both people in the company directory (D1) at publish time.
//
// Two failures are refused, with different reasons so the audit trail is useful:
//   * the approver is no longer an admin (removed, or demoted to member);
//   * the starter is no longer a member, so the report they asked for must not be shared.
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
      reason:
        "The person who started this report is no longer a member of this company, so it " +
        "was not published.",
    };
  }

  return { allowed: true };
}
