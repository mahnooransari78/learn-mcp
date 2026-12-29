import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Client } from "pg";
import Stripe from "stripe";
import {
  applyStripePlanChange,
  applySubscriptionCancelled,
  findCompanyForCheckoutSession,
  findCompanyForSubscription,
  readCompanyPlan,
  recordCheckoutSession,
} from "../src/billing/store.js";
import { processStripeWebhook, type StripeWebhookStore } from "../src/billing/webhook.js";

// Step 20, prompt 3 and the billing attack tests, run against the step-20 Neon branch
// through the app_connector role (never the owner: the owner has BYPASSRLS and would stop
// proving the tenant policy).
//
// Proves the real SQL and row-level security behind the webhook:
//   * the narrow SECURITY DEFINER lookup returns only org_id for an exact session ID and
//     works with no tenant set, while the checkout_sessions table itself stays hidden;
//   * a Checkout session recorded for company A cannot change company B's plan, even when
//     the signed Stripe event's metadata names B;
//   * the same event ID delivered twice changes the plan once;
//   * an older event arriving after a newer one does not undo it.
//
// Each test uses fresh company IDs, so the rows one test writes can never affect another.

const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('APP_DATABASE_URL must point at the app_connector role on the step-20 branch.');
}

const WEBHOOK_SECRET = "whsec_test_billing_store_secret_0123456789";

