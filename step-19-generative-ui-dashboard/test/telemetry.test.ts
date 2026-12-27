import assert from "node:assert/strict";
import { test } from "node:test";
import { environments } from "../config/environments.js";
import { ORDER_CREATED } from "../src/events/catalog.js";
import { sendEventMessage, type EventMessage } from "../src/events/messages.js";
import { packOrderImportBatches, sendOrderImportBatches } from "../src/imports/messages.js";
import type { TenantEnvelope } from "../src/tenant.js";
import {
  logToolCall,
  safeErrorType,
  setTracer,
  toolCallFields,
  withSpan,
  type SpanAttributes,
  type SpanLike,
  type TracerLike,
} from "../src/telemetry.js";

// Step 17, prompt 5: the structured tool-call log and the custom spans.
//
// Two promises are checked here:
//   1. the tool-call log line has the agreed fields and nothing a caller adds to it;
//      the error type is an identifier, never an error message.
//   2. a span wraps the work, records safe attributes and an error type, and never
//      stops the work when no tracer is installed or the tracer throws.

test("a tool-call log line is one JSON object with the agreed fields", () => {
  // Extra properties on the entry stand in for a future caller passing arguments or
  // output: the field builder must pick the allowed values and drop the rest.
  const entry = {
    tool: "create_order",
    userId: "user_telemetry",
    orgId: "org_telemetry",
    requestId: "request-telemetry-1",
    durationMs: 42.6,
    result: "ok" as const,
    errorType: null,
    arguments: { email: "person@example.com", note: "secret-note" },
    output: "saved for person@example.com",
  };

  const fields = toolCallFields(entry);
  assert.deepEqual(Object.keys(fields).sort(), [
    "duration_ms",
    "error_type",
    "event",
    "org_id",
    "request_id",
    "result",
    "tool",
    "user_id",
  ]);
  assert.deepEqual(fields, {
    event: "tool_call",
    tool: "create_order",
    user_id: "user_telemetry",
    org_id: "org_telemetry",
    request_id: "request-telemetry-1",
    duration_ms: 43,
    result: "ok",
    error_type: null,
  });
  assert.equal(JSON.stringify(fields).includes("person@example.com"), false);
  assert.equal(JSON.stringify(fields).includes("secret-note"), false);
});

test("tool-call log fields are bounded so a long value cannot flood the log", () => {
  const fields = toolCallFields({
    tool: "t".repeat(200),
    userId: "u".repeat(500),
    orgId: "o".repeat(500),
    requestId: "r".repeat(500),
    durationMs: Number.POSITIVE_INFINITY,
    result: "error",
    errorType: "e".repeat(200),
  });

  assert.equal(fields.tool.length, 64);
  assert.equal(fields.user_id.length, 128);
  assert.equal(fields.org_id.length, 128);
  assert.equal(fields.request_id.length, 128);
  assert.equal(fields.error_type?.length, 80);
  assert.equal(fields.duration_ms, 0);

  const capped = toolCallFields({
    tool: "list_orders",
    userId: "user",
    orgId: "org",
    requestId: "request",
    durationMs: 10_000_000,
    result: "ok",
    errorType: null,
  });
  assert.equal(capped.duration_ms, 600_000);
});

test("the error type is an identifier, never the error message", () => {
  const databaseError = Object.assign(
    new Error("duplicate key value violates unique constraint with person@example.com"),
    { code: "23505" },
  );
  assert.equal(safeErrorType(databaseError), "23505");
  assert.equal(safeErrorType(new TypeError("bad token sk_live_abc")), "TypeError");
  assert.equal(safeErrorType("a thrown string with person@example.com"), "unknown_error");
  assert.equal(safeErrorType(null), "unknown_error");
});

test("logToolCall writes one structured object through console.info", () => {
  const original = console.info;
  const emitted: unknown[][] = [];
  console.info = (...args: unknown[]) => {
    emitted.push(args);
  };
  try {
    logToolCall({
      tool: "list_orders",
      userId: "user_telemetry",
      orgId: "org_telemetry",
      requestId: "request-telemetry-2",
      durationMs: 3,
      result: "rate_limited",
      errorType: null,
    });
  } finally {
    console.info = original;
  }

  assert.equal(emitted.length, 1);
  assert.equal(emitted[0]?.length, 1, "one object argument lets Workers Logs index fields");
  const line = emitted[0]?.[0] as Record<string, unknown>;
  assert.equal(typeof line, "object");
  assert.equal(line.event, "tool_call");
  assert.equal(line.result, "rate_limited");
});

