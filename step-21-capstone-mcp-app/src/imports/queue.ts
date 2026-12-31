// The Worker's queue() handler: what happens after start_stock_import answers.
//
// One message is one chunk of CSV rows for one import. The handler treats the body as
// untrusted input, works out the company's database through the tenant router, and re-checks
// the starter's membership and role in the auth database BEFORE touching Neon. Only then
// does it call applyStockImportBatch, which writes inside one tenant transaction with
// row-level security on.
//
// Delivery is at least once. The message is acknowledged only after the transaction commits,
// and each row's outcome is recorded in import_rows keyed by (org_id, import_id,
// row_number), so a repeated delivery is a safe no-op.
//
// Which errors retry:
//   * Retried: anything thrown, such as Neon being asleep, a timeout, a connection reset,
//     a deadlock or serialization failure. The writes are idempotent, so trying again is
//     safe. After max_retries the message goes to stock-imports-step-21-dlq.
//   * Not retried: a malformed body (it can never become valid), an import that is not this
//     company's or user's, a message claiming a different kind, a starter whose membership
//     or role was revoked (recorded as failed rows), and bad rows (recorded on the row).
//     These are acknowledged so they do not burn retries.

import type { TenantRoute } from "../db/router";
import type { Directory, Role } from "../tenant";
import { withSpan } from "../telemetry";
import { logDatabaseFailure } from "../tools/errors";
import { applyStockImportBatch, failStockImportBatch } from "./apply";
import {
  stockImportBatchMessageSchema,
  type StockImportBatchMessage,
} from "./messages";

export interface StockImportQueueDeps {
  // Membership and role, read from the auth database (D1 through Better Auth). Never taken
  // from the message. Tests replace this with a small fake.
  directory: Pick<Directory, "roleOf">;
  // The tenant router: verified company -> that tenant's Neon connection.
  resolveTenant(orgId: string): Promise<TenantRoute>;
}

function roleRefusal(message: StockImportBatchMessage, role: Role | null): string | null {
  if (role === null) {
    return "The user who started this import is no longer a member of this company.";
  }
  if (message.importKind === "supplier_price_list" && role !== "manager") {
    return "The user who started this import is no longer a company manager. Supplier price-list imports need a manager.";
  }
  return null;
}

export async function handleStockImportsQueue(
  batch: MessageBatch<unknown>,
  deps: StockImportQueueDeps,
): Promise<void> {
  for (const message of batch.messages) {
    const parsed = stockImportBatchMessageSchema.safeParse(message.body);
    if (!parsed.success) {
      // There is no company or import to record a failure against, and retrying cannot fix
      // a body that was never the shape the producer sends. Drop it with a log line.
      console.error("Discarding a stock-import message with an invalid shape", {
        operation: "stock_import.invalid_message",
        messageId: message.id,
        attempts: message.attempts,
      });
      message.ack();
      continue;
    }

    try {
      // One custom span per message; the database transaction inside it becomes a child
      // span, so a trace shows one queue message and the single tenant transaction it ran.
      await withSpan(
        "queue.stock_import.process",
        () => processMessage(parsed.data, deps),
        {
          "org.id": parsed.data.tenant.orgId.slice(0, 128),
          "import.kind": parsed.data.importKind,
          "import.id": parsed.data.importId.slice(0, 128),
        },
      );
      message.ack();
    } catch (error) {
      // Transient database or runtime failure, or a bug. Retry rather than lose work: the
      // consumer is idempotent. The runtime applies retry_delay and max_retries, then
      // moves the message to the dead-letter queue. Log only the safe error identifiers,
      // never a row value or the error message.
      logDatabaseFailure("stock_import.consume", error);
      message.retry();
    }
  }
}

async function processMessage(
  message: StockImportBatchMessage,
  deps: StockImportQueueDeps,
): Promise<void> {
  const { tenant } = message;

  // The schema already checked these ids' shape. The router needs a real company, and the
  // auth lookup needs a real user; both come only from the verified envelope.
  const route = await deps.resolveTenant(tenant.orgId);
  const ctx = { connectionString: route.connectionString, orgId: tenant.orgId };

  // Re-checked on every message, right before the write. If the starter was removed or
  // demoted after the tool answered, this records the rows as failed instead of trusting
  // the role captured when the request began.
  const role: Role | null = await deps.directory.roleOf(tenant.orgId, tenant.userId);
  const refusal = roleRefusal(message, role);
  if (refusal) {
    const outcome = await failStockImportBatch(ctx, message, refusal);
    console.info("Stock import refused", {
      operation: "stock_import.refused",
      importId: message.importId,
      reason: outcome.importStatus,
      failed: outcome.failed,
    });
    return;
  }

  const outcome = await applyStockImportBatch(ctx, message);

  if (outcome.importStatus === "missing" || outcome.importStatus === "mismatch") {
    // A permanent condition: the import belongs to another company or user, was deleted,
    // or the message claims another kind. Nothing was written, so acknowledge and move on.
    console.info("Stock import batch skipped", {
      operation: "stock_import.skipped",
      importId: message.importId,
      reason: outcome.importStatus,
    });
    return;
  }

  console.info("Stock import batch applied", {
    operation: "stock_import.applied",
    importId: message.importId,
    applied: outcome.applied,
    failed: outcome.failed,
    skipped: outcome.skipped,
    status: outcome.importStatus,
  });
}
