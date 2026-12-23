// Queue name routing for the Worker's queue handler.
//
// Cloudflare gives a queue consumer only the batch's queue name. Each environment uses its
// own queue names (development: events-step-18, staging: events-step-18-staging,
// production: events-step-18-production), so the Worker reads the names from its own
// deployment vars instead of comparing against a hard-coded development name.
//
// A name that matches neither configured queue returns null. The caller must log and retry
// those messages rather than acknowledge them, so a misconfigured deployment cannot
// silently drop work.

export type QueueKind = "events" | "order-imports";

export interface QueueNames {
  EVENTS_QUEUE_NAME?: string;
  ORDER_IMPORTS_QUEUE_NAME?: string;
}

export function queueKind(queueName: string, env: QueueNames): QueueKind | null {
  if (env.EVENTS_QUEUE_NAME && queueName === env.EVENTS_QUEUE_NAME) return "events";
  if (env.ORDER_IMPORTS_QUEUE_NAME && queueName === env.ORDER_IMPORTS_QUEUE_NAME) {
    return "order-imports";
  }
  return null;
}
