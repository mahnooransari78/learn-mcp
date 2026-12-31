import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { McpServer } from "@modelcontextprotocol/server";
import type { AuthLike } from "../src/auth/types.js";
import {
  createConfirmationService,
  type ConfirmationService,
} from "../src/confirmation.js";
import { runWithRequestContext } from "../src/context.js";
import { forTenant, type TenantContext } from "../src/db/tenant.js";
import { handleStockImportsQueue } from "../src/imports/queue.js";
import {
  stockImportBatchMessageSchema,
  type StockImportBatchMessage,
} from "../src/imports/messages.js";
import { applyStockImportBatch } from "../src/imports/apply.js";
import { createImport } from "../src/imports/store.js";
import { encodeCursor } from "../src/inventory/cursor.js";
import type { Identity } from "../src/tenant.js";
import {
  registerGetImportStatus,
  registerResumeStockImport,
  registerStartStockImport,
} from "../src/tools/imports.js";
import { FakeDirectory, allowLimits } from "./fakes.js";
import {
  IMP_SKU_1,
  countCountMovements,
  fakeQueueBatch,
  messageFor,
  readImportState,
  rowAt,
  seedImportOrg,
  stockOnHand,
} from "./import-fixture.js";

// The stock-import tools called the way the MCP runtime calls them: the registered handler,
// inside a request context, with the real confirmation service, a fake Queue, and the real
// connector database. This proves the wiring: the role gate, the confirmation gate, the
// import record, the queue message envelope, and the status tool's own-import scoping.

const SECRET = "confirmation-test-secret-0123456789abcdefghij";

type ToolResult = {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
  structuredContent?: unknown;
};

type Handler = (input: unknown, toolCtx?: unknown) => Promise<ToolResult>;

interface SentBatch {
  body: StockImportBatchMessage;
  contentType?: string;
}

function fakeQueue(options: { fail?: boolean; failAtCall?: number } = {}) {
  const calls: SentBatch[][] = [];
  let callCount = 0;
  const queue = {
    async sendBatch(messages: SentBatch[]) {
      callCount += 1;
      if (options.fail || options.failAtCall === callCount) {
        throw new Error("queue service unavailable");
      }
      calls.push(messages);
    },
  } as unknown as Queue<StockImportBatchMessage>;
  return {
    queue,
    calls,
    messages: () => calls.flat(),
  };
}

const alwaysConfirm: ConfirmationService = {
  async check() {
    return { confirmed: true };
  },
  async verify() {
    return undefined;
  },
};

const neverConfirm: ConfirmationService = {
  async check() {
    throw new Error("the confirmation service must not be called");
  },
  async verify() {
    return undefined;
  },
};

interface RegisteredTools {
  handlers: Map<string, Handler>;
  configs: Map<string, Record<string, unknown>>;
}

function toolsFor(
  identity: Identity,
  tenantCtx: TenantContext,
  confirmation: ConfirmationService,
  queue: Queue<StockImportBatchMessage>,
): RegisteredTools {
  const handlers = new Map<string, Handler>();
  const configs = new Map<string, Record<string, unknown>>();
  const server = {
    registerTool(name: string, config: Record<string, unknown>, handler: Handler) {
      handlers.set(name, handler);
      configs.set(name, config);
    },
  } as unknown as McpServer;

  registerStartStockImport(server, confirmation, identity, tenantCtx, queue);
  registerResumeStockImport(server, confirmation, identity, tenantCtx, queue);
  registerGetImportStatus(server, identity, tenantCtx);
  return { handlers, configs };
}

async function call(
  identity: Identity,
  tenantCtx: TenantContext,
  confirmation: ConfirmationService,
  queue: Queue<StockImportBatchMessage>,
  name: string,
  input: unknown,
): Promise<ToolResult> {
  const handler = toolsFor(identity, tenantCtx, confirmation, queue).handlers.get(name);
  assert.ok(handler, `${name} must be registered`);
  return runWithRequestContext(
    {
      identity,
      directory: new FakeDirectory(),
      requestId: randomUUID(),
      auth: {} as AuthLike,
      rateLimit: allowLimits,
    },
    () => handler(input),
  );
}

