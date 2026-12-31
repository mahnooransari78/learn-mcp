import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The observability contract for background work.
//
// Structured logs and custom spans are only useful if they stay safe and consistent as the
// Queue consumer and the Workflow change. These tests read the source and fail when:
//   1. the Queue consumer stops wrapping a message in a custom span,
//   2. the Queue consumer logs a raw error message or an error object,
//   3. the Workflow logs a raw error message instead of safeErrorMessage,
//   4. tool calls, tenant transactions or the Worker tracer hook are removed.

const root = dirname(fileURLToPath(import.meta.url));
const read = (path: string) => readFileSync(join(root, "..", path), "utf8");

const queueSource = read("src/imports/queue.ts");
const workflowSource = read("src/workflows/purchase-order-approval.ts");
const auditSource = read("src/audit.ts");
const tenantSource = read("src/db/tenant.ts");
const indexSource = read("src/index.ts");

test("the Queue consumer wraps each message in a custom span with bounded ids", () => {
  assert.match(queueSource, /withSpan\(\s*"queue\.stock_import\.process"/);
  assert.match(queueSource, /"org\.id": parsed\.data\.tenant\.orgId\.slice\(0, 128\)/);
  assert.match(queueSource, /"import\.kind": parsed\.data\.importKind/);
  assert.match(queueSource, /"import\.id": parsed\.data\.importId\.slice\(0, 128\)/);
  assert.match(queueSource, /logDatabaseFailure\("stock_import\.consume", error\)/);
});

test("the Queue consumer emits structured operation logs without raw errors", () => {
  for (const operation of [
    "stock_import.invalid_message",
    "stock_import.refused",
    "stock_import.skipped",
    "stock_import.applied",
  ]) {
    assert.match(
      queueSource,
      new RegExp(`operation: "${operation}"`),
      `missing structured log operation ${operation}`,
    );
  }
  assert.doesNotMatch(
    queueSource,
    /console\.(?:error|warn|info|log)\([^)]*error\.message/,
    "the queue consumer must not log a raw error message",
  );
  assert.doesNotMatch(
    queueSource,
    /console\.(?:error|warn|info|log)\([^)]*,\s*error\s*\)/,
    "the queue consumer must not log the raw error object",
  );
});

test("the Workflow uses safe error messages in every log line", () => {
  assert.match(workflowSource, /import \{ safeErrorMessage \} from "\.\.\/tools\/errors"/);
  assert.match(workflowSource, /message: safeErrorMessage\(error\)/);
  assert.doesNotMatch(
    workflowSource,
    /error instanceof Error \? error\.message/,
    "the Workflow must not log error.message directly",
  );
  assert.doesNotMatch(
    workflowSource,
    /message:\s*error\.message/,
    "the Workflow must not log error.message directly",
  );
  for (const operation of [
    "purchase_order.workflow.approval_wait",
    "purchase_order.workflow.invalid_approval",
    "purchase_order.workflow.approval_refused",
    "purchase_order.workflow.delivery_wait",
    "purchase_order.workflow.invalid_delivery",
    "purchase_order.workflow.reminder_refused",
    "purchase_order.workflow",
  ]) {
    assert.match(
      workflowSource,
      new RegExp(`operation: "${operation.replaceAll(".", "\\.")}"`),
      `missing Workflow log operation ${operation}`,
    );
  }
});

test("tool calls, tenant transactions and the Worker tracer hook stay wired", () => {
  assert.match(auditSource, /withSpan\(\s*`mcp\.tool \$\{name\}`/);
  assert.match(auditSource, /logToolCall\(\{/);
  assert.match(tenantSource, /withSpan\(\s*"db\.transaction"/);
  assert.match(indexSource, /setTracer\(spanAdapter\)/);
  assert.match(indexSource, /tracing\.enterSpan\(name/);
});
