import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { OrderValidationError } from "../sales/store";
import type { CreatedOrder, SalesStore } from "../sales/store";
import { dateOnly, isCalendarDate } from "./date-range";
import { logDatabaseFailure, toolError } from "./errors";

const LineSchema = z.object({
  product_id: z
    .string()
    .uuid()
    .describe("Product to sell. Get ids from get_sales_summary or list_orders."),
  quantity: z
    .number()
    .int()
    .min(1)
    .max(100_000)
    .describe("Units ordered: a whole number from 1 to 100,000."),
});

const InputSchema = z
  .object({
    customer_id: z
      .string()
      .uuid()
      .describe("Customer placing the order. Get ids from get_sales_summary by customer."),
    order_date: dateOnly.describe("The date of the sale (YYYY-MM-DD)."),
    source_ref: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .describe(
        "Your reference for this order, unique within the company (for example PO-1042). " +
          "It is how you find the order later, so make it recognisable.",
      ),
    items: z
      .array(LineSchema)
      .min(1)
      .max(100)
      .describe("Order lines. List each product once, with its quantity."),
  })
  .refine((input) => isCalendarDate(input.order_date), {
    message: "order_date must be a real calendar date, for example 2025-03-31.",
    path: ["order_date"],
  })
  .refine(
    (input) => new Set(input.items.map((item) => item.product_id)).size === input.items.length,
    {
      message: "Each product may appear only once. Combine duplicate lines into one quantity.",
      path: ["items"],
    },
  );

const OutputSchema = z.object({
  order_id: z.string(),
  order_date: z.string(),
  source_ref: z.string(),
  customer_id: z.string(),
  customer_name: z.string(),
  items: z.array(
    z.object({
      line_number: z.number().int(),
      product_id: z.string(),
      product_name: z.string(),
      quantity: z.number().int(),
      unit_price: z.string(),
      line_total: z.string(),
    }),
  ),
  total: z.string(),
});

function renderCreatedOrder(order: CreatedOrder): string {
  const count = order.items.length;
  const header =
    `Created order ${order.source_ref} for ${order.customer_name} on ${order.order_date} ` +
    `(${count} line${count === 1 ? "" : "s"}, order_id ${order.order_id}).`;
  const lines = order.items.map(
    (item) =>
      `- ${item.line_number}. ${item.product_name} (product_id ${item.product_id}) | ` +
      `${item.quantity} x ${item.unit_price} = ${item.line_total}`,
  );
  return [header, ...lines, `Total: ${order.total}`].join("\n");
}

export function registerCreateOrder(server: McpServer, store: SalesStore) {
  server.registerTool(
    "create_order",
    {
      title: "Create order",
      description:
        "Create a sales order for the signed-in company and save it in one transaction. " +
        "It copies each product's current price into the order line, so the price is frozen " +
        "at sale time; it does not change the catalog price or edit existing orders. " +
        "customer_id and product_id come from get_sales_summary, and source_ref must be " +
        "unique within the company. If validation fails, nothing is saved and the error " +
        "explains how to fix the call. " +
        "Call it when the user has given every field in chat and wants the order saved. When " +
        "the user would rather enter the details themselves, call show_order_form and let " +
        "the form submit this tool.",
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        const order = await store.createOrder(input);
        return {
          content: [{ type: "text" as const, text: renderCreatedOrder(order) }],
          structuredContent: order,
        };
      } catch (error) {
        if (error instanceof OrderValidationError) {
          return toolError(error.message);
        }
        logDatabaseFailure("create_order", error);
        return toolError(
          "Failed to create the order. Nothing was saved. Try again in a moment.",
        );
      }
    },
  );
}