function fakeTracer() {
  const spans: Array<{ name: string; attributes: SpanAttributes[]; statuses: unknown[]; exceptions: unknown[] }> = [];
  const tracer: TracerLike = {
    async enterSpan<T>(name: string, callback: (span: SpanLike) => Promise<T>): Promise<T> {
      const record = { name, attributes: [] as SpanAttributes[], statuses: [] as unknown[], exceptions: [] as unknown[] };
      spans.push(record);
      const span: SpanLike = {
        setAttributes(attributes) {
          record.attributes.push(attributes);
        },
        setStatus(status) {
          record.statuses.push(status);
        },
        recordException(exception) {
          record.exceptions.push(exception);
        },
      };
      return callback(span);
    },
  };
  return { tracer, spans };
}

test("withSpan wraps work in a span, sets attributes and records a safe error", async () => {
  const { tracer, spans } = fakeTracer();
  setTracer(tracer);
  try {
    const value = await withSpan(
      "db.transaction",
      async () => "done",
      { "db.system": "postgresql", "org.id": "org_telemetry", "skipped": undefined },
    );
    assert.equal(value, "done");
    assert.equal(spans.length, 1);
    assert.equal(spans[0]?.name, "db.transaction");
    assert.deepEqual(spans[0]?.attributes, [{ "db.system": "postgresql", "org.id": "org_telemetry" }]);
    assert.deepEqual(spans[0]?.statuses, [{ code: "ok" }]);

    const error = Object.assign(new Error("SQL mentions person@example.com"), { code: "08006" });
    await assert.rejects(
      () =>
        withSpan("queue.send events", () => {
          throw error;
        }),
    );
    assert.equal(spans.length, 2);
    assert.equal(spans[1]?.name, "queue.send events");
    assert.deepEqual(spans[1]?.exceptions, [{ code: "08006", name: "Error" }]);
    assert.deepEqual(spans[1]?.statuses, [{ code: "error", message: "Error" }]);
    assert.equal(JSON.stringify(spans[1]).includes("person@example.com"), false);
  } finally {
    setTracer(null);
  }
});

test("withSpan still runs the work when no tracer is installed or the tracer fails", async () => {
  setTracer(null);
  assert.equal(
    await withSpan("db.route", () => "untraced"),
    "untraced",
  );

  // A tracer that throws before running its callback must not break the operation.
  const broken: TracerLike = {
    enterSpan() {
      throw new Error("tracing unavailable");
    },
  };
  setTracer(broken);
  try {
    assert.equal(
      await withSpan("db.route", () => "still runs"),
      "still runs",
    );
  } finally {
    setTracer(null);
  }
});

test("producer spans report the deployment's queue names", async () => {
  const { tracer, spans } = fakeTracer();
  setTracer(tracer);
  try {
    const sent: unknown[] = [];
    const queue = {
      async send(message: unknown) {
        sent.push(message);
        return { ok: true };
      },
      async sendBatch(messages: unknown[]) {
        sent.push(...messages);
        return { ok: true };
      },
    } as unknown as Queue;

    const tenant: TenantEnvelope = {
      orgId: "org_telemetry",
      userId: "user_telemetry",
      requestId: "request-telemetry-queue",
    };
    await sendEventMessage(
      queue as unknown as Queue<EventMessage>,
      tenant,
      {
        eventId: "evt_telemetry",
        name: ORDER_CREATED,
        timestamp: "2026-12-23T00:00:00.000Z",
        data: { orderId: "order_1" },
      },
      environments.staging.queues.events,
    );

    const messages = packOrderImportBatches(
      [
        {
          rowNumber: 2,
          lastRowNumber: 2,
          rowCount: 1,
          sourceRef: "PO-1",
          customerEmail: "buyer@example.com",
          orderDate: "2026-12-23",
          lines: [{ productName: "Cordless drill", quantity: 1 }],
        },
      ],
      tenant,
      "8f6c8f7e-0c7a-4b2b-9c1d-1e2f3a4b5c6d",
    );
    await sendOrderImportBatches(queue, messages, environments.staging.queues.orderImports);

    assert.equal(sent.length, 2);
    assert.equal(spans.length, 2);
    assert.equal(spans[0]?.name, "queue.send events");
    assert.equal(
      spans[0]?.attributes[0]?.["messaging.destination.name"],
      environments.staging.queues.events,
    );
    assert.equal(spans[1]?.name, "queue.send order-imports");
    assert.equal(
      spans[1]?.attributes[0]?.["messaging.destination.name"],
      environments.staging.queues.orderImports,
    );
  } finally {
    setTracer(null);
  }
});
