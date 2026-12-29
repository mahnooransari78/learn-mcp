import { DurableObject } from "cloudflare:workers";
import {
  addItemsToDraft,
  DRAFT_TTL_MS,
  draftExpiryDecision,
  type AddItemsResult,
  type Draft,
  type DraftHeader,
  type NewDraftLine,
} from "./draft";
import {
  addSubscription,
  confirmDelivery,
  emptyEventState,
  planDelivery,
  removeSubscription,
  subscriptionList,
  type DeliveredEvent,
  type EventName,
  type EventState,
  type PlannedDelivery,
  type SubscriptionDetail,
  type SubscriptionSummary,
} from "./events";
import { decideCalls, AI_LIMIT, READ_LIMIT, WRITE_LIMIT } from "./rate-limit";
import { safeErrorMessage } from "../tools/errors";

// The state one signed-in user builds up across several tool calls. It is private to
// that user in that company: the object is named from the verified tenant identity, so
// another user or another company reaches a different object (see src/user-state/stub.ts).
//
// Every value lives in durable storage, never in a class field: Cloudflare may evict an
// idle object between calls, and a field would be lost while storage survives. The draft
// rules live in src/user-state/draft.ts; this class only reads and writes them.
//
// With no traffic an object goes idle and may be evicted. The alarm set below still brings
// it back at the draft's deadline, so cleanup does not depend on a later client request.
export type { Draft, DraftLine, NewDraftLine } from "./draft";

const DRAFT_KEY = "draft";
// One window per kind of call (step 16, prompt 6). Separate keys mean a read burst cannot
// use up the write budget, and a write burst cannot stop a user reading their own data.
const WRITE_LIMIT_KEY = "write-limit";
const READ_LIMIT_KEY = "read-limit";
const AI_LIMIT_KEY = "ai-limit";

// Event state lives beside the draft, in the same object and the same durable storage.
// Three small keys rather than one blob, so a delivery does not have to read and rewrite
// the subscription list, and so an inspection of the object shows each concern on its own.
const EVENT_SUBSCRIPTIONS_KEY = "event-subscriptions";
const EVENT_DELIVERED_KEY = "event-delivered";
const THRESHOLD_SENT_KEY = "threshold-sent";

// What a limited tool needs to know: either it may proceed, or it must wait. The denied
// shape carries the retry time so the tool can tell the model exactly when to try again.
export type LimitResult =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterMs: number; retryAt: number; limit: number };

// The name callers used before read and AI windows existed.
export type WriteLimitResult = LimitResult;

export class UserState extends DurableObject<Env> {
  // Serializes the monthly counter's read-decide-write inside this object instance. Two
  // concurrent calls can both read the same count before either writes, so each call waits
  // for the previous one to finish. Eviction resets the chain and any in-flight call dies
  // with the instance, so storage remains the source of truth.
  private monthlyGate: Promise<void> = Promise.resolve();

  // Reads the user's current draft, or null when they have not started one. An expired
  // draft is deleted here as well as by the alarm: if scheduling the alarm ever failed,
  // the 24-hour rule still holds on the next read instead of serving a stale draft forever.
  async getDraft(): Promise<Draft | null> {
    const draft = await this.readDraft();
    if (!draft) return null;
    if (Date.now() < draft.updatedAt + DRAFT_TTL_MS) return draft;

    await this.ctx.storage.delete(DRAFT_KEY);
    try {
      await this.ctx.storage.deleteAlarm();
    } catch (error) {
      // The draft is gone, so this read can still safely report "no draft"; a stray alarm
      // would only wake the object and find nothing to delete.
      console.error("Failed to delete an expired draft's alarm", {
        error: safeErrorMessage(error),
      });
    }
    return null;
  }

  // The alarm reads the raw value so it can decide whether to delete or re-arm. Using the
  // lazy getDraft() here would delete the draft before the switch could record the decision.
  private async readDraft(): Promise<Draft | null> {
    return (await this.ctx.storage.get<Draft>(DRAFT_KEY)) ?? null;
  }

  // Adds products and/or updates the customer, date and reference. The merge and limits
  // are pure, so they are unit-tested without starting the Workers runtime.
  async addItems(
    incoming: NewDraftLine[],
    header: DraftHeader,
  ): Promise<AddItemsResult> {
    const current = await this.getDraft();
    const result = addItemsToDraft(current, incoming, header, Date.now());
    if (result.ok) {
      await this.ctx.storage.put(DRAFT_KEY, result.draft);
      // The draft is already saved at this point, so a failure to schedule cleanup must
      // not turn a successful add into an error (the user would retry and add twice).
      // getDraft() still expires the draft on its next read if the alarm never fires.
      try {
        // Move the deadline with every change. setAlarm replaces the previous alarm, so a
        // user who keeps editing is never cut off 24 hours after their first line.
        await this.ctx.storage.setAlarm(result.draft.updatedAt + DRAFT_TTL_MS);
      } catch (error) {
        console.error("Failed to schedule draft expiry", {
          error: safeErrorMessage(error),
        });
      }
    }
    return result;
  }

