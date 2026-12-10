// A recoverable tool error: the call failed, but the model gets a message that says
// what went wrong and what to try next, instead of the transport throwing.
export function toolError(message: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: message }],
  };
}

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

// Postgres errors can carry `detail`, `where` and `parameters`, which may contain the very
// rows the tool was not allowed to see. Log only the operation and the safe error
// code/constraint, never the error object and never a row value (book lesson 19.10).
export function logDatabaseFailure(operation: string, error: unknown): void {
  const details = error as { code?: unknown; constraint?: unknown };
  console.error("Database operation failed", {
    operation,
    code: typeof details?.code === "string" ? details.code : undefined,
    constraint: typeof details?.constraint === "string" ? details.constraint : undefined,
  });
}

// A Durable Object call can fail for storage or transport reasons. Log only the
// operation and the error message, never a draft or a user id.
export function logDurableObjectFailure(operation: string, error: unknown): void {
  console.error("Durable Object operation failed", {
    operation,
    message: error instanceof Error ? error.message : "unknown error",
  });
}
