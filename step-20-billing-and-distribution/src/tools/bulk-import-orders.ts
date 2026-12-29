import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import type { ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { confirmableOutput, confirmationTokenSchema, type ConfirmationService } from "../confirmation";
import { requestContext } from "../context";
import type { TenantContext } from "../db/tenant";
import { CsvValidationError, MAX_CSV_BYTES, parseOrderImportCsv } from "../imports/csv";
import { packOrderImportBatches, sendOrderImportBatches } from "../imports/messages";
import { createImport, markQueueFailed } from "../imports/store";
import { type Identity, tenantEnvelope } from "../tenant";
import { widgetUri } from "../ui/widgets";
import type { AppToolConfig } from "./app-tool-config";
import { importStoreFailureMessage, logDatabaseFailure, safeErrorMessage, toolError } from "./errors";
import { enforceWriteLimit } from "./write-limit";

const InputSchema = z.object({
  csv: z
    .string()
    .min(1)
    .max(MAX_CSV_BYTES)
    .describe(
      "CSV text with the header source_ref,customer_email,order_date,product_name,quantity. " +
        "One source_ref is one order; repeat it for extra lines of the same order. " +
        "Dates use YYYY-MM-DD. Maximum 200,000 bytes and 1,000 data rows.",
    ),
  confirmation_token: confirmationTokenSchema,
});

const OutputSchema = z.object({
  import_id: z.string().describe("The import to check later. Keep it."),
  total_rows: z.number().int().describe("CSV data rows accepted for the import."),
  total_orders: z.number().int().describe("Orders the rows group into."),
  batches_queued: z.number().int().describe("Queue messages sent for this import."),
});
const ImportOutputSchema = confirmableOutput(OutputSchema);
const IMPORT_WIDGET = { ui: { resourceUri: widgetUri("task-status") } } as const;

export function registerBulkImportOrders(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  tenantCtx: TenantContext,
  queue: Queue,
  queueName: string,
  scopeChallenge?: ScopeChallengeHandler,
) {
  const config: AppToolConfig<typeof InputSchema, typeof ImportOutputSchema> = {
    title: "Bulk import orders from CSV",
    description:
      "Import many sales orders from CSV text in the background and open the task-status " +
      "widget (MCP Apps) tracking the import. The header must be " +
      "source_ref,customer_email,order_date,product_name,quantity, in any column order. " +
      "Rows sharing a source_ref are lines of one order, so a multi-line order can come " +
      "from a normal spreadsheet export. The tool checks the header and limits, records " +
      "the import for the signed-in company, and queues it in batches of 50 rows. It " +
      "returns an import ID immediately; the orders are written later, and bad rows are " +
      "reported against the import instead of failing the whole file. Call " +
      "get_import_status with the import ID to check progress and failed rows. Company " +
      "admins only. The CSV travels through the conversation, so keep it under the limits.",
    inputSchema: InputSchema,
    outputSchema: ImportOutputSchema,
    annotations: {
      readOnlyHint: false,
      // Additive only: this inserts new orders and their import ledger, and never
      // overwrites or deletes a row. It is still confirmed, because adding up to 1,000
      // orders cannot be undone in one step; `destructiveHint` describes overwriting or
      // deleting, which this tool does not do.
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    _meta: IMPORT_WIDGET,
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "bulk_import_orders",
    config,
    async (input, ctx) => {
      // Bulk changes are an admin action. The consumer checks the role again before
      // every batch, because it may change while the import is running.
      if (identity.role !== "admin") {
        return toolError(
          "Bulk imports are limited to company admins. Ask an admin of this company to run the import.",
        );
      }

      let parsed;
      try {
        parsed = parseOrderImportCsv(input.csv);
      } catch (error) {
        if (error instanceof CsvValidationError) return toolError(error.message);
        throw error;
      }

      // Confirm before anything is recorded or queued. The CSV is bound into the sealed
      // state by its digest, so the person confirms this file and not another one.
      const rowLabel = parsed.totalRows === 1 ? "row" : "rows";
      const orderLabel = parsed.orders.length === 1 ? "order" : "orders";
      const gate = await confirmation.check({
        ctx,
        token: input.confirmation_token,
        action: {
          tool: "bulk_import_orders",
          args: { csv: input.csv },
          summary:
            `Import this CSV into ${identity.orgId}'s orders: ${parsed.totalRows} CSV ` +
            `${rowLabel} forming ${parsed.orders.length} ${orderLabel}. The import is ` +
            "recorded and queued, then runs in the background; bad rows are reported " +
            "against the import instead of failing the whole file.",
          word: "IMPORT",
          wordLabel: "Confirmation word",
        },
      });
      if (!gate.confirmed) return gate.result;

      const limited = await enforceWriteLimit("bulk_import_orders");
      if (limited) return limited;

      const envelope = tenantEnvelope(identity, requestContext().requestId);
      const importId = crypto.randomUUID();

      // Record the import and its row ledger first. If this fails, no message is sent,
      // so there is no background work pointing at a missing import.
      try {
        await createImport(tenantCtx, {
          importId,
          userId: identity.userId,
          totalRows: parsed.totalRows,
          totalOrders: parsed.orders.length,
          orders: parsed.orders,
        });
      } catch (error) {
        logDatabaseFailure("bulk_import_orders.create_import", error);
        return toolError(importStoreFailureMessage(error));
      }

      const messages = packOrderImportBatches(parsed.orders, envelope, importId);

      try {
        await sendOrderImportBatches(queue, messages, queueName);
      } catch (error) {
        // Some batches may already be on the queue. Never claim the whole import
        // failed: record the problem and return the ID so the user can check.
        console.error("Failed to queue an order import", {
          operation: "bulk_import_orders.send",
          error: safeErrorMessage(error),
        });
        try {
          await markQueueFailed(
            tenantCtx,
            importId,
            identity.userId,
            "Some import batches could not be queued.",
          );
        } catch (markError) {
          logDatabaseFailure("bulk_import_orders.mark_queue_failed", markError);
        }
        return toolError(
          `Import ${importId} was recorded, but some batches could not be queued. ` +
            "Any batches that were queued may still run. Keep this import ID and check " +
            "the import later.",
        );
      }

      const batchLabel = messages.length === 1 ? "batch" : "batches";
      return {
        content: [
          {
            type: "text" as const,
            text:
              `Import ${importId} queued: ${parsed.totalRows} CSV ${rowLabel} forming ` +
              `${parsed.orders.length} ${orderLabel}, sent in ${messages.length} ${batchLabel}. ` +
              "The import runs in the background; keep the import ID and call " +
              "get_import_status with it to check progress and see failed rows.",
          },
        ],
        structuredContent: {
          import_id: importId,
          total_rows: parsed.totalRows,
          total_orders: parsed.orders.length,
          batches_queued: messages.length,
        },
        _meta: IMPORT_WIDGET,
      };
    },
  );
}
