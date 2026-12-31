import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import {
  CONFIRMATION_WORD_TOOL_NOTE,
  confirmableOutput,
  confirmationTokenSchema,
  confirmationWordSchema,
  type ConfirmationService,
} from "../confirmation";
import { requestContext } from "../context";
import type { TenantContext } from "../db/tenant";
import {
  CsvValidationError,
  IMPORT_KINDS,
  MAX_CSV_BYTES,
  MAX_FILE_NAME_LENGTH,
  parseStockImportCsv,
} from "../imports/csv";
import {
  packStockImportBatches,
  sendStockImportBatches,
  stockImportBatchMessage,
} from "../imports/messages";
import { getImportStatus } from "../imports/status";
import {
  createImport,
  getImportResumeState,
  markBatchesSent,
  markQueueFailed,
  markResumed,
} from "../imports/store";
import { cursorSchema, idSchema } from "../inventory/schemas";
import { tenantEnvelope, type Identity } from "../tenant";
import { UNTRUSTED_INLINE_NOTICE, untrustedInline } from "../untrusted";
import { importStoreFailureMessage, logDatabaseFailure, toolError } from "./errors";
import { inventoryFailure, managerOnly } from "./inventory-helpers";
import { enforceWriteLimit } from "./write-limit";

const ImportKindSchema = z.enum(IMPORT_KINDS);
const ImportStatusSchema = z.enum(["queued", "running", "complete", "queue_failed"]);

const StartStockImportInput = z.object({
  kind: ImportKindSchema.describe(
    "What the CSV contains: supplier_price_list (sku,unit_cost; updates product unit " +
      "costs; managers only) or stock_count (sku,counted_quantity; adds count stock " +
      "movements for the difference; staff and managers).",
  ),
  file_name: z
    .string()
    .trim()
    .min(1)
    .max(MAX_FILE_NAME_LENGTH)
    .describe("A short display name for the CSV file the person is importing."),
  csv: z
    .string()
    .min(1)
    .max(MAX_CSV_BYTES)
    .describe(
      "CSV text with the header sku,unit_cost for supplier_price_list or " +
        "sku,counted_quantity for stock_count. Maximum 200,000 bytes and 1,000 data rows.",
    ),
  confirmation_token: confirmationTokenSchema,
  confirmation_word: confirmationWordSchema,
});

const StartStockImportOutput = z.object({
  import_id: z.string().describe("The import to check later. Keep it."),
  kind: ImportKindSchema,
  status: ImportStatusSchema,
  file_name: z.string(),
  total_rows: z.number().int().describe("CSV data rows accepted for the import."),
  batches_queued: z.number().int().describe("Queue messages sent for this import."),
});

