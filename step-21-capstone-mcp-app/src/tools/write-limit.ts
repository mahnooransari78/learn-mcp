import { requestContext } from "../context";
import { safeErrorDetails, toolError, type ToolError } from "./errors";

// Per-minute tool call limits.
//
// The counter is the Cloudflare Workers Rate Limiting binding (src/rate-limit.ts): 120 read
// calls and 20 write calls per minute, per verified company and user. The binding counts per
// Cloudflare location and is approximate. Every limit function takes an injectable consumer
// so tests can supply a fake, and any missing or failing consumer fails closed.

export interface LimitResult {
  allowed: boolean;
  limit: number;
  // The Workers Rate Limiting binding reports only allow/deny, so a live result leaves
  // remaining as null. Fakes may supply a number for tests.
  remaining: number | null;
  retryAfterMs: number;
  retryAt: string;
}

// The function that asks for a decision. A parameter so a test can supply an allowed,
// denied or failing answer without a counter backend.
export type ConsumeLimit = () => Promise<LimitResult>;
export type ConsumeWrite = ConsumeLimit;

// The audit wrapper recognises a refused call by this prefix, so it can record
// `rate_limited` instead of a generic error. Keep the two in sync.
export const RATE_LIMIT_PREFIX = "Rate limit reached:";

export type LimitKind = "read";

// A non-tool protocol method spends the same read budget as tools: resources/read and
// resources/list do not pass through installToolGuards.
export type LimitMode = "read" | "write";

// Default consumer: fail closed. A missing limiter must never mean "unlimited".
export const FAIL_CLOSED_LIMIT: ConsumeLimit = async () => {
  throw new Error("No rate limit consumer is configured.");
};

// Writes read the real consumer from the per-request context, which is built from the
// verified identity and the Worker's READ_LIMIT/WRITE_LIMIT bindings.
const CONTEXT_WRITE_LIMIT: ConsumeWrite = async () => requestContext().rateLimit("write");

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
    // Fail closed: if the limit cannot be verified, the call must not run.
    console.error("Rate limit check failed", {
      operation: `rate_limit.${options.surface}`,
      ...safeErrorDetails(error),
    });
    return "Could not verify the rate limit, so nothing was changed. Try again in a moment.";
  }

  if (result.allowed) {
    // Log the remaining quota as a plain number. The surface name and a count are enough to
    // debug a limit problem, and a log line must never carry a token, an email, a company
    // id or tool content (book lesson 19.10).
    console.info(
      `[rate_limit] ${options.surface}: ${options.logKey}=${result.remaining ?? "unknown"}`,
    );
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
    reassurance: "Read-only tools still work, and nothing was changed.",
    logKey: "writes_remaining",
  };
}

function readOptions(surface: string, consume: ConsumeLimit): LimitOptions {
  return {
    surface,
    unit: "read calls",
    consume,
    reassurance: "No data was changed; try again when the minute is over.",
    logKey: "reads_remaining",
  };
}

// Call this before the first side effect of every write tool. A null result means the
// call may continue; anything else is a ready-to-return tool error that tells the model
// when the user can write again.
//
// Write tools call it themselves, after the role and confirmation checks, so a refused or
// unconfirmed call does not spend the write budget.
export async function enforceWriteLimit(
  tool: string,
  consume: ConsumeWrite = CONTEXT_WRITE_LIMIT,
): Promise<ToolError | null> {
  const message = await checkLimit(writeOptions(tool, consume));
  return message === null ? null : toolError(message);
}

// Read tools are limited by the audit guard before their handler runs (see src/audit.ts).
export async function enforceReadLimit(
  tool: string,
  _kind: LimitKind = "read",
  consume: ConsumeLimit = FAIL_CLOSED_LIMIT,
) {
  const message = await checkLimit(readOptions(tool, consume));
  return message === null ? null : toolError(message);
}

// Non-tool protocol methods (resources/*) answer with a JSON-RPC error, not a tool result,
// so a refused call throws the same message instead of returning it. A resolved promise
// means the method may run. src/protocol-limit.ts calls this for every surface that never
// passes through installToolGuards.
export async function enforceRequestLimit(
  surface: string,
  mode: LimitMode,
  consume: ConsumeLimit,
): Promise<void> {
  const message = await checkLimit(
    mode === "write" ? writeOptions(surface, consume) : readOptions(surface, consume),
  );
  if (message !== null) throw new Error(message);
}
