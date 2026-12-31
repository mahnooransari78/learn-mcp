// The tool-call audit log.
//
// One row per tool handler call: who (the opaque auth user id), which company, which tool,
// when, how long it took, and the result in one word. Arguments and output are never
// recorded, because they can hold a customer's email, a note, a price or a Postgres error
// that quotes a row. The table is append-only for the connector role (SELECT and INSERT
// only).
//
// Writing is best-effort. An audit insert must never turn a successful tool call into an
// error, so a failure is logged with its safe code and swallowed. The table lives in Neon
// behind the same row-level security as every other business table, which is why a missing
// org filter is still harmless.
//
// The guard wraps `server.registerTool` once, before the tools are registered. That keeps
// the audit and the read limit in one place instead of asking every tool author to
// remember them. It also means the guard sees the handler's real result, including the
// `input_required` answer a destructive tool returns at the confirmation gate.

import type { McpServer } from "@modelcontextprotocol/server";
import { requestContext } from "./context";
import { forTenant, type TenantContext } from "./db/tenant";
import type { Identity } from "./tenant";
import { logDatabaseFailure } from "./tools/errors";
import {
  enforceReadLimit,
  FAIL_CLOSED_LIMIT,
  RATE_LIMIT_PREFIX,
  type LimitKind,
  type LimitResult,
} from "./tools/write-limit";
import { logToolCall, safeErrorType, withSpan } from "./telemetry";

// The result in one word. Keep this list in sync with the CHECK in the audit_log table.
export type AuditOutcome = "ok" | "error" | "confirmation_required" | "rate_limited";

export interface AuditEntry {
  tool: string;
  outcome: AuditOutcome;
  durationMs: number;
}

export interface AuditRow {
  org_id: string;
  user_id: string;
  tool_name: string;
  outcome: AuditOutcome;
  duration_ms: number;
}

// What `list_audit_log` returns. No arguments and no output: a manager can answer
// "who called what, and did it work?" without reading business data.
export interface AuditSummary {
  created_at: string;
  user_id: string;
  tool_name: string;
  outcome: AuditOutcome;
  duration_ms: number;
}

// Server-authored values still get a bound, so a future tool name or id cannot make a row
// that exceeds the table's CHECK constraints (and the insert fails for no good reason).
function bounded(value: string, max: number): string {
  return value.slice(0, max);
}

function boundedDuration(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs < 0) return 0;
  return Math.min(600_000, Math.round(durationMs));
}

export function auditRow(
  identity: Pick<Identity, "orgId" | "userId">,
  entry: AuditEntry,
): AuditRow {
  return {
    org_id: bounded(identity.orgId, 128),
    user_id: bounded(identity.userId, 128),
    tool_name: bounded(entry.tool, 64),
    outcome: entry.outcome,
    duration_ms: boundedDuration(entry.durationMs),
  };
}

function firstText(result: unknown): string {
  if (!result || typeof result !== "object") return "";
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content) || content.length === 0) return "";
  const first = content[0] as { type?: unknown; text?: unknown };
  return first?.type === "text" && typeof first.text === "string" ? first.text : "";
}

// Classify a handler result without reading its payload. `input_required` is the
// confirmation gate for clients that can show a form; the two-call fallback answers with
// `structuredContent.confirmation_required` instead, so both shapes mean the same thing.
// A rate-limit refusal is recognised by the shared prefix so the audit says "rate_limited"
// rather than a generic error.
export function summariseCall(result: unknown): { outcome: AuditOutcome } {
  if (result && typeof result === "object") {
    if ((result as { resultType?: unknown }).resultType === "input_required") {
      return { outcome: "confirmation_required" };
    }
    const structured = (result as { structuredContent?: unknown }).structuredContent;
    if (
      structured &&
      typeof structured === "object" &&
      (structured as { confirmation_required?: unknown }).confirmation_required === true
    ) {
      return { outcome: "confirmation_required" };
    }
    if ((result as { isError?: unknown }).isError === true) {
      return {
        outcome: firstText(result).startsWith(RATE_LIMIT_PREFIX) ? "rate_limited" : "error",
      };
    }
  }
  return { outcome: "ok" };
}

// Inserts one row inside the company's transaction. Errors are swallowed after a safe log
// line: an audit outage must not break the tool the person asked for.
export async function recordAudit(ctx: TenantContext, row: AuditRow): Promise<boolean> {
  try {
    await forTenant(ctx, async (client) => {
      await client.query(
        `INSERT INTO public.audit_log
           (org_id, user_id, tool_name, outcome, duration_ms)
         VALUES ($1, $2, $3, $4, $5)`,
        [row.org_id, row.user_id, row.tool_name, row.outcome, row.duration_ms],
      );
    });
    return true;
  } catch (error) {
    // The migration may not have run yet. Say so without quoting SQL or a row value.
    logDatabaseFailure("audit.record", error);
    return false;
  }
}

