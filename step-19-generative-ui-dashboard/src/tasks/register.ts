// MCP Tasks extension registration.
//
// The Tasks extension lets clients start long-running work and poll for results
// using standard MCP methods (tasks/get, tasks/update, tasks/cancel) instead of
// custom per-server tools. The work itself runs on the Cloudflare Workflow from
// step 13; Tasks is just the protocol face for it.
//
// A task ID is a Workflow instance ID (the report_id), so any stateless Worker
// copy can answer tasks/get for it. Every operation verifies ownership against the
// caller's verified company and user — a task ID from another company is refused.

import {
  CLIENT_CAPABILITIES_META_KEY,
  type McpServer,
  type ServerCapabilities,
  type ServerContext,
} from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { TenantContext } from "../db/tenant";
import type { Identity } from "../tenant";
import type { ReportParams } from "../workflows/params";
import { getReport, markReportStopped } from "../workflows/report-store";
import {
  buildTaskState,
  type TaskState,
  TASK_TTL_MS,
  TASK_POLL_INTERVAL_MS,
} from "./store";
import {
  REPORT_APPROVAL_EVENT,
  REPORT_CONFIRM_EVENT,
} from "../workflows/approval";
import { safeErrorMessage } from "../tools/errors";

// The extension identifier advertised in server/discover capabilities and checked
// in client request _meta envelopes.
export const TASKS_EXTENSION = "io.modelcontextprotocol/tasks";

// JSON-RPC schemas for the Tasks extension methods.
const GetTaskParams = z.object({
  taskId: z.string().describe("The task handle returned when the task was started."),
});

const UpdateTaskParams = z.object({
  taskId: z.string().describe("The task handle to update."),
  // Optional here because the 2026-07-28 transport lifts top-level `inputResponses`
  // out of params before the handler runs, exposing it as ctx.mcpReq.inputResponses.
  // The handler reads either place.
  inputResponses: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Responses to outstanding input requests, keyed by request identifier."),
});

const CancelTaskParams = z.object({
  taskId: z.string().describe("The task handle to cancel."),
});

// Whether the client request declared the Tasks extension capability.
// `ctx.mcpReq` is only set when served through the Cloudflare MCP handler
// (workerd). Node tests call tools directly without it, in which case the
// client cannot support Tasks and the tool returns its plain result.
export function clientSupportsTasks(ctx: ServerContext): boolean {
  // The envelope is keyed by the reserved `_meta` names themselves, so the client's
  // capabilities live under the full io.modelcontextprotocol/clientCapabilities key
  // (the same shape clientSupportsEvents reads).
  const envelope = ctx.mcpReq?.envelope as Record<string, unknown> | undefined;
  const capabilities = envelope?.[CLIENT_CAPABILITIES_META_KEY] as
    | { extensions?: Record<string, unknown> }
    | undefined;
  return Boolean(capabilities?.extensions?.[TASKS_EXTENSION]);
}

// The JSON-RPC code reported when a task's background run stopped. JSON-RPC has no code
// for "the job failed", so this is the standard internal-error code for a failure inside
// the server; the user-safe reason travels in `message`.
const TASK_FAILED_CODE = -32603;

// Builds a success response for tasks/get.
//
// The field names and the shape are the spec's Task: createdAt and lastUpdatedAt are
// required (a client applies the TTL backstop from them), ttlMs/pollIntervalMs are the
// polling hints, and a failed task carries a JSON-RPC error object rather than a bare
// string. error belongs to the failed variant only, so it is never sent on another status.
function taskResponse(task: TaskState) {
  return {
    taskId: task.taskId,
    status: task.status,
    ...(task.statusMessage !== undefined ? { statusMessage: task.statusMessage } : {}),
    createdAt: task.createdAt,
    lastUpdatedAt: task.lastUpdatedAt,
    ...(task.ttl !== undefined ? { ttlMs: task.ttl } : {}),
    ...(task.pollInterval !== undefined ? { pollIntervalMs: task.pollInterval } : {}),
    ...(task.result !== undefined ? { result: task.result } : {}),
    ...(task.status === "failed" && task.error !== undefined
      ? { error: { code: TASK_FAILED_CODE, message: task.error } }
      : {}),
    ...(task.inputRequests !== undefined ? { inputRequests: task.inputRequests } : {}),
  };
}

