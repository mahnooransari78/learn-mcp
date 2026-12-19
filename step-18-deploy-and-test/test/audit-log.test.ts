import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  auditRow,
  listAuditRows,
  recordAudit,
  summariseCall,
  type AuditEntry,
  type AuditRow,
} from "../src/audit.js";
import { forTenant, type TenantContext } from "../src/db/tenant.js";

// Step 16, prompt 6: the tool-call audit log. The table is append-only for the connector
// role and lives behind the same row-level security as every business table. These tests
// check the four properties the log promises:
//   1. a row records who, which company, which tool, when, the result and the duration;
//   2. nothing else is recorded: no arguments, no output, no email, no secret;
//   3. a company can read only its own rows (RLS, not just a WHERE clause);
//   4. the connector role cannot change or delete a row.
//
// Rows are never deleted, by design, so each run uses a fresh random company id.

const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("APP_DATABASE_URL must point at app_connector on the step-18 branch.");
}

const SECRET_EMAIL = "audit.leak@example.com";
const SECRET_NOTE = "PO-secret-note-9f2c";

function freshOrg(label: string): string {
  return `test_audit_${label}_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
}

function ctxFor(orgId: string): TenantContext {
  return { connectionString: databaseUrl!, orgId };
}

test("a row records exactly the permitted fields", () => {
  const row = auditRow(
    { orgId: "org_audit_a", userId: "user_audit_a" },
    "request-audit-1",
    { tool: "list_orders", outcome: "ok", durationMs: 12 },
  );

  assert.deepEqual(row, {
    org_id: "org_audit_a",
    user_id: "user_audit_a",
    request_id: "request-audit-1",
    tool: "list_orders",
    outcome: "ok",
    duration_ms: 12,
  });
});

test("arguments and output are dropped even when a caller passes them", () => {
  // The type does not allow these fields, so this is the "a future caller tries anyway"
  // case: the row builder must pick the six allowed values and nothing else.
  const row = auditRow(
    { orgId: "org_audit_a", userId: "user_audit_a" },
    "request-audit-2",
    {
      tool: "create_order",
      outcome: "ok",
      durationMs: 5,
      arguments: { email: SECRET_EMAIL, note: SECRET_NOTE },
      output: `saved for ${SECRET_EMAIL}`,
      error: `duplicate key for ${SECRET_EMAIL}`,
    } as AuditEntry,
  );

  assert.deepEqual(Object.keys(row).sort(), [
    "duration_ms",
    "org_id",
    "outcome",
    "request_id",
    "tool",
    "user_id",
  ]);
  assert.equal(JSON.stringify(row).includes(SECRET_EMAIL), false);
  assert.equal(JSON.stringify(row).includes(SECRET_NOTE), false);
});

test("server-authored values are bounded to the table's constraints", () => {
  const row = auditRow(
    { orgId: "o".repeat(200), userId: "u".repeat(200) },
    "r".repeat(200),
    { tool: "t".repeat(100), outcome: "ok", durationMs: Number.POSITIVE_INFINITY },
  );

  assert.equal(row.org_id.length, 128);
  assert.equal(row.user_id.length, 128);
  assert.equal(row.request_id.length, 128);
  assert.equal(row.tool.length, 64);
  // A broken duration must not make the insert fail and lose the audit row.
  assert.equal(row.duration_ms, 0);

  const tooLong = auditRow(
    { orgId: "org", userId: "user" },
    "request",
    { tool: "list_orders", outcome: "ok", durationMs: 10_000_000 },
  );
  assert.equal(tooLong.duration_ms, 600_000);
});

test("the outcome is classified without reading arguments or output", () => {
  assert.equal(summariseCall({ content: [] }).outcome, "ok");
  assert.equal(summariseCall({ resultType: "input_required" }).outcome, "confirmation_required");
  // A client without elicitation gets the two-call fallback instead: a normal-looking
  // result whose structured payload says nothing has run yet. It must not be audited as ok.
  assert.equal(
    summariseCall({
      content: [{ type: "text", text: "This action needs the person's confirmation." }],
      structuredContent: {
        confirmation_required: true,
        confirmation_token: "v1.sealed-state",
        summary: "Import this CSV into the company's orders.",
        expires_in_seconds: 300,
      },
    }).outcome,
    "confirmation_required",
  );
  // A normal structured result has no such flag and is still a success.
  assert.equal(
    summariseCall({ content: [], structuredContent: { order_id: "order-1" } }).outcome,
    "ok",
  );
  assert.equal(
    summariseCall({ isError: true, content: [{ type: "text", text: "Rate limit reached: wait" }] })
      .outcome,
    "rate_limited",
  );
  assert.equal(
    summariseCall({ isError: true, content: [{ type: "text", text: "Order not found" }] }).outcome,
    "error",
  );
});

test("a recorded row is readable with the same six values", async () => {
  const orgId = freshOrg("fields");
  const ctx = ctxFor(orgId);
  const row: AuditRow = {
    org_id: orgId,
    user_id: "user_audit_fields",
    request_id: randomUUID(),
    tool: "get_sales_summary",
    outcome: "ok",
    duration_ms: 7,
  };

  assert.equal(await recordAudit(ctx, row), true);

  const rows = await listAuditRows(ctx, 20);
  const found = rows.find((entry) => entry.user_id === "user_audit_fields");
  assert.ok(found, "the recorded row must be readable by its company");
  assert.equal(found.tool, "get_sales_summary");
  assert.equal(found.outcome, "ok");
  assert.equal(found.duration_ms, 7);
  assert.ok(Number.isFinite(Date.parse(found.at)), "called_at must be an ISO timestamp");
});

test("the table has no column for arguments, output, error or personal data", async () => {
  const ctx = ctxFor(freshOrg("columns"));
  const columns = await forTenant(ctx, async (client) => {
    const result = await client.query<{ column_name: string }>(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'audit_log'`,
    );
    return result.rows.map((row) => row.column_name);
  });

  assert.deepEqual(columns.sort(), [
    "called_at",
    "duration_ms",
    "id",
    "org_id",
    "outcome",
    "request_id",
    "tool",
    "user_id",
  ]);
  for (const forbidden of ["arguments", "output", "error", "email", "ip_address", "name"]) {
    assert.equal(columns.includes(forbidden), false, `audit_log must not store ${forbidden}`);
  }
});

