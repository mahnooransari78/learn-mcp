// A recoverable tool error: the call failed, but the model gets a message that says
// what went wrong and what to try next, instead of the transport throwing.
export function toolError(message: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: message }],
  };
}

// Used when KV itself fails (not when a note is simply missing). The detail goes to the
// Worker's logs, not to the model: it is not useful to the model and may be internal.
export function storageUnavailable(operation: string, error: unknown) {
  console.error(`Notes storage failed during ${operation}:`, error);
  return toolError(
    "The notes storage is temporarily unavailable. Try the same call again in a moment. " +
      "If it keeps failing, use list_notes to check the current state before retrying a change.",
  );
}
