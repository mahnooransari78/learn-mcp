import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { SalesStore } from "../sales/store";
import { widgetUri } from "../ui/widgets";
import { logDatabaseFailure, toolError } from "./errors";

const InputSchema = z.object({});

const OutputSchema = z.object({
  customers: z.array(
    z.object({
      customer_id: z.string(),
      name: z.string(),
      email: z.string(),
      city: z.string(),
    }),
  ),
  products: z.array(
    z.object({
      product_id: z.string(),
      name: z.string(),
      current_price: z.string(),
    }),
  ),
  today: z.string(),
});

// Opens the new-order form widget. It is read-only: it prepares the choices and the
// form's submit button calls create_order, so the same validation and transaction run
// as when the model calls create_order directly.
export function registerShowOrderForm(server: McpServer, store: SalesStore) {
  registerAppTool(
    server,
    "show_order_form",
    {
      title: "Show order form",
      description:
        "Open a fillable new-order form (MCP Apps widget) for the company. Use it when the " +
        "user wants to enter an order themselves or check the details before saving: 'open " +
        "the order form', 'let me type in an order', 'show me a form to add an order'. The " +
        "form offers the company's customers and products (up to 50 of each) and today's " +
        "date; its submit button calls create_order through the host, so the same validation " +
        "and tenant checks run, and the reply shows the saved order. " +
        "This tool only loads the choices and saves nothing: it is read-only. In a client " +
        "that cannot render MCP Apps it returns the same data as text. When the user has " +
        "already dictated a complete order in chat and just wants it saved, call " +
        "create_order directly instead.",
      inputSchema: InputSchema,
      outputSchema: OutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: widgetUri("order-form") } },
    },
    async () => {
      try {
        const options = await store.getOrderFormOptions();
        const text =
          `Order form ready: ${options.customers.length} ` +
          `customer${options.customers.length === 1 ? "" : "s"} and ` +
          `${options.products.length} ` +
          `product${options.products.length === 1 ? "" : "s"}. Today is ${options.today}. ` +
          "Nothing has been saved yet.";

        return {
          content: [{ type: "text" as const, text }],
          structuredContent: options,
        };
      } catch (error) {
        logDatabaseFailure("show_order_form", error);
        return toolError("Failed to load the order form. Try again in a moment.");
      }
    },
  );
}
