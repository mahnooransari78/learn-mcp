// Shared status types for the queue consumer and the status reader.

export type ImportStatus = "queued" | "running" | "complete" | "queue_failed";
