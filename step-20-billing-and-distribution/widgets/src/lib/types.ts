/**
 * The tool results these widgets render.
 *
 * These types mirror each tool's outputSchema in src/tools. They are copied, not
 * imported, because a widget runs in the browser and must not pull server code into
 * its bundle. Keep them in step with the schemas: a mismatch shows up as an empty
 * or broken widget, never as a type error.
 */

export type OrderRow = {
  order_id: string;
  order_date: string;
  source_ref: string;
  customer_id: string;
  customer_name: string;
  note: string | null;
  line_count: number;
  total: string;
};

export type OrderPage = {
  orders: OrderRow[];
  next_cursor: string | null;
  has_more: boolean;
};

export type SalesSummary =
  | {
      by: "month";
      rows: Array<{ month: string; order_count: number; revenue: string }>;
    }
  | {
      by: "product";
      rows: Array<{
        product_id: string;
        name: string;
        order_count: number;
        total_quantity: number;
        total_revenue: string;
      }>;
    }
  | {
      by: "customer";
      rows: Array<{
        customer_id: string;
        name: string;
        email: string;
        order_count: number;
        total_spent: string;
      }>;
    };

/** How a KPI value should be formatted; the server never sends pre-formatted HTML. */
export type KpiFormat = "currency" | "number" | "text";

export type KpiMetric = {
  key: string;
  label: string;
  value: string | number;
  format?: KpiFormat;
  detail?: string | null;
};

export type KpiCardData = {
  title: string;
  subtitle?: string | null;
  metrics: KpiMetric[];
};

export type CustomerOption = {
  customer_id: string;
  name: string;
  email: string;
  city: string;
};

export type ProductOption = {
  product_id: string;
  name: string;
  current_price: string;
};

export type OrderFormOptions = {
  customers: CustomerOption[];
  products: ProductOption[];
  today: string;
};

export type CreatedOrder = {
  order_id: string;
  order_date: string;
  source_ref: string;
  customer_id: string;
  customer_name: string;
  note: string | null;
  items: Array<{
    line_number: number;
    product_id: string;
    product_name: string;
    quantity: number;
    unit_price: string;
    line_total: string;
  }>;
  total: string;
};

/** A missing field the draft needs before submit_draft can save it. */
export type DraftMissingField = "customer_id" | "order_date" | "source_ref";

export type DraftLine = {
  product_id: string;
  product_name: string;
  unit_price: string;
  quantity: number;
  line_total: string;
};

/** The signed-in user's draft order as returned by add_to_draft and view_draft. */
export type DraftView = {
  items: DraftLine[];
  customer_id: string | null;
  customer_name: string | null;
  order_date: string | null;
  source_ref: string | null;
  missing: DraftMissingField[];
  estimated_total: string;
  updated_at: string;
};

/** view_draft wraps the draft so "no draft" and "an empty draft" stay different. */
export type DraftEnvelope = { draft: DraftView | null };

/** The fallback answer from clear_draft and bulk_import_orders when confirmation is needed. */
export type ConfirmationPending = {
  confirmation_required: true;
  confirmation_token: string;
  summary: string;
  expires_in_seconds: number;
};

/**
 * Every result the order-form resource can receive. show_order_form sends the
 * choices for a new order; the draft tools send a draft, a created order or a
 * cleared marker; clear_draft can also return the confirmation fallback.
 */
export type OrderFormData =
  | OrderFormOptions
  | DraftView
  | DraftEnvelope
  | CreatedOrder
  | ConfirmationPending
  | { cleared: true };

export type ImportFailure = {
  row_number: number;
  source_ref: string;
  reason: string;
};

export type ImportStatusData = {
  import_id: string;
  status?: "queued" | "running" | "complete" | "refused" | "queue_failed";
  finished?: boolean;
  total_rows?: number;
  rows_done?: number;
  rows_failed?: number;
  rows_pending?: number;
  total_orders?: number;
  batches_queued?: number;
  failures?: ImportFailure[];
  more_failures?: number;
  reason?: string | null;
};


/** get_my_plan returns plan and usage fields in standard mode, or usage only in the ChatGPT listing profile. */
export type PlanCardData = {
  plan?: "starter" | "growth" | "scale";
  plan_name?: string;
  price_usd?: number;
  monthly_tool_calls: number;
  plan_summary?: string;
  used: number;
  remaining: number;
  percent_used: number;
  period: string;
  resets_at: string;
  next_plan?: {
    plan: "starter" | "growth" | "scale";
    plan_name: string;
    price_usd: number;
    monthly_tool_calls: number;
    upgrade_url: string;
  } | null;
};
