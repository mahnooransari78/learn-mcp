// The producer side of Events: turn a saved order into zero, one or two queue messages.
//
// Emitting never fails the tool call. The order is already committed when this runs, so a
// queue outage must not tell the model the order failed: it would retry and create a
// duplicate. A failed enqueue is logged and the call still succeeds. The trade-off is that
// an event can be lost during that outage: the durable event log is written by the Queue
// consumer, so a message that never reaches the queue never reaches the log either. A
// transactional outbox would close that gap, and it is deliberately out of scope here.

import type { CreatedOrderReport } from "../sales/store";
import type { Identity } from "../tenant";
import { tenantEnvelope } from "../tenant";
import {
  ORDER_CREATED,
  SALES_THRESHOLD_REACHED,
  eventDefinition,
  orderCreatedEventId,
  salesThresholdReachedEventId,
  type EventOccurrence,
} from "./catalog";
import { sendEventMessage, type EventMessage } from "./messages";
import { crossedThreshold } from "./threshold";
import { safeErrorMessage } from "../tools/errors";

export interface EventEmitter {
  // Fires when create_order or submit_draft commits. Produces order.created, plus
  // sales.threshold_reached when this order is the one that takes the month across its
  // target.
  orderCreated(report: CreatedOrderReport): Promise<void>;
}

export function createEventEmitter(
  queue: Queue<EventMessage>,
  identity: Identity,
  requestId: string,
  queueName: string,
): EventEmitter {
  const tenant = tenantEnvelope(identity, requestId);

  // Payloads are built here, from the committed order, and validated against the catalog
  // before they leave. If the runtime shape ever drifts from the published schema, the
  // event is dropped with a log line instead of putting an unvalidated body on the wire.
  async function publish(event: EventOccurrence): Promise<void> {
    const definition = eventDefinition(event.name);
    const parsed = definition?.payload.safeParse(event.data);
    if (!definition || !parsed?.success) {
      console.error("Dropped an event that did not match its published payload schema", {
        operation: "events.publish.invalid",
        name: event.name,
      });
      return;
    }

    try {
      await sendEventMessage(
        queue,
        tenant,
        { ...event, data: parsed.data as Record<string, unknown> },
        queueName,
      );
    } catch (error) {
      console.error("Failed to enqueue an event", {
        operation: "events.publish.enqueue",
        name: event.name,
        error: safeErrorMessage(error),
      });
    }
  }

  return {
    async orderCreated(report) {
      const timestamp = new Date().toISOString();
      const order = report.order;

      await publish({
        eventId: orderCreatedEventId(identity.orgId, order.order_id),
        name: ORDER_CREATED,
        timestamp,
        data: {
          orderId: order.order_id,
          orderDate: order.order_date,
          customerId: order.customer_id,
          customerName: order.customer_name,
          total: order.total,
          currency: report.currency,
          lineCount: order.items.length,
        },
      });

      // The store compared the month's total before and after the insert in the same
      // transaction. A concurrent order at the boundary can produce the same crossing
      // twice, but both carry the same eventId, so the log and the subscribers keep one.
      if (crossedThreshold(report.monthTotalBefore, report.monthTotal, report.salesThreshold)) {
        await publish({
          eventId: salesThresholdReachedEventId(identity.orgId, report.month),
          name: SALES_THRESHOLD_REACHED,
          timestamp,
          data: {
            period: report.month,
            total: report.monthTotal,
            threshold: report.salesThreshold,
            currency: report.currency,
            crossedAt: timestamp,
          },
        });
      }
    },
  };
}
