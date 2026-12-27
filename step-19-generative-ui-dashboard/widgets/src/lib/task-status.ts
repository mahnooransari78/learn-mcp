// The two report tools use different status vocabularies. start_sales_report returns task
// statuses (queued, working, input_required, completed, failed, cancelled), while
// get_report_status returns the report row's own status (building, awaiting_confirmation,
// awaiting_approval, complete, published, refused, expired, no_data). This maps both onto
// the four views the task-status widget renders.

export type TaskStatusValue =
  | "queued"
  | "building"
  | "working"
  | "running"
  | "input_required"
  | "awaiting_confirmation"
  | "awaiting_approval"
  | "complete"
  | "completed"
  | "published"
  | "refused"
  | "queue_failed"
  | "expired"
  | "failed"
  | "cancelled"
  | "no_data";

export type TaskStatusView = "summary" | "progress" | "input" | "stopped";

const SUMMARY_STATUSES = new Set<string>(["completed", "complete", "published"]);
const INPUT_STATUSES = new Set<string>([
  "input_required",
  "awaiting_confirmation",
  "awaiting_approval",
]);
const STOPPED_STATUSES = new Set<string>([
  "failed",
  "cancelled",
  "refused",
  "queue_failed",
  "expired",
  "no_data",
]);

export function taskStatusView(status: string | undefined): TaskStatusView {
  if (status && SUMMARY_STATUSES.has(status)) return "summary";
  if (status && INPUT_STATUSES.has(status)) return "input";
  if (status && STOPPED_STATUSES.has(status)) return "stopped";
  return "progress";
}