function textOf(result: ToolResult): string {
  return result.content.map((block) => block.text).join("\n");
}

async function importCount(tenantCtx: TenantContext): Promise<number> {
  return forTenant(tenantCtx, async (client) => {
    const row = (
      await client.query<{ n: number }>(
        "SELECT COUNT(*)::int AS n FROM public.imports WHERE org_id = $1",
        [tenantCtx.orgId],
      )
    ).rows[0];
    return Number(row?.n ?? 0);
  });
}

function identityFor(orgId: string, role: "staff" | "manager", userId: string): Identity {
  return { userId, orgId, role };
}

test("the import tool annotations match what the tools do", () => {
  const { configs } = toolsFor(
    identityFor("org_ann", "manager", "user_imp_manager"),
    { connectionString: "unused", orgId: "org_ann" },
    alwaysConfirm,
    fakeQueue().queue,
  );
  assert.deepEqual(configs.get("start_stock_import")?.annotations, {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  });
  assert.deepEqual(configs.get("get_import_status")?.annotations, {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  });
  assert.deepEqual(configs.get("resume_stock_import")?.annotations, {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  });
});

test("start_stock_import asks first, then queues the validated rows and applies them", async () => {
  const { ctx, orgId } = await seedImportOrg("tool_ok");
  const manager = identityFor(orgId, "manager", "user_imp_manager");
  const confirmation = createConfirmationService(SECRET, manager);
  const queue = fakeQueue();
  const args = {
    kind: "stock_count",
    file_name: "count.csv",
    csv: "sku,counted_quantity\nIMP-1,7\nIMP-2,4\n",
  };

  // First call: pending confirmation, nothing written and nothing queued.
  const asked = await call(manager, ctx, confirmation, queue.queue, "start_stock_import", args);
  assert.equal(asked.isError, undefined, textOf(asked));
  const pending = asked.structuredContent as {
    confirmation_required: boolean;
    confirmation_token: string;
    summary: string;
  };
  assert.equal(pending.confirmation_required, true);
  assert.match(pending.confirmation_token, /^v1\./);
  assert.match(pending.summary, /stock_count/);
  assert.match(pending.summary, /2 data rows/);
  assert.match(pending.summary, /stock_movements, reason count/);
  assert.equal(queue.messages().length, 0);
  assert.equal(await importCount(ctx), 0);
  assert.equal(await stockOnHand(ctx, "prod_imp_1"), 5);

  // Second call with the token: records the import and queues one batch of two rows.
  const started = await call(manager, ctx, confirmation, queue.queue, "start_stock_import", {
    ...args,
    confirmation_token: pending.confirmation_token,
    confirmation_word: "IMPORT",
  });
  assert.equal(started.isError, undefined, textOf(started));
  const result = started.structuredContent as {
    import_id: string;
    kind: string;
    status: string;
    file_name: string;
    total_rows: number;
    batches_queued: number;
  };
  assert.match(result.import_id, /^[0-9a-f-]{36}$/);
  assert.equal(result.kind, "stock_count");
  assert.equal(result.status, "queued");
  assert.equal(result.file_name, "count.csv");
  assert.equal(result.total_rows, 2);
  assert.equal(result.batches_queued, 1);

  const sent = queue.messages();
  assert.equal(sent.length, 1);
  const body = stockImportBatchMessageSchema.parse(sent[0]?.body);
  assert.equal(body.tenant.orgId, orgId);
  assert.equal(body.tenant.userId, manager.userId);
  assert.equal(body.importKind, "stock_count");
  assert.equal(body.importId, result.import_id);
  assert.deepEqual(
    body.batch.rows.map((row) => [row.rowNumber, row.sku, row.value]),
    [
      [2, "IMP-1", "7"],
      [3, "IMP-2", "4"],
    ],
  );

  // Consume that exact message with the manager still in the directory, then read status.
  const directory = new FakeDirectory();
  directory.add(orgId, manager.userId, "manager");
  const { batch } = fakeQueueBatch(sent.map((entry) => entry.body));
  await handleStockImportsQueue(batch, {
    directory,
    resolveTenant: async (targetOrgId) => ({
      orgId: targetOrgId,
      connectionString: ctx.connectionString,
    }),
  });
  assert.equal(await stockOnHand(ctx, "prod_imp_1"), 7);
  assert.equal(await stockOnHand(ctx, "prod_imp_2"), 4);

  const status = await call(manager, ctx, alwaysConfirm, queue.queue, "get_import_status", {
    import_id: result.import_id,
    limit: 20,
  });
  assert.equal(status.isError, undefined, textOf(status));
  const report = status.structuredContent as {
    status: string;
    finished: boolean;
    processed_rows: number;
    failed_rows: number;
    failures: unknown[];
  };
  assert.equal(report.status, "complete");
  assert.equal(report.finished, true);
  assert.equal(report.processed_rows, 2);
  assert.equal(report.failed_rows, 0);
  assert.deepEqual(report.failures, []);
});