function newOrg(prefix: string): string {
  return `test_billing_${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

function tenantCtx(orgId: string) {
  return { connectionString: databaseUrl, orgId };
}

function newSessionId(): string {
  return `cs_test_${randomUUID().replace(/-/g, "")}`;
}

function newEventId(): string {
  return `evt_test_${randomUUID().replace(/-/g, "")}`;
}

async function withTenant<T>(
  client: Client,
  orgId: string,
  fn: () => Promise<T>,
): Promise<T> {
  await client.query("BEGIN");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  try {
    const result = await fn();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

function signedCheckoutEvent(options: {
  eventId: string;
  sessionId: string;
  created: number;
  metadataOrg?: string;
}): { payload: string; signature: string } {
  const payload = JSON.stringify({
    id: options.eventId,
    object: "event",
    api_version: "2025-01-01",
    created: options.created,
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type: "checkout.session.completed",
    data: {
      object: {
        id: options.sessionId,
        object: "checkout.session",
        metadata: options.metadataOrg
          ? { org_id: options.metadataOrg, orgId: options.metadataOrg }
          : {},
        client_reference_id: options.metadataOrg ?? null,
        customer: "cus_test_billing",
        subscription: "sub_test_billing",
      },
    },
  });
  return {
    payload,
    signature: Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: WEBHOOK_SECRET,
    }),
  };
}

function webhookStore(): StripeWebhookStore {
  return {
    findOrgForCheckoutSession: (id) => findCompanyForCheckoutSession(databaseUrl, id),
    findOrgForSubscription: (id) => findCompanyForSubscription(databaseUrl, id),
    applyCheckoutCompleted: (orgId, change) =>
      applyStripePlanChange({ connectionString: databaseUrl, orgId }, change),
    applySubscriptionCancelled: (orgId, change) =>
      applySubscriptionCancelled({ connectionString: databaseUrl, orgId }, change),
  };
}

function signedSubscriptionDeletedEvent(options: {
  eventId: string;
  subscriptionId: string;
  created: number;
  metadataOrg?: string;
}): { payload: string; signature: string } {
  const payload = JSON.stringify({
    id: options.eventId,
    object: "event",
    api_version: "2025-01-01",
    created: options.created,
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type: "customer.subscription.deleted",
    data: {
      object: {
        id: options.subscriptionId,
        object: "subscription",
        status: "canceled",
        customer: "cus_test_billing",
        metadata: options.metadataOrg
          ? { org_id: options.metadataOrg, orgId: options.metadataOrg }
          : {},
      },
    },
  });
  return {
    payload,
    signature: Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: WEBHOOK_SECRET,
    }),
  };
}

test("the narrow lookup returns only the company for its exact Checkout session ID", async () => {
  const orgA = newOrg("a");
  const orgB = newOrg("b");
  const ctxA = tenantCtx(orgA);
  const ctxB = tenantCtx(orgB);
  const sessionId = newSessionId();
  await recordCheckoutSession(ctxA, {
    sessionId,
    planId: "growth",
    createdBy: "user_billing_a",
  });
  // A company with no billing row yet is on the default plan.
  assert.equal((await readCompanyPlan(ctxA)).planId, "starter");

  assert.equal(
    await findCompanyForCheckoutSession(databaseUrl, sessionId),
    orgA,
    "the narrow lookup must find the stored company with no tenant set",
  );
  assert.equal(
    await findCompanyForCheckoutSession(databaseUrl, newSessionId()),
    null,
    "an unknown session must return nothing",
  );

  // The table itself is still protected by forced RLS: the connector sees no row without
  // the company set, and company B cannot see company A's session.
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const withoutTenant = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM public.checkout_sessions WHERE session_id = $1",
      [sessionId],
    );
    assert.equal(withoutTenant.rows[0]?.n, 0, "checkout_sessions must be hidden with no tenant");

    const asB = await withTenant(db, orgB, () =>
      db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM public.checkout_sessions WHERE session_id = $1",
        [sessionId],
      ),
    );
    assert.equal(asB.rows[0]?.n, 0, "company B must not see company A's checkout session");

    const asA = await withTenant(db, orgA, () =>
      db.query<{ n: number; plan_id: string }>(
        "SELECT count(*)::int AS n, min(plan_id)::text AS plan_id FROM public.checkout_sessions WHERE session_id = $1 AND org_id = $2",
        [sessionId, orgA],
      ),
    );
    assert.equal(asA.rows[0]?.n, 1);
    assert.equal(asA.rows[0]?.plan_id, "growth");

    // Applying company A's session while acting as company B finds no stored session.
    const crossTenant = await applyStripePlanChange(ctxB, {
      eventId: newEventId(),
      eventType: "checkout.session.completed",
      eventCreated: Math.floor(Date.now() / 1000) - 20,
      checkoutSessionId: sessionId,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
    });
    assert.equal(crossTenant.status, "unknown_session");
  } finally {
    await db.end().catch(() => undefined);
  }
});

test("a signed webhook for company A cannot change company B, even when metadata names B", async () => {
  const orgA = newOrg("a");
  const orgB = newOrg("b");
  const ctxA = tenantCtx(orgA);
  const ctxB = tenantCtx(orgB);
  const sessionId = newSessionId();
  await recordCheckoutSession(ctxA, {
    sessionId,
    planId: "growth",
    createdBy: "user_billing_a",
  });

  const store = webhookStore();
  const nowSeconds = Math.floor(Date.now() / 1000);
  const eventId = newEventId();
  const event = signedCheckoutEvent({
    eventId,
    sessionId,
    created: nowSeconds - 5,
    metadataOrg: orgB,
  });

  const result = await processStripeWebhook(event.payload, event.signature, WEBHOOK_SECRET, store);
  assert.equal(result.status, 200);
  assert.equal(result.body.applied, true);
  assert.equal(result.body.plan, "growth");

  const planA = await readCompanyPlan(ctxA);
  assert.equal(planA.planId, "growth");
  assert.equal(planA.lastEventId, eventId);
  assert.equal(planA.stripeCustomerId, "cus_test_billing");
  assert.equal(planA.stripeSubscriptionId, "sub_test_billing");
  assert.equal(
    (await readCompanyPlan(ctxB)).planId,
    "starter",
    "company B, named only in the event metadata, must keep its plan",
  );

  // Deliver the exact same event again: acknowledged, but the plan is not changed twice.
  const duplicate = await processStripeWebhook(event.payload, event.signature, WEBHOOK_SECRET, store);
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.duplicate, true);
  const afterDuplicate = await readCompanyPlan(ctxA);
  assert.equal(afterDuplicate.planId, "growth");
  assert.equal(afterDuplicate.lastEventId, eventId);

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const eventRows = await withTenant(db, orgA, () =>
      db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM public.stripe_events WHERE event_id = $1 AND org_id = $2",
        [eventId, orgA],
      ),
    );
    assert.equal(eventRows.rows[0]?.n, 1, "the event ID must be stored exactly once");

    const eventForB = await withTenant(db, orgB, () =>
      db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM public.stripe_events WHERE event_id = $1",
        [eventId],
      ),
    );
    assert.equal(eventForB.rows[0]?.n, 0, "company B must not see company A's event ledger");
  } finally {
    await db.end().catch(() => undefined);
  }
});

test("an older event arriving after a newer plan change is stored but ignored", async () => {
  const orgA = newOrg("stale");
  const ctxA = tenantCtx(orgA);
  const newerSession = newSessionId();
  const olderSession = newSessionId();
  await recordCheckoutSession(ctxA, {
    sessionId: newerSession,
    planId: "growth",
    createdBy: "user_billing_a",
  });
  await recordCheckoutSession(ctxA, {
    sessionId: olderSession,
    planId: "starter",
    createdBy: "user_billing_a",
  });

  const store = webhookStore();
  const nowSeconds = Math.floor(Date.now() / 1000);
  const newerEvent = signedCheckoutEvent({
    eventId: newEventId(),
    sessionId: newerSession,
    created: nowSeconds - 10,
  });
  const olderEvent = signedCheckoutEvent({
    eventId: newEventId(),
    sessionId: olderSession,
    created: nowSeconds - 60,
  });

  const applied = await processStripeWebhook(
    newerEvent.payload,
    newerEvent.signature,
    WEBHOOK_SECRET,
    store,
  );
  assert.equal(applied.body.applied, true);

  const late = await processStripeWebhook(
    olderEvent.payload,
    olderEvent.signature,
    WEBHOOK_SECRET,
    store,
  );
  assert.equal(late.status, 200);
  assert.equal(late.body.stale, true);
  assert.equal(
    (await readCompanyPlan(ctxA)).planId,
    "growth",
    "the older Starter checkout event must not undo the newer Growth plan",
  );

  // The stale event ID is recorded once so Stripe does not keep redelivering it.
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const staleId = JSON.parse(olderEvent.payload).id as string;
    const rows = await withTenant(db, orgA, () =>
      db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM public.stripe_events WHERE event_id = $1 AND org_id = $2",
        [staleId, orgA],
      ),
    );
    assert.equal(rows.rows[0]?.n, 1, "a stale event ID is still stored once");
  } finally {
    await db.end().catch(() => undefined);
  }
});

test("a signed subscription cancellation returns the company to Starter and ignores metadata", async () => {
  const orgA = newOrg("cancel_a");
  const orgB = newOrg("cancel_b");
  const ctxA = tenantCtx(orgA);
  const ctxB = tenantCtx(orgB);
  const sessionId = newSessionId();
  const subscriptionId = `sub_test_${randomUUID().replace(/-/g, "")}`;
  const nowSeconds = Math.floor(Date.now() / 1000);

  await recordCheckoutSession(ctxA, {
    sessionId,
    planId: "growth",
    createdBy: "user_billing_a",
  });
  const upgraded = await applyStripePlanChange(ctxA, {
    eventId: newEventId(),
    eventType: "checkout.session.completed",
    eventCreated: nowSeconds - 30,
    checkoutSessionId: sessionId,
    stripeCustomerId: "cus_test_billing",
    stripeSubscriptionId: subscriptionId,
  });
  assert.equal(upgraded.status, "applied");
  assert.equal(await findCompanyForSubscription(databaseUrl, subscriptionId), orgA);

  const store = webhookStore();
  const event = signedSubscriptionDeletedEvent({
    eventId: newEventId(),
    subscriptionId,
    created: nowSeconds - 5,
    metadataOrg: orgB,
  });
  const result = await processStripeWebhook(event.payload, event.signature, WEBHOOK_SECRET, store);
  assert.equal(result.status, 200);
  assert.equal(result.body.applied, true);
  assert.equal(result.body.plan, "starter");
  assert.equal(result.body.subscription, "cancelled");

  const planA = await readCompanyPlan(ctxA);
  assert.equal(planA.planId, "starter");
  assert.equal(planA.subscriptionStatus, "cancelled");
  assert.ok(planA.subscriptionCancelledAt instanceof Date);
  assert.equal(planA.stripeSubscriptionId, subscriptionId);

  const planB = await readCompanyPlan(ctxB);
  assert.equal(planB.subscriptionStatus, "active");
  assert.equal(planB.lastEventId, null, "company B, named only in metadata, must be untouched");

  // Redelivery and an older cancellation are acknowledged but change nothing.
  const duplicate = await processStripeWebhook(event.payload, event.signature, WEBHOOK_SECRET, store);
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.duplicate, true);

  const older = signedSubscriptionDeletedEvent({
    eventId: newEventId(),
    subscriptionId,
    created: nowSeconds - 60,
  });
  const stale = await processStripeWebhook(older.payload, older.signature, WEBHOOK_SECRET, store);
  assert.equal(stale.status, 200);
  assert.equal(stale.body.stale, true);

  // An unknown subscription is ignored before any tenant transaction.
  const unknown = signedSubscriptionDeletedEvent({
    eventId: newEventId(),
    subscriptionId: `sub_test_missing_${randomUUID().replace(/-/g, "")}`,
    created: nowSeconds,
  });
  const ignored = await processStripeWebhook(unknown.payload, unknown.signature, WEBHOOK_SECRET, store);
  assert.equal(ignored.status, 200);
  assert.equal(ignored.body.ignored, "unknown_subscription");
});

test("a second company and session stay isolated from company A's plan rows", async () => {
  const orgA = newOrg("iso_a");
  const orgB = newOrg("iso_b");
  const ctxB = tenantCtx(orgB);
  const sessionB = newSessionId();
  await recordCheckoutSession(ctxB, {
    sessionId: sessionB,
    planId: "scale",
    createdBy: "user_billing_b",
  });
  assert.equal(await findCompanyForCheckoutSession(databaseUrl, sessionB), orgB);

  const applied = await applyStripePlanChange(ctxB, {
    eventId: newEventId(),
    eventType: "checkout.session.completed",
    eventCreated: Math.floor(Date.now() / 1000) - 5,
    checkoutSessionId: sessionB,
    stripeCustomerId: "cus_test_billing",
    stripeSubscriptionId: "sub_test_billing",
  });
  assert.equal(applied.status, "applied");
  assert.equal((await readCompanyPlan(ctxB)).planId, "scale");

  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const asA = await withTenant(db, orgA, () =>
      db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM public.checkout_sessions WHERE session_id = $1",
        [sessionB],
      ),
    );
    assert.equal(asA.rows[0]?.n, 0, "company A must not see company B's checkout session");

    // Company B now has a real company_plans row; company A still sees none.
    const plansAsA = await withTenant(db, orgA, () =>
      db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM public.company_plans WHERE org_id = $1",
        [orgB],
      ),
    );
    assert.equal(plansAsA.rows[0]?.n, 0, "company A must not see company B's plan row");
  } finally {
    await db.end().catch(() => undefined);
  }
});
