import assert from "node:assert/strict";
import { test } from "node:test";
import { getPurchaseOrder, submitPurchaseOrder } from "../src/inventory/purchase-orders.js";
import { checkApprovalRights, checkStarterMembership } from "../src/workflows/approval.js";
import { FakeDirectory } from "./fakes.js";
import { freshOrg, seedDraftPurchaseOrder } from "./po-workflow-fixture.js";

// The two authority checks the purchase-order approval Workflow performs at run time.
//
// An approval event is only a request. The approve tool checked the caller's role when it
// sent the event, but roles can change while a Workflow run is waiting, so the Workflow
// checks again right before marking the order sent and before every reminder cycle.

const APPROVER_ID = "user_wf_manager";
const STARTER_ID = "user_wf_starter";

function directoryWith(approverRole: string | null, starterRole: string | null): FakeDirectory {
  const directory = new FakeDirectory();
  if (approverRole !== null) directory.add("org_any", APPROVER_ID, approverRole);
  if (starterRole !== null) directory.add("org_any", STARTER_ID, starterRole);
  return directory;
}

test("a current manager and a current member may send the order", async () => {
  // Role strings in Better Auth can be its own names (owner/admin/member) or the app's names.
  for (const approverRole of ["manager", "admin", "owner"]) {
    for (const starterRole of ["staff", "member"]) {
      const decision = await checkApprovalRights(directoryWith(approverRole, starterRole), {
        orgId: "org_any",
        approverId: APPROVER_ID,
        starterId: STARTER_ID,
      });
      assert.deepEqual(decision, { allowed: true }, `${approverRole}/${starterRole}`);
    }
  }
});

test("a demoted approver is refused with a clear reason", async () => {
  const decision = await checkApprovalRights(directoryWith("staff", "staff"), {
    orgId: "org_any",
    approverId: APPROVER_ID,
    starterId: STARTER_ID,
  });
  assert.equal(decision.allowed, false);
  assert.match(decision.allowed === false ? decision.reason : "", /no longer a company manager/i);
});

test("an approver who was removed is refused, and a manager of another company does not count", async () => {
  const removed = await checkApprovalRights(directoryWith(null, "staff"), {
    orgId: "org_any",
    approverId: APPROVER_ID,
    starterId: STARTER_ID,
  });
  assert.equal(removed.allowed, false);
  assert.match(removed.allowed === false ? removed.reason : "", /no longer a member/i);

  const directory = new FakeDirectory();
  directory.add("org_other", APPROVER_ID, "manager");
  directory.add("org_any", STARTER_ID, "staff");
  const otherCompany = await checkApprovalRights(directory, {
    orgId: "org_any",
    approverId: APPROVER_ID,
    starterId: STARTER_ID,
  });
  assert.equal(otherCompany.allowed, false);
});

test("a removed submitter blocks sending even when the approver is still a manager", async () => {
  const decision = await checkApprovalRights(directoryWith("manager", null), {
    orgId: "org_any",
    approverId: APPROVER_ID,
    starterId: STARTER_ID,
  });
  assert.equal(decision.allowed, false);
  assert.match(
    decision.allowed === false ? decision.reason : "",
    /who submitted this purchase order is no longer a member/i,
  );
});

test("reminders require the submitter to still be a member", async () => {
  assert.deepEqual(
    await checkStarterMembership(directoryWith(null, "staff"), {
      orgId: "org_any",
      userId: STARTER_ID,
    }),
    { allowed: true },
  );
  assert.deepEqual(
    await checkStarterMembership(directoryWith(null, "manager"), {
      orgId: "org_any",
      userId: STARTER_ID,
    }),
    { allowed: true },
  );
  const removed = await checkStarterMembership(directoryWith(null, null), {
    orgId: "org_any",
    userId: STARTER_ID,
  });
  assert.equal(removed.allowed, false);
  assert.match(removed.allowed === false ? removed.reason : "", /reminders were stopped/i);
});

test("a demotion between approval and sending leaves the purchase order pending", async () => {
  const fixture = await seedDraftPurchaseOrder("demote", { starterId: STARTER_ID });
  await submitPurchaseOrder(fixture.ctx, fixture.po.id, { workflowInstanceId: "po-approval-test" });

  // The manager approved while they were a manager (the approve tool would have sent the
  // event); before the Workflow's next step they were demoted to staff.
  const directory = new FakeDirectory();
  directory.add(fixture.orgId, APPROVER_ID, "staff");
  directory.add(fixture.orgId, STARTER_ID, "staff");
  const decision = await checkApprovalRights(directory, {
    orgId: fixture.orgId,
    approverId: APPROVER_ID,
    starterId: STARTER_ID,
  });
  assert.equal(decision.allowed, false);

  // The Workflow returns a refusal before calling the store's mark-as-sent step, so the
  // order is still waiting: a current manager can approve it instead.
  const unchanged = await getPurchaseOrder(fixture.ctx, fixture.po.id);
  assert.equal(unchanged?.status, "pending_approval");
  assert.equal(unchanged?.approved_at, null);
  assert.equal(unchanged?.sent_at, null);
});

test("a refusal in one company does not affect another company's pending order", async () => {
  const fixture = await seedDraftPurchaseOrder("scope", { starterId: STARTER_ID });
  await submitPurchaseOrder(fixture.ctx, fixture.po.id, { workflowInstanceId: "po-approval-test" });

  const otherOrg = freshOrg("scope_other");
  const directory = new FakeDirectory();
  // The approver is a manager in a different company.
  directory.add(otherOrg, APPROVER_ID, "manager");
  directory.add(fixture.orgId, STARTER_ID, "staff");
  const decision = await checkApprovalRights(directory, {
    orgId: fixture.orgId,
    approverId: APPROVER_ID,
    starterId: STARTER_ID,
  });
  assert.equal(decision.allowed, false);

  const stillPending = await getPurchaseOrder(fixture.ctx, fixture.po.id);
  assert.equal(stillPending?.status, "pending_approval");
});