  // Counts one call of `kind` for this user and reports whether it is allowed. The object
  // is single-threaded, so reading, deciding and writing here cannot interleave with
  // another call for the same user. Each window is sliding: only the last minute's
  // timestamps are kept, so a user who stops is allowed again within a minute.
  private async consume(key: string, limit: number): Promise<LimitResult> {
    const timestamps = (await this.ctx.storage.get<number[]>(key)) ?? [];
    const decision = decideCalls(timestamps, Date.now(), limit);
    if (!decision.allowed) {
      return {
        allowed: false,
        retryAfterMs: decision.retryAfterMs,
        retryAt: decision.retryAt,
        limit: decision.limit,
      };
    }
    await this.ctx.storage.put(key, decision.timestamps);
    return { allowed: true, remaining: decision.remaining };
  }

  // A write changes stored data: 20 a minute.
  async consumeWrite(): Promise<LimitResult> {
    return this.consume(WRITE_LIMIT_KEY, WRITE_LIMIT);
  }

  // A read is one database round trip: 120 a minute. Read tools are never blocked by the
  // write budget, so a user can always look something up while a write waits.
  async consumeRead(): Promise<LimitResult> {
    return this.consume(READ_LIMIT_KEY, READ_LIMIT);
  }

  // A semantic search spends Workers AI credit, so it gets its own tighter window: 30 a
  // minute. A loop of searches should not be able to drain the allowance.
  async consumeAi(): Promise<LimitResult> {
    return this.consume(AI_LIMIT_KEY, AI_LIMIT);
  }

  // Reads the monthly counter without spending a call. Used by get_my_plan and by
  // high-usage confirmations, so showing usage never changes the number it shows.
  async getMonthlyToolUsage(
    limit: number,
    nowMs: number = Date.now(),
  ): Promise<{
    used: number;
    remaining: number;
    limit: number;
    period: string;
    resetAt: number;
  }> {
    const key = "monthly-tool-calls";
    const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
    const now = new Date(nowMs);
    const period = now.toISOString().slice(0, 7);
    const resetAt = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    const stored = await this.ctx.storage.get<{ period: string; count: number }>(key);
    const used = stored && stored.period === period ? stored.count : 0;
    return { used, remaining: Math.max(0, safeLimit - used), limit: safeLimit, period, resetAt };
  }

