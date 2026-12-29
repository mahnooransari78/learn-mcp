// Task state for the MCP Tasks extension.
//
// Each task is backed by a Cloudflare Workflow instance from step 13. The task ID
// IS the Workflow instance ID (the report_id), so any stateless Worker copy can
// answer for it. Task state is derived from the reports row (durable, outlives the
// Workflow instance) augmented with the live Workflow instance status.
//
// Task statuses mirror the MCP Tasks extension:
//   working    -> Workflow is queued/running/waiting for approval
//   input_required -> Workflow is waiting at the approval gate (waitForEvent)
//   completed  -> Workflow finished (report published or complete)
//   failed     -> Workflow refused/expired/failed/no_data
//   cancelled  -> Workflow was terminated via tasks/cancel, or the person who started it
//                 left the company while the task waited for their answer
//
// A refusal is not automatically a failure: the row's `reason` says why the run stopped,
// and STARTER_REMOVED_REASON is the one reason that means "cancelled" — nothing broke, the
// answer can simply never come.
//
// The reports row is the source of truth for the report-level status. The Workflow
// instance status is a second, independent view that knows whether the run is
// queued, running, waiting, errored or finished even if the row write hasn't landed
// yet.

import type { ReportParams } from "../workflows/params";
import { STARTER_REMOVED_REASON } from "../workflows/approval";
import { SUBSCRIPTION_CANCELLED_REASON } from "../billing/subscription";
import { getReport, type ReportRow } from "../workflows/report-store";
import { MAX_ORDERS } from "../workflows/report-store";
import type { TenantContext } from "../db/tenant";
import type { Identity } from "../tenant";

// How long a task handle remains valid after creation. 24 hours is plenty for a
// report that takes minutes to build, and keeps the task store small.
export const TASK_TTL_MS = 24 * 60 * 60 * 1000;

// Suggested polling interval. 3 seconds balances responsiveness with not hammering
// the server.
export const TASK_POLL_INTERVAL_MS = 3000;

// An input request in the shape the Tasks extension defines for `tasks/get`: the same
// shape as the standalone server-to-client request it stands in for, so a client can hand
// it to its own elicitation UI unchanged and answer it with `tasks/update`. The key the
// request is stored under is the identifier the answer is matched by.
export type InputRequest = {
  method: "elicitation/create";
  params: {
    mode: "form";
    message: string;
    requestedSchema: {
      type: "object";
      properties: Record<string, unknown>;
      required: string[];
    };
  };
};

export interface TaskState {
  taskId: string;
  status: "working" | "input_required" | "completed" | "failed" | "cancelled";
  statusMessage?: string;
  /** ISO 8601 timestamp when the task was created. */
  createdAt: string;
  /** ISO 8601 timestamp when the task was last updated. */
  lastUpdatedAt: string;
  /** Milliseconds until the task handle expires. */
  ttl: number;
  /** Suggested polling interval in milliseconds. */
  pollInterval: number;
  /** Final result, present when status is completed. */
  result?: unknown;
  /** User-safe error, present when status is failed. */
  error?: string;
  /** Input requests, present when status is input_required. */
  inputRequests?: Record<string, InputRequest>;
}

export type WorkflowStatus =
  | "queued"
  | "running"
  | "paused"
  | "errored"
  | "terminated"
  | "complete"
  | "waiting"
  | "waitingForPause"
  | "rollingBack"
  | "unknown";

// Maps a Workflow instance status to an MCP Tasks status.
//
// `reason` is the report row's reason, which is the only durable record of why a run
// stopped; it decides between `failed` and `cancelled` for a refusal.
export function workflowToTaskStatus(
  reportStatus: ReportRow["status"],
  instanceStatus: WorkflowStatus | null,
  reason?: string | null,
): {
  status: TaskState["status"];
  statusMessage?: string;
  error?: string;
} {
  // Finished report statuses take priority: they're recorded in the durable row and
  // outlive the Workflow instance.
  switch (reportStatus) {
    case "published":
    case "complete":
      return { status: "completed" };
    case "no_data":
      return { status: "completed", statusMessage: "No orders were recorded for this year." };
    case "refused":
      // The starter left the company, or the company's subscription was cancelled, while
      // the task waited: the run was stopped on purpose and cannot continue, so the task
      // is cancelled with the reason as its statusMessage. Every other refusal is a failure.
      if (reason === STARTER_REMOVED_REASON || reason === SUBSCRIPTION_CANCELLED_REASON) {
        return { status: "cancelled", statusMessage: reason };
      }
      return { status: "failed", error: "The report was refused." };
    case "expired":
      return { status: "failed", error: "The report expired before it was approved." };
    case "failed":
      return { status: "failed", error: "The background run failed." };
    case "awaiting_confirmation":
      return {
        status: "input_required",
        statusMessage:
          "This report covers more orders than one report can read. Confirm to proceed, or decline to cancel.",
      };
  }

  // Not finished yet. Look at the Workflow instance for the in-progress state.
  switch (instanceStatus) {
    case "waiting":
      // The run is paused at step.waitForEvent waiting for an admin's approval.
      return {
        status: "input_required",
        statusMessage: "Waiting for a company admin to approve the report before it can be published.",
      };
    case "errored":
    case "terminated":
      return { status: "failed", error: "The background run stopped before it finished." };
    case "queued":
    case "running":
    case "paused":
    case "unknown":
    default:
      return {
        status: "working",
        statusMessage: `Report is ${reportStatus}.`,
      };
    case "complete":
      // Instance says complete but row isn't finished yet: still working.
      return { status: "working", statusMessage: "Report run finished; finalizing." };
  }
}

