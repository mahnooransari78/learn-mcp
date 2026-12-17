// Structured logs and custom traces (step 17, prompt 5).
//
// Two jobs live here so every call site has one safe way to do them:
//
//   1. logToolCall() emits one JSON object per tool call for Workers Logs: which tool,
//      which opaque user and company, which request, how long it took, the result and an
//      error type. It never takes arguments or output, so an email, an order note or a
//      secret cannot reach the log through this path.
//
//   2. withSpan() wraps database, queue, workflow and tool work in a Cloudflare custom
//      span. The tracing object is installed once from src/index.ts (the Worker entry)
//      so that modules also loaded by the Node test runner never import `cloudflare:workers`.
//      With no tracer installed, withSpan() still runs the callback: tracing is extra
//      visibility, never a requirement for the work to happen.

import { safeErrorDetails } from "./tools/errors";

export type ToolCallResult = "ok" | "error" | "confirmation_required" | "rate_limited";

export interface ToolCallEntry {
  tool: string;
  userId: string;
  orgId: string;
  requestId: string;
  durationMs: number;
  result: ToolCallResult;
  errorType: string | null;
}

// The exact shape written to Workers Logs. Keep keys stable: dashboard queries and
// alerts filter on them.
export interface ToolCallLogFields {
  event: "tool_call";
  tool: string;
  user_id: string;
  org_id: string;
  request_id: string;
  duration_ms: number;
  result: ToolCallResult;
  error_type: string | null;
}

function bounded(value: string, max: number): string {
  return value.slice(0, max);
}

function boundedDuration(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs < 0) return 0;
  return Math.min(600_000, Math.round(durationMs));
}

// The error type is an identifier (a Postgres code such as 23505 or a class name such as
// TypeError), never the error message: a message can quote SQL, a row or a URL with a token.
export function safeErrorType(error: unknown): string {
  const details = safeErrorDetails(error);
  return bounded(details.code ?? details.name ?? "unknown_error", 80);
}

// The object builder picks the allowed fields only, so a future caller passing extra
// properties cannot widen what reaches the log.
export function toolCallFields(entry: ToolCallEntry): ToolCallLogFields {
  return {
    event: "tool_call",
    tool: bounded(entry.tool, 64),
    user_id: bounded(entry.userId, 128),
    org_id: bounded(entry.orgId, 128),
    request_id: bounded(entry.requestId, 128),
    duration_ms: boundedDuration(entry.durationMs),
    result: entry.result,
    error_type: entry.errorType === null ? null : bounded(entry.errorType, 80),
  };
}

// One structured log line. Passing an object (not a formatted string) lets Workers Logs
// extract and index each field, so the dashboard can filter on tool, result or user_id.
export function logToolCall(entry: ToolCallEntry): void {
  console.info(toolCallFields(entry));
}

// ---- Custom spans ----------------------------------------------------------------------

export type SpanAttributes = Record<string, string | number | boolean | undefined>;

// The part of Cloudflare's Span this code uses.
export interface SpanLike {
  setAttributes(attributes: Record<string, string | number | boolean>): unknown;
  setStatus(status: { code: "unset" | "ok" | "error"; message?: string }): unknown;
  recordException(exception: { code: string | number; name?: string; message?: string }): void;
}

// The part of Cloudflare's tracing object this code uses. src/index.ts adapts the real
// `tracing` export from `cloudflare:workers` to this shape; tests can install a fake.
export interface TracerLike {
  enterSpan<T>(name: string, callback: (span: SpanLike) => Promise<T>): Promise<T>;
}

let activeTracer: TracerLike | null = null;

export function setTracer(tracer: TracerLike | null): void {
  activeTracer = tracer;
}

function annotate(span: SpanLike | null, attributes: SpanAttributes): void {
  if (!span) return;
  const clean: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value !== undefined) clean[key] = value;
  }
  if (Object.keys(clean).length > 0) span.setAttributes(clean);
}

// Runs `fn` inside a named span, records a safe error type if it throws, and ends the span
// when `fn` settles. Attributes with undefined values are skipped.
export async function withSpan<T>(
  name: string,
  fn: (span: SpanLike | null) => Promise<T> | T,
  attributes?: SpanAttributes,
): Promise<T> {
  const run = async (span: SpanLike | null): Promise<T> => {
    annotate(span, attributes ?? {});
    try {
      const value = await fn(span);
      span?.setStatus({ code: "ok" });
      return value;
    } catch (error) {
      const details = safeErrorDetails(error);
      // Record identifiers only. An Error object would carry its message and stack, which
      // can contain SQL, row values or a token-bearing URL.
      span?.recordException({
        code: details.code ?? details.name ?? "unknown_error",
        ...(details.name ? { name: details.name } : {}),
      });
      span?.setStatus({ code: "error", message: details.name ?? "error" });
      throw error;
    }
  };

  if (!activeTracer) return run(null);

  let pending: Promise<T>;
  try {
    pending = activeTracer.enterSpan(name, (span) => run(span));
  } catch {
    // The tracer failed before running the callback. The operation still has to happen.
    return run(null);
  }
  return pending;
}