test("price-list imports are manager-only; staff can start stock counts", async () => {
  const { ctx, orgId } = await seedImportOrg("tool_roles");
  const manager = identityFor(orgId, "manager", "user_imp_manager");
  const staff = identityFor(orgId, "staff", "user_imp_staff");

  const priceCsv = "sku,unit_cost\nIMP-1,20.00\n";
  const denied = await call(
    staff,
    ctx,
    alwaysConfirm,
    fakeQueue().queue,
    "start_stock_import",
    { kind: "supplier_price_list", file_name: "prices.csv", csv: priceCsv },
  );
  assert.equal(denied.isError, true);
  assert.match(textOf(denied), /403: only company managers can start supplier price-list imports/);
  assert.equal(await importCount(ctx), 0);

  const staffQueue = fakeQueue();
  const staffCount = await call(
    staff,
    ctx,
    alwaysConfirm,
    staffQueue.queue,
    "start_stock_import",
    {
      kind: "stock_count",
      file_name: "staff-count.csv",
      csv: "sku,counted_quantity\nIMP-1,9\n",
    },
  );
  assert.equal(staffCount.isError, undefined, textOf(staffCount));
  assert.equal(staffQueue.messages().length, 1);
  assert.equal(staffQueue.messages()[0]?.body.importKind, "stock_count");
  assert.equal(staffQueue.messages()[0]?.body.tenant.userId, staff.userId);

  const managerQueue = fakeQueue();
  const managerPrice = await call(
    manager,
    ctx,
    alwaysConfirm,
    managerQueue.queue,
    "start_stock_import",
    { kind: "supplier_price_list", file_name: "prices.csv", csv: priceCsv },
  );
  assert.equal(managerPrice.isError, undefined, textOf(managerPrice));
  assert.equal(managerQueue.messages().length, 1);
  assert.equal(managerQueue.messages()[0]?.body.importKind, "supplier_price_list");
  assert.equal(managerQueue.messages()[0]?.body.tenant.userId, manager.userId);
});

test("an invalid CSV is rejected before confirmation, the import table or the queue", async () => {
  const { ctx, orgId } = await seedImportOrg("tool_csv");
  const manager = identityFor(orgId, "manager", "user_imp_manager");
  const queue = fakeQueue();

  const result = await call(
    manager,
    ctx,
    neverConfirm,
    queue.queue,
    "start_stock_import",
    {
      kind: "supplier_price_list",
      file_name: "wrong.csv",
      csv: "sku,counted_quantity\nIMP-1,1\n",
    },
  );
  assert.equal(result.isError, true);
  assert.match(textOf(result), /missing the "unit_cost" column/);
  assert.match(textOf(result), /nothing was queued/);
  assert.equal(queue.messages().length, 0);
  assert.equal(await importCount(ctx), 0);
});

