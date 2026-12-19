import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import type { ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { SalesStore } from "../sales/store";
import { widgetUri } from "../ui/widgets";
import type { AppToolConfig } from "./app-tool-config";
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
export function registerShowOrderForm(server: McpServer, store: SalesStore, scopeChallenge?: ScopeChallengeHandler) {
  const config: AppToolConfig<typeof InputSchema, typeof OutputSchema> = {
    title: "Show order form",
    description:
      "Open a fillable new-order form (MCP Apps widget) for the company. The form offers the " +
      "company's customers and products (up to 50 of each) and today's date; its submit " +
      "button calls create_order through the host, so the same validation and tenant checks " +
      "run. It loads the choices and saves nothing. A client that cannot render MCP Apps " +
      "receives the same data as text. Read-only.",
    inputSchema: InputSchema,
    outputSchema: OutputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: { ui: { resourceUri: widgetUri("order-form") } },
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "show_order_form",
    config,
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
