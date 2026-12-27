import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { ORDER_CREATED, SALES_THRESHOLD_REACHED, type EventName } from "../events/catalog";
import { nextStepsFor } from "../events/follow-up";
import { recentEvents } from "../events/log";
import type { TenantContext } from "../db/tenant";
import { summariseEvent } from "../user-state/events";
import { UNTRUSTED_INLINE_NOTICE } from "../untrusted";
import { logDatabaseFailure, toolError } from "./errors";

// The fallback for clients without Events support. It reads the same durable log that poll
// delivery reads, scoped to the signed-in company, and returns the newest events first.
//
// This is deliberately a normal tool: Claude has no Events support today, and ChatGPT's is
// webhook-only. A manager can still ask "what happened today?" and get an answer.
//
// It is also the example flow for prompt 5 of this step: every event carries nextSteps, the
// tools that act on it. A threshold crossing points at the sales chart widget
// (get_sales_summary) and the full-year report Task (start_sales_report); a new order points
// at the orders table. The model calls one of them, and the client shows the widget or the
// task exactly as it would if the user had asked directly.

const FollowUpSchema = z.object({
  tool: z.enum(["list_orders", "get_sales_summary", "start_sales_report"]),
  arguments: z.record(z.string(), z.union([z.string(), z.number()])),
  reason: z.string(),
});

const InputSchema = z.object({
  name: z
    .enum([ORDER_CREATED, SALES_THRESHOLD_REACHED])
    .optional()
    .describe("Only show this event type. Omit to see every event this company publishes."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(20)
    .describe("How many of the most recent events to return (1 to 50)."),
});

const OutputSchema = z.object({
  count: z.number().int(),
  events: z.array(
    z.object({
      eventId: z.string(),
      name: z.string(),
      timestamp: z.string(),
      data: z.record(z.string(), z.unknown()),
      nextSteps: z.array(FollowUpSchema),
    }),
  ),
});

function describeNextStep(step: ReturnType<typeof nextStepsFor>[number]): string {
  const args = Object.entries(step.arguments)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join(", ");
  return `${step.tool}(${args}) to ${step.reason.charAt(0).toLowerCase()}${step.reason.slice(1)}`;
}

export function registerListRecentEvents(server: McpServer, tenantCtx: TenantContext, scopeChallenge?: ScopeChallengeHandler): void {
  server.registerTool(
    "list_recent_events",
    {
      title: "List recent events",
      description:
        "Use when the user asks what's new, what changed or what happened in the company or in sales " +
        "since a time (for example 'what's new since yesterday'). " +
        "Read recent business events for the signed-in company, newest first: order.created " +
        "when a sales order was saved, and sales.threshold_reached when a month first passed " +
        "its target. Use this when the client cannot receive Events, or to catch up on what " +
        "happened while nobody was asking. Each event carries its id, so a repeat can be " +
        "ignored, and nextSteps names the tool that acts on it: get_sales_summary opens the " +
        "sales chart, list_orders the orders table, and start_sales_report starts the " +
        "full-year report task. It returns text only and opens no widget. Call that tool " +
        "when the user wants to see or act on the event.",
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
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
        const events = await recentEvents(tenantCtx, {
          ...(input.name ? { name: input.name as EventName } : {}),
          limit: input.limit,
        });

        const payload = events.map((event) => {
          const nextSteps = nextStepsFor({ name: event.name, data: event.data });
          return {
            eventId: event.eventId,
            name: event.name,
            timestamp: event.timestamp,
            data: event.data,
            nextSteps,
            // The text keeps the same facts in a form a model reads cheaply: one line per
            // event plus one line naming the next tool.
            summary:
              `${event.timestamp} | ${event.name} | ${event.eventId}\n  ` +
              summariseEvent(event) +
              (nextSteps.length > 0
                ? `\n  Next: ${nextSteps.map(describeNextStep).join(" Or ")}.`
                : ""),
          };
        });

        const text =
          payload.length === 0
            ? "No events have been recorded for this company yet."
            : `${UNTRUSTED_INLINE_NOTICE}\n${payload.map((event) => event.summary).join("\n")}`;

        return {
          content: [{ type: "text" as const, text }],
          structuredContent: {
            count: events.length,
            events: payload.map((event) => ({
              eventId: event.eventId,
              name: event.name,
              timestamp: event.timestamp,
              data: event.data,
              nextSteps: event.nextSteps,
            })),
          },
        };
      } catch (error) {
        logDatabaseFailure("list_recent_events", error);
        return toolError(
          "Could not read the event log. If this is a new database, run the migrations. Otherwise try again in a moment.",
        );
      }
    },
  );
}
