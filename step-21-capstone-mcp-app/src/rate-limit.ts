// Per-user tool limits backed by the Cloudflare Workers Rate Limiting binding.
//
// The binding is a simple fixed-window counter managed by Cloudflare. It counts per
// Cloudflare location and is approximate, so a user making requests from several
// locations can briefly exceed the configured limit and two requests can see slightly
// different counters. That trade-off is deliberate: the limit is cheap, needs no extra
// storage, and is declared in wrangler.jsonc and cloudflare.config.ts with one namespace
// per environment and per read/write bucket.
//
// The key is built from the verified token's company and user ids, never from tool input.

import type { Identity } from "./tenant";
import type { LimitMode, LimitResult } from "./tools/write-limit";

export const READ_LIMIT_PER_MINUTE = 120;
export const WRITE_LIMIT_PER_MINUTE = 20;
export const RATE_LIMIT_PERIOD_SECONDS = 60 as const;
export const RATE_LIMIT_PERIOD_MS = RATE_LIMIT_PERIOD_SECONDS * 1000;

// The shape this module needs from the Workers Rate Limiting binding. Narrowed so tests can
// pass a plain fake without starting the Workers runtime.
export interface RateLimitBindingLike {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface RateLimitBindings {
  READ_LIMIT?: RateLimitBindingLike;
  WRITE_LIMIT?: RateLimitBindingLike;
}

export type RequestRateLimiter = (mode: LimitMode) => Promise<LimitResult>;

export function rateLimitKey(identity: Pick<Identity, "orgId" | "userId">): string {
  return `${identity.orgId}:${identity.userId}`;
}

function bindingFor(bindings: RateLimitBindings, mode: LimitMode): RateLimitBindingLike | undefined {
  return mode === "write" ? bindings.WRITE_LIMIT : bindings.READ_LIMIT;
}

function limitFor(mode: LimitMode): number {
  return mode === "write" ? WRITE_LIMIT_PER_MINUTE : READ_LIMIT_PER_MINUTE;
}

// Creates the per-request consumer passed to the tool guards and write handlers. A missing
// binding throws, and checkLimit turns that into the fail-closed "Could not verify the rate
// limit" refusal instead of allowing unlimited calls.
export function createRateLimitConsumer(
  bindings: RateLimitBindings,
  identity: Pick<Identity, "orgId" | "userId">,
): RequestRateLimiter {
  return async (mode) => {
    const binding = bindingFor(bindings, mode);
    if (!binding || typeof binding.limit !== "function") {
      throw new Error(
        `The ${mode === "write" ? "WRITE_LIMIT" : "READ_LIMIT"} rate limit binding is not configured.`,
      );
    }

    const outcome = await binding.limit({ key: rateLimitKey(identity) });
    // Treat anything other than an explicit success as a refusal, never as allowed.
    if (!outcome || typeof outcome.success !== "boolean") {
      throw new Error("The rate limit binding returned an unexpected result.");
    }

    const limit = limitFor(mode);
    const now = Date.now();
    if (outcome.success) {
      return {
        allowed: true,
        limit,
        // The binding only reports allow/deny, so the remaining quota is unknown.
        remaining: null,
        retryAfterMs: 0,
        retryAt: new Date(now).toISOString(),
      };
    }
    return {
      allowed: false,
      limit,
      remaining: 0,
      retryAfterMs: RATE_LIMIT_PERIOD_MS,
      retryAt: new Date(now + RATE_LIMIT_PERIOD_MS).toISOString(),
    };
  };
}
