import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";

// The real Worker queue handler must recognise staging and production queue names, and must
// never silently acknowledge a batch from an unknown queue. Each case uses a body that is
// invalid for both consumers, so the consumer's log line proves which handler received it
// without touching D1 or Neon.

const CONFIGURATIONS = [
  {
    mode: "development",
    events: "events-step-18",
    orderImports: "order-imports-step-18",
  },
  {
    mode: "staging",
    events: "events-step-18-staging",
    orderImports: "order-imports-step-18-staging",
  },
  {
    mode: "production",
    events: "events-step-18-production",
    orderImports: "order-imports-step-18-production",
  },
] as const;

function fakeBatch(queue: string, count = 1) {
  const calls = { ack: 0, retry: 0 };
  const messageCalls = Array.from({ length: count }, () => ({ ack: 0, retry: 0 }));
  const messages = messageCalls.map((messageCall, index) => ({
    id: `routing-test-message-${index}`,
    timestamp: new Date(),
    body: { kind: "queue-routing-probe" },
    attempts: 1,
    ack() {
      calls.ack += 1;
      messageCall.ack += 1;
    },
    retry() {
      calls.retry += 1;
      messageCall.retry += 1;
    },
  }));
  const batch = {
    queue,
    messages,
    metadata: { metrics: { backlogCount: count, backlogBytes: count } },
    ackAll() {},
    retryAll() {},
  } as unknown as MessageBatch<unknown>;
  return { batch, calls, messageCalls };
}

function testEnv(queueNames?: { events?: string; orderImports?: string }): Env {
  const result: Record<string, unknown> = {
    ...env,
    BETTER_AUTH_URL: "http://localhost",
    BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long",
  };
  if (queueNames?.events !== undefined) result.EVENTS_QUEUE_NAME = queueNames.events;
  else delete result.EVENTS_QUEUE_NAME;
  if (queueNames?.orderImports !== undefined) {
    result.ORDER_IMPORTS_QUEUE_NAME = queueNames.orderImports;
  } else {
    delete result.ORDER_IMPORTS_QUEUE_NAME;
  }
  return result as unknown as Env;
}

function capturedErrorLines(spy: { mock: { calls: unknown[][] } }): string {
  return spy.mock.calls
    .map((args) =>
      args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "),
    )
    .join("\n");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Worker queue routing", () => {
  for (const config of CONFIGURATIONS) {
    it(`routes the ${config.mode} events queue to the events consumer`, async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const { batch, calls } = fakeBatch(config.events);

      await worker.queue!(batch, testEnv(config));

      const lines = capturedErrorLines(spy);
      expect(lines).toContain("events.consume.invalid_message");
      expect(lines).not.toContain("order_import.invalid_message");
      expect(calls).toEqual({ ack: 1, retry: 0 });
    });

    it(`routes the ${config.mode} order-imports queue to the order-imports consumer`, async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const { batch, calls } = fakeBatch(config.orderImports);

      await worker.queue!(batch, testEnv(config));

      const lines = capturedErrorLines(spy);
      expect(lines).toContain("order_import.invalid_message");
      expect(lines).not.toContain("events.consume.invalid_message");
      expect(calls).toEqual({ ack: 1, retry: 0 });
    });
  }

  it("retries an unknown queue name instead of silently acknowledging it", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { batch, calls } = fakeBatch("events-step-18-somewhere-else");

    await worker.queue!(batch, testEnv(CONFIGURATIONS[1]));

    const lines = capturedErrorLines(spy);
    expect(lines).toContain("queue.unknown");
    expect(calls).toEqual({ ack: 0, retry: 1 });
  });

  it("retries every message in an unknown-queue batch", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { batch, calls, messageCalls } = fakeBatch("events-step-18-somewhere-else", 2);

    await worker.queue!(batch, testEnv(CONFIGURATIONS[1]));

    const lines = capturedErrorLines(spy);
    expect(lines).toContain("queue.unknown");
    expect(calls).toEqual({ ack: 0, retry: 2 });
    expect(messageCalls).toEqual([
      { ack: 0, retry: 1 },
      { ack: 0, retry: 1 },
    ]);
  });

  it("retries messages when the deployment queue-name vars are missing", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { batch, calls } = fakeBatch(CONFIGURATIONS[1].events);

    await worker.queue!(batch, testEnv());

    const lines = capturedErrorLines(spy);
    expect(lines).toContain("queue.unknown");
    expect(calls).toEqual({ ack: 0, retry: 1 });
  });

  it("retries messages when the deployment queue-name vars are empty", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { batch, calls } = fakeBatch(CONFIGURATIONS[1].orderImports);

    await worker.queue!(batch, testEnv({ events: "", orderImports: "" }));

    const lines = capturedErrorLines(spy);
    expect(lines).toContain("queue.unknown");
    expect(calls).toEqual({ ack: 0, retry: 1 });
  });
});