test("a queue send failure records queue_failed and the import can still be checked", async () => {
  const { ctx, orgId } = await seedImportOrg("tool_queue_fail");
  const manager = identityFor(orgId, "manager", "user_imp_manager");
  const failingQueue = fakeQueue({ fail: true });

  const started = await call(
    manager,
    ctx,
    alwaysConfirm,
    failingQueue.queue,
    "start_stock_import",
    {
      kind: "stock_count",
      file_name: "retry.csv",
      csv: "sku,counted_quantity\nIMP-1,11\n",
    },
  );
  assert.equal(started.isError, true);
  const text = textOf(started);
  assert.match(text, /was recorded, but some batches could not be queued/);
  assert.match(text, /get_import_status/);
  const importId = /Import ([0-9a-f-]{36}) was recorded/.exec(text)?.[1];
  assert.ok(importId, "the error must include the recorded import id");

  const status = await call(manager, ctx, alwaysConfirm, failingQueue.queue, "get_import_status", {
    import_id: importId,
    limit: 20,
  });
  assert.equal(status.isError, undefined, textOf(status));
  const report = status.structuredContent as {
    import_id: string;
    status: string;
    finished: boolean;
    total_rows: number;
    total_batches: number;
    batches_queued: number;
    batches_unsent: number;
    processed_rows: number;
    failed_rows: number;
    pending_rows: number;
  };
  assert.equal(report.import_id, importId);
  assert.equal(report.status, "queue_failed");
  assert.equal(report.finished, false);
  assert.equal(report.total_rows, 1);
  assert.equal(report.total_batches, 1);
  assert.equal(report.batches_queued, 0);
  assert.equal(report.batches_unsent, 1);
  assert.equal(report.processed_rows, 0);
  assert.equal(report.failed_rows, 0);
  assert.equal(report.pending_rows, 1);
  assert.match(textOf(status), /resume_stock_import/);
  assert.equal(await stockOnHand(ctx, "prod_imp_1"), 5);
});

