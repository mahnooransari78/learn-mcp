// Webhook delivery: one POST per occurrence, signed the way Standard Webhooks expects.
//
// The receiver verifies the signature before it trusts anything in the body. The secret is
// the client's: it arrived with events/subscribe and lives only in that user's Durable
// Object. Nothing here generates or stores a secret.
//
// Retries belong to the Queue, not to this function. A non-2xx response throws, the consumer
// collects the failure, and the message is retried; because the eventId is not recorded
// until a 2xx, a later attempt sends the event again. Delivery is at least once.

import type { EventOccurrence } from "./catalog";
import { assertSafeFetchUrl } from "../safe-fetch-url";

export interface WebhookTarget {
  id: string;
  url: string;
  secret: string;
}

export class WebhookDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookDeliveryError";
  }
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// `v1,` + base64(HMAC-SHA256(secret, "<webhook-id>.<webhook-timestamp>.<body>")).
// Exported so a test can verify the receiver side of the contract without a network call.
export async function signWebhook(
  secret: string,
  webhookId: string,
  timestamp: string,
  body: string,
): Promise<string> {
  if (!secret.startsWith("whsec_")) throw new Error("A webhook secret must start with whsec_.");
  const keyBytes = base64ToBytes(secret.slice("whsec_".length));
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = new TextEncoder().encode(`${webhookId}.${timestamp}.${body}`);
  const signature = await crypto.subtle.sign("HMAC", key, signed);
  return `v1,${bytesToBase64(new Uint8Array(signature))}`;
}

export async function deliverWebhook(
  target: WebhookTarget,
  event: EventOccurrence,
): Promise<void> {
  // Re-check the address at delivery: the subscription may be older than this policy, and
  // the stored value is data, not a promise. A refusal is a delivery failure the Queue
  // records, never a reason to POST anyway.
  assertSafeFetchUrl(target.url, "The webhook URL");

  // webhook-id identifies the delivered message, not the event. The Queue retries the same
  // occurrence by calling this function again, so the id is derived from the subscription
  // and the eventId rather than randomised: every attempt sends the same id, and a receiver
  // that logs webhook-id can drop the duplicate. Another subscription gets its own id.
  const webhookId = `msg_${target.id}_${event.eventId}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({
    eventId: event.eventId,
    name: event.name,
    timestamp: event.timestamp,
    data: event.data,
    // This server does not replay a webhook from a cursor, so there is no watermark to
    // persist. Poll delivery is where cursors are meaningful (see src/events/log.ts).
    cursor: null,
  });
  const signature = await signWebhook(target.secret, webhookId, timestamp, body);

  let response: Response;
  try {
    response = await fetch(target.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "webhook-id": webhookId,
        "webhook-timestamp": timestamp,
        "webhook-signature": signature,
        "x-mcp-subscription-id": target.id,
      },
      body,
      // A redirect would turn a checked address into an unchecked one: a 30x is a failed
      // delivery, never followed.
      redirect: "manual",
      // A webhook endpoint that does not answer quickly is treated as failed and retried.
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    // Never log the URL: it is the user's endpoint, and a URL can carry a token.
    throw new WebhookDeliveryError(
      `The webhook could not be reached: ${error instanceof Error ? error.name : "unknown error"}.`,
    );
  }

  if (!response.ok) {
    throw new WebhookDeliveryError(`The webhook answered with HTTP ${response.status}.`);
  }
}
