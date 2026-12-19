// The Worker's queue() handler: what happens after bulk_import_orders answers.
//
// One message is one batch of orders for one import. The handler treats the body as
// untrusted input, works out the company's database through the step 7 router, and
// re-checks the starter's membership and role in the auth database BEFORE touching Neon.
// Only then does it call applyOrderImportBatch, which writes inside one tenant
// transaction with row-level security on.
//
// Delivery is at least once. The message is acknowledged only after the transaction
// commits, and the order ids come from the import id + row number, so a repeat delivery
// is a safe no-op.
//
// Which errors retry:
//   * Retried: anything thrown, such as Neon being asleep, a timeout, a connection reset,
//     a deadlock or serialization failure. The writes are idempotent, so trying again is
//     safe. After max_retries the message goes to order-imports-step-18-dlq.
//   * Not retried: a malformed body (it can never become valid), an import that is not
//     this company's, an envelope that names a different user, an import already refused,
//     and bad rows (recorded on the row). These are acknowledged so they do not burn
//     retries. Refusing an import is also final: later messages acknowledge immediately.

import type { TenantRoute } from "../db/router";
import type { Directory, Role } from "../tenant";
import { withSpan } from "../telemetry";
import { logDatabaseFailure } from "../tools/errors";
import { applyOrderImportBatch, refuseOrderImport } from "./apply";
import {
  ORDER_IMPORTS_QUEUE,
  orderImportBatchMessageSchema,
  type OrderImportBatchMessage,
} from "./messages";

export interface ImportQueueDeps {
  // Membership and role, read from the auth database (D1 through Better Auth). Never
  // taken from the message. Tests replace this with a small fake.
  directory: Pick<Directory, "roleOf">;
  // The step 7 tenant router: verified company -> that tenant's Neon connection.
  resolveTenant(orgId: string): Promise<TenantRoute>;
}

export async function handleOrderImportsQueue(
  batch: MessageBatch<unknown>,
  deps: ImportQueueDeps,
): Promise<void> {
  for (const message of batch.messages) {
    const parsed = orderImportBatchMessageSchema.safeParse(message.body);
    if (!parsed.success) {
      // There is no company or import to record a failure against, and retrying cannot
      // fix a body that was never the shape the producer sends. Drop it with a log line.
      console.error("Discarding an order-import message with an invalid shape", {
        operation: "order_import.invalid_message",
        messageId: message.id,
        attempts: message.attempts,
      });
      message.ack();
      continue;
    }

    try {
      await withSpan(
        "queue.consume order-imports",
        async (span) => {
          span?.setAttributes({
            "messaging.system": "cloudflare_queues",
            "messaging.operation": "process",
            "messaging.destination.name": ORDER_IMPORTS_QUEUE,
            "messaging.message.id": message.id,
            "messaging.message.attempts": message.attempts,
          });
          await processMessage(parsed.data, deps);
        },
      );
      message.ack();
    } catch (error) {
      // Transient database or runtime failure, or a bug. Retry rather than lose work: the
      // consumer is idempotent. The runtime applies retry_delay and max_retries, then
      // moves the message to the dead-letter queue.
      logDatabaseFailure("order_import.consume", error);
      message.retry();
    }
  }
}

async function processMessage(
  message: OrderImportBatchMessage,
  deps: ImportQueueDeps,
): Promise<void> {
  const { tenant } = message;

  // The schema already checked these ids' shape. The router needs a real company, and
  // the auth lookup needs a real user; both come only from the verified envelope.
  const route = await deps.resolveTenant(tenant.orgId);
  const ctx = { connectionString: route.connectionString, orgId: tenant.orgId };

  // Re-checked on every message, right before the write. If the starter was removed or
  // demoted after the tool answered, this stops the import instead of trusting the role
  // captured when the request began.
  const role: Role | null = await deps.directory.roleOf(tenant.orgId, tenant.userId);
  if (role !== "admin") {
    const reason =
      role === null
        ? "The user who started this import is no longer a member of this company."
        : "The user who started this import is no longer a company admin. Bulk imports need an admin.";
    const refused = await refuseOrderImport(ctx, message.importId, tenant.userId, reason);
    console.info("Order import refused", {
      operation: "order_import.refused",
      importId: message.importId,
      changed: refused,
    });
    return;
  }

  const outcome = await applyOrderImportBatch(ctx, message);

  if (
    outcome.importStatus === "missing" ||
    outcome.importStatus === "mismatch" ||
    outcome.importStatus === "refused"
  ) {
    // A permanent condition: the import belongs to another company or user, was deleted,
    // or was already refused. Nothing was written, so acknowledge and move on.
    console.info("Order import batch skipped", {
      operation: "order_import.skipped",
      importId: message.importId,
      reason: outcome.importStatus,
    });
    return;
  }

  console.info("Order import batch applied", {
    operation: "order_import.applied",
    importId: message.importId,
    done: outcome.done,
    failed: outcome.failed,
    skipped: outcome.skipped,
    status: outcome.importStatus,
  });
}
