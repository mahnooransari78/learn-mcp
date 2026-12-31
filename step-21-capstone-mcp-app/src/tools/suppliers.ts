import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { TenantContext } from "../db/tenant";
import {
  createSupplier,
  listSuppliers,
  updateSupplier,
  type UpdateSupplierPatch,
} from "../inventory/suppliers";
import { SupplierSchema, cursorSchema, idSchema } from "../inventory/schemas";
import type { Identity } from "../tenant";
import { UNTRUSTED_INLINE_NOTICE, untrustedInline } from "../untrusted";
import { enforceWriteLimit } from "./write-limit";
import { inventoryFailure, managerOnly } from "./inventory-helpers";

const contactEmailSchema = z
  .string()
  .trim()
  .email()
  .max(320)
  .describe("Supplier contact email address.");

const contactPhoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .describe("Supplier contact phone number.");

const paymentTermsSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .describe("Payment terms, for example Net 30.");

const notesSchema = z
  .string()
  .trim()
  .max(1000)
  .describe("Optional notes about the supplier.");

const ListSuppliersInput = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("Match supplier name, contact email or payment terms (case-insensitive)."),
  cursor: cursorSchema,
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(25)
    .describe("Page size from 1 to 50 (default 25)."),
});

const ListSuppliersOutput = z.object({
  suppliers: z.array(SupplierSchema),
  count: z.number().int(),
  next_cursor: z.string().nullable(),
});

export function registerListSuppliers(
  server: McpServer,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "list_suppliers",
    {
      title: "List suppliers",
      description:
        "List this company's suppliers with contact details, lead time, payment terms, notes " +
        "and how many products each supplies. Search and paginate with a cursor. Read-only, " +
        "scoped to the signed-in company.",
      inputSchema: ListSuppliersInput,
      outputSchema: ListSuppliersOutput,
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
        const page = await listSuppliers(tenantCtx, {
          query: input.query,
          cursor: input.cursor,
          limit: input.limit,
        });
        const lines = page.suppliers.map(
          (supplier) =>
            `${supplier.id} | ${untrustedInline(supplier.name)} | ` +
            `${supplier.contact_email ? untrustedInline(supplier.contact_email) : "no email"} | ` +
            `${supplier.contact_phone ? untrustedInline(supplier.contact_phone) : "no phone"} | ` +
            `lead time ${supplier.lead_time_days} days | ` +
            `${supplier.payment_terms ? untrustedInline(supplier.payment_terms) : "no payment terms"} | ` +
            `${supplier.product_count} products`,
        );
        const text =
          page.suppliers.length === 0
            ? "No suppliers matched in this company."
            : [
                UNTRUSTED_INLINE_NOTICE,
                `Suppliers (${page.suppliers.length} shown; id | name | contact | lead time | terms | products):`,
                ...lines,
                page.nextCursor
                  ? `More results are available: call again with cursor "${page.nextCursor}".`
                  : "No more results.",
              ].join("\n");
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: {
            suppliers: page.suppliers,
            count: page.suppliers.length,
            next_cursor: page.nextCursor,
          },
        };
      } catch (error) {
        return inventoryFailure(
          "list_suppliers",
          error,
          "Could not list suppliers. Try again in a moment.",
        );
      }
    },
  );
}

const CreateSupplierInput = z.object({
  name: z.string().trim().min(1).max(200).describe("Unique supplier name in this company."),
  contact_email: contactEmailSchema.nullable().optional().describe("Optional contact email."),
  contact_phone: contactPhoneSchema.nullable().optional().describe("Optional contact phone."),
  lead_time_days: z
    .number()
    .int()
    .min(0)
    .max(365)
    .default(5)
    .describe("Typical days from order to delivery (0 to 365, default 5)."),
  payment_terms: paymentTermsSchema.nullable().optional().describe("Optional payment terms."),
  notes: notesSchema.nullable().optional().describe("Optional notes about the supplier."),
});

const SupplierOutput = z.object({ supplier: SupplierSchema });