export function registerStartStockImport(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  tenantCtx: TenantContext,
  queue: Queue,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "start_stock_import",
    {
      title: "Start a CSV stock import",
      description:
        "Start a background CSV import for this company. kind supplier_price_list " +
        "(header sku,unit_cost) updates product unit costs and is manager-only; kind " +
        "stock_count (header sku,counted_quantity) adds count stock movements for the " +
        "difference and is open to staff and managers. The tool checks the file size and " +
        "header, asks the person to confirm the kind, row count and target, creates the " +
        "import and queues row chunks of up to 50 rows. Bad rows are recorded and shown " +
        "by get_import_status rather than failing the whole file. Returns an import ID " +
        "immediately; the rows are applied in the background. If only some batches are " +
        "queued, get_import_status reports how many are still unsent and " +
        "resume_stock_import queues only those unsent batches. " +
        CONFIRMATION_WORD_TOOL_NOTE,
      inputSchema: StartStockImportInput,
      outputSchema: confirmableOutput(StartStockImportOutput),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input, toolCtx) => {
      // Authority first: only a manager may import supplier prices, before parsing or
      // asking to confirm anything. Stock counts are open to staff and managers.
      if (input.kind === "supplier_price_list") {
        const denied = managerOnly(identity, "start supplier price-list imports");
        if (denied) return denied;
      }

      const { confirmation_token, confirmation_word, ...values } = input;
      try {
        let parsed;
        try {
          parsed = parseStockImportCsv(input.csv, input.kind);
        } catch (error) {
          if (error instanceof CsvValidationError) return toolError(error.message);
          throw error;
        }

        const target =
          input.kind === "supplier_price_list"
            ? "product unit costs (products.unit_cost)"
            : "count stock movements (stock_movements, reason count)";
        const rowLabel = parsed.totalRows === 1 ? "row" : "rows";
        const gate = await confirmation.check({
          ctx: toolCtx,
          token: confirmation_token,
          confirmationWord: confirmation_word,
          action: {
            tool: "start_stock_import",
            args: values,
            summary:
              `Start a ${input.kind} CSV import from ${untrustedInline(input.file_name)} ` +
              `with ${parsed.totalRows} data ${rowLabel} for this company. It will queue ` +
              `background updates to ${target}; bad rows are recorded and reported by ` +
              "get_import_status rather than failing the whole file.",
            word: "IMPORT",
            wordLabel: "Confirmation word",
          },
        });
        if (!gate.confirmed) return gate.result;

        const limited = await enforceWriteLimit("start_stock_import");
        if (limited) return limited;

        const envelope = tenantEnvelope(identity, requestContext().requestId);
        const importId = crypto.randomUUID();
        const messages = packStockImportBatches(
          parsed.rows,
          envelope,
          importId,
          input.kind,
        );

        // Record the import and its batch payloads before sending anything. If this fails,
        // no message is sent, so there is no background work pointing at a missing import.
        try {
          await createImport(tenantCtx, {
            importId,
            kind: input.kind,
            fileName: input.file_name,
            totalRows: parsed.totalRows,
            userId: identity.userId,
            batches: messages.map((message) => message.batch),
          });
        } catch (error) {
          logDatabaseFailure("start_stock_import.create_import", error);
          return toolError(importStoreFailureMessage(error));
        }

        try {
          await sendStockImportBatches(queue, messages, async (sent) => {
            await markBatchesSent(
              tenantCtx,
              importId,
              identity.userId,
              sent.map((message) => message.batch.ordinal),
            );
          });
        } catch (error) {
          // Some batches may already be on the queue. Never claim the whole import failed:
          // mark the unsent remainder so status is accurate and return the ID for resume.
          logDatabaseFailure("start_stock_import.send", error);
          try {
            await markQueueFailed(tenantCtx, importId, identity.userId);
          } catch (markError) {
            logDatabaseFailure("start_stock_import.mark_queue_failed", markError);
          }
          return toolError(
            `Import ${importId} was recorded, but some batches could not be queued. Any ` +
              "batches that were queued may still run. Keep this import ID, call " +
              "get_import_status to see how many batches were queued, and call " +
              "resume_stock_import to queue only the unsent batches.",
          );
        }

        const batchLabel = messages.length === 1 ? "batch" : "batches";
        return {
          content: [
            {
              type: "text" as const,
              text:
                `Import ${importId} queued for ${input.kind} from ` +
                `${untrustedInline(input.file_name)}: ${parsed.totalRows} CSV ${rowLabel} ` +
                `sent in ${messages.length} ${batchLabel}. The import runs in the ` +
                "background; keep the import ID and call get_import_status with it to see " +
                "progress and failed rows.",
            },
          ],
          structuredContent: {
            import_id: importId,
            kind: input.kind,
            status: "queued" as const,
            file_name: input.file_name,
            total_rows: parsed.totalRows,
            batches_queued: messages.length,
          },
        };
      } catch (error) {
        return inventoryFailure(
          "start_stock_import",
          error,
          "Could not start the CSV import. Check the file and try again.",
        );
      }
    },
  );
}

const ResumeStockImportInput = z.object({
  import_id: idSchema.describe("The import ID returned by start_stock_import."),
  confirmation_token: confirmationTokenSchema,
  confirmation_word: confirmationWordSchema,
});

const ResumeStockImportOutput = z.object({
  import_id: z.string(),
  kind: ImportKindSchema,
  status: ImportStatusSchema,
  total_rows: z.number().int(),
  batches_sent: z.number().int().describe("Unsent batches this call queued."),
  total_batches: z.number().int(),
  batches_queued: z.number().int().describe("Batches queued in total after this call."),
  batches_unsent: z.number().int().describe("Batches still not queued after this call."),
});

