import { Client } from "pg";
import { forTenant, type TenantContext } from "../db/tenant";
import { DEFAULT_PLAN_ID, type PlanId } from "./plans";

// Neon reads and writes for billing. Every tenant table query runs inside forTenant, so
// row-level security sees the company from the verified request (or from the narrow
// session lookup) and never from a caller-supplied field.
//
// The one exception is findCompanyForCheckoutSession: the Stripe webhook has no signed-in
// user and only a Checkout session ID. That function calls the single narrow SECURITY
// DEFINER database function, which returns only org_id. The caller then opens a normal
// forTenant transaction for that company before reading or writing anything else.

const SESSION_ID_PATTERN = /^cs_[A-Za-z0-9_]{4,252}$/;
const SUBSCRIPTION_ID_PATTERN = /^sub_[A-Za-z0-9_]{4,252}$/;
const EVENT_ID_PATTERN = /^evt_[A-Za-z0-9_]{4,124}$/;

export interface CheckoutSessionRecord {
  sessionId: string;
  orgId: string;
  planId: PlanId;
  createdBy: string;
}

function assertSessionId(value: string): string {
  if (!SESSION_ID_PATTERN.test(value)) {
    throw new Error("Invalid Stripe Checkout session ID.");
  }
  return value;
}

function assertSubscriptionId(value: string): string {
  if (!SUBSCRIPTION_ID_PATTERN.test(value)) {
    throw new Error("Invalid Stripe subscription ID.");
  }
  return value;
}

function assertEventId(value: string): string {
  if (!EVENT_ID_PATTERN.test(value)) {
    throw new Error("Invalid Stripe event ID.");
  }
  return value;
}

// Record the server-created Checkout session against the signed-in company. Called only
// after the Stripe API returns the session ID, inside the company's tenant transaction.
export async function recordCheckoutSession(
  ctx: TenantContext,
  record: Omit<CheckoutSessionRecord, "orgId">,
): Promise<void> {
  const sessionId = assertSessionId(record.sessionId);
  if (!record.createdBy || record.createdBy.length > 128) {
    throw new Error("A valid createdBy user id is required.");
  }
  await forTenant(ctx, async (client) => {
    await client.query(
      `INSERT INTO public.checkout_sessions (session_id, org_id, plan_id, created_by)
       VALUES ($1, $2, $3, $4)`,
      [sessionId, ctx.orgId, record.planId, record.createdBy],
    );
  });
}

// The narrow lookup the webhook uses with no tenant set. Only the database function's
// return value (the company ID, or null for an unknown session) crosses this boundary.
export async function findCompanyForCheckoutSession(
  connectionString: string,
  sessionId: string,
): Promise<string | null> {
  const safeSessionId = assertSessionId(sessionId);
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const { rows } = await client.query<{ org_id: string | null }>(
      `SELECT public.billing_org_for_checkout_session($1) AS org_id`,
      [safeSessionId],
    );
    return rows[0]?.org_id ?? null;
  } finally {
    await client.end().catch(() => undefined);
  }
}

// The narrow lookup the cancellation webhook uses with no tenant set. Only the database
// function's return value (the company ID, or null for an unknown subscription) crosses.
export async function findCompanyForSubscription(
  connectionString: string,
  subscriptionId: string,
): Promise<string | null> {
  const safeSubscriptionId = assertSubscriptionId(subscriptionId);
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const { rows } = await client.query<{ org_id: string | null }>(
      `SELECT public.billing_org_for_subscription($1) AS org_id`,
      [safeSubscriptionId],
    );
    return rows[0]?.org_id ?? null;
  } finally {
    await client.end().catch(() => undefined);
  }
}

export interface StripePlanChange {
  eventId: string;
  eventType: string;
  // Stripe event.created, in Unix seconds. Compared with plan_applied_at so an older event
  // delivered late cannot undo a newer plan change.
  eventCreated: number;
  checkoutSessionId: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
}

export interface StripeSubscriptionCancellation {
  eventId: string;
  eventType: string;
  // Stripe event.created, in Unix seconds. Compared with plan_applied_at so an older event
  // delivered late cannot undo a newer plan change.
  eventCreated: number;
  stripeSubscriptionId: string;
}

