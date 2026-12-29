// A recoverable tool error: the call failed, but the model gets a message that says
// what went wrong and what to try next, instead of the transport throwing.
export function toolError(message: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: message }],
  };
}

export type ToolError = ReturnType<typeof toolError>;

// The producer writes into tables added by migration 0012. If the Worker is pointed at a
// database that has not run it, Postgres answers 42P01 (undefined table), 42703 (undefined
// column) or 3F000 (undefined schema). "Try again" is useless there, so say what to do
// instead. The message never includes the relation name or any SQL detail.
export function importStoreFailureMessage(error: unknown): string {
  if (isMissingSchemaError(error)) {
    return (
      "The import database is missing part of the step 12 schema. Nothing was queued. " +
      "Run the database migrations (`npm run migrate`) and try again."
    );
  }
  return (
    "The CSV is valid, but the import could not be recorded. Nothing was queued. " +
    "Try again in a moment."
  );
}

// The same three codes mean migration 0013 has not run on this branch. Without the reports
// table nothing can be started, so name the migration instead of blaming the user.
export function reportStoreFailureMessage(error: unknown): string {
  if (isMissingSchemaError(error)) {
    return (
      "The reports database is missing part of the step 13 schema. No report was started. " +
      "Run the database migrations (`npm run migrate`) and try again."
    );
  }
  return "The report could not be recorded, so it was not started. Try again in a moment.";
}

function isMissingSchemaError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return code === "42P01" || code === "42703" || code === "3F000";
}

// The only error parts a log line may carry. `message` is deliberately absent: a Postgres
// error can quote a row or the SQL, a fetch error can quote a URL with a token, and a
// provider error can echo its request. `name` is a class name ("TypeError"), `code` and
// `constraint` are database identifiers; none of them contain customer data.
export interface SafeErrorDetails {
  name?: string;
  code?: string;
  constraint?: string;
}

function safeString(value: unknown, max: number): string | undefined {
  return typeof value === "string" ? value.slice(0, max) : undefined;
}

export function safeErrorDetails(error: unknown): SafeErrorDetails {
  if (!error || typeof error !== "object") return {};
  const record = error as { name?: unknown; code?: unknown; constraint?: unknown };
  return {
    name: safeString(record.name, 80),
    code: safeString(record.code, 64),
    constraint: safeString(record.constraint, 128),
  };
}

// Some logs (a Workflow step, a Queue consumer, a Durable Object alarm) have no other
// diagnostic than the message, so `safeErrorDetails` is too little. This keeps the message
// but strips anything that looks like a credential before it reaches the log, and bounds
// the length so a hostile record cannot flood the log. It is a safety net, not a licence to
// log request bodies: callers still log around the message, never the arguments.
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  // Connection strings: keep the scheme and host, drop the user and password.
  [/(postgres(?:ql)?:\/\/)[^\s/@]+@/gi, "$1[redacted]@"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]"],
  // Stripe signing and API secrets, and Neon credentials.
  [/\bwhsec_[A-Za-z0-9]+/g, "whsec_[redacted]"],
  [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]+/g, "[redacted_stripe_key]"],
  [/\bnpg_[A-Za-z0-9]+/g, "npg_[redacted]"],
  // PEM private keys, in one line or many.
  [/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, "[redacted_private_key]"],
  // Query and key/value pairs that name a credential.
  [/([?&](?:token|secret|key|password|api[_-]?key|access[_-]?token)=)[^&\s]+/gi, "$1[redacted]"],
  [/\b(password|secret|token|api[_-]?key|client[_-]?secret)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]"],
];

export function redactSecrets(text: string): string {
  let output = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) output = output.replace(pattern, replacement);
  return output.length > 300 ? `${output.slice(0, 300)}...` : output;
}

// The redacted, bounded message of an error, for log lines that need one.
export function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return redactSecrets(message) || "unknown error";
}

// Postgres errors can carry `detail`, `where` and `parameters`, which may contain the very
// rows the tool was not allowed to see. Log only the operation and the safe error
// code/constraint, never the error object and never a row value (book lesson 19.10).
export function logDatabaseFailure(operation: string, error: unknown): void {
  const details = safeErrorDetails(error);
  console.error("Database operation failed", {
    operation,
    code: details.code,
    constraint: details.constraint,
  });
}

// A Durable Object call can fail for storage or transport reasons. Log only the operation
// and safe identifiers, never a draft, a user id or a raw message.
export function logDurableObjectFailure(operation: string, error: unknown): void {
  console.error("Durable Object operation failed", {
    operation,
    ...safeErrorDetails(error),
  });
}
