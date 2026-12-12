import { currentUserState } from "../user-state/client";
import type { WriteLimitResult } from "../user-state/durable-object";
import { logDurableObjectFailure, toolError } from "./errors";

// The function that asks the user's Durable Object for a decision. It is a parameter so a
// test can supply an allowed, denied or failing answer without starting the Workers runtime.
export type ConsumeWrite = () => Promise<WriteLimitResult>;

// Call this before the first side effect of every write tool. A null result means the
// call may continue; anything else is a ready-to-return tool error that tells the model
// when the user can write again.
//
// Read tools never call this, so looking something up still works while a user waits.
export async function enforceWriteLimit(
  tool: string,
  consume: ConsumeWrite = () => currentUserState().consumeWrite(),
) {
  let result: WriteLimitResult;
  try {
    result = await consume();
  } catch (error) {
    // Fail closed: if the limit cannot be verified, the write must not run. Failing open
    // here would let a Durable Object outage silently allow unlimited writes.
    logDurableObjectFailure(`rate_limit.${tool}`, error);
    return toolError(
      "Could not verify the write limit, so nothing was changed. Try again in a moment.",
    );
  }

  if (result.allowed) {
    // Log the remaining quota as a plain number. The tool name and a count are enough to
    // debug a limit problem, and a log line must never carry a token, an email, a company
    // id or draft content (book lesson 19.10).
    console.info(`[rate_limit] ${tool}: writes_remaining=${result.remaining}`);
    return null;
  }

  const seconds = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
  const retryAt = new Date(result.retryAt).toISOString();
  return toolError(
    `Rate limit reached: a user can make at most ${result.limit} write calls per minute. ` +
      `Try again in ${seconds} second${seconds === 1 ? "" : "s"} (${retryAt}). ` +
      "Read-only tools still work, and no draft or saved order was changed.",
  );
}