test("a partly queued import reports unsent batches and resume sends only those without double-applying rows", async () => {
  const { ctx, orgId } = await seedImportOrg("tool_partial_queue");
  const manager = identityFor(orgId, "manager", "user_imp_manager");
  const confirmation = createConfirmationService(SECRET, manager);
  // 550 rows pack into 11 batches of 50. sendBatch takes 10 per chunk, so the first
  // call queues batches 0-9 and the second call (batch 10) fails.
  const rows = Array.from({ length: 550 }, (_, index) => `IMP-1,${index + 1}`);
  const csv = ["sku,counted_quantity", ...rows].join("\n");
  const queue = fakeQueue({ failAtCall: 2 });
  const args = { kind: "stock_count", file_name: "partial.csv", csv };

  const asked = await call(manager, ctx, confirmation, queue.queue, "start_stock_import", args);
  assert.equal(asked.isError, undefined, textOf(asked));
  const pending = asked.structuredContent as { confirmation_token: string };

  const started = await call(manager, ctx, confirmation, queue.queue, "start_stock_import", {
    ...args,
    confirmation_token: pending.confirmation_token,
    confirmation_word: "IMPORT",
  });
  assert.equal(started.isError, true);
  assert.match(textOf(started), /was recorded, but some batches could not be queued/);
  assert.match(textOf(started), /resume_stock_import/);
  const importId = /Import ([0-9a-f-]{36}) was recorded/.exec(textOf(started))?.[1];
  assert.ok(importId, "the error must include the recorded import id");

  assert.equal(queue.calls.length, 1);
  assert.equal(queue.messages().length, 10);
  assert.deepEqual(
    queue.messages().map((message) => message.body.batch.ordinal),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  );

  const statusAfterFailure = await call(
    manager,
    ctx,
    alwaysConfirm,
    queue.queue,
    "get_import_status",
    { import_id: importId, limit: 20 },
  );
  assert.equal(statusAfterFailure.isError, undefined, textOf(statusAfterFailure));
  const partialReport = statusAfterFailure.structuredContent as {
    status: string;
    finished: boolean;
    total_rows: number;
    total_batches: number;
    batches_queued: number;
    batches_unsent: number;
    processed_rows: number;
    failed_rows: number;
    pending_rows: number;
  };
  assert.deepEqual(
    {
      status: partialReport.status,
      finished: partialReport.finished,
      total_rows: partialReport.total_rows,
      total_batches: partialReport.total_batches,
      batches_queued: partialReport.batches_queued,
      batches_unsent: partialReport.batches_unsent,
      processed_rows: partialReport.processed_rows,
      failed_rows: partialReport.failed_rows,
      pending_rows: partialReport.pending_rows,
    },
    {
      status: "queue_failed",
      finished: false,
      total_rows: 550,
      total_batches: 11,
      batches_queued: 10,
      batches_unsent: 1,
      processed_rows: 0,
      failed_rows: 0,
      pending_rows: 550,
    },
  );
  assert.match(textOf(statusAfterFailure), /Only 10 of 11 batches are queued/);

  // Another user in the same company cannot resume someone else's import.
  const otherManager = identityFor(orgId, "manager", "user_imp_other");
  const foreignResume = await call(
    otherManager,
    ctx,
    neverConfirm,
    queue.queue,
    "resume_stock_import",
    { import_id: importId },
  );
  assert.equal(foreignResume.isError, true);
  assert.match(textOf(foreignResume), /No import with that ID belongs to you/);
  assert.equal(queue.messages().length, 10);

  // The first resume call asks for confirmation and sends nothing.
  const resumeAsked = await call(manager, ctx, confirmation, queue.queue, "resume_stock_import", {
    import_id: importId,
  });
  assert.equal(resumeAsked.isError, undefined, textOf(resumeAsked));
  const resumePending = resumeAsked.structuredContent as {
    confirmation_required: boolean;
    confirmation_token: string;
    summary: string;
  };
  assert.equal(resumePending.confirmation_required, true);
  assert.match(resumePending.summary, /1 unsent batch/);
  assert.match(resumePending.summary, /no row is applied twice/);
  assert.equal(queue.messages().length, 10);

  const resumed = await call(manager, ctx, confirmation, queue.queue, "resume_stock_import", {
    import_id: importId,
    confirmation_token: resumePending.confirmation_token,
    confirmation_word: "RESUME",
  });
  assert.equal(resumed.isError, undefined, textOf(resumed));
  const resumeResult = resumed.structuredContent as {
    import_id: string;
    kind: string;
    status: string;
    total_rows: number;
    batches_sent: number;
    total_batches: number;
    batches_queued: number;
    batches_unsent: number;
  };
  assert.deepEqual(
    {
      import_id: resumeResult.import_id,
      kind: resumeResult.kind,
      status: resumeResult.status,
      total_rows: resumeResult.total_rows,
      batches_sent: resumeResult.batches_sent,
      total_batches: resumeResult.total_batches,
      batches_queued: resumeResult.batches_queued,
      batches_unsent: resumeResult.batches_unsent,
    },
    {
      import_id: importId,
      kind: "stock_count",
      status: "queued",
      total_rows: 550,
      batches_sent: 1,
      total_batches: 11,
      batches_queued: 11,
      batches_unsent: 0,
    },
  );

  // Resume sent exactly the one unsent batch, ordinal 10, not the ten already queued.
  assert.equal(queue.calls.length, 2);
  assert.equal(queue.calls[1]?.length, 1);
  assert.equal(queue.messages().length, 11);
  const resent = queue.messages()[10];
  assert.equal(resent?.body.batch.ordinal, 10);
  assert.deepEqual(
    resent?.body.batch.rows.map((row) => row.rowNumber),
    Array.from({ length: 50 }, (_, index) => 502 + index),
  );

  const statusAfterResume = await call(
    manager,
    ctx,
    alwaysConfirm,
    queue.queue,
    "get_import_status",
    { import_id: importId, limit: 20 },
  );
  assert.equal(statusAfterResume.isError, undefined, textOf(statusAfterResume));
  const queuedReport = statusAfterResume.structuredContent as {
    status: string;
    batches_queued: number;
    batches_unsent: number;
  };
  assert.equal(queuedReport.status, "queued");
  assert.equal(queuedReport.batches_queued, 11);
  assert.equal(queuedReport.batches_unsent, 0);

  // A resume when nothing is unsent changes nothing.
  const noOpResume = await call(manager, ctx, alwaysConfirm, queue.queue, "resume_stock_import", {
    import_id: importId,
  });
  assert.equal(noOpResume.isError, true);
  assert.match(textOf(noOpResume), /has no unsent batches/);
  assert.equal(queue.messages().length, 11);

  const directory = new FakeDirectory();
  directory.add(orgId, manager.userId, "manager");
  const allSent = queue.messages().map((entry) => entry.body);
  const firstPass = fakeQueueBatch(allSent);
  await handleStockImportsQueue(firstPass.batch, {
    directory,
    resolveTenant: async (targetOrgId) => ({
      orgId: targetOrgId,
      connectionString: ctx.connectionString,
    }),
  });
  assert.equal(firstPass.captured.every((entry) => entry.ack === 1 && entry.retry === 0), true);

  // Replay the resent batch: every row is already in import_rows, so nothing applies twice.
  const replay = fakeQueueBatch([resent!.body]);
  await handleStockImportsQueue(replay.batch, {
    directory,
    resolveTenant: async (targetOrgId) => ({
      orgId: targetOrgId,
      connectionString: ctx.connectionString,
    }),
  });

  const state = await readImportState(ctx, importId);
  assert.equal(state.status, "complete");
  assert.equal(state.total_rows, 550);
  assert.equal(state.processed_rows, 550);
  assert.equal(state.failed_rows, 0);
  assert.equal(state.rows.length, 550);
  assert.equal(new Set(state.rows.map((row) => row.row_number)).size, 550);
  assert.equal(await stockOnHand(ctx, "prod_imp_1"), 550);
  assert.equal(await countCountMovements(ctx, "prod_imp_1"), 550);

  const finalStatus = await call(manager, ctx, alwaysConfirm, queue.queue, "get_import_status", {
    import_id: importId,
    limit: 20,
  });
  const finalReport = finalStatus.structuredContent as {
    status: string;
    finished: boolean;
    processed_rows: number;
    failed_rows: number;
    pending_rows: number;
    total_batches: number;
    batches_queued: number;
    batches_unsent: number;
  };
  assert.equal(finalReport.status, "complete");
  assert.equal(finalReport.finished, true);
  assert.equal(finalReport.processed_rows, 550);
  assert.equal(finalReport.failed_rows, 0);
  assert.equal(finalReport.pending_rows, 0);
  assert.equal(finalReport.total_batches, 11);
  assert.equal(finalReport.batches_queued, 11);
  assert.equal(finalReport.batches_unsent, 0);
});