export function registerCreateSupplier(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "create_supplier",
    {
      title: "Create a supplier",
      description:
        "Manager-only. Creates a supplier in this company with contact details, lead time " +
        "and payment terms. Supplier names are unique per company. Staff get a 403 error.",
      inputSchema: CreateSupplierInput,
      outputSchema: SupplierOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input) => {
      const denied = managerOnly(identity, "create suppliers");
      if (denied) return denied;
      const limited = await enforceWriteLimit("create_supplier");
      if (limited) return limited;
      try {
        const supplier = await createSupplier(tenantCtx, {
          name: input.name,
          contactEmail: input.contact_email ?? null,
          contactPhone: input.contact_phone ?? null,
          leadTimeDays: input.lead_time_days,
          paymentTerms: input.payment_terms ?? null,
          notes: input.notes ?? null,
        });
        const text =
          `Created supplier ${untrustedInline(supplier.name)} (${supplier.id}): lead time ` +
          `${supplier.lead_time_days} days, payment terms ` +
          `${supplier.payment_terms ? untrustedInline(supplier.payment_terms) : "not set"}.`;
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: { supplier },
        };
      } catch (error) {
        return inventoryFailure(
          "create_supplier",
          error,
          "Could not create the supplier. Check the values and try again.",
        );
      }
    },
  );
}

const UpdateSupplierInput = z.object({
  supplier_id: idSchema.describe("Supplier id to update."),
  name: z.string().trim().min(1).max(200).optional().describe("New supplier name."),
  contact_email: contactEmailSchema
    .nullable()
    .optional()
    .describe("New contact email, or null to clear it."),
  contact_phone: contactPhoneSchema
    .nullable()
    .optional()
    .describe("New contact phone, or null to clear it."),
  lead_time_days: z
    .number()
    .int()
    .min(0)
    .max(365)
    .optional()
    .describe("New lead time in days (0 to 365)."),
  payment_terms: paymentTermsSchema
    .nullable()
    .optional()
    .describe("New payment terms, or null to clear them."),
  notes: notesSchema.nullable().optional().describe("New notes, or null to clear them."),
});

export function registerUpdateSupplier(
  server: McpServer,
  identity: Identity,
  tenantCtx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "update_supplier",
    {
      title: "Update a supplier",
      description:
        "Manager-only. Updates a supplier's name, contact details, lead time, payment terms " +
        "or notes. Pass null to clear an optional field. Staff get a 403 error. Returns the " +
        "updated supplier.",
      inputSchema: UpdateSupplierInput,
      outputSchema: SupplierOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async (input) => {
      const denied = managerOnly(identity, "update suppliers");
      if (denied) return denied;

      const patch: UpdateSupplierPatch = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.contact_email !== undefined) patch.contactEmail = input.contact_email;
      if (input.contact_phone !== undefined) patch.contactPhone = input.contact_phone;
      if (input.lead_time_days !== undefined) patch.leadTimeDays = input.lead_time_days;
      if (input.payment_terms !== undefined) patch.paymentTerms = input.payment_terms;
      if (input.notes !== undefined) patch.notes = input.notes;
      if (Object.keys(patch).length === 0) {
        return {
          isError: true as const,
          content: [{ type: "text" as const, text: "Provide at least one field to update." }],
        };
      }

      const limited = await enforceWriteLimit("update_supplier");
      if (limited) return limited;
      try {
        const supplier = await updateSupplier(tenantCtx, input.supplier_id, patch);
        if (!supplier) {
          return {
            isError: true as const,
            content: [{ type: "text" as const, text: "Supplier not found in this company." }],
          };
        }
        const text =
          `Updated supplier ${untrustedInline(supplier.name)} (${supplier.id}): lead time ` +
          `${supplier.lead_time_days} days, payment terms ` +
          `${supplier.payment_terms ? untrustedInline(supplier.payment_terms) : "not set"}.`;
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: { supplier },
        };
      } catch (error) {
        return inventoryFailure(
          "update_supplier",
          error,
          "Could not update the supplier. Check the values and try again.",
        );
      }
    },
  );
}