// Builds a TaskState from a report row and optional Workflow instance status.
export async function buildTaskState(
  taskId: string,
  tenantCtx: TenantContext,
  workflow: Workflow<ReportParams>,
  identity: Identity,
): Promise<TaskState | null> {
  const seesWholeCompany = identity.role === "admin";

  let row: ReportRow | null;
  try {
    row = await getReport(tenantCtx, {
      reportId: taskId,
      userId: seesWholeCompany ? null : identity.userId,
    });
  } catch {
    return null;
  }

  if (!row) return null;

  let instanceStatus: WorkflowStatus | null = null;
  try {
    const instance = await workflow.get(taskId);
    const status = await instance.status();
    instanceStatus = status.status as WorkflowStatus;
  } catch {
    // Instance aged out or unknown: the row is still authoritative.
    instanceStatus = null;
  }

  const mapped = workflowToTaskStatus(row.status, instanceStatus, row.reason);
  const now = new Date().toISOString();

  const state: TaskState = {
    taskId: row.report_id,
    status: mapped.status,
    statusMessage: mapped.statusMessage,
    createdAt: row.created_at.toISOString(),
    lastUpdatedAt: row.updated_at.toISOString(),
    ttl: TASK_TTL_MS,
    pollInterval: TASK_POLL_INTERVAL_MS,
    // Only ever set for a failed task: a cancellation carries its reason as a
    // statusMessage instead, so a reader never sees an error on a cancelled run.
    error: mapped.error,
  };

  // The spec's Task has no progress field; statusMessage is where it says a working task
  // describes its progress. The row's counters are absolute values written by the Workflow,
  // so this still reports how far the run got after the instance has aged out. (The old
  // `progress` object was computed but never sent: taskResponse only copies spec fields.)
  if (mapped.status === "working" && row.status === "building") {
    const pages =
      row.pages_done > 0 ? ` (${row.pages_done} page${row.pages_done === 1 ? "" : "s"} read)` : "";
    // progress_step is already a human phrase, e.g. "read 120 of 300 orders".
    state.statusMessage = `Report is building: ${row.progress_step}${pages}.`;
  }

  if (mapped.status === "completed" && row.summary) {
    state.result = {
      report_id: row.report_id,
      year: row.year,
      status: row.status,
      summary: row.summary,
      orders_done: row.orders_done,
      orders_total: row.orders_total,
      approved_by: row.approved_by,
      published_at: row.published_at,
    };
  }

  if (mapped.status === "input_required") {
    // The kind of input request depends on why the run is waiting. Each one is a full
    // elicitation/create request, because that is the shape the Tasks extension requires:
    // a client renders it with its elicitation UI and answers with tasks/update.
    if (row.status === "awaiting_confirmation") {
      state.inputRequests = {
        confirm_report: {
          method: "elicitation/create",
          params: {
            mode: "form",
            message:
              `Report ${row.report_id} covers ${row.orders_total} orders, which exceeds ` +
              `the ${MAX_ORDERS}-order limit for a single report. Confirm to build it ` +
              `anyway, or decline to cancel.`,
            requestedSchema: {
              type: "object",
              properties: {
                confirmed: {
                  type: "boolean",
                  description: "Set true to build the report despite its size, or false to cancel.",
                },
              },
              required: ["confirmed"],
            },
          },
        },
      };
    } else {
      // awaiting_approval: a company admin must approve the finished report.
      state.inputRequests = {
        approve_report: {
          method: "elicitation/create",
          params: {
            mode: "form",
            message: `Report ${row.report_id} is ready to publish. A company admin must approve it first.`,
            requestedSchema: {
              type: "object",
              properties: {
                confirmed: {
                  type: "boolean",
                  description: "Set true to approve and publish the report, or false to decline.",
                },
              },
              required: ["confirmed"],
            },
          },
        },
      };
    }
  }

  return state;
}