export type PlanChangeOutcome =
  | { status: "applied"; planId: PlanId }
  | { status: "duplicate" }
  | { status: "stale" }
  | { status: "unknown_session" }
  | { status: "unknown_subscription" };

// Apply one verified Stripe checkout event for a company, exactly once and only if it is
// not older than the plan change already applied. The event ID insert, the plan update
// and the Checkout record update share one transaction: a failure rolls all of them back
// so Stripe's retry runs the whole change again.
export async function applyStripePlanChange(
  ctx: TenantContext,
  change: StripePlanChange,
): Promise<PlanChangeOutcome> {
  const eventId = assertEventId(change.eventId);
  const sessionId = assertSessionId(change.checkoutSessionId);
  if (!Number.isSafeInteger(change.eventCreated) || change.eventCreated <= 0) {
    throw new Error("Invalid Stripe event timestamp.");
  }

  return forTenant(ctx, async (client) => {
    const session = await client.query<{ plan_id: string }>(
      `SELECT plan_id
       FROM public.checkout_sessions
       WHERE session_id = $1 AND org_id = $2
       LIMIT 1`,
      [sessionId, ctx.orgId],
    );
    const sessionPlan = session.rows[0]?.plan_id as PlanId | undefined;
    if (!sessionPlan) {
      return { status: "unknown_session" };
    }

    // Process each event once. The primary key is global; a redelivery inserts nothing,
    // and row-level security still keeps each company's ledger private.
    const recorded = await client.query<{ event_id: string }>(
      `INSERT INTO public.stripe_events (event_id, org_id, event_type, event_created)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [eventId, ctx.orgId, change.eventType.slice(0, 128), change.eventCreated],
    );
    if (recorded.rowCount === 0) {
      return { status: "duplicate" };
    }

    // The WHERE clause on the upsert is the ordering guard: an event whose created time is
    // older than the applied plan change updates nothing and returns no row.
    const applied = await client.query<{ plan_id: PlanId }>(
      `INSERT INTO public.company_plans
         (org_id, plan_id, plan_applied_at, last_event_id,
          stripe_customer_id, stripe_subscription_id, updated_at)
       VALUES ($1, $2, to_timestamp($3::double precision), $4, $5, $6, NOW())
       ON CONFLICT (org_id) DO UPDATE SET
         plan_id = EXCLUDED.plan_id,
         plan_applied_at = EXCLUDED.plan_applied_at,
         last_event_id = EXCLUDED.last_event_id,
         stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, public.company_plans.stripe_customer_id),
         stripe_subscription_id = COALESCE(EXCLUDED.stripe_subscription_id, public.company_plans.stripe_subscription_id),
         subscription_status = 'active',
         subscription_cancelled_at = NULL,
         updated_at = NOW()
       WHERE public.company_plans.plan_applied_at IS NULL
          OR EXCLUDED.plan_applied_at >= public.company_plans.plan_applied_at
       RETURNING plan_id`,
      [
        ctx.orgId,
        sessionPlan,
        change.eventCreated,
        eventId,
        change.stripeCustomerId,
        change.stripeSubscriptionId,
      ],
    );
    const appliedPlan = applied.rows[0]?.plan_id;
    if (!appliedPlan) {
      return { status: "stale" };
    }

    await client.query(
      `UPDATE public.checkout_sessions
       SET completed_at = COALESCE(completed_at, NOW()),
           stripe_customer_id = COALESCE($3, stripe_customer_id),
           stripe_subscription_id = COALESCE($4, stripe_subscription_id)
       WHERE session_id = $1 AND org_id = $2`,
      [sessionId, ctx.orgId, change.stripeCustomerId, change.stripeSubscriptionId],
    );

    return { status: "applied", planId: appliedPlan };
  });
}

// Apply one verified customer.subscription.deleted event for a company, exactly once and
// only if it is not older than the plan change already applied. The company comes from the
// stored stripe_subscription_id (found through the narrow lookup), never from metadata.
// The plan returns to the default Starter plan and subscription_status becomes 'cancelled'
// so queued reports and imports stop at their next run-time check. A later Checkout event
// (a resubscription) sets the status back to 'active'.
export async function applySubscriptionCancelled(
  ctx: TenantContext,
  change: StripeSubscriptionCancellation,
): Promise<PlanChangeOutcome> {
  const eventId = assertEventId(change.eventId);
  const subscriptionId = assertSubscriptionId(change.stripeSubscriptionId);
  if (!Number.isSafeInteger(change.eventCreated) || change.eventCreated <= 0) {
    throw new Error("Invalid Stripe event timestamp.");
  }

  return forTenant(ctx, async (client) => {
    const current = await client.query<{ stripe_subscription_id: string | null }>(
      `SELECT stripe_subscription_id
       FROM public.company_plans
       WHERE org_id = $1 AND stripe_subscription_id = $2
       LIMIT 1`,
      [ctx.orgId, subscriptionId],
    );
    if (current.rowCount === 0) {
      return { status: "unknown_subscription" };
    }

    const recorded = await client.query<{ event_id: string }>(
      `INSERT INTO public.stripe_events (event_id, org_id, event_type, event_created)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
      [eventId, ctx.orgId, change.eventType.slice(0, 128), change.eventCreated],
    );
    if (recorded.rowCount === 0) {
      return { status: "duplicate" };
    }

    // The WHERE clause is the ordering guard: a cancellation older than the applied plan
    // change updates nothing and returns no row.
    const cancelled = await client.query<{ plan_id: PlanId }>(
      `UPDATE public.company_plans
       SET plan_id = $3,
           subscription_status = 'cancelled',
           subscription_cancelled_at = to_timestamp($4::double precision),
           plan_applied_at = to_timestamp($4::double precision),
           last_event_id = $5,
           updated_at = NOW()
       WHERE org_id = $1
         AND stripe_subscription_id = $2
         AND (plan_applied_at IS NULL
              OR to_timestamp($4::double precision) >= plan_applied_at)
       RETURNING plan_id`,
      [ctx.orgId, subscriptionId, DEFAULT_PLAN_ID, change.eventCreated, eventId],
    );
    const appliedPlan = cancelled.rows[0]?.plan_id;
    if (!appliedPlan) {
      return { status: "stale" };
    }

    return { status: "applied", planId: appliedPlan };
  });
}

