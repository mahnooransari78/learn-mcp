import * as z from "zod/v4";

// Shared schema shapes for the inventory domain. Tool input/output schemas are built from
// these, and the store functions return the inferred types, so a SQL change that stops
// matching what a tool promises is a TypeScript error rather than a runtime surprise.

export const idSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "Use an id made of letters, digits, '_' or '-' (at most 64).")
  .describe("Opaque record id from this server.");

export const cursorSchema = z
  .string()
  .min(1)
  .max(512)
  .optional()
  .describe(
    "Leave this out for the first page. Pass the next_cursor from the previous answer to see the next page.",
  );

export const skuSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9._-]{1,64}$/, "Use 1 to 64 letters, digits, '.', '_' or '-'.")
  .describe("Stock keeping unit code, unique in this company (for example BL-1001).");

export const moneySchema = z
  .number()
  .finite()
  .min(0)
  .max(100_000)
  .refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
    "Use at most 2 decimal places.",
  );

export const calendarDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Use a real calendar date in YYYY-MM-DD form.");

export const PurchaseOrderStatusSchema = z.enum([
  "draft",
  "pending_approval",
  "approved",
  "sent",
  "partially_received",
  "received",
  "cancelled",
]);
export type PurchaseOrderStatus = z.infer<typeof PurchaseOrderStatusSchema>;

export const MovementReasonSchema = z.enum([
  "receipt",
  "sale",
  "adjustment",
  "return",
  "count",
]);
export type MovementReason = z.infer<typeof MovementReasonSchema>;

export const AdjustReasonSchema = z.enum(["adjustment", "count", "return"]);
export type AdjustReason = z.infer<typeof AdjustReasonSchema>;

export const PurchaseOrderEventTypeSchema = z.enum([
  "submitted",
  "approved",
  "sent",
  "reminder",
  "delivery_received",
  "cancelled",
]);
export type PurchaseOrderEventType = z.infer<typeof PurchaseOrderEventTypeSchema>;

export const ProductSummarySchema = z.object({
  id: z.string(),
  sku: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  unit: z.string(),
  unit_cost: z.number(),
  reorder_point: z.number().int(),
  reorder_quantity: z.number().int(),
  supplier_id: z.string(),
  supplier_name: z.string(),
  active: z.boolean(),
  on_hand: z.number().int(),
  low_stock: z.boolean(),
});
export type ProductSummary = z.infer<typeof ProductSummarySchema>;

export const SupplierRefSchema = z.object({
  id: z.string(),
  name: z.string(),
  contact_email: z.string().nullable(),
  contact_phone: z.string().nullable(),
  lead_time_days: z.number().int(),
  payment_terms: z.string().nullable(),
});
export type SupplierRef = z.infer<typeof SupplierRefSchema>;

export const SupplierSchema = z.object({
  id: z.string(),
  name: z.string(),
  contact_email: z.string().nullable(),
  contact_phone: z.string().nullable(),
  lead_time_days: z.number().int(),
  payment_terms: z.string().nullable(),
  notes: z.string().nullable(),
  product_count: z.number().int(),
});
export type Supplier = z.infer<typeof SupplierSchema>;

export const StockStatusSchema = z.enum(["out", "low", "ok"]);

export const StockRowSchema = z.object({
  product_id: z.string(),
  sku: z.string(),
  name: z.string(),
  supplier_id: z.string(),
  supplier_name: z.string(),
  unit: z.string(),
  on_hand: z.number().int(),
  reorder_point: z.number().int(),
  reorder_quantity: z.number().int(),
  low_stock: z.boolean(),
  stock_status: StockStatusSchema,
  active: z.boolean(),
});
export type StockRow = z.infer<typeof StockRowSchema>;

export const StockMovementSchema = z.object({
  id: z.string(),
  created_at: z.string(),
  quantity_delta: z.number().int(),
  reason: MovementReasonSchema,
  purchase_order_id: z.string().nullable(),
  po_number: z.string().nullable(),
  note: z.string().nullable(),
  created_by: z.string(),
});
export type StockMovement = z.infer<typeof StockMovementSchema>;

export const PurchaseOrderItemSchema = z.object({
  line_no: z.number().int(),
  product_id: z.string(),
  sku: z.string(),
  product_name: z.string(),
  quantity: z.number().int(),
  unit_cost: z.number(),
  received_quantity: z.number().int(),
  line_total: z.number(),
});
export type PurchaseOrderItem = z.infer<typeof PurchaseOrderItemSchema>;

export const PurchaseOrderEventSchema = z.object({
  seq: z.number().int(),
  type: PurchaseOrderEventTypeSchema,
  detail: z.string().nullable(),
  created_at: z.string(),
});
export type PurchaseOrderEvent = z.infer<typeof PurchaseOrderEventSchema>;

export const PurchaseOrderDetailSchema = z.object({
  id: z.string(),
  po_number: z.string(),
  status: PurchaseOrderStatusSchema,
  supplier: SupplierRefSchema,
  requested_by: z.string(),
  approved_by: z.string().nullable(),
  approved_at: z.string().nullable(),
  sent_at: z.string().nullable(),
  workflow_instance_id: z.string().nullable(),
  expected_delivery_date: z.string().nullable(),
  notes: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  items: z.array(PurchaseOrderItemSchema),
  total_quantity: z.number().int(),
  total_received_quantity: z.number().int(),
  total: z.number(),
  events: z.array(PurchaseOrderEventSchema),
});
export type PurchaseOrderDetail = z.infer<typeof PurchaseOrderDetailSchema>;

export const PurchaseOrderSummarySchema = z.object({
  id: z.string(),
  po_number: z.string(),
  status: PurchaseOrderStatusSchema,
  supplier_id: z.string(),
  supplier_name: z.string(),
  requested_by: z.string(),
  expected_delivery_date: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  item_count: z.number().int(),
  total_quantity: z.number().int(),
  total: z.number(),
});
export type PurchaseOrderSummary = z.infer<typeof PurchaseOrderSummarySchema>;