export function registerResumeStockImport(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  tenantCtx: TenantContext,
  queue: Queue,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "resume_stock_import",
    {
      title: "Resume a CSV stock import",
      description:
        "Queue only the unsent batches of an existing CSV import started by " +
        "start_stock_import, for example after a partial queue failure. Use " +
        "get_import_status first to see batches_unsent. kind supplier_price_list is " +
        "manager-only; kind stock_count is open to staff and managers. Only the signed-in " +
        "user's own import can be resumed. Asks the person to confirm by typing RESUME " +
        "before sending anything; batches already queued are not sent again and rows " +
        "already applied are skipped, so no row is applied twice. Returns how many " +
        "batches were sent and the import's status. " +
        CONFIRMATION_WORD_TOOL_NOTE,
      inputSchema: ResumeStockImportInput,
      outputSchema: confirmableOutput(ResumeStockImportOutput),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input, toolCtx) => {
      try {
        const state = await getImportResumeState(
          tenantCtx,
          input.import_id,
          identity.userId,
        );
        if (!state) {
          return toolError(
            "No import with that ID belongs to you. Check the import ID that " +
              "start_stock_import returned.",
          );
        }

        // Same role rule as start_stock_import, checked before asking to confirm.
        if (state.kind === "supplier_price_list") {
          const denied = managerOnly(identity, "resume supplier price-list imports");
          if (denied) return denied;
        }

        if (state.unsent.length === 0) {
          return toolError(
            `Import ${input.import_id} has no unsent batches to queue. Call ` +
              "get_import_status to check its progress.",
          );
        }

        const gate = await confirmation.check({
          ctx: toolCtx,
          token: input.confirmation_token,
          confirmationWord: input.confirmation_word,
          action: {
            tool: "resume_stock_import",
            args: { import_id: input.import_id },
            summary:
              `Resume the ${state.kind} CSV import ${input.import_id} for this company by ` +
              `queuing its ${state.unsent.length} unsent ` +
              `${state.unsent.length === 1 ? "batch" : "batches"}. Batches already queued ` +
              "are not sent again, and rows already applied are skipped, so no row is " +
              "applied twice; bad rows are recorded and reported by get_import_status.",
            word: "RESUME",
            wordLabel: "Confirmation word",
          },
        });
        if (!gate.confirmed) return gate.result;

        const limited = await enforceWriteLimit("resume_stock_import");
        if (limited) return limited;

        const envelope = tenantEnvelope(identity, requestContext().requestId);
        const messages = state.unsent.map((batch) =>
          stockImportBatchMessage(batch, envelope, input.import_id, state.kind),
        );

        try {
          await sendStockImportBatches(queue, messages, async (sent) => {
            await markBatchesSent(
              tenantCtx,
              input.import_id,
              identity.userId,
              sent.map((message) => message.batch.ordinal),
            );
          });
        } catch (error) {
          // Some batches may still have reached the queue. Record the remainder as failed
          // so status stays accurate and the person can try resume again.
          logDatabaseFailure("resume_stock_import.send", error);
          try {
            await markQueueFailed(tenantCtx, input.import_id, identity.userId);
          } catch (markError) {
            logDatabaseFailure("resume_stock_import.mark_queue_failed", markError);
          }
          return toolError(
            `Import ${input.import_id} still has batches that could not be queued. ` +
              "Batches accepted by the queue may still run. Keep this import ID, call " +
              "get_import_status to check it, and call resume_stock_import again to queue " +
              "only the remaining unsent batches.",
          );
        }

        try {
          await markResumed(tenantCtx, input.import_id, identity.userId);
        } catch (error) {
          // The batches are already queued. Do not report the send as failed; status reads
          // still derive the state from batch records and row progress.
          logDatabaseFailure("resume_stock_import.mark_resumed", error);
        }

        const processed = state.processedRows + state.failedRows;
        const status =
          processed >= state.totalRows
            ? ("complete" as const)
            : processed > 0
              ? ("running" as const)
              : ("queued" as const);
        const batchLabel = messages.length === 1 ? "batch" : "batches";
        return {
          content: [
            {
              type: "text" as const,
              text:
                `Import ${input.import_id} (${state.kind}): queued ${messages.length} unsent ` +
                `${batchLabel}. Batches already queued were not sent again; rows already ` +
                "applied are skipped. Call get_import_status to see progress and failed rows.",
            },
          ],
          structuredContent: {
            import_id: input.import_id,
            kind: state.kind,
            status,
            total_rows: state.totalRows,
            batches_sent: messages.length,
            total_batches: state.totalBatches,
            batches_queued: state.totalBatches,
            batches_unsent: 0,
          },
        };
      } catch (error) {
        return inventoryFailure(
          "resume_stock_import",
          error,
          "Could not resume the CSV import. Try again in a moment.",
        );
      }
    },
  );
}

