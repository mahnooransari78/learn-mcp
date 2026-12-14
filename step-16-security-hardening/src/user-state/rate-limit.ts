// Sliding windows of per-user tool calls (step 16, prompt 6).
//
// Write tools change stored data, read tools cost a database round trip, and the two AI
// searches spend Workers AI credit, so they get separate budgets. A user who is blocked on
// one still has the others: looking something up keeps working while a write waits.
//
// This module is pure: the Durable Object passes in the timestamps it has stored and a
// clock reading, so each rule can be tested without starting the Workers runtime.

export const RATE_WINDOW_MS = 60_000;

export const WRITE_LIMIT = 20;
export const READ_LIMIT = 120;
export const AI_LIMIT = 30;

// Kept as the name the step 11 tests and callers already use.
export const WRITE_WINDOW_MS = RATE_WINDOW_MS;

export type LimitDecision =
  | { allowed: true; timestamps: number[]; remaining: number }
  | { allowed: false; retryAfterMs: number; retryAt: number; limit: number };

export type WriteLimitDecision = LimitDecision;

// Returns a decision and the timestamps to store. A denied call writes nothing, so the
// retry time is measured from the calls that were actually allowed.
export function decideCalls(
  timestamps: number[],
  now: number,
  limit: number,
  windowMs: number = RATE_WINDOW_MS,
): LimitDecision {
  // A call exactly one window old has left the window (at > cutoff, not >=).
  const cutoff = now - windowMs;
  // at <= now discards a timestamp from the future, which would otherwise block the
  // user until the clock caught up.
  const recent = timestamps.filter((at) => at > cutoff && at <= now);

  if (recent.length >= limit) {
    // The user becomes allowed again when the oldest call leaves the window.
    const oldest = Math.min(...recent);
    const retryAt = oldest + windowMs;
    return {
      allowed: false,
      retryAt,
      retryAfterMs: Math.max(0, retryAt - now),
      limit,
    };
  }

  recent.push(now);
  return {
    allowed: true,
    timestamps: recent,
    remaining: limit - recent.length,
  };
}

export function decideWrite(timestamps: number[], now: number): LimitDecision {
  return decideCalls(timestamps, now, WRITE_LIMIT);
}

export function decideRead(timestamps: number[], now: number): LimitDecision {
  return decideCalls(timestamps, now, READ_LIMIT);
}

export function decideAi(timestamps: number[], now: number): LimitDecision {
  return decideCalls(timestamps, now, AI_LIMIT);
}