// Whether answering one of a task's outstanding input requests is allowed by the caller's
// CURRENT company role. Publishing a report is an admin action: the admin:members scope is
// checked at the transport, this check is the database role, and the Workflow re-checks the
// role again at publish time. A non-outstanding key is ignored by the caller, so this runs
// only over the requests that are actually being answered.
export function taskInputRoleRefusal(
  identity: Pick<Identity, "role">,
  answered: readonly string[],
): string | undefined {
  if (answered.includes("approve_report") && identity.role !== "admin") {
    return "Only a company admin can approve a report.";
  }
  return undefined;
}

// Delivers an input response to the waiting Workflow instance. The user ID comes from the
// verified access token (server-side), never from client input, so it cannot be forged.
// The Workflow re-checks that the user is the starter and is still a member when the
// answer arrives, and records the outcome in the report row: a starter who has left the
// company ends the run refused with STARTER_REMOVED_REASON, which tasks/get reports as a
// cancelled task.
async function deliverInputResponse(
  workflow: Workflow<ReportParams>,
  taskId: string,
  requestKey: string,
  response: unknown,
  identity: Identity,
): Promise<void> {
  let confirmed: boolean | undefined;

  if (response && typeof response === "object" && "confirmed" in response) {
    const confirmedValue = (response as { confirmed?: unknown }).confirmed;
    if (typeof confirmedValue === "boolean") {
      confirmed = confirmedValue;
    }
  }

  if (typeof confirmed !== "boolean") {
    throw new Error(`The ${requestKey} response must include a confirmed boolean.`);
  }

  // The user ID comes from the verified token, never from the client. The Workflow checks
  // that this user is the starter and is still a member of the company.
  const userId = identity.userId;
  const eventType =
    requestKey === "confirm_report" ? REPORT_CONFIRM_EVENT : REPORT_APPROVAL_EVENT;
  const payload =
    requestKey === "confirm_report"
      ? { confirmerId: userId, confirmed }
      : { approverId: userId };

  try {
    const instance = await workflow.get(taskId);
    await instance.sendEvent({
      type: eventType,
      payload,
    });
  } catch (error) {
    console.error("Failed to deliver task input event", {
      operation: "tasks/update.send_event",
      taskId,
      eventType,
      error: safeErrorMessage(error),
    });
    throw new Error(
      "The response could not be delivered to the report run. It may have expired.",
    );
  }
}