const GetImportStatusInput = z.object({
  import_id: idSchema.describe("The import ID returned by start_stock_import."),
  cursor: cursorSchema,
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(20)
    .describe("How many failed rows to show per page, 1 to 50 (default 20)."),
});

const ImportFailureSchema = z.object({
  row_number: z.number().int().describe("CSV line number where the failed row starts."),
  raw_row: z.string().describe("The CSV row as recorded, so it can be found again."),
  reason: z.string().describe("Why that row was not applied."),
});

const GetImportStatusOutput = z.object({
  import_id: z.string(),
  kind: ImportKindSchema,
  status: ImportStatusSchema,
  finished: z.boolean(),
  file_name: z.string(),
  total_rows: z.number().int(),
  total_batches: z.number().int().describe("Queue batches stored for this import."),
  batches_queued: z.number().int().describe("Batches the queue has accepted."),
  batches_unsent: z.number().int().describe("Batches still not accepted by the queue."),
  processed_rows: z.number().int().describe("Rows applied so far."),
  failed_rows: z.number().int().describe("Rows that failed with a row error."),
  pending_rows: z.number().int().describe("Rows not processed yet."),
  failures: z.array(ImportFailureSchema),
  next_cursor: z
    .string()
    .nullable()
    .describe("Pass this as cursor to see the next page of failed rows."),
});

export function registerGetImportStatus(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "get_import_status",
    {
      title: "Get import status",
      description:
        "Report progress for one CSV import started by start_stock_import: rows applied, " +
        "rows failed with the row and reason for each, rows still pending, batches stored, " +
        "queued and still unsent, and whether the import is finished. Only the signed-in " +
        "user's own imports are visible. If batches_unsent is above zero, call " +
        "resume_stock_import with this import ID to queue only the unsent batches. Pass " +
        "next_cursor to page through failed rows. Read-only, scoped to the signed-in company.",
      inputSchema: GetImportStatusInput,
      outputSchema: GetImportStatusOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input) => {
      try {
        const report = await getImportStatus(
          tenantCtx,
          identity.userId,
          input.import_id,
          { cursor: input.cursor, limit: input.limit },
        );
        if (!report) {
          // The same answer for an unknown id, another company's import and another
          // user's import: never confirm that someone else's import exists.
          return toolError(
            "No import with that ID belongs to you. Check the import ID that " +
              "start_stock_import returned.",
          );
        }
        const rows = `${report.processed_rows} of ${report.total_rows} row` +
          `${report.total_rows === 1 ? "" : "s"} applied`;
        const failed = report.failed_rows > 0 ? `, ${report.failed_rows} failed` : "";
        const pending = report.pending_rows > 0 ? `, ${report.pending_rows} still pending` : "";
        const heading = report.finished
          ? `Import ${report.import_id} (${report.kind}, ${untrustedInline(report.file_name)}) is finished: ${rows}${failed}${pending}.`
          : `Import ${report.import_id} (${report.kind}, ${untrustedInline(report.file_name)}) is ${report.status}: ${rows}${failed}${pending}.`;
        const lines = [heading];
        if (report.batches_unsent > 0) {
          lines.push(
            `Only ${report.batches_queued} of ${report.total_batches} batches are queued; ` +
              `${report.batches_unsent} ` +
              `${report.batches_unsent === 1 ? "batch is" : "batches are"} still unsent. ` +
              "Call resume_stock_import with this import ID to queue only the unsent batches.",
          );
        }
        if (report.failures.length > 0) {
          lines.push(UNTRUSTED_INLINE_NOTICE);
          lines.push(
            `Failed rows (${report.failures.length} shown):`,
            ...report.failures.map(
              (failure) =>
                `- Row ${failure.row_number} (${untrustedInline(failure.raw_row)}): ` +
                untrustedInline(failure.reason),
            ),
          );
          lines.push(
            report.next_cursor
              ? `More failed rows are available: call again with cursor "${report.next_cursor}".`
              : "No more failed rows.",
          );
        }
        return {
          content: [{ type: "text" as const, text: lines.join("\n") }],
          structuredContent: report,
        };
      } catch (error) {
        return inventoryFailure(
          "get_import_status",
          error,
          "Could not read the import status. Try again in a moment.",
        );
      }
    },
  );
}