export interface CompanyPlan {
  planId: PlanId;
  appliedAt: Date | null;
  lastEventId: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  subscriptionStatus: "active" | "cancelled";
  subscriptionCancelledAt: Date | null;
}

// Read the company's plan. A company with no row yet is on the default Starter plan.
export async function readCompanyPlan(ctx: TenantContext): Promise<CompanyPlan> {
  return forTenant(ctx, async (client) => {
    const { rows } = await client.query<{
      plan_id: PlanId;
      plan_applied_at: Date | null;
      last_event_id: string | null;
      stripe_customer_id: string | null;
      stripe_subscription_id: string | null;
      subscription_status: "active" | "cancelled";
      subscription_cancelled_at: Date | null;
    }>(
      `SELECT plan_id, plan_applied_at, last_event_id, stripe_customer_id,
              stripe_subscription_id, subscription_status, subscription_cancelled_at
       FROM public.company_plans
       WHERE org_id = $1
       LIMIT 1`,
      [ctx.orgId],
    );
    const row = rows[0];
    if (!row) {
      return {
        planId: DEFAULT_PLAN_ID,
        appliedAt: null,
        lastEventId: null,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        subscriptionStatus: "active",
        subscriptionCancelledAt: null,
      };
    }
    return {
      planId: row.plan_id,
      appliedAt: row.plan_applied_at,
      lastEventId: row.last_event_id,
      stripeCustomerId: row.stripe_customer_id,
      stripeSubscriptionId: row.stripe_subscription_id,
      subscriptionStatus: row.subscription_status,
      subscriptionCancelledAt: row.subscription_cancelled_at,
    };
  });
}
