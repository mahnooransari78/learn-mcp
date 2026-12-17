// The durable, company-scoped event stream behind poll delivery and list_recent_events.
//
// The table itself is created in db/migrations/0015_events.sql. This module is the only
// code that reads or writes it, and every call runs through forTenant(), so the company is
// set for one transaction and row-level security does the rest.
//
// Two operations matter:
//   * appendEvent() is idempotent on (org_id, event_id). A queue redelivery inserts
//     nothing and returns the existing cursor.
//   * readEventsAfter() implements a cursor. `null` means "start from now", so the first
//     poll returns no events and a cursor for later polls.

import type { Client } from "pg";
import { forTenant, type TenantContext } from "../db/tenant";
import type { EventName, EventOccurrence } from "./catalog";

export interface LoggedEvent {
  seq: string;
  eventId: string;
  name: EventName;
  timestamp: string;
  data: Record<string, unknown>;
}

interface EventRow {
  seq: string;
  event_id: string;
  name: EventName;
  occurred_at: Date | string;
  data: Record<string, unknown>;
}

function toLoggedEvent(row: EventRow): LoggedEvent {
  return {
    seq: row.seq,
    eventId: row.event_id,
    name: row.name,
    timestamp: new Date(row.occurred_at).toISOString(),
    data: row.data,
  };
}

export class InvalidCursorError extends Error {
  constructor() {
    super("The cursor is not one this server issued.");
    this.name = "InvalidCursorError";
  }
}

// Records one occurrence and returns its cursor. `ON CONFLICT DO NOTHING` makes the
// at-least-once queue safe: the second delivery of the same event changes nothing.
export async function appendEvent(
  ctx: TenantContext,
  event: EventOccurrence,
): Promise<string> {
  return forTenant(ctx, async (client) => {
    const inserted = await client.query(
      `INSERT INTO public.event_log (org_id, event_id, name, occurred_at, data)
       VALUES ($1, $2, $3, $4::timestamptz, $5::jsonb)
       ON CONFLICT (org_id, event_id) DO NOTHING
       RETURNING seq::text AS seq`,
      [ctx.orgId, event.eventId, event.name, event.timestamp, JSON.stringify(event.data)],
    );

    const first = inserted.rows[0] as { seq: string } | undefined;
    if (first) return first.seq;

    const existing = await client.query(
      `SELECT seq::text AS seq FROM public.event_log
       WHERE org_id = $1 AND event_id = $2`,
      [ctx.orgId, event.eventId],
    );
    const row = existing.rows[0] as { seq: string } | undefined;
    if (!row) {
      // The insert said "conflict" but the row is not visible. RLS should make that
      // impossible, so treat it as a bug rather than silently inventing a cursor.
      throw new Error("Event append conflicted but the existing row could not be read.");
    }
    return row.seq;
  });
}

export interface PollOptions {
  name: EventName;
  arguments: Record<string, unknown>;
  cursor: string | null;
  maxEvents: number;
  maxAgeMs?: number;
}

export interface PollResult {
  events: LoggedEvent[];
  cursor: string | null;
  truncated: boolean;
  hasMore: boolean;
}

// Arguments narrow the stream. Building the predicate in SQL keeps `hasMore` and the batch
// limit honest: filtering after LIMIT could return an empty page while more matching rows
// sit behind it. Values are always bound, never pasted into the SQL text.
function filterSql(
  name: EventName,
  args: Record<string, unknown>,
  values: unknown[],
): string {
  const conditions: string[] = [];

  if (name === "order.created") {
    if (typeof args.customerId === "string") {
      values.push(args.customerId);
      conditions.push(`data->>'customerId' = $${values.length}`);
    }
    if (typeof args.minTotal === "number") {
      values.push(args.minTotal);
      conditions.push(`(data->>'total')::numeric >= $${values.length}::numeric`);
    }
  }

  return conditions.length > 0 ? ` AND ${conditions.join(" AND ")}` : "";
}

// A cursor is only ever a decimal sequence number this server returned. Anything else is a
// client bug (or an attempt to inject SQL), so reject it before it reaches the query.
function parseCursor(cursor: string): string {
  if (!/^\d{1,19}$/.test(cursor)) throw new InvalidCursorError();
  return cursor;
}

export async function readEventsAfter(
  ctx: TenantContext,
  options: PollOptions,
): Promise<PollResult> {
  return forTenant(ctx, async (client) => {
    if (options.cursor === null) {
      // "Start from now": no replay, just a position for the next poll.
      return {
        events: [],
        cursor: await headCursor(client, ctx.orgId),
        truncated: false,
        hasMore: false,
      };
    }

    const cursor = parseCursor(options.cursor);
    const values: unknown[] = [ctx.orgId, options.name, cursor];
    let sql =
      `SELECT seq::text AS seq, event_id, name, occurred_at, data
       FROM public.event_log
       WHERE org_id = $1 AND name = $2 AND seq > $3::bigint`;

    if (options.maxAgeMs !== undefined) {
      values.push(options.maxAgeMs);
      sql += ` AND occurred_at >= NOW() - ($${values.length}::int * interval '1 millisecond')`;
    }

    sql += filterSql(options.name, options.arguments, values);

    const limit = Math.max(1, Math.min(options.maxEvents, 50));
    values.push(limit + 1);
    sql += ` ORDER BY seq ASC LIMIT $${values.length}::int`;

    const { rows } = await client.query(sql, values);
    const scanned = (rows as EventRow[]).map(toLoggedEvent);
    const hasMore = scanned.length > limit;
    const events = hasMore ? scanned.slice(0, limit) : scanned;

    // If the oldest row this company still has is newer than the cursor, events that the
    // cursor should have covered are gone (a retention cleanup, say). Say so instead of
    // pretending the stream was continuous.
    const oldest = await client.query(
      `SELECT COALESCE(MIN(seq), 0)::text AS seq FROM public.event_log WHERE org_id = $1`,
      [ctx.orgId],
    );
    const oldestSeq = (oldest.rows[0] as { seq: string }).seq;
    const truncated = BigInt(cursor) + 1n < BigInt(oldestSeq);

    const last = events[events.length - 1];
    return {
      events,
      cursor: last ? last.seq : cursor,
      truncated,
      hasMore,
    };
  });
}

async function headCursor(client: Client, orgId: string): Promise<string> {
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(seq), 0)::text AS seq FROM public.event_log WHERE org_id = $1`,
    [orgId],
  );
  return (rows[0] as { seq: string }).seq;
}

export async function recentEvents(
  ctx: TenantContext,
  options: { name?: EventName; limit: number },
): Promise<LoggedEvent[]> {
  return forTenant(ctx, async (client) => {
    const values: unknown[] = [ctx.orgId];
    let sql =
      `SELECT seq::text AS seq, event_id, name, occurred_at, data
       FROM public.event_log
       WHERE org_id = $1`;

    if (options.name) {
      values.push(options.name);
      sql += ` AND name = $${values.length}`;
    }

    values.push(Math.max(1, Math.min(options.limit, 50)));
    sql += ` ORDER BY seq DESC LIMIT $${values.length}::int`;

    const { rows } = await client.query(sql, values);
    return (rows as EventRow[]).map(toLoggedEvent);
  });
}
