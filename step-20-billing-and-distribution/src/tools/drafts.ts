import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { confirmableOutput, confirmationTokenSchema, type ConfirmationService } from "../confirmation";
import type { EventEmitter } from "../events/emit";
import { OrderValidationError, type CreatedOrder, type CreatedOrderReport, type DraftAddLookup, type SalesStore } from "../sales/store";
import { currentUserState } from "../user-state/client";
import {
  draftView,
  missingDraftFields,
  type AddItemsResult,
  type Draft,
  type DraftView,
} from "../user-state/draft";
import { widgetUri } from "../ui/widgets";
import { CreatedOrderOutputSchema, renderCreatedOrder } from "./create-order";
import type { AppToolConfig } from "./app-tool-config";
import { dateOnly, isCalendarDate } from "./date-range";
import { logDatabaseFailure, logDurableObjectFailure, toolError } from "./errors";
import { UNTRUSTED_INLINE_NOTICE, untrustedInline } from "../untrusted";
import { enforceWriteLimit } from "./write-limit";

const MAX_LINE_QUANTITY = 100_000;

const DraftLineOutputSchema = z.object({
  product_id: z.string(),
  product_name: z.string(),
  unit_price: z.string(),
  quantity: z.number().int(),
  line_total: z.string(),
});

const DraftViewSchema = z.object({
  items: z.array(DraftLineOutputSchema),
  customer_id: z.string().nullable(),
  customer_name: z.string().nullable(),
  order_date: z.string().nullable(),
  source_ref: z.string().nullable(),
  missing: z.array(z.enum(["customer_id", "order_date", "source_ref"])),
  estimated_total: z.string(),
  updated_at: z.string(),
});

const ViewDraftOutputSchema = z.object({ draft: DraftViewSchema.nullable() });
const ClearDraftOutputSchema = confirmableOutput(z.object({ cleared: z.literal(true) }));
const EmptyInputSchema = z.object({});
const ClearDraftInputSchema = z.object({ confirmation_token: confirmationTokenSchema });
const ORDER_FORM_WIDGET = { ui: { resourceUri: widgetUri("order-form") } } as const;

const AddInputSchema = z
  .object({
    items: z
      .array(
        z.object({
          product_id: z
            .string()
            .uuid()
            .describe("Product to add. Get ids from get_sales_summary or list_orders."),
          quantity: z
            .number()
            .int()
            .min(1)
            .max(MAX_LINE_QUANTITY)
            .describe("Units to add: a whole number from 1 to 100,000."),
        }),
      )
      .max(50)
      .default([])
      .describe(
        "Products to add. The same product may appear more than once; the quantities are combined. " +
          "Leave empty when changing only the customer, date or reference.",
      ),
    customer_id: z
      .string()
      .uuid()
      .optional()
      .describe("Customer for the order. Get ids from get_sales_summary by customer."),
    order_date: dateOnly.optional().describe("The date of the sale (YYYY-MM-DD)."),
    source_ref: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .describe(
        "Your reference for this order, unique within the company (for example PO-1042).",
      ),
  })
  .refine((input) => !input.order_date || isCalendarDate(input.order_date), {
    message: "order_date must be a real calendar date, for example 2025-03-31.",
    path: ["order_date"],
  })
  .refine(
    (input) =>
      input.items.length > 0 ||
      input.customer_id !== undefined ||
      input.order_date !== undefined ||
      input.source_ref !== undefined,
    {
      message: "Add at least one item, or set customer_id, order_date or source_ref.",
      path: ["items"],
    },
  );

function renderDraft(view: DraftView): string {
  const count = view.items.length;
  const parts = [
    `Draft: ${count} line${count === 1 ? "" : "s"}, estimated total ${view.estimated_total}.`,
    UNTRUSTED_INLINE_NOTICE,
    view.customer_id
      ? `Customer: ${untrustedInline(view.customer_name ?? "unknown")} (customer_id ${view.customer_id}).`
      : "Customer: not set.",
    view.order_date ? `Order date: ${view.order_date}.` : "Order date: not set.",
    view.source_ref ? `Reference: ${untrustedInline(view.source_ref)}.` : "Reference: not set.",
    ...view.items.map(
      (line) =>
        `- ${line.quantity} x ${untrustedInline(line.product_name)} (product_id ${line.product_id}) ` +
        `at ${line.unit_price} = ${line.line_total}`,
    ),
    view.missing.length === 0
      ? "Ready to submit with submit_draft."
      : `Missing before submit: ${view.missing.join(", ")}.`,
    "Prices are checked again when you submit.",
  ];
  return parts.join("\n");
}