test("resume_stock_import keeps price-list imports manager-only and asks confirmation", async () => {
  const { ctx, orgId } = await seedImportOrg("tool_resume_role");
  const manager = identityFor(orgId, "manager", "user_imp_manager");
  // The same user after a demotion: they still own the import, but the token now says
  // staff, so a manager-only price-list import cannot be resumed.
  const demoted = identityFor(orgId, "staff", "user_imp_manager");
  const confirmation = createConfirmationService(SECRET, manager);
  const queue = fakeQueue({ failAtCall: 1 });

  const started = await call(
    manager,
    ctx,
    alwaysConfirm,
    queue.queue,
    "start_stock_import",
    {
      kind: "supplier_price_list",
      file_name: "prices.csv",
      csv: "sku,unit_cost\nIMP-1,20.00\n",
    },
  );
  assert.equal(started.isError, true);
  const importId = /Import ([0-9a-f-]{36}) was recorded/.exec(textOf(started))?.[1];
  assert.ok(importId);

  const staffResume = await call(
    demoted,
    ctx,
    alwaysConfirm,
    queue.queue,
    "resume_stock_import",
    { import_id: importId },
  );
  assert.equal(staffResume.isError, true);
  assert.match(
    textOf(staffResume),
    /403: only company managers can resume supplier price-list imports/,
  );
  assert.equal(queue.messages().length, 0);

  const asked = await call(manager, ctx, confirmation, queue.queue, "resume_stock_import", {
    import_id: importId,
  });
  assert.equal(asked.isError, undefined, textOf(asked));
  const pending = asked.structuredContent as {
    confirmation_required: boolean;
    confirmation_token: string;
  };
  assert.equal(pending.confirmation_required, true);
  assert.equal(queue.messages().length, 0);

  const resumed = await call(manager, ctx, confirmation, queue.queue, "resume_stock_import", {
    import_id: importId,
    confirmation_token: pending.confirmation_token,
    confirmation_word: "RESUME",
  });
  assert.equal(resumed.isError, undefined, textOf(resumed));
  assert.equal(queue.messages().length, 1);
  assert.equal(queue.messages()[0]?.body.batch.ordinal, 0);
});

