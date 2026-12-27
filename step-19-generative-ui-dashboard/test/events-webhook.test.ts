import assert from "node:assert";
import { createHmac } from "node:crypto";
import { afterEach, test } from "node:test";
import { ORDER_CREATED, type EventOccurrence } from "../src/events/catalog.js";
import {
  WebhookDeliveryError,
  deliverWebhook,
  signWebhook,
} from "../src/events/webhook.js";

const SECRET = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;
const OTHER_SECRET = `whsec_${Buffer.alloc(32, 9).toString("base64")}`;

const EVENT: EventOccurrence = {
  eventId: "order:org_alpha:3f5c1a62-1f2b-4a8e-9a55-0f4c6a9b7e21:created",
  name: ORDER_CREATED,
  timestamp: "2026-12-12T09:30:00.000Z",
  data: {
    orderId: "3f5c1a62-1f2b-4a8e-9a55-0f4c6a9b7e21",
    orderDate: "2026-12-12",
    customerId: "9a1d0e4c-7b2f-4c3a-8d61-2e5b7f0a4c93",
    customerName: "Karachi Hardware",
    total: "1250.00",
    currency: "PKR",
    lineCount: 3,
  },
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// The receiver verifies the signature with the same recipe, so the test does too, instead
// of trusting the function's own output.
function expectedSignature(secret: string, id: string, timestamp: string, body: string): string {
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const digest = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return `v1,${digest}`;
}

test("a webhook signature is the Standard Webhooks v1 HMAC", async () => {
  const body = '{"hello":"world"}';
  const signature = await signWebhook(SECRET, "msg_123", "1765536600", body);

  assert.strictEqual(signature, expectedSignature(SECRET, "msg_123", "1765536600", body));
  assert.match(signature, /^v1,[A-Za-z0-9+/]+={0,2}$/);

  // The id, the timestamp and the body are all covered. Changing any of them invalidates it.
  assert.notStrictEqual(signature, await signWebhook(SECRET, "msg_456", "1765536600", body));
  assert.notStrictEqual(signature, await signWebhook(SECRET, "msg_123", "1765536601", body));
  assert.notStrictEqual(signature, await signWebhook(SECRET, "msg_123", "1765536600", `${body} `));
  assert.notStrictEqual(signature, await signWebhook(OTHER_SECRET, "msg_123", "1765536600", body));
});

test("a secret without the whsec_ prefix is refused", async () => {
  await assert.rejects(() => signWebhook("not-a-secret", "msg_1", "1", "{}"), /whsec_/);
});

test("a delivery carries the signature headers and the event envelope", async () => {
  let captured: { url: string; init: RequestInit } | null = null;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    captured = { url: String(url), init: init ?? {} };
    return new Response("ok", { status: 200 });
  }) as typeof fetch;

  await deliverWebhook(
    { id: "sub_test", url: "https://hooks.example.com/stockroom", secret: SECRET },
    EVENT,
  );

  assert.ok(captured, "the webhook was not called");
  const { url, init } = captured as { url: string; init: RequestInit };
  assert.strictEqual(url, "https://hooks.example.com/stockroom");
  assert.strictEqual(init.method, "POST");
  // A redirect would turn a checked address into an unchecked one.
  assert.strictEqual(init.redirect, "manual");

  const headers = new Headers(init.headers);
  assert.strictEqual(headers.get("content-type"), "application/json");
  assert.strictEqual(headers.get("x-mcp-subscription-id"), "sub_test");

  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signature = headers.get("webhook-signature");
  assert.ok(id && timestamp && signature, "the three Standard Webhooks headers are required");

  const body = String(init.body);
  assert.strictEqual(signature, expectedSignature(SECRET, id, timestamp, body));

  const payload = JSON.parse(body) as Record<string, unknown>;
  assert.strictEqual(payload.eventId, EVENT.eventId);
  assert.strictEqual(payload.name, EVENT.name);
  assert.strictEqual(payload.timestamp, EVENT.timestamp);
  assert.deepStrictEqual(payload.data, EVENT.data);
  // This server does not replay webhooks from a cursor, so it says so rather than inventing
  // a watermark.
  assert.strictEqual(payload.cursor, null);
});

test("a retry reuses webhook-id for the same subscription and event", async () => {
  const ids: string[] = [];
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const id = new Headers(init?.headers).get("webhook-id");
    assert.ok(id);
    ids.push(id);
    return new Response("ok", { status: 200 });
  }) as typeof fetch;

  const target = { id: "sub_test", url: "https://hooks.example.com/stockroom", secret: SECRET };
  await deliverWebhook(target, EVENT);
  await deliverWebhook(target, EVENT);
  await deliverWebhook({ ...target, id: "sub_other" }, EVENT);

  assert.strictEqual(ids.length, 3);
  assert.strictEqual(ids[0], ids[1], "a queue retry must send the same webhook-id");
  assert.notStrictEqual(ids[0], ids[2], "another subscription gets its own webhook-id");
});

test("a non-2xx answer is a failure the queue can retry", async () => {
  globalThis.fetch = (async () => new Response("nope", { status: 500 })) as typeof fetch;

  await assert.rejects(
    () =>
      deliverWebhook(
        { id: "sub_test", url: "https://hooks.example.com/stockroom", secret: SECRET },
        EVENT,
      ),
    (error: unknown) => error instanceof WebhookDeliveryError && /HTTP 500/.test(error.message),
  );
});

test("an unreachable endpoint fails without leaking its URL", async () => {
  globalThis.fetch = (async () => {
    throw new TypeError("fetch failed for https://hooks.example.com/stockroom?token=abc");
  }) as typeof fetch;

  await assert.rejects(
    () =>
      deliverWebhook(
        { id: "sub_test", url: "https://hooks.example.com/stockroom?token=abc", secret: SECRET },
        EVENT,
      ),
    (error: unknown) =>
      error instanceof WebhookDeliveryError &&
      !error.message.includes("hooks.example.com") &&
      !error.message.includes("token"),
  );
});

test("a target that fails the URL policy is refused before any request", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response("ok", { status: 200 });
  }) as typeof fetch;

  // A subscription stored before the policy existed is data, not a promise, so delivery
  // re-checks it. Nothing may leave the server for a refused address.
  await assert.rejects(
    () => deliverWebhook({ id: "sub_old", url: "http://127.0.0.1/hook", secret: SECRET }, EVENT),
    /must use https/,
  );
  assert.strictEqual(calls, 0);
});

test("a redirect answer is a failed delivery, never a followed one", async () => {
  globalThis.fetch = (async () =>
    new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } })) as typeof fetch;

  await assert.rejects(
    () =>
      deliverWebhook(
        { id: "sub_test", url: "https://hooks.example.com/stockroom", secret: SECRET },
        EVENT,
      ),
    (error: unknown) => error instanceof WebhookDeliveryError && /HTTP 302/.test(error.message),
  );
});