// Registers the Tasks extension on the MCP server.
//
// `server.server` is the underlying low-level Server instance, which lets us
// register custom request methods (tasks/get, tasks/update, tasks/cancel) that
// McpServer doesn't know about natively.
export function registerTasks(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  workflow: Workflow<ReportParams>,
): void {
  const mcpServer = server.server;

  // Advertise the Tasks extension so clients know they can poll tasks instead of
  // using custom status tools.
  mcpServer.registerCapabilities({
    extensions: {
      [TASKS_EXTENSION]: {},
    },
  } as unknown as ServerCapabilities);

  // tasks/get: return the current task state. Maps Workflow instance status to
  // MCP Tasks status. Verifies the task belongs to the caller's company.
  mcpServer.setRequestHandler(
    "tasks/get",
    { params: GetTaskParams },
    async (params, ctx) => {
      if (!clientSupportsTasks(ctx)) {
        throw new Error("Tasks extension not supported by this client.");
      }

      const task = await buildTaskState(params.taskId, tenantCtx, workflow, identity);
      if (!task) {
        throw new Error(`No task with ID ${params.taskId} belongs to this company.`);
      }

      return taskResponse(task);
    },
  );

  // tasks/update: fulfill an input request (confirmation for large reports, or approval
  // for finished reports). Delivers the event to the waiting Workflow instance. The
  // Workflow re-checks the responder when the answer arrives: an answer from anyone but
  // the starter is refused (the task fails), while a starter who has since left the
  // company stops the run with STARTER_REMOVED_REASON and tasks/get then reports the task
  // as cancelled with that reason as its statusMessage.
  mcpServer.setRequestHandler(
    "tasks/update",
    { params: UpdateTaskParams },
    async (params, ctx) => {
      if (!clientSupportsTasks(ctx)) {
        throw new Error("Tasks extension not supported by this client.");
      }

      // Verify the task exists and belongs to this company before doing anything.
      const task = await buildTaskState(params.taskId, tenantCtx, workflow, identity);
      if (!task) {
        throw new Error(`No task with ID ${params.taskId} belongs to this company.`);
      }

      if (task.status !== "input_required") {
        throw new Error(
          `Task ${params.taskId} is not waiting for input (status: ${task.status}).`,
        );
      }

      // Answer only the requests this task is actually waiting for. The spec says to
      // ignore responses for a key that is not currently outstanding — never issued,
      // already answered, or superseded — so a stray key is skipped instead of failing
      // the whole call. Several requests can be outstanding at once in general; this
      // server parks a task on one gate at a time, so the loop normally delivers once.
      // Prefer params for direct callers and older transports; on 2026-07-28 the SDK
      // lifts `inputResponses` into ctx.mcpReq, so read it there when absent.
      const responses =
        params.inputResponses ??
        (ctx.mcpReq?.inputResponses as Record<string, unknown> | undefined);
      if (!responses) {
        throw new Error("tasks/update requires inputResponses keyed by request identifier.");
      }
      const outstanding = Object.keys(task.inputRequests ?? {});
      const answered = outstanding.filter((requestKey) => requestKey in responses);

      // Approval publishes a report for the whole company, so it is an admin action. The
      // protocol resolver also requires the admin:members scope; this role check uses the
      // current membership from the database and refuses before any event is sent. The
      // Workflow checks the approver's role once more at publish time.
      const roleRefusal = taskInputRoleRefusal(identity, answered);
      if (roleRefusal) {
        throw new Error(roleRefusal);
      }

      for (const requestKey of answered) {
        await deliverInputResponse(
          workflow,
          params.taskId,
          requestKey,
          responses[requestKey],
          identity,
        );
      }

      return {};
    },
  );

  // tasks/cancel: terminate the Workflow instance and mark the report stopped.
  // Cancellation is cooperative: we acknowledge it, but the run may still reach a
  // non-cancelled terminal state if it was already past the point of no return.
  mcpServer.setRequestHandler(
    "tasks/cancel",
    { params: CancelTaskParams },
    async (params, ctx) => {
      if (!clientSupportsTasks(ctx)) {
        throw new Error("Tasks extension not supported by this client.");
      }

      // Verify ownership before terminating.
      const task = await buildTaskState(params.taskId, tenantCtx, workflow, identity);
      if (!task) {
        throw new Error(`No task with ID ${params.taskId} belongs to this company.`);
      }

      if (
        task.status === "completed" ||
        task.status === "failed" ||
        task.status === "cancelled"
      ) {
        throw new Error(
          `Task ${params.taskId} is already ${task.status} and cannot be cancelled.`,
        );
      }

      // Terminate the Workflow instance. The instance may already be finished, in
      // which case terminate is a no-op.
      try {
        const instance = await workflow.get(params.taskId);
        await instance.terminate();
      } catch (error) {
        // Instance may have aged out or already terminated. That's fine — the
        // report row is the durable record and already reflects the final state.
        console.warn("Workflow instance already gone when cancelling task", {
          operation: "tasks/cancel.terminate",
          taskId: params.taskId,
          error: safeErrorMessage(error),
        });
      }

      // Mark the report as stopped so status reads reflect cancellation.
      try {
        const seesWholeCompany = identity.role === "admin";
        const row = await getReport(tenantCtx, {
          reportId: params.taskId,
          userId: seesWholeCompany ? null : identity.userId,
        });
        if (row) {
          await markReportStopped(tenantCtx, {
            reportId: params.taskId,
            userId: row.user_id,
            year: row.year ?? null,
            status: "refused",
            reason: "The task was cancelled by the caller.",
          });
        }
      } catch (error) {
        console.error("Failed to mark report as cancelled", {
          operation: "tasks/cancel.mark_stopped",
          taskId: params.taskId,
          error: safeErrorMessage(error),
        });
      }

      return {};
    },
  );
}