export function registerDraftTools(
  server: McpServer,
  confirmation: ConfirmationService,
  store: SalesStore,
  emitter?: EventEmitter,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  const addConfig: AppToolConfig<typeof AddInputSchema, typeof DraftViewSchema> = {
    title: "Add to draft order",
    description:
      "Add products to, or update the header of, the signed-in user's draft order and open " +
      "the draft order form widget (MCP Apps). Use when the user builds an order over several " +
      "messages: the draft survives between calls and belongs only to that user in that " +
      "company. Items with the same product_id are combined. Optionally set customer_id, " +
      "order_date and source_ref, or call with only those fields to change the header without " +
      "adding products. view_draft lists any fields still missing. This saves the draft only, " +
      "not an order in the business database. Use submit_draft to save the order.",
    inputSchema: AddInputSchema,
    outputSchema: DraftViewSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    _meta: ORDER_FORM_WIDGET,
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "add_to_draft",
    addConfig,
    async (input) => {
      const limited = await enforceWriteLimit("add_to_draft");
      if (limited) return limited;

      // Combine duplicate lines before the lookup, so one product is checked once.
      const quantities = new Map<string, number>();
      for (const item of input.items) {
        const combined = (quantities.get(item.product_id) ?? 0) + item.quantity;
        if (combined > MAX_LINE_QUANTITY) {
          return toolError(
            `The combined quantity for one product cannot exceed ${MAX_LINE_QUANTITY.toLocaleString("en-US")}.`,
          );
        }
        quantities.set(item.product_id, combined);
      }
      const productIds = [...quantities.keys()];

      // A date/reference-only update needs no database at all. Only ask Neon when there
      // are products to resolve or a customer to check.
      let lookup: DraftAddLookup = {
        products: [],
        customer_exists: true,
        customer_name: null,
      };
      if (productIds.length > 0 || input.customer_id) {
        try {
          lookup = await store.resolveDraftAdd(productIds, input.customer_id);
        } catch (error) {
          logDatabaseFailure("add_to_draft", error);
          return toolError("Failed to check those products. Try again in a moment.");
        }
      }

      if (lookup.products.length !== productIds.length) {
        return toolError(
          "One or more product_id values are not products of this company. " +
            "Call get_sales_summary by product to find valid ids.",
        );
      }
      if (!lookup.customer_exists) {
        return toolError(
          "That customer_id is not a customer of this company. " +
            "Call get_sales_summary by customer to find a valid id.",
        );
      }

      const products = new Map(lookup.products.map((product) => [product.product_id, product]));
      const incoming = productIds.map((productId) => {
        const product = products.get(productId);
        if (!product) {
          // The length check above makes this unreachable; keep the type honest anyway.
          throw new Error("A product disappeared between validation and use");
        }
        return {
          product_id: productId,
          product_name: product.name,
          unit_price: product.current_price,
          quantity: quantities.get(productId) ?? 0,
        };
      });

      let result: AddItemsResult;
      try {
        result = await currentUserState().addItems(incoming, {
          customer_id: input.customer_id,
          customer_name: lookup.customer_name ?? undefined,
          order_date: input.order_date,
          source_ref: input.source_ref,
        });
      } catch (error) {
        logDurableObjectFailure("add_to_draft", error);
        return toolError("Failed to save the draft. Try again in a moment.");
      }

      if (!result.ok) return toolError(result.message);

      const view = draftView(result.draft);
      return {
        content: [{ type: "text" as const, text: renderDraft(view) }],
        structuredContent: view,
        _meta: ORDER_FORM_WIDGET,
      };
    },
  );

  const viewDraftConfig: AppToolConfig<typeof EmptyInputSchema, typeof ViewDraftOutputSchema> = {
    title: "View draft order",
    description:
      "Show the signed-in user's current draft order (or that there is no draft yet) in the " +
      "order form widget (MCP Apps): lines, quantities, price snapshots, estimated total, " +
      "customer, date, reference and which fields are still missing before submit. " +
      "Read-only. Prices are checked again when the order is submitted.",
    inputSchema: EmptyInputSchema,
    outputSchema: ViewDraftOutputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: ORDER_FORM_WIDGET,
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "view_draft",
    viewDraftConfig,
    async () => {
      let draft: Draft | null;
      try {
        draft = await currentUserState().getDraft();
      } catch (error) {
        logDurableObjectFailure("view_draft", error);
        return toolError("Failed to read the draft. Try again in a moment.");
      }

      if (!draft) {
        return {
          content: [
            {
              type: "text" as const,
              text: "No draft yet. Use add_to_draft to start one.",
            },
          ],
          structuredContent: { draft: null },
          _meta: ORDER_FORM_WIDGET,
        };
      }

      const view = draftView(draft);
      return {
        content: [{ type: "text" as const, text: renderDraft(view) }],
        structuredContent: { draft: view },
        _meta: ORDER_FORM_WIDGET,
      };
    },
  );

  const clearDraftConfig: AppToolConfig<typeof ClearDraftInputSchema, typeof ClearDraftOutputSchema> = {
    title: "Clear draft order",
    description:
      "Delete the signed-in user's draft order and update the order form widget (MCP Apps). " +
      "Use this when the user wants to start over. It does not delete any order already saved " +
      "in the business database. The person is asked to confirm, and to type CLEAR back, " +
      "before the draft is deleted.",
    inputSchema: ClearDraftInputSchema,
    outputSchema: ClearDraftOutputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: ORDER_FORM_WIDGET,
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "clear_draft",
    clearDraftConfig,
    async ({ confirmation_token }, ctx) => {
      // Deleting a draft throws away work that has not been saved anywhere else, so the
      // person is asked first. Nothing else can read the draft back.
      const gate = await confirmation.check({
        ctx,
        token: confirmation_token,
        action: {
          tool: "clear_draft",
          args: {},
          summary:
            "Delete your current draft order, including every line and header field in it. " +
            "Orders already saved are not touched, and a deleted draft cannot be restored.",
          word: "CLEAR",
          wordLabel: "Confirmation word",
        },
      });
      if (!gate.confirmed) return gate.result;

      const limited = await enforceWriteLimit("clear_draft");
      if (limited) return limited;

      try {
        await currentUserState().clearDraft();
        return {
          content: [{ type: "text" as const, text: "Draft cleared. No saved order was changed." }],
          structuredContent: { cleared: true as const },
          _meta: ORDER_FORM_WIDGET,
        };
      } catch (error) {
        logDurableObjectFailure("clear_draft", error);
        return toolError("Failed to clear the draft. Try again in a moment.");
      }
    },
  );

  const submitDraftConfig: AppToolConfig<typeof EmptyInputSchema, typeof CreatedOrderOutputSchema> = {
    title: "Submit draft order",
    description:
      "Save the signed-in user's draft as a real sales order and show the saved order in the " +
      "order form widget (MCP Apps). It requires a customer_id, order_date and source_ref on " +
      "the draft, and at least one line. It runs the same validation and transaction as " +
      "create_order, with current prices, and clears the draft only after the order is saved. " +
      "If validation fails, the draft stays so the user can fix it. Only when the user asks " +
      "to submit the draft; otherwise create the order directly.",
    inputSchema: EmptyInputSchema,
    outputSchema: CreatedOrderOutputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    _meta: ORDER_FORM_WIDGET,
    ...(scopeChallenge ? { scopeChallenge } : {}),
  };
  registerAppTool(
    server,
    "submit_draft",
    submitDraftConfig,
    async () => {
      const limited = await enforceWriteLimit("submit_draft");
      if (limited) return limited;

      const userState = currentUserState();
      let draft: Draft | null;
      try {
        draft = await userState.getDraft();
      } catch (error) {
        logDurableObjectFailure("submit_draft", error);
        return toolError("Failed to read the draft. Try again in a moment.");
      }

      if (!draft || draft.items.length === 0) {
        return toolError("There is no draft to submit. Use add_to_draft to add products first.");
      }

      const { customer_id, order_date, source_ref } = draft;
      if (!customer_id || !order_date || !source_ref) {
        return toolError(
          `The draft is missing ${missingDraftFields(draft).join(", ")}. ` +
            "Add the missing details with add_to_draft, then try again.",
        );
      }

      let report: CreatedOrderReport;
      try {
        report = await store.createOrderWithThreshold({
          customer_id,
          order_date,
          source_ref,
          items: draft.items.map((line) => ({
            product_id: line.product_id,
            quantity: line.quantity,
          })),
        });
      } catch (error) {
        if (error instanceof OrderValidationError) {
          return toolError(error.message);
        }
        logDatabaseFailure("submit_draft", error);
        return toolError(
          "Failed to save the draft as an order. Nothing was saved and the draft is still here. " +
            "Try again in a moment.",
        );
      }

      const order: CreatedOrder = report.order;

      // The order is committed. Clearing can still fail, but returning an error now would
      // invite a retry that looks like a second order, so report success and explain.
      let cleared = true;
      try {
        await userState.clearDraft();
      } catch (error) {
        cleared = false;
        logDurableObjectFailure("submit_draft.clear", error);
      }

      const note = cleared
        ? "The draft has been cleared."
        : "The order was saved, but the draft could not be cleared. Call clear_draft before starting another draft.";

      // submit_draft is the other way an order is saved, so it emits the same events as
      // create_order. The emitter only enqueues and never throws.
      await emitter?.orderCreated(report);

      return {
        content: [
          { type: "text" as const, text: `${renderCreatedOrder(order)}\n${note}` },
        ],
        structuredContent: order,
        _meta: ORDER_FORM_WIDGET,
      };
    },
  );
}