  // Counts one tool call against the company's monthly allowance. The caller uses an
  // object named org:<orgId>, so every user in the same company shares this counter.
  // The month is stored with the count, so a new UTC month starts from zero without a
  // scheduled job. Concurrent calls are queued one at a time so twenty simultaneous tool
  // calls cannot all read the same count and overshoot the limit.
  async consumeMonthlyToolCall(
    limit: number,
    nowMs: number = Date.now(),
  ): Promise<{
    allowed: boolean;
    used: number;
    remaining: number;
    limit: number;
    period: string;
    resetAt: number;
  }> {
    const previous = this.monthlyGate;
    let release!: () => void;
    this.monthlyGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await this.consumeMonthly(limit, nowMs);
    } finally {
      release();
    }
  }

  private async consumeMonthly(
    limit: number,
    nowMs: number,
  ): Promise<{
    allowed: boolean;
    used: number;
    remaining: number;
    limit: number;
    period: string;
    resetAt: number;
  }> {
    const key = "monthly-tool-calls";
    const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
    const now = new Date(nowMs);
    const period = now.toISOString().slice(0, 7);
    const resetAt = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    const stored = await this.ctx.storage.get<{ period: string; count: number }>(key);
    const used = stored && stored.period === period ? stored.count : 0;
    if (used >= safeLimit) {
      return { allowed: false, used, remaining: 0, limit: safeLimit, period, resetAt };
    }
    const nextUsed = used + 1;
    await this.ctx.storage.put(key, { period, count: nextUsed });
    return {
      allowed: true,
      used: nextUsed,
      remaining: Math.max(0, safeLimit - nextUsed),
      limit: safeLimit,
      period,
      resetAt,
    };
  }

  // Removes the draft and its expiry alarm. Used by clear_draft and after a successful
  // submit_draft. The draft is already gone, so a failed alarm delete must not report the
  // clear as failed: a stray alarm only wakes the object and finds nothing to delete.
  async clearDraft(): Promise<void> {
    await this.ctx.storage.delete(DRAFT_KEY);
    try {
      await this.ctx.storage.deleteAlarm();
    } catch (error) {
      console.error("Failed to delete the draft expiry alarm", {
        error: safeErrorMessage(error),
      });
    }
  }

  // ---- Events -------------------------------------------------------------------------
  //
  // The user's subscriptions and deduplication memory. The consumer in src/events/queue.ts
  // asks planEventDelivery() what to do, POSTs the webhook, and calls confirmEventDelivery()
  // only after the endpoint accepts. Everything that decides whether an occurrence belongs
  // to this user is in src/user-state/events.ts, which is testable without workerd. Keeping
  // the decision there also means the object never has to know the event catalog.

  async listEventSubscriptions() {
    return subscriptionList(await this.readEventState());
  }

  // Upserts one subscription. The arguments are validated against the event's schema
  // before anything is written, so a bad filter cannot sit in storage and silently match
  // nothing forever.
  async subscribeToEvent(
    name: EventName,
    args: Record<string, unknown>,
    detail: SubscriptionDetail,
  ): Promise<{
    ok: boolean;
    message?: string;
    subscriptions: SubscriptionSummary[];
  }> {
    const result = addSubscription(await this.readEventState(), name, args, detail, new Date());
    if (result.ok) await this.writeEventState(result.state);
    return {
      ok: result.ok,
      ...(result.message ? { message: result.message } : {}),
      subscriptions: subscriptionList(result.state),
    };
  }

  async unsubscribeFromEvent(name: EventName, url?: string): Promise<boolean> {
    const { state, removed } = removeSubscription(await this.readEventState(), name, url);
    if (removed) await this.writeEventState(state);
    return removed;
  }

  // The read half of delivery. It writes nothing, so a webhook that fails can be retried:
  // the event is only recorded once confirmEventDelivery() sees a 2xx.
  async planEventDelivery(event: DeliveredEvent): Promise<PlannedDelivery> {
    return planDelivery(await this.readEventState(), event);
  }

  // The write half, after the endpoint accepted the event. Repeating it for an eventId that
  // is already recorded changes nothing.
  async confirmEventDelivery(event: DeliveredEvent): Promise<void> {
    await this.writeEventState(confirmDelivery(await this.readEventState(), event));
  }

  // One read for all three keys. Defaults are applied per key, so an object written by an
  // older version of this class (before events existed) still answers correctly.
  private async readEventState(): Promise<EventState> {
    const stored = await this.ctx.storage.get<unknown>([
      EVENT_SUBSCRIPTIONS_KEY,
      EVENT_DELIVERED_KEY,
      THRESHOLD_SENT_KEY,
    ]);
    const empty = emptyEventState();
    return {
      subscriptions: (stored.get(EVENT_SUBSCRIPTIONS_KEY) as EventState["subscriptions"]) ?? empty.subscriptions,
      delivered: (stored.get(EVENT_DELIVERED_KEY) as EventState["delivered"]) ?? empty.delivered,
      thresholds: (stored.get(THRESHOLD_SENT_KEY) as EventState["thresholds"]) ?? empty.thresholds,
    };
  }

  // One write for the whole state. The object is single-threaded and its input gate is
  // held across the awaits above, so a concurrent delivery cannot interleave between the
  // read and this write.
  private async writeEventState(state: EventState): Promise<void> {
    await this.ctx.storage.put({
      [EVENT_SUBSCRIPTIONS_KEY]: state.subscriptions,
      [EVENT_DELIVERED_KEY]: state.delivered,
      [THRESHOLD_SENT_KEY]: state.thresholds,
    });
  }

  // Runs at the draft's deadline, even if no client has made a request for hours. The
  // alarm is durable: it survives eviction, and Cloudflare starts the object again to
  // call this method. Alarms are at-least-once, so the handler is written to be safe to
  // repeat: it re-reads the draft, deletes only an expired one, and re-arms if a newer
  // write moved the deadline.
  async alarm(): Promise<void> {
    const draft = await this.readDraft();
    const decision = draftExpiryDecision(draft, Date.now());
    switch (decision.action) {
      case "delete":
        await this.ctx.storage.delete(DRAFT_KEY);
        return;
      case "reschedule":
        await this.ctx.storage.setAlarm(decision.at);
        return;
      case "none":
        return;
    }
  }
}
