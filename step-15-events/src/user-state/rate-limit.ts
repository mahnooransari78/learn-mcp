// A sliding window of write-tool calls. Write tools are the ones that change stored data:
// create_order, the draft tools, settings, members, policies and embeddings. Read tools
// are never limited, so a user can always look something up while they wait.
//
// This module is pure: the Durable Object passes in the timestamps it has stored and a
// clock reading, so the rule can be tested without starting the Workers runtime.

export const WRITE_LIMIT = 20;
export const WRITE_WINDOW_MS = 60_000;

export type WriteLimitDecision =
  | { allowed: true; timestamps: number[]; remaining: number }
  | { allowed: false; retryAfterMs: number; retryAt: number; limit: number };

// Returns a decision and the timestamps to store. A denied call writes nothing, so the
// retry time is measured from the calls that were actually allowed.
export function decideWrite(timestamps: number[], now: number): WriteLimitDecision {
  // A call exactly one minute old has left the window (at > cutoff, not >=).
  const cutoff = now - WRITE_WINDOW_MS;
  // at <= now discards a timestamp from the future, which would otherwise block the
  // user until the clock caught up.
  const recent = timestamps.filter((at) => at > cutoff && at <= now);

  if (recent.length >= WRITE_LIMIT) {
    // The user becomes allowed again when the oldest call leaves the window.
    const oldest = Math.min(...recent);
    const retryAt = oldest + WRITE_WINDOW_MS;
    return {
      allowed: false,
      retryAt,
      retryAfterMs: Math.max(0, retryAt - now),
      limit: WRITE_LIMIT,
    };
  }

  recent.push(now);
  return {
    allowed: true,
    timestamps: recent,
    remaining: WRITE_LIMIT - recent.length,
  };
}
