import { requestContext } from "../context";
import { currentUserState } from "../user-state/client";
import type { LimitResult } from "../user-state/durable-object";
import { logDurableObjectFailure, toolError, type ToolError } from "./errors";

// The function that asks the user's Durable Object for a decision. It is a parameter so a
// test can supply an allowed, denied or failing answer without starting the Workers runtime.
export type ConsumeLimit = () => Promise<LimitResult>;
export type ConsumeWrite = ConsumeLimit;

// The audit wrapper recognises a refused call by this prefix, so it can record
// `rate_limited` instead of a generic error. Keep the two in sync.
export const RATE_LIMIT_PREFIX = "Rate limit reached:";

export type LimitKind = "read" | "ai";

// A non-tool protocol method spends one of the same two budgets as tools: events/subscribe
// and tasks/cancel change durable state, while events/poll, resources/read and skills read it.
export type LimitMode = "read" | "write";

interface LimitOptions {
  // The tool name or protocol method. Used in the log line and the refusal message.
  surface: string;
  unit: string;
  consume: ConsumeLimit;
  // What keeps working while this kind is blocked. Written for the person, not the model.
  reassurance: string;
  logKey: string;
}

// Runs the counter once and returns null when the call may proceed, or the exact message a
// refusal should carry. Both the tool result and the thrown protocol error are built from
// this one helper, so their wording can never drift apart.
async function checkLimit(options: LimitOptions): Promise<string | null> {
  let result: LimitResult;
  try {
    result = await options.consume();
  } catch (error) {
    // Fail closed: if the limit cannot be verified, the call must not run. Failing open
    // here would let a Durable Object outage silently remove the budget.
    logDurableObjectFailure(`rate_limit.${options.surface}`, error);
    return "Could not verify the rate limit, so nothing was changed. Try again in a moment.";
  }

  if (result.allowed) {
    // Log the remaining quota as a plain number. The surface name and a count are enough to
    // debug a limit problem, and a log line must never carry a token, an email, a company
    // id or tool content (book lesson 19.10).
    console.info(`[rate_limit] ${options.surface}: ${options.logKey}=${result.remaining}`);
    return null;
  }

  const seconds = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
  const retryAt = new Date(result.retryAt).toISOString();
  return (
    `${RATE_LIMIT_PREFIX} a user can make at most ${result.limit} ${options.unit} per ` +
    `minute. Try again in ${seconds} second${seconds === 1 ? "" : "s"} (${retryAt}). ` +
    options.reassurance
  );
}

function writeOptions(surface: string, consume: ConsumeLimit): LimitOptions {
  return {
    surface,
    unit: "write calls",
    consume,
    reassurance: "Read-only tools still work, and no draft or saved order was changed.",
    logKey: "writes_remaining",
  };
}

function readOptions(surface: string, kind: LimitKind, consume: ConsumeLimit): LimitOptions {
  const ai = kind === "ai";
  return {
    surface,
    unit: ai ? "AI-backed searches" : "read calls",
    consume,
    reassurance: ai
      ? "Other read tools still work, and no data was changed."
      : "No data was changed; try again when the minute is over.",
    logKey: ai ? "ai_remaining" : "reads_remaining",
  };
}

function monthlyGateForCurrentRequest(): ((tool: string) => Promise<ToolError | null>) | undefined {
  try {
    return requestContext().monthlyGate;
  } catch {
    return undefined;
  }
}

// Call this before the first side effect of every write tool. A null result means the
// call may continue; anything else is a ready-to-return tool error that tells the model
// when the user can write again.
//
// Write tools call it themselves, after the role and confirmation checks, so a refused or
// unconfirmed call does not spend the write budget. The monthly allowance is charged only
// after this per-minute write limit allows the call, so a write-limit refusal never spends
// monthly quota.
export async function enforceWriteLimit(
  tool: string,
  consume: ConsumeWrite = () => currentUserState().consumeWrite(),
): Promise<ToolError | null> {
  const message = await checkLimit(writeOptions(tool, consume));
  if (message !== null) return toolError(message);

  // No request context means a direct unit test of a handler, not a real request. In a real
  // request installToolGuards supplies this gate, which applies the plan's monthly limit.
  const monthlyGate = monthlyGateForCurrentRequest();
  return monthlyGate ? monthlyGate(tool) : null;
}

// Read tools are limited by the audit guard before their handler runs (see src/audit.ts).
// A semantic search uses the tighter AI window, because each call spends Workers AI credit.
export async function enforceReadLimit(
  tool: string,
  kind: LimitKind = "read",
  consume: ConsumeLimit = () =>
    kind === "ai" ? currentUserState().consumeAi() : currentUserState().consumeRead(),
) {
  const message = await checkLimit(readOptions(tool, kind, consume));
  return message === null ? null : toolError(message);
}

// Non-tool protocol methods (events/*, tasks/*, resources/*, skills/*) answer with a
// JSON-RPC error, not a tool result, so a refused call throws the same message instead of
// returning it. A resolved promise means the method may run. src/protocol-limit.ts calls
// this for every surface that never passes through installToolGuards.
export async function enforceRequestLimit(
  surface: string,
  mode: LimitMode,
  consume: ConsumeLimit,
): Promise<void> {
  const message = await checkLimit(
    mode === "write" ? writeOptions(surface, consume) : readOptions(surface, "read", consume),
  );
  if (message !== null) throw new Error(message);
}
