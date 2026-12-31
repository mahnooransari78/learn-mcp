/**
 * Shared widget types.
 *
 * These types mirror the server's tool output schemas. A widget runs in the browser and
 * must not import server code, so they are copied rather than imported. Keep them in sync
 * with src/tools; a mismatch shows up as a broken widget, never as a type error.
 */

/** How a KPI value should be formatted; the server never sends pre-formatted HTML. */
export type KpiFormat = "currency" | "number" | "text";

/** The fallback answer from a write tool when confirmation is needed. */
export type ConfirmationPending = {
  confirmation_required: true;
  confirmation_token: string;
  summary: string;
  expires_in_seconds: number;
};

export type StockStatus = "out" | "low" | "ok";

export type StockRow = {
  product_id: string;
  sku: string;
  name: string;
  supplier_id: string;
  supplier_name: string;
  unit: string;
  on_hand: number;
  reorder_point: number;
  reorder_quantity: number;
  low_stock: boolean;
  stock_status: StockStatus;
  active: boolean;
};

export type StockPage = {
  rows: StockRow[];
  count: number;
  next_cursor: string | null;
};

export type ReorderItem = {
  supplier_id: string;
  supplier_name: string;
  supplier_lead_time_days: number;
  supplier_payment_terms: string | null;
  product_id: string;
  sku: string;
  name: string;
  unit: string;
  unit_cost: number;
  on_hand: number;
  reorder_point: number;
  reorder_quantity: number;
  suggested_quantity: number;
  estimated_cost: number;
};

export type ReorderPage = {
  items: ReorderItem[];
  count: number;
  next_cursor: string | null;
};

export type PurchaseOrderStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "sent"
  | "partially_received"
  | "received"
  | "cancelled";

export type PurchaseOrderEventType =
  | "submitted"
  | "approved"
  | "sent"
  | "reminder"
  | "delivery_received"
  | "cancelled";

export type SupplierRef = {
  id: string;
  name: string;
  contact_email: string | null;
  contact_phone: string | null;
  lead_time_days: number;
  payment_terms: string | null;
};

export type PurchaseOrderItem = {
  line_no: number;
  product_id: string;
  sku: string;
  product_name: string;
  quantity: number;
  unit_cost: number;
  received_quantity: number;
  line_total: number;
};

export type PurchaseOrderEvent = {
  seq: number;
  type: PurchaseOrderEventType;
  detail: string | null;
  created_at: string;
};

export type PurchaseOrderDetail = {
  id: string;
  po_number: string;
  status: PurchaseOrderStatus;
  supplier: SupplierRef;
  requested_by: string;
  approved_by: string | null;
  approved_at: string | null;
  sent_at: string | null;
  expected_delivery_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  items: PurchaseOrderItem[];
  total_quantity: number;
  total_received_quantity: number;
  total: number;
  events: PurchaseOrderEvent[];
};

export type ViewerRole = "staff" | "manager";

/** get_purchase_order wraps the PO with the caller's role for the card's action gating. */
export type PurchaseOrderCardData = {
  purchase_order: PurchaseOrderDetail;
  viewer_role?: ViewerRole;
};

/** create/approve/receive/cancel/submit wrap the updated PO without the role. */
export type PurchaseOrderResponse = {
  purchase_order: PurchaseOrderDetail;
};

export type InventoryTrendPoint = {
  week_start: string;
  inventory_value: number;
  low_stock_count: number;
  purchase_orders_created: number;
  deliveries_received: number;
};

export type InventoryKpis = {
  inventory_value: number;
  low_stock_count: number;
  pending_approvals: number;
  open_purchase_orders: number;
  overdue_deliveries: number;
  active_products: number;
  suppliers: number;
  trends: InventoryTrendPoint[];
};
