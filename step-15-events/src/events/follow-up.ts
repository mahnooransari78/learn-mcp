// Which tool turns an event into something a person can see?
//
// An event is a fact, not a command: the server never starts a report or opens a chart on
// its own. What it can do is say which tool would act on the fact, so a model that receives
// an event (or reads it through list_recent_events) knows the next step without guessing.
// This is the "events lead to tasks and widgets" link in step 15: the same event names the
// widget tool (get_sales_summary, list_orders) or the Task-backed tool (start_sales_report).
//
// The suggestions are plain data, deliberately limited to tool names this server registers.
// The model still decides, and the user still sees a normal tool call with its normal widget.
//
// An example flow, end to end:
//
//   1. A 12,500.00 order commits on 2026-12-12 and takes December past its 500,000.00 target.
//      create_order returns normally; the emitter puts sales.threshold_reached on the Queue.
//   2. The Queue writes the event to the company log and POSTs it to webhook subscribers.
//   3. The model reads it (from the event, or by calling list_recent_events) and finds
//      nextSteps: get_sales_summary for 2026-12-01 to 2026-12-31, and start_sales_report
//      for 2026.
//   4. Calling get_sales_summary opens the sales-chart widget. Calling start_sales_report
//      returns a task handle and the task-status widget, after the user agrees to the paid
//      run. The event itself never starts either one.

import {
  ORDER_CREATED,
  SALES_THRESHOLD_REACHED,
  type EventName,
} from "./catalog";

export type FollowUpTool = "list_orders" | "get_sales_summary" | "start_sales_report";

export interface EventFollowUp {
  tool: FollowUpTool;
  arguments: Record<string, string | number>;
  reason: string;
}

// The first and last day of a YYYY-MM period, as the date tool schemas expect. UTC is used
// so the month never shifts by a day depending on the machine running the Worker.
export function monthBounds(period: string): { start_date: string; end_date: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  if (!match) throw new Error(`Not a month: ${period}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) throw new Error(`Not a month: ${period}`);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    start_date: `${match[1]}-${match[2]}-01`,
    end_date: `${match[1]}-${match[2]}-${String(lastDay).padStart(2, "0")}`,
  };
}

// The order.created payload carries the customer and the order date, which is enough to
// open the orders table for that customer and the sales chart for that month.
//
// sales.threshold_reached carries the month, so it opens that month's chart and points at
// the full-year report Task. Starting the report spends paid background compute, so it is
// only ever a suggestion here; the tool's own description tells the model to ask first.
export function nextStepsFor(event: {
  name: EventName;
  data: Record<string, unknown>;
}): EventFollowUp[] {
  if (event.name === ORDER_CREATED) {
    const customerId = event.data.customerId;
    const orderDate = event.data.orderDate;
    if (typeof customerId !== "string" || typeof orderDate !== "string") return [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(orderDate)) return [];

    return [
      {
        tool: "list_orders",
        arguments: { customer_id: customerId },
        reason: "Open the orders table for this customer.",
      },
      {
        tool: "get_sales_summary",
        arguments: { by: "month", ...monthBounds(orderDate.slice(0, 7)) },
        reason: "Open the sales chart for the month this order belongs to.",
      },
    ];
  }

  if (event.name === SALES_THRESHOLD_REACHED) {
    const period = event.data.period;
    if (typeof period !== "string") return [];
    try {
      return [
        {
          tool: "get_sales_summary",
          arguments: { by: "month", ...monthBounds(period) },
          reason: "Open the sales chart for the month that crossed its target.",
        },
        {
          tool: "start_sales_report",
          arguments: { year: Number(period.slice(0, 4)) },
          reason: "Start the full-year report task for the year containing that month.",
        },
      ];
    } catch {
      return [];
    }
  }

  return [];
}
