// A recoverable tool error: the call failed, but the model gets a message that says
// what went wrong and what to try next, instead of the transport throwing.
export function toolError(message: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: message }],
  };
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