// The verified request, when there is one. A tool handler driven directly by a unit test
// has no request context; there is then nobody to audit or log, so the call is skipped
// rather than inventing a user or a company.
function currentCall() {
  try {
    return requestContext();
  } catch {
    return null;
  }
}

// Queues the write behind the response when the runtime offers `waitUntil`, so the tool
// answers at once. A Node test has no `waitUntil`; there the promise runs beside the call,
// and the dedicated audit test awaits `recordAudit` directly.
//
// The same entry produces the structured Workers Log line. `error` is set only when the
// handler threw; a recoverable tool error (`isError: true`) is logged with the type
// "tool_error", because its message is written for the model and is already in the result.
export function auditToolCall(ctx: TenantContext, entry: AuditEntry, error?: unknown): void {
  const context = currentCall();
  if (!context) return;

  const row = auditRow(context.identity, entry);
  const work = recordAudit(ctx, row);
  if (context.waitUntil) context.waitUntil(work);
  else void work;

  logToolCall({
    tool: entry.tool,
    userId: context.identity.userId,
    orgId: context.identity.orgId,
    requestId: context.requestId,
    durationMs: entry.durationMs,
    result: entry.outcome,
    errorType:
      error !== undefined
        ? safeErrorType(error)
        : entry.outcome === "error"
          ? "tool_error"
          : null,
  });
}

export async function listAuditRows(
  ctx: TenantContext,
  limit: number,
): Promise<AuditSummary[]> {
  return forTenant(ctx, async (client) => {
    const result = await client.query<{
      created_at: Date | string;
      user_id: string;
      tool_name: string;
      outcome: AuditOutcome;
      duration_ms: number;
    }>(
      `SELECT created_at, user_id, tool_name, outcome, duration_ms
       FROM public.audit_log
       WHERE org_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT $2`,
      [ctx.orgId, limit],
    );

    return result.rows.map((row) => ({
      created_at: (typeof row.created_at === "string" ? new Date(row.created_at) : row.created_at).toISOString(),
      user_id: row.user_id,
      tool_name: row.tool_name,
      outcome: row.outcome,
      duration_ms: row.duration_ms,
    }));
  });
}

type ToolConfigLike = {
  annotations?: { readOnlyHint?: boolean };
};

type ToolHandlerLike = (...args: unknown[]) => unknown;

type RegisterToolLike = (
  name: string,
  config: ToolConfigLike,
  handler: ToolHandlerLike,
) => unknown;

// The read counter a tool spends. Injectable so a test can answer without a counter
// backend; the default fails closed.
export type ToolLimitConsumer = (kind: LimitKind) => Promise<LimitResult>;

// Installs the per-user read limit and the audit wrapper on every tool registered after
// this call. Read tools check their per-minute window before the handler runs. Write tools
// keep their own `enforceWriteLimit` call inside the handler after role and confirmation
// checks.
export function installToolGuards(
  server: McpServer,
  ctx: TenantContext,
  consume: ToolLimitConsumer = FAIL_CLOSED_LIMIT,
): void {
  const target = server as unknown as { registerTool: RegisterToolLike };
  const original = target.registerTool.bind(server);

  target.registerTool = ((name, config, handler) => {
    const limitKind: LimitKind | null = config.annotations?.readOnlyHint === true ? "read" : null;

    const guarded: ToolHandlerLike = async (...args) => {
      const started = Date.now();
      // One span around every tool call. Database, queue and workflow spans created inside
      // the handler become its children, so a trace shows what one tool call waited on.
      return withSpan(
        `mcp.tool ${name}`,
        async (span) => {
          const context = currentCall();
          span?.setAttributes({
            "mcp.tool.name": name.slice(0, 64),
            "org.id": ctx.orgId.slice(0, 128),
            ...(context
              ? {
                  "user.id": context.identity.userId.slice(0, 128),
                  "request.id": context.requestId.slice(0, 128),
                }
              : {}),
          });

          if (limitKind) {
            const limited = await enforceReadLimit(name, limitKind, () => consume(limitKind));
            if (limited) {
              span?.setAttributes({ "mcp.result": "rate_limited" });
              auditToolCall(ctx, {
                tool: name,
                outcome: "rate_limited",
                durationMs: Date.now() - started,
              });
              return limited;
            }
          }

          try {
            const result = await handler(...args);
            const summary = summariseCall(result);
            span?.setAttributes({ "mcp.result": summary.outcome });
            auditToolCall(ctx, {
              tool: name,
              ...summary,
              durationMs: Date.now() - started,
            });
            return result;
          } catch (error) {
            span?.setAttributes({ "mcp.result": "error" });
            auditToolCall(
              ctx,
              {
                tool: name,
                outcome: "error",
                durationMs: Date.now() - started,
              },
              error,
            );
            throw error;
          }
        },
      );
    };

    return original(name, config, guarded);
  }) as RegisterToolLike;
}
