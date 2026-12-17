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