test("one company cannot read another company's audit rows", async () => {
  const orgA = freshOrg("org_a");
  const orgB = freshOrg("org_b");
  const ctxA = ctxFor(orgA);
  const ctxB = ctxFor(orgB);

  assert.equal(
    await recordAudit(ctxA, {
      org_id: orgA,
      user_id: "user_audit_a",
      request_id: randomUUID(),
      tool: "list_orders",
      outcome: "ok",
      duration_ms: 3,
    }),
    true,
  );
  assert.equal(
    await recordAudit(ctxB, {
      org_id: orgB,
      user_id: "user_audit_b",
      request_id: randomUUID(),
      tool: "create_order",
      outcome: "error",
      duration_ms: 4,
    }),
    true,
  );

  const seenByA = await listAuditRows(ctxA, 100);
  assert.equal(seenByA.some((entry) => entry.user_id === "user_audit_b"), false);

  // Prove the refusal is row-level security, not the tool's own WHERE clause: ask for
  // company B's rows directly while the transaction is set to company A.
  const direct = await forTenant(ctxA, async (client) => {
    const result = await client.query<{ org_id: string }>(
      "SELECT org_id FROM public.audit_log WHERE org_id = $1",
      [orgB],
    );
    return result.rows;
  });
  assert.deepEqual(direct, []);

  const seenByB = await listAuditRows(ctxB, 100);
  assert.equal(seenByB.some((entry) => entry.user_id === "user_audit_a"), false);
  assert.ok(seenByB.some((entry) => entry.user_id === "user_audit_b"));
});

test("the connector role cannot update or delete an audit row", async () => {
  const orgId = freshOrg("append_only");
  const ctx = ctxFor(orgId);

  assert.equal(
    await recordAudit(ctx, {
      org_id: orgId,
      user_id: "user_audit_append",
      request_id: randomUUID(),
      tool: "list_orders",
      outcome: "ok",
      duration_ms: 1,
    }),
    true,
  );

  // 42501 is insufficient_privilege. The migration revokes UPDATE, DELETE and TRUNCATE
  // from app_connector, so the statement is refused before RLS even runs.
  async function refusalCode(statement: string, params: unknown[]): Promise<string | undefined> {
    let code: string | undefined;
    try {
      await forTenant(ctx, (client) => client.query(statement, params));
    } catch (error) {
      code = (error as { code?: string }).code;
    }
    return code;
  }

  assert.equal(
    await refusalCode("UPDATE public.audit_log SET outcome = 'error' WHERE org_id = $1", [orgId]),
    "42501",
  );
  assert.equal(
    await refusalCode("DELETE FROM public.audit_log WHERE org_id = $1", [orgId]),
    "42501",
  );
});