test("get_import_status shows failed rows only to the user who started the import", async () => {
  const { ctx, orgId } = await seedImportOrg("tool_status");
  const otherOrg = {
    connectionString: ctx.connectionString,
    orgId: `other_${orgId}`,
  };
  const manager = identityFor(orgId, "manager", "user_imp_manager");
  const otherManager = identityFor(orgId, "manager", "user_imp_other");
  const importId = randomUUID();
  await createImport(ctx, {
    importId,
    kind: "stock_count",
    fileName: "bad.csv",
    totalRows: 2,
    userId: manager.userId,
  });
  await applyStockImportBatch(
    ctx,
    messageFor(
      orgId,
      importId,
      "stock_count",
      [rowAt(2, IMP_SKU_1, "ten"), rowAt(3, "UNKNOWN", "1")],
      manager.userId,
    ),
  );

  const first = await call(
    manager,
    ctx,
    alwaysConfirm,
    fakeQueue().queue,
    "get_import_status",
    { import_id: importId, limit: 1 },
  );
  assert.equal(first.isError, undefined, textOf(first));
  const page1 = first.structuredContent as {
    failed_rows: number;
    processed_rows: number;
    failures: Array<{ row_number: number; raw_row: string; reason: string }>;
    next_cursor: string | null;
  };
  assert.equal(page1.processed_rows, 0);
  assert.equal(page1.failed_rows, 2);
  assert.deepEqual(
    page1.failures.map((failure) => failure.row_number),
    [2],
  );
  assert.match(textOf(first), /Failed rows \(1 shown\)/);
  assert.match(textOf(first), /Row 2/);
  assert.ok(page1.next_cursor);

  const second = await call(
    manager,
    ctx,
    alwaysConfirm,
    fakeQueue().queue,
    "get_import_status",
    { import_id: importId, limit: 1, cursor: page1.next_cursor ?? undefined },
  );
  assert.equal(second.isError, undefined, textOf(second));
  const page2 = second.structuredContent as {
    failures: Array<{ row_number: number }>;
    next_cursor: string | null;
  };
  assert.deepEqual(
    page2.failures.map((failure) => failure.row_number),
    [3],
  );
  assert.equal(page2.next_cursor, null);

  // Another user in the same company gets the same answer as an unknown id.
  const otherUser = await call(
    otherManager,
    ctx,
    alwaysConfirm,
    fakeQueue().queue,
    "get_import_status",
    { import_id: importId, limit: 20 },
  );
  assert.equal(otherUser.isError, true);
  assert.match(textOf(otherUser), /No import with that ID belongs to you/);
  assert.equal(otherUser.structuredContent, undefined);

  // Another company cannot see it either.
  const foreign = await call(
    manager,
    otherOrg,
    alwaysConfirm,
    fakeQueue().queue,
    "get_import_status",
    { import_id: importId, limit: 20 },
  );
  assert.equal(foreign.isError, true);
  assert.match(textOf(foreign), /No import with that ID belongs to you/);

  // A malformed cursor is a recoverable tool error, not a thrown transport error.
  const badCursor = await call(
    manager,
    ctx,
    alwaysConfirm,
    fakeQueue().queue,
    "get_import_status",
    { import_id: importId, limit: 20, cursor: encodeCursor({ row_number: "1" }) },
  );
  assert.equal(badCursor.isError, true);
  assert.match(textOf(badCursor), /Invalid cursor/);
});
